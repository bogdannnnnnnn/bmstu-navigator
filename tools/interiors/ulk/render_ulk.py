#!/usr/bin/env python3
"""QA previews for ULK sheets (97/99): clean drawing without scan, overlay on atlas, side-by-side summary.

Writes to .studio/atlas/ulk/:
  clean_{id}.jpg    clean architectural drawing (no scan underneath)
  overlay_{id}.jpg  geometry over the original atlas underlay
  summary_{id}.jpg  underlay | overlay | clean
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
STUDIO = os.path.join(ROOT, '.studio', 'atlas', 'ulk')

PALETTE = [(236, 226, 205), (222, 232, 224), (228, 222, 236), (238, 228, 222), (219, 229, 238),
           (236, 235, 214), (232, 221, 214), (223, 235, 233), (239, 232, 218), (226, 224, 233)]


def font(size, bold=True):
    cands = ['/System/Library/Fonts/Supplemental/Arial Bold.ttf' if bold else '/System/Library/Fonts/Supplemental/Arial.ttf',
             '/System/Library/Fonts/Supplemental/Arial.ttf']
    for p in cands:
        try:
            return ImageFont.truetype(p, size)
        except Exception:
            pass
    return ImageFont.load_default()


def room_color(name, idx=0):
    h = idx
    for ch in (name or ''):
        h = (h * 131 + ord(ch)) & 0xffffffff
    return PALETTE[h % len(PALETTE)]


def _area(poly):
    x = np.array([p[0] for p in poly], dtype=float); y = np.array([p[1] for p in poly], dtype=float)
    return 0.5 * float(np.dot(x, np.roll(y, -1)) - np.dot(y, np.roll(x, -1)))


def render_clean(doc, long_side=2000, labels=True):
    w, h = doc['w'], doc['h']
    s = long_side / float(max(w, h))
    pw, ph = int(round(w * s)), int(round(h * s))
    bg = np.full((ph, pw, 3), (247, 245, 240), np.uint8)

    def pts_of(poly, scale=s):
        return np.round(np.asarray(poly, dtype=np.float64) * scale).astype(np.int32)

    slab_m = np.zeros((ph, pw), np.uint8)
    for sl in doc['slabs']:
        cv2.fillPoly(slab_m, [pts_of(sl)], 255, lineType=cv2.LINE_AA)
    bg[slab_m > 0] = (206, 215, 221)
    im = bg.copy()
    cov = np.zeros((ph, pw), np.uint8)
    for wl in doc['walls']:
        cv2.fillPoly(cov, [pts_of(wl)], 255, lineType=cv2.LINE_AA)
    for r in doc['rooms']:
        cv2.fillPoly(cov, [pts_of(r['polygon'])], 255, lineType=cv2.LINE_AA)
    for st in doc['stairs']:
        cv2.fillPoly(cov, [pts_of(st['polygon'])], 255, lineType=cv2.LINE_AA)
    floor_m = ((slab_m > 0) & (cov == 0)).astype(np.uint8) * 255
    rim = cv2.erode(slab_m, np.ones((max(3, int(round(2 + 0.10 * doc['unit'] * s)) | 1),) * 2, np.uint8))
    floor_m = cv2.bitwise_and(floor_m, rim)
    im[floor_m > 0] = (238, 239, 234)

    for idx, r in enumerate(doc['rooms']):
        col = room_color(r['name'], idx)
        pts = pts_of(r['polygon'])
        m = np.zeros((ph, pw), np.uint8)
        cv2.fillPoly(m, [pts], 255, lineType=cv2.LINE_AA)
        im[m > 0] = col
        cv2.polylines(im, [pts], True, (150, 160, 168), 1, cv2.LINE_AA)

    u = doc['unit'] * s
    for st in doc['stairs']:
        p = [np.array(q, dtype=np.float32) * s for q in st['polygon']]
        pts = np.round(np.array(p)).astype(np.int32)
        m = np.zeros((ph, pw), np.uint8)
        cv2.fillPoly(m, [pts.reshape(-1, 1, 2)], 255, lineType=cv2.LINE_AA)
        im[m > 0] = (232, 228, 216)
        n = max(1, int(st.get('steps', 10)))
        a0, a1, a2, a3 = p[0], p[1], p[2], p[3]
        v = a3 - a0
        for k in range(1, n):
            q0 = a0 + v * (k / n)
            q1 = a1 + (a2 - a1) * (k / n)
            cv2.line(im, tuple(np.round(q0).astype(int)), tuple(np.round(q1).astype(int)), (158, 148, 130), 1, cv2.LINE_AA)
        cv2.polylines(im, [pts.reshape(-1, 1, 2)], True, (120, 112, 98), 1, cv2.LINE_AA)

    wall_m = np.zeros((ph, pw), np.uint8)
    for wl in doc['walls']:
        cv2.fillPoly(wall_m, [pts_of(wl)], 255, lineType=cv2.LINE_AA)
    M = np.float32([[1, 0, 2.2], [0, 1, 2.8]])
    sh = cv2.warpAffine(wall_m, M, (pw, ph))
    sh = cv2.GaussianBlur(sh, (0, 0), 3.0)
    im = (im.astype(np.float32) * (1 - 0.22 * (sh[..., None] / 255.0))).astype(np.uint8)
    im[wall_m > 0] = (250, 249, 245)
    for wl in doc['walls']:
        cv2.polylines(im, [pts_of(wl)], True, (122, 143, 158), 1, cv2.LINE_AA)

    for seg in doc['windows']:
        x1, y1, x2, y2 = [v * s for v in seg]
        thick = max(2, int(round(0.24 * u)))
        cv2.line(im, (int(round(x1)), int(round(y1))), (int(round(x2)), int(round(y2))), (244, 247, 248), thick + 2, cv2.LINE_AA)
        cv2.line(im, (int(round(x1)), int(round(y1))), (int(round(x2)), int(round(y2))), (132, 168, 190), thick, cv2.LINE_AA)
    for seg in doc['doors']:
        x1, y1, x2, y2 = [v * s for v in seg]
        thick = max(2, int(round(0.20 * u)))
        cv2.line(im, (int(round(x1)), int(round(y1))), (int(round(x2)), int(round(y2))), (214, 158, 88), thick, cv2.LINE_AA)

    base = Image.fromarray(im)
    if labels:
        dr = ImageDraw.Draw(base)
        fs = max(9, int(round(0.42 * u)))
        f = font(fs)
        placed = []
        for r in sorted(doc['rooms'], key=lambda r: -abs(_area(r['polygon']))):
            nm = r['name']
            if not nm:
                continue
            cx, cy = r['center'][0] * s, r['center'][1] * s
            tw = dr.textlength(nm, font=f)
            box = [cx - tw / 2 - 2, cy - fs / 2 - 1, cx + tw / 2 + 2, cy + fs / 2 + 2]
            if any(not (box[2] < q[0] or box[0] > q[2] or box[3] < q[1] or box[1] > q[3]) for q in placed):
                continue
            placed.append(box)
            for ox, oy in ((-1, 0), (1, 0), (0, -1), (0, 1), (0, 0)):
                dr.text((cx - tw / 2 + ox, cy - fs / 2 + oy), nm, font=f, fill=(255, 255, 255))
            dr.text((cx - tw / 2, cy - fs / 2), nm, font=f, fill=(34, 44, 56))
    return base


def render_overlay(doc, long_side=2000):
    w, h = doc['w'], doc['h']
    s = long_side / float(max(w, h))
    pw, ph = int(round(w * s)), int(round(h * s))
    und = np.asarray(Image.open(os.path.join(ATLAS, f'{doc["id"]}.webp')).convert('RGB').resize((pw, ph), Image.LANCZOS)).copy()
    ov = cv2.cvtColor(und, cv2.COLOR_RGB2BGR)
    ov = cv2.addWeighted(ov, 0.55, np.full_like(ov, 255), 0.45, 0)
    pts_of = lambda poly: np.round(np.asarray(poly, dtype=np.float64) * s).astype(np.int32).reshape(-1, 1, 2)
    for r in doc['rooms']:
        cv2.polylines(ov, [pts_of(r['polygon'])], True, (40, 150, 60), 1, cv2.LINE_AA)
    layer = ov.copy()
    for wl in doc['walls']:
        cv2.fillPoly(layer, [pts_of(wl)], (40, 40, 225), lineType=cv2.LINE_AA)
    ov = cv2.addWeighted(layer, 0.42, ov, 0.58, 0)
    for wl in doc['walls']:
        cv2.polylines(ov, [pts_of(wl)], True, (20, 20, 160), 1, cv2.LINE_AA)
    for st in doc['stairs']:
        pts = pts_of(st['polygon'])
        cv2.polylines(ov, [pts], True, (170, 40, 170), 2, cv2.LINE_AA)
    for seg in doc['windows']:
        x1, y1, x2, y2 = [v * s for v in seg]
        cv2.line(ov, (int(round(x1)), int(round(y1))), (int(round(x2)), int(round(y2))), (200, 120, 20), max(2, int(0.22 * doc['unit'] * s)), cv2.LINE_AA)
    for seg in doc['doors']:
        x1, y1, x2, y2 = [v * s for v in seg]
        cv2.line(ov, (int(round(x1)), int(round(y1))), (int(round(x2)), int(round(y2))), (0, 140, 235), max(2, int(0.24 * doc['unit'] * s)), cv2.LINE_AA)
    return Image.fromarray(cv2.cvtColor(ov, cv2.COLOR_BGR2RGB))


def render_level(lid):
    os.makedirs(STUDIO, exist_ok=True)
    doc = json.load(open(os.path.join(INT, f'{lid}.json'), encoding='utf-8'))
    clean = render_clean(doc, 2000)
    over = render_overlay(doc, 2000)
    clean.save(os.path.join(STUDIO, f'clean_{lid}.jpg'), quality=90)
    over.save(os.path.join(STUDIO, f'overlay_{lid}.jpg'), quality=90)
    und = Image.open(os.path.join(ATLAS, f'{lid}.webp')).convert('RGB')
    W = 1000

    def fit(im):
        return im.resize((W, int(round(im.size[1] * W / im.size[0]))), Image.LANCZOS)

    panels = [fit(und), fit(over), fit(clean)]
    H = max(p.size[1] for p in panels) + 34
    sheet = Image.new('RGB', (W * 3 + 16, H), (246, 244, 239))
    dr = ImageDraw.Draw(sheet)
    f = font(18)
    caps = [f'#{lid} · атлас-подслой', f'#{lid} · разметка поверх плана', f'#{lid} · чистый вид без скана']
    for k, (p, cap) in enumerate(zip(panels, caps)):
        x = k * (W + 8)
        sheet.paste(p, (x, 34 + (max(q.size[1] for q in panels) - p.size[1]) // 2))
        dr.text((x + 10, 7), cap, font=f, fill=(30, 36, 44))
    sheet.save(os.path.join(STUDIO, f'summary_{lid}.jpg'), quality=88)
    return clean, over


if __name__ == '__main__':
    ids = [int(x) for x in sys.argv[1:]] or [97, 99]
    for lid in ids:
        render_level(lid)
        print('rendered', lid)
