"""Adds the bike ride of the street-level scene to public/city/tallinn.json: a closed loop on mapped cycleways.
Run after build-city.py. Needs numpy. Short gaps between cycleways are bridged along the street."""
import heapq, json, math
import numpy as np

F = 'public/city/tallinn.json'
VIA = [(-30, 200), (-26, 20), (-62, -128), (-20, -128), (160, -122), (420, -122), (586, -112), (590, -60), (562, 90), (558, 150), (450, 155), (326, 175), (190, 220), (95, 236), (20, 262), (-30, 246)]
data = json.load(open(F)); U = data['unit']


def unpack(a):
    return np.cumsum(np.array(a, float).reshape(-1, 2), axis=0) / U


def dense(p, step):
    d = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]; s = np.arange(0, d[-1], step)
    return np.c_[np.interp(s, d, p[:, 0]), np.interp(s, d, p[:, 1])]


ways = [dense(unpack(w), 4) for w in data['cycle']]
pts = np.concatenate(ways); way = np.concatenate([np.full(len(w), i) for i, w in enumerate(ways)])
keep = (abs(pts[:, 0] - 260) < 480) & (abs(pts[:, 1] - 60) < 330); pts, way = pts[keep], way[keep]


def route(a, b):
    """Shortest way over cycleway points; leaving the cycleway costs four times as much."""
    P = np.vstack([pts, a, b]); n = len(P); W = np.r_[way, -1, -2]; best = np.full(n, 1e9); best[n - 2] = 0; prev = {}; q = [(0, n - 2)]
    while q:
        c, i = heapq.heappop(q)
        if i == n - 1: break
        if c > best[i]: continue
        d = np.hypot(*(P - P[i]).T); cost = c + np.where((W == W[i]) & (d < 6), d, d * 4)
        for j in np.where((d < 130) & (cost < best))[0]: best[j] = cost[j]; prev[j] = i; heapq.heappush(q, (cost[j], j))
    out = [n - 1]
    while out[-1] != n - 2: out.append(prev[out[-1]])
    return P[out[::-1][1:-1]]


snap = [pts[np.argmin(np.hypot(*(pts - v).T))] if np.hypot(*(pts - v).T).min() < 14 else np.array(v, float) for v in VIA]
loop = np.vstack([np.vstack([a, route(a, b)]) for a, b in zip(snap, snap[1:] + snap[:1])]); loop = dense(np.vstack([loop, loop[:1]]), 3)
trees = unpack(data['tree']) if 'tree' in data else np.zeros((0, 2))


def blur(p, k):
    for _ in range(k): p = (np.roll(p, 1, 0) + 2 * p + np.roll(p, -1, 0)) / 4
    return p


loop = blur(loop, 14)
for _ in range(60):  # keep clear of tree trunks, then smooth again
    d = loop[:, None] - trees[None]; r = np.hypot(d[..., 0], d[..., 1]); j = r.argmin(1); near = r[np.arange(len(loop)), j]; m = near < 2.6
    if not m.any(): break
    loop[m] += d[np.arange(len(loop)), j][m] / near[m, None] * (2.8 - near[m, None]); loop = blur(loop, 2)
q = np.rint(loop * 50).astype(int); data['ride'] = np.diff(np.vstack([[0, 0], q]), axis=0).ravel().tolist()
json.dump(data, open(F, 'w'), separators=(',', ':'), ensure_ascii=False)
print(len(loop), 'points,', round(np.hypot(*np.diff(loop, axis=0).T).sum()), 'm, nearest tree', near.min().round(1))
