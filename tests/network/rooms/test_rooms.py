#!/usr/bin/env python3
"""Проверки слоя `rooms` (navigator/public/network/rooms.json, сборка, QA-таблицы и оверлеи).

Запуск из корня проекта:
  .studio/atlas/venv/bin/python -m unittest discover -s navigator/tests/network/rooms -p 'test_rooms.py' -v

Покрывает:
  * контракт узлов: plan-room (`notation:"sheet"`), study-room (учебные номера 522к…637к B4, без notation,
    с note о совпадении плана и расписания, access:"plan", без рёбер), uncertain (`poi`, `uncertain:true`);
  * сверку B4 с ЛКС/сканами: 10 учебных номеров на точных координатах, снятие 8 совпадающих uncertain,
    525 и 636 не привязаны (нет 525к/636к в JSON, нет uncertain на координатах учебных номеров);
  * QA-таблицу b4_map.{md,csv} и оверлеи overlays/ov_*.jpg.
"""
import csv
import importlib.util
import json
import os
import re
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
NAV = os.path.join(ROOT, 'navigator')
ROOMS_JSON = os.path.join(NAV, 'public', 'network', 'rooms.json')
BUILD_PY = os.path.join(NAV, 'tools', 'network', 'rooms', 'build.py')
ATLAS = os.path.join(NAV, 'public', 'atlas', 'index.json')
LEVEL_LABELS = os.path.join(NAV, 'public', 'data', 'level-labels.json')
QA_DIR = os.path.join(ROOT, '.studio', 'qa', 'navigator', 'p2', 'rooms')
OVERLAYS = os.path.join(QA_DIR, 'overlays')
B4_SHEETS = [220, 221, 222, 223, 224, 225]
B4_UNCERTAIN_COUNTS = {220: 3, 221: 18, 222: 11, 223: 15, 224: 13, 225: 17}
STUDY_ROOMS = {
    (224, '522к'): (989, 652),
    (224, '513к'): (2216, 674),
    (224, '534к'): (2879, 687),
    (224, '535к'): (3141, 696),   # НЕ 525
    (224, '539к'): (2534, 328),   # НЕ 535
    (224, '541к'): (2034, 442),
    (224, '536к'): (2270, 421),
    (225, '609к'): (2642, 728),
    (225, '617к'): (1080, 658),
    (225, '637к'): (2208, 678),
}
B4_HALL_636_UNCERTAIN = (225, 1194, 698)  # малый холл у умывальных; 636к не привязан
TARGET_SHEETS = {220, 221, 222, 223, 224, 225, 6, 7, 8, 9, 130, 30, 31, 49, 53, 54, 57, 151, 156, 234}
UNCERTAIN_LABEL = 'Номер не подтверждён'
EXCLUDED_BUILDINGS = {6, 9, 19, 20, 21, 22}  # архивные 6/9 и ГУК/УЛК


def read_text(path):
    with open(path, encoding='utf-8') as f:
        return f.read()


def load_build_module():
    spec = importlib.util.spec_from_file_location('rooms_build', BUILD_PY)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def load_meta():
    with open(ATLAS, encoding='utf-8') as f:
        idx = json.load(f)
    meta = {}
    for b in idx['buildings']:
        for l in b['levels']:
            meta[l['id']] = {'building': b['id'], 'w': l['w'], 'h': l['h'], 'label': l['label']}
    return meta


def is_study(n):
    return n.get('kind') == 'room' and 'note' in n


class RoomsDataTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.mod = load_build_module()
        cls.meta = load_meta()
        cls.sheets = cls.mod.load_data()
        cls.doc, cls.qa_rows = cls.mod.build(cls.sheets, cls.meta)
        cls.nodes = cls.doc['nodes']
        cls.by_id = {}
        for n in cls.nodes:
            cls.by_id.setdefault(n['id'], []).append(n)
        cls.rooms = [n for n in cls.nodes if n.get('kind') == 'room']
        cls.study = [n for n in cls.nodes if is_study(n)]
        cls.plan_rooms = [n for n in cls.nodes if n.get('kind') == 'room' and 'note' not in n]
        cls.uncertain = [n for n in cls.nodes if n.get('uncertain')]
        with open(LEVEL_LABELS, encoding='utf-8') as f:
            cls.level_labels = json.load(f).get('labels', {})

    # ---------- сборка и публикация ----------
    def test_top_level_schema(self):
        self.assertEqual(set(self.doc.keys()), {'nodes', 'edges', 'patches', 'removeEdges'})
        for k in ('nodes', 'edges', 'patches', 'removeEdges'):
            self.assertIsInstance(self.doc[k], list, k)
        self.assertEqual(self.doc['edges'], [], 'слой rooms — только плановые метки, рёбер нет')
        self.assertEqual(self.doc['patches'], [], 'patches в rooms не используются')
        self.assertEqual(self.doc['removeEdges'], [], 'removeEdges в rooms не используются')

    def test_published_json_matches_build(self):
        self.assertTrue(os.path.exists(ROOMS_JSON), f'нет {ROOMS_JSON}: запустите build.py')
        with open(ROOMS_JSON, encoding='utf-8') as f:
            pub = json.load(f)
        self.assertEqual(pub, self.doc, 'rooms.json устарел относительно data/rooms.py — пересоберите build.py')

    def test_no_service_fields_leak_into_json(self):
        raw = read_text(ROOMS_JSON) if os.path.exists(ROOMS_JSON) else ''
        for bad in ('_tag', '_src_inv', '_ref'):
            self.assertNotIn(bad, raw, f'в публичном JSON не должно быть служебного поля {bad!r}')
        for n in self.nodes:
            self.assertFalse([k for k in n if k.startswith('_')], f'{n["id"]}: служебное поле в узле')

    # ---------- область ----------
    def test_allowed_sheets_and_buildings(self):
        sheets = {s['sheet'] for s in self.sheets}
        self.assertTrue(sheets <= TARGET_SHEETS, f'лишние листы вне области rooms: {sorted(sheets - TARGET_SHEETS)}')
        for s in self.sheets:
            sh = s['sheet']
            self.assertIn(sh, TARGET_SHEETS)
            self.assertEqual(s['building'], self.meta[sh]['building'], f'лист {sh}: building не из атласа')
            self.assertNotIn(s['building'], EXCLUDED_BUILDINGS,
                             f'лист {sh}: корпус {s["building"]} исключён (архив 6/9 или ГУК/УЛК)')

    def test_all_target_sheets_present(self):
        sheets = {n['sheet'] for n in self.nodes}
        self.assertEqual(sheets, TARGET_SHEETS,
                         f'не все целевые листы размечены: не хватает {sorted(TARGET_SHEETS - sheets)}')

    # ---------- B4: учебные номера и uncertain ----------
    def test_b4_study_rooms_exact(self):
        study_b4 = [n for n in self.study if n['sheet'] in B4_SHEETS]
        got = {(n['sheet'], n['label']): tuple(n['point']) for n in study_b4}
        self.assertEqual(got, STUDY_ROOMS, '10 учебных номеров B4 должны быть на точных координатах')
        self.assertEqual(len(study_b4), 10)
        for n in study_b4:
            nid = n['id']
            with self.subTest(nid=nid):
                self.assertEqual(n['kind'], 'room')
                self.assertNotIn('notation', n, f'{nid}: учебный номер не должен иметь notation:"sheet"')
                self.assertNotIn('aliases', n, f'{nid}: без aliases (канон добавляет applyRoomCodes)')
                self.assertEqual(n['access'], 'plan', f'{nid}: строго access:"plan"')
                self.assertEqual(n['point'], n['center'], f'{nid}: point==center')
                self.assertEqual(n['id'], f'p:{n["sheet"]}:{n["label"]}')
                self.assertTrue(n['label'].endswith('к'), f'{nid}: label с суффиксом «к»')
                self.assertEqual(n['building'], 45)
                self.assertEqual(n['floor'], '5' if n['sheet'] == 224 else '6')
                note = n.get('note', '')
                self.assertIsInstance(note, str)
                for frag in ('совпадает', 'плане', 'расписании', 'ЛКС', 'access:plan', 'дверь', 'не подтверждены'):
                    self.assertIn(frag, note, f'{nid}: в note нет {frag!r}')
                self.assertNotIn('открыт', note.lower(), f'{nid}: note не должен утверждать открытость')
                self.assertNotIn('дверь подтверждена', note.lower())
                self.assertNotIn('дверь открыта', note.lower())
        # ни одно ребро не ссылается на учебные узлы
        edge_ids = {x for e in self.doc['edges'] for x in (e.get('a'), e.get('b')) if isinstance(x, str)}
        self.assertFalse(edge_ids & {n['id'] for n in study_b4}, 'учебные узлы B4 не должны иметь рёбер')

    def test_b4_removed_matching_uncertain(self):
        coords = {(n['sheet'], tuple(n['point'])) for n in self.uncertain}
        for (sh, label), xy in STUDY_ROOMS.items():
            self.assertNotIn((sh, xy), coords, f'на координатах {label} {xy} осталась uncertain-точка')
        # uncertain на 636 (малый холл) остаётся, но без привязки к цифре
        sh, x, y = B4_HALL_636_UNCERTAIN
        self.assertIn((sh, (x, y)), coords, 'малый холл 636 (225; 1194,698) должен остаться безымянной uncertain-точкой')

    def test_b4_uncertain_counts(self):
        b4_unc = [n for n in self.uncertain if n['sheet'] in B4_SHEETS]
        self.assertEqual(len(b4_unc), 77, 'B4: 85 базовых − 8 совпавших = 77 uncertain')
        counts = {sh: sum(1 for n in b4_unc if n['sheet'] == sh) for sh in B4_SHEETS}
        self.assertEqual(counts, B4_UNCERTAIN_COUNTS, f'B4: распределение uncertain {counts}')
        self.assertTrue(all(n['kind'] == 'poi' and n.get('uncertain') is True for n in b4_unc))
        self.assertTrue(all(n.get('building') == 45 for n in b4_unc))
        b4_all = [n for n in self.nodes if n['sheet'] in B4_SHEETS]
        self.assertEqual(len(b4_all), 87, 'B4: 77 uncertain + 10 study = 87 узлов')

    def test_b4_no_525_or_636_binding(self):
        raw = read_text(ROOMS_JSON)
        for bad in ('525к', '636к', '525', '636'):
            self.assertNotIn(f'id":"p:224:{bad}', raw)
            self.assertNotIn(f'id":"p:225:{bad}', raw)
        labels = {n['label'] for n in self.nodes if n['sheet'] in B4_SHEETS and n['kind'] == 'room'}
        self.assertFalse([l for l in labels if '525' in l or '636' in l], f'525/636 не должны быть привязаны: {labels}')
        # во всех B4-узлах нет упоминаний 525/636 (в id, label, note, aliases)
        for n in self.nodes:
            if n['sheet'] in B4_SHEETS:
                blob = json.dumps(n, ensure_ascii=False)
                self.assertNotIn('525', blob, f'{n["id"]}: 525 не должен упоминаться в B4-узле')
                self.assertNotIn('636', blob, f'{n["id"]}: 636 не должен упоминаться в B4-узле')

    def test_b4_other_uncertain_have_no_numbers(self):
        for n in self.uncertain:
            if n['sheet'] in B4_SHEETS:
                self.assertEqual(n['label'], UNCERTAIN_LABEL)
                self.assertNotIn('aliases', n)
                self.assertNotRegex(n['label'], r'\d', 'label uncertain должен быть без номера')
                self.assertTrue(n['id'].startswith(f'u:{n["sheet"]}:'))

    # ---------- узлы ----------
    def test_unique_ids_no_spaces(self):
        dup = {k: v for k, v in self.by_id.items() if len(v) > 1}
        self.assertFalse(dup, f'дубли id: {sorted(dup)[:10]}')
        for n in self.nodes:
            self.assertNotIn(' ', n['id'])
            self.assertNotIn('\t', n['id'])
            self.assertNotIn('\n', n['id'])

    def test_common_fields_and_bounds(self):
        for n in self.nodes:
            nid = n['id']
            with self.subTest(nid=nid):
                sh = n['sheet']
                self.assertIn(sh, self.meta)
                m = self.meta[sh]
                self.assertIn(n.get('kind'), {'room', 'poi'})
                self.assertIn('point', n)
                self.assertIn('center', n)
                self.assertEqual(len(n['point']), 2)
                self.assertEqual(len(n['center']), 2)
                x, y = n['point']
                self.assertTrue(0 <= x <= m['w'] and 0 <= y <= m['h'],
                                f'{nid}: point {n["point"]} вне {m["w"]}x{m["h"]}')
                self.assertEqual(n['point'], n['center'], f'{nid}: у плановой метки point должен == center')
                self.assertEqual(n.get('access'), 'plan', f'{nid}: access должен быть plan')
                self.assertEqual(n.get('building'), m['building'], f'{nid}: building не из атласа')
                want_floor = self.level_labels.get(str(sh), m['label'])
                self.assertEqual(n.get('floor'), want_floor, f'{nid}: floor {n.get("floor")!r} != {want_floor!r}')
                self.assertNotIn('aliases', n, f'{nid}: алиасы в rooms не нужны')
                if n.get('kind') == 'poi':
                    self.assertNotIn('notation', n, f'{nid}: у uncertain-точки не должно быть notation')

    def test_plan_room_nodes(self):
        for n in self.plan_rooms:
            nid = n['id']
            with self.subTest(nid=nid):
                self.assertEqual(n.get('notation'), 'sheet', f'{nid}: плановая метка → notation:"sheet"')
                self.assertEqual(n['id'], f'p:{n["sheet"]}:{n["label"]}')
                self.assertIsInstance(n['label'], str)
                self.assertTrue(n['label'].strip())
                self.assertNotRegex(n['label'], r'\s')
                self.assertNotIn(',', n['label'], 'запятая в label — похоже на площадь')
                self.assertNotIn(n['label'].lower(), {'wc', 'с/у', '2-й свет', 'второй свет'})
                self.assertNotIn('note', n, f'{nid}: у плановой метки note не нужен')

    def test_uncertain_nodes(self):
        self.assertGreater(len(self.uncertain), 0, 'нет uncertain-точек')
        for n in self.uncertain:
            nid = n['id']
            with self.subTest(nid=nid):
                self.assertEqual(n['kind'], 'poi', f'{nid}: uncertain → kind:"poi"')
                self.assertIs(n.get('uncertain'), True, f'{nid}: нет uncertain:true')
                self.assertEqual(n['label'], UNCERTAIN_LABEL, f'{nid}: label должен быть «{UNCERTAIN_LABEL}»')
                self.assertNotIn('aliases', n, f'{nid}: у uncertain не должно быть aliases с номером')
                self.assertRegex(n['id'], r'^u:\d+:\d+$', f'{nid}: id uncertain — u:<sheet>:<n>')
                self.assertNotRegex(n['label'], r'\d', 'в label uncertain не должно быть номера')
                self.assertEqual(n['point'], n['center'])
                self.assertEqual(n.get('access'), 'plan')
        for sh in sorted({n['sheet'] for n in self.uncertain}):
            seq = sorted(int(n['id'].split(':')[2]) for n in self.uncertain if n['sheet'] == sh)
            self.assertEqual(seq, list(range(1, len(seq) + 1)), f'лист {sh}: id uncertain не подряд с 1')

    def test_no_edges(self):
        self.assertEqual(self.doc['edges'], [], 'слой rooms не содержит рёбер')

    def test_no_duplicate_points(self):
        seen = {}
        for n in self.nodes:
            key = (n['sheet'], tuple(n['point']))
            self.assertNotIn(key, seen, f'две метки в одной точке: {n["id"]} и {seen.get(key)}')
            seen[key] = n['id']


class RoomsQaTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.mod = load_build_module()
        cls.doc, cls.qa_rows = cls.mod.build()
        with open(ROOMS_JSON, encoding='utf-8') as f:
            cls.pub = json.load(f)
        cls.pub_by_id = {n['id']: n for n in cls.pub['nodes']}

    def test_b4_map_csv_reconciliation(self):
        csv_p = os.path.join(QA_DIR, 'b4_map.csv')
        self.assertTrue(os.path.exists(csv_p), 'нет b4_map.csv')
        with open(csv_p, encoding='utf-8', newline='') as f:
            rows = list(csv.DictReader(f))
        b4_nodes = [n for n in self.pub['nodes'] if n['sheet'] in B4_SHEETS]
        self.assertEqual(len(rows), 87, 'b4_map.csv: 87 строк B4 (77 uncertain + 10 study)')
        self.assertEqual(len(b4_nodes), 87)
        self.assertEqual({r['node_id'] for r in rows}, {n['id'] for n in b4_nodes},
                         'id в b4_map.csv не совпадают с rooms.json')
        study_rows = [r for r in rows if r['kind'] == 'study']
        unc_rows = [r for r in rows if r['kind'] == 'uncertain']
        self.assertEqual(len(study_rows), 10)
        self.assertEqual(len(unc_rows), 77)
        got_study = {(int(r['sheet']), r['designation']): (int(float(r['x'])), int(float(r['y'])))
                     for r in study_rows}
        self.assertEqual(got_study, STUDY_ROOMS, 'b4_map.csv: учебные номера/координаты не совпадают со сверкой')
        for r in study_rows:
            n = self.pub_by_id[r['node_id']]
            self.assertEqual(n['kind'], 'room')
            self.assertEqual(n['label'], r['designation'])
            self.assertEqual(n['center'], [int(float(r['x'])), int(float(r['y']))])
            self.assertEqual(int(r['building']), 45)
            self.assertTrue(n['label'].endswith('к'))
        for r in unc_rows:
            n = self.pub_by_id[r['node_id']]
            self.assertEqual(n['kind'], 'poi')
            self.assertTrue(n.get('uncertain'))
            self.assertRegex(r['designation'], r'^\d{3}$', f'{r["node_id"]}: номер ведомости b45')
            self.assertEqual(n['center'], [int(float(r['x'])), int(float(r['y']))])
        by_des = {(int(r['sheet']), r['designation']): r for r in study_rows}
        self.assertIn('НЕ 525', by_des[(224, '535к')]['note'])
        self.assertIn('НЕ 535', by_des[(224, '539к')]['note'])
        self.assertIn('новый', by_des[(224, '536к')]['note'])
        self.assertIn('новый', by_des[(225, '637к')]['note'])
        hall = [r for r in unc_rows if int(r['sheet']) == 225 and r['designation'] == '636']
        self.assertEqual(len(hall), 1)
        self.assertIn('не привязан', hall[0]['note'].lower())

    def test_b4_map_markdown(self):
        md = os.path.join(QA_DIR, 'b4_map.md')
        self.assertTrue(os.path.exists(md), 'нет b4_map.md')
        text = read_text(md)
        for (sh, label) in STUDY_ROOMS:
            self.assertIn(f'**{label}**', text, f'в b4_map.md нет выделенного учебного номера {label}')
            self.assertIn(f'p:{sh}:{label}', text)
        self.assertIn('НЕ 525', text)
        self.assertIn('НЕ 535', text)
        self.assertIn('636', text)
        self.assertIn('не привязан', text.lower())
        self.assertIn('ЛКС', text)
        self.assertIn('b4_map.csv', text)
        self.assertEqual(text.count('| study |'), 10, 'в таблицах по листам должно быть 10 строк study')

    def test_qa_table(self):
        p = os.path.join(QA_DIR, 'qa_table.md')
        self.assertTrue(os.path.exists(p), 'нет qa_table.md')
        txt = read_text(p)
        self.assertIn(f'Всего узлов: {len(self.pub["nodes"])}', txt,
                      'qa_table.md устарела относительно rooms.json — пересоберите build.py')
        self.assertIn('учебные study: 10', txt)
        for sh in sorted({n['sheet'] for n in self.pub['nodes']}):
            self.assertIn(f'| {sh} |', txt, f'в qa_table.md нет листа {sh}')

    def test_overlays_exist_and_fresh(self):
        self.assertTrue(os.path.isdir(OVERLAYS), f'нет папки {OVERLAYS}')
        sheets = sorted({n['sheet'] for n in self.pub['nodes']})
        json_mtime = os.path.getmtime(ROOMS_JSON)
        for sh in sheets:
            p = os.path.join(OVERLAYS, f'ov_{sh}.jpg')
            with self.subTest(sheet=sh):
                self.assertTrue(os.path.exists(p), f'нет оверлея {p}')
                self.assertGreater(os.path.getsize(p), 30000, f'оверлей {p} подозрительно мал')
                self.assertGreaterEqual(os.path.getmtime(p) + 1.0, json_mtime,
                                        f'оверлей {p} старше rooms.json — пересоберите build.py')
        extra = {int(x[3:-4]) for x in os.listdir(OVERLAYS) if x.startswith('ov_') and x.endswith('.jpg')} - set(sheets)
        self.assertFalse(extra, f'в overlays есть кадры для листов без узлов: {sorted(extra)}')

    def test_b4_overlay_tags(self):
        tags = {r['id']: self.mod.overlay_tag(r) for r in self.qa_rows if r['sheet'] in B4_SHEETS}
        self.assertEqual(len(tags), 87)
        for (sh, label), xy in STUDY_ROOMS.items():
            self.assertEqual(tags[f'p:{sh}:{label}'], label, 'подпись оверлея учебного номера = label')
        # инвентарные refs b45 не попадают в JSON-узлы uncertain
        for n in self.pub['nodes']:
            if n['sheet'] in B4_SHEETS and n.get('uncertain'):
                self.assertNotIn('note', n)
                self.assertEqual(n['label'], UNCERTAIN_LABEL)
        hall_tags = [tags[r['id']] for r in self.qa_rows
                     if r['sheet'] == 225 and r['type'] == 'uncertain' and (r['x'], r['y']) == (1194, 698)]
        self.assertEqual(hall_tags, ['?'], 'холл 636 на оверлее без номера («?»), к цифре не привязан')
        self.assertEqual(len(set(tags.values())), 87, 'подписи B4 на оверлеях должны быть уникальны')

    def test_no_personal_data_in_rooms_json(self):
        raw = read_text(ROOMS_JSON)
        bad = re.findall(r'[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', raw)
        self.assertFalse(bad, f'похоже на e-mail в rooms.json: {bad[:3]}')
        self.assertNotRegex(raw, r'\+7[\s(-]*\d', 'похоже на телефон в rooms.json')


if __name__ == '__main__':
    unittest.main(verbosity=2)
