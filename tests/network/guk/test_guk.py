#!/usr/bin/env python3
"""Contract, geometry, seam and reverse-route checks for GUK 4th-floor network group."""
import json
import math
import os
import subprocess
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
NET_PATH = os.path.join(ROOT, 'navigator', 'public', 'network', 'guk.json')
BUILD = os.path.join(ROOT, 'navigator', 'tools', 'network', 'guk', 'build_guk.py')
OVERLAY_DIR = os.path.join(ROOT, '.studio', 'qa', 'navigator', 'net', 'guk')
W = {78: 3281, 103: 4096, 121: 4096}
S = {k: W[k] / 1220.0 for k in W}
TECH = {'24', '25', '23', '27', '26', '12', '17', '17а', '25.5', '51', '52', '43', '42', '418.1', '9', '10', '11'}
ALLOWED_KINDS = {'room', 'building', 'poi', 'junction', 'stairs', 'lift', 'entrance'}
ALLOWED_EDGE = {'walk', 'street', 'seam', 'stairs', 'lift', 'exit', 'guide'}


def point_in_poly(x, y, poly):
    inside = False
    n = len(poly)
    j = n - 1
    for i in range(n):
        xi, yi = poly[i]
        xj, yj = poly[j]
        if ((yi > y) != (yj > y)) and (x < (xj - xi) * (y - yi) / (yj - yi + 1e-30) + xi):
            inside = not inside
        j = i
    return inside


class GukNetworkTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with open(NET_PATH, encoding='utf-8') as f:
            cls.doc = json.load(f)
        cls.nodes = {n['id']: n for n in cls.doc['nodes']}
        cls.edges = cls.doc['edges']
        cls.adj = {nid: [] for nid in cls.nodes}
        for e in cls.edges:
            cls.adj.setdefault(e['a'], []).append(e)
            cls.adj.setdefault(e['b'], []).append(e)
        cls._walls = {}

    @classmethod
    def walls(cls, lid):
        if lid not in cls._walls:
            p = os.path.join(ROOT, 'navigator', 'public', 'interiors', f'{lid}.json')
            with open(p, encoding='utf-8') as f:
                d = json.load(f)
            cls._walls[lid] = (d['walls'], d['w'] / 1220.0, d['w'], d['h'])
        return cls._walls[lid]

    def wall_hits(self, lid, a_pt, b_pt, trim=0.04, step_px=2.5):
        """Sample segment in sheet-pixel space against wall polygons of the interior model."""
        walls, _, w, h = self.walls(lid)
        x1, y1 = a_pt; x2, y2 = b_pt
        length = math.hypot(x2 - x1, y2 - y1)
        n = max(4, int(length / step_px))
        hits = 0
        for i in range(n + 1):
            t = i / n
            if t < trim or t > 1.0 - trim:
                continue
            x = x1 + (x2 - x1) * t
            y = y1 + (y2 - y1) * t
            for poly in walls:
                if point_in_poly(x, y, poly):
                    hits += 1
                    break
        return hits

    def edge_between(self, a, b):
        return [e for e in self.edges if {e['a'], e['b']} == {a, b}]

    def path(self, start, target, allow_rooms=False):
        """BFS; room nodes are terminal (cannot be intermediate) unless allow_rooms=True."""
        from collections import deque
        nodes = self.nodes
        q = deque([(start, [start])])
        seen = {start}
        while q:
            cur, p = q.popleft()
            if cur == target:
                return p
            for e in self.adj.get(cur, ()):
                nxt = e['b'] if e['a'] == cur else e['a']
                if nxt in seen:
                    continue
                if not allow_rooms and nodes[nxt]['kind'] == 'room' and nxt != target:
                    continue
                seen.add(nxt)
                q.append((nxt, p + [nxt]))
        return None

    def test_schema_and_ids(self):
        self.assertTrue(self.nodes)
        for n in self.nodes.values():
            self.assertIn(n['kind'], ALLOWED_KINDS)
            self.assertIsInstance(n['sheet'], int)
            self.assertEqual(len(n['point']), 2)
            self.assertTrue(all(isinstance(v, (int, float)) and math.isfinite(v) for v in n['point']))
            self.assertNotIn(' ', n['id'])
            if n['kind'] == 'room':
                self.assertIn('center', n)
                self.assertIn(n.get('access'), ('door', 'plan'))
                self.assertIn('building', n)
                self.assertIsInstance(n['building'], int)
                self.assertTrue(n.get('label'))
        for e in self.edges:
            self.assertIn(e['kind'], ALLOWED_EDGE)
            self.assertIn(e['a'], self.nodes)
            self.assertIn(e['b'], self.nodes)
            self.assertNotEqual(e['a'], e['b'])
            if e['kind'] in ('stairs', 'lift', 'exit', 'guide'):
                self.assertTrue(e.get('text') and e.get('back'), e)
            if e['kind'] == 'seam':
                self.assertFalse(e.get('via'), e)

    def test_required_nodes(self):
        for nid in ('s:78:main', 's:121:arc', 's:103:arc', 'p:78:433', 'p:103:420',
                    'p:121:427ю', 'p:121:420ю', 'p:121:429ю', 'p:103:432', 'p:103:431а'):
            self.assertIn(nid, self.nodes)
        self.assertEqual(self.nodes['s:78:main']['kind'], 'stairs')
        self.assertEqual(self.nodes['s:121:arc']['kind'], 'stairs')
        self.assertEqual(self.nodes['s:103:arc']['kind'], 'stairs')

    def test_no_tech_rooms(self):
        for n in self.nodes.values():
            if n['kind'] != 'room':
                continue
            self.assertNotIn(n['label'], TECH)
            self.assertIn(n.get('access'), ('door', 'plan'))
        # every door room is connected, every plan room is isolated
        for n in self.nodes.values():
            if n['kind'] != 'room':
                continue
            deg = len(self.adj.get(n['id'], []))
            if n.get('access') == 'door':
                self.assertGreaterEqual(deg, 1, n['id'])
            else:
                self.assertEqual(deg, 0, n['id'])

    def test_no_window_is_a_door(self):
        def dist_seg(px, py, ax, ay, bx, by):
            dx, dy = bx - ax, by - ay
            l2 = dx * dx + dy * dy
            if l2 < 1e-12:
                return math.hypot(px - ax, py - ay)
            t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / l2))
            return math.hypot(px - (ax + t * dx), py - (ay + t * dy))
        for lid in (78, 103, 121):
            p = os.path.join(ROOT, 'navigator', 'public', 'interiors', f'{lid}.json')
            if not os.path.exists(p):
                continue
            doc = json.load(open(p, encoding='utf-8'))
            s = W[lid] / 1220.0
            wins = [[v / s for v in seg] for seg in doc.get('windows', [])]
            for n in self.nodes.values():
                if n['sheet'] != lid or n['kind'] != 'room' or n.get('access') != 'door':
                    continue
                x, y = n['point'][0] / s, n['point'][1] / s
                for x1, y1, x2, y2 in wins:
                    self.assertGreater(dist_seg(x, y, x1, y1, x2, y2), 2.0,
                                       f'{n["id"]} at window segment {(x1, y1, x2, y2)}')

    def test_thresholds_match_rooms_md(self):
        expected = {
            78: {'440': (262, 234.8), '438': (387, 234.8), '436': (837, 234.8), '434': (1094, 234.8),
                 '435а': (127, 348.8), '435': (272, 348.8), '433': (430, 348.8), '433а': (784, 348.8),
                 '431': (1100, 348.8)},
            103: {'432': (299, 475), '430': (345, 502), '428': (384, 535), '426': (416, 579),
                  '424': (443, 634), '422': (461, 692), '420': (467, 749), '431а': (53, 456),
                  '429': (500, 872), '427': (633, 872), '425': (723, 872), '423': (768, 872),
                  '423б': (858, 872), '421': (947, 872), '419': (990, 872),
                  '416': (547, 838), '416А': (633, 838), '414': (679, 838), '412а': (729, 838),
                  '412': (768, 838), '410': (808, 838),
                  '400': (1058, 139), '402': (1058, 183), '404': (1058, 313), '406': (1058, 443),
                  '408': (1058, 536), '401в': (1097, 139), '401б': (1097, 181), '401а': (1097, 226),
                  '401': (1097, 268), '403': (1097, 355), '409': (1097, 625)},
            121: {'429ю': (950, 402), '427ю': (898, 424), '425ю': (854, 459), '423ю': (819, 491),
                  '421ю': (789, 531), '419ю': (762, 577), '417ю': (700, 689), '417аю': (717, 674),
                  '416аю': (169, 834), '416ю': (235, 834), '418ю': (348, 834), '420ю': (437, 834),
                  '422ю': (531, 834), '424ю': (671, 834),
                  '411ю': (402, 794), '413ю': (485, 794), '415ю': (573, 794),
                  '404ю': (102, 253), '408ю': (119, 429), '410ю': (123, 489), '412ю': (130, 578),
                  '403ю': (165, 388), '405ю': (169, 438), '407ю': (171, 621), '409ю': (174, 668),
                  '437': (1160, 382)},
        }
        for lid, rooms in expected.items():
            for name, (x, y) in rooms.items():
                nid = f'p:{lid}:{name}'
                self.assertIn(nid, self.nodes)
                exp = [round(x * S[lid], 1), round(y * S[lid], 1)]
                self.assertAlmostEqual(self.nodes[nid]['point'][0], exp[0], delta=0.2, msg=nid)
                self.assertAlmostEqual(self.nodes[nid]['point'][1], exp[1], delta=0.2, msg=nid)

    def test_arc_centers_match_interiors_121(self):
        p = os.path.join(ROOT, 'navigator', 'public', 'interiors', '121.json')
        with open(p, encoding='utf-8') as f:
            d = json.load(f)
        by = {r['name']: r['center'] for r in d['rooms'] if r.get('name')}
        for nm in ('419ю', '421ю', '423ю', '425ю', '427ю', '429ю'):
            nid = f'p:121:{nm}'
            self.assertEqual(self.nodes[nid]['center'], [round(by[nm][0], 1), round(by[nm][1], 1)], nid)

    def test_433_two_entrances_no_through_room(self):
        nid = 'p:78:433'
        inc = self.adj[nid]
        self.assertEqual(len(inc), 2, '433 must have both west and east entrance edges')
        xs = sorted((self.nodes[e['a'] if e['b'] == nid else e['b']]['point'][0] / S[78]) for e in inc)
        self.assertAlmostEqual(xs[0], 430.0, delta=0.5)
        self.assertAlmostEqual(xs[1], 729.0, delta=0.5)
        self.assertTrue(self.nodes[nid].get('note'))
        self.assertTrue(any(e.get('note') for e in inc))
        # second (east) entrance carries its own doorPoint in sheet px; global room point stays west
        east = next(e for e in inc if (e['a'] if e['b'] == nid else e['b']) == 'j:78:c729')
        self.assertIn('doorPoint', east, 'east edge of 433 must have doorPoint')
        exp_east = [round(729.0 * S[78], 1), round(348.8 * S[78], 1)]
        self.assertAlmostEqual(east['doorPoint'][0], exp_east[0], delta=0.2)
        self.assertAlmostEqual(east['doorPoint'][1], exp_east[1], delta=0.2)
        self.assertNotEqual(east['doorPoint'], self.nodes[nid]['point'])
        exp_west = [round(430.0 * S[78], 1), round(348.8 * S[78], 1)]
        self.assertAlmostEqual(self.nodes[nid]['point'][0], exp_west[0], delta=0.2)
        self.assertAlmostEqual(self.nodes[nid]['point'][1], exp_west[1], delta=0.2)
        # the east edge geometry goes from corridor junction to eastern threshold, not across the room
        self.assertEqual(self.wall_hits(78, self.nodes['j:78:c729']['point'], east['doorPoint']), 0)
        # corridor side remains connected without going through room 433
        p = self.path('j:78:c430', 'j:78:c729', allow_rooms=False)
        self.assertTrue(p and nid not in p)
        p2 = self.path('p:78:435', 'p:78:433а', allow_rooms=False)
        self.assertTrue(p2 and 'p:78:433' not in p2)

    def test_direct_route_433_420_west_landing_no_stair_loop(self):
        p = self.path('p:78:433', 'p:103:420', allow_rooms=False)
        self.assertIsNotNone(p)
        self.assertEqual(len(p), len(set(p)), 'route must not loop')
        self.assertIn('j:78:c729', p, '433 east door must be chosen for 433 -> 420')
        self.assertNotIn('s:103:arc', p, 'west landing route must not use stair vertex as transit')
        i = p.index('j:103:seam')
        self.assertEqual(p[i:i + 4], ['j:103:seam', 'j:103:land', 'j:103:west_pass', 'j:103:wcorr'])
        # direct seam -> corridor subpath is the straight landing chain, not via the stair
        self.assertEqual(self.path('j:103:seam', 'j:103:wcorr', allow_rooms=False),
                         ['j:103:seam', 'j:103:land', 'j:103:west_pass', 'j:103:wcorr'])
        # reverse route is exactly symmetric
        rev = self.path('p:103:420', 'p:78:433', allow_rooms=False)
        self.assertEqual(rev, list(reversed(p)))
        # stair remains a connected side branch, 431a entrance stays attached to the landing
        self.assertTrue(self.edge_between('j:103:land', 's:103:arc'))
        self.assertTrue(self.edge_between('j:103:land431a', 'p:103:431а'))
        self.assertTrue(self.edge_between('j:103:land', 'j:103:land431a'))

    @staticmethod
    def dist_point_seg(px, py, ax, ay, bx, by):
        dx, dy = bx - ax, by - ay
        l2 = dx * dx + dy * dy
        if l2 < 1e-12:
            return math.hypot(px - ax, py - ay)
        t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / l2))
        return math.hypot(px - (ax + t * dx), py - (ay + t * dy))

    def test_103_hall41_route_doors_and_no_417_transit(self):
        def px103(x, y):
            return [round(x * S[103], 1), round(y * S[103], 1)]

        # old erroneous junction inside 417 is gone
        self.assertNotIn('j:103:s1078', self.nodes)
        # s990 -> stair B: hall 41 left of diagonal/pillar, then opening at x≈1076, not through 417
        p = self.path('j:103:s990', 's:103:stairB', allow_rooms=False)
        self.assertIsNotNone(p)
        self.assertEqual(len(p), len(set(p)), 'route must not loop')
        i = p.index('j:103:s990')
        self.assertEqual(p[i:i + 5], ['j:103:s990', 'j:103:hall41_s', 'j:103:hall41_n',
                                      'j:103:passB', 'j:103:g755'])
        self.assertNotIn('p:103:417', p)
        rev = self.path('s:103:stairB', 'j:103:s990', allow_rooms=False)
        self.assertEqual(rev, list(reversed(p)))
        # key coordinates in 1220 frame and pillar bypass on hall41_s -> hall41_n
        for nid, exp in [('j:103:hall41_s', (1013, 854)), ('j:103:hall41_n', (1076, 786)),
                         ('j:103:passB', (1076, 765))]:
            x, y = [v / S[103] for v in self.nodes[nid]['point']]
            self.assertAlmostEqual(x, exp[0], delta=0.3, msg=nid)
            self.assertAlmostEqual(y, exp[1], delta=0.3, msg=nid)
        ax, ay = [v / S[103] for v in self.nodes['j:103:hall41_s']['point']]
        bx, by = [v / S[103] for v in self.nodes['j:103:hall41_n']['point']]
        for cx, cy in ((1014.2, 837.4), (1055.0, 838.0)):
            self.assertGreater(self.dist_point_seg(cx, cy, ax, ay, bx, by), 8.0, 'pillar not bypassed')
        # confirmed frameless opening in the double lines between halls at B (jambs x≈1064..1087)
        self.assertIn('без среднего штриха', self.nodes['j:103:passB'].get('note', ''))
        px_pass = self.nodes['j:103:passB']['point'][0] / S[103]
        self.assertTrue(1064.0 <= px_pass <= 1087.0)
        # no junction/stairs/lift or edge segment enters room 417 polygon from final interiors/103.json
        with open(os.path.join(ROOT, 'navigator', 'public', 'interiors', '103.json'), encoding='utf-8') as f:
            poly417 = next(r['polygon'] for r in json.load(f)['rooms'] if r.get('name') == '417')
        for n in self.nodes.values():
            if n['sheet'] != 103:
                continue
            if n['kind'] == 'room' and n['label'] == '417':
                continue
            self.assertFalse(point_in_poly(n['point'][0], n['point'][1], poly417), f'{n["id"]} inside 417')
        for e in self.edges:
            if e['kind'] != 'walk':
                continue
            a, b = self.nodes[e['a']], self.nodes[e['b']]
            if a['sheet'] != 103 or b['sheet'] != 103:
                continue
            pts = [a['point']] + e.get('via', []) + [e.get('doorPoint') or b['point']]
            for u, v in zip(pts, pts[1:]):
                steps = max(4, int(math.hypot(v[0] - u[0], v[1] - u[1]) / 2.0))
                for k in range(steps + 1):
                    t = k / steps
                    if t < 0.03 or t > 0.97:
                        continue
                    x = u[0] + (v[0] - u[0]) * t
                    y = u[1] + (v[1] - u[1]) * t
                    self.assertFalse(point_in_poly(x, y, poly417),
                                     f'edge {e["a"]}->{e["b"]} enters room 417')
        # 417: two entrances on the diagonal, one vertex; both from hall 41 outer side
        inc417 = self.adj['p:103:417']
        self.assertEqual(len(inc417), 2)
        self.assertEqual(len(self.edge_between('p:103:417', 'j:103:hall41_s')), 1)
        e_up = self.edge_between('j:103:hall41_n', 'p:103:417')
        self.assertEqual(len(e_up), 1)
        self.assertIn('doorPoint', e_up[0])
        exp_low = px103(1034.42, 855.0)
        exp_up = px103(1078.0, 811.63)
        self.assertAlmostEqual(self.nodes['p:103:417']['point'][0], exp_low[0], delta=0.2)
        self.assertAlmostEqual(self.nodes['p:103:417']['point'][1], exp_low[1], delta=0.2)
        self.assertAlmostEqual(e_up[0]['doorPoint'][0], exp_up[0], delta=0.2)
        self.assertAlmostEqual(e_up[0]['doorPoint'][1], exp_up[1], delta=0.2)
        p417 = self.path('j:103:s990', 'p:103:417', allow_rooms=False)
        self.assertEqual(p417, ['j:103:s990', 'j:103:hall41_s', 'p:103:417'])
        # visible doors connected: 407, 408, 411, 413, 415, 417
        for nm, (x, y) in [('407', (1097, 579.5)), ('411', (1097, 669.5)), ('413', (1097, 729)),
                           ('415', (1097, 781)), ('417', (1034.42, 855.0))]:
            nid = f'p:103:{nm}'
            self.assertEqual(self.nodes[nid]['access'], 'door', nid)
            self.assertGreaterEqual(len(self.adj[nid]), 1, nid)
            exp = px103(x, y)
            self.assertAlmostEqual(self.nodes[nid]['point'][0], exp[0], delta=0.2, msg=nid)
            self.assertAlmostEqual(self.nodes[nid]['point'][1], exp[1], delta=0.2, msg=nid)
        self.assertEqual(self.nodes['p:103:408']['access'], 'door')
        self.assertGreaterEqual(len(self.adj['p:103:408']), 2)

    def test_nested_entrances_through_parent_no_wall_crossing(self):
        nested = {'p:78:440.1': 'p:78:440', 'p:78:438.1': 'p:78:438', 'p:78:436.1': 'p:78:436',
                  'p:78:431.1': 'p:78:431', 'p:78:431.2': 'p:78:431'}
        corridor_door = {'p:78:440': (262, 234.8), 'p:78:438': (387, 234.8), 'p:78:436': (837, 234.8),
                         'p:78:431': (1100, 348.8)}
        for child, parent in nested.items():
            es = self.edge_between(child, parent)
            self.assertEqual(len(es), 1, (child, parent))
            exp = [round(corridor_door[parent][0] * S[78], 1), round(corridor_door[parent][1] * S[78], 1)]
            self.assertAlmostEqual(self.nodes[parent]['point'][0], exp[0], delta=0.2, msg=parent)
            self.assertAlmostEqual(self.nodes[parent]['point'][1], exp[1], delta=0.2, msg=parent)
            self.assertEqual(self.wall_hits(78, self.nodes[parent]['point'], self.nodes[child]['point']), 0,
                             f'{parent} -> {child} crosses a wall')
        # 440.1: parent entrance is the corridor door of 440, not a straight wall jump from corridor
        self.assertNotIn('p:78:440.1', [e['b'] if e['a'] == 'j:78:c262' else e['a'] for e in self.adj['j:78:c262']])

    def test_121_corridor_centerline_and_bidirectional_around_437(self):
        chain = ['j:121:seam', 'j:121:lcorr', 'j:121:land_e', 'j:121:arc_gap', 'j:121:corr_e',
                 'j:121:corr_mid', 'j:121:arc_429', 'j:121:arc_427', 'j:121:arc_425',
                 'j:121:arc_423', 'j:121:arc_421', 'j:121:arc_419', 'j:121:arc_t1',
                 'j:121:arc_t2', 'j:121:arc_tamb', 'j:121:tambour']
        for nid in chain:
            self.assertIn(nid, self.nodes)
            x, y = self.nodes[nid]['point']
            walls, _, w, h = self.walls(121)
            self.assertFalse(any(point_in_poly(x, y, poly) for poly in walls), f'{nid} is on a wall')
        for a, b in zip(chain, chain[1:]):
            self.assertEqual(self.wall_hits(121, self.nodes[a]['point'], self.nodes[b]['point']), 0,
                             f'{a} -> {b} crosses a wall')
        fwd = self.path('p:78:433', 'p:121:427ю', allow_rooms=False)
        rev = self.path('p:121:427ю', 'p:78:433', allow_rooms=False)
        self.assertTrue(fwd and rev)
        for nid in ('j:121:lcorr', 'j:121:arc_gap', 'j:121:corr_e', 'j:121:arc_429', 'j:121:arc_427'):
            self.assertIn(nid, fwd, f'forward route misses {nid}')
            self.assertIn(nid, rev, f'reverse route misses {nid}')
        self.assertEqual(fwd, list(reversed(rev)))

    def test_seams_match_composites(self):
        comp = json.load(open(os.path.join(ROOT, 'navigator', 'public', 'data', 'composites.json'), encoding='utf-8'))
        c9104 = next(c for c in comp['composites'] if c['id'] == 9104)
        parts = {p['role']: p for p in c9104['parts']}

        def to_comp(lid, pt):
            if lid == 121:
                p = parts['south']; return [pt[0] * p['scale'] + p['offset'][0], pt[1] * p['scale'] + p['offset'][1]]
            if lid == 78:
                p = parts['tower']; return [pt[0] * p['scale'] + p['offset'][0], pt[1] * p['scale'] + p['offset'][1]]
            if lid == 103:
                p = parts['north']; return [pt[0] * p['scale'] + p['offset'][0], pt[1] * p['scale'] + p['offset'][1]]
            raise KeyError(lid)

        seams = [e for e in self.edges if e['kind'] == 'seam']
        self.assertEqual(len(seams), 2)
        for e in seams:
            a, b = self.nodes[e['a']], self.nodes[e['b']]
            pa, pb = to_comp(a['sheet'], a['point']), to_comp(b['sheet'], b['point'])
            self.assertLess(math.hypot(pa[0] - pb[0], pa[1] - pb[1]), 2.0, (e, pa, pb))
            self.assertTrue({a['sheet'], b['sheet']} in ({78, 121}, {78, 103}))

    def test_reverse_routes_and_connectivity(self):
        pairs = [
            ('p:78:433', 'p:121:427ю'), ('p:103:420', 'p:121:420ю'),
            ('p:121:427ю', 'p:78:433'), ('p:121:420ю', 'p:103:420'),
            ('p:103:432', 'p:103:420'), ('p:121:429ю', 'p:121:417ю'),
            ('p:121:417аю', 'p:121:417ю'), ('p:78:433а', 'p:103:416А'),
            ('p:78:431', 'p:78:431.2'), ('p:78:440', 'p:78:440.1'),
            ('p:121:437', 'p:78:434'), ('p:103:409', 'p:103:400'),
            ('p:121:415ю', 'p:121:426.1ю'),
        ]
        for a, b in pairs:
            p1 = self.path(a, b, allow_rooms=False)
            p2 = self.path(b, a, allow_rooms=False)
            self.assertTrue(p1 and p2, f'no route {a} -> {b}')
            # every intermediate node must not be a room
            for nid in p1[1:-1]:
                self.assertNotEqual(self.nodes[nid]['kind'], 'room', f'room {nid} used as transit in {a}->{b}')
            # seam path must include exactly the right seams for cross-wing pairs
            if self.nodes[a]['sheet'] != self.nodes[b]['sheet']:
                kinds = []
                for u, v in zip(p1, p1[1:]):
                    es = self.edge_between(u, v)
                    kinds.append(es[0]['kind'])
                self.assertIn('seam', kinds, (a, b, p1))
        # all door rooms reachable from their own sheet seam; nested rooms (entered through
        # their parent room, confirmed by note) are checked with room transit allowed.
        NESTED = {'p:78:440.1': 'p:78:440', 'p:78:438.1': 'p:78:438', 'p:78:436.1': 'p:78:436',
                  'p:78:431.1': 'p:78:431', 'p:78:431.2': 'p:78:431'}
        for nid, parent in NESTED.items():
            self.assertIn('вход', self.nodes[nid].get('note', '').lower(), nid)
            self.assertTrue(self.path(nid, parent, allow_rooms=True), nid)
        for lid, seam in ((78, 'j:78:seam_w'), (103, 'j:103:seam'), (121, 'j:121:seam')):
            for n in self.nodes.values():
                if n['sheet'] == lid and n['kind'] == 'room' and n.get('access') == 'door':
                    if n['id'] in NESTED:
                        continue
                    self.assertIsNotNone(self.path(seam, n['id'], allow_rooms=False), n['id'])

    def test_stairs_lifts_halls_present(self):
        for nid in ('s:78:main', 's:121:arc', 's:103:arc', 's:103:stairB', 's:103:stairV',
                    's:121:sw', 's:121:se', 'l:78:lift_w', 'l:78:lift_e', 'l:103:lift', 'l:121:lift'):
            self.assertIn(nid, self.nodes)
            self.assertGreaterEqual(len(self.adj.get(nid, [])), 1, nid)

    def _neighbors(self, nid):
        return sorted({e['b'] if e['a'] == nid else e['a'] for e in self.adj.get(nid, [])})

    def test_accepted_points_121_stair_B_and_lift(self):
        # Б на 121: клетка [772.2,2585.2], единственный выход в коридор слева через порог [680,2584]
        # к вкличенному в v745→v795 узлу [535,2584]; лифт [864,2615] через hall_sw [814,2615], без туалета.
        self.assertEqual(self.nodes['s:121:sw']['point'], [772.2, 2585.2])
        self.assertEqual(self.nodes['j:121:v770']['point'], [535.0, 2584.0])
        self.assertEqual(self.nodes['j:121:hall_sw']['point'], [814.0, 2615.0])
        self.assertEqual(self.nodes['l:121:lift']['point'], [864.0, 2615.0])
        self.assertNotIn('j:121:hall_mid', self.nodes)
        self.assertEqual(self._neighbors('j:121:v770'), ['j:121:v745', 'j:121:v795', 's:121:sw'])
        self.assertEqual(self._neighbors('s:121:sw'), ['j:121:hall_sw', 'j:121:v770'])
        self.assertEqual(self._neighbors('j:121:hall_sw'), ['l:121:lift', 's:121:sw'])
        self.assertEqual(self._neighbors('l:121:lift'), ['j:121:hall_sw'])
        eb = self.edge_between('s:121:sw', 'j:121:v770')
        self.assertEqual(len(eb), 1)
        self.assertEqual(eb[0]['kind'], 'walk')
        self.assertEqual(eb[0]['via'], [[680.0, 2584.0]])
        self.assertEqual(self.edge_between('j:121:v745', 'j:121:v795'), [], 'прямой v745→v795 снят')
        self.assertEqual(self.edge_between('s:121:sw', 'j:121:hall_sw')[0]['kind'], 'walk')
        self.assertEqual(self.edge_between('j:121:hall_sw', 'l:121:lift')[0]['kind'], 'walk')
        # мнимые выходы сквозь южную стену/санузел и старые узлы удалены
        for b in ('j:121:b235', 'j:121:b300', 'j:121:v795'):
            for hall in ('j:121:hall_mid', 'j:121:hall_sw'):
                if hall in self.nodes:
                    self.assertEqual(self.edge_between(hall, b), [], (hall, b))
        self.assertEqual(self.edge_between('j:121:v795', 'j:121:b175')[0]['kind'], 'walk')
        # вертикалей лифта нет
        self.assertFalse(any(e['kind'] == 'lift' for e in self.edges))
        # путь от низа галереи к клетке идёт через v795→v770 и порог
        p = self.path('j:121:b175', 's:121:sw', allow_rooms=False)
        self.assertIsNotNone(p)
        self.assertEqual(p, ['j:121:b175', 'j:121:v795', 'j:121:v770', 's:121:sw'])

    def test_accepted_points_103_stair_V_section43(self):
        # В на 103: площадка [1616,2770], порог [1616,2809], ось [1616,2870.6] в s452→s490 (сечение №43 открыто)
        self.assertEqual(self.nodes['s:103:stairV']['point'], [1616.0, 2770.0])
        self.assertEqual(self.nodes['j:103:s481']['point'], [1616.0, 2870.6])
        self.assertEqual(self._neighbors('s:103:stairV'), ['j:103:s481'])
        self.assertEqual(self._neighbors('j:103:s481'), ['j:103:s452', 'j:103:s490', 's:103:stairV'])
        ev = self.edge_between('s:103:stairV', 'j:103:s481')
        self.assertEqual(len(ev), 1)
        self.assertEqual(ev[0]['kind'], 'walk')
        self.assertEqual(ev[0]['via'], [[1616.0, 2809.0]])
        self.assertEqual(self.edge_between('j:103:s452', 'j:103:s490'), [], 'прямое s452→s490 заменено вставкой s481')
        self.assertEqual(self.edge_between('s:103:stairV', 'j:103:s490'), [], 'старый тупик мимо пути снят')
        for a, b in (('j:103:s452', 'j:103:s481'), ('j:103:s481', 'j:103:s490')):
            e = self.edge_between(a, b)
            self.assertEqual(len(e), 1)
            self.assertEqual(e[0]['kind'], 'walk')
        # цепочка южной галереи и подход от дуги к лестнице В не разорваны
        p = self.path('j:103:arc_exit', 's:103:stairV', allow_rooms=False)
        self.assertIsNotNone(p)
        self.assertEqual(p, ['j:103:arc_exit', 'j:103:s452', 'j:103:s481', 's:103:stairV'])
        self.assertIsNotNone(self.path('s:103:stairV', 'j:103:s990', allow_rooms=False))

    def test_idempotent_rebuild(self):
        before = open(NET_PATH, 'rb').read()
        r = subprocess.run([sys.executable, BUILD], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        after = open(NET_PATH, 'rb').read()
        self.assertEqual(before, after, 'build_guk.py is not idempotent')

    def test_overlays_exist(self):
        for lid in (78, 103, 121):
            p = os.path.join(OVERLAY_DIR, f'overlay_{lid}.png')
            self.assertTrue(os.path.exists(p) and os.path.getsize(p) > 50000, p)


if __name__ == '__main__':
    unittest.main()
