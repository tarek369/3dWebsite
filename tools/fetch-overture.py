"""Download the central Tallinn extract of Overture Maps (OpenStreetMap-based, ODbL) as JSON.

Usage: python3 tools/fetch-overture.py <output folder> <building|building_part|water|land_use|segment>
Each layer takes up to a minute or two; they can run side by side. Needs: pyarrow, requests, shapely.
"""
import concurrent.futures as cf, json, re, sys
import pyarrow.compute as pc, pyarrow.parquet as pq, requests, shapely.geometry, shapely.wkb

BASE, RELEASE = 'https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/', '2026-12-16.0'
WEST, SOUTH, EAST, NORTH = 24.7400, 59.4325, 24.7720, 59.4450
LAYERS = {
    'building': ('buildings', ['id', 'height', 'num_floors', 'roof_shape', 'roof_height', 'names', 'sources']),
    'building_part': ('buildings', ['id', 'height', 'min_height', 'num_floors', 'roof_shape', 'roof_height']),
    'water': ('base', ['subtype']), 'land_use': ('base', ['subtype', 'class']), 'segment': ('transportation', ['subtype', 'class']),
}


class Remote:
    """Just enough of a file for pyarrow to read byte ranges over HTTPS."""
    closed = False
    def __init__(self, key, size): self.key, self.size, self.pos = key, size, 0
    def read(self, n=-1):
        n = self.size - self.pos if n < 0 else n
        if not n: return b''
        r = requests.get(BASE + self.key, headers={'Range': f'bytes={self.pos}-{self.pos + n - 1}'}, timeout=60); r.raise_for_status()
        self.pos += len(r.content); return r.content
    def seek(self, o, whence=0): self.pos = (0, self.pos, self.size)[whence] + o; return self.pos
    def tell(self): return self.pos
    def readable(self): return True
    def seekable(self): return True
    def writable(self): return False
    def flush(self): pass
    def close(self): self.closed = True


def files(theme, layer):
    out, token = [], ''
    while True:
        q = {'list-type': '2', 'prefix': f'release/{RELEASE}/theme={theme}/type={layer}/', **({'continuation-token': token} if token else {})}
        t = requests.get(BASE, params=q, timeout=60).text
        out += [(k, int(s)) for k, s in re.findall(r'<Key>([^<]*parquet)</Key>.*?<Size>(\d+)</Size>', t)]
        m = re.search('<NextContinuationToken>([^<]*)', t)
        if not m: return out
        token = m[1]


def extract(item, columns):
    f = pq.ParquetFile(Remote(*item)); md = f.metadata
    ix = {md.schema.column(i).path: i for i in range(md.num_columns)}
    def overlaps(i):
        s = lambda c: md.row_group(i).column(ix['bbox.' + c]).statistics
        return s('xmin').min <= EAST and s('xmax').max >= WEST and s('ymin').min <= NORTH and s('ymax').max >= SOUTH
    groups = [i for i in range(md.num_row_groups) if overlaps(i)]
    if not groups: return []
    t = f.read_row_groups(groups, columns=columns + ['geometry', 'bbox']); b = t['bbox'].combine_chunks()
    x = pc.and_(pc.less(b.field('xmin'), EAST), pc.greater(b.field('xmax'), WEST))
    y = pc.and_(pc.less(b.field('ymin'), NORTH), pc.greater(b.field('ymax'), SOUTH))
    rows = t.drop(['bbox']).filter(pc.and_(x, y)).to_pylist()
    for r in rows: r['geometry'] = shapely.geometry.mapping(shapely.wkb.loads(r['geometry']))
    return rows


folder, layer = sys.argv[1:3]
theme, columns = LAYERS[layer]
with cf.ThreadPoolExecutor(24) as pool:
    rows = [r for part in pool.map(lambda i: extract(i, columns), files(theme, layer)) for r in part]
json.dump(rows, open(f'{folder}/{layer}.json', 'w'), default=str)
print(layer, len(rows))
