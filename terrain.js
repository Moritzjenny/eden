import * as THREE from './vendor/three.module.min.js';
import { clamp } from './util.js';

// ============================================================
//  Real terrain: swisstopo elevation (baked into data/) on the Web-Mercator tile grid,
//  textured with SWISSIMAGE aerial photos that are streamed tile by tile while flying.
//
//  world: x = east, y = up, z = south, metres. A quadtree of tiles follows the camera:
//  every node is one map tile (zoom 11 … 18) with its own mesh and its own photo.
// ============================================================

const WORLD = 2 * Math.PI * 6378137;

// ---------------- zlib ----------------
// DecompressionStream where the browser has it, otherwise a small inflate of our own
async function inflate(buf) {
  if (typeof DecompressionStream !== 'undefined') {
    try {
      const s = new Blob([buf]).stream().pipeThrough(new DecompressionStream('deflate'));
      return new Uint8Array(await new Response(s).arrayBuffer());
    } catch (e) { /* fall through */ }
  }
  return tinyInflate(new Uint8Array(buf));
}
function tinyInflate(src) {
  let pos = 2, bit = 0, cnt = 0;                      // skip the zlib header
  let out = new Uint8Array(src.length * 4), n = 0;
  const need = k => { if (n + k > out.length) { const o = new Uint8Array(Math.max(out.length * 2, n + k)); o.set(out); out = o; } };
  const bits = k => { while (cnt < k) { bit |= src[pos++] << cnt; cnt += 8; } const v = bit & ((1 << k) - 1); bit >>>= k; cnt -= k; return v; };
  const build = lens => {
    const count = new Uint16Array(16), offs = new Uint16Array(16), sym = new Uint16Array(lens.length);
    for (const l of lens) count[l]++;
    count[0] = 0;
    for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + count[i - 1];
    for (let i = 0; i < lens.length; i++) if (lens[i]) sym[offs[lens[i]]++] = i;
    return { count, sym };
  };
  const decode = t => {
    let code = 0, first = 0, index = 0;
    for (let len = 1; len < 16; len++) {
      code |= bits(1);
      const c = t.count[len];
      if (code - c < first) return t.sym[index + (code - first)];
      index += c; first += c; first <<= 1; code <<= 1;
    }
    throw new Error('inflate');
  };
  const LB = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  const LE = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  const DB = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  const DE = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  const fixL = new Uint8Array(288), fixD = new Uint8Array(30).fill(5);
  fixL.fill(8, 0, 144); fixL.fill(9, 144, 256); fixL.fill(7, 256, 280); fixL.fill(8, 280, 288);
  const FL = build(fixL), FD = build(fixD), ORD = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
  for (let last = 0; !last;) {
    last = bits(1);
    const type = bits(2);
    if (type === 0) {
      bit = 0; cnt = 0;
      const len = src[pos] | (src[pos + 1] << 8); pos += 4;
      need(len); out.set(src.subarray(pos, pos + len), n); n += len; pos += len;
      continue;
    }
    let tl = FL, td = FD;
    if (type === 2) {
      const hl = bits(5) + 257, hd = bits(5) + 1, hc = bits(4) + 4, cl = new Uint8Array(19);
      for (let i = 0; i < hc; i++) cl[ORD[i]] = bits(3);
      const tc = build(cl), lens = new Uint8Array(hl + hd);
      for (let i = 0; i < hl + hd;) {
        const s = decode(tc);
        if (s < 16) lens[i++] = s;
        else { let rep, v = 0; if (s === 16) { v = lens[i - 1]; rep = 3 + bits(2); } else if (s === 17) rep = 3 + bits(3); else rep = 11 + bits(7); while (rep--) lens[i++] = v; }
      }
      tl = build(lens.subarray(0, hl)); td = build(lens.subarray(hl));
    }
    for (;;) {
      const s = decode(tl);
      if (s < 256) { need(1); out[n++] = s; continue; }
      if (s === 256) break;
      const len = LB[s - 257] + bits(LE[s - 257]), ds = decode(td), dist = DB[ds] + bits(DE[ds]);
      need(len);
      for (let i = 0; i < len; i++, n++) out[n] = out[n - dist];
    }
  }
  return out.subarray(0, n);
}
// elevations: uint16 decimetres, delta coded along rows and columns, low bytes then high bytes
function unpack16(b, off, w, h) {
  const n = w * h, o = new Uint16Array(n);
  for (let i = 0; i < n; i++) o[i] = b[off + i] | (b[off + n + i] << 8);
  for (let i = w; i < n; i++) o[i] += o[i - w];
  for (let y = 0; y < h; y++) for (let i = y * w + 1, e = (y + 1) * w; i < e; i++) o[i] += o[i - 1];
  return o;
}
export const fetchBin = async url => { const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status); return inflate(await r.arrayBuffer()); };

// tiling noise for the close-up detail: r = fine grain (grass, scree), g = rock (cracks and strata)
function detailTexture() {
  const N = 256, d = new Uint8Array(N * N * 4);
  const rnd = (x, y, s) => { let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 1442695041)) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
  const vn = (x, y, p, s) => {            // value noise with period p
    const ix = Math.floor(x), iy = Math.floor(y); let fx = x - ix, fy = y - iy;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    const a = rnd(ix % p, iy % p, s), b = rnd((ix + 1) % p, iy % p, s), c = rnd(ix % p, (iy + 1) % p, s), e = rnd((ix + 1) % p, (iy + 1) % p, s);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + e) * fx * fy;
  };
  const A = new Float32Array(N * N), B = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let g = 0, r = 0, a = 0.5;
    for (let o = 0, p = 8; o < 5; o++, p *= 2, a *= 0.55) {
      g += vn(x * p / N, y * p / N, p, 11 + o) * a;
      r += (1 - Math.abs(vn(x * p / N, y * p / N, p, 71 + o) * 2 - 1)) * a;
    }
    A[y * N + x] = g; B[y * N + x] = r;
  }
  // both channels: mean 0.5, the same contrast
  [A, B].forEach((a, c) => {
    let m = 0, v = 0;
    for (const x of a) m += x; m /= a.length;
    for (const x of a) v += (x - m) ** 2; v = Math.sqrt(v / a.length);
    for (let i = 0; i < a.length; i++) { d[i * 4 + c] = clamp(128 + (a[i] - m) / v * 46, 0, 255); d[i * 4 + 2] = 128; d[i * 4 + 3] = 255; }
  });
  const t = new THREE.DataTexture(d, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}

// tiling ripples for the water: the slope (r: along x, g: along z) of a field of little waves, 0.5 = level
function rippleTexture() {
  const N = 256, H = new Float32Array(N * N), d = new Uint8Array(N * N * 4);
  const rnd = (x, y, s) => { let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 1442695041)) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
  const vn = (x, y, p, s) => {
    const ix = Math.floor(x), iy = Math.floor(y); let fx = x - ix, fy = y - iy;
    fx = fx * fx * fx * (fx * (fx * 6 - 15) + 10); fy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const a = rnd(ix % p, iy % p, s), b = rnd((ix + 1) % p, iy % p, s), c = rnd(ix % p, (iy + 1) % p, s), e = rnd((ix + 1) % p, (iy + 1) % p, s);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + e) * fx * fy;
  };
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let h = 0, a = 1;
    for (let o = 0, p = 6; o < 4; o++, p *= 2, a *= 0.5) h += (1 - Math.abs(vn(x * p / N, y * p / N, p, 31 + o) * 2 - 1)) * a;      // crests, like wind on a lake
    H[y * N + x] = h;
  }
  let m = 0;
  const G = new Float32Array(N * N * 2);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const gx = H[y * N + (x + 1) % N] - H[y * N + (x + N - 1) % N], gy = H[((y + 1) % N) * N + x] - H[((y + N - 1) % N) * N + x];
    G[(y * N + x) * 2] = gx; G[(y * N + x) * 2 + 1] = gy; m += gx * gx + gy * gy;
  }
  m = Math.sqrt(m / (N * N * 2));
  for (let i = 0; i < N * N; i++) { d[i * 4] = clamp(128 + G[i * 2] / m * 42, 0, 255); d[i * 4 + 1] = clamp(128 + G[i * 2 + 1] / m * 42, 0, 255); d[i * 4 + 2] = 128; d[i * 4 + 3] = 255; }
  const t = new THREE.DataTexture(d, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}

export async function loadTerrain({ scene, renderer, base = 'data/', onProgress = () => {} }) {
  const meta = await (await fetch(base + 'meta.json')).json();
  onProgress(0.05);
  const [farB, midB, watB] = await Promise.all([fetchBin(base + 'far.bin'), fetchBin(base + 'mid.bin'), meta.water ? fetchBin(base + 'water.bin').catch(() => null) : null]);
  onProgress(0.3);
  const K = meta.k;
  const tileSize = z => WORLD / (1 << z) * K;
  const tileX = (z, tx) => (-WORLD / 2 + tx * WORLD / (1 << z) - meta.mx0) * K;
  const tileZ = (z, ty) => (meta.my0 - (WORLD / 2 - ty * WORLD / (1 << z))) * K;

  // ---------------- elevation ----------------
  const FW = meta.far.w, far = unpack16(farB, 0, FW, meta.far.h);
  const FX0 = meta.root.x, FZ0 = meta.root.z0, FPX = meta.root.size / 256, FMAX = FW - 1.0001;
  const C = meta.core, NX = C.nx, NY = C.ny, S15 = tileSize(C.z), CX0 = tileX(C.z, C.tx), CZ0 = tileZ(C.z, C.ty), PX = S15 / 256;
  const MW = meta.mid.w, mid = unpack16(midB, 0, MW, meta.mid.h);
  const FT = 259, CN = meta.canopy;
  const fine = new Array(NX * NY);      // per zoom-15 tile: { h, can, state: 1 loading | 2 ready, used }
  const bil = (a, w, fx, fy) => {
    const ix = fx | 0, iy = fy | 0, tx = fx - ix, ty = fy - iy, i = iy * w + ix;
    const h0 = a[i] + (a[i + 1] - a[i]) * tx, h1 = a[i + w] + (a[i + w + 1] - a[i + w]) * tx;
    return (h0 + (h1 - h0) * ty) * 0.1;
  };
  const inCore = (x, z) => x >= CX0 && z >= CZ0 && x < CX0 + NX * S15 && z < CZ0 + NY * S15;
  // without the fine tiles: the 13 m grid inside the core, the 52 m grid around it
  const coarseAt = (x, z) => {
    const u = (x - CX0) / S15, v = (z - CZ0) / S15;
    if (u >= 0 && v >= 0 && u < NX && v < NY) return bil(mid, MW, u * 64, v * 64);
    return bil(far, FW, clamp((x - FX0) / FPX, 0, FMAX), clamp((z - FZ0) / FPX, 0, FMAX));
  };
  const heightAt = (x, z) => {
    const u = (x - CX0) / S15, v = (z - CZ0) / S15;
    if (u >= 0 && v >= 0 && u < NX && v < NY) {
      const ti = u | 0, tj = v | 0, t = fine[tj * NX + ti];
      if (t !== undefined && t.state === 2) return bil(t.h, FT, (u - ti) * 256 + 1, (v - tj) * 256 + 1);
      return bil(mid, MW, u * 64, v * 64);
    }
    return bil(far, FW, clamp((x - FX0) / FPX, 0, FMAX), clamp((z - FZ0) / FPX, 0, FMAX));
  };
  let fineLoading = 0, fineCount = 0, frame = 0;
  const fineListeners = [];
  function needFine(ti, tj) {
    if (ti < 0 || tj < 0 || ti >= NX || tj >= NY) return null;
    const k = tj * NX + ti;
    let t = fine[k];
    if (t) { t.used = frame; return t.state === 2 ? t : null; }
    if (fineLoading >= 6) return null;
    t = fine[k] = { state: 1, used: frame, ti, tj, h: null, can: null };
    fineLoading++;
    fetchBin(`${base}t/${C.z}_${C.tx + ti}_${C.ty + tj}.bin`).then(b => {
      t.h = unpack16(b, 0, FT, FT); t.can = b.slice(FT * FT * 2, FT * FT * 2 + CN * CN); t.state = 2;
      fineLoading--; fineCount++;
      for (const f of fineListeners) f(t);
    }).catch(() => { fineLoading--; fine[k] = undefined; });
    return null;
  }
  const fineAt = (x, z) => { const ti = Math.floor((x - CX0) / S15), tj = Math.floor((z - CZ0) / S15); if (ti < 0 || tj < 0 || ti >= NX || tj >= NY) return null; const t = fine[tj * NX + ti]; return t && t.state === 2 ? t : null; };
  // ask for all fine tiles within r of a point; true when they are all there
  function requestAround(x, z, r) {
    let all = true;
    const i0 = Math.floor((x - r - CX0) / S15), i1 = Math.floor((x + r - CX0) / S15), j0 = Math.floor((z - r - CZ0) / S15), j1 = Math.floor((z + r - CZ0) / S15);
    for (let pass = 0; pass < 2; pass++)          // nearest first
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        if (i < 0 || j < 0 || i >= NX || j >= NY) continue;
        const cx = CX0 + (i + 0.5) * S15, cz = CZ0 + (j + 0.5) * S15, close = Math.hypot(cx - x, cz - z) < r * 0.5;
        if (close !== (pass === 0)) continue;
        if (!needFine(i, j)) all = false;
      }
    return all;
  }
  function evictFine(x, z) {
    if (fineCount < 150) return;
    let worst = null, wd = 0;
    for (const t of fine) {
      if (!t || t.state !== 2 || frame - t.used < 600) continue;
      const d = Math.hypot(CX0 + (t.ti + 0.5) * S15 - x, CZ0 + (t.tj + 0.5) * S15 - z);
      if (d > wd) { wd = d; worst = t; }
    }
    if (worst && wd > 4500) { fine[worst.tj * NX + worst.ti] = undefined; fineCount--; }
  }

  // ---------------- water ----------------
  // lakes and rivers as a distance field (water.bin: metres to the shore, positive in the water): a fine one over
  // the core, a coarse one of the lakes over everything. The ground is the water's surface there (the elevation
  // model has the lakes level); the shader paints it as water, and the game asks waterDist for the pilot's feet.
  const WAT = watB && (() => {
    const cw = watB[0] | watB[1] << 8, ch = watB[2] | watB[3] << 8, fw = watB[4] | watB[5] << 8, fh = watB[6] | watB[7] << 8;
    const core = watB.subarray(8, 8 + cw * ch), farW = watB.subarray(8 + cw * ch, 8 + cw * ch + fw * fh);
    // a reservoir drawn down brings the bed that has come out of its water along (the photo still shows the lake full)
    const bed = meta.water.bed ? watB.subarray(8 + cw * ch + fw * fh, 8 + 2 * cw * ch + fw * fh) : null;
    const tex = (d, w, h, g) => {
      let fmt = THREE.RedFormat;
      if (g) { const rg = new Uint8Array(w * h * 2); for (let i = 0; i < w * h; i++) { rg[2 * i] = d[i]; rg[2 * i + 1] = g[i]; } d = rg; fmt = THREE.RGFormat; }
      const t = new THREE.DataTexture(d, w, h, fmt, THREE.UnsignedByteType);
      t.unpackAlignment = 1; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
      return t;
    };
    // coarse grids of "there is water near here": most tiles have none and skip the water shading altogether
    const any = (d, w, h, cell, b) => {
      const gw = Math.ceil(w / cell), gh = Math.ceil(h / cell), g = new Uint8Array(gw * gh);
      for (let y = 0; y < h; y++) for (let x = 0, r = y * w, gr = ((y / cell) | 0) * gw; x < w; x++) if (d[r + x] > 112 || (b && b[r + x])) g[gr + ((x / cell) | 0)] = 1;
      return { g, gw, gh, cell };
    };
    const FS = meta.root.size * meta.root.n;
    return {
      core: { d: core, w: cw, h: ch, x0: CX0, z0: CZ0, sx: NX * S15, sz: NY * S15, step: meta.water.stepC, tex: tex(core, cw, ch, bed), any: any(core, cw, ch, 32, bed) },
      far: { d: farW, w: fw, h: fh, x0: FX0, z0: FZ0, sx: FS, sz: FS, step: meta.water.stepF, tex: tex(farW, fw, fh), any: any(farW, fw, fh, 8) },
    };
  })();
  const sampleField = (F, x, z) => {
    const fx = clamp((x - F.x0) / F.sx * F.w - 0.5, 0, F.w - 1.001), fz = clamp((z - F.z0) / F.sz * F.h - 0.5, 0, F.h - 1.001);
    const ix = fx | 0, iz = fz | 0, tx = fx - ix, tz = fz - iz, i = iz * F.w + ix, d = F.d;
    const a = d[i] + (d[i + 1] - d[i]) * tx, b = d[i + F.w] + (d[i + F.w + 1] - d[i + F.w]) * tx;
    return (a + (b - a) * tz - 128) * F.step;
  };
  // metres into the water (negative: metres to the nearest shore, as far as the field reaches)
  const waterDist = WAT ? (x, z) => sampleField(inCore(x, z) ? WAT.core : WAT.far, x, z) : () => -99;
  const fieldHasWater = (F, x0, z0, size) => {
    const A = F.any, k = F.w / F.sx / A.cell, kz = F.h / F.sz / A.cell;
    const i0 = Math.max(0, Math.floor((x0 - F.x0) * k - 0.5)), i1 = Math.min(A.gw - 1, Math.floor((x0 + size - F.x0) * k + 0.5));
    const j0 = Math.max(0, Math.floor((z0 - F.z0) * kz - 0.5)), j1 = Math.min(A.gh - 1, Math.floor((z0 + size - F.z0) * kz + 0.5));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (A.g[j * A.gw + i]) return true;
    return false;
  };
  const NO_WATER = new THREE.DataTexture(new Uint8Array([0]), 1, 1, THREE.RedFormat, THREE.UnsignedByteType); NO_WATER.needsUpdate = true;

  // ---------------- material ----------------
  const ANISO = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const SH = { uDetail: { value: detailTexture() }, uRipple: { value: WAT ? rippleTexture() : null }, uAmb: { value: 0.44 }, uSunK: { value: 0.66 }, uTime: { value: 0 },
    uBed: { value: new THREE.Vector2(meta.reservoir ? meta.reservoir.y0 : -1e5, meta.reservoir ? meta.reservoir.y : -1e5) },
    uSun: { value: new THREE.Vector3(0.38, 0.76, 0.52) }, uSkyZ: { value: new THREE.Color('#2c6ac6') }, uSkyH: { value: new THREE.Color('#bcd3e8') }, uSunCol: { value: new THREE.Color('#fff0d6') } };
  function makeMat() {
    const m = new THREE.MeshLambertMaterial();
    m.userData.uvT = { value: new THREE.Vector4(1, 1, 0, 0) };
    m.userData.wat = { tex: { value: NO_WATER }, t: { value: new THREE.Vector4(1, 1, 0, 0) }, k: { value: 0 } };
    m.onBeforeCompile = function (sh) {
      sh.uniforms.uUvT = this.userData.uvT; Object.assign(sh.uniforms, SH);
      sh.uniforms.uWater = this.userData.wat.tex; sh.uniforms.uWaterT = this.userData.wat.t; sh.uniforms.uWaterK = this.userData.wat.k;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform vec4 uUvT; varying vec3 vWPos; varying vec3 vWN;')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\n  vMapUv = uv * uUvT.xy + uUvT.zw; vWPos = position; vWN = normal;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D uDetail, uWater, uRipple; uniform float uAmb, uSunK, uWaterK, uTime; uniform vec4 uWaterT; uniform vec2 uBed; uniform vec3 uSun, uSkyZ, uSkyH, uSunCol; varying vec3 vWPos; varying vec3 vWN;')
        .replace('#include <map_fragment>', `
          vec3 nW = normalize(vWN);
          vec3 col = texture2D(map, vMapUv).rgb;
          // the photos were taken with long morning shadows: open them up a little
          col += 0.85 * col * pow(1.0 - min(col, vec3(1.0)), vec3(4.0));
          float dist = distance(cameraPosition, vWPos);
          float snow = smoothstep(0.42, 0.7, min(col.r, min(col.g, col.b)));
          // rock walls: the photo is smeared down the face - keep its colour, give it the grain of rock
          float steep = smoothstep(0.80, 0.58, nW.y);
          if (steep > 0.0) {
            vec3 low = texture2D(map, vMapUv, 3.0).rgb;
            low += 0.85 * low * pow(1.0 - min(low, vec3(1.0)), vec3(4.0));
            vec3 an = abs(nW);
            float wx = an.x / (an.x + an.z + 1e-4);
            vec2 pa = vec2(vWPos.z, vWPos.y * 2.4), pb = vec2(vWPos.x, vWPos.y * 2.4);
            float big = mix(texture2D(uDetail, pb * 0.0113).g, texture2D(uDetail, pa * 0.0113).g, wx);
            float sml = mix(texture2D(uDetail, pb * 0.083).g, texture2D(uDetail, pa * 0.083).g, wx);
            // beds of the rock: long along the wall, thin across
            float beds = mix(texture2D(uDetail, vec2(vWPos.x * 0.0031, vWPos.y * 0.047)).g, texture2D(uDetail, vec2(vWPos.z * 0.0031, vWPos.y * 0.047)).g, wx);
            float rock = big * 0.45 + sml * 0.3 + beds * 0.25;
            col = mix(col, low * (0.3 + 1.4 * rock), steep * (0.9 - 0.5 * snow));
            // a real wall: the photo is one pixel wide stripes there - take its tone from far up the mip chain
            float wall = smoothstep(0.5, 0.22, nW.y) * (1.0 - snow);
            if (wall > 0.0) {
              vec3 tone = texture2D(map, vMapUv, 5.0).rgb;
              tone += 0.85 * tone * pow(1.0 - min(tone, vec3(1.0)), vec3(4.0));
              col = mix(col, tone * (0.25 + 1.5 * rock), wall * 0.62);
            }
          }
          // grain of the ground close to the eye
          float near = 1.0 - smoothstep(30.0, 1100.0, dist);
          float grain = (texture2D(uDetail, vWPos.xz * 0.0071).r - 0.5) * 0.16;
          if (near > 0.0) grain += ((texture2D(uDetail, vWPos.xz * 0.23).r - 0.5) * 0.6 + (texture2D(uDetail, vWPos.xz * 0.041).r - 0.5) * 0.42) * near;      // (far ground does without)
          // water: how far into it this point lies (the field), where the ground is level enough to hold it
          float wsd = 0.0, wat = 0.0;
          if (uWaterK > 0.0) {
            vec4 wf = texture2D(uWater, vWPos.xz * uWaterT.xy + uWaterT.zw);
            wsd = (wf.r - 0.50196) * uWaterK;
            float aa = 0.45 + dist * 0.0016;
            wat = smoothstep(-aa, aa, wsd) * smoothstep(0.82, 0.94, nW.y);
            // a reservoir drawn down: the bed that has come out of the water is pale silt and scree with the lines the
            // falling level left; the wall of the dam on the lake's side is concrete, streaked by the water
            float bed = smoothstep(0.3, 0.7, wf.g) * smoothstep(uBed.x + 0.8, uBed.x - 1.5, vWPos.y) * (1.0 - wat);
            if (bed > 0.0) {
              float up = vWPos.y - uBed.y;
              float n1 = texture2D(uDetail, vWPos.xz * 0.0127).g, n2 = texture2D(uDetail, vWPos.xz * 0.097).r;
              float lines = 0.5 + 0.5 * sin(vWPos.y * 1.7 + n1 * 4.0);
              vec3 silt = vec3(0.60, 0.565, 0.50) * (0.66 + 0.4 * n1 + 0.2 * n2) * (0.9 + 0.1 * lines);
              silt *= mix(vec3(0.66, 0.67, 0.68), vec3(1.0), smoothstep(0.5, 7.0, up));           // still wet by the water
              float streak = texture2D(uDetail, vec2((vWPos.x + vWPos.z * 0.3) * 0.21, vWPos.y * 0.012)).g;
              vec3 conc = vec3(0.64, 0.63, 0.60) * (0.74 + 0.34 * streak) * mix(0.72, 1.0, smoothstep(1.0, 16.0, up));
              col = mix(col, mix(silt, conc, smoothstep(0.6, 0.35, nW.y)), bed);
            }
          }
          col *= 1.0 + grain * (1.0 - steep) * (1.0 - 0.75 * snow) * (1.0 - wat);
          // Wind-carved snow and broken strata, in metres so detail is
          // continuous across changes in terrain LOD and photo resolution.
          vec2 rockUV = vWPos.xz * 0.00086 + vec2(0.00035,0.0016)*vWPos.y;
          vec2 ridges = texture2D(uDetail,rockUV).rg - 0.5;
          vec2 seams = texture2D(uDetail,rockUV*3.3 + ridges*0.034).gr - 0.5;
          float relief = dot(ridges,vec2(0.42,0.27)) + dot(seams,vec2(0.25,0.2));
          col *= 1.0 + relief * (0.48 + steep * 0.85) * (1.0-wat);
          float fissure = smoothstep(0.22,0.49,-ridges.y-seams.x*0.38);
          col = mix(col, col*vec3(0.48,0.66,0.82), snow*fissure*(0.25+steep*0.7));
          diffuseColor.rgb *= col;`)
        .replace('vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;',
          // the photo carries the light of its day already: our sun only models the relief a little, and throws the pilot's shadow
          `vec3 outgoingLight = diffuseColor.rgb * uAmb + (reflectedLight.directDiffuse + reflectedLight.indirectDiffuse) * uSunK;
          if (wat > 0.0) {
            vec3 V = normalize(cameraPosition - vWPos);
            // ripples: sheets of little waves drifting across each other, each turned and sized differently so that no
            // pattern repeats; a river's run downhill with it. Far away they average out (the texture's mip levels)
            vec2 q = vWPos.xz;
            float slope = length(nW.xz);
            vec2 flow = slope > 0.004 ? normalize(nW.xz) * min(1.0, slope * 22.0) : vec2(0.0);
            vec2 r1 = texture2D(uRipple, q * 0.0171 + uTime * (vec2(0.011, 0.006) + flow * 0.05)).rg - 0.5;
            vec2 r2 = texture2D(uRipple, mat2(0.766, -0.643, 0.643, 0.766) * q * 0.047 + uTime * (vec2(-0.023, 0.031) + flow * 0.14)).rg - 0.5;
            vec2 r3 = texture2D(uRipple, mat2(0.259, 0.966, -0.966, 0.259) * q * 0.0031 + uTime * vec2(0.0021, -0.0016)).rg - 0.5;
            vec2 rip = r1 * 0.85 + mat2(0.766, 0.643, -0.643, 0.766) * r2 * 0.6 + mat2(0.259, -0.966, 0.966, 0.259) * r3 * 0.5;
            if (dist < 260.0) rip += (texture2D(uRipple, mat2(-0.5, 0.866, -0.866, -0.5) * q * 0.19 + uTime * (vec2(0.07, -0.05) + flow * 0.4)).rg - 0.5) * (0.5 * (1.0 - dist / 260.0));
            float rough = clamp(length(rip) * 2.2, 0.0, 1.0);
            vec3 N = normalize(vec3(-rip.x * 0.42, 1.0, -rip.y * 0.42));
            float nv = max(dot(N, V), 0.0);
            float fres = 0.02 + 0.98 * pow(1.0 - nv, 5.0);
            vec3 R = reflect(-V, N); R.y = abs(R.y);
            vec3 sky = mix(uSkyH, uSkyZ, pow(R.y, 0.45));
            // the sun on the water: sparks on the ripples close by, a broad sheen where they blur together
            float sd = max(dot(R, uSun), 0.0), far = smoothstep(150.0, 2500.0, dist);
            vec3 glint = uSunCol * (pow(sd, mix(520.0, 90.0, far)) * mix(30.0, 2.2, far) + pow(sd, 28.0) * 0.4);
            // the water's own colour: the photo with its glitter blurred away, deepening away from the shore
            vec3 body = texture2D(map, vMapUv, 2.5).rgb;
            float deep = smoothstep(0.0, 30.0, wsd);
            body = mix(body, vec3(0.018, 0.15, 0.17), 0.32 + 0.36 * deep) * (0.9 - 0.22 * deep);
            // white water where a river is steep, a thin lighter edge along the shore
            float foam = smoothstep(0.035, 0.16, slope) * smoothstep(0.42, 0.62, texture2D(uDetail, q * 0.19 + uTime * flow * 0.5).g + r2.x);
            foam += (1.0 - smoothstep(0.0, 1.3 + r1.x * 2.5, wsd)) * 0.2 * (1.0 - smoothstep(300.0, 1500.0, dist));
            vec3 wcol = body * (uAmb + uSunK * 1.25) * (1.0 - fres) + sky * fres * 0.92 + glint;
            wcol = mix(wcol, vec3(0.86, 0.9, 0.92) * (uAmb + uSunK * 1.6), clamp(foam, 0.0, 1.0));
            outgoingLight = mix(outgoingLight, wcol, wat);
          }
          // Moving cloud shadows, a low-altitude veil and forward scattering
          // near the sun. Leave the pilot's immediate flight line unobscured.
          vec3 viewRay = normalize(vWPos-cameraPosition);
          float mu = max(0.0,dot(viewRay,uSun));
          float lowSun = 1.0-smoothstep(0.11,0.65,uSun.y);
          vec2 drift = (vWPos.xz-uTime*vec2(7.,2.))*0.000115;
          float shade = smoothstep(0.42,0.78,texture2D(uDetail,drift).r);
          outgoingLight *= 1.0 - shade*0.18;
          float veil = smoothstep(120.,4200.,dist) * (1.0-smoothstep(1000.,3950.,vWPos.y));
          vec3 mist = mix(vec3(0.43,0.56,0.74),uSkyH,lowSun*0.50);
          outgoingLight = mix(outgoingLight,mist,veil*(0.18+0.15*shade));
          float scatter = smoothstep(250.,4500.,dist) * (0.026*pow(mu,4.) + 0.6*pow(mu,22.) + 1.35*pow(mu,96.));
          outgoingLight += uSunCol * scatter * (0.13+0.6*lowSun);
          `);
    };
    m.customProgramCacheKey = () => 'real-terrain';
    return m;
  }

  // ---------------- tiles ----------------
  const ZR = meta.root.z, MAXZ = 18;
  const group = new THREE.Group();
  scene.add(group);
  // one index / uv set per grid resolution; the skirt hangs from the four edges
  const shared = {};
  function gridOf(segs) {
    if (shared[segs]) return shared[segs];
    const n1 = segs + 1, uv = new Float32Array((n1 * n1 + 4 * n1) * 2), idx = [];
    for (let j = 0; j < n1; j++) for (let i = 0; i < n1; i++) { uv[(j * n1 + i) * 2] = i / segs; uv[(j * n1 + i) * 2 + 1] = j / segs; }
    for (let j = 0; j < segs; j++) for (let i = 0; i < segs; i++) { const a = j * n1 + i, b = a + 1, c = a + n1, d = c + 1; idx.push(a, c, b, b, c, d); }
    const edge = [];                                   // source vertex of every skirt vertex
    for (let i = 0; i < n1; i++) edge.push(i);
    for (let i = 0; i < n1; i++) edge.push(segs * n1 + i);
    for (let j = 0; j < n1; j++) edge.push(j * n1);
    for (let j = 0; j < n1; j++) edge.push(j * n1 + segs);
    const base0 = n1 * n1;
    edge.forEach((s, k) => { uv[(base0 + k) * 2] = uv[s * 2]; uv[(base0 + k) * 2 + 1] = uv[s * 2 + 1]; });
    for (let e = 0; e < 4; e++) for (let i = 0; i < segs; i++) {
      const k = e * n1 + i, a = edge[k], b = edge[k + 1], c = base0 + k, d = c + 1;
      idx.push(a, b, c, b, d, c, a, c, b, b, c, d);    // both ways round: seen from either side
    }
    return shared[segs] = { uv: new THREE.BufferAttribute(uv, 2), index: new THREE.BufferAttribute(new Uint32Array(idx), 1), edge, n1 };
  }
  const SEGS = 32, G = new Float32Array((SEGS + 3) * (SEGS + 3));

  class Node {
    constructor(z, tx, ty, parent) {
      this.z = z; this.tx = tx; this.ty = ty; this.parent = parent; this.kids = null;
      this.size = tileSize(z); this.x0 = tileX(z, tx); this.z0 = tileZ(z, ty);
      this.minY = parent ? parent.minY : 300; this.maxY = parent ? parent.maxY : 4200;
      this.mesh = null; this.tex = null; this.texState = 0; this.seen = 0; this.shown = 0; this.src = null;
      this.nx = parent ? parent.nx : 0; this.ny = parent ? parent.ny : 1; this.nz = parent ? parent.nz : 0; this.flat = parent ? parent.flat : 1;
      this.core = z >= C.z && inCore(this.x0 + this.size / 2, this.z0 + this.size / 2);
    }
  }
  function build(n) {
    const segs = SEGS, g = gridOf(segs), n1 = g.n1, step = n.size / segs, gw = segs + 3;
    // heights, one ring wider than the tile for the slopes; a fine tile only has one pixel of apron,
    // so its ring sits at most one pixel outside (ring = that distance in metres)
    let ring = step;
    if (n.core) {
      const sh = n.z - C.z, s = 1 << sh, ti = (n.tx >> sh) - C.tx, tj = (n.ty >> sh) - C.ty, t = fine[tj * NX + ti];
      t.used = frame;
      const px0 = (n.tx - ((n.tx >> sh) << sh)) * 256 / s + 1, py0 = (n.ty - ((n.ty >> sh) << sh)) * 256 / s + 1, dp = 256 / s / segs, rp = Math.min(dp, 1);
      ring = rp * PX;
      for (let j = 0; j < gw; j++) {
        const py = clamp(j === 0 ? py0 - rp : j === gw - 1 ? py0 + segs * dp + rp : py0 + (j - 1) * dp, 0, FT - 1.0001);
        for (let i = 0; i < gw; i++) G[j * gw + i] = bil(t.h, FT, clamp(i === 0 ? px0 - rp : i === gw - 1 ? px0 + segs * dp + rp : px0 + (i - 1) * dp, 0, FT - 1.0001), py);
      }
    } else {
      for (let j = 0; j < gw; j++) for (let i = 0; i < gw; i++) G[j * gw + i] = coarseAt(n.x0 + (i - 1) * step, n.z0 + (j - 1) * step);
    }
    const nv = n1 * n1 + 4 * n1, pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3);
    let lo = 1e9, hi = -1e9, sx = 0, sy = 0, sz = 0;
    for (let j = 0; j < n1; j++) for (let i = 0; i < n1; i++) {
      const k = (j * n1 + i) * 3, q = (j + 1) * gw + i + 1, h = G[q];
      pos[k] = n.x0 + i * step; pos[k + 1] = h; pos[k + 2] = n.z0 + j * step;
      const dx = (G[q + 1] - G[q - 1]) / ((i === 0 ? ring : step) + (i === segs ? ring : step)), dz = (G[q + gw] - G[q - gw]) / ((j === 0 ? ring : step) + (j === segs ? ring : step)), l = 1 / Math.hypot(dx, 1, dz);
      nor[k] = -dx * l; nor[k + 1] = l; nor[k + 2] = -dz * l;
      sx -= dx * l; sy += l; sz -= dz * l;
      if (h < lo) lo = h; if (h > hi) hi = h;
    }
    const drop = n.size * 0.08 + 3, b0 = n1 * n1;
    g.edge.forEach((s, k) => {
      const a = s * 3, b = (b0 + k) * 3;
      pos[b] = pos[a]; pos[b + 1] = pos[a + 1] - drop; pos[b + 2] = pos[a + 2];
      nor[b] = nor[a]; nor[b + 1] = nor[a + 1]; nor[b + 2] = nor[a + 2];
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('uv', g.uv); geo.setIndex(g.index);
    const cx = n.x0 + n.size / 2, cz = n.z0 + n.size / 2;
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, (lo + hi) / 2, cz), Math.hypot(n.size * 0.71, (hi - lo) / 2 + drop));
    n.minY = lo; n.maxY = hi;
    // which way the tile faces, and how much it is of one piece (1 = a plane)
    { const L = Math.hypot(sx, sy, sz); n.nx = sx / L; n.ny = sy / L; n.nz = sz / L; const f = L / (n1 * n1); n.flat = f * f * f * f; }
    const mat = makeMat();
    if (WAT) {
      const F = n.z >= 13 && inCore(cx, cz) ? WAT.core : WAT.far;
      if (fieldHasWater(F, n.x0, n.z0, n.size)) { const u = mat.userData.wat; u.tex.value = F.tex; u.t.value.set(1 / F.sx, 1 / F.sz, -F.x0 / F.sx, -F.z0 / F.sz); u.k.value = 255 * F.step; }
    }
    const mesh = new THREE.Mesh(geo, mat);
    mesh.visible = false; mesh.matrixAutoUpdate = false;        // (no shadow map on the ground: the pilot's shadow is a decal, see main.js)
    group.add(mesh);
    n.mesh = mesh;
    stats.built++;
  }
  function dispose(n) {
    if (n.kids) { for (const k of n.kids) dispose(k); n.kids = null; }
    if (n.mesh) { group.remove(n.mesh); n.mesh.geometry.dispose(); n.mesh.material.dispose(); n.mesh = null; stats.built--; }
    if (n.tex && n.z > ZR) { n.tex.dispose(); stats.tex--; }
    const loading = n.texState === 1;
    n.tex = null; n.texState = 0;
    if (loading) { if (n.ctl) n.ctl.abort(); else if (n.img) { n.img.onload = n.img.onerror = null; n.img.src = ''; n.img = null; texActive--; } }
    if (n.bmp) { if (n.bmp.close) n.bmp.close(); n.bmp = null; }
  }

  // ---------------- photos ----------------
  const stats = { built: 0, tex: 0, shown: 0, texFail: 0, texLoaded: 0 };
  let texActive = 0, online = true;
  const texQ = [];
  const texUrl = n => meta.wmts.replace('{z}', n.z).replace('{x}', n.tx).replace('{y}', n.ty);
  function setupTex(t) {
    t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = ANISO; t.needsUpdate = true;
    return t;
  }
  // photos are fetched and decoded off the main thread; the frame loop uploads a couple per frame
  const canBitmap = typeof createImageBitmap === 'function' && typeof AbortController === 'function';
  const texReady = [];
  function loadTex(n) {
    n.texState = 1; texActive++;
    const done = src => {
      texActive--; n.ctl = n.img = null;
      if (n.texState !== 1) { if (src && src.close) src.close(); return; }          // the tile has gone meanwhile
      if (src) { n.bmp = src; texReady.push(n); } else { n.texState = 3; n.texRetry = frame + 600; stats.texFail++; }
    };
    if (canBitmap) {
      const ctl = n.ctl = new AbortController();
      fetch(texUrl(n), { mode: 'cors', signal: ctl.signal }).then(r => { if (!r.ok) throw new Error('photo'); return r.blob(); }).then(b => createImageBitmap(b)).then(done, () => done(null));
    } else {
      const img = n.img = new Image();
      img.crossOrigin = 'anonymous'; img.decoding = 'async';
      img.onload = () => done(img); img.onerror = () => done(null);
      img.src = texUrl(n);
    }
  }
  function uploadPhotos(max) {
    for (let u = 0; u < max && texReady.length;) {
      const n = texReady.shift(), src = n.bmp;
      n.bmp = null;
      if (n.texState !== 1 || !src) { if (src && src.close) src.close(); continue; }
      n.tex = setupTex(new THREE.Texture(src));
      if (src.close) n.tex.onUpdate = t => { src.close(); t.onUpdate = null; };       // once on the GPU the decoded copy can go
      n.texState = 2; stats.tex++; stats.texLoaded++; u++;
    }
  }
  // the photo a node shows: its own, or the part of the nearest ancestor's that covers it
  const _t = new THREE.Vector4();
  function applyTex(n) {
    let a = n; while (a.texState !== 2) a = a.parent;
    if (n.src === a) return;
    n.src = a;
    const dz = n.z - a.z, s = 1 / (1 << dz), ox = (n.tx - (a.tx << dz)) * s, oy = (n.ty - (a.ty << dz)) * s;
    const r = a.rect || _t.set(1, 1, 0, 0);
    n.mesh.material.map = a.tex;
    n.mesh.material.userData.uvT.value.set(r.x * s, r.y * s, r.z + r.x * ox, r.w + r.y * oy);
  }

  // ---------------- the quadtree ----------------
  const roots = [];
  const baseTex = setupTex(new THREE.Texture());
  for (let j = 0; j < meta.root.n; j++) for (let i = 0; i < meta.root.n; i++) {
    const n = new Node(ZR, meta.root.tx + i, meta.root.ty + j, null);
    n.tex = baseTex; n.texState = 2; n.rect = new THREE.Vector4(1 / meta.root.n, 1 / meta.root.n, i / meta.root.n, j / meta.root.n);
    build(n); roots.push(n);
  }
  await new Promise((res, rej) => { const im = new Image(); im.onload = () => { baseTex.image = im; baseTex.needsUpdate = true; res(); }; im.onerror = rej; im.src = base + 'base.jpg'; });
  onProgress(0.5);

  const cam = new THREE.Vector3(), frustum = new THREE.Frustum(), pm = new THREE.Matrix4(), wide = new THREE.PerspectiveCamera(), box = new THREE.Box3();
  let tau = 0.4, tanF = 1, buildQ = [], shownNow = [], shownLast = [], maxZoom = MAXZ, pending = 0, now = 0, keep = 8000, farK = 0.9;
  function visit(n) {
    n.seen = now;
    const dx = Math.max(n.x0 - cam.x, 0, cam.x - n.x0 - n.size), dz = Math.max(n.z0 - cam.z, 0, cam.z - n.z0 - n.size), dy = Math.max(n.minY - cam.y, 0, cam.y - n.maxY);
    const d = Math.max(1, Math.hypot(dx, dy, dz));
    box.min.set(n.x0, n.minY - 5, n.z0); box.max.set(n.x0 + n.size, n.maxY + 5, n.z0 + n.size);
    const inView = frustum.intersectsBox(box);
    const zmax = n.core || n.z < C.z ? maxZoom : 16;
    // how large the tile looks; ground seen at a flat angle needs less (a wall facing the eye keeps all of it)
    const vx = n.x0 + n.size / 2 - cam.x, vy = (n.minY + n.maxY) / 2 - cam.y, vz = n.z0 + n.size / 2 - cam.z;
    const facing = Math.abs(vx * n.nx + vy * n.ny + vz * n.nz) / Math.max(1, Math.hypot(vx, vy, vz));
    const k = n.size / (d * tanF) * (1 - 0.62 * (1 - facing) * n.flat);
    const fat = 1 + farK * clamp((d - 2500) / 9000, 0, 1);       // far away a coarser tile will do: the haze hides it
    if (n.z < zmax && k > (inView ? tau : tau * 4) * fat) {
      if (!n.kids) n.kids = [new Node(n.z + 1, n.tx * 2, n.ty * 2, n), new Node(n.z + 1, n.tx * 2 + 1, n.ty * 2, n), new Node(n.z + 1, n.tx * 2, n.ty * 2 + 1, n), new Node(n.z + 1, n.tx * 2 + 1, n.ty * 2 + 1, n)];
      let ready = true;
      for (const c of n.kids) if (!c.mesh) { ready = false; c.seen = now; c.prio = k; buildQ.push(c); }
      if (ready) { for (const c of n.kids) visit(c); return; }
      pending++;
    }
    shownNow.push(n); n.shown = frame;
    if (inView && n.texState === 0 || (n.texState === 3 && frame > n.texRetry && online)) { n.prio = k; texQ.push(n); }
    applyTex(n);
  }
  function prune(n) {
    if (!n.kids) return;
    let old = true;
    for (const c of n.kids) { prune(c); if (now - c.seen < keep || c.kids) old = false; }
    if (old) { for (const c of n.kids) dispose(c); n.kids = null; }
  }
  window.addEventListener('online', () => { online = true; });
  window.addEventListener('offline', () => { online = false; });

  const T = {
    noise: SH.uDetail.value, meta, heightAt, coarseAt, inCore, fineAt, requestAround, group, stats, tileSize, tileX, tileZ, S15, PX, CX0, CZ0, NX, NY, CN, fine,
    waterDist, hasWater: !!WAT,
    setSky(sunDir, sunCol, zenith, horizon) { SH.uSun.value.copy(sunDir); SH.uSunCol.value.copy(sunCol); SH.uSkyZ.value.copy(zenith); SH.uSkyH.value.copy(horizon); },
    setTime(t) { SH.uTime.value = t; },
    X0: CX0, X1: CX0 + NX * S15, Z0: CZ0, Z1: CZ0 + NY * S15,
    onFine: f => fineListeners.push(f),
    setDetail(t, zmax, fk = 0.9) { tau = t; maxZoom = zmax; farK = fk; },
    setShade(amb, sunK) { SH.uAmb.value = amb; SH.uSunK.value = sunK; },
    get pending() { return pending + buildQ.length; },
    get photosPending() { return texQ.length + texActive + texReady.length; },
    get fineLoading() { return fineLoading; },
    // follow the camera; focus = the pilot (the fine elevation around him is kept loaded for the collision)
    update(camera, focus) {
      frame++; now = performance.now();
      camera.updateMatrixWorld();
      cam.copy(camera.position);
      tanF = Math.tan(camera.fov * Math.PI / 360) / Math.tan(38 * Math.PI / 180);
      wide.fov = Math.min(150, camera.fov + 16); wide.aspect = camera.aspect; wide.near = camera.near; wide.far = camera.far; wide.updateProjectionMatrix();
      // Include the menu's off-axis lens in the tile visibility test.
      wide.projectionMatrix.elements[8] = camera.projectionMatrix.elements[8];
      wide.projectionMatrix.elements[9] = camera.projectionMatrix.elements[9];
      frustum.setFromProjectionMatrix(pm.multiplyMatrices(wide.projectionMatrix, camera.matrixWorldInverse));
      buildQ = []; texQ.length = 0; pending = 0;
      const t = shownLast; shownLast = shownNow; shownNow = t; shownNow.length = 0;
      for (const r of roots) visit(r);
      for (const n of shownLast) if (n.shown !== frame && n.mesh) n.mesh.visible = false;
      for (const n of shownNow) n.mesh.visible = true;
      stats.shown = shownNow.length;
      // build what is missing, the largest-looking first, a few milliseconds per frame
      buildQ.sort((a, b) => b.prio - a.prio);
      const t0 = performance.now();
      for (const n of buildQ) {
        if (n.mesh) continue;
        if (n.core) { const s = n.z - C.z; if (!needFine((n.tx >> s) - C.tx, (n.ty >> s) - C.ty)) continue; }
        build(n);
        if (performance.now() - t0 > 5) break;
      }
      uploadPhotos(2);
      if (texQ.length && texActive < 8) {
        texQ.sort((a, b) => b.prio - a.prio);
        for (const n of texQ) { if (texActive >= 8) break; if (n.texState === 0 || n.texState === 3) loadTex(n); }
      }
      if (focus) { if (frame % 20 === 0) requestAround(focus.x, focus.z, 2300); if (frame % 120 === 60) evictFine(focus.x, focus.z); }
      // tiles out of use are kept a few seconds (a turn of the head brings them back); fewer when memory fills up
      if (frame % 60 === 0) { keep = stats.tex > 380 ? 1500 : stats.tex > 300 ? 4000 : 8000; for (const r of roots) prune(r); }
    },
  };
  return T;
}
