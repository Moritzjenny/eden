import * as THREE from './vendor/three.module.min.js';
import { clamp, lerp, rng } from './util.js';
import { Soup, beam, mergeColored } from './geom.js';

// Telephone poles along the pass road and a high-voltage line with lattice pylons across the slope.
export function buildLines(W) {
  const R = rng(6161);
  const wires = W.wires;
  let lid = 0;
  const span = (a, b, arms, sag, id, i) => {
    for (const [off, h] of arms) {
      const ax = a.x + Math.cos(a.rot) * off, az = a.z - Math.sin(a.rot) * off;
      const bx = b.x + Math.cos(b.rot) * off, bz = b.z - Math.sin(b.rot) * off;
      wires.push({ ax, az, ay: a.y + h, bx, bz, by: b.y + h, sag, key: 'w' + id + '_' + i,
        minx: Math.min(ax, bx), maxx: Math.max(ax, bx), minz: Math.min(az, bz), maxz: Math.max(az, bz) });
    }
  };

  // ---------------- telephone poles beside the pass road ----------------
  const poles = [];
  {
    const P = W.road.pts;
    let run = [], id = lid++;
    const flush = () => { for (let i = 0; i < run.length - 1; i++) span(run[i], run[i + 1], [[-0.75, 8.3], [0.75, 8.3]], 0.8, id, i); run = []; id = lid++; };
    for (let i = 4; i < P.length - 4; i += 8) {
      const p = P[i];
      if (p.bridge || p.z > W.town.zMain - 50 || p.z < 480) { flush(); continue; }
      const a = P[i - 2], b = P[i + 2];
      let tx = b.x - a.x, tz = b.z - a.z; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
      // uphill side
      const up = W.groundH(p.x + tz * 12, p.z - tx * 12) > W.groundH(p.x - tz * 12, p.z + tx * 12) ? 1 : -1;
      const x = p.x + tz * up * 8.6, z = p.z - tx * up * 8.6;
      if (W.isWater(x, z) || W.ravDist(x, z) < 25) { flush(); continue; }
      const last = run[run.length - 1];
      if (last && Math.hypot(last.x - x, last.z - z) > 70) flush();
      const pole = { x, z, y: W.groundH(x, z), rot: Math.atan2(tx, tz) };
      poles.push(pole); run.push(pole);
      W.addOb(x, z, 0.5, pole.y + 9, 'Mast');
    }
    flush();
    const g = mergeColored([
      [new THREE.CylinderGeometry(0.13, 0.2, 9.4, 7).translate(0, 4.7, 0), '#6b4a2e'],
      [new THREE.BoxGeometry(2.1, 0.13, 0.13).translate(0, 8.2, 0), '#5a3e26'],
      [new THREE.CylinderGeometry(0.05, 0.05, 0.25, 5).translate(-0.75, 8.4, 0), '#e8e8e8'],
      [new THREE.CylinderGeometry(0.05, 0.05, 0.25, 5).translate(0.75, 8.4, 0), '#e8e8e8'],
    ]);
    const m = new THREE.InstancedMesh(g, new THREE.MeshLambertMaterial({ vertexColors: true }), poles.length);
    poles.forEach((p, i) => m.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y - 0.3, p.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, p.rot, 0)), new THREE.Vector3(1, 1, 1))));
    m.castShadow = true;
    W.scene.add(m);
  }

  // ---------------- high-voltage line ----------------
  const PH = 38;
  const pylons = [];
  if (!W.CITY) {
    const a = { x: W.X0 + 40, z: 1285 }, b = { x: W.X1 - 40, z: 1470 };
    const n = 12;
    for (let k = 0; k <= n; k++) {
      let t = k / n, x = lerp(a.x, b.x, t), z = lerp(a.z, b.z, t);
      // shift along the line off roads and out of the ravine
      for (let tries = 0; tries < 20 && (W.roadDist(x, z) < 16 || W.ravDist(x, z) < 70); tries++) { t += 0.006; x = lerp(a.x, b.x, t); z = lerp(a.z, b.z, t); }
      const rot = Math.atan2(b.x - a.x, b.z - a.z) + Math.PI / 2;    // arms across the line
      pylons.push({ x, z, y: W.groundH(x, z) - 0.5, rot: rot - Math.PI / 2 });
      W.addOb(x, z, 3.2, W.groundH(x, z) + PH + 2, 'Strommast');
    }
    const id = lid++;
    const arms = [[-8, 27], [8, 27], [-6, 32.5], [6, 32.5], [0, PH + 1.5]];
    for (let i = 0; i < pylons.length - 1; i++) span(pylons[i], pylons[i + 1], arms, 7, id, i);
    // lattice pylon (built once, instanced)
    const S = new Soup(), steel = new THREE.Color('#9ea4ab');
    const half = y => lerp(3.4, 0.8, Math.min(1, y / 34));
    const leg = (sx, sz, y) => [sx * half(y), y, sz * half(y)];
    const L4 = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (const [sx, sz] of L4) beam(S, leg(sx, sz, 0), leg(sx, sz, PH), 0.22, steel);
    for (let k = 0; k < 4; k++) {
      const [a1, b1] = L4[k], [a2, b2] = L4[(k + 1) % 4];
      for (let y = 0; y < PH - 1; y += 3.8) {
        beam(S, leg(a1, b1, y), leg(a2, b2, y + 3.8), 0.09, steel);
        beam(S, leg(a2, b2, y), leg(a1, b1, y + 3.8), 0.09, steel);
      }
    }
    for (const [y, w] of [[27, 8.4], [32.5, 6.4]]) {
      for (const sx of [-1, 1]) {
        beam(S, [0, y, -0.6], [sx * w, y, -0.2], 0.16, steel); beam(S, [0, y, 0.6], [sx * w, y, 0.2], 0.16, steel);
        beam(S, [sx * half(y), y + 2.4, 0], [sx * w, y, 0], 0.1, steel);
        beam(S, [sx * w, y, 0], [sx * w, y - 2.2, 0], 0.12, new THREE.Color('#d8dde2'));   // insulator string
      }
    }
    beam(S, [0, PH - 1, 0], [0, PH + 1.6, 0], 0.25, steel);
    const g = S.geometry();
    const m = new THREE.InstancedMesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), pylons.length);
    pylons.forEach((p, i) => m.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y, p.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, p.rot, 0)), new THREE.Vector3(1, 1, 1))));
    m.castShadow = true;
    W.scene.add(m);
  }

  // ---------------- wires as thin crossed ribbons with sag ----------------
  {
    const pos = [], Wd = 0.05;
    for (const w of wires) {
      const n = 10;
      let prev = null;
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        const pt = [lerp(w.ax, w.bx, t), lerp(w.ay, w.by, t) - w.sag * 4 * t * (1 - t), lerp(w.az, w.bz, t)];
        if (prev) {
          pos.push(prev[0], prev[1] - Wd, prev[2], pt[0], pt[1] - Wd, pt[2], prev[0], prev[1] + Wd, prev[2]);
          pos.push(prev[0], prev[1] + Wd, prev[2], pt[0], pt[1] - Wd, pt[2], pt[0], pt[1] + Wd, pt[2]);
          const dx = pt[0] - prev[0], dz = pt[2] - prev[2], l = Math.hypot(dx, dz) || 1, ox = -dz / l * Wd, oz = dx / l * Wd;
          pos.push(prev[0] - ox, prev[1], prev[2] - oz, pt[0] - ox, pt[1], pt[2] - oz, prev[0] + ox, prev[1], prev[2] + oz);
          pos.push(prev[0] + ox, prev[1], prev[2] + oz, pt[0] - ox, pt[1], pt[2] - oz, pt[0] + ox, pt[1], pt[2] + oz);
        }
        prev = pt;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    W.scene.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: '#26231f', side: THREE.DoubleSide })));
  }
  W.pylons = pylons; W.poles = poles;
}
