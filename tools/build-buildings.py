"""Turn Estonia's official LOD2 buildings into public/city/buildings.json and public/city/ao.webp.

Usage: python3 tools/build-buildings.py <hooned_lod2-Tallinn-citygml.zip>
Download the zip (33 MB) from https://geoportaal.maaruum.ee/eng/spatial-data/geo3d/download-3d-data-p837.html
Set DATE below to the file date on that page: the licence asks for the age of the data.
Each building is a list of roof faces; each face is a list of rings; each ring is delta-encoded x, y, z in 0.2 m
steps, with +x east, +y north and z above the building's own ground level. The browser adds the walls.
Needs: shapely, numpy, pillow, lxml, pyproj.
"""
import heapq, json, math, sys, zipfile
from collections import defaultdict
import numpy as np, shapely
from lxml import etree
from PIL import Image, ImageDraw, ImageFilter
from pyproj import Transformer
from shapely.geometry import Polygon

DATE = '2026-11-14'
LAT, LON, UNIT = 59.4385, 24.7540, 5
KX, KY = 111320 * math.cos(math.radians(LAT)), 111320
WEST, EAST, SOUTH, NORTH = -900, 1130, -740, 800  # metres from the origin
FLAT, TIDY = .8, .6  # merge neighbouring roof faces within this many metres of one plane; simplify outlines by this much
GML, BLD, GEN = '{http://www.opengis.net/gml}', '{http://www.opengis.net/citygml/building/2.0}', '{http://www.opengis.net/citygml/generics/2.0}'
PEAK = {'etak_583645_hooned': 124}  # St Olaf's: one stray scan point puts the spire about 20 m too high
to_ll = Transformer.from_crs(3301, 4326, always_xy=True)
E0, N0 = Transformer.from_crs(4326, 3301, always_xy=True).transform(LON, LAT)


def read(path):
    """Yield (id, [[ring, ...], ...]) in local metres for buildings in the district. Ruins and bare foundations are left out."""
    with zipfile.ZipFile(path) as z, z.open(z.namelist()[0]) as f:
        for _, e in etree.iterparse(f, tag=BLD + 'Building', resolve_entities=False, no_network=True):
            first = e.find('.//' + GML + 'posList')
            n, x = map(float, first.text.split(None, 2)[:2]) if first is not None else (0, 0)
            kind = next((a[0].text for a in e if a.tag.startswith(GEN) and a.get('name') == 'tyyp_tekst'), '')
            if abs(x - E0) < 1500 and abs(n - N0) < 1500 and kind not in ('Vare', 'Vundament'):
                faces = [[np.array(r.text.split(), float).reshape(-1, 3) for r in p.iter(GML + 'posList')] for p in e.iter(GML + 'Polygon')]
                pts = np.vstack([r for p in faces for r in p]); lon, lat = to_ll.transform(pts[:, 1], pts[:, 0])
                pts = np.c_[(lon - LON) * KX, (lat - LAT) * KY, pts[:, 2]]; c = pts.mean(0); i = 0
                for p in faces:
                    for k, r in enumerate(p): p[k] = pts[i:i + len(r)]; i += len(r)
                if WEST < c[0] < EAST and SOUTH < c[1] < NORTH: yield e.get(GML + 'id'), faces
            e.clear()
            m = e.getparent()
            while m is not None and m.getprevious() is not None: del m.getparent()[0]


def plane(p):
    """Best plane through the points, and the largest distance from it."""
    c = p[:, :2].mean(0); a = np.c_[p[:, :2] - c, np.ones(len(p))]
    if np.linalg.matrix_rank(a, tol=.1) < 3: return (0, 0, p[:, 2].mean(), *c), np.ptp(p[:, 2])
    s = np.linalg.lstsq(a, p[:, 2], rcond=None)[0]
    return (*s, *c), np.abs(a @ s - p[:, 2]).max()


def roofs(name, faces):
    """Roof faces of one building, with near-coplanar neighbours merged. Heights are above its lowest point."""
    ground = min(r[:, 2].min() for f in faces for r in f); G, V = [], []
    for f in faces:
        r = f[0]; n = np.cross(r - r[0], np.roll(r - r[0], -1, 0)).sum(0) / 2; size = np.linalg.norm(n)
        if size < .05 or abs(n[2]) / size < .05 or (np.ptp(r[:, 2]) < .3 and r[:, 2].max() < ground + .6): continue
        g = Polygon(r[:, :2], [h[:, :2] for h in f[1:] if len(h) > 3])
        g = g if g.is_valid else g.buffer(0)
        if g.area > .04: G.append(g); V.append(np.minimum(np.vstack(f) - (0, 0, ground), (9e9, 9e9, PEAK.get(name, 9e9))))
    alive, near, heap, age = set(range(len(G))), defaultdict(set), [], defaultdict(int)
    tree = shapely.STRtree(G)

    def push(i, j):
        i, j = min(i, j), max(i, j); off = plane(np.vstack([V[i], V[j]]))[1]
        if off <= FLAT: heapq.heappush(heap, (off, i, j, age[i], age[j]))
    for i in range(len(G)):
        for j in tree.query(G[i]):
            if i < j and G[i].intersection(G[j].buffer(.06)).area > .04: near[i].add(j); near[j].add(i)
    for i in near:
        for j in near[i]:
            if i < j: push(i, j)
    while heap:
        _, i, j, a, b = heapq.heappop(heap)
        if i not in alive or j not in alive or (age[i], age[j]) != (a, b): continue
        u = G[i].buffer(.03, join_style=2).union(G[j].buffer(.03, join_style=2)).buffer(-.03, join_style=2)
        if u.geom_type != 'Polygon': continue
        G[i], V[i] = u, np.vstack([V[i], V[j]]); alive.discard(j); age[i] += 1
        near[i] |= near[j]; near[i].discard(i)
        for k in near[i]:
            near[k].add(i)
            if k in alive: push(i, k)
    ids = sorted(alive)
    if not ids: return []
    out, at = [], defaultdict(list)
    for g, i in zip(shapely.coverage_simplify([G[i] for i in ids], TIDY), ids):
        (a, b, c, cx, cy), _ = plane(V[i]); lo, hi = V[i][:, 2].min(), V[i][:, 2].max()
        for q in getattr(g, 'geoms', [g]):
            if q.geom_type != 'Polygon' or q.area < 1: continue
            rings = []
            for r in (q.exterior, *(h for h in q.interiors if Polygon(h).area > 2)):
                ring = []
                for x, y in r.coords[:-1]:
                    v = (round(x * UNIT), round(y * UNIT))
                    if not ring or v != ring[-1][:2]: ring.append((*v, float(np.clip(a * (x - cx) + b * (y - cy) + c, lo, hi))))
                if len(ring) > 2: rings.append(ring); [at[v[:2]].append(v[2]) for v in ring]
            if rings: out.append(rings)
    # Faces that meet at a corner within 60 cm share one height there, so no slivers open between them.
    def snap(v): s = [z for z in at[v[:2]] if abs(z - v[2]) < .6]; return (v[0], v[1], round(sum(s) / len(s) * UNIT))
    return [[[snap(v) for v in r] for r in f] for f in out]


def pack(ring):
    out, last = [], (0, 0, 0)
    for v in ring: out += [v[0] - last[0], v[1] - last[1], v[2] - last[2]]; last = v
    return out


city = [r for name, faces in read(sys.argv[1]) if (r := roofs(name, faces))]
json.dump({'unit': UNIT, 'lat': LAT, 'lon': LON, 'date': DATE, 'source': f'Building 3D model data (LOD2) {DATE}: Republic of Estonia Land and Spatial Development Board',
           'licence': 'https://geoportaal.maaruum.ee/opendata-licence', 'buildings': [[[pack(r) for r in f] for f in b] for b in city]},
          open('public/city/buildings.json', 'w'), separators=(',', ':'), ensure_ascii=False)

# Ambient occlusion: how much sky each 2 m ground cell can see, from the building heights.
N, CELL = 1024, 2
hm = Image.new('F', (N, N), 0); d = ImageDraw.Draw(hm)
for h, ring in sorted(((sum(v[2] for v in f[0]) / len(f[0]) / UNIT, f[0]) for b in city for f in b), key=lambda t: t[0]):
    d.polygon([(x / UNIT / CELL + N / 2, N / 2 - y / UNIT / CELL) for x, y, _ in ring], fill=h)
H = np.asarray(hm)
sky = np.zeros_like(H); DIRS = 16
for k in range(DIRS):
    a = 2 * math.pi * k / DIRS; tan = np.zeros_like(H)
    for s in list(range(1, 12)) + list(range(12, 50, 3)):
        sx, sy = round(math.cos(a) * s), round(math.sin(a) * s)
        tan = np.maximum(tan, np.roll(H, (sy, sx), (0, 1)) / (s * CELL))
    sky += 1 / (1 + tan ** 2)
Image.fromarray((sky / DIRS * 255).astype('uint8')).filter(ImageFilter.GaussianBlur(.8)).save('public/city/ao.webp', quality=72, method=6)
print(len(city), 'buildings,', sum(map(len, city)), 'roof faces,', sum(len(r) for b in city for f in b for r in f), 'corners')
