#!/usr/bin/env python3
"""Contract + geometry tests for navigator/public/interiors (hand-authored GUK sheets).

Run: .studio/atlas/venv/bin/python -m unittest discover -s navigator/tests/interiors -v
"""
import json
import math
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
INT = os.path.join(ROOT, 'navigator', 'public', 'interiors')
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas')
TOOLS = os.path.join(ROOT, 'navigator', 'tools', 'interiors')
sys.path.insert(0, TOOLS)
import validate_interiors as V  # noqa: E402

KEY = [78, 103, 121]

# owner anchor points (1220-frame) that must be threshold centres of a door on the sheet
ANCHOR_DOORS = {
    78: [(262, 238), (387, 238), (837, 238), (971, 238), (1094, 238),
         (127, 349), (272, 349), (430, 349), (729, 349), (784, 349), (1100, 349)],
    103: [(299, 475), (345, 502), (384, 535), (416, 579), (443, 634), (461, 692), (467, 749),
          (500, 872), (633, 872), (723, 872), (768, 872), (858, 872), (947, 872), (990, 872),
          (547, 839), (633, 839), (679, 839), (729, 839), (768, 839), (808, 839)],
    121: [(950, 402), (898, 424), (854, 459), (819, 491), (789, 531), (762, 577), (700, 689), (717, 674),
          (169, 833), (235, 833), (348, 833), (437, 833), (531, 833), (671, 833),
          (402, 795), (485, 795), (573, 795)],
}


def load_index():
    return json.load(open(os.path.join(INT, 'index.json'), encoding='utf-8'))


def load_level(lid):
    return json.load(open(os.path.join(INT, f'{lid}.json'), encoding='utf-8'))


class InteriorsContractTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.index = load_index()
        cls.ids = cls.index.get('levels', [])
        cls.docs = {lid: load_level(lid) for lid in cls.ids}

    def test_index_matches_valid_sheets(self):
        files = sorted(int(f[:-5]) for f in os.listdir(INT) if f.endswith('.json') and f != 'index.json')
        for lid in self.ids:
            self.assertIsInstance(lid, int)
            self.assertIn(lid, files, f'level {lid} is listed in index.json but its file is missing')
        self.assertEqual(self.ids, sorted(self.ids), 'index levels must be sorted')
        self.assertTrue(set(os.listdir(INT)) <= ({'index.json'} | {f'{i}.json' for i in files}))
        # neighbour sheets (e.g. ULK 97/99 from another branch) may exist before being added to the public index
        for lid in KEY:
            self.assertIn(lid, self.ids)

    def test_key_sheets_present(self):
        for lid in KEY:
            self.assertIn(lid, self.ids, f'key sheet {lid} missing')
        self.assertEqual(self.docs[78]['w'], 3281)
        self.assertEqual(self.docs[78]['h'], 1626)
        self.assertEqual(self.docs[103]['w'], 4096)
        self.assertEqual(self.docs[121]['w'], 4096)

    def test_contract_schema_and_validator(self):
        errors, stats = [], {}
        for lid in self.ids:
            V.validate_level(lid, errors, stats)
        self.assertEqual(errors, [], 'validator errors: ' + '; '.join(errors[:8]))
        for lid in KEY:
            d = self.docs[lid]
            self.assertGreaterEqual(len(d['rooms']), V.KEY_MIN_ROOMS[lid])
            self.assertGreaterEqual(len(d['named_rooms']) if False else sum(1 for r in d['rooms'] if r['name']), 20)
            self.assertGreaterEqual(len(d['doors']), 15)
            self.assertGreaterEqual(len(d['windows']), 12)
            self.assertGreaterEqual(len(d['stairs']), 3)
            self.assertGreaterEqual(len(d['walls']), 10)

    def test_unit_ranges(self):
        self.assertTrue(70 <= self.docs[78]['unit'] <= 82, self.docs[78]['unit'])
        self.assertTrue(38 <= self.docs[103]['unit'] <= 50, self.docs[103]['unit'])
        self.assertTrue(38 <= self.docs[121]['unit'] <= 50, self.docs[121]['unit'])

    def test_room_polygons_have_names_and_centers(self):
        for lid in KEY:
            d = self.docs[lid]
            names = [r['name'] for r in d['rooms'] if r['name']]
            self.assertEqual(len(names), len(set(names)), f'level {lid}: duplicate room names')
            for r in d['rooms']:
                cx, cy = r['center']
                self.assertTrue(0 <= cx <= d['w'] and 0 <= cy <= d['h'])
                self.assertTrue(V.point_in_poly(cx, cy, r['polygon']), f'level {lid} room {r["name"]}: center outside')

    def test_known_room_names_78(self):
        names = {r['name'] for r in self.docs[78]['rooms']}
        for nm in ('440.1', '440', '440.2', '440.3', '438.1', '436.1', '434', '435а', '435', '435.1', '435.2',
                   '435.3', '435.4', '433', '433а', '431.2', '431', '431.1'):
            self.assertIn(nm, names, f'78 missing room {nm}')

    def test_owner_door_anchors(self):
        """Owner calibrated threshold centres (rooms.md) must be covered by a door segment."""
        for lid, anchors in ANCHOR_DOORS.items():
            if lid not in self.docs:
                continue
            s = self.docs[lid]['w'] / 1220.0
            for (ax, ay) in anchors:
                px, py = ax * s, ay * s
                best = 1e9
                for seg in self.docs[lid]['doors']:
                    # distance from anchor to door segment (line)
                    dx, dy = seg[2] - seg[0], seg[3] - seg[1]
                    L2 = dx * dx + dy * dy
                    t = max(0.0, min(1.0, ((px - seg[0]) * dx + (py - seg[1]) * dy) / L2)) if L2 > 0 else 0
                    best = min(best, math.hypot(px - (seg[0] + t * dx), py - (seg[1] + t * dy)))
                tol = 6.5 * s
                ok = best < tol
                if not ok:
                    # owner row lists use an approximate wall-line y ("y≈872"/"y≈839"/"y≈833"/"y≈795")
                    # while the along-wall x is exact: accept a door on that wall line whose along-wall
                    # centre matches the anchor within 5 units and wall line is within 16 units.
                    for seg in self.docs[lid]['doors']:
                        mx, my = (seg[0] + seg[2]) / 2 / s, (seg[1] + seg[3]) / 2 / s
                        horiz = abs(seg[1] - seg[3]) < 1e-6
                        if horiz and abs(my - ay) <= 16 and abs(mx - ax) <= 5.0 and abs(seg[0] - seg[2]) / s >= 9:
                            ok = True; break
                        if (not horiz) and abs(seg[0] - seg[2]) < 1e-6 and abs(mx - ax) <= 16 and abs(my - ay) <= 5.0:
                            ok = True; break
                self.assertTrue(ok, f'level {lid}: no door at owner anchor ({ax},{ay}) (nearest {best/s:.1f} units)')

    def test_78_two_doors_of_433_and_axis_clear(self):
        d = self.docs[78]
        s = d['w'] / 1220.0
        xs = sorted(round(((sg[0] + sg[2]) / 2) / s, 1) for sg in d['doors']
                    if abs(sg[1] - sg[3]) < 1e-6 and 325 <= sg[1] / s <= 360)
        self.assertTrue(any(abs(x - 430) < 3 for x in xs), '433 first door at x=430 missing')
        self.assertTrue(any(abs(x - 729) < 3 for x in xs), '433 second door at x=729 missing')
        # side entrance of 431.2 from 431 near (1030,440) on vertical wall
        self.assertTrue(any(abs((sg[0] + sg[2]) / 2 / s - 1028) < 8 and abs(sg[1] - sg[3]) > 10 and
                            abs((sg[1] + sg[3]) / 2 / s - 440) < 8 for sg in d['doors']))
        # no door on the central stair axis x=613
        self.assertFalse(any(abs((sg[0] + sg[2]) / 2 / s - 613) < 6 and abs(sg[1] - sg[3]) > 10 for sg in d['doors']),
                         'invented door on central axis x=613')
        # 5 stairs expected on 78 (three-flight stair + 2 short upper flights)
        self.assertGreaterEqual(len(d['stairs']), 5)
        # axis clear test is part of validate_level (AXIS_CLEAR[78])

    def test_103_south_corridor_wall_diagonal_417(self):
        """103 south gallery: lower-row wall 419–429 at atlas y≈2927.6 (x 0.872), seven owner thresholds on it,
        and two real thresholds on the diagonal wall of 417 at the network line crossings."""
        doc = self.docs.get(103) or load_level(103)
        S = doc['w'] / 1220.0
        rooms = {r['name']: r for r in doc['rooms']}
        # lower-row rooms start at the real wall face (870.3..873.5), partitions at scan wall faces
        bounds = {'429': (474.5, 568.0), '427': (571.0, 652.9), '425': (659.5, 743.2),
                  '423': (745.8, 837.0), '423б': (831.5, 877.5), '421': (926.0, 967.4), '419': (970.1, 1010.9)}
        for nm, (x0, x1) in bounds.items():
            xs = [p[0] / S for p in rooms[nm]['polygon']]; ys = [p[1] / S for p in rooms[nm]['polygon']]
            self.assertAlmostEqual(min(ys), 873.5, delta=0.5, msg=f'103 {nm}: top wall face')
            self.assertAlmostEqual(max(ys), 935.0, delta=0.5, msg=f'103 {nm}: bottom face')
            self.assertAlmostEqual(min(xs), x0, delta=0.6, msg=f'103 {nm}: left partition')
            self.assertAlmostEqual(max(xs), x1, delta=0.6, msg=f'103 {nm}: right partition')
        # slanted 423/423б: top-left vertex of 423б = 840 (wall 840..843 at the corridor wall)
        tl = min(rooms['423б']['polygon'], key=lambda p: p[1])[0] / S
        self.assertAlmostEqual(tl, 840.0, delta=0.6, msg='103 423б: slanted top-left vertex')
        # 417 diagonal: left face from (1093.6,797.5) to (1016.7,874.0) (x = 1093.6 - 1.005*(y-797.5)); vertical to bottom
        ys417 = [p[1] / S for p in rooms['417']['polygon']]; xs417 = [p[0] / S for p in rooms['417']['polygon']]
        self.assertAlmostEqual(min(xs417), 1016.7, delta=0.6)
        self.assertAlmostEqual(min(ys417), 797.5, delta=0.6)
        # seven lower-row thresholds exactly on the real wall y = 2927.6 px (x = 500,633,723,768,858,947,990)
        horiz = [(sg[0] / S, (sg[0] + sg[2]) / 2 / S, sg[1]) for sg in doc['doors'] if abs(sg[1] - sg[3]) < 0.05]
        for xexp in (500.0, 633.0, 723.0, 768.0, 858.0, 947.0, 990.0):
            cands = [d for d in horiz if abs(d[1] - xexp) <= 3.0 and 2850 <= d[2] <= 3000]
            self.assertTrue(cands, f'103: threshold at x={xexp} missing on lower-row wall')
            self.assertAlmostEqual(cands[0][2], 2927.6, delta=0.8, msg=f'103: threshold x={xexp} not on y=2927.6 wall')
        # two real diagonal thresholds at the network lines x=1078 (y≈811.6) and y=855 (x≈1034.4)
        diag = []
        for sg in doc['doors']:
            dx, dy = sg[2] - sg[0], sg[3] - sg[1]
            if abs(dy) > 1e-6 and abs(dx / dy + 1.005) < 0.06:
                mx, my = (sg[0] + sg[2]) / 2 / S, (sg[1] + sg[3]) / 2 / S
                xc = 1079.65 - 1.005 * (my - 810.0)
                if abs(mx - xc) < 1.5 and 800 < my < 880:
                    diag.append((mx, my))
        self.assertEqual(len(diag), 2, f'103: expected 2 diagonal thresholds on 417 wall, got {diag}')
        self.assertTrue(any(abs(m[0] - 1078.0) < 2.0 and abs(m[1] - 811.63) < 2.0 for m in diag), 'diagonal threshold at x=1078 crossing')
        self.assertTrue(any(abs(m[0] - 1034.42) < 2.0 and abs(m[1] - 855.0) < 2.0 for m in diag), 'diagonal threshold at y=855 crossing')
        # thresholds must sit inside their rooms' x-ranges (visible entrances kept)
        for xexp, nm in ((500.0, '429'), (633.0, '427'), (723.0, '425'), (768.0, '423'), (858.0, '423б'), (947.0, '421'), (990.0, '419')):
            xs = [p[0] / S for p in rooms[nm]['polygon']]
            self.assertTrue(min(xs) < xexp < max(xs), f'103: threshold x={xexp} outside room {nm}')

    def test_103_network_centers_sync(self):
        """103 east wing: owner/network room centres (network/guk.json) must fall inside our fixed polygons
        and coincide with our room centres; partition y-lines follow the visible scan walls."""
        netp = os.path.join(ROOT, 'navigator', 'public', 'network', 'guk.json')
        if not os.path.exists(netp):
            self.skipTest('network/guk.json not available')
        net = json.load(open(netp, encoding='utf-8'))
        doc = self.docs.get(103) or load_level(103)
        S = doc['w'] / 1220.0
        rooms = {r['name']: r for r in doc['rooms']}

        def inside(x, y, poly):
            ins = False
            n = len(poly); j = n - 1
            for i in range(n):
                xi, yi = poly[i]; xj, yj = poly[j]
                if ((yi > y) != (yj > y)) and (x < (xj - xi) * (y - yi) / (yj - yi + 1e-30) + xi):
                    ins = not ins
                j = i
            return ins

        required = {'403.2', '405', '406', '407', '407.1', '409'}
        checked = set()
        for n in net['nodes']:
            if n.get('sheet') == 103 and n.get('kind') == 'room' and n.get('center'):
                nm = n['label']
                self.assertIn(nm, rooms, f'103: network room {nm!r} missing in interiors')
                cx, cy = n['center']
                r = rooms[nm]
                self.assertTrue(inside(cx, cy, r['polygon']), f'103: network centre of {nm!r} outside fixed polygon')
                self.assertAlmostEqual(r['center'][0], cx, delta=0.3, msg=f'103: centre x mismatch for {nm!r}')
                self.assertAlmostEqual(r['center'][1], cy, delta=0.3, msg=f'103: centre y mismatch for {nm!r}')
                checked.add(nm)
        self.assertTrue(required <= checked, f'required 103 rooms not covered by network centres: {required - checked}')
        # partition lines of the fixed east-wing rooms (1220-frame, +-0.5)
        expect = {'403.2': (376.2, 419.0), '405': (422.0, 506.5), '406': (425.5, 506.5), '407': (550.0, 598.5),
                  '407.1': (512.7, 547.5), '409': (601.5, 643.5), '403.1': (292.5, 332.5), '403': (336.0, 373.0),
                  '404': (292.5, 421.5), '408': (513.2, 599.0), '411': (646.0, 685.5), '413': (692.0, 761.0),
                  '415': (767.5, 794.5)}
        for nm, (ylo, yhi) in expect.items():
            ys = [p[1] / S for p in rooms[nm]['polygon']]
            self.assertAlmostEqual(min(ys), ylo, delta=0.5, msg=f'103 {nm}: top wall line')
            self.assertAlmostEqual(max(ys), yhi, delta=0.5, msg=f'103 {nm}: bottom wall line')

    def test_no_scan_or_service_payload(self):
        for lid in self.ids:
            raw = open(os.path.join(INT, f'{lid}.json'), encoding='utf-8').read()
            for bad in ('base64', 'data:image', 'http://', 'https://', 'source_url'):
                self.assertNotIn(bad, raw, f'level {lid}: forbidden token {bad}')


if __name__ == '__main__':
    unittest.main()
