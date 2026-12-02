import * as THREE from './vendor/three.module.min.js';
import { clamp, lerp, smooth, rng, fbm, hash2 } from './util.js';
import { spruceCards, leafCards, createFoliageMaterial } from './trees.js';
import { jitterGeo, addChunked } from './geom.js';
import { createGrass } from './grass.js';

// Dense forest with level of detail: near the camera every tree is built from alpha-tested
// branch cards; further away the same tree is a pre-rendered picture on two crossed quads.
// Plus boulders and the GPU grass carpet.

const NEAR = 190, CHUNK = 200;

// bake all tree types side by side into one atlas; impostor = two crossed quads
function bakeImpostors(renderer, types, mat) {
  const n = types.length, TW = 256, TH = 512;
  const rt = new THREE.WebGLRenderTarget(TW * n, TH, { type: THREE.HalfFloatType });
  rt.texture.generateMipmaps = true; rt.texture.minFilter = THREE.LinearMipmapLinearFilter; rt.texture.magFilter = THREE.LinearFilter;
  const prevClear = renderer.getClearColor(new THREE.Color()), prevAlpha = renderer.getClearAlpha();
  const a2c = mat.alphaToCoverage, at = mat.alphaTest;
  mat.alphaToCoverage = false; mat.alphaTest = 0.5; mat.needsUpdate = true;     // no MSAA in this target
  renderer.setRenderTarget(rt); renderer.setClearColor(0x000000, 0); renderer.clear();
  types.forEach((t, i) => {
    const sc = new THREE.Scene();
    sc.add(new THREE.HemisphereLight('#a9cdf5', '#4a5a32', 1.25));
    const d = new THREE.DirectionalLight('#ffe6c2', 2.6); d.position.set(-0.4, 1, 0.8); sc.add(d);
    sc.add(new THREE.Mesh(t.geo, mat));
    t.w = t.Rr * 1.15;
    const cam = new THREE.OrthographicCamera(-t.w, t.w, t.H * 1.04, -0.3, -100, 100);
    cam.position.set(0, 0, 30); cam.lookAt(0, 0, 0);
    rt.viewport.set(TW * i, 0, TW, TH); rt.scissor.set(TW * i, 0, TW, TH); rt.scissorTest = true;
    renderer.setRenderTarget(rt);
    renderer.render(sc, cam);
  });
  rt.scissorTest = false; rt.viewport.set(0, 0, TW * n, TH);
  renderer.setRenderTarget(null); renderer.setClearColor(prevClear, prevAlpha);
  mat.alphaToCoverage = a2c; mat.alphaTest = at; mat.needsUpdate = true;
  // unit crossed quads (width 2, height 1); per instance: type selects the atlas column and the size
  const pos = [], uv = [];
  for (const ang of [0, Math.PI / 2]) {
    const c = Math.cos(ang), s = Math.sin(ang);
    pos.push(-c, 0, -s, c, 0, s, c, 1, s, -c, 0, -s, c, 1, s, -c, 1, -s);
    uv.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  return { geo: g, tex: rt.texture, n };
}
function impostorMaterial(tex, n, types, lod) {
  const m = new THREE.MeshBasicMaterial({ map: tex, alphaTest: 0.45, side: THREE.DoubleSide, color: new THREE.Color(0.9, 0.94, 0.88) });
  m.onBeforeCompile = sh => {
    sh.uniforms.uCam = lod.cam; sh.uniforms.uNear = lod.near;
    sh.uniforms.uSize = { value: types.map(t => new THREE.Vector2(t.w, t.H * 1.04 + 0.3)) };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
      attribute float aType; uniform vec3 uCam; uniform float uNear; uniform vec2 uSize[${n}];`)
      .replace('#include <uv_vertex>', `#include <uv_vertex>
      vMapUv = vec2((uv.x + aType) / ${n.toFixed(1)}, uv.y);`)
      .replace('#include <begin_vertex>', `
      vec2 sz = uSize[int(aType + 0.5)];
      vec3 transformed = vec3(position.x * sz.x, position.y * sz.y - 0.3, position.z * sz.x);
      if (distance(instanceMatrix[3].xz, uCam.xz) < uNear - 12.0) transformed = vec3(0.0, -1e5, 0.0);`);
  };
  m.customProgramCacheKey = () => 'impostor' + n;
  return m;
}

export function buildForest(W) {
  const R = rng(1717);
  const mat = createFoliageMaterial(W.treeTime);
  const TYPES = [
    { geo: spruceCards(16, 3.6, 9, 7), H: 16, Rr: 3.9 },
    { geo: spruceCards(19, 2.8, 11, 6), H: 19, Rr: 3.1 },
    { geo: leafCards(9.5, 3.6, 24), H: 12.5, Rr: 4.2 },
  ];
  const IMP = bakeImpostors(W.renderer, TYPES, mat);

  // ---------- placement on a jittered grid ----------
  const trees = [];
  const STEP = 7.5;
  const blds = W.buildings || [];
  const nearBuilding = (x, z) => { for (const b of blds) if (Math.abs(b.x - x) < b.r + 5 && Math.abs(b.z - z) < b.r + 5) return true; return false; };
  // every grid cell has its own random numbers, so changing the terrain somewhere leaves the forest elsewhere as it is
  for (let cj = 0, z = W.Z0 + 20; z < W.Z1 - 20; z += STEP, cj++) for (let ci = 0, x = W.X0 + 15; x < W.X1 - 15; x += STEP, ci++) {
    let hk = 0; const rr = () => hash2(ci * 16 + (hk++), cj * 16 + 5);
    const px = x + (rr() - 0.5) * STEP * 0.9, pz = z + (rr() - 0.5) * STEP * 0.9;
    const f = W.forestDens(px, pz);
    let p = smooth(0.28, 0.55, f) * 0.9 + 0.012;          // forests + the odd lone tree
    if (pz < 120) p *= 0.15;
    if (W.CITY && pz > W.ZS + 10) { if (W.noTree(px, pz)) continue; p = Math.max(p, 0.085); }   // trees in the yards between the buildings
    if (rr() > p) continue;
    if (Math.hypot(px, pz) < 120 || pz > W.coastZ(px) - 30) continue;
    if (W.roadDist(px, pz) < 9.5) continue;
    const rd = W.ravDist(px, pz);
    if (pz > W.RZ0 && rd < 13) continue;
    { const cn = W.cutNear(px, pz); if (cn && cn.d < cn.s.fw + 7) continue; }
    if (Math.abs(px - W.TX) < 64 && Math.abs(pz - W.TZ) < 48) continue;
    if (W.PARK && Math.hypot((px - W.PARK.x) / (W.PARK.rx + 5), (pz - W.PARK.z) / (W.PARK.rz + 5)) < 1) continue;
    const sl = W.slopeAt(px, pz);
    const deep = W.cutDepth(px, pz);
    if (deep > 6 && rr() < 0.55) continue;
    if (sl > (deep > 3 || (pz > W.RZ0 && rd < 90) ? 1.7 : W.CITY ? 1.6 : 1.05) || W.isWater(px, pz)) continue;
    if (nearBuilding(px, pz)) continue;
    const y = W.groundH(px, pz);
    const low = pz > W.ZS - 200;
    // (city: broadleaf woods, a few conifers)
    const type = W.CITY ? (rr() < 0.86 ? 2 : rr() < 0.5 ? 1 : 0) : low ? (rr() < 0.75 ? 2 : 0) : (rr() < 0.14 ? 2 : rr() < 0.45 ? 1 : 0);
    const s = (0.85 + rr() * 0.7) * (pz < 400 ? 0.8 : 1);
    trees.push({ x: px, y, z: pz, s, type, r: rr() * Math.PI * 2 });
  }
  W.treeCount = trees.length;

  // ---------- level of detail ----------
  // near: full card trees in 150 m chunks (only chunks close to the camera are drawn, and the shader
  // drops trees beyond NEAR); far: one impostor mesh per 450 m chunk, the shader drops trees within NEAR.
  const lod = { cam: { value: new THREE.Vector3(0, 0, -9999) }, near: { value: NEAR } };
  const nearMat = createFoliageMaterial(W.treeTime, lod);
  const impMat = impostorMaterial(IMP.tex, IMP.n, TYPES, lod);
  const q = new THREE.Quaternion(), e = new THREE.Euler(), sv = new THREE.Vector3(), pv = new THREE.Vector3(), col = new THREE.Color();
  const group = (size, fn) => { const m = new Map(); for (const t of trees) { const k = Math.floor(t.x / size) + ',' + Math.floor(t.z / size); if (!m.has(k)) m.set(k, []); m.get(k).push(t); } for (const [k, list] of m) fn(list, k); };
  for (const t of trees) {
    t.m = new THREE.Matrix4().compose(pv.set(t.x, t.y - 0.4, t.z), q.setFromEuler(e.set((R() - 0.5) * 0.06, t.r, (R() - 0.5) * 0.06)), sv.set(t.s, t.s * R.range(0.92, 1.1), t.s));
    t.c = new THREE.Color(1, 1, 1).multiplyScalar(R.range(0.82, 1.08));
    W.addOb(t.x, t.z, 1.6 * t.s, t.y + TYPES[t.type].H * t.s * 0.95, 'Baum');
  }
  const NC = [];
  group(CHUNK, list => {
    const ch = { cx: 0, cz: 0, meshes: [] };
    for (const t of list) { ch.cx += t.x / list.length; ch.cz += t.z / list.length; }
    for (let type = 0; type < TYPES.length; type++) {
      const l = list.filter(t => t.type === type);
      if (!l.length) continue;
      const m = new THREE.InstancedMesh(TYPES[type].geo, nearMat, l.length);
      l.forEach((t, i) => { m.setMatrixAt(i, t.m); m.setColorAt(i, t.c); });
      m.castShadow = true; m.receiveShadow = true; m.visible = false;
      m.computeBoundingSphere();
      W.scene.add(m); ch.meshes.push(m);
    }
    NC.push(ch);
  });
  group(650, list => {
    const m = new THREE.InstancedMesh(IMP.geo, impMat, list.length);
    const at = new Float32Array(list.length);
    list.forEach((t, i) => { m.setMatrixAt(i, new THREE.Matrix4().compose(pv.set(t.x, t.y - 0.4, t.z), q.setFromEuler(e.set(0, t.r, 0)), sv.set(t.s, t.s, t.s))); m.setColorAt(i, t.c); at[i] = t.type; });
    m.geometry = IMP.geo.clone();
    m.geometry.setAttribute('aType', new THREE.InstancedBufferAttribute(at, 1));
    m.computeBoundingSphere();
    W.scene.add(m);
  });
  W.setTreeNear = n => { lod.near.value = n; };
  W.updateForest = cam => {
    lod.cam.value.copy(cam);
    for (const ch of NC) {
      const vis = Math.hypot(cam.x - ch.cx, cam.z - ch.cz) < lod.near.value + CHUNK * 0.75;
      if (vis !== ch.vis) { ch.vis = vis; for (const m of ch.meshes) m.visible = vis; }
    }
  };

  // ---------- boulders ----------
  {
    const rocks = [];
    const add = (x, z, s) => { const y = W.groundH(x, z); rocks.push({ x, y, z, s }); W.addOb(x, z, s * 1.0, y + s * 0.9, 'Felsen'); };
    for (const o of W.OUT) {
      const n = Math.round(o.r / 7);
      for (let k = 0; k < n; k++) {
        const a = R() * Math.PI * 2, rr = Math.sqrt(R()) * o.r * 0.75;
        const x = o.x + Math.cos(a) * rr * o.el * 0.8, z = o.z + Math.sin(a) * rr;
        if (W.roadDist(x, z) < 12) continue;
        add(x, z, R.range(4, Math.min(16, o.r * 0.35)));
      }
    }
    for (let t = 0; t < 40000 && rocks.length < 2400; t++) {
      let hk = 0; const R = () => hash2(t * 8 + (hk++), 911); R.range = (a, b) => a + R() * (b - a);   // own numbers per try: stays put when the terrain changes elsewhere
      const x = R.range(W.X0 + 30, W.X1 - 30), z = R.range(W.Z0 + 60, W.ZS);
      if (W.roadDist(x, z) < 10 || Math.hypot(x, z) < 50) continue;
      const rd = W.ravDist(x, z);
      { const cn = W.cutNear(x, z); if (cn && cn.d < cn.s.fw + 5) continue; }
      const inCreek = z > W.RZ0 + 40 && rd < 13;
      if (z > W.RZ0 && rd < 26 && W.groundH(x, z) > W.groundH(W.ravineX(z), z) + 5) continue;      // boulders in the creek bed, but none sticking out of the ravine walls next to the flight line
      const onOut = W.OUT.some(o => Math.hypot(x - o.x, z - o.z) < o.r * 1.2);
      const scree = W.slopeAt(x, z) > 0.55 || z < 350 || onOut;
      const p = inCreek ? 1 : scree ? 0.25 : 0.03;
      if (R() > p) continue;
      if (inCreek && W.inCreek(x, z) && R() < 0.5) continue;
      add(x, z, inCreek ? R.range(0.8, 3.2) : R.range(0.8, z < 350 ? 5 : 3.5));
    }
    const g = jitterGeo(new THREE.IcosahedronGeometry(1, 0), 0.2, R);
    addChunked(W.scene, rocks.map(r => ({ x: r.x, z: r.z, m: new THREE.Matrix4().compose(pv.set(r.x, r.y + r.s * 0.15, r.z), q.setFromEuler(e.set(R() * 3, R() * 3, R() * 3)), sv.set(r.s * R.range(1, 1.5), r.s * R.range(0.55, 0.85), r.s * R.range(0.9, 1.3))), c: new THREE.Color(1, 1, 1).multiplyScalar(R.range(0.8, 1.05)) })), g, W.mats.rock, { cast: true, chunk: 700 });
  }

  // ---------- grass carpet around the camera ----------
  {
    const { NX, NZ, X0, Z0, CS } = W;
    const cm = new Uint8Array((NX + 1) * (NZ + 1) * 4), lu = [0, 0, 0, 0], base = new THREE.Color('#71913a'), dry = new THREE.Color('#9b9a52');
    for (let iz = 0; iz <= NZ; iz++) for (let ix = 0; ix <= NX; ix++) {
      const x = X0 + ix * CS, z = Z0 + iz * CS, h = W.hAt(ix, iz);
      const dx = W.hAt(ix + 1, iz) - W.hAt(ix - 1, iz), dz = W.hAt(ix, iz + 1) - W.hAt(ix, iz - 1), ny = 2 * CS / Math.hypot(dx, 2 * CS, dz);
      W.landUse(x, z, h, ny, lu);
      let m = lu[0] * (1 - lu[2]) * (1 - smooth(0.15, 0.5, lu[3])) * smooth(0.72, 0.85, ny);
      if (W.roadDist(x, z) < 8 || W.isWater(x, z)) m = 0;
      col.copy(base).lerp(dry, clamp(fbm(x * 0.01, z * 0.01) + 0.3, 0, 1) * 0.5);
      col.convertLinearToSRGB();
      const k = (iz * (NX + 1) + ix) * 4;
      cm[k] = col.r * 255; cm[k + 1] = col.g * 255; cm[k + 2] = col.b * 255; cm[k + 3] = m * 255;
    }
    W.grass = createGrass({ heights: W.HF, nx: NX, nz: NZ, x0: X0, z0: Z0, cs: CS, colorMask: cm, count: 16000 });
    W.scene.add(W.grass.mesh);
  }
}
