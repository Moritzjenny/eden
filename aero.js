import { clamp, smooth } from './util.js';

// Lift/drag point mass. The finger sets the wanted flight-path angle; the suit makes the lift
// needed for it, up to its maximum. Best glide ~2.5:1, neutral ~2.35:1 at ~215 km/h (a map may bring
// its own suit: CD0, k and the hands-off path angle G0).
// Asking for a flatter path than physics allows bleeds speed until the suit stalls.
export const G = 9.81;
export const AERO = { a: 0.005, CD0: 0.14, k: 0.2857, G0: -0.40, CLmin: 0.1, CLmax: 1.6, VSTALL: 37, VRECOVER: 46, KP: 1.3, TURN: 2.2 };
const cdOf = cl => AERO.CD0 + AERO.k * cl * cl;
// Pushed far forward (the last 40 % of the finger's way) the pilot tips over into a dive, down to the vertical:
// the wanted path angle runs on past the old limit, and the suit may push (negative lift) to get there.
const DIVE = 0.95, GDIVE = -1.52;
const dive = pitch => smooth(0.6, 1, -pitch);
// the path angle the finger asks for at speed V
export function wantedGam(V, pitch) {
  return Math.max(GDIVE, AERO.G0 - 0.35 * (1 - smooth(40, 58, V)) + (pitch >= 0 ? pitch * 0.9 : pitch * 0.6 - DIVE * dive(pitch)));
}
// ... and the other way round: the finger input that makes the suit fly the path angle gam
export function pitchFor(V, gam) {
  const base = AERO.G0 - 0.35 * (1 - smooth(40, 58, V)), x = gam - base;
  if (x >= 0) return Math.min(1, x / 0.9);
  if (x >= -0.36) return x / 0.6;
  let lo = -1, hi = -0.6;                            // (in the dive range: by halving)
  for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (wantedGam(V, m) > gam) hi = m; else lo = m; }
  return (lo + hi) / 2;
}
export function aeroStep(s, pitch, bank, dt) {
  if (s.V > 45) s.armed = true;                       // exit done, the suit is flying
  const gt = wantedGam(s.V, pitch), dv = pitch < 0 ? dive(pitch) : 0;
  if (s.armed && s.V < AERO.VSTALL) s.stall = true;
  if (s.stall && s.V > AERO.VRECOVER) s.stall = false;
  const q = AERO.a * s.V * s.V, cb = Math.cos(bank);
  let clT = (G * Math.cos(s.gam) + s.V * AERO.KP * (gt - s.gam)) / Math.max(q * cb, 1e-3);
  clT = clamp(clT, AERO.CLmin - 0.9 * dv, AERO.CLmax);
  if (s.stall) clT = 0.25;
  s.cl += (clT - s.cl) * Math.min(1, dt * 8);
  const L = q * s.cl, D = q * cdOf(s.cl) * (s.stall ? 1.8 : 1);
  s.V = Math.max(0, s.V + (-D - G * Math.sin(s.gam)) * dt);
  s.gam = clamp(s.gam + (L * cb - G * Math.cos(s.gam)) / Math.max(s.V, 5) * dt, -1.56, 1.2);
  // turn rate (pushing over, the arms still steer the way the finger goes; head down, they turn him about his length)
  return Math.abs(L) * Math.sin(bank) * AERO.TURN / (Math.max(s.V, 8) * Math.max(Math.cos(s.gam), 0.25))
    + Math.sin(bank) * 1.5 * smooth(0.9, 1.4, -s.gam);
}

// hands-off flight path from the exit: [[z, y], ...]
export function handsOffPath(startY, zMax) {
  const s = { V: 9, gam: 0.2, cl: 0.5, armed: false, stall: false };
  let y = startY + 0.6, z = 0.4;
  const traj = [[0, y]];
  while (z < zMax) { const dt = 1 / 60; aeroStep(s, 0, 0, dt); z += s.V * Math.cos(s.gam) * dt; y += s.V * Math.sin(s.gam) * dt; traj.push([z, y]); }
  return traj;
}

// Free-flight extension of the course model. V and gam always describe motion
// through the air. Ground-relative velocity is assembled after the force step.
export function freeStep(s, pitch, roll, altitude, dt) {
  const density = 1 - 0.12 * smooth(950, 4250, altitude);
  const indicated = s.V * Math.sqrt(density);
  const control = smooth(9, 42, indicated);
  const bankTarget = roll * (0.62 + 0.47 * control) * (s.stall ? 0.54 : 1);
  const stiffness = 5.2 + 2.1 * control;
  s.rollRate += (stiffness * stiffness * (bankTarget - s.bank) - 1.69 * stiffness * s.rollRate) * dt;
  s.bank = clamp(s.bank + s.rollRate * dt, -1.14, 1.14);
  const bank = s.bank, cb = Math.cos(bank);
  if (indicated > 45) s.armed = true;

  // A bank spends part of the available lift turning. Sustained high loads
  // consume the margin sooner, but short corrections don't trigger a stall.
  s.margin = indicated - AERO.VSTALL * (1 + 0.21 * (1 - cb) * (1 + Math.max(0, pitch)));
  if (s.armed && s.margin < 0) s.stall = true;
  if (s.stall && s.margin > 3 && indicated > AERO.VRECOVER - 3 * Math.max(0, -pitch)) s.stall = false;
  const tuck = dive(pitch), q = AERO.a * indicated * indicated;
  const target = wantedGam(indicated, pitch) - 0.08 * (1 - cb);
  const gain = AERO.KP * (0.88 + 0.12 * control);
  const demand = (G * Math.cos(s.gam) + s.V * gain * (target - s.gam)) / Math.max(q * cb, 0.001);
  const maxCL = Math.min(AERO.CLmax, 4.6 * G / Math.max(q, 0.001));
  const cl = s.stall ? 0.24 : clamp(demand, AERO.CLmin - 0.9 * tuck, maxCL);
  s.cl += (cl - s.cl) * (1 - Math.exp(-dt * (6 + 3 * control)));
  const lift = q * s.cl;
  const drag = q * (cdOf(s.cl) - 0.13 * AERO.CD0 * tuck + 0.017 * (1 - cb)) * (s.stall ? 1.65 : 1);
  s.gload = Math.hypot(lift, drag) / G;
  const v = Math.max(s.V, 5);
  s.V = Math.max(1, s.V - dt * (drag + G * Math.sin(s.gam)));
  s.gam = clamp(s.gam + dt * (lift * cb - G * Math.cos(s.gam)) / v, -1.56, 1.2);
  return Math.sin(bank) * (Math.abs(lift) * AERO.TURN / (v * Math.max(0.25, Math.cos(s.gam)))
    + 1.5 * smooth(0.9, 1.4, -s.gam));
}
