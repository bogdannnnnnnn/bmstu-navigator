#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Контрактные тесты слоя upper (navigator/public/network/upper.json).

Проверяем корректурный лист 120 от 19.12.2026 и контракт .studio/nav-ref/p2/contract.md (п.6):
  * формат {nodes, edges, patches, removeEdges}; слой только узлы: edges=[], patches=[],
    removeEdges=[], все рёбра листа 120 строит links;
  * лист 120 (building 22, floor 3) — ровно 43 именованные комнаты kind:"room", access:"door":
      8 бывших floorOnly-ID из расписания ЛКС: l:22:300аю, l:22:306ю, l:22:309ю, l:22:329ю,
        l:22:330аю (подпись 330юа), l:22:331ю, l:22:333ю, l:22:335ю;
      poi:120:339ю — теперь настоящая комната 339ю (алиас «Студенческий совет»);
      p:120:cafe (Столовая), p:120:wc (Ж) и остальные p:120:<имя>;
    старые серые u:120:* и POI-ориентир удалены, инвентарные числа не стали подписями;
  * point — точный центр открытого проёма (среднее концов отрезка из doors public/interiors/120.json;
    у Столовой — открытый вход [423,2928]); center — центр полигона комнаты из interiors/120.json
    (связь по name, запасная по старому nodeId u:120:N); без дублей;
  * точки соответствуют порогам корректурного листа (таблица 120.md, допуск 3 px);
  * сверка сохранённых в upper.json center/point с ФИНАЛЬНЫМ public/interiors/120.json:
    если 43 names ещё не готовы — фатальная ошибка (не skip); build_upper.build() воспроизводит
    upper.json, center/point строго из interiors;
  * синтетическая фикстура (43 комнаты + 42 двери) проверяет генератор, приоритет name и
    запасную связь по u:120:N;
  * недоступность БТИ (нет interiors/120.json, нет rooms/doors, нет комнаты/двери) — явные ошибки,
    без выдуманных координат;
  * лист 123: 27 подписей 6xxю без «2-й свет»; листы 108/124/125 — отдельные маркеры;
    105/107/110/117/87 — только аудит (узлов нет).
"""
import copy
import json
import math
import os
import re
import sys
import tempfile
import unittest

NAV = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
NET = os.path.join(NAV, 'public', 'network', 'upper.json')
IDX = os.path.join(NAV, 'public', 'atlas', 'index.json')
INTERIORS_120 = os.path.join(NAV, 'public', 'interiors', '120.json')
TOOLS = os.path.join(NAV, 'tools', 'network', 'upper')
sys.path.insert(0, TOOLS)
import build_upper as bu  # noqa: E402

ALLOWED_SHEETS = {120, 123, 108, 124, 125}
AUDIT_ONLY_SHEETS = {105, 107, 110, 117, 87}
UNCERTAIN_LABEL = 'Номер не подтверждён'

EXPECT_IDS_120 = {
    'l:22:300аю', 'l:22:306ю', 'l:22:309ю', 'l:22:329ю', 'l:22:330аю', 'l:22:331ю', 'l:22:333ю', 'l:22:335ю',
    'poi:120:339ю',
    'p:120:300ю', 'p:120:302ю', 'p:120:304ю', 'p:120:308ю', 'p:120:310ю', 'p:120:312ю', 'p:120:316ю',
    'p:120:301ю', 'p:120:303ю', 'p:120:303аю', 'p:120:305ю', 'p:120:307ю', 'p:120:311ю',
    'p:120:313ю', 'p:120:315ю', 'p:120:317ю', 'p:120:319ю', 'p:120:321ю', 'p:120:323ю',
    'p:120:318ю', 'p:120:320ю', 'p:120:320.1ю', 'p:120:328ю', 'p:120:330ю', 'p:120:336ю',
    'p:120:325ю', 'p:120:325юв', 'p:120:327ю', 'p:120:337ю', 'p:120:339аю', 'p:120:345',
    'p:120:cafe', 'p:120:wc', 'p:120:313юа',
}


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def synthetic_interiors():
    """Синтетическая геометрия: 43 комнаты (name + старый nodeId u:120:N) и 42 двери в порогах."""
    rooms = []
    for i, spec in enumerate(bu.ROOM_120_SPECS):
        cx, cy = 1000.25 + i * 13.5, 1500.75 + i * 7.25
        rooms.append({
            'nodeId': f'u:120:{spec["old"]}',
            'name': spec['name'],
            'center': [cx, cy],
            'polygon': [[cx - 10, cy - 10], [cx + 10, cy - 10], [cx + 10, cy + 10], [cx - 10, cy + 10]],
        })
    doors = []
    for spec in bu.ROOM_120_SPECS:
        if 'open_point' in spec:
            continue
        px, py = spec['probe']
        doors.append([px - 20.0, py, px + 20.0, py])
    return {'rooms': rooms, 'doors': doors, 'path': '<synthetic>'}


def write_tmp_json(obj):
    fd, path = tempfile.mkstemp(suffix='.json', prefix='interiors120_upper_test_')
    os.close(fd)
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(obj, f, ensure_ascii=False)
    return path


class UpperLayerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = load(NET)
        cls.nodes = cls.doc['nodes']
        cls.by_id = {n['id']: n for n in cls.nodes}
        cls.sheet120 = [n for n in cls.nodes if n['sheet'] == 120]
        idx = load(IDX)
        cls.sizes = {}
        for b in idx['buildings']:
            for l in b['levels']:
                cls.sizes[l['id']] = (l['w'], l['h'])
        # Финальная геометрия листа 120 из public/interiors/120.json (обязательна, без skip).
        cls.interiors = bu.load_interiors_120(INTERIORS_120)

    # ---------------- базовая структура ----------------
    def test_layer_shape(self):
        for key in ('nodes', 'edges', 'patches', 'removeEdges'):
            self.assertIn(key, self.doc, key)
        self.assertIsInstance(self.doc['nodes'], list)
        self.assertEqual(self.doc['edges'], [], 'upper не добавляет рёбер — все рёбра строит links')
        self.assertEqual(self.doc['patches'], [])
        self.assertEqual(self.doc['removeEdges'], [])
        self.assertEqual(len(self.by_id), len(self.nodes), 'дубли id')
        self.assertEqual(len(self.nodes), 43 + 27 + 21 + 9 + 3, '43 комнаты 120 + остальные листы')

    def test_no_duplicate_or_foreign_ids(self):
        for n in self.nodes:
            self.assertNotIn(' ', n['id'])
            self.assertTrue(re.match(r'^(?:(?:l|poi|u|p):\d+:)', n['id']), n['id'])
        base_ids = set()
        for name in ('guk', 'tower', 'other', 'ulk', 'street'):
            p = os.path.join(NAV, 'public', 'network', f'{name}.json')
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
            self.assertIsInstance(n['building'], int)
            self.assertIn(n['kind'], ('room', 'poi'))
            self.assertTrue(n.get('source'), f'{n["id"]}: нет source')
            self.assertIn(n.get('confidence'), ('low', 'medium', 'high'), f'{n["id"]}: confidence')
            if sh != 120:
                self.assertEqual(n.get('access'), 'plan', f'{n["id"]}: вне 120 только access:"plan"')
                self.assertEqual(n['point'], n['center'], f'{n["id"]}: plan-точка = центр')
                self.assertNotIn('overlay', (str(n.get('note', '')) + n['source'] + str(n.get('label', ''))).lower(), n['id'])

    # ---------------- лист 120: 43 комнаты ----------------
    def test_sheet120_exact_43_ids_and_names(self):
        r = self.sheet120
        self.assertEqual(len(r), 43, 'на листе 120 ровно 43 именованные комнаты')
        self.assertEqual({n['id'] for n in r}, EXPECT_IDS_120, 'ID точно по контракту')
        self.assertEqual({n['id'] for n in r}, bu._expected_ids(), 'ID совпадают со спецификацией генератора')
        expect_names = {s['name'] for s in bu.ROOM_120_SPECS}
        self.assertEqual({n['label'] for n in r}, expect_names, 'подписи ровно из корректурного листа')
        self.assertEqual(len({n['label'] for n in r}), 43, 'подписи уникальны')
        self.assertEqual(len({(n['center'][0], n['center'][1]) for n in r}), 43, 'center не дублируются')
        self.assertEqual(len({(n['point'][0], n['point'][1]) for n in r}), 43, 'пороги не дублируются')
        for n in r:
            self.assertEqual(n['kind'], 'room', n['id'])
            self.assertEqual(n['access'], 'door', n['id'])
            self.assertEqual(n['building'], 22, n['id'])
            self.assertEqual(n['floor'], 3, n['id'])
            self.assertNotEqual(n['point'], n['center'], f'{n["id"]}: порог и центр комнаты — разные точки')
            if n['label'] not in ('Столовая', 'Ж'):
                self.assertTrue(re.search(r'\d', n['label']), n['id'])
            self.assertFalse(re.fullmatch(r'\d{1,2}(\.\d+)?', n['label']), f'{n["id"]}: инвентарный номер')
            self.assertNotIn('свет', n['label'].lower())
            self.assertTrue(n.get('aliases'), f'{n["id"]}: aliases')
        # старые серые маркеры и POI-ориентир удалены из upper
        self.assertFalse(any(re.fullmatch(r'u:120:\d+', n['id']) for n in self.nodes))
        self.assertFalse(any(n.get('uncertain') for n in self.sheet120))
        self.assertFalse(any(n['label'] == UNCERTAIN_LABEL for n in self.sheet120))
        self.assertFalse(any(n['sheet'] == 120 and n['kind'] == 'poi' for n in self.nodes))
        # 300а.2ю — не комната листа 120 (строго только этаж в letters)
        self.assertNotIn('l:22:300а.2ю', self.by_id)
        self.assertFalse(any(n['label'] == '300а.2ю' for n in self.sheet120))

    def test_sheet120_labels_ids_aliases(self):
        b = self.by_id
        # 8 бывших floorOnly-ID из расписания
        for rid, label in [
            ('l:22:300аю', '300аю'), ('l:22:306ю', '306ю'), ('l:22:309ю', '309ю'),
            ('l:22:329ю', '329ю'), ('l:22:330аю', '330юа'), ('l:22:331ю', '331ю'),
            ('l:22:333ю', '333ю'), ('l:22:335ю', '335ю'),
        ]:
            n = b[rid]
            self.assertEqual(n['label'], label, rid)
            self.assertIn(f'ауд. {label}', n['aliases'], rid)
        # 330юа — подпись плана, 330аю — вариант написания из ЛКС для той же комнаты
        self.assertEqual(b['l:22:330аю']['label'], '330юа')
        for a in ('330аю', 'ауд. 330юа', 'ауд. 330аю'):
            self.assertIn(a, b['l:22:330аю']['aliases'], a)
        self.assertFalse(any(n['label'] == '330аю' for n in self.sheet120), '330аю — не вторая комната')
        # 339ю — комната с прежним id poi:120:339ю
        n339 = b['poi:120:339ю']
        self.assertEqual(n339['label'], '339ю')
        self.assertIn('ауд. 339ю', n339['aliases'])
        self.assertIn('Студенческий совет', n339['aliases'])
        self.assertIn('64b94b0caf42c', n339['source'])
        self.assertIn('3 этаж', n339['source'])
        # Столовая и Ж — выбираемые цели kind:room
        cafe = b['p:120:cafe']
        self.assertEqual(cafe['label'], 'Столовая')
        self.assertEqual(cafe['point'], [423, 2928], 'открытый вход Столовой')
        self.assertIn('столовая южного крыла', cafe['aliases'])
        wc = b['p:120:wc']
        self.assertEqual(wc['label'], 'Ж')
        for a in ('женский туалет', 'санузел Ж'):
            self.assertIn(a, wc['aliases'], a)
        # остальные p:120:<имя>
        for name in ['300ю', '302ю', '304ю', '308ю', '310ю', '312ю', '316ю', '301ю', '303ю', '303аю',
                     '305ю', '307ю', '311ю', '313ю', '315ю', '317ю', '319ю', '321ю', '323ю', '318ю',
                     '320ю', '320.1ю', '328ю', '330ю', '336ю', '325ю', '327ю', '337ю']:
            nid = f'p:120:{name}'
            self.assertIn(nid, b, nid)
            self.assertEqual(b[nid]['label'], name, nid)
            self.assertIn(f'ауд. {name}', b[nid]['aliases'], nid)
        # алиасы-варианты написания и читальный зал
        for nid, a in [('p:120:313юа', '313аю'), ('p:120:325юв', '325вю'), ('p:120:339аю', '339юа')]:
            self.assertEqual(b[nid]['label'], nid.split(':', 2)[2])
            self.assertIn(a, b[nid]['aliases'], (nid, a))
        n345 = b['p:120:345']
        self.assertEqual(n345['label'], '345', 'сама подпись строго 345')
        for a in ('читальный зал', '345 ГУК', '345ю'):
            self.assertIn(a, n345['aliases'], a)
        self.assertNotIn('345э', n345['aliases'])
        # обязательный общий алиас «ауд. …» у номерных, кроме Столовой/Ж
        for n in self.sheet120:
            if n['label'] in ('Столовая', 'Ж'):
                continue
            self.assertIn(f'ауд. {n["label"]}', n['aliases'], n['id'])
        # никаких приватных артефактов/путей в текстах узлов
        for n in self.sheet120:
            blob = ' '.join([n.get('source', ''), n.get('note', ''), n['label']] + n['aliases']).lower()
            self.assertNotIn('.studio', blob, n['id'])
            self.assertNotIn('overlay', blob, n['id'])
            self.assertEqual(n['confidence'], 'high', n['id'])

    def test_sheet120_points_match_contract_thresholds(self):
        """Пороги совпадают с таблицей 120.md (допуск 3 px; у Столовой — ровно [423,2928])."""
        by_id = self.by_id
        for spec in bu.ROOM_120_SPECS:
            n = by_id[bu.room_120_id(spec)]
            if 'open_point' in spec:
                self.assertEqual(n['point'], [423, 2928], n['id'])
                continue
            px, py = spec['probe']
            d = math.hypot(n['point'][0] - px, n['point'][1] - py)
            self.assertLessEqual(d, 3.0, f'{n["id"]}: порог {n["point"]} далёк от {spec["probe"]} ({d:.2f} px)')

    def test_sheet120_geometry_matches_final_interiors(self):
        interiors = self.interiors
        missing = bu.missing_named_rooms_120(interiors)
        if missing:
            self.fail(
                'ФИНАЛЬНЫЕ ДАННЫЕ НЕ ГОТОВЫ: в public/interiors/120.json нет 43 финальных names; '
                'отсутствуют: ' + ', '.join(missing))
        by_name = {}
        for r in interiors['rooms']:
            if r['name']:
                self.assertNotIn(r['name'], by_name, f'дубль name «{r["name"]}» в interiors/120.json')
                by_name[r['name']] = r
        # center/point сверяем с реальными полигонами и дверями, а не с табличными округлениями
        for spec in bu.ROOM_120_SPECS:
            n = self.by_id[bu.room_120_id(spec)]
            room = by_name[spec['name']]
            self.assertEqual(n['center'], room['center'], f'{n["id"]}: center != полигон «{spec["name"]}»')
            self.assertTrue(bu.point_in_polygon(n['center'], room['polygon']), f'{n["id"]}: center вне polygon')
            if 'open_point' in spec:
                self.assertEqual(n['point'], [423, 2928], n['id'])
            else:
                idx, mid, _ = bu.match_door_120(interiors['doors'], spec['probe'])
                self.assertEqual(n['point'], mid, f'{n["id"]}: point != точное среднее концов двери')
            self.assertNotEqual(n['point'], n['center'], n['id'])
        # генератор воспроизводит сохранённый upper.json и проходит строгую валидацию
        built = bu.build(INTERIORS_120, interiors=interiors)
        self.assertEqual(built, self.doc, 'build_upper.build() != upper.json — пересоберите build_upper.py')
        bu.validate(built, interiors)

    def test_other_sheets_unchanged(self):
        sheets = {}
        for n in self.nodes:
            sheets.setdefault(n['sheet'], []).append(n)
        labels123 = [n['label'] for n in sheets[123]]
        self.assertEqual(len(labels123), 27)
        self.assertTrue(all(l.startswith('6') and l.endswith('ю') for l in labels123))
        self.assertFalse(any('свет' in l.lower() for l in labels123))
        for n in sheets[123]:
            self.assertEqual(n['kind'], 'room')
            self.assertEqual(n['building'], 22)
            self.assertEqual(n['access'], 'plan')
        self.assertEqual(len(sheets[108]), 21)
        self.assertEqual(len(sheets[124]), 9)
        self.assertEqual(len(sheets[125]), 3)
        # uncertain остался только на 125
        unc = [n for n in self.nodes if n.get('uncertain')]
        self.assertEqual([n['id'] for n in unc], ['u:125:1'])
        self.assertEqual(unc[0]['label'], UNCERTAIN_LABEL)
        self.assertEqual(unc[0]['kind'], 'poi')
        self.assertFalse(unc[0].get('aliases'))
        # у остальных подтверждённых меток есть алиасы и source/confidence
        for n in self.nodes:
            if n.get('uncertain'):
                continue
            self.assertTrue(n.get('aliases'), n['id'])
            self.assertTrue(n['source'], n['id'])
            self.assertIn(n['confidence'], ('medium', 'high'), n['id'])
        self.assertIn('sheet:123', sheets[123][0]['source'])
        self.assertIn('sheet:108', sheets[108][0]['source'])
        self.assertIn('sheet:124', sheets[124][0]['source'])
        self.assertIn('sheet:125', sheets[125][0]['source'])

    # ---------------- генератор на синтетической фикстуре ----------------
    def test_builder_synthetic_name_priority_and_old_u_fallback(self):
        fake = synthetic_interiors()
        # 1) name — основная связь: старая комната с тем же u:120:3, но без name не перебивает named-комнату
        stale_center = [7.5, 8.5]
        fake['rooms'].insert(0, {
            'nodeId': 'u:120:3', 'name': '', 'center': stale_center,
            'polygon': [[0, 0], [20, 0], [20, 20], [0, 20]],
        })
        doc = bu.build(interiors=fake)
        bu.validate(doc, fake)
        by_id = {n['id']: n for n in doc['nodes']}
        self.assertEqual(len([n for n in doc['nodes'] if n['sheet'] == 120]), 43)
        spec3 = next(s for s in bu.ROOM_120_SPECS if s['name'] == '300аю')
        named = next(r for r in fake['rooms'] if r['name'] == '300аю')
        self.assertEqual(by_id['l:22:300аю']['center'], named['center'])
        self.assertNotEqual(by_id['l:22:300аю']['center'], stale_center, 'name важнее старого nodeId')
        # 2) запасная связь по старому u:120:N, если name ещё пуст
        fake2 = synthetic_interiors()
        room6 = next(r for r in fake2['rooms'] if r['nodeId'] == 'u:120:6')
        room6['name'] = ''
        doc2 = bu.build(interiors=fake2)
        bu.validate(doc2, fake2)
        n300 = next(n for n in doc2['nodes'] if n['id'] == 'p:120:300ю')
        self.assertEqual(n300['center'], room6['center'])
        # 3) порог — точное среднее концов двери (не округлённый probe)
        fake3 = synthetic_interiors()
        door0 = fake3['doors'][0]
        door0[0] -= 0.25
        door0[2] += 0.75
        doc3 = bu.build(interiors=fake3)
        n0 = next(n for n in doc3['nodes'] if n['id'] == 'l:22:300аю')
        self.assertEqual(n0['point'], [(door0[0] + door0[2]) / 2.0, (door0[1] + door0[3]) / 2.0])
        # 4) остальные листы не зависят от фикстуры
        self.assertEqual([n for n in doc['nodes'] if n['sheet'] != 120],
                         [n for n in self.doc['nodes'] if n['sheet'] != 120])

    # ---------------- недоступность БТИ / ошибки данных ----------------
    def test_bti_missing_file_is_explicit_error(self):
        with self.assertRaises(FileNotFoundError) as cm:
            bu.load_interiors_120('/nonexistent/bti/interiors-120.json')
        self.assertIn('БТИ', str(cm.exception))
        with self.assertRaises(FileNotFoundError):
            bu.build('/nonexistent/bti/interiors-120.json')

    def test_bti_missing_rooms_or_doors_is_explicit_error(self):
        path = write_tmp_json({'id': 120, 'w': 4096, 'h': 3512, 'doors': []})
        try:
            with self.assertRaises(ValueError) as cm:
                bu.load_interiors_120(path)
            self.assertIn('rooms', str(cm.exception))
        finally:
            os.unlink(path)
        fake = synthetic_interiors()
        del fake['doors']
        path = write_tmp_json({'id': 120, 'rooms': fake['rooms']})
        try:
            with self.assertRaises(ValueError) as cm:
                bu.load_interiors_120(path)
            self.assertIn('doors', str(cm.exception))
        finally:
            os.unlink(path)

    def test_bti_missing_room_or_door_near_threshold_is_error(self):
        fake = synthetic_interiors()
        fake['rooms'] = [r for r in fake['rooms'] if r['name'] != '339аю']
        with self.assertRaises(ValueError) as cm:
            bu.build(interiors=fake)
        msg = str(cm.exception)
        self.assertIn('339аю', msg)
        self.assertIn('u:120:58', msg, 'в ошибке виден и старый ключ для связи')
        # нет двери рядом с порогом → ошибка, точка не выдумывается
        fake2 = synthetic_interiors()
        fake2['doors'] = [d for i, d in enumerate(fake2['doors']) if i != 0]
        with self.assertRaises(ValueError) as cm:
            bu.build(interiors=fake2)
        self.assertIn('двер', str(cm.exception).lower())
        self.assertIn('300аю', str(cm.exception))
        # битый center/polygon
        bad = synthetic_interiors()
        bad['rooms'][0]['center'] = [1]
        bad_path = write_tmp_json({'rooms': bad['rooms'], 'doors': bad['doors']})
        try:
            with self.assertRaises(ValueError):
                bu.load_interiors_120(bad_path)
        finally:
            os.unlink(bad_path)

    def test_validate_rejects_broken_doc(self):
        fake = synthetic_interiors()
        good = bu.build(interiors=fake)
        bu.validate(good, fake)
        # подмена точки → ошибка
        broken = copy.deepcopy(good)
        n = next(x for x in broken['nodes'] if x['id'] == 'l:22:300аю')
        n['point'] = [0, 0]
        with self.assertRaises(AssertionError):
            bu.validate(broken, fake)
        # подмена центра → ошибка
        broken = copy.deepcopy(good)
        n = next(x for x in broken['nodes'] if x['id'] == 'l:22:300аю')
        n['center'] = [1.0, 2.0]
        with self.assertRaises(AssertionError):
            bu.validate(broken, fake)
        # дубль id → ошибка
        broken = copy.deepcopy(good)
        broken['nodes'].append(copy.deepcopy(broken['nodes'][0]))
        with self.assertRaises(AssertionError):
            bu.validate(broken, fake)
        # ребро в upper запрещено
        broken = copy.deepcopy(good)
        broken['edges'].append({'a': 'l:22:300аю', 'b': 'l:22:306ю', 'kind': 'walk'})
        with self.assertRaises(AssertionError):
            bu.validate(broken, fake)
        # старый uncertain на 120 запрещён
        broken = copy.deepcopy(good)
        broken['nodes'].append({'id': 'u:120:1', 'sheet': 120, 'point': [1, 1], 'center': [1, 1],
                                'kind': 'poi', 'label': UNCERTAIN_LABEL, 'uncertain': True, 'aliases': [],
                                'building': 22, 'access': 'door', 'source': 'x', 'confidence': 'low'})
        with self.assertRaises(AssertionError):
            bu.validate(broken, fake)


if __name__ == '__main__':
    unittest.main(verbosity=2)
