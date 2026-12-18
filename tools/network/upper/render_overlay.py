#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Оверлей слоя upper поверх листов атласа для проверки Astra.

Usage: render_overlay.py [OUT_DIR]
Пишет overlay_<sheet>.jpg в .studio/qa/navigator/p2/upper/ и сводный overlay_all.jpg.
Зелёные ромбы — подтверждённые/читаемые метки (room/poi), серые круги — uncertain,
оранжевые кресты — существующие лестницы листа 120 из tower.json (для ориентира).
"""
import json
import os
import sys
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(HERE))))
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas')
UPPER = os.path.join(ROOT, 'navigator', 'public', 'network', 'upper.json')
TOWER = os.path.join(ROOT, 'navigator', 'public', 'network', 'tower.json')
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, '.studio', 'qa', 'navigator', 'p2', 'upper')


def font(size, bold=False):
    for p in ('/System/Library/Fonts/Supplemental/Arial Bold.ttf' if bold else '/System/Library/Fonts/Supplemental/Arial.ttf',
              '/System/Library/Fonts/Supplemental/Arial.ttf'):
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                pass
    return ImageFont.load_default()


def render_sheet(doc, sheet, target_w=1400):
    im = Image.open(os.path.join(ATLAS, f'{sheet}.webp')).convert('RGB')
    nodes = [n for n in doc['nodes'] if n.get('sheet') == sheet]
    if sheet == 120 and os.path.exists(TOWER):
        tw = json.load(open(TOWER, encoding='utf-8'))
        stairs = [n for n in tw['nodes'] if n.get('sheet') == 120]
    else:
        stairs = []
    # bbox: весь лист, но с полями-подписями
    w, h = im.size
    scale = target_w / float(w)
    im = im.resize((target_w, int(h * scale)), Image.LANCZOS).convert('RGBA')
    ov = Image.new('RGBA', im.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    f = font(15, True)
    fs = font(13)

    def P(pt):
        return (pt[0] * scale, pt[1] * scale)

    for s in stairs:
        x, y = P(s['point'])
        d.line([(x - 9, y), (x + 9, y)], fill=(230, 120, 0, 255), width=3)
        d.line([(x, y - 9), (x, y + 9)], fill=(230, 120, 0, 255), width=3)
        d.text((x + 10, y - 18), s['id'], fill=(170, 80, 0, 255), font=fs)
    for n in nodes:
        x, y = P(n['point'])
        if n.get('uncertain'):
            r = 11
            d.ellipse([x - r, y - r, x + r, y + r], outline=(110, 110, 110, 255), width=3, fill=(150, 150, 150, 120))
            d.text((x + 13, y - 8), '?', fill=(90, 90, 90, 255), font=f)
        else:
            r = 9
            col = (0, 110, 60, 255) if n['kind'] == 'room' else (120, 0, 180, 255)
            d.polygon([(x, y - r), (x + r, y), (x, y + r), (x - r, y)], fill=col, outline=(255, 255, 255, 255))
            label = n['label']
            bbox = d.textbbox((0, 0), label, font=f)
            tw_, th_ = bbox[2] - bbox[0], bbox[3] - bbox[1]
            tx, ty = x + 12, y - th_ - 4
            d.rectangle([tx - 3, ty - 2, tx + tw_ + 3, ty + th_ + 3], fill=(255, 255, 255, 220))
            d.text((tx, ty), label, fill=(10, 30, 60, 255), font=f)
    out = Image.alpha_composite(im, ov).convert('RGB')
    d2 = ImageDraw.Draw(out)
    legend = f'upper · лист {sheet} · узлов {len(nodes)} (romб/poi {sum(1 for n in nodes if not n.get("uncertain"))}, uncertain {sum(1 for n in nodes if n.get("uncertain"))})'
    legend = legend.replace('romб', 'rom')
    d2.rectangle([0, 0, out.width, 26], fill=(255, 255, 255))
    d2.text((8, 4), legend, fill=(0, 0, 0), font=font(15, True))
    return out


def main():
    os.makedirs(OUT, exist_ok=True)
    doc = json.load(open(UPPER, encoding='utf-8'))
    sheets = sorted({n['sheet'] for n in doc['nodes']})
    imgs = []
    for sh in sheets:
        im = render_sheet(doc, sh)
        p = os.path.join(OUT, f'overlay_{sh}.jpg')
        im.save(p, quality=88)
        print('wrote', p, im.size)
        imgs.append((sh, im))
    # сводная контактная простыня 2 колонки
    colw = 1000
    thumbs = []
    for sh, im in imgs:
        r = colw / im.width
        thumbs.append((sh, im.resize((colw, int(im.height * r)), Image.LANCZOS)))
    cols = 2
    rows = (len(thumbs) + 1) // 2
    row_h = []
    for r in range(rows):
        row_h.append(max(t[1].height for t in thumbs[r * cols:(r + 1) * cols]))
    sheet_im = Image.new('RGB', (colw * cols, sum(row_h)), (255, 255, 255))
    y = 0
    for r in range(rows):
        for c, (sh, t) in enumerate(thumbs[r * cols:(r + 1) * cols]):
            sheet_im.paste(t, (c * colw, y))
        y += row_h[r]
    p = os.path.join(OUT, 'overlay_all.jpg')
    sheet_im.save(p, quality=85)
    print('wrote', p, sheet_im.size)


if __name__ == '__main__':
    main()
