#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Render overlays for the `extra` layer over the original atlas sheets.

Draws tower network (thin/gray-blue) + extra network (bright: blue walk, orange
room thresholds, green stairs, cyan new junctions, red patch doors) on the
source webp of sheets 106, 104, 119, 122.

Usage: overlay.py [SHEET ...] [--scale S]
Output: .studio/qa/navigator/p2/extra/overlays/ov_<sheet>.jpg + zooms ov_<sheet>_<name>.jpg
"""
import json
import os
import sys
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(HERE))))
NET = os.path.join(ROOT, 'navigator', 'public', 'network')
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas')
OUTDIR = os.path.join(ROOT, '.studio', 'qa', 'navigator', 'p2', 'extra', 'overlays')

ZOOMS = {
    106: [
        ('g_294_292', (150, 1480, 1400, 2350), 1.15),
        ('corner_lowA_V', (1300, 2800, 2400, 3450), 1.2),
        ('right_wing', (3150, 500, 4000, 3480), 0.6),
        ('top_275', (3200, 1800, 4096, 3350), 0.85),
    ],
    104: [
        ('g_394_390', (150, 1480, 1500, 2350), 1.1),
        ('straight_right', (1400, 2850, 4000, 3520), 0.6),
        ('right_wing', (3150, 500, 4000, 3480), 0.6),
    ],
    119: [
        ('upper_half', (2350, 1300, 3560, 2800), 0.95),
        ('upper_end_stair', (2900, 1600, 3480, 2000), 1.6),
        ('doors_215_221', (2350, 1950, 3000, 2750), 1.3),
    ],
    122: [
        ('lower_corridor', (450, 2280, 2800, 3350), 0.62),
        ('lower_center', (1800, 2500, 2850, 3350), 1.05),
        ('tamb515', (3060, 1040, 3440, 1640), 2.0),
        ('tamb513', (2420, 2320, 2740, 2660), 2.4),
    ],
    102: [
        ('full', (0, 0, 4096, 3700), 0.55),
        ('left_hall', (100, 1150, 950, 1650), 1.2),
        ('cor38', (1550, 2700, 3600, 3100), 0.65),
        ('cor16', (3350, 330, 3950, 2650), 0.55),
    ],
}

FONT = None
FONTB = None
try:
    FONT = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf', 13)
    FONTB = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial Bold.ttf', 14)
except Exception:
    FONT = FONTB = ImageFont.load_default()


def load_net():
    tower = json.load(open(os.path.join(NET, 'tower.json'), encoding='utf-8'))
    extra = json.load(open(os.path.join(NET, 'extra.json'), encoding='utf-8'))
    nodes = {n['id']: dict(n) for n in tower['nodes']}
    for p in extra.get('patches', []):
        if p['id'] in nodes:
            nodes[p['id']].update({k: v for k, v in p.items() if k != 'id'})
    for n in extra['nodes']:
        nodes[n['id']] = dict(n)
    removed = set()
    for a, b in extra.get('removeEdges', []):
        removed.add((a, b)); removed.add((b, a))
    tower_edges = [e for e in tower['edges'] if (e['a'], e['b']) not in removed]
    return nodes, tower_edges, extra['edges'], extra


def render(sheet, nodes, tower_edges, extra_edges, extra, region=None, scale=0.55, path=None, title=None):
    im = Image.open(os.path.join(ATLAS, f'{sheet}.webp')).convert('RGB')
    W, H = im.size
    x0, y0, x1, y1 = region or (0, 0, W, H)
    x0, y0, x1, y1 = max(0, x0), max(0, y0), min(W, x1), min(H, y1)
    crop = im.crop((x0, y0, x1, y1))
    cw, ch = int(crop.width * scale), int(crop.height * scale)
    crop = crop.resize((cw, ch), Image.LANCZOS)
    ov = Image.new('RGBA', (cw, ch), (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)

    def P(pt):
        return ((pt[0] - x0) * scale, (pt[1] - y0) * scale)

    def visible(pt):
        return x0 - 30 <= pt[0] <= x1 + 30 and y0 - 30 <= pt[1] <= y1 + 30

    own_ids = {n['id'] for n in extra['nodes']}
    patched_ids = {p['id'] for p in extra['patches']}

    # tower edges (context) — light blue
    for e in tower_edges:
        a, b = nodes.get(e['a']), nodes.get(e['b'])
        if not a or not b or a.get('sheet') != sheet or b.get('sheet') != sheet:
            continue
        pts = [a['point']] + [p for p in (e.get('via') or [])] + [b['point']]
        if not any(visible(p) for p in pts):
            continue
        d.line([P(p) for p in pts], fill=(90, 150, 220, 150), width=2)

    # extra edges — bright
    for e in extra_edges:
        a, b = nodes.get(e['a']), nodes.get(e['b'])
        if not a or not b or a.get('sheet') != sheet or b.get('sheet') != sheet:
            continue
        pts = [a['point']] + [p for p in (e.get('via') or [])] + [b['point']]
        if not any(visible(p) for p in pts):
            continue
        is_room_approach = a['kind'] == 'room' or b['kind'] == 'room'
        if is_room_approach:
            d.line([P(p) for p in pts], fill=(255, 140, 0, 255), width=4)
        else:
            d.line([P(p) for p in pts], fill=(37, 95, 245, 235), width=4)
            # small white dots at via points
        for p in (e.get('via') or []):
            if visible(p):
                q = P(p)
                d.ellipse([q[0] - 2.5, q[1] - 2.5, q[0] + 2.5, q[1] + 2.5], fill=(255, 255, 255, 230), outline=(37, 95, 245, 255))
        # direction dot in middle
        mid = pts[len(pts) // 2]
        if visible(mid):
            q = P(mid)
            d.ellipse([q[0] - 3, q[1] - 3, q[0] + 3, q[1] + 3], fill=(37, 95, 245, 255))

    # nodes on sheet
    for nid, n in nodes.items():
        if n.get('sheet') != sheet:
            continue
        if not visible(n['point']):
            continue
        q = P(n['point'])
        if nid in own_ids:
            d.ellipse([q[0] - 5, q[1] - 5, q[0] + 5, q[1] + 5], fill=(0, 200, 220, 255), outline=(0, 60, 80, 255), width=1)
            d.text((q[0] + 7, q[1] - 16), nid.split(':')[-1], fill=(0, 70, 90, 255), font=FONTB)
        elif nid in patched_ids or (nid.startswith('p:') and n.get('access') == 'door' and nid in {p['id'] for p in extra['patches']}):
            d.ellipse([q[0] - 5, q[1] - 5, q[0] + 5, q[1] + 5], fill=(230, 30, 30, 255), outline=(255, 255, 255, 255), width=1)
            d.text((q[0] + 7, q[1] - 16), 'door ' + n.get('label', nid), fill=(170, 0, 0, 255), font=FONTB)
        elif n['kind'] == 'stairs':
            d.polygon([(q[0], q[1] - 7), (q[0] - 6, q[1] + 5), (q[0] + 6, q[1] + 5)], outline=(0, 130, 0, 255), fill=(80, 200, 80, 180) if nid in ('s:106:G', 's:104:G', 's:119:arc', 's:122:right', 's:122:corner', 's:122:bar') else None)
            if nid in ('s:106:G', 's:104:G', 's:119:arc', 's:122:right', 's:122:corner', 's:122:bar'):
                d.text((q[0] + 8, q[1] - 16), nid, fill=(0, 110, 0, 255), font=FONTB)
        elif n['kind'] == 'junction':
            d.ellipse([q[0] - 2.5, q[1] - 2.5, q[0] + 2.5, q[1] + 2.5], fill=(70, 120, 190, 180))

    out_im = Image.alpha_composite(crop.convert('RGBA'), ov).convert('RGB')
    if title:
        dd = ImageDraw.Draw(out_im)
        dd.rectangle([0, 0, 9 * len(title) + 10, 22], fill=(255, 255, 255, 230))
        dd.text((5, 4), title, fill=(0, 0, 0, 255), font=FONTB)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    out_im.save(path, quality=88)
    return path


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    sheets = [int(a) for a in args] or [106, 104, 119, 122, 102]
    nodes, tower_edges, extra_edges, extra = load_net()
    for sh in sheets:
        if sh == 102:
            # full overlay for 102 is rendered via ZOOMS as well; still render base
            pass
        p = render(sh, nodes, tower_edges, extra_edges, extra, None, 0.55,
                   os.path.join(OUTDIR, f'ov_{sh}.jpg'), f'extra layer · sheet {sh} · full')
        print(p)
        for name, region, scale in ZOOMS.get(sh, []):
            p = render(sh, nodes, tower_edges, extra_edges, extra, region, scale,
                       os.path.join(OUTDIR, f'ov_{sh}_{name}.jpg'), f'extra · {sh} · {name}')
            print(p)


if __name__ == '__main__':
    main()
