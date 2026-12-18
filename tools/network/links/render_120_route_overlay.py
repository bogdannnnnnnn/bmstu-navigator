#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Оверлей маршрутной геометрии листа 120 (сеть p9: walk по осям, комнаты upper, лестницы tower)
поверх подложки 4096×3512. Пути — от корня repo navigator/; .studio не обязателен.
Пишет два PNG в OUT_DIR (по умолчанию — временная папка, путь печатается):
  * overlay_120_route.png      — сектор южного крыла (кроп 130..4010 × 690..3420), масштаб 0.55;
  * overlay_120_route_full.png — весь лист 120, масштаб 0.5.

Usage: render_120_route_overlay.py [OUT_DIR] [--base PATH] [--prefix NAME] [--allow-stale]
Для QA-артефактов OUT_DIR передаётся явно (например, .studio/qa/navigator/p9/links/route).
--base PATH — подложка 4096×3512 (по умолчанию public/atlas/120.webp, эталон фото; можно preview
новой геометрии из public/interiors/120.json); --prefix — префикс имён PNG (по умолчанию overlay_120_route).
Без --allow-stale требует свежий upper.json (43 комнаты листа 120 kind:room, access:door, без
старых u:120:* и POI-ориентира; poi:120:339ю — комната 339ю; p:120:cafe — точка [423,2928]) и
обновлённый public/interiors/120.json (43 именованные комнаты; point — центр двери из doors).
На листе 120 заглушек guide/gap нет: рисуются только walk-рёбра links (включая подходы к комнатам),
вертикали/шов не рисуются как горизонтальные линии.
"""
import json
import math
import os
import sys
import tempfile
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
NAV = os.path.abspath(os.path.join(HERE, '..', '..', '..'))  # корень repo navigator/
NET = os.path.join(NAV, 'public', 'network')
ATLAS = os.path.join(NAV, 'public', 'atlas', '120.webp')
INTERIORS_120 = os.path.join(NAV, 'public', 'interiors', '120.json')

HEADER = 56
SECTOR = (130, 690, 4010, 3420)
SECTOR_SCALE = 0.55
FULL_SCALE = 0.5
ROOMS_120_COUNT = 43

C_WALK = (24, 86, 235, 240)
C_GUIDE = (150, 58, 190, 240)
C_GAP = (204, 62, 38, 240)
C_STAIR = (232, 116, 0, 255)
C_ROOM = (0, 122, 86, 255)
C_UNC = (96, 100, 108, 235)


def font(size, bold=False):
    for p in ('/System/Library/Fonts/Supplemental/Arial Bold.ttf' if bold else '/System/Library/Fonts/Supplemental/Arial.ttf',
              '/System/Library/Fonts/Supplemental/Arial.ttf'):
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                pass
    return ImageFont.load_default()


def load(name):
    with open(os.path.join(NET, name + '.json'), encoding='utf-8') as f:
        return json.load(f)


def load_interiors_120():
    if not os.path.exists(INTERIORS_120):
        return None
    with open(INTERIORS_120, encoding='utf-8') as f:
        doc = json.load(f)
    rooms = [r for r in doc.get('rooms', []) if isinstance(r, dict) and isinstance(r.get('polygon'), list)]
    doors = doc.get('doors') if isinstance(doc.get('doors'), list) else []
    return {'rooms': rooms, 'doors': doors}


def _door_mid(seg):
    return [(seg[0] + seg[2]) / 2.0, (seg[1] + seg[3]) / 2.0]


def check_upper_fresh(upper, interiors):
    """Свежесть upper.json (43 комнаты p9) и обновлённого interiors/120.json (имена, center, doors)."""
    errs = []
    r120 = [n for n in upper.get('nodes', []) if n.get('sheet') == 120]
    if len(r120) != ROOMS_120_COUNT:
        errs.append(f'лист 120: комнат {len(r120)}, ожидалось {ROOMS_120_COUNT}')
    ids = [n.get('id') for n in r120]
    if len(set(ids)) != len(ids) or any(' ' in str(i) for i in ids):
        errs.append('id комнат 120 пустые/с пробелом/дублируются')
    bad = [n.get('id') for n in r120 if n.get('kind') != 'room' or n.get('access') != 'door']
    if bad:
        errs.append(f'не kind:room, access:door: {bad[:4]}')
    if any(str(n.get('id', '')).startswith('u:120:') or n.get('uncertain') for n in upper.get('nodes', [])):
        errs.append('в upper остались старые u:120:* / uncertain')
    by_id = {n.get('id'): n for n in r120}
    poi = by_id.get('poi:120:339ю')
    if not poi or poi.get('label') != '339ю':
        errs.append('poi:120:339ю должна быть комнатой 339ю')
    cafe = by_id.get('p:120:cafe')
    if not cafe or cafe.get('point') != [423, 2928]:
        errs.append('p:120:cafe: ожидался открытый вход [423,2928]')
    wc = by_id.get('p:120:wc')
    if not wc or wc.get('label') != 'Ж':
        errs.append('p:120:wc (Ж) не найдена')
    if not isinstance(by_id.get('l:22:330аю'), dict) or by_id['l:22:330аю'].get('label') != '330юа':
        errs.append('l:22:330аю (330юа) не найдена')
    if interiors is None:
        errs.append('нет public/interiors/120.json')
        return errs
    rooms = interiors['rooms']
    by_name = {}
    for r in rooms:
        nm = (r.get('name') or '').strip()
        if nm:
            by_name[nm] = r
    if len(by_name) < ROOMS_120_COUNT:
        errs.append(f'interiors/120.json ещё не обновлён: именованных комнат {len(by_name)}/{ROOMS_120_COUNT}')
        return errs
    door_mids = [_door_mid(s) for s in interiors.get('doors', []) if isinstance(s, (list, tuple)) and len(s) == 4]
    for n in r120:
        label = n.get('label')
        room = by_name.get(label)
        if room is None:
            errs.append(f'{n.get("id")}: нет комнаты «{label}» в interiors/120.json')
            break
        if n.get('center') != room.get('center'):
            errs.append(f'{n.get("id")}: center != center полигона interiors/120.json')
            break
        if n.get('id') == 'p:120:cafe':
            continue
        pt = n.get('point')
        if not any(abs(pt[0] - m[0]) <= 0.01 and abs(pt[1] - m[1]) <= 0.01 for m in door_mids):
            errs.append(f'{n.get("id")}: point {pt} != центр двери из doors')
            break
    return errs


def dash_line(d, p1, p2, fill, width=3, dash=12.0, gap=8.0):
    x1, y1 = p1
    x2, y2 = p2
    dist = math.hypot(x2 - x1, y2 - y1)
    if dist <= 0:
        return
    ux, uy = (x2 - x1) / dist, (y2 - y1) / dist
    pos = 0.0
    while pos < dist:
        e = min(pos + dash, dist)
        d.line([(x1 + ux * pos, y1 + uy * pos), (x1 + ux * e, y1 + uy * e)], fill=fill, width=width)
        pos += dash + gap


def render(scale, crop, out_path, links, tower, upper, interiors, base_path=ATLAS, base_label='эталон фото (public/atlas/120.webp)'):
    im = Image.open(base_path).convert('RGB')
    if im.size != (4096, 3512):
        raise SystemExit(f'{base_path}: ожидалась подложка 4096×3512, получено {im.size}')
    x0, y0, x1, y1 = crop
    im = im.crop((x0, y0, x1, y1))
    im = im.resize((max(1, int(round(im.width * scale))), max(1, int(round(im.height * scale)))), Image.LANCZOS)
    W, H = im.width, im.height + HEADER
    canvas = Image.new('RGBA', (W, H), (255, 255, 255, 255))
    canvas.paste(im.convert('RGBA'), (0, HEADER))
    ov = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    f_lbl = font(11)
    f_small = font(10)
    f_bold = font(12, True)
    f_room = font(10, True)

    def P(pt):
        return ((pt[0] - x0) * scale, HEADER + (pt[1] - y0) * scale)

    nodes120 = {n['id']: n for n in links['nodes'] if n.get('sheet') == 120}
    stairs = {n['id']: n for n in tower['nodes'] if n.get('sheet') == 120}
    upper120_nodes = {n['id']: n for n in upper['nodes'] if n.get('sheet') == 120}
    all120 = dict(nodes120)
    all120.update(stairs)
    all120.update(upper120_nodes)
    all_with_upper = dict(all120)

    # 1) полигоны комнат 120 из interiors/120.json (если готов) — тонкий зелёный контур
    if interiors:
        for room in interiors['rooms']:
            poly = room.get('polygon')
            if not isinstance(poly, list) or len(poly) < 3:
                continue
            pp = [P(p) for p in poly]
            d.polygon(pp, fill=(64, 170, 130, 20))
            d.line(pp + [pp[0]], fill=(0, 132, 96, 170), width=2)

    edges_120 = [e for e in links['edges'] if e['a'] in all120 and e['b'] in all120]
    walks = [e for e in edges_120 if e['kind'] == 'walk']
    guides = [e for e in edges_120 if e['kind'] == 'guide']
    gaps = [e for e in links['edges'] if e['kind'] == 'gap' and e['a'] in all_with_upper and e['b'] in all_with_upper]

    # 2) walk: белый кант + синяя линия по осям, дугам и via
    for e in walks:
        pts = [all120[e['a']]['point']] + list(e.get('via') or []) + [all120[e['b']]['point']]
        pp = [P(p) for p in pts]
        d.line(pp, fill=(255, 255, 255, 225), width=8)
        d.line(pp, fill=C_WALK, width=5)
    for e in walks:
        for v in (e.get('via') or []):
            vx, vy = P(v)
            d.ellipse([vx - 3, vy - 3, vx + 3, vy + 3], fill=(255, 255, 255, 255), outline=C_WALK, width=2)

    # 3) guide/gap на листе 120 в сети p9 отсутствуют; ветки оставлены для чужих/устаревших слоёв
    for e in guides:
        p1, p2 = P(all120[e['a']]['point']), P(all120[e['b']]['point'])
        dash_line(d, p1, p2, fill=C_GUIDE, width=3, dash=12, gap=8)
        mx, my = (p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2
        d.text((mx + 6, my - 14), 'guide', fill=(110, 30, 150, 255), font=f_small)
    for e in gaps:
        p1, p2 = P(all_with_upper[e['a']]['point']), P(all_with_upper[e['b']]['point'])
        dash_line(d, p1, p2, fill=C_GAP, width=4, dash=5, gap=7)
        mx, my = (p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2
        d.text((mx + 6, my + 11), 'gap', fill=(160, 40, 22, 255), font=f_small)

    # 4) узлы links 120 (развилки) — синие кольца
    for nid, n in nodes120.items():
        x, y = P(n['point'])
        d.ellipse([x - 5, y - 5, x + 5, y + 5], fill=(255, 255, 255, 255), outline=(16, 52, 150, 255), width=3)
        d.ellipse([x - 2, y - 2, x + 2, y + 2], fill=(16, 52, 150, 255))

    # 5) лестницы tower 120 — оранжевые кольца с крестом
    for nid, n in stairs.items():
        x, y = P(n['point'])
        d.ellipse([x - 12, y - 12, x + 12, y + 12], fill=(255, 244, 224, 210), outline=C_STAIR, width=3)
        d.line([(x - 7, y), (x + 7, y)], fill=C_STAIR, width=3)
        d.line([(x, y - 7), (x, y + 7)], fill=C_STAIR, width=3)
        d.text((x + 14, y + 6), nid.replace('s:120:', 's:'), fill=(150, 66, 0, 255), font=f_small)

    # 6) 43 комнаты upper 120 — зелёные точки в порогах и подписи
    for nid, n in upper120_nodes.items():
        x, y = P(n['point'])
        d.ellipse([x - 4, y - 4, x + 4, y + 4], fill=C_ROOM, outline=(255, 255, 255, 255), width=1)
        d.text((x + 5, y + 4), str(n.get('label', '')), fill=(0, 86, 60, 255), font=f_room)
        cx, cy = P(n.get('center', n['point']))
        d.ellipse([cx - 2, cy - 2, cx + 2, cy + 2], fill=(0, 132, 96, 200))

    # 7) подписи узлов links 120 (короткие имена)
    for nid, n in nodes120.items():
        x, y = P(n['point'])
        short = nid.replace('j:120:', '')
        if short.startswith('cor_'):
            continue  # частые узлы оси не подписываем, чтобы не засорять кадр
        d.text((x + 7, y - 12), short, fill=(10, 30, 90, 255), font=f_lbl)

    out = Image.alpha_composite(canvas, ov).convert('RGB')
    dr = ImageDraw.Draw(out)

    # 8) легенда/заголовок
    n_arc_via = sum(len(e.get('via') or []) for e in walks if e['a'].startswith('j:120:arc') or e['b'].startswith('j:120:arc'))
    dr.rectangle([0, 0, W, HEADER], fill=(255, 255, 255))
    dr.line([0, HEADER - 1, W, HEADER - 1], fill=(190, 196, 208), width=1)
    t1 = ('Лист 120 · сеть p9: синий — walk по осям, дуге R=1010 и радиальным отводам к порогам; '
          'оранжевые кольца — лестницы tower; зелёные точки — 43 комнаты upper (порог), мелкие — center; '
          'зелёный контур — полигоны комнат interiors/120.json. Заглушек guide/gap на листе 120 нет.')
    t2 = (f"База: {base_label}; links 120: узлов-развилок {len(nodes120)}, walk {len(walks)} (via на дуге/выходе {n_arc_via}), "
          f"guide {len(guides)}, gap {len(gaps)}; tower: лестниц {len(stairs)}; upper 120: комнат {len(upper120_nodes)}; "
          f"масштаб {scale:g}.")
    dr.text((8, 7), t1, fill=(18, 28, 56), font=font(12, True))
    dr.text((8, 30), t2, fill=(60, 70, 92), font=font(12))
    out.save(out_path, optimize=True)
    return out.size, {'nodes': len(nodes120), 'walks': len(walks), 'guides': len(guides), 'gaps': len(gaps),
                      'via_arc': n_arc_via, 'stairs': len(stairs), 'rooms': len(upper120_nodes)}


def main():
    allow_stale = '--allow-stale' in sys.argv[1:]
    base_path, prefix, positional = None, None, []
    args = sys.argv[1:]
    i = 0
    while i < len(args):
        a = args[i]
        if a == '--allow-stale':
            i += 1
        elif a in ('--base', '--prefix'):
            if i + 1 >= len(args):
                raise SystemExit(f'{a}: нужен аргумент')
            if a == '--base':
                base_path = args[i + 1]
            else:
                prefix = args[i + 1]
            i += 2
        else:
            positional.append(a)
            i += 1
    out_dir = positional[0] if positional else tempfile.mkdtemp(prefix='navigator_120_overlay_')
    base_path = base_path or ATLAS
    prefix = prefix or 'overlay_120_route'
    is_photo = os.path.abspath(base_path) == os.path.abspath(ATLAS)
    base_label = ('эталон фото (public/atlas/120.webp)' if is_photo
                  else 'новая геометрия (public/interiors/120.json → preview)')
    links, tower, upper = load('links'), load('tower'), load('upper')
    interiors = load_interiors_120()
    errs = check_upper_fresh(upper, interiors)
    if errs and not allow_stale:
        raise SystemExit('render_120_route_overlay: upper.json/interiors 120 не готовы — ' + '; '.join(errs) +
                         '. Соберите tools/network/upper/build_upper.py (или --allow-stale для черновика).')
    if errs:
        print('WARN (--allow-stale):', '; '.join(errs), file=sys.stderr)
    os.makedirs(out_dir, exist_ok=True)
    p1 = os.path.join(out_dir, prefix + '.png')
    size1, st = render(SECTOR_SCALE, SECTOR, p1, links, tower, upper, interiors, base_path, base_label)
    print('wrote', p1, size1, st)
    p2 = os.path.join(out_dir, prefix + '_full.png')
    size2, _ = render(FULL_SCALE, (0, 0, 4096, 3512), p2, links, tower, upper, interiors, base_path, base_label)
    print('wrote', p2, size2)


if __name__ == '__main__':
    main()
