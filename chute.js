import { clamp, lerp, smooth, wrapAngle } from './util.js';
import { G } from './aero.js';

// Reference trim and original flight model for Klassik and timed courses.
//  - brakes (pull): as with the suit the pull says how flat the pilot wants to fly, and the wing gives the lift for it, as
//    far as the brakes he has pulled reach. So a pull turns speed into height: the sink goes, the wing gets slower and
//    slower. With some brake it settles in slow flight. Held deep it gets slower than its stall speed: it shakes for a good
//    second, then folds up and comes down like a rag until the brakes are let up; then it fills, dives and swings out.
//  - hands up nothing holds the path: the wing finds its speed again by itself, diving and swinging up (a phugoid).
//  - front risers (push): lift is taken away, the wing puts its nose down and flies faster and steeper.
//  - a toggle banks it. The bank a toggle can hold grows with the speed, and a banked wing flies faster: held hard, the turn
//    winds itself up into a spiral dive: the lines near the horizon, twenty metres a second down, a turn every second and a half.
//    The steeper it is, the less it comes out by itself.
// Hands up it glides 3:1 at 47 km/h (12.5 m/s ahead, 4.2 m/s down).
export const CHUTE = {
  KL: 0.05345, KD: 0.01796,       // lift and drag per (m/s)^2, hands up
  BL: 1.7, BG: 0.22, KP: 2.2,     // lift the brakes can add (full: 2.7 times), how much flatter a full pull wants to fly (rad), how hard it is held
  BD: [0.55, 0.4, 1.4],           // drag the brakes add: b, b^2, b^4
  FL: 0.42, FD: -0.1,             // front risers: lift taken away, drag
  TD: 0.25,                       // drag of a toggle
  VS: 8.3, VSB: 8, ST: 1.5,       // stall speed with full brakes, how much lower per brake let up, seconds of shaking before it folds
  SINK: 10.5,                     // m/s down with the wing folded up
  BANK: 1.1, BP: 1.5, BMAX: 1.45, // bank a full toggle holds at trim speed (rad), how it grows with speed, the steepest spiral
  W: 3.8, Z: 0.6, ROLL: 2, LOCK: 0.05, // roll: frequency, damping and the fastest it goes (rad/s); how little of the way out is left in the steepest spiral
  V0: 13.19, G0: -0.324,
};
const C = CHUTE;

// Freiflug. The line travel, pressure in the seven cells and the motion of
// the suspended pilot are simulation state. Rendering only samples them.
export const CELLS = 7;
export const LINE_LENGTH = 7.1 / 1.65; // metres from harness to the centre of the wing

// The canopy turns on a smaller radius than the pilot. Its forward speed
// falls by omega times the inward offset. At the axis it flies straight
// down. Rotate about the heading frame's lateral axis, before bank, so
// the entire leading edge levels out. Keep pendulum motion in gentle turns.
export function spiralTilt(s, swingX, previous, dt) {
  const blend = smooth(0.62, 1.18, Math.abs(s.cb)) * smooth(0.32, 0.74, -s.gam) * (1 - s.cs);
  if (!blend && !previous) return 0;
  const inward = LINE_LENGTH * Math.sin(s.cb);
  const forward = Math.max(0, s.V * Math.cos(s.gam) - s.omega * inward);
  const target = blend * (Math.atan2(-s.V * Math.sin(s.gam), forward) - swingX);
  // Limit rotation on abrupt releases and keep surge from carrying the
  // nose past vertical when the pilot starts swinging out.
  const change = (target - previous) * (1 - Math.exp(-dt * 8));
  return Math.min(Math.PI / 2 - swingX, previous + clamp(change, -2.5 * dt, 2.5 * dt));
}

function initWing(s, pressure) {
  s.cells = new Float32Array(CELLS).fill(pressure);
  s.left = s.right = s.surge = s.surgeRate = 0;
  s.pressure = pressure;
  s.imbalance = s.omega = 0;
  s.brake = s.front = s.tog = s.cbv = 0;
  s.cs = s.sto = s.cst = s.cstT = 0;
}

// i = 0 is the pilot's right. Use the previous pressures on BOTH sides of
// each rib so cross-flow doesn't bias one direction. No per-step scratch array.
function fill(s, dt, opening) {
  const p = s.cells, mid = (CELLS - 1) / 2;
  const speed = smooth(5, 12, s.V);
  const turn = clamp(s.omega * 3 / Math.max(6, s.V) + 0.16 * (s.shear || 0), -0.6, 0.6);
  let prev = p[0], sum = 0, moment = 0;
  for (let i = 0; i < CELLS; i++) {
    const side = (mid - i) / mid, tip = Math.abs(side);
    let target, rate;
    if (opening) {
      const start = 0.48 + tip * (0.72 + 0.26 * tip) + 0.24 * side * s.openBank;
      target = smooth(start, start + 0.48, s.canopyT);
      rate = 10 * s.openRate;
    } else {
      const inside = Math.max(0, side * turn);
      const intake = 0.73 + 0.27 * speed - 0.46 * inside - s.sto * (0.12 + 0.18 * tip);
      target = s.cst === 1 ? 0.06 + 0.26 * tip : intake;
      rate = target < p[i] ? 7 : (4 + 3 * speed) * (1 - 0.56 * tip);
      if (s.cst === 2) target *= smooth(0.02 + 0.32 * tip, 0.42 + 0.48 * tip, s.cstT);
    }
    const old = p[i], adjacent = prev + (p[i + 1] ?? old) - 2 * old;
    p[i] = clamp(old + (target - old) * (1 - Math.exp(-rate * dt)) + 1.3 * adjacent * dt, 0, 1);
    prev = old;
    sum += p[i]; moment -= side * p[i];
  }
  s.pressure = sum / CELLS;
  s.imbalance = moment / (mid + 1);
}

function stroke(current, demand, dt) {
  const travel = demand - current;
  return current + clamp(travel * (1 - Math.exp(-13 * dt)), -4.8 * dt, 3.8 * dt);
}

function dynamicStep(s, pitch, roll, dt) {
  if (!s.cells) initWing(s, 1);
  const V = Math.max(s.V, 2), b = clamp(pitch, 0, 1);
  roll = clamp(roll, -1, 1);
  // Two independent arms. At the bottom stop, steer by letting up the
  // outside toggle. A reversal must travel through neutral.
  const base = Math.min(b, 1 - Math.abs(roll));
  s.left = stroke(s.left, base + Math.max(0, -roll), dt);
  s.right = stroke(s.right, base + Math.max(0, roll), dt);
  s.front = stroke(s.front, clamp(-pitch, 0, 1), dt);
  const common = s.brake = Math.min(s.left, s.right), diff = s.tog = s.right - s.left;
  const f = s.front * (1 - common), one = Math.abs(diff);

  // A slow, deeply braked wing first buffets, then loses cell pressure.
  // The nose must reopen and the end cells refill before another stall.
  if (!s.cst) {
    // Once flow starts separating it takes a little more speed to reattach.
    const slow = common > 0.74 && V < C.VS - (1 - common) * C.VSB + 0.65 * s.sto;
    s.sto = clamp(s.sto + dt * (slow ? 1 / C.ST : -1.6), 0, 1);
    if (s.sto >= 1) { s.cst = 1; s.cstT = 0; }
  } else {
    s.cstT += dt;
    if (s.cst === 1 && common < 0.5 && s.cstT > 0.55) {
      s.cst = 2; s.cstT = 0; s.sto = 0;
    } else if (s.cst === 2 && s.pressure > 0.84 && s.cstT > 1.25) s.cst = 0;
  }
  fill(s, dt, false);
  s.cs = 1 - smooth(0.19, 0.75, s.pressure);

  // Roll inertia and damping. A loaded outside half carries the turn.
  // A sustained deep input winds up progressively as airspeed increases.
  const speed = clamp(V / C.V0, 0.55, 1.7);
  const authority = (1.04 + 0.42 * smooth(0.88, 1.42, speed)) * (1 - 0.42 * common);
  const bank = (diff * (0.80 + 0.20 * one) * authority + 0.28 * s.imbalance + 0.12 * (s.shear || 0)) * s.pressure;
  const w = 3.45 * Math.sqrt(speed);
  const unload = smooth(0.88, 1.34, Math.abs(s.cb)) * (1 - one);
  s.cbv += ((bank - s.cb) * w * w * (1 - 0.74 * unload) - 1.46 * w * s.cbv) * dt;
  s.cbv = clamp(s.cbv, -2.1, 2.1);
  s.cb = clamp(s.cb + s.cbv * dt, -1.36, 1.36);

  // Camber and profile drag. Lift acts normal to the air path, so a flare
  // spends existing kinetic energy. Unloading after a turn produces a
  // recovery arc, with line load limiting the peak at high airspeed.
  const cosB = Math.cos(s.cb), sinG = Math.sin(s.gam), cosG = Math.cos(s.gam);
  const q = V * V, b2 = common * common;
  const cl = trimLift(s) + 1.22 * common + 0.46 * b2 - C.FL * f;
  const cd = 1 + 0.50 * common + 0.64 * b2 + 1.45 * b2 * b2 + 0.24 * one - 0.1 * f;
  const lift = Math.min(34, C.KL * q * cl * s.pressure * (1 - 0.86 * s.cs));
  const drag = q * lerp(C.KD * (cd + 0.46 * s.sto), G / C.SINK ** 2, s.cs);
  s.lift = lift;
  s.gload = Math.hypot(lift, drag) / G;

  // Angle of the suspension relative to vertical. Fore/aft acceleration
  // excites the pendulum. Its motion feeds back into incidence next tick.
  const fore = -drag * cosG - lift * cosB * sinG;
  const up = -drag * sinG + lift * cosB * cosG;
  const target = Math.atan2(fore, Math.max(3, up)) + 0.14 * f - 0.08 * common;
  swing(s, target, dt);

  const authorityYaw = s.pressure * (1 - s.cs);
  s.omega = clamp(lift * Math.sin(s.cb) / (V * Math.max(0.32, cosG)) + 0.28 * diff * authorityYaw, -3, 3);
  s.h = wrapAngle(s.h - s.omega * dt);
  s.V = Math.max(1, V - (drag + G * sinG) * dt);
  s.gam = clamp(s.gam + (lift * cosB - G * cosG) / V * dt, -1.55, 0.95);
}

function trimLift(s) {
  return 1 + clamp(0.55 * (C.G0 - s.gam) - 0.28 * s.surge - 0.12 * s.surgeRate, -0.38, 0.32);
}

function swing(s, target, dt) {
  const w = 2.45 * Math.sqrt(clamp(s.gload, 0.6, 2.2));
  s.surgeRate += (w * w * (clamp(target, -1.4, 0.8) - s.surge) - 1.12 * w * s.surgeRate) * dt;
  s.surge = clamp(s.surge + s.surgeRate * dt, -2.1, 1);
}

// s: { V, gam, h, cb (bank, + right), cbv, brake, front, tog, cst (0 flying, 1 folded up, 2 filling), cstT, sto (0..1: the shaking
// before the stall), cs (0..1: how far it has folded up), ct (clock) }; pitch > 0 brakes, < 0 front risers; roll: the toggles.
// Leaves the turn rate in s.omega and the lift in s.lift (m/s^2).
export function chuteStep(s, pitch, roll, dt) {
  if (s.dynamic) return dynamicStep(s, pitch, roll, dt);
  s.ct = (s.ct || 0) + dt;
  s.brake += (Math.max(0, pitch) - s.brake) * Math.min(1, dt * 6);
  s.front += (Math.max(0, -pitch) - s.front) * Math.min(1, dt * 6);
  s.tog += (roll - s.tog) * Math.min(1, dt * 9);
  const b = s.brake, f = s.front * (1 - b), tg = s.tog, V = Math.max(s.V, 3);

  // ---- the stall
  if (!s.cst) {
    const slow = b > 0.6 && s.V < C.VS - (1 - b) * C.VSB;
    s.sto = clamp(s.sto + (slow ? dt / C.ST : -dt * 1.6), 0, 1);
    if (s.sto >= 1) { s.cst = 1; s.cstT = 0; }
  } else {
    s.cstT += dt;
    if (s.cst === 1 && b < 0.5 && s.cstT > 0.7) { s.cst = 2; s.cstT = 0; }
    else if (s.cst === 2 && s.cstT > 1.6) { s.cst = 0; s.sto = 0; }
  }
  const down = s.cst === 1;
  s.cs += ((down ? 1 : 0) - s.cs) * Math.min(1, dt * (down ? 5 : 1.5));

  // ---- lift and drag of the wing as the hands have set it
  let bu = 0;                                                                 // how much of the brakes is at work
  if (b > 0.01) bu = clamp(((G * Math.cos(s.gam) + V * C.KP * (C.G0 + C.BG * b - s.gam)) / (C.KL * V * V * Math.max(Math.cos(s.cb), 0.3)) - 1) / C.BL, 0.15 * b, b);
  s.bu += (bu - s.bu) * Math.min(1, dt * 10);
  let kl = 1 + C.BL * s.bu - C.FL * f, kd = 1 + C.BD[0] * s.bu + C.BD[1] * s.bu * s.bu + C.BD[2] * s.bu ** 4 + C.FD * f + C.TD * Math.abs(tg);
  const sh = s.cst ? 0 : s.sto;
  kl *= 1 - 0.3 * sh; kd *= 1 + 0.5 * sh;                                     // close to the stall it carries less already
  const KL = lerp(C.KL * kl, C.KL * 0.08, s.cs), KD = lerp(C.KD * kd, G / (C.SINK * C.SINK), s.cs);

  // ---- bank
  const auth = Math.min(C.BMAX, C.BANK * Math.pow(clamp(s.V / C.V0, 0.6, 2), C.BP)) * (1 - 0.4 * b);
  const tgt = s.cst ? 0 : clamp(Math.sign(tg) * Math.pow(Math.abs(tg), 1.15) * auth, -C.BMAX, C.BMAX);
  const out = Math.abs(tgt) < Math.abs(s.cb) - 0.02 || tgt * s.cb < 0, against = tgt * s.cb < -0.02;
  const stiff = out && !s.cst ? lerp(1, C.LOCK, smooth(0.75, 1.3, Math.abs(s.cb))) * (against ? 1.8 : 1) : 1;
  s.cbv += ((tgt - s.cb) * C.W * C.W * stiff - s.cbv * 2 * C.Z * C.W) * dt;
  s.cbv = clamp(s.cbv, -C.ROLL, C.ROLL);
  s.cb += s.cbv * dt;
  if (Math.abs(s.cb) > C.BMAX) { s.cb = Math.sign(s.cb) * C.BMAX; s.cbv = 0; }

  // ---- the flight
  const q = s.V * s.V, L = KL * q, D = KD * q;
  s.V = Math.max(0.5, s.V + (-D - G * Math.sin(s.gam)) * dt);
  s.gam = clamp(s.gam + (L * Math.cos(s.cb) - G * Math.cos(s.gam)) / V * dt, -1.5, 1.1);
  let omega = L * Math.sin(s.cb) / (V * Math.max(Math.cos(s.gam), 0.2)) + tg * 0.45 * (1 - s.cs);
  if (down) omega = Math.sin(s.ct * 1.3) * 0.35 + tg * 1.5;                    // nothing left to steer with: it turns as it likes
  s.omega = omega; s.lift = L;
  s.h = wrapAngle(s.h - omega * dt);
}

// Animation seconds. Opening speed depends on airspeed at the pull. After
// inflation, the wing clock runs at normal speed again (including replays).
export const OPEN_TIME = 2.4;
export function pull(s) {
  initWing(s, 0);
  s.surge = -(Math.PI / 2 + s.gam) * 0.95;
  s.openRate = 0.84 + 0.27 * smooth(9, 65, s.V) - 0.26 * smooth(66, 110, s.V);
  s.openCL = clamp(s.cl, -0.3, 1.2);
  s.openBank = s.bank;
  s.peakLoad = 0;
  s.canopyT = 0;
}

export function inflateStep(s, dt) {
  const t = s.canopyT = Math.min(OPEN_TIME, s.canopyT + dt * s.openRate);
  const stretch = smooth(0.28, 0.86, t);
  fill(s, dt, true);
  const fabric = s.pressure;
  const slider = smooth(1.16, 2.35, t);
  const v = Math.max(s.V, 2), q = v * v;
  // The suit still carries the pilot until line stretch. Drag grows with
  // inflated area and airspeed squared. The slider limits the initial load.
  const suit = (1 - stretch) * 0.005;
  const kd = suit * (0.16 + 0.24 * s.openCL ** 2) + 0.0013 * (1 - stretch)
    + 0.019 * stretch + 0.035 * fabric + (C.KD - 0.054) * slider;
  const drag = Math.min(q * kd, 55 + 0.15 * v);
  const cb = s.openBank * (1 - smooth(0.18, 1.65, t)) + 0.38 * s.imbalance;
  s.cb = cb * smooth(0.12, 0.84, t);
  const target = C.G0 - 0.2 * (1 - slider);
  const liftDemand = G * Math.cos(s.gam) + v * 2.7 * (target - s.gam);
  const openingLift = suit * q * s.openCL + clamp(liftDemand, 0, Math.min(31, C.KL * q * fabric));
  // Blend into the loaded airfoil as the slider reaches the risers.
  const lift = lerp(openingLift, C.KL * q * fabric * trimLift(s), smooth(1.96, OPEN_TIME, t));
  s.gload = Math.hypot(lift, drag) / G;
  const fore = -drag * Math.cos(s.gam) - lift * Math.cos(cb) * Math.sin(s.gam);
  const up = -drag * Math.sin(s.gam) + lift * Math.cos(cb) * Math.cos(s.gam);
  swing(s, lerp(-Math.PI / 2 - s.gam, Math.atan2(fore, Math.max(3, up)), stretch), dt);
  s.V = Math.max(1, s.V - (drag + G * Math.sin(s.gam)) * dt);
  s.gam = clamp(s.gam + (lift * Math.cos(cb) - G * Math.cos(s.gam)) / v * dt, -1.56, 1.15);
  s.h = wrapAngle(s.h - lift * Math.sin(cb) / Math.max(v * Math.cos(s.gam), 6) * dt);
  s.peakLoad = Math.max(s.peakLoad, s.gload);
}

// Sample the actual opening trajectory on a copy. This accounts for speed,
// dive angle, residual bank and rising terrain below the projected path.
export function openingMargin(pilot, wind, ground) {
  const s = { V: pilot.V, gam: pilot.gam, h: pilot.h, cl: pilot.cl, bank: pilot.bank };
  pull(s);
  let {x,y,z} = pilot.pos, margin = y - ground(x,z);
  const dt = 1/30;
  while (s.canopyT < OPEN_TIME) {
    inflateStep(s, dt);
    const horizontal = s.V * Math.cos(s.gam);
    x += (Math.sin(s.h) * horizontal + wind.x) * dt;
    z += (Math.cos(s.h) * horizontal + wind.z) * dt;
    y += (s.V * Math.sin(s.gam) + wind.y) * dt;
    margin = Math.min(margin, y - ground(x,z));
  }
  return margin;
}

// Preview a flare on a copy of the wing. Allow a short reaction time,
// then find the point of minimum sink over the terrain ahead. No changes
// to the player's inputs or velocity. Called only on short final.
export function flareHeight(pilot, wind, ground) {
  const {V, gam, h, cb, cbv, omega, front, left, right, surge, surgeRate, sto} = pilot;
  const s = {V, gam, h, cb, cbv, omega, front, left, right, surge, surgeRate, sto,
    cst: 0, shear: pilot.shear, cells: pilot.cells.slice()};
  const dt = 1/30;
  let {x,z} = pilot.pos;
  const start = ground(x,z);
  let loss = 0, best = Infinity, height = 0;
  for (let i = 0; i < 42; i++) {
    dynamicStep(s, i < 7 ? pilot.brake - front : 1, i < 7 ? pilot.tog : 0, dt);
    const v = s.V * Math.cos(s.gam), sink = -s.V * Math.sin(s.gam) - wind.y;
    x += (Math.sin(s.h) * v + wind.x) * dt;
    z += (Math.cos(s.h) * v + wind.z) * dt;
    loss += sink * dt;
    if (i >= 7 && sink < best) {
      height = loss + ground(x,z) - start;
      best = sink;
      if (sink < 0.2) break;
    }
  }
  return clamp(0.4 + height, 1.2, 12);
}

// Impact relative to the local landing surface. A downhill skim and a
// cross-slope arrival at the same vertical speed are different touchdowns.
export function touchdown(vel, slopeX, slopeZ, bank) {
  const sink = Math.max(0, (vel.x*slopeX + vel.z*slopeZ - vel.y) / Math.hypot(1, slopeX, slopeZ));
  const speed = Math.hypot(vel.x, vel.z);
  if (sink > 9 || (Math.abs(bank) > 1.05 && sink > 6.8)) return -1;
  if (sink < 2.9 && speed < 13 && Math.abs(bank) < 0.4) return 2;
  return sink < 4.6 && Math.abs(bank) < 0.8 ? 1 : 0;
}
