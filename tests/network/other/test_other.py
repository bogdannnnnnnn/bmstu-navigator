#!/usr/bin/env python3
"""Общие проверки группы `other` (политика выпуска + собранный other.json).

Запуск из корня проекта (можно до финальной сборки — проверяется сборка в памяти):
  .studio/atlas/venv/bin/python -m unittest discover -s navigator/tests/network/other -p 'test_other.py' -v
После финальной сборки (дополнительно сверяет public/network/other.json со сборкой и overlay):
  OTHER_FINAL=1 .studio/atlas/venv/bin/python -m unittest discover -s navigator/tests/network/other -p 'test_other.py' -v

Политика (см. build.py):
  * обычные номера: aliases ['ауд. X'] (+ 'Xэ/Xм/Xбм/Xк/Xх' для чисто цифровых номеров известных корпусов);
  * плановые обозначения (b47, b38; b39 кроме явных Л/С; низкие 1…9/001…016 в b10): notation:'sheet',
    без aliases «ауд.» и синтетических суффиксов;
  * b45 (неподтверждённые восьмиугольники) — таблица сохраняется, узлы в other.json НЕ выпускаются.
Незавершённые/пустые таблицы других групп (например, b07_upper до заполнения) не считаются ошибкой.
"""
import glob
import importlib.util
import json
import os
import re
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
NAV = os.path.join(ROOT, 'navigator')
NET_JSON = os.path.join(NAV, 'public', 'network', 'other.json')
ATLAS = os.path.join(NAV, 'public', 'atlas')
OVERLAYS = os.path.join(ROOT, '.studio', 'qa', 'navigator', 'net', 'other', 'overlays')
REPORT = os.path.join(ROOT, '.studio', 'qa', 'navigator', 'net', 'other', 'POLICY_REPORT.md')
NET_DIR = os.path.join(NAV, 'public', 'network')
APP_JS = os.path.join(NAV, 'public', 'js', 'app.js')
BUILD_PY = os.path.join(NAV, 'tools', 'network', 'other', 'build.py')
DATA_DIR = os.path.join(NAV, 'tools', 'network', 'other', 'data')

ALLOWED_KINDS = {'room', 'junction', 'stairs', 'lift', 'entrance', 'poi', 'building'}
EXCLUDED_ALWAYS = {6, 9, 19, 20, 21, 22}      # архив и ГУК/УЛК — не наша группа
POLICY_EXCLUDED = {45}                         # b45: не выпускать до доп. доказательств
STREET_EXTERNALS = {'b:12', 'b:7', 'b:28', 'b:45', 'b:47'}
SUFFIX_CODE = {12: 'э', 7: 'м', 28: 'бм', 29: 'к', 38: 'х'}
NUMERIC_RE = re.compile(r'^\d+(?:\.\d+)*$')
PREFIX_NORMAL_RE = re.compile(r'^[ЛС]\d')
LOW_AUX_RE = re.compile(r'^0*\d{1,2}(?:\.\d+)*$')
PLAN_CODE_RE = re.compile(r'^[А-Яа-яA-Za-z]?\d+-\d+(?:\.\d+)*$')
PLAN_CODE_BUILDINGS = {3, 4, 13}
B45_SHEETS = {220, 221, 222, 223, 224, 225}


def load_index():
    with open(os.path.join(ATLAS, 'index.json'), encoding='utf-8') as f:
        idx = json.load(f)
    meta = {}
    for b in idx['buildings']:
        for l in b['levels']:
            meta[l['id']] = {'building': b['id'], 'w': l['w'], 'h': l['h'], 'label': l['label']}
    return meta


def load_build_module():
    spec = importlib.util.spec_from_file_location('other_build', BUILD_PY)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class TablesAndPolicyTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.mod = load_build_module()
        cls.meta = load_index()
        cls.sheets = cls.mod.load_sheets()
        cls.doc = cls.mod.build(cls.sheets)
        cls.excluded = cls.mod.collect_excluded(cls.sheets)
        cls.normal, cls.sheet_notes, _ = cls.mod.policy_stats(cls.sheets, cls.doc)
        cls.nodes = cls.doc['nodes']
        cls.edges = cls.doc['edges']
        cls.by_id = {n['id']: n for n in cls.nodes}
        cls.rooms = [n for n in cls.nodes if n.get('kind') == 'room']
        cls.src_sheets = {}
        for s in cls.sheets:
            cls.src_sheets.setdefault(s['_src'], []).extend(s.get('rooms', []) or [])

    # ---------- таблицы ----------
    def test_all_b_files_auto_loaded_without_skips(self):
        files = sorted(glob.glob(os.path.join(DATA_DIR, 'b*.py')))
        self.assertTrue(files, 'нет таблиц data/b*.py')
        names_on_disk = {os.path.basename(p)[:-3] for p in files}
        names_loaded = {s['_src'] for s in self.sheets}
        self.assertEqual(names_loaded, names_on_disk,
                         f'загружены не все data/b*.py: пропущены {sorted(names_on_disk - names_loaded)}')
        self.assertEqual(self.mod.LOAD_ISSUES, [],
                         f'load_sheets зафиксировал пропуски/ошибки: {self.mod.LOAD_ISSUES}')
        # ни один лист из SHEETS не потерян при загрузке
        total_raw = 0
        for path in files:
            name = os.path.basename(path)[:-3]
            spec = importlib.util.spec_from_file_location('chk_' + name, path)
            m = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(m)
            raw = list(getattr(m, 'SHEETS', []) or [])
            self.assertTrue(raw, f'{name}: пустой SHEETS')
            total_raw += len(raw)
            loaded = [s for s in self.sheets if s['_src'] == name]
            self.assertEqual([s['sheet'] for s in loaded], [int(s['sheet']) for s in raw],
                             f'{name}: загруженные листы не совпадают с таблицей')
        self.assertEqual(len(self.sheets), total_raw, 'часть листов потеряна при загрузке')
        # b07_upper.py обязательно подхвачен автоматически (листы 27, 26, 25, 24)
        self.assertIn('b07_upper', names_loaded, 'b07_upper.py не попал в автоматический выбор')
        b07u = {s['sheet'] for s in self.sheets if s['_src'] == 'b07_upper'}
        self.assertEqual(b07u, {27, 26, 25, 24}, f'b07_upper: листы {sorted(b07u)}')
        # в финальном режиме верхние этажи М уже должны быть заполнены
        if os.environ.get('OTHER_FINAL') == '1':
            rooms = sum(len(s.get('rooms', []) or []) for s in self.sheets if s['_src'] == 'b07_upper')
            self.assertGreater(rooms, 0, 'финальный режим: b07_upper.py ещё без комнат')

    def test_tables_basic_shape_and_excluded_table_preserved(self):
        self.assertTrue(any(s['_src'] == 'b07' for s in self.sheets), 'нет таблицы b07 (М)')
        self.assertTrue(any(s['_src'] == 'b12' for s in self.sheets), 'нет таблицы b12 (Э)')
        for s in self.sheets:
            with self.subTest(src=s['_src'], sheet=s['sheet']):
                self.assertIn(s['sheet'], self.meta)
                self.assertEqual(s['building'], self.meta[s['sheet']]['building'])
                self.assertIsInstance(s['floor'], str)
                for rec in s.get('rooms', []) or []:
                    self.assertGreaterEqual(len(rec), 3, f'битая запись комнаты: {rec}')
                    self.assertIsInstance(rec[0], str)
                    if len(rec) > 3 and rec[3] is not None:
                        self.assertEqual(len(rec[3]), 2, f'порог должен быть (x,y): {rec}')
                        self.assertIsNotNone(rec[4] if len(rec) > 4 else None,
                                             f'у комнаты с порогом {rec[0]} не указан узел коридора')
        # таблица разработчика b45 сохранена целиком, но в public-сборку не попадает
        self.assertIn('b45', self.src_sheets, 'таблица b45 должна сохраняться в data/')
        b45_table = sorted(f"p:{s['sheet']}:{r[0]}" for s in self.sheets if s['_src'] == 'b45'
                           for r in (s.get('rooms', []) or []))
        self.assertGreaterEqual(len(b45_table), 80, 'таблица b45 внезапно опустела — проверьте data/b45.py')
        b45_excl = sorted(e['id'] for e in self.excluded if e['building'] == 45)
        self.assertEqual(b45_excl, b45_table, 'исключённые b45 должны совпадать с таблицей b45')

    # ---------- b45 исключён ----------
    def test_b45_not_published(self):
        self.assertIn(45, self.mod.EXCLUDED_BUILDINGS)
        bad = [n['id'] for n in self.nodes if n.get('building') == 45]
        self.assertFalse(bad, f'b45 не должен выпускаться в other.json: {bad[:5]}')
        for sh in (220, 221, 222, 223, 224, 225):
            self.assertFalse([n['id'] for n in self.nodes if n.get('sheet') == sh],
                             f'лист {sh} (b45) не должен иметь узлов в other.json')
        for e in self.edges:
            self.assertFalse(e['a'].split(':')[1] in {'220', '221', '222', '223', '224', '225'}
                             if e['a'].startswith(('p:', 'j:', 's:', 'e:', 'l:')) else False,
                             f'ребро из b45 не должно выпускаться: {e}')
        self.assertTrue(all('45' == str(e['building']) for e in self.excluded if e['building'] == 45))

    # ---------- notation:'sheet' ----------
    def test_sheet_notation_policy(self):
        rooms_by_b = {}
        for n in self.rooms:
            rooms_by_b.setdefault(n['building'], []).append(n)

        def check_sheet_nodes(b):
            for n in rooms_by_b.get(b, []):
                with self.subTest(nid=n['id']):
                    self.assertEqual(n.get('notation'), 'sheet', f'{n["id"]}: ожидалось notation:"sheet"')
                    al = n.get('aliases')
                    self.assertFalse(al, f'{n["id"]}: у notation:"sheet" не должно быть aliases ({al})')
                    if al:
                        for a in al:
                            self.assertNotIn('ауд.', a)
                            self.assertFalse(any(a.endswith(c) and a[:-len(c)].isdigit() for c in SUFFIX_CODE.values()))

        # b47 (B2) и b38 (B1): все плановые обозначения
        for b in (47, 38):
            with self.subTest(building=b):
                self.assertTrue(rooms_by_b.get(b), f'b{b}: нет комнат в таблице?')
                check_sheet_nodes(b)

        # b39: явные Л/С перед цифрами — обычные номера, остальное — sheet
        b39 = rooms_by_b.get(39, [])
        self.assertTrue(b39, 'b39: нет комнат')
        self.assertTrue([n for n in b39 if n.get('notation') != 'sheet'], 'b39: не найдено явных Л/С-номеров')
        self.assertTrue([n for n in b39 if n.get('notation') == 'sheet'], 'b39: не найдено sheet-обозначений')
        for n in b39:
            with self.subTest(nid=n['id']):
                if PREFIX_NORMAL_RE.match(n['label']):
                    self.assertNotEqual(n.get('notation'), 'sheet',
                                        f'{n["id"]}: явный Л/С-номер должен остаться обычным')
                    self.assertEqual(n.get('aliases'), [f'ауд. {n["label"]}'],
                                     f'{n["id"]}: у Л/С-номера алиасы только «ауд. <label>» без суффиксов')
                else:
                    self.assertEqual(n.get('notation'), 'sheet', f'{n["id"]}: ожидалось notation:"sheet"')
                    self.assertFalse(n.get('aliases'), f'{n["id"]}: sheet-узлу не нужны aliases')

        # b10: низкие вспомогательные номера — sheet
        b10 = rooms_by_b.get(10, [])
        self.assertTrue(b10, 'b10: нет комнат')
        for n in b10:
            with self.subTest(nid=n['id']):
                if LOW_AUX_RE.match(n['label']):
                    self.assertEqual(n.get('notation'), 'sheet', f'{n["id"]}: низкий номер b10 → notation:"sheet"')
                    self.assertFalse(n.get('aliases'), f'{n["id"]}: sheet-узлу не нужны aliases')
                else:
                    self.assertNotEqual(n.get('notation'), 'sheet')

        # b3, b4, b13: записи вида '19-23', '20-2', 'а20-1', '33-1' — обозначения плана, НЕ «ауд.»
        # и НЕ номера с корпусным суффиксом (дефис — не буква корпуса) → notation:'sheet' без aliases.
        for b in sorted(PLAN_CODE_BUILDINGS):
            rooms = rooms_by_b.get(b, [])
            with self.subTest(building=b):
                self.assertTrue(rooms, f'b{b}: нет комнат (таблица изменилась?)')
                for n in rooms:
                    if PLAN_CODE_RE.match(n['label']):
                        self.assertEqual(n.get('notation'), 'sheet',
                                         f'{n["id"]}: плановый индекс вида {n["label"]} → notation:"sheet"')
                        self.assertFalse(n.get('aliases'), f'{n["id"]}: sheet-обозначению не нужны aliases')
                        self.assertNotIn('ауд.', ' '.join(n.get('aliases') or []))
                    else:
                        self.assertNotEqual(n.get('notation'), 'sheet')

        # общий инвариант: notation:'sheet' не бывает у корпусов вне политики sheet
        allowed_sheet = {47, 38, 39, 10} | PLAN_CODE_BUILDINGS
        sheet_buildings = {n['building'] for n in self.rooms if n.get('notation') == 'sheet'}
        self.assertTrue(sheet_buildings.issubset(allowed_sheet),
                        f'notation:"sheet" у неожиданных корпусов: {sorted(sheet_buildings - allowed_sheet)}')
        # и наоборот: у этих корпусов notation:'sheet' реально присутствует
        for b in sorted(allowed_sheet):
            self.assertIn(b, sheet_buildings, f'b{b}: ожидались узлы notation:"sheet"')

    def test_normal_room_aliases_and_uniqueness(self):
        seen = {}
        for n in self.rooms:
            if n.get('notation') == 'sheet':
                continue
            label = n['label']
            b = n['building']
            with self.subTest(nid=n['id']):
                al = n.get('aliases')
                self.assertIsInstance(al, list, 'у обычного номера должен быть список aliases')
                self.assertIn(f'ауд. {label}', al, 'нет базового алиаса «ауд. …»')
                code = SUFFIX_CODE.get(b)
                suffix_alias = f'{label}{code}' if code else None
                if code and NUMERIC_RE.match(label):
                    self.assertIn(suffix_alias, al, f'нет псевдонима {suffix_alias}')
                else:
                    for c in set(SUFFIX_CODE.values()):
                        self.assertNotIn(f'{label}{c}', al,
                                         f'{n["id"]}: суффиксный алиас не к номеру/буквенный номер')
                self.assertEqual(len(al), len(set(al)), 'дубли в aliases')
                self.assertTrue(all(isinstance(a, str) and a.strip() for a in al))
                for a in al:
                    key = (b, a.strip().lower())
                    self.assertNotIn(key, seen, f'алиас {a!r} дублируется: {n["id"]} и {seen.get(key)}')
                    seen[key] = n['id']

    def test_nothing_invented_in_sheet_rooms(self):
        # sheet-обозначение не получает «ауд.» и не превращается в номер с буквой корпуса
        for n in self.rooms:
            if n.get('notation') != 'sheet':
                continue
            with self.subTest(nid=n['id']):
                self.assertNotIn('ауд.', n['id'])
                self.assertFalse(n.get('aliases'))
                self.assertEqual(n['id'], f'p:{n["sheet"]}:{n["label"]}')


class BuiltNetworkTest(unittest.TestCase):
    """Структурная валидация сборки в памяти (build.build(load_sheets()))."""

    @classmethod
    def setUpClass(cls):
        cls.mod = load_build_module()
        cls.meta = load_index()
        cls.sheets = cls.mod.load_sheets()
        cls.doc = cls.mod.build(cls.sheets)
        cls.nodes = cls.doc['nodes']
        cls.edges = cls.doc['edges']
        cls.by_id = {}
        for n in cls.nodes:
            cls.by_id.setdefault(n['id'], []).append(n)
        cls.rooms = [n for n in cls.nodes if n.get('kind') == 'room']

    def test_top_level_schema(self):
        self.assertEqual(set(self.doc.keys()), {'nodes', 'edges'})
        self.assertIsInstance(self.nodes, list)
        self.assertIsInstance(self.edges, list)
        self.assertGreater(len(self.nodes), 0, 'сборка пуста')
        self.assertGreater(len(self.edges), 0, 'сборка без рёбер')

    def test_unique_ids_and_no_spaces(self):
        dup = {k: v for k, v in self.by_id.items() if len(v) > 1}
        self.assertFalse(dup, f'дубли ID: {sorted(dup)[:10]}')
        for n in self.nodes:
            self.assertNotIn(' ', n['id'], f"пробел в ID {n['id']!r}")
            self.assertNotIn('\t', n['id'])
            self.assertNotIn('\n', n['id'])

    def test_nodes_common_fields(self):
        for n in self.nodes:
            nid = n['id']
            with self.subTest(nid=nid):
                self.assertIn(n.get('kind'), ALLOWED_KINDS, f'{nid}: bad kind')
                self.assertIsInstance(n.get('sheet'), int)
                self.assertIn(n['sheet'], self.meta, f'{nid}: лист {n["sheet"]} отсутствует в atlas/index.json')
                m = self.meta[n['sheet']]
                x, y = n['point']
                self.assertIsInstance(x, (int, float))
                self.assertIsInstance(y, (int, float))
                self.assertTrue(0 <= x <= m['w'] and 0 <= y <= m['h'],
                                f'{nid}: point {n["point"]} вне листа {n["sheet"]} ({m["w"]}x{m["h"]})')
                if 'building' in n:
                    self.assertIsInstance(n['building'], int)
                    self.assertEqual(n['building'], m['building'],
                                     f'{nid}: building={n["building"]}, но лист {n["sheet"]} принадлежит {m["building"]}')
                    self.assertNotIn(n['building'], EXCLUDED_ALWAYS,
                                     f'{nid}: здание {n["building"]} исключено для группы other (ГУК/УЛК/архив)')
                    self.assertNotIn(n['building'], POLICY_EXCLUDED,
                                     f'{nid}: здание {n["building"]} исключено политикой (b45)')
                if n.get('kind') == 'room':
                    self.assertIn('building', n)
                if 'center' in n:
                    cx, cy = n['center']
                    self.assertTrue(0 <= cx <= m['w'] and 0 <= cy <= m['h'],
                                    f'{nid}: center {n["center"]} вне листа {n["sheet"]}')
                if 'via' in n:
                    self.assertIsInstance(n['via'], list)

    def test_room_labels_are_numbers_not_areas(self):
        for n in self.rooms:
            label = n.get('label')
            nid = n['id']
            with self.subTest(nid=nid, label=label):
                self.assertIsInstance(label, str)
                self.assertTrue(1 <= len(label) <= 14, f'{nid}: длина label {label!r}')
                self.assertRegex(label, r'^\S+$', f'{nid}: пробел в label {label!r}')
                self.assertNotIn(',', label, f'{nid}: запятая в label {label!r} — похоже на площадь/размер')
                self.assertNotIn(label.lower(), {'wc', 'с/у', '2-й свет', 'второй свет'})
                self.assertEqual(nid, f'p:{n["sheet"]}:{label}',
                                 f'{nid}: ID комнаты должен быть p:<sheet>:<label>')
                self.assertIn('center', n)
                self.assertIn('access', n)
                self.assertIn(n['access'], {'door', 'plan'})

    def test_room_access_rules(self):
        inc = {}
        for i, e in enumerate(self.edges):
            inc.setdefault(e['a'], []).append((i, e))
            inc.setdefault(e['b'], []).append((i, e))
        for n in self.rooms:
            nid = n['id']
            with self.subTest(nid=nid):
                if n['access'] == 'plan':
                    self.assertEqual(n['point'], n['center'], f'{nid}: у plan-комнаты point должен == center')
                    self.assertNotIn(nid, inc, f'{nid}: plan-комната не должна иметь рёбер')
                else:
                    self.assertNotEqual(tuple(n['point']), tuple(n['center']),
                                        f'{nid}: у door-комнаты порог не может совпадать с центром')
                    ed = inc.get(nid, [])
                    self.assertEqual(len(ed), 1, f'{nid}: у door-комнаты должно быть ровно одно ребро, есть {len(ed)}')
                    e = ed[0][1]
                    self.assertEqual(e['kind'], 'walk')
                    other = e['b'] if e['a'] == nid else e['a']
                    self.assertIn(other, self.by_id, f'{nid}: ребро ведёт в несуществующий узел {other}')
                    on = self.by_id[other][0]
                    self.assertNotEqual(on['kind'], 'room', f'{nid}: ребро комнаты должно идти к узлу коридора, не к комнате')
                    self.assertEqual(on['sheet'], n['sheet'], f'{nid}: ребро комнаты уходит на другой лист')

    def test_edges_valid_and_no_duplicates(self):
        seen = set()
        for e in self.edges:
            with self.subTest(a=e.get('a'), b=e.get('b'), kind=e.get('kind')):
                self.assertIn('kind', e)
                self.assertIn('a', e)
                self.assertIn('b', e)
                a, b = e['a'], e['b']
                self.assertNotEqual(a, b, 'петля')
                key = tuple(sorted((a, b)))
                self.assertNotIn(key, seen, f'дубль ребра {key}')
                seen.add(key)
                na = self.by_id.get(a, [None])[0]
                nb = self.by_id.get(b, [None])[0]
                if e['kind'] in {'exit', 'gap'}:
                    self.assertIsNotNone(na, f'{e["kind"]}: нет узла {a}')
                    self.assertEqual(na['kind'], 'entrance', f'{e["kind"]} должен начинаться в entrance')
                    if e['kind'] == 'exit':
                        self.assertIn(b, STREET_EXTERNALS, f'exit ведёт в несогласованную вершину {b}')
                    else:
                        self.assertRegex(b, r'^b:\d+$', f'gap должен вести к уличной вершине b:<id>, а не {b}')
                    self.assertEqual(b, f'b:{na["building"]}',
                                     f'{e["kind"]} {a} → {b} не соответствует корпусу {na["building"]}')
                else:
                    self.assertIsNotNone(na, f'нет узла {a}')
                    self.assertIsNotNone(nb, f'нет узла {b}')
                if e['kind'] == 'walk':
                    self.assertEqual(na['sheet'], nb['sheet'], f'walk между разными листами: {a} — {b}')
                    self.assertFalse(na['kind'] == 'room' and nb['kind'] == 'room',
                                     'walk не может идти напрямую из комнаты в комнату')
                if 'via' in e:
                    self.assertIsInstance(e['via'], list)
                    m = self.meta[na['sheet']]
                    for p in e['via']:
                        self.assertEqual(len(p), 2)
                        self.assertTrue(0 <= p[0] <= m['w'] and 0 <= p[1] <= m['h'], f'via вне листа: {p}')

    def test_vertical_and_exit_edges_have_text(self):
        for e in self.edges:
            kind = e['kind']
            with self.subTest(kind=kind, a=e['a'], b=e['b']):
                self.assertIn(kind, {'walk', 'seam', 'street', 'stairs', 'lift', 'exit', 'guide', 'gap'},
                              f'неизвестный kind {kind}')
                if kind in {'stairs', 'lift', 'exit', 'guide', 'gap'}:
                    for field in ('text', 'back'):
                        self.assertIn(field, e, f'{kind}: нет {field}')
                        self.assertIsInstance(e[field], str)
                        self.assertGreaterEqual(len(e[field].strip()), 4, f'{kind}: пустой {field}')
                    self.assertNotEqual(e['text'].strip().lower(), e['back'].strip().lower(),
                                        f'{kind}: text и back совпадают (не указано обратное направление)')
                if kind in {'stairs', 'lift'}:
                    na, nb = self.by_id[e['a']][0], self.by_id[e['b']][0]
                    self.assertEqual(na['kind'], kind, f'{kind}: узел {e["a"]} не того kind')
                    self.assertEqual(nb['kind'], kind, f'{kind}: узел {e["b"]} не того kind')
                    self.assertNotEqual(na['sheet'], nb['sheet'], f'{kind}: оба конца на одном листе')
                    self.assertEqual(na['building'], nb['building'], f'{kind}: концы из разных корпусов')
                if kind == 'exit':
                    bld = self.by_id[e['a']][0]['building']
                    self.assertEqual(e['b'], f'b:{bld}', f'exit {e["a"]} → {e["b"]} не соответствует корпусу {bld}')
                if kind == 'gap':
                    na = self.by_id[e['a']][0]
                    self.assertEqual(na['kind'], 'entrance', 'gap должен начинаться в entrance')
                    self.assertEqual(e['b'], f'b:{na["building"]}',
                                     f'gap {e["a"]} → {e["b"]} не соответствует корпусу {na["building"]}')

    def test_nonroom_nodes_not_isolated(self):
        inc = set()
        for e in self.edges:
            inc.add(e['a'])
            inc.add(e['b'])
        isolated_stairs = []
        for n in self.nodes:
            if n['kind'] == 'room':
                continue
            if n['id'] in inc:
                continue
            if n['kind'] == 'stairs':
                # одиночная лестничная клетка без подтверждённой связки: до финала допустима как
                # честная пометка на плане; в финальном режиме — ошибка (нужна связка или удаление)
                isolated_stairs.append(n['id'])
                continue
            with self.subTest(nid=n['id']):
                self.fail(f'{n["kind"]} {n["id"]} не участвует ни в одном ребре')
        self.assertFalse(isolated_stairs,
                         f'изолированные stairs без рёбер (в финале недопустимо): {isolated_stairs}') \
            if os.environ.get('OTHER_FINAL') == '1' else None

    def test_priority_exit_and_adjacent_floors(self):
        exits = {e['a']: e['b'] for e in self.edges if e['kind'] == 'exit'}
        self.assertEqual(exits.get('e:48:main'), 'b:12', 'у корпуса Э (12) нет входа e:48:main → b:12')
        for n in self.nodes:
            if n['kind'] == 'entrance' and n['id'] in exits:
                self.assertEqual(exits[n['id']], f'b:{n["building"]}')
        for e in self.edges:
            if e['kind'] not in {'stairs', 'lift'}:
                continue
            a, b = self.by_id[e['a']][0], self.by_id[e['b']][0]
            fa, fb = str(a.get('floor')), str(b.get('floor'))
            if fa.isdigit() and fb.isdigit():
                self.assertEqual(abs(int(fa) - int(fb)), 1,
                                 f'{e["kind"]} {e["a"]}({fa}) — {e["b"]}({fb}): не соседние этажи')


class PublishedFileTest(unittest.TestCase):
    """Проверки основного UI/публикации (public/network/*.json, отчёт, overlay).

    До финальной сборки (OTHER_FINAL!=1) жёсткие проверки other.json откладываются, но общие
    network-файлы UI (guk/tower/ulk/street) на отсутствие b45 проверяются всегда.
    """

    @classmethod
    def setUpClass(cls):
        cls.final = os.environ.get('OTHER_FINAL') == '1'
        if not os.path.exists(NET_JSON):
            cls.doc = None
            return
        with open(NET_JSON, encoding='utf-8') as f:
            cls.doc = json.load(f)

    def test_ui_network_files_have_no_b45(self):
        # основной UI грузит 5 файлов сети; b45 (комнаты/узлы) допустим только как уличная
        # вершина-здание b:45 (kind=="building") в street.json — сам корпус на карте остаётся.
        for p in sorted(glob.glob(os.path.join(NET_DIR, '*.json'))):
            name = os.path.basename(p)
            if name == 'other.json' and not self.final:
                continue  # опубликованный other.json сверяется в финальном режиме (до сборки он может быть старым)
            with self.subTest(file=name):
                with open(p, encoding='utf-8') as f:
                    doc = json.load(f)
                rooms45 = [n['id'] for n in doc.get('nodes', [])
                           if n.get('building') == 45 and n.get('kind') != 'building']
                self.assertFalse(rooms45, f'{name}: узлы b45 не должны быть в сети UI: {rooms45[:5]}')
                sheets45 = [n['id'] for n in doc.get('nodes', []) if n.get('sheet') in B45_SHEETS]
                self.assertFalse(sheets45, f'{name}: узлы листов 220–225 не должны быть в сети UI: {sheets45[:5]}')
                bad_ids = [i for i in [n['id'] for n in doc.get('nodes', [])] +
                           [x for e in doc.get('edges', []) for x in (e.get('a'), e.get('b')) if isinstance(x, str)]
                           if re.match(r'^[pjsle]:22[0-5]:', i)]
                self.assertFalse(bad_ids, f'{name}: ссылки на листы b45 в сети UI: {sorted(set(bad_ids))[:5]}')
                # b:45 как уличная вершина-здание допустима (корпус на карте остаётся)
                for n in doc.get('nodes', []):
                    if n.get('id') == 'b:45':
                        self.assertEqual(n.get('kind'), 'building')
        # UI действительно подключает all 5 файлов сети, включая other.json
        with open(APP_JS, encoding='utf-8') as f:
            js = f.read()
        m = re.search(r"NET_FILES\s*=\s*\[([^\]]+)\]", js)
        self.assertIsNotNone(m, 'в app.js не найден список NET_FILES')
        files = set(re.findall(r"'([a-z]+)'", m.group(1)))
        self.assertEqual(files, {'guk', 'tower', 'ulk', 'street', 'other'})

    def test_published_no_b45_and_matches_build_final(self):
        if not self.final:
            self.skipTest('финальная сборка ещё не запускалась (OTHER_FINAL=1 после build.py)')
        self.assertIsNotNone(self.doc, f'нет {NET_JSON}')
        b45 = [n['id'] for n in self.doc['nodes'] if n.get('building') == 45]
        self.assertFalse(b45, f'в other.json не должно быть узлов b45: {b45[:5]}')
        self.assertFalse({n['sheet'] for n in self.doc['nodes']} & B45_SHEETS,
                         'листы b45 не должны быть в other.json')
        mod = load_build_module()
        rebuilt = mod.build(mod.load_sheets())
        self.assertEqual(sorted(n['id'] for n in rebuilt['nodes']), sorted(n['id'] for n in self.doc['nodes']),
                         'other.json устарел относительно data/b*.py: пересоберите build.py')
        self.assertEqual(len(rebuilt['edges']), len(self.doc['edges']),
                         'число рёбер в other.json не совпадает со сборкой data/b*.py: пересоберите build.py')
        # notation:'sheet' реально присутствует в опубликованном other.json и без «ауд.»/суффиксов
        sheet_nodes = [n for n in self.doc['nodes'] if n.get('kind') == 'room' and n.get('notation') == 'sheet']
        self.assertGreater(len(sheet_nodes), 0, "в other.json нет узлов notation:'sheet'")
        self.assertEqual({n['building'] for n in sheet_nodes},
                         {3, 4, 10, 13, 38, 39, 47},
                         "набор корпусов с notation:'sheet' в other.json не совпадает с политикой")
        for n in sheet_nodes:
            self.assertFalse(n.get('aliases'), f'{n["id"]}: у notation:"sheet" не должно быть aliases')
        for n in self.doc['nodes']:
            if n.get('kind') == 'room' and n.get('notation') != 'sheet':
                self.assertIn(f'ауд. {n["label"]}', n.get('aliases', []),
                              f'{n["id"]}: у обычного номера должен быть алиас «ауд. …»')

    def test_policy_report_present_and_fresh_final(self):
        if not self.final:
            self.skipTest('отчёт сверяется после финальной сборки (OTHER_FINAL=1)')
        self.assertTrue(os.path.exists(REPORT), f'нет отчёта политики {REPORT}')
        with open(REPORT, encoding='utf-8') as f:
            txt = f.read()
        self.assertGreater(len(txt), 500, 'отчёт политики подозрительно пуст')
        mod = load_build_module()
        sheets = mod.load_sheets()
        doc = mod.build(sheets)
        normal, sheet_notes, excluded = mod.policy_stats(sheets, doc)
        n_normal = sum(len(v) for v in normal.values())
        n_sheet = sum(len(v) for v in sheet_notes.values())
        want = f"- обычных комнат: {n_normal}, notation:'sheet': {n_sheet}, исключено: {len(excluded)}"
        self.assertIn(want, txt, 'POLICY_REPORT.md устарел относительно текущей сборки: пересоберите с --report')
        self.assertIn("notation:'sheet'", txt)
        self.assertIn('b45', txt)
        for e in excluded:
            self.assertIn(e['id'], txt, f'в отчёте нет ID исключённого узла {e["id"]}')
        for b in (3, 4, 10, 13, 38, 39, 47):
            self.assertIn(f'- b{b} ', txt, f'в отчёте нет секции для b{b}')

    def test_published_overlays_exist(self):
        self.assertIsNotNone(self.doc)
        for sh in sorted({n['sheet'] for n in self.doc['nodes']}):
            p = os.path.join(OVERLAYS, f'ov_{sh}.jpg')
            with self.subTest(sheet=sh):
                self.assertTrue(os.path.exists(p), f'нет overlay-кадра {p}')
                self.assertGreater(os.path.getsize(p), 20000, f'overlay {p} подозрительно мал')


if __name__ == '__main__':
    unittest.main(verbosity=2)
