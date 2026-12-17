#!/usr/bin/env python3
"""Валидатор данных схемы ГУК (public/data/plan.json).

CLI:  python3 tools/validate_plan.py [path/to/plan.json]
Экспорт: validate(plan) -> list[str] (пусто = ошибок нет).
"""
from __future__ import annotations

import heapq
import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT = ROOT / "public" / "data" / "plan.json"
ACCURACY = {"схема", "схема (силуэт)", "схема (ИУ3)", "привязка"}
SOURCES = {"6499", "64b94", "navigation", "iu3"}


def _pts_bbox(poly):
    xs = [p[0] for p in poly]
    ys = [p[1] for p in poly]
    return min(xs), min(ys), max(xs), max(ys)


def _in_bbox(x, y, bb, tol=0.0):
    return bb[0] - tol <= x <= bb[2] + tol and bb[1] - tol <= y <= bb[3] + tol


def _dijkstra(plan, start, goal):
    """→ (dist, [edge ids], [node ids]) или None."""
    nodes = {n["id"]: n for n in plan["graph"]["nodes"]}
    if start not in nodes or goal not in nodes:
        return None
    adj = {nid: [] for nid in nodes}
    for e in plan["graph"]["edges"]:
        if e["from"] in nodes and e["to"] in nodes:
            adj[e["from"]].append((e["to"], e["weight"], e["id"]))
            adj[e["to"]].append((e["from"], e["weight"], e["id"]))
    dist = {start: 0.0}
    prev = {}
    pq = [(0.0, start)]
    while pq:
        d, u = heapq.heappop(pq)
        if u == goal:
            break
        if d > dist.get(u, 1e18):
            continue
        for v, w, eid in adj[u]:
            nd = d + w
            if nd < dist.get(v, 1e18):
                dist[v] = nd
                prev[v] = (u, eid)
                heapq.heappush(pq, (nd, v))
    if goal not in prev:
        return None
    edges, path = [], []
    cur = goal
    while cur != start:
        u, eid = prev[cur]
        edges.append(eid)
        path.append(cur)
        cur = u
    path.append(start)
    edges.reverse()
    path.reverse()
    return dist[goal], edges, path


def validate(plan) -> list[str]:
    errs: list[str] = []

    def err(msg):
        errs.append(msg)

    if not isinstance(plan, dict):
        return ["plan: не объект"]
    if plan.get("schema") != "navigator.plan/1":
        err("schema: ожидается navigator.plan/1")
    for k in ("building", "space", "context", "floors", "rooms", "places", "graph", "legs", "provenance"):
        if k not in plan:
            err(f"нет раздела {k}")
    if errs:
        return errs
    W, H = plan["space"]["width"], plan["space"]["height"]
    floors = plan["floors"]
    node_list = plan["graph"]["nodes"]
    edge_list = plan["graph"]["edges"]
    nodes = {n["id"]: n for n in node_list}
    edges = {e["id"]: e for e in edge_list}
    legs = {l["id"]: l for l in plan["legs"]}

    def uniq(ids, label):
        seen = set()
        for i in ids:
            if i in seen:
                err(f"дублирующийся id ({label}): {i}")
            seen.add(i)
        return seen

    rids = uniq([r["id"] for r in plan["rooms"]], "rooms")
    uniq([p["id"] for p in plan["places"]], "places")
    nids = uniq([n["id"] for n in node_list], "nodes")
    eids = uniq([e["id"] for e in edge_list], "edges")
    uniq([l["id"] for l in plan["legs"]], "legs")

    # комнаты и места
    seen_num = set()
    room_ids = {r["id"] for r in plan["rooms"]}
    place_ids = {p["id"] for p in plan["places"]}
    for r in plan["rooms"] + plan["places"]:
        is_room = r["id"] in room_ids
        fid = str(r.get("floor"))
        if fid not in floors:
            err(f"{r['id']}: этаж {fid} отсутствует в floors")
        for k in ("title", "short", "accuracy", "provenance"):
            if not r.get(k):
                err(f"{r['id']}: нет поля {k}")
        if r.get("accuracy") not in ACCURACY:
            err(f"{r['id']}: недопустимая accuracy {r.get('accuracy')!r}")
        poly = r.get("poly")
        if is_room:
            if not poly or len(poly) < 3:
                err(f"{r['id']}: poly < 3 точек")
                continue
            bb = _pts_bbox(poly)
            if bb[0] < 0 or bb[1] < 0 or bb[2] > W or bb[3] > H:
                err(f"{r['id']}: poly вне поля {W}×{H}")
            if r.get("routable"):
                if not r.get("node") or r["node"] not in nodes:
                    err(f"{r['id']}: routable=true, но node отсутствует в графе")
                if not r.get("entry"):
                    err(f"{r['id']}: routable=true без entry")
                elif not _in_bbox(r["entry"]["x"], r["entry"]["y"], bb, 14):
                    err(f"{r['id']}: entry вне bbox комнаты")
                if r["number"] is not None:
                    key = (fid, r["number"])
                    if key in seen_num:
                        err(f"дубль номера аудитории на этаже: {r['number']} ({fid})")
                    seen_num.add(key)
        if r.get("label") and poly:
            lb = r["label"]
            bb = _pts_bbox(poly)
            if not _in_bbox(lb["x"], lb["y"], bb, 6):
                err(f"{r['id']}: label вне bbox")
    for n in node_list:
        if not (0 <= n["x"] <= W and 0 <= n["y"] <= H):
            err(f"узел {n['id']} вне поля")
        if str(n.get("floor")) not in floors:
            err(f"узел {n['id']}: этаж {n.get('floor')} отсутствует")

    # рёбра
    for e in edge_list:
        fid = str(e["floor"])
        if fid not in floors:
            err(f"ребро {e['id']}: этаж {fid} отсутствует")
        a, b = nodes.get(e["from"]), nodes.get(e["to"])
        if not a or not b:
            err(f"ребро {e['id']}: конец не найден")
            continue
        if not (isinstance(e.get("weight"), (int, float)) and e["weight"] > 0):
            err(f"ребро {e['id']}: weight <= 0")
        if e.get("leg") and e["leg"] not in legs:
            err(f"ребро {e['id']}: неизвестная легенда {e['leg']}")
        kind = e.get("kind")
        if kind == "stairs":
            if a["floor"] == b["floor"]:
                err(f"ребро {e['id']}: stairs соединяет этажи одного уровня")
            st = e.get("stairs") or {}
            if st.get("fromFloor") != a["floor"] or st.get("toFloor") != b["floor"]:
                err(f"ребро {e['id']}: stairs.fromFloor/toFloor не совпадают с концами")
        else:
            if a["floor"] != e["floor"] or b["floor"] != e["floor"]:
                err(f"ребро {e['id']}: floor не совпадает с узлами")
        if kind == "stairs_access":
            ks = {a["kind"], b["kind"]}
            if "stairs" not in ks or len(ks) < 2:
                err(f"ребро {e['id']}: stairs_access должен соединять stairs и площадку")
        if kind == "door":
            if (a["kind"] == "room") == (b["kind"] == "room"):
                err(f"ребро {e['id']}: door должен соединять комнату и коридор")
        g = e.get("geom") or {"type": "line"}
        if g.get("type") == "arc":
            for key in ("center", "r", "a0", "a1"):
                if key not in g:
                    err(f"ребро {e['id']}: arc без {key}")
            if errs and any(f"ребро {e['id']}" in x for x in errs[-3:]):
                continue
            c, r = g["center"], g["r"]
            if not (r > 0):
                err(f"ребро {e['id']}: arc r <= 0")
            exp_from = (c[0] + r * math.cos(math.radians(g["a0"])), c[1] - r * math.sin(math.radians(g["a0"])))
            exp_to = (c[0] + r * math.cos(math.radians(g["a1"])), c[1] - r * math.sin(math.radians(g["a1"])))
            if math.hypot(exp_from[0] - a["x"], exp_from[1] - a["y"]) > 1.5 or math.hypot(exp_to[0] - b["x"], exp_to[1] - b["y"]) > 1.5:
                err(f"ребро {e['id']}: концы дуги не совпадают с узлами")

    # связность графа
    if node_list:
        adj = {n["id"]: [] for n in node_list}
        for e in edge_list:
            if e["from"] in adj and e["to"] in adj:
                adj[e["from"]].append(e["to"])
                adj[e["to"]].append(e["from"])
        seen = set()
        stack = [node_list[0]["id"]]
        while stack:
            u = stack.pop()
            if u in seen:
                continue
            seen.add(u)
            stack.extend(adj[u])
        for nid in adj:
            if nid not in seen:
                err(f"граф несвязен: узел {nid} недостижим")
        for r in plan["rooms"] + plan["places"]:
            if r.get("routable") and r.get("node") and r["node"] not in seen:
                err(f"{r['id']}: узел {r['node']} недостижим")

    # зоны
    for fid, fl in floors.items():
        z = fl.get("zones") or {}
        if not z.get("corridors"):
            err(f"этаж {fid}: нет corridor-зон")
        for s in z.get("stairs", []):
            if s.get("routable") and s.get("node") not in nodes:
                err(f"этаж {fid}: stairs {s.get('id')} routable, но node отсутствует")

    # контекст и происхождение
    riv = plan["context"].get("river", {}).get("poly")
    if not riv or len(riv) < 3:
        err("context.river.poly отсутствует или < 3 точек")
    else:
        for x, y in riv:
            if not (0 <= x <= W and 0 <= y <= H):
                err("context.river.poly вне поля")
                break
    src_ids = {s.get("id") for s in plan["provenance"].get("sources", [])}
    for sid in SOURCES:
        if sid not in src_ids:
            err(f"provenance.sources: нет источника {sid}")

    # независимые проверки маршрутов
    def route(a, b):
        return _dijkstra(plan, a, b)

    def floors_of(path):
        out = []
        for eid in path:
            f = edges[eid]["floor"]
            if not out or out[-1] != f:
                out.append(f)
        return out

    r = route("r:420", "r:427ю")
    if not r:
        err("маршрут 420→427ю не найден")
    else:
        _, es, ns = r
        if any(edges[e]["floor"] != 4 or edges[e]["kind"] == "stairs" for e in es):
            err("420→427ю: маршрут выходит за 4 этаж или использует лестницы")
        if "c:s:429ю" not in ns or "c:s:427ю" not in ns or ns.index("c:s:429ю") > ns.index("c:s:427ю"):
            err("420→427ю: не проходит c:s:429ю → c:s:427ю")

    r = route("r:420", "r:384")
    if not r:
        err("маршрут 420→384 не найден")
    else:
        _, es, ns = r
        v = [edges[e] for e in es if edges[e]["kind"] == "stairs"]
        if len(v) != 1 or (v[0]["stairs"]["fromFloor"], v[0]["stairs"]["toFloor"]) != (4, 3):
            err("420→384: ожидается один переход 4→3 по лестнице у 432")
        if "c:n3:390" not in ns or "r:384" not in ns or ns.index("c:n3:390") > ns.index("r:384"):
            err("420→384: не проходит c:n3:390 перед r:384")

    r = route("r:420", "r:219")
    if not r:
        err("маршрут 420→219 не найден")
    else:
        _, es, ns = r
        v = [edges[e] for e in es if edges[e]["kind"] == "stairs"]
        if len(v) != 2 or any((x["stairs"]["toFloor"] - x["stairs"]["fromFloor"]) != -1 for x in v):
            err("420→219: ожидается спуск 4→3→2 (два перехода)")
        if ns[-1] != "r:219":
            err("420→219: не заканчивается в r:219")

    r = route("ent:bauman", "iu:3")
    if not r:
        err("маршрут ent:bauman→iu:3 не найден")
    else:
        _, es, ns = r
        v = [edges[e] for e in es if edges[e]["kind"] == "stairs"]
        seq = [(x["stairs"]["fromFloor"], x["stairs"]["toFloor"]) for x in v]
        if seq != [(2, 4), (4, 5)]:
            err(f"ent:bauman→iu:3: ожидаются переходы 2→4 и 4→5, получено {seq}")
        for nid in ("c:s:429ю", "c:s:427ю", "c:s:417ю"):
            if nid not in ns:
                err(f"ent:bauman→iu:3: не проходит {nid}")
        if all(n in ns for n in ("c:s:429ю", "c:s:427ю", "c:s:417ю")) and not (ns.index("c:s:429ю") < ns.index("c:s:427ю") < ns.index("c:s:417ю")):
            err("ent:bauman→iu:3: неверный порядок южного циркуля")
        if ns[-1] != "iu:3":
            err("ent:bauman→iu:3: не заканчивается в iu:3")

    r = route("r:435", "r:406ю")
    if not r or any(edges[e]["floor"] != 4 for e in r[1]):
        err("435→406ю: маршрут не найден или выходит за 4 этаж")

    if route("r:406ю", "r:stolovaya_a") is not None:
        err("406ю→столовая: маршрут не должен существовать (нет подтверждённого входа)")

    # =====================================================================
    # Геометрия южной дуги: центр (300,596), углы 90→180°, 429ю сверху справа, 417ю снизу слева
    # =====================================================================
    ARC_S = (300.0, 596.0)
    R_COR_S = 74.0

    def _ang_from(c, n):
        return math.degrees(math.atan2(c[1] - n["y"], n["x"] - c[0]))

    south_order = ["429ю", "427ю", "425ю", "423ю", "421ю", "419ю", "417ю"]
    south_nodes = {num: nodes.get(f"c:s:{num}") for num in south_order}
    if any(v is None for v in south_nodes.values()):
        err("южная дуга: нет узлов c:s:* для всех аудиторий 429ю–417ю")
    else:
        prev_ang = None
        for num in south_order:
            n = south_nodes[num]
            d = math.hypot(n["x"] - ARC_S[0], n["y"] - ARC_S[1])
            if abs(d - R_COR_S) > 1.5:
                err(f"южная дуга: узел c:s:{num} не на радиусе {R_COR_S} (r={d:.1f})")
            ang = _ang_from(ARC_S, n)
            if not (90.0 <= ang <= 180.0):
                err(f"южная дуга: c:s:{num} вне сектора 90→180° (угол {ang:.1f}°)")
            if prev_ang is not None and ang <= prev_ang:
                err(f"южная дуга: порядок углов нарушен на c:s:{num} ({prev_ang:.1f}° → {ang:.1f}°)")
            prev_ang = ang
        n429, n417 = south_nodes["429ю"], south_nodes["417ю"]
        a429, a417 = _ang_from(ARC_S, n429), _ang_from(ARC_S, n417)
        if not (a429 < 110.0):
            err(f"южная дуга: 429ю должен быть у лестницы вверху справа (угол {a429:.1f}°)")
        if not (a417 > 160.0):
            err(f"южная дуга: 417ю должен быть у конца галереи внизу слева (угол {a417:.1f}°)")
        if not (n429["y"] < n417["y"] - 10 and n429["x"] > n417["x"] + 10):
            err("южная дуга: 429ю должен быть выше и правее 417ю")
    for nid, exp_ang in (("s:arc90", 90.0), ("s:arc180", 180.0)):
        n = nodes.get(nid)
        if not n:
            err(f"южная дуга: нет узла {nid}")
        else:
            exp = (ARC_S[0] + R_COR_S * math.cos(math.radians(exp_ang)),
                   ARC_S[1] - R_COR_S * math.sin(math.radians(exp_ang)))
            if math.hypot(n["x"] - exp[0], n["y"] - exp[1]) > 2.0:
                err(f"южная дуга: узел {nid} не в точке {exp_ang:.0f}°")
    s_arcs = [e for e in edge_list if e.get("leg") == "s_arc"]
    if not s_arcs:
        err("южная дуга: нет рёбер легенды s_arc")
    else:
        prev = None
        for e in s_arcs:
            g = e.get("geom") or {}
            if g.get("type") != "arc":
                err(f"ребро {e['id']}: s_arc должно быть дугой")
                continue
            if abs(g["center"][0] - ARC_S[0]) > 0.5 or abs(g["center"][1] - ARC_S[1]) > 0.5 or abs(g["r"] - R_COR_S) > 0.5:
                err(f"ребро {e['id']}: дуга s_arc не с центром (300,596) и r=74")
            if not (90.0 - 0.01 <= g["a0"] < g["a1"] <= 180.0 + 0.01):
                err(f"ребро {e['id']}: дуга s_arc должна идти по возрастанию углов в 90→180° (a0={g['a0']}, a1={g['a1']})")
            if prev is not None and abs(prev - g["a0"]) > 0.5:
                err(f"ребро {e['id']}: разрыв/перекрытие дуг s_arc ({prev} → {g['a0']})")
            prev = g["a1"]
        if s_arcs[0].get("geom", {}).get("type") == "arc" and abs(s_arcs[0]["geom"]["a0"] - 90.0) > 0.5:
            err("южная дуга: первая дуга s_arc должна начинаться с 90°")
        if s_arcs[-1].get("geom", {}).get("type") == "arc" and abs(s_arcs[-1]["geom"]["a1"] - 180.0) > 0.5:
            err("южная дуга: последняя дуга s_arc должна заканчиваться на 180°")

    # =====================================================================
    # Привязка подъёмов: 2→4 у 429ю, 4→5 у 417ю
    # =====================================================================
    e24, e45 = edges.get("e:iu:2-4"), edges.get("e:iu:4-5")
    if not e24:
        err("нет ребра e:iu:2-4 (подъём 2→4 у 429ю)")
    else:
        a, bb = nodes.get(e24["from"]), nodes.get(e24["to"])
        if not a or not bb or a["floor"] != 2 or bb["floor"] != 4:
            err("e:iu:2-4: должен соединять 2-й и 4-й этажи")
        elif "c:s:429ю" in nodes and math.hypot(bb["x"] - nodes["c:s:429ю"]["x"], bb["y"] - nodes["c:s:429ю"]["y"]) > 25:
            err("e:iu:2-4: подъём 2→4 должен быть у 429ю (верхний конец южной дуги)")
    if not e45:
        err("нет ребра e:iu:4-5 (подъём 4→5 у 417ю)")
    else:
        a, bb = nodes.get(e45["from"]), nodes.get(e45["to"])
        if not a or not bb or a["floor"] != 4 or bb["floor"] != 5:
            err("e:iu:4-5: должен соединять 4-й и 5-й этажи")
        elif "c:s:417ю" in nodes and math.hypot(a["x"] - nodes["c:s:417ю"]["x"], a["y"] - nodes["c:s:417ю"]["y"]) > 25:
            err("e:iu:4-5: подъём 4→5 должен быть у 417ю (конец южной дуги)")

    # =====================================================================
    # Геометрия рёбер и маршрутов (не только связность)
    # =====================================================================
    def _pt_in_poly(x, y, poly):
        inside = False
        n = len(poly)
        for i in range(n):
            x1, y1 = poly[i]
            x2, y2 = poly[(i + 1) % n]
            if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
                inside = not inside
        return inside

    for e in edge_list:
        if e.get("kind") in ("stairs", "stairs_access"):
            continue
        a, bb = nodes.get(e["from"]), nodes.get(e["to"])
        if not a or not bb:
            continue
        g = e.get("geom") or {"type": "line"}
        if g.get("type") == "arc":
            glen = g["r"] * abs(math.radians(g["a1"] - g["a0"]))
        else:
            glen = math.hypot(a["x"] - bb["x"], a["y"] - bb["y"])
        if abs(e["weight"] - glen) > max(0.75, 0.02 * glen):
            err(f"ребро {e['id']}: weight {e['weight']} ≠ геометрической длине {glen:.2f}")

    rooms_geo = [r for r in plan["rooms"] if r.get("poly")]
    for e in edge_list:
        if e.get("kind") in ("stairs", "stairs_access"):
            continue
        a, bb = nodes.get(e["from"]), nodes.get(e["to"])
        if not a or not bb:
            continue
        g = e.get("geom") or {"type": "line"}
        if g.get("type") == "arc":
            samples = []
            for k in range(1, 8):
                ang = math.radians(g["a0"] + (g["a1"] - g["a0"]) * k / 8.0)
                samples.append((g["center"][0] + g["r"] * math.cos(ang), g["center"][1] - g["r"] * math.sin(ang)))
        else:
            samples = [(a["x"] + (bb["x"] - a["x"]) * k / 5.0, a["y"] + (bb["y"] - a["y"]) * k / 5.0) for k in (1, 2, 3, 4)]
        hit = None
        for (sx, sy) in samples:
            for r in rooms_geo:
                if str(r["floor"]) != str(e["floor"]) or not _pt_in_poly(sx, sy, r["poly"]):
                    continue
                if e.get("kind") == "door" and (e["from"] == r["id"] or e["to"] == r["id"]):
                    continue
                hit = (r["id"], sx, sy)
                break
            if hit:
                break
        if hit:
            err(f"ребро {e['id']} проходит сквозь чужую комнату {hit[0]} ({hit[1]:.1f},{hit[2]:.1f})")

    def _route_polyline(es, ns):
        """Полилинии маршрута по этажам: список списков точек; межэтажные рёбра разрывают линию."""
        segs = []
        cur = []
        for idx, eid in enumerate(es):
            e = edges.get(eid)
            if not e:
                continue
            if e.get("kind") in ("stairs", "stairs_access"):
                if len(cur) > 1:
                    segs.append(cur)
                cur = []
                continue
            a, bb = nodes[e["from"]], nodes[e["to"]]
            g = e.get("geom") or {"type": "line"}
            # направление обхода ребра по последовательности узлов маршрута
            fwd = idx + 1 < len(ns) and ns[idx] == e["from"] and ns[idx + 1] == e["to"]
            rev = idx + 1 < len(ns) and ns[idx] == e["to"] and ns[idx + 1] == e["from"]
            if not fwd and not rev:
                fwd = True
            if g.get("type") == "arc":
                a0v, a1v = (g["a0"], g["a1"]) if fwd else (g["a1"], g["a0"])
                steps = 6
                for k in range(steps + 1):
                    ang = math.radians(a0v + (a1v - a0v) * k / steps)
                    cur.append((g["center"][0] + g["r"] * math.cos(ang), g["center"][1] - g["r"] * math.sin(ang)))
            else:
                cur.append((a["x"], a["y"]) if fwd else (bb["x"], bb["y"]))
                cur.append((bb["x"], bb["y"]) if fwd else (a["x"], a["y"]))
        if len(cur) > 1:
            segs.append(cur)
        out = []
        for seg in segs:
            o = []
            for p in seg:
                if not o or math.hypot(p[0] - o[-1][0], p[1] - o[-1][1]) > 0.5:
                    o.append(p)
            if len(o) > 1:
                out.append(o)
        return out

    def _check_route(es, ns, label):
        for poly in _route_polyline(es, ns):
            if len(poly) < 3:
                continue
            simp = [poly[0]]
            for p in poly[1:-1]:
                if math.hypot(p[0] - simp[-1][0], p[1] - simp[-1][1]) > 6.0:
                    simp.append(p)
            simp.append(poly[-1])
            for i in range(1, len(simp) - 1):
                p0, p1, p2 = simp[i - 1], simp[i], simp[i + 1]
                v1 = (p1[0] - p0[0], p1[1] - p0[1])
                v2 = (p2[0] - p1[0], p2[1] - p1[1])
                l1, l2 = math.hypot(*v1), math.hypot(*v2)
                if l1 < 1e-6 or l2 < 1e-6:
                    continue
                cosang = max(-1.0, min(1.0, (v1[0] * v2[0] + v1[1] * v2[1]) / (l1 * l2)))
                turn = math.degrees(math.acos(cosang))
                if turn > 115.0:
                    err(f"{label}: слишком резкий разворот {turn:.0f}° в точке ({p1[0]:.0f},{p1[1]:.0f}) — крюк")

    r = route("r:420", "r:427ю")
    if r:
        _check_route(r[1], r[2], "420→427ю")
        for poly in _route_polyline(r[1], r[2]):
            for cy in (floors.get("4", {}).get("zones") or {}).get("courtyards", []):
                if any(_pt_in_poly(sx, sy, cy["poly"]) for (sx, sy) in poly):
                    err(f"420→427ю: маршрут заходит во двор {cy['id']}")
    r = route("r:427ю", "r:420")
    if r:
        _check_route(r[1], r[2], "427ю→420")
    r = route("ent:bauman", "iu:3")
    if r:
        _check_route(r[1], r[2], "ent:bauman→iu:3")
    r = route("r:iu3", "pl:entrance_bauman")
    if r:
        _check_route(r[1], r[2], "iu:3→ent:bauman")

    # =====================================================================
    # Тексты подсказок и состав
    # =====================================================================
    import re as _re
    bad_patterns = [
        (r"войдите\s+в\s+(дверь|аудиторию|\d)", "«войдите в дверь/аудиторию»"),
        (r"вход\s+в\s+дверь", "«вход в дверь»"),
        (r"поверните\s+налево", "«поверните налево»"),
        (r"поверните\s+направо", "«поверните направо»"),
        (r"дверь\s+\d", "«дверь <номер>»"),
    ]

    def _check_text(txt, where):
        if not txt:
            return
        for pat, what in bad_patterns:
            if _re.search(pat, str(txt), _re.IGNORECASE):
                err(f"{where}: недопустимая формулировка {what}: {txt!r}")

    for l in plan["legs"]:
        for k in ("baseFwd", "baseRev", "suffixFwd", "suffixRev", "firstPrefixFwd", "landmarkFwd", "landmarkRev"):
            _check_text(l.get(k), f"легенда {l['id']}.{k}")
    for e in edge_list:
        st = e.get("stairs") or {}
        for k in ("labelFwd", "labelRev", "landmark"):
            _check_text(st.get(k), f"ребро {e['id']}.{k}")
    c4 = (floors.get("4") or {}).get("coverage") or {}
    if "18 аудиторий" not in (c4.get("summary") or ""):
        err("coverage4.summary: должно быть «18 аудиторий»")
    r427 = next((x for x in plan["rooms"] if x.get("number") == "427ю"), None)
    if r427 is not None and (r427.get("dept") or "") == "ИУ":
        err("427ю: неверная кафедра «ИУ»")

    return errs


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    path = Path(argv[0]) if argv else DEFAULT
    try:
        plan = json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001
        print(f"FAIL: не удалось прочитать {path}: {exc}")
        return 1
    errs = validate(plan)
    if errs:
        print(f"FAIL: {len(errs)} ошибок в {path}")
        for e in errs:
            print(" -", e)
        return 1
    print(f"OK: {path.name} — {len(plan['rooms'])} аудиторий, {len(plan['graph']['nodes'])} узлов, {len(plan['graph']['edges'])} рёбер, {len(plan['legs'])} легенд; маршруты проверены")
    return 0


if __name__ == "__main__":
    sys.exit(main())
