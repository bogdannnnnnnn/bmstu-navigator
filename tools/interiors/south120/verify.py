#!/usr/bin/env python3
"""south120/verify.py — independent checks of the assembled sheet 120 (contract + TZ anchors + QA).

Usage: python verify.py [--write-report]
Exit code 1 if any error. Paths resolve relative to the project folder (any clone dir name).
Report is written only with --write-report (optional QA evidence, default <project>/.studio/qa/navigator/p3/geo/report.json).
"""
import hashlib
import json
import math
import os
import sys

try:
    import cv2
    import numpy as np
    HAVE_CV = True
except Exception:  # plain python3 without opencv/numpy: contract/anchor checks still run, raster suite is skipped
    cv2 = None
    np = None
    HAVE_CV = False

HERE = os.path.dirname(os.path.abspath(__file__))           # <project>/tools/interiors/south120
PROJECT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))  # project root: any clone dir name
sys.path.insert(0, HERE)
import core  # noqa: E402
from core import P, arc_pt, point_in_poly, dist_point_seg, poly_area, W, H, UNIT  # noqa: E402

INT_DIR = os.path.join(PROJECT, 'public', 'interiors')
ATLAS_DIR = os.path.join(PROJECT, 'public', 'atlas')
QA_DIR = os.path.join(PROJECT, '.studio', 'qa', 'navigator', 'p3', 'geo')  # optional (--write-report only)

OUTER_ARC_WIN = [5.2, 12.0, 15.5, 21.9, 25.4, 31.7, 35.1, 41.3, 44.6, 51.1, 54.5, 60.6, 64.0, 70.3, 73.9]
INNER_ARC_WIN = [3.5, 13.9, 23.0, 32.7, 42.6, 52.1, 62.0, 72.3]
ARC_DOORS = [4.5, 13.4, 23.3, 33.8, 43.2, 52.4, 62.4, 72.7]
EAST_WIN_T = [980, 1134, 1297, 1455, 1603, 1768, 1926, 2082, 2246, 2408, 2563]
WEST_WIN_T = [1768, 1926, 2082, 2246, 2408, 2563, 2722]
# 19.12 corrections: corridor_W gained t=2424 (316ю), old u6/u7 door t=755 removed
CORR_W_DOORS = [773, 978, 1137, 1489, 1777, 1930, 2248, 2424, 2717]
CORR_E_DOORS = [810, 977, 1135, 1244, 1613, 1927, 2254, 2560]
TOP_DOORS_X = [1108, 1258, 1406, 1553, 1699, 1845]
# y=3110: 961 (u35), 1406 (u38), 1699 (u41), 1845 (u42), 2304 w60 (u43); old 763/1108 closed
BOT_DOORS_X = [961, 1406, 1699, 1845, 2304]
# V split: new divider door y=2660 w40, new split wall door (2328,2586.21) w34, arc_alpha0 opening (2316,2710) w54
V_DIV_DOOR = (2265.435, 2660.0)
V_SPLIT_DOOR = (2328.0, 2586.21)
V_SPLIT_DOOR_W = 34.0
V_ARC_OPENING = (2316.0, 2710.0)
ROOM_NAMES = {f'u:120:{n}': nm for n, nm in core.ROOM_NAMES.items()}
NODE_IDS = list(core.EXPECTED_NODE_IDS)
# exact door centres (x, y) after 19.12 corrections (west 28 + lower 22 + east 19 = 69)
EXACT_DOOR_CENTERS = [
    # west (28)
    (220.28, 2372.22), (226.49, 1623.88), (267.91, 530.78), (272.28, 614.78), (279.46, 2256.84),
    (304.76, 776.54), (315.42, 981.54), (323.68, 1140.54), (341.99, 1492.54), (356.96, 1780.54),
    (364.92, 1933.54), (370.0, 720.0), (381.46, 2251.54), (390.61, 2427.54), (405.84, 2720.54),
    (442.68, 806.46), (451.36, 973.46), (452.38, 530.22), (456.28, 605.22), (459.58, 1131.46),
    (465.25, 1240.46), (484.44, 1609.46), (500.76, 1923.46), (517.77, 2250.46), (533.68, 2556.46),
    (599.03, 1499.22), (607.36, 2893.55), (631.16, 2117.22),
    # lower (22)
    (900.0, 2786.0), (925.0, 2972.0), (926.0, 2856.0), (961.0, 3110.0), (990.0, 2972.0),
    (1108.0, 2972.0), (1258.0, 2972.0), (1406.0, 2972.0), (1406.0, 3110.0), (1481.0, 3180.0),
    (1553.0, 2972.0), (1699.0, 2972.0), (1699.0, 3110.0), (1845.0, 2972.0), (1845.0, 3110.0),
    (2228.0, 2813.0), (2304.0, 2906.0), (2304.0, 3110.0), (2378.0, 2808.0), (2378.0, 3192.0),
    (2460.0, 2948.0), (2460.0, 3150.0),
    # east (19) — arc doors filled below from ARC_DOORS; tower/hall doors listed explicitly
]
# high-rise block fingerprint (D block, hall u59, u60/u61 walls + windows + rooms): must stay bit-identical to 18.12
HIGH_RISE_SHA256 = 'a8e9879b06ccf08d8d93e042af2c83a7b10c87172bae9ca7f11af799f4a69ba6'


def high_rise_block(doc):
    """D block + hall u59 + u60/u61 (walls, windows, rooms geometry, stair I/D, doors) — must match the 18.12 baseline.
    Room `name` is excluded: u59 is now named 345 ('' in the 18.12 baseline), geometry/centres are unchanged."""
    def bb(p):
        xs = [q[0] for q in p]; ys = [q[1] for q in p]
        return min(xs), min(ys), max(xs), max(ys)
    walls = [w for w in doc['walls'] if bb(w)[0] >= 3300.0 and bb(w)[3] <= 1275.0]
    wins = [s for s in doc['windows'] if (s[0] + s[2]) / 2 >= 3300.0 and (s[1] + s[3]) / 2 <= 1270.0]
    rooms = [{k: v for k, v in r.items() if k != 'name'} for r in doc['rooms']
             if r.get('nodeId') in ('u:120:59', 'u:120:60', 'u:120:61')]
    stairs = [s for s in doc['stairs'] if s.get('name') in ('D1', 'D2', 'I1', 'I2', 'I3')]
    doors = [s for s in doc['doors'] if (s[0] + s[2]) / 2 >= 3300.0 and (s[1] + s[3]) / 2 < 1275.0]
    return {'walls': walls, 'windows': wins, 'rooms': rooms, 'stairs': stairs, 'doors': doors}


def load():
    doc = json.load(open(os.path.join(INT_DIR, '120.json'), encoding='utf-8'))
    atlas = json.load(open(os.path.join(ATLAS_DIR, '120.json'), encoding='utf-8'))
    index = json.load(open(os.path.join(INT_DIR, 'index.json'), encoding='utf-8'))
    return doc, atlas, index


# --------------------------------------------------------------------------- vector helpers
def _cross(a, b, c):
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])


def _onseg(a, b, c, eps=1e-9):
    return (min(a[0], b[0]) - eps <= c[0] <= max(a[0], b[0]) + eps and
            min(a[1], b[1]) - eps <= c[1] <= max(a[1], b[1]) + eps)


def _seg_int(a, b, c, d, eps=1e-9):
    o1, o2, o3, o4 = _cross(a, b, c), _cross(a, b, d), _cross(c, d, a), _cross(c, d, b)
    if ((o1 > eps and o2 < -eps) or (o1 < -eps and o2 > eps)) and ((o3 > eps and o4 < -eps) or (o3 < -eps and o4 > eps)):
        return True
    if abs(o1) <= eps and _onseg(a, b, c):
        return True
    if abs(o2) <= eps and _onseg(a, b, d):
        return True
    if abs(o3) <= eps and _onseg(c, d, a):
        return True
    if abs(o4) <= eps and _onseg(c, d, b):
        return True
    return False


def is_simple(poly):
    n = len(poly)
    if n < 3 or poly_area(poly) < 1e-6:
        return False
    for i in range(n):
        if tuple(poly[i]) == tuple(poly[(i + 1) % n]):
            return False
    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        for j in range(i + 1, n):
            if j == i or (j + 1) % n == i or (i + 1) % n == j:
                continue
            if _seg_int(a, b, poly[j], poly[(j + 1) % n]):
                return False
    return True


def signed_area(poly):
    return core.signed_area(poly)


def dist_to_poly_boundary(x, y, poly):
    best = 1e18
    n = len(poly)
    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        d = dist_point_seg(x, y, a[0], a[1], b[0], b[1])
        if d < best:
            best = d
    return best


class Geom:
    def __init__(self, doc):
        self.doc = doc
        self.walls = doc['walls']
        self.slabs = doc['slabs']
        self.wbs = [core.poly_bbox(p) for p in self.walls]

    def strict_in_walls(self, x, y, eps=0.02):
        for p, bb in zip(self.walls, self.wbs):
            if bb[0] - 1 <= x <= bb[2] + 1 and bb[1] - 1 <= y <= bb[3] + 1:
                if point_in_poly(x, y, p) and dist_to_poly_boundary(x, y, p) > eps:
                    return True
        return False

    def covered_wall(self, x, y, tol=0.0):
        """Inside wall or within tol px of its boundary."""
        for p, bb in zip(self.walls, self.wbs):
            if bb[0] - tol - 1 <= x <= bb[2] + tol + 1 and bb[1] - tol - 1 <= y <= bb[3] + tol + 1:
                if point_in_poly(x, y, p):
                    return True
                if tol > 0 and dist_to_poly_boundary(x, y, p) <= tol:
                    return True
        return False

    def dist_walls(self, x, y):
        best = 1e18
        for p, bb in zip(self.walls, self.wbs):
            if bb[0] - 300 <= x <= bb[2] + 300 and bb[1] - 300 <= y <= bb[3] + 300:
                d = dist_to_poly_boundary(x, y, p)
                if d < best:
                    best = d
        return best

    def in_slab(self, x, y):
        return any(point_in_poly(x, y, s) for s in self.slabs)


# --------------------------------------------------------------------------- checks
def run_checks(doc=None, atlas=None, index=None, verbose=False):
    if doc is None:
        doc, atlas, index = load()
    errors = []
    checks = []
    stats = {}

    def add(cid, ok, detail=''):
        checks.append({'id': cid, 'ok': bool(ok), 'detail': detail})
        if not ok:
            errors.append(f'{cid}: {detail}')

    # ---------------- contract
    need = {'id', 'w', 'h', 'slabs', 'walls', 'rooms', 'doors', 'windows', 'stairs', 'unit'}
    add('contract.keys', need <= set(doc.keys()), f'missing {sorted(need - set(doc.keys()))}')
    add('contract.id_wh_unit', doc.get('id') == 120 and doc.get('w') == 4096 and doc.get('h') == 3512 and abs(doc.get('unit', 0) - 40.3) < 1e-9,
        f"id={doc.get('id')} w={doc.get('w')} h={doc.get('h')} unit={doc.get('unit')}")
    add('atlas.sync', atlas.get('w') == 4096 and atlas.get('h') == 3512 and atlas.get('walls') == doc['walls'] and atlas.get('slabs') == doc['slabs'],
        f"atlas w={atlas.get('w')} h={atlas.get('h')} walls={len(atlas.get('walls', []))} slabs={len(atlas.get('slabs', []))}")
    add('index.contains_120', 120 in (index.get('levels') or []) and index.get('levels') == sorted(index.get('levels')),
        f"levels={index.get('levels')}")
    files = sorted(int(f[:-5]) for f in os.listdir(INT_DIR) if f.endswith('.json') and f != 'index.json')
    add('index.matches_files', sorted(index.get('levels') or []) == files, f'levels={index.get("levels")} files={files}')

    # ---------------- rooms (19.12: 56 remaining node polygons, 43 named exactly per table, gaps allowed)
    rooms = doc['rooms']
    node_rooms = [r for r in rooms if r.get('nodeId')]
    aux_rooms = [r for r in rooms if not r.get('nodeId')]
    ids = [r['nodeId'] for r in node_rooms]
    add('rooms.node_count_56', len(node_rooms) == 56, f'{len(node_rooms)} node rooms (expected 56)')
    add('rooms.node_ids_exact', ids == NODE_IDS, f'missing={sorted(set(NODE_IDS) - set(ids))[:6]} extra={sorted(set(ids) - set(NODE_IDS))[:6]}')
    zones = {}
    zone_bad = []
    for r in node_rooms:
        z = core.NODE_ZONE.get(r['nodeId'])
        if r.get('zone') != z:
            zone_bad.append((r['nodeId'], r.get('zone'), z))
        zones[z] = zones.get(z, 0) + 1
    add('rooms.zone_split_24_19_13', zones == {'west': 24, 'lower': 19, 'east': 13} and not zone_bad,
        f'{zones} bad={zone_bad[:4]}')
    name_bad = []
    named = []
    for r in node_rooms:
        exp_name = ROOM_NAMES.get(r['nodeId'], '')
        if r.get('name') != exp_name:
            name_bad.append((r['nodeId'], r.get('name'), exp_name))
        if r.get('name'):
            named.append(r['name'])
    for r in aux_rooms:
        if r.get('name') != '':
            name_bad.append(('aux', r.get('name'), ''))
    name_set = [r['name'] for r in node_rooms if r.get('name')]
    add('rooms.names_exact_43', not name_bad and len(named) == 43 and len(set(named)) == 43
        and len(ROOM_NAMES) == 43 and set(name_set) == set(ROOM_NAMES.values()),
        f'named={len(named)} (43), unique={len(set(named))}, bad={name_bad[:4]}')
    aux_ids = [r for r in aux_rooms if 'nodeId' in r]
    add('rooms.aux_without_nodeId', len(aux_ids) == 0 and len(aux_rooms) > 0, f'aux={len(aux_rooms)}, with nodeId={len(aux_ids)}')
    bad_center = []
    bad_poly = []
    centers = []
    node_center_report = []
    for r in rooms:
        poly = r['polygon']
        if not is_simple(poly):
            bad_poly.append(r.get('nodeId') or r.get('role', 'aux'))
        cx, cy = r['center']
        inside = point_in_poly(cx, cy, poly) and dist_to_poly_boundary(cx, cy, poly) > 0.05
        if not inside:
            bad_center.append(r.get('nodeId') or r.get('role', 'aux'))
        if r.get('nodeId'):
            centers.append((cx, cy))
            node_center_report.append({'nodeId': r['nodeId'], 'center': [round(cx, 2), round(cy, 2)],
                                       'zone': r.get('zone'), 'role': r.get('role'), 'name': r.get('name', ''),
                                       'area_px2': round(poly_area(poly), 1), 'inside': inside})
    add('rooms.simple_polygons', not bad_poly, f'bad={bad_poly[:5]}')
    add('rooms.centers_inside_own_polygon_56', not bad_center and len(node_center_report) == 56,
        f'{56 - len(bad_center)}/56; bad={bad_center[:5]}')
    # every node center inside its polygon & not inside another room polygon; no duplicate centers
    swapped = []
    for i, r in enumerate(node_rooms):
        cx, cy = r['center']
        for j, rr in enumerate(node_rooms):
            if i == j:
                continue
            if point_in_poly(cx, cy, rr['polygon']) and dist_to_poly_boundary(cx, cy, rr['polygon']) > 0.05:
                swapped.append((r['nodeId'], rr['nodeId']))
    add('rooms.no_swapped_centers', not swapped, f'{swapped[:3]}')
    add('rooms.unique_centers', len({(round(a, 2), round(b, 2)) for a, b in centers}) == 56,
        f'{len({(round(a, 2), round(b, 2)) for a, b in centers})}')

    # ---------------- polygons simple & bounds
    bad_w = [i for i, p in enumerate(doc['walls']) if not is_simple(p)]
    bad_s = [i for i, p in enumerate(doc['slabs']) if not is_simple(p)]
    add('walls.simple', not bad_w, f'bad={bad_w[:5]} of {len(doc["walls"])}')
    add('slabs.simple', not bad_s, f'bad={bad_s[:5]} of {len(doc["slabs"])}')
    allpts = []
    for p in doc['walls'] + doc['slabs']:
        allpts.extend(p)
    for r in rooms:
        allpts.extend(r['polygon'])
    oob = [p for p in allpts if not (-0.01 <= p[0] <= W + 0.01 and -0.01 <= p[1] <= H + 0.01)]
    add('geometry.inside_sheet', not oob, f'{len(oob)} vertices out of bounds')
    minx = min(p[0] for p in allpts)
    maxx = max(p[0] for p in allpts)
    miny = min(p[1] for p in allpts)
    maxy = max(p[1] for p in allpts)
    add('geometry.margins', minx >= 8.0 and maxx <= W - 8.0 and miny >= 2.0 and maxy <= H - 8.0,
        f'bbox x[{minx:.2f},{maxx:.2f}] y[{miny:.2f},{maxy:.2f}] (minx>=8: TZ a=-334 clause)')
    max_wverts = max(len(p) for p in doc['walls'])
    add('walls.vertex_limit_16', max_wverts <= 16, f'max wall vertices {max_wverts} (atlas contract <= 16)')
    # 4 wide curved strips of the R=1100 class wall split into 2 abutting parts each at an existing radial partition:
    # shared vertex pair lies on the radial line at that partition (no silhouette change, no new cuts in openings).
    splits = (doc.get('meta') or {}).get('arc_wall_splits') or []
    sp_fail = []
    if [round(float(sp.get('angle', 0)), 2) for sp in splits] != [18.3, 28.1, 57.4, 67.1]:
        sp_fail.append(f'angles {[sp.get("angle") for sp in splits]}')
    for sp in splits:
        idx = int(sp['wall_index'])
        if idx + 1 >= len(doc['walls']):
            sp_fail.append(f'{idx}: missing second part')
            continue
        A, B = doc['walls'][idx], doc['walls'][idx + 1]
        gam = float(sp['angle'])
        gcut = float(sp.get('cut_angle', gam))
        if abs(gcut - gam) > 0.6:
            sp_fail.append(f'{gam}: cut angle deviation {gcut - gam:.3f} > 0.6 deg')
        shared = []
        for q in A:
            if any(abs(q[0] - r[0]) <= 1e-4 and abs(q[1] - r[1]) <= 1e-4 for r in B):
                shared.append(q)
        if len(shared) != 2:
            sp_fail.append(f'{gam}: shared vertices {len(shared)} != 2')
        else:
            radii = []
            for q in shared:
                r = math.hypot(q[0] - 3480.0, q[1] - 2710.0)
                ang = math.degrees(math.atan2(2710.0 - q[1], 3480.0 - q[0]))
                radii.append(r)
                if abs(ang - gcut) > 0.02:
                    sp_fail.append(f'{gam}: cut vertex r={r:.2f} ang={ang:.3f} off radial line {gcut:.3f}')
            radii.sort()
            if not (abs(radii[0] - 1091.0) <= 0.35 and abs(radii[1] - 1109.0) <= 0.35):
                sp_fail.append(f'{gam}: cut vertices not on outer/inner faces ({radii})')
        for part in (A, B):
            if len(part) > 16 or not is_simple(part) or signed_area(part) <= 0:
                sp_fail.append(f'{gam}: bad part len={len(part)}')
    if len(splits) != 4:
        sp_fail.append(f'{len(splits)} splits != 4')
    add('arc.class_wall_split_pairs_radial', not sp_fail, f'{sp_fail[:5]}')
    add('geometry.slab_vertex_cap', max(len(p) for p in doc['slabs']) <= 700, f'slab verts {[len(p) for p in doc["slabs"]]}')

    G = Geom(doc)

    # ---------------- raster SS2 overlap tests (optional: needs numpy + opencv)
    if not HAVE_CV:
        add('raster.overlap_suite', True, 'SKIPPED: numpy/opencv not installed (contract/vector checks still run; full raster QA uses .studio venv)')
    else:
        SS = 2
        W2, H2 = W * SS, H * SS

        def fill_mask(polys, roi=None):
            if roi is None:
                m = np.zeros((H2, W2), np.uint8)
                for p in polys:
                    pts = np.round(np.asarray(p, dtype=np.float64) * SS * 16).astype(np.int32).reshape(-1, 1, 2)
                    cv2.fillPoly(m, [pts], 255, shift=4, lineType=cv2.LINE_8)
                return m
            x0, y0, x1, y1 = roi
            m = np.zeros((y1 - y0, x1 - x0), np.uint8)
            for p in polys:
                pts = np.round((np.asarray(p, dtype=np.float64) - [x0, y0]) * SS * 16).astype(np.int32).reshape(-1, 1, 2)
                cv2.fillPoly(m, [pts], 255, shift=4, lineType=cv2.LINE_8)
            return m

        slab_m = fill_mask(doc['slabs'])
        wall_m = fill_mask(doc['walls'])
        wcount = int((wall_m > 0).sum()) or 1
        spill = int(((wall_m > 0) & (slab_m == 0)).sum()) / wcount
        add('raster.walls_inside_slab', spill <= 0.003, f'spill {spill*100:.3f}% (limit 0.3%)')
        # rooms vs slab, walls, each other
        worst_wall_ov = (0.0, None)
        worst_out = (0.0, None)
        for r in rooms:
            bb = core.poly_bbox(r['polygon'])
            x0, y0 = max(0, int(math.floor(bb[0] * SS)) - 2), max(0, int(math.floor(bb[1] * SS)) - 2)
            x1, y1 = min(W2, int(math.ceil(bb[2] * SS)) + 2), min(H2, int(math.ceil(bb[3] * SS)) + 2)
            rm = fill_mask([r['polygon']], (x0, y0, x1, y1))
            a = int((rm > 0).sum())
            if a == 0:
                continue
            ovw = int(((rm > 0) & (wall_m[y0:y1, x0:x1] > 0)).sum()) / a
            out = int(((rm > 0) & (slab_m[y0:y1, x0:x1] == 0)).sum()) / a
            if ovw > worst_wall_ov[0]:
                worst_wall_ov = (ovw, r.get('nodeId') or r.get('role'))
            if out > worst_out[0]:
                worst_out = (out, r.get('nodeId') or r.get('role'))
        add('raster.rooms_clear_of_walls', worst_wall_ov[0] <= 0.003, f'worst overlap {worst_wall_ov[0]*100:.3f}% at {worst_wall_ov[1]} (limit 0.3%)')
        add('raster.rooms_inside_slab', worst_out[0] <= 0.003, f'worst outside {worst_out[0]*100:.3f}% at {worst_out[1]} (limit 0.3%)')
        # pairwise room overlap (node rooms only, bbox filtered)
        pairs_bad = []
        nrs = node_rooms
        pbb = [core.poly_bbox(r['polygon']) for r in nrs]
        pmasks = {}
        for i in range(len(nrs)):
            for j in range(i + 1, len(nrs)):
                if pbb[i][0] >= pbb[j][2] or pbb[j][0] >= pbb[i][2] or pbb[i][1] >= pbb[j][3] or pbb[j][1] >= pbb[i][3]:
                    continue
                # quick check: bbox intersection area
                ix0, iy0 = max(pbb[i][0], pbb[j][0]), max(pbb[i][1], pbb[j][1])
                ix1, iy1 = min(pbb[i][2], pbb[j][2]), min(pbb[i][3], pbb[j][3])
                if (ix1 - ix0) * (iy1 - iy0) < 0.5:
                    continue
                x0, y0 = max(0, int(math.floor(ix0 * SS)) - 2), max(0, int(math.floor(iy0 * SS)) - 2)
                x1, y1 = min(W2, int(math.ceil(ix1 * SS)) + 2), min(H2, int(math.ceil(iy1 * SS)) + 2)
                mi = fill_mask([nrs[i]['polygon']], (x0, y0, x1, y1))
                mj = fill_mask([nrs[j]['polygon']], (x0, y0, x1, y1))
                ab = int(((mi > 0) & (mj > 0)).sum())
                if ab == 0:
                    continue
                small = min(int((mi > 0).sum()), int((mj > 0).sum())) or 1
                if ab / small > 0.002:
                    pairs_bad.append((nrs[i]['nodeId'], nrs[j]['nodeId'], round(ab / small * 100, 2)))
        add('raster.rooms_pairwise_no_overlap', not pairs_bad, f'overlaps: {pairs_bad[:4]}')
        # free floor inside slab
        free_out = 0.0
        for f in doc.get('free', []):
            bb = core.poly_bbox(f['polygon'])
            x0, y0 = max(0, int(math.floor(bb[0] * SS)) - 2), max(0, int(math.floor(bb[1] * SS)) - 2)
            x1, y1 = min(W2, int(math.ceil(bb[2] * SS)) + 2), min(H2, int(math.ceil(bb[3] * SS)) + 2)
            fm = fill_mask([f['polygon']], (x0, y0, x1, y1))
            a = int((fm > 0).sum()) or 1
            free_out = max(free_out, int(((fm > 0) & (slab_m[y0:y1, x0:x1] == 0)).sum()) / a)
        add('raster.free_inside_slab', free_out <= 0.005, f'free outside slab worst {free_out*100:.3f}%')

    # ---------------- openings geometry
    def seg_center(seg):
        return ((seg[0] + seg[2]) / 2.0, (seg[1] + seg[3]) / 2.0)

    def seg_len(seg):
        return math.hypot(seg[2] - seg[0], seg[3] - seg[1])

    doors = doc['doors']
    windows = doc['windows']
    bad_gap_d = []
    for i, seg in enumerate(doors):
        c = seg_center(seg)
        if G.strict_in_walls(*c) or G.dist_walls(*c) < 2.0:
            bad_gap_d.append(('mid', i, [round(v, 1) for v in c]))
        for t in (0.25, 0.75):
            p = (seg[0] + (seg[2] - seg[0]) * t, seg[1] + (seg[3] - seg[1]) * t)
            if G.strict_in_walls(*p):
                bad_gap_d.append(('q', i, [round(v, 1) for v in p]))
        for jp in ((seg[0], seg[1]), (seg[2], seg[3])):
            if G.dist_walls(*jp) > 2.0:
                bad_gap_d.append(('jamb', i, [round(v, 1) for v in jp], round(G.dist_walls(*jp), 2)))
    add('doors.real_gaps_and_jambs', not bad_gap_d, f'{len(doors)} doors; bad={bad_gap_d[:4]}')
    bad_gap_w = []
    for i, seg in enumerate(windows):
        c = seg_center(seg)
        if G.strict_in_walls(*c) or G.dist_walls(*c) < 1.2:
            bad_gap_w.append(('mid', i, [round(v, 1) for v in c], round(G.dist_walls(*c), 2)))
        for t in (0.25, 0.75):
            p = (seg[0] + (seg[2] - seg[0]) * t, seg[1] + (seg[3] - seg[1]) * t)
            if G.strict_in_walls(*p):
                bad_gap_w.append(('q', i, [round(v, 1) for v in p]))
        for jp in ((seg[0], seg[1]), (seg[2], seg[3])):
            if G.dist_walls(*jp) > 2.0:
                bad_gap_w.append(('jamb', i, [round(v, 1) for v in jp], round(G.dist_walls(*jp), 2)))
    add('windows.real_gaps_and_jambs', not bad_gap_w, f'{len(windows)} windows; bad={bad_gap_w[:4]}')
    dlens = [seg_len(s) for s in doors]
    add('doors.widths_34_75', all(33.5 <= L <= 75.5 for L in dlens), f'min {min(dlens):.1f} max {max(dlens):.1f} n={len(dlens)}')
    wlens = [seg_len(s) for s in windows]
    add('windows.lengths_50_135', all(49.5 <= L <= 135.5 for L in wlens), f'min {min(wlens):.1f} max {max(wlens):.1f} n={len(wlens)}')
    dc = [seg_center(s) for s in doors]
    wc = [(seg_center(s), seg_len(s)) for s in windows]
    add('doors.total_69', len(doors) == 69, f'{len(doors)} doors (expected 69 = 28 west + 22 lower + 19 east)')
    add('windows.total_85', len(windows) == 85, f'{len(windows)} windows (expected 85)')
    # exact door centres (x, y) against the 19.12 contract; every expected centre must be present within 0.1 px
    def _arc_door_center(a_deg):
        half = math.degrees((49.0 / 2.0) / 1100.0)
        A = arc_pt(a_deg - half, 1100.0); B = arc_pt(a_deg + half, 1100.0)
        return (round((A[0] + B[0]) / 2.0, 2), round((A[1] + B[1]) / 2.0, 2))
    expected_doors = list(EXACT_DOOR_CENTERS) + [_arc_door_center(a) for a in ARC_DOORS] + [
        (2265.44, 2660.0), (2328.0, 2586.21), (2316.0, 2710.0),
        (3680.0, 1642.0), (3660.0, 1271.0), (3764.0, 1720.0), (3464.0, 422.0), (3810.0, 422.0),
        (3770.0, 290.0), (3800.0, 155.0), (3516.0, 120.0),
    ]
    door_missing = []
    door_unmatched = []
    used = set()
    for (ex, ey) in expected_doors:
        best = None
        for k, (cx, cy) in enumerate(dc):
            d = math.hypot(cx - ex, cy - ey)
            if best is None or d < best[0]:
                best = (d, k)
        if best is None or best[0] > 0.15:
            door_missing.append((ex, ey, None if best is None else round(best[0], 2)))
        else:
            used.add(best[1])
    for k, (cx, cy) in enumerate(dc):
        if k not in used:
            door_unmatched.append((round(cx, 2), round(cy, 2)))
    add('doors.exact_centers_69', not door_missing and not door_unmatched and len(expected_doors) == 69 and len(doors) == 69,
        f'expected={len(expected_doors)} missing={door_missing[:5]} extra={door_unmatched[:5]}')

    def near_door(pt, tol=1.6):
        return min((math.hypot(c[0] - pt[0], c[1] - pt[1]) for c in dc), default=1e9) <= tol

    def near_win(pt, ln=None, tol=1.6):
        best = 1e9
        for c, L in wc:
            if ln is not None and abs(L - ln) > 1.8:
                continue
            best = min(best, math.hypot(c[0] - pt[0], c[1] - pt[1]))
        return best <= tol

    def door_on(pred, tol=2.0):
        """Any door segment lying on the line described by pred(x,y) == 0 with center satisfying it?"""
        hits = 0
        for s in doors:
            c = seg_center(s)
            if pred(c[0], c[1], s):
                hits += 1
        return hits

    # ---------------- TZ anchors: WEST
    miss = []
    for t in (526, 610):
        if not near_door(P(-92, t)):
            miss.append(f'endcap a=-92 t={t}')
    for t in (535, 610):
        if not near_door(P(92, t)):
            miss.append(f'endcap a=92 t={t}')
    if not near_door(P(0, 720)):
        miss.append('portal corridor->u3 a=0 t=720')
    for t in CORR_W_DOORS:
        if not near_door(P(-68, t)):
            miss.append(f'corridor west t={t}')
    for t in CORR_E_DOORS:
        if not near_door(P(68, t)):
            miss.append(f'corridor east t={t}')
    if not near_door(P(124, 2900)):
        miss.append('stair B door t=2900')
    add('tz.west.doors', not miss, f'missing: {miss[:6]}')

    # west cross-links: a door segment crossing the given basis line within the given t-range
    def invP(x, y):
        # x = 370 + 0.052*(t-720) + a ; y = t - 0.052*a
        # t = y + 0.052*a -> x = 370 + 0.052*(y + 0.052*a - 720) + a
        a = (x - 370.0 - 0.052 * (y - 720.0)) / (1.0 + 0.052 * 0.052)
        t = y + 0.052 * a
        return a, t

    def door_crosses_a(a_val, t0, t1, tol=1.5):
        """Door IN a wall a=a_val (segment runs along t, both ends on a_val), centre t within [t0,t1]."""
        for s in doors:
            a1, t1_ = invP(s[0], s[1]); a2, t2_ = invP(s[2], s[3])
            if abs(a1 - a_val) <= tol and abs(a2 - a_val) <= tol and abs(t2_ - t1_) > 5:
                tc = (t1_ + t2_) / 2
                if t0 - tol <= tc <= t1 + tol:
                    return True
        return False

    def door_crosses_t(t_val, a0, a1, tol=1.5):
        """Door IN a wall t=t_val (segment runs along a, both ends on t_val), centre a within [a0,a1]."""
        for s in doors:
            a1_, t1_ = invP(s[0], s[1]); a2_, t2_ = invP(s[2], s[3])
            if abs(t1_ - t_val) <= tol and abs(t2_ - t_val) <= tol and abs(a2_ - a1_) > 5:
                ac = (a1_ + a2_) / 2
                if a0 - tol <= ac <= a1 + tol:
                    return True
        return False

    miss = []
    cross_checks = [
        (door_crosses_a(-170, 2248, 2248, 2), 'u13/u14 a=-170 t=2248'),
        (door_crosses_t(2360, -316, -170, 2), 'u13->u15 (312ю/316ю) t=2360'),
        (door_crosses_t(1614, -316, -68, 2), 'aux entrance from u10 t=1614'),
        (door_crosses_t(1509, 72, 305, 2), 'u22->u23 t=1509'),
        (door_crosses_t(2127, 72, 305, 2), 'u25->u26 t=2127'),
    ]
    for ok, nm in cross_checks:
        if nm and not ok:
            miss.append(nm)
    add('tz.west.cross_links', not miss, f'missing: {miss[:6]}')

    # coverage along west corridor walls (inside wall at axis away from openings) + open at door centres
    cov_fail = []
    for a_val, t_list, t0, t1, nm in ((-68, CORR_W_DOORS, 730, 2888, 'corr_w'), (68, CORR_E_DOORS, 730, 2620, 'corr_e')):
        bad_cov = 0
        tot = 0
        t = t0
        while t <= t1:
            if all(abs(t - dt) > 32 for dt in t_list):
                tot += 1
                pt = P(a_val, t)
                if not G.strict_in_walls(*pt):
                    bad_cov += 1
            t += 4.0
        if bad_cov > 0:
            cov_fail.append(f'{nm}: {bad_cov}/{tot} not covered')
    # outer walls west/east
    for a_val, wins, t0, t1, nm in ((-316, WEST_WIN_T, 905, 2888, 'west_outer'), (316, EAST_WIN_T, 905, 2615, 'east_outer')):
        bad_cov = tot = 0
        t = t0
        while t <= t1:
            if all(abs(t - dt) > 52 for dt in wins):
                tot += 1
                if not G.strict_in_walls(*P(a_val, t)):
                    bad_cov += 1
            t += 5.0
        if bad_cov > 0:
            cov_fail.append(f'{nm}: {bad_cov}/{tot} not covered')
    # upper block west wall axis a=-334 (t 450..890) and outer face gap (a=-347 not in wall)
    for t in (460, 600, 750, 880):
        if not G.strict_in_walls(*P(-334, t)):
            cov_fail.append(f'upper west wall a=-334 t={t} not covered')
    for t in (500, 800):
        if G.covered_wall(*P(-347, t), tol=0.5):
            cov_fail.append(f'upper block west face crosses a=-347 at t={t}')
    add('geometry.west.wall_coverage', not cov_fail, f'{cov_fail[:5]}')

    # ---------------- WEST 19.12 corrections (merged u6, dining u16, corner L wall, open corner)
    wfix = []
    for t in (735, 780, 830, 875):
        if G.strict_in_walls(*P(-161, t)):
            wfix.append(f'part_-161 still a wall at t={t}')
    if near_door(P(-161, 755), 3.0):
        wfix.append('old u6/u7 door t=755 still present')
    u6 = next((r for r in node_rooms if r['nodeId'] == 'u:120:6'), None)
    if not u6 or not (point_in_poly(*P(-250, 800), u6['polygon']) and point_in_poly(*P(-100, 850), u6['polygon'])):
        wfix.append('u6 merged polygon failed')
    if any(r.get('nodeId') == 'u:120:7' for r in rooms):
        wfix.append('u7 must be merged into u6')
    for nm, pt in (('part_-198', P(-198, 2600)), ('part_-198b', P(-198, 2800)),
                   ('part_2656', P(-250, 2656)), ('part_2685', P(-130, 2685)),
                   ('part_2745', P(-130, 2745)), ('wall_2894', P(-250, 2894)),
                   ('corner_baffle', (448.0, 2928.0))):
        if G.strict_in_walls(*pt):
            wfix.append(f'{nm} still present at {tuple(round(v, 1) for v in pt)}')
    for nm, pt in (('t=-161 door', P(-161, 755)), ('a=-198 t=2715', P(-198, 2715)),
                   ('a=-255 t=2656', P(-255, 2656)), ('a=-130 t=2685', P(-130, 2685)),
                   ('a=-130 t=2745', P(-130, 2745))):
        if near_door(pt, 3.0):
            wfix.append(f'phantom door {nm}')
    if not door_crosses_a(-68, 2424, 2424, 1.5):
        wfix.append('corridor_W door t=2424 missing')
    if not door_crosses_a(-68, 2717, 2717, 1.5):
        wfix.append('corridor_W door t=2717 missing')
    din = next((r for r in node_rooms if r['nodeId'] == 'u:120:16'), None)
    if din is None:
        wfix.append('dining u16 missing')
    else:
        dpoly = din['polygon']
        for nm, pt in (('label (302,2955)', (302.0, 2955.0)), ('old u16', (220.0, 2800.0)),
                       ('old u17', (330.0, 2600.0)), ('corner ext', (470.0, 3100.0)),
                       ('lower ext', (450.0, 3200.0))):
            if not point_in_poly(pt[0], pt[1], dpoly):
                wfix.append(f'u16 does not contain {nm}')
        if point_in_poly(492.0, 3041.0, dpoly):
            wfix.append('u16 enters passage axis (492,3041)')
        if poly_area(dpoly) < 190000.0:
            wfix.append(f'u16 too small area {poly_area(dpoly):.0f}')
        if din.get('role') != 'dining':
            wfix.append(f'u16 role {din.get("role")}')
    for z in ('u:120:17', 'u:120:18'):
        if any(r.get('nodeId') == z for r in node_rooms):
            wfix.append(f'{z} must be merged into u16')
    Lpoly = [[452.0, 3018.0], [460.0, 3018.0], [460.0, 3066.0], [511.0, 3066.0], [511.0, 3074.0], [452.0, 3074.0]]
    lfound = any(len(w) == 6 and all(any(abs(a[0] - b[0]) < 1e-6 and abs(a[1] - b[1]) < 1e-6 for b in w) for a in Lpoly)
                 for w in doc['walls'])
    if not lfound:
        wfix.append('corner_L wall 6-gon missing')
    for nm, pt, want in (('knee (456,3070)', (456.0, 3070.0), True), ('arm v (456,3040)', (456.0, 3040.0), True),
                         ('arm h (490,3070)', (490.0, 3070.0), True), ('outside w', (448.0, 3040.0), False),
                         ('outside s', (490.0, 3080.0), False), ('outside e', (465.0, 3040.0), False)):
        if G.strict_in_walls(*pt) != want:
            wfix.append(f'corner_L {nm}: expected {want}')
    if G.strict_in_walls(492.0, 3041.0) or G.dist_walls(492.0, 3041.0) < 12.0:
        wfix.append(f'passage (492,3041) blocked/too close d={G.dist_walls(492.0, 3041.0):.1f}')
    if not any(point_in_poly(492.0, 3041.0, f['polygon']) for f in doc.get('free', []) if f.get('zone') == 'west'):
        wfix.append('(492,3041) not in west free floor')
    if any(point_in_poly(492.0, 3041.0, r['polygon']) for r in rooms):
        wfix.append('(492,3041) inside a room')
    for xv in (520.0, 560.0, 600.0, 640.0, 680.0, 720.0, 760.0, 800.0):
        if G.strict_in_walls(xv, 3041.0) or G.dist_walls(xv, 3041.0) < 10.0:
            wfix.append(f'B->V passage y=3041 x={xv} blocked/close d={G.dist_walls(xv, 3041.0):.1f}')
    add('west.corrections_19_12', not wfix, f'{wfix[:5]}')

    # windows west/east anchors + lengths
    miss = []
    for t in EAST_WIN_T:
        if not near_win(P(316, t), 86.0):
            miss.append(f'east a=316 t={t}')
    for t in WEST_WIN_T:
        if not near_win(P(-316, t), 86.0):
            miss.append(f'west a=-316 t={t}')
    add('tz.west.east_windows_11_7', not miss, f'missing: {miss[:6]}')

    # ---------------- TZ anchors: LOWER (19.12: u62=Ж, u63=313юа, merged u35/u38, closed doors, new x2304/x2378)
    miss = []
    for x in (925, 990):
        if not near_door((x, 2972)):
            miss.append(f'small rooms door x={x}')
    for x in TOP_DOORS_X:
        if not near_door((x, 2972)):
            miss.append(f'corr north door x={x}')
    for x in BOT_DOORS_X:
        if not near_door((x, 3110)):
            miss.append(f'corr south door x={x}')
    for x, y in ((2304, 2906), (2378, 2808), (2378, 3192), (2460, 2948), (2460, 3150)):
        if not near_door((x, y)):
            miss.append(f'door ({x},{y})')
    if not near_door((2228, 2813)):
        miss.append('V->u47 opening y=2813')
    if not door_on(lambda cx, cy, s: abs(cx - 1481) < 1.0 and abs(s[0] - s[2]) < 1.0 and 3150 <= cy <= 3210):
        miss.append('side door x=1481 y~3180 (u38->u40)')
    # closed old openings: no door segment, wall must be solid (filled)
    for x, y in ((763, 3110), (1108, 3110), (1186, 3180), (1625, 3180), (2378, 3038)):
        if near_door((x, y), 2.0):
            miss.append(f'phantom door ({x},{y})')
        if not G.strict_in_walls(float(x), float(y)):
            miss.append(f'closed opening ({x},{y}) is not filled with wall')
    # removed partitions below y=3110 must be absent walls
    for x in (890, 1040, 1330):
        for y in (3150, 3250, 3340):
            if G.strict_in_walls(float(x), float(y)):
                miss.append(f'removed partition x={x} y={y} still in walls')
    # u40 (320.1ю): no direct corridor door on y=3110 at x=1553; only via u38 door x=1481
    if G.strict_in_walls(1553.0, 3110.0) is not True:
        miss.append('y3110 at x=1553 must be solid (u40 has no corridor door)')
    add('tz.lower.doors', not miss, f'{miss[:6]}')

    # lower merged rooms / Z rooms (u35, u38, u43, u62, u63)
    lfix = []
    u35 = next((r for r in node_rooms if r['nodeId'] == 'u:120:35'), None)
    u38 = next((r for r in node_rooms if r['nodeId'] == 'u:120:38'), None)
    u40 = next((r for r in node_rooms if r['nodeId'] == 'u:120:40'), None)
    if not u35 or not (point_in_poly(700.0, 3200.0, u35['polygon']) and point_in_poly(960.0, 3200.0, u35['polygon'])
                       and point_in_poly(1100.0, 3300.0, u35['polygon'])):
        lfix.append('u35 merged polygon does not cover old u36/u37')
    if u35 and u38:
        bb35 = core.poly_bbox(u35['polygon']); bb38 = core.poly_bbox(u38['polygon'])
        if not (abs(bb35[0] - 646.0) < 0.01 and abs(bb35[2] - 1182.0) < 0.01 and abs(bb35[1] - 3120.5) < 0.01 and abs(bb35[3] - 3364.0) < 0.01):
            lfix.append(f'u35 bbox {bb35}')
        if not (abs(bb38[0] - 1190.0) < 0.01 and abs(bb38[2] - 1477.0) < 0.01 and point_in_poly(1258.0, 3375.0, u38['polygon'])):
            lfix.append(f'u38 merged polygon/bay wrong bb={bb38}')
        c38 = u38['center']
        if abs(c38[0] - 1330.0) > 6.0 or abs(c38[1] - 3240.0) > 8.0:
            lfix.append(f'u38 center {c38} not near (1330,3240)')
    else:
        lfix.append('u35/u38 missing')
    for z in ('u:120:36', 'u:120:37', 'u:120:39'):
        if any(r.get('nodeId') == z for r in node_rooms):
            lfix.append(f'{z} must be merged')
    for z, nm, cen in (('u:120:62', 'Ж', (928.5, 2910.75)), ('u:120:63', '313юа', (998.5, 2910.75))):
        r = next((x for x in node_rooms if x['nodeId'] == z), None)
        if not r:
            lfix.append(f'{z} missing')
            continue
        if r.get('name') != nm:
            lfix.append(f'{z} name {r.get("name")!r} != {nm!r}')
        if abs(r['center'][0] - cen[0]) > 0.6 or abs(r['center'][1] - cen[1]) > 0.6:
            lfix.append(f'{z} center {r["center"]} != {cen}')
        if len(r['polygon']) != 4:
            lfix.append(f'{z} polygon changed')
    cub = (doc.get('details') or {}).get('cubicles', [])
    clines = (doc.get('details') or {}).get('cubicle_lines', [])
    if len(cub) != 3 or len(clines) != 6:
        lfix.append(f'cubicles changed: {len(cub)}/{len(clines)}')
    u43 = next((r for r in node_rooms if r['nodeId'] == 'u:120:43'), None)
    if not u43 or u43.get('name') != '330юа' or not point_in_poly(2000.0, 3250.0, u43['polygon']) or not point_in_poly(2300.0, 3300.0, u43['polygon']):
        lfix.append('u43 polygon/name wrong')
    # door widths at new/changed openings
    for pt, w in (((2304.0, 3110.0), 60.0), ((2378.0, 2808.0), 52.0), ((2378.0, 3192.0), 46.0)):
        ws = [seg_len(s) for s in doors if math.hypot(seg_center(s)[0] - pt[0], seg_center(s)[1] - pt[1]) < 0.6]
        if not ws or abs(ws[0] - w) > 0.3:
            lfix.append(f'door {pt} width {ws} != {w}')
    add('lower.corrections_19_12', not lfix, f'{lfix[:5]}')

    # lower straight axes coverage (y=2710 top, y=3375 bottom, y=2972, y=3110) & courtyard-facing windows
    cov_fail = []
    top_w = [(1113, 84), (1258, 84), (1405.5, 84), (1553, 84), (1698.5, 84), (1843.5, 84), (1966, 80)]
    miss = []
    for x, L in top_w:
        if not near_win((x, 2710), L):
            miss.append(f'top window x={x}')
    # bottom + bay + right windows
    for x, L in ((766, 128), (965, 84), (1113, 84), (1405.5, 84), (1553, 84), (1698.5, 84), (1999.5, 86), (2146.5, 86), (2293.5, 86)):
        if not near_win((x, 3375), L):
            miss.append(f'bottom window x={x}')
    for pt, L in (((1258, 3399), 64), ((1843.5, 3399), 64), ((2558, 2829), 86), ((2582, 3049), 64), ((2558, 3262.5), 86)):
        if not near_win(pt, L):
            miss.append(f'window {pt}')
    add('tz.lower.windows', not miss, f'missing: {miss[:6]}')

    # straight axis coverage
    axes = [('y2972', 2972, 825, 1905, 'h', [(x, 30) for x in (925, 990) + tuple(TOP_DOORS_X)]),
            ('y3110', 3110, 650, 2360, 'h', [(961, 30), (1406, 30), (1699, 30), (1845, 30), (2304, 36)]),
            ('y2710', 2710, 835, 1885, 'h', [(x, 50) for x, L in top_w if x < 1880]),
            ('y3375', 3375, 655, 1195, 'h', [(766, 72), (965, 50), (1113, 50)]),
            ('y3375b', 3375, 1325, 1780, 'h', [(1405.5, 50), (1553, 50), (1698.5, 50)]),
            ('y3375c', 3375, 1950, 2350, 'h', [(1999.5, 52), (2146.5, 52), (2293.5, 52)]),
            ('y1642', 1642, 3330, 3940, 'h', [(3680, 32)]),
            ('y1813', 1813, 3330, 3940, 'h', [(3370, 50), (3515, 50), (3655, 50), (3852, 47)]),
            ]
    for nm, yv, x0, x1, _, ops in axes:
        bad = tot = 0
        x = x0
        while x <= x1:
            if all(abs(x - ox) > ow for ox, ow in ops):
                tot += 1
                if not G.strict_in_walls(x, yv):
                    bad += 1
            x += 4.0
        if bad:
            cov_fail.append(f'{nm}: {bad}/{tot} uncovered')
    # y=2710 check from 835..1885 excludes windows; ensure coverage segments between windows:
    add('geometry.lower_and_tower.axis_coverage', not cov_fail, f'{cov_fail[:5]}')

    # ---------------- TZ anchors: EAST arc + tower (19.12: divider door y2660, split wall door, y2710 opening, u57 gallery)
    miss = []
    for a in ARC_DOORS:
        if not near_door(arc_pt(a, 1100)):
            miss.append(f'R1100 door a={a}')
    # u48/u49 divider door moved from y≈2600 to y=2660, width 40, on the line (2260,2710)-(2280,2526)
    D0v, D1v = (2260.0, 2710.0), (2280.0, 2526.0)
    dvx, dvy = D1v[0] - D0v[0], D1v[1] - D0v[1]
    Lv = math.hypot(dvx, dvy)
    ok_div = False
    for s in doors:
        cx, cy = seg_center(s)
        dline = abs((cx - D0v[0]) * dvy - (cy - D0v[1]) * dvx) / Lv
        if dline < 0.4 and abs(cy - 2660.0) < 0.6 and abs(seg_len(s) - 40.0) < 0.3:
            ok_div = True
        if dline < 1.0 and abs(cy - 2600.0) < 4.0:
            miss.append('old u48/u49 door y~2600 must be filled')
    if not ok_div:
        miss.append('u48/u49 door y=2660 w40')
    # new split wall door: center (2328, 2586.21), width 34, axis direction (cos8.7, sin8.7)
    dvx2, dvy2 = math.cos(math.radians(8.7)), math.sin(math.radians(8.7))
    ok_sp = False
    for s in doors:
        cx, cy = seg_center(s)
        dline = abs((cx - 2274.347826) * dvy2 - (cy - 2578.0) * dvx2)
        if dline < 0.4 and abs(cx - 2328.0) < 0.4 and abs(seg_len(s) - 34.0) < 0.3:
            ok_sp = True
    if not ok_sp:
        miss.append('split_u49 door (2328,2586.2) w34')
    # new opening x=2316 w54 in arc_alpha0 (y=2710): door centre (2316,2710)
    ok_ao = False
    for s in doors:
        cx, cy = seg_center(s)
        if abs(cx - 2316.0) < 0.4 and abs(cy - 2710.0) < 0.4 and abs(seg_len(s) - 54.0) < 0.3:
            ok_ao = True
    if not ok_ao:
        miss.append('arc_alpha0 opening x=2316 w54')
    for pt, nm in (((3680, 1642), 'gallery->hall I door x=3680'), ((3660, 1271), 'u59 entry x=3660'),
                   ((3464, 422), 'u60 portal x=3464'), ((3810, 422), 'u61 portal x=3810')):
        if not near_door(pt, 2.0):
            miss.append(nm)
    # doors on walls x=3764 (gallery->u58), x=3770 (u60/u61), y=155 link to u61
    if not door_on(lambda cx, cy, s: abs(s[0] - s[2]) < 1.0 and abs(cx - 3764) < 1.2 and 1650 <= cy <= 1805):
        miss.append('gallery->u58 x=3764')
    if not door_on(lambda cx, cy, s: abs(s[0] - s[2]) < 1.0 and abs(cx - 3770) < 1.2 and 160 <= cy <= 417):
        miss.append('u60<->u61 x=3770')
    if not door_on(lambda cx, cy, s: abs(cy - 155) < 1.2 and abs(s[1] - s[3]) < 1.0 and 3516 <= cx <= 3925):
        miss.append('D->u61 y=155')
    if not door_on(lambda cx, cy, s: abs(cy - 155) < 1.2 and abs(s[1] - s[3]) < 1.0 and 3320 <= cx <= 3516) and \
       not door_on(lambda cx, cy, s: abs(cx - 3516) < 1.2 and abs(s[0] - s[2]) < 1.0 and 23 <= cy <= 155):
        miss.append('D->tech door')
    if near_door(V_ARC_OPENING, 0.5):
        pass
    add('tz.east.doors', not miss, f'missing: {miss[:6]}')

    # ---------------- EAST 19.12 corrections: split wall/u49 compartment/vestibule, arc_alpha0 opening, u57 gallery
    efix = []
    S = (2274.3478260869565, 2578.0)
    dsplit = (math.cos(math.radians(8.7)), math.sin(math.radians(8.7)))
    nsplit = (dsplit[1], -dsplit[0])

    def spt(s, off=0.0):
        return (S[0] + dsplit[0] * s + nsplit[0] * off, S[1] + dsplit[1] * s + nsplit[1] * off)
    for s_ in (12.0, 25.0, 88.0, 98.0):
        if not G.strict_in_walls(*spt(s_)):
            efix.append(f'split_u49 solid missing at s={s_}')
    for s_ in (50.0, 54.277, 58.0):
        if G.strict_in_walls(*spt(s_)):
            efix.append(f'split_u49 door blocked at s={s_}')
    for s_ in (18.0, 90.0):
        for off in (-3.0, 3.0):
            if not G.strict_in_walls(*spt(s_, off)):
                efix.append(f'split_u49 thickness <8 at s={s_} off={off}')
        for off in (-5.0, 5.0):
            if G.strict_in_walls(*spt(s_, off)):
                efix.append(f'split_u49 thickness >10 at s={s_} off={off}')
    if G.strict_in_walls(*spt(-8.0)):
        efix.append('split_u49 protrudes past divider')
    u49r = next((r for r in node_rooms if r['nodeId'] == 'u:120:49'), None)
    if not u49r:
        efix.append('u49 compartment missing')
    else:
        c49 = u49r['center']
        if abs(c49[0] - 2330.6) > 6.0 or abs(c49[1] - 2560.6) > 6.0:
            efix.append(f'u49 center {c49} not near (2330,2559)')
        a49 = poly_area(u49r['polygon'])
        if not (3500.0 <= a49 <= 5200.0):
            efix.append(f'u49 area {a49:.0f} not compartment-sized')
        for nm, pt, want in (('label (2330,2559)', (2330.0, 2559.0), True),
                             ('arc corridor (1095,4.5deg)', arc_pt(4.5, 1095.0), False)):
            if point_in_poly(pt[0], pt[1], u49r['polygon']) != want:
                efix.append(f'u49 {nm}: expected {want}')
    vest = [f for f in doc.get('free', []) if f.get('role') == 'vestibule']
    if len(vest) != 1:
        efix.append(f'vestibule free polygons {len(vest)} != 1')
    else:
        vp = vest[0]['polygon']
        for nm, pt, want in (('center (2330,2650)', (2330.0, 2650.0), True), ('south (2330,2690)', (2330.0, 2690.0), True),
                             ('u49 side (2330,2559)', (2330.0, 2559.0), False)):
            if point_in_poly(pt[0], pt[1], vp) != want:
                efix.append(f'vestibule {nm}: expected {want}')
        av = poly_area(vp)
        if not (9000.0 <= av <= 13000.0):
            efix.append(f'vestibule area {av:.0f}')
    # arc door alpha=4.5 eastern threshold stays free (no room) and threshold strip exists
    p_arc45 = arc_pt(4.5, 1100.0)
    if any(point_in_poly(p_arc45[0], p_arc45[1], r['polygon']) for r in rooms):
        efix.append('arc door alpha=4.5 threshold is inside a room')
    if not any(point_in_poly(*arc_pt(4.5, 1095.0), f['polygon']) for f in doc.get('free', [])):
        efix.append('arc door alpha=4.5 has no free threshold strip')
    # arc_alpha0 opening x=2316 w54 (y=2710): gap at centre, solid left/right, vestibule touches north face
    if G.strict_in_walls(2316.0, 2710.0):
        efix.append('arc_alpha0 opening x=2316 blocked')
    for xv in (2270.0, 2360.0, 2420.0):
        if not G.strict_in_walls(xv, 2710.0):
            efix.append(f'arc_alpha0 solid missing at x={xv}')
    # u57 is an open gallery: no node room, jumper removed, gallery floor inside corridor free polygon
    if any(r.get('nodeId') == 'u:120:57' for r in node_rooms):
        efix.append('u:120:57 must not be a room (open gallery)')
    jp0, jp1 = (3296.0, 1642.0), (3265.0, 1813.0)
    for tt in (0.2, 0.5, 0.8):
        jx, jy = jp0[0] + (jp1[0] - jp0[0]) * tt, jp0[1] + (jp1[1] - jp0[1]) * tt
        if G.strict_in_walls(jx, jy):
            efix.append(f'jumper_u57 still a wall at {round(jx, 1)},{round(jy, 1)}')
    for pt in ((3500.0, 1700.0), (3700.0, 1750.0), (3300.0, 1700.0), (3260.0, 1790.0)):
        if G.strict_in_walls(*pt):
            efix.append(f'gallery point {pt} is a wall')
        if any(point_in_poly(pt[0], pt[1], r['polygon']) for r in rooms):
            efix.append(f'gallery point {pt} inside a room')
        if not any(point_in_poly(pt[0], pt[1], f['polygon']) for f in doc.get('free', [])):
            efix.append(f'gallery point {pt} not in free floor')
    # wall_y1642 continuous 3216..3954 (door only at 3680), thickness 17, no gap to class wall / no corridor bulge
    for xv in (3222.0, 3235.0, 3250.0, 3265.0, 3280.0, 3320.0, 3500.0, 3600.0, 3750.0, 3900.0):
        if not G.strict_in_walls(xv, 1642.0):
            efix.append(f'wall_y1642 gap at x={xv}')
    for pt, want in (((3245.0, 1631.0), False), ((3245.0, 1653.0), False), ((3218.0, 1638.0), True),
                     ((3680.0, 1642.0), False), ((3245.0, 1634.5), True), ((3245.0, 1650.0), True)):
        if G.strict_in_walls(*pt) != want:
            efix.append(f'wall_y1642 {pt}: expected {want}')
    if G.strict_in_walls(3220.0, 1652.0):
        efix.append('wall_y1642/cut protrudes south into corridor at (3220,1652)')
    # 339ю is the room u56 now; old pseudo-POI metadata removed
    u56 = next((r for r in node_rooms if r['nodeId'] == 'u:120:56'), None)
    u58 = next((r for r in node_rooms if r['nodeId'] == 'u:120:58'), None)
    if not u56 or u56.get('name') != '339ю' or not u58 or u58.get('name') != '339аю':
        efix.append('u56(339ю)/u58(339аю) names wrong')
    if u58:
        bb58 = core.poly_bbox(u58['polygon'])
        if not (abs(bb58[0] - 3768.0) < 0.02 and abs(bb58[1] - 1650.5) < 0.02 and abs(bb58[2] - 3943.0) < 0.02 and abs(bb58[3] - 1802.0) < 0.02):
            efix.append(f'u58 polygon changed bbox={bb58}')
    if (doc.get('details') or {}).get('poi') is not None:
        efix.append('details.poi (fake 339ю point) must be removed')
    if any('339' in str(r.get('name')) for r in rooms if r.get('nodeId') not in ('u:120:56', 'u:120:58')):
        efix.append('unexpected 339* room name')
    add('east.corrections_19_12', not efix, f'{efix[:5]}')

    # high-rise block (D, hall u59, u60/u61) must be bit-identical to the 18.12 baseline
    hr_raw = json.dumps(high_rise_block(doc), ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()
    hr_sha = hashlib.sha256(hr_raw).hexdigest()
    add('tower.unchanged_high_rise_match', hr_sha == HIGH_RISE_SHA256, f'sha256={hr_sha[:16]}… expected {HIGH_RISE_SHA256[:16]}…')
    stats['high_rise_sha256'] = hr_sha

    # arc windows: exact calibrated centres + counts
    miss = []
    for a in OUTER_ARC_WIN:
        if not near_win(arc_pt(a, 1462), 68.0, 1.6):
            miss.append(f'R1462 a={a}')
    for a in INNER_ARC_WIN:
        if not near_win(arc_pt(a, 922), 70.0, 1.6):
            miss.append(f'R922 a={a}')
    add('tz.east.arc_windows_15_8', not miss, f'missing: {miss[:6]}')
    n_outer = n_inner = 0
    for s in windows:
        c = seg_center(s)
        R = math.hypot(c[0] - 3480.0, c[1] - 2710.0)
        if abs(R - 1462) < 2.0:
            n_outer += 1
        if abs(R - 922) < 2.0:
            n_inner += 1
    add('arc.window_counts_no_extra', n_outer == 15 and n_inner == 8, f'R1462={n_outer} (15), R922={n_inner} (8)')
    # center-line gaps at calibrated centres (doors/windows really break the curved walls)
    bad_arc = []
    for a in ARC_DOORS:
        if G.strict_in_walls(*arc_pt(a, 1100)):
            bad_arc.append(f'door R1100 a={a} blocked')
    for a in OUTER_ARC_WIN:
        if G.strict_in_walls(*arc_pt(a, 1462)):
            bad_arc.append(f'win R1462 a={a} blocked')
    for a in INNER_ARC_WIN:
        if G.strict_in_walls(*arc_pt(a, 922)):
            bad_arc.append(f'win R922 a={a} blocked')
    add('arc.openings_are_gaps', not bad_arc, f'{bad_arc[:5]}')
    # walls exist on arc axes away from openings
    arc_cov_fail = []

    def check_arc_axis(R, openings, a0, a1, nm, w_deg):
        bad = tot = 0
        a = a0
        while a <= a1:
            if all(abs(a - o) > w_deg for o in openings):
                tot += 1
                pt = arc_pt(a, R)
                # covered by wall material; points on the shared radial seam between two abutting parts count as covered
                if not (G.strict_in_walls(*pt) or G.dist_walls(*pt) <= 0.05):
                    bad += 1
            a += 0.25
        if bad:
            arc_cov_fail.append(f'{nm}: {bad}/{tot}')

    check_arc_axis(1462, OUTER_ARC_WIN, 0.6, 79.2, 'R1462', 3.2)
    check_arc_axis(922, INNER_ARC_WIN, 0.6, 76.2, 'R922', 3.3)
    # R1100 wall has doors AND radial partitions (all covered at axis except doors)
    check_arc_axis(1100, ARC_DOORS, 0.3, 76.0, 'R1100', 2.3)
    add('arc.wall_coverage', not arc_cov_fail, f'{arc_cov_fail[:5]}')
    # radial partitions exist at 8.7..67.1 deg between R=1150 and 1410 (axes)
    part_fail = []
    for a in (8.7, 18.3, 28.1, 38.6, 47.5, 57.4, 67.1):
        for R in (1160.0, 1280.0, 1400.0):
            if not G.strict_in_walls(*arc_pt(a, R)):
                part_fail.append(f'{a}@{R}')
    # last boundary: common vertical X=3220 from outer wall to classes wall (axis x=3220, y 1280..1630, away from openings)
    for yv in (1290.0, 1400.0, 1550.0, 1625.0):
        if not G.strict_in_walls(3220.0, yv):
            part_fail.append(f'X3220 y={yv}')
    add('arc.radial_partitions', not part_fail, f'missing: {part_fail[:5]}')
    # calibrated windows list check: exact angles derived from window centers
    outer_meas = sorted(round(math.degrees(math.atan2(2710.0 - seg_center(s)[1], 3480.0 - seg_center(s)[0])), 2)
                        for s in windows if abs(math.hypot(seg_center(s)[0] - 3480.0, seg_center(s)[1] - 2710.0) - 1462) < 2.0)
    inner_meas = sorted(round(math.degrees(math.atan2(2710.0 - seg_center(s)[1], 3480.0 - seg_center(s)[0])), 2)
                        for s in windows if abs(math.hypot(seg_center(s)[0] - 3480.0, seg_center(s)[1] - 2710.0) - 922) < 2.0)
    add('arc.calibration_angles_15_8', all(abs(a - b) < 0.15 for a, b in zip(outer_meas, OUTER_ARC_WIN)) and
        all(abs(a - b) < 0.15 for a, b in zip(inner_meas, INNER_ARC_WIN)),
        f'outer={outer_meas} inner={inner_meas}')

    # tower windows: u59 5+5 (x=3346/3942), u60/u61 2+2, I top window, u57/u58 4
    def win_on(pred):
        return sum(1 for s in windows if pred(seg_center(s), s))
    n_u59 = win_on(lambda c, s: abs(s[0] - s[2]) < 1 and ((abs(c[0] - 3346) < 1.5 and 430 < c[1] < 1265) or (abs(c[0] - 3942) < 1.5 and 430 < c[1] < 1265)))
    n_u60 = win_on(lambda c, s: abs(s[0] - s[2]) < 1 and ((abs(c[0] - 3358) < 1.5 and 160 < c[1] < 417) or (abs(c[0] - 3925) < 1.5 and 160 < c[1] < 417)))
    n_I = win_on(lambda c, s: abs(s[1] - s[3]) < 1 and abs(c[1] - 1271) < 1.5 and 3220 < c[0] < 3346)
    n_5758 = win_on(lambda c, s: abs(s[1] - s[3]) < 1 and abs(c[1] - 1813) < 1.5 and 3265 < c[0] < 3945)
    add('tower.windows_counts', n_u59 == 10 and n_u60 == 4 and n_I == 1 and n_5758 == 4,
        f'u59={n_u59}(10) u60/61={n_u60}(4) topI={n_I}(1) u57/58={n_5758}(4)')

    # stairs: 11 flights, 4 points, steps 3..80, area
    names = [s.get('name') for s in doc['stairs']]
    add('stairs.flights_11', len(doc['stairs']) == 11, f'{len(doc["stairs"])} flights: {names}')
    bad_st = []
    for st in doc['stairs']:
        poly = st['polygon']
        if len(poly) != 4 or not is_simple(poly):
            bad_st.append((st.get('name'), 'not 4pt/simple'))
        if not (3 <= int(st.get('steps', 0)) <= 80):
            bad_st.append((st.get('name'), 'steps'))
        if poly_area(poly) < 0.6 * UNIT * UNIT:
            bad_st.append((st.get('name'), 'too small'))
    add('stairs.valid_flights', not bad_st, f'{bad_st[:4]}')
    # floor3d.js extrudes real 3D steps from edge p0,p1 to edge p3,p2 (flight is SVG-only):
    # every exported polygon must be cyclically oriented so mid(p3,p2)-mid(p0,p1) is along flight (+dot, cos~1).
    step_fail = []
    step_info = []
    dirs = {}
    for st in doc['stairs']:
        poly = st['polygon']; fl = st.get('flight')
        if len(poly) != 4 or not fl:
            step_fail.append((st.get('name'), 'no 4-gon/flight'))
            continue
        fx, fy = fl[2] - fl[0], fl[3] - fl[1]
        Lf = math.hypot(fx, fy) or 1.0
        m01 = ((poly[0][0] + poly[1][0]) / 2.0, (poly[0][1] + poly[1][1]) / 2.0)
        m32 = ((poly[3][0] + poly[2][0]) / 2.0, (poly[3][1] + poly[2][1]) / 2.0)
        dx, dy = m32[0] - m01[0], m32[1] - m01[1]
        Ld = math.hypot(dx, dy) or 1.0
        dot = dx * fx + dy * fy
        cos = dot / (Ld * Lf)
        if not (dot > 0 and cos > 0.9995):
            step_fail.append((st.get('name'), f'dot={dot:.2f} cos={cos:.4f}'))
        if signed_area(poly) <= 0:
            step_fail.append((st.get('name'), 'winding changed'))
        dirs[st.get('name')] = (dx / Ld, dy / Ld)
        step_info.append({'name': st.get('name'), 'cos': round(cos, 6), 'dot_positive': bool(dot > 0),
                          'shift': st.get('vertex_shift'), 'step_dir': [round(dx / Ld, 4), round(dy / Ld, 4)]})
    for a_, b_ in (('A1', 'A2'), ('B1', 'B2'), ('V1', 'V2'), ('I1', 'I2'), ('I3', 'I2'), ('D1', 'D2')):
        if a_ in dirs and b_ in dirs:
            if dirs[a_][0] * dirs[b_][0] + dirs[a_][1] * dirs[b_][1] > -0.999:
                step_fail.append((a_, b_, 'not opposite'))
    # stair I: steps along X (not Y); middle I2 is the opposite of I1/I3
    for nm in ('I1', 'I2', 'I3'):
        if nm in dirs and abs(dirs[nm][0]) < 0.99:
            step_fail.append((nm, 'not along X'))
    add('stairs.polygon_step_along_flight', not step_fail, f'{step_fail[:5]}')
    stair_names = set(n for n in names if n)
    need_groups = {'A': 2, 'B': 2, 'V': 2, 'I': 3, 'D': 2}
    got = {k: sum(1 for n in names if n and n.startswith(k)) for k in need_groups}
    add('stairs.groups_A2_B2_V2_I3_D2', got == need_groups, f'{got}')
    # spec p5 line 11 / photos 120-A,B: screen directions — A upper left (-x), A lower right (+x);
    # B left down (+y), B right up (-y); V, I, D stay as their flight says.
    dir_fail = []
    for nm, axis, sgn in (('A1', 'x', -1), ('A2', 'x', 1), ('B1', 'y', 1), ('B2', 'y', -1)):
        st = next((s for s in doc['stairs'] if s.get('name') == nm), None)
        if not st or not st.get('flight'):
            dir_fail.append(f'{nm} missing flight')
            continue
        fl = st['flight']
        fx, fy = fl[2] - fl[0], fl[3] - fl[1]
        L = math.hypot(fx, fy) or 1.0
        sx, sy = fx / L, fy / L
        # west-wing basis is rotated (slope 0.052, ~3 deg): require dominant screen axis > 0.99
        ok = (sgn * sx > 0.99 and abs(sy) < 0.15) if axis == 'x' else (sgn * sy > 0.99 and abs(sx) < 0.15)
        if not ok:
            dir_fail.append((nm, round(sx, 4), round(sy, 4)))
    add('stairs.directions_A_B_screen', not dir_fail, f'{dir_fail[:5]}')
    # all 11 flights: 3D step axis (mid(p3,p2)-mid(p0,p1)) coincides with flight, cos = 1
    cos_one_fail = []
    for st in doc['stairs']:
        poly = st['polygon']; fl = st.get('flight') or []
        if len(poly) != 4 or len(fl) != 4:
            cos_one_fail.append((st.get('name'), 'no 4-gon/flight'))
            continue
        fx, fy = fl[2] - fl[0], fl[3] - fl[1]
        m01 = ((poly[0][0] + poly[1][0]) / 2.0, (poly[0][1] + poly[1][1]) / 2.0)
        m32 = ((poly[3][0] + poly[2][0]) / 2.0, (poly[3][1] + poly[2][1]) / 2.0)
        dx, dy = m32[0] - m01[0], m32[1] - m01[1]
        Ld, Lf = math.hypot(dx, dy), math.hypot(fx, fy)
        cos = (dx * fx + dy * fy) / (Ld * Lf) if Ld > 0 and Lf > 0 else -2.0
        if abs(cos - 1.0) > 1e-9:
            cos_one_fail.append((st.get('name'), round(cos, 12)))
    add('stairs.all_11_cos_one', not cos_one_fail, f'{cos_one_fail[:5]}')

    # ---------------- passages / corridor axes clear
    path_fail = []
    # west corridor centre a=0 (t 732..2880) clear of walls by >= 40 px
    for t in range(770, 2882, 12):
        pt = P(0.0, t)
        if G.dist_walls(*pt) < 40.0 or G.strict_in_walls(*pt):
            path_fail.append(f'west corridor a=0 t={t} d={G.dist_walls(*pt):.1f}')
    # arc corridor centre R=1011 (alpha 0.5..75.5)
    _a = 4.0
    while _a < 75.4:
        pt = arc_pt(_a, 1011.0)
        if G.dist_walls(*pt) < 40.0 or G.strict_in_walls(*pt):
            path_fail.append(f'arc corridor a={_a:.1f} d={G.dist_walls(*pt):.1f}')
        _a += 1.1
    # lower corridor centre y=3041 x 822..2332 (east wall x=2378 y3038 is closed by 19.12 corrections)
    for x in range(822, 2342, 10):
        pt = (float(x), 3041.0)
        if G.dist_walls(*pt) < 22.0 or G.strict_in_walls(*pt):
            path_fail.append(f'lower corridor x={x} d={G.dist_walls(*pt):.1f}')
    # passage x=1915 y 3005..3086: clear window (sampled at x=1915, y 3012..3080) at least 4 px from walls
    for y in range(3011, 3081, 5):
        d = G.dist_walls(1915.0, float(y))
        if d < 3.0 or G.strict_in_walls(1915.0, float(y)):
            path_fail.append(f'passage x=1915 y={y} d={d:.1f}')
    # 19.12: the old open strip x=3255 at y≈1642 is closed by wall_y1642; the arc corridor now flows through the
    # open gallery (former u57) to the hall I door (3680,1642). Check hall I, gallery and the new mouth.
    for pt in ((3235.0, 1700.0), (3255.0, 1600.0), (3255.0, 1500.0), (3255.0, 1400.0), (3255.0, 1320.0)):
        if G.strict_in_walls(*pt) or G.dist_walls(*pt) < 8.0:
            path_fail.append(f'mouth/hall {pt} d={G.dist_walls(*pt):.1f}')
    for yv in range(1300, 1621, 20):
        pt = (3255.0, float(yv))
        if G.strict_in_walls(*pt) or G.dist_walls(*pt) < 12.0:
            path_fail.append(f'tower left strip x=3255 y={yv} d={G.dist_walls(*pt):.1f}')
    for pt in ((3255.0, 1690.0), (3255.0, 1730.0), (3255.0, 1770.0), (3300.0, 1700.0),
               (3450.0, 1700.0), (3600.0, 1700.0), (3640.0, 1658.0)):
        if G.strict_in_walls(*pt) or G.dist_walls(*pt) < 5.0:
            path_fail.append(f'gallery path {pt} d={G.dist_walls(*pt):.1f}')
        if not any(point_in_poly(pt[0], pt[1], f['polygon']) for f in doc.get('free', []) if f.get('zone') == 'east'):
            path_fail.append(f'gallery path {pt} not in east free floor')
    for a_ in (72.0, 74.0, 75.5):
        pt = arc_pt(a_, 1011.0)
        if G.strict_in_walls(*pt) or G.dist_walls(*pt) < 30.0:
            path_fail.append(f'arc corridor near mouth a={a_} d={G.dist_walls(*pt):.1f}')
    # hall u59 interior point & arc rooms not blocking
    add('geometry.passages_clear', not path_fail, f'{path_fail[:5]}')

    # ---------------- T_COR=21 clear corridor widths (Astra: corridors 115-117 px = 2.85-2.90 m)
    tcor_fail = []
    for t in (900, 1100, 1200, 1500, 2000, 2300, 2600):
        d = G.dist_walls(*P(0.0, t))
        if not (56.0 <= d <= 59.2):
            tcor_fail.append(f'west corridor a=0 t={t} d={d:.2f}')
    for x in (850, 1000, 1150, 1300, 1500, 1750, 2000, 2150, 2200):
        d = G.dist_walls(float(x), 3041.0)
        if not (56.0 <= d <= 60.2):
            tcor_fail.append(f'lower corridor ({x},3041) d={d:.2f}')
    # wall thickness 21 (faces axis ±10.5): inside wall at ±9, outside wall at ±12
    for a_axis, t in ((-68, 2000), (68, 2000)):
        if not (G.strict_in_walls(*P(a_axis - 9.0, t)) and G.strict_in_walls(*P(a_axis + 9.0, t))):
            tcor_fail.append(f'west corridor wall a={a_axis} not 21 thick')
        if G.strict_in_walls(*P(a_axis - 12.0, t)) or G.strict_in_walls(*P(a_axis + 12.0, t)):
            tcor_fail.append(f'west corridor wall a={a_axis} thicker than 21')
    for y_axis, x in ((2972, 1500), (3110, 1500)):
        if not (G.strict_in_walls(x, y_axis - 9.0) and G.strict_in_walls(x, y_axis + 9.0)):
            tcor_fail.append(f'lower corridor wall y={y_axis} not 21 thick')
        if G.strict_in_walls(x, y_axis - 12.0) or G.strict_in_walls(x, y_axis + 12.0):
            tcor_fail.append(f'lower corridor wall y={y_axis} thicker than 21')
    add('geometry.corridor_T_COR_clear_width', not tcor_fail, f'{tcor_fail[:5]}')

    # ---------------- u13 outer / u14 corridor (Astra: u13.x < u14.x)
    u13 = next((r for r in node_rooms if r['nodeId'] == 'u:120:13'), None)
    u14 = next((r for r in node_rooms if r['nodeId'] == 'u:120:14'), None)
    if u13 and u14:
        a13, t13 = invP(*u13['center']); a14, t14 = invP(*u14['center'])
        ok1314 = (u13['center'][0] < u14['center'][0] and -316 <= a13 <= -170 and -170 <= a14 <= -68 and 2168 <= t13 <= 2360 and 2168 <= t14 <= 2360)
        add('tz.west.u13_outer_u14_corridor', ok1314, f"u13 center={u13['center']} a={a13:.1f}; u14 center={u14['center']} a={a14:.1f}")
    else:
        add('tz.west.u13_outer_u14_corridor', False, 'u13/u14 missing')

    # ---------------- EAST P0/P1: tower joint passage, pylons in walls, stair I2 direction, rounded pylons
    joint_fail = []
    for pt in ((3925.0, 1570.0), (3935.0, 1570.0), (3943.0, 1570.0), (3954.0, 1570.0), (3962.0, 1570.0)):
        if G.strict_in_walls(*pt) or G.dist_walls(*pt) < 10.0:
            joint_fail.append(('pt', pt, round(G.dist_walls(*pt), 1)))
    for xv in (3920.0, 3930.0, 3943.0, 3954.0, 3960.0):
        for yv in (1515.0, 1540.0, 1570.0, 1600.0, 1625.0):
            if G.strict_in_walls(xv, yv) or G.dist_walls(xv, yv) < 4.5:
                joint_fail.append(('grid', (xv, yv)))
    # no door/threshold segment inside the joint passage; wall must exist above/below it (y=1400, y=1700 on x=3954)
    for s in doors:
        c = seg_center(s)
        if 3935.0 <= c[0] <= 3975.0 and 1500.0 <= c[1] <= 1640.0:
            joint_fail.append(('door', c))
    if not (G.strict_in_walls(3954.0, 1400.0) and G.strict_in_walls(3954.0, 1700.0)):
        joint_fail.append(('wall segments', ''))
    if not (G.strict_in_walls(3954.0, 1480.0) and not G.strict_in_walls(3954.0, 1515.0)):
        joint_fail.append(('jamb 1510', ''))
    if not (G.strict_in_walls(3954.0, 1660.0) and not G.strict_in_walls(3954.0, 1625.0)):
        joint_fail.append(('jamb 1630', ''))
    # slab reaches the joint: every sampling point x 3945..3964 at y=1570 is inside some slab polygon
    for xv in (3945.0, 3954.0, 3963.0):
        if not G.in_slab(xv, 1570.0):
            joint_fail.append(('slab', xv))
    add('tz.east.joint_passage_open', not joint_fail, f'{joint_fail[:5]}')

    pyl_fail = []
    pyl_rects = [(3587.0, 1375.0), (3587.0, 1525.0)]
    for (px, py) in pyl_rects:
        for dx, dy in ((0, 0), (-12.5, 0), (12.5, 0), (0, -22.5), (0, 22.5), (-12.5, -22.5), (12.5, 22.5)):
            if not G.strict_in_walls(px + dx, py + dy):
                pyl_fail.append(('missing wall', (px + dx, py + dy)))
        for dx, dy in ((-15.0, 0), (15.0, 0), (0, -25.5), (0, 25.5)):
            if G.strict_in_walls(px + dx, py + dy):
                pyl_fail.append(('too wide', (px + dx, py + dy)))
        for r in rooms:
            if point_in_poly(px, py, r['polygon']):
                pyl_fail.append(('inside room', r.get('nodeId') or r.get('role')))
    add('tz.east.pylons_27x47_in_walls', not pyl_fail, f'{pyl_fail[:5]}')

    st_by = {st.get('name'): st for st in doc['stairs']}
    i_fail = []
    for nm, want_rev in (('I1', False), ('I2', True), ('I3', False)):
        st = st_by.get(nm)
        if not st or not st.get('flight'):
            i_fail.append(f'{nm} missing flight')
            continue
        x0, y0, x1, y1 = st['flight']
        if abs(y1 - y0) > 1e-6:
            i_fail.append(f'{nm} flight not horizontal')
        if want_rev and not (abs(x0 - 3470.0) < 0.01 and abs(x1 - 3290.0) < 0.01 and abs(y0 - 1459.0) < 0.01):
            i_fail.append(f'{nm} flight must be [3470,1459,3290,1459], got {st["flight"]}')
        if (not want_rev) and not (x1 > x0):
            i_fail.append(f'{nm} flight must point right (+x), got {st["flight"]}')
    if not near_door((3660.0, 1271.0), 2.0):
        i_fail.append('u59 portal x=3660 lost')
    add('tz.east.stair_I2_left_and_portal', not i_fail, f'{i_fail[:5]}')

    rp = (doc.get('details') or {}).get('rounded_pylons', []) or []
    rp_fail = []
    want_rp = [(3320.0, 38.0), (3320.0, 133.0), (3951.0, 38.0), (3951.0, 133.0),
               (3346.0, 467.0), (3346.0, 600.0), (3942.0, 467.0), (3942.0, 600.0)]
    got_rp = [(float(p['center'][0]), float(p['center'][1])) for p in rp if isinstance(p, dict) and p.get('center')]
    for wx, wy in want_rp:
        if not any(abs(gx - wx) <= 6.5 and abs(gy - wy) <= 2.5 for gx, gy in got_rp):
            rp_fail.append(f'missing ({wx},{wy})')
    for p in rp:
        if not (isinstance(p, dict) and p.get('center')):
            continue
        cx, cy = float(p['center'][0]), float(p['center'][1])
        rr = float(p.get('r', 20.0))
        if not (19.0 <= rr <= 23.0):
            rp_fail.append(f'r={rr}')
        if not (-0.01 <= cx - rr and cx + rr <= W + 0.01 and -0.01 <= cy - rr and cy + rr <= H + 0.01):
            rp_fail.append(f'out of sheet ({cx},{cy}) r={rr}')
        for ws in windows:
            dseg = dist_point_seg(cx, cy, ws[0], ws[1], ws[2], ws[3])
            if dseg <= rr + 2.0:
                rp_fail.append(f'pylon ({cx},{cy}) overlaps glass at {[round(v,1) for v in ws]} d={dseg:.1f}')
    add('tz.east.rounded_pylons_4_pairs_clear_of_glass', not rp_fail and len(got_rp) == 8, f'n={len(got_rp)} {rp_fail[:5]}')

    # rounded pylons must be REAL wall polygons (10-gon round bulges, flat chord on the wall outer face):
    # visible in atlas-api/render_south120/3D, apex +9 px outside the outer face -> Xmax=3971 (not 3965)
    want_pw = [(3320.0, 3309.0, 38.0), (3320.0, 3309.0, 133.0), (3951.0, 3962.0, 38.0), (3951.0, 3962.0, 133.0),
               (3346.0, 3335.0, 467.0), (3346.0, 3335.0, 600.0), (3942.0, 3953.0, 467.0), (3942.0, 3953.0, 600.0)]
    pw_fail = []
    matched_polys = []
    half_chord = 20.0 * math.sqrt(1.0 - (11.0 / 20.0) ** 2)
    for (axis_x, face_x, cy) in want_pw:
        sgn = 1.0 if face_x > axis_x else -1.0
        cands = []
        for wp in doc['walls']:
            if len(wp) != 10:
                continue
            bb = core.poly_bbox(wp)
            x_out = face_x + sgn * 9.0
            if abs((bb[2] if sgn > 0 else bb[0]) - x_out) <= 0.02 and abs((bb[0] if sgn > 0 else bb[2]) - face_x) <= 0.02 \
               and abs(bb[1] - (cy - half_chord)) <= 0.05 and abs(bb[3] - (cy + half_chord)) <= 0.05:
                cands.append(wp)
        if len(cands) != 1:
            pw_fail.append(f'pylon ({face_x},{cy}): {len(cands)} wall 10-gons')
            continue
        wp = cands[0]
        matched_polys.append(wp)
        on_face = [q for q in wp if abs(q[0] - face_x) <= 1e-6]
        if len(on_face) != 2:
            pw_fail.append(f'pylon ({face_x},{cy}): flat side not on outer face ({len(on_face)} verts)')
        if not (core.point_in_poly(face_x + sgn * 3.0, cy, wp) and not core.point_in_poly(face_x - sgn * 3.0, cy, wp)):
            pw_fail.append(f'pylon ({face_x},{cy}): bulge not outward')
        for ws in windows:
            for t in (0.0, 0.25, 0.5, 0.75, 1.0):
                p = (ws[0] + (ws[2] - ws[0]) * t, ws[1] + (ws[3] - ws[1]) * t)
                if core.point_in_poly(p[0], p[1], wp) or dist_to_poly_boundary(p[0], p[1], wp) < 0.3:
                    pw_fail.append(f'pylon ({face_x},{cy}) touches window glass')
                    break
    max_wall_x = max(q[0] for wp in doc['walls'] for q in wp)
    if abs(max_wall_x - 3971.0) > 0.011:
        pw_fail.append(f'Xmax walls={max_wall_x:.3f} != 3971.0')
    if len(matched_polys) != 8:
        pw_fail.append(f'matched {len(matched_polys)}/8')
    add('tz.east.rounded_pylons_in_walls_10gon', not pw_fail, f'Xmax_walls={max_wall_x:.3f}; {pw_fail[:5]}')
    stats['rounded_pylon_bbox'] = [round(min(q[0] for wp in matched_polys for q in wp), 2), round(min(q[1] for wp in matched_polys for q in wp), 2),
                                    round(max(q[0] for wp in matched_polys for q in wp), 2), round(max(q[1] for wp in matched_polys for q in wp), 2)] if matched_polys else None

    # ---------------- courtyard transparent (not in slab/walls/rooms/free)
    court_pts = [(1200.0, 1500.0), (1000.0, 2000.0), (2700.0, 2450.0), (2700.0, 2700.0), (2900.0, 2400.0), (1800.0, 1000.0)]
    bad_court = []
    for pt in court_pts:
        if G.in_slab(*pt) or G.covered_wall(*pt, tol=0.0):
            bad_court.append(pt)
        for r in rooms + doc.get('free', []):
            if point_in_poly(pt[0], pt[1], r['polygon']):
                bad_court.append(('cell', pt))
    add('geometry.courtyard_transparent', not bad_court, f'covered courtyard samples: {bad_court[:4]}')

    # ---------------- node centers inside slab & clear of walls
    bad_nodes = []
    for r in node_rooms:
        cx, cy = r['center']
        if not G.in_slab(cx, cy):
            bad_nodes.append((r['nodeId'], 'outside slab'))
        if G.covered_wall(cx, cy, tol=0.2):
            bad_nodes.append((r['nodeId'], 'in wall'))
    add('rooms.node_centers_inside_slab', not bad_nodes, f'{bad_nodes[:4]}')

    # ---------------- TZ-specific sanity: 4-bay checks, shaft etc.
    # u47 tambour is a numbered room & not in free
    u47 = next((r for r in node_rooms if r['nodeId'] == 'u:120:47'), None)
    add('tz.u47_tambour_room', u47 is not None and u47.get('role') == 'tambour' and 2228 <= u47['center'][0] <= 2378 and 2710 <= u47['center'][1] <= 2906,
        f'u47={u47["center"] if u47 else None}')
    u48 = next((r for r in node_rooms if r['nodeId'] == 'u:120:48'), None)
    u49 = next((r for r in node_rooms if r['nodeId'] == 'u:120:49'), None)
    if u48 and u49:
        R48 = math.hypot(u48['center'][0] - 3480, u48['center'][1] - 2710)
        R49 = math.hypot(u49['center'][0] - 3480, u49['center'][1] - 2710)
        add('tz.arc_u48_outside_u49_inside', R48 > R49, f'R48={R48:.1f} > R49={R49:.1f}')
    else:
        add('tz.arc_u48_outside_u49_inside', False, 'u48/u49 missing')

    # ---------------- existing project validator
    try:
        sys.path.insert(0, os.path.join(PROJECT, 'tools', 'interiors'))
        import validate_interiors as V
        verr, vstats = [], {}
        V.validate_level(120, verr, vstats)
        add('project.validate_interiors', not verr, f'{len(verr)} errors: {verr[:3]}')
        stats['project_stats'] = vstats.get(120) or vstats
    except ImportError as ex:  # plain python3 without numpy/opencv
        add('project.validate_interiors', True, f'SKIPPED: {ex} (needs numpy/opencv)')
    except Exception as ex:  # pragma: no cover
        add('project.validate_interiors', False, f'exception {ex}')

    # ---------------- summary stats
    stats.update({
        'counts': doc.get('meta', {}).get('counts', {}),
        'rooms_node': len(node_rooms), 'rooms_aux': len(aux_rooms), 'rooms_total': len(rooms),
        'doors': len(doors), 'windows': len(windows), 'walls': len(doc['walls']), 'slabs': len(doc['slabs']),
        'stairs': len(doc['stairs']), 'free': len(doc.get('free', [])),
        'slab_area_px2': round(sum(poly_area(s) for s in doc['slabs']), 1),
        'unit': doc.get('unit'),
    })
    ok = len(errors) == 0
    report = {'ok': ok, 'errors': errors, 'n_checks': len(checks), 'n_failed': len(errors),
              'stats': stats, 'checks': checks,
              'node_centers_56': node_center_report,
              'named_rooms_43': {k: v for k, v in ROOM_NAMES.items()},
              'arc_windows_outer': outer_meas, 'arc_windows_inner': inner_meas,
              'expected_outer': OUTER_ARC_WIN, 'expected_inner': INNER_ARC_WIN}
    if verbose:
        print(f'verify 120: ok={ok} checks={len(checks)} failed={len(errors)}')
        for c in checks:
            if not c['ok']:
                print('  FAIL', c['id'], '-', c['detail'])
        print('  stats:', {k: v for k, v in stats.items() if k != 'project_stats'})
    return errors, checks, report


def main():
    doc, atlas, index = load()
    errors, checks, report = run_checks(doc, atlas, index, verbose=True)
    if '--write-report' in sys.argv:      # QA evidence (optional, not needed for a plain clone)
        argv = sys.argv[1:]
        i = argv.index('--write-report')
        qa_dir = os.path.abspath(argv[i + 1]) if i + 1 < len(argv) and not argv[i + 1].startswith('--') else QA_DIR
        os.makedirs(qa_dir, exist_ok=True)
        with open(os.path.join(qa_dir, 'report.json'), 'w', encoding='utf-8') as f:
            json.dump(report, f, ensure_ascii=False, indent=1)
        print('report ->', os.path.join(qa_dir, 'report.json'))
    sys.exit(0 if not errors else 1)


if __name__ == '__main__':
    main()
