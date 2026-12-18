#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Контрактные тесты слоя upper (navigator/public/network/upper.json).

Проверяем правила .studio/nav-ref/p2/contract.md, п.6:
  * формат {nodes, edges, patches, removeEdges}; только новые узлы, id с префиксом слоя;
  * слой ничего не ломает и не строит маршруты: edges=[], patches=[], removeEdges=[];
  * access только "plan" (никаких фальшивых дверей access:"door");
  * uncertain: kind:"poi", uncertain:true, access:"plan", point==center, label
    «Номер не подтверждён», без номера в label/aliases;
  * 339ю — ориентир по публичной схеме у лестницы I (s:120:right), kind:"poi", access:"plan";
  * лист 123: 27 подписей 6xxю, без «2-й свет»;
  * листы 108/124/125 — отдельные маркеры; 105/107/110/117/87 — только аудит (узлов нет);
  * у каждой метки есть source и confidence.
"""
import json
import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))))
NET = os.path.join(ROOT, 'navigator', 'public', 'network', 'upper.json')
IDX = os.path.join(ROOT, 'navigator', 'public', 'atlas', 'index.json')
TOWER = os.path.join(ROOT, 'navigator', 'public', 'network', 'tower.json')
QA = os.path.join(ROOT, '.studio', 'qa', 'navigator', 'p2', 'upper')
ALLOWED_SHEETS = {120, 123, 108, 124, 125}
AUDIT_ONLY_SHEETS = {105, 107, 110, 117, 87}
UNCERTAIN_LABEL = 'Номер не подтверждён'


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


class UpperLayerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = load(NET)
        cls.nodes = cls.doc['nodes']
        cls.by_id = {n['id']: n for n in cls.nodes}
        idx = load(IDX)
        cls.sizes = {}
        for b in idx['buildings']:
            for l in b['levels']:
                cls.sizes[l['id']] = (l['w'], l['h'])

    # ---------------- базовая структура ----------------
    def test_layer_shape(self):
        for key in ('nodes', 'edges', 'patches', 'removeEdges'):
            self.assertIn(key, self.doc, key)
        self.assertIsInstance(self.doc['nodes'], list)
        self.assertEqual(self.doc['edges'], [], 'upper не добавляет рёбер')
        self.assertEqual(self.doc['patches'], [])
        self.assertEqual(self.doc['removeEdges'], [])
        self.assertEqual(len(self.by_id), len(self.nodes), 'дубли id')

    def test_no_duplicate_or_foreign_ids(self):
        # ID новых узлов отделены префиксами слоя и не пересекаются с базовыми группами.
        for n in self.nodes:
            self.assertNotIn(' ', n['id'])
            self.assertTrue(re.match(r'^(poi|u|p):\d+:', n['id']), n['id'])
        base_ids = set()
        for name in ('guk', 'tower', 'other', 'ulk', 'street'):
            p = os.path.join(ROOT, 'navigator', 'public', 'network', f'{name}.json')
            if os.path.exists(p):
                base_ids |= {n['id'] for n in load(p).get('nodes', [])}
        self.assertFalse(set(self.by_id) & base_ids, 'upper не дублирует id базовых групп')

    def test_sheet_scope_and_bounds(self):
        sheets = {n['sheet'] for n in self.nodes}
        self.assertTrue(sheets <= ALLOWED_SHEETS, sheets - ALLOWED_SHEETS)
        self.assertFalse(sheets & AUDIT_ONLY_SHEETS, 'аудитные листы не получают узлов')
        for n in self.nodes:
            sh = n['sheet']
            self.assertIn(sh, self.sizes)
            w, h = self.sizes[sh]
            for key in ('point', 'center'):
                self.assertIn(key, n)
                x, y = n[key]
                self.assertTrue(0 <= x <= w and 0 <= y <= h, f'{n["id"]} {key} вне листа {sh}')
            self.assertEqual(n['point'], n['center'], f'{n["id"]}: plan-точка = центр')
            self.assertIsInstance(n['building'], int)
            self.assertIn(n['kind'], ('room', 'poi'))
            self.assertTrue(n.get('source'), f'{n["id"]}: нет source')
            self.assertIn(n.get('confidence'), ('low', 'medium', 'high'), f'{n["id"]}: confidence')

    def test_no_fake_doors(self):
        for n in self.nodes:
            self.assertEqual(n.get('access'), 'plan', f'{n["id"]}: в upper только access:"plan"')
            self.assertNotEqual(n.get('access'), 'door')

    # ---------------- uncertain по контракту ----------------
    def test_uncertain_contract(self):
        unc = [n for n in self.nodes if n.get('uncertain')]
        self.assertTrue(unc, 'нужен хотя бы один серый маркер')
        for n in unc:
            self.assertEqual(n['kind'], 'poi', n['id'])
            self.assertIs(n['uncertain'], True)
            self.assertEqual(n.get('access'), 'plan')
            self.assertEqual(n['label'], UNCERTAIN_LABEL, n['id'])
            self.assertEqual(n['point'], n['center'])
            self.assertNotIn('aliases', n, f'{n["id"]}: у uncertain не должно быть aliases')
            # без номера в label (никаких цифр)
            self.assertIsNone(re.search(r'\d', n['label']), n['id'])
            self.assertNotIn('ауд', n['label'].lower())

    def test_room_labels_have_no_uncertain_placeholder(self):
        for n in self.nodes:
            if not n.get('uncertain'):
                self.assertNotEqual(n['label'], UNCERTAIN_LABEL, n['id'])
                self.assertTrue(n['label'], n['id'])
                self.assertIn('aliases', n, f'{n["id"]}: у подтверждённой метки есть поисковые aliases')

    # ---------------- лист 120: 339ю и uncertain ----------------
    def test_339_is_poi_by_public_scheme_near_stair(self):
        cand = [n for n in self.nodes if n['sheet'] == 120 and n['label'] == '339ю']
        self.assertEqual(len(cand), 1)
        n = cand[0]
        self.assertEqual(n['kind'], 'poi', '339ю — ориентир, не выдуманная комната с дверью')
        self.assertEqual(n.get('access'), 'plan')
        self.assertNotIn('uncertain', n)
        self.assertEqual(n['building'], 22)
        self.assertIn('ауд. 339ю', n['aliases'])
        self.assertIn('Студенческий совет', n['aliases'])
        self.assertIn('64b94b0caf42c', n['source'])
        self.assertIn('3 этаж', n['source'])
        self.assertIn(n.get('confidence'), ('medium', 'high'))
        # ориентир у лестницы I (s:120:right = 3365,1450 в tower.json), без выдуманной двери
        tower = load(TOWER)
        stair = next(x for x in tower['nodes'] if x['id'] == 's:120:right')
        dist = ((n['point'][0] - stair['point'][0]) ** 2 + (n['point'][1] - stair['point'][1]) ** 2) ** 0.5
        self.assertLess(dist, 260, '339ю должен стоять у лестницы I')
        # слой не содержит рёбер, поэтому «двери» 339ю не появляются
        self.assertFalse(any(e.get('a') == n['id'] or e.get('b') == n['id'] for e in self.doc['edges']))

    def test_120_uncertain_exist_and_no_classroom_numbers(self):
        u120 = [n for n in self.nodes if n['sheet'] == 120 and n.get('uncertain')]
        self.assertEqual(len(u120), 61, '61 серая точка по разметке Astra (кадр overlay_120.jpg)')
        for n in u120:
            self.assertEqual(n['label'], UNCERTAIN_LABEL)
            self.assertFalse(re.search(r'\d', n['label'] + ' '.join(n.get('aliases', []))),
                             'инвентарные числа/номера не должны попадать в label/aliases')
        # инвентарные номера 1..72 листа 120 не становятся kind:"room"
        rooms120 = [n for n in self.nodes if n['sheet'] == 120 and n['kind'] == 'room']
        self.assertEqual(rooms120, [], 'на 120 нет подтверждённых комнат (только 339ю-ориентир и uncertain)')
        # ни одна серая точка не совпадает с 339ю и не стоит в лестницах
        self.assertEqual(len({tuple(n['point']) for n in u120}), 61, 'точки uncertain не дублируются')

    def test_120_uncertain_overlay_recalc(self):
        """Точки uncertain листа 120: кадр overlay_120.jpg (1400 px) × 4096/1400 по обеим осям."""
        scale = 4096.0 / 1400.0
        expect = {
            'верх': 5, 'запад': 13, 'восток': 9,
            'нижняя полоса': 20, 'дуга': 9, 'сопряжение': 5,
        }
        u120 = [n for n in self.nodes if n['sheet'] == 120 and n.get('uncertain')]
        groups = {}
        for n in u120:
            self.assertEqual(n['confidence'], 'low', n['id'])
            self.assertEqual(n['kind'], 'poi', n['id'])
            self.assertIn('overlay_120', n['source'], n['id'])
            self.assertIn('4096/1400', n['source'], n['id'])
            op = n.get('overlayPoint')
            self.assertTrue(isinstance(op, list) and len(op) == 2, f'{n["id"]}: нет overlayPoint')
            ox, oy = op
            # значения кадра — в пределах кадра 1400×1200 (4096×3512 × 1400/4096)
            self.assertTrue(0 <= ox <= 1400 and 0 <= oy <= 1200, (n['id'], op))
            self.assertEqual(n['point'], [round(ox * scale, 1), round(oy * scale, 1)], n['id'])
            self.assertEqual(n['center'], n['point'], n['id'])
            groups[n.get('group')] = groups.get(n.get('group'), 0) + 1
        self.assertEqual(groups, expect)
        # контрольные пересчёты из разметки Astra
        by_op = {tuple(n['overlayPoint']): n['point'] for n in u120}
        self.assertEqual(by_op[(31, 188)], [round(31 * scale, 1), round(188 * scale, 1)])
        self.assertEqual(by_op[(1210, 590)], [round(1210 * scale, 1), round(590 * scale, 1)])
        self.assertEqual(by_op[(1061, 511)], [round(1061 * scale, 1), round(511 * scale, 1)])
        self.assertEqual(by_op[(627, 973)], [round(627 * scale, 1), round(973 * scale, 1)])

    def test_339_unchanged_after_recut(self):
        """После новой разметки uncertain 339ю остаётся poi у лестницы, не дверь и не uncertain."""
        n = next(x for x in self.nodes if x['sheet'] == 120 and x['label'] == '339ю')
        self.assertEqual(n['kind'], 'poi')
        self.assertFalse(n.get('uncertain'))
        self.assertEqual(n.get('access'), 'plan')
        self.assertFalse(any(e.get('a') == n['id'] or e.get('b') == n['id'] for e in self.doc['edges']))
        # ни одна uncertain-точка не наложилась на 339ю
        for u in [x for x in self.nodes if x['sheet'] == 120 and x.get('uncertain')]:
            d = ((u['point'][0] - n['point'][0]) ** 2 + (u['point'][1] - n['point'][1]) ** 2) ** 0.5
            self.assertGreater(d, 20, u['id'])

    def test_120_inventory_and_technical_not_rooms(self):
        # ни один узел 120 не имеет label из инвентарной нумерации 1..72 и не является «2-й свет»
        for n in self.nodes:
            if n['sheet'] == 120:
                self.assertFalse(re.fullmatch(r'\d{1,2}(\.\d+)?', n['label']), n['id'])
                self.assertNotIn('свет', n['label'].lower())

    # ---------------- лист 123: 6xxю ----------------
    def test_123_rooms(self):
        r = [n for n in self.nodes if n['sheet'] == 123]
        self.assertGreaterEqual(len(r), 27)
        labels = [n['label'] for n in r]
        self.assertIn('600а.1ю', labels)
        self.assertIn('600ю', labels)
        self.assertIn('618.1ю', labels)
        self.assertIn('623ю', labels)
        for n in r:
            self.assertEqual(n['kind'], 'room', n['id'])
            self.assertEqual(n.get('access'), 'plan', n['id'])
            self.assertEqual(n['building'], 22, n['id'])
            self.assertRegex(n['label'], r'^6\d\d', n['id'])  # 6xxю / 600а.1ю
            self.assertTrue(n['label'].endswith('ю'), n['id'])
            self.assertIn(f'ауд. {n["label"]}', n['aliases'])
        # «2-й свет» — не помещение
        self.assertFalse(any('свет' in l.lower() for l in labels))

    # ---------------- 108/124/125: отдельные маркеры ----------------
    def test_separate_markers_108_124_125(self):
        for sh, b, sample in ((108, 21, '188.а3'), (124, 22, '101.а1ю'), (125, 22, '232ю')):
            ms = [n for n in self.nodes if n['sheet'] == sh and not n.get('uncertain')]
            self.assertTrue(ms, f'нет маркеров листа {sh}')
            self.assertIn(sample, [n['label'] for n in ms], f'лист {sh}: нет {sample}')
            for n in ms:
                self.assertEqual(n.get('access'), 'plan')
                self.assertEqual(n['building'], b)
                self.assertIn(n['kind'], ('room', 'poi'))
        # 125: отдельный серый маркер мелкого кластера
        self.assertTrue(any(n['sheet'] == 125 and n.get('uncertain') for n in self.nodes))

    # ---------------- доказательства и источники ----------------
    def test_sources_and_confidence(self):
        for n in self.nodes:
            if n.get('uncertain'):
                self.assertEqual(n['confidence'], 'low', n['id'])
            else:
                self.assertIn(n['confidence'], ('medium', 'high'), n['id'])
                self.assertTrue(n['source'].startswith(('sheet:', 'public-scheme:')), n['id'])

    def test_no_inferred_labels_without_proof(self):
        # inferred:true ставится только с обоснованием; в этой версии надёжных inferred-меток нет
        for n in self.nodes:
            if n.get('inferred'):
                self.assertTrue(n.get('justification'), f'{n["id"]}: inferred без обоснования')

    # ---------------- артефакты для проверки ----------------
    def test_qa_overlay_present(self):
        for sh in sorted({n['sheet'] for n in self.nodes}):
            p = os.path.join(QA, f'overlay_{sh}.jpg')
            self.assertTrue(os.path.exists(p) and os.path.getsize(p) > 5000, p)
        self.assertTrue(os.path.exists(os.path.join(QA, 'overlay_all.jpg')))
        self.assertTrue(os.path.exists(os.path.join(QA, 'REPORT.md')))


if __name__ == '__main__':
    unittest.main(verbosity=2)
