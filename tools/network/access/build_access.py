#!/usr/bin/env python3
"""Сборка слоя `access` для навигатора ГУК: navigator/public/network/access.json.

Источник геометрии — решения Astra в `.studio/nav-ref/p2/contract.md` (раздел «ГУК:
конструкция и контроль прохода», п. 1 `access`) и северная схема
`.studio/nav-ref/p2/north.png` (пиксели (u,v) = 4·(143+.353·x−.936·y,
155+.936·x+.353·y)). Все точки двора пересчитаны из (u,v) схемы в метры улицы
(лист 0), Портал задан точно в метрах: [51.82, 27.34].

Что кладём в слой:
  * gate:1, gate:2, gate:portal — реальные узлы контроля (kind poi, sheet 0,
    building 19, gate:true), только они ищутся по слову «проходная»;
    «Портал» — без номера, сторона — Лефортовская набережная;
    алиасы поиска: «Яуза»/«вход с Яузы» → gate:portal, «Бригадирский» →
    gate:2, «главная проходная»/«КПП у метро» → gate:1;
  * yard:right, yard:left — kind poi (иначе searchJourney их не видит),
    алиасы «дворец», «Слободской дворец», «вход во дворец» → обе двери сразу;
  * yard:north — kind poi, алиасы «Э10», «Э-10», «вход Э10», «арка Э10»
    (ориентир входа в северное крыло, не привязка помещений кафедры; 194/195 не трогаем);
  * двор ГУК: проход за КПП (по u до v≈289), аллеи к фонтану, дорожка ниже
    фонтана со стороны памятника, обход памятника, развилка к правому (южное
    крыло) и левому (северное крыло) входам через тамбуры
    440,397→440,450→428,450 и 652,397→652,450→664,450;
  * центральный тоннель 544,420→570 и арка (610,570) → yard:north;
  * exit: yard:right→e:62:right, yard:left→e:62:left, gate:portal→e:75:main;
  * guide: yard:north→e:109:yard (словесно, по табличке «Э10»);
  * patches: e:75:main.label = «Портал · вестибюль высотки»;
  * removeEdges: ["e:75:main", "b:19"] — удалить старый ошибочный gap.

Тексты для пользователя (text/back, side, note) — человеческие ориентиры по
реальному движению: человек входит с улицы спиной к 2-й Бауманской, от КПП №1
аллея уходит направо, от КПП №2 — налево; у памятника спиной к нему справа
вход в южное крыло, слева — в северное; за тоннелем поворот налево к арке.
Дворовые рёбра — kind street с zone:"yard", направленными text/back и
флагом schematic:true (пометку «Двор показан схематично» в detail ставит
маршрутизатор один раз на шаг, в текстах рёбер слова «схематично» нет).
Пропускной режим отмечается шагом gate (поля pass/side у КПП), в текстах
рёбер слова «пропуск» нет.

Запуск: python3 navigator/tools/network/access/build_access.py
"""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
OUT_PATH = ROOT / "navigator" / "public" / "network" / "access.json"

DEN = 0.353 ** 2 + 0.936 ** 2  # 1.000705

GUK_LINKS = [
    "https://t.me/bmstu1830/14227",
    "https://t.me/bmstu1830/14677",
    "https://guimc.bmstu.ru/contacts/",
    "https://czarnowski.bmstu.ru/venue/",
    "https://e10.bmstu.ru/contacts",
    "https://itbmstu.ru/contacts/",
    "https://www.bmstu.ru/for-students/navigation",
]

# Внешние узлы других слоёв (palace/links/tower/street), которые слой только упоминает.
EXTERNAL_IDS = {
    "b:19",            # street: уличный ориентир снаружи КПП №1
    "j:0:0299",        # street: тротуар 2-й Бауманской у КПП №2
    "j:0:0332",        # street: тротуар Лефортовской набережной у Портала
    "e:62:right",      # palace (links): правый вход со двора → южное крыло
    "e:62:left",       # palace (links): левый вход со двора → северное крыло
    "e:75:main",       # tower: вестибюль высотки (1 этаж) за Порталом
    "e:109:yard",      # links/tower: дверь из двора в северное крыло (табличка Э10)
}
EXTERNAL_ONLY = {"e:62:right", "e:62:left", "e:75:main", "e:109:yard"}

# Портал — точная точка из contract.md, метры улицы.
PORTAL_XY = [51.82, 27.34]
# Подход от Портала: несколько метров по нормали фасада высотки (0.927, 0.375)
# до тротуара/проезда вдоль набережной, далее по нему к узлу j:0:0332 (89.3, 3.4).
# Точки (75.9, −2.6) и (89.3, 3.4) — из OSM way 952800056 / 1203522187.
PORTAL_APPROACH_VIA = [[61.5, 31.28], [75.9, -2.6]]


def uv(u, v):
    """Пиксель северной схемы (u,v) → метры улицы (x восток, y юг)."""
    up = u / 4.0 - 143.0
    vp = v / 4.0 - 155.0
    x = (0.353 * up + 0.936 * vp) / DEN
    y = (-0.936 * up + 0.353 * vp) / DEN
    return [round(x, 2), round(y, 2)]


def xy_to_uv(x, y):
    """Метры улицы → пиксель северной схемы (для оверлеев и проверок)."""
    return [4.0 * (143.0 + 0.353 * x - 0.936 * y), 4.0 * (155.0 + 0.936 * x + 0.353 * y)]


# --- узлы -------------------------------------------------------------------

GATES = [
    {
        "id": "gate:1",
        "sheet": 0,
        "point": uv(821, 248),
        "kind": "poi",
        "building": 19,
        "gate": True,
        "label": "КПП №1",
        "aliases": ["КПП 1", "проходная", "проходная №1", "проходная 1", "КПП №1, 2-я Бауманская",
                    "главная проходная", "проходная со стороны метро", "КПП у метро"],
        "side": "2-я Бауманская улица, северная часть · подход от метро",
        "pass": "Нужен пропуск",
        "note": "Действующая проходная ГУК. Режим прохода не гарантируется.",
        "links": GUK_LINKS,
    },
    {
        "id": "gate:2",
        "sheet": 0,
        "point": uv(266, 248),
        "kind": "poi",
        "building": 19,
        "gate": True,
        "label": "КПП №2",
        "aliases": ["КПП 2", "проходная", "проходная №2", "проходная 2", "КПП №2, 2-я Бауманская",
                    "Бригадирский", "Бригадирский переулок", "проходная у Бригадирского", "КПП у Квантум Парка"],
        "side": "2-я Бауманская улица, южная часть · подход со стороны Бригадирского переулка и Квантум Парка",
        "pass": "Нужен пропуск",
        "note": "Действующая проходная ГУК. Режим прохода не гарантируется.",
        "links": GUK_LINKS,
    },
    {
        "id": "gate:portal",
        "sheet": 0,
        "point": list(PORTAL_XY),
        "kind": "poi",
        "building": 19,
        "gate": True,
        "label": "Портал",
        "aliases": ["проходная", "вестибюль высотки", "выход к Яузе", "выход на Лефортовскую набережную",
                    "Яуза", "вход с Яузы", "вход с набережной", "Лефортовская набережная",
                    "вход со стороны Яузы", "со стороны Яузы"],
        "side": "Лефортовская набережная · со стороны Яузы",
        "pass": "Нужен пропуск",
        "note": "Ориентир со стороны Лефортовской набережной и Яузы; без номера. Режим прохода не гарантируется.",
        "links": GUK_LINKS,
    },
]

OTHER_NODES = [
    {
        "id": "poi:0:monument",
        "sheet": 0,
        "point": uv(530, 356),
        "kind": "poi",
        "label": "Памятник во дворе ГУК",
        "aliases": ["памятник", "монумент", "памятник во дворе"],
        "note": "Ориентир в центре двора; аллеи проходят рядом с памятником.",
    },
    {
        "id": "poi:0:fountain",
        "sheet": 0,
        "point": uv(531, 297),
        "kind": "poi",
        "label": "Фонтан во дворе ГУК",
        "aliases": ["фонтан", "чаша фонтана"],
        "note": "Ориентир в центре двора; дорожка проходит со стороны памятника.",
    },
    {
        # kind poi: searchJourney ищет room/building/poi; иначе входы двора не находятся
        # поиском («дворец», «Слободской дворец», «вход во дворец» → обе двери сразу).
        "id": "yard:right",
        "sheet": 0,
        "point": uv(428, 450),
        "kind": "poi",
        "label": "Двор ГУК · правый вход во дворец",
        "aliases": ["правый вход со двора", "вход в южное крыло со двора",
                    "дворец", "Слободской дворец", "вход во дворец"],
        "note": "Вход со стороны двора; если встать спиной к памятнику — справа. Ведёт в южное крыло.",
    },
    {
        "id": "yard:left",
        "sheet": 0,
        "point": uv(664, 450),
        "kind": "poi",
        "label": "Двор ГУК · левый вход во дворец",
        "aliases": ["левый вход со двора", "вход в северное крыло со двора",
                    "дворец", "Слободской дворец", "вход во дворец"],
        "note": "Вход со стороны двора; если встать спиной к памятнику — слева. Ведёт в северное крыло.",
    },
    {
        # kind poi: searchJourney ищет room/building/poi; иначе «Э10»/«Э-10» не находятся.
        # Это ориентир входа в северное крыло (табличка «Э10»), а не привязка всех
        # помещений кафедры; номера 194/195 на чертежах — омонимы, их не смешиваем.
        "id": "yard:north",
        "sheet": 0,
        "point": uv(610, 570),
        "kind": "poi",
        "label": "Северный двор ГУК · арка",
        "aliases": ["северный двор", "арка", "Э10", "Э-10", "вход Э10", "арка Э10"],
        "note": "За аркой — северный двор; дверь в северное крыло с табличкой «Э10». Ориентир входа, не привязка помещений кафедры.",
    },
]

# Служебные узлы листа 0 (префикс j:0:acc-).
JUNCTIONS = [
    ("j:0:acc-g1-in", (821, 289)),      # за КПП №1, по u до v≈289
    ("j:0:acc-g2-in", (266, 289)),      # за КПП №2, по u до v≈289
    ("j:0:acc-mon-s", (530, 384)),      # дорожка ниже памятника, на оси монумента
    ("j:0:acc-mon-c", (530, 368)),      # развилка обхода памятника (ниже монумента)
    ("j:0:acc-mon-r", (516, 368)),      # обход памятника справа (к южному крылу)
    ("j:0:acc-mon-l", (544, 368)),      # обход памятника слева (к северному крылу)
    ("j:0:acc-lower-c", (544, 383)),    # точка дорожки на оси тоннеля
    ("j:0:acc-yard-r1", (440, 397)),    # подход к правому входу, точка у фасада
    ("j:0:acc-yard-r2", (440, 450)),    # правый тамбур, перед боковой стенкой
    ("j:0:acc-yard-l1", (652, 397)),    # подход к левому входу, точка у фасада
    ("j:0:acc-yard-l2", (652, 450)),    # левый тамбур, перед боковой стенкой
    ("j:0:acc-tunnel-n", (544, 420)),   # начало тоннеля (ось, ризалит)
    ("j:0:acc-tunnel-s", (544, 570)),   # конец тоннеля (ось, апсида)
]


def build_nodes():
    nodes = []
    nodes.extend(GATES)
    nodes.extend(OTHER_NODES)
    for nid, (u, v) in JUNCTIONS:
        nodes.append({"id": nid, "sheet": 0, "point": uv(u, v), "kind": "junction"})
    return nodes


# --- рёбра ------------------------------------------------------------------

def edge(a, b, *, kind="street", via=None, zone=None, text=None, back=None, schematic=False):
    e = {"a": a, "b": b, "kind": kind}
    if via:
        e["via"] = via
    if zone:
        e["zone"] = zone
    if schematic:
        e["schematic"] = True
    if text is not None:
        e["text"] = text
    if back is not None:
        e["back"] = back
    return e


def yard(a, b, text, back, via=None):
    """Дворовое ребро: направленные text (a→b) / back (b→a), флаг schematic."""
    return edge(a, b, kind="street", via=via, zone="yard", text=text, back=back, schematic=True)


def build_edges():
    edges = []

    # 1. Снаружи: подходы от тротуаров к трём входам (обычные street, без zone).
    edges.append(edge("b:19", "gate:1"))
    edges.append(edge("j:0:0299", "gate:2"))
    edges.append(edge("gate:portal", "j:0:0332", via=PORTAL_APPROACH_VIA))

    # 2. Проход за КПП на территорию по u до v≈289 (точные точки контракта).
    edges.append(yard(
        "gate:1", "j:0:acc-g1-in",
        "Пройдите через КПП №1 на территорию ГУК.",
        "Выйдите через КПП №1 на 2-ю Бауманскую улицу.",
    ))
    edges.append(yard(
        "gate:2", "j:0:acc-g2-in",
        "Пройдите через КПП №2 на территорию ГУК.",
        "Выйдите через КПП №2 на 2-ю Бауманскую улицу.",
    ))

    # 3. Аллеи от КПП к фонтану. Человек идёт спиной к 2-й Бауманской:
    #    от КПП №1 поворот направо (в схеме — к меньшим u), от КПП №2 — налево
    #    (к большим u). Дорожка проходит ниже фонтана, со стороны памятника.
    edges.append(yard(
        "j:0:acc-g1-in", "j:0:acc-lower-c",
        "Поверните направо и идите по аллее к фонтану.",
        "Идите по аллее к КПП №1 и поверните налево.",
        via=[uv(822, 283), uv(792, 300), uv(757, 320), uv(719, 340), uv(680, 360),
             uv(641, 377), uv(610, 382), uv(590, 386), uv(567, 384)],
    ))
    edges.append(yard(
        "j:0:acc-g2-in", "j:0:acc-mon-s",
        "Поверните налево и идите по аллее к фонтану.",
        "Идите по аллее к КПП №2 и поверните направо.",
        via=[uv(267, 300), uv(284, 320), uv(315, 340), uv(362, 360), uv(415, 380),
             uv(459, 383), uv(500, 384)],
    ))
    edges.append(yard(
        "j:0:acc-mon-s", "j:0:acc-lower-c",
        "Обогните фонтан со стороны памятника.",
        "Пройдите к памятнику, обогнув фонтан со стороны памятника.",
    ))

    # 4. Памятник и обход. К монументу — короткая ветка; сквозной маршрут
    #    встаёт спиной к памятнику и расходится к входам, не пересекая монумент.
    edges.append(yard(
        "j:0:acc-mon-s", "j:0:acc-mon-c",
        "Встаньте спиной к памятнику.",
        "Идите от памятника к аллее.",
    ))
    edges.append(yard(
        "j:0:acc-mon-c", "poi:0:monument",
        "Подойдите к памятнику.",
        "Отойдите от памятника.",
    ))
    edges.append(yard(
        "j:0:acc-mon-c", "j:0:acc-mon-r",
        "Справа — вход в южное крыло.",
        "Пройдите от правого входа к памятнику.",
    ))
    edges.append(yard(
        "j:0:acc-mon-c", "j:0:acc-mon-l",
        "Слева — вход в северное крыло.",
        "Пройдите от левого входа к памятнику.",
    ))

    # 5. Подходы к двум входам: снаружи через тамбур, дверь в боковой стенке
    #    (440,397→440,450→428,450 и 652,397→652,450→664,450) — точные точки.
    edges.append(yard(
        "j:0:acc-mon-r", "j:0:acc-yard-r1",
        "Идите к входу.",
        "Отойдите от входа.",
        via=[uv(478, 384)],
    ))
    edges.append(yard(
        "j:0:acc-yard-r1", "j:0:acc-yard-r2",
        "Войдите в тамбур.",
        "Выйдите из тамбура.",
    ))
    edges.append(yard(
        "j:0:acc-yard-r2", "yard:right",
        "Подойдите к двери в южное крыло.",
        "Отойдите от двери южного крыла.",
    ))
    edges.append(yard(
        "j:0:acc-mon-l", "j:0:acc-yard-l1",
        "Идите к входу.",
        "Отойдите от входа.",
        via=[uv(598, 383)],
    ))
    edges.append(yard(
        "j:0:acc-yard-l1", "j:0:acc-yard-l2",
        "Войдите в тамбур.",
        "Выйдите из тамбура.",
    ))
    edges.append(yard(
        "j:0:acc-yard-l2", "yard:left",
        "Подойдите к двери в северное крыло.",
        "Отойдите от двери северного крыла.",
    ))

    # 6. Тоннель под центром дворца и арка → yard:north.
    edges.append(yard(
        "j:0:acc-lower-c", "j:0:acc-tunnel-n",
        "Пройдите в тоннель под центром дворца.",
        "Выйдите из тоннеля на аллею.",
    ))
    edges.append(yard(
        "j:0:acc-tunnel-n", "j:0:acc-tunnel-s",
        "Идите по тоннелю прямо.",
        "Пройдите по тоннелю насквозь.",
        via=[uv(544, 474)],
    ))
    edges.append(yard(
        "j:0:acc-tunnel-s", "yard:north",
        "За тоннелем поверните налево и пройдите через арку.",
        "Войдите под арку и поверните направо к тоннелю под центром дворца.",
        via=[uv(600, 570)],
    ))

    # 7. Выходы в корпуса и словесный ориентир к двери северного крыла.
    #    Пропускной режим отмечен шагом gate, в текстах рёбер «пропуск» не повторяется.
    edges.append(edge(
        "yard:right", "e:62:right", kind="exit",
        text="Войдите в южное крыло через правый вход.",
        back="Выйдите из южного крыла во двор.",
    ))
    edges.append(edge(
        "yard:left", "e:62:left", kind="exit",
        text="Войдите в северное крыло через левый вход.",
        back="Выйдите из северного крыла во двор.",
    ))
    edges.append(edge(
        "gate:portal", "e:75:main", kind="exit",
        text="Войдите через Портал в вестибюль высотки.",
        back="Выйдите из вестибюля высотки через Портал на Лефортовскую набережную.",
    ))
    edges.append(edge(
        "yard:north", "e:109:yard", kind="guide",
        text="Войдите в северное крыло через дверь с табличкой «Э10».",
        back="Выйдите из северного крыла через дверь с табличкой «Э10».",
    ))
    return edges


# Обязательные алиасы поиска (проверяются при сборке и в тестах).
REQUIRED_ALIASES = {
    "gate:portal": ["Яуза", "вход с Яузы", "вход с набережной", "Лефортовская набережная",
                    "вход со стороны Яузы", "со стороны Яузы"],
    "gate:2": ["Бригадирский", "Бригадирский переулок", "проходная у Бригадирского",
               "КПП у Квантум Парка"],
    "gate:1": ["главная проходная", "проходная со стороны метро", "КПП у метро"],
    "yard:left": ["дворец", "Слободской дворец", "вход во дворец"],
    "yard:right": ["дворец", "Слободской дворец", "вход во дворец"],
    "yard:north": ["Э10", "Э-10", "вход Э10", "арка Э10"],
}

PATCHES = [
    {"id": "e:75:main", "label": "Портал · вестибюль высотки"},
]

REMOVE_EDGES = [
    ["e:75:main", "b:19"],
]


def validate(doc):
    """Структурная самопроверка перед записью (без внешних слоёв)."""
    errs = []
    own = {}
    for n in doc["nodes"]:
        nid = n["id"]
        if nid in own:
            errs.append(f"duplicate node {nid}")
        if nid in EXTERNAL_IDS:
            errs.append(f"own node collides with external id {nid}")
        own[nid] = n
        if n.get("sheet") != 0:
            errs.append(f"{nid}: sheet must be 0")
        if n.get("kind") not in ("poi", "junction", "entrance"):
            errs.append(f"{nid}: unexpected kind {n.get('kind')}")
        p = n.get("point")
        if not (isinstance(p, list) and len(p) == 2 and all(isinstance(v, (int, float)) for v in p)):
            errs.append(f"{nid}: bad point {p!r}")
    seen = set()
    for e in doc["edges"]:
        a, b = e["a"], e["b"]
        if a == b:
            errs.append(f"self edge {a}")
        for end in (a, b):
            if end not in own and end not in EXTERNAL_IDS:
                errs.append(f"edge {a}–{b}: unknown endpoint {end}")
        if a in EXTERNAL_ONLY and b in EXTERNAL_ONLY:
            errs.append(f"edge {a}–{b}: link between two external-only nodes")
        key = tuple(sorted((a, b)))
        if key in seen:
            errs.append(f"duplicate edge pair {key}")
        seen.add(key)
        if e["kind"] != "street" and ("via" in e or "zone" in e or "schematic" in e):
            errs.append(f"edge {a}–{b}: via/zone/schematic not allowed for {e['kind']}")
        if e.get("zone") == "yard":
            if not e.get("text") or not e.get("back"):
                errs.append(f"edge {a}–{b}: yard edge without text/back")
            if e.get("schematic") is not True:
                errs.append(f"edge {a}–{b}: yard edge must carry schematic:true")
            if any(w in (e.get("text", "") + " " + e.get("back", "")).lower()
                   for w in ("схематич", "пропуск", "ризалит", "апсид", "точк", "снизу", "обходя", "по оси")):
                errs.append(f"edge {a}–{b}: yard text contains service wording")
        elif "zone" in e:
            errs.append(f"edge {a}–{b}: unknown zone {e['zone']!r}")
        elif "schematic" in e:
            errs.append(f"edge {a}–{b}: schematic only allowed on yard edges")
        if e["kind"] == "street" and e.get("zone") != "yard" and ("text" in e or "back" in e):
            errs.append(f"edge {a}–{b}: outside street edge must not carry text/back")
        if e["kind"] in ("exit", "guide"):
            if not e.get("text") or not e.get("back"):
                errs.append(f"edge {a}–{b}: {e['kind']} without text/back")
            if "пропуск" in (e.get("text", "") + " " + e.get("back", "")).lower():
                errs.append(f"edge {a}–{b}: {e['kind']} must not repeat «пропуск» (pass is on gate step)")
    # КПП: ровно три, только у них gate:true.
    gate_nodes = [n for n in doc["nodes"] if n.get("gate")]
    if sorted(n["id"] for n in gate_nodes) != ["gate:1", "gate:2", "gate:portal"]:
        errs.append("gate:true must be set on gate:1, gate:2, gate:portal only")
    for n in gate_nodes:
        if n.get("kind") != "poi" or n.get("sheet") != 0 or n.get("building") != 19:
            errs.append(f"{n['id']}: gate node must be poi/sheet 0/building 19")
    for nid, required in REQUIRED_ALIASES.items():
        node = own.get(nid)
        if node is None:
            errs.append(f"required node {nid} missing")
            continue
        aliases = node.get("aliases") or []
        for a in required:
            if a not in aliases:
                errs.append(f"{nid}: missing alias {a!r}")
        if nid == "gate:portal":
            for text in [node.get("label", ""), node.get("side", ""), node.get("pass", "")] + aliases:
                if any(ch.isdigit() for ch in text) or "№" in text:
                    errs.append(f"gate:portal: number forbidden in {text!r}")
    for nid in ("yard:left", "yard:right", "yard:north"):
        if own.get(nid, {}).get("kind") != "poi":
            errs.append(f"{nid}: kind must be poi to be found by searchJourney")
    # номера 194/195 — омонимы на чертежах; в алиасы yard:north их не добавляем
    for a in own.get("yard:north", {}).get("aliases", []):
        if "194" in a or "195" in a:
            errs.append(f"yard:north: aliases must not mention 194/195 ({a!r})")
    if errs:
        raise SystemExit("access.json validation failed:\n  " + "\n  ".join(errs))


def main():
    doc = {
        "nodes": build_nodes(),
        "edges": build_edges(),
        "patches": PATCHES,
        "removeEdges": REMOVE_EDGES,
    }
    validate(doc)
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    yard_edges = [e for e in doc["edges"] if e.get("zone") == "yard"]
    print(f"written {OUT_PATH.relative_to(ROOT)}: {len(doc['nodes'])} nodes, {len(doc['edges'])} edges "
          f"(yard: {len(yard_edges)}, exit: {sum(e['kind'] == 'exit' for e in doc['edges'])}, "
          f"guide: {sum(e['kind'] == 'guide' for e in doc['edges'])}), "
          f"{len(doc['patches'])} patch, {len(doc['removeEdges'])} removeEdges")
    print("  gate:1    ", uv(821, 248), "gate:2", uv(266, 248), "portal", PORTAL_XY)
    for key in ("j:0:acc-tunnel-n", "j:0:acc-tunnel-s", "yard:north", "yard:right", "yard:left",
                "poi:0:monument", "poi:0:fountain"):
        print(f"  {key:20s}", next(n["point"] for n in doc["nodes"] if n["id"] == key))


if __name__ == "__main__":
    main()
