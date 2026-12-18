#!/usr/bin/env python3
"""Sheet 120 (3rd floor, south wing GUK) — contract after Astra's 19.12 corrections (p9/120.md):
56 remaining node polygons (u:120:N, gaps allowed), 43 exact teaching names, 69 doors / 85 windows,
11 stairs, 3 slabs, real gaps, west/dining/L-wall/open-corner, lower merged rooms + Z/313юа,
V split (325юв compartment + free vestibule), I gallery (u57 not a room), high-rise unchanged.

Run from the project root: python3 -m unittest discover -s tests/interiors/south120 -v
Paths resolve relative to the project folder (clone directory name is arbitrary).
"""
import importlib.util
import json
import math
import os
import sys
import unittest

PROJECT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))  # <project>/tests/interiors/south120/test.py
SOUTH120 = os.path.join(PROJECT, 'tools', 'interiors', 'south120')
sys.path.insert(0, SOUTH120)
import core  # noqa: E402
import verify as V  # noqa: E402

INT = os.path.join(PROJECT, 'public', 'interiors')
ATLAS = os.path.join(PROJECT, 'public', 'atlas')

# exact names from Astra's table (43 assignments; technical nodeId keeps u:120:N, gaps allowed)
EXPECTED_NAMES = {
    'u:120:3': '300аю', 'u:120:6': '300ю', 'u:120:8': '302ю', 'u:120:9': '304ю', 'u:120:10': '306ю',
    'u:120:11': '308ю', 'u:120:12': '310ю', 'u:120:13': '312ю', 'u:120:15': '316ю', 'u:120:16': 'Столовая',
    'u:120:19': '301ю', 'u:120:20': '303ю', 'u:120:21': '303аю', 'u:120:23': '305ю', 'u:120:24': '307ю',
    'u:120:26': '309ю', 'u:120:27': '311ю', 'u:120:62': 'Ж', 'u:120:63': '313юа', 'u:120:29': '313ю',
    'u:120:30': '315ю', 'u:120:31': '317ю', 'u:120:32': '319ю', 'u:120:33': '321ю', 'u:120:34': '323ю',
    'u:120:35': '318ю', 'u:120:38': '320ю', 'u:120:40': '320.1ю', 'u:120:41': '328ю', 'u:120:42': '330ю',
    'u:120:43': '330юа', 'u:120:46': '336ю', 'u:120:48': '325ю', 'u:120:49': '325юв', 'u:120:50': '327ю',
    'u:120:51': '329ю', 'u:120:52': '331ю', 'u:120:53': '333ю', 'u:120:54': '335ю', 'u:120:55': '337ю',
    'u:120:56': '339ю', 'u:120:58': '339аю', 'u:120:59': '345',
}
EXPECTED_IDS = [f'u:120:{i}' for i in [1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14, 15, 16, 19, 20, 21, 22, 23, 24,
                                       25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 38, 40, 41, 42, 43, 44, 45, 46,
                                       47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 58, 59, 60, 61, 62, 63]]


def _seg_center(s):
    return ((s[0] + s[2]) / 2.0, (s[1] + s[3]) / 2.0)


def _seg_len(s):
    return math.hypot(s[2] - s[0], s[3] - s[1])


class South120ContractTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc, cls.atlas, cls.index = V.load()
        cls.errors, cls.checks, cls.report = V.run_checks(cls.doc, cls.atlas, cls.index, verbose=False)
        cls.byid = {c['id']: c for c in cls.checks}
        cls.rooms = {r['nodeId']: r for r in cls.doc['rooms'] if r.get('nodeId')}
        cls.doors = [(_seg_center(s), _seg_len(s)) for s in cls.doc['doors']]

    def door_near(self, pt, width=None, tol=0.2, wtol=0.35):
        for c, L in self.doors:
            if math.hypot(c[0] - pt[0], c[1] - pt[1]) <= tol and (width is None or abs(L - width) <= wtol):
                return True
        return False

    # ---------- contract / files
    def test_contract_and_index(self):
        self.assertTrue(self.byid['contract.keys']['ok'])
        self.assertTrue(self.byid['contract.id_wh_unit']['ok'])
        self.assertEqual(self.doc['id'], 120)
        self.assertEqual(self.doc['w'], 4096)
        self.assertEqual(self.doc['h'], 3512)
        self.assertEqual(self.doc['unit'], 40.3)
        self.assertIn(120, self.index['levels'])
        self.assertTrue(self.byid['index.matches_files']['ok'])
        self.assertTrue(self.byid['atlas.sync']['ok'])

    def test_atlas_is_simple_same_walls_slabs(self):
        self.assertEqual(self.atlas['w'], 4096)
        self.assertEqual(self.atlas['h'], 3512)
        self.assertEqual(self.atlas['walls'], self.doc['walls'])
        self.assertEqual(self.atlas['slabs'], self.doc['slabs'])
        for p in self.atlas['walls'] + self.atlas['slabs']:
            self.assertGreaterEqual(len(p), 3)
            self.assertTrue(V.is_simple(p), 'atlas polygon must be simple')
        # slabs: 3 manual contours, vertex cap
        self.assertEqual(len(self.doc['slabs']), 3)
        self.assertLessEqual(max(len(p) for p in self.doc['slabs']), 700)

    # ---------- 56 remaining node polygons (not 61 fake ones)
    def test_56_node_rooms_and_centers_inside_own_polygon(self):
        node = [r for r in self.doc['rooms'] if r.get('nodeId')]
        self.assertEqual(len(node), 56)
        self.assertEqual([r['nodeId'] for r in node], EXPECTED_IDS)
        self.assertEqual([r['nodeId'] for r in node], V.NODE_IDS)
        for r in node:
            n = int(r['nodeId'].split(':')[-1])
            exp_name = EXPECTED_NAMES.get(r['nodeId'], '')
            self.assertEqual(r['name'], exp_name, f'{r["nodeId"]} name')
            self.assertEqual(core.ROOM_NAMES.get(n, ''), r['name'])
            cx, cy = r['center']
            self.assertTrue(core.point_in_poly(cx, cy, r['polygon']), f'{r["nodeId"]} center outside own polygon')
            self.assertGreater(V.dist_to_poly_boundary(cx, cy, r['polygon']), 0.05, f'{r["nodeId"]} center on boundary')
            self.assertTrue(V.is_simple(r['polygon']), f'{r["nodeId"]} polygon not simple')
        # each center belongs only to its own node polygon
        for i, r in enumerate(node):
            cx, cy = r['center']
            for j, rr in enumerate(node):
                if i == j:
                    continue
                self.assertFalse(core.point_in_poly(cx, cy, rr['polygon']) and
                                 V.dist_to_poly_boundary(cx, cy, rr['polygon']) > 0.05,
                                 f'{r["nodeId"]} center inside {rr["nodeId"]}')
        self.assertTrue(self.byid['rooms.node_count_56']['ok'])
        self.assertTrue(self.byid['rooms.node_ids_exact']['ok'])
        self.assertEqual(len({tuple(r['center']) for r in node}), 56)

    def test_names_exact_43_including_z_and_330ua(self):
        named = {r['nodeId']: r['name'] for r in self.doc['rooms'] if r.get('nodeId') and r.get('name')}
        self.assertEqual(len(named), 43)
        self.assertEqual(named, EXPECTED_NAMES)
        self.assertEqual(self.doc['meta'].get('names'), EXPECTED_NAMES)
        # strictly by table: Ж, 313юа, 330юа vs 330ю, 339ю vs 339аю, 325ю vs 325юв, 320ю vs 320.1ю, 345 vs 345э
        self.assertEqual(named['u:120:62'], 'Ж')
        self.assertEqual(named['u:120:63'], '313юа')
        self.assertEqual(named['u:120:43'], '330юа')
        self.assertEqual(named['u:120:42'], '330ю')
        self.assertEqual(named['u:120:56'], '339ю')
        self.assertEqual(named['u:120:58'], '339аю')
        self.assertEqual(named['u:120:48'], '325ю')
        self.assertEqual(named['u:120:49'], '325юв')
        self.assertEqual(named['u:120:38'], '320ю')
        self.assertEqual(named['u:120:40'], '320.1ю')
        self.assertEqual(named['u:120:59'], '345')
        self.assertEqual(named['u:120:16'], 'Столовая')
        # unnamed remaining polygons are not in search (empty name; 8 removed/merged + u57 gallery gone)
        unnamed = [r['nodeId'] for r in self.doc['rooms'] if r.get('nodeId') and not r.get('name')]
        self.assertEqual(len(unnamed), 13)
        for z in ('u:120:7', 'u:120:17', 'u:120:18', 'u:120:36', 'u:120:37', 'u:120:39', 'u:120:57'):
            self.assertNotIn(z, self.rooms)
        for z in ('u:120:44', 'u:120:45', 'u:120:47', 'u:120:60', 'u:120:61'):
            self.assertIn(z, unnamed)
        self.assertTrue(self.byid['rooms.names_exact_43']['ok'])

    def test_zone_split_and_roles(self):
        z = {}
        for r in self.rooms.values():
            z[r['zone']] = z.get(r['zone'], 0) + 1
            n = int(r['nodeId'].split(':')[-1])
            self.assertEqual(r['zone'], core.NODE_ZONE[r['nodeId']], f'{r["nodeId"]} zone')
        self.assertEqual(z, {'west': 24, 'lower': 19, 'east': 13})
        self.assertTrue(self.byid['rooms.zone_split_24_19_13']['ok'])

    def test_aux_without_nodeid_and_no_inventory_names(self):
        rooms = self.doc['rooms']
        aux = [r for r in rooms if not r.get('nodeId')]
        self.assertEqual(len(aux), 4)
        for r in aux:
            self.assertEqual(r['name'], '')
            self.assertNotIn('nodeId', r)
            self.assertTrue(core.point_in_poly(r['center'][0], r['center'][1], r['polygon']))
        roles = {r.get('role') for r in aux}
        self.assertEqual(roles, {'closet', 'wc', 'shaft', 'tech'})
        # every named room is exactly from the table, never an inventory fraction
        for r in rooms:
            self.assertIsInstance(r['name'], str)
            if r.get('nodeId'):
                self.assertEqual(r['name'], EXPECTED_NAMES.get(r['nodeId'], ''))
        self.assertTrue(self.byid['rooms.aux_without_nodeId']['ok'])

    def test_all_checks_pass(self):
        self.assertEqual(self.errors, [], 'verify errors: ' + ' | '.join(self.errors[:6]))
        self.assertEqual(len(self.checks) - len(self.errors), len(self.checks))

    # ---------- real gaps, widths, exact door centres
    def test_doors_and_windows_are_real_gaps(self):
        self.assertTrue(self.byid['doors.real_gaps_and_jambs']['ok'], self.byid['doors.real_gaps_and_jambs']['detail'])
        self.assertTrue(self.byid['windows.real_gaps_and_jambs']['ok'], self.byid['windows.real_gaps_and_jambs']['detail'])
        self.assertTrue(self.byid['doors.widths_34_75']['ok'])
        self.assertTrue(self.byid['windows.lengths_50_135']['ok'])
        self.assertTrue(self.byid['doors.total_69']['ok'])
        self.assertTrue(self.byid['windows.total_85']['ok'])
        self.assertEqual(len(self.doc['doors']), 69)
        self.assertEqual(len(self.doc['windows']), 85)
        self.assertTrue(self.byid['doors.exact_centers_69']['ok'], self.byid['doors.exact_centers_69']['detail'])

    def test_changed_doors_exact(self):
        # west: new 316ю corridor door t=2424 (46), old t=2717 kept, old u6/u7 doors gone
        self.assertTrue(self.door_near(core.P(-68, 2424), 46.0))
        self.assertTrue(self.door_near(core.P(-68, 2717), 46.0))
        # removed walls part_-161/-198/2656/2685/2745 left no phantom doors in `doors`
        for pt in (core.P(-161, 755), core.P(-255, 2656), core.P(-130, 2685), core.P(-130, 2745),
                   core.P(-198, 2715)):
            self.assertFalse(self.door_near(pt, tol=2.0), f'phantom door at {pt}')
        # lower: y=3110 doors; closed old doors filled by wall; x=1481 stays; x2378 2808/3192
        for x, w in ((961, 46), (1406, 46), (1699, 46), (1845, 46), (2304, 60)):
            self.assertTrue(self.door_near((x, 3110), float(w)), f'y3110 door x={x} w={w}')
        for x in (763, 1108):
            self.assertFalse(self.door_near((x, 3110), tol=1.5))
        self.assertTrue(self.door_near((1481, 3180), 46.0))
        for pt in ((1186, 3180), (1330, 3180), (1625, 3180), (2378, 3038)):
            self.assertFalse(self.door_near(pt, tol=1.5), f'closed opening {pt}')
        self.assertTrue(self.door_near((2378, 2808), 52.0))
        self.assertTrue(self.door_near((2378, 3192), 46.0))
        # V: divider moved y2600 -> y2660 w40; split wall door (2328,2586.21) w34; arc_alpha0 opening x2316 w54
        self.assertTrue(self.door_near((2265.44, 2660.0), 40.0))
        self.assertFalse(self.door_near((2269.0, 2600.0), tol=2.0))
        self.assertTrue(self.door_near((2328.0, 2586.21), 34.0))
        self.assertTrue(self.door_near((2316.0, 2710.0), 54.0))
        # east tower/hall doors exact
        self.assertTrue(self.door_near((3680.0, 1642.0), 46.0))
        self.assertTrue(self.door_near((3660.0, 1271.0), 70.0))
        self.assertTrue(self.door_near((3764.0, 1720.0), 46.0))
        self.assertTrue(self.door_near((3464.0, 422.0), 70.0))
        self.assertTrue(self.door_near((3810.0, 422.0), 70.0))
        # arc doors: centre = chord midpoint on R=1100 (0.27 px inward of the arc axis point)
        half = math.degrees((49.0 / 2.0) / 1100.0)
        for a in V.ARC_DOORS:
            A = core.arc_pt(a - half, 1100.0); B = core.arc_pt(a + half, 1100.0)
            cen = ((A[0] + B[0]) / 2.0, (A[1] + B[1]) / 2.0)
            self.assertTrue(self.door_near(cen, 49.0, tol=0.05), f'arc door {a}')

    def test_west_wing_anchors(self):
        for cid in ('tz.west.doors', 'tz.west.cross_links', 'geometry.west.wall_coverage',
                    'tz.west.east_windows_11_7', 'west.corrections_19_12'):
            self.assertTrue(self.byid[cid]['ok'], f'{cid}: {self.byid[cid]["detail"]}')
        # corridor door marks exactly as in the corrected drawing
        dc = [_seg_center(s) for s in self.doc['doors']]
        for t in V.CORR_W_DOORS:
            p = core.P(-68, t)
            self.assertLess(min(math.hypot(c[0] - p[0], c[1] - p[1]) for c in dc), 1.6, f'west corridor door t={t}')
        for t in V.CORR_E_DOORS:
            p = core.P(68, t)
            self.assertLess(min(math.hypot(c[0] - p[0], c[1] - p[1]) for c in dc), 1.6, f'east corridor door t={t}')
        self.assertIn(2424, V.CORR_W_DOORS)
        self.assertNotIn(755, V.CORR_W_DOORS)
        # dining u16 geometry / corner L wall / open corner passage
        u16 = self.rooms['u:120:16']
        self.assertEqual(u16['name'], 'Столовая')
        self.assertEqual(u16['role'], 'dining')
        for pt in ((302, 2955), (220, 2800), (330, 2600), (470, 3100), (450, 3200)):
            self.assertTrue(core.point_in_poly(pt[0], pt[1], u16['polygon']), f'u16 should contain {pt}')
        self.assertFalse(core.point_in_poly(492, 3041, u16['polygon']), 'u16 must not enter B–V passage axis')
        self.assertGreater(core.poly_area(u16['polygon']), 190000)
        lpoly = [[452.0, 3018.0], [460.0, 3018.0], [460.0, 3066.0], [511.0, 3066.0], [511.0, 3074.0], [452.0, 3074.0]]
        self.assertTrue(any(len(w) == 6 and all(any(abs(a[0] - b[0]) < 1e-6 and abs(a[1] - b[1]) < 1e-6 for b in w) for a in lpoly)
                            for w in self.doc['walls']), 'corner L wall must be one filled 6-gon (thickness 8)')
        g = V.Geom(self.doc)
        self.assertTrue(g.strict_in_walls(456, 3070))    # knee filled, no hole
        self.assertFalse(g.strict_in_walls(492, 3041))   # passage clear
        self.assertGreaterEqual(g.dist_walls(492, 3041), 12.0)
        self.assertFalse(g.strict_in_walls(*core.P(-198, 2600)))   # removed partition
        self.assertFalse(g.strict_in_walls(*core.P(-250, 2894)))   # removed wall_2894
        self.assertFalse(g.strict_in_walls(*core.P(-161, 800)))    # removed part_-161

    def test_upper_block_west_edge_inside_sheet(self):
        # Astra clarification: westernmost outer edge axis a=-334 (t=439..897), face a=-345 -> X>=8
        allx = [p[0] for poly in self.doc['walls'] + self.doc['slabs'] for p in poly]
        self.assertGreaterEqual(min(allx), 8.0)
        self.assertTrue(self.byid['geometry.margins']['ok'], self.byid['geometry.margins']['detail'])

    # ---------- lower strip anchors
    def test_lower_strip_anchors(self):
        for cid in ('tz.lower.doors', 'tz.lower.windows', 'geometry.lower_and_tower.axis_coverage',
                    'tz.u47_tambour_room', 'lower.corrections_19_12'):
            self.assertTrue(self.byid[cid]['ok'], f'{cid}: {self.byid[cid]["detail"]}')
        # u38/u40 have no direct corridor door on y=3110; u40 only through 320ю via side door x=1481
        dc = [_seg_center(s) for s in self.doc['doors']]
        for x in (1258, 1553):
            self.assertGreater(min(abs(c[0] - x) + abs(c[1] - 3110) for c in dc), 20.0,
                               f'no direct corridor door at x={x} (u38/u40)')
        self.assertLess(min(abs(c[0] - 1481) + abs(c[1] - 3180) for c in dc), 3.0, 'side door x=1481')
        for x in (1186, 1330, 1625):
            self.assertGreater(min(abs(c[0] - x) + abs(c[1] - 3180) for c in dc), 20.0, f'closed side door x={x}')
        # merged u35 / u38, new Z rooms, u43 330юа, u46 336ю
        self.assertTrue(core.point_in_poly(760, 3200, self.rooms['u:120:35']['polygon']))
        self.assertTrue(core.point_in_poly(1000, 3300, self.rooms['u:120:35']['polygon']))
        self.assertEqual(self.rooms['u:120:35']['name'], '318ю')
        self.assertEqual(self.rooms['u:120:38']['name'], '320ю')
        self.assertTrue(core.point_in_poly(1258, 3375, self.rooms['u:120:38']['polygon']))
        self.assertTrue(core.point_in_poly(1420, 3250, self.rooms['u:120:38']['polygon']))
        self.assertEqual(self.rooms['u:120:62']['name'], 'Ж')
        self.assertEqual(self.rooms['u:120:63']['name'], '313юа')
        self.assertAlmostEqual(self.rooms['u:120:62']['center'][0], 928.5, places=2)
        self.assertAlmostEqual(self.rooms['u:120:63']['center'][0], 998.5, places=2)
        self.assertEqual(self.rooms['u:120:43']['name'], '330юа')
        self.assertTrue(self.door_near((2304, 3110), 60.0))
        self.assertEqual(self.rooms['u:120:46']['name'], '336ю')
        self.assertTrue(self.door_near((2378, 2808), 52.0))

    # ---------- east arc calibration + tower
    def test_arc_calibration_15_outer_8_inner(self):
        self.assertTrue(self.byid['tz.east.arc_windows_15_8']['ok'], self.byid['tz.east.arc_windows_15_8']['detail'])
        self.assertTrue(self.byid['arc.window_counts_no_extra']['ok'], self.byid['arc.window_counts_no_extra']['detail'])
        self.assertTrue(self.byid['arc.calibration_angles_15_8']['ok'], self.byid['arc.calibration_angles_15_8']['detail'])
        self.assertTrue(self.byid['arc.openings_are_gaps']['ok'], self.byid['arc.openings_are_gaps']['detail'])
        self.assertEqual(len(V.OUTER_ARC_WIN), 15)
        self.assertEqual(len(V.INNER_ARC_WIN), 8)
        # first outer window is single in sector 0..8.7 deg, then 7 close pairs
        first, rest = V.OUTER_ARC_WIN[0], V.OUTER_ARC_WIN[1:]
        self.assertTrue(0 < first < 8.7)
        for k in range(0, len(rest), 2):
            a, b = rest[k], rest[k + 1]
            self.assertLess(b - a, 5.0, 'close pair spacing')
        for k in range(1, 7):
            self.assertGreater(rest[2 * k] - rest[2 * k - 1], 6.0, 'wide pier at capital partition')

    def test_east_arc_walls_and_tower(self):
        for cid in ('tz.east.doors', 'arc.wall_coverage', 'arc.radial_partitions', 'tower.windows_counts',
                    'tz.arc_u48_outside_u49_inside', 'geometry.passages_clear', 'geometry.courtyard_transparent',
                    'east.corrections_19_12', 'tower.unchanged_high_rise_match'):
            self.assertTrue(self.byid[cid]['ok'], f'{cid}: {self.byid[cid]["detail"]}')
        # 339ю is the room u:120:56 now; 339аю = u:120:58; no old pseudo-POI 339ю
        self.assertEqual(self.rooms['u:120:56']['name'], '339ю')
        self.assertEqual(self.rooms['u:120:58']['name'], '339аю')
        self.assertIsNone((self.doc.get('details') or {}).get('poi'))
        self.assertNotIn('u:120:57', self.rooms, 'u57 is an open gallery (free floor), not a room')
        # V split: u49 only the upper compartment (325юв), free vestibule below; arc door alpha=4.5 free
        u49 = self.rooms['u:120:49']
        self.assertEqual(u49['name'], '325юв')
        self.assertLess(math.hypot(u49['center'][0] - 2330.0, u49['center'][1] - 2559.0), 8.0)
        self.assertFalse(core.point_in_poly(2320, 2650, u49['polygon']))
        self.assertFalse(core.point_in_poly(2320, 2650, self.rooms['u:120:48']['polygon']))
        vest = [f for f in self.doc['free'] if f.get('role') == 'vestibule']
        self.assertEqual(len(vest), 1)
        self.assertTrue(core.point_in_poly(2320, 2650, vest[0]['polygon']))
        self.assertFalse(any(core.point_in_poly(*core.arc_pt(4.5, 1100), r['polygon']) for r in self.rooms.values()))
        # high-rise block D + hall u59 + u60/u61 is bit-identical to baseline
        hr = json.dumps(V.high_rise_block(self.doc), ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()
        import hashlib
        self.assertEqual(hashlib.sha256(hr).hexdigest(), V.HIGH_RISE_SHA256)

    def test_stairs(self):
        self.assertTrue(self.byid['stairs.flights_11']['ok'])
        self.assertTrue(self.byid['stairs.valid_flights']['ok'])
        self.assertTrue(self.byid['stairs.groups_A2_B2_V2_I3_D2']['ok'])
        self.assertTrue(self.byid['stairs.polygon_step_along_flight']['ok'], self.byid['stairs.polygon_step_along_flight']['detail'])
        self.assertTrue(self.byid['stairs.directions_A_B_screen']['ok'], self.byid['stairs.directions_A_B_screen']['detail'])
        self.assertTrue(self.byid['stairs.all_11_cos_one']['ok'], self.byid['stairs.all_11_cos_one']['detail'])
        stairs = {s['name']: s for s in self.doc['stairs']}
        self.assertEqual(set(stairs), {'A1', 'A2', 'B1', 'B2', 'V1', 'V2', 'I1', 'I2', 'I3', 'D1', 'D2'})
        # floor3d rule: real 3D steps go from edge p0,p1 to edge p3,p2; all 11 cosines must equal 1
        for st in self.doc['stairs']:
            p = st['polygon']; fl = st['flight']
            m01 = ((p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2)
            m32 = ((p[3][0] + p[2][0]) / 2, (p[3][1] + p[2][1]) / 2)
            d = (m32[0] - m01[0], m32[1] - m01[1])
            f = (fl[2] - fl[0], fl[3] - fl[1])
            cos = (d[0] * f[0] + d[1] * f[1]) / (math.hypot(*d) * math.hypot(*f))
            self.assertLess(abs(cos - 1.0), 1e-9, f'{st["name"]}: cos={cos}')
            self.assertGreater(d[0] * f[0] + d[1] * f[1], 0, st['name'])
            self.assertGreater(core.signed_area(p), 0, f'{st["name"]}: winding not preserved')
            self.assertEqual(st.get('step_align_cos'), 1.0, st['name'])
        # spec p5 line 11 / photos 120-A,B: screen directions
        self.assertLess(stairs['A1']['flight'][2] - stairs['A1']['flight'][0], -100.0)
        self.assertLess(abs(stairs['A1']['flight'][3] - stairs['A1']['flight'][1]), 10.0)
        self.assertGreater(stairs['A2']['flight'][2] - stairs['A2']['flight'][0], 100.0)
        self.assertLess(abs(stairs['A2']['flight'][3] - stairs['A2']['flight'][1]), 10.0)
        self.assertLess(stairs['A1']['flight'][1], stairs['A2']['flight'][1], 'A1 is the upper flight')
        self.assertGreater(stairs['B1']['flight'][3] - stairs['B1']['flight'][1], 140.0)
        self.assertLess(abs(stairs['B1']['flight'][2] - stairs['B1']['flight'][0]), 10.0)
        self.assertLess(stairs['B2']['flight'][3] - stairs['B2']['flight'][1], -140.0)
        self.assertLess(abs(stairs['B2']['flight'][2] - stairs['B2']['flight'][0]), 10.0)
        self.assertLess(stairs['B1']['flight'][0], stairs['B2']['flight'][0], 'B1 is the left flight')
        for nm, dxsign in (('V1', 1), ('V2', -1), ('D1', 1), ('D2', -1)):
            fl = stairs[nm]['flight']
            self.assertGreater(dxsign * (fl[2] - fl[0]), 100.0, nm)
            self.assertAlmostEqual(fl[1], fl[3], places=6, msg=nm)
        i1 = stairs['I1']; i2 = stairs['I2']; i3 = stairs['I3']
        self.assertAlmostEqual(i2['flight'], [3470.0, 1459.0, 3290.0, 1459.0], places=6)
        for s in (i1, i3):
            self.assertGreater(s['flight'][2], s['flight'][0])
            self.assertAlmostEqual(s['flight'][1], s['flight'][3], places=6)

    def test_walls_vertex_limit_16_and_arc_splits(self):
        self.assertTrue(self.byid['walls.vertex_limit_16']['ok'], self.byid['walls.vertex_limit_16']['detail'])
        self.assertTrue(self.byid['arc.class_wall_split_pairs_radial']['ok'], self.byid['arc.class_wall_split_pairs_radial']['detail'])
        self.assertLessEqual(max(len(w) for w in self.atlas['walls']), 16)
        self.assertLessEqual(max(len(w) for w in self.doc['walls']), 16)
        splits = self.doc['meta']['arc_wall_splits']
        self.assertEqual([s['angle'] for s in splits], [18.3, 28.1, 57.4, 67.1])
        for sp in splits:
            A = self.doc['walls'][sp['wall_index']]
            B = self.doc['walls'][sp['wall_index'] + 1]
            shared = [q for q in A if any(abs(q[0] - r[0]) <= 1e-4 and abs(q[1] - r[1]) <= 1e-4 for r in B)]
            self.assertEqual(len(shared), 2)
            self.assertLessEqual(len(A), 16)
            self.assertLessEqual(len(B), 16)

    def test_rounded_pylons_exported_in_walls(self):
        self.assertTrue(self.byid['tz.east.rounded_pylons_in_walls_10gon']['ok'],
                        self.byid['tz.east.rounded_pylons_in_walls_10gon']['detail'])
        self.assertTrue(self.byid['tz.east.rounded_pylons_4_pairs_clear_of_glass']['ok'])
        maxx = max(q[0] for w in self.doc['walls'] for q in w)
        self.assertAlmostEqual(maxx, 3971.0, places=3)
        self.assertEqual(self.atlas['walls'], self.doc['walls'])

    def test_project_validator_clean(self):
        self.assertTrue(self.byid['project.validate_interiors']['ok'], self.byid['project.validate_interiors']['detail'])

    # ---------- reproducibility smoke test (no files written)
    def test_regions_rebuild_smoke(self):
        def load_build(zone, fn):
            p = os.path.join(SOUTH120, zone, fn)
            spec = importlib.util.spec_from_file_location(f'test_south120_{zone}', p)
            mod = importlib.util.module_from_spec(spec)
            sys.path.insert(0, os.path.join(SOUTH120, zone))
            spec.loader.exec_module(mod)
            return mod.build()

        west = load_build('west', 'build_west.py')
        lower = load_build('lower', 'build_lower.py')
        east = load_build('east', 'build_east.py')
        self.assertEqual(len(west['rooms']), 24)
        self.assertEqual(len(lower['rooms']), 19)
        self.assertEqual(len(east['rooms']), 13)
        all_ids = sorted((r['nodeId'] for r in west['rooms'] + lower['rooms'] + east['rooms']),
                         key=lambda s: int(s.split(':')[-1]))
        self.assertEqual(all_ids, EXPECTED_IDS)
        # rebuilt stairs (after assemble's cyclic orientation) must reproduce the published stairs exactly
        asm_spec = importlib.util.spec_from_file_location('test_south120_assemble', os.path.join(SOUTH120, 'assemble.py'))
        asm = importlib.util.module_from_spec(asm_spec)
        asm_spec.loader.exec_module(asm)
        rebuilt_stairs = []
        for res in (west, lower, east):
            for st in res['stairs']:
                rec = dict(st)
                rec['source_name'] = st.get('name')
                rec['name'] = asm._norm_stair_name(st.get('name'))
                if st.get('flight'):
                    p_rot, k, cos = asm._orient_stair_polygon(st['polygon'], st['flight'])
                    rec['polygon'] = p_rot
                    rec['vertex_shift'] = k
                    rec['step_align_cos'] = round(cos, 9)
                    self.assertLess(abs(cos - 1.0), 1e-9, rec['name'])
                rebuilt_stairs.append(rec)
        order = {k: i for i, k in enumerate(['A1', 'A2', 'B1', 'B2', 'V1', 'V2', 'I1', 'I2', 'I3', 'D1', 'D2'])}
        rebuilt_stairs.sort(key=lambda s: order.get(s['name'], 99))
        self.assertEqual(rebuilt_stairs, self.doc['stairs'])
        # freshly rebuilt regions must reproduce the published sheet 120
        # walls = raw pieces + 4 extra parts of the exact arc-strip splits + 8 pylon 10-gons
        self.assertEqual(sum(len(r['walls_raw']) for r in (west, lower, east)) + 4 + 8, len(self.doc['walls']))
        self.assertEqual(sum(1 for w in self.doc['walls'] if len(w) == 10 and core.poly_bbox(w)[0] > 3290), 8)
        self.assertLessEqual(max(len(w) for w in self.doc['walls']), 16)
        self.assertEqual(sum(len(r['doors']) for r in (west, lower, east)), len(self.doc['doors']))
        self.assertEqual(sum(len(r['windows']) for r in (west, lower, east)), len(self.doc['windows']))
        self.assertEqual(sum(len(r['stairs']) for r in (west, lower, east)), len(self.doc['stairs']))
        pub_ids = [r['nodeId'] for r in self.doc['rooms'] if r.get('nodeId')]
        self.assertEqual(all_ids, pub_ids)
        pub_centers = {r['nodeId']: r['center'] for r in self.doc['rooms'] if r.get('nodeId')}
        for res in (west, lower, east):
            for rm in res['rooms']:
                self.assertEqual(rm['name'], '')
                self.assertEqual([round(v, 3) for v in rm['center']], [round(v, 3) for v in pub_centers[rm['nodeId']]],
                                 f'{rm["nodeId"]}: rebuilt center differs from published 120.json')


if __name__ == '__main__':
    unittest.main()
