import * as THREE from './vendor/three.module.min.js';
import { fetchBin } from './terrain.js';
import { hash2 } from './util.js';

// ============================================================
//  Houses: every building of the official survey stands where the real one does - a box of its
//  size and direction under a gable roof in the colour its roof has on the aerial photo.
//  Chalets get a plastered base and dark timber above, sheds are all timber, hotels are plastered.
//  Built per map tile around the camera; the same boxes are what the pilot can hit.
// ============================================================

const lin = v => Math.pow(v / 255, 2.2);
const PLASTER = [0.72, 0.68, 0.6], NONE = [];

export async function loadBuildings(W, T, base = 'data/') {
  const { scene } = W, NX = T.NX, NY = T.NY, S = T.S15;
  let raw;
  try { raw = await fetchBin(base + 'buildings.bin'); } catch (e) { return null; }
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const first = new Uint32Array(NX * NY + 1), REC = NX * NY * 2;
  for (let k = 0; k < NX * NY; k++) first[k + 1] = first[k] + dv.getUint16(k * 2, true);
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const tiles = new Map(), grid = new Map(), CELL = 64;
  const key = (x, z) => (Math.floor(z / CELL) + 4096) * 8192 + Math.floor(x / CELL) + 4096;
  let total = 0;

  function buildTile(ti, tj) {
    const k = tj * NX + ti, n = first[k + 1] - first[k];
    const P = [], N = [], C = [], I = [], boxes = [], cells = [];
    const vert = (p, nx, ny, nz, col) => { P.push(p[0], p[1], p[2]); N.push(nx, ny, nz); C.push(col[0], col[1], col[2]); };
    // does a-b-c turn the way the normal says? (faces are wound to be seen from outside)
    const turns = (a, b, c, nx, ny, nz) => { const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2]; return (uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz >= 0; };
    const quad = (a, b, c, d, nx, ny, nz, col) => {
      const i = P.length / 3; vert(a, nx, ny, nz, col); vert(b, nx, ny, nz, col); vert(c, nx, ny, nz, col); vert(d, nx, ny, nz, col);
      if (turns(a, b, c, nx, ny, nz)) I.push(i, i + 1, i + 2, i, i + 2, i + 3); else I.push(i, i + 2, i + 1, i, i + 3, i + 2);
    };
    for (let q = 0; q < n; q++) {
      const o = REC + (first[k] + q) * 10;
      const x = T.CX0 + (ti + dv.getUint16(o, true) / 65536) * S, z = T.CZ0 + (tj + dv.getUint16(o + 2, true) / 65536) * S;
      const hx = dv.getUint8(o + 4) * 0.2, hz = dv.getUint8(o + 5) * 0.2, th = dv.getUint8(o + 6) / 256 * Math.PI;
      const ax = Math.cos(th), az = Math.sin(th), bx = -az, bz = ax;            // along the ridge, across it
      const at = (sx, sz, y) => [x + ax * hx * sx + bx * hz * sz, y, z + az * hx * sx + bz * hz * sz];
      let gmin = T.heightAt(x, z), gmax = gmin;
      for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const p = at(sx, sz, 0), g = T.heightAt(p[0], p[2]); if (g < gmin) gmin = g; if (g > gmax) gmax = g; }
      const A = 4 * hx * hz, r1 = hash2(k * 7 + q, 91), r2 = hash2(q, k * 3 + 17);
      const wall = A < 30 ? 2.3 : A < 80 ? 3.3 + r1 : A < 260 ? 5.0 + 2.2 * r1 : A < 600 ? 7.5 + 3 * r1 : 10 + 4 * r1;
      const pitch = A > 900 ? 0.16 : 0.4 + 0.14 * r2;
      const y0 = gmin - 0.5, y1 = Math.max(gmax + 2.1, (gmin + gmax) / 2 + wall), y2 = y1 + hz * pitch;
      const timber = A > 520 ? PLASTER : [0.075 + 0.075 * r2, 0.043 + 0.042 * r2, 0.025 + 0.022 * r2];
      const ym = A < 30 || A > 520 ? y0 : Math.min(y1 - 1, gmax + Math.min(1.3, wall * 0.3));
      const roof = [lin(dv.getUint8(o + 7)), lin(dv.getUint8(o + 8)), lin(dv.getUint8(o + 9))];
      // long walls
      for (const sz of [-1, 1]) {
        if (ym > y0) quad(at(-1, sz, y0), at(1, sz, y0), at(1, sz, ym), at(-1, sz, ym), bx * sz, 0, bz * sz, PLASTER);
        quad(at(-1, sz, ym), at(1, sz, ym), at(1, sz, y1), at(-1, sz, y1), bx * sz, 0, bz * sz, timber);
      }
      // gable walls
      for (const sx of [-1, 1]) {
        if (ym > y0) quad(at(sx, -1, y0), at(sx, 1, y0), at(sx, 1, ym), at(sx, -1, ym), ax * sx, 0, az * sx, PLASTER);
        quad(at(sx, -1, ym), at(sx, 1, ym), at(sx, 1, y1), at(sx, -1, y1), ax * sx, 0, az * sx, timber);
        const i = P.length / 3, ga = at(sx, -1, y1), gb = at(sx, 1, y1), gc = at(sx, 0, y2);
        vert(ga, ax * sx, 0, az * sx, timber); vert(gb, ax * sx, 0, az * sx, timber); vert(gc, ax * sx, 0, az * sx, timber);
        if (turns(ga, gb, gc, ax * sx, 0, az * sx)) I.push(i, i + 1, i + 2); else I.push(i, i + 2, i + 1);
      }
      // roof with a little overhang
      const og = Math.min(0.6, hx * 0.12) / hx, oe = Math.min(0.7, hz * 0.2), l = 1 / Math.hypot(pitch, 1);
      for (const sz of [-1, 1]) {
        const e = (hz + oe) / hz * sz, ye = y1 - oe * pitch;
        quad(at(-1 - og, 0, y2), at(1 + og, 0, y2), at(1 + og, e, ye), at(-1 - og, e, ye), bx * sz * pitch * l, l, bz * sz * pitch * l, roof);
      }
      const b = { x, z, c: ax, s: -az, hx: hx + 0.3, hz: hz + 0.4, y: (y0 + y2) / 2, hy: (y2 - y0) / 2, kind: 'Haus', id: 'h' + k + '_' + q };
      boxes.push(b);
      const R = Math.hypot(hx, hz) + 9;
      for (let cz = Math.floor((z - R) / CELL); cz <= Math.floor((z + R) / CELL); cz++) for (let cx = Math.floor((x - R) / CELL); cx <= Math.floor((x + R) / CELL); cx++) {
        const kk = (cz + 4096) * 8192 + cx + 4096;
        let a = grid.get(kk); if (!a) grid.set(kk, a = []);
        a.push(b); cells.push(kk);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
    g.setIndex(P.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(I, 1) : new THREE.Uint16BufferAttribute(I, 1));
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, mat);
    mesh.matrixAutoUpdate = false;
    scene.add(mesh);
    total += n;
    return { mesh, boxes, cells, n };
  }
  function drop(t) {
    scene.remove(t.mesh); t.mesh.geometry.dispose(); total -= t.n;
    for (const kk of t.cells) { const a = grid.get(kk); if (a) { const f = a.filter(b => !t.boxes.includes(b)); if (f.length) grid.set(kk, f); else grid.delete(kk); } }
  }

  let frame = 0, range = 2600;
  return {
    count: first[NX * NY],
    stats: () => ({ houses: total }),
    setRange(r) { range = r; },
    boxesNear: (x, z) => grid.get(key(x, z)) || NONE,
    update(cam) {
      if (frame++ % 6) return;
      const i0 = Math.max(0, Math.floor((cam.x - range - T.CX0) / S)), i1 = Math.min(NX - 1, Math.floor((cam.x + range - T.CX0) / S));
      const j0 = Math.max(0, Math.floor((cam.z - range - T.CZ0) / S)), j1 = Math.min(NY - 1, Math.floor((cam.z + range - T.CZ0) / S));
      let todo = -1, td = 1e9;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const k = j * NX + i;
        if (first[k + 1] === first[k]) continue;
        const d = Math.hypot(T.CX0 + (i + 0.5) * S - cam.x, T.CZ0 + (j + 0.5) * S - cam.z);
        const t = tiles.get(k);
        if (t) t.seen = frame;
        else if (d < range && d < td) { const f = T.fine[k]; if (f && f.state === 2) { td = d; todo = k; } }
      }
      if (todo >= 0) { const t = buildTile(todo % NX, (todo / NX) | 0); t.seen = frame; tiles.set(todo, t); }
      if (frame % 120 === 1) for (const [k, t] of tiles) if (frame - t.seen > 240) { drop(t); tiles.delete(k); }
    },
  };
}
