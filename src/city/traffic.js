// An illustration of traffic, not a model of measured flows. Pure logic: scene.js draws what this module moves.
// Streets, one-way rules, banned turns and signal positions are real; lane counts, signal timing and volumes are estimates.
import { unpack } from './geo.js';

const LANE = 3.1, LENGTH = 5, SPEED = [0, 5, 8.3, 11, 13, 13.5], CYCLE = 44, AMBER = 3;
/** Share of the busiest traffic for each hour: morning and evening peaks on working days, one late and flat peak at weekends. */
const WORKDAY = [.07, .05, .04, .04, .06, .16, .42, .85, 1, .74, .62, .62, .66, .66, .7, .84, .98, 1, .8, .58, .42, .32, .22, .12];
const WEEKEND = [.14, .1, .07, .05, .05, .07, .12, .2, .3, .42, .54, .62, .66, .66, .64, .62, .6, .56, .5, .42, .36, .3, .25, .19];
export function demand(hour, weekend = false) { const t = weekend ? WEEKEND : WORKDAY, i = Math.floor(hour) % 24, f = hour - Math.floor(hour); return t[i] + (t[(i + 1) % 24] - t[i]) * f; }

const turnOf = (a, b) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; }; // left is positive
export function path(pts, extra) {
  const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return { pts, cum, len: cum[cum.length - 1], cars: [], ...extra };
}
export function along(p, s, out) {
  let i = 1; while (i < p.cum.length - 1 && p.cum[i] < s) i++;
  const [a, b] = [p.pts[i - 1], p.pts[i]], l = p.cum[i] - p.cum[i - 1] || 1, t = (s - p.cum[i - 1]) / l;
  out.x = a[0] + (b[0] - a[0]) * t; out.y = a[1] + (b[1] - a[1]) * t; out.dx = (b[0] - a[0]) / l; out.dy = (b[1] - a[1]) / l; return out;
}
export const inRing = (r, x, y) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [a, b] = [r[i], r[j]]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
/** The street line moved sideways into its lane, and cut back from the junctions at both ends. */
function shift(pts, off, cut0, cut1) {
  const line = path(pts), out = [], q = {}, stops = [cut0, ...line.cum.filter((c) => c > cut0 + .5 && c < line.len - cut1 - .5), line.len - cut1];
  for (const s of stops) {
    along(line, s - .01, q); const [ax, ay] = [q.dx, q.dy]; along(line, s + .01, q);
    let nx = ay + q.dy, ny = -ax - q.dx; const n = Math.hypot(nx, ny) || 1, k = Math.min(1.4, 2 / n); nx = nx / n * k; ny = ny / n * k;
    out.push([q.x + nx * off, q.y + ny * off]);
  }
  return out;
}

export function network(data) {
  const roads = data.edges.map((e) => ({ a: e[0], b: e[1], rank: e[2], one: e[3] === 1, pts: unpack(e, data.unit, 4) }));
  const nodes = Array.from({ length: data.nodes }, (_, i) => ({ id: i, out: [], in: [], group: data.signals[i] ?? -1, users: [] })), edges = [];
  roads.forEach((r, i) => {
    const add = (from, to, pts) => { const lanes = r.rank > 4 || (r.one && r.rank > 3) ? 2 : 1, e = { id: edges.length, road: i, from, to, rank: r.rank, one: r.one, pts, lanes: [], count: lanes, next: [] }; edges.push(e); nodes[from].out.push(e); nodes[to].in.push(e); };
    add(r.a, r.b, r.pts); if (!r.one) add(r.b, r.a, [...r.pts].reverse());
  });
  const banned = new Set(data.bans.map((b) => b.join()));
  const joint = (n) => new Set([...n.in, ...n.out].map((e) => e.road)).size;
  for (const e of edges) {
    const l = path(e.pts), cut = (n) => Math.min(l.len * .3, joint(n) < 3 ? 1.5 : n.group >= 0 ? 10 : 7), q = {};
    along(l, 0, q); e.a0 = Math.atan2(q.dy, q.dx); along(l, l.len, q); e.a1 = Math.atan2(q.dy, q.dx);
    // Traffic keeps right. Lane 0 is the one nearest the middle of the road.
    for (let i = 0; i < e.count; i++) e.lanes.push(path(shift(e.pts, e.one ? (i - (e.count - 1) / 2) * LANE : LANE * (i + .55), cut(nodes[e.from]), cut(nodes[e.to])), { edge: e, lane: i, v: SPEED[e.rank], next: [] }));
  }
  const groups = [];
  for (const n of nodes) if (n.group >= 0) (groups[n.group] ??= { nodes: [], axis: 0, best: 0 }).nodes.push(n);
  for (const [i, g] of groups.entries()) {
    if (!g) continue; g.offset = i * 17 % CYCLE;
    const approach = g.nodes.flatMap((n) => n.in.filter((e) => nodes[e.from].group !== i)); for (const e of approach) if (e.rank > g.best) { g.best = e.rank; g.axis = e.a1; }
    for (const e of approach) { e.signal = g; e.phase = Math.abs(Math.sin(e.a1 - g.axis)) > .71 ? 1 : 0; }
    g.single = !approach.some((e) => e.phase === 1);
  }
  const paths = edges.flatMap((e) => e.lanes);
  for (const e of edges) {
    const n = nodes[e.to]; let go = n.out.filter((o) => o.road !== e.road && !banned.has(`${e.road},${o.road}`)); if (!go.length && n.out.length && !e.one) go = n.out.filter((o) => o.road === e.road);
    e.next = go; const turns = go.map((o) => turnOf(e.a1, o.a0));
    e.lanes.forEach((lane, i) => {
      const ok = go.filter((_, k) => e.count < 2 || (i === 0 ? turns[k] > -.5 : turns[k] < .5));
      for (const o of ok.length ? ok : go) {
        const t = turnOf(e.a1, o.a0), to = o.lanes[t < -.5 ? o.count - 1 : t > .5 ? 0 : Math.min(i, o.count - 1)], a = lane.pts.at(-1), b = to.pts[0], d = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const m = Math.min(d * .5, 9), c = [a[0] + Math.cos(e.a1) * m, a[1] + Math.sin(e.a1) * m], f = [b[0] - Math.cos(o.a0) * m, b[1] - Math.sin(o.a0) * m], pts = [];
        for (let k = 0; k <= 8; k++) { const u = k / 8, w = 1 - u; pts.push([0, 1].map((j) => w * w * w * a[j] + 3 * w * w * u * c[j] + 3 * w * u * u * f[j] + u * u * u * b[j])); }
        const link = path(pts, { link: true, edge: e, to, node: n, turn: t, v: Math.min(SPEED[Math.min(e.rank, o.rank)], Math.abs(t) > .5 ? 5 : 10) }); lane.next.push(link); paths.push(link);
      }
    });
  }
  return { nodes, edges, paths, groups, sources: edges.filter((e) => !nodes[e.from].in.length), metres: edges.reduce((s, e) => s + e.lanes.reduce((t, l) => t + l.len, 0), 0) };
}

const q0 = {};
export class Traffic {
  constructor(data, { max = 500, seed = 11 } = {}) {
    this.net = network(data); this.max = max; this.time = 0; this.cars = []; this.level = 0; let s = seed; this.rnd = () => (s = s * 16807 % 2147483647) / 2147483647;
    this.lanes = this.net.edges.flatMap((e) => e.lanes).filter((l) => l.len > 12); this.total = 0; this.steps = this.lanes.map((l) => (this.total += l.len * l.edge.rank ** 1.5));
  }
  /** Set how busy the streets are, from 0 to 1. */
  setLevel(level) { this.level = level; }
  get target() { return Math.round(this.max * this.level); }
  green(e, slack = 0) { const g = e.signal; if (g.single) return true; const t = (this.time + g.offset + slack) % CYCLE, half = CYCLE * .58; return e.phase ? t > half + AMBER && t < CYCLE - AMBER : t < half - AMBER; }
  pickNext(lane) {
    const ways = lane.next.filter((l) => !l.to.edge.shut); if (!ways.length) return null;
    // Bigger streets and straight on are likelier; full streets are avoided.
    const w = ways.map((l) => l.to.edge.rank ** 2 * (Math.abs(l.turn) < .5 ? 2.2 : 1) / (1 + (l.to.cars.length * 16 / l.to.len) ** 3) + 1e-4); let r = this.rnd() * w.reduce((a, b) => a + b, 0);
    return ways[w.findIndex((v) => (r -= v) <= 0)] ?? ways[0];
  }
  spawn(anywhere) {
    let lane, s = 0;
    if (!anywhere && this.net.sources.length) { const e = this.net.sources[Math.floor(this.rnd() * this.net.sources.length)]; lane = e.lanes[Math.floor(this.rnd() * e.count)]; }
    else { const r = this.rnd() * this.total; let i = this.steps.findIndex((v) => v >= r); lane = this.lanes[Math.max(0, i)]; s = this.rnd() * (lane.len - 4); }
    if (lane.edge.shut) return false;
    let k = lane.cars.findIndex((c) => c.s < s); if (k < 0) k = lane.cars.length;
    const front = lane.cars[k - 1], back = lane.cars[k]; if ((front && front.s - s < 11) || (back && s - back.s < 14)) return false;
    const car = { path: lane, s, v: lane.v * (front && front.s - s < 25 ? .3 : .7), next: this.pickNext(lane), wait: 0, size: 0, gone: false, keen: .85 + this.rnd() * .3, look: this.rnd() };
    lane.cars.splice(k, 0, car); this.cars.push(car); return true;
  }
  populate() { for (let i = 0; this.cars.length < this.target && i < this.max * 6; i++) this.spawn(true); }
  /** May the first car in this lane enter the junction? */
  clear(car, link, left) {
    const e = link.edge, n = link.node, room = link.to.cars.at(-1);
    if (room && room.s < LENGTH + 2.5 && room.v < 1.5 && car.wait < 30) return false;
    if (e.signal) { if (!this.green(e)) return false; }
    if (car.wait < 40 && this.life?.tramAt(n)) return false;
    if (n.in.length < 2) return true;
    if (car.wait < 25) for (const u of n.users) if (u !== e && Math.abs(Math.sin(u.a1 - e.a1)) > .4) return false;
    if (e.signal || n.group >= 0) return true;
    if (car.wait < 9) for (const o of n.in) {
      if (o === e || o.road === e.road || o.rank < e.rank || (o.rank === e.rank && turnOf(e.a1, o.a1) < .3)) continue; // same rank: give way to the right
      for (const l of o.lanes) { const f = l.cars[0]; if (f && f.v > 1 && (l.len - f.s) / f.v < 2.6) return false; }
    }
    return true;
  }
  /** Close the streets under a proposed building. Traffic finds other ways; returns the closed stretches. */
  setBlock(ring, touches) {
    const { edges, nodes } = this.net; let n = 0; for (const e of edges) { e.closed = !!ring && e.lanes.some((l) => l.pts.some((p, i) => i && touches(l.pts[i - 1], p, ring))); e.shut = e.closed; e.shutAhead = false; if (e.closed) n++; }
    // Streets that lead only to a closed street are avoided too.
    for (let more = n > 0; more;) { more = false; for (const e of edges) if (!e.shut && e.next.length && e.next.every((o) => o.shut)) { e.shut = e.shutAhead = more = true; } }
    for (const c of this.cars) { const e = c.path.edge; if ((c.path.link ? c.path.to.edge : e).closed) c.gone = true; else if (!c.path.link && c.next?.to.edge.shut) { c.next = this.pickNext(c.path); c.go = false; } }
    this.life?.setBlock(ring); return edges.filter((e) => e.closed);
  }
  step(dt) {
    this.time += dt; const moved = [];
    for (const p of this.net.paths) {
      const q = p.cars; if (!q.length) continue;
      for (let k = 0; k < q.length; k++) {
        const c = q[k], left = p.len - c.s; let gap = 1e3, lead = 0, hold = false, want = p.v * c.keen;
        const nx = p.link ? p.to : c.next;
        if (k) { gap = q[k - 1].s - c.s - LENGTH; lead = q[k - 1].v; }
        else if (nx) {
          const f = nx.cars.at(-1); if (f) { gap = left + f.s - LENGTH; lead = f.v; }
          else if (!p.link && nx.to.cars.length) { const g = nx.to.cars.at(-1); gap = left + nx.len + g.s - LENGTH; lead = g.v; }
          if (!p.link && left < 45 && !c.go) { if (!this.clear(c, nx, left)) { hold = true; const d = left - .5; if (d < gap) { gap = d; lead = 0; } } else if (left < Math.max(2, c.v * c.v / 7)) c.go = true; }
        }
        if (p.stops) for (const st of p.stops) { const d = st.at - c.s; if (st.x.inside && d > -.5 && d < gap && d > c.v * c.v / 14 - .5) { gap = d + .5; lead = 0; } }
        if (this.life && (p.rail || (p.link && p.node.rail))) { along(p, c.s, q0); const d = this.life.behindTram(q0); if (d < gap) { gap = d; lead = 0; } }
        if (!nx && p.edge.shutAhead && left < 25) c.gone = true;
        if (nx && nx.v < want) want = Math.min(want, Math.sqrt(nx.v * nx.v + 3.6 * left));
        const safe = 1.6 + Math.max(0, c.v * 1.15 + c.v * (c.v - lead) / 4.6), a = 2 * (1 - (c.v / want) ** 4 - (gap < .2 ? 25 : (safe / gap) ** 2));
        c.v = Math.max(0, c.v + Math.max(-8, a) * dt); if (k && c.s + c.v * dt > q[k - 1].s - LENGTH) c.v = 0;
        c.s += c.v * dt; if (hold && c.s >= p.len) { c.s = p.len - .01; c.v = 0; } c.wait = c.v < .4 ? c.wait + dt : 0; if (c.wait > 90) c.gone = true;
        c.size = c.gone ? c.size - dt * 2 : Math.min(1, c.size + dt * 2);
        if (c.size <= 0 && c.gone) moved.push(c); else if (c.s >= p.len) moved.push(c);
      }
    }
    for (const c of moved) {
      const p = c.path; p.cars.splice(p.cars.indexOf(c), 1);
      if (p.link) p.node.users.splice(p.node.users.indexOf(p.edge), 1);
      const nx = p.link ? p.to : c.next;
      if ((c.gone && c.size <= 0) || !nx) { c.out = true; continue; }
      c.s -= p.len; c.path = nx; c.go = false; nx.cars.push(c); if (nx.link) nx.node.users.push(nx.edge); else c.next = this.pickNext(nx);
    }
    if (moved.length) this.cars = this.cars.filter((c) => !c.out);
    this.life?.step(dt);
    const live = this.cars.length, aim = this.target;
    if (live < aim) for (let i = Math.min(12, aim - live); i > 0; i--) this.spawn(aim - live > aim * .08 || this.rnd() < .3);
    else if (live > aim * 1.04 + 2) for (let i = Math.min(12, live - aim); i > 0; i--) this.cars[Math.floor(this.rnd() * live)].gone = true;
  }
  /** Advance by real time in small, stable steps. */
  advance(dt) { for (let t = Math.min(dt, .2); t > 1e-4; t -= .05) this.step(Math.min(t, .05)); }
}
