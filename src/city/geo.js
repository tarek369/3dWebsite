import { ShapeUtils, Vector2 } from 'three';

/** Undo the delta encoding; returns [[x, y], ...] in metres, or [[x, y, z], ...] with size 3. */
export function unpack(a, unit, from = 0, size = 2) {
  const out = [], at = [0, 0, 0];
  for (let i = from; i < a.length; i += size) { const p = []; for (let k = 0; k < size; k++) p.push((at[k] += a[i + k]) / unit); out.push(p); }
  return out;
}
const area = (r) => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
const wind = (r, ccw) => (area(r) > 0) === ccw ? r : [...r].reverse();

/** Streets, water and parks from the map file; roof faces from the buildings file. Each face is a solid from the ground up to its roof. */
export function decode(map, homes) {
  const u = map.unit, buildings = [];
  homes.buildings.forEach((faces, id) => {
    for (const f of faces) {
      const rings = f.map((r, i) => wind(unpack(r, homes.unit, 0, 3), i === 0)), xs = rings[0].map((p) => p[0]), ys = rings[0].map((p) => p[1]);
      buildings.push({ id, base: 0, h: Math.max(...rings[0].map((p) => p[2])), rings, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] });
    }
  });
  const poly = (list) => list.map((rs) => rs.map((r, i) => wind(unpack(r, u), i === 0)));
  return { buildings, water: poly(map.water), green: poly(map.green), plaza: poly(map.plaza), tree: unpack(map.tree, u), lamp: unpack(map.lamp, u), crossing: map.crossing.map(([x, y, a, w]) => ({ x: x / u, y: y / u, a: a * Math.PI / 180, w })), road: map.road.map((r) => ({ w: r[0], p: unpack(r, u, 1) })), tram: map.tram.map((r) => unpack(r, u)), cycle: map.cycle.map((r) => unpack(r, u)) };
}

/** Triangles for a polygon with holes, at height y or at each corner's own height. */
export function flat(rings, y, out) {
  const v = rings.map((r) => r.map((p) => new Vector2(p[0], p[1])));
  const all = rings.flat();
  for (const f of ShapeUtils.triangulateShape(v[0], v.slice(1))) for (const i of f) out.push(all[i][0], all[i][2] ?? y, -all[i][1]);
}
/** A flat strip of width w along the points, with mitred bends. */
export function ribbon(p, w, y, out) {
  const dir = (i) => { const [a, b] = [p[i], p[i + 1]], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
  const side = p.map((q, i) => {
    const a = dir(Math.max(0, i - 1)), b = dir(Math.min(p.length - 2, i)), nx = -(a[1] + b[1]), ny = a[0] + b[0], n = Math.hypot(nx, ny) || 1, k = w / 2 * Math.min(1.6, 2 / n) / n;
    return [[q[0] - nx * k, y, -(q[1] - ny * k)], [q[0] + nx * k, y, -(q[1] + ny * k)]];
  });
  for (let i = 0; i < p.length - 1; i++) { const [a, b] = [side[i], side[i + 1]]; out.push(...a[0], ...b[0], ...b[1], ...a[0], ...b[1], ...a[1]); }
}

/** Zebra stripes across a street, each stripe pointing along it. */
export function zebra({ x, y, a, w }, h, out) {
  const c = Math.cos(a), s = Math.sin(a), at = (l, k) => [x + c * l - s * k, h, -(y + s * l + c * k)];
  for (let k = -w / 2 + .5; k < w / 2 - .5; k += 1.3) { const p = [at(-1.6, k), at(1.6, k), at(1.6, k + .7), at(-1.6, k + .7)]; out.push(...p[0], ...p[1], ...p[2], ...p[0], ...p[2], ...p[3]); }
}

/** Triangles, edge lines and surface points for every building. `tone` holds one shade per corner, so neighbours differ a little. */
export function buildCity(buildings, pointStep = 14) {
  const tri = [], line = [], pts = [], tone = [], edges = new Map();
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (const b of buildings) {
    flat(b.rings, 0, tri); const shade = b.id * 7919 % 101 / 100; while (tone.length < tri.length / 3) tone.push(shade);
    for (const r of b.rings) for (let i = 0; i < r.length; i++) {
      let p = r[i], q = r[(i + 1) % r.length]; if (p[0] > q[0] || (p[0] === q[0] && p[1] > q[1])) [p, q] = [q, p];
      const k = `${p[0]},${p[1]},${q[0]},${q[1]}`, e = edges.get(k); if (e) e.push([p, q, shade]); else edges.set(k, [[p, q, shade]]);
    }
  }
  // Each roof edge drops a wall to the lower roof on its other side, or to the ground when nothing is there.
  for (const e of edges.values()) {
    e.sort((a, b) => b[0][2] + b[1][2] - a[0][2] - a[1][2]);
    const [p, q, shade] = e[0], low = e[1] || [[p[0], p[1], 0], [q[0], q[1], 0]], [px, pt, pz, qx, qt, qz] = [p[0], p[2], -p[1], q[0], q[2], -q[1]], pb = Math.min(pt, low[0][2]), qb = Math.min(qt, low[1][2]);
    line.push(px, pt, pz, qx, qt, qz); if (!e[1]) line.push(px, 0, pz, px, pt, pz);
    if (pt - pb < .01 && qt - qb < .01) continue;
    tri.push(px, pb, pz, qx, qb, qz, qx, qt, qz, px, pb, pz, qx, qt, qz, px, pt, pz); for (let i = 0; i < 6; i++) tone.push(shade);
    const n = Math.hypot(px - qx, pz - qz) * ((pt - pb + qt - qb) / 2) / pointStep + rnd();
    for (let k = 1; k < n; k++) { const t = rnd(), s = rnd() ** .7; pts.push(px + (qx - px) * t, (pb + (qb - pb) * t) * (1 - s) + (pt + (qt - pt) * t) * s, pz + (qz - pz) * t); }
  }
  return { tri, tone, line, pts };
}

const inside = (r, x, y) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [a, b] = [r[i], r[j]]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
export const footprintAt = (buildings, x, y) => buildings.find((b) => x >= b.box[0] && x <= b.box[2] && y >= b.box[1] && y <= b.box[3] && inside(b.rings[0], x, y));

/** Corners of the proposed block, counter-clockwise. */
export function blockRing({ x, y, w, d, r }) {
  const c = Math.cos(r * Math.PI / 180), s = Math.sin(r * Math.PI / 180);
  return [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([a, b]) => [x + a * c - b * s, y + a * s + b * c]);
}
/** Does the ray from point (x, y, z up) towards dir (scene axes) meet a solid? Sloping roofs are followed corner to corner. */
export function blocked(solids, [x, y, z], [dx, dy, dz]) {
  const ex = dx, ey = -dz;
  for (const b of solids) {
    if (b.h <= z) continue;
    const lim = dy > 1e-6 ? (b.h - z) / dy : 1e6;
    let t0 = .5, t1 = Math.min(lim, 1e5);
    for (const [o, d, lo, hi] of [[x, ex, b.box[0], b.box[2]], [y, ey, b.box[1], b.box[3]]]) {
      if (Math.abs(d) < 1e-9) { if (o < lo || o > hi) t1 = -1; continue; }
      const a = (lo - o) / d, c = (hi - o) / d; t0 = Math.max(t0, Math.min(a, c)); t1 = Math.min(t1, Math.max(a, c));
    }
    if (t0 > t1) continue;
    const r = b.rings[0];
    for (let i = 0; i < r.length; i++) {
      const p = r[i], q = r[(i + 1) % r.length], wx = q[0] - p[0], wy = q[1] - p[1], den = ex * wy - ey * wx;
      if (Math.abs(den) < 1e-9) continue;
      const t = ((p[0] - x) * wy - (p[1] - y) * wx) / den, s = ((p[0] - x) * ey - (p[1] - y) * ex) / den;
      if (t > .5 && t < 1e5 && s >= 0 && s <= 1) { const zz = z + dy * t; const top = p.length > 2 ? p[2] + (q[2] - p[2]) * s : b.h; if (zz < top && zz >= b.base) return true; }
    }
  }
  return false;
}
