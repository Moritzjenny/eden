// Flies the parcours (rings) and the race (three rivals) of a map. Runs inside the game's page (see bake_course.js), so that
// the lines are flown with the game's own aerodynamics over the game's own ground, trees and houses.
//
// The lines themselves come from route_dp.js (found on the height grid). A planning pilot flies each of them: he steers at a
// point ahead on the line, holds its height as far as the suit can, and stays clear of the ground, the trees and the houses.
// Then he flares, pulls and steers the canopy into the landing circle. The rings go where the parcours pilot passed; each
// rival is a recorded flight from the exit to the touchdown. (He can also find his own way by a fan of headings: legs `to`, `home`.)
import { aeroStep, AERO, G, pitchFor as pitchOf } from '../aero.js';
import { clamp, lerp, smooth, wrapAngle } from '../util.js';

const DT = 1 / 30;

export function createPlanner(game) {
  const W = game.W, T = W.T, gh = W.groundH;
  const TBG = 2 * Math.sqrt(AERO.CD0 * AERO.k), GBG = -Math.atan(TBG);          // best glide of this map's suit
  const SL = TBG * 1.12;                                                         // the glide the way home is planned with
  const TX = W.TX, TZ = W.TZ, yLZ = gh(TX, TZ);
  const log = [];

  // the ground with what stands on it
  const floorAt = (x, z, pad = 6) => {
    let f = gh(x, z);
    W.forNearObs(x, z, o => { if (Math.hypot(o.x - x, o.z - z) < o.r + pad && o.top + 2 > f) f = o.top + 2; });
    for (const b of W.boxesNear(x, z)) {
      const dx = x - b.x, dz = z - b.z, lx = dx * b.c - dz * b.s, lz = dx * b.s + dz * b.c;
      if (Math.abs(lx) < b.hx + pad && Math.abs(lz) < b.hz + pad) f = Math.max(f, b.y + b.hy + 2);
    }
    if (W.lifts) f = Math.max(f, W.lifts.floorAt(x, z, pad));          // cable cars: over their ropes, masts and stations
    if (W.rail) f = Math.max(f, W.rail.floorAt(x, z, pad));            // the viaduct (but for the arch flown through), the overhead line
    return f;
  };
  // the fine elevation (and with it the trees) of a box; resolves when it is all there
  const preload = async (x0, z0, x1, z1) => {
    const S = T.S15;
    for (let n = 0; n < 4000; n++) {
      let all = true;
      for (let z = z0; z <= z1 + S; z += S) for (let x = x0; x <= x1 + S; x += S) if (!T.requestAround(Math.min(x, x1), Math.min(z, z1), 10)) all = false;
      if (all) { if (W.buildHouses) W.buildHouses((x0 + x1) / 2, (z0 + z1) / 2, Math.hypot(x1 - x0, z1 - z0) / 2 + S); return true; }      // (the houses on it too, at once)
      await new Promise(r => setTimeout(r, 50));
    }
    return false;
  };

  // the finger input that makes the suit fly the path angle gam (inverse of aero.js)
  const pitchFor = pitchOf;
  // how a good pilot holds a line: aims at the wanted height a second ahead, but never asks for a flatter path than the suit
  // can hold at its speed, dives no further once he is as fast as he wants to be, and stays clear of everything ahead
  function coursePitch(st, y, wantAhead, la, floors, o) {
    let gam = Math.atan2(wantAhead - y, la);
    gam = Math.max(gam, st.gam - 0.07);                                           // push over gently
    gam = Math.max(gam, GBG - Math.max(0, o.VD - st.V) * 0.045);                  // the faster, the less steep
    gam = Math.min(gam, GBG + (st.V - o.VT) * 0.03);                              // flatter than the best glide only with spare speed
    if (st.V < 42) gam = Math.min(gam, GBG - 0.07);
    for (const [a, f] of floors) gam = Math.max(gam, Math.atan2(f + o.clear - y, Math.max(a, 12)));
    return pitchFor(st.V, gam);
  }
  // lowest height at (x, z) from which a straight glide still reaches the target tg = { x, z, y } over everything in between
  function need(x, z, tg) {
    const dx = tg.x - x, dz = tg.z - z, D = Math.hypot(dx, dz), n = Math.ceil(D / 80);
    let nd = tg.y + D * SL;
    for (let i = 1; i < n; i++) { const f = i / n, a = gh(x + dx * f, z + dz * f) + 50 + D * f * SL; if (a > nd) nd = a; }
    return nd;
  }

  // The way home as a field: for every point of a grid the lowest height from which the landing field can still be reached
  // by gliding (at SL) along some way over the terrain, and the direction of that way. Unlike the straight line it knows the
  // valleys and notches. Dijkstra outwards from the field: need(p) = max(ground(p) + cl, min over neighbours (need(q) + dist * SL)).
  let RF = null;
  function reachField(x0, z0, x1, z1, tg, step = 40, cl = 32) {
    const nx = Math.ceil((x1 - x0) / step) + 1, nz = Math.ceil((z1 - z0) / step) + 1, n = nx * nz;
    const F = new Float32Array(n), N = new Float32Array(n).fill(Infinity), par = new Int32Array(n).fill(-1), done = new Uint8Array(n);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) F[j * nx + i] = gh(x0 + i * step, z0 + j * step) + cl;
    const NB = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1], [1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]].map(([a, b]) => [a, b, Math.hypot(a, b) * step * SL]);
    // a binary heap of [need, cell]
    const hk = [], hv = [];
    const push = (k, v) => { let i = hk.length; hk.push(k); hv.push(v); while (i > 0) { const p = (i - 1) >> 1; if (hk[p] <= k) break; hk[i] = hk[p]; hv[i] = hv[p]; i = p; } hk[i] = k; hv[i] = v; };
    const pop = () => { const k0 = hk[0], v0 = hv[0], k = hk.pop(), v = hv.pop(), m = hk.length; if (m) { let i = 0; for (;;) { let c = i * 2 + 1; if (c >= m) break; if (c + 1 < m && hk[c + 1] < hk[c]) c++; if (hk[c] >= k) break; hk[i] = hk[c]; hv[i] = hv[c]; i = c; } hk[i] = k; hv[i] = v; } return [k0, v0]; };
    const ti = clamp(Math.round((tg.x - x0) / step), 0, nx - 1), tj = clamp(Math.round((tg.z - z0) / step), 0, nz - 1);
    N[tj * nx + ti] = tg.y; push(tg.y, tj * nx + ti);
    while (hk.length) {
      const [k, c] = pop();
      if (done[c]) continue;
      done[c] = 1;
      const ci = c % nx, cj = (c - ci) / nx;
      for (const [a, b, w] of NB) {
        const i = ci + a, j = cj + b;
        if (i < 0 || j < 0 || i >= nx || j >= nz) continue;
        const q = j * nx + i;
        if (done[q]) continue;
        const v = Math.max(F[q], k + w);
        if (v < N[q]) { N[q] = v; par[q] = c; push(v, q); }
      }
    }
    const at = (x, z) => {
      const u = clamp((x - x0) / step, 0, nx - 1.001), v = clamp((z - z0) / step, 0, nz - 1.001), i = u | 0, j = v | 0, fu = u - i, fv = v - j, k = j * nx + i;
      return (N[k] * (1 - fu) + N[k + 1] * fu) * (1 - fv) + (N[k + nx] * (1 - fu) + N[k + nx + 1] * fu) * fv;
    };
    // the direction home: towards the cell a few steps down the way
    const dir = (x, z, hops = 6) => {
      let c = clamp(Math.round((z - z0) / step), 0, nz - 1) * nx + clamp(Math.round((x - x0) / step), 0, nx - 1);
      for (let k = 0; k < hops && par[c] >= 0; k++) c = par[c];
      const ci = c % nx, cj = (c - ci) / nx, dx = x0 + ci * step - x, dz = z0 + cj * step - z;
      return Math.hypot(dx, dz) < step ? Math.atan2(tg.x - x, tg.z - z) : Math.atan2(dx, dz);
    };
    return { at, dir, x0, z0, nx, nz, step, N, F, par };
  }

  // lines already planned: later pilots keep away from them (a coarse grid of where they went)
  const taken = new Map(), TK = 60;
  const tkey = (x, z) => Math.floor(x / TK) * 100003 + Math.floor(z / TK);
  const take = S => { for (const p of S) { const k = tkey(p.x, p.z); taken.set(k, (taken.get(k) || 0) + 1); } };
  const takenAt = (x, z) => { let n = 0; for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) if (taken.has(tkey(x + i * TK, z + j * TK))) n = Math.max(n, 1 - Math.hypot(i, j) / 3); return n; };

  // the path angle (as a slope) the suit holds at the speed V: steeper terrain than this runs away from under a pilot who keeps to V
  const slopeAt = V => { const q = AERO.a * V * V; let sn = 0.4; for (let k = 0; k < 8; k++) sn = (q * AERO.CD0 + AERO.k * G * G * (1 - sn * sn) / q) / G; return Math.tan(Math.asin(clamp(sn, 0, 0.95))); };
  const DEF = { sag: 0, agl: 24, VT: 51, VD: 68, dive: 0, clear: 10, wp: 1, pr: 260, ns: 24, ws: 4, wd0: 0.22, wd1: 1.3, resv: 350, wt: 0.5, side: 0, wr: 0, fan: 10, fstep: 0.06, cone: 1.75, roll: 0.9, hopen: 90, margin: 20 };

  // the fan: the heading to take from S = { x, y, z, h, V } towards tg, and the height to hold along it.
  // nf: the lowest height the way on allows at a point, hd: the direction of that way
  function decide(S, o, tg, last, nf, hd) {
    const D = Math.hypot(tg.x - S.x, tg.z - S.z);
    const n0 = nf(S.x, S.z), reserve = S.y - n0, bear = hd(S.x, S.z);
    const WD = o.wd0 + o.wd1 * clamp(1 - reserve / o.resv, 0, 1);
    const zoom = Math.max(0, (S.V * S.V - o.VT * o.VT) / (2 * G)) * 0.6;
    const NS = o.ns, DS = 40, far = D > 700 ? 1 : 0;
    let best = null;
    for (let k = -o.fan; k <= o.fan; k++) {
      const hh = S.h + k * o.fstep, off = wrapAngle(hh - bear);
      if (Math.abs(off) > o.cone && k !== 0) continue;
      const sx = Math.sin(hh), sz = Math.cos(hh);
      let yl = S.y, prox = 0, wsum = 0, short = 0, blocked = 0, rep = 0;
      for (let i = 1; i <= NS; i++) {
        const d = i * DS, px = S.x + sx * d, pz = S.z + sz * d;
        if (d > D + 60) break;
        const f = floorAt(px, pz), nd = nf(px, pz);
        const flat = S.y - d * TBG * 0.9 + zoom;                                   // as high as he can still be there
        if (f + o.clear > flat) blocked = Math.max(blocked, (f + o.clear - flat) * (d < 440 ? 1 : 0.25));
        let yy = Math.max(f + o.agl, nd, yl - DS * o.dive);                        // as low as he may and can be there
        if (yy > flat) { short = Math.max(short, yy - flat); yy = Math.max(flat, f + o.clear); }
        yl = yy;
        const w = 1 - d / (NS * DS * 1.4);
        prox += w * clamp(1 - (yl - f - o.agl) / o.pr, 0, 1); wsum += w;
        if (o.wr && far) rep += takenAt(px, pz);
      }
      const score = (blocked > 0 ? -1000 - blocked : 0) + o.wp * prox / Math.max(wsum, 1e-3) - o.ws * short / 100 - WD * Math.abs(off)
        - o.wt * Math.abs(wrapAngle(hh - last)) + o.side * Math.sin(off) * clamp(reserve / o.resv, 0, 1) - o.wr * rep / NS;
      if (o.dbg) o.dbg.push([k, +score.toFixed(2), +(prox / Math.max(wsum, 1e-3)).toFixed(2), Math.round(short), Math.round(blocked), +off.toFixed(2)]);
      if (!best || score > best.score) best = { score, h: hh, blocked, short };
    }
    best.reserve = reserve;
    return best;
  }

  // one frame of the suit, as the game flies it
  function suitStep(s, roll, pitch) {
    s.bank += (roll * 1.05 - s.bank) * Math.min(1, DT * 3.2);
    const turn = aeroStep(s.st, pitch, s.bank, DT);
    s.h = wrapAngle(s.h - turn * DT);
    const hv = s.st.V * Math.cos(s.st.gam);
    s.x += Math.sin(s.h) * hv * DT; s.z += Math.cos(s.h) * hv * DT; s.y += s.st.V * Math.sin(s.st.gam) * DT;
    s.t += DT; s.s += hv * DT;
    s.pin = lerp(s.pin, pitch, Math.min(1, DT * 6));
    s.roll = roll;
  }
  const rec = (s, out) => out.push({ t: s.t, x: s.x, y: s.y, z: s.z, h: s.h, g: s.st.gam, b: s.bank, pin: s.pin, V: s.st.V, s: s.s, cl: s.st.cl, ro: s.roll || 0, c: 0 });
  const newState = a => ({ x: a.x, y: a.y, z: a.z, h: a.h, bank: 0, t: 0, s: 0, pin: 0, st: { V: a.V ?? 9, gam: a.gam ?? 0.2, cl: 0.5, armed: false, stall: false } });
  // did he touch anything? (the game's own rules, with a little margin)
  function hitAt(s, m = 1.5) {
    if (s.y < gh(s.x, s.z) + m) return 'Boden';
    let hit = null;
    W.forNearObs(s.x, s.z, o => { if (Math.hypot(o.x - s.x, o.z - s.z) < o.r + 0.6 + m && s.y < o.top + m) hit = o.kind; });
    for (const b of W.boxesNear(s.x, s.z)) {
      const dx = s.x - b.x, dz = s.z - b.z, lx = dx * b.c - dz * b.s, lz = dx * b.s + dz * b.c;
      if (Math.abs(lx) < b.hx + 0.8 + m && Math.abs(lz) < b.hz + 0.8 + m && Math.abs(s.y - b.y) < b.hy + 0.8 + m) hit = b.kind;
    }
    if (W.lifts) hit = W.lifts.hitAt(s.x, s.y, s.z, m) || hit;
    if (W.rail) hit = W.rail.hitAt(s.x, s.y, s.z, m) || hit;
    return hit;
  }

  // the exit: hands off until the suit flies, then out of the dive into a glide. Where he is then, a line can begin
  function exit(start) {
    const s = newState(start);
    while (!s.st.armed && s.t < 20) suitStep(s, 0, 0);
    const t0 = s.t;
    while (s.st.gam < GBG - 0.05 && s.t < t0 + 8) suitStep(s, 0, pitchFor(s.st.V, GBG - 0.02));
    return { x: s.x, y: s.y, z: s.z, h: s.h, V: s.st.V, gam: s.st.gam, t: s.t };
  }

  // ---- the wingsuit part of a line. o: the pilot; legs: what he flies, one after the other:
  //   { to: [x, z], y, r }      by the fan towards a point he should pass at height y (within r metres)
  //   { line: [[x, y, z], …] }  along a given line (y: a height, or { agl } above the floor)
  //   { home: true }            by the fan towards the landing field, until the canopy can make it from where he is
  function flySuit(start, o, legs) {
    o = Object.assign({}, DEF, o);
    if (!o.dive) o.dive = slopeAt(o.VD) * 1.03;
    const s = newState(start), out = [];
    let li = 0, tDec = 0, plan = null, dDec = 0, lineS = 0, hit = null, note = '';
    const lzT = { x: o.aim ? o.aim[0] : TX, z: o.aim ? o.aim[1] : TZ, y: yLZ + o.hopen };
    for (let it = 0; it < 30 * 400 && li < legs.length; it++) {
      const leg = legs[li];
      let roll = 0, pitch = 0;
      if (!s.st.armed && !leg.line) { /* the exit: hands off until the suit flies */ }
      else if (leg.line) {
        // along the line: steer at a point ahead on it, hold its height
        const L = leg.line, la = leg.o && leg.o.la ? Math.max(28, s.st.V * leg.o.la) : Math.max(45, s.st.V * 0.9);
        if (!leg.cum) { leg.cum = [0]; for (let i = 1; i < L.length; i++) leg.cum.push(leg.cum[i - 1] + Math.hypot(L[i][0] - L[i - 1][0], L[i][2] - L[i - 1][2])); lineS = 0; }
        const at = d => { let i = 0; while (i < L.length - 2 && leg.cum[i + 1] < d) i++; const f = clamp((d - leg.cum[i]) / Math.max(1e-3, leg.cum[i + 1] - leg.cum[i]), 0, 1.6); const a = L[i], b = L[i + 1];
          const ya = typeof a[1] === 'number' ? a[1] : floorAt(a[0], a[2]) + a[1].agl, yb = typeof b[1] === 'number' ? b[1] : floorAt(b[0], b[2]) + b[1].agl;
          return [lerp(a[0], b[0], f), lerp(ya, yb, Math.min(f, 1)), lerp(a[2], b[2], f)]; };
        // how far along am I (never backwards)
        for (let k = 0; k < 40; k++) { const p = at(lineS + 3), q = at(lineS); if (Math.hypot(p[0] - s.x, p[2] - s.z) < Math.hypot(q[0] - s.x, q[2] - s.z)) lineS += 3; else break; }
        const end = leg.cum[L.length - 1];
        if (lineS >= end - 2) { li++; tDec = 0; continue; }
        const p = at(lineS + la), w = at(lineS + Math.max(25, s.st.V));
        roll = clamp(-wrapAngle(Math.atan2(p[0] - s.x, p[2] - s.z) - s.h) * 2.6, -1, 1);
        // what lies ahead for the next three seconds: straight on, and along the line
        // (lineOnly: a line threaded through a gap, the arch of a viaduct: only what lies on the line counts, not what is
        //  straight ahead while he is still turning into it)
        const oo = Object.assign({}, o, leg.o || {});
        const floors = [[0, floorAt(s.x, s.z)]];
        for (const tt of [0.15, 0.4, 0.8, 1.3, 1.9, 2.6]) {
          const a = tt * s.st.V, q = at(lineS + a);
          floors.push([a, oo.lineOnly ? floorAt(q[0], q[2]) : Math.max(floorAt(s.x + Math.sin(s.h) * a, s.z + Math.cos(s.h) * a), tt > 0.5 ? floorAt(q[0], q[2]) : -1e9)]);
        }
        // the height to hold: the line's, or (sag) as close to the ground as agl, down to sag metres below the line
        const want = oo.sag ? Math.max(floorAt(w[0], w[2]) + oo.agl, w[1] - oo.sag) : w[1];
        pitch = s.st.armed ? coursePitch(s.st, s.y, want, Math.max(25, s.st.V), floors, oo) : 0;
        if (o.trace) o.trace.push([+s.t.toFixed(2), Math.round(s.x), Math.round(s.y), Math.round(s.z), Math.round(want), +pitch.toFixed(2), +s.st.gam.toFixed(2), Math.round(s.st.V), s.st.armed ? 1 : 0, floors.map(f => Math.round(f[1])).join('/')]);
      } else {
        const tg = leg.home ? lzT : { x: leg.to[0], z: leg.to[1], y: leg.y };
        const D = Math.hypot(tg.x - s.x, tg.z - s.z);
        if (leg.home) {
          // close enough for the canopy (with what the flare still gives): the rest is flown by home()
          const hT = s.y - yLZ;
          if ((hT - 12) * 2.85 - (D - 40) < o.margin + 260 || D < 500) { li++; note = 'home'; continue; }
        } else if (D < (leg.r || 60) || (plan && Math.abs(wrapAngle(Math.atan2(tg.x - s.x, tg.z - s.z) - s.h)) > 1.6 && D < 300)) { li++; tDec = 0; continue; }
        // the way on: to the landing field the reach field, to a point on the way the straight line
        const nf = leg.home && RF ? RF.at : (x, z) => need(x, z, tg), hd = leg.home && RF ? RF.dir : (x, z) => Math.atan2(tg.x - x, tg.z - z);
        if (s.t >= tDec) { plan = decide({ x: s.x, y: s.y, z: s.z, h: s.h, V: s.st.V }, Object.assign({}, o, leg.o || {}), tg, plan ? plan.h : s.h, nf, hd); tDec = s.t + 0.25; dDec = s.s; }
        roll = clamp(-wrapAngle(plan.h - s.h) * 2.2, -o.roll, o.roll);
        const la = Math.max(25, s.st.V), ax = s.x + Math.sin(s.h) * la, az = s.z + Math.cos(s.h) * la;
        const nd = nf(ax, az);
        const floors = [[0, floorAt(s.x, s.z)]];
        for (const a of [10, 25, 45, 70, 110]) floors.push([a, floorAt(s.x + Math.sin(s.h) * a, s.z + Math.cos(s.h) * a)]);
        pitch = coursePitch(s.st, s.y, Math.max(floorAt(ax, az) + o.agl, nd), la, floors, Object.assign({}, o, leg.o || {}));
      }
      rec(s, out); out[out.length - 1].leg = li;
      suitStep(s, roll, pitch);
      if (s.t > 2 && (hit = hitAt(s))) break;
    }
    return { S: out, s, hit, note };
  }

  // ---- from the wingsuit to the ground: glide at the aim point, flare when the canopy can only just make it, pull,
  // steer the canopy (S-turns while too high), flare onto the point. The canopy here is a plain steady glide with the trim of
  // the game's wing (chute.js: 12.5 m/s ahead, 4.2 down); the rivals fly theirs gently, so none of its dynamics is needed.
  // A racer (o.vPull: the speed he is willing to open at) does not give his speed away in a long flare: he comes in low
  // and fast, and pulls where the canopy, with what his speed still carries him while it opens, just reaches the field.
  const reachLeft = (hT, d) => (hT - 12) * 2.85 - (d - 40);
  function home(S0, s0, aimX, aimZ, margin, sTurn0 = 1, o = {}) {
    o = Object.assign({}, DEF, o);
    const out = S0.slice(), s = { x: s0.x, y: s0.y, z: s0.z, h: s0.h, bank: s0.bank, t: s0.t, s: s0.s, pin: s0.pin, st: Object.assign({}, s0.st) };
    let flare = false, hit = null;
    const racer = o.vPull > 0, hold = o.aglHome || 30, steer = (dx, dz) => clamp(-wrapAngle(Math.atan2(dx, dz) - s.h) * 2.2, -0.9, 0.9);
    if (racer) {
      // what the canopy does with a height and a speed: it glides between 1.75:1 (front risers) and 3:1; he pulls where 2.3:1
      // (and what his speed still carries him while it opens) brings him onto the field
      const carry = (V, gam) => Math.max(0, V * Math.cos(gam) - 12.5) * 0.42 + 26;
      // where a flare down to the speed he opens at would leave him
      const flared = () => {
        const q = { x: s.x, y: s.y, z: s.z, h: s.h, bank: s.bank, t: 0, s: 0, pin: s.pin, st: Object.assign({}, s.st) };
        while (q.st.V > o.vPull && q.t < 5) suitStep(q, 0, 1);
        return q;
      };
      for (let it = 0; it < 30 * 60; it++) {
        const dx = aimX - s.x, dz = aimZ - s.z, d = Math.hypot(dx, dz), agl = s.y - gh(s.x, s.z);
        const q = flared(), d2 = Math.hypot(aimX - q.x, aimZ - q.z) * (Math.abs(wrapAngle(Math.atan2(dx, dz) - s.h)) < 1.2 && q.s > d ? -1 : 1);
        if (d2 <= (q.y - yLZ - 9) * 2.3 + carry(q.st.V, q.st.gam) - margin || agl < (o.aglPull || 24)) break;
        // on a straight slope down to where he will pull, at the height he holds over the ground
        // (flatter than his best glide only as long as he has speed to pay for it)
        let gam = Math.min(clamp(Math.atan2(yLZ + hold + 4 - s.y, Math.max(50, d - 90)), -0.6, 0.05), GBG + (s.st.V - 50) * 0.03);
        // (over ground lower than the field, a river before it, he holds his height over the field: it is where he is going)
        for (const a of [15, 40, 70, 110, 160]) gam = Math.max(gam, Math.atan2(Math.max(floorAt(s.x + Math.sin(s.h) * a, s.z + Math.cos(s.h) * a), yLZ) + hold - s.y, a));
        rec(s, out);
        suitStep(s, steer(dx, dz), pitchFor(s.st.V, gam));
        if (hit = hitAt(s)) return { S: out, hit, landed: false };
      }
      for (let it = 0; it < 30 * 5 && s.st.V > o.vPull; it++) {
        rec(s, out);
        suitStep(s, steer(aimX - s.x, aimZ - s.z), 1);
        if (hit = hitAt(s)) return { S: out, hit, landed: false };
      }
    } else for (let it = 0; it < 30 * 60; it++) {
      const dx = aimX - s.x, dz = aimZ - s.z, d = Math.hypot(dx, dz), agl = s.y - gh(s.x, s.z);
      if (reachLeft(s.y - yLZ, d) < margin || agl < (o.aglFlare || 40)) flare = true;
      let gam = clamp(GBG + (s.st.V - 51) * 0.03, -0.6, -0.12);
      for (const a of [15, 40, 70, 110]) gam = Math.max(gam, Math.atan2(floorAt(s.x + Math.sin(s.h) * a, s.z + Math.cos(s.h) * a) + 30 - s.y, a));
      rec(s, out);
      suitStep(s, steer(dx, dz), flare ? 1 : pitchFor(s.st.V, gam));
      if (hit = hitAt(s)) return { S: out, hit, landed: false };
      if ((flare && s.st.V < 40.5 && s.st.gam > -0.4) || s.y - gh(s.x, s.z) < (o.aglPull || 24)) break;
    }
    const openAgl = s.y - gh(s.x, s.z), tOpen = s.t, openV = s.st.V;
    // canopy
    const gam0 = s.st.gam, V0 = s.st.V;
    let vx = Math.sin(s.h) * Math.cos(gam0) * V0, vy = Math.sin(gam0) * V0, vz = Math.cos(s.h) * Math.cos(gam0) * V0;
    let ct = 0, br = 0, fr = 0, cb = 0, rollIn = 0, sTurn = sTurn0, sTurnT = 0, landed = false, bank = 0;
    const SW = { x: -(Math.PI / 2 + gam0) * 0.95, vx: 0, z: 0, vz: 0, bx: -(gam0 + 0.1), bvx: 0, bz: 0, bvz: 0 };
    for (let it = 0; it < 30 * 200; it++) {
      ct += DT;
      const dx = aimX - s.x, dz = aimZ - s.z, d = Math.hypot(dx, dz);
      const agl = s.y - gh(s.x, s.z), excess = (s.y - yLZ) - 3 - d / 2.85, ready = ct > 2.4;
      let off = 0;
      // too high: S-turns. A racer pulls the front risers first (the wing dives: 15 m/s ahead, 8.6 down) and turns only for what they cannot take
      const high = racer ? excess - 9 - d * 0.2 : excess;
      if (high > 3 && d > 45) { sTurnT += DT; if (sTurnT > 3.2) { sTurnT = 0; sTurn = -sTurn; } off = sTurn * Math.min(1.3, high / 10); }
      const roll = !ready ? 0 : clamp(-wrapAngle(Math.atan2(dx, dz) + off - s.h) * 1.6, -0.72, 0.72) * (agl < 8 ? 0.3 : 1);
      const brIn = agl < 4.5 ? 1 : !racer && d < 45 && excess > 0 ? clamp(excess / 8, 0, 0.6) : 0;
      br = lerp(br, brIn, DT * 5);
      fr = lerp(fr, racer && ready && agl > 9 ? clamp(excess / 5, 0, 1) : 0, DT * 5);
      rollIn = lerp(rollIn, roll, Math.min(1, DT * 6));
      const tgt = roll * 0.8 * (1 - 0.45 * br);
      cb += (tgt - cb) * (1 - Math.exp(-DT * 2.2));
      const fwd0 = 12.5 - 8 * br + 2.5 * fr, sink0 = 4.2 - 2.4 * br + 4.4 * fr, cosb = Math.cos(cb), g0 = Math.atan2(sink0, fwd0), gam = Math.atan(Math.tan(g0) / cosb), n = Math.cos(gam) / cosb;
      const V = Math.hypot(fwd0, sink0) * Math.sqrt(n / Math.cos(g0)), fwd = V * Math.cos(gam), sink = V * Math.sin(gam);
      const omega = clamp(n * G * Math.sin(cb) / Math.max(4, fwd) + roll * 0.14, -2.3, 2.3);
      s.h = wrapAngle(s.h - omega * DT);
      bank = lerp(bank, roll * 0.35, DT * 3);
      const w = lerp(1.5, 2.6, smooth(1.2, 2.4, ct)), tx = Math.abs(rollIn) * 0.2 - br * 0.3 + (gam - g0) * 0.55, tz = cb * 0.65;
      SW.vx += ((tx - SW.x) * w * w - SW.vx * 0.9 * w) * DT; SW.x += SW.vx * DT;
      SW.vz += ((tz - SW.z) * w * w - SW.vz * 0.8 * w) * DT; SW.z += SW.vz * DT;
      SW.bvx += ((-Math.PI / 2 + 0.12 + clamp(SW.x, -0.7, 0.5) * 0.6 - SW.bx) * 20 - SW.bvx * 4.2) * DT; SW.bx += SW.bvx * DT;
      SW.bvz += ((SW.z * 0.9 - SW.bz) * 26 - SW.bvz * 4) * DT; SW.bz += SW.bvz * DT;
      const rate = ct < 2 ? 1.2 + smooth(0, 1.6, ct) * 2 : 1.6, kh = 1 - Math.exp(-DT * (rate + Math.abs(omega) * 3)), kv = 1 - Math.exp(-DT * rate);
      vx += (Math.sin(s.h) * fwd - vx) * kh; vz += (Math.cos(s.h) * fwd - vz) * kh; vy += (-sink - vy) * kv;
      s.x += vx * DT; s.y += vy * DT; s.z += vz * DT; s.t += DT; s.s += Math.hypot(vx, vz) * DT;
      const gnd = gh(s.x, s.z);
      if (s.y <= gnd + 0.4) { s.y = gnd; landed = true; }
      out.push({ t: s.t, x: s.x, y: s.y, z: s.z, h: s.h, g: Math.atan2(vy, Math.hypot(vx, vz)), b: bank, pin: 0, V: Math.hypot(vx, vy, vz), s: s.s, c: ct, br, fr, ro: rollIn, sx: SW.x, sz: SW.z, bx: SW.bx, bz: SW.bz });
      if (landed) break;
      if (ct > 3 && (hit = hitAt(s, 0.5)) && hit !== 'Boden') return { S: out, hit, landed: false };
    }
    // (the game's own rule: who touches down before his canopy is open has pulled too late)
    return { S: out, landed: landed && ct > 2.9, late: landed && ct <= 2.9, x: s.x, z: s.z, tdT: s.t, tOpen, openAgl, openV, miss: Math.hypot(s.x - TX, s.z - TZ), water: W.isWater(s.x, s.z), hit: null };
  }
  // a whole flight that ends on the point (px, pz): a few shots, correcting the aim
  function land(fl, px, pz, margin, o) {
    let best = null;
    const tol = o && o.tol || 3;
    for (const fd of [margin, margin + 10, margin + 22, margin + 35, margin + 55, margin + 80, margin + 120]) {
      for (const sg of [1, -1]) {
        let ax = px, az = pz;
        for (let k = 0; k < 10; k++) {
          const r = home(fl.S, fl.s, ax, az, fd, sg, o);
          const offp = r.landed ? Math.hypot(r.x - px, r.z - pz) : 1e4;
          r.score = offp + (r.hit || r.water ? 1e5 : 0); r.fd = fd; r.off = offp;
          if (!best || r.score < best.score) best = r;
          if (!r.landed || r.hit || offp < tol * 0.5) break;
          const f = k < 4 ? 1 : 0.6;                         // a canopy that S-turns does not answer evenly: smaller steps later
          ax += (px - r.x) * f; az += (pz - r.z) * f;
        }
        if (best.score < tol) return best;
      }
    }
    return best;
  }

  // ---- rings along a flown line: one every `gap` seconds, facing along the flight, clear of the ground
  function ringsAlong(S, o = {}) {
    const gap = o.gap || 4.5, first = o.first || 7, rings = [];
    const tEnd = S[S.length - 1].t;
    const put = (t, r, label) => {
      const i = Math.min(S.length - 1, Math.round(t * 30)), a = S[i];
      let y = a.y, rr = r;
      // the rim stays 2.5 m off the ground and the trees across the whole ring
      const ax = Math.cos(a.h), az = -Math.sin(a.h);
      let low = -1e9;
      for (let k = -4; k <= 4; k++) { const u = k / 4 * rr, f = floorAt(a.x + ax * u, a.z + az * u, 3); low = Math.max(low, f + Math.sqrt(Math.max(0, rr * rr - u * u)) + 2.5); }
      if (low > y) { const lift = low - y; if (lift > 4 && rr > 8) { rr = Math.max(8, rr - (lift - 4)); low = -1e9; for (let k = -4; k <= 4; k++) { const u = k / 4 * rr, f = floorAt(a.x + ax * u, a.z + az * u, 3); low = Math.max(low, f + Math.sqrt(Math.max(0, rr * rr - u * u)) + 2.5); } } y = Math.max(y, low); }
      rings.push({ x: +a.x.toFixed(1), y: +y.toFixed(1), z: +a.z.toFixed(1), r: +rr.toFixed(1), yaw: +a.h.toFixed(3), t: +a.t.toFixed(1), agl: Math.round(y - gh(a.x, a.z)), V: Math.round(a.V * 3.6), lift: +(y - a.y).toFixed(1), label: label || '' });
    };
    const marks = (o.marks || []).slice().sort((a, b) => a.t - b.t);
    let t = first;
    while (t < tEnd - 1.5) {
      const m = marks.find(m => !m.used && m.t < t + gap * 0.55);         // (a mark between two rings takes the place of the next)
      if (m) { put(m.t, m.r || 10, m.label); t = m.t + gap; m.used = true; } else { put(t, o.r || 11.5); t += gap; }
    }
    put(tEnd, o.rEnd || 16, 'Ziel');
    return rings;
  }

  return { W, T, gh, floorAt, preload, need, slopeAt, decide, exit, flySuit, home, land, ringsAlong, take, taken, hitAt, log, TBG, GBG, yLZ, TX, TZ, DEF,
    field(x0, z0, x1, z1, hopen = 90) { RF = reachField(x0, z0, x1, z1, { x: TX, z: TZ, y: yLZ + hopen }); return RF; } };
}

// compact form of a recorded flight: ten samples a second, whole numbers, each the difference to the one before
export function pack(S) {
  const F = { x: 10, y: 10, z: 10, h: 1000, g: 1000, b: 1000, pin: 100, V: 10, c: 100, br: 100, ro: 100, sx: 1000, sz: 1000, bx: 1000, bz: 1000 };
  const o = { n: 0, dt: 0.1 }, keys = Object.keys(F), prev = {}, hs = [];
  for (const k of keys) o[k] = [];
  let hc = 0;
  for (let i = 0; i < S.length; i += 3) {
    const a = S[i];
    // the heading without its jumps at +-180 degrees
    if (o.n) hc += Math.atan2(Math.sin(a.h - hs[hs.length - 1]), Math.cos(a.h - hs[hs.length - 1])); else hc = a.h;
    hs.push(a.h);
    for (const k of keys) { const v = Math.round((k === 'h' ? hc : a[k] || 0) * F[k]); o[k].push(v - (prev[k] || 0)); prev[k] = v; }
    o.n++;
  }
  // the canopy part starts at sample ...
  o.open = S.findIndex(a => a.c > 0) / 3;
  o.F = F;
  return o;
}
