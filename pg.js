// ============================================================
//  Paragliders: who flies where, how a wing flies and how its pilot flies it.
//
//  The wing: a mid EN-B wing of some 23 m² with a pilot of 90 kg (a tandem: 40 m², two people). Trim 37 km/h with 1.15 m/s
//  sink, best 1.05 m/s a little slower on some brake, full speed bar 50 km/h with 2 m/s; near the stall (23 km/h) the sink
//  goes up fast. A banked wing turns at g·tan(bank)/v and sinks more (1/cos^1.5). Big ears (the outer A-lines pulled in):
//  some 3 m/s down, 4 with the speed bar, still flying straight. Spiral dive: bank of 60°+, 10–15 m/s down.
//  The pilot hangs 7.5 m under the wing like a pendulum: the wing surges ahead when it speeds up (thermal exit, brakes let
//  up) and stays back when it slows down or flies into lift; in a turn the wing banks first and the pilot swings out after.
//  In rough air a wing can fold in on one side for a moment: it turns to that side, the pilot leans and brakes against it,
//  the cloth pops open again.
//
//  The pilots: they lay out their wings on the launch, inflate them over their heads and run off down the slope; they find
//  the thermals and circle up in them, all in the same direction (the first in a thermal sets it), glide on to the next one,
//  come back over the landing field high, lose height beside it (ears, spiral, wingovers or a few turns), fly the left-hand
//  pattern (downwind, base, final into the wind), flare, land, pull the wing down and pack it.
//
//  All of it is flown once when the map loads (a few pilots a frame), a timeline per pilot (2 samples a second); where a
//  pilot is at a time is read off that (poseAt), so the replay can set the clock back and everybody is where they were.
//  The whole sky runs on one period: every pilot has his start in it and is back on the ground before it comes round.
// ============================================================

const G = 9.81, DT = 0.125, SR = 2, SUB = Math.round(1 / (SR * DT));
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const wrap = a => { a = (a + Math.PI) % (Math.PI * 2); if (a < 0) a += Math.PI * 2; return a - Math.PI; };
export const HANG = 1.05;                         // the hang point (carabiners) over the ground when the pilot stands
export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ---------------------------------------------------------------- the sky: wind and thermals
// cfg.wind: [x, z] m/s near the valley floor (it gets stronger with height); cfg.thermals: { at: [x, z], r, w (m/s in the
// core), top, dir (1: turns left / anticlockwise from above, -1: right) }. A thermal leans with the wind.
export function makeSky(cfg, ground) {
  const wind = cfg.wind || [0, 0], wl = Math.hypot(wind[0], wind[1]) || 1, lean = cfg.lean ?? 0.2;
  const windAt = (y, out) => { const k = 1 + Math.max(0, y - 900) / 1500; out[0] = wind[0] * k; out[1] = wind[1] * k; return out; };
  const TH = (cfg.thermals || []).map((t, i) => {
    const g0 = ground(t.at[0], t.at[1]);
    // the lowest a pilot can work it: over the highest ground right round it
    let floor = 0;
    for (let a = 0; a < 6.28; a += 0.4) for (const r of [0, 35, 70]) floor = Math.max(floor, ground(t.at[0] + r * Math.sin(a), t.at[1] + r * Math.cos(a)));
    return { i, x: t.at[0], z: t.at[1], r: t.r || 70, w: t.w || 2.5, top: t.top || 2400, dir: t.dir || (i % 2 ? -1 : 1), g0, floor: floor + 45,
      lx: wind[0] / wl * lean, lz: wind[1] / wl * lean, name: t.name || '' };
  });
  const BG = cfg.sink ?? -0.3;
  // the core at a height
  const core = (th, y, out) => { const k = Math.max(0, y - th.g0); out[0] = th.x + th.lx * k; out[1] = th.z + th.lz * k; return out; };
  function lift(x, y, z) {
    let w = BG;
    for (let i = 0; i < TH.length; i++) {
      const th = TH[i], k = y - th.g0;
      if (k < 0 || y > th.top + 80) continue;
      const dx = x - th.x - th.lx * k, dz = z - th.z - th.lz * k, d2 = dx * dx + dz * dz, r2 = th.r * th.r;
      if (d2 > r2 * 9) continue;
      const prof = Math.min(1, 0.45 + k / 300) * smooth(th.top + 80, th.top - 120, y), q = Math.sqrt(d2 / r2), e = Math.exp(-q * q);
      w += prof * ((th.w - BG) * e - 0.9 * Math.exp(-(((q - 1.75) / 0.45) ** 2)));
    }
    return w;
  }
  return { TH, lift, core, windAt, ground };
}

// ---------------------------------------------------------------- the wing
// airspeed and sink flying straight, for the brakes (0..1, both), speed bar (0..1), ears (0..1)
function polar(W, brake, bar, ears, out) {
  const v = W.vt - 2.6 * brake - 1.5 * brake * brake + 3.6 * bar * (1 - 0.25 * ears) - 0.7 * ears;
  out[0] = v;
  out[1] = W.s0 + 0.035 * (v - 8.7) ** 2 + 0.6 * Math.max(0, 7.4 - v) ** 2 + ears * (1.5 + 1.1 * bar);
  return out;
}

// ---------------------------------------------------------------- a sample of the timeline
// x, y, z, heading (floats), then as bytes: bank of the wing, the pilot's lag behind it (roll), pitch of the wing over him
// (+: ahead, surging), brakes left / right, ears, collapse (+ the left side, - the right), speed bar, mode, legs.
// mode: 0 standing on the launch with the wing laid out behind, 1..2 inflating it (2: over the head), 2 flying,
// 3..4 landed: the wing coming down, 4..5 it lies there and gets packed, 6 gone
export const Q = 10;
// how fast each way of getting down loses the height (m/s), for the time it takes to get home
const LOSE = { ears: 2.6, spiral: 5, wingover: 2.4, turns: 1.4 };
const QS = [80, 120, 120, 127, 127, 127, 127, 127, 20, 127];

// flown in one go (tests) or a slice at a time (the game: the generator yields every few hundred steps)
export function simulate(P, sky, fields, launches, period = 1e9) {
  const it = simSteps(P, sky, fields, launches, period);
  for (;;) { const r = it.next(); if (r.done) return r.value; }
}
export function* simSteps(P, sky, fields, launches, period = 1e9) {
  const r = rng(P.seed), ground = sky.ground, W = P.wing, F = fields[P.field || 0];
  const pol = [0, 0], wv = [0, 0], cc = [0, 0];
  const pos = [], q = [];
  const s = { x: 0, y: 0, z: 0, h: 0, v: W.vt, phi: 0, phiD: 0, pr: 0, prD: 0, ps: 0, psD: 0, brake: 0, bar: 0, ears: 0, spiral: 0,
    coll: 0, collSide: 0, collT: -1, collAmt: 0, collHold: 0, legs: 1, mode: 2, brL: 0, brR: 0, lastV: W.vt, lastW: 0, sink: 1.1,
    airT: -1, landing: false, crash: 0, low: 1e9 };
  const T = P.tasks.slice();
  let t = 0, task = 0, tt = 0, sub = 0, done = false;
  let M = {};
  const next = () => { task++; tt = 0; M = {}; if (P.log) P.log.push([t, task, Math.round(s.y), Math.round(s.x), Math.round(s.z)]); };
  const legsIn = P.pod ? 0 : 0.18;                 // in a pod the legs lie in the fairing; sitting, the knees are bent
  const agl = () => s.y - HANG - ground(s.x, s.z);
  const steer = (hd, maxPhi, k = 1.4) => clamp(wrap(hd - s.h) * k, -maxPhi, maxPhi);
  const toward = (x, z) => Math.atan2(x - s.x, z - s.z);
  // the clearance ahead on a heading: the worst of (height over the ground - what the glide loses on the way there)
  const clearOn = (h, dist = 220) => {
    let lo = 1e9;
    for (let d = 30; d <= dist; d += 38) lo = Math.min(lo, s.y - ground(s.x + Math.sin(h) * d, s.z + Math.cos(h) * d) - d / 7);
    return lo;
  };
  // the clearance on the straight line to a point
  const lineClear = (x, z) => {
    const L = Math.hypot(x - s.x, z - s.z);
    let lo = 1e9;
    for (let d = 40; d < L; d += 70) { const f = d / L; lo = Math.min(lo, s.y - d / 7.5 - ground(s.x + (x - s.x) * f, s.z + (z - s.z) * f)); }
    return lo;
  };
  let avoidH = 0, avoidT = 0, chk = 0;
  // a heading towards a goal that keeps off the hills
  function safeHeading(hd, need = 55) {
    if (s.airT < 40) need = Math.min(need, 12);
    if (avoidT > 0) { avoidT -= DT; return avoidH; }
    if (chk++ % 2) return hd;
    if (clearOn(s.h) > need && clearOn(hd) > need) return hd;
    let best = hd, bc = -1e9;
    for (const dh of [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2, 1.7, -1.7, 2.3, -2.3, Math.PI]) {
      const h = hd + dh, c = clearOn(h) - Math.abs(dh) * 6;
      if (c > bc) { bc = c; best = h; }
      if (c > need + 10) break;
    }
    if (Math.abs(wrap(best - hd)) > 0.01) { avoidH = best; avoidT = 3; }
    return best;
  }

  // ----- the start
  if (T[0].air) {
    const a = T[0].air; s.x = a[0]; s.y = a[1]; s.z = a[2]; s.h = a[3]; s.mode = 2; s.legs = legsIn; s.airT = 100;
    task = 1;
  } else {
    const L = launches[T[1].launch], sl = L.slots[P.slot % L.slots.length];
    s.x = sl[0] + (r() - 0.5) * 3; s.z = sl[1] + (r() - 0.5) * 3; s.h = L.h + (r() - 0.5) * 0.12; s.y = ground(s.x, s.z) + HANG; s.mode = 0; s.legs = 1; s.v = 0;
  }
  function sample() {
    pos.push(s.x, s.y, s.z, s.h);
    q.push(s.phi, s.phi - s.pr, s.ps, s.brL, s.brR, s.ears, s.coll * s.collSide, s.bar, s.mode, s.legs);
  }

  for (; t < period && !done; t += DT) {
    if (sub++ % SUB === 0) { sample(); if (sub % 240 === 1) yield; }
    const k = T[task];
    if (!k) break;
    tt += DT;
    sky.windAt(s.y, wv);
    // ------------------------------------------------ on the ground
    if (k.prep !== undefined) { s.mode = 0; if (tt >= k.prep) next(); continue; }
    if (k.launch !== undefined) { launch(launches[k.launch]); continue; }
    if (k.down !== undefined) { down(k.down); continue; }
    // ------------------------------------------------ in the air
    // time to go home? (all back on the ground before the sky comes round again)
    if (!M.home && k.home === undefined) {
      const d = Math.hypot(F.A[0] - s.x, F.A[1] - s.z), est = d / 9 + Math.max(0, s.y - F.y - d / 8 - 200) / LOSE[P.lose] + 170;
      if (t + est > period - P.pack - 40 || (agl() < 25 && s.airT > 90)) { T.splice(task, T.length, { home: 1 }); tt = 0; M = {}; }
    }
    act();
  }
  // the task in hand (a thermal out of reach is left out straight away, the next one gets the step)
  function act() {
    for (let n = 0; n < 6; n++) {
      const cur = T[task];
      if (!cur) return;
      if (cur.th !== undefined) { if (thermal(sky.TH[cur.th], cur.top)) return; }
      else if (cur.glide !== undefined) { if (glideTo(cur.glide)) return; }
      else { home(); return; }
    }
    fly(0, 0, 0, 0, 0, 0);
  }
  if (!done) { s.mode = 6; sample(); }

  // ---------------------------------------------------------------- launch: inflate, check, run, fly
  function launch(L) {
    const lp = clamp(tt / 3.6, 0, 1);
    const gs = tt < 3.6 ? 0.6 + tt * 0.25 : Math.min(8.5, 1.6 + (tt - 3.6) * 2.4);
    s.h += clamp(wrap(L.h - s.h), -0.3, 0.3) * DT;
    s.x += Math.sin(s.h) * gs * DT; s.z += Math.cos(s.h) * gs * DT;
    s.mode = 1 + 0.999 * lp; s.legs = 1;
    const gy = ground(s.x, s.z) + HANG, va = gs - (wv[0] * Math.sin(s.h) + wv[1] * Math.cos(s.h));
    s.v = va; s.brL = s.brR = lp < 0.8 ? 0.1 : 0.25;
    if (!M.fly) s.y = gy;
    if (tt > 3.6 && va > 7.4) {
      // it carries: from now on it sinks like a wing and the slope falls away under the feet
      M.fly = true;
      s.y = Math.max(gy, s.y - 1.1 * DT);
      if (s.y > gy + 0.7 || tt > 20) { s.mode = 2; s.v = Math.max(va, 9.2); s.airT = 0; s.lastW = sky.lift(s.x, s.y, s.z); s.lastV = s.v; next(); }
    }
  }
  // ---------------------------------------------------------------- landed: run out, the wing comes down, packing
  function down(dur) {
    if (tt < 1.8) { const gs = Math.max(0, (M.gs ?? (M.gs = Math.max(1.5, s.v * 0.5))) * (1 - tt / 1.8)); s.x += Math.sin(s.h) * gs * DT; s.z += Math.cos(s.h) * gs * DT; }
    s.y = ground(s.x, s.z) + HANG;
    s.brL = s.brR = tt < 2.5 ? 1 : 0.5;
    s.ps *= 0.85; s.phi *= 0.85; s.pr *= 0.85; s.ears = 0; s.coll = 0; s.bar = 0; s.legs = 1;
    s.mode = tt < 3 ? 3 + tt / 3 * 0.999 : 4 + 0.999 * smooth(dur * 0.45, dur, tt);
    if (tt >= dur + 1) { s.mode = 6; sample(); done = true; }
  }
  // ---------------------------------------------------------------- a thermal: into the core, circle up, out at the top
  function thermal(th, top) {
    sky.core(th, s.y, cc);
    const dc = Math.hypot(s.x - cc[0], s.z - cc[1]);
    if (!M.init) {
      M.init = true;
      // out of reach (too low when we would get there): leave it out
      if (s.y - dc / 7.5 < th.floor + 10 || s.y > top - 40) { next(); return false; }
    }
    const li = sky.lift(s.x, s.y, s.z);
    let phiC, brake;
    if (!M.circ) {
      if (M.d0 === undefined) M.d0 = dc;
      if (s.y < th.floor - 25 || tt > 90 + M.d0 / 7) { next(); return false; }
      phiC = steer(safeHeading(toward(cc[0], cc[1])), 0.42);
      brake = 0.04;
      // in the lift: on until it stops getting better (the surge, a moment, then the turn), the centre of the circle on its side
      if (dc < th.r * 1.2 && li > 0.4 && (dc < th.r * 0.35 || li < (M.pl ?? -9) - 0.01)) {
        M.circ = true; M.dir = th.dir; M.ct = 0; M.avg = 0.6;
        M.cx = s.x + Math.cos(s.h) * M.dir * P.rc; M.cz = s.z - Math.sin(s.h) * M.dir * P.rc;
      }
      M.pl = li;
    } else {
      M.ct += DT;
      // centring: the circle creeps to where it goes up best and drifts with the wind
      const cx = cc[0] - M.cx, cz = cc[1] - M.cz, cl = Math.hypot(cx, cz) || 1, cv = Math.min(cl, 2 * DT);
      M.cx += cx / cl * cv; M.cz += cz / cl * cv;
      const rx = s.x - M.cx, rz = s.z - M.cz, rl = Math.hypot(rx, rz) || 1;
      const hd = Math.atan2(rx, rz) + M.dir * Math.PI / 2 + M.dir * clamp((rl - P.rc) / P.rc * 0.9, -0.6, 0.6);
      phiC = clamp(Math.atan(s.v * s.v / (G * P.rc)) * M.dir + wrap(hd - s.h) * 1.2, -0.72, 0.72);
      brake = 0.18 + P.calm * 0.08;
      M.avg += (li - s.sink - M.avg) * DT / 12;
      let out = s.y >= top || (M.ct > 90 && M.avg < 0.15) || M.ct > 700;
      // keep off the hill while turning
      if ((chk++ & 3) === 0 && clearOn(s.h, 110) < 22) out = true;
      if (out) { next(); return false; }
      // now and then a little collapse in the rough air of the core
      if (s.collT < 0 && li > 1.2 && r() < DT * 0.004 * P.rough) { s.collT = 0; s.collSide = r() < 0.5 ? 1 : -1; s.collAmt = 0.3 + r() * 0.35; s.collHold = 0.7 + r() * 1.4; }
    }
    fly(phiC, brake, 0, 0, 0, 0);
    return true;
  }
  // ---------------------------------------------------------------- on to a point
  function glideTo([gx, gz]) {
    const d = Math.hypot(gx - s.x, gz - s.z);
    if (d < 70 || tt > 500) { next(); return false; }
    const phiC = steer(safeHeading(toward(gx, gz)), 0.45);
    fly(phiC, 0, P.bar * (sky.lift(s.x, s.y, s.z) < -0.4 ? 1 : 0.35), 0, 0, 0);
    return true;
  }
  // ---------------------------------------------------------------- home: lose the height, the pattern, the landing
  function home() {
    M.home = true;
    const yT = F.y + HANG, hi = s.y - yT, [Ax, Az] = F.A;
    let phiC = 0, brake = 0, bar = 0, ears = 0, spiral = 0, flare = 0;
    if (M.ph === undefined) M.ph = 'go';
    if (M.ph === 'go') {
      // to the field: straight if the line is clear, else by the way round (the via point nearer home that is best to get to);
      // on the way down with ears if there is a lot to lose
      const d = Math.hypot(Ax - s.x, Az - s.z);
      if (M.wt === undefined || (M.wt -= DT) <= 0) {
        M.wt = 2; M.tx = Ax; M.tz = Az;
        if (F.via && lineClear(Ax, Az) < 35) {
          let best = 1e9;
          for (const p of F.via) {
            const dp = Math.hypot(p[0] - s.x, p[1] - s.z), pa = Math.hypot(p[0] - Ax, p[1] - Az);
            if (pa > d - 200 || dp < 120) continue;
            const c = dp + pa - Math.min(0, lineClear(p[0], p[1]) - 35) * 30;
            if (c < best) { best = c; M.tx = p[0]; M.tz = p[1]; }
          }
        }
      }
      phiC = steer(safeHeading(toward(M.tx, M.tz)), 0.45);
      if (P.lose === 'ears' && hi > d / 7 + 380 && agl() > 380 && clearOn(s.h, 260) > 200) { ears = 1; bar = 0.5; }
      bar = Math.max(bar, P.bar * 0.4);
      if (d < 130) M.ph = hi > 210 ? 'lose' : 'pat';
      else if (d < 500 && hi < d / 9 + 70) M.ph = 'pat';
    }
    if (M.ph === 'lose') {
      M.lt = (M.lt || 0) + DT;
      const d = Math.hypot(Ax - s.x, Az - s.z);
      if (P.lose === 'spiral' && (M.sp || hi > 420)) {
        // spiral dive: winds up over a few seconds, held, let out over the last turn
        M.sp = true;
        if (hi > 360) { spiral = 1; phiC = 1.12; }
        else { phiC = 0.3; if (Math.abs(s.phi) < 0.45) M.ph = 'pat'; }
      } else if (P.lose === 'wingover' && hi > 260) {
        const sw = Math.sin(M.lt * Math.PI / 2.7);
        phiC = d > 280 ? steer(toward(Ax, Az), 0.6) : Math.sign(sw) * Math.min(0.92, 0.45 + M.lt * 0.025) * (Math.abs(sw) > 0.25 ? 1 : 0.35);
      } else if (P.lose === 'ears' && hi > 230) {
        ears = 1; bar = 0.5;
        phiC = d > 160 ? steer(toward(Ax, Az), 0.25) : 0.22;
      } else {
        phiC = d > 180 ? steer(toward(Ax, Az), 0.45) : 0.42;      // turns
      }
      if (!M.sp && hi < 210 && Math.abs(s.phi) < 0.5) M.ph = 'pat';
    }
    // far from the field and low: land where it is (into the wind, if there is room to turn)
    {
      const dF = Math.hypot(F.at[0] - s.x, F.at[1] - s.z);
      if (M.ph !== 'out' && M.ph !== 'pat' && s.airT > 60 && agl() < 45 && dF > 450 && hi < dF / 6 + 25) M.ph = 'out';
      // in the pattern but down among the trees short of it: the same
      if (M.ph === 'pat' && (M.leg === 'D' || M.leg === 'DW') && agl() < 14 && dF > 300) M.ph = 'out';
    }
    if (M.ph === 'out') {
      s.landing = true;
      phiC = agl() > 20 ? steer(F.h, 0.35) : 0;
      if (agl() < 3.2 || M.fl) {
        M.fl = (M.fl || 0) + DT; flare = Math.min(1, M.fl / 0.9); brake = lerp(0.3, 1, flare);
        if (agl() <= 0.05 || M.fl > 6) { s.y = ground(s.x, s.z) + HANG; s.mode = 3; s.out = 1; T.splice(task + 1, T.length, { down: P.pack }); next(); return; }
      }
    }
    if (M.ph === 'pat') {
      // the left-hand pattern: downwind (the field on the left), base, final into the wind
      s.landing = true;
      const fx = Math.sin(F.h), fz = Math.cos(F.h), lx = Math.cos(F.h), lz = -Math.sin(F.h);       // landing direction, its left
      const Tx = F.at[0] + lx * P.lateral + fx * P.long, Tz = F.at[1] + lz * P.lateral + fz * P.long;
      const Fx = Tx - fx * F.fin, Fz = Tz - fz * F.fin, Bx = Fx + lx * F.base, Bz = Fz + lz * F.base, Dx = Bx + fx * F.down, Dz = Bz + fz * F.down;
      const h2 = s.y - ground(Tx, Tz) - HANG;
      const GL = 7;                                                    // the glide over the ground the pattern is planned with
      const alongT = (s.x - Tx) * fx + (s.z - Tz) * fz, crossT = (s.x - Tx) * lx + (s.z - Tz) * lz;
      if (M.leg === undefined) M.leg = h2 > 100 ? 'D' : h2 > 45 ? 'B' : 'F';
      if (M.leg === 'D') {
        // to the top of the downwind ("Position"); still high there: full turns to the left until the height is right
        const d = Math.hypot(Dx - s.x, Dz - s.z), need = (F.down + F.base + F.fin) / GL + 12;
        if (!M.circ && d < 80 && h2 > need + 15) M.circ = true;
        if (M.circ) {
          phiC = 0.42;
          if (h2 <= need + 8 && Math.abs(wrap(s.h - F.h - Math.PI)) < 0.6) { M.circ = false; M.leg = 'DW'; }
        } else {
          phiC = steer(safeHeading(toward(Dx, Dz), 30), 0.45);
          if (d < 60) M.leg = 'DW';
        }
        if (h2 < need - 25) M.leg = 'DW';
      } else if (M.leg === 'DW') {
        // along the downwind (against the landing direction, the field on the left); base where the height runs out
        const along = (s.x - Dx) * -fx + (s.z - Dz) * -fz, cross = (s.x - Dx) * lx + (s.z - Dz) * lz;
        phiC = steer(F.h + Math.PI + clamp(cross / 25, -0.6, 0.6), 0.4);
        const rem = Math.max(0, -alongT) + Math.abs(crossT) + 30;
        if ((h2 < rem / GL + 6 && -alongT > 70) || along > F.down - 10) M.leg = 'B';
      } else if (M.leg === 'B') {
        // base: across to the line of the final, then the turn onto it
        const dd = clamp(-alongT, 70, F.fin + 60), Px = Tx - fx * dd, Pz = Tz - fz * dd;
        phiC = steer(toward(Px, Pz), 0.42);
        if (Math.abs(crossT) < 28 || Math.hypot(Px - s.x, Pz - s.z) < 30) M.leg = 'F';
      } else if (M.leg === 'F') {
        const along = (s.x - Tx) * fx + (s.z - Tz) * fz, cross = (s.x - Tx) * lx + (s.z - Tz) * lz;
        phiC = steer(F.h - clamp(cross / 20, -0.5, 0.5), 0.3);
        // on the glide path: brake when high, hands up when low
        const gp = Math.max(10, -along) / 6.5;
        brake = h2 - 1 > gp + 6 ? 0.42 : h2 - 1 < gp - 4 ? 0 : 0.18;
        if (h2 - 1 > gp + 14 && -along > 70) { M.st = (M.st || 0) + DT; phiC = 0.38 * Math.sign(Math.sin(M.st * Math.PI / 4.5)) - clamp(cross / 40, -0.2, 0.2); }
        if (agl() < 3.2) M.leg = 'FL';
      } else {
        // the flare: both brakes all the way down, the wing stops, the feet touch
        M.fl = (M.fl || 0) + DT;
        flare = Math.min(1, M.fl / 0.9);
        brake = lerp(0.3, 1, flare);
        if (agl() <= 0.05 || M.fl > 6) {
          s.y = ground(s.x, s.z) + HANG; s.mode = 3;
          T.splice(task + 1, T.length, { down: P.pack }); next(); return;
        }
      }
    }
    fly(phiC, brake, bar, ears, spiral, flare);
  }

  // ---------------------------------------------------------------- the wing does what it does
  function fly(phiC, brake, bar, ears, spiral, flare) {
    // the controls move at the speed of hands
    s.brake += clamp(brake - s.brake, -DT * 1.6, DT * 1.6);
    s.bar += clamp(bar - s.bar, -DT * 0.8, DT * 0.8);
    s.ears += clamp(ears - s.ears, -DT * 0.5, DT * 0.6);
    s.spiral += clamp(spiral - s.spiral, -DT * 0.3, DT * 0.35);
    if (s.ears > 0.2) phiC = clamp(phiC, -0.25, 0.25);                 // with ears in it steers by weight shift only
    if (s.spiral > 0) phiC = lerp(phiC, 1.15 * Math.sign(phiC || 1), s.spiral);
    // a collapse: in quick, a moment of flapping, out with a pop
    if (s.collT >= 0) {
      s.collT += DT;
      const amt = s.collAmt, hold = s.collHold;
      s.coll = s.collT < 0.25 ? amt * s.collT / 0.25 : s.collT < 0.25 + hold ? amt : Math.max(0, amt * (1 - (s.collT - 0.25 - hold) / 0.35));
      if (s.collT > 0.6 + hold) { s.collT = -1; s.coll = 0; s.psD += 0.6; }
      phiC = lerp(phiC, -0.16 * s.collSide, Math.min(1, s.coll * 2.5));  // he leans and brakes on the open side
    }
    // bank: the wing follows a little behind what the pilot asks
    const wn = 2.1;
    s.phiD += ((phiC - s.phi) * wn * wn - s.phiD * 2 * 0.75 * wn) * DT;
    s.phi += s.phiD * DT;
    // speed and sink
    polar(W, s.brake * (1 - flare), s.bar, s.ears, pol);
    let vt = pol[0], sink = pol[1];
    const ab = Math.abs(s.phi);
    if (ab > 0.75) { const k = Math.min(1.3, (ab - 0.75) / 0.45); vt += 7 * k; sink += 12 * Math.pow(k, 1.5); }   // diving into a spiral
    if (flare > 0) vt = lerp(vt, 3, flare);
    s.v += (vt - s.v) * DT / (flare > 0 ? 0.8 : 1.4);
    sink = sink / Math.pow(Math.max(0.35, Math.cos(Math.min(ab, 0.75))), 1.5) + s.coll * 1.8;
    if (flare > 0) sink = lerp(sink, 0.3, Math.min(1, flare * 1.4));
    s.sink = sink;
    const li = sky.lift(s.x, s.y, s.z);
    const vh = Math.sqrt(Math.max(1, s.v * s.v - Math.min(s.v * s.v * 0.8, sink * sink)));
    let om = G * Math.tan(clamp(s.phi, -1.35, 1.35)) / Math.max(4, vh);
    if (s.coll > 0) om += 0.9 * s.coll * s.collSide;                  // it turns to the side that is in
    s.h += om * DT;
    s.x += (Math.sin(s.h) * vh + wv[0]) * DT; s.z += (Math.cos(s.h) * vh + wv[1]) * DT; s.y += (li - sink) * DT;
    // the pendulum: the pilot hangs where the air and the turn put him, a little late
    const aL = (s.v - s.lastV) / DT, dw = (li - s.lastW) / DT;
    s.lastV = s.v; s.lastW = li;
    const wq = 1.75, eq = clamp(aL / G * 1.7 - dw / G * 1.2 - 0.07 * s.brake + 0.05 * s.bar + 0.3 * Math.max(0, ab - 0.8), -0.5, 0.55);
    s.psD += ((eq - s.ps) * wq * wq - s.psD * 2 * 0.3 * wq) * DT;
    s.ps = clamp(s.ps + s.psD * DT, -0.7, 0.8);
    const wp = 2.4;
    s.prD += ((s.phi - s.pr) * wp * wp - s.prD * 2 * 0.32 * wp) * DT;
    s.pr += s.prD * DT;
    // the hands: both brakes for the speed, the inner one for the turn, the open side against a collapse; on the A-lines for ears
    const turn = clamp(Math.abs(phiC) / 0.6, 0, 1) * 0.32 + s.spiral * 0.3, left = phiC > 0, cb = s.coll > 0 ? 0.35 : 0;
    s.brL = clamp(s.brake + (left ? turn : 0) + (s.collSide < 0 ? cb : 0), 0, 1) * (1 - s.ears);
    s.brR = clamp(s.brake + (left ? 0 : turn) + (s.collSide > 0 ? cb : 0), 0, 1) * (1 - s.ears);
    // legs into the harness a few seconds after the launch, out again for the landing
    s.airT += DT;
    if (s.landing) s.legs = Math.min(1, s.legs + DT * 0.35);
    else if (s.airT > 3) s.legs = Math.max(legsIn, s.legs - DT * 0.4);
    // into the ground: should not happen (the pilots keep off), but if it does, it is counted
    const gy = ground(s.x, s.z) + HANG;
    if (!s.landing) s.low = Math.min(s.low, s.y - gy);
    if (s.y < gy) { s.y = gy; if (!flare && !s.landing) s.crash++; }
  }

  return { pos: new Float32Array(pos), q: quantise(q), n: pos.length / 4, dur: (pos.length / 4 - 1) / SR, crash: s.crash, low: s.low, out: s.out || 0 };
}
function quantise(q) {
  const o = new Int8Array(q.length);
  for (let i = 0; i < q.length; i++) o[i] = clamp(Math.round(q[i] * QS[i % Q]), -127, 127);
  return o;
}

// ---------------------------------------------------------------- a timeline at a time (seconds from its start)
// out: { x, y, z, h, bank, lag, pitch, brL, brR, ears, coll, bar, mode, legs, vx, vy, vz }
const cr = (a, b, c, d, t) => b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
export function poseAt(tl, t, out) {
  const n = tl.n, f = clamp(t * SR, 0, n - 1.0001), i = f | 0, u = f - i;
  const i0 = Math.max(0, i - 1), i2 = Math.min(n - 1, i + 1), i3 = Math.min(n - 1, i + 2), P = tl.pos, q = tl.q;
  out.x = cr(P[i0 * 4], P[i * 4], P[i2 * 4], P[i3 * 4], u);
  out.y = cr(P[i0 * 4 + 1], P[i * 4 + 1], P[i2 * 4 + 1], P[i3 * 4 + 1], u);
  out.z = cr(P[i0 * 4 + 2], P[i * 4 + 2], P[i2 * 4 + 2], P[i3 * 4 + 2], u);
  out.h = cr(P[i0 * 4 + 3], P[i * 4 + 3], P[i2 * 4 + 3], P[i3 * 4 + 3], u);
  out.vx = (P[i2 * 4] - P[i * 4]) * SR; out.vy = (P[i2 * 4 + 1] - P[i * 4 + 1]) * SR; out.vz = (P[i2 * 4 + 2] - P[i * 4 + 2]) * SR;
  const a = i * Q, b = i2 * Q, a0 = i0 * Q, b3 = i3 * Q;
  const ch = k => cr(q[a0 + k], q[a + k], q[b + k], q[b3 + k], u) / QS[k];
  out.bank = ch(0); out.lag = ch(1); out.pitch = ch(2);
  out.brL = clamp(ch(3), 0, 1); out.brR = clamp(ch(4), 0, 1); out.ears = clamp(ch(5), 0, 1); out.coll = clamp(ch(6), -1, 1); out.bar = clamp(ch(7), 0, 1);
  // the mode does not blend across its steps
  const m0 = q[a + 8] / 20, m1 = q[b + 8] / 20;
  out.mode = Math.floor(m0) === Math.floor(m1) ? m0 + (m1 - m0) * u : u < 0.5 ? m0 : m1;
  out.legs = clamp(ch(9), 0, 1);
  return out;
}

// ---------------------------------------------------------------- who flies (from the map's air.pg)
// groups: { n, route: [...steps], tandem (share), lose: { ears, spiral, wingover, turns } (weights) }
// a step: { launch: i } | { air: [x, y, z, heading] } | { th: i, top: [lo, hi], p (chance) } | { glide: [x, z] } | 'home'
// Every pilot gets a start in the period; the launches are spread out so the launch slots never have two at once.
export function planPilots(cfg, seed = 7) {
  const r = rng(seed), out = [];
  const pick = w => { let s = 0; for (const k in w) s += w[k]; let v = r() * s; for (const k in w) { v -= w[k]; if (v <= 0) return k; } return Object.keys(w)[0]; };
  (cfg.groups || []).forEach((g, gi) => {
    for (let k = 0; k < g.n; k++) {
      const tandem = r() < (g.tandem || 0);
      const tasks = [];
      for (const st of g.route) {
        if (st === 'home') tasks.push({ home: 1 });
        else if (st.launch !== undefined) tasks.push({ prep: 20 + r() * 35 }, { launch: st.launch });
        else if (st.air) tasks.push({ air: [st.air[0] + (r() - 0.5) * 300, st.air[1] + (r() - 0.5) * 150, st.air[2] + (r() - 0.5) * 300, st.air[3] + (r() - 0.5) * 0.3] });
        else if (st.th !== undefined) { if (st.p === undefined || r() < st.p) tasks.push({ th: st.th, top: lerp(st.top[0], st.top[1], r()) }); }
        else if (st.glide) tasks.push({ glide: [st.glide[0] + (r() - 0.5) * 80, st.glide[1] + (r() - 0.5) * 80] });
      }
      if (!tasks.some(t => t.home)) tasks.push({ home: 1 });
      out.push({
        id: 0, group: gi, seed: (r() * 4294967296) >>> 0, tandem, launches: !!tasks[1] && tasks[1].launch !== undefined,
        wing: tandem ? { vt: 10.0, s0: 1.22 } : { vt: 10.0 + r() * 0.7, s0: 1.03 + r() * 0.12 },
        rc: tandem ? 24 + r() * 6 : 17 + r() * 9,      // radius of the circles in a thermal
        calm: r(), rough: 0.6 + r() * 0.9, bar: tandem ? 0 : r() < 0.6 ? 0.3 + r() * 0.5 : 0,
        lose: tandem ? (r() < 0.6 ? 'ears' : 'turns') : pick(g.lose || { ears: 5, spiral: 1.5, wingover: 1, turns: 2.5 }),
        pod: !tandem && r() < 0.6, lateral: (r() - 0.5) * 50, long: (r() - 0.5) * 90, pack: 45 + r() * 45,
        field: g.field || 0, tasks, design: 0, suit: 0,
      });
    }
  });
  // the schedule: shuffle, then spread the starts evenly over the period (launch slots in turn)
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  const per = cfg.period || 1800, n = out.length;
  let li = 0;
  out.forEach((p, i) => { p.id = i; p.start = (i + r() * 0.4) * per / n; if (p.launches) p.slot = li++; });
  return out;
}
