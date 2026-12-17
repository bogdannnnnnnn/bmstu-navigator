#!/usr/bin/env python3
"""Render network nodes/edges over an atlas sheet for visual QA (group other).

Usage:
  render_overlay.py NETWORK.json SHEET OUT.jpg [SCALE] [CROP x0,y0,x1,y1]

Edges are drawn only when both endpoints are on SHEET (own sheet); cross-sheet
links are listed as a legend line "↕ stairs/lift/..." instead of a line in air.
"""
import json
import os
import sys
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas')

COLORS = {
    'walk': (0, 110, 255, 235),
    'seam': (150, 0, 200, 230),
    'street': (0, 150, 90, 230),
    'stairs': (230, 120, 0, 230),
    'lift': (230, 0, 150, 230),
    'exit': (0, 0, 0, 230),
    'guide': (120, 120, 120, 230),
}
KIND_COLOR = {
    'room': (220, 0, 0, 255),
    'junction': (0, 130, 200, 255),
    'stairs': (230, 120, 0, 255),
    'lift': (230, 0, 150, 255),
    'entrance': (0, 0, 0, 255),
    'poi': (110, 0, 180, 255),
    'building': (0, 0, 0, 255),
}
BG = (250, 249, 245)


def render(network, sheet, out, scale=0.6, crop=None, show_labels=True, quiet=False, raw=True, doc=None):
    if doc is None:
        with open(network, encoding='utf-8') as f:
            doc = json.load(f)
    nodes = [n for n in doc['nodes'] if n.get('sheet') == sheet]
    by_id = {n['id']: n for n in doc['nodes']}
    own = {n['id'] for n in nodes}
    if raw:
        from rawcrop import resampled_raw
        im = resampled_raw(sheet).convert('RGB')
    else:
        im = Image.open(os.path.join(ATLAS, f'{sheet}.webp')).convert('RGB')
    w, h = im.size
    x0, y0, x1, y1 = crop if crop else (0, 0, w, h)
    x0 = max(0, x0); y0 = max(0, y0); x1 = min(w, x1); y1 = min(h, y1)
    im = im.crop((x0, y0, x1, y1))
    im = im.resize((int(im.width * scale), int(im.height * scale)), Image.LANCZOS).convert('RGBA')
    ov = Image.new('RGBA', im.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    try:
        font = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf', 12)
        fontb = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial Bold.ttf', 13)
    except Exception:
        font = fontb = ImageFont.load_default()

    def P(pt):
        return ((pt[0] - x0) * scale, (pt[1] - y0) * scale)

    if not quiet:
        for e in doc.get('edges', []):
            a, b = e.get('a'), e.get('b')
            if a not in own or b not in own:
                continue
            na, nb = by_id[a], by_id[b]
            if na.get('sheet') != sheet or nb.get('sheet') != sheet:
                continue
            pts = [na.get('point')] + [p for p in (e.get('via') or [])] + [nb.get('point')]
            col = COLORS.get(e.get('kind'), (90, 90, 90, 230))
            pp = [P(p) for p in pts if p is not None]
            if len(pp) >= 2:
                d.line(pp, fill=col, width=3 if e.get('kind') != 'walk' else 2)
                if e.get('kind') == 'walk':
                    for k in range(len(pp) - 1):
                        if k % 2 == 0:
                            mx = (pp[k][0] + pp[k + 1][0]) / 2
                            my = (pp[k][1] + pp[k + 1][1]) / 2
                            d.ellipse([mx - 2, my - 2, mx + 2, my + 2], fill=col)
    for n in nodes:
        if 'point' in n and n.get('point') is not None:
            x, y = P(n['point'])
            kind = n.get('kind', 'room')
            col = KIND_COLOR.get(kind, (0, 0, 0, 255))
            r = 4 if kind == 'room' else 5
            if kind == 'room' and n.get('access') == 'plan':
                d.ellipse([x - r, y - r, x + r, y + r], outline=col, width=2)
            else:
                d.ellipse([x - r, y - r, x + r, y + r], fill=col, outline=(255, 255, 255, 255), width=1)
            if kind == 'room' and 'center' in n and n.get('center') is not None:
                cx, cy = P(n['center'])
                if n.get('access') != 'plan':
                    d.line([(x, y), (cx, cy)], fill=(255, 0, 0, 110), width=1)
                d.ellipse([cx - 2, cy - 2, cx + 2, cy + 2], fill=(255, 0, 0, 200))
            if show_labels:
                txt = n.get('label') or n['id']
                tx, ty = x + 5, y - 13
                bb = d.textbbox((tx, ty), txt, font=fontb if kind != 'room' else font)
                d.rectangle([bb[0] - 1, bb[1] - 1, bb[2] + 1, bb[3] + 1], fill=(255, 255, 255, 200))
                d.text((tx, ty), txt, fill=(0, 0, 0, 255), font=fontb if kind != 'room' else font)
    out_im = Image.alpha_composite(im, ov).convert('RGB')
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    out_im.save(out, quality=88)
    return out


def main():
    network = sys.argv[1]
    sheet = int(sys.argv[2])
    out = sys.argv[3]
    scale = float(sys.argv[4]) if len(sys.argv) > 4 else 0.6
    crop = None
    raw = True
    if len(sys.argv) > 5 and sys.argv[5] == 'CROP':
        crop = tuple(float(v) for v in sys.argv[6].split(','))
    if '--webp' in sys.argv:
        raw = False
    print('saved', render(network, sheet, out, scale, crop, raw=raw))


if __name__ == '__main__':
    main()
