// What bake_course.js bakes for each map: the box the lines are searched in, the parcours line and the three rivals.
// dp: weights of the line search (route_dp.js): agl/fade = how near the ground counts, wp = worth of nearness per metre,
// wt = cost of a second, wl = cost of a metre, wr = keep away from the lines found before, wturn = cost of a turn.
// end: the line ends on the cone above the landing field from which the canopy just makes it (dmin..dmax metres out:
// the nearer, the lower the pilot pulls and the sooner he is down).
const RIVALS = [
  { name: 'Rot', tint: '#ff4a3d', accent: '#ffd23d', canopy: ['#ff4a3d', '#ffd23d', '#ff4a3d', '#f4f1ea', '#ff4a3d', '#ffd23d', '#ff4a3d'] },
  { name: 'Blau', tint: '#3a8cff', accent: '#e8f3ff', canopy: ['#3a8cff', '#e8f3ff', '#3a8cff', '#1d4fa8', '#3a8cff', '#e8f3ff', '#3a8cff'] },
  { name: 'Grün', tint: '#3bd65a', accent: '#1a1c22', canopy: ['#3bd65a', '#1a1c22', '#3bd65a', '#f4f1ea', '#3bd65a', '#1a1c22', '#3bd65a'] },
];
// The Crack: to the lip of the alp above its head, down the slot, and on from its mouth (he comes out fast: the line goes on
// from as high as that speed is worth)
const CRACK = [
  { end: { x: -700, z: -2300, r: 60, y0: 1488, y1: 1530, h: 0.306, tol: 1, wd: 0.5 } },
  { fixed: [[-700, 1494, -2300], [-640, 1459, -2110], [-540, 1362, -2000], [-440, 1262, -1900], [-360, 1165, -1820], [-320, 1080, -1740], [-318, 990, -1620], [-320, 900, -1480]] },
  { start: [-320, 1060, -1480, 0] },
];
// Grande Dixence: out of the hover steep down to the lake, flat over the water before the wall, up over its crest and down its
// face (s: metres before the crest on the line from the machine to the middle of the dam, y: above the water at 2320 m)
const DIX = (() => {
  const P = (s, y) => [+(-58.4 - 0.0835 * s).toFixed(1), 2320 + y, +(1.1 + 0.9965 * s).toFixed(1)];
  return [{ fixed: [P(1320, 689), P(443, 72), P(360, 36), P(300, 17), P(250, 9), P(205, 7), P(160, 11), P(110, 24), P(60, 41), P(20, 54), P(-12, 58), P(-60, 36)], win: 30 },
    { start: [...P(-110, 0), 3.058] }];
})();
// Landwasser: out of the balloon (800 m over the gorge) in a long steep dive along the gorge of the Landwasser, high over its
// rims, for speed: the suit does not zoom, what carries him to the meadow behind the viaduct is the speed he brings through the
// arch. Pulled out over the last bend, through the arch over the river (10.2, -5.7: its crown 1050 m, the springing 1040 m,
// the river 987 m) square to the viaduct, and level over the trees by the river, turning towards the meadow, giving the speed
// away. The canopy at 35 m over the meadow, 80 m out
const LWA = [{ fixed: [[900, 1672, -560], [860, 1615, -470], [850, 1562, -380], [770, 1497, -300], [640, 1414, -240], [520, 1337, -185], [400, 1262, -135],
  [290, 1196, -105], [220, 1153, -88], [160, 1116, -74], [104, 1083, -70], [64, 1061, -52], [33, 1046, -30], [10.2, 1038, -5.7], [-8, 1037, 30], [-40, 1036, 75],
  [-90, 1036, 125], [-150, 1036, 180], [-210, 1036, 228]], win: 30 }];
// (the pilots of these lines: on the line through the arch, not what lies straight ahead while turning into it; after it a zoom
//  that only a slow target speed lets them fly; and no racer's late pull: the meadow lies above the river they come in over)
const LWP = { lineOnly: 1, VT: 36, vPull: 0 };
// Säntis: the helicopter hovers over the Altenalp at 2900 m, nose to the Äscher. Down into the bowl in front of the Ebenalp
// wall, then along its foot (the wall on the left, 50 m off) past the Äscher (a ring 40 m in front of its terrace, at the
// height of its roof), past the Wildkirchli and out over the slope down to Wasserauen
const SAE = [
  { end: { x: -230, z: 190, r: 50, y0: 1595, y1: 1650, h: 2.31, tol: 1, wd: 0.5 } },
  { fixed: [[-230, 1612, 190], [-177, 1590, 142], [-130, 1570, 115], [-87, 1548, 92], [-35, 1520, 62], [22, 1490, 33], [75, 1466, -5], [120, 1446, -45], [175, 1425, -80]], win: 30 },
  { start: [175, 1425, -80, 2.03] },
];
const bot = (k, dp, end, o = {}) => Object.assign({}, RIVALS[k], { dp, end }, o);
// The three rivals are three classes. Rot, the ace: the fastest line the terrain allows, in low and fast over the field, and
// the canopy out at the last moment, at whatever speed (vPull). Blau: fast, with some of the terrain on the way, a short
// flare before he pulls. Grün flies for the fun of it, close to the ground, and flares properly before he opens.
const FAST = { cmin: 12, agl: 24, fade: 100, wp: 0.15, wt: 110, wturn: 10 }, MID = { cmin: 12, agl: 24, fade: 100, wp: 0.5, wt: 70, wr: 1.5, wturn: 10 }, EASY = { cmin: 12, agl: 24, fade: 100, wp: 0.8, wt: 55, wr: 1.5, wturn: 10 };
// end: where the line hands over to the last metres: 250 to 450 m out, h0 above the field where he will pull and no higher
// further out than his suit needs to get there (c: the share of its best glide; the rest he pays with speed).
// Their landing points lie inside the circle.
const END_ACE = { c: 0.8, h0: 26, band: 40, dmin: 250, dmax: 450 }, END_MID = { c: 0.9, h0: 32, band: 45, dmin: 250, dmax: 450 }, END_EASY = { c: 1, h0: 40, band: 50, dmin: 250, dmax: 450 };
const ACE = { tol: 5, agl: 20, sag: 45, vPull: 999, aglHome: 22, aglPull: 18 }, PRO = { tol: 5, agl: 26, sag: 45, vPull: 56, aglHome: 26, aglPull: 22 }, AMA = { tol: 5, agl: 32, sag: 45, vPull: 50, aglHome: 34, aglPull: 26 };
module.exports = {
  jungfrau: {
    box: [-1500, -400, 6600, 7200], speeds: [50, 60, 68, 75, 82, 88],
    ring: { vmax: 82, dp: { cmin: 12, agl: 22, fade: 80, wp: 1, wl: 0.12, wturn: 10 }, end: { rl0: 60, rl1: 160, dmin: 250, dmax: 480 }, gap: 4.5, pilot: { tol: 12, agl: 24, sag: 45, aglFlare: 110, aglPull: 70 } },
    bots: [
      bot(0, FAST, END_ACE, { side: -5, lane: -14, land: [-3, 2], pilot: ACE }),
      bot(1, MID, END_MID, { side: 5, lane: 14, land: [3, -3], pilot: PRO }),
      bot(2, EASY, END_EASY, { side: 10, lane: 28, land: [1, 4], pilot: AMA }),
    ],
  },
  // the helicopter hovers above the summit of Piz Mezzaun, nose to the valley: the north face falls away below the skid
  engadin: {
    hover: [430, 3085, 3650, -2.96],
    box: [-2400, 0, 2600, 4600], speeds: [52, 60, 68, 75, 82, 90],
    ring: { vmax: 82, dp: { cmin: 12, agl: 22, fade: 80, wp: 1, wl: 0.12, wturn: 10 }, end: { rl0: 60, rl1: 160, dmin: 250, dmax: 500 }, gap: 4.5, pilot: { tol: 12, agl: 24, sag: 45, aglFlare: 110, aglPull: 70 } },
    bots: [
      bot(0, FAST, END_ACE, { seat: [-1, 0.6, 4, 1], lane: -14, land: [-3, 2], pilot: ACE }),
      bot(1, MID, END_MID, { seat: [1, 1.3, 6, 1], lane: 14, land: [3, -3], pilot: PRO }),
      bot(2, EASY, END_EASY, { seat: [-1, -1.1, 8, 1], lane: -28, land: [1, 4], pilot: AMA }),
    ],
  },
  // the helicopter stands in front of the Matterhorn's north face at 4320 m, nose to Zermatt: 7.3 km and 2700 m down to the
  // meadow by the valley station (with the ropes of three cable cars across the last kilometre)
  matterhorn: {
    hover: [-6880, 4320, 4560, 2.07],
    box: [-7500, 600, 400, 5300], speeds: [52, 60, 68, 75, 82, 90],
    ring: { vmax: 82, dp: { cmin: 12, agl: 22, fade: 80, wp: 1, wl: 0.12, wturn: 10 }, end: { rl0: 60, rl1: 160, dmin: 250, dmax: 500 }, gap: 4.5, pilot: { tol: 12, agl: 24, sag: 45, aglFlare: 110, aglPull: 70 } },
    bots: [
      bot(0, FAST, END_ACE, { seat: [-1, 0.6, 4, 1], lane: -14, land: [-3, 2], pilot: ACE }),
      bot(1, MID, END_MID, { seat: [1, 1.3, 6, 1], lane: 14, land: [3, -3], pilot: PRO }),
      bot(2, EASY, END_EASY, { seat: [-1, -1.1, 8, 1], lane: -28, land: [1, 4], pilot: AMA }),
    ],
  },
  // the parcours and one rival go down the wall into the Crack (the slot's own line, flown in a dive) and out over the alp to the lake
  walensee: {
    box: [-3000, -3700, 1500, 800], speeds: [52, 60, 68, 75, 82, 90, 100],
    ring: { dp: { cmin: 12, agl: 22, fade: 80, wp: 1, wl: 0.12, wturn: 10 }, end: { rl0: 60, rl1: 160, dmin: 250, dmax: 500 }, gap: 4, legs: CRACK, pilot: { tol: 12, agl: 24, sag: 45, aglFlare: 110, aglPull: 70 } },
    bots: [
      bot(0, FAST, END_ACE, { side: -5, lane: -14, land: [-3, 2], pilot: ACE }),
      bot(1, MID, END_MID, { side: 5, lane: 14, land: [3, -3], pilot: PRO }),
      bot(2, EASY, END_EASY, { side: 10, lane: 28, land: [1, 4], legs: CRACK, pilot: AMA }),
    ],
  },
  // the machine hovers over the Lac des Dix: the parcours and one rival go down to the water and up over the dam, the others straight over it
  // (a ring stands low over the water where the pull-up begins, and one over the crest)
  dixence: {
    hover: [-185, 3300, 1500, 3.058],
    box: [-1300, -2200, 1000, 1700], speeds: [52, 60, 68, 75, 82, 90, 100],
    ring: { dp: { cmin: 12, agl: 22, fade: 80, wp: 1, wl: 0.12, wturn: 10 }, end: { rl0: 60, rl1: 160, dmin: 250, dmax: 500 }, gap: 4, first: 7, marksAt: [[-75.5, 205.4, 10], [-58.1, -2.9, 10]], legs: DIX, pilot: { tol: 12, agl: 24, sag: 45, aglFlare: 110, aglPull: 70 } },
    bots: [
      bot(0, FAST, END_ACE, { seat: [-1, 0.6, 4, 1], lane: -14, land: [-3, 2], pilot: ACE }),
      bot(1, MID, END_MID, { seat: [1, 1.3, 6, 1], lane: 14, land: [3, -3], pilot: PRO }),
      bot(2, EASY, END_EASY, { seat: [-1, -1.1, 8, 1], lane: -28, land: [1, 4], legs: DIX, pilot: AMA }),
    ],
  },
  // Landwasser: out of the balloon down the gorge of the Landwasser, through the third arch of the viaduct (the one over the river,
  // rhb.js PASS_ARCH) and out over the river to the meadow; the line ends just behind the viaduct, the rest is the canopy's.
  // Rot and Blau go through the arch, Grün (for the view) over the viaduct.
  // Säntis: the parcours and Rot and Blau along the Ebenalp wall past the Äscher (SAE); Grün the way he likes
  saentis: {
    hover: [-2900, 2900, 1750, 2.114],
    box: [-3400, -800, 1500, 2300], speeds: [52, 60, 68, 75, 82, 90, 100],
    // the Ebenalpbahn: no line crosses its ropes (from the Äscher the slope falls faster than a suit; over the ropes there is no room)
    walls: [[[1073, -368], [-196, -148]]],
    ring: { dp: { cmin: 12, agl: 22, fade: 80, wp: 1, wl: 0.12, wturn: 10 }, end: { rl0: 60, rl1: 160, dmin: 250, dmax: 500 }, gap: 4, legs: SAE, marksAt: [[22, 33, 9, 1500]], pilot: { tol: 12, agl: 24, sag: 45, aglFlare: 110, aglPull: 70 } },
    bots: [
      bot(0, FAST, END_ACE, { seat: [-1, 0.6, 4, 1], lane: -14, land: [-3, 2], pilot: ACE }),
      bot(1, MID, END_MID, { seat: [1, 1.3, 6, 1], lane: 14, land: [3, -3], legs: SAE, pilot: PRO }),
      bot(2, EASY, END_EASY, { seat: [-1, -1.1, 8, 1], lane: -28, land: [1, 4], legs: SAE, pilot: AMA }),
    ],
  },
  landwasser: {
    hover: [1150, 1950, -760, -0.987],
    box: [-700, -1100, 1500, 600], speeds: [52, 60, 68, 75, 82, 90, 100],
    ring: { dp: { cmin: 12, agl: 22, fade: 80, wp: 1, wl: 0.12, wturn: 10 }, end: { rl0: 60, rl1: 160, dmin: 250, dmax: 500 }, gap: 4, legs: LWA, marksAt: [[10.2, -5.7, 7.5]], pilot: { tol: 12, agl: 24, sag: 45, aglFlare: 40, aglPull: 30, lineOnly: 1, VT: 36 } },
    bots: [
      bot(0, FAST, END_ACE, { lane: -10, land: [-3, 2], legs: LWA, pilot: Object.assign({}, ACE, LWP, { aglFlare: 30, aglPull: 25 }) }),
      bot(1, MID, END_MID, { lane: 14, land: [3, -3], margin: 60, legs: LWA, pilot: Object.assign({}, PRO, LWP, { aglFlare: 70, aglPull: 50 }) }),
      bot(2, EASY, END_EASY, { lane: 10, land: [1, 4], pilot: Object.assign({}, AMA, { vPull: 0, aglFlare: 40, aglPull: 30 }) }),
    ],
  },
};
