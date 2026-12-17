#!/usr/bin/env python3
"""Calibration scan for manual tracing of ULK sheets (97/99).

Reports columns (vlines) or rows (hlines) that are dark over at least `minfrac` of the
given band; used only to read wall/partition line coordinates off the raster by hand.

Usage:
  scan_ulk.py <lid> vlines <y0> <y1> <x0> <x1> [minfrac=0.65] [thr=170]
  scan_ulk.py <lid> hlines <x0> <x1> <y0> <y1> [minfrac=0.65] [thr=170]
"""
import os
import sys

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas')


def runs(mask, off):
    out = []
    s = None
    for i, m in enumerate(mask):
        if m and s is None:
            s = i
        if not m and s is not None:
            out.append((s + off, i - 1 + off))
            s = None
    if s is not None:
        out.append((s + off, len(mask) - 1 + off))
    return out


def main():
    lid = int(sys.argv[1])
    mode = sys.argv[2]
    a0, a1, b0, b1 = [int(float(v)) for v in sys.argv[3:7]]
    minfrac = float(sys.argv[7]) if len(sys.argv) > 7 else 0.65
    thr = float(sys.argv[8]) if len(sys.argv) > 8 else 170.0
    im = np.asarray(Image.open(os.path.join(ATLAS, f'{lid}.webp')).convert('L'), dtype=np.float32)
    if mode == 'vlines':
        sub = im[a0:a1, b0:b1] < thr
        frac = sub.mean(axis=0)
        rr = runs(frac >= minfrac, b0)
        print(f'{lid} vlines y[{a0}..{a1}] x[{b0}..{b1}] minfrac={minfrac}:')
        print('  ' + ' '.join(f'{a}-{b}({(a+b)/2:.1f})' for a, b in rr))
    else:
        sub = im[b0:b1, a0:a1] < thr
        frac = sub.mean(axis=1)
        rr = runs(frac >= minfrac, b0)
        print(f'{lid} hlines x[{a0}..{a1}] y[{b0}..{b1}] minfrac={minfrac}:')
        print('  ' + ' '.join(f'{a}-{b}({(a+b)/2:.1f})' for a, b in rr))


if __name__ == '__main__':
    main()
