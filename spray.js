import * as THREE from './vendor/three.module.min.js';

// Water thrown up by a foot that cuts the surface at speed: droplets, the curtain of the rooster tail, mist that hangs
// in the air, and the foaming wake that stays behind on the water. It all runs on one clock of its own, so a replay
// can play it in slow motion.
export function createSpray(scene) {
  // ---- droplets and mist: soft round sprites ----
  const N = 2400, pos = new Float32Array(N * 3), dat = new Float32Array(N * 3);          // dat: size (m), opacity, softness
  const parts = Array.from({ length: N }, () => ({}));
  let n = 0;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aDat', new THREE.BufferAttribute(dat, 3).setUsage(THREE.DynamicDrawUsage));
  const uH = { value: 800 };
  const points = new THREE.Points(geo, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { uH },
    vertexShader: `attribute vec3 aDat; uniform float uH; varying vec2 vA;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        float px = aDat.x * projectionMatrix[1][1] * uH * 0.5 / max(0.6, -mv.z);
        // a droplet smaller than two pixels keeps its size and gives up opacity instead (no flicker); right in front of the lens the water thins out
        vA = vec2(aDat.y * min(1.0, px * px / 4.0) * smoothstep(1.0, 5.0, -mv.z), aDat.z);
        gl_PointSize = clamp(px, 2.0, 220.0);
      }`,
    fragmentShader: `varying vec2 vA;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float a = mix(1.0 - smoothstep(0.45, 1.0, d), exp(-d * d * 4.0) * (1.0 - smoothstep(0.75, 1.0, d)), vA.y) * vA.x;
        if (a < 0.004) discard;
        gl_FragColor = vec4(0.93, 0.97, 1.0, a);
      }`,
  }));
  points.frustumCulled = false; points.visible = false; points.renderOrder = 4;
  scene.add(points);
  const rnd = Math.random;
  function emit(x, y, z, vx, vy, vz, life, s0, s1, a, drag, grav, soft = 0) {
    const p = parts[n < N ? n++ : (rnd() * N) | 0];
    p.x = x; p.y = y; p.z = z; p.vx = vx; p.vy = vy; p.vz = vz; p.life = p.max = life; p.s0 = s0; p.s1 = s1; p.a = a; p.drag = drag; p.grav = grav; p.soft = soft; p.floor = y - 0.1;
  }

  // ---- the wake: a ribbon of foam on the surface that widens and breaks up ----
  const M = 320, LIFE = 4.2, nodes = Array.from({ length: M }, () => ({}));
  let head = 0, count = 0, run = 0;
  const wpos = new Float32Array((M + 1) * 6), wdat = new Float32Array((M + 1) * 8), widx = new Uint16Array(M * 6);
  for (let i = 0; i < M; i++) widx.set([i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2], i * 6);
  const wgeo = new THREE.BufferGeometry();
  wgeo.setAttribute('position', new THREE.BufferAttribute(wpos, 3).setUsage(THREE.DynamicDrawUsage));
  wgeo.setAttribute('aW', new THREE.BufferAttribute(wdat, 4).setUsage(THREE.DynamicDrawUsage));       // across (-1..1), along (m), half width (m), age (0..1; 1 at a loose end)
  wgeo.setIndex(new THREE.BufferAttribute(widx, 1));
  const wake = new THREE.Mesh(wgeo, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8,
    vertexShader: `attribute vec4 aW; varying vec4 vW;
      void main() { vW = aW; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `varying vec4 vW;
      float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1.0, 0.0)), f.x), mix(h(i + vec2(0.0, 1.0)), h(i + vec2(1.0, 1.0)), f.x), f.y); }
      void main() {
        float u = abs(vW.x), age = vW.w, b = 1.0 - exp(-age * ${(LIFE * 1.3).toFixed(2)});          // b: how far the foam has broken up
        vec2 q = vec2(vW.y, vW.x * vW.z);                                             // metres along and across
        float foam = vn(q * vec2(0.7, 3.0)) * 0.4 + vn(q * vec2(2.3, 7.0) + 7.0) * 0.35 + vn(q * 12.0 + 3.0) * 0.25;
        // churned white water in the middle that breaks up into patches, and the two arms of the V, which last longer
        float core = exp(-u * u * mix(2.5, 8.0, b)), arms = exp(-pow((u - 0.8) / 0.12, 2.0)) * 0.6 * smoothstep(0.1, 0.5, b);
        float cover = max(core * (1.1 - b), arms);
        float a = smoothstep(0.95 - cover, 1.2 - cover, foam + 0.22) * smoothstep(1.0, 0.88, u);
        a *= pow(1.0 - age, 1.3) * (0.5 + 0.45 * foam);
        if (a < 0.004) discard;
        gl_FragColor = vec4(0.86, 0.93, 0.96, a);
      }`,
  }));
  wake.frustumCulled = false; wake.visible = false; wake.renderOrder = 3;
  scene.add(wake);
  let clock = 0;
  const TIP = {};
  function node(x, y, z, nx, nz, k) {
    const o = nodes[head]; head = (head + 1) % M; count = Math.min(M, count + 1);
    o.x = x; o.y = y; o.z = z; o.nx = nx; o.nz = nz; o.k = k; o.t = clock; o.s = run;
    return o;
  }

  // ---- contact ----
  const C = { on: false, x: 0, z: 0, y: 0, acc: [0, 0, 0], nx: 0, nz: 0, wx: 0, wz: 0, k: 0 };
  // the foot is in the water at (x, y, z), y the surface; it moves with (vx, vz); k is how deep it cuts (0..1); dt the time since the last call
  function touch(x, y, z, vx, vz, k, dt) {
    const V = Math.hypot(vx, vz) || 1, fx = vx / V, fz = vz / V, rx = fz, rz = -fx;
    if (!C.on) {
      // it enters: a crown of water
      C.on = true; C.x = x - vx * dt; C.z = z - vz * dt; C.acc[0] = C.acc[1] = C.acc[2] = 0;
      for (let i = 0; i < 70; i++) {
        const a = rnd() * 6.283, s = 2 + rnd() * 7;
        emit(x, y, z, vx * 0.3 + Math.cos(a) * s, 4 + rnd() * 9, vz * 0.3 + Math.sin(a) * s, 0.6 + rnd() * 0.8, 0.04 + rnd() * 0.07, 0.03, 0.95, 0.7, -9.8);
      }
      for (let i = 0; i < 26; i++) emit(x, y + 0.2, z, vx * 0.2 + (rnd() - 0.5) * 6, 1.5 + rnd() * 3, vz * 0.2 + (rnd() - 0.5) * 6, 1.3 + rnd(), 0.8, 3.4, 0.12, 2.2, -1.0, 1);
      node(x, y, z, rx, rz, 0); C.wx = x; C.wz = z;
    }
    const each = (rate, j, fn) => { C.acc[j] += rate * k * dt; while (C.acc[j] >= 1) { C.acc[j]--; const f = rnd(), sd = rnd() < 0.5 ? -1 : 1; fn(C.x + (x - C.x) * f, C.z + (z - C.z) * f, sd, (1 - f) * dt); } };
    // the water leaves the foot forward and to both sides, nearly as fast as the foot itself, and the still air holds it back:
    // big drops fly far and fall, the fine sheet opens into a V behind the foot, the mist hangs
    each(620, 0, (px, pz, sd, lag) => {
      const f = V * (0.35 + rnd() * 0.55), l = sd * (0.8 + rnd() * rnd() * 11), up = 2 + rnd() * rnd() * 13;
      emit(px + (fx * f + rx * l) * lag, y + up * lag, pz + (fz * f + rz * l) * lag, fx * f + rx * l, up, fz * f + rz * l, 0.45 + rnd() * 0.9, 0.03 + rnd() * rnd() * 0.09, 0.025, 0.95, 1.1, -9.8);
    });
    each(520, 1, (px, pz, sd, lag) => {
      const f = V * (0.55 + rnd() * 0.32), l = sd * (2 + rnd() * 8.5), up = 2.5 + rnd() * 7.5;
      emit(px + (fx * f + rx * l) * lag, y + up * lag, pz + (fz * f + rz * l) * lag, fx * f + rx * l, up, fz * f + rz * l, 0.4 + rnd() * 0.45, 0.14 + rnd() * 0.12, 0.8 + rnd() * 0.5, 0.3, 3.6, -7, 1);
    });
    each(120, 2, (px, pz, sd, lag) => {
      const f = V * (0.3 + rnd() * 0.3), l = sd * (0.5 + rnd() * 3);
      emit(px, y + 0.3, pz, fx * f + rx * l, 1.5 + rnd() * 3.5, fz * f + rz * l, 1.3 + rnd() * 1.4, 0.6 + rnd() * 0.5, 2.8 + rnd() * 1.4, 0.085, 4, -0.8, 1);
    });
    const d = Math.hypot(x - C.wx, z - C.wz);
    if (d > 0.7) { run += d; node(x, y, z, rx, rz, 0.55 + 0.45 * k); C.wx = x; C.wz = z; }
    C.x = x; C.z = z; C.y = y; C.nx = rx; C.nz = rz; C.k = k;
  }
  function release() {
    if (!C.on) return;
    C.on = false;
    node(C.x, C.y, C.z, C.nx, C.nz, 0.55 + 0.45 * C.k); node(C.x, C.y, C.z, C.nx, C.nz, 0);       // the wake ends here
  }
  function clear() { n = 0; count = 0; C.on = false; points.visible = wake.visible = false; }

  // dt: the time that passed for the water (less than real time in slow motion); pxH: height of the picture in pixels
  function update(dt, pxH) {
    clock += dt; uH.value = pxH;
    for (let i = 0; i < n; i++) {
      const p = parts[i];
      p.life -= dt;
      if (p.life <= 0 || (p.y < p.floor && p.vy < 0)) { const q = parts[--n]; parts[n] = p; parts[i--] = q; continue; }
      const dr = Math.exp(-p.drag * dt);
      p.vx *= dr; p.vz *= dr; p.vy = p.vy * dr + p.grav * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      const f = p.life / p.max;
      pos[i * 3] = p.x; pos[i * 3 + 1] = p.y; pos[i * 3 + 2] = p.z;
      dat[i * 3] = p.s1 + (p.s0 - p.s1) * f; dat[i * 3 + 1] = p.a * Math.min(1, f * 2.2); dat[i * 3 + 2] = p.soft;
    }
    points.visible = n > 0;
    if (n) { geo.setDrawRange(0, n); geo.attributes.position.needsUpdate = true; geo.attributes.aDat.needsUpdate = true; }
    // the wake, oldest node first
    while (count > 0 && clock - nodes[(head - count + M) % M].t > LIFE) count--;
    const put = (j, o, w, age) => {
      wpos[j * 6] = o.x - o.nx * w; wpos[j * 6 + 1] = o.y + 0.05; wpos[j * 6 + 2] = o.z - o.nz * w;
      wpos[j * 6 + 3] = o.x + o.nx * w; wpos[j * 6 + 4] = o.y + 0.05; wpos[j * 6 + 5] = o.z + o.nz * w;
      wdat[j * 8] = -1; wdat[j * 8 + 1] = o.s; wdat[j * 8 + 2] = w; wdat[j * 8 + 3] = age;
      wdat[j * 8 + 4] = 1; wdat[j * 8 + 5] = o.s; wdat[j * 8 + 6] = w; wdat[j * 8 + 7] = age;
    };
    for (let j = 0; j < count; j++) {
      const o = nodes[(head - count + j + M) % M], sec = clock - o.t;
      put(j, o, (0.1 + 0.62 * (1 - Math.exp(-sec * 1.3)) + sec * 0.32) * (0.6 + 0.4 * o.k), o.k > 0 ? sec / LIFE : 1);
    }
    let quads = count - 1;
    if (C.on && count > 0) { TIP.x = C.x; TIP.y = C.y; TIP.z = C.z; TIP.nx = C.nx; TIP.nz = C.nz; TIP.s = run + Math.hypot(C.x - C.wx, C.z - C.wz); put(count, TIP, 0.1, 0); quads++; }      // the tip of the wake is at the foot
    wake.visible = quads > 0;
    if (quads > 0) { wgeo.setDrawRange(0, quads * 6); wgeo.attributes.position.needsUpdate = true; wgeo.attributes.aW.needsUpdate = true; }
  }
  return { touch, release, clear, update, get on() { return C.on; }, get live() { return n; } };
}
