#!/usr/bin/env python3
"""Zoomed crop of atlas underlay with authoring-frame (1220-wide) coordinate grid, for manual measurement.

Usage: python crop_ref.py <level_id> <x0> <y0> <x1> <y1> <out.jpg> [zoom=3] [step=10]
Coordinates are in the 1220-wide authoring frame.
"""
import json
import os
import sys

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..'))
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas')


def main():
    lid = int(sys.argv[1])
    x0, y0, x1, y1 = [float(v) for v in sys.argv[2:6]]
    out = sys.argv[6]
    zoom = float(sys.argv[7]) if len(sys.argv) > 7 else 3.0
    step = float(sys.argv[8]) if len(sys.argv) > 8 else 10.0
    doc = json.load(open(os.path.join(ATLAS, f'{lid}.json')))
    w, h = doc['w'], doc['h']
    s = w / 1220.0
    im = Image.open(os.path.join(ATLAS, f'{lid}.webp')).convert('RGB')
    box = (int(x0 * s), int(y0 * s), int(x1 * s), int(y1 * s))
    crop = im.crop(box)
    cw, ch = int(round((x1 - x0) * zoom)), int(round((y1 - y0) * zoom))
    crop = crop.resize((cw, ch), Image.LANCZOS)
    # paste on canvas with 34px margins for labels
    M = 36
    canvas = Image.new('RGB', (cw + M, ch + M), (250, 248, 243))
    canvas.paste(crop, (M, M))
    dr = ImageDraw.Draw(canvas)
    try:
        f = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf', 12)
    except Exception:
        f = ImageFont.load_default()
    gx = int(x0 / step) * step
    while gx <= x1 + 1e-6:
        if gx >= x0 - 1e-6:
            px = M + (gx - x0) * zoom
            dr.line((px, M, px, M + ch), fill=(90, 150, 220), width=1)
            dr.text((px - 10, 10), f'{gx:.0f}', fill=(20, 70, 150), font=f)
            for gy in range(int(y0), int(y1) + 1, 20):
                dr.line((px, M + (gy + 3 - y0) * zoom - 3, px, M + (gy + 3 - y0) * zoom - 3), fill=(180, 200, 230), width=1)
        gx += step
    gy = int(y0 / step) * step
    while gy <= y1 + 1e-6:
        if gy >= y0 - 1e-6:
            py = M + (gy - y0) * zoom
            dr.line((M, py, M + cw, py), fill=(90, 150, 220), width=1)
            dr.text((2, py - 7), f'{gy:.0f}', fill=(20, 70, 150), font=f)
        gy += step
    canvas.save(out, quality=90)
    print('saved', out, canvas.size)


if __name__ == '__main__':
    main()
