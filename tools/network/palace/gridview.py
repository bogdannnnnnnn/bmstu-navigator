#!/usr/bin/env python3
"""Crop a palace sheet with a labelled coordinate grid for measuring thresholds.

Sheets 62/64/111 are stored upside-down relative to the contract "rot" frame (neck*.jpg):
    raw_webp = [4096 - x_rot, h - y_rot]
The raw atlas webp itself is in natural reading orientation (room labels upright);
sheet 67 is not rotated.

Usage:
  gridview.py <sheet> <x0> <y0> <x1> <y1> <out.jpg> [max_w=1400] [step=50] [minor=25] [frame=raw]
frame=raw -> coordinates/labels in raw atlas webp pixels (image upright);
frame=rot -> rotated 180 image and coordinates in contract neck frame (for 62/64/111 only).
"""
import os
import sys

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas')
H = {62: 1636, 64: 1644, 111: 1629, 67: 1347}


def main():
    sheet = int(sys.argv[1])
    x0, y0, x1, y1 = [float(v) for v in sys.argv[2:6]]
    out = sys.argv[6]
    max_w = int(sys.argv[7]) if len(sys.argv) > 7 else 1400
    step = float(sys.argv[8]) if len(sys.argv) > 8 else 50.0
    minor = float(sys.argv[9]) if len(sys.argv) > 9 else step / 2.0
    frame = sys.argv[10] if len(sys.argv) > 10 else 'raw'
    im = Image.open(os.path.join(ATLAS, f'{sheet}.webp')).convert('RGB')
    if frame == 'rot':
        im = im.rotate(180)
    box = (int(round(x0)), int(round(y0)), int(round(x1)), int(round(y1)))
    crop = im.crop(box)
    zoom = min(max_w / max(1, (x1 - x0)), 6.0)
    cw, ch = int(round((x1 - x0) * zoom)), int(round((y1 - y0) * zoom))
    crop = crop.resize((cw, ch), Image.LANCZOS)
    M = 44
    canvas = Image.new('RGB', (cw + M, ch + M), (250, 249, 245))
    canvas.paste(crop, (M, M))
    dr = ImageDraw.Draw(canvas)
    try:
        f = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf', 12)
    except Exception:
        f = ImageFont.load_default()

    def gx_lines(stepv, color):
        gx = int(x0 // stepv) * stepv
        while gx <= x1 + 1e-6:
            if gx >= x0 - 1e-6:
                px = M + (gx - x0) * zoom
                dr.line((px, M, px, M + ch), fill=color, width=1)
            gx += stepv

    def gy_lines(stepv, color):
        gy = int(y0 // stepv) * stepv
        while gy <= y1 + 1e-6:
            if gy >= y0 - 1e-6:
                py = M + (gy - y0) * zoom
                dr.line((M, py, M + cw, py), fill=color, width=1)
            gy += stepv

    if minor and minor > 0:
        gx_lines(minor, (220, 232, 245))
        gy_lines(minor, (220, 232, 245))
    gx_lines(step, (70, 140, 225))
    gy_lines(step, (70, 140, 225))
    gx = int(x0 // step) * step
    while gx <= x1 + 1e-6:
        if gx >= x0 - 1e-6:
            px = M + (gx - x0) * zoom
            dr.text((px - 12, 6), f'{gx:.0f}', fill=(10, 50, 140), font=f)
            dr.text((px - 12, M + ch + 5), f'{gx:.0f}', fill=(10, 50, 140), font=f)
        gx += step
    gy = int(y0 // step) * step
    while gy <= y1 + 1e-6:
        if gy >= y0 - 1e-6:
            py = M + (gy - y0) * zoom
            dr.text((2, py - 7), f'{gy:.0f}', fill=(10, 50, 140), font=f)
            dr.text((M + cw + 4, py - 7), f'{gy:.0f}', fill=(10, 50, 140), font=f)
        gy += step
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    canvas.save(out, quality=94)
    print('saved', out, canvas.size, 'zoom', round(zoom, 3))


if __name__ == '__main__':
    main()
