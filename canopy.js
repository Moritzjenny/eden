import * as THREE from './vendor/three.module.min.js';
import { SHOULDER_Y } from './flier.js';
import { CELLS, LINE_LENGTH } from './chute.js';

// Ram-air canopy: the seven-cell wing wingsuit and BASE pilots fly. Like the pilot it is 1.65 x life size.
// Frame: origin where the risers leave the shoulders, y up along the lines, z ahead, x to the pilot's left.
//
// How it is built (as the real thing):
//  - top and bottom skin, joined by ribs. Every second rib carries lines (A, B, C, D from nose to tail), the ones between
//    only hold the shape: a cell is two half cells. The nose is open, ram air keeps the wing in shape.
//  - the A and B lines of a rib join into one line to the front riser, C and D into one to the rear riser (cascades).
//    The brake lines fan out to the outer trailing edge and run through a ring on the rear riser to the toggles.
//  - stabilisers hang from the end ribs. The slider, a cloth with a grommet in each corner, sits on the four line groups.
//  - the pilot chute on its bridle pulled it all out; afterwards it trails behind the top skin.
// How it opens: pilot chute and bridle lift the packed wing off the back until the lines are tight, the cloth comes out as a
// streamer, the middle cells catch air first (the snivel), and while the wing spreads it pushes the slider down the lines.
// The brakes are set until the pilot takes the toggles, so the wing does not surge.
// In a turn the pulled side's trailing edge comes down; the wing banks to that side and dives, the pilot swings out late
// (that pendulum is animated by the game: swingX / swingZ).

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

const SPAN = 11.6, CHORD = 4.9, THICK = 0.66, ARC = 9.6, H = LINE_LENGTH * 1.65, TRIM = 0.13;
const NOSE = 0.36;                       // the lines meet under the front third of the wing
const TOP0 = 0.03, BOT0 = 0.1;           // the nose is open between the lip of the top skin and the lip of the bottom skin
const ROWS = [0.1, 0.33, 0.58, 0.82];    // A, B, C, D along the chord
const NAVY = '#18223f', CREAM = '#f3efe6';
// section: height of the top and of the bottom skin over the chord line, as a share of the thickness (x: 0 nose .. 1 tail)
const yTop = x => 2.31 * Math.pow(x, 0.4) * (1 - x);
const yBot = x => -0.2 * Math.pow(Math.sin(Math.PI * Math.pow(x, 0.8)), 0.9);
const pill = x => 1 - x * x * x * x;     // the skins bulge between the ribs, less and less towards the tail

// ---------- cloth ----------
// zero-porosity nylon: a little sheen, and the sun shines through it, so the side turned away from the sun glows.
// inner: how dark the inside of a cell is (seen through the open nose)
export function nylon(params, inner = 0.5, skylight = 0) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0, side: THREE.DoubleSide, ...params });
  m.onBeforeCompile = sh => {
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>\n if (!gl_FrontFacing) diffuseColor.rgb *= ${inner.toFixed(2)};`)
      .replace('#include <opaque_fragment>', `
      #if NUM_DIR_LIGHTS > 0
      { float through = max(0.0, dot(-normal, directionalLights[0].direction));
        outgoingLight += diffuseColor.rgb * directionalLights[0].color * RECIPROCAL_PI * through * 0.6; }
      #endif
      // Light from the whole sky transmitted through the fabric in shadow.
      outgoingLight += diffuseColor.rgb * ${skylight.toFixed(2)};
      #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'nylon' + inner + ':' + skylight;
  return m;
}
// the print: u across the span; v = chord / 2 on the top skin (nose at 0), 1 - chord / 2 on the bottom skin
function paintSkin(cols) {
  const W = 1024, Hh = 512, c = document.createElement('canvas'); c.width = W; c.height = Hh;
  const g = c.getContext('2d'), y = v => (1 - v) * Hh, band = (v0, v1) => g.fillRect(0, y(v1), W, y(v0) - y(v1));
  for (let i = 0; i < CELLS; i++) { g.fillStyle = cols[i]; g.fillRect(Math.floor(i / CELLS * W), 0, Math.ceil(W / CELLS) + 1, Hh); }
  // Artwork on each side, in half-span coordinates. The coloured panels
  // continue over the trailing edge. Leave the Original kit's stripes intact.
  const accent = cols[2], ink = '#0b1a2c', pearl = '#f7fbff';
  if (cols[1] === accent) {
    const panel = (fill, points) => {
      g.fillStyle = fill; g.beginPath();
      for (const [x, z] of points) g.lineTo(x, z);
      g.closePath(); g.fill();
    };
    for (const top of [false, true]) {
      g.save();
      g.translate(W/2, top ? Hh : 0); g.scale(1, top ? -1 : 1);
      g.fillStyle = ink; g.fillRect(-512, 0, 1024, 256);
      for (const side of [1, -1]) {
        g.save(); g.scale(side, 1);
        panel(accent, [[85,0],[452,0],[339,256],[230,256]]);
        panel(pearl, [[427,0],[468,0],[356,256],[315,256]]);
        panel(ink, [[378,0],[410,0],[298,256],[282,256]]);
        panel(ink, [[180,0],[221,0],[276,203]]);
        panel(accent, [[495,0],[512,0],[512,256],[481,256]]);
        panel(pearl, [[145,0],[170,0],[207,65]]);
        // Contrasting stripes at the tip and on the folded hem.
        g.fillStyle = pearl; g.fillRect(471,0,4,256);
        g.fillStyle = accent; g.fillRect(0,238,512,9);
        g.fillStyle = ink; g.fillRect(0,247,512,9);
        g.fillStyle = '#e32236'; g.fillRect(397,119,56,68);
        g.fillStyle = '#fff'; g.fillRect(406,146,38,14); g.fillRect(419,130,12,46);
        g.restore();
      }
      g.restore();
    }
    // Top-skin insignia, seen from above and behind.
    g.save(); g.translate(W/2, 378); g.scale(-4, 4); g.translate(-29,-17);
    g.fillStyle = pearl;
    g.fill(new Path2D('M0 2h19l10 10L39 2h19L41 16h-6l-6 7-6-7h-6zm13 16h9l7 8 7-8h9L29 34zM24 2h10l-5 6z'));
    g.restore();
    // Use vector lettering so every browser prints the same wing.
    g.save(); g.translate(W/2, 134); g.rotate(Math.PI);
    g.transform(1, 0, -.17, 1.28, 0, 0); g.translate(-143, -51);
    g.fillStyle = pearl;
    const E = new Path2D('M0 0H60V21H24V39H54V60H24V81H60V102H0Z');
    g.fill(E);
    g.fill(new Path2D('M69 0H111Q136 0 136 24V78Q136 102 111 102H69ZM93 21V81H104Q112 81 112 72V30Q112 21 104 21Z'), 'evenodd');
    g.translate(146, 0); g.fill(E);
    g.fill(new Path2D('M69 102V0H92L116 54V0H139V102H116L92 49V102Z'));
    g.restore();
  } else {
    g.fillStyle = NAVY; band(0, 0.075); band(0.93, 1); band(0.43, 0.445);
    g.fillStyle = CREAM; band(0.075, 0.083); band(0.922, 0.93);
    g.save(); g.translate(W / 2, y(0.74)); g.rotate(Math.PI); g.fillStyle = NAVY;
    g.font = 'italic 900 118px "Helvetica Neue", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('EDEN', 0, 0); g.restore();
  }
  // seams: the ribs with lines pull the cloth in (dark, wide), the ribs between only show as a thin seam
  for (let r = 0; r <= CELLS * 2; r++) {
    const x = r / (CELLS * 2) * W, loaded = r % 2 === 0;
    const sh = g.createLinearGradient(x - (loaded ? 22 : 10), 0, x + (loaded ? 22 : 10), 0);
    sh.addColorStop(0, 'rgba(0,0,0,0)'); sh.addColorStop(0.5, `rgba(0,0,0,${loaded ? 0.26 : 0.12})`); sh.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = sh; g.fillRect(x - 22, 0, 44, Hh);
    g.fillStyle = `rgba(10,12,20,${loaded ? 0.5 : 0.28})`; g.fillRect(x - (loaded ? 1.5 : 1), 0, loaded ? 3 : 2, Hh);
  }
  // Soft cavities between inflated half-cells plus double rows of stitching.
  const cellW = W / (CELLS * 2);
  for (let i = 0; i < CELLS * 2; i++) {
    const x = cellW * i, shade = g.createLinearGradient(x, 0, x + cellW, 0);
    shade.addColorStop(0, '#050a2460'); shade.addColorStop(.32, '#ffffff16');
    shade.addColorStop(.68, '#ffffff04'); shade.addColorStop(1, '#050a243f');
    g.fillStyle = shade; g.fillRect(x, 0, cellW, Hh);
    g.fillStyle = '#ffffff50';
    for (let j = 0; j < Hh; j += 6) {
      g.fillRect(x + 2, j, 1, 3); g.fillRect(x + cellW - 3, j, 1, 3);
    }
  }
  // reinforcing tapes across the bottom skin where the line rows sit, the tabs of the lines, the tape round the tail
  for (const xc of ROWS) {
    g.fillStyle = 'rgba(10,12,20,0.13)'; g.fillRect(0, y(1 - xc / 2) - 1, W, 2);
    g.fillStyle = 'rgba(10,12,20,0.75)';
    for (let r = 0; r <= CELLS; r++) g.fillRect(r / CELLS * W - 4, y(1 - xc / 2) - 4, 8, 8);
  }
  g.fillStyle = 'rgba(10,12,20,0.3)'; band(0.492, 0.508);
  // the weave: ripstop squares
  g.fillStyle = 'rgba(0,0,0,0.035)';
  for (let x = 0; x < W; x += 8) g.fillRect(x, 0, 1, Hh);
  for (let v = 0; v < Hh; v += 8) g.fillRect(0, v, W, 1);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
// relief of one cell: the seams are grooves and the cloth puckers along them
function paintBump() {
  const N = 128, c = document.createElement('canvas'); c.width = c.height = N;
  const g = c.getContext('2d'), img = g.createImageData(N, N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const cu = (x + 0.5) / N, dS = Math.min(cu, 1 - cu) * N, dH = Math.abs(cu - 0.5) * N, a = y / N * Math.PI * 2;
    let h = Math.exp(-dS / 10) * Math.sin(a * 9 + Math.sin(x * 0.35) * 1.4) * 0.5 + Math.exp(-dH / 6) * Math.sin(a * 12 + 1) * 0.22;
    h += Math.sin(a * 3 + cu * 9) * 0.06 - Math.exp(-dS / 2.5) * 0.9 - Math.exp(-dH / 2) * 0.45;
    const v = clamp(140 + h * 100, 0, 255), k = (y * N + x) * 4;
    img.data[k] = img.data[k + 1] = img.data[k + 2] = v; img.data[k + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(CELLS, 8); t.anisotropy = 4;
  return t;
}
// a bar between two points (risers)
function bar(a, b, w, d, mat) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, a.distanceTo(b), d), mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  return m;
}

// cols: the colour of each of the seven cells, from the pilot's right to his left
export function createCanopy(cols) {
  const canopy = new THREE.Group();
  const NU = CELLS * 8, NV = 12, NC = NU + 1, NR = NV + 1;
  const V = () => new THREE.Vector3();

  // ----- the two skins
  const XT = [], XB = [];
  for (let j = 0; j <= NV; j++) { const s = j / NV; XT.push(TOP0 + (1 - TOP0) * Math.pow(s, 1.5)); XB.push(BOT0 + (1 - BOT0) * Math.pow(s, 1.35)); }
  const sp = new Float32Array(NC * NR * 2 * 3), suv = new Float32Array(NC * NR * 2 * 2), si = [];
  for (let i = 0; i < NC; i++) for (let j = 0; j < NR; j++) {
    const k = i * NR + j, kb = NC * NR + k;
    suv[k * 2] = i / NU; suv[k * 2 + 1] = XT[j] * 0.5;
    suv[kb * 2] = i / NU; suv[kb * 2 + 1] = 1 - XB[j] * 0.5;
  }
  for (let i = 0; i < NU; i++) for (let j = 0; j < NV; j++) {
    const a = i * NR + j, b = a + 1, c = a + NR, d = c + 1, o = NC * NR;
    si.push(a, c, b, b, c, d, o + a, o + b, o + c, o + b, o + d, o + c);
  }
  const skinGeo = new THREE.BufferGeometry();
  skinGeo.setAttribute('position', new THREE.BufferAttribute(sp, 3));
  skinGeo.setAttribute('uv', new THREE.BufferAttribute(suv, 2));
  skinGeo.setIndex(si);
  const skin = new THREE.Mesh(skinGeo, nylon({ map: paintSkin(cols), bumpMap: paintBump(), bumpScale: 0.55, roughness: 0.51 }, 0.42, 0.2));
  skin.castShadow = true; skin.frustumCulled = false; canopy.add(skin);

  // ----- ribs (fifteen: with and without lines) and the two stabilisers
  const NRIB = CELLS * 2 + 1, NS = 11, NST = 7, XR = [];
  for (let s = 0; s < NS; s++) XR.push(TOP0 + (1 - TOP0) * Math.pow(s / (NS - 1), 1.4));
  const rp = new Float32Array((NRIB * NS + 2 * NST) * 2 * 3), ri = [];
  for (let r = 0; r < NRIB; r++) for (let s = 0; s < NS - 1; s++) { const a = (r * NS + s) * 2; ri.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  for (let e = 0; e < 2; e++) for (let s = 0; s < NST - 1; s++) { const a = (NRIB * NS + e * NST + s) * 2; ri.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const ribGeo = new THREE.BufferGeometry();
  ribGeo.setAttribute('position', new THREE.BufferAttribute(rp, 3)); ribGeo.setIndex(ri);
  // the ribs inside are plain, the end ribs and the stabilisers have the colour of the end cells
  const rc = new Float32Array(rp.length);
  function dyeRibs(palette) {
    const cIn = new THREE.Color(CREAM), cEnd = [new THREE.Color(palette[0]), new THREE.Color(palette[CELLS - 1])];
    for (let v = 0; v < rp.length / 3; v++) {
      const r = Math.floor(v / (NS * 2)), c = r === 0 ? cEnd[0] : r === NRIB - 1 ? cEnd[1] : r >= NRIB ? cEnd[v < (NRIB * NS + NST) * 2 ? 0 : 1] : cIn;
      rc[v * 3] = c.r; rc[v * 3 + 1] = c.g; rc[v * 3 + 2] = c.b;
    }
  }
  dyeRibs(cols);
  ribGeo.setAttribute('color', new THREE.BufferAttribute(rc, 3));
  const ribs = new THREE.Mesh(ribGeo, nylon({ vertexColors: true }, 0.8));
  ribs.frustumCulled = false; canopy.add(ribs);

  // ----- lines (suspension lines pale, brake lines in a signal colour, the bridle dark)
  const MAXSEG = 104, lp = new Float32Array(MAXSEG * 6), lc = new Float32Array(MAXSEG * 6);
  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute('position', new THREE.BufferAttribute(lp, 3)); lineGeo.setAttribute('color', new THREE.BufferAttribute(lc, 3));
  const lines = new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: .74, depthWrite: false }));
  lines.frustumCulled = false; canopy.add(lines);
  const LINE = new THREE.Color('#ece8dc'), BRAKE = new THREE.Color('#ff7a1a'), BRIDLE = new THREE.Color('#20232b');
  let nl = 0;
  const seg = (a, b, c) => {
    if (nl >= MAXSEG) return;
    const k = nl++ * 6;
    lp[k] = a.x; lp[k + 1] = a.y; lp[k + 2] = a.z; lp[k + 3] = b.x; lp[k + 4] = b.y; lp[k + 5] = b.z;
    lc[k] = lc[k + 3] = c.r; lc[k + 1] = lc[k + 4] = c.g; lc[k + 2] = lc[k + 5] = c.b;
  };

  // One intermediate point for a bowed lower line. Keep the upper cascade
  // attached to the same skin coordinates even as the wing loses pressure.
  const bend = V();
  function line(a, b, colour, slack) {
    bend.lerpVectors(a, b, 0.5);
    bend.y -= 0.36 * slack;
    bend.z -= slack;
    seg(a, bend, colour); seg(bend, b, colour);
  }

  // ----- risers: from each shoulder a front and a rear one, the lines start at their tops
  const webbing = new THREE.MeshStandardMaterial({ color: '#17181b', roughness: 0.85 });
  const LINKX = 0.36, LINKY = 0.95, LINKZ = 0.11;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) canopy.add(bar(new THREE.Vector3(sx * 0.2, -0.1, 0.02), new THREE.Vector3(sx * LINKX, LINKY, sz * LINKZ), 0.065, 0.02, webbing));
  const toggleMat = new THREE.MeshStandardMaterial({ color: '#ffd23a', roughness: 0.7 });
  const toggles = [-1, 1].map(() => { const m = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.17, 0.03), toggleMat); canopy.add(m); return m; });

  // ----- slider
  const SG = 5, slp = new Float32Array(SG * SG * 3), sli = [];
  for (let i = 0; i < SG - 1; i++) for (let j = 0; j < SG - 1; j++) { const a = i * SG + j, b = a + 1, c = a + SG, d = c + 1; sli.push(a, b, c, b, d, c); }
  const sliderGeo = new THREE.BufferGeometry();
  sliderGeo.setAttribute('position', new THREE.BufferAttribute(slp, 3)); sliderGeo.setIndex(sli);
  const slider = new THREE.Mesh(sliderGeo, nylon({ color: NAVY }, 0.9));
  slider.frustumCulled = false; canopy.add(slider);

  // ----- pilot chute (cloth on top, mesh underneath, a handle on its crown) and the bag the wing was packed in
  const pc = new THREE.Group();
  const dome = new THREE.SphereGeometry(.56, 32, 8, 0, 2*Math.PI, 0, Math.PI/2).scale(1, .6, 1).toNonIndexed();
  const gores = new THREE.BufferAttribute(new Float32Array(dome.attributes.position.count * 3), 3);
  dome.setAttribute('color', gores);
  function dyePilotChute(palette) {
    const uv = dome.attributes.uv;
    const shades = [palette[0], CREAM, palette[2], CREAM].map(hex => new THREE.Color(hex));
    for (let i = 0; i < uv.count; i += 3) {
      const u = (uv.getX(i) + uv.getX(i+1) + uv.getX(i+2)) / 3;
      const colour = shades[Math.floor(u * 8) % 4];
      for (let j = i; j < i + 3; j++) gores.setXYZ(j, colour.r, colour.g, colour.b);
    }
    gores.needsUpdate = true;
  }
  dyePilotChute(cols);
  pc.add(new THREE.Mesh(dome, nylon({ vertexColors: true }, .65, .12)));
  pc.add(new THREE.Mesh(new THREE.ConeGeometry(0.56, 0.7, 16, 1, true).rotateX(Math.PI).translate(0, -0.35, 0), new THREE.MeshStandardMaterial({ color: '#2a2d36', roughness: 0.9, side: THREE.DoubleSide, transparent: true, opacity: 0.7 })));
  pc.add(new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6).translate(0, 0.36, 0), toggleMat));
  canopy.add(pc);
  const bag = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.6, 0.14), new THREE.MeshStandardMaterial({ color: '#1c1e24', roughness: 0.9 }));
  canopy.add(bag);

  // ----- state of this frame and the shape functions
  const S = { t: 9, time: 0, k: 0, H, bs: 1, unf: 1, slider: 0, spread: 1, brakeL: 0, brakeR: 0, flap: 1, breath: 0, pitch: TRIM, st: 0, sh: 0 };
  const C = {}, C2 = {};
  // a section of the wing at u (0 = the pilot's right tip .. 1 = left tip)
  function column(c, u) {
    const xs = u - 0.5, a2 = Math.abs(xs) * 2;
    c.u = u; c.xs = xs;
    c.cell = Math.abs(Math.sin(Math.PI * u * CELLS)); c.half = Math.pow(Math.abs(Math.sin(2 * Math.PI * u * CELLS)), 0.7);
    // Sample at cell centres and interpolate across ribs. Collapsing an
    // end cell affects its span, arc, intake and line tension together.
    const tip = a2 * a2, end = tip * tip;
    c.taper = 1 - 0.12 * tip - 0.105 * end;
    const ix = clamp(u * CELLS - 0.5, 0, CELLS - 1), i = Math.floor(ix);
    const p = S.cells ? lerp(S.cells[i], S.cells[Math.min(i + 1, CELLS - 1)], ix - i)
      : smooth(0, 0.6, S.t - 0.6 - 1.3 * Math.pow(a2, 1.5));
    const deflate = S.k * (1 + 0.6 * (1 - S.k) * tip);
    c.infl = lerp(p, 0.04, deflate) * (1 + S.breath * Math.sin(S.time * 2.6 + u * 9));
    c.brake = lerp(S.brakeR, S.brakeL, smooth(-0.06, 0.06, xs)) * smooth(0.05, 0.5, a2) * (1 - 0.22 * end);
    const curl = (1 - p) * tip * (1 - S.k);
    const R = S.radius, a = xs * SPAN / R * S.spread;
    const sa = Math.sin(a), ca = Math.cos(a);
    // The loaded side twists at the outer ribs. Let the nose rise and
    // the tail cup smoothly with brake travel, keeping the central span taut.
    const pitch = S.pitch + 0.045 * tip - 0.11 * c.brake * (1 - S.k) + 0.26 * curl;
    const st = Math.sin(pitch), ct = Math.cos(pitch);
    c.x = R * sa * (1 - 0.24 * curl);
    c.y = S.H - R * (1 - ca) - 1.13 * curl - 0.24 * c.brake * (1 - S.k);
    c.nx = sa * ct; c.ny = ca * ct; c.nz = st;
    c.fx = -sa * st; c.fy = -ca * st; c.fz = ct;
    const tension = c.infl * (1 - S.k) * (1 - S.st);
    c.dz = -tension * (0.39 * tip + 0.24 * c.brake) - 0.44 * curl;
    c.ripple = tension * (1 - .85 * c.brake) * (.024 * Math.sin(9*S.time + 17*u)
      + .012 * Math.sin(15*S.time - 25*u)) / S.tension;
    if (S.sh > 0) {
      // just before the stall the flow comes off the top skin in gusts: the cells breathe and the tips flutter
      const fl = Math.sin(S.time * 21 + u * 15) * 0.5 + Math.sin(S.time * 33.7 + u * 31) * 0.5;
      if (!S.cells) c.infl *= 1 - S.sh * (0.16 + 0.16 * fl) * (0.35 + 0.65 * a2);
      c.dz += S.sh * fl * 0.14; c.y += S.sh * fl * 0.09 * (0.4 + a2);
    }
    if (S.st > 0) {
      // full stall: no air comes in at the nose any more. The middle goes first, the end cells keep a little; the wing bends
      // into a horseshoe (tips forward, middle back), sags, and the slack cloth heaves
      const hv = Math.sin(S.time * 7.3 + u * 6) * 0.5 + Math.sin(S.time * 11.9 + u * 13) * 0.5;
      if (!S.cells) c.infl *= 1 - S.st * (0.9 - 0.4 * a2);
      c.dz += S.st * ((a2 * a2 - 0.4) * 1.7 + hv * 0.25);
      c.y -= S.st * (0.3 + (1 - a2) * 0.7 + hv * 0.22);
    }
    return c;
  }
  const skinY = (c, xc, top) => {
    const T = THICK * c.taper * (0.08 + 0.92 * c.infl);
    const P = THICK * c.infl * pill(xc) * (1.12 - 0.12 * S.tension);
    return top ? yTop(xc) * T + (c.cell * 0.07 + c.half * 0.145) * P : yBot(xc) * T + (c.cell * 0.075 - c.half * 0.13) * P;
  };
  // the point at chord position xc, y above the chord line
  function place(out, c, xc, y) {
    // Integrate an increasing bend angle over the aft 43% of the chord.
    // Both skins shorten their forward projection as the tail curls down.
    const q = Math.max(0, (xc - 0.57) / 0.43), bend = 1.23 * c.brake * q;
    const arc = 0.43 * CHORD * c.taper * q, b2 = bend * bend;
    const z = (NOSE - xc) * CHORD * c.taper + arc * b2 * (1/6 - b2/120) - y * bend;
    y += q * q * c.ripple - arc * bend * (0.5 - b2/24);
    if (S.k > 0) y += S.k * 0.1 * (Math.sin(c.u * 37 + xc * 11) + Math.sin(c.u * 71 - xc * 23));     // lying on the ground: creased
    let px = c.x + c.nx * y + c.fx * z, py = c.y + c.ny * y + c.fy * z, pz = c.nz * y + c.fz * z + c.dz;
    if (S.unf < 1) {
      // fresh out of the bag: a streamer hanging from the bridle
      const d = Math.min(1.2, Math.hypot(c.xs * 2, (xc - 0.4) * 1.4)), b = S.bs;
      px = lerp(c.xs * 0.9 * b, px, S.unf); py = lerp(S.H + (0.9 - d * 2.7) * b + y * 0.3, py, S.unf); pz = lerp((0.4 - xc) * 0.9 * b, pz, S.unf);
    }
    const loose = Math.max(0, 0.96 - c.infl) * S.flap;
    if (loose > 0) {
      const ph = S.time * 27 + c.u * 43 + xc * 9;
      px += Math.sin(ph) * 0.1 * loose; py += Math.sin(ph * 1.3 + 2) * 0.14 * loose; pz += Math.sin(ph * 0.7 + 4) * 0.1 * loose;
    }
    return out.set(px, py, pz);
  }
  const _v = V(), _a = V(), _b = V(), _c = V(), _d = V(), _k = V(), _g = V(), _m = V(), _top = V(), _pc = V(), _dir = V();
  const G = [[V(), V()], [V(), V()]], LK = [[V(), V()], [V(), V()]], RING = [V(), V()], UP = new THREE.Vector3(0, 1, 0);
  const _q = new THREE.Quaternion();
  const brakeTabs = [0.14, 0.26, 0.38, 0.49];
  const put = (arr, k, v) => { arr[k * 3] = v.x; arr[k * 3 + 1] = v.y; arr[k * 3 + 2] = v.z; };

  // o: { t: seconds since the pull, time, brakeL, brakeR (0..1), front (0..1: the front risers pulled, the nose goes down),
  //      swingX, swingZ (lean of the line axis: ahead / to the right),
  //      settle (0 flying .. 1 lying behind the pilot), drop (lean when it lies there), yaw (if the rig does not carry the heading),
  //      hands: [right, left] in the frame of the rig, shake (0..1: the rattle before a stall), stall (0 flying .. 1 collapsed in a full stall) }
  canopy.userData.update = o => {
    const t = o.t, k = o.settle || 0, drop = o.drop ?? -1.9;
    S.t = t; S.time = o.time; S.k = k;
    S.cells = o.cells;
    S.tension = S.cells ? lerp(1, Math.sqrt(clamp(o.load ?? 1, 0.35, 2.8)), (1 - k) * smooth(1.5, 2.4, t)) : 1;
    S.radius = ARC / (1 - 0.80 * k + (1 - k) * (0.22 * (S.tension - 1) + 0.12 * Math.abs(o.swingZ || 0)));
    const ext = t >= 0.42 ? 1 : 1 - Math.pow(1 - t / 0.42, 2);                 // the lines pay out
    S.H = lerp(1.3, H, ext); S.bs = lerp(0.4, 1, ext);
    S.unf = smooth(0.38, 0.95, t);
    const down = S.cells ? smooth(1.16, 2.35, t) : smooth(1.0, 2.2, t);                                          // the slider comes down, the wing spreads
    S.st = (o.stall || 0) * (1 - k); S.sh = (o.shake || 0) * (1 - k) * (1 - S.st);
    S.slider = 1 - down; S.spread = lerp(0.2, 1, down) * (1 - 0.42 * S.st) * (1 - 0.13 * k);
    const stow = (1 - (S.cells ? smooth(1.96, 2.4, t) : smooth(2.4, 2.9, t))) * 0.45;                             // brakes set until the pilot has the toggles
    S.brakeL = lerp(Math.max(o.brakeL || 0, stow), 0.25, k); S.brakeR = lerp(Math.max(o.brakeR || 0, stow), 0.25, k);
    S.flap = lerp(1 + 0.8 * S.st + 0.7 * S.sh, 0.12, k); S.breath = smooth(2.5, 3.2, t) * 0.03 * (1 - k);
    // As the span levels in a vertical dive the centre intakes point down.
    const vertical = smooth(1, Math.PI / 2, o.swingX || 0) * smooth(0.9, 1.3, Math.abs(o.swingZ || 0));
    const trim = (TRIM + 0.2 * (o.front || 0)) * (1 - vertical);
    S.pitch = lerp(trim - 0.5 * S.st + S.sh * 0.05 * Math.sin(o.time * 19), -drop, k);
    canopy.rotation.set(lerp(o.swingX || 0, drop, k), o.yaw || 0, (o.swingZ || 0) * (1 - k));

    // skins and ribs
    for (let i = 0; i < NC; i++) {
      column(C, i / NU);
      for (let j = 0; j < NR; j++) {
        put(sp, i * NR + j, place(_v, C, XT[j], skinY(C, XT[j], true)));
        put(sp, NC * NR + i * NR + j, place(_v, C, XB[j], skinY(C, XB[j], false)));
      }
      if (i % 4) continue;
      const r = i / 4, lipT = skinY(C, TOP0, true), lipB = skinY(C, BOT0, false);
      for (let s = 0; s < NS; s++) {
        const xc = XR[s];
        put(rp, (r * NS + s) * 2, place(_v, C, xc, skinY(C, xc, true)));
        put(rp, (r * NS + s) * 2 + 1, place(_v, C, xc, xc < BOT0 ? lerp(lipT, lipB, (xc - TOP0) / (BOT0 - TOP0)) : skinY(C, xc, false)));
      }
      if (r === 0 || r === NRIB - 1) {
        const e = r ? 1 : 0, sgn = r ? 1 : -1;
        for (let s = 0; s < NST; s++) {
          const xc = lerp(BOT0, 0.74, s / (NST - 1)), yb = skinY(C, xc, false), depth = 0.85 * Math.pow(Math.sin(Math.PI * s / (NST - 1)), 0.6) * (0.3 + 0.7 * C.infl);
          put(rp, (NRIB * NS + e * NST + s) * 2, place(_v, C, xc, yb));
          place(_v, C, xc, yb - depth); _v.x -= sgn * depth * 0.3;
          put(rp, (NRIB * NS + e * NST + s) * 2 + 1, _v);
        }
      }
    }
    skinGeo.attributes.position.needsUpdate = true; skinGeo.computeVertexNormals();
    ribGeo.attributes.position.needsUpdate = true; ribGeo.computeVertexNormals();

    // slider: up under the wing at first, down on the risers in the end (there its cloth is slack and flaps)
    const w = smooth(0, 0.3, S.slider), ys = lerp(LINKY + 0.07, Math.max(LINKY + 0.07, S.H - 1.7), S.slider);
    for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) {
      const sx = a ? 1 : -1, sz = b ? 1 : -1;
      LK[a][b].set(sx * LINKX, LINKY, sz * LINKZ);
      G[a][b].set(sx * lerp(LINKX, 0.56, w), ys, sz * lerp(LINKZ, 0.42, w));
    }
    for (let i = 0; i < SG; i++) for (let j = 0; j < SG; j++) {
      const a = i / (SG - 1), b = j / (SG - 1), dome = Math.sin(Math.PI * a) * Math.sin(Math.PI * b);
      _a.lerpVectors(G[0][0], G[1][0], a); _b.lerpVectors(G[0][1], G[1][1], a); _v.lerpVectors(_a, _b, b);
      _v.y += dome * (0.14 + 0.2 * (1 - w)) * (1 + 0.35 * Math.sin(S.time * 21 + a * 5 + b * 3)) * (1 - k);
      _v.x += dome * (1 - w) * 0.1 * Math.sin(S.time * 17 + b * 4); _v.z -= dome * (1 - w) * 0.16;
      put(slp, i * SG + j, _v);
    }
    sliderGeo.attributes.position.needsUpdate = true; sliderGeo.computeVertexNormals();
    slider.visible = S.unf > 0.2;

    // lines: riser top -> slider grommet -> cascade -> the two tabs on the rib
    nl = 0;
    for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) seg(LK[a][b], G[a][b], LINE);
    for (let r = 0; r <= CELLS; r++) {
      column(C, r / CELLS);
      const side = r < (CELLS + 1) / 2 ? 0 : 1;
      for (let b = 0; b < 2; b++) {                                            // b = 1: A and B to the front riser, 0: C and D to the rear
        const x0 = ROWS[b ? 0 : 2], x1 = ROWS[b ? 1 : 3], g = G[side][b];
        place(_a, C, x0, skinY(C, x0, false)); place(_b, C, x1, skinY(C, x1, false));
        _k.copy(_a).add(_b).multiplyScalar(0.5).lerp(g, 0.42);
        const slack = 0.36 * (1 - C.infl) * S.unf + 0.24 * S.st + 0.3 * k;
        line(g, _k, LINE, slack);
        seg(_k, _a, LINE); seg(_k, _b, LINE);
      }
    }
    // brake lines: toggle -> ring on the rear riser -> rear grommet -> fan to the trailing edge
    const inv = _q.copy(canopy.quaternion).invert();
    for (let a = 0; a < 2; a++) {
      const sx = a ? 1 : -1, g = G[a][0];
      RING[a].set(sx * (LINKX - 0.01), LINKY - 0.16, -LINKZ - 0.02);
      _m.set(0, 0, 0);
      const us = brakeTabs;
      for (const du of us) { column(C2, 0.5 + sx * du); _m.add(place(_c, C2, 1, 0)); }
      _k.copy(_m).multiplyScalar(1 / us.length).lerp(g, 0.5);
      for (const du of us) { column(C2, 0.5 + sx * du); seg(_k, place(_c, C2, 1, 0), BRAKE); }
      const travel = a ? S.brakeL : S.brakeR;
      line(g, _k, BRAKE, (1 - travel) * 0.19 / S.tension + 0.52 * S.st + 0.54 * k);
      seg(RING[a], g, BRAKE);
      // the toggle in the hand (or stowed on the riser while the hands are not there yet)
      const tg = toggles[a];
      if (o.hands && t > 2.3 && k < 0.5) tg.position.copy(o.hands[a]).sub(canopy.position).applyQuaternion(inv);
      else tg.position.set(sx * (LINKX - 0.02), LINKY - 0.42, -LINKZ - 0.03);
      seg(RING[a], tg.position, BRAKE);
    }
    // pilot chute: leads the way out, then trails behind the top skin on its bridle; the bag hangs on the bridle
    column(C, 0.5); place(_top, C, 0.45, skinY(C, 0.45, true));
    const trail = smooth(0.5, 1.7, t);
    // As the main wing takes over, the pilot chute loses pressure and
    // streams into the wake. Lift it again if the canopy stalls.
    const slack = smooth(1.5, 3.2, t) * (1 - S.st) * (1 - k);
    _pc.set((Math.sin(S.time * 5) * .14 + slack * (.63 + .25 * Math.sin(S.time * 2))) * trail,
      lerp(3.6, 1.2 + Math.sin(S.time * 6.5) * .13 - 1.15 * slack, trail), lerp(0, -4.9, trail));
    if (S.st > 0) _pc.lerp(_d.set(Math.sin(S.time * 9) * 0.5, 4.5, -0.9), S.st);          // stalled: the air comes from below, it stands above the wing
    _pc.lerp(_d.set(0.4, 2.7, -0.6), k).add(_top);
    line(_top, _pc, BRIDLE, 0.14 * slack);
    _dir.copy(_pc).sub(_top).normalize();
    pc.position.copy(_pc); pc.quaternion.setFromUnitVectors(UP, _dir); const size = lerp(1, .75, k);
    pc.scale.set(size - slack * .46, size - slack * .18, size - slack * (.49 + .06 * Math.sin(S.time * 10)));
    bag.position.lerpVectors(_top, _pc, 0.24); bag.quaternion.setFromUnitVectors(UP, _dir);
    lineGeo.setDrawRange(0, nl * 2);
    lineGeo.attributes.position.needsUpdate = true; lineGeo.attributes.color.needsUpdate = true;
  };
  canopy.rotation.order = 'YXZ';
  canopy.position.y = SHOULDER_Y;
  canopy.visible = false;
  canopy.userData.update({ t: 9, time: 0, brakeL: 0, brakeR: 0 });
  canopy.userData.recolour = palette => {
    skin.material.map.dispose();
    skin.material.map = paintSkin(palette);
    dyePilotChute(palette);
    dyeRibs(palette);
    ribGeo.attributes.color.needsUpdate = true;
  };
  return canopy;
}
