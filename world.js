import * as THREE from './vendor/three.module.min.js';
import { clamp, lerp, smooth, rng, hash2, fbm, ridged } from './util.js';
import { handsOffPath } from './aero.js';
import * as TX_ from './textures.js';
import { buildRoads } from './roads.js';
import { buildBuildings } from './buildings.js';
import { buildForest } from './forest.js';
import { buildLines } from './lines.js';
import { buildRocks } from './rocks.js';
import { planCity } from './city.js';

// ============================================================
//  The world: a mountainside dropping to the sea.
//  Summit exit -> alpine rock and meadow -> forested creek ravine (the natural line)
//  crossed by a serpentine pass road with bridges -> hamlet with a building site and crane
//  -> power line -> small town on a terrace above the sea cliffs, football pitch to land on.
// ============================================================

export const START_Y = 1150;
const X0 = -1300, X1 = 1300, Z0 = -520, Z1 = 2900, CS = 10;
const NX = (X1 - X0) / CS, NZ = (Z1 - Z0) / CS;
const ZS = 1860;                 // the terrace (shelf) starts here
const COAST_Z = 2390;            // cliff edge to the sea

const FBM = fbm, RIDGED = ridged;

// level 'eden': the alpine valley. level 'city': the same kind of mountain with another line down it,
// a high-rise city on the slopes and the terrace, and a harbour instead of sea cliffs.
export function buildWorld({ scene, renderer, sunDir, level = 'eden', fog = null }) {
  const CITY = level === 'city', SGN = CITY ? -1 : 1;      // the city mountain is laid out the other way round
  const R = rng(CITY ? 8181 : 4242);
  const W = { scene, renderer, sunDir, fog, R, START_Y, X0, X1, Z0, Z1, CS, NX, NZ, ZS, COAST_Z, level, CITY, SGN };
  // the city has its own relief: the same noise, sampled somewhere else
  const fbm = CITY ? (x, z, o) => FBM(x + 613.7, z - 271.3, o) : FBM;
  const ridged = CITY ? (x, z, o) => RIDGED(x - 427.1, z + 158.9, o) : RIDGED;

  // ---------- the natural line and the long profile ----------
  const meander = CITY
    ? z => -(170 * Math.sin(z / 640) + 50 * Math.sin(z / 250 + 2)) * smooth(0, 450, z)
    : z => (150 * Math.sin(z / 760) + 55 * Math.sin(z / 300 + 1)) * smooth(0, 450, z);
  W.meander = meander;
  const traj = handsOffPath(START_Y, 2700);
  let ti = 0;
  const trajY = zq => { if (zq < traj[ti][0]) ti = 0; while (ti < traj.length - 2 && traj[ti + 1][0] < zq) ti++; const [z0, y0] = traj[ti], [z1, y1] = traj[ti + 1]; return lerp(y0, y1, clamp((zq - z0) / (z1 - z0), 0, 1)); };
  // terrain sits ~30 m below the hands-off path, with rolls; the ravine adds depth on the line itself
  const aglT = zq => lerp(0.5, 40, smooth(0, 70, zq)) - 10 * smooth(300, 500, zq) + 12 * Math.sin(zq / 260) * smooth(120, 320, zq) + 5 * Math.sin(zq / 97 + 1) * smooth(120, 320, zq);
  const PSTEP = 4, PROF = [];
  // above the terrace the slope steepens (a bluff): the pilot gains height for flare and canopy
  for (let z = 0; z <= Z1 + 8; z += PSTEP) PROF.push(z <= ZS ? trajY(z) - aglT(z) - 120 * smooth(ZS - 300, ZS, z) : 0);
  const shelfY0 = PROF[Math.round(ZS / PSTEP)];
  // (city: the lower town on the reclaimed land is nearly level)
  const shelfFall = CITY ? z => 0.075 * Math.min(z - ZS, 240) + 0.026 * Math.max(0, z - ZS - 240) : z => (z - ZS) * 0.075;
  for (let i = 0, z = 0; z <= Z1 + 8; i++, z += PSTEP) if (z > ZS) PROF[i] = shelfY0 - shelfFall(z) - 22 * smooth(ZS, ZS + 160, z);
  const lineH = z => {
    if (z < -20) return START_Y + (-z - 20) * 0.85 + 20 * smooth(-20, -60, z);
    if (z <= 0) return START_Y;
    const i = clamp(z / PSTEP, 0, PROF.length - 2), i0 = Math.floor(i);
    return lerp(PROF[i0], PROF[i0 + 1], i - i0);
  };
  W.lineH = lineH;
  W.trajY = trajY;
  // the coast: gently waving cliffs, and a headland with a lighthouse sticking out into the sea
  // (city: a straight quay and a square of reclaimed land for the container terminal)
  const CAPE = CITY ? { x: -690, len: 210 } : { x: 540, len: 250 };
  const capeShape = CITY ? x => 1 - smooth(215, 235, Math.abs(x - CAPE.x)) : x => 1 - smooth(55, 200, Math.abs(x - CAPE.x + 18 * Math.sin(x / 37)));
  const coastZ = CITY
    ? x => COAST_Z + 90 + 12 * Math.sin(x / 310 + 0.6) + 5 * Math.sin(x / 120) + CAPE.len * capeShape(x)
    : x => COAST_Z + 45 * Math.sin(x / 310 + 0.6) + 25 * Math.sin(x / 120) + CAPE.len * capeShape(x);
  CAPE.z = coastZ(CAPE.x) - 62;
  W.CAPE = CAPE;
  const SHELF_END = lineH(CITY ? COAST_Z + 90 : COAST_Z);
  const QUAY = 4.5;                                  // city: the waterfront lies this high above the harbour
  const SEA_Y = CITY ? SHELF_END - 9 : SHELF_END - 135;
  W.SEA_Y = SEA_Y; W.coastZ = coastZ;

  // ---------- the creek ravine ----------
  const RZ0 = 240, RZ1 = ZS - 20;
  const ravineX = z => meander(z) + 22 * Math.sin(z / 140 + (CITY ? 2.3 : 0.4)) * smooth(RZ0, RZ0 + 200, z);
  // (city: the creek disappears into a culvert where the town begins)
  const CREEK_END = CITY ? RZ1 + 70 : COAST_Z + 40;
  const ravineDepth = z => 62 * smooth(RZ0, RZ0 + 160, z) * (1 - smooth(RZ1 - 120, RZ1, z)) + 5 * smooth(RZ1 - 200, RZ1, z) * (CITY ? 1 - smooth(RZ1 + 24, RZ1 + 66, z) : 1);
  const SLOT = CITY ? [1020, 1270] : [500, 760];
  const slotMask = z => smooth(SLOT[0], SLOT[0] + 60, z) * (1 - smooth(SLOT[1] - 60, SLOT[1], z));   // narrow slot section
  W.ravineX = ravineX; W.RZ0 = RZ0; W.RZ1 = RZ1; W.SLOT = SLOT; W.ROOF_Z = CITY ? 1125 : 625;
  const ravDist = (x, z) => (z > RZ0 - 40 && z < CREEK_END) ? Math.abs(x - ravineX(Math.min(z, RZ1 + 300))) : 1e9;
  W.ravDist = ravDist;

  // ---------- granite outcrops (some too tall to clear when low) ----------
  const OUT = [];
  for (let t = 0; OUT.length < 34 && t < 4000; t++) {
    const z = R.range(150, ZS - 80), side = R() < 0.5 ? -1 : 1;
    const x = meander(z) + side * R.range(110, 950);
    if (ravDist(x, z) < 110 || x < X0 + 60 || x > X1 - 60) continue;
    const big = OUT.length < 7;
    const r = big ? R.range(45, 70) : R.range(16, 40), h = big ? R.range(55, 95) : R.range(10, 34);
    if (OUT.some(o => Math.hypot(o.x - x, o.z - z) < o.r + r + 60)) continue;
    OUT.push({ x, z, r, h, rot: R() * Math.PI, el: R.range(1, big ? 2.6 : 1.6) });
  }
  W.OUT = OUT;

  const BANDS = CITY ? [{ Z: 878, drop: 48 }, { Z: 1300, drop: 30 }, { Z: 1508, drop: 40 }] : [{ Z: 665, drop: 42 }, { Z: 1095, drop: 52 }, { Z: 1300, drop: 34 }];
  const bandZ = (b, x) => b.Z + 26 * Math.sin(x / 150 + b.Z) + 10 * Math.sin(x / 53);
  const bandOffset = (x, z) => {
    let o = 0;
    const sd = (x - meander(z)) * SGN, dx = Math.abs(sd);
    // left of the line the bands run far out; on the right they stop at the ravine so the Riss keeps falling evenly
    const span = sd < 0 ? 1 - smooth(300, 380, dx) : 1 - smooth(95, 150, dx);
    if (span <= 0) return 0;
    for (const b of BANDS) { const bz = bandZ(b, x); if (z > bz - 8 && z < bz + 340) o -= b.drop * span * (smooth(bz - 5, bz + 5, z) - smooth(bz + 5, bz + 330, z)); }
    return o;
  };
  W.BANDS = BANDS; W.bandZ = bandZ;
  // the flanks of the valley: rock spurs with sharp, notched crests coming down towards the valley,
  // couloirs between them. A saddle on the left lets the pass road in.
  const flankMask = (x, z, dx, shelf) => {
    let m = smooth(600, 860, Math.abs(dx)) * (1 - shelf) * smooth(40, 240, z);
    if (dx < 0) m *= smooth(70, 190, Math.abs(z - 560));
    return m;
  };
  function flankRelief(x, z, dx, shelf) {
    const fl = flankMask(x, z, dx, shelf);
    if (fl <= 0) return 0;
    const u = Math.abs(dx) * 0.9 + z * 0.4 + 70 * fbm(x * 0.0035 + 9, z * 0.0035);
    const crest = 1 - Math.abs(Math.sin(u / 190 * Math.PI));          // 1 on the crest line, 0 in the couloir
    const amp = 80 + 70 * clamp(fbm(x * 0.0018 + 5, z * 0.0018) + 0.5, 0, 1);
    const notch = 1 - 0.5 * smooth(0.5, 0.78, fbm(x * 0.012 + 3, z * 0.012 + 8) + 0.5);   // gaps in the crest
    if (CITY) return fl * amp * 0.5 * (crest * (0.75 + 0.25 * notch) - 0.2);              // rounder, wooded hills
    return fl * amp * (Math.pow(crest, 1.5) * notch - 0.25);
  }
  W.flankMask = (x, z) => flankMask(x, z, x - meander(z), smooth(ZS - 120, ZS + 60, z));
  function baseHeightRaw(x, z) {
    const m = meander(z), dx = x - m;
    const calm = smooth(25, 180, Math.hypot(x, z));
    const shelf = smooth(ZS - 120, ZS + 60, z);
    let h = lineH(z);
    // broad bowl rising to side ridges
    // (city: the terrace stays level right across, the hills end in a bluff behind the town)
    h += (dx / 900) ** 2 * 120 * (CITY ? 1 - 0.88 * shelf : 1) + Math.max(0, Math.abs(dx) - 820) * (CITY ? 0.46 : 0.6) * (1 - (CITY ? 0.96 : 0.6) * shelf);
    // ribs and gullies running down the fall line, rolling ground
    h += ((ridged(x * 0.0042, z * 0.0013) - 0.55) * 46 + fbm(x * 0.003, z * 0.003) * 26) * calm * (1 - 0.8 * shelf);
    h += Math.sin(z / 170 + fbm(x * 0.003, z * 0.003) * 3) * 5 * calm * (1 - shelf);
    h += fbm(x * 0.025 + 31, z * 0.025 - 7, 2) * 2.5 * calm;
    h += bandOffset(x, z);
    h += flankRelief(x, z, dx, shelf);
    // the knoll on the headland
    if (!CITY) { const dk = Math.hypot(x - CAPE.x, z - CAPE.z); if (dk < 120) h += 24 * (1 - smooth(14, 120, dk)); }
    // summit: rocky dome behind and beside the exit
    if (z < 120) h += Math.max(0, 1 - Math.hypot(x / 260, (z + 60) / 200)) * 55 * smooth(-10, 30, Math.abs(x) - 15);
    // outcrops: steep sides, rounded tops
    for (const o of OUT) {
      const dxo = x - o.x, dzo = z - o.z;
      if (Math.abs(dxo) > o.r * o.el + 20 || Math.abs(dzo) > o.r * o.el + 20) continue;
      const c = Math.cos(o.rot), s = Math.sin(o.rot);
      const u = (dxo * c - dzo * s) / o.el, v = dxo * s + dzo * c;
      const d = Math.hypot(u, v) + fbm(x * 0.05, z * 0.05) * 7;
      if (d < o.r + 12) h += o.h * (1 - smooth(o.r * 0.35, o.r, d)) * (0.7 + 0.45 * ridged(x * 0.035, z * 0.035, 3));
    }
    return h;
  }
  // a tarn on a rock bench at the foot of the right flank: a headwall behind it, in front a lip
  // where the outlet falls over the edge
  const LAKE = { x: meander(878) + 650, z: 878, r: 60, el: 1.15, y: 0 };
  LAKE.y = baseHeightRaw(LAKE.x, LAKE.z) - 3;
  const lakeD = (x, z) => Math.hypot(x - LAKE.x, (z - LAKE.z) * LAKE.el);
  W.LAKE = LAKE; W.lakeD = lakeD;
  function baseHeight0(x, z) {
    const h = baseHeightRaw(x, z), d = lakeD(x, z);
    if (d > LAKE.r + 75) return h;
    if (d < LAKE.r) return LAKE.y - 0.3 - 7 * (1 - (d / LAKE.r) ** 2);
    const down = smooth(-0.3, 0.3, (z - LAKE.z) / d);                        // 1 on the downhill side
    const outlet = down > 0.9 && Math.abs(x - LAKE.x) < 7;
    const shore = LAKE.y + (outlet ? -0.5 : Math.min(3.5, (d - LAKE.r) * 0.25));
    return lerp(shore, h, smooth(LAKE.r + 14, lerp(LAKE.r + 62, LAKE.r + 34, down), d));
  }
  // the ravine: floor coming down in steps (waterfalls), steep rocky walls, forested upper slopes
  function ravineCut(x, z, h) {
    const d = ravDist(x, z);
    if (d > 95) return h;
    const zc = Math.min(z, RZ1 + 300);
    const D = ravineDepth(zc);
    if (D <= 0.1) return h;
    const terr = smooth(RZ1 - 120, RZ1, z), slot = slotMask(z);
    const rw = lerp(lerp(58 + 14 * fbm(z * 0.01, 3.3), 27, slot), 16, terr), fw = lerp(lerp(11, 6, slot), 3.5, terr);
    const floorBase = lineH(zc) - D + bandOffset(ravineX(zc), zc);
    // irregular steps (6..11 m): the creek falls over rock ledges
    const SH = 8.5, ofs = fbm(Math.floor(floorBase / SH) * 0.37, 2.2) * 0.35;
    const q = floorBase / SH + ofs, stepped = (Math.floor(q) + smooth(0.72, 1, q - Math.floor(q)) - ofs) * SH;
    const floorY = lerp(floorBase, stepped, 0.6 * smooth(14, 26, D));
    const t = clamp((d - fw) / (rw - fw), 0, 1);
    const wall = floorY + (h - floorY) * benchProfile(t, z * 0.013 + 4.1);
    const y = d < fw ? floorY + (d / fw) ** 2 * 1.5 : wall;
    return Math.min(h, y);
  }
  // wall shape across a canyon (t: 0 = foot, 1 = rim): two steep rock steps with a ledge between,
  // varying along the canyon; sometimes one straight wall
  function benchProfile(t, n) {
    const v = fbm(n, 7.7);
    const ledgeH = 0.38 + 0.25 * v, ledgeW = 0.12 + 0.18 * smooth(-0.2, 0.3, v);
    const a = 0.32 - ledgeW / 2, b = a + ledgeW;
    return ledgeH * smooth(0, a, t) + (1 - ledgeH) * smooth(b, Math.min(0.97, b + 0.32), t);
  }

  // ---------- more canyons and an abyss: branching routes down the mountain ----------
  // ctrl points: [dx from the line (or 'J' to join the main ravine), z]
  const CUT_DEFS = [
    { name: 'Riss', ctrl: [[10, 215], [70, 330], [170, 460], [235, 600], [215, 740], [135, 865], ['J', 975]], depth: [14, 135, 120], rw: [30, 46], fw: [6, 9], ridge: 90 },
    { name: 'Linker Canyon', ctrl: [[-150, 95], [-250, 215], [-390, 350], [-470, 510], [-440, 680], [-370, 840], [-300, 1000], [-200, 1150], [-80, 1255], ['J', 1330]], depth: [18, 85, 70], rw: [34, 58], fw: [7, 11], ridge: 55 },
    { name: 'Seitenschlucht', ctrl: [[530, 1170], [390, 1265], [230, 1355], ['J', 1440]], depth: [14, 55, 60], rw: [24, 40], fw: [5, 8] },
    { name: 'Untere Schlucht', ctrl: [[-540, 1440], [-390, 1525], [-210, 1615], ['J', 1700]], depth: [12, 50, 55], rw: [24, 40], fw: [5, 8] },
  ];
  const CUTS = [];
  const CH = 30, cutHash = new Map();
  const ravFloorAt = z => { const zc = Math.min(z, RZ1 + 300); return lineH(zc) - ravineDepth(zc) + bandOffset(ravineX(zc), zc); };
  for (const def of CUT_DEFS) {
    const ctrl = def.ctrl.map(([dx, z]) => new THREE.Vector3(dx === 'J' ? ravineX(z) : meander(z) + dx * SGN, 0, z));
    const curve = new THREE.CatmullRomCurve3(ctrl, false, 'centripetal');
    const n = Math.ceil(curve.getLength() / 4);
    const pts = curve.getSpacedPoints(n);
    const S = [], ds = curve.getLength() / n;
    let prevF = Infinity, budget = Infinity;
    for (let i = 0; i <= n; i++) {
      const t = i / n, p = pts[i];
      const dep = t < 0.45 ? lerp(def.depth[0], def.depth[1], smooth(0, 0.45, t)) : lerp(def.depth[1], def.depth[2], smooth(0.45, 1, t));
      let f = baseHeight0(p.x, p.z) - dep;
      const joins = def.ctrl[def.ctrl.length - 1][0] === 'J';
      if (joins) f = lerp(f, ravFloorAt(p.z) - 1, smooth(0.72, 1, t));
      // rock ledges in the floor (dry falls)
      const SH = 9, q = f / SH, stepped = (Math.floor(q) + smooth(0.7, 1, q - Math.floor(q))) * SH;
      f = lerp(f, stepped, 0.55);
      // the floor must fall at least as steeply as the wingsuit glides (1:2.4), or a pilot down there runs into it
      budget = Math.min(budget === Infinity ? f : budget - ds * 0.47, f + 6);
      f = Math.min(f, prevF, budget); prevF = f;
      const nv = fbm(t * 9 + def.rw[0], 2.3) * 0.5 + 0.5;
      S.push({ x: p.x, z: p.z, f, rw: lerp(def.rw[0], def.rw[1], nv) * smooth(-0.15, 0.12, t) + 8, fw: lerp(def.fw[0], def.fw[1], nv), n: t * 11 + CUTS.length * 3.1, cut: CUTS.length });
    }
    // end exactly on the floor of the ravine it joins: never below a line that still falls at the glide angle to it
    if (def.ctrl[def.ctrl.length - 1][0] === 'J') {
      const last = S[S.length - 1], fEnd = ravFloorAt(last.z) - 1;
      for (let i = 0; i < S.length; i++) S[i].f = Math.max(S[i].f, fEnd + (S.length - 1 - i) * ds * 0.47);
    }
    const cut = { name: def.name, S, ds };
    CUTS.push(cut);
    S.forEach((s, i) => { s.i = i; const k = Math.floor(s.x / CH) + ',' + Math.floor(s.z / CH); if (!cutHash.has(k)) cutHash.set(k, []); cutHash.get(k).push(s); });
  }
  W.CUTS = CUTS;
  // rock ridges the deep canyons cut through: the walls grow upwards instead of the floor going down,
  // so the canyon floor can keep falling at the glide angle and still be an abyss
  const RIDGE = new Float32Array((NX + 1) * (NZ + 1));
  CUTS.forEach((cut, ci) => {
    const amp0 = CUT_DEFS[ci].ridge || 0;
    if (!amp0) return;
    const S = cut.S;
    for (let i = 0; i < S.length; i += 2) {
      const s = S[i], t = i / (S.length - 1);
      const amp = amp0 * smooth(0.14, 0.32, t) * (1 - smooth(0.74, 0.93, t));
      if (amp <= 0) continue;
      const Rr = s.rw + 130;
      const ix0 = clamp(Math.floor((s.x - Rr - X0) / CS), 0, NX), ix1 = clamp(Math.ceil((s.x + Rr - X0) / CS), 0, NX);
      const iz0 = clamp(Math.floor((s.z - Rr - Z0) / CS), 0, NZ), iz1 = clamp(Math.ceil((s.z + Rr - Z0) / CS), 0, NZ);
      for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
        const d = Math.hypot(X0 + ix * CS - s.x, Z0 + iz * CS - s.z);
        if (d > Rr) continue;
        const v = amp * (1 - smooth(s.rw * 0.75, Rr, d));
        const k = iz * (NX + 1) + ix;
        if (v > RIDGE[k]) RIDGE[k] = v;
      }
    }
  });
  const baseHeight = (x, z) => {
    const ix = clamp(Math.round((x - X0) / CS), 0, NX), iz = clamp(Math.round((z - Z0) / CS), 0, NZ);
    const r = RIDGE[iz * (NX + 1) + ix];
    return baseHeight0(x, z) + (r > 0 ? r * (0.78 + 0.35 * ridged(x * 0.012, z * 0.012, 3)) : 0);
  };
  // nearest canyon centre sample (or null)
  function cutNear(x, z) {
    const cx = Math.floor(x / CH), cz = Math.floor(z / CH);
    let best = null, bd = 1e9;
    for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) {
      const l = cutHash.get((cx + a) + ',' + (cz + b)); if (!l) continue;
      for (const s of l) { const d = (s.x - x) ** 2 + (s.z - z) ** 2; if (d < bd) { bd = d; best = s; } }
    }
    return best ? { s: best, d: Math.sqrt(bd) } : null;
  }
  W.cutNear = cutNear;
  function canyonCut(x, z, h) {
    const c = cutNear(x, z);
    if (!c || c.d > c.s.rw) return h;
    const { s, d } = c;
    if (h <= s.f) return h;
    const t = clamp((d - s.fw) / (s.rw - s.fw), 0, 1);
    const y = d < s.fw ? s.f + (d / s.fw) ** 2 * 1.2 : s.f + (h - s.f) * benchProfile(t, s.n);
    return Math.min(h, y);
  }

  // the coast: terrace edge falls as a cliff into the sea
  function coast(x, z, h) {
    const cz = coastZ(x);
    if (CITY) {
      // the waterfront: the ground levels out towards a quay wall
      const zq = cz - CAPE.len * capeShape(x);          // the shore without the reclaimed land: all of that is level
      if (z < zq - 120) return h;
      const quay = SEA_Y + QUAY;
      h = lerp(h, quay, smooth(zq - 120, zq - 34, z));
      return lerp(h, SEA_Y - 11, smooth(cz - 4, cz + 8, z));
    }
    if (z < cz - 10) return h;
    const t = smooth(cz - 10, cz + 55, z);
    return lerp(h, SEA_Y - 18, t);
  }

  // ---------- heightfield ----------
  const HF0 = new Float32Array((NX + 1) * (NZ + 1));   // without ravine and canyons
  const HF00 = new Float32Array((NX + 1) * (NZ + 1));  // also without the ridges (road levels)
  const HF = new Float32Array((NX + 1) * (NZ + 1));
  for (let iz = 0; iz <= NZ; iz++) for (let ix = 0; ix <= NX; ix++) {
    const x = X0 + ix * CS, z = Z0 + iz * CS, k = iz * (NX + 1) + ix;
    const bh = baseHeight(x, z);
    HF00[k] = coast(x, z, baseHeight0(x, z));
    HF0[k] = coast(x, z, bh); HF[k] = coast(x, z, canyonCut(x, z, ravineCut(x, z, bh)));
  }
  const sampler = A => (x, z) => {
    const gx = clamp((x - X0) / CS, 0, NX - 1e-4), gz = clamp((z - Z0) / CS, 0, NZ - 1e-4);
    const ix = Math.floor(gx), iz = Math.floor(gz), u = gx - ix, v = gz - iz, k = iz * (NX + 1) + ix;
    const h00 = A[k], h10 = A[k + 1], h01 = A[k + NX + 1], h11 = A[k + NX + 2];
    return u + v <= 1 ? h00 + (h10 - h00) * u + (h01 - h00) * v : h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - v);
  };
  W.HF = HF; W.HF0 = HF0;
  W.h0 = sampler(HF0);
  W.h00 = sampler(HF00);
  W.groundH = sampler(HF);
  W.hAt = (ix, iz) => HF[clamp(iz, 0, NZ) * (NX + 1) + clamp(ix, 0, NX)];
  W.cutDepth = (x, z) => W.h0(x, z) - W.groundH(x, z);
  // is this spot inside or close to any canyon, abyss or the ravine?
  W.inCanyon = (x, z, pad = 0) => { const c = cutNear(x, z); return (c && c.d < c.s.rw + pad) || ravDist(x, z) < (z < RZ1 ? 60 : 10) + pad; };

  // ---------- roads: path, levels, carve into the heightfield ----------
  buildRoads.plan(W);     // centrelines + levels, carves road beds and bridges into HF
  if (CITY) planCity(W);  // parks, the racecourse, how high the town builds
  // creek water level along the ravine and over the terrace
  const RSTEP = 4, riverY = [], falls = [];
  const riverZ1 = CITY ? RZ1 + 52 : coastZ(ravineX(COAST_Z)) + 4;
  {
    let prev = Infinity;
    for (let z = RZ0 + 60; z <= riverZ1; z += RSTEP) {
      const x = ravineX(Math.min(z, RZ1 + 300));
      let y = Math.min(W.groundH(x, z), W.groundH(x - 4, z), W.groundH(x + 4, z)) + 1.2;
      y = Math.min(y, prev);
      if (prev - y > 3 && prev !== Infinity && !falls.some(f => z - f.z < 25)) falls.push({ x, y, z });
      riverY.push(y); prev = y;
    }
    if (!CITY) falls.push({ x: ravineX(RZ1 + 300), y: SEA_Y + 2, z: riverZ1 + 30, big: true });
  }
  const RIV0 = RZ0 + 60;
  const riverYAt = z => { const i = clamp((z - RIV0) / RSTEP, 0, riverY.length - 1), i0 = Math.floor(i), i1 = Math.min(i0 + 1, riverY.length - 1); return lerp(riverY[i0], riverY[i1], i - i0); };
  const inCreek = (x, z) => z > RIV0 && z < riverZ1 && Math.abs(x - ravineX(Math.min(z, RZ1 + 300))) < (z > RZ1 - 60 ? 4 : 5.5);
  const inSea = (x, z) => z > coastZ(x) - 20 && W.groundH(x, z) < SEA_Y;
  const inLake = (x, z) => lakeD(x, z) < LAKE.r + 4 && W.groundH(x, z) < LAKE.y;
  const waterAt = (x, z) => inCreek(x, z) ? riverYAt(z) : inLake(x, z) ? LAKE.y : z > COAST_Z - 120 ? SEA_Y : -Infinity;
  W.inLake = inLake;
  // the outlet of the tarn falls over the lip
  {
    const zl = LAKE.z + (LAKE.r + 15) / LAKE.el;
    let zf = zl + 6; while (zf < zl + 60 && W.groundH(LAKE.x, zf) - W.groundH(LAKE.x, zf + 6) > 3) zf += 3;
    LAKE.fall = { x: LAKE.x, z0: zl, z1: zf, y1: W.groundH(LAKE.x, zf) };
    falls.splice(CITY ? falls.length : falls.length - 1, 0, { x: LAKE.x, y: LAKE.fall.y1 + 0.5, z: zf - 2 });
  }
  W.groundOrWater = (x, z) => Math.max(W.groundH(x, z), waterAt(x, z));
  W.isWater = (x, z) => W.groundH(x, z) < waterAt(x, z);
  W.inSea = inSea;
  W.waterName = (x, z) => inSea(x, z) ? (CITY ? 'Ab ins Hafenbecken' : 'Ab ins Meer') : inLake(x, z) ? 'Ab in den See' : 'Ab in den Bach';
  W.riverZ1 = riverZ1;
  W.falls = falls; W.riverYAt = riverYAt; W.inCreek = inCreek;
  W.slopeAt = (x, z) => { const e = 4; return Math.hypot(W.groundH(x + e, z) - W.groundH(x - e, z), W.groundH(x, z + e) - W.groundH(x, z - e)) / (2 * e); };

  // ---------- obstacles: circles with a top, oriented boxes, wires, gates ----------
  const OBC = 25, obstacles = new Map();
  let obId = 0;
  W.addOb = (x, z, r, top, kind) => {
    const k = Math.floor(x / OBC) + ',' + Math.floor(z / OBC);
    if (!obstacles.has(k)) obstacles.set(k, []);
    obstacles.get(k).push({ x, z, r, top, kind, id: obId++ });
  };
  W.forNearObs = (x, z, fn) => {
    const cx = Math.floor(x / OBC), cz = Math.floor(z / OBC);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const l = obstacles.get((cx + a) + ',' + (cz + b)); if (l) for (const o of l) fn(o); }
  };
  W.boxes = []; W.gates = []; W.wires = []; W.fences = []; W.flags = []; W.rotors = [];
  // boxes also go into a coarse grid: W.boxesNear(x, z) lists every box within ~45 m of the point
  const BXC = 60, boxGrid = new Map(), NOBOX = [];
  W.addBox = (x, y, z, hx, hy, hz, rot, kind) => {
    const b = { x, y, z, hx, hy, hz, c: Math.cos(rot), s: Math.sin(rot), kind, id: 'b' + W.boxes.length };
    W.boxes.push(b);
    const r = Math.hypot(hx, hz) + 45;
    for (let cx = Math.floor((x - r) / BXC); cx <= Math.floor((x + r) / BXC); cx++) for (let cz = Math.floor((z - r) / BXC); cz <= Math.floor((z + r) / BXC); cz++) {
      const k = cx + ',' + cz; if (!boxGrid.has(k)) boxGrid.set(k, []); boxGrid.get(k).push(b);
    }
    return b;
  };
  W.boxesNear = (x, z) => boxGrid.get(Math.floor(x / BXC) + ',' + Math.floor(z / BXC)) || NOBOX;
  W.addGate = (x, z, rot, hw, y0, y1, label, bonus) => W.gates.push({ x, z, c: Math.cos(rot), s: Math.sin(rot), hw, y0, y1, label, bonus, done: false });

  // ---------- land use (used by terrain colouring, trees, grass) ----------
  W.forestDens = (x, z) => {
    let f = fbm(x * 0.0048 + 300, z * 0.0048) * 0.9 + 0.4;
    const d = ravDist(x, z);
    f += 0.5 * (1 - smooth(70, 160, d)) * smooth(10, 22, d) * smooth(RZ0, RZ0 + 150, z);
    const c = cutNear(x, z);
    if (c) f += 0.45 * (1 - smooth(c.s.rw, c.s.rw + 90, c.d));
    const lakeWoods = () => { const dl = lakeD(x, z); return dl < LAKE.r + 90 ? 0.55 * smooth(LAKE.r + 6, LAKE.r + 22, dl) * (1 - smooth(LAKE.r + 40, LAKE.r + 90, dl)) * smooth(-0.2, 0.5, (LAKE.z - z) / dl) : 0; };   // woods behind the tarn
    if (CITY) {
      f += 0.16 + lakeWoods() + 0.3 * W.flankMask(x, z);  // subtropical: green right up the hill
      f -= 0.8 * (1 - smooth(90, 300, z));                // open ground around the exit
      f -= 1.5 * smooth(ZS - 50, ZS + 30, z);             // the town: trees only in its parks
      if (W.parkAt) f += W.parkAt(x, z);
      return f;
    }
    f -= 0.7 * (1 - smooth(140, 380, z));                 // alpine: open ground near the top
    f -= 0.6 * smooth(ZS - 60, ZS + 60, z);               // terrace: gardens, not forest
    f += lakeWoods();
    f -= 1.3 * smooth(960, 1050, W.groundH(x, z));        // tree line
    return f;
  };

  // ---------- materials ----------
  const tex = { grass: TX_.grassTexture(), dirt: TX_.dirtTexture(), rock: TX_.rockTexture(), asphalt: TX_.asphaltTexture(), concrete: TX_.concreteTexture(), facade: TX_.facadeTexture(), roof: TX_.roofTexture() };
  W.tex = tex;
  W.waterTime = { value: 0 };
  W.treeTime = { value: 0 };
  W.mats = makeMaterials(W);

  // ---------- terrain ----------
  buildTerrain(W);
  buildWater(W, riverY, RIV0, RSTEP, riverZ1);
  buildRoads.build(W);
  buildLines(W);
  buildBuildings(W);
  buildRocks(W);
  buildForest(W);
  buildStartAndTarget(W);
  if (!CITY) { buildLighthouse(W); buildIslands(W); }

  W.autoPathX = z => z < RZ0 - 80 ? lerp(0, ravineX(RZ0), smooth(0, RZ0, z)) : ravineX(Math.min(z, RZ1));
  W.update = (dt, time, cam, heading) => {
    W.waterTime.value = time; W.treeTime.value = time;
    for (const r of W.rotors) r.rotation.z += dt * 1.2;
    for (let i = 0; i < W.flags.length; i++) W.flags[i].rotation.y = Math.sin(time * 4 + i) * 0.35;
    W.updateTraffic(dt);
    if (W.cityUpdate) W.cityUpdate(dt, time);
    W.updateForest(cam);
    W.grass.update(cam.x + Math.sin(heading) * 55, cam.z + Math.cos(heading) * 55, time);
  };
  return W;
}

// ------------------------------------------------------------------
function makeMaterials(W) {
  const { tex } = W;
  const NOISE = `
    varying vec3 vWPos;
    float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y); }`;
  const worldPos = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <project_vertex>', `#include <project_vertex>
      #ifdef USE_INSTANCING
        vWPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
      #else
        vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
      #endif`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + NOISE);
  };
  W.worldPos = worldPos;

  // terrain: grass / dirt / rock textures blended by per-vertex weights + slope, triplanar rock
  const terrain = new THREE.MeshLambertMaterial({ vertexColors: true });
  terrain.onBeforeCompile = sh => {
    worldPos(sh);
    Object.assign(sh.uniforms, { tGrass: { value: tex.grass }, tDirt: { value: tex.dirt }, tRock: { value: tex.rock } });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aMat; varying vec4 vMat; varying vec3 vWN;')
      .replace('#include <defaultnormal_vertex>', '#include <defaultnormal_vertex>\n  vMat = aMat; vWN = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D tGrass, tDirt, tRock; varying vec4 vMat; varying vec3 vWN;')
      .replace('#include <color_fragment>', `#include <color_fragment>
      vec2 q = vWPos.xz;
      float dist = length(vWPos - cameraPosition);
      vec3 g1 = texture2D(tGrass, q * 0.11).rgb, g2 = texture2D(tGrass, q * 0.017 + 0.3).rgb;
      vec3 grass = mix(g1, g2, 0.45) * (0.85 + 0.3 * vn(q * 0.01));
      vec3 dirt = mix(texture2D(tDirt, q * 0.09).rgb, texture2D(tDirt, q * 0.02).rgb, 0.4);
      vec3 an = abs(vWN); an = an / (an.x + an.y + an.z);
      vec3 rock = texture2D(tRock, vWPos.zy * 0.045).rgb * an.x + texture2D(tRock, q * 0.045).rgb * an.y + texture2D(tRock, vWPos.xy * 0.045).rgb * an.z;
      rock = mix(rock, texture2D(tRock, vWPos.xy * 0.009 + vWPos.zy * 0.006).rgb, 0.35) * vec3(0.86, 0.88, 0.92);
      float steep = smoothstep(0.78, 0.55, vWN.y);
      vec3 w = vMat.xyz;
      w.z = max(w.z, steep);
      // break the borders up with noise
      float nb = vn(q * 0.08) * 0.5 + vn(q * 0.35) * 0.3;
      w.y = clamp(w.y + (nb - 0.4) * 0.6 * step(0.05, w.y), 0.0, 1.0);
      w.z = clamp(w.z + (nb - 0.45) * 0.5 * step(0.05, w.z), 0.0, 1.0);
      vec3 col = mix(grass, dirt, w.y);
      col = mix(col, rock, w.z);
      float lc = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(lc), col, 0.82);
      // snow: lies on everything that is not too steep, patchy at its lower edge
      float sn = vMat.w * smoothstep(0.42, 0.7, vWN.y);
      sn = clamp(sn + (nb - 0.42) * 0.9 * step(0.03, sn) * (1.0 - sn), 0.0, 1.0);
      col = mix(col, vec3(0.73, 0.76, 0.81) * (0.93 + 0.12 * vn(q * 0.04)), sn);
      totalEmissiveRadiance += vec3(0.13, 0.17, 0.25) * sn;      // snow in the shade is still bright (sky light)
      diffuseColor.rgb = col * diffuseColor.rgb * 1.3;`);
  };
  terrain.customProgramCacheKey = () => 'terrain5';

  // textured standard-ish materials for man-made things
  const lam = (map, opts = {}) => new THREE.MeshLambertMaterial({ map, ...opts });
  const asphalt = new THREE.MeshLambertMaterial({ map: tex.asphalt, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  asphalt.onBeforeCompile = sh => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      // vMapUv.x: 0..1 across the road, vMapUv.y: metres along it
      float u = vMapUv.x, v = vMapUv.y;
      float edge = step(0.045, u) * step(u, 0.075) + step(0.925, u) * step(u, 0.955);
      float centre = step(0.49, u) * step(u, 0.51) * step(0.55, fract(v / 9.0));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92), clamp(edge + centre, 0.0, 1.0));`)
      .replace('#include <uv_vertex>', '#include <uv_vertex>\n  vMapUv = uv;');
  };
  asphalt.customProgramCacheKey = () => 'asphalt';
  const concrete = lam(tex.concrete);
  const facade = new THREE.MeshLambertMaterial({ map: tex.facade, vertexColors: true });
  const roof = new THREE.MeshLambertMaterial({ map: tex.roof, vertexColors: true });
  const flat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const metal = new THREE.MeshLambertMaterial({ vertexColors: true });
  const rockMat = new THREE.MeshLambertMaterial();
  rockMat.onBeforeCompile = sh => {
    worldPos(sh);
    sh.uniforms.tRock = { value: tex.rock };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWN2;')
      .replace('#include <defaultnormal_vertex>', '#include <defaultnormal_vertex>\n  #ifdef USE_INSTANCING\n  vWN2 = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);\n  #else\n  vWN2 = normalize(mat3(modelMatrix) * objectNormal);\n  #endif');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D tRock; varying vec3 vWN2;')
      .replace('#include <color_fragment>', `#include <color_fragment>
      vec3 an = abs(vWN2); an /= (an.x + an.y + an.z);
      vec3 r = texture2D(tRock, vWPos.zy * 0.12).rgb * an.x + texture2D(tRock, vWPos.xz * 0.12).rgb * an.y + texture2D(tRock, vWPos.xy * 0.12).rgb * an.z;
      diffuseColor.rgb *= r * 1.5 * vec3(0.9, 0.92, 0.96);`);
  };
  rockMat.customProgramCacheKey = () => 'rockTri';
  return { terrain, asphalt, concrete, facade, roof, flat, metal, rock: rockMat };
}

// ------------------------------------------------------------------
function buildTerrain(W) {
  const { NX, NZ, X0, Z0, CS, HF, scene } = W;
  const nrm = (ix, iz) => {
    const dx = W.hAt(ix + 1, iz) - W.hAt(ix - 1, iz), dz = W.hAt(ix, iz + 1) - W.hAt(ix, iz - 1);
    const l = Math.hypot(dx, 2 * CS, dz);
    return [-dx / l, 2 * CS / l, -dz / l];
  };
  // per-vertex land use: tint + weights (grass, dirt, rock, snow)
  const tint = new THREE.Color();
  const PAVED = new THREE.Color(1.12, 1.1, 1.06), LAWN = new THREE.Color(0.86, 1.12, 0.7);
  const FIELD = { rape: new THREE.Color(1.45, 1.25, 0.35), crop: new THREE.Color(0.7, 0.95, 0.62), plowed: new THREE.Color(0.95, 0.8, 0.68), wheat: new THREE.Color(1.3, 1.12, 0.62) };
  const landUse = (x, z, h, ny, out) => {
    let dirt = 0, rock = 0;
    const fd = W.forestDens(x, z);
    dirt = Math.max(dirt, smooth(0.3, 0.6, fd) * 0.75);                       // forest floor
    const rd = W.roadDist(x, z);
    dirt = Math.max(dirt, (1 - smooth(8, 15, rd)) * smooth(5, 7, rd));        // shoulders
    const d = W.ravDist(x, z);
    if (z > W.RZ0) { rock = Math.max(rock, (1 - smooth(8, 16, d)) * 0.8); dirt = Math.max(dirt, (1 - smooth(12, 24, d)) * 0.5); }
    const cd = W.h0(x, z) - h;
    if (cd > 3) { dirt = Math.max(dirt, smooth(3, 12, cd) * 0.75); rock = Math.max(rock, smooth(15, 60, cd) * 0.45); }
    rock = Math.max(rock, (1 - smooth(60, 300, z)) * smooth(0.1, 0.5, fbm(x * 0.01, z * 0.01) + 0.2));   // summit
    for (const o of W.OUT) { const d = Math.hypot(x - o.x, z - o.z); if (d < o.r * o.el) rock = Math.max(rock, 0.95 * (1 - smooth(o.r * 0.7, o.r * o.el, d))); }
    dirt = Math.max(dirt, smooth(0.25, 0.5, fbm(x * 0.007 + 40, z * 0.007)) * 0.6 * (1 - smooth(ZSi(W) - 50, ZSi(W) + 50, z)));
    if (!W.CITY && z > W.coastZ(x) - 25) rock = Math.max(rock, smooth(W.coastZ(x) - 25, W.coastZ(x), z));
    const j = 0.92 + hash2(Math.floor(x / 7), Math.floor(z / 7)) * 0.16;
    tint.setRGB(j, j, j * (0.96 + 0.08 * fbm(x * 0.004, z * 0.004)));
    // the terrace: a patchwork of fields between the streets
    const cz0 = W.coastZ(x), fieldZone = W.CITY ? 0 : smooth(W.ZS + 40, W.ZS + 100, z) * (1 - smooth(cz0 - 70, cz0 - 40, z));
    if (W.CITY) {
      // the town: paved ground between the buildings, lawns in the parks and on the racecourse
      const green = W.greenAt ? W.greenAt(x, z) : 0;
      const paved = smooth(W.ZS - 20, W.ZS + 50, z) * (1 - green);
      if (paved > 0) { dirt *= 1 - paved; rock = Math.max(rock, paved * 0.92); tint.lerp(PAVED, paved * 0.85); }
      if (green > 0) { dirt *= 1 - green; rock *= 1 - green; tint.lerp(LAWN, green * 0.7); }
      if (W.trackAt(x, z)) dirt = 1;                     // under the tracks of the racecourse: no grass blades
    }
    if (fieldZone > 0.5 && rd > 16 && fd < 0.3 && !(Math.abs(x - W.TX) < 60 && Math.abs(z - W.TZ) < 45) && d > 22) {
      const fx = x * 0.94 + z * 0.34, fz = -x * 0.34 + z * 0.94;
      const kind = hash2(Math.floor(fx / 74) * 7 + 3, Math.floor(fz / 46) * 13 + 1);
      const ex = Math.abs(fx / 74 - Math.floor(fx / 74) - 0.5) * 74, ez = Math.abs(fz / 46 - Math.floor(fz / 46) - 0.5) * 46;
      const inner = smooth(0, 5, Math.min(37 - ex, 23 - ez));       // grass strip between the fields
      if (kind < 0.2) { tint.lerp(FIELD.rape, inner); dirt *= 1 - inner; }
      else if (kind < 0.38) { tint.lerp(FIELD.crop, inner); dirt *= 1 - inner; }
      else if (kind < 0.52) { tint.lerp(FIELD.plowed, inner); dirt = Math.max(dirt, inner * 0.95); }
      else if (kind < 0.66) { tint.lerp(FIELD.wheat, inner); dirt *= 1 - inner; }
    }
    out[0] = 1 - dirt; out[1] = dirt; out[2] = rock;
    out[3] = W.CITY ? 0 : smooth(1000, 1085, h + 55 * fbm(x * 0.006 + 70, z * 0.006));   // snow line
    return tint;
  };
  W.landUse = landUse;
  const TILE = 48, lu = [0, 0, 0, 0];
  for (let tz = 0; tz < NZ; tz += TILE) for (let tx = 0; tx < NX; tx += TILE) {
    const ex = Math.min(tx + TILE, NX), ez = Math.min(tz + TILE, NZ), w = ex - tx + 1, d = ez - tz + 1;
    const pos = new Float32Array(w * d * 3), nor = new Float32Array(w * d * 3), col = new Float32Array(w * d * 3), mat = new Float32Array(w * d * 4), idx = [];
    for (let j = 0; j < d; j++) for (let i = 0; i < w; i++) {
      const ix = tx + i, iz = tz + j, k = (j * w + i) * 3;
      const x = X0 + ix * CS, z = Z0 + iz * CS, h = W.hAt(ix, iz), n = nrm(ix, iz);
      pos[k] = x; pos[k + 1] = h; pos[k + 2] = z;
      nor[k] = n[0]; nor[k + 1] = n[1]; nor[k + 2] = n[2];
      const c = landUse(x, z, h, n[1], lu);
      col[k] = c.r; col[k + 1] = c.g; col[k + 2] = c.b;
      const k4 = (j * w + i) * 4;
      mat[k4] = lu[0]; mat[k4 + 1] = lu[1]; mat[k4 + 2] = lu[2]; mat[k4 + 3] = lu[3];
    }
    for (let j = 0; j < d - 1; j++) for (let i = 0; i < w - 1; i++) {
      const a = j * w + i, b = a + 1, c = a + w, e = c + 1;
      idx.push(a, c, b, b, c, e);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aMat', new THREE.BufferAttribute(mat, 4));
    g.setIndex(idx);
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, W.mats.terrain);
    m.receiveShadow = true;
    scene.add(m);
  }
}
const ZSi = W => W.ZS;

// ------------------------------------------------------------------
function waterMaterial(W, params) {
  const mat = new THREE.MeshStandardMaterial(params);
  mat.onBeforeCompile = sh => {
    W.worldPos(sh);
    sh.uniforms.uTime = W.waterTime;
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <color_fragment>', `#include <color_fragment>
      float wv = vn(vWPos.xz * 0.05 + uTime * 0.05) * 0.6 + vn(vWPos.xz * 0.2 - uTime * 0.12) * 0.4;
      diffuseColor.rgb *= 0.86 + 0.24 * wv;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      vec2 wq = vWPos.xz;
      vec3 wn = vec3(cos(wq.x * 0.19 + uTime * 1.5) * 0.5 + cos((wq.x + wq.y) * 0.53 + uTime * 2.3) * 0.3, 0.0,
                     cos(wq.y * 0.15 - uTime * 1.1) * 0.5 + cos((wq.x - wq.y) * 0.41 - uTime * 1.9) * 0.3);
      normal = normalize(normal + (viewMatrix * vec4(wn * 0.08, 0.0)).xyz);`);
  };
  mat.customProgramCacheKey = () => 'water' + (params.vertexColors ? 'v' : '');
  return mat;
}
function buildWater(W, riverY, RIV0, RSTEP, riverZ1) {
  const { scene } = W;
  // sea
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(40000, 40000).rotateX(-Math.PI / 2), waterMaterial(W, { color: W.CITY ? '#2a7896' : '#2d7fb0', roughness: 0.12, metalness: 0.1 }));
  sea.position.set(0, W.SEA_Y, 4000);
  sea.receiveShadow = true;
  scene.add(sea);
  // the tarn and its outlet fall
  {
    const lk = W.LAKE;
    const lake = new THREE.Mesh(new THREE.CircleGeometry(lk.r + 9, 48).rotateX(-Math.PI / 2), waterMaterial(W, { color: '#2b8d9a', roughness: 0.08, metalness: 0.15 }));
    lake.scale.set(1, 1, 1 / lk.el); lake.position.set(lk.x, lk.y, lk.z); lake.receiveShadow = true;
    scene.add(lake);
    const f = lk.fall, hgt = lk.y - f.y1, len = Math.hypot(f.z1 - f.z0, hgt);
    const sheet = new THREE.Mesh(new THREE.PlaneGeometry(6.5, len, 1, 6), new THREE.MeshLambertMaterial({ color: '#f2fbfd', transparent: true, opacity: 0.82, side: THREE.DoubleSide }));
    sheet.position.set(f.x, (lk.y + f.y1) / 2, (f.z0 + f.z1) / 2 + 1.5);
    sheet.rotation.x = -Math.atan2(f.z1 - f.z0, hgt);
    scene.add(sheet);
  }
  // surf line along the cliff foot
  if (!W.CITY) {
    const pos = [];
    for (let x = W.X0 - 200; x < W.X1 + 200; x += 12) {
      const z0 = W.coastZ(x) + 52, z1 = W.coastZ(x + 12) + 52;
      pos.push(x, W.SEA_Y + 0.2, z0 - 5, x + 12, W.SEA_Y + 0.2, z1 - 5, x, W.SEA_Y + 0.2, z0 + 9, x, W.SEA_Y + 0.2, z0 + 9, x + 12, W.SEA_Y + 0.2, z1 - 5, x + 12, W.SEA_Y + 0.2, z1 + 9);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
    scene.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: '#e8f4f6', transparent: true, opacity: 0.55, depthWrite: false })));
  }
  // creek: ribbon following the water level, white where it drops
  const pos = [], col = [];
  const cA = new THREE.Color('#5a9aa6'), cB = new THREE.Color('#3f7f8c'), foam = new THREE.Color('#f0fbfd');
  const HW = 4.5;
  let pL = null, pR = null;
  for (let i = 0; i < riverY.length; i++) {
    const z = RIV0 + i * RSTEP, rz = Math.min(z, W.RZ1 + 300), x = W.ravineX(rz);
    const dx = W.ravineX(Math.min(z + 2, W.RZ1 + 300)) - W.ravineX(Math.min(z - 2, W.RZ1 + 300)), len = Math.hypot(dx, 4), nx = 4 / len, nz = -dx / len;
    const y = riverY[i];
    const hw = z > W.RZ1 - 60 ? 3.2 : HW;
    const L = [x - nx * hw, y, z - nz * hw], Rr = [x + nx * hw, y, z + nz * hw];
    if (pL) {
      const drop = riverY[i - 1] - y;
      const c = cA.clone().lerp(cB, clamp(fbm(z * 0.02, 1.7) + 0.5, 0, 1)).lerp(foam, smooth(0.9, 2.6, drop) * 0.9 + 0.1 * smooth(0.4, 0.9, drop));
      for (const v of [pL, L, pR, pR, L, Rr]) { pos.push(...v); col.push(c.r, c.g, c.b); }
    }
    pL = L; pR = Rr;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, waterMaterial(W, { vertexColors: true, roughness: 0.1, metalness: 0.05, transparent: true, opacity: 0.93 }));
  m.receiveShadow = true;
  scene.add(m);
  // the creek falls off the sea cliff
  if (W.CITY) return;
  const f = W.falls[W.falls.length - 1];
  const top = riverY[riverY.length - 1];
  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(9, top - W.SEA_Y, 1, 8), new THREE.MeshLambertMaterial({ color: '#f2fbfd', transparent: true, opacity: 0.8, side: THREE.DoubleSide }));
  sheet.position.set(f.x, (top + W.SEA_Y) / 2, riverZ1 + 6);
  scene.add(sheet);
}

// ------------------------------------------------------------------
function buildStartAndTarget(W) {
  const { scene, START_Y } = W;
  const wood = new THREE.MeshLambertMaterial({ color: '#7a5634' });
  const plank = new THREE.Mesh(new THREE.BoxGeometry(3, 0.3, 5), wood); plank.position.set(0, START_Y - 0.1, -1.6); scene.add(plank);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 4, 6).translate(0, 2, 0), new THREE.MeshLambertMaterial({ color: '#cccccc' }));
  pole.position.set(2.2, START_Y, -2.5); scene.add(pole);
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1).translate(0.8, 0, 0), new THREE.MeshLambertMaterial({ color: '#ff5a1f', side: THREE.DoubleSide }));
  flag.position.set(2.2, START_Y + 3.4, -2.5); scene.add(flag);
  W.startFlag = flag;
  // landing: the football pitch in town (made flat by the road planner)
  const { TX, TZ, PITCH_ROT } = W;
  const y = W.groundH(TX, TZ) + 0.12;
  const c = document.createElement('canvas'); c.width = 256; c.height = 384;
  const g = c.getContext('2d');
  for (let k = 0; k < 12; k++) { g.fillStyle = k % 2 ? '#5f9a3a' : '#6aa542'; g.fillRect(0, k * 32, 256, 32); }
  g.strokeStyle = '#f4f4f0'; g.lineWidth = 4;
  g.strokeRect(10, 10, 236, 364); g.beginPath(); g.moveTo(10, 192); g.lineTo(246, 192); g.stroke();
  g.beginPath(); g.arc(128, 192, 36, 0, 7); g.stroke();
  g.strokeRect(68, 10, 120, 50); g.strokeRect(68, 324, 120, 50);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  const pitch = new THREE.Mesh(new THREE.PlaneGeometry(68, 102).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ map: t, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  pitch.position.set(TX, y, TZ); pitch.rotation.y = PITCH_ROT; pitch.receiveShadow = true;
  scene.add(pitch);
  // landing target in the centre circle + goals
  for (const [r0, r1, col] of [[0, 2.5, '#ffd23a'], [8, 10, '#e8382f']]) {
    const m = new THREE.Mesh(new THREE.RingGeometry(r0, r1, 32).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: col, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
    m.position.set(TX, y + 0.02, TZ); scene.add(m);
  }
  const white = new THREE.MeshLambertMaterial({ color: '#f4f4f4' });
  for (const s of [-1, 1]) {
    const goal = new THREE.Group();
    goal.add(new THREE.Mesh(new THREE.BoxGeometry(0.15, 2.4, 0.15).translate(-3.6, 1.2, 0), white), new THREE.Mesh(new THREE.BoxGeometry(0.15, 2.4, 0.15).translate(3.6, 1.2, 0), white), new THREE.Mesh(new THREE.BoxGeometry(7.4, 0.15, 0.15).translate(0, 2.4, 0), white));
    const lx = 0, lz = s * 50;
    goal.position.set(TX + lx * Math.cos(PITCH_ROT) + lz * Math.sin(PITCH_ROT), y, TZ - lx * Math.sin(PITCH_ROT) + lz * Math.cos(PITCH_ROT));
    goal.rotation.y = PITCH_ROT;
    scene.add(goal);
  }
}

function buildLighthouse(W) {
  const { x, z } = W.CAPE, y = W.groundH(x, z) - 0.5;
  const white = new THREE.MeshLambertMaterial({ color: '#f4f2ec' }), red = new THREE.MeshLambertMaterial({ color: '#d8382c' });
  const dark = new THREE.MeshLambertMaterial({ color: '#30343a' }), glass = new THREE.MeshLambertMaterial({ color: '#fff3b0', emissive: '#ffd860', emissiveIntensity: 0.9 });
  const g = new THREE.Group();
  const H = 26, r0 = 3.4, r1 = 2.3;
  const seg = (y0, y1, mat) => { const a = lerp(r0, r1, y0 / H), b = lerp(r0, r1, y1 / H); const m = new THREE.Mesh(new THREE.CylinderGeometry(b, a, y1 - y0, 14).translate(0, (y0 + y1) / 2, 0), mat); m.castShadow = true; g.add(m); };
  seg(0, 7, white); seg(7, 11, red); seg(11, 17, white); seg(17, 21, red); seg(21, H, white);
  const add = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.castShadow = true; g.add(m); };
  add(new THREE.CylinderGeometry(3.3, 3.3, 0.5, 14).translate(0, H + 0.25, 0), dark);                 // gallery
  add(new THREE.CylinderGeometry(1.7, 1.7, 3, 10).translate(0, H + 2, 0), glass);                     // lantern
  add(new THREE.ConeGeometry(2.3, 2.4, 10).translate(0, H + 4.7, 0), red);
  add(new THREE.BoxGeometry(9, 4.5, 6).translate(7.5, 2.25, 0), white);                               // keeper's house
  add(new THREE.BoxGeometry(9.6, 0.5, 6.6).translate(7.5, 4.75, 0), red);
  g.position.set(x, y, z);
  W.scene.add(g);
  W.addOb(x, z, 3.8, y + H + 6, 'Leuchtturm');
  W.addBox(x + 7.5, y + 2.5, z, 4.5, 2.7, 3, 0, 'Haus');
}

function buildIslands(W) {
  const R = rng(77), FOG = new THREE.Color('#b9d1e4');
  const P = [], C = [];
  const add = (x, z, r, h) => {
    const g = new THREE.ConeGeometry(r, h, 12, 4).toNonIndexed();
    const p = g.attributes.position;
    for (let k = 0; k < p.count; k++) { const yy = p.getY(k) + h / 2; const s = 1 + (R() - 0.5) * 0.25; p.setXYZ(k, p.getX(k) * s * (1 + yy / h * 0.3) + x, yy * (0.8 + R() * 0.3) + W.SEA_Y - 6, p.getZ(k) * s + z); }
    g.computeVertexNormals();
    for (let k = 0; k < p.count; k += 3) {
      const yc = (p.getY(k) + p.getY(k + 1) + p.getY(k + 2)) / 3 - W.SEA_Y;
      const c = new THREE.Color(yc < 8 ? '#cfc2a0' : yc < h * 0.8 ? '#4f6e34' : '#7d7a72').lerp(FOG, 0.18);
      for (let q = 0; q < 3; q++) { P.push(p.getX(k + q), p.getY(k + q), p.getZ(k + q)); C.push(c.r, c.g, c.b); }
    }
  };
  for (let i = 0; i < 6; i++) add(R.range(-5000, 5000), R.range(4500, 8000), R.range(400, 1100), R.range(60, 190));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  g.computeVertexNormals();
  W.scene.add(new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })));
}
