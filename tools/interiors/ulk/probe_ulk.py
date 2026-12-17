#!/usr/bin/env python3
"""Calibration probe for manual tracing of ULK sheets (97/99).

Prints dark-pixel runs along a horizontal or vertical band so that hand-authored
coordinates can be read off the raster without any automatic vectorisation.

Usage:
  probe_ulk.py <lid> h <y> <x0> <x1> [thr=150] [band=1]   # scanline(s) y..y+band-1, mean intensity
  probe_ulk.py <lid> v <x> <y0> <y1> [thr=150] [band=1]   # scanline(s) x..x+band-1
Output: runs "a..b (c w)" where a..b are native px columns/rows whose mean intensity < thr.
"""
import os
import sys

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas')


def runs(mask, offset):
    out = []
    start = None
    for i, m in enumerate(mask):
        if m and start is None:
            start = i
        if not m and start is not None:
            out.append((start + offset, i - 1 + offset))
            start = None
    if start is not None:
        out.append((start + offset, len(mask) - 1 + offset))
    return out


def main():
    lid = int(sys.argv[1])
    ori = sys.argv[2]
    pos = float(sys.argv[3])
    a0 = float(sys.argv[4])
    a1 = float(sys.argv[5])
    thr = float(sys.argv[6]) if len(sys.argv) > 6 else 150.0
    band = int(sys.argv[7]) if len(sys.argv) > 7 else 1
    im = np.asarray(Image.open(os.path.join(ATLAS, f'{lid}.webp')).convert('L'), dtype=np.float32)
    H, W = im.shape
    if ori == 'h':
        y = int(round(pos))
        y0 = max(0, y); y1 = min(H, y + band)
        prof = im[y0:y1, int(round(a0)):int(round(a1))].mean(axis=0)
        off = int(round(a0))
    else:
        x = int(round(pos))
        x0 = max(0, x); x1 = min(W, x + band)
        prof = im[int(round(a0)):int(round(a1)), x0:x1].mean(axis=1)
        off = int(round(a0))
    rr = runs(prof < thr, off)
    print(f'{lid} {ori} @{pos:.0f} [{a0:.0f}..{a1:.0f}] thr={thr:.0f} band={band}:')
    print('  ' + ' '.join(f'{a}-{b}({(a+b)/2:.1f},{b-a+1})' for a, b in rr))


if __name__ == '__main__':
    main()
