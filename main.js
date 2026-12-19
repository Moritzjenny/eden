import { controller, selection } from './controller.js';
import { skies, airAt, stickAxis, keyAxis } from './conditions.js';
import { lighting, locationLabel, panorama, vortices, valleyMist, pressureSound } from './alpine.js';
import * as THREE from './vendor/three.module.min.js';
import { createPost } from './post.js';
import { createFlier, STAND_Y, SHOULDER_Y } from './flier.js';
import { createCanopy } from './canopy.js';
import { loadCourse, createRings, createRivals, packTrack, unpack, TARGET_R } from './course.js';
import { createSpray } from './spray.js';
import { clamp, lerp, smooth, wrapAngle } from './util.js';
import { aeroStep, freeStep, G, AERO, pitchFor } from './aero.js';
import { createGore } from './gore.js';
import { createGuts } from './guts.js';
import { chuteStep, CHUTE, CELLS, spiralTilt, flareHeight, pull, inflateStep, openingMargin, touchdown, OPEN_TIME as OPEN_T } from './chute.js';
import { buildWorld, MAPS, MAP, MAP_ID } from './world.js';
import * as feats from './feats.js';
import { initFeatsUi, popMedal, endRows, setSound } from './featsui.js';

// ============================================================
//  Wingsuit Eden – jump off a real mountain (Jungfrau) or out of a helicopter (Engadin), fly it, flare, pull, land in the valley.
// ============================================================

const $ = id => document.getElementById(id);
let seed = 12345;
const srand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const sr = (a, b) => a + srand() * (b - a);
const pick = arr => arr[Math.floor(srand() * arr.length)];
const params = new URLSearchParams(location.search);
const AUTO = params.has('auto'), DEBUG = params.has('debug');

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
// alpine summer haze: the far ranges fade into the sky
const FOG = new THREE.Color('#bcd3e8');
scene.fog = new THREE.FogExp2(FOG, 0.000042);
scene.background = FOG;
const camera = new THREE.PerspectiveCamera(70, 1, 0.5, 95000);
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

const hemi = new THREE.HemisphereLight('#b3d0f5', '#6b6f52', 1.15);
scene.add(hemi);
const sun = new THREE.DirectionalLight('#fff0d6', 3.4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -75, right: 75, top: 75, bottom: -75, near: 1, far: 1100 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.25;
scene.add(sun, sun.target);
const SUN_OFF = new THREE.Vector3(170, 340, 230);      // the aerial photos were taken around midday: sun in the south-south-east

// sky: gradient, sun disc + glow and soft procedural clouds
{
  const sky = new THREE.Mesh(new THREE.SphereGeometry(9000, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      uTop: { value: new THREE.Color('#2c6ac6') }, uHor: { value: FOG.clone() }, uSun: { value: SUN_OFF.clone().normalize() },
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
        float low = 1.0 - smoothstep(0.14, 0.65, uSun.y);
        vec3 col = mix(uHor, uTop, pow(t, 0.45));
        vec3 dusk = mix(uHor, uTop, smoothstep(-0.015, 0.53, t));
        col = mix(col, dusk, low);
        float sd = max(dot(d, uSun), 0.0);
        col += uSunCol * (pow(sd, 8.0) * 0.35 + pow(sd, 64.0) * 0.6);
        col += uSunCol * low * (pow(sd, 24.) * 0.48 + pow(sd, 360.) * 2.6);
        col += uSunCol * smoothstep(0.99960, 0.99969, sd) * 12.0;
        if (d.y > 0.0) {
          vec2 cp = d.xz / (d.y + 0.08) * 1.6 + vec2(uTime * 0.004, uTime * 0.002);
          float c = fbm(cp);
          float cov = smoothstep(0.48, 0.78, c) * smoothstep(0.0, 0.12, d.y);
          float shade = 0.82 + 0.3 * fbm(cp * 2.0 + 3.0) + pow(sd, 6.0) * 0.4;
          vec3 cloud = mix(vec3(1.0, 0.99, 0.97), mix(uTop * 0.84, uSunCol * 1.35, smoothstep(0.04, 0.65, 0.82-c+0.3*pow(sd,12.0))), low);
          col = mix(col, cloud * shade * 1.15, cov * (0.9 - 0.8*pow(sd, 450.0)));
          float cirrus = smoothstep(0.5,0.75,fbm(cp * vec2(1.25,4.5) + 1.7));
          col += uSunCol * cirrus * smoothstep(0.,0.2,t) * 0.22;
        }
        col = mix(col, uHor * 0.92, 1.0 - smoothstep(-0.05, 0.08, d.y));
        gl_FragColor = vec4(col, 1.0);
      }`,
  }));
  sky.renderOrder = -1;
  sky.frustumCulled = false;
  scene.add(sky);
  camera.userData.sky = sky;
}


// the pilot's shadow on the ground: a soft dark patch where the sun's ray through the pilot meets the terrain
// (cheaper than a shadow map over the whole landscape, and it reaches further). It fades with height,
// as a real shadow does once its half-shade is wider than the body.
const shadowBlob = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const blob = (x, y, rx, ry, a) => { g.save(); g.translate(x, y); g.scale(rx, ry); const gr = g.createRadialGradient(0, 0, 0, 0, 0, 1); gr.addColorStop(0, `rgba(255,255,255,${a})`); gr.addColorStop(0.55, `rgba(255,255,255,${a * 0.75})`); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(-1, -1, 2, 2); g.restore(); };
  blob(32, 32, 12, 28, 0.9); blob(32, 27, 30, 13, 0.8); blob(32, 44, 18, 14, 0.6);          // body, arm wings, leg wing
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
  m.renderOrder = 1; m.visible = false;
  scene.add(m);
  return m;
})();
const _sd = SUN_OFF.clone().normalize(), _sn = new THREE.Vector3(), _sq = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0);
function groundShadow() {
  const p = rig.position;
  let t = 0, x = p.x, y = p.y, z = p.z, g = 0, hit = false;
  for (let i = 0; i < 48 && t < 900; i++) {
    g = groundH(x, z);
    if (y - g < 0.25) { hit = true; break; }
    t += Math.max(0.6, (y - g) * 0.55);
    x = p.x - _sd.x * t; y = p.y - _sd.y * t; z = p.z - _sd.z * t;
  }
  shadowBlob.visible = hit && state !== 'menu';
  if (!hit) return;
  _sn.set(groundH(x - 1.5, z) - groundH(x + 1.5, z), 3, groundH(x, z - 1.5) - groundH(x, z + 1.5)).normalize();
  const big = canopy.visible ? 2.6 : 1, size = 2.5 * big + t * 0.012, k = 2.5 * big / size;
  shadowBlob.position.set(x + _sn.x * 0.2, g + 0.2, z + _sn.z * 0.2);
  shadowBlob.quaternion.setFromUnitVectors(_up, _sn).multiply(_sq.setFromAxisAngle(_up, rig.rotation.y));
  shadowBlob.scale.set(size, 1, size * (canopy.visible ? 0.6 : 1));
  shadowBlob.material.opacity = 0.62 * k * k;
}

// ---------------- the world ----------------
// the map is loaded before anything else happens (elevation first, the photos sharpen while you look)
const loadEl = $('load');
// the map: its suit, its texts, and the switch to the other ones (a reload: one map lives in memory at a time)
Object.assign(AERO, MAP.suit || {});
$('mapTitle').textContent = MAP.short;
$('area').textContent = locationLabel(MAP_ID);
$('mapBrief').textContent = MAP.title;
$('launch').textContent = MAP.heli?.balloon ? 'Ballon' : MAP.heli?.plane ? 'Flugzeug' : MAP.heli ? 'Helikopter' : 'Felsstart';
$('count').textContent = String(Object.keys(MAPS).indexOf(MAP_ID) + 1).padStart(2, '0') + ' / 08';
$('brief').onclick = () => $('guide').showModal();
$('closeBrief').onclick = () => $('guide').close();
if (MAP.city) $('otherModes').hidden = true;
// The existing courses and ghosts were flown in still air with the course
// model. Keep that reference fixed regardless of free-flight preferences.
let sky = skies[0];
try { sky = skies.find(v => v.name === localStorage.getItem('eden-air')) || sky; } catch {}
function showAir() {
  $('airName').textContent = sky.name;
  $('air').title = 'Freiflug · Bedingungen wechseln · ' + sky.name;
}
showAir();
$('air').onclick = () => {
  sky = skies[(skies.indexOf(sky) + 1) % skies.length];
  showAir();
  try { localStorage.setItem('eden-air', sky.name); } catch {}
};
const wind = new THREE.Vector3(), sockWind = new THREE.Vector3();
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let muted = false, closeCam = false;
try {
  muted = localStorage.getItem('eden-muted') === 'true';
  closeCam = localStorage.getItem('eden-close') === 'true';
} catch {}
function preferences() {
  $('audio').setAttribute('aria-pressed', String(muted));
  $('audio').title = muted ? 'Ton einschalten' : 'Ton ausschalten';
  $('view').setAttribute('aria-pressed', String(closeCam));
  if (ac) master.gain.setTargetAtTime(muted ? 0 : 0.7, ac.currentTime, 0.04);
  try {
    localStorage.setItem('eden-muted', muted);
    localStorage.setItem('eden-close', closeCam);
  } catch {}
}
$('mapInfo').innerHTML = MAP.info.join('<br>');
$('goLabel').textContent = MAP.goLabel || 'Abspringen';
$('goSub').textContent = MAP.go;
if (MAP.credit) { $('mapCredit').textContent = ' · ' + MAP.credit; $('credit').textContent = '© swisstopo · Italien: AWS Terrain Tiles'; }
for (const id in MAPS) {
  const b = document.createElement('button');
  b.className = 'place';
  b.setAttribute('aria-pressed', String(id === MAP_ID));
  b.innerHTML = '<img alt="" src="views/' + id + '.webp"><strong>' + MAPS[id].short + '</strong>';
  if (id === MAP_ID) $('menu').style.setProperty('--cover', 'url(views/' + id + '.webp)');
  b.addEventListener('click', () => {
    if (id === MAP_ID) return;
    try { localStorage.setItem('wingsuit-map', id); } catch (e) {}
    const u = new URL(location.href); u.searchParams.set('map', id);
    location.replace(u.href);
  });
  $('maps').appendChild(b);
}
$('maps').querySelector('[aria-pressed=true]').scrollIntoView({inline:'center', block:'nearest'});
const W = await buildWorld({ scene, renderer, sunDir: SUN_OFF.clone().normalize(), fog: FOG, onProgress: p => { loadEl.textContent = `Lade Karte … ${Math.round(p * 100)} %`; } }).catch(error => {
  loadEl.innerHTML = 'Karte nicht geladen. <a href="">Erneut versuchen</a>';
  throw error;
});
lighting(MAP_ID, scene, camera, sun, hemi, SUN_OFF, _sd, W);
$('alt').textContent = Math.round(W.START.y).toLocaleString('de-CH') + " m ü. M.";
const photo = { active: false };
const mist = valleyMist(scene, camera, W, MAP_ID);
loadEl.style.display = 'none'; $('go').disabled = false;
const { groundH, groundOrWater, isWater, inSea, slopeAt, forNearObs, gates, wires, fences, traffic, falls, TX, TZ, START } = W;
// blood and the insides, flung about at the impact (guts.js)
const guts = createGuts(scene, { groundAt: (x, z) => groundOrWater(x, z), isWater: (x, z) => isWater(x, z) });
const _rp = new THREE.Vector3();
const fromExit = W.fromExit;       // a point in the frame of the exit: to the side, up, ahead
const HELI = W.heli;               // maps without a wall: the exit is the skid of a helicopter flying its round
// landing fields: the main one (TX, TZ: the nav, the autopilot) and on some maps a second; the score counts the one you land on
const nearLZ = () => { let b = W.lzs[0], bd = 1e9; for (const f of W.lzs) { const d = Math.hypot(P.pos.x - f.x, P.pos.z - f.z); if (d < bd) { bd = d; b = f; } } return b; };
const lzDist = () => { const f = nearLZ(); return Math.hypot(P.pos.x - f.x, P.pos.z - f.z); };
// adaptive quality: if the frame rate drops during the flight, step down resolution and detail
const QUALITY = [
  { dpr: Math.min(window.devicePixelRatio || 1, 1.6), shadow: 2048 },
  { dpr: Math.min(window.devicePixelRatio || 1, 1.3), shadow: 2048 },
  { dpr: 1.0, shadow: 1024 },
  { dpr: 0.8, shadow: 1024 },
];
let qLevel = 0, qT = 0, qFrames = 0, qCool = 3;
function setQuality(l) {
  qLevel = l; const q = QUALITY[l];
  SCENE_DPR = q.dpr; post.setSize(window.innerWidth, window.innerHeight, SCENE_DPR);
  W.setQuality(l);
  mist.visible = l < 3;
  if (sun.shadow.mapSize.x !== q.shadow) { sun.shadow.mapSize.set(q.shadow, q.shadow); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } }
}
function adaptQuality(dt) {
  if (state !== 'fly' || paused || photo.active || replay.active) { qT = 0; qFrames = 0; return; }
  qCool -= dt; qT += dt; qFrames++;
  if (qT < 2) return;
  const fps = qFrames / qT; qT = 0; qFrames = 0;
  if (qCool <= 0 && fps < 40 && qLevel < QUALITY.length - 1) { setQuality(qLevel + 1); qCool = 3; }
}
const toLocal = (o, px, pz) => { const dx = px - o.x, dz = pz - o.z; return [dx * o.c - dz * o.s, dx * o.s + dz * o.c]; };
camera.userData.flag = W.startFlag;
// free flight, the parcours (rings) or the race (three rivals); the last two come baked with the map (course.js)
let MODE = 'free', COURSE = null, RINGS = null, RIVALS = null;
// in the parcours and the race a helicopter does not fly its round: it hovers where the course starts
// (on a map whose machine has no round it hovers always, over the same place)
const HOVER = (MAP.heli && MAP.heli.hover) || null;
const hover = () => HOVER || (MODE !== 'free' && COURSE && COURSE.hover) || null;

// ---------------- the flier ----------------
const SUIT = '#f4f1ea', WING = '#ff3f8e';
const flier = createFlier(scene);
const { rig, pivot, model } = flier;
const wake = vortices(scene, flier);

// canopy: a seven-cell wing in the colours of the suit
const spray = createSpray(scene);
const classic = ['#ff3f8e', '#ff6a2a', '#ffb52e', '#f4f1ea', '#ffb52e', '#ff6a2a', '#ff3f8e'];
const canopy = createCanopy(classic);
rig.add(canopy);
const kits = [['Volt', '#d8ff26'], ['Glacier', '#29daff'], ['Lava', '#ff4923'], ['Original', null]];
let kit = 0;
try { kit = Number(localStorage.getItem('eden-kit')) || 0; } catch {}
function changeKit() {
  if (!kits[kit]) kit = 0;
  const [name, c] = kits[kit];
  flier.setKit(c);
  canopy.userData.recolour(c ? ['#142131', c, c, '#ffffff', c, c, '#142131'] : classic);
  $('kit').title = 'Anzug wechseln · ' + name;
  $('kit').style.color = c || '#ff67ac';
  $('kit').disabled = false;
}
changeKit();
$('kit').onclick = () => {
  kit = (kit+1) % kits.length; changeKit();
  try { localStorage.setItem('eden-kit',kit); } catch {}
};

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
let pressure, ac = null, master, windSrc, windFilter, windGain, noiseBuf, rotorGain = null, gore = null, burnGain = null, trainGain = null, trainFilter = null;
function initAudio() {
  if (ac) { ac.resume(); return; }
  try {
    ac = new (window.AudioContext || window.webkitAudioContext)();
    master = ac.createGain(); master.gain.value = muted ? 0 : 0.7; master.connect(ac.destination);
    gore = createGore(ac, master);
    noiseBuf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
    const d = noiseBuf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = w * 0.5 + last * 3; }
    if (ac.createStereoPanner) pressure = pressureSound(ac, master, noiseBuf);
    windSrc = ac.createBufferSource(); windSrc.buffer = noiseBuf; windSrc.loop = true;
    windFilter = ac.createBiquadFilter(); windFilter.type = 'bandpass'; windFilter.frequency.value = 280; windFilter.Q.value = 0.85;
    const airTone = ac.createBiquadFilter();
    airTone.type = 'lowpass'; airTone.frequency.value = 1450; airTone.Q.value = 0.35;
    windGain = ac.createGain(); windGain.gain.value = 0;
    windSrc.connect(windFilter); windFilter.connect(airTone); airTone.connect(windGain); windGain.connect(master); windSrc.start();
    if (HELI && HELI.kind === 'balloon') {
      // the balloon: silence but for the burner's roar now and then (rotorGain carries the distance)
      rotorGain = ac.createGain(); rotorGain.gain.value = 0; rotorGain.connect(master);
      burnGain = ac.createGain(); burnGain.gain.value = 0; burnGain.connect(rotorGain);
      const src = ac.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
      const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900;
      const bp = ac.createBiquadFilter(); bp.type = 'peaking'; bp.frequency.value = 180; bp.gain.value = 9;
      src.connect(lp); lp.connect(bp); bp.connect(burnGain); src.start();
    } else if (HELI) {
      // the helicopter: low noise chopped by the blades, and the turbine's whine
      rotorGain = ac.createGain(); rotorGain.gain.value = 0; rotorGain.connect(master);
      const src = ac.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
      const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 260;
      const chop = ac.createGain(); chop.gain.value = 0.55;
      // (a plane: the propeller's three blades buzz at some 110 Hz, the turbine whines higher)
      if (HELI.plane) lp.frequency.value = 520;
      const lfo = ac.createOscillator(); lfo.type = 'sine'; lfo.frequency.value = HELI.plane ? 108 : 19.5;
      const depth = ac.createGain(); depth.gain.value = 0.45;
      lfo.connect(depth); depth.connect(chop.gain);
      src.connect(lp); lp.connect(chop); chop.connect(rotorGain); src.start(); lfo.start();
      const whine = ac.createOscillator(); whine.type = 'triangle'; whine.frequency.value = 640;
      const wf = ac.createBiquadFilter(); wf.type = 'bandpass'; wf.frequency.value = 900; wf.Q.value = 2;
      const wg = ac.createGain(); wg.gain.value = 0.022;
      whine.connect(wf); wf.connect(wg); wg.connect(rotorGain); whine.start();
    }
    if (W.rail) {
      // the train: a low rumble with the beat of the wheels over the rail joints
      trainGain = ac.createGain(); trainGain.gain.value = 0; trainGain.connect(master);
      trainFilter = ac.createBiquadFilter(); trainFilter.type = 'lowpass'; trainFilter.frequency.value = 320;
      const src = ac.createBufferSource(); src.buffer = noiseBuf; src.loop = true; src.playbackRate.value = 0.7;
      const beat = ac.createGain(); beat.gain.value = 0.7;
      const lfo = ac.createOscillator(); lfo.type = 'square'; lfo.frequency.value = 1.6;
      const depth = ac.createGain(); depth.gain.value = 0.3;
      lfo.connect(depth); depth.connect(beat.gain);
      src.connect(trainFilter); trainFilter.connect(beat); beat.connect(trainGain); src.start(); lfo.start();
    }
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
  crash: (v, wet) => { burst(0.8, 600, 60, 0.6, 'lowpass'); if (gore) gore.impact(v, wet); else tone(60, 0.5, 'sine', 0.5); },
  land: () => burst(0.3, 400, 80, 0.6, 'lowpass'),
  flap: () => burst(0.22, 260, 110, 0.5, 'lowpass'),
  splash: () => { burst(0.45, 2600, 900, 0.55); burst(0.7, 700, 180, 0.45, 'lowpass'); },
  hiss: k => burst(0.2, 3400, 2300, 0.1 + 0.14 * k, 'highpass'),
  ding: () => { tone(880, 0.15, 'square', 0.08); tone(1320, 0.25, 'square', 0.08, 0.1); },
  win: () => [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.3, 'square', 0.1, i * 0.13)),
  // the train's two-tone horn, as loud as the train is near
  horn: k => { if (k < 0.01) return; const v = Math.min(0.16, 0.05 + 0.2 * k); for (const [f, d, at] of [[370, 0.55, 0], [466, 0.55, 0], [311, 0.9, 0.62], [392, 0.9, 0.62]]) tone(f, d, 'sawtooth', v * 0.5, at); },
};

// ---------------- input ----------------
let inX = 0, inY = 0, touchId = null, ox = 0, oy = 0;
const stick = $('stick'), knob = stick.querySelector('.knob');
const RANGE = () => Math.min(window.innerWidth * 0.2, 80);
canvas.addEventListener('pointerdown', e => {
  if (touchId !== null) return;
  canvas.setPointerCapture(e.pointerId);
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
const pad = controller();
let keyRoll = 0, keyPitch = 0;
const keys = {};
const keyName = e => ({KeyW:'ArrowUp', KeyS:'ArrowDown', KeyA:'ArrowLeft', KeyD:'ArrowRight'})[e.code] || e.key;
window.addEventListener('keydown', e => {
  if ($('guide').open) return;
  if (!$('feats').classList.contains('hidden')) {
    if (e.key === 'Escape') $('featsClose').click();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.code === 'KeyM' && !e.repeat) $('audio').click();
  if (photo.active) {
    if (e.key === 'Escape' || (e.code === 'KeyF' && !e.repeat)) closePhoto();
    return;
  }
  if (state === 'menu' || P.ended) return;
  if (e.key === 'Escape' || e.code === 'KeyP') {
    if (!e.repeat) paused ? resumeGame() : pauseGame();
    return;
  }
  if (paused) return;
  keys[keyName(e)] = true;
  if (e.key === ' ') {
    e.preventDefault();
    if (e.repeat) return;
    if (state === 'fly') deploy();
    else if (state === 'ride') jump();
  }
  if (e.code === 'KeyC' && !e.repeat) $('view').click();
  if (e.code === 'KeyF' && !e.repeat) $('photoBtn').click();
});
window.addEventListener('keyup', e => { keys[keyName(e)] = false; });
function resetInput() {
  release({pointerId: touchId});
  keyRoll = keyPitch = 0;
  for (const key in keys) keys[key] = false;
}
window.addEventListener('blur', resetInput);
function readInput(dt) {
  const x = (keys.ArrowRight ? 1 : 0) - (keys.ArrowLeft ? 1 : 0);
  const y = (keys.ArrowDown ? 1 : 0) - (keys.ArrowUp ? 1 : 0);
  const fine = keys.Shift || pad.input.fine ? 0.34 : 1;
  const pitch = state === 'canopy' && pad.input.brake > 0 ? Math.max(pad.input.pitch, pad.input.brake) : pad.input.pitch;
  if (!P.dynamic) return {roll: fine * (x || inX || pad.input.roll), pitch: fine * (y || inY || pitch)};
  keyRoll = keyAxis(keyRoll, x, dt);
  keyPitch = keyAxis(keyPitch, y, dt);
  const roll = state === 'canopy' ? pad.input.canopyRoll : pad.input.roll;
  return {roll: fine * (keyRoll || stickAxis(inX) || roll), pitch: fine * (keyPitch || stickAxis(inY) || pitch)};
}

// ---------------- game state ----------------
const TICK = 1 / 60;
const previous = { pos: new THREE.Vector3() }, display = { pos: new THREE.Vector3() };
let hudT = 0, physicsDebt = 0;
let state = 'menu', time = 0, stateT = 0, shake = 0;
let rideS = HELI ? HELI.home : 0, rideV = 0, exitS = null, rideT = 0;     // the helicopter: metres along its round, its speed, where the pilot last let go
const P = {
  pos: new THREE.Vector3(), vel: new THREE.Vector3(), V: 0, gamma: 0, h: 0, bank: 0, aoa: 0,
  brake: 0, canopyT: 0, flightT: 0, dist: 0, maxV: 0,
  score: 0, prox: 0, knapp: 0, flare: 0, open: 0, land: 0, target: 0, nearIds: new Set(), lowT: 0, cause: '',
};
// only for the eye: how the wing leans over the pilot (x: back, z: into the turn) and how his body hangs under it (bx, bz), each a pendulum
const SW = { x: 0, vx: 0, z: 0, vz: 0, dive: 0, bx: -Math.PI / 2, bvx: 0, bz: 0, bvz: 0 };
const RAG_REC = [];                // the rag doll of a crash, frame by frame, for the replay
const CRASH_T = 3.4;               // seconds the pilot tumbles before the result is shown
const BEST = { free: 0, rings: 0, race: 0 };
const BEST_KEY = { free: 'wingsuit-best-' + (MAP.best || MAP_ID), rings: 'wingsuit-best-' + MAP_ID + '-rings', race: 'wingsuit-best-' + MAP_ID + '-race' };
try { for (const k in BEST) BEST[k] = +localStorage.getItem(BEST_KEY[k]) || 0; } catch (e) {}
const showBest = () => {
  let dam = 0; try { dam = W.dam ? +localStorage.getItem('wingsuit-dam-' + MAP_ID) || 0 : 0; } catch (e) {}
  $('best').textContent = [['Rekord', BEST.free], ['Parcours', BEST.rings], ['Rennen', BEST.race]].filter(a => a[1]).map(a => a[0] + ': ' + a[1].toLocaleString('de-CH')).concat(dam ? ['🏆 Staumauer ×' + dam] : []).join(' · ');
};
// the race: the place right now (and the one it may be changing to), the clock the rivals fly by, the result
const RS = { place: 0, cand: 0, candT: 0, t: 0, time: 0, pen: 0, miss: 0, final: 0, dnf: false, done: false };
const PLACE_BONUS = [3000, 2000, 1200, 600], LZ_Y = groundH(TX, TZ);
let GHOST = null;                 // the player's best race so far, flying along (see setGhost)
showBest();
// Erfolge: the medals pop up as they are won; the menu shows the list
const featsChip = initFeatsUi();
feats.setOnMedal(m => popMedal(m));
setSound(m => { if (m.rank || m.k === 2) sfx.win(); else sfx.ding(); });

const hud = $('hud'), toastEl = $('toast'), hintEl = $('hint'), chuteBtn = $('chute'), vign = $('vignette');
function toast(text) { toastEl.textContent = text; toastEl.classList.remove('pop'); void toastEl.offsetWidth; toastEl.classList.add('pop'); }
function hint(text) { if (text) { hintEl.textContent = text; hintEl.classList.add('on'); } else hintEl.classList.remove('on'); }

// what happened under the canopy (a full stall, a spiral dive), for the replay; the canopy needs this long to open
const CAN_EV = [];
// the machine on its round, or in its hover at the start of a course
function heliPose(lean = 0) { const hv = (HOVER || state !== 'menu') && hover(); if (hv) HELI.place(hv[0], hv[1], hv[2], hv[3]); else HELI.set(rideS, rideV, lean); W.syncExit(); }
function resetPlayer() {
  resetInput();
  wind.set(0,0,0);
  physicsDebt = 0;
  previous.state = null; resetRideSample();
  Object.assign(P, { dynamic: MODE === 'free' && !sky.classic, rollRate: 0, margin: 0,
    cells: null, windBias: 0, nextShear: 0, shear: 0, flareAt: 0, nextFlare: 0, peakLoad: 0, openLoss: 0, openedAt: 0, apFinal: false, armed: false, apFlare: false, apIn: false, stall: false, cl: 0.5, gam: 0, V: 0, gamma: 0, h: 0, bank: 0, aoa: 0, brake: 0, canopyT: 0, flightT: 0, dist: 0, maxV: 0,
    score: 0, prox: 0, proxScore: 0, mult: 1, highT: 0, knapp: 0, flare: 0, open: 0, land: 0, target: 0, lowT: 0, cause: '', pin: 0, slideBonus: 0,
    steer: 0, vSteer: 0, flail: 0, rollIn: 0, settle: 0, drop: -1.9, ended: false,
    wt: 0, wd: 0, wk: 0, wet: false, wetOff: -9, wetEv: null, wetHiss: 0, water: 0,
    cst: 0, cstT: 0, cs: 0, sto: 0, cb: 0, cbv: 0, front: 0, tog: 0, bu: 0, ct: 0, lift: G, inSpiral: false, omega: 0, gload: 1, flapT: 0, camH: undefined,
    ringPts: 0, ringsEnd: false, raceBonus: 0, ghostBonus: 0, dam: 0, damH: 999, damV: 0 });
  if (W.dam) W.dam.touch.off = false;
  if (W.rail) W.rail.reset();
  if (RINGS) { RINGS.reset(); RINGS.show(MODE === 'rings'); }
  if (RS.newGhost) { setGhost(RS.newGhost); RS.newGhost = null; }
  if (GHOST) GHOST.i = 0;
  if (RIVALS) RIVALS.show(MODE === 'race');
  Object.assign(RS, { place: 0, cand: 0, candT: 0, t: 0, time: 0, pen: 0, miss: 0, final: 0, dnf: false, done: false, rem: 1e9, gap: 0, best: false, old: 0 });
  CAN_EV.length = 0;
  spray.clear();
  Object.assign(SW, { x: 0, vx: 0, z: 0, vz: 0, dive: 0, bx: -Math.PI / 2, bvx: 0, bz: 0, bvz: 0 });
  flier.ragdoll.sim.stop(); RAG_REC.length = 0; guts.clear();
  P.nearIds = new Set();
  for (const g of gates) g.done = false;
  if (HELI) { heliPose(); P.pos.set(START.x, START.y, START.z); } else fromExit(P.pos, 0, 0, -1.2);
  P.vel.set(0, 0, 0); P.h = START.h;
  canopy.visible = false; canopy.position.set(0, SHOULDER_Y, 0);
  pivot.rotation.set(-Math.PI / 2, 0, 0);    // standing
  model.position.set(0, 0, 0); model.rotation.set(0, 0, 0);
  pivot.position.set(0, STAND_Y, 0);
  rig.position.copy(P.pos); rig.rotation.set(0, START.h, 0);
}
resetPlayer();

// With a helicopter the flight starts on its skid: it flies its round and the pilot lets go when he likes.
// s: where on the round to board (metres); without it the machine starts from its hover before the first summit
const jumpBtn = $('jumpBtn'), skipBtn = $('skipBtn');
const rideUi = on => { jumpBtn.style.display = on ? 'block' : 'none'; skipBtn.style.display = on && !hover() ? 'block' : 'none'; };
function board(s) {
  initAudio();
  if (hover()) s = undefined;
  if (s === undefined) { rideS = HELI.home; rideV = HELI.plane ? HELI.speed : 0; } else { rideS = s; rideV = HELI.speed; }
  state = 'ride'; stateT = 0;
  resetPlayer();
  stopReplay(); paused = false; REC.length = 0; EVENTS.length = 0; PG_PASS.clear();
  $('menu').classList.add('hidden'); $('end').classList.add('hidden');
  hudT = 0; hint(''); vign.style.opacity = 0;
  hud.style.display = 'block'; chuteBtn.style.display = 'none'; rideUi(true);
  camState.init = s === undefined && !hover() ? camState.init : false; camState.h = undefined;
}
function jump() {
  initAudio();
  if (HELI) {
    if (state !== 'ride') return board(exitS === null ? undefined : exitS - HELI.speed * 5);   // again: five seconds before the last exit
    rideUi(false); rideT = stateT;
  } else {
    resetPlayer();
    stopReplay(); paused = false; REC.length = 0; EVENTS.length = 0; PG_PASS.clear();
    camState.init = false;
  }
  state = 'exit'; stateT = 0;
  $('menu').classList.add('hidden'); $('end').classList.add('hidden');
  hudT = 0; hint(''); vign.style.opacity = 0;
  hud.style.display = 'block';
  camState.h = undefined;
}
const startMode = m => {
  MODE = m;
  if (HELI) board(); else jump();
  camState.init = false;
  camState.fov = camera.userData.base;
  totalB.textContent = '0';
};
$('go').addEventListener('click', () => startMode('free'));
$('goRings').addEventListener('click', () => startMode('rings'));
$('goRace').addEventListener('click', () => startMode('race'));
if (!MAP.city) loadCourse(MAP.data + 'course.json').then(c => {
  COURSE = c; RINGS = createRings(scene, c.rings); RIVALS = createRivals(scene, c.bots, { heli: HELI, groundH });
  try { setGhost(JSON.parse(localStorage.getItem(GHOST_KEY))); } catch (e) {}
  $('goRings').disabled = $('goRace').disabled = false;
  $('goRings').querySelector('small').textContent = c.rings.length + (MAP.ringsSub || ' Ringe am Fels');
  const m = params.get('mode');
  if (AUTO && (m === 'rings' || m === 'race')) startMode(m);
}).catch(() => {
  $('otherModes').hidden = true;
  loadEl.style.display = 'block';
  loadEl.innerHTML = 'Kursdaten fehlen. <a href="">Neu laden</a>';
});
$('again').addEventListener('click', () => jump());
jumpBtn.addEventListener('click', () => { if (state === 'ride') jump(); });
// skip ahead to a little before the next named place (five seconds before a summit; before Zuoz, the run up the valley)
function resetRideSample() {
  // Seed the new route segment with one tick of motion. A skip can land
  // between simulation steps, even twice before the next step on fast screens.
  previous.rideS = rideS - rideV * TICK;
  previous.rideV = rideV;
}
skipBtn.addEventListener('click', () => {
  if (state !== 'ride') return;
  rideS = HELI.skip(rideS).s; rideV = HELI.speed;
  resetRideSample(); camState.init = false;
});
$('toMenu').addEventListener('click', () => {
  stopReplay(); MODE = 'free'; if (HELI) { rideS = HELI.home; rideV = 0; } state = 'menu'; resetPlayer();
  $('end').classList.add('hidden'); $('menu').classList.remove('hidden'); hud.style.display = 'none'; camState.init = false; rideUi(false); featsChip();
});
chuteBtn.addEventListener('click', () => deploy());

function deploy() {
  if (state !== 'fly') return;
  const agl = P.pos.y - groundOrWater(P.pos.x, P.pos.z);
  state = 'canopy'; stateT = 0; P.canopyT = 0;
  if (P.dynamic) { pull(P); P.openedAt = P.pos.y; }
  canopy.visible = true;
  // the pilot chute pulls the wing out against the airflow: at first it trails straight behind, the pilot still lying in the wind
  Object.assign(SW, { x: -(Math.PI / 2 + P.gamma) * 0.95, vx: 0, z: 0, vz: 0, dive: 0, bx: -(P.gamma + P.aoa), bvx: 0, bz: 0, bvz: 0 });
  chuteBtn.style.display = 'none'; hint('');
  if (P.dynamic) burst(0.35, 3000, 800, 0.27); else sfx.open();
  const kmh = P.V * 3.6;
  if (P.dynamic && (!P.armed || P.stall || Math.abs(P.bank) > 0.68 || P.gamma < -0.65)) {
    toast(P.gamma < -0.65 ? 'STEILE ÖFFNUNG' : Math.abs(P.bank) > 0.68 ? 'ÖFFNUNG IN DER KURVE' : 'SCHIRM GEZOGEN');
  } else if (kmh < 150 && P.gamma > -0.5) { P.flare = 500; toast('PERFEKTER FLARE! +500'); sfx.ding(); }
  else if (kmh < 185) { P.flare = 200; toast('Guter Flare +200'); }
  else { toast('Harte Öffnung!'); shake = 1; }
  if (agl > 45) P.open = 150;
  P.openAgl = agl;
  feats.event('deploy', { agl, t: P.flightT, perfect: P.flare === 500, dist: P.dist, drop: P.exitY - P.pos.y });
}

// ob: the tree, pole or rock that was hit (the body wraps round it); solid: a wall, a wire, a car: most of the speed is gone at once
const _spin = new THREE.Vector3();
const ragGround = (x, z) => groundOrWater(x, z) - (isWater(x, z) ? 0.7 : 0);
function crash(cause, ob = null, solid = !!ob) {
  if (state === 'crashed') return;
  if (state === 'fly' || state === 'canopy' || state === 'slide') feats.event('crash', { cause, t: P.flightT, kmh: P.vel.length() * 3.6 });
  state = 'crashed'; stateT = 0; P.cause = cause; P.ended = false;
  const wet = isWater(P.pos.x, P.pos.z);
  shake = 1.5; sfx.crash(P.vel.length(), wet); P.thudT = 0;
  chuteBtn.style.display = 'none'; hint('');
  // dirt, snow or spray thrown up (the blood and the rest of it: guts.js)
  for (let i = 0; i < 30; i++) {
    spawn(P.pos.x, P.pos.y + 1, P.pos.z, P.vel.x * 0.3 + sr(-8, 8), sr(3, 14), P.vel.z * 0.3 + sr(-8, 8), sr(0.8, 1.8), sr(0.12, 0.4),
      wet ? pick(['#ffffff', '#dff3ff', '#bfe3f5']) : pick(['#8b6b4a', '#a08a6a', '#cfc6b4', '#6f5a44']));
  }
  guts.clear(); guts.impact(0, P.pos.x, P.pos.y, P.pos.z, P.vel.x, P.vel.y, P.vel.z, P.vel.length(), wet);
  // from here the pilot is a rag doll: he keeps the speed he had and the terrain does the rest
  rig.position.copy(P.pos);
  if (solid) { P.vel.x *= 0.22; P.vel.z *= 0.22; P.vel.y = P.vel.y * 0.4 + 2; }
  const k = Math.min(1, P.vel.length() / 30);
  _spin.set(Math.cos(P.h), 0, -Math.sin(P.h)).multiplyScalar(sr(2, 5) * k + (solid ? sr(-3, 3) : 0));      // head over heels
  _spin.x += sr(-2.5, 2.5) * k; _spin.y += sr(-3, 3) * k; _spin.z += sr(-2.5, 2.5) * k;
  flier.ragdoll.start(P.vel, _spin, ob ? [[ob.x, ob.z, ob.r, ob.top]] : []);
  P.crashH = P.h; RAG_REC.length = 0; _rp.copy(P.pos);
}
// the tumble after a crash; when the dust has settled the result comes up
function crashStep(dt) {
  const R = flier.ragdoll.sim;
  if (R.active && !P.ended) {
    const hit = R.step(dt, ragGround, isWater(R.cx, R.cz) ? 1 : 0);
    P.pos.set(R.cx, R.cy, R.cz); P.V = R.speed;
    // the body's velocity this frame: for the blood it trails and throws
    const ivt = 1 / Math.max(dt, 1e-3), bvx = (R.cx - _rp.x) * ivt, bvy = (R.cy - _rp.y) * ivt, bvz = (R.cz - _rp.z) * ivt; _rp.copy(P.pos);
    guts.trail(stateT, R.cx, R.cy, R.cz, bvx, bvy, bvz);
    if (hit > 6) guts.bounce(stateT, R.cx, R.cy, R.cz, bvx, bvy, bvz, hit);
    if (hit > 3) {
      const wet = isWater(R.cx, R.cz), gy = groundOrWater(R.cx, R.cz);
      for (let i = Math.min(14, Math.round(hit * 0.6)); i > 0; i--) spawn(R.cx + sr(-0.8, 0.8), gy + 0.3, R.cz + sr(-0.8, 0.8), sr(-3, 3), sr(1, 3 + hit * 0.25), sr(-3, 3), sr(0.5, 1.1), sr(0.2, 0.55), wet ? pick(['#ffffff', '#dff3ff']) : pick(['#cfc6b4', '#a89a84', '#e6e2d8', '#8b7d68']), -7);
      if (hit > 9) { shake = Math.max(shake, Math.min(0.8, hit * 0.04)); if (stateT - P.thudT > 0.15) { P.thudT = stateT; if (gore) gore.tumble(hit); else sfx.land(); } }
    }
    RAG_REC.push({ t: stateT, p: R.p.slice() });
  }
  if (stateT > CRASH_T && !P.ended) { P.ended = true; showEnd(false); }
}

// lean of the collapsed wing so that it comes to lie on the ground behind the point it hangs from
const dropFor = (x, y, z, h) => -(Math.PI / 2 + Math.asin(clamp((y - groundOrWater(x - Math.sin(h) * 6.8, z - Math.cos(h) * 6.8) - 0.3) / 7.1, -0.5, 0.98)));
function land(quality, onObstacle, slide = false) {
  state = 'landed'; stateT = 0;
  sfx.land();
  // the wing falls back behind the pilot: lean it so that it comes to lie on the ground there
  P.drop = dropFor(P.pos.x, P.pos.y + SHOULDER_Y, P.pos.z, P.h);
  P.ended = false;                      // the result comes up 2.4 s later (see step)
  if (MODE === 'race') raceFinish(true);
  { const f = nearLZ(); feats.event('land', { quality, slide, obstacle: onObstacle, dist: lzDist(), lz2: f !== W.lzs[0] && lzDist() < 40 }); }
  if (slide) { toast('BAUCHLANDUNG GESCHAFFT! 🤘'); sfx.win(); return; }
  const dist = lzDist();
  P.target = Math.round(Math.max(0, 1000 - dist * 12));
  P.land = quality === 2 ? 300 : quality === 1 ? 100 : 0;
  if (onObstacle) { P.land = 0; P.target = 0; toast(`Gelandet im ${onObstacle}! 😅`); }
  else if (dist < 5) { toast('VOLLTREFFER! 🎯'); sfx.win(); }
  else if (quality === 2) { toast('Sanfte Landung!'); sfx.ding(); }
  else if (quality === 0) toast('Autsch, harte Landung!');
  else toast('Gelandet!');
  if (MODE === 'race' && !onObstacle) { toast(RS.dnf ? 'Landeplatz verfehlt!' : RS.place === 1 ? 'SIEG! 🏆' : `Im Ziel: Platz ${RS.place}`); if (RS.place === 1 && !RS.dnf) sfx.win(); }
  for (let i = 0; i < 24; i++) spawn(P.pos.x, P.pos.y + 0.3, P.pos.z, sr(-4, 4), sr(1, 4), sr(-4, 4), sr(0.6, 1.2), sr(0.2, 0.5), '#b9a77a', -6);
}

// ---- the parcours: the flight of this step against the rings
function ringStep(px, py, pz) {
  for (const e of RINGS.check(px, py, pz, P.pos.x, P.pos.y, P.pos.z)) {
    if (e.type === 'hit') { feats.event('ring'); P.ringPts += e.pts; toast(`${e.centre ? 'MITTE! ' : ''}RING ${RINGS.hits}/${RINGS.n} +${e.pts}${e.mult > 1 ? ' ×' + e.mult : ''}`); toastCool = 0.7; sfx.ding(); }
    else if (toastCool <= 0) toast('Ring verpasst');
  }
  if (RINGS.done && !P.ringsEnd) { P.ringsEnd = true; if (RINGS.hits === RINGS.n) { feats.event('allRings'); P.ringPts += 1500; toast('ALLE RINGE! +1500'); sfx.win(); } }
}
// ---- the race: how far a pilot still has to go (under the canopy also the height that has to come down), the place right now
const raceRem = (x, y, z, can) => { const d = Math.hypot(x - TX, z - TZ); return can ? Math.max(d, (y - LZ_Y) * 2.9) : d; };
const _ra = {};
function raceStep(dt) {
  const mine = raceRem(P.pos.x, P.pos.y, P.pos.z, state === 'canopy');
  let place = 1;
  for (let k = 0; k < RIVALS.n; k++) { const a = RIVALS.at(k, P.flightT, _ra); if (a.landed || raceRem(a.x, a.y, a.z, a.canopy) < mine) place++; }
  if (GHOST) RS.gap = ghostGap(mine);
  if (!RS.place || P.flightT < 8) { RS.place = place; return; }
  if (place === RS.place) { RS.candT = 0; return; }
  if (place !== RS.cand) { RS.cand = place; RS.candT = 0; }
  RS.candT += dt;
  if (RS.candT < 0.8) return;
  if (place < RS.place) { toast(`ÜBERHOLT! Platz ${place}`); sfx.ding(); } else toast(`Überholt – Platz ${place}`);
  RS.place = place; RS.candT = 0;
}
// ---- the ghost: the player's best race on this map flies along in the next ones (it is kept in the browser). It takes no
// place; the gap to it is shown on the way: how much sooner or later than the ghost he is as near to the field as now
const GHOST_KEY = 'wingsuit-ghost-' + MAP_ID, ghostSig = () => [COURSE.start.x, COURSE.start.y, COURSE.start.z].map(Math.round).join(',');
function setGhost(g) {
  GHOST = null;
  if (g && g.track && g.sig === ghostSig()) {
    const S = unpack(g.track), rem = new Float32Array(S.n);
    for (let i = 0, m = 1e9; i < S.n; i++) { m = Math.min(m, raceRem(S.x[i], S.y[i], S.z[i], S.open >= 0 && i >= S.open)); rem[i] = m; }
    GHOST = { F: g.F, T: g.T, S, rem, i: 0 };
  }
  RIVALS.setGhost(GHOST && { T: GHOST.F, Td: GHOST.T, S: GHOST.S });
  $('goRace').querySelector('small').textContent = GHOST ? `3 Gegner + dein Geist 👻 ${GHOST.F.toFixed(1)} s` : 'gegen 3 Gegner';
}
// seconds behind the ghost (< 0: ahead of it)
function ghostGap(mine) {
  const g = GHOST;
  RS.rem = Math.min(RS.rem, mine);
  while (g.i < g.S.n - 1 && g.rem[g.i] > RS.rem) g.i++;
  return P.flightT - g.i * g.S.dt;
}
// touchdown (or the end of the flight): the time, the penalty for landing beside the circle, the place
function raceFinish(landed) {
  if (RS.done) return;
  RS.done = true; RS.time = P.flightT; RS.miss = Math.hypot(P.pos.x - TX, P.pos.z - TZ);
  RS.dnf = !landed || RS.miss > 150; RS.pen = RS.dnf ? 0 : Math.max(0, RS.miss - TARGET_R) / 5; RS.final = RS.time + RS.pen;
  RS.place = RS.dnf ? COURSE.bots.length + 1 : 1 + COURSE.bots.filter(b => b.T < RS.final).length;
  P.raceBonus = RS.dnf ? 0 : PLACE_BONUS[RS.place - 1] || 0;
  if (!RS.dnf && RS.place === 1) feats.event('win');
  // faster than ever before: this flight is the ghost from the next race on
  RS.old = GHOST ? GHOST.F : 0; RS.best = !RS.dnf && (!GHOST || RS.final < GHOST.F);
  if (RS.best && REC.length > 20) {
    RS.newGhost = { v: 1, sig: ghostSig(), F: +RS.final.toFixed(2), T: +RS.time.toFixed(2), track: packTrack(REC) };
    try { localStorage.setItem(GHOST_KEY, JSON.stringify(RS.newGhost)); } catch (e) {}
    if (RS.old) { P.ghostBonus = 1000; feats.event('ghost'); }
  }
}

function totalScore() {
  return Math.round(P.dist / 2 + P.proxScore + P.knapp + P.water + P.flare + P.open + P.land + P.target + P.slideBonus + P.ringPts + P.raceBonus + P.ghostBonus);
}

function showEnd(landed) {
  startReplay(!landed);
  hud.style.display = 'none'; vign.style.opacity = 0;
  const total = landed ? totalScore() : 0;
  const rec = total > BEST[MODE];
  if (rec) { BEST[MODE] = total; try { localStorage.setItem(BEST_KEY[MODE], total); } catch (e) {} }
  if (MODE === 'race') raceFinish(false);
  const news = feats.finish({ dist: P.dist, drop: P.exitY - P.pos.y, total });
  $('endTitle').textContent = !landed ? 'CRASH!' : MODE === 'race' ? (RS.dnf ? 'ZIEL VERFEHLT' : RS.place === 1 ? 'SIEG! 🏆' : 'PLATZ ' + RS.place) : rec && total > 0 ? 'NEUER REKORD!' : 'GELANDET!';
  const row = (a, b) => `<div class="row"><span>${a}</span><span>${b}</span></div>`;
  // the race: who came down when
  let raceRows = '';
  if (MODE === 'race') {
    const L = COURSE.bots.map(b => ({ n: b.name, T: b.T, c: b.tint }));
    if (!RS.dnf) L.push({ n: 'Du', T: RS.final, me: true });
    if (RS.old) L.push({ n: '👻 Dein Geist', T: RS.old, c: '#cfd9e6', ghost: true });           // (takes no place)
    L.sort((a, b) => a.T - b.T);
    if (RS.dnf) L.push({ n: 'Du', T: null, me: true });
    let pl = 0;
    raceRows = L.map(e => `<div class="row${e.me ? ' me' : ''}"${e.ghost ? ' style="opacity:.75"' : ''}><span>${e.ghost ? '' : ++pl + '. '}<b style="color:${e.c || '#fff'}">${e.n}</b></span><span>${e.T === null ? '–' : e.T.toFixed(1) + ' s'}</span></div>`).join('')
      + (RS.best ? row(RS.old ? `👻 Neue Bestzeit! ${(RS.old - RS.final).toFixed(1)} s schneller als dein Geist` : '👻 Bestzeit gespeichert: dein Geist fliegt ab jetzt mit', RS.old ? '+1000' : '') : '')
      + (RS.pen > 0.05 ? row(`Zeitstrafe (${Math.round(RS.miss)} m neben dem Kreis)`, '+' + RS.pen.toFixed(1) + ' s') : '') + '<div class="row sep"></div>';
  }
  const drop = `${Math.round(P.exitY - P.pos.y).toLocaleString('de-CH')} m`;
  const dist = lzDist();
  $('res').innerHTML = endRows(news) + raceRows + (landed ? [
    MODE === 'race' ? row('Platz-Bonus', P.raceBonus) : '',
    MODE === 'rings' ? row(`Ringe ${RINGS.hits}/${RINGS.n}${RINGS.hits === RINGS.n ? ' · alle!' : ''}`, P.ringPts) : '',
    row('Flugzeit', P.flightT.toFixed(1) + ' s'),
    row('Höhenmeter', drop),
    row('Strecke', Math.round(P.dist) + ' m → ' + Math.round(P.dist / 2)),
    row('Max. Speed', Math.round(P.maxV * 3.6) + ' km/h'),
    row('Proximity', Math.round(P.proxScore)),
    row('Knapp vorbei', Math.round(P.knapp)),
    P.water ? row('Fuss im Wasser 💦', Math.round(P.water)) : '',
    W.dam && MODE === 'free' ? row('Stausee-Challenge', P.dam === 2 ? `🏆 ${Math.round(P.damH)} m über der Krone` : P.dam === 1 ? 'Mauer nicht geschafft' : 'See nicht berührt') : '',
    P.slideBonus ? row('Bauchlandung', P.slideBonus) : '',
    row('Flare', P.flare),
    row('Öffnungshöhe', P.open ? '+' + P.open : '0'),
    P.dynamic && !P.slideBonus ? row('Schirmöffnung', Math.round(P.openLoss) + ' m · ' + P.peakLoad.toFixed(1) + ' g') : '',
    row('Landung', P.land),
    row(`Ziel (${Math.round(dist)} m)`, P.target),
    `<div class="row tot"><span>Total</span><span>${total}</span></div>`,
  ].join('') : [
    MODE === 'rings' ? row('Ringe', `${RINGS.hits}/${RINGS.n}`) : '',
    row('Ursache', P.cause),
    W.dam && MODE === 'free' ? row('Stausee-Challenge', P.dam === 2 ? `🏆 ${Math.round(P.damH)} m über der Krone` : P.dam === 1 ? `See berührt mit ${Math.round(P.damV * 3.6)} km/h – Mauer nicht geschafft` : 'See nicht berührt') : '',
    row('Flugzeit', P.flightT.toFixed(1) + ' s'),
    row('Höhenmeter', drop),
    row('Strecke', Math.round(P.dist) + ' m'),
    row('Max. Speed', Math.round(P.maxV * 3.6) + ' km/h'),
    `<div class="row tot"><span>Total</span><span>0</span></div>`,
  ].join(''));
  $('end').classList.remove('hidden');
  showBest(); featsChip();
}

const BOX_BONUS = new Set(['Haus', 'Kirche', 'Kirchturm', 'Felsvorsprung', 'Felsbogen', 'Felsdach', 'Klemmblock', 'Kranausleger', 'Hochhaus', 'Altbau', 'Tribüne', 'Riesenrad', 'Hafenkran', 'Container', 'Fähranleger', 'Lagerhalle']);
const TOWN_WALL = new Set(['Hochhaus', 'Altbau', 'Tribüne']);
const KNAPP_BONUS = { Hochhaus: 70, Altbau: 60, Tribüne: 150, Riesenrad: 300, Hafenkran: 250, Container: 60, Fähranleger: 80, Lagerhalle: 80, Flutlicht: 150, Antenne: 200, Uhrturm: 100, Felsvorsprung: 150, Felsbogen: 200, Felsdach: 200, Klemmblock: 200, Felswand: 12, Kran: 300, Kranausleger: 300, Rohbau: 150, Garage: 80, Brückenpfeiler: 150, Brücke: 150, Auto: 120, Laterne: 60, Felsblock: 100, Felsturm: 150, Kirchturm: 250, Burgturm: 200, Strommast: 150, Windrad: 150, Mast: 70, Kirche: 120, Haus: 90, Scheune: 90, Heustadel: 80, Hütte: 80, Silo: 90, Burg: 120, Baum: 25, Felsen: 30 };
let toastCool = 0;
function bonus(points, label, big = true) {
  feats.event('bonus', { label, big });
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
  // used for testing (?auto): glide to the landing field, steer round what is in the way, circle off spare height, flare & deploy
  if (MODE === 'rings' && RINGS && !RINGS.done && state === 'fly') {
    // the test pilot of the parcours: along the line from ring to ring, steering at a point ahead on it and holding its height
    // (as the pilot who laid the course did: no flatter than the suit can hold at its speed, clear of what lies ahead)
    const R = RINGS.rings, i = RINGS.next, A = i ? R[i - 1] : { x: P.pos.x, y: P.pos.y, z: P.pos.z }, B = R[i], C = R[i + 1] || B;
    const abx = B.x - A.x, abz = B.z - A.z, L = Math.hypot(abx, abz) || 1, u = clamp(((P.pos.x - A.x) * abx + (P.pos.z - A.z) * abz) / L, 0, L), bc = Math.hypot(C.x - B.x, C.z - B.z) || 1;
    const at = d => { if (d <= L) return [A.x + abx * d / L, A.y + (B.y - A.y) * d / L, A.z + abz * d / L]; const e = Math.min(1.5, (d - L) / bc); return [B.x + (C.x - B.x) * e, B.y + (C.y - B.y) * e, B.z + (C.z - B.z) * e]; };
    const la = Math.max(25, P.V), p = at(u + Math.max(45, P.V * 0.9)), w = at(u + la), GBG = -Math.atan(2 * Math.sqrt(AERO.CD0 * AERO.k));
    let gam = Math.atan2(w[1] - P.pos.y, la);
    gam = Math.max(gam, P.gam - 0.07); gam = Math.min(gam, GBG + (P.V - 51) * 0.03); if (P.V < 42) gam = Math.min(gam, GBG - 0.07);
    for (const tt of [0, 0.15, 0.4, 0.8, 1.3, 1.9, 2.6]) { const d = tt * P.V; gam = Math.max(gam, Math.atan2(groundOrWater(P.pos.x + Math.sin(P.h) * d, P.pos.z + Math.cos(P.h) * d) + 12 - P.pos.y, Math.max(d, 12))); }
    return { roll: clamp(-wrapAngle(Math.atan2(p[0] - P.pos.x, p[2] - P.pos.z) - P.h) * 2.6, -1, 1), pitch: P.armed ? pitchFor(P.V, gam) : 0 };
  }
  const dT = Math.hypot(P.pos.x - TX, P.pos.z - TZ), hT = P.pos.y - groundH(TX, TZ);
  let desired = Math.atan2(TX - P.pos.x, TZ - P.pos.z);
  const sink = Math.tan(-AERO.G0);                                  // hands-off descent per metre flown
  const spare = hT - 170 - dT * sink / 0.8;                                // height beyond a comfortable glide to the field
  if (state === 'fly' && dT < 1500 && spare > 0) desired += dT < 600 ? 1.9 : 1.25;   // too high: circle the field
  let best = desired, bestCost = Infinity;
  if (state === 'fly') {
    for (let k = -8; k <= 8; k++) {
      const hh = desired + k * 0.09;
      let blocked = 0;
      for (let d = 30; d <= 420; d += 30) blocked = Math.max(blocked, groundH(P.pos.x + Math.sin(hh) * d, P.pos.z + Math.cos(hh) * d) - (P.pos.y - d * sink - AP_AGL));
      // (and the ropes of the cable cars: not across one near the height he will be at)
      const ex = P.pos.x + Math.sin(hh) * 420, ez = P.pos.z + Math.cos(hh) * 420;
      for (const w of wires) {
        const u = segCross(P.pos.x, P.pos.z, ex, ez, w.ax, w.az, w.bx, w.bz);
        if (u < 0) continue;
        const d = Math.hypot(w.ax + (w.bx - w.ax) * u - P.pos.x, w.az + (w.bz - w.az) * u - P.pos.z), wy = lerp(w.ay, w.by, u) - w.sag * 4 * u * (1 - u);
        if (Math.abs(P.pos.y - d * sink - wy) < 45) blocked = Math.max(blocked, 60);
      }
      const cost = (blocked > 0 ? 1000 + blocked * 10 : 0) + Math.abs(k);
      if (cost < bestCost) { bestCost = cost; best = hh; }
    }
  }
  const agl = P.pos.y - groundOrWater(P.pos.x, P.pos.z);
  // predicted height above the ground over the next seconds along the current flight path
  let aglAhead = agl;
  for (const d of [15, 30, 45, 60, 80, 110, 150, 200]) {
    const k = d / Math.max(P.V, 20);
    aglAhead = Math.min(aglAhead, P.pos.y + P.vel.y * k - groundOrWater(P.pos.x + P.vel.x * k, P.pos.z + P.vel.z * k));
  }
  let pitch = clamp((AP_AGL - aglAhead) / 40, 0, 0.8);            // hands off unless the ground comes close
  if (spare > 60 && aglAhead > AP_AGL * 2) pitch = -0.5;           // dive off what is too much
  if (!P.armed) pitch = 0;
  else pitch = Math.min(pitch, (P.V * 3.6 - 150) / 40);           // a good pilot doesn't pull when slow
  P.apFinal = (P.dynamic && P.apFinal) || (dT < 420 && hT < 330) || (hT < 230 && dT < 1200);
  if (state === 'fly' && P.apFinal) pitch = 1;
  let roll = clamp(-wrapAngle(best - P.h) * 2.2, -1, 1);
  // Bleed speed with level wings. Pulling hard in a tight turn can stall the suit before deployment.
  if (P.dynamic && P.apFinal && state === 'fly') roll = 0;
  if (state === 'canopy') {
    // too high: on a circle round the field. Then in for the final: the front risers steepen it, the brakes stretch it, and a flare
    const R = 75, brg = Math.atan2(TX - P.pos.x, TZ - P.pos.z), excess = hT - 3 - dT / 2.85;
    if (excess < 14) P.apIn = true;
    let want = P.apIn ? brg : dT > R ? brg + Math.asin(R / dT) : brg + Math.PI / 2 + (R - dT) / R * 0.6;
    if (P.dynamic && P.apIn) {
      const crosswind = wind.x * Math.cos(want) - wind.z * Math.sin(want);
      want -= Math.asin(clamp(crosswind / Math.max(8, P.V * Math.cos(P.gam)), -0.8, 0.8));
    }
    roll = P.canopyT < OPEN_T ? 0 : clamp(-wrapAngle(want - P.h) * 1.3, -0.55, 0.55);          // (never hard on a toggle: that ends in a spiral)
    pitch = agl < 4 ? 1 : P.apIn && dT > 12 ? clamp(-excess / 6, -1, 0.5) : 0;
    if (P.dynamic && agl < 12) {
      if (agl < Math.max(1.6, P.flareAt + 0.16 * P.vel.y)) P.apFlare = true;
      if (P.apFlare) { pitch = 1; roll = 0; }
      else pitch = 0;
    }
  }
  return { roll, pitch };
}
const AP_AGL = +(params.get('agl') || 70), RIDE_T = +(params.get('ride') || 1.5);

function setVelocity() {
  P.vel.set(Math.sin(P.h) * Math.cos(P.gam), Math.sin(P.gam), Math.cos(P.h) * Math.cos(P.gam)).multiplyScalar(P.V);
  if (P.dynamic) P.vel.add(wind);
}
function flyStep(dt, inp) {
  P.pin = lerp(P.pin || 0, inp.pitch, Math.min(1, dt * 6));
  if (!P.dynamic) P.bank += (inp.roll * 1.05 - P.bank) * Math.min(1, dt * 3.2);
  const wasStall = P.stall;
  const turn = P.dynamic ? freeStep(P, inp.pitch, inp.roll, P.pos.y, dt) : aeroStep(P, inp.pitch, P.bank, dt);
  P.h = wrapAngle(P.h - turn * dt);
  P.gamma = P.gam;
  if (P.stall && !wasStall) { toast('STRÖMUNGSABRISS!'); shake = Math.max(shake, 0.5); feats.event('stall', { agl: P.pos.y - groundOrWater(P.pos.x, P.pos.z) }); }
  setVelocity();
  P.aoa = lerp(P.aoa, P.stall ? 0.7 : 0.05 + (P.cl - 0.5) * 0.35, dt * 4);
  // only for the eye (the flight above knows nothing of it): the arms steer ahead of the bank, a spring that overshoots a little;
  // close to the stall the suit begins to shake, and in the stall the pilot thrashes
  P.vSteer += ((inp.roll - P.steer) * 70 - P.vSteer * 8.5) * dt; P.steer += P.vSteer * dt;
  const margin = P.dynamic ? P.margin : P.V - AERO.VSTALL;
  const near = P.armed && !P.stall ? clamp((5 - margin) / 5, 0, 1) * 0.22 : 0;
  P.flail = lerp(P.flail, P.stall ? 1 : near, Math.min(1, dt * (P.stall ? 7 : 3)));
}

// Under the canopy (the flight itself: chute.js). While it opens the wing brakes the fall down to its glide; then the hands
// have the toggles: pull to brake, push for the front risers, left and right for the toggles.
const _want = new THREE.Vector3();
const airLeft = {}, airRight = {};
function sampleWingWind(dt) {
  // The two halves can be in different air near a ridge. Sample at 10 Hz
  // and smooth the difference before it reaches the suspension.
  if (P.flightT >= P.nextShear) {
    const {x,y,z} = P.pos, sn = Math.sin(P.h), cs = Math.cos(P.h);
    const dx = 3.3 * cs, dz = -3.3 * sn;
    airAt(airLeft, MAP_ID, sky, x + dx, y + 4, z + dz, P.flightT, groundOrWater);
    airAt(airRight, MAP_ID, sky, x - dx, y + 4, z - dz, P.flightT, groundOrWater);
    const headwind = (airRight.x - airLeft.x) * sn + (airRight.z - airLeft.z) * cs;
    P.windBias = clamp(airLeft.y - airRight.y + 0.4 * headwind, -1, 1);
    P.nextShear = P.flightT + 0.10;
  }
  P.shear = lerp(P.shear, P.windBias, 1 - Math.exp(-dt * 5));
}
function canopyStep(dt, inp) {
  const prev = P.canopyT;
  if (!P.dynamic || prev >= OPEN_T) P.canopyT += dt;
  const ready = P.canopyT > OPEN_T;
  const roll = ready ? inp.roll : 0, pitch = ready ? inp.pitch : 0;
  if (!P.dynamic) P.rollIn = lerp(P.rollIn, roll, Math.min(1, dt * 6));
  const vx0 = P.vel.x, vy0 = P.vel.y, vz0 = P.vel.z, was = P.cst;
  if (P.dynamic) {
    // Keep ground velocity continuous as the canopy crosses a gust.
    // The change in airflow alters the next lift and drag calculation.
    const x = vx0 - wind.x, y = vy0 - wind.y, z = vz0 - wind.z;
    P.V = Math.hypot(x, y, z);
    P.gam = Math.atan2(y, Math.hypot(x, z));
    P.h = Math.atan2(x, z);
    if (ready && sky.speed) sampleWingWind(dt);
  }
  if (!ready && P.dynamic) {
    inflateStep(P, dt);
    setVelocity();
    P.openLoss = P.openedAt - P.pos.y - P.vel.y * dt;
    if (prev < 0.54 && P.canopyT >= 0.54) { sfx.open(); shake = Math.max(shake, Math.min(0.72, P.V * 0.009)); }
    if (P.canopyT >= OPEN_T && P.peakLoad > 4) canopyEvent('Harte Öffnung');
  } else if (!ready) {
    const rate = 1.2 + smooth(0, 1.6, P.canopyT) * 2;
    _want.set(Math.sin(P.h) * 12.5, -4.2, Math.cos(P.h) * 12.5);
    P.vel.lerp(_want, 1 - Math.exp(-dt * rate));
    P.V = P.vel.length(); P.gam = Math.atan2(P.vel.y, Math.hypot(P.vel.x, P.vel.z));
  } else {
    chuteStep(P, pitch, roll, dt);
    setVelocity();
  }
  P.gamma = P.gam;
  if (P.dynamic) P.rollIn = P.tog;
  P.bank = lerp(P.bank, (P.dynamic ? P.tog : roll) * 0.35, dt * 3);

  // what the pilot hears and feels of it: the cloth rattles before the stall, bangs when it folds up and when it fills again
  if (P.cst === 1 && !was) { toast('FULL STALL!'); shake = Math.max(shake, 0.6); canopyEvent('Full Stall'); feats.event('fullStall'); }
  if (P.cst === 2 && was === 1) sfx.open();
  const rattle = P.cst === 1 ? 1 : P.cst ? 0 : P.sto;
  if (rattle > 0.02) { P.flapT -= dt; if (P.flapT <= 0) { P.flapT = sr(0.14, 0.3) * lerp(1.5, 0.7, rattle); sfx.flap(); } shake = Math.max(shake, 0.1 + 0.16 * rattle); }
  if (Math.abs(P.cb) > 1.2 && !P.inSpiral) { P.inSpiral = true; toast('STEILSPIRALE!'); canopyEvent('Steilspirale'); feats.event('spiral'); } else if (Math.abs(P.cb) < 0.8) P.inSpiral = false;

  if (P.dynamic) {
    SW.x = P.surge;
    SW.z = P.cb;
  } else {
    // Recorded courses retain their original visual pendulum.
    const ax = (P.vel.x - vx0) / dt, ay = (P.vel.y - vy0) / dt + G, az = (P.vel.z - vz0) / dt;
    const sh = Math.sin(P.h), ch = Math.cos(P.h), fF = ax * sh + az * ch, fL = ax * ch - az * sh;
    P.gload = Math.hypot(ax, ay, az) / G;
    const phys = smooth(OPEN_T, OPEN_T + 0.8, P.canopyT), deep = smooth(0.9, 1.4, Math.abs(P.cb));
    let tx = phys * (Math.atan2(fF, Math.max(2, Math.hypot(ay, fL))) * 1.15 + (CHUTE.G0 - P.gam) * 0.5 + P.front * 0.22 - P.brake * 0.1);
    let tz = phys * lerp(Math.atan2(-fL, Math.max(2, ay)), P.cb, 0.35 + 0.65 * deep);
    if (P.cst === 1) { tx = -0.85 * Math.exp(-P.cstT * 1.6) - 0.24 + 0.13 * Math.sin(P.canopyT * 2.1); tz = 0.1 * Math.sin(P.canopyT * 1.7); }
    if (rattle > 0 && P.cst !== 1) { tx += rattle * 0.07 * Math.sin(P.canopyT * 23); tz += rattle * 0.06 * Math.sin(P.canopyT * 17.3); }
    const w = lerp(1.5, 2.7, smooth(1.2, 2.4, P.canopyT)), dmp = lerp(0.9, 0.6, phys);
    SW.vx += ((clamp(tx, -1.2, 0.95) - SW.x) * w * w - SW.vx * dmp * w) * dt; SW.x = clamp(SW.x + SW.vx * dt, -1.4, 1.25);
    SW.vz += ((clamp(tz, -1.5, 1.5) - SW.z) * w * w - SW.vz * dmp * w) * dt; SW.z = clamp(SW.z + SW.vz * dt, -1.54, 1.54);
  }
  // Keep the spiral rotation separate from the fore/aft swing. The
  // harness and wing share it, including while flying out of the turn.
  SW.dive = ready ? spiralTilt(P, SW.x, SW.dive, dt) : 0;
  // The pilot follows the loaded lines with a slight delay.
  SW.bvx += ((-Math.PI / 2 + 0.12 + clamp(SW.x, -0.7, 0.6) * 0.6 - SW.bx) * 20 - SW.bvx * 3.6) * dt; SW.bx += SW.bvx * dt;
  SW.bvz += ((SW.z * 0.92 - SW.bz) * 26 - SW.bvz * 3.4) * dt; SW.bz += SW.bvz * dt;
}
// what happened under the canopy, for the replay
function canopyEvent(label) { if (!CAN_EV.some(e => e.label === label)) CAN_EV.push({ t: P.flightT, label }); }

// Interpolate only the displayed pose. Physics, scoring and replays keep the
// exact fixed-step samples, including at refresh rates above 60 Hz.
function sampleAircraft() {
  if (!HELI || hover()) return;
  const t = clamp(physicsDebt / TICK, 0, 1);
  const s = lerp(previous.rideS, rideS, t), speed = lerp(previous.rideV, rideV, t);
  const lean = (1 - speed / HELI.speed) * 0.3;
  HELI.set(s, speed, lean, true);
}
const lastCells = new Float32Array(CELLS), drawnCells = new Float32Array(CELLS);
function blendCells(out, a, b, t) {
  for (let i = 0; i < CELLS; i++) out[i] = lerp(a[i], b[i], t);
  return out;
}
const canopyKeys = ['canopyT', 'gload', 'brake', 'front', 'rollIn', 'cs', 'sto', 'cb'];
const swingKeys = ['x','z','dive','bx','bz'];
function flightSample() {
  if (previous.state !== state || (state !== 'fly' && state !== 'canopy' && state !== 'slide')) return P;
  const t = clamp(physicsDebt / TICK, 0, 1);
  display.pos.lerpVectors(previous.pos, P.pos, t);
  display.h = previous.h + wrapAngle(P.h - previous.h) * t;
  display.bank = lerp(previous.bank, P.bank, t);
  display.gamma = lerp(previous.gamma, P.gamma, t);
  if (state === 'canopy') {
    display.cells = P.cells ? blendCells(drawnCells, lastCells, P.cells, t) : null;
    for (const key of canopyKeys) display[key] = lerp(previous[key], P[key], t);
    for (const key of swingKeys) display[key] = lerp(previous[key], SW[key], t);
  }
  return display;
}
function step(dt) {
  previous.state = state;
  previous.pos.copy(P.pos);
  previous.h = P.h; previous.bank = P.bank; previous.gamma = P.gamma;
  if (state === 'canopy') {
    if (P.cells) lastCells.set(P.cells);
    for (const key of canopyKeys) previous[key] = P[key];
    for (const key of swingKeys) previous[key] = SW[key];
  }
  stateT += dt;
  if (P.dynamic && (state === 'fly' || state === 'canopy')) {
    airAt(wind, MAP_ID, sky, P.pos.x, P.pos.y, P.pos.z, P.flightT, groundOrWater);
    // Prevent a sideways impulse when leaving a platform or aircraft.
    wind.multiplyScalar(smooth(0.25, 3, P.flightT));
  }
  const inp = AUTO ? autopilot() : (DEBUG && window.__inp) || readInput(dt);

  if (HELI && !replay.active) {
    previous.rideS = rideS; previous.rideV = rideV;
    // the helicopter flies its round whatever the pilot does; in the menu it waits in a hover
    // (a plane cannot wait in the air: it flies its round in the menu too)
    if (hover() || (state === 'menu' && !HELI.plane)) { rideS = HELI.home; rideV = 0; }
    else if (state === 'menu') { rideV = HELI.speed; rideS += rideV * dt; }
    else { rideV = Math.min(HELI.speed, rideV + HELI.speed * dt / 2.5); rideS += rideV * dt; }
    heliPose(state === 'menu' ? 0 : (1 - rideV / HELI.speed) * 0.3);
    if (state === 'menu' || state === 'ride' || state === 'exit') { P.pos.set(START.x, START.y, START.z); P.h = START.h; P.V = rideV; }
  }
  if (W.rail && !replay.active) {
    const ev = W.rail.update(dt, { flying: state === 'fly' || state === 'canopy', x: P.pos.x, z: P.pos.z, vx: P.vel.x, vz: P.vel.z });
    if (ev.horn !== undefined) { sfx.horn(W.rail.loudness(camera.position) * 3); if (state === 'fly') { toast('🚂 Die RhB kommt!'); toastCool = 1.2; } }
  }
  // paragliders and gliders fly on whatever the pilot does (the replay sets their clock back itself)
  if (W.air && !replay.active) W.air.update(dt);
  if (state === 'ride') {
    if (AUTO && stateT > RIDE_T) jump();
    return;
  }
  if (state === 'exit') {
    // little crouch then push off
    pivot.position.y = STAND_Y - Math.sin(Math.min(stateT / 0.35, 1) * Math.PI) * 0.35;
    if (stateT > 0.4) {
      state = 'fly'; stateT = 0;
      if (HELI) {
        // letting go of the skid: the pilot keeps the machine's speed and drops away from its side
        HELI.door(P.pos, 1.2, -0.7);
        P.V = Math.max(9, rideV); P.gamma = P.gam = HELI.climb - 0.08; P.cl = 0.5; P.h = HELI.h;
        exitS = rideS;
      } else {
        P.V = 9; P.gamma = P.gam = 0.2; P.cl = 0.5; P.h = START.h;
        fromExit(P.pos, 0, 0.6, 0.4);
      }
      P.exitY = P.pos.y; setVelocity();
      feats.start({ map: MAP_ID, wait: HELI ? rideT : 0, exit: !HELI ? 'Fels' : HELI.kind === 'balloon' ? 'Ballon' : HELI.plane ? 'Flugzeug' : 'Heli' });
      rig.rotation.set(0, P.h, 0);
      sfx.whoosh();
    }
    return;
  }
  // the rivals fly by the clock of the flight; once the pilot is down it runs on
  RS.t = state === 'fly' || state === 'canopy' ? P.flightT : RS.t + dt;
  if (state === 'fly' || state === 'canopy') {
    if (state === 'fly') flyStep(dt, inp); else canopyStep(dt, inp);
    P.flightT += dt;
    if (MODE === 'race' && RIVALS && !RS.done) raceStep(dt);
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
    if (hit) return crash(hit.kind, hit);
    if (isWater(P.pos.x, P.pos.z)) return crash('Ins Wasser gerutscht');
    if (P.V < 0.8) {
      P.slideBonus = 400 + Math.round(Math.max(0, 600 - lzDist() * 6));
      return land(1, null, true);
    }
    return;
  } else {
    if (state === 'crashed') crashStep(dt);
    else if (state === 'landed' && !P.ended && stateT > 2.4) { P.ended = true; showEnd(true); }
    return;
  }

  const prevX = P.pos.x, prevY = P.pos.y, prevZ = P.pos.z;
  P.pos.addScaledVector(P.vel, dt);
  P.dist += Math.hypot(P.pos.x - prevX, P.pos.z - prevZ);
  if (MODE === 'rings' && RINGS) ringStep(prevX, prevY, prevZ);
  P.maxV = Math.max(P.maxV, P.V);

  const g = groundOrWater(P.pos.x, P.pos.z);
  const agl = P.pos.y - g;
  const overWater = isWater(P.pos.x, P.pos.z);
  // a foot in the water: low over a lake or a river one leg reaches down, and from three metres it cuts the surface
  // (the flight is not touched by it; lower than 0.6 m it is still a water landing)
  if (P.wt < 0.05) P.wk = P.bank >= 0 ? 0 : 1;                                      // the leg on the low side
  P.wt = lerp(P.wt, state === 'fly' && overWater ? 1 - smooth(3.2, 5.5, agl) : 0, Math.min(1, dt * 9));
  P.wd = state === 'fly' && P.wt > 0.9 && agl < 3 && W.waterDist(P.pos.x - Math.sin(P.h) * 1.4, P.pos.z - Math.cos(P.h) * 1.4) > 0.4 ? clamp((3.3 - agl) / 2.4, 0.3, 1) : 0;
  if (P.wd > 0) {
    if (!P.wet) {
      P.wet = true; sfx.splash(); shake = Math.max(shake, 0.3);
      if (P.flightT - P.wetOff > 1.2) { bonus(600, 'FUSS IM WASSER! 💦'); P.wetEv = EVENTS[EVENTS.length - 1]; P.wetEv.wet = P.flightT; }
    }
    if (P.wetEv) P.wetEv.wetEnd = P.flightT;
    P.water += dt * 900 * P.wd;
    P.wetHiss -= dt; if (P.wetHiss <= 0) { P.wetHiss = 0.1; sfx.hiss(P.wd); }
  } else if (P.wet) { P.wet = false; P.wetOff = P.flightT; }
  // the reservoir: a foot in its water, then up and over the crest of the dam (0: not yet, 1: touched, 2: over, -1: over it dry)
  const DAM = W.dam;
  if (DAM && state === 'fly') {
    if (P.wd > 0 && P.dam === 0 && Math.abs(g - DAM.y) < 2) {
      P.dam = 1; P.damV = P.V; DAM.touch.off = true;
      toast('SEE BERÜHRT! ⬆ JETZT ÜBER DIE MAUER');
    }
    // over it is who has the crest behind him and is still flying; how close he came to it is measured on the way
    if ((P.dam === 0 || P.dam === 1) && DAM.dist(P.pos.x, P.pos.z) < 14) P.damH = Math.min(P.damH, agl);
    if ((P.dam === 0 || P.dam === 1) && DAM.crossed(prevX, prevZ, P.pos.x, P.pos.z, 26)) {
      if (P.dam === 1) {
        P.dam = 2; feats.event('dam'); bonus(5000, 'ÜBER DIE STAUMAUER! 🏆'); sfx.ding(); shake = Math.max(shake, 0.8);
        if (P.damH < 10) bonus(1500, 'HAARSCHARF ÜBER DIE KRONE!');
        try { localStorage.setItem('wingsuit-dam-' + MAP_ID, (+localStorage.getItem('wingsuit-dam-' + MAP_ID) || 0) + 1); } catch (e) {}
      } else { P.dam = -1; DAM.touch.off = true; if (MODE === 'free') toast('Ohne See-Berührung zählt die Mauer nicht'); }
    }
  }
  if (state === 'fly' || state === 'canopy') recordSample(agl);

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
    if (Math.abs(dy) < 1.4) hitLine = w.hit || 'Stromleitung';
    else if (state === 'fly' && !P.nearIds.has(w.key)) {
      if (dy < 0 && (!w.under || dy > -(w.uy || 40))) { P.nearIds.add(w.key); bonus(w.under ? 250 : 200, w.under || 'UNTER DER LEITUNG DURCH!'); }
      else if (dy > 0 && dy < 10) { P.nearIds.add(w.key); bonus(w.over ? 100 : 80, w.over || 'KNAPP ÜBER DER LEITUNG!'); }
    }
  }
  // cable cars, their masts and stations, the rack railway and its bridges
  if (W.lifts) { const h = W.lifts.check(prevX, prevY, prevZ, P.pos.x, P.pos.y, P.pos.z, state === 'fly', P.nearIds, bonus); if (h) hitLine = h; }
  // the viaduct, its arches, the train on it, the overhead line's masts
  if (W.rail) { const h = W.rail.check(prevX, prevY, prevZ, P.pos.x, P.pos.y, P.pos.z, state === 'fly', P.nearIds, bonus); if (h) hitLine = h; }
  // paragliders, gliders, the transmitter tower; the close passes worth points
  if (W.air) { const h = W.air.check(prevX, prevY, prevZ, P.pos.x, P.pos.y, P.pos.z, state === 'fly', P.nearIds, bonus, pgNear); if (h) hitLine = h; }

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
      return crash(overWater ? W.waterName(P.pos.x, P.pos.z) : DAM && DAM.dist(P.pos.x, P.pos.z) < 30 ? 'Staumauer' : 'Boden');
    }
    if (hitOb) return crash(hitOb.kind, hitOb);
    if (hitBox) return crash(hitBox.kind, null, true);
    if (hitLine) return crash(hitLine, null, true);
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
    feats.fly({ dt, V: P.V, agl, near, h: P.h, bank: P.bank, gam: P.gamma, stall: P.stall, armed: P.armed, mult: P.mult, prox: P.proxScore, y: P.pos.y,
      edge: P.armed && !P.stall && (P.dynamic ? P.margin < 5 : P.V < AERO.VSTALL + 5), lowPass: agl < 10 && lzDist() < 30 });
    // UI prompts
    chuteBtn.style.display = 'block';
    const late = lzDist() < (MAP.late || 650);                       // (Landwasser: not yet at the viaduct, 420 m before the field)
    chuteBtn.classList.toggle('urgent', late && P.V * 3.6 < 130);
    if (P.stall && (P.dynamic || !late)) hint('Strömungsabriss · Zug lösen');
    else if (P.dynamic && P.armed && P.margin < 3 && !late) hint('Wenig Fahrt · Zug lösen');
    else if (late && agl < 320) hint(P.V > 42 && !P.stall ? '↓ Abfangen · dann Schirm öffnen' : 'Schirm öffnen');
    else if (DAM && P.dam === 1 && P.pos.y < DAM.top + 60) hint(P.pos.y < DAM.top + 3 ? '⬆️ Hochziehen – über die Mauerkrone!' : '✓ Hoch genug – über die Krone!');
    else if (overWater && agl < 30) hint(P.wd > 0 ? '💦 Fuss im Wasser!' : '💦 Noch tiefer: unter 3 m taucht der Fuss ein');
    else hint('');
    if (AUTO && P.apFinal && P.V * 3.6 < 148 && P.flightT > 5) deploy();
  } else if (state === 'canopy') {
    if (agl < 0.4) {
      P.pos.y = g;
      if (overWater) return crash(inSea(P.pos.x, P.pos.z) ? 'Wasserlandung im Meer' : W.inLake(P.pos.x, P.pos.z) ? 'Wasserlandung im See' : 'Wasserlandung im Bach');
      if (P.dynamic ? P.canopyT < 1.65 : P.canopyT < 1.4 && P.vel.length() > 14) return crash('Zu spät gezogen');
      const vs = -P.vel.y, hs = Math.hypot(P.vel.x, P.vel.z);
      // coming down with a collapsed wing or out of a spiral is no landing
      if (P.cs > 0.4 && vs > 7) return crash('Full Stall am Schirm');
      if (Math.abs(P.cb) > 0.95 && vs > 8) return crash('Steilspirale bis zum Boden');
      if (P.dynamic) {
        const {x,z} = P.pos;
        const sx = (groundOrWater(x+2,z) - groundOrWater(x-2,z)) / 4;
        const sz = (groundOrWater(x,z+2) - groundOrWater(x,z-2)) / 4;
        const quality = touchdown(P.vel, sx, sz, P.cb);
        if (quality < 0 || vs > 10) return crash('Aufschlag am Schirm');
        return land(quality, hitOb ? hitOb.kind : null);
      }
      if (vs > 9) return crash('Aufschlag am Schirm');
      return land(vs < 2.9 && hs < 12.5 ? 2 : vs < 4.6 ? 1 : 0, hitOb ? hitOb.kind : null);
    }
    if (hitOb && P.pos.y < hitOb.top - 1) { P.pos.y = hitOb.top; return land(0, hitOb.kind); }
    if (hitBox) return crash(hitBox.kind, null, true);
    if (hitLine) return crash(hitLine, null, true);
    feats.canopy({ dt });
    if (P.dynamic && (P.cst === 1 || P.sto > 0.3 && !P.cst)) hint('Bremsen lösen');
    else if (P.dynamic && P.inSpiral && agl < 110) hint('Spirale · Gegensteuern');
    else if (P.dynamic && P.canopyT <= OPEN_T) hint('');
    else {
      if (P.dynamic && agl < 20 && !P.cst && P.flightT >= P.nextFlare) {
        P.flareAt = flareHeight(P, wind, groundOrWater);
        P.nextFlare = P.flightT + 0.08;
      }
      const flare = agl < (P.dynamic ? P.flareAt : 5.5) && P.brake < 0.5 && !P.cst;
      hint(flare ? (usingPad ? 'LT + RT · Jetzt bremsen!' : '↓ Jetzt bremsen!') : '');
    }
  }
}

// ---------------- visuals of the flier ----------------
// the pilot in flight: limbs, head and the little movements of the body, from the state of the flight (the game and its replays)
function flyPose(p, bank, steer, fl, V, sliding, sweep, wt = 0, wk = 0) {
  const turn = bank / 1.05, lead = steer - turn;                               // the arms are ahead of the bank while a turn begins
  const legSpread = sliding ? 0.1 : 0.2 + Math.max(0, p) * 0.08 - Math.max(0, -p) * 0.06 + fl * 0.08;
  flier.fly({ sweep, legSpread, turn, steer: sliding ? 0 : steer, pin: p, flutter: sliding ? 0.004 : 0.01 * clamp(V / 60, 0, 1.5), flail: fl, speed: sliding ? 0 : clamp(V / 60, 0, 1.5), t: time, dip: wt, dipLeg: wk });
  if (sliding) return model.rotation.set(0, 0, 0);
  model.rotation.set(fl * 0.14 * Math.sin(time * 5.1 + 1), -turn * 0.12 - lead * 0.08 + fl * 0.16 * Math.sin(time * 4.3), Math.sin(time * 2.3) * 0.025 - lead * 0.1 + fl * 0.24 * Math.sin(time * 6.7));
}
// a foot in the water: the leg reaches down, and the pilot is drawn as low as it takes for the toes to cut the surface
// (only the picture: the flight stays where it is). Leaves the point of the cut in FOOT; true if the toes are in.
const FOOT = new THREE.Vector3();
function dipFoot(x, y, z, h, wt, wk) {
  if (!(wt > 0.02)) return false;
  pivot.position.y = 0;
  flier.foot(wk, FOOT);
  const sn = Math.sin(h), cs = Math.cos(h), fx = x + FOOT.x * cs + FOOT.z * sn, fz = z - FOOT.x * sn + FOOT.z * cs;
  const wy = groundOrWater(fx, fz), need = y + FOOT.y - (wy - 0.14), drop = clamp(need, 0, 2.4) * smooth(0.3, 1, wt);
  pivot.position.y = -drop;
  FOOT.set(fx, wy, fz);
  return need - drop < 0.1;
}
const flySweep = (p, fl) => 0.08 + (p > 0 ? p * 0.32 : p * 0.5) + fl * 0.2;
// the pilot under his canopy and the canopy over him. a: { c: seconds since the pull, br: brake, ro: toggle left / right,
// sx, sz: lean of the wing, bx, bz: how the body hangs, b: bank }; settle: 0 flying .. 1 the wing lies behind the pilot
const _qx = new THREE.Quaternion(), _qz = new THREE.Quaternion(), _hands = [new THREE.Vector3(), new THREE.Vector3()];
const AX = new THREE.Vector3(1, 0, 0), AZ = new THREE.Vector3(0, 0, 1), SHZ = 0.222 * 1.65;
function hangPose(a, settle, landed, yaw = 0) {
  const e = settle * settle * (3 - 2 * settle);
  const flex = landed && a.cells ? (0.22 + 0.65 * smooth(0, 7, -P.vel.y)) *
    smooth(0, 0.11, settle) * (1 - smooth(0.11, 0.49, settle)) : 0;
  const hangY = STAND_Y * (1 - Math.exp(-a.c * 3)) - 0.39 * flex * flex;
  // the body hangs from the shoulders: turned into the turn, swinging with the lines
  pivot.quaternion.setFromAxisAngle(AZ, a.bz * (1 - e)).multiply(_qx.setFromAxisAngle(AX, lerp(a.bx, -Math.PI / 2, e))).multiply(_qz.setFromAxisAngle(AZ, a.b * (1 - e)));
  pivot.quaternion.premultiply(_qx.setFromAxisAngle(AX, a.dive * (1 - e)));
  const k = smooth(0, 0.5, a.c);
  _v.set(0, 0, SHZ).applyQuaternion(pivot.quaternion);
  pivot.position.set(-_v.x * k, hangY + (SHZ - _v.y) * k, -_v.z * k);
  model.rotation.set(0, 0, 0);
  const travel = a.cells ? 1 : 0.75, fr = a.fr || 0;
  const pullR = a.c > OPEN_T ? clamp(a.br + Math.max(0, a.ro) * travel, 0, 1) : 0;
  const pullL = a.c > OPEN_T ? clamp(a.br + Math.max(0, -a.ro) * travel, 0, 1) : 0;
  if (landed) flier.pose(0, 0, 0, 0, true, time, flex);
  else flier.poseCanopy(Math.max(pullR, fr * 0.34), Math.max(pullL, fr * 0.34), a.c, a.ro,
    smooth(0.15, 0.9, a.c), a.c < 0.45 ? Math.sin(a.c / 0.45 * Math.PI) : 0);
  canopy.visible = true;
  canopy.position.set(0, hangY + SHOULDER_Y - STAND_Y, 0);
  flier.hand(0, _hands[0]); flier.hand(1, _hands[1]);
  canopy.userData.update({ t: a.c, time: a.c, cells: a.cells, load: a.load, brakeL: pullL, brakeR: pullR, front: fr, swingX: a.sx + a.dive, swingZ: a.sz, settle: e, drop: P.drop, hands: landed ? null : _hands, yaw, stall: landed ? 0 : a.cs || 0, shake: landed ? 0 : a.so || 0 });
}
const _live = {};
let stepping = 0;          // tests step the flight by hand: the spray follows those steps
function updateFlierVisual(dt, pose = P) {
  if (state !== 'fly') spray.release();
  if (state === 'crashed' && flier.ragdoll.sim.active) {
    flier.ragdoll.apply(undefined, time);
    if (canopy.visible) {
      // the wing comes down after him, still on its lines
      const R = flier.ragdoll.sim.p;
      P.settle = Math.min(1, P.settle + dt * 0.8);
      canopy.position.set(R[3] - rig.position.x, R[4] - rig.position.y, R[5] - rig.position.z);
      canopy.userData.update({ t: Math.max(P.canopyT, 0.5), time, brakeL: 0, brakeR: 0, swingX: SW.x + SW.dive, swingZ: SW.z, settle: P.settle * P.settle * (3 - 2 * P.settle), drop: dropFor(R[3], R[4], R[5], P.crashH), yaw: P.crashH });
    }
    return;
  }
  rig.position.copy(pose.pos);
  rig.rotation.y = pose.h;
  // on the skid the pilot leans with the machine, looking out of its side; letting go he turns into the wind
  if (HELI && (state === 'menu' || state === 'ride' || state === 'exit')) HELI.seat(rig, state === 'exit' ? 1 - smooth(0, 0.4, stateT) : 1);
  pivot.rotation.order = 'YXZ';
  if (state === 'fly' || state === 'slide') {
    const sliding = state === 'slide';
    const pitch = sliding ? 0.05 : pose.gamma + P.aoa;
    pivot.rotation.x = lerp(pivot.rotation.x, -pitch, Math.min(1, dt * 8));
    pivot.rotation.z = lerp(pivot.rotation.z, sliding ? Math.sin(time * 9) * 0.05 : pose.bank, Math.min(1, dt * 8));
    pivot.position.y = lerp(pivot.position.y, sliding ? 0.35 : 0, Math.min(1, dt * 3));
    const p = P.pin || 0, fl = sliding ? 0 : P.flail, sweep = sliding ? -0.7 : flySweep(p, fl);
    P.sweep = lerp(P.sweep ?? sweep, sweep, Math.min(1, dt * 7));
    flyPose(p, pose.bank, P.steer, fl, P.V, sliding, P.sweep, sliding ? 0 : P.wt, P.wk);
    if (!sliding && dipFoot(pose.pos.x, pose.pos.y, pose.pos.z, pose.h, P.wt, P.wk) && P.wd > 0) spray.touch(FOOT.x, FOOT.y, FOOT.z, P.vel.x, P.vel.z, P.wd, window.__pause ? stepping : dt); else spray.release();
  } else if (state === 'canopy' || state === 'landed') {
    if (state === 'landed') { P.settle = Math.min(1, P.settle + dt * 0.7); SW.bz = lerp(SW.bz, 0, Math.min(1, dt * 4)); }
    const swing = pose === display ? pose : SW;
    hangPose(Object.assign(_live, { c: pose.canopyT, cells: pose.cells, load: pose.gload, br: pose.brake, fr: pose.front, ro: pose.rollIn,
      sx: swing.x, sz: swing.z, dive: swing.dive, bx: swing.bx, bz: swing.bz, b: pose.bank, cs: pose.cs, so: P.cst ? 0 : pose.sto }), P.settle, state === 'landed');
  } else {
    flier.pose(0, 0, 0, 0, true, time, state === 'exit' ? Math.sin(Math.min(stateT / 0.35, 1) * Math.PI) : 0);   // knees bend for the push-off
  }
}

// ---------------- camera ----------------
const camState = { pan: 0, tilt: 0, rear: false, pos: new THREE.Vector3(), look: new THREE.Vector3(), init: false, fov: 75, roll: 0 };
const _v = new THREE.Vector3(), _w = new THREE.Vector3();
let camOverride = null;
// Exponential damping for a moving target, integrated over the frame.
// This avoids the change in follow distance when frame times alternate.
function followCamera(value, target, last, rate, dt) {
  const x = dt * rate, blend = -Math.expm1(-x);
  value.lerp(target, blend);
  if (x > 0 && camState.init && camState.mode === state) {
    last.sub(target);
    value.addScaledVector(last, blend / x - Math.exp(-x));
  }
  last.copy(target);
}
const lastWant = new THREE.Vector3(), lastLook = new THREE.Vector3();
// Rotate the finished chase shot around its subject. Keep camState intact so
// the return to centre follows the usual camera even while banking or diving.
const focus = new THREE.Vector3(), aim = new THREE.Vector3(), right = new THREE.Vector3();
const upAxis = new THREE.Vector3(0, 1, 0);
function lookAround(dt, pose) {
  const riding = HELI && (state === 'ride' || state === 'exit');
  const active = riding || state === 'fly' || state === 'canopy' || state === 'slide';
  const x = active ? pad.input.lookX : 0, y = active ? pad.input.lookY : 0;
  // Pan in quarter turns. Mirror only the horizontal input in the rear view.
  // Unwrap only on mode changes so sweeping through the rear never crosses the nose.
  const rear = !!(active && pad.input.rear);
  const target = rear ? 2 + x : x;
  if (rear !== camState.rear) {
    camState.pan += 4 * Math.round((target - camState.pan) / 4);
    camState.rear = rear;
  }
  const blend = -Math.expm1(-dt * (rear || x || y ? 12 : 8));
  camState.pan = lerp(camState.pan, target, blend);
  camState.tilt = lerp(camState.tilt, y, blend);
  const amount = Math.hypot(camState.pan - 4 * Math.round(camState.pan / 4), camState.tilt);
  aim.copy(camState.look);
  if (amount < .0001) return;
  focus.copy(riding ? HELI.group.position : pose.pos);
  if (riding && HELI.kind === 'balloon') focus.y += 6;
  if (state === 'canopy') focus.y += 4 * smooth(0, OPEN_T, pose.canopyT);
  const offset = camera.position.sub(focus);
  const yaw = -camState.pan * (Math.PI / 2);
  offset.applyAxisAngle(upAxis, yaw);
  const angle = Math.atan2(offset.y, Math.hypot(offset.x, offset.z));
  const pitch = clamp(camState.tilt * 1.08, Math.min(0, -1.36 - angle), Math.max(0, 1.36 - angle));
  right.set(-offset.z, 0, offset.x).normalize();
  offset.applyAxisAngle(right, pitch).add(focus);
  aim.sub(focus).applyAxisAngle(upAxis, yaw).applyAxisAngle(right, pitch).add(focus);
  aim.lerp(focus, smooth(0, .65, amount));
  camera.position.y = Math.max(camera.position.y, groundOrWater(camera.position.x, camera.position.z) + 1.5);
}
function updateCamera(dt, pose = P) {
  if (camOverride) { camera.position.set(...camOverride[0]); camera.lookAt(...camOverride[1]); camera.fov = 60; camera.updateProjectionMatrix(); camera.userData.sky.position.copy(camera.position); return; }
  let want, look, k = 5, kl = 0;
  if (HELI && (state === 'ride' || state === 'exit')) {
    W.rideCam(_v, _w, camera.aspect); want = _v; look = _w;
    k = 16;
  } else if (state === 'exit') {
    // Push the camera forward from over the pilot's shoulder at takeoff.
    const t = smooth(0, 0.4, stateT);
    want = fromExit(_v, 1.55 - 1.25*t, 3.3 + t, -5.1 - t);
    look = fromExit(_w, 0, 0.9 - 1.8*t, 0.4 + 4*t);
    k = 3;
  } else if (state === 'fly' || state === 'slide') {
    // camera rides close behind the flier: only its direction is smoothed, so the flier never runs away
    if (camState.h === undefined) { camState.h = pose.h; camState.g = pose.gamma; }
    camState.h += wrapAngle(pose.h - camState.h) * (1 - Math.exp(-dt * 4));
    camState.g = lerp(camState.g, Math.max(pose.gamma, -1.3), 1 - Math.exp(-dt * 4));
    const ch = Math.cos(camState.g);
    const dx = Math.sin(camState.h) * ch, dy = Math.sin(camState.g), dz = Math.cos(camState.h) * ch;
    const back = closeCam ? 3.15 + P.V * 0.005 : 4.6 + P.V * 0.012;
    want = _v.set(pose.pos.x - dx * back, pose.pos.y - dy * back + (closeCam ? 1.05 : 2.0), pose.pos.z - dz * back);
    look = _w.set(pose.pos.x + dx * 16, pose.pos.y + dy * 16 - 0.6, pose.pos.z + dz * 16);
    k = 16;
  } else if (state === 'canopy') {
    // while the wing opens the camera stands off to the side, then it settles behind the pilot.
    // In a spiral it does not let itself be whipped round with him: it hangs back over the axis of the helix and watches him go
    // round his wing. In a full stall it drops down and to the side, so that he is seen hanging under the slack cloth.
    const sp = smooth(1.0, 1.35, Math.abs(pose.cb));
    P.camH = P.camH === undefined ? pose.h : P.camH + wrapAngle(pose.h - P.camH) * (1 - Math.exp(-dt * lerp(14, 0.4, sp)));
    const R = sp * Math.sign(P.omega) * Math.min(8, Math.hypot(P.vel.x, P.vel.z) / Math.max(0.8, Math.abs(P.omega)));
    const bx = pose.pos.x - Math.cos(pose.h) * R, bz = pose.pos.z + Math.sin(pose.h) * R;          // the pilot, or the middle of his circle
    const fx = Math.sin(P.camH), fz = Math.cos(P.camH), side = (1 - smooth(1.4, 3.6, pose.canopyT)) * 9 + 9 * pose.cs;
    // Frame both the wing and the pilot. Ease back during a spiral or collapse.
    const close = closeCam ? smooth(1.2, 3.6, pose.canopyT) * (1 - sp) * (1 - pose.cs) : 0;
    // In the close view see under the wing. Ease the camera up on
    // approach to leave the landing field visible below the pilot.
    const under = close * smooth(16, 80, pose.pos.y - groundOrWater(pose.pos.x, pose.pos.z));
    // Leave room for both end cells on narrow screens. Follow part of the
    // span's sideways motion in a bank without turning the horizon.
    const portrait = 1 - smooth(0.52, 0.9, camera.aspect);
    const fit = 6.7 / (camera.aspect * Math.tan(camera.userData.base * Math.PI / 360)) + 2.5;
    const back = Math.max(20 - 7 * close, fit + 3 * (1 - close)) + 8 * sp - 3 * pose.cs;
    const track = -portrait * 3.6 * Math.sin(pose.cb) * (1 - sp);
    const ahead = (20 - 12 * close) * (1 - sp) * (1 - pose.cs);
    want = _v.set(bx - fx * back + fz * (side + track), pose.pos.y + 6 + 3 * sp - 6 * pose.cs + close - 3.6 * under, bz - fz * back - fx * (side + track));
    look = _w.set(bx + fx * ahead + fz * track, pose.pos.y - 5 + 3 * sp + 9 * pose.cs + 7 * close + 3.5 * under, bz + fz * ahead - fx * track);
    k = 3;
  } else if (state === 'crashed') {
    // stays on the tumbling pilot, from behind the line he came in on, drifting round
    const a = P.crashH + Math.PI + 0.45 + stateT * 0.2;
    want = _v.set(pose.pos.x + Math.sin(a) * 9, pose.pos.y + 3.6, pose.pos.z + Math.cos(a) * 9);
    look = _w.set(pose.pos.x, pose.pos.y + 0.5, pose.pos.z);
    k = 4.5; kl = 10;
  } else {
    const a = time * 0.3;
    want = _v.set(pose.pos.x + Math.sin(a) * 14, pose.pos.y + 6, pose.pos.z + Math.cos(a) * 14);
    look = _w.set(pose.pos.x, pose.pos.y + 1.5, pose.pos.z);
    k = 2;
  }
  if (!camState.init) { camState.pan = camState.tilt = 0; camState.rear = false; camState.pos.copy(want); camState.look.copy(look); }
  followCamera(camState.pos, want, lastWant, k, dt);
  followCamera(camState.look, look, lastLook, kl || k * 1.5, dt);
  camState.init = true; camState.mode = state;
  const gmin = groundOrWater(camState.pos.x, camState.pos.z) + 1.5;
  if (camState.pos.y < gmin) camState.pos.y = gmin;
  camera.position.copy(camState.pos);
  lookAround(dt, pose);
  // keep the flier in sight: if terrain sits between camera and flier, lift the camera
  if (state === 'fly' || state === 'canopy' || state === 'slide') {
    let need = 0;
    for (let k2 = 1; k2 < 8; k2++) {
      const t = k2 / 8;
      const x = lerp(camera.position.x, pose.pos.x, t), z = lerp(camera.position.z, pose.pos.z, t), y = lerp(camera.position.y, pose.pos.y, t);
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
  camera.lookAt(aim);
  camState.roll = lerp(camState.roll, state === 'fly' ? pose.bank * (closeCam ? 0.48 : 0.22) : 0, Math.min(1, dt * 4));
  camera.rotateZ(-camState.roll);
  const base = camera.userData.base;
  const fov = state === 'fly' ? base + (closeCam ? 9 : 0) + clamp((P.V - 40) / 40, 0, 1) * 10 : base;
  camState.fov = lerp(camState.fov, fov, Math.min(1, dt * 3));
  camera.fov = camState.fov; camera.updateProjectionMatrix();
  camera.userData.sky.position.copy(camera.position);
}

// ---------------- HUD ----------------
const totalB = $('total').querySelector('b'), navI = $('nav').querySelector('i'), navS = $('nav').querySelector('span');
const H = { agl: $('sAgl'), prox: $('proxScore'), multi: $('proxMulti'), fill: $('proxFill'), spd: $('sSpd') };

function flightInstruments(agl) {
  const visible = state === 'fly' || state === 'canopy';
  $('variometer').hidden = !visible;
  if (!visible) return;
  const speed = Math.hypot(wind.x, wind.z);
  $('windReadout').hidden = speed < 0.12;
  $('windDir').style.transform = 'rotate(' + wrapAngle(P.h - Math.atan2(wind.x, wind.z)) + 'rad)';
  $('windSpeed').textContent = Math.round(speed * 3.6) + ' km/h';
  $('vertical').textContent = (P.vel.y > 0 ? '↑ +' : '↓ ') + P.vel.y.toFixed(1) + ' m/s';
  const cue = $('flightCue');
  cue.classList.remove('caution');
  if (!P.dynamic) { cue.textContent = ''; return; }
  if (state === 'fly') {
    if (agl < 260 || P.vel.y < -45) {
      const reserve = openingMargin(P, wind, groundOrWater);
      cue.textContent = reserve <= 0 ? 'Öffnung zu tief' : 'Reserve ~' + Math.round(reserve) + ' m';
      cue.classList.toggle('caution', reserve < 16);
    } else if (wind.y > 0.65) cue.textContent = 'Aufwind +' + wind.y.toFixed(1) + ' m/s';
    else if (wind.y < -0.65) cue.textContent = 'Abwind ' + wind.y.toFixed(1) + ' m/s';
    else cue.textContent = P.gload.toFixed(1) + ' g';
  } else if (P.canopyT < OPEN_T) {
    cue.textContent = P.canopyT < 0.45 ? 'Leinen' : P.canopyT < 1 ? 'Entfaltung' : 'Öffnung ' + Math.round(100 * P.canopyT / OPEN_T) + ' %';
  } else {
    cue.textContent = P.cst === 1 ? 'Full Stall' : P.cst === 2 ? 'Füllt sich' :
      P.sto > 0.25 ? 'Wenig Fahrt' : P.inSpiral ? 'Spirale · ' + P.gload.toFixed(1) + ' g' :
      Math.abs(P.tog) > 0.04 ? 'L ' + Math.round(P.left * 100) + ' · R ' + Math.round(P.right * 100) + ' %' :
      P.front > 0.1 ? 'Front ' + Math.round(P.front*100) + ' %' :
      P.brake > 0.05 ? 'Bremse ' + Math.round(P.brake*100) + ' %' : 'Gleitflug';
    cue.classList.toggle('caution', !!P.cst || P.inSpiral || P.sto > 0.25);
  }
}
function updateHud(dt) {
  hudT -= dt; if (hudT > 0) return; hudT = 0.08;
  const agl = Math.max(0, P.pos.y - groundOrWater(P.pos.x, P.pos.z));
  flightInstruments(agl);
  H.agl.textContent = Math.round(agl);
  $('view').hidden = state !== 'fly' && state !== 'canopy';
  $('photoBtn').hidden = !['fly','canopy','ride'].includes(state);
  $('pauseBtn').hidden = $('photoBtn').hidden;
  const elapsed = Math.floor(state === 'ride' ? stateT : P.flightT);
  $('clock').textContent = Math.floor(elapsed / 60) + ':' + String(elapsed % 60).padStart(2, '0');
  $('distance').textContent = (P.dist / 1000).toFixed(2) + ' km';
  $('gauge').style.setProperty('--v', Math.min(100, P.V * 3.6 / 3.5) + '%');
  $('speed').classList.toggle('low', state === 'fly' && P.armed && agl < 30);
  $('nav').dataset.mode = state === 'ride' ? 'Anflug' : state === 'canopy' ? 'Schirm' : MODE === 'rings' ? 'Parcours' : MODE === 'race' ? 'Rennen' : 'Freiflug';
  H.spd.textContent = Math.round(P.V * 3.6);
  H.prox.textContent = Math.round(P.proxScore).toLocaleString('de-CH');
  H.multi.textContent = 'x' + P.mult;
  H.multi.style.opacity = P.mult > 1 ? 1 : 0.45;
  const lvl = state === 'fly' ? clamp((40 - agl) / 36, 0, 1) : 0;
  H.fill.style.width = (lvl * 100).toFixed(0) + '%';
  if (state === 'fly' || state === 'canopy' || state === 'slide') totalB.textContent = totalScore().toLocaleString('de-CH');
  // the arrow points to the main field, or to the other one once that is the one within reach
  // before that, where there is one: to the mouth of the gorge, as long as it is still ahead and below
  const ring = MODE === 'rings' && RINGS && !RINGS.done && state !== 'ride' ? RINGS.rings[RINGS.next] : null;
  const ck = W.crack, toCrack = ck && MODE === 'free' && state === 'fly' && !gates[0].done && (ck.x - P.pos.x) * ck.fx + (ck.z - P.pos.z) * ck.fz > -40 && P.pos.y > ck.y + 20;
  // on the reservoir: to where the water is best touched, then to the dam, as long as it is still ahead
  const dm = W.dam, toDam = dm && MODE === 'free' && state === 'fly' && (P.dam === 0 || P.dam === 1) && (P.pos.x - dm.x) * dm.nx + (P.pos.z - dm.z) * dm.nz > (P.dam ? 0 : 150) ? (P.dam ? dm : dm.touch) : null;
  const nf = nearLZ(), lzf = ring || toDam || (toCrack ? ck : MODE !== 'race' && nf !== W.lzs[0] && Math.hypot(nf.x - P.pos.x, nf.z - P.pos.z) < 900 ? nf : W.lzs[0]);
  const dx = lzf.x - P.pos.x, dz = lzf.z - P.pos.z;
  const bearing = wrapAngle(Math.atan2(dx, dz) - P.h);
  navI.style.transform = `rotate(${-bearing}rad)`;
  const d = Math.hypot(dx, dz);
  const ds = d > 1000 ? (d / 1000).toFixed(1) + ' km' : Math.round(d) + ' m';
  if (ring) { const dy = Math.round(ring.y - P.pos.y); navS.textContent = `Ring ${RINGS.next + 1}/${RINGS.n} · ${ds} · ${dy > 6 ? '▲ ' + dy + ' m höher' : dy < -6 ? '▼ ' + -dy + ' m tiefer' : '● auf Höhe'}`; }
  else if (state === 'ride' && hover()) navS.textContent = MODE === 'race' ? 'Rennen: zuerst im Landekreis gewinnt' : MODE === 'rings' ? `Parcours: ${RINGS.n} Ringe · Landeplatz ${ds}` : W.dam ? 'Stausee-Challenge: See berühren → über die Mauer' : `Landeplatz ${ds}`;
  else if (toDam) { const up = Math.round(dm.top + 3 - P.pos.y); navS.textContent = P.dam ? `Staumauer ${ds} · ${up > 0 ? '▲ noch ' + up + ' m' : '✓ ' + -up + ' m drüber'}` : `See berühren ${ds} · ${Math.round(P.pos.y - dm.y)} m über dem Wasser`; }
  else if (MODE === 'race' && (state === 'fly' || state === 'canopy')) navS.textContent = `Platz ${RS.place || 1}/${RIVALS.n + 1}${GHOST && P.flightT > 6 && !RS.done ? ` · 👻 ${Math.abs(RS.gap) < 0.05 ? '±' : RS.gap > 0 ? '+' : '−'}${Math.abs(RS.gap).toFixed(1)} s` : ''} · ${lzf.name} ${ds}`;
  else if (state === 'ride') {
    const pk = HELI.next(rideS);
    navS.textContent = `Landeplatz ${ds} · ${pk.icon} ${pk.name} in ${Math.round(pk.d / HELI.speed)} s`;
    skipBtn.textContent = '⏭ ' + HELI.skip(rideS).name;
  } else navS.textContent = toCrack ? `${ck.name} ${ds} · Eingang ${Math.round(P.pos.y - ck.y)} m tiefer` : `${lzf.name} ${ds} · ${Math.round(P.pos.y).toLocaleString('de-CH')} m ü. M.`;
  vign.style.opacity = (state === 'fly' ? clamp((10 - agl) / 9, 0, 1) * 0.6 : 0).toFixed(2);
}

// ---------------- replay montage ----------------
// Every frame of the flight is recorded; afterwards the closest passes are shown as short
// clips, each from a randomly chosen camera (chase, side, front, helmet, fixed, ground, far, orbit),
// in real time or slow motion; a pass by a paraglider from his helmet camera. A crash is always the last clip, in slow motion.
const REC = [], EVENTS = [];
// the closest pass by each paraglider (id -> metres, flight time, tandem): the replay shows those from his helmet camera
const PG_PASS = new Map();
function pgNear(id, d, tandem) { const r = PG_PASS.get(id); if (!r || d < r.d) PG_PASS.set(id, { id, d, t: P.flightT, tandem }); }
let paused = false, pausedScene = null;
function recordSample(agl) {
  const c = state === 'canopy' ? P.canopyT : 0;
  REC.push({ t: P.flightT, x: P.pos.x, y: P.pos.y, z: P.pos.z, h: P.h, g: P.gamma, b: P.bank, pin: P.pin || 0, st: !!P.stall, aoa: P.aoa, agl, V: P.V, rs: P.steer, fl: P.flail, wt: P.wt, wd: P.wd, wk: P.wk, cs: P.cs,
    c, cells: P.cells?.slice(), load: P.gload, br: P.brake, fr: P.front, so: P.cst ? 0 : P.sto, ro: P.rollIn, sx: SW.x, sz: SW.z, dive: SW.dive, bx: SW.bx, bz: SW.bz, tr: W.rail ? W.rail.snap() : null, ar: W.air ? W.air.snap() : 0 });
}
function sampleAt(t, out) {
  let lo = 0, hi = REC.length - 1;
  if (t <= REC[0].t) return Object.assign(out, REC[0]);
  if (t >= REC[hi].t) return Object.assign(out, REC[hi]);
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (REC[m].t <= t) lo = m; else hi = m; }
  const a = REC[lo], b = REC[hi], f = (t - a.t) / Math.max(1e-6, b.t - a.t);
  out.t = t; out.st = a.st;
  out.wk = a.wk;
  out.cells = a.cells && b.cells ? blendCells(out.blend ??= new Float32Array(CELLS), a.cells, b.cells, f) : null;
  for (const k of ['x', 'y', 'z', 'g', 'b', 'pin', 'aoa', 'agl', 'V', 'rs', 'fl', 'wt', 'wd', 'cs', 'c', 'load', 'br', 'fr', 'so', 'ro', 'sx', 'sz', 'dive', 'bx', 'bz', 'ar']) out[k] = lerp(a[k], b[k], f);
  if (!a.c) out.c = 0;                // the pull itself is a cut, not a blend
  if (a.tr) out.tr = a.tr.map((v, i) => (v >= 0 && b.tr[i] >= 0 ? lerp(v, b.tr[i], f) : v));
  out.h = a.h + wrapAngle(b.h - a.h) * f;
  return out;
}
// stationary cameras along the line, all of them track the pilot (pan + zoom)
const CAM_MODES = ['side', 'ahead', 'below', 'high', 'tele', 'behind'];
const MODE_NAMES = { side: 'Streckenrand', ahead: 'Frontal', below: 'Boden-Cam', high: HELI && HELI.plane ? 'Begleit-Cam' : 'Hang-Cam', tele: 'Tele', behind: 'Hinterher', water: 'Wasser-Cam', pg: 'Helmkamera Gleitschirmpilot', pgT: 'Helmkamera Tandempilot' };
// vertical extent of the scene around the pilot (metres): the lens zooms so the pilot stays readable
const MODE_FRAME = { side: 70, ahead: 60, below: 0, high: 80, tele: 55, behind: 65, water: 11, pg: 22 };
function buildClips(crashed) {
  if (REC.length < 40) return [];
  let nFly = REC.length; while (nFly > 0 && REC[nFly - 1].c) nFly--;          // samples under the canopy follow the flight
  const t0 = REC[0].t + 6, tEnd = REC[REC.length - 1].t, tFly = REC[Math.max(0, nFly - 1)].t;
  // highlights: bonus moments first, then the lowest fast passes
  const cands = EVENTS.filter(e => e.t > t0).map(e => ({ t: e.t, w: 3 + e.pts / 100 + (e.wet ? 40 : 0), label: e.label, wet: e.wet, wetEnd: e.wetEnd }));
  // past a paraglider: seen from his helmet (a bonus for it is his pass; a pass within 40 m counts without one)
  const passes = [...PG_PASS.values()].filter(p => p.t > t0 && p.t < tFly - 1);
  for (const c of cands) if (c.label.includes('🪂')) {
    let best = null;
    for (const p of passes) if (Math.abs(p.t - c.t) < 2.5 && (!best || p.d < best.d)) best = p;
    if (best) { c.pg = best.id; c.pgT = best.tandem; c.t = best.t; best.used = true; }
  }
  for (const p of passes) if (!p.used && p.d < 40) cands.push({ t: p.t, w: 2 + (40 - p.d) / 8, label: `${p.tandem ? 'Am Tandem' : 'Am Gleitschirm'} vorbei · ${Math.round(p.d)} m`, pg: p.id, pgT: p.tandem });
  for (let i = 20; i < nFly - 20; i += 4) {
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
    if (crashed && c.t > tFly - 3.5) continue;
    if (picked.some(p => Math.abs(p.t - c.t) < 3)) continue;
    picked.push(c);
  }
  if (!picked.length && !crashed) {   // nothing special: show the lowest moment
    let lo = REC[0]; for (let i = 0; i < nFly; i++) { const a = REC[i]; if (a.t > t0 && a.agl < lo.agl) lo = a; }
    picked.push({ t: lo.t, label: `${Math.round(lo.agl)} m über Grund` });
  }
  picked.sort((a, b) => a.t - b.t);
  const clips = picked.map(c => c.wet
    // the foot in the water: a camera low over the surface right where it happens, and the moment itself in slow motion
    ? { key: c.wet + 0.25, start: Math.max(REC[0].t, c.wet - 2.6), end: Math.min(tFly, c.wetEnd + 2.2), label: c.label, speed: 1, slow: [c.wet - 0.2, Math.min(c.wetEnd, c.wet + 0.9) + 0.25], frame: 11, modes: ['water'] }
    : c.pg !== undefined
    // from the paraglider's helmet: the wingsuit coming, going by, going away
    ? { key: c.t, start: Math.max(REC[0].t, c.t - 3.6), end: Math.min(tFly, c.t + 2.8), label: c.label, speed: 1, pg: c.pg, modes: [c.pgT ? 'pgT' : 'pg'] }
    : { key: c.t, start: Math.max(REC[0].t, c.t - 3.2), end: Math.min(tFly, c.t + 2.6), label: c.label, speed: 1 });
  // under the canopy: the opening, and the landing (or what came instead of it)
  if (tEnd - tFly > 3) clips.push({ key: tFly + 1.4, start: Math.max(REC[0].t, tFly - 2), end: Math.min(tEnd, tFly + 4.6), label: 'Schirmöffnung', speed: 1, frame: 34, modes: ['side', 'behind', 'high', 'tele'] });
  for (const e of CAN_EV) if (e.t < tEnd - 2.5) clips.push({ key: e.t + 2, start: Math.max(tFly + 3, e.t - 2), end: Math.min(tEnd, e.t + 6), label: e.label, speed: 1, frame: 36, modes: ['side', 'high', 'tele', 'behind'] });
  if (!crashed && tEnd - tFly > 9) clips.push({ key: tEnd - 0.6, start: tEnd - 5, end: tEnd, label: 'Landung', speed: 1, frame: 30, modes: ['side', 'ahead', 'below', 'tele'] });
  const tumble = RAG_REC.length ? RAG_REC[RAG_REC.length - 1].t : 0;
  if (crashed) clips.push({ key: tEnd, start: Math.max(REC[0].t, tEnd - 4), end: tEnd + tumble, hit: tEnd, label: 'CRASH: ' + P.cause, speed: 1, crash: true, frame: tEnd - tFly > 1 ? 40 : 0, modes: ['side', 'high', 'tele', 'behind'] });
  if (HELI && tEnd - REC[0].t > 9) clips.unshift({ key: REC[0].t + 1.5, start: REC[0].t, end: REC[0].t + 5, label: HELI.plane ? 'Absprung aus dem Flugzeug' : 'Absprung aus dem Heli', speed: 1 });   // the montage opens with letting go of the skid
  let prev = '';
  for (const c of clips) {
    const ms = (c.modes || CAM_MODES).filter(m => m !== prev);
    c.mode = pick(ms.length ? ms : c.modes); prev = c.mode;
    c.side = srand() < 0.5 ? -1 : 1; c.r = [srand(), srand(), srand()];
  }
  return clips;
}
const replay = { active: false, clips: [], i: 0, t: 0, rate: 1, pos: new THREE.Vector3(), blur: 0, cur: {}, fixed: new THREE.Vector3() };
const replayLabel = $('replayLabel');
function startReplay(crashed) {
  replay.clips = buildClips(crashed);
  if (!replay.clips.length) return;
  replay.active = true; replay.i = 0; $('film').hidden = false;
  beginClip();
}
function stopReplay() { $('film').hidden = true; if (W.air && W.air.pg) W.air.pg.ride(null); replay.active = false; spray.clear(); replayLabel.style.display = 'none'; camera.up.set(0, 1, 0); trail.visible = false; }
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
    const al = Math.pow(1 - u, 1.4) * 0.8 * (tt <= REC[0].t || _tp.c > 0 ? 0 : 1);
    for (const o of [i * 8, i * 8 + 4]) { col[o] = _tcol.r; col[o + 1] = _tcol.g; col[o + 2] = _tcol.b; col[o + 3] = al; }
  }
  trail.geometry.attributes.position.needsUpdate = true;
  trail.geometry.attributes.color.needsUpdate = true;
  trail.visible = true;
}
const _eye = {};
function beginClip() {
  const c = replay.clips[replay.i];
  replay.t = c.start; c.done = false;
  if (c.pg !== undefined) {
    // the helmet camera of a paraglider: only if he is there (else an ordinary camera)
    W.air.show(sampleAt(c.start, {}).ar);
    if (W.air.pg.eye(c.pg, _eye)) {
      replay.fixed.set(_eye.x, _eye.y, _eye.z);
      replay.look = null; replay.snap = true; replay.slowOn = false; spray.clear();
      replayLabel.innerHTML = `<b>▶ REPLAY</b> ${c.label} · ${MODE_NAMES[c.mode]}`;
      replayLabel.style.display = 'block';
      camState.init = false;
      return;
    }
    c.pg = undefined; c.mode = pick(CAM_MODES);
  }
  const k = sampleAt(c.key, {});
  const fx = Math.sin(k.h), fz = Math.cos(k.h), rx = -fz, rz = fx;
  // points along the clip the camera has to see
  const path = [0, 0.25, 0.5, 0.75, 1].map(t => sampleAt(lerp(c.start, c.end, t), {}));
  const margin = c.mode === 'water' ? 0.3 : 1.5;          // over water the line of sight may graze the surface
  const clear = (cx, cy, cz) => {
    for (const p of path) for (let s2 = 1; s2 < 20; s2++) {
      const t = s2 / 20, x = lerp(cx, p.x, t), z = lerp(cz, p.z, t), y = lerp(cy, p.y, t);
      if (groundOrWater(x, z) + margin > y) return false;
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
      case 'water': return [sd * (7 + r() * 8), 2 + r() * 12, 0, 0.9 + r() * 1.3];
      default: return [sd * (160 + r() * 100), r() * 100, 10 + r() * 35, false];
    }
  };
  let best = null;
  for (let tries = 0; tries < 40; tries++) {
    const [lat, ahead, up, onGround] = gen();
    const x = clamp(k.x + rx * lat + fx * ahead, W.X0 + 20, W.X1 - 20), z = clamp(k.z + rz * lat + fz * ahead, W.Z0 + 20, W.Z1 - 20);
    const gy = groundOrWater(x, z);
    const y = onGround ? gy + (onGround === true ? 1.5 : onGround) : Math.max(gy + 3, k.y + up);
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
  replay.look = null; replay.snap = true; replay.slowOn = false; spray.clear();
  replayLabel.innerHTML = `<b>▶ REPLAY</b> ${c.label} · ${MODE_NAMES[c.mode]}`;
  replayLabel.style.display = 'block';
  camState.init = false;
}
function applyPose(a) {
  rig.position.set(a.x, a.y, a.z); rig.rotation.set(0, a.h, 0);
  if (a.c > 0) return hangPose(a, 0, false);
  pivot.rotation.order = 'YXZ';
  pivot.rotation.set(-(a.g + a.aoa), 0, a.b); pivot.position.set(0, 0, 0);
  flyPose(a.pin, a.b, a.rs, a.fl, a.V, false, flySweep(a.pin, a.fl), a.wt || 0, a.wk || 0);
  canopy.visible = false;
  return dipFoot(a.x, a.y, a.z, a.h, a.wt || 0, a.wk || 0) && a.wd > 0.02;
}
// the rag doll as it was t seconds after the crash
const _ragF = new Float32Array(51);
function ragFrame(t) {
  let i = 0; while (i < RAG_REC.length - 2 && RAG_REC[i + 1].t < t) i++;
  const A = RAG_REC[i], B = RAG_REC[Math.min(i + 1, RAG_REC.length - 1)], f = clamp((t - A.t) / Math.max(1e-6, B.t - A.t), 0, 1);
  for (let k = 0; k < 51; k++) _ragF[k] = A.p[k] + (B.p[k] - A.p[k]) * f;
  return _ragF;
}
const _rl = new THREE.Vector3();
function replayUpdate(dt) {
  let c = replay.clips[replay.i];
  // the moment a foot cuts the water plays in slow motion
  const rate = replay.rate = c.slow ? lerp(c.speed, 0.2, smooth(c.slow[0] - 0.3, c.slow[0], replay.t) * (1 - smooth(c.slow[1], c.slow[1] + 0.35, replay.t))) : c.speed;
  if (rate < 0.6 !== replay.slowOn) { replay.slowOn = rate < 0.6; replayLabel.innerHTML = `<b>▶ REPLAY</b> ${c.label} · ${replay.slowOn ? 'Zeitlupe' : MODE_NAMES[c.mode]}`; }
  replay.t += dt * rate;
  if (c.crash && !c.done && replay.t >= c.hit) {
    c.done = true;
    const a = REC[REC.length - 1];
    for (let i = 0; i < 40; i++) spawn(a.x, a.y + 1, a.z, sr(-8, 8), sr(3, 12), sr(-8, 8), sr(0.8, 1.6), sr(0.3, 0.9), pick(['#8b6b4a', '#6f8f4a', '#a08a6a', SUIT, WING]));
    shake = 0.5;
  }
  if (replay.t >= c.end) {
    replay.i = (replay.i + 1) % replay.clips.length;
    beginClip();
    c = replay.clips[replay.i];
  }
  const a = sampleAt(replay.t, replay.cur);
  if (W.rail) W.rail.show(a.tr);
  if (W.air) W.air.show(a.ar);
  replay.gutsT = c.crash && replay.t >= c.hit ? replay.t - c.hit : -1;
  if (c.crash && replay.t > c.hit && RAG_REC.length) {
    // after the impact: the tumble as it happened
    const f = ragFrame(replay.t - c.hit);
    flier.ragdoll.apply(f, time);
    a.x = (f[0] + f[3]) / 2; a.y = (f[1] + f[4]) / 2; a.z = (f[2] + f[5]) / 2; a.V = 0;
    if (canopy.visible) { canopy.position.set(f[3] - rig.position.x, f[4] - rig.position.y, f[5] - rig.position.z); const k = smooth(0, 1.2, replay.t - c.hit); canopy.userData.update({ t: 9, time, swingX: a.sx + a.dive, swingZ: a.sz, settle: k, drop: dropFor(f[3], f[4], f[5], P.crashH), yaw: P.crashH }); }
    spray.release();
  } else if (applyPose(a) === true) spray.touch(FOOT.x, FOOT.y, FOOT.z, Math.sin(a.h) * Math.cos(a.g) * a.V, Math.cos(a.h) * Math.cos(a.g) * a.V, a.wd, dt * rate);
  else spray.release();
  if (HELI) { const hv = hover(); if (hv) HELI.place(hv[0], hv[1], hv[2], hv[3]); else HELI.set(exitS + HELI.speed * replay.t); }          // the helicopter where it was at that moment
  replay.pos.set(a.x, a.y, a.z);
  // camera operator: fixed tripod, pans after the pilot with a little lag, zooms to keep him framed
  const eye = c.pg !== undefined ? W.air.pg.eye(c.pg, _eye) : null;
  if (W.air && W.air.pg) W.air.pg.ride(eye ? c.pg : null);
  if (eye) replay.fixed.set(eye.x, eye.y, eye.z);          // he flies on: the camera with him
  camera.position.copy(replay.fixed);
  if (shake > 0) { camera.position.x += sr(-1, 1) * shake * 0.3; camera.position.y += sr(-1, 1) * shake * 0.3; shake = Math.max(0, shake - dt * 1.5); }
  // zoom so the pilot stays readable, pilot a little below the centre so the landscape shows
  const dist = camera.position.distanceTo(_rl.set(a.x, a.y, a.z));
  const F = c.crash && replay.t > c.hit ? 20 : c.frame || MODE_FRAME[c.mode] || (c.pg !== undefined ? MODE_FRAME.pg : 0);          // the lens closes in on the tumble
  // a helmet camera is wide: it only zooms a little while the wingsuit is far
  const fovT = F ? clamp(2 * Math.atan(F / 2 / dist) * 180 / Math.PI, c.pg !== undefined ? 32 : 18, c.pg !== undefined ? 74 : 70) : 80;
  const fov = replay.snap ? fovT : lerp(camera.fov, fovT, 1 - Math.exp(-dt * 4));
  // the lower half of the screen holds the results / pause buttons: keep the pilot in the upper half
  const lift = -dist * Math.tan(fov * Math.PI / 360) * 0.32;
  if (c.mode === 'water') { _rl.x -= Math.sin(a.h) * 1.5; _rl.z -= Math.cos(a.h) * 1.5; }          // the spray behind him belongs in the picture
  _rl.y += lift + (a.c > 0 ? 4.5 : 0);          // under the canopy: pilot and wing in the picture
  if (!replay.look) replay.look = _rl.clone();
  replay.look.lerp(_rl, 1 - Math.exp(-dt * Math.max(rate, 0.6) * 14));
  camera.up.set(0, 1, 0);
  if (eye) camera.up.set(eye.ux, eye.uy, eye.uz);          // the pilot leans into his turn, the horizon tilts
  camera.lookAt(replay.look);
  camera.fov = fov; replay.snap = false;
  updateTrail(replay.t, a);
  if (c.mode === 'water') trail.visible = false;          // here the water draws the line
  camera.updateProjectionMatrix();
  camera.userData.sky.position.copy(camera.position);
  replay.blur = 0;
}
// pause during the flight: shows the montage of the flight so far
function pauseGame() {
  if (!['fly','canopy','ride'].includes(state) || paused || photo.active) return;
  paused = true;
  hud.style.display = 'none'; chuteBtn.style.display = 'none';
  $('pause').classList.remove('hidden');
  resetInput();
  rideUi(false);
  if (state === 'fly') {
    pausedScene = { train: W.rail?.snap(), air: W.air?.snap() };
    startReplay(false);
  }
}
function resumeGame() {
  if (!paused) return;
  stopReplay();
  if (pausedScene && state === 'fly') {
    W.rail?.show(pausedScene.train); W.air?.show(pausedScene.air);
    canopy.visible = false;
  }
  pausedScene = null;
  paused = false;
  $('pause').classList.add('hidden');
  hud.style.display = 'block';
  camState.init = false; camState.h = undefined;
  rideUi(state === 'ride');
  last = performance.now();
}
$('pauseBtn').addEventListener('click', e => { e.stopPropagation(); pauseGame(); });
$('resume').addEventListener('click', resumeGame);
$('restart').addEventListener('click', () => { paused = false; $('pause').classList.add('hidden'); jump(); });
$('back').onclick = () => {
  paused = false; $('pause').classList.add('hidden'); $('toMenu').click();
  vign.style.opacity = 0; hint(''); resetInput();
};
preferences();
$('audio').onclick = () => { muted = !muted; preferences(); };
$('view').onclick = () => {
  if (state !== 'fly' && state !== 'canopy') return;
  closeCam = !closeCam; preferences();
  toast(closeCam ? 'Nahkamera' : 'Verfolgerkamera');
};


// A separate orbit camera keeps the live chase camera, replay and physics intact.
const photoCam = new THREE.PerspectiveCamera(48, 1, 0.18, 95000);
const orbit = $('orbit'), zoom = $('zoom');
$('photoBtn').onclick = () => {
  if (paused || !['fly', 'ride', 'canopy'].includes(state)) return;
  resetInput();
  photo.active = true;
  photo.target = rig.position.clone();
  photo.target.y += state === 'canopy' ? 4.5 : state === 'ride' ? 1.4 : 0;
  photo.radius = (state === 'canopy' ? 20 : state === 'ride' ? 24 : 6.2);
  photo.yaw = P.h + Math.PI + 0.78;
  photo.pitch = 0.16;
  zoom.value = '48';
  $('photo').hidden = false;
  hud.style.display = chuteBtn.style.display = 'none';
  rideUi(false); vign.style.opacity = 0;
  lineMesh.visible = false;
  if (ac) ac.suspend();
};
orbit.onpointerdown = e => {
  if (photo.pointer != null) return;
  orbit.setPointerCapture(e.pointerId);
  photo.pointer = e.pointerId; photo.x = e.clientX; photo.y = e.clientY;
};
orbit.onpointermove = e => {
  if (photo.pointer !== e.pointerId) return;
  photo.yaw += (e.clientX - photo.x) * 0.009;
  photo.pitch = clamp(photo.pitch + (e.clientY - photo.y) * 0.006, -1.45, 1.45);
  photo.x = e.clientX; photo.y = e.clientY;
};
orbit.onlostpointercapture = () => { photo.pointer = null; };
orbit.onwheel = e => { zoom.value = clamp(+zoom.value - Math.sign(e.deltaY) * 3, 18, 92); };
// The highlight director keeps its own playhead. Inspect any part of the
// recording in the photo camera without changing its clips or the race clock.
const seek = $('seek'), still = {};
function playing(on) {
  photo.playing = on;
  $('play').textContent = on ? 'Ⅱ' : '▶';
}
$('film').onclick = () => {
  if (!replay.active || REC.length < 2) return;
  photo.active = photo.film = true;
  photo.panel = paused ? $('pause') : $('end');
  photo.panel.classList.add('hidden');
  replayLabel.style.display = 'none'; trail.visible = false;
  $('film').hidden = true; $('photo').hidden = $('filmBar').hidden = false;
  $('rate').textContent = '1×'; photo.rate = 1;
  seek.min = REC[0].t; seek.max = REC[REC.length - 1].t;
  seek.value = replay.t; photo.at = +seek.value;
  photo.target = new THREE.Vector3(); photo.yaw = 0.67; photo.pitch = 0.27;
  zoom.value = '52';
  spray.clear(); guts.show(-1);
  if (W.air?.pg) W.air.pg.ride(null);
  if (ac) ac.suspend();
  playing(false);
};
$('play').onclick = () => {
  if (photo.at >= +seek.max - 0.01) photo.at = +seek.min;
  playing(!photo.playing);
};
seek.oninput = () => { playing(false); photo.at = +seek.value; };
$('rate').onclick = () => {
  photo.rate = photo.rate === 1 ? 0.25 : photo.rate === 0.25 ? 0.5 : 1;
  $('rate').textContent = photo.rate + '×';
};
function filmFrame(dt) {
  if (photo.playing) {
    photo.at = Math.min(+seek.max, photo.at + dt * photo.rate);
    if (photo.at >= +seek.max) playing(false);
    seek.value = photo.at;
  }
  const a = sampleAt(photo.at, still);
  $('timecode').textContent = photo.at.toFixed(1) + ' s';
  applyPose(a);
  if (W.rail) W.rail.show(a.tr);
  if (W.air) W.air.show(a.ar);
  if (HELI && !hover()) HELI.set(exitS + HELI.speed * photo.at);
  const opening = smooth(0, 1.3, a.c);
  photo.target.copy(rig.position); photo.target.y += 4.5 * opening;
  photo.radius = 6.4 + 14 * opening;
  sun.position.copy(rig.position).add(SUN_OFF);
  sun.target.position.copy(rig.position);
  groundShadow();
  return a.h + Math.PI;
}
function updatePhoto(dt = 0) {
  const yaw = photo.yaw + (photo.film ? filmFrame(dt) : 0);
  const cam = photoCam, radius = photo.radius * Math.max(1, 0.68 / camera.aspect);
  const r = radius * Math.cos(photo.pitch);
  cam.position.set(r * Math.sin(yaw), radius * Math.sin(photo.pitch), r * Math.cos(yaw)).add(photo.target);
  cam.position.y = Math.max(cam.position.y, groundOrWater(cam.position.x, cam.position.z) + 0.6);
  cam.lookAt(photo.target);
  cam.aspect = camera.aspect; cam.fov = 110 - Number(zoom.value);
  cam.updateProjectionMatrix();
  camera.userData.sky.position.copy(cam.position);
  if (photo.film) {
    W.update(0, time, cam, photo.target);
    if (MODE === 'race' && RIVALS) RIVALS.update(photo.at, time, cam, 0);
  } else W.T.update(cam, photo.target);
  post.render(scene, cam, {blur: 0, time});
}
$('capture').onclick = () => {
  if (!photo.active) return;
  updatePhoto();
  canvas.toBlob(blob => {
    if (!blob) return;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'Eden-' + MAP_ID + '-' + Date.now() + '.png';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }, 'image/png');
};
function closePhoto() {
  photo.active = false; photo.pointer = null;
  $('photo').hidden = true;
  if (photo.film) {
    photo.film = false;
    $('filmBar').hidden = true; $('film').hidden = false;
    photo.panel.classList.remove('hidden'); replayLabel.style.display = 'block';
    replay.snap = true;
  } else {
    hud.style.display = 'block'; rideUi(state === 'ride');
  }
  resetInput();
  if (ac) ac.resume();
  last = performance.now(); hudT = 0;
}
$('photoExit').onclick = closePhoto;

// Gamepad buttons follow the browser's standard layout, including Xbox
// and PlayStation controllers. Keep actions edge-triggered across screens.
const menuPad = selection();
let usingPad = false, padScreen = '', blurred = false;
function leavePad() {
  usingPad = false; padScreen = '';
  menuPad.clear();
  $('padHint').hidden = true;
}
window.addEventListener('pointerdown', leavePad, true);
window.addEventListener('keydown', leavePad, true);
window.addEventListener('blur', () => { blurred = true; pad.reset(); });
window.addEventListener('focus', () => { blurred = false; });
function disconnectPad() {
  if (usingPad && !paused && !P.ended && ['ride', 'fly', 'canopy'].includes(state)) {
    if (photo.active) closePhoto();
    pauseGame();
  }
  leavePad();
}
function updateController(now, dt) {
  if (document.hidden || blurred || !pad.poll(now, disconnectPad)) return;
  const a = pad.input, pressed = i => !!(a.press & (1 << i));
  const nav = a.move;
  const changed = a.press || nav;
  if (changed || a.roll || a.pitch || a.brake || a.lookX || a.lookY || a.rear) usingPad = true;
  if (!usingPad) return;
  const screen = photo.active ? 'photo' : $('guide').open ? 'guide' :
    !$('feats').classList.contains('hidden') ? 'feats' : paused ? 'pause' : P.ended ? 'end' : state;
  const entered = padScreen !== screen;
  if (entered) {
    menuPad.clear(); padScreen = screen;
    $('padHint').hidden = screen !== 'menu';
    if ((screen === 'ride' || screen === 'exit') && ac?.state === 'suspended' && !muted) toast('Für Ton einmal klicken oder tippen');
  }
  if (screen === 'photo') {
    if (pressed(1) || pressed(3) || pressed(9)) return closePhoto();
    photo.yaw += a.orbitX * dt * 2.4;
    photo.pitch = clamp(photo.pitch + a.orbitY * dt * 1.7, -1.45, 1.45);
    if (Math.abs(a.zoom) > .05) zoom.value = clamp(+zoom.value + a.zoom * dt * 44, 18, 92);
    if (photo.film) {
      if (pressed(0)) $('play').click();
      if (pressed(5)) $('rate').click();
      if (nav & 12) { seek.value = +seek.value + (nav & 4 ? -1 : 1); seek.oninput(); }
    }
    if (pressed(2) || (!photo.film && pressed(0))) $('capture').click();
    return;
  }
  if (screen === 'guide' || screen === 'feats') {
    if (pressed(0) || pressed(1) || pressed(9)) $(screen === 'guide' ? 'closeBrief' : 'featsClose').click();
    else if (nav & 3) $(screen === 'guide' ? 'guide' : 'featsList').scrollTop += nav & 1 ? -125 : 125;
    return;
  }
  if (screen === 'menu') {
    if (pressed(8)) return $('brief').click();
    if (pressed(3)) return $('kit').click();
    if (pressed(2)) return $('air').click();
    if (changed || entered) menuPad.navigate([
      [$('featsBtn'), $('brief'), $('kit'), $('audio')], [$('go')],
      [$('goRings'), $('goRace')], [$('air'), $('light')], [...$('maps').children]
    ], $('go'), nav, pressed(0));
    return;
  }
  if (screen === 'pause' || screen === 'end') {
    if (screen === 'pause' && (pressed(9) || pressed(1))) return resumeGame();
    if (screen === 'end' && pressed(1)) return $('toMenu').click();
    if (pressed(3) && !$('film').hidden) return $('film').click();
    if (changed || entered) {
      if (screen === 'pause') menuPad.navigate([[$('resume')], [$('restart')], [$('back')], [$('film')]], $('resume'), nav, pressed(0));
      else menuPad.navigate([[$('again'), $('toMenu')], [$('film')]], $('again'), nav, pressed(0));
    }
    return;
  }
  if (pressed(9) || pressed(1)) return pauseGame();
  if (pressed(3)) return $('photoBtn').click();
  if (pressed(2)) $('view').click();
  if (pressed(0)) {
    if (state === 'fly') deploy();
    else if (state === 'ride') jump();
  } else if (pressed(5) && state === 'ride' && !hover()) skipBtn.click();
}

// ---------------- main loop ----------------
let last = performance.now();
let sprayT = 0;
const _proj = new THREE.Vector3(), _ctr = new THREE.Vector2();
function frame(now) {
  const dt = clamp((now - last) / 1000, 0, 0.1);
  last = now; if (!photo.active) time += dt;
  updateController(now, dt);
  toastCool -= dt;
  if (!params.has('debug')) adaptQuality(dt);

  if (photo.active) {
    updatePhoto(dt);
    requestAnimationFrame(frame);
    return;
  }
  if (!window.__pause && !paused) {
    // Fixed simulation ticks keep trajectories, collision tests, race times and
    // recordings independent of the display refresh rate. Bound catch-up.
    physicsDebt += dt;
    while (physicsDebt + 1e-10 >= TICK) { physicsDebt -= TICK; step(TICK); }
  }
  if (replay.active) replayUpdate(DEBUG && window.__replayHold ? 0 : dt);
  else if (state === 'menu' && !camOverride) {
    panorama(MAP_ID, camera, flier, groundH, reduced.matches ? 0 : time);
  } else if (!paused) {
    sampleAircraft();
    const pose = flightSample();
    updateFlierVisual(dt, pose);
    updateCamera(dt, pose);
  }
  if (state !== 'menu' && !paused && !P.ended) updateHud(dt);
  if (MODE === 'rings' && RINGS) RINGS.update(dt, time, camera);
  if (MODE === 'race' && RIVALS) RIVALS.update(replay.active ? replay.t : state === 'menu' || state === 'ride' || state === 'exit' ? 0 : RS.t, time, camera, state === 'exit' ? Math.sin(Math.min(stateT / 0.35, 1) * Math.PI) : 0);
  updateParticles(dt);
  guts.show(replay.active ? replay.gutsT ?? -1 : state === 'crashed' ? stateT : -1);
  spray.update(replay.active ? dt * replay.rate : window.__pause ? 0 : dt, window.innerHeight * SCENE_DPR);

  const flyIntensity = state === 'fly' ? clamp((P.V - 35) / 35, 0, 1) * 0.7 + clamp((40 - (P.pos.y - groundOrWater(P.pos.x, P.pos.z))) / 40, 0, 1) * 0.5 : 0;
  W.update(dt, time, camera, replay.active ? replay.pos : state === 'menu' ? rig.position : P.pos);
  if (P.dynamic && state !== 'menu') for (const f of W.beams) {
    const p = f.sock.position;
    airAt(sockWind, MAP_ID, sky, p.x, p.y + 3, p.z, replay.active ? replay.t : P.flightT, groundOrWater);
    f.sock.rotation.y = Math.atan2(-sockWind.z, sockWind.x);
    f.fabric.rotation.z -= 1.38 * (1 - smooth(0, 5, Math.hypot(sockWind.x, sockWind.z)));
  }
  if (state === 'menu') {
    for (const f of W.beams) f.beam.material.uniforms.uA.value = 0;
    if (W.dam) W.dam.touch.beam.material.uniforms.uA.value = 0;
    if (W.crack) W.crack.beam.material.uniforms.uA.value = 0;
  }
  wake(dt, camera, state === 'fly' && !paused ? smooth(39, 70, P.V) : 0);
  lineMesh.visible = !reduced.matches && state === 'fly' && !paused && P.V > 65;
  if (lineMesh.visible) updateLines(dt, P.V, smooth(65, 113, P.V) * 0.22);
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
    if (pressure) pressure(v, replay.active ? replay.cur.b : P.bank, state === 'fly' && !paused ? 1 - smooth(3, 40, P.pos.y - groundOrWater(P.pos.x, P.pos.z)) : 0);
    windFilter.frequency.setTargetAtTime(160 + Math.min(v, 100) * 8.5, t, 0.16);
    windGain.gain.setTargetAtTime(state === 'menu' || (paused && !replay.active) ? 0 : Math.min(0.41, v * 0.0034 + flyIntensity * 0.105), t, 0.16);
    if (rotorGain) { const d = camera.position.distanceTo(HELI.group.position); rotorGain.gain.setTargetAtTime(state === 'menu' || (paused && !replay.active) ? 0 : 0.34 / (1 + d * d / 3600), t, 0.15); }
    if (burnGain) burnGain.gain.setTargetAtTime(HELI.burn ? 1.3 : 0, t, HELI.burn ? 0.05 : 0.25);
    if (trainGain) { const k = paused ? 0 : W.rail.loudness(camera.position); trainGain.gain.setTargetAtTime(Math.min(0.8, k * 1.6), t, 0.2); trainFilter.frequency.setTargetAtTime(200 + 500 * Math.min(1, k * 3), t, 0.2); }
  }

  sun.position.copy(rig.position).add(SUN_OFF);
  sun.target.position.copy(rig.position);
  groundShadow();

  camera.userData.sky.position.copy(camera.position);
  camera.userData.sky.material.uniforms.uTime.value = time;
  _proj.copy(replay.active ? replay.pos : rig.position).project(camera);
  const blur = !reduced.matches && state === 'fly' && !camOverride ? clamp((P.V * 3.6 - 120) / 160, 0, 1) * (0.55 + 0.45 * clamp((30 - (P.pos.y - groundOrWater(P.pos.x, P.pos.z))) / 25, 0, 1)) : 0;
  post.render(scene, camera, { blur: replay.active ? replay.blur : blur, time, center: _ctr.set(_proj.x * 0.5 + 0.5, _proj.y * 0.5 + 0.5), exposure: 1.0 });
  if (!$('menu').classList.contains('ready')) $('menu').classList.add('ready');
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

if (params.has('debug')) window.__game = { stepN: (n, dt) => { for (let i = 0; i < n; i++) { step(dt); if (window.__pause && !replay.active) { stepping = dt; updateFlierVisual(dt); stepping = 0; spray.update(dt, window.innerHeight * SCENE_DPR); } } }, spray, get clips() { return replay.clips; }, get replayT() { return replay.t; }, get replayRate() { return replay.rate; }, gotoClip: i => { replay.i = i; beginClip(); }, seekReplay: t => { replay.t = t; replayUpdate(0); }, get pgPass() { return [...PG_PASS.values()]; }, P, SW, W, START, get mode() { return MODE; }, startMode, get rings() { return RINGS; }, get rivals() { return RIVALS; }, get race() { return RS; }, get course() { return COURSE; }, renderer, setQuality, nextClip: () => { replay.i = (replay.i + 1) % replay.clips.length; beginClip(); for (let k = 0; k < 20; k++) replayUpdate(0.05); }, get clipCount() { return replay.clips.length; }, get state() { return state; }, groundH, TX, TZ, setCam: (p, l) => { camOverride = p ? [p, l] : null; } };
// A controller press alone may not unlock Web Audio on a fresh page.
function unlockAudio() {
  if (ac?.state === 'suspended' && !photo.active && !document.hidden) ac.resume();
}
window.addEventListener('pointerdown', unlockAudio);
window.addEventListener('keydown', unlockAudio);
document.addEventListener('visibilitychange', () => { if (ac) document.hidden || photo.active ? ac.suspend() : ac.resume(); });

