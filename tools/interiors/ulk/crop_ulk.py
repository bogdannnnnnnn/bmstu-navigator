#!/usr/bin/env python3
"""Zoomed crop of the ULK atlas underlay (97/99) with NATIVE webp-pixel coordinate grid.

Usage: python crop_ulk.py <lid> <x0> <y0> <x1> <y1> <out.jpg> [zoom=2.5] [step=20] [minor=10]
Coordinates are native pixels of navigator/public/atlas/{lid}.webp (4096 px wide).
"""
import os
import sys

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas')


def main():
    lid = int(sys.argv[1])
    x0, y0, x1, y1 = [float(v) for v in sys.argv[2:6]]
    out = sys.argv[6]
    zoom = float(sys.argv[7]) if len(sys.argv) > 7 else 2.5
    step = float(sys.argv[8]) if len(sys.argv) > 8 else 20.0
    minor = float(sys.argv[9]) if len(sys.argv) > 9 else step / 2.0
    im = Image.open(os.path.join(ATLAS, f'{lid}.webp')).convert('RGB')
    box = (int(x0), int(y0), int(x1), int(y1))
    crop = im.crop(box)
    cw, ch = int(round((x1 - x0) * zoom)), int(round((y1 - y0) * zoom))
    crop = crop.resize((cw, ch), Image.LANCZOS)
    M = 44
    canvas = Image.new('RGB', (cw + M, ch + M), (250, 248, 243))
    canvas.paste(crop, (M, M))
    dr = ImageDraw.Draw(canvas)
    try:
        f = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf', 12)
    except Exception:
        f = ImageFont.load_default()
    # minor grid
    if minor and minor > 0:
        gx = (int(x0 / minor)) * minor
        while gx <= x1 + 1e-6:
            if gx >= x0 - 1e-6:
                px = M + (gx - x0) * zoom
                dr.line((px, M, px, M + ch), fill=(205, 222, 240), width=1)
            gx += minor
        gy = (int(y0 / minor) * minor)
        while gy <= y1 + 1e-6:
            if gy >= y0 - 1e-6:
                py = M + (gy - y0) * zoom
                dr.line((M, py, M + cw, py), fill=(205, 222, 240), width=1)
            gy += minor
    gx = (int(x0 / step)) * step
    while gx <= x1 + 1e-6:
        if gx >= x0 - 1e-6:
            px = M + (gx - x0) * zoom
            dr.line((px, M, px, M + ch), fill=(70, 140, 220), width=1)
            dr.text((px - 12, 8), f'{gx:.0f}', fill=(10, 50, 140), font=f)
            dr.text((px - 12, M + ch + 6), f'{gx:.0f}', fill=(10, 50, 140), font=f)
        gx += step
    gy = (int(y0 / step)) * step
    while gy <= y1 + 1e-6:
        if gy >= y0 - 1e-6:
            py = M + (gy - y0) * zoom
            dr.line((M, py, M + cw, py), fill=(70, 140, 220), width=1)
            dr.text((2, py - 7), f'{gy:.0f}', fill=(10, 50, 140), font=f)
            dr.text((M + cw + 4, py - 7), f'{gy:.0f}', fill=(10, 50, 140), font=f)
        gy += step
    canvas.save(out, quality=92)
    print('saved', out, canvas.size)


if __name__ == '__main__':
    main()
