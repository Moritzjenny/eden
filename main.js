import * as THREE from './vendor/three.module.min.js';

// ============================================================
//  Brick Rally – a tiny kart racer in a world made of bricks
// ============================================================

const LAPS = 3;
const CELL = 2;            // stud pitch in world units
const PLATE = 0.8;         // plate height
const BRICK = 2.4;         // brick height
const ROAD_HALF = 7.2;     // road half width
const CURB = 8.8;          // curb outer edge
const WALL_IN = 11;        // wall inner edge
const WALL_OUT = 12.8;     // wall outer edge
const WALL_LIMIT = 10.2;   // kart center can't go beyond this
const N = 1400;            // track samples

const MAX_SPEED = 44;
const BOOST_SPEED = 62;
const OFFROAD_SPEED = 20;

const $ = id => document.getElementById(id);
const DEBUG_AUTO = new URLSearchParams(location.search).has('auto');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const wrapAngle = a => { a = (a + Math.PI) % (Math.PI * 2); if (a < 0) a += Math.PI * 2; return a - Math.PI; };
const rand = (a, b) => a + Math.random() * (b - a);
let seed = 7;
const srand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const pick = arr => arr[Math.floor(srand() * arr.length)];

// ---------------- renderer / scene ----------------
const canvas = $('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
const SKY = new THREE.Color('#8fd3ff');
scene.background = SKY;
scene.fog = new THREE.Fog(SKY, 110, 330);

const camera = new THREE.PerspectiveCamera(68, 1, 0.1, 800);

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  // portrait phones: widen the view a bit
  camera.userData.baseFov = w < h ? 78 : 64;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

scene.add(new THREE.HemisphereLight('#e4f4ff', '#5d7d3c', 1.15));
const sun = new THREE.DirectionalLight('#fff1d6', 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 220 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.06;
scene.add(sun, sun.target);
const SUN_OFF = new THREE.Vector3(45, 80, 30);

// ---------------- track ----------------
const ctrl = [
  [-70, 50], [-20, 68], [40, 68], [84, 54], [100, 22], [90, -8], [62, -22], [50, -46], [62, -70],
  [56, -96], [24, -108], [-14, -100], [-42, -80], [-62, -54], [-90, -40], [-104, -6], [-96, 30]
];
const curve = new THREE.CatmullRomCurve3(ctrl.map(([x, z]) => new THREE.Vector3(x, 0, z)), true, 'centripetal');
const spaced = curve.getSpacedPoints(N);
const pts = [], tan = [], rgt = [], hdg = [];
for (let i = 0; i < N; i++) pts.push(spaced[i]);
for (let i = 0; i < N; i++) {
  const t = pts[(i + 1) % N].clone().sub(pts[(i - 1 + N) % N]).normalize();
  tan.push(t);
  rgt.push(new THREE.Vector3(-t.z, 0, t.x));
  hdg.push(Math.atan2(t.x, t.z));
}
const SEG = curve.getLength() / N;

function nearestIdx(x, z, hint) {
  let best = hint, bd = Infinity;
  if (hint == null) {
    for (let i = 0; i < N; i++) { const p = pts[i]; const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < bd) { bd = d; best = i; } }
    return best;
  }
  for (let k = -45; k <= 45; k++) {
    const i = (hint + k + N) % N; const p = pts[i];
    const d = (p.x - x) ** 2 + (p.z - z) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}
const circDist = (a, b) => { const d = Math.abs(a - b) % N; return Math.min(d, N - d); };

// ---------------- brick builder ----------------
const groundBricks = [];   // receive shadows only
const decoBricks = [];     // cast + receive
const studs = [];

function addBrick(list, x, y, z, w, h, d, color, withStuds = true) {
  list.push({ x, y, z, w, h, d, color });
  if (withStuds) {
    const nx = Math.round(w / CELL), nz = Math.round(d / CELL);
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      studs.push({ x: x - w / 2 + CELL * (i + 0.5), y: y + h, z: z - d / 2 + CELL * (j + 0.5), color });
    }
  }
}

const brickMat = new THREE.MeshStandardMaterial({ roughness: 0.38, metalness: 0.0 });
const boxGeo = new THREE.BoxGeometry(1, 1, 1);
const studGeo = new THREE.CylinderGeometry(0.6, 0.6, 0.36, 14);
studGeo.translate(0, 0.18, 0);

function buildInstanced(list, cast) {
  const mesh = new THREE.InstancedMesh(boxGeo, brickMat, list.length);
  const m = new THREE.Matrix4(), c = new THREE.Color();
  const q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  list.forEach((b, i) => {
    p.set(b.x, b.y + b.h / 2, b.z);
    s.set(b.w - 0.07, b.h - 0.04, b.d - 0.07);
    m.compose(p, q, s);
    mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, c.set(b.color));
  });
  mesh.castShadow = cast;
  mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
}

// ---------------- world generation ----------------
const ROAD_GREYS = ['#4b5058', '#474c54', '#50555d'];
const GRASS = ['#4caf50', '#47a84a', '#52b556', '#4aa94c'];
const RUNOFF = ['#7cc96a', '#76c364'];
const occupied = new Set();
const key = (ix, iz) => ix + ',' + iz;

let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
for (const p of pts) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
const MARGIN = 34;
const gx0 = Math.floor((minX - MARGIN) / CELL), gx1 = Math.ceil((maxX + MARGIN) / CELL);
const gz0 = Math.floor((minZ - MARGIN) / CELL), gz1 = Math.ceil((maxZ + MARGIN) / CELL);

const cells = [];
for (let ix = gx0; ix < gx1; ix++) {
  for (let iz = gz0; iz < gz1; iz++) {
    const cx = ix * CELL + CELL / 2, cz = iz * CELL + CELL / 2;
    let bd = Infinity, bi = 0;
    for (let i = 0; i < N; i += 3) {
      const p = pts[i]; const d = (p.x - cx) ** 2 + (p.z - cz) ** 2;
      if (d < bd) { bd = d; bi = i; }
    }
    bi = nearestIdx(cx, cz, bi);
    const p = pts[bi];
    const dist = Math.hypot(p.x - cx, p.z - cz);
    cells.push({ ix, iz, cx, cz, dist, idx: bi });
  }
}

for (const c of cells) {
  const { cx, cz, dist, idx, ix, iz } = c;
  if (dist < ROAD_HALF) {
    let col = ROAD_GREYS[(ix * 7 + iz * 13) & 1 ? 0 : (ix + iz) % 3 === 0 ? 2 : 1];
    if (circDist(idx, 0) < 5) col = (ix + iz) % 2 ? '#ffffff' : '#1d1d1d';
    addBrick(groundBricks, cx, -PLATE, cz, CELL, PLATE, CELL, col, false);
  } else if (dist < CURB) {
    const col = Math.floor(idx / 9) % 2 ? '#e8382f' : '#f5f5f5';
    addBrick(groundBricks, cx, -PLATE, cz, CELL, PLATE, CELL, col, false);
  } else if (dist < WALL_IN) {
    addBrick(groundBricks, cx, -PLATE, cz, CELL, PLATE, CELL, RUNOFF[(ix + iz) & 1], true);
  } else if (dist < WALL_OUT) {
    addBrick(groundBricks, cx, -PLATE, cz, CELL, PLATE, CELL, RUNOFF[0], false);
    const col = Math.floor(idx / 12) % 2 ? '#2f6fdf' : '#ffd23a';
    addBrick(decoBricks, cx, 0, cz, CELL, BRICK, CELL, col, true);
    occupied.add(key(ix, iz));
  } else {
    addBrick(groundBricks, cx, -PLATE, cz, CELL, PLATE, CELL, GRASS[Math.floor(srand() * GRASS.length)], true);
  }
}

// decorations
const cellMap = new Map(cells.map(c => [key(c.ix, c.iz), c]));
function freeArea(ix, iz, w, d, minDist) {
  for (let a = 0; a < w; a++) for (let b = 0; b < d; b++) {
    const c = cellMap.get(key(ix + a, iz + b));
    if (!c || c.dist < minDist || occupied.has(key(ix + a, iz + b))) return false;
  }
  return true;
}
function occupy(ix, iz, w, d) { for (let a = 0; a < w; a++) for (let b = 0; b < d; b++) occupied.add(key(ix + a, iz + b)); }

const HOUSE_COLS = ['#e8382f', '#2f6fdf', '#ffd23a', '#f5f5f5', '#ff8a1f', '#8e4ad6', '#21a5a0'];
for (const c of cells) {
  if (c.dist < WALL_OUT + 3) continue;
  const r = srand();
  if (r < 0.022 && freeArea(c.ix - 1, c.iz - 1, 3, 3, WALL_OUT + 2)) {
    // tree
    occupy(c.ix - 1, c.iz - 1, 3, 3);
    const h = srand() < 0.5 ? 2 : 3;
    for (let k = 0; k < h; k++) addBrick(decoBricks, c.cx, k * BRICK, c.cz, CELL, BRICK, CELL, '#7a4a25', false);
    const g1 = pick(['#2e8b3a', '#3a9e3f', '#267a33']);
    addBrick(decoBricks, c.cx, h * BRICK, c.cz, CELL * 3, BRICK, CELL * 3, g1, true);
    addBrick(decoBricks, c.cx, (h + 1) * BRICK, c.cz, CELL, BRICK, CELL, g1, true);
  } else if (r < 0.06 && !occupied.has(key(c.ix, c.iz))) {
    // flower
    occupied.add(key(c.ix, c.iz));
    studs.push({ x: c.cx, y: 0, z: c.cz, color: pick(['#ff3b6b', '#ffd23a', '#ffffff', '#ff8a1f', '#b65cff']), s: 1.25, h: 1.6 });
  } else if (r < 0.068 && c.dist > 26) {
    // house / tower
    const w = 3 + Math.floor(srand() * 3), d = 3 + Math.floor(srand() * 3);
    if (!freeArea(c.ix, c.iz, w, d, 24)) continue;
    occupy(c.ix, c.iz, w, d);
    const floors = 3 + Math.floor(srand() * 7);
    const col = pick(HOUSE_COLS);
    const x = c.cx + (w - 1) * CELL / 2, z = c.cz + (d - 1) * CELL / 2;
    for (let k = 0; k < floors; k++) {
      const isWindow = k % 2 === 1 && k < floors - 1;
      addBrick(decoBricks, x, k * BRICK, z, w * CELL, BRICK, d * CELL, isWindow ? '#a8dcff' : col, k === floors - 1);
    }
    addBrick(decoBricks, x, floors * BRICK, z, (w - 1) * CELL, PLATE, (d - 1) * CELL, '#2b2b2b', true);
  }
}

// mountains around the map
const cxm = (minX + maxX) / 2, czm = (minZ + maxZ) / 2;
for (let i = 0; i < 14; i++) {
  const a = (i / 14) * Math.PI * 2 + rand(-.1, .1);
  const R = 190 + rand(0, 50);
  const mx = Math.round((cxm + Math.cos(a) * R) / CELL) * CELL, mz = Math.round((czm + Math.sin(a) * R) / CELL) * CELL;
  const layers = 6 + Math.floor(rand(0, 6));
  let size = Math.round(rand(26, 36)) * CELL;
  for (let k = 0; k < layers; k++) {
    const top = k >= layers - 2;
    const col = top ? '#f5f5f5' : (k % 2 ? '#8a8f99' : '#7b818b');
    addBrick(groundBricks, mx, k * BRICK * 2, mz, size, BRICK * 2, size, col, false);
    size = Math.max(CELL * 2, size - Math.round(rand(3, 6)) * CELL);
  }
}

// clouds
const cloudBricks = [];
for (let i = 0; i < 16; i++) {
  const x = rand(minX - 60, maxX + 60), z = rand(minZ - 60, maxZ + 60), y = rand(55, 80);
  const parts = 2 + Math.floor(rand(0, 3));
  for (let k = 0; k < parts; k++) {
    addBrick(cloudBricks, Math.round((x + rand(-8, 8)) / CELL) * CELL, y + (k === 0 ? 0 : rand(-1, 2)), Math.round((z + rand(-6, 6)) / CELL) * CELL,
      CELL * (3 + Math.floor(rand(0, 4))), BRICK, CELL * (2 + Math.floor(rand(0, 3))), '#ffffff', false);
  }
}

// start arch
{
  const p = pts[0], r = rgt[0];
  for (const side of [-1, 1]) {
    const x = Math.round((p.x + r.x * side * (WALL_OUT + 3)) / CELL) * CELL;
    const z = Math.round((p.z + r.z * side * (WALL_OUT + 3)) / CELL) * CELL;
    for (let k = 0; k < 6; k++) addBrick(decoBricks, x, k * BRICK, z, CELL * 2, BRICK, CELL * 2, k % 2 ? '#e8382f' : '#f5f5f5', k === 5);
  }
  const span = (WALL_OUT + 3) * 2 + 4;
  const beamCanvas = document.createElement('canvas');
  beamCanvas.width = 1024; beamCanvas.height = 128;
  const g = beamCanvas.getContext('2d');
  for (let i = 0; i < 32; i++) for (let j = 0; j < 4; j++) { g.fillStyle = (i + j) % 2 ? '#111' : '#fff'; g.fillRect(i * 32, j * 32, 32, 32); }
  g.fillStyle = '#2f6fdf'; g.fillRect(300, 14, 424, 100);
  g.fillStyle = '#fff'; g.font = '900 70px -apple-system, Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('BRICK RALLY', 512, 66);
  const tex = new THREE.CanvasTexture(beamCanvas); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const side = new THREE.MeshStandardMaterial({ color: '#2f6fdf', roughness: .4 });
  const face = new THREE.MeshStandardMaterial({ map: tex, roughness: .4 });
  const beam = new THREE.Mesh(new THREE.BoxGeometry(span, 4, 1.6), [side, side, side, side, face, face]);
  beam.position.set(p.x, 6 * BRICK + 1.6, p.z);
  beam.rotation.y = Math.atan2(-r.z, r.x); // local x axis spans the road
  beam.castShadow = true;
  scene.add(beam);
}

buildInstanced(groundBricks, false);
{
  const clouds = buildInstanced(cloudBricks, false);
  clouds.material = new THREE.MeshLambertMaterial({ color: '#ffffff', emissive: '#dbe8f5', emissiveIntensity: 0.75 });
  clouds.receiveShadow = false;
}
buildInstanced(decoBricks, true);
{
  const mesh = new THREE.InstancedMesh(studGeo, brickMat, studs.length);
  const m = new THREE.Matrix4(), c = new THREE.Color(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  studs.forEach((st, i) => {
    p.set(st.x, st.y, st.z); s.set(st.s || 1, st.h || 1, st.s || 1);
    m.compose(p, q, s); mesh.setMatrixAt(i, m); mesh.setColorAt(i, c.set(st.color));
  });
  mesh.receiveShadow = true;
  scene.add(mesh);
}

// far ground
{
  const g = new THREE.Mesh(new THREE.PlaneGeometry(1600, 1600), new THREE.MeshStandardMaterial({ color: '#46a249', roughness: 1 }));
  g.rotation.x = -Math.PI / 2; g.position.y = -PLATE - 0.02;
  scene.add(g);
}

// ---------------- boost pads ----------------
const padTexCanvas = document.createElement('canvas');
padTexCanvas.width = 128; padTexCanvas.height = 128;
{
  const g = padTexCanvas.getContext('2d');
  g.fillStyle = '#ff9a1a'; g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#fff36b';
  for (const y0 of [0, 64]) {
    g.beginPath(); g.moveTo(14, y0 + 58); g.lineTo(64, y0 + 14); g.lineTo(114, y0 + 58); g.lineTo(114, y0 + 40); g.lineTo(64, y0 - 4); g.lineTo(14, y0 + 40); g.closePath(); g.fill();
  }
}
const padTex = new THREE.CanvasTexture(padTexCanvas);
padTex.colorSpace = THREE.SRGBColorSpace;
padTex.wrapS = padTex.wrapT = THREE.RepeatWrapping;
padTex.repeat.set(1, 1.5);
const padMat = new THREE.MeshBasicMaterial({ map: padTex });
const pads = [
  { idx: Math.floor(N * 0.075), lat: 2.5 },
  { idx: Math.floor(N * 0.33), lat: -3 },
  { idx: Math.floor(N * 0.58), lat: 0 },
  { idx: Math.floor(N * 0.83), lat: 3 },
];
for (const pd of pads) {
  const p = pts[pd.idx].clone().addScaledVector(rgt[pd.idx], pd.lat);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(5, 7), padMat);
  m.rotation.order = 'YXZ';
  m.rotation.x = -Math.PI / 2;
  m.rotation.y = hdg[pd.idx] + Math.PI;
  m.position.set(p.x, 0.03, p.z);
  m.receiveShadow = false;
  scene.add(m);
}

// ---------------- karts ----------------
const darkMat = new THREE.MeshStandardMaterial({ color: '#262626', roughness: .5 });
const tireMat = new THREE.MeshStandardMaterial({ color: '#151515', roughness: .8 });
const hubMat = new THREE.MeshStandardMaterial({ color: '#c9c9c9', roughness: .3, metalness: .4 });
const visorMat = new THREE.MeshStandardMaterial({ color: '#111a2a', roughness: .1, metalness: .3 });
const skinMat = new THREE.MeshStandardMaterial({ color: '#ffd9a6', roughness: .5 });

function box(w, h, d, mat, x, y, z, parent) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
  parent.add(m); return m;
}
function studOn(mat, x, y, z, parent) {
  const m = new THREE.Mesh(studGeo, mat); m.position.set(x, y, z); m.castShadow = true; parent.add(m); return m;
}

function makeKart(color, accent) {
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);
  const mat = new THREE.MeshStandardMaterial({ color, roughness: .32 });
  const acc = new THREE.MeshStandardMaterial({ color: accent, roughness: .32 });

  box(3.2, 0.7, 5.4, darkMat, 0, 0.75, 0, body);                 // chassis
  box(2.8, 1.0, 1.8, mat, 0, 1.55, 1.7, body);                   // nose
  box(3.4, 0.5, 0.6, acc, 0, 0.85, 2.85, body);                  // front bumper
  box(2.8, 1.3, 2.0, mat, 0, 1.75, -1.4, body);                  // rear body / seat back
  box(0.5, 0.8, 1.6, mat, -1.15, 1.45, 0.1, body);               // side pods
  box(0.5, 0.8, 1.6, mat, 1.15, 1.45, 0.1, body);
  for (const x of [-0.6, 0.6]) studOn(mat, x, 2.05, 1.3, body), studOn(mat, x, 2.05, 2.1, body);
  for (const x of [-1, 1]) box(0.3, 0.9, 0.3, darkMat, x, 2.6, -2.25, body);
  box(3.6, 0.3, 1.0, acc, 0, 3.15, -2.3, body);                  // spoiler
  for (const x of [-0.7, 0.7]) {                                 // exhaust
    const ex = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.8, 10), hubMat);
    ex.rotation.x = Math.PI / 2; ex.position.set(x, 1.1, -2.9); body.add(ex);
  }
  // driver
  box(1.6, 1.2, 1.0, acc, 0, 2.7, -0.4, body);                   // torso
  box(0.45, 0.45, 1.2, acc, -0.75, 2.6, 0.3, body);              // arms
  box(0.45, 0.45, 1.2, acc, 0.75, 2.6, 0.3, body);
  const head = new THREE.Group(); head.position.set(0, 3.75, -0.35); body.add(head);
  box(1.0, 0.9, 0.9, skinMat, 0, 0, 0, head);
  box(1.25, 1.05, 1.15, mat, 0, 0.2, -0.05, head);              // helmet
  box(1.05, 0.38, 0.1, visorMat, 0, 0.05, 0.55, head);           // visor
  studOn(mat, 0, 0.72, -0.05, head);
  const wheelRing = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.1, 6, 14), darkMat);
  wheelRing.position.set(0, 2.5, 0.85); wheelRing.rotation.x = -0.6; body.add(wheelRing);

  // wheels
  const wheels = [], front = [];
  const tireGeo = new THREE.CylinderGeometry(0.82, 0.82, 0.85, 16);
  tireGeo.rotateZ(Math.PI / 2);
  const hubGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.9, 10);
  hubGeo.rotateZ(Math.PI / 2);
  for (const [x, z] of [[-1.85, 1.75], [1.85, 1.75], [-1.85, -1.7], [1.85, -1.7]]) {
    const steerG = new THREE.Group(); steerG.position.set(x, 0.82, z);
    const spin = new THREE.Group(); steerG.add(spin);
    const t = new THREE.Mesh(tireGeo, tireMat); t.castShadow = true; spin.add(t);
    const h = new THREE.Mesh(hubGeo, hubMat); spin.add(h);
    const tread = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.2, 0.3), hubMat); tread.position.y = 0.6; spin.add(tread);
    group.add(steerG);
    wheels.push(spin);
    if (z > 0) front.push(steerG);
  }
  scene.add(group);
  return { group, body, wheels, front, head };
}

const KART_DEFS = [
  { name: 'Rot (Du)', color: '#e8382f', accent: '#ffd23a', player: true },
  { name: 'Blau', color: '#2f6fdf', accent: '#f5f5f5' },
  { name: 'Grün', color: '#2fae4a', accent: '#ffd23a' },
  { name: 'Gelb', color: '#ffc61a', accent: '#2f6fdf' },
  { name: 'Lila', color: '#8e4ad6', accent: '#ff8a1f' },
];

const karts = KART_DEFS.map((d, i) => {
  const model = makeKart(d.color, d.accent);
  return {
    ...d, ...model, i, isPlayer: !!d.player,
    x: 0, z: 0, h: 0, speed: 0, steer: 0, drift: 0, driftCharge: 0, driftVis: 0,
    boost: 0, idx: 0, lat: 0, lap: 0, cp: true, finished: false, finishTime: 0,
    hopT: 0, bump: 0, padCool: 0, aiMax: 41, line: 0, phase: Math.random() * 6, wheelSpin: 0, progress: 0,
    sparkT: 0,
  };
});
const player = karts[0];

function placeOnGrid() {
  // player starts at the back for maximum overtaking fun
  const slots = [[1, -3.2], [1, 3.2], [2, -3.2], [2, 3.2], [3, 0]];
  const order = [1, 2, 3, 4, 0];
  order.forEach((ki, s) => {
    const k = karts[ki];
    const [row, lat] = slots[s];
    const idx = (N - 14 - row * 16 + N) % N;
    const p = pts[idx].clone().addScaledVector(rgt[idx], lat);
    Object.assign(k, {
      x: p.x, z: p.z, h: hdg[idx], speed: 0, steer: 0, drift: 0, driftCharge: 0, driftVis: 0, boost: 0,
      idx, lat, lap: 0, cp: true, finished: false, finishTime: 0, hopT: 0, bump: 0, padCool: 0,
      line: k.isPlayer ? 0 : rand(-3.5, 3.5), progress: idx,
    });
    k.aiMax = k.aiMax0 = rand(40, 42.5);
  });
}

// ---------------- particles ----------------
const MAXP = 500;
const pMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: '#fff' }), MAXP);
pMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
pMesh.frustumCulled = false;
scene.add(pMesh);
const parts = [];
for (let i = 0; i < MAXP; i++) parts.push({ life: 0, max: 1 });
let pNext = 0;
const tmpC = new THREE.Color();
function spawn(x, y, z, vx, vy, vz, life, size, color, grav = -20) {
  const i = pNext; pNext = (pNext + 1) % MAXP;
  Object.assign(parts[i], { x, y, z, vx, vy, vz, life, max: life, size, grav, rx: rand(0, 3), ry: rand(0, 3) });
  pMesh.setColorAt(i, tmpC.set(color));
  pMesh.instanceColor.needsUpdate = true;
}
const pm = new THREE.Matrix4(), pq = new THREE.Quaternion(), pe = new THREE.Euler(), ps = new THREE.Vector3(), pp = new THREE.Vector3();
function updateParticles(dt) {
  for (let i = 0; i < MAXP; i++) {
    const p = parts[i];
    if (p.life > 0) {
      p.life -= dt;
      p.vy += p.grav * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < 0.1) { p.y = 0.1; p.vy *= -0.4; }
      const s = p.size * clamp(p.life / p.max, 0, 1);
      pe.set(p.rx += dt * 8, p.ry += dt * 6, 0); pq.setFromEuler(pe);
      pm.compose(pp.set(p.x, p.y, p.z), pq, ps.set(s, s, s));
    } else pm.makeScale(0, 0, 0);
    pMesh.setMatrixAt(i, pm);
  }
  pMesh.instanceMatrix.needsUpdate = true;
}

// ---------------- audio ----------------
let ac = null, master, engOsc, engOsc2, engGain, engFilter, driftGain, noiseBuf;
function initAudio() {
  if (ac) { ac.resume(); return; }
  try {
    ac = new (window.AudioContext || window.webkitAudioContext)();
    master = ac.createGain(); master.gain.value = 0.55; master.connect(ac.destination);
    engFilter = ac.createBiquadFilter(); engFilter.type = 'lowpass'; engFilter.frequency.value = 900;
    engGain = ac.createGain(); engGain.gain.value = 0;
    engOsc = ac.createOscillator(); engOsc.type = 'sawtooth'; engOsc.frequency.value = 60;
    engOsc2 = ac.createOscillator(); engOsc2.type = 'square'; engOsc2.frequency.value = 30;
    const g2 = ac.createGain(); g2.gain.value = 0.5;
    engOsc.connect(engFilter); engOsc2.connect(g2); g2.connect(engFilter);
    engFilter.connect(engGain); engGain.connect(master);
    engOsc.start(); engOsc2.start();
    noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
    const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const ns = ac.createBufferSource(); ns.buffer = noiseBuf; ns.loop = true;
    const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2600; bp.Q.value = 1.2;
    driftGain = ac.createGain(); driftGain.gain.value = 0;
    ns.connect(bp); bp.connect(driftGain); driftGain.connect(master); ns.start();
  } catch (e) { ac = null; }
}
function beep(freq, dur = 0.15, type = 'square', vol = 0.18) {
  if (!ac) return;
  const o = ac.createOscillator(), g = ac.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(vol, ac.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + dur);
  o.connect(g); g.connect(master); o.start(); o.stop(ac.currentTime + dur + 0.02);
}
function noiseBurst(dur, f0, f1, vol = 0.35, type = 'bandpass') {
  if (!ac) return;
  const s = ac.createBufferSource(); s.buffer = noiseBuf;
  const f = ac.createBiquadFilter(); f.type = type; f.Q.value = 0.8;
  f.frequency.setValueAtTime(f0, ac.currentTime); f.frequency.exponentialRampToValueAtTime(f1, ac.currentTime + dur);
  const g = ac.createGain(); g.gain.setValueAtTime(vol, ac.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + dur);
  s.connect(f); f.connect(g); g.connect(master); s.start(); s.stop(ac.currentTime + dur);
}
const sfx = {
  boost: () => { noiseBurst(0.7, 400, 4000, 0.4); beep(220, 0.25, 'sawtooth', 0.08); },
  bump: () => { noiseBurst(0.18, 300, 80, 0.5, 'lowpass'); beep(70, 0.15, 'sine', 0.3); },
  hop: () => beep(520, 0.08, 'triangle', 0.12),
  lap: () => { beep(660, 0.12); setTimeout(() => beep(880, 0.2), 120); },
  win: () => [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => beep(f, 0.25, 'square', 0.15), i * 130)),
};

// ---------------- input ----------------
let steerInput = 0, touchId = null, x0 = 0, keyL = false, keyR = false;
const stick = $('stick'), knob = stick.querySelector('.knob');
const STICK_RANGE = () => Math.min(window.innerWidth * 0.26, 110);

canvas.addEventListener('pointerdown', e => {
  if (touchId !== null) return;
  touchId = e.pointerId; x0 = e.clientX;
  stick.style.left = x0 + 'px'; stick.style.top = e.clientY + 'px'; stick.style.display = 'block';
  knob.style.transform = 'translateX(0px)';
  e.preventDefault();
});
canvas.addEventListener('pointermove', e => {
  if (e.pointerId !== touchId) return;
  const R = STICK_RANGE();
  let dx = e.clientX - x0;
  if (Math.abs(dx) > R) { x0 = e.clientX - Math.sign(dx) * R; dx = Math.sign(dx) * R; stick.style.left = x0 + 'px'; }
  steerInput = dx / R;
  knob.style.transform = `translateX(${dx}px)`;
});
const release = e => {
  if (e.pointerId !== touchId) return;
  touchId = null; steerInput = 0; stick.style.display = 'none';
};
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);
window.addEventListener('keydown', e => { if (e.key === 'ArrowLeft' || e.key === 'a') keyL = true; if (e.key === 'ArrowRight' || e.key === 'd') keyR = true; });
window.addEventListener('keyup', e => { if (e.key === 'ArrowLeft' || e.key === 'a') keyL = false; if (e.key === 'ArrowRight' || e.key === 'd') keyR = false; });
function playerInput() {
  if (DEBUG_AUTO) return aiInput(player);
  if (keyL || keyR) return (keyR ? 1 : 0) - (keyL ? 1 : 0);
  return steerInput;
}

// ---------------- game state ----------------
let state = 'menu', countdown = 0, raceTime = 0, time = 0, finishOrder = [], shake = 0, lastCount = 0;
const hud = $('hud'), center = $('center'), toastEl = $('toast');

function popText(el, text) {
  el.textContent = text;
  el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
}

function startRace() {
  initAudio();
  placeOnGrid();
  finishOrder = [];
  raceTime = 0; countdown = 3.999; lastCount = 4;
  state = 'countdown';
  $('menu').classList.add('hidden'); $('finish').classList.add('hidden');
  hud.style.display = 'block';
  camState.init = false; camState.idx = undefined;
}
$('go').addEventListener('click', startRace);
$('again').addEventListener('click', startRace);

// ---------------- kart physics ----------------
const SPARK_COLS = ['#fff2a8', '#3aa8ff', '#ff7a1a'];

function driftLevel(c) { return c > 1.6 ? 2 : c > 0.75 ? 1 : 0; }

function updateKart(k, input, dt, racing) {
  const onRoad = Math.abs(k.lat) < CURB;
  let max = k.isPlayer && !k.finished ? MAX_SPEED : k.aiMax;
  if (!onRoad) max = OFFROAD_SPEED;
  if (k.boost > 0) { max = BOOST_SPEED; k.boost -= dt; }
  if (!racing) max = 0;
  const accel = k.boost > 0 ? 70 : 24;
  if (k.speed < max) k.speed = Math.min(max, k.speed + accel * dt * (1 - 0.55 * k.speed / Math.max(max, 1)));
  else k.speed = Math.max(max, k.speed - (onRoad ? 30 : 60) * dt);

  k.steer += (input - k.steer) * Math.min(1, dt * 14);
  const grip = Math.min(1, k.speed / 10);

  // drifting (player only, AI corners cleanly)
  if (k.isPlayer && racing && !k.finished) {
    if (!k.drift && Math.abs(input) > 0.72 && k.speed > 24 && onRoad) {
      k.drift = Math.sign(input); k.driftCharge = 0; k.hopT = 0.22; sfx.hop();
    } else if (k.drift && (input * k.drift < 0.3 || !onRoad || k.speed < 15)) {
      const lvl = driftLevel(k.driftCharge);
      if (lvl > 0 && onRoad) {
        k.boost = Math.max(k.boost, lvl === 2 ? 1.5 : 0.85);
        k.speed = Math.max(k.speed, MAX_SPEED + 4);
        shake = Math.max(shake, 0.35); sfx.boost();
        popText(toastEl, lvl === 2 ? 'SUPER TURBO!' : 'TURBO!');
      }
      k.drift = 0; k.driftCharge = 0;
    }
  }

  let rate;
  if (k.drift) {
    const s = clamp(k.steer * k.drift, -1, 1);
    rate = k.drift * (1.35 + 0.8 * s) * grip;
    k.driftCharge += dt * (0.7 + 0.5 * Math.max(0, s));
  } else {
    rate = k.steer * 2.15 * grip * (1 - 0.22 * k.speed / BOOST_SPEED);
  }
  k.h = wrapAngle(k.h - rate * dt);

  const dir = k.h + k.drift * 0.16;
  k.x += Math.sin(dir) * k.speed * dt;
  k.z += Math.cos(dir) * k.speed * dt;

  // track constraint
  const prevIdx = k.idx;
  k.idx = nearestIdx(k.x, k.z, k.idx);
  const p = pts[k.idx], r = rgt[k.idx];
  k.lat = (k.x - p.x) * r.x + (k.z - p.z) * r.z;
  if (Math.abs(k.lat) > WALL_LIMIT) {
    const sgn = Math.sign(k.lat);
    const push = k.lat - sgn * WALL_LIMIT;
    k.x -= r.x * push; k.z -= r.z * push; k.lat = sgn * WALL_LIMIT;
    const into = (Math.sin(k.h) * r.x + Math.cos(k.h) * r.z) * sgn;
    if (into > 0) {
      k.speed *= 1 - 0.55 * into;
      k.h = k.h + wrapAngle(hdg[k.idx] - k.h) * 0.6;
      k.drift = 0; k.driftCharge = 0;
      if (into > 0.15 && k.bump <= 0) {
        k.bump = 0.3;
        if (k.isPlayer) { shake = Math.max(shake, 0.5 * into + 0.15); sfx.bump(); }
        for (let i = 0; i < 8; i++) spawn(k.x + r.x * sgn * 1.5, 1, k.z + r.z * sgn * 1.5, rand(-6, 6), rand(4, 10), rand(-6, 6), 0.7, 0.55, pick(['#2f6fdf', '#ffd23a']));
      }
    }
  }
  if (k.bump > 0) k.bump -= dt;

  // laps
  if (prevIdx > N * 0.8 && k.idx < N * 0.2) {
    if (k.cp) {
      k.lap++; k.cp = false;
      if (k.lap > LAPS && !k.finished) {
        k.finished = true; k.finishTime = raceTime; finishOrder.push(k);
        if (k.isPlayer) onPlayerFinish();
      } else if (k.isPlayer && k.lap > 1) {
        popText(toastEl, k.lap === LAPS ? 'LETZTE RUNDE!' : `RUNDE ${k.lap}`); sfx.lap();
      }
    }
  } else if (prevIdx < N * 0.2 && k.idx > N * 0.8) {
    // drove backwards over the line
  }
  if (k.idx > N * 0.45 && k.idx < N * 0.55) k.cp = true;
  k.progress = k.lap * N + k.idx;

  // boost pads
  if (k.padCool > 0) k.padCool -= dt;
  for (const pd of pads) {
    if (circDist(k.idx, pd.idx) < 7 && Math.abs(k.lat - pd.lat) < 2.8 && k.padCool <= 0) {
      k.boost = Math.max(k.boost, 1.1); k.padCool = 0.6;
      k.speed = Math.max(k.speed, MAX_SPEED + 6);
      if (k.isPlayer) { sfx.boost(); shake = Math.max(shake, 0.3); }
    }
  }

  // particles
  const fx = Math.sin(k.h), fz = Math.cos(k.h);
  const rx = -fz, rz = fx;
  k.sparkT -= dt;
  if (k.sparkT <= 0) {
    k.sparkT = 0.016;
    if (k.drift) {
      const col = SPARK_COLS[driftLevel(k.driftCharge)];
      for (const s of [-1, 1]) {
        const bx = k.x - fx * 1.8 + rx * 1.9 * s, bz = k.z - fz * 1.8 + rz * 1.9 * s;
        spawn(bx, 0.3, bz, -fx * 4 + rx * s * rand(1, 4) + rand(-2, 2), rand(3, 7), -fz * 4 + rz * s * rand(1, 4) + rand(-2, 2), 0.3, 0.35, col, -30);
      }
    }
    if (k.boost > 0) {
      for (const s of [-0.7, 0.7]) {
        spawn(k.x - fx * 3.2 + rx * s, 1.1, k.z - fz * 3.2 + rz * s, -fx * 10 + rand(-1.5, 1.5), rand(0, 2), -fz * 10 + rand(-1.5, 1.5), 0.25, 0.7, pick(['#ffd23a', '#ff8a1f', '#ff4a1f']), 0);
      }
    }
    if (!onRoad && k.speed > 5) {
      spawn(k.x - fx * 2, 0.4, k.z - fz * 2, rand(-3, 3), rand(3, 6), rand(-3, 3), 0.5, 0.45, pick(['#7cc96a', '#8a6a3a']));
    }
  }

  // visuals
  if (k.hopT > 0) k.hopT -= dt;
  k.driftVis += ((k.drift ? -k.drift * 0.42 : 0) - k.driftVis) * Math.min(1, dt * 10);
  k.group.position.set(k.x, 0, k.z);
  k.group.rotation.y = k.h;
  k.body.rotation.y = k.driftVis;
  k.body.rotation.z = -k.steer * 0.07 * grip + (k.bump > 0 ? Math.sin(k.bump * 40) * 0.05 : 0);
  k.body.rotation.x = k.boost > 0 ? -0.05 : 0;
  k.body.position.y = k.hopT > 0 ? Math.sin(Math.PI * (1 - k.hopT / 0.22)) * 0.7 : 0;
  k.wheelSpin += k.speed * dt / 0.82;
  for (const w of k.wheels) w.rotation.x = k.wheelSpin;
  for (const f of k.front) f.rotation.y = -k.steer * 0.45 + k.driftVis * 0.6;
  k.head.rotation.y = -k.steer * 0.35;
}

function aiInput(k) {
  const look = (k.idx + 22 + Math.floor(k.speed * 0.35)) % N;
  const off = k.line + Math.sin(time * 0.5 + k.phase) * 1.8;
  const tx = pts[look].x + rgt[look].x * off, tz = pts[look].z + rgt[look].z * off;
  const desired = Math.atan2(tx - k.x, tz - k.z);
  const diff = wrapAngle(desired - k.h);
  return clamp(-diff * 2.6, -1, 1);
}

function collideKarts() {
  for (let a = 0; a < karts.length; a++) for (let b = a + 1; b < karts.length; b++) {
    const A = karts[a], B = karts[b];
    const dx = B.x - A.x, dz = B.z - A.z, d = Math.hypot(dx, dz);
    const R = 3.4;
    if (d < R && d > 0.001) {
      const push = (R - d) / 2, nx = dx / d, nz = dz / d;
      A.x -= nx * push; A.z -= nz * push; B.x += nx * push; B.z += nz * push;
      const avg = (A.speed + B.speed) / 2;
      A.speed = lerp(A.speed, avg, 0.3); B.speed = lerp(B.speed, avg, 0.3);
      if ((A.isPlayer || B.isPlayer) && A.bump <= 0 && B.bump <= 0) {
        shake = Math.max(shake, 0.25); sfx.bump(); A.bump = B.bump = 0.25;
      }
    }
  }
}

function ranking() {
  const unfinished = karts.filter(k => !k.finished).sort((a, b) => b.progress - a.progress);
  return [...finishOrder, ...unfinished];
}

function fmt(t) {
  const m = Math.floor(t / 60), s = Math.floor(t % 60), cs = Math.floor((t * 100) % 100);
  return `${m}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function onPlayerFinish() {
  const place = finishOrder.indexOf(player) + 1;
  popText(center, place === 1 ? 'SIEG!' : 'ZIEL!');
  sfx.win();
  for (let i = 0; i < 120; i++) {
    spawn(player.x + rand(-4, 4), rand(2, 6), player.z + rand(-4, 4), rand(-10, 10), rand(8, 22), rand(-10, 10), rand(1.2, 2.2), 0.6,
      pick(['#e8382f', '#2f6fdf', '#ffd23a', '#2fae4a', '#ffffff', '#8e4ad6']), -18);
  }
  state = 'finished';
  setTimeout(showResults, 2200);
}

function showResults() {
  const rank = ranking();
  const place = rank.indexOf(player) + 1;
  $('finishTitle').innerHTML = `<span class="${place === 1 ? 'a' : 'b'}">PLATZ ${place}!</span>`;
  $('results').innerHTML = rank.map((k, i) =>
    `<div class="row ${k.isPlayer ? 'me' : ''}"><span>${i + 1}. <span class="dot" style="background:${k.color}"></span>${k.name}</span><span>${k.finished ? fmt(k.finishTime) : '…'}</span></div>`
  ).join('');
  $('finish').classList.remove('hidden');
  hud.style.display = 'none';
}

// ---------------- minimap ----------------
const map = $('map'), mctx = map.getContext('2d');
const mapPad = 22, mapScale = Math.min((240 - mapPad * 2) / (maxX - minX), (240 - mapPad * 2) / (maxZ - minZ));
const mapX = x => mapPad + (x - minX) * mapScale + ((240 - mapPad * 2) - (maxX - minX) * mapScale) / 2;
const mapY = z => mapPad + (z - minZ) * mapScale + ((240 - mapPad * 2) - (maxZ - minZ) * mapScale) / 2;
function drawMap() {
  mctx.clearRect(0, 0, 240, 240);
  mctx.lineJoin = 'round';
  for (const [w, c] of [[22, 'rgba(0,0,0,.35)'], [14, '#f5f5f5']]) {
    mctx.beginPath();
    for (let i = 0; i <= N; i += 10) { const p = pts[i % N]; i ? mctx.lineTo(mapX(p.x), mapY(p.z)) : mctx.moveTo(mapX(p.x), mapY(p.z)); }
    mctx.closePath(); mctx.lineWidth = w; mctx.strokeStyle = c; mctx.stroke();
  }
  const p0 = pts[0];
  mctx.fillStyle = '#111'; mctx.fillRect(mapX(p0.x) - 3, mapY(p0.z) - 9, 6, 18);
  for (const k of [...karts].reverse()) {
    mctx.beginPath(); mctx.arc(mapX(k.x), mapY(k.z), k.isPlayer ? 11 : 8, 0, Math.PI * 2);
    mctx.fillStyle = k.color; mctx.fill();
    mctx.lineWidth = 3; mctx.strokeStyle = '#fff'; mctx.stroke();
  }
}

// ---------------- camera ----------------
const camState = { pos: new THREE.Vector3(), look: new THREE.Vector3(), init: false, fov: 70 };
function updateCamera(dt) {
  const k = player;
  const fx = Math.sin(k.h), fz = Math.cos(k.h);
  const portrait = window.innerHeight > window.innerWidth;
  const back = (portrait ? 12.5 : 10.5) + k.speed * 0.05;
  const want = new THREE.Vector3(k.x - fx * back, (portrait ? 6.2 : 5) + k.speed * 0.015, k.z - fz * back);
  const look = new THREE.Vector3(k.x + fx * 9, 1.4, k.z + fz * 9);
  if (!camState.init) { camState.pos.copy(want); camState.look.copy(look); camState.init = true; }
  camState.pos.lerp(want, 1 - Math.exp(-dt * 7));
  // keep the camera inside the walls so it never clips through bricks
  camState.idx = nearestIdx(camState.pos.x, camState.pos.z, camState.idx ?? k.idx);
  {
    const p = pts[camState.idx], r = rgt[camState.idx];
    const lat = (camState.pos.x - p.x) * r.x + (camState.pos.z - p.z) * r.z;
    const lim = WALL_IN - 1.2;
    if (Math.abs(lat) > lim) { const d = lat - Math.sign(lat) * lim; camState.pos.x -= r.x * d; camState.pos.z -= r.z * d; }
  }
  camState.look.lerp(look, 1 - Math.exp(-dt * 12));
  camera.position.copy(camState.pos);
  if (shake > 0) {
    camera.position.x += rand(-1, 1) * shake * 0.6;
    camera.position.y += rand(-1, 1) * shake * 0.4;
    shake = Math.max(0, shake - dt * 1.6);
  }
  camera.lookAt(camState.look);
  camera.rotation.z += k.driftVis * 0.08;
  const base = camera.userData.baseFov;
  const targetFov = base + (k.speed / MAX_SPEED) * 6 + (k.boost > 0 ? 10 : 0);
  camState.fov = lerp(camState.fov, targetFov, 1 - Math.exp(-dt * 5));
  camera.fov = camState.fov;
  camera.updateProjectionMatrix();
}

function menuCamera() {
  const k = player;
  const a = time * 0.25;
  camera.position.set(k.x + Math.cos(a) * 24, 8 + Math.sin(time * 0.3) * 2, k.z + Math.sin(a) * 24);
  camera.lookAt(k.x, 1.5, k.z);
  camera.fov = camera.userData.baseFov; camera.updateProjectionMatrix();
}

// ---------------- main loop ----------------
placeOnGrid();
for (const k of karts) updateKart(k, 0, 0, false);

let last = performance.now();
let mapT = 0;
function frame(now) {
  const dt = Math.min((now - last) / 1000, 1 / 20);
  last = now; time += dt;

  if (state === 'countdown') {
    countdown -= dt;
    const n = Math.ceil(countdown);
    if (n !== lastCount && n > 0) { lastCount = n; popText(center, String(n)); beep(440, 0.18); }
    if (countdown <= 0) { state = 'race'; popText(center, 'LOS!'); beep(880, 0.4); }
  }

  const racing = state === 'race' || state === 'finished';
  if (racing) raceTime += dt;

  if (state !== 'menu') {
    for (const k of karts) {
      let input;
      if (k.isPlayer && !k.finished) input = playerInput();
      else input = aiInput(k);
      if (!k.isPlayer || k.finished) {
        const gap = (player.progress - k.progress) / N;
        const base = k.isPlayer ? 40 : k.aiMax0;
        k.aiMax = base * clamp(1 + gap * 0.5, 0.88, 1.14);
      }
      updateKart(k, input, dt, racing);
    }
    collideKarts();
    updateCamera(dt);

    if (state === 'race' || state === 'countdown') {
      const rank = ranking();
      const pos = rank.indexOf(player) + 1;
      $('pos').innerHTML = `${pos}<small>/${karts.length}</small>`;
      $('lap').textContent = `Runde ${clamp(player.lap, 1, LAPS)}/${LAPS}`;
      $('time').textContent = fmt(raceTime);
    }
    mapT -= dt;
    if (mapT <= 0) { drawMap(); mapT = 1 / 20; }

    if (ac) {
      const t = ac.currentTime;
      const sp = player.speed;
      engOsc.frequency.setTargetAtTime(48 + sp * 3.1 + (player.boost > 0 ? 40 : 0), t, 0.05);
      engOsc2.frequency.setTargetAtTime(24 + sp * 1.55, t, 0.05);
      engFilter.frequency.setTargetAtTime(500 + sp * 40, t, 0.05);
      engGain.gain.setTargetAtTime(state === 'finished' ? 0.03 : 0.07, t, 0.1);
      driftGain.gain.setTargetAtTime(player.drift ? 0.12 : 0, t, 0.05);
    }
  } else {
    for (const k of karts) updateKart(k, 0, dt, false);
    menuCamera();
  }

  padTex.offset.y -= dt * 2.2;
  updateParticles(dt);

  sun.position.set(player.x + SUN_OFF.x, SUN_OFF.y, player.z + SUN_OFF.z);
  sun.target.position.set(player.x, 0, player.z);

  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
if (new URLSearchParams(location.search).has('debug')) window.__game = { karts, get state() { return state; }, get raceTime() { return raceTime; } };

document.addEventListener('visibilitychange', () => {
  if (!ac) return;
  if (document.hidden) ac.suspend(); else ac.resume();
});
