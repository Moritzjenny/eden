import * as THREE from './vendor/three.module.min.js';

// What a crash leaves behind: blood sprayed through the air, pools and splashes of it on the ground, and the insides
// of the pilot (guts, liver, heart, lungs, bits of meat, splinters of bone) flung about, bouncing and coming to rest.
// Everything is worked out the moment it happens (impact, bounce, trail), with the time it happens, so that
// show(t) can draw the scene t seconds after the impact: live and, frame for frame the same, in the replay.
const G = 9.81, KD = 0.35;                  // gravity, the air's drag on a drop (1/s)
const R = (a, b) => a + Math.random() * (b - a);
const RI = (a, b) => Math.floor(R(a, b + 1));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const pick = a => a[Math.floor(Math.random() * a.length)];
const BLOOD = ['#8f0808', '#a00c0c', '#7a0606', '#6a0505', '#b01212'];

// a splash of blood on the ground, white on transparent (the colour comes per splash)
function splatTexture(pool) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d'), m = 128;
  g.fillStyle = '#fff';
  const blob = (x, y, rad, k = 0.35) => {
    g.beginPath();
    const ph = Math.random() * 9;
    for (let a = 0; a <= 40; a++) {
      const t = a / 40 * Math.PI * 2, rr = rad * (1 + k * (0.55 * Math.sin(t * 3 + ph) + 0.3 * Math.sin(t * 7 + ph * 2) + 0.15 * Math.sin(t * 13 + ph * 3)));
      g.lineTo(x + Math.cos(t) * rr, y + Math.sin(t) * rr);
    }
    g.fill();
  };
  blob(m, m, pool ? 62 : 44);
  for (let i = 0; i < (pool ? 9 : 5); i++) { const a = R(0, 6.3), d = R(20, pool ? 70 : 50); blob(m + Math.cos(a) * d, m + Math.sin(a) * d, R(10, pool ? 30 : 20), 0.25); }
  // spikes thrown out of it, each ending in a drop, and loose drops around
  for (let i = 0, n = pool ? 16 : 11; i < n; i++) {
    const a = R(0, 6.3), r0 = pool ? 50 : 36, r1 = R(r0 + 15, 124), w = R(3, 8);
    const ca = Math.cos(a), sa = Math.sin(a);
    g.beginPath(); g.moveTo(m + ca * r0 - sa * w, m + sa * r0 + ca * w); g.lineTo(m + ca * r1, m + sa * r1); g.lineTo(m + ca * r0 + sa * w, m + sa * r0 - ca * w); g.fill();
    g.beginPath(); g.arc(m + ca * r1, m + sa * r1, R(2, 5), 0, 7); g.fill();
  }
  for (let i = 0; i < 26; i++) { const a = R(0, 6.3), d = R(60, 122); g.beginPath(); g.arc(m + Math.cos(a) * d, m + Math.sin(a) * d, R(1.2, 4), 0, 7); g.fill(); }
  // thicker in the middle: a little darker
  g.globalCompositeOperation = 'source-atop';
  const rg = g.createRadialGradient(m, m, 0, m, m, pool ? 70 : 50);
  rg.addColorStop(0, 'rgba(70,70,70,0.75)'); rg.addColorStop(1, 'rgba(70,70,70,0)');
  g.fillStyle = rg; g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

// a lump: a sphere pushed in and out by a few waves, then stretched
function blobGeo(r, sc, rough = 0.22, seed = Math.random() * 10) {
  const g = new THREE.SphereGeometry(1, 16, 12), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const d = 1 + rough * (Math.sin(x * 3.1 + seed) * Math.cos(y * 2.7 + seed * 1.3) + 0.6 * Math.sin(z * 5.3 + y * 4.1 + seed * 2) + 0.35 * Math.sin(x * 9.7 + z * 8.3 + seed * 3));
    p.setXYZ(i, x * d * r * sc[0], y * d * r * sc[1], z * d * r * sc[2]);
  }
  g.computeVertexNormals();
  return g;
}
// a length of gut: a lumpy tube coiled up
function gutGeo(len) {
  const pts = []; let a = R(0, 6), y = 0;
  for (let i = 0; i < len; i++) { a += R(0.7, 1.5); y += R(-0.06, 0.06); const r = 0.16 + R(-0.05, 0.05); pts.push(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r)); }
  const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), len * 6, 0.05, 7, false), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const k = 1 + 0.12 * Math.sin(i * 0.9); p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k); }
  g.computeVertexNormals();
  return g;
}
// a splinter of bone: a thin shaft, broken off ragged at both ends
function boneGeo() {
  const g = new THREE.CylinderGeometry(0.03, 0.04, 0.42, 7, 4), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i); if (Math.abs(y) > 0.2) p.setY(i, y + R(-0.07, 0.07)); }
  g.computeVertexNormals();
  return g;
}

export function createGuts(scene, { groundAt, isWater }) {
  // the insides: a kind of piece each, with its shape, its colours, its size for the ground, how many of them
  const KINDS = [
    { geo: gutGeo(11), col: ['#d98c86', '#c9726e', '#e3a39b'], r: 0.12, n: [2, 3], rough: 0.3 },
    { geo: gutGeo(7), col: ['#d07b78', '#e09a94'], r: 0.1, n: [1, 3], rough: 0.3 },
    { geo: blobGeo(0.2, [1.6, 0.6, 1.05]), col: ['#561010', '#4a0c12'], r: 0.14, n: [1, 1], rough: 0.2 },            // liver
    { geo: blobGeo(0.14, [1, 1.25, 0.9], 0.15), col: ['#7f1219', '#6e0f17'], r: 0.12, n: [1, 1], rough: 0.25 },     // heart
    { geo: blobGeo(0.19, [0.85, 1.35, 0.65], 0.12), col: ['#d48b8f', '#c77880'], r: 0.15, n: [1, 2], rough: 0.5 },  // lungs
    { geo: blobGeo(0.1, [1.3, 0.75, 0.7]), col: ['#6b1a1e'], r: 0.08, n: [1, 2], rough: 0.25 },                     // kidneys
    { geo: blobGeo(0.11, [1.2, 0.8, 1], 0.35), col: ['#8c1414', '#a51e1c', '#6e0e10', '#b33a36'], r: 0.09, n: [5, 12], rough: 0.3 },   // meat
    { geo: boneGeo(), col: ['#ede5d0', '#e1d6bb', '#f2ecdc'], r: 0.05, n: [3, 7], rough: 0.55 },
    { geo: new THREE.TorusGeometry(0.24, 0.018, 5, 14, 2.3), col: ['#efe8d6', '#e6dcc4'], r: 0.06, n: [2, 4], rough: 0.55 },     // ribs
  ];
  const CAP = 16, BIG = 1.7;                // (larger than life, or nobody sees them from where the camera stands)
  for (const k of KINDS) {
    k.geo.scale(BIG, BIG, BIG); k.r *= BIG;
    k.mesh = new THREE.InstancedMesh(k.geo, new THREE.MeshStandardMaterial({ roughness: k.rough, metalness: 0.05 }), CAP);
    k.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 3), 3);
    k.mesh.frustumCulled = false; k.mesh.count = 0; scene.add(k.mesh);
  }
  const DCAP = 420, PCAP = 700;
  const flatGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const decalMesh = pool => {
    const m = new THREE.InstancedMesh(flatGeo, new THREE.MeshLambertMaterial({ map: splatTexture(pool), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }), DCAP);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(DCAP * 3), 3);
    m.frustumCulled = false; m.count = 0; m.renderOrder = 2; scene.add(m);
    return m;
  };
  const decals = [decalMesh(false), decalMesh(true)];
  const dropMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshStandardMaterial({ roughness: 0.25, metalness: 0.0 }), PCAP);
  dropMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(PCAP * 3), 3);
  dropMesh.frustumCulled = false; dropMesh.count = 0; scene.add(dropMesh);

  let drops = [], marks = [], pieces = [], lastTrail = -1, lastSmear = -1;
  const col = new THREE.Color();
  const normalAt = (x, z, out) => {
    if (isWater(x, z)) return out.set(0, 1, 0);
    const e = 0.6;
    return out.set(groundAt(x - e, z) - groundAt(x + e, z), 2 * e, groundAt(x, z - e) - groundAt(x, z + e)).normalize();
  };

  // a mark on the ground: t when it lands, where, how big (sx along the way it slid, sz across), pool or drop
  function mark(t, x, z, size, pool, dirx = 0, dirz = 0, stretch = 1, grow = 0.12) {
    if (marks.length >= DCAP * 2) return;
    const n = normalAt(x, z, new THREE.Vector3());
    const rot = stretch > 1.05 ? Math.atan2(-dirz, dirx) : R(0, 6.3);       // (the plane's x along the way it slid)
    marks.push({ t, x, y: groundAt(x, z) + (isWater(x, z) ? 0.22 : 0), z, n, rot, sx: size * stretch, sz: size, pool, grow, c: col.set(pick(BLOOD)).multiplyScalar(R(0.75, 1.1)).toArray() });
  }
  // a drop flying from (x, y, z) at time t0; works out where and when it comes down, and leaves its mark there
  function drop(t0, x, y, z, vx, vy, vz, size) {
    if (drops.length >= 2400) return;
    let tau = 0, hit = 4;
    for (let k = 1; k <= 120; k++) {
      tau = k / 30;
      const e = Math.exp(-KD * tau), f = (1 - e) / KD;
      const px = x + vx * f, pz = z + vz * f, py = y + (vy + G / KD) * f - G * tau / KD;
      if (py < groundAt(px, pz)) {
        hit = tau;
        const hv = Math.hypot(vx * e, vz * e), vyy = vy * e - G / KD * (1 - e);
        const sp = Math.hypot(hv, vyy);
        mark(t0 + tau, px, pz, size * R(3, 6) + sp * 0.006, false, vx, vz, 1 + clamp(hv / Math.max(1, -vyy), 0, 2.2), 0.08);
        break;
      }
    }
    drops.push({ t0, x, y, z, vx, vy, vz, hit, size, c: col.set(pick(BLOOD)).toArray() });
  }
  // a piece of him: thrown from (x, y, z), it flies, bounces, slides and lies still (or floats); its way is kept as frames
  const FR = 30, NF = 7 * FR;
  function piece(t0, kind, x, y, z, vx, vy, vz) {
    const K = KINDS[kind];
    if (K.list.length >= CAP) return;
    const fr = new Float32Array(NF * 7), q = new THREE.Quaternion().random(), dq = new THREE.Quaternion(), w = new THREE.Vector3(R(-14, 14), R(-14, 14), R(-14, 14));
    const n = new THREE.Vector3(), v = new THREE.Vector3(vx, vy, vz), ax = new THREE.Vector3();
    let rest = false, wet = false, bled = 0;
    const DT = 1 / 60;
    for (let s = 0; s < NF * 2; s++) {
      const t = s * DT;
      if (!rest) {
        v.y -= G * DT; v.multiplyScalar(1 - 0.08 * DT);
        x += v.x * DT; y += v.y * DT; z += v.z * DT;
        const gy = groundAt(x, z);
        if (isWater(x, z) && y < gy) {
          // in the water it floats, half under, rocking
          wet = true; y = gy - K.r * 0.3; v.multiplyScalar(0.9); v.y = 0; w.multiplyScalar(0.97);
          if (v.lengthSq() < 0.05) { rest = true; }
        } else if (y - K.r * 0.5 < gy) {
          normalAt(x, z, n);
          y = gy + K.r * 0.5;
          const vn = v.dot(n);
          if (vn < 0) {
            if (vn < -2.5 && bled < 6) { bled++; mark(t0 + t, x, z, K.r * 5 + Math.min(1.2, -vn * 0.06), -vn > 7, v.x, v.z, 1.4, 0.1); for (let i = 0; i < 4; i++) drop(t0 + t, x, y + 0.1, z, v.x * 0.3 + R(-2, 2), R(1, 3.5), v.z * 0.3 + R(-2, 2), R(0.02, 0.05)); }
            v.addScaledVector(n, -1.3 * vn); v.multiplyScalar(0.6); w.multiplyScalar(0.55);
          } else v.multiplyScalar(1 - 3 * DT);
          if (v.length() < 1.2 && n.y > 0.72) rest = true;
          else if (v.length() < 0.6) rest = true;                     // (on a steep face it would slide on: let it stick)
        }
        const wl = w.length();
        if (wl > 1e-3) { dq.setFromAxisAngle(ax.copy(w).divideScalar(wl), wl * DT); q.premultiply(dq); }
        if (rest) { y = wet ? groundAt(x, z) - K.r * 0.3 : groundAt(x, z) + K.r * 0.3; if (!wet) mark(t0 + t, x, z, K.r * 4.5, false, 0, 0, 1, 1.5); }
      }
      if (s % 2 === 0) { const f = (s / 2) * 7; fr[f] = x; fr[f + 1] = y; fr[f + 2] = z; fr[f + 3] = q.x; fr[f + 4] = q.y; fr[f + 5] = q.z; fr[f + 6] = q.w; }
    }
    K.list.push({ t0, fr, c: col.set(pick(K.col)).multiplyScalar(R(0.85, 1.1)).toArray(), wet });
  }
  for (const K of KINDS) K.list = [];

  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _d = new THREE.Vector3(), _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion();

  return {
    // the body hits: t after the crash, where, its velocity, the speed it had, into water or not
    impact(t, x, y, z, vx, vy, vz, speed, wet) {
      const k = clamp((speed - 6) / 50, 0.25, 1), gy = groundAt(x, z), low = y - gy < 3;
      const hv = Math.hypot(vx, vz) || 1, ux = vx / hv, uz = vz / hv;
      // the burst of blood: a jet on along the way he came, and all round
      for (let i = 0, n = Math.round(140 + 260 * k); i < n; i++) {
        const a = R(0, 6.3), s = R(1, 13) * (0.5 + k), along = R(0, 0.5) * Math.min(hv, 60);
        drop(t + R(0, 0.06), x + R(-0.4, 0.4), y + R(0.2, 1), z + R(-0.4, 0.4), Math.cos(a) * s + ux * along, R(1, 15) * (0.4 + k), Math.sin(a) * s + uz * along, Math.random() < 0.15 ? R(0.05, 0.09) : R(0.02, 0.045));
      }
      if (low) {
        mark(t, x, z, 2.6 + 2.4 * k, true, ux, uz, 1.3, 0.35);
        for (let i = 0, n = RI(5, 9); i < n; i++) { const a = R(0, 6.3), d = R(0.8, 2.8) * (0.6 + k); mark(t + R(0, 0.08), x + Math.cos(a) * d + ux * d * 0.5, z + Math.sin(a) * d + uz * d * 0.5, R(0.6, 1.6) * (0.6 + 0.6 * k), true, Math.cos(a), Math.sin(a), R(1, 2), 0.2); }
      }
      // the insides: out and up, the faster he came the further
      KINDS.forEach((K, i) => {
        for (let j = 0, n = Math.round(K.n[0] + (K.n[1] - K.n[0]) * k); j < n; j++) {
          const a = R(0, 6.3), s = R(2, 10) * (0.4 + k);
          piece(t, i, x + R(-0.4, 0.4), Math.max(y, gy) + R(0.3, 1.0), z + R(-0.4, 0.4), Math.cos(a) * s + vx * R(0.1, 0.3), R(3, 13) * (0.5 + 0.6 * k) + (wet ? 0 : Math.abs(vy) * 0.08), Math.sin(a) * s + vz * R(0.1, 0.3));
        }
      });
      lastTrail = lastSmear = t;
    },
    // a hard bounce of the body in the tumble
    bounce(t, x, y, z, vx, vy, vz, hit) {
      const gy = groundAt(x, z);
      for (let i = 0, n = Math.min(60, 8 + hit * 1.6); i < n; i++) { const a = R(0, 6.3), s = R(0.5, 4 + hit * 0.25); drop(t, x, y + 0.3, z, Math.cos(a) * s + vx * 0.4, R(1, 3 + hit * 0.3), Math.sin(a) * s + vz * 0.4, R(0.02, 0.06)); }
      if (y - gy < 1.5) mark(t, x, z, 0.7 + Math.min(1.6, hit * 0.05), true, vx, vz, 1 + Math.min(1.5, Math.hypot(vx, vz) * 0.1), 0.25);
      if (hit > 14) piece(t, 6, x, y + 0.4, z, vx * 0.5 + R(-3, 3), R(2, 6), vz * 0.5 + R(-3, 3));
    },
    // while he tumbles he bleeds: drops, and a smear where he drags over the ground
    trail(t, x, y, z, vx, vy, vz) {
      const sp = Math.hypot(vx, vy, vz);
      if (t > 6 || sp < 1.5) return;
      if (t - lastTrail > 0.06) { lastTrail = t; for (let i = 0; i < 3; i++) drop(t, x + R(-0.3, 0.3), y + R(0, 0.4), z + R(-0.3, 0.3), vx * 0.5 + R(-1.5, 1.5), vy * 0.3 + R(0.5, 2.5), vz * 0.5 + R(-1.5, 1.5), R(0.02, 0.05)); }
      if (t - lastSmear > 0.1 && y - groundAt(x, z) < 0.7) { lastSmear = t; mark(t, x, z, R(0.45, 0.8), true, vx, vz, 1 + Math.min(2.5, Math.hypot(vx, vz) * 0.25), 0.15); }
    },
    // draw it as it is t seconds after the impact (t < 0: nothing yet)
    show(t) {
      if (t < 0) { for (const K of KINDS) K.mesh.count = 0; decals[0].count = decals[1].count = 0; dropMesh.count = 0; return; }
      let n = 0;
      for (const d of drops) {
        const tau = t - d.t0;
        if (tau < 0 || tau >= d.hit || n >= PCAP) continue;
        const e = Math.exp(-KD * tau), f = (1 - e) / KD;
        _p.set(d.x + d.vx * f, d.y + (d.vy + G / KD) * f - G * tau / KD, d.z + d.vz * f);
        _d.set(d.vx * e, d.vy * e - G / KD * (1 - e), d.vz * e);
        const sp = _d.length();
        _q.setFromUnitVectors(_up, _d.divideScalar(Math.max(sp, 1e-3)));
        _m.compose(_p, _q, _s.set(d.size, d.size * (1 + Math.min(2.5, sp * 0.08)), d.size));
        dropMesh.setMatrixAt(n, _m); dropMesh.instanceColor.setXYZ(n, d.c[0], d.c[1], d.c[2]); n++;
      }
      dropMesh.count = n; dropMesh.instanceMatrix.needsUpdate = true; dropMesh.instanceColor.needsUpdate = true;
      const cnt = [0, 0];
      marks.forEach((m, i) => {
        const tau = t - m.t, D = decals[m.pool ? 1 : 0];
        if (tau < 0 || cnt[m.pool ? 1 : 0] >= DCAP) return;
        // a splash is there at once; a pool runs on wider for a few seconds
        const s = smooth(0, m.grow, tau) * (m.pool ? 0.7 + 0.3 * smooth(0, 4, tau) : 1);
        _q.setFromUnitVectors(_up, m.n); _q2.setFromAxisAngle(_up, m.rot); _q.multiply(_q2);
        _p.set(m.x, m.y + 0.04 + 0.12 * (1 - m.n.y) + (i % 17) * 0.002, m.z);
        _m.compose(_p, _q, _s.set(m.sx * Math.max(s, 1e-3), 1, m.sz * Math.max(s, 1e-3)));
        const j = cnt[m.pool ? 1 : 0]++;
        D.setMatrixAt(j, _m); D.instanceColor.setXYZ(j, m.c[0], m.c[1], m.c[2]);
      });
      decals.forEach((D, i) => { D.count = cnt[i]; D.instanceMatrix.needsUpdate = true; D.instanceColor.needsUpdate = true; });
      for (const K of KINDS) {
        let c = 0;
        for (const p of K.list) {
          const tau = t - p.t0;
          if (tau < 0) continue;
          const u = Math.min(tau * FR, NF - 1.001), i0 = Math.floor(u), a = u - i0, f0 = i0 * 7, f1 = f0 + 7, F = p.fr;
          _p.set(F[f0] + (F[f1] - F[f0]) * a, F[f0 + 1] + (F[f1 + 1] - F[f0 + 1]) * a, F[f0 + 2] + (F[f1 + 2] - F[f0 + 2]) * a);
          if (p.wet) _p.y += Math.sin(t * 2.1 + p.t0 * 7 + c) * 0.03;
          _qa.set(F[f0 + 3], F[f0 + 4], F[f0 + 5], F[f0 + 6]); _qb.set(F[f1 + 3], F[f1 + 4], F[f1 + 5], F[f1 + 6]);
          _qa.slerp(_qb, a);
          _m.compose(_p, _qa, _s.set(1, 1, 1));
          K.mesh.setMatrixAt(c, _m); K.mesh.instanceColor.setXYZ(c, p.c[0], p.c[1], p.c[2]); c++;
        }
        K.mesh.count = c; K.mesh.instanceMatrix.needsUpdate = true; K.mesh.instanceColor.needsUpdate = true;
      }
    },
    clear() { drops = []; marks = []; for (const K of KINDS) K.list = []; lastTrail = lastSmear = -1; this.show(-1); },
  };
}
