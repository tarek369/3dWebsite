"""Turn raw Overture/OpenStreetMap extracts into public/city/tallinn.json: water, parks, streets, tram lines and cycleways.
Buildings come from tools/build-buildings.py.

Usage: python3 tools/build-city.py <folder with water.json, land_use.json, segment.json>
Fetch the inputs first with tools/fetch-overture.py. Units in the output are 0.2 m; +x is east, +y is north.
Needs: shapely.
"""
import json, math, sys
from shapely import make_valid
from shapely.geometry import box, shape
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
WIDTH = {'primary': 15, 'secondary': 12, 'tertiary': 9, 'residential': 7, 'living_street': 5, 'unclassified': 6, 'pedestrian': 5}
lines = {'road': [], 'tram': [], 'cycle': []}
for r in load('segment'):
    g = project(shape(r['geometry']))
    if g.geom_type != 'LineString': continue
    xy = pack(g.simplify(.4).coords)
    if r['class'] in WIDTH: lines['road'].append([WIDTH[r['class']], *xy])
    elif r['class'] == 'tram': lines['tram'].append(xy)
    elif r['class'] == 'cycleway': lines['cycle'].append(xy)

json.dump({'unit': UNIT, 'lat': LAT, 'lon': LON, 'source': 'Overture Maps 2026-12-16.0', 'water': water, 'green': green, **lines}, open('public/city/tallinn.json', 'w'), separators=(',', ':'))

print('water', len(water), 'green', len(green), {k: len(v) for k, v in lines.items()})
