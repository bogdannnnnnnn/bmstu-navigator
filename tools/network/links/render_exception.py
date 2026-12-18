#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""PNG-исключение: два фрагмента на одном листе.
Слева — лист 122: обе надписи 501ю/502ю, особая лестница s:122:tip и текущие подходы от неё.
Справа — лист 118: проблемный шов j:118:links_seam (4003,1586) на внешнем поле за контуром;
                фиктивный walk удалён, связь только guide.
Выход: .studio/qa/navigator/p2/links/exception.png
"""
import json
import os
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas')
NET = os.path.join(ROOT, 'navigator', 'public', 'network')
OUT = os.path.join(ROOT, '.studio', 'qa', 'navigator', 'p2', 'links', 'exception.png')

W, H = 1900, 1420
BG = (247, 248, 251)
INK = (21, 32, 55)
BLUE = (37, 95, 245)
RED = (214, 40, 40)
PURPLE = (132, 52, 175)
ORANGE = (224, 125, 20)
GRAY = (95, 107, 124)


def font(sz, bold=False):
    paths = ['/System/Library/Fonts/Supplemental/Arial Bold.ttf' if bold else '/System/Library/Fonts/Supplemental/Arial.ttf',
             '/System/Library/Fonts/Supplemental/Arial.ttf', '/Library/Fonts/Arial.ttf']
    for p in paths:
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, sz)
            except Exception:
                pass
    return ImageFont.load_default()


def wrap(dr, text, x, y, width, f, fill=INK, line_h=None):
    line_h = line_h or (f.size + 4)
    words = text.split()
    line = ''
    yy = y
    for w in words:
        test = (line + ' ' + w).strip()
        if dr.textlength(test, font=f) <= width:
            line = test
        else:
            dr.text((x, yy), line, fill=fill, font=f)
            yy += line_h
            line = w
    if line:
        dr.text((x, yy), line, fill=fill, font=f)
        yy += line_h
    return yy


def badge(dr, xy, text, f, fill, color=INK, pad=4, radius=5):
    x, y = xy
    tw = dr.textlength(text, font=f)
    dr.rounded_rectangle([x, y, x + tw + 2 * pad, y + f.size + 2 * pad - 1], radius=radius, fill=fill)
    dr.text((x + pad, y + pad - 1), text, fill=color, font=f)


def leader(dr, p1, p2, color=GRAY, width=2):
    dr.line([p1, p2], fill=color, width=width)
    r = 4
    dr.ellipse([p2[0] - r, p2[1] - r, p2[0] + r, p2[1] + r], fill=color)


def main():
    tower = json.load(open(os.path.join(NET, 'tower.json'), encoding='utf-8'))
    links = json.load(open(os.path.join(NET, 'links.json'), encoding='utf-8'))
    by = {n['id']: n for n in tower['nodes'] + links['nodes']}
    canvas = Image.new('RGB', (W, H), BG)
    dr = ImageDraw.Draw(canvas, 'RGBA')
    f_h1 = font(25, True); f_h2 = font(19, True); f_txt = font(15); f_small = font(13); f_bold = font(15, True)
    f_label = font(16, True); f_tiny = font(12)

    # ================= header =================
    dr.rectangle([0, 0, W, 64], fill=INK)
    dr.text((24, 16), 'links · exception.png: 502ю/501ю на листе 122 (слева) и проблемный шов 118 (справа)',
            fill=(255, 255, 255), font=f_h1)

    # ================= LEFT PANEL: sheet 122 =================
    lx, ly, lw, lh = 24, 84, 1000, 1290
    dr.rounded_rectangle([lx, ly, lx + lw, ly + lh], radius=10, fill=(255, 255, 255), outline=(214, 220, 232), width=2)
    dr.text((lx + 16, ly + 12), 'ЛЕВЫЙ ФРАГМЕНТ · лист 122 (южное крыло, 5 этаж): 501ю и 502ю, особая лестница', fill=INK, font=f_h2)

    # crop 122: x 40..920, y 360..2460
    cx0, cy0, cx1, cy1 = 50, 360, 900, 2460
    im = Image.open(os.path.join(ATLAS, '122.webp')).convert('RGB').crop((cx0, cy0, cx1, cy1))
    sc = min(470 / im.width, 1110 / im.height)
    im = im.resize((int(im.width * sc), int(im.height * sc)), Image.LANCZOS)
    ox, oy = lx + 18, ly + 52
    dr.rectangle([ox, oy, ox + im.width, oy + im.height], fill=(255, 255, 255), outline=(200, 208, 222))
    canvas.paste(im, (ox, oy))

    def P122(x, y):
        return (ox + (x - cx0) * sc, oy + (y - cy0) * sc)

    # базовые подходы 501-го кластера (из tower.json) — синим
    def edge_pts(e):
        return [P122(*by[e['a']]['point'])] + [P122(*p) for p in e.get('via', [])] + [P122(*by[e['b']]['point'])]
    keep_ids = {'s:122:tip', 'j:122:lobby', 'p:122:501аю', 'p:122:501вю', 'p:122:501ю',
                'p:122:502ю', 'p:122:502аю', 'j:122:h1t'}
    for e in tower['edges']:
        if e['kind'] == 'walk' and e['a'] in keep_ids and e['b'] in keep_ids:
            if e['a'].startswith('p:122:501') or e['b'].startswith('p:122:501') or 's:122:tip' in (e['a'], e['b']) or 'lobby' in (e['a'], e['b']):
                dr.line(edge_pts(e), fill=(37, 95, 245, 210), width=4)
    # 502 cluster link (порог 502ю -> 502аю -> h1t) — серо-синим, чтобы показать: это отдельная ветка
    for e in tower['edges']:
        if e['kind'] == 'walk' and {e['a'], e['b']} in ({'p:122:502ю', 'p:122:502аю'}, {'p:122:502аю', 'j:122:h1t'}):
            dr.line(edge_pts(e), fill=(70, 110, 170, 190), width=3)

    # ключевые точки/надписи
    def mark(x, y, color, r=7, fill=None):
        px, py = P122(x, y)
        dr.ellipse([px - r, py - r, px + r, py + r], outline=color, width=3, fill=fill or (255, 255, 255, 230))
        return px, py

    st = mark(650, 500, RED, 10)
    lob = mark(420, 520, ORANGE, 9)
    mark(690, 752, BLUE, 6)       # порог 501ю
    mark(520, 1300, BLUE, 7)      # центр 501ю
    mark(465, 1720, RED, 9)       # центр 502ю
    mark(457, 2250, ORANGE, 7)    # порог 502аю
    mark(300, 2197, RED, 6)       # порог 502ю
    h1 = mark(545, 2390, GRAY, 7)

    # рамка-выноска на надписи 501ю и 502ю (в координатах листа)
    for (x0, y0, x1, y1, col) in [(330, 1210, 590, 1360, BLUE), (330, 1600, 600, 1760, RED)]:
        a, b = P122(x0, y0), P122(x1, y1)
        dr.rectangle([a[0], a[1], b[0], b[1]], outline=col, width=3)
    a, b = P122(560, 390, 0)[:2] if False else (P122(555, 400), P122(790, 600))
    dr.rectangle([a[0], a[1], b[0], b[1]], outline=RED, width=2)

    # правая колонка выносок
    tx = lx + 505
    ty = ly + 78
    dr.text((tx, ty), 'На листе 122 (координаты webp):', fill=INK, font=f_bold); ty += 24
    ty = wrap(dr, '• 501аю — (205,495), 501вю — (225,675); 501ю — большая аудитория (центр 520,1300), порог 690,752.', tx, ty, lw - 530, f_txt) + 2
    ty = wrap(dr, '• 502ю — большая аудитория ниже 501ю (центр 465,1720), порог 300,2197; 502аю — (350,2280), порог 457,2250.', tx, ty, lw - 530, f_txt) + 10
    badge(dr, (tx, ty), 'ОСОБАЯ ЛЕСТНИЦА s:122:tip [650,500]', f_bold, (255, 232, 232), RED); ty += 30
    ty = wrap(dr, 'Вход в блок — сверху справа; лобби j:122:lobby [420,520] слева от лестницы.', tx, ty, lw - 530, f_txt) + 8
    badge(dr, (tx, ty), 'Подход от лестницы к 501-му кластеру (есть в базе)', f_bold, (232, 240, 255), BLUE); ty += 30
    ty = wrap(dr, 's:122:tip → j:122:lobby → 501аю / 501вю / 501ю (порог 690,752). Синие линии на фрагменте.', tx, ty, lw - 530, f_txt) + 8
    badge(dr, (tx, ty), 'Подход от лестницы к 502ю — сейчас НЕ определен', f_bold, (255, 236, 230), ORANGE); ty += 30
    ty = wrap(dr, '502ю имеет отдельный порог 300,2197 из 502аю (457,2250), а 502аю — из j:122:h1t (545,2390, нижний общий коридор). '
                  'Прямой связи лобби → 502ю/502аю нет. Утверждено: от s:122:tip только к 501ю; к 502ю — по угловой лестнице Б '
                  'и коридору до 502аю, затем от подхода к 502аю только gap (без линии через помещение).', tx, ty, lw - 530, f_txt) + 8
    ty = wrap(dr, 'Красный знак «?» — место разрыва между лобби и 502-м кластером; серо-синие линии — существующая ветка 502аю↔h1t.', tx, ty, lw - 530, f_small, GRAY) + 8
    # знак вопроса между 501ю и 502ю
    qx, qy = P122(445, 1515)
    dr.ellipse([qx - 20, qy - 20, qx + 20, qy + 20], fill=(255, 245, 230, 235), outline=ORANGE, width=3)
    dr.text((qx - 8, qy - 16), '?', fill=ORANGE, font=font(26, True))

    # выноски-лидеры
    leader(dr, (st[0] + 12, st[1]), (tx - 8, ly + 310), RED)
    leader(dr, (lob[0] - 10, lob[1] + 8), (tx - 8, ly + 380), ORANGE)
    dr.text((lx + 18, ly + lh - 26), 'Фрагмент 122.webp: x=50..900, y=360..2460; рамки: синяя — 501ю, красная — 502ю; красная рамка сверху — блок особой лестницы.',
            fill=GRAY, font=f_small)

    # ================= RIGHT PANEL: sheet 118 =================
    rx, ry, rw, rh = 1050, 84, 826, 1290
    dr.rounded_rectangle([rx, ry, rx + rw, ry + rh], radius=10, fill=(255, 255, 255), outline=(214, 220, 232), width=2)
    dr.text((rx + 16, ry + 12), 'ПРАВЫЙ ФРАГМЕНТ · лист 118: шов (4003,1586) на внешнем поле', fill=INK, font=f_h2)

    dx0, dy0, dx1, dy1 = 3220, 1160, 4096, 1860
    im2 = Image.open(os.path.join(ATLAS, '118.webp')).convert('RGB').crop((dx0, dy0, dx1, dy1))
    sc2 = rw - 40
    sc2 = min(sc2 / im2.width, 520 / im2.height)
    im2 = im2.resize((int(im2.width * sc2), int(im2.height * sc2)), Image.LANCZOS)
    ox2, oy2 = rx + (rw - im2.width) // 2, ry + 56
    dr.rectangle([ox2, oy2, ox2 + im2.width, oy2 + im2.height], fill=(255, 255, 255), outline=(200, 208, 222))
    canvas.paste(im2, (ox2, oy2))

    def P118(x, y):
        return (ox2 + (x - dx0) * sc2, oy2 + (y - dy0) * sc2)

    # выделить внешнее поле правее контура (x > 3970) полупрозрачным красным
    contour_x = 3955
    a = P118(contour_x, dy0); b = P118(dx1, dy1)
    dr.rectangle([a[0], a[1], b[0], b[1]], fill=(214, 40, 40, 28), outline=(214, 40, 40, 120))
    # якорь
    ax, ay = P118(4003, 1586)
    dr.ellipse([ax - 10, ay - 10, ax + 10, ay + 10], outline=RED, width=4, fill=(255, 255, 255, 235))
    # крест "walk удалён"
    dr.line([(ax - 24, ay - 24), (ax - 12, ay - 12)], fill=RED, width=4)
    dr.line([(ax - 24, ay - 12), (ax - 12, ay - 24)], fill=RED, width=4)
    badge(dr, (ax + 16, ay - 26), 'walk УДАЛЁН', f_bold, (255, 232, 232), RED)
    # лестница s:118:arc на листе 118
    sx, sy = P118(3400, 1450)
    dr.ellipse([sx - 9, sy - 9, sx + 9, sy + 9], outline=BLUE, width=3, fill=(255, 255, 255, 235))
    badge(dr, (sx - 78, sy - 38), 's:118:arc', f_bold, (232, 240, 255), BLUE)
    # показать стрелкой: якорь на внешнем поле, не в проёме
    lx2, ly2 = rx + 24, ry + 610
    dr.line([(rx + 24, ry + 595), (rx + rw - 24, ry + 595)], fill=(214, 220, 232), width=2)
    dr.text((rx + 24, ly2), 'Что не так и что исправлено в links.json', fill=INK, font=f_h2); ly2 += 32
    for line in [
        '• Якорь шва A = (4003,1586) по layout.md/composites.json лежит правее контура листа 118 (≈x3955): это внешнее поле, а не проём.',
        '• Прежний walk j:118:links_seam → s:118:arc шёл по этому внешнему полю и пересекал стену — фиктивный маршрут.',
        '• В links.json он удалён. Официальная схема 64b94b0caf42c-thumb.jpg подтверждает реальный проход между высоткой и южным крылом,',
        '  поэтому связь задана только как guide: j:118:links_seam ↔ s:118:arc (без линии, text/back). Если бы схема не подтверждала проход — был бы gap.',
        '• Аналогично переведены на guide якоря 119, 120, 122, лежащие за контуром (j:119:links_seam→s:119:arc, j:120:links_seam→s:120:right,',
        '  j:122:links_seam→s:122:right). Якоря 102/109/104/106 остаются в проёмах/на контуре — там walk сохранён.',
    ]:
        ly2 = wrap(dr, line, rx + 24, ly2, rw - 48, f_txt) + 6
    badge(dr, (rx + 24, ly2 + 6), 'guide: j:118:links_seam → s:118:arc  (text/back, без геометрии)', f_bold, (241, 232, 250), PURPLE)
    ly2 += 42
    ly2 = wrap(dr, 'Схема 64b…: «Южное крыло» соединено с высоткой; 501ю — через особую лестницу, 502ю — отдельный подход по угловой лестнице Б '
                  'и коридору до 502аю; 502аю — отдельное помещение, не транзитный коридор.', rx + 24, ly2, rw - 48, f_txt)

    # ================= FOOTER =================
    dr.line([(24, H - 44), (W - 24, H - 44)], fill=(214, 220, 232), width=2)
    dr.text((24, H - 34), 'Источники: navigator/public/atlas/122.webp, 118.webp; tower.json; links.json; .studio/nav-ref/64b94b0caf42c-thumb.jpg; '
            'layout.md/composites.json. Координаты — пиксели webp.', fill=GRAY, font=f_small)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    canvas.save(OUT)
    print('wrote', OUT, canvas.size)


if __name__ == '__main__':
    main()
