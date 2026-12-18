#!/usr/bin/env python3
"""Тесты слоя halls (navigator/public/network/halls.json) поверх ulk.json.

Запуск: python3 -m unittest discover -s navigator/tests/network/halls -p 'test_*.py'
Проверяет контракт .studio/nav-ref/p2/contract.md для слоя halls:
  * формат {nodes, edges, patches, removeEdges}, id j:98:* / j:100:*, без дублей комнат;
  * patches: пороги комнат 98/100 (access:"door", point:[x,y]) по разметке Astra, центр/id/подпись
    сохраняются; 101 — notation:"sheet"; l:98:left в холле 51;
  * Т-подходы: via=(x, y оси) для горизонтальной стены и (x оси, y) для вертикальной, ближайший
    узел ТОЙ ЖЕ оси, перпендикуляр к стенке, без пересечения стен/шахт/запретной зоны;
  * каждое значение x/y из разметки совпадает со штрихом-полотном на скане в пределах ±2 px;
  * закрытые/неподтверждённые пороги (1129, 1147а, 917, 919, 921, 1119, 1122.1, 910, 910а) — plan;
  * 1136 — две двери (вторая через doorPoint); 1147 и 1147а без перегородки — дверь только у 1147;
  * маршруты по коридорам/ядрам, вертикальная цепочка, 101 не путает техметку со вторым светом;
  * низкие листы 89–91, 93 не затронуты.
"""
import importlib.util
import json
import os
import re
import sys
import unittest
from collections import defaultdict, deque

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
NET = os.path.join(ROOT, 'navigator', 'public', 'network')
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas')
TOOLS = os.path.join(ROOT, 'navigator', 'tools', 'network', 'halls')
sys.path.insert(0, TOOLS)
import build_halls as BH  # noqa: E402
import verify_doors as VD  # noqa: E402
import podium as PZ  # noqa: E402


def load(name):
    with open(os.path.join(NET, name), encoding='utf-8') as f:
        return json.load(f)


def BH_podium_axis_x():
    return PZ.AXIS_X


def seg_hits_box(pts, box, samples=60):
    x0, y0, x1, y1 = box
    for (ax, ay), (bx, by) in zip(pts, pts[1:]):
        for i in range(samples + 1):
            t = i / samples
            x = ax + (bx - ax) * t
            y = ay + (by - ay) * t
            if x0 < x < x1 and y0 < y < y1:
                return True
    return False


SHAFTS = {
    98: [(310, 357, 392, 409), (3718, 374, 3800, 411)],
    100: [(305, 370, 400, 418), (3718, 374, 3800, 411)],
}
BLOCKED = (3280, 390, 3630, 630)
SHEET_SIZE = {98: (4096, 795), 100: (4096, 804), 101: (4096, 803), 90: (4096, 1546)}


class HallsLayerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ulk = load('ulk.json')
        cls.halls = load('halls.json')
        cls.base_by_id = {n['id']: n for n in cls.ulk['nodes']}
        cls.base_pairs = {tuple(sorted((e['a'], e['b']))) for e in cls.ulk['edges']}
        # --- стык слоёв по контракту: patches -> removeEdges -> рёбра halls
        cls.nodes = [dict(n) for n in cls.ulk['nodes']]
        cls.by_id = {n['id']: n for n in cls.nodes}
        for p in cls.halls.get('patches', []):
            n = cls.by_id.get(p['id'])
            if n is None:
                continue
            for k, v in p.items():
                if k in ('id', 'sheet', 'kind'):
                    continue
                if k == 'aliases':
                    al = list(n.get('aliases', []))
                    for a in v:
                        if a not in al:
                            al.append(a)
                    n['aliases'] = al
                else:
                    n[k] = v
        removed = {tuple(sorted(pair)) for pair in cls.halls.get('removeEdges', [])}
        cls.edges = [dict(e) for e in cls.ulk['edges'] if tuple(sorted((e['a'], e['b']))) not in removed]
        for n in cls.halls.get('nodes', []):
            if n['id'] not in cls.by_id:
                cls.nodes.append(dict(n))
                cls.by_id[n['id']] = cls.nodes[-1]
        for e in cls.halls.get('edges', []):
            cls.edges.append(dict(e))
        cls.adj = defaultdict(list)
        for e in cls.edges:
            cls.adj[e['a']].append((e['b'], e))
            cls.adj[e['b']].append((e['a'], e))
        cls.halls_pairs = {tuple(sorted((e['a'], e['b']))) for e in cls.halls['edges']}
        cls.patch_by_id = {p['id']: p for p in cls.halls['patches']}
        cls.pod = PZ.build_podium()
        cls.podium_node_ids = {n['id'] for n in cls.pod['nodes']}
        cls.podium_patch_ids = {p['id'] for p in cls.pod['patches']}
        cls.doors = BH.DOORS
        cls.verify_rows, cls.closed_rows, cls.groups, cls.problems = VD.verify_all()
        cls.row_by_key = {(r['id'], tuple(r['given'])): r for r in cls.verify_rows}

    # ------------------------------------------------------------ helpers
    def path(self, a, b, kinds=None, forbid_rooms=True):
        q = deque([a])
        prev = {a: None}
        out_kinds = set(kinds) if kinds else None
        while q:
            u = q.popleft()
            if u == b:
                break
            for v, e in self.adj[u]:
                if v in prev:
                    continue
                if out_kinds and e['kind'] not in out_kinds:
                    continue
                if forbid_rooms and v in self.by_id and v != b:
                    if self.by_id[v]['kind'] == 'room' and v != a:
                        continue
                    if self.by_id[v].get('access') == 'plan':
                        continue
                prev[v] = (u, e)
                q.append(v)
        if b not in prev:
            return None
        res = []
        cur = b
        while prev[cur] is not None:
            u, e = prev[cur]
            res.append((u, cur, e))
            cur = u
        return res[::-1]

    def nodes_of(self, path):
        return [path[0][0]] + [v for _, v, _ in path]

    def path_points(self, path, sheet=None):
        """Точки walk-шагов пути в порядке движения (с учётом doorPoint у комнаты)."""
        pts = []
        for u, v, e in path:
            if e['kind'] != 'walk':
                continue
            nu, nv = self.by_id[u], self.by_id[v]
            if sheet is not None and (nu['sheet'] != sheet or nv['sheet'] != sheet):
                continue
            # pa/pb — точки ИМЕННО концов ребра e['a']/e['b'] (ребро может быть ориентировано
            # противоположно движению u→v); doorPoint подменяет точку комнаты на её конце.
            pa, pb = self.by_id[e['a']]['point'], self.by_id[e['b']]['point']
            if e.get('doorPoint') and e.get('doorPoint') is not None:
                if self.by_id[e['a']]['kind'] == 'room':
                    pa = e['doorPoint']
                else:
                    pb = e['doorPoint']
            via = [list(p) for p in e.get('via', [])]
            seq = [pa] + via + [pb] if e['a'] == u else [pb] + via[::-1] + [pa]
            if pts and seq and (abs(pts[-1][0] - seq[0][0]) > 0.01 or abs(pts[-1][1] - seq[0][1]) > 0.01):
                self.fail(f'разрыв пути между {pts[-1]} и {seq[0]}')
            pts.extend((float(p[0]), float(p[1])) for p in seq)
        return pts

    def door_edge(self, d):
        """Ребро Т-подхода halls для записи DOOR."""
        res = []
        for e in self.halls['edges']:
            if {e['a'], e['b']} != {d['id'], d['to']}:
                continue
            if d.get('doorPoint') and e.get('doorPoint') != d['doorPoint']:
                continue
            if not d.get('doorPoint') and e.get('doorPoint'):
                continue
            res.append(e)
        return res

    # ------------------------------------------------------------ schema
    def test_doc_shape_and_ids(self):
        d = self.halls
        for k in ('nodes', 'edges', 'patches', 'removeEdges'):
            self.assertIn(k, d)
            self.assertIsInstance(d[k], list)
        # итог объединения: halls 98/100 (87/157/64) + podium лист 90 (28/32/51), removeEdges 2+0
        self.assertEqual(len(d['nodes']), 87 + 28)
        self.assertEqual(len(d['edges']), 157 + 32)
        self.assertEqual(len(d['patches']), 64 + 51)
        self.assertEqual(len(d['removeEdges']), 2)
        ids = [n['id'] for n in d['nodes']]
        self.assertEqual(len(ids), len(set(ids)))
        base_ids = set(self.base_by_id)
        for n in d['nodes']:
            self.assertNotIn(n['id'], base_ids)
            self.assertTrue(n['id'].startswith(('j:98:', 'j:100:', 'j:90:')), n['id'])
            self.assertEqual(n['kind'], 'junction')
            self.assertIn(n['sheet'], (98, 100, 90))
            x, y = n['point']
            self.assertTrue(0 <= x <= 4096 and 0 <= y <= SHEET_SIZE[n['sheet']][1], n)
            if n['sheet'] == 90:
                self.assertIn(n['id'], self.podium_node_ids)
        for e in d['edges']:
            self.assertIn(e['kind'], ('walk', 'gap'))
            self.assertIn(e['a'], self.by_id)
            self.assertIn(e['b'], self.by_id)
            self.assertNotEqual(e['a'], e['b'])
            na, nb = self.by_id[e['a']], self.by_id[e['b']]
            self.assertEqual(na['sheet'], nb['sheet'], e)
            if e['kind'] == 'gap':
                # gap только у podium (лист 90): словесный, без фиктивной линии
                self.assertEqual(na['sheet'], 90, e)
                self.assertTrue(e.get('text') and e.get('back'), e)
                self.assertEqual(e.get('via'), None, e)
            else:
                for p in e.get('via', []):
                    self.assertEqual(len(p), 2, e)
            if 'doorPoint' in e:
                self.assertEqual(len(e['doorPoint']), 2)
        # новых комнат слой не создаёт
        for n in d['nodes']:
            self.assertNotIn('свет', json.dumps(n, ensure_ascii=False).lower())

    def test_patches_contract(self):
        base_ids = set(self.base_by_id)
        for p in self.halls['patches']:
            self.assertIn(p['id'], base_ids, p)
        # набор патчей: 61 порог комнат 98/100 + l:98:left + 2 техметки 101 + 51 патч podium (90)
        door_ids = {d['id'] for d in self.doors}
        self.assertEqual(len(door_ids), 61)
        self.assertEqual(len(self.podium_patch_ids), 51)
        self.assertFalse(self.podium_patch_ids & door_ids)
        self.assertEqual(set(self.patch_by_id),
                         door_ids | {'l:98:left', 'p:101:1206л', 'p:101:1242л'} | self.podium_patch_ids)
        # комнаты-пороги: access door, point = (x,y) разметки, id/sheet/kind/center/label целы
        primary = {}
        for d in self.doors:
            if not d.get('doorPoint'):
                self.assertNotIn(d['id'], primary, 'основной порог комнаты должен быть один')
                primary[d['id']] = [float(d['point'][0]), float(d['point'][1])]
        self.assertEqual(set(primary), door_ids)
        for d in self.doors:
            self.assertIn(d['id'], self.patch_by_id)
            p = self.patch_by_id[d['id']]
            self.assertEqual(p['access'], 'door')
            # патч хранит основной порог; вторая дверь (doorPoint) задаётся ребром
            self.assertEqual(p['point'], primary[d['id']])
            base, cur = self.base_by_id[d['id']], self.by_id[d['id']]
            self.assertEqual(base['access'], 'plan')
            self.assertEqual(cur['access'], 'door')
            self.assertEqual(cur['point'], primary[d['id']])
            for k in ('id', 'sheet', 'kind', 'center', 'label', 'building'):
                self.assertEqual(cur[k], base[k], (d['id'], k))
            self.assertTrue(cur['label'].endswith('л'), d['id'])
        # id комнат не продублированы в nodes halls
        self.assertFalse({n['id'] for n in self.halls['nodes']} & door_ids)
        # 101: технические метки notation:sheet, точка/центр не тронуты
        for nid in ('p:101:1206л', 'p:101:1242л'):
            base, cur = self.base_by_id[nid], self.by_id[nid]
            self.assertEqual(self.patch_by_id[nid], {'id': nid, 'notation': 'sheet'})
            self.assertEqual(cur.get('notation'), 'sheet')
            self.assertEqual(cur['point'], base['point'])
            self.assertEqual(cur['center'], base['center'])
            self.assertEqual(cur['access'], 'plan')
            self.assertEqual(self.adj[nid], [])
        # l:98:left — точка в холле 51 под шахтами
        self.assertEqual(self.patch_by_id['l:98:left'], {'id': 'l:98:left', 'point': [352.0, 432.0]})
        self.assertEqual(self.by_id['l:98:left']['point'], [352.0, 432.0])
        # листы: 98/100/101 — halls, 90 — только id из podium; 89, 91, 93, 97, 99 не трогаем
        for p in self.halls['patches']:
            sh = self.base_by_id[p['id']]['sheet']
            self.assertIn(sh, (98, 100, 101, 90), p)
            if sh == 90:
                self.assertIn(p['id'], self.podium_patch_ids)
            else:
                self.assertNotIn(p['id'], self.podium_patch_ids)
            self.assertNotIn(sh, (89, 91, 93, 97, 99))
        self.assertNotIn('l:100:left', self.patch_by_id)

    def test_remove_edges(self):
        self.assertEqual([sorted(p) for p in self.halls['removeEdges']],
                         [['l:98:left', 's:98:left'], ['l:100:left', 's:100:left']])
        for pair in self.halls['removeEdges']:
            self.assertIn(tuple(sorted(pair)), self.base_pairs)
        for sheet in (98, 100):
            direct = [e for e in self.edges if e['kind'] == 'walk'
                      and {e['a'], e['b']} == {f's:{sheet}:left', f'l:{sheet}:left'}]
            self.assertEqual(direct, [], sheet)
            self.assertNotIn(tuple(sorted((f's:{sheet}:left', f'l:{sheet}:left'))), self.halls_pairs)

    # ------------------------------------------------------------ разметка Astra: пороги и Т-подходы
    def test_every_threshold_matches_scan_within_2px(self):
        # verify_doors: штрих-полотно пересекает стену, центр ±2 px; Т-подход без стен
        self.assertEqual(self.problems, [])
        self.assertEqual(len(self.verify_rows), 62)
        for r in self.verify_rows:
            self.assertTrue(r['matched'], r)
            self.assertLessEqual(abs(r['delta']), 2.0, r)
            self.assertGreaterEqual(r['stroke_len'], 20, r)
            if r['clearance'] is not None:
                self.assertLessEqual(r['clearance']['max_run'], VD.MAX_CLEAR_RUN, r)

    def test_exact_lists_from_astra(self):
        # 98 · y499 (10 дверей) и y563 (13 дверей) — точные x из разметки
        exp98_499 = {'902л': 150, '904л': 282, '918л': 1492, '922л': 1762, '924л': 1898,
                     '930л': 2238, '930ал': 2296, '932л': 2434, '934л': 2568, '936л': 2702}
        exp98_563 = {'901л': 150, '903л': 286, '911л': 1093, '913л': 1226, '915л': 1362,
                     '923л': 1812, '925л': 1945, '927л': 2162, '929л': 2211, '931л': 2344,
                     '935л': 2610, '937л': 2740, '939л': 2965}
        exp98_low = {'908л': (732, 631), '907л': (370, 667), '942л': (3259, 489),
                     '942ал': (3259, 591), '944л': (3567, 631), '948л': (3834, 509),
                     '950л': (3956, 509), '947л': (3823, 569), '949л': (3955, 569)}
        exp100_510 = {'1120л': 1623, '1122л': 1760, '1124л': 1810, '1130л': 2295,
                      '1134л': 2482, '1136л@1': 2568, '1136л@2': 2702}
        exp100_572 = {'1101л': 148, '1103л': 286, '1111л': 1092, '1113л': 1222, '1115л': 1360,
                      '1117л': 1404, '1121л': 1764, '1123л': 1811, '1125л': 1943, '1127л': 2074,
                      '1131л': 2344, '1133л': 2484, '1135л': 2610, '1137л': 2740, '1139л': 2962,
                      '1141л': 3020}
        exp100_low = {'1107л': (370, 681), '1108л': (741, 642), '1142л': (3259, 490),
                      '1142ал': (3259, 593), '1144л': (3552, 630), '1147л': (3824, 568),
                      '1149л': (3955, 568)}
        got = {}
        for d in self.doors:
            key = d['id']
            if d.get('doorPoint'):
                key += '@2'
            got[key] = d['point']
        for name, x, y in [(k, v, 499) for k, v in exp98_499.items()] + \
                         [(k, v, 563) for k, v in exp98_563.items()]:
            self.assertEqual(got[f'p:98:{name}'], [x, y], name)
        for name, pt in exp98_low.items():
            self.assertEqual(got[f'p:98:{name}'], list(pt), name)
        for name, x in exp100_510.items():
            if name.endswith('@1'):
                self.assertEqual(got[f'p:100:{name[:-2]}'], [x, 510], name)
            elif name.endswith('@2'):
                self.assertEqual(got[f'p:100:{name[:-2]}@2'], [x, 510], name)
            else:
                self.assertEqual(got[f'p:100:{name}'], [x, 510], name)
        for name, x in exp100_572.items():
            self.assertEqual(got[f'p:100:{name}'], [x, 572], name)
        for name, pt in exp100_low.items():
            self.assertEqual(got[f'p:100:{name}'], list(pt), name)
        self.assertEqual(len(self.doors), 32 + 30)

    def test_t_approaches(self):
        # для каждой записи DOORS: ровно одно ребро к ближайшему узлу своей оси через (x, y оси)
        axis_y = {'main98': 532.0, 'main100': 538.0, 'c12': 534.0, 'bypass98': 674.0,
                  'bypass100': 676.0}
        for d in self.doors:
            es = self.door_edge(d)
            self.assertEqual(len(es), 1, d)
            e = es[0]
            self.assertEqual(e['kind'], 'walk')
            self.assertEqual(e['via'], [[float(d['via'][0]), float(d['via'][1])]])
            if d.get('doorPoint'):
                # вторая дверь: точка ребра — doorPoint, а не основной point комнаты
                self.assertEqual(e['doorPoint'], [float(d['point'][0]), float(d['point'][1])])
                self.assertEqual(self.by_id[d['id']]['point'], [2568.0, 510.0])
            else:
                self.assertEqual(self.by_id[d['id']]['point'], [float(d['point'][0]), float(d['point'][1])])
            room_pt = d['point']
            via = d['via']
            to_pt = self.by_id[d['to']]['point']
            if d['wall'] == 'h':
                # перпендикуляр к горизонтальной стене: x постоянный
                self.assertEqual(room_pt[0], via[0], d)
                self.assertEqual(via[0] - room_pt[0], 0)
                if d['group'] in ('main98', 'main100', 'c12'):
                    # ось горизонтальна: via и узел лежат на одной линии оси
                    self.assertEqual(via[1], axis_y[d['group']], d)
                    self.assertEqual(to_pt[1], axis_y[d['group']], d)
                elif d['group'] == 'gal98':
                    self.assertEqual(via, [732.0, 663.0]); self.assertEqual(to_pt, [732.0, 663.0])
                elif d['group'] == 'gal100':
                    self.assertEqual(via, [741.0, 673.6]); self.assertEqual(to_pt, [741.0, 673.6])
                elif d['group'] == 'bypass98':
                    self.assertEqual(via, [3567.0, 674.0]); self.assertEqual(to_pt, [3705.0, 674.0])
                elif d['group'] == 'bypass100':
                    # обход 100 слегка наклонён: via (3552,676) → r_g (3704,675)
                    self.assertEqual(via, [3552.0, 676.0]); self.assertEqual(to_pt, [3704.0, 675.0])
                    self.assertLessEqual(abs(via[1] - to_pt[1]), 1.7, d)
                else:
                    self.fail(d)
                # ближайший узел своей оси
                if d['group'] == 'main98':
                    grp = [f'j:98:{x}' for x in BH.GROUPS['main98']]
                elif d['group'] == 'main100':
                    grp = [f'j:100:{x}' for x in BH.GROUPS['main100']]
                elif d['group'] == 'c12':
                    grp = [f'j:{d["sheet"]}:{x}' for x in BH.GROUPS[f'c12_{d["sheet"]}']]
                else:
                    grp = [d['to']]
                dist = lambda g: ((self.by_id[g]['point'][0] - via[0]) ** 2 + (self.by_id[g]['point'][1] - via[1]) ** 2) ** 0.5
                self.assertEqual(min(grp, key=dist), d['to'], d)
            else:
                # перпендикуляр к вертикальной стене: y постоянный, x оси постоянный
                self.assertEqual(room_pt[1], via[1], d)
                self.assertEqual(via[0], to_pt[0], d)
                # перпендикуляр к вертикальной стене: точка комнаты западнее/восточнее оси на
                # точную величину (ветка 98: 405-370=35; ветка 100: 411-370=41; поворот 98: 3259-3250=9;
                # поворот 100: 3259-3246=13)
                shift = {'branch98': -35.0, 'branch100': -41.0, 'turn98': 9.0, 'turn100': 13.0}[d['group']]
                self.assertEqual(round(room_pt[0] - via[0], 1), shift, d)
                exp_to_y = {'p:98:907л': 663.0, 'p:100:1107л': 646.0, 'p:98:942л': 532.0,
                            'p:98:942ал': 532.0, 'p:100:1142л': 538.0, 'p:100:1142ал': 538.0}
                self.assertEqual(to_pt[1], exp_to_y[d['id']], d)
                grp = [f'j:{d["sheet"]}:{x}' for x in BH.GROUPS[d['group']]]
                dist = lambda g: ((self.by_id[g]['point'][0] - via[0]) ** 2 + (self.by_id[g]['point'][1] - via[1]) ** 2) ** 0.5
                self.assertEqual(min(grp, key=dist), d['to'], d)

    def test_door_approaches_clear_of_shafts_and_blocked(self):
        for d in self.doors:
            sheet = d['sheet']
            e = self.door_edge(d)[0]
            pts = [tuple(self.by_id[d['id']]['point'])] + [tuple(v) for v in e['via']] + \
                  [tuple(self.by_id[d['to']]['point'])]
            w, h = SHEET_SIZE[sheet]
            for p in pts:
                self.assertTrue(0 <= p[0] <= w and 0 <= p[1] <= h, (d, p))
                self.assertTrue(45 <= p[0] <= 4040 and 240 <= p[1] <= 715, (d, p))
            for box in SHAFTS[sheet]:
                self.assertFalse(seg_hits_box(pts, box), (d, box))
            self.assertFalse(seg_hits_box(pts, BLOCKED), d)

    # ------------------------------------------------------------ закрытые и неподтверждённые
    def test_closed_1129_and_unconfirmed_stay_plan(self):
        # 1129: штриха-полотна нет (осевая штрихпунктирная линия + пилон) — plan, не соединён
        closed = {c['id']: c for c in self.closed_rows}
        self.assertIn('p:100:1129л', closed)
        self.assertEqual(closed['p:100:1129л']['status'], 'closed')
        self.assertIsNone(closed['p:100:1129л']['measured'])
        # все неподтверждённые/закрытые — plan, point == center, без рёбер в слиянии
        not_connected = {'p:100:1129л', 'p:98:917л', 'p:98:919л', 'p:98:921л', 'p:100:1119л',
                         'p:100:1122.1л', 'p:100:1147ал', 'p:98:910л', 'p:98:910ал'}
        self.assertEqual(set(BH.NOT_CONNECTED) | {'p:100:1129л'}, not_connected)
        for nid in not_connected:
            self.assertNotIn(nid, self.patch_by_id, nid)
            n = self.by_id[nid]
            self.assertEqual(n['access'], 'plan', nid)
            self.assertEqual(n['point'], n['center'], nid)
            self.assertEqual(self.adj[nid], [], nid)
        # 910/910а: прежние догадки сняты (910 не совпал со штрихом)
        self.assertEqual(self.patch_by_id.get('p:98:910л'), None)
        self.assertEqual(self.patch_by_id.get('p:98:910ал'), None)
        # прочие неподключённые комнаты 98/100 остаются plan (выборочно)
        for nid in ('p:98:906л', 'p:98:906ал', 'p:98:946л', 'p:98:946ал', 'p:98:927.1л',
                    'p:100:1104л', 'p:100:1105л', 'p:100:1106дл', 'p:100:1110л', 'p:100:1110ал',
                    'p:100:1112ил', 'p:100:1114ил', 'p:100:1148л', 'p:100:1142бл'):
            self.assertEqual(self.by_id[nid]['access'], 'plan', nid)
            self.assertEqual(self.adj[nid], [], nid)

    def test_1136_two_doors_and_1147_without_partition(self):
        # 1136: один патч (первый порог 2568), два ребра: 2568→m2550 и 2702→m2800 с doorPoint
        p = self.patch_by_id['p:100:1136л']
        self.assertEqual(p, {'id': 'p:100:1136л', 'access': 'door', 'point': [2568.0, 510.0]})
        es = [e for e in self.halls['edges'] if 'p:100:1136л' in (e['a'], e['b'])]
        self.assertEqual(len(es), 2)
        e1 = [e for e in es if not e.get('doorPoint')][0]
        e2 = [e for e in es if e.get('doorPoint')][0]
        self.assertEqual({e1['a'], e1['b']}, {'p:100:1136л', 'j:100:m2550'})
        self.assertEqual(e1['via'], [[2568.0, 538.0]])
        self.assertEqual({e2['a'], e2['b']}, {'p:100:1136л', 'j:100:m2800'})
        self.assertEqual(e2['via'], [[2702.0, 538.0]])
        self.assertEqual(e2['doorPoint'], [2702.0, 510.0])
        # у второго ребра ровно одна комната на конце (требование journey.js для doorPoint)
        ends = [x for x in (e2['a'], e2['b']) if self.by_id[x]['kind'] == 'room']
        self.assertEqual(ends, ['p:100:1136л'])
        # маршрут от 1136л до ядра строится; шаг начинается от одного из порогов
        path = self.path('p:100:1136л', 'j:100:core', kinds={'walk'})
        self.assertIsNotNone(path)
        pts = self.path_points(path, 100)
        first_seg_door = pts[0] if abs(pts[0][1] - 510.0) < 0.01 else None
        self.assertIn(tuple(first_seg_door), ((2568.0, 510.0), (2702.0, 510.0)))
        # 1147 и 1147а: перегородки нет; дверь только у 1147 (3824,568), 1147а — plan
        self.assertEqual(self.by_id['p:100:1147л']['access'], 'door')
        self.assertEqual(self.by_id['p:100:1147л']['point'], [3824.0, 568.0])
        self.assertEqual(self.by_id['p:100:1147ал']['access'], 'plan')
        self.assertEqual(self.adj['p:100:1147ал'], [])

    # ------------------------------------------------------------ 98
    def test_98_gallery_and_doors(self):
        b = self.by_id
        self.assertEqual(b['j:98:g908']['point'], [732.0, 663.0])
        # галерея разбита Т-точкой 908: gal1 -> g908 -> gal2
        for a, bb, via in (('j:98:gal1', 'j:98:g908', [[500.0, 664.0], [650.0, 663.0]]),
                           ('j:98:g908', 'j:98:gal2', [[780.0, 662.0]])):
            es = [e for e in self.halls['edges'] if {e['a'], e['b']} == {a, bb}]
            self.assertEqual(len(es), 1, (a, bb))
            self.assertEqual(es[0]['via'], via)
        # 908 -> s:98:left: g908 -> gal1 (на запад) -> ветка -> лобби 52 -> лестница P
        p = self.path('p:98:908л', 's:98:left', kinds={'walk'})
        self.assertIsNotNone(p)
        ids = self.nodes_of(p)
        self.assertEqual(ids, ['p:98:908л', 'j:98:g908', 'j:98:gal1', 'j:98:br', 'j:98:br3',
                               'j:98:lob52', 's:98:left'])
        self.assertNotIn('l:98:left', ids)
        # 908 -> ядро O–P: g908 -> gal2 -> core (диагональ зала 60, без запретной зоны и шахт)
        pc = self.path('p:98:908л', 'j:98:core', kinds={'walk'})
        self.assertIsNotNone(pc)
        self.assertEqual(self.nodes_of(pc), ['p:98:908л', 'j:98:g908', 'j:98:gal2', 'j:98:core'])
        pts = self.path_points(pc, 98)
        self.assertFalse(seg_hits_box(pts, BLOCKED))
        for box in SHAFTS[98]:
            self.assertFalse(seg_hits_box(pts, box))
        # непрерывность полилинии через лобби 52 -> 53 -> ветка (проверка «разрыва» lob52->br3):
        # путь от s:98:left до br идёт через lob52 и br3 без разрывов, via заканчиваются в узлах
        p2 = self.path('s:98:left', 'j:98:br', kinds={'walk'})
        self.assertEqual(self.nodes_of(p2), ['s:98:left', 'j:98:lob52', 'j:98:br3', 'j:98:br'])
        pts2 = self.path_points(p2, 98)
        self.assertEqual(pts2[0], (323.0, 326.0))
        self.assertEqual(pts2[-1], (405.0, 532.0))
        # точки стыков совпадают с координатами узлов lob52/br3
        self.assertIn((365.0, 337.0), pts2)
        self.assertIn((406.0, 430.0), pts2)
        for box in SHAFTS[98]:
            self.assertFalse(seg_hits_box(pts2, box), box)
        # 907: дверь в восточную стену (370,667) -> ветка x=405 -> gal1
        e907 = self.door_edge([d for d in self.doors if d['id'] == 'p:98:907л'][0])[0]
        self.assertEqual({e907['a'], e907['b']}, {'p:98:907л', 'j:98:gal1'})
        self.assertEqual(e907['via'], [[405.0, 667.0]])
        p = self.path('p:98:907л', 's:98:left', kinds={'walk'})
        self.assertIsNotNone(p)
        self.assertIn('j:98:gal1', self.nodes_of(p))
        # 942/942а: западная стена x=3259, вертикальная ось поворота x=3250 -> m3250
        for nid, pt, via in (('p:98:942л', [3259.0, 489.0], [[3250.0, 489.0]]),
                             ('p:98:942ал', [3259.0, 591.0], [[3250.0, 591.0]])):
            self.assertEqual(b[nid]['point'], pt)
            e = [x for x in self.halls['edges'] if {x['a'], x['b']} == {nid, 'j:98:m3250'}]
            self.assertEqual(len(e), 1)
            self.assertEqual(e[0]['via'], via)
            self.assertIsNotNone(self.path(nid, 'j:98:core', kinds={'walk'}))
        # 944: южная стена (3567,631) -> обход y=674 -> r_g
        e944 = [e for e in self.halls['edges'] if {e['a'], e['b']} == {'p:98:944л', 'j:98:r_g'}]
        self.assertEqual(len(e944), 1)
        self.assertEqual(e944[0]['via'], [[3567.0, 674.0]])
        p = self.path('p:98:944л', 's:98:right', kinds={'walk'})
        self.assertIsNotNone(p)
        ids = self.nodes_of(p)
        for need in ('j:98:r_g', 'j:98:r_mid', 'j:98:r5', 'j:98:k5', 'j:98:k6', 's:98:right'):
            self.assertIn(need, ids)
        self.assertFalse(seg_hits_box(self.path_points(p, 98), BLOCKED))
        # 948/950/947/949 — коридор 12 (y=534)
        for nid, pt, to, via in (('p:98:948л', [3834.0, 509.0], 'j:98:h847', [[3834.0, 534.0]]),
                                 ('p:98:950л', [3956.0, 509.0], 'j:98:h849', [[3956.0, 534.0]]),
                                 ('p:98:947л', [3823.0, 569.0], 'j:98:h847', [[3823.0, 534.0]]),
                                 ('p:98:949л', [3955.0, 569.0], 'j:98:h849', [[3955.0, 534.0]])):
            self.assertEqual(b[nid]['point'], pt)
            e = [x for x in self.halls['edges'] if {x['a'], x['b']} == {nid, to}]
            self.assertEqual(len(e), 1)
            self.assertEqual(e[0]['via'], via)
            self.assertIsNotNone(self.path(nid, 'j:98:core', kinds={'walk'}))

    def test_98_left_core_and_corridor(self):
        b = self.by_id
        self.assertEqual(b['j:98:lob52']['point'], [365.0, 337.0])
        self.assertEqual(b['j:98:br3']['point'], [406.0, 430.0])
        self.assertEqual(b['j:98:br']['point'], [405.0, 532.0])
        self.assertEqual(b['l:98:left']['point'], [352.0, 432.0])
        e51 = [e for e in self.edges if {e['a'], e['b']} == {'j:98:br3', 'l:98:left'}]
        self.assertEqual(len(e51), 1); self.assertEqual(e51[0]['via'], [[392.0, 432.0]])
        e53 = [e for e in self.edges if {e['a'], e['b']} == {'j:98:br3', 'j:98:lob52'}]
        self.assertEqual(len(e53), 1)
        self.assertEqual(e53[0]['via'], [[412.0, 420.0], [412.0, 402.0], [412.0, 380.0],
                                         [412.0, 357.0], [398.0, 348.0]])
        e_s = [e for e in self.edges if {e['a'], e['b']} == {'j:98:lob52', 's:98:left'}]
        self.assertEqual(len(e_s), 1); self.assertEqual(e_s[0]['via'], [[335.0, 330.0]])
        # s:98:left -> l:98:left: только лобби 52 и ветка, без шахт
        p = self.path('s:98:left', 'l:98:left', kinds={'walk'})
        self.assertIsNotNone(p)
        self.assertEqual(self.nodes_of(p), ['s:98:left', 'j:98:lob52', 'j:98:br3', 'l:98:left'])
        pts = self.path_points(p, 98)
        for box in SHAFTS[98]:
            self.assertFalse(seg_hits_box(pts, box), box)
        # ось основного коридора y=532
        spine = [n for n in self.halls['nodes'] if n['id'].startswith('j:98:m')]
        self.assertEqual(len(spine), 23)
        for n in spine:
            self.assertEqual(n['point'][1], 532.0, n['id'])
        # 902 -> s:98:left: западный коридор -> ветка -> 53 -> лобби 52 -> P
        p = self.path('p:98:902л', 's:98:left', kinds={'walk'})
        self.assertIsNotNone(p)
        ids = self.nodes_of(p)
        self.assertIn('j:98:br', self.nodes_of(self.path('p:98:902л', 'j:98:core', kinds={'walk'})))
        # 936 -> s:98:left: через основной коридор, галерею, ядро; без комнат-транзитов
        p = self.path('p:98:936л', 's:98:left', kinds={'walk'})
        self.assertIsNotNone(p)
        pts = self.path_points(p, 98)
        self.assertFalse(seg_hits_box(pts, BLOCKED))
        for box in SHAFTS[98]:
            self.assertFalse(seg_hits_box(pts, box), box)

    # ------------------------------------------------------------ 100
    def test_100_core_gallery_and_corridor(self):
        b = self.by_id
        self.assertEqual(b['j:100:r49']['point'], [410.0, 396.0])
        self.assertEqual(b['j:100:lob45']['point'], [405.0, 354.0])
        self.assertEqual(b['j:100:br']['point'], [411.0, 538.0])
        self.assertEqual(b['j:100:g1108']['point'], [741.0, 673.6])
        for a, bb, via in (('j:100:gal1', 'j:100:g1108', [[500.0, 675.0], [650.0, 675.0]]),
                           ('j:100:g1108', 'j:100:gal2', [[780.0, 673.0]])):
            es = [e for e in self.halls['edges'] if {e['a'], e['b']} == {a, bb}]
            self.assertEqual(len(es), 1, (a, bb))
            self.assertEqual(es[0]['via'], via)
        e1 = [e for e in self.halls['edges'] if {e['a'], e['b']} == {'j:100:br', 'j:100:r49'}]
        self.assertEqual(len(e1), 1); self.assertEqual(e1[0]['via'], [[410.0, 422.0]])
        e2 = [e for e in self.halls['edges'] if {e['a'], e['b']} == {'j:100:r49', 'j:100:lob45'}]
        self.assertEqual(len(e2), 1); self.assertEqual(e2[0]['via'], [[410.0, 374.0]])
        p = self.path('s:100:left', 'l:100:left', kinds={'walk'})
        self.assertEqual(self.nodes_of(p), ['s:100:left', 'j:100:lob45', 'l:100:left'])
        for box in SHAFTS[100]:
            self.assertFalse(seg_hits_box(self.path_points(p, 100), box), box)
        p2 = self.path('s:100:left', 'j:100:core', kinds={'walk'})
        ids = self.nodes_of(p2)
        for need in ('j:100:lob45', 'j:100:r49', 'j:100:br', 'j:100:gal1', 'j:100:g1108',
                     'j:100:gal2', 'j:100:core'):
            self.assertIn(need, ids)
        self.assertFalse(seg_hits_box(self.path_points(p2, 100), BLOCKED))
        for box in SHAFTS[100]:
            self.assertFalse(seg_hits_box(self.path_points(p2, 100), box), box)
        spine = [n for n in self.halls['nodes'] if n['id'].startswith('j:100:m')]
        self.assertEqual(len(spine), 20)
        for n in spine:
            self.assertEqual(n['point'][1], 538.0, n['id'])
        self.assertEqual(b['j:100:core']['point'], [1000.0, 538.0])
        # 1108: южная стена (741,642) -> g1108
        e1108 = [e for e in self.halls['edges'] if {e['a'], e['b']} == {'p:100:1108л', 'j:100:g1108'}]
        self.assertEqual(len(e1108), 1)
        self.assertEqual(e1108[0]['via'], [[741.0, 673.6]])
        # 1107: восточная стена (370,681) -> ветка x=411 -> gal1
        e1107 = [e for e in self.halls['edges'] if {e['a'], e['b']} == {'p:100:1107л', 'j:100:gal1'}]
        self.assertEqual(len(e1107), 1)
        self.assertEqual(e1107[0]['via'], [[411.0, 681.0]])
        self.assertIsNotNone(self.path('p:100:1107л', 's:100:left', kinds={'walk'}))

    def test_100_right_core_and_bypass(self):
        b = self.by_id
        for nid, pt, to, via in (('p:100:1142л', [3259.0, 490.0], 'j:100:m3246', [[3246.0, 490.0]]),
                                 ('p:100:1142ал', [3259.0, 593.0], 'j:100:m3246', [[3246.0, 593.0]])):
            self.assertEqual(b[nid]['point'], pt)
            e = [x for x in self.halls['edges'] if {x['a'], x['b']} == {nid, to}]
            self.assertEqual(len(e), 1)
            self.assertEqual(e[0]['via'], via)
            self.assertIsNotNone(self.path(nid, 'j:100:core', kinds={'walk'}))
        e1144 = [e for e in self.halls['edges'] if {e['a'], e['b']} == {'p:100:1144л', 'j:100:r_g'}]
        self.assertEqual(len(e1144), 1)
        self.assertEqual(e1144[0]['via'], [[3552.0, 676.0]])
        self.assertIsNotNone(self.path('p:100:1144л', 'j:100:core', kinds={'walk'}))
        for nid, pt, to, via in (('p:100:1147л', [3824.0, 568.0], 'j:100:h847', [[3824.0, 534.0]]),
                                 ('p:100:1149л', [3955.0, 568.0], 'j:100:h849', [[3955.0, 534.0]])):
            self.assertEqual(b[nid]['point'], pt)
            e = [x for x in self.halls['edges'] if {x['a'], x['b']} == {nid, to}]
            self.assertEqual(len(e), 1)
            self.assertEqual(e[0]['via'], via)
            self.assertIsNotNone(self.path(nid, 'j:100:core', kinds={'walk'}))
        p = self.path('s:100:left', 's:100:right', kinds={'walk'})
        self.assertIsNotNone(p)
        ids = self.nodes_of(p)
        for need in ('j:100:core', 'j:100:g22', 'j:100:r_g', 'j:100:r_mid', 'j:100:r5',
                     'j:100:k5', 'j:100:k6', 's:100:right'):
            self.assertIn(need, ids)
        pts = self.path_points(p, 100)
        self.assertFalse(seg_hits_box(pts, BLOCKED))
        for box in SHAFTS[100]:
            self.assertFalse(seg_hits_box(pts, box), box)
        p2 = self.path('j:100:r_mid', 'l:100:right', kinds={'walk'})
        self.assertEqual(self.nodes_of(p2), ['j:100:r_mid', 'j:100:r5', 'j:100:k7', 'l:100:right'])
        self.assertFalse(seg_hits_box(self.path_points(p2, 100), SHAFTS[100][1]))

    # ------------------------------------------------------------ маршруты и целостность
    def test_every_confirmed_door_reaches_core_and_left_stair(self):
        for d in self.doors:
            sheet = d['sheet']
            core_id = f'j:{sheet}:core'
            stair_id = f's:{sheet}:left'
            p = self.path(d['id'], core_id, kinds={'walk'})
            self.assertIsNotNone(p, d['id'])
            p2 = self.path(d['id'], stair_id, kinds={'walk'})
            self.assertIsNotNone(p2, d['id'])
            # путь не проходит через чужие комнаты и plan-узлы (это уже гарантирует forbid_rooms)
            for u, v, e in p2:
                self.assertIn(e['kind'], ('walk',))
        # через этажи: 99 (1015л) -> 98 (936л), 98 (902л) -> 100 (1101л) с лестницей P
        p = self.path('p:99:1015л', 'p:98:936л', kinds={'walk', 'stairs'})
        self.assertIsNotNone(p)
        ids = self.nodes_of(p)
        self.assertIn('s:98:left', ids); self.assertIn('p:98:936л', ids)
        self.assertEqual([e['kind'] for _, _, e in p if e['kind'] == 'stairs'], ['stairs'])
        p = self.path('s:100:left', 's:98:left', kinds={'stairs'})
        self.assertIsNotNone(p)
        self.assertEqual([e['kind'] for _, _, e in p], ['stairs', 'stairs'])
        lp = self.path('l:98:left', 'l:100:left', kinds={'lift'})
        self.assertIsNotNone(lp)
        self.assertEqual([e['kind'] for _, _, e in lp], ['lift', 'lift'])

    def test_halls_edges_confined_to_sheets(self):
        for e in self.halls['edges']:
            na, nb = self.by_id[e['a']], self.by_id[e['b']]
            sheet = na['sheet']
            self.assertEqual(nb['sheet'], sheet, e)
            w, h = SHEET_SIZE[sheet]
            seq = [na['point']] + [list(v) for v in e.get('via', [])] + [nb['point']]
            for p in seq:
                self.assertTrue(0 <= p[0] <= w and 0 <= p[1] <= h, (e, p))
            if sheet == 90:
                # podium: только подложка листа 90 (оси/ориентиры/gap), без шахт 98/100
                for p in seq:
                    self.assertTrue(45 <= p[0] <= 4040 and 240 <= p[1] <= 720, (e, p))
                continue
            for p in seq:
                self.assertTrue(45 <= p[0] <= 4040 and 240 <= p[1] <= 715, (e, p))
            for box in SHAFTS[sheet]:
                self.assertFalse(seg_hits_box(seq, box), (e, box))
            self.assertFalse(seg_hits_box(seq, BLOCKED), e)

    def test_101_technical_labels_not_second_light(self):
        on101 = [n for n in self.nodes if n.get('sheet') == 101]
        self.assertEqual(len(on101), 4)
        rooms101 = [n for n in on101 if n['kind'] == 'room']
        self.assertEqual({n['id'] for n in rooms101}, {'p:101:1206л', 'p:101:1242л'})
        for n in rooms101:
            self.assertEqual(n.get('notation'), 'sheet')
            self.assertEqual(n.get('access'), 'plan')
        self.assertEqual([e for e in self.halls['edges'] if '101' in e['a'].split(':')[1:2] or '101' in e['b'].split(':')[1:2]], [])
        self.assertFalse(any('свет' in (n.get('label', '') + ' ' + ' '.join(n.get('aliases', []))).lower()
                             for n in self.nodes))

    def test_lower_sheets_untouched(self):
        # 89, 91, 93 не трогаем; 90 — только независимый фрагмент podium (28/32/51, 0 removeEdges)
        for n in self.halls['nodes']:
            self.assertIn(n['sheet'], (98, 100, 90))
            if n['sheet'] == 90:
                self.assertIn(n['id'], self.podium_node_ids)
        for e in self.halls['edges']:
            sheets = {self.by_id[e['a']]['sheet'], self.by_id[e['b']]['sheet']}
            self.assertTrue(sheets <= {98, 100, 90}, e)
            if 90 in sheets:
                self.assertIn(e, self.pod['edges'])
            else:
                self.assertEqual(e['kind'], 'walk', e)
        for p in self.halls['patches']:
            self.assertNotIn(self.base_by_id[p['id']]['sheet'], (89, 91, 93, 97, 99))
        # ничего сверх podium на листе 90: ни рёбер 98/100, ни патчей halls 98/100/101
        on90_nodes = [n for n in self.halls['nodes'] if n['sheet'] == 90]
        on90_edges = [e for e in self.halls['edges'] if self.by_id[e['a']]['sheet'] == 90]
        on90_patches = [p for p in self.halls['patches'] if self.base_by_id[p['id']]['sheet'] == 90]
        self.assertEqual(len(on90_nodes), len(self.pod['nodes']))
        self.assertEqual(len(on90_edges), len(self.pod['edges']))
        self.assertEqual(len(on90_patches), len(self.pod['patches']))
        self.assertEqual(on90_patches, self.pod['patches'])
        # узлы s:90:left / j:90:lob / l:90:left из ulk.json не патчились
        for nid in ('s:90:left', 'j:90:lob', 'l:90:left'):
            self.assertNotIn(nid, self.patch_by_id)

    # ------------------------------------------------------------ podium: лист 90 (2 этаж)
    def test_podium_fragment_and_counts(self):
        pod = PZ.build_podium()
        self.assertEqual({k: len(v) for k, v in pod.items()},
                         {'nodes': 28, 'edges': 32, 'patches': 51, 'removeEdges': 0})
        node_ids = {n['id'] for n in pod['nodes']}
        self.assertEqual(len(node_ids), 28)
        ax = [n for n in pod['nodes'] if n['id'].startswith('j:90:ax-')]
        lm = [n for n in pod['nodes'] if n['id'].startswith('j:90:lm-')]
        self.assertEqual(len(ax), 20); self.assertEqual(len(lm), 8)
        self.assertEqual(sorted(n['point'][0] for n in ax), sorted(BH_podium_axis_x()))
        for n in ax:
            self.assertEqual(n['point'][1], 398.0)
        for n in lm:
            self.assertEqual(n['point'][1], 316.0)
        walks = [e for e in pod['edges'] if e['kind'] == 'walk']
        gaps = [e for e in pod['edges'] if e['kind'] == 'gap']
        self.assertEqual(len(walks), 23)   # 19 оси + 4 Т-подхода 253–259
        self.assertEqual(len(gaps), 9)     # 1 холл 206а + 8 ориентиров 212–228
        # ось: 20 узлов, 19 рёбер цепочкой, непрерывна 470→3835
        axis_edges = [e for e in walks if e['a'].startswith('j:90:ax-') and e['b'].startswith('j:90:ax-')]
        self.assertEqual(len(axis_edges), 19)
        # все id из фрагмента присутствуют в halls.json без изменений
        halls_node_ids = {n['id'] for n in self.halls['nodes']}
        self.assertTrue(node_ids <= halls_node_ids)
        for e in pod['edges']:
            self.assertIn(e, self.halls['edges'])
        # пороговые рёбра 253–259 — ровно 4 walk с via на оси y=398
        door_edges = [e for e in walks if not (e['a'].startswith('j:90:ax-') and e['b'].startswith('j:90:ax-'))]
        self.assertEqual(len(door_edges), 4)
        for e in door_edges:
            self.assertEqual(len(e.get('via', [])), 1)
            self.assertEqual(e['via'][0][1], 398.0)

    def test_podium_310_and_212_plan(self):
        b = self.by_id
        # 310л: только notation:"sheet", без рёбер, plan, точка/центр по патчу
        p310 = self.patch_by_id['p:90:310л']
        self.assertEqual(p310.get('notation'), 'sheet')
        self.assertNotIn('access', p310)
        self.assertEqual(b['p:90:310л'].get('notation'), 'sheet')
        self.assertEqual(b['p:90:310л']['access'], 'plan')
        self.assertEqual(b['p:90:310л']['point'], [625.0, 106.0])
        self.assertEqual(b['p:90:310л']['center'], [625.0, 106.0])
        self.assertEqual(self.adj['p:90:310л'], [])
        self.assertFalse(any('p:90:310л' in (e['a'], e['b']) for e in self.halls['edges']))
        # 212л: координата и центр исправлены патчем на [1271,143]; доступа/рёбер нет (plan)
        p212 = self.patch_by_id['p:90:212л']
        self.assertEqual(p212, {'id': 'p:90:212л', 'point': [1271.0, 143.0], 'center': [1271.0, 143.0]})
        self.assertNotIn('access', p212)
        self.assertEqual(self.base_by_id['p:90:212л']['center'], [895.0, 130.0])
        self.assertEqual(b['p:90:212л']['point'], [1271.0, 143.0])
        self.assertEqual(b['p:90:212л']['center'], [1271.0, 143.0])
        self.assertEqual(b['p:90:212л']['access'], 'plan')
        self.assertEqual(self.adj['p:90:212л'], [])
        # ориентир lm-212 стоит на (1271,316) и связан с осью только gap
        self.assertEqual(b['j:90:lm-212']['point'], [1271.0, 316.0])
        e_lm = [e for e in self.halls['edges'] if {e['a'], e['b']} == {'j:90:ax-1271', 'j:90:lm-212'}]
        self.assertEqual(len(e_lm), 1)
        self.assertEqual(e_lm[0]['kind'], 'gap')
        self.assertIn('не подтверждён', e_lm[0]['text'])
        # массовые 212–228 (и др. plan-only листа 90) — plan без рёбер
        for nid in ('p:90:212л', 'p:90:214л', 'p:90:216л', 'p:90:218л', 'p:90:220л', 'p:90:222л',
                    'p:90:224л', 'p:90:226л', 'p:90:228л', 'p:90:204л', 'p:90:206л', 'p:90:217л'):
            self.assertEqual(self.by_id[nid]['access'], 'plan', nid)
            self.assertEqual(self.adj[nid], [], nid)

    def test_podium_doors_253_259_and_gaps(self):
        b = self.by_id
        exp = {'253л': (3395.0, 3458.0), '255л': (3589.0, 3585.0), '257л': (3779.0, 3727.0),
               '259л': (3835.0, 3858.0)}
        for label, (dx, cx) in exp.items():
            nid = f'p:90:{label}'
            self.assertEqual(b[nid]['access'], 'door', nid)
            self.assertEqual(b[nid]['point'], [dx, 405.0], nid)
            self.assertEqual(b[nid]['center'], [cx, 430.0], nid)
            self.assertEqual(self.patch_by_id[nid]['access'], 'door')
            # Т-подход: порог (x,405) -> via (x,398) -> узел оси ax-x
            es = [e for e in self.halls['edges'] if {e['a'], e['b']} == {nid, f'j:90:ax-{int(dx)}'}]
            self.assertEqual(len(es), 1, nid)
            self.assertEqual(es[0]['kind'], 'walk')
            self.assertEqual(es[0]['via'], [[dx, 398.0]])
        # 255: центр проёма между рисками 3559/3618
        self.assertAlmostEqual((3559 + 3618) / 2.0, 3589.0, delta=0.5)
        # gap из холла 206а к оси — единственный вход с лестницы/лифта/холла на ось
        gaps = [e for e in self.halls['edges'] if e['kind'] == 'gap']
        self.assertEqual(len(gaps), 9)
        lob_gap = [e for e in gaps if {e['a'], e['b']} == {'j:90:lob', 'j:90:ax-470'}]
        self.assertEqual(len(lob_gap), 1)
        self.assertEqual(lob_gap[0].get('via'), None)
        self.assertIn('не подтверждён', lob_gap[0]['text'])
        # от s:90:left к оси и к 253–259 — только walk+gap, ровно один gap (лобби), без обходных walk
        for target, gaps_expected in (('j:90:ax-1271', 1), ('p:90:253л', 1), ('j:90:lm-212', 2)):
            p = self.path('s:90:left', target, kinds={'walk', 'gap'})
            self.assertIsNotNone(p, target)
            g = [e for _, _, e in p if e['kind'] == 'gap']
            self.assertEqual(len(g), gaps_expected, target)
            self.assertEqual({g[0]['a'], g[0]['b']}, {'j:90:lob', 'j:90:ax-470'}, target)
            # каждый gap без via (никаких фиктивных линий)
            for e in g:
                self.assertIsNone(e.get('via'))
        # между lob и осью нет walk-ребра (только gap)
        walk_lob = [e for e in self.halls['edges'] if e['kind'] == 'walk' and 'j:90:lob' in (e['a'], e['b'])]
        self.assertEqual(walk_lob, [])
        # walk-связности от s:90:left к оси/порогам нет (только gap)
        self.assertIsNone(self.path('s:90:left', 'j:90:ax-1271', kinds={'walk'}))
        self.assertIsNone(self.path('s:90:left', 'p:90:253л', kinds={'walk'}))

    def test_thirteen_layers_order_and_files(self):
        # живой порядок слоёв из app.js: 5 базовых + access, palace, links, halls, extra, upper, rooms, letters
        with open(os.path.join(ROOT, 'navigator', 'public', 'js', 'app.js'), encoding='utf-8') as f:
            js = f.read()
        m = re.search(r"const NET_FILES = \[([^\]]+)\]", js)
        self.assertIsNotNone(m)
        names = re.findall(r"'([^']+)'", m.group(1))
        self.assertEqual(names, ['guk', 'tower', 'ulk', 'street', 'other', 'access', 'palace', 'links',
                                 'halls', 'extra', 'upper', 'rooms', 'letters'])
        self.assertEqual(names.index('halls'), 8)
        for n in names:
            fp = os.path.join(NET, f'{n}.json')
            self.assertTrue(os.path.exists(fp), fp)
            with open(fp, encoding='utf-8') as f:
                json.load(f)

    def test_merged_graph_has_no_duplicate_edges(self):
        keys = [(e['a'], e['b'], e['kind'], tuple(map(tuple, e.get('via', []))), tuple(e.get('doorPoint') or ()))
                for e in self.edges]
        self.assertEqual(len(keys), len(set(keys)))
        rem = [e for e in self.ulk['edges']
               if tuple(sorted((e['a'], e['b']))) not in {tuple(sorted(p)) for p in self.halls['removeEdges']}]
        base_pairs = {tuple(sorted((e['a'], e['b']))) for e in rem}
        self.assertFalse(base_pairs & self.halls_pairs)


if __name__ == '__main__':
    unittest.main()
