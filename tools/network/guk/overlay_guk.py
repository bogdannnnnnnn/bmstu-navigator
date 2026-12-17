#!/usr/bin/env python3
"""Render GUK network overlay on ORIGINAL atlas webp sheets + per-sheet crops into .studio/qa/navigator/net/guk/."""
import json
import os
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
NET = os.path.join(ROOT, 'navigator', 'public', 'network', 'guk.json')
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas')
OUT = os.path.join(ROOT, '.studio', 'qa', 'navigator', 'net', 'guk')
os.makedirs(OUT, exist_ok=True)
doc = json.load(open(NET, encoding='utf-8'))
nodes = {n['id']: n for n in doc['nodes']}
COL = {'walk': (30, 110, 255, 210), 'seam': (180, 40, 210, 230), 'stairs': (0, 160, 120, 230), 'lift': (255, 140, 0, 230)}
for lid in (78, 103, 121):
    base = Image.open(os.path.join(ATLAS, f'{lid}.webp')).convert('RGBA')
    ov = Image.new('RGBA', base.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    s = base.size[0] / 1220.0
    for e in doc['edges']:
        if e['kind'] not in ('walk', 'seam'):
            continue
        a = nodes[e['a']]; b = nodes[e['b']]
        if a['sheet'] != lid and b['sheet'] != lid:
            continue
        pts = []
        if a['sheet'] == lid:
            pts.append(tuple(a['point']))
        for p in e.get('via', []):
            pts.append(tuple(p))
        if b['sheet'] == lid:
            # an edge may carry its own entrance point (e.g. second door of 433) without
            # changing the single room vertex point
            pts.append(tuple(e['doorPoint']) if e.get('doorPoint') else tuple(b['point']))
        if len(pts) >= 2:
            d.line(pts, fill=COL[e['kind']], width=max(2, int(3 * s)))
    for n in doc['nodes']:
        if n['sheet'] != lid:
            continue
        x, y = n['point']
        if n['kind'] == 'room':
            r = max(4, int(4 * s)) if n.get('access') == 'door' else max(3, int(3 * s))
            col = (220, 20, 30, 255) if n.get('access') == 'door' else (130, 90, 30, 255)
            d.ellipse([x - r, y - r, x + r, y + r], outline=col, width=max(2, int(2 * s)), fill=(255, 230, 180, 180))
            if n.get('center'):
                cx, cy = n['center']; rc = max(2, int(2 * s))
                d.ellipse([cx - rc, cy - rc, cx + rc, cy + rc], fill=(220, 20, 30, 180))
        elif n['kind'] == 'junction':
            r = max(3, int(2.5 * s)); d.ellipse([x - r, y - r, x + r, y + r], fill=(20, 80, 220, 230))
        elif n['kind'] == 'stairs':
            r = max(5, int(5 * s)); d.rectangle([x - r, y - r, x + r, y + r], outline=(0, 140, 90, 255), width=max(2, int(3 * s)))
        elif n['kind'] == 'lift':
            r = max(5, int(5 * s)); d.rectangle([x - r, y - r, x + r, y + r], outline=(255, 120, 0, 255), width=max(2, int(3 * s)))
    comp = Image.alpha_composite(base, ov).convert('RGB')
    full = os.path.join(OUT, f'overlay_{lid}.png')
    comp.save(full)
    # QA crops (atlas px)
    crops = {
        78: [('all', (0, 0, base.width, base.height))],
        103: [('west', (0, 900, 1100, 1900)), ('south', (1300, 2300, 3700, 3250)),
              ('east_top', (3100, 100, 4096, 1400)), ('east_bottom', (3100, 1350, 4096, 3299)),
              ('hall41', (3100, 2250, 4000, 3200))],
        121: [('left_top', (50, 80, 900, 1500)), ('bottom', (400, 2200, 2700, 3198)),
              ('arc', (1900, 800, 3100, 2400)), ('junction', (2950, 850, 4096, 1500))],
    }[lid]
    for name, box in crops:
        c = comp.crop(box)
        # scale to max 1500 px wide for viewing
        if c.width > 1500:
            c = c.resize((1500, int(c.height * 1500 / c.width)))
        c.save(os.path.join(OUT, f'crop_{lid}_{name}.png'))
print('wrote overlays to', OUT)
