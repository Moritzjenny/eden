import * as THREE from './vendor/three.module.min.js';
import { clamp, hash2, smooth } from './util.js';

// ============================================================
//  Trees where the real ones stand: the baked canopy-height map (swiss vegetation height model,
//  one cell = 6.6 m) says where something grows and how tall. Every cell with growth carries one
//  tree; the same little function gives its place and size to the renderer and to the collision.
//  Spruces on the slopes, round crowns low in the valley, bushes where the growth is low.
//
//  Three levels of detail: around the eye every tree is a bundle of alpha-textured cards (branches
//  with needles, clusters of leaves), so its outline is twigs and gaps instead of flat faces; out
//  to a few hundred metres a small solid tree with a frayed hem; beyond that four triangles.
// ============================================================

const BL = 64;                 // cells per block (a quarter of a fine tile, 420 m)

function coneTree(sides, tiers) {
  const pos = [], nor = [], shd = [], edg = [], idx = [];
  const cone = (yb, yt, rb, sb, st) => {
    const b = pos.length / 3, sl = rb / (yt - yb);                 // slope of the side for the normal
    for (let i = 0; i < sides; i++) {
      const a = i / sides * Math.PI * 2 + yb * 7, c = Math.cos(a), s = Math.sin(a), l = 1 / Math.hypot(1, sl);
      pos.push(c * rb, yb, s * rb); nor.push(c * l, sl * l, s * l); shd.push(sb); edg.push(1, i * 3);
    }
    pos.push(0, yt, 0); nor.push(0, 1, 0); shd.push(st); edg.push(0, sides * 1.5);
    for (let i = 0; i < sides; i++) idx.push(b + i, b + sides, b + (i + 1) % sides);
  };
  if (tiers === 1) cone(0.04, 1, 0.84, 0.92, 0.7);
  else for (let k = 0; k < tiers; k++) {
    const yb = 0.05 + k * 0.72 / tiers, yt = k === tiers - 1 ? 1 : yb + 0.5;
    cone(yb, yt, 1 - k * 0.66 / tiers, 1.05, k === tiers - 1 ? 0.8 : 0.4);
  }
  return { pos, nor, shd, edg, idx };
}
// round crown: a knobbly ball with facets that catch the light one by one
function blob(near) {
  const g = near ? new THREE.IcosahedronGeometry(1, 0) : new THREE.OctahedronGeometry(1, 0), p = g.attributes.position, pos = [], nor = [], shd = [], idx = [];
  const y0 = 0.1, hy = (1 - y0) / 2;
  const bump = (x, y, z) => 1 + 0.2 * Math.sin(x * 5.1 + z * 3.3) * Math.cos(y * 4.7) + 0.12 * Math.sin(x * 9.7 - y * 8.3 + z * 11.1);
  const v = new THREE.Vector3(), a = new THREE.Vector3(), c = new THREE.Vector3(), e = new THREE.Vector3(), fn = new THREE.Vector3();
  for (let f = 0; f < p.count; f += 3) {
    const P = [0, 1, 2].map(k => { v.fromBufferAttribute(p, f + k); const m = bump(v.x, v.y, v.z); return new THREE.Vector3(v.x * m, y0 + hy + v.y * hy * m, v.z * m); });
    a.subVectors(P[1], P[0]); c.subVectors(P[2], P[0]); fn.crossVectors(a, c).normalize();
    const tone = 0.82 + 0.3 * (Math.sin(f * 12.9898) * 43758.5453 % 1 + 1) % 1;
    for (let k = 0; k < 3; k++) {
      v.fromBufferAttribute(p, f + k); e.copy(fn).multiplyScalar(0.6).addScaledVector(v, 0.4).normalize();
      pos.push(P[k].x, P[k].y, P[k].z); nor.push(e.x, e.y, e.z); shd.push((0.5 + 0.5 * (v.y * 0.5 + 0.5)) * tone);
      idx.push(f + k);
    }
  }
  return { pos, nor, shd, idx };
}

// ---------------- card trees ----------------
let seed = 99;
const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
// one painted atlas: left half a spruce branch (stem at the left), right half a cluster of leaves
function paintAtlas() {
  const S = 512, c = document.createElement('canvas'); c.width = S * 2; c.height = S;
  const g = c.getContext('2d');
  const greens = ['#2f6326', '#3b7530', '#478236', '#57943e', '#68a448', '#7ab352'];
  const needle = (x, y, ang, len, col) => { g.strokeStyle = col; g.lineWidth = 3.4; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len); g.stroke(); };
  const twig = (x0, y0, ang, len, depth) => {
    const steps = Math.floor(len / 5);
    let x = x0, y = y0;
    g.strokeStyle = '#3a2a1c'; g.lineWidth = depth === 0 ? 5 : 2.5;
    g.beginPath(); g.moveTo(x, y);
    for (let i = 0; i < steps; i++) { const a = ang + i / steps * 0.25; x += Math.cos(a) * 5; y += Math.sin(a) * 5; g.lineTo(x, y); }
    g.stroke();
    x = x0; y = y0;
    for (let i = 0; i < steps; i++) {
      const t = i / steps, a = ang + t * 0.25;
      x += Math.cos(a) * 5; y += Math.sin(a) * 5;
      const nl = (depth === 0 ? 26 : 17) * (1 - t * 0.55);
      for (const s of [-1, 1]) for (let k = 0; k < 3; k++) needle(x + rnd() * 3, y + rnd() * 3, a + s * (0.9 + rnd() * 0.6), nl * (0.6 + rnd() * 0.5), greens[Math.floor(rnd() * greens.length)]);
      if (depth === 0 && i % 6 === 2 && t < 0.86) for (const s of [-1, 1]) twig(x, y, a + s * (0.62 + rnd() * 0.25), len * (0.46 - t * 0.33), 1);
    }
  };
  // the body of the branch, with bays between the side twigs
  g.fillStyle = '#356a28';
  g.beginPath(); g.moveTo(4, S / 2);
  for (let i = 0; i <= 60; i++) { const t = i / 60, x = 4 + t * S * 0.95, w = (1 - t * 0.9) * S * 0.33 * (0.62 + 0.38 * Math.abs(Math.sin(t * 29))); g.lineTo(x, S / 2 - w - t * 10); }
  for (let i = 60; i >= 0; i--) { const t = i / 60, x = 4 + t * S * 0.95, w = (1 - t * 0.9) * S * 0.33 * (0.62 + 0.38 * Math.abs(Math.cos(t * 31))); g.lineTo(x, S / 2 + w - t * 10); }
  g.closePath(); g.fill();
  twig(8, S / 2, -0.05, S * 0.96, 0);
  // leaves
  const ox = S, lg = ['#2a5c1c', '#356c20', '#417a27', '#4d892e', '#599636', '#68a33e'];
  g.fillStyle = '#326426';
  for (let i = 0; i < 11; i++) { const a = rnd() * 6.28, r = rnd() * S * 0.2; g.beginPath(); g.arc(ox + S / 2 + Math.cos(a) * r, S / 2 + Math.sin(a) * r, S * (0.13 + rnd() * 0.07), 0, 6.28); g.fill(); }
  for (let i = 0; i < 620; i++) {
    const a = rnd() * Math.PI * 2, r = Math.pow(rnd(), 0.62) * S * 0.47, x = ox + S / 2 + Math.cos(a) * r, y = S / 2 + Math.sin(a) * r * 0.92, s = 9 + rnd() * 9;
    g.save(); g.translate(x, y); g.rotate(rnd() * Math.PI * 2);
    g.fillStyle = lg[Math.floor(rnd() * lg.length)];
    g.beginPath(); g.ellipse(0, 0, s, s * 0.5, 0, 0, Math.PI * 2); g.fill();
    g.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 4;
  return t;
}
// builders work in metres for a tree of crown radius 1 and height H; the result is scaled to a unit box
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
function cardSet(H) {
  const B = { pos: [], nor: [], uv: [], shd: [], idx: [], H };
  // quad from a along dir (length len), half width wid/2 along side; u runs along dir within one half of the atlas
  B.card = (a, dir, side, len, wid, half, n, sIn, sOut) => {
    const b = a.clone().addScaledVector(dir, len), s = side.clone().multiplyScalar(wid / 2), u0 = half * 0.5 + 0.004, u1 = half * 0.5 + 0.496, k = B.pos.length / 3;
    [[a.clone().sub(s), u0, 0, sIn], [a.clone().add(s), u0, 1, sIn], [b.clone().add(s), u1, 1, sOut], [b.clone().sub(s), u1, 0, sOut]].forEach(([p, u, v, sh]) => {
      B.pos.push(p.x, p.y / H, p.z); B.nor.push(n.x, n.y, n.z); B.uv.push(u, v); B.shd.push(sh);
    });
    B.idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
  };
  // solid piece (uv on a filled texel); a negative shade marks wood
  B.solid = (geo, u, v, shade) => {
    const g = geo.index ? geo.toNonIndexed() : geo; g.computeVertexNormals();
    const p = g.attributes.position, n = g.attributes.normal, k = B.pos.length / 3;
    for (let i = 0; i < p.count; i++) { B.pos.push(p.getX(i), p.getY(i) / H, p.getZ(i)); B.nor.push(n.getX(i), n.getY(i), n.getZ(i)); B.uv.push(u, v); B.shd.push(shade); B.idx.push(k + i); }
  };
  return B;
}
function spruceCards() {
  // skirts of drooping boughs, one over the other, around a dark heart
  const H = 5, B = cardSet(H), up = V3(0, 1, 0), y0 = H * 0.3, y1 = H * 0.93;
  B.solid(new THREE.CylinderGeometry(0.035, 0.07, 1.6, 3, 1, true).translate(0, 0.8, 0), 0.06, 0.5, -0.5);
  B.solid(new THREE.ConeGeometry(0.46, H * 0.84, 5, 1, true).translate(0, H * 0.55, 0), 0.06, 0.5, 0.42);
  for (let y = y0, t = 0; y < y1; t++) {
    const f = (y - y0) / (y1 - y0), r = (1 - 0.8 * f) * (0.92 + rnd() * 0.16), n = Math.max(3, Math.round(2.6 + 3 * r));
    for (let k = 0; k < n; k++) {
      const a = k / n * Math.PI * 2 + rnd() * 0.5 + t * 1.3, out = V3(Math.cos(a), 0, Math.sin(a)), droop = -0.8 - 0.2 * f + (rnd() - 0.5) * 0.2;
      const dir = out.clone().multiplyScalar(Math.cos(droop)).setY(Math.sin(droop)).normalize();
      const side = V3().crossVectors(dir, up).normalize().applyAxisAngle(dir, (rnd() - 0.5) * 0.5);
      B.card(V3(0, y, 0), dir, side, r * 1.5, r * 1.12, 0, out.clone().multiplyScalar(0.8).setY(0.6).normalize(), 0.5 + 0.2 * f, 0.9 + 0.3 * f);
    }
    y += 0.5 * r + 0.16;
  }
  B.card(V3(0, H * 0.8, 0), up, V3(1, 0, 0), H * 0.21, 0.4, 0, V3(0.5, 0.86, 0), 1.0, 1.2);
  B.card(V3(0, H * 0.8, 0), up, V3(0, 0, 1), H * 0.21, 0.4, 0, V3(0, 0.86, 0.5), 1.0, 1.2);
  return B;
}
function leafCards(bush) {
  const H = bush ? 1 : 3.2, B = cardSet(H), cy = bush ? 0.5 : 2.05, ry = bush ? 0.5 : 1.0, n = bush ? 6 : 11;
  if (!bush) B.solid(new THREE.CylinderGeometry(0.06, 0.1, 1.5, 3, 1, true).translate(0, 0.75, 0), 0.56, 0.5, -0.5);
  B.solid(new THREE.OctahedronGeometry(0.55, 0).scale(1, ry * 1.1, 1).translate(0, cy, 0), 0.75, 0.5, 0.42);
  for (let k = 0; k < n; k++) {
    // spread over the crown: a ring low, a ring high, one on top
    const top = k === n - 1, lat = top ? 1.5 : (k % 2 ? 0.75 : 0.05) + (rnd() - 0.5) * 0.3, lon = k / (n - 1) * Math.PI * 2 * (bush ? 1 : 2) + rnd() * 0.5;
    const nrm = V3(Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon));
    const c = V3(nrm.x * 0.5, cy + nrm.y * ry * 0.52, nrm.z * 0.5);
    const a = V3().crossVectors(nrm, Math.abs(nrm.y) > 0.9 ? V3(1, 0, 0) : V3(0, 1, 0)).normalize().applyAxisAngle(nrm, rnd() * 6.28);
    // lean the card back a little, so that it shows from the side as well as from above
    const lean = nrm.clone().addScaledVector(V3(0, 1, 0), 0.35).normalize(), dir = V3().crossVectors(a, lean).normalize(), size = (bush ? 1.15 : 1.25) * (0.85 + rnd() * 0.3);
    B.card(c.clone().addScaledVector(dir, -size / 2), dir, a, size, size, 1, nrm.clone().multiplyScalar(0.75).add(V3(0, 0.45, 0)).normalize(), 0.72 + 0.3 * Math.max(0, nrm.y), 0.8 + 0.35 * Math.max(0, nrm.y));
  }
  return B;
}

export function buildForest(W, T, MAP = {}) {
  const { scene } = W;
  const CELL = T.S15 / T.CN, CN = T.CN, NCI = T.NX * CN, NCJ = T.NY * CN;
  const TREE_LINE = MAP.treeLine || 2280;
  // x, z, radius of the patch around the eye that is drawn as card trees (the solid trees leave it out)
  const uCard = { value: new THREE.Vector3(0, 0, 0) };
  const COMMON = `
      attribute vec4 aPos; attribute vec4 aVar; attribute float aShade;
      uniform vec3 uSun, uCard; uniform float uRange, uLarch;
      varying vec3 vCol;
      #include <common>
      #include <fog_pars_vertex>
      vec3 treeCol(float kindTint) {
        float tint = fract(kindTint), leafy = floor(kindTint);          // 0 spruce, 1 round crown, 2 bush
        vec3 base = leafy < 0.5 ? mix(vec3(0.014, 0.034, 0.018), vec3(0.028, 0.054, 0.024), tint)
                  : leafy < 1.5 ? mix(vec3(0.024, 0.050, 0.016), vec3(0.044, 0.072, 0.022), tint)
                  : mix(vec3(0.030, 0.056, 0.020), vec3(0.050, 0.076, 0.028), tint);
        // larches among the spruces: lighter, more yellow
        if (leafy < 0.5 && fract(tint * 7.31) < uLarch) base = mix(vec3(0.040, 0.066, 0.020), vec3(0.058, 0.084, 0.026), tint);
        return base;
      }
      vec3 lit(vec3 base, vec3 n, float shade) {
        float sun = clamp(dot(n, uSun) * 0.6 + 0.4, 0.0, 1.0);
        return base * shade * (0.7 + 0.95 * sun) * mix(vec3(0.75, 0.9, 1.25), vec3(1.0), sun);
      }`;
  const UNI = () => Object.assign(THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uSun: { value: W.sunDir.clone() }, uRange: { value: 1700 }, uLarch: { value: MAP.larch || 0 } }]), { uCard });
  const solidMat = fringe => new THREE.ShaderMaterial({
    fog: true, uniforms: UNI(), defines: fringe ? { FRINGE: 1 } : {}, alphaToCoverage: !!fringe,
    vertexShader: COMMON + `
      #ifdef FRINGE
      attribute vec2 aEdge; varying vec2 vEdge;
      #endif
      void main() {
        float c = cos(aVar.y), s = sin(aVar.y), r = aVar.x, h = aPos.w;
        vec3 q = vec3(position.x * c - position.z * s, position.y, position.x * s + position.z * c);
        float d = distance(cameraPosition, aPos.xyz);
        // far away the forest thins out (the photo below carries it): every tree has its own range
        float R = uRange * clamp(1.15 - aVar.z, 0.18, 1.0);
        float f = 1.0 - smoothstep(R * 0.8, R, d);
        f *= step(uCard.z * 0.84, distance(aPos.xz, uCard.xy));       // around the eye the card trees stand in
        r *= 1.0 + 0.4 * smoothstep(250.0, 900.0, d);
        vec3 wp = aPos.xyz + vec3(q.x * r, q.y * h, q.z * r) * f;
        vec3 n = normalize(vec3((normal.x * c - normal.z * s) / r, normal.y / h, (normal.x * s + normal.z * c) / r));
        vCol = lit(treeCol(aVar.w), n, aShade);
        #ifdef FRINGE
        vEdge = aEdge;
        #endif
        vec4 mvPosition = viewMatrix * vec4(wp, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      varying vec3 vCol;
      #ifdef FRINGE
      varying vec2 vEdge;
      #endif
      #include <common>
      #include <fog_pars_fragment>
      void main() {
        gl_FragColor = vec4(vCol, 1.0);
        #ifdef FRINGE
        // the hem of every tier is frayed into teeth: boughs, not a lampshade
        float teeth = abs(fract(vEdge.y) - 0.5) * 2.0, a = (0.62 + 0.38 * teeth - vEdge.x) / max(fwidth(vEdge.x) * 1.5, 1e-4) + 0.5;
        if (a < 0.1) discard;
        gl_FragColor.a = min(a, 1.0);
        gl_FragColor.rgb *= 1.0 - 0.3 * smoothstep(0.35, 0.75, vEdge.x) * (1.0 - teeth);
        #endif
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  const mat = solidMat(false), matFringe = solidMat(true);
  const cardMat = new THREE.ShaderMaterial({
    fog: true, side: THREE.DoubleSide, alphaToCoverage: true,
    uniforms: Object.assign(UNI(), { uMap: { value: paintAtlas() } }),
    vertexShader: COMMON + `
      varying vec2 vUv; varying float vFade;
      void main() {
        float c = cos(aVar.y), s = sin(aVar.y), r = aVar.x, h = aPos.w;
        vec3 q = vec3(position.x * c - position.z * s, position.y, position.x * s + position.z * c);
        vec3 wp = aPos.xyz + vec3(q.x * r, q.y * h, q.z * r);
        vec3 n = normalize(vec3(normal.x * c - normal.z * s, normal.y, normal.x * s + normal.z * c));
        vCol = aShade < 0.0 ? vec3(0.030, 0.022, 0.016) : lit(treeCol(aVar.w), n, aShade);
        vUv = uv;
        vFade = 1.0 - smoothstep(uCard.z * 0.84, uCard.z, distance(aPos.xz, uCard.xy));
        vec4 mvPosition = viewMatrix * vec4(wp, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform sampler2D uMap;
      varying vec3 vCol; varying vec2 vUv; varying float vFade;
      #include <common>
      #include <fog_pars_fragment>
      void main() {
        vec4 t = texture2D(uMap, vUv);
        // a crisp edge at any distance; the samples of the anti-aliasing soften it
        float a = (t.a - 0.42) / max(fwidth(t.a), 1e-4) + 0.5;
        a = min(a, 1.0) * vFade;
        if (a < 0.08) discard;
        gl_FragColor = vec4(vCol * (0.35 + 3.4 * t.g / max(t.a, 0.3)), a);            // (the painted greens average about 0.19)
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  const baseGeo = d => {
    const g = { position: new THREE.Float32BufferAttribute(d.pos, 3), normal: new THREE.Float32BufferAttribute(d.nor, 3), aShade: new THREE.Float32BufferAttribute(d.shd, 1), index: new THREE.Uint16BufferAttribute(d.idx, 1) };
    if (d.edg) g.aEdge = new THREE.Float32BufferAttribute(d.edg, 2);
    if (d.uv) g.uv = new THREE.Float32BufferAttribute(d.uv, 2);
    return g;
  };
  const GEO = { near: baseGeo(coneTree(6, 3)), far: baseGeo(coneTree(4, 1)), blob: baseGeo(blob(1)), blobFar: baseGeo(blob(0)) };
  const TRIS = { near: 18, far: 4, blob: 20, blobFar: 8 };
  function instanced(base, aPos, aVar, count, sphere, material = mat) {
    const g = new THREE.InstancedBufferGeometry();
    for (const k in base) if (k === 'index') g.setIndex(base.index); else g.setAttribute(k, base[k]);
    g.setAttribute('aPos', aPos); g.setAttribute('aVar', aVar);
    g.instanceCount = count; g.boundingSphere = sphere;
    const m = new THREE.Mesh(g, material);
    m.matrixAutoUpdate = false; m.visible = false;
    scene.add(m);
    return m;
  }

  // ---------------- the card trees around the eye: three pools, refilled as the eye moves ----------------
  const CARD_MAX = 2200, everywhere = new THREE.Sphere(new THREE.Vector3(), 1e9);
  const pools = [spruceCards(), leafCards(false), leafCards(true)].map(B => {
    const P = new THREE.InstancedBufferAttribute(new Float32Array(CARD_MAX * 4), 4), V = new THREE.InstancedBufferAttribute(new Float32Array(CARD_MAX * 4), 4);
    P.setUsage(THREE.DynamicDrawUsage); V.setUsage(THREE.DynamicDrawUsage);
    const mesh = instanced(baseGeo(B), P, V, 0, everywhere, cardMat);
    mesh.frustumCulled = false;
    return { P, V, mesh, n: 0, tris: B.idx.length / 3 };
  });
  let cardR = 150, cardTrees = 0, cardTris = 0;

  // the tree of a cell (global cell indices); false if nothing grows there
  const tr = { x: 0, y: 0, z: 0, h: 0, r: 0, kind: 0, tint: 0, rot: 0, rank: 0 };
  function treeOf(ci, cj, t) {
    const c = t.can[(cj & (CN - 1)) * CN + (ci & (CN - 1))];
    if (c < 12) return false;
    const r1 = hash2(ci, cj), r2 = hash2(ci + 9173, cj - 311), r3 = hash2(ci - 77, cj + 5113), r4 = hash2(ci + 31, cj + 977);
    const x = T.CX0 + (ci + 0.12 + 0.76 * r1) * CELL, z = T.CZ0 + (cj + 0.12 + 0.76 * r2) * CELL;
    const y = T.heightAt(x, z);
    if (y > TREE_LINE) return false;                                                       // above the tree line: artefacts of the height model on rock
    if (W.noTree && W.noTree(x, z)) return false;                                         // (where a viaduct stands)
    const sl = Math.hypot(T.heightAt(x + 4, z) - T.heightAt(x - 4, z), T.heightAt(x, z + 4) - T.heightAt(x, z - 4)) / 8;
    if (sl > 1.45) return false;                                                      // nothing stands in a wall
    let h = c * 0.25 * (0.78 + 0.4 * r3);
    tr.x = x; tr.y = y; tr.z = z; tr.tint = r4 * 0.98; tr.rot = r3 * 6.283; tr.rank = hash2(ci + 517, cj + 2203);
    if (c <= 24) {                       // low growth: bushes, alder, young trees
      if (r4 < 0.3 || y > 1950) { tr.kind = 2; tr.h = 1.6 + 2.6 * r3; tr.r = tr.h * (0.75 + 0.5 * r1); }
      else { tr.kind = 0; tr.h = 4 + 4 * r3; tr.r = tr.h * 0.24; }
      return true;
    }
    // tall growth: the crowns are wider than a cell, every other cell carries one
    if (hash2(ci + 4441, cj - 1873) < 0.5) return false;
    const leafy = r4 < 0.62 * (1 - smooth(1000, 1500, y));
    h *= 1 - 0.3 * smooth(1750, 2150, y);                                             // they stay small near the tree line
    tr.kind = leafy ? 1 : 0; tr.h = h;
    tr.r = leafy ? h * (0.26 + 0.1 * r1) : h * (0.17 + 0.06 * r1);
    return true;
  }

  const blocks = new Map();
  let range = 1700, nearR = 420;
  const MAXN = BL * BL, rec = new Float32Array(MAXN * 8), order = new Uint16Array(MAXN), rk = new Float32Array(MAXN);
  function pack(list, n) {                      // instances in the order of their rank: a block far away only draws the first few
    const o = order.subarray(0, n); o.set(list.subarray(0, n)); o.sort((a, b) => rk[a] - rk[b]);
    const P = new Float32Array(n * 4), V = new Float32Array(n * 4), R = new Float32Array(n);
    for (let q = 0; q < n; q++) { const k = o[q] * 8; P.set(rec.subarray(k, k + 4), q * 4); V.set(rec.subarray(k + 4, k + 8), q * 4); R[q] = rk[o[q]]; }
    return { p: new THREE.InstancedBufferAttribute(P, 4), v: new THREE.InstancedBufferAttribute(V, 4), ranks: R, n };
  }
  const la = new Uint16Array(MAXN), lb = new Uint16Array(MAXN);
  function buildBlock(bi, bj, t) {
    let n = 0, m = 0, q = 0, lo = 1e9, hi = -1e9;
    for (let j = 0; j < BL; j++) for (let i = 0; i < BL; i++) {
      if (!treeOf(bi * BL + i, bj * BL + j, t)) continue;
      const k = q * 8;
      rec[k] = tr.x; rec[k + 1] = tr.y - 0.3; rec[k + 2] = tr.z; rec[k + 3] = tr.h;
      rec[k + 4] = tr.r; rec[k + 5] = tr.rot; rec[k + 6] = tr.rank; rec[k + 7] = tr.kind + tr.tint;
      rk[q] = tr.rank;
      if (tr.kind > 0) lb[m++] = q; else la[n++] = q;
      q++;
      if (tr.y < lo) lo = tr.y; if (tr.y + tr.h > hi) hi = tr.y + tr.h;
    }
    const b = { bi, bj, x: T.CX0 + (bi + 0.5) * BL * CELL, z: T.CZ0 + (bj + 0.5) * BL * CELL, y: (lo + hi) / 2, near: null, far: null, blob: null, blobFar: null, ca: null, cb: null, n: q };
    if (q === 0) return b;
    const sph = new THREE.Sphere(new THREE.Vector3(b.x, b.y, b.z), Math.hypot(BL * CELL * 0.71 + 8, (hi - lo) / 2 + 4));
    if (n) { const c = b.ca = pack(la, n); b.near = instanced(GEO.near, c.p, c.v, n, sph, matFringe); b.far = instanced(GEO.far, c.p, c.v, n, sph); }
    if (m) { const c = b.cb = pack(lb, m); b.blob = instanced(GEO.blob, c.p, c.v, m, sph); b.blobFar = instanced(GEO.blobFar, c.p, c.v, m, sph); }
    return b;
  }
  function drop(b) {
    for (const m of [b.near, b.far, b.blob, b.blobFar]) if (m) { scene.remove(m); m.geometry.dispose(); }
  }
  // how many of a rank-sorted set are within their range at distance d
  function upTo(c, lim) {
    if (lim >= 1) return c.n;
    let a = 0, e = c.n;
    while (a < e) { const mid = (a + e) >> 1; if (c.ranks[mid] < lim) a = mid + 1; else e = mid; }
    return a;
  }

  // every tree within the card radius of (cx, cz) goes into the pool of its kind
  function fillCards(cx, cz) {
    for (const p of pools) p.n = 0;
    const R = cardR;
    if (R > 0) {
      const ci0 = Math.max(0, Math.floor((cx - R - T.CX0) / CELL)), ci1 = Math.min(NCI - 1, Math.floor((cx + R - T.CX0) / CELL)), cj0 = Math.max(0, Math.floor((cz - R - T.CZ0) / CELL)), cj1 = Math.min(NCJ - 1, Math.floor((cz + R - T.CZ0) / CELL));
      for (let cj = cj0; cj <= cj1; cj++) for (let ci = ci0; ci <= ci1; ci++) {
        const t = T.fine[(cj >> 7) * T.NX + (ci >> 7)];
        if (!t || t.state !== 2 || !treeOf(ci, cj, t)) continue;
        if (Math.hypot(tr.x - cx, tr.z - cz) >= R) continue;
        const p = pools[tr.kind], k = p.n * 4;
        if (p.n >= CARD_MAX) continue;
        p.P.array[k] = tr.x; p.P.array[k + 1] = tr.y - 0.3; p.P.array[k + 2] = tr.z; p.P.array[k + 3] = tr.h;
        p.V.array[k] = tr.r; p.V.array[k + 1] = tr.rot; p.V.array[k + 2] = tr.rank; p.V.array[k + 3] = tr.kind + tr.tint;
        p.n++;
      }
    }
    cardTrees = 0; cardTris = 0;
    for (const p of pools) {
      p.mesh.geometry.instanceCount = p.n; p.mesh.visible = p.n > 0;
      if (p.n) { p.P.clearUpdateRanges(); p.P.addUpdateRange(0, p.n * 4); p.P.needsUpdate = true; p.V.clearUpdateRanges(); p.V.addUpdateRange(0, p.n * 4); p.V.needsUpdate = true; }
      cardTrees += p.n; cardTris += p.n * p.tris;
    }
    uCard.value.set(cx, cz, R);
  }

  const ob = { x: 0, z: 0, r: 0, top: 0, kind: 'Baum', id: 0 };
  let frame = 0, count = 0, tris = 0, shown = 0, built = 0, cardBuilt = -1, cardAt = 0;
  return {
    get count() { return count; },
    stats: () => ({ trees: count, shown, tris: tris + cardTris, cards: cardTrees, blocks: blocks.size }),
    setRange(r, nr, cr = 150) { range = r; nearR = nr; cardR = cr; cardBuilt = -1; for (const m of [mat, matFringe, cardMat]) m.uniforms.uRange.value = r; },
    // trees close to a point, for the collision
    forNear(x, z, cb) {
      const ci0 = Math.floor((x - T.CX0) / CELL), cj0 = Math.floor((z - T.CZ0) / CELL);
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const ci = ci0 + di, cj = cj0 + dj;
        if (ci < 0 || cj < 0 || ci >= NCI || cj >= NCJ) continue;
        const t = T.fine[(cj >> 7) * T.NX + (ci >> 7)];
        if (!t || t.state !== 2 || !treeOf(ci, cj, t) || tr.kind === 2) continue;
        ob.x = tr.x; ob.z = tr.z; ob.r = tr.r * 0.42; ob.top = tr.y + tr.h * 0.88; ob.id = cj * 4096 + ci;
        cb(ob);
      }
    },
    update(cam) {
      frame++;
      const S = BL * CELL, R = range + S * 0.75;
      const i0 = Math.floor((cam.x - R - T.CX0) / S), i1 = Math.floor((cam.x + R - T.CX0) / S), j0 = Math.floor((cam.z - R - T.CZ0) / S), j1 = Math.floor((cam.z + R - T.CZ0) / S);
      let todo = null, td = 1e9;
      tris = 0; shown = 0;
      for (let j = Math.max(0, j0); j <= Math.min(T.NY * 2 - 1, j1); j++) for (let i = Math.max(0, i0); i <= Math.min(T.NX * 2 - 1, i1); i++) {
        const k = j * 4096 + i, cx = T.CX0 + (i + 0.5) * S, cz = T.CZ0 + (j + 0.5) * S, d = Math.hypot(cx - cam.x, cz - cam.z);
        const b = blocks.get(k);
        if (b) {
          b.seen = frame;
          if (!b.n) continue;
          // nearest point of the block (it also lies above or below the eye)
          const dn = Math.hypot(Math.max(0, Math.abs(cx - cam.x) - S / 2), Math.max(0, Math.abs(cz - cam.z) - S / 2), Math.max(0, Math.abs(b.y - cam.y) - 120));
          const lim = 1.15 - dn / range, near = dn < nearR;
          if (b.ca) { const c = lim < 0.16 ? 0 : upTo(b.ca, lim); b.near.visible = near && c > 0; b.far.visible = !near && c > 0; (near ? b.near : b.far).geometry.instanceCount = c; tris += c * (near ? TRIS.near : TRIS.far); shown += c; }
          if (b.cb) { const c = lim < 0.16 ? 0 : upTo(b.cb, lim); b.blob.visible = near && c > 0; b.blobFar.visible = !near && c > 0; (near ? b.blob : b.blobFar).geometry.instanceCount = c; tris += c * (near ? TRIS.blob : TRIS.blobFar); shown += c; }
        } else if (d < R && d < td) { const t = T.fine[(j >> 1) * T.NX + (i >> 1)]; if (t && t.state === 2) { td = d; todo = [i, j, t, k]; } }
      }
      if (todo) { const b = buildBlock(todo[0], todo[1], todo[2]); b.seen = frame; blocks.set(todo[3], b); count += b.n; built++; }
      // the card patch follows the eye (and is filled again when new ground has arrived under it)
      const c = uCard.value, moved = Math.hypot(cam.x - c.x, cam.z - c.y);
      if (moved > 14 || (cardBuilt !== built && frame - cardAt > 20)) { fillCards(cam.x, cam.z); cardBuilt = built; cardAt = frame; }
      if (frame % 30 === 0) for (const [k, b] of blocks) if (frame - b.seen > 90) { drop(b); blocks.delete(k); count -= b.n; }
    },
  };
}
