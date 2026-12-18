// Run with Node 22.18+ from the repo root: node tools/flight_test.mjs
import assert from 'node:assert/strict';
import { freeStep, G } from '../aero.js';
import { airAt, skies, stickAxis, keyAxis } from '../conditions.js';
import { pull, inflateStep, openingMargin, OPEN_TIME, chuteStep, CHUTE, touchdown } from '../chute.js';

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
