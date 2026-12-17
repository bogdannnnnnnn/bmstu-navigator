#!/usr/bin/env python3
"""Оверлеи уличной сети street.json поверх контуров корпусов и улиц OSM + маршруты.

Выходы (по умолчанию в .studio/qa/navigator/net/street/):
  overview.png, zoom_guk_b.png, zoom_ulk.png, zoom_east.png, zoom_sw.png,
  routes.png, route_guk_ulk.png, route_b2_guk.png, routes.json

Источники: navigator/public/network/street.json, navigator/public/data/site-layout.json,
.studio/nav-ref/osm.json (© OpenStreetMap contributors, ODbL 1.0).
Запуск: python3 navigator/tools/network/street/render_overlay.py
"""
from __future__ import annotations

import heapq
import json
import math
from collections import defaultdict
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import Polygon as MPoly
from matplotlib.lines import Line2D

ROOT = Path(__file__).resolve().parents[4]
NET_PATH = ROOT / "navigator" / "public" / "network" / "street.json"
SITE_PATH = ROOT / "navigator" / "public" / "data" / "site-layout.json"
OSM_PATH = ROOT / ".studio" / "nav-ref" / "osm.json"
OUT_DIR = ROOT / ".studio" / "qa" / "navigator" / "net" / "street"

LAT0, LON0, KX, KY = 55.766, 37.685, 62770.0, 111320.0
ROADS = {
    "motorway", "trunk", "primary", "secondary", "tertiary", "residential",
    "unclassified", "living_street", "motorway_link", "trunk_link", "primary_link",
    "secondary_link", "tertiary_link", "service",
}
TUNNEL_WAYS = {316603144, 316603145, 316603146, 316603147, 1071002540}
TUNNEL_LINK = sorted([(319.6, -539.2), (322.2, -541.0)])


def project(lat, lon):
    return ((lon - LON0) * KX, (LAT0 - lat) * KY)


def pdist(a, b):
    return math.hypot(a[0] - b[0], a[1] - b[1])


def point_seg(p, a, b):
    ax, ay = a
    bx, by = b
    dx, dy = bx - ax, by - ay
    den = dx * dx + dy * dy
    if den == 0.0:
        return pdist(p, a)
    t = ((p[0] - ax) * dx + (p[1] - ay) * dy) / den
    t = max(0.0, min(1.0, t))
    return math.hypot(p[0] - (ax + t * dx), p[1] - (ay + t * dy))


def in_bbox(p, xlim, ylim):
    return xlim[0] <= p[0] <= xlim[1] and ylim[0] <= p[1] <= ylim[1]


def main():
    net = json.loads(NET_PATH.read_text(encoding="utf-8"))
    site = json.loads(SITE_PATH.read_text(encoding="utf-8"))
    osm = json.loads(OSM_PATH.read_text(encoding="utf-8"))
    els = osm["elements"]
    onodes = {e["id"]: e for e in els if e["type"] == "node"}
    oways = {e["id"]: e for e in els if e["type"] == "way"}
    P = {nid: project(n["lat"], n["lon"]) for nid, n in onodes.items()}
    N = {n["id"]: n for n in net["nodes"]}
    edges = net["edges"]
    geom = {}
    for e in edges:
        geom[(e["a"], e["b"])] = [tuple(N[e["a"]]["point"])] + [tuple(v) for v in e.get("via", [])] + [tuple(N[e["b"]]["point"])]

    # --- классификация рёбер по покрывающему OSM walk-way ---
    walk = []
    for wid, w in oways.items():
        t = w.get("tags", {})
        hw = t.get("highway")
        if not (hw in ("footway", "steps", "path", "pedestrian") or t.get("footway")):
            continue
        if t.get("access") in ("private", "no"):
            continue
        ns = [n for n in w["nodes"] if n in onodes]
        for a, b in zip(ns, ns[1:]):
            walk.append((P[a], P[b], wid, t))

    def classify(e):
        pts = geom[(e["a"], e["b"])]
        key = sorted([tuple(N[e["a"]]["point"]), tuple(N[e["b"]]["point"])])
        if key == TUNNEL_LINK:
            return "tunnel"
        p = pts[0]
        q = pts[-1]
        cat = "walk"
        for k in range(1, 8):
            t = k / 8.0
            s = (p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t)
            best = min(((point_seg(s, a, b), wid, tg) for a, b, wid, tg in walk), key=lambda r: r[0])
            if best[0] < 0.4:
                if best[1] in TUNNEL_WAYS:
                    return "tunnel"
                if best[2].get("footway") == "crossing":
                    cat = "crossing"
        return cat

    eclass = {i: classify(e) for i, e in enumerate(edges)}

    # --- базовая подложка ---
    road_lines = []
    for wid, w in oways.items():
        t = w.get("tags", {})
        hw = t.get("highway")
        if hw in ROADS and t.get("area") != "yes":
            if t.get("tunnel") == "yes" or (t.get("layer") and float(t.get("layer")) < 0):
                continue
            pts = [P[n] for n in w["nodes"] if n in onodes]
            if len(pts) >= 2:
                road_lines.append((pts, hw, t.get("name", "")))

    def draw_base(ax, xlim, ylim, title, show_roads=True, labels=True):
        ax.set_xlim(*xlim)
        ax.set_ylim(ylim[1], ylim[0])
        ax.set_aspect("equal")
        ax.grid(True, color="#e7e7e7", lw=0.45, zorder=0)
        step = 20 if (xlim[1] - xlim[0]) < 400 else 50
        ax.set_xticks(range(int(xlim[0] // step * step), int(xlim[1]) + 1, step))
        ax.set_yticks(range(int(ylim[0] // step * step), int(ylim[1]) + 1, step))
        ax.tick_params(labelsize=6, labelrotation=45)
        if show_roads:
            for pts, hw, name in road_lines:
                if not any(in_bbox(p, (xlim[0] - 30, xlim[1] + 30), (ylim[0] - 30, ylim[1] + 30)) for p in pts):
                    continue
                lw = 2.4 if hw not in ("service",) else 1.0
                ax.plot([p[0] for p in pts], [p[1] for p in pts], color="#9a9a9a",
                        lw=lw, alpha=0.55, zorder=1, solid_capstyle="round")
        for b in site["buildings"]:
            rings = [b["outer"]] + [q["outer"] for q in (b.get("parts") or [])]
            for ring in rings:
                if len(ring) >= 3:
                    ax.add_patch(MPoly(ring, closed=True, facecolor="#efe7da", edgecolor="#8b7a62",
                                       lw=0.9, alpha=0.9, zorder=2))
            c = b["center"]
            if labels and xlim[0] < c[0] < xlim[1] and ylim[0] < c[1] < ylim[1]:
                ax.text(c[0], c[1], str(b["atlasId"]), fontsize=7.5, ha="center", va="center",
                        color="#6b4a24", weight="bold", zorder=3)
        ax.set_title(title, fontsize=10)

    colors = {"walk": "#1f6fd0", "crossing": "#d62728", "tunnel": "#c25a00"}
    labels_kind = {"walk": "тротуары, дорожки, площади", "crossing": "пешеходные переходы",
                   "tunnel": "тоннель под Госпитальной у пер. + стык 3.2 м"}

    def draw_net(ax, xlim, ylim, with_nodes=True, lw_scale=1.0):
        for i, e in enumerate(edges):
            pts = geom[(e["a"], e["b"])]
            xs = [p[0] for p in pts]
            ys = [p[1] for p in pts]
            if max(xs) < xlim[0] - 5 or min(xs) > xlim[1] + 5 or max(ys) < ylim[0] - 5 or min(ys) > ylim[1] + 5:
                continue
            cat = eclass[i]
            ax.plot(xs, ys, color=colors[cat], lw=(1.5 if cat == "walk" else 2.2) * lw_scale,
                    zorder=5 if cat == "walk" else 6, solid_capstyle="round", alpha=0.95)
        if with_nodes:
            for nid, n in N.items():
                p = n["point"]
                if not in_bbox(p, xlim, ylim):
                    continue
                if n["kind"] == "junction":
                    ax.plot(p[0], p[1], "o", ms=1.3, color="#214a78", zorder=7, alpha=0.55)
        # корпусные узлы
        for nid, n in N.items():
            if n["kind"] != "building":
                continue
            p = n["point"]
            if not in_bbox(p, xlim, ylim):
                continue
            ax.plot(p[0], p[1], "s", ms=5.5, mfc="#ffffff", mec="#b3001b", mew=1.6, zorder=10)
            short = nid.replace("b:", "b:")
            txt = f"{short} {n['label']}"
            dx, dy, ha = 6, -2, "left"
            if p[0] > xlim[1] - (xlim[1] - xlim[0]) * 0.22:
                dx, ha = -6, "right"
            ax.text(p[0] + dx, p[1] + dy, txt, fontsize=7 if (xlim[1] - xlim[0]) > 300 else 7.5,
                    color="#8a0015", weight="bold", zorder=11, ha=ha,
                    bbox=dict(boxstyle="round,pad=0.14", fc="white", ec="none", alpha=0.72))
        # устья тоннеля
        for nid in ("e:0:tunnel_w", "e:0:tunnel_e"):
            n = N[nid]
            p = n["point"]
            if not in_bbox(p, xlim, ylim):
                continue
            ax.plot(p[0], p[1], "^", ms=8, mfc="#ffd27f", mec="#8a3d00", mew=1.4, zorder=12)
            if nid.endswith("_w"):
                ax.text(p[0] - 8, p[1] - 4, "устье тоннеля", fontsize=6.8, color="#7a3600",
                        weight="bold", zorder=12, ha="right", va="center",
                        bbox=dict(boxstyle="round,pad=0.15", fc="white", ec="none", alpha=0.75))
            else:
                ax.text(p[0] + 10, p[1] - 10, "выход тоннеля", fontsize=6.8, color="#7a3600",
                        weight="bold", zorder=12, ha="left", va="center",
                        bbox=dict(boxstyle="round,pad=0.15", fc="white", ec="none", alpha=0.75))

    def edges_in_view(xlim, ylim):
        out = []
        for i, e in enumerate(edges):
            pts = geom[(e["a"], e["b"])]
            if any(in_bbox(p, xlim, ylim) for p in pts):
                out.append(i)
        return out

    def attribution(fig):
        fig.text(0.01, 0.005, "Данные: © OpenStreetMap contributors, ODbL 1.0 · контуры корпусов: site-layout.json · "
                 "x — восток, y — юг, метры", fontsize=6.5, color="#555555")

    def legend(ax, xlim, ylim):
        handles = [
            Line2D([0], [0], color=colors["walk"], lw=1.8, label="уличные пешеходные пути (walk)"),
            Line2D([0], [0], color=colors["crossing"], lw=2.4, label="переходы проезжих частей (crossing)"),
            Line2D([0], [0], color=colors["tunnel"], lw=2.8, label="тоннель под Госпитальной у пер."),
            Line2D([0], [0], marker="s", color="none", mfc="white", mec="#b3001b", mew=1.6, ms=6, label="корпусной узел b:*"),
            Line2D([0], [0], marker="^", color="none", mfc="#ffd27f", mec="#8a3d00", ms=7, label="устье тоннеля e:0:tunnel_*"),
        ]
        ax.legend(handles=handles, loc="lower left", fontsize=6.7, framealpha=0.9, borderpad=0.5)
        # масштабная линейка 50 м
        x0 = xlim[1] - (xlim[1] - xlim[0]) * 0.16
        y0 = ylim[1] - (ylim[1] - ylim[0]) * 0.045
        ax.plot([x0, x0 + 50], [y0, y0], color="#152037", lw=2.5, zorder=20)
        ax.text(x0 + 25, y0 - (ylim[1] - ylim[0]) * 0.012, "50 м", fontsize=6.5, ha="center", va="bottom", zorder=20)

    OUT_DIR.mkdir(parents=True, exist_ok=True)

    # 1) overview
    xlim, ylim = (-350, 600), (-780, 210)
    fig, ax = plt.subplots(figsize=(16, 16), dpi=130)
    draw_base(ax, xlim, ylim, f"Уличная пешеходная сеть street.json · {len(net['nodes'])} узлов, {len(net['edges'])} рёбер · контуры корпусов и улицы OSM")
    draw_net(ax, xlim, ylim)
    legend(ax, xlim, ylim)
    attribution(fig)
    fig.tight_layout(rect=(0, 0.015, 1, 1))
    fig.savefig(OUT_DIR / "overview.png")
    plt.close(fig)

    # 2) zooms
    zooms = [
        ("zoom_guk_b.png", (-340, 155), (-235, 150), "ГУК, площадь B и 2-я Бауманская: узлы b:19, b:45, b:47, b:28, b:38, b:37; переход w1432097320"),
        ("zoom_ulk.png", (60, 560), (-770, -430), "УЛК и тоннель под Госпитальной улицей у Госпитального переулка: b:20 — только публичный подход"),
        ("zoom_east.png", (180, 560), (-560, -230), "Восток: b:12 (Э), b:7 (М), b:18, b:20; тротуары вдоль Госпитальной / Лефортовской наб."),
        ("zoom_sw.png", (-345, 80), (-330, 205), "Юго-запад: b:39, b:45 (B4), b:47 (B2), b:37 (B3), b:28, b:11, b:29, b:8"),
    ]
    for fname, zx, zy, title in zooms:
        fig, ax = plt.subplots(figsize=(14, 12), dpi=135)
        draw_base(ax, zx, zy, title)
        draw_net(ax, zx, zy)
        legend(ax, zx, zy)
        attribution(fig)
        fig.tight_layout(rect=(0, 0.015, 1, 1))
        fig.savefig(OUT_DIR / fname)
        plt.close(fig)

    # --- маршруты ---
    adj = defaultdict(list)
    for e in edges:
        pa = tuple(N[e["a"]]["point"])
        pb = tuple(N[e["b"]]["point"])
        w = pdist(pa, pb)
        adj[e["a"]].append((e["b"], w))
        adj[e["b"]].append((e["a"], w))

    def shortest(s, t):
        dist = {s: 0.0}
        prev = {}
        pq = [(0.0, s)]
        while pq:
            d, u = heapq.heappop(pq)
            if d > dist.get(u, 1e18):
                continue
            if u == t:
                break
            for v, w in adj[u]:
                nd = d + w
                if nd < dist.get(v, 1e18):
                    dist[v] = nd
                    prev[v] = u
                    heapq.heappush(pq, (nd, v))
        path = [t]
        while path[-1] != s:
            path.append(prev[path[-1]])
        path.reverse()
        return dist[t], path

    route_defs = [
        ("b:19", "b:20", "ГУК → УЛК (через тоннель)", "#1a9641"),
        ("b:47", "b:19", "Квантум Парк → ГУК (переход w1432097320)", "#1f4fd8"),
        ("b:19", "b:12", "ГУК → Э (b:12)", "#e67e22"),
        ("b:19", "b:7", "ГУК → М / Спецмашиностроение (b:7)", "#8e44ad"),
        ("b:47", "b:45", "Квантум Парк (B2) → Конгресс-холл (B4)", "#c0392b"),
        ("b:47", "b:28", "Квантум Парк (B2) → Биомед (b:28)", "#7f5539"),
    ]
    routes = {}
    for s, t, name, col in route_defs:
        d, path = shortest(s, t)
        pts = [N[nid]["point"] for nid in path]
        routes[f"{s}->{t}"] = {
            "from": s, "to": t, "title": name, "length_m": round(d, 1),
            "node_count": len(path), "nodes": path, "points": pts,
        }
    # цепочка B2 → ГУК → УЛК
    d1, p1 = shortest("b:47", "b:19")
    d2, p2 = shortest("b:19", "b:20")
    routes["b:47->b:19->b:20"] = {
        "from": "b:47", "to": "b:20", "via": "b:19",
        "title": "Квантум Парк → ГУК → УЛК", "length_m": round(d1 + d2, 1),
        "nodes": p1 + p2[1:], "points": [N[n]["point"] for n in p1 + p2[1:]],
    }
    (OUT_DIR / "routes.json").write_text(json.dumps(routes, ensure_ascii=False, indent=1), encoding="utf-8")

    # routes overview
    xlim, ylim = (-350, 600), (-780, 210)
    fig, ax = plt.subplots(figsize=(16, 16), dpi=130)
    draw_base(ax, xlim, ylim, "Контрольные маршруты по street.json (кратчайшие по рёбрам сети)")
    # сеть бледно
    for i, e in enumerate(edges):
        pts = geom[(e["a"], e["b"])]
        ax.plot([p[0] for p in pts], [p[1] for p in pts], color="#b9c6d8", lw=1.0, zorder=3)
    for s, t, name, col in route_defs:
        r = routes[f"{s}->{t}"]
        pts = r["points"]
        ax.plot([p[0] for p in pts], [p[1] for p in pts], color=col, lw=3.0, zorder=8, alpha=0.9,
                marker="o", ms=2.2, markevery=[0, len(pts) - 1], label=f"{name} · {r['length_m']:.0f} м")
    for nid, n in N.items():
        if n["kind"] == "building":
            p = n["point"]
            ax.plot(p[0], p[1], "s", ms=5, mfc="#ffffff", mec="#b3001b", mew=1.4, zorder=10)
            ax.text(p[0] + 6, p[1] - 2, nid, fontsize=7, color="#8a0015", weight="bold", zorder=11,
                    bbox=dict(boxstyle="round,pad=0.12", fc="white", ec="none", alpha=0.7))
    ax.legend(loc="lower left", fontsize=7, framealpha=0.92)
    attribution(fig)
    fig.tight_layout(rect=(0, 0.015, 1, 1))
    fig.savefig(OUT_DIR / "routes.png")
    plt.close(fig)

    # zoom ГУК→УЛК (тоннель)
    zx, zy = (30, 480), (-700, -330)
    fig, ax = plt.subplots(figsize=(14, 12), dpi=135)
    draw_base(ax, zx, zy, "Маршрут ГУК → УЛК: западное устье → ступени → тоннель под Госпитальной → выход → b:20")
    draw_net(ax, zx, zy)
    r = routes["b:19->b:20"]
    pts = r["points"]
    ax.plot([p[0] for p in pts], [p[1] for p in pts], color="#1a9641", lw=3.4, zorder=15, alpha=0.95)
    ax.plot(pts[0][0], pts[0][1], "o", ms=9, mfc="#1f4fd8", mec="white", mew=1.5, zorder=16)
    ax.plot(pts[-1][0], pts[-1][1], "o", ms=9, mfc="#d9480f", mec="white", mew=1.5, zorder=16)
    ax.text(0.01, 0.99, f"ГУК (b:19) → УЛК (b:20): {r['length_m']:.0f} м; тоннель w316603147, не мост",
            transform=ax.transAxes, fontsize=8, va="top",
            bbox=dict(boxstyle="round,pad=0.3", fc="white", ec="#1a9641", alpha=0.9))
    attribution(fig)
    fig.tight_layout(rect=(0, 0.015, 1, 1))
    fig.savefig(OUT_DIR / "route_guk_ulk.png")
    plt.close(fig)

    # zoom B2→ГУК (переход w1432097320)
    zx, zy = (-330, 80), (-180, 130)
    fig, ax = plt.subplots(figsize=(14, 12), dpi=135)
    draw_base(ax, zx, zy, "Маршрут Квантум Парк → ГУК: площадь B, переход w1432097320 через 2-ю Бауманскую, b:19")
    draw_net(ax, zx, zy)
    r = routes["b:47->b:19"]
    pts = r["points"]
    ax.plot([p[0] for p in pts], [p[1] for p in pts], color="#1f4fd8", lw=3.4, zorder=15, alpha=0.95)
    ax.plot(pts[0][0], pts[0][1], "o", ms=9, mfc="#1f4fd8", mec="white", mew=1.5, zorder=16)
    ax.plot(pts[-1][0], pts[-1][1], "o", ms=9, mfc="#d9480f", mec="white", mew=1.5, zorder=16)
    ax.text(0.01, 0.99, f"Квантум Парк (b:47) → ГУК (b:19): {r['length_m']:.0f} м; переход w1432097320",
            transform=ax.transAxes, fontsize=8, va="top",
            bbox=dict(boxstyle="round,pad=0.3", fc="white", ec="#1f4fd8", alpha=0.9))
    attribution(fig)
    fig.tight_layout(rect=(0, 0.015, 1, 1))
    fig.savefig(OUT_DIR / "route_b2_guk.png")
    plt.close(fig)

    print("rendered overlays to", OUT_DIR.relative_to(ROOT))
    for k, r in routes.items():
        print(f"  {k}: {r['length_m']} m")


if __name__ == "__main__":
    main()
