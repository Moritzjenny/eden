// Run with Node 22.18+ from the repo root: node tools/flight_test.mjs
import assert from 'node:assert/strict';
import { freeStep, G } from '../aero.js';
import { airAt, skies, stickAxis, keyAxis } from '../conditions.js';
import { pull, inflateStep, openingMargin, flareHeight, OPEN_TIME, chuteStep, spiralTilt, CHUTE, touchdown } from '../chute.js';

const flat = () => 0, calm = { x: 0, y: 0, z: 0 }, dt = 1 / 60;
function suit(V = 60, gam = -0.4) {
  return { V, gam, cl: 0.5, h: 0, bank: 0, rollRate: 0, armed: true, stall: false, pos: {x: 0, y: 200, z: 0} };
}
const low = suit(38, -0.1), fast = suit(88, -1.45);
function opening(pilot, hz) {
  const p = { ...pilot };
  pull(p);
  let loss = 0;
  for (let i = 0; p.canopyT < OPEN_TIME; i++) {
    assert(i < 3 * hz);
    inflateStep(p, 1 / hz);
    loss -= p.V * Math.sin(p.gam) / hz;
  }
  return { loss, g: p.peakLoad };
}
for (const pilot of [low, fast, suit(), suit(9, 0.2)]) {
  const ref = opening(pilot, 60);
  for (const hz of [30, 120]) assert(Math.abs(opening(pilot, hz).loss - ref.loss) < 2);
  const before = structuredClone(pilot);
  assert(Math.abs(openingMargin(pilot, calm, flat) - (200 - ref.loss)) < 2);
  assert.deepEqual(pilot, before);
}
assert(opening(low, 60).loss < 20);
assert(opening(fast, 60).loss > 90);
assert(opening(low, 60).g < opening(fast, 60).g);
assert(openingMargin(low, calm, (x,z) => z * 0.5) < openingMargin(low, calm, flat) - 15);
assert(openingMargin({...fast, pos:{x:0, y:70, z:0}}, calm, flat) < 0);

const left = suit(), right = suit();
let y = 0;
for (let i = 0; i < 180; i++) {
  const before = G * y + left.V ** 2 / 2;
  const turn = freeStep(left, 0, -0.6, 2000, dt);
  assert.equal(turn, -freeStep(right, 0, 0.6, 2000, dt));
  y += left.V * Math.sin(left.gam) * dt;
  assert(G * y + left.V ** 2 / 2 < before);
}
assert(left.bank < -0.6 && left.bank === -right.bank);
const slow = suit(36);
freeStep(slow, 1, 0, 1000, dt);
assert(slow.stall);
for (let i = 0; i < 300; i++) freeStep(slow, -0.6, 0, 1000, dt);
assert(!slow.stall && slow.V > 46);

function wing() {
  return { dynamic:true, V:CHUTE.V0, gam:CHUTE.G0, h:0, cb:0, cbv:0, brake:0, front:0, tog:0, bu:0, cst:0, cstT:0, sto:0, cs:0 };
}
// Centre-first opening, with delayed filling on the low side of a bank.
const asymmetric = { ...suit(), bank: 0.7 };
pull(asymmetric);
while (asymmetric.canopyT < 1.45) inflateStep(asymmetric, dt);
assert.equal(asymmetric.cells.length, 7);
assert(asymmetric.cells[3] > 0.95 && asymmetric.cells[0] < asymmetric.cells[6]);
while (asymmetric.canopyT < OPEN_TIME) inflateStep(asymmetric, dt);
assert(asymmetric.cells.every(p => p > 0.9 && p <= 1));

const sink = s => -s.V * Math.sin(s.gam);
function hold(p, pitch, roll, seconds, hz = 60) {
  for (let i = 0; i < Math.round(seconds * hz); i++) {
    const kinetic = p.V ** 2 / 2;
    chuteStep(p, pitch, roll, 1 / hz);
    // A change of input can trade speed for height but can't add energy.
    assert(p.V ** 2 / 2 - G * sink(p) / hz < kinetic);
    assert(p.cells.every(x => x >= 0 && x <= 1));
  }
  return p;
}
const trim = hold(wing(), 0, 0, 12);
assert(Math.abs(trim.V - CHUTE.V0) < 0.05 && Math.abs(sink(trim) - 4.2) < 0.05);
const half = hold(wing(), 0.5, 0, 12), dive = hold(wing(), -1, 0, 12);
assert(half.V < trim.V && sink(half) < sink(trim) && !half.cst);
assert(dive.V > 16 && sink(dive) > 6);
for (const hz of [30, 60, 120]) {
  const flare = hold(wing(), 1, 0, 0.6, hz);
  assert(Math.abs(sink(flare)) < 1 && flare.V < 11 && flare.surge < -0.1);
  const deep = hold(wing(), 0.9, 0, 10, hz);
  hold(deep, 1, 0, 4, hz);
  assert(deep.cst === 1 && deep.pressure < 0.3 && sink(deep) > 8);
  hold(deep, 0, 0, 0.8, hz);
  assert(deep.cst === 2 && deep.cells[3] > deep.cells[0]);
  hold(deep, 0, 0, 1.2, hz);
  assert(!deep.cst && deep.surge > 0.5 && deep.V > trim.V);
}
const a = hold(wing(), 0.22, -0.55, 1.5), b = hold(wing(), 0.22, 0.55, 1.5);
assert(Math.abs(a.h + b.h) < 1e-6 && Math.abs(a.cb + b.cb) < 1e-6);
assert(Math.abs(a.left - 0.77) < 1e-5 && Math.abs(a.right - 0.22) < 1e-5);
assert(a.cells[6] < a.cells[0] && a.cells[0] === b.cells[6]);
hold(b, 0, -1, dt);
assert(b.cb > 0 && b.right > b.left); // inertia through a reversal
hold(b, 0, -1, 1);
assert(b.cb < 0 && b.left > b.right);
const gust = hold({ ...wing(), shear: 0.8 }, 0, 0, 2);
assert(gust.cb > 0.04 && gust.cells[0] < gust.cells[6]);
gust.shear = 0;
assert(Math.abs(hold(gust, 0, 0, 3).cb) < 0.01);

// The advisory includes slope and reaction time and must leave the live
// pressure buffer untouched while simulating a full brake stroke.
trim.pos = dive.pos = {x:0, y:10, z:0};
const snapshot = structuredClone(trim), cue = flareHeight(trim, calm, flat);
assert(cue > 2 && cue < 3 && flareHeight(dive, calm, flat) > cue);
assert(flareHeight(trim, calm, (x,z) => 0.1 * z) > cue);
assert.deepEqual(trim, snapshot);
let clearance = cue;
for (let i = 0; clearance > 0.4; i++) {
  assert(i < 180);
  chuteStep(trim, i >= 12 ? 1 : 0, 0, dt);
  clearance -= sink(trim) * dt;
}
assert.equal(touchdown({x:0, y:-sink(trim), z:trim.V * Math.cos(trim.gam)}, 0, 0, 0), 2);

// The centre inlets face down as the canopy reaches the axis of a tight
// spiral. Mirrored turns have the same pitch and bank in opposite directions.
for (const side of [-1, 1]) {
  const turn = wing();
  let tilt = 0;
  for (let i = 0; i < 840; i++) {
    chuteStep(turn, 0, i < 480 ? side : 0, dt);
    const prev = tilt;
    tilt = spiralTilt(turn, turn.surge, prev, dt);
    const pitch = turn.surge + tilt;
    assert(Math.abs(tilt - prev) <= 2.5 * dt + 1e-8);
    assert(pitch <= Math.PI / 2 + 1e-8);
    if (i === 20) assert.equal(tilt, 0);
    if (i === 120) assert(pitch > 0.5 && pitch < 1.1);
    if (i === 479) {
      assert(turn.cb * side > 1.2);
      assert(Math.sin(pitch) > 0.999);
      assert(Math.abs(Math.sin(turn.cb) * Math.cos(pitch)) < 0.01);
    }
  }
  assert(Math.abs(tilt) < 1e-6);
}
assert.equal(spiralTilt(half, half.surge, 0, dt), 0);
const canopy = wing(), spiral = wing();
for (let i = 0; i < 360; i++) {
  chuteStep(canopy, 1, 0, dt);
  chuteStep(spiral, 0, 1, dt);
}
assert.equal(canopy.cst, 1);
assert(spiral.cb > 1.2);
for (let i = 0; i < 360; i++) {
  chuteStep(canopy, 0, 0, dt);
  chuteStep(spiral, 0, i < 40 ? -0.5 : 0, dt);
}
assert(!canopy.cst && canopy.cs < 0.01 && canopy.V > 8);
assert(Math.abs(spiral.cb) < 0.05);
const v = { x: 10, y: -5, z: 0 };
assert.equal(touchdown(v, -0.3, 0, 0), 2);
assert.equal(touchdown(v, 0, 0, 0), 0);
assert.equal(touchdown(v, 0.7, 0, 0), -1);

const wind = {}, ridge = {};
const sample = (out, sky, terrain) => airAt(out, 'matterhorn', sky, 0, 80, 0, 4, terrain);
sample(wind, skies[0], flat);
sample(ridge, skies[0], flat);
assert.deepEqual(ridge, wind);
sample(ridge, skies[0], x => 0.4 * x);
assert(ridge.y > wind.y);
sample(wind, skies[2], flat);
assert.deepEqual(wind, calm);
assert.equal(stickAxis(0.02), 0);
assert.equal(stickAxis(-1), -1);
assert(keyAxis(0, 1, dt) > 0 && keyAxis(0, 1, dt) < 0.1);
console.log('Flight, opening, canopy, landing, wind and input checks passed.');
