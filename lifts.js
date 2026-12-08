import * as THREE from './vendor/three.module.min.js';

// ============================================================
//  Cable cars and the rack railway (data/<map>/lifts.json, baked by tools/bake_lifts.py from swissTLM3D):
//  ropes, masts and stations, the cabins going round or shuttling, the trains going up and down; and what a
//  pilot can hit of all that. The ropes are handed to the game as wires (main.js tests whether a frame's path crossed one).
// ============================================================

// per kind of cableway: cabin (half sizes across, up, along), how far it hangs below the rope, speed, distance between
// cabins (0: two cabins shuttling), the words for a hit and for a close pass, the points for that
const KIND = {
  gondola: { size: [1.0, 1.15, 1.1], hang: 3.3, v: 6, every: 115, hit: 'Gondel', near: 'KNAPP AN DER GONDEL!', pts: 300 },
  '3s': { size: [1.7, 1.35, 1.9], hang: 4.2, v: 7.5, every: 230, hit: 'Gondel', near: 'KNAPP AN DER GONDEL!', pts: 300 },
  chair: { size: [2.1, 0.75, 0.55], hang: 2.3, v: 5, every: 48, hit: 'Sessellift', near: 'KNAPP AM SESSEL!', pts: 200 },
  tram: { size: [2.0, 1.6, 3.8], hang: 6.5, v: 10, every: 0, hit: 'Seilbahnkabine', near: 'KNAPP AN DER KABINE!', pts: 450 },
};
const CAR = { len: 15.4, half: [1.33, 1.75, 7.7], v: 7, dwell: 90, gap: 0.6 };

// a trip from one end to the other: accelerate, run, brake (seconds -> metres)
function trip(t, L, v, ta) {
  const T = L / v + ta;
  if (t <= 0) return 0;
  if (t >= T) return L;
  if (t < ta) return 0.5 * v / ta * t * t;
  if (t > T - ta) return L - 0.5 * v / ta * (T - t) * (T - t);
  return 0.5 * v * ta + v * (t - ta);
}

// boxes with vertex colours, merged into one geometry
function boxes(list) {
  const pos = [], nrm = [], col = [], c = new THREE.Color();
  for (const b of list) {
    let g = new THREE.BoxGeometry(b.s[0], b.s[1], b.s[2]);
    if (b.taper) {                                   // narrower at the top (a mast)
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) { p.setX(i, p.getX(i) * b.taper); p.setZ(i, p.getZ(i) * b.taper); }
      g.computeVertexNormals();
    }
    if (b.m) g.applyMatrix4(b.m);
    g = g.toNonIndexed();
    c.set(b.c);
    const P = g.attributes.position, N = g.attributes.normal;
    for (let i = 0; i < P.count; i++) {
      pos.push(P.getX(i), P.getY(i), P.getZ(i)); nrm.push(N.getX(i), N.getY(i), N.getZ(i));
      const k = b.shade ? b.shade(P.getY(i)) : 1;
      col.push(c.r * k, c.g * k, c.b * k);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);
const place = (x, y, z, yaw, pitch = 0) => new THREE.Matrix4().compose(_v.set(x, y, z), _q.setFromEuler(_e.set(pitch, yaw, 0, 'YXZ')), _s);

export async function loadLifts(W, T, base) {
  let D;
  try { const r = await fetch(base + 'lifts.json'); if (!r.ok) return null; D = await r.json(); } catch (e) { return null; }
  const scene = W.scene;
  const lit = new THREE.MeshLambertMaterial({ vertexColors: true });

  // ---------------- cableways: supports, spans, ropes ----------------
  const wires = [], solid = [], lines = [];
  const ropeP = [], ropeO = [], ropeI = [];
  const statics = [];
  D.lifts.forEach((L, li) => {
    const K = KIND[L.kind], P = L.pts, n = P.length, half = L.gap / 2;
    // spans: from support i to i+1, its length on the ground, sag, the two ropes beside the line
    const spans = [];
    let len = 0;
    for (let i = 0; i < n - 1; i++) {
      const [ax, ay, az] = P[i], [bx, by, bz] = P[i + 1], l = Math.hypot(bx - ax, bz - az);
      const px = (bz - az) / l, pz = -(bx - ax) / l;                    // to the right of the way up
      spans.push({ ax, ay, az, bx, by, bz, l, s0: len, sag: L.sag * l, px, pz, yaw: Math.atan2(bx - ax, bz - az) });
      len += l;
    }
    const lift = { kind: L.kind, K, spans, len, pos: null, minx: 1e9, maxx: -1e9, minz: 1e9, maxz: -1e9, i: li };
    for (const [x, , z] of P) { lift.minx = Math.min(lift.minx, x); lift.maxx = Math.max(lift.maxx, x); lift.minz = Math.min(lift.minz, z); lift.maxz = Math.max(lift.maxz, z); }
    // the ropes (to see: a strip that stays a pixel and a half wide however far; to hit: a wire for main.js)
    spans.forEach((sp, si) => {
      for (const side of [-1, 1]) {
        const ox = sp.px * half * side, oz = sp.pz * half * side;
        const ax = sp.ax + ox, az = sp.az + oz, bx = sp.bx + ox, bz = sp.bz + oz;
        wires.push({ ax, ay: sp.ay, az, bx, by: sp.by, bz, sag: sp.sag, key: `r${li}_${si}`, hit: 'Seilbahnseil', under: 'UNTER DEM SEIL DURCH!', over: 'KNAPP ÜBER DEM SEIL!',
          minx: Math.min(ax, bx) - 2, maxx: Math.max(ax, bx) + 2, minz: Math.min(az, bz) - 2, maxz: Math.max(az, bz) + 2 });
        const N = Math.max(4, Math.min(28, Math.round(sp.l / 22)));
        const v0 = ropeP.length / 3;
        for (let k = 0; k <= N; k++) {
          const u = k / N, y = sp.ay + (sp.by - sp.ay) * u - sp.sag * 4 * u * (1 - u);
          const x = ax + (bx - ax) * u, z = az + (bz - az) * u;
          for (const [dx, dy, dz] of [[0, 1, 0], [0, -1, 0], [sp.px, 0, sp.pz], [-sp.px, 0, -sp.pz]]) { ropeP.push(x, y, z); ropeO.push(dx, dy, dz); }
          if (k < N) { const a = v0 + k * 4, b = a + 4; ropeI.push(a, a + 1, b, a + 1, b + 1, b, a + 2, a + 3, b + 2, a + 3, b + 3, b + 2); }
        }
      }
    });
    // masts: a tapering tower under each inner support, a cross-arm carrying the two ropes
    const tall = L.kind === 'tram' || L.kind === '3s';
    for (let i = 1; i < n - 1; i++) {
      const [x, y, z] = P[i], g = L.g[i], h = y - g + 9, yaw = (spans[i - 1].yaw + spans[i].yaw) / 2 + (Math.abs(spans[i - 1].yaw - spans[i].yaw) > Math.PI ? Math.PI : 0);
      const w = L.kind === 'chair' ? 0.9 : tall ? 1.6 + h * 0.06 : 1.3 + h * 0.03;
      statics.push({ s: [w, h, w], c: L.kind === 'chair' ? '#6f757c' : '#8c9298', taper: L.kind === 'chair' ? 0.7 : tall ? 0.3 : 0.45, m: place(x, g - 9 + h / 2, z, yaw), shade: yy => 0.8 + 0.2 * (yy > 0 ? 1 : 0) });
      statics.push({ s: [L.gap + (tall ? 4 : 2), tall ? 2.2 : 1.0, tall ? 2.6 : 1.2], c: '#5d6369', m: place(x, y + (tall ? 0.6 : 0.2), z, yaw) });
      solid.push({ x, z, c: Math.cos(yaw), s: Math.sin(yaw), hx: w * 0.5 + 0.3, hz: w * 0.5 + 0.3, y0: g - 20, y1: y + 0.5, hit: 'Seilbahnmast', near: 'KNAPP AM MAST!', pts: 120, key: `m${li}_${i}` });
      solid.push({ x, z, c: Math.cos(yaw), s: Math.sin(yaw), hx: L.gap / 2 + (tall ? 2 : 1), hz: tall ? 1.3 : 0.6, y0: y - 1, y1: y + 1.6, hit: 'Seilbahnmast', key: `m${li}_${i}` });
    }
    // stations: a hall at each end, the rope going into it
    for (const [i, j] of [[0, 1], [n - 1, n - 2]]) {
      const [x, y, z] = P[i], [x2, , z2] = P[j], g = L.g[i], d = Math.hypot(x2 - x, z2 - z), fx = (x - x2) / d, fz = (z - z2) / d, yaw = Math.atan2(fx, fz);
      const len = tall ? 30 : L.kind === 'chair' ? 14 : 22, wid = L.gap + (tall ? 10 : 6), hh = y - g + (tall ? 4 : 3);
      const cx = x + fx * (len / 2 - 5), cz = z + fz * (len / 2 - 5);
      statics.push({ s: [wid, hh + 6, len], c: L.kind === 'chair' ? '#9a958c' : '#b6b2a9', m: place(cx, g - 6 + (hh + 6) / 2, cz, yaw), shade: yy => yy > 0 ? 1 : 0.85 });
      statics.push({ s: [wid + 1.6, 0.8, len + 1.6], c: '#4c5157', m: place(cx, g + hh + 0.4, cz, yaw) });
      solid.push({ x: cx, z: cz, c: Math.cos(yaw), s: Math.sin(yaw), hx: wid / 2, hz: len / 2, y0: g - 30, y1: g + hh + 0.8, hit: 'Seilbahnstation', near: 'KNAPP AN DER STATION!', pts: 100, key: `s${li}_${i}` });
    }
    lines.push(lift);
  });
  if (statics.length) { const m = new THREE.Mesh(boxes(statics), lit); m.matrixAutoUpdate = false; scene.add(m); }
  if (ropeP.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(ropeP, 3));
    g.setAttribute('off', new THREE.Float32BufferAttribute(ropeO, 3));
    g.setIndex(ropeI);
    // (far away a rope is a faint thread: it fades from 0.8 km on to a quarter at 3.5 km)
    const mat = new THREE.MeshBasicMaterial({ color: '#2b2d30', side: THREE.DoubleSide, transparent: true, depthWrite: false });
    mat.onBeforeCompile = sh => {
      sh.vertexShader = 'attribute vec3 off;\nvarying float vFade;\n' + sh.vertexShader.replace('#include <begin_vertex>',
        'float dCam = distance(cameraPosition, (modelMatrix * vec4(position, 1.0)).xyz);\n' +
        'vFade = clamp(1.0 - (dCam - 800.0) / 3600.0, 0.25, 1.0);\n' +
        'vec3 transformed = position + off * max(0.035, dCam * 0.0009);');
      sh.fragmentShader = 'varying float vFade;\n' + sh.fragmentShader.replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.a *= vFade;');
    };
    const m = new THREE.Mesh(g, mat); m.matrixAutoUpdate = false; scene.add(m);
  }

  // ---------------- cabins ----------------
  // per kind one instanced mesh; per cableway where its cabins are (filled each frame)
  const look = {
    gondola: [{ s: [2.0, 2.3, 2.2], c: '#2f3338' }, { s: [2.06, 0.85, 2.26], o: [0, 0.35, 0], c: '#a7bccb' }, { s: [1.7, 0.25, 1.9], o: [0, 1.25, 0], c: '#c9cdd1' }, { s: [0.14, 2.2, 0.14], o: [0, 2.4, 0], c: '#55595e' }],
    '3s': [{ s: [3.4, 2.7, 3.8], c: '#c9ced2' }, { s: [3.46, 1.0, 3.86], o: [0, 0.45, 0], c: '#5e7384' }, { s: [3.0, 0.3, 3.4], o: [0, 1.5, 0], c: '#2e3236' }, { s: [0.2, 2.8, 0.2], o: [0, 2.9, 0], c: '#55595e' }],
    chair: [{ s: [4.2, 0.18, 0.75], o: [0, -0.35, 0.05], c: '#d4602a' }, { s: [4.2, 0.8, 0.14], o: [0, 0.1, -0.33], c: '#d4602a' }, { s: [4.3, 0.1, 0.1], o: [0, 0.55, 0.3], c: '#40454b' }, { s: [0.12, 2.1, 0.12], o: [0, 1.4, -0.3], c: '#40454b' }],
    tram: [{ s: [4.0, 3.2, 7.6], c: '#c3262c' }, { s: [4.06, 1.2, 7.66], o: [0, 0.5, 0], c: '#9fb6c6' }, { s: [3.6, 0.3, 7.0], o: [0, 1.75, 0], c: '#b9bdc1' }, { s: [0.5, 4.6, 0.5], o: [0, 3.9, 0], c: '#4d5258' }, { s: [1.2, 0.8, 4.2], o: [0, 6.3, 0], c: '#4d5258' }],
  };
  const meshes = {};
  for (const kind of Object.keys(look)) {
    let count = 0;
    for (const l of lines) if (l.kind === kind) { l.count = l.K.every ? Math.max(2, Math.round(2 * l.len / l.K.every)) : 2; count += l.count; }
    if (!count) continue;
    const g = boxes(look[kind].map(b => ({ s: b.s, c: b.c, m: b.o ? new THREE.Matrix4().makeTranslation(...b.o) : null })));
    const m = new THREE.InstancedMesh(g, lit, count);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false;
    scene.add(m);
    meshes[kind] = { m, n: 0 };
  }
  for (const l of lines) l.pos = new Float32Array(l.count * 4);        // x, y, z, yaw per cabin

  // where along the line (metres from the lower station) on which rope (side): the cabin's centre
  function at(l, s, side, out, o) {
    const sp = l.spans;
    let i = 0;
    while (i < sp.length - 1 && s > sp[i].s0 + sp[i].l) i++;
    const p = sp[i], u = Math.min(1, Math.max(0, (s - p.s0) / p.l));
    const half = D.lifts[l.i].gap / 2 * side;
    out[o] = p.ax + (p.bx - p.ax) * u + p.px * half;
    out[o + 1] = p.ay + (p.by - p.ay) * u - p.sag * 4 * u * (1 - u) - l.K.hang;
    out[o + 2] = p.az + (p.bz - p.az) * u + p.pz * half;
    out[o + 3] = side > 0 ? p.yaw : p.yaw + Math.PI;
  }

  // ---------------- the rack railway ----------------
  const trains = [], decks = [];
  for (const R of D.rail) {
    const P = R.pts, n = P.length, S = new Float32Array(n);
    for (let i = 1; i < n; i++) S[i] = S[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1], P[i][2] - P[i - 1][2]);
    const track = { P, S, L: S[n - 1] };
    // bridges: a deck where the rails run high above the ground, piers under it
    const bridge = [];
    for (let i = 0; i < n - 1; i++) {
      const hi = P[i][1] - R.g[i], hj = P[i + 1][1] - R.g[i + 1];
      if (Math.min(hi, hj) < 3.2) continue;
      const [ax, ay, az] = P[i], [bx, by, bz] = P[i + 1], l = Math.hypot(bx - ax, bz - az), yaw = Math.atan2(bx - ax, bz - az), pitch = -Math.atan2(by - ay, l);
      bridge.push({ s: [4.4, 1.5, l + 0.3], c: '#8f877b', m: place((ax + bx) / 2, (ay + by) / 2 - 1.0, (az + bz) / 2, yaw, pitch) });
      bridge.push({ s: [0.3, 1.0, l + 0.3], c: '#5c5650', m: place((ax + bx) / 2 + Math.cos(yaw) * 2.1, (ay + by) / 2 + 0.5, (az + bz) / 2 - Math.sin(yaw) * 2.1, yaw, pitch) });
      bridge.push({ s: [0.3, 1.0, l + 0.3], c: '#5c5650', m: place((ax + bx) / 2 - Math.cos(yaw) * 2.1, (ay + by) / 2 + 0.5, (az + bz) / 2 + Math.sin(yaw) * 2.1, yaw, pitch) });
      decks.push({ ax, az, bx, bz, ya: ay - 1.9, yb: by - 1.9, ta: ay + 1.0, tb: by + 1.0, ga: R.g[i], gb: R.g[i + 1], key: 'br' + Math.floor(i / 12) });
      if (i % 4 === 0 && hi > 6) {
        const h = hi + 4;
        bridge.push({ s: [3.0, h, 2.4], c: '#80786d', taper: 0.75, m: place(ax, R.g[i] - 4 + h / 2 - 1.5, az, yaw) });
        solid.push({ x: ax, z: az, c: Math.cos(yaw), s: Math.sin(yaw), hx: 1.6, hz: 1.3, y0: R.g[i] - 30, y1: ay - 1.6, hit: 'Brückenpfeiler', near: 'KNAPP AM BRÜCKENPFEILER!', pts: 150, key: 'bp' + i });
      }
    }
    if (bridge.length) { const m = new THREE.Mesh(boxes(bridge), lit); m.matrixAutoUpdate = false; scene.add(m); }
    // trains: two cars each, up and down the line, a while at the top and at the bottom
    const T = track.L / CAR.v + 8, C = 2 * (T + CAR.dwell);
    for (let k = 0; k < 4; k++) trains.push({ track, phase: k * C / 4, C, T, cars: new Float32Array(2 * 8) });
  }
  let trainMesh = null;
  if (trains.length) {
    const g = boxes([
      { s: [2.66, 2.4, CAR.len], o: [0, -0.35, 0], c: '#b8232a' }, { s: [2.72, 1.05, CAR.len - 0.8], o: [0, 0.55, 0], c: '#2d3a44' },
      { s: [2.4, 0.4, CAR.len - 0.6], o: [0, 1.4, 0], c: '#d9d9d6' }, { s: [2.2, 0.55, CAR.len - 2], o: [0, -1.75, 0], c: '#2a2a2a' },
      { s: [0.5, 0.6, 2.2], o: [0, 1.85, 2.2], c: '#4a4f55' },
    ].map(b => ({ s: b.s, c: b.c, m: new THREE.Matrix4().makeTranslation(...b.o) })));
    trainMesh = new THREE.InstancedMesh(g, lit, trains.length * 2);
    trainMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); trainMesh.frustumCulled = false;
    scene.add(trainMesh);
  }
  // a point on the track, s metres from the bottom, side metres to the right of the way up
  function onTrack(tr, s, side, out) {
    const { P, S } = tr;
    let lo = 0, hi = S.length - 1;
    s = Math.min(S[hi], Math.max(0, s));
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (S[m] > s) hi = m; else lo = m; }
    const u = (s - S[lo]) / Math.max(1e-6, S[hi] - S[lo]), a = P[lo], b = P[hi], l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
    out.x = a[0] + (b[0] - a[0]) * u + (b[2] - a[2]) / l * side; out.y = a[1] + (b[1] - a[1]) * u; out.z = a[2] + (b[2] - a[2]) * u - (b[0] - a[0]) / l * side;
    return out;
  }

  // ---------------- each frame ----------------
  const A = { x: 0, y: 0, z: 0 }, B = { x: 0, y: 0, z: 0 };
  function update(time) {
    for (const k in meshes) meshes[k].n = 0;
    for (const l of lines) {
      const M = meshes[l.kind];
      if (!M) continue;
      const K = l.K, pos = l.pos;
      if (K.every) {
        // a loop: up on the right rope, down on the left
        const loop = 2 * l.len;
        for (let c = 0; c < l.count; c++) {
          const s = ((time * K.v + c * loop / l.count) % loop + loop) % loop;
          if (s < l.len) at(l, s, 1, pos, c * 4); else at(l, loop - s, -1, pos, c * 4);
        }
      } else {
        // two cabins shuttling: one up while the other comes down
        const T = l.len / K.v + 10, C = 2 * (T + 45), t = ((time + l.i * 37) % C + C) % C;
        const f = t < T ? trip(t, l.len, K.v, 10) : t < T + 45 ? l.len : t < 2 * T + 45 ? l.len - trip(t - T - 45, l.len, K.v, 10) : 0;
        at(l, f, 1, pos, 0); at(l, l.len - f, -1, pos, 4);
      }
      for (let c = 0; c < l.count; c++) {
        _m.compose(_v.set(pos[c * 4], pos[c * 4 + 1], pos[c * 4 + 2]), _q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, pos[c * 4 + 3]), _s);
        M.m.setMatrixAt(M.n++, _m);
      }
    }
    for (const k in meshes) { meshes[k].m.count = meshes[k].n; meshes[k].m.instanceMatrix.needsUpdate = true; }
    if (trainMesh) {
      let n = 0;
      for (const tr of trains) {
        const t = ((time + tr.phase) % tr.C + tr.C) % tr.C, L = tr.track.L, T = tr.T, dw = CAR.dwell;
        let s, up;
        if (t < T) { s = trip(t, L, CAR.v, 8); up = true; } else if (t < T + dw) { s = L; up = true; } else if (t < 2 * T + dw) { s = L - trip(t - T - dw, L, CAR.v, 8); up = false; } else { s = 0; up = false; }
        // the head of the train is at s (the end towards the top when going up); the cars follow it
        const side = up ? 1.9 : -1.9;
        for (let c = 0; c < 2; c++) {
          const mid = up ? s - CAR.len / 2 - c * (CAR.len + CAR.gap) : s + CAR.len / 2 + c * (CAR.len + CAR.gap);
          onTrack(tr.track, mid - CAR.len / 2, side, A); onTrack(tr.track, mid + CAR.len / 2, side, B);
          const dx = B.x - A.x, dy = B.y - A.y, dz = B.z - A.z, yaw = Math.atan2(dx, dz), pitch = -Math.atan2(dy, Math.hypot(dx, dz));
          const o = c * 8;
          tr.cars[o] = (A.x + B.x) / 2; tr.cars[o + 1] = (A.y + B.y) / 2 + CAR.half[1] + 0.35; tr.cars[o + 2] = (A.z + B.z) / 2; tr.cars[o + 3] = yaw; tr.cars[o + 4] = pitch;
          _m.compose(_v.set(tr.cars[o], tr.cars[o + 1], tr.cars[o + 2]), _q.setFromEuler(_e.set(pitch, yaw, 0, 'YXZ')), _s);
          trainMesh.setMatrixAt(n++, _m);
        }
      }
      trainMesh.instanceMatrix.needsUpdate = true;
    }
  }

  // ---------------- what a pilot can hit ----------------
  // the path of this frame (p -> q); fly: in the suit (close passes count); seen: the keys already rewarded.
  // Returns the name of what was hit, or null
  function check(px, py, pz, qx, qy, qz, fly, seen, bonus) {
    let hit = null;
    // masts, stations, piers
    for (const b of solid) {
      const dx = qx - b.x, dz = qz - b.z;
      if (Math.abs(dx) > 80 || Math.abs(dz) > 80) continue;
      const lx = dx * b.c - dz * b.s, lz = dx * b.s + dz * b.c;
      const ox = Math.max(0, Math.abs(lx) - b.hx), oz = Math.max(0, Math.abs(lz) - b.hz), oy = qy < b.y0 ? b.y0 - qy : qy > b.y1 ? qy - b.y1 : 0;
      if (ox < 0.6 && oz < 0.6 && oy < 0.6) hit = b.hit;
      else if (fly && b.near && !seen.has(b.key) && Math.hypot(ox, oz, oy) < 7) { seen.add(b.key); bonus(b.pts, b.near); }
    }
    // cabins
    for (const l of lines) {
      if (qx < l.minx - 60 || qx > l.maxx + 60 || qz < l.minz - 60 || qz > l.maxz + 60) continue;
      const [hx, hy, hz] = l.K.size, pos = l.pos;
      for (let c = 0; c < l.count; c++) {
        const o = c * 4, dx = qx - pos[o], dz = qz - pos[o + 2], dy = qy - pos[o + 1];
        if (Math.abs(dx) > 30 || Math.abs(dz) > 30 || Math.abs(dy) > 30) continue;
        const cs = Math.cos(pos[o + 3]), sn = Math.sin(pos[o + 3]), lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
        const ox = Math.max(0, Math.abs(lx) - hx), oz = Math.max(0, Math.abs(lz) - hz), oy = Math.max(0, Math.abs(dy) - hy);
        if (ox < 0.5 && oz < 0.5 && oy < 0.5) hit = l.K.hit;
        else if (fly && Math.hypot(ox, oy, oz) < 7 && !seen.has(`c${l.i}_${c}`)) { seen.add(`c${l.i}_${c}`); bonus(l.K.pts, l.K.near); }
      }
    }
    // trains
    for (const tr of trains) {
      for (let c = 0; c < 2; c++) {
        const o = c * 8, dx = qx - tr.cars[o], dy = qy - tr.cars[o + 1], dz = qz - tr.cars[o + 2];
        if (Math.abs(dx) > 30 || Math.abs(dz) > 30 || Math.abs(dy) > 30) continue;
        const cs = Math.cos(tr.cars[o + 3]), sn = Math.sin(tr.cars[o + 3]), lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
        const ox = Math.max(0, Math.abs(lx) - CAR.half[0]), oz = Math.max(0, Math.abs(lz) - CAR.half[2]), oy = Math.max(0, Math.abs(dy) - CAR.half[1]);
        if (ox < 0.5 && oz < 0.5 && oy < 0.5) hit = 'Gornergratbahn';
        else if (fly && Math.hypot(ox, oy, oz) < 8 && !seen.has('tr' + trains.indexOf(tr))) { seen.add('tr' + trains.indexOf(tr)); bonus(350, 'KNAPP AM ZUG!'); }
      }
    }
    // bridge decks: through the deck is a crash, under it a bonus
    for (const d of decks) {
      if (Math.max(px, qx) < Math.min(d.ax, d.bx) - 2 || Math.min(px, qx) > Math.max(d.ax, d.bx) + 2 || Math.max(pz, qz) < Math.min(d.az, d.bz) - 2 || Math.min(pz, qz) > Math.max(d.az, d.bz) + 2) continue;
      const u = cross(px, pz, qx, qz, d.ax, d.az, d.bx, d.bz);
      if (u < 0) continue;
      const lo = d.ya + (d.yb - d.ya) * u, top = d.ta + (d.tb - d.ta) * u;
      if (qy > lo - 0.5 && qy < top + 0.5) hit = 'Brücke';
      else if (fly && qy < lo && !seen.has(d.key)) { seen.add(d.key); bonus(500, 'UNTER DER BRÜCKE DURCH!'); }
    }
    return hit;
  }
  function cross(ax, az, bx, bz, cx, cz, dx, dz) {
    const rx = bx - ax, rz = bz - az, sx = dx - cx, sz = dz - cz, den = rx * sz - rz * sx;
    if (Math.abs(den) < 1e-9) return -1;
    const t = ((cx - ax) * sz - (cz - az) * sx) / den, u = ((cx - ax) * rz - (cz - az) * rx) / den;
    return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? u : -1;
  }

  // for the course planner (tools/plan_course.js): what stands above the ground here (ropes, masts, stations, bridges),
  // and does a point touch any of it. On a grid of 100 m cells
  const G = new Map(), key = (i, j) => i * 100003 + j;
  const enter = (x0, z0, x1, z1, it) => {
    for (let i = Math.floor(Math.min(x0, x1) / 100) - 1; i <= Math.floor(Math.max(x0, x1) / 100) + 1; i++)
      for (let j = Math.floor(Math.min(z0, z1) / 100) - 1; j <= Math.floor(Math.max(z0, z1) / 100) + 1; j++) {
        const k = key(i, j); if (!G.has(k)) G.set(k, []); G.get(k).push(it);
      }
  };
  for (const w of wires) if (w.under) {
    // (a span longer than a few cells: entered piece by piece along its line)
    const L = Math.hypot(w.bx - w.ax, w.bz - w.az), n = Math.ceil(L / 80);
    for (let k = 0; k < n; k++) enter(w.ax + (w.bx - w.ax) * k / n, w.az + (w.bz - w.az) * k / n, w.ax + (w.bx - w.ax) * (k + 1) / n, w.az + (w.bz - w.az) * (k + 1) / n, w);
  }
  for (const b of solid) enter(b.x - b.hx, b.z - b.hz, b.x + b.hx, b.z + b.hz, b);
  for (const d of decks) enter(d.ax, d.az, d.bx, d.bz, d);
  const near = (x, z) => G.get(key(Math.floor(x / 100), Math.floor(z / 100))) || [];
  function ropeAt(w, x, z) {                     // horizontal distance to a rope and its height there
    const ux = w.bx - w.ax, uz = w.bz - w.az, l2 = ux * ux + uz * uz, u = Math.min(1, Math.max(0, ((x - w.ax) * ux + (z - w.az) * uz) / l2));
    return [Math.hypot(x - w.ax - ux * u, z - w.az - uz * u), w.ay + (w.by - w.ay) * u - w.sag * 4 * u * (1 - u)];
  }
  function floorAt(x, z, pad) {
    let f = -1e9;
    for (const it of near(x, z)) {
      if (it.under) { const [d, y] = ropeAt(it, x, z); if (d < pad + 2) f = Math.max(f, y + 4); }
      else if (it.hit) { const dx = x - it.x, dz = z - it.z, lx = dx * it.c - dz * it.s, lz = dx * it.s + dz * it.c; if (Math.abs(lx) < it.hx + pad && Math.abs(lz) < it.hz + pad) f = Math.max(f, it.y1 + 2); }
      else if (it.key) { const [d, y] = ropeAt({ ax: it.ax, az: it.az, bx: it.bx, bz: it.bz, ay: it.ta, by: it.tb, sag: 0 }, x, z); if (d < pad + 3) f = Math.max(f, y + 2); }
    }
    return f;
  }
  function hitAt(x, y, z, m) {
    for (const it of near(x, z)) {
      if (it.under) { const [d, ry] = ropeAt(it, x, z); if (d < m + 1 && Math.abs(y - ry) < 1.4 + m) return it.hit; }
      else if (it.hit) { const dx = x - it.x, dz = z - it.z, lx = dx * it.c - dz * it.s, lz = dx * it.s + dz * it.c; if (Math.abs(lx) < it.hx + m && Math.abs(lz) < it.hz + m && y > it.y0 - m && y < it.y1 + m) return it.hit; }
    }
    return null;
  }

  update(0);
  return { wires, update, check, floorAt, hitAt, count: { lifts: lines.length, cabins: lines.reduce((a, l) => a + l.count, 0), trains: trains.length } };
}
