#!/usr/bin/env python3
"""Validate navigator/public/atlas against the atlas contract.

Checks (exit code 1 on any error):
  * index.json: 27 buildings / 153 levels, unique ids, required fields, crop/size consistent;
  * every level has {id}.webp with dimensions == (w, h) and {id}.json {w,h,walls,slabs};
  * all polygons are simple filled polygons (no self-intersections, no holes, no duplicate vertices),
    within [0,w]x[0,h], with positive area; counts within limits (<3000 polygons/level);
  * shapes.json: 27 building keys, {w,h,slabs} only, slabs valid and identical to representative level;
  * no stray files in navigator/public/atlas (only index.json, shapes.json, {id}.webp, {id}.json);
  * no service data (source_url, documents, zip paths) leaked into public atlas.

Writes .studio/atlas/validate_report.json.
"""
import json
import os
import sys

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
sys.path.insert(0, HERE)
import atlas_lib as AL  # noqa: E402

PUBLIC = os.path.join(ROOT, 'navigator', 'public', 'atlas')
STUDIO = os.path.join(ROOT, '.studio', 'atlas')
MAX_POLYS = 3000
EXPECTED_BUILDINGS = 27
EXPECTED_LEVELS = 153
ARCHIVED_IDS = {6, 9}


def check_poly(poly, w, h, name, errors, min_pts=3, max_pts=600):
    if not isinstance(poly, list):
        errors.append(f'{name}: polygon is not a list')
        return 0
    if len(poly) < min_pts:
        errors.append(f'{name}: polygon has {len(poly)} vertices')
        return 0
    if len(poly) > max_pts:
        errors.append(f'{name}: polygon has too many vertices ({len(poly)})')
        return 0
    pts = []
    for k, p in enumerate(poly):
        if not (isinstance(p, list) and len(p) == 2 and all(isinstance(v, (int, float)) for v in p)):
            errors.append(f'{name}: bad vertex {k}: {p!r}')
            return 0
        x, y = float(p[0]), float(p[1])
        if not (-0.05 <= x <= w + 0.05 and -0.05 <= y <= h + 0.05):
            errors.append(f'{name}: vertex {k} out of bounds ({x},{y}) vs {w}x{h}')
            return 0
        pts.append((x, y))
    if max(abs(x) for x, _ in pts) <= w * 0 + 1e9:
        pass
    if not AL.is_simple_polygon(pts):
        errors.append(f'{name}: polygon is not simple (self-intersection / zero area)')
        return 0
    return abs(AL.poly_area(np.array(pts, dtype=float)))


def main():
    errors = []
    warnings = []
    rep = {'ok': False, 'errors': errors, 'warnings': warnings}

    idx_path = os.path.join(PUBLIC, 'index.json')
    shapes_path = os.path.join(PUBLIC, 'shapes.json')
    if not os.path.exists(idx_path) or not os.path.exists(shapes_path):
        errors.append('index.json or shapes.json missing in public/atlas')
        json.dump(rep, open(os.path.join(STUDIO, 'validate_report.json'), 'w'), ensure_ascii=False, indent=1)
        print('\n'.join(errors))
        sys.exit(1)
    idx = json.load(open(idx_path))
    shapes = json.load(open(shapes_path))

    # ---------------- index.json
    if not isinstance(idx, dict) or set(idx.keys()) != {'buildings'}:
        errors.append('index.json must have exactly top-level key "buildings"')
    buildings = idx.get('buildings', [])
    if len(buildings) != EXPECTED_BUILDINGS:
        errors.append(f'index: expected {EXPECTED_BUILDINGS} buildings, got {len(buildings)}')
    seen_b = set()
    level_map = {}
    total_levels = 0
    for b in buildings:
        for f in ('id', 'block', 'name', 'address', 'levels'):
            if f not in b:
                errors.append(f'building missing field {f}: {b.get("id")}')
        bid = b.get('id')
        if not isinstance(bid, int):
            errors.append(f'building id not int: {bid!r}')
        if bid in seen_b:
            errors.append(f'duplicate building id {bid}')
        seen_b.add(bid)
        if not isinstance(b.get('block'), str) or not isinstance(b.get('name'), str) or not isinstance(b.get('address'), str):
            errors.append(f'building {bid}: block/name/address must be strings')
        if not b.get('name'):
            warnings.append(f'building {bid}: empty name')
        if bid in ARCHIVED_IDS:
            if b.get('archived') is not True:
                errors.append(f'building {bid}: archived flag must be true')
        elif 'archived' in b and not isinstance(b.get('archived'), bool):
            errors.append(f'building {bid}: archived flag must be boolean')
        lv = b.get('levels', [])
        if not isinstance(lv, list) or not lv:
            errors.append(f'building {bid}: levels empty')
            continue
        for L in lv:
            total_levels += 1
            lid = L.get('id')
            if not isinstance(lid, int):
                errors.append(f'level id not int: {lid!r}')
                continue
            if lid in level_map:
                errors.append(f'duplicate level id {lid}')
            level_map[lid] = (bid, L)
            for f in ('label', 'w', 'h', 'crop', 'size'):
                if f not in L:
                    errors.append(f'level {lid}: missing field {f}')
            if not isinstance(L.get('label'), str):
                errors.append(f'level {lid}: label must be string')
            w, h = L.get('w'), L.get('h')
            if not (isinstance(w, int) and isinstance(h, int) and w > 0 and h > 0):
                errors.append(f'level {lid}: bad w/h {w!r}x{h!r}')
            crop = L.get('crop'); size = L.get('size')
            if not (isinstance(crop, list) and len(crop) == 4 and all(isinstance(v, int) for v in crop)):
                errors.append(f'level {lid}: crop must be [x0,y0,x1,y1] ints, got {crop!r}')
            if not (isinstance(size, list) and len(size) == 2 and all(isinstance(v, int) and v > 0 for v in size)):
                errors.append(f'level {lid}: size must be [W,H] positive ints, got {size!r}')
            if isinstance(crop, list) and len(crop) == 4 and isinstance(size, list) and len(size) == 2:
                x0, y0, x1, y1 = crop
                W, H = size
                if not (0 <= x0 < x1 <= W and 0 <= y0 < y1 <= H):
                    errors.append(f'level {lid}: crop {crop} outside size {size}')
    if total_levels != EXPECTED_LEVELS:
        errors.append(f'index: expected {EXPECTED_LEVELS} levels, got {total_levels}')

    # compare with inventory metadata (plans_meta.json in .studio)
    meta_path = os.path.join(STUDIO, 'plans_meta.json')
    if os.path.exists(meta_path):
        meta = json.load(open(meta_path))
        meta_ids = {m['level_id'] for m in meta}
        if meta_ids != set(level_map.keys()):
            errors.append(f'index level ids differ from inventory plans ({len(meta_ids)} vs {len(level_map)})')
        meta_by = {m['level_id']: m for m in meta}
        for lid, (bid, L) in level_map.items():
            if lid in meta_by and meta_by[lid]['level_id'] != lid:
                errors.append(f'level {lid}: meta mismatch')
            if lid in meta_by and meta_by[lid]['building_id'] != bid:
                errors.append(f'level {lid}: building id {bid} != inventory {meta_by[lid]["building_id"]}')

    # ---------------- per-level files
    total_walls = 0
    total_slabs = 0
    level_docs = {}
    wall_counts = []
    slab_counts = {}
    for lid, (bid, L) in sorted(level_map.items()):
        w, h = L.get('w', 0), L.get('h', 0)
        wp = os.path.join(PUBLIC, f'{lid}.webp')
        jp = os.path.join(PUBLIC, f'{lid}.json')
        if not os.path.exists(wp):
            errors.append(f'level {lid}: missing {lid}.webp')
        else:
            try:
                with Image.open(wp) as im:
                    if im.size != (w, h):
                        errors.append(f'level {lid}: webp size {im.size} != index ({w},{h})')
                    if im.format != 'WEBP':
                        errors.append(f'level {lid}: webp is {im.format}')
            except Exception as e:
                errors.append(f'level {lid}: cannot open webp: {e}')
        if not os.path.exists(jp):
            errors.append(f'level {lid}: missing {lid}.json')
            continue
        try:
            doc = json.load(open(jp))
        except Exception as e:
            errors.append(f'level {lid}: invalid json: {e}')
            continue
        if set(doc.keys()) != {'w', 'h', 'walls', 'slabs'}:
            errors.append(f'level {lid}: json keys {sorted(doc.keys())} != [h,slabs,walls,w]')
        if doc.get('w') != w or doc.get('h') != h:
            errors.append(f'level {lid}: json w/h mismatch')
        walls = doc.get('walls'); slabs = doc.get('slabs')
        if not isinstance(walls, list) or not walls:
            errors.append(f'level {lid}: walls empty/not list')
            walls = []
        if not isinstance(slabs, list) or not slabs:
            errors.append(f'level {lid}: slabs empty/not list')
            slabs = []
        if len(walls) + len(slabs) > MAX_POLYS:
            errors.append(f'level {lid}: {len(walls)+len(slabs)} polygons > {MAX_POLYS}')
        for i, p in enumerate(walls):
            a = check_poly(p, w, h, f'level {lid} wall[{i}]', errors, min_pts=3, max_pts=64)
            if a <= 0:
                errors.append(f'level {lid} wall[{i}]: non-positive area')
        for i, p in enumerate(slabs):
            a = check_poly(p, w, h, f'level {lid} slab[{i}]', errors, min_pts=3, max_pts=600)
            if a <= 0:
                errors.append(f'level {lid} slab[{i}]: non-positive area')
        total_walls += len(walls)
        total_slabs += len(slabs)
        wall_counts.append(len(walls))
        slab_counts[len(slabs)] = slab_counts.get(len(slabs), 0) + 1
        level_docs[lid] = doc

    # ---------------- shapes.json
    if not isinstance(shapes, dict):
        errors.append('shapes.json must be an object')
        shapes = {}
    if len(shapes) != EXPECTED_BUILDINGS:
        errors.append(f'shapes: expected {EXPECTED_BUILDINGS} keys, got {len(shapes)}')
    exp_keys = {str(b['id']) for b in buildings}
    if set(shapes.keys()) != exp_keys:
        errors.append(f'shapes keys mismatch: missing {sorted(exp_keys - set(shapes.keys()))}, extra {sorted(set(shapes.keys()) - exp_keys)}')
    shape_reps = {}
    for k, v in shapes.items():
        if not isinstance(v, dict):
            errors.append(f'shapes[{k}]: not an object')
            continue
        if 'walls' in v:
            errors.append(f'shapes[{k}]: must not contain walls')
        for f in ('w', 'h', 'slabs'):
            if f not in v:
                errors.append(f'shapes[{k}]: missing {f}')
        w, h, sl = v.get('w'), v.get('h'), v.get('slabs', [])
        if not (isinstance(w, int) and isinstance(h, int) and w > 0 and h > 0):
            errors.append(f'shapes[{k}]: bad w/h')
            continue
        if not isinstance(sl, list) or not sl:
            errors.append(f'shapes[{k}]: empty slabs')
            continue
        for i, p in enumerate(sl):
            a = check_poly(p, w, h, f'shapes[{k}] slab[{i}]', errors, min_pts=3, max_pts=600)
            if a <= 0:
                errors.append(f'shapes[{k}] slab[{i}]: non-positive area')
        # match representative level
        lvl = v.get('level')
        if lvl is not None:
            if lvl not in level_docs:
                errors.append(f'shapes[{k}]: level {lvl} unknown')
            else:
                d = level_docs[lvl]
                if (d['w'], d['h']) != (w, h) or d['slabs'] != sl:
                    errors.append(f'shapes[{k}]: does not match level {lvl} json')
                shape_reps[k] = lvl
    allowed = {'index.json', 'shapes.json', 'full'}
    for lid in level_map:
        allowed.add(f'{lid}.webp'); allowed.add(f'{lid}.json')
    present = set(os.listdir(PUBLIC))
    extra = present - allowed
    missing = allowed - present
    if extra:
        errors.append(f'public/atlas has stray files: {sorted(extra)[:10]}')
    if missing:
        errors.append(f'public/atlas missing files: {sorted(missing)[:10]}')
    # full sheets without crop: public/atlas/full/{id}.webp (one per level, no metadata files there)
    FULL_DIR = os.path.join(PUBLIC, 'full')
    full_files = set(os.listdir(FULL_DIR)) if os.path.isdir(FULL_DIR) else set()
    exp_full = {f'{lid}.webp' for lid in level_map}
    if full_files - exp_full:
        errors.append(f'public/atlas/full has stray files: {sorted(full_files - exp_full)[:10]}')
    if exp_full - full_files:
        errors.append(f'public/atlas/full missing files: {sorted(exp_full - full_files)[:10]}')
    full_total = 0
    for lid, (bid, L) in sorted(level_map.items()):
        fp = os.path.join(FULL_DIR, f'{lid}.webp')
        if not os.path.exists(fp):
            continue
        full_total += os.path.getsize(fp)
        try:
            with Image.open(fp) as im:
                if im.format != 'WEBP':
                    errors.append(f'full/{lid}.webp: format {im.format}')
                fw, fh = im.size
                W, H = L.get('size', [0, 0])
                if W and H:
                    if max(fw, fh) > 6000:
                        errors.append(f'full/{lid}.webp: max side {max(fw, fh)} > 6000')
                    # aspect must match the original sheet (no crop) within rounding
                    if abs((fw / float(fh)) - (W / float(H))) / (W / float(H)) > 0.01:
                        errors.append(f'full/{lid}.webp: aspect {fw}x{fh} != original {W}x{H}')
                    if max(fw, fh) < min(6000, max(W, H)) - 1:
                        errors.append(f'full/{lid}.webp: unexpectedly small {fw}x{fh} vs original {W}x{H}')
        except Exception as e:
            errors.append(f'full/{lid}.webp: cannot open: {e}')
    for fn in ('index.json', 'shapes.json'):
        txt = open(os.path.join(PUBLIC, fn), encoding='utf-8').read()
        for bad in ('source_url', 'http://', 'https://', '.zip', 'bmstu_chertezhi', 'doc_id', 'okved', 'uuid'):
            if bad in txt:
                errors.append(f'{fn}: forbidden service token {bad!r} leaked')

    rep.update({
        'ok': len(errors) == 0,
        'buildings': len(buildings), 'levels': len(level_map),
        'shapes_buildings': len(shapes), 'shape_reps': shape_reps,
        'walls_total': total_walls, 'slabs_total': total_slabs,
        'walls_min': min(wall_counts) if wall_counts else 0,
        'walls_max': max(wall_counts) if wall_counts else 0,
        'slabs_histogram': {str(k): v for k, v in sorted(slab_counts.items())},
        'public_files': len(present) + len(full_files),
        'full_files': len(full_files), 'full_bytes': full_total,
        'public_bytes': sum(os.path.getsize(os.path.join(PUBLIC, f)) for f in present if os.path.isfile(os.path.join(PUBLIC, f))) + full_total,
        'archived': sorted(b['id'] for b in buildings if b.get('archived')),
    })
    os.makedirs(STUDIO, exist_ok=True)
    json.dump(rep, open(os.path.join(STUDIO, 'validate_report.json'), 'w'), ensure_ascii=False, indent=1)
    print(f"validated: ok={rep['ok']} buildings={rep['buildings']} levels={rep['levels']} shapes={rep['shapes_buildings']} "
          f"walls_total={total_walls} (min {rep['walls_min']}, max {rep['walls_max']}) slabs_hist={rep['slabs_histogram']} "
          f"files={len(present)} size={rep['public_bytes']/1e6:.1f}MB archived={rep['archived']}")
    if errors:
        print('ERRORS:')
        for e in errors[:40]:
            print(' -', e)
        sys.exit(1)
    if warnings:
        print('warnings:', warnings[:10])


if __name__ == '__main__':
    main()
