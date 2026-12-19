#!/usr/bin/env python3
"""Автономные проверки модуля local_stairs (локальные марши и врезки p12).

Модуль проверяется на копии контракта build_palace.py в памяти: реальные
build_palace.py и public/network/palace.json не импортируются и не меняются.
Чертёж: .studio/nav-ref/p12/local.md.

Запуск из корня:
  .studio/atlas/venv/bin/python -B -m unittest discover -s navigator/tests/network/palace -p 'test_local_stairs.py' -v
"""
import inspect
import json
import os
import re
import sys
import unittest
from collections import deque

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
MODDIR = os.path.join(ROOT, 'navigator', 'tools', 'network', 'palace')
OTHER = os.path.join(ROOT, 'navigator', 'public', 'network', 'other.json')
if MODDIR not in sys.path:
    sys.path.insert(0, MODDIR)

from local_stairs import add_local  # noqa: E402

# Этажи и здания — как их должен знать build_palace.py после интеграции p12.
FLOOR = {62: '1', 64: '2', 111: '3', 67: '2', 68: '3', 113: '2 антр',
         66: '1', 71: '1 антр'}
BUILDING = {62: 15, 64: 15, 111: 15, 67: 17, 68: 17, 113: 15, 66: 17, 71: 17}


def J(sheet, name):
    return 'j:%d:loc-%s' % (sheet, name)


EXPECTED_PATCHES = {
    # 64, коридор 102 и блок 215/213; 212 и 215.3 сюда не входят
    'p:64:214': (3872, 718), 'p:64:215': (3826, 683), 'p:64:215.1': (3783, 683),
    'p:64:215.2': (3804, 665), 'p:64:216': (3872, 649), 'p:64:218': (3872, 551),
    'p:64:213': (3968, 474),
    # 111, холл 313.6
    'p:111:313.6': (3821, 676), 'p:111:313.4': (3784, 600), 'p:111:313.3': (3920, 599),
    'p:111:313.2': (3941, 654), 'p:111:313.5': (3920, 513),
    # 113, антресоль 2 этажа
    'p:113:213.а1': (3772, 477),
    # 67 / 68, Клубный корпус
    'p:67:249.3': (1893, 613), 'p:67:249.6': (1893, 744),
    'p:68:349': (1228, 680), 'p:68:349.6': (851, 774), 'p:68:349.1': (713, 590),
    'p:68:349.2': (1286, 332), 'p:68:349.3': (2725, 288), 'p:68:349.5': (1286, 1012),
    'p:68:349.4': (2725, 1074),
    # 66 / 71, внутренний марш у 178 (обособленный блок)
    'p:66:178': (2628, 262), 'p:66:178.3': (2821, 569),
    'p:66:178.2': (2821, 856), 'p:66:178.1': (2866, 1036),
    'p:71:178.а1': (2817, 740), 'p:71:178.а2': (2761, 1186),
}

KEY_JUNCTIONS = {
    J(64, '215-736'): (3851, 736), J(64, '215-718'): (3851, 718),
    J(64, '215-713'): (3851, 713), J(64, '215-683'): (3851, 683),
    J(64, '215-649'): (3851, 649), J(64, '215-551'): (3851, 551),
    J(64, '215-510'): (3851, 510), J(64, '215-gate'): (3831, 683),
    J(64, '215-in'): (3804, 683), J(64, '213-corner'): (3968, 510),
    J(111, '3136-gate'): (3816, 676), J(111, '3136-676'): (3850, 676),
    J(111, '3136-600'): (3850, 600), J(111, '3136-513'): (3850, 513),
    J(111, '3133-gate'): (3915, 600), J(111, '3133-in'): (3941, 629),
    J(67, '249-1893'): (1893, 680), J(67, '249-1827'): (1827, 680),
    J(68, '349-land'): (1286, 572), J(68, '349-mid'): (1286, 680),
    J(68, '349-gate'): (1233, 680), J(68, '349-in851'): (851, 680),
    J(68, '349-in713'): (713, 680), J(68, '349-gate2'): (1286, 337),
    J(68, '349-north'): (1286, 287), J(68, '349-gate5'): (1286, 1007),
    J(68, '349-sw'): (1286, 1069),
    J(66, '178-br'): (2628, 268), J(66, '178-c469'): (2628, 469),
    J(66, '178-corr'): (2866, 469), J(66, '178-569'): (2866, 569),
    J(66, '178-856'): (2866, 856),
    J(71, '178-a'): (2854, 235), J(71, '178-b'): (2862, 235),
    J(71, '178-740'): (2862, 740), J(71, '178-1154'): (2862, 1154),
    J(71, '178-2780a'): (2780, 1154), J(71, '178-2780b'): (2780, 1186),
}

STAIRS_NODES = {
    's:64:215': (64, (3808, 713)), 's:111:215': (111, (3811, 676)),
    's:64:218': (64, (3770, 510)), 's:113:218': (113, (3768, 502)),
    's:67:249': (67, (1827, 572)), 's:68:249': (68, (1320, 572)),
    's:66:178': (66, (2628, 173)), 's:71:178': (71, (2854, 173)),
}

# a -> b: (text вверх/вперёд, back обратно)
STAIRS = {
    's:64:215': ('s:111:215',
                 'По малой лестнице у 215 поднимитесь на 3 этаж, к 313.6.',
                 'По малой лестнице у 313.6 спуститесь на 2 этаж, к 215.'),
    's:64:218': ('s:113:218',
                 'По малой лестнице дальше 218 поднимитесь на антресоль 2 этажа, к 213.а1.',
                 'Спуститесь с антресоли 2 этажа по малой лестнице у 213.а1 на 2 этаж, к 218.'),
    's:67:249': ('s:68:249',
                 'По малой лестнице у 249.3 поднимитесь на 3 этаж к 349.',
                 'По малой лестнице у 349 спуститесь на 2 этаж к 249.3 и маятнику Фуко.'),
    's:66:178': ('s:71:178',
                 'По малой лестнице в 178 поднимитесь на антресоль 1 этажа.',
                 'По малой лестнице спуститесь с антресоли 1 этажа в 178.'),
}

# Сквозные walk-рёбра, проходящие порог точкой via.
VIA = [
    ((J(64, '215-683'), J(64, '215-649')), [[3852, 662]]),
    ((J(64, '215-gate'), J(64, '215-in')), [[3826, 683]]),
    ((J(64, '215-713'), 's:64:215'), [[3826, 713]]),
    ((J(64, '215-510'), 's:64:218'), [[3787, 510]]),
    ((J(64, '213-corner'), 'p:64:213'), [[3968, 489]]),
    ((J(111, '3136-gate'), J(111, '3136-676')), [[3821, 676]]),
    ((J(111, '3133-gate'), J(111, '3133-in')), [[3920, 599]]),
    (('s:113:218', 'p:113:213.а1'), [[3772, 491]]),
    ((J(67, '249-1827'), 's:67:249'), [[1827, 665], [1827, 609]]),
    ((J(68, '349-gate'), J(68, '349-in851')), [[1228, 680]]),
    ((J(68, '349-gate2'), J(68, '349-north')), [[1286, 332]]),
    ((J(68, '349-north'), 'p:68:349.3'), [[2710, 287]]),
    ((J(68, '349-gate5'), J(68, '349-sw')), [[1286, 1012]]),
    ((J(68, '349-sw'), 'p:68:349.4'), [[2710, 1069]]),
    ((J(66, '178-br'), 's:66:178'), [[2628, 262], [2628, 223]]),
    (('p:66:178', 's:66:178'), [[2628, 223]]),
]

DIRECT = [
    (J(64, '215-718'), 'p:64:214'), (J(64, '215-649'), 'p:64:216'),
    (J(64, '215-551'), 'p:64:218'), (J(64, '215-in'), 'p:64:215.1'),
    (J(64, '215-in'), 'p:64:215.2'),
    (J(111, '3136-600'), 'p:111:313.4'), (J(111, '3133-in'), 'p:111:313.2'),
    (J(111, '3136-513'), 'p:111:313.5'),
    (J(67, '249-1893'), 'p:67:249.3'), (J(67, '249-1893'), 'p:67:249.6'),
    (J(68, '349-in851'), 'p:68:349.6'), (J(68, '349-in713'), 'p:68:349.1'),
    (J(66, '178-br'), 'p:66:178'), (J(66, '178-br'), J(66, '178-c469')),
    (J(66, '178-c469'), J(66, '178-corr')), (J(66, '178-corr'), J(66, '178-569')),
    (J(66, '178-569'), J(66, '178-856')), (J(66, '178-856'), 'p:66:178.1'),
    (J(66, '178-569'), 'p:66:178.3'), (J(66, '178-856'), 'p:66:178.2'),
    ('s:71:178', J(71, '178-a')), (J(71, '178-a'), J(71, '178-b')),
    (J(71, '178-b'), J(71, '178-740')), (J(71, '178-740'), 'p:71:178.а1'),
    (J(71, '178-740'), J(71, '178-1154')), (J(71, '178-1154'), J(71, '178-2780a')),
    (J(71, '178-2780a'), J(71, '178-2780b')), (J(71, '178-2780b'), 'p:71:178.а2'),
    # вторые прямые локальные walk внутрь для семи хабов
    ('p:64:215', J(64, '215-in')),
    ('p:111:313.6', J(111, '3136-676')),
    ('p:111:313.3', J(111, '3133-in')),
    ('p:68:349', J(68, '349-in851')),
    ('p:68:349.2', J(68, '349-north')),
    ('p:68:349.5', J(68, '349-sw')),
]

# Хаб -> (узел подхода, внутренний узел, порог, via прямой walk внутрь).
# Узел подхода за 4–6 px до порога; у хаба ровно две связи: отвод к узлу
# подхода и прямая локальная walk внутрь блока.
HUBS = {
    'p:64:215': (J(64, '215-gate'), J(64, '215-in'), (3826, 683), None),
    'p:111:313.6': (J(111, '3136-gate'), J(111, '3136-676'), (3821, 676), None),
    'p:111:313.3': (J(111, '3133-gate'), J(111, '3133-in'), (3920, 599), None),
    'p:68:349': (J(68, '349-gate'), J(68, '349-in851'), (1228, 680), None),
    'p:68:349.2': (J(68, '349-gate2'), J(68, '349-north'), (1286, 332), None),
    'p:68:349.5': (J(68, '349-gate5'), J(68, '349-sw'), (1286, 1012), None),
    'p:66:178': (J(66, '178-br'), 's:66:178', (2628, 262), [[2628, 223]]),
}


class Harness(object):
    """Копия контракта node/junction/edge/patch из build_palace.py в памяти."""

    def __init__(self, seed='normal'):
        self.nodes = []
        self.edges = []
        self.patches = []
        self._node_ids = set()
        # Прежние якоря листов 64 и 67 (координаты не должны меняться).
        self.junction(64, 'pal-Ecorr', 3843, 776)
        self.junction(67, 'pal-ring-NW', 1990, 620)
        self.junction(67, 'pal-ring-W', 1915, 680)
        self.junction(67, 'pal-w1', 1750, 680)
        self.junction(67, 'pal-w2', 1560, 680)
        self.edge('j:67:pal-ring-NW', 'j:67:pal-ring-W', 'walk')
        if seed in ('normal', 'double'):
            self.edge('j:67:pal-ring-W', 'j:67:pal-w1', 'walk')
        if seed == 'double':
            self.edge('j:67:pal-ring-W', 'j:67:pal-w1', 'walk')
        if seed == 'other':
            self.edge('j:67:pal-ring-W', 'j:67:pal-w2', 'walk')
        self.edge('j:67:pal-w1', 'j:67:pal-w2', 'walk')
        self.seed_edges = list(self.edges)
        self.seed_nodes = {n['id']: dict(n) for n in self.nodes}

    @staticmethod
    def pt(x, y):
        x = round(float(x), 1)
        y = round(float(y), 1)
        return [int(x) if x == int(x) else x, int(y) if y == int(y) else y]

    def node(self, nid, sheet, kind, p, label=None, aliases=None, note=None,
             access=None, center=None):
        if nid in self._node_ids:
            raise ValueError('duplicate node ' + nid)
        n = {
            'id': nid, 'sheet': sheet, 'floor': FLOOR[sheet],
            'point': self.pt(*p), 'kind': kind, 'building': BUILDING[sheet],
        }
        if access is not None:
            n['access'] = access
        if label is not None:
            n['label'] = label
        if aliases:
            n['aliases'] = list(aliases)
        if center is not None:
            n['center'] = self.pt(*center)
        if note:
            n['note'] = note
        self._node_ids.add(nid)
        self.nodes.append(n)
        return nid

    def junction(self, sheet, name, x, y, note=None):
        return self.node('j:%d:%s' % (sheet, name), sheet, 'junction', (x, y), note=note)

    def edge(self, a, b, kind='walk', via=None, text=None, back=None, note=None):
        e = {'a': a, 'b': b, 'kind': kind}
        if via:
            e['via'] = [self.pt(*p) for p in via]
        if text is not None:
            e['text'] = text
            e['back'] = back
        if note:
            e['note'] = note
        self.edges.append(e)
        return e

    def patch(self, room_id, x, y, note=None):
        p = {'id': room_id, 'access': 'door', 'point': self.pt(x, y)}
        if note:
            p['note'] = note
        self.patches.append(p)
        return room_id

    def install(self):
        add_local(self.node, self.junction, self.edge, self.patch, self.edges)
        return self


def _orient(a, b, c):
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])


def _on_seg(a, b, p):
    return (min(a[0], b[0]) - 1e-9 <= p[0] <= max(a[0], b[0]) + 1e-9
            and min(a[1], b[1]) - 1e-9 <= p[1] <= max(a[1], b[1]) + 1e-9)


def _segs_intersect(a, b, c, d):
    o1, o2 = _orient(a, b, c), _orient(a, b, d)
    o3, o4 = _orient(c, d, a), _orient(c, d, b)
    if (((o1 > 1e-9 and o2 < -1e-9) or (o1 < -1e-9 and o2 > 1e-9))
            and ((o3 > 1e-9 and o4 < -1e-9) or (o3 < -1e-9 and o4 > 1e-9))):
        return True
    if abs(o1) <= 1e-9 and _on_seg(a, b, c):
        return True
    if abs(o2) <= 1e-9 and _on_seg(a, b, d):
        return True
    if abs(o3) <= 1e-9 and _on_seg(c, d, a):
        return True
    if abs(o4) <= 1e-9 and _on_seg(c, d, b):
        return True
    return False


class LocalStairsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.g = Harness('normal').install()
        cls.nodes = {n['id']: n for n in cls.g.nodes}
        cls.edges = cls.g.edges
        cls.patches = {p['id']: p for p in cls.g.patches}
        with open(OTHER, encoding='utf-8') as f:
            other = json.load(f)
        cls.other = {n['id']: n for n in other['nodes']}
        cls.patched = set(cls.patches)

        merged = {nid: dict(n) for nid, n in cls.other.items()}
        for n in cls.g.nodes:
            merged[n['id']] = dict(n)
        for p in cls.g.patches:
            m = dict(merged[p['id']])
            m['access'] = 'door'
            m['point'] = list(p['point'])
            merged[p['id']] = m
        cls.merged = merged

        cls.adj = {}
        cls.edge_by_pair = {}
        for e in cls.edges:
            cls.adj.setdefault(e['a'], []).append(e['b'])
            cls.adj.setdefault(e['b'], []).append(e['a'])
            cls.edge_by_pair[frozenset((e['a'], e['b']))] = e

    # ---------- helpers
    def edge_between(self, a, b):
        e = self.edge_by_pair.get(frozenset((a, b)))
        self.assertIsNotNone(e, 'нет ребра %s — %s' % (a, b))
        return e

    def points(self, e):
        return ([tuple(self.merged[e['a']]['point'])]
                + [tuple(p) for p in e.get('via', [])]
                + [tuple(self.merged[e['b']]['point'])])

    def is_room(self, nid):
        return nid.startswith('p:') or nid.startswith('poi:')

    def route(self, start, target):
        q = deque([(start, [start])])
        seen = {start}
        while q:
            u, p = q.popleft()
            if u == target:
                return p
            if u != start and self.is_room(u):
                continue
            for v in self.adj.get(u, []):
                if v not in seen:
                    seen.add(v)
                    q.append((v, p + [v]))
        return None

    def kinds(self, path):
        return [self.edge_between(a, b)['kind'] for a, b in zip(path, path[1:])]

    def walk_segments(self, sheet=None):
        out = []
        for e in self.edges:
            if e['kind'] != 'walk':
                continue
            if sheet is not None and self.merged[e['a']]['sheet'] != sheet:
                continue
            pts = self.points(e)
            for p1, p2 in zip(pts, pts[1:]):
                out.append((e, p1, p2))
        return out

    # ---------- 1. API и удаление старого ребра
    def test_01_api_and_legacy_edge_removed(self):
        params = list(inspect.signature(add_local).parameters)
        self.assertEqual(params, ['node', 'junction', 'edge', 'patch', 'edges'])

        old = frozenset(('j:67:pal-ring-W', 'j:67:pal-w1'))
        self.assertNotIn(old, self.edge_by_pair,
                         'прямое ребро ring-W — w1 должно быть удалено')
        direct = [e for e in self.edges
                  if {e['a'], e['b']} == {'j:67:pal-ring-W', 'j:67:pal-w1'}]
        self.assertEqual(direct, [])

        # старые узлы не двигаются, прочие прежние рёбра на месте
        for nid, pt in (('j:64:pal-Ecorr', [3843, 776]),
                        ('j:67:pal-ring-W', [1915, 680]),
                        ('j:67:pal-w1', [1750, 680]),
                        ('j:67:pal-ring-NW', [1990, 620]),
                        ('j:67:pal-w2', [1560, 680])):
            self.assertEqual(self.nodes[nid]['point'], pt, nid)
        self.assertIn(frozenset(('j:67:pal-ring-NW', 'j:67:pal-ring-W')), self.edge_by_pair)
        self.assertIn(frozenset(('j:67:pal-w1', 'j:67:pal-w2')), self.edge_by_pair)
        self.assertIn(frozenset(('j:64:pal-Ecorr', J(64, '215-736'))), self.edge_by_pair)

        # врезка вместо прямого ребра: ring-W — [1893,680] — [1827,680] — w1
        self.assertEqual(self.nodes[J(67, '249-1893')]['point'], [1893, 680])
        self.assertEqual(self.nodes[J(67, '249-1827')]['point'], [1827, 680])
        for a, b in ((J(67, '249-1893'), 'j:67:pal-ring-W'),
                     (J(67, '249-1893'), J(67, '249-1827')),
                     (J(67, '249-1827'), 'j:67:pal-w1')):
            self.assertEqual(self.edge_between(a, b)['kind'], 'walk')

    def test_02_legacy_edge_must_be_exactly_one(self):
        for seed in ('absent', 'double', 'other'):
            g = Harness(seed)
            before_edges = [dict(e) for e in g.edges]
            before_nodes = len(g.nodes)
            with self.assertRaises(ValueError, msg=seed):
                g.install()
            self.assertEqual(g.edges, before_edges, seed)
            self.assertEqual(len(g.nodes), before_nodes, seed)
            self.assertEqual(g.patches, [], seed)

    # ---------- 3. Патчи
    def test_03_patches_exact(self):
        self.assertEqual(self.g.patches and set(self.patches), set(EXPECTED_PATCHES))
        self.assertEqual(len(self.g.patches), len(EXPECTED_PATCHES), 'duplicate patch')
        for rid, xy in EXPECTED_PATCHES.items():
            p = self.patches[rid]
            self.assertEqual(p['access'], 'door', rid)
            self.assertEqual(p['point'], list(xy), rid)
            self.assertTrue(p.get('note'), rid)
            self.assertTrue(set(p) <= {'id', 'access', 'point', 'note'}, rid)
            base = self.other[rid]
            self.assertEqual(base['kind'], 'room', rid)
            self.assertEqual(p['id'].split(':')[1], str(base['sheet']), rid)
            self.assertEqual(self.merged[rid]['center'], base['center'], 'center preserved ' + rid)
            if rid in HUBS:
                gate, inner, _thr, _iv = HUBS[rid]
                self.assertEqual(sorted(self.adj[rid]), sorted([gate, inner]), rid)
                self.assertEqual(len(self.adj[rid]), 2, rid + ' must have exactly two local edges')
            else:
                self.assertEqual(len(self.adj[rid]), 1, rid + ' must have exactly one door edge')
                nb = self.adj[rid][0]
                self.assertTrue(nb.startswith('j:') or nb.startswith('s:'), rid)
                if nb.startswith('j:'):
                    self.assertEqual(self.nodes[nb]['kind'], 'junction', rid)
                else:
                    self.assertEqual(nb, 's:113:218', rid)
                    self.assertEqual(self.nodes[nb]['kind'], 'stairs', rid)
        # 212 и 215.3 не трогаем: 212 ведёт palace, 215.3 не открывается прямо в коридор
        for rid in ('p:64:212', 'p:64:215.3'):
            self.assertNotIn(rid, self.patches)
            self.assertEqual(self.adj.get(rid, []), [], rid)
        # дополнительные связи только к подтверждённым порогам
        touched = set(self.patched)
        connected_rooms = {n for e in self.edges for n in (e['a'], e['b']) if self.is_room(n)}
        self.assertEqual(connected_rooms, touched,
                         'ребро касается непропатченной комнаты или 212')

    # ---------- 4. Структура графа
    def test_04_graph_contract(self):
        ids = [n['id'] for n in self.g.nodes]
        self.assertEqual(len(ids), len(set(ids)))
        for n in self.g.nodes:
            self.assertIn(n['sheet'], FLOOR, n['id'])
            self.assertEqual(n['kind'], 'junction' if n['id'].startswith('j:') else 'stairs', n['id'])
            self.assertEqual(n['building'], BUILDING[n['sheet']], n['id'])
            self.assertEqual(n['floor'], FLOOR[n['sheet']], n['id'])
            if n['kind'] == 'stairs':
                self.assertTrue(n.get('label'), n['id'])
                self.assertEqual(n['id'], 's:%d:%s' % (n['sheet'], n['id'].rsplit(':', 1)[1]), n['id'])
        self.assertEqual(set(ids) - set(self.g.seed_nodes), set(KEY_JUNCTIONS) | set(STAIRS_NODES))
        for nid, xy in KEY_JUNCTIONS.items():
            self.assertEqual(self.nodes[nid]['point'], list(xy), nid)
        for nid, (sheet, xy) in STAIRS_NODES.items():
            self.assertEqual((self.nodes[nid]['sheet'], self.nodes[nid]['point']), (sheet, list(xy)), nid)

        seen = set()
        for e in self.edges:
            a, b, kind = e['a'], e['b'], e['kind']
            self.assertIn(a, self.merged, e)
            self.assertIn(b, self.merged, e)
            self.assertNotEqual(a, b)
            key = frozenset((a, b))
            self.assertNotIn(key, seen, 'duplicate edge %r' % (e,))
            seen.add(key)
            self.assertIn(kind, ('walk', 'stairs'), e)
            sa, sb = self.merged[a]['sheet'], self.merged[b]['sheet']
            if kind == 'walk':
                self.assertEqual(sa, sb, e)
                if e.get('text'):
                    self.assertTrue(e.get('back'), e)
            else:
                self.assertNotEqual(sa, sb, e)
                self.assertEqual(self.nodes[a]['building'], self.nodes[b]['building'], e)
                self.assertEqual(a.rsplit(':', 1)[1], b.rsplit(':', 1)[1], e)
                self.assertTrue(e.get('text') and e.get('back'), e)
                self.assertNotIn('via', e)
            # никаких нулевых сегментов
            pts = self.points(e)
            for p1, p2 in zip(pts, pts[1:]):
                self.assertNotEqual(p1, p2, e)
        # у семи хабов ровно по две связи, у остальных пропатченных комнат — ровно одна
        for rid in self.patched:
            self.assertEqual(len(self.adj[rid]), 2 if rid in HUBS else 1, rid)

    # ---------- 5. Хабы: отвод к узлу подхода + прямая walk внутрь; линия через порог в via
    def test_05_hub_leaves(self):
        for room, (gate, inner, thr, inward_via) in HUBS.items():
            nbrs = self.adj[room]
            self.assertEqual(sorted(nbrs), sorted([gate, inner]), room)
            self.assertEqual(len(nbrs), 2, room)
            self.assertEqual(self.nodes[gate]['kind'], 'junction', gate)
            self.assertEqual(self.merged[room]['point'], list(thr), room)
            gx, gy = self.nodes[gate]['point']
            dist = ((gx - thr[0]) ** 2 + (gy - thr[1]) ** 2) ** 0.5
            self.assertTrue(4.0 <= dist <= 6.0, (room, dist))
            # 1) короткий отвод к узлу подхода (вход со стороны коридора/площадки)
            leaf = self.edge_between(room, gate)
            self.assertEqual(leaf['kind'], 'walk')
            self.assertNotIn('via', leaf)
            # 2) прямая локальная walk внутрь блока от порога
            direct = self.edge_between(room, inner)
            self.assertEqual(direct['kind'], 'walk')
            if inward_via is None:
                self.assertNotIn('via', direct, room)
            else:
                self.assertEqual(direct.get('via'), inward_via, room)
                self.assertNotIn(list(thr), direct.get('via', []), room)
            # 3) сквозная линия «узел подхода → внутренний узел» проходит порог в via
            line = self.edge_between(gate, inner)
            self.assertEqual(line['kind'], 'walk')
            self.assertIn(list(thr), line.get('via', []), room)
            # у комнаты ровно две связи, лишних нет
            self.assertEqual(len(nbrs), 2, room)

    # ---------- 6. Лестницы и тексты
    def test_06_stairs_and_texts(self):
        stairs = [e for e in self.edges if e['kind'] == 'stairs']
        self.assertEqual(len(stairs), 4)
        got = {}
        for e in stairs:
            got[e['a']] = e
        self.assertEqual(set(got), set(STAIRS))
        for a, (b, text, back) in STAIRS.items():
            e = got[a]
            self.assertEqual(e['b'], b, a)
            self.assertEqual(e['text'], text, a)
            self.assertEqual(e['back'], back, a)
            self.assertTrue(e.get('note'), a)
            self.assertNotIn('via', e)
        # 215 и 313.6 — по помещению, без букв
        self.assertIn('215', self.nodes['s:64:215']['label'])
        self.assertIn('313.6', self.nodes['s:111:215']['label'])
        # вторая лестница: на антресоль 2 этажа, дальше 218, не путать с 215
        s2 = got['s:64:218']
        self.assertIn('на антресоль 2 этажа', s2['text'])
        self.assertIn('дальше 218', s2['text'])
        self.assertIn('213.а1', s2['text'])
        self.assertIn('с антресоли 2 этажа', s2['back'])
        self.assertIn('на 2 этаж', s2['back'])
        self.assertIn('218', self.nodes['s:64:218']['label'])
        self.assertNotIn('215', self.nodes['s:64:218']['label'])
        self.assertIn('213.а1', self.nodes['s:113:218']['label'])
        for field in ('text', 'back'):
            self.assertNotIn('215', s2[field], 'вторая лестница не должна путаться с 215')
        # 68: точные реплики про 249.3 / 349 и маятник
        s3 = got['s:67:249']
        self.assertIn('249.3', s3['text'])
        self.assertIn('349', s3['text'])
        self.assertIn('маятник', s3['back'])
        self.assertNotIn('маятник', s3['text'])

        # шаги: 213 и подход к лестнице 249.3
        e213 = self.edge_between(J(64, '213-corner'), 'p:64:213')
        self.assertEqual(e213['kind'], 'walk')
        self.assertEqual(e213['text'], 'Пройдите по ступеням к 213')
        self.assertEqual(e213['back'], 'От 213 пройдите по ступеням в холл')
        eturn = self.edge_between(J(67, '249-1827'), 's:67:249')
        self.assertEqual(eturn['kind'], 'walk')
        self.assertEqual(eturn['text'],
                         'Пройдите три ступени у 249.3 и на площадке поверните налево.')
        self.assertEqual(eturn['back'],
                         'На площадке поверните направо и пройдите три ступени к 249.3.')
        for field in ('text', 'back'):
            self.assertNotIn('этаж', eturn[field].lower(), 'без смены этажа в подсказке')

        # 66 / 71: марш у 178 — по помещению; подсказка о коротких ступенях и повороте
        s4 = got['s:66:178']
        self.assertEqual(s4['b'], 's:71:178')
        self.assertIn('178', self.nodes['s:66:178']['label'])
        self.assertIn('1 этаж', self.nodes['s:66:178']['label'])
        self.assertIn('178', self.nodes['s:71:178']['label'])
        self.assertIn('антресоль 1', self.nodes['s:71:178']['label'])
        steps178 = ('Пройдите по коротким ступеням внутри 178 на площадку и поверните направо, к антресоли.',
                    'Поверните налево и спуститесь по коротким ступеням с площадки в 178.')
        e178 = self.edge_between(J(66, '178-br'), 's:66:178')
        d178 = self.edge_between('p:66:178', 's:66:178')
        for e in (e178, d178):
            self.assertEqual(e['kind'], 'walk')
            self.assertEqual(e['text'], steps178[0])
            self.assertEqual(e['back'], steps178[1])
            self.assertIn('коротк', e['text'])
            self.assertIn('ступен', e['text'])
            self.assertIn('направо', e['text'])
            self.assertIn('антресол', e['text'])
            self.assertIn('налево', e['back'])
            self.assertIn('ступен', e['back'])
        self.assertEqual((e178['text'], e178['back']), (d178['text'], d178['back']))
        # все 6 имён блока 178 пропатчены
        for rid in ('p:66:178', 'p:66:178.1', 'p:66:178.2', 'p:66:178.3',
                    'p:71:178.а1', 'p:71:178.а2'):
            self.assertIn(rid, self.patches, rid)

        # видимые тексты: без технических id листов и без букв Ж/З
        visible = []
        for n in self.g.nodes:
            if n.get('label'):
                visible.append((n['id'], n['label']))
            for a in n.get('aliases', []):
                visible.append((n['id'], a))
        for e in self.edges:
            for field in ('text', 'back'):
                if e.get(field):
                    visible.append((e['a'] + '—' + e['b'], e[field]))
        bad = re.compile(r'(?<![0-9A-Za-z])(?:62|64|111|67)(?![0-9A-Za-z])')
        for owner, t in visible:
            self.assertIsNone(bad.search(t), (owner, t))
            self.assertNotIn('Ж', t, (owner, t))
            self.assertNotIn('З', t, (owner, t))
            low = t.lower()
            for word in ('здани', 'лист', 'sheet', 'клубн'):
                self.assertNotIn(word, low, (owner, t))

    def test_07_notes_and_all_strings_have_no_wrong_letters(self):
        # буквы лестниц Ж/З не используем и в служебных примечаниях
        for n in self.g.nodes:
            self.assertNotIn('Ж', n.get('note', ''), n['id'])
            self.assertNotIn('З', n.get('note', ''), n['id'])
        for e in self.edges:
            self.assertNotIn('Ж', e.get('note', ''), e)
            self.assertNotIn('З', e.get('note', ''), e)

    # ---------- 8. Геометрия: via и прямые
    def test_08_geometry_via_and_direct(self):
        for (a, b), via in VIA:
            e = self.edge_between(a, b)
            self.assertEqual(e['kind'], 'walk', (a, b))
            self.assertEqual(e.get('via'), via, (a, b))
        for a, b in DIRECT:
            e = self.edge_between(a, b)
            self.assertEqual(e['kind'], 'walk', (a, b))
            self.assertNotIn('via', e, (a, b))
        # координаты via у 213.а1: порог 491 в via, проём 477 — точка комнаты
        self.assertEqual(self.merged['p:113:213.а1']['point'], [3772, 477])
        # 67: подход по x=1827 не поворачивает заранее
        et = self.edge_between(J(67, '249-1827'), 's:67:249')
        self.assertEqual(et['via'], [[1827, 665], [1827, 609]])
        for x, y in self.points(et):
            self.assertEqual(x, 1827)
        # 213: ось ступеней x=3968
        for x, y in self.points(self.edge_between(J(64, '213-corner'), 'p:64:213')):
            self.assertEqual(x, 3968)

    # ---------- 9. Маршруты в обе стороны
    def test_09_routes_both_directions(self):
        required = [
            ('p:64:215', 'p:111:313.6',
             ['s:64:215', 's:111:215', J(111, '3136-gate'), J(64, '215-gate')],
             ['p:64:215.1', 'p:64:215.2', 's:64:218', 's:113:218'], 1),
            ('p:64:215.1', 'p:111:313.4',
             [J(64, '215-in'), J(64, '215-gate'), 's:64:215', 's:111:215',
              J(111, '3136-676'), J(111, '3136-600')],
             ['p:111:313.3', 'p:64:215'], 1),
            ('p:64:215', 'p:113:213.а1',
             ['s:64:218', 's:113:218', J(64, '215-510'), J(64, '215-551'),
              J(64, '215-649')],
             ['s:64:215', 's:111:215', 'p:111:313.6'], 1),
            ('p:64:218', 'p:113:213.а1',
             [J(64, '215-551'), J(64, '215-510'), 's:64:218', 's:113:218'],
             ['s:64:215', 's:111:215', 'p:64:215'], 1),
            ('p:67:249.3', 'p:68:349',
             [J(67, '249-1893'), J(67, '249-1827'), 's:67:249', 's:68:249',
              J(68, '349-land'), J(68, '349-mid'), J(68, '349-gate')],
             ['p:68:349.2', 'p:68:349.5', J(68, '349-gate2')], 1),
            ('p:67:249.6', 'p:68:349.1',
             [J(67, '249-1893'), J(67, '249-1827'), 's:67:249', 's:68:249',
              J(68, '349-gate'), J(68, '349-in851'), J(68, '349-in713')],
             ['p:68:349', 'p:68:349.6', 'p:68:349.2', 'p:68:349.5'], 1),
            ('p:67:249.3', 'p:68:349.3',
             ['s:67:249', 's:68:249', J(68, '349-land'), J(68, '349-gate2'),
              J(68, '349-north')],
             ['p:68:349.2', 'p:68:349.5', J(68, '349-mid')], 1),
            ('p:67:249.3', 'p:68:349.4',
             ['s:67:249', 's:68:249', J(68, '349-land'), J(68, '349-mid'),
              J(68, '349-gate5'), J(68, '349-sw')],
             ['p:68:349.5', 'p:68:349.2', J(68, '349-in851')], 1),
            # 66 / 71, обособленный блок 178
            ('p:66:178.3', 'p:71:178.а1',
             [J(66, '178-569'), J(66, '178-corr'), J(66, '178-c469'),
              J(66, '178-br'), 's:66:178', 's:71:178',
              J(71, '178-a'), J(71, '178-b'), J(71, '178-740')],
             ['p:66:178', 'p:66:178.1', 'p:66:178.2', 'p:71:178.а2'], 1),
            ('p:66:178.1', 'p:71:178.а2',
             [J(66, '178-856'), J(66, '178-569'), J(66, '178-corr'),
              J(66, '178-c469'), J(66, '178-br'), 's:66:178', 's:71:178',
              J(71, '178-740'), J(71, '178-1154'), J(71, '178-2780a'),
              J(71, '178-2780b')],
             ['p:66:178', 'p:66:178.2', 'p:66:178.3', 'p:71:178.а1'], 1),
            ('p:71:178.а1', 'p:71:178.а2',
             [J(71, '178-740'), J(71, '178-1154'), J(71, '178-2780a'),
              J(71, '178-2780b')],
             ['s:71:178', 's:66:178', 'p:66:178'], 0),
        ]
        for a, b, must, must_not, nstairs in required:
            for start, target in ((a, b), (b, a)):
                p = self.route(start, target)
                self.assertIsNotNone(p, 'нет маршрута %s -> %s' % (start, target))
                self.assertEqual(p[0], start)
                self.assertEqual(p[-1], target)
                for nid in p[1:-1]:
                    self.assertFalse(self.is_room(nid),
                                     'транзит через комнату %s в %s -> %s' % (nid, start, target))
                for nid in must:
                    self.assertIn(nid, p, '%s -> %s: нет %s' % (start, target, nid))
                for nid in must_not:
                    self.assertNotIn(nid, p, '%s -> %s: лишний %s' % (start, target, nid))
                kinds = self.kinds(p)
                self.assertEqual(set(kinds) - {'walk', 'stairs'}, set(), (start, target, kinds))
                self.assertEqual(kinds.count('stairs'), nstairs, (start, target, kinds))

    def test_10_extra_routes_and_boundaries(self):
        # 212↔313.3 и 212↔215 проверяет сборка palace (212 добавляет palace, не модуль).
        # Дополнительные подтверждённые пары также должны собираться.
        for a, b in (('p:64:215.2', 'p:111:313.6'),
                     ('p:64:215.2', 'p:111:313.3'),
                     ('p:64:215', 'p:111:313.5'),
                     ('p:64:218', 'p:111:313.6'),
                     ('p:67:249.6', 'p:68:349'),
                     ('p:67:249.3', 'p:68:349.6'),
                     ('p:67:249.6', 'p:68:349.3'),
                     ('p:67:249.6', 'p:68:349.4')):
            p = self.route(a, b)
            self.assertIsNotNone(p, (a, b))
            self.assertIn('stairs', self.kinds(p), (a, b))
            for nid in p[1:-1]:
                self.assertFalse(self.is_room(nid), (a, b, nid))
            self.assertIsNotNone(self.route(b, a), (b, a))

        # 249.3↔249.6 без смены этажа: только walk по 67
        for start, target in (('p:67:249.3', 'p:67:249.6'), ('p:67:249.6', 'p:67:249.3')):
            p = self.route(start, target)
            self.assertEqual(p, [start, J(67, '249-1893'), target])
            self.assertEqual(self.kinds(p), ['walk', 'walk'])
            for nid in p:
                self.assertEqual(self.merged[nid]['sheet'], 67)
            self.assertNotIn('stairs', self.kinds(p))

        # 113 (антресоль) не присоединена к 111 через шахту: только через 64
        cross = [e for e in self.edges
                 if {self.merged[e['a']]['sheet'], self.merged[e['b']]['sheet']} == {111, 113}]
        self.assertEqual(cross, [])
        nodes113 = {n['id'] for n in self.g.nodes if n['sheet'] == 113} | \
                   {rid for rid in self.patched if self.merged[rid]['sheet'] == 113}
        self.assertEqual(nodes113, {'s:113:218', 'p:113:213.а1'})
        p = self.route('p:113:213.а1', 'p:111:313.6')
        self.assertEqual(self.kinds(p).count('stairs'), 2, p)
        self.assertIn('s:64:218', p)
        self.assertIn('s:64:215', p)
        sheets = [self.merged[nid]['sheet'] for nid in p]
        self.assertNotIn(111, sheets[:sheets.index(64) + 1])

        # 67: до маятника обход сверху сохранён (ребро кольца не тронуто)
        self.assertIn(frozenset(('j:67:pal-ring-NW', 'j:67:pal-ring-W')), self.edge_by_pair)
        # старые узлы 67 на месте
        for nid, pt in (('j:67:pal-ring-W', [1915, 680]), ('j:67:pal-w1', [1750, 680])):
            self.assertEqual(self.nodes[nid]['point'], pt, nid)

        # 307/308 и 69 не появляются
        for bad in ('307', '308'):
            self.assertNotIn('p:111:' + bad, self.patched)
        self.assertFalse(any(n['sheet'] == 69 for n in self.g.nodes))
        self.assertFalse(any(self.merged[rid]['sheet'] == 69 for rid in self.patched))

        # 215.3 не открывается прямо в коридор
        self.assertNotIn('p:64:215.3', self.patched)
        self.assertEqual(self.adj.get('p:64:215.3', []), [])

        # 178: ступени в 178.1↔178.3 не встречаются — только walk по 66
        for start, target, mid in (('p:66:178.3', 'p:66:178.1',
                                    [J(66, '178-569'), J(66, '178-856')]),
                                   ('p:66:178.1', 'p:66:178.3',
                                    [J(66, '178-856'), J(66, '178-569')])):
            p = self.route(start, target)
            self.assertIsNotNone(p, (start, target))
            self.assertNotIn('stairs', self.kinds(p), (start, target))
            self.assertEqual(set(self.kinds(p)), {'walk'}, (start, target))
            for nid in p:
                self.assertEqual(self.merged[nid]['sheet'], 66, (start, target, nid))
            self.assertEqual(p, [start] + mid + [target])

        # 178: прочие внутренние пары блока и изоляция от 177/249/техплощадок/улицы/чердака
        for a, b in (('p:66:178', 'p:71:178.а1'), ('p:66:178.2', 'p:71:178.а2'),
                     ('p:66:178', 'p:66:178.1'), ('p:66:178.3', 'p:71:178.а2')):
            p = self.route(a, b)
            self.assertIsNotNone(p, (a, b))
            self.assertIsNotNone(self.route(b, a), (b, a))
            for nid in p[1:-1]:
                self.assertFalse(self.is_room(nid), (a, b, nid))
        nodes66_71 = {n['id'] for n in self.g.nodes if n['sheet'] in (66, 71)}
        self.assertEqual(nodes66_71, {nid for nid in KEY_JUNCTIONS if ':66:' in nid or ':71:' in nid}
                         | {'s:66:178', 's:71:178'})
        patched66_71 = {rid for rid in self.patched if self.merged[rid]['sheet'] in (66, 71)}
        self.assertEqual(patched66_71, {'p:66:178', 'p:66:178.1', 'p:66:178.2', 'p:66:178.3',
                                        'p:71:178.а1', 'p:71:178.а2'})
        blockset = nodes66_71 | patched66_71
        for e in self.edges:
            a, b = e['a'], e['b']
            if a in blockset or b in blockset:
                self.assertIn(a, blockset, e)
                self.assertIn(b, blockset, e)
        for e in self.edges:
            if self.merged[e['a']]['sheet'] in (66, 71) or self.merged[e['b']]['sheet'] in (66, 71):
                sa, sb = self.merged[e['a']]['sheet'], self.merged[e['b']]['sheet']
                self.assertTrue({sa, sb} <= {66, 71}, e)
        # никаких связей с 177, 249, техплощадками, улицей или чердаком
        for bad in ('p:66:177', 'p:71:177', 'p:67:249', 'p:66:249'):
            self.assertNotIn(bad, self.patched, bad)
            self.assertEqual(self.adj.get(bad, []), [], bad)
        # 177 и 249 на 66/71 не получают рёбер от блока 178
        for e in self.edges:
            self.assertFalse(any(n in nodes66_71 or n in patched66_71 for n in (e['a'], e['b']))
                             and any(n.startswith(('p:66:177', 'p:71:177', 'p:67:249')) for n in (e['a'], e['b'])), e)
        for sheet in (70, 72, 134):
            self.assertFalse(any(n['sheet'] == sheet for n in self.g.nodes), sheet)
            self.assertFalse(any(self.merged[rid]['sheet'] == sheet for rid in self.patched), sheet)
        # на 66/71 нет лишних узлов вне блока 178
        for n in self.g.nodes:
            if n['sheet'] in (66, 71):
                self.assertTrue('178' in n['id'], n['id'])
        # 178 не соединён ни с одним другим узлом вне 66/71
        p178 = self.route('p:66:178', 'p:66:178.1')
        self.assertEqual(set(self.merged[nid]['sheet'] for nid in p178), {66})

    # ---------- 11. Второй свет, колонны, пересечения
    def test_11_no_second_light_passage(self):
        # Внутренняя пустота 349.2 на 68: ни одна walk-линия туда не заходит
        for e, p1, p2 in self.walk_segments(68):
            for k in range(101):
                t = k / 100.0
                x = p1[0] + (p2[0] - p1[0]) * t
                y = p1[1] + (p2[1] - p1[1]) * t
                inside = (1358 < x < 2816 and 356 < y < 1006)
                self.assertFalse(inside, 'walk %s — %s внутри второго света (%.1f, %.1f)'
                                 % (e['a'], e['b'], x, y))
        # Пересечение уровня северной галереи (y=339..352) и южной (y=1009..1022)
        # возможно только западнее x=1330 (ось x=1286), не поперёк.
        for e, p1, p2 in self.walk_segments(68):
            for level in (345.0, 1015.0):
                if (p1[1] - level) * (p2[1] - level) < 0:
                    t = (level - p1[1]) / (p2[1] - p1[1])
                    x = p1[0] + (p2[0] - p1[0]) * t
                    self.assertLessEqual(x, 1330.0,
                                         'переход через уровень y=%.0f вне западной галереи: %s' % (level, e))
        # Нет узла 68 в центральной пустоте
        for n in self.g.nodes:
            if n['sheet'] != 68:
                continue
            x, y = n['point']
            self.assertFalse(1358 < x < 2816 and 356 < y < 1006, n['id'])

    def test_12_south_gallery_columns_and_turn(self):
        e = self.edge_between(J(68, '349-sw'), 'p:68:349.4')
        pts = self.points(e)
        self.assertEqual(pts[0], (1286, 1069))
        self.assertEqual(pts[-1], (2725, 1074))
        for p1, p2 in zip(pts, pts[1:]):
            for k in range(101):
                t = k / 100.0
                x = p1[0] + (p2[0] - p1[0]) * t
                y = p1[1] + (p2[1] - p1[1]) * t
                if x <= 2710.0:
                    self.assertAlmostEqual(y, 1069.0, places=6,
                                           msg='к 349.4 ведём по y=1069, x=%.1f' % x)
                self.assertFalse(1090.0 <= y <= 1150.0 and 1300.0 <= x <= 2800.0,
                                 'задели ряд колонн: (%.1f, %.1f)' % (x, y))
        # от [1286,680] вниз к открытому началу 349.5 [1286,1012] — по x=1286
        p = self.route('p:67:249.3', 'p:68:349.4')
        for nid in (J(68, '349-land'), J(68, '349-mid'), J(68, '349-gate5'), J(68, '349-sw')):
            self.assertIn(nid, p)
        # 349.2 и 349.5 — хабы с двумя связями, но в маршрутах не транзитные
        # (учебные комнаты блокирует клиент isTerminalNode(room))
        for rid in ('p:68:349.2', 'p:68:349.5'):
            for start, target in (('p:67:249.3', 'p:68:349.3'),
                                  ('p:67:249.3', 'p:68:349.4'),
                                  ('p:67:249.6', 'p:68:349.1'),
                                  ('p:67:249.3', 'p:68:349')):
                q = self.route(start, target)
                self.assertNotIn(rid, q, (rid, start, target))

    def test_13_only_hub_triangles_and_no_crossings(self):
        # После удаления старого ребра и добавления новых циклов ровно 7 — по
        # одному треугольнику на хаб: комната, узел подхода, внутренний узел.
        verts = {n['id'] for n in self.g.nodes} | self.patched
        parent = {v: v for v in verts}

        def find(v):
            while parent[v] != v:
                parent[v] = parent[parent[v]]
                v = parent[v]
            return v

        for e in self.edges:
            ra, rb = find(e['a']), find(e['b'])
            if ra != rb:
                parent[ra] = rb
        comps = len({find(v) for v in verts})
        cycles = len(self.edges) - len(verts) + comps
        self.assertEqual(cycles, 7, 'ожидались только 7 треугольников хабов')
        seen_tri = set()
        for room, (gate, inner, _thr, _iv) in HUBS.items():
            tri = {room, gate, inner}
            self.assertEqual(len(tri), 3, room)
            self.assertFalse(tri & seen_tri, room)
            seen_tri |= tri
            for a, b in ((room, gate), (room, inner), (gate, inner)):
                self.assertEqual(self.edge_between(a, b)['kind'], 'walk', (room, a, b))

        # Несмежные walk-рёбра одного листа не пересекаются и не накладываются
        # (координаты разных листов — разные системы, их не сравниваем).
        segs = []
        for e in self.edges:
            if e['kind'] != 'walk':
                continue
            pts = self.points(e)
            for p1, p2 in zip(pts, pts[1:]):
                segs.append((e, self.merged[e['a']]['sheet'], p1, p2))
        for i in range(len(segs)):
            ei, si, a1, a2 = segs[i]
            for j in range(i + 1, len(segs)):
                ej, sj, b1, b2 = segs[j]
                if si != sj or ei is ej:
                    continue
                if {ei['a'], ei['b']} & {ej['a'], ej['b']}:
                    continue
                self.assertFalse(_segs_intersect(a1, a2, b1, b2),
                                 'пересечение %s — %s и %s — %s'
                                 % (ei['a'], ei['b'], ej['a'], ej['b']))


if __name__ == '__main__':
    unittest.main(verbosity=2)
