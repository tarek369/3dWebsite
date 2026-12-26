import { ShapeUtils, Vector2 } from 'three';

/** Undo the delta encoding; returns [[x, y], ...] in metres. */
export function unpack(a, unit, from = 0) {
  const out = []; let x = 0, y = 0;
  for (let i = from; i < a.length; i += 2) { x += a[i]; y += a[i + 1]; out.push([x / unit, y / unit]); }
  return out;
}
const area = (r) => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
const wind = (r, ccw) => (area(r) > 0) === ccw ? r : [...r].reverse();

export function decode(data) {
  const u = data.unit;
  const buildings = data.buildings.map(([h, base, kind, rh, ...rings]) => {
    const r = rings.map((ring, i) => wind(unpack(ring, u), i === 0));
    const xs = r[0].map((p) => p[0]), ys = r[0].map((p) => p[1]);
    return { h: h / 10, base: base / 10, kind, rh: rh / 10, rings: r, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
  });
  const poly = (list) => list.map((rs) => rs.map((r, i) => wind(unpack(r, u), i === 0)));
  return { buildings, water: poly(data.water), green: poly(data.green), road: data.road.map((r) => ({ w: r[0], p: unpack(r, u, 1) })), tram: data.tram.map((r) => unpack(r, u)), cycle: data.cycle.map((r) => unpack(r, u)) };
}

/** Flat triangles for a polygon with holes. */
export function flat(rings, y, out) {
  const v = rings.map((r) => r.map((p) => new Vector2(p[0], p[1])));
  const all = rings.flat();
  for (const f of ShapeUtils.triangulateShape(v[0], v.slice(1))) for (const i of f) out.push(all[i][0], y, -all[i][1]);
}
export function ribbon(p, w, y, out) {
  for (let i = 0; i < p.length - 1; i++) {
    const [a, b] = [p[i], p[i + 1]], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nx = -(b[1] - a[1]) / l * w / 2, ny = (b[0] - a[0]) / l * w / 2;
    const v = (q, s) => [q[0] + nx * s, y, -(q[1] + ny * s)];
    out.push(...v(a, -1), ...v(b, -1), ...v(b, 1), ...v(a, -1), ...v(b, 1), ...v(a, 1));
  }
}

/** Triangles, edge lines and surface points for every building. */
export function buildCity(buildings, pointStep = 14) {
  const tri = [], line = [], pts = [];
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (const b of buildings) {
    const top = b.h - b.rh, outer = b.rings[0];
    b.rings.forEach((r, ri) => {
      for (let i = 0; i < r.length; i++) {
        const p = r[i], q = r[(i + 1) % r.length], [px, pz, qx, qz] = [p[0], -p[1], q[0], -q[1]];
        tri.push(px, b.base, pz, qx, b.base, qz, qx, top, qz, px, b.base, pz, qx, top, qz, px, top, pz);
        line.push(px, top, pz, qx, top, qz, px, b.base, pz, px, top, pz);
        if (ri) continue;
        const n = Math.hypot(px - qx, pz - qz) * (top - b.base) / pointStep + 1;
        for (let k = 0; k < n; k++) { const t = rnd(), s = rnd() ** .7; pts.push(px + (qx - px) * t, b.base + (top - b.base) * s, pz + (qz - pz) * t); }
      }
    });
    if (b.kind === 2) {
      const v = outer.map((p) => [p[0], top, -p[1]]), mid = (i, j) => [(v[i][0] + v[j][0]) / 2, b.h, (v[i][2] + v[j][2]) / 2];
      const m1 = mid(1, 2), m2 = mid(3, 0), t = (...a) => a.forEach((c) => tri.push(...c));
      t(v[0], v[1], m1); t(v[0], m1, m2); t(v[2], v[3], m2); t(v[2], m2, m1); t(v[1], v[2], m1); t(v[3], v[0], m2);
      line.push(...m1, ...m2, ...v[0], ...m2, ...v[3], ...m2, ...v[1], ...m1, ...v[2], ...m1);
    } else if (b.kind === 1) {
      const c = outer.reduce((s, p) => [s[0] + p[0] / outer.length, s[1] + p[1] / outer.length], [0, 0]);
      outer.forEach((p, i) => { const q = outer[(i + 1) % outer.length]; tri.push(p[0], top, -p[1], q[0], top, -q[1], c[0], b.h, -c[1]); });
    } else flat(b.rings, top, tri);
  }
  return { tri, line, pts };
}

const inside = (r, x, y) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [a, b] = [r[i], r[j]]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
export const footprintAt = (buildings, x, y) => buildings.find((b) => x >= b.box[0] && x <= b.box[2] && y >= b.box[1] && y <= b.box[3] && inside(b.rings[0], x, y));

/** Corners of the proposed block, counter-clockwise. */
export function blockRing({ x, y, w, d, r }) {
  const c = Math.cos(r * Math.PI / 180), s = Math.sin(r * Math.PI / 180);
  return [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([a, b]) => [x + a * c - b * s, y + a * s + b * c]);
}
/** Does the ray from point (x, y, z up) towards dir (scene axes) meet a solid? Heights are the eaves or flat-roof level. */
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
      if (t > .5 && t < 1e5 && s >= 0 && s <= 1) { const zz = z + dy * t; if (zz < b.h && zz >= b.base) return true; }
    }
  }
  return false;
}
