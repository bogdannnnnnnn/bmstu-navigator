#!/usr/bin/env python3
"""Verification figure for 103 east wing partition fix: atlas underlay + our room polygons + doors +
red network centres (network/guk.json) + green rings at our room centres (must coincide)."""
import json
import os

import cv2
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
ATLAS = os.path.join(ROOT, 'navigator', 'public', 'atlas', '103.webp')
INT = os.path.join(ROOT, 'navigator', 'public', 'interiors', '103.json')
NET = os.path.join(ROOT, 'navigator', 'public', 'network', 'guk.json')
OUTJ = os.path.join(ROOT, '.studio', 'atlas', 'interiors', 'sync_103_fixed.jpg')


def panel(doc, net_by_name, X0, Y0, X1, Y1, px_per_unit=4.0):
    S = doc['w'] / 1220.0
    im = Image.open(ATLAS).convert('RGB')
    crop = im.crop((int(X0 * S), int(Y0 * S), int(X1 * S), int(Y1 * S))).resize((int((X1 - X0) * px_per_unit), int((Y1 - Y0) * px_per_unit)), Image.LANCZOS)
    base = np.asarray(crop)
    ov = cv2.cvtColor(base, cv2.COLOR_RGB2BGR)
    ov = cv2.addWeighted(ov, 0.72, np.full_like(ov, 255), 0.28, 0)

    def P(p):
        return (int(round((p[0] / S - X0) * px_per_unit)), int(round((p[1] / S - Y0) * px_per_unit)))

    # our room polygons (cyan) and doors (amber)
    for r in doc['rooms']:
        pts = np.array([P(p) for p in r['polygon']], np.int32).reshape(-1, 1, 2)
        if pts[:, 0, 0].max() < 0 or pts[:, 0, 0].min() > ov.shape[1] or pts[:, 0, 1].max() < 0 or pts[:, 0, 1].min() > ov.shape[0]:
            continue
        layer = ov.copy()
        cv2.fillPoly(layer, [pts], (255, 235, 120))
        ov = cv2.addWeighted(layer, 0.16, ov, 0.84, 0)
        cv2.polylines(ov, [pts], True, (190, 120, 0), 2, cv2.LINE_AA)
    for seg in doc['doors']:
        a = P([seg[0], seg[1]]); b = P([seg[2], seg[3]])
        cv2.line(ov, a, b, (0, 150, 235), 4, cv2.LINE_AA)
    # labels, red network centres, green rings = our centres
    for r in doc['rooms']:
        nm = r['name']
        cx, cy = r['center']
        q = P([cx, cy])
        if not (0 <= q[0] < ov.shape[1] and 0 <= q[1] < ov.shape[0]):
            continue
        n = net_by_name.get(nm)
        if n is not None:
            nx, ny = P(n)
            cv2.circle(ov, (nx, ny), 7, (30, 30, 240), -1, cv2.LINE_AA)       # red = network centre
            cv2.circle(ov, (nx, ny), 8, (255, 255, 255), 1, cv2.LINE_AA)
        cv2.circle(ov, q, 10, (40, 170, 40), 2, cv2.LINE_AA)                 # green ring = our centre
        if nm and nm not in ('12',):
            fs = 0.42 if len(nm) <= 5 else 0.36
            cv2.putText(ov, nm, (q[0] - 18, q[1] - 14), cv2.FONT_HERSHEY_SIMPLEX, fs, (255, 255, 255), 3, cv2.LINE_AA)
            cv2.putText(ov, nm, (q[0] - 18, q[1] - 14), cv2.FONT_HERSHEY_SIMPLEX, fs, (20, 20, 20), 1, cv2.LINE_AA)
    cv2.putText(ov, f'#103 east wing  x {X0}..{X1}, y {Y0}..{Y1} (1220 frame)', (10, 24), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (30, 40, 60), 2, cv2.LINE_AA)
    cv2.putText(ov, 'cyan = fixed room polygons, amber = doors, red dot = network/guk.json centre, green ring = our centre', (10, ov.shape[0] - 12),
                cv2.FONT_HERSHEY_SIMPLEX, 0.48, (30, 40, 60), 1, cv2.LINE_AA)
    return ov


def main():
    doc = json.load(open(INT, encoding='utf-8'))
    net = json.load(open(NET, encoding='utf-8'))
    net_by_name = {n['label']: n['center'] for n in net['nodes']
                   if n.get('sheet') == 103 and n.get('kind') == 'room' and n.get('center')}
    a = panel(doc, net_by_name, 968, 105, 1182, 470)
    b = panel(doc, net_by_name, 968, 462, 1182, 815)
    h = max(a.shape[0], b.shape[0])
    sheet = np.full((h, a.shape[1] + b.shape[1] + 12, 3), (245, 243, 238), np.uint8)
    sheet[:a.shape[0], :a.shape[1]] = a
    sheet[:b.shape[0], a.shape[1] + 12:] = b
    cv2.imwrite(OUTJ, sheet, [cv2.IMWRITE_JPEG_QUALITY, 90])
    print('saved', OUTJ, sheet.shape[1], 'x', sheet.shape[0])
    # south gallery / 417 diagonal verification panel
    c = panel(doc, net_by_name, 425, 790, 1182, 945, px_per_unit=2.6)
    # mark network crossings on the 417 diagonal (x=1078 and y=855 lines in 1220 units)
    S = doc['w'] / 1220.0
    def P(ux, uy):
        return (int(round((ux - 425) * 2.6)), int(round((uy - 790) * 2.6)))
    for (ux, uy) in ((1078.0, 811.63), (1034.42, 855.0)):
        q = P(ux, uy)
        cv2.circle(c, q, 12, (255, 120, 0), 2, cv2.LINE_AA)   # blue ring = network line crossing on diagonal wall (threshold)
    out2 = OUTJ.replace('sync_103_fixed.jpg', 'sync_103_south_fixed.jpg')
    cv2.imwrite(out2, c, [cv2.IMWRITE_JPEG_QUALITY, 90])
    print('saved', out2, c.shape[1], 'x', c.shape[0])


if __name__ == '__main__':
    main()
