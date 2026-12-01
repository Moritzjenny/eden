import * as THREE from './vendor/three.module.min.js';

// Dense grass around the camera, fully on the GPU.
// A fixed patch of clumps is wrapped around the camera (toroidally); each clump reads the
// terrain height from a float texture and its colour/density from an RGBA texture.
export function createGrass({ heights, nx, nz, x0, z0, cs, colorMask, count = 30000, patch = 150 }) {
  // height texture (manual bilinear in the shader: float textures may not filter linearly on phones)
  const hTex = new THREE.DataTexture(heights, nx + 1, nz + 1, THREE.RedFormat, THREE.FloatType);
  hTex.minFilter = hTex.magFilter = THREE.NearestFilter;
  hTex.needsUpdate = true;
  const cTex = new THREE.DataTexture(colorMask, nx + 1, nz + 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  cTex.minFilter = cTex.magFilter = THREE.LinearFilter;
  cTex.colorSpace = THREE.SRGBColorSpace;
  cTex.needsUpdate = true;

  // one clump = 4 bent blades, 3 triangles each
  const pos = [], col = [];
  const blade = (ang, lean, w, h, off) => {
    const ca = Math.cos(ang), sa = Math.sin(ang);
    // build in local (u across, y up, bend along lean dir) then rotate around Y
    const pts = [[-w, 0], [w, 0], [-w * 0.6, h * 0.45], [w * 0.6, h * 0.45], [0, h]];
    const out = pts.map(([u, y]) => {
      const bend = lean * (y / h) * (y / h) * h;
      const lx = u, lz = bend;
      return [lx * ca - lz * sa + off[0], y, lx * sa + lz * ca + off[1], y / h];
    });
    for (const [a, b, c] of [[0, 1, 2], [2, 1, 3], [2, 3, 4]]) for (const k of [a, b, c]) { pos.push(out[k][0], out[k][1], out[k][2]); col.push(out[k][3]); }
  };
  for (let i = 0; i < 3; i++) blade(i * 1.7 + Math.random() * 0.6, 0.25 + Math.random() * 0.25, 0.07, 0.75 + Math.random() * 0.5, [Math.random() * 0.4 - 0.2, Math.random() * 0.4 - 0.2]);
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aT', new THREE.Float32BufferAttribute(col, 1));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  const inst = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    inst[i * 4] = Math.random() * patch; inst[i * 4 + 1] = Math.random() * patch;
    inst[i * 4 + 2] = Math.random() * Math.PI * 2; inst[i * 4 + 3] = Math.random();
  }
  g.setAttribute('aInst', new THREE.InstancedBufferAttribute(inst, 4));
  g.instanceCount = count;

  const uniforms = {
    uCenter: { value: new THREE.Vector2() }, uTime: { value: 0 },
    tH: { value: hTex }, tC: { value: cTex },
    uGrid: { value: new THREE.Vector4(x0, z0, cs, 0) }, uSize: { value: new THREE.Vector2(nx + 1, nz + 1) }, uPatch: { value: patch },
  };
  const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
      attribute float aT; attribute vec4 aInst;
      uniform vec2 uCenter, uSize; uniform vec4 uGrid; uniform float uTime, uPatch;
      uniform sampler2D tH, tC;
      varying vec3 vGrass; varying float vT;
      float hAt(vec2 g) { return texture2D(tH, (g + 0.5) / uSize).r; }
      float heightAt(vec2 w) {
        vec2 g = clamp((w - uGrid.xy) / uGrid.z, vec2(0.0), uSize - 2.0);
        vec2 i = floor(g), f = g - i;
        float h00 = hAt(i), h10 = hAt(i + vec2(1.0, 0.0)), h01 = hAt(i + vec2(0.0, 1.0)), h11 = hAt(i + vec2(1.0, 1.0));
        return f.x + f.y <= 1.0 ? h00 + (h10 - h00) * f.x + (h01 - h00) * f.y : h11 + (h01 - h11) * (1.0 - f.x) + (h10 - h11) * (1.0 - f.y);
      }`)
      .replace('#include <begin_vertex>', `
      vec2 o = aInst.xy;
      vec2 w = o + uPatch * floor((uCenter - o) / uPatch + 0.5);
      vec4 cm = texture2D(tC, ((w - uGrid.xy) / uGrid.z + 0.5) / uSize);
      float dist = length(w - uCenter);
      float s = (0.7 + aInst.w * 0.8) * smoothstep(0.25, 0.6, cm.a) * (1.0 - smoothstep(uPatch * 0.32, uPatch * 0.5, dist));
      float ca = cos(aInst.z), sa = sin(aInst.z);
      vec3 p = position * s;
      p.xz = vec2(p.x * ca - p.z * sa, p.x * sa + p.z * ca);
      float wind = sin(uTime * 2.2 + w.x * 0.13 + w.y * 0.07) * 0.5 + sin(uTime * 3.7 + w.x * 0.31) * 0.25;
      p.xz += vec2(0.35, 0.2) * wind * aT * aT * s;
      vec3 transformed = vec3(w.x + p.x, heightAt(w) - 0.05 + p.y, w.y + p.z);
      vGrass = cm.rgb * (0.85 + aInst.w * 0.3); vT = aT;`)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);');
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n  normal = normalize(vNormal);');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vGrass; varying float vT;')
      .replace('#include <color_fragment>', `#include <color_fragment>
      vec3 gc = vGrass * mix(0.45, 1.2, vT);
      float lg = dot(gc, vec3(0.299, 0.587, 0.114));
      diffuseColor.rgb = mix(vec3(lg), gc, 0.85) * vec3(0.86, 1.0, 0.8);`);
  };
  mat.customProgramCacheKey = () => 'grass';
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  return {
    mesh,
    update(cx, cz, time) { uniforms.uCenter.value.set(cx, cz); uniforms.uTime.value = time; },
  };
}
