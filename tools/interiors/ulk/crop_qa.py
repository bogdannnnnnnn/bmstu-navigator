#!/usr/bin/env python3
"""Side-by-side QA crop (underlay | overlay | clean) for ULK sheets at native webp scale.

Usage: crop_qa.py <lid> <x0> <y0> <x1> <y1> <out.jpg> [zoom=1.0]
Geometry is drawn from navigator/public/interiors/{lid}.json, underlay from atlas webp.
"""
import json
import os
import sys

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas')
INT = os.path.join(ROOT, 'navigator', 'public', 'interiors')


def draw(doc, box, mode, zoom):
    x0, y0, x1, y1 = box
    w, h = int(round((x1 - x0) * zoom)), int(round((y1 - y0) * zoom))
    if mode == 'und':
        im = Image.open(os.path.join(ATLAS, f'{doc["id"]}.webp')).convert('RGB').crop(box)
        return im.resize((w, h), Image.LANCZOS)
    if mode == 'ov':
        und = Image.open(os.path.join(ATLAS, f'{doc["id"]}.webp')).convert('RGB')
        canvas = np.asarray(und).copy()
        # lighten
        canvas = (canvas.astype(np.float32) * 0.45 + 255 * 0.55).astype(np.uint8)
        S = 16

        def pts(poly):
            return np.round(np.asarray(poly, dtype=np.float64) * S).astype(np.int32).reshape(-1, 1, 2)

        layer = canvas.copy()
        for wl in doc['walls']:
            cv2.fillPoly(layer, [pts(wl)], (40, 40, 225), lineType=cv2.LINE_AA, shift=4)
        canvas = cv2.addWeighted(layer, 0.42, canvas, 0.58, 0)
        for wl in doc['walls']:
            cv2.polylines(canvas, [pts(wl)], True, (20, 20, 160), 1, cv2.LINE_AA, shift=4)
        for r in doc['rooms']:
            cv2.polylines(canvas, [pts(r['polygon'])], True, (30, 150, 50), 1, cv2.LINE_AA, shift=4)
        for st in doc['stairs']:
            cv2.polylines(canvas, [pts(st['polygon'])], True, (170, 40, 170), 2, cv2.LINE_AA, shift=4)
        for seg in doc['windows']:
            a = (int(round(seg[0] * S)), int(round(seg[1] * S))); b = (int(round(seg[2] * S)), int(round(seg[3] * S)))
            cv2.line(canvas, a, b, (200, 120, 20), 5, cv2.LINE_AA, shift=4)
        for seg in doc['doors']:
            a = (int(round(seg[0] * S)), int(round(seg[1] * S))); b = (int(round(seg[2] * S)), int(round(seg[3] * S)))
            cv2.line(canvas, a, b, (0, 140, 235), 5, cv2.LINE_AA, shift=4)
        im = Image.fromarray(canvas).crop(box)
        return im.resize((w, h), Image.LANCZOS)
    # clean
    bg = np.full((doc['h'], doc['w'], 3), (247, 245, 240), np.uint8)
    S = 16

    def pts(poly):
        return np.round(np.asarray(poly, dtype=np.float64) * S).astype(np.int32).reshape(-1, 1, 2)

    slab_m = np.zeros((doc['h'], doc['w']), np.uint8)
    for sl in doc['slabs']:
        cv2.fillPoly(slab_m, [pts(sl)], 255, lineType=cv2.LINE_AA, shift=4)
    bg[slab_m > 0] = (206, 215, 221)
    im = bg
    room_cols = [(236, 226, 205), (222, 232, 224), (228, 222, 236), (238, 228, 222), (219, 229, 238),
                 (236, 235, 214), (232, 221, 214), (223, 235, 233), (239, 232, 218), (226, 224, 233)]
    floor = np.zeros((doc['h'], doc['w']), np.uint8)
    for r in doc['rooms']:
        cv2.fillPoly(floor, [pts(r['polygon'])], 255, lineType=cv2.LINE_AA, shift=4)
    for st in doc['stairs']:
        cv2.fillPoly(floor, [pts(st['polygon'])], 255, lineType=cv2.LINE_AA, shift=4)
    im[floor > 0] = (238, 239, 234)
    for i, r in enumerate(doc['rooms']):
        col = room_cols[i % len(room_cols)]
        m = np.zeros((doc['h'], doc['w']), np.uint8)
        cv2.fillPoly(m, [pts(r['polygon'])], 255, lineType=cv2.LINE_AA, shift=4)
        im[m > 0] = col
    for st in doc['stairs']:
        p = np.array(st['polygon'], dtype=np.float32)
        cv2.fillPoly(im, [np.round(p * S).astype(np.int32).reshape(-1, 1, 2)], (232, 226, 212), lineType=cv2.LINE_AA, shift=4)
        n = max(1, int(st['steps']))
        a0, a1, a2, a3 = p
        v = a3 - a0
        for k in range(1, n):
            q0 = a0 + v * (k / n); q1 = a1 + (a2 - a1) * (k / n)
            cv2.line(im, (int(round(q0[0] * S)), int(round(q0[1] * S))), (int(round(q1[0] * S)), int(round(q1[1] * S))),
                     (150, 140, 122), 2, cv2.LINE_AA, shift=4)
    wm = np.zeros((doc['h'], doc['w']), np.uint8)
    for wl in doc['walls']:
        cv2.fillPoly(wm, [pts(wl)], 255, lineType=cv2.LINE_AA, shift=4)
    im[wm > 0] = (250, 249, 245)
    for wl in doc['walls']:
        cv2.polylines(im, [pts(wl)], True, (122, 143, 158), 1, cv2.LINE_AA, shift=4)
    for seg in doc['windows']:
        a = (int(round(seg[0] * S)), int(round(seg[1] * S))); b = (int(round(seg[2] * S)), int(round(seg[3] * S)))
        cv2.line(im, a, b, (132, 168, 190), 10, cv2.LINE_AA, shift=4)
    for seg in doc['doors']:
        a = (int(round(seg[0] * S)), int(round(seg[1] * S))); b = (int(round(seg[2] * S)), int(round(seg[3] * S)))
        cv2.line(im, a, b, (214, 158, 88), 9, cv2.LINE_AA, shift=4)
    return Image.fromarray(im).crop(box).resize((w, h), Image.LANCZOS)


def main():
    lid = int(sys.argv[1])
    box = tuple(int(float(v)) for v in sys.argv[2:6])
    out = sys.argv[6]
    zoom = float(sys.argv[7]) if len(sys.argv) > 7 else 1.0
    doc = json.load(open(os.path.join(INT, f'{lid}.json'), encoding='utf-8'))
    panels = [draw(doc, box, m, zoom) for m in ('und', 'ov', 'clean')]
    W, H = panels[0].size
    sheet = Image.new('RGB', (W, H * 3 + 8), (240, 238, 232))
    for i, p in enumerate(panels):
        sheet.paste(p, (0, i * (H + 4)))
    sheet.save(out, quality=90)
    print('saved', out, sheet.size)


if __name__ == '__main__':
    main()
