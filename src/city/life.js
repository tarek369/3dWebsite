// Trams, people walking and cyclists, as an illustration. Tracks, stops, paths and crossings are real; numbers and timing are estimates.
import { unpack } from './geo.js';
import { path, along, inRing } from './traffic.js';

const WALK = [.05, .03, .02, .02, .02, .05, .16, .42, .62, .6, .66, .8, .95, 1, .95, .92, .96, 1, .9, .7, .52, .38, .24, .12];
export const footfall = (hour) => { const i = Math.floor(hour) % 24, f = hour - Math.floor(hour); return WALK[i] + (WALK[(i + 1) % 24] - WALK[i]) * f; };
const CAR = 5, PIECE = 10; // metres

export class Life {
  constructor(data, traffic, { people = 500, bikes = 60, trams = 9 } = {}) {
    this.traffic = traffic; this.rnd = traffic.rnd; this.max = { walk: people, bike: bikes }; this.maxTrams = trams; this.shut = false;
    const u = data.unit;
    this.rails = data.tram.edges.map(([a, b, stops, ...c]) => path(unpack(c, u), { a, b, stops, next: [], fed: false }));
    for (const r of this.rails) { r.next = this.rails.filter((o) => o.a === r.b); for (const o of r.next) o.fed = true; }
    this.trams = [];
    this.crossings = []; this.paths = {}; this.who = { walk: [], bike: [] };
    for (const k of ['walk', 'bike']) {
      const at = Array.from({ length: data[k].nodes }, () => []), list = data[k].edges.map(([a, b, ...c]) => path(unpack(c, u), { a, b, cross: [] }));
      for (const p of list) { at[p.a].push(p); at[p.b].push(p); }
      for (const [i, s, road, m] of data[k].cross) list[i].cross.push({ s, x: this.crossing(road, m) });
      let sum = 0; this.paths[k] = { list, at, steps: list.map((p) => (sum += p.len)), sum };
    }
    this.nearRails();
    for (let i = 0; i < trams * 4 && this.trams.length < trams; i++) this.addTram(true);
  }
  /** Paths that cross a street at about the same place share one crossing. */
  crossing(road, m) {
    let x = this.crossings.find((c) => c.road === road && Math.abs(c.m - m) < 5); if (x) return x;
    x = { road, m, inside: 0, busy: 0, rest: 0, lanes: [], half: 3 }; this.crossings.push(x);
    const edges = this.traffic.net.edges.filter((e) => e.road === road), line = path(edges[0].pts), spot = along(line, m, {}), q = {};
    for (const e of edges) for (const l of e.lanes) {
      let best = 1e9, at = 0; for (let s = 0; s <= l.len; s += 1) { along(l, s, q); const d = (q.x - spot.x) ** 2 + (q.y - spot.y) ** 2; if (d < best) { best = d; at = s; } }
      x.lanes.push({ lane: l, at }); if (at > 5) (l.stops ??= []).push({ at: Math.min(at, l.len - .5) - 2, x });
      x.half = Math.max(x.half, e.one ? e.count * 1.55 + .8 : e.count * 3.1 + 1.2);
    }
    return x;
  }
  /** Mark the junctions and lanes that share space with the tram tracks. */
  nearRails() {
    const grid = new Set(), q = {}, key = (x, y) => `${Math.round(x / 4)},${Math.round(y / 4)}`;
    for (const r of this.rails) for (let s = 0; s < r.len; s += 2) { along(r, s, q); for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) grid.add(key(q.x + i * 4, q.y + j * 4)); }
    const { nodes, edges } = this.traffic.net;
    for (const e of edges) { const n = nodes[e.to], p = e.pts.at(-1); n.x = p[0]; n.y = p[1]; n.rail = grid.has(key(...p)); for (const l of e.lanes) for (let s = 0; s < l.len && !l.rail; s += 5) { along(l, s, q); l.rail = grid.has(key(q.x, q.y)); } }
  }
  addTram(anywhere) {
    const pool = anywhere ? this.rails.filter((r) => r.len > 80) : this.rails.filter((r) => !r.fed); if (!pool.length) return;
    const p = pool[Math.floor(this.rnd() * pool.length)], s = anywhere ? 32 + this.rnd() * (p.len - 40) : 0; if (p.shut || p.cars.some((t) => Math.abs(t.s - s) < 70)) return;
    const t = { path: p, s, v: 6, back: [], dwell: 0, done: -1, size: anywhere ? 1 : 0, at: [0, 1, 2].map(() => ({ x: 0, y: 0, dx: 1, dy: 0 })), next: this.fork(p), wait: 0 };
    p.cars.push(t); p.cars.sort((a, b) => b.s - a.s); this.trams.push(t); this.place(t);
  }
  fork(p) { const go = p.next.filter((n) => !n.shut); return go[Math.floor(this.rnd() * go.length)] || null; }
  place(t) {
    for (let k = 0; k < 3; k++) { let s = t.s - PIECE * (k + .5), p = t.path, i = t.back.length; while (s < 0 && i > 0) { p = t.back[--i]; s += p.len; } along(p, Math.max(0, s), t.at[k]); t.at[k].on = s >= 0; }
  }
  /** Free distance to anything in the strip ahead. */
  static ahead(me, x, y, reach) { const dx = x - me.x, dy = y - me.y, f = dx * me.dx + dy * me.dy; return f > 0 && f < reach && Math.abs(dx * me.dy - dy * me.dx) < 2.1 ? f : 1e3; }
  /** Room a car has behind a tram that shares its lane. */
  behindTram(me) { let gap = 1e3; for (const t of this.trams) for (const p of t.at) if (p.on && p.dx * me.dx + p.dy * me.dy > .5) gap = Math.min(gap, Life.ahead(me, p.x, p.y, 40) - PIECE / 2 - CAR / 2); return gap; }
  /** Is a tram in this junction, or about to enter it? */
  tramAt(n) {
    if (!n.rail) return false;
    for (const t of this.trams) { const h = t.at[0], d = Math.hypot(n.x - h.x, n.y - h.y); if (t.dwell <= 0 && d < 34 && t.v > 1 && (n.x - h.x) * h.dx + (n.y - h.y) * h.dy > 0) return true; if (t.v > .5 && t.at.some((p) => p.on && Math.hypot(n.x - p.x, n.y - p.y) < 11)) return true; }
    return false;
  }
  stepTrams(dt) {
    const cars = this.traffic.cars.filter((c) => c.path.rail || (c.path.link && c.path.node.rail)), q = {}; for (const c of cars) { along(c.path, c.s, q); c.px = q.x; c.py = q.y; }
    for (const t of [...this.trams]) {
      const p = t.path, left = p.len - t.s; let gap = 1e3;
      if (t.dwell > 0) { t.dwell -= dt; t.size = Math.min(1, t.size + dt); continue; }
      const stop = p.stops.find((s) => s > t.s - 1 && s > t.done); if (stop !== undefined) { const d = stop - t.s; if (d < 1.5) { t.dwell = 12 + this.rnd() * 8; t.done = stop + 1; t.v = 0; continue; } gap = d + .6; }
      const lead = p.cars[p.cars.indexOf(t) - 1], next = t.next?.cars.at(-1); if (lead) gap = Math.min(gap, lead.s - t.s - 38); else if (next) gap = Math.min(gap, left + next.s - 38);
      const h = t.at[0]; if (t.wait < 25) for (const c of cars) gap = Math.min(gap, Life.ahead(h, c.px, c.py, 45) - PIECE / 2 - CAR / 2 - 2.5);
      const want = Math.min(p.len < 70 || (left < 25 && t.next?.len < 70) ? 5.5 : 11, Math.sqrt(Math.max(0, 2 * 1.3 * (gap - .5))));
      t.v += Math.max(-4 * dt, Math.min(1.1 * dt, want - t.v)); if (t.v < .05) t.v = 0; t.s += t.v * dt; t.wait = t.v < .3 ? t.wait + dt : 0;
      t.size = t.gone || p.shut ? t.size - dt : Math.min(1, t.size + dt);
      if (t.s >= p.len || t.size <= 0) {
        p.cars.splice(p.cars.indexOf(t), 1);
        if (!t.next || t.size <= 0) { this.trams.splice(this.trams.indexOf(t), 1); continue; }
        t.s -= p.len; t.back.push(p); if (t.back.length > 4) t.back.shift(); t.path = t.next; t.path.cars.push(t); t.next = this.fork(t.path); t.done = -1;
      }
      this.place(t);
    }
    const want = Math.max(this.traffic.level < .08 ? 1 : 2, Math.round(this.maxTrams * Math.min(1, .35 + this.traffic.level * .7)));
    if (this.trams.length < want && this.rnd() < dt * .8) this.addTram(false);
  }
  /** Step out only when every car can still stop, or has already stopped. */
  safe(x) {
    if (x.rest > 0) return false; if (x.inside) return true;
    for (const { lane, at } of x.lanes) for (const c of lane.cars) { const d = at - c.s; if (d > -6 && d < 3) return false; if (d >= 3 && d < c.v * c.v / 5 + 5 && c.v > .5) return false; }
    return true;
  }
  add(k, anywhere) {
    const w = this.paths[k], r = this.rnd() * w.sum; let lo = 0, hi = w.steps.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (w.steps[m] < r) lo = m + 1; else hi = m; }
    const p = w.list[lo]; if (p.shut) return; const s = this.rnd() * p.len; if (p.cross.some((c) => Math.abs(c.s - s) < c.x.half + 1)) return;
    this.who[k].push({ path: p, s, dir: this.rnd() < .5 ? 1 : -1, pace: k === 'walk' ? 1.1 + this.rnd() * .5 : 3.8 + this.rnd() * 1.8, side: k === 'walk' ? (this.rnd() - .5) * 2.4 : .8, x: null, size: anywhere ? 1 : 0, gone: false });
  }
  stepPeople(k, dt) {
    const w = this.paths[k], list = this.who[k];
    for (let i = list.length - 1; i >= 0; i--) {
      const a = list[i], p = a.path; let go = true;
      if (!a.x) { for (const c of p.cross) { const d = (c.s - a.s) * a.dir - c.x.half; if (d > -.4 && d < .8) { if (this.safe(c.x)) { a.x = c; c.x.inside++; } else go = false; break; } } }
      else if ((a.s - a.x.s) * a.dir > a.x.x.half) { a.x.x.inside--; a.x = null; }
      if (go) a.s += a.dir * a.pace * dt * (a.x ? 1.25 : 1); a.still = !go;
      a.size = a.gone || p.shut ? a.size - dt * 2 : Math.min(1, a.size + dt * 2);
      if (a.size <= 0) { if (a.x) a.x.x.inside--; list[i] = list.at(-1); list.pop(); continue; }
      if (a.s <= 0 || a.s >= p.len) {
        if (a.x) { a.x.x.inside--; a.x = null; }
        const n = a.s <= 0 ? p.a : p.b, over = a.s <= 0 ? -a.s : a.s - p.len, ways = w.at[n].filter((o) => o !== p && !o.shut), o = ways[Math.floor(this.rnd() * ways.length)] || p;
        a.path = o; a.dir = o === p ? -a.dir : o.a === n ? 1 : -1; a.s = a.dir > 0 ? Math.min(over, o.len) : Math.max(0, o.len - over);
      }
    }
    const want = Math.round(this.max[k] * this.level[k]);
    if (list.length < want) for (let i = Math.min(20, want - list.length); i > 0; i--) this.add(k, false); else if (list.length > want * 1.05 + 2) for (let i = Math.min(20, list.length - want); i > 0; i--) list[Math.floor(this.rnd() * list.length)].gone = true;
  }
  level = { walk: 0, bike: 0 };
  /** hour 0 to 24, month 1 to 12, and the weather decide how many people are out. */
  setLevel(hour, month, weather) { const f = footfall(hour), cold = month < 4 || month > 10 ? .4 : 1; this.level = { walk: f * (weather === 'snow' ? .7 : 1), bike: Math.min(1, f * 1.1) * cold * (weather === 'snow' ? .3 : 1) }; }
  populate() { for (const k of ['walk', 'bike']) for (let i = 0; i < 4000 && this.who[k].length < this.max[k] * this.level[k]; i++) this.add(k, true); }
  /** Close paths and tracks that run under the proposed building. */
  setBlock(ring) { const hit = (p) => !!ring && p.pts.some((_, i) => i && touches(p.pts[i - 1], p.pts[i], ring)); for (const p of [...this.rails, ...this.paths.walk.list, ...this.paths.bike.list]) p.shut = hit(p); for (const t of this.trams) if (!t.next || t.next.shut) t.next = this.fork(t.path); }
  step(dt) {
    this.stepTrams(dt); this.stepPeople('walk', dt); this.stepPeople('bike', dt);
    // A busy crossing gives the cars a turn after 12 seconds.
    for (const x of this.crossings) { x.busy = x.inside ? x.busy + dt : 0; x.rest = x.busy > 12 ? 7 : x.rest - dt; }
  }
}
/** Does the line from a to b pass through the ring? */
export function touches(a, b, ring) { const l = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(l / 3)); for (let i = 0; i <= n; i++) if (inRing(ring, a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n)) return true; return false; }
