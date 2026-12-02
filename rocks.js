import * as THREE from './vendor/three.module.min.js';
import { clamp, lerp, smooth, rng } from './util.js';
import { addChunked } from './geom.js';

// Rock dressing and rock features:
//  - craggy, layered rock blocks covering every steep wall (canyon walls, cliff bands, coast, outcrops)
//  - overhanging slabs at the rims (you can fly underneath, but not through)
//  - a rock garden of towers, natural arches over the abyss and the left canyon,
//    a rock roof over the slot section of the main ravine, chock stones wedged between canyon walls

function rockGeo(R, layers, inset = 0.1, seg = 1) {
  const g = new THREE.BoxGeometry(1, 1, 1, seg, layers, seg);
  const p = g.attributes.position, seen = new Map();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const key = x.toFixed(3) + ',' + y.toFixed(3) + ',' + z.toFixed(3);
    if (!seen.has(key)) {
      const layer = Math.round((y + 0.5) * layers);
      const k = 1 + (layer % 2 ? inset : -inset * 0.4) + (R() - 0.5) * 0.16;
      const top = y > 0.49 ? (R() - 0.3) * 0.12 : 0;
      seen.set(key, [x * k + (R() - 0.5) * 0.08, y + (Math.abs(y) < 0.49 ? (R() - 0.5) * 0.05 : 0) + top, z * (k + (R() - 0.5) * 0.12)]);
    }
    const o = seen.get(key);
    p.setXYZ(i, o[0], o[1], o[2]);
  }
  const ng = g.toNonIndexed();
  ng.computeVertexNormals();
  return ng;
}

export function buildRocks(W) {
  const R = rng(8080);
  const GEO = { block: rockGeo(R, 3), block2: rockGeo(R, 4, 0.14), slab: rockGeo(R, 2, 0.06), column: rockGeo(R, 8, 0.12, 2) };
  const items = { block: [], block2: [], slab: [], column: [] };
  const q = new THREE.Quaternion(), e = new THREE.Euler(), sv = new THREE.Vector3(), pv = new THREE.Vector3();
  const TINTS = ['#d8dade', '#cfd2d6', '#c9c6c0', '#dfe0e2', '#bfc3c8'], SNOWY = new THREE.Color(1.5, 1.56, 1.68);
  const put = (kind, x, y, z, sx, sy, sz, yaw, tilt = 0.08) => {
    const m = new THREE.Matrix4().compose(pv.set(x, y, z), q.setFromEuler(e.set((R() - 0.5) * tilt, yaw, (R() - 0.5) * tilt)), sv.set(sx, sy, sz));
    const c = new THREE.Color(R.pick(TINTS)).multiplyScalar(R.range(0.85, 1.05));
    if (!W.CITY && y > 1030) c.lerp(SNOWY, smooth(1030, 1090, y) * (0.75 + 0.25 * Math.abs(Math.sin(x * 12.9898 + z * 78.233))));      // snowed-in rock above the snow line
    items[kind].push({ x, z, m, c });
  };
  const { NX, NZ, X0, Z0, CS, HF } = W, N1 = NX + 1;
  // nearest canyon centre line point (main ravine or one of the cuts) with its floor half width
  const canyonCentre = (x, z) => {
    let best = null;
    if (z > W.RZ0 && z < W.RZ1) { const rx = W.ravineX(z); if (Math.abs(x - rx) < 70) { const slot = z > W.SLOT[0] && z < W.SLOT[1]; best = { x: rx, z, fw: slot ? 6 : 11, floor: W.groundH(rx, z), d: Math.abs(x - rx) }; } }
    const c = W.cutNear(x, z);
    if (c && c.d < c.s.rw && (!best || c.d < best.d)) best = { x: c.s.x, z: c.s.z, fw: c.s.fw, floor: c.s.f, d: c.d };
    return best;
  };
  let walls = 0, overhangs = 0;

  // ---------- dress the steep walls ----------
  for (let iz = 0; iz < NZ; iz++) for (let ix = 0; ix < NX; ix++) {
    const k = iz * N1 + ix;
    const a = HF[k], b = HF[k + 1], c = HF[k + N1], d = HF[k + N1 + 1];
    const hi = Math.max(a, b, c, d), lo = Math.min(a, b, c, d), drop = hi - lo;
    if (drop < 11) continue;
    const x = X0 + (ix + 0.5) * CS, z = Z0 + (iz + 0.5) * CS;
    if (W.roadDist(x, z) < 11 || Math.hypot(x, z) < 40) continue;
    if (Math.abs(x - W.TX) < 70 && Math.abs(z - W.TZ) < 55) continue;
    if (R() > (drop > 30 ? 0.3 : drop > 18 ? 0.17 : 0.08) * (W.CITY && !W.inCanyon(x, z, 30) ? 0.3 : 1)) continue;   // (city: the hills are wooded, the rock shows in the canyons)
    const gx = ((b - a) + (d - c)) / (2 * CS), gz = ((c - a) + (d - b)) / (2 * CS), g = Math.hypot(gx, gz) || 1;
    const ox = -gx / g, oz = -gz / g, yaw = Math.atan2(ox, oz);
    const hc = (a + b + c + d) / 4;
    const n = Math.max(1, Math.round(drop / 15));
    for (let s = 0; s < n; s++) {
      const y = lo + (s + 0.5 + (R() - 0.5) * 0.4) * drop / n;
      const off = clamp((hc - y) / g, -CS * 0.65, CS * 0.65);
      const size = R.range(9, 15) * (drop > 45 ? 1.25 : 1);
      let px = x + ox * (off - size * 0.3), pz = z + oz * (off - size * 0.3);
      // keep the canyon floors passable: push low blocks back against the wall
      const cc = canyonCentre(px, pz);
      if (cc && y < cc.floor + 25) {
        const dx = px - cc.x, dz = pz - cc.z, dc = Math.hypot(dx, dz) || 1, need = cc.fw + 3 + size * 0.45;
        if (dc < need) { px = cc.x + dx / dc * need; pz = cc.z + dz / dc * need; }
      }
      put(R() < 0.5 ? 'block' : 'block2', px, y, pz, size * R.range(1.2, 1.7), size * R.range(0.75, 1.05), size * R.range(0.7, 1.0), yaw);
      W.addOb(px, pz, size * 0.4, y + size * 0.45, 'Felswand');
      walls++;
    }
    // overhanging slab at the rim, only where it really sticks out over a drop
    if (drop > 22 && R() < 0.3) {
      const off = clamp((hc - hi) / g, -CS, CS);
      const L = R.range(10, 20), Wd = R.range(10, 22), T = R.range(3, 6);
      const cx = x + ox * (off + L * 0.5 - 3), cz = z + oz * (off + L * 0.5 - 3), cy = hi - T * 0.5 + R.range(-1.5, 1);
      const below = W.groundH(x + ox * (off + L * 0.75), z + oz * (off + L * 0.75));
      const tipX = x + ox * (off + L - 3), tipZ = z + oz * (off + L - 3), cc = canyonCentre(tipX, tipZ);
      const blocksLine = cc && Math.hypot(tipX - cc.x, tipZ - cc.z) < cc.fw + 9 && cy < cc.floor + 70;
      if (!blocksLine && cy - T / 2 - below > 12 && W.roadDist(cx, cz) > 16) {
        put('slab', cx, cy, cz, Wd, T, L, yaw, 0.05);
        W.addBox(cx, cy, cz, Wd / 2, T / 2, L / 2, yaw, 'Felsvorsprung');
        overhangs++;
      }
    }
  }

  // ---------- rock garden: towers on the upper right slope, a few more on the left ----------
  const towers = [];
  const towerZone = [
    { n: 18, x0: 170, x1: 640, z0: 160, z1: 620 },
    { n: 10, x0: -330, x1: -140, z0: 860, z1: 1260 },
    { n: 7, x0: 140, x1: 330, z0: 1150, z1: 1500 },
  ];
  for (const zone of towerZone) {
    for (let t = 0, made = 0; made < zone.n && t < 600; t++) {
      const z = R.range(zone.z0, zone.z1), x = W.meander(z) + W.SGN * R.range(zone.x0, zone.x1);
      if (W.inCanyon(x, z, 14) || W.roadDist(x, z) < 22 || W.slopeAt(x, z) > 0.9) continue;
      if (towers.some(o => Math.hypot(o.x - x, o.z - z) < 45)) continue;
      const r = R.range(5, 11), h = R.range(26, 82), y = W.groundH(x, z) - 3;
      put('column', x, y + h / 2, z, r * 2, h, r * R.range(1.6, 2.2), R() * Math.PI, 0.06);
      put('block', x + R.range(-2, 2), y + h + 1.5, z + R.range(-2, 2), r * 2.4, 4, r * 2.2, R() * Math.PI, 0.1);   // cap
      W.addOb(x, z, r * 0.95, y + h + 3, 'Felsturm');
      towers.push({ x, z, h });
      made++;
    }
  }

  // ---------- helpers along a canyon ----------
  const canyonFrame = (cut, t) => {
    const S = cut.S, i = clamp(Math.round(t * (S.length - 1)), 2, S.length - 3), s = S[i];
    let tx = S[i + 2].x - S[i - 2].x, tz = S[i + 2].z - S[i - 2].z; const l = Math.hypot(tx, tz); tx /= l; tz /= l;
    return { s, tx, tz, ax: tz, az: -tx };      // a: across the canyon
  };
  const gates = [];
  // natural arch spanning a canyon
  const arch = (cut, t, label) => {
    const { s, ax, az } = canyonFrame(cut, t);
    const span = s.rw + 8;
    const rimL = W.h0(s.x - ax * (s.rw + 4), s.z - az * (s.rw + 4)), rimR = W.h0(s.x + ax * (s.rw + 4), s.z + az * (s.rw + 4));
    const topY = Math.max(rimL, rimR) + 4, TH = 9;
    const rot = Math.atan2(-az, ax);
    for (let k = -3; k <= 3; k++) {
      const u = k / 3.5 * span;
      put('slab', s.x + ax * u, topY - Math.abs(k) * 0.8, s.z + az * u, span / 3, TH * R.range(0.9, 1.2), 13, rot, 0.06);
    }
    for (const sd of [-1, 1]) {
      const lx = s.x + ax * sd * (span - 3), lz = s.z + az * sd * (span - 3), gy = W.groundH(lx, lz);
      put('column', lx, (gy + topY) / 2 - 2, lz, 12, topY - gy + 6, 14, rot, 0.04);
    }
    W.addBox(s.x, topY, s.z, span, TH / 2 + 0.5, 6.5, rot, 'Felsbogen');
    W.addGate(s.x, s.z, rot, s.rw, s.f - 6, topY - TH / 2 - 1, label, 450);
  };
  // chock stone wedged between the walls, about half way down
  const chock = (cut, t) => {
    const { s, ax, az } = canyonFrame(cut, t);
    const rim = W.h0(s.x, s.z), y = Math.min(s.f + Math.max(22, (rim - s.f) * 0.45), rim - 3);
    let hw = 4; while (hw < s.rw && W.groundH(s.x + ax * hw, s.z + az * hw) < y + 2) hw += 1.5;   // wall to wall at that height
    const rot = Math.atan2(-az, ax);
    put('block2', s.x, y, s.z, hw * 2 + 5, 11, 12, rot, 0.15);
    W.addBox(s.x, y, s.z, hw + 2, 5.5, 6, rot, 'Klemmblock');
    W.addGate(s.x, s.z, rot, hw, s.f - 4, y - 5.5, 'UNTER DEM KLEMMBLOCK!', 300);
  };
  const byName = n => W.CUTS.find(c => c.name === n);
  arch(byName('Riss'), 0.42, 'UNTER DEM FELSBOGEN!');
  arch(byName('Linker Canyon'), 0.58, 'UNTER DEM FELSBOGEN!');
  chock(byName('Linker Canyon'), 0.32);
  chock(byName('Riss'), 0.7);
  chock(byName('Seitenschlucht'), 0.55);

  // ---------- rock roof over the slot of the main ravine ----------
  {
    const z = W.ROOF_Z, x = W.ravineX(z);
    let tx = W.ravineX(z + 6) - W.ravineX(z - 6), tz = 12; const l = Math.hypot(tx, tz); tx /= l; tz /= l;
    const ax = tz, az = -tx, rot = Math.atan2(-az, ax);
    const floor = W.groundH(x, z), rim = W.h0(x, z);
    const roofY = Math.max(floor + 38, rim - 6), TH = 7, cover = 24;   // reaches from the left rim over most of the slot
    for (let k = 0; k < 4; k++) {
      const u = -cover + k * 11;
      put('slab', x + ax * u, roofY + R.range(-1, 1), z + az * u, 14, TH, 30, rot, 0.05);
    }
    const cu = -cover + 16;
    W.addBox(x + ax * cu, roofY, z + az * cu, 22, TH / 2 + 0.5, 15, rot, 'Felsdach');
    W.addGate(x, z, rot, 12, floor - 5, roofY - TH / 2 - 1, 'UNTER DEM FELSDACH!', 350);
  }

  // ---------- sea stacks off the cliffs ----------
  let stacks = 0;
  if (!W.CITY) for (const [x, off, r, h] of [[-860, 120, 12, 66], [-470, 95, 15, 84], [-400, 190, 9, 48], [-60, 230, 10, 56], [330, 100, 16, 98], [410, 185, 11, 62], [500, 290, 8, 40], [880, 140, 13, 76], [960, 230, 9, 44]]) {
    const z = W.coastZ(x) + 55 + off, y0 = W.SEA_Y - 10, H = h + 10;
    put('column', x, y0 + H / 2, z, r * 2, H, r * R.range(1.6, 2.1), R() * Math.PI, 0.05);
    put('block', x + R.range(-1.5, 1.5), y0 + H + 1.5, z + R.range(-1.5, 1.5), r * 2.3, 4, r * 2.1, R() * Math.PI, 0.1);
    for (let k = 0; k < 3; k++) { const a = R() * 6.28, d = r * R.range(1.2, 2.2), s = r * R.range(0.5, 0.9); put('block2', x + Math.sin(a) * d, W.SEA_Y + s * 0.2, z + Math.cos(a) * d, s * 1.6, s, s * 1.3, R() * Math.PI, 0.3); }
    W.addOb(x, z, r * 1.05, W.SEA_Y + h + 4, 'Felsnadel');
    stacks++;
  }

  // ---------- meshes ----------
  for (const kind of Object.keys(items)) if (items[kind].length) addChunked(W.scene, items[kind], GEO[kind], W.mats.rock, { cast: true, chunk: 420 });
  W.rockStats = { walls, overhangs, towers: towers.length, total: Object.values(items).reduce((s, l) => s + l.length, 0) };
}
