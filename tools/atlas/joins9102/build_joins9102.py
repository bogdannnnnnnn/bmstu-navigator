#!/usr/bin/env python3
"""Генератор производных листов сборки 9102 (ГУК, 2 этаж) — стыки 64↔119 (юг) и 64↔106 (север).

Источник: оригиналы public/atlas/{64,119,106}.webp (не изменяются). Результат:
public/plans/9102/{64,119,106}.webp — lossless WebP, пиксельно идентичны оригиналам
вне узких масок (проёмы, короткие косяки) и следов вставок (контур коридоров на листе 64).

Проект Astra: .studio/nav-ref/p7/9102.md; решения:
  * порог 106 y1568 (y 1531..1602, x193 — длинная центральная риска) НЕ трогается
    (.studio/nav-ref/p7/north-door.png);
  * 119: открыты только три наклонные линии торца x∈[3834,3896] y∈[58,117];
    существующий порог y223..250 между косяками x3819..3905 не тронут (.studio/nav-ref/p7/south-door.png).

Запуск:
  .studio/atlas/venv/bin/python -B navigator/tools/atlas/joins9102/build_joins9102.py
  ... --qa .studio/qa/navigator/p7/ink   # + контрольные рендеры совмещения 9102 (без синей линии)
  ... --check                            # сверить файлы на диске с детерминированной сборкой
"""
import argparse
import json
import os
import sys

import numpy as np
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
NAV = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
ROOT = os.path.dirname(NAV)
SRC_DIR = os.path.join(NAV, 'public', 'atlas')
DST_DIR = os.path.join(NAV, 'public', 'plans', '9102')
COMPOSITES = os.path.join(NAV, 'public', 'data', 'composites.json')

# ── Листы и преобразования (composites.json, сборка 9102) ───────────────────
# 64: rotate 180, scale 4.075, offset [86.25, 0]; 119: 1.6, [460, 6420.62]; 106: 1.69, [9766.33, 5940].
C64 = {'level': 64, 'ox': 86.25, 'oy': 0.0, 'scale': 4.075, 'w': 4096, 'h': 1644, 'rotate': 180}
C119 = {'level': 119, 'ox': 460.0, 'oy': 6420.62, 'scale': 1.6, 'w': 4096, 'h': 3593, 'rotate': 0}
C106 = {'level': 106, 'ox': 9766.33, 'oy': 5940.0, 'scale': 1.69, 'w': 4096, 'h': 3700, 'rotate': 0}


def to_common(part, x, y):
    """Локальные координаты листа (px) → общие координаты сборки 9102."""
    if part['rotate'] == 180:
        return (part['ox'] + (part['w'] - x) * part['scale'], part['oy'] + (part['h'] - y) * part['scale'])
    return (part['ox'] + x * part['scale'], part['oy'] + y * part['scale'])


def from_common(part, X, Y):
    """Общие координаты сборки 9102 → локальные координаты листа (px, без округления)."""
    if part['rotate'] == 180:
        return (part['w'] - (X - part['ox']) / part['scale'], part['h'] - (Y - part['oy']) / part['scale'])
    return ((X - part['ox']) / part['scale'], (Y - part['oy']) / part['scale'])


# ── Маски проёмов (пиксельные индексы, включительно) ────────────────────────
# 64 юг: торец — колонки 2414..2436, ряды 151..169 (косяк 2412..2413 и реальный косяк/простенок
#   2437..2441 с линиями торца остаются нетронутыми); порог y∈[284,300] — колонки 2414..2434
#   между косяками 2413 и 2435 (ряды 283..300).
# 64 север: торец — колонки 1628..1660 (в пределах реальных косяков 1626..1627 и 1661..1662),
#   ряды 152..169; порог x∈[1644,1662] — ряды 287..304 (косяки 1643 и 1663..1664).
# 119: три наклонные линии торца — колонки 3834..3895 (интервал x∈[3834,3896], центр 3865), ряды 58..117.
# 106: три проёма шириной 64 местных (колонки 161..224, центр x=193.0, в пределах косяков 149/237):
#   торец — ряды 138..171; проход y≈278..309 — 276..310; проход y≈600..630 — 599..632.
#   Порог y1568 (x192..194, y1531..1602) и косяки 148..150 / 236..238 НЕ трогаются.
MASKS = {
    64: [
        ('south-торец', 2414, 2436, 151, 169),
        ('south-порог', 2414, 2434, 283, 300),
        ('north-торец', 1628, 1660, 152, 169),
        ('north-порог', 1644, 1662, 287, 304),
    ],
    119: [
        ('торец-3-линии', 3834, 3895, 58, 117),
    ],
    106: [
        ('торец', 161, 224, 138, 171),
        ('проход-278', 161, 224, 276, 310),
        ('проход-600', 161, 224, 599, 632),
    ],
}

# ── Короткие поперечные косяки в проёмах 106 и 119 (просьба Astra) ──────────
# Как в соседних проходах: короткая поперечная линия только по толщине двойной перегородки,
# не поперёк прохода. Тон: 3 тёмные колонки (2..4) + светлая антиалиасная (150..160), как у
# исходных косяков 106 (x148..150/236..238) и риски 119 (x3844..3846).
JAMB_INK = 3
JAMB_EDGE = 152
JAMB_106 = [
    # (имя проёма, x-интервал [x0,x1], y-интервал [y0,y1] — тело между линиями перегородки)
    ('торец', 161.0, 225.0, 142, 167),
    ('проход-278', 161.0, 225.0, 281, 306),
    ('проход-600', 161.0, 225.0, 603, 628),
]
JAMB_119 = [
    # края интервала x∈[3834,3896]; тело между линией 2 и линией 3 торца (ряды 98..113 / 97..109)
    ('левый', 3834.0, 98, 113),
    ('правый', 3896.0, 97, 109),
]

# ── Геометрия вставок (общие единицы сборки 9102) ───────────────────────────
# Полуширина чистого прохода 49 (48..50), внешняя грань 69 (65..70), два штриха по 4 (3..4):
# внутренний [49,53], внешний [65,69]; просвет между штрихами 12 общих единиц.
HALF_CLEAR = 49.0
HALF_OUTER = 69.0
STROKES = ((49.0, 53.0), (65.0, 69.0))

# Юг: ось (6895.575, y_top) → (6895.575, 6100) → (6644, 6460) → (6644, до уклона 119).
# Автор: (6895.575,6075.8) → (6895.575,6100) → (6644,6460) → (6644,≈6530).
S_AXIS_X = 6895.575
S_A1 = (6895.575, 6100.0)
S_A2 = (6644.0, 6460.0)
# Срез сверху — по верхней кромке линии торца 64 (ряд 151, лок. y=151.0): оригинальные линии
# торца (ряды 151..152) и простенок 2437..2441 остаются нетронутыми; штрихи вставки доходят до
# низа ряда 152 и стыкуются с линией торца.
S_PAPER_MAX_Y = 151.0
S_INK_MAX_Y = 153.0
# Начало обеих линий и бумаги — выше обеих митр у A1 (митры: Y 6078.28…6121.72), иначе
# вертикальный участок разворачивается назад и рвётся на локальной строке y≈143.
S_EXTEND_Y = 6070.0
# Уклон 119: линия 1 торца (y=68.943−0.04994·(x−3865) в лок. 119) в общих координатах:
# Y = 6530.929 − 0.04994·(X − 6644). Ей срезаны боковые стенки вставки.
S_CUT_X0, S_CUT_Y0, S_CUT_SLOPE = 6644.0, 6530.929, -0.04994
# Север: ось x=10092.5 (64 лок. 1640.47853 = 106 лок. 193.0), от торца дворца до 106 у y=6175.
N_AXIS_X = 10092.5
N_PAPER_MAX_Y = 153.0   # верхняя кромка линии торца 64 (ряд 153)
N_INK_MAX_Y = 155.0     # штрихи доходят до низа ряда 154 — соединяются с линией торца
N_END_Y = 6175.0        # внешняя грань стены 106 (лок. 106 y=139.05); шов (10092.5, 6120)


def s_cut_y(X):
    return S_CUT_Y0 + S_CUT_SLOPE * (X - S_CUT_X0)


def _miter_k():
    """Коэффициент митры для излома осей (вертикаль → диагональ → вертикаль)."""
    ux = S_A2[0] - S_A1[0]
    uy = S_A2[1] - S_A1[1]
    L = (ux * ux + uy * uy) ** 0.5
    ux, uy = ux / L, uy / L
    nx, ny = uy, -ux                      # нормаль E-стороны диагонали (0.81968, 0.57282)
    return ((1.0 + nx) / (1.0 + nx), ny / (1.0 + nx))  # (1.0, 0.31479)


def south_axis_common():
    return [(S_AXIS_X, (C64['h'] - S_PAPER_MAX_Y) * C64['scale']), S_A1, S_A2, (S_A2[0], s_cut_y(S_A2[0]))]


def build_south_polygons():
    """Полигоны бумаги и чёрных штрихов в общих координатах (без обрезки сверху — клип при растеризации)."""
    kx, ky = _miter_k()
    y0 = S_EXTEND_Y
    ax = S_AXIS_X
    paper = [
        # Q1 — вертикальная полоса до митры в A1
        [(ax - HALF_OUTER, y0), (ax + HALF_OUTER, y0),
         (S_A1[0] + HALF_OUTER * kx, S_A1[1] + HALF_OUTER * ky),
         (S_A1[0] - HALF_OUTER * kx, S_A1[1] - HALF_OUTER * ky)],
        # Q2 — диагональ между митрами A1 и A2
        [(S_A1[0] + HALF_OUTER * kx, S_A1[1] + HALF_OUTER * ky),
         (S_A2[0] + HALF_OUTER * kx, S_A2[1] + HALF_OUTER * ky),
         (S_A2[0] - HALF_OUTER * kx, S_A2[1] - HALF_OUTER * ky),
         (S_A1[0] - HALF_OUTER * kx, S_A1[1] - HALF_OUTER * ky)],
        # Q3 — до среза по уклону 119
        [(S_A2[0] - HALF_OUTER * kx, S_A2[1] - HALF_OUTER * ky),
         (S_A2[0] + HALF_OUTER * kx, S_A2[1] + HALF_OUTER * ky),
         (S_A2[0] + HALF_OUTER, s_cut_y(S_A2[0] + HALF_OUTER)),
         (S_A2[0] - HALF_OUTER, s_cut_y(S_A2[0] - HALF_OUTER))],
    ]
    ink = []
    for s in (+1.0, -1.0):
        for d1, d2 in STROKES:
            def pt_start(d):
                return (ax + s * d, y0)
            def pt_m1(d):
                return (S_A1[0] + s * d * kx, S_A1[1] + s * d * ky)
            def pt_m2(d):
                return (S_A2[0] + s * d * kx, S_A2[1] + s * d * ky)
            def pt_end(d):
                X = S_A2[0] + s * d
                return (X, s_cut_y(X))
            ink.append([pt_start(d1), pt_m1(d1), pt_m2(d1), pt_end(d1),
                        pt_end(d2), pt_m2(d2), pt_m1(d2), pt_start(d2)])
    return paper, ink


def build_north_polygons():
    """Бумага от верхней кромки ряда 153; штрихи — до низа ряда 154 (стык с линией торца)."""
    y_paper = (C64['h'] - N_PAPER_MAX_Y) * C64['scale']
    y_ink = (C64['h'] - N_INK_MAX_Y) * C64['scale']
    ye = N_END_Y
    ax = N_AXIS_X
    paper = [[(ax - HALF_OUTER, y_paper), (ax + HALF_OUTER, y_paper), (ax + HALF_OUTER, ye), (ax - HALF_OUTER, ye)]]
    ink = []
    for s in (+1.0, -1.0):
        for d1, d2 in STROKES:
            x1, x2 = ax + s * d1, ax + s * d2
            ink.append([(x1, y_ink), (x2, y_ink), (x2, ye), (x1, ye)])
    return paper, ink


# ── Растеризация: суперсэмплинг, точки — в локальных пикселях листа 64 ──────
def _points_in_poly(px, py, poly):
    inside = np.zeros(px.shape, dtype=bool)
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % n]
        if y1 == y2:
            continue
        cond = ((y1 > py) != (y2 > py)) & (px < (x2 - x1) * (py - y1) / (y2 - y1) + x1)
        inside ^= cond
    return inside


def _coverage(polys_local, bbox, ymax=None, samples=16):
    """Доля покрытия пикселей bbox=(x0,y0,x1,y1) объединением полигонов (лок. px); опц. клип y<=ymax."""
    x0, y0, x1, y1 = bbox
    w, h = x1 - x0, y1 - y0
    off = (np.arange(samples) + 0.5) / samples
    sx, sy = np.meshgrid(off, off)
    sx = sx.ravel()
    sy = sy.ravel()
    gx = (x0 + np.arange(w))[:, None] + sx[None, :]
    gy = (y0 + np.arange(h))[:, None] + sy[None, :]
    px = np.broadcast_to(gx[None, :, :], (h, w, sx.size)).ravel()
    py = np.broadcast_to(gy[:, None, :], (h, w, sx.size)).ravel()
    hit = np.zeros(px.shape, dtype=bool)
    for poly in polys_local:
        hit |= _points_in_poly(px, py, poly)
    if ymax is not None:
        hit &= (py <= ymax)
    return hit.reshape(h, w, sx.size).mean(axis=2)


def _local_polys(polys_common):
    return [[from_common(C64, X, Y) for (X, Y) in poly] for poly in polys_common]


def _bbox_local(polys_local, pad=1):
    xs = [p[0] for poly in polys_local for p in poly]
    ys = [p[1] for poly in polys_local for p in poly]
    return (max(0, int(np.floor(min(xs))) - pad), max(0, int(np.floor(min(ys))) - pad),
            min(C64['w'], int(np.ceil(max(xs))) + pad), min(C64['h'], int(np.ceil(max(ys))) + pad))


def draw_insert(arr, paper_common, ink_common, paper_ymax, ink_ymax, samples=16):
    """Нанести вставку на массив RGB (in-place). Вне bbox массива пиксели не меняются.

    Композитинг: бумага (белая 255) с покрытием p, затем чистый чёрный штрих (0) с покрытием k:
    res = (orig·(1−p) + 255·p)·(1−k).
    """
    paper_local = _local_polys(paper_common)
    ink_local = _local_polys(ink_common)
    bbox = _bbox_local(paper_local + ink_local)
    x0, y0, x1, y1 = bbox
    if x1 <= x0 or y1 <= y0:
        return bbox, 0, 0
    p = _coverage(paper_local, bbox, paper_ymax, samples)
    k = _coverage(ink_local, bbox, ink_ymax, samples)
    sub = arr[y0:y1, x0:x1].astype(np.float64)
    paper = sub * (1.0 - p[:, :, None]) + 255.0 * p[:, :, None]
    res = paper * (1.0 - k[:, :, None])
    res = np.rint(np.clip(res, 0.0, 255.0)).astype(np.uint8)
    arr[y0:y1, x0:x1] = res
    return bbox, int((p > 0).sum()), int((k > 0).sum())


def _paint_cols(arr, cols, rows, value, alpha_by_col=None):
    """Покрасить колонки cols (диапазон/список) в рядах rows в серый value (RGB)."""
    for c in cols:
        a = 1.0 if alpha_by_col is None else alpha_by_col.get(c, 1.0)
        for y in rows:
            old = arr[y, c].astype(np.float64)
            arr[y, c] = np.rint(np.clip(old * (1.0 - a) + value * a, 0, 255)).astype(np.uint8)


def draw_jambs_106(arr):
    """Короткие поперечные косяки в трёх проёмах 106 (в пределах простенков, не поперёк прохода)."""
    for name, x0, x1, y0, y1 in JAMB_106:
        lx = int(round(x0)) - 1          # левый край проёма x0: тёмные колонки x0-3..x0-1, антиалиас x0-4
        rx = int(round(x1))              # правый край проёма x1: тёмные x1..x1+2, антиалиас x1+3
        # слева от проёма
        _paint_cols(arr, [lx - 3], range(y0, y1 + 1), JAMB_EDGE)
        _paint_cols(arr, [lx - 2, lx - 1, lx], range(y0, y1 + 1), JAMB_INK)
        # справа от проёма
        _paint_cols(arr, [rx, rx + 1, rx + 2], range(y0, y1 + 1), JAMB_INK)
        _paint_cols(arr, [rx + 3], range(y0, y1 + 1), JAMB_EDGE)


def draw_jambs_119(arr):
    """Короткие косяки торца 119: только между линией 2 и линией 3 (толщина перегородки)."""
    for name, x_edge, y0, y1 in JAMB_119:
        if name == 'левый':
            _paint_cols(arr, [3830], range(y0, y1 + 1), 152)
            _paint_cols(arr, [3831, 3832, 3833], range(y0, y1 + 1), 4)
        else:
            _paint_cols(arr, [3896, 3897, 3898], range(y0, y1 + 1), 4)
            _paint_cols(arr, [3899], range(y0, y1 + 1), 158)


def draw_north_connector(arr, orig):
    """Короткая горизонталь наружной линии торца 64 от левого косяка (x1661) до наружной грани
    двойной стены вставки (x1657.41): ряды 153..154, колонки 1657..1660. Цвет — как у линии торца."""
    col153 = np.median(orig[153, 1663:1671, 0]).astype(np.uint8)
    col154 = np.median(orig[154, 1663:1671, 0]).astype(np.uint8)
    x_from = from_common(C64, N_AXIS_X + HALF_OUTER, (C64['h'] - N_PAPER_MAX_Y) * C64['scale'])[0]
    for c in range(1657, 1661):
        cov = max(0.0, min(c + 1.0, 1661.0) - max(float(c), x_from))
        if cov <= 1e-6:
            continue
        for y, val in ((153, int(col153)), (154, int(col154))):
            old = arr[y, c].astype(np.float64)
            arr[y, c] = np.rint(np.clip(old * (1.0 - cov) + val * cov, 0, 255)).astype(np.uint8)


def apply_masks(arr, masks):
    stats = []
    for name, x0, x1, y0, y1 in masks:
        sub = arr[y0:y1 + 1, x0:x1 + 1]
        before = int((sub.mean(axis=2) < 128).sum())
        arr[y0:y1 + 1, x0:x1 + 1] = 255
        stats.append({'name': name, 'box': [int(x0), int(x1), int(y0), int(y1)], 'ink_px_cleared': before})
    return stats


def build_sheet(level, src_dir=SRC_DIR):
    src_path = os.path.join(src_dir, f'{level}.webp')
    orig = np.asarray(Image.open(src_path).convert('RGB')).copy()
    arr = orig.copy()
    stats = {'level': level, 'masks': apply_masks(arr, MASKS[level])}
    if level == 64:
        s_paper, s_ink = build_south_polygons()
        sb, _, _ = draw_insert(arr, s_paper, s_ink, S_PAPER_MAX_Y, S_INK_MAX_Y)
        n_paper, n_ink = build_north_polygons()
        nb, _, _ = draw_insert(arr, n_paper, n_ink, N_PAPER_MAX_Y, N_INK_MAX_Y)
        draw_north_connector(arr, orig)
        stats['insert_bbox'] = {'south': [int(v) for v in sb], 'north': [int(v) for v in nb]}
    elif level == 106:
        draw_jambs_106(arr)
    elif level == 119:
        draw_jambs_119(arr)
    diff = np.any(arr != orig, axis=2)
    ys, xs = np.nonzero(diff)
    stats['changed_px'] = int(diff.sum())
    stats['changed_bbox'] = [int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())] if len(xs) else None
    return arr, orig, stats


def save_lossless(arr, path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    Image.fromarray(arr).save(path, 'WEBP', lossless=True, quality=100, method=6)
    back = np.asarray(Image.open(path).convert('RGB'))
    if back.shape != arr.shape or not np.array_equal(back, arr):
        raise RuntimeError(f'{path}: lossless-кодирование не совпало с исходным массивом')


# ── Контрольный рендер совмещения 9102 (без синей линии UI) ─────────────────
def load_composite(comp_id=9102):
    with open(COMPOSITES, encoding='utf-8') as f:
        return json.load(f)


def _part_transform(part, crop, zoom, layout):
    """PIL-коэффициенты (a,b,c,d,e,f): непрерывные локальные координаты источника по пикселю кропа.

    PIL для AFFINE берёт непрерывную координату источника как a*(x+0.5)+c (пиксель кропа x — центр x+0.5),
    поэтому c — смещение в локальных координатах листа (0..w), без полупиксельных поправок.
    """
    X0, Y0 = crop[0], crop[1]
    sc = layout['scale']
    zs = zoom * sc
    ox, oy = layout['ox'], layout['oy']
    if layout['rotate'] == 0:
        return (1.0 / zs, 0.0, (X0 - ox) / sc, 0.0, 1.0 / zs, (Y0 - oy) / sc)
    w, h = layout['w'], layout['h']
    return (-1.0 / zs, 0.0, w - (X0 - ox) / sc, 0.0, -1.0 / zs, h - (Y0 - oy) / sc)


def render_composite_crop(data, crop, zoom, src_map, part_ids=(119, 64, 106)):
    """Кроп сборки 9102 в общих координатах (X0,Y0)-(X1,Y1), zoom px на общую единицу.

    src_map: {'dims': {level: (w,h)}, level: путь к webp}. Порядок частей и клипы — как в
    composites.json/9102: south (119) x<XL, tower (76) XL..XR, north (106) x≥XR, palace (64)
    повёрнутый прямоугольник. Смешивание multiply на белом листе.
    """
    comp = next(c for c in data['composites'] if c['id'] == 9102)
    parts = {p['level']: p for p in comp['parts']}
    tower_off = parts[76]['offset']
    XL = tower_off[0] + data['anchors']['left'][0]
    XR = tower_off[0] + data['anchors']['right'][0]
    X0, Y0, X1, Y1 = crop
    W, H = int(round((X1 - X0) * zoom)), int(round((Y1 - Y0) * zoom))
    out = np.full((H, W, 3), 255.0)
    xs = X0 + (np.arange(W) + 0.5) / zoom
    ys = Y0 + (np.arange(H) + 0.5) / zoom
    XX, YY = np.meshgrid(xs, ys)
    clip = {
        119: XX < XL,
        106: XX >= XR,
        64: (XX >= C64['ox']) & (XX <= C64['ox'] + C64['w'] * C64['scale']) & (YY >= 0) & (YY <= C64['h'] * C64['scale']),
    }
    for level in part_ids:
        p = parts[level]
        lay = {'scale': p['scale'], 'ox': p['offset'][0], 'oy': p['offset'][1], 'rotate': p.get('rotate', 0),
               'w': src_map['dims'][level][0], 'h': src_map['dims'][level][1]}
        im = Image.open(src_map[level]).convert('RGB')
        warped = im.transform((W, H), Image.AFFINE, _part_transform(p, crop, zoom, lay),
                              resample=Image.BICUBIC, fillcolor=(255, 255, 255))
        warped = np.asarray(warped, dtype=np.float64)
        m = clip[level][:, :, None]
        out = np.where(m, out * warped / 255.0, out)
    return np.clip(np.rint(out), 0, 255).astype(np.uint8)


def _axis_overlay(img, crop, zoom, points_common, segments):
    """Тонкая контрольная ось (маджента) и узлы поверх кропа; синяя линия UI не рисуется."""
    pil = Image.fromarray(img)
    d = ImageDraw.Draw(pil)
    X0, Y0 = crop[0], crop[1]
    def px(p):
        return ((p[0] - X0) * zoom, (p[1] - Y0) * zoom)
    for seg in segments:
        d.line([px(p) for p in seg], fill=(226, 0, 122), width=1)
    for p in points_common:
        x, y = px(p)
        r = 4
        d.ellipse([x - r, y - r, x + r, y + r], outline=(0, 120, 40), width=2)
    return np.asarray(pil)


def qa_renders(qa_dir, data, results):
    """До/после и макро обеих вставок в совмещении; с контрольной осью — в qa_dir."""
    dims = {p['level']: (p['w'], p['h']) for p in (C64, C119, C106)}
    before_map = {'dims': dims, 64: os.path.join(SRC_DIR, '64.webp'),
                  119: os.path.join(SRC_DIR, '119.webp'), 106: os.path.join(SRC_DIR, '106.webp')}
    after_map = {'dims': dims, 64: os.path.join(DST_DIR, '64.webp'),
                 119: os.path.join(DST_DIR, '119.webp'), 106: os.path.join(DST_DIR, '106.webp')}

    SOUTH = (6500, 5990, 7060, 6720)      # 560×730 общих единиц, zoom 2 → 1120×1460
    NORTH = (9800, 5900, 10420, 6420)     # 620×520, zoom 2 → 1240×1040
    MACRO_S = (6530, 6040, 7010, 6660)    # 480×620, zoom 3 → 1440×1860 (вся длинная вставка)
    MACRO_N = (9880, 6010, 10290, 6430)   # 410×420, zoom 3 → 1230×1260 (торец 64 + вставка + 106)
    AXIS_S = (6530, 6040, 7010, 6660)
    AXIS_N = (9900, 6040, 10260, 6360)    # 360×320, zoom 4 → 1440×1280
    os.makedirs(qa_dir, exist_ok=True)

    def save(arr, name):
        Image.fromarray(arr).save(os.path.join(qa_dir, name), optimize=True)

    for tag, crop, zoom in (('south', SOUTH, 2), ('north', NORTH, 2)):
        for state, smap in (('before', before_map), ('after', after_map)):
            save(render_composite_crop(data, crop, zoom, smap), f'{tag}-{state}.png')
    save(render_composite_crop(data, MACRO_S, 3, before_map), 'south-macro-before.png')
    save(render_composite_crop(data, MACRO_N, 3, before_map), 'north-macro-before.png')
    save(render_composite_crop(data, MACRO_S, 3, after_map), 'south-macro.png')
    save(render_composite_crop(data, MACRO_N, 3, after_map), 'north-macro.png')

    def overlay(tag, crop, zoom, kind):
        base = render_composite_crop(data, crop, zoom, after_map)
        if kind == 'south':
            axis = south_axis_common()
            local64 = [to_common(C64, 2425.0, 310.0), to_common(C64, 2425.0, 200.0), to_common(C64, 2425.0, 153.0)]
            local119 = [to_common(C119, 3865.0, 24.6125), to_common(C119, 3865.0, 68.943), to_common(C119, 3850.0, 170.0)]
            nodes = [to_common(C64, 2425.0, 310.0), to_common(C64, 2425.0, 290.0), to_common(C64, 2425.0, 153.0),
                     S_A1, S_A2, (6644.0, s_cut_y(6644.0)), to_common(C119, 3865.0, 24.6125), to_common(C119, 3850.0, 170.0)]
            segs = [local64, axis, local119]
        else:
            axis = [(N_AXIS_X, (C64['h'] - N_PAPER_MAX_Y) * C64['scale']), (N_AXIS_X, N_END_Y)]
            local64 = [to_common(C64, 1640.47853, 310.0), to_common(C64, 1653.0, 296.0),
                       to_common(C64, 1640.47853, 214.0), to_common(C64, 1640.47853, 142.159509),
                       to_common(C64, 1640.47853, 153.0)]
            local106 = [to_common(C106, 193.0, 106.508876), to_common(C106, 193.0, 1568.0), to_common(C106, 193.0, 1745.0)]
            nodes = [to_common(C64, 1654.0, 310.0), to_common(C64, 1653.0, 296.0), to_common(C64, 1640.47853, 214.0),
                     (N_AXIS_X, (C64['h'] - N_PAPER_MAX_Y) * C64['scale']),
                     to_common(C64, 1640.47853, 142.159509), (N_AXIS_X, 6120.0),
                     (N_AXIS_X, N_END_Y), to_common(C106, 193.0, 106.508876)]
            segs = [local64, axis, local106]
        save(_axis_overlay(base, crop, zoom, nodes, segs), f'{tag}-axis.png')

    overlay('south', AXIS_S, 3, 'south')
    overlay('north', AXIS_N, 4, 'north')

    report = {
        'composite': 9102,
        'crops_common': {'south': SOUTH, 'north': NORTH, 'south_macro': MACRO_S, 'north_macro': MACRO_N},
        'sheets': {str(k): v for k, v in results.items()},
        'files': sorted(os.listdir(qa_dir)),
    }
    with open(os.path.join(qa_dir, 'report.json'), 'w', encoding='utf-8') as f:
        json.dump(report, f, ensure_ascii=False, indent=1)
    return report


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--out-dir', default=DST_DIR)
    ap.add_argument('--qa', default=None, help='каталог контрольных рендеров совмещения (напр. .studio/qa/navigator/p7/ink)')
    ap.add_argument('--check', action='store_true', help='только сверить производные на диске с детерминированной сборкой')
    args = ap.parse_args(argv)
    results = {}
    ok = True
    for level in (64, 119, 106):
        arr, orig, stats = build_sheet(level)
        dst = os.path.join(args.out_dir, f'{level}.webp')
        if args.check:
            if not os.path.exists(dst):
                print(f'{level}: НЕТ файла {dst}')
                ok = False
                continue
            cur = np.asarray(Image.open(dst).convert('RGB'))
            same = cur.shape == arr.shape and np.array_equal(cur, arr)
            print(f'{level}: {"OK" if same else "РАСХОЖДЕНИЕ"} ({dst})')
            ok = ok and same
        else:
            save_lossless(arr, dst)
            print(f'{level}: {dst}  изменено пикселей {stats["changed_px"]}  bbox {stats["changed_bbox"]}')
        results[level] = stats
    if args.qa and not args.check:
        qa_dir = args.qa if os.path.isabs(args.qa) else os.path.join(ROOT, args.qa)
        rep = qa_renders(qa_dir, load_composite(), results)
        print(f'QA: {qa_dir} ({len(rep["files"])} файлов)')
    if args.check and not ok:
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
