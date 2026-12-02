import * as THREE from './vendor/three.module.min.js';
import { createPost } from './post.js';
import { createFlier, createCanopy, STAND_Y, SHOULDER_Y } from './flier.js';
import { clamp, lerp, smooth, wrapAngle } from './util.js';
import { aeroStep, G } from './aero.js';
import { buildWorld, START_Y } from './world.js';
import { buildParcours, coursePitch, pitchFor } from './parcours.js';
import { buildRace, remainingDist, reachLeft, TARGET_R } from './race.js';

// ============================================================
//  Wingsuit Eden – jump, fly the valley, flare, pull, land.
// ============================================================

const $ = id => document.getElementById(id);
let seed = 12345;
const srand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const sr = (a, b) => a + srand() * (b - a);
const pick = arr => arr[Math.floor(srand() * arr.length)];
const params = new URLSearchParams(location.search);
const AUTO = params.has('auto');
// which mountain: 'eden' (the alpine valley) or 'city' (the high-rise harbour town). The world is built once
// at start-up, so changing the level reloads the page.
const LEVEL_KEY = 'wingsuit-level';
let LEVEL = params.get('level');
if (!LEVEL) { try { LEVEL = localStorage.getItem(LEVEL_KEY); } catch (e) {} }
LEVEL = LEVEL === 'city' ? 'city' : 'eden';
const CITY = LEVEL === 'city';


// ---------------- renderer ----------------
const canvas = $('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
const post = createPost(renderer);
let SCENE_DPR = Math.min(window.devicePixelRatio || 1, 1.6);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;

const scene = new THREE.Scene();
// the harbour town lies in a warm, humid haze
const FOG = new THREE.Color(CITY ? '#c6d6de' : '#bcd6ea');
scene.fog = new THREE.FogExp2(FOG, CITY ? 0.00023 : 0.00019);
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

scene.add(new THREE.HemisphereLight(CITY ? '#b4d0ee' : '#a9cdf5', CITY ? '#6a6f58' : '#5d6b3c', 1.15));
const sun = new THREE.DirectionalLight(CITY ? '#ffe2b8' : '#ffe6c2', 3.4);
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
      uTop: { value: new THREE.Color(CITY ? '#3a78c8' : '#2f6fc9') }, uHor: { value: FOG.clone() }, uSun: { value: SUN_OFF.clone().normalize() },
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


// ---------------- the world ----------------
const W = buildWorld({ scene, renderer, sunDir: SUN_OFF.clone().normalize(), level: LEVEL, fog: FOG });
const { groundH, groundOrWater, isWater, inSea, slopeAt, forNearObs, boxes, gates, wires, fences, traffic, falls, TX, TZ, SEA_Y } = W;
const PLAIN_Z = W.ZS;
// adaptive quality: if the frame rate drops during the flight, step down resolution and detail
const QUALITY = [
  { dpr: Math.min(window.devicePixelRatio || 1, 1.6), near: 190, grass: 16000, shadow: 2048 },
  { dpr: Math.min(window.devicePixelRatio || 1, 1.3), near: 150, grass: 11000, shadow: 2048 },
  { dpr: 1.0, near: 115, grass: 7000, shadow: 1024 },
  { dpr: 0.8, near: 80, grass: 3500, shadow: 1024 },
];
let qLevel = 0, qT = 0, qFrames = 0, qCool = 3;
function setQuality(l) {
  qLevel = l; const q = QUALITY[l];
  SCENE_DPR = q.dpr; post.setSize(window.innerWidth, window.innerHeight, SCENE_DPR);
  W.setTreeNear(q.near); W.grass.mesh.geometry.instanceCount = q.grass;
  if (sun.shadow.mapSize.x !== q.shadow) { sun.shadow.mapSize.set(q.shadow, q.shadow); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } }
}
function adaptQuality(dt) {
  if (state !== 'fly' || paused || replay.active) { qT = 0; qFrames = 0; return; }
  qCool -= dt; qT += dt; qFrames++;
  if (qT < 2) return;
  const fps = qFrames / qT; qT = 0; qFrames = 0;
  if (qCool <= 0 && fps < 40 && qLevel < QUALITY.length - 1) { setQuality(qLevel + 1); qCool = 3; }
}
const toLocal = (o, px, pz) => { const dx = px - o.x, dz = pz - o.z; return [dx * o.c - dz * o.s, dx * o.s + dz * o.c]; };
camera.userData.flag = W.startFlag;
const PC = buildParcours(W);
const RACE = buildRace(W, PC, scene);
let MODE = 'free';
// race state: player's progress along the course, finish, place
const RS = { finishT: 0, time: 0, pen: 0, miss: 0, place: 4, shown: 4, dnf: false, landedSeen: 0 };
let raceT = 0;

// ---------------- the flier ----------------
const SUIT = '#f4f1ea', WING = '#ff3f8e';
const flier = createFlier(scene);
const { rig, pivot, model } = flier;
const poseFlier = (sweep, legSpread, turn, flutter, standing) => flier.pose(sweep, legSpread, turn, flutter, standing, time);

// canopy
const canopy = createCanopy(['#ff5a1f', '#ffd23a', '#ff5a1f', '#2f6fdf', '#ff5a1f', '#ffd23a', '#ff5a1f']);
rig.add(canopy);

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
const BEST = { free: 0, rings: 0, race: 0 };
const BEST_KEY = { free: 'wingsuit-best', rings: 'wingsuit-best-rings', race: 'wingsuit-best-race' };
if (CITY) for (const k in BEST_KEY) BEST_KEY[k] += '-city';
try { for (const k in BEST) BEST[k] = +localStorage.getItem(BEST_KEY[k]) || 0; } catch (e) {}
const showBest = () => {
  const parts = [];
  if (BEST.free) parts.push(`Freeflight ${BEST.free.toLocaleString('de-CH')}`);
  if (BEST.rings) parts.push(`Parcours ${BEST.rings.toLocaleString('de-CH')}`);
  if (BEST.race) parts.push(`Rennen ${BEST.race.toLocaleString('de-CH')}`);
  $('best').textContent = parts.length ? 'Rekord: ' + parts.join(' · ') : '';
};
showBest();
// level name and the button that changes to the other mountain
$('lvlName').textContent = CITY ? 'PEAK CITY' : 'EDEN VALLEY';
$('lvlBtn').innerHTML = CITY ? '🏔️ Level wechseln: <b>Eden Valley</b>' : '🌆 Level wechseln: <b>Peak City</b>';
if (CITY) {
  $('tipLine').innerHTML = '🏙️ Durch die Schlucht unter den Brücken durch, dann zwischen den Hochhäusern hindurch – knapp an Türmen, Kran &amp; Autos vorbei = Bonus';
  $('tipLand').innerHTML = '🪂 Am Ende: Flare &amp; Schirm auf den Fussballplatz in der Rennbahn – oder flach und langsam auf Wiese/Strasse aufsetzen = Bauchlandung!';
}
$('lvlBtn').addEventListener('click', () => {
  const next = CITY ? 'eden' : 'city';
  try { localStorage.setItem(LEVEL_KEY, next); } catch (e) {}
  $('lvlBtn').textContent = 'Lade …'; $('lvlBtn').disabled = true;
  const u = new URL(location.href); u.searchParams.set('level', next);
  setTimeout(() => location.replace(u), 60);
});

const hud = $('hud'), toastEl = $('toast'), hintEl = $('hint'), chuteBtn = $('chute'), vign = $('vignette');
function toast(text) { toastEl.textContent = text; toastEl.classList.remove('pop'); void toastEl.offsetWidth; toastEl.classList.add('pop'); }
function hint(text) { if (text) { hintEl.textContent = text; hintEl.classList.add('on'); } else hintEl.classList.remove('on'); }

function resetPlayer() {
  Object.assign(P, { armed: false, apFlare: false, stall: false, cl: 0.5, gam: 0, V: 0, gamma: 0, h: 0, bank: 0, aoa: 0, brake: 0, stallT: 0, canopyT: 0, flightT: 0, dist: 0, maxV: 0,
    score: 0, prox: 0, proxScore: 0, mult: 1, highT: 0, knapp: 0, flare: 0, open: 0, land: 0, target: 0, lowT: 0, cause: '', pin: 0, slideBonus: 0 });
  P.nearIds = new Set();
  P.pos.set(0, START_Y, -1.2); P.vel.set(0, 0, 0);
  canopy.visible = false; canopy.scale.setScalar(1); canopy.position.set(0, SHOULDER_Y, 0); canopy.rotation.set(0, 0, 0); canopy.userData.k = 0; canopy.userData.settle(0);
  pivot.rotation.set(-Math.PI / 2, 0, 0);    // standing
  model.position.set(0, 0, 0);
  pivot.position.set(0, STAND_Y, 0);
  rig.position.copy(P.pos); rig.rotation.set(0, 0, 0);
}
resetPlayer();

function jump(mode) {
  if (mode === 'free' || mode === 'rings' || mode === 'race') MODE = mode;
  initAudio();
  PC.reset(); PC.group.visible = MODE === 'rings';
  Object.assign(RS, { finishT: 0, time: 0, pen: 0, miss: 0, place: 1, shown: 1, dnf: false, landedSeen: 0 }); raceT = 0;
  for (const b of RACE.bots) { b.ahead = false; b.wasAhead = false; }
  RACE.setVisible(MODE === 'race');
  for (const gt of gates) gt.done = false;
  resetPlayer();
  stopReplay(); paused = false; REC.length = 0; EVENTS.length = 0;
  state = 'exit'; stateT = 0;
  $('menu').classList.add('hidden'); $('end').classList.add('hidden');
  hud.style.display = 'block';
  camState.init = false; camState.h = undefined;
}
$('go').addEventListener('click', () => jump('free'));
$('goRings').addEventListener('click', () => jump('rings'));
$('goRace').addEventListener('click', () => jump('race'));
$('again').addEventListener('click', () => jump());
$('toMenu').addEventListener('click', () => {
  stopReplay(); resetPlayer(); state = 'menu'; PC.group.visible = false; RACE.setVisible(false);
  $('end').classList.add('hidden'); $('menu').classList.remove('hidden'); hud.style.display = 'none'; camState.init = false;
});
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
  if (slide) { toast('BAUCHLANDUNG GESCHAFFT! 🤘'); sfx.win(); raceFinish(); setTimeout(() => showEnd(true), 2400); return; }
  const dist = Math.hypot(P.pos.x - TX, P.pos.z - TZ);
  P.target = Math.round(Math.max(0, 1000 - dist * 12));
  P.land = quality === 2 ? 300 : quality === 1 ? 100 : 0;
  if (onObstacle) { P.land = 0; P.target = 0; toast(`Gelandet im ${onObstacle}! 😅`); }
  else if (dist < 5) { toast('VOLLTREFFER! 🎯'); sfx.win(); }
  else if (quality === 2) { toast('Sanfte Landung!'); sfx.ding(); }
  else if (quality === 0) toast('Autsch, harte Landung!');
  else toast('Gelandet!');
  for (let i = 0; i < 24; i++) spawn(P.pos.x, P.pos.y + 0.3, P.pos.z, sr(-4, 4), sr(1, 4), sr(-4, 4), sr(0.6, 1.2), sr(0.2, 0.5), '#b9a77a', -6);
  raceFinish();
  setTimeout(() => showEnd(true), 2400);
}

const ringBonus = () => MODE === 'rings' && PC.hits === PC.rings.length ? 1500 : 0;
const PLACE_BONUS = [3000, 2000, 1200, 600];
const raceBonus = () => MODE === 'race' && RS.finishT ? PLACE_BONUS[RS.place - 1] : 0;
function totalScore() {
  const rings = MODE === 'rings' ? PC.points + ringBonus() : 0;
  return Math.round(P.dist / 2 + P.proxScore + P.knapp + P.flare + P.open + P.land + P.target + P.slideBonus + rings + raceBonus());
}

// race results: everyone who reached the finish by time, then the rest
function raceRows(row) {
  const L = RACE.bots.map(b => ({ n: b.name, c: b.tint, t: b.finishT }));
  L.push({ n: 'Du', c: '#fff', t: RS.finishT ? RS.time : Infinity, me: true });
  L.sort((a, b) => a.t - b.t);
  const out = [row(RS.finishT ? `Rennen: Platz ${RS.place}` : 'Rennen', RS.finishT ? '+' + raceBonus() : 'nicht im Ziel')];
  L.forEach((e, i) => out.push(`<div class="row"${e.me ? ' style="font-weight:900"' : ''}><span><span style="color:${e.c}">●</span> ${i + 1}. ${e.n}</span><span>${isFinite(e.t) ? e.t.toFixed(1) + ' s' : '–'}${e.me && RS.pen ? ` <small style="opacity:.75">(+${RS.pen.toFixed(1)} Strafe)</small>` : ''}</span></div>`));
  if (RS.dnf) out.push(row('Landeplatz verfehlt', Math.round(RS.miss) + ' m'));
  return out;
}

function showEnd(landed) {
  startReplay(!landed);
  hud.style.display = 'none'; vign.style.opacity = 0;
  const total = landed ? totalScore() : 0;
  const rec = total > BEST[MODE];
  if (rec) { BEST[MODE] = total; try { localStorage.setItem(BEST_KEY[MODE], total); } catch (e) {} }
  const raceTitle = MODE === 'race' && RS.finishT ? (RS.place === 1 ? 'SIEG! 🏆' : `PLATZ ${RS.place}`) : '';
  $('endTitle').textContent = landed ? (raceTitle || (rec && total > 0 ? 'NEUER REKORD!' : 'GELANDET!')) : 'CRASH!';
  const row = (a, b) => `<div class="row"><span>${a}</span><span>${b}</span></div>`;
  const ringRows = MODE === 'rings' ? [row('Ringe', `${PC.hits} / ${PC.rings.length}`), row('Ring-Punkte (Mitte ' + PC.centre + ')', PC.points), ringBonus() ? row('Alle Ringe!', ringBonus()) : '']
    : MODE === 'race' ? raceRows(row) : [];
  const dist = Math.hypot(P.pos.x - TX, P.pos.z - TZ);
  $('res').innerHTML = landed ? [
    ...ringRows,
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
    ...ringRows,
    row('Flugzeit', P.flightT.toFixed(1) + ' s'),
    row('Strecke', Math.round(P.dist) + ' m'),
    row('Max. Speed', Math.round(P.maxV * 3.6) + ' km/h'),
    `<div class="row tot"><span>Total</span><span>0</span></div>`,
  ].join('');
  $('end').classList.remove('hidden');
  showBest();
}

const BOX_BONUS = new Set(['Felsvorsprung', 'Felsbogen', 'Felsdach', 'Klemmblock', 'Kranausleger', 'Hochhaus', 'Altbau', 'Tribüne', 'Riesenrad', 'Hafenkran', 'Container', 'Fähranleger', 'Lagerhalle']);
const TOWN_WALL = new Set(['Hochhaus', 'Altbau', 'Tribüne']);
const KNAPP_BONUS = { Hochhaus: 70, Altbau: 60, Tribüne: 150, Riesenrad: 300, Hafenkran: 250, Container: 60, Fähranleger: 80, Lagerhalle: 80, Flutlicht: 150, Antenne: 200, Uhrturm: 100, Felsvorsprung: 150, Felsbogen: 200, Felsdach: 200, Klemmblock: 200, Felswand: 12, Kran: 300, Kranausleger: 300, Rohbau: 150, Garage: 80, Brückenpfeiler: 150, Brücke: 150, Auto: 120, Laterne: 60, Felsblock: 100, Felsturm: 150, Kirchturm: 250, Burgturm: 200, Strommast: 150, Windrad: 150, Mast: 70, Kirche: 120, Haus: 90, Scheune: 90, Heustadel: 80, Hütte: 80, Silo: 90, Burg: 120, Baum: 25, Felsen: 30 };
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

// ---------------- race ----------------
function raceStep() {
  if (RS.finishT || RS.dnf) return;
  // live place: who has less way to go (bots already on the pitch are ahead)
  const me = remainingDist(W, P.pos.x, P.pos.y, P.pos.z, state === 'canopy');
  const R = RACE.remaining(P.flightT);
  RACE.bots.forEach((b, i) => { b.ahead = R[i] < 0 || R[i] < me + (b.ahead ? 1.5 : -1.5); });   // a little hysteresis
  RS.place = 1 + RACE.bots.filter(b => b.ahead).length;
  const landedNow = RACE.bots.filter(b => P.flightT >= b.finishT);
  if (landedNow.length > RS.landedSeen && toastCool <= 0) {
    const b = landedNow.sort((a, c) => c.finishT - a.finishT)[0];
    RS.landedSeen = landedNow.length;
    toast(`${b.name} ist gelandet!`); toastCool = 1.5; RS.shown = RS.place;
    for (const o of RACE.bots) o.wasAhead = o.ahead;
    return;
  }
  if (P.flightT > 4 && RS.place !== RS.shown && toastCool <= 0) {
    if (RS.place < RS.shown) { toast(`ÜBERHOLT! Platz ${RS.place}`); tone(990, 0.12, 'square', 0.07); }
    else { const b = RACE.bots.find(b => b.ahead && !b.wasAhead); toast(`${b ? b.name : 'Bot'} zieht vorbei – Platz ${RS.place}`); }
    RS.shown = RS.place; toastCool = 1.2;
    for (const o of RACE.bots) o.wasAhead = o.ahead;
  }
}
// touchdown: the race time counts, landing outside the circle costs 1 s per 5 m
function raceFinish() {
  if (MODE !== 'race' || RS.finishT || RS.dnf) return;
  RS.miss = Math.hypot(P.pos.x - TX, P.pos.z - TZ);
  if (RS.miss > 150) { RS.dnf = true; RS.place = 4; toast('Landeplatz verfehlt!'); return; }
  RS.finishT = P.flightT;
  RS.pen = Math.max(0, RS.miss - TARGET_R) / 5;
  RS.time = RS.finishT + RS.pen;
  RS.place = 1 + RACE.bots.filter(b => b.finishT < RS.time).length;
  toast(RS.place === 1 ? `SIEG! 🏆 ${RS.time.toFixed(1)} s` : `PLATZ ${RS.place} · ${RS.time.toFixed(1)} s`);
  EVENTS.push({ t: P.flightT, label: RS.place === 1 ? 'SIEG!' : `ZIEL · PLATZ ${RS.place}`, pts: raceBonus() });
  sfx.win(); toastCool = 2;
}

// ---------------- flight physics ----------------
const AP_K = +(params.get('apk') || 1.5), AP_G = +(params.get('apg') || 2.2);
function autopilot() {
  // used for testing (?auto): follow the valley, keep ~90 m AGL, flare & deploy near the target
  const ahead = P.pos.z > W.RZ0 - 200 && P.pos.z < W.RZ1 ? 90 : 200;
  const tz = Math.min(P.pos.z + ahead, TZ - 120), tx = tz >= TZ - 140 ? TX : W.autoPathX(tz);
  const dTarget = Math.hypot(P.pos.x - TX, P.pos.z - TZ);
  // race: after the last bridge leave the ravine and glide straight for the pitch (like the bots)
  const home = MODE === 'race' && P.pos.z > RACE.leaveZ;
  const ring = MODE !== 'free' && state === 'fly' && !home ? PC.rings[PC.next] : null;
  let desired = state === 'canopy' || dTarget < 500 ? Math.atan2(TX - P.pos.x, TZ - P.pos.z) : Math.atan2(tx - P.pos.x, tz - P.pos.z);
  let cWant = 0, cGy = 0, cLa = 25;
  if (ring) {
    // parcours: fly the course line the rings were laid out on, with the same pilot as its simulation
    const ln = PC.line;
    let j = PC.ai || 0, bd = Infinity;
    for (let k = Math.max(0, j - 5); k < Math.min(ln.length, j + 60); k++) { const q = ln[k], dd = (q.x - P.pos.x) ** 2 + (q.z - P.pos.z) ** 2; if (dd < bd) { bd = dd; j = k; } }
    PC.ai = j;
    const at = a => ln[Math.min(ln.length - 1, j + a)];
    // steer along the line: its direction plus a correction for the sideways offset (Stanley)
    const stanley = (x0, z0, lh) => { const e = (P.pos.x - x0) * Math.cos(lh) - (P.pos.z - z0) * Math.sin(lh); return lh - Math.atan2(AP_K * e, Math.max(P.V, 20)); };
    const p0 = at(0), p1 = at(Math.round(Math.max(12, P.V * 0.5) / 4));
    desired = stanley(p0.x, p0.z, Math.atan2(p1.x - p0.x, p1.z - p0.z));
    // close to the next ring (and not past it yet): line up with its axis
    const past = (P.pos.x - ring.x) * ring.nx + (P.pos.z - ring.z) * ring.nz > -2;
    const dr = past ? 1e9 : Math.hypot(ring.x - P.pos.x, ring.z - P.pos.z);
    if (dr < 70) desired = stanley(ring.x, ring.z, ring.yaw);
    // height: the same pilot as the course simulation, aiming at the ring when close
    cLa = Math.max(25, P.V);
    cWant = at(Math.round(cLa / 4)).want;
    if (dr < cLa + 10) { cWant = ring.y + 1; cLa = Math.max(20, dr); }
    cGy = [[0, Math.max(groundOrWater(P.pos.x, P.pos.z), at(0).floor)]];
    for (const a of [2, 5, 9, 12]) cGy.push([a * 4, at(a).floor]);
  }
  let best = desired, bestCost = Infinity;
  if (state === 'fly' && !ring) {
    for (let k = -8; k <= 8; k++) {
      const hh = desired + k * 0.09;
      let blocked = 0;
      for (let d = 30; d <= 190; d += 20) {
        const gx = P.pos.x + Math.sin(hh) * d, gz = P.pos.z + Math.cos(hh) * d;
        const allowed = P.pos.y - d * 0.33 + 25;
        blocked = Math.max(blocked, groundH(gx, gz) - allowed);
        const py = P.pos.y - d * 0.4;
        for (const b of W.boxesNear(gx, gz)) {
          if (Math.abs(gx - b.x) > b.hx + b.hz + 8 || Math.abs(gz - b.z) > b.hx + b.hz + 8) continue;
          const [lx, lz] = toLocal(b, gx, gz);
          if (Math.abs(lx) < b.hx + 4 && Math.abs(lz) < b.hz + 4 && Math.abs(py - b.y) < b.hy + 6) blocked = Math.max(blocked, 30);
        }
      }
      const cost = (blocked > 0 ? 1000 + blocked * 10 : 0) + Math.abs(k);
      if (cost < bestCost) { bestCost = cost; best = hh; }
    }
  }
  const diff = wrapAngle(best - P.h);
  const agl = P.pos.y - groundOrWater(P.pos.x, P.pos.z);
  // predicted height above the ground over the next ~2 s along the current flight path
  let aglAhead = agl;
  for (const d of [15, 30, 45, 60, 80]) {
    const k = d / Math.max(P.V, 20);
    const y = P.pos.y + P.vel.y * k;
    aglAhead = Math.min(aglAhead, y - groundOrWater(P.pos.x + P.vel.x * k, P.pos.z + P.vel.z * k));
  }
  const inRavine = P.pos.z > W.RZ0 + 60 && P.pos.z < W.RZ1 - 40 && W.ravDist(P.pos.x, P.pos.z) < 25;
  let pitch = clamp(((inRavine ? 20 : 40) - aglAhead) / 18, -0.6, 0.9);
  if (ring) pitch = coursePitch(P.V, P.pos.y, cWant, cLa, cGy, 51, 62, P.gam);
  else if (!P.armed) pitch = aglAhead < 14 ? 0.5 : 0;   // free flight: hands off during the exit
  else pitch = Math.min(pitch, (P.V * 3.6 - 150) / 40);   // a good pilot doesn't pull when slow
  if (state === 'fly' && P.pos.z > TZ - 520 && !ring) pitch = 1;
  let roll = clamp(-diff * (ring ? AP_G : 2.2), -1, 1);
  const hT = P.pos.y - groundH(TX, TZ);
  if (home && state === 'fly') {
    if (reachLeft(hT, dTarget) < 15 || agl < 35) P.apFlare = true;
    pitch = P.apFlare ? 1 : pitchFor(P.V, clamp(-0.38 + (P.V - 51) * 0.03, -0.6, -0.15));
    roll = clamp(-wrapAngle(Math.atan2(TX - P.pos.x, TZ - P.pos.z) - P.h) * 2.2, -1, 1);
  }
  if (state === 'canopy') {
    pitch = agl < 5 ? 1 : 0;
    // S-turns while too high for a straight final
    const excess = hT - 3 - dTarget / 2.85;
    const off = excess > 3 && dTarget > 45 && P.canopyT > 2.2 ? (Math.floor(P.canopyT / 3.2) % 2 ? 1 : -1) * Math.min(1.3, excess / 10) : 0;
    roll = P.canopyT < 2.2 ? 0 : clamp(-wrapAngle(desired + off - P.h) * 1.6, -1, 1);
  }
  return { roll, pitch };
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
  const fwd = 12.5 - 8 * P.brake;                                    // canopy glides about 3:1
  const sink = 4.2 - 2.4 * P.brake + Math.abs(inp.roll) * 1.6 + stall;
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
    pivot.position.y = STAND_Y - Math.sin(Math.min(stateT / 0.35, 1) * Math.PI) * 0.35;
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

  const prevX = P.pos.x, prevY = P.pos.y, prevZ = P.pos.z;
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
        bonus(KNAPP_BONUS[o.kind] || 50, `KNAPP! ${o.kind}`, o.kind !== 'Baum' && o.kind !== 'Felswand');
      }
    });
  }

  // landmark boxes (bridge, rock arch) and fly-through gates
  let hitBox = null, wallD = 1e9;       // wallD: distance to the nearest building (the town's walls count like ground for proximity)
  for (const b of W.boxesNear(P.pos.x, P.pos.z)) {
    const [lx, lz] = toLocal(b, P.pos.x, P.pos.z);
    if (TOWN_WALL.has(b.kind)) wallD = Math.min(wallD, Math.hypot(Math.max(Math.abs(lx) - b.hx, 0), Math.max(Math.abs(lz) - b.hz, 0), Math.max(Math.abs(P.pos.y - b.y) - b.hy, 0)));
    if (Math.abs(lx) < b.hx + 0.8 && Math.abs(lz) < b.hz + 0.8 && Math.abs(P.pos.y - b.y) < b.hy + 0.8) hitBox = b;
    else if (state === 'fly' && BOX_BONUS.has(b.kind) && !P.nearIds.has(b.id) && Math.abs(lx) < b.hx + 6 && Math.abs(lz) < b.hz + 6 && Math.abs(P.pos.y - b.y) < b.hy + 6) { P.nearIds.add(b.id); bonus(KNAPP_BONUS[b.kind], `KNAPP! ${b.kind}`); }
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

  // skimming the tarn
  if (state === 'fly' && overWater && agl < 14 && !P.nearIds.has('lake') && W.inLake(P.pos.x, P.pos.z)) { P.nearIds.add('lake'); bonus(400, 'TIEF ÜBER DEN SEE!'); }

  if ((state === 'fly' || state === 'canopy') && MODE === 'race') raceStep();
  if (state === 'fly' && MODE === 'race' && AUTO) PC.check(prevX, prevY, prevZ, P.pos.x, P.pos.y, P.pos.z);   // the (hidden) rings guide the test autopilot
  if (state === 'fly' && MODE === 'rings') {
    for (const ev of PC.check(prevX, prevY, prevZ, P.pos.x, P.pos.y, P.pos.z)) {
      if (ev.type === 'hit') {
        const n = ev.ring.i + 1;
        toast(`RING ${n}/${PC.rings.length}${ev.centre ? ' · MITTE' : ''} +${ev.pts}${ev.mult > 1 ? ' x' + ev.mult : ''}`); toastCool = 0.7;
        tone(ev.centre ? 1180 : 880, 0.12, 'square', 0.08); tone(ev.centre ? 1760 : 1320, 0.18, 'square', 0.07, 0.07);
        EVENTS.push({ t: P.flightT, label: `RING ${n}${ev.ring.label ? ' · ' + ev.ring.label : ''}`, pts: ev.pts });
        if (PC.next >= PC.rings.length) { toast(PC.hits === PC.rings.length ? 'ALLE RINGE! +1500' : `PARCOURS: ${PC.hits}/${PC.rings.length}`); sfx.win(); }
      } else { toast(`Ring ${ev.ring.i + 1} verpasst`); toastCool = 0.7; }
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
      return crash(overWater ? W.waterName(P.pos.x, P.pos.z) : 'Boden');
    }
    if (hitOb) return crash(hitOb.kind);
    if (hitBox) return crash(hitBox.kind);
    if (hitLine) return crash(hitLine);
    // proximity score: the lower and faster, the more; staying low raises the multiplier (up to x5)
    const near = Math.min(agl, wallD);
    if (near < 40) {
      const k = (40 - near) / 40;
      P.proxScore += dt * k * k * 260 * (P.V / 55) * P.mult;
      if (near < 22) {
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
    const late = P.pos.z > TZ - 600;
    chuteBtn.classList.toggle('urgent', late && P.V * 3.6 < 130);
    const reach = MODE === 'race' && P.pos.z > RACE.leaveZ - 150 ? reachLeft(P.pos.y - groundH(TX, TZ), Math.hypot(P.pos.x - TX, P.pos.z - TZ)) : Infinity;
    if (P.stall && !late) hint('⚠️ STRÖMUNGSABRISS – nicht ziehen!');
    else if (reach < 0) hint('⚠️ Zu tief für den Kreis – sofort öffnen!');
    else if (reach < 60) hint('⬇️ Jetzt flaren & 🪂 – sonst reicht es nicht');
    else if (MODE === 'race' && P.pos.z > RACE.leaveZ - 150) hint('');
    else if (late && agl < 260) hint('⬇️ Jetzt hochziehen (Flare), dann 🪂');
    else hint('');
    if (AUTO && (MODE === 'race' ? P.apFlare && P.V < 40.5 && P.gam > -0.4 : P.V * 3.6 < 148 && P.flightT > 5 && P.pos.z > TZ - 480)) deploy();
  } else if (state === 'canopy') {
    if (agl < 0.4) {
      P.pos.y = g;
      if (overWater) return crash(inSea(P.pos.x, P.pos.z) ? 'Wasserlandung im Meer' : W.inLake(P.pos.x, P.pos.z) ? 'Wasserlandung im See' : 'Wasserlandung im Bach');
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
    pivot.position.y = lerp(pivot.position.y, STAND_Y, Math.min(1, dt * 3));
    model.rotation.set(0, 0, 0);
    if (state === 'landed') poseFlier(0, 0, 0, 0, true); else flier.poseCanopy(P.brake, P.bank, time);
    canopy.position.y = pivot.position.y + SHOULDER_Y - STAND_Y;
    if (state === 'landed') {
      // the canopy falls back behind the pilot and deflates, still on its lines
      const k = canopy.userData.k = Math.min(1, canopy.userData.k + dt * 0.7), e = k * k * (3 - 2 * k);
      canopy.userData.settle(e);
      canopy.rotation.x = lerp(-P.brake * 0.25, -1.86, e);
      canopy.rotation.z = lerp(canopy.rotation.z, 0, dt * 3);
    } else {
      canopy.rotation.z = P.bank * 0.6;
      canopy.rotation.x = -P.brake * 0.25;
    }
  } else {
    flier.pose(0, 0, 0, 0, true, time, state === 'exit' ? Math.sin(Math.min(stateT / 0.35, 1) * Math.PI) : 0);   // knees bend for the push-off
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
    want = _v.set(Math.sin(a) * 6 - 3, START_Y + 9, -Math.cos(a) * 6 - 12);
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
  const nr = MODE === 'rings' && state === 'fly' ? PC.rings[PC.next] : null;
  const dx = (nr ? nr.x : TX) - P.pos.x, dz = (nr ? nr.z : TZ) - P.pos.z;
  const bearing = wrapAngle(Math.atan2(dx, dz) - P.h);
  navI.style.transform = `rotate(${-bearing}rad)`;
  const d = Math.hypot(dx, dz);
  const ds = d > 1000 ? (d / 1000).toFixed(1) + ' km' : Math.round(d) + ' m';
  if (MODE === 'race') navS.textContent = P.flightT < 1.5 ? `Rennen · Landekreis ${ds}` : `Platz ${RS.place}/4 · Landekreis ${ds}`;
  else if (nr) { const dy = nr.y - P.pos.y; navS.textContent = `Ring ${nr.i + 1}/${PC.rings.length} · ${ds} · ${dy > 3 ? '▲' : dy < -3 ? '▼' : '●'}`; }
  else navS.textContent = MODE === 'rings' ? `${PC.hits}/${PC.rings.length} Ringe · Landeplatz ${ds}` : ds;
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
// stationary cameras along the line, all of them track the pilot (pan + zoom)
const CAM_MODES = ['side', 'ahead', 'below', 'high', 'tele', 'behind'];
const MODE_NAMES = { side: 'Streckenrand', ahead: 'Frontal', below: 'Boden-Cam', high: 'Hang-Cam', tele: 'Tele', behind: 'Hinterher' };
// vertical extent of the scene around the pilot (metres): the lens zooms so the pilot stays readable
const MODE_FRAME = { side: 70, ahead: 60, below: 0, high: 80, tele: 55, behind: 65 };
function buildClips(crashed) {
  if (REC.length < 40) return [];
  const t0 = REC[0].t + 6, tEnd = REC[REC.length - 1].t;
  // highlights: bonus moments first, then the lowest fast passes
  const cands = EVENTS.filter(e => e.t > t0).map(e => ({ t: e.t, w: 3 + e.pts / 100, label: e.label }));
  for (let i = 20; i < REC.length - 20; i += 4) {
    const a = REC[i];
    if (a.t < t0 || a.agl > 20) continue;
    let isMin = true;
    for (let k = i - 20; k <= i + 20 && isMin; k += 2) if (REC[k].agl < a.agl) isMin = false;
    if (isMin) cands.push({ t: a.t, w: (20 - a.agl) / 4 * (a.V / 55), label: `${Math.round(a.agl * 10) / 10} m über Grund` });
  }
  cands.sort((a, b) => b.w - a.w);
  const picked = [];
  for (const c of cands) {
    if (picked.length >= (crashed ? 5 : 6)) break;
    if (crashed && c.t > tEnd - 3.5) continue;
    if (picked.some(p => Math.abs(p.t - c.t) < 3)) continue;
    picked.push(c);
  }
  if (!picked.length && !crashed) {   // nothing special: show the lowest moment
    let lo = REC[0]; for (const a of REC) if (a.t > t0 && a.agl < lo.agl) lo = a;
    picked.push({ t: lo.t, label: `${Math.round(lo.agl)} m über Grund` });
  }
  picked.sort((a, b) => a.t - b.t);
  const clips = picked.map(c => ({ key: c.t, start: Math.max(REC[0].t, c.t - 3.2), end: Math.min(tEnd, c.t + 2.6), label: c.label, speed: 1 }));
  if (crashed) clips.push({ key: tEnd, start: Math.max(REC[0].t, tEnd - 4), end: tEnd, label: 'CRASH: ' + P.cause, speed: 1, crash: true });
  let prev = '';
  for (const c of clips) {
    c.mode = pick(CAM_MODES.filter(m => m !== prev)); prev = c.mode;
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
function stopReplay() { replay.active = false; replayLabel.style.display = 'none'; camera.up.set(0, 1, 0); trail.visible = false; }
// smoke trail behind the pilot in replays (like the smoke wingsuit pilots wear for shows)
const TRAIL_N = 70, TRAIL_AGE = 3.2;
const trail = (() => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL_N * 2 * 3), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(TRAIL_N * 2 * 4), 4));
  const idx = [];
  for (let i = 0; i < TRAIL_N - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
  g.setIndex(idx);
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  m.frustumCulled = false; m.visible = false; m.renderOrder = 3;
  scene.add(m);
  return m;
})();
const _tp = {}, _tq = {}, _tc0 = new THREE.Color('#ff4fa8'), _tc1 = new THREE.Color('#8b5cf6'), _tcol = new THREE.Color();
function updateTrail(t, a) {
  const pos = trail.geometry.attributes.position.array, col = trail.geometry.attributes.color.array;
  const t0 = Math.max(REC[0].t, t - TRAIL_AGE);
  for (let i = 0; i < TRAIL_N; i++) {
    const u = i / (TRAIL_N - 1), tt = lerp(t, t0, u), age = t - tt;
    sampleAt(tt, _tp); sampleAt(Math.max(t0, tt - 0.05), _tq);
    // smoke leaves the feet: ~1.8 m behind and a bit below the pilot
    const hx = Math.sin(_tp.h), hz = Math.cos(_tp.h);
    const px = _tp.x - hx * 1.8, py = _tp.y - 0.3 + age * 0.6, pz = _tp.z - hz * 1.8;
    let tx = _tp.x - _tq.x, ty = _tp.y - _tq.y, tz = _tp.z - _tq.z;
    const vx = camera.position.x - px, vy = camera.position.y - py, vz = camera.position.z - pz;
    let sx = ty * vz - tz * vy, sy = tz * vx - tx * vz, sz = tx * vy - ty * vx;
    const sl = Math.hypot(sx, sy, sz) || 1, w = 0.35 + age * 1.6;
    sx = sx / sl * w; sy = sy / sl * w; sz = sz / sl * w;
    const k = i * 6;
    pos[k] = px - sx; pos[k + 1] = py - sy; pos[k + 2] = pz - sz;
    pos[k + 3] = px + sx; pos[k + 4] = py + sy; pos[k + 5] = pz + sz;
    _tcol.copy(_tc0).lerp(_tc1, u);
    const al = Math.pow(1 - u, 1.4) * 0.8 * (tt <= REC[0].t ? 0 : 1);
    for (const o of [i * 8, i * 8 + 4]) { col[o] = _tcol.r; col[o + 1] = _tcol.g; col[o + 2] = _tcol.b; col[o + 3] = al; }
  }
  trail.geometry.attributes.position.needsUpdate = true;
  trail.geometry.attributes.color.needsUpdate = true;
  trail.visible = true;
}
function beginClip() {
  const c = replay.clips[replay.i];
  replay.t = c.start;
  const k = sampleAt(c.key, {});
  const fx = Math.sin(k.h), fz = Math.cos(k.h), rx = -fz, rz = fx;
  // points along the clip the camera has to see
  const path = [0, 0.25, 0.5, 0.75, 1].map(t => sampleAt(lerp(c.start, c.end, t), {}));
  const clear = (cx, cy, cz) => {
    for (const p of path) for (let s2 = 1; s2 < 20; s2++) {
      const t = s2 / 20, x = lerp(cx, p.x, t), z = lerp(cz, p.z, t), y = lerp(cy, p.y, t);
      if (groundOrWater(x, z) + 1.5 > y) return false;
      if (CITY) for (const b of W.boxesNear(x, z)) { const [lx, lz] = toLocal(b, x, z); if (Math.abs(lx) < b.hx + 1 && Math.abs(lz) < b.hz + 1 && Math.abs(y - b.y) < b.hy + 1) return false; }
    }
    return true;
  };
  const gen = () => {
    const sd = srand() < 0.5 ? -1 : 1, r = () => srand();
    switch (c.mode) {
      case 'side': return [sd * (45 + r() * 55), -20 + r() * 60, -5 + r() * 20, false];
      case 'ahead': return [sd * (12 + r() * 30), 90 + r() * 80, r() * 18, false];
      case 'below': return [sd * (4 + r() * 12), 25 + r() * 35, 0, true];
      case 'high': return [sd * (50 + r() * 60), -20 + r() * 60, 20 + r() * 25, false];
      case 'behind': return [sd * (5 + r() * 20), -(40 + r() * 40), 8 + r() * 15, false];
      default: return [sd * (160 + r() * 100), r() * 100, 10 + r() * 35, false];
    }
  };
  let best = null;
  for (let tries = 0; tries < 40; tries++) {
    const [lat, ahead, up, onGround] = gen();
    const x = clamp(k.x + rx * lat + fx * ahead, W.X0 + 20, W.X1 - 20), z = clamp(k.z + rz * lat + fz * ahead, W.Z0 + 20, W.Z1 - 20);
    const gy = groundOrWater(x, z);
    const y = onGround ? gy + 1.5 : Math.max(gy + 3, k.y + up);
    if (!clear(x, y, z)) continue;
    const pitch = Math.abs(Math.atan2(y - k.y, Math.hypot(x - k.x, z - k.z)));
    const score = pitch + srand() * 0.25;          // prefer a level view: more landscape and horizon
    if (!best || score < best.score) best = { x, y, z, score };
    if (best.score < 0.3) break;
  }
  const f = replay.fixed;
  if (best) f.set(best.x, best.y, best.z);
  else {
    // nothing clear: rise above the moment
    f.set(k.x - fx * 40 + rx * 30, 0, k.z - fz * 40 + rz * 30);
    f.y = Math.max(groundOrWater(f.x, f.z) + 3, k.y + 20);
    for (let it = 0; it < 30 && !clear(f.x, f.y, f.z); it++) f.y += 8;
  }
  replay.look = null; replay.snap = true;
  replayLabel.innerHTML = `<b>▶ REPLAY</b> ${c.label} · ${MODE_NAMES[c.mode]}`;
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
const _rl = new THREE.Vector3();
function replayUpdate(dt) {
  let c = replay.clips[replay.i];
  replay.t += dt * c.speed;
  if (replay.t >= c.end) {
    if (c.crash) {
      const a = REC[REC.length - 1];
      for (let i = 0; i < 40; i++) spawn(a.x, a.y + 1, a.z, sr(-8, 8), sr(3, 12), sr(-8, 8), sr(0.8, 1.6), sr(0.3, 0.9), pick(['#8b6b4a', '#6f8f4a', '#a08a6a', SUIT, WING]));
      shake = 0.5;
    }
    replay.i = (replay.i + 1) % replay.clips.length;
    beginClip();
    c = replay.clips[replay.i];
  }
  const a = sampleAt(replay.t, replay.cur);
  applyPose(a);
  replay.pos.set(a.x, a.y, a.z);
  // camera operator: fixed tripod, pans after the pilot with a little lag, zooms to keep him framed
  camera.position.copy(replay.fixed);
  if (shake > 0) { camera.position.x += sr(-1, 1) * shake * 0.3; camera.position.y += sr(-1, 1) * shake * 0.3; shake = Math.max(0, shake - dt * 1.5); }
  // zoom so the pilot stays readable, pilot a little below the centre so the landscape shows
  const dist = camera.position.distanceTo(_rl.set(a.x, a.y, a.z));
  const F = MODE_FRAME[c.mode];
  const fovT = F ? clamp(2 * Math.atan(F / 2 / dist) * 180 / Math.PI, 18, 70) : 80;
  const fov = replay.snap ? fovT : lerp(camera.fov, fovT, 1 - Math.exp(-dt * 4));
  // the lower half of the screen holds the results / pause buttons: keep the pilot in the upper half
  const lift = -dist * Math.tan(fov * Math.PI / 360) * 0.32;
  _rl.y += lift;
  if (!replay.look) replay.look = _rl.clone();
  replay.look.lerp(_rl, 1 - Math.exp(-dt * c.speed * 14));
  camera.up.set(0, 1, 0);
  camera.lookAt(replay.look);
  camera.fov = fov; replay.snap = false;
  updateTrail(replay.t, a);
  camera.updateProjectionMatrix();
  camera.userData.sky.position.copy(camera.position);
  replay.blur = 0;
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
  if (!params.has('debug')) adaptQuality(dt);

  if (!window.__pause && !paused) step(dt);
  if (replay.active) replayUpdate(dt);
  else { updateFlierVisual(dt); updateCamera(dt); }
  if (state !== 'menu' && !paused) updateHud(dt);
  updateParticles(dt);

  const flyIntensity = state === 'fly' ? clamp((P.V - 35) / 35, 0, 1) * 0.7 + clamp((40 - (P.pos.y - groundOrWater(P.pos.x, P.pos.z))) / 40, 0, 1) * 0.5 : 0;
  W.update(dt, time, camera.position, replay.active ? (replay.cur.h || 0) : P.h);
  if (PC.group.visible) PC.update(dt, time);
  if (MODE === 'race') {
    if (state === 'fly' || state === 'canopy') raceT = P.flightT;
    else if (state !== 'exit' && state !== 'menu' && !paused) raceT += dt;
    RACE.update(replay.active ? replay.t : state === 'exit' || state === 'menu' ? -1 : raceT, camera, time);
  }
  sprayT -= dt;
  if (sprayT <= 0) {
    sprayT = 0.06;
    for (const f of falls) {
      if (Math.abs(f.z - P.pos.z) > 260 || Math.abs(f.x - P.pos.x) > 260) continue;
      spawn(f.x + sr(-4, 4), f.y + 0.3, f.z + sr(0, 5), sr(-2, 2), sr(2, 5), sr(0, 3), sr(0.5, 0.9), sr(0.2, 0.45), pick(['#ffffff', '#e6f9ff']), -6);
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

if (params.has('debug')) window.__game = { stepN: (n, dt) => { for (let i = 0; i < n; i++) step(dt); }, P, W, PC, RACE, RS, get mode() { return MODE; }, renderer, setQuality, nextClip: () => { replay.i = (replay.i + 1) % replay.clips.length; beginClip(); for (let k = 0; k < 20; k++) replayUpdate(0.05); }, get clipCount() { return replay.clips.length; }, get state() { return state; }, groundH, TX, TZ, falls, wires, traffic, SEA_Y, setCam: (p, l) => { camOverride = p ? [p, l] : null; } };
document.addEventListener('visibilitychange', () => { if (ac) document.hidden ? ac.suspend() : ac.resume(); });

