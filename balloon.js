import * as THREE from './vendor/three.module.min.js';

// ============================================================
//  A hot-air balloon standing in the still morning air over the valley: the exit of the Landwasser map. The pilot climbs out
//  over the rim of the basket and stands on its outside, on the step of the front wall, and lets go. The balloon pilot in the
//  basket fires the burner now and then (the roar, the flame in the mouth); the basket sways a little and the whole thing rises
//  and sinks by a metre.
//  It answers like the helicopter of heli.js (group, h, climb, place, door, seat, spin, next, skip), hovering where it is put.
// ============================================================

const SIZE = 1.5;                               // drawn as large as the pilot is (see heli.js)

export function createBalloon(scene, cfg) {
  const g = new THREE.Group(), sway = new THREE.Group();
  g.add(sway);
  const lam = c => new THREE.MeshLambertMaterial({ color: c });
  const add = (geo, mat, x = 0, y = 0, z = 0, parent = sway) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; parent.add(m); return m; };

  // ---------------- the basket (origin: the middle of its rim) ----------------
  const BW = 1.25, BD = 0.95, BH = 1.12;
  const wicker = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
    x.fillStyle = '#8b6a3f'; x.fillRect(0, 0, 64, 64);
    for (let i = 0; i < 64; i += 4) for (let j = 0; j < 64; j += 8) { x.fillStyle = (i / 4 + j / 8) % 2 ? '#a07a48' : '#6e5230'; x.fillRect(j, i, 8, 3); }
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(3, 2); t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  add(new THREE.BoxGeometry(BW * 2, BH, BD * 2), new THREE.MeshLambertMaterial({ map: wicker }), 0, -BH / 2, 0);
  const leather = lam('#4a2e1b');
  for (const [w, d, x, z] of [[BW * 2 + 0.12, 0.12, 0, BD], [BW * 2 + 0.12, 0.12, 0, -BD], [0.12, BD * 2, BW, 0], [0.12, BD * 2, -BW, 0]]) add(new THREE.BoxGeometry(w, 0.14, d), leather, x, 0.02, z);
  add(new THREE.BoxGeometry(BW * 2 - 0.1, 0.08, BD * 2 - 0.1), lam('#3c2a1a'), 0, -BH + 0.05, 0);
  // the step on the front wall the pilot stands on, and the hand loop
  add(new THREE.BoxGeometry(BW * 2 - 0.1, 0.06, 0.22), leather, 0, -BH + 0.18, BD + 0.1);
  // the balloon pilot in the basket, at the burner valve
  const jacket = lam('#d9531e'), skin = lam('#d7a27f');
  add(new THREE.BoxGeometry(0.5, 0.75, 0.32), jacket, -0.55, 0.12, -0.35);
  add(new THREE.SphereGeometry(0.15, 12, 8), skin, -0.55, 0.66, -0.35);
  add(new THREE.SphereGeometry(0.16, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), lam('#2b2b2b'), -0.55, 0.7, -0.35);
  add(new THREE.BoxGeometry(0.12, 0.6, 0.12), jacket, -0.35, 0.6, -0.25).rotation.z = -0.35;          // the arm up to the valve
  // gas cylinders in the corners
  for (const [x, z] of [[0.8, -0.55], [0.8, 0.55], [-0.85, 0.5]]) add(new THREE.CylinderGeometry(0.2, 0.2, 0.9, 12), lam('#b9bcc0'), x, -0.6, z);

  // ---------------- the burner frame on its poles ----------------
  const steel = lam('#8d9196'), BY = 2.35;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const p = add(new THREE.CylinderGeometry(0.035, 0.035, BY, 6), lam('#2c2d30'), sx * 0.62, BY / 2, sz * 0.5);
    p.rotation.z = -sx * 0.1; p.rotation.x = sz * 0.08;
  }
  add(new THREE.BoxGeometry(1.5, 0.08, 1.2), steel, 0, BY, 0);
  add(new THREE.CylinderGeometry(0.3, 0.34, 0.5, 14), steel, 0.22, BY + 0.28, 0);
  add(new THREE.CylinderGeometry(0.3, 0.34, 0.5, 14), steel, -0.22, BY + 0.28, 0);
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.5, 4.2, 12, 1, true), new THREE.MeshBasicMaterial({ color: '#ffb347', transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  flame.position.set(0, BY + 2.6, 0); flame.visible = false; sway.add(flame);
  const core = new THREE.Mesh(new THREE.ConeGeometry(0.22, 2.4, 10, 1, true), new THREE.MeshBasicMaterial({ color: '#7fb8ff', transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  core.position.set(0, BY + 1.6, 0); core.visible = false; sway.add(core);

  // ---------------- the envelope ----------------
  // an inverted drop of 16 gores, red and white, a yellow band round its waist; the mouth 3 m over the burner
  const MOUTH = BY + 3.1;
  const prof = [[1.7, 0], [2.5, 1.4], [3.7, 3.3], [4.9, 5.2], [5.9, 7.1], [6.6, 9.0], [7.0, 10.8], [7.0, 12.4], [6.6, 13.9], [5.8, 15.3], [4.5, 16.5], [2.6, 17.4], [0.0, 17.75]];
  const lathe = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 32).toNonIndexed();
  lathe.computeVertexNormals();
  {
    const P = lathe.attributes.position, col = new Float32Array(P.count * 3), c = new THREE.Color();
    const pal = ['#d4161f', '#f4f1ea'];
    for (let i = 0; i < P.count; i += 3) {
      let ax = 0, az = 0, ay = 0;
      for (let k = 0; k < 3; k++) { ax += P.getX(i + k); ay += P.getY(i + k); az += P.getZ(i + k); }
      const a = Math.atan2(az, ax), gore = Math.floor(((a / (Math.PI * 2) + 1) % 1) * 16 + 0.001) % 16, y = ay / 3;
      c.set(y > 9.6 && y < 11.4 ? '#f2b705' : y < 1.2 ? '#3a3f8f' : pal[gore % 2]);
      for (let k = 0; k < 3; k++) col.set([c.r, c.g, c.b], (i + k) * 3);
    }
    lathe.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  const env = add(lathe, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), 0, MOUTH, 0);
  env.castShadow = true;
  // the load lines from the mouth to the frame
  const rope = lam('#3a3a3a');
  for (let k = 0; k < 8; k++) {
    const a = k / 8 * Math.PI * 2, top = new THREE.Vector3(Math.cos(a) * 1.7, MOUTH, Math.sin(a) * 1.7), bot = new THREE.Vector3(Math.sign(Math.cos(a)) * 0.7, BY, Math.sign(Math.sin(a) || 1) * 0.55);
    const d = top.clone().sub(bot), m = add(new THREE.CylinderGeometry(0.02, 0.02, d.length(), 4), rope, (top.x + bot.x) / 2, (top.y + bot.y) / 2, (top.z + bot.z) / 2);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  }
  g.scale.setScalar(SIZE);
  scene.add(g);

  // ---------------- hanging there ----------------
  const SEAT = new THREE.Vector3(0, -BH + 0.24, BD + 0.24);        // on the step outside the front wall, facing out
  const _q = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0), _v = new THREE.Vector3();
  let t = 0, burn = 0, next = 3;
  const home = new THREE.Vector3();
  const B = {
    kind: 'balloon', group: g, L: 1, speed: 0, peaks: [{ name: cfg.name || 'Ballon', icon: '🎈', s: 0, lead: 0 }], home: 0, h: 0, climb: 0, s: 0, burn: 0,
    set() { B.place(home.x, home.y, home.z, B.h); },
    place(x, y, z, h) {
      home.set(x, y, z); B.h = h; B.climb = 0;
      g.position.set(x, y + Math.sin(t * 0.31) * 0.9 + Math.sin(t * 0.83) * 0.25, z);
      g.rotation.set(0, h + Math.sin(t * 0.07) * 0.06, 0);
      sway.rotation.set(Math.sin(t * 0.9) * 0.012, 0, Math.sin(t * 0.71 + 1) * 0.015);
      g.updateMatrixWorld(true);
    },
    door: (v, out = 0, up = 0) => g.localToWorld(v.copy(SEAT).add(_v.set(0, up, out))),
    seat(obj, out = 1) { g.localToWorld(obj.position.copy(SEAT)); obj.quaternion.copy(g.quaternion); },
    spin(dt) {
      t += dt;
      // the burner: a blast of two or three seconds every ten or so
      next -= dt;
      if (next <= 0) { burn = 2 + Math.random() * 1.5; next = burn + 7 + Math.random() * 8; }
      burn = Math.max(0, burn - dt);
      B.burn = burn > 0 ? 1 : 0;
      flame.visible = core.visible = burn > 0;
      if (burn > 0) { const f = 0.85 + Math.random() * 0.3; flame.scale.set(f, 0.8 + Math.random() * 0.4, f); core.scale.setScalar(0.9 + Math.random() * 0.2); }
    },
    next() { return { name: B.peaks[0].name, icon: '🎈', d: 0, s: 0 }; },
    skip() { return { name: B.peaks[0].name, d: 0, s: 0 }; },
    // where the rivals stand before the start (k: 1..3): beside the pilot on the front step, the third on the right wall;
    // v: their place, out: where they let go (out and down from it). Returns their heading
    stand(k, v, out = null) {
      const p = [[0.78, BD + 0.24, 0], [-0.78, BD + 0.24, 0], [BW + 0.24, 0.35, Math.PI / 2]][(k - 1) % 3];
      g.localToWorld(v.set(p[0], -BH + 0.24, p[1]));
      if (out) g.localToWorld(out.set(p[0] + Math.sin(p[2]) * 1.2, -BH + 0.24 - 0.7, p[1] + Math.cos(p[2]) * 1.2));
      return B.h + p[2];
    },
  };
  return B;
}
