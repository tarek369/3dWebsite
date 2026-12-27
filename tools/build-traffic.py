"""Turn the street, signal and crossing extracts into public/city/traffic.json: a small road graph for the traffic illustration.

Usage: python3 tools/build-traffic.py <folder with segment.json and infrastructure.json from tools/fetch-overture.py>
One-way streets, banned turns, traffic signals, tram stops and paths are real OpenStreetMap data. Lane counts and signal timing are not
in the data, so they are estimated here and in src/city/traffic.js. Units are 0.2 m; +x is east, +y is north. Needs: shapely.
"""
import json, math, sys
from collections import Counter, defaultdict
from shapely.geometry import LineString, Point, box as shapely_box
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

lines = [LineString(e[4]) for e in raw]; tree = STRtree(lines)


# Trams run on their own one-way tracks and stop at the mapped stops. People and cyclists walk a two-way path network.
def cut(rows, two_way):
    """Pieces between shared connectors: [from, to, points]."""
    n = Counter(c['connector_id'] for r in rows for c in r['connectors']); out = []
    for r in rows:
        line = LineString([xy(c) for c in r['geometry']['coordinates']])
        at = [c for c in sorted(r['connectors'], key=lambda c: c['at']) if n[c['connector_id']] > 1 or c['at'] in (0, 1)]
        for p, q in zip(at, at[1:]):
            l = substring(line, p['at'], q['at'], normalized=True)
            if l.length > 1: out.append([p['connector_id'], q['connector_id'], list(l.coords)])
    return out


def compact(pieces):
    """Number the nodes, after dropping islands shorter than 250 m."""
    link = defaultdict(list)
    for e in pieces: link[e[0]].append(e); link[e[1]].append(e)
    seen, keep = set(), []
    for n in link:
        if n in seen: continue
        todo, part = [n], {}
        while todo:
            m = todo.pop()
            if m in seen: continue
            seen.add(m)
            for e in link[m]: part[id(e)] = e; todo += e[:2]
        if sum(LineString(e[2]).length for e in part.values()) > 250: keep += part.values()
    no = {n: i for i, n in enumerate(dict.fromkeys(n for e in keep for n in e[:2]))}
    return [[no[e[0]], no[e[1]], LineString(e[2]).simplify(.4)] for e in keep], len(no)


segments = [r for r in load('segment') if r['geometry']['type'] == 'LineString' and not any((v['value'] or 0) < 0 for v in r['level_rules'] or [])]
inside = lambda r: any(-900 < x < 1150 and -760 < y < 820 for x, y in map(xy, r['geometry']['coordinates']))
tram = []
for a, b, p in cut([r for r in segments if r['class'] == 'tram'], False):
    l = LineString(p).intersection(shapely_box(-1500, -1200, 1900, 1300))
    for k, q in enumerate(sorted(getattr(l, 'geoms', [l]), key=lambda g: LineString(p).project(Point(g.coords[0])))):
        if q.length > 1: whole = q.length > LineString(p).length - 1; tram.append([a if whole or q.distance(Point(p[0])) < 1 else f'{a}{b}{k}', b if whole or q.distance(Point(p[-1])) < 1 else f'{b}{a}{k}', q.simplify(.3)])
tram_no = {n: i for i, n in enumerate(dict.fromkeys(n for t in tram for n in t[:2]))}
halts = points('stop_position')
tram = [[tram_no[a], tram_no[b], l, sorted(round(l.project(h), 1) for h in halts if l.distance(h) < 2.5)] for a, b, l in tram]
walk, walk_n = compact(cut([r for r in segments if r['class'] in ('footway', 'pedestrian', 'path', 'living_street') and inside(r)], True))
bike, bike_n = compact(cut([r for r in segments if r['class'] == 'cycleway' and inside(r)], True))


def meets(paths):
    """Where a path crosses a street: [path, metres along it, street, metres along that]."""
    out = []
    for i, (_, _, l) in enumerate(paths):
        for j in tree.query(l):
            if raw[j][2] < 2: continue
            x = l.intersection(lines[j])
            for p in getattr(x, 'geoms', [x]):
                if p.geom_type == 'Point': out.append([i, round(l.project(p), 1), int(j), round(lines[j].project(p), 1)])
    return out


def pack(c):
    out, px, py = [], 0, 0
    for x, y in c: x, y = round(x * UNIT), round(y * UNIT); out += [x - px, y - py]; px, py = x, y
    return out


# edges: [from, to, rank, one-way, x0, y0, dx, dy, ...]; signals: node to controller; bans: [edge, edge] turns
# tram: [from, to, [stops], x0, y0, ...]; walk and bike: paths [from, to, x0, y0, ...] and the places where they cross a street
json.dump({'unit': UNIT, 'source': 'Overture Maps 2026-12-16.0', 'licence': '© OpenStreetMap contributors, ODbL 1.0, https://opendatacommons.org/licenses/odbl/1-0/', 'nodes': len(ids), 'signals': control, 'bans': bans, 'tram': {'nodes': len(tram_no), 'edges': [[a, b, h, *pack(l.coords)] for a, b, l, h in tram]},
           'walk': {'nodes': walk_n, 'edges': [[a, b, *pack(l.coords)] for a, b, l in walk], 'cross': meets(walk)},
           'bike': {'nodes': bike_n, 'edges': [[a, b, *pack(l.coords)] for a, b, l in bike], 'cross': meets(bike)},
           'edges': [[ids[e[0]], ids[e[1]], e[2], e[3], *pack(l.simplify(.3).coords)] for e, l in zip(raw, lines)]},
          open('public/city/traffic.json', 'w'), separators=(',', ':'))
print(len(raw), 'edges', len(ids), 'nodes', round(sum(l.length for l in lines)), 'm,', len(names), 'signal groups over', len(lit), 'nodes,', len(bans), 'bans,', 'one-way', sum(e[3] for e in raw))
print('tram', len(tram), 'pieces,', sum(len(t[3]) for t in tram), 'stops; walk', len(walk), round(sum(w[2].length for w in walk)), 'm,', len(meets(walk)), 'street crossings; bike', len(bike), round(sum(w[2].length for w in bike)), 'm,', len(meets(bike)), 'street crossings')
