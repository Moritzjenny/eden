import * as THREE from './vendor/three.module.min.js';

// ============================================================
//  A helicopter flying its round over the summits: the exit of a map without a wall to jump off.
//  cfg: { speed, path: [[x, altitude, z], …] (closed), peaks: [[name, x, z, sign, seconds], …] (the round starts before the first), lead }
// ============================================================

const G = 9.81, STEP = 8;                       // the round is tabulated every 8 m
const SIZE = 1.5;                               // the pilot is drawn larger than life for the camera: so is the machine
const wrap = a => a - Math.round(a / (Math.PI * 2)) * Math.PI * 2;

export function createHeli(scene, cfg) {
  // ---------------- the round ----------------
  const curve = new THREE.CatmullRomCurve3(cfg.path.map(p => new THREE.Vector3(p[0], p[1], p[2])), true, 'centripetal');
  curve.arcLengthDivisions = 3000;
  let n = Math.ceil(curve.getLength() / STEP);
  let pts = curve.getSpacedPoints(n).slice(0, n);
  // round the corners off: at this speed a helicopter does not turn tighter than about 400 m
  for (let pass = 0; pass < 3; pass++) {
    const R = 16, q = [];
    for (let i = 0; i < n; i++) {
      const s = new THREE.Vector3();
      for (let k = -R; k <= R; k++) s.add(pts[(i + k + n) % n]);
      q.push(s.multiplyScalar(1 / (2 * R + 1)));
    }
    pts = q;
  }
  // ... and space the points evenly again
  {
    const cum = [0];
    for (let i = 0; i < n; i++) cum.push(cum[i] + pts[i].distanceTo(pts[(i + 1) % n]));
    const L0 = cum[n], m = Math.ceil(L0 / STEP), q = [];
    for (let i = 0, j = 0; i < m; i++) {
      const s = i / m * L0;
      while (cum[j + 1] < s) j++;
      q.push(pts[j].clone().lerp(pts[(j + 1) % n], (s - cum[j]) / (cum[j + 1] - cum[j])));
    }
    pts = q; n = m;
  }
  let L = 0;
  for (let i = 0; i < n; i++) L += pts[i].distanceTo(pts[(i + 1) % n]);
  const ds = L / n;
  const X = new Float32Array(n), Y = new Float32Array(n), Z = new Float32Array(n), HD = new Float32Array(n), BK = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
    X[i] = pts[i].x; Y[i] = pts[i].y; Z[i] = pts[i].z; HD[i] = Math.atan2(b.x - a.x, b.z - a.z);
  }
  {
    // bank of a coordinated turn (positive = right wing down, as for the pilot), eased over ~200 m
    const raw = new Float32Array(n);
    for (let i = 0; i < n; i++) raw[i] = -Math.atan(cfg.speed * cfg.speed * wrap(HD[(i + 1) % n] - HD[(i - 1 + n) % n]) / (2 * ds) / G);
    for (let i = 0; i < n; i++) { let s = 0; for (let k = -12; k <= 12; k++) s += raw[(i + k + n) % n]; BK[i] = Math.max(-0.8, Math.min(0.8, s / 25)); }
  }
  const sOf = (x, z) => { let best = 0, bd = 1e18; for (let i = 0; i < n; i++) { const d = (X[i] - x) ** 2 + (Z[i] - z) ** 2; if (d < bd) { bd = d; best = i; } } return best * ds; };
  const first = sOf(cfg.peaks[0][1], cfg.peaks[0][2]);
  const peaks = cfg.peaks.map(([name, x, z, icon, sec]) => ({ name, icon: icon || '▲', s: sOf(x, z), lead: (sec || 5) * cfg.speed })).sort((a, b) => a.s - b.s);

  // ---------------- the machine (nose towards +z, left side +x, origin in the middle of the cabin) ----------------
  const g = new THREE.Group();
  const red = new THREE.MeshLambertMaterial({ color: '#c4161d' }), white = new THREE.MeshLambertMaterial({ color: '#efece4' });
  const dark = new THREE.MeshLambertMaterial({ color: '#1d2026' }), steel = new THREE.MeshLambertMaterial({ color: '#70757c' });
  const glass = new THREE.MeshPhongMaterial({ color: '#22313f', specular: '#b9cbdc', shininess: 120 });
  const add = (geo, mat, x = 0, y = 0, z = 0, shadow = true) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = shadow; m.receiveShadow = shadow; g.add(m); return m; };
  const tube = (a, b, r, mat = steel) => {
    const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b), d = vb.clone().sub(va);
    const m = add(new THREE.CylinderGeometry(r, r, d.length(), 6), mat, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    return m;
  };
  const CAB = [1.0, 0.98, 2.05], CZ = 0.35;      // the cabin: an egg 2 m wide, 4.1 m long
  const shell = (k, ...seg) => new THREE.SphereGeometry(1, 24, 16, ...seg).scale(CAB[0] * k, CAB[1] * k, CAB[2] * k);
  add(shell(1), red, 0, 0, CZ);
  add(shell(1.006, 0, Math.PI * 2, 1.95, 1.2), white, 0, 0, CZ, false);                                   // white belly
  add(new THREE.SphereGeometry(1, 24, 12, 0, Math.PI * 2, 0, 1.22).rotateX(Math.PI / 2 - 0.3).scale(CAB[0] * 1.012, CAB[1] * 1.012, CAB[2] * 1.012), glass, 0, 0, CZ, false);   // the bubble
  add(shell(1.014, Math.PI - 0.42, 0.95, 0.82, 1.3), dark, 0, 0, CZ, false);                             // the open door on the left
  add(shell(1.014, -0.34, 0.62, 0.82, 0.72), glass, 0, 0, CZ, false);                                    // window on the right
  add(new THREE.SphereGeometry(1, 16, 10).scale(0.6, 0.42, 1.5), red, 0, 0.86, -0.5);                    // engine cowling
  add(new THREE.CylinderGeometry(0.12, 0.3, 4.9, 10).rotateX(-Math.PI / 2), white, 0, 0.45, -3.7);       // tail boom
  add(new THREE.BoxGeometry(0.07, 1.25, 0.62), red, 0, 0.98, -6.0).rotation.x = -0.4;                     // fin
  add(new THREE.BoxGeometry(0.07, 0.65, 0.55), red, 0, 0.1, -5.85).rotation.x = 0.35;
  add(new THREE.BoxGeometry(2.0, 0.06, 0.42), red, 0, 0.5, -4.9);                                        // stabiliser
  add(new THREE.CylinderGeometry(0.08, 0.11, 0.6, 8), steel, 0, 1.45, -0.2);                             // mast
  add(new THREE.CylinderGeometry(0.2, 0.2, 0.14, 10), dark, 0, 1.78, -0.2);
  for (const sx of [-1, 1]) {
    tube([sx * 1.12, -1.52, -1.5], [sx * 1.12, -1.52, 2.0], 0.05);                                       // skids, turned up at the front
    tube([sx * 1.12, -1.52, 2.0], [sx * 1.12, -1.3, 2.45], 0.05);
    for (const z of [1.15, -0.75]) tube([sx * 0.5, -0.8, z], [sx * 1.12, -1.5, z], 0.04);
  }
  const blade = new THREE.MeshBasicMaterial({ color: '#15171a', transparent: true, opacity: 0.55, depthWrite: false });
  const haze = new THREE.MeshBasicMaterial({ color: '#15171a', transparent: true, opacity: 0.09, depthWrite: false, side: THREE.DoubleSide });
  const rotor = new THREE.Group(); rotor.position.set(0, 1.86, -0.2);
  for (let k = 0; k < 3; k++) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.035, 5.25).translate(0, 0, 2.75), blade); b.rotation.y = k * Math.PI * 2 / 3; rotor.add(b); }
  rotor.add(new THREE.Mesh(new THREE.CircleGeometry(5.4, 40).rotateX(-Math.PI / 2), haze));
  g.add(rotor);
  const tail = new THREE.Group(); tail.position.set(-0.2, 0.8, -6.1);
  tail.add(new THREE.Mesh(new THREE.BoxGeometry(0.03, 1.8, 0.14), blade), new THREE.Mesh(new THREE.CircleGeometry(0.9, 20).rotateY(Math.PI / 2), haze));
  g.add(tail);
  g.scale.setScalar(SIZE);
  scene.add(g);

  // ---------------- flying ----------------
  const SEAT = new THREE.Vector3(1.12, -1.46, 0.35);          // on the left skid, below the open door
  const _q = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0), _v = new THREE.Vector3();
  const heli = {
    group: g, L, speed: cfg.speed, peaks, home: (first - (cfg.lead || 450) + L) % L,
    h: 0, climb: 0, s: 0,
    // put the machine at s metres along its round, flying v m/s; lean: extra nose-down while it gathers speed
    set(s, v = cfg.speed, lean = 0) {
      s = ((s % L) + L) % L; heli.s = s;
      const f = s / ds, i = Math.floor(f) % n, j = (i + 1) % n, t = f - Math.floor(f), k = v / cfg.speed;
      g.position.set(X[i] + (X[j] - X[i]) * t, Y[i] + (Y[j] - Y[i]) * t, Z[i] + (Z[j] - Z[i]) * t);
      heli.h = HD[i] + wrap(HD[j] - HD[i]) * t;
      heli.climb = Math.atan2(Y[j] - Y[i], ds);
      g.rotation.set(0.07 * k + lean - heli.climb, heli.h, (BK[i] + (BK[j] - BK[i]) * t) * k * k, 'YXZ');
      g.updateMatrixWorld(true);
    },
    // put the machine in a hover at a place of its own (the parcours and the race start from one)
    place(x, y, z, h) { g.position.set(x, y, z); heli.h = h; heli.climb = 0; g.rotation.set(0, h, 0, 'YXZ'); g.updateMatrixWorld(true); },
    // where the pilot stands (out: metres further out from the skid, up: metres higher)
    door: (v, out = 0, up = 0) => g.localToWorld(v.copy(SEAT).add(_v.set(out, up, 0))),
    // stand an object on the skid, turned outwards by `out` (1 = looking out of the side, 0 = looking ahead)
    seat(obj, out = 1) { g.localToWorld(obj.position.copy(SEAT)); obj.quaternion.copy(g.quaternion).multiply(_q.setFromAxisAngle(_up, out * 1.25)); },
    spin(dt) { rotor.rotation.y += dt * 31; tail.rotation.x += dt * 47; },
    // the next summit ahead of s: { name, d: metres to go }
    next(s) {
      s = ((s % L) + L) % L;
      let best = null;
      for (const p of peaks) { const d = (p.s - s + L) % L; if (!best || d < best.d) best = { name: p.name, icon: p.icon, d, s: p.s }; }
      return best;
    },
    // where the skip button takes the machine from s: a little before the next named place ({ name, s })
    skip(s) {
      let best = null;
      for (const p of peaks) { const d = (((p.s - p.lead - s - 30) % L) + L) % L; if (!best || d < best.d) best = { name: p.name, d, s: (p.s - p.lead + L) % L }; }
      return best;
    },
  };
  heli.set(heli.home, 0);
  return heli;
}
