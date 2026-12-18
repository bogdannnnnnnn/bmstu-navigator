#!/usr/bin/env python3
"""Crop an atlas sheet and draw a coordinate grid (pixels of the source webp).

Usage: grid.py SHEET X0 Y0 X1 Y1 [SCALE] [STEP] [OUT] [TITLE]
Default output: .studio/qa/navigator/p2/extra/work/grid_<sheet>_<x0>_<y0>_<x1>_<y1>.jpg
"""
import os
import sys
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))))
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas')
WORK = os.path.join(ROOT, '.studio', 'qa', 'navigator', 'p2', 'extra', 'work')


def grid(sheet, x0, y0, x1, y1, scale=1.0, step=50, out=None, title=None):
    im = Image.open(os.path.join(ATLAS, f'{sheet}.webp')).convert('RGB')
    w, h = im.size
    x0, y0, x1, y1 = max(0, x0), max(0, y0), min(w, x1), min(h, y1)
    crop = im.crop((x0, y0, x1, y1))
    crop = crop.resize((int(crop.width * scale), int(crop.height * scale)), Image.LANCZOS)
    d = ImageDraw.Draw(crop, 'RGBA')
    try:
        font = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf', 13)
    except Exception:
        font = ImageFont.load_default()
    gx = (x0 // step) * step
    while gx <= x1:
        if gx >= x0:
            px = (gx - x0) * scale
            major = (gx % (step * 2) == 0)
            d.line([(px, 0), (px, crop.height)], fill=(255, 0, 0, 110 if major else 60), width=1)
            d.text((px + 2, 2), str(gx), fill=(200, 0, 0, 255), font=font)
            d.text((px + 2, crop.height - 16), str(gx), fill=(200, 0, 0, 255), font=font)
        gx += step
    gy = (y0 // step) * step
    while gy <= y1:
        if gy >= y0:
            py = (gy - y0) * scale
            major = (gy % (step * 2) == 0)
            d.line([(0, py), (crop.width, py)], fill=(0, 0, 255, 110 if major else 60), width=1)
            d.text((2, py + 1), str(gy), fill=(0, 0, 200, 255), font=font)
            d.text((crop.width - 34, py + 1), str(gy), fill=(0, 0, 200, 255), font=font)
        gy += step
    if title:
        d.rectangle([0, 0, 8 * len(title) + 8, 20], fill=(255, 255, 255, 220))
        d.text((4, 3), title, fill=(0, 0, 0, 255), font=font)
    if out is None:
        out = os.path.join(WORK, f'grid_{sheet}_{x0}_{y0}_{x1}_{y1}.jpg')
    os.makedirs(os.path.dirname(out), exist_ok=True)
    crop.save(out, quality=90)
    return out


if __name__ == '__main__':
    a = sys.argv[1:]
    sheet = int(a[0])
    x0, y0, x1, y1 = map(int, a[1:5])
    scale = float(a[5]) if len(a) > 5 else 1.0
    step = int(a[6]) if len(a) > 6 else 50
    out = a[7] if len(a) > 7 and a[7] else None
    title = a[8] if len(a) > 8 else None
    print(grid(sheet, x0, y0, x1, y1, scale, step, out, title))
