import * as THREE from './vendor/three.module.min.js';
import { clamp, lerp, smooth } from './util.js';
import { createFlier, createCanopy, STAND_Y, SHOULDER_Y } from './flier.js';
import { aeroStep } from './aero.js';
import { pitchFor } from './parcours.js';

// Race mode: three bots jump with the player, race down the ravine, open their canopies and land
// in the circle on the football pitch. Whoever touches down first (in the circle) wins.
// Each bot is pre-simulated with the game's own aerodynamics and canopy model, so it never crashes,
// with its own speed, lane, height and opening point, and trails coloured smoke.

export const TARGET_R = 10;          // the red circle on the pitch
const BOTS = [
  { name: 'Rot', tint: '#ff4a3d', accent: '#ffd23a', c0: '#ff3b2f', c1: '#ffb02f', VT: 52.5, VD: 66, extra: 0, lane: -2.5, x0: -4.5, margin: 15, land: [0, -3],
    canopy: ['#e8322a', '#ffffff', '#e8322a', '#e8322a', '#e8322a', '#ffffff', '#e8322a'] },
  { name: 'Blau', tint: '#3a8cff', accent: '#26e0ff', c0: '#2f7bff', c1: '#26e0ff', VT: 50.5, VD: 62, extra: 3, lane: 2.5, x0: 4.5, margin: 24, land: [5, 2],
    canopy: ['#2f7bff', '#26e0ff', '#2f7bff', '#ffffff', '#2f7bff', '#26e0ff', '#2f7bff'] },
  { name: 'Grün', tint: '#3bd65a', accent: '#d6ff3b', c0: '#2fd85a', c1: '#d6ff3b', VT: 48.5, VD: 61, extra: 6, lane: 0, x0: 9, margin: 50, land: [-5, 2],
    canopy: ['#2fbf50', '#d6ff3b', '#2fbf50', '#2fbf50', '#2fbf50', '#d6ff3b', '#2fbf50'] },
];
const TRAIL_N = 60, TRAIL_AGE = 3.0, DT = 1 / 30;
const wrapA = a => Math.atan2(Math.sin(a), Math.cos(a));

// how far a pilot still has to go: straight-line distance to the circle; under the canopy also the height
// that still has to come down (the canopy glides ~3:1)
export function remainingDist(W, x, y, z, canopy) {
  const d = Math.hypot(x - W.TX, z - W.TZ);
  return canopy ? Math.max(d, (y - W.groundH(W.TX, W.TZ)) * 2.9) : d;
}

// does the path (ax,az)->(bx,bz) cross the segment (cx,cz)->(dx,dz)? position along the second one or -1
function segCross(ax, az, bx, bz, cx, cz, dx, dz) {
  const rx = bx - ax, rz = bz - az, sx = dx - cx, sz = dz - cz;
  const den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-9) return -1;
  const t = ((cx - ax) * sz - (cz - az) * sx) / den, u = ((cx - ax) * rz - (cz - az) * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? u : -1;
}
// would this flight hit anything (with a little margin)? first collision or null. The touchdown itself is fine.
function collides(W, S, from = 15) {
  const groundTo = S.length - 40;
  for (let i = from; i < S.length; i++) {
    const p = S[i], q = S[i - 1];
    if (i < groundTo && p.y < W.groundOrWater(p.x, p.z) + 1) return { z: p.z, kind: 'Boden' };
    let hit = null;
    W.forNearObs(p.x, p.z, o => { if (Math.hypot(o.x - p.x, o.z - p.z) < o.r + 2 && p.y < o.top + 1.5) hit = o.kind; });
    if (hit) return { z: p.z, kind: hit };
    for (const b of W.boxesNear(p.x, p.z)) {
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

// canopy reach left over if the pilot flared and opened now (m; the canopy glides ~2.9:1)
export const reachLeft = (hT, d) => (hT - 12) * 2.85 - (d - 40);
// After the last bridge: leave the ravine and glide straight for the pitch at best glide, flare when the
// canopy can only just make it (plus this bot's margin), open, steer the canopy (S-turns while too high)
// and flare onto the aim point.
export function flyHome(W, S, iLeave, aimX, aimZ, margin, sTurn0 = 1) {
  const out = S.slice(0, iLeave + 1), a = S[iLeave];
  const gT = W.groundH(W.TX, W.TZ);
  let { x, y, z, h, b: bank, t, s } = a;
  const st = { V: a.V, gam: a.g, cl: a.cl, armed: true, stall: false };
  let flare = false;
  // wingsuit
  for (let it = 0; it < 30 * 40; it++) {
    const dx = aimX - x, dz = aimZ - z, d = Math.hypot(dx, dz);
    const agl = y - W.groundOrWater(x, z);
    const err = wrapA(Math.atan2(dx, dz) - h);
    bank += (clamp(-err * 2.2, -0.9, 0.9) - bank) * Math.min(1, DT * 3.2);
    if (reachLeft(y - gT, d) < margin || agl < 35) flare = true;
    // best glide: trade spare speed for distance, never closer than ~35 m to the ground ahead
    let gam = clamp(-0.38 + (st.V - 51) * 0.03, -0.6, -0.15);
    for (const a of [15, 40, 70]) { const fx = x + Math.sin(h) * a, fz = z + Math.cos(h) * a; gam = Math.max(gam, Math.atan2(W.groundOrWater(fx, fz) + 35 - y, a)); }
    const turn = aeroStep(st, flare ? 1 : pitchFor(st.V, gam), bank, DT);
    h = wrapA(h - turn * DT);
    const hv = st.V * Math.cos(st.gam);
    x += Math.sin(h) * hv * DT; z += Math.cos(h) * hv * DT; y += st.V * Math.sin(st.gam) * DT;
    t += DT; s += hv * DT;
    out.push({ t, x, y, z, h, g: st.gam, b: bank, s, m: 0, ct: 0, br: 0 });
    if ((flare && st.V < 40.5 && st.gam > -0.4) || agl < 22) break;
  }
  const openAgl = y - W.groundOrWater(x, z);
  // canopy (the player's canopy model)
  let vx = Math.sin(h) * Math.cos(st.gam) * st.V, vy = Math.sin(st.gam) * st.V, vz = Math.cos(h) * Math.cos(st.gam) * st.V;
  let ct = 0, br = 0, cb = 0, sTurn = sTurn0, sTurnT = 0, landed = false;
  for (let it = 0; it < 30 * 150; it++) {
    ct += DT;
    const dx = aimX - x, dz = aimZ - z, d = Math.hypot(dx, dz);
    const agl = y - W.groundOrWater(x, z), excess = (y - gT) - 3 - d / 2.85;
    let off = 0;
    if (excess > 3 && d > 45) { sTurnT += DT; if (sTurnT > 3.2) { sTurnT = 0; sTurn = -sTurn; } off = sTurn * Math.min(1.3, excess / 10); }
    const err = wrapA(Math.atan2(dx, dz) + off - h);
    const roll = ct < 2.2 ? 0 : clamp(-err * 1.6, -1, 1) * (agl < 8 ? 0.3 : 1);
    const brIn = agl < 4.5 ? 1 : d < 45 && excess > 0 ? clamp(excess / 8, 0, 0.6) : 0;
    br = lerp(br, brIn, DT * 5);
    h = wrapA(h - roll * 0.75 * DT);
    cb = lerp(cb, roll * 0.35, DT * 3);
    const open = smooth(0, 1.6, ct), fwd = 12.5 - 8 * br, sink = 4.2 - 2.4 * br + Math.abs(roll) * 1.6;
    const k = 1 - Math.exp(-DT * (ct < 2 ? 1.2 + open * 2 : 1.6));
    vx += (Math.sin(h) * fwd - vx) * k; vy += (-sink - vy) * k; vz += (Math.cos(h) * fwd - vz) * k;
    x += vx * DT; y += vy * DT; z += vz * DT;
    t += DT; s += Math.hypot(vx, vz) * DT;
    const gnd = W.groundOrWater(x, z);
    if (y <= gnd) { y = gnd; landed = true; }
    out.push({ t, x, y, z, h, g: Math.atan2(vy, Math.hypot(vx, vz)), b: cb, s, m: 1, ct, br });
    if (landed) break;
  }
  return { samples: out, landed, x, z, tdT: t, openAgl, miss: Math.hypot(x - W.TX, z - W.TZ), water: W.isWater(x, z) };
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
  // where the bots leave the ravine line and head for the pitch
  const leaveZ = PC.line.filter(p => p.ceil < Infinity).pop().z + 8;
  const bots = BOTS.map(def => {
    // pre-fly the ravine; if that line would touch anything, fly it higher and closer to the middle
    let tr = null, iLeave = 0;
    for (let k = 0; k < 6; k++) {
      tr = PC.flyLine({ rec: true, VT: def.VT, VD: def.VD, extra: def.extra + [0, -3, 5, -6, 9, 2][k], lane: def.lane * Math.max(0, 1 - k * 0.4), x0: def.x0, y0: W.groundH(def.x0, 0.4) });
      iLeave = tr.samples.findIndex(p => p.z >= leaveZ);
      if (iLeave < 0) iLeave = tr.samples.length - 1;
      const hit = collides(W, tr.samples.slice(0, iLeave + 1));
      W.raceLog.push(`${def.name}#${k}: ${hit ? hit.kind + '@z' + Math.round(hit.z) : 'frei'}`);
      if (!hit) break;
    }
    // ... then home: aim so that the touchdown lands in the circle (a few shots, correcting the aim point)
    let best = null;
    const px = W.TX + def.land[0], pz = W.TZ + def.land[1];      // each bot has its own spot in the circle
    search:
    for (const fd of [def.margin, def.margin + 12, def.margin + 30, def.margin + 60, def.margin + 100, def.margin + 150]) {
      for (const sg of [1, -1]) {            // first S-turn to the left or to the right: two different approaches
        let ax = px, az = pz;
        for (let k = 0; k < 6; k++) {
          const r = flyHome(W, tr.samples, iLeave, ax, az, fd, sg);
          r.hit = r.water ? { kind: 'Wasser', z: r.z } : collides(W, r.samples, iLeave);
          r.fd = fd;
          const off = Math.hypot(r.x - px, r.z - pz);
          const score = off + (r.hit ? 1000 : 0) + (r.landed ? 0 : 2000);
          if (!best || score < best.score) { best = r; best.score = score; }
          if (r.hit) { W.raceLog.push(`${def.name} m${fd}/${sg}: ${r.hit.kind}@z${Math.round(r.hit.z)}`); break; }
          if (off < 2) break;
          ax += px - r.x; az += pz - r.z;
        }
        if (best.score < 5) break search;
      }
    }
    W.raceLog.push(`${def.name} home: margin ${best.fd} open ${Math.round(best.openAgl)}m agl, miss ${best.miss.toFixed(1)}m, ${best.hit ? best.hit.kind + '@z' + Math.round(best.hit.z) : 'frei'}, ${best.tdT.toFixed(1)}s`);
    const S = best.samples;

    const f = createFlier(scene, { tint: def.tint, accent: def.accent });
    f.rig.visible = false;
    const canopy = createCanopy(def.canopy);
    f.rig.add(canopy);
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
    const endT = S[S.length - 1].t;
    return { ...def, tr, S, endT, finishT: best.landed && !best.hit ? endT : Infinity, miss: best.miss, f, canopy, tag, trail, c0c: new THREE.Color(def.c0), c1c: new THREE.Color(def.c1), cur: {} };
  });

  const sampleAt = (S, t, out) => {
    if (t <= 0) return Object.assign(out, S[0]);
    const i = Math.min(S.length - 2, Math.floor(t * 30)), a = S[i], b = S[i + 1], f = clamp(t * 30 - i, 0, 1);
    for (const k of ['x', 'y', 'z', 'g', 'b', 's']) out[k] = lerp(a[k], b[k], f);
    out.h = a.h + Math.atan2(Math.sin(b.h - a.h), Math.cos(b.h - a.h)) * f;
    out.m = b.m; out.ct = b.ct || 0; out.br = b.br || 0;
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
    f.pivot.position.set(0, STAND_Y, 0);
    f.model.rotation.set(0, 0, 0);
    f.pose(0, 0, 0, 0, true, 0);
    b.canopy.visible = false;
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
      // no smoke before the jump or after the touchdown
      const al = Math.min(1, u * 14) * Math.pow(1 - u, 1.6) * (tt <= 0 || tt >= b.endT ? 0 : 1);
      for (const o of [i * 8, i * 8 + 4]) { col[o] = _col.r; col[o + 1] = _col.g; col[o + 2] = _col.b; col[o + 3] = al; }
    }
    b.trail.geometry.attributes.position.needsUpdate = true;
    b.trail.geometry.attributes.color.needsUpdate = true;
    b.trail.geometry.attributes.uv.needsUpdate = true;
    b.trail.visible = t < b.endT + TRAIL_AGE;
  }

  const api = {
    bots, visible: false, leaveZ,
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
        const f = b.f, a = sampleAt(b.S, Math.min(t, b.endT), b.cur);
        f.rig.visible = true;
        f.rig.position.set(a.x, a.y, a.z);
        f.rig.rotation.set(0, a.h, 0);
        f.pivot.rotation.order = 'YXZ';
        if (a.m === 0) {
          // wingsuit
          b.canopy.visible = false;
          f.pivot.position.y = lerp(STAND_Y, 0, clamp(t / 0.4, 0, 1));
          f.pivot.rotation.x = -(a.g + 0.08);
          f.pivot.rotation.z = a.b;
          f.model.rotation.z = Math.sin(time * 2.1 + b.x0) * 0.03;
          f.pose(0.1, 0.22, a.b / 1.05, 0.012, false, time);
        } else {
          // under the canopy, then standing on the pitch while the canopy settles behind
          const tl = Math.max(0, t - b.endT), ct = a.ct + tl, open = smooth(0, 1.6, ct);
          b.canopy.visible = true;
          f.pivot.rotation.x = lerp(-(a.g + 0.08), tl > 0 ? -Math.PI / 2 : -Math.PI / 2 + 0.15, smooth(0, 0.6, ct));
          f.pivot.rotation.z = tl > 0 ? 0 : a.b;
          f.pivot.position.y = lerp(0, STAND_Y, smooth(0, 0.8, ct));
          f.model.rotation.set(0, 0, 0);
          if (tl > 0) f.pose(0, 0, 0, 0, true, time); else f.poseCanopy(a.br || 0, a.b, time);
          const sl = smooth(0, 1.5, tl);
          b.canopy.scale.set(lerp(0.05, 1, open), lerp(0.05, 1, smooth(0, 0.8, ct)), lerp(0.05, 1, open));
          b.canopy.position.set(0, f.pivot.position.y + SHOULDER_Y - STAND_Y, 0);
          b.canopy.userData.settle(sl);
          b.canopy.rotation.set(lerp(-(a.br || 0) * 0.25, -1.86, sl), 0, a.b * 0.6 * (1 - sl));
        }
        if (camera) {
          updateTrail(b, t, camera);
          // name tag above the pilot (above the canopy when it is open); hidden when close
          const d = camera.position.distanceTo(_v.set(a.x, a.y, a.z));
          b.tag.visible = d > 18;
          b.tag.position.set(a.x, a.y + (a.m === 1 && t < b.endT ? 12 : 2.2) + d * 0.012, a.z);
        }
      }
    },
    // remaining distance of each bot at time t (-1: landed)
    remaining(t) {
      return bots.map(b => {
        if (t >= b.endT) return -1;
        const a = sampleAt(b.S, Math.max(0, t), _p);
        return remainingDist(W, a.x, a.y, a.z, a.m === 1);
      });
    },
  };
  return api;
}
