import * as THREE from './vendor/three.module.min.js';
import { clamp, lerp } from './util.js';
import { createFlier } from './flier.js';

// Race mode: three bots jump with the player and race down the ravine to the finish ring.
// Each bot flies the course with the game's own aerodynamics (pre-simulated, so it never crashes),
// with its own speed, lane and height, and trails coloured smoke.

const BOTS = [
  { name: 'Rot', tint: '#ff4a3d', accent: '#ffd23a', c0: '#ff3b2f', c1: '#ffb02f', VT: 52.5, VD: 66, extra: 0, lane: -2.5, x0: -4.5 },
  { name: 'Blau', tint: '#3a8cff', accent: '#26e0ff', c0: '#2f7bff', c1: '#26e0ff', VT: 50.5, VD: 62, extra: 3, lane: 2.5, x0: 4.5 },
  { name: 'Grün', tint: '#3bd65a', accent: '#d6ff3b', c0: '#2fd85a', c1: '#d6ff3b', VT: 48.5, VD: 61, extra: 6, lane: 0, x0: 9 },
];
const TRAIL_N = 60, TRAIL_AGE = 3.0;

// does the path (ax,az)->(bx,bz) cross the segment (cx,cz)->(dx,dz)? position along the second one or -1
function segCross(ax, az, bx, bz, cx, cz, dx, dz) {
  const rx = bx - ax, rz = bz - az, sx = dx - cx, sz = dz - cz;
  const den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-9) return -1;
  const t = ((cx - ax) * sz - (cz - az) * sx) / den, u = ((cx - ax) * rz - (cz - az) * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? u : -1;
}
// would this flight hit anything (with a little margin)? first collision or null
function collides(W, S) {
  for (let i = 15; i < S.length; i++) {
    const p = S[i], q = S[i - 1];
    if (p.y < W.groundOrWater(p.x, p.z) + 1) return { z: p.z, kind: 'Boden' };
    let hit = null;
    W.forNearObs(p.x, p.z, o => { if (Math.hypot(o.x - p.x, o.z - p.z) < o.r + 2 && p.y < o.top + 1.5) hit = o.kind; });
    if (hit) return { z: p.z, kind: hit };
    for (const b of W.boxes) {
      if (Math.abs(b.x - p.x) > b.hx + b.hz + 4 || Math.abs(b.z - p.z) > b.hx + b.hz + 4) continue;
      const dx = p.x - b.x, dz = p.z - b.z, lx = dx * b.c - dz * b.s, lz = dx * b.s + dz * b.c;
      if (Math.abs(lx) < b.hx + 1.5 && Math.abs(lz) < b.hz + 1.5 && Math.abs(p.y - b.y) < b.hy + 1.5) return { z: p.z, kind: b.kind };
    }
    for (const w of W.wires) {
      const u = segCross(q.x, q.z, p.x, p.z, w.ax, w.az, w.bx, w.bz);
      if (u >= 0 && Math.abs(p.y - (lerp(w.ay, w.by, u) - w.sag * 4 * u * (1 - u))) < 3) return { z: p.z, kind: 'Stromleitung' };
    }
  }
  return null;
}

// soft, puffy smoke strip: transparent at the edges, clumpy along its length (tiles along the trail)
function smokeTexture() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const g = c.getContext('2d');
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 70; i++) {
    const x = rnd() * 256, y = 32 + (rnd() - 0.5) * 22, r = 10 + rnd() * 16;
    for (const dx of [-256, 0, 256]) {
      const gr = g.createRadialGradient(x + dx, y, 0, x + dx, y, r);
      gr.addColorStop(0, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(x + dx, y, r, 0, Math.PI * 2); g.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

export function buildRace(W, PC, scene) {
  W.raceLog = [];
  const smokeTex = smokeTexture();
  const bots = BOTS.map(def => {
    // pre-fly the course; if that line would touch anything, fly it higher and closer to the middle
    let tr = null;
    for (let k = 0; k < 6; k++) {
      tr = PC.flyLine({ rec: true, VT: def.VT, VD: def.VD, extra: def.extra + [0, -3, 5, -6, 9, 2][k], lane: def.lane * Math.max(0, 1 - k * 0.4), x0: def.x0, y0: W.groundH(def.x0, 0.4) });
      const hit = collides(W, tr.samples);
      W.raceLog.push(`${def.name}#${k}: ${hit ? hit.kind + '@z' + Math.round(hit.z) : 'frei'} ${tr.finishT.toFixed(1)}s`);
      if (!hit) break;
    }
    const f = createFlier(scene, { tint: def.tint, accent: def.accent });
    f.rig.visible = false;
    // name tag
    const c = document.createElement('canvas'); c.width = 128; c.height = 48;
    const g = c.getContext('2d');
    g.fillStyle = def.tint; g.beginPath(); g.roundRect(4, 6, 120, 36, 18); g.fill();
    g.fillStyle = '#fff'; g.font = '900 24px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(def.name.toUpperCase(), 64, 25);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, depthWrite: false, sizeAttenuation: false, transparent: true }));
    tag.scale.set(0.085, 0.032, 1); tag.renderOrder = 5; tag.visible = false;
    scene.add(tag);
    // smoke trail
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL_N * 2 * 3), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(TRAIL_N * 2 * 4), 4));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(TRAIL_N * 2 * 2), 2));
    const idx = [];
    for (let i = 0; i < TRAIL_N - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
    geo.setIndex(idx);
    const trail = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: smokeTex, vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: true }));
    trail.frustumCulled = false; trail.visible = false; trail.renderOrder = 3;
    scene.add(trail);
    return { ...def, tr, S: tr.samples, finishT: tr.finishT, f, tag, trail, c0c: new THREE.Color(def.c0), c1c: new THREE.Color(def.c1), cur: {} };
  });

  const sampleAt = (S, t, out) => {
    if (t <= 0) return Object.assign(out, S[0]);
    const i = Math.min(S.length - 2, Math.floor(t * 30)), a = S[i], b = S[i + 1], f = clamp(t * 30 - i, 0, 1);
    for (const k of ['x', 'y', 'z', 'g', 'b', 's']) out[k] = lerp(a[k], b[k], f);
    out.h = a.h + Math.atan2(Math.sin(b.h - a.h), Math.cos(b.h - a.h)) * f;
    out.t = t;
    return out;
  };
  const _p = {}, _q = {}, _col = new THREE.Color();
  const _v = new THREE.Vector3();

  function standing(b) {
    const f = b.f;
    f.rig.visible = true;
    f.rig.position.set(b.x0, W.groundH(b.x0, -1.2), -1.2);
    f.rig.rotation.set(0, 0, 0);
    f.pivot.rotation.set(-Math.PI / 2, 0, 0);
    f.pivot.position.set(0, 2.6, 0);
    f.model.rotation.set(0, 0, 0);
    f.pose(0, 0, 0, 0, true, 0);
    b.trail.visible = false;
    b.tag.visible = true;
    b.tag.position.set(b.x0, f.rig.position.y + 4.6, -1.2);
  }

  function updateTrail(b, t, camera) {
    const S = b.S, pos = b.trail.geometry.attributes.position.array, col = b.trail.geometry.attributes.color.array, uv = b.trail.geometry.attributes.uv.array;
    const t0 = Math.max(0, t - TRAIL_AGE);
    for (let i = 0; i < TRAIL_N; i++) {
      const u = i / (TRAIL_N - 1), tt = lerp(t, t0, u), age = t - tt;
      sampleAt(S, tt, _p); sampleAt(S, Math.max(0, tt - 0.05), _q);
      const hx = Math.sin(_p.h), hz = Math.cos(_p.h);
      const px = _p.x - hx * 1.8, py = _p.y - 0.3 + age * 0.6, pz = _p.z - hz * 1.8;
      const tx = _p.x - _q.x, ty = _p.y - _q.y, tz = _p.z - _q.z;
      const vx = camera.position.x - px, vy = camera.position.y - py, vz = camera.position.z - pz;
      let sx = ty * vz - tz * vy, sy = tz * vx - tx * vz, sz = tx * vy - ty * vx;
      const sl = Math.hypot(sx, sy, sz) || 1, w = 0.45 + age * 1.1;
      sx = sx / sl * w; sy = sy / sl * w; sz = sz / sl * w;
      const k = i * 6;
      pos[k] = px - sx; pos[k + 1] = py - sy; pos[k + 2] = pz - sz;
      pos[k + 3] = px + sx; pos[k + 4] = py + sy; pos[k + 5] = pz + sz;
      // puffs stay where they were puffed out (texture coordinate from the emission time)
      uv[i * 4] = uv[i * 4 + 2] = tt * 0.9 + b.x0; uv[i * 4 + 1] = 0; uv[i * 4 + 3] = 1;
      _col.copy(b.c0c).lerp(b.c1c, Math.min(1, u * 1.6));
      const al = Math.min(1, u * 14) * Math.pow(1 - u, 1.6) * (tt <= 0 ? 0 : 1);
      for (const o of [i * 8, i * 8 + 4]) { col[o] = _col.r; col[o + 1] = _col.g; col[o + 2] = _col.b; col[o + 3] = al; }
    }
    b.trail.geometry.attributes.position.needsUpdate = true;
    b.trail.geometry.attributes.color.needsUpdate = true;
    b.trail.geometry.attributes.uv.needsUpdate = true;
    b.trail.visible = true;
  }

  const api = {
    bots, visible: false,
    setVisible(v) {
      this.visible = v;
      for (const b of bots) { b.f.rig.visible = v; b.tag.visible = v; if (!v) b.trail.visible = false; }
      if (v) this.update(-1);
    },
    // t: seconds since the jump (the player's flight time); < 0: standing on the summit
    update(t, camera, time = 0) {
      if (!this.visible) return;
      for (const b of bots) {
        if (t < 0) { standing(b); continue; }
        const S = b.S, endT = (S.length - 1) / 30;
        const f = b.f;
        if (t > endT) { f.rig.visible = false; b.tag.visible = false; b.trail.visible = false; continue; }
        f.rig.visible = true;
        const a = sampleAt(S, t, b.cur);
        f.rig.position.set(a.x, a.y, a.z);
        f.rig.rotation.set(0, a.h, 0);
        f.pivot.rotation.order = 'YXZ';
        f.pivot.position.y = lerp(2.6, 0, clamp(t / 0.4, 0, 1));
        f.pivot.rotation.x = -(a.g + 0.08);
        f.pivot.rotation.z = a.b;
        f.model.rotation.z = Math.sin(time * 2.1 + b.x0) * 0.03;
        f.pose(0.1, 0.22, a.b / 1.05, 0.012, false, time);
        if (camera) {
          updateTrail(b, t, camera);
          // name tag above the pilot; hidden when close (the pilot itself is big enough)
          const d = camera.position.distanceTo(_v.set(a.x, a.y, a.z));
          b.tag.visible = d > 18;
          b.tag.position.set(a.x, a.y + 2.2 + d * 0.012, a.z);
        }
      }
    },
    // distance along the course of each bot at time t
    progress(t) { return bots.map(b => (t <= 0 ? 0 : sampleAt(b.S, Math.min(t, (b.S.length - 1) / 30), _p).s)); },
  };
  return api;
}
