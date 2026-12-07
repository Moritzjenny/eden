// A rag doll for the crash: seventeen points held together by sticks (Verlet integration), thrown at the terrain.
// Pure numbers, no rendering: flier.js reads the points back into the joints of the pilot.
// Points: pelvis, chest, head, then pairs (right, left) of shoulders, elbows, hands, hips, knees, feet, then belly and back.

export const RAG_N = 17;
const PELVIS = 0, CHEST = 1, HEAD = 2, SH = 3, EL = 5, HAND = 7, HIP = 9, KNEE = 11, FOOT = 13, BELLY = 15, BACK = 16;
const H = 1 / 120, GRAV = 9.81;

// rest: the points in the flying pose (metres), 3 numbers each
export function createRagdoll(rest) {
  const N = RAG_N, p = new Float32Array(N * 3), q = new Float32Array(N * 3);
  const dist = (i, j) => Math.hypot(rest[i * 3] - rest[j * 3], rest[i * 3 + 1] - rest[j * 3 + 1], rest[i * 3 + 2] - rest[j * 3 + 2]);
  // inverse masses (trunk heavy, hands and feet light) and the size of each point for the ground
  const w = new Float32Array(N).fill(1), r = new Float32Array(N).fill(0.1);
  for (const i of [PELVIS, CHEST, BELLY, BACK]) w[i] = 0.3;
  for (const k of [0, 1]) { w[SH + k] = 0.5; w[HIP + k] = 0.45; w[KNEE + k] = 0.8; w[HAND + k] = 1.5; w[FOOT + k] = 1.3; r[SH + k] = 0.15; r[HIP + k] = 0.19; r[KNEE + k] = 0.12; }
  w[HEAD] = 0.7; r[HEAD] = 0.2; r[PELVIS] = 0.2; r[CHEST] = 0.22; r[BELLY] = 0.07; r[BACK] = 0.09;

  // sticks: [i, j, length, kind, stiffness]; kind 0 = fixed, 1 = no longer than (the fabric of the suit), 2 = no shorter than (the joints only fold so far)
  const sticks = [];
  const stick = (i, j, kind = 0, k = 1, f = 1) => sticks.push([i, j, dist(i, j) * f, kind, k]);
  const min = (i, j, len) => sticks.push([i, j, len, 2, 0.6]);
  const trunk = [PELVIS, CHEST, SH, SH + 1, HIP, HIP + 1, BELLY, BACK];
  for (let a = 0; a < trunk.length; a++) for (let b = a + 1; b < trunk.length; b++) stick(trunk[a], trunk[b]);
  stick(HEAD, CHEST); stick(HEAD, SH, 0, 0.35); stick(HEAD, SH + 1, 0, 0.35); stick(HEAD, BACK, 0, 0.2); stick(HEAD, BELLY, 0, 0.2);
  for (const k of [0, 1]) {
    stick(SH + k, EL + k); stick(EL + k, HAND + k); stick(HIP + k, KNEE + k); stick(KNEE + k, FOOT + k);
    stick(HAND + k, KNEE + k, 1, 0.5, 1.03); stick(EL + k, HIP + k, 1, 0.5, 1.05);                 // the arm wing
    min(FOOT + k, HIP + k, dist(FOOT + k, HIP + k) * 0.5); min(KNEE + k, CHEST, dist(KNEE + k, CHEST) * 0.5);
    min(HAND + k, SH + k, dist(HAND + k, SH + k) * 0.4); min(HAND + k, CHEST, 0.3); min(EL + k, BELLY, 0.26); min(HAND + k, HEAD, 0.3);
    min(FOOT + k, PELVIS, 0.45); min(KNEE + k, BELLY, 0.3);
  }
  stick(FOOT, FOOT + 1, 1, 0.5, 1.15); stick(KNEE, KNEE + 1, 1, 0.5, 1.2);                        // the leg wing
  min(KNEE, KNEE + 1, 0.2); min(FOOT, FOOT + 1, 0.18);

  const R = { p, q, r, active: false, asleep: false, hit: 0, t: 0, cx: 0, cy: 0, cz: 0, speed: 0 };
  let acc = 0, still = 0;
  const cyl = [];                       // upright obstacles: [x, z, radius, top]

  // pts: where the points are now; (vx, vy, vz): their common velocity; (wx, wy, wz): spin about the chest
  R.start = (pts, vx, vy, vz, wx = 0, wy = 0, wz = 0, obstacles = []) => {
    p.set(pts); cyl.length = 0; cyl.push(...obstacles);
    const ox = p[CHEST * 3], oy = p[CHEST * 3 + 1], oz = p[CHEST * 3 + 2];
    for (let i = 0; i < N; i++) {
      const x = p[i * 3] - ox, y = p[i * 3 + 1] - oy, z = p[i * 3 + 2] - oz;
      q[i * 3] = p[i * 3] - (vx + wy * z - wz * y) * H;
      q[i * 3 + 1] = p[i * 3 + 1] - (vy + wz * x - wx * z) * H;
      q[i * 3 + 2] = p[i * 3 + 2] - (vz + wx * y - wy * x) * H;
    }
    R.active = true; R.asleep = false; R.t = 0; acc = 0; still = 0; R.hit = 0;
    centre();
  };
  function centre() {
    R.cx = (p[0] + p[3]) / 2; R.cy = (p[1] + p[4]) / 2; R.cz = (p[2] + p[5]) / 2;
  }
  // ground(x, z): height of the terrain; soft: 0..1, how much the ground gives (water = 1)
  function sub(ground, soft) {
    const drag = 1 - 0.25 * H;
    for (let i = 0; i < N * 3; i += 3) {
      const vx = (p[i] - q[i]) * drag, vy = (p[i + 1] - q[i + 1]) * drag, vz = (p[i + 2] - q[i + 2]) * drag;
      q[i] = p[i]; q[i + 1] = p[i + 1]; q[i + 2] = p[i + 2];
      p[i] += vx; p[i + 1] += vy - GRAV * H * H; p[i + 2] += vz;
    }
    for (let it = 0; it < 5; it++) for (const [i, j, L, kind, k] of sticks) {
      const a = i * 3, b = j * 3, dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], dz = p[b + 2] - p[a + 2];
      const d = Math.hypot(dx, dy, dz) || 1e-6;
      if ((kind === 1 && d <= L) || (kind === 2 && d >= L)) continue;
      const f = (d - L) / d * k / (w[i] + w[j]), fa = f * w[i], fb = f * w[j];
      p[a] += dx * fa; p[a + 1] += dy * fa; p[a + 2] += dz * fa;
      p[b] -= dx * fb; p[b + 1] -= dy * fb; p[b + 2] -= dz * fb;
    }
    // the slope under the body
    centre();
    let nx = ground(R.cx - 1, R.cz) - ground(R.cx + 1, R.cz), ny = 2, nz = ground(R.cx, R.cz - 1) - ground(R.cx, R.cz + 1);
    const nl = Math.hypot(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;
    const e = 0.22 * (1 - soft), mu = 0.85 + soft, plough = (2.2 + soft * 9) * H;
    for (let i = 0; i < N; i++) {
      const a = i * 3;
      for (const c of cyl) {
        const dx = p[a] - c[0], dz = p[a + 2] - c[1], d = Math.hypot(dx, dz), rr = c[2] + r[i];
        if (d < rr && p[a + 1] < c[3]) {
          const k = (rr - d) / (d || 1); p[a] += dx * k; p[a + 2] += dz * k;
          q[a] = p[a] - (p[a] - q[a]) * 0.5; q[a + 2] = p[a + 2] - (p[a + 2] - q[a + 2]) * 0.5;       // bark is rough
        }
      }
      const gy = ground(p[a], p[a + 2]) + r[i];
      if (p[a + 1] >= gy) continue;
      let vx = p[a] - q[a], vy = p[a + 1] - q[a + 1], vz = p[a + 2] - q[a + 2];
      const d = (gy - p[a + 1]) * ny;
      p[a] += nx * d; p[a + 1] += ny * d; p[a + 2] += nz * d;
      const vn = vx * nx + vy * ny + vz * nz;
      let tx = vx - vn * nx, ty = vy - vn * ny, tz = vz - vn * nz;
      let out = vn;
      if (vn < 0) {
        const j = -(1 + e) * vn, tl = Math.hypot(tx, ty, tz) || 1e-9;
        const keep = Math.max(0, 1 - mu * j / tl) * (1 - plough);
        tx *= keep; ty *= keep; tz *= keep; out = -e * vn;
        R.hit = Math.max(R.hit, -vn / H);
      } else { tx *= 1 - plough; ty *= 1 - plough; tz *= 1 - plough; }
      q[a] = p[a] - (tx + out * nx); q[a + 1] = p[a + 1] - (ty + out * ny); q[a + 2] = p[a + 2] - (tz + out * nz);
    }
  }
  // returns the hardest hit on the ground during this step (m/s), 0 if none
  R.step = (dt, ground, soft = 0) => {
    R.hit = 0;
    if (!R.active || R.asleep) return 0;
    acc += Math.min(dt, 0.1); R.t += dt;
    const ox = R.cx, oy = R.cy, oz = R.cz;
    let n = 0;
    while (acc >= H) { sub(ground, soft); acc -= H; n++; }
    if (n) {
      R.speed = Math.hypot(R.cx - ox, R.cy - oy, R.cz - oz) / (n * H);
      let m = 0; for (let i = 0; i < N * 3; i++) m = Math.max(m, Math.abs(p[i] - q[i]));
      still = m / H < 0.35 ? still + n * H : 0;
      if (still > 0.6) R.asleep = true;
    }
    return R.hit;
  };
  R.stop = () => { R.active = false; };
  return R;
}
