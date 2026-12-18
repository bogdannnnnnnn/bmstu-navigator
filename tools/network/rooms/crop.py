#!/usr/bin/env python3
"""Crop an ORIGINAL raw atlas scan (.studio/atlas/raw/<id>.jpg|png) in atlas sheet coordinates
with a labelled coordinate grid (native webp pixels of navigator/public/atlas/index.json).

Usage (from repo root):
  .studio/atlas/venv/bin/python navigator/tools/network/rooms/crop.py <sheet> <x0> <y0> <x1> <y1> <out.jpg> [zoom=1.0] [step=50] [minor=25] [grid=1]

Coordinates: x=(rawX-crop[0])*w/(crop[2]-crop[0]), y=(rawY-crop[1])*h/(crop[3]-crop[1]).
Source of truth is the RAW scan (not the filtered webp).
"""
import json
import os
import sys

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas')
RAW = os.path.join(ROOT, '.studio', 'atlas', 'raw')
IDX = json.load(open(os.path.join(ATLAS, 'index.json'), encoding='utf-8'))


def level_meta(sheet):
    for b in IDX['buildings']:
        for l in b['levels']:
            if l['id'] == sheet:
                return b['id'], l
    raise KeyError(sheet)


def raw_path(sheet):
    for ext in ('jpg', 'png'):
        p = os.path.join(RAW, f'{sheet}.{ext}')
        if os.path.exists(p):
            return p
    raise FileNotFoundError(sheet)


def resampled_raw(sheet):
    _, l = level_meta(sheet)
    im = Image.open(raw_path(sheet))
    if im.mode in ('RGBA', 'LA', 'P'):
        im = im.convert('RGBA')
        bg = Image.new('RGBA', im.size, (255, 255, 255, 255))
        im = Image.alpha_composite(bg, im).convert('RGB')
    else:
        im = im.convert('RGB')
    x0, y0, x1, y1 = l['crop']
    w, h = l['w'], l['h']
    sx = (x1 - x0) / w
    sy = (y1 - y0) / h
    return im.transform((w, h), Image.AFFINE, (sx, 0, x0, 0, sy, y0), resample=Image.BICUBIC)


def crop_to(sheet, x0, y0, x1, y1, out, zoom=1.0, step=50.0, minor=25.0, grid=1):
    im = resampled_raw(sheet)
    w, h = im.size
    x0 = max(0.0, x0); y0 = max(0.0, y0); x1 = min(float(w), x1); y1 = min(float(h), y1)
    box = (int(round(x0)), int(round(y0)), int(round(x1)), int(round(y1)))
    crop = im.crop(box)
    cw, ch = int(round((x1 - x0) * zoom)), int(round((y1 - y0) * zoom))
    crop = crop.resize((cw, ch), Image.LANCZOS)
    M = 46
    canvas = Image.new('RGB', (cw + M, ch + M), (250, 249, 245))
    canvas.paste(crop, (M, M))
    dr = ImageDraw.Draw(canvas)
    try:
        f = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf', 12)
    except Exception:
        f = ImageFont.load_default()
    if grid:
        if minor and minor > 0:
            gx = int(x0 // minor) * minor
            while gx <= x1 + 1e-6:
                if gx >= x0 - 1e-6 and gx > 0:
                    px = M + (gx - x0) * zoom
                    dr.line((px, M, px, M + ch), fill=(215, 228, 244), width=1)
                gx += minor
            gy = int(y0 // minor) * minor
            while gy <= y1 + 1e-6:
                if gy >= y0 - 1e-6 and gy > 0:
                    py = M + (gy - y0) * zoom
                    dr.line((M, py, M + cw, py), fill=(215, 228, 244), width=1)
                gy += minor
        gx = int(x0 // step) * step
        while gx <= x1 + 1e-6:
            if gx >= x0 - 1e-6 and gx > 0:
                px = M + (gx - x0) * zoom
                dr.line((px, M, px, M + ch), fill=(90, 150, 225), width=1)
                dr.text((px - 12, 8), f'{gx:.0f}', fill=(10, 50, 140), font=f)
                dr.text((px - 12, M + ch + 6), f'{gx:.0f}', fill=(10, 50, 140), font=f)
            gx += step
        gy = int(y0 // step) * step
        while gy <= y1 + 1e-6:
            if gy >= y0 - 1e-6 and gy > 0:
                py = M + (gy - y0) * zoom
                dr.line((M, py, M + cw, py), fill=(90, 150, 225), width=1)
                dr.text((2, py - 7), f'{gy:.0f}', fill=(10, 50, 140), font=f)
                dr.text((M + cw + 4, py - 7), f'{gy:.0f}', fill=(10, 50, 140), font=f)
            gy += step
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    canvas.save(out, quality=93)
    return out


def main():
    sheet = int(sys.argv[1])
    x0, y0, x1, y1 = [float(v) for v in sys.argv[2:6]]
    out = sys.argv[6]
    zoom = float(sys.argv[7]) if len(sys.argv) > 7 else 1.0
    step = float(sys.argv[8]) if len(sys.argv) > 8 else 50.0
    minor = float(sys.argv[9]) if len(sys.argv) > 9 else step / 2.0
    grid = int(sys.argv[10]) if len(sys.argv) > 10 else 1
    crop_to(sheet, x0, y0, x1, y1, out, zoom, step, minor, grid)
    print('saved', out)


if __name__ == '__main__':
    main()
