#!/usr/bin/env python3
"""Сборка публичных данных схемы ГУК (navigator/public/data/plan.json).

Данные основаны на официальных публичных схемах:
  * «Карта МГТУ им. Н.Э. Баумана» — схема этажей ГУК (2/3/4 этаж, циркули, 420–432, 417ю–429ю);
  * «Главное здание» — силуэт ГУК (крылья, дворы, 406ю/413ю/424ю, 540/Профком 435, Красная площадь);
  * bmstu.ru/for-students/navigation — правила номеров аудиторий.

Геометрия — авторская схематическая привязка в условных единицах плана (1200×800,
x вправо, y вниз; Северное крыло справа, Южное слева — как на первоисточнике).
Запуск:  python3 tools/build_plan.py            (из каталога navigator/)
"""
from __future__ import annotations

import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "data" / "plan.json"
PREVIEW = ROOT.parent / ".studio" / "qa" / "navigator" / "plan-preview.svg"

W, H = 1200, 800

# --- геометрия циркулей -----------------------------------------------------
ARC_CN = (905.0, 596.0)   # Северное крыло (справа)
ARC_CS = (300.0, 596.0)   # Южное крыло (слева)
R_COR_IN, R_COR_OUT, R_ROOM_OUT = 52.0, 94.0, 180.0
R_COR = 74.0              # осевая коридора циркуля
ROOM_A0, ROOM_A1 = 2.0, 88.0
# Южный циркуль — зеркально северному: левый верхний квадрант (90→180°), y вниз.
# 429ю — сверху справа у лестницы (≈90°), 417ю — снизу слева у конца галереи (≈180°).
SOUTH_A0, SOUTH_A1 = 180.0 - ROOM_A1, 180.0 - ROOM_A0
R_ENTRY = R_COR_OUT + 6.0  # точка входа внутри аудитории (у коридора)
R_LABEL = (R_COR_OUT + R_ROOM_OUT) / 2.0


def rad(a: float) -> float:
    return math.radians(a)


def arc_pt(c, r, a):
    return [round(c[0] + r * math.cos(rad(a)), 2), round(c[1] - r * math.sin(rad(a)), 2)]


def arc_poly(c, r0, r1, a0, a1, n=8):
    pts = [arc_pt(c, r1, a0 + (a1 - a0) * i / n) for i in range(n + 1)]
    pts += [arc_pt(c, r0, a1 - (a1 - a0) * i / n) for i in range(n + 1)]
    return pts


def rect(x0, y0, x1, y1):
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]


def dist(a, b):
    return math.hypot(a[0] - b[0], a[1] - b[1])


# --- комнаты (состав по официальным схемам) ---------------------------------
NORTH4 = [("420", "ФН"), ("422", "РК"), ("424", "СМ"), ("426", "АК и РКТ"),
          ("428", "Целевой приём"), ("430", "Э"), ("432", "МТ")]
SOUTH4 = [("429ю", "ИУ"), ("427ю", None), ("425ю", "ПС и РТ"), ("423ю", "ЮР"),
          ("421ю", None), ("419ю", "РЛ и БМТ"), ("417ю", "ИБМ")]
NORTH3 = [("384", "Э (м)"), ("386", "ФН (м)"), ("388", "СМ (м)"), ("390", "СРН")]

NOTES = {
    "421ю": "Номер виден на официальной схеме (циркуль Южного крыла); подпись кафедры на схеме отсутствует.",
    "406ю": "Блок на силуэте «Главное здание» (крайняя левая часть Южного крыла).",
    "413ю": "Блок на силуэте «Главное здание» (нижняя галерея Южного крыла).",
    "424ю": "Блок на силуэте «Главное здание» (нижняя галерея Южного крыла, рядом с 413ю).",
    "435": "Блок «Профком 435» на силуэте «Главное здание» (зелёный = 4 этаж).",
    "384": "Северный циркуль, 3 этаж (внешняя подпись на схеме этажей).",
    "386": "Северный циркуль, 3 этаж (внешняя подпись на схеме этажей).",
    "388": "Северный циркуль, 3 этаж (внешняя подпись на схеме этажей).",
    "390": "Северный циркуль, 3 этаж (внешняя подпись на схеме этажей).",
    "219": "Блок на силуэте «Главное здание» (синий = 2 этаж); привязка к переходу у Красной площади — по схеме.",
    "225": "Блок на силуэте «Главное здание» (синий = 2 этаж); привязка к центральному корпусу — по схеме.",
}


class Builder:
    def __init__(self):
        self.rooms = []        # all rooms, flat (with floor)
        self.places = []
        self.nodes = {}
        self.edges = []
        self._edge_ids = set()

    # ---- graph helpers ----
    def node(self, nid, x, y, floor, kind="corridor", **kw):
        if nid in self.nodes:
            raise ValueError(f"duplicate node {nid}")
        self.nodes[nid] = {"id": nid, "x": round(float(x), 2), "y": round(float(y), 2),
                           "floor": floor, "kind": kind, **kw}
        return nid

    def edge(self, eid, a, b, floor, kind="corridor", leg=None, geom=None, weight=None, **kw):
        if eid in self._edge_ids:
            raise ValueError(f"duplicate edge {eid}")
        self._edge_ids.add(eid)
        na, nb = self.nodes[a], self.nodes[b]
        if geom is None:
            geom = {"type": "line"}
        if weight is None:
            if geom.get("type") == "arc":
                weight = geom["r"] * abs(rad(geom["a1"] - geom["a0"]))
            else:
                weight = dist((na["x"], na["y"]), (nb["x"], nb["y"]))
        e = {"id": eid, "from": a, "to": b, "floor": floor, "kind": kind,
             "weight": round(float(weight), 2), "geom": geom}
        if leg:
            e["leg"] = leg
        e.update(kw)
        self.edges.append(e)
        return e

    # ---- room helpers ----
    def room(self, floor, rid, number, title, dept=None, wing="north", kind="room",
             poly=None, label=None, entry=None, node=None, routable=False,
             accuracy="схема", provenance="6499", note=None, aliases=None, short=None, **extra):
        r = {"id": rid, "floor": floor, "number": number, "title": title,
             "short": short or (number if number else title), "dept": dept,
             "wing": wing, "kind": kind, "poly": poly, "label": label,
             "entry": entry, "node": node, "routable": bool(routable),
             "accuracy": accuracy, "provenance": provenance}
        if note:
            r["note"] = note
        if aliases:
            r["aliases"] = aliases
        r.update(extra)
        self.rooms.append(r)
        return r

    def add_arc_rooms(self, floor, center, wing, spec, provenance="6499", accuracy="схема",
                      a_start=ROOM_A0, a_end=ROOM_A1, label_angle_shift=0.0):
        n = len(spec)
        step = (a_end - a_start) / n
        mids = []
        for i, (number, dept) in enumerate(spec):
            a0 = a_start + i * step
            a1 = a0 + step
            mid = (a0 + a1) / 2.0
            mids.append(mid)
            rid = f"r:{number}"
            self.node(rid, *arc_pt(center, R_ENTRY, mid), floor, kind="room", room=number)
            poly = arc_poly(center, R_COR_OUT, R_ROOM_OUT, a0, a1, 6)
            title = f"Аудитория {number}"
            note = NOTES.get(number)
            if number == "421ю":
                note = NOTES["421ю"]
            self.room(floor, rid, number, title, dept=dept, wing=wing,
                      poly=poly,
                      label={"x": arc_pt(center, R_LABEL, mid)[0], "y": arc_pt(center, R_LABEL, mid)[1],
                             "angle": round(-mid + label_angle_shift, 2), "size": "md"},
                      entry={"x": arc_pt(center, R_ENTRY, mid)[0], "y": arc_pt(center, R_ENTRY, mid)[1]},
                      node=rid, routable=True, accuracy=accuracy, provenance=provenance,
                      note=note, arc={"center": list(center), "a0": round(a0, 3), "a1": round(a1, 3)})
        return mids

    def add_rect_room(self, floor, rid, number, title, dept, wing, x0, y0, x1, y1,
                      entry=None, side="top", label=None, kind="room", routable=False,
                      accuracy="схема (силуэт)", provenance="64b94", note=None, **extra):
        cx, cy = (x0 + x1) / 2.0, (y0 + y1) / 2.0
        if entry is None:
            entry = {"top": (cx, y0 + 8), "bottom": (cx, y1 - 8),
                     "left": (x0 + 8, cy), "right": (x1 - 8, cy)}[side]
            entry = {"x": round(entry[0], 2), "y": round(entry[1], 2)}
        if label is None:
            label = {"x": cx, "y": cy, "angle": 0, "size": "md"}
        if routable:
            self.node(rid, entry["x"], entry["y"], floor, kind="room", room=number or rid)
        if number is None and note is None:
            note = NOTES.get(str(rid))
        self.room(floor, rid, number, title, dept=dept, wing=wing, kind=kind,
                  poly=rect(x0, y0, x1, y1), label=label, entry=entry,
                  node=rid if routable else None, routable=routable,
                  accuracy=accuracy, provenance=provenance, note=note, **extra)
        return {"x": (x0 + x1) / 2.0, "y": (y0 + y1) / 2.0}


# --- общие зоны крыльев ------------------------------------------------------
def base_mass():
    m = []
    # Южное крыло
    m.append({"id": "m_s_left", "kind": "bar", "wing": "south", "poly": rect(56, 196, 136, 676)})
    m.append({"id": "m_s_top", "kind": "bar", "wing": "south", "poly": rect(136, 196, 440, 262)})
    m.append({"id": "m_s_conn", "kind": "connector", "wing": "south", "poly": rect(388, 262, 440, 494)})
    m.append({"id": "m_s_bottom", "kind": "bar", "wing": "south", "poly": rect(136, 588, 316, 676)})
    # Северное крыло
    m.append({"id": "m_n_right", "kind": "bar", "wing": "north", "poly": rect(1086, 128, 1148, 648)})
    m.append({"id": "m_n_bottom", "kind": "bar", "wing": "north", "poly": rect(1060, 588, 1086, 648)})
    m.append({"id": "m_n_top_a", "kind": "bar", "wing": "north", "poly": rect(870, 128, 1086, 188)})
    m.append({"id": "m_n_top_b", "kind": "bar", "wing": "north", "poly": rect(760, 206, 1086, 262)})
    m.append({"id": "m_n_conn", "kind": "connector", "wing": "north", "poly": rect(760, 262, 812, 494)})
    # Центральный корпус (кольцо вокруг двора)
    m.append({"id": "m_c_top", "kind": "block", "wing": "central", "poly": rect(486, 170, 714, 264)})
    m.append({"id": "m_c_left", "kind": "block", "wing": "central", "poly": rect(486, 264, 546, 392)})
    m.append({"id": "m_c_right", "kind": "block", "wing": "central", "poly": rect(654, 264, 714, 392)})
    m.append({"id": "m_c_bottom", "kind": "block", "wing": "central", "poly": rect(486, 392, 714, 470)})
    m.append({"id": "m_c_annex", "kind": "annex", "wing": "central", "poly": rect(560, 138, 640, 170)})
    m.append({"id": "m_c_lower", "kind": "block", "wing": "central", "poly": rect(512, 552, 688, 604)})
    m.append({"id": "m_lift_l", "kind": "lift", "wing": "central", "poly": rect(506, 476, 556, 508), "label": "Лифт"})
    m.append({"id": "m_lift_r", "kind": "lift", "wing": "central", "poly": rect(644, 476, 694, 508), "label": "Лифт"})
    return m


def common_context():
    river_poly = [
        [0, 730], [140, 728], [300, 734], [470, 744], [640, 750], [800, 748],
        [960, 740], [1080, 732], [1200, 726],
        [1200, 766], [1080, 772], [960, 780], [800, 788], [640, 790], [470, 784],
        [300, 774], [140, 768], [0, 770],
    ]
    bank_poly = [
        [0, 716], [140, 714], [300, 720], [470, 730], [640, 736], [800, 734],
        [960, 726], [1080, 718], [1200, 712], [1200, 726], [1080, 732], [960, 740],
        [800, 748], [640, 750], [470, 744], [300, 734], [140, 728], [0, 730],
    ]
    trees = [
        # Южный двор
        {"x": 178, "y": 318, "r": 17, "tone": "a"}, {"x": 222, "y": 300, "r": 13, "tone": "b"},
        {"x": 262, "y": 342, "r": 16, "tone": "a"}, {"x": 176, "y": 420, "r": 14, "tone": "b"},
        {"x": 222, "y": 396, "r": 18, "tone": "a"}, {"x": 170, "y": 530, "r": 15, "tone": "a"},
        {"x": 206, "y": 560, "r": 11, "tone": "b"},
        # Северный двор
        {"x": 872, "y": 318, "r": 16, "tone": "a"}, {"x": 930, "y": 300, "r": 18, "tone": "b"},
        {"x": 1000, "y": 322, "r": 13, "tone": "a"}, {"x": 1052, "y": 350, "r": 15, "tone": "b"},
        {"x": 870, "y": 386, "r": 13, "tone": "b"}, {"x": 922, "y": 372, "r": 16, "tone": "a"},
        {"x": 1040, "y": 430, "r": 12, "tone": "a"},
        # Набережная и внешние группы
        {"x": 132, "y": 700, "r": 15, "tone": "a"}, {"x": 210, "y": 696, "r": 11, "tone": "b"},
        {"x": 372, "y": 700, "r": 14, "tone": "a"}, {"x": 452, "y": 696, "r": 11, "tone": "b"},
        {"x": 742, "y": 696, "r": 12, "tone": "b"}, {"x": 838, "y": 700, "r": 15, "tone": "a"},
        {"x": 922, "y": 698, "r": 11, "tone": "b"}, {"x": 1092, "y": 700, "r": 14, "tone": "a"},
        {"x": 38, "y": 660, "r": 14, "tone": "a"}, {"x": 40, "y": 712, "r": 10, "tone": "b"},
        {"x": 1168, "y": 668, "r": 13, "tone": "a"}, {"x": 1164, "y": 706, "r": 10, "tone": "b"},
        {"x": 330, "y": 108, "r": 13, "tone": "a"}, {"x": 372, "y": 92, "r": 10, "tone": "b"},
    ]
    ctx = {
        "river": {"label": "Яуза", "poly": river_poly, "bank": bank_poly},
        "paths": [
            {"id": "p_promenade", "kind": "promenade", "poly": rect(0, 700, 1200, 714)},
            {"id": "p_center", "kind": "path", "poly": rect(590, 604, 610, 702)},
            {"id": "p_south", "kind": "path", "poly": rect(160, 676, 174, 702)},
            {"id": "p_north", "kind": "path", "poly": rect(1104, 648, 1118, 702)},
            {"id": "p_west", "kind": "path", "poly": rect(46, 196, 56, 702)},
        ],
        "blocks": [
            {"id": "ctx_proh2", "poly": rect(40, 34, 104, 78), "label": "2-я проходная", "labelAt": {"x": 72, "y": 24}},
            {"id": "ctx_proh1", "poly": rect(1096, 34, 1160, 78), "label": "1-я проходная", "labelAt": {"x": 1128, "y": 24}},
            {"id": "ctx_w1", "poly": rect(6, 318, 34, 430), "quiet": True},
            {"id": "ctx_w2", "poly": rect(1158, 280, 1194, 380), "quiet": True},
        ],
        "trees": trees,
        "labels": [
            {"text": "Красная площадь", "x": 786, "y": 176, "kind": "place", "size": "sm"},
            {"text": "2-я Бауманская ул.", "x": 420, "y": 20, "kind": "street", "size": "sm"},
            {"text": "Яуза", "x": 1008, "y": 760, "kind": "river", "size": "md"},
            {"text": "Лефортовская наб.", "x": 168, "y": 760, "kind": "street", "size": "sm"},
        ],
    }
    return ctx


def rect_x_room(b, floor, rid, number, title, dept, wing, x0, y0, x1, y1, **kw):
    return b.add_rect_room(floor, rid, number, title, dept, wing, x0, y0, x1, y1, **kw)


def corridor_zone(cid, poly, kind, **kw):
    z = {"id": cid, "poly": poly, "kind": kind}
    z.update(kw)
    return z


def stair_zone(sid, x0, y0, x1, y1, treads="x", label="Лестница", routable=False, **kw):
    z = {"id": sid, "poly": rect(x0, y0, x1, y1), "treads": treads, "label": label, "routable": routable}
    z.update(kw)
    return z


def build():
    b = Builder()

    # =====================================================================
    # 4 ЭТАЖ
    # =====================================================================
    F = 4
    mids_n4 = b.add_arc_rooms(F, ARC_CN, "north", NORTH4)
    mids_s4 = b.add_arc_rooms(F, ARC_CS, "south", SOUTH4,
                              a_start=SOUTH_A0, a_end=SOUTH_A1, label_angle_shift=180.0)

    # некруглые аудитории 4 этажа
    b.add_rect_room(F, "r:406ю", "406ю", "Аудитория 406ю", "УМС", "south", 58, 386, 92, 452,
                    entry={"x": 86, "y": 419}, side="right", routable=True,
                    label={"x": 75, "y": 419, "angle": -90, "size": "sm", "outside": "left"},
                    accuracy="схема (силуэт)", provenance="64b94")
    b.add_rect_room(F, "r:413ю", "413ю", "Аудитория 413ю", "ФМОП", "south", 164, 626, 226, 672,
                    entry={"x": 195, "y": 634}, side="top", routable=True,
                    label={"x": 195, "y": 649, "angle": 0, "size": "sm"},
                    accuracy="схема (силуэт)", provenance="64b94")
    b.add_rect_room(F, "r:424ю", "424ю", "Аудитория 424ю", "ВУЦ", "south", 242, 626, 304, 672,
                    entry={"x": 273, "y": 634}, side="top", routable=True,
                    label={"x": 273, "y": 649, "angle": 0, "size": "sm"},
                    accuracy="схема (силуэт)", provenance="64b94")
    b.add_rect_room(F, "r:435", "435", "Аудитория 435", "Профком", "central", 522, 552, 592, 600, short="435",
                    entry={"x": 557, "y": 560}, side="top", routable=True,
                    label={"x": 557, "y": 576, "angle": 0, "size": "sm"},
                    accuracy="схема (силуэт)", provenance="64b94")

    # --- граф 4 этажа: циркули ---
    # Северный циркуль: узлы коридора на серединах секторов
    for i, (number, _) in enumerate(NORTH4):
        b.node(f"c:n:{number}", *arc_pt(ARC_CN, R_COR, mids_n4[i]), F, kind="corridor")
    b.node("n:top", *arc_pt(ARC_CN, R_COR, 90), F, kind="landing")
    # Южный циркуль (углы 90→180°, левый верхний квадрант): 429ю сверху справа у лестницы, 417ю снизу слева у конца галереи
    for i, (number, _) in enumerate(SOUTH4):
        b.node(f"c:s:{number}", *arc_pt(ARC_CS, R_COR, mids_s4[i]), F, kind="corridor")
    b.node("s:arc90", *arc_pt(ARC_CS, R_COR, 90), F, kind="landing")
    b.node("s:arc180", *arc_pt(ARC_CS, R_COR, 180), F, kind="landing")

    # Центральная галерея и площадки
    b.node("g:e", 844, 532, F, kind="landing")
    b.node("g:c", 600, 532, F, kind="corridor")
    b.node("g:435", 557, 532, F, kind="corridor")
    b.node("g:w", 436, 532, F, kind="landing")
    b.node("s:hub", 368, 528, F, kind="landing")

    # Лестницы (вертикальный узел у 432)
    b.node("st:n:f:4", 844, 504, F, kind="stairs")
    b.node("st:n:f:3", 844, 504, 3, kind="stairs")
    b.node("st:n:f:2", 844, 504, 2, kind="stairs")

    # Юго-западная галерея (406ю, 413ю, 424ю)
    b.node("s:lane1", 226, 605, F, kind="corridor")
    b.node("s:lane2", 273, 605, F, kind="corridor")
    b.node("s:413", 195, 605, F, kind="corridor")
    b.node("s:lane4", 110, 605, F, kind="corridor")
    b.node("s:406", 110, 420, F, kind="corridor")

    # --- рёбра: Северный циркуль (fwd: 420 → 432 → площадка) ---
    def arc_edge(eid, a, bb, floor, c, r, a0, a1, leg=None, kind="corridor"):
        b.edge(eid, a, bb, floor, kind=kind, leg=leg,
               geom={"type": "arc", "center": [c[0], c[1]], "r": r, "a0": round(a0, 3), "a1": round(a1, 3)})

    # двери аудиторий (циркули)
    for number, _ in NORTH4:
        b.edge(f"d:n:{number}", f"r:{number}", f"c:n:{number}", F, kind="door")
    for number, _ in SOUTH4:
        b.edge(f"d:s:{number}", f"r:{number}", f"c:s:{number}", F, kind="door")
    b.edge("d:435", "r:435", "g:435", F, kind="door")
    b.edge("d:406ю", "r:406ю", "s:406", F, kind="door")
    b.edge("d:413ю", "r:413ю", "s:413", F, kind="door")
    b.edge("d:424ю", "r:424ю", "s:lane2", F, kind="door")

    for i in range(len(NORTH4) - 1):
        arc_edge(f"e:n:{NORTH4[i][0]}-{NORTH4[i+1][0]}", f"c:n:{NORTH4[i][0]}", f"c:n:{NORTH4[i+1][0]}",
                 F, ARC_CN, R_COR, mids_n4[i], mids_n4[i + 1], leg="n_arc")
    arc_edge("e:n:432-top", "c:n:432", "n:top", F, ARC_CN, R_COR, mids_n4[-1], 90.0, leg="n_arc")
    # площадка у лестницы → галерея
    b.edge("e:n:top-ge", "n:top", "g:e", F, leg="n_landing")
    b.edge("e:g:e-c", "g:e", "g:c", F, leg="gallery")
    b.edge("e:g:c-435", "g:c", "g:435", F, leg="gallery")
    b.edge("e:g:435-w", "g:435", "g:w", F, leg="gallery")
    b.edge("e:g:w-hub", "g:w", "s:hub", F, leg="s_landing")
    b.edge("e:s:hub-arc90", "s:hub", "s:arc90", F, leg="s_landing")
    # Южный циркуль (fwd: 90° → 180°: от площадки у 429ю к концу галереи у 417ю)
    arc_edge("e:s:90-429", "s:arc90", "c:s:429ю", F, ARC_CS, R_COR, 90.0, mids_s4[0], leg="s_arc")
    for i in range(len(SOUTH4) - 1):
        arc_edge(f"e:s:{SOUTH4[i][0]}-{SOUTH4[i+1][0]}", f"c:s:{SOUTH4[i][0]}", f"c:s:{SOUTH4[i+1][0]}",
                 F, ARC_CS, R_COR, mids_s4[i], mids_s4[i + 1], leg="s_arc")
    arc_edge("e:s:417-180", "c:s:417ю", "s:arc180", F, ARC_CS, R_COR, mids_s4[-1], 180.0, leg="s_arc")
    # конец Южного циркуля (у 417ю) → галерея Южного крыла (413ю, 424ю, 406ю)
    b.edge("e:s:arc180-l1", "s:arc180", "s:lane1", F, leg="s_west")
    b.edge("e:s:l1-413", "s:lane1", "s:413", F, leg="s_west")
    b.edge("e:s:l1-l2", "s:lane1", "s:lane2", F, leg="s_west")
    b.edge("e:s:413-l4", "s:413", "s:lane4", F, leg="s_west")
    b.edge("e:s:l4-406", "s:lane4", "s:406", F, leg="s_west")


    # --- зоны 4 этажа ---
    corridors4 = [
        corridor_zone("cz:gallery", rect(436, 512, 764, 552), "gallery"),
        corridor_zone("cz:landing_r", rect(764, 494, 870, 556), "landing"),
        corridor_zone("cz:landing_l", rect(392, 512, 470, 552), "landing"),
        corridor_zone("cz:s_arc_landing", rect(296, 502, 392, 552), "landing"),
        corridor_zone("cz:arc_n", arc_poly(ARC_CN, R_COR_IN, R_COR_OUT, 0, 90, 16), "arc"),
        corridor_zone("cz:arc_s", arc_poly(ARC_CS, R_COR_IN, R_COR_OUT, 90, 180, 16), "arc"),
        corridor_zone("cz:n_bottom_lane", rect(944, 596, 1060, 642), "lane"),
        corridor_zone("cz:s_bottom_lane", rect(126, 588, 316, 622), "lane"),
        corridor_zone("cz:s_left_lane", rect(94, 196, 126, 622), "lane"),
    ]
    stairs4 = [
        stair_zone("st:north_top", 818, 438, 870, 494, treads="y", label="Лестница", routable=True,
                   foot={"x": 844, "y": 496}, node="st:n:f:4"),
        stair_zone("st:central", 562, 470, 638, 512, treads="y", label="Центральная лестница", kind="wide"),
        stair_zone("st:south_top", 298, 452, 352, 506, treads="y", label="Лестница у 429ю", routable=True,
                   foot={"x": 330, "y": 508}, node="s:arc90", accuracy="схема (ИУ3)",
                   note="Подъём 2→4 у 429ю (схема ИУ3)."),
        stair_zone("st:north_bottom", 1000, 648, 1056, 684, treads="y", label="Лестница"),
        stair_zone("st:south_bottom", 58, 630, 94, 672, treads="y", label="Лестница"),
        stair_zone("st:iu5", 208, 584, 262, 626, treads="y", label="На 5-й этаж · ИУ3", routable=True,
                   foot={"x": 235, "y": 588}, node="s:arc180", accuracy="схема (ИУ3)",
                   note="Подъём 4→5 у 417ю (схема ИУ3)."),
    ]
    courtyards4 = [
        {"id": "y:south", "kind": "lawn", "poly": [[136, 262], [388, 262], [388, 452], [300, 452], [300, 416], [136, 416]]},
        {"id": "y:north", "kind": "lawn", "poly": [[812, 262], [1086, 262], [1086, 416], [905, 416], [905, 494], [812, 494]]},
        {"id": "y:central", "kind": "court", "poly": rect(546, 264, 654, 392)},
    ]
    labels4 = [
        {"text": "Южное крыло", "x": 252, "y": 166, "kind": "wing", "size": "lg", "align": "left"},
        {"text": "Северное крыло", "x": 1004, "y": 104, "kind": "wing", "size": "lg", "align": "right"},
        {"text": "Внутренний двор", "x": 250, "y": 318, "kind": "courtyard", "size": "sm"},
        {"text": "Внутренний двор", "x": 960, "y": 318, "kind": "courtyard", "size": "sm"},
        {"text": "Центральный корпус", "x": 600, "y": 232, "kind": "place", "size": "sm"},
        {"text": "Двор", "x": 600, "y": 330, "kind": "courtyard", "size": "sm"},
        {"text": "437", "x": 398, "y": 490, "kind": "poi", "size": "sm"},
        {"text": "5 этаж · ИУ3", "x": 236, "y": 566, "kind": "note", "size": "sm"},
    ]
    coverage4 = {
        "level": "основное",
        "title": "4 этаж · Северный и Южный циркули, центральная галерея",
        "summary": "18 аудиторий по официальным схемам: 420–432 (Северное крыло), 417ю–429ю (Южное крыло), 406ю, 413ю, 424ю, 435. Маршруты — по галереям и циркулям.",
        "missing": "Аудитории центрального корпуса и верхних ярусов крыльев на 4 этаже на схеме не подписаны.",
    }

    # =====================================================================
    # 3 ЭТАЖ (северный циркуль 384–390 + лестница у 432)
    # =====================================================================
    F3 = 3
    mids_n3 = b.add_arc_rooms(F3, ARC_CN, "north", NORTH3, provenance="6499 (внешние подписи)")
    b.node("g:e3", 844, 532, F3, kind="landing")
    b.node("n3:top", *arc_pt(ARC_CN, R_COR, 90), F3, kind="landing")
    for i, (number, _) in enumerate(NORTH3):
        b.node(f"c:n3:{number}", *arc_pt(ARC_CN, R_COR, mids_n3[i]), F3, kind="corridor")
        b.edge(f"d:n3:{number}", f"r:{number}", f"c:n3:{number}", F3, kind="door")
    # fwd: площадка/лестница → 390 → 388 → 386 → 384
    b.edge("e:n3:ge-top", "g:e3", "n3:top", F3, leg="n3_landing")
    arc_edge("e:n3:top-390", "n3:top", "c:n3:390", F3, ARC_CN, R_COR, 90.0, mids_n3[3], leg="n3_arc")
    arc_edge("e:n3:390-388", "c:n3:390", "c:n3:388", F3, ARC_CN, R_COR, mids_n3[3], mids_n3[2], leg="n3_arc")
    arc_edge("e:n3:388-386", "c:n3:388", "c:n3:386", F3, ARC_CN, R_COR, mids_n3[2], mids_n3[1], leg="n3_arc")
    arc_edge("e:n3:386-384", "c:n3:386", "c:n3:384", F3, ARC_CN, R_COR, mids_n3[1], mids_n3[0], leg="n3_arc")

    corridors3 = [
        corridor_zone("cz3:arc_n", arc_poly(ARC_CN, R_COR_IN, R_COR_OUT, 0, 90, 16), "arc"),
        corridor_zone("cz3:landing_r", rect(764, 494, 870, 556), "landing"),
        corridor_zone("cz3:n_bottom_lane", rect(944, 596, 1060, 642), "lane"),
    ]
    stairs3 = [
        stair_zone("st:north_top", 818, 438, 870, 494, treads="y", label="Лестница", routable=True,
                   foot={"x": 844, "y": 496}, node="st:n:f:3"),
        stair_zone("st:north_bottom", 1000, 648, 1056, 684, treads="y", label="Лестница"),
    ]
    courtyards3 = [
        {"id": "y:north", "kind": "lawn", "poly": [[812, 262], [1086, 262], [1086, 416], [905, 416], [905, 494], [812, 494]]},
    ]
    labels3 = [
        {"text": "Северное крыло", "x": 1004, "y": 104, "kind": "wing", "size": "lg", "align": "right"},
        {"text": "Северный циркуль · 384–390", "x": 952, "y": 500, "kind": "note", "size": "sm"},
    ]
    coverage3 = {
        "level": "частичное",
        "title": "3 этаж · только Северный циркуль (384–390)",
        "summary": "На официальной схеме для 3 этажа подписаны аудитории 384, 386, 388, 390 на дуге Северного циркуля. Доступ к ним — по лестнице у 432 (показана на схеме).",
        "missing": "Южное крыло, центральный корпус и остальные помещения 3 этажа на открытой схеме не подписаны — маршруты туда не строятся.",
    }

    # =====================================================================
    # 2 ЭТАЖ (Красная площадь, 219 ГУИМЦ, 225 ИСОТ, столовые, Актовый зал)
    # =====================================================================
    F2 = 2
    b.node("g:e2", 844, 532, F2, kind="landing")
    b.node("p:land", 737, 532, F2, kind="landing")
    b.node("p:219", 737, 370, F2, kind="corridor")
    b.node("p:225", 737, 336, F2, kind="corridor")
    b.node("p:red", 737, 170, F2, kind="place")
    # Сценарий ИУ3 (официальная схема itbmstu.ru/contacts): вход с 2-й Бауманской → двор → подъём на 2-й → прямо к Южному циркулю
    b.node("ent:bauman", 800, 26, F2, kind="place", label="Вход ГУК · 2-я Бауманская")
    b.node("iu:asc2", 491, 160, F2, kind="landing", label="Подъём на 2-й этаж")
    b.node("iu:2a", 491, 380, F2, kind="corridor")
    b.node("iu:2b", 491, 522, F2, kind="corridor")
    b.node("iu:2end", 300, 522, F2, kind="stairs", label="Подъём на 4-й этаж (у 429ю)")
    b.edge("e:iu:street", "ent:bauman", "iu:asc2", F2, leg="iu_street", kind="corridor",
           accuracy="схема (ИУ3)")
    b.edge("e:iu:2f-a", "iu:asc2", "iu:2a", F2, leg="iu_2f", accuracy="схема (ИУ3)")
    b.edge("e:iu:2f-b", "iu:2a", "iu:2b", F2, leg="iu_2f", accuracy="схема (ИУ3)")
    b.edge("e:iu:2f-end", "iu:2b", "iu:2end", F2, leg="iu_2f", accuracy="схема (ИУ3)")

    b.add_rect_room(F2, "r:219", "219", "Аудитория 219", "ГУИМЦ", "north", 760, 330, 812, 410,
                    entry={"x": 770, "y": 370}, side="left", routable=True,
                    label={"x": 786, "y": 370, "angle": 0, "size": "sm"},
                    accuracy="схема (силуэт)", provenance="64b94+6499", note=NOTES["219"])
    b.add_rect_room(F2, "r:225", "225", "Аудитория 225", "ИСОТ", "central", 662, 300, 712, 372,
                    entry={"x": 704, "y": 336}, side="right", routable=True,
                    label={"x": 687, "y": 336, "angle": 0, "size": "sm"},
                    accuracy="схема (силуэт)", provenance="64b94+6499", note=NOTES["225"])
    b.add_rect_room(F2, "r:stolovaya_a", None, "Столовая · верхняя", None, "north", 900, 132, 1060, 184, short="Столовая",
                    label={"x": 980, "y": 158, "angle": 0, "size": "md"},
                    accuracy="схема (силуэт)", provenance="64b94",
                    note="Блок «Столовая» на силуэте «Главное здание» (синий = 2 этаж). Вход и переход к ней открытой схемой не подтверждены — маршрут не строится.")
    b.add_rect_room(F2, "r:stolovaya_b", None, "Столовая · нижняя", None, "north", 900, 210, 1030, 258, short="Столовая",
                    label={"x": 965, "y": 234, "angle": 0, "size": "md"},
                    accuracy="схема (силуэт)", provenance="64b94",
                    note="Блок «Столовая» на силуэте «Главное здание» (синий = 2 этаж). Вход и переход к ней открытой схемой не подтверждены — маршрут не строится.")
    b.add_rect_room(F2, "r:aktovy", None, "Актовый зал", None, "central", 544, 262, 656, 394, short="Актовый зал",
                    kind="hall", label={"x": 600, "y": 328, "angle": 0, "size": "md"},
                    accuracy="схема (силуэт)", provenance="64b94+6499",
                    note="Актовый зал в центральном корпусе (схема «Карта МГТУ» и силуэт «Главное здание»). Вход на 2 этаж открытой схемой не подтверждён — маршрут не строится.")
    b.edge("d:219", "r:219", "p:219", F2, kind="door")
    b.edge("d:225", "r:225", "p:225", F2, kind="door")
    # fwd: лестница/площадка → переход → Красная площадь
    b.edge("e:p:ge-land", "g:e2", "p:land", F2, leg="f_pass")
    b.edge("e:p:land-219", "p:land", "p:219", F2, leg="f_pass")
    b.edge("e:p:219-225", "p:219", "p:225", F2, leg="f_pass")
    b.edge("e:p:225-red", "p:225", "p:red", F2, leg="f_pass")

    b.places.append({
        "id": "pl:red_square", "floor": 2, "title": "Красная площадь", "kind": "place",
        "wing": "north", "node": "p:red", "routable": True,
        "short": "Красная площадь",
        "label": {"x": 760, "y": 170, "angle": 0, "size": "sm"},
        "poly": rect(716, 96, 866, 206),
        "accuracy": "схема", "provenance": "64b94+6499",
        "note": "Открытое пространство между центральным корпусом и Северным крылом (2 этаж, у перехода к 219 ГУИМЦ).",
        "aliases": ["красная площадь", "красная", "площадь", "red square"],
    })
    b.places.append({
        "id": "pl:entrance_bauman", "floor": 2, "title": "Вход ГУК · 2-я Бауманская", "short": "Вход ГУК",
        "kind": "entrance", "wing": "north", "node": "ent:bauman", "routable": True,
        "label": {"x": 800, "y": 26, "angle": 0, "size": "sm"},
        "poly": None,
        "accuracy": "схема (ИУ3)", "provenance": "iu3",
        "note": "Старт маршрута к кафедре ИУ3 по официальной схеме itbmstu.ru/contacts: вход со стороны 2-й Бауманской, далее через двор к подъёму на 2-й этаж.",
        "aliases": ["вход гук", "вход", "2-я бауманская", "2-я бауманская улица", "бауманская", "вход с 2-й бауманской", "вход в гук", "entrance"],
    })

    corridors2 = [
        corridor_zone("cz2:passage", rect(716, 96, 758, 556), "lane"),
        corridor_zone("cz2:landing_r", rect(758, 494, 870, 556), "landing"),
        corridor_zone("cz2:iu_v", rect(478, 160, 504, 546), "lane", note="Переход ИУ3: по 2-му этажу к подъёму на 4-й этаж у 429ю (схема)"),
        corridor_zone("cz2:iu_h", rect(300, 510, 504, 546), "lane", note="Переход ИУ3: по 2-му этажу к подъёму на 4-й этаж у 429ю (схема)"),
    ]
    stairs2 = [
        stair_zone("st:north_top", 818, 438, 870, 494, treads="y", label="Лестница", routable=True,
                   foot={"x": 844, "y": 496}, node="st:n:f:2"),
    ]
    courtyards2 = []
    labels2 = [
        {"text": "Северное крыло", "x": 1004, "y": 104, "kind": "wing", "size": "lg", "align": "right"},
        {"text": "Южное крыло", "x": 252, "y": 166, "kind": "wing", "size": "lg", "align": "left"},
        {"text": "Красная площадь", "x": 786, "y": 92, "kind": "place", "size": "sm"},
        {"text": "Центральный корпус", "x": 600, "y": 448, "kind": "place", "size": "sm"},
    ]
    coverage2 = {
        "level": "частичное",
        "title": "2 этаж · Красная площадь, 219, 225, столовые, Актовый зал",
        "summary": "Маршруты строятся к 219 ГУИМЦ, 225 ИСОТ и Красной площади (от лестницы у 432). Столовые и Актовый зал показаны как ориентиры.",
        "missing": "Входы в столовые и Актовый зал открытой схемой не подтверждены; остальные помещения 2 этажа не подписаны.",
    }

    coverage5 = {
        "level": "схема (ИУ3)",
        "title": "5 этаж · кафедра ИУ3 (Южное крыло)",
        "summary": "По официальной схеме itbmstu.ru/contacts: подъём с 4-го на 5-й этаж у 417ю (конец Южного циркуля), кафедра ИУ3 сразу у лестницы. У 501ю и 502ю — особый подъём, не через лестницу ИУ3 (см. подсказку в поиске).",
        "missing": "Номер аудитории и план остальных помещений 5 этажа на схеме не указаны.",
    }
    corridors5 = [
        corridor_zone("cz5:landing", rect(206, 584, 316, 636), "landing", note="Площадка у лестницы на 5-й этаж у 417ю (схема ИУ3)"),
    ]
    stairs5 = [
        stair_zone("st:iu5", 206, 588, 262, 632, treads="y", label="Лестница на 5-й этаж",
                   routable=True, foot={"x": 262, "y": 610}, node="iu:5stair",
                   accuracy="схема (ИУ3)", note="Лестница с 4-го на 5-й этаж у 417ю (схема itbmstu.ru/contacts)."),
    ]
    labels5 = [
        {"text": "Северное крыло", "x": 1004, "y": 104, "kind": "wing", "size": "lg", "align": "right"},
        {"text": "Южное крыло", "x": 252, "y": 166, "kind": "wing", "size": "lg", "align": "left"},
        {"text": "5 этаж · схема кафедры ИУ3", "x": 600, "y": 700, "kind": "note", "size": "sm"},
    ]

    # =====================================================================
    # 5 ЭТАЖ (только схема ИУ3: кафедра ИУ3, Южное крыло)
    # =====================================================================
    F5 = 5
    b.node("iu:5stair", 238, 604, F5, kind="stairs", label="Лестница на 5-й этаж")
    iu3_pt = arc_pt(ARC_CS, R_ENTRY, 161)
    iu3_lbl = arc_pt(ARC_CS, R_LABEL, 161)
    b.node("iu:3", iu3_pt[0], iu3_pt[1], F5, kind="room", room="ИУ3")
    b.add_rect_room(F5, "r:iu3", None, "Кафедра ИУ3", None, "south", 0, 0, 1, 1, short="ИУ3",
                    kind="dept", label={"x": iu3_lbl[0], "y": iu3_lbl[1], "angle": 19, "size": "lg"},
                    routable=True, accuracy="схема (ИУ3)", provenance="iu3",
                    note="Официальная схема itbmstu.ru/contacts: кафедра ИУ3, 5 этаж, Южное крыло. Номер аудитории на схеме не указан — маршрут ведёт к зоне кафедры у лестницы.",
                    aliases=["иу3", "иу-3", "иу 3", "кафедра иу3", "кафедра иу-3", "иу3 кафедра", "iu3"])
    # заменить прямоугольник-заглушку на дуговую зону кафедры (сектор 150–172°, у лестницы 4→5 возле 417ю)
    b.nodes.pop("r:iu3", None)
    for r in b.rooms:
        if r["id"] == "r:iu3":
            r["poly"] = arc_poly(ARC_CS, R_COR_OUT, R_ROOM_OUT, 150, 172, 6)
            r["entry"] = {"x": iu3_pt[0], "y": iu3_pt[1]}
            r["node"] = "iu:3"
            r["shape"] = "arc"
    b.edge("e:iu:5f-zone", "iu:5stair", "iu:3", F5, leg="iu_finish", kind="corridor",
           accuracy="схема (ИУ3)")

    # =====================================================================
    # МЕЖЭТАЖНЫЕ ПЕРЕХОДЫ (лестницы)
    # =====================================================================
    for f in (2, 3, 4):
        b.edge(f"e:st:f{f}-ge", "g:e" if f == 4 else f"g:e{f}", f"st:n:f:{f}", f, kind="stairs_access")
    b.edge("e:st:4-3", "st:n:f:4", "st:n:f:3", 4, kind="stairs", weight=20,
           stairs={"fromFloor": 4, "toFloor": 3})
    b.edge("e:st:3-2", "st:n:f:3", "st:n:f:2", 3, kind="stairs", weight=20,
           stairs={"fromFloor": 3, "toFloor": 2})
    # ИУ3: подъём со 2-го на 4-й этаж у 429ю (по схеме ИУ3)
    b.edge("e:iu:2-4", "iu:2end", "s:arc90", 2, kind="stairs", weight=34, accuracy="схема (ИУ3)",
           stairs={"fromFloor": 2, "toFloor": 4, "labelFwd": "Поднимитесь на 4-й этаж",
                   "labelRev": "Спуститесь на 2-й этаж", "landmark": "Лестница у 429ю"})
    # ИУ3: подъём с 4-го на 5-й этаж у 417ю (конец Южного циркуля, по схеме ИУ3)
    b.edge("e:iu:4-5", "s:arc180", "iu:5stair", 4, kind="stairs", weight=20, accuracy="схема (ИУ3)",
           stairs={"fromFloor": 4, "toFloor": 5, "labelFwd": "Поднимитесь на 5-й этаж",
                   "labelRev": "Спуститесь на 4-й этаж", "landmark": "Лестница у 417ю"})

    # =====================================================================
    # ЛЕГЕНДЫ ШАГОВ
    # =====================================================================
    legs = [
        {"id": "n_arc", "floor": 4,
         "baseFwd": "идите по Северному циркулю", "baseRev": "идите по Северному циркулю",
         "suffixFwd": " к лестнице у 432", "suffixRev": "",
         "iconFwd": "curve-left", "iconRev": "curve-right",
         "landmarkFwd": "Лестница у 432", "landmarkRev": "Северный циркуль", "viaRooms": True},
        {"id": "n_landing", "floor": 4,
         "baseFwd": "идите по площадке у лестницы к галерее",
         "baseRev": "идите по площадке к Северному циркулю",
         "iconFwd": "straight", "iconRev": "straight",
         "landmarkFwd": "Площадка у лестницы", "landmarkRev": "Северный циркуль"},
        {"id": "gallery", "floor": 4,
         "baseFwd": "идите по галерее мимо центральной лестницы",
         "baseRev": "идите по галерее мимо центральной лестницы",
         "iconFwd": "straight", "iconRev": "straight",
         "landmarkFwd": "Центральная лестница", "landmarkRev": "Центральная лестница"},
        {"id": "s_landing", "floor": 4,
         "baseFwd": "продолжайте прямо от галереи к Южному циркулю",
         "baseRev": "идите прямо от Южного циркуля к галерее",
         "iconFwd": "straight", "iconRev": "straight",
         "landmarkFwd": "Южный циркуль", "landmarkRev": "Галерея"},
        {"id": "s_arc", "floor": 4,
         "baseFwd": "идите по Южному циркулю", "baseRev": "идите по Южному циркулю",
         "suffixFwd": " к концу Южного циркуля", "suffixRev": " к площадке у лестницы",
         "iconFwd": "curve-left", "iconRev": "curve-right",
         "landmarkFwd": "Южный циркуль", "landmarkRev": "Южный циркуль", "viaRooms": True},
        {"id": "s_west", "floor": 4,
         "baseFwd": "идите по галерее Южного крыла",
         "baseRev": "идите по галерее Южного крыла к циркулю",
         "suffixFwd": " мимо 413ю и 424ю",
         "iconFwd": "straight", "iconRev": "straight",
         "landmarkFwd": "413ю · 424ю", "landmarkRev": "Южный циркуль"},
        {"id": "n3_landing", "floor": 3,
         "baseFwd": "идите по площадке к Северному циркулю",
         "baseRev": "идите по площадке к лестнице у 432",
         "iconFwd": "straight", "iconRev": "straight",
         "landmarkFwd": "Северный циркуль", "landmarkRev": "Лестница у 432"},
        {"id": "n3_arc", "floor": 3,
         "baseFwd": "идите по Северному циркулю", "baseRev": "идите по Северному циркулю",
         "suffixFwd": "", "suffixRev": " к лестнице у 432",
         "iconFwd": "curve-right", "iconRev": "curve-left",
         "landmarkFwd": "Северный циркуль", "landmarkRev": "Лестница у 432", "viaRooms": True},
        {"id": "f_pass", "floor": 2,
         "baseFwd": "идите по переходу", "baseRev": "идите по переходу",
         "suffixFwd": " к Красной площади", "suffixRev": " к лестнице у 432",
         "iconFwd": "straight", "iconRev": "straight",
         "landmarkFwd": "Красная площадь", "landmarkRev": "Лестница у 432"},
        {"id": "iu_street", "floor": 2,
         "baseFwd": "идите через двор к подъёму на 2-й этаж",
         "baseRev": "идите через двор и выйдите на 2-ю Бауманскую",
         "firstPrefixFwd": "Войдите со стороны 2-й Бауманской и ",
         "iconFwd": "straight", "iconRev": "straight",
         "landmarkFwd": "Подъём на 2-й этаж", "landmarkRev": "Выход на 2-ю Бауманскую",
         "accuracy": "схема (ИУ3)"},
        {"id": "iu_2f", "floor": 2,
         "baseFwd": "поднимитесь на 2-й этаж и идите прямо к подъёму на 4-й этаж у 429ю",
         "baseRev": "идите прямо по 2-му этажу и спуститесь к выходу на 2-ю Бауманскую",
         "iconFwd": "straight", "iconRev": "straight",
         "landmarkFwd": "Подъём на 4-й этаж · 429ю", "landmarkRev": "Выход на 2-ю Бауманскую",
         "accuracy": "схема (ИУ3)"},
        {"id": "iu_finish", "floor": 5,
         "baseFwd": "пройдите к кафедре ИУ3 — она сразу у лестницы",
         "baseRev": "идите от зоны кафедры ИУ3 к лестнице",
         "iconFwd": "finish", "iconRev": "straight",
         "landmarkFwd": "ИУ3", "landmarkRev": "Лестница на 5-й этаж",
         "accuracy": "схема (ИУ3)"},
    ]

    plan = {
        "schema": "navigator.plan/1",
        "revision": "2026-12-16.2",
        "building": {
            "id": "guk",
            "code": "ГУК",
            "name": "Главный учебный корпус",
            "address": "105005, Москва, 2-я Бауманская ул., д. 5, стр. 1",
        },
        "space": {
            "width": W, "height": H, "units": "условные единицы схемы (не метры)",
            "x": "вправо", "y": "вниз",
            "orientation": "Северное крыло справа, Южное крыло слева — как на официальной схеме",
        },
        "view": {"rotationDeg": -16, "isoRotationDeg": -22, "isoTiltDeg": 54, "orthoTiltDeg": 64},
        "context": common_context(),
        "floors": {
            "4": {"label": "4 этаж", "labelShort": "4", "coverage": coverage4,
                  "zones": {"mass": base_mass(), "corridors": corridors4, "stairs": stairs4, "courtyards": courtyards4},
                  "labels": labels4},
            "3": {"label": "3 этаж", "labelShort": "3", "coverage": coverage3,
                  "zones": {"mass": base_mass(), "corridors": corridors3, "stairs": stairs3, "courtyards": courtyards3},
                  "labels": labels3},
            "2": {"label": "2 этаж", "labelShort": "2", "coverage": coverage2,
                  "zones": {"mass": base_mass(), "corridors": corridors2, "stairs": stairs2, "courtyards": courtyards2},
                  "labels": labels2},
            "5": {"label": "5 этаж", "labelShort": "5", "coverage": coverage5, "schematic": True,
                  "zones": {"mass": base_mass(), "corridors": corridors5, "stairs": stairs5, "courtyards": []},
                  "labels": labels5},
        },
        "rooms": b.rooms,
        "places": b.places,
        "graph": {"nodes": list(b.nodes.values()), "edges": b.edges},
        "legs": legs,
        "provenance": {
            "schemaVersion": "navigator.plan/1",
            "sources": [
                {"id": "6499", "title": "Карта МГТУ им. Н.Э. Баумана (схема этажей ГУК, 2–4 этаж)",
                 "file": ".studio/nav-ref/64999195a920c.jpg", "url": "https://bmstu.ru/for-students/navigation",
                 "note": "Растр используется только как источник фактов; в продукте не публикуется."},
                {"id": "64b94", "title": "Главное здание (силуэт, входы, этажность блоков)",
                 "file": ".studio/nav-ref/64b94b0caf42c.jpg", "url": "https://bmstu.ru/for-students/navigation",
                 "note": "Растр используется только как источник фактов; в продукте не публикуется."},
                {"id": "navigation", "title": "bmstu.ru — Навигация: как понять номер кабинета",
                 "url": "https://bmstu.ru/for-students/navigation"},
                {"id": "iu3", "title": "Схема прохода к кафедре ИУ3 (5 этаж, Южное крыло)",
                 "file": ".studio/nav-ref/iu3-map.jpg", "url": "https://itbmstu.ru/contacts/",
                 "note": "Ориентация: верх — 2-я Бауманская, слева — юг, справа — север, низ — Яуза. Растр в продукте не публикуется."},
            ],
            "accuracyLevels": {
                "схема": "Номер и место аудитории показаны на официальной схеме этажа.",
                "схема (силуэт)": "Блок показан на официальной схеме «Главное здание»; положение блока перенесено с силуэта.",
                "привязка": "Точка входа и осевая линия коридора — схематическая привязка по геометрии плана, не официальная дверь.",
            },
            "limitations": [
                "Геометрия схемы авторская (условные единицы), не обмерный чертёж и не масштаб в метрах.",
                "Двери, повороты и доступность показаны только там, где они следуют из открытых официальных схем; лифты на схеме отмечены, но маршруты по ним не строятся.",
                "Лестница у 432 (у 390 на 3 этаже) соединяет этажи 2–3–4; подъём 2→4 к ИУ3 — у 429ю, подъём 4→5 — у 417ю (по схеме ИУ3). Остальные лестницы показаны как ориентиры.",
                "Положение дверей аудиторий на схеме условное (осевая привязка): маршрут ведёт к аудитории или ориентиру, а не к подтверждённой двери.",
                "501ю и 502ю (5 этаж): по официальной схеме «Главное здание» у них особый подъём — не через лестницу ИУ3; дойти до него можно по 3 и 4 этажу. План 5 этажа не опубликован, маршрут не строится.",
                "Столовые, Актовый зал, УТП и помещения без подписей на схемах не маршрутизируются.",
                "Маршрут к кафедре ИУ3 (5 этаж) построен по отдельной официальной схеме itbmstu.ru/contacts: форма пути показана схематически, номер аудитории ИУ3 и план 5 этажа не публикуются.",
            ],
        },
    }
    return plan


def write_preview(plan, path: Path):
    """Простой отладочный SVG (не входит в поставку)."""
    fl = plan["floors"]["4"]
    parts = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}">',
             f'<rect width="{W}" height="{H}" fill="#E9EFF6"/>']
    ctx = plan["context"]
    parts.append(f'<polygon points="{" ".join(f"{x},{y}" for x,y in ctx["river"]["poly"])}" fill="#CFE2F7"/>')
    for tr in ctx["trees"]:
        parts.append(f'<circle cx="{tr["x"]}" cy="{tr["y"]}" r="{tr["r"]}" fill="#B7D9C0" opacity=".7"/>')
    for blk in ctx["blocks"]:
        pts = " ".join(f"{x},{y}" for x, y in blk["poly"])
        parts.append(f'<polygon points="{pts}" fill="#fff" stroke="#C7D3E3" stroke-width="1.5"/>')
    for cy in fl["zones"]["courtyards"]:
        pts = " ".join(f"{x},{y}" for x, y in cy["poly"])
        parts.append(f'<polygon points="{pts}" fill="#E4F0E6"/>')
    for m in fl["zones"]["mass"]:
        pts = " ".join(f"{x},{y}" for x, y in m["poly"])
        parts.append(f'<polygon points="{pts}" fill="#FFFFFF" stroke="#C9D5E5" stroke-width="2"/>')
    for c in fl["zones"]["corridors"]:
        pts = " ".join(f"{x},{y}" for x, y in c["poly"])
        parts.append(f'<polygon points="{pts}" fill="#F3F7FC" stroke="#AFC3DD" stroke-width="1"/>')
    for s in fl["zones"]["stairs"]:
        pts = " ".join(f"{x},{y}" for x, y in s["poly"])
        parts.append(f'<polygon points="{pts}" fill="#DDE8F5" stroke="#7F9DC4" stroke-width="1.2"/>')
        (x0, y0), (x1, y1) = s["poly"][0], s["poly"][2]
        if s["treads"] == "y":
            for yy in range(int(y0) + 6, int(y1), 7):
                parts.append(f'<line x1="{x0}" y1="{yy}" x2="{x1}" y2="{yy}" stroke="#7F9DC4" stroke-width="1"/>')
        else:
            for xx in range(int(x0) + 6, int(x1), 7):
                parts.append(f'<line x1="{xx}" y1="{y0}" x2="{xx}" y2="{y1}" stroke="#7F9DC4" stroke-width="1"/>')
    for r in plan["rooms"]:
        if r["floor"] != 4:
            continue
        pts = " ".join(f"{x},{y}" for x, y in r["poly"])
        fill = "#D7E5FF" if r["routable"] else "#F6F9FD"
        parts.append(f'<polygon points="{pts}" fill="{fill}" stroke="#5B7FB5" stroke-width="1.4"/>')
        lx, ly, ang = r["label"]["x"], r["label"]["y"], r["label"]["angle"]
        num = r["number"] or r["title"]
        parts.append(f'<text x="{lx}" y="{ly}" font-size="12" font-family="Arial" font-weight="700" fill="#152037" text-anchor="middle" dominant-baseline="middle" transform="rotate({ang} {lx} {ly})">{num}</text>')
    # graph
    for e in plan["graph"]["edges"]:
        if e["floor"] != 4:
            continue
        a = next(n for n in plan["graph"]["nodes"] if n["id"] == e["from"])
        bb = next(n for n in plan["graph"]["nodes"] if n["id"] == e["to"])
        if e["geom"]["type"] == "arc":
            c = e["geom"]["center"]; rr = e["geom"]["r"]
            p0 = arc_pt(c, rr, e["geom"]["a0"]); p1 = arc_pt(c, rr, e["geom"]["a1"])
            large = 1 if abs(e["geom"]["a1"] - e["geom"]["a0"]) > 180 else 0
            sweep = 0 if e["geom"]["a1"] > e["geom"]["a0"] else 1
            parts.append(f'<path d="M {p0[0]} {p0[1]} A {rr} {rr} 0 {large} {sweep} {p1[0]} {p1[1]}" fill="none" stroke="#255FF5" stroke-width="3" opacity=".5"/>')
        else:
            parts.append(f'<line x1="{a["x"]}" y1="{a["y"]}" x2="{bb["x"]}" y2="{bb["y"]}" stroke="#255FF5" stroke-width="2" opacity=".45"/>')
    for n in plan["graph"]["nodes"]:
        if n["floor"] == 4:
            parts.append(f'<circle cx="{n["x"]}" cy="{n["y"]}" r="3" fill="#255FF5"/>')
    for lb in fl["labels"]:
        parts.append(f'<text x="{lb["x"]}" y="{lb["y"]}" font-size="14" font-family="Arial" fill="#51627A" text-anchor="middle">{lb["text"]}</text>')
    parts.append("</svg>")
    path.write_text("\n".join(parts), encoding="utf-8")


def main():
    plan = build()
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(plan, ensure_ascii=False, indent=1), encoding="utf-8")
    try:
        PREVIEW.parent.mkdir(parents=True, exist_ok=True)
        write_preview(plan, PREVIEW)
    except Exception as exc:  # pragma: no cover
        print("preview skipped:", exc, file=sys.stderr)
    print(f"plan.json: {OUT} ({OUT.stat().st_size} bytes), rooms={len(plan['rooms'])}, "
          f"nodes={len(plan['graph']['nodes'])}, edges={len(plan['graph']['edges'])}")


if __name__ == "__main__":
    main()
