// The crash as it sounds: bones snapping, the body bursting on the ground, a groan, and afterwards the bits of
// it coming down and dripping. All made from noise and oscillators (Web Audio), nothing recorded.
// createGore(ac, dest) -> { impact(v, wet), tumble(hit) }: v the speed of the impact (m/s), hit the force of a later bounce.
const R = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function createGore(ac, dest) {
  const sr = ac.sampleRate;
  // white noise for the snaps, brown for the wet and soft
  const white = ac.createBuffer(1, sr, sr), brown = ac.createBuffer(1, sr * 2, sr);
  const wd = white.getChannelData(0), bd = brown.getChannelData(0);
  for (let i = 0; i < wd.length; i++) wd[i] = Math.random() * 2 - 1;
  let last = 0;
  for (let i = 0; i < bd.length; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; bd[i] = last * 3.5; }
  // everything through a hard compressor, so that a big crash is loud and dirty but does not crackle on a phone
  const comp = ac.createDynamicsCompressor();
  comp.threshold.value = -20; comp.knee.value = 6; comp.ratio.value = 10; comp.attack.value = 0.002; comp.release.value = 0.25;
  const bus = ac.createGain(); bus.gain.value = 1;
  const make = ac.createGain(); make.gain.value = 1.5;
  bus.connect(comp); comp.connect(make); make.connect(dest);

  const noise = (t, dur, buf) => {
    const s = ac.createBufferSource(); s.buffer = buf;
    s.start(t, Math.random() * Math.max(0, buf.duration - dur - 0.02)); s.stop(t + dur + 0.01);
    return s;
  };
  // an envelope into the bus: attack a, hold, then decay to silence
  const env = (t, a, hold, decay, vol) => {
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + a);
    g.gain.setValueAtTime(vol, t + a + hold); g.gain.exponentialRampToValueAtTime(0.0001, t + a + hold + decay);
    g.connect(bus); return g;
  };
  const filter = (type, f, Q = 1) => { const b = ac.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = Q; return b; };

  // a bone breaking: the click, the ring of it in a narrow band, its knock through the body, and splinters right after
  function crack(t, vol) {
    const s = noise(t, 0.1, white);
    const hp = filter('highpass', R(1500, 2400));
    s.connect(hp); hp.connect(env(t, 0.0006, 0.003, 0.022, vol));
    const bp = filter('bandpass', R(900, 2600), R(7, 12));
    s.connect(bp); bp.connect(env(t, 0.0005, 0.002, R(0.05, 0.09), vol * 4.5));
    const o = ac.createOscillator(); o.frequency.setValueAtTime(R(160, 240), t); o.frequency.exponentialRampToValueAtTime(60, t + 0.07);
    o.connect(env(t, 0.001, 0, 0.08, vol * 0.9)); o.start(t); o.stop(t + 0.1);
    for (let i = 0, n = 2 + (Math.random() * 5 | 0); i < n; i++) {
      const tt = t + R(0.005, 0.06), c = noise(tt, 0.02, white), h = filter('highpass', R(2500, 5500));
      c.connect(h); h.connect(env(tt, 0.0004, 0.001, R(0.005, 0.012), vol * R(0.25, 0.7)));
    }
  }
  // the soft parts giving way: brown noise through a narrow band that wanders like a mouth, the level bubbling
  function squelch(t, dur, vol) {
    const s = noise(t, dur, brown), bp = filter('bandpass', R(300, 700), R(4, 7)), g = ac.createGain();
    let f = bp.frequency.value;
    g.gain.setValueAtTime(0.0001, t);
    for (let k = 1, n = Math.max(4, dur / 0.03 | 0); k <= n; k++) {
      const tt = t + dur * k / n;
      f = clamp(f * R(0.55, 1.7), 160, 1700);
      bp.frequency.linearRampToValueAtTime(f, tt);
      g.gain.linearRampToValueAtTime(vol * R(0.1, 1) * (1 - 0.7 * k / n), tt);
    }
    g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.03);
    s.connect(bp); bp.connect(g); g.connect(bus);
  }
  // the body on the ground: a wet slap, a dull sweep down, the thud
  function splat(t, vol) {
    const s = noise(t, 0.55, brown), lp = filter('lowpass', 3400, 2.5);
    lp.frequency.setValueAtTime(3400, t); lp.frequency.exponentialRampToValueAtTime(130, t + 0.45);
    s.connect(lp); lp.connect(env(t, 0.002, 0.03, 0.45, vol * 1.1));
    const c = noise(t, 0.05, white), hp = filter('highpass', 800);
    c.connect(hp); hp.connect(env(t, 0.0004, 0.006, 0.035, vol * 0.8));
    const o = ac.createOscillator(); o.frequency.setValueAtTime(85, t); o.frequency.exponentialRampToValueAtTime(34, t + 0.4);
    o.connect(env(t, 0.002, 0.02, 0.4, vol * 1.3)); o.start(t); o.stop(t + 0.5);
  }
  // a drop falling back: a little rising plip
  function drip(t, vol) {
    const o = ac.createOscillator(), f = R(300, 650);
    o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * R(2, 3.2), t + R(0.018, 0.04));
    o.connect(env(t, 0.001, 0.004, R(0.03, 0.06), vol)); o.start(t); o.stop(t + 0.1);
  }
  // a piece of him landing a bit further on
  function chunk(t, vol) {
    const s = noise(t, 0.2, brown), lp = filter('lowpass', 1600, 1.5);
    lp.frequency.setValueAtTime(1600, t); lp.frequency.exponentialRampToValueAtTime(110, t + 0.16);
    s.connect(lp); lp.connect(env(t, 0.001, 0.01, 0.16, vol));
    squelch(t + 0.01, R(0.08, 0.16), vol * 0.7);
  }
  // the last of the air: a short, low groan (a buzz through the formants of an open "uh")
  function groan(t, vol) {
    const o = ac.createOscillator(); o.type = 'sawtooth';
    const f0 = R(90, 125);
    o.frequency.setValueAtTime(f0 * 1.3, t); o.frequency.exponentialRampToValueAtTime(f0, t + 0.07); o.frequency.exponentialRampToValueAtTime(f0 * 0.62, t + 0.5);
    const vib = ac.createOscillator(), vd = ac.createGain(); vib.frequency.value = R(5, 8); vd.gain.value = f0 * 0.04;
    vib.connect(vd); vd.connect(o.frequency);
    const out = env(t, 0.025, 0.12, 0.38, vol);
    for (const [F, Q, a] of [[R(520, 640), 6, 3.2], [R(880, 1100), 8, 2.2], [R(2400, 2700), 10, 0.9]]) {
      const b = filter('bandpass', F, Q), g = ac.createGain(); g.gain.value = a;
      o.connect(b); b.connect(g); g.connect(out);
    }
    o.start(t); o.stop(t + 0.6); vib.start(t); vib.stop(t + 0.6);
  }

  return {
    impact(v, wet) {
      const t = ac.currentTime + 0.01, k = clamp((v - 8) / 55, 0.15, 1);
      splat(t, 0.55 + 0.45 * k);
      for (let i = 0, n = 2 + Math.round(k * 6); i < n; i++) crack(t + (i ? R(0, 0.05 + 0.3 * k) : 0.004), R(0.35, 0.75));
      squelch(t + R(0.02, 0.06), 0.3 + 0.4 * k, 1.0);
      if (k > 0.45) squelch(t + R(0.18, 0.32), R(0.2, 0.35), 0.75);
      groan(t + R(0.06, 0.12), 0.55);
      if (!wet) {
        for (let i = 0, m = 2 + Math.round(k * 4); i < m; i++) chunk(t + R(0.35, 1.4), R(0.3, 0.6));
        for (let i = 0, m = 5 + Math.round(k * 12); i < m; i++) drip(t + R(0.3, 2.2), R(0.05, 0.14));
      }
    },
    // a bounce of the rag doll: a thud, and from a hard one another bone
    tumble(hit) {
      const t = ac.currentTime + 0.005;
      const s = noise(t, 0.25, brown), lp = filter('lowpass', 900, 1);
      s.connect(lp); lp.connect(env(t, 0.002, 0.01, 0.2, clamp(hit / 30, 0.2, 0.8)));
      if (hit > 14) crack(t + R(0, 0.02), R(0.3, 0.6));
      if (hit > 22 && Math.random() < 0.6) squelch(t + 0.01, R(0.12, 0.25), 0.7);
    },
  };
}
