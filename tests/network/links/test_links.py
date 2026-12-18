#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Contract, seam, vertical and route tests for navigator/public/network/links.json."""
import collections
import json
import math
import os
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
NAV = os.path.abspath(os.path.join(HERE, '..', '..', '..'))  # корень repo navigator/
NET = os.path.join(NAV, 'public', 'network')
ATLAS = os.path.join(NAV, 'public', 'atlas', 'index.json')
COMP = os.path.join(NAV, 'public', 'data', 'composites.json')
TOOLS = os.path.join(NAV, 'tools', 'network', 'links')
sys.path.insert(0, TOOLS)
import build_links as bl  # noqa: E402

EXTERNAL_PALACE = {
    'j:64:pal-N-end': {'id': 'j:64:pal-N-end', 'sheet': 64, 'point': [1654, 310], 'kind': 'junction'},
    'j:64:pal-S-end': {'id': 'j:64:pal-S-end', 'sheet': 64, 'point': [2425, 168], 'kind': 'junction'},
}
FLOOR = {118: 1, 119: 2, 120: 3, 121: 4, 122: 5, 109: 1, 106: 2, 104: 3, 103: 4, 102: 5,
         75: 1, 76: 2, 77: 3, 78: 4, 79: 5}
BUILDING = {118: 22, 119: 22, 120: 22, 121: 22, 122: 22, 109: 21, 106: 21, 104: 21, 103: 21, 102: 21,
            75: 19, 76: 19, 77: 19, 78: 19, 79: 19}

# ---------------- лист 120 (корректурный лист p9, 19.12): контракт сети ----------------
ARC_ALPHAS_120 = [4.5, 13.4, 23.3, 33.8, 43.2, 52.4, 62.4, 72.7]
WEST_COR_120 = [
    ('p:120:300ю', 773), ('p:120:302ю', 978), ('p:120:304ю', 1137), ('l:22:306ю', 1489),
    ('p:120:308ю', 1777), ('p:120:310ю', 1930), ('p:120:312ю', 2248), ('p:120:316ю', 2424),
]
EAST_COR_120 = [
    ('p:120:301ю', 977), ('p:120:303ю', 1135), ('p:120:303аю', 1244), ('p:120:305ю', 1613),
    ('p:120:307ю', 1927), ('l:22:309ю', 2254), ('p:120:311ю', 2560),
]
LOW_NORTH_120 = [
    (925, 'p:120:wc'), (990, 'p:120:313юа'), (1108, 'p:120:313ю'), (1258, 'p:120:315ю'),
    (1406, 'p:120:317ю'), (1553, 'p:120:319ю'), (1699, 'p:120:321ю'), (1845, 'p:120:323ю'),
]
LOW_SOUTH_120 = [
    (961, 'p:120:318ю'), (1406, 'p:120:320ю'), (1699, 'p:120:328ю'), (1845, 'p:120:330ю'),
    (2304, 'l:22:330аю'),
]
ARC_ROOMS_120 = [
    (1, 'p:120:327ю'), (2, 'l:22:329ю'), (3, 'l:22:331ю'), (4, 'l:22:333ю'),
    (5, 'l:22:335ю'), (6, 'p:120:337ю'), (7, 'poi:120:339ю'),
]
ROOMS_120 = {
    'l:22:300аю', 'l:22:306ю', 'l:22:309ю', 'l:22:329ю', 'l:22:330аю', 'l:22:331ю',
    'l:22:333ю', 'l:22:335ю',
    'poi:120:339ю', 'p:120:cafe', 'p:120:wc',
    'p:120:300ю', 'p:120:302ю', 'p:120:304ю', 'p:120:308ю', 'p:120:310ю', 'p:120:312ю', 'p:120:316ю',
    'p:120:301ю', 'p:120:303ю', 'p:120:303аю', 'p:120:305ю', 'p:120:307ю', 'p:120:311ю',
    'p:120:313юа', 'p:120:313ю', 'p:120:315ю', 'p:120:317ю', 'p:120:319ю', 'p:120:321ю', 'p:120:323ю',
    'p:120:318ю', 'p:120:320ю', 'p:120:320.1ю', 'p:120:328ю', 'p:120:330ю',
    'p:120:336ю', 'p:120:325ю', 'p:120:325юв',
    'p:120:327ю', 'p:120:337ю', 'p:120:339аю', 'p:120:345',
}
assert len(ROOMS_120) == 43


def load(name):
    with open(os.path.join(NET, name + '.json'), encoding='utf-8') as f:
        return json.load(f)


class LinksNetworkTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.links = load('links')
        cls.base = {name: load(name) for name in ('guk', 'tower', 'street', 'ulk', 'other')}
        with open(ATLAS, encoding='utf-8') as f:
            idx = json.load(f)
        cls.sizes = {l['id']: (l['w'], l['h']) for b in idx['buildings'] for l in b['levels']}
        with open(COMP, encoding='utf-8') as f:
            comp = json.load(f)
        cls.sheet_comp = {}
        for c in comp['composites']:
            for p in c['parts']:
                cls.sheet_comp[p['level']] = c['id']
        cls.base_nodes = {}
        for doc in cls.base.values():
            for n in doc['nodes']:
                cls.base_nodes[n['id']] = n
        cls.nodes = {n['id']: n for n in cls.links['nodes']}
        cls.SHEET120_NODES = ({n['id'] for n in cls.links['nodes'] if n['sheet'] == 120} | set(ROOMS_120) |
                              {'s:120:tip', 's:120:corner', 's:120:bar', 's:120:right'})
        # applied graph: base + removeEdges + links + synthetic palace ends
        cls.all_nodes = dict(cls.base_nodes)
        cls.all_nodes.update(EXTERNAL_PALACE)
        cls.all_nodes.update(cls.nodes)
        # extra.json (если уже установлен) подключаем в общий граф для проверки достижимости и 5 этажа;
        # его файл тесты только читают.
        cls.extra = None
        extra_path = os.path.join(NET, 'extra.json')
        if os.path.exists(extra_path):
            with open(extra_path, encoding='utf-8') as f:
                cls.extra = json.load(f)
            for n in cls.extra.get('nodes', []):
                cls.all_nodes[n['id']] = n
        # upper.json (если установлен): нужен для адресации единственного gap к poi:120:339ю; только чтение.
        cls.upper = None
        upper_path = os.path.join(NET, 'upper.json')
        if os.path.exists(upper_path):
            with open(upper_path, encoding='utf-8') as f:
                cls.upper = json.load(f)
            for n in cls.upper.get('nodes', []):
                cls.all_nodes[n['id']] = n
        # наложить patches links/extra на копии узлов (point/label/access), как в journey.js
        for layer in (cls.links, cls.extra):
            if not layer:
                continue
            for pt in layer.get('patches', []):
                nid = pt.get('id')
                if nid in cls.all_nodes:
                    cur = dict(cls.all_nodes[nid])
                    for k, v in pt.items():
                        if k not in ('id', 'sheet', 'kind', 'aliases', 'center') and not (k == 'point' and
                                not (isinstance(v, list) and len(v) == 2)):
                            cur[k] = list(v) if k == 'point' else v
                    cls.all_nodes[nid] = cur
        rm = {tuple(sorted(p)) for p in cls.links['removeEdges']}
        cls.removed_pairs = rm
        cls.base_edge_pairs = {tuple(sorted((e['a'], e['b']))) for doc in cls.base.values() for e in doc['edges']}
        cls.edges = []
        for doc in cls.base.values():
            for e in doc['edges']:
                if tuple(sorted((e['a'], e['b']))) in rm:
                    continue
                cls.edges.append(e)
        cls.edges.extend(cls.links['edges'])
        if cls.extra:
            cls.edges.extend(cls.extra.get('edges', []))
        cls.adj = collections.defaultdict(list)
        for e in cls.edges:
            if e['a'] in cls.all_nodes and e['b'] in cls.all_nodes:
                cls.adj[e['a']].append((e['b'], e))
                cls.adj[e['b']].append((e['a'], e))

    def path(self, start, goal, kinds=None, forbid=()):
        q = collections.deque([start])
        prev = {start: None}
        while q:
            u = q.popleft()
            if u == goal:
                break
            for v, e in self.adj.get(u, ()):
                if v in prev or v in forbid:
                    continue
                if kinds and e['kind'] not in kinds:
                    continue
                prev[v] = (u, e)
                q.append(v)
        if goal not in prev:
            return None
        out, cur = [], goal
        while prev[cur] is not None:
            u, e = prev[cur]
            out.append((u, cur, e))
            cur = u
        return list(reversed(out))

    # ---------------- schema / source ----------------
    def test_01_layer_shape_and_scope(self):
        d = self.links
        self.assertEqual(set(d.keys()) >= {'nodes', 'edges'}, True)
        self.assertIsInstance(d.get('patches'), list)
        self.assertIsInstance(d.get('removeEdges'), list)
        self.assertEqual(len(self.nodes), len(d['nodes']), 'duplicate ids in links')
        allowed_nodes = {'junction', 'stairs', 'lift', 'entrance'}
        for n in d['nodes']:
            self.assertIn(n['kind'], allowed_nodes, n['id'])
            self.assertNotEqual(n['kind'], 'room')
            self.assertNotIn(' ', n['id'])
            self.assertIn(n['sheet'], self.sizes, n['id'])
            w, h = self.sizes[n['sheet']]
            x, y = n['point']
            self.assertTrue(0 <= x <= w and 0 <= y <= h, f'{n["id"]} out of bounds')
            self.assertNotIn(n['id'], self.base_nodes, f'{n["id"]} collides with base group')
        allowed_edges = {'walk', 'street', 'seam', 'stairs', 'lift', 'exit', 'guide', 'gap'}
        for e in d['edges']:
            self.assertIn(e['kind'], allowed_edges, e)
            self.assertNotEqual(e['a'], e['b'])
            self.assertIn(e['a'], self.all_nodes, f'unknown link endpoint {e["a"]}')
            self.assertIn(e['b'], self.all_nodes, f'unknown link endpoint {e["b"]}')
            if e['kind'] in ('stairs', 'lift', 'exit', 'guide', 'gap'):
                self.assertTrue(e.get('text') and e.get('back'), e)
                self.assertEqual(e.get('via', []), [])
            if e['kind'] == 'walk':
                self.assertEqual(self.all_nodes[e['a']]['sheet'], self.all_nodes[e['b']]['sheet'], e)
                for p in e.get('via', []):
                    w, h = self.sizes[self.all_nodes[e['a']]['sheet']]
                    self.assertTrue(0 <= p[0] <= w and 0 <= p[1] <= h, e)
            if e['kind'] == 'seam':
                self.assertEqual(e.get('via', []), [], e)

    def test_02_builder_reproduces_links_json(self):
        self.assertEqual(bl.build(), self.links)

    def test_03_remove_edges_replaces_tower_vertical_duplicates(self):
        expected = {
            ('s:106:A', 's:109:A'), ('s:104:A', 's:106:A'), ('s:104:B', 's:106:B'),
            ('s:106:V', 's:109:V'), ('s:104:V', 's:106:V'),
            ('s:106:G', 's:109:G'), ('s:104:G', 's:106:G'),
            ('p:122:502аю', 'p:122:502ю'),
        }
        self.assertEqual(self.removed_pairs, expected)
        self.assertTrue(expected <= self.base_edge_pairs, 'removeEdges must target existing tower edges')
        # after application no duplicate undirected walk/stairs pair of same kind in links vs base
        base_pairs = {(e['a'], e['b'], e['kind']) for doc in self.base.values() for e in doc['edges']
                      if tuple(sorted((e['a'], e['b']))) not in self.removed_pairs}
        link_pairs = [(e['a'], e['b'], e['kind']) for e in self.links['edges']]
        self.assertEqual(len(link_pairs), len(set(link_pairs)), 'duplicate edge in links')

    # ---------------- seams ----------------
    def test_04_seams_match_composites_and_exact_anchors(self):
        seams = [e for e in self.links['edges'] if e['kind'] == 'seam']
        pairs = {frozenset((e['a'], e['b'])) for e in seams}
        expected = {
            frozenset(('j:118:links_seam', 'j:75:links_l')),
            frozenset(('j:75:links_r', 'j:109:links_seam')),
            frozenset(('j:119:links_seam', 'j:76:links_l')),
            frozenset(('j:76:links_r', 'j:106:links_seam')),
            frozenset(('j:120:links_seam', 'j:77:links_l')),
            frozenset(('j:77:links_r', 'j:104:links_seam')),
            frozenset(('j:122:links_seam', 'j:79:links_l')),
            frozenset(('j:79:links_r', 'j:102:links_seam')),
            # восстановленные переходы дворца в сборке 9102 (по указанию владельца)
            frozenset(('j:64:links_palS', 'j:119:links_palS')),
            frozenset(('j:64:links_palN', 'j:106:links_palN')),
        }
        self.assertEqual(pairs, expected)
        for e in seams:
            a, b = self.nodes[e['a']], self.nodes[e['b']]
            self.assertNotEqual(a['sheet'], b['sheet'])
            ca, cb = self.sheet_comp.get(a['sheet']), self.sheet_comp.get(b['sheet'])
            self.assertIsNotNone(ca)
            self.assertEqual(ca, cb, e)
            self.assertEqual(e.get('via', []), [])

    @staticmethod
    def common_9102(sheet, x, y):
        """Общие координаты сборки 9102 (.studio/nav-ref/p7/9102.md)."""
        if sheet == 64:
            return (86.25 + (4096 - x) * 4.075, (1644 - y) * 4.075)
        if sheet == 119:
            return (460 + 1.6 * x, 6420.62 + 1.6 * y)
        if sheet == 106:
            return (9766.33 + 1.69 * x, 5940 + 1.69 * y)
        raise AssertionError(f'нет преобразования листа {sheet}')

    def test_04a_restored_palace_seams_walk_seam_walk_equal_sticks(self):
        # Координаты стыков восстановленных переходов 64<->119 (юг) и 64<->106 (север):
        # две тождественные точки в общих координатах 9102, без округления до пикселя.
        for a, b, common in (
            ('j:64:links_palS', 'j:119:links_palS', (6644.0, 6460.0)),
            ('j:64:links_palN', 'j:106:links_palN', (10092.5, 6120.0)),
        ):
            na, nb = self.nodes[a], self.nodes[b]
            self.assertEqual((na['kind'], nb['kind']), ('junction', 'junction'))
            self.assertEqual(na['sheet'], 64)
            self.assertIn(nb['sheet'], (119, 106))
            pa = self.common_9102(na['sheet'], *na['point'])
            pb = self.common_9102(nb['sheet'], *nb['point'])
            self.assertAlmostEqual(pa[0], pb[0], places=4, msg=f'{a}↔{b}: x стыка')
            self.assertAlmostEqual(pa[1], pb[1], places=4, msg=f'{a}↔{b}: y стыка')
            self.assertAlmostEqual(pa[0], common[0], places=3, msg=f'{a}↔{b}: x 9102')
            self.assertAlmostEqual(pa[1], common[1], places=3, msg=f'{a}↔{b}: y 9102')
            for nid in (a, b):
                note = self.nodes[nid].get('note', '')
                self.assertIn('указанию владельца', note, nid)
                self.assertIn('обмеров', note, nid)
                self.assertIn('доступности', note, nid)
            seam_edges = [e for e in self.links['edges'] if e['kind'] == 'seam'
                          and {e['a'], e['b']} == {a, b}]
            self.assertEqual(len(seam_edges), 1, f'{a}↔{b}: ровно один seam')
            self.assertEqual(seam_edges[0].get('via', []), [])
        # Юг: walk [2425,168] -> via (2425, 1644-6100/4.075) -> seam ->
        # walk по оси x=3865 через [3865,110] к j:119:palace [3865,170] (без дубликата конца).
        e_s = self._one_edge('j:64:pal-S-end', 'j:64:links_palS')
        self.assertEqual(e_s['kind'], 'walk')
        self.assertEqual(e_s['via'], [[2425.0, round(1644 - 6100 / 4.075, 6)]])
        e_119 = self._one_edge('j:119:links_palS', 'j:119:palace')
        self.assertEqual(e_119['kind'], 'walk')
        self.assertEqual(e_119['via'], [[3865.0, 110.0]])
        self.assertEqual(self.nodes['j:119:palace']['point'], [3865, 170])
        # Коридор у Д свободен по оси x=3865: строгое возрастание Y к [3870,230],
        # без ложного шага назад 3865→3850→3870 и без дубликата конца в via.
        self.assertEqual(self.nodes['j:119:links_palS']['point'], [3865, 24.6125])
        pts = [[3865, 24.6125]] + e_119['via'] + [self.nodes['j:119:palace']['point']]
        self.assertEqual([p[0] for p in pts], [3865, 3865, 3865])
        ys = [p[1] for p in pts]
        self.assertTrue(all(b > a for a, b in zip(ys, ys[1:])), f'Y не растёт по x=3865: {pts}')
        e_arc = self._one_edge('j:119:palace', 's:119:arc')
        self.assertEqual(e_arc['kind'], 'walk')
        self.assertEqual(e_arc['via'], [[3870.0, 230.0], [3870.0, 600.0], [3870.0, 1000.0],
                                        [3870.0, 1390.0], [3820.0, 1525.0]])
        chain = pts + e_arc['via'][:4]
        self.assertEqual([p[0] for p in chain], [3865, 3865, 3865, 3870, 3870, 3870, 3870],
                         'нет зигзага влево исходного 3850')
        ychain = [p[1] for p in chain]
        self.assertTrue(all(b > a for a, b in zip(ychain, ychain[1:])),
                        f'Y должен строго возрастать к [3870,230]: {chain}')
        self.assertEqual(chain[3], [3870, 230])
        # Север: walk (1653,296)->(1640.5,214) -> seam -> walk x193 (1568,1745) -> общая развилка.
        e_n = self._one_edge('j:64:pal-N-end', 'j:64:links_palN')
        self.assertEqual(e_n['kind'], 'walk')
        self.assertEqual(e_n['via'], [[1653.0, 296.0], [1640.5, 214.0]])
        e_106 = self._one_edge('j:106:links_palN', 'j:106:ex-gfork')
        self.assertEqual(e_106['kind'], 'walk')
        self.assertEqual(e_106['via'], [[193.0, 1568.0], [193.0, 1745.0]])
        # Старых guide-прыжков дворца больше нет; в links к gfork идёт walk от шва высотки.
        for a, b in (('j:64:pal-S-end', 'j:119:palace'), ('j:64:pal-N-end', 's:106:G')):
            self.assertEqual(
                [e for e in self.links['edges'] if e['kind'] == 'guide'
                 and {e['a'], e['b']} == {a, b}], [], f'старый guide {a}->{b} должен быть снят')
        e_hall = self._one_edge('j:106:links_seam', 'j:106:ex-gfork')
        self.assertEqual(e_hall['kind'], 'walk')
        self.assertEqual(e_hall['via'], [[160.0, 1838.0]])
        # 247/201а/223 не участвуют в рёбрах links.
        touched = {x for e in self.links['edges'] for x in (e['a'], e['b'])}
        self.assertTrue(touched.isdisjoint({'p:64:247', 'p:64:201а', 'p:106:223', 'p:119:223ю'}))

    def _one_edge(self, a, b):
        cand = [e for e in self.links['edges'] if {e['a'], e['b']} == {a, b}]
        self.assertEqual(len(cand), 1, f'{a}↔{b}: {cand}')
        return cand[0]

    # ---------------- vertical chains ----------------
    def test_05_vertical_stairs_adjacent_floor_same_building(self):
        for e in self.links['edges']:
            if e['kind'] != 'stairs':
                continue
            a, b = self.all_nodes[e['a']], self.all_nodes[e['b']]
            sa, sb = a['sheet'], b['sheet']
            self.assertEqual(BUILDING[sa], BUILDING[sb], e)
            self.assertEqual(abs(FLOOR[sa] - FLOOR[sb]), 1, f'non-adjacent stairs {e["a"]}->{e["b"]}')

    def test_06_special_stair_only_from_3_and_4(self):
        # особая лестница к 501ю/502ю: 120 -> 121 -> 122; с 119 (2 этаж) напрямую не соединяем
        stair_pairs = {frozenset((e['a'], e['b'])) for e in self.links['edges'] if e['kind'] == 'stairs'}
        self.assertIn(frozenset(('s:120:tip', 's:121:tip')), stair_pairs)
        self.assertIn(frozenset(('s:121:tip', 's:122:tip')), stair_pairs)
        self.assertNotIn(frozenset(('s:119:end', 's:120:tip')), stair_pairs)
        # links не добавляет ни одного ребра с s:119:end
        self.assertFalse(any('s:119:end' in (e['a'], e['b']) for e in self.links['edges']))
        # links не добавляет горизонтальных рёбер к кластеру 501/502 и нижнему лобби 122
        protected = {'s:122:tip', 'j:122:lobby', 'p:122:501ю', 'p:122:501аю', 'p:122:501вю', 'p:122:502аю'}
        for e in self.links['edges']:
            if e['kind'] == 'walk':
                self.assertNotIn(e['a'], protected, e)
                self.assertNotIn(e['b'], protected, e)
        # единственный walk у 502-го кластера — подход h1t -> j:122:links-502a-approach; к 502ю только gap
        walk_502 = [e for e in self.links['edges'] if e['kind'] == 'walk' and
                    ({e['a'], e['b']} & {'p:122:502ю', 'p:122:502аю', 'j:122:links-502a-approach'})]
        self.assertEqual(len(walk_502), 1, walk_502)
        self.assertEqual({walk_502[0]['a'], walk_502[0]['b']}, {'j:122:h1t', 'j:122:links-502a-approach'})

    def test_07_501_502_only_via_special_stair(self):
        # 501ю достижима с 4 этажа только через особую лестницу s:121:tip -> s:122:tip -> lobby
        p = self.path('j:121:v132', 'p:122:501ю')
        self.assertIsNotNone(p, 'no 4F corridor -> p:122:501ю')
        use = [(u, v, e) for u, v, e in p if e['kind'] == 'stairs']
        self.assertTrue(any({u, v} == {'s:121:tip', 's:122:tip'} for u, v, _ in use),
                        '501ю must be reached via s:121:tip -> s:122:tip')
        self.assertNotIn('j:122:links_seam', [x for u, v, _ in p for x in (u, v)])
        # 502ю не добавляется к особому лобби: links не соединяет lobby с h1t/общим коридором 122
        self.assertIsNone(self.path('j:122:lobby', 'j:122:h1t', kinds={'walk'}))
        protected = {'s:122:tip', 'j:122:lobby'}
        for e in self.links['edges']:
            if e['kind'] == 'walk':
                self.assertFalse({e['a'], e['b']} & protected, e)
        # без особой лестницы 121<->122 501ю недостижима с 4 этажа (обходного коридора нет)
        blocked = [e for e in self.edges if {e['a'], e['b']} == {'s:121:tip', 's:122:tip'}]
        self.assertEqual(len(blocked), 1)
        saved = self.edges, self.adj
        try:
            self.edges = [e for e in saved[0] if e not in blocked]
            self.adj = collections.defaultdict(list)
            for e in self.edges:
                if e['a'] in self.all_nodes and e['b'] in self.all_nodes:
                    self.adj[e['a']].append((e['b'], e))
                    self.adj[e['b']].append((e['a'], e))
            self.assertIsNone(self.path('j:121:v132', 'p:122:501ю'))
            self.assertIsNone(self.path('s:75:main', 'p:122:501ю'))
        finally:
            self.edges, self.adj = saved

    # ---------------- routes ----------------
    def test_08_portal_and_palace_routes(self):
        routes = [
            ('e:75:main', 's:109:G'), ('e:75:main', 's:106:G'), ('e:75:main', 's:119:arc'),
            ('e:75:main', 's:104:G'), ('e:75:main', 's:122:right'), ('e:75:main', 's:102:G'),
            ('e:75:main', 's:118:arc'), ('e:75:main', 's:122:tip'),
            ('j:64:pal-S-end', 's:119:arc'), ('j:64:pal-N-end', 's:106:G'),
            ('e:109:yard', 's:109:G'), ('s:118:arc', 's:78:main'),
        ]
        for a, b in routes:
            # путь без gap-рёбер (BFS с явным набором видов; обычный BFS может выбрать более короткий путь с gap)
            p = self.path(a, b, kinds={'walk', 'seam', 'stairs', 'lift', 'exit', 'guide'})
            self.assertIsNotNone(p, f'no gapless path {a} -> {b}')
            self.assertFalse(any(e['kind'] == 'gap' for _, _, e in p), f'gap in {a} -> {b}')
        # Восстановленные переходы: строго walk -> seam -> walk в указанных узлах.
        for start, goal, nodes_path in (
            ('j:64:pal-S-end', 'j:119:palace',
             ['j:64:pal-S-end', 'j:64:links_palS', 'j:119:links_palS', 'j:119:palace']),
            ('j:64:pal-N-end', 'j:106:ex-gfork',
             ['j:64:pal-N-end', 'j:64:links_palN', 'j:106:links_palN', 'j:106:ex-gfork']),
        ):
            p = self.path(start, goal)
            self.assertIsNotNone(p, f'no restored path {start} -> {goal}')
            self.assertEqual([u for u, _, _ in p] + [p[-1][1]], nodes_path)
            self.assertEqual([e['kind'] for _, _, e in p], ['walk', 'seam', 'walk'])
        # Юг до s:119:arc: walk-seam-walk до palace, затем walk правым коридором к площадке I.
        p = self.path('j:64:pal-S-end', 's:119:arc')
        self.assertEqual([u for u, _, _ in p] + [p[-1][1]],
                         ['j:64:pal-S-end', 'j:64:links_palS', 'j:119:links_palS',
                          'j:119:palace', 's:119:arc'])
        self.assertEqual([e['kind'] for _, _, e in p], ['walk', 'seam', 'walk', 'walk'])
        # Север до s:106:G: walk-seam-walk до общей развилки gfork, затем walk к Г (слой extra),
        # без guide и без петли через Г и обратно.
        p = self.path('j:64:pal-N-end', 's:106:G')
        self.assertEqual([u for u, _, _ in p] + [p[-1][1]],
                         ['j:64:pal-N-end', 'j:64:links_palN', 'j:106:links_palN',
                          'j:106:ex-gfork', 's:106:G'])
        self.assertEqual([e['kind'] for _, _, e in p], ['walk', 'seam', 'walk', 'walk'])
        self.assertFalse(any(e['kind'] in ('guide', 'gap') for _, _, e in p))

    def test_09_vertical_chains_reach(self):
        chains = [
            ('s:119:mid', 's:122:corner'), ('s:119:bar', 's:122:bar'),
            ('s:120:bar', 's:122:bar'),
            ('s:119:arc', 's:122:right'), ('s:120:tip', 's:122:tip'),
            ('s:109:G', 's:102:G'), ('s:109:A', 's:102:A'),
            ('s:109:V', 's:102:V'), ('s:106:B', 's:102:B'),
        ]
        for a, b in chains:
            p = self.path(a, b)
            self.assertIsNotNone(p, f'no vertical chain {a} -> {b}')
            self.assertFalse(any(e['kind'] == 'gap' for _, _, e in p))
        # все вертикальные цепочки используют только stairs между соседними этажами
        for a, b in chains:
            p = self.path(a, b)
            for _, _, e in p:
                if e['kind'] == 'stairs':
                    sa = self.all_nodes[e['a']]['sheet']; sb = self.all_nodes[e['b']]['sheet']
                    self.assertEqual(abs(FLOOR[sa] - FLOOR[sb]), 1, e)

    def test_10_every_link_node_reachable_from_portal(self):
        seen = {'e:75:main'}
        q = collections.deque(['e:75:main'])
        while q:
            u = q.popleft()
            for v, _ in self.adj.get(u, ()):
                if v not in seen:
                    seen.add(v); q.append(v)
        missing = sorted(set(self.nodes) - seen)
        self.assertEqual(missing, [], f'link nodes not reachable from portal: {missing}')


    def test_12_off_contour_seams_use_guide_not_walk(self):
        # Якоря 118/119/122 лежат на внешнем поле листа: никаких walk от них, только guide к целевой точке.
        # Якорь 120 [3954,1570] — на открытом стыке в контуре холла I: теперь сквозной walk, без guide.
        expected = {
            'j:118:links_seam': 's:118:arc',
            'j:119:links_seam': 's:119:arc',
            'j:122:links_seam': 's:122:right',
        }
        for seam_id, target in expected.items():
            walks = [e for e in self.links['edges'] if e['kind'] == 'walk' and seam_id in (e['a'], e['b'])]
            self.assertEqual(walks, [], f'fake walk from off-contour seam {seam_id}: {walks}')
            guides = [e for e in self.links['edges'] if e['kind'] == 'guide' and
                      {e['a'], e['b']} == {seam_id, target}]
            self.assertEqual(len(guides), 1, f'{seam_id} must guide to {target}')
            self.assertEqual(guides[0].get('via', []), [])
            self.assertTrue(guides[0].get('text') and guides[0].get('back'))
        # 120: якорь стыка с 77 соединён walk с развилкой холла I; guide к s:120:right снят.
        self.assertEqual(self.nodes['j:120:links_seam']['point'], [3954.0, 1570.0])
        self.assertEqual([e for e in self.links['edges'] if e['kind'] == 'guide' and
                          {e['a'], e['b']} == {'j:120:links_seam', 's:120:right'}], [])
        seam_walk = [e for e in self.links['edges'] if e['kind'] == 'walk' and
                     {e['a'], e['b']} == {'j:120:links_seam', 'j:120:hall_fork'}]
        self.assertEqual(len(seam_walk), 1)
        self.assertEqual(seam_walk[0].get('via', []), [])
        # на 4 этаже (121/78/103) seam-якоря уже внутри контура/открытий: там walk к коридору остаётся.
        # 106: от шва высотки walk идёт до общей развилки j:106:ex-gfork (далее extra к s:106:G).
        for seam_id, target in [('j:102:links_seam', 's:102:G'), ('j:109:links_seam', 's:109:G'),
                                ('j:106:links_seam', 'j:106:ex-gfork'), ('j:104:links_seam', 's:104:G')]:
            walks = [e for e in self.links['edges'] if e['kind'] == 'walk' and
                     {e['a'], e['b']} == {seam_id, target}]
            self.assertEqual(len(walks), 1, f'{seam_id} -> {target} walk expected')
        # 119↔высотка: прежний guide от off-contour якоря к s:119:arc сохраняется
        g119 = [e for e in self.links['edges'] if e['kind'] == 'guide' and
                {e['a'], e['b']} == {'j:119:links_seam', 's:119:arc'}]
        self.assertEqual(len(g119), 1, 'guide 119:links_seam -> s:119:arc must remain')
        # путь 118 -> 75 начинается с guide и не содержит gap/внешнего walk
        p = self.path('s:118:arc', 's:78:main')
        self.assertIsNotNone(p)
        self.assertEqual(p[0][2]['kind'], 'guide')
        self.assertEqual(p[0][0], 's:118:arc')
        self.assertEqual(p[0][1], 'j:118:links_seam')

    def test_13_texts_clean_and_502_approach(self):
        import re
        bad_re = re.compile(r'шов|лист\s*\d|корпус\s*21', re.I)
        for n in self.links['nodes']:
            for k in ('label', 'note'):
                if n.get(k):
                    self.assertIsNone(bad_re.search(n[k]), f'technical text in node {n["id"]}.{k}: {n[k]}')
        for e in self.links['edges']:
            for k in ('text', 'back', 'note'):
                val = e.get(k)
                if val:
                    self.assertIsNone(bad_re.search(val), f'technical text in edge {e["a"]}->{e["b"]}.{k}: {val}')
        # e:109:yard -> s:109:G: точные фразы
        g = [e for e in self.links['edges'] if e['kind'] == 'guide' and {e['a'], e['b']} == {'e:109:yard', 's:109:G'}]
        self.assertEqual(len(g), 1)
        self.assertEqual(g[0]['a'], 'e:109:yard')
        self.assertEqual(g[0]['text'], 'Найдите лестницу Г рядом с лабораторией 195')
        self.assertEqual(g[0]['back'], 'Идите к выходу во двор у лаборатории 195')
        # особая лестница к 501ю не обещает 502ю; патч снимает 502ю из подписи базовой s:122:tip
        self.assertEqual(self.links['patches'], [{'id': 's:122:tip', 'label': 'Особая лестница к 501ю (у 501аю)'}])
        self.assertIn('501ю', self.links['patches'][0]['label'])
        self.assertNotIn('502ю', self.links['patches'][0]['label'])
        tip_nodes = {'s:120:tip', 's:121:tip', 's:122:tip', 's:121:tip'}
        for n in self.links['nodes']:
            if n['id'] in tip_nodes and n.get('label'):
                self.assertNotIn('502', n['label'], n)
        for e in self.links['edges']:
            if e['kind'] == 'stairs' and any(x in tip_nodes for x in (e['a'], e['b'])) and {e['a'], e['b']} & {'s:121:tip'}:
                self.assertNotIn('502', e['text'], e)
                self.assertNotIn('502', e['back'], e)
                self.assertIn('501', e['text'], e)
        # gap-рёбра links: ровно одно — к 502ю; на листе 120 заглушек gap/guide больше нет
        gaps = [e for e in self.links['edges'] if e['kind'] == 'gap']
        gaps_502 = [g for g in gaps if {g['a'], g['b']} == {'j:122:links-502a-approach', 'p:122:502ю'}]
        self.assertEqual(len(gaps), 1, gaps)
        self.assertEqual(len(gaps_502), 1)
        gp = gaps_502[0]
        self.assertEqual(gp['a'], 'j:122:links-502a-approach')
        self.assertEqual(gp['b'], 'p:122:502ю')
        self.assertEqual(gp['text'], 'У 502аю уточните вход в 502ю: на плане он показан из соседнего помещения')
        self.assertEqual(gp['back'], gp['text'])
        self.assertEqual(gp.get('via', []), [])
        self.assertIn(['p:122:502аю', 'p:122:502ю'], self.links['removeEdges'])
        # на листе 120 нет ни одного gap/guide (339ю — настоящая комната, связь walk)
        self.assertEqual([e for e in self.links['edges'] if e['kind'] in ('gap', 'guide') and
                          ({e['a'], e['b']} & self.SHEET120_NODES)], [])

    def test_14_502_route_ends_at_approach_then_gap(self):
        # отдельное окончание от j:122:h1t через подход к 502аю (та же геометрия via), затем gap к 502ю
        w = [e for e in self.links['edges'] if e['kind'] == 'walk' and {e['a'], e['b']} == {'j:122:h1t', 'j:122:links-502a-approach'}]
        self.assertEqual(len(w), 1)
        self.assertEqual(w[0].get('via'), [[500.0, 2340.0], [475.0, 2270.0]])
        p = self.path('j:122:h1t', 'p:122:502ю')
        self.assertIsNotNone(p)
        self.assertEqual([e['kind'] for _, _, e in p].count('gap'), 1)
        self.assertEqual([e['kind'] for _, _, e in p], ['walk', 'gap'])
        self.assertEqual(p[-1][1], 'p:122:502ю')
        # 502аю нельзя использовать как транзит: путь h1t -> 502аю есть, но 502ю не через него
        self.assertNotIn('p:122:502аю', [x for u, v, _ in p for x in (u, v)])
        # без gap (только walk) до 502ю не добраться
        self.assertIsNone(self.path('j:122:h1t', 'p:122:502ю', kinds={'walk'}))

    def test_15_coordination_with_extra_file(self):
        extra_path = os.path.join(NET, 'extra.json')
        if not os.path.exists(extra_path):
            self.skipTest('extra.json ещё не установлен')
        with open(extra_path, encoding='utf-8') as f:
            extra = json.load(f)
        extra_nodes = {n['id']: n for n in extra.get('nodes', [])}
        edges = extra.get('edges', [])
        pairs = {(e['a'], e['b'], e['kind']) for e in edges}
        undirected = {frozenset((e['a'], e['b'])): e for e in edges}

        # extra подключает 5 этаж: Б -> 506ю; В [2270,2700] -> развилка [2400,2700]; 511ю/522ю
        self.assertIn(('s:122:corner', 'j:122:c1a', 'walk'), pairs)
        self.assertIn(('s:122:bar', 'j:122:ex-fork', 'walk'), pairs)
        e_bar = [e for e in edges if {e['a'], e['b']} == {'s:122:bar', 'j:122:ex-fork'}][0]
        self.assertEqual(e_bar['via'], [[2325, 2700]])
        self.assertEqual(extra_nodes['j:122:ex-fork']['point'], [2400, 2700])
        self.assertEqual(extra_nodes['j:122:ex-hall']['point'], [2400, 2940])
        e511 = [e for e in edges if {e['a'], e['b']} == {'j:122:ex-fork', 'p:122:511ю'}][0]
        self.assertEqual(e511['kind'], 'walk')
        self.assertEqual(e511.get('via', []), [])
        e_down = [e for e in edges if {e['a'], e['b']} == {'j:122:ex-fork', 'j:122:ex-hall'}][0]
        self.assertEqual(e_down['via'], [[2400, 2803]])
        self.assertIn(('j:122:ex-hall', 'j:122:c2c', 'walk'), pairs)

        # 511ю: патч extra — дверь [2400,2603], center из tower сохраняется; s:122:bar = [2270,2700]
        patch511 = [p for p in extra.get('patches', []) if p['id'] == 'p:122:511ю']
        self.assertEqual(len(patch511), 1)
        self.assertEqual(patch511[0]['access'], 'door')
        self.assertEqual(patch511[0]['point'], [2400, 2603])
        self.assertNotIn('center', patch511[0])
        self.assertEqual(self.all_nodes['p:122:511ю']['point'], [2400, 2603])
        self.assertEqual(self.all_nodes['p:122:511ю']['access'], 'door')
        self.assertEqual(self.all_nodes['p:122:511ю']['center'], [2320, 2470])
        self.assertEqual(self.all_nodes['s:122:bar']['point'], [2270, 2700])
        p511 = self.path('s:122:bar', 'p:122:511ю', kinds={'walk'})
        self.assertIsNotNone(p511, 'непрерывный walk от В до порога 511ю')
        self.assertEqual([p511[0][0]] + [p511[-1][1]], ['s:122:bar', 'p:122:511ю'])
        self.assertTrue(all(e['kind'] == 'walk' for _, _, e in p511))
        p511b = self.path('p:122:511ю', 's:122:bar', kinds={'walk'})
        self.assertIsNotNone(p511b, 'непрерывный walk от порога 511ю обратно к В')

        # 506ю <-> 522ю: extra снимает ребро tower (via 1800,2945) и ведёт через [1859,2969]
        self.assertIn(['j:122:c1d', 'j:122:c2a'], extra.get('removeEdges', []))
        self.assertNotIn(frozenset(('j:122:c1d', 'j:122:c2a')), self.removed_pairs,
                         'removeEdges 506->522 принадлежит extra, не links')
        e_506 = [e for e in edges if {e['a'], e['b']} == {'j:122:c1d', 'j:122:c2a'}][0]
        self.assertEqual(e_506['kind'], 'walk')
        self.assertEqual(e_506['via'], [[1859, 2969]])

        # 515ю: s:122:right <-> j:122:ex-tamb515 <-> p:122:515ю
        self.assertIn('j:122:ex-tamb515', extra_nodes)
        self.assertEqual(undirected[frozenset(('s:122:right', 'j:122:ex-tamb515'))]['kind'], 'walk')
        self.assertEqual(undirected[frozenset(('p:122:515ю', 'j:122:ex-tamb515'))]['kind'], 'walk')
        self.assertIsNone(undirected.get(frozenset(('p:122:513ю', 'p:122:515ю'))))
        self.assertIsNone(undirected.get(frozenset(('j:122:ex-tamb515', 's:122:bar'))))

        # 513ю: ложный проход через 520ю (ex-f513/ex-t513) снят; только gap к развилке
        for old in ('j:122:ex-bar', 'j:122:ex-f513', 'j:122:ex-t513'):
            self.assertNotIn(old, extra_nodes, f'старый ложный узел {old} должен быть удалён')
        inc513 = [e for e in edges if 'p:122:513ю' in (e['a'], e['b'])]
        self.assertEqual(len(inc513), 1)
        self.assertEqual(inc513[0]['kind'], 'gap')
        self.assertEqual({inc513[0]['a'], inc513[0]['b']}, {'j:122:ex-fork', 'p:122:513ю'})
        self.assertEqual(inc513[0].get('via', []), [])
        self.assertIsNone(self.path('s:122:bar', 'p:122:513ю', kinds={'walk'}),
                          'walk-only до 513ю через 520ю запрещён')
        self.assertIsNone(self.path('j:122:c2c', 'p:122:513ю', kinds={'walk'}))

        # запрет убранного несуществующего прохода через 513ю/515ю
        forbidden = {'j:122:ex-arctop', 'j:122:ex-arcmid', 'j:122:ex-arcfoot'}
        self.assertFalse(forbidden & set(extra_nodes))
        for e in edges:
            self.assertFalse({e['a'], e['b']} & forbidden)
        self.assertFalse(forbidden & set(self.all_nodes))
        self.assertFalse(forbidden & set(self.nodes))
        for e in self.links['edges']:
            self.assertFalse({e['a'], e['b']} & forbidden)

        # реальный путь 513ю -> 515ю идёт по этажам 5->4->5 (не по 5 этажу)
        p = self.path('p:122:513ю', 'p:122:515ю')
        self.assertIsNotNone(p, 'no real 513ю -> 515ю route via 5->4->5')
        stairs_pairs = [frozenset((e['a'], e['b'])) for _, _, e in p if e['kind'] == 'stairs']
        self.assertIn(frozenset(('s:122:bar', 's:121:se')), stairs_pairs, 'need 5->4 stair down')
        self.assertIn(frozenset(('s:121:arc', 's:122:right')), stairs_pairs, 'need 4->5 stair up')
        self.assertIsNone(self.path('p:122:513ю', 'p:122:515ю', kinds={'walk'}),
                          'no walk-only 5F passage 513ю -> 515ю')

        # 119: В (s:119:bar) и I: площадка [3570,1525], подход из циркуля только gap, без линии через марши
        self.assertIn('s:119:bar', extra_nodes)
        self.assertEqual(extra_nodes['s:119:bar']['point'], [2250, 2855])
        self.assertEqual(extra_nodes['j:119:ex-tamb']['point'], [2380, 2855])
        self.assertEqual(self.all_nodes['s:119:arc']['point'], [3570, 1525])
        e119_bar = [e for e in edges if {e['a'], e['b']} == {'s:119:bar', 'j:119:ex-tamb'}][0]
        self.assertEqual(e119_bar['kind'], 'walk')
        self.assertEqual(e119_bar['via'], [[2305, 2855]])
        e119_turn = [e for e in edges if {e['a'], e['b']} == {'j:119:ex-tamb', 'j:119:ex-turn'}][0]
        self.assertEqual(e119_turn['via'], [[2378, 3000], [2380, 2948], [2380, 2900]])
        gap119 = [e for e in edges if {e['a'], e['b']} == {'j:119:ex-d223', 's:119:arc'}]
        self.assertEqual(len(gap119), 1)
        self.assertEqual(gap119[0]['kind'], 'gap')
        self.assertIsNone(self.path('j:119:c5', 's:119:arc', kinds={'walk'}),
                          'из циркуля на площадку I нет walk через марши')

        # links: цепочка В 2->5 (только stairs, соседние этажи)
        pV = self.path('s:119:bar', 's:122:bar', kinds={'stairs'})
        self.assertIsNotNone(pV, 'нет цепочки В 2->5')
        pairsV = [frozenset((e['a'], e['b'])) for _, _, e in pV]
        self.assertEqual(pairsV, [frozenset(('s:119:bar', 's:120:bar')),
                                  frozenset(('s:120:bar', 's:121:se')),
                                  frozenset(('s:121:se', 's:122:bar'))])

        # в links нет walk от s:122:corner/s:122:bar — это зона extra
        for sid in ('s:122:corner', 's:122:bar'):
            self.assertFalse(any(e['kind'] == 'walk' and sid in (e['a'], e['b']) for e in self.links['edges']), sid)

    def test_15a_119_palace_route_and_vertical(self):
        # ход из дворца: x3870 до y1390, затем [3820,1525] и на правую площадку I [3570,1525]
        w = [e for e in self.links['edges'] if {e['a'], e['b']} == {'j:119:palace', 's:119:arc'}]
        self.assertEqual(len(w), 1)
        self.assertEqual(w[0]['kind'], 'walk')
        self.assertEqual(w[0]['via'], [[3870.0, 230.0], [3870.0, 600.0], [3870.0, 1000.0],
                                       [3870.0, 1390.0], [3820.0, 1525.0]])
        self.assertEqual(self.all_nodes['s:119:arc']['point'], [3570, 1525])
        # вертикаль 119<->120 (В): подтверждена по планам, доступ на месте не проверялся (note)
        st = [e for e in self.links['edges'] if e['kind'] == 'stairs' and
              {e['a'], e['b']} == {'s:119:bar', 's:120:bar'}]
        self.assertEqual(len(st), 1)
        self.assertIn('планам', st[0].get('note', ''))
        self.assertIn('не проверял', st[0].get('note', ''))
        # 120<->121<->122 (В) сохранены
        pairs = {frozenset((e['a'], e['b'])) for e in self.links['edges'] if e['kind'] == 'stairs'}
        self.assertIn(frozenset(('s:120:bar', 's:121:se')), pairs)
        self.assertIn(frozenset(('s:121:se', 's:122:bar')), pairs)

    def test_15c_accepted_points_121_tip_A_and_103_A(self):
        # А 121 (tip): площадка [516,506], проём [461,506], ось коридора [398,506] -> v132, без среза стены
        self.assertEqual(self.nodes['s:121:tip']['point'], [516.0, 506.0])
        w = [e for e in self.links['edges'] if e['kind'] == 'walk' and {e['a'], e['b']} == {'s:121:tip', 'j:121:v132'}]
        self.assertEqual(len(w), 1)
        self.assertEqual(w[0]['via'], [[461.0, 506.0], [398.0, 506.0]])
        self.assertEqual(self.all_nodes['j:121:v132']['point'], [393.6, 443.2])
        # А 103: [3505,329] -> порог [3545,329] -> тамбур 17 [3615,329] -> порог [3615,375] -> g139
        self.assertEqual(self.nodes['s:103:A']['point'], [3505.0, 329.0])
        w = [e for e in self.links['edges'] if e['kind'] == 'walk' and {e['a'], e['b']} == {'s:103:A', 'j:103:g139'}]
        self.assertEqual(len(w), 1)
        self.assertEqual(w[0]['via'], [[3545.0, 329.0], [3615.0, 329.0], [3615.0, 375.0]])
        self.assertEqual(self.all_nodes['j:103:g139']['point'], [3619.3, 466.7])
        # вертикали А 103 и особой лестницы 121 по-прежнему без via и на месте
        for a, b in (('s:104:A', 's:103:A'), ('s:103:A', 's:102:A'),
                     ('s:120:tip', 's:121:tip'), ('s:121:tip', 's:122:tip')):
            es = [e for e in self.links['edges'] if e['kind'] == 'stairs' and {e['a'], e['b']} == {a, b}]
            self.assertEqual(len(es), 1, (a, b))
            self.assertNotIn('via', es[0])

    def test_11_interfaces_for_extra_documented(self):
        doc = os.path.join(NAV, 'docs', 'GUK-LINKS.md')
        self.assertTrue(os.path.exists(doc), 'navigator/docs/GUK-LINKS.md missing')
        with open(doc, encoding='utf-8') as f:
            text = f.read()
        for token in ('s:106:G', 's:104:G', 's:119:arc', 's:119:bar', 's:121:se', 's:122:right',
                      's:122:corner', 's:122:bar', 'j:64:pal-N-end', 'j:64:pal-S-end', 'e:109:yard',
                      '501ю', '502ю', 'j:122:ex-fork', 'j:122:ex-hall', 'j:122:ex-tamb515',
                      '511ю', '513ю', '515ю', 'j:122:ex-arctop', 'j:122:ex-arcmid', 'j:122:ex-arcfoot',
                      '118', 'j:64:links_palS', 'j:119:links_palS', 'j:64:links_palN',
                      'j:106:links_palN', 'j:106:ex-gfork', '(6644,6460)', '(10092.5,6120)',
                      'по указанию владельца', 'обмеров и проверки доступности нет',
                      # лист 120 (p9): 43 комнаты, сквозной walk, дуга R=1010, 320.1ю через 320ю
                      'j:120:hall_fork', 'j:120:links_seam', 'j:120:arc7', 'j:120:v_vest',
                      'poi:120:339ю', 'p:120:cafe', 'p:120:wc', 'l:22:330аю', 'p:120:320.1ю',
                      'Вход в 320.1ю через 320ю.', 'R=1010', '43'):
            self.assertIn(token, text, f'GUK-LINKS.md missing {token}')

    # ---------------- лист 120: корректурный лист p9 (120.md) ----------------
    @staticmethod
    def P120(a, t):
        return [round(370 + 0.052 * (t - 720) + a, 1), round(t - 0.052 * a, 1)]

    @staticmethod
    def arc120(alpha):
        r = math.radians(alpha)
        return [round(3480.0 - 1010.0 * math.cos(r), 1), round(2710.0 - 1010.0 * math.sin(r), 1)]

    @staticmethod
    def polar120(pt):
        dx, dy = 3480.0 - pt[0], 2710.0 - pt[1]
        return math.hypot(dx, dy), math.degrees(math.atan2(dy, dx))

    def edge120(self, a, b, kind):
        cand = [e for e in self.links['edges'] if e['kind'] == kind and {e['a'], e['b']} == {a, b}]
        self.assertEqual(len(cand), 1, f'{a}<->{b} [{kind}]: {cand}')
        return cand[0]

    def edges120(self, a, b, kind=None):
        return [e for e in self.links['edges'] if (kind is None or e['kind'] == kind) and
                {e['a'], e['b']} == {a, b}]

    @staticmethod
    def _seg_int(p, q, a, b):
        def orient(x, y, z):
            return (x[0] - z[0]) * (y[1] - z[1]) - (x[1] - z[1]) * (y[0] - z[0])

        def on(x, y, z):
            return (min(x[0], y[0]) - 1e-9 <= z[0] <= max(x[0], y[0]) + 1e-9 and
                    min(x[1], y[1]) - 1e-9 <= z[1] <= max(x[1], y[1]) + 1e-9 and
                    abs(orient(x, y, z)) < 1e-7)

        d1, d2, d3, d4 = orient(p, q, a), orient(p, q, b), orient(a, b, p), orient(a, b, q)
        if ((d1 > 0) != (d2 > 0)) and ((d3 > 0) != (d4 > 0)):
            return True
        return on(p, q, a) or on(p, q, b) or on(a, b, p) or on(a, b, q)

    def _seg_hits_rect(self, p, q, rect):
        x1, y1, x2, y2 = rect
        corners = [(x1, y1), (x2, y1), (x2, y2), (x1, y2)]
        for a, b in zip(corners, corners[1:] + corners[:1]):
            if self._seg_int(p, q, a, b):
                return True
        return False

    def test_16_sheet120_nodes_on_new_axes(self):
        self.assertIsNotNone(self.upper, 'нет upper.json с 43 комнатами листа 120')
        cor_t = {'w773': 773, 'e810': 810, 'e977': 977, 'w978': 978, 'e1135': 1135, 'w1137': 1137,
                 'e1244': 1244, 'w1489': 1489, 'e1613': 1613, 'w1777': 1777, 'e1927': 1927,
                 'w1930': 1930, 'w2248': 2248, 'e2254': 2254, 'w2424': 2424, 'e2560': 2560}
        expected = {f'j:120:cor_{k}': self.P120(0, t) for k, t in cor_t.items()}
        expected['j:120:b_fork'] = self.P120(0, 2900)
        expected['j:120:low_west'] = [492.0, 3041.0]
        for x in (925, 961, 990, 1108, 1258, 1406, 1553, 1699, 1845, 2304):
            expected[f'j:120:low_{x}'] = [float(x), 3041.0]
        expected['j:120:v_fork'] = [2304.0, 2813.0]
        expected['j:120:v_vest'] = [2316.0, 2680.0]
        for k, al in enumerate(ARC_ALPHAS_120):
            expected[f'j:120:arc{k}'] = self.arc120(al)
        expected['j:120:gal_w'] = [3295.0, 1720.0]
        expected['j:120:gal_fork'] = [3680.0, 1720.0]
        expected['j:120:hall_fork'] = [3680.0, 1570.0]
        expected['j:120:links_seam'] = [3954.0, 1570.0]
        links120 = {n['id'] for n in self.links['nodes'] if n['sheet'] == 120}
        self.assertEqual(links120, set(expected), 'nodes links листа 120: только узлы-развилки и якорь шва')
        for nid, pt in expected.items():
            self.assertEqual(self.nodes[nid]['point'], pt, nid)
            self.assertEqual(self.nodes[nid]['kind'], 'junction', nid)
        self.assertFalse(any(':120:c_' in nid for nid in links120), 'старые узлы p3 удалены')
        # 43 комнаты листа 120 — в upper.json (kind room, access door), в links их нет
        upper120 = {n['id']: n for n in self.upper['nodes'] if n.get('sheet') == 120}
        self.assertEqual(set(upper120), ROOMS_120)
        self.assertEqual(len(upper120), 43)
        self.assertFalse(set(upper120) & set(links120))
        for nid, n in upper120.items():
            self.assertEqual((n['kind'], n.get('access')), ('room', 'door'), nid)
            self.assertEqual(n.get('building'), 22, nid)
            self.assertEqual(n.get('floor'), 3, nid)

    def test_17_sheet120_corridor_and_lower_walks(self):
        # --- западный коридор: ось P(0,t) и перпендикулярные ветви ровно в пороги
        axis = ['j:120:cor_w773', 'j:120:cor_e810', 'j:120:cor_e977', 'j:120:cor_w978',
                'j:120:cor_e1135', 'j:120:cor_w1137', 'j:120:cor_e1244', 'j:120:cor_w1489',
                'j:120:cor_e1613', 'j:120:cor_w1777', 'j:120:cor_e1927', 'j:120:cor_w1930',
                'j:120:cor_w2248', 'j:120:cor_e2254', 'j:120:cor_w2424', 'j:120:cor_e2560',
                'j:120:b_fork']
        for a, b in zip(axis, axis[1:]):
            e = self.edge120(a, b, 'walk')
            self.assertEqual(e.get('via', []), [], f'{a}→{b}: ось без via')
        # 300аю — порог [370,720] на верхнем конце оси
        e = self.edge120('l:22:300аю', 'j:120:cor_w773', 'walk')
        self.assertEqual(e.get('via', []), [])
        p300 = self.all_nodes['l:22:300аю']['point']
        self.assertLess(max(abs(p300[0] - 370), abs(p300[1] - 720)), 0.01, p300)
        # западная стена (a=-68), 312ю — через тамбур u14 и внутренний порог t=2248
        for room, t in WEST_COR_120:
            e = self.edge120(f'j:120:cor_w{t}', room, 'walk')
            pt = self.all_nodes[room]['point']
            if room == 'p:120:312ю':
                self.assertEqual(e.get('via'), [self.P120(-68, 2248)])
                self.assertEqual(e['via'], [[381.5, 2251.5]])
                exp = [370 + 0.052 * (2248 - 720) - 170, 2248 + 0.052 * 170]
                self.assertLess(max(abs(pt[0] - exp[0]), abs(pt[1] - exp[1])), 0.5, f'312ю не в порог: {pt}')
            else:
                self.assertEqual(e.get('via', []), [], room)
                exp = [370 + 0.052 * (t - 720) - 68, t + 0.052 * 68]
                self.assertLess(max(abs(pt[0] - exp[0]), abs(pt[1] - exp[1])), 0.5,
                                f'{room} не в порог P(-68,{t}): {pt}')
        # восточная стена (a=+68)
        for room, t in EAST_COR_120:
            e = self.edge120(f'j:120:cor_e{t}', room, 'walk')
            self.assertEqual(e.get('via', []), [], room)
            pt = self.all_nodes[room]['point']
            exp = [370 + 0.052 * (t - 720) + 68, t - 0.052 * 68]
            self.assertLess(max(abs(pt[0] - exp[0]), abs(pt[1] - exp[1])), 0.5,
                            f'{room} не в порог P(+68,{t}): {pt}')
        # А: s:120:tip → порог P(68,810) → ось P(0,810)
        e = self.edge120('s:120:tip', 'j:120:cor_e810', 'walk')
        self.assertEqual(e.get('via'), [[442.7, 806.5]])
        self.assertEqual(e['via'], [self.P120(68, 810)])
        # Б: развилка → порог P(124,2900) → s:120:corner; Столовая [423,2928] — один доступ от оси
        e = self.edge120('j:120:b_fork', 's:120:corner', 'walk')
        self.assertEqual(e.get('via'), [[607.4, 2893.6]])
        self.assertEqual(e['via'], [self.P120(124, 2900)])
        e = self.edge120('j:120:b_fork', 'p:120:cafe', 'walk')
        self.assertEqual(e.get('via', []), [])
        self.assertEqual(self.all_nodes['p:120:cafe']['point'], [423, 2928])
        # --- нижняя полоса: ось y=3041, переход от Б через (492,3041)
        low = ['j:120:low_west'] + [f'j:120:low_{x}' for x in
                                    (925, 961, 990, 1108, 1258, 1406, 1553, 1699, 1845, 2304)]
        e = self.edge120('j:120:b_fork', 'j:120:low_west', 'walk')
        self.assertEqual(e.get('via', []), [])
        for a, b in zip(low, low[1:]):
            e = self.edge120(a, b, 'walk')
            self.assertEqual(e.get('via', []), [], (a, b))
        for x in (925, 961, 990, 1108, 1258, 1406, 1553, 1699, 1845, 2304):
            self.assertEqual(self.nodes[f'j:120:low_{x}']['point'], [float(x), 3041.0])
        for x, room in LOW_NORTH_120:
            e = self.edge120(f'j:120:low_{x}', room, 'walk')
            self.assertEqual(e.get('via', []), [], room)
            pt = self.all_nodes[room]['point']
            self.assertLess(max(abs(pt[0] - x), abs(pt[1] - 2972)), 0.5, f'{room}: {pt}')
        for x, room in LOW_SOUTH_120:
            if room == 'p:120:320ю':
                e = self.edge120('j:120:low_1406', room, 'walk')
            else:
                e = self.edge120(f'j:120:low_{x}', room, 'walk')
            self.assertEqual(e.get('via', []), [], room)
            pt = self.all_nodes[room]['point']
            self.assertLess(max(abs(pt[0] - x), abs(pt[1] - 3110)), 0.5, f'{room}: {pt}')
        # --- 320.1ю: основной спуск с оси через порог 320ю + короткое прямое ребро 320ю↔320.1ю
        e = self.edge120('j:120:low_1406', 'p:120:320.1ю', 'walk')
        self.assertEqual(e.get('via'), [[1406.0, 3110.0], [1406.0, 3180.0]])
        e2 = self.edge120('p:120:320ю', 'p:120:320.1ю', 'walk')
        self.assertEqual(e2.get('via'), [[1406.0, 3180.0]])
        for edge in (e, e2):
            self.assertIn('Вход в 320.1ю через 320ю.', edge.get('note', ''), edge)
        self.assertNotIn([1406.0, 3041.0], e2.get('via', []), 'ребро 320ю↔320.1ю не выходит в коридор')
        self.assertEqual(self.all_nodes['p:120:320ю']['point'], [1406.0, 3110.0])
        self.assertEqual(self.all_nodes['p:120:320.1ю']['point'], [1481.0, 3180.0])
        # --- В, тамбур u47, вестибюль 325ю/325юв
        e = self.edge120('j:120:low_2304', 'j:120:v_fork', 'walk')
        self.assertEqual(e.get('via'), [[2304.0, 2906.0]])
        e = self.edge120('j:120:v_fork', 's:120:bar', 'walk')
        self.assertEqual(e.get('via'), [[2228.0, 2813.0]])
        e = self.edge120('j:120:v_fork', 'p:120:336ю', 'walk')
        self.assertEqual(e.get('via', []), [])
        p336 = self.all_nodes['p:120:336ю']['point']
        self.assertLess(max(abs(p336[0] - 2378), abs(p336[1] - 2808)), 0.5, p336)
        e = self.edge120('j:120:v_fork', 'j:120:v_vest', 'walk')
        self.assertEqual(e.get('via'), [[2316.0, 2710.0]])
        for room in ('p:120:325ю', 'p:120:325юв'):
            e = self.edge120('j:120:v_vest', room, 'walk')
            self.assertEqual(e.get('via', []), [], room)
        # 325ю — на наклонной оси делителя (2260,2710)—(2280,2526) при y=2660
        p325 = self.all_nodes['p:120:325ю']['point']
        self.assertLess(abs(p325[1] - 2660), 0.8, p325)
        x_div = 2260 + (2710 - p325[1]) * 20.0 / 184.0
        self.assertLess(abs(p325[0] - x_div), 0.8, p325)
        # 325юв — середина новой косой перегородки (2274,2578)—(2381,2594)
        pw = self.all_nodes['p:120:325юв']['point']
        self.assertLess(abs(pw[0] - 2328), 3.0, pw)
        y_wall = 2578 + (pw[0] - 2274) * 16.0 / 107.0
        self.assertLess(abs(pw[1] - y_wall), 1.5, pw)
        # --- общие инварианты walk листа 120: без дублей, без нулевых/микро участков
        seen_pairs = set()
        for e in self.links['edges']:
            if e['kind'] != 'walk' or e['a'] not in self.SHEET120_NODES or e['b'] not in self.SHEET120_NODES:
                continue
            key = frozenset((e['a'], e['b']))
            self.assertNotIn(key, seen_pairs, f'дубль walk {e["a"]}↔{e["b"]}')
            seen_pairs.add(key)
            pa = self.all_nodes[e['a']]['point']
            pb = self.all_nodes[e['b']]['point']
            pts = [pa] + list(e.get('via') or []) + [pb]
            for i, (p, q) in enumerate(zip(pts, pts[1:])):
                d = math.hypot(q[0] - p[0], q[1] - p[1])
                self.assertGreater(d, 0.5, f'{e["a"]}↔{e["b"]}: нулевой участок {p}→{q} (шаг {i})')

    def test_18_sheet120_arc_axis_R1010_and_via_step(self):
        self.assertEqual(ARC_ALPHAS_120, [4.5, 13.4, 23.3, 33.8, 43.2, 52.4, 62.4, 72.7])
        for k, al in enumerate(ARC_ALPHAS_120):
            pt = self.nodes[f'j:120:arc{k}']['point']
            r, a = self.polar120(pt)
            self.assertAlmostEqual(r, 1010.0, delta=0.2, msg=f'arc{k}: R')
            self.assertAlmostEqual(a, al, delta=0.1, msg=f'arc{k}: alpha')
            self.assertTrue(922.0 < r < 1100.0, f'arc{k}: вне коридора R=922..1100')
        max_step = 0.0
        for k in range(7):
            a_id, b_id = f'j:120:arc{k}', f'j:120:arc{k + 1}'
            e = self.edge120(a_id, b_id, 'walk')
            via = e.get('via') or []
            self.assertGreaterEqual(len(via), 1, f'{a_id}→{b_id}: via с шагом ≤5° обязателен')
            pts = [self.nodes[a_id]['point']] + via + [self.nodes[b_id]['point']]
            als = []
            for p in pts:
                r, al = self.polar120(p)
                self.assertAlmostEqual(r, 1010.0, delta=0.2, msg=f'{a_id}→{b_id} via {p}: R')
                self.assertTrue(922.0 < r < 1100.0, f'{a_id}→{b_id} via {p}: вне коридора')
                als.append(al)
            for x, y in zip(als, als[1:]):
                self.assertGreater(y - x, 0.0, f'{a_id}→{b_id}: угол должен монотонно расти')
                self.assertLessEqual(y - x, 5.0, f'{a_id}→{b_id}: шаг via {y - x:.3f}° > 5°')
                max_step = max(max_step, y - x)
        self.assertLessEqual(max_step, 5.0)
        self.assertGreater(max_step, 3.0, 'via действительно дробят дугу')
        # радиальные отводы ровно к порогам на R≈1100 (без via)
        for k, room in ARC_ROOMS_120:
            e = self.edge120(f'j:120:arc{k}', room, 'walk')
            self.assertEqual(e.get('via', []), [], room)
            node_pt = self.nodes[f'j:120:arc{k}']['point']
            door_pt = self.all_nodes[room]['point']
            r_n, a_n = self.polar120(node_pt)
            r_d, a_d = self.polar120(door_pt)
            self.assertAlmostEqual(a_d, a_n, delta=0.1, msg=f'{room}: отвод не радиальный ({a_n:.3f} vs {a_d:.3f})')
            self.assertAlmostEqual(a_d, ARC_ALPHAS_120[k], delta=0.1, msg=f'{room}: угол порога')
            self.assertAlmostEqual(r_d, 1099.7, delta=1.5, msg=f'{room}: порог не на R≈1100 ({r_d:.2f})')
            self.assertGreater(r_d, r_n)
        # у дуги нет посторонних walk: соседние узлы дуги, радиальные комнаты, вход из вестибюля и выход в галерею
        arc_ids = {f'j:120:arc{k}' for k in range(8)}
        rooms_with_arc = {r for _, r in ARC_ROOMS_120}
        for e in self.links['edges']:
            if e['kind'] != 'walk':
                continue
            if e['a'] in arc_ids or e['b'] in arc_ids:
                other = e['b'] if e['a'] in arc_ids else e['a']
                ok = other in arc_ids or other in rooms_with_arc or other in ('j:120:v_vest', 'j:120:gal_w')
                self.assertTrue(ok, f'посторонний walk у дуги: {e}')
        # конец дуги → [3295,1720]: плавное продолжение R=1010, шаг ≤5°
        e = self.edge120('j:120:arc7', 'j:120:gal_w', 'walk')
        via = e.get('via') or []
        self.assertGreaterEqual(len(via), 1)
        pts = [self.nodes['j:120:arc7']['point']] + via + [self.nodes['j:120:gal_w']['point']]
        als = []
        for i, p in enumerate(pts):
            r, al = self.polar120(p)
            if i < len(pts) - 1:
                self.assertAlmostEqual(r, 1010.0, delta=0.2, msg=f'arc7→gal_w via {p}: R')
            self.assertTrue(922.0 < r < 1100.0, p)
            als.append(al)
        for x, y in zip(als, als[1:]):
            self.assertGreater(y - x, 0.0)
            self.assertLessEqual(y - x, 5.0, f'arc7→gal_w шаг {y - x:.3f}°')
        self.assertEqual(self.nodes['j:120:gal_w']['point'], [3295.0, 1720.0])

    def test_19_sheet120_gallery_hall_and_no_guides(self):
        # На листе 120 нет заглушек guide/gap: все связи — walk (плюс вертикали/шов 77).
        for e in self.links['edges']:
            if e['kind'] in ('guide', 'gap') and ({e['a'], e['b']} & self.SHEET120_NODES):
                self.fail(f'на листе 120 осталась заглушка {e["kind"]}: {e}')
        # галерея u57 → 339аю → вверх через [3680,1642] в холл I
        e = self.edge120('j:120:gal_w', 'j:120:gal_fork', 'walk')
        self.assertEqual(e.get('via', []), [])
        e = self.edge120('j:120:gal_fork', 'p:120:339аю', 'walk')
        self.assertEqual(e.get('via', []), [])
        self.assertEqual(self.all_nodes['p:120:339аю']['point'], [3764.0, 1720.0])
        e = self.edge120('j:120:gal_fork', 'j:120:hall_fork', 'walk')
        self.assertEqual(e.get('via'), [[3680.0, 1642.0]])
        # шов 77: сквозной walk от развилки холла, без guide
        e = self.edge120('j:120:hall_fork', 'j:120:links_seam', 'walk')
        self.assertEqual(e.get('via', []), [])
        self.assertEqual(self.edges120('j:120:links_seam', 's:120:right', 'guide'), [])
        # 345 — дверь [3660,1271]
        e = self.edge120('j:120:hall_fork', 'p:120:345', 'walk')
        self.assertEqual(e.get('via', []), [])
        self.assertEqual(self.all_nodes['p:120:345']['point'], [3660.0, 1271.0])
        # I: мимо пилонов по y=1454, не пересекая их прямоугольники 27×47
        e = self.edge120('j:120:hall_fork', 's:120:right', 'walk')
        self.assertEqual(e.get('via'), [[3620.0, 1454.0]])
        pts = [self.nodes['j:120:hall_fork']['point']] + e['via'] + [self.all_nodes['s:120:right']['point']]
        pylons = [(3573.5, 1351.5, 3600.5, 1398.5), (3573.5, 1501.5, 3600.5, 1548.5)]
        for p, q in zip(pts, pts[1:]):
            for rect in pylons:
                self.assertFalse(self._seg_hits_rect(p, q, rect), f'отрезок {p}→{q} пересекает пилон {rect}')
        self.assertTrue(any(abs(p[1] - 1454.0) < 0.01 for p in pts[1:-1]), 'обход пилонов по y=1454')
        # 339ю — настоящая комната: ровно одно ребро-порог walk, без gap/guide
        touch = [e for e in self.links['edges'] if 'poi:120:339ю' in (e['a'], e['b'])]
        self.assertEqual(len(touch), 1, touch)
        self.assertEqual(touch[0]['kind'], 'walk')
        self.assertEqual({touch[0]['a'], touch[0]['b']}, {'j:120:arc7', 'poi:120:339ю'})
        self.assertEqual(touch[0].get('via', []), [])
        n339 = self.all_nodes['poi:120:339ю']
        self.assertEqual(n339['kind'], 'room')
        self.assertEqual(n339.get('access'), 'door')
        self.assertLess(max(abs(n339['point'][0] - 3153), abs(n339['point'][1] - 1660)), 0.5, n339['point'])
        # сквозные walk-цепочки: А → Б → низ → В → вестибюль → дуга → галерея → холл → I
        leg1 = ['s:120:tip', 'j:120:cor_e810', 'j:120:cor_e977', 'j:120:cor_w978',
                'j:120:cor_e1135', 'j:120:cor_w1137', 'j:120:cor_e1244', 'j:120:cor_w1489',
                'j:120:cor_e1613', 'j:120:cor_w1777', 'j:120:cor_e1927', 'j:120:cor_w1930',
                'j:120:cor_w2248', 'j:120:cor_e2254', 'j:120:cor_w2424', 'j:120:cor_e2560',
                'j:120:b_fork']
        leg2 = ['j:120:b_fork', 'j:120:low_west', 'j:120:low_925', 'j:120:low_961',
                'j:120:low_990', 'j:120:low_1108', 'j:120:low_1258', 'j:120:low_1406',
                'j:120:low_1553', 'j:120:low_1699', 'j:120:low_1845', 'j:120:low_2304',
                'j:120:v_fork', 'j:120:v_vest']
        leg3 = ['j:120:v_vest'] + [f'j:120:arc{k}' for k in range(8)] + [
            'j:120:gal_w', 'j:120:gal_fork', 'j:120:hall_fork', 's:120:right']
        for leg in (leg1, leg2, leg3):
            for a, b in zip(leg, leg[1:]):
                e = self.edge120(a, b, 'walk')
                self.assertEqual(e['kind'], 'walk')

    def test_20_sheet120_all_12_directions_inside_sheet_no_detours(self):
        # Граф развилок/лестниц листа 120 (только walk, без комнат) — дерево: 46 узлов, 45 рёбер.
        non_room = {n['id'] for n in self.links['nodes'] if n['sheet'] == 120} | {
            's:120:tip', 's:120:corner', 's:120:bar', 's:120:right'}
        self.assertEqual(len(non_room), 46)
        adj = collections.defaultdict(list)
        walk_count = 0
        for e in self.links['edges']:
            if e['kind'] == 'walk' and e['a'] in non_room and e['b'] in non_room:
                adj[e['a']].append(e['b'])
                adj[e['b']].append(e['a'])
                walk_count += 1
        self.assertEqual(walk_count, len(non_room) - 1, 'сеть развилок 120 — дерево без пустых петель')
        seen = {'s:120:tip'}
        q = collections.deque(['s:120:tip'])
        while q:
            u = q.popleft()
            for v in adj[u]:
                if v not in seen:
                    seen.add(v)
                    q.append(v)
        self.assertEqual(seen, non_room, 'все развилки и лестницы 120 связаны walk')
        TIP, COR, BAR, RGT = 's:120:tip', 's:120:corner', 's:120:bar', 's:120:right'
        tip_bfork = ['s:120:tip', 'j:120:cor_e810', 'j:120:cor_e977', 'j:120:cor_w978',
                     'j:120:cor_e1135', 'j:120:cor_w1137', 'j:120:cor_e1244', 'j:120:cor_w1489',
                     'j:120:cor_e1613', 'j:120:cor_w1777', 'j:120:cor_e1927', 'j:120:cor_w1930',
                     'j:120:cor_w2248', 'j:120:cor_e2254', 'j:120:cor_w2424', 'j:120:cor_e2560',
                     'j:120:b_fork']
        bfork_cor = ['j:120:b_fork', COR]
        bfork_vfork = ['j:120:b_fork', 'j:120:low_west', 'j:120:low_925', 'j:120:low_961',
                       'j:120:low_990', 'j:120:low_1108', 'j:120:low_1258', 'j:120:low_1406',
                       'j:120:low_1553', 'j:120:low_1699', 'j:120:low_1845', 'j:120:low_2304',
                       'j:120:v_fork']
        vfork_bar = ['j:120:v_fork', BAR]
        vfork_vest = ['j:120:v_fork', 'j:120:v_vest']
        vest_rgt = ['j:120:v_vest'] + [f'j:120:arc{k}' for k in range(8)] + [
            'j:120:gal_w', 'j:120:gal_fork', 'j:120:hall_fork', RGT]

        def rev(seq):
            return list(reversed(seq))

        def join(*legs):
            out = []
            for leg in legs:
                out.extend(leg if not out else leg[1:])
            return out

        expected = {
            (TIP, COR): join(tip_bfork, bfork_cor),
            (TIP, BAR): join(tip_bfork, bfork_vfork, vfork_bar),
            (TIP, RGT): join(tip_bfork, bfork_vfork, vfork_vest, vest_rgt),
            (COR, TIP): rev(join(tip_bfork, bfork_cor)),
            (COR, BAR): join(rev(bfork_cor), bfork_vfork, vfork_bar),
            (COR, RGT): join(rev(bfork_cor), bfork_vfork, vfork_vest, vest_rgt),
            (BAR, TIP): rev(join(tip_bfork, bfork_vfork, vfork_bar)),
            (BAR, COR): rev(join(rev(bfork_cor), bfork_vfork, vfork_bar)),
            (BAR, RGT): join(vfork_vest, vest_rgt),
            (RGT, TIP): rev(join(tip_bfork, bfork_vfork, vfork_vest, vest_rgt)),
            (RGT, COR): rev(join(rev(bfork_cor), bfork_vfork, vfork_vest, vest_rgt)),
            (RGT, BAR): rev(join(vfork_vest, vest_rgt)),
        }
        # BAR→RGT начинается с s:120:bar → v_fork (первое ребро vfork_bar в обратную сторону)
        expected[(BAR, RGT)] = join(rev(vfork_bar), vfork_vest, vest_rgt)
        expected[(RGT, BAR)] = rev(expected[(BAR, RGT)])
        self.assertEqual(len(expected), 12)
        for (a, b), want in expected.items():
            # BFS по walk-графу развилок (комнаты исключены)
            q = collections.deque([a])
            prev = {a: None}
            while q:
                u = q.popleft()
                if u == b:
                    break
                for v in adj[u]:
                    if v not in prev:
                        prev[v] = u
                        q.append(v)
            self.assertIn(b, prev, f'нет walk-пути {a}→{b}')
            seq, cur = [], b
            while prev[cur] is not None:
                seq.append(cur)
                cur = prev[cur]
            seq.append(a)
            got = list(reversed(seq))
            self.assertEqual(got, want, f'{a}→{b}: путь только по осям листа 120 без возврата и дублей')
            self.assertEqual(len(got), len(set(got)), f'{a}→{b}: пустая петля')
            for x, y in zip(got, got[1:]):
                self.assertEqual(self.edge120(x, y, 'walk')['kind'], 'walk')
            self.assertNotIn('poi:120:339ю', got)
            # ключевые направления без лишних детуров
            if (a, b) == (COR, BAR):
                self.assertEqual(got[:3], [COR, 'j:120:b_fork', 'j:120:low_west'])
                self.assertNotIn('j:120:cor_e2560', got, 'возврат по коридору к А запрещён')
            if (a, b) == (TIP, BAR):
                self.assertNotIn('j:120:v_vest', got)
            if (a, b) == (BAR, RGT):
                self.assertEqual(got[:3], [BAR, 'j:120:v_fork', 'j:120:v_vest'])

    def test_21_sheet120_p9_fresh_routes_via_checker(self):
        """Свежий прогон check_120_routes.mjs в tempfile: 12 лестниц, 339ю (ok), 43 комнаты, P0 320.1ю."""
        POI = 'poi:120:339ю'
        STAIRS = ('s:120:tip', 's:120:corner', 's:120:bar', 's:120:right')
        script = os.path.join(TOOLS, 'check_120_routes.mjs')
        self.assertTrue(os.path.exists(script), script)
        with tempfile.TemporaryDirectory(prefix='nav120_routes_') as td:
            out = os.path.join(td, 'routes_12_planJourney.json')
            proc = subprocess.run(['node', script, out], cwd=NAV, capture_output=True, text=True, timeout=180)
            self.assertEqual(proc.returncode, 0, f'{proc.stdout}\n{proc.stderr}')
            self.assertTrue(os.path.exists(out), f'чекер не записал {out}: {proc.stdout}\n{proc.stderr}')
            with open(out, encoding='utf-8') as f:
                proof = json.load(f)
        summ = proof['summary']
        for key in ('allOk', 'stairsAllOk', 'poiAllOk', 'roomsAllOk', 'p320AllOk'):
            self.assertIs(summ[key], True, (key, summ))
        self.assertEqual(summ['defects'], 0)
        self.assertEqual(summ['routes'], 12)
        self.assertEqual(len(proof['routes']), 12)
        pairs = set()
        for r in proof['routes']:
            self.assertIs(r['ok'], True, (r['from'], r['to']))
            self.assertEqual(r['status'], 'ok')
            self.assertEqual(r['kinds'], ['walk'], r)
            pairs.add((r['from'], r['to']))
            self.assertTrue(r['steps'] and r['steps'][0]['from'] == r['from'] and r['steps'][-1]['to'] == r['to'])
            for st in r['steps']:
                self.assertEqual(st['level'], 9103, 'шаг на листе 120 в составе 9103')
                self.assertEqual(st['kind'], 'walk')
                self.assertTrue(st['from'].startswith(('s:120:', 'j:120:')), st['from'])
                self.assertTrue(st['to'].startswith(('s:120:', 'j:120:')), st['to'])
        self.assertEqual(pairs, {(a, b) for a in STAIRS for b in STAIRS if a != b})
        # 339ю: туда-обратно от всех 4 лестниц и p:103:420 — ok, 0 gap, без guide/улицы/Портала
        self.assertEqual(summ['poiRoutes'], 10)
        expect_poi = {(a, POI) for a in STAIRS} | {(POI, a) for a in STAIRS} | {
            ('p:103:420', POI), (POI, 'p:103:420')}
        self.assertEqual({(r['from'], r['to']) for r in proof['poiRoutes']}, expect_poi)
        for r in proof['poiRoutes']:
            tag = (r['from'], r['to'])
            self.assertIs(r['ok'], True, tag)
            self.assertEqual(r['status'], 'ok', f'{tag}: 339ю теперь ok, не partial')
            self.assertEqual(r['gapCount'], 0, tag)
            self.assertEqual(r['kinds'].count('gap'), 0, tag)
            for bad in ('gap', 'guide', 'street', 'yard', 'exit', 'gate'):
                self.assertNotIn(bad, r['kinds'], f'{tag}: {bad}')
            uses420 = 'p:103:420' in tag
            allowed_levels = {9103, 9104} if uses420 else {9103}
            self.assertTrue(set(r['levels']) <= allowed_levels, (tag, r['levels']))
            if uses420:
                self.assertTrue(set(r['kinds']) <= {'walk', 'stairs', 'lift'}, r['kinds'])
            else:
                self.assertEqual(r['kinds'], ['walk'], r['kinds'])
            self.assertEqual((r['steps'][0]['from'], r['steps'][-1]['to']), (r['from'], r['to']), tag)
            if r['to'] == POI:
                last = r['steps'][-1]
                self.assertEqual((last['kind'], last['to'], last['level']), ('walk', POI, 9103), tag)
            else:
                first = r['steps'][0]
                self.assertEqual((first['kind'], first['from'], first['level']), ('walk', POI, 9103), tag)
            for si, st in enumerate(r['steps']):
                for end in (st['from'], st['to']):
                    self.assertFalse(end.startswith(('gate:', 'yard:', 'b:')), (tag, end))
                    self.assertNotEqual(end, 'e:75:main', f'{tag}: спуск в холл Портала')
                # 339ю — только начало (первый шаг) или конец (последний шаг), не транзит
                if not (tag[0] == POI and si == 0 and st['from'] == POI):
                    self.assertNotEqual(st['from'], POI, f'{tag}: транзит через 339ю')
                if not (tag[1] == POI and si == len(r['steps']) - 1 and st['to'] == POI):
                    self.assertNotEqual(st['to'], POI, f'{tag}: транзит через 339ю')
                if not uses420:
                    self.assertEqual(st['level'], 9103, f'{tag}: шаг не на листе 120')
                    for end in (st['from'], st['to']):
                        self.assertTrue(end == POI or end.startswith(('s:120:', 'j:120:')), end)
        # все 43 комнаты листа 120: туда-обратно от s:120:tip, только walk
        self.assertEqual(summ['rooms'], 43)
        self.assertEqual(summ['roomRoutes'], 86)
        self.assertEqual(len(proof['roomRoutes']), 86)
        self.assertEqual({r['room'] for r in proof['roomRoutes']}, ROOMS_120)
        for r in proof['roomRoutes']:
            self.assertIs(r['ok'], True, (r['from'], r['to']))
            self.assertEqual(r['status'], 'ok')
            self.assertEqual(r['kinds'], ['walk'])
        # P0: 320ю ↔ 320.1ю — прямой walk через [1406,3180] без выхода в коридор
        self.assertEqual(summ['p320Routes'], 2)
        self.assertEqual({(r['from'], r['to']) for r in proof['p320Routes']},
                         {('p:120:320ю', 'p:120:320.1ю'), ('p:120:320.1ю', 'p:120:320ю')})
        for r in proof['p320Routes']:
            self.assertIs(r['ok'], True, r)
            self.assertEqual(r['status'], 'ok')
            self.assertEqual(r['kinds'], ['walk'])
            self.assertAlmostEqual(r['lengthComposite'], 145 * 1.64, delta=1.0)
        self.assertIs(proof['descent']['ok'], True, proof['descent'])
        self.assertEqual(proof['descent']['kinds'], ['walk'])

    def test_22_sheet120_rooms_attach_as_leaves_except_320_pair(self):
        self.assertEqual(len(ROOMS_120), 43)
        sched = {r for r in ROOMS_120 if r.startswith('l:22:')}
        self.assertEqual(sched, {'l:22:300аю', 'l:22:306ю', 'l:22:309ю', 'l:22:329ю',
                                 'l:22:330аю', 'l:22:331ю', 'l:22:333ю', 'l:22:335ю'})
        for special in ('poi:120:339ю', 'p:120:cafe', 'p:120:wc'):
            self.assertIn(special, ROOMS_120)
        self.assertEqual(len([r for r in ROOMS_120 if r.startswith('p:120:')]), 34)
        self.assertFalse(any(r in self.nodes for r in ROOMS_120), 'комнаты 120 не дублируются в links')
        inc = collections.defaultdict(list)
        for e in self.links['edges']:
            if e['kind'] == 'walk' and e['a'] in ROOMS_120 and e['b'] in ROOMS_120:
                self.assertEqual({e['a'], e['b']}, {'p:120:320ю', 'p:120:320.1ю'},
                                 'единственное ребро между комнатами — 320ю↔320.1ю')
        for e in self.links['edges']:
            if e['a'] in ROOMS_120:
                inc[e['a']].append(e)
            if e['b'] in ROOMS_120:
                inc[e['b']].append(e)
        for room in sorted(ROOMS_120):
            want = 2 if room in ('p:120:320ю', 'p:120:320.1ю') else 1
            self.assertEqual(len(inc[room]), want, f'{room}: {[e["a"] + "↔" + e["b"] for e in inc[room]]}')
            for e in inc[room]:
                self.assertEqual(e['kind'], 'walk', room)
                other = e['b'] if e['a'] == room else e['a']
                if other not in ROOMS_120:
                    self.assertTrue(other.startswith('j:120:'), f'{room}: ребро не к развилке 120: {other}')
        # каждая комната достижима только через свой порог: нет рёбер-гидов/гэпов и нет комнат-посредников
        for e in self.links['edges']:
            if e['kind'] in ('guide', 'gap') and ({e['a'], e['b']} & ROOMS_120):
                self.fail(f'комната 120 с заглушкой {e["kind"]}: {e}')


if __name__ == '__main__':
    unittest.main(verbosity=2)
