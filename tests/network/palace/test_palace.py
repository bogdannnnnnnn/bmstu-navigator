#!/usr/bin/env python3
"""Contract, geometry, route and overlay checks for the `palace` layer.

Run:
  .studio/atlas/venv/bin/python -m unittest discover -s navigator/tests/network/palace -p 'test_palace.py' -v
"""
import json
import os
import re
import subprocess
import sys
import unittest
from collections import deque

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
NET = os.path.join(ROOT, 'navigator', 'public', 'network')
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas')
BUILD = os.path.join(ROOT, 'navigator', 'tools', 'network', 'palace', 'build_palace.py')
QA = os.path.join(ROOT, '.studio', 'qa', 'navigator', 'p2', 'palace')

SHEETS = {62, 64, 111, 67}
BUILDING = {62: 15, 64: 15, 111: 15, 67: 17}
H = {62: 1636, 64: 1644, 111: 1629, 67: 1347}
W = {62: 4096, 64: 4096, 111: 4096, 67: 3068}

# Патчи поверх other.json (id -> порог).
REQUIRED_PATCHES = {
    # 64
    'p:64:241': (2445, 568), 'p:64:243': (2448, 377), 'p:64:245': (2587, 800),
    'p:64:219': (1614, 500), 'p:64:225': (1687, 500), 'p:64:246': (2320, 700),
    'p:64:259': (607, 785), 'p:64:257': (705, 785), 'p:64:255': (924, 785),
    'p:64:253.1': (996, 785), 'p:64:253': (1142, 785), 'p:64:260': (479, 785),
    'p:64:261': (204, 845), 'p:64:262': (264, 942),
    # 111: 316, 318, 319 — вертикальный коридор; 323 — западная дверь; 312 — правый вход; 326 — западное крыло
    'p:111:326': (250, 844), 'p:111:316': (2394, 650), 'p:111:318': (2467, 616),
    'p:111:319': (2414, 559), 'p:111:323': (2750, 756), 'p:111:312': (3695, 860),
}
# Новые комнаты palace.nodes (ЛКС 111): метка -> (center, threshold|None)
NEW_ROOMS = {
    '314': ((2568, 854), (2599, 801)),
    '329': ((374, 1010), (308, 1010)),
    '330': ((182, 1010), (250, 1010)),
    '331': ((374, 1137), (308, 1137)),
    '332': ((181, 1133), (250, 1133)),
    '333': ((375, 1209), (308, 1209)),
    '334': ((186, 1211), (250, 1211)),
    '335': ((375, 1365), (308, 1365)),
    '336': ((185, 1321), (250, 1321)),
    '338': ((185, 1428), (250, 1428)),
    '323а': ((2680, 861), None),
    '340': ((175, 1544), None),
    '340а': ((282, 1544), None),
    '340.1': ((137, 1499), None),
    '340.2': ((190, 1499), None),
}
GUIDE_64_TEXT = 'После столовых поверните направо, в сторону Дома физики'
GUIDE_64_BACK = 'Выйдите из Дома физики в коридор дворца, к столовым'
GUIDE_111_TEXT = 'От лестницы И пройдите по холлу правого входа к аудитории 312 — её вход справа.'
GUIDE_111_BACK = 'Выйдите из аудитории 312 в холл правого входа и вернитесь к лестнице И.'


class PalaceLayerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with open(os.path.join(NET, 'palace.json'), encoding='utf-8') as f:
            cls.doc = json.load(f)
        with open(os.path.join(NET, 'other.json'), encoding='utf-8') as f:
            cls.other = json.load(f)
        with open(os.path.join(NET, 'tower.json'), encoding='utf-8') as f:
            cls.tower = json.load(f)
        cls.nodes = {n['id']: n for n in cls.doc['nodes']}
        cls.edges = cls.doc['edges']
        cls.patches = {p['id']: p for p in cls.doc['patches']}
        cls.other_by_id = {n['id']: n for n in cls.other['nodes']}
        cls.tower_by_id = {n['id']: n for n in cls.tower['nodes']}

        merged = {}
        for n in list(cls.other['nodes']) + list(cls.tower['nodes']):
            merged.setdefault(n['id'], dict(n))
        for p in cls.doc['patches']:
            n = merged[p['id']]
            if 'access' in p:
                n['access'] = p['access']
            if 'point' in p:
                n['point'] = list(p['point'])
        for n in cls.doc['nodes']:
            merged[n['id']] = dict(n)
        cls.merged = merged

        cls.adj = {}
        cls.edge_by_pair = {}
        for e in cls.edges:
            cls.adj.setdefault(e['a'], []).append(e['b'])
            cls.adj.setdefault(e['b'], []).append(e['a'])
            cls.edge_by_pair[frozenset((e['a'], e['b']))] = e

    # ---------- helpers
    def kind_between(self, a, b):
        return self.edge_by_pair[frozenset((a, b))]['kind']

    def path(self, start, target, allow_sheets=None, blocked_transit=True):
        def blocked(nid):
            if not blocked_transit:
                return False
            n = self.merged.get(nid, {})
            if n.get('kind') == 'room':
                return True
            if n.get('kind') == 'poi' and n.get('access') == 'plan':
                return True
            return False

        if allow_sheets is not None and self.merged[start]['sheet'] not in allow_sheets:
            return None
        q = deque([(start, [start])])
        seen = {start}
        while q:
            u, p = q.popleft()
            if u == target:
                return p
            if u != start and blocked(u):
                continue
            for v in self.adj.get(u, []):
                if v in seen:
                    continue
                if allow_sheets is not None and self.merged[v]['sheet'] not in allow_sheets:
                    continue
                seen.add(v)
                q.append((v, p + [v]))
        return None

    def kinds(self, p):
        return [self.kind_between(a, b) for a, b in zip(p, p[1:])]

    def walk_segments(self, sheet):
        segs = []
        for e in self.edges:
            if e['kind'] != 'walk':
                continue
            a, b = self.merged[e['a']], self.merged[e['b']]
            if a['sheet'] != sheet or b['sheet'] != sheet:
                continue
            pts = [a['point']] + list(e.get('via', [])) + [b['point']]
            for p1, p2 in zip(pts, pts[1:]):
                segs.append((e['a'], e['b'], p1, p2))
        return segs

    # ---------- structure
    def test_01_layer_structure(self):
        self.assertTrue({'nodes', 'edges', 'patches', 'removeEdges'} <= set(self.doc))
        self.assertEqual(self.doc['removeEdges'], [])
        ids = [n['id'] for n in self.doc['nodes']]
        self.assertEqual(len(ids), len(set(ids)), 'duplicate node ids')
        for n in self.doc['nodes']:
            self.assertIn(n['sheet'], SHEETS, n['id'])
            self.assertIn(n['kind'], ('junction', 'stairs', 'entrance', 'room'), n['id'])
            self.assertEqual(n['building'], BUILDING[n['sheet']], n['id'])
            self.assertEqual(n.get('floor'), {62: '1', 64: '2', 111: '3', 67: '2'}[n['sheet']], n['id'])
            x, y = n['point']
            self.assertTrue(0 <= x <= W[n['sheet']] and 0 <= y <= H[n['sheet']], n['id'])
            if n['kind'] == 'room':
                self.assertTrue(n.get('label'), n['id'])
                self.assertEqual(len(n.get('center', [])), 2, n['id'])
                self.assertIn(n.get('access'), ('door', 'plan'), n['id'])
                self.assertNotIn(n['id'], self.other_by_id, 'palace room duplicates other.json: ' + n['id'])

    def test_02_mandatory_nodes(self):
        self.assertEqual(self.nodes['e:62:right']['kind'], 'entrance')
        self.assertEqual(self.nodes['e:62:right']['point'], [2372, 766])
        self.assertEqual(self.nodes['e:62:right']['label'], 'Правый вход с площади')
        self.assertEqual(self.nodes['e:62:left']['kind'], 'entrance')
        self.assertEqual(self.nodes['e:62:left']['point'], [1678, 766])
        self.assertEqual(self.nodes['e:62:left']['label'], 'Левый вход с площади')
        self.assertEqual(self.nodes['j:64:toSouth']['point'], [2436, 744])
        self.assertEqual(self.nodes['j:64:pal-N-end']['point'], [1654, 310])
        self.assertNotIn('j:64:toNorth', self.nodes)
        self.assertNotIn('j:64:pal-N-310', self.nodes)
        self.assertNotIn('j:64:pal-N-220', self.nodes)
        self.assertEqual(self.nodes['j:64:pal-to67']['point'], [405, 772])
        self.assertEqual(self.nodes['j:67:pal-entry']['point'], [2960, 680])
        for sid in ('s:62:V', 's:62:E', 's:64:V', 's:64:E', 's:111:V', 's:111:E', 's:64:I', 's:111:I'):
            self.assertIn(sid, self.nodes)
            self.assertEqual(self.nodes[sid]['kind'], 'stairs')
            self.assertTrue(self.nodes[sid].get('label'))
        # 111: вертикальный коридор и узлы у дверей 319/318/316
        self.assertEqual(self.nodes['j:111:pal-316b']['point'], [2434, 559])
        self.assertEqual(self.nodes['j:111:pal-316a']['point'], [2434, 616])
        self.assertEqual(self.nodes['j:111:pal-316']['point'], [2434, 652])
        self.assertEqual(self.nodes['j:111:pal-N-end']['point'], [2434, 300])
        # лестница Б западного крыла (.studio/nav-ref/p5/palace-B.md): три площадки по планам
        for sid, pt in (('s:62:B', [185, 768]), ('s:64:B', [189, 769]), ('s:111:B', [231, 768])):
            self.assertIn(sid, self.nodes)
            self.assertEqual(self.nodes[sid]['kind'], 'stairs')
            self.assertEqual(self.nodes[sid]['point'], pt)
            self.assertTrue(self.nodes[sid].get('label'))
            self.assertIn('планам', self.nodes[sid].get('note', ''))
            self.assertIn('не проверял', self.nodes[sid].get('note', ''))
        # опора на маятник — в подписи узла у POI, а не в текстах шагов
        self.assertIn('маятник', self.nodes['j:67:pal-ring-N'].get('label', '').lower())
        for n in self.doc['nodes']:
            if n['kind'] in ('stairs', 'entrance') or (n['kind'] == 'room' and 'маятник' in (n.get('label') or '').lower()):
                self.assertNotIn('маятник', (n.get('label') or '').lower(), n['id'])

    def test_03_stairs_V_E_I_B(self):
        pairs = {
            frozenset(('s:62:V', 's:64:V')), frozenset(('s:64:V', 's:111:V')),
            frozenset(('s:62:E', 's:64:E')), frozenset(('s:64:E', 's:111:E')),
            frozenset(('s:64:I', 's:111:I')),
            frozenset(('s:62:B', 's:64:B')), frozenset(('s:64:B', 's:111:B')),
        }
        stairs = [e for e in self.edges if e['kind'] == 'stairs']
        self.assertEqual(len(stairs), 7)
        self.assertEqual({frozenset((e['a'], e['b'])) for e in stairs}, pairs)
        for e in stairs:
            self.assertTrue(e.get('text') and e.get('back'), e)
            self.assertIn('лестниц', e['text'])
            self.assertIn('этаж', e['text'])
            self.assertNotIn('via', e)
            a, b = self.merged[e['a']], self.merged[e['b']]
            self.assertEqual(a['building'], 15)
            self.assertEqual(b['building'], 15)
            self.assertNotEqual(a['sheet'], b['sheet'])
        for sid in ('s:62:V', 's:64:V', 's:111:V'):
            self.assertTrue(1600 <= self.nodes[sid]['point'][0] <= 1660, sid)
        for sid in ('s:62:E', 's:64:E', 's:111:E'):
            self.assertTrue(2390 <= self.nodes[sid]['point'][0] <= 2500, sid)
        self.assertTrue(3930 <= self.nodes['s:64:I']['point'][0] <= 3990)
        self.assertTrue(3930 <= self.nodes['s:111:I']['point'][0] <= 3990)
        for sid, pt in (('s:62:B', [185, 768]), ('s:64:B', [189, 769]), ('s:111:B', [231, 768])):
            self.assertEqual(self.nodes[sid]['point'], pt, sid)
        for e in stairs:
            if 's:62:B' in (e['a'], e['b']) or 's:111:B' in (e['a'], e['b']):
                self.assertIn('лестнице Б', e['text'])

    def test_04_entrances_to_stairs(self):
        self.assertEqual(self.kind_between('e:62:right', 's:62:E'), 'walk')
        self.assertEqual(self.kind_between('e:62:left', 's:62:V'), 'walk')
        on62 = [e for e in self.edges
                if self.merged[e['a']]['sheet'] == 62 and self.merged[e['b']]['sheet'] == 62]
        self.assertEqual(len(on62), 3)
        self.assertTrue(all(e['kind'] == 'walk' for e in on62))
        # входы с площади ведут только к В/Е; у лестницы Б на 62 — локальный торец до оси [232,768]
        self.assertEqual(sorted(self.adj['e:62:left']), ['s:62:V'])
        self.assertEqual(sorted(self.adj['e:62:right']), ['s:62:E'])
        self.assertEqual(self.adj['j:62:pal-B-axis'], ['s:62:B'])
        self.assertEqual(self.nodes['j:62:pal-B-axis']['point'], [232, 768])

    def test_05_patches_16_thresholds(self):
        self.assertEqual(set(self.patches), set(REQUIRED_PATCHES))
        for rid, xy in REQUIRED_PATCHES.items():
            p = self.patches[rid]
            self.assertEqual(p['access'], 'door', rid)
            self.assertEqual(p['point'], list(xy), rid)
            for forbidden in ('center', 'sheet', 'kind', 'label', 'aliases', 'building'):
                self.assertNotIn(forbidden, p, rid)
            base = self.other_by_id[rid]
            self.assertEqual(base['kind'], 'room')
            self.assertEqual(base['access'], 'plan')
            m = self.merged[rid]
            self.assertEqual(m['access'], 'door')
            self.assertEqual(m['center'], base['center'], 'center preserved')
            self.assertEqual(m['point'], list(xy))
            dx = xy[0] - base['center'][0]
            dy = xy[1] - base['center'][1]
            self.assertTrue(0 < (dx * dx + dy * dy) ** 0.5 < 330, (rid, dx, dy))
            self.assertEqual(len(self.adj.get(rid, [])), 1, rid + ' must have exactly one door edge')
            nb = self.adj[rid][0]
            self.assertTrue(nb.startswith('j:'), rid + ' door edge must go to a junction')
        # 323: только западная дверь; ложный порог в центре 323 убран
        self.assertEqual(self.merged['p:111:323']['point'], [2750, 756])
        self.assertEqual(self.merged['p:111:323']['center'], [2889, 834])
        self.assertEqual(self.adj['p:111:323'], ['j:111:pal-82'])
        # 319/318 ведут к узлам 316b/316a; 316 — к pal-316
        self.assertEqual(self.adj['p:111:319'], ['j:111:pal-316b'])
        self.assertEqual(self.adj['p:111:318'], ['j:111:pal-316a'])
        self.assertEqual(self.adj['p:111:316'], ['j:111:pal-316'])

    def test_06_new_room_nodes_lks(self):
        for label, (center, thr) in NEW_ROOMS.items():
            nid = 'p:111:' + label
            self.assertIn(nid, self.nodes, nid)
            n = self.nodes[nid]
            self.assertEqual(n['kind'], 'room')
            self.assertEqual(n['sheet'], 111)
            self.assertEqual(n['building'], 15)
            self.assertEqual(n['label'], label)
            self.assertEqual(n['center'], list(center), nid)
            self.assertEqual(n['aliases'], ['ауд. ' + label], nid)
            if thr is None:
                self.assertEqual(n['access'], 'plan', nid)
                self.assertEqual(n['point'], list(center), nid)
                self.assertEqual(self.adj.get(nid, []), [], nid)
            else:
                self.assertEqual(n['access'], 'door', nid)
                self.assertEqual(n['point'], list(thr), nid)
                self.assertEqual(len(self.adj.get(nid, [])), 1, nid)
                self.assertEqual(self.kind_between(nid, self.adj[nid][0]), 'walk')
        # 314: центр и вход по ЛКС; дверь из холла 79
        self.assertEqual(self.adj['p:111:314'], ['j:111:pal-79'])
        # 337 и 339 не выдуманы
        for bad in ('p:111:337', 'p:111:339'):
            self.assertNotIn(bad, self.nodes)
        self.assertFalse(any(n.get('label') in ('337', '339') and n.get('sheet') == 111 for n in self.doc['nodes']))

    def test_07_no_other_room_edges(self):
        own_rooms = {nid for nid, n in self.other_by_id.items() if n.get('sheet') in SHEETS}
        touched = set()
        for e in self.edges:
            for end in (e['a'], e['b']):
                if end in own_rooms:
                    touched.add(end)
        self.assertEqual(touched, set(REQUIRED_PATCHES))
        for nid in own_rooms - set(REQUIRED_PATCHES):
            self.assertEqual(self.other_by_id[nid]['access'], 'plan', nid)
            self.assertEqual(self.adj.get(nid, []), [], nid)
        for e in self.edges:
            for end in (e['a'], e['b']):
                if end in self.other_by_id and self.other_by_id[end].get('sheet') == 67:
                    self.fail('palace edge must not touch 67 room ' + end)
                if end == 'poi:67:dom-fiziki':
                    self.assertEqual(self.tower_by_id[end]['sheet'], 67)
                    self.assertEqual(self.tower_by_id[end]['point'], [2145, 680])

    def test_08_edge_contract(self):
        seen = set()
        for e in self.edges:
            a, b = e['a'], e['b']
            self.assertIn(a, self.merged, e)
            self.assertIn(b, self.merged, e)
            self.assertNotEqual(a, b)
            key = frozenset((a, b))
            self.assertNotIn(key, seen, 'duplicate edge ' + repr(e))
            seen.add(key)
            self.assertIn(e['kind'], ('walk', 'stairs', 'guide'))
            sa, sb = self.merged[a]['sheet'], self.merged[b]['sheet']
            if e['kind'] == 'walk':
                self.assertEqual(sa, sb, e)
            if e['kind'] == 'stairs':
                self.assertNotEqual(sa, sb, e)
            if e['kind'] == 'guide':
                self.assertTrue(e.get('text') and e.get('back'), e)
                self.assertNotIn('via', e)
            if sa != sb:
                self.assertIn(e['kind'], ('stairs', 'guide'), e)
        # единственное ребро 64<->67 — guide с короткими текстами
        cross = [e for e in self.edges if {self.merged[e['a']]['sheet'], self.merged[e['b']]['sheet']} == {64, 67}]
        self.assertEqual(len(cross), 1)
        g = cross[0]
        self.assertEqual(g['kind'], 'guide')
        self.assertEqual((g['a'], g['b']), ('j:64:pal-to67', 'j:67:pal-entry'))
        self.assertEqual(g['text'], GUIDE_64_TEXT)
        self.assertEqual(g['back'], GUIDE_64_BACK)
        # guide 111: площадка И -> 312 (не через 323а/323)
        g111 = [e for e in self.edges if e['kind'] == 'guide' and self.merged[e['a']]['sheet'] == 111]
        self.assertEqual(len(g111), 1)
        self.assertEqual((g111[0]['a'], g111[0]['b']), ('j:111:pal-I', 'p:111:312'))
        self.assertEqual(g111[0]['text'], GUIDE_111_TEXT)
        self.assertEqual(g111[0]['back'], GUIDE_111_BACK)
        # guide-шагов ровно два
        self.assertEqual(sum(1 for e in self.edges if e['kind'] == 'guide'), 2)

    def test_09_emitted_texts_have_no_technical_ids(self):
        texts = []
        for n in self.doc['nodes']:
            if n.get('label'):
                texts.append((n['id'], n['label']))
            for a in n.get('aliases', []):
                texts.append((n['id'], a))
        for e in self.edges:
            for field in ('text', 'back'):
                if e.get(field):
                    texts.append((e['a'] + '—' + e['b'], e[field]))
        bad = re.compile(r'(?<![0-9A-Za-z])(?:62|64|111|67)(?![0-9A-Za-z])')
        for owner, t in texts:
            self.assertIsNone(bad.search(t), (owner, t))
            low = t.lower()
            for word in ('здани', 'лист', 'sheet', 'клубн', 'фн-4', 'fn4', 'рк3'):
                self.assertNotIn(word, low, (owner, t))
            if not owner.startswith('j:67:pal-ring-N'):
                self.assertNotIn('маятник', low, (owner, t))
        for owner, t in texts:
            if owner.endswith('guide') or '—' in owner:
                self.assertNotIn('323а', t)
                self.assertNotIn('через 323', t)

    def test_10_guide_route_64_67(self):
        p = self.path('e:62:left', 'poi:67:dom-fiziki')
        self.assertIsNotNone(p)
        ks = self.kinds(p)
        self.assertEqual(ks.count('guide'), 1)
        self.assertIn('stairs', ks)
        idx = ks.index('guide')
        self.assertEqual(p[idx], 'j:64:pal-to67')
        self.assertEqual(self.nodes['j:64:pal-to67']['point'], [405, 772])
        self.assertEqual(p[idx + 1], 'j:67:pal-entry')
        self.assertNotIn('j:64:pal-corner', p[idx + 1:])
        self.assertNotIn('j:64:pal-vestibule', p)
        tail = p[idx + 1:]
        self.assertEqual(tail[-1], 'poi:67:dom-fiziki')
        self.assertNotIn('p:67:249.4', tail)
        for nid in tail:
            self.assertNotEqual(self.merged[nid].get('kind'), 'room', nid)
        self.assertIn('j:67:pal-ring-N', tail)
        back = self.path('poi:67:dom-fiziki', 'e:62:right')
        self.assertIsNotNone(back)
        self.assertEqual(self.kinds(back).count('guide'), 1)

    def test_11_no_fake_kitchen_passage(self):
        for a, b, p1, p2 in self.walk_segments(64):
            for k in range(0, 101):
                t = k / 100.0
                x = p1[0] + (p2[0] - p1[0]) * t
                y = p1[1] + (p2[1] - p1[1]) * t
                self.assertFalse(276 <= x <= 396 and 738 <= y <= 791,
                                 'walk crosses kitchen 22в: %s — %s at (%.1f, %.1f)' % (a, b, x, y))
        self.assertIsNone(self.path('j:64:pal-corner', 'j:64:pal-vestibule'))
        self.assertIsNone(self.path('j:64:pal-corner', 'p:64:261'))
        self.assertIsNone(self.path('e:62:left', 'p:64:261'))
        self.assertIsNone(self.path('e:62:left', 'p:64:262'))
        self.assertEqual(self.path('j:64:pal-vestibule', 'p:64:261'),
                         ['j:64:pal-vestibule', 'j:64:pal-261', 'p:64:261'])
        self.assertEqual(self.path('j:64:pal-vestibule', 'p:64:262'),
                         ['j:64:pal-vestibule', 'j:64:pal-261', 'j:64:pal-262', 'p:64:262'])

    def test_12_routes_floor2_and_thresholds(self):
        for room in ('p:64:241', 'p:64:243', 'p:64:245', 'p:64:219', 'p:64:225',
                     'p:64:246', 'p:64:255', 'p:64:260'):
            for start in ('e:62:right', 'e:62:left'):
                p = self.path(start, room)
                self.assertIsNotNone(p, (start, room))
                ks = self.kinds(p)
                self.assertNotIn('guide', ks, (start, room))
                for nid in p[:-1]:
                    self.assertNotEqual(self.merged[nid].get('kind'), 'room', (start, room, nid))
                self.assertEqual(self.merged[p[-2]]['sheet'], 64)
        for room, stair in (('p:64:241', 's:64:E'), ('p:64:243', 's:64:E'), ('p:64:245', 's:64:E'),
                            ('p:64:246', 's:64:E'), ('p:64:255', 's:64:E'), ('p:64:260', 's:64:E'),
                            ('p:64:219', 's:64:V'), ('p:64:225', 's:64:V')):
            p = self.path(stair, room, allow_sheets={64})
            self.assertIsNotNone(p, (stair, room))
            self.assertNotIn('stairs', self.kinds(p))

    def test_13_floor3_right_side_and_312(self):
        # 316, 318, 319, 314, 323 — от лестницы Е по walk-сети листа 111
        for room in ('p:111:316', 'p:111:318', 'p:111:319', 'p:111:314', 'p:111:323'):
            p = self.path('s:111:E', room, allow_sheets={111})
            self.assertIsNotNone(p, room)
            self.assertEqual(self.kinds(p), ['walk'] * (len(p) - 1), room)
        self.assertIn('j:111:pal-79', self.path('s:111:E', 'p:111:314', allow_sheets={111}))
        self.assertIn('j:111:pal-82', self.path('s:111:E', 'p:111:323', allow_sheets={111}))
        # 312: с 62 через лестницу И (64->111) и guide от площадки И
        p = self.path('e:62:right', 'p:111:312')
        self.assertIsNotNone(p)
        ks = self.kinds(p)
        self.assertEqual(ks.count('guide'), 1)
        self.assertIn('stairs', ks)
        self.assertIn('s:64:I', p)
        self.assertIn('s:111:I', p)
        self.assertIn('j:111:pal-I', p)
        self.assertEqual(p[-1], 'p:111:312')
        self.assertEqual(p[-3:], ['s:111:I', 'j:111:pal-I', 'p:111:312'])
        # без 312 не идём: в пути нет комнат-посредников
        for nid in p[:-1]:
            self.assertNotEqual(self.merged[nid].get('kind'), 'room', nid)
        self.assertEqual(self.path('s:111:E', 'p:111:312', allow_sheets={111}), None)
        # на 111 нет сквозного коридора В<->Е и хода от В к правым комнатам
        self.assertIsNone(self.path('s:111:V', 's:111:E', allow_sheets={111}))
        for room in ('p:111:316', 'p:111:318', 'p:111:319', 'p:111:314', 'p:111:323', 'p:111:312'):
            self.assertIsNone(self.path('s:111:V', room, allow_sheets={111}), room)
        # 317б и 323а остаются plan
        self.assertEqual(self.merged['p:111:317б']['access'], 'plan')
        self.assertEqual(self.merged['p:111:317б']['point'], self.merged['p:111:317б']['center'])
        self.assertEqual(self.nodes['p:111:323а']['access'], 'plan')
        # НИ ОДИН walk-сегмент 111 не проходит сквозь 323, 323а, 314, 312, 318, 319
        boxes = [
            ('323', 2760, 2990, 745, 920), ('323а', 2660, 2740, 780, 935),
            ('314', 2505, 2640, 825, 930), ('312', 3200, 3680, 745, 920),
            ('318', 2472, 2625, 540, 648), ('319', 2250, 2400, 455, 575),
        ]
        for a, b, p1, p2 in self.walk_segments(111):
            for k in range(0, 101):
                t = k / 100.0
                x = p1[0] + (p2[0] - p1[0]) * t
                y = p1[1] + (p2[1] - p1[1]) * t
                for name, x0, x1, y0, y1 in boxes:
                    self.assertFalse(x0 <= x <= x1 and y0 <= y <= y1,
                                     'walk %s — %s crosses %s at (%.1f, %.1f)' % (a, b, name, x, y))
        # 312: к двери ведёт только guide (не walk)
        self.assertEqual(self.kinds(self.path('j:111:pal-I', 'p:111:312', allow_sheets={111})), ['guide'])

    def test_14_floor3_west_wing_and_341g(self):
        # коридор западного крыла x≈277: локально достижимы 326 и новые ЛКС-комнаты
        for nid in ('j:111:pal-326', 'j:111:pal-LW-930', 'j:111:pal-330-329', 'j:111:pal-LW-1075',
                    'j:111:pal-332-331', 'j:111:pal-334-333', 'j:111:pal-LW-1270',
                    'j:111:pal-336', 'j:111:pal-335', 'j:111:pal-338', 'j:111:pal-LW-end'):
            self.assertIn(nid, self.nodes)
            self.assertEqual(self.nodes[nid]['point'][0], 277, nid)
        for room in ('p:111:326', 'p:111:329', 'p:111:330', 'p:111:331', 'p:111:332',
                     'p:111:333', 'p:111:334', 'p:111:335', 'p:111:336', 'p:111:338'):
            p = self.path('j:111:pal-LW-780', room, allow_sheets={111})
            self.assertIsNotNone(p, room)
            self.assertEqual(self.kinds(p), ['walk'] * (len(p) - 1), room)
            self.assertEqual(self.merged[p[-2]]['point'][0], 277, room)
        # фрагмент не подключён к лестницам В/Е и входам (без выдуманной лестницы)
        for start in ('s:111:E', 's:111:V'):
            for room in ('p:111:326', 'p:111:329', 'p:111:335'):
                self.assertIsNone(self.path(start, room, allow_sheets={111}), (start, room))
        for room in ('p:111:329', 'p:111:330', 'p:111:338'):
            self.assertIsNone(self.path('e:62:left', room), room)
            self.assertIsNone(self.path('e:62:right', room), room)
        # 341г.* северной части остаются plan (входы изнутри блока)
        for label in ('341г.11', '341г.12', '341г.13', '341г.14', '341г.15', '341г.16'):
            nid = 'p:111:' + label
            self.assertEqual(self.merged[nid]['access'], 'plan', nid)
            self.assertEqual(self.adj.get(nid, []), [], nid)

    def test_15_links_and_axes(self):
        for nid, xy in (('j:64:pal-N-end', [1654, 310]), ('j:64:pal-S-end', [2425, 168]),
                        ('j:64:pal-east-end', [3640, 772]), ('j:64:pal-corner', [420, 772]),
                        ('j:64:pal-to67', [405, 772]), ('j:111:pal-N-end', [2434, 300]),
                        ('j:111:pal-LW-end', [277, 1460])):
            self.assertIn(nid, self.nodes)
            self.assertEqual(self.nodes[nid]['point'], xy, nid)
            self.assertGreaterEqual(len(self.adj.get(nid, [])), 1, nid)
        for nid in ('j:64:pal-N-end', 'j:64:pal-S-end', 'j:111:pal-N-end', 'j:111:pal-LW-end'):
            self.assertEqual(len(self.adj.get(nid, [])), 1, nid + ' must be a corridor endpoint')
        # LW-780 и vestibule теперь степень 2: цепочка + подход к лестнице Б
        self.assertEqual(len(self.adj['j:111:pal-LW-780']), 2)
        self.assertEqual(self.kind_between('j:111:pal-LW-780', 's:111:B'), 'walk')
        self.assertEqual(len(self.adj['j:64:pal-vestibule']), 2)
        self.assertEqual(self.kind_between('j:64:pal-vestibule', 's:64:B'), 'walk')
        # east-end теперь ведёт к лестнице И (degree 2), to67 — walk к corner + guide к 67
        self.assertEqual(len(self.adj.get('j:64:pal-east-end', [])), 2)
        self.assertEqual(self.kind_between('j:64:pal-east-end', 'j:64:pal-96'), 'walk')
        self.assertEqual(len(self.adj.get('j:64:pal-to67', [])), 2)
        self.assertEqual(self.kind_between('j:64:pal-to67', 'j:64:pal-corner'), 'walk')
        self.assertEqual(self.kind_between('j:64:pal-to67', 'j:67:pal-entry'), 'guide')
        for nid in ('j:64:pal-V', 'j:64:pal-N-680', 'j:64:pal-N-649', 'j:64:pal-N-600',
                    'j:64:pal-219-225', 'j:64:pal-N-410'):
            self.assertEqual(self.nodes[nid]['point'][0], 1655, nid)
        self.assertEqual(self.nodes['j:64:pal-N-end']['point'][0], 1654)
        for nid in ('j:64:toSouth', 'j:64:pal-S-650', 'j:64:pal-241', 'j:64:pal-S-470',
                    'j:64:pal-243'):
            self.assertEqual(self.nodes[nid]['point'][0], 2436, nid)
        # Юг к 119: сведение к оси x=2425 в полосе 58 (левее 247), не через помещение.
        for nid, y in (('j:64:pal-S-280', 280), ('j:64:pal-S-200', 200), ('j:64:pal-S-end', 168)):
            self.assertEqual(self.nodes[nid]['point'], [2425, y], nid)
            self.assertIn(nid, self.merged)
        self.assertEqual(
            self.kind_between('j:64:pal-243', 'j:64:pal-S-280'), 'walk')
        self.assertEqual(
            self.edge_by_pair[frozenset(('j:64:pal-243', 'j:64:pal-S-280'))]['via'],
            [[2425, 310], [2425, 290]])
        for nid in ('j:64:pal-S-280', 'j:64:pal-S-200', 'j:64:pal-S-end'):
            note = self.nodes[nid].get('note') if nid == 'j:64:pal-S-end' else \
                self.edge_by_pair[frozenset(('j:64:pal-243', 'j:64:pal-S-280'))].get('note', '')
            self.assertTrue(note, nid)
        self.assertIn('указанию владельца', self.nodes['j:64:pal-S-end'].get('note', ''))
        self.assertIn('обмеров', self.nodes['j:64:pal-S-end'].get('note', ''))
        # 247 и 201а — plan, без рёбер и транзита
        for bad in ('p:64:247', 'p:64:201а'):
            self.assertEqual(self.merged[bad]['access'], 'plan', bad)
            self.assertEqual(self.adj.get(bad, []), [], bad)
        self.assertLess(self.merged['p:64:219']['point'][0], 1644)
        self.assertGreater(self.merged['p:64:225']['point'][0], 1644)
        self.assertGreater(self.merged['p:64:241']['point'][0], 2436)
        self.assertGreater(self.merged['p:64:243']['point'][0], 2436)
        self.assertEqual(self.nodes['j:64:pal-c227']['point'], [2040, 728])
        self.assertNotIn('p:64:227', {n for e in self.edges for n in (e['a'], e['b'])})

    def test_15a_stair_B_west_wing_links_and_honest_boundaries(self):
        # пороги и ближайшие оси по palace-B.md (допуск 0.5 px)
        def edge(a, b):
            e = self.edge_by_pair.get(frozenset((a, b)))
            self.assertIsNotNone(e, f'нет ребра {a} — {b}')
            return e
        e62 = edge('s:62:B', 'j:62:pal-B-axis')
        self.assertEqual(e62['kind'], 'walk')
        self.assertEqual(e62['via'], [[211, 768]])
        self.assertEqual(self.nodes['j:62:pal-B-axis']['point'], [232, 768])
        e64 = edge('s:64:B', 'j:64:pal-vestibule')
        self.assertEqual(e64['kind'], 'walk')
        self.assertEqual(e64['via'], [[211.5, 769]])
        self.assertEqual(self.nodes['j:64:pal-vestibule']['point'], [236, 772])
        e111 = edge('s:111:B', 'j:111:pal-LW-780')
        self.assertEqual(e111['kind'], 'walk')
        self.assertEqual(e111['via'], [[250, 768]])
        self.assertEqual(self.nodes['j:111:pal-LW-780']['point'], [277, 780])

        # 261 <-> 326 и 262 <-> 338 туда и обратно: только walk/stairs, без комнат-посредников
        for a, b, must in (
            ('p:64:261', 'p:111:326', ['s:64:B', 's:111:B', 'j:111:pal-LW-780', 'j:111:pal-326']),
            ('p:111:326', 'p:64:261', ['s:111:B', 's:64:B', 'j:64:pal-vestibule', 'j:64:pal-261']),
            ('p:64:262', 'p:111:338', ['s:64:B', 's:111:B', 'j:111:pal-338']),
            ('p:111:338', 'p:64:262', ['s:111:B', 's:64:B', 'j:64:pal-262']),
        ):
            p = self.path(a, b, blocked_transit=True)
            self.assertIsNotNone(p, f'нет пути {a} -> {b}')
            for nid in must:
                self.assertIn(nid, p, f'{a} -> {b} misses {nid}')
            kinds = [self.edge_by_pair[frozenset(x)].get('kind') or self.edge_by_pair[frozenset(x)]['kind']
                     for x in zip(p, p[1:])]
            self.assertEqual(set(kinds) - {'walk', 'stairs'}, set(), (a, b, kinds))
            # транзит через комнаты запрещён: все промежуточные — не room
            for nid in p[1:-1]:
                self.assertNotEqual(self.merged.get(nid, {}).get('kind'), 'room', (a, b, nid))

        # честные границы: нет сквозного прохода через 22в к столовым, 325/327.1 и центру дворца
        self.assertIsNone(self.path('j:64:pal-vestibule', 'j:64:pal-corner'))
        self.assertIsNone(self.path('j:64:pal-vestibule', 'j:64:pal-to67'))
        self.assertIsNone(self.path('s:64:B', 'p:64:260'))
        self.assertIsNone(self.path('j:64:pal-vestibule', 'p:64:255'))
        # 62: от Б только локальный торец, без выхода к проходным/входам и В/Е
        for target in ('e:62:left', 'e:62:right', 's:62:V', 's:62:E'):
            self.assertIsNone(self.path('s:62:B', target, allow_sheets={62}), target)
        # Б не соединяется с В/Е и центром дворца только ради связности карты
        for a, b in (('s:64:B', 's:64:V'), ('s:64:B', 's:64:E'), ('s:111:B', 's:111:V'),
                     ('s:111:B', 's:111:E'), ('j:111:pal-LW-780', 'j:111:pal-Ec'),
                     ('j:111:pal-LW-780', 'j:111:pal-I'), ('p:111:326', 's:111:E')):
            self.assertIsNone(self.path(a, b), f'ложная связь {a} -- {b}')
        # 325/327.1 (если есть в базе) и 340а/340/340.1/340.2 недостижимы из западного крыла
        for rid in ('p:111:325', 'p:111:327.1', 'p:111:340', 'p:111:340а', 'p:111:340.1', 'p:111:340.2'):
            self.assertIsNone(self.path('j:111:pal-LW-780', rid), rid)
            self.assertIsNone(self.path('s:111:B', rid), rid)
        # 326 и 338 доступны с 3 этажа через Б, но не из центрального коридора 111 напрямую
        self.assertIsNone(self.path('p:111:326', 'j:111:pal-316b', allow_sheets={111}))
        self.assertIsNone(self.path('p:111:338', 'j:111:pal-316b', allow_sheets={111}))

    def test_15b_64_corridor_y761_doors_and_swap_bend(self):
        # Ось коридора крыла столовых y=761, дверь [1458,761], затем y=755 в холл к x1655.
        axis = [('j:64:pal-260', [479, 761]), ('j:64:pal-259', [607, 761]), ('j:64:pal-257', [705, 761]),
                ('j:64:pal-255', [924, 761]), ('j:64:pal-2531', [996, 761]), ('j:64:pal-253', [1142, 761]),
                ('j:64:pal-1458', [1458, 761])]
        for nid, pt in axis:
            self.assertEqual(self.nodes[nid]['point'], pt, nid)
        self.assertEqual(self.nodes['j:64:pal-V']['point'], [1655, 755])
        # шесть дверей 253/253.1/255/257/259/260 — ровно по одной риске, порог y=785, center сохранён
        for rid, x, jn in (('260', 479, 'j:64:pal-260'), ('259', 607, 'j:64:pal-259'),
                           ('257', 705, 'j:64:pal-257'), ('255', 924, 'j:64:pal-255'),
                           ('253.1', 996, 'j:64:pal-2531'), ('253', 1142, 'j:64:pal-253')):
            nid = 'p:64:' + rid
            self.assertEqual(self.merged[nid]['point'], [x, 785], nid)
            self.assertEqual(self.merged[nid]['access'], 'door', nid)
            self.assertEqual(self.merged[nid]['center'], self.other_by_id[nid]['center'], nid)
            self.assertEqual(sorted(self.adj[nid]), [jn], nid)
            self.assertEqual(self.kind_between(nid, jn), 'walk')
        # ось 761 связана с corner и холлом V
        self.assertEqual(self.kind_between('j:64:pal-corner', 'j:64:pal-260'), 'walk')
        self.assertEqual(self.kind_between('j:64:pal-1458', 'j:64:pal-V'), 'walk')
        # поворот по x1655: изгиб через узкий одноштриховый порог [1627,659] западнее двойной перегородки
        bend = self.edge_by_pair[frozenset(('j:64:pal-N-680', 'j:64:pal-N-649'))]
        self.assertEqual(bend['kind'], 'walk')
        self.assertEqual(bend['via'], [[1627, 680], [1627, 659], [1627, 649]])
        self.assertEqual(self.nodes['j:64:pal-N-680']['point'], [1655, 680])
        self.assertEqual(self.nodes['j:64:pal-N-649']['point'], [1655, 649])
        self.assertTrue(self.nodes['j:64:pal-N-680'].get('note'))
        # выше y=310 линии нет: 201а/№49/№61 не транзит; 219 и 225 не отрезаны
        self.assertEqual(self.nodes['j:64:pal-N-end']['point'], [1654, 310])
        self.assertEqual(self.nodes['j:64:pal-N-end']['kind'], 'junction')
        self.assertEqual(self.nodes['j:64:pal-N-end'].get('label'), 'У 219')
        self.assertNotIn('aliases', self.nodes['j:64:pal-N-end'])
        for p219 in ('p:64:219', 'p:64:225'):
            p = self.path('s:64:V', p219)
            self.assertIsNotNone(p, p219)
            self.assertNotIn('guide', self.kinds(p), p219)
            self.assertIn('j:64:pal-N-649', p, p219)
            self.assertIn('j:64:pal-N-680', p, p219)
            self.assertNotIn('p:64:201а', p)
            # от столовой 253 до 219/225 — обычный walk без guide
            q = self.path('p:64:253', p219)
            self.assertIsNotNone(q, p219)
            self.assertEqual(set(self.kinds(q)), {'walk'}, p219)
            self.assertIn('p:64:253', q)
        # нет ребра напрямую N-680→N-649 в обход изгиба
        direct = [e for e in self.edges if {e['a'], e['b']} == {'j:64:pal-N-680', 'j:64:pal-N-649'}]
        self.assertEqual(len(direct), 1)

    def test_16_idempotent_rebuild(self):
        # Повторяемость сборщика проверяем во временной копии, не перезаписывая рабочую сеть.
        import shutil
        import tempfile
        net_path = os.path.join(NET, 'palace.json')
        with open(net_path, 'rb') as f:
            before = f.read()
        with tempfile.TemporaryDirectory(prefix='palace_rebuild_') as td:
            nav = os.path.join(td, 'navigator')
            os.makedirs(os.path.join(nav, 'tools', 'network'))
            shutil.copytree(os.path.dirname(BUILD),
                            os.path.join(nav, 'tools', 'network', 'palace'))
            net = os.path.join(nav, 'public', 'network')
            os.makedirs(net)
            for name in ('other', 'tower', 'palace'):
                shutil.copy2(os.path.join(NET, name + '.json'),
                             os.path.join(net, name + '.json'))
            script = os.path.join(nav, 'tools', 'network', 'palace', 'build_palace.py')
            r = subprocess.run([sys.executable, '-B', script],
                               capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)
            with open(os.path.join(net, 'palace.json'), 'rb') as f:
                after = f.read()
        with open(net_path, 'rb') as f:
            self.assertEqual(f.read(), before, 'рабочий palace.json не должен меняться тестом')
        self.assertEqual(before, after, 'build_palace.py is not idempotent')

    def test_17_overlays_exist(self):
        from PIL import Image
        for sheet in (62, 64, 111, 67):
            p = os.path.join(QA, f'overlay_{sheet}.png')
            self.assertTrue(os.path.exists(p), p)
            self.assertGreater(os.path.getsize(p), 60000, p)
            with Image.open(p) as im:
                with Image.open(os.path.join(ATLAS, f'{sheet}.webp')) as src:
                    self.assertEqual(im.size, src.size, f'overlay_{sheet} size')
        crops = ['crop_62_entrances.png', 'crop_64_canteen.png', 'crop_64_center.png',
                 'crop_64_right.png', 'crop_64_farE.png',
                 'crop_111_blockE.png', 'crop_111_wing.png', 'crop_111_farE.png',
                 'crop_111_leftwing.png', 'crop_111_north.png',
                 'crop_67_entry.png', 'crop_67_hall.png', 'crop_67_west.png']
        for name in crops:
            p = os.path.join(QA, name)
            self.assertTrue(os.path.exists(p), p)
            self.assertGreater(os.path.getsize(p), 15000, p)


if __name__ == '__main__':
    unittest.main(verbosity=2)
