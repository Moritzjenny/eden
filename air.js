import * as THREE from './vendor/three.module.min.js';
import { makeSky, simSteps, planPilots, poseAt, rng } from './pg.js';
import { createNear, createFar, paintAtlas } from './pgmodel.js';

// ============================================================
//  The sky over a map (MAP.air): paragliders (air.pg: who launches where, the thermals, the landing field; pg.js flies
//  them, pgmodel.js draws them), gliders soaring the ridges; the tall masts (a transmitter tower) and the places that are
//  worth a close pass. Where everything is depends only on the clock of the sky: the replay puts that clock back
//  (snap / show) and everything is where it was.
//  What a pilot can hit of all that, and what counts as a close pass, is check().
// ============================================================

const G = 9.81, STEP = 3;
const wrap = a => { a = (a + Math.PI) % (Math.PI * 2); if (a < 0) a += Math.PI * 2; return a - Math.PI; };

// ---------------------------------------------------------------- lines
// a smooth line through the points, cut into pieces of STEP metres: position, heading, bank of a coordinated turn, climb
function line(points, v, closed) {
  const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(p[0], p[1], p[2])), closed, 'centripetal');
  curve.arcLengthDivisions = Math.max(200, points.length * 40);
  const L = curve.getLength(), n = Math.max(8, Math.ceil(L / STEP));
  const pts = curve.getSpacedPoints(n);
  if (closed) pts.pop();
  const m = pts.length, ds = L / (closed ? m : m - 1);
  const X = new Float32Array(m), Y = new Float32Array(m), Z = new Float32Array(m), HD = new Float32Array(m), BK = new Float32Array(m), PT = new Float32Array(m);
  const at = i => (closed ? pts[(i + m) % m] : pts[Math.max(0, Math.min(m - 1, i))]);
  for (let i = 0; i < m; i++) {
    const a = at(i - 1), b = at(i + 1);
    X[i] = pts[i].x; Y[i] = pts[i].y; Z[i] = pts[i].z;
    HD[i] = Math.atan2(b.x - a.x, b.z - a.z);
    PT[i] = Math.atan2(b.y - a.y, Math.hypot(b.x - a.x, b.z - a.z));
  }
  const raw = new Float32Array(m);
  for (let i = 0; i < m; i++) {
    const j0 = closed ? (i - 1 + m) % m : Math.max(0, i - 1), j1 = closed ? (i + 1) % m : Math.min(m - 1, i + 1);
    raw[i] = -Math.atan(v * v * wrap(HD[j1] - HD[j0]) / (Math.max(1, j1 - j0 + (j1 < j0 ? m : 0)) * ds) / G);
  }
  const W = 5;                                   // (eased over some 30 m)
  for (let i = 0; i < m; i++) {
    let s = 0, c = 0;
    for (let k = -W; k <= W; k++) { const j = i + k; if (closed || (j >= 0 && j < m)) { s += raw[(j + m) % m]; c++; } }
    BK[i] = Math.max(-0.75, Math.min(0.75, s / c));
  }
  return { X, Y, Z, HD, BK, PT, n: m, ds, L, closed };
}

// a glider on a ridge: out along one side of a long oval, back along the other; ya at the end a, yb at the end b
function ridge(c) {
  const [ax, az] = c.a, [bx, bz] = c.b, L = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / L, uz = (bz - az) / L;
  const r = c.r || 170, sx = -uz * (c.side || 1), sz = ux * (c.side || 1), [ya, yb] = c.y, pts = [];
  const k = Math.max(2, Math.round(L / 600));
  for (let i = 0; i <= k; i++) { const t = i / k; pts.push([ax + (bx - ax) * t, ya + (yb - ya) * t + (c.wave || 0) * Math.sin(t * Math.PI * 2), az + (bz - az) * t]); }
  for (let i = 1; i < 6; i++) { const a = i / 6 * Math.PI; pts.push([bx + ux * r * Math.sin(a) + sx * r * (1 - Math.cos(a)), yb + 20 * Math.sin(a), bz + uz * r * Math.sin(a) + sz * r * (1 - Math.cos(a))]); }
  for (let i = 0; i <= k; i++) { const t = 1 - i / k; pts.push([ax + (bx - ax) * t + sx * 2 * r, ya + (yb - ya) * t - 30 - (c.wave || 0) * Math.sin(t * Math.PI * 2), az + (bz - az) * t + sz * 2 * r]); }
  for (let i = 1; i < 6; i++) { const a = i / 6 * Math.PI; pts.push([ax - ux * r * Math.sin(a) + sx * r * (1 + Math.cos(a)), ya - 15 + 10 * Math.sin(a), az - uz * r * Math.sin(a) + sz * r * (1 + Math.cos(a))]); }
  return pts;
}

// ---------------------------------------------------------------- the craft
// geometry with a colour per vertex, from triangles
function tris(list) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(list.p, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(list.c, 3));
  g.computeVertexNormals();
  return g;
}
function quad(L, a, b, c, d, ca, cb = ca) {
  L.p.push(...a, ...b, ...c, ...a, ...c, ...d);
  L.c.push(...ca, ...ca, ...ca, ...cb, ...cb, ...cb);
}
const rgb = h => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };

// glider: centre of the wing at the origin, nose towards +z, left +x; 15 m span
function glider(trim) {
  const L = { p: [], c: [] }, white = rgb('#f3f3ef'), tip = rgb(trim || '#d2232a'), glass = rgb('#26364a');
  // fuselage: a tube of 8 sides from the tail to the nose
  const ring = z => {
    const r = z > 2.3 ? 0.4 * Math.sqrt(Math.max(0, (3.5 - z) / 1.2)) : z > 0.3 ? 0.4 : 0.12 + 0.28 * (z + 4.1) / 4.4;
    const yc = z > 0.3 ? 0.05 : 0.05 + (0.3 - z) * 0.035;
    return Array.from({ length: 8 }, (_, k) => { const a = k / 8 * Math.PI * 2; return [Math.cos(a) * r * 0.9, yc + Math.sin(a) * r * 1.12, z]; });
  };
  const zs = [-4.1, -3.2, -2, -0.8, 0.3, 1.2, 2.3, 2.9, 3.3, 3.5];
  for (let i = 0; i < zs.length - 1; i++) {
    const a = ring(zs[i]), b = ring(zs[i + 1]);
    for (let k = 0; k < 8; k++) {
      const k1 = (k + 1) % 8, up = Math.sin((k + 0.5) / 8 * Math.PI * 2) > 0.3 && zs[i] >= 0.3 && zs[i] < 2.3;
      quad(L, a[k], a[k1], b[k1], b[k], up ? glass : zs[i] >= 2.9 ? tip : white);
    }
  }
  // wings: tapered, a little dihedral, the outer part in the trim colour
  const wingQ = s => {
    const ys = 0.32, pts = [];
    for (const x of [0.35, 2.5, 5, 6.7, 7.5]) {
      const c = 0.98 - (0.98 - 0.4) * (x - 0.35) / 7.15, y = ys + x * 0.055, zl = 0.75 - x * 0.03;
      pts.push([s * x, y, zl, c]);
    }
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, y0, z0, c0] = pts[i], [x1, y1, z1, c1] = pts[i + 1], col = i === pts.length - 2 ? tip : white, t0 = c0 * 0.07, t1 = c1 * 0.07;
      const A = [x0, y0 + t0, z0], B = [x1, y1 + t1, z1], C = [x1, y1 + t1 * 0.4, z1 - c1], D = [x0, y0 + t0 * 0.4, z0 - c0];
      const A2 = [x0, y0 - t0 * 0.5, z0], B2 = [x1, y1 - t1 * 0.5, z1];
      if (s > 0) { quad(L, A, D, C, B, col); quad(L, A2, B2, C, D, col); quad(L, A, B, B2, A2, col); }
      else { quad(L, A, B, C, D, col); quad(L, A2, D, C, B2, col); quad(L, A, A2, B2, B, col); }
    }
  };
  wingQ(1); wingQ(-1);
  // T-tail: fin and the elevator on top of it
  quad(L, [0, 0.2, -3.25], [0, 1.3, -3.75], [0, 1.3, -4.25], [0, 0.15, -4.15], white);
  quad(L, [1.3, 1.32, -3.7], [-1.3, 1.32, -3.7], [-1.3, 1.32, -4.22], [1.3, 1.32, -4.22], white);
  return new THREE.Mesh(tris(L), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
}

// a transmitter tower: concrete shaft, two drums of antennas, the striped steel mast on top
function tower(m) {
  const g = new THREE.Group(), H = m.h, hs = H * 0.64;
  const conc = new THREE.MeshLambertMaterial({ color: '#e4e2dc' }), red = new THREE.MeshLambertMaterial({ color: '#d8432c' }), whiteM = new THREE.MeshLambertMaterial({ color: '#f4f2ee' });
  const add = (geo, mat, y) => { const o = new THREE.Mesh(geo, mat); o.position.y = y; g.add(o); return o; };
  add(new THREE.CylinderGeometry(2.6, 3.7, hs, 20), conc, hs / 2);
  add(new THREE.CylinderGeometry(4.3, 4.3, 7, 20), conc, hs * 0.58);
  add(new THREE.CylinderGeometry(3.4, 3.4, 4, 20), red, hs * 0.73);
  add(new THREE.CylinderGeometry(3.9, 3.9, 6, 20), conc, hs * 0.86);
  const top = H - hs, n = 8;
  for (let i = 0; i < n; i++) {
    const r0 = 1.25 - 0.8 * i / n, r1 = 1.25 - 0.8 * (i + 1) / n;
    add(new THREE.CylinderGeometry(r1, r0, top / n, 10), i % 2 ? whiteM : red, hs + top * (i + 0.5) / n);
  }
  add(new THREE.SphereGeometry(0.5, 8, 6), new THREE.MeshBasicMaterial({ color: '#ff3020' }), H + 0.2);
  g.position.set(m.at[0], m.y0, m.at[1]);
  // radius at a height above the foot (for the check)
  const radius = y => (y < hs * 0.55 || (y > hs * 0.62 && y < hs * 0.83) ? 3.7 - 1.1 * y / hs : y <= hs ? 4.3 : 1.25 - 0.8 * (y - hs) / top);
  return { g, radius, H };
}

// ---------------------------------------------------------------- the sky
export function buildAir(W, cfg) {
  const scene = W.scene, crafts = [];
  for (const c of cfg.gliders || []) {
    const v = c.v || 30, L = line(c.ridge ? ridge(c.ridge) : c.pts, v, true);
    const obj = glider(c.trim); obj.rotation.order = 'YXZ'; scene.add(obj);
    crafts.push({ kind: 'gl', L, v, obj, phase: c.phase || 0 });
  }
  crafts.forEach((c, i) => { c.i = i; c.pos = new THREE.Vector3(); c.h = 0; c.on = true; });
  const masts = (cfg.masts || []).map((m, i) => { const t = tower(m); scene.add(t.g); return { ...m, ...t, i }; });
  const marks = cfg.marks || [];

  let clock = cfg.t0 || 0;
  function pose() {
    for (const c of crafts) {
      const L = c.L;
      let s;
      if (L.closed) s = (((clock + c.phase) * c.v) % L.L + L.L) % L.L;
      else {
        const per = c.period || L.L / c.v + 60, t = (((clock + c.phase) % per) + per) % per;
        s = t * c.v;
        c.on = s <= L.L;
        c.obj.visible = c.on;
        if (!c.on) continue;
      }
      const f = s / L.ds, i = Math.min(L.n - 1, Math.floor(f)), j = L.closed ? (i + 1) % L.n : Math.min(L.n - 1, i + 1), t = f - Math.floor(f);
      const x = L.X[i] + (L.X[j] - L.X[i]) * t, y = L.Y[i] + (L.Y[j] - L.Y[i]) * t, z = L.Z[i] + (L.Z[j] - L.Z[i]) * t;
      const h = L.HD[i] + wrap(L.HD[j] - L.HD[i]) * t, b = L.BK[i] + (L.BK[j] - L.BK[i]) * t, p = L.PT[i] + (L.PT[j] - L.PT[i]) * t;
      c.pos.set(x, y, z); c.h = h; c.b = b;
      c.obj.position.set(x, y, z);
      c.obj.rotation.set(-p, h, b);
      c.obj.updateMatrix();
    }
  }
  for (const c of crafts) c.obj.matrixAutoUpdate = false;
  pose();

  // ---------------------------------------------------------------- what can be hit, what counts as close
  const _l = [0, 0, 0];
  function local(c, x, y, z) {
    // into the craft's frame (heading, then bank): x left, y up, z ahead
    const dx = x - c.pos.x, dy = y - c.pos.y, dz = z - c.pos.z, ch = Math.cos(c.h), sh = Math.sin(c.h);
    const lx = dx * ch - dz * sh, lz = dx * sh + dz * ch, cb = Math.cos(c.b), sb = Math.sin(c.b);
    _l[0] = lx * cb + dy * sb; _l[1] = -lx * sb + dy * cb; _l[2] = lz;
    return _l;
  }
  function hitCraft(c, x, y, z) {
    const [lx, ly, lz] = local(c, x, y, z);
    if (Math.abs(lx) < 7.9 && Math.abs(ly - 0.55) < 0.75 && lz < 1.3 && lz > -0.6) return true;      // wing
    if (Math.abs(lx) < 0.7 && Math.abs(ly) < 0.8 && lz > -4.4 && lz < 3.7) return true;               // fuselage
    return Math.abs(lx) < 1.6 && ly > 0 && ly < 1.6 && lz < -3.1 && lz > -4.5;                        // tail
  }
  function check(px, py, pz, qx, qy, qz, fly, seen, bonus, near) {
    let hit = null;
    for (const c of crafts) {
      if (!c.on) continue;
      const dx = qx - c.pos.x, dy = qy - c.pos.y, dz = qz - c.pos.z;
      if (Math.abs(dx) > 60 || Math.abs(dz) > 60 || Math.abs(dy) > 60) continue;
      for (let k = 1; k <= 4; k++) {
        const f = k / 4;
        if (hitCraft(c, px + (qx - px) * f, py + (qy - py) * f, pz + (qz - pz) * f)) { hit = 'Segelflugzeug'; break; }
      }
      if (hit) break;
      const d = Math.hypot(dx, dy, dz), key = 'air' + c.i;
      if (fly && !seen.has(key) && d < 22) { seen.add(key); bonus(700, 'KNAPP AM SEGELFLIEGER!'); }
    }
    if (!hit && sky) hit = sky.check(px, py, pz, qx, qy, qz, fly, seen, bonus, near);
    for (const m of masts) {
      const dx = qx - m.at[0], dz = qz - m.at[1], hy = qy - m.y0;
      if (Math.abs(dx) > 40 || Math.abs(dz) > 40 || hy > m.H + 20 || hy < 0) continue;
      const d = Math.hypot(dx, dz);
      if (hy <= m.H + 0.5 && d < m.radius(Math.min(hy, m.H)) + 0.6) hit = m.name || 'Sendeturm';
      else if (fly && !seen.has('mast' + m.i) && d < m.radius(Math.min(hy, m.H)) + 12 && hy < m.H + 10) { seen.add('mast' + m.i); bonus(m.pts || 600, m.near || 'KNAPP AM SENDETURM!'); }
    }
    if (fly) marks.forEach((k, i) => {
      if (seen.has('mark' + i)) return;
      if (Math.hypot(qx - k.at[0], qy - k.at[1], qz - k.at[2]) < k.r) { seen.add('mark' + i); bonus(k.pts, k.label); }
    });
    return hit;
  }

  // the paragliders (pg.js flies them, pgmodel.js draws them)
  const sky = cfg.pg ? pgSky(W, cfg.pg, () => clock) : null;

  return {
    update(dt) { clock += dt; pose(); },
    frame(camera) { if (sky) sky.frame(camera); },
    pg: sky,
    check,
    snap: () => clock,
    show(t) { if (t !== undefined && t !== null) { clock = t; pose(); } },
    crafts, masts,
    // for tests: the lowest clearance over the ground of each craft along its whole line
    clearance(groundH) {
      return crafts.map(c => { let lo = 1e9, at = null; const L = c.L, n = L.n; for (let i = 0; i < n; i += 2) { const d = L.Y[i] - groundH(L.X[i], L.Z[i]); if (d < lo) { lo = d; at = [Math.round(L.X[i]), Math.round(L.Y[i]), Math.round(L.Z[i])]; } } return { kind: c.kind, len: Math.round(L.L), t: Math.round(L.L / c.v), lo: Math.round(lo), at }; });
    },
  };
}

// ---------------------------------------------------------------- the paragliders
// Every pilot is flown once (a slice of a few ms a frame, the ones in the air at the moment first); then his timeline
// says where he is at any time of the period. The six nearest (within 320 m) get a full model each, all the others are
// drawn as one batch of plain wings.
const NEAR = 6, NEAR_R = 320, FAR_R = 9000;
function pgSky(W, cfg, getClock) {
  const scene = W.scene, ground = W.coarseH || W.groundH, per = cfg.period || 1800;
  const sky = makeSky(cfg, ground);
  const fields = (cfg.fields || []).map(f => ({ ...f, y: ground(f.at[0], f.at[1]) }));
  const launches = cfg.launches || [];
  const plan = planPilots(cfg, cfg.seed || 7);
  // how each one looks: the wing (tandems their own two), suit, helmet, harness, the colours of the lines
  const r = rng(991), order = Array.from({ length: 14 }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  let nd = 0;
  for (const p of plan) {
    p.design = p.tandem ? 14 + (nd & 1) : order[nd % 14]; nd++;
    p.suit = Math.floor(r() * 10); p.helmet = Math.floor(r() * 8); p.harnessCol = Math.floor(r() * 5); p.lineCol = Math.floor(r() * 3);
  }
  const P = plan.map(p => ({ p, tl: null, it: null, pose: {}, vis: false, d: 1e9, slot: -1, slope: 0, slopeAt: -1 }));
  const local = e => (((getClock() - e.p.start) % per) + per) % per;
  // fly them: those in the air now first
  const queue = P.slice().sort((a, b) => local(a) - local(b));
  let budget = cfg.budget || 6;
  function simulate() {
    const t0 = performance.now();
    while (queue.length && performance.now() - t0 < budget) {
      const e = queue[0];
      if (!e.it) e.it = simSteps(e.p, sky, fields, launches, per);
      const res = e.it.next();
      if (res.done) { e.tl = res.value; e.it = null; queue.shift(); }
    }
  }
  // the models
  const atlas = paintAtlas();
  const far = createFar(atlas, P.length);
  scene.add(far.mesh);
  const slots = [];
  for (let k = 0; k < NEAR; k++) { const m = createNear(atlas); m.group.visible = false; scene.add(m.group); slots.push({ m, e: null, n: 0 }); }
  const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  let frameNo = 0, riding = null;
  const cand = [];
  function frame(camera) {
    if (queue.length) simulate();
    frameNo++;
    const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z, time = getClock();
    cand.length = 0;
    for (const e of P) {
      e.vis = false;
      if (!e.tl) continue;
      const lt = local(e);
      if (lt > e.tl.dur) continue;
      const o = poseAt(e.tl, lt, e.pose);
      if (o.mode >= 5.97) continue;
      e.vis = true;
      e.d = Math.hypot(o.x - cx, o.y - cy, o.z - cz);
      if (e.d < NEAR_R) cand.push(e);
    }
    // the nearest get the full models (one keeps his while he is in range)
    cand.sort((a, b) => a.d - b.d);
    const want = new Set(cand.slice(0, NEAR));
    for (const s of slots) if (s.e && (!s.e.vis || !want.has(s.e))) { s.e.slot = -1; s.e = null; s.m.group.visible = false; }
    for (const e of want) {
      if (e.slot >= 0) continue;
      const s = slots.find(s => !s.e);
      if (!s) break;
      s.e = e; e.slot = slots.indexOf(s); s.m.setPilot(e.p); s.n = 0;
    }
    far.begin();
    for (const e of P) {
      if (!e.vis) continue;
      const o = e.pose;
      if (e.slot >= 0) {
        const s = slots[e.slot], g = s.m.group;
        g.position.set(o.x, o.y, o.z); g.rotation.y = o.h; g.visible = true;
        s.m.rig.visible = e.p.id !== riding;                       // seen from his own helmet: not himself
        // the shape: every frame close by, less often further out
        const every = e.d < 80 ? 1 : e.d < 180 ? 2 : 3;
        if (s.n++ % every === 0) {
          const ch = Math.cos(o.h), sh = Math.sin(o.h);
          o.speed = Math.hypot(o.vx, o.vz); o.time = time; o.dist = e.d;
          o.ground = (lx, lz) => ground(o.x + lx * ch + lz * sh, o.z - lx * sh + lz * ch);
          s.m.update(o);
        }
        continue;
      }
      if (e.d > FAR_R) continue;
      const lying = o.mode < 1 || o.mode >= 3.5;
      if (lying && (e.slopeAt < 0 || Math.abs(e.slopeAt - time) > 5)) {
        const bx = o.x - Math.sin(o.h) * 6, bz = o.z - Math.cos(o.h) * 6;
        e.slope = Math.atan((ground(bx, bz) - ground(o.x, o.z)) / 6); e.slopeAt = time;
      }
      far.add(o.x, o.y, o.z, o.h, o.bank, o.pitch, e.p.design, e.p.tandem ? 1.3 : 1, lying, e.slope, o.mode >= 4 ? smooth(4.1, 4.95, o.mode) : 0);
    }
    far.end();
  }

  // ---------------------------------------------------------------- hits and close passes
  // In the frame of a wing (heading, then bank and pitch undone): the wing is a curved slab along its arc, the lines a fan
  // under it, the pilot a ball at the hang point. A tandem is 1.3 times as big.
  const L = [0, 0, 0];
  function toWing(o, x, y, z) {
    const dx = x - o.x, dy = y - o.y, dz = z - o.z, ch = Math.cos(o.h), sh = Math.sin(o.h);
    const lx = dx * ch - dz * sh, lz = dx * sh + dz * ch, cb = Math.cos(o.bank), sb = Math.sin(o.bank);
    const x1 = lx * cb - dy * sb, y1 = lx * sb + dy * cb, cp = Math.cos(o.pitch), sp = Math.sin(o.pitch);
    L[0] = x1; L[1] = y1 * cp + lz * sp; L[2] = -y1 * sp + lz * cp;
    return L;
  }
  function hitWing(e, x, y, z) {
    const sc = e.p.tandem ? 1.3 : 1, [lx, ly, lz] = toWing(e.pose, x, y, z), ax = Math.abs(lx) / sc, yy = ly / sc, zz = lz / sc;
    if (ax > 5 || yy < -1.3 || yy > 8.2 || zz < -2.3 || zz > 1.3) return false;
    const ya = 7.3 - 2.4 * Math.pow(Math.min(1, ax / 4.6), 2.2);
    if (Math.abs(yy - ya) < 0.55 && zz > -2.1 + 0.6 * ax / 4.6 && zz < 0.95) return true;      // the wing
    if (yy > 0.4 && yy < ya - 0.3 && ax < 0.3 + yy / ya * 4.4 && Math.abs(zz + 0.3) < 0.9) return true;   // the lines
    return Math.hypot(lx / sc, yy + 0.35, zz - 0.1) < 0.75;                                       // pilot and harness
  }
  // near(id, metres, tandem): every pilot in the air within 60 m (for the replay: his helmet camera)
  function check(px, py, pz, qx, qy, qz, fly, seen, bonus, near) {
    let n = 0;
    for (const e of P) {
      if (!e.vis) continue;
      const o = e.pose;
      if (o.mode < 1.9 || o.mode >= 3) continue;
      const dx = qx - o.x, dy = qy - o.y, dz = qz - o.z;
      if (Math.abs(dx) > 90 || Math.abs(dz) > 90 || Math.abs(dy) > 90) continue;
      const d3 = Math.hypot(dx, dy - 3, dz);
      if (d3 < 90) n++;
      if (fly && near && d3 < 60) near(e.p.id, d3, !!e.p.tandem);
      if (Math.abs(dx) > 40 || Math.abs(dz) > 40 || dy < -12 || dy > 25) continue;
      if (o.y - W.groundH(o.x, o.z) < 25) continue;                // on final the pilot down there looks after himself
      for (let k = 1; k <= 4; k++) {
        const f = k / 4;
        if (hitWing(e, px + (qx - px) * f, py + (qy - py) * f, pz + (qz - pz) * f)) return 'Gleitschirm';
      }
      const sc = e.p.tandem ? 1.3 : 1, d = Math.hypot(dx, dy - 6 * sc, dz), key = 'pg' + e.p.id;
      if (fly && !seen.has(key) && d < 16 * sc) { seen.add(key); bonus(e.p.tandem ? 600 : 500, e.p.tandem ? 'KNAPP AM TANDEM! 🪂' : 'KNAPP AM GLEITSCHIRM! 🪂'); }
    }
    if (fly && n >= 3 && !seen.has('pulk')) { seen.add('pulk'); bonus(900, 'MITTEN IM PULK! 🪂🪂🪂'); }
    return null;
  }

  // the eye of a pilot (his helmet camera) at the clock now: where, and which way is up as he leans in a turn
  const byId = new Map(P.map(e => [e.p.id, e])), _eo = {};
  function eye(id, out = {}) {
    const e = byId.get(id);
    if (!e || !e.tl) return null;
    const lt = local(e);
    if (lt > e.tl.dur) return null;
    const o = poseAt(e.tl, lt, _eo);
    // in the model's frame (hang point, z ahead): a little over the helmet; the tandem pilot sits behind his passenger
    const fly = o.mode >= 1.9 && o.mode < 3, rho = fly ? o.bank - o.lag : 0, cr = Math.cos(rho), sr = Math.sin(rho);
    const ex = 0, ey = e.p.tandem ? 0.55 : 0.45, ez = e.p.tandem ? -0.62 : -0.33;
    // the pilot swings with the bank about the hang point (roll), then the heading
    const lx = cr * ex + sr * ey, ly = -sr * ex + cr * ey, ch = Math.cos(o.h), sh = Math.sin(o.h);
    out.x = o.x + lx * ch + ez * sh; out.y = o.y + ly; out.z = o.z - lx * sh + ez * ch;
    const r = rho * 0.7;                                             // the head leans a little less than the body
    out.ux = Math.sin(r) * ch; out.uy = Math.cos(r); out.uz = -Math.sin(r) * sh;
    out.h = o.h; out.tandem = !!e.p.tandem; out.mode = o.mode;
    return out;
  }

  return {
    frame, check, pilots: P, eye,
    // the replay looks through the helmet camera of this one (null: nobody)
    ride(id) { riding = id ?? null; },
    get pending() { return queue.length; },
    setBudget(ms) { budget = ms; },
    // for tests: fly them all now
    simulateAll() { const b = budget; budget = 1e9; simulate(); budget = b; },
    sky, fields,
  };
}
