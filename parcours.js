import * as THREE from './vendor/three.module.min.js';
import { clamp, lerp, smooth } from './util.js';
const wrapA = a => Math.atan2(Math.sin(a), Math.cos(a));
import { aeroStep } from './aero.js';

// Parcours mode: a course of glowing rings down the mountain.
// Over the rock garden -> into the creek ravine -> under the bridges and the rock roof of the slot ->
// over the bluff -> finish ring above the town.

const START_Y_REF = 1150;

// how a good pilot flies the course: aims at the wanted line about a second ahead, but never asks for
// a flatter path than the suit can hold at its speed (that only bleeds speed into a stall), doesn't
// dive on when already fast, and flattens out early when the ground ahead comes close.
// Returns the finger input (pitch) that makes the suit fly that path (inverse of aero.js).
// Shared by the course layout (simulation), the race bots and the test autopilot.
// floors: [[distance ahead, ground height incl. obstacles], ...]
export function coursePitch(V, y, wantAhead, la, floors, VT = 51, VD = 62, gamNow = 0) {
  let gam = Math.atan2(wantAhead - y, la);
  gam = Math.max(gam, gamNow - 0.07);                       // push over gently: without lift the suit can't turn
  gam = Math.min(gam, -0.38 + (V - VT) * 0.03);            // below the line: best glide, zoom only with spare speed
  if (V > VD) gam = Math.max(gam, -0.36);                   // fast enough: no steeper than the glide
  if (V < 42) gam = Math.min(gam, -0.45);                   // slow: get the speed first
  // the planned path must stay ~10 m above everything ahead: flatten out / pull early enough
  for (const [a, f] of floors) gam = Math.max(gam, Math.atan2(f + 10 - y, Math.max(a, 12)));
  return pitchFor(V, gam);
}
// the finger input that makes the suit fly the flight-path angle gam (inverse of aero.js)
export function pitchFor(V, gam) {
  const bias = -0.40 - 0.35 * (1 - smooth(40, 58, V)), x = gam - bias;
  return clamp(x >= 0 ? x / 0.9 : x / 0.6, -1, 1);
}

export function buildParcours(W) {
  const rings = [];
  const gh = (x, z) => W.groundOrWater(x, z);

  // is a ring (centre, radius, facing yaw) free of terrain and obstacles?
  const clearRing = (x, y, z, r, yaw) => {
    const ax = Math.cos(yaw), az = -Math.sin(yaw);           // across direction
    for (let k = 0; k < 12; k++) {
      const a = k / 12 * Math.PI * 2, u = Math.cos(a) * (r + 1.5), v = Math.sin(a) * (r + 1.5);
      if (W.groundOrWater(x + ax * u, z + az * u) > y + v - 0.5) { clearRing.why = 'terrain'; return false; }
    }
    let ok = true;
    W.forNearObs(x, z, o => { if (Math.hypot(o.x - x, o.z - z) < o.r + r + 2 && o.top > y - r) { ok = false; clearRing.why = o.kind; } });
    for (const b of W.boxesNear(x, z)) {
      if (Math.abs(b.x - x) > b.hx + b.hz + r + 4 || Math.abs(b.z - z) > b.hx + b.hz + r + 4) continue;
      const dx = x - b.x, dz = z - b.z, lx = dx * b.c - dz * b.s, lz = dx * b.s + dz * b.c;
      if (Math.abs(lx) < b.hx + r && Math.abs(lz) < b.hz + 2 && Math.abs(y - b.y) < b.hy + r) { ok = false; clearRing.why = b.kind; }
    }
    return ok;
  };

  // 1) the course line, a point every ~4 m: down the fall line, then the centre of the creek ravine,
  //    then over the bluff towards the town
  const L = [];
  // ... out of the ravine at the foot of the bluff, then bend towards the town
  const zB = W.RZ1, zF = W.RZ1 + 80, xB = W.ravineX(zB), dxB = xB - W.ravineX(zB - 8), xF = lerp(xB + dxB * 10, W.TX, 0.1);
  for (let z = 0; z <= zB; z += 4) L.push({ x: W.ravineX(z), z });
  // a gentle bend towards the town (no sharp corner: turning costs height)
  for (let k = 1; k <= 50; k++) { const f = k / 20, z = zB + f * (zF - zB); L.push({ x: xB + dxB * (z - zB) / 8 * (1 - smooth(0, 1, Math.min(f, 1))) + (xF - xB) * smooth(0, 1, Math.min(f, 1)), z }); }
  let s0 = 0;
  L.forEach((p, i) => {
    if (i) s0 += Math.hypot(p.x - L[i - 1].x, p.z - L[i - 1].z);
    p.s = s0; p.floor = gh(p.x, p.z); p.ceil = Infinity;
    // rocks, walls and trees on the line count as ground: the pilot goes over them
    W.forNearObs(p.x, p.z, o => { if (Math.hypot(o.x - p.x, o.z - p.z) < o.r + 7) p.floor = Math.max(p.floor, o.top + 3); });
  });
  // ceilings: bridge decks and the rock roof over the slot
  const gates = W.gates.filter(g => g.z > W.RZ0 && g.z < W.RZ1 - 30 && W.ravDist(g.x, g.z) < 30 && g.y1 - g.y0 > 30).sort((a, b) => a.z - b.z);
  for (const g of gates) for (const p of L) if (Math.abs(p.z - g.z) < 22) p.ceil = Math.min(p.ceil, g.y1 - 4);
  const idxZ = z => { let best = 0; L.forEach((p, i) => { if (Math.abs(p.z - z) < Math.abs(L[best].z - z)) best = i; }); return best; };

  // ring anchors: wanted height above the floor, radius, label
  const A = [];
  const anchor = (z, agl, r, label = '') => A.push({ i: idxZ(z), agl, r, label });
  anchor(120, 26, 9.5);
  anchor(215, 24, 8.5);
  {
    // under every bridge and the rock roof; in between a ring about every 100 m
    const keys = [{ z: W.RZ0 + 70 }, ...gates.map(g => ({ z: g.z, g })), { z: W.RZ1 - 120 }, { z: W.RZ1 - 30 }];
    keys.forEach((kk, j) => {
      if (kk.g) anchor(kk.z, 14, kk.g.label.includes('FELS') ? 6.5 : 7, kk.g.label.includes('FELS') ? 'Felsdach' : 'Brücke');
      else anchor(kk.z, 15, 7.5);
      const nx = keys[j + 1];
      if (!nx) return;
      const m = Math.round((nx.z - kk.z) / 95);
      for (let k = 1; k < m; k++) anchor(lerp(kk.z, nx.z, k / m), 15, 7.5);
    });
  }
  anchor(zF, 45, 12, 'Ziel');
  // the wanted line: height above the floor interpolated between the anchors
  for (let k = 0; k < A.length; k++) {
    const a = A[k - 1], b = A[k];
    const i0 = a ? a.i : 0;
    for (let i = i0; i <= b.i; i++) {
      const f = b.i > i0 ? (i - i0) / (b.i - i0) : 1;
      L[i].want = a ? L[i].floor + lerp(a.agl, b.agl, f) : lerp(START_Y_REF, L[b.i].floor + b.agl, f);
    }
  }
  for (let i = A[A.length - 1].i; i < L.length; i++) L[i].want = L[i].floor + 45;
  // never dive below what the rest of the course needs: from any point the wanted line must still be
  // reachable at the suit's glide (with turns), and stay under bridges and the roof
  for (const p of L) p.want = Math.max(p.want, p.floor + 12);
  for (let i = L.length - 2; i >= 0; i--) L[i].want = Math.max(L[i].want, L[i + 1].want + (L[i + 1].s - L[i].s) * 0.47);
  // ... and low enough in time for the next bridge (a dive of at most ~0.8 m per m)
  for (let i = L.length - 1, env = Infinity, sc = -1e9; i >= 0; i--) {
    if (L[i].ceil < Infinity) { sc = L[i].s; env = Math.min(env, L[i].ceil); }
    else if (i < L.length - 1) env = sc - L[i].s < 160 ? env + (L[i + 1].s - L[i].s) * 0.55 : Infinity;
    env = Math.max(env, Math.min(L[i].floor + 12, L[i].ceil));   // never into the ground (a step in the floor resets it)
    L[i].want = Math.min(L[i].want, env);
    L[i].env = env;
  }

  // 2) fly it: a simulation with the game's own aerodynamics; every ring goes where that pilot passed.
  //    The race bots fly the same way, each with its own speed, lane and height.
  const at = d => {
    let k = Math.min(L.length - 2, Math.max(0, Math.floor(d / 4)));
    while (k > 0 && L[k].s > d) k--;
    while (k < L.length - 2 && L[k + 1].s < d) k++;
    const p = L[k], q = L[k + 1], f = clamp((d - p.s) / Math.max(q.s - p.s, 1e-3), 0, 1);
    return { x: lerp(p.x, q.x, f), z: lerp(p.z, q.z, f), want: lerp(p.want, q.want, f), env: Math.min(p.env, q.env), k };
  };
  const head = d => { const p = at(d), n = at(d + 6); return Math.atan2(n.x - p.x, n.z - p.z); };
  // ground with rocks, walls and trees on it
  const floorAt = (x, z) => { let f = gh(x, z); W.forNearObs(x, z, o => { if (Math.hypot(o.x - x, o.z - z) < o.r + 7) f = Math.max(f, o.top + 3); }); return f; };
  const sF = L[A[A.length - 1].i].s;
  function flyLine(o = {}) {
    const VT = o.VT ?? 51, VD = o.VD ?? 62, extra = o.extra ?? 0, lane = o.lane ?? 0, x0 = o.x0 ?? 0;
    const off = d => lerp(x0, lane, smooth(0, 160, d));      // beside the player at the exit, then into its lane
    const pos = d => {
      const p = at(d), n = at(d + 4), hx = n.x - p.x, hz = n.z - p.z, l = Math.hypot(hx, hz) || 1, w = off(d);
      return { x: p.x + hz / l * w, z: p.z - hx / l * w, p };
    };
    const st = { V: 9, gam: 0.2, cl: 0.5, armed: false, stall: false };
    let d = 0.4, y = (o.y0 ?? START_Y_REF) + 0.6, minClear = 1e9, minAt = 0, finishT = 0;
    const dt = 1 / 30, end = L[L.length - 1].s - 30, out = [];
    let k = 0;
    for (let it = 0; it < 30 * 400 && d < end; it++) {
      const q = pos(d);
      const la = Math.max(25, st.V), w = at(d + la);
      const want = Math.min(w.want + extra, w.env - (extra ? 3 : 0));
      const floors = [[0, floorAt(q.x, q.z)]];
      for (const a of [8, 20, 35, 50]) { const r = pos(d + a); floors.push([a, floorAt(r.x, r.z)]); }
      const pitch = coursePitch(st.V, y, want, la, floors, VT, VD, st.gam);
      const c = y - floorAt(q.x, q.z);
      if (c < minClear && d < sF && d > 15) { minClear = c; minAt = q.z; }
      // bank for the curvature of the course (the game turns ~2.2x a coordinated turn)
      const dh = wrapA(head(d + 15) - head(d - 15));
      const bank = Math.min(0.9, Math.atan(st.V * st.V * Math.abs(dh) / 30 / (2.2 * 9.81)));
      if (o.rec) out.push({ t: it * dt, x: q.x, y, z: q.z, h: head(d), g: st.gam, b: dh > 0 ? -bank : bank, s: d, V: st.V, cl: st.cl, m: 0 });
      aeroStep(st, pitch, bank, dt);
      d += st.V * Math.cos(st.gam) * dt; y += st.V * Math.sin(st.gam) * dt;
      if (!finishT && d >= sF) finishT = (it + 1) * dt;
      if (o.line) while (k < L.length && L[k].s <= d) { L[k].y = y; L[k].V = st.V; k++; }
    }
    if (o.line) for (; k < L.length; k++) { L[k].y = L[k - 1].y; L[k].V = L[k - 1].V; }
    return { samples: out, minClear, minAt, finishT };
  }
  {
    const r = flyLine({ line: true });
    W.parcoursMinClear = Math.round(r.minClear) + '@z' + Math.round(r.minAt);
    W.parcoursSim = A.map(a => { const p = L[a.i]; return `${Math.round(p.z)}:${Math.round(p.y - p.floor)}m/${Math.round(p.V * 3.6)}kmh${p.y > p.ceil ? '!CEIL' : ''}${p.y < p.floor + 3 ? '!LOW' : ''}`; });
  }
  const C = A.map(a => { const p = L[a.i]; return { x: p.x, z: p.z, floor: p.floor, r: a.r, label: a.label, y: Math.min(Math.max(p.y - 1, p.floor + a.r + 2), p.ceil + 4 - a.r - 1.5) }; });

  // 3) place them; nudge up / sideways until clear of rock and trees
  const add = (x, y, z, r, label = '') => {
    const prev = rings[rings.length - 1];
    const yaw = prev ? Math.atan2(x - prev.x, z - prev.z) : 0.25;
    const ax = Math.cos(yaw), az = -Math.sin(yaw);
    for (const [s, up] of [[0, 0], [0, 3], [3, 0], [-3, 0], [0, 6], [6, 2], [-6, 2], [0, 10], [10, 4], [-10, 4], [0, 15]]) {
      const cx = x + ax * s, cz = z + az * s, cy = y + up;
      if (clearRing(cx, cy, cz, r, yaw)) { rings.push({ x: cx, y: cy, z: cz, r, label, yaw }); return true; }
    }
    return false;
  };
  W.parcoursDropped = [];
  for (const c of C) if (!add(c.x, c.y, c.z, c.r, c.label)) W.parcoursDropped.push(Math.round(c.z) + ':' + clearRing.why + ':agl' + Math.round(c.y - c.floor));
  rings.forEach((r, i) => {
    const n = rings[i + 1], p = rings[i - 1];
    const a = n ? Math.atan2(n.x - r.x, n.z - r.z) : r.yaw, b = p ? Math.atan2(r.x - p.x, r.z - p.z) : a;
    r.yaw = Math.atan2(Math.sin(a) + Math.sin(b), Math.cos(a) + Math.cos(b));      // face along the course
    r.nx = Math.sin(r.yaw); r.nz = Math.cos(r.yaw);
    r.i = i;
  });

  // ---------- meshes ----------
  const group = new THREE.Group();
  const torus = new THREE.TorusGeometry(1, 0.07, 10, 48);
  const disc = new THREE.CircleGeometry(1, 40);
  for (const r of rings) {
    const g = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 1, 1), transparent: true, opacity: 1, depthWrite: false, fog: false });
    const ring = new THREE.Mesh(torus, mat);
    ring.scale.setScalar(r.r);
    const fill = new THREE.Mesh(disc, new THREE.MeshBasicMaterial({ color: '#ffb03a', transparent: true, opacity: 0.08, side: THREE.DoubleSide, depthWrite: false }));
    fill.scale.setScalar(r.r);
    g.add(ring, fill);
    g.position.set(r.x, r.y, r.z);
    g.rotation.y = r.yaw;
    group.add(g);
    r.mesh = g; r.mat = mat; r.fill = fill;
  }
  group.visible = false;
  W.scene.add(group);

  const C_NEXT = new THREE.Color(3.2, 1.6, 0.25), C_LATER = new THREE.Color(0.55, 0.85, 1.4), C_HIT = new THREE.Color(0.4, 2.6, 0.6), C_MISS = new THREE.Color(2.4, 0.3, 0.25);
  const api = {
    rings, group, line: L, flyLine, finishS: sF, next: 0, hits: 0, missed: 0, streak: 0, points: 0, centre: 0,
    reset() {
      this.next = 0; this.hits = 0; this.missed = 0; this.streak = 0; this.points = 0; this.centre = 0; this.ai = 0;
      for (const r of rings) { r.state = 'open'; r.fade = 0; r.mesh.visible = true; }
    },
    // test the path segment prev -> cur against the rings; returns events
    check(px, py, pz, cx, cy, cz) {
      const ev = [];
      for (let i = this.next; i < Math.min(rings.length, this.next + 3); i++) {
        const r = rings[i];
        const s0 = (px - r.x) * r.nx + (pz - r.z) * r.nz, s1 = (cx - r.x) * r.nx + (cz - r.z) * r.nz;
        if (s0 < 0 && s1 >= 0) {
          const t = s0 / (s0 - s1), ix = lerp(px, cx, t) - r.x, iy = lerp(py, cy, t) - r.y, iz = lerp(pz, cz, t) - r.z;
          const d = Math.hypot(ix, iy, iz);
          if (d < r.r) {
            for (let k = this.next; k < i; k++) { rings[k].state = 'miss'; this.missed++; this.streak = 0; ev.push({ type: 'miss', ring: rings[k] }); }
            r.state = 'hit'; this.hits++; this.streak++;
            const centre = d < r.r * 0.4;
            if (centre) this.centre++;
            const mult = Math.min(4, 1 + Math.floor((this.streak - 1) / 3));
            const pts = (200 + (centre ? 150 : 0)) * mult;
            this.points += pts;
            this.next = i + 1;
            ev.push({ type: 'hit', ring: r, pts, centre, mult });
            break;
          }
        }
      }
      // passed the next ring without going through it
      const r = rings[this.next];
      if (r) {
        const s = (cx - r.x) * r.nx + (cz - r.z) * r.nz;
        if (s > 30 && Math.hypot(cx - r.x, cz - r.z) < 250) { r.state = 'miss'; this.missed++; this.streak = 0; this.next++; ev.push({ type: 'miss', ring: r }); }
      }
      return ev;
    },
    update(dt, time) {
      rings.forEach((r, i) => {
        if (r.state === 'hit' || r.state === 'miss') {
          r.fade += dt;
          r.mat.color.copy(r.state === 'hit' ? C_HIT : C_MISS);
          r.mat.opacity = Math.max(0, 1 - r.fade / 0.8);
          r.mesh.scale.setScalar(1 + r.fade * 0.6);
          r.fill.visible = false;
          if (r.fade > 0.8) r.mesh.visible = false;
        } else if (i === this.next) {
          const pulse = 0.8 + 0.2 * Math.sin(time * 6);
          r.mat.color.copy(C_NEXT).multiplyScalar(pulse); r.mat.opacity = 1; r.fill.visible = true;
          r.mesh.scale.setScalar(1);
        } else {
          const far = i - this.next;
          r.mat.color.copy(C_LATER); r.mat.opacity = far < 4 ? 0.85 : 0.35; r.fill.visible = false;
          r.mesh.scale.setScalar(1);
        }
      });
    },
  };
  api.reset();
  return api;
}
