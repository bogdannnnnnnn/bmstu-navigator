#!/usr/bin/env python3
"""Оверлеи слоя `access` для контроля геометрии (Astra).

Выходы по умолчанию в `.studio/qa/navigator/p2/access/`:
  control_outside.png  — контрольный рисунок на геометрии: КПП, улица, двор,
                         тамбуры дверей, тоннель/арка, выходы (основной);
  north_overlay.png    — слой access на исходной северной схеме north.png (uv);
  scheme_on_world.png  — north.png, пересчитанная в метры улицы, поверх
                         контуров корпусов и street.json;
  portal_approach.png  — крупно: выход из Портала по нормали фасада на
                         тротуар и далее к j:0:0332 без пересечения фасада и 21.

Источники: navigator/public/network/access.json, street.json, tower.json,
navigator/public/data/site-layout.json, .studio/nav-ref/p2/north.png,
.studio/nav-ref/osm.json (© OpenStreetMap contributors, ODbL 1.0).

Запуск (системный python3 с matplotlib):
  python3 navigator/tools/network/access/render_overlay.py
"""
from __future__ import annotations

import json
import math
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from matplotlib.lines import Line2D
from matplotlib.patches import Polygon as MPoly

ROOT = Path(__file__).resolve().parents[4]
ACCESS_PATH = ROOT / "navigator" / "public" / "network" / "access.json"
STREET_PATH = ROOT / "navigator" / "public" / "network" / "street.json"
TOWER_PATH = ROOT / "navigator" / "public" / "network" / "tower.json"
SITE_PATH = ROOT / "navigator" / "public" / "data" / "site-layout.json"
OSM_PATH = ROOT / ".studio" / "nav-ref" / "osm.json"
NORTH_PATH = ROOT / ".studio" / "nav-ref" / "p2" / "north.png"
OUT_DIR = ROOT / ".studio" / "qa" / "navigator" / "p2" / "access"

LAT0, LON0, KX, KY = 55.766, 37.685, 62770.0, 111320.0
DEN = 0.353 ** 2 + 0.936 ** 2

C_YARD = "#255ff5"
C_OUT = "#1a9641"
C_EXIT = "#d9480f"
C_GATE = "#c92a2a"
C_JOINT = "#152037"
C_POI = "#7048e8"


def uv(u, v):
    up = u / 4.0 - 143.0
    vp = v / 4.0 - 155.0
    return ((0.353 * up + 0.936 * vp) / DEN, (-0.936 * up + 0.353 * vp) / DEN)


def xy_to_uv(x, y):
    return (4.0 * (143.0 + 0.353 * x - 0.936 * y), 4.0 * (155.0 + 0.936 * x + 0.353 * y))


def project(lat, lon):
    return ((lon - LON0) * KX, (LAT0 - lat) * KY)


class Scene:
    def __init__(self):
        self.access = json.loads(ACCESS_PATH.read_text(encoding="utf-8"))
        self.street = json.loads(STREET_PATH.read_text(encoding="utf-8"))
        self.tower = json.loads(TOWER_PATH.read_text(encoding="utf-8"))
        self.site = json.loads(SITE_PATH.read_text(encoding="utf-8"))
        self.osm = json.loads(OSM_PATH.read_text(encoding="utf-8"))
        self.anodes = {n["id"]: n for n in self.access["nodes"]}
        self.snodes = {n["id"]: n for n in self.street["nodes"]}
        self.sedges = self.street["edges"]
        els = self.osm["elements"]
        self.onodes = {e["id"]: e for e in els if e["type"] == "node"}
        self.oways = {e["id"]: e for e in els if e["type"] == "way"}
        self.P = {nid: project(n["lat"], n["lon"]) for nid, n in self.onodes.items()}

    def coord(self, nid):
        if nid in self.anodes:
            return tuple(self.anodes[nid]["point"])
        if nid in self.snodes:
            return tuple(self.snodes[nid]["point"])
        return None

    def access_polyline(self, e):
        pts = [self.coord(e["a"])] + [tuple(p) for p in e.get("via", [])] + [self.coord(e["b"])]
        return [p for p in pts if p is not None]

    def osm_way_pts(self, wid):
        w = self.oways.get(wid)
        if not w:
            return []
        return [self.P[n] for n in w["nodes"] if n in self.onodes]


def ring_list(b):
    rings = []
    if isinstance(b.get("outer"), list) and b["outer"] and isinstance(b["outer"][0], (list, tuple)):
        rings.append(b["outer"])
    for part in b.get("parts") or []:
        if isinstance(part, dict) and part.get("outer"):
            rings.append(part["outer"])
    return [r for r in rings if len(r) >= 3]


def in_view(p, xlim, ylim):
    return xlim[0] <= p[0] <= xlim[1] and ylim[0] <= p[1] <= ylim[1]


def draw_street_network(ax, sc, color="#8a97a8", lw=1.0, alpha=0.9, zorder=3, xlim=None, ylim=None):
    for e in sc.sedges:
        a, b = sc.snodes[e["a"]]["point"], sc.snodes[e["b"]]["point"]
        pts = [a] + e.get("via", []) + [b]
        if xlim and not any(in_view(p, xlim, ylim) for p in pts):
            continue
        ax.plot([p[0] for p in pts], [p[1] for p in pts], color=color, lw=lw, alpha=alpha,
                zorder=zorder, solid_capstyle="round")
    for nid, n in sc.snodes.items():
        if n["kind"] == "junction" and (not xlim or in_view(n["point"], xlim, ylim)):
            ax.plot(n["point"][0], n["point"][1], "o", ms=2.4, color=color, zorder=zorder + 0.1, alpha=alpha)


def draw_site_buildings(ax, sc, alpha=0.85, labels=True, zorder=2, xlim=None, ylim=None, only=None):
    for b in sc.site["buildings"]:
        if only is not None and b["atlasId"] not in only:
            continue
        for ring in ring_list(b):
            ax.add_patch(MPoly(ring, closed=True, facecolor="#efe7da", edgecolor="#8b7a62",
                               lw=0.9, alpha=alpha, zorder=zorder))
        c = b["center"]
        if labels and (not xlim or in_view(c, xlim, ylim)):
            ax.text(c[0], c[1], str(b["atlasId"]), fontsize=8, ha="center", va="center",
                    color="#6b4a24", weight="bold", zorder=zorder + 0.1)


def draw_access_world(ax, sc, labels=True, small=False, zorder=10):
    """Рёбра и узлы access в метрах улицы."""
    for e in sc.access["edges"]:
        if e["kind"] in ("exit", "guide"):
            continue
        pts = sc.access_polyline(e)
        if len(pts) < 2:
            continue
        yard = e.get("zone") == "yard"
        col = C_YARD if yard else C_OUT
        ax.plot([p[0] for p in pts], [p[1] for p in pts], color="white",
                lw=(4.2 if yard else 4.6) if not small else 3.0,
                zorder=zorder, solid_capstyle="round", solid_joinstyle="round", alpha=0.95)
        ax.plot([p[0] for p in pts], [p[1] for p in pts], color=col,
                lw=(2.4 if yard else 2.6) if not small else 1.8,
                zorder=zorder + 0.1, solid_capstyle="round", solid_joinstyle="round",
                linestyle="-" if yard else (0, (5, 1.6)))
        if e["kind"] == "street" and e.get("via") and not yard and not small:
            for p in e["via"]:
                ax.plot(p[0], p[1], "o", ms=2.8, mfc="white", mec=col, mew=1.1, zorder=zorder + 0.2)
    for n in sc.access["nodes"]:
        nid, p = n["id"], n["point"]
        if n.get("gate"):
            ax.plot(p[0], p[1], "D", ms=11 if not small else 8, mfc=C_GATE, mec="white", mew=1.8, zorder=zorder + 1)
        elif n["kind"] == "entrance" or nid.startswith("yard:"):
            ax.plot(p[0], p[1], "s", ms=8 if not small else 6, mfc=C_POI, mec="white", mew=1.4, zorder=zorder + 1)
        elif n["kind"] == "poi":
            ax.plot(p[0], p[1], "*", ms=14 if not small else 10, mfc="#f59f00", mec="#7a3e00", mew=0.9,
                    zorder=zorder + 1)
        else:
            ax.plot(p[0], p[1], "o", ms=3.2 if not small else 2.2, mfc="#2b3a55", mec="white", mew=0.5,
                    zorder=zorder + 1)
    if not labels or small:
        return
    # Подписи в координатах данных (чтобы не вылезать за поля и не накладываться).
    labels_spec = [
        ("gate:1", "КПП №1\n2-я Бауманская, сев. часть · от метро", (-63, -119), "left", C_GATE, True),
        ("gate:2", "КПП №2\n2-я Бауманская, юж. часть · Бригадирский / Квантум Парк", (-108, 63), "left", C_GATE, True),
        ("gate:portal", "Портал\nЛефортовская наб. · Яуза", (60, 46), "left", C_GATE, True),
        ("poi:0:fountain", "Фонтан (531,297)", (-120, -31), "left", "#7a3e00", False),
        ("poi:0:monument", "Памятник (530,356)", (-104, -4), "left", "#7a3e00", False),
        ("yard:right", "yard:right → e:62:right\nправый вход со двора · южное крыло", (-149, 12), "left", C_POI, False),
        ("yard:left", "yard:left → e:62:left\nлевый вход со двора · северное крыло", (-92, -72), "left", C_POI, False),
        ("yard:north", "yard:north · арка 610,570\n→ e:109:yard (табличка «Э10», guide)", (-2, -50), "left", C_POI, False),
        ("j:0:acc-tunnel-n", "тоннель 544,420→570", (-64, -24), "right", C_YARD, False),
    ]
    for nid, txt, xytext, ha, col, bold in labels_spec:
        p = sc.anodes[nid]["point"]
        ax.annotate(txt, p, xytext=xytext, textcoords="data", fontsize=7.8, ha=ha, va="center",
                    color=col, weight="bold" if bold else "normal", zorder=zorder + 3,
                    bbox=dict(boxstyle="round,pad=0.24", fc="white", ec=col, lw=0.75, alpha=0.95),
                    arrowprops=dict(arrowstyle="-", color=col, lw=0.8, shrinkA=2, shrinkB=3))
    # подписи служебных точек
    for nid, txt, off, ha in [
        ("j:0:acc-tunnel-s", "544,570", (7, 5), "left"),
        ("j:0:acc-yard-r1", "440,397", (-6, 3), "right"),
        ("j:0:acc-yard-r2", "440,450", (-6, 1), "right"),
        ("j:0:acc-yard-l1", "652,397", (6, 3), "left"),
        ("j:0:acc-yard-l2", "652,450", (6, 1), "left"),
    ]:
        p = sc.anodes[nid]["point"]
        ax.annotate(txt, p, xytext=off, textcoords="offset points", fontsize=6.8, color="#39465e",
                    ha=ha, zorder=zorder + 2)
    # exit / guide — подписи со стрелками в данных координатах
    exits_spec = [
        ("yard:right", "exit → e:62:right\n(южное крыло)", (-104, 36), "left"),
        ("yard:left", "exit → e:62:left\n(северное крыло)", (6, -78), "left"),
        ("yard:north", "guide → e:109:yard\nдверь северного крыла, табличка «Э10»", (46, -92), "left"),
        ("gate:portal", "exit → e:75:main\n«Портал · вестибюль высотки» (1 этаж)\n"
                        "патч label + удаление gap e:75:main↔b:19", (14, 66), "left"),
    ]
    for nid, txt, xytext, ha in exits_spec:
        p = sc.anodes[nid]["point"]
        ax.annotate(txt, p, xytext=xytext, textcoords="data", fontsize=7.5, ha=ha, va="center",
                    color=C_EXIT, zorder=zorder + 4,
                    bbox=dict(boxstyle="round,pad=0.24", fc="#fff7ed", ec=C_EXIT, lw=0.7, alpha=0.96),
                    arrowprops=dict(arrowstyle="->", color=C_EXIT, lw=1.0, shrinkA=0, shrinkB=4,
                                    connectionstyle="arc3,rad=-0.12"))


def legend_handles():
    return [
        Line2D([0], [0], color=C_YARD, lw=2.6, label="двор: street + zone:\"yard\" (text/back)"),
        Line2D([0], [0], color=C_OUT, lw=2.6, linestyle=(0, (5, 1.6)), label="снаружи: подход от тротуара (street)"),
        Line2D([0], [0], marker="D", color="none", mfc=C_GATE, mec="white", mew=1.2, ms=8, label="КПП (kind poi, gate:true)"),
        Line2D([0], [0], marker="s", color="none", mfc=C_POI, mec="white", mew=1.0, ms=7, label="yard:right / left / north (входы двора)"),
        Line2D([0], [0], marker="*", color="none", mfc="#f59f00", mec="#7a3e00", ms=11, label="ориентир двора (poi)"),
        Line2D([0], [0], marker="o", color="none", mfc="#2b3a55", mec="white", ms=4.5, label="узел j:0:acc-* (junction)"),
        Line2D([0], [0], color=C_EXIT, lw=1.4, label="exit / guide — текстом, без линии (оранжевые подписи)"),
    ]


def make_north_overlay(sc):
    from PIL import Image
    im = Image.open(NORTH_PATH).convert("RGB")
    w, h = im.size
    fig, ax = plt.subplots(figsize=(16, 13.2), dpi=115)
    ax.imshow(np.asarray(im), extent=(0, w, h, 0), zorder=0)
    for e in sc.access["edges"]:
        if e["kind"] in ("exit", "guide"):
            continue
        ca, cb = sc.coord(e["a"]), sc.coord(e["b"])
        if ca is None or cb is None:
            continue  # внешние концы (street.json) на схеме не лежат
        pts = [ca] + [tuple(p) for p in e.get("via", [])] + [cb]
        uvs = [xy_to_uv(*p) for p in pts]
        yard = e.get("zone") == "yard"
        col = C_YARD if yard else C_OUT
        ax.plot([p[0] for p in uvs], [p[1] for p in uvs], color="white", lw=5.4, zorder=4,
                solid_capstyle="round", solid_joinstyle="round", alpha=0.9)
        ax.plot([p[0] for p in uvs], [p[1] for p in uvs], color=col, lw=3.0, zorder=5,
                solid_capstyle="round", solid_joinstyle="round",
                linestyle="-" if yard else (0, (5, 1.6)))
        if e["kind"] == "street" and e.get("via"):
            for p in uvs[1:-1]:
                ax.plot(p[0], p[1], "o", ms=3.4, mfc="white", mec=col, mew=1.2, zorder=6)
    for n in sc.access["nodes"]:
        u, v = xy_to_uv(*n["point"])
        if not (0 <= u <= w and 0 <= v <= h):
            continue
        if n.get("gate"):
            ax.plot(u, v, "D", ms=12, mfc=C_GATE, mec="white", mew=2, zorder=8)
        elif n["kind"] == "entrance":
            ax.plot(u, v, "s", ms=9, mfc=C_POI, mec="white", mew=1.5, zorder=8)
        elif n["kind"] == "poi":
            ax.plot(u, v, "*", ms=16, mfc="#f59f00", mec="#7a3e00", mew=1, zorder=8)
        else:
            ax.plot(u, v, "o", ms=4.2, mfc="#2b3a55", mec="white", mew=0.6, zorder=8)
    labels = {
        "gate:1": ("КПП №1 (821,248)", (14, -18), "left"),
        "gate:2": ("КПП №2 (266,248)", (-14, -8), "right"),
        "j:0:acc-g1-in": ("821,289", (-8, 2), "right"),
        "j:0:acc-g2-in": ("266,289", (8, 2), "left"),
        "poi:0:fountain": ("Фонтан (531,297)", (12, -8), "left"),
        "poi:0:monument": ("Памятник (530,356)", (-12, 2), "right"),
        "j:0:acc-lower-c": ("544,383", (10, 12), "left"),
        "j:0:acc-tunnel-n": ("тоннель 544,420", (10, 2), "left"),
        "j:0:acc-tunnel-s": ("544,570", (10, 8), "left"),
        "yard:north": ("арка 610,570 → yard:north", (10, -14), "left"),
        "j:0:acc-yard-r1": ("440,397", (-8, 2), "right"),
        "j:0:acc-yard-r2": ("440,450", (-8, 8), "right"),
        "yard:right": ("yard:right 428,450 → e:62:right", (-12, 20), "right"),
        "j:0:acc-yard-l1": ("652,397", (8, -4), "left"),
        "j:0:acc-yard-l2": ("652,450", (8, 8), "left"),
        "yard:left": ("yard:left 664,450 → e:62:left", (12, 18), "left"),
    }
    for nid, (txt, off, ha) in labels.items():
        u, v = xy_to_uv(*sc.anodes[nid]["point"])
        col = C_GATE if nid.startswith("gate") else C_JOINT
        ax.annotate(txt, (u, v), xytext=off, textcoords="offset points", fontsize=8.0, color=col,
                    ha=ha, zorder=9, bbox=dict(boxstyle="round,pad=0.2", fc="white", ec=col, lw=0.6, alpha=0.92),
                    arrowprops=dict(arrowstyle="-", color=col, lw=0.7, shrinkA=0, shrinkB=4))
    ax.set_xlim(0, w)
    ax.set_ylim(1010, 150)
    ax.set_aspect("equal")
    ax.set_xlabel("u северной схемы (пиксель north.png)", fontsize=9)
    ax.set_ylabel("v", fontsize=9)
    ax.set_title("Слой access на северной схеме north.png: КПП, двор, обход фонтана и памятника, тамбуры, тоннель и арка\n"
                 "(u,v) = 4·(143+.353·x−.936·y, 155+.936·x+.353·y); синие линии — стены схемы, коричневые — дорожки",
                 fontsize=11.5)
    ax.legend(handles=legend_handles(), loc="lower right", fontsize=8, framealpha=0.94)
    fig.subplots_adjust(left=0.045, right=0.985, top=0.92, bottom=0.055)
    fig.savefig(OUT_DIR / "north_overlay.png")
    plt.close(fig)


def draw_osm_context(ax, sc, xlim=None, ylim=None, lw_scale=1.0):
    for wid, col, lw in ((46421650, "#8cc4e8", 3.0), (312777194, "#8cc4e8", 3.0)):
        pts = sc.osm_way_pts(wid)
        if pts:
            ax.plot([p[0] for p in pts], [p[1] for p in pts], color=col, lw=lw * lw_scale, zorder=1,
                    alpha=0.85, solid_capstyle="round")
    for wid, txt, pos in (
        (310056076, "Лефортовская наб.", (102, 46)),
        (1047622083, None, None),
        (30171721, "2-я Бауманская ул.", (-126, -52)),
        (106239552, None, None),
        (1150581275, None, None),
        (1201675304, None, None),
        (1201675305, None, None),
        (1585444721, None, None),
        (37183573, None, None),
    ):
        pts = sc.osm_way_pts(wid)
        if not pts:
            continue
        ax.plot([p[0] for p in pts], [p[1] for p in pts], color="#c2bcb0", lw=2.0 * lw_scale, zorder=1,
                alpha=0.8, solid_capstyle="round")
        if txt and pos:
            if not xlim or in_view(pos, xlim, ylim):
                ax.text(pos[0], pos[1], txt, fontsize=7.6, color="#7a7468", style="italic", zorder=1.5,
                        ha="center", va="center",
                        bbox=dict(boxstyle="round,pad=0.12", fc="white", ec="none", alpha=0.6))
    ax.text(86, 60, "Яуза", fontsize=12, color="#3d84b8", style="italic", weight="bold", zorder=2)


def make_control_outside(sc):
    fig, ax = plt.subplots(figsize=(15.5, 14.2), dpi=125)
    xlim, ylim = (-152, 122), (-134, 96)
    ax.set_xlim(*xlim)
    ax.set_ylim(ylim[1], ylim[0])
    ax.set_aspect("equal")
    ax.grid(True, color="#e6e8ec", lw=0.5, zorder=0)
    ax.set_axisbelow(True)
    ax.set_xticks(range(-140, 121, 20))
    ax.set_yticks(range(-120, 91, 20))
    ax.tick_params(labelsize=7.5)
    draw_osm_context(ax, sc, xlim, ylim)
    draw_site_buildings(ax, sc, xlim=xlim, ylim=ylim)
    draw_street_network(ax, sc, color="#8492a6", lw=1.1, alpha=0.95, zorder=3)
    # узлы привязки street.json
    for nid, xytext, ha in (
        ("b:19", (-149, -104), "left"),
        ("j:0:0299", (-149, 33), "left"),
        ("j:0:0332", (94, -14), "left"),
    ):
        p = sc.snodes[nid]["point"]
        ax.plot(p[0], p[1], "o", ms=6, mfc="#ffffff", mec="#1f4fa3", mew=1.6, zorder=11)
        ax.annotate(f"{nid} (узел street)", p, xytext=xytext, textcoords="data", fontsize=7.2,
                    color="#1f4fa3", ha=ha, va="center", zorder=12,
                    bbox=dict(boxstyle="round,pad=0.16", fc="white", ec="#1f4fa3", lw=0.5, alpha=0.92),
                    arrowprops=dict(arrowstyle="-", color="#1f4fa3", lw=0.7, shrinkA=2, shrinkB=3))
    draw_access_world(ax, sc)
    # стрелка вдоль тоннеля
    p0, p1 = sc.anodes["j:0:acc-tunnel-n"]["point"], sc.anodes["j:0:acc-tunnel-s"]["point"]
    ax.annotate("", xy=p1, xytext=p0,
                arrowprops=dict(arrowstyle="-|>", color=C_YARD, lw=2.2, shrinkA=0, shrinkB=0), zorder=11)
    ax.text(0.012, 0.015, "Все дворовые рёбра (zone:\"yard\") несут schematic:true; пометку «Двор показан схематично» маршрутизатор ставит в detail один раз на шаг.\n"
                          "Точные точки контракта: КПП 821,248 / 266,248; за КПП по u до v≈289; тамбуры 440,397→440,450→428,450 "
                          "и 652,397→652,450→664,450; тоннель 544,420→570; арка 610,570; Портал [51.82, 27.34].",
            transform=ax.transAxes, fontsize=7.2, color="#39465e", va="bottom",
            bbox=dict(boxstyle="round,pad=0.3", fc="#f8fafc", ec="#cbd5e1", lw=0.6, alpha=0.96))
    ax.set_title("Слой access · контрольный рисунок на геометрии: КПП №1, №2, Портал, улица, двор, тамбуры дверей, тоннель и арка\n"
                 "x — восток, y — юг, метры; контуры корпусов — site-layout.json; серые линии — street.json; пунктир — подход снаружи",
                 fontsize=11.5)
    ax.legend(handles=legend_handles(), loc="upper center", bbox_to_anchor=(0.5, -0.035),
              ncol=4, fontsize=7.6, framealpha=0.95)
    fig.text(0.01, 0.004, "Источники: .studio/nav-ref/p2/contract.md, north.png; street.json; site-layout.json; "
                          "© OpenStreetMap contributors, ODbL 1.0 (osm.json).", fontsize=7, color="#555")
    fig.subplots_adjust(left=0.045, right=0.985, top=0.945, bottom=0.085)
    fig.savefig(OUT_DIR / "control_outside.png")
    plt.close(fig)


def make_scheme_on_world(sc):
    from PIL import Image
    im = np.asarray(Image.open(NORTH_PATH).convert("RGB"))
    h, w = im.shape[:2]
    x0, x1, y0, y1 = -148, 100, -128, 94
    scale = 5.0
    wp, hp = int((x1 - x0) * scale), int((y1 - y0) * scale)
    xs = np.linspace(x0, x1, wp)
    ys = np.linspace(y0, y1, hp)
    xx, yy = np.meshgrid(xs, ys)
    uu = 4.0 * (143.0 + 0.353 * xx - 0.936 * yy)
    vv = 4.0 * (155.0 + 0.936 * xx + 0.353 * yy)
    inside = (uu >= 0) & (uu <= w - 1) & (vv >= 0) & (vv <= h - 1)
    ui = np.clip(np.round(uu).astype(int), 0, w - 1)
    vi = np.clip(np.round(vv).astype(int), 0, h - 1)
    warped = im[vi, ui].astype(float)
    # белый фон схемы делаем прозрачным: поверх карты видны только синие стены и коричневые дорожки
    colored = warped.sum(axis=2) < 690.0
    alpha = np.where(inside & colored, 0.88, 0.0)[..., None]
    rgba = np.concatenate([warped, alpha * 255.0], axis=2).astype(np.uint8)
    fig, ax = plt.subplots(figsize=(15, 14.5), dpi=120)
    xlim, ylim = (x0, x1), (y0, y1)
    ax.imshow(rgba, extent=(x0, x1, y1, y0), zorder=0)
    draw_osm_context(ax, sc, xlim, ylim)
    for b in sc.site["buildings"]:
        for ring in ring_list(b):
            ax.add_patch(MPoly(ring, closed=True, facecolor="none", edgecolor="#2b8a3e", lw=1.5,
                               alpha=0.9, zorder=2))
        c = b["center"]
        if in_view(c, xlim, ylim):
            ax.text(c[0], c[1], str(b["atlasId"]), fontsize=10, weight="bold", color="#1b5e20", zorder=2.1,
                    ha="center", va="center")
    draw_street_network(ax, sc, color="#5c6b82", lw=1.0, alpha=0.85, zorder=3, xlim=xlim, ylim=ylim)
    draw_access_world(ax, sc, labels=False, small=True, zorder=10)
    # подписи только ключевых узлов (кратко, в данных)
    for nid, txt, off, ha in [
        ("gate:1", "КПП №1", (8, -10), "left"),
        ("gate:2", "КПП №2", (8, 8), "left"),
        ("gate:portal", "Портал", (8, -8), "left"),
        ("yard:right", "yard:right", (-8, 10), "right"),
        ("yard:left", "yard:left", (8, -10), "left"),
        ("yard:north", "yard:north", (8, -8), "left"),
        ("poi:0:monument", "памятник", (-8, -10), "right"),
        ("poi:0:fountain", "фонтан", (-8, -8), "right"),
    ]:
        p = sc.anodes[nid]["point"]
        ax.annotate(txt, p, xytext=off, textcoords="offset points", fontsize=7.6,
                    color=C_GATE if nid.startswith("gate") else "#152037", ha=ha, zorder=12,
                    bbox=dict(boxstyle="round,pad=0.14", fc="white", ec="none", alpha=0.78))
    ax.set_xlim(x0, x1)
    ax.set_ylim(y1, y0)
    ax.set_aspect("equal")
    ax.grid(True, color="#d9dde3", lw=0.4, zorder=1)
    ax.set_title("Сверка north.png (полупрозрачно, пересчитана в метры улицы) с контурами корпусов (зелёные) "
                 "и слоем access\nсиние стены и коричневые дорожки схемы ложатся в двор ГУК; линии access не пересекают стены вне проёмов",
                 fontsize=11)
    ax.legend(handles=legend_handles(), loc="upper center", bbox_to_anchor=(0.5, -0.025),
              ncol=4, fontsize=7.4, framealpha=0.95)
    fig.text(0.01, 0.004, "© OpenStreetMap contributors, ODbL 1.0; контуры — site-layout.json; схема — north.png.",
             fontsize=7, color="#555")
    fig.subplots_adjust(left=0.045, right=0.985, top=0.94, bottom=0.085)
    fig.savefig(OUT_DIR / "scheme_on_world.png")
    plt.close(fig)


def make_portal_approach(sc):
    fig, ax = plt.subplots(figsize=(12.0, 10.8), dpi=130)
    xlim, ylim = (22, 116), (-28, 56)
    ax.set_xlim(*xlim)
    ax.set_ylim(ylim[1], ylim[0])
    ax.set_aspect("equal")
    ax.grid(True, color="#e3e6ea", lw=0.5, zorder=0)
    ax.set_axisbelow(True)
    # контуры 19 (высотка) и 21 (северное крыло) из OSM
    for wid, face, edge, name, label_pos in (
        (496979289, "#ffe3a3", "#b08900", "19 · высотка (OSM)", (36, 16)),
        (496979290, "#bfe8e8", "#1b7a7a", "21 · северное крыло (OSM)", (72, -22)),
    ):
        pts = sc.osm_way_pts(wid)
        ax.add_patch(MPoly(pts, closed=True, facecolor=face, edgecolor=edge, lw=1.6, alpha=0.7, zorder=2))
        ax.text(label_pos[0], label_pos[1], name, fontsize=8.4, color=edge, weight="bold",
                ha="center", va="center", zorder=3)
    # сервисный проезд/тротуар OSM
    for wid, col, ls, lab, lpos in (
        (952800056, "#6b7280", "-", "проезд/тротуар OSM w952800056", (48, 62)),
        (1203522187, "#1f4fa3", "--", "тротуар OSM w1203522187", (104, -2)),
        (952800055, "#9ca3af", ":", None, None),
    ):
        pts = sc.osm_way_pts(wid)
        ax.plot([p[0] for p in pts], [p[1] for p in pts], color=col, lw=1.8, ls=ls, zorder=3, alpha=0.9)
        if lab and lpos:
            ax.text(lpos[0], lpos[1], lab, fontsize=7.0, color=col, zorder=4, ha="center")
    draw_street_network(ax, sc, color="#9aa7b8", lw=1.2, alpha=0.9, zorder=3)
    portal = tuple(sc.anodes["gate:portal"]["point"])
    e = next(ed for ed in sc.access["edges"] if {ed["a"], ed["b"]} == {"gate:portal", "j:0:0332"})
    pts = sc.access_polyline(e)
    ax.plot([p[0] for p in pts], [p[1] for p in pts], color="white", lw=6, zorder=8, solid_capstyle="round")
    ax.plot([p[0] for p in pts], [p[1] for p in pts], color=C_OUT, lw=3.2, zorder=9, solid_capstyle="round")
    n = (0.927, 0.375)
    ax.annotate("", xy=(portal[0] + n[0] * 21, portal[1] + n[1] * 21), xytext=(portal[0], portal[1]),
                arrowprops=dict(arrowstyle="->", color="#c92a2a", lw=1.5, ls="--"), zorder=7)
    ax.text(70, 39, "нормаль фасада (0.927, 0.375)", fontsize=7.6, color="#c92a2a", zorder=12,
            bbox=dict(boxstyle="round,pad=0.15", fc="white", ec="none", alpha=0.75))
    ax.plot(portal[0], portal[1], "D", ms=11, mfc=C_GATE, mec="white", mew=1.8, zorder=11)
    ax.annotate("Портал [51.82, 27.34]\n(дверь высотки)", portal, xytext=(23, 46), textcoords="data",
                fontsize=8.4, color=C_GATE, weight="bold", ha="left", va="center", zorder=12,
                bbox=dict(boxstyle="round,pad=0.25", fc="white", ec=C_GATE, lw=0.8, alpha=0.95),
                arrowprops=dict(arrowstyle="-", color=C_GATE, lw=0.8))
    for i, p in enumerate(pts[1:-1], 1):
        ax.plot(p[0], p[1], "o", ms=5.5, mfc="white", mec=C_OUT, mew=1.8, zorder=11)
        d = math.dist(p, portal)
        if i == 1:
            ax.annotate(f"via[1] [{p[0]}, {p[1]}]\n{d:.1f} м от Портала по нормали", p, xytext=(67, 50),
                        textcoords="data", fontsize=7.8, color=C_OUT, ha="left", va="center", zorder=12,
                        bbox=dict(boxstyle="round,pad=0.2", fc="white", ec=C_OUT, lw=0.6, alpha=0.95),
                        arrowprops=dict(arrowstyle="-", color=C_OUT, lw=0.8))
        else:
            ax.annotate(f"via[{i}] [{p[0]}, {p[1]}]\n(точка проезда OSM)", p, xytext=(69, 10),
                        textcoords="data", fontsize=7.8, color=C_OUT, ha="left", va="center", zorder=12,
                        bbox=dict(boxstyle="round,pad=0.2", fc="white", ec=C_OUT, lw=0.6, alpha=0.95),
                        arrowprops=dict(arrowstyle="-", color=C_OUT, lw=0.8))
    end = pts[-1]
    ax.plot(end[0], end[1], "o", ms=8, mfc="#1f4fa3", mec="white", mew=1.8, zorder=12)
    ax.annotate("j:0:0332 [89.3, 3.4]\nконец тротуара OSM w1203522187\n(та же сторона Яузы)", end,
                xytext=(91, -17), textcoords="data", fontsize=8.0, color="#1f4fa3", ha="left", va="center",
                zorder=12, bbox=dict(boxstyle="round,pad=0.25", fc="white", ec="#1f4fa3", lw=0.7, alpha=0.95),
                arrowprops=dict(arrowstyle="-", color="#1f4fa3", lw=0.8))
    ax.text(0.02, 0.03, "Маршрут: из дверей Портала ~10.4 м по нормали фасада до тротуара,\n"
                        "далее по тротуару/проезду к j:0:0332. Фасад высотки и здание 21 не пересекаются;\n"
                        "прямая вдоль стены фасада не используется.",
            transform=ax.transAxes, fontsize=8.0, color="#152037",
            bbox=dict(boxstyle="round,pad=0.35", fc="#f8fafc", ec="#94a3b8", lw=0.7, alpha=0.96))
    ax.set_title("Подход от Портала к тротуару Лефортовской набережной (j:0:0332)\n"
                 "контуры 19 и 21 — OSM; точки via — из access.json; метры улицы", fontsize=11)
    fig.text(0.01, 0.004, "© OpenStreetMap contributors, ODbL 1.0 (osm.json: w496979289, w496979290, w952800056, w1203522187).",
             fontsize=7, color="#555")
    fig.subplots_adjust(left=0.07, right=0.985, top=0.93, bottom=0.06)
    fig.savefig(OUT_DIR / "portal_approach.png")
    plt.close(fig)


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    sc = Scene()
    make_north_overlay(sc)
    make_control_outside(sc)
    make_scheme_on_world(sc)
    make_portal_approach(sc)
    print("rendered overlays to", OUT_DIR.relative_to(ROOT))
    for name in ("control_outside.png", "north_overlay.png", "scheme_on_world.png", "portal_approach.png"):
        print("  ", name, (OUT_DIR / name).stat().st_size, "bytes")


if __name__ == "__main__":
    main()
