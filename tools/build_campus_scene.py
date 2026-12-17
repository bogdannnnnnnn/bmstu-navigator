#!/usr/bin/env python3
"""Сборка public/data/campus-scene.json — готовые данные для 3D-миниатюры кампуса (three.js).

Вход:
  public/data/osm-context.json  (вода, набережные, мосты, дороги, парки, контекстные здания)
  public/data/site-layout.json  (v2, корпуса кампуса в метрах)
  public/atlas/shapes.json      (силуэты этажей — для сверки аспектов, см. docs/SITE_DATA.md)
Координаты — проекция layout.md Astra: x восток, y юг, метры.

Выход: public/data/campus-scene.json (schema navigator.campus-scene/1) ≤ 400 КБ.
Только стандартная библиотека Python 3.9. Детерминированно (фиксированный seed).

Запуск: python3 tools/build_campus_scene.py [--out PATH]
"""
from __future__ import annotations

import argparse
import json
import math
import random
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OSM_CONTEXT = ROOT / "public" / "data" / "osm-context.json"
SITE_LAYOUT = ROOT / "public" / "data" / "site-layout.json"
SHAPES = ROOT / "public" / "atlas" / "shapes.json"
OUT = ROOT / "public" / "data" / "campus-scene.json"

SEED = 20261216
RIVER_WIDTH = 38.0
RIVER_HALF = RIVER_WIDTH / 2.0
RIVER_EXTEND = 550.0
RIVER_STEP = 24.0
RIVER_BOUND = 1800.0

ATTRIBUTION = "© OpenStreetMap contributors"
LICENSE = "ODbL 1.0"
LICENSE_URL = "https://opendatacommons.org/licenses/odbl/1-0/"
COPYRIGHT_URL = "https://www.openstreetmap.org/copyright"

TREE_MIN = 180
TREE_MAX = 320


# ---------------------------------------------------------------------------
# геометрия
# ---------------------------------------------------------------------------

def dist(a, b):
    return math.hypot(a[0] - b[0], a[1] - b[1])


def dist_point_segment(p, a, b):
    ax, ay = a
    bx, by = b
    dx, dy = bx - ax, by - ay
    L = dx * dx + dy * dy
    if L <= 1e-12:
        return math.hypot(p[0] - ax, p[1] - ay)
    t = max(0.0, min(1.0, ((p[0] - ax) * dx + (p[1] - ay) * dy) / L))
    return math.hypot(p[0] - (ax + t * dx), p[1] - (ay + t * dy))


def dist_polyline(p, pts):
    best = 1e18
    for i in range(len(pts) - 1):
        d = dist_point_segment(p, pts[i], pts[i + 1])
        if d < best:
            best = d
    return best


def point_in_ring(p, ring):
    x, y = p
    inside = False
    n = len(ring)
    j = n - 1
    for i in range(n):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if ((yi > y) != (yj > y)) and (x < (xj - xi) * (y - yi) / (yj - yi + 1e-30) + xi):
            inside = not inside
        j = i
    return inside


def ring_area(r):
    return abs(sum(r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1] for i in range(len(r) - 1)) / 2.0)


def ring_centroid(r):
    return [sum(p[0] for p in r[:-1]) / (len(r) - 1), sum(p[1] for p in r[:-1]) / (len(r) - 1)]


def ring_bbox(r):
    xs = [p[0] for p in r]
    ys = [p[1] for p in r]
    return (min(xs), min(ys), max(xs), max(ys))


def dist_point_bbox(p, bb):
    x0, y0, x1, y1 = bb
    dx = max(x0 - p[0], 0.0, p[0] - x1)
    dy = max(y0 - p[1], 0.0, p[1] - y1)
    return math.hypot(dx, dy)


def dist_point_ring_edge(p, ring):
    best = 1e18
    n = len(ring)
    for i in range(n - 1):
        d = dist_point_segment(p, ring[i], ring[i + 1])
        if d < best:
            best = d
    return best


def round_pt(p):
    return [round(p[0], 1) + 0.0, round(p[1], 1) + 0.0]


def r1(v):
    v = round(v, 1) + 0.0
    return 0.0 if v == 0 else v


def polyline_length(pts):
    return sum(dist(pts[i], pts[i + 1]) for i in range(len(pts) - 1))


# ---------------------------------------------------------------------------
# ось реки: сглаживание Catmull-Rom + продление по касательной
# ---------------------------------------------------------------------------

def catmull_rom_dense(ctrl, sub=10):
    n = len(ctrl)
    ext = [ctrl[0]] + list(ctrl) + [ctrl[-1]]
    out = []
    for i in range(1, len(ext) - 2):
        p0, p1, p2, p3 = ext[i - 1], ext[i], ext[i + 1], ext[i + 2]
        for k in range(sub):
            t = k / float(sub)
            t2 = t * t
            t3 = t2 * t
            x = 0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3)
            y = 0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3)
            out.append((x, y))
    out.append(tuple(ctrl[-1]))
    return out


def resample_polyline(pts, step, start=0.0):
    """Равномерная выборка по длине дуги; возвращает [(x,y)] (первая/последняя не обязательно)."""
    total = polyline_length(pts)
    if total <= 0:
        return []
    res = []
    s = start
    seg_i = 0
    acc = 0.0
    while s <= total:
        while seg_i < len(pts) - 2:
            seg_len = dist(pts[seg_i], pts[seg_i + 1])
            if acc + seg_len >= s - 1e-9:
                break
            acc += seg_len
            seg_i += 1
        seg_len = dist(pts[seg_i], pts[seg_i + 1])
        if seg_len <= 1e-9:
            break
        t = (s - acc) / seg_len
        t = max(0.0, min(1.0, t))
        res.append((pts[seg_i][0] + (pts[seg_i + 1][0] - pts[seg_i][0]) * t,
                    pts[seg_i][1] + (pts[seg_i + 1][1] - pts[seg_i][1]) * t))
        s += step
    return res


def sample_axis_with_tangents(pts, step, start=4.0):
    """Выборка точек с единичными касательными по длине дуги."""
    total = polyline_length(pts)
    res = []
    s = start
    while s <= total:
        # найти сегмент и точку
        acc = 0.0
        for i in range(len(pts) - 1):
            seg_len = dist(pts[i], pts[i + 1])
            if acc + seg_len >= s - 1e-9:
                t = (s - acc) / seg_len if seg_len > 1e-12 else 0.0
                px = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t
                py = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t
                # касательная: разность соседних точек выборки исходной ломаной
                a = pts[max(0, i - 1)]
                b = pts[min(len(pts) - 1, i + 2)]
                tx, ty = b[0] - a[0], b[1] - a[1]
                L = math.hypot(tx, ty) or 1.0
                res.append(((px, py), (tx / L, ty / L)))
                break
            acc += seg_len
        s += step
    return res


def build_river_axis(raw_pts):
    dense = catmull_rom_dense(raw_pts, sub=10)
    smooth = resample_polyline(dense, RIVER_STEP, start=0.0)
    # гарантируем точные концы исходной оси
    if not smooth:
        smooth = [tuple(p) for p in raw_pts]
    else:
        smooth = [tuple(raw_pts[0])] + smooth[1:] if dist(smooth[0], raw_pts[0]) < RIVER_STEP else [tuple(raw_pts[0])] + smooth
        if dist(smooth[-1], raw_pts[-1]) > 0.5:
            smooth.append(tuple(raw_pts[-1]))
        else:
            smooth[-1] = tuple(raw_pts[-1])
    # касательные на концах (по нескольким точкам для устойчивости)
    k = min(3, len(smooth) - 1)
    d0x, d0y = smooth[0][0] - smooth[k][0], smooth[0][1] - smooth[k][1]
    L0 = math.hypot(d0x, d0y) or 1.0
    d0 = (d0x / L0, d0y / L0)
    d1x, d1y = smooth[-1][0] - smooth[-1 - k][0], smooth[-1][1] - smooth[-1 - k][1]
    L1 = math.hypot(d1x, d1y) or 1.0
    d1 = (d1x / L1, d1y / L1)
    ext_start = []
    d = RIVER_STEP
    while d < RIVER_EXTEND:
        ext_start.append((smooth[0][0] + d0[0] * d, smooth[0][1] + d0[1] * d))
        d += RIVER_STEP
    ext_start.reverse()
    ext_end = []
    d = RIVER_STEP
    while d < RIVER_EXTEND:
        ext_end.append((smooth[-1][0] + d1[0] * d, smooth[-1][1] + d1[1] * d))
        d += RIVER_STEP
    full = ext_start + smooth + ext_end
    return full, smooth, d0, d1


# ---------------------------------------------------------------------------
# мосты
# ---------------------------------------------------------------------------

def nearest_on_polyline(p, pts):
    best = None
    best_d = 1e18
    best_tan = (1.0, 0.0)
    for i in range(len(pts) - 1):
        a = pts[i]
        b = pts[i + 1]
        dx, dy = b[0] - a[0], b[1] - a[1]
        L2 = dx * dx + dy * dy
        if L2 <= 1e-12:
            continue
        t = max(0.0, min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2))
        q = (a[0] + dx * t, a[1] + dy * t)
        dd = dist(p, q)
        if dd < best_d:
            best_d = dd
            best = q
            L = math.sqrt(L2)
            best_tan = (dx / L, dy / L)
    return best, best_d, best_tan


def build_bridges(osm):
    """Ровно 2 моста через Яузу: Госпитальный (авто) и пешеходный у УЛК."""
    river_pts = [tuple(p) for p in osm["water"]["river"]["points"]]
    # Госпитальный мост: площадной контур w160151800 в osm-context.bridges
    gpol = None
    for b in osm.get("bridges", []):
        if b.get("name") == "Госпитальный мост" and len(b["points"]) >= 4:
            gpol = b["points"]
            break
    if gpol is None:
        gpol = [[433.0, -408.0], [470.0, -371.0], [470.0, -367.0], [429.0, -406.0]]
    center = ring_centroid(gpol)
    c, _, tan = nearest_on_polyline(center, river_pts)
    # нормаль к касательной реки — направление оси моста
    nx, ny = -tan[1], tan[0]
    # выберем знак нормали по направлению от центра к дальней вершине контура? не важно для bankLeft/Right
    half = RIVER_HALF + 7.0
    b1 = [c[0] - nx * half, c[1] - ny * half]
    b2 = [c[0] + nx * half, c[1] + ny * half]
    road_bridge = {
        "name": "Госпитальный мост",
        "kind": "road",
        "points": [round_pt(b1), round_pt(b2)],
        "deckWidth": 13,
        "bankLeft": round_pt(b1),
        "bankRight": round_pt(b2),
    }
    # Пешеходный переход у УЛК: участок из osm-context.water.bridges
    fpts = None
    for b in osm["water"].get("bridges", []):
        if b.get("name") == "Пешеходный переход у УЛК":
            fpts = b["points"]
            break
    if not fpts or len(fpts) < 2:
        fpts = [[564.8, -612.3], [600.0, -604.2]]
    p0 = fpts[0]
    p1 = fpts[-1]
    dx, dy = p1[0] - p0[0], p1[1] - p0[1]
    L = math.hypot(dx, dy) or 1.0
    ux, uy = dx / L, dy / L
    f0 = [p0[0] - ux * 7.0, p0[1] - uy * 7.0]
    f1 = [p1[0] + ux * 7.0, p1[1] + uy * 7.0]
    foot_bridge = {
        "name": "Пешеходный переход у УЛК",
        "kind": "foot",
        "points": [round_pt(f0), round_pt(f1)],
        "deckWidth": 5.5,
        "bankLeft": round_pt(f0),
        "bankRight": round_pt(f1),
    }
    return [road_bridge, foot_bridge]


# ---------------------------------------------------------------------------
# деревья
# ---------------------------------------------------------------------------

class TreePlanter:
    def __init__(self, buildings_bboxes, water_rings, major_lines, river_axis, bridges):
        self.bboxes = buildings_bboxes
        self.water_rings = water_rings
        self.major_lines = major_lines
        self.river_axis = river_axis
        self.bridges = bridges
        self.trees = []
        self.categories = {}

    def min_building_dist(self, p):
        return min(dist_point_bbox(p, bb) for bb in self.bboxes) if self.bboxes else 1e9

    def min_major_dist(self, p):
        return min(dist_polyline(p, ln) for ln in self.major_lines) if self.major_lines else 1e9

    def river_dist(self, p):
        return dist_polyline(p, self.river_axis)

    def in_water_poly(self, p):
        for ring in self.water_rings:
            if point_in_ring(p, ring):
                return True
            # небольшой зазор от кромки пруда
            if dist_point_ring_edge(p, ring) < 1.5:
                return True
        return False

    def min_tree_dist(self, p):
        if not self.trees:
            return 1e9
        return min(math.hypot(p[0] - t["x"], p[1] - t["y"]) for t in self.trees)

    def can_plant(self, p, road_offset_ok=False, min_tree=4.0, bridge_clear=0.0):
        # внутренние допуски чуть строже требований, чтобы округление до 0.1 м не нарушило порог
        if self.min_building_dist(p) <= 3.25:
            return False
        if self.river_dist(p) <= RIVER_HALF + 4.25:
            return False
        if self.in_water_poly(p):
            return False
        if self.min_major_dist(p) <= 7.2:
            return False
        if bridge_clear > 0:
            for br in self.bridges:
                if dist_polyline(p, br["points"]) < bridge_clear:
                    return False
        if self.min_tree_dist(p) < min_tree:
            return False
        return True

    def plant(self, p, category, rng, radius_range=(3.8, 7.0)):
        if category not in self.categories:
            self.categories[category] = 0
        x = r1(p[0])
        y = r1(p[1])
        r = r1(rng.uniform(radius_range[0], radius_range[1]))
        r = max(3.5, min(7.5, r))
        tone = "abc"[rng.randrange(3)]
        # ещё раз проверим на округлённых координатах
        q = (x, y)
        if self.min_building_dist(q) <= 3.0 or self.river_dist(q) <= RIVER_HALF + 4.0 or self.in_water_poly(q) or self.min_major_dist(q) <= 7.0:
            return False
        if self.min_tree_dist(q) < 3.5:
            return False
        self.trees.append({"x": x, "y": y, "r": r, "tone": tone})
        self.categories[category] += 1
        return True


def offset_point(p, tangent, dist_off):
    nx, ny = -tangent[1], tangent[0]
    return (p[0] + nx * dist_off, p[1] + ny * dist_off)


def plant_road_alleys(planter, major_roads, rng):
    """Аллеи вдоль 2-й Бауманской улицы: 7–8 м от оси, шаг 11–14 м, пропуски у перекрёстков/зданий."""
    bauman = [r for r in major_roads if "2-я бауманская" in (r.get("name") or "").lower()]
    other = [r for r in major_roads if "2-я бауманская" not in (r.get("name") or "").lower()]
    placed = 0
    for road in bauman:
        pts = [tuple(p) for p in road["points"]]
        samples = sample_axis_with_tangents(pts, step=12.5, start=4.0)
        for p, tan in samples:
            for side in (-1.0, 1.0):
                off = 7.8
                cand = offset_point(p, tan, side * off)
                # пропуск у перекрёстков: близко к другой major-дороге
                if other and min(dist_polyline(cand, [tuple(q) for q in r["points"]]) for r in other) < 11.0:
                    continue
                if planter.can_plant(cand, min_tree=4.0):
                    if planter.plant(cand, "alleysRoad", rng, radius_range=(4.0, 6.2)):
                        placed += 1
    return placed


def plant_water_alleys(planter, smooth_axis, bridges, rng):
    """Аллеи вдоль Яузы: half + 8–10 м, шаг 14–18 м, пропуски у мостов ±14 м."""
    samples = sample_axis_with_tangents(smooth_axis, step=16.0, start=5.0)
    placed = 0
    for p, tan in samples:
        if not (-60.0 <= p[0] <= 520.0 and -560.0 <= p[1] <= 260.0):
            continue
        for side in (-1.0, 1.0):
            off = RIVER_HALF + 9.0  # 28 м от оси
            cand = offset_point(p, tan, side * off)
            if planter.can_plant(cand, min_tree=5.0, bridge_clear=14.0):
                if planter.plant(cand, "alleysWater", rng, radius_range=(4.2, 6.4)):
                    placed += 1
    return placed


def random_point_in_poly(rng, ring, bbox, tries=60, margin=2.0):
    for _ in range(tries):
        x = rng.uniform(bbox[0] + margin, bbox[2] - margin)
        y = rng.uniform(bbox[1] + margin, bbox[3] - margin)
        if point_in_ring((x, y), ring) and dist_point_ring_edge((x, y), ring) >= margin:
            return (x, y)
    return None


def plant_park_group(planter, ring, kind, cap, rng, category, min_tree_spacing, square=False):
    bbox = ring_bbox(ring)
    if bbox[2] - bbox[0] < 4 or bbox[3] - bbox[1] < 4:
        return 0
    placed = 0
    attempts = 0
    max_attempts = max(60, cap * 70)
    while placed < cap and attempts < max_attempts:
        attempts += 1
        center = random_point_in_poly(rng, ring, bbox, tries=25, margin=3.0)
        if center is None:
            break
        group_size = 2 if square else rng.randint(2, 6)
        if square:
            group_size = 2
        group_placed = 0
        for _ in range(group_size):
            if placed + group_placed >= cap:
                break
            ang = rng.uniform(0, 2 * math.pi)
            rad = rng.uniform(0.0, 8.5 if kind == "forest" else 10.5)
            cand = (center[0] + math.cos(ang) * rad, center[1] + math.sin(ang) * rad)
            if not point_in_ring(cand, ring):
                continue
            if square:
                ok = planter.can_plant(cand, min_tree=5.0)
            else:
                ok = planter.can_plant(cand, min_tree=min_tree_spacing)
            if ok and planter.plant(cand, category, rng, radius_range=(4.4, 7.3) if kind == "forest" else (3.8, 6.8)):
                placed += 1
                group_placed += 1
    return placed


def plant_parks(planter, parks, site_buildings, rng):
    center_ref = (100.0, -150.0)
    # ориентиры 45 и 47
    b45 = next((b for b in site_buildings if b["atlasId"] == 45), None)
    b47 = next((b for b in site_buildings if b["atlasId"] == 47), None)
    refs = [b["center"] for b in (b45, b47) if b]
    eligible = []
    square_parks = []
    for p in parks:
        kind = p["kind"]
        if kind not in ("forest", "park", "garden", "grass"):
            continue
        ring = [tuple(q) for q in p["poly"]]
        c = ring_centroid([list(q) for q in ring] + [list(ring[0])] if ring[0] != ring[-1] else [list(q) for q in ring])
        # ring уже замкнут (первая==последняя) в osm-context
        area = ring_area([list(q) for q in ring])
        if area < 60:
            continue
        dref = min(dist(c, ref) for ref in refs) if refs else 1e9
        d600 = dist(c, center_ref)
        if dref < 125.0:
            square_parks.append((p, ring, area, kind))
            continue
        if d600 > 600.0:
            continue
        eligible.append((p, ring, area, kind))

    # C. парки/скверы: группы 2–6, лесопарк плотнее
    for p, ring, area, kind in eligible:
        if kind == "forest":
            cap = min(48, max(3, int(round(area / 140.0))))
            spacing = 5.2
        else:
            cap = min(18, max(2, int(round(area / 120.0))))
            spacing = 7.0
        plant_park_group(planter, ring, kind, cap, rng, "parks", spacing)

    # D. сквер у Конгресс-холла / Квантум Парка: 6–10 деревьев
    target_square = 8
    placed_sq = 0
    square_parks.sort(key=lambda t: -t[2])
    per = max(2, target_square // max(1, len(square_parks)))
    for p, ring, area, kind in square_parks:
        if placed_sq >= target_square:
            break
        want = min(per, target_square - placed_sq)
        before = planter.categories.get("square", 0)
        plant_park_group(planter, ring, kind, want, rng, "square", 6.0, square=True)
        placed_sq += planter.categories.get("square", 0) - before


# ---------------------------------------------------------------------------
# сверка силуэтов (shapes.json ↔ OSM-контур)
# ---------------------------------------------------------------------------

def convex_hull(points):
    pts = sorted(set((round(p[0], 4), round(p[1], 4)) for p in points))
    if len(pts) <= 2:
        return pts

    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

    lower = []
    for p in pts:
        while len(lower) >= 2 and cross(lower[-2], lower[-1], p) <= 0:
            lower.pop()
        lower.append(p)
    upper = []
    for p in reversed(pts):
        while len(upper) >= 2 and cross(upper[-2], upper[-1], p) <= 0:
            upper.pop()
        upper.append(p)
    return lower[:-1] + upper[:-1]


def min_area_rect(points):
    """Ориентированный bbox минимальной площади. Возвращает (long_side, short_side, angle_deg)."""
    hull = convex_hull(points)
    if len(hull) < 2:
        return 0.0, 0.0, 0.0
    best_area = 1e30
    best = (0.0, 0.0, 0.0)
    m = len(hull)
    for i in range(m):
        a = hull[i]
        b = hull[(i + 1) % m]
        ex, ey = b[0] - a[0], b[1] - a[1]
        L = math.hypot(ex, ey)
        if L <= 1e-9:
            continue
        ux, uy = ex / L, ey / L
        vx, vy = -uy, ux
        proj_u = [p[0] * ux + p[1] * uy for p in hull]
        proj_v = [p[0] * vx + p[1] * vy for p in hull]
        w = max(proj_u) - min(proj_u)
        h = max(proj_v) - min(proj_v)
        area = w * h
        if area < best_area:
            best_area = area
            ang = math.degrees(math.atan2(uy, ux))
            best = (max(w, h), min(w, h), ang)
    return best


def building_points(b):
    pts = [tuple(p) for p in b.get("outer", [])]
    for part in b.get("parts", []):
        pts.extend(tuple(p) for p in part.get("outer", []))
    return pts


def silhouette_report(site, shapes):
    rows = []
    for b in site["buildings"]:
        aid = b["atlasId"]
        sh = shapes.get(str(aid))
        if not sh:
            rows.append({"id": aid, "missingShape": True})
            continue
        pts = building_points(b)
        long_s, short_s, angle = min_area_rect(pts)
        area = ring_area(b["outer"])
        sw, shh = sh["w"], sh["h"]
        shape_aspect = sw / float(shh)
        shape_long = max(shape_aspect, 1.0 / shape_aspect)
        osm_aspect = long_s / short_s if short_s > 0 else 0.0
        dev = abs(shape_long - osm_aspect) / osm_aspect * 100.0 if osm_aspect > 0 else 0.0
        rows.append({
            "id": aid,
            "name": b.get("name") or "",
            "bbox": (round(long_s, 1), round(short_s, 1)),
            "angle": round(angle, 1),
            "shapeW": sw,
            "shapeH": shh,
            "shapeAspect": shape_aspect,
            "shapeLong": shape_long,
            "osmAspect": osm_aspect,
            "deviation": dev,
            "flag": dev > 25.0,
            "contourSource": b.get("contourSource"),
        })
    return rows


# ---------------------------------------------------------------------------
# main
# ---------------------------------------------------------------------------

def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out", default=str(OUT))
    ap.add_argument("--quiet-silhouette", action="store_true")
    args = ap.parse_args()

    osm = json.loads(OSM_CONTEXT.read_text(encoding="utf-8"))
    site = json.loads(SITE_LAYOUT.read_text(encoding="utf-8"))
    shapes = json.loads(SHAPES.read_text(encoding="utf-8")) if SHAPES.exists() else {}

    rng = random.Random(SEED)

    # --- река ---
    raw_axis = [tuple(p) for p in osm["water"]["river"]["points"]]
    full_axis, smooth_axis, _, _ = build_river_axis(raw_axis)
    axis_out = [round_pt(p) for p in full_axis]
    # убрать возможные дубли подряд
    clean_axis = []
    for p in axis_out:
        if not clean_axis or clean_axis[-1] != p:
            clean_axis.append(p)
    axis_out = clean_axis
    axis_len = round(polyline_length(axis_out), 1)

    # --- вода / набережные ---
    water_polygons = osm["water"].get("polygons", [])
    embankments = osm["water"].get("embankments", [])

    # --- мосты (ровно 2) ---
    bridges = build_bridges(osm)

    # --- дороги (как в osm-context; minor не прореживаем — файл компактный) ---
    roads = {
        "major": osm["roads"]["major"],
        "minor": osm["roads"]["minor"],
        "rail": osm["roads"]["rail"],
    }
    # --- парки ---
    parks = [{"kind": p["kind"], "poly": p["poly"]} for p in osm["parks"] if p.get("kind") in ("forest", "park", "garden", "grass", "pitch", "playground")]

    # --- барьеры для деревьев ---
    bboxes = []
    for b in site["buildings"]:
        for ring in [b["outer"]] + [pt["outer"] for pt in b.get("parts", [])]:
            bboxes.append(ring_bbox(ring))
    for b in osm["buildings"]:
        bboxes.append(ring_bbox(b["poly"]))
    water_rings = [[tuple(p) for p in ring] for ring in water_polygons]
    major_lines = [[tuple(p) for p in r["points"]] for r in roads["major"]]

    planter = TreePlanter(bboxes, water_rings, major_lines, [tuple(p) for p in axis_out], bridges)
    road_alleys = plant_road_alleys(planter, roads["major"], rng)
    water_alleys = plant_water_alleys(planter, smooth_axis, bridges, rng)
    plant_parks(planter, osm["parks"], site["buildings"], rng)

    trees = planter.trees
    # --- строгая проверка (как в отчёте) ---
    assert TREE_MIN <= len(trees) <= TREE_MAX, f"trees count {len(trees)} вне {TREE_MIN}..{TREE_MAX}"
    ax_pts = [tuple(p) for p in axis_out]
    min_b = 1e9
    min_river = 1e9
    min_major = 1e9
    min_pair = 1e9
    for i, t in enumerate(trees):
        p = (t["x"], t["y"])
        assert 3.5 <= t["r"] <= 7.5 and t["tone"] in ("a", "b", "c")
        db = min(dist_point_bbox(p, bb) for bb in bboxes)
        min_b = min(min_b, db)
        assert db > 3.0, (i, p, db)
        dr = dist_polyline(p, ax_pts)
        min_river = min(min_river, dr)
        assert dr > RIVER_HALF + 4.0, (i, p, dr)
        for ring in water_rings:
            assert not point_in_ring(p, ring), (i, p)
        dm = min(dist_polyline(p, ln) for ln in major_lines)
        min_major = min(min_major, dm)
        assert dm > 7.0, (i, p, dm)
        for j in range(i + 1, len(trees)):
            d = math.hypot(t["x"] - trees[j]["x"], t["y"] - trees[j]["y"])
            min_pair = min(min_pair, d)
            assert d >= 3.0, (i, j, d)

    # границы ±1100 (кроме оси реки — ей можно до ±1800)
    def check_bounds(pts, limit=1100.0, what=""):
        for p in pts:
            assert abs(p[0]) <= limit and abs(p[1]) <= limit, (what, p)

    check_bounds(axis_out, RIVER_BOUND, "river")
    for p in water_polygons:
        check_bounds(p, 1100.0, "water")
    for e in embankments:
        check_bounds(e["points"], 1100.0, "emb")
    for br in bridges:
        check_bounds(br["points"], 1100.0, "bridge")
    for k in ("major", "minor", "rail"):
        for r in roads[k]:
            check_bounds(r["points"], 1100.0, "road")
    for p in parks:
        check_bounds(p["poly"], 1100.0, "park")
    for t in trees:
        check_bounds([(t["x"], t["y"])], 1100.0, "tree")

    # статистика деревьев
    tones = {"a": 0, "b": 0, "c": 0}
    for t in trees:
        tones[t["tone"]] += 1
    tree_stats = {
        "total": len(trees),
        "alleysRoad": planter.categories.get("alleysRoad", 0),
        "alleysWater": planter.categories.get("alleysWater", 0),
        "parks": planter.categories.get("parks", 0),
        "square": planter.categories.get("square", 0),
        "tones": tones,
        "minBuildingBBoxDist": round(min_b, 2),
        "minRiverAxisDist": round(min_river, 2),
        "minMajorRoadDist": round(min_major, 2),
        "minPairDist": round(min_pair, 2),
    }

    scene = {
        "schema": "navigator.campus-scene/1",
        "attribution": ATTRIBUTION,
        "license": LICENSE,
        "licenseUrl": LICENSE_URL,
        "copyrightUrl": COPYRIGHT_URL,
        "river": {"name": osm["water"].get("riverName") or osm["water"]["river"]["name"], "width": RIVER_WIDTH, "axis": axis_out},
        "waterPolygons": water_polygons,
        "embankments": embankments,
        "bridges": bridges,
        "roads": roads,
        "parks": parks,
        "squares": [],
        "trees": trees,
        "stats": {
            "riverAxisPoints": len(axis_out),
            "riverAxisLengthM": axis_len,
            "waterPolygons": len(water_polygons),
            "embankments": len(embankments),
            "bridges": len(bridges),
            "roadsMajor": len(roads["major"]),
            "roadsMinor": len(roads["minor"]),
            "roadsRail": len(roads["rail"]),
            "parks": len(parks),
            "squares": 0,
            "trees": tree_stats,
        },
    }

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(scene, ensure_ascii=False, separators=(",", ":"))
    out_path.write_text(text, encoding="utf-8")

    print(f"campus-scene.json: {out_path.stat().st_size} bytes")
    print(f"  river: {len(axis_out)} pts, {axis_len} m (исходная ось {len(raw_axis)} pts + продление ~{int(RIVER_EXTEND)} м с концов)")
    print(f"  bridges: {[(b['name'], b['kind'], b['deckWidth'], len(b['points'])) for b in bridges]}")
    print(f"  waterPolygons {len(water_polygons)}, embankments {len(embankments)}, parks {len(parks)}")
    print(f"  roads: major {len(roads['major'])}, minor {len(roads['minor'])}, rail {len(roads['rail'])}")
    print(f"  trees: total {len(trees)} | road {tree_stats['alleysRoad']}, water {tree_stats['alleysWater']}, parks {tree_stats['parks']}, square {tree_stats['square']} | tones {tones}")
    print(f"  tree assert: min bbox dist {tree_stats['minBuildingBBoxDist']} (>3), min river dist {tree_stats['minRiverAxisDist']} (>{RIVER_HALF + 4}), min major dist {tree_stats['minMajorRoadDist']} (>7), min pair {tree_stats['minPairDist']} (>=3)")
    for t in trees[:0]:
        pass

    if shapes:
        rows = silhouette_report(site, shapes)
        flagged = [r for r in rows if r.get("flag")]
        if not args.quiet_silhouette:
            print(f"  silhouettes: {len(rows)} ids, расхождение >25%: {len(flagged)}")
            for r in rows:
                if r.get("flag"):
                    print(f"    id {r['id']}: shapes {r['shapeW']}x{r['shapeH']} aspect {r['shapeLong']:.2f} vs OSM {r['osmAspect']:.2f} ({r['bbox'][0]}x{r['bbox'][1]} м) -> {r['deviation']:.1f}%")
    print("  OK (все assert-проверки пройдены)")


if __name__ == "__main__":
    main()
