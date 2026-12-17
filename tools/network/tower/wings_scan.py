#!/usr/bin/env python3
"""Pixel scan helper for wings markup (synthetic/local plans only).
Usage:
  wings_scan.py row <sheet> <y> <x0> <x1> [thr]      dark runs along row
  wings_scan.py col <sheet> <x> <y0> <y1> [thr]      dark runs along column
  wings_scan.py ticks_h <sheet> <wx> <y0> <y1> <side> ...  detect short dark runs offset from a vertical wall
(Pure local PIL read of navigator/public/atlas/<sheet>.webp)
"""
import os, sys
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))))
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas')
_cache = {}
def load(sheet):
    sheet = int(sheet)
    if sheet not in _cache:
        _cache[sheet] = Image.open(os.path.join(ATLAS, f'{sheet}.webp')).convert('L')
    return _cache[sheet]

def runs(vals, thr=110):
    out = []
    s = None
    for i, v in enumerate(vals):
        d = v < thr
        if d and s is None:
            s = i
        elif not d and s is not None:
            out.append((s, i - 1)); s = None
    if s is not None:
        out.append((s, len(vals) - 1))
    return out

def scan_row(sheet, y, x0, x1, thr=110, minlen=1):
    im = load(sheet); px = im.load()
    vals = [px[x, y] for x in range(x0, x1)]
    return [(x0 + a, x0 + b) for a, b in runs(vals, thr) if b - a + 1 >= minlen]

def scan_col(sheet, x, y0, y1, thr=110, minlen=1):
    im = load(sheet); px = im.load()
    vals = [px[x, y] for y in range(y0, y1)]
    return [(y0 + a, y0 + b) for a, b in runs(vals, thr) if b - a + 1 >= minlen]

if __name__ == '__main__':
    a = sys.argv[1:]
    mode = a[0]
    sheet = int(a[1])
    if mode == 'row':
        y, x0, x1 = map(int, a[2:5]); thr = int(a[5]) if len(a) > 5 else 110
        print(scan_row(sheet, y, x0, x1, thr))
    elif mode == 'col':
        x, y0, y1 = map(int, a[2:5]); thr = int(a[5]) if len(a) > 5 else 110
        print(scan_col(sheet, x, y0, y1, thr))

def ticks_v(sheet, xa0, ya0, xa1, ya1, off, y0, y1, thr=120, minlen=3, maxlen=40, gap=2):
    """Short dark runs along a slanted vertical probe line x(y), offset off pixels.
    xa0,ya0 -> xa1,ya1 define wall line; probe at x(y)+off for y in [y0,y1]."""
    im = load(sheet); px = im.load()
    hits = []
    cur = None
    for y in range(y0, y1 + 1):
        if ya1 == ya0:
            wx = xa0
        else:
            wx = xa0 + (xa1 - xa0) * (y - ya0) / (ya1 - ya0)
        x = int(round(wx + off))
        d = px[x, y] < thr
        if d:
            if cur is None:
                cur = [y, y]
            else:
                cur[1] = y
        else:
            if cur is not None:
                if cur[1] - cur[0] + 1 <= maxlen:
                    hits.append((cur[0], cur[1]))
                cur = None
    if cur is not None and cur[1] - cur[0] + 1 <= maxlen:
        hits.append((cur[0], cur[1]))
    # merge close
    out = []
    for a, b in hits:
        if b - a + 1 < minlen:
            continue
        if out and a - out[-1][1] <= gap:
            out[-1] = (out[-1][0], b)
        else:
            out.append((a, b))
    return out

def ticks_h(sheet, ya0, xa0, ya1, xa1, off, x0, x1, thr=120, maxlen=40, gap=2):
    """Horizontal probe along slanted line y(x), offset off pixels."""
    im = load(sheet); px = im.load()
    hits = []; cur = None
    for x in range(x0, x1 + 1):
        if xa1 == xa0:
            wy = ya0
        else:
            wy = ya0 + (ya1 - ya0) * (x - xa0) / (xa1 - xa0)
        y = int(round(wy + off))
        d = px[x, y] < thr
        if d:
            if cur is None:
                cur = [x, x]
            else:
                cur[1] = x
        else:
            if cur is not None:
                if cur[1] - cur[0] + 1 <= maxlen:
                    hits.append((cur[0], cur[1]))
                cur = None
    if cur is not None and cur[1] - cur[0] + 1 <= maxlen:
        hits.append((cur[0], cur[1]))
    out = []
    for a, b in hits:
        if b - a + 1 < 3:
            continue
        if out and a - out[-1][1] <= gap:
            out[-1] = (out[-1][0], b)
        else:
            out.append((a, b))
    return out
