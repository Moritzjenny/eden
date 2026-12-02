import * as THREE from './vendor/three.module.min.js';
import { clamp, lerp, smooth, rng, hash2, fbm } from './util.js';
import { Soup, beam, boxS } from './geom.js';
import { towerTextures, signTexture } from './textures.js';

// The harbour town: pencil towers climbing the hillside, estates of identical blocks, old tenements with
// signs over the streets, glass offices by the water, a racecourse to land on, a container terminal,
// ferries and junks in the harbour and the skyline of the far shore.
// planCity(): where the green spaces are and how high the town may build (needed before the terrain is coloured).
// buildCity(): the meshes and the collision boxes.

const C = h => new THREE.Color(h);
const FL = 3.1, BAY = 3.3;            // a floor, a bay (m) - the facade tiles are 4 x 4 of these

export function planCity(W) {
  const PK = W.PARK, T = W.town, side = PK.rx + 36;
  const parkE = (x, z, pad = 0) => Math.hypot((x - PK.x) / (PK.rx + pad), (z - PK.z) / (PK.rz + pad));   // < 1 inside the racecourse
  // the approach: out of the ravine, over the old town, onto the racecourse - nothing tall may stand in it
  const C0 = { x: W.ravineX(1690), z: 1690 }, C1 = { x: W.ravineX(W.RZ1), z: W.RZ1 }, C2 = { x: PK.x, z: PK.z };
  const segD = (x, z, a, b) => { const dx = b.x - a.x, dz = b.z - a.z, t = clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz), 0, 1); return Math.hypot(x - a.x - dx * t, z - a.z - dz * t); };
  const corrD = (x, z) => Math.min(segD(x, z, C0, C1), segD(x, z, C1, C2));
  // the grounds of the racecourse: the oval and the corners around it, between the two streets beside it
  const inGrounds = (x, z, pad = 0) => Math.abs(x - PK.x) < side - 9 + pad && Math.abs(z - PK.z) < PK.rz + 27 + pad;
  // some blocks between the streets stay green, and so do stretches of the waterfront
  const pocket = (x, z) => {
    if (z < T.zMain + 26 || Math.abs(x - PK.x) < side + 10) return 0;
    const bx = Math.floor((x - PK.x - side) / 188), u = x - PK.x - side - bx * 188;
    const row = z < PK.z ? 0 : 1, z0 = row ? PK.z : T.zMain + 10, z1 = row ? T.z2 : PK.z;
    if (z > T.z2) return 0;
    if (hash2(bx * 7 + 11, row * 13 + 5) > 0.14) return 0;
    return smooth(11, 17, Math.min(u, 188 - u)) * smooth(13, 19, Math.min(z - z0, z1 - z));
  };
  const front = (x, z) => {
    const cz = W.coastZ(x);
    if (z < T.z2 + 12 || z > cz - 7 || Math.abs(x - W.CAPE.x) < 250) return 0;
    const k = Math.floor(x / 150), u = x - k * 150;
    if (hash2(k * 3 + 1, 77) > 0.5) return 0;
    return smooth(4, 12, Math.min(u, 150 - u)) * smooth(T.z2 + 12, T.z2 + 18, z) * (1 - smooth(cz - 14, cz - 8, z));
  };
  W.parkE = parkE; W.corrD = corrD; W.inGrounds = inGrounds;
  // lawn (terrain colour and grass)
  W.greenAt = (x, z) => {
    if (z < T.zMain + 18) return 0;
    if (inGrounds(x, z)) return 1;
    return Math.max(pocket(x, z), front(x, z));
  };
  // extra tree density
  W.parkAt = (x, z) => {
    if (z < T.zMain + 18) return 0;
    if (inGrounds(x, z)) return parkE(x, z, 9) > 1 && !(z < PK.z - PK.rz + 4 && Math.abs(x - PK.x) < 96) ? 1.55 : 0;
    return 1.5 * Math.max(pocket(x, z), front(x, z));
  };
  // no trees on the container terminal or on the racecourse
  W.noTree = (x, z) => (Math.abs(x - W.CAPE.x) < 240 && z > T.z2 + 26) || parkE(x, z, 6) < 1;
  // the tracks of the racecourse (no grass blades there)
  W.trackAt = (x, z) => parkE(x, z) < 1.01 && Math.hypot((x - PK.x) / (PK.rx - 40), (z - PK.z) / (PK.rz - 40)) > 1;
  // how high the town builds here (m)
  W.cityH = (x, z) => {
    const v = smooth(100, 330, corrD(x, z));
    const west = Math.exp(-(((x - (PK.x - 600)) / 300) ** 2)), east = Math.exp(-(((x - (PK.x + 640)) / 320) ** 2));
    const cbd = Math.max(west, east * 0.72) * smooth(2090, 2330, z);
    const n = fbm(x * 0.006 + 50, z * 0.006) * 0.5 + 0.5;
    const edge = 1 - 0.35 * smooth(800, 1250, Math.abs(x - PK.x));
    return { h: lerp(8, (72 + 58 * n + 125 * cbd) * edge, v), cbd, v };
  };
}

// facade material: the tile's alpha says where the glass is; glass mirrors the sky (and the town below it)
function towerMaterial(W, map, tintGlass) {
  const m = new THREE.MeshLambertMaterial({ map, vertexColors: true });
  m.onBeforeCompile = sh => {
    W.worldPos(sh);
    Object.assign(sh.uniforms, { uSun: { value: W.sunDir }, uHor: { value: (W.fog || C('#c6d6de')).clone() }, uTop: { value: C('#3a78c8') } });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWN3;')
      .replace('#include <defaultnormal_vertex>', '#include <defaultnormal_vertex>\n  vWN3 = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uSun, uHor, uTop; varying vec3 vWN3;')
      .replace('#include <map_fragment>', '#include <map_fragment>\n  float glassM = clamp(sampledDiffuseColor.a * 2.0 - 1.0, 0.0, 1.0);')
      .replace('#include <color_fragment>', tintGlass ? 'diffuseColor.rgb *= vColor;' : 'diffuseColor.rgb *= mix(vColor, vec3(1.0), glassM);')
      .replace('#include <opaque_fragment>', `{
        vec3 Vd = normalize(cameraPosition - vWPos), Nw = normalize(vWN3);
        vec3 Rd = reflect(-Vd, Nw);
        float fr = 0.07 + 0.93 * pow(1.0 - clamp(dot(Nw, Vd), 0.0, 1.0), 4.0);
        vec3 skyc = mix(uHor, uTop, pow(clamp(Rd.y, 0.0, 1.0), 0.5));
        float up = Rd.y + (vn(vWPos.xz * 0.021 + vWPos.y * 0.033) - 0.5) * 0.3;      // the skyline in the mirror is ragged
        vec3 env = mix(vec3(0.16, 0.2, 0.19), skyc, smoothstep(-0.06, 0.1, up));
        float sunR = pow(max(dot(Rd, uSun), 0.0), 260.0) * 7.0;
        outgoingLight += diffuseColor.rgb * vec3(0.17, 0.19, 0.23);              // light bouncing about between the walls of a bright town
        outgoingLight = mix(outgoingLight, env, glassM * clamp(fr * 0.85 + 0.1, 0.0, 0.9)) + vec3(1.0, 0.92, 0.78) * sunR * glassM;
      }
      #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'tower' + (tintGlass ? 'G' : 'W');
  return m;
}

export function buildCity(W, buildSite) {
  const R = rng(7070);
  const { scene } = W, PK = W.PARK, T = W.town, SEA = W.SEA_Y;
  const tex = towerTextures();
  const S = { res: new Soup(), strip: new Soup(), old: new Soup(), glass: new Soup(), shop: new Soup() };
  const SP = new Soup();           // plain, flat shaded: roofs, plinths, plant, piers
  const SN = new Soup();           // signs
  const all = [], lots = [];
  let nTowers = 0;

  // ---------------- placing ----------------
  // oriented rectangles: do two lots overlap (with a gap)?
  const overlap = (a, b, gap) => {
    const dx = b.x - a.x, dz = b.z - a.z;
    if (Math.abs(dx) + Math.abs(dz) > (a.hw + a.hd + b.hw + b.hd + gap) * 1.5) return false;
    for (const o of [a, b]) for (const ax of [[o.c, -o.s], [o.s, o.c]]) {
      const ra = Math.abs(a.c * ax[0] - a.s * ax[1]) * a.hw + Math.abs(a.s * ax[0] + a.c * ax[1]) * a.hd;
      const rb = Math.abs(b.c * ax[0] - b.s * ax[1]) * b.hw + Math.abs(b.s * ax[0] + b.c * ax[1]) * b.hd;
      if (Math.abs(dx * ax[0] + dz * ax[1]) > ra + rb + gap) return false;
    }
    return true;
  };
  const lot = (x, z, w, d, rot) => ({ x, z, hw: w / 2, hd: d / 2, c: Math.cos(rot), s: Math.sin(rot) });
  const free = (l, gap) => !lots.some(o => overlap(l, o, gap));
  const corners = l => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [l.x + a * l.hw * l.c + b * l.hd * l.s, l.z - a * l.hw * l.s + b * l.hd * l.c]);
  const culvert = { x: W.ravineX(W.RZ1 + 50), z: W.RZ1 + 50 };
  // exact distance to the nearest street or road centreline (the world's own road raster is too coarse for house fronts)
  const SC = 40, SG = new Map();
  for (const pts of [W.road.pts, ...W.streets]) for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    for (let cx = Math.floor((Math.min(a.x, b.x) - 45) / SC); cx <= Math.floor((Math.max(a.x, b.x) + 45) / SC); cx++) for (let cz = Math.floor((Math.min(a.z, b.z) - 45) / SC); cz <= Math.floor((Math.max(a.z, b.z) + 45) / SC); cz++) {
      const k = cx + ',' + cz; if (!SG.has(k)) SG.set(k, []); SG.get(k).push(a, b);
    }
  }
  const streetD = (x, z) => {
    const l = SG.get(Math.floor(x / SC) + ',' + Math.floor(z / SC)); if (!l) return 99;
    let best = 99;
    for (let i = 0; i < l.length; i += 2) { const a = l[i], b = l[i + 1], dx = b.x - a.x, dz = b.z - a.z, t = clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1), 0, 1), d = Math.hypot(x - a.x - dx * t, z - a.z - dz * t); if (d < best) best = d; }
    return best;
  };
  const samples = l => { const c = corners(l); return [...c, ...c.map((p, i) => [(p[0] + c[(i + 1) % 4][0]) / 2, (p[1] + c[(i + 1) % 4][1]) / 2]), [l.x, l.z]]; };
  // may something stand here at all?
  const okTown = (l, road = 3.4) => {
    const r = Math.max(l.hw, l.hd);
    if (l.x < T.x0 + r || l.x > T.x1 - r || W.isWater(l.x, l.z)) return false;
    if (W.inGrounds(l.x, l.z, r + 4) || W.greenAt(l.x, l.z) > 0.2) return false;
    if (Math.hypot(l.x - culvert.x, l.z - culvert.z) < r + 26 || W.ravDist(l.x, l.z) < r + 24) return false;
    for (const [cx, cz] of samples(l)) {
      if (cz > W.coastZ(cx) - 9 || streetD(cx, cz) < 4.4 + road || W.greenAt(cx, cz) > 0.2) return false;
      if (Math.abs(cx - W.CAPE.x) < 232 && cz > T.z2 + 30) return false;        // the container terminal
    }
    return true;
  };
  const beside = (pts, i, off, side) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    let tx = b.x - a.x, tz = b.z - a.z; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
    return { x: pts[i].x + tz * side * off, z: pts[i].z - tx * side * off, rot: Math.atan2(-tz * side, tx * side) };
  };

  // ---------------- one building ----------------
  const plan = (kind, w, d) => {
    const a = w / 2, b = d / 2;
    if (kind === 'cross') { const p = w * 0.27, q = d * 0.27; return [[-p, b], [p, b], [p, q], [a, q], [a, -q], [p, -q], [p, -b], [-p, -b], [-p, -q], [-a, -q], [-a, q], [-p, q]]; }
    if (kind === 'cham') { const k = Math.min(w, d) * 0.2; return [[-a + k, b], [a - k, b], [a, b - k], [a, -b + k], [a - k, -b], [-a + k, -b], [-a, -b + k], [-a, b - k]]; }
    return [[-a, b], [a, b], [a, -b], [-a, -b]];
  };
  const CONC = C('#a9a59c'), ROOFS = ['#7f8387', '#8d8a84', '#6f7377', '#93897c', '#6f8a6a', '#9a6f5c'].map(C);
  const WHITE = C('#ffffff');
  // o: x, z, rot, w, d, h (m above the podium), style, col, plan, podium (floors), crown, y0 (fixed base level), solid
  function tower(o) {
    const { x, z, rot, w, d, style } = o;
    const c = Math.cos(rot), s = Math.sin(rot);
    const L = (lx, y, lz) => [x + lx * c + lz * s, y, z - lx * s + lz * c];
    let lo = Infinity, hi = -Infinity;
    if (o.y0 !== undefined) lo = hi = o.y0;
    else for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]]) { const p = L(a * w / 2, 0, b * d / 2), gy = W.groundH(p[0], p[2]); lo = Math.min(lo, gy); hi = Math.max(hi, gy); }
    const g0 = lerp(lo, hi, 0.7) + 0.25, base = lo - 2.5;
    const fl = style === 'glass' ? 3.9 : FL, bay = style === 'glass' ? 3.0 : BAY;
    const nf = Math.max(2, Math.round(o.h / fl)), pf = o.podium || 0, PFH = 4.3;
    const y1 = g0 + pf * PFH, top = y1 + nf * fl;
    const pl = plan(o.plan, w, d), col = o.col;
    // walls of a storey band: a quad per wall, the facade tile repeating over it
    const ring = (P, ya, yb, soup, cl, bayW, floors, tileFloors) => {
      for (let k = 0; k < P.length; k++) {
        const A = P[k], B = P[(k + 1) % P.length], len = Math.hypot(B[0] - A[0], B[1] - A[1]);
        const nb = Math.max(1, Math.round(len / bayW)), u0 = Math.floor(R() * 4) / 4, u1 = u0 + nb / 4, v1 = floors / tileFloors;
        // the walls inside the notches of a cross-shaped tower lie in its own shade
        const inner = P.length === 12 && k % 3 !== 0 && soup !== SP;
        soup.quad(L(A[0], ya, A[1]), L(B[0], ya, B[1]), L(B[0], yb, B[1]), L(A[0], yb, A[1]), [[u0, 0], [u1, 0], [u1, v1], [u0, v1]], inner ? cl.clone().multiplyScalar(0.74) : cl);
      }
    };
    const cap = (P, y, cl) => { for (let k = 0; k < P.length; k++) { const A = P[k], B = P[(k + 1) % P.length]; SP.tri(L(0, y, 0), L(A[0], y, A[1]), L(B[0], y, B[1]), [0, 0], [1, 0], [1, 1], cl); } };
    if (g0 - base > 0.3) ring(pl, base, g0, SP, CONC, 4, 1, 1);
    if (pf) ring(pl, g0, y1, S.shop, o.shopCol || WHITE, BAY, pf, 2);
    ring(pl, y1, top, S[style], col, bay, nf, 4);
    const roofC = o.roofCol || R.pick(ROOFS);
    // parapet and roof
    ring(pl, top, top + 1.0, SP, style === 'glass' ? col.clone().multiplyScalar(0.55) : col.clone().multiplyScalar(0.9), 4, 1, 1);
    cap(pl, top + 0.35, roofC);
    let peak = top + 1.0;
    const boxes = [];
    const addBox = (hx, hz, ya, yb) => boxes.push(W.addBox(x, (ya + yb) / 2, z, hx, (yb - ya) / 2, hz, rot, o.kind || 'Hochhaus'));
    if (!o.ghost) {
      if (o.plan === 'cross') { addBox(w / 2, d * 0.27, base, top + 1); addBox(w * 0.27, d / 2, base, top + 1); }
      else addBox(w / 2, d / 2, base, top + 1);
    }
    const sc = (P, k) => P.map(p => [p[0] * k, p[1] * k]);
    if (o.crown === 'step') {
      // setbacks and a mast
      let ya = top + 0.35, k = 0.74;
      for (let i = 0; i < 2; i++) {
        const hh = Math.max(2, Math.round(o.h * (i ? 0.045 : 0.07) / fl)) * fl, P2 = sc(plan(o.plan === 'cross' ? 'box' : o.plan, w, d), k);
        ring(P2, ya, ya + hh, S[style], col, bay, hh / fl, 4); cap(P2, ya + hh, roofC);
        if (!o.ghost) addBox(w * k / 2, d * k / 2, ya, ya + hh);
        ya += hh; k *= 0.62;
      }
      const mh = o.h * 0.13;
      beam(SP, L(0, ya, 0), L(0, ya + mh, 0), 1.3, C('#d9dde0')); beam(SP, L(0, ya + mh, 0), L(0, ya + mh * 1.5, 0), 0.5, C('#c8ccd0'));
      if (!o.ghost) W.addOb(x, z, 1.4, ya + mh * 1.5, 'Antenne');
      peak = ya + mh * 1.5;
    } else if (o.crown === 'pyr') {
      const ph = Math.min(w, d) * 0.55, cl = col.clone().multiplyScalar(0.8);
      for (let k = 0; k < pl.length; k++) { const A = pl[k], B = pl[(k + 1) % pl.length]; S[style].tri(L(A[0], top + 1, A[1]), L(B[0], top + 1, B[1]), L(0, top + 1 + ph, 0), [0, 0], [1, 0], [0.5, 0.5], cl); }
      if (!o.ghost) addBox(w * 0.27, d * 0.27, top + 1, top + 1 + ph * 0.5);
      peak = top + 1 + ph;
    } else if (o.crown === 'fins') {
      // two blades rising past the roof on the short sides
      const fh = o.h * 0.09;
      for (const sd of [-1, 1]) { const p = L(sd * (w / 2 - 0.6), top + fh / 2, 0); boxS(SP, p[0], p[1], p[2], 0.6, fh / 2, d / 2, rot, col.clone().multiplyScalar(0.7)); if (!o.ghost) boxes.push(W.addBox(p[0], p[1], p[2], 0.6, fh / 2, d / 2, rot, 'Hochhaus')); }
      peak = top + fh;
    } else {
      // roof plant: lift machine room, water tank, sometimes a helipad or an aerial
      const mw = Math.min(w, d) * R.range(0.16, 0.24), mx = R.range(-0.15, 0.15) * w, mz = R.range(-0.15, 0.15) * d, mh = R.range(3, 5.5);
      const p = L(mx, top + 0.35 + mh / 2, mz); boxS(SP, p[0], p[1], p[2], mw, mh / 2, mw * 0.8, rot, C('#b9b6ae'));
      if (!o.ghost) boxes.push(W.addBox(p[0], p[1], p[2], mw, mh / 2, mw * 0.8, rot, 'Hochhaus'));
      peak = top + 0.35 + mh;
      if (o.plan !== 'cross' && R() < 0.5) { const q = L(-mx * 1.5 + w * 0.2, top + 1.6, -mz - d * 0.22); boxS(SP, q[0], q[1], q[2], 1.6, 1.3, 1.6, rot, C('#8a9aa6')); }
      if (style === 'glass' && R() < 0.3 && Math.min(w, d) > 26) {
        const hp = L(-w * 0.2, top + 0.5, d * 0.18), rr = Math.min(w, d) * 0.2;
        for (let k = 0; k < 10; k++) { const a0 = k / 10 * 6.2832, a1 = (k + 1) / 10 * 6.2832; SP.tri([hp[0], hp[1], hp[2]], [hp[0] + Math.sin(a0) * rr, hp[1], hp[2] + Math.cos(a0) * rr], [hp[0] + Math.sin(a1) * rr, hp[1], hp[2] + Math.cos(a1) * rr], [0, 0], [1, 0], [1, 1], k % 2 ? C('#e8c53a') : C('#4a4f55')); }
      } else if (R() < 0.3) { const q = L(mx, peak, mz); beam(SP, q, [q[0], q[1] + R.range(6, 14), q[2]], 0.35, C('#d0d4d8')); }
    }
    all.push({ x, z, r: Math.max(w, d) * 0.6 });
    nTowers++;
    return { top, peak, g0, y1, L, boxes };
  }
  // signs hanging out over the street from the front of a building
  const SIGN_UV = k => { const u0 = (k % 4) / 4, v0 = 1 - (Math.floor(k / 4) + 1) / 2; return [[u0, v0], [u0 + 0.25, v0], [u0 + 0.25, v0 + 0.5], [u0, v0 + 0.5]]; };
  const signs = (o, t, n) => {
    for (let i = 0; i < n; i++) {
      const lx = R.range(-0.45, 0.45) * o.w, sw = R.range(1.3, 2.1), sh = sw * 3.5, y = t.g0 + R.range(4.6, Math.max(6, Math.min(17, t.top - t.g0 - sh - 1)));
      const a = t.L(lx, y, o.d / 2 + 0.35), b = t.L(lx, y, o.d / 2 + 0.35 + sw), uv = SIGN_UV(Math.floor(R() * 8));
      SN.quad(a, b, [b[0], b[1] + sh, b[2]], [a[0], a[1] + sh, a[2]], uv, WHITE);
      SN.quad(b, a, [a[0], a[1] + sh, a[2]], [b[0], b[1] + sh, b[2]], [uv[1], uv[0], uv[3], uv[2]], WHITE);
    }
  };

  // ---------------- palettes ----------------
  const RES = ['#f1e5d6', '#f3d5c5', '#e7d2ae', '#d6e3cd', '#d3e1ec', '#f1ede4', '#ecdca2', '#e6bfae', '#cdd6da', '#e9cfd6', '#f6f3ee', '#dcc9a6'].map(C);
  const OLD = ['#e4d9c6', '#d6cab4', '#cdd4c6', '#e1c7b6', '#c7cdd4', '#e6deb4', '#d9b9a9', '#bfd0cf', '#e0d8d0'].map(C);
  const GLASS = ['#7dbdd0', '#5b93cf', '#a6c0cc', '#587888', '#cfa765', '#6fb39c', '#44607a', '#8ec7d6', '#3f6f8c', '#b7c8d2'].map(C);
  const STRIP = ['#efe7d8', '#dcd8d0', '#f4f1ea', '#c9b79c', '#d8c8b8', '#bfc9cf', '#e8d9c0'].map(C);

  // ---------------- landmarks first: the tallest towers of the financial district ----------------
  const landmark = (x, z, w, d, h, col, crown, pl = 'cham') => {
    const l = lot(x, z, w, d, 0);
    for (let t = 0; t < 30 && !(okTown(l, 5) && free(l, 12)); t++) { l.x += R.range(-18, 18); l.z += R.range(-10, 10); }
    if (!(okTown(l, 5) && free(l, 12))) return;
    lots.push(l);
    tower({ x: l.x, z: l.z, rot: 0, w, d, h, style: 'glass', col: C(col), plan: pl, podium: 2, crown });
  };
  landmark(PK.x - 620, T.z2 - 42, 44, 44, 285, '#8fc4d4', 'step');
  landmark(PK.x - 500, T.z2 - 50, 40, 36, 215, '#4f7fb8', 'fins', 'box');
  landmark(PK.x - 760, T.z2 - 46, 38, 38, 190, '#cfa765', 'pyr', 'box');
  landmark(PK.x + 640, T.z2 - 44, 42, 40, 230, '#6fb39c', 'step');
  landmark(PK.x - 690, PK.z - 60, 36, 36, 170, '#44607a', 'pyr', 'cham');

  // ---------------- the racecourse grandstand ----------------
  {
    const gx = PK.x, gz = PK.z - PK.rz - 15, gy = W.groundH(gx, gz + 8);
    lots.push(lot(gx, gz, 176, 20, 0));
    const col = C('#e9e6df'), dark = C('#5a6068');
    // stepped tiers facing the track, a glass box behind and a roof cantilevered over the seats
    for (let k = 0; k < 6; k++) boxS(SP, gx, gy + 1.2 + k * 1.3, gz + 6.5 - k * 1.7, 84, 1.3 + k * 0.01, 1.2, 0, k % 2 ? C('#c8ccd2') : C('#3f8f5a'));
    boxS(SP, gx, gy + 7.5, gz - 5.5, 86, 7.8, 4.6, 0, col);
    boxS(SP, gx, gy + 11.8, gz - 0.6, 84, 1.6, 0.5, 0, dark);
    boxS(SP, gx, gy + 17.2, gz + 1.5, 88, 0.45, 9.5, 0, C('#f4f2ec'));
    for (let k = -4; k <= 4; k++) beam(SP, [gx + k * 20, gy + 15, gz - 6], [gx + k * 20, gy + 17, gz + 10], 0.5, dark);
    W.addBox(gx, gy + 8.5, gz - 2, 88, 9.4, 9.5, 0, 'Tribüne');
    all.push({ x: gx - 50, z: gz, r: 40 }, { x: gx + 50, z: gz, r: 40 }, { x: gx, z: gz, r: 40 });
    // floodlights at the four corners of the grounds
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const x = PK.x + sx * (PK.rx + 14), z = PK.z + sz * (PK.rz + 12), y = W.groundH(x, z), H = 34;
      beam(SP, [x, y - 1, z], [x, y + H, z], 0.9, C('#c9cdd2'));
      boxS(SP, x - sx * 1.2, y + H + 1.2, z - sz * 1.2, 2.6, 1.6, 0.4, Math.atan2(sx, sz), C('#f4f1e0'));
      W.addOb(x, z, 1.1, y + H + 3, 'Flutlicht');
    }
  }

  // ---------------- rows of buildings along the streets ----------------
  const main = W.road.pts.filter(p => p.z > T.zMain - 26 && !p.bridge);
  const rows = [main, ...W.streets];
  const build = (l, rot, ch, pick) => {
    // what stands here depends on how high the town may build
    const { h, cbd, v } = ch;
    if (h < 30) {
      // (right under the approach the old town stays low: two to four floors)
      const fl = Math.round(clamp(h / FL + R.range(-0.8, 1.4), 2, 9));
      const t = tower({ x: l.x, z: l.z, rot, w: l.hw * 2, d: l.hd * 2, h: fl * FL, style: 'old', col: R.pick(OLD), plan: 'box', podium: fl > 2 ? 1 : 0, kind: 'Altbau' });
      signs({ w: l.hw * 2, d: l.hd * 2 }, t, R() < 0.75 ? 1 + Math.floor(R() * 3) : 0);
      return;
    }
    const hh = h * R.range(0.72, 1.12);
    if (cbd > 0.42 && R() < 0.4 + cbd * 0.5) {
      tower({ x: l.x, z: l.z, rot, w: l.hw * 2, d: l.hd * 2, h: hh * 1.05, style: R() < 0.75 ? 'glass' : 'strip', col: R() < 0.75 ? R.pick(GLASS) : R.pick(STRIP), plan: R() < 0.4 ? 'cham' : 'box', podium: 2, crown: R() < 0.22 ? 'step' : R() < 0.25 ? 'fins' : R() < 0.15 ? 'pyr' : '' });
    } else {
      const st = R() < 0.72 ? 'res' : 'strip';
      const t = tower({ x: l.x, z: l.z, rot, w: l.hw * 2, d: l.hd * 2, h: hh, style: st, col: pick || (st === 'res' ? R.pick(RES) : R.pick(STRIP)), plan: st === 'res' && R() < 0.55 ? 'cross' : R() < 0.3 ? 'cham' : 'box', podium: R() < 0.8 ? 1 + Math.floor(R() * 2) : 0 });
      if (v < 0.75 && R() < 0.5) signs({ w: l.hw * 2, d: l.hd * 2 }, t, 1 + Math.floor(R() * 2));
    }
  };
  for (const pts of rows) for (const sd of [-1, 1]) {
    let i = 2;
    while (i < pts.length - 2) {
      const p0 = pts[i], ch0 = W.cityH(p0.x, p0.z);
      const low = ch0.h < 30, office = ch0.cbd > 0.42;
      const w = low ? R.range(15, 27) : office ? R.range(28, 40) : R.range(21, 28), d = low ? R.range(12, 16) : office ? R.range(26, 36) : R.range(20, 26);
      const b = beside(pts, i, 4.4 + (low ? 4.1 : 5.4) + d / 2, sd), l = lot(b.x, b.z, w, d, b.rot);
      if (okTown(l) && free(l, low ? 2.5 : 9)) {
        lots.push(l);
        build(l, b.rot, W.cityH(l.x, l.z));
        i += Math.ceil((w + (low ? 3 : 10)) / 6);
      } else i += 2;
    }
  }
  // the middle of the blocks
  for (let t = 0; t < 5200; t++) {
    const x = R.range(T.x0 + 30, T.x1 - 30), z = R.range(T.zMain - 110, W.coastZ(x) - 24);
    const ch = W.cityH(x, z), low = ch.h < 30;
    if (z < W.ZS + 30 && W.slopeAt(x, z) > 0.35) continue;
    const w = low ? R.range(14, 22) : ch.cbd > 0.42 ? R.range(26, 36) : R.range(20, 27), d = low ? R.range(11, 15) : w * R.range(0.8, 1.05);
    const rot = Math.round(R() * 2) * Math.PI / 2 + R.range(-0.04, 0.04), l = lot(x, z, w, d, rot);
    if (!okTown(l, low ? 3 : 6) || !free(l, low ? 3 : 10) || W.corrD(x, z) < 60 && z < W.ZS + 110) continue;
    lots.push(l);
    build(l, rot, ch);
  }

  // ---------------- estates on the hillside: rows of identical towers beside the pass road ----------------
  {
    const P = W.road.pts;
    const okHill = l => {
      const r = Math.max(l.hw, l.hd);
      if (l.x < W.X0 + 60 || l.x > W.X1 - 60 || W.isWater(l.x, l.z) || W.inCanyon(l.x, l.z, r + 34) || W.ravDist(l.x, l.z) < r + 84 || W.corrD(l.x, l.z) < 150) return false;
      if (W.slopeAt(l.x, l.z) > 0.8) return false;
      for (const [cx, cz] of samples(l)) if (streetD(cx, cz) < 10 || W.inCanyon(cx, cz, 26)) return false;
      return true;
    };
    let estates = 0;
    for (let t = 0; t < 900 && estates < 34; t++) {
      const i = Math.floor(R() * (P.length - 12)) + 6, p = P[i];
      if (p.z < 1180 || p.z > T.zMain - 40 || p.bridge) continue;
      const sd = R() < 0.5 ? -1 : 1, w = R.range(21, 26), d = w * R.range(0.9, 1.05), n = 2 + Math.floor(R() * 4), gapW = w + R.range(9, 14);
      const col = R.pick(RES), st = R() < 0.8 ? 'res' : 'strip', h = R.range(70, 135) * (0.6 + 0.4 * smooth(1150, 1600, p.z)), pl = st === 'res' && R() < 0.7 ? 'cross' : 'box';
      const off = R.range(17, 44) + d / 2;
      let made = 0;
      for (let k = 0; k < n; k++) {
        const j = Math.min(P.length - 3, i + Math.round(k * gapW / 6));
        if (P[j].bridge) break;
        const b = beside(P, j, off, sd), l = lot(b.x, b.z, w, d, b.rot);
        if (!okHill(l) || !free(l, 8)) continue;
        lots.push(l);
        tower({ x: l.x, z: l.z, rot: b.rot, w, d, h: h * R.range(0.95, 1.05), style: st, col, plan: pl, podium: 0 });
        made++;
      }
      if (made) estates++;
    }
    // village houses and small blocks further up the road
    for (let t = 0; t < 500; t++) {
      const i = Math.floor(R() * (P.length - 12)) + 6, p = P[i];
      if (p.z < 470 || p.z > 1320 || p.bridge) continue;
      const sd = R() < 0.5 ? -1 : 1, w = R.range(10, 16), d = R.range(9, 12);
      const b = beside(P, i, 9 + d / 2 + R.range(0, 8), sd), l = lot(b.x, b.z, w, d, b.rot);
      if (samples(l).some(([cx, cz]) => streetD(cx, cz) < 8.5) || W.inCanyon(l.x, l.z, 16) || W.ravDist(l.x, l.z) < 40 || W.slopeAt(l.x, l.z) > 0.7 || W.isWater(l.x, l.z)) continue;
      if (!free(l, 4) || W.forestDens(l.x, l.z) > 0.75) continue;
      lots.push(l);
      tower({ x: l.x, z: l.z, rot: b.rot, w, d, h: Math.round(R.range(2, 5.4)) * FL, style: 'old', col: R.pick(OLD), plan: 'box', podium: 0, kind: 'Altbau' });
    }
    // a building site with its tower crane, as on every hillside here
    let site = null;
    for (let t = 0; t < 400 && !site; t++) {
      const i = Math.floor(R() * (P.length - 12)) + 6, p = P[i];
      if (p.z < 1000 || p.z > 1500 || p.bridge) continue;
      const b = beside(P, i, 26, R() < 0.5 ? -1 : 1), l = lot(b.x, b.z, 44, 40, b.rot);
      if (okHill(l) && free(l, 6) && W.ravDist(b.x, b.z) > 130) { site = b; lots.push(l); }
    }
    if (site && buildSite) { const SS = new Soup(); buildSite(W, site, SS, null); all.push({ x: site.x, z: site.z, r: 26 }); }
  }

  // ---------------- the culvert where the creek goes under the town ----------------
  {
    const z = W.riverZ1 - 4, x = W.ravineX(z), y = W.groundH(x, z + 16);
    boxS(SP, x, y - 2, z + 5, 13, 4.2, 1.6, 0, C('#b5b1a8'));
    boxS(SP, x, y - 4.2, z + 4.1, 3.6, 2.2, 0.9, 0, C('#1c2024'));
    boxS(SP, x, y + 2.7, z + 5, 13.4, 0.5, 2, 0, C('#8d8a84'));
    W.addBox(x, y - 1.5, z + 5, 13, 4.7, 1.8, 0, 'Durchlass');
  }

  // ---------------- the racecourse: turf and sand tracks, rails, the infield ----------------
  {
    const TW = 1024, TH = Math.round(TW * (PK.rz + 4) / (PK.rx + 4)), c = document.createElement('canvas'); c.width = TW; c.height = TH;
    const g = c.getContext('2d'), sx = TW / 2 / (PK.rx + 4), cx = TW / 2, cy = TH / 2;
    const ell = (rx, rz) => { g.beginPath(); g.ellipse(cx, cy, rx * sx, rz * sx, 0, 0, Math.PI * 2); };
    const ring = (o, i, fill) => { ell(PK.rx - o, PK.rz - o); g.ellipse(cx, cy, (PK.rx - i) * sx, (PK.rz - i) * sx, 0, 0, Math.PI * 2, true); g.fillStyle = fill; g.fill('evenodd'); };
    ring(0, 24, '#5fa243');
    for (let k = 0; k < 6; k++) ring(k * 4 + 0.5, k * 4 + 2.5, 'rgba(255,255,255,0.07)');     // mowing
    ring(26, 39, '#c9ad7c');
    for (const o of [0, 24, 26, 39]) { g.lineWidth = 0.9 * sx; g.strokeStyle = '#f4f4f0'; ell(PK.rx - o, PK.rz - o); g.stroke(); }
    // finish line and winning post
    g.fillStyle = '#f4f4f0'; g.fillRect(cx + 30 * sx, cy - (PK.rz) * sx, 0.8 * sx, 24 * sx);
    // paths and courts in the infield
    g.strokeStyle = '#d8d2c2'; g.lineWidth = 2.2 * sx; ell(PK.rx - 45, PK.rz - 45); g.stroke();
    for (const s of [-1, 1]) { g.fillStyle = '#3f8a8f'; g.fillRect(cx + s * 92 * sx - 15 * sx, cy - 28 * sx, 30 * sx, 56 * sx); g.strokeStyle = '#eef'; g.lineWidth = 0.5 * sx; g.strokeRect(cx + s * 92 * sx - 13 * sx, cy - 26 * sx, 26 * sx, 52 * sx); g.beginPath(); g.moveTo(cx + s * 92 * sx - 13 * sx, cy); g.lineTo(cx + s * 92 * sx + 13 * sx, cy); g.stroke(); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2 * (PK.rx + 4), 2 * (PK.rz + 4)).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ map: t, alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
    m.position.set(PK.x, W.PITCH_Y + 0.07, PK.z); m.receiveShadow = true;
    scene.add(m);
    // the rails as real fences would be in the way of every landing: they are only painted
  }

  // ---------------- the waterfront: piers, ferries, the big wheel ----------------
  const flat2 = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide });
  const mesh = (soup, mat, cast = true) => { const m = new THREE.Mesh(soup.geometry(), mat); m.castShadow = cast; m.receiveShadow = true; scene.add(m); return m; };
  const quayY = SEA + 4.5;
  const piers = [];
  for (const dx of [-150, 40, 250, 470, -900, 880]) {
    const x = PK.x + dx, cz = W.coastZ(x), len = R.range(46, 70);
    if (Math.abs(x - W.CAPE.x) < 260) continue;
    boxS(SP, x, SEA + 1.6, cz + len / 2 - 2, 7, 1.5, len / 2 + 2, 0, C('#b9b5ac'));
    for (let k = 0; k < 4; k++) for (const s of [-1, 1]) boxS(SP, x + s * 6, SEA - 2, cz + 6 + k * len / 4, 0.5, 3.5, 0.5, 0, C('#6b6258'));
    boxS(SP, x, SEA + 6, cz + len * 0.45, 5.2, 3, len * 0.36, 0, C('#f1eee6'));
    boxS(SP, x, SEA + 9.4, cz + len * 0.45, 6, 0.4, len * 0.38, 0, C('#2f7d5a'));
    boxS(SP, x, SEA + 12.6, cz + len * 0.2, 1.3, 3.2, 1.3, 0, C('#f1eee6')); boxS(SP, x, SEA + 16.2, cz + len * 0.2, 1.7, 0.5, 1.7, 0, C('#2f7d5a'));
    W.addBox(x, SEA + 5, cz + len / 2 - 2, 7, 5, len / 2 + 2, 0, 'Fähranleger');
    W.addOb(x, cz + len * 0.2, 2, SEA + 17, 'Uhrturm');
    piers.push({ x, z: cz + len + 4 });
  }
  // the wheel
  let wheel = null;
  {
    const x = PK.x - 240, cz = W.coastZ(x), z = cz - 26, y = W.groundH(x, z), RW = 30, HUB = y + RW + 5;
    const steel = C('#eef0f2'), K = new Soup();
    for (const s of [-1, 1]) { beam(SP, [x - 13, y - 1, z + s * 3.2], [x, HUB, z + s * 1.6], 0.9, steel); beam(SP, [x + 13, y - 1, z + s * 3.2], [x, HUB, z + s * 1.6], 0.9, steel); }
    const N = 28;
    for (let k = 0; k < N; k++) {
      const a0 = k / N * 6.2832, a1 = (k + 1) / N * 6.2832, p0 = [Math.cos(a0) * RW, Math.sin(a0) * RW], p1 = [Math.cos(a1) * RW, Math.sin(a1) * RW];
      for (const s of [-1, 1]) { beam(K, [p0[0], p0[1], s * 1.3], [p1[0], p1[1], s * 1.3], 0.35, steel); beam(K, [0, 0, s * 1.3], [p0[0], p0[1], s * 1.3], 0.12, steel); }
      beam(K, [p0[0], p0[1], -1.3], [p0[0], p0[1], 1.3], 0.2, steel);
    }
    wheel = new THREE.Mesh(K.geometry(), flat2); wheel.position.set(x, HUB, z); wheel.castShadow = true; scene.add(wheel);
    // gondolas hang level whatever the wheel does
    const gg = new THREE.BoxGeometry(2.6, 2.4, 2.2), gm = new THREE.MeshLambertMaterial({ color: '#f4f6f8' });
    const gond = new THREE.InstancedMesh(gg, gm, N); gond.castShadow = true; gond.frustumCulled = false; scene.add(gond);
    const m4 = new THREE.Matrix4();
    wheel.userData.turn = time => {
      const a = time * 0.05; wheel.rotation.z = a;
      for (let k = 0; k < N; k++) { const b = a + k / N * 6.2832; m4.makeTranslation(x + Math.cos(b) * RW, HUB + Math.sin(b) * RW - 1.9, z); gond.setMatrixAt(k, m4); }
      gond.instanceMatrix.needsUpdate = true;
    };
    wheel.userData.turn(0);
    W.addBox(x, HUB, z, RW + 2.5, RW + 2.5, 2.4, 0, 'Riesenrad');
    lots.push(lot(x, z, 70, 22, 0)); all.push({ x, z, r: 18 });
  }

  // ---------------- ships ----------------
  const ships = [];
  const hull = (K, len, bm, hgt, col, deckCol, bow = 0.22) => {
    // a hull with a pointed bow (+z) from a few sections
    const secs = [[-len / 2, 0.82], [-len * 0.38, 1], [len * (0.5 - bow), 1], [len / 2, 0.06]];
    for (let i = 0; i < secs.length - 1; i++) {
      const [z0, w0] = secs[i], [z1, w1] = secs[i + 1];
      for (const s of [-1, 1]) {
        const a = [s * bm / 2 * w0 * 0.8, -1.5, z0], b = [s * bm / 2 * w1 * 0.8, -1.5, z1], c2 = [s * bm / 2 * w1, hgt, z1], d2 = [s * bm / 2 * w0, hgt, z0];
        if (s > 0) K.quad(b, a, d2, c2, [[0, 0], [1, 0], [1, 1], [0, 1]], col); else K.quad(a, b, c2, d2, [[0, 0], [1, 0], [1, 1], [0, 1]], col);
      }
      K.quad([-bm / 2 * w0, hgt, z0], [bm / 2 * w0, hgt, z0], [bm / 2 * w1, hgt, z1], [-bm / 2 * w1, hgt, z1], [[0, 0], [1, 0], [1, 1], [0, 1]], deckCol);
    }
    K.quad([bm / 2 * 0.82, hgt, -len / 2], [-bm / 2 * 0.82, hgt, -len / 2], [-bm / 2 * 0.66, -1.5, -len / 2], [bm / 2 * 0.66, -1.5, -len / 2], [[0, 0], [1, 0], [1, 1], [0, 1]], col);
  };
  const ship = (kind, x, z, rot, o = {}) => {
    const K = new Soup();
    if (kind === 'junk') {
      const wood = C('#6b4a2e'), dark = C('#3f2c1c'), sailA = C('#b5352a'), sailB = C('#9c2c24');
      hull(K, 27, 7.4, 2.6, wood, C('#8a6a48'), 0.3);
      boxS(K, 0, 4.1, -10.2, 3.1, 1.5, 3.2, 0, wood); boxS(K, 0, 5.8, -10.6, 3.3, 0.25, 3.4, 0, dark);
      for (const [mz, mh, sw] of [[6.5, 15, 6], [-1.5, 20, 8.6], [-9.5, 12.5, 4.6]]) {
        beam(K, [0, 2.4, mz], [0, mh + 3, mz], 0.42, dark);
        // battened lug sail: panels between the battens, wider aft, the head raked
        const n = 6, y0 = 4.4, y1 = mh + 1.6;
        for (let k = 0; k < n; k++) {
          const ya = lerp(y0, y1, k / n), yb = lerp(y0, y1, (k + 1) / n), fa = k / n, fb = (k + 1) / n;
          const aft = f => mz - sw * (0.74 + 0.1 * Math.sin(f * 3)), fore = f => mz + sw * (0.3 - 0.2 * f * f), lean = f => 0.9 * Math.sin(f * 3.1);
          K.quad([lean(fa), ya, aft(fa)], [lean(fa) * 0.3, ya, fore(fa)], [lean(fb) * 0.3, yb + 0.9 * (k === n - 1 ? 1 : 0), fore(fb)], [lean(fb), yb + 0.15, aft(fb)], [[0, 0], [1, 0], [1, 1], [0, 1]], k % 2 ? sailA : sailB);
        }
      }
    } else if (kind === 'ferry') {
      hull(K, 34, 8.6, 2.2, C('#1f6b46'), C('#c9c4b6'), 0.2);
      boxS(K, 0, 3.6, -0.5, 3.9, 1.4, 13.5, 0, C('#f3f0e8')); boxS(K, 0, 3.6, -0.5, 3.95, 0.5, 13.3, 0, C('#2b3a46'));
      boxS(K, 0, 6.2, -0.5, 3.5, 1.2, 11.5, 0, C('#f3f0e8')); boxS(K, 0, 6.3, -0.5, 3.55, 0.45, 11.3, 0, C('#2b3a46'));
      boxS(K, 0, 7.6, -0.5, 3.9, 0.2, 12.4, 0, C('#1f6b46'));
      boxS(K, 0, 9.3, -2, 1.1, 1.6, 1.5, 0, C('#f3f0e8')); boxS(K, 0, 10.4, -2, 1.15, 0.4, 1.55, 0, C('#1c1c1c'));
      boxS(K, 0, 8.5, 9, 2, 0.8, 1.6, 0, C('#f3f0e8'));
    } else if (kind === 'box') {
      // container ship
      const L = o.len || 190, B = 27;
      hull(K, L, B, 9, C(o.col || '#22344a'), C('#7a3b32'), 0.16);
      boxS(K, 0, -0.9, 0, B / 2 * 0.99, 0.7, L * 0.49, 0, C('#9c2f26'));
      boxS(K, 0, 20, -L / 2 + 22, 11, 11, 6.5, 0, C('#f1eee6')); boxS(K, 0, 26, -L / 2 + 22, 11.2, 1.2, 6.6, 0, C('#2b3a46'));
      boxS(K, 0, 34, -L / 2 + 20, 2.2, 3.5, 2.6, 0, C(o.col || '#22344a'));
      const CC = ['#c0392b', '#2c6fbe', '#2f9e6a', '#e0a526', '#8a8f96', '#d9d6cf', '#7a3fa0', '#e2622b', '#1f7f8c'];
      for (let bz = -L / 2 + 36; bz < L / 2 - 26; bz += 13.6) for (let k = -4; k <= 4; k++) {
        const n = Math.floor(2 + R() * 4.5); if (R() < 0.08) continue;
        boxS(K, k * 2.75, 9 + n * 1.3, bz, 1.3, n * 1.3, 6.2, 0, C(R.pick(CC)));
      }
    } else {
      // sampans and work boats
      hull(K, 9, 2.8, 0.9, C(R.pick(['#3f6a8a', '#7a4a32', '#2f7d5a', '#8a8f96'])), C('#a99a80'), 0.3);
      boxS(K, 0, 1.9, -1, 1.1, 0.9, 2.1, 0, C(R.pick(['#f1eee6', '#c9a56a', '#3f8fb0'])));
    }
    const m = mesh(K, flat2); m.position.set(x, SEA + (kind === 'box' ? 0.5 : 0.25), z); m.rotation.y = rot;
    const sh = { m, kind, x, z, rot, ...o };
    ships.push(sh);
    return sh;
  };
  const cz0 = W.coastZ(PK.x);
  ship('junk', PK.x + 90, cz0 + 190, 1.9); ship('junk', PK.x - 420, cz0 + 320, -1.2); ship('junk', PK.x + 560, cz0 + 250, 1.4);
  ship('box', PK.x + 330, cz0 + 420, Math.PI / 2 + 0.1, { len: 210, col: '#7a2a26' });
  ship('box', W.CAPE.x, W.coastZ(W.CAPE.x) + 24, Math.PI / 2, { len: 250, col: '#1f3f5a' });
  for (let k = 0; k < 9; k++) ship('small', PK.x + R.range(-1100, 1100), cz0 + R.range(40, 330), R() * 6.28);
  // ferries shuttle between the piers and the far shore
  piers.forEach((p, k) => { if (k < 4) ship('ferry', p.x, p.z + 30, 0, { run: { x: p.x, z0: p.z + 18, z1: p.z + 760 + k * 90, ph: k * 0.27, v: 0.012 + 0.002 * k } }); });

  // ---------------- the container terminal on the reclaimed land ----------------
  {
    const cx = W.CAPE.x, zq = W.coastZ(cx), z0 = zq - W.CAPE.len + 26, y = quayY + 0.2;
    const CC = ['#c0392b', '#2c6fbe', '#2f9e6a', '#e0a526', '#8a8f96', '#d9d6cf', '#7a3fa0', '#e2622b', '#1f7f8c', '#c0392b', '#2c6fbe'].map(C);
    const list = [], m4 = new THREE.Matrix4();
    for (let bx = -190; bx <= 190; bx += 34) for (let bz = z0 + 14; bz < zq - 62; bz += 46) {
      if (R() < 0.12) continue;
      let hmax = 0;
      for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) {
        const n = Math.floor(R() * 5.6); hmax = Math.max(hmax, n);
        for (let k = 0; k < n; k++) list.push({ m: new THREE.Matrix4().makeTranslation(cx + bx + (i - 2.5) * 2.62, y + 1.3 + k * 2.6, bz + (j - 1) * 12.5), c: R.pick(CC) });
      }
      if (hmax) W.addBox(cx + bx, y + hmax * 1.3, bz, 8, hmax * 1.3, 19, 0, 'Container');
    }
    const cm = new THREE.InstancedMesh(new THREE.BoxGeometry(2.44, 2.5, 12.1), new THREE.MeshLambertMaterial(), list.length);
    list.forEach((it, i) => { cm.setMatrixAt(i, it.m); cm.setColorAt(i, it.c); });
    cm.castShadow = true; cm.receiveShadow = true; scene.add(cm);
    // ship-to-shore gantry cranes along the quay
    const red = C('#d6452b'), white = C('#eef0f2'), dark = C('#30343a');
    for (const dx of [-150, -60, 40, 130]) {
      const x = cx + dx, zl = zq - 30, zs = zq - 8, H = 44;
      for (const s of [-1, 1]) { beam(SP, [x + s * 11, y - 0.5, zl], [x + s * 11, y + H, zl], 1.6, red); beam(SP, [x + s * 11, y - 0.5, zs], [x + s * 11, y + H, zs], 1.6, red); beam(SP, [x + s * 11, y + 12, zl], [x + s * 11, y + 12, zs], 1.1, red); beam(SP, [x + s * 11, y + 14, zl], [x + s * 11, y + H - 2, zs], 0.6, red); }
      for (const zz of [zl, zs]) beam(SP, [x - 11, y + H, zz], [x + 11, y + H, zz], 1.4, red);
      beam(SP, [x, y + H + 1.5, zl - 26], [x, y + H + 1.5, zs + 62], 2.6, red);                         // boom out over the ship
      beam(SP, [x, y + H + 2, zs], [x, y + H + 22, zs - 4], 1.2, red);                                  // A-frame
      beam(SP, [x, y + H + 22, zs - 4], [x, y + H + 3, zs + 58], 0.35, white); beam(SP, [x, y + H + 22, zs - 4], [x, y + H + 3, zl - 24], 0.35, white);
      boxS(SP, x, y + H - 1.2, zs + 20, 2.2, 1.4, 2.6, 0, white); boxS(SP, x, y + H + 4.5, zl - 12, 3.2, 2.6, 5, 0, dark);
      W.addBox(x, y + H / 2, (zl + zs) / 2, 12.2, H / 2 + 1, 12.4, 0, 'Hafenkran');
      W.addBox(x, y + H + 1.5, (zl + zs) / 2 + 18, 1.8, 2, 45, 0, 'Hafenkran');
      W.addOb(x, zs - 4, 1.4, y + H + 23, 'Hafenkran');
    }
    // sheds
    boxS(SP, cx - 150, y + 5, z0 - 2, 44, 5, 9, 0, C('#cfd3d6')); boxS(SP, cx + 60, y + 4, z0 - 2, 60, 4, 9, 0, C('#b9c4c9'));
    W.addBox(cx - 150, y + 5, z0 - 2, 44, 5.4, 9, 0, 'Lagerhalle'); W.addBox(cx + 60, y + 4, z0 - 2, 60, 4.4, 9, 0, 'Lagerhalle');
  }

  // ---------------- the far shore: another town under its own hills ----------------
  {
    const zF = cz0 + 1300, yF = SEA + 3;
    const FS = new Soup();
    boxS(FS, 0, SEA - 1.5, zF + 1500, 9000, 4.4, 1500, 0, C('#8f9488'));
    const RF = rng(515);
    for (let k = 0; k < 420; k++) {
      const x = RF.range(-5200, 5200), z = zF + 30 + Math.pow(RF(), 1.7) * 1100;
      const dens = Math.exp(-((x / 2600) ** 2)), big = RF() < 0.05 * dens;
      const w = RF.range(28, 60), d = RF.range(26, 50), h = (big ? RF.range(190, 300) : RF.range(30, 140)) * (0.45 + 0.55 * dens) * (1 - 0.5 * smooth(zF + 300, zF + 1100, z));
      const st = RF() < 0.4 ? 'glass' : RF() < 0.6 ? 'res' : 'strip';
      tower({ x, z, rot: RF.range(-0.15, 0.15), w, d, h, style: st, col: st === 'glass' ? RF.pick(GLASS) : st === 'res' ? RF.pick(RES) : RF.pick(STRIP), plan: 'box', y0: yF, ghost: true, crown: big && RF() < 0.5 ? 'step' : '' });
      all.pop(); nTowers--;
    }
    // hills behind it
    const hill = (x, z, r, h, seed) => {
      const g = new THREE.ConeGeometry(r, h, 14, 5).toNonIndexed(), p = g.attributes.position, RH = rng(seed);
      const jit = new Map();
      for (let k = 0; k < p.count; k++) {
        const key = p.getX(k).toFixed(1) + ',' + p.getY(k).toFixed(1) + ',' + p.getZ(k).toFixed(1);
        if (!jit.has(key)) jit.set(key, [1 + (RH() - 0.5) * 0.3, 0.82 + RH() * 0.3]);
        const [a, b] = jit.get(key), yy = p.getY(k) + h / 2, f = 1 - yy / h;
        p.setXYZ(k, p.getX(k) * a * (0.55 + 0.6 * f * f) / 0.775 + x, yy * b + SEA - 4, p.getZ(k) * a * 0.75 + z);
      }
      for (let k = 0; k < p.count; k += 3) {
        const yc = (p.getY(k) + p.getY(k + 1) + p.getY(k + 2)) / 3 - SEA, cl = C(yc > h * 0.62 ? '#6f7868' : '#4f6f3a').multiplyScalar(0.85 + RH() * 0.25);
        FS.tri([p.getX(k), p.getY(k), p.getZ(k)], [p.getX(k + 1), p.getY(k + 1), p.getZ(k + 1)], [p.getX(k + 2), p.getY(k + 2), p.getZ(k + 2)], [0, 0], [1, 0], [0, 1], cl);
      }
    };
    [[-4300, 1700, 1500, 420], [-2300, 2100, 1700, 520], [-300, 2400, 1900, 470], [1900, 2000, 1600, 560], [3900, 1800, 1500, 400], [900, 3300, 2300, 620], [-3300, 3400, 2200, 560], [5600, 2600, 1800, 480], [-5900, 2500, 1700, 450]].forEach(([x, z, r, h], i) => hill(x, zF + z, r, h, 31 + i));
    const fm = new THREE.Mesh(FS.geometry(), new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    scene.add(fm);
  }

  // ---------------- meshes ----------------
  const mats = { res: towerMaterial(W, tex.res, false), strip: towerMaterial(W, tex.strip, false), old: towerMaterial(W, tex.old, false), glass: towerMaterial(W, tex.glass, true), shop: towerMaterial(W, tex.shop, false) };
  for (const k of Object.keys(S)) if (!S[k].empty) mesh(S[k], mats[k]);
  mesh(SP, W.mats.flat);
  if (!SN.empty) { const sm = new THREE.Mesh(SN.geometry(), new THREE.MeshBasicMaterial({ map: signTexture(), color: new THREE.Color(1.5, 1.5, 1.5) })); scene.add(sm); }
  for (const s of [...Object.values(S), SP, SN]) s.P = s.N = s.U = s.C = null;   // the build arrays are big, and the update closure below would keep them alive

  // ---------------- life: the wheel turns, the ferries cross ----------------
  W.cityUpdate = (dt, time) => {
    if (wheel) wheel.userData.turn(time);
    for (const s of ships) {
      if (!s.run) { if (s.kind !== 'box') s.m.position.y = SEA + 0.25 + Math.sin(time * 0.9 + s.x) * 0.12; continue; }
      const u = (time * s.run.v + s.run.ph) % 1, f = u < 0.5 ? u * 2 : 2 - u * 2, e = smooth(0, 1, f);
      s.m.position.z = lerp(s.run.z0, s.run.z1, e); s.m.rotation.y = u < 0.5 ? 0 : Math.PI;
    }
  };
  W.cityUpdate(0, 0);
  W.buildings = all;
  W.cityStats = { towers: nTowers, lots: lots.length, boxes: W.boxes.length };
}
