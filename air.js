import * as THREE from './vendor/three.module.min.js';

// ============================================================
//  The sky over a map (MAP.air): paragliders turning in thermals or coming down from the launch to the landing field,
//  gliders soaring the ridges; the tall masts (a transmitter tower) and the places that are worth a close pass.
//  Every craft flies a line of its own at its own speed, and where it is depends only on the clock of the sky: the
//  replay puts that clock back (snap / show) and everything is where it was.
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

// a paraglider in a thermal: some turns while climbing from y[0] to y[1], then out along `out` and back, sinking, to the
// bottom of the thermal
function thermal(c) {
  const [cx, cz] = c.c, r = c.r, dir = c.dir || 1, turns = c.turns || 4, a0 = c.a0 || 0, n = turns * 8, [y0, y1] = c.y;
  const pts = [];
  for (let i = 0; i < n; i++) { const a = a0 + dir * i * Math.PI / 4; pts.push([cx + r * Math.cos(a), y0 + (y1 - y0) * i / n, cz + r * Math.sin(a)]); }
  const [ox, oz] = c.out, L = Math.hypot(ox, oz), w = c.wide || 160, px = -oz / L * w * dir, pz = ox / L * w * dir, dy = y1 - y0;
  pts.push([cx + ox * 0.45, y1 - dy * 0.15, cz + oz * 0.45], [cx + ox, y1 - dy * 0.38, cz + oz], [cx + ox + px * 0.5, y1 - dy * 0.5, cz + oz + pz * 0.5],
    [cx + ox * 0.9 + px, y1 - dy * 0.6, cz + oz * 0.9 + pz], [cx + ox * 0.4 + px * 0.8, y1 - dy * 0.8, cz + oz * 0.4 + pz * 0.8], [cx + px * 0.25 - ox * 0.02, y0 + dy * 0.02, cz + pz * 0.25 - oz * 0.02]);
  return pts;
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

// paraglider: pilot at the origin, nose towards +z, left +x; the wing arched 7 m above him
function paraglider(colors) {
  const SPAN = 20, R = 7.2, TH = 0.68, H = 7.4, L = { p: [], c: [] };
  const prof = [0, 0.04, 0.12, 0.25, 0.45, 0.7, 1];
  const yt = x => 0.6 * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1015 * x ** 4);
  const cols = colors.map(rgb), under = cols.map(c => c.map(v => v * 0.82));
  const P = (u, f, top) => {                     // u -1..1 across, f 0 (leading edge) .. 1 (trailing edge)
    const th = u * TH, ch = 2.75 * Math.sqrt(1 - 0.72 * u * u), nx = Math.sin(th), ny = Math.cos(th);
    const t = (top ? 1 : -0.25) * yt(f) * ch, z = ch * (0.32 - f) - 0.25 * u * u;
    return [R * nx + nx * t, H - R + R * ny + ny * t - 0.12 * (f - 0.3) * ch, z];
  };
  for (let i = 0; i < SPAN; i++) {
    const u0 = -1 + 2 * i / SPAN, u1 = -1 + 2 * (i + 1) / SPAN, ct = cols[i % cols.length], cu = under[i % cols.length];
    for (let k = 0; k < prof.length - 1; k++) {
      const f0 = prof[k], f1 = prof[k + 1];
      quad(L, P(u0, f0, true), P(u0, f1, true), P(u1, f1, true), P(u1, f0, true), ct);      // top, seen from above
      quad(L, P(u0, f0, false), P(u1, f0, false), P(u1, f1, false), P(u0, f1, false), cu);  // bottom
    }
    // the open nose of the cells: a dark slot
    quad(L, P(u0, 0, false), P(u0, 0, true), P(u1, 0, true), P(u1, 0, false), [0.12, 0.12, 0.14]);
  }
  for (const u of [-1, 1]) for (let k = 0; k < prof.length - 1; k++) {      // the closed tips
    const a = P(u, prof[k], true), b = P(u, prof[k + 1], true), c = P(u, prof[k + 1], false), d = P(u, prof[k], false);
    if (u < 0) quad(L, a, b, c, d, under[0]); else quad(L, a, d, c, b, under[0]);
  }
  const wing = new THREE.Mesh(tris(L), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, emissive: 0x262626 }));   // (the sun shines through the cloth)
  // the lines: from the underside to the two risers
  const lp = [];
  for (const u of [-0.95, -0.7, -0.45, -0.2, 0.2, 0.45, 0.7, 0.95]) for (const f of [0.08, 0.4, 0.8]) {
    const a = P(u, f, false); lp.push(...a, u > 0 ? 0.22 : -0.22, 1.3, f > 0.6 ? -0.12 : 0.05);
  }
  const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
  const lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: '#2b2b2b', transparent: true, opacity: 0.55 }));
  // the pilot sitting in his harness, legs in the pod
  const g = new THREE.Group(), dark = new THREE.MeshLambertMaterial({ color: '#2a2d33' }), helmet = new THREE.MeshLambertMaterial({ color: colors[0] });
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.66, 0.34), dark); torso.position.set(0, 0.95, -0.08); torso.rotation.x = -0.35;
  const pod = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.34, 1.15), dark); pod.position.set(0, 0.6, 0.42);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), helmet); head.position.set(0, 1.38, -0.18);
  g.add(wing, lines, torso, pod, head);
  return g;
}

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
  for (const c of cfg.para || []) {
    const pg = !!c.thermal, v = c.v || (pg ? 10 : 10.5);
    const L = line(c.thermal ? thermal(c.thermal) : c.pts, v, !!c.thermal);
    const obj = paraglider(c.colors || ['#e8452c', '#f3c623']);
    obj.rotation.order = 'YXZ'; scene.add(obj);
    crafts.push({ kind: 'pg', L, v, obj, phase: c.phase || 0, period: c.period || 0, land: c.land });
  }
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
      c.pos.set(x, y, z); c.h = h; c.b = b; c.agl = L.closed ? 1e9 : y - L.Y[L.n - 1];
      if (c.kind === 'pg') {
        // the wing pitches a little with the brake in the turns, the pilot swings out under it
        c.obj.position.set(x, y, z);
        c.obj.rotation.set(-0.06 + Math.abs(b) * 0.1 + Math.sin(clock * 1.3 + c.i) * 0.025, h, b * 0.9 + Math.sin(clock * 0.9 + c.i * 2) * 0.03);
      } else {
        c.obj.position.set(x, y, z);
        c.obj.rotation.set(-p, h, b);
      }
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
    if (c.kind === 'pg') return (lx / 5.1) ** 2 + ((ly - 3.9) / 4.3) ** 2 + (lz / 2.0) ** 2 < 1;
    if (Math.abs(lx) < 7.9 && Math.abs(ly - 0.55) < 0.75 && lz < 1.3 && lz > -0.6) return true;      // wing
    if (Math.abs(lx) < 0.7 && Math.abs(ly) < 0.8 && lz > -4.4 && lz < 3.7) return true;               // fuselage
    return Math.abs(lx) < 1.6 && ly > 0 && ly < 1.6 && lz < -3.1 && lz > -4.5;                        // tail
  }
  function check(px, py, pz, qx, qy, qz, fly, seen, bonus) {
    let hit = null;
    for (const c of crafts) {
      if (!c.on) continue;
      const dx = qx - c.pos.x, dy = qy - c.pos.y, dz = qz - c.pos.z;
      if (Math.abs(dx) > 60 || Math.abs(dz) > 60 || Math.abs(dy) > 60) continue;
      if (c.agl < 25) continue;                  // on final the pilot down there looks after himself
      for (let k = 1; k <= 4; k++) {
        const f = k / 4;
        if (hitCraft(c, px + (qx - px) * f, py + (qy - py) * f, pz + (qz - pz) * f)) { hit = c.kind === 'pg' ? 'Gleitschirm' : 'Segelflugzeug'; break; }
      }
      if (hit) break;
      const d = Math.hypot(dx, dy - (c.kind === 'pg' ? 3.8 : 0), dz), key = 'air' + c.i;
      if (fly && !seen.has(key) && d < (c.kind === 'pg' ? 17 : 22)) { seen.add(key); c.kind === 'pg' ? bonus(500, 'KNAPP AM GLEITSCHIRM! 🪂') : bonus(700, 'KNAPP AM SEGELFLIEGER!'); }
    }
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

  return {
    update(dt) { clock += dt; pose(); },
    check,
    snap: () => clock,
    show(t) { if (t !== undefined && t !== null) { clock = t; pose(); } },
    crafts, masts,
    // for tests: the lowest clearance over the ground of each craft along its whole line
    clearance(groundH) {
      return crafts.map(c => { let lo = 1e9, at = null; const L = c.L, n = L.closed ? L.n : L.n - Math.round(60 / L.ds); for (let i = 0; i < n; i += 2) { const d = L.Y[i] - groundH(L.X[i], L.Z[i]); if (d < lo) { lo = d; at = [Math.round(L.X[i]), Math.round(L.Y[i]), Math.round(L.Z[i])]; } } return { kind: c.kind, len: Math.round(L.L), t: Math.round(L.L / c.v), lo: Math.round(lo), at }; });
    },
  };
}
