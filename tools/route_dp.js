// Finds flight lines over a height grid (used by bake_course.js; alone: node tools/route_dp.js <grid.json> <grid.f32> <config.json> <out.json>)
//
// A wingsuit can only hold a narrow band of path angles: no flatter than its best glide, no steeper than the dive that
// keeps it at the speed the pilot wants. So a line that stays close to the terrain is a line along which the terrain drops
// at just that rate: down a flank at a slant, along a gully, round a shoulder. This searches for the best such line
// from a start (point, height, heading) to an end (point, height window, heading): a longest-path search over
// (grid cell, heading, height above the ground), expanded in the order of falling height. The reward is nearness to the
// ground (and, for a racer, little time); lines found before can be made repulsive, so that the next one goes elsewhere.
const fs = require('fs');

// I: { x0, z0, nx, nz, step } of the height grid H (Float32Array, rows along z); CFG: { grid, box, lines: [...] }
function findLines(I, H, CFG, say = console.log) {
const hAt = (x, z) => {
  const u = Math.min(I.nx - 1.001, Math.max(0, (x - I.x0) / I.step)), v = Math.min(I.nz - 1.001, Math.max(0, (z - I.z0) / I.step)), i = u | 0, j = v | 0, fu = u - i, fv = v - j, k = j * I.nx + i;
  return (H[k] * (1 - fu) + H[k + 1] * fu) * (1 - fv) + (H[k + I.nx] * (1 - fu) + H[k + I.nx + 1] * fu) * fv;
};

const g = CFG.grid || 60, [X0, Z0, X1, Z1] = CFG.box;
const nx = Math.floor((X1 - X0) / g) + 1, nz = Math.floor((Z1 - Z0) / g) + 1, NC = nx * nz;
// the floor of a cell: the highest ground in it
const FL = new Float32Array(NC);
for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
  let m = -1e9; const x = X0 + i * g, z = Z0 + j * g;
  for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) m = Math.max(m, hAt(x + a * g * 0.45, z + b * g * 0.45));
  FL[j * nx + i] = m;
}
const MV = [[0, 1], [1, 2], [1, 1], [2, 1], [1, 0], [2, -1], [1, -1], [1, -2], [0, -1], [-1, -2], [-1, -1], [-2, -1], [-1, 0], [-2, 1], [-1, 1], [-1, 2]];   // 16 headings, clockwise from +z
const MH = MV.map(([a, b]) => Math.atan2(a, b)), ML = MV.map(([a, b]) => Math.hypot(a, b) * g);
const headOf = h => { let best = 0, bd = 9; for (let k = 0; k < 16; k++) { const d = Math.abs(Math.atan2(Math.sin(h - MH[k]), Math.cos(h - MH[k]))); if (d < bd) { bd = d; best = k; } } return best; };
// height above the floor in bins: 6 m wide near the ground, growing above 120 m
const NB = 52, hbin = c => c < 120 ? Math.floor(c / 6) : Math.min(NB - 1, 20 + Math.floor(Math.log(c / 120) / Math.log(1.12)));
const NS = NC * 16 * NB;
const taken = new Float32Array(NC);                       // where earlier lines went (0..1)
const stamp = (pts, w = 1) => { for (const p of pts) { const ci = Math.round((p[0] - X0) / g), cj = Math.round((p[2] - Z0) / g); for (let b = -3; b <= 3; b++) for (let a = -3; a <= 3; a++) { const i = ci + a, j = cj + b; if (i < 0 || j < 0 || i >= nx || j >= nz) continue; const v = w * Math.max(0, 1 - Math.hypot(a, b) / 3.6); if (v > taken[j * nx + i]) taken[j * nx + i] = v; } } };

function search(L) {
  const R = new Float32Array(NS).fill(-Infinity), Y = new Float32Array(NS), PAR = new Int32Array(NS).fill(-1), closed = new Uint8Array(NS);
  const cmin = L.cmin ?? 22, agl = L.agl ?? 28, fade = L.fade ?? 90, wp = L.wp ?? 1, wl = L.wl ?? 0, wt = L.wt ?? 0, wr = L.wr ?? 0, wturn = L.wturn ?? 8;
  const slopes = L.slopes, speeds = L.speeds || slopes.map(() => 60);
  // heap on the height (highest first); a state is pushed again only when it is found higher than its key
  const KEY = new Float32Array(NS).fill(-Infinity);
  let cap = 1 << 22, hk = new Float32Array(cap), hv = new Int32Array(cap), hn = 0;
  const push = (k, v) => {
    if (hn === cap) { cap *= 2; const a = new Float32Array(cap), b = new Int32Array(cap); a.set(hk); b.set(hv); hk = a; hv = b; }
    let i = hn++; while (i > 0) { const p = (i - 1) >> 1; if (hk[p] >= k) break; hk[i] = hk[p]; hv[i] = hv[p]; i = p; } hk[i] = k; hv[i] = v;
  };
  const pop = () => { const v0 = hv[0], k = hk[--hn], v = hv[hn]; if (hn) { let i = 0; for (;;) { let c = i * 2 + 1; if (c >= hn) break; if (c + 1 < hn && hk[c + 1] > hk[c]) c++; if (hk[c] <= k) break; hk[i] = hk[c]; hv[i] = hv[c]; i = c; } hk[i] = k; hv[i] = v; } return v0; };
  const si = Math.round((L.start[0] - X0) / g), sj = Math.round((L.start[2] - Z0) / g), sh = headOf(L.start[3]);
  const sc = sj * nx + si, c0 = L.start[1] - FL[sc];
  if (c0 < cmin) throw new Error(`start ${c0.toFixed(0)} m above the floor`);
  const s0 = (sc * 16 + sh) * NB + hbin(c0);
  R[s0] = 0; Y[s0] = L.start[1]; KEY[s0] = L.start[1]; push(L.start[1], s0);
  const E = L.end, eh = E.h === undefined ? -1 : headOf(E.h), er = (E.r || 250) / g, ei = (E.x - X0) / g, ej = (E.z - Z0) / g;
  let best = -1, bestR = -Infinity, pops = 0;
  while (hn) {
    const s = pop();
    if (closed[s]) continue;
    closed[s] = 1; pops++;
    const y = Y[s];
    const hb = s % NB, ch = (s - hb) / NB, k = ch & 15, c = ch >> 4, ci = c % nx, cj = (c - ci) / nx, r = R[s];
    // at the end? Either a window (within r of a point, between two heights), or the cone above the landing field:
    // rl is how far beyond the field the canopy (2.85:1, opened ~12 m lower) would still carry from here
    const de = Math.hypot(ci - ei, cj - ej) * g;
    if (E.cone) {
      // (a racer's cone, E.k: he comes in low, h0 above the field where he pulls, and no higher further out than his suit needs to get there)
      let ok;
      if (E.k) { const lo = E.h0 + Math.max(0, de - 90) * E.k; if (y - E.ylz < lo) continue; ok = y - E.ylz <= lo + (E.band || 40); }
      else {
        // (below the cone a line is lost only if even the suit's best glide no longer carries it there: on a long way down
        //  the suit, flatter than the canopy, may come into the cone later)
        const rl = (y - E.ylz - 12) * 2.85 - (de - 40);
        if (rl < E.rl0 && (y - E.ylz - 12) / slopes[0] - (de - 40) < E.rl0) continue;
        ok = rl >= E.rl0 && rl <= E.rl1;
      }
      if (ok && de >= E.dmin && de <= E.dmax) {
        const kb = headOf(Math.atan2(E.x - (X0 + ci * g), E.z - (Z0 + cj * g))), dk = Math.abs(((k - kb + 24) & 15) - 8);
        if (dk <= (E.tol ?? 2)) { if (r > bestR) { bestR = r; best = s; } continue; }
      }
    } else if (y >= E.y0 && y <= E.y1 && de <= er * g && (eh < 0 || Math.abs(((k - eh + 24) & 15) - 8) <= (E.tol ?? 1))) {
      const rr = r - (E.wd || 0) * de;
      if (rr > bestR) { bestR = rr; best = s; }
      continue;
    }
    if (!E.cone && y < E.y0) continue;
    for (let turn = -1; turn <= 1; turn++) {
      const k2 = (k + turn) & 15, di = MV[k2][0], dj = MV[k2][1], i2 = ci + di, j2 = cj + dj;
      if (i2 < 0 || j2 < 0 || i2 >= nx || j2 >= nz) continue;
      const c2 = j2 * nx + i2, d = ML[k2], f2 = FL[c2];
      // the cells a long step passes over
      const fm = Math.abs(di) + Math.abs(dj) > 2 ? Math.max(FL[(cj + (dj >> 1)) * nx + ci + (di >> 1)], FL[(cj + dj - (dj >> 1)) * nx + ci + di - (di >> 1)]) : -1e9;
      const tk = wr ? taken[c2] : 0;
      for (let m = 0; m < slopes.length; m++) {
        const y2 = y - d * slopes[m], cl = y2 - f2;
        if (cl < cmin || y - d * slopes[m] * 0.5 - fm < cmin) continue;
        const prox = cl <= agl ? 1 : Math.max(0, 1 - (cl - agl) / fade);
        const r2 = r + d * (wp * prox - wl - wr * tk) - wt * d / speeds[m] - wturn * Math.abs(turn);
        const s2 = (c2 * 16 + k2) * NB + hbin(cl);
        if (r2 > R[s2] && !closed[s2]) { R[s2] = r2; Y[s2] = y2; PAR[s2] = s; if (y2 > KEY[s2]) { KEY[s2] = y2; push(y2, s2); } }
      }
    }
  }
  if (best < 0) return { pts: null, pops };
  const pts = [];
  for (let s = best; s >= 0; s = PAR[s]) { const ch = (s - s % NB) / NB, c = ch >> 4, ci = c % nx, cj = (c - ci) / nx; pts.push([X0 + ci * g, Y[s], Z0 + cj * g, MH[ch & 15], Y[s] - FL[c]]); }
  pts.reverse();
  return { pts, reward: bestR, pops };
}

// the corners of the grid rounded off: points every 20 m, each the mean of those around it
function smoothLine(pts, win = 150) {
  const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][2] - pts[i - 1][2]));
  const Lg = cum[cum.length - 1], at = d => { d = Math.min(Lg, Math.max(0, d)); let i = 0; while (i < pts.length - 2 && cum[i + 1] < d) i++; const f = (d - cum[i]) / Math.max(1e-6, cum[i + 1] - cum[i]); return [0, 1, 2].map(k => pts[i][k] + (pts[i + 1][k] - pts[i][k]) * f); };
  const out = [];
  for (let d = 0; d <= Lg; d += 20) {
    const w = Math.min(win, d * 2 + 1, (Lg - d) * 2 + 1), p = [0, 0, 0]; let n = 0;
    for (let e = -w / 2; e <= w / 2; e += 10) { const q = at(d + e); p[0] += q[0]; p[1] += q[1]; p[2] += q[2]; n++; }
    out.push([+(p[0] / n).toFixed(1), +(p[1] / n).toFixed(1), +(p[2] / n).toFixed(1)]);
  }
  return out;
}

const out = [];
for (const L of CFG.lines) {
  const t0 = Date.now();
  // a line may be flown in legs: each ends where the next begins
  const legs = L.legs || [L], all = [], fixed = [];
  let ok = true;
  for (const leg of legs) {
    const q = Object.assign({}, L, leg);
    if (leg.fixed) { const f = smoothLine(leg.fixed, leg.win || 50); fixed.push([all.length, all.length + f.length - 1]); all.push(...f); continue; }
    const r = search(q);
    if (!r.pts) { say(L.name, 'NO LINE', 'pops', r.pops); ok = false; break; }
    const sm = smoothLine(r.pts, q.win || 150);
    let near = 0, len = 0; for (let i = 1; i < r.pts.length; i++) { const d = Math.hypot(r.pts[i][0] - r.pts[i - 1][0], r.pts[i][2] - r.pts[i - 1][2]); len += d; if (r.pts[i][4] < 60) near += d; }
    say(L.name, leg.name || '', 'reward', r.reward.toFixed(0), 'len', Math.round(len), 'near', Math.round(near / len * 100) + '%', 'drop', Math.round(r.pts[0][1] - r.pts[r.pts.length - 1][1]), 'slope', ((r.pts[0][1] - r.pts[r.pts.length - 1][1]) / len).toFixed(2), 'end', r.pts[r.pts.length - 1].slice(0, 3).map(Math.round).join(','), 'pops', r.pops, Date.now() - t0, 'ms');
    if (CFG.prof) { let d = 0, t = ''; for (let i = 1; i < r.pts.length; i++) { d += Math.hypot(r.pts[i][0] - r.pts[i - 1][0], r.pts[i][2] - r.pts[i - 1][2]); if (i % CFG.prof === 0) t += `${Math.round(d)}:${Math.round(r.pts[i][1])}/${Math.round(r.pts[i][4])} `; } say('  ' + t); }
    all.push(...(all.length ? sm.slice(1) : sm));
  }
  if (!ok) continue;
  if (L.stamp !== 0) stamp(all.slice(Math.round((L.free0 ?? 300) / 20), all.length - Math.round((L.free1 ?? 500) / 20)), L.stamp ?? 1);
  out.push({ name: L.name, line: all, fixed, pts: all.map(p => [p[0], p[2]]), w: 3 });
}
return out;
}

module.exports = { findLines };
if (require.main === module) {
  const [, , dumpJson, dumpBin, cfgFile, outFile] = process.argv;
  const buf = fs.readFileSync(dumpBin);
  fs.writeFileSync(outFile, JSON.stringify(findLines(JSON.parse(fs.readFileSync(dumpJson)), new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4), JSON.parse(fs.readFileSync(cfgFile)))));
}
