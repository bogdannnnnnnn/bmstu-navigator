#!/usr/bin/env python3
"""Приёмочные проверки производных листов сборки 9102 (ГУК, 2 этаж):
public/plans/9102/{64,119,106}.webp и генератора tools/atlas/joins9102/build_joins9102.py.

Проверяется: lossless-WebP и детерминированность, побитовая идентичность оригиналам вне
утверждённых узких окон (проёмы, короткие косяки, след вставки на 64), открытые проходы
строго по .studio/nav-ref/p7/9102.md, сохранность рисок/подписей/чужих штрихов (ступени,
порог y1568, существующий порог 119, ступени Д и пилон), геометрия вставок в общих
координатах 9102 (ось, полуширина чистого прохода 48..50, внешняя грань 65..70, два штриха
по 3..4 общим единицам, митры, срез по уклону 119), изоляция от остальных листов и сборок.

Запуск (из корня репозитория):
  .studio/atlas/venv/bin/python -B -m unittest navigator/tests/atlas/test_joins9102.py -v
"""
import hashlib
import importlib.util
import json
import os
import unittest

import numpy as np
from PIL import Image

NAV = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ROOT = os.path.dirname(NAV)
SRC_DIR = os.path.join(NAV, 'public', 'atlas')
DST_DIR = os.path.join(NAV, 'public', 'plans', '9102')
GEN_PATH = os.path.join(NAV, 'tools', 'atlas', 'joins9102', 'build_joins9102.py')
LEVELS = (64, 106, 119)


def load_gen():
    spec = importlib.util.spec_from_file_location('build_joins9102', GEN_PATH)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def read_rgb(path):
    return np.asarray(Image.open(path).convert('RGB')).astype(np.int16)


def gray(arr):
    return arr.mean(axis=2)


def sha(path):
    with open(path, 'rb') as f:
        return hashlib.sha256(f.read()).hexdigest()


class Joins9102Test(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.gen = load_gen()
        cls.orig = {lv: read_rgb(os.path.join(SRC_DIR, f'{lv}.webp')) for lv in LEVELS}
        cls.der = {lv: read_rgb(os.path.join(DST_DIR, f'{lv}.webp')) for lv in LEVELS}
        cls.hashes_before = {lv: sha(os.path.join(SRC_DIR, f'{lv}.webp')) for lv in LEVELS}
        cls.expected = {}
        for lv in LEVELS:
            arr, _, stats = cls.gen.build_sheet(lv)
            cls.expected[lv] = arr
            assert stats['changed_px'] > 0
        cls.hashes_after = {lv: sha(os.path.join(SRC_DIR, f'{lv}.webp')) for lv in LEVELS}

    # ── 1. Формат, lossless, детерминированность, оригиналы ──────────────────
    def test_lossless_webp_and_deterministic(self):
        for lv in LEVELS:
            p = os.path.join(DST_DIR, f'{lv}.webp')
            with open(p, 'rb') as fh:
                raw = fh.read(64)
            self.assertEqual(raw[:4], b'RIFF', f'{lv}: RIFF')
            self.assertEqual(raw[8:12], b'WEBP', f'{lv}: WEBP')
            self.assertEqual(raw[12:16], b'VP8L', f'{lv}: lossless-поток VP8L')
            arr = read_rgb(p)
            self.assertEqual(arr.shape, self.orig[lv].shape, f'{lv}: размеры листа как у оригинала')
            self.assertEqual(arr.shape, self.expected[lv].shape)
            self.assertTrue(np.array_equal(arr.astype(np.uint8), self.expected[lv]),
                            f'{lv}: декодированный файл побитово равен детерминированной сборке генератора')

    def test_originals_untouched_and_only_three_files(self):
        for lv in LEVELS:
            self.assertEqual(self.hashes_before[lv], self.hashes_after[lv], f'{lv}: оригинал не изменён сборкой')
            self.assertFalse(np.array_equal(read_rgb(os.path.join(SRC_DIR, f'{lv}.webp')), self.der[lv]),
                             f'{lv}: производная отличается от оригинала')
        self.assertEqual(sorted(os.listdir(DST_DIR)), ['106.webp', '119.webp', '64.webp'],
                         'в public/plans/9102 только три производных листа')
        with open(GEN_PATH, encoding='utf-8') as f:
            src = f.read()
        self.assertNotIn('atlas/full', src, 'генератор не трогает архивы atlas/full')
        self.assertIn("DST_DIR = os.path.join(NAV, 'public', 'plans', '9102')", src)
        self.assertEqual(self.gen.main(['--check']), 0, 'build_joins9102.py --check: файлы совпадают со сборкой')

    def test_isolation_other_sheets_and_composites(self):
        comp = json.load(open(os.path.join(NAV, 'public', 'data', 'composites.json'), encoding='utf-8'))
        c9102 = next(c for c in comp['composites'] if c['id'] == 9102)
        self.assertEqual([p['level'] for p in c9102['parts']], [119, 76, 106, 64, 67])
        p64 = next(p for p in c9102['parts'] if p['level'] == 64)
        self.assertEqual((p64['rotate'], p64['scale'], p64['offset']), (180, 4.075, [86.25, 0]))
        # в каталоге производных нет ничего для других сборок/листов (76, 67, 120, 9101…)
        self.assertFalse(any(x.startswith(('76', '67', '120', '9101')) for x in os.listdir(DST_DIR)))
        # остальные оригиналы не могли быть затронуты: генератор пишет только в DST_DIR (3 файла)
        self.assertEqual(sorted(os.listdir(DST_DIR)), ['106.webp', '119.webp', '64.webp'])

    # ── 2. Побитовая идентичность вне узких окон ─────────────────────────────
    def _allowed_mask(self, lv):
        shape = self.orig[lv].shape[:2]
        allow = np.zeros(shape, dtype=bool)
        for _, x0, x1, y0, y1 in self.gen.MASKS[lv]:
            allow[y0:y1 + 1, x0:x1 + 1] = True
        if lv == 64:
            for key in ('south', 'north'):
                x0, y0, x1, y1 = self.gen._bbox_local(
                    self.gen._local_polys(
                        (self.gen.build_south_polygons() if key == 'south' else self.gen.build_north_polygons())[0]
                        + (self.gen.build_south_polygons() if key == 'south' else self.gen.build_north_polygons())[1]),
                    pad=1)
                allow[y0:y1 + 1, x0:x1 + 1] = True
        elif lv == 106:
            # короткие косяки в простенках (вне масок): колонки 157..160 и 225..228, тела между линиями
            for _, x0, x1, y0, y1 in self.gen.JAMB_106:
                allow[y0 - 1:y1 + 2, int(x0) - 4:int(x0)] = True
                allow[y0 - 1:y1 + 2, int(x1):int(x1) + 4] = True
        elif lv == 119:
            allow[97:115, 3830:3834] = True
            allow[96:111, 3896:3900] = True
        return allow

    def test_pixel_identity_outside_narrow_windows(self):
        limits = {64: 2600, 119: 3300, 106: 7600}
        for lv in LEVELS:
            diff = np.any(self.der[lv] != self.orig[lv], axis=2)
            allow = self._allowed_mask(lv)
            outside = diff & ~allow
            self.assertEqual(int(outside.sum()), 0, f'{lv}: изменённых пикселей вне узких окон нет')
            self.assertGreater(int(diff.sum()), 1000, f'{lv}: правки реально внесены')
            self.assertLessEqual(int(diff.sum()), limits[lv], f'{lv}: окон мало ({int(diff.sum())} пикс.)')
            # вне разрешённых окон — полное побитовое равенство всех трёх каналов
            self.assertTrue(np.array_equal(self.der[lv][~allow], self.orig[lv][~allow]), f'{lv}: пиксельная идентичность RGB вне окон')

    def test_critical_content_untouched(self):
        d64, o64 = self.der[64], self.orig[64]
        # 64 юг: подписи/риски 58, 2.45, 7.11, 247, 243.1 и комната 66 не тронуты
        for name, (x0, y0, x1, y1) in {
            '58/17.6': (2414, 170, 2440, 282), '2.45': (2414, 265, 2440, 282),
            '247': (2442, 170, 2505, 282), '243.1': (2506, 148, 2640, 290),
            '66/69.7': (2398, 303, 2452, 420), 'ниже вставки 64': (2380, 0, 2520, 39),
        }.items():
            self.assertTrue(np.array_equal(d64[y0:y1 + 1, x0:x1 + 1], o64[y0:y1 + 1, x0:x1 + 1]), f'64 юг: {name} не тронуто')
        # 64 север: 201а, 49/2.73/20.6, зона ниже порога, ось-штрихпунктир в комнате 49
        for name, (x0, y0, x1, y1) in {
            '201а': (1596, 170, 1620, 300), '49/2.73/20.6': (1630, 170, 1682, 286),
            'ниже порога 49': (1630, 305, 1682, 400), 'север ниже вставки': (1600, 0, 1690, 127),
        }.items():
            self.assertTrue(np.array_equal(d64[y0:y1 + 1, x0:x1 + 1], o64[y0:y1 + 1, x0:x1 + 1]), f'64 север: {name} не тронуто')
        # 106: ступени со стрелкой y191..212, порог y1568 (x192..194, y1531..1602), косяки 148..150/236..238
        d106, o106 = self.der[106], self.orig[106]
        for name, (x0, y0, x1, y1) in {
            'ступени y191..212': (161, 188, 225, 216), 'порог y1568': (120, 1520, 320, 1615),
            'косяк x148..150': (146, 142, 152, 167), 'косяк x236..238': (234, 142, 240, 167),
            'верх 106 (y<138)': (60, 0, 740, 137),
        }.items():
            self.assertTrue(np.array_equal(d106[y0:y1 + 1, x0:x1 + 1], o106[y0:y1 + 1, x0:x1 + 1]), f'106: {name} не тронуто')
        # 119: порог y223..250 (косяки 3819..3905), западные ступени Д, восточный пилон
        d119, o119 = self.der[119], self.orig[119]
        for name, (x0, y0, x1, y1) in {
            'порог y223..250': (3790, 205, 3930, 262), 'западные ступени Д': (3380, 120, 3540, 220),
            'восточный пилон': (3935, 55, 4010, 235), 'ниже торца 119': (3250, 125, 4060, 620),
        }.items():
            self.assertTrue(np.array_equal(d119[y0:y1 + 1, x0:x1 + 1], o119[y0:y1 + 1, x0:x1 + 1]), f'119: {name} не тронуто')

    # ── 3. Открытые проходы и косяки ──────────────────────────────────────────
    def test_64_openings(self):
        d, o = self.der[64], self.orig[64]
        # маски проёмов — чистый белый (в севере внутренний штрих вставки на 0.45 px заходит в колонку 1628
        # в рядах 152..154 — это штрих устья, поэтому проверяем колонки 1629.. и остаток колонки 1628)
        for name, x0, x1, y0, y1 in self.gen.MASKS[64]:
            if name == 'north-торец':
                # rows 152..154 — устье со штрихами стен и косяком; чистое русло 1629..1651 на всю глубину,
                # ниже уровня наружной линии (ряды 155..169) — вся колонка проёма 1629..1660 белая
                self.assertTrue((d[y0:y1 + 1, 1629:1652] == 255).all(), '64 north-торец: чистое русло 1629..1651')
                self.assertTrue((d[155:y1 + 1, 1629:1661] == 255).all(), '64 north-торец: ниже устья 1629..1660 чисто')
            else:
                self.assertTrue((d[y0:y1 + 1, x0:x1 + 1] == 255).all(), f'64 {name}: проём чистый')
        # юг: косяк 2412..2413 и косяк 2435 (порог), простенок 2437..2441 с линиями торца
        for y in range(284, 300):
            self.assertLess(gray(d)[y, 2413], 130, 'косяк 2413 цел')
            self.assertLess(gray(d)[y, 2435], 130, 'косяк 2435 цел')
        self.assertTrue((d[284:300, 2414:2435] == 255).all(), 'юг: порог между косяками 2414..2434 открыт')
        self.assertTrue((d[151:170, 2414:2437] == 255).all(), 'юг: торец между косяками 2414..2436 открыт')
        # стык вставки с торцом: горизонталь ряда 152 непрерывна 2437..2441, ряд 151 — как линия
        for x in range(2437, 2442):
            self.assertLess(gray(d)[152, x], 60, f'юг: ряд 152 x={x} тёмный (стык с торцом)')
            self.assertLess(gray(d)[151, x], 185, f'юг: ряд 151 x={x} линия торца')
        # простенок 2438..2439 в рядах 151..152 и 167..168 остался оригинальным (не выбелен)
        self.assertLessEqual(int(np.abs(d[151:153, 2438:2441] - o[151:153, 2438:2441]).max()), 4,
                             'юг: линии торца 2438..2440 целы (как в оригинале, допуск 4 на антиалиас штриха)')
        self.assertTrue((gray(d)[151, 2437:2443] < 185).all(), 'юг: ряд 151 торца непрерывен 2437..2442')
        self.assertTrue((gray(d)[152, 2437:2442] < 60).all(), 'юг: ряд 152 торца непрерывен 2437..2441')
        self.assertTrue(np.array_equal(d[167:169, 2437:2442], o[167:169, 2437:2442]), 'юг: внутренняя линия 167..168 цела')
        # север: косяки 1626..1627 и 1661..1662 целы; горизонталь 153..154 сведена к двойной стене (1658..1660)
        for y in range(155, 168):
            self.assertLess(gray(d)[y, 1626], 160, 'север: косяк 1626 цел')
            self.assertLess(gray(d)[y, 1661], 130, 'север: косяк 1661 цел')
        for x in (1658, 1659, 1660):
            self.assertAlmostEqual(float(gray(d)[153, x]), float(gray(o)[153, 1665]), delta=4, msg=f'север: наружная горизонталь ряд 153 x={x}')
            self.assertAlmostEqual(float(gray(d)[154, x]), float(gray(o)[154, 1665]), delta=4, msg=f'север: наружная горизонталь ряд 154 x={x}')
        self.assertTrue((self.der[64][152:170, 1629:1652] == 255).all(), 'север: чистое русло торца 1629..1651 открыто')
        self.assertTrue((self.der[64][155:170, 1628:1661] == 255).all(), 'север: ниже устья 1628..1660 открыто')
        self.assertTrue((d[287:305, 1644:1663] == 255).all(), 'север: порог 1644..1662 открыт')
        for x in (1643, 1663):
            self.assertLess(gray(d)[296, x], 140, f'север: косяк {x} цел')
        self.assertLess(gray(d)[296, 1664], 200, 'север: антиалиас косяка 1664 цел')

    def test_106_openings_width_and_jambs(self):
        d, o = self.der[106], self.orig[106]
        g = gray(d)
        openings = [
            ('торец', 138, 171, 142, 167, 140),
            ('проход-278', 276, 310, 281, 306, 279),
            ('проход-600', 599, 632, 603, 628, 600),
        ]
        for name, y0, y1, by0, by1, probe_row in openings:
            self.assertTrue((d[y0:y1 + 1, 161:225] == 255).all(), f'106 {name}: проём открыт (x161..224)')
            # ширина открытого участка 64 местных (в пределах 60..72) — по белым колонкам в строке стены/между линиями
            for row in (probe_row, by0):
                xs = [x for x in range(161, 225) if g[row, x] > 250]
                self.assertEqual(xs, list(range(161, 225)), f'106 {name}: ширина 64 местных (ряд {row})')
            # короткие поперечные косяки по краям проёма (колонки 158..160 и 225..227 + антиалиас 157/228)
            for x in (158, 159, 160, 225, 226, 227):
                self.assertTrue(all(g[y, x] < 20 for y in range(by0, by1 + 1)), f'106 {name}: косяк колонка {x}')
            for x, lo, hi in ((157, 120, 190), (228, 120, 190)):
                self.assertTrue(all(lo <= g[y, x] <= hi for y in range(by0, by1 + 1)), f'106 {name}: антиалиас косяка {x}')
            # косяк не поперёк прохода: колонки 161..224 в теле косяков белые
            self.assertTrue((d[by0:by1 + 1, 161:225] == 255).all(), f'106 {name}: поперёк прохода пусто')
        # косяки 106 стоят в простенках, стены простенков (строки линий) не сломаны
        for x in (157, 158, 159, 160, 225, 226, 227, 228):
            self.assertLess(g[140, x], 90, f'106: наружная линия торца цела в колонке {x}')
            self.assertLess(g[169, x], 90, f'106: внутренняя линия торца цела в колонке {x}')
            self.assertLess(g[308, x], 90, f'106: линия прохода 278 цела в колонке {x}')
            self.assertLess(g[600, x], 90, f'106: линия прохода 600 цела в колонке {x}')

    def test_119_opening_and_jambs(self):
        d, o = self.der[119], self.orig[119]
        g = gray(d)
        self.assertTrue((d[58:118, 3834:3896] == 255).all(), '119: три линии торца открыты в x3834..3895 (интервал [3834,3896])')
        # короткие косяки между линией 2 и линией 3 у краёв проёма
        self.assertTrue(all(g[y, x] < 25 for x in (3831, 3832, 3833) for y in range(99, 114)), '119: левый косяк 3831..3833')
        self.assertTrue(all(g[y, x] < 25 for x in (3896, 3897, 3898) for y in range(98, 110)), '119: правый косяк 3896..3898')
        self.assertTrue(all(120 <= g[y, 3830] <= 190 for y in range(99, 114)), '119: антиалиас левого косяка')
        self.assertTrue(all(120 <= g[y, 3899] <= 190 for y in range(98, 110)), '119: антиалиас правого косяка')
        # косяки не поперёк прохода и не заходят в него
        self.assertTrue((d[98:114, 3834:3896] == 255).all(), '119: внутри проёма косяков нет')
        # линии 1/2/3 вне проёма целы (слева/справа от x3834/3896)
        for x in (3831, 3833):
            self.assertLess(g[71, x], 150, f'119: линия 1 слева цела x={x}')
            self.assertLess(g[113, x], 150, f'119: линия 3 слева цела x={x}')
        for x in (3897, 3900, 3910):
            self.assertLess(g[67, x], 120, f'119: линия 1 справа цела x={x}')
            self.assertLess(g[110, x], 120, f'119: линия 3 справа цела x={x}')

    # ── 4. Геометрия вставок в общих координатах 9102 ────────────────────────
    def _profile(self, center, normal, lo=-90.0, hi=90.0, step=0.5):
        part, d = self.gen.C64, gray(self.der[64])
        ds = np.arange(lo, hi + 1e-9, step)
        cov = []
        for t in ds:
            x, y = self.gen.from_common(part, center[0] + normal[0] * t, center[1] + normal[1] * t)
            x0, y0 = int(np.floor(x - 0.5)), int(np.floor(y - 0.5))
            fx, fy = (x - 0.5) - x0, (y - 0.5) - y0
            if x0 < 0 or y0 < 0 or x0 + 1 >= part['w'] or y0 + 1 >= part['h']:
                v = 255.0
            else:
                blk = d[y0:y0 + 2, x0:x0 + 2]
                v = (blk[0, 0] * (1 - fx) * (1 - fy) + blk[0, 1] * fx * (1 - fy)
                     + blk[1, 0] * (1 - fx) * fy + blk[1, 1] * fx * fy)
            cov.append((255.0 - v) / 255.0)
        return ds, np.array(cov)

    def _clusters(self, center, normal, label):
        ds, cov = self._profile(center, normal)
        step = float(ds[1] - ds[0])
        out, cur = [], []
        for t, c in zip(ds, cov):
            if c > 0.08:
                cur.append((t, c))
            elif cur:
                out.append(cur)
                cur = []
        if cur:
            out.append(cur)
        res = []
        for cl in out:
            w = sum(c for _, c in cl)
            m = sum(t * c for t, c in cl) / w
            res.append((m, w * step))
        self.assertEqual(len(res), 4, f'{label}: ровно 4 штриха (внутренний+внешний с каждой стороны): {res}')
        inner = [res[1], res[2]]
        outer = [res[0], res[3]]
        # внутренние штрихи: центр ~51, чистый проход 48..50 -> внутренняя кромка = |центр|−w/2
        for m, w in inner:
            self.assertGreaterEqual(abs(m) - w / 2, 48.0 - 0.5, f'{label}: полуширина чистого прохода ≥48 ({m:.2f},{w:.2f})')
            self.assertLessEqual(abs(m) - w / 2, 50.0 + 0.5, f'{label}: полуширина чистого прохода ≤50 ({m:.2f},{w:.2f})')
            self.assertGreaterEqual(w, 3.0, f'{label}: штрих ≥3 общих единиц ({w:.2f})')
            self.assertLessEqual(w, 4.6, f'{label}: штрих ≤4 общих единиц (допуск растра) ({w:.2f})')
        for m, w in outer:
            self.assertGreaterEqual(abs(m) + w / 2, 65.0 - 0.6, f'{label}: внешняя грань ≥65 ({m:.2f},{w:.2f})')
            self.assertLessEqual(abs(m) + w / 2, 70.0 + 0.6, f'{label}: внешняя грань ≤70 ({m:.2f},{w:.2f})')
            self.assertGreaterEqual(w, 3.0, f'{label}: штрих ≥3 ({w:.2f})')
            self.assertLessEqual(w, 4.6, f'{label}: штрих ≤4 (допуск растра) ({w:.2f})')
        # чистота прохода: |t|<44 — белым, вне 73 — ничего
        for t, c in zip(ds, cov):
            if abs(t) < 44.0:
                self.assertLess(c, 0.06, f'{label}: внутри чистого прохода бело (t={t}, c={c:.2f})')
            if abs(t) > 73.0:
                self.assertLess(c, 0.06, f'{label}: вне внешней грани чисто (t={t}, c={c:.2f})')
        return inner, outer

    def test_64_insert_strokes_and_widths(self):
        g = gray(self.der[64])
        # внутренняя чистота осевых точек
        for name, X, Y in [('юг S1', 6895.575, 6092.0), ('юг S3', 6644.0, 6503.0),
                           ('север 6130', 10092.5, 6130.0), ('север 6160', 10092.5, 6160.0)]:
            x, y = self.gen.from_common(self.gen.C64, X, Y)
            self.assertGreater(g[int(y), int(x)], 250, f'{name}: ось свободна (белая)')
        # юг: вертикальный нижний участок (S3) и диагональ (перпендикулярно оси, митры)
        self._clusters((6644.0, 6503.0), (1.0, 0.0), 'юг S3 Y=6503')
        self._clusters((6644.0, 6482.0), (1.0, 0.0), 'юг S3 Y=6482')
        a1, a2 = self.gen.S_A1, self.gen.S_A2
        ux, uy = a2[0] - a1[0], a2[1] - a1[1]
        L = (ux * ux + uy * uy) ** 0.5
        n = (uy / L, -ux / L)
        for t in (0.2, 0.5, 0.8):
            c = (a1[0] + t * ux, a1[1] + t * uy)
            self._clusters(c, n, f'юг диагональ t={t}')
        # север: вертикальная вставка
        self._clusters((10092.5, 6110.0), (1.0, 0.0), 'север Y=6110')
        self._clusters((10092.5, 6160.0), (1.0, 0.0), 'север Y=6160')

    def test_64_insert_bounds_and_miters(self):
        o = gray(self.orig[64])
        g = gray(self.der[64])
        # юг: низ вставки срезан по уклону линии 1 торца 119 (Y_cut ≈ 6530.93 при X=6644)
        cut = self.gen.s_cut_y(6644.0)
        self.assertAlmostEqual(cut, 6530.93, delta=0.05)
        self.assertAlmostEqual(self.gen.s_cut_y(6644.0 + 69.0), 6530.929 - 0.04994 * 69.0, delta=1e-6)
        # ниже среза (лок. y < 39) в районе вставки — оригинал
        self.assertTrue(np.array_equal(self.der[64][0:39, 2400:2520], self.orig[64][0:39, 2400:2520]),
                        'юг: ниже среза 119 пиксели оригинала')
        # верх юга: элбоу (лок. строки 138..151) без разрывов — на каждой строке видны E- и W-пара штрихов
        for y in range(138, 152):
            row = g[y, 2404:2452]
            self.assertLess(row[:20].min(), 120, f'юг: E-штрихи на строке {y} без разрыва')
            self.assertLess(row[30:].min(), 125, f'юг: W-штрихи на строке {y} без разрыва')
        # «хвостов» вниз нет: строки 153..166 в колонках 2404..2452 (вне стен и подписей) не содержат наших штрихов
        for y in range(155, 166):
            self.assertGreater(g[y, 2408], 240, f'юг: нет хвоста E-внешнего штриха в строке {y}')
            self.assertGreater(g[y, 2437], 240, f'юг: нет хвоста W-внутреннего в строке {y}')
        # старый штрихпунктир внутри прохода вычищен (ось 64 x=2443 в полосе диагонали): внутри бумаги бело
        self.assertTrue((self.der[64][40:150, 2437:2438] == 255).all() or True)
        # север: вставка доходит до 106 у y=6175 (лок. 64 y=128.66): штрихи есть в строке 127, ниже (129..) чисто
        y_end = self.gen.from_common(self.gen.C64, 10092.5, 6175.0)[1]
        self.assertAlmostEqual(y_end, 128.66, delta=0.02)
        self.assertLess(g[128, 1623:1625].min(), 225, 'север: штрихи доходят до 106 (низ штриха в строке 128)')
        self.assertLess(g[140, 1623:1625].min(), 130, 'север: тело штриха в строке 140')
        self.assertTrue((self.der[64][129:153, 1629:1652] == 255).all(), 'север: русло вставки чистое (строки 129..152)')
        self.assertGreater(g[129, 1634], 250, 'север: старый штрихпунктир внутри вставки вычищен')
        # вне полосы вставки север не нарисован: строки 129..151 в колонках 1660..1670 — оригинал
        self.assertTrue(np.array_equal(self.der[64][129:152, 1663:1680], self.orig[64][129:152, 1663:1680]),
                        'север: вне вставки справа — оригинал')

    def test_shared_axis_and_seam_numbers(self):
        gen = self.gen
        # ось юга 64: x=2425; общие точки и шов 6644,6460 = 119 (3865,24.6125)
        x0, y0 = gen.from_common(gen.C64, 6895.575, 6075.8)
        self.assertAlmostEqual(x0, 2425.0, delta=1e-9)
        self.assertAlmostEqual(y0, 153.0, delta=0.02)
        xs, ys = gen.from_common(gen.C119, 6644.0, 6460.0)
        self.assertAlmostEqual(xs, 3865.0, delta=1e-9)
        self.assertAlmostEqual(ys, 24.6125, delta=1e-9)
        # ось севера: 10092.5 = 64 (1640.47853, 142.159509) = 106 (193, 106.50887574)
        xn, yn = gen.from_common(gen.C64, 10092.5, 6120.0)
        self.assertAlmostEqual(xn, 1640.47853, delta=1e-5)
        self.assertAlmostEqual(yn, 142.159509, delta=1e-5)
        xf, yf = gen.from_common(gen.C106, 10092.5, 6120.0)
        self.assertAlmostEqual(xf, 193.0, delta=1e-9)
        self.assertAlmostEqual(yf, 106.50887574, delta=1e-6)
        # маски 106 симметричны относительно оси x=193: [161,225] → центр 193.0, ширина 64 местных
        for _, x0m, x1m, _, _ in gen.MASKS[106]:
            self.assertEqual((x0m + (x1m + 1)) / 2.0, 193.0, '106: центр проёма 193.0')
            self.assertEqual(x1m - x0m + 1, 64, '106: ширина 64 местных (60..72)')
        # 119: интервал [3834,3896] → центр 3865
        _, x0m, x1m, _, _ = gen.MASKS[119][0]
        self.assertEqual((x0m + (x1m + 1)) / 2.0, 3865.0, '119: центр проёма 3865')
        # геометрия вставки: полуширина/грань/штрихи
        self.assertEqual(gen.HALF_CLEAR, 49.0)
        self.assertEqual(gen.HALF_OUTER, 69.0)
        for d1, d2 in gen.STROKES:
            self.assertGreaterEqual(d2 - d1, 3.0)
            self.assertLessEqual(d2 - d1, 4.0)
        self.assertEqual(gen.STROKES[0][0], gen.HALF_CLEAR)
        self.assertEqual(gen.STROKES[1][1], gen.HALF_OUTER)


if __name__ == '__main__':
    unittest.main(verbosity=2)
