import * as THREE from './vendor/three.module.min.js';

// ============================================================
//  A helicopter flying its round over the summits: the exit of a map without a wall to jump off.
//  cfg: { speed, path: [[x, altitude, z], …] (closed), peaks: [[name, x, z, sign, seconds, altitude?], …] (the round starts before the first), lead }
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
  // (a round that passes the same place at several heights, as a climbing jump plane does: the place is found at its height)
  const sOf = (x, z, y) => { let best = 0, bd = 1e18; for (let i = 0; i < n; i++) { const d = (X[i] - x) ** 2 + (Z[i] - z) ** 2 + (y === undefined ? 0 : 4 * (Y[i] - y) ** 2); if (d < bd) { bd = d; best = i; } } return best * ds; };
  const first = sOf(cfg.peaks[0][1], cfg.peaks[0][2], cfg.peaks[0][5]);
  const fmt = v => String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, "'");
  const peaks = cfg.peaks.map(([name, x, z, icon, sec, y]) => ({ name: y === undefined ? name : `${name} · ${fmt(y)} m`, icon: icon || '▲', s: sOf(x, z, y), lead: (sec || 5) * cfg.speed })).sort((a, b) => a.s - b.s);

  // Continuous tangent at each route sample, for the airframe's pitch.
  // Leave the original flight path and exit velocity used by the courses alone.
  const pitch = new Float32Array(n);
  for (let i = 0; i < n; i++) pitch[i] = Math.atan2(Y[(i + 1) % n] - Y[(i + n - 1) % n], 2 * ds);

  const M = cfg.plane ? planeModel() : heliModel(), g = M.g;
  scene.add(g);

  // ---------------- flying ----------------
  const SEAT = M.seat, SIDE = M.side;                         // where the pilot stands; +1: out of the left side, -1: the right
  const _q = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0), _v = new THREE.Vector3();
  const heli = {
    group: g, L, speed: cfg.speed, peaks, home: (first - (cfg.lead || 450) + L) % L,
    h: 0, climb: 0, s: 0,
    // put the machine at s metres along its round, flying v m/s; lean: extra nose-down while it gathers speed
    set(s, v = cfg.speed, lean = 0, visual = false) {
      s = ((s % L) + L) % L;
      const f = s / ds, i = Math.floor(f) % n, j = (i + 1) % n, t = f - Math.floor(f), k = v / cfg.speed;
      g.position.set(X[i] + (X[j] - X[i]) * t, Y[i] + (Y[j] - Y[i]) * t, Z[i] + (Z[j] - Z[i]) * t);
      const heading = HD[i] + wrap(HD[j] - HD[i]) * t;
      const tilt = pitch[i] + (pitch[j] - pitch[i]) * t;
      if (!visual) {
        heli.s = s; heli.h = heading;
        heli.climb = Math.atan2(Y[j] - Y[i], ds);
      }
      // Physics samples keep the exact door transform. Rendering samples
      // also smooth the pitch across the 8 m route segments.
      g.rotation.set((cfg.plane ? -0.06 : 0.07 * k + lean) - (visual ? tilt : heli.climb),
        heading, (BK[i] + (BK[j] - BK[i]) * t) * k * k, 'YXZ');
      g.updateMatrix();
    },
    // put the machine in a hover at a place of its own (the parcours and the race start from one)
    place(x, y, z, h) { g.position.set(x, y, z); heli.h = h; heli.climb = 0; g.rotation.set(0, h, 0, 'YXZ'); g.updateMatrix(); },
    // where the pilot stands (out: metres further out from the skid, up: metres higher)
    door: (v, out = 0, up = 0) => g.localToWorld(v.copy(SEAT).add(_v.set(out * SIDE, up, 0))),
    // stand an object on the skid, turned outwards by `out` (1 = looking out of the side, 0 = looking ahead)
    seat(obj, out = 1) { g.localToWorld(obj.position.copy(SEAT)); obj.quaternion.copy(g.quaternion).multiply(_q.setFromAxisAngle(_up, out * 1.25 * SIDE)); },
    spin: M.spin, plane: !!cfg.plane,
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

// ---------------- the helicopter (nose towards +z, left side +x, origin in the middle of the cabin) ----------------
function heliModel() {
  const g = new THREE.Group();
  const red = new THREE.MeshLambertMaterial({ color: '#e01422' }), white = new THREE.MeshLambertMaterial({ color: '#efece4' });
  const dark = new THREE.MeshLambertMaterial({ color: '#1d2026' }), steel = new THREE.MeshLambertMaterial({ color: '#70757c' });
  const glass = new THREE.MeshPhongMaterial({ color: '#15314b', specular: '#b9cbdc', shininess: 120 });
  const add = (geo, mat, x = 0, y = 0, z = 0, shadow = true) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = shadow; m.receiveShadow = shadow; g.add(m); return m; };
  const tube = (a, b, r, mat = steel) => {
    const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b), d = vb.clone().sub(va);
    const m = add(new THREE.CylinderGeometry(r, r, d.length(), 6), mat, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    return m;
  };
  // Rounded cabin sections [z, half-width, half-height, centre height].
  // Split the skin at the glazing and paint boundaries to avoid z-fighting.
  const body = [
    [-5.62,.105,.13,.59],[-5.18,.125,.14,.57],[-4.98,.14,.15,.55],[-3.3,.23,.22,.41],
    [-2.3,.39,.37,.29],[-1.67,.68,.63,.11],[-1.15,.91,.85,.04],[-.72,1,.94,0],
    [-.64,1.01,.95,0],[.66,1.01,.96,0],[.74,1,.96,0],[1.42,.96,.92,-.03],
    [1.52,.94,.89,-.05],[1.96,.8,.72,-.14],[2.34,.54,.44,-.26],[2.52,.28,.22,-.33],[2.57,0,0,-.36]
  ];
  const N = 48, pos = [], batches = new Map();
  const power = n => Math.sign(n) * Math.abs(n) ** .72;
  body.forEach(([z,w,h,y]) => {
    for (let i = 0; i < N; i++) {
      const a = i * Math.PI * 2 / N;
      pos.push(w * power(Math.cos(a)), y + h * power(Math.sin(a)), z);
    }
  });
  for (let j = 0; j < body.length - 1; j++) for (let i = 0; i < N; i++) {
    const k = i < 12 ? i : i < 36 ? 23 - i : i - 48;
    const left = i < 12 || i >= 36;
    let mat = j < 3 ? (j === 1 ? white : red) : k < -6 ? dark : k < -3 ? white : red;
    if (j === 8 && left && k >= -5 && k < 6) mat = dark;
    else if ((j === 8 || j === 10 || j >= 12 && j <= 14) && k >= -2 && k < (j >= 12 ? 11 : 6)) mat = glass;
    if (!batches.has(mat)) batches.set(mat, []);
    const a = j*N+i, b = j*N+(i+1)%N;
    batches.get(mat).push(a,b,a+N,b,b+N,a+N);
  }
  const skin = new THREE.BufferGeometry();
  skin.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const triangles = [];
  for (const indices of batches.values()) {
    skin.addGroup(triangles.length, indices.length, skin.groups.length);
    triangles.push(...indices);
  }
  skin.setIndex(triangles); skin.computeVertexNormals();
  add(skin, [...batches.keys()]);
  const box = (w,h,d,mat,x,y,z) => add(new THREE.BoxGeometry(w,h,d), mat,x,y,z);
  const lamp = color => new THREE.MeshBasicMaterial({color});
  const ring = (r,t,mat,x,y,z) => add(new THREE.TorusGeometry(r,t,8,40).rotateY(Math.PI/2),mat,x,y,z);
  // Twin turbine pods, exhaust rims, navigation lamps and skid treads.
  for (const s of [-1,1]) {
    const x = .39*s;
    add(new THREE.SphereGeometry(1,20,12).scale(.37,.39,1.24),red,x,.92,-.53);
    add(new THREE.CylinderGeometry(.19,.23,.75,16).rotateX(Math.PI/2),steel,x,1,-1.57);
    add(new THREE.CircleGeometry(.16,16).rotateY(Math.PI),dark,x,1,-1.95);
    for (let j=0;j<5;j++) box(.05,.22,.05,dark,s*.743,.96,-.75+.1*j).rotation.x = -.24;
    box(.13,.055,1.23,dark,1.12*s,-1.46,.28);
    box(.06,.046,.24,steel,1.014*s,-.35,.92);
    box(1.12,.07,.44,white,.62*s,.51,-4.68);
    box(.075,.37,.47,red,1.16*s,.58,-4.68).rotation.x = -.35;
    add(new THREE.SphereGeometry(.065,8,6),lamp(s>0?'#ff2029':'#27ff9d'),1.16*s,.64,-4.9,false);
  }
  // Ducted tail rotor, swept fin and Swiss markings.
  ring(.7,.14,red,0,.63,-6.16);
  ring(.573,.039,dark,0,.63,-6.16);
  box(.15,1.15,.77,red,0,1.71,-6.34).rotation.x = -.32;
  box(.16,.12,.78,white,0,2.24,-6.52).rotation.x = -.32;
  box(.168,.16,.52,white,0,1.76,-6.36);
  box(.16,.52,.16,white,0,1.76,-6.36);
  box(.12,.53,.53,dark,0,-.28,-6.03).rotation.x = -.32;
  add(new THREE.SphereGeometry(.075,10,8),lamp('#ff2820'),0,2.34,-6.66,false);
  tube([0,.65,-6.16],[0,.65,-5.5],.04,dark);
  tube([0,.65,-6.16],[0,1.23,-6.16],.04,dark);
  add(new THREE.CylinderGeometry(.08,.11,.6,12),steel,0,1.45,-.2);
  add(new THREE.CylinderGeometry(.24,.24,.14,16),dark,0,1.78,-.2);
  for (const sx of [-1, 1]) {
    tube([sx * 1.12, -1.52, -1.5], [sx * 1.12, -1.52, 2.0], 0.05);                                       // skids, turned up at the front
    tube([sx * 1.12, -1.52, 2.0], [sx * 1.12, -1.3, 2.45], 0.05);
    for (const z of [1.15, -0.75]) tube([sx * 0.5, -0.8, z], [sx * 1.12, -1.5, z], 0.04);
  }
  // A short exposure over the spinning blades. Each rotor is one draw,
  // with soft trailing edges instead of bright tips jumping between frames.
  function rotorDisc(radius, blades, tip) {
    const c = document.createElement('canvas');
    c.width = c.height = tip ? 512 : 128;
    const ctx = c.getContext('2d'), r = c.width / 2;
    ctx.translate(r, r);
    const sweep = (from, to, colour, alpha) => {
      ctx.strokeStyle = colour; ctx.lineWidth = (to - from) * r;
      const arc = (start, end, opacity) => {
        ctx.globalAlpha = opacity;
        ctx.beginPath(); ctx.arc(0, 0, (from + to) * r / 2, start, end); ctx.stroke();
      };
      arc(0, Math.PI * 2, alpha * .45);
      const step = 2 * Math.PI / blades;
      for (let i = 0; i < blades; i++) {
        const angle = i * step;
        for (let j = 1; j <= 12; j++) arc(angle - step * j * .055, angle + step * j * .012, alpha / 12);
      }
    };
    sweep(.025, tip ? .95 : .99, '#101823', tip ? .39 : .38);
    if (tip) sweep(.95, .998, '#ffcf49', .46);
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide, transparent: true, depthWrite: false });
    material.forceSinglePass = true;
    return add(new THREE.CircleGeometry(radius, 64), material, 0, 0, 0, false);
  }
  const rotor = rotorDisc(5.4, 4, true);
  rotor.geometry.rotateX(-Math.PI / 2); rotor.position.set(0, 1.86, -.2);
  const tail = rotorDisc(.55, 10, false);
  tail.geometry.rotateY(Math.PI / 2); tail.position.set(0, .63, -6.16);
  add(new THREE.CylinderGeometry(.13,.13,.28,16).rotateZ(Math.PI/2),steel,0,.63,-6.16);
  g.scale.setScalar(SIZE);
  return { g, seat: new THREE.Vector3(1.12, -1.46, 0.35), side: 1, spin(dt) { rotor.rotation.y += dt * 31; tail.rotation.x += dt * 47; } };      // (the pilot on the left skid, below the open door)
}

// ---------------- the jump plane: a high-wing single turboprop of the Porter's kind, the big sliding door on its right open
// (nose towards +z, left side +x, origin in the middle of the cabin floor's height; 11 m long, 15.9 m span, drawn 1.5 x)
function planeModel() {
  const g = new THREE.Group();
  const white = new THREE.MeshLambertMaterial({ color: '#f1f0ea' }), red = new THREE.MeshLambertMaterial({ color: '#c8161e' });
  const dark = new THREE.MeshLambertMaterial({ color: '#16191d' }), steel = new THREE.MeshLambertMaterial({ color: '#7a7f86' }), black = new THREE.MeshLambertMaterial({ color: '#0b0c0e' });
  const glass = new THREE.MeshPhongMaterial({ color: '#1c2a36', specular: '#c4d4e2', shininess: 110 });
  const add = (geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; g.add(m); return m; };
  const tube = (a, b, r, mat = steel) => {
    const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b), d = vb.clone().sub(va);
    const m = add(new THREE.CylinderGeometry(r, r, d.length(), 6), mat, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    return m;
  };
  // the fuselage: rounded boxes lofted from the tail to the spinner [z, width, height, centre height]
  const SEC = [[-5.75, 0.1, 0.42, 0.42], [-4.6, 0.36, 0.66, 0.3], [-3.2, 0.72, 0.98, 0.18], [-1.7, 1.16, 1.42, 0.04], [-0.6, 1.26, 1.56, 0], [1.6, 1.26, 1.56, 0],
    [2.35, 1.2, 1.42, -0.06], [2.9, 1.04, 1.06, -0.2], [3.9, 0.9, 0.92, -0.22], [4.9, 0.74, 0.76, -0.22], [5.35, 0.5, 0.52, -0.22]];
  const RING = 20, pos = [], idx = [];
  const shape = a => { const c = Math.cos(a), s = Math.sin(a), p = 0.28; return [Math.sign(c) * Math.pow(Math.abs(c), p), Math.sign(s) * Math.pow(Math.abs(s), p)]; };
  SEC.forEach(([z, w, h, yc], i) => {
    for (let k = 0; k < RING; k++) { const [u, v] = shape(k / RING * Math.PI * 2); pos.push(u * w / 2, yc + v * h / 2, z); }
    if (i < SEC.length - 1) for (let k = 0; k < RING; k++) { const a = i * RING + k, b = i * RING + (k + 1) % RING, c = a + RING, d = b + RING; idx.push(a, b, c, b, d, c); }
  });
  let fg = new THREE.BufferGeometry(); fg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); fg.setIndex(idx); fg.computeVertexNormals();
  add(fg, white);
  // a red band along each side, the cowling's dark exhaust stacks, the windows
  for (const sx of [-1, 1]) {
    add(new THREE.BoxGeometry(0.02, 0.16, 6.6), red, sx * 0.635, -0.22, -0.6);
    add(new THREE.BoxGeometry(0.03, 0.14, 0.32), black, sx * 0.47, -0.3, 3.2);
    add(new THREE.BoxGeometry(0.02, 0.5, 0.62), glass, sx * 0.635, 0.36, 2.0);                          // cockpit side windows
    if (sx > 0) for (const z of [-0.3, 0.6]) add(new THREE.BoxGeometry(0.02, 0.42, 0.6), glass, sx * 0.635, 0.36, z);
  }
  add(new THREE.BoxGeometry(1.0, 0.5, 0.05), glass, 0, 0.42, 2.62).rotation.x = -0.75;                    // the windscreen
  // the door on the right: the dark opening, the door slid back along the fuselage, a step below it
  add(new THREE.BoxGeometry(0.04, 1.24, 1.5), dark, -0.62, 0.02, 0.15);
  add(new THREE.BoxGeometry(0.03, 1.2, 1.46), white, -0.68, 0.03, -1.3);
  add(new THREE.BoxGeometry(0.03, 0.12, 1.46), red, -0.69, -0.22, -1.3);
  add(new THREE.BoxGeometry(0.34, 0.05, 0.5), steel, -0.8, -0.72, 0.15);
  tube([-0.62, -0.62, 0.15], [-0.94, -0.72, 0.15], 0.025);
  // the wing on top of the cabin, its struts, the tail
  const wing = new THREE.BoxGeometry(15.9, 0.17, 1.9); wing.translate(0, 0, 0);
  add(wing, white, 0, 0.86, 1.15);
  for (const sx of [-1, 1]) {
    add(new THREE.BoxGeometry(0.9, 0.18, 1.92), red, sx * 7.5, 0.86, 1.15);                             // red tips
    tube([sx * 0.6, -0.5, 1.5], [sx * 3.3, 0.78, 1.6], 0.045, white);                                   // struts
    tube([sx * 0.6, -0.5, 1.0], [sx * 3.3, 0.78, 0.7], 0.035, white);
    // main gear: legs splayed out to the wheels
    tube([sx * 0.55, -0.7, 2.1], [sx * 1.45, -1.48, 2.3], 0.06, steel);
    const wh = add(new THREE.CylinderGeometry(0.34, 0.34, 0.2, 14).rotateZ(Math.PI / 2), black, sx * 1.5, -1.5, 2.3);
    void wh;
  }
  add(new THREE.BoxGeometry(5.1, 0.1, 1.1), white, 0, 0.46, -5.05);                                      // tailplane
  for (const sx of [-1, 1]) add(new THREE.BoxGeometry(0.5, 0.11, 1.12), red, sx * 2.3, 0.46, -5.05);
  const fin = new THREE.BufferGeometry();
  fin.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.5, -4.2, 0, 0.5, -5.8, 0, 2.15, -5.75, 0, 2.15, -5.1], 3)); fin.setIndex([0, 1, 2, 0, 2, 3]); fin.computeVertexNormals();
  const finM = new THREE.MeshLambertMaterial({ color: '#f1f0ea', side: THREE.DoubleSide });
  add(fin, finM);
  const finTip = new THREE.BufferGeometry();
  finTip.setAttribute('position', new THREE.Float32BufferAttribute([0, 1.65, -5.77, 0, 2.16, -5.75, 0, 2.16, -5.1, 0, 1.65, -4.86], 3)); finTip.setIndex([0, 1, 2, 0, 2, 3]); finTip.computeVertexNormals();
  add(finTip, new THREE.MeshLambertMaterial({ color: '#c8161e', side: THREE.DoubleSide }));
  tube([0, -0.15, -5.3], [0, -0.42, -5.6], 0.04);                                                       // tail wheel
  add(new THREE.CylinderGeometry(0.12, 0.12, 0.08, 10).rotateZ(Math.PI / 2), black, 0, -0.45, -5.6);
  // spinner and a three-bladed propeller
  add(new THREE.ConeGeometry(0.26, 0.5, 14).rotateX(Math.PI / 2), white, 0, -0.22, 5.6);
  const prop = new THREE.Group(); prop.position.set(0, -0.22, 5.42);
  const bladeM = new THREE.MeshBasicMaterial({ color: '#15171a', transparent: true, opacity: 0.6, depthWrite: false });
  for (let k = 0; k < 3; k++) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.28, 0.03).translate(0, 0.66, 0), bladeM); b.rotation.z = k * Math.PI * 2 / 3; prop.add(b); }
  prop.add(new THREE.Mesh(new THREE.CircleGeometry(1.32, 36), new THREE.MeshBasicMaterial({ color: '#15171a', transparent: true, opacity: 0.08, depthWrite: false, side: THREE.DoubleSide })));
  g.add(prop);
  g.scale.setScalar(SIZE);
  // the pilot stands on the step in the open door, holding on, his back to the wing strut
  return { g, seat: new THREE.Vector3(-0.86, -0.7, 0.2), side: -1, spin(dt) { prop.rotation.z += dt * 38; } };
}
