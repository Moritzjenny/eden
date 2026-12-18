import * as THREE from './vendor/three.module.min.js';
import { createRagdoll, RAG_N } from './ragdoll.js';

// Wingsuit pilot, modelled in metres (a 1.80 m person, scaled up a little for the camera).
// Pilot frame: +z = head, -y = belly / face, +y = back, the pilot's right side is -x.
// Origin: middle of the torso, 1.26 m above the soles.
// The body is lofted from cross-sections, the limbs have joints, the wings are inflated double surfaces.

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const sp = (v, e) => Math.sign(v) * Math.pow(Math.abs(v), e);

// ---------- geometry helpers ----------
// Catmull-Rom through rows of numbers, m samples per span
function refine(rows, m = 3) {
  const out = [], n = rows.length, W = rows[0].length;
  const g = i => rows[clamp(i, 0, n - 1)];
  for (let i = 0; i < n - 1; i++) for (let s = 0; s < m; s++) {
    const t = s / m, p0 = g(i - 1), p1 = g(i), p2 = g(i + 1), p3 = g(i + 2), r = [];
    for (let c = 0; c < W; c++) r.push(0.5 * (2 * p1[c] + (p2[c] - p0[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t * t + (3 * p1[c] - p0[c] - 3 * p2[c] + p3[c]) * t * t * t));
    out.push(r);
  }
  out.push(rows[n - 1].slice());
  return out;
}
// cross-sections along z: [z, rx, rFront(-y), rBack(+y), x, y, n] (n = superellipse exponent, 2 = ellipse)
const norm = secs => secs.map(([z, rx, rf = rx, rb = rf, x = 0, y = 0, n = 2]) => [z, rx, rf, rb, x, y, n]);
function ringPoint(r, a, off, out) {
  const c = Math.cos(a), s = Math.sin(a), e = 2 / Math.max(1.5, r[6]);
  return out.set(r[4] + sp(c, e) * Math.max(r[1] + off, 1e-4), r[5] + sp(s, e) * Math.max((s < 0 ? r[2] : r[3]) + off, 1e-4), r[0]);
}
function rowAt(rows, z) {
  const up = rows[rows.length - 1][0] > rows[0][0];
  let i = 0; while (i < rows.length - 2 && (up ? rows[i + 1][0] < z : rows[i + 1][0] > z)) i++;
  const A = rows[i], B = rows[i + 1], t = clamp((z - A[0]) / (B[0] - A[0]), 0, 1);
  return A.map((v, c) => v + (B[c] - v) * t);
}
const _v = new THREE.Vector3();
function loft(secs, seg = 18, m = 3) {
  const rows = m > 1 ? refine(norm(secs), m) : norm(secs), N = rows.length;
  const flip = rows[N - 1][0] < rows[0][0];
  const pos = [], idx = [];
  for (const r of rows) for (let k = 0; k < seg; k++) { ringPoint(r, k / seg * Math.PI * 2, 0, _v); pos.push(_v.x, _v.y, _v.z); }
  const tri = (a, b, c) => flip ? idx.push(a, c, b) : idx.push(a, b, c);
  for (let i = 0; i < N - 1; i++) for (let k = 0; k < seg; k++) {
    const a = i * seg + k, b = i * seg + (k + 1) % seg, c = a + seg, d = b + seg;
    tri(a, b, c); tri(b, d, c);
  }
  const c0 = pos.length / 3, o = (N - 1) * seg;
  pos.push(rows[0][4], rows[0][5], rows[0][0], rows[N - 1][4], rows[N - 1][5], rows[N - 1][0]);
  for (let k = 0; k < seg; k++) { tri(c0, (k + 1) % seg, k); tri(c0 + 1, o + k, o + (k + 1) % seg); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}
// the suit print is projected from above (pilot frame), so it runs across body and wings without seams
const UVK = 0.42;
function planar(g, ox = 0, oz = 0) {
  const p = g.attributes.position, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) { uv[i * 2] = (p.getX(i) + ox) * UVK + 0.5; uv[i * 2 + 1] = (p.getZ(i) + oz) * UVK + 0.62; }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}
// a patch on a lofted surface: angle a0..a1 around, z from zLo(t)..zHi(t), lifted by `off`
function patch(rows, a0, a1, zLo, zHi, off, nu = 20, nv = 6) {
  const pos = [], idx = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const t = i / nu, a = lerp(a0, a1, t), z = lerp(zLo(t), zHi(t), j / nv);
    ringPoint(rowAt(rows, z), a, off, _v); pos.push(_v.x, _v.y, _v.z);
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1; idx.push(a, b, c, b, d, c); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}
// flat webbing along points [x, y, z, nx, ny, nz] (n = outward direction of the body there)
function strap(pts, w, th = 0.006, m = 4) {
  const rows = refine(pts, m), pos = [], idx = [];
  const T = new THREE.Vector3(), Nn = new THREE.Vector3(), S = new THREE.Vector3();
  rows.forEach((r, i) => {
    const a = rows[Math.max(0, i - 1)], b = rows[Math.min(rows.length - 1, i + 1)];
    T.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    Nn.set(r[3], r[4], r[5]).normalize(); S.crossVectors(T, Nn).normalize(); Nn.crossVectors(S, T).normalize();
    for (const [u, v] of [[-1, 0], [-1, 1], [1, 1], [1, 0]]) { _v.set(r[0], r[1], r[2]).addScaledVector(S, u * w / 2).addScaledVector(Nn, v * th); pos.push(_v.x, _v.y, _v.z); }
  });
  for (let i = 0; i < rows.length - 1; i++) for (let k = 0; k < 3; k++) { const a = i * 4 + k, b = a + 1, c = a + 4, d = c + 1; idx.push(a, c, b, b, c, d); }
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx); g = g.toNonIndexed(); g.computeVertexNormals();
  return g;
}
// one geometry from several; entries may be [geometry, colour] to bake vertex colours (few draw calls per pilot)
const _col = new THREE.Color();
function merge(list) {
  const items = list.map(e => Array.isArray(e) ? e : [e, null]);
  let n = 0; for (const [g] of items) n += (g.index ? g.index.count : g.attributes.position.count);
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = items[0][1] ? new Float32Array(n * 3) : null;
  let o = 0;
  for (const [g0, c] of items) {
    const g = g0.index ? g0.toNonIndexed() : g0;
    if (!g.attributes.normal) g.computeVertexNormals();
    pos.set(g.attributes.position.array, o); nor.set(g.attributes.normal.array, o);
    if (col) { _col.set(c); for (let i = 0; i < g.attributes.position.count; i++) { col[o + i * 3] = _col.r; col[o + i * 3 + 1] = _col.g; col[o + i * 3 + 2] = _col.b; } }
    o += g.attributes.position.array.length;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  if (col) g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}
const BLACK = '#141518', DARK = '#23262c', WEB = '#17181b', STEEL = '#aab0b9', RED = '#e0242e', GREEN = '#39d353';
const at = (g, x, y, z) => g.translate(x, y, z);

// ---------- textures ----------
function paintSuit() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#f4f1ea'; g.fillRect(0, 0, 512, 512);
  const cols = ['#ff3f8e', '#ff8a1f', '#ffd23a', '#2f9bff', '#8b5cf6', '#2fd0c0'];
  let s = 7; const r = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  for (let i = 0; i < 26; i++) {
    const x = r() * 512, y = r() * 512, rad = 36 + r() * 64;
    const col = cols[Math.floor(r() * cols.length)];
    for (const [dx, dy] of [[0, 0], [512, 0], [-512, 0], [0, 512], [0, -512]]) {
      const grd = g.createRadialGradient(x + dx, y + dy, 2, x + dx, y + dy, rad);
      grd.addColorStop(0, col + 'dd'); grd.addColorStop(0.5, col + '88'); grd.addColorStop(1, col + '00');
      g.fillStyle = grd;
      g.beginPath();
      let q = i * 131 + 3; const rq = () => { q = (q * 16807) % 2147483647; return (q - 1) / 2147483646; };
      for (let k = 0; k <= 14; k++) { const a = k / 14 * Math.PI * 2, rr = rad * (0.6 + rq() * 0.5); g.lineTo(x + dx + Math.cos(a) * rr, y + dy + Math.sin(a) * rr * 0.8); }
      g.fill();
    }
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
// A single print, mirrored across the spine. The same planar UVs span the
// leg wing, torso and both arms, even while the ribs flex in a turn.
function raceSuit(colour) {
  const c = document.createElement('canvas'); c.width = c.height = 1024;
  const g = c.getContext('2d');
  g.scale(2,2);
  const ink = '#101d2a', ice = '#f5f8ff';
  g.fillStyle = ink; g.fillRect(0,0,512,512);
  const band = (y, w, col) => {
    g.fillStyle = col; g.beginPath();
    g.moveTo(256,y); g.lineTo(500,y-223); g.lineTo(500,y-223+w);
    g.lineTo(256,y+w); g.fill();
  };
  for (const sign of [-1,1]) {
    g.save(); g.translate(256,0); g.scale(sign,1); g.translate(-256,0);
    band(192,94,colour); band(295,9,ice); band(316,3,ice);
    band(360,22,'#293b4e'); band(408,64,ice); band(445,14,colour);
    for(let i=0;i<12;i++) band(248+i*3,1,'#111c2926');
    g.restore();
  }
  // Reinforced cuffs, reflective piping, wing insignia and a Swiss flag.
  g.fillStyle = colour; g.fillRect(0,459,512,9);
  g.fillStyle = ink; g.fillRect(0,468,512,44);
  g.save(); g.translate(256,348); g.scale(0.86,0.86); g.translate(-29,-17);
  g.fillStyle = ice;
  g.fill(new Path2D('M0 2h19l10 10L39 2h19L41 16h-6l-6 7-6-7h-6zm13 16h9l7 8 7-8h9L29 34zM24 2h10l-5 6z'));
  g.restore();
  g.fillStyle = '#ec2534'; g.fillRect(246,261,20,20);
  g.fillStyle = '#fff'; g.fillRect(250,269,12,4); g.fillRect(254,265,4,12);
  g.fillStyle = '#ffffff14';
  for (let k=0;k<512;k+=3) { g.fillRect(k,0,0.5,512); g.fillRect(0,k,512,0.5); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

// helmet paint, seen from the side: u = front -> back, v = bottom -> top; bands sweep back from the visor pivot
function paintHelmet(base, bands) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, 256, 256);
  const n = bands.length, sm = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  for (let i = 0; i < n; i++) {
    g.fillStyle = bands[i]; g.beginPath();
    const edge = (u, k) => { const w = 0.6 / n * sm(0.3, 0.95, u); return 0.5 + 0.1 * sm(0.3, 1, u) + (k - n / 2) * w; };
    for (let x = 70; x <= 256; x += 6) g.lineTo(x, 256 - edge(x / 256, i) * 256);
    for (let x = 256; x >= 70; x -= 6) g.lineTo(x, 256 - edge(x / 256, i + 1) * 256);
    g.fill();
  }
  g.fillStyle = '#15171b'; g.fillRect(0, 244, 256, 12);                    // rubber trim at the rim
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

// ---------- materials ----------
// a cheap analytic sky / ground reflection for glossy parts (there is no environment map in the scene)
function gloss(m, k, f0, tintA = [1, 1, 1], tintB = tintA) {
  const v3 = c => `vec3(${c.map(x => x.toFixed(3)).join(',')})`;
  m.onBeforeCompile = sh => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `
      { vec3 vd = normalize(vViewPosition);
        vec3 rw = normalize((vec4(reflect(-vd, normal), 0.0) * viewMatrix).xyz);
        float fr = pow(1.0 - clamp(dot(vd, normal), 0.0, 1.0), 4.0);
        float ridge = 0.05 * sin(15.0 * rw.x + rw.z) + 0.026 * cos(28.0 * rw.z);
        vec3 env = mix(vec3(0.09, 0.13, 0.17), mix(vec3(1.0, 1.0, 1.0), vec3(0.2, 0.42, 0.9), smoothstep(0.0, 0.6, rw.y)), smoothstep(-0.025, 0.012, rw.y - ridge));
        env += vec3(2.8,1.65,0.75) * pow(max(0.0, dot(rw,normalize(vec3(0.5,0.3,-0.8)))), 110.0);
        outgoingLight += env * mix(${v3(tintA)}, ${v3(tintB)}, fr) * (${f0.toFixed(3)} + ${(1 - f0).toFixed(3)} * fr) * ${k.toFixed(3)}; }
      #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'gloss' + [k, f0, ...tintA, ...tintB].join('_');
  return m;
}
// wing fabric: seams along the ribs, pillow shading, binding tape at the trailing edge, mesh inlets underneath
function ribMaterial(map, cells) {
  const m = new THREE.MeshStandardMaterial({ map, roughness: 0.6, metalness: 0.0 });
  m.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', 'attribute vec2 aCell;\nvarying vec2 vCell;\n#include <common>').replace('#include <begin_vertex>', '#include <begin_vertex>\nvCell = aCell;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', 'varying vec2 vCell;\n#include <common>').replace('#include <map_fragment>', `#include <map_fragment>
      float cx = vCell.x * ${cells.toFixed(1)};
      float cell = fract(cx);
      float under = step(1.0, vCell.y);
      float vv = under > 0.5 ? 2.0 - vCell.y : vCell.y;
      float groove = smoothstep(0.0, 0.14, cell) * smoothstep(1.0, 0.86, cell);
      diffuseColor.rgb *= 0.74 + 0.26 * groove;
      diffuseColor.rgb *= 0.88 + 0.12 * smoothstep(0.0, 0.12, vv) * smoothstep(1.0, 0.8, vv);
      diffuseColor.rgb *= 1.0 - 0.22 * under;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03), smoothstep(0.955, 0.975, vv));
      float inlet = under * smoothstep(0.05, 0.065, vv) * smoothstep(0.2, 0.185, vv) * smoothstep(0.16, 0.24, cell) * smoothstep(0.84, 0.76, cell) * step(0.5, mod(floor(cx), 2.0));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.02), inlet);`)
      .replace('#include <opaque_fragment>', `
        // Backlight through the inflated nylon and a soft grazing highlight.
        float edge = pow(1.0 - clamp(dot(normalize(vViewPosition),normal),0.,1.),3.);
        outgoingLight += vec3(0.14,0.18,0.24) * edge;
        #if NUM_DIR_LIGHTS > 0
          float through = max(0., dot(-normal, directionalLights[0].direction));
          outgoingLight += diffuseColor.rgb * (0.13 + 0.105 * directionalLights[0].color * through);
        #endif
        #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'rib2_' + cells;
  return m;
}

// ---------- static parts (shared by all pilots) ----------
// torso: crotch -> neck
const TORSO = [
  [-0.47, 0.04, 0.035, 0.035], [-0.445, 0.11, 0.078, 0.085, 0, 0, 2.3], [-0.39, 0.162, 0.1, 0.112, 0, 0, 2.4], [-0.31, 0.176, 0.106, 0.116, 0, 0, 2.5],
  [-0.22, 0.167, 0.106, 0.104, 0, 0, 2.5], [-0.12, 0.154, 0.102, 0.094, 0, 0, 2.5], [-0.02, 0.162, 0.11, 0.1, 0, 0, 2.5], [0.08, 0.176, 0.12, 0.108, 0, 0, 2.5],
  [0.17, 0.186, 0.116, 0.108, 0, 0, 2.5], [0.23, 0.18, 0.1, 0.098, 0, 0, 2.4], [0.268, 0.138, 0.082, 0.086, 0, 0, 2.3], [0.298, 0.086, 0.068, 0.072, 0, 0, 2.1],
  [0.33, 0.06, 0.06, 0.063], [0.41, 0.056, 0.058, 0.058],
];
// helmet shell (full face), head-local: z up, -y = face
const HELMET = [
  [-0.128, 0.07, 0.1, 0.064, 0, 0, 2.2], [-0.112, 0.094, 0.128, 0.088, 0, 0, 2.3], [-0.08, 0.108, 0.146, 0.11, 0, 0, 2.4], [-0.04, 0.116, 0.15, 0.125, 0, 0, 2.3],
  [0.0, 0.12, 0.146, 0.134, 0, 0, 2.2], [0.04, 0.12, 0.14, 0.138, 0, 0, 2.15], [0.078, 0.113, 0.128, 0.133, 0, 0, 2.1], [0.108, 0.096, 0.108, 0.115],
  [0.13, 0.068, 0.076, 0.083], [0.143, 0.034, 0.038, 0.042], [0.147, 0.006, 0.006, 0.006],
];
const SH = { x: 0.178, y: 0.004, z: 0.222 }, UPPER = 0.29, FORE = 0.262;      // shoulder joint, arm segment lengths
const HIP = { x: 0.094, y: 0, z: -0.36 }, THIGH = 0.41, SHIN = 0.41;          // hip joint, leg segment lengths
let PARTS = null;
function parts() {
  if (PARTS) return PARTS;
  const P = {};
  const torsoRows = refine(norm(TORSO), 3);
  const torsoY = (x, z, back) => { const r = rowAt(torsoRows, z), n = r[6]; return r[5] + (back ? 1 : -1) * (back ? r[3] : r[2]) * Math.pow(Math.max(0, 1 - Math.pow(Math.min(1, Math.abs(x) / r[1]), n)), 1 / n); };
  P.torso = planar(loft(TORSO, 24, 3));
  const collar = loft([[0.3, 0.07, 0.066, 0.07], [0.33, 0.066, 0.066, 0.068], [0.37, 0.07, 0.07, 0.07], [0.385, 0.06, 0.06, 0.06]], 16, 2);
  // limbs (built along z, turned outwards later)
  P.upper = loft([[-0.06, 0.03], [-0.02, 0.064], [0.03, 0.071], [0.1, 0.064], [0.2, 0.058], [UPPER, 0.055], [UPPER + 0.04, 0.03]], 14, 2);
  P.fore = loft([[-0.04, 0.03], [0, 0.054], [0.07, 0.056], [0.16, 0.05], [0.235, 0.044], [FORE, 0.042], [FORE + 0.02, 0.03]], 14, 2);
  P.cuff = loft([[FORE - 0.035, 0.046], [FORE - 0.03, 0.05], [FORE + 0.008, 0.05], [FORE + 0.014, 0.044]], 14, 1);
  P.thigh = loft([[0.07, 0.05], [0.02, 0.092, 0.094, 0.098], [-0.08, 0.094, 0.096, 0.094], [-0.2, 0.084, 0.086, 0.082], [-0.32, 0.072, 0.072, 0.07], [-THIGH, 0.066, 0.066, 0.064], [-THIGH - 0.04, 0.04]], 16, 2);
  P.shin = loft([[0.04, 0.04], [0, 0.064, 0.062, 0.064], [-0.1, 0.064, 0.056, 0.073], [-0.2, 0.058, 0.052, 0.064], [-0.3, 0.05, 0.048, 0.052], [-0.37, 0.047, 0.047, 0.047], [-SHIN - 0.02, 0.04]], 16, 2);
  // bootie: foot-local z = forward, y = up; the sole is flat
  const FOOT = [[-0.082, 0.02, 0.02, 0.03], [-0.068, 0.04, 0.05, 0.06], [-0.02, 0.048, 0.054, 0.08], [0.04, 0.051, 0.052, 0.066], [0.09, 0.053, 0.05, 0.046], [0.145, 0.052, 0.046, 0.036], [0.182, 0.044, 0.04, 0.03], [0.205, 0.022, 0.024, 0.018]]
    .map(([z, rx, rf, rb]) => [z, rx, rf, rb, 0, rf - 0.078, 3]);
  P.foot = loft(FOOT, 14, 2).rotateX(Math.PI / 2);
  P.sole = merge([
    loft(FOOT.map(([z, rx, rf]) => [z * 1.02, rx * 1.04, 0.012, 0.006, 0, -0.078, 3.5]), 14, 2),
    loft(FOOT.slice(4).map(([z, rx, rf, rb, x, y, n]) => [z + 0.003, rx + 0.003, rf + 0.002, rb + 0.004, x, y, n]), 14, 2),      // toe cap
  ]).rotateX(Math.PI / 2);
  // glove (left hand, x = along the arm, thumb towards +z); a fist around the wing grip
  const hand = merge([
    loft([[0, 0.04, 0.034, 0.034], [0.03, 0.047, 0.03, 0.03, 0, 0, 2.6], [0.065, 0.05, 0.038, 0.03, 0, 0, 3], [0.1, 0.048, 0.042, 0.03, 0, 0, 3], [0.118, 0.04, 0.038, 0.024, 0, 0, 3], [0.128, 0.018, 0.02, 0.012]], 12, 2).rotateY(Math.PI / 2),
    at(new THREE.CapsuleGeometry(0.015, 0.045, 3, 8).rotateZ(Math.PI / 2).rotateY(-0.5), 0.075, -0.016, 0.05),
  ]);
  // forearm with elbow, glove and (left arm) the altimeter, per side: [left, right]
  P.forearm = [1, -1].map(sx => {
    const list = [[P.fore.clone().rotateY(sx * Math.PI / 2), DARK], [new THREE.SphereGeometry(0.057, 12, 8), DARK], [at(hand.clone().scale(sx, 1, 1), FORE * sx, 0, 0), BLACK]];
    if (sx > 0) list.push([at(new THREE.CylinderGeometry(0.034, 0.036, 0.022, 16), FORE * 0.8, 0.05, 0), BLACK], [at(new THREE.CylinderGeometry(0.029, 0.029, 0.004, 16), FORE * 0.8, 0.062, 0), '#f2f2ee']);
    return merge(list);
  });
  P.shinKnee = merge([P.shin, new THREE.SphereGeometry(0.066, 12, 8)]);
  // helmet
  const hRows = refine(norm(HELMET), 3);
  const shell = loft(HELMET, 28, 3);
  { const p = shell.attributes.position, uv = new Float32Array(p.count * 2);
    for (let i = 0; i < p.count; i++) { uv[i * 2] = (p.getY(i) + 0.15) / 0.29; uv[i * 2 + 1] = (p.getZ(i) + 0.128) / 0.275; }
    shell.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); }
  P.shell = shell;
  const F = -Math.PI / 2, PH = 1.22;
  const lens = s => t => { const q = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(t * 2 - 1), 3.4)), 1 / 3.4); return 0.018 + s * q * (s < 0 ? 0.046 * (1 - 0.3 * (t * 2 - 1) ** 2) : 0.052); };
  P.visor = patch(hRows, F - PH, F + PH, lens(-1), lens(1), 0.0045, 26, 7);
  const lensF = s => t => { const q = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(t * 2 - 1), 4)), 1 / 4); return 0.018 + s * q * (s < 0 ? 0.056 * (1 - 0.25 * (t * 2 - 1) ** 2) : 0.062); };
  const blackBits = [patch(hRows, F - PH - 0.07, F + PH + 0.07, lensF(-1), lensF(1), 0.002, 26, 7)];
  for (const s of [-1, 1]) {                                                  // visor pivots
    ringPoint(rowAt(hRows, 0.018), F + s * (PH + 0.06), 0.002, _v);
    blackBits.push(at(new THREE.CylinderGeometry(0.017, 0.019, 0.01, 12).rotateZ(Math.PI / 2).rotateY(-s * 0.25), _v.x, _v.y, _v.z));
  }
  for (const dx of [-0.03, 0, 0.03]) { ringPoint(rowAt(hRows, -0.075), F + dx / 0.146, 0.001, _v); blackBits.push(at(new THREE.BoxGeometry(0.02, 0.006, 0.006), _v.x, _v.y, _v.z)); }   // chin vents
  // neck roll under the shell
  blackBits.push(at(new THREE.TorusGeometry(0.074, 0.024, 8, 20).rotateZ(Math.PI / 2).scale(1, 1.12, 1), 0, 0.014, -0.118));
  // action camera on top
  const cam = [at(new THREE.BoxGeometry(0.03, 0.03, 0.014), 0, -0.035, 0.145), at(new THREE.BoxGeometry(0.062, 0.036, 0.044), 0, -0.04, 0.174)];
  cam.push(at(new THREE.CylinderGeometry(0.013, 0.013, 0.012, 12), 0.012, -0.061, 0.178));
  blackBits.push(...cam);
  P.helmetBits = merge([...blackBits.map(g => [g, BLACK]), [at(new THREE.CylinderGeometry(0.009, 0.009, 0.004, 12), 0.012, -0.069, 0.178), '#3b4a66']]);

  // ---- rig: container on the back, harness over the suit
  const backY = z => torsoY(0, z, true);
  const CONT = [[-0.268, 0.08, 0.02, 0.03], [-0.25, 0.122, 0.03, 0.062], [-0.2, 0.136, 0.03, 0.084], [-0.06, 0.141, 0.03, 0.09], [0.07, 0.145, 0.03, 0.086], [0.17, 0.148, 0.03, 0.07], [0.225, 0.138, 0.03, 0.05], [0.25, 0.1, 0.02, 0.026]]
    .map(([z, rx, rf, rb]) => [z, rx, rf, rb, 0, backY(z) - 0.012, 3.6]);
  P.container = loft(CONT, 20, 3);
  const cRows = refine(norm(CONT), 3);
  const B = Math.PI / 2;
  // pin-cover flaps down the middle, side flap seams, the gap between reserve and main container
  const flaps = merge([
    patch(cRows, B - 0.42, B + 0.42, () => 0.02, () => 0.215, 0.006, 6, 6),
    patch(cRows, B - 0.36, B + 0.36, () => -0.235, () => -0.005, 0.006, 6, 6),
  ]);
  const trim = [patch(cRows, B - 1.02, B + 1.02, () => -0.004, () => 0.016, 0.003, 12, 1)];
  for (const s of [-1, 1]) trim.push(patch(cRows, B + s * 0.78, B + s * 0.86, () => -0.24, () => 0.225, 0.003, 1, 10));
  // main lift webs: from the container over the shoulders and down the chest, chest strap
  const web = [];
  for (const s of [-1, 1]) {
    const x = 0.098 * s;
    web.push(strap([[x * 0.9, backY(0.2) + 0.05, 0.2, 0, 1, 0.2], [x, backY(0.262) + 0.012, 0.262, 0, 0.7, 0.7], [x, 0.0, 0.287, 0, 0, 1], [x, torsoY(x, 0.262, false) - 0.004, 0.262, 0, -0.7, 0.7],
      [x * 1.05, torsoY(x, 0.18, false) - 0.004, 0.18, 0, -1, 0.1], [x * 1.1, torsoY(x * 1.1, 0.05, false) - 0.004, 0.05, 0, -1, 0], [x * 1.22, torsoY(x * 1.22, -0.1, false) - 0.004, -0.1, 0, -1, 0], [x * 1.4, torsoY(x * 1.4, -0.24, false) - 0.004, -0.24, s * 0.3, -1, 0]], 0.046, 0.007));
    web.push(strap([[x, 0.03, 0.286, 0, 0, 1], [x, torsoY(x, 0.262, false) - 0.008, 0.262, 0, -0.7, 0.7], [x * 1.04, torsoY(x, 0.2, false) - 0.008, 0.2, 0, -1, 0.1]], 0.06, 0.012, 3));   // mud flaps
  }
  web.push(strap([[-0.115, torsoY(0.115, 0.115, false) - 0.008, 0.115, -0.3, -1, 0], [-0.05, torsoY(0.05, 0.115, false) - 0.008, 0.115, 0, -1, 0], [0.05, torsoY(0.05, 0.115, false) - 0.008, 0.115, 0, -1, 0], [0.115, torsoY(0.115, 0.115, false) - 0.008, 0.115, 0.3, -1, 0]], 0.03, 0.006));
  // zips down the front of the suit
  for (const s of [-1, 1]) web.push(strap([[0.035 * s, torsoY(0.035, 0.27, false) - 0.001, 0.27, 0, -1, 0.3], [0.05 * s, torsoY(0.05, 0.1, false) - 0.001, 0.1, 0, -1, 0], [0.07 * s, torsoY(0.07, -0.15, false) - 0.001, -0.15, 0, -1, 0], [0.095 * s, torsoY(0.095, -0.4, false) - 0.001, -0.4, 0, -1, 0]], 0.012, 0.003));
  const webbing = merge([...web, ...trim]);
  // metal: three-ring releases, chest strap buckle, reserve handle
  const metal = [];
  for (const s of [-1, 1]) {
    const x = 0.1 * s, y = torsoY(x, 0.2, false) - 0.022;
    metal.push(at(new THREE.TorusGeometry(0.017, 0.004, 5, 12).rotateX(Math.PI / 2), x, y, 0.215), at(new THREE.TorusGeometry(0.011, 0.003, 5, 10).rotateX(Math.PI / 2), x, y - 0.002, 0.192));
  }
  metal.push(at(new THREE.BoxGeometry(0.036, 0.008, 0.036), 0.03, torsoY(0.03, 0.115, false) - 0.016, 0.115));
  metal.push(at(new THREE.TorusGeometry(0.026, 0.005, 5, 12, Math.PI * 1.4).rotateX(Math.PI / 2).rotateY(0.6), 0.118, torsoY(0.118, 0.035, false) - 0.014, 0.03));
  const steel = merge(metal);
  // cutaway pillow (the pilot's right), pilot chute handle at the bottom of the container
  const cutaway = at(new THREE.CapsuleGeometry(0.017, 0.045, 3, 8).scale(1, 0.75, 1).rotateX(Math.PI / 2), -0.118, torsoY(0.118, 0.035, false) - 0.016, 0.035);
  const pud = at(new THREE.CapsuleGeometry(0.02, 0.03, 3, 8).rotateZ(Math.PI / 2), -0.085, backY(-0.26) + 0.035, -0.272);
  P.torsoBits = merge([[collar, DARK], [flaps, BLACK], [webbing, WEB], [steel, STEEL], [cutaway, RED], [pud, GREEN]]);
  return (PARTS = P);
}

export function createFlier(scene, opts = {}) {
  const rig = new THREE.Group(), pivot = new THREE.Group(), model = new THREE.Group();
  rig.add(pivot); pivot.add(model); scene.add(rig);
  model.scale.setScalar(1.65);
  const P = parts();
  const suitTex = paintSuit();
  const suitMat = new THREE.MeshStandardMaterial({ map: suitTex, roughness: 0.72 });
  const dark = new THREE.MeshStandardMaterial({ color: DARK, roughness: 0.8 });
  const bits = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65, side: THREE.DoubleSide });
  const rubber = new THREE.MeshStandardMaterial({ color: '#2a2c31', roughness: 0.9 });
  const accent = new THREE.MeshStandardMaterial({ color: opts.accent || opts.tint || '#ff6a2a', roughness: 0.65 });
  const helmetMat = gloss(new THREE.MeshStandardMaterial({ map: opts.tint ? paintHelmet(opts.tint, ['#ffffff', '#15171b', '#ffffff']) : paintHelmet('#f6f5f1', ['#ff3f8e', '#ff8a1f', '#ffd23a', '#2fd0c0', '#2f9bff', '#8b5cf6']), roughness: 0.22 }), 0.55, 0.06);
  const visorMat = gloss(new THREE.MeshStandardMaterial({ color: '#070a12', roughness: 0.08, metalness: 0.2 }), 1.3, 0.22, [0.3, 0.55, 1.25], [1.15, 0.55, 0.95]);
  const ARM_CELLS = 8, LEG_CELLS = 7;
  const wingMatA = ribMaterial(suitTex, ARM_CELLS), wingMatL = ribMaterial(suitTex, LEG_CELLS);
  if (opts.tint) for (const m of [suitMat, wingMatA, wingMatL]) m.color.set(opts.tint);

  const add = (geo, mat, parent = model, shadow = true) => { const m = new THREE.Mesh(geo, mat); m.castShadow = shadow; parent.add(m); return m; };
  const group = (parent, x, y, z) => { const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); return g; };

  // torso with rig and harness
  add(P.torso, suitMat); add(P.container, accent); add(P.torsoBits, bits, model, false);
  // head: `head` is turned by the game (looking into the turn), `tilt` holds the pose (looking ahead in flight)
  const head = group(model, 0, -0.004, 0.335), tilt = group(head, 0, 0, 0), helmet = group(tilt, 0, -0.012, 0.118);
  add(P.shell, helmetMat, helmet); add(P.visor, visorMat, helmet, false); add(P.helmetBits, bits, helmet, false);
  // arms: shoulder -> elbow (the glove is part of the forearm)
  const arms = [], legs = [];
  for (const sx of [-1, 1]) {
    const sh = group(model, SH.x * sx, SH.y, SH.z), el = group(sh, UPPER * sx, 0, 0);
    const turn = g => g.clone().rotateY(sx * Math.PI / 2);
    add(turn(P.upper), dark, sh); add(P.forearm[sx > 0 ? 0 : 1], bits, el); add(turn(P.cuff), accent, el, false);
    arms.push({ sh, el, sx });
  }
  // legs: hip -> knee -> ankle
  for (const sx of [-1, 1]) {
    const hip = group(model, HIP.x * sx, HIP.y, HIP.z), knee = group(hip, 0, 0, -THIGH), ankle = group(knee, 0, 0, -SHIN);
    add(planar(P.thigh.clone(), HIP.x * sx, HIP.z), suitMat, hip);
    add(planar(P.shinKnee.clone(), HIP.x * sx, HIP.z - THIGH), suitMat, knee);
    add(planar(P.foot.clone(), HIP.x * sx, HIP.z - THIGH - SHIN), suitMat, ankle); add(P.sole, rubber, ankle, false);
    legs.push({ hip, knee, ankle, sx });
  }

  // ---- wings: closed, inflated surfaces (top + bottom), reshaped every frame
  const makeWing = (cells, nv, mat, flip) => {
    const nu = cells * 4, NV = nv * 2 + 1, n = (nu + 1) * NV;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    const cell = new Float32Array(n * 2);
    for (let i = 0; i <= nu; i++) for (let j = 0; j < NV; j++) { const k = i * NV + j; cell[k * 2] = i / nu; cell[k * 2 + 1] = j / nv; }
    g.setAttribute('aCell', new THREE.BufferAttribute(cell, 2));
    const idx = [];
    for (let i = 0; i < nu; i++) for (let j = 0; j < NV - 1; j++) {
      const a = i * NV + j, b = a + 1, c = a + NV, d = c + 1;
      if (flip) idx.push(a, b, c, b, d, c); else idx.push(a, c, b, b, c, d);
    }
    g.setIndex(idx);
    const m = new THREE.Mesh(g, mat);
    m.castShadow = true; m.frustumCulled = false;
    model.add(m);
    return { m, g, nu, nv, NV, cells, uvDone: false };
  };
  const wingR = makeWing(ARM_CELLS, 7, wingMatA, true), wingL = makeWing(ARM_CELLS, 7, wingMatA, false), wingLeg = makeWing(LEG_CELLS, 7, wingMatL, false);

  const V = () => new THREE.Vector3();
  const _a = V(), _b = V(), _p = V(), _n = V(), _c = V(), _e1 = V(), _e2 = V();
  let time = 0;
  // lead: the leading edge as a polyline (along the arm / across the hips); b0 -> b1: the trailing edge.
  // t0, t1: half thickness at both ends; tip: close the surface at u = 1 (wing tip at the hand)
  // root: optional polyline the inner edge (u = 0) follows, so the wing is sewn to the body without a gap
  const rootOff = []; for (let j = 0; j < 16; j++) rootOff.push(new THREE.Vector3());
  function shapeWing(w, lead, b0, b1, t0, t1, tip, infl, wave, phase, root) {
    const pos = w.g.attributes.position.array;
    const len = [0]; for (let i = 1; i < lead.length; i++) len.push(len[i - 1] + lead[i].distanceTo(lead[i - 1]));
    const L = len[len.length - 1];
    if (root) {
      const rl = [0]; for (let i = 1; i < root.length; i++) rl.push(rl[i - 1] + root[i].distanceTo(root[i - 1]));
      const RL = rl[rl.length - 1];
      for (let j = 0, s = 0; j <= w.nv; j++) {
        const v = j / w.nv;
        while (s < root.length - 2 && rl[s + 1] < v * RL) s++;
        rootOff[j].lerpVectors(root[s], root[s + 1], clamp((v * RL - rl[s]) / Math.max(1e-6, rl[s + 1] - rl[s]), 0, 1)).sub(_p.lerpVectors(lead[0], b0, v));
      }
    }
    _e1.subVectors(lead[lead.length - 1], lead[0]); _e2.subVectors(b0, lead[0]);
    _n.crossVectors(_e1, _e2).normalize(); if (_n.y < 0) _n.negate();
    for (let i = 0; i <= w.nu; i++) {
      const u = i / w.nu;
      let s = 0; while (s < lead.length - 2 && len[s + 1] < u * L) s++;
      _a.lerpVectors(lead[s], lead[s + 1], clamp((u * L - len[s]) / Math.max(1e-6, len[s + 1] - len[s]), 0, 1));
      _b.lerpVectors(b0, b1, u);
      _c.subVectors(_b, _a).normalize();
      const cell = Math.abs(Math.sin(u * w.cells * Math.PI));
      const T = lerp(t0, t1, u) * (tip ? Math.sqrt(Math.max(0, 1 - Math.pow(u, 7))) : 1);
      const pull = root ? (1 - u) * (1 - u) * (1 - u) : 0;
      for (let j = 0; j < w.NV; j++) {
        const sv = j / w.nv, top = sv <= 1, v = top ? sv : 2 - sv;
        _p.lerpVectors(_a, _b, v);
        if (pull > 0) _p.addScaledVector(rootOff[j <= w.nv ? j : 2 * w.nv - j], pull);
        const h = infl * (T * (1 - v) * (1 + 2.2 * v) * (0.74 + 0.26 * cell) + 0.014 * cell * Math.pow(Math.sin(Math.PI * v), 0.7)) + 0.003 * (1 - v) * (1 - v);
        const camber = 0.02 * infl * Math.sin(Math.PI * v);
        const fl = wave * Math.sin(time * 34 + phase + u * 6 + v * 3) * v * (0.4 + u);
        _p.addScaledVector(_n, (top ? h : -h * 0.8) + camber + fl);
        if (v > 0.7) { const q = (v - 0.7) / 0.3; _p.addScaledVector(_c, -0.035 * cell * q * q); }      // scalloped trailing edge
        const k = (i * w.NV + j) * 3;
        pos[k] = _p.x; pos[k + 1] = _p.y; pos[k + 2] = _p.z;
      }
    }
    w.g.attributes.position.needsUpdate = true;
    w.g.computeVertexNormals();
    if (!w.uvDone) {                                                           // print coordinates from the first (flying) pose
      const uv = w.g.attributes.uv.array;
      for (let k = 0; k < pos.length / 3; k++) { uv[k * 2] = pos[k * 3] * UVK + 0.5; uv[k * 2 + 1] = pos[k * 3 + 2] * UVK + 0.62; }
      w.g.attributes.uv.needsUpdate = true; w.uvDone = true;
    }
  }
  const toModel = (node, v) => { for (let n = node; n !== model; n = n.parent) v.applyMatrix4(n.matrix); return v; };
  const lead = [V(), V(), V()], legLead = [V(), V()], _k = V(), _wt = V(), _b0 = V(), _b1 = V();
  const root = [lead[0], V(), V(), V(), V(), V(), _k];
  function wings(infl, flutter) {
    for (const a of arms) { a.sh.updateMatrix(); a.el.updateMatrix(); }
    for (const l of legs) { l.hip.updateMatrix(); l.knee.updateMatrix(); l.ankle.updateMatrix(); }
    for (let k = 0; k < 2; k++) {
      const a = arms[k], l = legs[k], sx = a.sx;
      // arm wing: leading edge shoulder -> elbow -> grip, trailing edge from the shin up to the wing tip
      lead[0].set(SH.x * sx, SH.y, SH.z);
      toModel(a.sh, lead[1].set(UPPER * sx, 0, 0));
      toModel(a.el, lead[2].set((FORE + 0.075) * sx, 0, 0));
      toModel(l.knee, _k.set(0.04 * sx, 0.005, -0.17));
      _wt.subVectors(_k, lead[2]).normalize().multiplyScalar(0.13).add(lead[2]);
      // the inner edge runs inside the side of the chest, waist and hip and down the outside of the leg
      root[1].set(0.14 * sx, 0, 0.1); root[2].set(0.095 * sx, 0, -0.12); root[3].set(0.135 * sx, 0, -0.31);
      toModel(l.hip, root[4].set(0.05 * sx, 0, -0.19)); toModel(l.knee, root[5].set(0.038 * sx, 0, 0));
      shapeWing(k === 0 ? wingR : wingL, lead, _k, _wt, 0.058, 0.04, true, infl, flutter, k * 1.7, root);
    }
    // leg wing: from the crotch to the ankles, between the inner sides of the legs
    toModel(legs[0].hip, legLead[0].set(0.05, 0.004, -0.07)); toModel(legs[1].hip, legLead[1].set(-0.05, 0.004, -0.07));
    toModel(legs[0].knee, _b0.set(0.03, 0.004, -SHIN - 0.07)); toModel(legs[1].knee, _b1.set(-0.03, 0.004, -SHIN - 0.07));
    shapeWing(wingLeg, legLead, _b0, _b1, 0.052, 0.052, false, infl, flutter * 1.3, 3.1);
  }

  // flying (standing = false) or standing upright with the arms down; crouch 0..1 bends the knees for the push-off
  function pose(sweep, legSpread, turn, flutter, standing, t, crouch = 0) {
    time = t;
    for (let k = 0; k < 2; k++) {
      const a = arms[k], l = legs[k], sx = a.sx;
      if (standing) {
        a.sh.rotation.set(0, 1.27 * sx, 0); a.el.rotation.set(0, 0.06 * sx, -(0.22 + 0.5 * crouch) * sx);
        l.hip.rotation.set(-0.75 * crouch, -0.075 * sx, 0); l.knee.rotation.set(0.02 + 1.5 * crouch, 0, 0); l.ankle.rotation.set(-0.75 * crouch, -0.12 * sx, 0);
      } else {
        const sw = sweep + turn * sx * 0.25;
        a.sh.rotation.set(0, -sw * sx, (0.06 - turn * sx * 0.12) * sx); a.el.rotation.set(0, 0.07 * sx, 0);
        l.hip.rotation.set(0.03, -legSpread * sx, 0); l.knee.rotation.set(0.06, 0, 0); l.ankle.rotation.set(1.08, 0, 0);   // toes pointed
      }
    }
    if (standing) head.rotation.set(0, 0, 0);
    tilt.rotation.x = standing ? 0 : -0.62;                                    // prone: look ahead
    wings(standing ? 0.22 : 1, standing ? 0 : flutter);
  }
  // hanging under the canopy: hands on the toggles (pull 0..1 brings them down), legs relaxed, the head looks where the turn goes.
  // w: 0 = still lying in the wind as the canopy comes out .. 1 = hanging; thr: the right hand reaches back and throws the pilot chute
  function poseCanopy(pullR, pullL, t, look = 0, w = 1, thr = 0) {
    time = t;
    const br = (pullR + pullL) / 2;
    for (let k = 0; k < 2; k++) {
      const a = arms[k], l = legs[k], sx = a.sx, pull = k ? pullL : pullR;
      a.sh.rotation.set(0, -(lerp(0.1, lerp(1.05, -1.05, pull), w) - (k ? 0 : thr * 1.25)) * sx, lerp(0.06, -0.3, w) * sx);
      a.el.rotation.set(0, lerp(0.07, -lerp(0.5, 0.2, pull), w) * sx, lerp(0, -0.25, w) * sx);
      l.hip.rotation.set(lerp(0.03, -0.3 + br * 0.2 + wob(t, 3 + k * 2) * 0.04, w), lerp(-0.2, -0.07, w) * sx, 0);
      l.knee.rotation.set(lerp(0.06, 0.5 - br * 0.35 + wob(t, 5 + k * 2) * 0.05, w), 0, 0); l.ankle.rotation.set(lerp(1.08, 0.2, w), 0, 0);
    }
    head.rotation.set(wob(t * 0.6, 9) * 0.05 * w, 0, (-look * 0.5 + wob(t * 0.5, 4) * 0.08) * w); tilt.rotation.x = lerp(-0.62, 0.1, w);
    wings(lerp(1, 0.22, w), 0.004);
  }
  // flying and alive: the arms steer before the body banks, every limb works a little against the wind,
  // and in a stall (flail 0..1) there is no air to lean on: arms row, legs pedal, the wings go slack.
  // o: { sweep, legSpread, turn (bank, -1..1), steer (the arms' part, leads the bank), pin (pitch input -1..1), flutter, flail, speed (0..1.5), t,
  //      dip (0..1: leg dipLeg reaches down for the water) }
  const wob = (t, s) => Math.sin(t * 1.7 + s) * 0.5 + Math.sin(t * 2.9 + s * 2.3) * 0.3 + Math.sin(t * 4.7 + s * 3.1) * 0.2;
  function fly(o) {
    const t = time = o.t, f = o.flail || 0, turn = o.turn, st = o.steer ?? turn, p = o.pin || 0, sp = o.speed ?? 1;
    for (let k = 0; k < 2; k++) {
      const a = arms[k], l = legs[k], sx = a.sx, ph = k * 2.4;
      const inside = Math.max(0, -st * sx);                                    // sx = -1 is the right arm: the inner one in a right turn
      const buf = sp * (Math.sin(t * 23 + ph) * 0.012 + Math.sin(t * 31 + ph * 2) * 0.008);
      // the inner arm is pulled in and back and dips, the outer one reaches out
      const sw = o.sweep + st * sx * 0.3 + wob(t, 1 + ph) * 0.045 + buf;
      let shX = st * 0.3 + wob(t, 5 + ph) * 0.05, shY = -sw * sx;
      let shZ = (0.06 - turn * sx * 0.1 - st * sx * 0.13 + Math.max(0, p) * 0.07 + wob(t, 3 + ph) * 0.03 + buf) * sx;
      let elY = (0.07 + inside * 0.4 + Math.max(0, -p) * 0.2) * sx, elZ = -inside * 0.1 * sx;
      // the legs trail like a rudder, the inner knee gives
      let hipX = 0.03 + st * sx * 0.07 + wob(t, 7 + ph) * 0.025, hipY = -o.legSpread * sx + st * 0.07 + wob(t, 9 + ph) * 0.02;
      let kneeX = 0.06 + inside * 0.22 + Math.max(0, -p) * 0.1 + Math.abs(wob(t, 11 + ph)) * 0.04, ankleX = 1.08;
      if (f > 0) {
        const w1 = t * 13.5 + k * 2.1, w2 = t * 9.3 + k * 4.4, w3 = t * 17.1 + k * 1.3, kick = t * 10.5 + k * Math.PI;
        shY += f * (0.3 * Math.sin(w2) + 0.18 * Math.sin(w3 * 0.7 + 1)) * sx;                       // rowing
        shZ += f * (0.2 + 0.5 * Math.sin(w1) + 0.22 * Math.sin(w2 * 1.3 + 1)) * sx;                 // flapping
        shX += f * 0.7 * Math.sin(w2 + 1.3);
        elY -= f * (0.4 + 0.4 * Math.sin(w1 + 0.8)) * sx; elZ += f * (0.1 + 0.45 * Math.sin(w3)) * sx;
        hipX += f * (-0.3 + 0.42 * Math.sin(kick)); hipY += f * 0.1 * Math.sin(t * 7.3 + k);       // pedalling, the legs take turns
        kneeX += f * (0.6 + 0.55 * Math.sin(kick + 1.1)); ankleX -= f * (0.5 + 0.3 * Math.sin(kick));
      }
      if (o.dip > 0 && k === (o.dipLeg | 0)) {
        // this leg reaches down for the water: the hip folds, the knee stays straight, the toes point
        const d = o.dip * o.dip * (3 - 2 * o.dip);
        hipX += (-1.0 - hipX) * d; hipY += (-0.04 * sx - hipY) * d; kneeX += (0.04 - kneeX) * d; ankleX += (1.25 - ankleX) * d;
      }
      a.sh.rotation.set(shX, shY, shZ); a.el.rotation.set(0, elY, elZ);
      l.hip.rotation.set(hipX, hipY, 0); l.knee.rotation.set(kneeX, 0, 0); l.ankle.rotation.set(ankleX, 0, 0);
    }
    // the head leads into the turn, glances about, and is thrown around in a stall
    head.rotation.set(-p * 0.25 + wob(t * 0.7, 23) * 0.04 + f * 0.3 * Math.sin(t * 8.7), -turn * 0.28 - st * 0.24 + wob(t * 0.6, 20) * 0.1 * (1 - f) + f * 0.45 * Math.sin(t * 6.1 + 1), f * 0.2 * Math.sin(t * 11.3));
    tilt.rotation.x = -0.62 + f * 0.25;
    wings(1 - f * (0.42 + 0.2 * Math.sin(t * 15)), o.flutter + f * 0.04);
  }

  // where the hand of arm k (0 = right, 1 = left) holds the toggle, in the frame of the rig
  function hand(k, out) {
    const a = arms[k];
    a.sh.updateMatrix(); a.el.updateMatrix(); model.updateMatrix(); pivot.updateMatrix();
    return toModel(a.el, out.set((FORE + 0.07) * a.sx, -0.02, 0)).applyMatrix4(model.matrix).applyMatrix4(pivot.matrix);
  }

  // the toes of leg k (0 = right, 1 = left), in the frame of the rig
  function foot(k, out) {
    const l = legs[k];
    l.hip.updateMatrix(); l.knee.updateMatrix(); model.updateMatrix(); pivot.updateMatrix();
    return toModel(l.knee, out.set(0, 0, -SHIN - 0.16)).applyMatrix4(model.matrix).applyMatrix4(pivot.matrix);
  }

  // ---- rag doll (the crash): the joints follow seventeen points that are thrown at the terrain in ragdoll.js
  const S = model.scale.x, NECK = new THREE.Vector3(0, -0.004, 0.335);
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _x = V(), _y = V(), _z = V(), _o = V(), _d = V(), _d2 = V(), _f = V();
  // the points of the current pose: pelvis, chest, head, pairs of shoulders, elbows, hands, hips, knees, feet, belly, back
  function points(out, world) {
    for (const a of arms) { a.sh.updateMatrix(); a.el.updateMatrix(); }
    for (const l of legs) { l.hip.updateMatrix(); l.knee.updateMatrix(); }
    if (world) rig.updateMatrixWorld(true);
    const put = (i, v) => { if (world) v.applyMatrix4(model.matrixWorld); else v.multiplyScalar(S); out[i * 3] = v.x; out[i * 3 + 1] = v.y; out[i * 3 + 2] = v.z; };
    put(0, _p.set(0, 0, HIP.z)); put(1, _p.set(0, 0, SH.z)); put(2, _p.set(0, 0, 0.46));
    for (let k = 0; k < 2; k++) {
      const a = arms[k], l = legs[k], sx = a.sx;
      put(3 + k, _p.set(SH.x * sx, SH.y, SH.z)); put(5 + k, toModel(a.sh, _p.set(UPPER * sx, 0, 0))); put(7 + k, toModel(a.el, _p.set((FORE + 0.06) * sx, 0, 0)));
      put(9 + k, _p.set(HIP.x * sx, HIP.y, HIP.z)); put(11 + k, toModel(l.hip, _p.set(0, 0, -THIGH))); put(13 + k, toModel(l.knee, _p.set(0, 0, -SHIN)));
    }
    put(15, _p.set(0, -0.13, -0.06)); put(16, _p.set(0, 0.15, -0.04));
    return out;
  }
  function ragApply(p) {
    const g = (i, v) => v.set(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
    g(1, _z).sub(g(0, _o)).normalize();                                        // pelvis -> chest is the pilot's z
    g(4, _x).sub(g(3, _d)); _x.addScaledVector(_z, -_x.dot(_z)).normalize();   // right -> left shoulder his x
    _y.crossVectors(_z, _x);
    pivot.quaternion.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
    g(0, _o).lerp(g(1, _d), -HIP.z / (SH.z - HIP.z));                          // the origin of the model between pelvis and chest
    rig.position.copy(_o); rig.rotation.set(0, 0, 0); pivot.position.set(0, 0, 0); model.rotation.set(0, 0, 0); model.position.set(0, 0, 0);
    _q.copy(pivot.quaternion).invert();
    const loc = (i, v) => g(i, v).sub(_o).applyQuaternion(_q).multiplyScalar(1 / S);
    for (let k = 0; k < 2; k++) {
      const a = arms[k], l = legs[k], sx = a.sx;
      loc(5 + k, _a); loc(7 + k, _b);
      _d.copy(_a).sub(_p.set(SH.x * sx, SH.y, SH.z)).normalize();
      a.sh.quaternion.setFromUnitVectors(_f.set(sx, 0, 0), _d);
      _d2.copy(_b).sub(_a).normalize().applyQuaternion(_q2.copy(a.sh.quaternion).invert());
      a.el.quaternion.setFromUnitVectors(_f, _d2);
      // the thigh points at the knee and is turned about itself so that the knee folds the way knees do
      loc(11 + k, _a); loc(13 + k, _b);
      _d.copy(_a).sub(_p.set(HIP.x * sx, HIP.y, HIP.z)).normalize();
      _d2.copy(_b).sub(_a).normalize();
      _e1.copy(_d2).addScaledVector(_d, -_d2.dot(_d));                          // the part of the shin across the thigh
      const bend = _e1.length(), wgt = clamp((bend - 0.05) / 0.3, 0, 1);
      _e2.set(0, 1, 0).addScaledVector(_d, -_d.y); if (_e2.lengthSq() < 1e-4) _e2.set(1, 0, 0); _e2.normalize();
      _e1.multiplyScalar(wgt / Math.max(bend, 1e-6)).addScaledVector(_e2, 1 - wgt);
      _e1.addScaledVector(_d, -_e1.dot(_d)).normalize();
      _c.copy(_d).negate(); _n.crossVectors(_e1, _c);
      l.hip.quaternion.setFromRotationMatrix(_m.makeBasis(_n, _e1, _c));
      l.knee.rotation.set(Math.acos(clamp(_d.dot(_d2), -1, 1)), 0, 0); l.ankle.rotation.set(0.5, 0, 0);
    }
    loc(2, _a); _d.copy(_a).sub(NECK).normalize();
    head.quaternion.setFromUnitVectors(_f.set(0, 0, 1), _d); tilt.rotation.x = -0.25;
    wings(0.3, 0.003);
  }
  pose(0.08, 0.2, 0, 0, false, 0);                                             // fixes the print coordinates of the wings
  const sim = createRagdoll(points(new Float32Array(RAG_N * 3), false)), ragBuf = new Float32Array(RAG_N * 3);
  const ragdoll = {
    sim,
    // let go of the current pose with this velocity and spin (world frame); obstacles: upright cylinders [x, z, radius, top]
    start(vel, spin, obstacles) { sim.start(points(ragBuf, true), vel.x, vel.y, vel.z, spin.x, spin.y, spin.z, obstacles); },
    apply(p = sim.p, t = time) { time = t; ragApply(p); },
  };
  pose(0, 0, 0, 0, true, 0);
  const originalHelmet = helmetMat.map;
  function setKit(colour) {
    if (suitMat.map !== suitTex) suitMat.map.dispose();
    if (helmetMat.map !== originalHelmet) helmetMat.map.dispose();
    const print = colour ? raceSuit(colour) : suitTex;
    for (const m of [suitMat, wingMatA, wingMatL]) m.map = print;
    helmetMat.map = colour ? paintHelmet('#eeeeed',[colour,'#111e2a',colour]) : originalHelmet;
    accent.color.set(colour || '#ff6a2a');
  }
  return { rig, pivot, model, head, pose, poseCanopy, fly, hand, foot, ragdoll, setKit };
}

// pivot height above the feet when the pilot stands or hangs upright, and where the risers meet the shoulders (rig units)
export const STAND_Y = 2.1, SHOULDER_Y = STAND_Y + 0.42;
