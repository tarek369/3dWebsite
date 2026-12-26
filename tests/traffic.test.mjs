import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Traffic, network, along, demand } from '../src/city/traffic.js';
import { Life, touches } from '../src/city/life.js';
import { blockRing } from '../src/city/geo.js';

const data = JSON.parse(readFileSync('public/city/traffic.json'));
test('streets keep their direction and cars keep right', () => {
  const n = network(data), q = {}, mid = {};
  for (const e of n.edges) { const d = data.edges[e.road]; if (d[3]) assert.deepEqual([e.from, e.to], [d[0], d[1]]); }
  const e = n.edges.find((x) => !x.one && x.lanes[0].len > 80); along(e.lanes[0], 40, q); const line = { pts: e.pts, cum: e.pts.reduce((c, p, i) => [...c, i ? c[i - 1] + Math.hypot(p[0] - e.pts[i - 1][0], p[1] - e.pts[i - 1][1]) : 0], []) };
  let best = 1e9; for (let s = 0; s < line.cum.at(-1); s++) { const m = along(line, s, {}), d = Math.hypot(m.x - q.x, m.y - q.y); if (d < best) { best = d; Object.assign(mid, m); } }
  assert.ok(best > 1 && best < 3); assert.ok((q.x - mid.x) * mid.dy - (q.y - mid.y) * mid.dx > 0, 'offset is to the right of travel');
});
test('the busiest hours are the working-day peaks and nights are quiet', () => {
  assert.ok(demand(8) > .95 && demand(17) > .95 && demand(3) < .06 && demand(8, true) < demand(8));
});
test('ten minutes of peak traffic: no overlaps, nobody runs a red light, the streets keep moving', () => {
  const t = new Traffic(data, { max: 500 }); t.setLevel(1); t.populate(); let overlaps = 0, red = 0, checks = 0, moving = 0;
  const before = new Map();
  for (let i = 0; i < 12000; i++) {
    for (const c of t.cars) before.set(c, c.path);
    t.step(.05);
    for (const c of t.cars) { const p = before.get(c); if (p && p !== c.path && !p.link && p.edge.signal && !t.green(p.edge) && !t.green(p.edge, -4.5)) red++; }
    if (i % 200 === 0) for (const p of t.net.paths) for (let k = 1; k < p.cars.length; k++) { checks++; if (p.cars[k - 1].s - p.cars[k].s < 4.4) overlaps++; }
    if (i > 11000 && i % 100 === 0) moving += t.cars.filter((c) => c.v > 1).length / t.cars.length / 10;
  }
  assert.ok(checks > 1000); assert.equal(red, 0); assert.ok(overlaps / checks < .005, `${overlaps} of ${checks} overlap`);
  assert.ok(moving > .35, `${Math.round(moving * 100)}% moving`); assert.ok(t.cars.length > 440, `${t.cars.length} cars`);
  t.setLevel(.04); for (let i = 0; i < 1600; i++) t.step(.05); assert.ok(t.cars.length < 40, `${t.cars.length} at night`);
});

const town = (cars = 500) => { const t = new Traffic(data, { max: cars }); t.life = new Life(data, t, { people: 500, bikes: 60, trams: 9 }); t.setLevel(1); t.life.setLevel(13, 6, 'clear'); t.populate(); t.life.populate(); return t; };
test('with trams, people and cyclists: nobody is run over and the streets keep moving', () => {
  const t = town(), q = {}, w = {}; let hits = 0, looks = 0, trams = 0, crossed = 0, moving = 0, inside = 0;
  for (let i = 0; i < 9600; i++) {
    t.step(.05); trams = Math.max(trams, t.life.trams.length); const now = t.life.crossings.reduce((s, x) => s + x.inside, 0); assert.ok(t.life.crossings.every((x) => x.inside >= 0)); if (now > inside) crossed++; inside = now;
    if (i % 10 === 0) for (const k of ['walk', 'bike']) for (const a of t.life.who[k]) if (a.x) { along(a.path, a.s, w); looks++; for (const { lane } of a.x.x.lanes) for (const c of lane.cars) { along(lane, c.s, q); if (c.v > 2 && Math.hypot(q.x - w.x, q.y - w.y) < 2) hits++; } }
    if (i > 8600 && i % 100 === 0) moving += t.cars.filter((c) => c.v > 1).length / t.cars.length / 10;
  }
  assert.ok(crossed > 100 && looks > 500, `${crossed} crossings, ${looks} checks`); assert.ok(hits / looks < .01, `${hits} close calls in ${looks} checks`);
  assert.ok(trams >= 5, `${trams} trams`); assert.ok(moving > .35, `${Math.round(moving * 100)}% moving`);
});
test('a building on a street closes it and cars drive elsewhere', () => {
  const t = town(300), e = t.net.edges.find((x) => x.rank === 4 && x.lanes[0].len > 80 && x.next.length), p = along(e.lanes[0], 40, {}), ring = blockRing({ x: p.x, y: p.y, w: 34, d: 24, r: 0 });
  const closed = t.setBlock(ring, touches); assert.ok(closed.includes(e)); for (let i = 0; i < 400; i++) t.step(.05);
  for (let i = 0; i < 2400; i++) { t.step(.05); if (i % 50 === 0) for (const x of closed) for (const l of x.lanes) assert.equal(l.cars.length, 0); }
  assert.ok(t.cars.length > 250); t.setBlock(null, touches); for (let i = 0; i < 2400; i++) t.step(.05); assert.ok(t.net.edges.every((x) => !x.shut));
});
