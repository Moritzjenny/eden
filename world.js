import * as THREE from './vendor/three.module.min.js';
import { loadTerrain } from './terrain.js';
import { buildForest } from './forest.js';
import { loadBuildings } from './buildings.js';

// ============================================================
//  The world: the real Jungfrau region (swisstopo elevation + aerial photos), the trees standing
//  on it, the exit board high on the Jungfrau and the landing field in the Lauterbrunnen valley.
// ============================================================

const NONE = [];
const until = (fn, ms = 40) => new Promise(res => { const tick = () => (fn() ? res() : setTimeout(tick, ms)); tick(); });

export async function buildWorld({ scene, renderer, sunDir, fog, onProgress = () => {} }) {
  const T = await loadTerrain({ scene, renderer, onProgress: p => onProgress(p * 0.6) });
  const S = T.meta.spots;
  const W = { scene, renderer, sunDir, fog, T, X0: T.X0, X1: T.X1, Z0: T.Z0, Z1: T.Z1, boxes: NONE, gates: NONE, wires: NONE, fences: NONE, traffic: NONE, falls: NONE, SEA_Y: 0 };
  const groundH = W.groundH = W.groundOrWater = T.heightAt;
  W.isWater = W.inSea = W.inLake = () => false;
  W.waterName = () => 'Wasser';
  W.boxesNear = () => NONE;
  W.slopeAt = (x, z) => Math.hypot(groundH(x + 3, z) - groundH(x - 3, z), groundH(x, z + 3) - groundH(x, z - 3)) / 6;

  // the fine elevation around the exit and the landing field has to be there before anybody stands on it
  const [ex, ez] = S.jungfrau, [lx, lz] = S.lz_tal;
  let asked = 0;
  await until(() => { asked++; const a = T.requestAround(ex, ez, 1500), b = T.requestAround(lx, lz, 450); onProgress(Math.min(0.95, 0.6 + asked * 0.01)); return a && b; });

  // ---------------- exit: a board over the edge ----------------
  // the wall below the spot falls to the north, the valley lies north-west: the board points in between.
  // It is anchored on the lip, where the ground starts to drop away
  const hLZ = Math.atan2(lx - ex, lz - ez), h = hLZ - 0.35, fx = Math.sin(h), fz = Math.cos(h);
  let lip = -40;
  for (; lip < 20; lip += 0.5) if (groundH(ex + fx * (lip + 2.5), ez + fz * (lip + 2.5)) < groundH(ex + fx * lip, ez + fz * lip) - 3.5) break;
  const bx = ex + fx * (lip - 0.5), bz = ez + fz * (lip - 0.5);
  const deckY = groundH(bx, bz) + 0.35;
  const START = W.START = { x: bx + fx * 2.2, y: deckY, z: bz + fz * 2.2, h };
  // a point in the frame of the exit: lx to the side, ly up, lz ahead
  W.fromExit = (v, px, py, pz) => v.set(START.x + px * fz + pz * fx, START.y + py, START.z - px * fx + pz * fz);
  W.menuCam = (a, pos, look) => { W.fromExit(pos, Math.sin(a) * 6 - 3, 12, -Math.cos(a) * 4 - 9.5); W.fromExit(look, 0, -200, 420); };
  {
    const g = new THREE.Group(), wood = new THREE.MeshLambertMaterial({ color: '#9a7b55' }), steel = new THREE.MeshLambertMaterial({ color: '#59606a' });
    const deck = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.14, 5.4), wood); deck.position.set(0, -0.07, 0.6);
    g.add(deck);
    for (const sx of [-0.75, 0.75]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.22, 5.4), steel); rail.position.set(sx, -0.25, 0.6); g.add(rail);
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 4.2), steel); strut.position.set(sx, -1.5, 1.4); strut.rotation.x = -0.72; g.add(strut);
    }
    for (const m of g.children) { m.castShadow = true; m.receiveShadow = true; }
    g.position.set(bx, deckY, bz); g.rotation.y = h;
    scene.add(g);
    // a little flag beside the board
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 3.2, 6), steel); pole.position.set(bx - fz * 1.6 - fx * 2.5, groundH(bx - fz * 1.6 - fx * 2.5, bz + fx * 1.6 - fz * 2.5) + 1.6, bz + fx * 1.6 - fz * 2.5);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.7), new THREE.MeshLambertMaterial({ color: '#e0252b', side: THREE.DoubleSide }));
    flag.geometry.translate(0.55, 0, 0); flag.position.set(0, 1.2, 0);
    pole.add(flag); scene.add(pole);
    W.startFlag = flag;
  }

  // ---------------- landing field ----------------
  W.TX = lx; W.TZ = lz;
  {
    const ring = (r0, r1, color, lift) => {
      const N = 72, pos = [], idx = [];
      for (let i = 0; i <= N; i++) {
        const a = i / N * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
        for (const r of [r0, r1]) { const x = lx + c * r, z = lz + s * r; pos.push(x, groundH(x, z) + lift, z); }
        if (i < N) { const k = i * 2; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
      }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
      scene.add(m);
    };
    ring(0, 2.2, '#ff3a2a', 0.5); ring(5.2, 6.6, '#ffffff', 0.45); ring(11, 12.6, '#ff3a2a', 0.4); ring(18, 19, '#ffffff', 0.35);
    // windsock
    const gy = groundH(lx + 24, lz + 6);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 6, 6), new THREE.MeshLambertMaterial({ color: '#e8e8e8' })); pole.position.set(lx + 24, gy + 3, lz + 6);
    const sock = new THREE.Mesh(new THREE.ConeGeometry(0.42, 2.4, 10, 1, true), new THREE.MeshLambertMaterial({ color: '#ff6a1f', side: THREE.DoubleSide }));
    sock.rotation.z = Math.PI / 2; sock.position.set(1.25, 2.7, 0); pole.add(sock); scene.add(pole);
    W.sock = pole;
    // a faint column of light marks the field from far away
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(7, 7, 520, 20, 1, true), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uA: { value: 0.3 } },
      vertexShader: 'varying float vY; void main() { vY = uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform float uA; varying float vY; void main() { gl_FragColor = vec4(vec3(1.0, 0.36, 0.2) * uA * pow(1.0 - vY, 1.6), 1.0); }',
    }));
    beam.position.set(lx, groundH(lx, lz) + 260, lz); beam.renderOrder = 2;
    scene.add(beam);
    W.beam = beam;
  }

  // ---------------- trees ----------------
  const forest = buildForest(W, T);
  W.forNearObs = forest.forNear;
  W.forest = forest;

  // ---------------- houses ----------------
  const houses = await loadBuildings(W, T);
  if (houses) W.boxesNear = houses.boxesNear;

  const Q = [[0.4, 18, 1400, 200], [0.47, 18, 1150, 170], [0.56, 17, 950, 140], [0.7, 17, 750, 110]];
  W.setQuality = l => { const q = Q[l]; T.setDetail(q[0], q[1]); forest.setRange(q[2], q[3]); };
  W.setQuality(0);

  // tiles still on their way (the menu shows the valley sharpening)
  W.loading = () => T.pending + T.fineLoading;
  W.stats = () => ({ tiles: T.stats.shown, built: T.stats.built, photos: T.stats.tex, loaded: T.stats.texLoaded, failed: T.stats.texFail, ...forest.stats(), ...(houses ? houses.stats() : {}) });
  W.update = (dt, time, camera, focus) => {
    T.update(camera, focus);
    forest.update(camera.position);
    if (houses) houses.update(camera.position);
    const d = Math.hypot(camera.position.x - lx, camera.position.z - lz);
    W.beam.material.uniforms.uA.value = 0.34 * Math.min(1, Math.max(0, (d - 140) / 900));   // gone when you are on final
    W.sock.rotation.y = 0.6 + Math.sin(time * 0.7) * 0.25;
  };
  // let the tiles around the exit sharpen before the first picture (the photos keep coming while you look)
  {
    const cam = new THREE.PerspectiveCamera(70, 0.6, 0.5, 95000), look = new THREE.Vector3();
    W.menuCam(0, cam.position, look); cam.lookAt(look);
    const t0 = performance.now();
    let n = 0;
    await until(() => { T.update(cam, START); n++; onProgress(Math.min(0.99, 0.95 + n * 0.0005)); return (T.pending === 0 && T.fineLoading === 0 && n > 3) || performance.now() - t0 > 8000; }, 4);
  }
  onProgress(1);
  return W;
}
