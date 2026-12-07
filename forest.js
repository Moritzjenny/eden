import * as THREE from './vendor/three.module.min.js';
import { clamp, hash2, smooth } from './util.js';

// ============================================================
//  Trees where the real ones stand: the baked canopy-height map (swiss vegetation height model,
//  one cell = 6.6 m) says where something grows and how tall. Every cell with growth carries one
//  tree; the same little function gives its place and size to the renderer and to the collision.
//  Spruces on the slopes, round crowns low in the valley, bushes where the growth is low.
// ============================================================

const BL = 64;                 // cells per block (a quarter of a fine tile, 420 m)

function coneTree(sides, tiers) {
  const pos = [], nor = [], shd = [], idx = [];
  const cone = (yb, yt, rb, sb, st) => {
    const b = pos.length / 3, sl = rb / (yt - yb);                 // slope of the side for the normal
    for (let i = 0; i < sides; i++) {
      const a = i / sides * Math.PI * 2 + yb * 7, c = Math.cos(a), s = Math.sin(a), l = 1 / Math.hypot(1, sl);
      pos.push(c * rb, yb, s * rb); nor.push(c * l, sl * l, s * l); shd.push(sb);
    }
    pos.push(0, yt, 0); nor.push(0, 1, 0); shd.push(st);
    for (let i = 0; i < sides; i++) idx.push(b + i, b + sides, b + (i + 1) % sides);
  };
  if (tiers === 1) cone(0.04, 1, 0.84, 0.92, 0.7);
  else for (let k = 0; k < tiers; k++) {
    const yb = 0.05 + k * 0.72 / tiers, yt = k === tiers - 1 ? 1 : yb + 0.5;
    cone(yb, yt, 1 - k * 0.66 / tiers, 1.05, k === tiers - 1 ? 0.8 : 0.4);
  }
  return { pos, nor, shd, idx };
}
// round crown: a knobbly ball with facets that catch the light one by one (near: on a short trunk)
function blob(near) {
  const g = near ? new THREE.OctahedronGeometry(1, 1) : new THREE.IcosahedronGeometry(1, 0), p = g.attributes.position, pos = [], nor = [], shd = [], idx = [];
  const y0 = near ? 0.2 : 0.1, hy = (1 - y0) / 2;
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
  if (near) for (let i = 0; i < 3; i++) {                 // trunk
    const a0 = i / 3 * Math.PI * 2, a1 = (i + 1) / 3 * Math.PI * 2, b = pos.length / 3, r = 0.07;
    pos.push(Math.cos(a0) * r, 0, Math.sin(a0) * r, Math.cos(a1) * r, 0, Math.sin(a1) * r, Math.cos(a1) * r, 0.45, Math.sin(a1) * r, Math.cos(a0) * r, 0.45, Math.sin(a0) * r);
    const am = (a0 + a1) / 2;
    for (let k = 0; k < 4; k++) { nor.push(Math.cos(am), 0, Math.sin(am)); shd.push(0.3); }
    idx.push(b, b + 2, b + 1, b, b + 3, b + 2);
  }
  return { pos, nor, shd, idx };
}

export function buildForest(W, T) {
  const { scene } = W;
  const CELL = T.S15 / T.CN, CN = T.CN, NCI = T.NX * CN, NCJ = T.NY * CN;
  const mat = new THREE.ShaderMaterial({
    fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uSun: { value: W.sunDir.clone() }, uRange: { value: 1700 } }]),
    vertexShader: `
      attribute vec4 aPos; attribute vec4 aVar; attribute float aShade;
      uniform vec3 uSun; uniform float uRange;
      varying vec3 vCol;
      #include <common>
      #include <fog_pars_vertex>
      void main() {
        float c = cos(aVar.y), s = sin(aVar.y), r = aVar.x, h = aPos.w;
        vec3 q = vec3(position.x * c - position.z * s, position.y, position.x * s + position.z * c);
        float d = distance(cameraPosition, aPos.xyz);
        // far away the forest thins out (the photo below carries it): every tree has its own range
        float R = uRange * clamp(1.15 - aVar.z, 0.18, 1.0);
        float f = 1.0 - smoothstep(R * 0.8, R, d);
        r *= 1.0 + 0.4 * smoothstep(250.0, 900.0, d);
        vec3 wp = aPos.xyz + vec3(q.x * r, q.y * h, q.z * r) * f;
        vec3 n = normalize(vec3((normal.x * c - normal.z * s) / r, normal.y / h, (normal.x * s + normal.z * c) / r));
        float tint = fract(aVar.w), leafy = floor(aVar.w);          // 0 spruce, 1 round crown, 2 bush
        vec3 base = leafy < 0.5 ? mix(vec3(0.014, 0.034, 0.018), vec3(0.028, 0.054, 0.024), tint)
                  : leafy < 1.5 ? mix(vec3(0.024, 0.050, 0.016), vec3(0.044, 0.072, 0.022), tint)
                  : mix(vec3(0.030, 0.056, 0.020), vec3(0.050, 0.076, 0.028), tint);
        float sun = clamp(dot(n, uSun) * 0.6 + 0.4, 0.0, 1.0);
        vCol = base * aShade * (0.7 + 0.95 * sun) * mix(vec3(0.75, 0.9, 1.25), vec3(1.0), sun);
        vec4 mvPosition = viewMatrix * vec4(wp, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      varying vec3 vCol;
      #include <common>
      #include <fog_pars_fragment>
      void main() {
        gl_FragColor = vec4(vCol, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  const baseGeo = d => {
    const g = { position: new THREE.Float32BufferAttribute(d.pos, 3), normal: new THREE.Float32BufferAttribute(d.nor, 3), aShade: new THREE.Float32BufferAttribute(d.shd, 1), index: new THREE.Uint16BufferAttribute(d.idx, 1) };
    return g;
  };
  const GEO = { near: baseGeo(coneTree(6, 3)), far: baseGeo(coneTree(4, 1)), blob: baseGeo(blob(1)), blobFar: baseGeo(blob(0)) };
  const TRIS = { near: 18, far: 4, blob: 38, blobFar: 20 };
  function instanced(base, aPos, aVar, count, sphere) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', base.position); g.setAttribute('normal', base.normal); g.setAttribute('aShade', base.aShade); g.setIndex(base.index);
    g.setAttribute('aPos', aPos); g.setAttribute('aVar', aVar);
    g.instanceCount = count; g.boundingSphere = sphere;
    const m = new THREE.Mesh(g, mat);
    m.matrixAutoUpdate = false; m.visible = false;
    scene.add(m);
    return m;
  }

  // the tree of a cell (global cell indices); false if nothing grows there
  const tr = { x: 0, y: 0, z: 0, h: 0, r: 0, kind: 0, tint: 0, rot: 0, rank: 0 };
  function treeOf(ci, cj, t) {
    const c = t.can[(cj & (CN - 1)) * CN + (ci & (CN - 1))];
    if (c < 12) return false;
    const r1 = hash2(ci, cj), r2 = hash2(ci + 9173, cj - 311), r3 = hash2(ci - 77, cj + 5113), r4 = hash2(ci + 31, cj + 977);
    const x = T.CX0 + (ci + 0.12 + 0.76 * r1) * CELL, z = T.CZ0 + (cj + 0.12 + 0.76 * r2) * CELL;
    const y = T.heightAt(x, z);
    if (y > 2280) return false;                                                       // above the tree line: artefacts of the height model on rock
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
    if (n) { const c = b.ca = pack(la, n); b.near = instanced(GEO.near, c.p, c.v, n, sph); b.far = instanced(GEO.far, c.p, c.v, n, sph); }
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

  const ob = { x: 0, z: 0, r: 0, top: 0, kind: 'Baum', id: 0 };
  let frame = 0, count = 0, tris = 0, shown = 0;
  return {
    get count() { return count; },
    stats: () => ({ trees: count, shown, tris, blocks: blocks.size }),
    setRange(r, nr) { range = r; nearR = nr; mat.uniforms.uRange.value = r; },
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
      if (todo) { const b = buildBlock(todo[0], todo[1], todo[2]); b.seen = frame; blocks.set(todo[3], b); count += b.n; }
      if (frame % 30 === 0) for (const [k, b] of blocks) if (frame - b.seen > 90) { drop(b); blocks.delete(k); count -= b.n; }
    },
  };
}
