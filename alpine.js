import * as THREE from './vendor/three.module.min.js';

// Panoramic camera positions in local map coordinates. The menu uses the live
// pilot, terrain and lighting. Only the model moves here, never the simulation.
const shots = {
  jungfrau:   [1300, 3990, 2230, 0.49, 'Berner Oberland', 'Lauterbrunnen'],
  engadin:    [1160, 2410, 920, -1.89, 'Graubünden', 'Zuoz'],
  walensee:   [-4720, 1170, -440, 1.86, 'Churfirsten', 'The Crack'],
  dixence:    [-130, 2850, -1070, 0.05, 'Wallis', 'Lac des Dix'],
  matterhorn: [-3290, 4030, 3160, -1.15, 'Wallis', 'Zermatt'],
  landwasser: [245, 1250, -212, -0.86, 'Graubünden', 'Filisur'],
  saentis:    [300, 2050, 520, -1.10, 'Alpstein', 'Äscher'],
  zuerich:    [80, 680, 1020, -3.01, 'Zürichsee', 'Altstadt'],
};

export function panorama(id, camera, flier, ground, t) {
  const [x, y, z, h] = shots[id];
  const portrait = camera.aspect < 0.93, a = h + 0.105 * Math.sin(t * 0.12);
  const {rig, pivot} = flier;
  const drift = 78 * Math.sin(t * 0.085);
  const px = x + drift * Math.cos(h), pz = z - drift * Math.sin(h);
  const bank = 0.66 + 0.095 * Math.cos(t * 0.47);
  rig.position.set(px, Math.max(y, ground(px, pz) + 90) + 6 * Math.sin(t * 0.19), pz);
  rig.rotation.set(0, a - 0.73 + 0.11 * Math.sin(t * 0.28), 0);
  pivot.position.set(0, 0, 0);
  pivot.rotation.set(0.19, 0, bank, 'YXZ');
  flier.fly({sweep: 0.08, legSpread: 0.21, turn: bank, steer: bank, pin: 0,
    flutter: 0.009, flail: 0, speed: 1, t, dip: 0, dipLeg: 0});
  const back = portrait ? Math.max(7.3, 5.5 / camera.aspect) : Math.max(5.35, 9.7 / camera.aspect);
  camera.position.copy(rig.position);
  camera.position.x -= Math.sin(a) * back;
  camera.position.z -= Math.cos(a) * back;
  camera.position.y += back * (0.133 + 0.016 * Math.sin(t * 0.35));
  camera.lookAt(rig.position);
  camera.fov = portrait ? 59 : 47;
  // Off-axis lens leaves the valley visible next to the suit.
  camera.updateProjectionMatrix();
  camera.projectionMatrix.elements[8] = portrait ? -0.13 : -0.49;
  camera.projectionMatrix.elements[9] = portrait ? -0.43 : -0.025;
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}

const lights = [
  { name: 'Alpenglühen', sun: '#ffa050', sky: '#235392', horizon: '#ff9e69', ambient: '#adc5fd', power: 4.5, haze: 0.000049, high: 0.086, fill: 0.29, direct: 0.94 },
  { name: 'Mittag', sun: '#fff0d6', sky: '#2c6ac6', horizon: '#bcd3e8', ambient: '#b3d0f5', power: 3.4, haze: 0.000042, high: 1, fill: 0.44, direct: 0.66 },
  { name: 'Blaue Stunde', sun: '#ff9c91', sky: '#102251', horizon: '#bc98bf', ambient: '#779ded', power: 2.5, haze: 0.000063, high: 0.07, fill: 0.18, direct: 0.96 },
];

export function lighting(id, scene, camera, sun, hemi, offset, direction, world) {
  let index = 0;
  try { index = Number(localStorage.getItem('eden-light')) || 0; } catch {}
  function set(i) {
    index = lights[i] ? i : 0;
    const v = lights[index], sky = camera.userData.sky.material.uniforms;
    const a = shots[id][3] + 0.32;
    if (index === 1) offset.set(170, 340, 230);
    else offset.set(Math.sin(a), v.high, Math.cos(a)).normalize().multiplyScalar(445);
    direction.copy(offset).normalize();
    world.sunDir.copy(direction);
    sun.color.set(v.sun); sun.intensity = v.power;
    hemi.color.set(v.ambient);
    scene.fog.color.set(v.horizon); scene.fog.density = v.haze;
    sky.uSun.value.copy(direction); sky.uSunCol.value.copy(sun.color);
    sky.uHor.value.copy(scene.fog.color); sky.uTop.value.set(v.sky);
    world.T.setSky(direction, sun.color, sky.uTop.value, scene.fog.color);
    world.T.setShade(v.fill, v.direct);
    document.getElementById('lightName').textContent = v.name;
    document.getElementById('light').disabled = false;
  }
  set(index);
  document.getElementById('light').onclick = () => {
    set((index + 1) % lights.length);
    try { localStorage.setItem('eden-light', index); } catch {}
  };
}

export function locationLabel(id) { return shots[id].slice(4).join('  /  '); }

// Short-lived condensation at the wingtips. Positions are sampled in world
// space, so each curve follows the actual roll and turn, including in replays.
export function vortices(scene, flier) {
  const count = 24, interval = 1 / 65;
  const hand = new THREE.Vector3(), side = new THREE.Vector3(), ray = new THREE.Vector3();
  const strips = [0, 1].map(() => {
    const geo = new THREE.BufferGeometry(), pos = new THREE.BufferAttribute(new Float32Array(count * 6), 3);
    const colors = [], indices = [];
    for (let k = 0; k < count; k++) {
      const alpha = (1 - k / (count - 1)) ** 2;
      for (let i = 0; i < 2; i++) colors.push(0.84, 0.94, 1, alpha);
      const j = 2 * k;
      if (k) indices.push(j-2, j-1, j, j, j-1, j+1);
    }
    geo.setIndex(indices); geo.setAttribute('position', pos);
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      transparent: true, vertexColors: true, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending
    }));
    mesh.frustumCulled = false; mesh.visible = false; scene.add(mesh);
    return { mesh, pos, path: Array.from({length: count}, () => new THREE.Vector3()) };
  });
  let timer = 0, length = 0;
  return (dt, camera, intensity) => {
    if (intensity <= 0) { length = timer = 0; for (const s of strips) s.mesh.visible = false; return; }
    timer += dt;
    const ticks = Math.min(count - 1, Math.floor(timer / interval));
    timer %= interval;
    flier.rig.updateMatrixWorld();
    for (let i = 0; i < 2; i++) {
      const {mesh, pos, path} = strips[i];
      flier.hand(i, hand).applyMatrix4(flier.rig.matrixWorld);
      if (!length || path[0].distanceTo(hand) > 12) for (const v of path) v.copy(hand);
      if (ticks) {
        for (let k = count - 1; k >= ticks; k--) path[k].copy(path[k - ticks]);
        for (let k = 1; k < ticks; k++) path[k].lerpVectors(hand, path[ticks], k / ticks);
      }
      path[0].copy(hand);
      for (let k = 0; k < count; k++) {
        const p = path[k];
        side.subVectors(path[Math.max(0,k-1)], path[Math.min(count-1,k+1)])
          .cross(ray.subVectors(camera.position, p)).normalize().multiplyScalar(0.009 + k * 0.0017);
        pos.setXYZ(k*2, p.x-side.x, p.y-side.y, p.z-side.z);
        pos.setXYZ(k*2+1, p.x+side.x, p.y+side.y, p.z+side.z);
      }
      pos.needsUpdate = true; mesh.visible = true; mesh.material.opacity = 0.38 * intensity;
    }
    length = Math.min(count, length + ticks);
  };
}

// Layered banks of windblown mist. The centres are anchored in world space
// and the noise texture is shared with the terrain shader. One draw call.
export function valleyMist(scene, camera, world, id) {
  const count = 96, pos = [], uv = [], seed = [], idx = [];
  let state = 23456;
  const random = () => ((state = (state * 16807) % 2147483647) / 2147483647);
  const [x,y,z,h] = shots[id];
  for (let i=0; i<count; i++) {
    const local = i < 24;
    const offset = (random()-0.5) * 7600, range = 1600 + random()*4300;
    const px = local ? x + Math.sin(h)*range + Math.cos(h)*offset : (random()-0.5)*16000;
    const pz = local ? z + Math.cos(h)*range - Math.sin(h)*offset : (random()-0.5)*16000;
    const py = local ? y - 120 - random()*740 : world.coarseH(px,pz) + 100 + random()*500;
    const w = 620 + random()*1600, thickness = 80+random()*210, phase = random()*10;
    for (const [u,v] of [[0,0],[1,0],[1,1],[0,1]]) {
      pos.push(px,py,pz); uv.push(u,v); seed.push(w,thickness,phase);
    }
    const j=4*i; idx.push(j,j+1,j+2,j,j+2,j+3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos,3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv,2));
  geometry.setAttribute('bank', new THREE.Float32BufferAttribute(seed,3));
  geometry.setIndex(idx);
  const sky = camera.userData.sky.material.uniforms;
  const material = new THREE.ShaderMaterial({
    uniforms:{noiseMap:{value:world.T.noise}, sun:sky.uSun, tint:sky.uSunCol, timer:sky.uTime},
    transparent:true, depthWrite:false,
    vertexShader:`
      attribute vec3 bank;
      uniform float timer;
      varying vec2 vUv;
      varying vec3 data;
      uniform vec3 sun;
      void main() {
        vUv = uv;
        vec3 p = position + vec3(180.*sin(timer*0.027+bank.z),0.,0.);
        vec4 q = viewMatrix * vec4(p,1.);
        float d = length(q.xyz);
        vec3 right = normalize(vec3(viewMatrix[0][0],0.,viewMatrix[2][0])+vec3(0.00001));
        p += right * (uv.x-.5)*bank.x;
        p.y += (uv.y-.5)*bank.y;
        data = vec3(bank.z, smoothstep(800.,2100.,d)*(1.-smoothstep(7200.,13500.,d)),dot(normalize(position-cameraPosition),sun));
        gl_Position = projectionMatrix*viewMatrix*vec4(p,1.);
      }`,
    fragmentShader:`
      uniform sampler2D noiseMap;
      uniform vec3 tint;
      uniform float timer;
      varying vec2 vUv;
      varying vec3 data;
      void main(){
        vec2 p = vUv*2.-1.;
        float edge = max(0.,1.-dot(p,p));
        vec2 q = vUv*vec2(.48,.14)+data.x;
        float n = texture2D(noiseMap,q-vec2(timer*.001,0.)).r;
        float fine = texture2D(noiseMap,q*3.15+timer*.0006).g;
        float opacity = smoothstep(.17,.67,n*.66+fine*.34)*edge*edge*data.y;
        vec3 c = mix(vec3(.38,.50,.65),tint*1.8,clamp(.32+.35*p.y+.46*pow(max(0.,data.z),5.),0.,1.));
        gl_FragColor=vec4(c,opacity*.44);
      }`
  });
  const mist = new THREE.Mesh(geometry,material);
  mist.frustumCulled = false; mist.renderOrder = -4; scene.add(mist);
  return mist;
}

// Two independent wind layers. Pressure builds under the suit on a fast
// low pass, while the high frequencies shift across the stereo field.
export function pressureSound(ac, master, buffer) {
  const layers = [-1,1].map(sign => {
    const src = ac.createBufferSource(), filter = ac.createBiquadFilter(), gain = ac.createGain();
    src.buffer = buffer; src.loop = true; filter.type = 'bandpass'; gain.gain.value = 0;
    const pan = ac.createStereoPanner(); pan.pan.value = sign * 0.82;
    src.connect(filter).connect(gain).connect(pan).connect(master);
    src.start(0,sign>0 ? 0.87 : 0.15);
    return {src, filter, gain, sign};
  });
  return (v, roll, near) => {
    const t=ac.currentTime, k = Math.min(1, v/82);
    for (const {src,filter,gain,sign} of layers) {
      src.playbackRate.setTargetAtTime(.69 + k*.68 + sign*roll*.09,t,.13);
      filter.frequency.setTargetAtTime(110 + k*280 + 360*near + sign*roll*80,t,.09);
      gain.gain.setTargetAtTime(k*k*(.095+near*.19)*(1+sign*roll*.38),t,.12);
    }
  };
}
