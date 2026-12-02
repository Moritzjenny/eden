import * as THREE from './vendor/three.module.min.js';

// Wingsuit pilot: smooth low-poly body, inflated wings with rib cells, painted suit and helmet.
// Pilot frame: +z = head, -y = belly, +y = back, the pilot's right wing is on -x.

function paintSuit() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#f4f1ea'; g.fillRect(0, 0, 512, 256);
  const cols = ['#ff3f8e', '#ff8a1f', '#ffd23a', '#2f9bff', '#8b5cf6', '#2fd0c0'];
  let s = 7; const r = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  for (let i = 0; i < 11; i++) {
    const x = r() * 512, y = r() * 256, rad = 40 + r() * 70;
    const grd = g.createRadialGradient(x, y, 2, x, y, rad);
    const col = cols[Math.floor(r() * cols.length)];
    grd.addColorStop(0, col + 'dd'); grd.addColorStop(0.5, col + '88'); grd.addColorStop(1, col + '00');
    g.fillStyle = grd;
    g.beginPath();
    for (let k = 0; k <= 14; k++) { const a = k / 14 * Math.PI * 2, rr = rad * (0.6 + r() * 0.5); g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr * 0.7); }
    g.fill();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
function paintHelmet() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128;
  const g = c.getContext('2d');
  const cols = ['#ff4f7a', '#ffb02f', '#ffe14a', '#3fc6a8', '#3f8fff', '#c050ff', '#ff6a3a'];
  for (let y = 0; y < 128; y += 2) for (let x = 0; x < 256; x += 2) {
    const v = Math.sin(x * 0.07 + Math.sin(y * 0.09) * 2.2) + Math.cos(y * 0.11 + Math.sin(x * 0.05) * 1.8);
    g.fillStyle = cols[Math.floor((v + 2) * 1.75) % cols.length]; g.fillRect(x, y, 2, 2);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// rib cells: grooves darken and catch less light, the cell bellies get a soft sheen
function ribMaterial(map, cells) {
  const m = new THREE.MeshStandardMaterial({ map, roughness: 0.62, metalness: 0.0, side: THREE.DoubleSide });
  m.onBeforeCompile = sh => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      float cell = fract(vMapUv.x * ${cells.toFixed(1)});
      float groove = smoothstep(0.0, 0.18, cell) * smoothstep(1.0, 0.82, cell);
      diffuseColor.rgb *= 0.8 + 0.2 * groove;
      diffuseColor.rgb *= 0.9 + 0.1 * smoothstep(0.0, 0.12, vMapUv.y) * smoothstep(1.0, 0.85, vMapUv.y);`);
  };
  m.customProgramCacheKey = () => 'rib' + cells;
  return m;
}

export function createFlier(scene, opts = {}) {
  const rig = new THREE.Group(), pivot = new THREE.Group(), model = new THREE.Group();
  rig.add(pivot); pivot.add(model); scene.add(rig);
  model.scale.setScalar(1.7);
  const suitTex = paintSuit();
  const suitMat = new THREE.MeshStandardMaterial({ map: suitTex, roughness: 0.7 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: '#4a4f56', roughness: 0.85 });
  const black = new THREE.MeshStandardMaterial({ color: '#1b1d21', roughness: 0.55 });
  const sole = new THREE.MeshStandardMaterial({ color: '#2b2b2b', roughness: 0.95 });
  const shoe = new THREE.MeshStandardMaterial({ color: '#7a8068', roughness: 0.8 });
  const skin = new THREE.MeshStandardMaterial({ color: '#e7b48f', roughness: 0.7 });
  const accent = new THREE.MeshStandardMaterial({ color: '#ff6a2a', roughness: 0.5 });
  const helmetMat = new THREE.MeshStandardMaterial({ map: paintHelmet(), roughness: 0.25, metalness: 0.1 });
  const visorMat = new THREE.MeshStandardMaterial({ color: '#141a22', roughness: 0.05, metalness: 0.8 });
  const add = (geo, mat, x, y, z, parent = model) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; parent.add(m); return m; };

  // torso, container, chest strap
  add(new THREE.CapsuleGeometry(0.17, 0.42, 6, 12).rotateX(Math.PI / 2).scale(1.2, 0.72, 1), suitMat, 0, 0, 0);
  add(new THREE.CapsuleGeometry(0.15, 0.24, 4, 10).rotateX(Math.PI / 2).scale(1.15, 0.55, 1), accent, 0, 0.13, 0.02);   // container
  add(new THREE.BoxGeometry(0.06, 0.03, 0.12), new THREE.MeshStandardMaterial({ color: '#39d353' }), 0.07, 0.205, 0.17);   // handle
  add(new THREE.TorusGeometry(0.17, 0.02, 6, 16).rotateY(Math.PI / 2).scale(1, 0.75, 1), black, 0, 0, 0.18);            // harness
  // head
  const head = new THREE.Group(); head.position.set(0, 0.05, 0.43); model.add(head);
  add(new THREE.SphereGeometry(0.145, 18, 12).scale(1, 0.95, 1.1), helmetMat, 0, 0, 0, head);
  add(new THREE.SphereGeometry(0.135, 16, 8, -1.15, 2.3, 1.15, 1.0).rotateX(-Math.PI / 2).scale(1, 1, 1.12), visorMat, 0, -0.012, 0.012, head);
  add(new THREE.BoxGeometry(0.045, 0.035, 0.06), black, 0, 0.14, 0.02, head);                                           // camera
  // legs with shoes
  const legs = [];
  for (const sx of [-1, 1]) {
    const leg = new THREE.Group(); leg.position.set(0.1 * sx, -0.01, -0.3); model.add(leg);
    add(new THREE.CapsuleGeometry(0.058, 0.66, 4, 10).rotateX(Math.PI / 2), suitMat, 0, 0.0, -0.4, leg);
    add(new THREE.CapsuleGeometry(0.058, 0.13, 4, 8).rotateX(-0.2).scale(1, 0.85, 1), shoe, 0, -0.05, -0.8, leg);        // shoe
    add(new THREE.BoxGeometry(0.115, 0.035, 0.27), sole, 0, -0.1, -0.79, leg);                                            // sole
    legs.push(leg);
  }
  // arms with hands
  const arms = [];
  for (const sx of [-1, 1]) {
    const arm = new THREE.Group(); arm.position.set(0.19 * sx, 0.01, 0.25); model.add(arm);
    add(new THREE.CapsuleGeometry(0.055, 0.56, 4, 10).rotateZ(Math.PI / 2), suitMat, 0.32 * sx, 0, 0, arm);
    add(new THREE.SphereGeometry(0.055, 10, 8).scale(1.2, 0.7, 1.1), skin, 0.68 * sx, 0, 0.01, arm);
    arms.push(arm);
  }
  // wings: indexed grids so the normals are smooth; reshaped every frame
  const makeWing = (nu, nv, mat) => {
    const g = new THREE.BufferGeometry();
    const n = (nu + 1) * (nv + 1);
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const uv = new Float32Array(n * 2);
    for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) { const k = i * (nv + 1) + j; uv[k * 2] = i / nu; uv[k * 2 + 1] = j / nv; }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    const idx = [];
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const a = i * (nv + 1) + j, b = a + nv + 1;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
    g.setIndex(idx);
    const m = new THREE.Mesh(g, mat);
    m.castShadow = true; m.frustumCulled = false;
    model.add(m);
    return { m, g, nu, nv };
  };
  const ARM_CELLS = 9, LEG_CELLS = 11;
  const wingMatA = ribMaterial(suitTex, ARM_CELLS), wingMatL = ribMaterial(suitTex, LEG_CELLS);
  if (opts.tint) { for (const m of [suitMat, wingMatA, wingMatL]) m.color.set(opts.tint); accent.color.set(opts.accent || opts.tint); }
  const wingL = makeWing(ARM_CELLS * 3, 8, wingMatA), wingR = makeWing(ARM_CELLS * 3, 8, wingMatA), wingLeg = makeWing(LEG_CELLS * 3, 9, wingMatL);
  wingL.cells = wingR.cells = ARM_CELLS; wingLeg.cells = LEG_CELLS;

  const _wa = new THREE.Vector3(), _wb = new THREE.Vector3(), _p = new THREE.Vector3();
  let time = 0;
  // leading edge a0->a1, trailing edge b0->b1; the trailing edge is scalloped between ribs
  function shapeWing(w, a0, a1, b0, b1, bulge, wave, phase) {
    const pos = w.g.attributes.position.array;
    for (let i = 0; i <= w.nu; i++) for (let j = 0; j <= w.nv; j++) {
      const u = i / w.nu, v = j / w.nv;
      _wa.lerpVectors(a0, a1, u); _wb.lerpVectors(b0, b1, u);
      _p.lerpVectors(_wa, _wb, v);
      const cell = Math.abs(Math.sin(u * w.cells * Math.PI));
      _p.y -= bulge * Math.sin(Math.PI * Math.min(1, v * 1.15)) * (0.45 + 0.55 * cell);
      _p.y += wave * Math.sin(time * 34 + phase + u * 6 + v * 3) * v * (0.4 + u);
      if (j === w.nv) _p.addScaledVector(_wb.set(0, 0, 1), 0.035 * (1 - cell));     // scallops
      const k = (i * (w.nv + 1) + j) * 3;
      pos[k] = _p.x; pos[k + 1] = _p.y; pos[k + 2] = _p.z;
    }
    w.g.attributes.position.needsUpdate = true;
    w.g.computeVertexNormals();
  }
  const _a0 = new THREE.Vector3(), _a1 = new THREE.Vector3(), _b0 = new THREE.Vector3(), _b1 = new THREE.Vector3();
  function pose(sweep, legSpread, turn, flutter, standing, t) {
    time = t;
    for (let k = 0; k < 2; k++) {
      const sx = k === 0 ? -1 : 1;
      const sw = standing ? -1.25 : sweep + turn * sx * 0.25;
      arms[k].rotation.set(0, -sw * sx, standing ? 0 : (0.08 - turn * sx * 0.12) * sx);
      legs[k].rotation.y = standing ? 0 : -legSpread * sx;   // feet apart: a V
    }
    const vis = !standing;
    wingL.m.visible = wingR.m.visible = wingLeg.m.visible = vis;
    if (!vis) return;
    // points on the legs (pilot frame): hip joint, knee, ankle; outer and inner side
    const legPt = (k, along, side) => { legs[k].updateMatrix(); return new THREE.Vector3(side * 0.055, 0.02, -along).applyMatrix4(legs[k].matrix); };
    for (let k = 0; k < 2; k++) {
      const sx = k === 0 ? -1 : 1;
      arms[k].updateMatrix();
      // arm wing: wrist -> shoulder along the arm, closed along the body and the outside of the leg down to the knee
      _a0.set(0.17 * sx, 0.01, 0.3);
      _a1.set(0.7 * sx, 0, 0).applyMatrix4(arms[k].matrix);
      _b0.copy(legPt(k, 0.02, 0.3 * sx)).setY(0.02);
      _b1.copy(legPt(k, 0.55, 0.3 * sx)).setY(0.02);
      shapeWing(k === 0 ? wingR : wingL, _a0, _a1, _b0, _b1, 0.05, flutter, k * 1.7);
    }
    // leg wing: between the legs, from the crotch to the ankles (inner side of each leg)
    _a0.copy(legPt(0, 0.0, 0.3)).setY(0.03); _a1.copy(legPt(1, 0.0, -0.3)).setY(0.03);
    _b0.copy(legPt(0, 0.8, 0.3)).setY(0.02); _b1.copy(legPt(1, 0.8, -0.3)).setY(0.02);
    shapeWing(wingLeg, _a0, _a1, _b0, _b1, -0.05, flutter * 1.3, 3.1);
  }
  pose(0, 0, 0, 0, true, 0);
  return { rig, pivot, model, head, pose };
}

// ram-air canopy: a curved row of cells in the given colours, lines down to the pilot
export function createCanopy(cols) {
  const canopy = new THREE.Group();
  const cells = cols.length, span = 9, R = 9;
  const mats = {};
  for (let i = 0; i < cells; i++) {
    const t = (i + 0.5) / cells - 0.5;
    const a = t * span / R;
    const mat = mats[cols[i]] || (mats[cols[i]] = new THREE.MeshLambertMaterial({ color: cols[i], flatShading: true }));
    const m = new THREE.Mesh(new THREE.BoxGeometry(span / cells + 0.02, 0.6, 3.4), mat);
    m.position.set(Math.sin(a) * R, Math.cos(a) * R - R, 0);
    m.rotation.z = -a;
    m.castShadow = true;
    canopy.add(m);
  }
  const lineGeo = new THREE.BufferGeometry();
  const lp = [];
  for (let i = 0; i <= cells; i++) {
    const t = i / cells - 0.5, a = t * span / R;
    for (const zz of [-1.4, 1.4]) lp.push(Math.sin(a) * R, Math.cos(a) * R - R - 0.3, zz, 0, -5.6, 0);
  }
  lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
  canopy.add(new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({ color: '#333333' })));
  canopy.position.y = 9.5;
  canopy.visible = false;
  return canopy;
}
