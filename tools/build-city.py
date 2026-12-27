"""Turn raw Overture/OpenStreetMap extracts into public/city/tallinn.json: water, parks, squares, streets, tram lines, cycleways, trees, street lamps and crossings.
Buildings come from tools/build-buildings.py.

Usage: python3 tools/build-city.py <folder with water, land, land_use, segment and infrastructure .json files>
Fetch the inputs first with tools/fetch-overture.py. Units in the output are 0.2 m; +x is east, +y is north.
Needs: shapely, and public/city/buildings.json to keep trees out of buildings.
"""
import json, math, sys
from shapely import make_valid
from shapely import STRtree
from shapely.geometry import LineString, Point, Polygon, box, shape
from shapely.ops import transform

src = sys.argv[1]
load = lambda n: json.load(open(f'{src}/{n}.json'))
LAT, LON = 59.4385, 24.7540
KX, KY = 111320 * math.cos(math.radians(LAT)), 111320
UNIT = 5  # output steps per metre
project = lambda g: transform(lambda x, y, z=None: ((x - LON) * KX, (y - LAT) * KY), g)


def polys(g):
    if g.is_empty: return []
    if g.geom_type == 'Polygon': return [g]
    return [p for q in getattr(g, 'geoms', []) for p in polys(q)]


def pack(coords):
    """Delta-encoded flat list: x0, y0, dx, dy, ..."""
    out, px, py = [], 0, 0
    for x, y in coords:
        x, y = round(x * UNIT), round(y * UNIT)
        out += [x - px, y - py]; px, py = x, y
    return out


rings = lambda p: [pack(r.coords[:-1]) for r in (p.exterior, *p.interiors)]
clip = lambda name, area, keep, tol, small: [rings(q) for r in load(name) if keep(r)
    for p in polys(make_valid(project(shape(r['geometry']))).intersection(area)) for q in [p.simplify(tol)] if q.area > small]
water = clip('water', box(-3000, -2000, 3000, 4000), lambda r: True, 1.5, 200)
green = clip('land_use', box(-1000, -760, 1000, 900), lambda r: r['subtype'] in ('park', 'cemetery') or r['class'] in ('grass', 'park'), 1, 400)
plaza = clip('land_use', box(-1000, -760, 1000, 900), lambda r: r['class'] in ('pedestrian', 'plaza'), .6, 150)
WIDTH = {'primary': 15, 'secondary': 12, 'tertiary': 9, 'residential': 7, 'living_street': 5, 'unclassified': 6, 'pedestrian': 5}
lines = {'road': [], 'tram': [], 'cycle': []}
for r in load('segment'):
    g = project(shape(r['geometry']))
    if g.geom_type != 'LineString': continue
    xy = pack(g.simplify(.4).coords)
    if r['class'] in WIDTH: lines['road'].append([WIDTH[r['class']], *xy])
    elif r['class'] == 'tram': lines['tram'].append(xy)
    elif r['class'] == 'cycleway': lines['cycle'].append(xy)

# Trees: every mapped tree, plus tree rows filled at an even spacing. Trees that would stand inside a building are left out.
homes = json.load(open('public/city/buildings.json'))
def unpack3(ring):
    x = y = 0; out = []
    for i in range(0, len(ring), 3): x += ring[i]; y += ring[i + 1]; out.append((x / homes['unit'], y / homes['unit']))
    return out
roofs = [Polygon(p) for faces in homes['buildings'] for f in faces for p in [unpack3(f[0])] if len(p) > 2]
near_roof = STRtree(roofs)
clear = lambda p: not any(roofs[i].distance(p) < 1 for i in near_roof.query(p.buffer(1)))
AREA = box(-1000, -760, 1000, 900)
trees = []
for r in load('land'):
    g = project(shape(r['geometry']))
    if r['class'] == 'tree': trees.append(g)
    elif r['class'] == 'tree_row': trees += [g.interpolate(d) for d in range(0, int(g.length) + 1, 9)]
trees = sorted({(round(p.x, 1), round(p.y, 1)) for p in trees if AREA.contains(p) and clear(p)})
lamps = sorted((p.x, p.y) for r in load('infrastructure') if r['class'] == 'street_lamp' for p in [project(shape(r['geometry']))] if AREA.contains(p))
# Crossings: a mapped crossing point, turned to face along the nearest street that has car traffic: x, y, heading in degrees, street width.
streets = [(WIDTH[r['class']], project(shape(r['geometry']))) for r in load('segment') if WIDTH.get(r['class'], 0) >= 7]
index = STRtree([g for _, g in streets]); crossings, used = [], []
for r in load('infrastructure'):
    if r['class'] != 'crossing' or r['geometry']['type'] != 'Point': continue
    p = project(shape(r['geometry']))
    if not AREA.contains(p) or any(p.distance(q) < 7 for q in used): continue
    w, g = streets[index.nearest(p)]
    if g.distance(p) > 1.5: continue
    d = g.project(p); a, b = g.interpolate(max(0, d - 2)), g.interpolate(min(g.length, d + 2))
    used.append(p); crossings.append([round(p.x * UNIT), round(p.y * UNIT), round(math.degrees(math.atan2(b.y - a.y, b.x - a.x))), w])

json.dump({'unit': UNIT, 'lat': LAT, 'lon': LON, 'source': 'Overture Maps 2026-12-16.0', 'licence': '© OpenStreetMap contributors, ODbL 1.0, https://opendatacommons.org/licenses/odbl/1-0/', 'water': water, 'green': green, 'plaza': plaza, 'tree': pack(trees), 'lamp': pack(lamps), 'crossing': crossings, **lines}, open('public/city/tallinn.json', 'w'), separators=(',', ':'))

print('trees', len(trees), 'lamps', len(lamps), 'crossings', len(crossings), 'plazas', len(plaza))
print('water', len(water), 'green', len(green), {k: len(v) for k, v in lines.items()})
