import { clamp, smooth } from './util.js';

export const skies = [
  { name: 'Alpin', speed: 3.6, gust: 1 },
  { name: 'Föhn', speed: 7.8, gust: 2.2 },
  { name: 'Windstill', speed: 0, gust: 0 },
  { name: 'Klassik', speed: 0, gust: 0, classic: true },
];

// The wind points downwind. Local x is east, z is south. Use the same
// repeatable air mass for the pilot and the windsocks, independent of FPS.
const bearings = { jungfrau: -2.28, engadin: -1.85, walensee: 0.43, dixence: 2.8,
  matterhorn: 2.06, landwasser: -0.55, saentis: 0.88, zuerich: -2.35 };

export function airAt(out, id, sky, x, y, z, t, ground) {
  if (!sky.speed) { out.x = out.y = out.z = 0; return; }
  const agl = Math.max(0, y - ground(x, z));
  const a = Math.sin(t * 0.7 + x / 130 - z / 217), b = Math.sin(t * 0.31 + z / 340);
  const direction = bearings[id] + 0.19 * b + 0.08 * a;
  const dx = Math.sin(direction), dz = Math.cos(direction);
  const strength = (sky.speed + sky.gust * (0.54 * a + 0.66 * b)) * (0.48 + 0.52 * smooth(0, 240, agl));
  out.x = strength * dx; out.z = strength * dz;

  // Sample the slope along the wind instead of using a random vertical kick.
  const slope = (ground(x + 42 * dx, z + 42 * dz) - ground(x - 42 * dx, z - 42 * dz)) / 84;
  const ridge = clamp(slope, -0.5, 0.85) * (1 - smooth(90, 510, agl));
  const convection = smooth(0.44, 0.96, Math.sin(x / 187 + t * 0.018) * Math.cos(z / 168 - t * 0.024));
  out.y = smooth(3, 45, agl) * (strength * ridge * 0.68 + sky.gust * (1.5 * convection + 0.27 * a - 0.18));
}

// Small motions around the centre are precise. The outer edge still gives
// full dive and flare authority. Keyboard taps ramp, touch already is analog.
export function stickAxis(v) {
  const x = clamp((Math.abs(v) - 0.045) / 0.955, 0, 1);
  return Math.sign(v) * x * (0.58 + 0.42 * x);
}

export function keyAxis(previous, target, dt) {
  const rate = !target ? 9 : previous * target < 0 ? 12 : 5.8;
  return previous + clamp(target - previous, -dt * rate, dt * rate);
}
