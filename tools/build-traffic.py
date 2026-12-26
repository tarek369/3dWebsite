"""Turn the street, signal and crossing extracts into public/city/traffic.json: a small road graph for the traffic illustration.

Usage: python3 tools/build-traffic.py <folder with segment.json and infrastructure.json from tools/fetch-overture.py>
One-way streets, banned turns, traffic signals and crossings are real OpenStreetMap data. Lane counts and signal timing are not
in the data, so they are estimated here and in src/city/traffic.js. Units are 0.2 m; +x is east, +y is north. Needs: shapely.
"""
import json, math, sys
from collections import Counter, defaultdict
from shapely.geometry import LineString, Point
from shapely.ops import substring
from shapely.strtree import STRtree

src = sys.argv[1]
load = lambda n: json.load(open(f'{src}/{n}.json'))
LAT, LON, UNIT = 59.4385, 24.7540, 5
KX, KY = 111320 * math.cos(math.radians(LAT)), 111320
xy = lambda c: ((c[0] - LON) * KX, (c[1] - LAT) * KY)
RANK = {'primary': 5, 'secondary': 4, 'tertiary': 3, 'unclassified': 2, 'residential': 2, 'living_street': 1}


def heading(r):
    """1 forward only, -1 backward only, 0 both, None closed to cars."""
    f = b = True
    for a in r['access_restrictions'] or []:
        w = a.get('when') or {}
        if a.get('between') or w.get('during') or w.get('vehicle') or w.get('using') or w.get('recognized'): continue
        if w.get('mode') and not {'motor_vehicle', 'car', 'vehicle'} & set(w['mode']): continue
        if a['access_type'] == 'denied':
            if w.get('heading') != 'backward': f = False
            if w.get('heading') != 'forward': b = False
        elif a['access_type'] in ('allowed', 'designated') and w.get('mode'):
            if w.get('heading') != 'backward': f = True
            if w.get('heading') != 'forward': b = True
    return 0 if f and b else 1 if f else -1 if b else None


# Cut every street at its junctions.
raw = []  # [from, to, rank, one-way, points, segment id]
use = Counter()
streets = [(r, h) for r in load('segment') if r['class'] in RANK and r['geometry']['type'] == 'LineString' and (h := heading(r)) is not None]
for r, _ in streets: use.update({c['connector_id'] for c in r['connectors']})
for r, h in streets:
    line = LineString([xy(c) for c in r['geometry']['coordinates']])
    cuts = [c for c in sorted(r['connectors'], key=lambda c: c['at']) if use[c['connector_id']] > 1 or c['at'] in (0, 1)]
    for a, b in zip(cuts, cuts[1:]):
        p = list(substring(line, a['at'], b['at'], normalized=True).coords)
        if a['connector_id'] == b['connector_id'] or len(p) < 2: continue
        e = [a['connector_id'], b['connector_id'], RANK[r['class']], h, p, r['id']]
        raw.append(e if h >= 0 else [e[1], e[0], e[2], 1, p[::-1], e[5]])

# Join pieces that merely continue the same street.
ban_at = {c['connector_id'] for r, _ in streets for t in r['prohibited_transitions'] or [] for c in t['sequence']}
changed = True
while changed:
    changed = False; at = defaultdict(list)
    for e in raw: at[e[0]].append(e); at[e[1]].append(e)
    for n, es in at.items():
        if len(es) != 2 or es[0] is es[1] or n in ban_at: continue
        a, b = es
        if a[2:4] != b[2:4]: continue
        if a[3]:
            if a[0] == n: a, b = b, a
            if a[1] != n or b[0] != n: continue
        else:
            if a[0] == n: a[:] = [a[1], a[0], *a[2:4], a[4][::-1], a[5]]
            if b[1] == n: b[:] = [b[1], b[0], *b[2:4], b[4][::-1], b[5]]
        if a[0] == b[1]: continue
        a[1], a[4] = b[1], a[4] + b[4][1:]; raw = [e for e in raw if e is not b]; changed = True; break

# Keep the main connected network and drop short stubs that lead nowhere inside the district.
inner = lambda p: -780 < p[0] < 1000 and -640 < p[1] < 700
while True:
    deg = Counter(n for e in raw for n in e[:2]); keep = []
    for e in raw:
        ends = [(e[0], e[4][0]), (e[1], e[4][-1])]
        if any(deg[n] == 1 and inner(p) for n, p in ends): continue
        keep.append(e)
    if len(keep) == len(raw): break
    raw = keep
seen, parts = {}, 0
near = defaultdict(set)
for e in raw: near[e[0]].add(e[1]); near[e[1]].add(e[0])
for n in near:
    if n in seen: continue
    parts += 1; todo = [n]
    while todo:
        m = todo.pop()
        if m in seen: continue
        seen[m] = parts; todo += near[m]
main = Counter(seen.values()).most_common(1)[0][0]
raw = [e for e in raw if seen[e[0]] == main]
ids = {n: i for i, n in enumerate(dict.fromkeys(n for e in raw for n in e[:2]))}
pos = {}
for e in raw: pos[ids[e[0]]] = e[4][0]; pos[ids[e[1]]] = e[4][-1]
deg = Counter(ids[n] for e in raw for n in e[:2])

# Signals: junction nodes near a mapped signal, grouped into one controller when they are close together.
infra = load('infrastructure'); points = lambda c: [Point(xy(r['geometry']['coordinates'])) for r in infra if r['class'] == c and r['geometry']['type'] == 'Point']
lit = set()
for s in points('traffic_signals'):
    c = [(math.dist((s.x, s.y), pos[n]), n) for n in pos if deg[n] > 2]; d, n = min(c)
    if d < 32: lit.add(n)
group = {n: n for n in lit}
def root(n):
    while group[n] != n: n = group[n]
    return n
for a in lit:
    for b in lit:
        if a < b and math.dist(pos[a], pos[b]) < 34: group[root(b)] = root(a)
names = {r: i for i, r in enumerate(sorted({root(n) for n in lit}))}
control = {n: names[root(n)] for n in lit}

bans = []
for r, _ in streets:
    for t in r['prohibited_transitions'] or []:
        if len(t['sequence']) != 1 or (t.get('when') or {}).get('during'): continue
        c, to = t['sequence'][0]['connector_id'], t['sequence'][0]['segment_id']
        bans += [[i, j] for i, a in enumerate(raw) for j, b in enumerate(raw) if a[5] == r['id'] and b[5] == to and c in a[:2] and c in b[:2]]

lines = [LineString(e[4]) for e in raw]; tree = STRtree(lines); cross = {}
for p in points('crossing'):
    i = tree.nearest(p)
    if lines[i].distance(p) < 4:
        s = lines[i].project(p)
        if 6 < s < lines[i].length - 6 and all(abs(s - q) > 8 for q in cross.get(i, [])): cross.setdefault(int(i), []).append(round(s, 1))


def pack(c):
    out, px, py = [], 0, 0
    for x, y in c: x, y = round(x * UNIT), round(y * UNIT); out += [x - px, y - py]; px, py = x, y
    return out


# edges: [from, to, rank, one-way, x0, y0, dx, dy, ...]; signals: node to controller; bans: [edge, edge] turns; crossings: edge to metres along it
json.dump({'unit': UNIT, 'source': 'Overture Maps 2026-12-16.0', 'nodes': len(ids), 'signals': control, 'bans': bans, 'crossings': cross,
           'edges': [[ids[e[0]], ids[e[1]], e[2], e[3], *pack(l.simplify(.3).coords)] for e, l in zip(raw, lines)]},
          open('public/city/traffic.json', 'w'), separators=(',', ':'))
print(len(raw), 'edges', len(ids), 'nodes', round(sum(l.length for l in lines)), 'm,', len(names), 'signal groups over', len(lit), 'nodes,', len(bans), 'bans,', sum(map(len, cross.values())), 'crossings; one-way', sum(e[3] for e in raw))
