import * as THREE from './vendor/three.module.min.js';

// Small post-processing pipeline:
// scene -> HDR target (MSAA) -> bright pass + blur (bloom, quarter res) -> composite
// composite: speed blur towards the screen edges, bloom, exposure, ACES, grading, vignette, sRGB.
const FS_VERT = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

export function createPost(renderer) {
  const hdr = { type: THREE.HalfFloatType, colorSpace: THREE.LinearSRGBColorSpace };
  const sceneRT = new THREE.WebGLRenderTarget(1, 1, { ...hdr, samples: 4 });
  const bloomA = new THREE.WebGLRenderTarget(1, 1, hdr);
  const bloomB = new THREE.WebGLRenderTarget(1, 1, hdr);
  const quadScene = new THREE.Scene();
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), null);
  quad.frustumCulled = false;
  quadScene.add(quad);

  const bright = new THREE.ShaderMaterial({
    uniforms: { tSrc: { value: null }, uThreshold: { value: 1.0 } },
    vertexShader: FS_VERT,
    fragmentShader: `uniform sampler2D tSrc; uniform float uThreshold; varying vec2 vUv;
      void main() { vec3 c = texture2D(tSrc, vUv).rgb; float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        if (!(l >= 0.0 && l < 1.0e5)) c = vec3(0.0);          // one broken pixel must not be smeared into a glowing block
        gl_FragColor = vec4(c * smoothstep(uThreshold, uThreshold * 1.8, l), 1.0); }`,
    depthTest: false, depthWrite: false,
  });
  const blur = new THREE.ShaderMaterial({
    uniforms: { tSrc: { value: null }, uDir: { value: new THREE.Vector2() } },
    vertexShader: FS_VERT,
    fragmentShader: `uniform sampler2D tSrc; uniform vec2 uDir; varying vec2 vUv;
      void main() {
        vec3 c = texture2D(tSrc, vUv).rgb * 0.227;
        c += (texture2D(tSrc, vUv + uDir * 1.385).rgb + texture2D(tSrc, vUv - uDir * 1.385).rgb) * 0.316;
        c += (texture2D(tSrc, vUv + uDir * 3.231).rgb + texture2D(tSrc, vUv - uDir * 3.231).rgb) * 0.070;
        gl_FragColor = vec4(c, 1.0); }`,
    depthTest: false, depthWrite: false,
  });
  const composite = new THREE.ShaderMaterial({
    uniforms: {
      tScene: { value: null }, tBloom: { value: null },
      uBlur: { value: 0 }, uCenter: { value: new THREE.Vector2(0.5, 0.45) },
      uExposure: { value: 1.0 }, uTime: { value: 0 }, uAspect: { value: 1 },
    },
    vertexShader: FS_VERT,
    fragmentShader: `
      uniform sampler2D tScene, tBloom; uniform float uBlur, uExposure, uTime, uAspect; uniform vec2 uCenter; varying vec2 vUv;
      vec3 aces(vec3 x) { const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14; return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0); }
      vec3 toSRGB(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
      float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      void main() {
        vec2 d = vUv - uCenter;
        d.x *= uAspect;
        float r = length(d);
        // speed blur: nothing around the flier, streaks towards the edges
        float amt = uBlur * smoothstep(0.12, 0.75, r) * 0.085;
        vec2 dir = (vUv - uCenter) * amt;
        float j = hash(vUv * 731.0 + uTime) * 0.6;
        vec3 col;
        if (amt < 0.001) col = texture2D(tScene,vUv).rgb;
        else {
          col = vec3(0.0);
          for (int i = 0; i < 8; i++) { float t = (float(i) + j) / 8.0; col += texture2D(tScene, vUv - dir * t).rgb; }
          col /= 8.0;
        }
        col += texture2D(tBloom, vUv).rgb * 0.35;
        col *= uExposure;
        col = aces(col);
        // grading: a little more contrast and saturation, warm highlights, cool shadows
        float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col = mix(vec3(l), col, 1.12);
        col = col * col * (3.0 - 2.0 * col) * 0.25 + col * 0.75;
        col += vec3(0.018, 0.010, -0.012) * smoothstep(0.4, 1.0, l) + vec3(-0.008, 0.0, 0.016) * (1.0 - smoothstep(0.0, 0.35, l));
        // vignette
        vec2 v = vUv - 0.5; col *= 1.0 - dot(v, v) * 0.55;
        col = toSRGB(clamp(col, 0.0, 1.0));
        col += (hash(vUv * 1024.0 + uTime * 7.0) - 0.5) / 255.0;
        gl_FragColor = vec4(col, 1.0);
      }`,
    depthTest: false, depthWrite: false,
  });

  let W = 1, H = 1;
  function setSize(w, h, dpr) {
    W = Math.max(1, Math.round(w * dpr)); H = Math.max(1, Math.round(h * dpr));
    sceneRT.setSize(W, H);
    bloomA.setSize(W >> 2, H >> 2); bloomB.setSize(W >> 2, H >> 2);
    composite.uniforms.uAspect.value = w / h;
  }
  function pass(mat, target) { quad.material = mat; renderer.setRenderTarget(target); renderer.render(quadScene, quadCam); }

  function render(scene, camera, opts) {
    renderer.setRenderTarget(sceneRT);
    renderer.render(scene, camera);
    bright.uniforms.tSrc.value = sceneRT.texture; pass(bright, bloomA);
    blur.uniforms.tSrc.value = bloomA.texture; blur.uniforms.uDir.value.set(1 / bloomA.width, 0); pass(blur, bloomB);
    blur.uniforms.tSrc.value = bloomB.texture; blur.uniforms.uDir.value.set(0, 1 / bloomA.height); pass(blur, bloomA);
    const u = composite.uniforms;
    u.tScene.value = sceneRT.texture; u.tBloom.value = bloomA.texture;
    u.uBlur.value = opts.blur; u.uTime.value = opts.time; u.uExposure.value = opts.exposure ?? 1;
    if (opts.center) u.uCenter.value.copy(opts.center);
    pass(composite, null);
  }
  return { setSize, render };
}
