#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Contract, seam, vertical and route tests for navigator/public/network/links.json."""
import collections
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
NET = os.path.join(ROOT, 'navigator', 'public', 'network')
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas', 'index.json')
COMP = os.path.join(ROOT, 'navigator', 'public', 'data', 'composites.json')
TOOLS = os.path.join(ROOT, 'navigator', 'tools', 'network', 'links')
sys.path.insert(0, TOOLS)
import build_links as bl  # noqa: E402

EXTERNAL_PALACE = {
    'j:64:pal-N-end': {'id': 'j:64:pal-N-end', 'sheet': 64, 'point': [1644, 168], 'kind': 'junction'},
    'j:64:pal-S-end': {'id': 'j:64:pal-S-end', 'sheet': 64, 'point': [2436, 168], 'kind': 'junction'},
}
FLOOR = {118: 1, 119: 2, 120: 3, 121: 4, 122: 5, 109: 1, 106: 2, 104: 3, 103: 4, 102: 5,
         75: 1, 76: 2, 77: 3, 78: 4, 79: 5}
BUILDING = {118: 22, 119: 22, 120: 22, 121: 22, 122: 22, 109: 21, 106: 21, 104: 21, 103: 21, 102: 21,
            75: 19, 76: 19, 77: 19, 78: 19, 79: 19}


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
        }
        self.assertEqual(pairs, expected)
        for e in seams:
            a, b = self.nodes[e['a']], self.nodes[e['b']]
            self.assertNotEqual(a['sheet'], b['sheet'])
            ca, cb = self.sheet_comp.get(a['sheet']), self.sheet_comp.get(b['sheet'])
            self.assertIsNotNone(ca)
            self.assertEqual(ca, cb, e)
            self.assertEqual(e.get('via', []), [])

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
            p = self.path(a, b)
            self.assertIsNotNone(p, f'no path {a} -> {b}')
            self.assertFalse(any(e['kind'] == 'gap' for _, _, e in p), f'gap in {a} -> {b}')
        # guide palace -> 119 идёт в j:119:palace, затем walk к s:119:arc
        p = self.path('j:64:pal-S-end', 's:119:arc')
        self.assertEqual(p[0][2]['kind'], 'guide')
        self.assertEqual(p[0][1], 'j:119:palace')
        # guide palace -> 106 идёт напрямую в s:106:G
        p = self.path('j:64:pal-N-end', 's:106:G')
        self.assertEqual(len(p), 1)
        self.assertEqual(p[0][2]['kind'], 'guide')

    def test_09_vertical_chains_reach(self):
        chains = [
            ('s:119:mid', 's:122:corner'), ('s:120:bar', 's:122:bar'),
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
        # Якоря 118/119/120/122 лежат на внешнем поле листа: никаких walk от них, только guide к целевой точке.
        expected = {
            'j:118:links_seam': 's:118:arc',
            'j:119:links_seam': 's:119:arc',
            'j:120:links_seam': 's:120:right',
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
        # на 4 этаже (121/78/103) seam-якоря уже внутри контура/открытий: там walk к коридору остаётся
        for seam_id, target in [('j:102:links_seam', 's:102:G'), ('j:109:links_seam', 's:109:G'),
                                ('j:106:links_seam', 's:106:G'), ('j:104:links_seam', 's:104:G')]:
            walks = [e for e in self.links['edges'] if e['kind'] == 'walk' and
                     {e['a'], e['b']} == {seam_id, target}]
            self.assertEqual(len(walks), 1, f'{seam_id} -> {target} walk expected')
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
        # gap к 502ю: точный текст в обе стороны, без walk и без 502аю-транзита
        gaps = [e for e in self.links['edges'] if e['kind'] == 'gap']
        self.assertEqual(len(gaps), 1)
        gp = gaps[0]
        self.assertEqual(gp['a'], 'j:122:links-502a-approach')
        self.assertEqual(gp['b'], 'p:122:502ю')
        self.assertEqual(gp['text'], 'У 502аю уточните вход в 502ю: на плане он показан из соседнего помещения')
        self.assertEqual(gp['back'], gp['text'])
        self.assertEqual(gp.get('via', []), [])
        self.assertIn(['p:122:502аю', 'p:122:502ю'], self.links['removeEdges'])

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
        pairs = {(e['a'], e['b'], e['kind']) for e in extra.get('edges', [])}
        undirected = {frozenset((e['a'], e['b'])): e['kind'] for e in extra.get('edges', [])}

        # extra подключает 5 этаж к нашим/базовым лестницам; links его файл не меняет
        self.assertIn(('s:122:corner', 'j:122:c1a', 'walk'), pairs)
        self.assertIn(('s:122:bar', 'j:122:ex-bar', 'walk'), pairs)
        self.assertIn(('j:122:ex-bar', 'j:122:c2b', 'walk'), pairs)

        # 515ю: s:122:right ↔ j:122:ex-tamb515 ↔ p:122:515ю
        self.assertIn('j:122:ex-tamb515', extra_nodes)
        self.assertEqual(undirected.get(frozenset(('s:122:right', 'j:122:ex-tamb515'))), 'walk')
        self.assertEqual(undirected.get(frozenset(('p:122:515ю', 'j:122:ex-tamb515'))), 'walk')
        # 513ю — отдельно через j:122:ex-t513 (и ex-f513), не через tamb515
        self.assertIn('j:122:ex-t513', extra_nodes)
        self.assertEqual(undirected.get(frozenset(('p:122:513ю', 'j:122:ex-t513'))), 'walk')
        self.assertEqual(undirected.get(frozenset(('j:122:ex-f513', 'j:122:ex-t513'))), 'walk')
        self.assertIsNone(undirected.get(frozenset(('p:122:513ю', 'p:122:515ю'))))
        self.assertIsNone(undirected.get(frozenset(('j:122:ex-t513', 'j:122:ex-tamb515'))))
        self.assertIsNone(undirected.get(frozenset(('s:122:right', 'p:122:513ю'))))
        self.assertIsNone(undirected.get(frozenset(('s:122:bar', 'p:122:515ю'))))

        # запрет убранного несуществующего прохода через 513ю/515ю
        forbidden = {'j:122:ex-arctop', 'j:122:ex-arcmid', 'j:122:ex-arcfoot'}
        self.assertFalse(forbidden & set(extra_nodes), 'extra must not contain ex-arctop/mid/foot')
        for e in extra.get('edges', []):
            self.assertFalse({e['a'], e['b']} & forbidden, f'extra edge uses forbidden node: {e}')
        self.assertFalse(forbidden & set(self.all_nodes), 'applied layers must not contain ex-arctop/mid/foot')
        self.assertFalse(forbidden & set(self.nodes), 'links must not contain ex-arctop/mid/foot')
        for e in self.links['edges']:
            self.assertFalse({e['a'], e['b']} & forbidden, f'links edge uses forbidden node: {e}')

        # связи links ↔ extra на 5 этаже: right/tamb515/515ю и bar/ex-bar/f513/t513/513ю
        p515 = self.path('s:122:right', 'p:122:515ю')
        self.assertIsNotNone(p515)
        self.assertEqual([x for u, v, _ in p515 for x in (u, v)][:1] + [p515[-1][1]], ['s:122:right', 'p:122:515ю'])
        self.assertIn('j:122:ex-tamb515', [x for u, v, _ in p515 for x in (u, v)])
        self.assertNotIn('j:122:ex-t513', [x for u, v, _ in p515 for x in (u, v)])
        p513 = self.path('s:122:bar', 'p:122:513ю')
        self.assertIsNotNone(p513)
        nodes513 = [x for u, v, _ in p513 for x in (u, v)]
        self.assertIn('j:122:ex-t513', nodes513)
        self.assertIn('j:122:ex-f513', nodes513)
        self.assertNotIn('j:122:ex-tamb515', nodes513)

        # реальный путь 513ю → 515ю идёт по этажам 5→4→5 (не по 5 этажу)
        p = self.path('p:122:513ю', 'p:122:515ю')
        self.assertIsNotNone(p, 'no real 513ю -> 515ю route via 5→4→5')
        stairs_pairs = [frozenset((e['a'], e['b'])) for _, _, e in p if e['kind'] == 'stairs']
        self.assertIn(frozenset(('s:122:bar', 's:121:se')), stairs_pairs, 'need 5→4 stair down')
        self.assertIn(frozenset(('s:121:arc', 's:122:right')), stairs_pairs, 'need 4→5 stair up')
        self.assertIsNone(self.path('p:122:513ю', 'p:122:515ю', kinds={'walk'}),
                          'no walk-only 5F passage 513ю -> 515ю')

        # в links нет walk от s:122:corner/s:122:bar — это зона extra
        for sid in ('s:122:corner', 's:122:bar'):
            self.assertFalse(any(e['kind'] == 'walk' and sid in (e['a'], e['b']) for e in self.links['edges']), sid)

    def test_11_interfaces_for_extra_documented(self):
        doc = os.path.join(ROOT, 'navigator', 'docs', 'GUK-LINKS.md')
        self.assertTrue(os.path.exists(doc), 'navigator/docs/GUK-LINKS.md missing')
        with open(doc, encoding='utf-8') as f:
            text = f.read()
        for token in ('s:106:G', 's:104:G', 's:119:arc', 's:122:right', 's:122:corner', 's:122:bar',
                      'j:64:pal-N-end', 'j:64:pal-S-end', 'e:109:yard', '501ю', '502ю',
                      'j:122:ex-tamb515', 'j:122:ex-t513', '513ю', '515ю',
                      'j:122:ex-arctop', 'j:122:ex-arcmid', 'j:122:ex-arcfoot'):
            self.assertIn(token, text, f'GUK-LINKS.md missing {token}')


if __name__ == '__main__':
    unittest.main(verbosity=2)
