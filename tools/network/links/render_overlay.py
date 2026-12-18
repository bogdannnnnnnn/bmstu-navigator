#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Контактный лист links-слоя поверх настоящих листов atlas: синие walk, оранжевые швы,
красные лестницы/вертикали, фиолетовые guide. Результат: .studio/qa/navigator/p2/links/overlay.png."""
import json
import os
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
NET = os.path.join(ROOT, 'navigator', 'public', 'network')
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas')
OUT = os.path.join(ROOT, '.studio', 'qa', 'navigator', 'p2', 'links', 'overlay.png')

SHEETS = [
    (75, '75 · высотка, 1 эт. (Портал e:75:main)'),
    (118, '118 · южное крыло, 1 эт. (шов 118↔75)'),
    (109, '109 · северное крыло, 1 эт. (шов 75↔109, Э10)'),
    (76, '76 · высотка, 2 эт. (швы 119↔76↔106)'),
    (119, '119 · южное крыло, 2 эт. (дворец → s:arc)'),
    (106, '106 · северное крыло, 2 эт. (s:106:G, 294)'),
    (77, '77 · высотка, 3 эт. (120↔77↔104)'),
    (120, '120 · южное крыло, 3 эт. (коридоры links)'),
    (104, '104 · северное крыло, 3 эт. (77↔104, G)'),
    (79, '79 · высотка, 5 эт. (122↔79↔102)'),
    (122, '122 · южное крыло, 5 эт. (s:right, шов)'),
    (102, '102 · северное крыло, 5 эт. (s:102:G, шов)'),
    (103, '103 · северное крыло, 4 эт. (s:103:A, arc)'),
    (121, '121 · южное крыло, 4 эт. (s:121:tip)'),
]

COLORS = {
    'walk': (37, 95, 245),
    'seam': (232, 128, 20),
    'stairs': (214, 40, 40),
    'guide': (150, 60, 190),
}


def load(name):
    with open(os.path.join(NET, name + '.json'), encoding='utf-8') as f:
        return json.load(f)


def font(sz):
    for p in ('/System/Library/Fonts/Supplemental/Arial Bold.ttf',
              '/System/Library/Fonts/Supplemental/Arial.ttf',
              '/Library/Fonts/Arial.ttf'):
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, sz)
            except Exception:
                pass
    return ImageFont.load_default()


def main():
    links = load('links')
    base_docs = {n: load(n) for n in ('guk', 'tower', 'street', 'ulk', 'other') if os.path.exists(os.path.join(NET, n + '.json'))}
    l_nodes = {n['id']: n for n in links['nodes']}
    all_nodes = {}
    for doc in base_docs.values():
        for n in doc['nodes']:
            all_nodes[n['id']] = n
    all_nodes.update(l_nodes)

    # какие рёбра links нарисовать на каждом листе
    walk_by_sheet = {}
    seam_nodes = {}
    stair_nodes = {}
    guide_nodes = {}
    for e in links['edges']:
        k = e['kind']
        if k == 'walk':
            a, b = all_nodes[e['a']], all_nodes[e['b']]
            sh = a['sheet']
            walk_by_sheet.setdefault(sh, []).append((e['a'], e['b'], e.get('via', [])))
        elif k in ('seam', 'guide'):
            for x in (e['a'], e['b']):
                if x in l_nodes:
                    (seam_nodes if k == 'seam' else guide_nodes)[x] = k
        elif k == 'stairs':
            for x in (e['a'], e['b']):
                if x in l_nodes:
                    stair_nodes.setdefault(x, []).append(e['a'] + '↔' + e['b'])

    cols, tile_w, tile_h, pad, header = 4, 700, 510, 16, 30
    rows = (len(SHEETS) + cols - 1) // cols
    W = cols * (tile_w + pad) + pad
    H = rows * (tile_h + header + pad) + pad + 46
    canvas = Image.new('RGB', (W, H), (247, 248, 251))
    dr = ImageDraw.Draw(canvas)
    f_title = font(22); f_sheet = font(15); f_lbl = font(11); f_leg = font(15)
    dr.rectangle([pad, 10, W - pad, 44], fill=(21, 32, 55))
    dr.text((pad + 12, 16), 'links · стыки, коридоры 120, вертикальные цепочки, guide дворца и e:109:yard   '
            '— синий walk, оранжевый seam/точки швов, красный stairs, фиолетовый guide/лестница-интерфейс',
            fill=(255, 255, 255), font=f_leg)
    for idx, (sh, title) in enumerate(SHEETS):
        r, c = divmod(idx, cols)
        x0 = pad + c * (tile_w + pad)
        y0 = 54 + r * (tile_h + header + pad)
        dr.rectangle([x0, y0, x0 + tile_w, y0 + header], fill=(230, 234, 242))
        dr.text((x0 + 8, y0 + 6), title, fill=(21, 32, 55), font=f_sheet)
        im = Image.open(os.path.join(ATLAS, f'{sh}.webp')).convert('RGB')
        w, h = im.size
        sc = min(tile_w / w, tile_h / h)
        im = im.resize((int(w * sc), int(h * sc)), Image.LANCZOS)
        ox = x0 + (tile_w - im.width) // 2
        oy = y0 + header + (tile_h - im.height) // 2
        dr.rectangle([ox, oy, ox + im.width, oy + im.height], fill=(255, 255, 255))
        canvas.paste(im, (ox, oy))
        d = ImageDraw.Draw(canvas, 'RGBA')

        def P(nid_or_pt):
            p = all_nodes[nid_or_pt]['point'] if isinstance(nid_or_pt, str) else nid_or_pt
            return (ox + p[0] * sc, oy + p[1] * sc)

        # базовые рёбра листа — тонкий серый контекст
        for doc in base_docs.values():
            for e in doc['edges']:
                if e['kind'] not in ('walk', 'seam') or e['kind'] == 'seam':
                    continue
                a, b = all_nodes.get(e['a']), all_nodes.get(e['b'])
                if not a or not b or a['sheet'] != sh or b['sheet'] != sh:
                    continue
                pts = [P(e['a'])] + [P(p) for p in e.get('via', [])] + [P(e['b'])]
                d.line(pts, fill=(100, 116, 140, 80), width=1)
            for n in doc['nodes']:
                if n['sheet'] == sh and n.get('kind') != 'room':
                    px, py = P(n['id']); d.ellipse([px - 2, py - 2, px + 2, py + 2], fill=(100, 116, 140, 140))
        # links walk
        for a, b, via in walk_by_sheet.get(sh, []):
            pts = [P(a)] + [P(p) for p in via] + [P(b)]
            d.line(pts, fill=(37, 95, 245, 235), width=4)
            for px, py in (pts[0], pts[-1]):
                d.ellipse([px - 4, py - 4, px + 4, py + 4], fill=(255, 255, 255, 255), outline=(37, 95, 245, 255), width=2)
        # seam / guide endpoints on this sheet
        for nid, kind in seam_nodes.items():
            n = l_nodes[nid]
            if n['sheet'] != sh:
                continue
            px, py = P(nid)
            col = (232, 128, 20, 255) if kind == 'seam' else (150, 60, 190, 255)
            d.rectangle([px - 6, py - 6, px + 6, py + 6], outline=col, width=3, fill=(255, 255, 255, 220))
            d.text((px + 8, py - 14), nid.replace('links_', ''), fill=(120, 50, 10, 255), font=f_lbl)
        # stairs / special links nodes
        for nid in stair_nodes:
            n = l_nodes[nid]
            if n['sheet'] != sh:
                continue
            px, py = P(nid)
            d.ellipse([px - 9, py - 9, px + 9, py + 9], outline=(214, 40, 40, 255), width=3)
            d.text((px + 11, py - 10), nid, fill=(160, 20, 20, 255), font=f_lbl)
        # подписи новых ключевых узлов links
        for nid, n in l_nodes.items():
            if n['sheet'] != sh:
                continue
            if nid.startswith(('s:', 'e:')) or nid == 'j:119:palace':
                px, py = P(nid)
                d.ellipse([px - 6, py - 6, px + 6, py + 6], outline=(214, 40, 40, 255), width=2)
                d.text((px + 8, py + 2), nid, fill=(30, 40, 70, 255), font=f_lbl)
        # подпись листа внизу
        dr.rectangle([x0, y0 + header + tile_h - 20, x0 + 250, y0 + header + tile_h], fill=(255, 255, 255))
        dr.text((x0 + 6, y0 + header + tile_h - 18), f'лист {sh} · {w}×{h}', fill=(80, 90, 110), font=f_lbl)

    # нижняя легенда
    ly = H - 38
    dr.text((pad, ly), 'Синий — walk links; оранжевый квадрат — узел seam (шов по composites); красное кольцо — stairs/интерфейс; '
            'фиолетовый квадрат — конец guide. Все координаты — пиксели исходных webp.', fill=(40, 50, 70), font=f_lbl)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    canvas.save(OUT)
    print('wrote', OUT, canvas.size)


if __name__ == '__main__':
    main()
