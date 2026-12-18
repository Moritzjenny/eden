import * as THREE from './vendor/three.module.min.js';
import { createFlier, STAND_Y, SHOULDER_Y } from './flier.js';
import { createCanopy } from './canopy.js';
import { clamp, lerp, smooth } from './util.js';

// The parcours (rings) and the race (three rivals) of a map. Both come baked from data/<map>/course.json
// (tools/bake_course.js): the rings stand along a line that a planning pilot flew close to the terrain, and each rival is
// a flight recorded with the game's own aerodynamics, from letting go to the touchdown in the landing circle.

export const TARGET_R = 10;          // the circle on the landing field: inside it a race landing costs no time

export async function loadCourse(url) {
  const r = await fetch(url + new URL(import.meta.url).search);          // (the version the module itself was loaded with)
  if (!r.ok) throw new Error('course ' + r.status);
  const c = await r.json();
  for (const b of c.bots) b.S = unpack(b.track);
  return c;
}
// a recorded flight: ten samples a second, whole numbers, each the difference to the one before
export function unpack(tr) {
  const S = { n: tr.n, dt: tr.dt, open: tr.open };
  for (const k in tr.F) { const a = new Float32Array(tr.n), d = tr[k], f = tr.F[k]; let v = 0; for (let i = 0; i < tr.n; i++) { v += d[i]; a[i] = v / f; } S[k] = a; }
  return S;
}
const KEYS = ['x', 'y', 'z', 'h', 'g', 'b', 'pin', 'V', 'c', 'br', 'ro', 'sx', 'sz', 'bx', 'bz'];
// ... and the same of a flight the game recorded itself (rec: its samples frame by frame, with their time t): the player's ghost
export function packTrack(rec) {
  const F = { x: 10, y: 10, z: 10, h: 1000, g: 1000, b: 1000, pin: 100, V: 10, c: 100, br: 100, ro: 100, sx: 1000, sz: 1000, bx: 1000, bz: 1000 };
  const o = { n: 0, dt: 0.1, open: -1, F }, prev = {};
  for (const k of KEYS) o[k] = [];
  let hc = 0, hp = 0, j = 0;
  for (let t = 0; t <= rec[rec.length - 1].t + 0.099; t += 0.1) {
    while (j < rec.length - 1 && rec[j].t < t) j++;
    const a = rec[j];
    if (o.n) hc += Math.atan2(Math.sin(a.h - hp), Math.cos(a.h - hp)); else hc = a.h;      // the heading without its jumps at +-180 degrees
    hp = a.h;
    if (o.open < 0 && a.c > 0) o.open = o.n;
    for (const k of KEYS) { const v = Math.round((k === 'h' ? hc : a[k] || 0) * F[k]); o[k].push(v - (prev[k] || 0)); prev[k] = v; }
    o.n++;
  }
  return o;
}
function sample(S, t, out) {
  const f = clamp(t / S.dt, 0, S.n - 1), i = Math.min(S.n - 2, Math.floor(f)), u = f - i;
  for (const k of KEYS) out[k] = S[k][i] + (S[k][i + 1] - S[k][i]) * u;
  out.canopy = S.open >= 0 && f >= S.open;
  if (!out.canopy) out.c = 0;
  return out;
}

// ---------------- rings ----------------
// list: [[x, y, z, radius, yaw], ...] in the order they are flown
export function createRings(scene, list) {
  const group = new THREE.Group();
  const torus = new THREE.TorusGeometry(1, 0.045, 12, 96), disc = new THREE.CircleGeometry(1, 40);
  // Radial marker lights, a bright inner lip and darker joins on the
  // outside of each gate. Colours are multiplied by the live course state.
  const channel = [], uv = torus.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    const segment = Math.round(uv.getX(i) * 96);
    const lip = 0.74 - 0.26 * Math.cos(uv.getY(i) * Math.PI * 2);
    const energy = segment % 24 === 0 ? 2.4 : segment % 8 === 0 ? 0.16 : lip;
    channel.push(energy,energy,energy);
  }
  torus.setAttribute('color', new THREE.Float32BufferAttribute(channel,3));
  // far away a ring is a few pixels: a halo that never gets smaller than a fingertip shows where the next one is
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const g2 = cv.getContext('2d');
  g2.strokeStyle = '#fff'; g2.lineWidth = 9; g2.beginPath(); g2.arc(64, 64, 52, 0, Math.PI * 2); g2.stroke();
  g2.globalAlpha = 0.5; g2.lineWidth = 3; g2.beginPath(); g2.arc(64, 64, 36, 0, Math.PI * 2); g2.stroke();
  const haloTex = new THREE.CanvasTexture(cv);
  const halo = [0, 1].map(() => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTex, transparent: true, depthWrite: false, depthTest: false, fog: false })); s.visible = false; s.renderOrder = 20; group.add(s); return s; });
  const rings = list.map(([x, y, z, r, yaw], i) => {
    const g = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 1, 1), vertexColors: true, transparent: true, opacity: 1, depthWrite: false, fog: false });
    const ring = new THREE.Mesh(torus, mat); ring.scale.setScalar(r);
    const fill = new THREE.Mesh(disc, new THREE.MeshBasicMaterial({ color: '#ffb03a', transparent: true, opacity: 0.07, side: THREE.DoubleSide, depthWrite: false, fog: false })); fill.scale.setScalar(r);
    g.add(ring, fill); g.position.set(x, y, z); g.rotation.y = yaw; group.add(g);
    return { i, x, y, z, r, yaw, nx: Math.sin(yaw), nz: Math.cos(yaw), mesh: g, ring, mat, fill, state: 'open', fade: 0, last: i === list.length - 1 };
  });
  group.visible = false; scene.add(group);
  const C_NEXT = new THREE.Color(3.4, 1.7, 0.25), C_LATER = new THREE.Color(0.5, 0.8, 1.4), C_HIT = new THREE.Color(0.4, 2.8, 0.6), C_MISS = new THREE.Color(2.6, 0.3, 0.25);
  const api = {
    rings, group, n: rings.length, next: 0, hits: 0, missed: 0, streak: 0, points: 0, centre: 0,
    show(on) { group.visible = on; },
    reset() { api.next = api.hits = api.missed = api.streak = api.points = api.centre = 0; for (const r of rings) { r.state = 'open'; r.fade = 0; r.mesh.visible = true; r.mesh.scale.setScalar(1); } },
    get done() { return api.next >= rings.length; },
    // the flight from (px, py, pz) to (cx, cy, cz) against the next rings: [{ type: 'hit' | 'miss', ring, pts, centre, mult }]
    check(px, py, pz, cx, cy, cz) {
      const ev = [];
      for (let i = api.next; i < Math.min(rings.length, api.next + 3); i++) {
        const r = rings[i];
        const s0 = (px - r.x) * r.nx + (pz - r.z) * r.nz, s1 = (cx - r.x) * r.nx + (cz - r.z) * r.nz;
        if (!(s0 < 0 && s1 >= 0)) continue;
        const t = s0 / (s0 - s1), d = Math.hypot(lerp(px, cx, t) - r.x, lerp(py, cy, t) - r.y, lerp(pz, cz, t) - r.z);
        if (d >= r.r) continue;
        for (let k = api.next; k < i; k++) { rings[k].state = 'miss'; api.missed++; api.streak = 0; ev.push({ type: 'miss', ring: rings[k] }); }
        r.state = 'hit'; api.hits++; api.streak++;
        const centre = d < r.r * 0.4, mult = Math.min(4, 1 + Math.floor((api.streak - 1) / 3)), pts = (200 + (centre ? 150 : 0)) * mult;
        if (centre) api.centre++;
        api.points += pts; api.next = i + 1;
        ev.push({ type: 'hit', ring: r, pts, centre, mult });
        break;
      }
      // past the next ring without going through it
      const r = rings[api.next];
      if (r && (cx - r.x) * r.nx + (cz - r.z) * r.nz > 30 && Math.hypot(cx - r.x, cz - r.z) < 400) { r.state = 'miss'; api.missed++; api.streak = 0; api.next++; ev.push({ type: 'miss', ring: r }); }
      return ev;
    },
    update(dt, time, cam) {
      for (const r of rings) {
        const k = r.i - api.next;
        if (r.state !== 'open') {
          r.fade += dt;
          r.mat.color.copy(r.state === 'hit' ? C_HIT : C_MISS); r.mat.opacity = Math.max(0, 1 - r.fade / 0.7); r.fill.material.opacity = 0;
          r.mesh.scale.setScalar(r.state === 'hit' ? 1 + r.fade * 0.9 : 1);
          r.mesh.visible = r.fade < 0.7;
        } else if (k === 0) {
          r.mat.color.copy(C_NEXT).multiplyScalar(1 + 0.25 * Math.sin(time * 7)); r.mat.opacity = 1; r.fill.material.opacity = 0.09; r.mesh.visible = true;
        } else {
          r.mat.color.copy(C_LATER); r.mat.opacity = k < 4 ? 0.85 - k * 0.15 : 0.25; r.fill.material.opacity = 0.03; r.mesh.visible = k < 7;
        }
      }
      halo.forEach((s, j) => {
        const r = rings[api.next + j];
        if (!r || !cam) { s.visible = false; return; }
        const d = cam.position.distanceTo(r.mesh.position), size = d * (j ? 0.035 : 0.055);
        s.visible = size > r.r * 2.3;
        if (!s.visible) return;
        s.position.copy(r.mesh.position); s.scale.setScalar(size);
        s.material.color.copy(j ? C_LATER : C_NEXT); s.material.opacity = (j ? 0.5 : 0.9) * smooth(r.r * 2.3, r.r * 3.4, size);
      });
    },
  };
  return api;
}

// ---------------- rivals ----------------
const AX = new THREE.Vector3(1, 0, 0), AZ = new THREE.Vector3(0, 0, 1), SHZ = 0.222 * 1.65;
const _qx = new THREE.Quaternion(), _qz = new THREE.Quaternion(), _v = new THREE.Vector3(), _hands = [new THREE.Vector3(), new THREE.Vector3()];
const TRAIL = 44;
function nameTag(text, color) {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 96;
  const g = cv.getContext('2d');
  g.font = '800 44px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 9; g.strokeStyle = 'rgba(0,0,0,0.75)'; g.strokeText(text, 128, 40); g.fillStyle = color; g.fillText(text, 128, 40);
  g.beginPath(); g.moveTo(112, 72); g.lineTo(144, 72); g.lineTo(128, 92); g.closePath(); g.fill(); g.lineWidth = 3; g.stroke();
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false, depthTest: false, fog: false }));
  s.renderOrder = 21; return s;
}
// bots: the rivals of course.json (name, tint, accent, canopy, T, stand, S); heli: the machine they hang on before the start
// The last of them is the player's ghost: his best race so far, pale and half transparent. It flies along once setGhost has
// given it a flight ({ T, Td, S }); it has no place at the exit (it is the player himself) and appears as it lets go.
const GHOST = { name: 'Geist', tint: '#e6edf6', accent: '#aab8c8', canopy: ['#f4f7fb', '#cfd9e6', '#f4f7fb', '#cfd9e6', '#f4f7fb', '#cfd9e6', '#f4f7fb'], ghost: true, T: 1e9, S: null, stand: [0, 0, 0, 0] };
export function createRivals(scene, bots, { heli = null, groundH }) {
  let shown = false;
  const list = [...bots, Object.assign({}, GHOST)].map(b => {
    const flier = createFlier(scene, { tint: b.tint, accent: b.accent });
    const canopy = createCanopy(b.canopy); canopy.visible = false; flier.rig.add(canopy);
    if (b.ghost) flier.rig.traverse(o => { if (o.material && !o.material.transparent) { o.material.transparent = true; o.material.opacity = 0.5; } });
    const tag = nameTag(b.name, b.tint); scene.add(tag);
    const pos = new Float32Array(TRAIL * 3), col = new Float32Array(TRAIL * 3), geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const trail = new THREE.Line(geo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    trail.frustumCulled = false; scene.add(trail);
    const c = new THREE.Color(b.tint);
    for (let i = 0; i < TRAIL; i++) { const k = (1 - i / (TRAIL - 1)) ** 1.5 * 1.6; col[i * 3] = c.r * k; col[i * 3 + 1] = c.g * k; col[i * 3 + 2] = c.b * k; }
    return { b, flier, canopy, tag, trail, pos, a: {}, q: {}, sweep: 0 };
  });
  const show = on => { shown = on; for (const o of list) o.flier.rig.visible = o.tag.visible = o.trail.visible = on && !o.b.ghost; };
  show(false);
  const ghost = list[list.length - 1].b;
  const api = {
    list, n: bots.length, show,
    // where rival k is at race time t: { x, y, z, canopy, landed }
    at(k, t, out = {}) { const o = list[k]; sample(o.b.S, Math.max(0, t), out); out.landed = t >= (o.b.Td ?? o.b.T); return out; },
    // the ghost's flight: { T: its time with the penalty, Td: its touchdown, S: the track } or null
    setGhost(g) { Object.assign(ghost, g ? { T: g.T, Td: g.Td, S: g.S, stand: [g.S.x[0], g.S.y[0], g.S.z[0], g.S.h[0]] } : { T: 1e9, S: null }); },
    get ghost() { return ghost.S ? ghost : null; },
    // t: seconds since the pilots let go (< 0: they wait at the exit); crouch: 0..1 the knees bend for the push-off
    update(t, time, cam, crouch = 0) {
      for (const o of list) {
        const { flier, canopy, b } = o, { rig, pivot, model } = flier;
        if (b.ghost) { const on = shown && !!b.S && t > 0.5; rig.visible = o.tag.visible = on; if (!on) { o.trail.visible = false; continue; } }
        const a = sample(b.S, Math.max(0, t), o.a);
        const landed = t >= (b.Td ?? b.T);
        if (t <= 0) {
          // waiting: beside the board, or on the skid of the hovering machine, looking out
          rig.position.set(b.stand[0], b.stand[1], b.stand[2]); rig.rotation.set(0, b.stand[3], 0);
          pivot.rotation.order = 'YXZ'; pivot.rotation.set(-Math.PI / 2, 0, 0); pivot.position.set(0, STAND_Y - crouch * 0.35, 0); model.rotation.set(0, 0, 0);
          flier.pose(0, 0, 0, 0, true, time, crouch); canopy.visible = false;
        } else if (!a.canopy) {
          // the first moments he leaves the place he stood on
          const k = smooth(0, 0.5, t);
          rig.position.set(lerp(b.stand[0], a.x, k), lerp(b.stand[1], a.y, k), lerp(b.stand[2], a.z, k)); rig.rotation.set(0, a.h, 0);
          pivot.rotation.order = 'YXZ'; pivot.rotation.set(lerp(-Math.PI / 2, -(a.g + 0.1), smooth(0, 0.6, t)), 0, a.b); pivot.position.set(0, STAND_Y * (1 - smooth(0, 0.6, t)), 0);
          const turn = a.b / 1.05, sw = 0.08 + (a.pin > 0 ? a.pin * 0.32 : a.pin * 0.5);
          o.sweep = lerp(o.sweep, sw, 0.2);
          flier.fly({ sweep: o.sweep, legSpread: 0.2 + Math.max(0, a.pin) * 0.08 - Math.max(0, -a.pin) * 0.06, turn, steer: turn, pin: a.pin, flutter: 0.01 * clamp(a.V / 60, 0, 1.5), flail: 0, speed: clamp(a.V / 60, 0, 1.5), t: time + b.T % 100, dip: 0, dipLeg: 0 });
          model.rotation.set(0, -turn * 0.12, Math.sin(time * 2.3 + b.T % 100) * 0.025);
          canopy.visible = false;
        } else {
          rig.position.set(a.x, landed ? groundH(a.x, a.z) : a.y, a.z); rig.rotation.set(0, a.h, 0);
          const settle = landed ? Math.min(1, (t - (b.Td ?? b.T)) * 0.7) : 0, e = settle * settle * (3 - 2 * settle), hangY = STAND_Y * (1 - Math.exp(-a.c * 3));
          pivot.quaternion.setFromAxisAngle(AZ, a.bz * (1 - e)).multiply(_qx.setFromAxisAngle(AX, lerp(a.bx, -Math.PI / 2, e))).multiply(_qz.setFromAxisAngle(AZ, a.b * (1 - e)));
          const k = smooth(0, 0.5, a.c);
          _v.set(0, 0, SHZ).applyQuaternion(pivot.quaternion);
          pivot.position.set(-_v.x * k, hangY + (SHZ - _v.y) * k, -_v.z * k);
          model.rotation.set(0, 0, 0);
          const pullR = a.c > 2.4 ? clamp(a.br + Math.max(0, a.ro) * 0.75, 0, 1) : 0, pullL = a.c > 2.4 ? clamp(a.br + Math.max(0, -a.ro) * 0.75, 0, 1) : 0;
          if (landed) flier.pose(0, 0, 0, 0, true, time, 0); else flier.poseCanopy(pullR, pullL, time, a.ro, smooth(0.15, 0.9, a.c), a.c < 0.45 ? Math.sin(a.c / 0.45 * Math.PI) : 0);
          canopy.visible = true; canopy.position.set(0, hangY + SHOULDER_Y - STAND_Y, 0);
          flier.hand(0, _hands[0]); flier.hand(1, _hands[1]);
          canopy.userData.update({ t: a.c, time, brakeL: pullL, brakeR: pullR, swingX: a.sx, swingZ: a.sz, settle: e, drop: -1.9, hands: landed ? null : _hands, yaw: 0, stall: 0 });
        }
        // the name over his head, never smaller than readable (and gone when he is right in front of the camera); the trail of the last four seconds
        const d = cam ? cam.position.distanceTo(rig.position) : 100, s = Math.max(0.7, d * 0.045);
        o.tag.position.set(rig.position.x, rig.position.y + (a.canopy && t > 0 ? 7.5 : 1.4) + s * 0.6, rig.position.z); o.tag.scale.set(s * 2.4, s * 0.9, 1);
        o.tag.material.opacity = 0.95 * smooth(9, 24, d);
        const on = t > 0.6 && !a.canopy;
        o.trail.visible = on && o.flier.rig.visible;
        if (on) { for (let i = 0; i < TRAIL; i++) { const q = sample(b.S, Math.max(0, t - i * 0.09), o.q); o.pos[i * 3] = q.x; o.pos[i * 3 + 1] = q.y; o.pos[i * 3 + 2] = q.z; } o.trail.geometry.attributes.position.needsUpdate = true; }
      }
    },
  };
  return api;
}
