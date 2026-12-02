import * as THREE from './vendor/three.module.min.js';
import { clamp, lerp, smooth, rng } from './util.js';
import { Soup, beam, boxS, mergeColored } from './geom.js';
import { FACADE } from './textures.js';
import { buildCity } from './city.js';

// Houses with textured facades (windows, shutters, garage doors, shop fronts), slate roofs,
// stone plinths, chimneys and balconies; a hamlet along the pass road with a building site
// and a tower crane; a small town on the terrace with a church.

const C = h => new THREE.Color(h);
const tileUV = (t, u0f, u1f, v0f, v1f) => {    // sub-rectangle of atlas tile t (fractions 0..1)
  const col = t % 4, row = Math.floor(t / 4), e = 0.006;
  const U0 = col / 4 + e, U1 = (col + 1) / 4 - e, V0 = 1 - (row + 1) / 2 + e, V1 = 1 - row / 2 - e;
  return [lerp(U0, U1, u0f), lerp(U0, U1, u1f), lerp(V0, V1, v0f), lerp(V0, V1, v1f)];
};

export function buildBuildings(W) {
  if (W.CITY) return buildCity(W, buildSite);
  const R = rng(3030);
  const SF = new Soup(), SR = new Soup(), SP = new Soup();   // facade, roof, plain
  const all = [];

  // ---------------- one building ----------------
  function house(o) {
    const { x, z, rot, w, d } = o;
    const c = Math.cos(rot), s = Math.sin(rot);
    const L = (lx, y, lz) => [x + lx * c + lz * s, y, z - lx * s + lz * c];
    let lo = Infinity, hi = -Infinity;
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]]) { const p = L(a * w / 2, 0, b * d / 2); const gy = W.groundH(p[0], p[2]); lo = Math.min(lo, gy); hi = Math.max(hi, gy); }
    const base = lo - 1.2, g0 = hi + 0.25, FH = o.floorH || 3;
    const top = g0 + o.floors * FH;
    const wall = C(o.wall), roofC = C(o.roof);
    const sides = [[[-w / 2, d / 2], [w / 2, d / 2], 'front'], [[w / 2, d / 2], [w / 2, -d / 2], 'right'], [[w / 2, -d / 2], [-w / 2, -d / 2], 'back'], [[-w / 2, -d / 2], [-w / 2, d / 2], 'left']];
    for (const [A, B, name] of sides) {
      const len = Math.hypot(B[0] - A[0], B[1] - A[1]), nb = Math.max(1, Math.round(len / 3.1)), bw = len / nb;
      const dir = [(B[0] - A[0]) / len, (B[1] - A[1]) / len];
      const at = (k, y) => L(A[0] + dir[0] * bw * k, y, A[1] + dir[1] * bw * k);
      // stone plinth from the lowest ground to the ground floor
      for (let k = 0; k < nb; k++) {
        const [u0, u1, v0, v1] = tileUV(FACADE.STONE, 0, 1, 0, clamp((g0 - base) / 3, 0.05, 1));
        SF.quad(at(k, base), at(k + 1, base), at(k + 1, g0), at(k, g0), [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], C('#ffffff'));
      }
      for (let f = 0; f < o.floors; f++) for (let k = 0; k < nb; k++) {
        let t = o.tile(name, f, k, nb);
        const [u0, u1, v0, v1] = tileUV(t, 0, 1, 0, 1);
        const y0 = g0 + f * FH, y1 = y0 + FH;
        SF.quad(at(k, y0), at(k + 1, y0), at(k + 1, y1), at(k, y1), [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], wall);
      }
    }
    // roof
    const o2 = 0.55, W2 = w / 2 + o2, D2 = d / 2 + o2;
    let roofTop = top;
    if (o.roofType === 'flat') {
      boxS(SP, x, top + 0.25, z, w / 2 + 0.1, 0.25, d / 2 + 0.1, rot, C('#8d8a84'));
      boxS(SP, x, top + 0.15, z, w / 2 - 0.4, 0.2, d / 2 - 0.4, rot, roofC);
      roofTop = top + 0.5;
    } else {
      const rh = o.roofType === 'hip' ? Math.min(w, d) * 0.32 : d * 0.42, rx = o.roofType === 'hip' ? Math.max(0, W2 - D2) : W2;
      const ru = l => l / 3.2;
      SR.quad(L(-W2, top, D2), L(W2, top, D2), L(rx, top + rh, 0), L(-rx, top + rh, 0), [[0, 0], [ru(2 * W2), 0], [ru(W2 + rx), ru(D2 * 1.1)], [ru(W2 - rx), ru(D2 * 1.1)]], roofC);
      SR.quad(L(W2, top, -D2), L(-W2, top, -D2), L(-rx, top + rh, 0), L(rx, top + rh, 0), [[0, 0], [ru(2 * W2), 0], [ru(W2 + rx), ru(D2 * 1.1)], [ru(W2 - rx), ru(D2 * 1.1)]], roofC);
      // underside of the eaves (seen when flying low)
      SP.quad(L(-W2, top - 0.02, D2), L(-W2, top - 0.02, -D2), L(W2, top - 0.02, -D2), L(W2, top - 0.02, D2), [[0, 0], [1, 0], [1, 1], [0, 1]], C('#6b5a48'));
      if (o.roofType === 'hip') {
        SR.tri(L(W2, top, D2), L(W2, top, -D2), L(rx, top + rh, 0), [0, 0], [ru(2 * D2), 0], [ru(D2), ru(D2)], roofC);
        SR.tri(L(-W2, top, -D2), L(-W2, top, D2), L(-rx, top + rh, 0), [0, 0], [ru(2 * D2), 0], [ru(D2), ru(D2)], roofC);
      } else {
        const [u0, u1, v0, v1] = tileUV(FACADE.BLANK, 0, 1, 0, 1);
        SF.tri(L(w / 2, top, d / 2), L(w / 2, top, -d / 2), L(w / 2, top + rh * 0.98, 0), [u0, v0], [u1, v0], [(u0 + u1) / 2, v1], wall);
        SF.tri(L(-w / 2, top, -d / 2), L(-w / 2, top, d / 2), L(-w / 2, top + rh * 0.98, 0), [u0, v0], [u1, v0], [(u0 + u1) / 2, v1], wall);
      }
      roofTop = top + rh;
      if (o.chimney) { const p = L(w * 0.22, 0, -d * 0.18); boxS(SP, p[0], top + rh * 0.75, p[2], 0.45, rh * 0.6 + 0.6, 0.45, rot, C('#8f8679')); boxS(SP, p[0], top + rh * 1.35 + 0.65, p[2], 0.55, 0.08, 0.55, rot, C('#5a5550')); }
    }
    if (o.balcony) {
      const y = g0 + FH - 0.1, p = L(0, 0, d / 2 + 0.9);
      boxS(SP, p[0], y, p[2], w * 0.32, 0.12, 0.9, rot, C('#7b5b3c'));
      const pr = L(0, 0, d / 2 + 1.75);
      boxS(SP, pr[0], y + 0.55, pr[2], w * 0.32, 0.45, 0.05, rot, C('#6a4a2e'));
    }
    W.addOb(x, z, Math.max(w, d) * 0.55, roofTop, o.kind || 'Haus');
    all.push({ x, z, r: Math.max(w, d) * 0.6 });
    return { top: roofTop, g0 };
  }
  const freeSpot = (x, z, r) => !all.some(b => Math.hypot(b.x - x, b.z - z) < b.r + r + 3);

  // tile choosers
  const chalet = (shutters, garage) => (side, f, k, nb) => {
    if (f === 0 && side === 'front' && garage && k === nb - 1) return FACADE.GARAGE;
    if (side === 'left' || side === 'right') return (k + f) % 2 ? FACADE.BLANK : FACADE.WIN;
    return shutters ? FACADE.SHUT : FACADE.WIN;
  };
  const townTiles = (shopSide) => (side, f, k, nb) => {
    if (f === 0 && side === shopSide) return k % 3 === 1 ? FACADE.WIN : FACADE.SHOP;
    if (side === 'left' || side === 'right') return k % 2 ? FACADE.BLANK : FACADE.WIN;
    return (k + f) % 3 === 0 ? FACADE.DOUBLE : FACADE.WIN;
  };
  const WALLS = ['#f4f2ec', '#efe9dc', '#e9e6e0', '#dfe0e2', '#f2e4c4'];
  const TOWN_WALLS = ['#e8c873', '#f2d9a0', '#efe2c9', '#e7b98e', '#f4f1ea', '#dfc7a8', '#f0d2b8', '#cfd8dc'];
  const ROOFS = ['#4b4f55', '#55585e', '#3f4247', '#6b4a3a'];

  // place a building beside a road point, facing the road
  const P = W.road.pts;
  const besideRoad = (pts, i, off, w, d, o) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    let tx = b.x - a.x, tz = b.z - a.z; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
    const sd = o.side;
    const x = pts[i].x + tz * sd * off, z = pts[i].z - tx * sd * off;
    // front of the house looks at the road
    const rot = Math.atan2(-tz * sd, tx * sd);
    return { x, z, rot };
  };
  const okSite = (x, z, r, minRoad = 9) => !W.inCanyon(x, z, r + 10) && x > W.X0 + 30 && x < W.X1 - 30 && W.roadDist(x, z) > minRoad && W.ravDist(x, z) > 30 && W.slopeAt(x, z) < 0.75 && freeSpot(x, z, r) && !W.isWater(x, z) && z < W.coastZ(x) - 30;
  const pitchClear = (x, z, r) => !(Math.abs(x - W.TX) < 62 + r && Math.abs(z - W.TZ) < 45 + r);

  // ---------------- the hamlet along the pass road + building site with crane ----------------
  let site = null;
  {
    const cand = [];
    for (let i = 0; i < P.length; i++) { const p = P[i]; if (p.z > 980 && p.z < 1230 && Math.abs(p.x - W.meander(p.z)) > 150 && Math.abs(p.x - W.meander(p.z)) < 540 && !p.bridge) cand.push(i); }
    for (let t = 0; t < 400 && all.length < 18; t++) {
      const i = R.pick(cand), w = R.range(9, 13), d = R.range(8, 10.5), side = R() < 0.5 ? -1 : 1;
      const { x, z, rot } = besideRoad(P, i, BED_OFF(d) + R.range(1, 6), w, d, { side });
      if (!okSite(x, z, Math.max(w, d) * 0.6)) continue;
      house({ x, z, rot, w, d, floors: 2, wall: R.pick(WALLS), roof: R.pick(ROOFS), roofType: 'gable', chimney: true, balcony: R() < 0.5, tile: chalet(R() < 0.4, R() < 0.4) });
      if (R() < 0.45) {   // garage beside it
        const g = besideRoad(P, Math.min(P.length - 1, i + 2), BED_OFF(6) + 1, 6, 6, { side });
        if (okSite(g.x, g.z, 4)) house({ x: g.x, z: g.z, rot: g.rot, w: 6.2, d: 6, floors: 1, wall: '#e6e3dc', roof: '#55585e', roofType: 'flat', kind: 'Garage', tile: (s, f, k, nb) => s === 'front' ? FACADE.GARAGE : FACADE.BLANK });
      }
    }
    // building site: concrete frame + crane, a bit away from the road
    for (let t = 0; t < 200 && !site; t++) {
      const i = R.pick(cand), side = R() < 0.5 ? -1 : 1;
      const { x, z, rot } = besideRoad(P, i, 26, 14, 12, { side });
      if (okSite(x, z, 16, 14)) site = { x, z, rot };
    }
    if (site) buildSite(W, site, SP, house);
  }

  // ---------------- chalets and barns scattered along the road and on the meadows ----------------
  for (let t = 0; t < 600 && all.length < 60; t++) {
    const i = Math.floor(R() * P.length), p = P[i];
    if (p.z < 470 || p.z > W.ZS - 20 || p.bridge) continue;
    const w = R.range(8.5, 12), d = R.range(7.5, 10), side = R() < 0.5 ? -1 : 1;
    const { x, z, rot } = besideRoad(P, i, BED_OFF(d) + R.range(2, 14), w, d, { side });
    if (!okSite(x, z, Math.max(w, d) * 0.6) || W.forestDens(x, z) > 0.55) continue;
    const barn = R() < 0.25;
    house({ x, z, rot, w, d, floors: barn ? 1 : 2, floorH: barn ? 4 : 3, wall: barn ? '#c8b8a0' : R.pick(WALLS), roof: R.pick(ROOFS), roofType: 'gable', chimney: !barn, balcony: !barn && R() < 0.4, kind: barn ? 'Scheune' : 'Haus', tile: barn ? (() => FACADE.WOOD) : chalet(R() < 0.5, R() < 0.3) });
  }
  // alpine huts up high
  for (let t = 0; t < 300 && all.length < 68; t++) {
    const z = R.range(150, 460), x = W.meander(z) + R.range(-800, 800);
    if (!okSite(x, z, 6) || Math.hypot(x, z) < 160) continue;
    house({ x, z, rot: R() * 3, w: 7, d: 6, floors: 1, wall: '#d8cfc0', roof: '#5a4a3c', roofType: 'gable', kind: 'Hütte', tile: () => FACADE.WOOD });
  }

  // ---------------- the town ----------------
  const T = W.town;
  const townRow = (pts, sideList, off0, step) => {
    for (let i = 2; i < pts.length - 2; i += step) {
      const p = pts[i];
      if (p.x < T.x0 || p.x > T.x1 || p.bridge) continue;
      for (const side of sideList) {
        const w = R.range(11, 19), d = R.range(10, 14);
        const { x, z, rot } = besideRoad(pts, i, off0 + d / 2, w, d, { side });
        if (!okSite(x, z, Math.max(w, d) * 0.5, 6) || !pitchClear(x, z, 10)) continue;
        if (W.ravDist(x, z) < 26) continue;
        const floors = Math.floor(R.range(2, 5.2));
        house({ x, z, rot, w, d, floors, wall: R.pick(TOWN_WALLS), roof: R.pick(ROOFS), roofType: R() < 0.6 ? 'hip' : 'flat', chimney: R() < 0.4, tile: townTiles('front') });
      }
    }
  };
  townRow(P.filter(p => p.z > T.zMain - 40), [-1, 1], 7.5, 3);
  for (const s of W.streets) townRow(s, [-1, 1], 7.5, 3);
  // villas with gardens on the cliff top
  for (let t = 0; t < 300 && all.length < 190; t++) {
    const x = R.range(T.x0, T.x1), z = R.range(T.z2 + 25, W.coastZ(x) - 45);
    const w = R.range(10, 14), d = R.range(9, 12);
    if (!okSite(x, z, Math.max(w, d) * 0.6, 8) || !pitchClear(x, z, 10)) continue;
    house({ x, z, rot: R.range(-0.2, 0.2), w, d, floors: 2, wall: R.pick(WALLS), roof: R.pick(ROOFS), roofType: 'hip', chimney: true, balcony: true, tile: chalet(R() < 0.5, false) });
  }
  // church with a tall tower by the second street
  {
    let x = T.mT + 70, z = (T.zMain + T.z2) / 2;
    for (let t = 0; t < 40 && !okSite(x, z, 16, 8); t++) { x += 12; }
    const rot = 0;
    house({ x, z, rot, w: 12, d: 24, floors: 3, floorH: 3.4, wall: '#f4f1ea', roof: '#4b4f55', roofType: 'gable', kind: 'Kirche', tile: (s, f, k) => (f === 1 && k % 2 === 0 ? FACADE.WIN : FACADE.BLANK) });
    const tx = x, tz = z - 15.5, gy = W.groundH(tx, tz);
    const TH = 34;
    boxS(SP, tx, gy + TH / 2 - 1, tz, 3.4, TH / 2 + 1, 3.4, rot, C('#f4f1ea'), 6.8);
    boxS(SP, tx, gy + TH - 3, tz, 3.6, 1.4, 3.6, rot, C('#3a3a3a'));
    const spire = new THREE.Mesh(new THREE.ConeGeometry(4.9, 15, 4).rotateY(Math.PI / 4), new THREE.MeshLambertMaterial({ color: '#3f4a42' }));
    spire.position.set(tx, gy + TH + 7.5, tz); spire.castShadow = true; W.scene.add(spire);
    const clock = new THREE.Mesh(new THREE.CircleGeometry(1.3, 20), new THREE.MeshLambertMaterial({ color: '#f2d36b' }));
    clock.position.set(tx, gy + TH - 5, tz + 3.45); W.scene.add(clock);
    W.addOb(tx, tz, 4.2, gy + TH + 15, 'Kirchturm');
  }

  // ---------------- meshes ----------------
  const add = (S, mat) => { if (S.empty) return; const m = new THREE.Mesh(S.geometry(), mat); m.castShadow = true; m.receiveShadow = true; W.scene.add(m); };
  add(SF, W.mats.facade); add(SR, W.mats.roof); add(SP, W.mats.flat);
  W.buildings = all;
}
const BED_OFF = d => 8.5 + d / 2;

// ---------------- building site: concrete frame + tower crane ----------------
function buildSite(W, site, SP, house) {
  const { x, z, rot } = site;
  const c = Math.cos(rot), s = Math.sin(rot);
  const L = (lx, lz) => [x + lx * c + lz * s, z - lx * s + lz * c];
  const gy = W.groundH(x, z) - 0.5;
  const conc = new THREE.Color('#b9b5ad');
  // raw concrete frame: slabs and columns, 3 storeys
  const S = new Soup();
  for (let f = 0; f <= 3; f++) boxS(S, x, gy + f * 3.2 + 0.15, z, 7, 0.18, 6, rot, conc);
  for (let f = 0; f < 3; f++) for (const lx of [-6.6, 0, 6.6]) for (const lz of [-5.6, 5.6]) { const p = L(lx, lz); boxS(S, p[0], gy + f * 3.2 + 1.75, p[1], 0.22, 1.45, 0.22, rot, conc); }
  // site fence, containers, sand heap
  for (const [lx, lz, col] of [[-12, 4, '#c0392b'], [-12, -2, '#2c6fbe']]) { const p = L(lx, lz); boxS(S, p[0], W.groundH(p[0], p[1]) + 1.3, p[1], 1.25, 1.3, 3, rot, new THREE.Color(col)); }
  const m = new THREE.Mesh(S.geometry(), new THREE.MeshLambertMaterial({ vertexColors: true }));
  m.castShadow = m.receiveShadow = true; W.scene.add(m);
  W.addOb(x, z, 9, gy + 10, 'Rohbau');

  // tower crane
  const cp = L(-11, -9), cx = cp[0], cz = cp[1], cy = W.groundH(cx, cz) - 0.3;
  const H = 46, JIB = 52, CJ = 15, A = 1.9;
  const yellow = new THREE.Color('#f2c230'), dark = new THREE.Color('#2b2b2b'), grey = new THREE.Color('#9a9a9a');
  const K = new Soup();
  const jr = rot + 0.9;               // jib direction
  const jc = Math.cos(jr), js = Math.sin(jr);
  const TP = (lx, y, lz) => [cx + lx * jc + lz * js, cy + y, cz - lx * js + lz * jc];
  // mast: 4 posts + zig-zag bracing on each face
  const cr = [[-A / 2, -A / 2], [A / 2, -A / 2], [A / 2, A / 2], [-A / 2, A / 2]];
  for (const [a, b] of cr) beam(K, TP(a, 0, b), TP(a, H, b), 0.16, yellow);
  for (let k = 0; k < 4; k++) {
    const [a1, b1] = cr[k], [a2, b2] = cr[(k + 1) % 4];
    for (let y = 0; y < H; y += 2.6) beam(K, TP(a1, y, b1), TP(a2, y + 2.6, b2), 0.08, yellow);
  }
  // jib (towards +lz) and counter-jib: triangular lattice
  const jibPt = (lz, k) => k === 0 ? TP(-0.7, H + 0.2, lz) : k === 1 ? TP(0.7, H + 0.2, lz) : TP(0, H + 1.6, lz);
  for (const k of [0, 1, 2]) beam(K, jibPt(-CJ, k), jibPt(JIB, k), 0.14, yellow);
  for (let lz = -CJ; lz < JIB; lz += 2.5) { beam(K, jibPt(lz, 0), jibPt(lz + 2.5, 2), 0.06, yellow); beam(K, jibPt(lz, 1), jibPt(lz + 2.5, 2), 0.06, yellow); beam(K, jibPt(lz, 0), jibPt(lz, 1), 0.06, yellow); }
  // top cap with ties, cab, counterweights, trolley and hook
  const capY = H + 7;
  beam(K, TP(0, H, 0), TP(0, capY, 0), 0.5, yellow);
  beam(K, TP(0, capY, 0), jibPt(JIB * 0.7, 2), 0.05, grey); beam(K, TP(0, capY, 0), jibPt(-CJ, 2), 0.05, grey);
  { const p = TP(1.4, H - 1.3, 1.0); boxS(K, p[0], p[1], p[2], 0.9, 1.1, 1.0, jr, new THREE.Color('#e9e9e9')); }
  { const p = TP(0, H - 0.6, -CJ + 2.5); boxS(K, p[0], p[1], p[2], 1.3, 1.2, 2.2, jr, grey); }
  const tr = 34, hookY = H - 22;
  { const p = TP(0, H - 0.3, tr); boxS(K, p[0], p[1], p[2], 0.8, 0.3, 0.9, jr, dark); }
  beam(K, TP(-0.15, H - 0.4, tr), TP(-0.15, hookY, tr), 0.04, dark); beam(K, TP(0.15, H - 0.4, tr), TP(0.15, hookY, tr), 0.04, dark);
  { const p = TP(0, hookY - 0.6, tr); boxS(K, p[0], p[1], p[2], 0.4, 0.6, 0.3, jr, new THREE.Color('#e05a1e')); }
  const km = new THREE.Mesh(K.geometry(), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  km.castShadow = true; W.scene.add(km);
  // collisions: mast, jib, counter-jib, hook cable
  W.addOb(cx, cz, 1.6, cy + capY, 'Kran');
  const jm = TP(0, H + 0.8, (JIB - CJ) / 2);
  W.addBox(jm[0], jm[1], jm[2], 1.0, 1.1, (JIB + CJ) / 2, jr, 'Kranausleger');
  const hk = TP(0, (H + hookY) / 2, tr);
  W.addBox(hk[0], hk[1], hk[2], 0.6, (H - hookY) / 2 + 1, 0.6, jr, 'Kranseil');
  const under = TP(0, 0, JIB * 0.55);
  W.addGate(under[0], under[2], jr + Math.PI / 2, 12, cy, cy + H - 1, 'UNTER DEM KRAN DURCH!', 350);
  W.crane = { x: cx, z: cz, y: cy, H };
}
