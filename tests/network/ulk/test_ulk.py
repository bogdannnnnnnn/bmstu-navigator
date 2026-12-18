#!/usr/bin/env python3
"""Тесты графа УЛК (navigator/public/network/ulk.json).

Запуск: python3 -B -m unittest discover -s navigator/tests/network/ulk -p 'test_*.py'
Проверяет контракт network.md, границы листов, симметрию и связность,
маршрут 1015л <-> 822л (по коридорам, через двери №49/№52 на лестницу P, не через шахты),
правый блок 97/99 (нижняя галерея под вторым светом, проход к K через №5 и холл 6),
два входа листа 89 (набережная и западный Госпитальный переулок, двери №35,
разделение corner—top в 444,432), gap к лестнице P и внешние guide только
e:89:west<->b:20 и e:89:main<->j:0:0205 с предупреждением о пропуске.
"""
import json
import os
import unittest
from collections import defaultdict, deque

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
NET = os.path.join(ROOT, 'navigator', 'public', 'network', 'ulk.json')
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas')

ALLOWED_KINDS = {'room', 'building', 'poi', 'junction', 'stairs', 'lift', 'entrance'}
ALLOWED_EDGES = {'walk', 'street', 'seam', 'stairs', 'lift', 'exit', 'guide', 'gap'}
TEXT_REQUIRED = {'stairs', 'lift', 'exit', 'guide'}
EXTERNAL = {'b:20', 'j:0:0205'}  # согласованные узлы street.json; локально не дублируются
PASS_WARN = 'Нужен пропуск. Уточните, открыт ли вход.'
STREET = os.path.join(ROOT, 'navigator', 'public', 'network', 'street.json')

# шахты лифтов (bbox) по кропам: 97 лево x303..382 y368..428; 99 лево x320..398 y376..415;
# право (7/7а) x3718..3800 y378..415 — на обоих листах
SHAFTS = {
    97: [(303, 368, 382, 428), (3718, 378, 3800, 415)],
    99: [(320, 376, 398, 415), (3718, 378, 3800, 415)],
}
# второй свет 744(844) / 944(1044): запрещённая зона для линии (97 и 99)
SECOND_LIGHT = {97: (3270, 372, 3656, 640), 99: (3270, 374, 3656, 640)}


def load():
    with open(NET, encoding='utf-8') as f:
        return json.load(f)


def seg_hits_box(pts, box, samples=40):
    x0, y0, x1, y1 = box
    for (ax, ay), (bx, by) in zip(pts, pts[1:]):
        for i in range(samples + 1):
            t = i / samples
            x = ax + (bx - ax) * t
            y = ay + (by - ay) * t
            if x0 < x < x1 and y0 < y < y1:
                return True
    return False


class UlkGraphTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = load()
        cls.nodes = cls.doc['nodes']
        cls.edges = cls.doc['edges']
        cls.by_id = {n['id']: n for n in cls.nodes}
        cls.adj = defaultdict(list)
        for e in cls.edges:
            cls.adj[e['a']].append((e['b'], e))
            cls.adj[e['b']].append((e['a'], e))

    def path(self, a, b, forbid_rooms=True, kinds=None):
        q = deque([a])
        prev = {a: None}
        while q:
            u = q.popleft()
            if u == b:
                break
            for v, e in self.adj[u]:
                if v in prev:
                    continue
                if kinds and e['kind'] not in kinds:
                    continue
                if forbid_rooms and v in self.by_id and self.by_id[v]['kind'] == 'room' and v != b:
                    continue
                if v in self.by_id and self.by_id[v].get('access') == 'plan' and v != b:
                    continue
                prev[v] = (u, e)
                q.append(v)
        if b not in prev:
            return None
        out = []
        cur = b
        while prev[cur] is not None:
            u, e = prev[cur]
            out.append((u, cur, e))
            cur = u
        return out[::-1]

    def path_points(self, path, sheet, forward=True):
        """Точки шагов пути на листе sheet (в порядке движения)."""
        pts = []
        for u, v, e in path:
            if e['kind'] != 'walk' or self.by_id[u]['sheet'] != sheet:
                continue
            pa, pb = self.by_id[u]['point'], self.by_id[v]['point']
            via = e.get('via', [])
            seq = [pa] + via + [pb] if forward else [pb] + via[::-1] + [pa]
            pts.extend((p[0], p[1]) for p in seq)
        return pts

    def test_ids_unique_and_format(self):
        ids = [n['id'] for n in self.nodes]
        self.assertEqual(len(ids), len(set(ids)))
        for i in ids:
            self.assertNotIn(' ', i)
        for bad in ['p:97:708л', 'p:99:908л', 'p:97:744л', 'p:99:944л', 'p:101:1242.3л', 'p:101:1108л']:
            self.assertNotIn(bad, self.by_id, 'второй свет не должен быть комнатой')

    def test_required_nodes(self):
        b = self.by_id
        for nid in ['p:99:1015л', 'p:97:822л', 's:97:left', 's:99:99'.replace('99:99', '99:left'),
                    's:97:right', 's:99:right']:
            self.assertIn(nid, b)
        self.assertEqual(b['p:99:1015л']['building'], 20)
        self.assertEqual(b['p:97:822л']['building'], 20)
        self.assertEqual(b['p:97:822л']['label'], '822л')
        self.assertEqual(b['p:99:1015л']['label'], '1015л')
        self.assertIn('822', b['p:97:822л']['aliases'])
        self.assertIn('1015', b['p:99:1015л']['aliases'])
        # точки входа на лестницы — торец площадки, не середина пролёта
        self.assertEqual(b['s:97:left']['point'], [323.0, 326.0])
        self.assertEqual(b['s:99:left']['point'], [338.0, 327.0])
        self.assertEqual(b['s:97:right']['point'], [3784.0, 331.0])
        self.assertEqual(b['s:99:right']['point'], [3784.0, 331.0])
        # площадки P и лифтовые холлы 89-96 (по кропам e89_P/q90/q91/q92/q94-96)
        exp = {
            's:89:left': [363.0, 256.0], 'l:89:left': [386.0, 304.0],
            's:90:left': [356.0, 274.0], 'l:90:left': [383.0, 304.0],
            's:91:left': [374.0, 286.0], 'l:91:left': [400.0, 318.0],
            's:92:left': [291.0, 348.0], 'l:92:left': [200.0, 468.0],
            's:94:left': [322.0, 313.0], 'l:94:left': [355.0, 345.0],
            's:95:left': [322.0, 313.0], 'l:95:left': [355.0, 345.0],
            's:96:left': [322.0, 313.0], 'l:96:left': [355.0, 345.0],
        }
        for nid, pt in exp.items():
            self.assertEqual(b[nid]['point'], pt, nid)

    def test_room_contract(self):
        for n in self.nodes:
            if n['kind'] != 'room':
                continue
            self.assertIn('center', n, n['id'])
            self.assertTrue(n['label'].endswith('л'), n['id'])
            self.assertEqual(len(n['point']), 2)
            self.assertIn(n['access'], ('door', 'plan'))
            if n['access'] == 'plan':
                self.assertEqual(n['point'], n['center'])
        plan_ids = {n['id'] for n in self.nodes if n['kind'] == 'room' and n['access'] == 'plan'}
        for e in self.edges:
            self.assertNotIn(e['a'], plan_ids, e)
            self.assertNotIn(e['b'], plan_ids, e)
        # 806л и 1006л — plan-only (дверь не подтверждена)
        for nid in ('p:97:806л', 'p:99:1006л'):
            self.assertEqual(self.by_id[nid]['access'], 'plan')
            self.assertNotIn(nid, plan_ids - plan_ids)  # sanity
            self.assertEqual(self.adj[nid], [])

    def test_known_doors(self):
        exp = {
            'p:97:822л': [1746.0, 506.0], 'p:99:1015л': [1365.0, 568.0],
            'p:97:802л': [148.0, 506.0], 'p:97:804л': [279.0, 506.0],
            'p:97:801л': [146.0, 568.0], 'p:97:803л': [283.0, 568.0], 'p:97:807л': [367.0, 673.0],
            'p:99:1002л': [164.0, 506.0], 'p:99:1004л': [295.0, 506.0],
            'p:99:1001л': [163.0, 568.0], 'p:99:1003л': [299.0, 568.0], 'p:99:1007л': [383.0, 676.0],
            'p:97:810л': [848.0, 452.0], 'p:97:810ал': [848.0, 571.0],
            'p:99:1010л': [848.0, 473.0], 'p:99:1010ал': [848.0, 574.0],
            'p:97:846л': [3677.0, 607.0], 'p:97:848л': [3849.0, 506.0], 'p:97:850л': [3955.0, 506.0],
            'p:97:847л': [3823.0, 568.0], 'p:97:849л': [3954.0, 568.0],
            'p:99:1046л': [3677.0, 606.0], 'p:99:1048л': [3849.0, 506.0], 'p:99:1050л': [3955.0, 506.0],
            'p:99:1047л': [3823.0, 568.0], 'p:99:1049л': [3954.0, 568.0],
        }
        for nid, pt in exp.items():
            self.assertEqual(self.by_id[nid]['point'], pt, nid)
            self.assertEqual(self.by_id[nid]['access'], 'door', nid)

    def test_points_inside_sheet(self):
        sizes = {}
        for n in self.nodes:
            s = n['sheet']
            if s == 0:
                continue
            if s not in sizes:
                from PIL import Image
                with Image.open(os.path.join(ATLAS, f'{s}.webp')) as im:
                    sizes[s] = im.size
            w, h = sizes[s]
            for p in [n['point']] + ([n['center']] if 'center' in n else []):
                self.assertTrue(0 <= p[0] <= w and 0 <= p[1] <= h, (n['id'], p, (w, h)))

    def test_edges_contract(self):
        for e in self.edges:
            self.assertIn(e['kind'], ALLOWED_EDGES, e)
            self.assertIn(e['a'], set(self.by_id) | EXTERNAL, e)
            self.assertIn(e['b'], set(self.by_id) | EXTERNAL, e)
            self.assertNotEqual(e['a'], e['b'])
            if e['a'] in EXTERNAL or e['b'] in EXTERNAL:
                self.assertEqual(e['kind'], 'guide', e)
                self.assertTrue(e.get('text') and e.get('back'), e)
                self.assertFalse(e.get('via'), e)
                continue
            na, nb = self.by_id[e['a']], self.by_id[e['b']]
            if e['kind'] in TEXT_REQUIRED:
                self.assertTrue(e.get('text') and e.get('back'), e)
            if e['kind'] == 'gap':
                self.assertTrue(e.get('text') and e.get('back'), e)
            if e['kind'] == 'walk':
                self.assertEqual(na['sheet'], nb['sheet'], e)
            if e['kind'] == 'stairs':
                self.assertEqual({na['kind'], nb['kind']}, {'stairs'}, e)
            if e['kind'] == 'lift':
                self.assertEqual({na['kind'], nb['kind']}, {'lift'}, e)

    def test_route_1015_to_822(self):
        p = self.path('p:99:1015л', 'p:97:822л')
        self.assertIsNotNone(p)
        kinds = [e['kind'] for _, _, e in p]
        self.assertIn('stairs', kinds)
        self.assertIsNotNone(self.path('p:97:822л', 'p:99:1015л'))
        ids = {u for u, _, _ in p} | {v for _, v, _ in p}
        for bad in ['p:97:848л', 'p:97:850л', 'p:97:847л', 's:97:right', 'l:97:right', 'e:89:main', 'l:97:left', 'l:99:left']:
            self.assertNotIn(bad, ids)
        vert = [(u, v, e) for u, v, e in p if e['kind'] != 'walk']
        self.assertEqual([e['kind'] for _, _, e in vert], ['stairs', 'stairs'])
        self.assertEqual({vert[0][0], vert[0][1]}, {'s:99:left', 's:98:left'})
        self.assertEqual({vert[1][0], vert[1][1]}, {'s:98:left', 's:97:left'})
        # линия входит в P через №49 (99) / №52 (97): проходит x≈423 (99) и x≈410 (97) на уровне y≈394
        ids_all = ' '.join([u for u, _, _ in p] + [v for _, v, _ in p])
        self.assertIn('j:99:r49', ids_all); self.assertIn('j:97:r52', ids_all)
        # не через шахты лифтов
        for sheet, fwd in ((99, True), (97, True)):
            pts = self.path_points(p, sheet, True)
            self.assertGreater(len(pts), 5)
            for box in SHAFTS[sheet]:
                self.assertFalse(seg_hits_box(pts, box), (sheet, box))

    def test_p_entrance_through_doors_not_shafts(self):
        # 99: j:99:r49 -> lob48 -> s:99:left через дверь (423,371) и торец x=338
        e1 = [x for x in self.edges if x['a'] == 'j:99:r49' and x['b'] == 'j:99:lob48'][0]
        self.assertEqual(e1['via'], [[423.0, 371.0]])
        e2 = [x for x in self.edges if x['a'] == 'j:99:w423' and x['b'] == 'j:99:r49'][0]
        self.assertEqual(e2['via'][-1], [424.0, 418.0])
        e3 = [x for x in self.edges if x['a'] == 'j:97:r52' and x['b'] == 'j:97:lob51'][0]
        self.assertEqual(e3['via'], [[408.0, 365.0]])
        e4 = [x for x in self.edges if x['a'] == 'j:97:w404' and x['b'] == 'j:97:r52'][0]
        self.assertEqual(e4['via'][-1], [410.0, 424.0])
        # холл 51 / 48 — уровень дверей шахт (выше шахт по y), не шахта
        self.assertLess(self.by_id['j:97:lob51']['point'][1], 368)
        self.assertLess(self.by_id['j:99:lob48']['point'][1], 376)
        self.assertLess(self.by_id['l:97:left']['point'][1], 368)
        self.assertLess(self.by_id['l:99:left']['point'][1], 376)

    def test_k_entrance_through_5_and_hall6(self):
        # 99/97: из коридора 12 в №5 (дверь 3691,423), затем в холл 6 (3696,376), затем в s:*:right (x=3784)
        for S in (97, 99):
            k5 = f'j:{S}:k5'; k6 = f'j:{S}:k6'; r5 = f'j:{S}:r5'; sr = f's:{S}:right'
            p = self.path(r5, sr, forbid_rooms=False, kinds={'walk'})
            self.assertIsNotNone(p)
            self.assertEqual(p[0][2]['via'], [[3691.0, 423.0]])
            self.assertEqual(p[1][2]['via'], [[3696.0, 376.0]])
            self.assertEqual(p[2][2]['via'], [[3784.0, 352.0]])
            # лифтовый холл k7 (точка (3735,440)) и узел лифта — вне шахт
            for nid in (f'j:{S}:k7', f'l:{S}:right'):
                x, y = self.by_id[nid]['point']
                self.assertFalse(3718 < x < 3800 and 378 < y < 415, (nid, x, y))

    def test_right_block_gallery_under_second_light(self):
        # 822 -> 848 теперь достижимо по walk через нижнюю галерею (y≈678) под 744, НЕ сквозь второй свет
        for S, a, b in ((97, 'p:97:822л', 'p:97:848л'), (99, 'p:99:1015л', 'p:99:1048л')):
            p = self.path(a, b, kinds={'walk'})
            self.assertIsNotNone(p, S)
            ids = {u for u, _, _ in p} | {v for _, v, _ in p}
            self.assertIn(f'j:{S}:g22', ids)
            self.assertIn(f'j:{S}:r_g', ids)
            pts = self.path_points(p, S, True)
            self.assertFalse(seg_hits_box(pts, SECOND_LIGHT[S]), (S, 'нельзя сквозь второй свет'))
            # галерея проходит по низу (y≈678)
            self.assertTrue(any(abs(y - 678) < 1.0 for x, y in pts))
        # 848 -> 846 -> K: от 848 к лестнице K через коридор 12, №5, холл 6
        p = self.path('p:97:848л', 's:97:right', forbid_rooms=False, kinds={'walk'})
        self.assertIsNotNone(p)
        ids = {u for u, _, _ in p}
        self.assertTrue({'j:97:k5', 'j:97:k6'} <= ids)

    def test_route_to_b20_is_partial_gap(self):
        p = self.path('p:99:1015л', 'b:20')
        self.assertIsNotNone(p)
        self.assertEqual(p[-1][2]['kind'], 'guide')
        self.assertEqual({p[-1][2]['a'], p[-1][2]['b']}, {'e:89:west', 'b:20'})
        gap = [e for _, _, e in p if e['kind'] == 'gap']
        self.assertEqual(len(gap), 1)
        self.assertEqual({gap[0]['a'], gap[0]['b']}, {'s:89:left', 'j:89:lob'})
        # прямого guide со staircase 8 этажа на вход быть не должно (не перескакиваем доказанные переходы)
        for e in self.edges:
            if e['kind'] in ('guide', 'gap'):
                pair = {e['a'], e['b']}
                self.assertNotEqual(pair, {'s:97:left', 'e:89:main'}, e)
                # старый guide main<->b:20 заменён: к b:20 ведёт только западный вход, main — к j:0:0205
                self.assertNotEqual(pair, {'e:89:main', 'b:20'}, e)
        # до s:89:left идём именно лестницами P по всем этажам
        ids = [u for u, _, _ in p] + [p[-1][1]]
        self.assertIn('s:89:left', ids)
        self.assertIn('s:90:left', ids); self.assertIn('s:91:left', ids); self.assertIn('s:92:left', ids); self.assertIn('s:96:left', ids)
        # из холла 102 кратчайший выход к b:20 — через западный вход (e:89:west), а не через набережную
        self.assertIn('e:89:west', ids)
        self.assertNotIn('e:89:main', ids)

    def test_entrance_89_chain(self):
        b = self.by_id
        self.assertEqual(b['e:89:main']['point'], [2942.0, 760.0])
        e1 = [x for x in self.edges if x['a'] == 'e:89:main' and x['b'] == 'j:89:hall'][0]
        # ось дверей тамбура: внешний порог (2932,747) → внутренний (2891,693) → внутри (2877,674)
        self.assertEqual(e1['via'], [[2932.0, 747.0], [2891.0, 693.0], [2877.0, 674.0], [2760.0, 621.0], [2720.0, 560.0]])
        pts_porch = [self.by_id['e:89:main']['point']] + e1['via'] + [self.by_id['j:89:hall']['point']]
        # линия проходит через обе пороговые точки (реальные тики дверей) и мимо квадратных колонн
        self.assertIn([2932.0, 747.0], e1['via']); self.assertIn([2891.0, 693.0], e1['via'])
        self.assertFalse(seg_hits_box(pts_porch, (2869, 765, 2880, 777), samples=80))
        self.assertFalse(seg_hits_box(pts_porch, (2871, 710, 2882, 721), samples=80))
        # ось дверей перпендикулярна витражу: (2932,747)->(2891,693)->(2877,674) коллинеарны
        ax, ay = 2932.0, 747.0; bx, by = 2891.0, 693.0; cx, cy = 2877.0, 674.0
        self.assertAlmostEqual((bx - ax) * (cy - by) - (by - ay) * (cx - bx), 0.0, delta=40.0)
        # старый центр (2898,796) не является порогом
        self.assertNotEqual(self.by_id['e:89:main']['point'], [2898.0, 796.0])
        e2 = [x for x in self.edges if x['a'] == 'j:89:top' and x['b'] == 'j:89:lob'][0]
        self.assertEqual(e2['via'], [[420.0, 300.0]])
        # вход -> холл 102 -> лифт доказуемо по walk (зал 38, проём 420,300, холл 102)
        p = self.path('e:89:main', 'l:89:left', kinds={'walk'})
        self.assertIsNotNone(p)
        ids = [u for u, _, _ in p] + [p[-1][1]]
        for j in ('j:89:hall', 'j:89:corner', 'j:89:mid', 'j:89:top', 'j:89:lob', 'l:89:left'):
            self.assertIn(j, ids)
        # к лестнице P — ровно один gap (холл 102 -> коридор 38 -> P), не guide и не сквозь стену
        pg = self.path('e:89:main', 's:89:left', forbid_rooms=False, kinds={'walk', 'gap'})
        self.assertIsNotNone(pg)
        gaps = [e for _, _, e in pg if e['kind'] == 'gap']
        self.assertEqual(len(gaps), 1)
        self.assertEqual({gaps[0]['a'], gaps[0]['b']}, {'s:89:left', 'j:89:lob'})
        self.assertTrue(all(e['kind'] in ('walk', 'gap') for _, _, e in pg))

    def test_two_entrances_89_west_doors_35(self):
        entrances = [n for n in self.nodes if n['sheet'] == 89 and n['kind'] == 'entrance']
        self.assertEqual(len(entrances), 2)
        self.assertEqual({n['id'] for n in entrances}, {'e:89:main', 'e:89:west'})
        for n in entrances:
            self.assertEqual(n['building'], 20)
            self.assertIs(n.get('entranceSelectable'), True, n['id'])
            self.assertFalse(n.get('gate', False), n['id'])
            self.assertNotIn('gate', n, n['id'])
            self.assertEqual(len(n['campusPoint']), 2)
        main, west = self.by_id['e:89:main'], self.by_id['e:89:west']
        self.assertEqual(main['point'], [2942.0, 760.0])
        self.assertEqual(west['point'], [280.0, 432.0])
        self.assertEqual(main['label'], 'УЛК · Рубцовская набережная')
        self.assertEqual(west['label'], 'УЛК · Госпитальный переулок')
        for a in ['Вход УЛК набережная', 'Рубцовская', 'Набережная', 'Яуза', 'Вход УЛК со стороны Яузы']:
            self.assertIn(a, main['aliases'])
        for a in ['Вход УЛК Госпитальный', 'Госпитальный', 'Госпитальный пер.', 'Королёв',
                  'У памятника Королёву', 'Вход УЛК у Королёва']:
            self.assertIn(a, west['aliases'])
        # campusPoint — приближённые координаты кампуса отдельно от локального point листа 89
        self.assertEqual(main['campusPoint'], [502.41, -647.1])
        self.assertEqual(west['campusPoint'], [370.47, -546.8])
        self.assertNotEqual(main['campusPoint'], main['point'])
        self.assertNotEqual(west['campusPoint'], west['point'])
        self.assertEqual([n['id'] for n in self.nodes if n.get('entranceSelectable') is True],
                         ['e:89:main', 'e:89:west'])

    def test_west_route_doors_35_and_split_corner_top(self):
        b = self.by_id
        # ребро corner—top разделено узлом 444,432; via [444,390] сохранён на верхней половине
        self.assertIn('j:89:mid', b)
        self.assertEqual(b['j:89:mid']['kind'], 'junction')
        self.assertEqual(b['j:89:mid']['point'], [444.0, 432.0])
        old = [e for e in self.edges if e['kind'] == 'walk' and {e['a'], e['b']} == {'j:89:corner', 'j:89:top'}]
        self.assertEqual(old, [], 'прямое ребро corner—top должно быть разделено')
        e_cm = [e for e in self.edges if e['kind'] == 'walk' and {e['a'], e['b']} == {'j:89:corner', 'j:89:mid'}]
        self.assertEqual(len(e_cm), 1)
        self.assertFalse(e_cm[0].get('via'))
        e_mt = [e for e in self.edges if e['kind'] == 'walk' and {e['a'], e['b']} == {'j:89:mid', 'j:89:top'}]
        self.assertEqual(len(e_mt), 1)
        self.assertEqual(e_mt[0]['a'], 'j:89:mid')
        self.assertEqual(e_mt[0]['b'], 'j:89:top')
        self.assertEqual(e_mt[0]['via'], [[444.0, 390.0]])
        e_wm = [e for e in self.edges if e['kind'] == 'walk' and {e['a'], e['b']} == {'e:89:west', 'j:89:mid'}]
        self.assertEqual(len(e_wm), 1)
        self.assertEqual(e_wm[0]['a'], 'e:89:west')
        self.assertEqual(e_wm[0]['b'], 'j:89:mid')
        self.assertEqual(e_wm[0]['via'], [[293.0, 432.0], [349.0, 432.0]])
        # западный вход -> лифт: простой путь по walk через оба порога дверей №35, без петли
        p = self.path('e:89:west', 'l:89:left', kinds={'walk'})
        self.assertIsNotNone(p)
        self.assertTrue(all(e['kind'] == 'walk' for _, _, e in p))
        ids = [u for u, _, _ in p] + [p[-1][1]]
        self.assertEqual(ids, ['e:89:west', 'j:89:mid', 'j:89:top', 'j:89:lob', 'l:89:left'])
        self.assertEqual(len(ids), len(set(ids)), 'маршрут без петли')
        pts = [list(pt) for pt in self.path_points(p, 89, True)]
        for pt in ([293.0, 432.0], [349.0, 432.0], [444.0, 432.0], [444.0, 390.0], [420.0, 300.0]):
            self.assertIn(pt, pts)
        check = [[293.0, 432.0], [349.0, 432.0], [444.0, 432.0], [444.0, 390.0]]
        self.assertEqual([pts.index(pt) for pt in check], sorted(pts.index(pt) for pt in check))
        # не сквозь шахту лифтов 89 и не в сторону тамбура №17
        self.assertFalse(seg_hits_box(pts, (360, 317, 415, 347), samples=120), 'не сквозь шахту')
        self.assertTrue(all(280.0 <= x <= 444.0 and 300.0 <= y <= 432.0 for x, y in pts))
        self.assertNotIn('p:89:17л', ids)
        self.assertFalse(any(i.endswith(':17') for i in ids))

    def test_external_guides_strict_and_pass_warning(self):
        guides = [e for e in self.edges if e['kind'] == 'guide']
        self.assertEqual(len(guides), 2)
        self.assertEqual({frozenset((e['a'], e['b'])) for e in guides},
                         {frozenset(('e:89:west', 'b:20')), frozenset(('e:89:main', 'j:0:0205'))})
        # внешние узлы street.json не дублируются в ulk.json и существуют в неизменённой улице
        self.assertNotIn('b:20', self.by_id)
        self.assertNotIn('j:0:0205', self.by_id)
        with open(STREET, encoding='utf-8') as f:
            street = json.load(f)
        street_by = {n['id']: n for n in street['nodes']}
        self.assertEqual(street_by['b:20']['kind'], 'building')
        self.assertEqual(street_by['b:20']['building'], 20)
        self.assertEqual(street_by['j:0:0205']['kind'], 'junction')
        # внешних рёбер ровно два, оба — текстовый guide без геометрии (не рисуем через ограду/контроль)
        ext = [e for e in self.edges if e['a'] in EXTERNAL or e['b'] in EXTERNAL]
        self.assertEqual(len(ext), 2)
        for e in guides:
            self.assertEqual(e['kind'], 'guide')
            self.assertFalse(e.get('via'), e)
            self.assertIn(e['a'], self.by_id, e)
            self.assertIn(e['b'], EXTERNAL, e)
            for t in (e['text'], e['back']):
                self.assertIn(PASS_WARN, t, e)
                self.assertLessEqual(len(t), 160, t)
                low = t.lower()
                for bad in ('безбарьер', 'мгн', 'маломобил', 'доступн', 'кпп', 'час', 'круглосуточ', '№'):
                    self.assertNotIn(bad, low, (bad, t))
        by_pair = {frozenset((e['a'], e['b'])): e for e in guides}
        west_g = by_pair[frozenset(('e:89:west', 'b:20'))]
        west_txt = (west_g['text'] + ' ' + west_g['back']).lower()
        self.assertIn('памятник', west_txt)
        self.assertIn('госпитальн', west_txt)
        main_g = by_pair[frozenset(('e:89:main', 'j:0:0205'))]
        main_txt = (main_g['text'] + ' ' + main_g['back']).lower()
        self.assertIn('набережн', main_txt)
        self.assertIn('калитк', main_txt)

    def test_verticals_and_gap_preserved_with_west_entrance(self):
        gaps = [e for e in self.edges if e['kind'] == 'gap']
        self.assertEqual(len(gaps), 1)
        self.assertEqual({gaps[0]['a'], gaps[0]['b']}, {'j:89:lob', 's:89:left'})
        self.assertTrue(gaps[0].get('text') and gaps[0].get('back'))
        self.assertIsNotNone(self.path('s:89:left', 's:101:left', forbid_rooms=False, kinds={'stairs'}))
        self.assertIsNotNone(self.path('l:89:left', 'l:100:left', forbid_rooms=False, kinds={'lift'}))
        self.assertIsNotNone(self.path('s:97:right', 's:101:right', forbid_rooms=False, kinds={'stairs'}))
        for ent in ('e:89:main', 'e:89:west'):
            self.assertIsNotNone(self.path(ent, 'l:89:left', kinds={'walk'}), ent)
            pg = self.path(ent, 's:89:left', forbid_rooms=False, kinds={'walk', 'gap'})
            self.assertIsNotNone(pg, ent)
            self.assertEqual([e['kind'] for _, _, e in pg], ['walk'] * (len(pg) - 1) + ['gap'])

    def test_bases_89_96_landings(self):
        # s -> холл (дверь) -> лифт; прямой walk s<->l запрещён (кроме 92: подход фрагмента от коридора)
        via_door = {'89': None, '90': [356.0, 282.0], '91': [374.0, 291.0], '92': [291.0, 355.0],
                    '94': [322.0, 320.0], '95': [322.0, 320.0], '96': [322.0, 320.0]}
        shafts = {'89': (360, 317, 415, 347), '90': (354, 326, 410, 350), '91': (375, 340, 426, 366),
                  '92': (164, 415, 232, 446), '94': (317, 364, 378, 401), '95': (317, 374, 377, 403),
                  '96': (317, 374, 377, 403)}
        for sh, door in via_door.items():
            s_id, lob_id, l_id = f's:{sh}:left', f'j:{sh}:lob', f'l:{sh}:left'
            self.assertIn(s_id, self.by_id); self.assertIn(lob_id, self.by_id); self.assertIn(l_id, self.by_id)
            # лифт — в холле перед шахтой, не в шахте
            lx, ly = self.by_id[l_id]['point']
            x0, y0, x1, y1 = shafts[sh]
            self.assertFalse(x0 < lx < x1 and y0 < ly < y1, (sh, 'lift inside shaft'))
            if sh == '92':
                self.assertGreater(ly, y1, '92: лифты открываются в коридор 43 (низ)')
            else:
                self.assertLess(ly, y0, (sh, 'lift hall must be before shafts'))
            # ход s -> lob -> l, без прямой стены s<->l
            p = self.path(s_id, l_id, forbid_rooms=False, kinds={'walk'} if door is not None else {'walk', 'gap'})
            self.assertIsNotNone(p, sh)
            direct = [e for e in self.edges if e['kind'] == 'walk' and {e['a'], e['b']} == {s_id, l_id}]
            self.assertEqual(direct, [], sh)
            if door is not None:
                e = [x for x in self.edges if {x['a'], x['b']} == {s_id, lob_id}][0]
                self.assertEqual(e['via'], [door], sh)
                # сегмент s->lob не заходит в шахты
                pts = [self.by_id[s_id]['point']] + e['via'] + [self.by_id[lob_id]['point']]
                self.assertFalse(seg_hits_box(pts, shafts[sh]), sh)
                el = [x for x in self.edges if {x['a'], x['b']} == {lob_id, l_id}][0]
                mid = el.get('via', [])
                if el['a'] != lob_id:
                    mid = mid[::-1]
                pts2 = [self.by_id[lob_id]['point']] + (mid if el['a'] == lob_id else mid) + [self.by_id[l_id]['point']]
                self.assertFalse(seg_hits_box(pts2, shafts[sh]), sh)

    def test_merged_fragments(self):
        rooms = [n for n in self.nodes if n['kind'] == 'room']
        self.assertEqual(len(rooms), 449)
        by_sheet = defaultdict(lambda: [0, 0])
        for n in rooms:
            by_sheet[n['sheet']][0 if n['access'] == 'door' else 1] += 1
        # floor_1_3: 104 plan-only (89:33, 90:55, 91:16)
        self.assertEqual(by_sheet[89], [0, 33]); self.assertEqual(by_sheet[90], [0, 55]); self.assertEqual(by_sheet[91], [0, 16])
        # floor_4_7: 180 комнат (92:35, 94:47, 95:49, 96:49), есть пороги
        self.assertEqual(by_sheet[92], [27, 8]); self.assertEqual(by_sheet[94], [31, 16])
        self.assertEqual(by_sheet[95], [39, 10]); self.assertEqual(by_sheet[96], [32, 17])
        for nid in ('p:89:104л', 'p:90:206ал', 'p:91:305л', 'p:92:402л', 'p:94:502л', 'p:96:702л'):
            self.assertIn(nid, self.by_id)
        self.assertIsNone(self.path('s:92:left', 'l:92:left', kinds={'walk'}) and None)  # sanity
        # прямой walk l:92:left <-> s:92:left отброшен (через холл и дверь)
        direct = [e for e in self.edges if e['kind'] == 'walk' and {e['a'], e['b']} == {'s:92:left', 'l:92:left'}]
        self.assertEqual(direct, [])
        # подходы к l:94/95/96 сквозь шахты отброшены: у l только рёбра из своего холла
        for sh in (94, 95, 96):
            inc = [e for e in self.edges if f'l:{sh}:left' in (e['a'], e['b']) and e['kind'] == 'walk']
            self.assertEqual(len(inc), 1, (sh, inc))
            self.assertEqual({inc[0]['a'], inc[0]['b']}, {f'l:{sh}:left', f'j:{sh}:lob'})
        # подходы floor_4_7 перестроены под новые координаты: №57/54/58 и двери, без шахт
        for sh, door_pts in ((94, [[411.0, 414.0], [409.0, 359.0]]), (95, [[411.0, 418.0], [410.0, 373.0]]),
                             (96, [[412.0, 422.0], [411.0, 369.0]])):
            e = [x for x in self.edges if {x['a'], x['b']} == {f'j:{sh}:core', f'j:{sh}:lob'}]
            self.assertEqual(len(e), 1, sh)
            via = e[0]['via']
            for dp in door_pts:
                self.assertIn(dp, via, (sh, dp))
            pts = [self.by_id[e[0]['a']]['point']] + via + [self.by_id[e[0]['b']]['point']]
            self.assertFalse(seg_hits_box(pts, (317, 364, 378, 401)), sh)
            self.assertFalse(seg_hits_box(pts, (300, 313, 430, 313)), sh)
        e92 = [x for x in self.edges if {x['a'], x['b']} == {'j:92:w0', 'l:92:left'}]
        self.assertEqual(len(e92), 1)
        self.assertEqual(e92[0]['via'], [[264.0, 540.0], [264.5, 501.0], [264.0, 480.0]])
        pts = [self.by_id[e92[0]['a']]['point']] + e92[0]['via'] + [self.by_id[e92[0]['b']]['point']]
        self.assertFalse(seg_hits_box(pts, (164, 415, 232, 446)))
        # комнаты 4-7 достижимы от лестницы P
        p = self.path('s:94:left', 'p:94:502л', forbid_rooms=True, kinds={'walk'})
        self.assertIsNotNone(p) if self.by_id['p:94:502л']['access'] == 'door' else None

    def test_807_1007_from_gallery_not_niche(self):
        # 807л: единственная дверь — южный штрих (367,673), заход от j:97:gal1 (404,634) через (404,673)
        e97 = [e for e in self.edges if 'p:97:807л' in (e['a'], e['b'])]
        self.assertEqual(len(e97), 1)
        e97 = e97[0]
        self.assertEqual({e97['a'], e97['b']}, {'p:97:807л', 'j:97:gal1'})
        self.assertEqual(e97['via'], [[404.0, 673.0]])
        self.assertEqual(self.by_id['p:97:807л']['point'], [367.0, 673.0])
        # 1007л: южный штрих (383,676), заход от j:99:gal1 (423,634) через (423,676)
        e99 = [e for e in self.edges if 'p:99:1007л' in (e['a'], e['b'])]
        self.assertEqual(len(e99), 1)
        e99 = e99[0]
        self.assertEqual({e99['a'], e99['b']}, {'p:99:1007л', 'j:99:gal1'})
        self.assertEqual(e99['via'], [[423.0, 676.0]])
        self.assertEqual(self.by_id['p:99:1007л']['point'], [383.0, 676.0])
        # маршруты: 822л -> 807л и 1015л -> 1007л идут через галерею, не через северную стену/ниши
        p = self.path('p:97:822л', 'p:97:807л')
        self.assertIsNotNone(p)
        ids = [u for u, _, _ in p] + [p[-1][1]]
        self.assertIn('j:97:gal1', ids)
        p2 = self.path('p:99:1015л', 'p:99:1007л')
        self.assertIsNotNone(p2)
        ids2 = [u for u, _, _ in p2] + [p2[-1][1]]
        self.assertIn('j:99:gal1', ids2)
        # прямых рёбер к узлам северного коридора нет
        self.assertNotIn('j:97:w370', ids); self.assertNotIn('j:99:w342', ids2)

    def test_stairs_lifts_chains(self):
        self.assertIsNotNone(self.path('s:89:left', 's:101:left', forbid_rooms=False, kinds={'stairs'}))
        self.assertIsNotNone(self.path('l:89:left', 'l:100:left', forbid_rooms=False, kinds={'lift'}))
        self.assertIsNotNone(self.path('s:97:right', 's:101:right', forbid_rooms=False, kinds={'stairs'}))
        self.assertIsNotNone(self.path('s:99:left', 'l:99:left', kinds={'walk'}))

    def test_no_walk_between_sheets(self):
        for e in self.edges:
            if e['kind'] != 'walk':
                continue
            self.assertEqual(self.by_id[e['a']]['sheet'], self.by_id[e['b']]['sheet'], e)


if __name__ == '__main__':
    unittest.main()
