import * as THREE from './vendor/three.module.min.js';
import { fetchBin } from './terrain.js';
import { hash2 } from './util.js';

// ============================================================
//  A city as it is built (tools/bake_city.py): every building of swissBUILDINGS3D in a light form, loaded tile by tile
//  where the pilot flies. Near: its true walls and roof planes, the windows drawn by the shader (no texture, no extra
//  triangles). Further: the few boxes that make up its outline. From the plane, only the high-rises.
//  The same boxes are what a pilot hits.
// ============================================================

const FAM = { none: 0, classic: 1, modern: 2, glass: 3, hall: 4, church: 5 };
// per family: bay width, storey height (m)
const BAY = [3, 2.9, 3.2, 1.6, 6, 4.4], STOREY = [3, 3.25, 3.0, 3.7, 5.5, 7.5];
const lin = v => Math.pow(v / 255, 2.2);

function patch(mat) {
  mat.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 fac;\nvarying vec3 vFac;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFac = fac;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vFac;')
      .replace('#include <color_fragment>', `#include <color_fragment>
      if (vFac.z > 0.5) {
        float fam = vFac.z;
        vec2 f = vFac.xy, fw = fwidth(f);
        // window: share of the bay and of the storey; where it sits in the storey
        vec2 w = fam < 1.5 ? vec2(0.36, 0.5) : fam < 2.5 ? vec2(0.56, 0.48) : fam < 3.5 ? vec2(0.86, 0.72) : fam < 4.5 ? vec2(0.94, 0.26) : vec2(0.26, 0.62);
        float cy = fam < 3.5 ? 0.56 : fam < 4.5 ? 0.7 : 0.55;
        vec2 c = abs(fract(f) - vec2(0.5, cy));
        float m = (1.0 - smoothstep(w.x * 0.5 - fw.x, w.x * 0.5 + fw.x, c.x)) * (1.0 - smoothstep(w.y * 0.5 - fw.y, w.y * 0.5 + fw.y, c.y));
        // the shop windows of the ground floor (old and classic houses), none below the ground
        if (fam < 1.5 && f.y < 1.0) m = (1.0 - smoothstep(0.32 - fw.x, 0.32 + fw.x, c.x)) * (1.0 - smoothstep(0.3 - fw.y, 0.3 + fw.y, abs(f.y - 0.45)));
        m *= step(0.0, f.y);
        // far away the windows are smaller than a pixel: their share of the wall
        m = mix(m, w.x * w.y, smoothstep(0.3, 0.75, max(fw.x, fw.y)));
        vec3 glass = fam > 2.5 && fam < 3.5 ? vec3(0.07, 0.11, 0.15) : vec3(0.05, 0.055, 0.06);
        diffuseColor.rgb = mix(diffuseColor.rgb, glass, m * (fam > 2.5 && fam < 3.5 ? 0.75 : 0.88));
      }`);
  };
  return mat;
}

// a growing vertex buffer: position, normal (int8), colour (uint8), facade coordinates and family
class Buf {
  constructor(n = 4096) { this.n = 0; this.i = 0; this.alloc(n, n * 2); }
  alloc(nv, ni) {
    const P = new Float32Array(nv * 3), N = new Int8Array(nv * 4), C = new Uint8Array(nv * 4), F = new Float32Array(nv * 3), I = new Uint32Array(ni);
    if (this.P) { P.set(this.P); N.set(this.N); C.set(this.C); F.set(this.F); I.set(this.I); }
    Object.assign(this, { P, N, C, F, I });
  }
  room(nv, ni) {
    if (this.n + nv > this.P.length / 3 || this.i + ni > this.I.length) this.alloc(Math.max(this.P.length / 3 * 2, this.n + nv + 1024), Math.max(this.I.length * 2, this.i + ni + 2048));
  }
  v(x, y, z, nx, ny, nz, r, g, b, fu, fv, fam) {
    const k = this.n++, P = this.P, N = this.N, C = this.C, F = this.F;
    P[3 * k] = x; P[3 * k + 1] = y; P[3 * k + 2] = z;
    N[4 * k] = nx * 127; N[4 * k + 1] = ny * 127; N[4 * k + 2] = nz * 127;
    C[4 * k] = r; C[4 * k + 1] = g; C[4 * k + 2] = b; C[4 * k + 3] = 255;
    F[3 * k] = fu; F[3 * k + 1] = fv; F[3 * k + 2] = fam;
    return k;
  }
  t(a, b, c) { const I = this.I, i = this.i; I[i] = a; I[i + 1] = b; I[i + 2] = c; this.i += 3; }
  mesh(mat) {
    if (!this.i) return null;
    const g = new THREE.BufferGeometry(), nv = this.n;
    g.setAttribute('position', new THREE.BufferAttribute(this.P.slice(0, nv * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.N.slice(0, nv * 4), 4, true));
    g.setAttribute('color', new THREE.BufferAttribute(this.C.slice(0, nv * 4), 4, true));
    g.setAttribute('fac', new THREE.BufferAttribute(this.F.slice(0, nv * 3), 3));
    g.setIndex(new THREE.BufferAttribute(nv > 65535 ? this.I.slice(0, this.i) : Uint16Array.from(this.I.subarray(0, this.i)), 1));
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, mat);
    m.matrixAutoUpdate = false;
    return m;
  }
}

// the records of a tile file (the layout of models.bin, see tools/bake_city.py)
function parseTile(raw) {
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength), n = dv.getUint16(0, true), out = [];
  let o = 2;
  for (let q = 0; q < n; q++) {
    const m = { u: dv.getUint16(o, true), v: dv.getUint16(o + 2, true), y0: dv.getUint16(o + 4, true) / 10, kind: dv.getUint8(o + 6), roofs: [], walls: [], boxes: [] };
    const nv = dv.getUint16(o + 14, true), nr = dv.getUint8(o + 16), nw = dv.getUint8(o + 17), nb = dv.getUint8(o + 18), wide = nv > 256;
    o += 19;
    m.V = new Float32Array(nv * 3);
    for (let i = 0; i < nv * 3; i++, o += 2) m.V[i] = dv.getInt16(o, true) * 0.05;
    const idx = k => { const a = wide ? new Uint16Array(k) : new Uint8Array(k); for (let i = 0; i < k; i++) { a[i] = wide ? dv.getUint16(o, true) : dv.getUint8(o); o += wide ? 2 : 1; } return a; };
    for (let i = 0; i < nr; i++) { const c = [dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2)], nt = dv.getUint16(o + 3, true); o += 5; m.roofs.push({ c, t: idx(nt * 3) }); }
    for (let i = 0; i < nw; i++) { const nt = dv.getUint16(o, true); o += 2; m.walls.push(idx(nt * 3)); }
    for (let i = 0; i < nb; i++, o += 11) m.boxes.push({ x: dv.getInt16(o, true) * 0.05, z: dv.getInt16(o + 2, true) * 0.05, hx: dv.getUint16(o + 4, true) * 0.05, hz: dv.getUint16(o + 6, true) * 0.05, th: dv.getUint8(o + 8) / 256 * Math.PI, top: dv.getUint16(o + 9, true) * 0.05 });
    out.push(m);
  }
  return out;
}

export async function loadCity(W, T, base = 'data/', MAP = {}) {
  let idx;
  try { idx = await (await fetch(base + 'city.json')).json(); } catch (e) { return null; }
  const { scene } = W, NX = T.NX, NY = T.NY, S = T.S15, counts = idx.counts;
  const mat = patch(new THREE.MeshLambertMaterial({ vertexColors: true }));
  const grid = new Map(), CELL = 64, key = (x, z) => (Math.floor(z / CELL) + 4096) * 8192 + Math.floor(x / CELL) + 4096;
  const tiles = new Map();          // k -> { state: 'load' | 'ready', recs, quads: [{ list, lod, mesh, tris }], cells, boxes, seen }
  let total = 0, tris = 0;

  // ---------------- what a building is: its family of facades, its colours (by rule, from its shape)
  function looks(m, k, q) {
    if (m.look) return m.look;
    let flat = true, A = 0, top = 0, rr = 0, rg = 0, rb = 0, ra = 0;
    for (const b of m.boxes) { A += 4 * b.hx * b.hz; top = Math.max(top, b.top); }
    const V = m.V;
    for (const r of m.roofs) {
      const t = r.t, a = t[0], b = t[1], c = t[2];
      const ux = V[3 * b] - V[3 * a], uy = V[3 * b + 1] - V[3 * a + 1], uz = V[3 * b + 2] - V[3 * a + 2], vx = V[3 * c] - V[3 * a], vy = V[3 * c + 1] - V[3 * a + 1], vz = V[3 * c + 2] - V[3 * a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz) || 1;
      const w = t.length; rr += r.c[0] * w; rg += r.c[1] * w; rb += r.c[2] * w; ra += w;
      if (Math.abs(ny / l) < 0.985 && t.length >= 3) flat = false;
    }
    const r1 = hash2(k * 977 + q, 31), r2 = hash2(q * 13 + 5, k + 7), r3 = hash2(k + q * 101, 3);
    // (a tower of 90 m and more is a transmitter's concrete shaft: the Uetliberg's)
    const mast = m.kind === 3 && top > 90;
    const fam = mast ? FAM.none : m.kind === 2 || m.kind === 3 || m.kind === 4 ? FAM.church : m.kind === 1 || m.kind === 5 || m.kind === 8 || m.kind === 9 || m.kind === 10 ? FAM.none
      : m.kind === 7 || top > 32 ? FAM.glass : flat && A > 2500 && top < 22 ? FAM.hall : flat ? FAM.modern : FAM.classic;
    // plaster: lime white, cream, sand, ochre, a pale rose, grey; the modern ones whiter or concrete; glass grey-blue
    const P = fam === FAM.classic ? [[236, 230, 214], [232, 220, 190], [226, 206, 168], [214, 186, 140], [226, 200, 190], [205, 205, 200], [240, 236, 228], [222, 214, 196]]
      : fam === FAM.modern ? [[232, 232, 228], [214, 212, 206], [196, 194, 188], [226, 220, 206], [180, 180, 178]]
      : fam === FAM.glass ? [[150, 162, 172], [126, 138, 150], [170, 172, 170]]
      : fam === FAM.hall ? [[196, 196, 190], [170, 172, 170], [208, 200, 186]]
      : fam === FAM.church ? [[200, 192, 176], [214, 206, 190]] : mast ? [[206, 204, 198]] : [[170, 168, 164]];
    const c0 = P[Math.floor(r1 * P.length)], v = 0.92 + 0.12 * r2;
    m.look = { fam, wall: [c0[0] * v, c0[1] * v, c0[2] * v].map(x => Math.min(255, x)), roof: ra ? [rr / ra, rg / ra, rb / ra] : [120, 116, 110], bay: BAY[fam] * (0.92 + 0.16 * r3), storey: STOREY[fam] * (0.95 + 0.1 * r2), A, top, flat };
    return m.look;
  }
  const tone = (c, gain = 1) => c.map(v => Math.round(255 * Math.min(1, lin(v) * gain)));      // (vertex colours are linear)

  // ---------------- near: walls and roofs as they are
  const stamp = new Int32Array(65536), slot = new Int32Array(65536);
  let st = 1;
  function buildFull(B, ti, tj, k, q, m) {
    const x = T.CX0 + (ti + m.u / 65536) * S, z = T.CZ0 + (tj + m.v / 65536) * S, V = m.V, nv = V.length / 3, L = looks(m, k, q);
    const sink = m.kind !== 9 && m.kind !== 1, y0 = m.y0;
    // (the walls go on into the ground: the terrain there is coarser than the survey, and a slope is no floor)
    let down = false;
    const X = i => x + V[3 * i], Y = i => (down && V[3 * i + 1] < 0.3 ? y0 - 3 : y0 + V[3 * i + 1]), Z = i => z + V[3 * i + 2];
    const wc = L.wall;
    const plane = (t, roof, col) => {
      if (t.length < 3) return;
      st++;
      const a = t[0], b = t[1], c = t[2];
      const ux = X(b) - X(a), uy = Y(b) - Y(a), uz = Z(b) - Z(a), vx = X(c) - X(a), vy = Y(c) - Y(a), vz = Z(c) - Z(a);
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      let fam = 0, tx = 0, tz = 0, s0 = 0, ds = 1;
      if (!roof && Math.abs(ny) < 0.5 && L.fam) {
        const h = Math.hypot(nx, nz) || 1; tx = nz / h; tz = -nx / h;
        let lo = 1e9, hi = -1e9;
        for (let i = 0; i < t.length; i++) { const s = X(t[i]) * tx + Z(t[i]) * tz; if (s < lo) lo = s; if (s > hi) hi = s; }
        const len = hi - lo;
        if (len > 1.6) { const nb = Math.max(1, Math.round(len / L.bay)); fam = L.fam; s0 = lo; ds = nb / len; }
      }
      const [r, g, bb] = col;
      B.room(t.length, t.length);
      const out = [0, 0, 0];
      for (let i = 0; i < t.length; i += 3) {
        for (let e = 0; e < 3; e++) {
          const vi = t[i + e];
          if (stamp[vi] !== st) {
            stamp[vi] = st;
            const px = X(vi), py = Y(vi), pz = Z(vi);
            slot[vi] = B.v(px, py, pz, nx, ny, nz, r, g, bb, (px * tx + pz * tz - s0) * ds, (py - y0) / L.storey, fam);
          }
          out[e] = slot[vi];
        }
        B.t(out[0], out[1], out[2]);
      }
      tris += t.length / 3;
    };
    if (nv > 65536) return;
    for (const r of m.roofs) plane(r.t, true, tone(r.c, 1.15));
    const w = tone(wc);
    down = sink;
    for (const t of m.walls) plane(t, false, w);
  }

  // ---------------- further: the boxes
  // (far off: only the main box, and nothing of the sheds and garages)
  function buildBoxes(B, ti, tj, k, q, m, sparse) {
    const x = T.CX0 + (ti + m.u / 65536) * S, z = T.CZ0 + (tj + m.v / 65536) * S, L = looks(m, k, q);
    if (sparse && L.A < 90 && L.top < 8) return;
    const w = tone(L.wall), rc = tone(L.roof, 1.15), y0 = m.y0, yb = y0 - 3;
    let bs = m.boxes;
    if (sparse && bs.length > 1) { let big = bs[0]; for (const b of bs) if (b.hx * b.hz > big.hx * big.hz) big = b; bs = [big]; for (const b of m.boxes) if (b !== big && b.top > big.top + 6) bs.push(b); }
    for (const b of bs) boxMesh(B, x + b.x, z + b.z, b.hx, b.hz, b.th, yb, y0 + b.top, y0, w, rc, L);
  }
  function boxMesh(B, cx, cz, hx, hz, th, yb, yt, y0, w, rc, L) {
    const ax = Math.cos(th), az = Math.sin(th), bx = -az, bz = ax;
    const P = (sx, sz) => [cx + ax * hx * sx + bx * hz * sz, cz + az * hx * sx + bz * hz * sz];
    const c = [P(-1, -1), P(1, -1), P(1, 1), P(-1, 1)];
    B.room(20, 30);
    for (let e = 0; e < 4; e++) {
      const p = c[e], q = c[(e + 1) % 4], dx = q[0] - p[0], dz = q[1] - p[1], len = Math.hypot(dx, dz) || 1;
      const nx = dz / len, nz = -dx / len;                       // (corners run counter-clockwise seen from above: outwards is to the right)
      const fam = L.fam && len > 1.6 ? L.fam : 0, nb = Math.max(1, Math.round(len / L.bay)), su = nb, sv0 = (yb - y0) / L.storey, sv1 = (yt - y0) / L.storey;
      const i0 = B.v(p[0], yb, p[1], nx, 0, nz, w[0], w[1], w[2], 0, sv0, fam), i1 = B.v(q[0], yb, q[1], nx, 0, nz, w[0], w[1], w[2], su, sv0, fam);
      const i2 = B.v(q[0], yt, q[1], nx, 0, nz, w[0], w[1], w[2], su, sv1, fam), i3 = B.v(p[0], yt, p[1], nx, 0, nz, w[0], w[1], w[2], 0, sv1, fam);
      B.t(i0, i2, i1); B.t(i0, i3, i2);
    }
    const t = c.map(p => B.v(p[0], yt, p[1], 0, 1, 0, rc[0], rc[1], rc[2], 0, 0, 0));
    B.t(t[0], t[2], t[1]); B.t(t[0], t[3], t[2]);
    tris += 10;
  }

  // ---------------- what a pilot hits
  const kindName = (m, L) => m.kind === 2 || m.kind === 4 ? 'Kirche' : m.kind === 3 ? (L.top > 90 ? 'Sendeturm' : 'Kirchturm') : m.kind === 8 ? 'Kamin' : L.top > 25 || m.kind === 7 ? 'Hochhaus' : 'Altbau';
  function register(t, ti, tj, k) {
    t.boxes = []; t.cells = [];
    t.recs.forEach((m, q) => {
      const x = T.CX0 + (ti + m.u / 65536) * S, z = T.CZ0 + (tj + m.v / 65536) * S, L = looks(m, k, q), kind = kindName(m, L), yb = m.y0 - 3;
      for (const b of m.boxes) {
        if (b.top < 2) continue;
        const bx = { x: x + b.x, z: z + b.z, c: Math.cos(b.th), s: -Math.sin(b.th), hx: b.hx + 0.2, hz: b.hz + 0.2, y: (yb + m.y0 + b.top) / 2, hy: (m.y0 + b.top - yb) / 2, kind, id: 'c' + k + '_' + q };
        t.boxes.push(bx);
        const R = Math.hypot(bx.hx, bx.hz) + 9;
        for (let cz = Math.floor((bx.z - R) / CELL); cz <= Math.floor((bx.z + R) / CELL); cz++) for (let cx = Math.floor((bx.x - R) / CELL); cx <= Math.floor((bx.x + R) / CELL); cx++) {
          const kk = (cz + 4096) * 8192 + cx + 4096;
          let a = grid.get(kk); if (!a) grid.set(kk, a = []);
          a.push(bx); t.cells.push(kk);
        }
      }
    });
  }
  function unregister(t) {
    const gone = new Set(t.boxes);
    for (const kk of new Set(t.cells)) { const a = grid.get(kk); if (a) { const f = a.filter(b => !gone.has(b)); if (f.length) grid.set(kk, f); else grid.delete(kk); } }
    t.boxes = []; t.cells = [];
  }

  // ---------------- the high-rises, seen from anywhere (until their quarter of the tile is built)
  // (a tile is built by quarters: a quarter of 400 m is what the finer form costs where the city is dense)
  const quarter = (x, z) => {
    const fi = (x - T.CX0) / S, fj = (z - T.CZ0) / S, i = Math.min(NX - 1, Math.max(0, Math.floor(fi))), j = Math.min(NY - 1, Math.max(0, Math.floor(fj)));
    return (j * NX + i) * 4 + (fi - i >= 0.5 ? 1 : 0) + (fj - j >= 0.5 ? 2 : 0);
  };
  const tallOf = new Map();
  {
    const per = new Map();
    for (const [x, z, y0, boxes, col] of idx.tall || []) { const k4 = quarter(x, z); let a = per.get(k4); if (!a) per.set(k4, a = []); a.push({ x, z, y0, boxes, col }); }
    for (const [k4, list] of per) {
      const B = new Buf(256);
      for (const b of list) {
        const L = { fam: FAM.glass, bay: BAY[FAM.glass], storey: STOREY[FAM.glass] }, w = tone([150, 158, 166]), rc = tone(b.col);
        for (const [bx, bz, hx, hz, th, top] of b.boxes) boxMesh(B, b.x + bx, b.z + bz, hx, hz, th, b.y0 - 3, b.y0 + top, b.y0, w, rc, L);
      }
      const m = B.mesh(mat);
      if (m) { scene.add(m); tallOf.set(k4, m); }
    }
  }
  const showTall = (k4, v) => { const m = tallOf.get(k4); if (m) m.visible = v; };

  // ---------------- tiles: fetched when near, built by quarters a few houses at a time, a finer form when nearer
  let near = 700, far = 2400, job = null, frame = 0, busy = false;
  const tileName = k => `${T.meta.core.tx + (k % NX)}_${T.meta.core.ty + ((k / NX) | 0)}`;
  function fetchTile(k) {
    const t = { state: 'load', boxes: [], cells: [], seen: frame, quads: null };
    tiles.set(k, t);
    fetchBin(base + 'c/' + tileName(k) + '.bin').then(raw => {
      if (tiles.get(k) !== t) return;
      t.recs = parseTile(raw); t.state = 'ready';
      t.quads = [0, 1, 2, 3].map(() => ({ list: [], lod: 0, mesh: null, tris: 0 }));
      t.recs.forEach((m, q) => t.quads[(m.u >= 32768 ? 1 : 0) + (m.v >= 32768 ? 2 : 0)].list.push(q));
      register(t, k % NX, (k / NX) | 0, k);
    }).catch(() => { t.state = 'failed'; });
  }
  function startJob(k, qi, lod) {
    const t = tiles.get(k), Q = t.quads[qi];
    return { k, qi, t, Q, lod, n: 0, B: new Buf(lod === 2 ? 32768 : 4096), tris: 0 };
  }
  function setQuad(k, qi, Q, mesh, lod, n) {
    if (Q.mesh) { scene.remove(Q.mesh); Q.mesh.geometry.dispose(); }
    tris += n - Q.tris;
    Q.mesh = mesh; Q.lod = lod; Q.tris = n;
    if (mesh) scene.add(mesh);
    showTall(k * 4 + qi, !lod);
  }
  function stepJob(J, ms) {
    const t0 = performance.now(), ti = J.k % NX, tj = (J.k / NX) | 0, recs = J.t.recs, list = J.Q.list, tr0 = tris;
    while (J.n < list.length) {
      const q = list[J.n], m = recs[q];
      if (J.lod === 2) buildFull(J.B, ti, tj, J.k, q, m); else buildBoxes(J.B, ti, tj, J.k, q, m, J.lod === 3);
      J.n++;
      if (performance.now() - t0 > ms) break;
    }
    J.tris += tris - tr0; tris = tr0;
    if (J.n < list.length) return false;
    setQuad(J.k, J.qi, J.Q, J.B.mesh(mat), J.lod, J.tris);
    return true;
  }
  function drop(k, t) {
    if (t.quads) t.quads.forEach((Q, qi) => { if (Q.lod) setQuad(k, qi, Q, null, 0, 0); });
    unregister(t);
    tiles.delete(k);
  }

  const quadCount = () => { const n = [0, 0, 0, 0]; for (const t of tiles.values()) if (t.quads) for (const Q of t.quads) if (Q.list.length) n[Q.lod]++; return n; };
  for (const n of counts) total += n;
  return {
    count: total,
    stats: () => ({ houses: [...tiles.values()].reduce((s, t) => s + (t.quads ? t.quads.reduce((a, Q) => a + (Q.lod ? Q.list.length : 0), 0) : 0), 0), cityTris: tris, quads: quadCount() }),
    setRange(r, n) { far = r; near = n; },
    boxesNear: (x, z) => grid.get(key(x, z)) || [],
    buildNow() {},
    update(cam) {
      frame++;
      if (job) { if (job.t !== tiles.get(job.k) || job.t.state !== 'ready') job = null; else if (stepJob(job, 4)) job = null; if (job) return; }
      // (while there is work: the next quarter at once; when all is built, a look every few frames)
      if (frame % 6 && !busy) return;
      busy = false;
      const agl = Math.max(0, cam.y - T.heightAt(cam.x, cam.z));
      // (how far out the boxes go: less when high above, but from 2 km up the city still stands, if only as boxes)
      const reach = Math.sqrt(Math.max(0, far * far - 0.42 * agl * agl)), H = S / 4;
      let best = null, bd = 1e9, fd = 1e9, fk = -1, loading = 0;
      for (const t of tiles.values()) if (t.state === 'load') loading++;
      const i0 = Math.max(0, Math.floor((cam.x - far - T.CX0) / S)), i1 = Math.min(NX - 1, Math.floor((cam.x + far - T.CX0) / S));
      const j0 = Math.max(0, Math.floor((cam.z - far - T.CZ0) / S)), j1 = Math.min(NY - 1, Math.floor((cam.z + far - T.CZ0) / S));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const k = j * NX + i;
        if (!counts[k]) continue;
        // (to the nearest point of the tile or quarter, with the height above the ground)
        const dx = Math.max(0, Math.abs(cam.x - (T.CX0 + (i + 0.5) * S)) - S / 2), dz = Math.max(0, Math.abs(cam.z - (T.CZ0 + (j + 0.5) * S)) - S / 2);
        const d2 = Math.hypot(dx, dz), d = Math.hypot(d2, agl);
        let t = tiles.get(k);
        if (d2 > reach * 1.1) continue;
        if (!t) { if (d2 <= reach && d < fd) { fd = d; fk = k; } continue; }
        t.seen = frame;
        if (t.state !== 'ready') continue;
        for (let qi = 0; qi < 4; qi++) {
          const Q = t.quads[qi];
          if (!Q.list.length) continue;
          const qx = Math.max(0, Math.abs(cam.x - (T.CX0 + (i + 0.25 + 0.5 * (qi & 1)) * S)) - H), qz = Math.max(0, Math.abs(cam.z - (T.CZ0 + (j + 0.25 + 0.5 * (qi >> 1)) * S)) - H);
          const q2 = Math.hypot(qx, qz), qd = Math.hypot(q2, agl);
          // out of reach: gone at once (no build needed); in reach: boxes, or the finer form when near (kept a little longer)
          if (q2 > reach * (Q.lod ? 1.1 : 1)) { if (Q.lod) setQuad(k, qi, Q, null, 0, 0); continue; }
          const mid = far * 0.55;
          const want = qd < near || (Q.lod === 2 && qd < near * 1.35) ? 2 : qd < mid || (Q.lod === 1 && qd < mid * 1.15) ? 1 : 3;
          if (want !== Q.lod && qd < bd) { bd = qd; best = [k, qi, want]; }
        }
      }
      if (fk >= 0 && loading < 3) fetchTile(fk);
      if (best) { busy = true; job = startJob(best[0], best[1], best[2]); if (stepJob(job, 4)) job = null; }
      if (frame % 120 === 1) for (const [k, t] of tiles) if (frame - t.seen > 240 && !(job && job.k === k)) drop(k, t);
    },
  };
}
