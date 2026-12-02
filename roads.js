import * as THREE from './vendor/three.module.min.js';
import { clamp, lerp, smooth, rng } from './util.js';
import { mergeColored, Soup } from './geom.js';

// Serpentine pass road (with bridges over the ravine), town streets and the football pitch.
// plan(): centrelines + levels, bridges, carve road beds into the heightfield.
// build(): asphalt, bridge decks and piers, guard rails, parked and moving traffic, lamps.
export const buildRoads = { plan, build };

const HW = 4.4;          // asphalt half width
const BED = 7.0;         // flat bed half width (asphalt + shoulders)

function plan(W) {
  const R = rng(911);
  const { meander, X0, X1, NX, NZ, CS, HF, HF0 } = W;
  const Z0 = W.Z0;

  // ---------- the pass road ----------
  const LEGS = [520, 735, 950, 1160, 1370, 1575, 1770], D = 70;
  const hx = LEGS.map((z, i) => meander(z + D) + (i % 2 === 0 ? 1 : -1) * R.range(470, 590));
  const pts = [];
  const push = (x, z) => { const l = pts[pts.length - 1]; if (!l || Math.hypot(l.x - x, l.z - z) > 1) pts.push({ x, z }); };
  for (let i = 0; i < LEGS.length; i++) {
    const e = i % 2 === 0 ? 1 : -1;
    const xA = i === 0 ? X0 + 2 : hx[i - 1], xB = hx[i], zA = LEGS[i], zB = LEGS[i] + D;
    const n = Math.ceil(Math.abs(xB - xA) / 6);
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      push(lerp(xA, xB, t), lerp(zA, zB, t) + 14 * Math.sin(t * Math.PI * 2 + i * 1.7) * Math.sin(t * Math.PI));
    }
    if (i < LEGS.length - 1) {
      const zN = LEGS[i + 1], r = (zN - zB) / 2, zc = zB + r, n2 = Math.ceil(Math.PI * r / 5);
      for (let k = 1; k < n2; k++) { const th = -Math.PI / 2 + Math.PI * k / n2; push(hx[i] + e * r * 0.85 * Math.cos(th), zc + r * Math.sin(th)); }
    }
  }
  // down to the terrace, then main street across the town to the map edge
  const CITY = W.CITY;
  const last = pts[pts.length - 1], x6 = last.x, zMain = CITY ? 2030 : 2110;
  const ctrl = CITY
    ? [pts[pts.length - 3], last, { x: x6 + 26, z: 1890 }, { x: x6 - 5, z: 1950 }, { x: x6 - 80, z: 2004 }, { x: x6 - 190, z: zMain }]
    : [pts[pts.length - 3], last, { x: x6 + 30, z: 1900 }, { x: x6 - 5, z: 1990 }, { x: x6 - 80, z: 2072 }, { x: x6 - 190, z: zMain }];
  for (let x = x6 - 260; x > X0 + 2; x -= 60) ctrl.push({ x, z: zMain + 10 * Math.sin(x / 170) });
  ctrl.push({ x: X0 + 2, z: zMain + 10 * Math.sin((X0 + 2) / 170) });
  const curve = new THREE.CatmullRomCurve3(ctrl.map(p => new THREE.Vector3(p.x, 0, p.z)), false, 'centripetal');
  const tail = curve.getSpacedPoints(Math.ceil(curve.getLength() / 6));
  for (let k = 1; k < tail.length; k++) if (k > 1) push(tail[k].x, tail[k].z);

  // ---------- town streets and pitch ----------
  const mT = meander(2180);
  const streets = [];
  const street = (a, b, wig = 0) => { const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 6), s = []; for (let k = 0; k <= n; k++) { const t = k / n; s.push({ x: lerp(a[0], b[0], t), z: lerp(a[1], b[1], t) + wig * Math.sin(t * Math.PI) }); } streets.push(s); };
  const z2 = CITY ? 2415 : 2250;
  if (CITY) {
    // the landing ground lies straight ahead of the ravine mouth: a racecourse with the pitch in its middle,
    // avenues along the hill and the waterfront, cross streets down to the harbour
    const ex = W.ravineX(W.RZ1), sl = (ex - W.ravineX(W.RZ1 - 60)) / 60;
    W.TZ = 2250; W.TX = Math.round(ex + sl * (W.TZ - W.RZ1) * 0.8); W.PITCH_ROT = Math.PI / 2;
    const PK = W.PARK = { x: W.TX, z: W.TZ, rx: 172, rz: 106 };
    const xa = X0 + 70, xb = X1 - 70, side = PK.rx + 36, zm = W.TZ;
    const av = x => zMain + 10 * Math.sin(x / 170);
    street([x6 - 186, av(x6 - 186)], [xb, zMain + 4]);                 // the upper avenue goes on to the east
    street([xa, z2], [xb, z2], 5);                                     // waterfront avenue
    street([xa, zm], [PK.x - side, zm], -4); street([PK.x + side, zm], [xb, zm], 4);
    for (let cx = PK.x - side; cx > xa + 50; cx -= 188) street([cx, cx < x6 - 186 ? av(cx) : zMain + 4], [cx - 4, z2 + 5 * Math.sin((cx - xa) / (xb - xa) * Math.PI)]);
    for (let cx = PK.x + side; cx < xb - 50; cx += 188) street([cx, cx < x6 - 186 ? av(cx) : zMain + 4], [cx + 4, z2 + 5 * Math.sin((cx - xa) / (xb - xa) * Math.PI)]);
    W.town = { x0: xa - 10, x1: xb + 10, zMain, z2, mT };
  } else {
    street([mT - 600, z2], [mT + 520, z2], 6);
    for (const cx of [mT - 430, mT - 70, mT + 290]) street([cx, zMain + 10 * Math.sin(cx / 170)], [cx + 8, z2]);
    street([mT + 120, z2], [mT + 160, 2330]);    // down to the cliff-top viewpoint
    W.TX = mT - 255; W.TZ = 2180; W.PITCH_ROT = Math.PI / 2;
    W.town = { x0: mT - 650, x1: mT + 600, zMain, z2, mT };
  }

  // ---------- levels: smoothed terrain (without the ravine) along the line ----------
  const level = (P, win, it) => {
    for (const p of P) p.y = W.h00(p.x, p.z);   // roads cut through the canyon ridges
    for (let r = 0; r < it; r++) {
      const ys = P.map(p => p.y);
      for (let i = 0; i < P.length; i++) { let s = 0, n = 0; for (let k = -win; k <= win; k++) { const j = clamp(i + k, 0, P.length - 1); s += ys[j]; n++; } P[i].y = s / n; }
    }
    let s = 0; P.forEach((p, i) => { if (i) s += Math.hypot(p.x - P[i - 1].x, p.z - P[i - 1].z); p.s = s; });
  };
  level(pts, 8, 4);
  streets.forEach(s => level(s, 4, 3));

  // ---------- bridges: wherever the road crosses the ravine or the creek ----------
  const bridges = [];
  {
    const dep = pts.map(p => W.h0(p.x, p.z) - W.groundH(p.x, p.z));
    let i = 0;
    while (i < pts.length) {
      if (dep[i] > 2) {
        let j = i; while (j < pts.length && dep[j] > 2) j++;
        const a = Math.max(0, i - 3), b = Math.min(pts.length - 1, j + 2);
        for (let k = a; k <= b; k++) pts[k].bridge = true;
        bridges.push({ a, b });
        i = j;
      } else i++;
    }
    for (const br of bridges) {
      // keep the deck straight: linear level across the span
      const ya = pts[br.a].y, yb = pts[br.b].y;
      for (let k = br.a; k <= br.b; k++) pts[k].y = lerp(ya, yb, (k - br.a) / (br.b - br.a));
    }
  }
  W.road = { pts, bridges, len: pts[pts.length - 1].s };
  W.streets = streets;

  // ---------- rasterise distance to the nearest centreline, carve the beds ----------
  const N1 = NX + 1, ROADD = new Float32Array((NX + 1) * (NZ + 1)).fill(99), ROADY = new Float32Array(ROADD.length);
  const raster = (P, isStreet) => {
    for (let i = 0; i < P.length - 1; i++) {
      const a = P[i], b = P[i + 1];
      const minx = Math.min(a.x, b.x) - 26, maxx = Math.max(a.x, b.x) + 26, minz = Math.min(a.z, b.z) - 26, maxz = Math.max(a.z, b.z) + 26;
      const ix0 = clamp(Math.floor((minx - X0) / CS), 0, NX), ix1 = clamp(Math.ceil((maxx - X0) / CS), 0, NX);
      const iz0 = clamp(Math.floor((minz - Z0) / CS), 0, NZ), iz1 = clamp(Math.ceil((maxz - Z0) / CS), 0, NZ);
      const dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz;
      for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
        const x = X0 + ix * CS, z = Z0 + iz * CS;
        const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / l2, 0, 1);
        const d = Math.hypot(x - a.x - dx * t, z - a.z - dz * t) + (isStreet ? 1.2 : 0);
        const k = iz * N1 + ix;
        if (d < ROADD[k]) { ROADD[k] = d; ROADY[k] = lerp(a.y, b.y, t); }
      }
    }
  };
  raster(pts, false);
  streets.forEach(s => raster(s, true));
  for (let k = 0; k < ROADD.length; k++) {
    const d = ROADD[k];
    if (d > 26 || HF0[k] - HF[k] > 2) continue;            // ravine below a bridge stays
    const ry = ROADY[k] - 0.25;
    if (d < BED) HF[k] = ry;
    else { const t = d - BED; HF[k] = clamp(HF[k], ry - t * 0.8, ry + t * 1.05); }
  }
  // the pitch: flat, with soft banks
  {
    const { TX, TZ } = W, c = Math.cos(W.PITCH_ROT), s = Math.sin(W.PITCH_ROT);
    const py = W.h0(TX, TZ) - 0.5;
    W.PITCH_Y = py;
    for (let iz = 0; iz <= NZ; iz++) for (let ix = 0; ix <= NX; ix++) {
      const x = X0 + ix * CS, z = Z0 + iz * CS, dx = x - TX, dz = z - TZ;
      if (Math.abs(dx) > (W.PARK ? 260 : 120) || Math.abs(dz) > (W.PARK ? 200 : 120)) continue;
      const u = dx * c - dz * s, v = dx * s + dz * c;   // u: across (34), v: along (51)
      const PK = W.PARK;                                 // city: the whole racecourse is level
      const d = PK ? Math.max(0, (Math.hypot(dx / (PK.rx + 8), dz / (PK.rz + 8)) - 1) * (PK.rz + 8)) : Math.max(Math.abs(u) - 40, Math.abs(v) - 58, 0);
      const k = iz * N1 + ix;
      if (d <= 0) HF[k] = py; else HF[k] = clamp(HF[k], py - d * 0.6, py + d * 0.8);
    }
  }
  W.ROADD = ROADD;
  W.roadDist = (x, z) => {
    const ix = clamp(Math.round((x - X0) / CS), 0, NX), iz = clamp(Math.round((z - Z0) / CS), 0, NZ);
    return ROADD[iz * N1 + ix];
  };
  // exact distance to the pass road centreline (for placing things right beside it)
  W.nearestRoad = (x, z, P = pts) => {
    let best = 1e9, bi = 0, bt = 0;
    for (let i = 0; i < P.length - 1; i += 1) {
      const a = P[i], b = P[i + 1];
      if (Math.abs(a.x - x) > 60 && Math.abs(a.z - z) > 60) continue;
      const dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz || 1;
      const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / l2, 0, 1);
      const d = Math.hypot(x - a.x - dx * t, z - a.z - dz * t);
      if (d < best) { best = d; bi = i; bt = t; }
    }
    return { d: best, i: bi, t: bt };
  };
}

// ------------------------------------------------------------------
function frame(P, i) {
  const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)];
  let tx = b.x - a.x, tz = b.z - a.z; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
  return { tx, tz, rx: tz, rz: -tx };   // r: perpendicular in the ground plane
}
function upTri(S, a, b, c, ua, ub, uc, col) {
  const n = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);   // y of (b-a)x(c-a)
  if (n >= 0) S.tri(a, b, c, ua, ub, uc, col); else S.tri(a, c, b, ua, uc, ub, col);
}
function ribbon(P, hw, lift, mat) {
  const S = new Soup(), white = new THREE.Color(1, 1, 1);
  for (let i = 0; i < P.length - 1; i++) {
    const f0 = frame(P, i), f1 = frame(P, i + 1), p0 = P[i], p1 = P[i + 1];
    const L0 = [p0.x - f0.rx * hw, p0.y + lift, p0.z - f0.rz * hw], R0 = [p0.x + f0.rx * hw, p0.y + lift, p0.z + f0.rz * hw];
    const L1 = [p1.x - f1.rx * hw, p1.y + lift, p1.z - f1.rz * hw], R1 = [p1.x + f1.rx * hw, p1.y + lift, p1.z + f1.rz * hw];
    upTri(S, L0, R0, L1, [0, p0.s], [1, p0.s], [0, p1.s], white);
    upTri(S, R0, R1, L1, [1, p0.s], [1, p1.s], [0, p1.s], white);
  }
  const m = new THREE.Mesh(S.geometry(), mat);
  m.receiveShadow = true;
  return m;
}

function build(W) {
  const R = rng(5150);
  const { scene, road, streets, mats } = W;
  const P = road.pts;
  for (let i = 0; i < P.length - 1; i += 120) scene.add(ribbon(P.slice(i, Math.min(P.length, i + 121)), HW, 0.06, mats.asphalt));
  for (const s of streets) scene.add(ribbon(s, HW - 0.6, 0.06, mats.asphalt));

  // ---------- bridges: deck, parapets, piers ----------
  const concrete = new THREE.Color('#c9c4ba');
  const SB = new Soup();
  const box = (cx, cy, cz, hx, hy, hz, rot) => {      // oriented box into the soup
    const c = Math.cos(rot), s = Math.sin(rot);
    const P8 = [];
    for (const [a, b, d] of [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1], [-1, 1, -1], [1, 1, -1], [1, 1, 1], [-1, 1, 1]]) {
      const lx = a * hx, lz = d * hz;
      P8.push([cx + lx * c + lz * s, cy + b * hy, cz - lx * s + lz * c]);
    }
    const F = [[4, 5, 6, 7], [3, 2, 1, 0], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [3, 0, 4, 7]];
    for (const f0 of F) { const f = [...f0].reverse(), sz = 0.15; SB.quad(P8[f[0]], P8[f[1]], P8[f[2]], P8[f[3]], [[0, 0], [sz * hx, 0], [sz * hx, sz * hy], [0, sz * hy]], concrete); }
  };
  for (const br of road.bridges) {
    let mid = br.a, best = 1e9;
    for (let k = br.a; k <= br.b; k++) {
      const p = P[k], f = frame(P, k), rot = Math.atan2(f.tx, f.tz);
      if (k < br.b) {
        const q = P[k + 1], len = Math.hypot(q.x - p.x, q.z - p.z);
        const cx = (p.x + q.x) / 2, cz = (p.z + q.z) / 2, cy = (p.y + q.y) / 2;
        box(cx, cy - 0.85, cz, HW + 0.9, 0.8, len / 2 + 0.05, rot);                       // deck
        for (const sd of [-1, 1]) box(cx + f.rx * sd * (HW + 0.6), cy + 0.5, cz + f.rz * sd * (HW + 0.6), 0.25, 0.55, len / 2 + 0.05, rot);   // parapets
        W.addBox(cx, cy - 0.3, cz, HW + 1, 1.5, len / 2 + 0.3, rot, 'Brücke');
      }
      const dr = Math.abs(p.x - W.ravineX(Math.min(p.z, W.RZ1 + 300)));
      const depth = p.y - W.groundH(p.x, p.z);
      if (-depth < best) { best = -depth; mid = k; }
      // piers on the ravine walls, never above the creek
      const gy = W.groundH(p.x, p.z);
      const cn = W.cutNear ? W.cutNear(p.x, p.z) : null;
      const drAll = Math.min(dr, cn ? cn.d : 1e9);
      if ((k - br.a) % 5 === 2 && drAll > 16 && p.y - gy > 4) {
        const h = p.y - 1.6 - gy + 3;
        box(p.x, gy - 3 + h / 2, p.z, 1.4, h / 2, 3.2, rot);
        W.addBox(p.x, gy - 3 + h / 2, p.z, 1.6, h / 2, 3.4, rot, 'Brückenpfeiler');
      }
    }
    // gate in the plane of the deck, over the deepest point of the crossing
    const p = P[mid], f = frame(P, mid), rot = Math.atan2(-f.tz, f.tx);
    const floor = W.groundH(p.x, p.z);
    let span = 0; for (let k = br.a; k <= br.b; k++) if (P[k].y - W.groundH(P[k].x, P[k].z) > 8) span += Math.hypot(P[k + 1 > br.b ? k : k + 1].x - P[k].x, P[k + 1 > br.b ? k : k + 1].z - P[k].z);
    if (p.y - floor > 8) W.addGate(p.x, p.z, rot, Math.max(10, span / 2), floor - 5, p.y - 2.2, 'UNTER DER BRÜCKE!', 300);
    br.mid = mid;
  }
  if (!SB.empty) { const m = new THREE.Mesh(SB.geometry(), mats.concrete); m.castShadow = true; m.receiveShadow = true; scene.add(m); }

  // ---------- guard rails where the ground drops away beside the road ----------
  {
    const posts = [], S = new Soup(), steel = new THREE.Color('#c3c8ce');
    for (let i = 1; i < P.length - 1; i++) {
      const p = P[i], q = P[i + 1];
      if (p.bridge || q.bridge || p.z > W.town.zMain - 60) continue;
      const f = frame(P, i);
      for (const sd of [-1, 1]) {
        const ox = p.x + f.rx * sd * 11, oz = p.z + f.rz * sd * 11;
        if (W.groundH(ox, oz) > p.y - 2.5) continue;
        const off = HW + 1.2, fq = frame(P, i + 1);
        const a = [p.x + f.rx * sd * off, p.y + 0.55, p.z + f.rz * sd * off], b = [q.x + fq.rx * sd * off, q.y + 0.55, q.z + fq.rz * sd * off];
        const a2 = [a[0], a[1] + 0.32, a[2]], b2 = [b[0], b[1] + 0.32, b[2]];
        S.quad(a, b, b2, a2, [[0, 0], [1, 0], [1, 1], [0, 1]], steel);
        S.quad(b, a, a2, b2, [[0, 0], [1, 0], [1, 1], [0, 1]], steel);
        posts.push(new THREE.Matrix4().makeTranslation(a[0], p.y + 0.4, a[2]));
      }
    }
    const m = new THREE.Mesh(S.geometry(), mats.metal); m.castShadow = true; scene.add(m);
    const pm = new THREE.InstancedMesh(new THREE.BoxGeometry(0.14, 1.0, 0.14), new THREE.MeshLambertMaterial({ color: '#9aa0a6' }), posts.length);
    posts.forEach((mm, i) => pm.setMatrixAt(i, mm));
    scene.add(pm);
  }

  // ---------- crosswalks in town ----------
  {
    const S = new Soup(), white = new THREE.Color('#f2f2ee');
    const zebra = (pp, i) => {
      const p = pp[i], f = frame(pp, i);
      for (let k = -4; k <= 4; k++) {
        const cx = p.x + f.rx * k * 0.95, cz = p.z + f.rz * k * 0.95, y = p.y + 0.09;
        const a = [cx - f.tx * 1.8 - f.rx * 0.25, y, cz - f.tz * 1.8 - f.rz * 0.25], b = [cx + f.tx * 1.8 - f.rx * 0.25, y, cz + f.tz * 1.8 - f.rz * 0.25];
        const c = [cx + f.tx * 1.8 + f.rx * 0.25, y, cz + f.tz * 1.8 + f.rz * 0.25], d = [cx - f.tx * 1.8 + f.rx * 0.25, y, cz - f.tz * 1.8 + f.rz * 0.25];
        upTri(S, a, b, c, [0, 0], [1, 0], [1, 1], white); upTri(S, a, c, d, [0, 0], [1, 1], [0, 1], white);
      }
    };
    for (let i = 0; i < P.length; i++) if (P[i].x > W.town.x0 && P[i].x < W.town.x1 && P[i].z > W.town.zMain - 15 && i % 22 === 0) zebra(P, i);
    for (const s of streets) zebra(s, Math.floor(s.length / 2));
    scene.add(new THREE.Mesh(S.geometry(), new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 })));
  }

  // ---------- cars ----------
  const carGeo = mergeColored([
    [new THREE.BoxGeometry(1.85, 0.62, 4.4).translate(0, 0.62, 0), '#ffffff'],
    [new THREE.BoxGeometry(1.7, 0.08, 4.3).translate(0, 0.96, 0), '#ffffff'],
    [new THREE.CylinderGeometry(0.8, 0.95, 0.62, 4, 1).rotateY(Math.PI / 4).scale(1.18, 1, 2.0).translate(0, 1.28, -0.25), '#ffffff'],
    [new THREE.CylinderGeometry(0.82, 0.97, 0.5, 4, 1).rotateY(Math.PI / 4).scale(1.2, 1, 2.02).translate(0, 1.24, -0.25), '#2b3746'],
    ...[[-0.86, 1.35], [0.86, 1.35], [-0.86, -1.4], [0.86, -1.4]].map(([x, z]) => [new THREE.CylinderGeometry(0.36, 0.36, 0.26, 10).rotateZ(Math.PI / 2).translate(x, 0.36, z), '#181818']),
    [new THREE.BoxGeometry(1.5, 0.14, 0.05).translate(0, 0.72, 2.21), '#fff6d8'],
    [new THREE.BoxGeometry(1.5, 0.12, 0.05).translate(0, 0.74, -2.21), '#c8281e'],
  ]);
  const busGeo = mergeColored([
    [new THREE.BoxGeometry(2.55, 2.9, 11.5).translate(0, 1.85, 0), '#ffffff'],
    [new THREE.BoxGeometry(2.6, 1.0, 10.4).translate(0, 2.45, -0.3), '#24303c'],
    [new THREE.BoxGeometry(2.6, 1.5, 0.08).translate(0, 2.2, 5.76), '#24303c'],
    [new THREE.BoxGeometry(2.62, 0.25, 11.6).translate(0, 1.05, 0), '#d23a2a'],
    ...[[-1.15, 3.8], [1.15, 3.8], [-1.15, -3.6], [1.15, -3.6]].map(([x, z]) => [new THREE.CylinderGeometry(0.5, 0.5, 0.3, 12).rotateZ(Math.PI / 2).translate(x, 0.5, z), '#181818']),
  ]);
  const CAR_COLS = ['#e8e8e8', '#d93b30', '#2f6fdf', '#1c1c1c', '#9aa1aa', '#2fbf9a', '#e8e8e8', '#7a8590', '#ff7a2f', '#9be04a', '#ffffff', '#3a3f46'];
  const carMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  // parked cars along the town streets
  {
    const list = [];
    const park = (pp, gap) => {
      for (let i = 3; i < pp.length - 3; i += gap) {
        if (R() < 0.35) continue;
        const p = pp[i], f = frame(pp, i), sd = R() < 0.5 ? -1 : 1;
        if (p.x < W.town.x0 || p.x > W.town.x1) continue;
        const x = p.x + f.rx * sd * (HW + 1.6), z = p.z + f.rz * sd * (HW + 1.6);
        list.push({ x, z, y: p.y, rot: Math.atan2(f.tx, f.tz) + (R() < 0.5 ? 0 : Math.PI) });
      }
    };
    park(P.filter(p => p.z > W.town.zMain - 30), 4);
    streets.forEach(s => park(s, 4));
    const m = new THREE.InstancedMesh(carGeo, carMat, list.length), q = new THREE.Quaternion(), e = new THREE.Euler(), one = new THREE.Vector3(1, 1, 1), c = new THREE.Color();
    list.forEach((o, i) => { m.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(o.x, o.y + 0.05, o.z), q.setFromEuler(e.set(0, o.rot, 0)), one)); m.setColorAt(i, c.set(R.pick(CAR_COLS))); W.addOb(o.x, o.z, 2.2, o.y + 1.6, 'Auto'); });
    m.castShadow = true;
    scene.add(m);
  }
  // moving traffic on the pass road
  const traffic = [];
  for (let k = 0; k < 46; k++) traffic.push({ s: R() * road.len, dir: R() < 0.5 ? 1 : -1, v: R.range(11, 19), bus: k % 8 === 3, col: R.pick(CAR_COLS), x: 0, y: 0, z: 0, k: 1 });
  const carMesh = new THREE.InstancedMesh(carGeo, carMat, traffic.length), busMesh = new THREE.InstancedMesh(busGeo, carMat, traffic.length);
  carMesh.castShadow = busMesh.castShadow = true;
  carMesh.frustumCulled = busMesh.frustumCulled = false;
  { const c = new THREE.Color(); traffic.forEach((t, i) => { carMesh.setColorAt(i, c.set(t.col)); busMesh.setColorAt(i, c.set('#ffffff')); }); }
  scene.add(carMesh, busMesh);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), pv = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), zero = new THREE.Vector3();
  W.traffic = traffic;
  W.updateTraffic = dt => {
    for (let i = 0; i < traffic.length; i++) {
      const t = traffic[i];
      t.s = ((t.s + t.v * t.dir * dt) % road.len + road.len) % road.len;
      let k = t.k; while (k < P.length - 1 && P[k].s < t.s) k++; while (k > 1 && P[k - 1].s > t.s) k--; t.k = k;
      const a = P[k - 1], b = P[k], f = (t.s - a.s) / Math.max(0.001, b.s - a.s);
      let tx = b.x - a.x, tz = b.z - a.z; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
      const lane = 2.1 * t.dir;
      t.x = lerp(a.x, b.x, f) + tz * lane; t.z = lerp(a.z, b.z, f) - tx * lane; t.y = lerp(a.y, b.y, f) + 0.06;
      m4.compose(pv.set(t.x, t.y, t.z), q.setFromEuler(e.set(0, Math.atan2(tx * t.dir, tz * t.dir), 0)), one);
      (t.bus ? busMesh : carMesh).setMatrixAt(i, m4);
      m4.compose(pv, q, zero);
      (t.bus ? carMesh : busMesh).setMatrixAt(i, m4);
    }
    carMesh.instanceMatrix.needsUpdate = busMesh.instanceMatrix.needsUpdate = true;
  };
  W.updateTraffic(0);

  // ---------- street lamps in town ----------
  {
    const lampGeo = mergeColored([
      [new THREE.CylinderGeometry(0.09, 0.13, 7.5, 6).translate(0, 3.75, 0), '#5d636b'],
      [new THREE.BoxGeometry(0.1, 0.1, 1.8).translate(0, 7.4, 0.9), '#5d636b'],
      [new THREE.BoxGeometry(0.42, 0.16, 0.7).translate(0, 7.3, 1.75), '#f4eccb'],
    ]);
    const list = [];
    const lamps = (pp, gap) => {
      for (let i = 2; i < pp.length - 2; i += gap) {
        const p = pp[i]; if (p.x < W.town.x0 || p.x > W.town.x1 || p.z < W.town.zMain - 40) continue;
        const f = frame(pp, i), sd = (i / gap) % 2 ? 1 : -1, off = HW + 1.4;
        const x = p.x + f.rx * sd * off, z = p.z + f.rz * sd * off;
        list.push(new THREE.Matrix4().compose(new THREE.Vector3(x, p.y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.atan2(-f.rx * sd, -f.rz * sd), 0)), new THREE.Vector3(1, 1, 1)));
        W.addOb(x, z, 0.4, p.y + 7.6, 'Laterne');
      }
    };
    lamps(P, 5); streets.forEach(s => lamps(s, 5));
    const m = new THREE.InstancedMesh(lampGeo, new THREE.MeshLambertMaterial({ vertexColors: true }), list.length);
    list.forEach((mm, i) => m.setMatrixAt(i, mm));
    m.castShadow = true;
    scene.add(m);
  }
}
