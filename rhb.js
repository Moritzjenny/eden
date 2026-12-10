import * as THREE from './vendor/three.module.min.js';
import { clamp, lerp, smooth, rng } from './util.js';

// ============================================================
//  The Rhaetian Railway on the Albula line (data/<map>/rail.json, baked by tools/bake_rail.py from swissTLM3D):
//  the Landwasser viaduct as it is built - six semicircular arches of 20 m on five slender piers that taper towards the top,
//  65 m over the Landwasser, on a curve of 100 m radius, its last arch springing from the cliff where the line runs straight
//  into the Landwasser tunnel - and the other stone viaducts of the line; the portals, the rails and the overhead line over
//  the viaduct; and the red train: a Ge 4/4 III with six red coaches, westbound out of the tunnel and over the viaduct.
//
//  The train keeps time with the pilot: it waits in the tunnel, and when he is on his way to the viaduct it leaves so as to
//  be on it when he gets there (slowing down to a crawl on it while he is still coming, as the trains do for the photographers).
//  What a pilot can hit (masonry, train, portal, masts; the wires are handed to main.js) and what he gets for passing it
//  (through an arch, under the train, close to it) is check(); floorAt / hitAt serve the course planner.
// ============================================================

const STONE = 3.2;                 // metres of masonry per repeat of the stone texture
const LW_SPAN = 20, LW_ARCHES = 6;
const W_LW = 2.45;                 // half width of the spandrel walls (the deck between the parapets: 4.3 m)
const DECK = { lw: 2.4, gen: 1.8 };    // from the top of the rails down to the crown of the arch (intrados)
const RING = 1.15;                 // the arch ring on the faces
const BATTER = { l: 1 / 26, t: 1 / 14 };   // the piers widen towards the ground: along the line, across it (per metre down)
const V_RUN = 12.5;                // the train's speed (45 km/h on the curve)
const PASS_ARCH = 2;               // the arch the planned lines go through (counted from the cliff)
const LIGHT = '#fffbe9';

// ------------------------------------------------------------ the stone
function stoneTexture() {
  const S = 512, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d'), r = rng(9127);
  g.fillStyle = '#a19c92'; g.fillRect(0, 0, S, S);                       // the mortar
  let y = 0;
  const rows = [];
  while (y < S) { let h = 36 + Math.floor(r() * 26); if (S - y - h < 34) h = S - y; rows.push([y, h]); y += h; }
  for (const [y0, h] of rows) {
    let x = -Math.floor(r() * 80);
    while (x < S) {
      const w = 60 + Math.floor(r() * 110), k = r();
      // the local limestone: grey with a brown or a bluish cast, some stones lighter, weathered
      const base = k < 0.15 ? [196, 182, 160] : k < 0.35 ? [152, 148, 143] : k < 0.5 ? [182, 162, 134] : [170, 163, 151];
      const v = 0.82 + r() * 0.3;
      for (const off of [0, S, -S]) {
        const x0 = x + off + 2 + r() * 2, y1 = y0 + 2 + r() * 2, ww = w - 4 - r() * 3, hh = h - 4 - r() * 2;
        if (x0 > S || x0 + ww < 0) continue;
        const gr = g.createLinearGradient(0, y1, 0, y1 + hh);
        gr.addColorStop(0, `rgb(${base[0] * v * 1.1 | 0},${base[1] * v * 1.1 | 0},${base[2] * v * 1.1 | 0})`);
        gr.addColorStop(1, `rgb(${base[0] * v * 0.86 | 0},${base[1] * v * 0.86 | 0},${base[2] * v * 0.86 | 0})`);
        g.fillStyle = gr;
        g.beginPath();                                                    // a rough-hewn block: its corners knocked off
        const cut = () => 2 + r() * 6;
        g.moveTo(x0 + cut(), y1); g.lineTo(x0 + ww - cut(), y1); g.lineTo(x0 + ww, y1 + cut()); g.lineTo(x0 + ww, y1 + hh - cut());
        g.lineTo(x0 + ww - cut(), y1 + hh); g.lineTo(x0 + cut(), y1 + hh); g.lineTo(x0, y1 + hh - cut()); g.lineTo(x0, y1 + cut()); g.closePath(); g.fill();
        g.fillStyle = 'rgba(20,16,12,0.35)'; g.fillRect(x0 + 2, y1 + hh - 2, ww - 4, 2);          // the shadow under it
      }
      x += w;
    }
  }
  for (let i = 0; i < 9000; i++) { const a = r(); g.fillStyle = a < 0.5 ? `rgba(0,0,0,${0.12 * r()})` : `rgba(255,248,235,${0.1 * r()})`; g.fillRect(r() * S, r() * S, 1 + r() * 3, 1 + r() * 2); }
  for (let i = 0; i < 26; i++) {                                         // streaks where the water runs down
    const x = r() * S, w = 4 + r() * 18, gr = g.createLinearGradient(0, 0, 0, S);
    gr.addColorStop(0, 'rgba(30,26,20,0)'); gr.addColorStop(0.5, `rgba(30,26,20,${0.08 + r() * 0.1})`); gr.addColorStop(1, 'rgba(30,26,20,0)');
    g.fillStyle = gr; g.fillRect(x, 0, w, S); if (x + w > S) g.fillRect(x - S, 0, w, S);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

// a geometry built from strips and quads; every surface keeps its own vertices (sharp edges between surfaces)
function mesher() {
  const P = [], U = [], C = [], I = [];
  const M = {
    v(x, y, z, u, v, c) { P.push(x, y, z); U.push(u, v); C.push(c[0], c[1], c[2]); return P.length / 3 - 1; },
    quad(a, b, c, d) { I.push(a, b, c, a, c, d); },
    // rows: arrays of vertex ids along the strip, two (or more) rows across it
    strip(A, B) { for (let i = 0; i < A.length - 1; i++) M.quad(A[i], A[i + 1], B[i + 1], B[i]); },
    geo() {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
      g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
      g.setIndex(I); g.computeVertexNormals();
      return g;
    },
  };
  return M;
}

// boxes with vertex colours (s: size across, up, along; o: offset; r: rotation), merged
function boxes(list) {
  const pos = [], nrm = [], col = [], c = new THREE.Color(), m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  for (const b of list) {
    let g = b.geo ? b.geo.clone() : new THREE.BoxGeometry(b.s[0], b.s[1], b.s[2]);
    m.compose(new THREE.Vector3(...(b.o || [0, 0, 0])), q.setFromEuler(e.set(...(b.r || [0, 0, 0]), 'YXZ')), new THREE.Vector3(1, 1, 1));
    g.applyMatrix4(m);
    if (g.index) g = g.toNonIndexed();
    c.set(b.c);
    const P = g.attributes.position, N = g.attributes.normal;
    for (let i = 0; i < P.count; i++) { pos.push(P.getX(i), P.getY(i), P.getZ(i)); nrm.push(N.getX(i), N.getY(i), N.getZ(i)); col.push(c.r, c.g, c.b); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

// ------------------------------------------------------------ the train
// local frame: x across, y up from the top of the rails, z along (+z: the front); a vehicle is `len` long
const RED = '#c0161e', RED_D = '#9a1118', GLASS = '#1c2329', ROOF = '#8e9296', UNDER = '#1d1e20', BOGIE = '#2c2d2f', YELLOW = '#f0bd00';
function coach(first) {
  const L = 18, list = [
    { s: [2.65, 0.95, L], o: [0, 1.52, 0], c: RED },                      // below the windows
    { s: [2.66, 0.86, L - 2.6], o: [0, 2.43, 0], c: GLASS },               // the band of windows
    { s: [2.65, 0.5, L], o: [0, 3.11, 0], c: RED },                       // above them
    { s: [2.5, 0.3, L - 0.2], o: [0, 3.46, 0], c: ROOF }, { s: [2.0, 0.16, L - 0.6], o: [0, 3.64, 0], c: ROOF },
    { s: [2.3, 0.5, L - 1.6], o: [0, 0.82, 0], c: UNDER },
    { s: [2.2, 0.62, 2.6], o: [0, 0.45, -L / 2 + 2.6], c: BOGIE }, { s: [2.2, 0.62, 2.6], o: [0, 0.45, L / 2 - 2.6], c: BOGIE },
    { s: [1.9, 2.35, 0.7], o: [0, 2.15, -L / 2 - 0.2], c: '#202224' }, { s: [1.9, 2.35, 0.7], o: [0, 2.15, L / 2 + 0.2], c: '#202224' },
  ];
  for (let i = 0; i < 7; i++) list.push({ s: [2.67, 0.86, 0.34], o: [0, 2.43, -6.15 + i * 2.05], c: RED });     // window pillars
  for (const z of [-L / 2 + 0.75, L / 2 - 0.75]) {                       // the doors at both ends, a window in each
    list.push({ s: [2.67, 2.2, 0.95], o: [0, 2.12, z], c: RED_D }, { s: [2.68, 0.7, 0.55], o: [0, 2.6, z], c: GLASS });
  }
  if (first) list.push({ s: [2.672, 0.13, L - 3.2], o: [0, 2.94, 0], c: YELLOW });                           // the yellow band of the first class
  list.push({ s: [2.672, 0.07, L], o: [0, 1.0, 0], c: '#6a0d12' });
  return { geo: boxes(list), len: L };
}
function loco() {
  const L = 16, list = [
    { s: [2.65, 2.5, L - 1.7], o: [0, 2.32, 0], c: RED },
    { s: [2.4, 0.3, L - 2.2], o: [0, 3.72, 0], c: ROOF },
    { s: [2.4, 0.6, L - 1.0], o: [0, 0.82, 0], c: UNDER },
    { s: [2.3, 0.72, 3.2], o: [0, 0.48, -4.25], c: BOGIE }, { s: [2.3, 0.72, 3.2], o: [0, 0.48, 4.25], c: BOGIE },
  ];
  for (const sg of [-1, 1]) {
    const z = sg * (L / 2 - 0.95);
    list.push({ s: [2.6, 2.3, 1.6], o: [0, 2.22, z], c: RED });                                          // the cab
    list.push({ s: [2.62, 0.55, 0.5], o: [0, 3.55, sg * (L / 2 - 0.5)], r: [-sg * 0.5, 0, 0], c: RED });     // the roof rounded down to the front
    list.push({ s: [2.1, 0.86, 0.08], o: [0, 2.95, sg * (L / 2 - 0.14)], r: [sg * 0.18, 0, 0], c: GLASS });   // windscreen
    list.push({ s: [0.12, 0.86, 0.08], o: [0, 2.95, sg * (L / 2 - 0.12)], r: [sg * 0.18, 0, 0], c: RED });
    list.push({ s: [2.5, 0.55, 0.25], o: [0, 1.0, sg * (L / 2 + 0.02)], c: '#16171a' });                     // buffer beam
    list.push({ s: [0.45, 0.4, 0.5], o: [0, 1.0, sg * (L / 2 + 0.25)], c: '#3a3b3e' });                      // central buffer
    list.push({ s: [2.0, 0.22, 0.1], o: [0, 1.28, sg * (L / 2 + 0.05)], c: YELLOW });                         // warning stripe
    list.push({ s: [2.67, 0.72, 0.9], o: [0, 2.95, sg * (L / 2 - 1.05)], c: GLASS });                        // side windows of the cab
    list.push({ s: [2.67, 1.9, 0.72], o: [0, 2.15, sg * (L / 2 - 2.0)], c: RED_D });                         // cab doors
  }
  for (const z of [-4.6, -1.6, 1.4, 4.4]) list.push({ s: [2.67, 0.78, 2.2], o: [0, 2.95, z], c: '#7f141a' });   // grilles
  // roof: equipment, two pantographs (the rear one raised to the wire)
  list.push({ s: [1.3, 0.35, 4.0], o: [0, 3.95, 0], c: '#6d7176' });
  for (const [z, up] of [[-3.6, true], [3.6, false]]) {
    list.push({ s: [1.0, 0.14, 1.3], o: [0, 3.92, z], c: '#444' });
    if (up) {
      list.push({ s: [0.06, 1.05, 0.06], o: [0, 4.4, z - 0.35], r: [0.6, 0, 0], c: '#555' }, { s: [0.06, 1.05, 0.06], o: [0, 5.0, z - 0.35], r: [-0.6, 0, 0], c: '#555' });
      list.push({ s: [1.7, 0.06, 0.28], o: [0, 5.43, z - 0.35], c: '#333' });
    } else list.push({ s: [0.06, 0.06, 1.6], o: [0, 4.05, z], c: '#555' }, { s: [1.6, 0.06, 0.2], o: [0, 4.1, z + 0.6], c: '#333' });
  }
  list.push({ s: [2.672, 0.07, L - 1.7], o: [0, 1.06, 0], c: '#6a0d12' });
  const lights = [];
  for (const [x, y] of [[-0.82, 1.55], [0.82, 1.55], [0, 3.48]]) lights.push({ s: [0.26, 0.2, 0.06], o: [x, y, L / 2 + 0.04], c: LIGHT });
  return { geo: boxes(list), lights: boxes(lights), len: L };
}

// ------------------------------------------------------------ the module
export async function loadRail(W, base) {
  let D;
  try { const r = await fetch(base + 'rail.json'); if (!r.ok) return null; D = await r.json(); } catch (e) { return null; }
  const scene = W.scene, gh = W.groundH;
  const n = D.line.length, ST = D.step, LEN = (n - 1) * ST;
  const LX = new Float32Array(n), LY = new Float32Array(n), LZ = new Float32Array(n), TX = new Float32Array(n), TZ = new Float32Array(n);
  D.line.forEach((p, i) => { LX[i] = p[0]; LY[i] = p[1]; LZ[i] = p[2]; });
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), dx = LX[b] - LX[a], dz = LZ[b] - LZ[a], l = Math.hypot(dx, dz) || 1;
    TX[i] = dx / l; TZ[i] = dz / l;
  }
  // a point of the line s metres from the station: position (rails), direction (towards the west), and the side (to the right)
  const at = (s, o = {}) => {
    const f = clamp(s / ST, 0, n - 1.0001), i = Math.floor(f), u = f - i;
    o.x = LX[i] + (LX[i + 1] - LX[i]) * u; o.y = LY[i] + (LY[i + 1] - LY[i]) * u; o.z = LZ[i] + (LZ[i + 1] - LZ[i]) * u;
    let tx = TX[i] + (TX[i + 1] - TX[i]) * u, tz = TZ[i] + (TZ[i + 1] - TZ[i]) * u; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
    o.tx = tx; o.tz = tz; o.sx = -tz; o.sz = tx;
    return o;
  };
  const yr = s => { const f = clamp(s / ST, 0, n - 1.0001), i = Math.floor(f); return LY[i] + (LY[i + 1] - LY[i]) * (f - i); };
  // where on the line is (x, z): s, the offset to its side (u, metres to the right), the distance. A grid of 40 m cells
  const CELL = 40, grid = new Map(), gk = (i, j) => i * 65536 + j;
  for (let i = 0; i < n - 1; i++) {
    const i0 = Math.floor(Math.min(LX[i], LX[i + 1]) / CELL), i1 = Math.floor(Math.max(LX[i], LX[i + 1]) / CELL), j0 = Math.floor(Math.min(LZ[i], LZ[i + 1]) / CELL), j1 = Math.floor(Math.max(LZ[i], LZ[i + 1]) / CELL);
    for (let a = i0; a <= i1; a++) for (let b = j0; b <= j1; b++) { const k = gk(a, b); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i); }
  }
  const PR = { s: 0, u: 0, d: 1e9 };
  function project(x, z, out = PR) {
    out.d = 1e9;
    const ci = Math.floor(x / CELL), cj = Math.floor(z / CELL);
    for (let a = ci - 1; a <= ci + 1; a++) for (let b = cj - 1; b <= cj + 1; b++) {
      const list = grid.get(gk(a, b));
      if (!list) continue;
      for (const i of list) {
        const ax = LX[i], az = LZ[i], ux = LX[i + 1] - ax, uz = LZ[i + 1] - az, l2 = ux * ux + uz * uz;
        const t = clamp(((x - ax) * ux + (z - az) * uz) / l2, 0, 1), px = ax + ux * t, pz = az + uz * t, d = Math.hypot(x - px, z - pz);
        if (d < out.d) { out.d = d; out.s = (i + t) * ST; const l = Math.sqrt(l2); out.u = ((x - ax) * -uz + (z - az) * ux) / l; }
      }
    }
    return out.d < 1e8 ? out : null;
  }

  // ---------------- the viaducts: arches, piers, abutments ----------------
  const V = D.viaduct, VS0 = V.s0, VS1 = V.s1;
  const bridges = [];
  function layout(s0, s1, kind) {
    const lw = kind === 'lw', L = s1 - s0;
    let span, pier, k;
    if (lw) { k = LW_ARCHES; span = LW_SPAN; pier = (L - k * span) / (k - 1); }
    else {
      let hmax = 0;
      for (let s = s0; s <= s1; s += 2) hmax = Math.max(hmax, yr(s) - gh(at(s, _p).x, _p.z));
      const want = hmax > 25 ? 15 : hmax > 12 ? 10 : Math.max(4.5, (hmax - 2.5) * 1.1);
      pier = 0.12 * want + 0.9;
      k = Math.max(1, Math.round((L + pier) / (want + pier)));
      span = (L - (k - 1) * pier) / k;
    }
    const B = { kind, s0, s1, w: lw ? W_LW : 2.2, deck: lw ? DECK.lw : DECK.gen, arches: [], piers: [], name: lw ? 'Landwasserviadukt' : 'Viadukt' };
    for (let i = 0; i < k; i++) {
      const a = s0 + i * (span + pier), b = a + span, c = (a + b) / 2, yc = yr(c) - B.deck;
      // the rise: a half circle where there is room for it, flatter over low ground
      let gmax = -1e9;
      for (const s of [a, a + 1, b - 1, b]) gmax = Math.max(gmax, gh(at(s, _p).x, _p.z));
      const f = lw ? span / 2 : Math.max(1.2, Math.min(span / 2, yc - gmax - 1.5)), R = (span * span / 4 + f * f) / (2 * f);
      B.arches.push({ a, b, c, yc, f, R, ys: yc - f, k: i });
    }
    // piers between the arches, abutments at the ends (the one in the cliff goes into the rock)
    const ends = lw ? [[s0 - 7, s0, 0], [s1, s1 + 8, k - 1]] : [[s0 - 5, s0, 0], [s1, s1 + 5, k - 1]];
    for (let i = 0; i < k - 1; i++) B.piers.push({ a: B.arches[i].b, b: B.arches[i + 1].a, top: Math.min(B.arches[i].ys, B.arches[i + 1].ys) });
    for (const [a, b, ai] of ends) B.piers.push({ a, b, top: B.arches[ai].ys, end: true });
    for (const p of B.piers) {
      let g = 1e9;
      for (let s = p.a - 3; s <= p.b + 3; s += 1.5) for (const u of [-B.w - 3, 0, B.w + 3]) { at(s, _p); g = Math.min(g, gh(_p.x + _p.sx * u, _p.z + _p.sz * u)); }
      p.bot = g - 4;
    }
    B.e0 = s0 - (lw ? 7 : 5); B.e1 = s1 + (lw ? 8 : 5);
    return B;
  }
  const _p = {}, _q = {};
  bridges.push(layout(VS0, VS1, 'lw'));
  for (const [a, b] of D.bridges) bridges.push(layout(a - 4, b + 4, 'gen'));
  const LWB = bridges[0];
  // the underside of the bridge at s: the arch's intrados, or (over a pier) its top
  function under(B, s) {
    for (const A of B.arches) if (s >= A.a && s <= A.b) { const x = s - A.c; return A.yc - A.R + Math.sqrt(Math.max(0, A.R * A.R - x * x)); }
    for (const p of B.piers) if (s >= p.a - 0.01 && s <= p.b + 0.01) return p.top;
    return -1e9;
  }

  const stoneMat = new THREE.MeshLambertMaterial({ map: stoneTexture(), vertexColors: true });
  const M = mesher();
  const shade = (k, tint = [1, 1, 1]) => [k * tint[0], k * tint[1], k * tint[2]];
  for (const B of bridges) {
    const w = B.w;
    // where along the bridge to put vertices: every half metre in the arches, the ends of everything
    const S = new Set();
    for (const A of B.arches) for (let s = A.a; s <= A.b + 1e-6; s += Math.min(0.5, (A.b - A.a) / 8)) S.add(+s.toFixed(3));
    for (const p of B.piers) { S.add(+p.a.toFixed(3)); S.add(+p.b.toFixed(3)); if (p.b - p.a > 0.1) { S.add(+(p.a + 0.002).toFixed(3)); S.add(+(p.b - 0.002).toFixed(3)); } }
    const SL = [...S].sort((a, b) => a - b);
    // the two faces of the spandrels: from the cornice down to the intrados (over a pier: to its top), the arch ring lighter
    for (const sg of [-1, 1]) {
      const r0 = [], r1 = [], r2 = [], r3 = [];
      for (const s of SL) {
        at(s, _p);
        const x = _p.x + _p.sx * w * sg, z = _p.z + _p.sz * w * sg, yt = yr(s) - 0.95, yb = Math.min(under(B, s), yt - 0.2);
        const inArch = B.arches.some(A => s > A.a + 0.01 && s < A.b - 0.01), y1 = inArch ? Math.min(yt, yb + RING) : yb;
        const u = s / STONE;
        r0.push(M.v(x, yb, z, u, yb / STONE, shade(0.92, [1.06, 1.02, 0.96])));
        r1.push(M.v(x, y1, z, u, y1 / STONE, shade(0.92, [1.06, 1.02, 0.96])));
        r2.push(M.v(x, y1, z, u, y1 / STONE, shade(0.8)));
        r3.push(M.v(x, yt, z, u, yt / STONE, shade(0.84)));
      }
      if (sg > 0) { M.strip(r0, r1); M.strip(r2, r3); } else { M.strip(r1, r0); M.strip(r3, r2); }
    }
    // walls across the bridge at s, from y0 up to y1, looking along +t (dir 1) or -t (dir -1)
    const wall = (s, y0, y1, dir) => {
      if (y1 - y0 < 0.01) return;
      at(s, _p);
      const v = (u, y, k) => M.v(_p.x + _p.sx * u, y, _p.z + _p.sz * u, u / STONE, y / STONE, shade(k));
      const a = v(-w, y1, 0.8), b = v(w, y1, 0.8), c = v(w, y0, 0.72), d = v(-w, y0, 0.72);
      if (dir > 0) M.quad(a, b, c, d); else M.quad(b, a, d, c);
    };
    for (const p of B.piers) if (!p.end) {
      const A0 = B.arches.find(A => Math.abs(A.b - p.a) < 0.01), A1 = B.arches.find(A => Math.abs(A.a - p.b) < 0.01);
      if (A0) wall(p.a, p.top, A0.ys, -1);
      if (A1) wall(p.b, p.top, A1.ys, 1);
    }
    wall(B.e0, under(B, B.e0 + 0.01), yr(B.e0) - 0.95, -1);
    wall(B.e1, under(B, B.e1 - 0.01), yr(B.e1) - 0.95, 1);
    // the intrados of every arch
    for (const A of B.arches) {
      const L0 = [], L1 = [];
      for (let s = A.a; s <= A.b + 1e-6; s += Math.min(0.5, (A.b - A.a) / 8)) {
        at(s, _p); const y = under(B, s);
        L0.push(M.v(_p.x - _p.sx * w, y, _p.z - _p.sz * w, s / STONE, -w / STONE, shade(0.55)));
        L1.push(M.v(_p.x + _p.sx * w, y, _p.z + _p.sz * w, s / STONE, w / STONE, shade(0.55)));
      }
      M.strip(L0, L1);
    }
    // cornice, parapets, the ballast between them: a profile swept along the whole bridge (abutments too)
    const prof = [[w, -0.95], [w + 0.3, -0.95], [w + 0.3, -0.6], [w + 0.14, -0.52], [w + 0.14, 0.72], [w - 0.3, 0.72], [w - 0.3, -0.3]];
    const full = [...prof, ...prof.slice().reverse().map(([u, y]) => [-u, y])];
    const cols = [0.55, 0.85, 0.95, 0.85, 1.0, 0.8, 0.6, 0.78, 0.6, 0.8, 1.0, 0.85, 0.95, 0.85];
    const SA = []; for (let s = B.e0; s < B.e1; s += 1) SA.push(s); SA.push(B.e1);
    for (let k = 0; k < full.length - 1; k++) {
      if (full[k][0] === full[k + 1][0] && full[k][1] === full[k + 1][1]) continue;
      const deck = k === prof.length - 1, A0 = [], A1 = [];
      for (const s of SA) {
        at(s, _p); const y = yr(s);
        for (const [arr, [u, dy]] of [[A0, full[k]], [A1, full[k + 1]]]) {
          const c = deck ? [0.34, 0.32, 0.3] : shade(cols[k] || 0.8, [1.05, 1.02, 0.97]);
          arr.push(M.v(_p.x + _p.sx * u, y + dy, _p.z + _p.sz * u, s / STONE, (deck ? u : dy + u * 0.3) / STONE, c));
        }
      }
      M.strip(A0, A1);
    }
    // piers and abutments: battered blocks from the springing down into the ground (straight in plan, square to the line)
    for (const p of B.piers) {
      const c = (p.a + p.b) / 2, half = (p.b - p.a) / 2, H = p.top - p.bot;
      at(c, _p);
      const corner = (along, across, y) => [_p.x + _p.tx * along + _p.sx * across, y, _p.z + _p.tz * along + _p.sz * across];
      const lev = [p.top, p.top - H * 0.35, p.bot];
      const ring = y => { const d = p.top - y, hl = half + d * BATTER.l, ht = w + d * BATTER.t; return [[-hl, -ht], [hl, -ht], [hl, ht], [-hl, ht]]; };
      for (let f = 0; f < 4; f++) {
        const rows = lev.map((y, li) => {
          const R = ring(y), a = R[f], b = R[(f + 1) % 4], k = li === 0 ? 0.82 : li === 1 ? 0.72 : 0.5;
          const pa = corner(a[0], a[1], y), pb = corner(b[0], b[1], y);
          const ua = f % 2 ? a[1] : a[0], ub = f % 2 ? b[1] : b[0];
          return [M.v(...pa, ua / STONE + c / STONE, y / STONE, shade(k)), M.v(...pb, ub / STONE + c / STONE, y / STONE, shade(k))];
        });
        for (let li = 0; li < rows.length - 1; li++) M.quad(rows[li][0], rows[li][1], rows[li + 1][1], rows[li + 1][0]);
      }
    }
  }
  const bridgeMesh = new THREE.Mesh(M.geo(), stoneMat);
  bridgeMesh.castShadow = bridgeMesh.receiveShadow = true; bridgeMesh.matrixAutoUpdate = false;
  scene.add(bridgeMesh);

  // ---------------- the tunnel portals: a dressed stone frame round a horseshoe, and the dark inside ----------------
  const portals = [];
  const voidMat = new THREE.MeshBasicMaterial({ color: '#050506', side: THREE.DoubleSide });
  function portal(s, dir) {                    // dir: +1 = the tunnel lies towards smaller s (the face looks west), -1 the other way
    const y0 = yr(s), shape = new THREE.Shape(), hole = new THREE.Path(), HW = 2.35, HS = 4.3;
    shape.moveTo(-4.4, -2.5); shape.lineTo(4.4, -2.5); shape.lineTo(4.4, 8.6); shape.lineTo(-4.4, 8.6); shape.lineTo(-4.4, -2.5);
    hole.moveTo(-HW, -0.4); hole.lineTo(-HW, HS); hole.absarc(0, HS, HW, Math.PI, 0, true); hole.lineTo(HW, -0.4); hole.lineTo(-HW, -0.4);
    shape.holes.push(hole);
    const g = new THREE.ExtrudeGeometry(shape, { depth: 4.5, bevelEnabled: false, curveSegments: 14 });
    // (uv: metres / STONE; a lighter tint for the dressed stone)
    const P = g.attributes.position, UV = g.attributes.uv, col = new Float32Array(P.count * 3);
    for (let i = 0; i < P.count; i++) { UV.setXY(i, (P.getX(i) + P.getZ(i)) / STONE, P.getY(i) / STONE); col[i * 3] = 1.08; col[i * 3 + 1] = 1.04; col[i * 3 + 2] = 0.98; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const m = new THREE.Mesh(g, stoneMat);
    at(s, _p);
    // the frame's face 0.6 m out of the rock, its depth into the tunnel
    const fx = _p.tx * dir, fz = _p.tz * dir;           // out of the tunnel
    m.position.set(_p.x + fx * 0.6, y0, _p.z + fz * 0.6);
    m.rotation.y = Math.atan2(-fx, -fz);                 // its local +z (the extrusion) into the tunnel
    m.castShadow = m.receiveShadow = true;
    scene.add(m);
    // the dark: the horseshoe swept 30 m into the tunnel along the line, closed at the end
    const VM = mesher(), rows = [], prof = [];
    for (let a = 0; a <= 14; a++) { const t = Math.PI * a / 14; prof.push([-Math.cos(t) * HW, HS + Math.sin(t) * HW]); }
    const shp = [[-HW, -0.4], ...prof, [HW, -0.4], [-HW, -0.4]];
    const K = [0, 0, 0];
    for (let d = 3.6; d <= 30; d += 1.5) {
      at(s - dir * d, _q);
      rows.push(shp.map(([u, y]) => VM.v(_q.x + _q.sx * u, yr(s - dir * d) + y, _q.z + _q.sz * u, 0, 0, K)));
    }
    for (let r = 0; r < rows.length - 1; r++) VM.strip(rows[r], rows[r + 1]);
    const last = rows[rows.length - 1]; for (let k = 1; k < last.length - 1; k++) VM.quad(last[0], last[k], last[k + 1], last[k + 1]);
    const vm = new THREE.Mesh(VM.geo(), voidMat); vm.matrixAutoUpdate = false; scene.add(vm);
    portals.push({ s, dir, y0 });
  }
  const tunnels = D.tunnels;
  const LWT = tunnels.find(t => Math.abs(t[1] - VS0) < 3);
  portal(VS0, 1);
  if (LWT) portal(LWT[0], -1);

  // ---------------- rails and sleepers over the viaduct and its approaches ----------------
  {
    const list = [], R0 = VS0 - 30, R1 = VS1 + 140;
    for (let s = R0; s < R1; s += 0.68) {
      at(s, _p); const y = yr(s), yaw = Math.atan2(_p.tx, _p.tz);
      list.push({ s: [1.8, 0.16, 0.24], o: [_p.x, y - 0.27, _p.z], r: [0, yaw, 0], c: '#4b4038' });
    }
    for (let s = R0; s < R1; s += 4) {
      at(s + 2, _p); const y = yr(s + 2), yaw = Math.atan2(_p.tx, _p.tz), pitch = -Math.atan2(yr(s + 4) - yr(s), 4);
      for (const u of [-0.53, 0.53]) list.push({ s: [0.07, 0.15, 4.04], o: [_p.x + _p.sx * u, y - 0.075, _p.z + _p.sz * u], r: [pitch, yaw, 0], c: '#5d5a57' });
    }
    // the ballast beyond the viaduct (on it, the deck is the ballast)
    for (let s = VS1 + 8; s < R1; s += 4) {
      at(s + 2, _p); const yaw = Math.atan2(_p.tx, _p.tz);
      list.push({ s: [3.2, 0.3, 4.05], o: [_p.x, Math.max(yr(s + 2) - 0.45, gh(_p.x, _p.z) - 0.1), _p.z], r: [0, yaw, 0], c: '#4a4744' });
    }
    const m = new THREE.Mesh(boxes(list), new THREE.MeshLambertMaterial({ vertexColors: true }));
    m.matrixAutoUpdate = false; m.receiveShadow = true; scene.add(m);
  }

  // ---------------- the overhead line ----------------
  // masts: on the viaduct over every pier on the outside of the curve (bolted to the cornice), beyond it every 40 m beside
  // the track; a cantilever over the track carries the contact wire (5.3 m over the rails) and the catenary above it
  const masts = [], wires = [];
  {
    const SIDE = 1;                          // the outside of the curve
    const list = [], spots = [];
    for (const p of LWB.piers) if (!p.end) spots.push({ s: (p.a + p.b) / 2, deck: true });
    spots.push({ s: VS1 + 4, deck: true });
    for (let s = VS1 + 44; s < VS1 + 420; s += 40) spots.push({ s, deck: false });
    for (const m of spots) {
      at(m.s, _p); const y = yr(m.s), u = SIDE * (m.deck ? W_LW + 0.62 : 3.1);
      const x = _p.x + _p.sx * u, z = _p.z + _p.sz * u, base = m.deck ? y - 1.1 : gh(x, z) - 0.5, top = y + 7.4, yaw = Math.atan2(_p.tx, _p.tz);
      list.push({ s: [0.36, top - base, 0.28], o: [x, (top + base) / 2, z], r: [0, yaw, 0], c: '#6c7470' });
      if (m.deck) list.push({ s: [0.9, 0.35, 0.5], o: [_p.x + _p.sx * SIDE * (W_LW + 0.35), y - 0.75, _p.z + _p.sz * SIDE * (W_LW + 0.35)], r: [0, yaw, 0], c: '#55595c' });
      // the cantilever: a tube out over the track and a stay below it
      const reach = Math.abs(u) + 0.4, mx = _p.x + _p.sx * SIDE * (Math.abs(u) - reach / 2), mz = _p.z + _p.sz * SIDE * (Math.abs(u) - reach / 2);
      list.push({ s: [reach, 0.09, 0.09], o: [mx, y + 6.5, mz], r: [0, yaw, 0], c: '#8a8f93' });
      list.push({ s: [reach, 0.07, 0.07], o: [mx, y + 5.75, mz], r: [0, yaw, SIDE * 0.22 * (_p.sx >= 0 ? 1 : 1)], c: '#8a8f93' });
      list.push({ s: [0.25, 0.25, 0.25], o: [_p.x, y + 5.35, _p.z], c: '#3c3f42' });
      masts.push({ x, z, c: Math.cos(yaw), s: Math.sin(yaw), hx: 0.5, hz: 0.5, y0: base, y1: top, key: 'm' + m.s.toFixed(0) });
      m.x = _p.x; m.z = _p.z; m.y = y;
    }
    // the wires: from the portal (anchored in its frame) from mast to mast
    const pts = [{ x: at(VS0 + 0.5, _p).x, z: _p.z, y: yr(VS0 + 0.5), s: VS0 + 0.5 }, ...spots.map(m => ({ x: m.x, z: m.z, y: m.y, s: m.s }))];
    const ropeP = [], ropeO = [], ropeI = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      for (const [h, main] of [[5.3, true], [6.45, false]]) {
        const ay = a.y + h, by = b.y + h, sag = main ? 0.05 : 0.35;
        if (main) wires.push({ ax: a.x, ay: ay + 0.55, az: a.z, bx: b.x, by: by + 0.55, bz: b.z, sag: 0.1, key: 'fl' + i, hit: 'Fahrleitung', under: 'UNTER DER FAHRLEITUNG DURCH!', over: 'KNAPP ÜBER DIE FAHRLEITUNG!', uy: 5.5,
          minx: Math.min(a.x, b.x) - 2, maxx: Math.max(a.x, b.x) + 2, minz: Math.min(a.z, b.z) - 2, maxz: Math.max(a.z, b.z) + 2 });
        const N = Math.max(3, Math.round(Math.hypot(b.x - a.x, b.z - a.z) / 6)), dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz), px = dz / l, pz = -dx / l;
        const v0 = ropeP.length / 3;
        for (let k = 0; k <= N; k++) {
          const t = k / N, x = a.x + dx * t, z = a.z + dz * t, y = ay + (by - ay) * t - sag * 4 * t * (1 - t);
          for (const [ox, oy, oz] of [[0, 1, 0], [0, -1, 0], [px, 0, pz], [-px, 0, -pz]]) { ropeP.push(x, y, z); ropeO.push(ox, oy, oz); }
          if (k < N) { const q = v0 + k * 4, r = q + 4; ropeI.push(q, q + 1, r, q + 1, r + 1, r, q + 2, q + 3, r + 2, q + 3, r + 3, r + 2); }
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(ropeP, 3)); g.setAttribute('off', new THREE.Float32BufferAttribute(ropeO, 3)); g.setIndex(ropeI);
    const mat = new THREE.MeshBasicMaterial({ color: '#2a2b2d', side: THREE.DoubleSide, transparent: true, depthWrite: false });
    mat.onBeforeCompile = sh => {
      sh.vertexShader = 'attribute vec3 off;\nvarying float vFade;\n' + sh.vertexShader.replace('#include <begin_vertex>',
        'float dCam = distance(cameraPosition, (modelMatrix * vec4(position, 1.0)).xyz);\n' +
        'vFade = clamp(1.0 - (dCam - 300.0) / 1500.0, 0.0, 1.0);\n' +
        'vec3 transformed = position + off * max(0.012, dCam * 0.0008);');
      sh.fragmentShader = 'varying float vFade;\n' + sh.fragmentShader.replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.a *= vFade;');
    };
    const wm = new THREE.Mesh(g, mat); wm.matrixAutoUpdate = false; wm.frustumCulled = false; scene.add(wm);
    const mm = new THREE.Mesh(boxes(list), new THREE.MeshLambertMaterial({ vertexColors: true })); mm.matrixAutoUpdate = false; mm.castShadow = true; scene.add(mm);
  }

  // ---------------- the train ----------------
  const LOCO = loco(), C2 = coach(false), C1 = coach(true), GAP = 0.7;
  const CONSIST = [LOCO, C1, C2, C2, C2, C2, C2];
  const TLEN = CONSIST.reduce((a, v) => a + v.len + GAP, -GAP);
  const NT = 3;
  const bodyMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const mk = (geo, count, mat = bodyMat) => { const m = new THREE.InstancedMesh(geo, mat, count); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false; m.castShadow = true; scene.add(m); return m; };
  const meshLoco = mk(LOCO.geo, NT), meshC1 = mk(C1.geo, NT), meshC2 = mk(C2.geo, NT * 5), meshLight = mk(LOCO.lights, NT, new THREE.MeshBasicMaterial({ vertexColors: true, fog: true }));
  meshLight.castShadow = false;
  for (const m of [meshLoco, meshC1, meshC2]) for (let i = 0; i < m.count; i++) m.setColorAt(i, new THREE.Color(1, 1, 1));
  // the trains: head s (metres from the station; they run westwards, s growing), speed, state
  const S_WAIT = VS0 - 36, S_GOAL = VS1 - 20;
  const trains = Array.from({ length: NT }, (_, i) => ({ i, s: S_WAIT, v: 0, state: i === 0 ? 'wait' : 'off', met: false, horn: false, run: 0, cars: new Float32Array(CONSIST.length * 8) }));
  const MID = at((VS0 + VS1) / 2, {});
  // how dark a vehicle is in the tunnel (1: daylight)
  const inTunnel = s => { for (const [a, b] of tunnels) if (s > a && s < b) return Math.min(s - a, b - s); return 0; };
  const _m = new THREE.Matrix4(), _qq = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _one = new THREE.Vector3(1, 1, 1), _c = new THREE.Color();
  const A = {}, B = {};
  function pose() {
    let nl = 0, n1 = 0, n2 = 0;
    for (const tr of trains) {
      const show = tr.state === 'run' || tr.state === 'wait';
      let front = tr.s;
      CONSIST.forEach((veh, k) => {
        const o = k * 8, back = front - veh.len, inset = veh.len * 0.2;
        at(front - inset, A); A.y = yr(front - inset); at(back + inset, B); B.y = yr(back + inset);
        const dx = A.x - B.x, dy = A.y - B.y, dz = A.z - B.z, yaw = Math.atan2(dx, dz), pitch = -Math.atan2(dy, Math.hypot(dx, dz));
        const cx = (A.x + B.x) / 2, cy = (A.y + B.y) / 2, cz = (A.z + B.z) / 2;
        tr.cars[o] = cx; tr.cars[o + 1] = cy; tr.cars[o + 2] = cz; tr.cars[o + 3] = yaw; tr.cars[o + 4] = veh.len / 2; tr.cars[o + 5] = front; tr.cars[o + 6] = back; tr.cars[o + 7] = show ? 1 : 0;
        if (show) _m.compose(_v.set(cx, cy, cz), _qq.setFromEuler(_e.set(pitch, yaw, 0, 'YXZ')), _one);
        else _m.makeScale(0, 0, 0);
        const d = inTunnel((front + back) / 2), k2 = 1 - 0.88 * smooth(0, 16, d);
        _c.setRGB(k2, k2, k2);
        const mesh = k === 0 ? meshLoco : k === 1 ? meshC1 : meshC2, idx = k === 0 ? nl++ : k === 1 ? n1++ : n2++;
        mesh.setMatrixAt(idx, _m); mesh.setColorAt(idx, _c);
        if (k === 0) meshLight.setMatrixAt(idx, _m);
        front = back - GAP;
      });
    }
    for (const m of [meshLoco, meshC1, meshC2, meshLight]) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
  }

  // the timing: ctx = { flying, x, z, vx, vz }. Returns events ({ horn: train index }) for the sounds
  let eta = Infinity, lastD = 1e9;
  function update(dt, ctx) {
    const ev = {};
    eta = Infinity;
    if (ctx && ctx.flying) {
      const dx = MID.x - ctx.x, dz = MID.z - ctx.z, d = Math.hypot(dx, dz), c = (dx * ctx.vx + dz * ctx.vz) / Math.max(d, 1);
      if (d < 3200 && c > 6) eta = Math.max(0, d - 30) / c;
      lastD = d;
    }
    let waiting = null, busy = false;
    for (const tr of trains) {
      if (tr.state === 'wait') {
        waiting = tr;
        // off it goes when, at its speed, it will be over the river when the pilot is (it starts unseen in the tunnel)
        if (eta < (S_GOAL - tr.s) / V_RUN + 1.5) { tr.state = 'run'; tr.v = V_RUN; tr.met = false; tr.horn = false; tr.run++; }
      }
      if (tr.state === 'run') {
        let vt = V_RUN * 1.25;
        if (eta < Infinity && !tr.met) {
          const rem = S_GOAL - tr.s;
          vt = rem > 0 ? clamp(rem / Math.max(eta, 0.4), 2.5, 20) : 2.5;
        }
        if (eta === Infinity && tr.s > VS0 + 20) tr.met = true;          // he has passed (or turned away): on to Schmitten
        const acc = vt > tr.v ? 0.9 : 1.3;
        tr.v += clamp(vt - tr.v, -acc * dt, acc * dt);
        tr.s += tr.v * dt;
        if (!tr.horn && tr.s > VS0 - 10) { tr.horn = true; ev.horn = tr.i; }
        if (tr.s - TLEN > Math.min(LEN - 10, VS1 + 1400)) tr.state = 'off';          // (out of sight behind Schmitten)
        if (tr.s - TLEN < VS0 + 8) busy = true;
      }
    }
    // the next one waits in the tunnel as soon as the last has left it
    if (!waiting && !busy) { const tr = trains.find(t => t.state === 'off'); if (tr) { tr.state = 'wait'; tr.s = S_WAIT; tr.v = 0; } }
    pose();
    return ev;
  }
  // for the replay: the trains as they were, and back
  const snap = () => trains.map(t => (t.state === 'run' ? t.s : t.state === 'wait' ? -1 : -2));
  function show(sn) {
    trains.forEach((t, i) => { const v = sn ? sn[i] : -2; if (v >= 0) { t.state = 'run'; t.s = v; } else if (v === -1) { t.state = 'wait'; t.s = S_WAIT; } else t.state = 'off'; });
    pose();
  }
  function reset() {
    trains.forEach((t, i) => { t.state = i === 0 ? 'wait' : 'off'; t.s = S_WAIT; t.v = 0; t.met = false; t.horn = false; });
    pose();
  }
  // the loudest train for a listener at p: 0..1 and the nearest point of it
  function loudness(p) {
    let best = 0;
    for (const tr of trains) {
      if (tr.state !== 'run') continue;
      for (let k = 0; k < CONSIST.length; k++) {
        const o = k * 8, d = Math.hypot(p.x - tr.cars[o], p.y - tr.cars[o + 1], p.z - tr.cars[o + 2]);
        const out = inTunnel(tr.cars[o + 5]) > 0 ? 0.35 : 1;
        best = Math.max(best, out * clamp(tr.v / V_RUN, 0.25, 1.4) / (1 + d * d / 2500));
      }
    }
    return best;
  }

  // ---------------- what a pilot can hit ----------------
  const PQ = { s: 0, u: 0, d: 0 };
  // the masonry at (s, u, y)? Returns the bridge, or null; how far outside it is (for the close passes) in out.gap
  function solid(s, u, y, m = 0, out = null) {
    for (const B of bridges) {
      if (s < B.e0 - m - 15 || s > B.e1 + m + 15) continue;
      const w = B.w, top = yr(clamp(s, B.e0, B.e1));
      let gap = 1e9;
      if (s >= B.e0 - m && s <= B.e1 + m) {
        // above the underside: the body of the bridge up to the parapets (between them, the ballast)
        const ss = clamp(s, B.e0, B.e1), ub = under(B, ss), lim = Math.abs(u) < w - 0.3 ? top - 0.3 : top + 0.72;
        const au = Math.abs(u) - (w + 0.3);
        if (y < lim + m && y > ub - m && au < m) return B;
        gap = Math.min(gap, Math.hypot(Math.max(0, au), y > lim ? y - lim : y < ub ? ub - y : 0));
      }
      // piers and abutments
      for (const p of B.piers) {
        if (y > p.top + m || y < p.bot) continue;
        const d = p.top - y, hl = (p.b - p.a) / 2 + d * BATTER.l, ht = w + d * BATTER.t, c = (p.a + p.b) / 2;
        const os = Math.abs(s - c) - hl, ou = Math.abs(u) - ht;
        if (os < m && ou < m) return B;
        gap = Math.min(gap, Math.hypot(Math.max(0, os), Math.max(0, ou)));
      }
      if (out) out.gap = Math.min(out.gap, gap);
    }
    return null;
  }
  // the portals: the frame (and the tunnel behind it)
  function inPortal(s, u, y, m = 0) {
    for (const p of portals) {
      const d = (p.s - s) * p.dir;             // metres into the tunnel
      if (d < -0.6 - m || d > 4.5 + m) continue;
      const dy = y - p.y0;
      if (Math.abs(u) < 4.4 + m && dy > -2.5 - m && dy < 8.6 + m) return Math.abs(u) < 2.3 && dy < 4.3 + Math.sqrt(Math.max(0, 2.35 * 2.35 - u * u)) && d > 0 ? 'Landwassertunnel' : 'Tunnelportal';
    }
    return null;
  }
  // a vehicle of a train at (x, y, z)? (local box test)
  function trainAt(x, y, z, m = 0, near = null) {
    for (const tr of trains) {
      if (tr.state !== 'run') continue;
      for (let k = 0; k < CONSIST.length; k++) {
        const o = k * 8, dx = x - tr.cars[o], dz = z - tr.cars[o + 2];
        if (Math.abs(dx) > 30 || Math.abs(dz) > 30) continue;
        const cs = Math.cos(tr.cars[o + 3]), sn = Math.sin(tr.cars[o + 3]), lx = dx * cs - dz * sn, lz = dx * sn + dz * cs, ly = y - tr.cars[o + 1];
        const ox = Math.abs(lx) - 1.4, oz = Math.abs(lz) - tr.cars[o + 4], oy = ly < 0 ? -ly : ly - 3.8;
        if (ox < m && oz < m && oy < m) return tr;
        if (near) { const g = Math.hypot(Math.max(0, ox), Math.max(0, oy), Math.max(0, oz)); if (g < near.gap) { near.gap = g; near.tr = tr; } }
      }
    }
    return null;
  }
  // is a train over the stretch s0..s1 of the line?
  const trainOver = (a, b) => trains.some(tr => tr.state === 'run' && tr.s > a && tr.s - TLEN < b);

  // the path of this frame (p -> q); fly: in the suit (passes count); seen: what was rewarded already. Returns what was hit
  const NEAR = { gap: 1e9, tr: null };
  function check(px, py, pz, qx, qy, qz, fly, seen, bonus) {
    const q = project(qx, qz, PQ);
    if (!q || q.d > 90) return null;
    const s = q.s, u = q.u;
    NEAR.gap = 1e9; NEAR.tr = null;
    const B = solid(s, u, qy, 0.4, NEAR);
    if (B) return B.name;
    const pt = inPortal(s, u, qy, 0.3);
    if (pt) return pt;
    for (const mm of masts) {
      const dx = qx - mm.x, dz = qz - mm.z;
      if (Math.abs(dx) > 20 || Math.abs(dz) > 20) continue;
      const lx = dx * mm.c - dz * mm.s, lz = dx * mm.s + dz * mm.c, ox = Math.abs(lx) - mm.hx, oz = Math.abs(lz) - mm.hz, oy = qy < mm.y0 ? mm.y0 - qy : qy > mm.y1 ? qy - mm.y1 : 0;
      if (ox < 0.4 && oz < 0.4 && oy < 0.4) return 'Fahrleitungsmast';
      if (fly && !seen.has(mm.key) && Math.hypot(Math.max(0, ox), Math.max(0, oz), oy) < 5) { seen.add(mm.key); bonus(150, 'KNAPP AM MAST!'); }
    }
    const TN = { gap: 1e9, tr: null };
    const tr = trainAt(qx, qy, qz, 0.35, TN);
    if (tr) return 'RhB-Zug';
    if (fly) {
      if (TN.tr && TN.gap < 9 && !seen.has('tr' + TN.tr.i + '_' + TN.tr.run)) { seen.add('tr' + TN.tr.i + '_' + TN.tr.run); bonus(800, 'KNAPP AM ZUG! 🚂'); }
      if (NEAR.gap < 6 && !seen.has('vnear' + Math.round(s / 60))) { seen.add('vnear' + Math.round(s / 60)); bonus(300, 'KNAPP AM VIADUKT!'); }
      // across the line: through an arch (under the train?), or over the deck
      const p = project(px, pz, { s: 0, u: 0, d: 0 });
      if (p && p.d < 40 && Math.sign(p.u) !== Math.sign(u) && u !== 0) {
        const sc = (s + p.s) / 2, yc = (py + qy) / 2;
        for (const Bx of bridges) {
          for (const Ar of Bx.arches) {
            if (sc < Ar.a || sc > Ar.b || yc > under(Bx, sc)) continue;
            const key = 'arch' + Bx.e0.toFixed(0) + '_' + Ar.k + (u > 0 ? 'a' : 'b');
            if (seen.has(key)) continue;
            seen.add(key);
            if (Bx.kind === 'lw') {
              bonus(2000, `DURCH DEN BOGEN! (${Ar.k + 1}. von 6) 🌉`);
              if (trainOver(Ar.a - 3, Ar.b + 3)) bonus(3000, 'UNTER DEM ZUG DURCH! 🚂🔥');
            } else bonus(600, 'UNTER DEM VIADUKT DURCH!');
          }
          if (sc >= Bx.e0 && sc <= Bx.e1 && yc > yr(sc) + 0.7 && yc < yr(sc) + 14) {
            const key = 'over' + Bx.e0.toFixed(0) + (u > 0 ? 'a' : 'b');
            if (!seen.has(key)) {
              seen.add(key);
              if (trainOver(sc - 2, sc + 2) && yc < yr(sc) + 12) bonus(1500, 'ÜBER DEN ZUG! 🚂');
              else bonus(400, 'KNAPP ÜBERS VIADUKT!');
            }
          }
        }
      }
    }
    return null;
  }

  // ---------------- for the forest and the course planner ----------------
  // no tree where the viaducts stand (nor in front of their arches, nor in front of the portals)
  const BB = { x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9 };
  for (const Bx of bridges) for (let s = Bx.e0; s <= Bx.e1; s += 4) { at(s, _p); BB.x0 = Math.min(BB.x0, _p.x - 40); BB.x1 = Math.max(BB.x1, _p.x + 40); BB.z0 = Math.min(BB.z0, _p.z - 40); BB.z1 = Math.max(BB.z1, _p.z + 40); }
  for (const p of portals) { at(p.s, _p); BB.x0 = Math.min(BB.x0, _p.x - 40); BB.x1 = Math.max(BB.x1, _p.x + 40); BB.z0 = Math.min(BB.z0, _p.z - 40); BB.z1 = Math.max(BB.z1, _p.z + 40); }
  const PT = { s: 0, u: 0, d: 0 };
  function noTree(x, z) {
    if (x < BB.x0 || x > BB.x1 || z < BB.z0 || z > BB.z1) return false;
    const q = project(x, z, PT);
    if (!q) return false;
    for (const Bx of bridges) if (q.s > Bx.e0 - 6 && q.s < Bx.e1 + 6 && Math.abs(q.u) < (Bx.kind === 'lw' ? 22 : Bx.w + 7)) return true;
    for (const p of portals) if (Math.abs(q.s - p.s) < 14 && Math.abs(q.u) < 9) return true;
    return false;
  }
  // the course planner: what stands above the ground here (over the bridges: their parapets; through the arch the lines
  // are meant to take: nothing), and does a point touch any of it
  function floorAt(x, z, pad = 6) {
    if (x < BB.x0 || x > BB.x1 || z < BB.z0 || z > BB.z1) return -1e9;
    const q = project(x, z, PT);
    if (!q) return -1e9;
    const A = LWB.arches[PASS_ARCH];
    if (q.s > A.a + 1 && q.s < A.b - 1 && Math.abs(q.u) < 30) return -1e9;          // (under the deck and the overhead line)
    let f = -1e9;
    for (const Bx of bridges) {
      if (q.s < Bx.e0 - pad || q.s > Bx.e1 + pad || Math.abs(q.u) > Bx.w + 0.4 + pad) continue;
      f = Math.max(f, yr(clamp(q.s, Bx.e0, Bx.e1)) + (Bx.kind === 'lw' ? 7.5 : 2));
    }
    for (const p of portals) if (Math.abs(q.s - p.s) < 6 + pad && Math.abs(q.u) < 4.4 + pad) f = Math.max(f, p.y0 + 10);
    if (q.s > VS0 - 2 && q.s < VS1 + 420 && Math.abs(q.u) < 4 + pad) f = Math.max(f, yr(q.s) + 9);          // the overhead line
    return f;
  }
  function hitAt(x, y, z, m = 1) {
    if (x < BB.x0 || x > BB.x1 || z < BB.z0 || z > BB.z1) return null;
    const q = project(x, z, PT);
    if (!q || q.d > 60) return null;
    const B = solid(q.s, q.u, y, m);
    if (B) return B.name;
    if (q.s > VS0 - 2 && q.s < VS1 + 420 && Math.abs(q.u) < 4 + m && y > yr(q.s) && y < yr(q.s) + 7.5 + m) return 'Fahrleitung';
    return inPortal(q.s, q.u, y, m);
  }

  reset();
  const arches = LWB.arches.map(A => { at(A.c, _p); return { x: _p.x, z: _p.z, y: (A.ys + gh(_p.x, _p.z)) / 2, top: under(LWB, A.c), g: gh(_p.x, _p.z), h: Math.atan2(_p.sx, _p.sz), k: A.k }; });
  return { update, check, snap, show, reset, loudness, floorAt, hitAt, noTree, wires, arches, mid: MID, at, yr, eta: () => eta, trains, viaduct: LWB, portals,
    count: { bridges: bridges.length, masts: masts.length, wires: wires.length } };
}
