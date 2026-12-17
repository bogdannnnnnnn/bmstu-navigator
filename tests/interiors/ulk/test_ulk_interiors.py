#!/usr/bin/env python3
"""Tests for ULK interior sheets 97 (8 этаж) and 99 (10 этаж).

Checks the public contract, geometry sanity, real door/window gaps (thresholds are
cut out of walls, not drawn over them), second-light voids excluded from slabs,
axis lines / labels not turned into walls, and routing anchors for auditoriums
822 (97) and 1015 (99) plus stair access from the corridors.

Run: python3 -m unittest discover -s navigator/tests/interiors/ulk -p 'test_*.py'
(also works with the project venv: .studio/atlas/venv/bin/python)
"""
import json
import math
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
ATLAS = ROOT / 'navigator' / 'public' / 'atlas'
INT = ROOT / 'navigator' / 'public' / 'interiors'

REQUIRED = {'id', 'w', 'h', 'slabs', 'walls', 'rooms', 'doors', 'windows', 'stairs', 'unit'}

# 2-й свет voids (native webp px): must be outside slabs and rooms
VOIDS = {
    97: [(570, 373, 786, 629.5), (3262, 382, 3620, 628)],
    99: [(584.5, 376, 799.5, 628.5), (3265, 380, 3616.5, 630.5)],
}

# axis / spine lines that must stay free of walls (native webp px)
AXIS_CLEAR = {
    97: [
        (1210, 539, 2860, 539, 'main corridor spine'),
        (1876, 380, 1876, 490, 'vertical axis x=1876 inside room 824'),
        (1876, 590, 1876, 700, 'vertical axis x=1876 inside room 823'),
        (2213, 380, 2213, 490, 'vertical axis x=2213 inside room 830'),
        (2213, 590, 2213, 700, 'vertical axis x=2213 inside room 829'),
        (3904, 380, 3904, 490, 'vertical axis x=3904 inside room 848'),
        (861.5, 470, 861.5, 700, 'vertical axis x=861.5 inside hall 61'),
        (3350, 677, 3600, 677, 'bypass corridor under 2nd light'),
        (591, 400, 591, 600, 'axis inside 2nd light (708)'),
        (380, 568, 420, 568, 'corridor 55 branch mouth at 807 corner stays open'),
        (3566, 400, 3566, 600, 'axis inside 2nd light 744(844)'),
    ],
    99: [
        (1230, 540, 2840, 540, 'main corridor spine'),
        (1213, 590, 1213, 700, 'vertical axis x=1213 inside room 1013'),
        (1550, 590, 1550, 700, 'vertical axis x=1550 inside room 1019'),
        (1887, 380, 1887, 490, 'vertical axis x=1887 inside room 1024'),
        (1887, 590, 1887, 700, 'vertical axis x=1887 inside room 1023'),
        (2223, 380, 2223, 490, 'vertical axis x=2223 inside room 1030'),
        (2223, 590, 2223, 700, 'vertical axis x=2223 inside room 1029'),
        (2560, 590, 2560, 700, 'vertical axis x=2560 inside room 1035'),
        (3905, 380, 3905, 490, 'vertical axis x=3905 inside room 1048'),
        (3350, 677, 3600, 677, 'bypass corridor under 2nd light'),
        (605, 400, 605, 600, 'inside 2nd light (908)'),
        (3570, 400, 3570, 600, 'axis inside 2nd light 944(1044)'),
    ],
}

# anchor doors from .studio/nav-ref/rooms.md: room name -> (x, y, tolerance)
ANCHOR_DOORS = {
    97: {
        '818': (1482, 508.5), '820': (1612, 508.5), '822': (1746, 508.5), '824': (1884, 508.5),
        '830': (2280, 508.5), '832': (2417, 508.5), '834': (2548, 508.5), '836': (2681, 508.5),
        '811': (1086, 569.5), '813': (1122, 569.5), '815': (1353, 569.5), '817': (1396, 569.5),
        '819': (1522, 569.5), '821': (1745, 569.5), '823': (1799, 569.5), '825': (1929, 569.5),
        '827': (2141, 569.5), '829': (2195, 569.5), '831': (2328, 569.5), '833': (2468, 569.5),
    },
    99: {
        '1018': (1493, 510), '1020': (1623, 510), '1022': (1759, 510), '1024': (1892, 510),
        '1030': (2287, 510), '1032': (2423, 510), '1034': (2556, 510), '1036': (2689, 510),
        '1011': (1099, 571), '1013': (1231, 571), '1015': (1365, 571), '1019': (1536, 571),
        '1021': (1756, 571), '1023': (1809, 571), '1025': (1939, 571), '1027': (2156, 571),
        '1029': (2206, 571), '1031': (2335, 571), '1035': (2598, 571),
    },
}
# rooms that MUST exist on each floor (numbered rooms of the plan)
MUST_ROOMS = {
    97: ['802', '804', '801', '803', '806', '810', '810а', '807', '811', '813', '815', '817', '819', '821',
         '823', '825', '827', '829', '831', '833', '835', '837', '839', '818', '820', '822', '824',
         '830', '832', '834', '836', '846', '848', '850', '847', '849', '44', '55', '61', '22', '12'],
    99: ['1002', '1004', '1001', '1003', '1007', '1006', '1010', '1010а', '1011', '1013', '1015', '1017',
         '1019', '1021', '1023', '1025', '1027.1', '1027', '1029', '1031', '1035', '1037.3', '1037.2',
         '1037.1', '1039', '1039а', '1018', '1020', '1022', '1024', '1030', '1032', '1034', '1036.1',
         '1036', '1046', '1048', '1050', '1047', '1049', '52', '58', '41', '22', '12'],
}


def poly_area(p):
    s = 0.0
    for i in range(len(p)):
        x1, y1 = p[i]; x2, y2 = p[(i + 1) % len(p)]
        s += x1 * y2 - x2 * y1
    return 0.5 * s


def seg_int(a, b, c, d, eps=1e-9):
    def o(p, q, r):
        return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])

    def on(p, q, r):
        return min(p[0], q[0]) - eps <= r[0] <= max(p[0], q[0]) + eps and min(p[1], q[1]) - eps <= r[1] <= max(p[1], q[1]) + eps
    o1, o2, o3, o4 = o(a, b, c), o(a, b, d), o(c, d, a), o(c, d, b)
    if ((o1 > eps and o2 < -eps) or (o1 < -eps and o2 > eps)) and ((o3 > eps and o4 < -eps) or (o3 < -eps and o4 > eps)):
        return True
    if abs(o1) <= eps and on(a, b, c): return True
    if abs(o2) <= eps and on(a, b, d): return True
    if abs(o3) <= eps and on(c, d, a): return True
    if abs(o4) <= eps and on(c, d, b): return True
    return False


def is_simple(poly):
    n = len(poly)
    if n < 3 or abs(poly_area(poly)) < 1e-6:
        return False
    for i in range(n):
        if tuple(poly[i]) == tuple(poly[(i + 1) % n]):
            return False
    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        for j in range(i + 1, n):
            if j == i or (j + 1) % n == i or (i + 1) % n == j:
                continue
            if seg_int(a, b, poly[j], poly[(j + 1) % n]):
                return False
    return True


def point_in_poly(x, y, poly):
    inside = False
    n = len(poly)
    j = n - 1
    for i in range(n):
        xi, yi = poly[i]; xj, yj = poly[j]
        if ((yi > y) != (yj > y)) and (x < (xj - xi) * (y - yi) / (yj - yi + 1e-30) + xi):
            inside = not inside
        j = i
    return inside


def dist_seg(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    L2 = dx * dx + dy * dy
    if L2 < 1e-12:
        return math.hypot(px - ax, py - ay)
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / L2))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def dist_wall(doc, px, py):
    best = 1e9
    for wl in doc['walls']:
        n = len(wl)
        for k in range(n):
            a = wl[k]; b = wl[(k + 1) % n]
            d = dist_seg(px, py, a[0], a[1], b[0], b[1])
            if d < best:
                best = d
    return best


def raster(poly, w, h, ss=1):
    """Return set-like bytearray mask of polygon at ss x resolution (pure numpy-free fill)."""
    from PIL import Image, ImageDraw
    m = Image.new('L', (w * ss, h * ss), 0)
    d = ImageDraw.Draw(m)
    d.polygon([(p[0] * ss, p[1] * ss) for p in poly], fill=255)
    return m


def load(lid):
    return json.loads((INT / f'{lid}.json').read_text(encoding='utf-8')), \
           json.loads((ATLAS / f'{lid}.json').read_text(encoding='utf-8'))


class UlkInteriorTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.docs = {}
        cls.atlases = {}
        from PIL import Image, ImageDraw
        cls._Image = Image
        cls._ImageDraw = ImageDraw
        for lid in (97, 99):
            doc, atlas = load(lid)
            cls.docs[lid] = doc
            cls.atlases[lid] = atlas
        cls.masks = {}
        for lid, doc in cls.docs.items():
            w, h = doc['w'], doc['h']
            wall = Image.new('L', (w, h), 0)
            dw = ImageDraw.Draw(wall)
            for wl in doc['walls']:
                dw.polygon([tuple(p) for p in wl], fill=255)
            slab = Image.new('L', (w, h), 0)
            ds = ImageDraw.Draw(slab)
            for sl in doc['slabs']:
                ds.polygon([tuple(p) for p in sl], fill=255)
            cls.masks[lid] = (wall.load(), slab.load())

    def wall_at(self, lid, x, y):
        wm, _ = self.masks[lid]
        w, h = self.docs[lid]['w'], self.docs[lid]['h']
        ix = min(w - 1, max(0, int(round(x)))); iy = min(h - 1, max(0, int(round(y))))
        return wm[ix, iy] > 0

    def slab_at(self, lid, x, y):
        _, sm = self.masks[lid]
        w, h = self.docs[lid]['w'], self.docs[lid]['h']
        ix = min(w - 1, max(0, int(round(x)))); iy = min(h - 1, max(0, int(round(y))))
        return sm[ix, iy] > 0

    # ---------------------------------------------------------------- contract
    def test_contract_keys_and_sizes(self):
        for lid, doc in self.docs.items():
            atlas = self.atlases[lid]
            self.assertTrue(REQUIRED <= set(doc.keys()), f'{lid}: missing keys')
            self.assertEqual(doc['id'], lid)
            self.assertEqual((doc['w'], doc['h']), (atlas['w'], atlas['h']))
            self.assertTrue(20 <= doc['unit'] <= 120)
            self.assertAlmostEqual(doc['unit'], 20.8, delta=1.0)
            for key in ('slabs', 'walls'):
                self.assertTrue(doc[key], f'{lid}: {key} empty')
                for i, p in enumerate(doc[key]):
                    self.assertTrue(is_simple(p), f'{lid}: {key}[{i}] not simple')
                    self.assertLessEqual(len(p), 900, f'{lid}: {key}[{i}] too many vertices')
                    for q in p:
                        self.assertTrue(-0.5 <= q[0] <= doc['w'] + 0.5 and -0.5 <= q[1] <= doc['h'] + 0.5)

    # ---------------------------------------------------------------- slabs / second light
    def test_slabs_exclude_second_light_voids(self):
        for lid, doc in self.docs.items():
            self.assertEqual(len(doc['slabs']), 2, f'{lid}: expected pair of slab polygons')
            for (x0, y0, x1, y1) in VOIDS[lid]:
                for fx in (0.1, 0.5, 0.9):
                    for fy in (0.1, 0.5, 0.9):
                        x, y = x0 + (x1 - x0) * fx, y0 + (y1 - y0) * fy
                        self.assertFalse(self.slab_at(lid, x, y), f'{lid}: slab covers 2nd light at ({x:.0f},{y:.0f})')
                        self.assertFalse(self.wall_at(lid, x, y), f'{lid}: wall inside 2nd light at ({x:.0f},{y:.0f})')
                # no room may claim the void or be named as 2nd light
                for r in doc['rooms']:
                    self.assertNotIn('свет', r['name'].lower())
                    self.assertNotIn('2-й', r['name'])
                    cx, cy = r['center']
                    self.assertFalse(x0 < cx < x1 and y0 < cy < y1, f'{lid}: room {r["name"]!r} center in 2nd light')
            # slab area: both pieces must be substantial, total close to outer building footprint minus voids
            areas = [abs(poly_area(s)) for s in doc['slabs']]
            self.assertGreater(min(areas), 50000)
            outer = abs(poly_area(self.atlases[lid]['slabs'][0]))
            void_area = sum((x1 - x0) * (y1 - y0) for x0, y0, x1, y1 in VOIDS[lid])
            self.assertAlmostEqual(sum(areas) / (outer - void_area), 1.0, delta=0.02)

    # ---------------------------------------------------------------- rooms
    def test_rooms_required_and_named(self):
        for lid, doc in self.docs.items():
            names = [r['name'] for r in doc['rooms'] if r['name']]
            self.assertEqual(len(names), len(set(names)), f'{lid}: duplicate room names')
            for nm in MUST_ROOMS[lid]:
                self.assertIn(nm, names, f'{lid}: missing room {nm}')
            for nm in names:
                self.assertFalse(nm.endswith('л'), f'{lid}: unexpected "л" suffix in {nm}')
            # key rooms singled out by the owner
            if lid == 97:
                self.assertIn('822', names)
                self.assertNotIn('822л', names)
            else:
                self.assertIn('1015', names)
                self.assertNotIn('1015л', names)
            # 97 has combined 839(839a) while 99 has separate 1039 and 1039a
            if lid == 97:
                self.assertIn('839', names)
                self.assertNotIn('839а', names)
            else:
                self.assertIn('1039', names)
                self.assertIn('1039а', names)
                self.assertNotIn('1039(1039а)', names)

    def test_rooms_geometry(self):
        for lid, doc in self.docs.items():
            self.assertGreaterEqual(len(doc['rooms']), 60)
            for r in doc['rooms']:
                poly = r['polygon']
                self.assertTrue(is_simple(poly), f'{lid}: room {r["name"]!r} polygon not simple')
                cx, cy = r['center']
                self.assertTrue(point_in_poly(cx, cy, poly), f'{lid}: room {r["name"]!r} center outside polygon')
                self.assertTrue(self.slab_at(lid, cx, cy), f'{lid}: room {r["name"]!r} center outside slab')
                for (x0, y0, x1, y1) in VOIDS[lid]:
                    self.assertFalse(x0 < cx < x1 and y0 < cy < y1)
            # pairwise overlap of named rooms is minimal (wall faces should touch, not overlap)
            for i in range(len(doc['rooms'])):
                a = doc['rooms'][i]
                if not a['name']:
                    continue
                ma = raster(a['polygon'], 512, 100, 1)
                for j in range(i + 1, len(doc['rooms'])):
                    b = doc['rooms'][j]
                    if not b['name']:
                        continue
                    x0 = max(min(p[0] for p in a['polygon']), min(p[0] for p in b['polygon']))
                    x1 = min(max(p[0] for p in a['polygon']), max(p[0] for p in b['polygon']))
                    y0 = max(min(p[1] for p in a['polygon']), min(p[1] for p in b['polygon']))
                    y1 = min(max(p[1] for p in a['polygon']), max(p[1] for p in b['polygon']))
                    if x1 - x0 < 2 or y1 - y0 < 2:
                        continue
                    # sample overlap on a coarse grid of the bbox
                    hits = tot = 0
                    for kx in range(1, 6):
                        for ky in range(1, 6):
                            px = x0 + (x1 - x0) * kx / 6.0
                            py = y0 + (y1 - y0) * ky / 6.0
                            if point_in_poly(px, py, a['polygon']) and point_in_poly(px, py, b['polygon']):
                                hits += 1
                            tot += 1
                    self.assertLessEqual(hits, 2, f'{lid}: rooms {a["name"]!r} and {b["name"]!r} overlap')

    # ---------------------------------------------------------------- doors & windows
    def test_doors_and_windows_are_real_gaps(self):
        for lid, doc in self.docs.items():
            unit = doc['unit']
            for kind, segs, max_m in (('door', doc['doors'], 3.0), ('window', doc['windows'], 6.5)):
                self.assertTrue(segs, f'{lid}: no {kind}s')
                for i, seg in enumerate(segs):
                    self.assertEqual(len(seg), 4)
                    x1, y1, x2, y2 = seg
                    L = math.hypot(x2 - x1, y2 - y1)
                    self.assertTrue(0.45 * unit <= L <= max_m * unit, f'{lid}: {kind}[{i}] length {L/unit:.2f} m')
                    # the whole segment must lie in the carved gap: no sample point may hit a wall
                    ns = max(4, int(L / 1.5))
                    for k in range(ns + 1):
                        t = k / ns
                        mx, my = x1 + (x2 - x1) * t, y1 + (y2 - y1) * t
                        self.assertFalse(self.wall_at(lid, mx, my),
                                         f'{lid}: {kind}[{i}] segment intersects wall at ({mx:.0f},{my:.0f})')
                    tol = max(6.0, 0.30 * unit)
                    for (jx, jy), (ox, oy) in (((x1, y1), (x2, y2)), ((x2, y2), (x1, y1))):
                        best = dist_wall(doc, jx, jy)
                        if best > tol:
                            # open-end exception (corner doorway into a corridor turn): the outer
                            # side beyond the jamb must be free floor with no wall for 6 px
                            L = math.hypot(ox - jx, oy - jy)
                            ux, uy = (ox - jx) / L, (oy - jy) / L
                            open_ok = all(not self.wall_at(lid, jx - ux * (1 + q), jy - uy * (1 + q)) for q in range(0, 6))
                            self.assertTrue(open_ok, f'{lid}: {kind}[{i}] jamb ({jx:.0f},{jy:.0f}) not at wall ({best:.1f}px)')

    def test_anchor_doors(self):
        for lid, anchors in ANCHOR_DOORS.items():
            doc = self.docs[lid]
            for room, (ax, ay) in anchors.items():
                best = None
                for seg in doc['doors']:
                    mx, my = (seg[0] + seg[2]) / 2.0, (seg[1] + seg[3]) / 2.0
                    d = math.hypot(mx - ax, my - ay)
                    if best is None or d < best[0]:
                        best = (d, mx, my)
                self.assertIsNotNone(best)
                self.assertLessEqual(best[0], 9.0, f'{lid}: room {room} has no door near anchor ({ax},{ay}); nearest ({best[1]:.0f},{best[2]:.0f})')
            # desk-check 822 and 1015 specifically: door not centred in the room, at the right end
            for room, ax, ay in ((('822', 1746, 508.5),) if lid == 97 else (('1015', 1365, 571),)):
                r = next(r for r in doc['rooms'] if r['name'] == room)
                xs = [p[0] for p in r['polygon']]
                self.assertGreaterEqual(ax, min(xs)); self.assertLessEqual(ax, max(xs))
                mid = (min(xs) + max(xs)) / 2.0
                self.assertGreater(abs(ax - mid), 25.0, f'{lid}: door of {room} must not be in the middle of the room')

    def test_network_door_sync(self):
        """Reviewed rooms: 3D thresholds sit on the network ulk.json .point ticks; 846/1046 doors exist
        at the wall niche (y~607/606), old fake doors removed, corridor entrances not closed."""
        net = json.loads((ROOT / 'navigator' / 'public' / 'network' / 'ulk.json').read_text(encoding='utf-8'))
        pts = {}
        for n in net['nodes']:
            if n.get('kind') == 'room' and n.get('access') == 'door':
                pts[(n.get('sheet'), str(n.get('label')))] = n['point']
        expect = {
            (97, '803л'): (283.0, 568.0, 2.5),
            (97, '847л'): (3823.0, 568.0, 2.5),
            (97, '846л'): (3677.0, 607.0, 2.5),
            (99, '1004л'): (295.0, 506.0, 2.5),
            (99, '1003л'): (299.0, 568.0, 2.5),
            (99, '1047л'): (3823.0, 568.0, 2.5),
            (99, '1046л'): (3677.0, 606.0, 2.5),
        }
        for (lid, label), (px, py, tol) in expect.items():
            self.assertIn((lid, label), pts, f'network point for {lid}:{label} missing')
            nx, ny = pts[(lid, label)]
            doc = self.docs[lid]
            vertical = label in ('846л', '1046л')
            best = None
            for seg in doc['doors']:
                mx, my = (seg[0] + seg[2]) / 2.0, (seg[1] + seg[3]) / 2.0
                is_v = abs(seg[0] - seg[2]) < 0.5
                if is_v != vertical:
                    continue
                if vertical:
                    # wall-normal coordinate x must be near the tick, along coordinate y centred on it
                    if not (min(seg[1], seg[3]) - 1.0 <= ny <= max(seg[1], seg[3]) + 1.0):
                        continue
                    d = abs(my - ny) + max(0.0, abs(mx - nx) - 4.0)
                    key = (d, mx, my)
                else:
                    if not (min(seg[0], seg[2]) - 1.0 <= nx <= max(seg[0], seg[2]) + 1.0):
                        continue
                    d = abs(mx - nx)
                    key = (d, mx, my)
                if best is None or key[0] < best[0]:
                    best = key
            self.assertIsNotNone(best, f'{lid}: no {vertical and "vertical" or "horizontal"} door at network tick for {label} ({nx},{ny})')
            self.assertLessEqual(best[0], tol, f'{lid}: {label} door midpoint ({best[1]:.1f},{best[2]:.1f}) != network tick ({nx},{ny})')
        # 846 (97) and 1046 (99): vertical openings in the wall x~3673..3678, 16 px tall
        for lid, cy in ((97, 607.0), (99, 606.0)):
            found = [s for s in self.docs[lid]['doors'] if abs(s[0] - s[2]) < 0.5 and abs((s[1] + s[3]) / 2.0 - cy) <= 1.5
                     and 3668 <= (s[0] + s[2]) / 2.0 <= 3682 and abs(s[3] - s[1] - 16) <= 1.5]
            self.assertEqual(len(found), 1, f'{lid}: expected one 16px vertical door at 846/1046 niche y~{cy}, got {found}')
            # the old fake side-door at y~440.5 must be gone
            old = [s for s in self.docs[lid]['doors'] if abs(s[0] - s[2]) < 0.5 and 3660 <= s[0] <= 3690 and 430 <= (s[1] + s[3]) / 2.0 <= 450]
            self.assertEqual(old, [], f'{lid}: old fake 846/1046 door still present {old}')
        # old misplaced doors removed (no second door on the niche site)
        for lid, (ox, oy, what) in ((97, (333, 568, '807 old')),
                                    (97, (250, 567.75, '803 old')),
                                    (97, (3770, 572, '847 old')),
                                    (99, (262, 508.5, '1004 old')),
                                    (99, (250, 571.5, '1003 old')),
                                    (99, (3770, 570.5, '1047 old'))):
            bad = [s for s in self.docs[lid]['doors'] if math.hypot((s[0] + s[2]) / 2.0 - ox, (s[1] + s[3]) / 2.0 - oy) < 6.0]
            self.assertEqual(bad, [], f'{lid}: misplaced door still present ({what}) {bad}')
        # 807 (97) and 1007 (99): real ticks are on the east vertical walls BELOW the axis line:
        # 97 x~367 y=673, 99 x~383 y=676; the corner niche (y~568) and the 1007 top-band door are closed
        for lid, wx, wy, oldx, oldy in ((97, 367.25, 673.0, 367.25, 568.0), (99, 382.25, 676.0, 350.0, 571.5)):
            found = [s for s in self.docs[lid]['doors']
                     if abs(s[0] - s[2]) < 0.5 and abs((s[0] + s[2]) / 2.0 - wx) <= 1.5
                     and abs((s[1] + s[3]) / 2.0 - wy) <= 1.5 and abs(s[3] - s[1] - 16) <= 1.5]
            self.assertEqual(len(found), 1, f'{lid}: expected one 16px vertical door on east wall x~{wx} at y~{wy}, got {found}')
            old = [s for s in self.docs[lid]['doors'] if math.hypot((s[0] + s[2]) / 2.0 - oldx, (s[1] + s[3]) / 2.0 - oldy) < 10.0]
            self.assertEqual(old, [], f'{lid}: old 807/1007 opening still present {old}')
            # old opening is bricked back: wall covers the former niche site
            self.assertTrue(self.wall_at(lid, oldx, oldy), f'{lid}: former niche at ({oldx},{oldy}) is not walled up')
        # centre coordinates untouched: 822 (97) and 1015 (99) remain at expected points inside rooms
        r822 = next(r for r in self.docs[97]['rooms'] if r['name'] == '822')
        r1015 = next(r for r in self.docs[99]['rooms'] if r['name'] == '1015')
        self.assertEqual(r822['center'], [1716.5, 431.5])
        self.assertEqual(r1015['center'], [1321.5, 646.5])

    def test_no_fake_walls_on_axes_and_corridor(self):
        for lid, lines in AXIS_CLEAR.items():
            for (x1, y1, x2, y2, desc) in lines:
                n = max(2, int(math.hypot(x2 - x1, y2 - y1) / 3))
                blocked = 0
                for k in range(n + 1):
                    t = k / n
                    X, Y = x1 + (x2 - x1) * t, y1 + (y2 - y1) * t
                    if self.wall_at(lid, X, Y):
                        blocked += 1
                frac = blocked / (n + 1)
                self.assertLessEqual(frac, 0.03, f'{lid}: axis test failed ({desc}): {frac*100:.1f}% covered by walls')

    def test_corridor_continuous_throughout_main_strip(self):
        """Main corridor spine y=539 (97) / 540 (99) is free from hall 61/58 to hall 22."""
        for lid, (x0, x1, y) in ((97, (1230, 2860, 539)), (99, (1240, 2840, 540))):
            n = int(x1 - x0)
            blocked = sum(1 for k in range(n + 1) if self.wall_at(lid, x0 + k, y))
            self.assertEqual(blocked, 0, f'{lid}: main corridor spine blocked at {blocked} px')

    # ---------------------------------------------------------------- stairs
    def test_stairs_sane(self):
        for lid, doc in self.docs.items():
            self.assertGreaterEqual(len(doc['stairs']), 12)
            for i, st in enumerate(doc['stairs']):
                poly = st['polygon']
                self.assertEqual(len(poly), 4, f'{lid}: stair[{i}] must be a quad')
                self.assertTrue(is_simple(poly), f'{lid}: stair[{i}] not simple')
                area_m2 = abs(poly_area(poly)) / (doc['unit'] ** 2)
                self.assertGreater(area_m2, 1.0, f'{lid}: stair[{i}] too small {area_m2:.2f} m2')
                self.assertTrue(3 <= st['steps'] <= 80)
                cx = sum(p[0] for p in poly) / 4.0; cy = sum(p[1] for p in poly) / 4.0
                self.assertTrue(self.slab_at(lid, cx, cy), f'{lid}: stair[{i}] outside slab')
                self.assertFalse(self.wall_at(lid, cx, cy), f'{lid}: stair[{i}] center covered by wall')


if __name__ == '__main__':
    unittest.main()
