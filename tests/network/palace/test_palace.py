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
QA = os.path.join(ROOT, '.studio', 'qa', 'navigator', 'p12', 'palace')

SHEETS = {62, 64, 111, 113, 115, 67, 68, 66, 71}
BUILDING = {62: 15, 64: 15, 111: 15, 113: 15, 115: 15, 67: 17, 68: 17, 66: 17, 71: 17}
FLOORS = {62: '1', 64: '2', 111: '3', 113: '2 антр', 115: '3 антр', 67: '2', 68: '3', 66: '1', 71: '1 антр'}
H = {62: 1636, 64: 1644, 111: 1629, 67: 1347, 68: 1347, 66: 1544, 71: 1527,
     113: 1646, 115: 1644}
W = {62: 4096, 64: 4096, 111: 4096, 67: 3068, 68: 3039, 66: 3037, 71: 3084,
     113: 4096, 115: 4096}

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
    # p12: 64 — уточнённые 261 [212,863] и 225 [1681,491]; 219 на линии в развилку [1570,500];
    #      212 с оси x3843; 201/200/200.4 с оси x3843; 271/272/273 у коридора x236.
    'p:64:261': (212, 863), 'p:64:225': (1681, 491), 'p:64:219': (1614, 500),
    'p:64:212': (3875, 860), 'p:64:201': (3824, 1466), 'p:64:200': (3875, 1466),
    'p:64:200.4': (3901, 1543), 'p:64:271': (204, 1403), 'p:64:272': (264, 1403),
    'p:64:273': (176, 1536),
    # 111: блок 341, К (300/301/302), холл 113 и антресоль 115 (312а, 450)
    'p:111:341': (1369, 755), 'p:111:341.3': (877, 758), 'p:111:341.1': (812, 815),
    'p:111:341.2': (798, 866), 'p:111:327.1': (779, 834), 'p:111:341б': (1431, 779),
    'p:111:300': (3910, 1529), 'p:111:301': (3831, 1451), 'p:111:302': (3883, 1451),
    'p:113:219.а1': (1489, 581), 'p:113:219.а2': (1541, 597), 'p:113:219.а3': (1563, 565),
    'p:113:219.а4': (1523, 592), 'p:113:219.а5': (1580, 434),
    'p:115:312.а': (3150, 839), 'p:115:312.а1': (3168, 856), 'p:115:312.а2': (3147, 809),
    'p:115:450': (3897, 733), 'p:115:450.1': (3879, 676), 'p:115:450.2': (3879, 630),
    'p:115:450.3': (3879, 571), 'p:115:450.7': (3919, 569), 'p:115:450.8': (3919, 630),
    'p:115:450.9': (3919, 688),
    # 62: К → 101/102
    'p:62:101': (3796, 1382), 'p:62:102': (3848, 1358),
}
# Патчи, добавляемые модулем local_stairs.py (локальные марши p12; 178 — при его наличии).
LOCAL_PATCHES = {
    'p:64:214': (3872, 718), 'p:64:215': (3826, 683), 'p:64:215.1': (3783, 683),
    'p:64:215.2': (3804, 665), 'p:64:216': (3872, 649), 'p:64:218': (3872, 551),
    'p:64:213': (3968, 474), 'p:111:313.6': (3821, 676), 'p:111:313.4': (3784, 600),
    'p:111:313.3': (3920, 599), 'p:111:313.2': (3941, 654), 'p:111:313.5': (3920, 513),
    'p:113:213.а1': (3772, 477), 'p:67:249.3': (1893, 613), 'p:67:249.6': (1893, 744),
    'p:68:349': (1228, 680), 'p:68:349.6': (851, 774), 'p:68:349.1': (713, 590),
    'p:68:349.2': (1286, 332), 'p:68:349.3': (2725, 288), 'p:68:349.5': (1286, 1012),
    'p:68:349.4': (2725, 1074),
    'p:66:178': (2628, 262), 'p:66:178.3': (2821, 569), 'p:66:178.2': (2821, 856),
    'p:66:178.1': (2866, 1036), 'p:71:178.а1': (2817, 740), 'p:71:178.а2': (2761, 1186),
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
    # p12: западный торец 111 — 340а/340/340.2/340.1 получили пороги (центры прежние)
    '340': ((175, 1544), (220, 1528)),
    '340а': ((282, 1544), (277, 1474)),
    '340.1': ((137, 1499), (147, 1512)),
    '340.2': ((190, 1499), (194, 1512)),
}
# Комнаты, которые local_stairs.py добавляет в palace.nodes (не дублируют other.json).
GUIDE_64_TEXT = 'После столовых поверните направо, в сторону Дома физики'
GUIDE_64_BACK = 'Выйдите из Дома физики в коридор дворца, к столовым'
GUIDE_111_TEXT = 'От лестницы И пройдите по холлу правого входа к аудитории 312 — её вход справа.'
GUIDE_111_BACK = 'Выйдите из аудитории 312 в холл правого входа и вернитесь к лестнице И.'
GUIDE_312_IN_TEXT = 'Войдите в аудиторию 312 через правый вход. Внутри найдите малую лестницу 85а.'
GUIDE_312_IN_BACK = 'Выйдите из 312 через правый вход в холл и пройдите к лестнице И.'
# Комнаты с двумя walk-входами p12 (прямой отвод для старта/финиша + ветка внутрь) и 7 хабов local_stairs.
TWO_EDGE_ROOMS = {
    'p:111:312', 'p:64:219', 'p:115:450', 'p:111:341', 'p:111:341.3',
    'p:111:340а', 'p:111:340', 'p:113:219.а4',
    'p:64:215', 'p:111:313.6', 'p:111:313.3', 'p:68:349', 'p:68:349.2',
    'p:68:349.5', 'p:66:178',
}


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
            self.assertEqual(n.get('floor'), FLOORS[n['sheet']], n['id'])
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
        for sid in ('s:62:V', 's:62:E', 's:64:V', 's:64:E', 's:111:V', 's:111:E', 's:64:I', 's:111:I',
                    's:62:A', 's:64:A', 's:111:A', 's:62:K', 's:64:K', 's:111:K', 's:62:I', 's:115:I',
                    's:64:219a', 's:113:219a', 's:111:312a', 's:115:312a'):
            self.assertIn(sid, self.nodes)
            self.assertEqual(self.nodes[sid]['kind'], 'stairs')
            self.assertTrue(self.nodes[sid].get('label'))
        # p12: точки лестниц до первой ступени/по центрам рисок
        self.assertEqual(self.nodes['s:64:I']['point'], [3895, 776])
        self.assertEqual(self.nodes['s:111:I']['point'], [3905, 765])
        self.assertEqual(self.nodes['s:62:A']['point'], [304, 1532])
        self.assertEqual(self.nodes['s:64:A']['point'], [307, 1543])
        self.assertEqual(self.nodes['s:111:A']['point'], [347, 1528])
        self.assertEqual(self.nodes['s:62:K']['point'], [3750, 1532])
        self.assertEqual(self.nodes['s:64:K']['point'], [3775, 1543])
        self.assertEqual(self.nodes['s:111:K']['point'], [3780, 1527])
        self.assertEqual(self.nodes['s:62:I']['point'], [3972, 768])
        self.assertEqual(self.nodes['s:64:219a']['point'], [1501, 598])
        self.assertEqual(self.nodes['s:113:219a']['point'], [1523, 600])
        self.assertEqual(self.nodes['s:111:312a']['point'], [3165, 837])
        self.assertEqual(self.nodes['s:115:312a']['point'], [3154, 841])
        self.assertEqual(self.nodes['s:115:I']['point'], [3897, 758])
        self.assertEqual(self.nodes['j:111:pal-V']['point'], [1650, 754])
        self.assertEqual(self.nodes['j:111:pal-V-left']['point'], [1520, 754])
        self.assertEqual(self.nodes['j:64:pal-261']['point'], [236, 863])
        self.assertEqual(self.nodes['j:64:pal-225']['point'], [1655, 491])
        self.assertEqual(self.nodes['j:64:pal-Ecorr']['point'], [3843, 776])
        self.assertEqual(self.nodes['j:67:pal-ring-W']['point'], [1915, 680])
        self.assertEqual(self.nodes['j:67:pal-w1']['point'], [1750, 680])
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
        base = {
            frozenset(('s:62:V', 's:64:V')), frozenset(('s:64:V', 's:111:V')),
            frozenset(('s:62:E', 's:64:E')), frozenset(('s:64:E', 's:111:E')),
            frozenset(('s:64:I', 's:111:I')),
            frozenset(('s:62:B', 's:64:B')), frozenset(('s:64:B', 's:111:B')),
        }
        # p12: торцевые А и К (1↔2↔3), наружное начало И на 62, верх И на 115, антресольные 219а и 85а.
        p12 = {
            frozenset(('s:62:A', 's:64:A')), frozenset(('s:64:A', 's:111:A')),
            frozenset(('s:62:K', 's:64:K')), frozenset(('s:64:K', 's:111:K')),
            frozenset(('s:62:I', 's:64:I')), frozenset(('s:111:I', 's:115:I')),
            frozenset(('s:64:219a', 's:113:219a')), frozenset(('s:111:312a', 's:115:312a')),
        }
        local = {
            frozenset(('s:64:215', 's:111:215')), frozenset(('s:64:218', 's:113:218')),
            frozenset(('s:67:249', 's:68:249')),
        }
        optional = {frozenset(('s:66:178', 's:71:178'))}
        stairs = [e for e in self.edges if e['kind'] == 'stairs']
        got = {frozenset((e['a'], e['b'])) for e in stairs}
        self.assertTrue((base | p12 | local) <= got, (base | p12 | local) - got)
        self.assertTrue(got <= (base | p12 | local | optional), got - (base | p12 | local | optional))
        for e in stairs:
            self.assertTrue(e.get('text') and e.get('back'), e)
            self.assertEqual(e['text'], e['text'].strip())
            self.assertNotIn('via', e)
            a, b = self.merged[e['a']], self.merged[e['b']]
            self.assertEqual(a['building'], b['building'], e)
            self.assertNotEqual(a['sheet'], b['sheet'], e)
            if 'антресол' in e['text'] or 'антресол' in e['back']:
                self.assertIn('на антресоль', e['text'])
                self.assertIn('с антресоли', e['back'])
            else:
                self.assertIn('лестниц', e['text'])
                self.assertIn('этаж', e['text'])
        # 1↔3 напрямую не выдумываем: у А и К только соседние пары 62↔64 и 64↔111
        for a, b in (('s:62:A', 's:111:A'), ('s:62:K', 's:111:K'), ('s:62:I', 's:111:I')):
            self.assertNotIn(frozenset((a, b)), got)
        for sid in ('s:62:V', 's:64:V', 's:111:V'):
            self.assertTrue(1600 <= self.nodes[sid]['point'][0] <= 1660, sid)
        for sid in ('s:62:E', 's:64:E', 's:111:E'):
            self.assertTrue(2390 <= self.nodes[sid]['point'][0] <= 2500, sid)
        self.assertEqual(self.nodes['s:64:I']['point'], [3895, 776])
        self.assertEqual(self.nodes['s:111:I']['point'], [3905, 765])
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
        self.assertTrue(all(e['kind'] == 'walk' for e in on62))
        # входы с площади ведут только к В/Е; у лестницы Б на 62 — ось [232,768], от неё коридор к А и К
        self.assertEqual(sorted(self.adj['e:62:left']), ['s:62:V'])
        self.assertEqual(sorted(self.adj['e:62:right']), ['s:62:E'])
        self.assertEqual(sorted(self.adj['j:62:pal-B-axis']), ['j:62:pal-A', 's:62:B'])
        self.assertEqual(self.nodes['j:62:pal-B-axis']['point'], [232, 768])
        # 62: коридор x232 к А (через [232,1466], порог [286,1532]) и холл 43 к К (ось x3823, проём y1478)
        eA = self.edge_by_pair[frozenset(('j:62:pal-B-axis', 'j:62:pal-A'))]
        # p12 (блокер общего аудита, 62): реальные архитектурные точки вдоль свободного коридора x232
        self.assertEqual(eA['via'], [[232, 803], [232, 1160], [232, 1466], [230, 1476]])
        self.assertEqual(eA['a'], 'j:62:pal-B-axis'); self.assertEqual(eA['b'], 'j:62:pal-A')
        self.assertEqual(self.edge_by_pair[frozenset(('j:62:pal-A', 's:62:A'))]['via'], [[286, 1532]])
        eK = self.edge_by_pair[frozenset(('s:62:K', 'j:62:pal-K'))]
        self.assertEqual(eK['via'], [[3768, 1532]])
        self.assertEqual(self.edge_by_pair[frozenset(('j:62:pal-K', 'j:62:pal-K-37'))]['via'], [[3823, 1478], [3823, 1412]])
        self.assertEqual(self.adj['s:62:I'], ['s:64:I'], 'наружное И на 62 изолировано: только stairs к 64, не к оси К')

    def test_05_patches_16_thresholds(self):
        expected = set(REQUIRED_PATCHES) | set(LOCAL_PATCHES)
        self.assertTrue(expected <= set(self.patches), expected - set(self.patches))
        self.assertTrue(set(self.patches) - expected <= {'p:66:178.4'}, set(self.patches) - expected)
        for rid, xy in LOCAL_PATCHES.items():
            self.assertEqual(self.patches[rid]['point'], list(xy), rid)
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
            if rid == 'p:111:312':
                # 312: guide от И (сохранён) + walk от порога внутрь зала к 85а
                self.assertEqual(sorted(self.adj[rid]), ['j:111:pal-312-in', 'j:111:pal-I'], rid)
                self.assertEqual(self.kind_between(rid, 'j:111:pal-I'), 'guide')
                self.assertEqual(self.kind_between(rid, 'j:111:pal-312-in'), 'walk')
                continue
            if rid in TWO_EDGE_ROOMS:
                # p12: второй вход — walk к подходу/внутрь (прямой отвод для старта/финиша помещения)
                self.assertEqual(len(self.adj.get(rid, [])), 2, rid)
                for nb in self.adj[rid]:
                    self.assertTrue(nb.startswith('j:') or nb in ('s:115:I', 's:113:219a'), (rid, nb))
                continue
            self.assertEqual(len(self.adj.get(rid, [])), 1, rid + ' must have exactly one door edge')
            nb = self.adj[rid][0]
            self.assertTrue(nb.startswith('j:'), rid + ' door edge must go to a junction')
        # 323: только западная дверь; ложный порог в центре 323 убран
        self.assertEqual(self.merged['p:111:323']['point'], [2750, 756])
        self.assertEqual(self.merged['p:111:323']['center'], [2889, 834])
        self.assertEqual(self.adj['p:111:323'], ['j:111:pal-82'])
        # 319/318 ведут к узлам 316b/316a; 316 — к pal-316
        self.assertEqual(self.adj['p:64:261'], ['j:64:pal-261'])
        self.assertEqual(self.adj['p:64:225'], ['j:64:pal-225'])
        self.assertEqual(sorted(self.adj['p:64:219']), ['j:64:pal-219-225', 'j:64:pal-219-in'])
        self.assertEqual(self.adj['p:64:212'], ['j:64:pal-212'])
        self.assertEqual(self.adj['p:64:201'], ['j:64:pal-1466'])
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
                if label in ('340',):
                    self.assertEqual(sorted(self.adj[nid]), ['j:111:pal-340-in', 'j:111:pal-340a'], nid)
                elif label == '340а':
                    self.assertEqual(sorted(self.adj[nid]), ['j:111:pal-340a', 'j:111:pal-LW-end'], nid)
                else:
                    self.assertEqual(len(self.adj.get(nid, [])), 1, nid)
                for nb in self.adj[nid]:
                    self.assertEqual(self.kind_between(nid, nb), 'walk', (nid, nb))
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
        allowed = set(REQUIRED_PATCHES) | set(LOCAL_PATCHES)
        self.assertTrue(set(REQUIRED_PATCHES) <= touched)
        self.assertTrue(touched - allowed <= {'p:66:178.4'}, touched - allowed)
        self.assertTrue(allowed <= touched, allowed - touched)
        for nid in own_rooms - touched:
            self.assertEqual(self.other_by_id[nid]['access'], 'plan', nid)
            self.assertEqual(self.adj.get(nid, []), [], nid)
        for e in self.edges:
            for end in (e['a'], e['b']):
                if end in self.other_by_id and self.other_by_id[end].get('sheet') == 67:
                    self.assertIn(end, allowed, 'palace edge must not touch 67 room ' + end)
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
        # guide 111: площадка И -> 312 (сохранён) и параллельный guide к узлу внутри 312 у входа (p12)
        g111 = [e for e in self.edges if e['kind'] == 'guide' and self.merged[e['a']]['sheet'] == 111]
        self.assertEqual(len(g111), 2)
        g312 = [e for e in g111 if e['b'] == 'p:111:312']
        self.assertEqual(len(g312), 1)
        self.assertEqual((g312[0]['a'], g312[0]['b']), ('j:111:pal-I', 'p:111:312'))
        self.assertEqual(g312[0]['text'], GUIDE_111_TEXT)
        self.assertEqual(g312[0]['back'], GUIDE_111_BACK)
        g312in = [e for e in g111 if e['b'] == 'j:111:pal-312-in']
        self.assertEqual(len(g312in), 1)
        self.assertEqual(g312in[0]['a'], 'j:111:pal-I')
        self.assertEqual(g312in[0]['text'], GUIDE_312_IN_TEXT)
        self.assertEqual(g312in[0]['back'], GUIDE_312_IN_BACK)
        # прочие guide не затронуты: 64<->67 + два 111 = три guide-ребра
        self.assertEqual(sum(1 for e in self.edges if e['kind'] == 'guide'), 3)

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
            if not (owner.startswith('j:67:pal-ring-N') or owner == 's:67:249—s:68:249'):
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
        # 312: с 62 через лестницы к площадке И (111) и существующий guide от j:111:pal-I к порогу 312
        p = self.path('e:62:right', 'p:111:312')
        self.assertIsNotNone(p)
        ks = self.kinds(p)
        self.assertEqual(ks.count('guide'), 1)
        self.assertIn('stairs', ks)
        self.assertIn('s:111:I', p)
        self.assertIn('j:111:pal-I', p)
        self.assertEqual(p[-1], 'p:111:312')
        self.assertEqual(p[-3:], ['s:111:I', 'j:111:pal-I', 'p:111:312'])
        # без 312 не идём: в пути нет комнат-посредников
        for nid in p[:-1]:
            self.assertNotEqual(self.merged[nid].get('kind'), 'room', nid)
        # на 111 нет сквозного коридора В<->Е и хода от В к правым комнатам
        self.assertIsNone(self.path('s:111:V', 's:111:E', allow_sheets={111}))
        for room in ('p:111:316', 'p:111:318', 'p:111:319', 'p:111:314', 'p:111:323', 'p:111:312'):
            self.assertIsNone(self.path('s:111:V', room, allow_sheets={111}), room)
        # 317б и 323а остаются plan
        self.assertEqual(self.merged['p:111:317б']['access'], 'plan')
        self.assertEqual(self.merged['p:111:317б']['point'], self.merged['p:111:317б']['center'])
        self.assertEqual(self.nodes['p:111:323а']['access'], 'plan')
        # НИ ОДИН walk-сегмент 111 не проходит сквозь 323, 323а, 314, 312, 318, 319
        # 312 в списке нет: с p12 линия проходит внутри свободной части 312 по y860 к лестнице 85а (по плану).
        boxes = [
            ('323', 2760, 2990, 745, 920), ('323а', 2660, 2740, 780, 935),
            ('314', 2505, 2640, 825, 930),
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
        for nid in ('j:64:pal-N-end', 'j:64:pal-S-end', 'j:111:pal-N-end'):
            self.assertEqual(len(self.adj.get(nid, [])), 1, nid + ' must be a corridor endpoint')
        # p12: LW-end ведёт в открытый холл 340а (коридор западного крыла продолжен к лестнице А и 340)
        self.assertEqual(sorted(self.adj['j:111:pal-LW-end']), ['j:111:pal-338', 'j:111:pal-340a', 'p:111:340а'])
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

        # 261 <-> 326 по-прежнему через Б (с уточнённой серединой двери 261 [212,863] и узлом [236,863]).
        # 262 <-> 338: после p12 короткий допустимый путь идёт по коридору 64 x236 к А и 340а (или через Б) —
        # в обоих случаях только walk/stairs и без транзита через комнаты.
        for a, b, must in (
            ('p:64:261', 'p:111:326', ['j:64:pal-261', 's:64:B', 's:111:B', 'j:111:pal-LW-780', 'j:111:pal-326']),
            ('p:111:326', 'p:64:261', ['s:111:B', 's:64:B', 'j:64:pal-vestibule', 'j:64:pal-261']),
            ('p:64:262', 'p:111:338', ['j:111:pal-338']),
            ('p:111:338', 'p:64:262', ['j:111:pal-338']),
        ):
            p = self.path(a, b, blocked_transit=True)
            self.assertIsNotNone(p, f'нет пути {a} -> {b}')
            for nid in must:
                self.assertIn(nid, p, f'{a} -> {b} misses {nid}')
            kinds = [self.edge_by_pair[frozenset(x)]['kind'] for x in zip(p, p[1:])]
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
        # 325/327.1 остаются недостижимы из западного крыла (327.1 открывается только из тамбура 341.1 со стороны В)
        for rid in ('p:111:325', 'p:111:327.1'):
            self.assertIsNone(self.path('j:111:pal-LW-780', rid), rid)
            self.assertIsNone(self.path('s:111:B', rid), rid)
        # p12: 340а/340/340.1/340.2 теперь достижимы из западного крыла через открытый холл 340а (только walk)
        for rid in ('p:111:340', 'p:111:340а', 'p:111:340.1', 'p:111:340.2'):
            p = self.path('j:111:pal-LW-end', rid, blocked_transit=True)
            self.assertIsNotNone(p, rid)
            self.assertEqual(set(self.kinds(p)), {'walk'}, rid)
            p2 = self.path('j:111:pal-LW-780', rid, blocked_transit=True)
            self.assertIsNotNone(p2, rid)
            self.assertTrue(set(self.kinds(p2)) <= {'walk', 'stairs'}, rid)
        # 326 и 338 доступны с 3 этажа через Б, но не из центрального коридора 111 напрямую
        self.assertIsNone(self.path('p:111:326', 'j:111:pal-316b', allow_sheets={111}))
        self.assertIsNone(self.path('p:111:338', 'j:111:pal-316b', allow_sheets={111}))
        # В и Б не соединены через комнаты: компоненты В/Е/И/К и Б/А/340 различны
        for a, b in (('s:62:V', 's:62:B'), ('s:111:V', 's:111:B'), ('s:64:V', 's:64:B'), ('s:64:E', 's:64:B'),
                     ('e:62:left', 'p:111:340'), ('e:62:right', 'p:111:340'), ('e:62:left', 'p:111:326')):
            self.assertIsNone(self.path(a, b), f'В и Б не должны сшиваться: {a} -- {b}')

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
        for sheet in (62, 64, 111, 113, 115, 67, 68, 66, 71):
            p = os.path.join(QA, f'overlay_{sheet}.png')
            self.assertTrue(os.path.exists(p), p)
            self.assertGreater(os.path.getsize(p), 60000, p)
            with Image.open(p) as im:
                with Image.open(os.path.join(ATLAS, f'{sheet}.webp')) as src:
                    self.assertEqual(im.size, src.size, f'overlay_{sheet} size')
        crops = ['crop_62_entrances.png', 'crop_62_A.png', 'crop_62_K.png',
                 'crop_64_canteen.png', 'crop_64_center.png', 'crop_64_right.png',
                 'crop_64_farE.png', 'crop_64_A.png', 'crop_64_K.png', 'crop_64_EE.png',
                 'crop_64_mid.png', 'crop_64_Kmid.png',
                 'crop_111_blockE.png', 'crop_111_wing.png', 'crop_111_farE.png',
                 'crop_111_leftwing.png', 'crop_111_north.png', 'crop_111_v341.png',
                 'crop_111_west340.png', 'crop_111_I96K.png', 'crop_111_corr108.png',
                 'crop_111_K109.png', 'crop_113_gallery219.png', 'crop_115_312a.png',
                 'crop_115_i450.png',
                 'crop_67_entry.png', 'crop_67_hall.png', 'crop_67_west.png', 'crop_67_club249.png',
                 'crop_68_club349N.png', 'crop_68_club349S.png', 'crop_68_club349E.png',
                 'crop_68_club349W.png', 'crop_66_club178.png', 'crop_71_antr178.png']
        for name in crops:
            p = os.path.join(QA, name)
            self.assertTrue(os.path.exists(p), p)
            self.assertGreater(os.path.getsize(p), 4000, p)

    # ---------- p12: малые лестницы, антресоли, торцы А/К, 219/219а, 312/85а, И/450
    def _edge(self, a, b):
        e = self.edge_by_pair.get(frozenset((a, b)))
        self.assertIsNotNone(e, f'нет ребра {a} — {b}')
        return e

    def test_18_p12_direct_branches_no_backtrack(self):
        # 219: сквозной via через порог + второй прямой walk к оси с теми же text/back
        through = self._edge('j:64:pal-219-225', 'j:64:pal-219-in')
        direct = self._edge('j:64:pal-219-225', 'p:64:219')
        for e in (through, direct):
            self.assertEqual(e['kind'], 'walk')
            self.assertEqual(e['text'], 'Пройдите по коротким ступеням у входа в 219.')
            self.assertEqual(e['back'], 'На выходе из 219 пройдите по коротким ступеням.')
        self.assertEqual(through['via'], [[1614, 500]])
        self.assertNotIn('via', direct)
        self.assertEqual(self.merged['p:64:225']['point'], [1681, 491])
        self.assertEqual(self.merged['p:64:261']['point'], [212, 863])
        self.assertEqual(self.nodes['j:64:pal-261']['point'], [236, 863])
        self.assertEqual(self.kind_between('p:64:225', 'j:64:pal-225'), 'walk')
        self.assertEqual(self.path('p:64:225', 'p:64:219'),
                         ['p:64:225', 'j:64:pal-225', 'j:64:pal-219-225', 'p:64:219'])

        # 450: прямой walk s:115:I → p:115:450 через [3897,741]; сквозной через y700 сохранён
        d450 = self._edge('s:115:I', 'p:115:450')
        self.assertEqual(d450['via'], [[3897, 741]])
        self.assertEqual(d450['text'], 'Пройдите к входу в 450. У входа есть ступени.')
        self.assertIn('ступени', d450['back'])
        t450 = self._edge('s:115:I', 'j:115:pal-450-in')
        self.assertEqual(t450['via'], [[3897, 741], [3897, 733]])
        self.assertEqual(self.merged['p:115:450']['point'], [3897, 733])
        self.assertEqual(self.path('s:115:I', 'p:115:450'), ['s:115:I', 'p:115:450'])
        self.assertEqual(self.path('p:115:450', 'p:115:450.9'),
                         ['p:115:450', 'j:115:pal-450-in', 'j:115:pal-450-9', 'p:115:450.9'])

        # 341: прямые walk p:111:341↔j:111:hal-1431 и p:111:341.3↔j:111:pal-341; ветки внутрь сохранены
        self.assertEqual(self.kind_between('p:111:341', 'j:111:hal-1431'), 'walk')
        self.assertEqual(self.kind_between('p:111:341.3', 'j:111:pal-341'), 'walk')
        self.assertNotIn('via', self._edge('p:111:341', 'j:111:hal-1431'))
        self.assertNotIn('via', self._edge('p:111:341.3', 'j:111:pal-341'))
        self.assertEqual(self.kind_between('p:111:341', 'j:111:pal-341'), 'walk')
        self.assertEqual(self.kind_between('p:111:341.3', 'j:111:pal-877'), 'walk')
        self.assertEqual(self.path('s:111:V', 'p:111:341')[-1], 'p:111:341')
        self.assertEqual(self.path('s:111:V', 'p:111:341')[-2], 'j:111:hal-1431')
        self.assertEqual(self.path('p:111:341', 'p:111:341.3'),
                         ['p:111:341', 'j:111:pal-341', 'p:111:341.3'])
        # короткая лестница: text/back только на ребре через марш
        stair = self._edge('j:111:pal-877', 'j:111:pal-815')
        self.assertEqual(stair['text'], 'Пройдите по короткой лестнице из 341.3 в тамбур.')
        self.assertEqual(stair['back'], 'Из тамбура пройдите по короткой лестнице в 341.3.')
        self.assertEqual(stair['via'], [[799, 760], [799, 774], [799, 794], [798, 795]])
        tambur = {'j:111:pal-815', 'j:111:pal-834', 'p:111:341.1', 'p:111:341.2', 'p:111:327.1'}
        wt = [e for e in self.edges if e['kind'] == 'walk' and e.get('text')
              and {e['a'], e['b']} <= tambur]
        self.assertEqual(wt, [], 'внутри тамбура text/back (ступеней) нет')
        block341 = {'p:111:341', 'p:111:341.3', 'j:111:pal-341', 'j:111:hal-1431'}
        wt341 = [e for e in self.edges if e['kind'] == 'walk' and e.get('text')
                 and {e['a'], e['b']} <= block341]
        self.assertEqual(wt341, [], '341↔341.3 без ступеней')
        self.assertEqual(self.path('p:111:341.3', 'p:111:341.1')[0:2], ['p:111:341.3', 'j:111:pal-877'])
        self.assertEqual(self.path('p:111:341.1', 'p:111:341.2'),
                         ['p:111:341.1', 'j:111:pal-815', 'j:111:pal-834', 'p:111:341.2'])
        self.assertEqual(self.path('p:111:327.1', 'p:111:341.1'),
                         ['p:111:327.1', 'j:111:pal-834', 'j:111:pal-815', 'p:111:341.1'])

        # 340: прямой 340а↔LW-end, 340↔pal-340a; внутри 340 развилки [194,1528] и [147,1528], без узлов pal-340-2
        self.assertEqual(sorted(self.adj['p:111:340а']), ['j:111:pal-340a', 'j:111:pal-LW-end'])
        self.assertEqual(sorted(self.adj['p:111:340']), ['j:111:pal-340-in', 'j:111:pal-340a'])
        self.assertEqual(self.nodes['j:111:pal-340-in']['point'], [194, 1528])
        self.assertEqual(self.nodes['j:111:pal-340-1']['point'], [147, 1528])
        self.assertNotIn('j:111:pal-340-2', self.nodes)
        self.assertEqual(self.path('j:111:pal-LW-end', 'p:111:340а'), ['j:111:pal-LW-end', 'p:111:340а'])
        self.assertEqual(self.path('j:111:pal-LW-end', 'p:111:340.2'),
                         ['j:111:pal-LW-end', 'j:111:pal-340a', 'j:111:pal-340-in', 'p:111:340.2'])
        self.assertEqual(self.path('p:111:340.1', 'p:111:340.2'),
                         ['p:111:340.1', 'j:111:pal-340-1', 'j:111:pal-340-in', 'p:111:340.2'])
        self.assertEqual(self._edge('j:111:pal-340-in', 'p:111:340.2')['kind'], 'walk')
        self.assertEqual(self.kind_between('p:111:340', 'j:111:pal-340a'), 'walk')
        self.assertEqual(self.kind_between('p:111:340а', 'j:111:pal-LW-end'), 'walk')

        # 115: 312.а — прямой ход от s:115:312a [3154,841] к 312.а1, без разворота на 180°
        self.assertEqual(self.nodes['s:115:312a']['point'], [3154, 841])
        self.assertEqual(self.nodes['j:115:pal-312a-in']['point'], [3162, 840])
        p = self.path('s:115:312a', 'p:115:312.а1')
        self.assertEqual(p, ['s:115:312a', 'j:115:pal-312a-in', 'p:115:312.а1'])
        pa = self.path('p:115:312.а1', 'p:115:312.а2')
        self.assertEqual(self._edge('j:115:pal-312a-in', 'p:115:312.а2')['via'], [[3162, 810]])
        self.assertEqual(self.kinds(pa), ['walk', 'walk'])
        self.assertNotIn('p:115:312.а', pa)
        self.assertEqual(self._edge('j:115:pal-312a-in', 'p:115:312.а1')['kind'], 'walk')

        # 113: прямой подход s:113:219a → 219.а4 [1523,592]; развилка [1523,588]; 219.а1 [1489,581]
        self.assertEqual(self.nodes['j:113:pal-219a']['point'], [1523, 588])
        self.assertEqual(self.path('s:113:219a', 'p:113:219.а4'), ['s:113:219a', 'p:113:219.а4'])
        self.assertEqual(self.merged['p:113:219.а1']['point'], [1489, 581])
        e1 = self._edge('j:113:pal-219a', 'p:113:219.а1')
        self.assertEqual(e1['via'], [[1509, 581]])
        e2 = self._edge('j:113:pal-219a', 'p:113:219.а2')
        self.assertNotIn('via', e2)
        eg = self._edge('j:113:pal-219a-g2', 'j:113:pal-219a-g3')
        self.assertEqual(eg['via'], [[1566, 518]])
        ew = self._edge('j:113:pal-219a', 'j:113:pal-219a-w')
        self.assertEqual(ew['kind'], 'walk')
        ew2 = self._edge('j:113:pal-219a-w', 'j:113:pal-219a-g2')
        self.assertEqual(ew2['via'], [[1502, 573]])
        self.assertEqual(self.path('p:113:219.а4', 'p:113:219.а5')[:4],
                         ['p:113:219.а4', 'j:113:pal-219a', 'j:113:pal-219a-w', 'j:113:pal-219a-g2'])

        # 312: guide от И к p:111:312 сохранён; параллельный guide к j:111:pal-312-in; 212→312.а1 без комнат-посредников
        g = self._edge('j:111:pal-I', 'j:111:pal-312-in')
        self.assertEqual(g['kind'], 'guide')
        self.assertEqual(g['text'], GUIDE_312_IN_TEXT)
        self.assertEqual(g['back'], GUIDE_312_IN_BACK)
        self.assertNotIn('via', g)
        p = self.path('p:64:212', 'p:115:312.а1', blocked_transit=True)
        self.assertIsNotNone(p, '212 → 312.а1 должен находиться по параллельному guide')
        for nid in p[1:-1]:
            self.assertNotEqual(self.merged[nid].get('kind'), 'room', nid)
        self.assertIn('j:111:pal-312-in', p)
        self.assertIn('s:111:312a', p)
        self.assertEqual(self.kinds(self.path('j:111:pal-I', 'p:115:312.а1', blocked_transit=True)).count('guide'), 1)

        # local_stairs: 178 подключён (p:66:178 ↔ s:66:178 через [2628,223])
        e178 = self._edge('p:66:178', 's:66:178')
        self.assertEqual(e178['kind'], 'walk')
        self.assertEqual(e178['via'], [[2628, 223]])
        # 7 хабов local допускают 2 отвода
        for hub in ('p:64:215', 'p:111:313.6', 'p:111:313.3', 'p:68:349', 'p:68:349.2', 'p:68:349.5', 'p:66:178'):
            self.assertIn(hub, self.merged, hub)
            self.assertIn(len(self.adj.get(hub, [])), (1, 2), hub)

    def test_19_p12_control_routes(self):
        # Короткие контрольные пары palace.md: только допустимые рёбра, комнаты не транзитны.
        for a, b in (
            ('p:111:341.3', 'p:111:341.1'), ('p:111:341.1', 'p:111:341.2'),
            ('p:111:327.1', 'p:111:341.1'), ('p:111:341.1', 'p:62:101'),
            ('p:64:273', 'p:111:340'), ('p:64:201', 'p:111:300'),
            ('p:62:101', 'p:111:301'), ('p:64:219', 'p:113:219.а5'),
            ('p:111:312', 'p:115:312.а1'), ('p:64:212', 'p:115:312.а1'),
            ('p:111:312', 'p:115:450.7'), ('p:64:225', 'p:64:219'),
            ('p:62:101', 'p:62:102'), ('p:64:261', 'p:111:326'),
        ):
            p = self.path(a, b, blocked_transit=True)
            self.assertIsNotNone(p, f'нет пути {a} → {b}')
            for nid in p[1:-1]:
                self.assertNotEqual(self.merged.get(nid, {}).get('kind'), 'room', (a, b, nid))
            kinds = set(self.kinds(p))
            self.assertTrue(kinds <= {'walk', 'stairs', 'guide'}, (a, b, kinds))
        # 341.1 с 62 через В (3 этаж) и без ложного 4 этажа
        p = self.path('e:62:left', 'p:111:341.1', blocked_transit=True)
        self.assertIsNotNone(p)
        self.assertIn('s:62:V', p); self.assertIn('s:64:V', p); self.assertIn('s:111:V', p)
        self.assertNotIn('s:115:I', p)
        # 273↔340: лестница А 2↔3
        p = self.path('p:64:273', 'p:111:340', blocked_transit=True)
        self.assertIn('s:64:A', p); self.assertIn('s:111:A', p)
        # 312.а1 с другого этажа идёт через guide к узлу внутри 312, а не через комнату 312
        p = self.path('e:62:left', 'p:115:312.а1', blocked_transit=True)
        self.assertIsNotNone(p, 'путь с другого этажа к 312.а1')
        self.assertNotIn('p:111:312', p)
        self.assertIn('j:111:pal-312-in', p)
        self.assertEqual(self.kinds(p).count('guide'), 1)
        # 219 с другого этажа (64) через 219а на антресоль 2 этажа, без 219.2/219.3
        p = self.path('p:113:219.а5', 'p:62:101', blocked_transit=True)
        self.assertIsNotNone(p)
        self.assertNotIn('p:64:219.2', p); self.assertNotIn('p:64:219.3', p)
        self.assertIn('s:64:219a', p); self.assertIn('s:113:219a', p)
        # 450: с 111 по И на антресоль 115, к порогам 450.x, не 4 этаж
        p = self.path('p:111:319', 'p:115:450.7', blocked_transit=True)
        self.assertIsNotNone(p)
        self.assertIn('s:111:I', p); self.assertIn('s:115:I', p); self.assertIn('j:115:pal-450-in', p)


if __name__ == '__main__':
    unittest.main(verbosity=2)
