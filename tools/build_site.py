#!/usr/bin/env python3
"""Сборка public/data/site-layout.json — посадочные данные корпусов кампуса.

Два режима:
1) Есть .studio/nav-ref/layout.md (пространственная ведомость Astra): парсим таблицу
   (id building_id, название, ссылки w/r на контуры OSM, координаты точек, этажи,
   ориентировочные размеры) и собираем site-layout v2 в метрах (проекция layout.md:
   x = (lon - 37.685) * 62770, y = (55.766 - lat) * 111320; x восток, y юг).
   Контуры берутся из OSM ways/relations (outer-кольца сшиваются по узлам, holes отдельно).
   Здания 6 и 9 (снесены) в site-layout не включаются.
2) Нет layout.md: прежняя схематическая раскладка из public/data/campus.json
   (units:"site", center {650,380}, 31 корпус) — обратная совместимость.

Только стандартная библиотека Python 3.9. Запуск:
    python3 tools/build_site.py [--layout PATH] [--osm PATH] [--campus PATH] [--out PATH]
"""
from __future__ import annotations

import argparse
import json
import math
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STUDIO = ROOT.parent / ".studio" / "nav-ref"
LAYOUT = STUDIO / "layout.md"
OSM = STUDIO / "osm.json"
CAMPUS = ROOT / "public" / "data" / "campus.json"
OUT = ROOT / "public" / "data" / "site-layout.json"

import build_osm_context as geo  # noqa: E402  (тот же каталог tools/)

# ---------------------------------------------------------------------------
# запасная схематическая раскладка (как в build_layout.py, не меняем формат)
# ---------------------------------------------------------------------------

PROFILE = {
    "A1": {"height": 22, "kind": "guk", "label": "ГУК", "priority": 1},
    "A2": {"height": 18, "kind": "edu", "label": "МТ", "priority": 2},
    "A3": {"height": 17, "kind": "edu", "label": "ИБМ", "priority": 2},
    "B1": {"height": 16, "kind": "edu", "label": "Химлаб", "priority": 2},
    "B2": {"height": 15, "kind": "edu", "label": "Квантум Парк", "priority": 2},
    "B3": {"height": 14, "kind": "edu", "label": "Фанагорийский дворец", "priority": 3},
    "B4": {"height": 16, "kind": "edu", "label": "Конгресс-холл", "priority": 2},
    "B5": {"height": 15, "kind": "edu", "label": "Технологии защиты природы", "priority": 3},
    "B6": {"height": 14, "kind": "edu", "label": "Цифровое материаловедение", "priority": 3},
    "B7": {"height": 15, "kind": "edu", "label": "ИТ-кластер", "priority": 3},
    "B8": {"height": 16, "kind": "edu", "label": "ФИЦ", "priority": 3},
    "B9": {"height": 15, "kind": "edu", "label": "ПИШ", "priority": 2},
    "C1": {"height": 13, "kind": "edu", "label": "Медицинский центр", "priority": 3},
    "C2": {"height": 14, "kind": "edu", "label": "БМТ", "priority": 3},
    "C3": {"height": 15, "kind": "edu", "label": "Роботоцентр", "priority": 2},
    "C4": {"height": 24, "kind": "dorm", "label": "Общежитие №1", "priority": 2},
    "C5": {"height": 20, "kind": "edu", "label": "Липгарт", "priority": 3},
    "C6": {"height": 18, "kind": "edu", "label": "НТС", "priority": 3},
    "D1": {"height": 18, "kind": "edu", "label": "Энерго", "priority": 2},
    "D2": {"height": 18, "kind": "edu", "label": "СМ", "priority": 2},
    "D3": {"height": 24, "kind": "dorm", "label": "Общ. №10", "priority": 3},
    "D4": {"height": 24, "kind": "dorm", "label": "Общ. №11", "priority": 3},
    "E1": {"height": 30, "kind": "edu", "label": "УЛК", "priority": 1},
    "E2": {"height": 26, "kind": "dorm", "label": "Общ. №16", "priority": 3},
    "E3": {"height": 26, "kind": "dorm", "label": "Общ. №17", "priority": 3},
    "E4": {"height": 26, "kind": "dorm", "label": "Общ. №18", "priority": 3},
    "F1": {"height": 24, "kind": "dorm", "label": "Спектр", "priority": 2},
    "F2": {"height": 24, "kind": "dorm", "label": "Парус", "priority": 2},
    "F3": {"height": 18, "kind": "edu", "label": "СК", "priority": 2},
    "F4": {"height": 24, "kind": "dorm", "label": "Общ. №2", "priority": 3},
    "G": {"height": 9, "kind": "sport", "label": "Стадион «Металлург»", "priority": 1},
}


def build_fallback(campus_path, out_path):
    campus = json.loads(Path(campus_path).read_text(encoding="utf-8"))
    buildings = []
    for b in campus["buildings"]:
        prof = PROFILE.get(b["id"], {"height": 15, "kind": "edu", "label": b["name"], "priority": 3})
        buildings.append({
            "key": b["id"], "block": b.get("block", b["id"]), "code": b["code"],
            "name": b["name"], "full": b["full"], "cluster": b["cluster"],
            "x": b["cx"], "y": b["cy"], "w": b["w"], "d": b["h"], "rot": b["rot"],
            "address": b.get("address"), "addressConfirmed": bool(b.get("addressConfirmed")),
            "yandex": b.get("yandex"), "howTo": b.get("howTo") or "", "note": b.get("note") or "",
            "plan": b.get("plan"),
            **prof,
        })
    out = {
        "schema": "navigator.site-layout/1",
        "source": "Схематическая раскладка по официальной карте кампуса (campus.json). Заменяется таблицей layout.md от Astra (x восток, y юг, метры от центра кампуса).",
        "units": "site",
        "center": {"x": 650, "y": 380},
        "buildings": buildings,
    }
    Path(out_path).write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"site-layout.json (fallback, layout.md нет): {len(buildings)} buildings, {Path(out_path).stat().st_size} bytes")


# ---------------------------------------------------------------------------
# парсинг layout.md Astra
# ---------------------------------------------------------------------------

NUM_RE = r"[-−–‑]?\d+(?:[.,]\d+)?"
COORD_RE = re.compile(r"\(\s*(" + NUM_RE + r")\s*,\s*(" + NUM_RE + r")\s*\)")
REF_RE = re.compile(r"\b([wr])(\d{4,})\b")
SIZE_RE = re.compile(r"(\d+)\s*[×xх]\s*(\d+)")
FLOOR_RE = re.compile(r"(\d+)\s*(?:и\s*(\d+)\s*)?(?:этаж|уровн)", re.IGNORECASE)


def to_float(s):
    s = s.replace("−", "-").replace("–", "-").replace("‑", "-").replace(",", ".")
    m = re.search(r"-?\d+(?:\.\d+)?", s)
    return float(m.group(0)) if m else None


def norm_cell(s):
    return s.replace("\u2011", "-").replace("\u2013", "-").replace("\u2212", "-").replace("\u00a0", " ")


def parse_layout_table(path):
    """Возвращает (rows, archive_ids). Каждая строка: dict(id, name, refs, coord, size, floors)."""
    text = Path(path).read_text(encoding="utf-8")
    lines = text.splitlines()
    rows = []
    archive_ids = []
    header_seen = False
    for line in lines:
        s = line.strip()
        if not s.startswith("|"):
            continue
        cells = [c.strip() for c in s.strip("|").split("|")]
        if len(cells) < 3:
            continue
        if all(re.fullmatch(r":?-{2,}:?", c.replace(" ", "")) for c in cells):
            continue
        first = norm_cell(re.sub(r"[*`]", "", cells[0])).strip()
        if not header_seen and not re.match(r"^[\d,\s]+$", first):
            header_seen = True
            continue
        if not re.match(r"^[\d,\s]+$", first):
            continue
        ids = [int(x) for x in re.findall(r"\d+", first)]
        if not ids:
            continue
        label_cell = norm_cell(re.sub(r"[*`]", "", cells[1])).strip()
        geo_cell = norm_cell(re.sub(r"[*`]", "", cells[2])).strip()
        other_cell = " ".join(norm_cell(c) for c in cells[3:])
        all_cells = " ".join([label_cell, geo_cell, other_cell])

        # архив / снесённые
        low = all_cells.lower()
        if "архив" in low or "снесен" in low or "снесён" in low:
            archive_ids.extend(ids)
            continue

        # название: «А1 · Слободской дворец» -> «Слободской дворец»
        name = label_cell
        if "·" in name:
            name = name.split("·", 1)[1].strip()
        name = re.sub(r"\s+", " ", name).strip(" ,;")

        refs = [(m.group(1), int(m.group(2))) for m in REF_RE.finditer(geo_cell)]
        # координаты: первая пара в геометрии
        coord = None
        cm = COORD_RE.search(geo_cell)
        if cm:
            x = to_float(cm.group(1))
            y = to_float(cm.group(2))
            if x is not None and y is not None:
                coord = (x, y)
        size = None
        sm = SIZE_RE.search(geo_cell)
        if sm:
            size = (int(sm.group(1)), int(sm.group(2)))
        floors = None
        fm = FLOOR_RE.search(all_cells)
        if fm:
            nums = [int(g) for g in fm.groups() if g is not None]
            floors = max(nums)
        rows.append({"id": ids[0], "ids": ids, "name": name, "refs": refs, "coord": coord, "size": size, "floors": floors})
    return rows, sorted(set(archive_ids))


# ---------------------------------------------------------------------------
# контуры из OSM
# ---------------------------------------------------------------------------

GUK_IDS = {15, 19, 21, 22, 17}
GUK_PARTS = {15, 19, 21, 22}
STUB_IDS = {17, 13, 14}
E1_IDS = {3, 4}
DORM_IDS = {18}

# Стилизованная высота (м), согласована с layout.md/lead: не 1:1 с этажами
HEIGHT_BY_ID = {
    15: 13, 19: 50, 21: 20, 22: 23, 17: 8,
    2: 10, 3: 14, 4: 14, 5: 12, 8: 19, 13: 6, 14: 8,
    38: 16, 47: 20, 37: 11, 45: 20, 39: 20,
    10: 16, 11: 20, 28: 16, 29: 20,
    12: 23, 7: 30, 18: 11, 20: 36,
}
DEFAULT_SIZE = (14, 10)


def way_ring(snap, wid, tol=0.4):
    pts = snap.way_points(wid)
    if not pts or len(pts) < 4:
        return None
    if geo.dist2(pts[0], pts[-1]) < 0.01:
        pts = pts[:-1]
    if len(pts) < 3:
        return None
    simp = geo.simplify_ring(pts + [pts[0]], tol)
    if not simp:
        return None
    return geo.finish_ring(simp, min_area=0.5)


def relation_parts(snap, rid, tol=0.4):
    rel = snap.relations.get(rid)
    if not rel:
        return None, []
    outer_node_rings, inner_node_rings, incomplete = geo.relation_rings(rel, snap)
    if incomplete or not outer_node_rings:
        return None, []
    outers = []
    for rm in outer_node_rings:
        coords = []
        ok = True
        for nid in rm:
            ll = snap.nodes.get(nid)
            if ll is None:
                ok = False
                break
            coords.append(geo.project_latlon(ll[0], ll[1]))
        if not ok or len(coords) < 4:
            continue
        if geo.dist2(coords[0], coords[-1]) < 0.01:
            coords = coords[:-1]
        simp = geo.simplify_ring(coords + [coords[0]], tol)
        ring = geo.finish_ring(simp, min_area=0.5) if simp else None
        if ring:
            outers.append(ring)
    inners = []
    for rm in inner_node_rings:
        coords = []
        ok = True
        for nid in rm:
            ll = snap.nodes.get(nid)
            if ll is None:
                ok = False
                break
            coords.append(geo.project_latlon(ll[0], ll[1]))
        if not ok or len(coords) < 4:
            continue
        if geo.dist2(coords[0], coords[-1]) < 0.01:
            coords = coords[:-1]
        simp = geo.simplify_ring(coords + [coords[0]], tol)
        ring = geo.finish_ring(simp, min_area=0.5) if simp else None
        if ring:
            inners.append(ring)
    parts = []
    for outer in outers:
        holes = []
        for h in inners:
            if geo.point_in_ring(h[0], outer[:-1]):
                if geo.ring_area(h) > 0:
                    h.reverse()
                holes.append(h)
        parts.append({"outer": outer, "holes": holes})
    return parts, outers


def rect_ring(cx, cy, w, d):
    hw, hd = w / 2.0, d / 2.0
    pts = [(cx - hw, cy - hd), (cx + hw, cy - hd), (cx + hw, cy + hd), (cx - hw, cy + hd), (cx - hw, cy - hd)]
    return [geo.round_pt(p) for p in pts]


def osm_levels(snap, refs):
    """building:levels из OSM для way/relation (первое найденное)."""
    for typ, ref in refs:
        tags = {}
        if typ == "w":
            w = snap.ways.get(ref)
            if w:
                tags = w.get("tags", {})
        else:
            r = snap.relations.get(ref)
            if r:
                tags = r.get("tags", {})
        v = geo.clean_num(geo.parse_number(tags.get("building:levels")))
        if v is not None:
            return v
    return None


def build_from_layout(layout_path, osm_path, out_path):
    rows, archive_ids = parse_layout_table(layout_path)
    if not rows:
        raise SystemExit(f"layout.md найден ({layout_path}), но таблица привязок не распознана — site-layout.json не перезаписан")
    snap = geo.OsmSnapshot(osm_path)

    groups = [
        {"key": "guk", "label": "ГУК", "labelAt": [24, -40], "priority": 1},
        {"key": "e1", "label": "Э-1", "labelAt": [79, -46], "priority": 2},
    ]

    buildings = []
    problems = []
    for row in rows:
        aid = row["id"]
        if aid in archive_ids:
            continue
        refs = row["refs"]
        parts = []
        contour_source = "layout.md"
        center = None

        if refs:
            contour_source = "+".join(f"{t}{i}" for t, i in refs)
            for typ, ref in refs:
                if typ == "w":
                    ring = way_ring(snap, ref)
                    if ring:
                        parts.append({"outer": ring, "holes": []})
                    else:
                        problems.append(f"id {aid}: way {ref} не дал контура")
                else:
                    rp, outers = relation_parts(snap, ref)
                    if rp:
                        parts.extend(rp)
                    else:
                        problems.append(f"id {aid}: relation {ref} не собран (неполные/битые кольца)")

        if not parts:
            # точечная посадка: прямоугольник вокруг координаты
            if row["coord"] is None:
                problems.append(f"id {aid}: нет ни контура, ни координаты — пропущен")
                continue
            cx, cy = row["coord"]
            w, d = row["size"] if row["size"] else DEFAULT_SIZE
            contour_source = f"stub:{w}x{d}"
            parts = [{"outer": rect_ring(cx, cy, w, d), "holes": []}]
            center = [round(cx, 1) + 0.0, round(cy, 1) + 0.0]
        elif row["coord"] is not None and aid in E1_IDS:
            # 3 и 4 — один контур w131182228, разные листы/точки привязки
            center = [round(row["coord"][0], 1) + 0.0, round(row["coord"][1], 1) + 0.0]
        else:
            # центр контура — по крупнейшей части (с поправкой на дворы — для ГУК части раздельные)
            main = max(parts, key=lambda pt: abs(geo.ring_area(pt["outer"])))
            c = geo.polygon_centroid(main["outer"])
            center = [round(c[0], 1) + 0.0, round(c[1], 1) + 0.0]

        # этажи
        floors = row["floors"]
        if floors is None:
            floors = osm_levels(snap, refs)
        if aid in STUB_IDS:
            floors = row["floors"] if row["floors"] is not None else None
        # высота
        height = HEIGHT_BY_ID.get(aid)
        if height is None:
            height = 10

        # группа / тип
        if aid in GUK_IDS:
            group = "guk"
        elif aid in E1_IDS:
            group = "e1"
        else:
            group = None
        if aid in GUK_PARTS:
            kind = "guk-part"
        elif aid in STUB_IDS:
            kind = "stub"
        elif aid in DORM_IDS:
            kind = "dorm"
        else:
            kind = "edu"

        rec = {
            "atlasId": aid,
            "key": f"atlas:{aid}",
            "group": group,
            "name": row["name"],
            "label": None,
            "kind": kind,
            "floors": floors,
            "height": height,
            "outer": parts[0]["outer"],
            "holes": parts[0]["holes"] if parts[0]["holes"] else None,
            "center": center,
            "priority": 2 if aid in (3, 4) else 3,
            "archive": False,
            "contourSource": contour_source,
        }
        if len(parts) > 1:
            rec["parts"] = [{"outer": p["outer"], "holes": p["holes"]} for p in parts]
        buildings.append(rec)

    buildings.sort(key=lambda b: b["atlasId"])

    out = {
        "schema": "navigator.site-layout/2",
        "units": "m",
        "center": {"x": 0, "y": 0},
        "worldScale": 0.8,
        "source": "layout.md Astra + OSM",
        "groups": groups,
        "buildings": buildings,
    }
    Path(out_path).write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"site-layout.json v2: {len(buildings)} buildings, {Path(out_path).stat().st_size} bytes; archive ids: {archive_ids}")
    if problems:
        print("  проблемы:")
        for p in problems:
            print("   -", p)
    return out, problems


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--layout", default=str(LAYOUT))
    ap.add_argument("--osm", default=str(OSM))
    ap.add_argument("--campus", default=str(CAMPUS))
    ap.add_argument("--out", default=str(OUT))
    args = ap.parse_args()

    if Path(args.layout).exists():
        build_from_layout(args.layout, args.osm, args.out)
    else:
        build_fallback(args.campus, args.out)


if __name__ == "__main__":
    main()
