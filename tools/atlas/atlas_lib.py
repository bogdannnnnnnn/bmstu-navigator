"""VIVA atlas converter library.

Turns a raw floor-plan raster (from bmstu_chertezhi.zip, plany_etazhey only) into:
  * a cleaned, cropped, contrast-boosted WebP underlay (plan linework + labels, no titles/legend/axis bubbles);
  * vector wall rectangles (filled simple polygons) and floor slab outline polygons
    in underlay pixel coordinates (y down);
  * optional 3D-ready previews for QA.

Only stdlib + numpy + opencv-python-headless + scikit-image + Pillow are used.
"""
import json
import math
import os

import cv2
import numpy as np
from PIL import Image
from skimage.morphology import skeletonize

Image.MAX_IMAGE_PIXELS = None

# ---------------------------------------------------------------- raw loading

def load_raw_rgb(path):
    """Load JPG/PNG (RGB/RGBA/P) as HxWx3 uint8 RGB composited on white."""
    im = Image.open(path)
    if im.mode in ('RGBA', 'LA', 'P'):
        im = im.convert('RGBA')
        bg = Image.new('RGBA', im.size, (255, 255, 255, 255))
        im = Image.alpha_composite(bg, im).convert('RGB')
    else:
        im = im.convert('RGB')
    return np.asarray(im)


# ------------------------------------------------------------- image analysis

def color_stats(a):
    gray = cv2.cvtColor(a, cv2.COLOR_RGB2GRAY)
    mx = a.max(2).astype(np.int16)
    mn = a.min(2).astype(np.int16)
    sat = mx - mn
    colored_frac = float((sat > 35).mean())
    return gray, sat, colored_frac


def classify_colored(gray, sat, cf, overrides=None):
    if overrides:
        if overrides.get('force_colored') is True:
            return True
        if overrides.get('force_colored') is False:
            return False
    if cf > 0.02:
        return True
    # pale-fill coloured plans (e.g. B39 5-6 floors): flat pale fills with saturation 25+
    if ((sat > 25) & (gray < 248)).mean() > 0.03:
        return True
    return False


def ink_mask(gray, sat, colored, overrides=None):
    if colored:
        gm = int((overrides or {}).get('ink_gray_max', 115))
        return ((gray < gm) | ((sat < 28) & (gray < 190))).astype(np.uint8)
    gm = int((overrides or {}).get('ink_gray_max', 150))
    return (gray < gm).astype(np.uint8)


def filter_text_ink(ink, D, overrides=None):
    """Remove small compact glyph-like blobs (bold digits, labels, icons, fixtures) from ink
    BEFORE wall closing, so that nearby labels are not merged into walls/slabs.
    Thin long structures (walls, window symbols with aspect>3.2, stair flights) are preserved."""
    if overrides and overrides.get('no_text_filter'):
        return ink
    n, lab, stats, _ = cv2.connectedComponentsWithStats(ink, 8)
    if n <= 1:
        return ink
    keep = np.ones(n, bool)
    keep[0] = False
    max_long = float((overrides or {}).get('text_max_frac', 0.12)) * D
    min_short = 0.004 * D
    for i in range(1, n):
        w = int(stats[i, cv2.CC_STAT_WIDTH]); h = int(stats[i, cv2.CC_STAT_HEIGHT])
        a = float(stats[i, cv2.CC_STAT_AREA])
        lo, hi = min(w, h), max(w, h)
        if hi > max_long or lo < min_short:
            continue
        fill = a / max(1.0, float(w * h))
        aspect = hi / max(1.0, float(lo))
        if fill >= 0.22 and aspect <= 3.2:
            keep[i] = False
    return keep[lab].astype(np.uint8)


# ------------------------------------------------------------ skeleton utils

def rdp(pts, eps):
    pts = np.asarray(pts, dtype=np.float64)
    n = len(pts)
    if n <= 2:
        return pts
    keep = np.zeros(n, bool)
    keep[0] = keep[-1] = True
    stack = [(0, n - 1)]
    while stack:
        a, b = stack.pop()
        if b <= a + 1:
            continue
        p0 = pts[a]
        p1 = pts[b]
        d = p1 - p0
        L = math.hypot(d[0], d[1])
        seg = pts[a + 1:b]
        if L < 1e-9:
            dist = np.hypot(seg[:, 0] - p0[0], seg[:, 1] - p0[1])
        else:
            dist = np.abs(d[0] * (seg[:, 1] - p0[1]) - d[1] * (seg[:, 0] - p0[0])) / L
        i = int(np.argmax(dist))
        if dist[i] > eps:
            k = a + 1 + i
            keep[k] = True
            stack.append((a, k))
            stack.append((k, b))
    return pts[keep]


_OFFS = [(-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 1), (1, -1), (1, 0), (1, 1)]


def trace_skeleton(S):
    """Trace a 1px bool skeleton into polylines (Nx2 float arrays of (x, y))."""
    H, W = S.shape
    Su = S.astype(np.uint8)
    nb = cv2.filter2D(Su, cv2.CV_8U, np.ones((3, 3), np.float32), borderType=cv2.BORDER_CONSTANT) - Su
    node_mask = S & (nb != 2)
    nodes = list(zip(*np.nonzero(node_mask)))  # (y, x)
    node_set = set(nodes)
    visited = np.zeros_like(S, dtype=bool)
    chains = []
    seen_pairs = set()
    for (y0, x0) in nodes:
        for dy, dx in _OFFS:
            y, x = y0 + dy, x0 + dx
            if not (0 <= y < H and 0 <= x < W) or not S[y, x]:
                continue
            if (y, x) in node_set:
                key = tuple(sorted(((y0, x0), (y, x))))
                if key in seen_pairs:
                    continue
                seen_pairs.add(key)
                chains.append(np.array([[x0, y0], [x, y]], dtype=np.float64))
                continue
            if visited[y, x]:
                continue
            path = [(x0, y0)]
            py, px = y0, x0
            cy, cx = y, x
            while True:
                path.append((cx, cy))
                visited[cy, cx] = True
                if node_mask[cy, cx]:
                    break
                ny = nx = -1
                for ddy, ddx in _OFFS:
                    yy, xx = cy + ddy, cx + ddx
                    if 0 <= yy < H and 0 <= xx < W and S[yy, xx] and not (yy == py and xx == px):
                        ny, nx = yy, xx
                        break
                if ny < 0:
                    break
                py, px = cy, cx
                cy, cx = ny, nx
            chains.append(np.array(path, dtype=np.float64))
    # pure cycles left over
    rem = S & (~visited) & (~node_mask)
    ys, xs = np.nonzero(rem)
    for y, x in zip(ys, xs):
        if visited[y, x] or not rem[y, x]:
            continue
        path = []
        py = px = -1
        cy, cx = y, x
        while True:
            path.append((cx, cy))
            visited[cy, cx] = True
            nxt = None
            for dy, dx in _OFFS:
                yy, xx = cy + dy, cx + dx
                if 0 <= yy < H and 0 <= xx < W and S[yy, xx] and not (yy == py and xx == px):
                    if (yy, xx) == (y, x) and len(path) < 4:
                        continue
                    nxt = (yy, xx)
                    break
            if nxt is None or nxt == (path[0][1], path[0][0]):
                break
            py, px = cy, cx
            cy, cx = nxt
            if visited[cy, cx] and len(path) > 2:
                path.append((cx, cy))
                break
        if len(path) >= 3:
            chains.append(np.array(path, dtype=np.float64))
    return chains


def seg_rect(p0, p1, w):
    dx, dy = p1[0] - p0[0], p1[1] - p0[1]
    L = math.hypot(dx, dy)
    if L < 1e-6:
        return None
    nx, ny = -dy / L * w / 2.0, dx / L * w / 2.0
    return [
        (p0[0] + nx, p0[1] + ny),
        (p1[0] + nx, p1[1] + ny),
        (p1[0] - nx, p1[1] - ny),
        (p0[0] - nx, p0[1] - ny),
    ]


# -------------------------------------------------------------- default params

DEFAULT_PARAMS = {
    # B/W scans
    'bw_close_frac': 0.0035, 'bw_close_min': 3, 'bw_close_max': 14,
    'bw_wlo_min': 6.6, 'bw_wlo_r': 0.42,
    'bw_whi_frac': 0.026,
    # coloured / filled plans
    'color_close_frac': 0.0022, 'color_close_min': 2, 'color_close_max': 6,
    'color_wlo': 2.8, 'color_whi_frac': 0.012,
    # shared
    'keep_tot_frac': 0.025, 'keep_largest_frac': 0.06,
    'eps_frac': 0.0012, 'eps_min': 0.8, 'eps_max': 2.5,
    'min_chain_factor': 1.0, 'min_chain_px': 5.0,
    'slab_work': 2400, 'slab_close_frac': 0.011, 'slab_close_min': 4, 'slab_close_max': 40,
    'slab_open_frac': 0.0045, 'slab_min_frac': 0.004,
    'slab_prune_lines': False, 'slab_prune_thin': 5.2, 'slab_prune_len_frac': 0.05,
    # underlay
    'pad_frac': 0.012, 'pad_min': 8,
    'underlay_max': 4096, 'underlay_upscale_to': 2400, 'underlay_upscale_max': 1.85,
    'webp_quality': 93, 'full_max': 6000, 'full_quality': 90,
}


def resolve_params(D, colored, overrides=None):
    p = dict(DEFAULT_PARAMS)
    if overrides:
        p.update({k: v for k, v in overrides.items() if k in p})
    if colored:
        r = int(np.clip(round(p['color_close_frac'] * D), p['color_close_min'], p['color_close_max']))
        wlo = p['color_wlo']
        whi = p['color_whi_frac'] * D
    else:
        r = int(np.clip(round(p['bw_close_frac'] * D), p['bw_close_min'], p['bw_close_max']))
        wlo = max(p['bw_wlo_min'], p['bw_wlo_r'] * r)
        whi = p['bw_whi_frac'] * D
    if overrides:
        # explicit absolute overrides
        if 'r_close' in overrides:
            r = int(overrides['r_close'])
            if not colored and 'w_lo' not in overrides:
                wlo = max(p['bw_wlo_min'], p['bw_wlo_r'] * r)
        if 'w_lo' in overrides:
            wlo = float(overrides['w_lo'])
        if 'w_hi' in overrides:
            whi = float(overrides['w_hi'])
        if 'w_hi_frac' in overrides:
            whi = float(overrides['w_hi_frac']) * D
    return r, float(wlo), float(whi)


# ------------------------------------------------------------ main extraction

def extract_geometry(a, colored, overrides=None, want_debug=False):
    """Return dict with raw-resolution wall rects, slab polygons, stats."""
    H, W = a.shape[:2]
    D = max(H, W)
    gray, sat, _ = color_stats(a)
    ink = ink_mask(gray, sat, colored, overrides)
    ink_geom = filter_text_ink(ink, D, overrides)
    r, w_lo, w_hi = resolve_params(D, colored, overrides)
    p = dict(DEFAULT_PARAMS)
    if overrides:
        p.update({k: v for k, v in overrides.items() if k in p})

    band = cv2.morphologyEx(ink_geom, cv2.MORPH_CLOSE,
                            cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1)))
    n, lab, stats, _ = cv2.connectedComponentsWithStats(band, 8)
    if n <= 1:
        raise RuntimeError('no ink found in plan image')
    areas = stats[1:, cv2.CC_STAT_AREA].astype(np.float64)
    tot = areas.sum()
    amax = areas.max()
    thr = max(p['keep_tot_frac'] * tot, p['keep_largest_frac'] * amax)
    keep_ids = []
    for ci in np.where(areas >= thr)[0]:
        cid = int(ci) + 1
        x, y, bw, bh = (int(stats[cid, 0]), int(stats[cid, 1]), int(stats[cid, 2]), int(stats[cid, 3]))
        fill = float(areas[ci]) / max(1.0, float(bw * bh))
        aspect = max(bw, bh) / max(1.0, float(min(bw, bh)))
        # title / annotation text lines: long, dense, short glyph band (e.g. 1080x107, fill ~0.45)
        if aspect >= 3.0 and fill >= 0.30 and min(bw, bh) <= 0.06 * D:
            continue
        keep_ids.append(cid)
    if not keep_ids:
        keep_ids = [int(np.argmax(areas)) + 1]
    keep = np.isin(lab, keep_ids)

    S = skeletonize(keep)
    dist = cv2.distanceTransform(keep.astype(np.uint8), cv2.DIST_L2, 5)
    chains = trace_skeleton(S)
    eps = float(np.clip(p['eps_frac'] * D, p['eps_min'], p['eps_max']))

    rects = []
    kept = 0
    for ch in chains:
        ys = ch[:, 1].astype(int)
        xs = ch[:, 0].astype(int)
        ws = 2.0 * dist[ys, xs]
        wmed = float(np.median(ws))
        if wmed < w_lo or wmed > w_hi:
            continue
        pts = rdp(ch, eps)
        L = float(np.sum(np.hypot(np.diff(pts[:, 0]), np.diff(pts[:, 1]))))
        if L < max(p['min_chain_px'], p['min_chain_factor'] * wmed):
            continue
        kept += 1
        w_use = float(np.clip(wmed, w_lo, w_hi))
        for k in range(len(pts) - 1):
            rc = seg_rect(pts[k], pts[k + 1], w_use)
            if rc is not None:
                rects.append(rc)

    # ---------------- slab extraction (downscaled flood fill) ----------------
    sw = min(int(p['slab_work']), D)
    sc = sw / float(D)
    sh2 = max(1, int(round(H * sc)))
    sw2 = max(1, int(round(W * sc)))
    keep_slab = keep
    if p.get('slab_prune_lines'):
        # remove long straight thin lines (axis grids, dimension chains) before slab closing
        thin = (keep & (dist < p.get('slab_prune_thin', 5.2))).astype(np.uint8)
        Lline = max(40, int(round(p.get('slab_prune_len_frac', 0.05) * D)))
        Hl = cv2.morphologyEx(thin, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (Lline, 1)))
        Vl = cv2.morphologyEx(thin, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (1, Lline)))
        axis = cv2.dilate((Hl | Vl), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9)))
        keep_slab = keep & (axis == 0)
    ks = cv2.resize(keep_slab.astype(np.uint8) * 255, (sw2, sh2), interpolation=cv2.INTER_AREA) > 18
    R = int(np.clip(round(p['slab_close_frac'] * max(sw2, sh2)), p['slab_close_min'], p['slab_close_max']))
    closed = cv2.morphologyEx(ks.astype(np.uint8), cv2.MORPH_CLOSE,
                              cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * R + 1, 2 * R + 1)))
    inv = (closed == 0).astype(np.uint8)
    n2, lab2 = cv2.connectedComponents(inv, 4)
    border = set(lab2[0, :]) | set(lab2[-1, :]) | set(lab2[:, 0]) | set(lab2[:, -1])
    border.discard(0)
    exterior = np.isin(lab2, list(border))
    foot = (~exterior).astype(np.uint8)
    ro = max(1, int(round(p['slab_open_frac'] * max(sw2, sh2))))
    if ro > 0:
        foot = cv2.morphologyEx(foot, cv2.MORPH_OPEN,
                                cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * ro + 1, 2 * ro + 1)))
    n3, lab3, st3, _ = cv2.connectedComponentsWithStats(foot, 8)
    foot_sum = float(foot.sum()) or 1.0
    slabs = []
    holes = 0
    eps_s = max(1.0, eps * sc)
    for i in range(1, n3):
        ar = st3[i, cv2.CC_STAT_AREA]
        if ar < max(30, p['slab_min_frac'] * foot_sum):
            continue
        comp = (lab3 == i).astype(np.uint8)
        cnts, hier = cv2.findContours(comp, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
        for ci, c in enumerate(cnts):
            if hier[0][ci][3] != -1:
                if cv2.contourArea(c) > 0.015 * ar:
                    holes += 1
                continue
            if cv2.contourArea(c) < 30:
                continue
            ap = cv2.approxPolyDP(c, eps_s, True).reshape(-1, 2).astype(np.float64) / sc
            if len(ap) >= 3:
                slabs.append(ap)
    info = {
        'W': W, 'H': H, 'colored': bool(colored), 'r': int(r), 'w_lo': round(w_lo, 2), 'w_hi': round(w_hi, 2),
        'chains': len(chains), 'kept_chains': kept, 'wall_rects_raw': len(rects),
        'slab_polys_raw': len(slabs), 'slab_holes': holes,
    }
    return {'rects': rects, 'slabs': slabs, 'info': info, 'keep': keep, 'ink': ink, 'ink_geom': ink_geom, 'colored': bool(colored)}


# ---------------------------------------------------------- underlay assembly

def restore_region(a, crop, w, h):
    """Raw-colour crop resize: NO cleaning, NO masking, NO contrast LUT, NO invention.
    a is already RGB with alpha composited on white. Keeps original colours."""
    x0, y0, x1, y1 = crop
    sub = a[y0:y1, x0:x1]
    cw, ch = x1 - x0, y1 - y0
    if (cw, ch) != (w, h):
        scale = w / float(cw)
        interp = cv2.INTER_AREA if scale < 1.0 else cv2.INTER_LANCZOS4
        sub = cv2.resize(sub, (w, h), interpolation=interp)
    return np.ascontiguousarray(sub)


def build_full_sheet(a, max_side=None):
    """Full original sheet without crop (alpha already on white), downscaled only if larger than max_side."""
    if max_side is None:
        max_side = int(DEFAULT_PARAMS.get('full_max', 6000))
    H, W = a.shape[:2]
    m = max(H, W)
    if m > max_side:
        sc = max_side / float(m)
        nw, nh = max(1, int(round(W * sc))), max(1, int(round(H * sc)))
        return cv2.resize(a, (nw, nh), interpolation=cv2.INTER_AREA)
    return np.ascontiguousarray(a)


def build_underlay(a, geom, overrides=None):
    """Crop box + target size are derived from geometry exactly as before (coordinates frozen);
    the raster itself is the original artwork in original colours (no cleaning/mask/filter)."""
    H, W = a.shape[:2]
    D = max(H, W)
    p = dict(DEFAULT_PARAMS)
    if overrides:
        p.update({k: v for k, v in overrides.items() if k in p})
    slabs = geom['slabs']

    # ---- crop box in raw pixels (identical formula to the frozen build)
    allpts = np.vstack(slabs) if slabs else np.array([[0, 0], [W, H]], dtype=float)
    x0 = int(math.floor(allpts[:, 0].min())); x1 = int(math.ceil(allpts[:, 0].max()))
    y0 = int(math.floor(allpts[:, 1].min())); y1 = int(math.ceil(allpts[:, 1].max()))
    if geom['rects']:
        rp = np.array(geom['rects']).reshape(-1, 2)
        x0 = min(x0, int(math.floor(rp[:, 0].min()))); x1 = max(x1, int(math.ceil(rp[:, 0].max())))
        y0 = min(y0, int(math.floor(rp[:, 1].min()))); y1 = max(y1, int(math.ceil(rp[:, 1].max())))
    pad = int(max(p['pad_min'], round(p['pad_frac'] * D)))
    x0 = max(0, x0 - pad); y0 = max(0, y0 - pad)
    x1 = min(W, x1 + pad); y1 = min(H, y1 + pad)
    crop = [x0, y0, x1, y1]
    crop_w, crop_h = x1 - x0, y1 - y0
    # ---- resize target (identical rule to the frozen build)
    maxside = max(crop_w, crop_h)
    if maxside > p['underlay_max']:
        scale = p['underlay_max'] / float(maxside)
    elif maxside < p['underlay_upscale_to']:
        scale = min(p['underlay_upscale_max'], p['underlay_upscale_to'] / float(maxside))
    else:
        scale = 1.0
    ow = max(1, int(round(crop_w * scale)))
    oh = max(1, int(round(crop_h * scale)))
    sub = restore_region(a, crop, ow, oh)
    return {'rgb': sub, 'w': ow, 'h': oh, 'crop': crop, 'size': [W, H],
            'sx': ow / float(crop_w), 'sy': oh / float(crop_h)}


def raw_to_underlay(pts, crop, sx, sy, w, h):
    """Transform Nx2 raw pixel coords into underlay pixel coords, rounded to 0.1."""
    pts = np.asarray(pts, dtype=np.float64)
    x = np.clip((pts[:, 0] - crop[0]) * sx, 0, w)
    y = np.clip((pts[:, 1] - crop[1]) * sy, 0, h)
    out = np.stack([x, y], axis=1)
    out = np.round(out * 10.0) / 10.0
    return out


# --------------------------------------------------------- polygon geometry

def clean_polygon(pts):
    """Drop duplicate consecutive vertices; keep orientation."""
    pts = np.asarray(pts, dtype=np.float64)
    if len(pts) == 0:
        return pts
    keep = [0]
    for i in range(1, len(pts)):
        if abs(pts[i, 0] - pts[keep[-1], 0]) > 1e-9 or abs(pts[i, 1] - pts[keep[-1], 1]) > 1e-9:
            keep.append(i)
    if len(keep) > 1 and abs(pts[keep[0], 0] - pts[keep[-1], 0]) < 1e-9 and abs(pts[keep[0], 1] - pts[keep[-1], 1]) < 1e-9:
        keep.pop()
    return pts[keep]


def poly_area(pts):
    x = pts[:, 0]; y = pts[:, 1]
    return 0.5 * float(np.dot(x, np.roll(y, -1)) - np.dot(y, np.roll(x, -1)))


def drop_collinear(pts, tol=0.05):
    """Remove nearly collinear vertices from a closed polygon."""
    pts = clean_polygon(pts)
    n = len(pts)
    if n <= 3:
        return pts
    out = []
    for i in range(n):
        a = pts[(i - 1) % n]; b = pts[i]; c = pts[(i + 1) % n]
        ab = b - a; bc = c - b
        lab = math.hypot(ab[0], ab[1]); lbc = math.hypot(bc[0], bc[1])
        if lab < 1e-9 or lbc < 1e-9:
            continue
        cross = abs(ab[0] * bc[1] - ab[1] * bc[0]) / max(lab, 1e-9)
        dot = ab[0] * bc[0] + ab[1] * bc[1]
        if cross <= tol and dot >= 0:
            continue
        out.append(b)
    res = np.array(out, dtype=np.float64) if out else pts
    return clean_polygon(res)


def seg_intersect(p1, p2, p3, p4, eps=1e-9):
    """True if closed segments p1-p2 and p3-p4 intersect (non-adjacent test assumes no shared endpoints)."""
    def orient(a, b, c):
        return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    o1 = orient(p1, p2, p3); o2 = orient(p1, p2, p4)
    o3 = orient(p3, p4, p1); o4 = orient(p3, p4, p2)
    if (o1 > eps and o2 < -eps or o1 < -eps and o2 > eps) and (o3 > eps and o4 < -eps or o3 < -eps and o4 > eps):
        return True
    def onseg(a, b, c):
        return min(a[0], b[0]) - eps <= c[0] <= max(a[0], b[0]) + eps and min(a[1], b[1]) - eps <= c[1] <= max(a[1], b[1]) + eps
    if abs(o1) <= eps and onseg(p1, p2, p3): return True
    if abs(o2) <= eps and onseg(p1, p2, p4): return True
    if abs(o3) <= eps and onseg(p3, p4, p1): return True
    if abs(o4) <= eps and onseg(p3, p4, p2): return True
    return False


def is_simple_polygon(pts, eps=1e-7, check_orientation=False):
    """Check polygon is simple (no self-intersections, no zero-area spikes)."""
    pts = np.asarray(pts, dtype=np.float64)
    n = len(pts)
    if n < 3:
        return False
    if abs(poly_area(pts)) < 1e-6:
        return False
    # consecutive duplicate edges
    for i in range(n):
        a = pts[i]; b = pts[(i + 1) % n]
        if abs(a[0] - b[0]) < eps and abs(a[1] - b[1]) < eps:
            return False
    for i in range(n):
        a = pts[i]; b = pts[(i + 1) % n]
        for j in range(i + 1, n):
            if j == i or (j + 1) % n == i or (i + 1) % n == j:
                continue
            c = pts[j]; d = pts[(j + 1) % n]
            if seg_intersect(a, b, c, d):
                return False
    return True
