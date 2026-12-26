"""Turn raw Overture/OpenStreetMap extracts into public/city/tallinn.json and public/city/ao.webp.

Usage: python3 tools/build-city.py <folder with building.json, building_part.json, water.json, land_use.json, segment.json>
Fetch the inputs first with tools/fetch-overture.py. Units in the output are 0.2 m; +x is east, +y is north.
Needs: shapely, numpy, pillow.
"""
import json, math, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from shapely import make_valid
from shapely.geometry import box, shape
from shapely.ops import transform
from shapely.strtree import STRtree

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
buildings, raster = [], []
stats = {'height': 0, 'floors': 0, 'estimated': 0}


def height_of(r, area):
    if r.get('height'): stats['height'] += 1; return r['height'], True
    if r.get('num_floors'): stats['floors'] += 1; return r['num_floors'] * 3.2 + 1, False
    stats['estimated'] += 1; return (5 if area < 60 else 10), False


def add(r, geom, base=0):
    for p in polys(make_valid(geom)):
        p = p.simplify(.3)
        if p.area < 12: continue
        h, known = height_of(r, p.area)
        c = p.centroid
        old_town = -1000 < c.x < -130 and -420 < c.y < 480
        kind, rh, ring = 0, 0, rings(p)
        shape_, rect = r.get('roof_shape'), p.minimum_rotated_rectangle
        if shape_ in ('pyramidal', 'dome', 'onion', 'cone'):
            kind, rh = 1, r.get('roof_height') or min(h * .4, 8)
        elif (shape_ in ('gabled', 'hipped', 'half-hipped', 'gambrel', 'mansard') or (shape_ is None and old_town)) \
                and p.area / rect.area > .8 and p.area < 1500:
            # Simplified pitched roof: ridge along the long axis of the footprint.
            kind, rh = 2, r.get('roof_height') or 4.5
            if not known: h += 3
            q = list(rect.exterior.coords)[:-1]
            if not rect.exterior.is_ccw: q.reverse()
            if math.dist(q[0], q[1]) < math.dist(q[1], q[2]): q = q[1:] + q[:1]
            ring = [pack(q)]
        if h <= base: continue
        rh = min(rh, (h - base) * .95)
        buildings.append([round(h * 10), round(base * 10), kind, round(rh * 10), *ring])
        raster.append((p, h - rh / 2, base))


parts = load('building_part'); part_geo = [project(shape(r['geometry'])) for r in parts]
tree = STRtree(part_geo)
for r in load('building'):
    g = project(shape(r['geometry']))
    covered = sum(part_geo[i].buffer(0).intersection(g.buffer(0)).area for i in tree.query(g) if (parts[i].get('min_height') or 0) < 3)
    if covered <= .5 * g.area: add(r, g)
for r, g in zip(parts, part_geo): add(r, g, r.get('min_height') or 0)

# Overlapping volumes with equal roofs flicker. Drop those hidden inside a neighbour, and step the rest by 10 cm.
idx = STRtree([p for p, *_ in raster]); drop = set()
for i, (p, _, _) in enumerate(raster):
    for j in idx.query(p):
        if i == j or j in drop: continue
        a, b = buildings[i], buildings[j]; q = raster[j][0]
        if not p.intersects(q) or p.intersection(q).area < 1: continue
        if b[2] == 0 and b[0] >= a[0] and b[1] <= a[1] and p.intersection(q).area > .97 * p.area and (b[0] > a[0] or q.area > p.area or j < i): drop.add(i); break
        if i > j and a[0] == b[0]: a[0] += 1
buildings = [b for i, b in enumerate(buildings) if i not in drop]
raster = [r for i, r in enumerate(raster) if i not in drop]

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

json.dump({'unit': UNIT, 'lat': LAT, 'lon': LON, 'source': 'Overture Maps 2026-12-16.0', 'buildings': buildings,
           'water': water, 'green': green, **lines}, open('public/city/tallinn.json', 'w'), separators=(',', ':'))

# Ambient occlusion: how much sky each 2 m ground cell can see, from the building heights.
N, CELL = 1024, 2
hm = Image.new('F', (N, N), 0); d = ImageDraw.Draw(hm)
for p, h, base in sorted(raster, key=lambda t: t[1]):
    if base < 4: d.polygon([(x / CELL + N / 2, N / 2 - y / CELL) for x, y in p.exterior.coords], fill=h)
H = np.asarray(hm)
sky = np.zeros_like(H); DIRS = 16
for k in range(DIRS):
    a = 2 * math.pi * k / DIRS; tan = np.zeros_like(H)
    for s in list(range(1, 12)) + list(range(12, 50, 3)):
        sx, sy = round(math.cos(a) * s), round(math.sin(a) * s)
        tan = np.maximum(tan, np.roll(H, (sy, sx), (0, 1)) / (s * CELL))
    sky += 1 / (1 + tan ** 2)
sky /= DIRS
Image.fromarray((sky * 255).astype('uint8')).filter(ImageFilter.GaussianBlur(.8)).save('public/city/ao.webp', quality=72, method=6)
print(len(buildings), 'volumes', stats, 'water', len(water), 'green', len(green), {k: len(v) for k, v in lines.items()})
