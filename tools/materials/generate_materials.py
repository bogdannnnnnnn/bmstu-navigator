#!/usr/bin/env python3
"""Procedural architectural materials for the VIVA Bauman campus 3D map.

Author-designed, generated from scratch with numpy + OpenCV + Pillow (no external graphics).
Output: navigator/public/materials/{arcade,tower,palace,glass,brick,ulk,zinc,verdigris,gravel}.webp
Each file: 1024x1024, seamless repeat, 2x supersampled + Lanczos downsample.

Facade tiles (arcade, tower, palace, glass, brick, ulk): square tile = ~14 m,
4 equal window bays wide x 4 floors tall.
Roof tiles (zinc, verdigris, gravel): ~10 m, standing seams every ~60 cm / 2.5 m slabs.

Usage:
    python generate_materials.py            # all 9 textures + contact sheet
    python generate_materials.py arcade     # single material
"""
import json
import os
import sys

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
OUT_DIR = os.path.join(ROOT, 'navigator', 'public', 'materials')
STUDIO = os.path.join(ROOT, '.studio', 'atlas')

S = 1024          # final size
SS = 2            # supersampling factor
N = S * SS
BAYS = 4
FLOORS = 4
BAY = S / BAYS    # 256 px
FLOOR = S / FLOORS  # 256 px

ORDER = ['arcade', 'tower', 'palace', 'glass', 'brick', 'ulk', 'zinc', 'verdigris', 'gravel']
FACADES = {'arcade', 'tower', 'palace', 'glass', 'brick', 'ulk'}
ROOFS = {'zinc', 'verdigris', 'gravel'}


def C(hexstr):
    hexstr = hexstr.lstrip('#')
    return np.array([int(hexstr[i:i + 2], 16) for i in (0, 2, 4)], np.float32) / 255.0


def rgb(r, g, b):
    return np.array([r, g, b], np.float32) / 255.0


def p(v):
    return int(round(v * SS))


def fnoise(sigma, seed, sigma_y=None, shape=(N, N)):
    """Periodic (wrap-safe) smooth noise, zero mean / unit std. sigma in final px."""
    rng = np.random.default_rng(seed)
    w = rng.standard_normal(shape).astype(np.float32)
    F = np.fft.rfft2(w)
    fy = np.fft.fftfreq(shape[0]).astype(np.float32)[:, None]
    fx = np.fft.rfftfreq(shape[1]).astype(np.float32)[None, :]
    sx = sigma * SS
    sy = (sigma if sigma_y is None else sigma_y) * SS
    H = np.exp(-2.0 * np.pi ** 2 * ((sx * fx) ** 2 + (sy * fy) ** 2))
    out = np.fft.irfft2(F * H, s=shape).astype(np.float32)
    out -= out.mean()
    s = out.std()
    return out / (s if s > 1e-9 else 1.0)


def _split_interval(x0, x1, n):
    """Split [x0,x1) modulo n (len <= n) into non-wrapping intervals inside [0,n)."""
    w = x1 - x0
    if w >= n:
        return [(0, n)]
    s = x0 % n
    if s + w <= n:
        return [(s, s + w)]
    return [(s, n), (0, s + w - n)]


def blur_wrap(m, sigma):
    r = int(max(1, round(3.0 * sigma * SS)))
    pad = np.pad(m, r, mode='wrap')
    out = cv2.GaussianBlur(pad, (0, 0), sigma * SS, borderType=cv2.BORDER_REPLICATE)
    return out[r:-r, r:-r]


class Cv:
    """Float RGB canvas at NxN with wrap-aware primitives; coords in final 1024-px units."""

    def __init__(self, base):
        self.a = np.empty((N, N, 3), np.float32)
        self.a[:] = base

    # --- masks
    def box(self, x0, y0, x1, y1, wrap=True, blur=0.0):
        m = np.zeros((N, N), np.float32)
        X0, X1 = int(round(x0 * SS)), int(round(x1 * SS))
        Y0, Y1 = int(round(y0 * SS)), int(round(y1 * SS))
        if X1 <= X0 or Y1 <= Y0:
            return m
        if wrap:
            xs = _split_interval(X0, X1, N)
            ys = _split_interval(Y0, Y1, N)
            for a, b in xs:
                for c, d in ys:
                    m[c:d, a:b] = 1.0
        else:
            X0, Y0, X1, Y1 = max(0, X0), max(0, Y0), min(N, X1), min(N, Y1)
            if X1 > X0 and Y1 > Y0:
                m[Y0:Y1, X0:X1] = 1.0
        if blur > 0:
            m = blur_wrap(m, blur)
        return m

    # --- compositing
    def paint(self, m, color, alpha=1.0, wrap=None):
        mm = (m * alpha)[..., None]
        self.a = self.a * (1.0 - mm) + color * mm

    def mul(self, m, factor, wrap=None):
        f = 1.0 - m * (1.0 - factor)
        self.a *= f[..., None] if isinstance(f, np.ndarray) and f.ndim == 2 else f

    def add(self, m, delta, wrap=None):
        self.a += m[..., None] * delta

    def _slice(self, x0, y0, x1, y1):
        X0, Y0, X1, Y1 = p(x0), p(y0), p(x1), p(y1)
        return max(0, X0), max(0, Y0), min(N, X1), min(N, Y1)

    def hgrad_rect(self, x0, y0, x1, y1, left, right, wrap=False, alpha=1.0):
        """Fill rect with horizontal gradient left->right (RGB arrays)."""
        X0, X1 = int(round(x0 * SS)), int(round(x1 * SS))
        Y0, Y1 = int(round(y0 * SS)), int(round(y1 * SS))
        if X1 <= X0 or Y1 <= Y0:
            return
        w = X1 - X0
        t = np.linspace(0, 1, w, dtype=np.float32)[None, :, None]
        g = left[None, None, :] * (1 - t) + right[None, None, :] * t  # (1,w,3)
        xs = _split_interval(X0, X1, N) if wrap else [(max(0, X0), min(N, X1))]
        ys = _split_interval(Y0, Y1, N) if wrap else [(max(0, Y0), min(N, Y1))]
        for (a, b) in xs:
            s0 = ((a - (X0 % N)) % N) if wrap else (a - X0)
            gs = np.clip(g[:, s0:s0 + (b - a), :], 0, 1)
            for (c, d) in ys:
                sub = self.a[c:d, a:b]
                sub[:] = sub * (1 - alpha) + gs * alpha

    def vgrad_rect(self, x0, y0, x1, y1, top, bot, alpha=1.0, gamma=1.0):
        X0, Y0, X1, Y1 = self._slice(x0, y0, x1, y1)
        if X1 <= X0 or Y1 <= Y0:
            return
        h = Y1 - Y0
        t = (np.linspace(0, 1, h, dtype=np.float32) ** gamma)[:, None, None]
        g = top[None, None, :] * (1 - t) + bot[None, None, :] * t
        sub = self.a[Y0:Y1, X0:X1]
        sub[:] = sub * (1 - alpha) + g * alpha

    def glass(self, x0, y0, x1, y1, top, bot, refl=0.35, seed=0, warm=0.0, bright=1.0, sky=C('#c4dde8')):
        """Window glass rectangle with sky gradient, diagonal reflection and per-window tone."""
        X0, Y0, X1, Y1 = self._slice(x0, y0, x1, y1)
        h, w = Y1 - Y0, X1 - X0
        if h <= 2 or w <= 2:
            return
        rng = np.random.default_rng(seed)
        t = np.linspace(0, 1, h, dtype=np.float32)[:, None, None]
        g = top[None, None, :] * (1 - t) + bot[None, None, :] * t
        u = np.linspace(0, 1, w, dtype=np.float32)[None, :, None]
        tt = np.linspace(0, 1, h, dtype=np.float32)[:, None, None]
        pos = 0.30 + 0.32 * rng.random()
        bw = 0.13 + 0.06 * rng.random()
        band = np.exp(-(((u + 0.65 * tt) - pos) / bw) ** 2) * refl * (0.55 + 0.45 * rng.random())
        band2 = np.exp(-(((u + 0.65 * tt) - pos - 0.42) / (bw * 0.42)) ** 2) * refl * 0.55
        # vertical subtle inner gradient noise (streaks)
        g = g + (band + band2) * (sky[None, None, :] - g)
        g = g * (0.90 + 0.20 * rng.random()) * bright
        g[:, :, 0] *= (1.0 + 0.07 * warm)
        g[:, :, 2] *= (1.0 - 0.05 * warm)
        self.a[Y0:Y1, X0:X1] = np.clip(g, 0.03, 0.985)

    def finish(self, floor=0.0):
        a = np.clip(self.a, floor, 1.0)
        img = Image.fromarray((a * 255.0 + 0.5).astype(np.uint8))
        img = img.resize((S, S), Image.LANCZOS)
        if floor > 0:
            # Lanczos ringing can undershoot sharp dark edges: re-apply the floor after downsampling
            arr = np.asarray(img).astype(np.float32) / 255.0
            arr = np.clip(arr, floor, 1.0)
            img = Image.fromarray((arr * 255.0 + 0.5).astype(np.uint8))
        return img


# ============================================================ shared facade bits

def base_wall(c, color, seed, grain=0.022, mott=0.05, mott_sigma=45, warm_cool=0.025, streak=0.0):
    """Plaster / stone base with mottling, warm-cool drift and fine grain."""
    n1 = fnoise(mott_sigma, seed + 1)
    n2 = fnoise(mott_sigma * 0.35, seed + 2)
    gr = fnoise(1.3, seed + 3)
    lo = color * 1.10 + 0.012
    hi = color * 0.90 - 0.010
    t = np.clip(0.5 + 0.22 * n1 + 0.12 * n2, 0, 1)[..., None]
    c.a[:] = hi[None, None, :] * (1 - t) + lo[None, None, :] * t
    wc = fnoise(mott_sigma * 0.6, seed + 4)
    c.a[..., 0] *= 1.0 + warm_cool * wc
    c.a[..., 2] *= 1.0 - warm_cool * wc * 0.9
    c.a *= (1.0 + grain * gr)[..., None]
    if streak > 0:
        st = fnoise(3.0, seed + 5, sigma_y=90.0)
        c.a *= (1.0 + streak * st)[..., None]


def shade_band(c, yb, h_top, h_mid, h_bot, color, shadow_h=16, shadow_strength=0.72, radius=0.0, hi=0.10):
    """Generic horizontal molded band centered/top at yb with highlight, body, dark bottom line, AO below."""
    y0 = yb
    c.paint(c.box(-2, y0, S + 2, y0 + h_top), np.clip(color * (1.0 + hi), 0, 1))
    c.paint(c.box(-2, y0 + h_top, S + 2, y0 + h_top + h_mid), color)
    c.paint(c.box(-2, y0 + h_top + h_mid, S + 2, y0 + h_top + h_mid + h_bot), np.clip(color * 0.80, 0, 1))
    c.paint(c.box(-2, y0 + h_top + h_mid + h_bot - 2.2, S + 2, y0 + h_top + h_mid + h_bot), np.clip(color * 0.45, 0, 1))
    # soft AO below and tiny occlusion above
    below = c.box(-2, y0 + h_top + h_mid + h_bot, S + 2, y0 + h_top + h_mid + h_bot + shadow_h, wrap=True)
    grad = np.linspace(1.0, 0.0, p(y0 + h_top + h_mid + h_bot + shadow_h) - p(y0 + h_top + h_mid + h_bot) if False else N, dtype=np.float32)
    # simpler: blur a box just below
    sh = c.box(-2, y0 + h_top + h_mid + h_bot + 1, S + 2, y0 + h_top + h_mid + h_bot + shadow_h * 0.35, wrap=True, blur=shadow_h * 0.28)
    c.mul(sh, shadow_strength)
    sh3 = c.box(-2, y0 + h_top + h_mid + h_bot + 1, S + 2, y0 + h_top + h_mid + h_bot + shadow_h * 0.18, wrap=True, blur=shadow_h * 0.14)
    c.mul(sh3, shadow_strength * 0.92)


def reveal_inner(c, x0, y0, x1, y1, depth=8.0, side='all'):
    """Inner shadow of a recessed opening: dark at top & left, light bevel at right & bottom."""
    X0, Y0, X1, Y1 = c._slice(x0, y0, x1, y1)
    h, w = Y1 - Y0, X1 - X0
    d = max(2, p(depth))
    if h <= 2 * d or w <= 2 * d:
        return
    sub = c.a[Y0:Y1, X0:X1]
    # top shadow gradient (strongest at edge)
    ty = np.linspace(1.0, 0.0, d, dtype=np.float32)[:, None, None] ** 1.6
    sub[:d, :, :] *= (1.0 - 0.50 * ty)
    # left shadow
    tx = np.linspace(1.0, 0.0, d, dtype=np.float32)[None, :, None] ** 1.5
    sub[:, :d, :] *= (1.0 - 0.34 * tx)
    # right lighter reveal
    tr = np.linspace(0.0, 1.0, max(2, d // 2), dtype=np.float32)[None, :, None]
    sub[:, -tr.shape[1]:, :] = sub[:, -tr.shape[1]:, :] * (1 - 0.30 * (1 - tr)) + 0.32 * 0.30 * (1 - tr) * 0.6
    # bottom lighter
    tb = np.linspace(0.0, 1.0, max(2, d // 3), dtype=np.float32)[:, None, None]
    sub[-tb.shape[0]:, :, :] = sub[-tb.shape[0]:, :, :] * (1 - 0.28 * (1 - tb)) + 0.35 * 0.28 * (1 - tb)


def bar_vertical(c, x, y0, y1, w, color, hi=1.22, lo=0.62):
    c.paint(c.box(x - w / 2, y0, x + w / 2, y1, wrap=False), color)
    c.paint(c.box(x - w / 2, y0, x - w / 2 + max(0.8, w * 0.3), y1, wrap=False), np.clip(color * hi, 0, 1))
    c.paint(c.box(x + w / 2 - max(0.8, w * 0.28), y0, x + w / 2, y1, wrap=False), np.clip(color * lo, 0, 1))


def bar_horizontal(c, y, x0, x1, h, color, hi=1.22, lo=0.62):
    c.paint(c.box(x0, y - h / 2, x1, y + h / 2, wrap=False), color)
    c.paint(c.box(x0, y - h / 2, x1, y - h / 2 + max(0.8, h * 0.3), wrap=False), np.clip(color * hi, 0, 1))
    c.paint(c.box(x0, y + h / 2 - max(0.8, h * 0.28), x1, y + h / 2, wrap=False), np.clip(color * lo, 0, 1))


# ============================================================ 1. ARCADE

def make_arcade():
    plaster = C('#ead4a6')
    c = Cv(plaster)
    base_wall(c, plaster, 100, grain=0.020, mott=0.045, mott_sigma=50, warm_cool=0.02, streak=0.018)
    # quiet tonal patina patches
    pat = fnoise(18, 111)
    c.mul(np.clip(pat * 0.5 + 0.5, 0, 1), 1.0)  # no-op placeholder to keep noise usage
    c.a *= (1.0 + 0.025 * fnoise(14, 112))[..., None]

    for bi in range(BAYS):
        bx = bi * BAY
        cx = bx + BAY / 2
        # soft pier shading: lighter left, darker towards right edge of bay
        X0, X1 = p(bx), p(bx + BAY)
        g = np.linspace(1.025, 0.975, X1 - X0, dtype=np.float32)[None, :, None]
        c.a[:, X0:X1, :] *= g

    # light horizontal bands at each floor boundary (wrap at y=0)
    band_col = C('#f7ecd2')
    for fi in range(FLOORS):
        yb = fi * FLOOR
        # main projecting string course
        shade_band(c, yb - 9, 4, 13, 4, band_col, shadow_h=20, shadow_strength=0.70, hi=0.06)
        # thin secondary fillet
        c.paint(c.box(-2, yb + 22, S + 2, yb + 27), np.clip(band_col * 0.97, 0, 1))
        c.paint(c.box(-2, yb + 27, S + 2, yb + 29.5), np.clip(band_col * 0.62, 0, 1))
        sh = c.box(-2, yb + 29, S + 2, yb + 33, wrap=True, blur=4)
        c.mul(sh, 0.78)

    # windows: 4 bays x 4 floors, tall 3x3 white glazing
    win_w = 132.0
    frame_w = 6.5
    for fi in range(FLOORS):
        fy = fi * FLOOR
        for bi in range(BAYS):
            cx = bi * BAY + BAY / 2
            seed = 5000 + fi * 17 + bi * 31
            wy0 = fy + 34
            wy1 = fy + 214
            ox0, ox1 = cx - win_w / 2, cx + win_w / 2
            # architrave (white-cream casing)
            cas = C('#f5eedd')
            c.paint(c.box(ox0 - 9, wy0 - 10, ox1 + 9, wy1 + 8, wrap=False), cas, 1.0)
            c.paint(c.box(ox0 - 9, wy0 - 10, ox1 + 9, wy0 - 6.5, wrap=False), np.clip(cas * 1.04, 0, 1))
            c.paint(c.box(ox0 - 9, wy1 + 4.5, ox1 + 9, wy1 + 8, wrap=False), np.clip(cas * 0.74, 0, 1))
            c.paint(c.box(ox0 + 6.5, wy0 - 10, ox1 + 9, wy1 + 8, wrap=False), np.clip(cas * 0.86, 0, 1), 0.55)
            # casing drop shadow onto wall (right + bottom)
            dsh = c.box(ox1 + 9, wy0 - 6, ox1 + 14, wy1 + 13, wrap=False, blur=3.0)
            dsh2 = c.box(ox0 - 4, wy1 + 8, ox1 + 13, wy1 + 13, wrap=False, blur=3.0)
            c.mul(np.maximum(dsh, dsh2), 0.80)
            # opening (recess dark surround)
            c.paint(c.box(ox0, wy0, ox1, wy1, wrap=False), C('#4a3d30'))
            # glass area
            gx0, gx1, gy0, gy1 = ox0 + frame_w, ox1 - frame_w, wy0 + frame_w, wy1 - frame_w
            c.glass(gx0, gy0, gx1, gy1, rgb(86, 122, 148), rgb(38, 62, 86), refl=0.42, seed=seed,
                    warm=(0.5 - ((seed * 37) % 100) / 100.0), bright=1.0)
            # per-pane variation in 3x3 grid
            cols, rows = 3, 3
            pw = (gx1 - gx0) / cols
            ph = (gy1 - gy0) / rows
            for r in range(rows):
                for col in range(cols):
                    rng = np.random.default_rng(seed * 97 + r * 13 + col * 7)
                    px0 = gx0 + col * pw
                    py0 = gy0 + r * ph
                    X0, Y0, X1, Y1 = c._slice(px0, py0, px0 + pw, py0 + ph)
                    sub = c.a[Y0:Y1, X0:X1]
                    f = 0.88 + 0.26 * rng.random()
                    sub *= f
                    tone = rng.random()
                    if tone > 0.62:
                        sub[..., 0] *= 1.07; sub[..., 2] *= 0.93   # warm pane
                    elif tone < 0.35:
                        sub[..., 2] *= 1.08; sub[..., 0] *= 0.94   # cool pane
                    # slight sky reflection top-left highlight in random panes
                    if rng.random() > 0.55:
                        sub[:max(2, (Y1 - Y0) // 2), :, :] += 0.045
            # glass clip + reveal bevel
            reveal_inner(c, ox0, wy0, ox1, wy1, depth=9)
            # white glazing bars 3x3 (frame + 2 vertical + 2 horizontal)
            wcol = rgb(246, 243, 232)
            # outer white frame
            fw = frame_w
            c.paint(c.box(gx0 - fw, gy0 - fw, gx1 + fw, gy0, wrap=False), wcol)
            c.paint(c.box(gx0 - fw, gy1, gx1 + fw, gy1 + fw, wrap=False), np.clip(wcol * 0.90, 0, 1))
            c.paint(c.box(gx0 - fw, gy0 - fw, gx0, gy1 + fw, wrap=False), wcol)
            c.paint(c.box(gx1, gy0 - fw, gx1 + fw, gy1 + fw, wrap=False), np.clip(wcol * 0.82, 0, 1))
            c.paint(c.box(gx0 - fw, gy0 - fw, gx1 + fw, gy0 - fw + 2.0, wrap=False), rgb(255, 253, 246))
            c.paint(c.box(gx0 - fw, gy1 + fw - 2.0, gx1 + fw, gy1 + fw, wrap=False), np.clip(wcol * 0.66, 0, 1))
            bar = 5.2
            for k in (1, 2):
                xv = gx0 + k * pw
                yh = gy0 + k * ph
                # soft shadow cast by bars on glass (right & below)
                c.mul(c.box(xv + bar / 2, gy0, xv + bar / 2 + 3.5, gy1, wrap=False, blur=1.8), 0.70)
                c.mul(c.box(gx0, yh + bar / 2, gx1, yh + bar / 2 + 3.5, wrap=False, blur=1.8), 0.70)
                bar_vertical(c, xv, gy0, gy1, bar, wcol)
                bar_horizontal(c, yh, gx0, gx1, bar, wcol)
            # door handle hint? no. Sill below (white, projecting)
            sill = C('#f8f5ec')
            sx0, sx1 = cx - win_w / 2 - 16, cx + win_w / 2 + 16
            sy0, sy1 = wy1 + 9, wy1 + 24
            c.mul(c.box(sx0 - 2, sy0, sx1 + 5, sy0 + 5, wrap=False, blur=2.5), 0.82)  # contact shadow on casing
            c.vgrad_rect(sx0, sy0, sx1, sy1, np.clip(sill * 1.03, 0, 1), np.clip(sill * 0.83, 0, 1))
            c.paint(c.box(sx0, sy0, sx1, sy0 + 2.6, wrap=False), rgb(255, 254, 248))
            c.paint(c.box(sx0, sy1 - 2.6, sx1, sy1, wrap=False), np.clip(sill * 0.52, 0, 1))
            c.paint(c.box(sx0, sy0, sx0 + 2.2, sy1, wrap=False), np.clip(sill * 1.02, 0, 1))
            c.paint(c.box(sx1 - 2.2, sy0, sx1, sy1, wrap=False), np.clip(sill * 0.68, 0, 1))
            # AO under sill on wall
            ao = c.box(sx0 + 2, sy1, sx1 + 2, sy1 + 14, wrap=False, blur=5.0)
            c.mul(ao, 0.74)
            ao2 = c.box(sx0 + 6, sy1, sx1 - 2, sy1 + 5, wrap=False, blur=2.2)
            c.mul(ao2, 0.82)
    return c.finish()


# ============================================================ 2. TOWER

def make_tower():
    stone = C('#ebdfc9')
    c = Cv(stone)
    base_wall(c, stone, 200, grain=0.028, mott=0.05, mott_sigma=40, warm_cool=0.022)
    # limestone speckles / fossils
    sp = fnoise(1.6, 210)
    c.a *= (1.0 - 0.10 * (np.clip(sp - 1.2, 0, 2) * 0.5))[..., None]
    c.a += 0.018 * np.clip(fnoise(1.4, 211) - 1.3, 0, 2)[..., None]

    # rusticated coursed ashlar: 8 courses per floor = 32 px course
    course_h = 32.0
    block_w = 64.0
    course = 0
    y = 0.0
    while y < S - 0.01:
        cy0, cy1 = y, y + course_h
        X0, Y0, X1, Y1 = 0, p(cy0), N, p(cy1)
        rng = np.random.default_rng(300 + course)
        ncols = 16
        offset = (block_w / 2) if (course % 2) else 0.0
        for j in range(ncols):
            bx0 = (j * block_w + offset) % S
            tone = 1.0 + (rng.random() - 0.5) * 0.085
            warm = (rng.random() - 0.5) * 0.035
            colr = stone * tone
            colr[0] *= 1 + warm; colr[2] *= 1 - warm
            # fill wrapped block (leaving groove at top 2.5 px and 1.6 px vertical joint)
            for (a, b) in _split_interval(p(bx0 + 1.4), p(bx0 + block_w), N):
                c.a[Y0 + p(2.6):Y1, a:b] = colr
                # block top highlight & bottom shade
                c.a[Y0 + p(2.6):Y0 + p(5.0), a:b] = np.clip(colr * 1.055, 0, 1)
                c.a[Y1 - p(4.0):Y1, a:b] = np.clip(colr * 0.90, 0, 1)
            # vertical joint dark line + right edge highlight
            for (a, b) in _split_interval(p(bx0 - 1.4), p(bx0 + 1.4), N):
                c.a[Y0:Y1, a:b] = np.clip(stone * 0.58, 0, 1)
        # horizontal rustication groove at course top (wrap-safe: y=0 handled)
        g = c.box(-2, cy0 - 2.2, S + 2, cy0 + 2.2)
        c.paint(g, np.clip(stone * 0.52, 0, 1))
        hl = c.box(-2, cy0 + 2.2, S + 2, cy0 + 4.2)
        c.paint(hl, np.clip(stone * 1.08, 0, 1), 0.9)
        sh = c.box(-2, cy0 + 4.2, S + 2, cy0 + 9.0, blur=4.0)
        c.mul(sh, 0.78)
        y += course_h
        course += 1

    # strong horizontal relief between floors (projecting cornice) at each floor line
    for fi in range(FLOORS):
        yb = fi * FLOOR
        # upper cavetto (light), body, dark drip line, AO
        c.paint(c.box(-2, yb - 12, S + 2, yb - 7), np.clip(stone * 1.07, 0, 1))
        c.paint(c.box(-2, yb - 7, S + 2, yb + 6), np.clip(stone * 0.99, 0, 1))
        c.paint(c.box(-2, yb + 6, S + 2, yb + 10), np.clip(stone * 0.60, 0, 1))
        c.paint(c.box(-2, yb + 10, S + 2, yb + 15), np.clip(stone * 1.03, 0, 1))
        c.paint(c.box(-2, yb + 15, S + 2, yb + 19), np.clip(stone * 0.47, 0, 1))
        # dentil blocks under cornice
        for k in range(32):
            dx = k * 32 + 8
            c.paint(c.box(dx, yb + 19, dx + 16, yb + 27), np.clip(stone * 0.86, 0, 1))
            c.paint(c.box(dx, yb + 19, dx + 16, yb + 21.5), np.clip(stone * 1.02, 0, 1))
            c.paint(c.box(dx + 12.5, yb + 19, dx + 16, yb + 27), np.clip(stone * 0.56, 0, 1))
        sh = c.box(-2, yb + 27, S + 2, yb + 42, blur=8.0)
        c.mul(sh, 0.70)
        sh2 = c.box(-2, yb + 27, S + 2, yb + 32, blur=2.5)
        c.mul(sh2, 0.78)

    # vertical ribs at bay boundaries (wrapping at x=0)
    rib_w = 30.0
    for bi in range(BAYS):
        x0 = bi * BAY - rib_w / 2
        x1 = bi * BAY + rib_w / 2
        # occlusion either side on wall
        ao_l = c.box(x0 - 9, -2, x0, S + 2, blur=4.5)
        ao_r = c.box(x1, -2, x1 + 12, S + 2, blur=5.5)
        c.mul(ao_l, 0.80); c.mul(ao_r, 0.66)
        # rib body gradient: light left -> base -> darker right
        X0, X1 = p(x0), p(x1)
        t = np.linspace(0, 1, X1 - X0, dtype=np.float32)[None, :, None]
        left = np.clip(stone * 1.10, 0, 1); right = np.clip(stone * 0.80, 0, 1)
        grad = left[None, None, :] * (1 - t) + right[None, None, :] * t
        ribcol = grad[0] * (1.0 + 0.03 * fnoise(2.0, 400 + bi, shape=(1, N))[0][:(X1 - X0)][:, None])
        for (a, b) in _split_interval(X0, X1, N):
            off = (a - X0) % N
            c.a[:, a:b, :] = np.clip(ribcol[off:off + (b - a)][None, :, :], 0, 1)
        # rib edges
        c.paint(c.box(x0, -2, x0 + 2.6, S + 2), np.clip(stone * 1.18, 0, 1))
        c.paint(c.box(x1 - 3.0, -2, x1, S + 2), np.clip(stone * 0.48, 0, 1))
        # subtle rib joints every course
        for k in range(32):
            yy = k * 32
            c.paint(c.box(x0 + 2, yy - 1.0, x1 - 2, yy + 1.0), np.clip(stone * 0.68, 0, 1), 0.75)

    # windows: 2 dense windows per bay per floor, steel frames, deep reveals
    ww = 76.0
    wh = 142.0
    for fi in range(FLOORS):
        fy = fi * FLOOR
        for bi in range(BAYS):
            for wi, dc in enumerate((-54.0, 54.0)):
                cx = bi * BAY + BAY / 2 + dc
                seed = 7000 + fi * 53 + bi * 19 + wi * 7
                wy0 = fy + 60
                wy1 = wy0 + wh
                ox0, ox1 = cx - ww / 2, cx + ww / 2
                # deep stone reveal block (recessed surround, slightly darker outer frame)
                c.paint(c.box(ox0 - 8, wy0 - 8, ox1 + 8, wy1 + 8, wrap=False), np.clip(stone * 0.70, 0, 1))
                # recess top/left shadow (deep)
                c.paint(c.box(ox0 - 8, wy0 - 8, ox1 + 8, wy0 - 2, wrap=False), np.clip(stone * 0.42, 0, 1))
                c.paint(c.box(ox0 - 8, wy0 - 8, ox0 - 2, wy1 + 8, wrap=False), np.clip(stone * 0.47, 0, 1))
                # reveal right & bottom (lit stone)
                c.paint(c.box(ox1 + 2, wy0 - 4, ox1 + 8, wy1 + 8, wrap=False), np.clip(stone * 1.06, 0, 1))
                c.paint(c.box(ox0 - 2, wy1 + 2, ox1 + 8, wy1 + 8, wrap=False), np.clip(stone * 1.12, 0, 1))
                # steel frame
                steel = rgb(56, 64, 74)
                c.paint(c.box(ox0, wy0, ox1, wy1, wrap=False), steel)
                c.paint(c.box(ox0, wy0, ox1, wy0 + 2.2, wrap=False), rgb(112, 124, 136))
                c.paint(c.box(ox0, wy0, ox0 + 2.2, wy1, wrap=False), rgb(102, 114, 126))
                fw = 6.2
                gx0, gx1, gy0, gy1 = ox0 + fw, ox1 - fw, wy0 + fw, wy1 - fw
                c.glass(gx0, gy0, gx1, gy1, rgb(84, 108, 130), rgb(38, 54, 74), refl=0.34, seed=seed,
                        warm=(0.5 - ((seed * 29) % 100) / 100.0))
                # per pane variation 2 cols x 3 rows
                cols, rows = 2, 3
                pw = (gx1 - gx0) / cols
                ph = (gy1 - gy0) / rows
                for r in range(rows):
                    for col in range(cols):
                        rng = np.random.default_rng(seed * 41 + r * 5 + col * 11)
                        X0, Y0, X1, Y1 = c._slice(gx0 + col * pw, gy0 + r * ph, gx0 + (col + 1) * pw, gy0 + (r + 1) * ph)
                        c.a[Y0:Y1, X0:X1] *= (0.88 + 0.24 * rng.random())
                        if rng.random() > 0.6:
                            c.a[Y0:Y1, X0:X1, 0] *= 1.08; c.a[Y0:Y1, X0:X1, 2] *= 0.92
                reveal_inner(c, ox0, wy0, ox1, wy1, depth=7.0)
                # steel glazing bars: 1 vertical + 2 horizontal (2x3 panes)
                bar = 4.0
                bcol = rgb(50, 58, 68)
                for k in (1,):
                    c.mul(c.box(gx0 + k * pw + bar / 2, gy0, gx0 + k * pw + bar / 2 + 2.6, gy1, wrap=False, blur=1.4), 0.68)
                    bar_vertical(c, gx0 + k * pw, gy0, gy1, bar, bcol, hi=1.9, lo=0.85)
                for k in (1, 2):
                    c.mul(c.box(gx0, gy0 + k * ph + bar / 2, gx1, gy0 + k * ph + bar / 2 + 2.6, wrap=False, blur=1.4), 0.68)
                    bar_horizontal(c, gy0 + k * ph, gx0, gx1, bar, bcol, hi=1.9, lo=0.85)
                # stone sill + lintel
                c.paint(c.box(cx - 46, wy1 + 8, cx + 46, wy1 + 21, wrap=False), np.clip(stone * 1.06, 0, 1))
                c.paint(c.box(cx - 46, wy1 + 8, cx + 46, wy1 + 11, wrap=False), np.clip(stone * 1.16, 0, 1))
                c.paint(c.box(cx - 46, wy1 + 18, cx + 46, wy1 + 21, wrap=False), np.clip(stone * 0.55, 0, 1))
                c.mul(c.box(cx - 44, wy1 + 21, cx + 48, wy1 + 32, wrap=False, blur=4.0), 0.72)
    return c.finish()


# ============================================================ 3. PALACE

def make_palace():
    ochre = C('#e6c78e')
    cream = C('#f5e8cb')
    c = Cv(ochre)
    base_wall(c, ochre, 300, grain=0.024, mott=0.055, mott_sigma=42, warm_cool=0.03, streak=0.02)
    # aged plaster patches (soft warm/cool blotches)
    c.a *= (1.0 + 0.035 * fnoise(22, 311))[..., None]
    c.a[..., 0] *= 1.0 + 0.02 * fnoise(60, 312)
    c.a[..., 2] *= 1.0 - 0.02 * fnoise(60, 313)

    pil_w = 46.0
    for fi in range(FLOORS):
        fy = fi * FLOOR
        # cream string course between floors
        shade_band(c, fy - 8, 4, 12, 4, cream, shadow_h=16, shadow_strength=0.72, hi=0.05)
        for bi in range(BAYS):
            cx = bi * BAY + BAY / 2
            px_c = bi * BAY
            # ---------- pilaster (column) at bay boundary
            top_y = fy + 28
            bot_y = fy + 232
            x0, x1 = px_c - pil_w / 2, px_c + pil_w / 2
            # AO on wall right of pilaster
            c.mul(c.box(x1, top_y, x1 + 10, bot_y, blur=4.0), 0.80)
            c.mul(c.box(x0 - 6, top_y, x0, bot_y, blur=3.0), 0.88)
            # shaft fill slightly lighter, fluted
            c.a[:, p(x0):p(x1) if False else N, :] *= 1.0
            for (a, b) in _split_interval(p(x0), p(x1), N):
                c.a[p(top_y + 34):p(bot_y - 14), a:b, :] = np.clip(ochre * 1.07, 0, 1)
            # flutes: 4 vertical grooves across shaft
            shaft_y0, shaft_y1 = top_y + 36, bot_y - 16
            for k in range(4):
                fx = x0 + 8 + k * 9.4
                for (a, b) in _split_interval(p(fx), p(fx + 5.0), N):
                    c.a[p(shaft_y0):p(shaft_y1), a:b, :] = np.clip(ochre * 0.68, 0, 1)
                for (a, b) in _split_interval(p(fx - 2.0), p(fx), N):
                    c.a[p(shaft_y0):p(shaft_y1), a:b, :] = np.clip(ochre * 1.10, 0, 1)
            # shaft edges
            for (a, b) in _split_interval(p(x0), p(x0 + 2.2), N):
                c.a[p(shaft_y0):p(shaft_y1), a:b, :] = np.clip(ochre * 1.15, 0, 1)
            for (a, b) in _split_interval(p(x1 - 2.4), p(x1), N):
                c.a[p(shaft_y0):p(shaft_y1), a:b, :] = np.clip(ochre * 0.58, 0, 1)
            # ---------- capital (cream order capital with volutes)
            cap_y0, cap_y1 = top_y, top_y + 38
            for (a, b) in _split_interval(p(x0 - 5), p(x1 + 5), N):
                c.a[p(cap_y0 + 8):p(cap_y1), a:b, :] = np.clip(cream * 0.97, 0, 1)
            # abacus slab (top)
            for (a, b) in _split_interval(p(x0 - 8), p(x1 + 8), N):
                c.a[p(cap_y0):p(cap_y0 + 10), a:b, :] = np.clip(cream * 1.04, 0, 1)
                c.a[p(cap_y0):p(cap_y0 + 2.4), a:b, :] = np.clip(cream * 1.10, 0, 1)
                c.a[p(cap_y0 + 7.6):p(cap_y0 + 10), a:b, :] = np.clip(cream * 0.62, 0, 1)
            # echinus + egg-and-dart row
            for k in range(5):
                ex = x0 - 2 + k * 10.5
                for (a, b) in _split_interval(p(ex + 1.5), p(ex + 7.5), N):
                    c.a[p(cap_y0 + 12):p(cap_y0 + 22), a:b, :] = np.clip(cream * 0.78, 0, 1)
                for (a, b) in _split_interval(p(ex + 2.6), p(ex + 6.4), N):
                    c.a[p(cap_y0 + 13.4):p(cap_y0 + 20.4), a:b, :] = np.clip(cream * 1.08, 0, 1)
            # volutes (scroll circles) at both sides
            for vx in (x0 - 2, x1 + 2):
                for rr, colf in ((6.0, 0.80), (4.2, 1.06), (2.4, 0.70)):
                    m = np.zeros((N, N), np.float32)
                    cv2.circle(m, (p(vx), p(cap_y0 + 28)), p(rr), 1.0, -1, lineType=cv2.LINE_AA)
                    c.paint(m, np.clip(cream * colf, 0, 1), 0.95)
            # capital neck + shadow below
            for (a, b) in _split_interval(p(x0 + 2), p(x1 - 2), N):
                c.a[p(cap_y0 + 26):p(cap_y0 + 36), a:b, :] = np.clip(cream * 0.86, 0, 1)
            c.mul(c.box(x0 + 2, cap_y1, x1 - 2, cap_y1 + 14, blur=4.5), 0.74)
            # base moldings (cream torus)
            for (a, b) in _split_interval(p(x0 - 5), p(x1 + 5), N):
                c.a[p(bot_y - 12):p(bot_y), a:b, :] = np.clip(cream * 1.02, 0, 1)
                c.a[p(bot_y - 12):p(bot_y - 9.4), a:b, :] = np.clip(cream * 1.10, 0, 1)
                c.a[p(bot_y - 3.4):p(bot_y), a:b, :] = np.clip(cream * 0.62, 0, 1)
            c.mul(c.box(x0 - 4, bot_y, x1 + 6, bot_y + 8, blur=3.5), 0.78)

            # ---------- window with wooden frame, 2x3 panes
            seed = 9000 + fi * 31 + bi * 17
            ww = 108.0
            wy0, wy1 = fy + 68, fy + 210
            ox0, ox1 = cx - ww / 2, cx + ww / 2
            # stone surround architrave (slightly lighter)
            c.paint(c.box(ox0 - 7, wy0 - 6, ox1 + 7, wy1 + 6, wrap=False), np.clip(ochre * 1.06, 0, 1))
            c.paint(c.box(ox0 - 7, wy0 - 6, ox1 + 7, wy0 - 3, wrap=False), np.clip(ochre * 1.14, 0, 1))
            c.paint(c.box(ox0 - 7, wy1 + 2, ox1 + 7, wy1 + 6, wrap=False), np.clip(ochre * 0.70, 0, 1))
            # opening dark
            c.paint(c.box(ox0, wy0, ox1, wy1, wrap=False), rgb(74, 52, 34))
            wood = rgb(124, 82, 46)
            fw = 8.0
            gx0, gx1, gy0, gy1 = ox0 + fw, ox1 - fw, wy0 + fw, wy1 - fw
            c.glass(gx0, gy0, gx1, gy1, rgb(152, 178, 190), rgb(78, 102, 120), refl=0.36, seed=seed,
                    warm=(0.5 - ((seed * 23) % 100) / 100.0), bright=1.02)
            cols, rows = 2, 3
            pw = (gx1 - gx0) / cols
            ph = (gy1 - gy0) / rows
            for r in range(rows):
                for col in range(cols):
                    rng = np.random.default_rng(seed * 11 + r * 3 + col * 5)
                    X0, Y0, X1, Y1 = c._slice(gx0 + col * pw, gy0 + r * ph, gx0 + (col + 1) * pw, gy0 + (r + 1) * ph)
                    sub = c.a[Y0:Y1, X0:X1]
                    sub *= (0.88 + 0.24 * rng.random())
                    # light curtains hint in some panes (lower part)
                    if (r == 2) and (rng.random() > 0.35):
                        hh = int((Y1 - Y0) * (0.45 + 0.3 * rng.random()))
                        sub[-hh:, :, :] = sub[-hh:, :, :] * 0.55 + np.array([0.83, 0.80, 0.70], np.float32) * 0.45
                        # folds
                        folds = 0.92 + 0.10 * np.sin(np.linspace(0, 6.3 * 3, X1 - X0, dtype=np.float32))[None, :, None]
                        sub[-hh:, :, :] *= folds
            reveal_inner(c, ox0, wy0, ox1, wy1, depth=8.5)
            # wooden frame + mullions
            wcol = wood
            c.paint(c.box(ox0, wy0, ox1, gy0, wrap=False), wcol)
            c.paint(c.box(ox0, gy1, ox1, wy1, wrap=False), np.clip(wcol * 0.90, 0, 1))
            c.paint(c.box(ox0, wy0, gx0, wy1, wrap=False), np.clip(wcol * 1.08, 0, 1))
            c.paint(c.box(gx1, wy0, ox1, wy1, wrap=False), np.clip(wcol * 0.82, 0, 1))
            c.paint(c.box(ox0, wy0, ox1, wy0 + 2.2, wrap=False), np.clip(wcol * 1.35, 0, 1))
            c.paint(c.box(ox0, wy1 - 2.0, ox1, wy1, wrap=False), np.clip(wcol * 0.55, 0, 1))
            bar = 7.0
            c.mul(c.box(gx0 + pw - 2, gy0, gx0 + pw + bar / 2 + 2.5, gy1, wrap=False, blur=1.8), 0.62)
            bar_vertical(c, gx0 + pw, gy0, gy1, bar, np.clip(wcol * 1.06, 0, 1), hi=1.32, lo=0.68)
            for k in (1, 2):
                c.mul(c.box(gx0, gy0 + k * ph - 2, gx1, gy0 + k * ph + bar / 2 + 2.5, wrap=False, blur=1.8), 0.62)
                bar_horizontal(c, gy0 + k * ph, gx0, gx1, bar, np.clip(wcol * 1.06, 0, 1), hi=1.32, lo=0.68)
            # ---------- sandrik (relief hood) above window
            sy0 = wy0 - 26
            # brackets / sides
            for sx in (ox0 - 12, ox1 + 2):
                c.paint(c.box(sx, sy0 + 12, sx + 10, wy0 - 4, wrap=False), np.clip(cream * 0.82, 0, 1))
                c.paint(c.box(sx, sy0 + 12, sx + 10, sy0 + 15, wrap=False), np.clip(cream * 1.05, 0, 1))
            # cornice hood
            c.paint(c.box(ox0 - 18, sy0 + 2, ox1 + 18, sy0 + 15, wrap=False), np.clip(cream * 1.0, 0, 1))
            c.paint(c.box(ox0 - 18, sy0 + 2, ox1 + 18, sy0 + 5.4, wrap=False), np.clip(cream * 1.10, 0, 1))
            c.paint(c.box(ox0 - 18, sy0 + 12, ox1 + 18, sy0 + 15, wrap=False), np.clip(cream * 0.60, 0, 1))
            # curved pediment crest
            for k in range(13):
                u = k / 12.0
                arch_h = 12.0 * np.sin(np.pi * u) ** 0.9 + 2.0
                xa = ox0 - 4 + u * (ww + 8)
                c.paint(c.box(xa - 4.5, sy0 + 2 - arch_h, xa + 4.5, sy0 + 2), np.clip(cream * (0.94 + 0.10 * np.sin(np.pi * u)), 0, 1), wrap=False)
            # crest top highlight
            for k in range(13):
                u = k / 12.0
                arch_h = 12.0 * np.sin(np.pi * u) ** 0.9 + 2.0
                xa = ox0 - 4 + u * (ww + 8)
                c.paint(c.box(xa - 4.5, sy0 + 2 - arch_h, xa + 4.5, sy0 + 3.2 - arch_h), np.clip(cream * 1.12, 0, 1), wrap=False)
            # carve dark line under crest
            c.paint(c.box(ox0 - 14, sy0 + 15, ox1 + 14, sy0 + 17.5, wrap=False), np.clip(cream * 0.55, 0, 1))
            # shadow + AO of sandrik onto window top / wall
            c.mul(c.box(ox0 - 14, sy0 + 17.5, ox1 + 14, wy0 + 10, wrap=False, blur=4.5), 0.62)
            c.mul(c.box(ox0 + 2, sy0 + 17.5, ox1 - 2, sy0 + 28, wrap=False, blur=2.5), 0.68)
            # stone sill
            c.paint(c.box(cx - 68, wy1 + 6, cx + 68, wy1 + 18, wrap=False), np.clip(cream * 1.0, 0, 1))
            c.paint(c.box(cx - 68, wy1 + 6, cx + 68, wy1 + 9, wrap=False), np.clip(cream * 1.10, 0, 1))
            c.paint(c.box(cx - 68, wy1 + 15, cx + 68, wy1 + 18, wrap=False), np.clip(cream * 0.58, 0, 1))
            c.mul(c.box(cx - 64, wy1 + 18, cx + 68, wy1 + 30, wrap=False, blur=4.5), 0.70)
    return c.finish()


# ============================================================ 4. GLASS

def make_glass():
    base = rgb(78, 136, 156)
    c = Cv(base)
    # per-floor glass gradient (periodic per floor: restarts at horizontal transom)
    ncol = fnoise(70, 400)
    ncol2 = fnoise(22, 401)
    for fi in range(FLOORS):
        fy = fi * FLOOR
        Y0, Y1 = p(fy), p(fy + FLOOR)
        h = Y1 - Y0
        t = np.linspace(0, 1, h, dtype=np.float32)[:, None, None]
        top = rgb(126, 182, 200); mid = rgb(84, 146, 168); bot = rgb(38, 84, 106)
        g = np.where(t < 0.55, top[None, None, :] * (1 - t / 0.55) + mid[None, None, :] * (t / 0.55),
                     mid[None, None, :] * (1 - (t - 0.55) / 0.45) + bot[None, None, :] * ((t - 0.55) / 0.45))
        c.a[Y0:Y1] = np.clip(g, 0, 1)
    # big sky / cloud reflection, periodic across the tile
    cl = np.clip(0.5 + 0.5 * ncol * 0.9 + 0.25 * ncol2, 0, 1)[..., None]
    sky = rgb(196, 224, 232)
    c.a = c.a * (1 - 0.30 * cl) + sky * (0.30 * cl)
    # occasional bright diagonal reflection streaks per bay
    for bi in range(BAYS):
        bx = bi * BAY
        wx0 = bx + 6
        wx1 = bx + BAY - 6
        for fi in range(FLOORS):
            fy = fi * FLOOR
            rng = np.random.default_rng(4200 + bi * 7 + fi * 13)
            X0, X1 = p(wx0), p(wx1)
            Y0, Y1 = p(fy + 10), p(fy + FLOOR - 8)
            h, w = Y1 - Y0, X1 - X0
            u = np.linspace(0, 1, w, dtype=np.float32)[None, :]
            v = np.linspace(0, 1, h, dtype=np.float32)[:, None]
            pos = 0.15 + 0.7 * rng.random()
            band = np.exp(-(((u * 0.8 + v * 0.55) - pos) / 0.12) ** 2) * (0.10 + 0.10 * rng.random())
            c.a[Y0:Y1, X0:X1] = c.a[Y0:Y1, X0:X1] * (1 - band[..., None]) + rgb(224, 240, 244) * band[..., None]

    # panel grid: aluminium mullions every 32px; panel variation
    panel_w = 32.0
    mull_w = 4.2
    trans_h = 11.0
    # panel tone variation (per bay, sub-panel, floor) + horizontal transom shadow at floor line
    for fi in range(FLOORS):
        fy = fi * FLOOR
        # spandrel band (slightly darker teal glass just below the floor transom)
        Y0, Y1 = p(fy + 5), p(fy + 34)
        t = np.linspace(0, 1, Y1 - Y0, dtype=np.float32)[:, None, None]
        c.a[Y0:Y1] = c.a[Y0:Y1] * (0.74 + 0.26 * t)
        # panel variation per 32px column between floor transom and next
        for bi in range(BAYS):
            for k in range(8):
                x0 = bi * BAY + k * panel_w
                rng = np.random.default_rng(4300 + bi * 41 + k * 7 + fi * 101)
                X0, X1 = p(x0 + mull_w / 2), p(x0 + panel_w - mull_w / 2)
                Ya, Yb = p(fy + 8), p(fy + FLOOR - 6)
                f = 0.86 + 0.28 * rng.random()
                c.a[Ya:Yb, X0:X1] *= f
                tsel = rng.random()
                if tsel > 0.66:
                    c.a[Ya:Yb, X0:X1, 0] *= 1.10; c.a[Ya:Yb, X0:X1, 2] *= 0.90
                elif tsel < 0.36:
                    c.a[Ya:Yb, X0:X1, 2] *= 1.10; c.a[Ya:Yb, X0:X1, 0] *= 0.92
                # horizontal secondary transom at mid-floor
                # (drawn later globally)

    # aluminium frequent vertical mullions every 32px
    for k in range(32):
        x = k * panel_w
        xs = x + panel_w / 2  # offset so panels centered — actually put at k*32
        xx = k * panel_w
        # shadow to right
        c.mul(c.box(xx + mull_w / 2, -2, xx + mull_w / 2 + 4.5, S + 2, wrap=True, blur=2.2), 0.74)
        # body
        c.hgrad_rect(xx - mull_w / 2, -2, xx + mull_w / 2, S + 2, rgb(170, 184, 192), rgb(218, 228, 232), wrap=True)
        c.paint(c.box(xx - mull_w / 2, -2, xx - mull_w / 2 + 1.2, S + 2), rgb(240, 246, 248), 0.95)
        c.paint(c.box(xx + mull_w / 2 - 1.2, -2, xx + mull_w / 2, S + 2), rgb(78, 94, 106), 0.95)

    # horizontal aluminium transoms: major at floor boundaries (wrap), minor at mid-floor
    for fi in range(FLOORS):
        fy = fi * FLOOR
        # AO below transom on glass
        c.mul(c.box(-2, fy + trans_h / 2, S + 2, fy + trans_h / 2 + 11, wrap=True, blur=4.5), 0.60)
        # transom body
        c.paint(c.box(-2, fy - trans_h / 2, S + 2, fy + trans_h / 2), rgb(186, 198, 205))
        c.paint(c.box(-2, fy - trans_h / 2, S + 2, fy - trans_h / 2 + 3.0), rgb(240, 246, 248))
        c.paint(c.box(-2, fy + trans_h / 2 - 3.0, S + 2, fy + trans_h / 2), rgb(62, 80, 94))
        # minor transom mid-floor
        my = fy + 132
        c.mul(c.box(-2, my + 1.5, S + 2, my + 6.0, wrap=True, blur=2.0), 0.80)
        c.paint(c.box(-2, my - 2.0, S + 2, my + 2.0), rgb(160, 176, 184))
        c.paint(c.box(-2, my - 2.0, S + 2, my - 0.8), rgb(220, 230, 234))
        c.paint(c.box(-2, my + 1.2, S + 2, my + 2.0), rgb(74, 92, 104))

    # bright copper / bronze vertical lamellas: strong at bay boundaries, narrow at mid-bay
    def lamella(xc, w):
        x0, x1 = xc - w / 2, xc + w / 2
        # AO / cast shadow to the right on glass
        c.mul(c.box(x1, -2, x1 + w * 0.9 + 5, S + 2, wrap=True, blur=max(2.5, w * 0.35)), 0.62)
        c.mul(c.box(x0 - 3, -2, x0, S + 2, wrap=True, blur=2.0), 0.82)
        # body gradient dark-left -> bright center-left -> deep right
        X0, X1 = p(x0), p(x1)
        ww = X1 - X0
        t = np.linspace(0, 1, ww, dtype=np.float32)
        cols = np.empty((ww, 3), np.float32)
        dk = rgb(104, 62, 30); md = rgb(196, 124, 60); br = rgb(246, 184, 108)
        cols[:] = md[None, :]
        m1 = t < 0.22
        cols[m1] = dk[None, :] * (1 - (t[m1] / 0.22)[:, None]) + br[None, :] * (t[m1] / 0.22)[:, None]
        m2 = (t >= 0.22) & (t < 0.5)
        cols[m2] = br[None, :] * (1 - ((t[m2] - 0.22) / 0.28)[:, None]) + md[None, :] * ((t[m2] - 0.22) / 0.28)[:, None]
        m3 = t >= 0.5
        cols[m3] = md[None, :] * (1 - ((t[m3] - 0.5) / 0.5)[:, None]) + dk[None, :] * ((t[m3] - 0.5) / 0.5)[:, None]
        # subtle vertical variation
        nz = 1.0 + 0.04 * fnoise(1.0, int(xc * 3 + 5), shape=(N, 1))[:, 0]
        for (a, b) in _split_interval(X0, X1, N):
            off = (a - (X0 % N)) % N if (X0 % N) + ww > N else a - X0
            c.a[:, a:b, :] = np.clip(cols[off:off + (b - a)][None, :, :] * nz[:, None, None], 0, 1)
        # bright specular edge
        c.paint(c.box(x0 + w * 0.20, -2, x0 + w * 0.20 + max(1.2, w * 0.08), S + 2, wrap=True), rgb(255, 226, 168), 0.85)
        c.paint(c.box(x1 - max(1.4, w * 0.07), -2, x1, S + 2, wrap=True), rgb(72, 42, 22), 0.9)

    for bi in range(BAYS):
        lamella(bi * BAY, 18.0)
        lamella(bi * BAY + BAY / 2, 10.0)
    return c.finish()


# ============================================================ 5. BRICK

def make_brick():
    mortar = rgb(206, 192, 172)
    c = Cv(mortar)
    rows, cols = 128, 64
    mx = N // cols   # 32 px at N -> 16 final
    my = N // rows   # 16 px at N -> 8 final
    jx = 4           # mortar joint px at N (2 final)
    jy = 3           # mortar joint px at N (1.5 final)
    palette = [
        (rgb(172, 90, 64), 0.24),   # terracotta
        (rgb(150, 74, 58), 0.20),
        (rgb(126, 58, 60), 0.18),   # dark pink-red
        (rgb(188, 112, 78), 0.14),  # light orange
        (rgb(138, 64, 54), 0.12),
        (rgb(104, 52, 50), 0.07),   # overburnt
        (rgb(196, 132, 98), 0.05),  # pale
    ]
    cols_arr = [p[0] for p in palette]
    probs = np.array([p[1] for p in palette]); probs /= probs.sum()
    for r in range(128):
        rng = np.random.default_rng(1000 + r)
        ids = rng.choice(len(cols_arr), size=cols, p=probs)
        off = (mx // 2) if (r % 2) else 0
        y0, y1 = r * my, (r + 1) * my
        ya = y0 + jy // 2 + 1
        yb = y1 - (jy - jy // 2)
        xidx = (np.arange(N) - off) % N
        bidx = xidx // mx
        u = xidx % mx
        cols_row = np.stack(cols_arr, 0)[ids]  # (cols,3)
        rnd = 1.0 + (rng.random(cols) - 0.5) * 0.16
        warm = (rng.random(cols) - 0.5) * 0.05
        colrow = cols_row * rnd[:, None]
        colrow[:, 0] *= 1 + warm
        colrow[:, 2] *= 1 - warm
        colpx = colrow[bidx]  # (N,3)
        face = (u >= jx // 2) & (u < mx - (jx - jx // 2))
        c.a[ya:yb, face, :] = colpx[None, face, :]
        # top highlight band on brick face
        hl_top = face & (u >= jx // 2) & (u < mx - (jx - jx // 2))
        c.a[ya:ya + 2, hl_top, :] = np.clip(colpx[None, hl_top, :] * 1.13, 0, 1)
        # left highlight edge (2 px at N)
        left_e = face & (u < jx // 2 + 2)
        c.a[ya:yb - 1, left_e, :] = np.clip(colpx[None, left_e, :] * 1.08, 0, 1)
        # bottom shaded edge
        c.a[yb - 2:yb, face, :] = np.clip(colpx[None, face, :] * 0.74, 0, 1)
        # right shaded edge
        right_e = face & (u >= mx - (jx - jx // 2) - 2)
        c.a[ya + 2:yb - 2, right_e, :] = np.clip(colpx[None, right_e, :] * 0.72, 0, 1)
    # mortar noise & shadow under each course
    gr = fnoise(1.2, 1500)
    c.a *= (1.0 + 0.035 * gr)[..., None]
    for r in range(rows):
        y1 = (r + 1) * my
        c.a[y1 - jy // 2 + 1:y1 + 1, :, :] *= 0.86
        c.a[y1 + 1:y1 + 3, :, :] *= 1.06
        y0 = r * my
        c.a[y0 + jy // 2:y0 + jy // 2 + 2, :, :] *= 0.90
    # large-scale weathering / soot mottle
    w1 = fnoise(60, 1501); w2 = fnoise(16, 1502)
    c.a *= (1.0 + 0.06 * w1 + 0.03 * w2)[..., None]
    c.a[..., 0] *= 1.0 + 0.02 * fnoise(40, 1503)

    # brick string course at floor boundaries (soldier row) + AO
    for fi in range(FLOORS):
        yb = fi * FLOOR
        c.mul(c.box(-2, yb + 6, S + 2, yb + 14, blur=4.0), 0.84)

    # tall factory windows with segmental brick arch, black steel bars
    ww = 128.0
    rise = 26.0
    win_h_side = 158.0  # from spring line to bottom
    ring_t = 24.0
    for fi in range(FLOORS):
        fy = fi * FLOOR
        for bi in range(BAYS):
            cx = bi * BAY + BAY / 2
            seed = 11000 + fi * 37 + bi * 23
            wy_top = fy + 34            # apex of arch at centre
            wy_spring = wy_top + rise    # spring line (top of vertical sides)
            wy_bot = wy_spring + win_h_side
            # arch geometry (segmental): chord half-width a = ww/2, rise
            a = ww / 2.0
            R = (a * a + rise * rise) / (2.0 * rise)
            cy_arc = wy_spring - rise + R   # center y (below spring line)
            # --- build opening mask & ring mask in local box
            bx0, bx1 = cx - a - ring_t - 6, cx + a + ring_t + 6
            by0, by1 = wy_top - ring_t - 10, wy_bot + 22
            X0, Y0, X1, Y1 = c._slice(bx0, by0, bx1, by1)
            yy = np.arange(Y0, Y1, dtype=np.float32)[:, None] / SS + 0.5 / SS
            xx = np.arange(X0, X1, dtype=np.float32)[None, :] / SS + 0.5 / SS
            dx = xx - cx
            # opening (glass) mask: below spring OR inside arc disc
            in_arc = (dx * dx + (yy - cy_arc) ** 2) <= (R * R)
            opening = ((yy >= wy_spring) & (yy <= wy_bot) & (np.abs(dx) <= a)) | (in_arc & (yy < wy_spring) & (yy >= wy_top - 0.01))
            # ring mask: outside opening, inside arc radius R+ring_t (above spring-ish) OR along top of straight sides? just arch ring
            in_outer = (dx * dx + (yy - cy_arc) ** 2) <= ((R + ring_t) ** 2)
            ring = in_outer & (~opening) & (yy <= wy_spring + 4)
            # --- paint arch ring voussoirs
            theta = np.arctan2(xx - cx, cy_arc - yy)  # 0 at top center, +-theta_max at spring
            theta_max = np.arcsin(np.clip(a / R, 0, 1))
            nv = 13
            seg = np.clip(((theta + theta_max) / (2 * theta_max) * nv).astype(np.int32), 0, nv - 1)
            rng = np.random.default_rng(seed + 3)
            vcols = []
            for k in range(nv):
                base = cols_arr[rng.choice(len(cols_arr), p=probs)] * (0.95 + 0.14 * rng.random())
                if k == nv // 2:
                    base = base * 1.10  # keystone
                vcols.append(base.astype(np.float32))
            vcols = np.array(vcols)
            ring_col = vcols[seg]
            # radial mortar joints
            frac = ((theta + theta_max) / (2 * theta_max) * nv) % 1.0
            jmask = (frac < 0.085) | (frac > 0.915)
            ring_col[jmask] = mortar * 0.92
            # radial shading in ring (light upper-left, darker lower-right)
            rad = np.sqrt(dx * dx + (yy - cy_arc) ** 2)
            rr = np.clip((rad - R) / ring_t, 0, 1)
            ring_col = ring_col * (1.06 - 0.24 * rr[..., None])
            # top highlight along outer edge
            ring_col[(rr > 0.82)] *= 1.08
            sub = c.a[Y0:Y1, X0:X1]
            sub[ring] = ring_col[ring]
            # keystone protrusion: center 1/13 segment slightly extended upward
            ks = ring & (np.abs(seg - nv // 2) <= 0) & (rr > 0.55)
            sub[ks] = np.clip(ring_col[ks] * 1.05 + 0.03, 0, 1)
            # ring outer shadow (AO above/outside arch) & contact shadow below ring
            outer_shadow = in_outer & (dx * dx + (yy - cy_arc) ** 2 > ((R + ring_t + 0) ** 2))  # none
            # cast shadow below arch onto opening handled in reveal
            # --- opening: reveal + glass + bars
            # paint opening base dark (reveal edge)
            op_cols = np.zeros((Y1 - Y0, X1 - X0, 3), np.float32)
            # distance inward from opening boundary approximation: use masks
            inner_er = opening.copy()
            # erode opening by ~7px final using shifted ANDs
            er = 7.0
            shifts_x = int(round(er * SS)); shifts_y = int(round(er * SS))
            er_m = opening.copy()
            for sh in (3, 7, 11):
                er_m &= np.roll(opening, sh, axis=1) & np.roll(opening, -sh, axis=1) & np.roll(opening, sh, axis=0) & np.roll(opening, -sh, axis=0)
            edge = opening & (~er_m)
            # glass gradient
            gy = np.clip((yy - wy_top) / max(1.0, (wy_bot - wy_top)), 0, 1)
            gtop = rgb(104, 126, 140); gbot = rgb(42, 58, 72)
            glass = gtop[None, None, :] * (1 - gy[..., None]) + gbot[None, None, :] * gy[..., None]
            # diagonal sky reflection
            u = np.clip((xx - (cx - a)) / ww, 0, 1)
            pos = 0.30 + 0.3 * np.random.default_rng(seed).random()
            band = np.exp(-(((u + 0.55 * gy) - pos) / 0.16) ** 2) * 0.26
            glass = glass + band[..., None] * (rgb(186, 208, 218)[None, None, :] - glass)
            # dirt / pane noise
            glass *= (0.94 + 0.05 * np.sin(yy * 0.21 + xx * 0.05))[..., None]
            sub[opening] = glass[opening]
            # reveal edge: top/left dark, right/bottom light
            edge_col = np.empty_like(glass)
            edge_col[:] = np.array([0.17, 0.16, 0.16], np.float32)
            # lighten bottom & right edges
            light_side = edge & (np.abs(dx) > a - 8) & (dx > 0) & (yy > wy_top)
            light_bot = edge & (yy > wy_bot - 8)
            edge_col[light_side] = np.array([0.55, 0.50, 0.44], np.float32)
            edge_col[light_bot] = np.array([0.58, 0.52, 0.46], np.float32)
            # top-left deep shadow
            deep = edge & (~light_side) & (~light_bot)
            edge_col[deep] = np.array([0.13, 0.12, 0.12], np.float32)
            sub[edge] = edge_col[edge]
            # black steel glazing bars: 3 cols x 5 rows
            steel = rgb(36, 40, 46)
            gx0, gx1 = cx - a + 7.5, cx + a - 7.5
            gy0, gy1 = wy_spring - 2.0, wy_bot - 7.5
            barm = np.zeros_like(opening)
            vbars = [gx0 + k * (gx1 - gx0) / 3.0 for k in (1, 2)]
            # center mullion slightly thicker
            for k, xv in enumerate(vbars):
                wv = 3.6 if k == 0 else 4.6
                barm |= opening & (np.abs(xx - xv) <= wv / 2)
            hbars = [gy0 + k * (gy1 - gy0) / 5.0 for k in (1, 2, 3, 4)]
            for yh in hbars:
                barm |= opening & (np.abs(yy - yh) <= 1.9)
            # vertical bars extend slightly into arch (clip by opening already)
            # specular thin highlight on left of bars
            hl = opening & (np.abs(xx - (vbars[0] - 1.4)) <= 0.7)
            sub[barm] = steel
            sub[hl] = np.clip(steel * 2.0 + 0.06, 0, 1)
            # subtle shadow cast by bars to right/bottom on glass
            bshift = opening & (~barm) & ((np.abs(xx - vbars[0] - 3.0) <= 1.2) | (np.abs(xx - vbars[1] - 3.4) <= 1.4))
            sub[bshift] *= 0.72
            # per pane variation (3x5)
            for ri in range(5):
                for ci in range(3):
                    rng = np.random.default_rng(seed * 57 + ri * 7 + ci * 13)
                    px0 = gx0 + ci * (gx1 - gx0) / 3.0 + 2.0
                    px1 = gx0 + (ci + 1) * (gx1 - gx0) / 3.0 - 2.0
                    py0 = gy0 + ri * (gy1 - gy0) / 5.0 + 2.0
                    py1 = gy0 + (ri + 1) * (gy1 - gy0) / 5.0 - 2.0
                    pm = opening & (xx >= px0) & (xx <= px1) & (yy >= py0) & (yy <= py1)
                    f = 0.86 + 0.26 * rng.random()
                    sub[pm] *= f
                    if rng.random() > 0.62:
                        sub[pm, 0] *= 1.12; sub[pm, 2] *= 0.9
            # --- brick sill (rowlock) under window
            sx0, sx1 = cx - a - 8, cx + a + 8
            sy0, sy1 = wy_bot, wy_bot + 15
            c.paint(c.box(sx0 + 2, sy1, sx1 + 3, sy1 + 15, wrap=False, blur=5.0), C('#40342c'), 0.42)
            c.mul(c.box(sx0 + 1, sy1, sx1 + 3, sy1 + 16, wrap=False, blur=5.0), 0.72)
            c.paint(c.box(sx0, sy0 + 2, sx1, sy1), rgb(178, 98, 72))
            c.paint(c.box(sx0, sy0 + 2, sx1, sy0 + 5), rgb(206, 126, 94))
            c.paint(c.box(sx0, sy1 - 3, sx1, sy1), rgb(112, 58, 46))
            # vertical joints on sill bricks
            for k in range(1, 8):
                xj = sx0 + k * (sx1 - sx0) / 8.0
                c.paint(c.box(xj - 1, sy0 + 2, xj + 1, sy1), rgb(190, 176, 156), 0.8)
            c.paint(c.box(sx0, sy0, sx1, sy0 + 2.4), rgb(206, 190, 168))
            # AO under arch ring sides / around opening
            ao_ring = ring & (rr > 0.9)
            sub[ao_ring] *= 0.9
            # soft shadow of ring onto wall above (outside)
    return c.finish(floor=0.105)


# ============================================================ 6. ULK

def make_ulk():
    panel = rgb(204, 212, 216)
    c = Cv(panel)
    base_wall(c, panel, 600, grain=0.020, mott=0.035, mott_sigma=60, warm_cool=0.012)
    # light panel fine horizontal brushing
    br = fnoise(1.0, 605, sigma_y=14.0)
    c.a *= (1.0 + 0.02 * br)[..., None]

    pier_w = 44.0
    for fi in range(FLOORS):
        fy = fi * FLOOR
        for bi in range(BAYS):
            bx = bi * BAY
            cx = bx + BAY / 2
            seed = 13000 + fi * 31 + bi * 17
            # ribbon band region: between rim panels
            ry0, ry1 = fy + 56, fy + 196
            rxx0, rxx1 = bx + pier_w, bx + BAY
            # panel joints on light panels above/below ribbon (horizontal seams)
            c.paint(c.box(rxx0, fy + 24, rxx1, fy + 26), np.clip(panel * 0.74, 0, 1), 0.8)
            c.paint(c.box(rxx0, fy + 26, rxx1, fy + 27.5), np.clip(panel * 1.06, 0, 1), 0.8)
            # --- spandrel face shading: slightly darker toward bottom / below floor line
            # ribbon opening base dark & glass
            c.paint(c.box(rxx0, ry0, rxx1, ry1), rgb(30, 44, 58))
            c.glass(rxx0, ry0, rxx1, ry1, rgb(76, 102, 124), rgb(26, 42, 58), refl=0.30, seed=seed,
                    warm=(0.5 - ((seed * 31) % 100) / 100.0), bright=0.98)
            # horizontal ribbon sky streaks + per-pane variation (panes 10 x 2)
            cols, rows = 10, 2
            pw = (rxx1 - rxx0) / cols
            ph = (ry1 - ry0) / rows
            for r in range(rows):
                for col in range(cols):
                    rng = np.random.default_rng(seed * 13 + r * 5 + col * 7)
                    X0, Y0, X1, Y1 = c._slice(rxx0 + col * pw + 2, ry0 + r * ph + 2, rxx0 + (col + 1) * pw - 2, ry0 + (r + 1) * ph - 2)
                    sub = c.a[Y0:Y1, X0:X1]
                    sub *= (0.86 + 0.28 * rng.random())
                    t = rng.random()
                    if t > 0.64:
                        sub[..., 0] *= 1.08; sub[..., 2] *= 0.93
                    elif t < 0.34:
                        sub[..., 2] *= 1.10; sub[..., 0] *= 0.92
                    if r == 0 and rng.random() > 0.5:
                        sub[: (Y1 - Y0) // 2, :, :] += 0.05
            # glass internal horizontal reflection band
            c.paint(c.box(rxx0, ry0 + 36, rxx1, ry0 + 46), rgb(170, 198, 216), 0.11)
            # top/left inner shadow of ribbon
            reveal_inner(c, rxx0, ry0, rxx1, ry1, depth=11.0)
            # strong top shadow from panel overhang
            c.mul(c.box(rxx0, ry0, rxx1, ry0 + 14, blur=5.0, wrap=False), 0.62)
            # steel narrow mullions every 21.2 px
            nm = 10
            for k in range(nm + 1):
                xm = rxx0 + k * (rxx1 - rxx0) / nm
                wm = 4.2 if k not in (0, nm) else 5.0
                # shadow
                c.mul(c.box(xm + wm / 2, ry0, xm + wm / 2 + 3.0, ry1, wrap=False, blur=1.4), 0.66)
                bar_vertical(c, xm, ry0, ry1, wm, rgb(150, 164, 174), hi=1.35, lo=0.52)
            # horizontal transoms
            for yy in (ry0 + 3, ry0 + ph, ry1 - 3):
                hh = 4.2 if yy != ry0 + ph else 3.6
                c.mul(c.box(rxx0, yy + hh / 2, rxx1, yy + hh / 2 + 2.6, wrap=False, blur=1.4), 0.70)
                bar_horizontal(c, yy, rxx0, rxx1, hh, rgb(150, 164, 174), hi=1.35, lo=0.52)
            # AO under ribbon on lower light panel
            c.mul(c.box(rxx0, ry1 + 1, rxx1, ry1 + 14, wrap=False, blur=5.0), 0.70)
            c.paint(c.box(rxx0, ry1, rxx1, ry1 + 2.4), np.clip(panel * 1.08, 0, 1), 0.9)

        # ----- big vertical pier at bay boundaries (x = bi*BAY + 0..44)
        for bi in range(BAYS):
            x0 = bi * BAY
            x1 = x0 + pier_w
            # shadow/AO to the right on ribbon & panels
            c.mul(c.box(x1, fy, x1 + 12, fy + FLOOR, wrap=True, blur=5.0), 0.62)
            # subtle shadow left
            c.mul(c.box(x0 - 3, fy, x0, fy + FLOOR, wrap=True, blur=2.0), 0.85)
        # floor seam on panels: AO under floor boundary
        c.mul(c.box(-2, fy + 1, S + 2, fy + 12, wrap=True, blur=5.0), 0.78)
        c.paint(c.box(-2, fy - 1.2, S + 2, fy + 1.2), np.clip(panel * 0.62, 0, 1))
        c.paint(c.box(-2, fy + 1.2, S + 2, fy + 2.6), np.clip(panel * 1.08, 0, 1), 0.9)

    # draw piers fully (on top) for crisp vertical continuity
    for bi in range(BAYS):
        x0 = bi * BAY
        x1 = x0 + pier_w
        # pier body gradient: light left edge -> mid -> shadow right
        X0, X1 = p(x0), p(x1)
        ww = X1 - X0
        t = np.linspace(0, 1, ww, dtype=np.float32)[None, :, None]
        c0 = np.clip(panel * 1.04, 0, 1); c1 = np.clip(rgb(172, 184, 192), 0, 1); c2 = np.clip(rgb(96, 110, 122), 0, 1)
        grad = np.where(t < 0.45, c0[None, None, :] * (1 - t / 0.45) + c1[None, None, :] * (t / 0.45),
                        c1[None, None, :] * (1 - (t - 0.45) / 0.55) + c2[None, None, :] * ((t - 0.45) / 0.55))
        grad = np.broadcast_to(grad, (N, ww, 3)).copy()
        grad *= (1.0 + 0.025 * fnoise(1.5, 700 + bi, shape=(N, ww))[..., None])
        for (a, b) in _split_interval(X0, X1, N):
            off = (a - X0) % N
            c.a[:, a:b, :] = np.clip(grad[:, off:off + (b - a), :], 0, 1)
        # left bright bevel and right dark edge
        c.paint(c.box(x0, -2, x0 + 3.0, S + 2, wrap=True), rgb(240, 245, 248))
        c.paint(c.box(x0 + 3.0, -2, x0 + 6.0, S + 2, wrap=True), np.clip(panel * 1.06, 0, 1))
        c.paint(c.box(x1 - 4.0, -2, x1, S + 2, wrap=True), rgb(70, 84, 96))
        # horizontal panel joints on pier at floor lines
        for fi in range(FLOORS):
            fy = fi * FLOOR
            c.paint(c.box(x0 + 1, fy - 1.6, x1, fy + 1.6, wrap=True), np.clip(rgb(70, 84, 96), 0, 1), 0.9)
            c.paint(c.box(x0 + 1, fy + 1.6, x1 - 1, fy + 3.2, wrap=True), rgb(226, 234, 238), 0.8)
    return c.finish(floor=0.10)


# ============================================================ 7. ZINC

def make_zinc():
    base = C('#96a5b0')
    c = Cv(base)
    # large patina / metal tone variation
    n1 = fnoise(110, 700); n2 = fnoise(28, 701); n3 = fnoise(4, 702, sigma_y=70)
    c.a *= (1.0 + 0.055 * n1 + 0.03 * n2 + 0.025 * n3)[..., None]
    c.a[..., 2] *= 1.0 + 0.02 * fnoise(50, 703)
    # chalky white oxide blooms
    bl = np.clip(n1 * 0.8 + 0.4 * n2 - 0.55, 0, 2.0)
    c.a += (bl * 0.10)[..., None] * (np.array([0.88, 0.93, 0.96], np.float32) - c.a)
    # fine spangle grain + small patina speckle
    c.a *= (1.0 + 0.022 * fnoise(1.0, 704) + 0.026 * fnoise(7.0, 706) + 0.018 * fnoise(2.0, 707))[..., None]
    c.a += 0.012 * np.clip(fnoise(1.2, 705) - 1.2, 0, 2)[..., None]
    c.a += (np.clip(fnoise(0.9, 708) - 1.05, 0, 2) * 0.11)[..., None] * (rgb(232, 239, 243)[None, None, :] - c.a)

    seams = 16
    pw = S / seams  # 64 px (~0.6 m at 10m tile)
    npan = np.random.default_rng(710)
    factors = [1.03, 0.96, 1.05, 0.94, 1.0, 1.04, 0.95, 1.02, 0.93, 1.04, 0.97, 1.06, 0.95, 1.0, 1.02, 0.94]
    warm = [0.02, -0.015, 0.025, -0.02, 0.0, 0.02, -0.01, 0.015, -0.02, 0.02, -0.01, 0.03, -0.015, 0.0, 0.02, -0.02]
    for j in range(seams):
        x0 = j * pw
        X0, X1 = p(x0), p(x0 + pw)
        w = X1 - X0
        t = np.linspace(0, 1, w, dtype=np.float32)[None, :, None]
        # panel convexity: slightly lighter just right of seam, falling to the right
        grad = (1.045 - 0.075 * t)
        col = base * factors[j] * grad
        col[:, :, 0] *= 1 + warm[j]; col[:, :, 2] *= 1 - warm[j]
        c.a[:, X0:X1, :] = np.clip(col * (1.0 + 0.04 * fnoise(20, 720 + j, shape=(N, 1))[..., None]) *
                                   (1.0 + 0.03 * n2[:, X0:X1, None]), 0, 1)
        # horizontal cross seams (staggered per panel)
        ys = [(j * 173 + 90) % S, (j * 173 + 90 + 512) % S]
        for y0 in ys:
            xa, xb = x0 + 2.0, x0 + pw - 3.0
            c.mul(c.box(xa, y0 + 1.4, xb, y0 + 6.0, wrap=False, blur=2.2), 0.80)
            c.paint(c.box(xa, y0 - 1.2, xb, y0 + 1.2), np.clip(base * 0.52, 0, 1))
            c.paint(c.box(xa, y0 + 1.2, xb, y0 + 2.6), np.clip(base * 1.10, 0, 1), 0.9)

    # vertical standing seams
    for j in range(seams):
        xs = j * pw
        # soft AO on both sides of the fold
        c.mul(c.box(xs - 9, -2, xs - 1, S + 2, wrap=True, blur=4.0), 0.84)
        c.mul(c.box(xs + 2, -2, xs + 11, S + 2, wrap=True, blur=4.5), 0.80)
        # fold body: dark slope left, bright cap right
        c.paint(c.box(xs - 4.2, -2, xs - 0.8, S + 2, wrap=True), np.clip(base * 0.52, 0, 1))
        c.paint(c.box(xs - 0.8, -2, xs + 3.2, S + 2, wrap=True), np.clip(base * 1.38, 0, 1))
        c.paint(c.box(xs + 0.6, -2, xs + 2.2, S + 2, wrap=True), np.clip(base * 1.62, 0, 1), 0.95)
        c.paint(c.box(xs + 3.2, -2, xs + 4.6, S + 2, wrap=True), np.clip(base * 0.68, 0, 1))
        # occasional fastener/clip marks along the seam
        for k in range(4):
            yy = (j * 97 + k * 256 + 40) % S
            c.paint(c.box(xs - 2.4, yy, xs + 2.6, yy + 5.0, wrap=True), np.clip(base * 1.55, 0, 1), 0.55)
            c.paint(c.box(xs - 2.4, yy + 5.0, xs + 2.6, yy + 7.0, wrap=True), np.clip(base * 0.55, 0, 1), 0.5)
    return c.finish()


# ============================================================ 8. VERDIGRIS

def make_verdigris():
    base = C('#6d9d90')
    c = Cv(base)
    # rich patina noise
    n1 = fnoise(95, 800); n2 = fnoise(24, 801); n3 = fnoise(5, 802, sigma_y=80)
    c.a *= (1.0 + 0.06 * n1 + 0.04 * n2 + 0.035 * n3)[..., None]
    c.a *= (1.0 + 0.024 * fnoise(1.0, 803))[..., None]

    seams = 16
    pw = S / seams
    palette = [
        (109, 157, 144), (139, 184, 168), (86, 137, 130), (122, 165, 146),
        (155, 190, 170), (95, 143, 134), (130, 170, 150), (78, 124, 120),
        (116, 160, 140), (150, 186, 160), (90, 134, 126), (134, 172, 148),
        (104, 150, 140), (164, 194, 174), (88, 132, 124), (120, 162, 146),
    ]
    for j in range(seams):
        x0 = j * pw
        X0, X1 = p(x0), p(x0 + pw)
        w = X1 - X0
        t = np.linspace(0, 1, w, dtype=np.float32)[None, :, None]
        col = rgb(*palette[j]) * (1.05 - 0.085 * t)
        c.a[:, X0:X1, :] = np.clip(col, 0, 1)
    # large oxidised patches: chalky mint deposits & deep teal blooms (periodic, over panels)
    chalk = np.clip((n1 * 0.85 + n2 * 0.5 - 0.35), 0, 2.0)
    c.a += (chalk * 0.16)[..., None] * (rgb(196, 220, 206)[None, None, :] - c.a)
    deep = np.clip((-n1 * 0.8 - n2 * 0.5 - 0.30), 0, 2.0)
    c.a += (deep * 0.20)[..., None] * (rgb(54, 98, 96)[None, None, :] - c.a)
    # warm oxide hints in a few patches
    warm = np.clip(fnoise(55, 806) * 0.8 - 0.55, 0, 1.5)
    c.a += (warm * 0.12)[..., None] * (rgb(152, 150, 104)[None, None, :] - c.a)
    # vertical run-off streaks + fine mineral mottling and chalk speckles
    c.a *= (1.0 + 0.055 * fnoise(4.0, 807, sigma_y=110.0))[..., None]
    c.a *= (1.0 + 0.036 * fnoise(8.0, 808) + 0.022 * fnoise(2.2, 809))[..., None]
    c.a += (np.clip(fnoise(1.3, 810) - 0.75, 0, 2.2) * 0.15)[..., None] * (rgb(214, 232, 220)[None, None, :] - c.a)
    c.a += (np.clip(fnoise(0.8, 811) - 1.3, 0, 2.2) * 0.12)[..., None] * (rgb(36, 78, 78)[None, None, :] - c.a)

    # horizontal cross seams staggered
    for j in range(seams):
        x0 = j * pw
        ys = [(j * 197 + 60) % S, (j * 197 + 60 + 512) % S]
        for y0 in ys:
            xa, xb = x0 + 2.0, x0 + pw - 3.0
            c.mul(c.box(xa, y0 + 1.6, xb, y0 + 7.0, wrap=False, blur=2.4), 0.76)
            c.paint(c.box(xa, y0 - 1.4, xb, y0 + 1.4), np.clip(rgb(*palette[j]) * 0.48, 0, 1))
            c.paint(c.box(xa, y0 + 1.4, xb, y0 + 3.0), np.clip(rgb(*palette[j]) * 1.32 + 0.05, 0, 1), 0.9)
            # chalky crust line along seam
            c.paint(c.box(xa, y0 + 3.0, xb, y0 + 5.2), rgb(188, 212, 198), 0.35)
    # standing seams
    for j in range(seams):
        xs = j * pw
        c.mul(c.box(xs - 9, -2, xs - 1, S + 2, wrap=True, blur=4.0), 0.82)
        c.mul(c.box(xs + 2, -2, xs + 11, S + 2, wrap=True, blur=4.5), 0.78)
        c.paint(c.box(xs - 4.2, -2, xs - 0.8, S + 2, wrap=True), rgb(40, 76, 76))
        c.paint(c.box(xs - 0.8, -2, xs + 3.0, S + 2, wrap=True), rgb(178, 208, 196))
        c.paint(c.box(xs + 0.5, -2, xs + 2.0, S + 2, wrap=True), rgb(222, 238, 226), 0.95)
        c.paint(c.box(xs + 3.0, -2, xs + 4.6, S + 2, wrap=True), rgb(58, 102, 98))
        for k in range(4):
            yy = (j * 83 + k * 256 + 30) % S
            c.paint(c.box(xs - 2.4, yy, xs + 2.6, yy + 5.0, wrap=True), rgb(210, 228, 216), 0.5)
    return c.finish()


# ============================================================ 9. GRAVEL

def make_gravel():
    base = rgb(228, 225, 216)
    c = Cv(base)
    # large light slabs: 4 rows x 4 slabs (staggered half-slab on odd rows), subtle linen-grey tone differences
    slab = 256.0
    slab_cols = [
        [rgb(231, 228, 220), rgb(218, 215, 207), rgb(235, 232, 225), rgb(222, 220, 212)],
        [rgb(223, 221, 213), rgb(234, 231, 223), rgb(216, 214, 206), rgb(230, 227, 218)],
    ]
    for r in range(4):
        y0, y1 = r * slab, (r + 1) * slab
        off = slab / 2 if (r % 2) else 0.0
        for k in range(4):
            x0 = k * slab + off
            X0, X1 = p(x0), p(x0 + slab)
            Y0, Y1 = p(y0), p(y1)
            col = slab_cols[r % 2][k].copy()
            for (a, b) in _split_interval(X0, X1, N):
                c.a[Y0:Y1, a:b, :] = col[None, None, :]
    # gentle slab-scale mottling (kept quiet so gravel grain stays the main texture)
    c.a *= (1.0 + 0.016 * fnoise(90, 900) + 0.008 * fnoise(28, 901))[..., None]
    c.a[..., 0] *= 1.0 + 0.010 * fnoise(60, 902)
    c.a[..., 2] *= 1.0 - 0.008 * fnoise(60, 903)

    # recessed joints: crisp dark groove + light lower lip + soft upper shadow; edges slightly broken by gravel noise
    groove = np.zeros((N, N), np.float32)
    hl = np.zeros((N, N), np.float32)
    sh = np.zeros((N, N), np.float32)
    gw = 2.1
    for r in range(4):
        y = r * slab
        groove = np.maximum(groove, c.box(-2, y - gw, S + 2, y + gw))
        hl = np.maximum(hl, c.box(-2, y + gw, S + 2, y + gw + 2.0))
        sh = np.maximum(sh, c.box(-2, y - gw - 7.0, S + 2, y - gw))
    for r in range(4):
        y0 = r * slab
        off = slab / 2 if (r % 2) else 0.0
        for k in range(4):
            x = k * slab + off
            groove = np.maximum(groove, c.box(x - gw, y0, x + gw, y0 + slab, wrap=True))
            hl = np.maximum(hl, c.box(x + gw, y0, x + gw + 2.0, y0 + slab, wrap=True))
            sh = np.maximum(sh, c.box(x - gw - 7.0, y0, x - gw, y0 + slab, wrap=True))
    jn = fnoise(1.6, 905)
    groove_e = np.clip(groove * 1.25 + 0.35 * jn, 0, 1)
    groove_e = np.clip((groove_e - 0.5) * 5.0, 0, 1).astype(np.float32)
    sh = blur_wrap(sh, 2.6)
    hl_b = blur_wrap(hl, 0.9)
    groove_col = rgb(150, 146, 136)
    c.a = c.a * (1 - 0.86 * groove_e[..., None]) + groove_col * (0.86 * groove_e[..., None])
    c.a += (hl_b * 0.11)[..., None] * (np.array([1.0, 1.0, 0.99], np.float32) - c.a)
    c.mul(sh, 0.86)

    # ---- fine matte gravel: dense micro-grain + small pebbles + occasional larger light/dark stones
    rng = np.random.default_rng(910)
    # 1) per-pixel micro grain at N (becomes 0.5 px matte grain after Lanczos downsample)
    w1 = rng.standard_normal((N, N)).astype(np.float32)
    w2 = rng.standard_normal((N, N)).astype(np.float32)
    w3 = rng.standard_normal((N, N)).astype(np.float32)
    c.a *= (1.0 + 0.030 * w1)[..., None]                  # matte luminance grain
    light = np.clip(w2 - 0.35, 0, 3.0) * 0.085
    dark = np.clip(-w3 - 0.55, 0, 3.0) * 0.060
    c.a += light[..., None] * (rgb(252, 250, 243)[None, None, :] - c.a)
    c.a -= dark[..., None] * 0.55
    # 2) discrete tiny pebbles 1-2.5 px (periodic, wrap-safe): thresholded fine noise
    d1 = fnoise(0.55, 912)
    d2 = fnoise(0.95, 913)
    d3 = fnoise(1.7, 914)
    pl = np.clip(d1 - 0.95, 0, 2.5) * 0.17 + np.clip(d2 - 1.30, 0, 2.5) * 0.21 + np.clip(d3 - 1.85, 0, 2.5) * 0.20
    pd = np.clip(-d1 - 1.05, 0, 2.5) * 0.14 + np.clip(-d2 - 1.40, 0, 2.5) * 0.17 + np.clip(-d3 - 1.90, 0, 2.5) * 0.16
    c.a += pl[..., None] * (rgb(253, 252, 246)[None, None, :] - c.a)
    c.a -= pd[..., None] * 0.55
    # warm sand grains
    warm = np.clip(fnoise(1.5, 915) - 1.35, 0, 2.0) * 0.16
    c.a += warm[..., None] * (rgb(206, 192, 168)[None, None, :] - c.a)
    # 3) linen-like very soft directional weave hint (extremely subtle)
    c.a *= (1.0 + 0.010 * fnoise(1.0, 916, sigma_y=9.0) + 0.008 * fnoise(9.0, 917, sigma_y=1.0))[..., None]
    # gravel accumulation along joints (slightly rougher + darker halo)
    acc = blur_wrap(groove_e, 2.4)
    c.mul(np.clip(acc, 0, 1), 0.94)
    return c.finish()


MAKERS = {
    'arcade': make_arcade, 'tower': make_tower, 'palace': make_palace, 'glass': make_glass,
    'brick': make_brick, 'ulk': make_ulk, 'zinc': make_zinc, 'verdigris': make_verdigris,
    'gravel': make_gravel,
}

SPEC = {
    'arcade': {'kind': 'facade', 'bays': 4, 'floors': 4, 'side_m': 14},
    'tower': {'kind': 'facade', 'bays': 4, 'floors': 4, 'side_m': 14},
    'palace': {'kind': 'facade', 'bays': 4, 'floors': 4, 'side_m': 14},
    'glass': {'kind': 'facade', 'bays': 4, 'floors': 4, 'side_m': 14},
    'brick': {'kind': 'facade', 'bays': 4, 'floors': 4, 'side_m': 14},
    'ulk': {'kind': 'facade', 'bays': 4, 'floors': 4, 'side_m': 14},
    'zinc': {'kind': 'roof', 'seams': 16, 'side_m': 10},
    'verdigris': {'kind': 'roof', 'seams': 16, 'side_m': 10},
    'gravel': {'kind': 'roof', 'slabs': 16, 'side_m': 10},
}


def save_material(name):
    img = MAKERS[name]()
    os.makedirs(OUT_DIR, exist_ok=True)
    out = os.path.join(OUT_DIR, f'{name}.webp')
    img.save(out, 'WEBP', quality=93, method=6)
    return out, img


def make_contact_sheet(path, cell=396):
    gap = 6
    total = cell * 3 + gap * 2
    sheet = Image.new('RGB', (total, total), (248, 247, 244))
    try:
        font = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial Bold.ttf', 16)
    except Exception:
        try:
            font = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf', 16)
        except Exception:
            font = ImageFont.load_default()
    for k, name in enumerate(ORDER):
        im = Image.open(os.path.join(OUT_DIR, f'{name}.webp')).convert('RGB').resize((cell, cell), Image.LANCZOS)
        r, cidx = divmod(k, 3)
        x = cidx * (cell + gap)
        y = r * (cell + gap)
        sheet.paste(im, (x, y))
        # small label chip in the top-left corner
        chip = Image.new('RGBA', (118, 26), (0, 0, 0, 0))
        dr = ImageDraw.Draw(chip)
        dr.rounded_rectangle((0, 0, 116, 25), radius=5, fill=(16, 20, 26, 175))
        dr.text((9, 4), name, fill=(255, 255, 255, 240), font=font)
        sheet.paste(chip, (x + 7, y + 7), chip)
    sheet.save(path, 'JPEG', quality=91)


def main():
    names = sys.argv[1:] or ORDER
    if names == ['--sheet']:
        names = []
    for nm in names:
        out, img = save_material(nm)
        print('saved', nm, img.size, f'{os.path.getsize(out)/1024:.0f} KB', flush=True)
    sheet_path = os.path.join(STUDIO, 'materials.jpg')
    make_contact_sheet(sheet_path)
    meta = {
        'generator': 'navigator/tools/materials/generate_materials.py',
        'size': S, 'supersample': SS, 'order': ORDER,
        'facades': sorted(FACADES), 'roofs': sorted(ROOFS), 'spec': SPEC,
        'contact_sheet': '.studio/atlas/materials.jpg',
        'files': {n: f'navigator/public/materials/{n}.webp' for n in ORDER},
    }
    json.dump(meta, open(os.path.join(STUDIO, 'materials_meta.json'), 'w'), ensure_ascii=False, indent=1)
    print('contact sheet ->', sheet_path)


if __name__ == '__main__':
    main()
