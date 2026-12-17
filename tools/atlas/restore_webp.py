#!/usr/bin/env python3
"""Restore ALL atlas underlays {id}.webp from .studio/atlas/raw with ORIGINAL colours and NO cleaning/mask/filter.

* frozen coordinates: crop / (w,h) / labels / geometry are taken from the existing index.json and NEVER changed;
* {id}.webp = raw (alpha composited on white) cropped by frozen crop[] and resized to frozen (w,h), original colours;
* full/{id}.webp = full original sheet WITHOUT crop (alpha on white), downscaled only when max side > FULL_MAX (6000);
* backs up the previous (cleaned) webp to .studio/atlas/backup_underlays/ on first run;
* machine verification of every level (underlay vs raw-crop reference, full vs full reference) and recovery report;
* frames for selected levels -> .studio/atlas/restore_frames/{id}.jpg (raw-reference | old | restored).

Usage: python restore_webp.py [--only 184,185] [--workers 3] [--no-frames]
"""
import argparse
import json
import math
import os
import shutil
import sys
import time

import cv2
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
sys.path.insert(0, HERE)
import atlas_lib as AL  # noqa: E402

STUDIO = os.path.join(ROOT, '.studio', 'atlas')
RAW = os.path.join(STUDIO, 'raw')
PUBLIC = os.path.join(ROOT, 'navigator', 'public', 'atlas')
FULL = os.path.join(PUBLIC, 'full')
BACKUP = os.path.join(STUDIO, 'backup_underlays')
FRAMES = os.path.join(STUDIO, 'restore_frames')
QC = os.path.join(STUDIO, 'qc')
FULL_MAX = 6000
Q_UNDER = 95
Q_FULL = 92
FRAME_IDS = [184, 185, 186, 130, 12, 75, 97, 103]


def raw_path(lid):
    for ext in ('.jpg', '.png', '.webp'):
        p = os.path.join(RAW, f'{lid}{ext}')
        if os.path.exists(p):
            return p
    raise FileNotFoundError(lid)


def lum(a):
    f = a.astype(np.float32) / 255.0
    return 0.2126 * f[..., 0] + 0.7152 * f[..., 1] + 0.0722 * f[..., 2]


def compare(ref, test):
    """Machine comparison of rendered image vs reference (uint8 RGB, same size)."""
    ref = ref[:test.shape[0], :test.shape[1]]
    diff = np.abs(ref.astype(np.float32) - test.astype(np.float32))
    mae = float(diff.mean()) / 255.0
    mse = float((diff ** 2).mean())
    psnr = 99.0 if mse < 1e-9 else 10.0 * math.log10((255.0 ** 2) / mse)
    lr = lum(ref); lt = lum(test)
    mr = lr < (175.0 / 255.0); mt = lt < (175.0 / 255.0)
    s = int(mr.sum()) + int(mt.sum())
    inter = int((mr & mt).sum())
    dice = (2.0 * inter / s) if s else 1.0
    cov = float(mt.sum()) / float(max(1, int(mr.sum())))     # ink pixels kept relative to reference
    # colour fidelity on reference dark/ink pixels
    m = mr
    if m.any():
        col_diff = float(np.abs(ref[m].astype(np.float32) - test[m].astype(np.float32)).mean()) / 255.0
    else:
        col_diff = mae
    # background whiteness (share of reference-white pixels that stayed near white > 245)
    wr = lr > (247.0 / 255.0)
    white_keep = float((lt[wr] > (244.0 / 255.0)).mean()) if wr.any() else 1.0
    return {'psnr': round(psnr, 2), 'mae': round(mae, 5), 'ink_dice': round(dice, 4),
            'ink_keep': round(cov, 4), 'ink_color_mae': round(col_diff, 5), 'white_keep': round(white_keep, 4),
            'ink_px': int(mr.sum())}


def work(args):
    lid, w, h, crop, make_frame = args
    t0 = time.time()
    os.makedirs(FULL, exist_ok=True)
    os.makedirs(BACKUP, exist_ok=True)
    os.makedirs(QC, exist_ok=True)
    a = AL.load_raw_rgb(raw_path(lid))                       # RGB, alpha composited on white
    H, W = a.shape[:2]
    x0, y0, x1, y1 = crop
    assert 0 <= x0 < x1 <= W and 0 <= y0 < y1 <= H, f'level {lid}: crop {crop} outside raw {W}x{H}'
    ref = AL.restore_region(a, crop, w, h)                   # raw-colour reference crop
    pub = os.path.join(PUBLIC, f'{lid}.webp')
    bak = os.path.join(BACKUP, f'{lid}.webp')
    if not os.path.exists(bak):
        shutil.copyfile(pub, bak)                            # keep the old (cleaned) underlay for comparison / rollback
    Image.fromarray(ref).save(pub, 'WEBP', quality=Q_UNDER, method=6)
    new_img = np.asarray(Image.open(pub).convert('RGB'))
    m_new = compare(ref, new_img)
    # old cleaned underlay metrics vs same raw reference
    old_img = np.asarray(Image.open(bak).convert('RGB'))
    if old_img.shape[:2] == (h, w):
        m_old = compare(ref, old_img)
    else:
        m_old = {'psnr': 0.0, 'mae': 1.0, 'ink_dice': 0.0, 'ink_keep': 0.0, 'ink_color_mae': 1.0, 'white_keep': 0.0, 'ink_px': 0}
    # full sheet without crop
    full_ref = AL.build_full_sheet(a, FULL_MAX)
    fh, fw = full_ref.shape[:2]
    fp = os.path.join(FULL, f'{lid}.webp')
    Image.fromarray(full_ref).save(fp, 'WEBP', quality=Q_FULL, method=4)
    full_img = np.asarray(Image.open(fp).convert('RGB'))
    m_full = compare(full_ref, full_img)
    m_full['w'] = fw; m_full['h'] = fh; m_full['orig_w'] = W; m_full['orig_h'] = H
    m_full['bytes'] = os.path.getsize(fp)
    # QC preview of restored underlay
    try:
        th = cv2.resize(new_img, (min(1400, w), int(round(h * min(1400, w) / w))), interpolation=cv2.INTER_AREA)
        cv2.imwrite(os.path.join(QC, f'under_{lid}.jpg'), cv2.cvtColor(th, cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, 86])
    except Exception:
        pass
    # 3-panel frame (raw-crop reference | old cleaned webp | restored webp)
    if make_frame:
        os.makedirs(FRAMES, exist_ok=True)
        pw = 640
        ph = max(1, int(round(h * pw / float(w))))
        panels = []
        for label, im in (('raw crop (reference)', ref), ('old cleaned webp (before)', old_img if old_img.shape[:2] == (h, w) else ref),
                          ('restored webp (no mask, original colours)', new_img)):
            p = cv2.resize(im, (pw, ph), interpolation=cv2.INTER_AREA)
            p = cv2.cvtColor(p, cv2.COLOR_RGB2BGR)
            cv2.rectangle(p, (0, 0), (pw, 26), (250, 248, 243), -1)
            cv2.putText(p, f'#{lid}  {label}', (8, 19), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (30, 34, 40), 1, cv2.LINE_AA)
            panels.append(p)
        cv2.imwrite(os.path.join(FRAMES, f'{lid}.jpg'), np.hstack(panels), [cv2.IMWRITE_JPEG_QUALITY, 88])
    return {'id': lid, 'w': w, 'h': h, 'crop': crop, 'size': [W, H],
            'webp_bytes': os.path.getsize(pub), 'old': m_old, 'new': m_new, 'full': m_full,
            'seconds': round(time.time() - t0, 2)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--only', default='')
    ap.add_argument('--workers', type=int, default=3)
    ap.add_argument('--no-frames', action='store_true')
    args = ap.parse_args()
    idx = json.load(open(os.path.join(PUBLIC, 'index.json'), encoding='utf-8'))
    # frozen snapshot for strict coordinate check
    snap = os.path.join(STUDIO, 'index_before_restore.json')
    if not os.path.exists(snap):
        json.dump(idx, open(snap, 'w', encoding='utf-8'), ensure_ascii=False)
    jobs = []
    for b in idx['buildings']:
        for L in b['levels']:
            jobs.append((L['id'], L['w'], L['h'], L['crop'], (L['id'] in FRAME_IDS) and not args.no_frames))
    if args.only:
        keep = {int(x) for x in args.only.split(',') if x.strip()}
        jobs = [j for j in jobs if j[0] in keep]
    t0 = time.time()
    results = {}
    if args.workers > 1 and len(jobs) > 1:
        import concurrent.futures as cf
        with cf.ProcessPoolExecutor(max_workers=args.workers) as ex:
            for r in ex.map(work, jobs):
                results[r['id']] = r
                print(f"restored #{r['id']:>3} {r['w']}x{r['h']} under: dice {r['old']['ink_dice']}->{r['new']['ink_dice']} "
                      f"psnr {r['new']['psnr']} | full {r['full']['w']}x{r['full']['h']} dice {r['full']['ink_dice']}", flush=True)
    else:
        for j in jobs:
            r = work(j)
            results[r['id']] = r
            print(f"restored #{r['id']:>3} {r['w']}x{r['h']} under: dice {r['old']['ink_dice']}->{r['new']['ink_dice']} "
                  f"psnr {r['new']['psnr']} | full {r['full']['w']}x{r['full']['h']} dice {r['full']['ink_dice']}", flush=True)
    # aggregate report (merge with previous partial runs if --only)
    rep_path = os.path.join(STUDIO, 'restore_report.json')
    prev = {}
    if args.only and os.path.exists(rep_path):
        try:
            prev = json.load(open(rep_path, encoding='utf-8')).get('levels', {})
        except Exception:
            prev = {}
    levels = dict(prev)
    levels.update({str(k): v for k, v in results.items()})
    allv = list(levels.values())
    new_dice = [v['new']['ink_dice'] for v in allv]
    new_psnr = [v['new']['psnr'] for v in allv]
    old_dice = [v['old']['ink_dice'] for v in allv]
    full_dice = [v['full']['ink_dice'] for v in allv]
    worst_new = sorted(allv, key=lambda v: v['new']['ink_dice'])[:8]
    worst_old = sorted(allv, key=lambda v: v['old']['ink_dice'])[:10]
    worst_full = sorted(allv, key=lambda v: v['full']['ink_dice'])[:5]
    summary = {
        'levels': len(allv), 'generated_at': time.strftime('%Y-%m-%d %H:%M:%S'),
        'params': {'underlay_webp_quality': Q_UNDER, 'full_webp_quality': Q_FULL, 'full_max_side': FULL_MAX,
                   'method': 'raw (alpha on white) -> frozen crop -> resize to frozen (w,h), original colours, no mask/filter/LUT'},
        'underlay_bytes': sum(v['webp_bytes'] for v in allv),
        'full_bytes': sum(v['full']['bytes'] for v in allv),
        'new': {'ink_dice_min': min(new_dice), 'ink_dice_mean': round(float(np.mean(new_dice)), 5),
                'psnr_min': min(new_psnr), 'psnr_mean': round(float(np.mean(new_psnr)), 2),
                'color_mae_max': max(v['new']['ink_color_mae'] for v in allv),
                'white_keep_min': min(v['new']['white_keep'] for v in allv)},
        'old': {'ink_dice_min': min(old_dice), 'ink_dice_mean': round(float(np.mean(old_dice)), 4),
                'lost_ink_levels_lt_0.98': sorted(int(v['id']) for v in allv if v['old']['ink_dice'] < 0.98)},
        'full': {'dice_min': min(full_dice), 'dice_mean': round(float(np.mean(full_dice)), 5),
                 'max_side': max(max(v['full']['w'], v['full']['h']) for v in allv)},
        'worst_new_dice': [(int(v['id']), v['new']['ink_dice'], v['new']['psnr']) for v in worst_new],
        'worst_old_dice': [(int(v['id']), v['old']['ink_dice'], v['old']['ink_keep'], v['new']['ink_dice']) for v in worst_old],
        'worst_full_dice': [(int(v['id']), v['full']['ink_dice'], v['full']['psnr']) for v in worst_full],
    }
    json.dump({'summary': summary, 'levels': {k: levels[k] for k in sorted(levels, key=int)}},
              open(rep_path, 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
    # strict coordinate freeze check
    idx2 = json.load(open(os.path.join(PUBLIC, 'index.json'), encoding='utf-8'))
    same = json.dumps(idx, sort_keys=True) == json.dumps(idx2, sort_keys=True)
    print(f'\nDONE {len(results)} levels in {time.time()-t0:.1f}s; index unchanged={same}')
    print('new underlay: dice min %.4f mean %.5f | psnr min %.2f mean %.2f | bytes %.1f MB' % (
        summary['new']['ink_dice_min'], summary['new']['ink_dice_mean'], summary['new']['psnr_min'], summary['new']['psnr_mean'], summary['underlay_bytes'] / 1e6))
    print('old cleaned : dice min %.4f mean %.4f | levels with lost ink (dice<0.98): %s' % (
        summary['old']['ink_dice_min'], summary['old']['ink_dice_mean'], summary['old']['lost_ink_levels_lt_0.98']))
    print('full sheets : dice min %.4f mean %.5f | max side %d | bytes %.1f MB' % (
        summary['full']['dice_min'], summary['full']['dice_mean'], summary['full']['max_side'], summary['full_bytes'] / 1e6))
    print('worst old :', summary['worst_old_dice'][:6])
    print('worst new :', summary['worst_new_dice'][:5])
    print('worst full:', summary['worst_full_dice'][:3])


if __name__ == '__main__':
    main()
