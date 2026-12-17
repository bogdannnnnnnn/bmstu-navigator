#!/usr/bin/env python3
"""Build QC contact sheets and metrics for the atlas WITHOUT rebuilding it.

Reads only navigator/public/atlas/*.json|webp and .studio/atlas/qc/*.jpg, writes:
  .studio/atlas/sheets/vectors_27_buildings.jpg   one vector plan per building (shapes.json representative floor)
  .studio/atlas/sheets/vec_all_1..4.jpg           all 153 vector plans
  .studio/atlas/sheets/under_all_1..3.jpg         all 153 cleaned underlays
  .studio/atlas/sheets/underlays_priority.jpg     8 priority cleaned underlays (larger)
  .studio/atlas/sheets/overlays_priority.jpg      8 priority wall/slab overlays
  .studio/atlas/metrics.json                      per-level + aggregate metrics
"""
import json
import math
import os
import sys

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
PUBLIC = os.path.join(ROOT, 'navigator', 'public', 'atlas')
MATERIALS = os.path.join(ROOT, 'navigator', 'public', 'materials')
STUDIO = os.path.join(ROOT, '.studio', 'atlas')
QC = os.path.join(STUDIO, 'qc')
SHEETS = os.path.join(STUDIO, 'sheets')
PRIORITY = [78, 103, 121, 92, 155, 192, 232, 223]


def font(size=16, bold=True):
    for path in ('/System/Library/Fonts/Supplemental/Arial Bold.ttf' if bold else '/System/Library/Fonts/Supplemental/Arial.ttf',
                 '/System/Library/Fonts/Supplemental/Arial.ttf'):
        try:
            return ImageFont.truetype(path, size)
        except Exception:
            continue
    return ImageFont.load_default()


def load_level(lid):
    return json.load(open(os.path.join(PUBLIC, f'{lid}.json')))


def render_vector(doc, long_side, bg=(252, 251, 248)):
    """Render slabs + walls from level json; returns PIL RGB (BGR->RGB) image."""
    w, h = doc['w'], doc['h']
    s = long_side / float(max(w, h))
    pw, ph = max(1, int(round(w * s))), max(1, int(round(h * s)))
    img = np.full((ph, pw, 3), bg, np.uint8)
    for sl in doc['slabs']:
        pts = (np.asarray(sl) * s).round().astype(np.int32).reshape(-1, 1, 2)
        cv2.fillPoly(img, [pts], (236, 226, 208), lineType=cv2.LINE_AA)
        cv2.polylines(img, [pts], True, (156, 186, 150), 1, cv2.LINE_AA)
    for wl in doc['walls']:
        pts = (np.asarray(wl) * s).round().astype(np.int32).reshape(-1, 1, 2)
        cv2.fillPoly(img, [pts], (58, 60, 72), lineType=cv2.LINE_AA)
    return Image.fromarray(img[:, :, ::-1].copy())


def sheet_grid(items, cellw, cellh, cols, bg=(247, 246, 242), label_h=24, overlay_key=None):
    rows = math.ceil(len(items) / cols)
    sh = Image.new('RGB', (cols * cellw, rows * (cellh + label_h)), bg)
    dr = ImageDraw.Draw(sh)
    f = font(15)
    for k, it in enumerate(items):
        im = it['image']
        if im is not None:
            im = im.copy()
            im.thumbnail((cellw - 10, cellh - 8), Image.LANCZOS)
            x = (k % cols) * cellw + (cellw - im.size[0]) // 2
            y = (k // cols) * (cellh + label_h) + (cellh - im.size[1]) // 2
            sh.paste(im, (x, y))
        dr.text(((k % cols) * cellw + 6, (k // cols) * (cellh + label_h) + cellh + 3), it['label'], fill=(32, 34, 40), font=f)
    return sh


def main():
    os.makedirs(SHEETS, exist_ok=True)
    idx = json.load(open(os.path.join(PUBLIC, 'index.json')))
    shapes = json.load(open(os.path.join(PUBLIC, 'shapes.json')))
    b_by = {b['id']: b for b in idx['buildings']}
    lv_label = {}
    order = []
    for b in idx['buildings']:
        for L in b['levels']:
            lv_label[L['id']] = (b['id'], L['label'], L)
            order.append((b['id'], L['id'], L['label']))
    print('levels', len(order))

    # ---------------- 1) vectors_27_buildings.jpg (representative floor per building, from shapes.json)
    items = []
    for k in sorted(shapes.keys(), key=int):
        sh = shapes[k]
        lid = sh.get('level')
        doc = load_level(lid)
        im = render_vector(doc, 720, bg=(252, 251, 248))
        b = b_by[int(k)]
        lab = next((L['label'] for L in b['levels'] if L['id'] == lid), '?')
        items.append({'image': im, 'label': f"B{k} · L{lid} ({lab} эт.) · {len(doc['walls'])} стен · {len(sh['slabs'])} пол"})
    sheet = sheet_grid(items, 400, 330, 6, label_h=24)
    out = os.path.join(SHEETS, 'vectors_27_buildings.jpg')
    sheet.save(out, quality=88)
    print('saved', out, sheet.size)

    # ---------------- 2) vec_all_1..4.jpg (from qc vec_*.jpg)
    imgs = {}
    try:
        fnt_lab = font(15)
    except Exception:
        pass
    f15 = font(15)
    for pi in range(4):
        chunk = order[pi * 40:(pi + 1) * 40]
        if not chunk:
            continue
        cw, ch, cols, lh = 400, 250, 6, 22
        rows = math.ceil(len(chunk) / cols)
        sh = Image.new('RGB', (cols * cw, rows * (ch + lh)), (247, 246, 242))
        dr = ImageDraw.Draw(sh)
        for k, (bid, lid, lab) in enumerate(chunk):
            p = os.path.join(QC, f'vec_{lid}.jpg')
            im = Image.open(p).convert('RGB')
            im.thumbnail((cw - 8, ch - 6), Image.LANCZOS)
            x = (k % cols) * cw + (cw - im.size[0]) // 2
            y = (k // cols) * (ch + lh) + (ch - im.size[1]) // 2
            sh.paste(im, (x, y))
            dr.text(((k % cols) * cw + 5, (k // cols) * (ch + lh) + ch + 2), f'B{bid} L{lid} {lab}', fill=(30, 32, 38), font=f15)
        o = os.path.join(SHEETS, f'vec_all_{pi+1}.jpg')
        sh.save(o, quality=86)
        print('saved', o, sh.size)

    # ---------------- 3) under_all_1..3.jpg (from qc under_*.jpg)
    for pi in range(3):
        chunk = order[pi * 51:(pi + 1) * 51]
        if not chunk:
            continue
        cw, ch, cols, lh = 440, 270, 5, 22
        rows = math.ceil(len(chunk) / cols)
        sh = Image.new('RGB', (cols * cw, rows * (ch + lh)), (250, 250, 249))
        dr = ImageDraw.Draw(sh)
        for k, (bid, lid, lab) in enumerate(chunk):
            p = os.path.join(QC, f'under_{lid}.jpg')
            if not os.path.exists(p):
                continue
            im = Image.open(p).convert('RGB')
            im.thumbnail((cw - 8, ch - 6), Image.LANCZOS)
            x = (k % cols) * cw + (cw - im.size[0]) // 2
            y = (k // cols) * (ch + lh) + (ch - im.size[1]) // 2
            sh.paste(im, (x, y))
            dr.text(((k % cols) * cw + 5, (k // cols) * (ch + lh) + ch + 2), f'B{bid} L{lid} {lab}', fill=(30, 32, 38), font=f15)
        o = os.path.join(SHEETS, f'under_all_{pi+1}.jpg')
        sh.save(o, quality=86)
        print('saved', o, sh.size)

    # ---------------- 4) priority underlays + overlays (larger)
    for key, src_fmt, out_name, cols in (
        ('under', 'under_{lid}.jpg', 'underlays_priority.jpg', 2),
        ('over', 'over_{lid}.jpg', 'overlays_priority.jpg', 2),
    ):
        cw, ch, lh = 760, 520, 26
        rows = math.ceil(len(PRIORITY) / cols)
        sh = Image.new('RGB', (cols * cw, rows * (ch + lh)), (248, 247, 243))
        dr = ImageDraw.Draw(sh)
        f17 = font(17)
        for k, lid in enumerate(PRIORITY):
            bid, lab, L = lv_label[lid]
            p = os.path.join(QC, src_fmt.format(lid=lid))
            im = Image.open(p).convert('RGB')
            im.thumbnail((cw - 10, ch - 8), Image.LANCZOS)
            x = (k % cols) * cw + (cw - im.size[0]) // 2
            y = (k // cols) * (ch + lh) + (ch - im.size[1]) // 2
            sh.paste(im, (x, y))
            dr.text(((k % cols) * cw + 8, (k // cols) * (ch + lh) + ch + 3),
                    f'#{lid} · B{bid} · {lab} эт. · {b_by[bid]["name"]}', fill=(28, 30, 36), font=f17)
        o = os.path.join(SHEETS, out_name)
        sh.save(o, quality=88)
        print('saved', o, sh.size)

    # ---------------- 5) metrics.json
    report = json.load(open(os.path.join(STUDIO, 'build_report.json')))
    val = json.load(open(os.path.join(STUDIO, 'validate_report.json'))) if os.path.exists(os.path.join(STUDIO, 'validate_report.json')) else {}
    levels_metrics = []
    for bid, lid, lab in order:
        doc = load_level(lid)
        Lmeta = lv_label[lid][2]
        rep = report.get(str(lid), {})
        levels_metrics.append({
            'id': lid, 'building_id': bid, 'label': lab,
            'w': Lmeta['w'], 'h': Lmeta['h'], 'crop': Lmeta['crop'], 'size': Lmeta['size'],
            'walls': len(doc['walls']), 'slabs': len(doc['slabs']),
            'slab_vertices': [len(s) for s in doc['slabs']],
            'slab_area_pct': rep.get('slab_area_pct'), 'wall_area_pct': rep.get('wall_area_pct'),
            'colored': rep.get('colored'), 'params': rep.get('params'),
        })
    walls = [m['walls'] for m in levels_metrics]
    polys = [m['walls'] + m['slabs'] for m in levels_metrics]
    pub_entries = sorted(os.listdir(PUBLIC))
    pub_files = [f for f in pub_entries if os.path.isfile(os.path.join(PUBLIC, f))]
    full_dir = os.path.join(PUBLIC, 'full')
    full_files = sorted(os.listdir(full_dir)) if os.path.isdir(full_dir) else []
    full_bytes = sum(os.path.getsize(os.path.join(full_dir, f)) for f in full_files)
    mat_files = sorted(os.listdir(MATERIALS)) if os.path.isdir(MATERIALS) else []
    mat_info = {}
    for fn in mat_files:
        if fn.endswith('.webp'):
            p = os.path.join(MATERIALS, fn)
            with Image.open(p) as im:
                mat_info[fn[:-5]] = {'size': list(im.size), 'bytes': os.path.getsize(p)}
    metrics = {
        'atlas': {
            'buildings': len(idx['buildings']),
            'levels': len(order),
            'archived_buildings': [b['id'] for b in idx['buildings'] if b.get('archived')],
            'walls_total': sum(walls), 'walls_min': min(walls), 'walls_median': int(np.median(walls)), 'walls_max': max(walls),
            'slabs_total': sum(m['slabs'] for m in levels_metrics),
            'polygons_total': sum(polys), 'polygons_max_per_level': max(polys),
            'levels_over_2500_polys': [m['id'] for m in levels_metrics if m['walls'] + m['slabs'] > 2500],
            'slabs_histogram': {str(k): sum(1 for m in levels_metrics if m['slabs'] == k) for k in sorted(set(m['slabs'] for m in levels_metrics))},
            'public_files': len(pub_files) + len(full_files),
            'public_bytes': sum(os.path.getsize(os.path.join(PUBLIC, f)) for f in pub_files) + full_bytes,
            'full_files': len(full_files), 'full_bytes': full_bytes,
            'underlays': f"{sum(1 for f in pub_files if f.endswith('.webp'))} webp (restored raw-colour crops), {sum(1 for f in pub_files if f.endswith('.json'))} json (index+shapes+153 levels), full/: {len(full_files)} uncropped webp",
            'shapes_buildings': len(shapes),
            'validate': {k: val.get(k) for k in ('ok', 'buildings', 'levels', 'shapes_buildings', 'walls_total', 'slabs_histogram', 'public_files', 'public_bytes', 'archived')},
        },
        'materials': mat_info,
        'priority_levels': PRIORITY,
        'levels': levels_metrics,
    }
    json.dump(metrics, open(os.path.join(STUDIO, 'metrics.json'), 'w'), ensure_ascii=False, indent=1)
    print('saved metrics.json')


if __name__ == '__main__':
    main()
