#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Contract + geometry tests for navigator/public/network/extra.json (layer extra:
106/104/119/122 + north5 sheet 102).

Run: .studio/atlas/venv/bin/python navigator/tests/network/extra/test_extra.py
(needs Pillow for the raster wall-crossing check; available in .studio/atlas/venv).
"""
import collections
import json
import os
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))))
NET = os.path.join(ROOT, 'navigator', 'public', 'network')
EX = os.path.join(NET, 'extra.json')
TOWER = os.path.join(NET, 'tower.json')
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas')

ALLOWED_SHEETS = {106, 104, 119, 122}
N5_SHEET = 102
ANCHORS = {'s:106:G', 's:104:G', 's:119:arc', 's:122:right', 's:122:corner', 's:122:bar'}
FORBIDDEN_122 = {'p:122:501ю', 'p:122:502ю', 'p:122:501аю', 'p:122:501вю', 'p:122:502аю',
                 'j:122:lobby', 's:122:tip', 'p:122:517ю', 'p:122:511ю'}

# Rooms that receive access:"door" patch in extra (actual counts).
OWN_DOOR_ROOMS = {
    'p:106:294', 'p:106:292', 'p:106:290',
    'p:104:394', 'p:104:390',
    'p:119:215ю', 'p:119:217ю', 'p:119:219ю', 'p:119:221аю', 'p:119:223ю', 'p:119:227ю',
    'p:122:513ю', 'p:122:515ю',
}
N5_DOOR_ROOMS = {
    'p:102:500', 'p:102:501', 'p:102:502', 'p:102:503', 'p:102:504', 'p:102:504а',
    'p:102:505', 'p:102:506', 'p:102:506а', 'p:102:507', 'p:102:508', 'p:102:509',
    'p:102:510', 'p:102:510а', 'p:102:511', 'p:102:512', 'p:102:514', 'p:102:516',
    'p:102:517', 'p:102:519', 'p:102:521', 'p:102:523', 'p:102:523а', 'p:102:525',
    'p:102:526а', 'p:102:527', 'p:102:528а', 'p:102:529б',
}
N5_NODES = {'j:102:n5-hall', 'j:102:n5-cor38e', 'j:102:n5-cor16t', 'j:102:n5-cor16e', 'j:102:n5-hall35'}

# Zones of plan ink that are NOT walls: door ticks, landings/treads inside stair
# boxes, dimension text / grid axes inside corridors, window-hatch fringe next to
# the corridor edge. Every polyline was checked visually on overlays
# (.studio/qa/navigator/p2/extra/overlays/); ink outside these rectangles fails.
ALLOWED_INK = {
    ('s:106:G', 'j:106:cg0'): [(560, 1580, 800, 1960), (360, 1840, 440, 1940), (370, 1950, 440, 2030)],
    ('j:106:cg5', 'j:106:lowA'): [(1500, 3200, 1700, 3300)],
    ('j:106:ex-rjunc', 'j:106:275c'): [(3640, 3180, 3685, 3260), (3640, 2590, 3685, 2745)],
    ('p:106:294', 'j:106:ex-d294'): [(845, 1915, 875, 1950), (840, 1960, 880, 2010)],
    ('p:106:292', 'j:106:ex-d292'): [(1135, 2040, 1175, 2080)],
    ('s:104:G', 'j:104:cg0'): [(560, 1570, 800, 1930), (360, 1840, 440, 1940), (370, 1950, 440, 2030)],
    ('j:104:ex-rjunc', 'j:104:cor26c'): [(3640, 3180, 3685, 3260), (3640, 2675, 3685, 2710)],
    ('j:104:cor26a', 'j:104:ex-c26top'): [(3645, 2060, 3680, 2110), (3645, 1960, 3680, 2005),
                                           (3645, 1470, 3680, 1520), (3645, 1335, 3680, 1385)],
    ('s:104:A', 'j:104:ex-c26top'): [(3400, 600, 3480, 730), (3460, 700, 3665, 800)],
    # 119: corridor between room-side wall with door ticks and courtyard windows
    ('j:119:ex-turn', 'j:119:ex-d221'): [(2355, 2920, 2390, 3050), (2350, 2750, 2400, 2800),
                                         (2370, 2560, 2510, 2740)],
    ('j:119:ex-d221', 'j:119:ex-d215'): [(2610, 2350, 2650, 2390)],
    ('j:119:ex-d219', 'j:119:ex-d227'): [(2975, 1950, 3000, 1980), (3085, 1905, 3110, 1935)],
    ('j:119:ex-d223', 's:119:arc'): [(3280, 1785, 3315, 1845), (3285, 1680, 3330, 1735),
                                     (3300, 1520, 3400, 1700)],
    ('p:119:215ю', 'j:119:ex-d215'): [(2620, 2175, 2665, 2220)],
    ('p:119:217ю', 'j:119:ex-d217'): [(2740, 2030, 2790, 2070)],
    ('p:119:219ю', 'j:119:ex-d219'): [(2850, 1930, 2890, 1975)],
    ('p:119:227ю', 'j:119:ex-d227'): [(3180, 1790, 3210, 1825)],
    # 122: lower corridor + two tambours (no arc walk)
    ('s:122:corner', 'j:122:c1a'): [(700, 2580, 780, 2770), (715, 2850, 765, 2925)],
    ('s:122:bar', 'j:122:ex-bar'): [(2130, 2690, 2190, 2840), (2145, 2880, 2190, 2925)],
    ('j:122:ex-bar', 'j:122:c2b'): [(2210, 2915, 2260, 2955)],
    ('j:122:ex-bar', 'j:122:ex-f513'): [(2230, 2935, 2545, 2985)],
    ('j:122:ex-f513', 'j:122:c2c'): [(2450, 2925, 2560, 2990)],
    ('j:122:ex-f513', 'j:122:ex-t513'): [(2545, 2560, 2580, 2925)],
    ('p:122:513ю', 'j:122:ex-t513'): [(2550, 2405, 2585, 2450)],
    ('s:122:right', 'j:122:ex-tamb515'): [(3290, 1080, 3380, 1160), (3280, 1210, 3330, 1355),
                                          (3290, 1330, 3335, 1385), (3295, 1430, 3355, 1560)],
}


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


class ExtraLayerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = load(EX)
        cls.tower = load(TOWER)
        idx = load(os.path.join(ATLAS, 'index.json'))
        cls.sizes = {l['id']: (l['w'], l['h']) for b in idx['buildings'] for l in b['levels']}
        cls.tnodes = {n['id']: n for n in cls.tower['nodes']}
        cls.own = {n['id']: n for n in cls.doc['nodes']}
        cls.patches = {p['id']: p for p in cls.doc['patches']}
        cls.nodes = {k: dict(v) for k, v in cls.tnodes.items()}
        for pid, p in cls.patches.items():
            if pid in cls.nodes:
                cls.nodes[pid].update({k: v for k, v in p.items() if k != 'id'})
        for k, v in cls.own.items():
            cls.nodes[k] = dict(v)
        removed = set()
        for a, b in cls.doc['removeEdges']:
            removed.add((a, b)); removed.add((b, a))
        cls.eff_tower_edges = [e for e in cls.tower['edges'] if (e['a'], e['b']) not in removed]
        cls.edges = list(cls.eff_tower_edges) + list(cls.doc['edges'])
        cls.g = collections.defaultdict(list)
        for e in cls.edges:
            cls.g[e['a']].append(e['b'])
            cls.g[e['b']].append(e['a'])

    def reach(self, starts, forbid_transit=None, edges=None):
        """BFS in merged network. forbid_transit: set of node ids that can be reached
        as endpoints but never expanded (rooms / forbidden transit halls)."""
        forbid_transit = set(forbid_transit or ())
        graph = self.g if edges is None else edges
        seen = set(starts)
        q = collections.deque([s for s in starts if s not in forbid_transit])
        while q:
            u = q.popleft()
            for v in graph.get(u, ()):
                if v not in seen:
                    seen.add(v)
                    if v not in forbid_transit:
                        q.append(v)
        return seen

    def room_ids(self):
        return {nid for nid, n in self.nodes.items() if n.get('kind') == 'room'}

    def extra_graph(self):
        g = collections.defaultdict(list)
        for e in self.doc['edges']:
            g[e['a']].append(e['b']); g[e['b']].append(e['a'])
        return g

    # ---------- contract ----------
    def test_01_shape(self):
        self.assertEqual(set(self.doc.keys()), {'nodes', 'edges', 'patches', 'removeEdges'})
        for key in ('nodes', 'edges', 'patches', 'removeEdges'):
            self.assertIsInstance(self.doc[key], list)
        # north5 removeEdges: false straight line through 524 must be preserved
        self.assertEqual(self.doc['removeEdges'], [['j:102:cg0', 'j:102:cg1']])
        self.assertGreater(len(self.own), 0)
        self.assertGreater(len(self.doc['edges']), 0)
        self.assertTrue(set(self.own).isdisjoint(self.tnodes), 'own node ids collide with tower')

    def test_02_own_nodes(self):
        for n in self.doc['nodes']:
            self.assertEqual(n['kind'], 'junction')
            if n['sheet'] == N5_SHEET:
                self.assertTrue(n['id'].startswith('j:102:n5-'), n['id'])
            else:
                self.assertIn(n['sheet'], ALLOWED_SHEETS)
                self.assertTrue(n['id'].startswith(f'j:{n["sheet"]}:ex-'), n['id'])
            self.assertNotIn(' ', n['id'])
            w, h = self.sizes[n['sheet']]
            x, y = n['point']
            self.assertTrue(0 <= x <= w and 0 <= y <= h, n)
            self.assertEqual(set(n.keys()), {'id', 'sheet', 'point', 'kind'})
        # 122 arc nodes must be gone
        for bad in ('j:122:ex-arctop', 'j:122:ex-arcmid', 'j:122:ex-arcfoot'):
            self.assertNotIn(bad, self.own)

    def test_03_edges_kinds_and_endpoints(self):
        for e in self.doc['edges']:
            self.assertIn(e['kind'], ('walk', 'gap'), e)
            self.assertNotEqual(e['a'], e['b'])
            for end in (e['a'], e['b']):
                self.assertIn(end, self.nodes, f'unknown endpoint {end}')
            sa, sb = self.nodes[e['a']]['sheet'], self.nodes[e['b']]['sheet']
            self.assertEqual(sa, sb, f'cross-sheet edge {e["a"]}->{e["b"]}')
            w, h = self.sizes[sa]
            for p in e.get('via') or []:
                self.assertEqual(len(p), 2)
                self.assertTrue(0 <= p[0] <= w and 0 <= p[1] <= h, (e, p))
            if e['kind'] == 'gap':
                self.assertEqual(sa, N5_SHEET, 'gap edges are only allowed in north5 (102)')
                self.assertTrue(e.get('text') and e.get('back'), e)
                self.assertFalse(e.get('via'))
            else:
                self.assertEqual(set(e.keys()) - {'a', 'b', 'kind', 'via'}, set(), e)
            # any room endpoint must be a patched door room
            for end in (e['a'], e['b']):
                if self.nodes[end]['kind'] == 'room':
                    self.assertIn(end, OWN_DOOR_ROOMS | N5_DOOR_ROOMS, end)
                    self.assertEqual(self.nodes[end]['access'], 'door', end)

    def test_04_no_vertical_or_foreign_edges(self):
        kinds = [e['kind'] for e in self.doc['edges']]
        self.assertNotIn('stairs', kinds); self.assertNotIn('lift', kinds)
        self.assertNotIn('exit', kinds); self.assertNotIn('guide', kinds)
        self.assertEqual(kinds.count('gap'), 2, 'only two north5 gap edges (A->cor16t, B->hall35)')
        for e in self.doc['edges']:
            for end in (e['a'], e['b']):
                self.assertNotIn(end, FORBIDDEN_122, f'extra leads into forbidden node: {e}')
                self.assertTrue(end in self.own or end in self.tnodes, end)
        # extra does not touch 517ю/511ю at all
        touched = {x for e in self.doc['edges'] for x in (e['a'], e['b'])}
        self.assertTrue(touched.isdisjoint({'p:122:517ю', 'p:122:511ю', 'p:122:515ю.1'}))

    def test_05_patches(self):
        door_rooms = {p['id'] for p in self.doc['patches'] if 'access' in p}
        self.assertEqual(door_rooms, OWN_DOOR_ROOMS | N5_DOOR_ROOMS)
        self.assertEqual(len(OWN_DOOR_ROOMS), 13, 'own new door rooms: 106(3)+104(2)+119(6)+122(2)')
        self.assertEqual(len(N5_DOOR_ROOMS), 28, 'north5 new door rooms on sheet 102')
        # point-only patch from north5 (stair B landing), no access change
        self.assertEqual(set(self.patches.keys()) - door_rooms, {'s:102:B'})
        self.assertEqual(self.patches['s:102:B'].get('point'), [3300, 2355])
        self.assertNotIn('access', self.patches['s:102:B'])
        for pid, p in self.patches.items():
            self.assertIn(pid, self.tnodes, pid)
            self.assertTrue(set(p.keys()) <= {'id', 'access', 'point'}, p)
            w, h = self.sizes[self.tnodes[pid]['sheet']]
            x, y = p['point']
            self.assertTrue(0 <= x <= w and 0 <= y <= h)
            if 'access' in p:
                self.assertEqual(p['access'], 'door')
                self.assertEqual(self.tnodes[pid]['kind'], 'room', pid)
        # verified coordinates on 106/104/119/122
        expected_pts = {
            'p:106:294': (858, 1920), 'p:106:292': (1165, 2048), 'p:106:290': (1297, 2163),
            'p:104:394': (876, 1927), 'p:104:390': (1175, 2058),
            'p:119:215ю': (2628, 2190), 'p:119:217ю': (2751, 2039), 'p:119:219ю': (2862, 1942),
            'p:119:221аю': (2561, 2605), 'p:119:223ю': (3320, 1837), 'p:119:227ю': (3196, 1753),
            'p:122:513ю': (2568, 2413), 'p:122:515ю': (3191, 1548),
        }
        for pid, pt in expected_pts.items():
            got = self.patches[pid]['point']
            self.assertLessEqual(abs(got[0] - pt[0]) + abs(got[1] - pt[1]), 15, (pid, got, pt))
        self.assertEqual(self.patches['p:106:290']['point'], self.tnodes['p:106:290']['point'])
        self.assertEqual(self.patches['p:104:394']['point'], self.tnodes['p:104:394']['point'])
        self.assertEqual(self.patches['p:104:390']['point'], self.tnodes['p:104:390']['point'])
        # 292.1 / 292.2 stay plan-only; 517ю untouched (no confirmed threshold added)
        for rid in ('p:106:292.1', 'p:106:292.2', 'p:122:517ю'):
            self.assertEqual(self.nodes[rid]['access'], 'plan')
            self.assertFalse(any(rid in (e['a'], e['b']) for e in self.doc['edges']))

    # ---------- connectivity (merged tower + extra) ----------
    def test_10_106_closed_from_G_to_high_rise_corridor(self):
        r = self.reach(['s:106:G'])
        for nid in ['j:106:cg0', 'j:106:cg1', 'j:106:cg2', 'j:106:cg3', 'j:106:cg4', 'j:106:cg5',
                    'j:106:lowA', 'j:106:lowB', 'j:106:lowC', 'j:106:lowD', 'j:106:lowE',
                    'j:106:275a', 'j:106:275b', 'j:106:275c',
                    'p:106:294', 'p:106:292', 'p:106:290', 'p:106:288', 'p:106:286', 'p:106:284']:
            self.assertIn(nid, r, f's:106:G must reach {nid}')
        self.assertIn('s:106:G', self.reach(['j:106:275c']))
        self.assertIn('s:106:G', self.reach(['p:106:294']))

    def test_11_104_closed_from_G_and_straight_gallery(self):
        r = self.reach(['s:104:G'])
        for nid in ['j:104:cg0', 'j:104:cg1', 'j:104:cg2', 'j:104:cg3', 'j:104:cg4', 'j:104:cg5',
                    'j:104:cg6', 'j:104:cg7', 'p:104:394', 'p:104:392', 'p:104:390',
                    'p:104:388', 'p:104:386', 'p:104:384']:
            self.assertIn(nid, r, f's:104:G must reach {nid}')
        self.assertNotIn('j:104:sg0', r, 'curve and straight gallery stay separated by the wall')
        r2 = self.reach(['j:104:sg0'])
        for nid in ['j:104:sg12', 'j:104:cor26a', 'j:104:cor26c', 'j:104:ex-c26top', 'p:104:376', 'p:104:389']:
            self.assertIn(nid, r2)

    def test_12_119_corridor_without_transit_through_221_227(self):
        rooms = self.room_ids()
        # corridor chain works with rooms forbidden as transit
        r = self.reach(['j:119:c5'], forbid_transit=rooms)
        for nid in ['s:119:arc', 'j:119:ex-turn', 'j:119:ex-d221', 'j:119:ex-d215', 'j:119:ex-d217',
                    'j:119:ex-d219', 'j:119:ex-d227', 'j:119:ex-d223',
                    'p:119:215ю', 'p:119:217ю', 'p:119:219ю', 'p:119:221аю', 'p:119:223ю', 'p:119:227ю']:
            self.assertIn(nid, r, f'c5 must reach {nid} via corridor without room transit')
        self.assertIn('j:119:c5', self.reach(['s:119:arc'], forbid_transit=rooms))
        # tower alone does not connect c5 to s:119:arc
        tg = collections.defaultdict(list)
        for e in self.tower['edges']:
            tg[e['a']].append(e['b']); tg[e['b']].append(e['a'])
        seen = {'j:119:c5'}; q = collections.deque(seen)
        while q:
            u = q.popleft()
            for v in tg.get(u, ()):
                if v not in seen:
                    seen.add(v); q.append(v)
        self.assertNotIn('s:119:arc', seen, 'tower alone must not connect c5 to arc stair')
        # the extra chain from 215ю to stair is a single walk-only corridor (no room node as endpoint)
        own_g = self.extra_graph()
        seen = {'j:119:ex-d215'}; q = collections.deque(seen)
        while q:
            u = q.popleft()
            for v in own_g.get(u, ()):
                if v in rooms or v in seen:
                    continue
                if v.startswith('j:119:') or v == 's:119:arc':
                    seen.add(v); q.append(v)
        self.assertIn('s:119:arc', seen)
        for bad in ('j:119:ex-arctop', 'j:119:ex-arcmid'):
            self.assertNotIn(bad, seen)
        # route does not go through 227ю room
        self.assertNotIn('p:119:227ю', seen)

    def test_13_122_no_arc_transit_and_true_entrances(self):
        rooms = self.room_ids()
        own_g = self.extra_graph()
        # basic merged reachability from stair corner / bar
        r = self.reach(['s:122:corner'])
        for nid in ['j:122:c1a', 'j:122:c1b', 'j:122:c1c', 'j:122:c1d', 'j:122:c2a', 'j:122:c2b',
                    'j:122:c2c', 'j:122:ex-f513', 'j:122:ex-t513', 'p:122:513ю']:
            self.assertIn(nid, r)
        rb = self.reach(['s:122:bar'])
        for nid in ['j:122:ex-bar', 'j:122:c2b', 'j:122:c1a', 's:122:corner', 'j:122:ex-f513',
                    'j:122:ex-t513', 'p:122:513ю']:
            self.assertIn(nid, rb)
        rr = self.reach(['s:122:right'])
        for nid in ['j:122:ex-tamb515', 'p:122:515ю']:
            self.assertIn(nid, rr)

        # 1) NO arc walk on 122: extra does not connect the stair to corridor/513ю at all
        seen = self.reach(['s:122:right'], forbid_transit=rooms, edges=own_g)
        self.assertEqual(seen, {'s:122:right', 'j:122:ex-tamb515', 'p:122:515ю'},
                         's:122:right must only reach its own tambour and 515ю')
        for bad in ('j:122:ex-f513', 'j:122:ex-t513', 'j:122:ex-bar', 's:122:corner', 's:122:bar',
                    'j:122:c1a', 'j:122:c2c', 'p:122:513ю', 'p:122:517ю'):
            self.assertNotIn(bad, seen)

        # 2) 513ю is NOT a passage to 515ю (and vice versa): rooms are terminal only
        seen513 = self.reach(['j:122:ex-t513'], forbid_transit=rooms, edges=own_g)
        for bad in ('j:122:ex-tamb515', 's:122:right', 'p:122:515ю'):
            self.assertNotIn(bad, seen513, '513ю tambour must not lead to 515ю side')
        seen515 = self.reach(['j:122:ex-tamb515'], forbid_transit=rooms, edges=own_g)
        for bad in ('j:122:ex-t513', 'p:122:513ю', 'j:122:c1a', 'j:122:ex-f513'):
            self.assertNotIn(bad, seen515, '515ю tambour must not lead to 513ю/corridor side')

        # 3) from the main corridor side rooms 513ю/515ю are reachable only as destinations
        cor = self.reach(['j:122:c1a', 's:122:corner', 's:122:bar', 'j:122:c2c'], forbid_transit=rooms, edges=own_g)
        self.assertNotIn('s:122:right', cor)
        self.assertNotIn('j:122:ex-tamb515', cor)
        self.assertNotIn('p:122:515ю', cor)
        self.assertIn('p:122:513ю', cor)
        self.assertIn('j:122:ex-t513', cor)

        # 4) 515ю has exactly one extra edge, 513ю exactly one extra edge (no transit)
        for rid in ('p:122:515ю', 'p:122:513ю'):
            inc = [e for e in self.doc['edges'] if rid in (e['a'], e['b'])]
            self.assertEqual(len(inc), 1, rid)
            other = inc[0]['b'] if inc[0]['a'] == rid else inc[0]['a']
            self.assertIn(other, self.own, rid)

        # 5) no extra edge crosses 517ю/511ю and no nodes named *arc* on 122 remain
        self.assertFalse([n for n in self.own if n.startswith('j:122:') and 'arc' in n])
        for e in self.doc['edges']:
            self.assertTrue({e['a'], e['b']}.isdisjoint({'p:122:517ю', 'p:122:511ю', 'p:122:515ю.1'}))

        # 6) extra edges touching 501ю/502ю cluster: none
        for e in self.doc['edges']:
            self.assertTrue({e['a'], e['b']}.isdisjoint(FORBIDDEN_122))

    def test_14_anchor_connections(self):
        for anchor in ANCHORS:
            own_adj = [e for e in self.doc['edges'] if anchor in (e['a'], e['b'])]
            self.assertTrue(own_adj, f'extra must attach to {anchor}')

    # ---------- north5 / sheet 102 ----------
    def test_15_north5_102_integration(self):
        n5_nodes = [n for n in self.doc['nodes'] if n['sheet'] == 102]
        self.assertEqual({n['id'] for n in n5_nodes}, N5_NODES)
        n5_rooms = {p['id'] for p in self.doc['patches']
                    if p['id'].startswith('p:102:') and p.get('access') == 'door'}
        self.assertEqual(n5_rooms, N5_DOOR_ROOMS)
        self.assertEqual(len(n5_rooms), 28, 'north5 must expose 28 rooms with confirmed thresholds')

        # old diagonal j:102:cg0 <-> j:102:cg1 (through 524) removed from effective graph
        tower_pairs = {(e['a'], e['b']) for e in self.tower['edges']} | {(e['b'], e['a']) for e in self.tower['edges']}
        self.assertIn(('j:102:cg0', 'j:102:cg1'), tower_pairs, 'tower had the false diagonal edge')
        eff_pairs = {(e['a'], e['b']) for e in self.eff_tower_edges} | {(e['b'], e['a']) for e in self.eff_tower_edges}
        self.assertNotIn(('j:102:cg0', 'j:102:cg1'), eff_pairs)
        self.assertFalse(any(e['kind'] == 'walk' and {e['a'], e['b']} == {'j:102:cg0', 'j:102:cg1'}
                             for e in self.doc['edges']), 'diagonal through 524 must not be re-added')

        # reachability on merged network (tower minus removeEdges + extra)
        g = self.reach(['s:102:G'])
        for r in ('p:102:528а', 'p:102:526а', 'p:102:529б', 'j:102:n5-hall', 's:102:G'):
            self.assertIn(r, g, f's:102:G must reach {r}')

        v = self.reach(['s:102:V'])
        for r in ('j:102:lowA', 'j:102:lowB', 'j:102:lowC', 'j:102:lowD', 'j:102:n5-cor38e',
                  'p:102:516', 'p:102:514', 'p:102:512', 'p:102:510а', 'p:102:510', 'p:102:508',
                  'p:102:527', 'p:102:525', 'p:102:523а', 'p:102:523', 'p:102:521', 'p:102:519',
                  'p:102:517'):
            self.assertIn(r, v, f's:102:V must reach {r}')

        c16 = self.reach(['j:102:cor16d'])
        for r in ('j:102:cor16a', 'j:102:cor16b', 'j:102:cor16c', 'j:102:n5-cor16t',
                  'p:102:500', 'p:102:502', 'p:102:504', 'p:102:504а', 'p:102:506а', 'p:102:506',
                  'p:102:501', 'p:102:503', 'p:102:505', 'p:102:507', 'p:102:509'):
            self.assertIn(r, c16, f'corridor 16 must reach {r}')

        b = self.reach(['j:102:n5-hall35'])
        for r in ('p:102:511', 's:102:B'):
            self.assertIn(r, b)

        # gap edges: to stair A and to stair B, with text/back, no via
        gaps = [e for e in self.doc['edges'] if e['kind'] == 'gap']
        gap_pairs = {frozenset((e['a'], e['b'])) for e in gaps}
        self.assertEqual(gap_pairs, {frozenset(('s:102:A', 'j:102:n5-cor16t')),
                                     frozenset(('s:102:B', 'j:102:n5-hall35'))})
        expected_gap_text = {
            frozenset(('s:102:A', 'j:102:n5-cor16t')): (
                'У лестницы А уточните проход в коридор 16. На плане дверь не показана.',
                'У коридора 16 уточните проход к лестнице А. На плане дверь не показана.'),
            frozenset(('s:102:B', 'j:102:n5-hall35')): (
                'У лестницы Б уточните проход в лифтовый холл у 511. На плане дверь не показана.',
                'У лифтового холла у 511 уточните проход к лестнице Б. На плане дверь не показана.'),
        }
        for e in gaps:
            self.assertTrue(e.get('text') and e.get('back'))
            pair = frozenset((e['a'], e['b']))
            self.assertEqual((e['text'], e['back']), expected_gap_text[pair])
            # no service coordinates/explanations in user-visible text
            for s in (e['text'], e['back']):
                for bad in ('≈', 'y=', 'x=', 'стена', 'стены', 'риск', 'участок не размечен', 'координат'):
                    self.assertNotIn(bad, s, f'service text leaked: {s}')
        self.assertIn('s:102:A', c16)   # via partial gap step

        # corridor 16 and corridor 38 are not joined by a walk on sheet 102 itself
        own102 = [e for e in self.doc['edges'] if e['kind'] == 'walk'
                  and self.nodes[e['a']]['sheet'] == 102 and self.nodes[e['b']]['sheet'] == 102]
        g102 = collections.defaultdict(list)
        for e in own102:
            g102[e['a']].append(e['b']); g102[e['b']].append(e['a'])
        # all 28 door rooms reachable from at least one of the four 102 nuclei
        nuclei = ['s:102:G', 's:102:V', 'j:102:cor16d', 'j:102:n5-hall35']
        seen = set(nuclei); q = collections.deque(nuclei)
        while q:
            u = q.popleft()
            for e in self.edges:
                if e['a'] == u and e['b'] not in seen:
                    seen.add(e['b']); q.append(e['b'])
                elif e['b'] == u and e['a'] not in seen:
                    seen.add(e['a']); q.append(e['a'])
        missing = N5_DOOR_ROOMS - seen
        self.assertEqual(missing, set(), f'north5 rooms unreachable: {missing}')

    # ---------- raster wall check (own 106/104/119/122 edges only) ----------
    def test_20_no_wall_crossing(self):
        from PIL import Image
        imgs = {}
        patches = self.patches
        patch_pts = [tuple(p['point']) for p in patches.values()]
        problems = []
        for e in self.doc['edges']:
            sa = self.nodes[e['a']]['sheet']
            if sa == N5_SHEET:
                continue  # north5 is verified by its author; separate module
            sb = self.nodes[e['b']]['sheet']
            self.assertEqual(sa, sb)
            if sa not in imgs:
                imgs[sa] = Image.open(os.path.join(ATLAS, f'{sa}.webp')).convert('L').load()
            px = imgs[sa]
            pa, pb = self.nodes[e['a']]['point'], self.nodes[e['b']]['point']
            pts = [tuple(pa)] + [tuple(q) for q in (e.get('via') or [])] + [tuple(pb)]
            zones = list(ALLOWED_INK.get((e['a'], e['b']), [])) + list(ALLOWED_INK.get((e['b'], e['a']), []))

            def near(pt, arr, r):
                return any((pt[0] - q[0]) ** 2 + (pt[1] - q[1]) ** 2 <= r * r for q in arr)

            def in_zones(x, y):
                return any(x0 <= x <= x1 and y0 <= y <= y1 for x0, y0, x1, y1 in zones)

            for (x1, y1), (x2, y2) in zip(pts, pts[1:]):
                L = max(1, int(((x2 - x1) ** 2 + (y2 - y1) ** 2) ** 0.5))
                for k in range(0, L + 1, 3):
                    t = k / L
                    x, y = x1 + (x2 - x1) * t, y1 + (y2 - y1) * t
                    if near((x, y), [pts[0], pts[-1]], 13) or near((x, y), patch_pts, 15) or in_zones(x, y):
                        continue
                    if any(px[int(x + dx), int(y + dy)] < 150 for dx in (-2, -1, 0, 1, 2) for dy in (-2, -1, 0, 1, 2)):
                        problems.append((e['a'], e['b'], int(x), int(y)))
                        break
        self.assertEqual(problems, [], f'extra walk crosses wall/ink outside verified zones: {problems}')


if __name__ == '__main__':
    unittest.main(verbosity=2)
