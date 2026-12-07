import { clamp, lerp, smooth, wrapAngle } from './util.js';
import { G } from './aero.js';

// The canopy: a point mass with lift and drag, like the suit (aero.js).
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

// s: { V, gam, h, cb (bank, + right), cbv, brake, front, tog, cst (0 flying, 1 folded up, 2 filling), cstT, sto (0..1: the shaking
// before the stall), cs (0..1: how far it has folded up), ct (clock) }; pitch > 0 brakes, < 0 front risers; roll: the toggles.
// Leaves the turn rate in s.omega and the lift in s.lift (m/s^2).
export function chuteStep(s, pitch, roll, dt) {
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
