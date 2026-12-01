import * as THREE from './vendor/three.module.min.js';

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
const X0 = -1500, X1 = 1500, Z0 = -500, Z1 = 4000, CS = 20;
const NX = (X1 - X0) / CS, NZ = (Z1 - Z0) / CS;
const START_Y = 1150;

const meander = z => (150 * Math.sin(z / 620) + 70 * Math.sin(z / 260 + 1.3)) * smooth(0, 600, z);
const valleyW = z => 110 + 520 * smooth(1900, 2800, z);
const wallH = z => 420 * (1 - smooth(2200, 3100, z)) + 140;
function floorH(z) {
  if (z < -25) return START_Y + (z + 25) * 0.7;
  if (z <= 0) return START_Y;
  return 18 + 582 * (1 - smooth(350, 2600, z)) + 550 * Math.exp(-z / 60);
}

const TZ = 2800, TX = meander(TZ);                 // landing target
const VX = TX - 240, VZ = 3050;                    // village
const LX = TX + 310, LZ = 3260, LR = 105;          // lake
let WATER_Y = 0;
const FARMS = [[TX + 290, 2660], [TX - 420, 2760], [TX + 150, 3500], [TX - 330, 3440], [TX + 430, 2980]];
const ROADS = [
  [[VX, VZ], [TX - 60, TZ + 50], [TX + 290, 2660]],
  [[VX, VZ], [VX + 50, 3480], [TX + 150, 3500]],
  [[VX, VZ], [TX - 420, 2760]],
  [[VX, VZ], [VX - 40, 3440], [TX - 330, 3440]],
];
function distSeg(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const t = clamp(((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz), 0, 1);
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
}
function roadDist(x, z) {
  let d = Infinity;
  for (const r of ROADS) for (let i = 0; i < r.length - 1; i++) d = Math.min(d, distSeg(x, z, r[i][0], r[i][1], r[i + 1][0], r[i + 1][1]));
  return d;
}
function inPlain(x, z) { return z > 2550 && Math.abs(x - meander(z)) < valleyW(z) - 40; }
function fieldId(x, z) {
  const a = 0.35, u = x * Math.cos(a) + z * Math.sin(a), v = -x * Math.sin(a) + z * Math.cos(a);
  const fu = Math.floor(u / 75), fv = Math.floor(v / 120);
  const r = hash2(fu + 1000, fv - 300);
  return r < 0.38 ? -1 : Math.floor(r * 1000);
}
const nearSpecial = (x, z) =>
  Math.hypot(x - TX, z - TZ) < 75 || Math.hypot(x - VX, z - VZ) < 140 || Math.hypot(x - LX, z - LZ) < LR + 25 ||
  FARMS.some(([fx, fz]) => Math.hypot(x - fx, z - fz) < 40);

function rawHeight(x, z, lake = true) {
  const m = meander(z), d = Math.abs(x - m);
  const W = valleyW(z);
  let h = floorH(z);
  h += d < W ? (d / W) ** 2 * 30 : 30;
  h += smooth(W, W + 260, d) * wallH(z) + Math.max(0, d - W - 260) * 0.55;
  const flat = smooth(2450, 2750, z) * (1 - smooth(W * 0.75, W, d));
  const calm = smooth(25, 140, Math.hypot(x, z));
  const amp = (30 + 110 * smooth(W * 0.8, W + 200, d)) * (1 - 0.9 * flat) * calm;
  h += fbm(x * 0.0035, z * 0.0035) * amp;
  h += fbm(x * 0.018 + 31, z * 0.018 - 7, 3) * (8 * (1 - flat) + 1.2) * calm;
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
const inLake = (x, z) => Math.hypot(x - LX, z - LZ) < LR + 60;
const groundOrWater = (x, z) => inLake(x, z) ? Math.max(groundH(x, z), WATER_Y) : groundH(x, z);
const isWater = (x, z) => inLake(x, z) && groundH(x, z) < WATER_Y;
function slopeAt(x, z) {
  const e = 4;
  return Math.hypot(groundH(x + e, z) - groundH(x - e, z), groundH(x, z + e) - groundH(x, z - e)) / (2 * e);
}

// ---------------- renderer ----------------
const canvas = $('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;

const scene = new THREE.Scene();
const FOG = new THREE.Color('#c9e4f4');
scene.fog = new THREE.Fog(FOG, 500, 3600);
scene.background = FOG;
const camera = new THREE.PerspectiveCamera(70, 1, 0.3, 8000);
scene.add(camera);
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.userData.base = w < h ? 76 : 62;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

scene.add(new THREE.HemisphereLight('#e2f2ff', '#6f8550', 1.05));
const sun = new THREE.DirectionalLight('#fff0d6', 2.1);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
Object.assign(sun.shadow.camera, { left: -60, right: 60, top: 60, bottom: -60, near: 1, far: 900 });
sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.4;
scene.add(sun, sun.target);
const SUN_OFF = new THREE.Vector3(-160, 380, -220);

// sky dome
{
  const g = new THREE.SphereGeometry(7000, 24, 16);
  const col = [], c = new THREE.Color(), top = new THREE.Color('#3f8fd8'), hor = new THREE.Color('#cfe8f7');
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) { const t = clamp(pos.getY(i) / 7000, 0, 1); c.copy(hor).lerp(top, Math.pow(t, 0.6)); col.push(c.r, c.g, c.b); }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const sky = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
  sky.renderOrder = -1;
  scene.add(sky);
  camera.userData.sky = sky;
}

// ---------------- terrain mesh ----------------
const C = hex => new THREE.Color(hex);
const PAL = {
  snow: C('#f3f6f9'), snow2: C('#e3e9f0'), rock: C('#8b857e'), rock2: C('#77716b'), alpine: C('#98b067'),
  forest: C('#5d8f3f'), forest2: C('#6a9c47'), meadow: C('#80b54b'), meadow2: C('#8cc056'),
  sand: C('#d8c993'), road: C('#b9996a'), target: C('#a6d46a'),
};
const FIELD_COLS = ['#e2c25a', '#d6ad48', '#a97c4c', '#8fc35a', '#6fae3f', '#c9d46a', '#b8d86a'].map(C);

function terrainColor(cx, cz, h, ny, out) {
  const j = 0.94 + hash2(Math.floor(cx * 3.1), Math.floor(cz * 2.7)) * 0.12;
  let c;
  const snowLine = 960 + fbm(cx * 0.01, cz * 0.01) * 60;
  if (h > snowLine && ny > 0.5) c = ny > 0.8 ? PAL.snow : PAL.snow2;
  else if (ny < 0.64) c = h > 500 || ny < 0.5 ? (hash2(cx | 0, cz | 0) > 0.5 ? PAL.rock : PAL.rock2) : PAL.forest;
  else if (h < WATER_Y + 2.2 && inLake(cx, cz)) c = PAL.sand;
  else if (inPlain(cx, cz)) {
    if (roadDist(cx, cz) < 7) c = PAL.road;
    else if (Math.hypot(cx - TX, cz - TZ) < 70) c = PAL.target;
    else if (nearSpecial(cx, cz)) c = PAL.meadow2;
    else { const f = fieldId(cx, cz); c = f < 0 ? PAL.meadow : FIELD_COLS[f % FIELD_COLS.length]; }
  }
  else if (h > 820) c = PAL.alpine;
  else c = hash2(Math.floor(cx / 60), Math.floor(cz / 60)) > 0.5 ? PAL.forest : PAL.forest2;
  out.copy(c).multiplyScalar(j);
}

{
  const tris = NX * NZ * 2;
  const pos = new Float32Array(tris * 9), col = new Float32Array(tris * 9);
  const c = new THREE.Color();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3(), n = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  let k = 0;
  const pushTri = (p1, p2, p3) => {
    e1.subVectors(p2, p1); e2.subVectors(p3, p1); n.crossVectors(e1, e2).normalize();
    const cx = (p1.x + p2.x + p3.x) / 3, cz = (p1.z + p2.z + p3.z) / 3, h = (p1.y + p2.y + p3.y) / 3;
    terrainColor(cx, cz, h, n.y, c);
    for (const p of [p1, p2, p3]) {
      pos[k] = p.x; pos[k + 1] = p.y; pos[k + 2] = p.z;
      col[k] = c.r; col[k + 1] = c.g; col[k + 2] = c.b; k += 3;
    }
  };
  for (let iz = 0; iz < NZ; iz++) for (let ix = 0; ix < NX; ix++) {
    const x = X0 + ix * CS, z = Z0 + iz * CS;
    const p00 = a.set(x, hAt(ix, iz), z).clone(), p10 = new THREE.Vector3(x + CS, hAt(ix + 1, iz), z);
    const p01 = new THREE.Vector3(x, hAt(ix, iz + 1), z + CS), p11 = new THREE.Vector3(x + CS, hAt(ix + 1, iz + 1), z + CS);
    pushTri(p00, p01, p10);
    pushTri(p10, p01, p11);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  const terrain = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
  terrain.receiveShadow = true;
  scene.add(terrain);
}

// water
{
  const g = new THREE.CircleGeometry(LR + 60, 28);
  g.rotateX(-Math.PI / 2);
  const w = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: '#3d9fd6', transparent: true, opacity: 0.88, flatShading: true }));
  w.position.set(LX, WATER_Y, LZ);
  w.receiveShadow = true;
  scene.add(w);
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

// ---------------- trees ----------------
const pineGeo = mergeColored([
  [new THREE.CylinderGeometry(0.35, 0.5, 3, 5).translate(0, 1.5, 0), '#6b4a2b'],
  [new THREE.ConeGeometry(3.4, 6.5, 7).translate(0, 5.5, 0), '#2f6b35'],
  [new THREE.ConeGeometry(2.4, 5, 7).translate(0, 9, 0), '#367a3b'],
]);
const leafGeo = mergeColored([
  [new THREE.CylinderGeometry(0.4, 0.55, 3.5, 5).translate(0, 1.75, 0), '#6b4a2b'],
  [new THREE.IcosahedronGeometry(3.3, 0).translate(0, 5.8, 0), '#4f9a3a'],
  [new THREE.IcosahedronGeometry(2.2, 0).translate(1.4, 7.4, 0.6), '#5aa842'],
]);
const pines = [], leafs = [], rocks = [];
for (let i = 0; i < 90000 && pines.length + leafs.length < 9000; i++) {
  const x = sr(X0 + 60, X1 - 60), z = sr(Z0 + 60, Z1 - 60);
  if (Math.hypot(x, z) < 90) continue;
  const h = groundH(x, z);
  if (inLake(x, z) && h < WATER_Y + 3) continue;
  const s = slopeAt(x, z);
  const dens = fbm(x * 0.006 + 300, z * 0.006);
  if (inPlain(x, z)) {
    if (nearSpecial(x, z) || roadDist(x, z) < 12) continue;
    if (fieldId(x, z) >= 0) { if (srand() > 0.02) continue; }
    else if (dens < 0.12) continue;
    if (s > 0.6) continue;
    leafs.push({ x, y: h, z, s: sr(0.8, 1.4), r: srand() * 6 });
  } else {
    if (h > 900 || s > 0.95) continue;
    if (dens < -0.25 + (h / 1000) * 0.55) continue;
    if (h < 240 && z > 2300 && dens < 0.1) continue;
    pines.push({ x, y: h, z, s: sr(0.75, 1.6), r: srand() * 6 });
  }
}
for (let i = 0; i < 20000 && rocks.length < 1400; i++) {
  const x = sr(X0 + 60, X1 - 60), z = sr(Z0 + 60, Z1 - 60);
  if (Math.hypot(x, z) < 60 || inPlain(x, z)) continue;
  const h = groundH(x, z), s = slopeAt(x, z);
  if ((inLake(x, z) && h < WATER_Y + 2) || (s < 0.5 && srand() > 0.25)) continue;
  rocks.push({ x, y: h, z, s: sr(1.5, 6), r: srand() * 6, q: srand() });
}
function instTrees(list, geo, tint) {
  const m = new THREE.InstancedMesh(geo, flatMat, list.length);
  const mat = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), e = new THREE.Euler(), c = new THREE.Color();
  list.forEach((t, i) => {
    q.setFromEuler(e.set(0, t.r, 0));
    mat.compose(p.set(t.x, t.y - 0.3, t.z), q, s.set(t.s, t.s * sr(0.9, 1.15), t.s));
    m.setMatrixAt(i, mat);
    m.setColorAt(i, c.setHSL(0, 0, 1).multiplyScalar(sr(0.82, 1.1)).lerp(tint, 0.12));
    addOb(t.x, t.z, 2.6 * t.s, t.y + 11 * t.s, 'Baum');
  });
  scene.add(m);
  return m;
}
instTrees(pines, pineGeo, C('#88aa66'));
instTrees(leafs, leafGeo, C('#ccd066'));
{
  const g = new THREE.DodecahedronGeometry(1, 0);
  const m = new THREE.InstancedMesh(g, plainMat, rocks.length);
  const mat = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), e = new THREE.Euler(), c = new THREE.Color();
  rocks.forEach((r, i) => {
    q.setFromEuler(e.set(r.q * 2, r.r, r.q));
    mat.compose(p.set(r.x, r.y + r.s * 0.2, r.z), q, s.set(r.s * 1.2, r.s * 0.8, r.s));
    m.setMatrixAt(i, mat);
    m.setColorAt(i, c.set(pick(['#8f8a84', '#7d7872', '#a19c95'])));
    addOb(r.x, r.z, r.s * 1.1, r.y + r.s, 'Felsen');
  });
  m.castShadow = true; m.receiveShadow = true;
  scene.add(m);
}

// ---------------- buildings ----------------
const houses = []; // {x,z,w,d,h,rot,wall,roof,roofH}
function addHouse(x, z, w, d, h, rot, wall, roof, roofH = null) {
  const y = groundH(x, z);
  houses.push({ x, y, z, w, d, h, rot, wall, roof, roofH: roofH ?? Math.min(w, d) * 0.55 });
  addOb(x, z, Math.max(w, d) * 0.6, y + h + (roofH ?? Math.min(w, d) * 0.55), 'Haus');
}
// village
for (let i = 0; i < 26; i++) {
  const a = sr(0, Math.PI * 2), r = sr(18, 120);
  const x = VX + Math.cos(a) * r, z = VZ + Math.sin(a) * r;
  if (roadDist(x, z) < 9 || houses.some(h => Math.hypot(h.x - x, h.z - z) < 16)) continue;
  const rot = Math.round(sr(0, 4)) * Math.PI / 2 + sr(-.15, .15);
  addHouse(x, z, sr(8, 12), sr(7, 10), sr(4.5, 8), rot,
    pick(['#f3ead6', '#efe0bf', '#ffffff', '#f2d9b4', '#e9e4da']), pick(['#b5452f', '#9c3b26', '#6b4f45', '#b8603a']));
}
// farms
for (const [fx, fz] of FARMS) {
  const rot = sr(0, Math.PI);
  addHouse(fx, fz, 18, 11, 7, rot, '#b33a2a', '#4a4a4a', 6);                       // barn
  addHouse(fx + Math.cos(rot) * 20, fz - Math.sin(rot) * 20, 10, 8, 6, rot, '#f3ead6', '#9c3b26');
}
{
  const mat = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), e = new THREE.Euler(), c = new THREE.Color();
  const bodies = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), plainMat, houses.length);
  const roofs = new THREE.InstancedMesh(roofGeo(), plainMat, houses.length);
  houses.forEach((h, i) => {
    q.setFromEuler(e.set(0, h.rot, 0));
    mat.compose(p.set(h.x, h.y - 1, h.z), q, s.set(h.w, h.h + 1, h.d)); bodies.setMatrixAt(i, mat); bodies.setColorAt(i, c.set(h.wall));
    mat.compose(p.set(h.x, h.y + h.h, h.z), q, s.set(h.w * 1.12, h.roofH * 2, h.d * 1.2)); roofs.setMatrixAt(i, mat); roofs.setColorAt(i, c.set(h.roof));
  });
  for (const m of [bodies, roofs]) { m.castShadow = true; m.receiveShadow = true; scene.add(m); }
}
// church
{
  const x = VX + 8, z = VZ - 4, y = groundH(x, z);
  const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = 0.3;
  const wall = new THREE.MeshLambertMaterial({ color: '#f5efe2', flatShading: true });
  const roofM = new THREE.MeshLambertMaterial({ color: '#7a3a2a', flatShading: true });
  const nave = new THREE.Mesh(new THREE.BoxGeometry(11, 9, 22).translate(0, 4.5, 0), wall);
  const roof = new THREE.Mesh(roofGeo(), roofM); roof.scale.set(12.5, 10, 23.5); roof.rotation.y = Math.PI / 2; roof.position.y = 9;
  roof.scale.set(23.5, 10, 12.5);
  const tower = new THREE.Mesh(new THREE.BoxGeometry(6, 22, 6).translate(0, 11, 0), wall); tower.position.z = -13;
  const spire = new THREE.Mesh(new THREE.ConeGeometry(4.6, 12, 4).translate(0, 6, 0), roofM); spire.position.set(0, 22, -13); spire.rotation.y = Math.PI / 4;
  g.add(nave, roof, tower, spire);
  g.traverse(o => { o.castShadow = o.receiveShadow = true; });
  scene.add(g);
  addOb(x, z, 14, y + 34, 'Kirchturm');
}
// silos
for (const [fx, fz] of FARMS) {
  const x = fx - 14, z = fz + 12, y = groundH(x, z);
  const s = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 16, 10).translate(0, 8, 0), new THREE.MeshLambertMaterial({ color: '#c9ccd1', flatShading: true }));
  const cap = new THREE.Mesh(new THREE.ConeGeometry(3.3, 3, 10).translate(0, 17.5, 0), new THREE.MeshLambertMaterial({ color: '#8b9096', flatShading: true }));
  const g = new THREE.Group(); g.add(s, cap); g.position.set(x, y, z); g.traverse(o => { o.castShadow = true; });
  scene.add(g);
  addOb(x, z, 4, y + 19, 'Silo');
}
// wind turbines
const rotors = [];
for (const [x, z] of [[TX + 540, 2850], [TX + 580, 3130], [TX - 560, 3200]]) {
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

// clouds
{
  const parts = [];
  for (let i = 0; i < 46; i++) {
    const z = sr(250, 3900), x = meander(z) + sr(-900, 900), y = sr(620, 1150) - smooth(1500, 3000, z) * 350;
    const n = 3 + Math.floor(srand() * 4);
    for (let k = 0; k < n; k++) parts.push([x + sr(-50, 50), y + sr(-10, 15), z + sr(-30, 30), sr(18, 38)]);
  }
  const m = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshLambertMaterial({ color: '#ffffff', emissive: '#c8d8e8', emissiveIntensity: 0.55, flatShading: true }), parts.length);
  const mat = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  parts.forEach(([x, y, z, r], i) => { mat.compose(p.set(x, y, z), q, s.set(r * 1.4, r * 0.7, r)); m.setMatrixAt(i, mat); });
  scene.add(m);
}

// ---------------- the flier ----------------
const SUIT = '#1f3a8a', WING = '#ff5a1f', WING2 = '#ffd23a';
const rig = new THREE.Group();              // position + heading
const pivot = new THREE.Group();            // pitch / bank / hanging
const model = new THREE.Group();
rig.add(pivot); pivot.add(model); scene.add(rig);
model.scale.setScalar(2);
{
  const suit = new THREE.MeshLambertMaterial({ color: SUIT, flatShading: true });
  const wingM = new THREE.MeshLambertMaterial({ color: WING, side: THREE.DoubleSide, flatShading: true });
  const wing2M = new THREE.MeshLambertMaterial({ color: WING2, side: THREE.DoubleSide, flatShading: true });
  const helmet = new THREE.MeshLambertMaterial({ color: '#ffffff', flatShading: true });
  const visor = new THREE.MeshLambertMaterial({ color: '#16202e' });
  const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; model.add(m); return m; };
  add(new THREE.BoxGeometry(0.44, 0.24, 0.78), suit, 0, 0, 0);                                 // torso
  add(new THREE.IcosahedronGeometry(0.16, 1), helmet, 0, 0.02, 0.52);                           // helmet
  add(new THREE.BoxGeometry(0.2, 0.08, 0.12), visor, 0, -0.03, 0.64);
  add(new THREE.BoxGeometry(0.13, 0.13, 0.95), suit, -0.14, 0, -0.85);                         // legs
  add(new THREE.BoxGeometry(0.13, 0.13, 0.95), suit, 0.14, 0, -0.85);
  const armL = add(new THREE.BoxGeometry(0.62, 0.09, 0.1), suit, 0.5, 0, 0.26);
  const armR = add(new THREE.BoxGeometry(0.62, 0.09, 0.1), suit, -0.5, 0, 0.26);
  const tri = (pts, mat) => {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts.flat(), 3)); g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat); m.castShadow = true; model.add(m); return m;
  };
  // arm wings (quad shoulder-hand-hip)
  const wl = tri([[0.2, 0, 0.32], [0.82, 0, 0.24], [0.2, 0, -0.38], [0.82, 0, 0.24], [0.5, 0, -0.3], [0.2, 0, -0.38]], wingM);
  const wr = tri([[-0.2, 0, 0.32], [-0.82, 0, 0.24], [-0.2, 0, -0.38], [-0.82, 0, 0.24], [-0.5, 0, -0.3], [-0.2, 0, -0.38]], wingM);
  // stripe
  tri([[0.62, 0.005, 0.25], [0.82, 0.005, 0.24], [0.6, 0.005, -0.12]], wing2M);
  tri([[-0.62, 0.005, 0.25], [-0.82, 0.005, 0.24], [-0.6, 0.005, -0.12]], wing2M);
  // leg wing
  const lw = tri([[-0.2, 0, -0.38], [0.2, 0, -0.38], [0.3, 0, -1.3], [-0.2, 0, -0.38], [0.3, 0, -1.3], [-0.3, 0, -1.3]], wingM);
  model.userData = { armL, armR, wl, wr, lw };
}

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
  Object.assign(P, { V: 0, gamma: 0, h: 0, bank: 0, aoa: 0, brake: 0, stallT: 0, canopyT: 0, flightT: 0, dist: 0, maxV: 0,
    score: 0, prox: 0, knapp: 0, flare: 0, open: 0, land: 0, target: 0, lowT: 0, cause: '' });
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
  resetPlayer();
  state = 'exit'; stateT = 0;
  $('menu').classList.add('hidden'); $('end').classList.add('hidden');
  hud.style.display = 'block';
  camState.init = false;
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
  if (kmh < 115 && P.gamma > -0.2) { P.flare = 500; toast('PERFEKTER FLARE! +500'); sfx.ding(); }
  else if (kmh < 150) { P.flare = 200; toast('Guter Flare +200'); }
  else { toast('Harte Öffnung!'); shake = 1; }
  if (agl > 120 && agl < 400) P.open = 150;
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

function land(quality, onObstacle) {
  state = 'landed'; stateT = 0;
  sfx.land();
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
  return Math.round(P.dist / 2 + P.prox + P.knapp + P.flare + P.open + P.land + P.target);
}

function showEnd(landed) {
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
    row('Bodennähe-Bonus', Math.round(P.prox)),
    row('Knapp vorbei', Math.round(P.knapp)),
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

// ---------------- flight physics ----------------
const K_DRAG = 0.00134;
function autopilot() {
  // used for testing (?auto): follow the valley, keep ~90 m AGL, flare & deploy near the target
  const ahead = 260;
  const tz = Math.min(P.pos.z + ahead, TZ - 120), tx = tz >= TZ - 140 ? TX : meander(tz);
  const dTarget = Math.hypot(P.pos.x - TX, P.pos.z - TZ);
  const desired = state === 'canopy' || dTarget < 500 ? Math.atan2(TX - P.pos.x, TZ - P.pos.z) : Math.atan2(tx - P.pos.x, tz - P.pos.z);
  const diff = wrapAngle(desired - P.h);
  const agl = P.pos.y - groundOrWater(P.pos.x, P.pos.z);
  const look = groundH(P.pos.x + Math.sin(P.h) * 80, P.pos.z + Math.cos(P.h) * 80);
  const aglAhead = P.pos.y - look;
  let pitch = clamp((90 - Math.min(agl, aglAhead)) / 60, -0.6, 1);
  if (state === 'fly' && dTarget < agl * 2 + 300) pitch = 1;
  if (state === 'canopy') pitch = agl < 7 ? 1 : 0;
  return { roll: clamp(-diff * 2.2, -1, 1), pitch };
}

function flyStep(dt, inp) {
  // pitch -> target flight path angle
  const p = inp.pitch;
  const target = -0.33 + (p > 0 ? p * 0.75 : p * 0.62);
  const auth = clamp((P.V - 10) / 25, 0, 1);
  let gDot = clamp((target - P.gamma) * 2.0, -1.1, 1.1) * auth;
  if (P.V < 22) gDot -= (22 - P.V) * 0.09;                    // stall: nose drops
  P.gamma = clamp(P.gamma + gDot * dt, -1.45, 0.6);
  // bank & turn
  P.bank += (inp.roll * 1.05 - P.bank) * Math.min(1, dt * 3.2);
  const turn = G * Math.tan(P.bank) / Math.max(P.V, 15) * 0.95;
  P.h = wrapAngle(P.h - turn * dt);
  // speed
  const drag = K_DRAG * P.V * P.V * (1 + 0.55 * P.bank * P.bank + (p > 0 ? 0.5 * p : 0));
  P.V = Math.max(0, P.V + (-G * Math.sin(P.gamma) - drag) * dt);
  P.vel.set(Math.sin(P.h) * Math.cos(P.gamma), Math.sin(P.gamma), Math.cos(P.h) * Math.cos(P.gamma)).multiplyScalar(P.V);
  P.aoa = lerp(P.aoa, 0.12 + Math.max(0, p) * 0.3, dt * 4);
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
      P.V = 6.5; P.gamma = 0.35; P.h = 0;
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
  } else return;

  const prevX = P.pos.x, prevZ = P.pos.z;
  P.pos.addScaledVector(P.vel, dt);
  P.dist += Math.hypot(P.pos.x - prevX, P.pos.z - prevZ);
  P.maxV = Math.max(P.maxV, P.V);

  const g = groundOrWater(P.pos.x, P.pos.z);
  const agl = P.pos.y - g;
  const overWater = isWater(P.pos.x, P.pos.z);

  // obstacles
  let hitOb = null;
  if (agl < 45) {
    forNearObs(P.pos.x, P.pos.z, o => {
      const d = Math.hypot(P.pos.x - o.x, P.pos.z - o.z);
      if (d < o.r + 0.6 && P.pos.y < o.top) hitOb = o;
      else if (state === 'fly' && d < o.r + 7 && P.pos.y < o.top + 6 && !P.nearIds.has(o.id)) {
        P.nearIds.add(o.id);
        P.knapp += 75;
        toast(`KNAPP! ${o.kind} +75`); sfx.whoosh(); shake = Math.max(shake, 0.35);
      }
    });
  }

  if (state === 'fly') {
    if (agl < 0.6) return crash(overWater ? 'Ab in den See' : 'Boden');
    if (hitOb) return crash(hitOb.kind);
    // proximity bonus
    if (agl < 40) {
      const k = (40 - agl) / 40;
      P.prox += dt * k * k * 120 * (P.V / 50);
      P.lowT += dt;
      if (agl < 9 && P.lowT > 0.4 && Math.random() < dt * 2) { toast('SUPER KNAPP! 🔥'); P.knapp += 25; }
    } else P.lowT = 0;
    // UI prompts
    chuteBtn.style.display = P.flightT > 4 ? 'block' : 'none';
    const late = P.pos.z > 2250;
    chuteBtn.classList.toggle('urgent', late && agl < 200);
    if (late && agl < 110) hint('⚠️ ZU TIEF – SCHIRM ZIEHEN!');
    else if (late && agl < 330) hint('⬇️ Hochziehen (Flare) & dann 🪂');
    else hint('');
    if (AUTO && (P.V * 3.6 < 110 || agl < 60) && P.flightT > 5 && Math.hypot(P.pos.x - TX, P.pos.z - TZ) < agl * 2 + 320) deploy();
  } else if (state === 'canopy') {
    if (agl < 0.4) {
      P.pos.y = g;
      if (overWater) return crash('Wasserlandung');
      if (P.canopyT < 1.4 && P.vel.length() > 14) return crash('Zu spät gezogen');
      const vs = -P.vel.y, hs = Math.hypot(P.vel.x, P.vel.z);
      return land(vs < 2.6 && hs < 7.5 ? 2 : vs < 4.6 ? 1 : 0, hitOb ? hitOb.kind : null);
    }
    if (hitOb && P.pos.y < hitOb.top - 1) { P.pos.y = hitOb.top; return land(0, hitOb.kind); }
    if (agl < 12) hint('⬇️ Jetzt bremsen!'); else hint('');
  }
}

// ---------------- visuals of the flier ----------------
function updateFlierVisual(dt) {
  rig.position.copy(P.pos);
  rig.rotation.y = P.h;
  const u = model.userData;
  if (state === 'fly' || state === 'crashed' && P.canopyT === 0) {
    const pitch = P.gamma + P.aoa;
    pivot.rotation.order = 'YXZ';
    pivot.rotation.x = lerp(pivot.rotation.x, -pitch, Math.min(1, dt * 8));
    pivot.rotation.z = lerp(pivot.rotation.z, P.bank, Math.min(1, dt * 8));
    pivot.position.y = lerp(pivot.position.y, 0, Math.min(1, dt * 3));
    const flutter = Math.sin(time * 40) * 0.02 * clamp(P.V / 60, 0, 1);
    u.wl.rotation.z = flutter; u.wr.rotation.z = -flutter; u.lw.rotation.x = flutter;
  } else if (state === 'canopy' || state === 'landed') {
    pivot.rotation.order = 'YXZ';
    const hang = state === 'landed' ? -Math.PI / 2 : -Math.PI / 2 + 0.15;
    pivot.rotation.x = lerp(pivot.rotation.x, hang, Math.min(1, dt * 4));
    pivot.rotation.z = lerp(pivot.rotation.z, P.bank, Math.min(1, dt * 4));
    pivot.position.y = lerp(pivot.position.y, 2.6, Math.min(1, dt * 3));
    canopy.rotation.z = P.bank * 0.6;
    canopy.rotation.x = -P.brake * 0.25;
    if (state === 'landed') {
      canopy.scale.y = lerp(canopy.scale.y, 0.15, dt * 2);
      canopy.position.y = lerp(canopy.position.y, 1, dt * 1.5);
      canopy.position.z = lerp(canopy.position.z, -5, dt * 1.5);
    }
  }
}

// ---------------- camera ----------------
const camState = { pos: new THREE.Vector3(), look: new THREE.Vector3(), init: false, fov: 75, roll: 0 };
const _v = new THREE.Vector3(), _w = new THREE.Vector3();
function updateCamera(dt) {
  let want, look, k = 5;
  if (state === 'menu' || state === 'exit') {
    const a = Math.sin(time * 0.15) * 0.5;
    want = _v.set(Math.sin(a) * 9 - 2, START_Y + 3.2, -Math.cos(a) * 9 - 6);
    look = _w.set(0, START_Y - 60, 220);
    k = 3;
  } else if (state === 'fly' || state === 'canopy') {
    const fx = Math.sin(P.h), fz = Math.cos(P.h);
    const isFly = state === 'fly';
    const back = isFly ? 9 + P.V * 0.06 : 17;
    const up = isFly ? 2.6 - Math.sin(P.gamma) * 4 : 5;
    want = _v.set(P.pos.x - fx * back, P.pos.y + up, P.pos.z - fz * back);
    const ahead = isFly ? 25 : 22;
    look = _w.set(P.pos.x + fx * ahead, P.pos.y + (isFly ? Math.sin(P.gamma) * ahead * 0.7 : -8), P.pos.z + fz * ahead);
    k = isFly ? 6 : 3;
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
  if (shake > 0) {
    camera.position.x += sr(-1, 1) * shake * 0.5; camera.position.y += sr(-1, 1) * shake * 0.5;
    shake = Math.max(0, shake - dt * 1.5);
  }
  camera.lookAt(camState.look);
  camState.roll = lerp(camState.roll, state === 'fly' ? P.bank * 0.35 : 0, Math.min(1, dt * 4));
  camera.rotateZ(-camState.roll);
  const base = camera.userData.base;
  const fov = state === 'fly' ? base + clamp((P.V - 40) / 40, 0, 1) * 14 : base;
  camState.fov = lerp(camState.fov, fov, Math.min(1, dt * 3));
  camera.fov = camState.fov; camera.updateProjectionMatrix();
  camera.userData.sky.position.copy(camera.position);
}

// ---------------- HUD ----------------
const altB = $('alt').querySelector('b'), spdEl = $('spd'), scoreB = $('score').querySelector('b'), navI = $('nav').querySelector('i'), navS = $('nav').querySelector('span');
let hudT = 0;
function updateHud(dt) {
  hudT -= dt; if (hudT > 0) return; hudT = 0.08;
  const agl = Math.max(0, P.pos.y - groundOrWater(P.pos.x, P.pos.z));
  altB.textContent = Math.round(agl);
  spdEl.textContent = Math.round(P.V * 3.6) + ' km/h';
  scoreB.textContent = state === 'fly' || state === 'canopy' ? totalScore() : scoreB.textContent;
  const dx = TX - P.pos.x, dz = TZ - P.pos.z;
  const bearing = wrapAngle(Math.atan2(dx, dz) - P.h);
  navI.style.transform = `rotate(${-bearing}rad)`;
  const d = Math.hypot(dx, dz);
  navS.textContent = d > 1000 ? (d / 1000).toFixed(1) + ' km' : Math.round(d) + ' m';
  const prox = state === 'fly' ? clamp((35 - agl) / 30, 0, 1) : 0;
  vign.style.opacity = prox.toFixed(2);
}

// ---------------- main loop ----------------
let last = performance.now();
function frame(now) {
  const dt = Math.min((now - last) / 1000, 1 / 20);
  last = now; time += dt;

  step(dt);
  updateFlierVisual(dt);
  updateCamera(dt);
  if (state !== 'menu') updateHud(dt);
  updateParticles(dt);

  const flyIntensity = state === 'fly' ? clamp((P.V - 35) / 35, 0, 1) * 0.7 + clamp((40 - (P.pos.y - groundOrWater(P.pos.x, P.pos.z))) / 40, 0, 1) * 0.5 : 0;
  updateLines(dt, state === 'fly' ? P.V : 0, flyIntensity);
  for (const r of rotors) r.rotation.z += dt * 1.2;
  camera.userData.flag.rotation.y = Math.sin(time * 3) * 0.3;

  if (ac) {
    const t = ac.currentTime;
    const v = state === 'fly' ? P.V : state === 'canopy' ? P.V * 0.6 : 0;
    windFilter.frequency.setTargetAtTime(250 + v * 18, t, 0.1);
    windGain.gain.setTargetAtTime(Math.min(0.9, v * 0.008 + flyIntensity * 0.35), t, 0.1);
  }

  sun.position.set(P.pos.x + SUN_OFF.x, P.pos.y + SUN_OFF.y, P.pos.z + SUN_OFF.z);
  sun.target.position.copy(P.pos);

  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

if (params.has('debug')) window.__game = { P, get state() { return state; }, groundH, TX, TZ };
document.addEventListener('visibilitychange', () => { if (ac) document.hidden ? ac.suspend() : ac.resume(); });
