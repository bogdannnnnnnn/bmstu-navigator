#!/usr/bin/env python3
"""Build VIVA floor-plan atlas: index.json, {level_id}.webp, {level_id}.json, shapes.json.

Usage:
    python build_atlas.py --all
    python build_atlas.py --only 78,103,121
    python build_atlas.py --all --workers 3
"""
import argparse
import json
import os
import sys
import time
import traceback

import cv2
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
sys.path.insert(0, HERE)

import atlas_lib as AL  # noqa: E402

STUDIO = os.path.join(ROOT, '.studio', 'atlas')
RAW_DIR = os.path.join(STUDIO, 'raw')
QC_DIR = os.path.join(STUDIO, 'qc')
PUBLIC = os.path.join(ROOT, 'navigator', 'public', 'atlas')
EXC_PATH = os.path.join(HERE, 'exceptions.json')

# Единственное исправление подписи плана против описи: лист 84 корпуса 19 (высотка ГУК)
# на самом чертеже подписан «10 этаж», а не «-1». Сырьё plans_meta.json не редактируется.
LEVEL_LABEL_FIXES = {(19, 84): '10'}


def effective_level_label(meta):
    return LEVEL_LABEL_FIXES.get((meta.get('building_id'), meta.get('level_id')), meta['level_name'])


def load_exceptions():
    if os.path.exists(EXC_PATH):
        return json.load(open(EXC_PATH))
    return {}


def load_meta():
    meta = json.load(open(os.path.join(STUDIO, 'plans_meta.json')))
    return {m['level_id']: m for m in meta}, meta


def raw_path(lid):
    for ext in ('.jpg', '.png', '.webp'):
        p = os.path.join(RAW_DIR, f'{lid}{ext}')
        if os.path.exists(p):
            return p
    raise FileNotFoundError(f'raw image for level {lid} not extracted')


def render_vec(slabs, walls, w, h, long_side=1500, bg=(255, 255, 255)):
    """Vector-only preview image (BGR)."""
    s = long_side / float(max(w, h))
    pw, ph = max(1, int(round(w * s))), max(1, int(round(h * s)))
    img = np.full((ph, pw, 3), bg, np.uint8)
    for sl in slabs:
        pts = (np.asarray(sl) * s).round().astype(np.int32).reshape(-1, 1, 2)
        cv2.fillPoly(img, [pts], (236, 226, 208), lineType=cv2.LINE_AA)
        cv2.polylines(img, [pts], True, (150, 190, 150), 1, cv2.LINE_AA)
    for wl in walls:
        pts = (np.asarray(wl) * s).round().astype(np.int32).reshape(-1, 1, 2)
        cv2.fillPoly(img, [pts], (58, 60, 72), lineType=cv2.LINE_AA)
    return img


def render_overlay(under_rgb, slabs, walls, long_side=1500):
    h, w = under_rgb.shape[:2]
    s = long_side / float(max(w, h))
    pw, ph = max(1, int(round(w * s))), max(1, int(round(h * s)))
    base = cv2.resize(under_rgb, (pw, ph), interpolation=cv2.INTER_AREA)
    img = cv2.cvtColor(base, cv2.COLOR_RGB2BGR)
    layer = img.copy()
    for sl in slabs:
        pts = (np.asarray(sl) * s).round().astype(np.int32).reshape(-1, 1, 2)
        cv2.fillPoly(layer, [pts], (90, 215, 90))
    img = cv2.addWeighted(layer, 0.22, img, 0.78, 0)
    layer = img.copy()
    for wl in walls:
        pts = (np.asarray(wl) * s).round().astype(np.int32).reshape(-1, 1, 2)
        cv2.fillPoly(layer, [pts], (0, 0, 220))
    img = cv2.addWeighted(layer, 0.55, img, 0.45, 0)
    return img


def process_level(lid, meta, exc, write_public=True, qc=True):
    t0 = time.time()
    ov = dict(exc.get(str(lid), {}))
    a = AL.load_raw_rgb(raw_path(lid))
    gray, sat, colored_frac = AL.color_stats(a)
    colored = AL.classify_colored(gray, sat, colored_frac, ov)
    geom = AL.extract_geometry(a, colored, ov)
    under = AL.build_underlay(a, geom, ov)
    w, h = under['w'], under['h']
    crop, sx, sy = under['crop'], under['sx'], under['sy']

    # --- walls: transform, clean, validate simple polygons
    walls = []
    for rc in geom['rects']:
        p = AL.raw_to_underlay(rc, crop, sx, sy, w, h)
        p = AL.clean_polygon(p)
        if len(p) != 4:
            # try dropping duplicate-ish vertices
            p = p[:4] if len(p) > 4 else p
        if len(p) < 3:
            continue
        area = abs(AL.poly_area(p))
        if area < 0.35:
            continue
        if not AL.is_simple_polygon(p):
            continue
        # orientation: clockwise in screen coords (positive area with y-down)
        if AL.poly_area(p) < 0:
            p = p[::-1]
        walls.append([[round(float(x), 1), round(float(y), 1)] for x, y in p])

    # --- slabs: transform, clean, validate
    slabs = []
    for sp in geom['slabs']:
        p = AL.raw_to_underlay(sp, crop, sx, sy, w, h)
        p = AL.drop_collinear(p, tol=0.08)
        if len(p) < 3:
            continue
        if abs(AL.poly_area(p)) < 4.0:
            continue
        ok = AL.is_simple_polygon(p)
        tries = 0
        while not ok and tries < 3:
            # fallback: light vertex-averaging smoothing, then drop collinear
            tries += 1
            q = p.copy()
            q[:, 0] = np.convolve(np.r_[p[-1, 0], p[:, 0], p[0, 0]], [0.25, 0.5, 0.25], 'valid')
            q[:, 1] = np.convolve(np.r_[p[-1, 1], p[:, 1], p[0, 1]], [0.25, 0.5, 0.25], 'valid')
            q = np.round(q * 10) / 10.0
            q = AL.drop_collinear(q, tol=0.1)
            if AL.is_simple_polygon(q):
                p = q
                ok = True
        if not ok:
            raise RuntimeError(f'level {lid}: slab polygon is not simple after cleanup ({len(p)} pts)')
        if AL.poly_area(p) < 0:
            p = p[::-1]
        slabs.append([[round(float(x), 1), round(float(y), 1)] for x, y in p])
    if not slabs:
        raise RuntimeError(f'level {lid}: no slab polygons extracted')
    if not walls:
        raise RuntimeError(f'level {lid}: no wall polygons extracted')

    # --- optional hard limits: keep polygon count <= MAX_WALLS by dropping smallest-area walls
    MAX_WALLS = 2900
    if len(walls) > MAX_WALLS:
        areas = [abs(AL.poly_area(np.array(p))) for p in walls]
        order = np.argsort(-np.array(areas))[:MAX_WALLS]
        walls = [walls[i] for i in sorted(order)]

    # --- write public files
    if write_public:
        os.makedirs(PUBLIC, exist_ok=True)
        os.makedirs(os.path.join(PUBLIC, 'full'), exist_ok=True)
        img = Image.fromarray(under['rgb'])
        img.save(os.path.join(PUBLIC, f'{lid}.webp'), 'WEBP', quality=AL.DEFAULT_PARAMS['webp_quality'], method=6)
        # full original sheet without crop (alpha already on white), downscaled only if max side > full_max
        full_rgb = AL.build_full_sheet(a)
        Image.fromarray(full_rgb).save(os.path.join(PUBLIC, 'full', f'{lid}.webp'), 'WEBP',
                                       quality=AL.DEFAULT_PARAMS['full_quality'], method=4)
        doc = {'w': w, 'h': h, 'walls': walls, 'slabs': slabs}
        with open(os.path.join(PUBLIC, f'{lid}.json'), 'w') as f:
            json.dump(doc, f, separators=(',', ':'))

    # --- metrics
    area_slabs = sum(abs(AL.poly_area(np.array(s))) for s in slabs)
    area_walls = sum(abs(AL.poly_area(np.array(p))) for p in walls)
    res = {
        'id': lid, 'building_id': meta['building_id'], 'label': effective_level_label(meta),
        'w': w, 'h': h, 'crop': crop, 'size': under['size'],
        'colored': colored, 'colored_frac': round(colored_frac, 3),
        'params': {'r': geom['info']['r'], 'w_lo': geom['info']['w_lo'], 'w_hi': geom['info']['w_hi']},
        'walls': len(walls), 'slabs': len(slabs), 'slab_pts': [len(s) for s in slabs],
        'slab_area_px': round(float(area_slabs), 1),
        'slab_area_pct': round(100.0 * area_slabs / (w * h), 1),
        'wall_area_pct': round(100.0 * area_walls / (w * h), 1),
        'wall_area_over_slab_pct': round(100.0 * area_walls / max(area_slabs, 1.0), 1),
        'holes': geom['info']['slab_holes'],
        'seconds': round(time.time() - t0, 2),
        'ok': True, 'error': None,
    }
    if qc:
        os.makedirs(QC_DIR, exist_ok=True)
        vec = render_vec(slabs, walls, w, h, 1500)
        cv2.imwrite(os.path.join(QC_DIR, f'vec_{lid}.jpg'), vec, [cv2.IMWRITE_JPEG_QUALITY, 88])
        over = render_overlay(under['rgb'], slabs, walls, 1500)
        cv2.imwrite(os.path.join(QC_DIR, f'over_{lid}.jpg'), over, [cv2.IMWRITE_JPEG_QUALITY, 86])
        th = cv2.resize(under['rgb'], (min(1400, w), int(round(h * min(1400, w) / w))), interpolation=cv2.INTER_AREA)
        cv2.imwrite(os.path.join(QC_DIR, f'under_{lid}.jpg'), cv2.cvtColor(th, cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, 86])
        json.dump(res, open(os.path.join(QC_DIR, f'level_{lid}.json'), 'w'), ensure_ascii=False, indent=1)
    return res


def walls_px_ratio(geom, w, h):
    """Approx wall-area raw px / underlay px scale ratio (sanity metric)."""
    return 0.0


# --------------------------------------------------------------- batch driver

def _worker(args):
    lid, meta, exc, write_public, qc = args
    try:
        return process_level(lid, meta, exc, write_public, qc)
    except Exception as e:
        tb = traceback.format_exc()
        return {'id': lid, 'ok': False, 'error': f'{type(e).__name__}: {e}', 'trace': tb[-1500:]}


def pick_representative(levels):
    """Choose main representative level for campus shape: prefer 1, 2, 3, -1, then others (no антр/т)."""
    def rank(lv):
        lab = lv['label'].strip().lower().replace(' ', '')
        if 'антр' in lab or lab.endswith('т') or lab in ('т',):
            return (99, 0)
        order = {'1': 0, '2': 1, '3': 2, '-1': 3, '4': 4, '5': 5}
        return (order.get(lab, 10), len(lab))
    best = None
    for lv in levels:
        r = rank(lv)
        if r[0] >= 99:
            continue
        cand = (r, -lv.get('_slab_area', 0), lv['id'])
        if best is None or cand < best[0]:
            best = (cand, lv)
    if best is not None:
        return best[1]
    return max(levels, key=lambda lv: lv.get('_slab_area', 0))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--only', default='')
    ap.add_argument('--all', action='store_true')
    ap.add_argument('--workers', type=int, default=3)
    ap.add_argument('--no-public', action='store_true')
    ap.add_argument('--no-qc', action='store_true')
    ap.add_argument('--no-index', action='store_true')
    args = ap.parse_args()
    meta_by_id, meta_list = load_meta()
    exc = load_exceptions()
    if args.only:
        ids = [int(x) for x in args.only.split(',') if x.strip()]
    else:
        ids = [m['level_id'] for m in meta_list]

    t0 = time.time()
    results = []
    write_public = not args.no_public
    qc = not args.no_qc
    if len(ids) > 1 and args.workers > 1:
        import concurrent.futures as cf
        with cf.ProcessPoolExecutor(max_workers=args.workers) as ex:
            futs = {ex.submit(_worker, (lid, meta_by_id[lid], exc, write_public, qc)): lid for lid in ids}
            for fut in cf.as_completed(futs):
                r = fut.result()
                results.append(r)
                print(f"[{len(results):3d}/{len(ids)}] L{r['id']:3d} " +
                      (f"w={r['w']}x{r['h']} walls={r['walls']} slabs={r['slabs']} t={r['seconds']}s"
                       if r.get('ok') else f"FAILED {r.get('error')}"), flush=True)
    else:
        for k, lid in enumerate(ids):
            r = _worker((lid, meta_by_id[lid], exc, write_public, qc))
            results.append(r)
            print(f"[{k+1:3d}/{len(ids)}] L{r['id']:3d} " +
                  (f"w={r['w']}x{r['h']} walls={r['walls']} slabs={r['slabs']} t={r['seconds']}s"
                   if r.get('ok') else f"FAILED {r.get('error')}"), flush=True)
    results.sort(key=lambda r: r['id'])

    # merge results into build_report.json
    report_path = os.path.join(STUDIO, 'build_report.json')
    report = {}
    if os.path.exists(report_path):
        try:
            report = {int(k): v for k, v in json.load(open(report_path)).items()}
        except Exception:
            report = {}
    for r in results:
        report[r['id']] = r
    json.dump({str(k): report[k] for k in sorted(report)}, open(report_path, 'w'), ensure_ascii=False, indent=1)

    failed = [r for r in results if not r.get('ok')]
    if failed:
        print('FAILED levels:')
        for r in failed:
            print(' ', r['id'], r['error'])
            print(r.get('trace', ''))
        if failed:
            sys.exit(2)

    if write_public and not args.no_index:
        write_index_and_shapes(meta_list, report)
    print(f'done {len(ids)} levels in {time.time()-t0:.1f}s')


def clean_address(addr):
    a = (addr or '').strip()
    for pref in ('Здание снесено', 'здание снесено'):
        if a.startswith(pref):
            a = a[len(pref):].strip()
    return a


def write_index_and_shapes(meta_list, report):
    os.makedirs(PUBLIC, exist_ok=True)
    exp = json.load(open(os.path.join(STUDIO, 'representative_overrides.json'))) if os.path.exists(
        os.path.join(STUDIO, 'representative_overrides.json')) else {}
    by_b = {}
    for m in meta_list:
        by_b.setdefault(m['building_id'], []).append(m)
    buildings = []
    shapes = {}
    for bid in sorted(by_b):
        ms = by_b[bid]
        first = ms[0]
        name = first['building_name'].strip() or first['block'].strip()
        raw_addr = first['address'] or ''
        archived = 'снесено' in raw_addr.lower() or bid in (6, 9)
        addr = clean_address(raw_addr)
        block = first['block'].strip()
        levels = []
        lv_for_pick = []
        for m in ms:
            r = report.get(m['level_id'])
            if not r or not r.get('ok'):
                raise RuntimeError(f'missing build result for level {m["level_id"]}')
            levels.append({
                'id': m['level_id'], 'label': effective_level_label(m),
                'w': r['w'], 'h': r['h'],
                'crop': r['crop'], 'size': r['size'],
            })
            lv_for_pick.append({'id': m['level_id'], 'label': effective_level_label(m), 'w': r['w'], 'h': r['h'],
                                '_slab_area': r.get('slab_area_px', 0), 'slab_area_pct': r['slab_area_pct']})
        pick = None
        if str(bid) in exp:
            pick = next((lv for lv in lv_for_pick if lv['id'] == int(exp[str(bid)])), None)
        if pick is None:
            pick = pick_representative(lv_for_pick)
        doc = json.load(open(os.path.join(PUBLIC, f'{pick["id"]}.json')))
        shapes[str(bid)] = {'w': doc['w'], 'h': doc['h'], 'slabs': doc['slabs'], 'level': pick['id']}
        buildings.append({'id': bid, 'block': block, 'name': name, 'address': addr, 'archived': bool(archived), 'levels': levels})
    index = {'buildings': buildings}
    with open(os.path.join(PUBLIC, 'index.json'), 'w') as f:
        json.dump(index, f, ensure_ascii=False, separators=(',', ':'))
    with open(os.path.join(PUBLIC, 'shapes.json'), 'w') as f:
        json.dump(shapes, f, ensure_ascii=False, separators=(',', ':'))
    print(f'wrote index.json ({len(buildings)} buildings, {sum(len(b["levels"]) for b in buildings)} levels), shapes.json ({len(shapes)} buildings)')


if __name__ == '__main__':
    main()
