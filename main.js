import * as THREE from './vendor/three.module.min.js';
import { createPost } from './post.js';
import { createGrass } from './grass.js';
import { createFlier } from './flier.js';
import { spruceCards, leafCards, createFoliageMaterial } from './trees.js';

// ============================================================
//  Wingsuit Eden – jump, fly the valley, flare, pull, land.
// ============================================================

const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const wrapAngle = a => { a = (a + Math.PI) % (Math.PI * 2); if (a < 0) a += Math.PI * 2; return a - Math.PI; };
let seed = 12345;
const srand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const sr = (a, b) => a + srand() * (b - a);
const pick = arr => arr[Math.floor(srand() * arr.length)];
const params = new URLSearchParams(location.search);
const AUTO = params.has('auto');

const G = 9.81;

// ---------------- noise ----------------
function hash2(ix, iz) {
  let h = (Math.imul(ix | 0, 374761393) + Math.imul(iz | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function vnoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  let fx = x - ix, fz = z - iz;
  fx = fx * fx * (3 - 2 * fx); fz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return (a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz) * 2 - 1;
}
function fbm(x, z, oct = 4) {
  let s = 0, a = 0.5, f = 1, n = 0;
  for (let i = 0; i < oct; i++) { s += vnoise(x * f + i * 17.3, z * f - i * 9.1) * a; n += a; a *= 0.5; f *= 2.03; }
  return s / n;
}

// ---------------- world layout ----------------
// A wide mountainside that falls away at roughly the wingsuit's glide angle (about 1:3):
// exit cliff at the top, alpine meadows, forests, pastures with fences, telephone and power
// lines, a hamlet with a church, and a valley floor with lake, village and landing field.
const X0 = -1300, X1 = 1300, Z0 = -520, Z1 = 3260, CS = 10;
const NX = (X1 - X0) / CS, NZ = (Z1 - Z0) / CS;
const START_Y = 1150;

const meander = z => (180 * Math.sin(z / 900) + 60 * Math.sin(z / 370 + 1)) * smooth(0, 500, z);

// fall-line profile: vertical exit cliff, then ~1:3.2 with steeper and flatter sections, then the valley floor
// ---------------- wingsuit aerodynamics ----------------
// Lift/drag point mass. The finger sets the wanted flight-path angle; the suit makes the lift
// needed for it, up to its maximum. Best glide ~2.5:1, neutral ~2.35:1 at ~215 km/h.
// Asking for a flatter path than physics allows bleeds speed until the suit stalls.
const AERO = { a: 0.005, CD0: 0.14, k: 0.2857, CLmin: 0.1, CLmax: 1.6, VSTALL: 37, VRECOVER: 46, KP: 1.3, TURN: 2.2 };
const cdOf = cl => AERO.CD0 + AERO.k * cl * cl;
function aeroStep(s, pitch, bank, dt) {
  if (s.V > 45) s.armed = true;                       // exit done, the suit is flying
  // pull up = flatter path, push = dive; when slow the suit noses down on its own to regain speed
  const gt = -0.40 - 0.35 * (1 - smooth(40, 58, s.V)) + (pitch >= 0 ? pitch * 0.9 : pitch * 0.6);
  if (s.armed && s.V < AERO.VSTALL) s.stall = true;
  if (s.stall && s.V > AERO.VRECOVER) s.stall = false;
  const q = AERO.a * s.V * s.V, cb = Math.cos(bank);
  let clT = (G * Math.cos(s.gam) + s.V * AERO.KP * (gt - s.gam)) / Math.max(q * cb, 1e-3);
  clT = clamp(clT, AERO.CLmin, AERO.CLmax);
  if (s.stall) clT = 0.25;
  s.cl += (clT - s.cl) * Math.min(1, dt * 8);
  const L = q * s.cl, D = q * cdOf(s.cl) * (s.stall ? 1.8 : 1);
  s.V = Math.max(0, s.V + (-D - G * Math.sin(s.gam)) * dt);
  s.gam = clamp(s.gam + (L * cb - G * Math.cos(s.gam)) / Math.max(s.V, 5) * dt, -1.5, 1.2);
  return L * Math.sin(bank) * AERO.TURN / (Math.max(s.V, 8) * Math.max(Math.cos(s.gam), 0.25));   // turn rate
}

// The slope is shaped around the hands-off flight path: about 30 m below it,
// with a vertical exit wall, rolling variation, the cliff band at the gorge exit and the valley floor.
const PSTEP = 4, PROF = [];
{
  const s = { V: 9, gam: 0.2, cl: 0.5, armed: false, stall: false };
  let y = START_Y + 0.6, z = 0.4;
  const traj = [[0, START_Y + 0.6]];
  while (z < 2400) { const dt = 1 / 60; aeroStep(s, 0, 0, dt); z += s.V * Math.cos(s.gam) * dt; y += s.V * Math.sin(s.gam) * dt; traj.push([z, y]); }
  let ti = 0;
  const trajY = zq => { while (ti < traj.length - 2 && traj[ti + 1][0] < zq) ti++; const [z0, y0] = traj[ti], [z1, y1] = traj[ti + 1]; return lerp(y0, y1, clamp((zq - z0) / (z1 - z0), 0, 1)); };
  const aglT = zq => lerp(0.5, 46, smooth(0, 70, zq)) - 14 * smooth(300, 500, zq) + 14 * Math.sin(zq / 280) * smooth(120, 320, zq) + 5 * Math.sin(zq / 97 + 1) * smooth(120, 320, zq);
  const base = [];
  for (let zq = 0; zq <= 2400; zq += PSTEP) base.push(trajY(zq) - aglT(zq));
  let h = START_Y;
  for (let i = 0, zq = 0; zq <= Z1 + 2 * PSTEP; i++, zq += PSTEP) {
    PROF.push(h);
    const zz = zq + PSTEP / 2;
    let g = i + 1 < base.length ? (base[i] - base[i + 1]) / PSTEP : 0.4;
    g = g * (1 - smooth(1750, 2100, zz)) + 0.004;
    if (zz > 1268 && zz < 1292) g += 110 / 24;                      // the big cliff band where the gorge ends
    h -= g * PSTEP;
  }
}
function profileH(z) {
  if (z < -25) return START_Y + (z + 25) * 0.7;
  if (z <= 0) return START_Y;
  const i = clamp(z / PSTEP, 0, PROF.length - 2), i0 = Math.floor(i);
  return lerp(PROF[i0], PROF[i0 + 1], i - i0);
}
const PLAIN_Z = 2050;

const TZ = 2260, TX = meander(TZ) - 30;            // landing field
const VX = TX - 300, VZ = 2510;                    // village on the valley floor
const LZ = 2560, LX = meander(LZ) + 430, LR = 110; // lake
const HZ = 1450, HX = meander(HZ) - 140;           // hamlet with church on the slope
let WATER_Y = 0;
// a winding slot gorge with a stepped floor (waterfalls), cutting through the rock fin
const GZ0 = 380, GZ1 = 1275, GW = 30, GD = 55;
const gorgeX = z => meander(z) + 90 + 40 * Math.sin(z / 170);
const gorgeDist = (x, z) => z > GZ0 - 30 && z < GZ1 + 30 ? Math.abs(x - gorgeX(z)) : Infinity;
// a rock fin across the whole slope: through the gorge or the notch, or a hard pull-up
const RIDGE_Z = 1000, RIDGE_H = 160;
const ridgeZ = x => RIDGE_Z + 30 * Math.sin(x / 210);
const NOTCH_X = meander(RIDGE_Z) - 300;
const RIVER_Z0 = GZ0 + 60, RIVER_Z1 = LZ - 50;
const riverX = z => z < GZ1 ? gorgeX(z) : lerp(gorgeX(z), LX, smooth(GZ1, LZ - 40, z));
// cliff steps: sudden drop, then a flatter run-out
const CLIFFS = [
  { z: 1660, x: riverX(1660), w: 280, drop: 38 },
  { z: 560, x: meander(560) - 460, w: 230, drop: 32 },
  { z: 2000, x: meander(2000) - 420, w: 210, drop: 30 },
  { z: 1820, x: meander(1820) + 480, w: 230, drop: 34 },
];
// where the test autopilot flies: through the gorge
const ROW_GAPS = [];   // the gap near the natural line in each barrier row (filled below)
const autoPathX = z => {
  let x = lerp(lerp(meander(z), gorgeX(z), smooth(GZ0 - 260, GZ0 - 40, z)), meander(z), smooth(GZ1 - 20, GZ1 + 220, z));
  for (const g of ROW_GAPS) x = lerp(x, g.x, 1 - smooth(70, 300, Math.abs(z - g.z)));
  return x;
};
const FARMS = [[TX + 260, TZ - 100], [TX - 520, TZ], [TX + 120, TZ + 380], [TX - 380, TZ + 340], [TX + 560, TZ + 300]];
const SLOPE_FARMS = [[HX + 260, HZ + 300], [HX - 330, HZ + 200], [meander(1750) + 150, 1750], [meander(700) - 380, 700]];
const CASTLE = { x: meander(880) - 650, z: 880 };
const ARCH = { x: meander(450) - 170, z: 450 };
const BRIDGE_Z = 1480;

// serpentine road from the village up to the hamlet
const SERP = [[VX, VZ]];
{
  let side = 1;
  for (let z = VZ - 170; z > HZ + 80; z -= 170) { SERP.push([meander(z) - 140 + side * 240, z]); side = -side; }
  SERP.push([HX, HZ]);
}
const BX = riverX(BRIDGE_Z);
const ROADS = [
  SERP,
  [[VX, VZ], FARMS[0]],
  [[VX, VZ], FARMS[1]],
  [[VX, VZ], FARMS[2]],
  [[VX, VZ], FARMS[3]],
  [FARMS[0], FARMS[4]],
  [[HX, HZ], [HX + 260, HZ + 300], [BX - 75, BRIDGE_Z], [BX + 75, BRIDGE_Z], [BX + 230, BRIDGE_Z + 90]],
  [[HX, HZ], [HX - 330, HZ + 200]],
];

const BLOCKS = [];   // filled once roads etc. exist (see below)
function distSeg(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const t = clamp(((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz), 0, 1);
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
}
// two asphalt roads with traffic across the lower slope / along the coast plain
const HWY_DEF = [
  { z: x => 1990 + 45 * Math.sin(x / 330) + 0.02 * x, cx: z => meander(z), half: 900 },
  { z: x => 2420 + 30 * Math.sin(x / 260 + 1), cx: z => meander(z), half: 1000 },
];
const HWY = HWY_DEF.map(h => {
  const c = h.cx(h.z(0)), pts = [];
  for (let x = c - h.half; x <= c + h.half; x += 20) pts.push([x, h.z(x)]);
  return pts;
});
const hwyDist = (x, z) => {
  let d = Infinity;
  HWY_DEF.forEach((h, i) => { const p = HWY[i]; if (x >= p[0][0] - 10 && x <= p[p.length - 1][0] + 10) d = Math.min(d, Math.abs(z - h.z(x)) * 0.97); });
  return d;
};
function roadDist(x, z) {
  let d = hwyDist(x, z);
  for (const r of ROADS) for (let i = 0; i < r.length - 1; i++) d = Math.min(d, distSeg(x, z, r[i][0], r[i][1], r[i + 1][0], r[i + 1][1]));
  return d;
}
function inPlain(x, z) { return z > PLAIN_Z && Math.abs(x - meander(z)) < 1100; }
function fieldId(x, z) {
  const a = 0.35, u = x * Math.cos(a) + z * Math.sin(a), v = -x * Math.sin(a) + z * Math.cos(a);
  const fu = Math.floor(u / 75), fv = Math.floor(v / 120);
  const r = hash2(fu + 1000, fv - 300);
  return r < 0.38 ? -1 : Math.floor(r * 1000);
}
const forestDens = (x, z) => fbm(x * 0.0042 + 300, z * 0.0042);
const riverDist = (x, z) => z > RIVER_Z0 - 20 && z < RIVER_Z1 + 20 ? Math.abs(x - riverX(z)) : Infinity;
const nearSpecial = (x, z) =>
  Math.hypot(x - TX, z - TZ) < 75 || Math.hypot(x - VX, z - VZ) < 150 || Math.hypot(x - LX, z - LZ) < LR + 25 ||
  Math.hypot(x - HX, z - HZ) < 110 || FARMS.some(([fx, fz]) => Math.hypot(x - fx, z - fz) < 40) ||
  SLOPE_FARMS.some(([fx, fz]) => Math.hypot(x - fx, z - fz) < 35);

// rock barriers: rows of big blocks across the slope with only a few gaps
{
  for (const z0 of [560, 840, 1160, 1660, 1900]) {
    // gaps: one somewhere near the natural line (but not on it), one further out, plus wherever a road crosses
    const side = srand() < 0.5 ? -1 : 1;
    const gaps = [meander(z0) + side * sr(90, 220), meander(z0) - side * sr(380, 750)];
    if (z0 > GZ1) ROW_GAPS.push({ z: z0, x: gaps[0] });
    for (const r of ROADS) for (let i = 0; i < r.length - 1; i++) {
      const [ax, az] = r[i], [bx, bz] = r[i + 1];
      if ((az - z0) * (bz - z0) <= 0 && az !== bz) gaps.push(lerp(ax, bx, (z0 - az) / (bz - az)));
    }
    for (let x = meander(z0) - 950; x < meander(z0) + 950; x += sr(50, 75)) {
      const r = sr(26, 46);
      if (gaps.some(gx => Math.abs(x - gx) < 40 + r)) continue;
      const z = z0 + sr(-20, 20);
      if (gorgeDist(x, z) < GW + r + 15 || roadDist(x, z) < r + 12 || nearSpecial(x, z) || riverDist(x, z) < r + 30 || Math.hypot(x, z) < 200) continue;
      if (Math.hypot(x - ARCH.x, z - ARCH.z) < 120 || Math.hypot(x - CASTLE.x, z - CASTLE.z) < 120) continue;
      BLOCKS.push({ x, z, r, h: sr(48, 88) });
    }
  }
}
function rawHeight(x, z, lake = true) {
  const m = meander(z), dx = x - m;
  const calm = smooth(30, 170, Math.hypot(x, z));
  const plain = smooth(PLAIN_Z - 250, PLAIN_Z + 150, z);
  // the exit cliff edge curves away from the start point
  const zp = z + fbm(x * 0.004, 3.3) * 80 * smooth(80, 420, Math.abs(x));
  let h = profileH(zp);
  // broad bowl: the fall line is lowest, the sides rise gently and climb into ridges at the edges
  h += (dx / 1000) ** 2 * 150 + Math.max(0, Math.abs(dx) - 950) * 0.55 * (1 - plain * 0.5);
  // long ribs and gullies running down the fall line
  h += (fbm(x * 0.0045, z * 0.0014) * 32 + fbm(x * 0.011 + 5, z * 0.004) * 10) * calm * (1 - 0.85 * plain);
  // the castle ridge on the left
  h += 95 * Math.exp(-(((dx + 650) / 170) ** 2)) * smooth(250, 650, z) * (1 - smooth(1500, 2000, z));
  // rollovers across the slope
  h += Math.sin(z / 190 + fbm(x * 0.003, z * 0.003) * 3) * 6 * calm * (1 - plain);
  // small detail
  h += fbm(x * 0.03 + 31, z * 0.03 - 7, 2) * 3.5 * calm;
  // cliff steps
  for (const c of CLIFFS) {
    const m2 = 1 - smooth(c.w * 0.7, c.w, Math.abs(x - c.x));
    if (m2 > 0) h += m2 * c.drop * (smooth(c.z + 5, c.z + 330, z) - smooth(c.z - 5, c.z + 5, z));
  }
  // rock barrier blocks: steep sides, flat grassy tops
  for (const b of BLOCKS) {
    const dzb = z - b.z;
    if (dzb > b.r + 20 || dzb < -b.r - 20) continue;
    const d = Math.hypot(x - b.x, dzb);
    if (d < b.r + 16) h += b.h * (1 - smooth(b.r - 10, b.r + 4, d + fbm(x * 0.04, z * 0.04) * 8));
  }
  // rock fin across the slope, with a notch
  const fz = (z - ridgeZ(x)) / 24;
  if (Math.abs(fz) < 4) h += RIDGE_H * Math.exp(-fz * fz) * smooth(26, 58, Math.abs(x - NOTCH_X)) * (0.85 + 0.15 * fbm(x * 0.02, z * 0.02)) * smooth(-1300, -1150, x) * (1 - smooth(1150, 1300, x));
  // the gorge: steep walls, floor coming down in steps
  const gd = gorgeDist(x, z);
  if (gd < GW + 8) {
    const D = GD * smooth(GZ0, GZ0 + 90, z) * (1 - smooth(GZ1 + 2, GZ1 + 22, z));   // the gorge runs out at the cliff band
    const q = (profileH(z) - D) / 24, fl = (Math.floor(q) + smooth(0.8, 1, q - Math.floor(q))) * 24;
    const inside = 1 - smooth(GW - 6, GW + 6, gd);
    h = lerp(h, Math.min(h, fl + (gd / GW) ** 4 * 6), inside);
  }
  // shallow stream bed below the gorge
  const dr = riverDist(x, z);
  if (dr < 40 && z > GZ1 - 30) h -= 14 * (1 - smooth(8, 34, dr)) * smooth(GZ1 - 30, GZ1 + 60, z);
  h -= 45 * smooth(2900, 3150, z);   // the coast
  if (!lake) return h;
  const lr = Math.hypot(x - LX, z - LZ);
  h -= 16 * (1 - smooth(LR * 0.55, LR + 35, lr));
  return h;
}

WATER_Y = rawHeight(LX, LZ, false) - 7;
// ---------------- heightfield ----------------
const HF = new Float32Array((NX + 1) * (NZ + 1));
for (let iz = 0; iz <= NZ; iz++) for (let ix = 0; ix <= NX; ix++) HF[iz * (NX + 1) + ix] = rawHeight(X0 + ix * CS, Z0 + iz * CS);
const hAt = (ix, iz) => HF[clamp(iz, 0, NZ) * (NX + 1) + clamp(ix, 0, NX)];
function groundH(x, z) {
  const gx = clamp((x - X0) / CS, 0, NX - 1e-4), gz = clamp((z - Z0) / CS, 0, NZ - 1e-4);
  const ix = Math.floor(gx), iz = Math.floor(gz), u = gx - ix, v = gz - iz;
  const h00 = hAt(ix, iz), h10 = hAt(ix + 1, iz), h01 = hAt(ix, iz + 1), h11 = hAt(ix + 1, iz + 1);
  return u + v <= 1 ? h00 + (h10 - h00) * u + (h01 - h00) * v : h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - v);
}
function slopeAt(x, z) {
  const e = 4;
  return Math.hypot(groundH(x + e, z) - groundH(x - e, z), groundH(x, z + e) - groundH(x, z - e)) / (2 * e);
}
// stream water level: follows the bed, never flows uphill -> waterfalls at steep steps
const RSTEP = 4;
const riverY = [];
const falls = [];
{
  let prev = Infinity;
  for (let z = RIVER_Z0; z <= RIVER_Z1; z += RSTEP) {
    const x = riverX(z);
    let y = Math.min(groundH(x, z), groundH(x - 6, z), groundH(x + 6, z)) + 3.2;
    y = Math.max(Math.min(y, prev), WATER_Y);
    if (prev - y > 4 && prev !== Infinity && !falls.some(f => z - f.z < 30)) falls.push({ x, y, z });
    riverY.push(y); prev = y;
  }
}
const riverYAt = z => {
  const i = clamp((z - RIVER_Z0) / RSTEP, 0, riverY.length - 1), i0 = Math.floor(i), i1 = Math.min(i0 + 1, riverY.length - 1);
  return lerp(riverY[i0], riverY[i1], i - i0);
};
const inLake = (x, z) => Math.hypot(x - LX, z - LZ) < LR + 60;
const inRiver = (x, z) => z > RIVER_Z0 && z < RIVER_Z1 && Math.abs(x - riverX(z)) < 15;
const SEA_Y = rawHeight(meander(2860), 2860, false) - 12;
const inSea = (x, z) => z > 2800 && groundH(x, z) < SEA_Y;
const waterAt = (x, z) => inLake(x, z) ? WATER_Y : inRiver(x, z) ? riverYAt(z) : z > 2800 ? SEA_Y : -Infinity;
const groundOrWater = (x, z) => Math.max(groundH(x, z), waterAt(x, z));
const isWater = (x, z) => groundH(x, z) < waterAt(x, z);

// fenced pastures on the open slopes
const pastures = [];
for (let i = 0; i < 6000 && pastures.length < 36; i++) {
  const z = sr(250, PLAIN_Z + 600), x = meander(z) + sr(-950, 950);
  if (Math.hypot(x, z) < 250 || slopeAt(x, z) > 0.55 || forestDens(x, z) > 0.04 || gorgeDist(x, z) < 70 || Math.abs(z - ridgeZ(x)) < 90) continue;
  if (Math.hypot(x - TX, z - TZ) < 140 || Math.hypot(x - VX, z - VZ) < 170 || Math.hypot(x - LX, z - LZ) < LR + 60 || riverDist(x, z) < 45 || roadDist(x, z) < 22) continue;
  const w = sr(55, 135), d = sr(55, 135), rot = sr(0, Math.PI), r = Math.hypot(w, d) / 2;
  if (pastures.some(p => Math.hypot(p.x - x, p.z - z) < p.r + r + 12)) continue;
  pastures.push({ x, z, w, d, rot, r, c: Math.cos(rot), s: Math.sin(rot) });
}
function inPasture(x, z, pad = 0) {
  for (const p of pastures) {
    const dx = x - p.x, dz = z - p.z;
    if (Math.abs(dx) > p.r + pad || Math.abs(dz) > p.r + pad) continue;
    const lx = dx * p.c - dz * p.s, lz = dx * p.s + dz * p.c;
    if (Math.abs(lx) < p.w / 2 + pad && Math.abs(lz) < p.d / 2 + pad) return true;
  }
  return false;
}

// ---------------- renderer ----------------
const canvas = $('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
const post = createPost(renderer);
const SCENE_DPR = Math.min(window.devicePixelRatio || 1, 1.6);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;

const scene = new THREE.Scene();
const FOG = new THREE.Color('#bcd6ea');
scene.fog = new THREE.FogExp2(FOG, 0.00028);
scene.background = FOG;
const camera = new THREE.PerspectiveCamera(70, 1, 0.3, 14000);
scene.add(camera);
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  post.setSize(w, h, SCENE_DPR);
  camera.aspect = w / h;
  camera.userData.base = w < h ? 76 : 62;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

scene.add(new THREE.HemisphereLight('#a9cdf5', '#5d6b3c', 1.15));
const sun = new THREE.DirectionalLight('#ffe6c2', 3.4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -75, right: 75, top: 75, bottom: -75, near: 1, far: 1100 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.25;
scene.add(sun, sun.target);
const SUN_OFF = new THREE.Vector3(-260, 330, -200);

// sky: gradient, sun disc + glow and soft procedural clouds
{
  const sky = new THREE.Mesh(new THREE.SphereGeometry(9000, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      uTop: { value: new THREE.Color('#2f6fc9') }, uHor: { value: new THREE.Color('#bcd6ea') }, uSun: { value: SUN_OFF.clone().normalize() },
      uSunCol: { value: new THREE.Color('#fff2d8') }, uTime: { value: 0 },
    },
    vertexShader: `varying vec3 vDir; void main() { vDir = normalize(position); vec4 p = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p; gl_Position.z = gl_Position.w; }`,
    fragmentShader: `
      uniform vec3 uTop, uHor, uSun, uSunCol; uniform float uTime; varying vec3 vDir;
      float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y); }
      float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += vn(p) * a; p = p * 2.03 + 7.1; a *= 0.5; } return s; }
      void main() {
        vec3 d = normalize(vDir);
        float t = clamp(d.y, 0.0, 1.0);
        vec3 col = mix(uHor, uTop, pow(t, 0.45));
        float sd = max(dot(d, uSun), 0.0);
        col += uSunCol * (pow(sd, 8.0) * 0.35 + pow(sd, 64.0) * 0.6);
        col += uSunCol * smoothstep(0.9993, 0.9997, sd) * 18.0;
        if (d.y > 0.0) {
          vec2 cp = d.xz / (d.y + 0.08) * 1.6 + vec2(uTime * 0.004, uTime * 0.002);
          float c = fbm(cp);
          float cov = smoothstep(0.48, 0.78, c) * smoothstep(0.0, 0.12, d.y);
          float shade = 0.82 + 0.3 * fbm(cp * 2.0 + 3.0) + pow(sd, 6.0) * 0.4;
          col = mix(col, vec3(1.0, 0.99, 0.97) * shade * 1.15, cov * 0.9);
        }
        col = mix(col, uHor * 0.92, smoothstep(0.08, -0.05, d.y));
        gl_FragColor = vec4(col, 1.0);
      }`,
  }));
  sky.renderOrder = -1;
  sky.frustumCulled = false;
  scene.add(sky);
  camera.userData.sky = sky;
}

// ---------------- materials ----------------
// world-space value noise baked into the fragment shader: breaks up flat colours without textures
const NOISE_GLSL = `
varying vec3 vWPos;
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y); }
`;
function addWorldPos(sh) {
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
    .replace('#include <project_vertex>', `#include <project_vertex>
#ifdef USE_INSTANCING
  vWPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
#else
  vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
#endif`);
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + NOISE_GLSL);
}
function detailMat(mat, amount = 0.16, scale = 1) {
  mat.onBeforeCompile = sh => {
    addWorldPos(sh);
    sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
  float dn = vn(vWPos.xz * ${(0.11 * scale).toFixed(4)}) * 0.55 + vn(vWPos.xz * ${(0.6 * scale).toFixed(4)} + vWPos.y * 0.3) * 0.3 + vn(vWPos.xz * ${(2.4 * scale).toFixed(4)}) * 0.15;
  diffuseColor.rgb *= mix(${(1 - amount).toFixed(3)}, ${(1 + amount * 0.7).toFixed(3)}, dn);`);
  };
  mat.customProgramCacheKey = () => 'detail' + amount + '_' + scale;
  return mat;
}
const waterTime = { value: 0 };
function waterMat(params) {
  const mat = new THREE.MeshStandardMaterial(params);
  mat.onBeforeCompile = sh => {
    addWorldPos(sh);
    sh.uniforms.uTime = waterTime;
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <color_fragment>', `#include <color_fragment>
  float wv = vn(vWPos.xz * 0.05 + uTime * 0.05) * 0.6 + vn(vWPos.xz * 0.2 - uTime * 0.12) * 0.4;
  diffuseColor.rgb *= 0.88 + 0.22 * wv;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  vec2 wq = vWPos.xz;
  vec3 wn = vec3(cos(wq.x * 0.19 + uTime * 1.5) * 0.5 + cos((wq.x + wq.y) * 0.53 + uTime * 2.3) * 0.3,
                 0.0,
                 cos(wq.y * 0.15 - uTime * 1.1) * 0.5 + cos((wq.x - wq.y) * 0.41 - uTime * 1.9) * 0.3);
  normal = normalize(normal + (viewMatrix * vec4(wn * 0.09, 0.0)).xyz);`);
  };
  mat.customProgramCacheKey = () => 'water';
  return mat;
}
const terrainMat = new THREE.MeshLambertMaterial({ vertexColors: true });
terrainMat.onBeforeCompile = sh => {
  addWorldPos(sh);
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWN;')
    .replace('#include <defaultnormal_vertex>', '#include <defaultnormal_vertex>\n  vWN = normalize(mat3(modelMatrix) * objectNormal);');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWN;')
    .replace('#include <color_fragment>', `#include <color_fragment>
  vec2 q = vWPos.xz;
  float big = vn(q * 0.012), mid = vn(q * 0.07 + 3.1), fine = vn(q * 0.55), grain = vn(q * 2.7 + vWPos.y);
  // grass: dry and lush patches, clumps, fine speckle that reads as grass when blurred
  vec3 g = diffuseColor.rgb;
  g *= mix(vec3(1.12, 1.04, 0.78), vec3(0.82, 0.95, 0.8), smoothstep(0.3, 0.7, big));
  g *= 0.78 + 0.3 * mid;
  g *= 0.86 + 0.24 * fine * grain;
  float lg = dot(g, vec3(0.299, 0.587, 0.114));
  g = mix(vec3(lg), g, 0.68) * vec3(0.93, 0.96, 0.8);
  // rock on steep ground: strata and cracks
  float steep = smoothstep(0.82, 0.6, vWN.y);
  float strata = vn(vec2(vWPos.y * 0.55 + vn(q * 0.03) * 3.0, (q.x + q.y) * 0.02));
  vec3 rock = vec3(0.42, 0.40, 0.37) * (0.7 + 0.45 * strata) * (0.85 + 0.25 * fine);
  rock = mix(rock, vec3(0.3, 0.36, 0.2), smoothstep(0.55, 0.8, vWN.y) * 0.6);
  diffuseColor.rgb = mix(g, rock, steep * 0.85);`);
};
terrainMat.customProgramCacheKey = () => 'terrain2';

// ---------------- terrain mesh ----------------
const C = hex => new THREE.Color(hex);
const PAL = {
  snow: C('#f6f9fc'), snow2: C('#e2eaf3'), rockA: C('#aca59b'), rockB: C('#968f86'), rockC: C('#bdb6ab'), rockD: C('#8a847c'),
  alpine: C('#b5cc58'), alpine2: C('#a6c24e'), grass: C('#9dcc2c'), grass2: C('#88bf27'), grass3: C('#b2d639'),
  forest: C('#5e9a28'), forest2: C('#6aa82a'), pasture: C('#b4d94a'), meadow: C('#a8cf47'), meadow2: C('#b6d758'),
  sand: C('#e2d4a2'), pebble: C('#cdbf9a'), target: C('#bfe070'),
};
const FIELD_COLS = ['#e8cb5c', '#dbb94d', '#b38957', '#9ccf4a', '#82c03b', '#cadc5e', '#efd776'].map(C);

function terrainColor(cx, cz, h, ny, out) {
  const j = 0.95 + hash2(Math.floor(cx * 3.1), Math.floor(cz * 2.7)) * 0.1;
  let c;
  const snowLine = 1060 + fbm(cx * 0.01, cz * 0.01) * 60;
  const nearStart = Math.hypot(cx, cz) < 170;
  const dr = riverDist(cx, cz);
  if (h > snowLine && ny > 0.5 && !nearStart) c = ny > 0.8 ? PAL.snow : PAL.snow2;
  else if (ny < 0.6) {
    const band = Math.floor(h / 5.5 + fbm(cx * 0.02, cz * 0.02) * 1.5);
    c = [PAL.rockA, PAL.rockB, PAL.rockC, PAL.rockA, PAL.rockD][((band % 5) + 5) % 5];
  }
  else if (ny < 0.78) c = h > 850 ? PAL.rockC : PAL.forest2;
  else if (dr < 17 && h < riverYAt(cz) + 1.2) c = PAL.pebble;
  else if (h < WATER_Y + 2.2 && inLake(cx, cz)) c = PAL.sand;
  else if (inPasture(cx, cz)) c = PAL.pasture;
  else if (inPlain(cx, cz)) {
    if (Math.hypot(cx - TX, cz - TZ) < 70) c = PAL.target;
    else if (nearSpecial(cx, cz)) c = PAL.meadow2;
    else { const f = fieldId(cx, cz); c = f < 0 ? PAL.meadow : FIELD_COLS[f % FIELD_COLS.length]; }
  }
  else if (h > 960 || nearStart) c = nearStart && ny < 0.9 && hash2(Math.floor(cx / 9), Math.floor(cz / 9)) > 0.6 ? PAL.rockC : (hash2(Math.floor(cx / 40), Math.floor(cz / 40)) > 0.5 ? PAL.alpine : PAL.alpine2);
  else if (forestDens(cx, cz) > 0.06 + smooth(800, 1000, h) * 0.3) c = hash2(Math.floor(cx / 30), Math.floor(cz / 30)) > 0.5 ? PAL.forest : PAL.forest2;
  else {
    const r = hash2(Math.floor(cx / 45), Math.floor(cz / 45));
    c = r > 0.66 ? PAL.grass : r > 0.33 ? PAL.grass2 : PAL.grass3;
  }
  out.copy(c).multiplyScalar(j);
}

{
  // smooth tiles: shared vertices, normals from the heightfield, colour per vertex
  const c = new THREE.Color();
  const nrm = (ix, iz) => {
    const dx = hAt(ix + 1, iz) - hAt(ix - 1, iz), dz = hAt(ix, iz + 1) - hAt(ix, iz - 1);
    const l = Math.hypot(dx, 2 * CS, dz);
    return [-dx / l, 2 * CS / l, -dz / l];
  };
  const TILE = 24;
  for (let tz = 0; tz < NZ; tz += TILE) for (let tx = 0; tx < NX; tx += TILE) {
    const ex = Math.min(tx + TILE, NX), ez = Math.min(tz + TILE, NZ), w = ex - tx + 1, d = ez - tz + 1;
    const pos = new Float32Array(w * d * 3), nor = new Float32Array(w * d * 3), col = new Float32Array(w * d * 3), idx = [];
    for (let j = 0; j < d; j++) for (let i = 0; i < w; i++) {
      const ix = tx + i, iz = tz + j, k = (j * w + i) * 3;
      const x = X0 + ix * CS, z = Z0 + iz * CS, h = hAt(ix, iz), n = nrm(ix, iz);
      pos[k] = x; pos[k + 1] = h; pos[k + 2] = z;
      nor[k] = n[0]; nor[k + 1] = n[1]; nor[k + 2] = n[2];
      terrainColor(x, z, h, n[1], c);
      col[k] = c.r; col[k + 1] = c.g; col[k + 2] = c.b;
    }
    for (let j = 0; j < d - 1; j++) for (let i = 0; i < w - 1; i++) {
      const a = j * w + i, b = a + 1, cc = a + w, dd = cc + 1;
      idx.push(a, cc, b, b, cc, dd);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeBoundingSphere();
    const tile = new THREE.Mesh(g, terrainMat);
    tile.receiveShadow = true;
    scene.add(tile);
  }
}

// ground that continues to the horizon beyond the playable map
{
  let lo = Infinity;
  for (let ix = 0; ix <= NX; ix++) lo = Math.min(lo, hAt(ix, NZ));
  const g = new THREE.PlaneGeometry(40000, 40000); g.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(g, waterMat({ color: '#2b93c7', roughness: 0.1, metalness: 0.15 }));
  m.position.set(0, SEA_Y, 2000);
  m.receiveShadow = true;
  scene.add(m);
  // islands out in the sea
  const isl = [];
  for (let i = 0; i < 9; i++) {
    const x = sr(-4500, 4500), z = sr(4200, 9000), r = sr(250, 900), h = sr(80, 420);
    const g2 = new THREE.ConeGeometry(r, h, 9, 3).toNonIndexed();
    const p = g2.attributes.position, col = [];
    for (let k = 0; k < p.count; k++) { p.setXYZ(k, p.getX(k) * sr(0.85, 1.15) + x, p.getY(k) + h / 2 + SEA_Y - 5, p.getZ(k) * sr(0.85, 1.15) + z); }
    for (let k = 0; k < p.count; k += 3) {
      const yc = (p.getY(k) + p.getY(k + 1) + p.getY(k + 2)) / 3 - SEA_Y;
      const c = new THREE.Color(yc < 12 ? '#e2d4a2' : yc < h * 0.7 ? '#6f9a3c' : '#a4a097').lerp(FOG, 0.25);
      for (let q = 0; q < 3; q++) col.push(c.r, c.g, c.b);
    }
    g2.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g2.computeVertexNormals();
    isl.push(g2);
  }
  for (const g2 of isl) scene.add(new THREE.Mesh(g2, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })));
}

// lake
{
  const g = new THREE.CircleGeometry(LR + 60, 28);
  g.rotateX(-Math.PI / 2);
  const w = new THREE.Mesh(g, waterMat({ color: '#27b4cf', roughness: 0.1, metalness: 0.1, transparent: true, opacity: 0.93 }));
  w.position.set(LX, WATER_Y, LZ);
  w.receiveShadow = true;
  scene.add(w);
}

// stream with waterfalls
{
  const pos = [], col = [];
  const cA = C('#33c4d6'), cB = C('#22a6c8'), foam = C('#f2fdff'), foam2 = C('#c9f1f7');
  const W2 = 13;
  let pL = null, pR = null;
  for (let i = 0; i < riverY.length; i++) {
    const z = RIVER_Z0 + i * RSTEP, x = riverX(z);
    const dx = riverX(z + 2) - riverX(z - 2), len = Math.hypot(dx, 4), nx = 4 / len, nz = -dx / len;
    const y = riverY[i];
    const L = [x - nx * W2, y, z - nz * W2], R = [x + nx * W2, y, z + nz * W2];
    if (pL) {
      const drop = riverY[i - 1] - y;
      const c = drop > 0.7 ? (i % 2 ? foam : foam2) : (fbm(z * 0.03, 3) > 0 ? cA : cB);
      for (const v of [pL, L, pR, pR, L, R]) { pos.push(...v); col.push(c.r, c.g, c.b); }
    }
    pL = L; pR = R;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, waterMat({ vertexColors: true, roughness: 0.12, metalness: 0.05, transparent: true, opacity: 0.94 }));
  m.receiveShadow = true;
  scene.add(m);
}

// asphalt highways with lane markings
function ribbon(pts, hw, lift, color, dash = 0) {
  const pos = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const len = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(len / 5));
    const ux = (bx - ax) / len, uz = (bz - az) / len;
    for (let k = 0; k < n; k++) {
      const t0 = k / n, t1 = (k + 1) / n;
      if (dash && Math.floor((i * n + k) / 1) % 3 !== 0) continue;
      const x0 = ax + (bx - ax) * t0, z0 = az + (bz - az) * t0, x1 = ax + (bx - ax) * t1, z1 = az + (bz - az) * t1;
      const q = (x, z, off) => { const xx = x - uz * off, zz = z + ux * off; return [xx, Math.max(groundH(xx, zz), waterAt(xx, zz) + 0.3) + lift, zz]; };
      const A = q(x0, z0, -hw[0]), B = q(x0, z0, hw[1]), Cc = q(x1, z1, hw[1]), D = q(x1, z1, -hw[0]);
      pos.push(...A, ...D, ...B, ...B, ...D, ...Cc);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
  m.receiveShadow = true;
  scene.add(m);
}
for (const p of HWY) {
  ribbon(p, [6.5, 6.5], 0.4, '#c9c3b0');            // shoulder
  ribbon(p, [5.2, 5.2], 0.75, '#55585f');           // asphalt
  ribbon(p, [0.12, 0.12], 0.9, '#f2f2f2', 1);       // dashed centre line
  ribbon(p, [-4.85, 5.0], 0.9, '#f2f2f2');          // edge lines
  ribbon(p, [5.0, -4.85], 0.9, '#f2f2f2');
}
// guard rails on the downhill side of the upper road
{
  const p = HWY[0], posts = [], rails = [];
  for (let i = 0; i < p.length - 1; i++) {
    const [ax, az] = p[i], [bx, bz] = p[i + 1];
    const len = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / len, uz = (bz - az) / len;
    const o = (x, z) => { const xx = x + uz * 7.2, zz = z - ux * 7.2; return new THREE.Vector3(xx, groundH(xx, zz) + 0.4, zz); };
    const a = o(ax, az), b = o(bx, bz);
    posts.push(a); rails.push([a, b]);
  }
  const mat = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), X = new THREE.Vector3(1, 0, 0), dir = new THREE.Vector3();
  const steel = new THREE.MeshLambertMaterial({ color: '#b7bcc4', flatShading: true });
  const rm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.3, 0.1), steel, rails.length);
  rails.forEach(([a, b], i) => { dir.subVectors(b, a); const l = dir.length(); dir.normalize(); q.setFromUnitVectors(X, dir); mat.compose(sc.set((a.x + b.x) / 2, (a.y + b.y) / 2 + 0.55, (a.z + b.z) / 2), q, new THREE.Vector3(l, 1, 1)); rm.setMatrixAt(i, mat); });
  const pm = new THREE.InstancedMesh(new THREE.BoxGeometry(0.12, 0.9, 0.12).translate(0, 0.45, 0), steel, posts.length);
  posts.forEach((a, i) => { mat.makeTranslation(a.x, a.y, a.z); pm.setMatrixAt(i, mat); });
  scene.add(rm, pm);
}

// gravel roads as ribbons draped over the terrain
{
  const pos = [];
  const HW = 3.6;
  for (const r of ROADS) {
    for (let i = 0; i < r.length - 1; i++) {
      const [ax, az] = r[i], [bx, bz] = r[i + 1];
      const len = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(len / 6));
      const ux = (bx - ax) / len, uz = (bz - az) / len, px = -uz * HW, pz = ux * HW;
      for (let k = 0; k < n; k++) {
        const t0 = k / n, t1 = (k + 1) / n;
        const x0 = ax + (bx - ax) * t0, z0 = az + (bz - az) * t0, x1 = ax + (bx - ax) * t1, z1 = az + (bz - az) * t1;
        const q = (x, z) => [x, Math.max(groundH(x, z), waterAt(x, z) + 0.2) + 0.45, z];
        const A = q(x0 - px, z0 - pz), B = q(x0 + px, z0 + pz), Cc = q(x1 + px, z1 + pz), D = q(x1 - px, z1 - pz);
        pos.push(...A, ...D, ...B, ...B, ...D, ...Cc);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: '#cdae7b', side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  m.receiveShadow = true;
  scene.add(m);
}

// ---------------- geometry helpers ----------------
function mergeColored(parts) {
  // parts: [geometry, color]
  const P = [], N = [], Cc = [];
  const c = new THREE.Color();
  for (const [g0, hex] of parts) {
    const g = g0.index ? g0.toNonIndexed() : g0;
    g.computeVertexNormals();
    c.set(hex);
    const p = g.attributes.position.array, n = g.attributes.normal.array;
    for (let i = 0; i < p.length; i++) { P.push(p[i]); N.push(n[i]); }
    for (let i = 0; i < p.length / 3; i++) Cc.push(c.r, c.g, c.b);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(Cc, 3));
  return out;
}
function roofGeo() {
  const A = [-.5, 0, -.5], B = [.5, 0, -.5], Cc = [.5, .5, 0], D = [-.5, .5, 0], E = [-.5, 0, .5], F = [.5, 0, .5];
  const tris = [A, D, Cc, A, Cc, B, E, Cc, D, E, F, Cc, A, E, D, B, Cc, F];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(tris.flat(), 3));
  g.computeVertexNormals();
  return g;
}
const flatMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
const treeTime = { value: 0 };
const treeMat = createFoliageMaterial(treeTime);
const rockDetailMat = detailMat(new THREE.MeshLambertMaterial({ flatShading: true }), 0.2, 3);
// split instances into ~220 m chunks so the GPU (and the shadow pass) can skip what is out of view
function addChunked(items, geo, mat, cast = false, chunk = 220) {
  const groups = new Map();
  for (const it of items) { const key = Math.floor(it.x / chunk) + ',' + Math.floor(it.z / chunk); if (!groups.has(key)) groups.set(key, []); groups.get(key).push(it); }
  for (const list of groups.values()) {
    const m = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((it, i) => { m.setMatrixAt(i, it.m); if (it.c) m.setColorAt(i, it.c); });
    m.castShadow = cast; m.receiveShadow = true;
    m.computeBoundingSphere();
    scene.add(m);
  }
}
// low-poly but organic: displace shared vertices consistently
function jitterGeo(g, amt, keepY = false) {
  const p = g.attributes.position, seen = new Map();
  for (let i = 0; i < p.count; i++) {
    const key = p.getX(i).toFixed(3) + ',' + p.getY(i).toFixed(3) + ',' + p.getZ(i).toFixed(3);
    if (!seen.has(key)) seen.set(key, [sr(-amt, amt), keepY ? 0 : sr(-amt, amt) * 0.6, sr(-amt, amt)]);
    const o = seen.get(key);
    p.setXYZ(i, p.getX(i) + o[0], p.getY(i) + o[1], p.getZ(i) + o[2]);
  }
  return g;
}
const plainMat = new THREE.MeshLambertMaterial({ flatShading: true });

// ---------------- obstacles (collision hash) ----------------
const OBC = 25;
const obstacles = new Map();
let obId = 0;
function addOb(x, z, r, top, kind) {
  const o = { x, z, r, top, kind, id: obId++ };
  const k = Math.floor(x / OBC) + ',' + Math.floor(z / OBC);
  if (!obstacles.has(k)) obstacles.set(k, []);
  obstacles.get(k).push(o);
}
function forNearObs(x, z, fn) {
  const cx = Math.floor(x / OBC), cz = Math.floor(z / OBC);
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
    const l = obstacles.get((cx + a) + ',' + (cz + b));
    if (l) for (const o of l) fn(o);
  }
}

// ---------------- trees and rocks ----------------
// a spruce: thin trunk and many drooping tiers; normals point out of the crown (soft, foliage-like),
// vertex colour darkens towards the inside / underside of every tier (cheap ambient occlusion)
function spruceGeo(H, R, tiers, seedOff) {
  const P = [], N = [], Cc = [], I = [];
  const trunk = new THREE.CylinderGeometry(0.12 * R / 3, 0.3 * R / 3, H * 0.55, 6).translate(0, H * 0.275, 0);
  const tp = trunk.attributes.position, tn = trunk.attributes.normal;
  const bark = new THREE.Color('#5a3d26');
  for (let i = 0; i < tp.count; i++) { P.push(tp.getX(i), tp.getY(i), tp.getZ(i)); N.push(tn.getX(i), tn.getY(i), tn.getZ(i)); Cc.push(bark.r, bark.g, bark.b); }
  for (let i = 0; i < trunk.index.count; i++) I.push(trunk.index.getX(i));
  const dark = new THREE.Color('#163d17'), mid = new THREE.Color('#2f6a24'), tip = new THREE.Color('#6f9a3a'), c = new THREE.Color();
  const SEG = 9;
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1);
    const y0 = H * (0.18 + 0.78 * f), r = R * (1 - f * 0.88) * (0.9 + 0.2 * Math.sin(t * 2.3 + seedOff)), drop = r * 0.55;
    const base = P.length / 3;
    // apex (inside, high) and a ring of drooping tips
    P.push(0, y0 + drop * 0.9, 0); N.push(0, 1, 0); c.copy(mid).lerp(dark, 0.2); Cc.push(c.r, c.g, c.b);
    for (let k = 0; k < SEG; k++) {
      const a = (k / SEG) * Math.PI * 2 + t * 0.7 + seedOff, rr = r * (0.85 + 0.3 * Math.abs(Math.sin(k * 1.7 + t)));
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr, y = y0 - drop * (0.4 + 0.3 * Math.sin(k * 2.1 + t));
      P.push(x, y, z);
      const nl = Math.hypot(x, z, rr * 0.6); N.push(x / nl, rr * 0.6 / nl, z / nl);
      c.copy(mid).lerp(tip, 0.35 + 0.4 * f + 0.2 * Math.sin(k + t)); Cc.push(c.r, c.g, c.b);
    }
    // underside ring (dark): gives the tier thickness
    for (let k = 0; k < SEG; k++) {
      const a = (k / SEG) * Math.PI * 2 + t * 0.7 + seedOff;
      P.push(Math.cos(a) * r * 0.35, y0 - drop * 0.25, Math.sin(a) * r * 0.35); N.push(Math.cos(a) * 0.5, -0.5, Math.sin(a) * 0.5);
      Cc.push(dark.r, dark.g, dark.b);
    }
    for (let k = 0; k < SEG; k++) {
      const a = base + 1 + k, b = base + 1 + (k + 1) % SEG, ua = base + 1 + SEG + k, ub = base + 1 + SEG + (k + 1) % SEG;
      I.push(base, b, a);            // top
      I.push(a, b, ub, a, ub, ua);   // underside
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(Cc, 3));
  g.setIndex(I);
  return g;
}
const pineGeo = spruceCards(15, 3.6, 10, 9);
const pineSlimGeo = spruceCards(18, 2.8, 12, 8);
const leafGeo = leafCards(9, 3.4, 26);
const pines = [], leafs = [], rocks = [];
const instTreesLater = [];
for (let i = 0; i < 160000 && pines.length + leafs.length < 11000; i++) {
  const x = sr(X0 + 40, X1 - 40), z = sr(Z0 + 40, Z1 - 40);
  if (Math.hypot(x, z) < 90) continue;
  if (riverDist(x, z) < 22 || gorgeDist(x, z) < GW + 4 || Math.hypot(x - ARCH.x, z - ARCH.z) < 55 || Math.hypot(x - CASTLE.x, z - CASTLE.z) < 45) continue;
  if (nearSpecial(x, z) || roadDist(x, z) < 9 || inPasture(x, z, 4)) continue;
  const h = groundH(x, z);
  if (inLake(x, z) && h < WATER_Y + 3) continue;
  const s = slopeAt(x, z);
  if (s > 0.95) continue;
  const fd = forestDens(x, z);
  if (inPlain(x, z)) {
    if (fieldId(x, z) >= 0) { if (srand() > 0.015) continue; }
    else if (fd < 0.12 && srand() > 0.04) continue;
    leafs.push({ x, y: h, z, s: sr(0.8, 1.4), r: srand() * 6 });
  } else {
    if (h > 1020) continue;
    const thr = 0.06 + smooth(800, 1000, h) * 0.3;
    if (fd > thr) pines.push({ x, y: h, z, s: sr(0.8, 1.6), r: srand() * 6 });
    else if (srand() < 0.035) (srand() < 0.7 || h > 700 ? pines : leafs).push({ x, y: h, z, s: sr(0.8, 1.5), r: srand() * 6 });
  }
}
// boulder fields ("rock gardens") and scattered rocks
const rockGarden = (x, z) => fbm(x * 0.006 - 70, z * 0.006 + 40);
for (let i = 0; i < 60000 && rocks.length < 2200; i++) {
  const x = sr(X0 + 60, X1 - 60), z = sr(Z0 + 60, Z1 - 60);
  if (Math.hypot(x, z) < 60 || inPlain(x, z) || riverDist(x, z) < 18 || gorgeDist(x, z) < GW + 2 || inPasture(x, z, 3) || roadDist(x, z) < 8 || nearSpecial(x, z)) continue;
  const h = groundH(x, z), s = slopeAt(x, z);
  const garden = rockGarden(x, z) > 0.28;
  const p = garden ? 0.6 : (h > 850 ? 1 : 0.1) * (s > 0.45 ? 1 : 0.35);
  if (srand() > p) continue;
  rocks.push({ x, y: h, z, s: garden ? sr(2, 11) : sr(1.5, h > 850 ? 7 : 4), r: srand() * 6, q: srand() });
}

for (const b of BLOCKS) addOb(b.x, b.z, b.r * 0.6, groundH(b.x, b.z) - 4, 'Felsblock');
// rock towers: too tall to climb over, fly around them
const PINS = [];
for (let t = 0; PINS.length < 20 && t < 8000; t++) {
  const z = sr(230, PLAIN_Z - 120);
  const side = srand() < 0.5 ? -1 : 1, off = srand() < 0.5 ? sr(70, 260) : sr(260, 800);
  const x = autoPathX(z) + side * off;
  if (x < X0 + 80 || x > X1 - 80) continue;
  if (gorgeDist(x, z) < GW + 45 || Math.abs(z - ridgeZ(x)) < 70 || roadDist(x, z) < 30 || nearSpecial(x, z) || inPasture(x, z, 12) || riverDist(x, z) < 45) continue;
  if (PINS.some(p => Math.hypot(p.x - x, p.z - z) < 140) || Math.hypot(x - ARCH.x, z - ARCH.z) < 90 || Math.hypot(x - CASTLE.x, z - CASTLE.z) < 90) continue;
  const r = sr(13, 26);
  PINS.push({ x, z, y: groundH(x, z) - 6, h: sr(95, 200), r });
}
{
  const P2 = [], C2 = [], c = new THREE.Color();
  const cols = ['#aca59b', '#968f86', '#bdb6ab', '#8a847c'].map(h => new THREE.Color(h));
  const grassTop = new THREE.Color('#8fbf35');
  for (const pin of PINS) {
    const rt = pin.r * sr(0.25, 0.42);
    const g = new THREE.CylinderGeometry(rt, pin.r, pin.h, 7, 7);
    const p = g.attributes.position;
    const jit = new Map();
    for (let k = 0; k < p.count; k++) {
      const key = p.getX(k).toFixed(2) + ',' + p.getY(k).toFixed(2) + ',' + p.getZ(k).toFixed(2);
      if (!jit.has(key)) { const f = sr(0.8, 1.22); jit.set(key, [f, sr(-2, 2)]); }
      const [f, dy] = jit.get(key);
      const top = p.getY(k) > pin.h / 2 - 0.1;
      p.setXYZ(k, p.getX(k) * f + pin.x, p.getY(k) + pin.h / 2 + pin.y + (top ? 0 : dy), p.getZ(k) * f + pin.z);
    }
    const ng = g.toNonIndexed(); ng.computeVertexNormals();
    const q = ng.attributes.position, n = ng.attributes.normal;
    for (let k = 0; k < q.count; k += 3) {
      const yc = (q.getY(k) + q.getY(k + 1) + q.getY(k + 2)) / 3;
      const band = Math.floor((yc - pin.y) / 7);
      if (n.getY(k) > 0.8 && yc > pin.y + pin.h - 2) c.copy(grassTop); else c.copy(cols[((band % 4) + 4) % 4]);
      c.multiplyScalar(sr(0.95, 1.05));
      for (let v = 0; v < 3; v++) { P2.push(q.getX(k + v), q.getY(k + v), q.getZ(k + v)); C2.push(c.r, c.g, c.b); }
    }
    addOb(pin.x, pin.z, pin.r * 0.85, pin.y + pin.h, 'Felsturm');
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P2, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C2, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, detailMat(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), 0.2, 3));
  m.castShadow = true; m.receiveShadow = true;
  scene.add(m);
  // a few pines on the tower tops
  const tops = PINS.flatMap(pin => Array.from({ length: 2 }, () => ({ x: pin.x + sr(-2, 2), y: pin.y + pin.h - 0.5, z: pin.z + sr(-2, 2), s: sr(0.5, 0.8), r: srand() * 6 })));
  instTreesLater.push(tops);
}
function instTrees(list, geo, tint, geo2 = null) {
  const q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), e = new THREE.Euler();
  const a = [], b = [];
  list.forEach((t, i) => {
    q.setFromEuler(e.set(sr(-0.04, 0.04), t.r, sr(-0.04, 0.04)));
    const m = new THREE.Matrix4().compose(p.set(t.x, t.y - 0.3, t.z), q, s.set(t.s, t.s * sr(0.9, 1.15), t.s));
    const c = new THREE.Color().setHSL(0, 0, 1).multiplyScalar(sr(0.82, 1.1)).lerp(tint, 0.12);
    (geo2 && i % 3 === 0 ? b : a).push({ x: t.x, z: t.z, m, c });
    addOb(t.x, t.z, 2.6 * t.s, t.y + 12 * t.s, 'Baum');
  });
  addChunked(a, geo, treeMat, true);
  if (b.length) addChunked(b, geo2, treeMat, true);
}
instTrees(pines, pineGeo, C('#88aa66'), pineSlimGeo);
instTrees(leafs, leafGeo, C('#ccd066'));
for (const l of instTreesLater) instTrees(l, pineGeo, C('#88aa66'));
{
  const flowerGeo = mergeColored([
    [new THREE.CylinderGeometry(0.03, 0.03, 0.4, 3).translate(0, 0.2, 0), '#4f8f22'],
    [new THREE.OctahedronGeometry(0.26, 0).scale(1, 0.6, 1).translate(0, 0.45, 0), '#ffffff'],
  ]);
  const tuftGeo = mergeColored([
    [new THREE.ConeGeometry(0.11, 1.0, 3).translate(0, 0.5, 0).rotateZ(0.25), '#5f9a26'],
    [new THREE.ConeGeometry(0.11, 0.85, 3).translate(0, 0.42, 0).rotateZ(-0.32), '#6fad2c'],
    [new THREE.ConeGeometry(0.11, 0.75, 3).translate(0, 0.37, 0).rotateX(0.3), '#7cba33'],
    [new THREE.ConeGeometry(0.1, 0.9, 3).translate(0, 0.45, 0).rotateX(-0.35), '#69a52b'],
    [new THREE.ConeGeometry(0.1, 0.65, 3).translate(0, 0.32, 0).rotateZ(0.6), '#86c13a'],
  ]);
  const fl = [], tu = [];
  for (let i = 0; i < 200000 && (fl.length < 24000 || tu.length < 32000); i++) {
    const z = sr(60, PLAIN_Z + 500), x = meander(z) + sr(-520, 520);
    if (roadDist(x, z) < 8 || riverDist(x, z) < 18 || isWater(x, z) || slopeAt(x, z) > 0.65 || forestDens(x, z) > 0.06) continue;
    if (inPlain(x, z) && fieldId(x, z) >= 0) continue;
    const y = groundH(x, z);
    if (srand() < 0.45) { if (fl.length < 24000) { const cx = x, cz = z; for (let k = 0; k < 4; k++) fl.push([cx + sr(-1.8, 1.8), cz + sr(-1.8, 1.8)]); } }
    else if (tu.length < 32000) { tu.push([x, z]); tu.push([x + sr(-2, 2), z + sr(-2, 2)]); }
  }
  const FL_COLS = ['#8b5cf6', '#5b7cf6', '#ffffff', '#ffd23a', '#e85bb3', '#7a6cf0'];
  const mat = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(), p = new THREE.Vector3(), c = new THREE.Color();
  addChunked(fl.map(([x, z]) => { const s2 = sr(0.7, 1.3); return { x, z, m: new THREE.Matrix4().compose(p.set(x, groundH(x, z), z), q.setFromEuler(e.set(0, srand() * 6, 0)), sc.set(s2, s2, s2)), c: new THREE.Color(pick(FL_COLS)) }; }), flowerGeo, flatMat, false, 160);
}
{
  const g = jitterGeo(new THREE.DodecahedronGeometry(1, 1), 0.13);
  const q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), e = new THREE.Euler();
  const items = rocks.map(r => {
    q.setFromEuler(e.set(r.q * 2, r.r, r.q));
    addOb(r.x, r.z, r.s * 1.1, r.y + r.s, 'Felsen');
    return { x: r.x, z: r.z, m: new THREE.Matrix4().compose(p.set(r.x, r.y + r.s * 0.2, r.z), q, s.set(r.s * 1.2, r.s * 0.8, r.s)), c: new THREE.Color(pick(['#b0a89c', '#9d958a', '#bfb7aa'])) };
  });
  addChunked(items, g, rockDetailMat, true);
}

// ---------------- buildings ----------------
const houses = []; // {x,z,w,d,h,rot,wall,roof,roofH}
function addHouse(x, z, w, d, h, rot, wall, roof, roofH = null, kind = 'Haus') {
  // on a slope the house sits on its lowest corner and the walls go into the hill
  const c = Math.cos(rot), s = Math.sin(rot);
  let lo = Infinity, hi = -Infinity;
  for (const [a, b] of [[-w / 2, -d / 2], [w / 2, -d / 2], [-w / 2, d / 2], [w / 2, d / 2]]) {
    const gy = groundH(x + a * c + b * s, z - a * s + b * c); lo = Math.min(lo, gy); hi = Math.max(hi, gy);
  }
  const rh = roofH ?? Math.min(w, d) * 0.55;
  houses.push({ x, y: lo, z, w, d, h: h + (hi - lo), hb: hi - lo, rot, wall, roof, roofH: rh, kind });
  addOb(x, z, Math.max(w, d) * 0.6, lo + h + (hi - lo) + rh, kind);
}
const WALLS = ['#f3ead6', '#efe0bf', '#ffffff', '#f2d9b4', '#e9e4da'];
const ROOFS = ['#b5452f', '#9c3b26', '#6b4f45', '#b8603a'];
function village(cx, cz, n, rad) {
  for (let i = 0, tries = 0; i < n && tries < 400; tries++) {
    const a = sr(0, Math.PI * 2), r = sr(20, rad);
    const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
    if (roadDist(x, z) < 9 || houses.some(h => Math.hypot(h.x - x, h.z - z) < 17) || slopeAt(x, z) > 0.5) continue;
    const rot = Math.round(sr(0, 4)) * Math.PI / 2 + sr(-.15, .15);
    addHouse(x, z, sr(8, 12), sr(7, 10), sr(4.5, 8), rot, pick(WALLS), pick(ROOFS));
    i++;
  }
}
village(VX, VZ, 26, 130);
village(HX, HZ, 11, 85);
const pools = [];
HWY.forEach((p, hi) => {
  for (let i = 1; i < p.length - 1; i += 1) {
    if (srand() > (hi === 1 ? 0.75 : 0.45)) continue;
    const [ax, az] = p[i], [bx, bz] = p[i + 1];
    const len = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / len, uz = (bz - az) / len;
    const side = srand() < 0.5 ? -1 : 1, off = sr(20, 34);
    const x = ax - uz * off * side, z = az + ux * off * side;
    if (slopeAt(x, z) > 0.35 || riverDist(x, z) < 25 || inLake(x, z) || Math.hypot(x - TX, z - TZ) < 90 || inPasture(x, z, 8) || houses.some(h => Math.hypot(h.x - x, h.z - z) < 18)) continue;
    const rot = Math.atan2(ux, uz) + (srand() < 0.5 ? 0 : Math.PI / 2);
    addHouse(x, z, sr(9, 14), sr(8, 11), sr(5, 9), rot, pick(WALLS), pick(ROOFS));
    if (srand() < 0.4) { const px = x - uz * 11 * side, pz = z + ux * 11 * side; pools.push([px, groundH(px, pz), pz, rot]); }
  }
});
// farms with barns
for (const [fx, fz] of [...FARMS, ...SLOPE_FARMS]) {
  const rot = sr(0, Math.PI);
  addHouse(fx, fz, 18, 11, 7, rot, '#b33a2a', '#4a4a4a', 6, 'Scheune');
  addHouse(fx + Math.cos(rot) * 20, fz - Math.sin(rot) * 20, 10, 8, 6, rot, pick(WALLS), pick(ROOFS));
}
// alpine huts up high
for (let i = 0, tries = 0; i < 7 && tries < 500; tries++) {
  const z = sr(200, 650), x = meander(z) + sr(-700, 700);
  if (Math.hypot(x, z) < 200 || slopeAt(x, z) > 0.45 || roadDist(x, z) < 15 || houses.some(h => Math.hypot(h.x - x, h.z - z) < 60)) continue;
  addHouse(x, z, sr(7, 10), sr(6, 8), 3.5, sr(0, 3), '#9d8f7c', '#5d5650', null, 'Hütte'); i++;
}
// hay barns scattered on the meadows
for (let i = 0, tries = 0; i < 55 && tries < 3000; tries++) {
  const z = sr(250, PLAIN_Z + 500), x = meander(z) + sr(-900, 900);
  if (forestDens(x, z) > 0.04 || slopeAt(x, z) > 0.5 || nearSpecial(x, z) || roadDist(x, z) < 12 || riverDist(x, z) < 30 || (inPlain(x, z) && fieldId(x, z) >= 0)) continue;
  if (houses.some(h => Math.hypot(h.x - x, h.z - z) < 40)) continue;
  addHouse(x, z, sr(5.5, 7), sr(4.5, 6), sr(3, 4), sr(0, 3), '#8b5a33', '#6e6a66', null, 'Heustadel'); i++;
}
{
  const mat = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), e = new THREE.Euler(), c = new THREE.Color();
  const parts = [];
  const box = (w, hh, d, x, y, z, col) => parts.push([new THREE.BoxGeometry(w, hh, d).translate(x, y, z), col]);
  houses.forEach(h => {
    const start = parts.length;
    const top = h.h, base = h.hb;
    box(h.w, top + 1.5, h.d, 0, (top - 1.5) / 2, 0, h.wall);
    const rg = roofGeo(); rg.scale(h.w * 1.12, h.roofH * 2, h.d * 1.2).translate(0, top, 0); parts.push([rg, h.roof]);
    box(h.w * 1.13, 0.25, h.d * 1.21, 0, top - 0.05, 0, '#efe9dc');                          // eaves
    const barn = h.kind === 'Scheune' || h.kind === 'Heustadel';
    if (barn) {
      box(h.w * 0.35, Math.min(top - base, 4.5), 0.15, 0, base + Math.min(top - base, 4.5) / 2, h.d / 2 + 0.05, '#5a3a22');
      for (let k = -2; k <= 2; k++) box(0.08, top - base, 0.06, k * h.w / 5, base + (top - base) / 2, -h.d / 2 - 0.04, '#6e4a2c');
    } else {
      const floors = Math.max(1, Math.floor((top - base) / 2.9));
      const nw = Math.max(1, Math.floor((h.w - 1.5) / 2.6));
      const shutters = srand() < 0.4, shCol = pick(['#3f7a3a', '#2f5f8f', '#8a3a2a']);
      for (let f = 0; f < floors; f++) {
        const wy = base + 1.6 + f * 2.9;
        if (wy > top - 0.8) break;
        for (const sz of [-1, 1]) for (let k = 0; k < nw; k++) {
          const wx = (k - (nw - 1) / 2) * 2.6;
          if (f === 0 && sz === 1 && k === Math.floor(nw / 2)) continue;           // door goes here
          box(1.3, 1.5, 0.08, wx, wy, sz * (h.d / 2 + 0.03), '#f4f1ea');
          box(1.0, 1.2, 0.1, wx, wy, sz * (h.d / 2 + 0.05), '#35506b');
          if (shutters) for (const ox of [-0.8, 0.8]) box(0.35, 1.3, 0.08, wx + ox, wy, sz * (h.d / 2 + 0.05), shCol);
        }
        for (const sx of [-1, 1]) if (h.d > 7) box(0.1, 1.2, 1.0, sx * (h.w / 2 + 0.05), wy, 0, '#35506b');
      }
      const dx = (Math.floor(nw / 2) - (nw - 1) / 2) * 2.6;
      box(1.2, 2.2, 0.12, dx, base + 1.1, h.d / 2 + 0.06, '#6b4a2b');
      box(1.6, 0.15, 1.0, dx, base + 2.4, h.d / 2 + 0.5, '#efe9dc');
      if (h.kind !== 'Hütte' || srand() < 0.5) box(0.8, h.roofH + 1.6, 0.8, h.w * 0.25, top + h.roofH * 0.6, -h.d * 0.15, '#8a7d70');
      if (floors >= 2 && srand() < 0.4) {
        box(h.w * 0.55, 0.2, 1.3, 0, base + 2.9, h.d / 2 + 0.65, '#efe9dc');
        box(h.w * 0.55, 0.9, 0.08, 0, base + 3.4, h.d / 2 + 1.28, '#8a6a4a');
      }
    }
    const m4 = new THREE.Matrix4().compose(new THREE.Vector3(h.x, h.y, h.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, h.rot, 0)), new THREE.Vector3(1, 1, 1));
    for (let k = start; k < parts.length; k++) parts[k][0].applyMatrix4(m4);
  });
  // merge per ~300 m chunk so they can be culled
  const groups = new Map();
  parts.forEach(pt => { pt[0].computeBoundingBox(); const bb = pt[0].boundingBox; const key = Math.floor((bb.min.x + bb.max.x) / 600) + ',' + Math.floor((bb.min.z + bb.max.z) / 600); if (!groups.has(key)) groups.set(key, []); groups.get(key).push(pt); });
  const houseMat = detailMat(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), 0.06, 6);
  for (const list of groups.values()) {
    const m = new THREE.Mesh(mergeColored(list), houseMat);
    m.geometry.computeBoundingSphere();
    m.castShadow = true; m.receiveShadow = true;
    scene.add(m);
  }
}
// churches: one in the hamlet on the slope, one in the village
function church(x, z, rot, towerH) {
  const c = Math.cos(rot), s = Math.sin(rot);
  let y = Infinity;
  for (const [a, b] of [[-6, -16], [6, -16], [-6, 12], [6, 12]]) y = Math.min(y, groundH(x + a * c + b * s, z - a * s + b * c));
  const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = rot;
  const wall = new THREE.MeshLambertMaterial({ color: '#f5efe2', flatShading: true });
  const roofM = new THREE.MeshLambertMaterial({ color: '#7a3a2a', flatShading: true });
  const dark = new THREE.MeshLambertMaterial({ color: '#3a3026' });
  const nave = new THREE.Mesh(new THREE.BoxGeometry(11, 12, 22).translate(0, 4.5, 0), wall);
  const roof = new THREE.Mesh(roofGeo(), roofM); roof.rotation.y = Math.PI / 2; roof.position.y = 10.5; roof.scale.set(23.5, 10, 12.5);
  const tower = new THREE.Mesh(new THREE.BoxGeometry(6, towerH + 3, 6).translate(0, towerH / 2 - 1.5, 0), wall); tower.position.z = -13;
  const clock = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.3, 0.3, 12).rotateX(Math.PI / 2), new THREE.MeshLambertMaterial({ color: '#f4d35e' }));
  clock.position.set(0, towerH - 5, -9.9); g.add(clock);
  const win = new THREE.Mesh(new THREE.BoxGeometry(6.2, 2.4, 2), dark); win.position.set(0, towerH - 1.8, -13); g.add(win);
  const spire = new THREE.Mesh(new THREE.ConeGeometry(4.6, 13, 4).translate(0, 6.5, 0), roofM); spire.position.set(0, towerH, -13); spire.rotation.y = Math.PI / 4;
  const cross = new THREE.Mesh(new THREE.BoxGeometry(0.3, 2.6, 0.3), dark); cross.position.set(0, towerH + 14, -13);
  const crossB = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.3, 0.3), dark); crossB.position.set(0, towerH + 14.4, -13);
  g.add(nave, roof, tower, spire, cross, crossB);
  g.traverse(o => { o.castShadow = o.receiveShadow = true; });
  scene.add(g);
  addOb(x - 13 * s, z - 13 * c, 4.5, y + towerH + 15, 'Kirchturm');
  addOb(x, z, 8, y + 16, 'Kirche');
}
church(HX + 10, HZ - 6, 0.25, 30);
church(VX + 8, VZ - 4, 0.3, 24);
// silos at the valley farms
for (const [fx, fz] of FARMS) {
  const x = fx - 14, z = fz + 12, y = groundH(x, z);
  const s = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 16, 10).translate(0, 8, 0), new THREE.MeshLambertMaterial({ color: '#c9ccd1', flatShading: true }));
  const cap = new THREE.Mesh(new THREE.ConeGeometry(3.3, 3, 10).translate(0, 17.5, 0), new THREE.MeshLambertMaterial({ color: '#8b9096', flatShading: true }));
  const g = new THREE.Group(); g.add(s, cap); g.position.set(x, y, z); g.traverse(o => { o.castShadow = true; });
  scene.add(g);
  addOb(x, z, 4, y + 19, 'Silo');
}
// wind turbines on the valley floor
const rotors = [];
for (const [x, z] of [[TX + 720, TZ + 120], [TX + 780, TZ + 330], [TX - 780, TZ + 260]]) {
  const y = groundH(x, z);
  const white = new THREE.MeshLambertMaterial({ color: '#f4f6f8', flatShading: true });
  const g = new THREE.Group(); g.position.set(x, y, z);
  g.add(new THREE.Mesh(new THREE.CylinderGeometry(1, 1.8, 60, 8).translate(0, 30, 0), white));
  const nac = new THREE.Mesh(new THREE.BoxGeometry(3, 3, 7), white); nac.position.set(0, 61, 0); g.add(nac);
  const rotor = new THREE.Group(); rotor.position.set(0, 61, 4);
  for (let k = 0; k < 3; k++) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(1.4, 26, 0.4).translate(0, 13, 0), white);
    b.rotation.z = k * Math.PI * 2 / 3; rotor.add(b);
  }
  g.add(rotor); rotors.push(rotor);
  g.rotation.y = Math.PI;
  g.traverse(o => { o.castShadow = true; });
  scene.add(g);
  addOb(x, z, 3, y + 62, 'Windrad');
}

{
  const water = new THREE.MeshLambertMaterial({ color: '#3fd0e8' }), rim = new THREE.MeshLambertMaterial({ color: '#f1eee4' });
  for (const [x, y, z, rot] of pools) {
    const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = rot;
    const b = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.8, 8.5), rim); b.position.y = 0.1; g.add(b);
    const w = new THREE.Mesh(new THREE.BoxGeometry(4.5, 0.82, 7.5), water); w.position.y = 0.12; g.add(w);
    scene.add(g);
  }
}

// ---------------- street lamps and traffic ----------------
{
  const lampGeo = mergeColored([
    [new THREE.CylinderGeometry(0.1, 0.14, 8, 6).translate(0, 4, 0), '#7f858d'],
    [new THREE.BoxGeometry(0.12, 0.12, 2).translate(0, 7.9, 1), '#7f858d'],
    [new THREE.BoxGeometry(0.45, 0.18, 0.7).translate(0, 7.8, 1.9), '#f6f0c8'],
  ]);
  const lamps = [];
  HWY.forEach(p => {
    for (let i = 0; i < p.length - 1; i += 2) {
      const [ax, az] = p[i], [bx, bz] = p[i + 1];
      const len = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / len, uz = (bz - az) / len;
      const side = (i / 2) % 2 ? 1 : -1;
      const x = ax - uz * 7.4 * side, z = az + ux * 7.4 * side;
      if (riverDist(x, z) < 15) continue;
      lamps.push([x, groundH(x, z), z, Math.atan2(-uz * side, ux * side) + Math.PI / 2]);
      addOb(x, z, 0.4, groundH(x, z) + 8.2, 'Laterne');
    }
  });
  const m = new THREE.InstancedMesh(lampGeo, flatMat, lamps.length);
  const mat = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), one = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3();
  lamps.forEach(([x, y, z, r], i) => { mat.compose(p.set(x, y - 0.2, z), q.setFromEuler(e.set(0, r, 0)), one); m.setMatrixAt(i, mat); });
  m.castShadow = true;
  scene.add(m);
}
// cars and buses driving along the highways
const traffic = [];
const roadPaths = HWY.map(p => { const cum = [0]; for (let i = 1; i < p.length; i++) cum.push(cum[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1])); return { p, cum, len: cum[cum.length - 1] }; });
const carGeo = mergeColored([
  [new THREE.BoxGeometry(1.9, 0.75, 4.3).translate(0, 0.65, 0), '#ffffff'],
  [new THREE.BoxGeometry(1.7, 0.62, 2.2).translate(0, 1.33, -0.25), '#2a3440'],
  [new THREE.BoxGeometry(2.0, 0.6, 0.65).translate(0, 0.32, 1.35), '#151515'],
  [new THREE.BoxGeometry(2.0, 0.6, 0.65).translate(0, 0.32, -1.35), '#151515'],
  [new THREE.BoxGeometry(1.6, 0.18, 0.06).translate(0, 0.78, 2.16), '#f6f3d8'],
]);
const busGeo = mergeColored([
  [new THREE.BoxGeometry(2.5, 2.7, 11).translate(0, 1.75, 0), '#ffffff'],
  [new THREE.BoxGeometry(2.55, 0.9, 10).translate(0, 2.35, -0.2), '#2a3440'],
  [new THREE.BoxGeometry(2.6, 0.7, 0.9).translate(0, 0.35, 3.6), '#151515'],
  [new THREE.BoxGeometry(2.6, 0.7, 0.9).translate(0, 0.35, -3.6), '#151515'],
]);
const CAR_COLS = ['#e8e8e8', '#d93b30', '#2f6fdf', '#1c1c1c', '#9aa1aa', '#f2c84b', '#e8e8e8', '#7a8590', '#ff7a2f', '#2fae6a'];
roadPaths.forEach((rp, ri) => {
  const n = ri === 0 ? 30 : 22;
  for (let k = 0; k < n; k++) traffic.push({ rp, s: sr(0, rp.len), dir: srand() < 0.5 ? 1 : -1, v: sr(14, 24), bus: k % 9 === 4, col: pick(CAR_COLS), x: 0, y: 0, z: 0 });
});
const carMesh = new THREE.InstancedMesh(carGeo, flatMat, traffic.length);
const busMesh = new THREE.InstancedMesh(busGeo, flatMat, traffic.length);
carMesh.castShadow = busMesh.castShadow = true;
carMesh.frustumCulled = busMesh.frustumCulled = false;
{
  const c = new THREE.Color();
  traffic.forEach((t, i) => { carMesh.setColorAt(i, c.set(t.col)); busMesh.setColorAt(i, c.set(t.bus ? '#f4f4f4' : '#ffffff')); });
}
scene.add(carMesh, busMesh);
const _tm = new THREE.Matrix4(), _tq = new THREE.Quaternion(), _te = new THREE.Euler(), _ts = new THREE.Vector3(), _tp = new THREE.Vector3(), _zero = new THREE.Vector3(0, 0, 0), _one = new THREE.Vector3(1, 1, 1);
function updateTraffic(dt) {
  traffic.forEach((t, i) => {
    const { p, cum, len } = t.rp;
    t.s = ((t.s + t.v * t.dir * dt) % len + len) % len;
    let k = 1; while (k < cum.length - 1 && cum[k] < t.s) k++;
    const f = (t.s - cum[k - 1]) / (cum[k] - cum[k - 1]);
    const [ax, az] = p[k - 1], [bx, bz] = p[k];
    const len2 = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / len2, uz = (bz - az) / len2;
    const lane = 2.6 * t.dir;
    t.x = lerp(ax, bx, f) - uz * lane; t.z = lerp(az, bz, f) + ux * lane;
    t.y = Math.max(groundH(t.x, t.z), waterAt(t.x, t.z) + 0.3) + 0.6;
    const yaw = Math.atan2(ux * t.dir, uz * t.dir);
    _tm.compose(_tp.set(t.x, t.y, t.z), _tq.setFromEuler(_te.set(0, yaw, 0)), _one);
    (t.bus ? busMesh : carMesh).setMatrixAt(i, _tm);
    _tm.compose(_tp, _tq, _zero);
    (t.bus ? carMesh : busMesh).setMatrixAt(i, _tm);
  });
  carMesh.instanceMatrix.needsUpdate = busMesh.instanceMatrix.needsUpdate = true;
}
updateTraffic(0);

// ---------------- telephone and power lines ----------------
const wires = [];      // single wire spans for collision: {ax,az,ay,bx,bz,by,sag,key,minx,maxx,minz,maxz}
const poleList = [], pylonList = [];
let lineId = 0;
function addLine(pts, type) {
  const id = lineId++;
  const tel = type === 'tel';
  const H = tel ? 9 : 32;
  const arms = tel ? [[-0.9, 8.6], [0.9, 8.6]] : [[-7, 27], [7, 27], [0, 31]];
  const sag = tel ? 0.9 : 5;
  const poles = pts.map(([x, z], i) => {
    const [nx, nz] = pts[Math.min(i + 1, pts.length - 1)], [px, pz] = pts[Math.max(i - 1, 0)];
    const dir = Math.atan2(nx - px, nz - pz);
    const y = groundH(x, z);
    (tel ? poleList : pylonList).push({ x, y, z, rot: dir });
    addOb(x, z, tel ? 0.5 : 3, y + H, tel ? 'Mast' : 'Strommast');
    return { x, y, z, rot: dir };
  });
  for (let i = 0; i < poles.length - 1; i++) {
    const a = poles[i], b = poles[i + 1];
    for (const [off, hgt] of arms) {
      const ax = a.x + Math.cos(a.rot) * off, az = a.z - Math.sin(a.rot) * off;
      const bx = b.x + Math.cos(b.rot) * off, bz = b.z - Math.sin(b.rot) * off;
      wires.push({ ax, az, ay: a.y + hgt, bx, bz, by: b.y + hgt, sag, key: 'w' + id + '_' + i,
        minx: Math.min(ax, bx), maxx: Math.max(ax, bx), minz: Math.min(az, bz), maxz: Math.max(az, bz) });
    }
  }
}
// along the serpentine road
{
  for (let i = 0; i < SERP.length - 1; i++) {
    const [ax, az] = SERP[i], [bx, bz] = SERP[i + 1];
    const len = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / len, uz = (bz - az) / len;
    const pts = [];
    for (let d = 0; d <= len; d += 45) pts.push([ax + ux * d - uz * 8, az + uz * d + ux * 8]);
    addLine(pts, 'tel');
  }
}
// across the open slope
{
  const pts = [];
  for (let x = -950; x <= 950; x += 50) { const z = 700 + 40 * Math.sin(x / 300); pts.push([meander(z) + x, z]); }
  addLine(pts.filter(([x, z]) => riverDist(x, z) > 20), 'tel');
}
{
  const pts = [];
  for (let x = -900; x <= 700; x += 48) { const z = 1420 + 30 * Math.sin(x / 250); pts.push([meander(z) + x, z]); }
  addLine(pts.filter(([x, z]) => riverDist(x, z) > 20), 'tel');
}
// high-voltage line diagonally across the lower slope
{
  const pts = [];
  for (let t = 0; t <= 1.0001; t += 1 / 13) { const z = lerp(1500, 1720, t); pts.push([meander(z) + lerp(-1150, 1150, t), z]); }
  addLine(pts.filter(([x, z]) => riverDist(x, z) > 30), 'hv');
}
{
  const poleGeo = mergeColored([
    [new THREE.CylinderGeometry(0.16, 0.24, 9.2, 6).translate(0, 4.6, 0), '#6e4a2c'],
    [new THREE.BoxGeometry(2.4, 0.16, 0.16).translate(0, 8.5, 0), '#5a3c24'],
  ]);
  const pylonGeo = mergeColored([
    [new THREE.CylinderGeometry(0.5, 3.4, 32, 4).translate(0, 16, 0), '#a5aab2'],
    [new THREE.BoxGeometry(15, 0.7, 0.9).translate(0, 27.2, 0), '#8f959e'],
    [new THREE.BoxGeometry(0.6, 1.5, 0.6).translate(0, 31.5, 0), '#8f959e'],
  ]);
  const mat = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3(), e = new THREE.Euler();
  for (const [list, geo] of [[poleList, poleGeo], [pylonList, pylonGeo]]) {
    const m = new THREE.InstancedMesh(geo, flatMat, list.length);
    list.forEach((o, i) => { mat.compose(p.set(o.x, o.y - 0.5, o.z), q.setFromEuler(e.set(0, o.rot, 0)), s); m.setMatrixAt(i, mat); });
    m.castShadow = true;
    scene.add(m);
  }
  // wires as thin crossed ribbons so they stay visible from any angle
  const pos = [];
  const W = 0.07;
  for (const w of wires) {
    const n = 8;
    let prev = null;
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const pt = [lerp(w.ax, w.bx, t), lerp(w.ay, w.by, t) - w.sag * 4 * t * (1 - t), lerp(w.az, w.bz, t)];
      if (prev) {
        pos.push(prev[0], prev[1] - W, prev[2], pt[0], pt[1] - W, pt[2], prev[0], prev[1] + W, prev[2]);
        pos.push(prev[0], prev[1] + W, prev[2], pt[0], pt[1] - W, pt[2], pt[0], pt[1] + W, pt[2]);
        const dx = pt[0] - prev[0], dz = pt[2] - prev[2], l = Math.hypot(dx, dz) || 1, ox = -dz / l * W, oz = dx / l * W;
        pos.push(prev[0] - ox, prev[1], prev[2] - oz, pt[0] - ox, pt[1], pt[2] - oz, prev[0] + ox, prev[1], prev[2] + oz);
        pos.push(prev[0] + ox, prev[1], prev[2] + oz, pt[0] - ox, pt[1], pt[2] - oz, pt[0] + ox, pt[1], pt[2] + oz);
      }
      prev = pt;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  scene.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: '#2a2622', side: THREE.DoubleSide })));
}

// ---------------- fences around the pastures, with cows ----------------
const fences = [];   // {ax,az,ay,bx,bz,by,pid,minx,maxx,minz,maxz}
{
  const posts = [], rails = [];
  pastures.forEach((p, pid) => {
    const corners = [[-p.w / 2, -p.d / 2], [p.w / 2, -p.d / 2], [p.w / 2, p.d / 2], [-p.w / 2, p.d / 2]]
      .map(([a, b]) => [p.x + a * p.c + b * p.s, p.z - a * p.s + b * p.c]);
    for (let i = 0; i < 4; i++) {
      const [ax, az] = corners[i], [bx, bz] = corners[(i + 1) % 4];
      // leave out the bits that would cross a road
      const len = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(len / 5));
      let prev = null;
      for (let k = 0; k <= n; k++) {
        const x = lerp(ax, bx, k / n), z = lerp(az, bz, k / n);
        const pt = { x, z, y: groundH(x, z) };
        if (roadDist(x, z) < 6 || riverDist(x, z) < 16 || slopeAt(x, z) > 0.7) { prev = null; continue; }
        posts.push(pt);
        if (prev) {
          rails.push([prev, pt]);
          fences.push({ ax: prev.x, az: prev.z, ay: prev.y, bx: x, bz: z, by: pt.y, pid,
            minx: Math.min(prev.x, x), maxx: Math.max(prev.x, x), minz: Math.min(prev.z, z), maxz: Math.max(prev.z, z) });
        }
        prev = pt;
      }
    }
  });
  const wood = new THREE.MeshLambertMaterial({ color: '#8a6440', flatShading: true });
  const pm = new THREE.InstancedMesh(new THREE.BoxGeometry(0.22, 1.6, 0.22).translate(0, 0.65, 0), wood, posts.length);
  const rm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.12, 0.09), wood, rails.length * 2);
  const mat = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3(), X = new THREE.Vector3(1, 0, 0), dir = new THREE.Vector3();
  posts.forEach((o, i) => { mat.compose(p.set(o.x, o.y, o.z), q.identity(), s.set(1, 1, 1)); pm.setMatrixAt(i, mat); });
  rails.forEach(([a, b], i) => {
    dir.set(b.x - a.x, b.y - a.y, b.z - a.z);
    const len = dir.length(); dir.normalize();
    q.setFromUnitVectors(X, dir);
    for (const [k, hgt] of [[0, 0.6], [1, 1.2]]) {
      mat.compose(p.set((a.x + b.x) / 2, (a.y + b.y) / 2 + hgt, (a.z + b.z) / 2), q, s.set(len, 1, 1));
      rm.setMatrixAt(i * 2 + k, mat);
    }
  });
  pm.castShadow = rm.castShadow = true;
  scene.add(pm, rm);

  // cows
  const cowGeo = mergeColored([
    [new THREE.BoxGeometry(1.2, 1.0, 2.2).translate(0, 1.25, 0), '#f2eee6'],
    [new THREE.BoxGeometry(1.22, 0.6, 0.9).translate(0, 1.4, -0.3), '#4a3426'],
    [new THREE.BoxGeometry(0.7, 0.7, 0.8).translate(0, 1.55, 1.35), '#4a3426'],
    [new THREE.BoxGeometry(1.0, 0.8, 0.3).translate(0, 0.4, 0.8), '#3a2a20'],
    [new THREE.BoxGeometry(1.0, 0.8, 0.3).translate(0, 0.4, -0.8), '#3a2a20'],
  ]);
  const cows = [];
  for (const p of pastures) {
    const n = 2 + Math.floor(srand() * 5);
    for (let k = 0; k < n; k++) {
      const a = sr(-p.w / 2 + 6, p.w / 2 - 6), b = sr(-p.d / 2 + 6, p.d / 2 - 6);
      const x = p.x + a * p.c + b * p.s, z = p.z - a * p.s + b * p.c;
      cows.push([x, groundH(x, z), z, srand() * 6]);
    }
  }
  const cm = new THREE.InstancedMesh(cowGeo, flatMat, cows.length);
  const e = new THREE.Euler();
  cows.forEach(([x, y, z, r], i) => { mat.compose(p.set(x, y, z), q.setFromEuler(e.set(0, r, 0)), s.set(1.3, 1.3, 1.3)); cm.setMatrixAt(i, mat); });
  cm.castShadow = true;
  scene.add(cm);
}

// ---------------- landmarks: bridge, rock arch, castle ----------------
const boxes = [], gates = [], flags = [];
function addBox(x, y, z, hx, hy, hz, rot, kind) { boxes.push({ x, y, z, hx, hy, hz, c: Math.cos(rot), s: Math.sin(rot), kind }); }
function toLocal(o, px, pz) { const dx = px - o.x, dz = pz - o.z; return [dx * o.c - dz * o.s, dx * o.s + dz * o.c]; }
function addGate(x, z, rot, hw, y0, y1, label, bonus) { gates.push({ x, z, c: Math.cos(rot), s: Math.sin(rot), hw, y0, y1, label, bonus, done: false }); }
function localToWorld(x, z, rot, lx, lz) { return [x + lx * Math.cos(rot) + lz * Math.sin(rot), z - lx * Math.sin(rot) + lz * Math.cos(rot)]; }
function rockyBox(w, h, d, amt) {
  const g = new THREE.BoxGeometry(w, h, d, 2, Math.max(2, Math.round(h / 8)), 2);
  const p = g.attributes.position;
  const seen = new Map();
  for (let i = 0; i < p.count; i++) {
    const k = p.getX(i).toFixed(2) + ',' + p.getY(i).toFixed(2) + ',' + p.getZ(i).toFixed(2);
    if (!seen.has(k)) seen.set(k, [sr(-amt, amt), sr(-amt, amt) * 0.6, sr(-amt, amt)]);
    const o = seen.get(k);
    p.setXYZ(i, p.getX(i) + o[0], p.getY(i) + o[1], p.getZ(i) + o[2]);
  }
  const ng = g.toNonIndexed(); ng.computeVertexNormals();
  return ng;
}
const stoneMat = new THREE.MeshLambertMaterial({ color: '#cdbd9f', flatShading: true });
const rockMat = new THREE.MeshLambertMaterial({ color: '#aaa196', flatShading: true });
const grassMat = new THREE.MeshLambertMaterial({ color: '#9fca3c', flatShading: true });
const shadowed = o => o.traverse(c => { if (c.isMesh) { c.castShadow = true; c.receiveShadow = true; } });

// stone arch bridge where the farm track crosses the stream gorge
{
  const z = BRIDGE_Z, x = BX;
  const rot = Math.atan2(riverX(z + 5) - riverX(z - 5), 10);
  const wy = riverYAt(z);
  const span = 100, gap = 34;
  let deckY = 0;
  for (const sx of [-1, 1]) { const [ex, ez] = localToWorld(x, z, rot, sx * span / 2, 0); deckY = Math.max(deckY, groundH(ex, ez) + 1.2); }
  deckY = Math.max(deckY, wy + 11);
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = rot;
  const deck = new THREE.Mesh(new THREE.BoxGeometry(span, 3, 9), stoneMat); deck.position.y = deckY - 1.5; g.add(deck);
  for (const sz of [-4.2, 4.2]) { const p = new THREE.Mesh(new THREE.BoxGeometry(span, 1.2, 0.8), stoneMat); p.position.set(0, deckY + 0.6, sz); g.add(p); }
  const piers = [-(gap / 2 + 3.5), gap / 2 + 3.5];
  for (const px of piers) {
    const [wx, wz] = localToWorld(x, z, rot, px, 0);
    const gy = Math.min(groundH(wx, wz), wy) - 4;
    const hgt = deckY - 3 - gy;
    const p = new THREE.Mesh(new THREE.BoxGeometry(7, hgt, 9.4), stoneMat); p.position.set(px, gy + hgt / 2, 0); g.add(p);
    addBox(wx, gy + hgt / 2, wz, 3.5, hgt / 2, 4.7, rot, 'Brücke');
  }
  const R = gap / 2;
  const arch = new THREE.Mesh(new THREE.TorusGeometry(R, 1.6, 5, 16, Math.PI), stoneMat);
  arch.position.set(0, deckY - 3 - R * 0.55, 0); arch.scale.set(1, 0.55, 2.6); g.add(arch);
  shadowed(g); scene.add(g);
  addBox(x, deckY - 0.8, z, span / 2, 2.2, 4.6, rot, 'Brücke');
  addGate(x, z, rot, gap / 2 - 1.5, wy - 3, deckY - 3.5, 'UNTER DER BRÜCKE!', 300);
}

// natural rock arch up on the alpine slope
{
  const { x, z } = ARCH;
  const rot = Math.atan2(meander(z + 20) - meander(z - 20), 40);
  const gy = groundH(x, z);
  const open = 46, legW = 18, topY = gy + 44, thick = 14, depth = 16;
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = rot;
  for (const sx of [-1, 1]) {
    const lx = sx * (open / 2 + legW / 2);
    const [wx, wz] = localToWorld(x, z, rot, lx, 0);
    const ly = groundH(wx, wz) - 8, hgt = topY - ly + 4;
    const leg = new THREE.Mesh(rockyBox(legW, hgt, depth, 2.2), rockMat); leg.position.set(lx, ly + hgt / 2, 0); g.add(leg);
    addBox(wx, ly + hgt / 2, wz, legW / 2, hgt / 2, depth / 2, rot, 'Felsbogen');
  }
  const top = new THREE.Mesh(rockyBox(open + legW * 2 + 4, thick, depth + 2, 2.2), rockMat); top.position.set(0, topY + thick / 2 - 2, 0); g.add(top);
  const cap = new THREE.Mesh(rockyBox(open + legW * 2, 2, depth, 1.2), grassMat); cap.position.set(0, topY + thick - 1.2, 0); g.add(cap);
  addBox(x, topY + thick / 2 - 2, z, open / 2 + legW + 2, thick / 2 + 1, depth / 2 + 1, rot, 'Felsbogen');
  for (let i = 0; i < 4; i++) {
    const t = new THREE.Mesh(pineGeo, treeMat); t.position.set(sr(-35, 35), topY + thick - 1, sr(-4, 4)); t.scale.setScalar(sr(0.6, 0.9)); g.add(t);
  }
  shadowed(g); scene.add(g);
  addGate(x, z, rot, open / 2 - 2, gy - 8, topY - 2, 'DURCH DEN FELSBOGEN!', 400);
}

// castle on the ridge
{
  const M = CASTLE;
  let y = Infinity;
  for (const [a, b] of [[-20, -20], [20, -20], [-20, 20], [20, 20], [0, 0]]) y = Math.min(y, groundH(M.x + a, M.z + b));
  const g = new THREE.Group(); g.position.set(M.x, y, M.z); g.rotation.y = 0.4;
  const wall = new THREE.MeshLambertMaterial({ color: '#d8c9a8', flatShading: true });
  const roofM = new THREE.MeshLambertMaterial({ color: '#b04a2e', flatShading: true });
  const dark = new THREE.MeshLambertMaterial({ color: '#3a3026' });
  const tower = new THREE.Mesh(new THREE.BoxGeometry(10, 36, 10).translate(0, 15, 0), wall); g.add(tower);
  const top = new THREE.Mesh(new THREE.BoxGeometry(12.5, 4, 12.5).translate(0, 34, 0), wall); g.add(top);
  const roof = new THREE.Mesh(new THREE.ConeGeometry(9.5, 11, 4).translate(0, 41.5, 0), roofM); roof.rotation.y = Math.PI / 4; g.add(roof);
  for (const [wx, wy, wz] of [[0, 25, 5.05], [0, 15, 5.05], [5.05, 25, 0], [-5.05, 20, 0]]) {
    const w = new THREE.Mesh(new THREE.BoxGeometry(wx ? 0.2 : 1.6, 3, wx ? 1.6 : 0.2), dark); w.position.set(wx, wy, wz); g.add(w);
  }
  const hall = new THREE.Mesh(new THREE.BoxGeometry(18, 14, 12).translate(0, 4, 0), wall); hall.position.set(14, 0, 4); g.add(hall);
  const hr = new THREE.Mesh(roofGeo(), roofM); hr.scale.set(19.5, 12, 13.5); hr.position.set(14, 11, 4); g.add(hr);
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2;
    const w = new THREE.Mesh(new THREE.BoxGeometry(44, 9, 2).translate(0, 1.5, 0), wall);
    w.position.set(Math.sin(a) * 22 + 6, 0, Math.cos(a) * 22); w.rotation.y = a + Math.PI / 2; g.add(w);
  }
  const flagMat = new THREE.MeshLambertMaterial({ color: '#e23b2e', side: THREE.DoubleSide });
  for (const [fx, fy, fz] of [[0, 47, 0], [14, 17, 4], [27, 6, 22]]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 6, 5).translate(0, 3, 0), dark); pole.position.set(fx, fy, fz); g.add(pole);
    const f = new THREE.Mesh(new THREE.PlaneGeometry(4, 2.4).translate(2, 0, 0), flagMat); f.position.set(fx, fy + 4.8, fz); g.add(f); flags.push(f);
  }
  shadowed(g); scene.add(g);
  addOb(M.x, M.z, 8, y + 47, 'Burgturm');
  const [hx, hz] = localToWorld(M.x, M.z, 0.4, 14, 4);
  addOb(hx, hz, 10, y + 22, 'Burg');
}

// landing target
{
  const y = groundH(TX, TZ) + 0.25;
  const rings = [[34, 40, '#ffffff'], [24, 30, '#e8382f'], [14, 20, '#ffffff'], [5, 10, '#e8382f'], [0, 2.5, '#ffd23a']];
  for (const [r0, r1, colr] of rings) {
    const g = new THREE.RingGeometry(r0, r1, 40); g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: colr, polygonOffset: true, polygonOffsetFactor: -2 }));
    m.position.set(TX, y, TZ); m.receiveShadow = true; scene.add(m);
  }
  // windsock
  const x = TX + 48, z = TZ - 10, gy = groundH(x, z);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 8, 6).translate(0, 4, 0), new THREE.MeshLambertMaterial({ color: '#dddddd' }));
  const sock = new THREE.Mesh(new THREE.ConeGeometry(1, 4, 8, 1, true).rotateZ(Math.PI / 2).translate(-2, 7.5, 0), new THREE.MeshLambertMaterial({ color: '#ff6a1a', side: THREE.DoubleSide }));
  const g = new THREE.Group(); g.add(pole, sock); g.position.set(x, gy, z); g.rotation.y = 0.8; scene.add(g);
}

// start ledge with flag
{
  const wood = new THREE.MeshLambertMaterial({ color: '#8a6038', flatShading: true });
  const plank = new THREE.Mesh(new THREE.BoxGeometry(3, 0.3, 5), wood); plank.position.set(0, START_Y - 0.1, -1.6); scene.add(plank);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 4, 6).translate(0, 2, 0), new THREE.MeshLambertMaterial({ color: '#cccccc' }));
  pole.position.set(2.2, START_Y, -2.5); scene.add(pole);
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1).translate(0.8, 0, 0), new THREE.MeshLambertMaterial({ color: '#ff5a1f', side: THREE.DoubleSide }));
  flag.position.set(2.2, START_Y + 3.4, -2.5); scene.add(flag);
  camera.userData.flag = flag;
}

// distant snowy mountain range
{
  const P2 = [], C2 = [];
  const c = new THREE.Color(), snow = C('#eef4fb'), rock = C('#8e98b0'), low = C('#86a07c');
  for (let i = 0; i < 46; i++) {
    const a = (i / 46) * Math.PI * 2 + sr(-0.05, 0.05);
    if (Math.cos(a) > -0.05) continue;   // downhill: open sea, no mountains
    const ahead = smooth(0.3, 0.9, Math.cos(a));   // downhill: lower and further away so the valley opens up
    const R = sr(4200, 5600) + ahead * 1500;
    const cx = Math.sin(a) * R * 0.85, cz = 1400 + Math.cos(a) * R;
    const r = sr(900, 1500), hgt = sr(1500, 3000) * (1 - 0.45 * ahead);
    const g = new THREE.ConeGeometry(r, hgt, 9, 5).toNonIndexed();
    const p = g.attributes.position;
    const jit = new Map();
    for (let k = 0; k < p.count; k++) {
      const key = p.getX(k).toFixed(1) + ',' + p.getY(k).toFixed(1) + ',' + p.getZ(k).toFixed(1);
      if (!jit.has(key)) jit.set(key, p.getY(k) > hgt / 2 - 1 ? [0, 0, 0] : [sr(-0.13, 0.13) * r, sr(-0.06, 0.06) * hgt, sr(-0.13, 0.13) * r]);
      const o = jit.get(key);
      p.setXYZ(k, p.getX(k) + o[0] + cx, p.getY(k) + o[1] + hgt / 2 - 250, p.getZ(k) + o[2] + cz);
    }
    for (let k = 0; k < p.count; k += 3) {
      const yc = (p.getY(k) + p.getY(k + 1) + p.getY(k + 2)) / 3 + 250;
      const f = yc / hgt + sr(-0.05, 0.05);
      c.copy(f > 0.6 ? snow : f > 0.25 ? rock : low).multiplyScalar(sr(0.9, 1.05)).lerp(FOG, 0.22);
      for (let q = 0; q < 3; q++) { P2.push(p.getX(k + q), p.getY(k + q), p.getZ(k + q)); C2.push(c.r, c.g, c.b); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P2, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C2, 3));
  g.computeVertexNormals();
  scene.add(new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, fog: false })));
}

// mist over the lake
const mistMat = new THREE.MeshLambertMaterial({ color: '#ffffff', emissive: '#dfe9f2', emissiveIntensity: 0.6, transparent: true, opacity: 0.26, depthWrite: false });
{
  const list = [];
    for (let k = 0; k < 9; k++) list.push([LX + sr(-80, 80), WATER_Y + sr(3, 6), LZ + sr(-70, 70), sr(16, 28)]);
    const m = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), mistMat, list.length);
  const mat = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3();
  list.forEach(([x, y, z, r], i) => { mat.compose(p.set(x, y, z), q, sc.set(r * 1.8, r * 0.25, r * 1.2)); m.setMatrixAt(i, mat); });
  m.renderOrder = 2;
  scene.add(m);
}

// ---------------- dense grass ----------------
const grass = (() => {
  const cm = new Uint8Array((NX + 1) * (NZ + 1) * 4), c = new THREE.Color();
  for (let iz = 0; iz <= NZ; iz++) for (let ix = 0; ix <= NX; ix++) {
    const x = X0 + ix * CS, z = Z0 + iz * CS, h = hAt(ix, iz);
    const dx = hAt(ix + 1, iz) - hAt(ix - 1, iz), dz = hAt(ix, iz + 1) - hAt(ix, iz - 1), ny = 2 * CS / Math.hypot(dx, 2 * CS, dz);
    terrainColor(x, z, h, ny, c);
    let m = ny > 0.82 ? 1 : 0;
    if (roadDist(x, z) < 8 || isWater(x, z) || riverDist(x, z) < 16 || h > 1040) m = 0;
    if (inPlain(x, z) && fieldId(x, z) >= 0) m *= 0.55;
    c.convertLinearToSRGB();
    const k = (iz * (NX + 1) + ix) * 4;
    cm[k] = c.r * 255 * 0.95; cm[k + 1] = c.g * 255; cm[k + 2] = c.b * 255 * 0.85; cm[k + 3] = m * 255;
  }
  const gr = createGrass({ heights: HF, nx: NX, nz: NZ, x0: X0, z0: Z0, cs: CS, colorMask: cm });
  scene.add(gr.mesh);
  return gr;
})();

// ---------------- the flier ----------------
const SUIT = '#f4f1ea', WING = '#ff3f8e';
const flier = createFlier(scene);
const { rig, pivot, model } = flier;
const poseFlier = (sweep, legSpread, turn, flutter, standing) => flier.pose(sweep, legSpread, turn, flutter, standing, time);

// canopy
const canopy = new THREE.Group();
rig.add(canopy);
{
  const cols = ['#ff5a1f', '#ffd23a', '#ff5a1f', '#2f6fdf', '#ff5a1f', '#ffd23a', '#ff5a1f'];
  const cells = cols.length, span = 9, R = 9;
  for (let i = 0; i < cells; i++) {
    const t = (i + 0.5) / cells - 0.5;
    const a = t * span / R;
    const m = new THREE.Mesh(new THREE.BoxGeometry(span / cells + 0.02, 0.6, 3.4), new THREE.MeshLambertMaterial({ color: cols[i], flatShading: true }));
    m.position.set(Math.sin(a) * R, Math.cos(a) * R - R, 0);
    m.rotation.z = -a;
    m.castShadow = true;
    canopy.add(m);
  }
  const lineGeo = new THREE.BufferGeometry();
  const lp = [];
  for (let i = 0; i <= cells; i++) {
    const t = i / cells - 0.5, a = t * span / R;
    for (const zz of [-1.4, 1.4]) lp.push(Math.sin(a) * R, Math.cos(a) * R - R - 0.3, zz, 0, -5.6, 0);
  }
  lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
  canopy.add(new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({ color: '#333333' })));
  canopy.position.y = 9.5;
  canopy.visible = false;
}

// ---------------- particles ----------------
const MAXP = 400;
const pMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshLambertMaterial({ flatShading: true }), MAXP);
pMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
pMesh.frustumCulled = false;
scene.add(pMesh);
const parts = Array.from({ length: MAXP }, () => ({ life: 0 }));
let pNext = 0;
const tmpC = new THREE.Color();
function spawn(x, y, z, vx, vy, vz, life, size, color, grav = -9) {
  const i = pNext; pNext = (pNext + 1) % MAXP;
  Object.assign(parts[i], { x, y, z, vx, vy, vz, life, max: life, size, grav });
  pMesh.setColorAt(i, tmpC.set(color)); pMesh.instanceColor.needsUpdate = true;
}
const pm = new THREE.Matrix4(), pq = new THREE.Quaternion(), ps = new THREE.Vector3(), pp = new THREE.Vector3();
function updateParticles(dt) {
  for (let i = 0; i < MAXP; i++) {
    const p = parts[i];
    if (p.life > 0) {
      p.life -= dt; p.vy += p.grav * dt; p.vx *= 0.98; p.vz *= 0.98;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      const g = groundH(p.x, p.z); if (p.y < g) { p.y = g; p.vy *= -0.3; }
      const s = p.size * clamp(p.life / p.max * 1.5, 0, 1);
      pm.compose(pp.set(p.x, p.y, p.z), pq, ps.set(s, s, s));
    } else pm.makeScale(0, 0, 0);
    pMesh.setMatrixAt(i, pm);
  }
  pMesh.instanceMatrix.needsUpdate = true;
}

// speed lines (attached to camera)
const LINES = 70;
const lineMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.025, 0.025, 1), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthWrite: false, fog: false }), LINES);
lineMesh.frustumCulled = false;
camera.add(lineMesh);
lineMesh.visible = false;
const lineData = Array.from({ length: LINES }, () => ({ x: sr(-6, 6), y: sr(-4, 4), z: sr(-40, -2), len: sr(2, 6) }));
function updateLines(dt, speed, intensity) {
  lineMesh.material.opacity = intensity * 0.55;
  for (let i = 0; i < LINES; i++) {
    const l = lineData[i];
    l.z += speed * dt * 1.2;
    if (l.z > 1 || Math.hypot(l.x, l.y) < 1.4) {
      l.z = sr(-45, -25); const a = sr(0, Math.PI * 2), r = sr(2, 7);
      l.x = Math.cos(a) * r; l.y = Math.sin(a) * r * 0.8;
    }
    pm.compose(pp.set(l.x, l.y, l.z), pq, ps.set(1, 1, l.len * (0.4 + intensity)));
    lineMesh.setMatrixAt(i, pm);
  }
  lineMesh.instanceMatrix.needsUpdate = true;
}

// ---------------- audio ----------------
let ac = null, master, windSrc, windFilter, windGain, noiseBuf;
function initAudio() {
  if (ac) { ac.resume(); return; }
  try {
    ac = new (window.AudioContext || window.webkitAudioContext)();
    master = ac.createGain(); master.gain.value = 0.7; master.connect(ac.destination);
    noiseBuf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
    const d = noiseBuf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = w * 0.5 + last * 3; }
    windSrc = ac.createBufferSource(); windSrc.buffer = noiseBuf; windSrc.loop = true;
    windFilter = ac.createBiquadFilter(); windFilter.type = 'bandpass'; windFilter.frequency.value = 400; windFilter.Q.value = 0.7;
    windGain = ac.createGain(); windGain.gain.value = 0;
    windSrc.connect(windFilter); windFilter.connect(windGain); windGain.connect(master); windSrc.start();
  } catch (e) { ac = null; }
}
function burst(dur, f0, f1, vol, type = 'bandpass') {
  if (!ac) return;
  const s = ac.createBufferSource(); s.buffer = noiseBuf;
  const f = ac.createBiquadFilter(); f.type = type; f.Q.value = 0.9;
  f.frequency.setValueAtTime(f0, ac.currentTime); f.frequency.exponentialRampToValueAtTime(f1, ac.currentTime + dur);
  const g = ac.createGain(); g.gain.setValueAtTime(vol, ac.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + dur);
  s.connect(f); f.connect(g); g.connect(master); s.start(); s.stop(ac.currentTime + dur);
}
function tone(freq, dur, type = 'sine', vol = 0.15, delay = 0) {
  if (!ac) return;
  const t = ac.currentTime + delay;
  const o = ac.createOscillator(), g = ac.createGain(); o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.05);
}
const sfx = {
  whoosh: () => burst(0.5, 2500, 400, 0.5),
  open: () => { burst(0.25, 300, 1200, 0.6); setTimeout(() => burst(0.5, 900, 150, 0.7, 'lowpass'), 200); },
  crash: () => { burst(0.8, 600, 60, 1.0, 'lowpass'); tone(60, 0.5, 'sine', 0.5); },
  land: () => burst(0.3, 400, 80, 0.6, 'lowpass'),
  ding: () => { tone(880, 0.15, 'square', 0.08); tone(1320, 0.25, 'square', 0.08, 0.1); },
  win: () => [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.3, 'square', 0.1, i * 0.13)),
};

// ---------------- input ----------------
let inX = 0, inY = 0, touchId = null, ox = 0, oy = 0;
const stick = $('stick'), knob = stick.querySelector('.knob');
const RANGE = () => Math.min(window.innerWidth * 0.2, 80);
canvas.addEventListener('pointerdown', e => {
  if (touchId !== null) return;
  touchId = e.pointerId; ox = e.clientX; oy = e.clientY;
  stick.style.left = ox + 'px'; stick.style.top = oy + 'px'; stick.style.display = 'block';
  knob.style.transform = 'translate(0,0)';
  e.preventDefault();
});
canvas.addEventListener('pointermove', e => {
  if (e.pointerId !== touchId) return;
  const R = RANGE();
  let dx = e.clientX - ox, dy = e.clientY - oy;
  const d = Math.hypot(dx, dy);
  if (d > R) { const k = (d - R) / d; ox += dx * k; oy += dy * k; dx = e.clientX - ox; dy = e.clientY - oy; stick.style.left = ox + 'px'; stick.style.top = oy + 'px'; }
  inX = dx / R; inY = dy / R;
  knob.style.transform = `translate(${dx}px, ${dy}px)`;
});
const release = e => { if (e.pointerId !== touchId) return; touchId = null; inX = inY = 0; stick.style.display = 'none'; };
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);
const keys = {};
window.addEventListener('keydown', e => { keys[e.key] = true; if (e.key === ' ' && state === 'fly') deploy(); });
window.addEventListener('keyup', e => { keys[e.key] = false; });
function readInput() {
  let x = inX, y = inY;
  if (keys.ArrowLeft) x = -1; if (keys.ArrowRight) x = 1;
  if (keys.ArrowDown) y = 1; if (keys.ArrowUp) y = -1;
  return { roll: clamp(x, -1, 1), pitch: clamp(y, -1, 1) };   // pitch > 0 = pull up / brake
}

// ---------------- game state ----------------
let state = 'menu', time = 0, stateT = 0, shake = 0;
const P = {
  pos: new THREE.Vector3(), vel: new THREE.Vector3(), V: 0, gamma: 0, h: 0, bank: 0, aoa: 0,
  brake: 0, stallT: 0, canopyT: 0, flightT: 0, dist: 0, maxV: 0,
  score: 0, prox: 0, knapp: 0, flare: 0, open: 0, land: 0, target: 0, nearIds: new Set(), lowT: 0, cause: '',
};
let best = 0;
try { best = +localStorage.getItem('wingsuit-best') || 0; } catch (e) {}
const showBest = () => { $('best').textContent = best ? `Rekord: ${best} Punkte` : ''; };
showBest();

const hud = $('hud'), toastEl = $('toast'), hintEl = $('hint'), chuteBtn = $('chute'), vign = $('vignette');
function toast(text) { toastEl.textContent = text; toastEl.classList.remove('pop'); void toastEl.offsetWidth; toastEl.classList.add('pop'); }
function hint(text) { if (text) { hintEl.textContent = text; hintEl.classList.add('on'); } else hintEl.classList.remove('on'); }

function resetPlayer() {
  Object.assign(P, { armed: false, stall: false, cl: 0.5, gam: 0, V: 0, gamma: 0, h: 0, bank: 0, aoa: 0, brake: 0, stallT: 0, canopyT: 0, flightT: 0, dist: 0, maxV: 0,
    score: 0, prox: 0, proxScore: 0, mult: 1, highT: 0, knapp: 0, flare: 0, open: 0, land: 0, target: 0, lowT: 0, cause: '', pin: 0, slideBonus: 0 });
  P.nearIds = new Set();
  P.pos.set(0, START_Y, -1.2); P.vel.set(0, 0, 0);
  canopy.visible = false; canopy.scale.setScalar(1);
  pivot.rotation.set(-Math.PI / 2, 0, 0);    // standing
  model.position.set(0, 0, 0);
  pivot.position.set(0, 2.6, 0);
  rig.position.copy(P.pos); rig.rotation.set(0, 0, 0);
}
resetPlayer();

function jump() {
  initAudio();
  for (const gt of gates) gt.done = false;
  resetPlayer();
  stopReplay(); paused = false; REC.length = 0; EVENTS.length = 0;
  state = 'exit'; stateT = 0;
  $('menu').classList.add('hidden'); $('end').classList.add('hidden');
  hud.style.display = 'block';
  camState.init = false; camState.h = undefined;
}
$('go').addEventListener('click', jump);
$('again').addEventListener('click', jump);
chuteBtn.addEventListener('click', () => deploy());

function deploy() {
  if (state !== 'fly') return;
  const agl = P.pos.y - groundOrWater(P.pos.x, P.pos.z);
  state = 'canopy'; stateT = 0; P.canopyT = 0;
  canopy.visible = true; canopy.scale.set(0.05, 0.05, 0.05);
  chuteBtn.style.display = 'none'; hint('');
  sfx.open();
  const kmh = P.V * 3.6;
  if (kmh < 150 && P.gamma > -0.5) { P.flare = 500; toast('PERFEKTER FLARE! +500'); sfx.ding(); }
  else if (kmh < 185) { P.flare = 200; toast('Guter Flare +200'); }
  else { toast('Harte Öffnung!'); shake = 1; }
  if (agl > 45) P.open = 150;
  P.openAgl = agl;
}

function crash(cause) {
  if (state === 'crashed') return;
  state = 'crashed'; stateT = 0; P.cause = cause;
  shake = 1.5; sfx.crash();
  chuteBtn.style.display = 'none'; hint('');
  for (let i = 0; i < 60; i++) {
    spawn(P.pos.x, P.pos.y + 1, P.pos.z, P.vel.x * 0.3 + sr(-8, 8), sr(3, 14), P.vel.z * 0.3 + sr(-8, 8), sr(0.8, 1.8), sr(0.3, 1),
      pick(['#8b6b4a', '#6f8f4a', '#a08a6a', SUIT, WING]));
  }
  P.vel.multiplyScalar(0.0);
  setTimeout(() => showEnd(false), 1800);
}

function land(quality, onObstacle, slide = false) {
  state = 'landed'; stateT = 0;
  sfx.land();
  if (slide) { toast('BAUCHLANDUNG GESCHAFFT! 🤘'); sfx.win(); setTimeout(() => showEnd(true), 2400); return; }
  const dist = Math.hypot(P.pos.x - TX, P.pos.z - TZ);
  P.target = Math.round(Math.max(0, 1000 - dist * 12));
  P.land = quality === 2 ? 300 : quality === 1 ? 100 : 0;
  if (onObstacle) { P.land = 0; P.target = 0; toast(`Gelandet im ${onObstacle}! 😅`); }
  else if (dist < 5) { toast('VOLLTREFFER! 🎯'); sfx.win(); }
  else if (quality === 2) { toast('Sanfte Landung!'); sfx.ding(); }
  else if (quality === 0) toast('Autsch, harte Landung!');
  else toast('Gelandet!');
  for (let i = 0; i < 24; i++) spawn(P.pos.x, P.pos.y + 0.3, P.pos.z, sr(-4, 4), sr(1, 4), sr(-4, 4), sr(0.6, 1.2), sr(0.2, 0.5), '#b9a77a', -6);
  setTimeout(() => showEnd(true), 2400);
}

function totalScore() {
  return Math.round(P.dist / 2 + P.proxScore + P.knapp + P.flare + P.open + P.land + P.target + P.slideBonus);
}

function showEnd(landed) {
  startReplay(!landed);
  hud.style.display = 'none'; vign.style.opacity = 0;
  const total = landed ? totalScore() : 0;
  if (total > best) { best = total; try { localStorage.setItem('wingsuit-best', best); } catch (e) {} }
  $('endTitle').textContent = landed ? (total >= best && total > 0 ? 'NEUER REKORD!' : 'GELANDET!') : 'CRASH!';
  const row = (a, b) => `<div class="row"><span>${a}</span><span>${b}</span></div>`;
  const dist = Math.hypot(P.pos.x - TX, P.pos.z - TZ);
  $('res').innerHTML = landed ? [
    row('Flugzeit', P.flightT.toFixed(1) + ' s'),
    row('Strecke', Math.round(P.dist) + ' m → ' + Math.round(P.dist / 2)),
    row('Max. Speed', Math.round(P.maxV * 3.6) + ' km/h'),
    row('Proximity', Math.round(P.proxScore)),
    row('Knapp vorbei', Math.round(P.knapp)),
    P.slideBonus ? row('Bauchlandung', P.slideBonus) : '',
    row('Flare', P.flare),
    row('Öffnungshöhe', P.open ? '+' + P.open : '0'),
    row('Landung', P.land),
    row(`Ziel (${Math.round(dist)} m)`, P.target),
    `<div class="row tot"><span>Total</span><span>${total}</span></div>`,
  ].join('') : [
    row('Ursache', P.cause),
    row('Flugzeit', P.flightT.toFixed(1) + ' s'),
    row('Strecke', Math.round(P.dist) + ' m'),
    row('Max. Speed', Math.round(P.maxV * 3.6) + ' km/h'),
    `<div class="row tot"><span>Total</span><span>0</span></div>`,
  ].join('');
  $('end').classList.remove('hidden');
  showBest();
}

const KNAPP_BONUS = { Laterne: 60, Felsblock: 100, Felsturm: 150, Kirchturm: 250, Burgturm: 200, Strommast: 150, Windrad: 150, Mast: 70, Kirche: 120, Haus: 90, Scheune: 90, Heustadel: 80, Hütte: 80, Silo: 90, Burg: 120, Baum: 25, Felsen: 30 };
let toastCool = 0;
function bonus(points, label, big = true) {
  if (big) EVENTS.push({ t: P.flightT, label, pts: points });
  P.knapp += points;
  if (toastCool <= 0 || big) { toast(`${label} +${points}`); toastCool = 0.7; }
  if (big) { sfx.whoosh(); shake = Math.max(shake, 0.35); }
}
// does the path (ax,az)->(bx,bz) cross the segment (cx,cz)->(dx,dz)? returns position along the second one or -1
function segCross(ax, az, bx, bz, cx, cz, dx, dz) {
  const rx = bx - ax, rz = bz - az, sx = dx - cx, sz = dz - cz;
  const den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-9) return -1;
  const t = ((cx - ax) * sz - (cz - az) * sx) / den, u = ((cx - ax) * rz - (cz - az) * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? u : -1;
}

// ---------------- flight physics ----------------
function autopilot() {
  // used for testing (?auto): follow the valley, keep ~90 m AGL, flare & deploy near the target
  const ahead = P.pos.z > GZ0 - 300 && P.pos.z < GZ1 + 100 ? 110 : 220;
  const tz = Math.min(P.pos.z + ahead, TZ - 120), tx = tz >= TZ - 140 ? TX : autoPathX(tz);
  const dTarget = Math.hypot(P.pos.x - TX, P.pos.z - TZ);
  const desired = state === 'canopy' || dTarget < 500 ? Math.atan2(TX - P.pos.x, TZ - P.pos.z) : Math.atan2(tx - P.pos.x, tz - P.pos.z);
  let best = desired, bestCost = Infinity;
  if (state === 'fly') {
    for (let k = -8; k <= 8; k++) {
      const hh = desired + k * 0.09;
      let blocked = 0;
      for (let d = 30; d <= 190; d += 20) {
        const gx = P.pos.x + Math.sin(hh) * d, gz = P.pos.z + Math.cos(hh) * d;
        const allowed = P.pos.y - d * 0.33 + 25;
        blocked = Math.max(blocked, groundH(gx, gz) - allowed);
      }
      const cost = (blocked > 0 ? 1000 + blocked * 10 : 0) + Math.abs(k);
      if (cost < bestCost) { bestCost = cost; best = hh; }
    }
  }
  const diff = wrapAngle(best - P.h);
  const agl = P.pos.y - groundOrWater(P.pos.x, P.pos.z);
  const look = groundH(P.pos.x + Math.sin(P.h) * 80, P.pos.z + Math.cos(P.h) * 80);
  const aglAhead = P.pos.y - look;
  let pitch = clamp((46 - Math.min(agl, aglAhead)) / 40, -0.6, 0.7);
  if (!P.armed) pitch = 0;                                     // hands off during the exit
  else pitch = Math.min(pitch, (P.V * 3.6 - 150) / 40);   // a good pilot doesn't pull when slow
  if (state === 'fly' && P.pos.z > PLAIN_Z - 260) pitch = 1;
  if (state === 'canopy') pitch = agl < 7 ? 1 : 0;
  return { roll: clamp(-diff * 2.2, -1, 1), pitch };
}

function flyStep(dt, inp) {
  P.pin = lerp(P.pin || 0, inp.pitch, Math.min(1, dt * 6));
  P.bank += (inp.roll * 1.05 - P.bank) * Math.min(1, dt * 3.2);
  const wasStall = P.stall;
  const turn = aeroStep(P, inp.pitch, P.bank, dt);
  P.h = wrapAngle(P.h - turn * dt);
  P.gamma = P.gam;
  if (P.stall && !wasStall) { toast('STRÖMUNGSABRISS!'); shake = Math.max(shake, 0.5); }
  P.vel.set(Math.sin(P.h) * Math.cos(P.gamma), Math.sin(P.gamma), Math.cos(P.h) * Math.cos(P.gamma)).multiplyScalar(P.V);
  P.aoa = lerp(P.aoa, P.stall ? 0.7 : 0.05 + (P.cl - 0.5) * 0.35, dt * 4);
}

function canopyStep(dt, inp) {
  P.canopyT += dt;
  const open = smooth(0, 1.6, P.canopyT);
  canopy.scale.set(lerp(0.05, 1, open), lerp(0.05, 1, smooth(0, 0.8, P.canopyT)), lerp(0.05, 1, open));
  P.brake = lerp(P.brake, Math.max(0, inp.pitch), dt * 5);
  if (P.brake > 0.85) P.stallT += dt; else P.stallT = Math.max(0, P.stallT - dt * 2);
  const stall = P.stallT > 2.5 ? 5 : 0;
  P.h = wrapAngle(P.h - inp.roll * 0.75 * dt);
  P.bank = lerp(P.bank, inp.roll * 0.35, dt * 3);
  const fwd = 10 - 6.5 * P.brake;
  const sink = 5 - 3.2 * P.brake + Math.abs(inp.roll) * 1.6 + stall;
  const want = new THREE.Vector3(Math.sin(P.h) * fwd, -sink, Math.cos(P.h) * fwd);
  const rate = P.canopyT < 2 ? 1.2 + open * 2 : 1.6;
  P.vel.lerp(want, 1 - Math.exp(-dt * rate));
  P.V = P.vel.length();
  P.gamma = Math.atan2(P.vel.y, Math.hypot(P.vel.x, P.vel.z));
}

function step(dt) {
  stateT += dt;
  const inp = AUTO ? autopilot() : readInput();

  if (state === 'exit') {
    // little crouch then push off
    pivot.position.y = 2.6 - Math.sin(Math.min(stateT / 0.35, 1) * Math.PI) * 0.35;
    if (stateT > 0.4) {
      state = 'fly'; stateT = 0;
      P.V = 9; P.gamma = P.gam = 0.2; P.cl = 0.5; P.h = 0;
      P.pos.set(0, START_Y + 0.6, 0.4);
      sfx.whoosh();
    }
    return;
  }
  if (state === 'fly') {
    flyStep(dt, inp);
    P.flightT += dt;
  } else if (state === 'canopy') {
    canopyStep(dt, inp);
    P.flightT += dt;
  } else if (state === 'slide') {
    // sliding on the belly: friction, a little steering, dust
    P.V = Math.max(0, P.V - (7 + P.V * 0.08) * dt);
    P.h = wrapAngle(P.h - inp.roll * 0.25 * dt);
    P.gamma = 0;
    P.vel.set(Math.sin(P.h) * P.V, 0, Math.cos(P.h) * P.V);
    P.pos.addScaledVector(P.vel, dt);
    P.pos.y = groundOrWater(P.pos.x, P.pos.z);
    if (Math.random() < dt * 30 && P.V > 2) spawn(P.pos.x + sr(-1, 1), P.pos.y + 0.3, P.pos.z + sr(-1, 1), sr(-3, 3) - P.vel.x * 0.1, sr(1, 4), sr(-3, 3) - P.vel.z * 0.1, sr(0.5, 1), sr(0.3, 0.7), pick(['#b9a77a', '#8fae5a', '#cfc2a0']), -5);
    let hit = null;
    forNearObs(P.pos.x, P.pos.z, o => { if (Math.hypot(P.pos.x - o.x, P.pos.z - o.z) < o.r + 0.5 && P.pos.y < o.top) hit = o; });
    if (hit) return crash(hit.kind);
    if (isWater(P.pos.x, P.pos.z)) return crash('Ins Wasser gerutscht');
    if (P.V < 0.8) {
      P.slideBonus = 400 + Math.round(Math.max(0, 600 - Math.hypot(P.pos.x - TX, P.pos.z - TZ) * 6));
      return land(1, null, true);
    }
    return;
  } else return;

  const prevX = P.pos.x, prevZ = P.pos.z;
  P.pos.addScaledVector(P.vel, dt);
  P.dist += Math.hypot(P.pos.x - prevX, P.pos.z - prevZ);
  P.maxV = Math.max(P.maxV, P.V);

  const g = groundOrWater(P.pos.x, P.pos.z);
  const agl = P.pos.y - g;
  const overWater = isWater(P.pos.x, P.pos.z);
  if (state === 'fly') recordSample(agl);

  // obstacles
  let hitOb = null;
  if (agl < 45) {
    forNearObs(P.pos.x, P.pos.z, o => {
      const d = Math.hypot(P.pos.x - o.x, P.pos.z - o.z);
      if (d < o.r + 0.6 && P.pos.y < o.top) hitOb = o;
      else if (state === 'fly' && d < o.r + 7 && P.pos.y < o.top + 6 && !P.nearIds.has(o.id)) {
        P.nearIds.add(o.id);
        bonus(KNAPP_BONUS[o.kind] || 50, `KNAPP! ${o.kind}`, o.kind !== 'Baum');
      }
    });
  }

  // landmark boxes (bridge, rock arch) and fly-through gates
  let hitBox = null;
  for (const b of boxes) {
    if (Math.abs(P.pos.x - b.x) > 150 || Math.abs(P.pos.z - b.z) > 150) continue;
    const [lx, lz] = toLocal(b, P.pos.x, P.pos.z);
    if (Math.abs(lx) < b.hx + 0.8 && Math.abs(lz) < b.hz + 0.8 && Math.abs(P.pos.y - b.y) < b.hy + 0.8) hitBox = b;
  }
  // fences and wires: test whether this frame's path crossed one
  let hitLine = null;
  const pminx = Math.min(prevX, P.pos.x) - 1, pmaxx = Math.max(prevX, P.pos.x) + 1, pminz = Math.min(prevZ, P.pos.z) - 1, pmaxz = Math.max(prevZ, P.pos.z) + 1;
  if (agl < 50) {
    for (const f of fences) {
      if (f.maxx < pminx || f.minx > pmaxx || f.maxz < pminz || f.minz > pmaxz) continue;
      const u = segCross(prevX, prevZ, P.pos.x, P.pos.z, f.ax, f.az, f.bx, f.bz);
      if (u < 0) continue;
      const top = lerp(f.ay, f.by, u) + 1.4;
      if (P.pos.y < top + 0.3) hitLine = 'Zaun';
      else if (state === 'fly' && P.pos.y - top < 6 && !P.nearIds.has('f' + f.pid)) { P.nearIds.add('f' + f.pid); bonus(60, 'KNAPP ÜBER DEN ZAUN!'); }
    }
  }
  for (const w of wires) {
    if (w.maxx < pminx || w.minx > pmaxx || w.maxz < pminz || w.minz > pmaxz) continue;
    const u = segCross(prevX, prevZ, P.pos.x, P.pos.z, w.ax, w.az, w.bx, w.bz);
    if (u < 0) continue;
    const wy = lerp(w.ay, w.by, u) - w.sag * 4 * u * (1 - u);
    const dy = P.pos.y - wy;
    if (Math.abs(dy) < 1.4) hitLine = 'Stromleitung';
    else if (state === 'fly' && !P.nearIds.has(w.key)) {
      if (dy < 0) { P.nearIds.add(w.key); bonus(200, 'UNTER DER LEITUNG DURCH!'); }
      else if (dy < 10) { P.nearIds.add(w.key); bonus(80, 'KNAPP ÜBER DER LEITUNG!'); }
    }
  }

  // traffic
  if (agl < 30) {
    for (let i = 0; i < traffic.length; i++) {
      const t = traffic[i];
      const d = Math.hypot(P.pos.x - t.x, P.pos.z - t.z);
      if (d > 14) continue;
      const top = t.y + (t.bus ? 3.2 : 1.8), r = t.bus ? 5 : 2.4;
      if (d < r && P.pos.y < top) hitLine = t.bus ? 'Bus' : 'Auto';
      else if (state === 'fly' && d < r + 6 && P.pos.y < top + 7 && !P.nearIds.has('c' + i)) { P.nearIds.add('c' + i); bonus(t.bus ? 250 : 150, t.bus ? 'KNAPP ÜBER DEN BUS!' : 'KNAPP ÜBERS AUTO!'); }
    }
  }

  if (state === 'fly') {
    for (const gt of gates) {
      if (gt.done || Math.abs(P.pos.x - gt.x) > 150 || Math.abs(P.pos.z - gt.z) > 150) continue;
      const lz0 = toLocal(gt, prevX, prevZ)[1], [lx, lz] = toLocal(gt, P.pos.x, P.pos.z);
      if (lz0 < 0 !== lz < 0 && Math.abs(lx) < gt.hw && P.pos.y > gt.y0 && P.pos.y < gt.y1) {
        gt.done = true; bonus(gt.bonus, gt.label); sfx.ding(); shake = Math.max(shake, 0.6);
      }
    }
  }

  if (state === 'fly') {
    if (agl < 0.6) {
      if (!overWater && P.gamma > -0.33 && P.V < 58 && slopeAt(P.pos.x, P.pos.z) < 0.3 && !hitOb) {
        state = 'slide'; stateT = 0; P.pos.y = g; P.slideV = P.V;
        chuteBtn.style.display = 'none'; hint(''); toast('BAUCHLANDUNG!'); sfx.land(); shake = 0.6;
        return;
      }
      return crash(overWater ? (inSea(P.pos.x, P.pos.z) ? 'Ab ins Meer' : inLake(P.pos.x, P.pos.z) ? 'Ab in den See' : 'Ab in den Fluss') : 'Boden');
    }
    if (hitOb) return crash(hitOb.kind);
    if (hitBox) return crash(hitBox.kind);
    if (hitLine) return crash(hitLine);
    // proximity score: the lower and faster, the more; staying low raises the multiplier (up to x5)
    if (agl < 40) {
      const k = (40 - agl) / 40;
      P.proxScore += dt * k * k * 260 * (P.V / 55) * P.mult;
      if (agl < 22) {
        P.lowT += dt;
        const m = Math.min(5, 1 + Math.floor(P.lowT / 3));
        if (m > P.mult) { P.mult = m; toast(`MULTI x${m}!`); sfx.ding(); }
      }
      P.highT = 0;
    } else {
      P.highT = (P.highT || 0) + dt;
      if (P.highT > 1.2 && P.mult > 1) { P.mult = 1; P.lowT = 0; toast('Multi verloren'); }
    }
    // UI prompts
    chuteBtn.style.display = P.flightT > 4 ? 'block' : 'none';
    const late = P.pos.z > PLAIN_Z - 250;
    chuteBtn.classList.toggle('urgent', late && P.V * 3.6 < 130);
    if (P.stall && !late) hint('⚠️ STRÖMUNGSABRISS – nicht ziehen!');
    else if (late && agl < 260) hint('⬇️ Jetzt hochziehen (Flare), dann 🪂');
    else hint('');
    if (AUTO && P.V * 3.6 < 148 && P.flightT > 5 && P.pos.z > PLAIN_Z - 400) deploy();
  } else if (state === 'canopy') {
    if (agl < 0.4) {
      P.pos.y = g;
      if (overWater) return crash(inLake(P.pos.x, P.pos.z) ? 'Wasserlandung im See' : 'Wasserlandung im Fluss');
      if (P.canopyT < 1.4 && P.vel.length() > 14) return crash('Zu spät gezogen');
      const vs = -P.vel.y, hs = Math.hypot(P.vel.x, P.vel.z);
      return land(vs < 2.6 && hs < 7.5 ? 2 : vs < 4.6 ? 1 : 0, hitOb ? hitOb.kind : null);
    }
    if (hitOb && P.pos.y < hitOb.top - 1) { P.pos.y = hitOb.top; return land(0, hitOb.kind); }
    if (hitBox) return crash(hitBox.kind);
    if (hitLine) return crash(hitLine);
    if (agl < 12) hint('⬇️ Jetzt bremsen!'); else hint('');
  }
}

// ---------------- visuals of the flier ----------------
function updateFlierVisual(dt) {
  rig.position.copy(P.pos);
  rig.rotation.y = P.h;
  pivot.rotation.order = 'YXZ';
  if (state === 'fly' || state === 'slide' || (state === 'crashed' && P.canopyT === 0)) {
    const sliding = state === 'slide';
    const pitch = sliding ? 0.05 : P.gamma + P.aoa;
    pivot.rotation.x = lerp(pivot.rotation.x, -pitch, Math.min(1, dt * 8));
    pivot.rotation.z = lerp(pivot.rotation.z, sliding ? Math.sin(time * 9) * 0.05 : P.bank, Math.min(1, dt * 8));
    pivot.position.y = lerp(pivot.position.y, sliding ? 0.35 : 0, Math.min(1, dt * 3));
    const p = P.pin || 0, turn = P.bank / 1.05;
    const sweep = sliding ? -0.7 : P.stall ? 0.35 + Math.sin(time * 11) * 0.15 : 0.08 + (p > 0 ? p * 0.32 : p * 0.5);
    P.sweep = lerp(P.sweep ?? sweep, sweep, Math.min(1, dt * 7));
    const legSpread = sliding ? 0.1 : 0.2 + Math.max(0, p) * 0.08 - Math.max(0, -p) * 0.06 + (P.stall ? 0.08 : 0);
    const flutter = sliding ? 0.004 : 0.01 * clamp(P.V / 60, 0, 1.5) + (P.stall ? 0.03 : 0);
    poseFlier(P.sweep, legSpread, turn, flutter, false);
    flier.head.rotation.set(-p * 0.25, -turn * 0.45, 0);
    model.rotation.y = lerp(model.rotation.y, -turn * 0.12, Math.min(1, dt * 5));
    model.rotation.z = Math.sin(time * 2.3) * 0.025 * (sliding ? 0 : 1);
  } else if (state === 'canopy' || state === 'landed') {
    const hang = state === 'landed' ? -Math.PI / 2 : -Math.PI / 2 + 0.15;
    pivot.rotation.x = lerp(pivot.rotation.x, hang, Math.min(1, dt * 4));
    pivot.rotation.z = lerp(pivot.rotation.z, P.bank, Math.min(1, dt * 4));
    pivot.position.y = lerp(pivot.position.y, 2.6, Math.min(1, dt * 3));
    model.rotation.set(0, 0, 0);
    poseFlier(0, 0, 0, 0, true);
    canopy.rotation.z = P.bank * 0.6;
    canopy.rotation.x = -P.brake * 0.25;
    if (state === 'landed') {
      canopy.scale.y = lerp(canopy.scale.y, 0.15, dt * 2);
      canopy.position.y = lerp(canopy.position.y, 1, dt * 1.5);
      canopy.position.z = lerp(canopy.position.z, -5, dt * 1.5);
    }
  } else {
    poseFlier(0, 0, 0, 0, true);
  }
}

// ---------------- camera ----------------
const camState = { pos: new THREE.Vector3(), look: new THREE.Vector3(), init: false, fov: 75, roll: 0 };
const _v = new THREE.Vector3(), _w = new THREE.Vector3();
let camOverride = null;
function updateCamera(dt) {
  if (camOverride) { camera.position.set(...camOverride[0]); camera.lookAt(...camOverride[1]); camera.fov = 60; camera.updateProjectionMatrix(); camera.userData.sky.position.copy(camera.position); return; }
  let want, look, k = 5;
  if (state === 'menu' || state === 'exit') {
    const a = Math.sin(time * 0.15) * 0.5;
    want = _v.set(Math.sin(a) * 6 - 3, START_Y + 6, -Math.cos(a) * 6 - 10);
    look = _w.set(0, START_Y - 170, 420);
    k = 3;
  } else if (state === 'fly' || state === 'slide') {
    // camera rides close behind the flier: only its direction is smoothed, so the flier never runs away
    if (camState.h === undefined) { camState.h = P.h; camState.g = P.gamma; }
    camState.h += wrapAngle(P.h - camState.h) * (1 - Math.exp(-dt * 4));
    camState.g = lerp(camState.g, Math.max(P.gamma, -0.9), 1 - Math.exp(-dt * 4));
    const ch = Math.cos(camState.g);
    const dx = Math.sin(camState.h) * ch, dy = Math.sin(camState.g), dz = Math.cos(camState.h) * ch;
    const back = 4.6 + P.V * 0.012;
    want = _v.set(P.pos.x - dx * back, P.pos.y - dy * back + 2.0, P.pos.z - dz * back);
    look = _w.set(P.pos.x + dx * 16, P.pos.y + dy * 16 - 0.6, P.pos.z + dz * 16);
    k = 16;
  } else if (state === 'canopy') {
    const fx = Math.sin(P.h), fz = Math.cos(P.h);
    want = _v.set(P.pos.x - fx * 17, P.pos.y + 5, P.pos.z - fz * 17);
    look = _w.set(P.pos.x + fx * 22, P.pos.y - 8, P.pos.z + fz * 22);
    k = 3;
  } else {
    const a = time * 0.3;
    want = _v.set(P.pos.x + Math.sin(a) * 14, P.pos.y + 6, P.pos.z + Math.cos(a) * 14);
    look = _w.set(P.pos.x, P.pos.y + 1.5, P.pos.z);
    k = 2;
  }
  if (!camState.init) { camState.pos.copy(want); camState.look.copy(look); camState.init = true; }
  camState.pos.lerp(want, 1 - Math.exp(-dt * k));
  camState.look.lerp(look, 1 - Math.exp(-dt * k * 1.5));
  const gmin = groundOrWater(camState.pos.x, camState.pos.z) + 1.5;
  if (camState.pos.y < gmin) camState.pos.y = gmin;
  camera.position.copy(camState.pos);
  // keep the flier in sight: if terrain sits between camera and flier, lift the camera
  if (state === 'fly' || state === 'canopy' || state === 'slide') {
    let need = 0;
    for (let k2 = 1; k2 < 8; k2++) {
      const t = k2 / 8;
      const x = lerp(camera.position.x, P.pos.x, t), z = lerp(camera.position.z, P.pos.z, t), y = lerp(camera.position.y, P.pos.y, t);
      const block = groundOrWater(x, z) + 1.2 - y;
      if (block > 0) need = Math.max(need, block / (1 - t));
    }
    camState.lift = need > (camState.lift || 0) ? need : lerp(camState.lift || 0, need, 1 - Math.exp(-dt * 2));
    camera.position.y += camState.lift;
  } else camState.lift = 0;
  if (shake > 0) {
    camera.position.x += sr(-1, 1) * shake * 0.5; camera.position.y += sr(-1, 1) * shake * 0.5;
    shake = Math.max(0, shake - dt * 1.5);
  }
  camera.lookAt(camState.look);
  camState.roll = lerp(camState.roll, state === 'fly' ? P.bank * 0.22 : 0, Math.min(1, dt * 4));
  camera.rotateZ(-camState.roll);
  const base = camera.userData.base;
  const fov = state === 'fly' ? base + clamp((P.V - 40) / 40, 0, 1) * 10 : base;
  camState.fov = lerp(camState.fov, fov, Math.min(1, dt * 3));
  camera.fov = camState.fov; camera.updateProjectionMatrix();
  camera.userData.sky.position.copy(camera.position);
}

// ---------------- HUD ----------------
const totalB = $('total').querySelector('b'), navI = $('nav').querySelector('i'), navS = $('nav').querySelector('span');
const H = { agl: $('sAgl'), prox: $('proxScore'), multi: $('proxMulti'), fill: $('proxFill'), spd: $('sSpd') };
let hudT = 0;
function updateHud(dt) {
  hudT -= dt; if (hudT > 0) return; hudT = 0.08;
  const agl = Math.max(0, P.pos.y - groundOrWater(P.pos.x, P.pos.z));
  H.agl.textContent = Math.round(agl);
  H.spd.textContent = Math.round(P.V * 3.6);
  H.prox.textContent = Math.round(P.proxScore).toLocaleString('de-CH');
  H.multi.textContent = 'x' + P.mult;
  H.multi.style.opacity = P.mult > 1 ? 1 : 0.45;
  const lvl = state === 'fly' ? clamp((40 - agl) / 36, 0, 1) : 0;
  H.fill.style.width = (lvl * 100).toFixed(0) + '%';
  if (state === 'fly' || state === 'canopy' || state === 'slide') totalB.textContent = totalScore().toLocaleString('de-CH');
  const dx = TX - P.pos.x, dz = TZ - P.pos.z;
  const bearing = wrapAngle(Math.atan2(dx, dz) - P.h);
  navI.style.transform = `rotate(${-bearing}rad)`;
  const d = Math.hypot(dx, dz);
  navS.textContent = d > 1000 ? (d / 1000).toFixed(1) + ' km' : Math.round(d) + ' m';
  vign.style.opacity = (state === 'fly' ? clamp((10 - agl) / 9, 0, 1) * 0.6 : 0).toFixed(2);
}

// ---------------- replay montage ----------------
// Every frame of the flight is recorded; afterwards the closest passes are shown as short
// clips, each from a randomly chosen camera (chase, side, front, helmet, fixed, ground, far, orbit),
// in real time or slow motion. A crash is always the last clip, in slow motion.
const REC = [], EVENTS = [];
let paused = false;
function recordSample(agl) {
  REC.push({ t: P.flightT, x: P.pos.x, y: P.pos.y, z: P.pos.z, h: P.h, g: P.gamma, b: P.bank, pin: P.pin || 0, st: !!P.stall, aoa: P.aoa, agl, V: P.V });
}
function sampleAt(t, out) {
  let lo = 0, hi = REC.length - 1;
  if (t <= REC[0].t) return Object.assign(out, REC[0]);
  if (t >= REC[hi].t) return Object.assign(out, REC[hi]);
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (REC[m].t <= t) lo = m; else hi = m; }
  const a = REC[lo], b = REC[hi], f = (t - a.t) / Math.max(1e-6, b.t - a.t);
  out.t = t; out.st = a.st;
  for (const k of ['x', 'y', 'z', 'g', 'b', 'pin', 'aoa', 'agl', 'V']) out[k] = lerp(a[k], b[k], f);
  out.h = a.h + wrapAngle(b.h - a.h) * f;
  return out;
}
const CAM_MODES = ['chase', 'side', 'front', 'helmet', 'fixed', 'ground', 'far', 'orbit'];
const MODE_NAMES = { chase: 'Verfolger', side: 'Seite', front: 'Front', helmet: 'Helm-Cam', fixed: 'Fix', ground: 'Boden-Cam', far: 'Tele', orbit: 'Orbit' };
function buildClips(crashed) {
  if (REC.length < 40) return [];
  const t0 = REC[0].t, tEnd = REC[REC.length - 1].t;
  const cands = EVENTS.map(e => ({ t: e.t, w: 2 + e.pts / 120, label: e.label }));
  for (let i = 20; i < REC.length - 20; i += 4) {
    const a = REC[i];
    if (a.agl > 14) continue;
    let isMin = true;
    for (let k = i - 20; k <= i + 20 && isMin; k += 2) if (REC[k].agl < a.agl) isMin = false;
    if (isMin) cands.push({ t: a.t, w: (14 - a.agl) / 3 * (a.V / 55), label: `${Math.round(a.agl * 10) / 10} m über Grund` });
  }
  cands.sort((a, b) => b.w - a.w);
  const picked = [];
  for (const c of cands) {
    if (picked.length >= (crashed ? 4 : 5)) break;
    if (crashed && c.t > tEnd - 4) continue;
    if (picked.some(p => Math.abs(p.t - c.t) < 3.5)) continue;
    picked.push(c);
  }
  if (picked.length < 2) for (let k = 1; k <= 3; k++) { const t = lerp(t0, tEnd, k / 4); if (!picked.some(p => Math.abs(p.t - t) < 3)) picked.push({ t, label: 'Flug' }); }
  picked.sort((a, b) => a.t - b.t);
  const clips = picked.map(c => ({ key: c.t, start: Math.max(t0, c.t - 1.9), end: Math.min(tEnd, c.t + 1.3), label: c.label, speed: srand() < 0.45 ? 0.4 : 1 }));
  if (crashed) clips.push({ key: tEnd, start: Math.max(t0, tEnd - 2.6), end: tEnd, label: 'CRASH: ' + P.cause, speed: 0.3, crash: true });
  let prev = '';
  for (const c of clips) {
    const pool = CAM_MODES.filter(m => m !== prev && !(c.crash && (m === 'helmet' || m === 'front')));
    c.mode = pick(pool); prev = c.mode;
    c.side = srand() < 0.5 ? -1 : 1; c.r = [srand(), srand(), srand()];
  }
  return clips;
}
const replay = { active: false, clips: [], i: 0, t: 0, pos: new THREE.Vector3(), blur: 0, cur: {}, fixed: new THREE.Vector3() };
const replayLabel = $('replayLabel');
function startReplay(crashed) {
  replay.clips = buildClips(crashed);
  if (!replay.clips.length) return;
  replay.active = true; replay.i = 0;
  beginClip();
}
function stopReplay() { replay.active = false; replayLabel.style.display = 'none'; camera.up.set(0, 1, 0); }
function beginClip() {
  const c = replay.clips[replay.i];
  replay.t = c.start;
  const k = sampleAt(c.key, {});
  const fx = Math.sin(k.h), fz = Math.cos(k.h), rx = -fz, rz = fx;
  // fixed camera positions are chosen once, around the key moment
  if (c.mode === 'fixed') replay.fixed.set(k.x + rx * c.side * (10 + c.r[0] * 14) + fx * (25 + c.r[1] * 20), 0, k.z + rz * c.side * (10 + c.r[0] * 14) + fz * (25 + c.r[1] * 20));
  if (c.mode === 'ground') replay.fixed.set(k.x + fx * (18 + c.r[1] * 10) + rx * c.side * 2, 0, k.z + fz * (18 + c.r[1] * 10) + rz * c.side * 2);
  if (c.mode === 'far') replay.fixed.set(k.x + rx * c.side * (70 + c.r[0] * 50) + fx * 30, 0, k.z + rz * c.side * (70 + c.r[0] * 50) + fz * 30);
  if (['fixed', 'ground', 'far'].includes(c.mode)) {
    const gy = groundOrWater(replay.fixed.x, replay.fixed.z);
    replay.fixed.y = c.mode === 'ground' ? gy + 1.4 : c.mode === 'far' ? Math.max(gy + 8, k.y + 15 + c.r[2] * 20) : Math.max(gy + 2.5, k.y + (c.r[2] - 0.3) * 8);
  }
  replayLabel.innerHTML = `<b>▶ REPLAY</b> ${c.label} · ${MODE_NAMES[c.mode]}${c.speed < 1 ? ' · Zeitlupe' : ''}`;
  replayLabel.style.display = 'block';
  camState.init = false;
}
function applyPose(a) {
  rig.position.set(a.x, a.y, a.z); rig.rotation.y = a.h;
  pivot.rotation.order = 'YXZ';
  pivot.rotation.x = -(a.g + a.aoa); pivot.rotation.z = a.b; pivot.position.y = 0;
  const p = a.pin, turn = a.b / 1.05;
  const sweep = a.st ? 0.35 + Math.sin(time * 11) * 0.15 : 0.08 + (p > 0 ? p * 0.32 : p * 0.5);
  const legSpread = 0.2 + Math.max(0, p) * 0.08 - Math.max(0, -p) * 0.06 + (a.st ? 0.08 : 0);
  poseFlier(sweep, legSpread, turn, 0.01 * clamp(a.V / 60, 0, 1.5), false);
  flier.head.rotation.set(-p * 0.25, -turn * 0.45, 0);
  model.rotation.set(0, -turn * 0.12, 0);
  canopy.visible = false;
}
const _rc = new THREE.Vector3(), _rl = new THREE.Vector3();
function replayUpdate(dt) {
  let c = replay.clips[replay.i];
  replay.t += dt * c.speed;
  if (replay.t >= c.end) {
    if (c.crash) {
      const a = REC[REC.length - 1];
      for (let i = 0; i < 40; i++) spawn(a.x, a.y + 1, a.z, sr(-8, 8), sr(3, 12), sr(-8, 8), sr(0.8, 1.6), sr(0.3, 0.9), pick(['#8b6b4a', '#6f8f4a', '#a08a6a', SUIT, WING]));
      shake = 0.8;
    }
    replay.i = (replay.i + 1) % replay.clips.length;
    beginClip();
    c = replay.clips[replay.i];
  }
  const a = sampleAt(replay.t, replay.cur);
  applyPose(a);
  replay.pos.set(a.x, a.y, a.z);
  const cg = Math.cos(a.g), fx = Math.sin(a.h) * cg, fy = Math.sin(a.g), fz = Math.cos(a.h) * cg, rx = -Math.cos(a.h), rz = Math.sin(a.h);
  const u = (replay.t - c.start) / Math.max(0.01, c.end - c.start);
  let fov = 55, roll = 0;
  _rl.set(a.x, a.y + 0.3, a.z);
  switch (c.mode) {
    case 'chase': _rc.set(a.x - fx * 6, a.y - fy * 6 + 2.2, a.z - fz * 6); _rl.set(a.x + fx * 12, a.y + fy * 12, a.z + fz * 12); fov = 70; break;
    case 'side': _rc.set(a.x + rx * c.side * 6 - fx * (1 + u * 2), a.y + 1.2, a.z + rz * c.side * 6 - fz * (1 + u * 2)); fov = 60; break;
    case 'front': _rc.set(a.x + fx * 7 + rx * c.side * 1.5, a.y + fy * 7 + 0.9, a.z + fz * 7 + rz * c.side * 1.5); fov = 62; break;
    case 'helmet': _rc.set(a.x + fx * 1.75, a.y + fy * 1.75 + 0.35, a.z + fz * 1.75); _rl.set(a.x + fx * 40, a.y + fy * 40 + 0.5, a.z + fz * 40); fov = 82; roll = a.b * 0.8; break;
    case 'orbit': { const ang = a.h + Math.PI * (0.25 + u * 0.9) * c.side; _rc.set(a.x + Math.sin(ang) * 8, a.y + 2.5, a.z + Math.cos(ang) * 8); fov = 58; break; }
    case 'far': _rc.copy(replay.fixed); fov = 18; break;
    case 'ground': _rc.copy(replay.fixed); fov = 75; break;
    default: _rc.copy(replay.fixed); fov = 45;
  }
  _rc.y = Math.max(_rc.y, groundOrWater(_rc.x, _rc.z) + 1.2);
  camera.position.copy(_rc);
  if (shake > 0) { camera.position.x += sr(-1, 1) * shake * 0.4; camera.position.y += sr(-1, 1) * shake * 0.4; shake = Math.max(0, shake - dt * 1.5); }
  camera.up.set(0, 1, 0);
  camera.lookAt(_rl);
  if (roll) camera.rotateZ(-roll);
  camera.fov = fov; camera.updateProjectionMatrix();
  camera.userData.sky.position.copy(camera.position);
  replay.blur = c.speed < 1 ? 0 : (c.mode === 'chase' || c.mode === 'helmet' ? 0.6 : 0.15) * clamp((a.V * 3.6 - 120) / 160, 0, 1);
}
// pause during the flight: shows the montage of the flight so far
function pauseGame() {
  if (state !== 'fly' || paused) return;
  paused = true;
  hud.style.display = 'none'; chuteBtn.style.display = 'none';
  $('pause').classList.remove('hidden');
  startReplay(false);
}
function resumeGame() {
  if (!paused) return;
  stopReplay();
  paused = false;
  $('pause').classList.add('hidden');
  hud.style.display = 'block';
  camState.init = false; camState.h = undefined;
  last = performance.now();
}
$('pauseBtn').addEventListener('click', e => { e.stopPropagation(); pauseGame(); });
$('resume').addEventListener('click', resumeGame);
$('restart').addEventListener('click', () => { paused = false; $('pause').classList.add('hidden'); jump(); });
window.addEventListener('keydown', e => { if (e.key === 'p' || e.key === 'Escape') paused ? resumeGame() : pauseGame(); });

// ---------------- main loop ----------------
let last = performance.now();
let sprayT = 0;
const _proj = new THREE.Vector3(), _ctr = new THREE.Vector2();
function frame(now) {
  const dt = Math.min((now - last) / 1000, 1 / 20);
  last = now; time += dt;
  toastCool -= dt;

  if (!window.__pause && !paused) step(dt);
  if (replay.active) replayUpdate(dt);
  else { updateFlierVisual(dt); updateCamera(dt); }
  if (state !== 'menu' && !paused) updateHud(dt);
  updateParticles(dt);

  const flyIntensity = state === 'fly' ? clamp((P.V - 35) / 35, 0, 1) * 0.7 + clamp((40 - (P.pos.y - groundOrWater(P.pos.x, P.pos.z))) / 40, 0, 1) * 0.5 : 0;
  treeTime.value = time;
  {
    const fx = Math.sin(P.h), fz = Math.cos(P.h);
    grass.update(camera.position.x + fx * 55, camera.position.z + fz * 55, time);
  }
  for (const r of rotors) r.rotation.z += dt * 1.2;
  waterTime.value = time;
  updateTraffic(dt);
  for (let i = 0; i < flags.length; i++) flags[i].rotation.y = Math.sin(time * 4 + i) * 0.35;
  sprayT -= dt;
  if (sprayT <= 0) {
    sprayT = 0.05;
    for (const f of falls) {
      if (Math.abs(f.z - P.pos.z) > 450 || Math.abs(f.x - P.pos.x) > 450) continue;
      spawn(f.x + sr(-10, 10), f.y + 0.5, f.z + sr(0, 8), sr(-3, 3), sr(4, 9), sr(-1, 4), sr(0.6, 1.1), sr(0.6, 1.4), pick(['#ffffff', '#e6f9ff']), -7);
    }
  }
  camera.userData.flag.rotation.y = Math.sin(time * 3) * 0.3;

  if (ac) {
    const t = ac.currentTime;
    const v = replay.active ? (replay.cur.V || 0) * 0.7 : paused ? 0 : state === 'fly' ? P.V : state === 'canopy' ? P.V * 0.6 : 0;
    windFilter.frequency.setTargetAtTime(250 + v * 18, t, 0.1);
    windGain.gain.setTargetAtTime(Math.min(0.9, v * 0.008 + flyIntensity * 0.35), t, 0.1);
  }

  sun.position.set(P.pos.x + SUN_OFF.x, P.pos.y + SUN_OFF.y, P.pos.z + SUN_OFF.z);
  sun.target.position.copy(P.pos);

  camera.userData.sky.position.copy(camera.position);
  camera.userData.sky.material.uniforms.uTime.value = time;
  _proj.copy(replay.active ? replay.pos : P.pos).project(camera);
  const blur = state === 'fly' && !camOverride ? clamp((P.V * 3.6 - 120) / 160, 0, 1) * (0.55 + 0.45 * clamp((30 - (P.pos.y - groundOrWater(P.pos.x, P.pos.z))) / 25, 0, 1)) : 0;
  post.render(scene, camera, { blur: replay.active ? replay.blur : blur, time, center: _ctr.set(_proj.x * 0.5 + 0.5, _proj.y * 0.5 + 0.5), exposure: 1.0 });
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

if (params.has('debug')) window.__game = { P, get state() { return state; }, groundH, TX, TZ, HX, HZ, riverX, riverYAt, meander, CASTLE, ARCH, BRIDGE_Z, BX, falls, wires, fences, gorgeX, PINS, BLOCKS, HWY, traffic, SEA_Y, RIDGE_Z, NOTCH_X, ridgeZ, CLIFFS, profileH, setCam: (p, l) => { camOverride = p ? [p, l] : null; } };
document.addEventListener('visibilitychange', () => { if (ac) document.hidden ? ac.suspend() : ac.resume(); });

