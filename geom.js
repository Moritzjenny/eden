import * as THREE from './vendor/three.module.min.js';

// merge [geometry, colour] pairs into one non-indexed geometry with vertex colours
export function mergeColored(parts) {
  const P = [], N = [], C = [], U = [];
  const c = new THREE.Color();
  for (const [g0, hex] of parts) {
    const g = g0.index ? g0.toNonIndexed() : g0;
    if (!g.attributes.normal) g.computeVertexNormals();
    c.set(hex);
    const p = g.attributes.position.array, n = g.attributes.normal.array, uv = g.attributes.uv ? g.attributes.uv.array : null;
    for (let i = 0; i < p.length; i++) { P.push(p[i]); N.push(n[i]); }
    for (let i = 0; i < p.length / 3; i++) { C.push(c.r, c.g, c.b); U.push(uv ? uv[i * 2] : 0, uv ? uv[i * 2 + 1] : 0); }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  return out;
}

// a growable triangle soup with position / normal / uv / colour
export class Soup {
  constructor() { this.P = []; this.N = []; this.U = []; this.C = []; }
  tri(a, b, c, ua, ub, uc, col) {
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const l = Math.hypot(...n) || 1; n = n.map(v => v / l);
    for (const [p, uv] of [[a, ua], [b, ub], [c, uc]]) { this.P.push(...p); this.N.push(...n); this.U.push(...uv); this.C.push(col.r, col.g, col.b); }
  }
  quad(a, b, c, d, uv, col) {   // a-b-c-d counter-clockwise seen from the front
    this.tri(a, b, c, uv[0], uv[1], uv[2], col); this.tri(a, c, d, uv[0], uv[2], uv[3], col);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.N, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.U, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.C, 3));
    g.computeBoundingSphere();
    return g;
  }
  get empty() { return this.P.length === 0; }
}

export function jitterGeo(g, amt, rnd, keepY = false) {
  const p = g.attributes.position, seen = new Map();
  for (let i = 0; i < p.count; i++) {
    const key = p.getX(i).toFixed(3) + ',' + p.getY(i).toFixed(3) + ',' + p.getZ(i).toFixed(3);
    if (!seen.has(key)) seen.set(key, [(rnd() - 0.5) * 2 * amt, keepY ? 0 : (rnd() - 0.5) * 1.2 * amt, (rnd() - 0.5) * 2 * amt]);
    const o = seen.get(key);
    p.setXYZ(i, p.getX(i) + o[0], p.getY(i) + o[1], p.getZ(i) + o[2]);
  }
  g.computeVertexNormals();
  return g;
}

// instanced mesh split into spatial chunks so the GPU can cull what is out of view
export function addChunked(scene, items, geo, mat, { cast = false, chunk = 220 } = {}) {
  const groups = new Map(), meshes = [];
  for (const it of items) { const key = Math.floor(it.x / chunk) + ',' + Math.floor(it.z / chunk); if (!groups.has(key)) groups.set(key, []); groups.get(key).push(it); }
  for (const list of groups.values()) {
    const m = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((it, i) => { m.setMatrixAt(i, it.m); if (it.c) m.setColorAt(i, it.c); });
    m.castShadow = cast; m.receiveShadow = true;
    m.computeBoundingSphere();
    scene.add(m);
    meshes.push(m);
  }
  return meshes;
}

// square-section beam between two points (lattice members, cables, posts)
export function beam(S, a, b, w, col) {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(...d) || 1;
  const t = d.map(v => v / L);
  const ref = Math.abs(t[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let u = [t[1] * ref[2] - t[2] * ref[1], t[2] * ref[0] - t[0] * ref[2], t[0] * ref[1] - t[1] * ref[0]];
  const ul = Math.hypot(...u); u = u.map(v => v / ul * w / 2);
  const v = [t[1] * u[2] - t[2] * u[1], t[2] * u[0] - t[0] * u[2], t[0] * u[1] - t[1] * u[0]];
  const corner = (p, su, sv) => [p[0] + u[0] * su + v[0] * sv, p[1] + u[1] * su + v[1] * sv, p[2] + u[2] * su + v[2] * sv];
  const cs = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
  const uv = [[0, 0], [1, 0], [1, 1], [0, 1]];
  for (let k = 0; k < 4; k++) {
    const [s1, t1] = cs[k], [s2, t2] = cs[(k + 1) % 4];
    S.quad(corner(a, s1, t1), corner(a, s2, t2), corner(b, s2, t2), corner(b, s1, t1), uv, col);
  }
}
// oriented box (rot around y) with outward faces; uv in metres / uvScale
export function boxS(S, cx, cy, cz, hx, hy, hz, rot, col, uvScale = 3) {
  const c = Math.cos(rot), s = Math.sin(rot), P8 = [];
  for (const [a, b, d] of [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1], [-1, 1, -1], [1, 1, -1], [1, 1, 1], [-1, 1, 1]]) {
    const lx = a * hx, lz = d * hz;
    P8.push([cx + lx * c + lz * s, cy + b * hy, cz - lx * s + lz * c]);
  }
  const F = [[7, 6, 5, 4], [0, 1, 2, 3], [4, 5, 1, 0], [6, 7, 3, 2], [5, 6, 2, 1], [7, 4, 0, 3]];
  const ext = [[hx, hz], [hx, hz], [hx, hy], [hx, hy], [hz, hy], [hz, hy]];
  F.forEach((f, i) => { const [eu, ev] = ext[i]; S.quad(P8[f[0]], P8[f[1]], P8[f[2]], P8[f[3]], [[0, 0], [2 * eu / uvScale, 0], [2 * eu / uvScale, 2 * ev / uvScale], [0, 2 * ev / uvScale]], col); });
}
