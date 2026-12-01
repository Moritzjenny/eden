import * as THREE from './vendor/three.module.min.js';

// Trees built from alpha-tested "cards": every branch / leaf cluster is a textured quad,
// so the silhouette shows real twigs, needles and leaves instead of solid cones.
// One procedurally painted atlas: left half = spruce branch, right half = leaf cluster.

let seed = 99;
const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

function paintAtlas() {
  const S = 512;
  const c = document.createElement('canvas'); c.width = S * 2; c.height = S;
  const g = c.getContext('2d');
  g.clearRect(0, 0, S * 2, S);
  // --- spruce branch: twig from left to right with drooping side twigs full of needles
  const needle = (x, y, ang, len, col) => {
    g.strokeStyle = col; g.lineWidth = 3.2;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len); g.stroke();
  };
  const greens = ['#2f6326', '#3b7530', '#478236', '#57943e', '#68a448', '#7ab352'];
  const twig = (x0, y0, ang, len, depth) => {
    const steps = Math.floor(len / 5);
    let x = x0, y = y0;
    g.strokeStyle = '#4a3322'; g.lineWidth = depth === 0 ? 5 : 2.5;
    g.beginPath(); g.moveTo(x, y);
    for (let i = 0; i < steps; i++) {
      const t = i / steps;
      const a = ang + t * 0.25;
      x += Math.cos(a) * 5; y += Math.sin(a) * 5;
      g.lineTo(x, y);
    }
    g.stroke();
    x = x0; y = y0;
    for (let i = 0; i < steps; i++) {
      const t = i / steps, a = ang + t * 0.25;
      x += Math.cos(a) * 5; y += Math.sin(a) * 5;
      const nl = (depth === 0 ? 26 : 16) * (1 - t * 0.6);
      for (const s of [-1, 1]) for (let k = 0; k < 3; k++) {
        needle(x + rnd() * 3, y + rnd() * 3, a + s * (0.9 + rnd() * 0.6), nl * (0.6 + rnd() * 0.5), greens[Math.floor(rnd() * greens.length)]);
      }
      if (depth === 0 && i % 7 === 3 && t < 0.8) for (const s of [-1, 1]) twig(x, y, a + s * 0.75, len * (0.42 - t * 0.3), 1);
    }
  };
  g.fillStyle = '#3b7029';
  g.beginPath(); g.moveTo(6, S / 2);
  for (let i = 0; i <= 40; i++) { const t = i / 40, x = 6 + t * S * 0.94, w = (1 - t * 0.85) * S * 0.36 * (0.8 + 0.35 * Math.sin(t * 37)); g.lineTo(x, S / 2 - w - t * 12); }
  for (let i = 40; i >= 0; i--) { const t = i / 40, x = 6 + t * S * 0.94, w = (1 - t * 0.85) * S * 0.36 * (0.8 + 0.35 * Math.cos(t * 41)); g.lineTo(x, S / 2 + w - t * 12); }
  g.closePath(); g.fill();
  twig(10, S / 2, -0.06, S * 0.95, 0);
  // --- leaf cluster: many small leaves around a few twigs
  const ox = S;
  const lg = ['#2f6a1e', '#3d7e24', '#4c8f2c', '#5aa034', '#6aae3c', '#7cba46'];
  g.fillStyle = '#3f7a28';
  for (let i = 0; i < 9; i++) { const a = rnd() * 6.28, r = rnd() * S * 0.18; g.beginPath(); g.arc(ox + S / 2 + Math.cos(a) * r, S / 2 + Math.sin(a) * r, S * 0.2, 0, 6.28); g.fill(); }
  for (let i = 0; i < 700; i++) {
    const a = rnd() * Math.PI * 2, r = Math.pow(rnd(), 0.6) * S * 0.46;
    const x = ox + S / 2 + Math.cos(a) * r, y = S / 2 + Math.sin(a) * r * 0.9;
    const s = 9 + rnd() * 9;
    g.save(); g.translate(x, y); g.rotate(rnd() * Math.PI * 2);
    g.fillStyle = lg[Math.floor(rnd() * lg.length)];
    g.beginPath(); g.ellipse(0, 0, s, s * 0.5, 0, 0, Math.PI * 2); g.fill();
    g.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 4;
  return t;
}

// quad from p (attachment) along dir with width w, tilted; u range picks the atlas half
function pushCard(B, p, dir, side, len, wid, u0, u1, colIn, colOut, nOut) {
  const a = p, b = p.clone().addScaledVector(dir, len);
  const s = side.clone().multiplyScalar(wid / 2);
  const v = [a.clone().sub(s), a.clone().add(s), b.clone().add(s), b.clone().sub(s)];
  const uv = [[u0, 0], [u0, 1], [u1, 1], [u1, 0]];
  const base = B.P.length / 3;
  v.forEach((q, i) => {
    B.P.push(q.x, q.y, q.z);
    B.N.push(nOut.x, nOut.y, nOut.z);
    B.U.push(uv[i][0], uv[i][1]);
    const c = i < 2 ? colIn : colOut; B.C.push(c.r, c.g, c.b);
  });
  B.I.push(base, base + 1, base + 2, base, base + 2, base + 3);
}
function finish(B) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(B.P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(B.N, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(B.U, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(B.C, 3));
  g.setIndex(B.I);
  return g;
}
function addTrunk(B, H, r0, r1, col) {
  const t = new THREE.CylinderGeometry(r1, r0, H, 6).translate(0, H / 2, 0);
  const p = t.attributes.position, n = t.attributes.normal, base = B.P.length / 3;
  for (let i = 0; i < p.count; i++) { B.P.push(p.getX(i), p.getY(i), p.getZ(i)); B.N.push(n.getX(i), n.getY(i), n.getZ(i)); B.U.push(0.49, 0.5); B.C.push(col.r, col.g, col.b); }
  for (let i = 0; i < t.index.count; i++) B.I.push(base + t.index.getX(i));
}

function addCore(B, geo, col) {
  const p = geo.attributes.position, n = geo.attributes.normal, base = B.P.length / 3;
  for (let i = 0; i < p.count; i++) { B.P.push(p.getX(i), p.getY(i), p.getZ(i)); B.N.push(n.getX(i), n.getY(i), n.getZ(i)); B.U.push(0.12, 0.5); B.C.push(col.r, col.g, col.b); }
  if (geo.index) for (let i = 0; i < geo.index.count; i++) B.I.push(base + geo.index.getX(i));
  else for (let i = 0; i < p.count; i++) B.I.push(base + i);
}
export function spruceCards(H, R, tiers, perTier) {
  const B = { P: [], N: [], U: [], C: [], I: [] };
  addTrunk(B, H * 0.92, 0.32 * R / 3, 0.06, new THREE.Color('#4a3424'));
  const dark = new THREE.Color('#9aa88c'), light = new THREE.Color('#ffffff');
  const up = new THREE.Vector3(0, 1, 0);
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1);
    const y = H * (0.16 + 0.8 * f);
    const r = R * (1 - f * 0.85) * (0.85 + rnd() * 0.3);
    const n = Math.max(3, Math.round(perTier * (1 - f * 0.45)));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2 + rnd() * 0.5 + t * 1.3;
      const out = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const droop = -0.25 - 0.25 * (1 - f) + rnd() * 0.1;
      const dir = out.clone().multiplyScalar(Math.cos(droop)).setY(Math.sin(droop)).normalize();
      const side = new THREE.Vector3().crossVectors(dir, up).normalize();
      // tilt the card a little around its axis so it is never seen exactly edge-on
      side.applyAxisAngle(dir, 0.35 + rnd() * 0.3);
      const nOut = out.clone().multiplyScalar(0.8).setY(0.6).normalize();
      const shade = dark.clone().lerp(light, 0.35 + 0.65 * f);
      pushCard(B, new THREE.Vector3(0, y, 0), dir, side, r * 1.05, r * 0.75, 0.0, 0.5, shade.clone().multiplyScalar(0.7), shade, nOut);
    }
  }
  // tip
  pushCard(B, new THREE.Vector3(0, H * 0.9, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 0, 0), H * 0.14, R * 0.25, 0.0, 0.5, light, light, up);
  pushCard(B, new THREE.Vector3(0, H * 0.9, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1), H * 0.14, R * 0.25, 0.0, 0.5, light, light, up);
  return finish(B);
}

export function leafCards(H, R, clusters) {
  const B = { P: [], N: [], U: [], C: [], I: [] };
  addTrunk(B, H * 0.6, 0.35, 0.12, new THREE.Color('#5a4232'));
  const cy = H * 0.68;
  const dark = new THREE.Color('#a8b498'), light = new THREE.Color('#ffffff');
  for (let i = 0; i < clusters; i++) {
    // random point in an ellipsoid crown, card faces roughly outward
    const th = rnd() * Math.PI * 2, ph = Math.acos(rnd() * 1.6 - 0.6), rr = R * (0.45 + rnd() * 0.55);
    const o = new THREE.Vector3(Math.sin(ph) * Math.cos(th) * rr, Math.cos(ph) * rr * 0.8, Math.sin(ph) * Math.sin(th) * rr);
    const nOut = o.clone().normalize();
    const side = new THREE.Vector3(-nOut.z, 0, nOut.x).normalize();
    const updir = new THREE.Vector3().crossVectors(nOut, side).normalize();
    const size = R * (0.75 + rnd() * 0.4);
    const centre = new THREE.Vector3(0, cy, 0).add(o);
    const p = centre.clone().addScaledVector(updir, -size / 2);
    const shade = dark.clone().lerp(light, 0.45 + 0.55 * (o.y / R * 0.5 + 0.5));
    pushCard(B, p, updir, side, size, size, 0.5, 1.0, shade, shade, nOut);
  }
  return finish(B);
}

export function createFoliageMaterial(timeUniform, lod = null) {
  const mat = new THREE.MeshLambertMaterial({ map: paintAtlas(), vertexColors: true, alphaTest: 0.25, alphaToCoverage: true, side: THREE.DoubleSide });
  mat.onBeforeCompile = sh => {
    sh.uniforms.uTime = timeUniform;
    if (lod) { sh.uniforms.uCam = lod.cam; sh.uniforms.uNear = lod.near; }
    // foliage: light both sides of a card the same (no dark backs)
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n  normal = normalize(vNormal);');
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;' + (lod ? '\nuniform vec3 uCam; uniform float uNear;' : ''))
      .replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
      vec3 ip = instanceMatrix[3].xyz;
      float sway = sin(uTime * 1.3 + ip.x * 0.05 + ip.z * 0.03) * 0.5 + sin(uTime * 2.9 + ip.x * 0.11) * 0.2;
      float flut = sin(uTime * 6.0 + position.x * 3.0 + position.z * 2.0) * 0.04;
      transformed.x += sway * position.y * position.y * 0.0025 + flut * position.y * 0.1;
      transformed.z += sway * position.y * position.y * 0.0015;
      ${lod ? 'if (distance(ip.xz, uCam.xz) > uNear) transformed = vec3(0.0, -1e5, 0.0);' : ''}
      #endif`);
  };
  mat.customProgramCacheKey = () => 'foliage' + (lod ? 'lod' : '');
  return mat;
}
