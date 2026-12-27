import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dayInfo, sunAt, tallinnInstant, tallinnParts, sunVector, dayOfYear, fromDayOfYear } from '../src/city/sun.js';
import { decode, blocked, blockRing, buildCity, footprintAt } from '../src/city/geo.js';

const near = (a, b, e) => assert.ok(Math.abs(a - b) <= e, `${a} is not within ${e} of ${b}`);
test('day length and noon height in Tallinn', () => {
  const dec = dayInfo({ y: 2026, m: 12, d: 21 }), jun = dayInfo({ y: 2026, m: 6, d: 21 });
  near(dec.minutes, 363, 3); near(jun.minutes, 1120, 4);
  near(dec.noonAlt, 90 - 59.4385 - 23.44, .3); near(jun.noonAlt, 90 - 59.4385 + 23.44, .3); // geometry: 90 - latitude ± axial tilt
  assert.equal(Math.floor(dec.set), 15);
});
test('Tallinn clock survives summer time', () => {
  assert.equal(tallinnInstant({ y: 2026, m: 12, d: 21 }, 12).toISOString(), '2026-12-21T10:00:00.000Z');
  assert.equal(tallinnInstant({ y: 2026, m: 6, d: 21 }, 12).toISOString(), '2026-06-21T09:00:00.000Z');
  near(tallinnParts(tallinnInstant({ y: 2026, m: 3, d: 29 }, 14.5)).h, 14.5, .01);
  assert.deepEqual(fromDayOfYear(2026, dayOfYear({ y: 2026, m: 12, d: 26 })), { y: 2026, m: 12, d: 26 });
});
test('sun points south at noon and east in the morning', () => {
  const d = { y: 2026, m: 3, d: 20 }, n = sunVector(sunAt(tallinnInstant(d, dayInfo(d).noon))), m = sunVector(sunAt(tallinnInstant(d, 8)));
  assert.ok(n[2] > .7 && Math.abs(n[0]) < .02); assert.ok(m[0] > .5);
});
test('a 60 m block shades a point to its north, not to its south', () => {
  const b = { x: 0, y: 0, w: 30, d: 20, h: 60, r: 0 }, solid = [{ h: 60, base: 0, rings: [blockRing(b)], box: [-15, -10, 15, 10] }], v = sunVector({ alt: 7, az: 180 });
  assert.equal(blocked(solid, [0, 200, 2], v), true); assert.equal(blocked(solid, [0, -200, 2], v), false);
  assert.equal(blocked(solid, [0, 600, 2], v), false); // the shadow ends at about 472 m
});
test('city data decodes, and the watched window is outdoors', () => {
  const c = decode(...['tallinn', 'buildings'].map((n) => JSON.parse(readFileSync(`public/city/${n}.json`))));
  assert.ok(c.buildings.length > 2000); assert.ok(c.buildings.every((b) => b.h > b.base && b.rings[0].length > 2));
  assert.equal(footprintAt(c.buildings, 385.4, 196.6), undefined);
  const g = buildCity(c.buildings); assert.equal(g.tri.length % 9, 0); assert.ok(!g.tri.some(Number.isNaN));
});
