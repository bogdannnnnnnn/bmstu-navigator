// Чистый модуль маршрутизации по размеченной сети навигатора (без DOM и сетевых запросов).
// Контракт: .studio/nav-ref/network.md, .studio/nav-ref/p2/contract.md;
// описание поведения и коды дефектов: docs/JOURNEY.md.
//
// Экспорт:
//   buildJourneyIndex(chunks, atlasIndex, composites) -> index
//   searchJourney(index, text, limit = 12) -> Node[]
//   planJourney(index, refs, { preferLift = false, gateId = null } = {}) -> { status, steps, message, gateIds }
//   journeyPoint(index, node) -> { level, point }

// room-codes.js — необязательный модуль расписания (слой letters): если файла нет или он сломан,
// маршрутизация продолжает работать без канона расписания (деградация без падения импорта).
let applyRoomCodes = null;
try {
  const roomCodesModule = await import('./room-codes.js');
  if (roomCodesModule && typeof roomCodesModule.applyRoomCodes === 'function') {
    applyRoomCodes = roomCodesModule.applyRoomCodes;
  }
} catch (err) {
  applyRoomCodes = null;
}

const NODE_KINDS = new Set(['room', 'building', 'poi', 'junction', 'stairs', 'lift', 'entrance']);
const EDGE_KINDS = new Set(['walk', 'street', 'seam', 'stairs', 'lift', 'exit', 'guide', 'gap']);
const TEXT_REQUIRED = new Set(['stairs', 'lift', 'exit', 'guide']);
const SEARCHABLE_KINDS = new Set(['room', 'building', 'poi']);
const ROOM_FILLERS = new Set(['ауд', 'аудитория', 'аудитории', 'аудиторию', 'каб', 'кабинет', 'кабинеты', 'комната']);

// ГУК — единый комплекс: 15 Дворец, 17 Клубный (Дом физики), 19 высотка, 21 север, 22 юг.
// На улице остаётся ориентир b:19 (снаружи КПП №1), а на листе 0 — реальные узлы контроля gate:*.
const GUK_BUILDINGS = new Set([15, 17, 19, 21, 22]);
const STREET_BUILDING_ALIAS = new Map([[15, 19], [17, 19], [19, 19], [21, 19], [22, 19]]);
const GATE_IDS = ['gate:1', 'gate:2', 'gate:portal'];
const GATE_ID_SET = new Set(GATE_IDS);

const MAX_SYNTHETIC_GAPS = 2;
const GAP_COST = 90;
const TUNNEL_WAY_ID = 316603147;
const TUNNEL_TITLE = 'Подземный переход под Госпитальным переулком';
const TUNNEL_DETAIL = 'Не переходите Яузу.';

// Физическая длина: пиксели чертежей ГУК в системе склейки ≈ 55 px/м (высотка — масштаб 1),
// координаты листа 0 (улица, двор) — приблизительно метры. Вес ребра — метры, не число узлов.
const PX_PER_METER = 55;
const EDGE_EPS = 0.02;
// Небольшой приоритет адресного направления КПП (метры): если другой КПП заметно короче, выигрывает длина.
const GATE_PRIORITY_BIAS = 45;
const TURN_SPLIT_DEG = 30;
// Штраф за смену вертикального режима (лифт ↔ лестница) внутри одного плеча:
// если лифт уже неизбежен (лестница на старте недоступна/gap), остаёмся на нём до этажа назначения,
// пока нет промежуточной остановки (новое плечо) и подтверждённый однорежимный вариант не хуже.
const VERTICAL_SWITCH_PENALTY = 1200;
// Внутренние маршруты ГУК: при наличии полноценного пути на том же отображаемом
// этаже/сборке этаж ради среза не меняется. Если такого пути нет, добавка за
// каждый вертикальный шаг склоняет выбор к ближайшему этажу, не запрещая
// далёкий обход, когда он существенно короче.
const FLOOR_HOP_PRIORITY_BIAS = 20;
// Внутри ГУК guide — функциональная связь без линии, но не бесплатный срез:
// при ранжировании (в т.ч. между разными этажами) учитывается её геометрическая
// длина и небольшая добавка, чтобы при равноценной вертикали предпочесть
// размеченный коридор. Базовое значение edgeCost('guide') не меняется.
const FLOOR_GUIDE_PRIORITY_BIAS = 15;

function isFiniteNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function isFiniteNumLike(v) {
  if (typeof v === 'number') return Number.isFinite(v);
  return typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v));
}

function validPoint(p) {
  return Array.isArray(p) && p.length >= 2 && isFiniteNum(p[0]) && isFiniteNum(p[1]);
}

function round2(v) {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

function addDefect(defects, code, message, extra) {
  defects.push({ code, message, ...(extra || {}) });
}

function streetBuildingId(id) {
  return STREET_BUILDING_ALIAS.has(id) ? STREET_BUILDING_ALIAS.get(id) : id;
}

function polylineLength(points) {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const dx = points[i][0] - points[i - 1][0];
    const dy = points[i][1] - points[i - 1][1];
    total += Math.hypot(dx, dy);
  }
  return total;
}

// Достаёт OSM way id (например, w316603147 → 316603147) из id/метаданных узла или ребра.
function collectWayIds(value, out, depth = 0) {
  if (value == null || depth > 5) return;
  if (typeof value === 'string') {
    const re = /(?:^|[^\p{L}\p{N}])(?:w)?(\d{8,})(?=$|[^\p{L}\p{N}])/giu;
    let m;
    while ((m = re.exec(value)) !== null) {
      const n = Number(m[1]);
      if (Number.isSafeInteger(n)) out.add(n);
    }
    return;
  }
  if (typeof value === 'number') {
    if (Number.isSafeInteger(value) && value >= 100000000) out.add(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const v of value) collectWayIds(v, out, depth + 1);
    return;
  }
  if (typeof value === 'object') {
    for (const v of Object.values(value)) collectWayIds(v, out, depth + 1);
  }
}

/* -------------------------------------------------------------------------- */
/* Построение индекса                                                          */
/* -------------------------------------------------------------------------- */

function processComposites(composites, sheetInfo, defects) {
  const bySheet = new Map();
  const byId = new Map();
  if (composites == null) {
    addDefect(defects, 'composites-missing', 'Документ composites.json не передан: склейка этажей недоступна.');
    return { bySheet, byId };
  }
  const list = Array.isArray(composites)
    ? composites
    : (typeof composites === 'object' && Array.isArray(composites.composites) ? composites.composites : null);
  if (!list) {
    addDefect(defects, 'composites-invalid', 'composites.json не содержит списка composites.');
    return { bySheet, byId };
  }
  for (const comp of list) {
    if (!comp || typeof comp !== 'object' || !isFiniteNumLike(comp.id)) {
      addDefect(defects, 'bad-composite', 'Пропущена склейка без корректного id.');
      continue;
    }
    const cid = Number(comp.id);
    byId.set(cid, comp);
    const parts = Array.isArray(comp.parts) ? comp.parts : [];
    if (!Array.isArray(comp.parts)) {
      addDefect(defects, 'bad-composite-parts', `У склейки ${cid} нет массива parts.`, { composite: cid });
    }
    for (const part of parts) {
      if (!part || typeof part !== 'object' || !isFiniteNumLike(part.level)) {
        addDefect(defects, 'bad-composite-part', `У склейки ${cid} пропущена часть без level.`, { composite: cid });
        continue;
      }
      const level = Number(part.level);
      const scale = part.scale == null ? 1 : Number(part.scale);
      if (!Number.isFinite(scale) || scale <= 0) {
        addDefect(defects, 'bad-composite-scale', `У части ${level} склейки ${cid} некорректный scale.`, { composite: cid, level });
        continue;
      }
      if (!validPoint(part.offset)) {
        addDefect(defects, 'bad-composite-offset', `У части ${level} склейки ${cid} некорректный offset.`, { composite: cid, level });
        continue;
      }
      // Поворот части: 0/90/180/270° ПО ЧАСОВОЙ в осях X→, Y↓ вокруг начала,
      // затем перенос в положительный квадрант (+h,0; +w,+h; 0,+w), затем scale и offset.
      // Размеры w,h берутся из atlas/index.json (sheetInfo).
      const rotate = part.rotate == null ? 0 : Number(part.rotate);
      if (![0, 90, 180, 270].includes(rotate)) {
        addDefect(defects, 'bad-composite-rotate', `У части ${level} склейки ${cid} некорректный rotate (ожидается 0/90/180/270).`, { composite: cid, level, rotate: part.rotate });
        continue;
      }
      let w = null;
      let h = null;
      if (sheetInfo instanceof Map) {
        const sinfo = sheetInfo.get(level);
        if (sinfo && isFiniteNum(sinfo.w) && isFiniteNum(sinfo.h)) {
          w = sinfo.w;
          h = sinfo.h;
        }
      }
      if (rotate !== 0 && (w == null || h == null)) {
        addDefect(defects, 'composite-rotate-size', `У части ${level} склейки ${cid} нет размеров листа в atlas для поворота на ${rotate}°.`, { composite: cid, level });
        continue;
      }
      if (level === 0) {
        addDefect(defects, 'composite-street-part', `Улица (лист 0) не может входить в склейку ${cid}.`, { composite: cid, level });
        continue;
      }
      if (bySheet.has(level)) {
        addDefect(defects, 'duplicate-composite-sheet', `Лист ${level} уже привязан к другой склейке.`, {
          composite: cid, level, kept: bySheet.get(level).compositeId,
        });
        continue;
      }
      bySheet.set(level, {
        compositeId: cid,
        level: cid,
        scale,
        offset: [part.offset[0], part.offset[1]],
        rotate,
        w,
        h,
        floor: comp.floor,
        label: comp.label,
        role: part.role,
        side: part.side,
        title: part.title,
      });
    }
  }
  return { bySheet, byId };
}

function processAtlas(atlasIndex, defects) {
  const sheetInfo = new Map();
  const buildings = new Map();
  if (atlasIndex == null) {
    addDefect(defects, 'atlas-missing', 'Документ atlas/index.json не передан: сведения о листах недоступны.');
    return { sheetInfo, buildings };
  }
  if (typeof atlasIndex !== 'object' || !Array.isArray(atlasIndex.buildings)) {
    addDefect(defects, 'atlas-invalid', 'atlas/index.json не содержит массива buildings.');
    return { sheetInfo, buildings };
  }
  for (const b of atlasIndex.buildings) {
    if (!b || typeof b !== 'object' || !isFiniteNumLike(b.id)) {
      addDefect(defects, 'bad-atlas-building', 'Пропущено здание атласа без корректного id.');
      continue;
    }
    const bid = Number(b.id);
    if (!buildings.has(bid)) buildings.set(bid, b);
    const levels = Array.isArray(b.levels) ? b.levels : [];
    for (const lvl of levels) {
      if (!lvl || typeof lvl !== 'object' || !isFiniteNumLike(lvl.id)) continue;
      const lid = Number(lvl.id);
      if (sheetInfo.has(lid)) continue;
      sheetInfo.set(lid, {
        id: lid,
        building: bid,
        label: lvl.label != null ? String(lvl.label) : '',
        w: lvl.w,
        h: lvl.h,
        block: b.block,
        name: b.name,
      });
    }
  }
  return { sheetInfo, buildings };
}

const GUK_GROUP = [15, 17, 19, 21, 22];
const BUILDING_WORD_STOP = new Set([
  'учебный', 'учебное', 'учебная', 'учебно', 'лабораторный', 'лабораторное', 'лаборатория', 'лаборатории',
  'корпус', 'корпуса', 'здание', 'здания', 'административное', 'административный', 'административного',
  'центр', 'центра', 'систем', 'системы', 'технологий', 'технологии', 'кафедры', 'кафедра',
  'имени', 'им', 'для', 'при', 'по', 'в', 'во', 'на', 'и', 'а', 'к', 'с', 'из', 'от', 'до', 'у', 'о', 'об',
]);
const LAT_TO_CYR = { a: 'а', b: 'в', c: 'с', d: 'д', e: 'е', k: 'к', m: 'м', h: 'н', o: 'о', p: 'р', x: 'х' };
const CYR_TO_LAT = { а: 'a', в: 'b', с: 'c', д: 'd', е: 'e', к: 'k', м: 'm', н: 'h', о: 'o', р: 'p', х: 'x' };

function codeVariants(token) {
  const out = new Set([token]);
  if (/^[a-e]\d+[a-zа-я]?$/.test(token)) {
    out.add([...token].map((ch) => LAT_TO_CYR[ch] || ch).join(''));
  }
  if (/^[а-е]\d+[a-zа-я]?$/.test(token)) {
    out.add([...token].map((ch) => CYR_TO_LAT[ch] || ch).join(''));
  }
  return [...out];
}

function phraseVariants(tokens) {
  let combos = [[]];
  for (const token of tokens) {
    const variants = codeVariants(token);
    const next = [];
    for (const combo of combos) {
      for (const v of variants) {
        if (next.length < 32) next.push([...combo, v]);
      }
    }
    combos = next;
  }
  return combos.map((combo) => combo.join(' '));
}

function addBuildingTerm(terms, termsById, tokens, bid) {
  if (!tokens || !tokens.length) return;
  for (const phrase of phraseVariants(tokens)) {
    if (!phrase) continue;
    if (!terms.has(phrase)) terms.set(phrase, new Set());
    terms.get(phrase).add(bid);
    if (!termsById.has(bid)) termsById.set(bid, new Set());
    termsById.get(bid).add(phrase);
  }
}

function isBuildingKeywordToken(t) {
  return !!t && t.length >= 2 && !BUILDING_WORD_STOP.has(t) && !/^\d+$/.test(t);
}

// Названия/коды корпусов: atlasBuildings.id/name/block + уличные b:<building> label/aliases.
function buildBuildingTerms(atlasBuildings, byId) {
  const terms = new Map();
  const termsById = new Map();

  for (const node of byId.values()) {
    if (node.kind !== 'building' || node.uncertain === true) continue;
    const bid = Number(node.building);
    if (!Number.isFinite(bid)) continue;
    const targets = new Set([bid]);
    if (GUK_GROUP.includes(bid)) for (const g of GUK_GROUP) targets.add(g);
    const rawPhrases = [];
    if (typeof node.label === 'string') rawPhrases.push(node.label);
    if (Array.isArray(node.aliases)) {
      for (const a of node.aliases) if (typeof a === 'string') rawPhrases.push(a);
    }
    for (const raw of rawPhrases) {
      const norm = normText(raw);
      if (!norm) continue;
      const tokens = norm.split(' ');
      for (const target of targets) {
        addBuildingTerm(terms, termsById, tokens, target);
        for (const t of tokens) {
          if (t.length >= 2 && !BUILDING_WORD_STOP.has(t)) addBuildingTerm(terms, termsById, [t], target);
          else if (tokens.length === 1 && t.length === 1 && !BUILDING_WORD_STOP.has(t)) addBuildingTerm(terms, termsById, [t], target);
        }
      }
    }
  }

  for (const [bid, b] of atlasBuildings) {
    addBuildingTerm(terms, termsById, [String(bid)], bid);
    const nameNorm = normText(b && b.name);
    if (nameNorm) {
      const nt = nameNorm.split(' ');
      addBuildingTerm(terms, termsById, nt, bid);
      for (const t of nt) if (isBuildingKeywordToken(t)) addBuildingTerm(terms, termsById, [t], bid);
    }
    const blockNorm = normText(b && b.block);
    if (blockNorm) {
      const bt = blockNorm.split(' ');
      // «A1 ГУК» — общий ярлык кампуса, а не имя отдельного корпуса; общий ГУК задан группой 19/21/22.
      if (!bt.includes('гук')) {
        addBuildingTerm(terms, termsById, bt, bid);
        for (const t of bt) if (isBuildingKeywordToken(t)) addBuildingTerm(terms, termsById, [t], bid);
      }
    }
  }

  const staticTerms = [
    [20, ['л']],
    [28, ['бм']],
    [37, ['b3', 'в3', 'казармы', 'фанагорийские казармы']],
  ];
  for (const g of GUK_GROUP) staticTerms.push([g, ['гук']]);
  for (const [bid, list] of staticTerms) {
    for (const raw of list) {
      const norm = normText(raw);
      if (norm) addBuildingTerm(terms, termsById, norm.split(' '), bid);
    }
  }
  return { terms, termsById };
}

function normalizeNode(raw, chunkIndex, defects) {
  if (!raw || typeof raw !== 'object') {
    addDefect(defects, 'invalid-node', 'Узел не является объектом.', { chunk: chunkIndex });
    return null;
  }
  const id = raw.id;
  if (typeof id !== 'string' || !id || /\s/.test(id)) {
    addDefect(defects, 'bad-node-id', 'Некорректный id узла.', { chunk: chunkIndex, id: raw.id });
    return null;
  }
  if (!isFiniteNumLike(raw.sheet)) {
    addDefect(defects, 'bad-node-sheet', `Узел ${id}: некорректный sheet.`, { id });
    return null;
  }
  const sheet = Number(raw.sheet);
  if (!validPoint(raw.point)) {
    addDefect(defects, 'bad-node-point', `Узел ${id}: point должен быть [x, y] с числами.`, { id });
    return null;
  }
  const kind = raw.kind;
  if (typeof kind !== 'string' || !NODE_KINDS.has(kind)) {
    addDefect(defects, 'bad-node-kind', `Узел ${id}: неизвестный kind «${String(kind)}».`, { id, kind });
    return null;
  }
  const node = {
    ...raw,
    id,
    sheet,
    point: [raw.point[0], raw.point[1]],
    kind,
    aliases: [],
  };
  delete node.center;
  if (raw.center !== undefined) {
    if (validPoint(raw.center)) node.center = [raw.center[0], raw.center[1]];
    else addDefect(defects, 'bad-node-center', `Узел ${id}: некорректный center.`, { id });
  }
  if (kind === 'room' && !validPoint(raw.center)) {
    addDefect(defects, 'room-missing-center', `Аудитория ${id}: не указан center — номер может негде показать на плане.`, { id });
  }
  if (raw.label !== undefined && raw.label !== null && typeof raw.label !== 'string') {
    addDefect(defects, 'bad-node-label', `Узел ${id}: label не строка.`, { id });
    node.label = String(raw.label);
  }
  if (!(typeof node.label === 'string' && node.label.trim()) && kind === 'room') {
    addDefect(defects, 'room-missing-label', `Аудитория ${id}: отсутствует label.`, { id });
  }
  if (raw.displayLabel !== undefined && raw.displayLabel !== null) {
    if (typeof raw.displayLabel === 'string') node.displayLabel = raw.displayLabel.trim();
    else {
      addDefect(defects, 'bad-node-display-label', `Узел ${id}: displayLabel не строка.`, { id });
      delete node.displayLabel;
    }
  }
  if (raw.uncertain !== undefined) node.uncertain = raw.uncertain === true;
  if (Array.isArray(raw.aliases)) {
    node.aliases = raw.aliases.filter((a) => typeof a === 'string' && a.trim()).map((a) => a.trim());
  } else if (raw.aliases != null) {
    addDefect(defects, 'bad-node-aliases', `Узел ${id}: aliases должен быть массивом строк.`, { id });
  }
  if (raw.building !== undefined && raw.building !== null) {
    if (isFiniteNumLike(raw.building)) node.building = Number(raw.building);
    else {
      addDefect(defects, 'bad-node-building', `Узел ${id}: building должен быть числом.`, { id });
      delete node.building;
    }
  }
  if (typeof node.label === 'string') node.label = node.label.trim();
  return node;
}

function normalizeEdge(raw, chunkIndex, byId, compositesBySheet, defects) {
  if (!raw || typeof raw !== 'object') {
    addDefect(defects, 'invalid-edge', 'Ребро не является объектом.', { chunk: chunkIndex });
    return null;
  }
  const a = raw.a;
  const b = raw.b;
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) {
    addDefect(defects, 'bad-edge-endpoints', 'Ребро без корректных a и b.', { chunk: chunkIndex });
    return null;
  }
  const missing = [];
  if (!byId.has(a)) missing.push(a);
  if (!byId.has(b)) missing.push(b);
  if (missing.length) {
    addDefect(defects, 'unknown-node', `Ребро ${a} — ${b} ссылается на отсутствующие узлы: ${missing.join(', ')}.`, {
      a, b, missing, chunk: chunkIndex,
    });
    return null;
  }
  if (a === b) {
    addDefect(defects, 'self-edge', `Ребро ${a} замкнуто само на себя.`, { a, chunk: chunkIndex });
    return null;
  }
  const kind = raw.kind;
  if (typeof kind !== 'string' || !EDGE_KINDS.has(kind)) {
    addDefect(defects, 'bad-edge-kind', `Ребро ${a} — ${b}: неизвестный kind «${String(kind)}».`, { a, b, kind, chunk: chunkIndex });
    return null;
  }
  let via = [];
  if (raw.via != null) {
    if (!Array.isArray(raw.via) || !raw.via.every(validPoint)) {
      addDefect(defects, 'bad-via', `Ребро ${a} — ${b}: via должен быть массивом точек [x, y].`, { a, b, kind, chunk: chunkIndex });
      return null;
    }
    via = raw.via.map((p) => [p[0], p[1]]);
  }
  const text = typeof raw.text === 'string' ? raw.text.trim() : '';
  const back = typeof raw.back === 'string' ? raw.back.trim() : '';
  if (TEXT_REQUIRED.has(kind) && (!text || !back)) {
    addDefect(defects, 'missing-text', `Ребро ${a} — ${b} (${kind}) должно иметь непустые text и back.`, { a, b, kind, chunk: chunkIndex });
    return null;
  }
  const na = byId.get(a);
  const nb = byId.get(b);

  if (kind === 'walk') {
    if (na.sheet !== nb.sheet) {
      addDefect(defects, 'walk-cross-sheet', `Ребро walk ${a} — ${b} соединяет разные листы (${na.sheet} и ${nb.sheet}).`, { a, b, chunk: chunkIndex });
      return null;
    }
    if (na.sheet === 0) {
      addDefect(defects, 'walk-on-street', `Ребро walk ${a} — ${b} на улице должно быть kind:"street".`, { a, b, chunk: chunkIndex });
      return null;
    }
  } else if (kind === 'street') {
    if (na.sheet !== 0 || nb.sheet !== 0) {
      addDefect(defects, 'street-outside', `Ребро street ${a} — ${b} должно соединять узлы улицы (лист 0).`, { a, b, chunk: chunkIndex });
      return null;
    }
  } else if (kind === 'seam') {
    if (via.length) {
      addDefect(defects, 'seam-with-via', `Шов ${a} — ${b} не должен иметь via.`, { a, b, chunk: chunkIndex });
      return null;
    }
    if (na.sheet === nb.sheet) {
      addDefect(defects, 'seam-same-sheet', `Шов ${a} — ${b} соединяет узлы одного листа ${na.sheet}.`, { a, b, chunk: chunkIndex });
      return null;
    }
    const ca = compositesBySheet.get(na.sheet);
    const cb = compositesBySheet.get(nb.sheet);
    if (!ca || !cb || ca.compositeId !== cb.compositeId) {
      addDefect(defects, 'seam-not-composite', `Шов ${a} — ${b}: листы ${na.sheet} и ${nb.sheet} не входят в одну склейку.`, { a, b, chunk: chunkIndex });
      return null;
    }
  } else if (kind === 'stairs' || kind === 'lift') {
    if (na.sheet === nb.sheet) {
      addDefect(defects, 'vertical-same-sheet', `Переход ${kind} ${a} — ${b} должен соединять разные листы.`, { a, b, kind, chunk: chunkIndex });
      return null;
    }
    if (na.sheet === 0 || nb.sheet === 0) {
      addDefect(defects, 'vertical-on-street', `Переход ${kind} ${a} — ${b} не может вести на улицу (лист 0).`, { a, b, kind, chunk: chunkIndex });
      return null;
    }
  } else if (kind === 'exit') {
    const aStreet = na.sheet === 0;
    const bStreet = nb.sheet === 0;
    if (aStreet === bStreet) {
      addDefect(defects, 'exit-not-street', `Выход ${a} — ${b} должен соединять лист корпуса и улицу (лист 0).`, { a, b, chunk: chunkIndex });
      return null;
    }
  }
  if (kind !== 'walk' && kind !== 'street' && via.length) {
    // Для неграфических переходов via не рисуем: фиксируем дефект и отбрасываем via.
    addDefect(defects, 'unexpected-via', `У ребра ${a} — ${b} (${kind}) via не используется и отброшен.`, { a, b, kind, chunk: chunkIndex });
    via = [];
  }

  // doorPoint — второй порог комнаты на ребре walk ровно с одной комнатой (px того же листа).
  let doorPoint = null;
  let doorRoomId = null;
  if (raw.doorPoint !== undefined && raw.doorPoint !== null) {
    const roomEndpoints = [na, nb].filter((n) => n.kind === 'room');
    if (kind !== 'walk') {
      addDefect(defects, 'door-point-not-walk', `Ребро ${a} — ${b}: doorPoint допустим только для walk.`, { a, b, kind, chunk: chunkIndex });
    } else if (roomEndpoints.length !== 1) {
      addDefect(defects, 'door-point-room-count', `Ребро ${a} — ${b}: doorPoint требует ровно одну комнату на конце.`, { a, b, kind, chunk: chunkIndex });
    } else if (!validPoint(raw.doorPoint)) {
      addDefect(defects, 'bad-door-point', `Ребро ${a} — ${b}: doorPoint должен быть [x, y] с числами.`, { a, b, chunk: chunkIndex });
    } else {
      doorPoint = [raw.doorPoint[0], raw.doorPoint[1]];
      doorRoomId = roomEndpoints[0].id;
    }
  }

  const wayIds = new Set();
  collectWayIds(raw, wayIds);

  // Дворовый шаг: только street с zone:"yard" (направленный текст text/back).
  const zone = kind === 'street' && raw.zone === 'yard' ? 'yard' : '';
  const schematic = raw.schematic === true || raw.approximate === true;
  //note — внутренняя пометка ребра (например, «Вход в 320.1ю через 320ю.»);
  // through/viaRoom/enterVia — явная ссылка на комнату, через которую проходит вход.
  const note = typeof raw.note === 'string' ? raw.note.trim() : '';
  const extra = {};
  for (const key of ['through', 'viaRoom', 'enterVia']) {
    if (typeof raw[key] === 'string' && raw[key].trim()) extra[key] = raw[key].trim();
  }

  return {
    a,
    b,
    kind,
    text,
    back,
    via,
    zone,
    schematic,
    doorPoint,
    doorRoomId,
    note,
    ...extra,
    wayIds: [...wayIds],
    chunk: chunkIndex,
  };
}

function pairKey(a, b) {
  return a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
}

function mergeAliasLists(baseAliases, patchAliases) {
  const out = [];
  const seen = new Set();
  const add = (value) => {
    if (typeof value !== 'string') return;
    const s = value.trim();
    if (!s || seen.has(s)) return;
    seen.add(s);
    out.push(s);
  };
  if (Array.isArray(baseAliases)) for (const v of baseAliases) add(v);
  if (Array.isArray(patchAliases)) for (const v of patchAliases) add(v);
  return out;
}

// Патч существующего узла поверх сырого: id/sheet/kind сохраняются; point и center
// применяются только валидной парой [x, y] с числами; aliases объединяются.
function applyNodePatch(raw, patch, defects, chunkIndex) {
  const out = { ...raw };
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'id' || key === 'sheet' || key === 'kind' || key === 'aliases') continue;
    if (key === 'point' || key === 'center') {
      if (Array.isArray(value) && value.length === 2 && isFiniteNum(value[0]) && isFiniteNum(value[1])) {
        out[key] = [value[0], value[1]];
      } else if (defects) {
        addDefect(defects, 'bad-patch', `Патч узла ${raw.id}: ${key} должен быть парой [x, y] с числами; поле пропущено.`, { id: raw.id, field: key, chunk: chunkIndex });
      }
      continue;
    }
    out[key] = value;
  }
  if (patch.aliases !== undefined) out.aliases = mergeAliasLists(raw.aliases, patch.aliases);
  return out;
}

// Дворовые узлы: явные yard-узлы и концы street-рёбер с zone:"yard"; связность — только по yard-рёбрам
// листа 0, без пересечения узлов КПП (чтобы не втянуть внешнюю уличную сеть).
function computeYardNodes(index) {
  const yard = new Set();
  const queue = [];
  const add = (id) => {
    if (!id || yard.has(id)) return;
    const node = index.byId.get(id);
    if (!node || node.sheet !== 0 || isGateNode(node)) return;
    yard.add(id);
    queue.push(id);
  };
  for (const node of index.byId.values()) {
    if (isGateNode(node) || node.sheet !== 0) continue;
    if (node.zone === 'yard' || node.yard === true || (typeof node.id === 'string' && /^yard[:._-]/i.test(node.id))) add(node.id);
  }
  for (const edge of index.edges) {
    if (edge.kind === 'street' && edge.zone === 'yard') {
      add(edge.a);
      add(edge.b);
    }
  }
  while (queue.length) {
    const id = queue.pop();
    const recs = index.adj.get(id) || [];
    for (const rec of recs) {
      const edge = rec.edge;
      if (!edge || rec.kind !== 'street' || edge.zone !== 'yard') continue;
      add(rec.to);
    }
  }
  return yard;
}

export function buildJourneyIndex(chunks, atlasIndex, composites) {
  const defects = [];

  const { sheetInfo, buildings: atlasBuildings } = processAtlas(atlasIndex, defects);
  const { bySheet: compositesBySheet, byId: compositeDocs } = processComposites(composites, sheetInfo, defects);

  const list = Array.isArray(chunks) ? chunks : [];
  if (!Array.isArray(chunks)) {
    addDefect(defects, 'chunks-invalid', 'chunks не массив: доступных групп данных нет.');
  }

  // Проход 1: сырые узлы, патчи и removeEdges по слоям в порядке контракта.
  const rawRecords = [];
  const rawNodeIds = new Set();
  const patchesById = new Map();
  const layers = [];
  for (let ci = 0; ci < list.length; ci++) {
    const chunk = list[ci];
    if (!chunk || typeof chunk !== 'object') {
      addDefect(defects, 'missing-chunk', `Группа данных №${ci} недоступна или пуста.`, { chunk: ci });
      layers.push({ ci, chunk: null, removePairs: [], rawEdges: [] });
      continue;
    }
    if (Array.isArray(chunk.nodes)) {
      for (const raw of chunk.nodes) {
        if (raw && typeof raw === 'object' && typeof raw.id === 'string' && raw.id && !/\s/.test(raw.id)) rawNodeIds.add(raw.id);
        rawRecords.push({ ci, raw });
      }
    } else {
      addDefect(defects, 'bad-chunk-nodes', `В группе №${ci} отсутствует массив nodes.`, { chunk: ci });
    }

    if (chunk.patches != null) {
      if (!Array.isArray(chunk.patches)) {
        addDefect(defects, 'bad-patches', `В группе №${ci} patches не массив.`, { chunk: ci });
      } else {
        for (const patch of chunk.patches) {
          if (!patch || typeof patch !== 'object' || typeof patch.id !== 'string' || !patch.id || /\s/.test(patch.id)) {
            addDefect(defects, 'bad-patch', `В группе №${ci} пропущен патч без корректного id.`, { chunk: ci });
            continue;
          }
          if (!patchesById.has(patch.id)) patchesById.set(patch.id, []);
          patchesById.get(patch.id).push({ patch, ci });
        }
      }
    }

    const removePairs = [];
    if (chunk.removeEdges != null) {
      if (!Array.isArray(chunk.removeEdges)) {
        addDefect(defects, 'bad-remove-edges', `В группе №${ci} removeEdges не массив.`, { chunk: ci });
      } else {
        for (const pair of chunk.removeEdges) {
          if (
            !Array.isArray(pair) || pair.length !== 2
            || typeof pair[0] !== 'string' || typeof pair[1] !== 'string'
            || !pair[0] || !pair[1] || pair[0] === pair[1]
          ) {
            addDefect(defects, 'bad-remove-edge', `В группе №${ci} некорректная пара removeEdges.`, { chunk: ci });
            continue;
          }
          removePairs.push(pairKey(pair[0], pair[1]));
        }
      }
    }

    const rawEdges = [];
    if (Array.isArray(chunk.edges)) {
      for (const edge of chunk.edges) rawEdges.push(edge);
    } else {
      addDefect(defects, 'bad-chunk-edges', `В группе №${ci} отсутствует массив edges.`, { chunk: ci });
    }
    layers.push({ ci, chunk, removePairs, rawEdges });
  }

  for (const id of patchesById.keys()) {
    if (!rawNodeIds.has(id)) {
      addDefect(defects, 'patch-unknown-node', `Патч ссылается на отсутствующий узел ${id}; пропущен.`, { id });
    }
  }

  // Патчи применяются к сырым узлам до нормализации (не мутируем исходные объекты).
  const patchedRecords = rawRecords.map(({ ci, raw }) => {
    if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string') return { ci, raw };
    const listP = patchesById.get(raw.id);
    if (!listP || !listP.length) return { ci, raw };
    let cur = raw;
    for (const { patch } of listP) cur = applyNodePatch(cur, patch, defects, ci);
    return { ci, raw: cur };
  });

  // room-codes.js: канон расписания применяется к сырым узлам после наложений и ДО normalizeNode.
  let nodesForCodes = patchedRecords.map((r) => r.raw);
  if (typeof applyRoomCodes === 'function') {
    try {
      const coded = applyRoomCodes(nodesForCodes, atlasIndex);
      if (Array.isArray(coded)) nodesForCodes = coded;
      else addDefect(defects, 'room-codes-invalid', 'applyRoomCodes вернул не массив узлов; использованы узлы без расписания.');
    } catch (err) {
      addDefect(defects, 'room-codes-failed', `applyRoomCodes завершился ошибкой: ${err && err.message ? err.message : String(err)}.`);
    }
  }
  const codedById = new Map();
  for (const node of nodesForCodes) {
    if (node && typeof node === 'object' && typeof node.id === 'string' && !codedById.has(node.id)) codedById.set(node.id, node);
  }
  const codedUsed = new Set();

  // Проход 2: нормализация узлов.
  const byId = new Map();
  const adj = new Map();
  const nodeChunk = new Map();
  const chunkNodes = new Map();
  const nodeWayIds = new Map();
  const taggedWayIds = new Set();
  for (let ci = 0; ci < list.length; ci++) chunkNodes.set(ci, []);
  for (let idx = 0; idx < patchedRecords.length; idx++) {
    const { ci, raw } = patchedRecords[idx];
    let effectiveRaw = raw;
    let usedCoded = false;
    if (raw && typeof raw === 'object' && typeof raw.id === 'string') {
      const coded = codedById.get(raw.id);
      if (coded && !codedUsed.has(raw.id)) {
        effectiveRaw = coded;
        usedCoded = true;
      }
    }
    const node = normalizeNode(effectiveRaw, ci, defects);
    if (!node) continue;
    if (byId.has(node.id)) {
      addDefect(defects, 'duplicate-node', `Узел ${node.id} повторяется; оставлена первая версия.`, { id: node.id, chunk: ci });
      continue;
    }
    if (usedCoded) codedUsed.add(raw.id);
    byId.set(node.id, node);
    adj.set(node.id, []);
    nodeChunk.set(node.id, ci);
    if (chunkNodes.has(ci)) chunkNodes.get(ci).push(node);
    const nWays = new Set();
    collectWayIds(effectiveRaw, nWays);
    if (nWays.size) {
      nodeWayIds.set(node.id, [...nWays]);
      for (const w of nWays) taggedWayIds.add(w);
    }
  }

  // Проход 3: рёбра по слоям. removeEdges слоя удаляет прежние рёбра пары в обоих направлениях
  // ДО добавления собственных рёбер этого слоя.
  const edges = [];
  for (const layer of layers) {
    if (!layer || !layer.chunk) continue;
    if (layer.removePairs.length) {
      const removeSet = new Set(layer.removePairs);
      for (let k = edges.length - 1; k >= 0; k--) {
        if (removeSet.has(pairKey(edges[k].a, edges[k].b))) edges.splice(k, 1);
      }
    }
    for (const raw of layer.rawEdges) {
      const edge = normalizeEdge(raw, layer.ci, byId, compositesBySheet, defects);
      if (!edge) continue;
      edges.push(edge);
      for (const w of edge.wayIds) taggedWayIds.add(w);
    }
  }

  // Смежность с физической длиной ребра (метры, не число узлов).
  const geoIndex = { composites: compositesBySheet, sheetInfo };
  for (const edge of edges) {
    const na = byId.get(edge.a);
    const nb = byId.get(edge.b);
    const length = physicalMeters(geoIndex, edge, na, nb);
    adj.get(edge.a).push({ to: edge.b, kind: edge.kind, edge, dir: 1, length });
    adj.get(edge.b).push({ to: edge.a, kind: edge.kind, edge, dir: -1, length });
  }

  const { terms: buildingTerms, termsById: buildingTermsById } = buildBuildingTerms(atlasBuildings, byId);

  const index = {
    byId,
    edges,
    adj,
    defects,
    composites: compositesBySheet,
    compositeDocs,
    sheetInfo,
    atlasBuildings,
    nodeChunk,
    chunkNodes,
    nodeWayIds,
    taggedWayIds,
    buildingTerms,
    buildingTermsById,
    gates: [],
    yardNodes: new Set(),
    insideIds: new Set(),
    outsideIds: new Set(),
    hasGates: false,
    selectableEntranceIds: new Set(),
    selectableBuildingSids: new Set(),
    selectableInteriorIds: new Set(),
  };
  index.yardNodes = computeYardNodes(index);
  for (const node of byId.values()) {
    if (isInsideGuardedNode(index, node)) index.insideIds.add(node.id);
  }
  for (const node of byId.values()) {
    if (!isGateNode(node) && !index.insideIds.has(node.id)) index.outsideIds.add(node.id);
  }
  index.gates = [...byId.values()].filter(isGateNode);
  index.hasGates = index.gates.length > 0;
  for (const node of byId.values()) {
    if (!isSelectableEntrance(node) || node.sheet === 0) continue;
    const sid = unambiguousStreetBuildingId(index, node);
    if (sid == null) continue;
    index.selectableEntranceIds.add(node.id);
    index.selectableBuildingSids.add(sid);
  }
  if (index.selectableBuildingSids.size) {
    for (const node of byId.values()) {
      if (node.sheet === 0 || isGateNode(node) || index.selectableEntranceIds.has(node.id)) continue;
      const sid = unambiguousStreetBuildingId(index, node);
      if (sid != null && index.selectableBuildingSids.has(sid)) index.selectableInteriorIds.add(node.id);
    }
  }
  return index;
}

/* -------------------------------------------------------------------------- */
/* Координаты отображения (склейки)                                            */
/* -------------------------------------------------------------------------- */

function transformPoint(index, sheet, point) {
  if (sheet === 0) return { level: 0, point: [point[0], point[1]] };
  const info = index && index.composites instanceof Map ? index.composites.get(sheet) : null;
  if (!info) return { level: sheet, point: [point[0], point[1]] };
  // part.rotate: 0/90/180/270° по часовой вокруг начала координат (X→, Y↓),
  // затем перенос в положительный квадрант: 90 → (+h, 0), 180 → (+w, +h), 270 → (0, +w).
  let x = point[0];
  let y = point[1];
  const rot = info.rotate || 0;
  if (rot === 90) {
    const nx = info.h - y;
    const ny = x;
    x = nx;
    y = ny;
  } else if (rot === 180) {
    const nx = info.w - x;
    const ny = info.h - y;
    x = nx;
    y = ny;
  } else if (rot === 270) {
    const nx = y;
    const ny = info.w - x;
    x = nx;
    y = ny;
  }
  return {
    level: info.compositeId,
    point: [
      round2(info.offset[0] + x * info.scale),
      round2(info.offset[1] + y * info.scale),
    ],
  };
}

/* -------------------------------------------------------------------------- */
/* Физическая длина и зоны графа                                               */
/* -------------------------------------------------------------------------- */

function sheetLengthFactor(index, sheet) {
  if (sheet === 0) return 1;
  const info = index && index.composites instanceof Map ? index.composites.get(sheet) : null;
  return info && Number.isFinite(info.scale) && info.scale > 0 ? info.scale : 1;
}

// Длина ребра в «метрах»: улица/двор (лист 0) — как есть; walk — точки webp × масштаб части / 55;
// seam — расстояние в координатах склейки / 55; неграфические переходы — 0.
function physicalMeters(index, edge, na, nb) {
  if (!edge || !na || !nb) return 0;
  if (edge.kind === 'street') {
    return polylineLength([na.point, ...(edge.via || []), nb.point]);
  }
  if (edge.kind === 'walk') {
    const raw = polylineLength([na.point, ...(edge.via || []), nb.point]);
    return (raw * sheetLengthFactor(index, na.sheet)) / PX_PER_METER;
  }
  if (edge.kind === 'seam') {
    const pa = transformPoint(index, na.sheet, na.point).point;
    const pb = transformPoint(index, nb.sheet, nb.point).point;
    return Math.hypot(pa[0] - pb[0], pa[1] - pb[1]) / PX_PER_METER;
  }
  return 0;
}

function isGateNode(node) {
  return !!node && (node.gate === true || GATE_ID_SET.has(node.id));
}

function nodeBuildingIdForZone(index, node) {
  if (!node) return null;
  if (isFiniteNum(node.sheet) && node.sheet > 0) {
    const sb = sheetBuildingId(index, node.sheet);
    if (Number.isFinite(sb)) return sb;
  }
  if (node.building !== undefined && node.building !== null && String(node.building).trim() !== '') {
    const own = Number(node.building);
    if (Number.isFinite(own)) return own;
  }
  return null;
}

function isGukInteriorNode(index, node) {
  if (!node || node.sheet === 0 || isGateNode(node)) return false;
  const bid = nodeBuildingIdForZone(index, node);
  return bid != null && GUK_BUILDINGS.has(bid);
}

function endpointZone(index, node) {
  if (isGateNode(node)) return 'gate';
  if (isInsideGuardedNode(index, node)) return 'guk';
  return 'outside';
}

// Охраняемая территория ГУК: внутренние узлы комплекса (15/17/19/21/22) и двор (yard-узлы).
// Узлы КПП — граница, в неё не входят.
function isInsideGuardedNode(index, node) {
  if (!node || isGateNode(node)) return false;
  if (isGukInteriorNode(index, node)) return true;
  return !!(index && index.yardNodes instanceof Set && index.yardNodes.has(node.id));
}

export function journeyPoint(index, node) {
  let n = node;
  if (typeof node === 'string') n = index && index.byId instanceof Map ? index.byId.get(node) : null;
  if (!n || typeof n !== 'object') return { level: null, point: null };
  const sheet = isFiniteNumLike(n.sheet) ? Number(n.sheet) : NaN;
  if (!Number.isFinite(sheet) || !validPoint(n.point)) return { level: null, point: null };
  return transformPoint(index, sheet, n.point);
}

/* -------------------------------------------------------------------------- */
/* Поиск                                                                       */
/* -------------------------------------------------------------------------- */

function normText(value) {
  const s = String(value == null ? '' : value)
    .toLowerCase()
    .replace(/ё/g, 'е');
  // Токенизация: обозначения с цифрами сохраняют дефисы и точки внутри токена
  // (19-16, 20-2, 33-2, а20-1, 195.А.2, 3.А2, 102А.1, 400а.1ю, -101, 420ю, 101.1),
  // чтобы инженерные/плановые метки не превращались в обычные номера.
  // Обычные слова с дефисом (учебно-лабораторный) по-прежнему делятся на слова.
  const re = /-?[\p{L}]*\d[\p{L}\p{N}.-]*|[\p{L}\p{N}]+/gu;
  const tokens = [];
  let m;
  while ((m = re.exec(s)) !== null) {
    let t = m[0];
    t = t.replace(/[.-]+$/g, '');
    if (!t) continue;
    tokens.push(t);
  }
  return tokens.join(' ');
}

function nodeIsGuk(index, node) {
  const own = Number(node.building);
  if (Number.isFinite(own) && streetBuildingId(own) === 19) return true;
  const sb = sheetBuildingId(index, node.sheet);
  return Number.isFinite(sb) && streetBuildingId(sb) === 19;
}

function ownNodeSearchFields(node) {
  const label = typeof node.label === 'string' ? node.label.trim() : '';
  const displayLabel = typeof node.displayLabel === 'string' ? node.displayLabel.trim() : '';
  const aliases = Array.isArray(node.aliases) ? node.aliases : [];
  const fields = [];
  if (label) {
    const norm = normText(label);
    if (norm) fields.push({ text: label, norm, isLabel: true });
  }
  if (displayLabel && displayLabel !== label) {
    const norm = normText(displayLabel);
    if (norm) fields.push({ text: displayLabel, norm, isLabel: true, isDisplay: true });
  }
  for (const alias of aliases) {
    if (typeof alias !== 'string') continue;
    const norm = normText(alias);
    if (norm) fields.push({ text: alias, norm, isLabel: false });
  }
  return { label, displayLabel, aliases, fields };
}

function isUncertainNode(node) {
  return !!node && node.uncertain === true;
}

// Вход доступен поиску/маршрутизации как самостоятельная точка только при явном флаге
// entranceSelectable:true (и это не КПП). Остальные entrance (служебные, дворовые, тоннели) не ищутся.
function isSelectableEntrance(node) {
  return !!node && node.kind === 'entrance' && node.entranceSelectable === true
    && !isGateNode(node) && !isUncertainNode(node);
}

function isSearchableNode(node) {
  return SEARCHABLE_KINDS.has(node.kind) || isSelectableEntrance(node);
}

function searchBuildingIdOfNode(index, node) {
  const own = Number(node && node.building);
  if (Number.isFinite(own)) return own;
  const sb = sheetBuildingId(index, node ? node.sheet : NaN);
  return Number.isFinite(sb) ? sb : null;
}

function nodeSearchFields(index, node) {
  const base = ownNodeSearchFields(node);
  const selectableEntrance = isSelectableEntrance(node);
  const addField = (text, norm) => {
    if (!norm || base.fields.some((f) => f.norm === norm)) return;
    base.fields.push({ text, norm, isLabel: false });
  };
  if (node.kind === 'building') {
    const bid = Number(node.building);
    const extra = Number.isFinite(bid) && index.buildingTermsById instanceof Map
      ? index.buildingTermsById.get(bid)
      : null;
    if (extra) {
      for (const phrase of extra) {
        if (!base.fields.some((f) => f.norm === phrase)) {
          base.fields.push({ text: phrase, norm: phrase, isLabel: false });
        }
      }
    }
  } else if (selectableEntrance) {
    const bid = searchBuildingIdOfNode(index, node);
    const extra = bid != null && index.buildingTermsById instanceof Map
      ? index.buildingTermsById.get(bid)
      : null;
    if (extra) {
      for (const phrase of extra) {
        if (/\d/.test(phrase) || phrase.length < 2) continue;
        addField(phrase, phrase);
      }
    }
    // Естественные запросы «вход УЛК» / «УЛК вход» и одиночное «вход».
    addField('вход', 'вход');
    if (extra) {
      for (const phrase of extra) {
        if (/\d/.test(phrase) || phrase.length < 2) continue;
        addField(`вход ${phrase}`, `вход ${phrase}`);
      }
    }
    // Народный ориентир западного входа УЛК — памятник Королёву.
    if (normText(node.label || '').includes('госпитальный')) {
      addField('Королёв', 'королев');
      addField('у памятника Королёву', 'у памятника королеву');
    }
  }
  return base;
}

function fieldMatchTier(fNorm, q, matchTokens) {
  const fTokens = fNorm.split(' ');
  if (fNorm === q) return 0;
  if (matchTokens.every((t) => fTokens.includes(t))) return 1;
  if (matchTokens.every((t) => fTokens.some((ft) => ft.startsWith(t)))) return 2;
  return null;
}

function bestFieldMatch(fields, qTokens) {
  if (!fields.length || !qTokens.length) return null;
  const q = qTokens.join(' ');
  const core = qTokens.filter((t) => !ROOM_FILLERS.has(t));
  const matchTokens = core.length ? core : qTokens;
  let best = null;
  for (const f of fields) {
    const tier = fieldMatchTier(f.norm, q, matchTokens);
    if (tier === null) continue;
    const sub = f.isLabel ? 0 : 1;
    if (!best || tier < best.tier || (tier === best.tier && sub < best.sub)) best = { tier, sub };
  }
  return best;
}

function queryVariants(tokens) {
  const out = [tokens];
  // «420 ю» → «420ю», но «101 1» не склеиваем в «1011».
  if (tokens.length === 2 && /^[а-яa-z]$/iu.test(tokens[1])) out.push([tokens[0] + tokens[1]]);
  return out;
}

function numberMatchForFields(fields, numberTokens) {
  let best = null;
  for (const variant of queryVariants(numberTokens)) {
    const m = bestFieldMatch(fields, variant);
    if (m && (!best || m.tier < best.tier || (m.tier === best.tier && m.sub < best.sub))) best = m;
  }
  return best;
}

function nodeBuildingIds(index, node) {
  const ids = new Set();
  const own = Number(node.building);
  if (Number.isFinite(own)) ids.add(own);
  const sb = sheetBuildingId(index, node.sheet);
  if (Number.isFinite(sb)) ids.add(sb);
  return ids;
}

function compareIntArrays(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

// Разбирает запрос вида «ГУК 433» / «420 гук» / «117 Казармы» / «БМ 404»
// на ссылку на корпус (по atlas/street терминам) и номер в любом порядке.
function findBuildingSplit(index, qTokens) {
  const terms = index.buildingTerms;
  if (!(terms instanceof Map) || qTokens.length < 2) return null;
  let best = null;
  const n = qTokens.length;
  for (let i = 0; i < n; i++) {
    let phrase = '';
    for (let len = 1; len <= Math.min(8, n - i); len++) {
      phrase = phrase ? `${phrase} ${qTokens[i + len - 1]}` : qTokens[i];
      const ids = terms.get(phrase);
      if (!ids || !ids.size) continue;
      const rest = [...qTokens.slice(0, i), ...qTokens.slice(i + len)];
      if (!rest.length) continue;
      if (!/\d/.test(rest.join(' '))) continue;
      const edge = (i === 0 || i + len === n) ? 1 : 0;
      const score = [len, edge, -rest.length, -i];
      if (!best || compareIntArrays(score, best.score) > 0) {
        best = { score, ids: new Set(ids), numberTokens: rest };
      }
    }
  }
  return best;
}

function shownLabelOf(node) {
  if (!node) return '';
  if (typeof node.displayLabel === 'string' && node.displayLabel.trim()) return node.displayLabel.trim();
  return typeof node.label === 'string' ? node.label.trim() : '';
}

function makeSearchResult(index, node, best) {
  const label = shownLabelOf(node);
  const aliases = Array.isArray(node.aliases) ? node.aliases : [];
  const kindWeight = node.kind === 'room' ? 0 : (node.kind === 'building' || isSelectableEntrance(node)) ? 1 : 2;
  const sheetRank = node.notation === 'sheet' ? 1 : 0;
  const gukRank = nodeIsGuk(index, node) ? 0 : 1;
  const labelLength = label ? label.length : 9999;
  const tie = label || aliases[0] || node.id;
  return {
    node,
    tier: best.tier,
    sub: best.sub,
    kindWeight,
    sheetRank,
    gukRank,
    labelLength,
    tie,
  };
}

function compareSearchResults(x, y) {
  return x.tier - y.tier
    || x.sub - y.sub
    || x.kindWeight - y.kindWeight
    || x.sheetRank - y.sheetRank
    || x.gukRank - y.gukRank
    || x.labelLength - y.labelLength
    || x.tie.localeCompare(y.tie, 'ru')
    || String(x.node.id).localeCompare(String(y.node.id));
}

function searchCombined(index, split, lim) {
  const results = [];
  for (const node of index.byId.values()) {
    if (!isSearchableNode(node) || isUncertainNode(node)) continue;
    const buildingIds = nodeBuildingIds(index, node);
    let related = false;
    for (const id of buildingIds) {
      if (split.ids.has(id)) { related = true; break; }
    }
    if (!related) continue;
    const { fields } = ownNodeSearchFields(node);
    if (!fields.length) continue;
    const best = numberMatchForFields(fields, split.numberTokens);
    if (!best) continue;
    results.push(makeSearchResult(index, node, best));
  }
  results.sort(compareSearchResults);
  return results.slice(0, lim).map((r) => r.node);
}

// Слово «проходная» ищет ТОЛЬКО реальные узлы контроля (gate:true), включая «Портал»;
// старый уличный ориентир b:19 с псевдонимом «проходная №1» в выдачу не попадает.
function searchGateNodes(index, qTokens, lim) {
  const rest = [];
  let gateWord = false;
  for (const t of qTokens) {
    if (/^проходн/.test(t) || t === 'кпп') gateWord = true;
    else rest.push(t);
  }
  if (!gateWord) return null;
  const results = [];
  for (const node of index.byId.values()) {
    if (!isGateNode(node) || isUncertainNode(node)) continue;
    let best = null;
    if (!rest.length) {
      best = { tier: 0, sub: 0 };
    } else {
      const { fields } = nodeSearchFields(index, node);
      if (!fields.length) continue;
      const digitRest = rest.some((t) => /\d/.test(t));
      for (const variant of queryVariants(rest)) {
        const m = bestFieldMatch(fields, variant);
        // «проходная 2» не должна цеплять «2-я Бауманская» у другого КПП по префиксу.
        if (m && digitRest && m.tier >= 2) continue;
        if (m && (!best || m.tier < best.tier || (m.tier === best.tier && m.sub < best.sub))) best = m;
      }
    }
    if (!best) continue;
    results.push(makeSearchResult(index, node, best));
  }
  results.sort(compareSearchResults);
  return results.slice(0, lim).map((r) => r.node);
}

// Особые ориентиры: точные варианты «Э10»/«Э-10»/«Э 10» → yard:north по id и
// «Портал ГУК» → gate:portal по id. Глобально дефисы не нормализуются (19-16, 102-э и т.п. не затрагиваются).
function searchSpecialAnchor(index, qTokens) {
  let id = null;
  if (qTokens.length === 1 && qTokens[0] === 'э10') id = 'yard:north';
  else if (qTokens.length === 2 && qTokens[0] === 'э' && (qTokens[1] === '10' || qTokens[1] === '-10')) id = 'yard:north';
  else if (qTokens.length === 2 && qTokens[0] === 'портал' && qTokens[1] === 'гук') id = 'gate:portal';
  if (!id) return null;
  const node = index.byId.get(id);
  if (!node || isUncertainNode(node) || !SEARCHABLE_KINDS.has(node.kind)) return null;
  return node;
}

export function searchJourney(index, text, limit = 12) {
  if (!index || !(index.byId instanceof Map)) return [];
  const limNum = Number(limit);
  const lim = Number.isFinite(limNum) ? Math.max(0, Math.floor(limNum)) : 12;
  if (lim === 0) return [];
  const q = normText(text);
  if (!q) return [];
  const qTokens = q.split(' ').filter(Boolean);

  const special = searchSpecialAnchor(index, qTokens);
  if (special) return [special];

  if (Array.isArray(index.gates) && index.gates.length) {
    const gateResults = searchGateNodes(index, qTokens, lim);
    if (gateResults) return gateResults;
  }

  const split = findBuildingSplit(index, qTokens);
  if (split) return searchCombined(index, split, lim);

  const results = [];
  for (const node of index.byId.values()) {
    if (!isSearchableNode(node) || isUncertainNode(node)) continue;
    const { fields } = nodeSearchFields(index, node);
    if (!fields.length) continue;
    let best = null;
    for (const variant of queryVariants(qTokens)) {
      const m = bestFieldMatch(fields, variant);
      if (m && (!best || m.tier < best.tier || (m.tier === best.tier && m.sub < best.sub))) best = m;
    }
    if (!best) continue;
    results.push(makeSearchResult(index, node, best));
  }

  results.sort(compareSearchResults);
  return results.slice(0, lim).map((r) => r.node);
}

/* -------------------------------------------------------------------------- */
/* Маршрутизация                                                               */
/* -------------------------------------------------------------------------- */

class MinHeap {
  constructor(compare) {
    this.items = [];
    this.compare = compare;
  }

  get size() {
    return this.items.length;
  }

  push(value) {
    const a = this.items;
    a.push(value);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.compare(a[i], a[p]) >= 0) break;
      const tmp = a[i];
      a[i] = a[p];
      a[p] = tmp;
      i = p;
    }
  }

  pop() {
    const a = this.items;
    if (!a.length) return undefined;
    const top = a[0];
    const last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && this.compare(a[l], a[m]) < 0) m = l;
        if (r < a.length && this.compare(a[r], a[m]) < 0) m = r;
        if (m === i) break;
        const tmp = a[i];
        a[i] = a[m];
        a[m] = tmp;
        i = m;
      }
    }
    return top;
  }
}

function isTerminalNode(node) {
  return !!node && (node.kind === 'room' || node.access === 'plan');
}

function edgeCost(kind, preferLift, move) {
  // Вес — физическая длина ребра (метры) + малый штраф за ребро; не число узлов.
  switch (kind) {
    case 'street':
    case 'walk':
    case 'seam':
      return EDGE_EPS + (move && Number.isFinite(move.length) && move.length > 0 ? move.length : 0);
    case 'exit':
    case 'guide':
      return 3;
    case 'stairs':
      return preferLift ? 60 : 5;
    case 'lift':
      return preferLift ? 5 : 60;
    case 'gap':
      return GAP_COST;
    default:
      return 20;
  }
}

// Отображаемый уровень листа: часть сборки показывается на уровне compositeId,
// одиночный лист — на своём sheet. Нужен для правила «не менять этаж ради среза».
function displayedLevelOfSheet(index, sheet) {
  const s = Number(sheet);
  if (!Number.isFinite(s)) return null;
  if (index && index.composites instanceof Map) {
    const comp = index.composites.get(s);
    if (comp && comp.compositeId != null && Number.isFinite(Number(comp.compositeId))) {
      return Number(comp.compositeId);
    }
  }
  return s;
}

// Принадлежность листа ГУК — по sheetInfo и составу сборки, а не по необязательному
// node.building (у части узлов его нет).
function isGukSheetByInfo(index, sheet) {
  const s = Number(sheet);
  if (!Number.isFinite(s) || s <= 0) return false;
  const bid = sheetBuildingId(index, s);
  if (Number.isFinite(bid)) return GUK_BUILDINGS.has(bid);
  const comp = index && index.composites instanceof Map ? index.composites.get(s) : null;
  if (!comp || comp.compositeId == null) return false;
  for (const [partSheet, part] of index.composites) {
    if (!part || part.compositeId !== comp.compositeId) continue;
    const pb = sheetBuildingId(index, partSheet);
    if (Number.isFinite(pb) && GUK_BUILDINGS.has(pb)) return true;
  }
  return false;
}

function isGukInternalPair(index, fromId, toId) {
  const a = index && index.byId instanceof Map ? index.byId.get(fromId) : null;
  const b = index && index.byId instanceof Map ? index.byId.get(toId) : null;
  if (!a || !b) return false;
  return isGukSheetByInfo(index, a.sheet) && isGukSheetByInfo(index, b.sheet);
}

function gukSameDisplayLevel(index, fromId, toId) {
  const a = index && index.byId instanceof Map ? index.byId.get(fromId) : null;
  const b = index && index.byId instanceof Map ? index.byId.get(toId) : null;
  if (!a || !b) return null;
  if (!isGukSheetByInfo(index, a.sheet) || !isGukSheetByInfo(index, b.sheet)) return null;
  const la = displayedLevelOfSheet(index, a.sheet);
  const lb = displayedLevelOfSheet(index, b.sheet);
  if (la == null || lb == null || la === 0 || la !== lb) return null;
  return la;
}

// Геометрическая длина guide в координатах отображаемого уровня (метры).
// Нужна только для ранжирования в floorPolicy: сам edgeCost('guide') остаётся 3,
// guide не рисует линию, но и не становится бесплатным прыжком на другой конец.
function guideGeometricMeters(index, edge) {
  if (!edge || !index || !(index.byId instanceof Map)) return 0;
  const a = index.byId.get(edge.a);
  const b = index.byId.get(edge.b);
  if (!a || !b) return 0;
  const pa = transformPoint(index, a.sheet, a.point);
  const pb = transformPoint(index, b.sheet, b.point);
  if (!pa || !pb || pa.level !== pb.level) return 0;
  if (!validPoint(pa.point) || !validPoint(pb.point)) return 0;
  return Math.hypot(pa.point[0] - pb.point[0], pa.point[1] - pb.point[1]) / PX_PER_METER;
}

function searchPath(index, startId, goalId, opts = {}) {
  const preferLift = !!opts.preferLift;
  const allowExplicitGap = opts.allowExplicitGap !== false;
  const syntheticLinks = opts.syntheticLinks || null;
  const maxSynthetic = opts.maxSynthetic == null ? MAX_SYNTHETIC_GAPS : opts.maxSynthetic;
  const allowed = opts.allowed instanceof Set ? opts.allowed : null;
  const floorPolicy = !!opts.floorPolicy;
  const sameFloorOnly = !!opts.sameFloorOnly;
  const useSyn = !!syntheticLinks;
  const guideMeters = new Map();
  const startNodeForLevel = index.byId.get(startId);
  const goalNodeForLevel = index.byId.get(goalId);
  const startDisplayLevel = startNodeForLevel ? displayedLevelOfSheet(index, startNodeForLevel.sheet) : null;
  const goalDisplayLevel = goalNodeForLevel ? displayedLevelOfSheet(index, goalNodeForLevel.sheet) : null;
  const crossLevelSearch = startDisplayLevel != null && goalDisplayLevel != null && startDisplayLevel !== goalDisplayLevel;
  const hasApproachViaEnd = !!(startNodeForLevel && typeof startNodeForLevel.approachVia === 'string' && startNodeForLevel.approachVia.trim())
    || !!(goalNodeForLevel && typeof goalNodeForLevel.approachVia === 'string' && goalNodeForLevel.approachVia.trim());
  // approachVia — только для межэтажного поиска (разные уровни) или для резервного поиска ГУК
  // с floorPolicy при !sameFloorOnly (когда горизонтальный вариант уже не найден); без концов
  // с approachVia карту и проверки не создаём вовсе.
  const approachViaSearch = hasApproachViaEnd && (crossLevelSearch || (floorPolicy && !sameFloorOnly));
  const adjustedWalkCosts = approachViaSearch ? new Map() : null;
  const rawPointsNear = (a, b) => validPoint(a) && validPoint(b)
    && Math.abs(a[0] - b[0]) <= 0.05 && Math.abs(a[1] - b[1]) <= 0.05;
  const findWalkRec = (fromId, toId, requireViaAt) => {
    for (const rec of index.adj.get(fromId) || []) {
      if (rec.kind !== 'walk' || rec.to !== toId || !rec.edge) continue;
      if (requireViaAt) {
        const via = Array.isArray(rec.edge.via) ? rec.edge.via : [];
        if (!via.some((p) => rawPointsNear(p, requireViaAt))) continue;
      }
      return rec;
    }
    return null;
  };
  // Декларативный approachVia граничной комнаты (например, 522ю → j:122:ex-fork):
  // для межэтажного пути ребро neighbor↔комната ранжируется как neighbor→approachVia (via на
  // пороге) + approachVia→комната. Только стоимость для выбора пути; move/step/длины не меняются.
  const adjustedBoundaryWalkCost = (fromId, toId) => {
    if (!adjustedWalkCosts) return null;
    const key = pairKey(fromId, toId);
    if (adjustedWalkCosts.has(key)) return adjustedWalkCosts.get(key);
    let value = null;
    const ends = [[index.byId.get(fromId), toId], [index.byId.get(toId), fromId]];
    for (const [roomNode, neighborId] of ends) {
      if (!roomNode || roomNode.kind !== 'room' || neighborId === roomNode.id) continue;
      const ref = typeof roomNode.approachVia === 'string' ? roomNode.approachVia.trim() : '';
      if (!ref) continue;
      const approach = index.byId.get(ref);
      if (!approach || approach.id === roomNode.id || approach.sheet !== roomNode.sheet) continue;
      if (neighborId === approach.id) continue; // прямое ребро fork↔комната — как прежде
      const recNeighborApproach = findWalkRec(neighborId, approach.id, roomNode.point);
      if (!recNeighborApproach) continue;
      const recApproachRoom = findWalkRec(approach.id, roomNode.id, null);
      if (!recApproachRoom) continue;
      value = edgeCost('walk', preferLift, recNeighborApproach) + edgeCost('walk', preferLift, recApproachRoom);
      break;
    }
    adjustedWalkCosts.set(key, value);
    return value;
  };
  const floorExtraFor = (kind, move) => {
    if (!floorPolicy) return 0;
    if (kind === 'stairs' || kind === 'lift') return FLOOR_HOP_PRIORITY_BIAS;
    if (kind === 'guide' && move && move.edge) {
      let meters = guideMeters.get(move.edge);
      if (meters === undefined) {
        meters = guideGeometricMeters(index, move.edge);
        guideMeters.set(move.edge, meters);
      }
      return meters + FLOOR_GUIDE_PRIORITY_BIAS;
    }
    return 0;
  };
  const keyOf = (id, used, vm) => (useSyn ? `${id}\u0000${used}\u0000${vm}` : `${id}\u0000${vm}`);
  const nextVerticalMode = (vm, kind) => {
    if (kind === 'stairs') return 1;
    if (kind === 'lift') return 2;
    if (kind === 'exit' || kind === 'street' || kind === 'gate' || kind === 'gap') return 0;
    return vm;
  };
  if (allowed && (!allowed.has(startId) || !allowed.has(goalId))) return null;

  const dist = new Map();
  const prev = new Map();
  let seq = 0;
  const heap = new MinHeap((x, y) => (x.cost - y.cost) || (x.seq - y.seq));
  const startKey = keyOf(startId, 0, 0);
  dist.set(startKey, 0);
  heap.push({ key: startKey, id: startId, used: 0, vm: 0, cost: 0, seq: seq++ });

  while (heap.size) {
    const cur = heap.pop();
    if (cur.cost !== dist.get(cur.key)) continue;
    if (cur.id === goalId) {
      const moves = [];
      let k = cur.key;
      while (prev.has(k)) {
        const p = prev.get(k);
        moves.push(p.move);
        k = p.prevKey;
      }
      moves.reverse();
      const nodes = [startId, ...moves.map((m) => m.to)];
      return { nodes, moves, cost: cur.cost };
    }
    const node = index.byId.get(cur.id);
    if (!node) continue;
    if (allowed && !allowed.has(cur.id)) continue;
    if (cur.id !== startId && cur.id !== goalId && isTerminalNode(node)) continue;

    const relax = (toId, kind, move, nextUsed) => {
      if (!index.byId.has(toId)) return;
      if (allowed && !allowed.has(toId)) return;
      const nextVm = nextVerticalMode(cur.vm, kind);
      const nk = keyOf(toId, nextUsed, nextVm);
      let extra = 0;
      if (kind === 'stairs' && cur.vm === 2) extra = VERTICAL_SWITCH_PENALTY;
      else if (kind === 'lift' && cur.vm === 1) extra = VERTICAL_SWITCH_PENALTY;
      let rankCost = edgeCost(kind, preferLift, move);
      let adjusted = null;
      if (kind === 'walk') {
        adjusted = adjustedBoundaryWalkCost(cur.id, toId);
        if (adjusted != null) rankCost = adjusted;
      }
      const nc = cur.cost + rankCost + extra + floorExtraFor(kind, move);
      const old = dist.get(nk);
      const oldInfo = old !== undefined ? prev.get(nk) : null;
      const oldAdjusted = !!(oldInfo && oldInfo.rankAdjusted);
      let better = old === undefined || nc < old;
      // При равенстве ранга физическое прямое граничное ребро (rankAdjusted) важнее обхода
      // через ту же развилку; допуск только для этой пары рёбер, без влияния на прочие пути.
      if (old !== undefined && (adjusted != null || oldAdjusted)) {
        if (nc < old - 1e-9) better = true;
        else if (Math.abs(nc - old) <= 1e-9) better = adjusted != null && !oldAdjusted;
        else better = false;
      }
      if (better) {
        dist.set(nk, nc);
        prev.set(nk, { prevKey: cur.key, move, rankAdjusted: adjusted != null });
        heap.push({ key: nk, id: toId, used: nextUsed, vm: nextVm, cost: nc, seq: seq++ });
      }
    };

    const list = index.adj.get(cur.id) || [];
    for (const rec of list) {
      if (rec.kind === 'gap' && !allowExplicitGap) continue;
      if (sameFloorOnly && (
        rec.kind === 'stairs' || rec.kind === 'lift' || rec.kind === 'street'
        || rec.kind === 'exit' || rec.kind === 'gap'
      )) continue;
      relax(rec.to, rec.kind, rec, cur.used);
    }
    if (useSyn && cur.used < maxSynthetic) {
      const links = syntheticLinks.get(cur.id) || [];
      for (const link of links) {
        // Синтетическая связь не перебрасывает между КПП и не ведёт в/из чужой зоны:
        // допустимость целевого узла определяется профилем (allowed) и построением ссылок.
        if (isGateNode(index.byId.get(cur.id)) && isGateNode(index.byId.get(link.to))) continue;
        const move = { to: link.to, kind: 'gap', synthetic: true, gapKind: link.gapKind, edge: null, dir: 1 };
        relax(link.to, 'gap', move, cur.used + 1);
      }
    }
  }
  return null;
}

function sheetBuildingId(index, sheet) {
  if (index.sheetInfo instanceof Map) {
    const info = index.sheetInfo.get(sheet);
    if (info && Number.isFinite(info.building)) return info.building;
  }
  return NaN;
}

// Однозначный street building id узла: здание из node.building и/или листа в атласе
// должно быть известно и не противоречить самому себе; 19/21/22 → общий ГУК 19.
// Неизвестное здание возвращает null (null ≠ null при синтетических gap).
function unambiguousStreetBuildingId(index, node) {
  if (!node || typeof node !== 'object') return null;
  const raw = new Set();
  if (node.building !== undefined && node.building !== null && String(node.building).trim() !== '') {
    const own = Number(node.building);
    if (Number.isFinite(own)) raw.add(own);
  }
  if (Number.isFinite(node.sheet) && node.sheet > 0) {
    const sb = sheetBuildingId(index, node.sheet);
    if (Number.isFinite(sb)) raw.add(sb);
  }
  if (raw.size !== 1) return null;
  const mapped = streetBuildingId([...raw][0]);
  return Number.isFinite(mapped) ? mapped : null;
}

function makeSyntheticLinks(index) {
  const links = new Map();
  const seen = new Set();
  const add = (fromId, toId, gapKind) => {
    if (fromId === toId) return;
    const k = `${fromId}\u0000${toId}`;
    if (seen.has(k)) return;
    seen.add(k);
    if (!links.has(fromId)) links.set(fromId, []);
    links.get(fromId).push({ to: toId, gapKind });
  };
  const linkBoth = (aId, bId, gapKind) => {
    add(aId, bId, gapKind);
    add(bId, aId, gapKind);
  };

  const buildings = [];
  const entrances = [];
  const gates = [];
  for (const n of index.byId.values()) {
    if (isUncertainNode(n)) continue;
    if (isGateNode(n) && n.sheet === 0) {
      const sid = unambiguousStreetBuildingId(index, n);
      if (sid != null) {
        gates.push({ node: n, sid });
        continue;
      }
    }
    if (n.kind === 'building' && n.sheet === 0) {
      const sid = unambiguousStreetBuildingId(index, n);
      if (sid != null) buildings.push({ node: n, sid });
    } else if (n.kind === 'entrance' && n.sheet !== 0) {
      const sid = unambiguousStreetBuildingId(index, n);
      if (sid != null) entrances.push({ node: n, sid });
    }
  }

  for (const node of index.byId.values()) {
    if (node.sheet === 0 || isUncertainNode(node)) continue;
    const sid = unambiguousStreetBuildingId(index, node);
    if (sid == null) continue; // неизвестный корпус не связываем даже с другим неизвестным
    // Только явно плановые точки (access:"plan", без доказанного прохода):
    // изолированную комнату с дверью не досоединяем gap-ом, чтобы не выдумывать дверь.
    if (node.access === 'plan') {
      // Вход/вестибюль — только своего корпуса (не по общему chunk JSON).
      for (const e of entrances) {
        if (e.sid === sid && e.node.id !== node.id) linkBoth(node.id, e.node.id, 'plan-entrance');
      }
      for (const b of buildings) {
        if (b.sid === sid) linkBoth(node.id, b.node.id, 'plan-building');
      }
      for (const g of gates) {
        if (g.sid === sid) linkBoth(node.id, g.node.id, 'plan-gate');
      }
    }
    if (node.kind === 'entrance' && !isSelectableEntrance(node)) {
      for (const b of buildings) {
        if (b.sid === sid) linkBoth(node.id, b.node.id, 'entrance-building');
      }
      for (const g of gates) {
        if (g.sid === sid) linkBoth(node.id, g.node.id, 'entrance-gate');
      }
    }
  }
  return links;
}

function labelOf(node) {
  // В текстах шагов и сообщений сохраняем исходный label (прежний публичный контракт);
  // displayLabel и aliases из room-codes используются поиском и интерфейсом.
  return node && typeof node.label === 'string' ? node.label.trim() : '';
}

const NODE_KIND_WORDS = {
  room: 'точка',
  building: 'корпус',
  poi: 'ориентир',
  junction: 'переход',
  stairs: 'лестница',
  lift: 'лифт',
  entrance: 'вход',
};

// Человекочитаемое имя для сообщений/подписей: никогда не подставляем служебный id узла.
function nodeName(node) {
  if (!node) return 'точка';
  return labelOf(node) || NODE_KIND_WORDS[node.kind] || 'точка';
}

function pairText(fromNode, toNode) {
  const a = labelOf(fromNode);
  const b = labelOf(toNode);
  if (a && b) return a === b ? `«${a}»` : `«${a}» → «${b}»`;
  if (a) return `«${a}»`;
  if (b) return `«${b}»`;
  return '';
}

function directionText(move) {
  if (!move || !move.edge) return '';
  const t = move.dir === -1 ? move.edge.back : move.edge.text;
  return typeof t === 'string' ? t.trim() : '';
}

// Явные text/back рёбер walk (локальные лестницы p12) выбранного направления.
function explicitMoveTexts(segs, startSeg, endSeg) {
  const out = [];
  const seen = new Set();
  for (let s = startSeg; s <= endSeg; s++) {
    const move = segs[s] && segs[s].move;
    if (!move) continue;
    const raw = directionText(move);
    if (!raw) continue;
    const text = cleanStepText(raw, '');
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out;
}

function joinExplicitCommands(texts) {
  const parts = [];
  for (const raw of texts || []) {
    const s = cleanStepText(raw, '');
    if (s) parts.push(s);
  }
  if (!parts.length) return '';
  let out = parts[0];
  for (let i = 1; i < parts.length; i++) {
    if (!/[.!?…]$/.test(out)) out = `${out.replace(/[,;:]\s*$/, '')}.`;
    out += ` ${capitalizeFirstLetter(parts[i])}`;
  }
  if (parts.length > 1 && !/[.!?…]$/.test(out)) out = ensureSentenceEnd(out);
  return out;
}

// Упоминание обозначения цели как отдельного токена: 100ю ≠ 100.1ю, 341.3 ≠ 341.1.
function textMentionsLabel(text, label) {
  const t = String(text || '').toLowerCase().replace(/ё/g, 'е');
  const l = String(label || '').trim().toLowerCase().replace(/ё/g, 'е');
  if (!t || !l) return false;
  const esc = l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?!(?:\\s*[.,]\\s*\\d|[\\p{L}\\p{N}]))`, 'u');
  return re.test(t);
}

function explicitTargetPhrase(node) {
  if (!node) return '';
  const label = labelOf(node);
  if (!label) return '';
  if (node.kind === 'room') {
    const sp = SPECIAL_ROOM_PHRASES[specialRoomKind(node)];
    if (sp) return `${capitalizeFirstLetter(sp.approach)}.`;
    if (node.id === 'p:120:345') return 'К читальному залу 345.';
    if (/^\d/.test(label)) return `К аудитории ${label}.`;
    return `К помещению «${label}».`;
  }
  const stair = /^Лестница\s+(.+)$/iu.exec(label);
  if (stair) return `К лестнице ${stair[1]}.`;
  return `К «${label}».`;
}

function explicitStartPhrase(baseTitle, fromNode) {
  const t = String(baseTitle || '').trim();
  if (/^Выйдите из\s+/iu.test(t)) {
    return ensureSentenceEnd(t.replace(/^Выйдите из\s+/iu, 'От '));
  }
  const label = labelOf(fromNode);
  if (fromNode && fromNode.kind === 'room' && label) return `От «${label}».`;
  return '';
}

function splitNestedHintFromDetail(detail) {
  const raw = String(detail || '').trim();
  if (!raw) return { main: '', nested: '' };
  const m = /(?:^|\.\s+)((?:Вход в|Выход из)\s+[\s\S]+)$/u.exec(raw);
  if (!m) return { main: raw, nested: '' };
  return { main: raw.slice(0, m.index).trim(), nested: m[1].trim() };
}

// Явный текст ребра — семантический заголовок шага; деталь собирается как связное
// продолжение без повтора приказа к уже названной цели и без оборванного «и …».
function withExplicitWalkText(text, explicitTexts, fromNode, toNode) {
  if (!explicitTexts || !explicitTexts.length) return text;
  const hint = joinExplicitCommands(explicitTexts);
  const baseTitle = text && typeof text.title === 'string' ? text.title.trim() : '';
  let baseDetail = text && typeof text.detail === 'string' ? text.detail.trim() : '';
  baseDetail = baseDetail.replace(/\s*В коридор выходить не нужно\.?/giu, '').trim();
  const split = splitNestedHintFromDetail(baseDetail);
  const rest = split.main.trim();
  const nested = split.nested.trim();

  const targetLabel = labelOf(toNode);
  const targetNamed = !!(targetLabel && textMentionsLabel(hint, targetLabel));
  let extraPart = '';
  if (rest && !/^и\s+/iu.test(rest)) {
    extraPart = ensureSentenceEnd(capitalizeFirstLetter(rest));
  }
  let targetPhrase = '';
  if (!targetNamed) {
    // Проверенная форма цели из базового текста шага сохраняется (например, «Идите к аудитории 279.»).
    if (baseTitle && /^(?:Идите к|Найдите лестницу|Пройдите к)(?=\s|$)/u.test(baseTitle)) {
      targetPhrase = ensureSentenceEnd(baseTitle);
    } else {
      targetPhrase = ensureSentenceEnd(explicitTargetPhrase(toNode));
    }
  } else if (baseTitle && /^Идите к(?=\s|$)/u.test(baseTitle) && extraPart && !/^Ориентир:/iu.test(extraPart)) {
    // Крыловая подпись части («По дворцу.») без ориентира сохраняет прежнюю форму проверенных шагов.
    targetPhrase = ensureSentenceEnd(baseTitle);
  }

  const parts = [];
  if (targetPhrase) parts.push(targetPhrase);
  if (extraPart) parts.push(extraPart);
  if (nested) parts.push(ensureSentenceEnd(capitalizeFirstLetter(nested)));

  const fromLabel = labelOf(fromNode);
  const startNamed = !!(fromLabel && textMentionsLabel(hint, fromLabel));
  const hasRoomTitle = [fromNode, toNode].some((n) => !!n && typeof n.roomTitle === 'string' && !!n.roomTitle.trim());
  // Самодостаточный явный текст комнаты с roomTitle уже называет обе стороны
  // (например, 511ю↔522ю): не добавляем бессодержательное «От «…».».
  const selfContained = !parts.length && targetNamed && startNamed && hasRoomTitle;
  if (!parts.length && !selfContained) {
    const startPhrase = explicitStartPhrase(baseTitle, fromNode);
    if (startPhrase) parts.push(startPhrase);
  }

  let title = hint;
  const detail = parts.join(' ');
  if (title && detail && !/[.!?…]$/.test(title)) title = ensureSentenceEnd(title);
  return { ...text, title, detail, keepEmptyDetail: selfContained && !parts.length };
}

// Точка конца ребра в координатах отображения: для walk с doorPoint у комнаты
// берём именно второй порог (в px листа ребра), иначе — обычную point узла.
function moveEndpointDisplay(index, move, node) {
  if (
    move && move.edge
    && move.edge.kind === 'walk'
    && move.edge.doorPoint
    && move.edge.doorRoomId === node.id
  ) {
    return transformPoint(index, node.sheet, move.edge.doorPoint);
  }
  return journeyPoint(index, node);
}

function isTunnelEntrance(node) {
  if (!node) return false;
  if (node.id === 'e:0:tunnel_w' || node.id === 'e:0:tunnel_e') return true;
  if (node.kind !== 'entrance') return false;
  const text = `${node.label || ''} ${(node.aliases || []).join(' ')}`.toLowerCase();
  return text.includes('подземный переход') && text.includes('госпитальн');
}

// Использован ли в уличном шаге реальный участок w316603147:
// 1) явная метка way id на рёбрах/узлах маршрута (если street.json её содержит);
// 2) иначе (legacy без way id) — маршрут реально проходит через оба устья тоннеля.
function streetGroupUsesTunnel(index, moves, nodeIds, from, to) {
  for (let k = from; k < to; k++) {
    const edge = moves[k] && moves[k].edge;
    if (edge && Array.isArray(edge.wayIds) && edge.wayIds.includes(TUNNEL_WAY_ID)) return true;
  }
  const nodeWays = index.nodeWayIds instanceof Map ? index.nodeWayIds : null;
  for (let k = from; k <= to; k++) {
    const ways = nodeWays ? nodeWays.get(nodeIds[k]) : null;
    if (ways && ways.includes(TUNNEL_WAY_ID)) return true;
  }
  const taggedAnywhere = index.taggedWayIds instanceof Set && index.taggedWayIds.has(TUNNEL_WAY_ID);
  if (taggedAnywhere) return false;
  const found = new Set();
  for (let k = from; k <= to; k++) {
    const node = index.byId.get(nodeIds[k]);
    if (isTunnelEntrance(node)) found.add(node.id);
  }
  return found.size >= 2;
}

function floorOfNode(index, node) {
  if (!node) return null;
  if (node.floor !== undefined && node.floor !== null && String(node.floor).trim() !== '') {
    const f = Number(node.floor);
    if (Number.isFinite(f)) return f;
  }
  if (index.composites instanceof Map) {
    const comp = index.composites.get(node.sheet);
    if (comp && Number.isFinite(comp.floor)) return comp.floor;
  }
  if (index.sheetInfo instanceof Map) {
    const info = index.sheetInfo.get(node.sheet);
    if (info) {
      const raw = String(info.label || '').trim();
      if (raw && Number.isFinite(Number(raw))) return Number(raw);
      const m = /(-?\d+)\s*этаж/i.exec(raw);
      if (m) return Number(m[1]);
    }
  }
  const lm = /(-?\d+)\s*этаж/i.exec(labelOf(node) || '');
  if (lm) return Number(lm[1]);
  return null;
}

function parseFloorRange(text) {
  const t = String(text || '');
  const range = /с\s+(-?\d+)\s+на\s+(-?\d+)\s+этаж/i.exec(t);
  if (range) return { from: Number(range[1]), to: Number(range[2]) };
  const target = /на\s+(-?\d+)\s+этаж/i.exec(t);
  if (target) return { from: null, to: Number(target[1]) };
  return { from: null, to: null };
}

// Антресоль в явных данных (лист/этаж узла или текст stairs): «2 антр», «3 антр»,
// «1-я антресоль 2 этажа», «антресоль цоколя». Не угадываем по номеру листа.
function parseMezzaninePlace(text) {
  const raw = String(text == null ? '' : text).trim().toLowerCase().replace(/ё/g, 'е');
  if (!raw) return null;
  if (!/антресол|антр(?![а-я])/u.test(raw)) return null;
  let m = /антресол[а-я]*\s+(-?\d+)\s+этаж/u.exec(raw);
  if (m) return { floor: Number(m[1]), mezz: true };
  m = /(-?\d+)\s*(?:-?\s*[а-я]\s+)?антресол/u.exec(raw);
  if (m) return { floor: Number(m[1]), mezz: true };
  m = /(-?\d+)\s+антр(?![а-я])/u.exec(raw);
  if (m) return { floor: Number(m[1]), mezz: true };
  return { floor: null, mezz: true };
}

// Этаж узла с признаком антресоли. Для обычных этажей порядок источников и правила
// совпадают с floorOfNode; мезонин определяется раньше, даже если node.floor задан числом.
function floorPlaceOfNode(index, node) {
  if (!node) return null;
  const fields = [];
  if (node.floor !== undefined && node.floor !== null && String(node.floor).trim() !== '') {
    fields.push(String(node.floor).trim());
  }
  if (index && index.composites instanceof Map) {
    const comp = index.composites.get(node.sheet);
    if (comp && comp.floor !== undefined && comp.floor !== null && String(comp.floor).trim() !== '') {
      fields.push(String(comp.floor).trim());
    }
  }
  if (index && index.sheetInfo instanceof Map) {
    const info = index.sheetInfo.get(node.sheet);
    if (info && info.label !== undefined && info.label !== null && String(info.label).trim() !== '') {
      fields.push(String(info.label).trim());
    }
  }
  const lbl = labelOf(node);
  if (lbl) fields.push(lbl);
  for (const raw of fields) {
    const mezz = parseMezzaninePlace(raw);
    if (mezz) return mezz;
  }
  if (node.floor !== undefined && node.floor !== null && String(node.floor).trim() !== '') {
    const f = Number(node.floor);
    if (Number.isFinite(f)) return { floor: f, mezz: false };
  }
  if (index && index.composites instanceof Map) {
    const comp = index.composites.get(node.sheet);
    if (comp && Number.isFinite(comp.floor)) return { floor: comp.floor, mezz: false };
  }
  if (index && index.sheetInfo instanceof Map) {
    const info = index.sheetInfo.get(node.sheet);
    if (info) {
      const raw = String(info.label || '').trim();
      if (raw && Number.isFinite(Number(raw))) return { floor: Number(raw), mezz: false };
      const m = /(-?\d+)\s*этаж/i.exec(raw);
      if (m) return { floor: Number(m[1]), mezz: false };
    }
  }
  const lm = /(-?\d+)\s*этаж/i.exec(lbl || '');
  if (lm) return { floor: Number(lm[1]), mezz: false };
  return null;
}

// Этаж из направленного текста stairs (обычный или антресоль), если у узлов нет данных.
// Границы слов — юникодные (кириллическое «на» не имеет ASCII \b).
function parseFloorPlaceRange(text) {
  const t = String(text || '');
  let from = null;
  let to = null;
  const range = /(?:^|[^\p{L}\p{N}])(?:с|со)\s+(-?\d+)\s*(?:этажа)?\s+на\s+(-?\d+)\s+этаж/iu.exec(t);
  if (range) {
    from = { floor: Number(range[1]), mezz: false };
    to = { floor: Number(range[2]), mezz: false };
  }
  const mezzSrc = /(?:^|[^\p{L}\p{N}])(?:с|со)\s+(?:[-\d]+\s*(?:[а-яё]+\s*)?)?антресол[а-яё]*\s*(?:(-?\d+)\s+этажа)?/iu.exec(t);
  if (mezzSrc) from = { floor: mezzSrc[1] !== undefined ? Number(mezzSrc[1]) : null, mezz: true };
  const mezzDst = /(?:^|[^\p{L}\p{N}])на\s+(?:[-\d]+\s*(?:[а-яё]+\s*)?)?антресол[а-яё]*\s*(?:(-?\d+)\s+этажа)?/iu.exec(t);
  if (mezzDst) to = { floor: mezzDst[1] !== undefined ? Number(mezzDst[1]) : null, mezz: true };
  if (!from) {
    const src = /(?:^|[^\p{L}\p{N}])(?:с|со)\s+(-?\d+)\s+этажа/iu.exec(t);
    if (src) from = { floor: Number(src[1]), mezz: false };
  }
  if (!to) {
    const dst = /(?:^|[^\p{L}\p{N}])на\s+(-?\d+)\s+этаж/iu.exec(t);
    if (dst) to = { floor: Number(dst[1]), mezz: false };
  }
  return { from, to };
}

// Явный текст важнее этажа-числа только в сторону антресоли; иначе приоритет у узла.
function pickFloorPlace(nodePlace, textPlace) {
  if (nodePlace && nodePlace.mezz) {
    if (nodePlace.floor == null && textPlace && textPlace.mezz && textPlace.floor != null) return textPlace;
    return nodePlace;
  }
  if (textPlace && textPlace.mezz) {
    if (textPlace.floor == null && nodePlace && nodePlace.floor != null) {
      return { floor: nodePlace.floor, mezz: true };
    }
    return textPlace;
  }
  return nodePlace || textPlace || null;
}

function floorPlaceDestination(place) {
  if (!place) return '';
  if (place.mezz) return place.floor != null ? `на антресоль ${place.floor} этажа` : 'на антресоль';
  if (place.floor == null) return '';
  if (place.floor < 0) return 'в подвал';
  return `на ${place.floor} этаж`;
}

function floorStartPrefix(floor, soTwo) {
  return floor === 2 && soTwo ? 'со 2' : `с ${floor}`;
}

function floorPlaceOrigin(place, opts) {
  if (!place) return '';
  const soTwo = !!(opts && opts.soTwo);
  if (place.mezz) return place.floor != null ? `с антресоли ${place.floor} этажа` : 'с антресоли';
  if (place.floor == null) return '';
  if (place.floor < 0) return 'из подвала';
  return `${floorStartPrefix(place.floor, soTwo)} этажа`;
}

function floorPlaceRangePhrase(fromPlace, toPlace, opts) {
  const f = fromPlace || null;
  const t = toPlace || null;
  if (f && t && !f.mezz && !t.mezz && f.floor != null && t.floor != null) {
    return floorRangePhrase(f.floor, t.floor, opts);
  }
  const src = floorPlaceOrigin(f, opts);
  const dst = floorPlaceDestination(t);
  if (src && dst) return `${src} ${dst}`;
  return src || dst || '';
}

function floorRangePhrase(fromFloor, toFloor, opts) {
  const soTwo = !!(opts && opts.soTwo);
  if (fromFloor != null && toFloor != null) {
    if (fromFloor < 0 && toFloor >= 0) return `из подвала на ${toFloor} этаж`;
    if (fromFloor >= 0 && toFloor < 0) return `${floorStartPrefix(fromFloor, soTwo)} этажа в подвал`;
    if (fromFloor < 0 && toFloor < 0) return 'в подвале';
    return `${floorStartPrefix(fromFloor, soTwo)} на ${toFloor} этаж`;
  }
  if (fromFloor != null) return `${floorStartPrefix(fromFloor, soTwo)} этажа`;
  if (toFloor != null) return toFloor < 0 ? 'в подвал' : `на ${toFloor} этаж`;
  return '';
}

function verticalDir(text) {
  const t = String(text || '').toLowerCase();
  if (/спуст|вниз/.test(t)) return 'down';
  if (/подним|вверх/.test(t)) return 'up';
  return '';
}

function verticalSuffix(node) {
  if (!node || typeof node.id !== 'string') return '';
  const parts = node.id.split(':');
  return parts.length >= 3 ? parts.slice(2).join(':') : node.id;
}

function buildingKeyOfNode(index, node) {
  if (node && Number.isFinite(node.building)) return streetBuildingId(node.building);
  const sb = sheetBuildingId(index, node ? node.sheet : NaN);
  return Number.isFinite(sb) ? streetBuildingId(sb) : null;
}

function compressVerticalTitle(firstText, kind, fromFloor, toFloor, firstNode, lastNode) {
  const text = String(firstText || '').trim();
  const range = floorRangePhrase(fromFloor, toFloor);
  if (range) {
    if (/с\s+-?\d+\s+на\s+-?\d+\s+этаж/iu.test(text)) {
      return text.replace(/с\s+-?\d+\s+на\s+-?\d+\s+этаж/iu, range);
    }
    if (/на\s+(?:следующий|предыдущий)\s+этаж/iu.test(text)) {
      return text.replace(/на\s+(?:следующий|предыдущий)\s+этаж/iu, range);
    }
    if (/на\s+-?\d+\s+этаж/iu.test(text)) {
      return text.replace(/на\s+-?\d+\s+этаж/iu, range);
    }
  }
  const verb = /подним/iu.test(text) ? 'Поднимитесь' : /спуст/iu.test(text) ? 'Спуститесь' : 'Перейдите';
  const name = labelOf(firstNode) || labelOf(lastNode) || '';
  const namePart = name ? ` (${name})` : '';
  const tail = range ? ` ${range}` : '';
  return `${verb}${kind === 'lift' ? ' на лифте' : ' по лестнице'}${namePart}${tail}.`;
}

function stairLetterOf(text) {
  const m = /[Лл]естниц[а-яё]*\s+([А-ЯЁA-Z])(?=$|[\s(,.)])/u.exec(String(text || ''));
  return m ? m[1] : null;
}

function stairKeyForMove(move, fromNode, toNode) {
  const fromText = stairLetterOf(directionText(move));
  if (fromText) return fromText;
  if (move && move.edge) {
    const edgeLetter = stairLetterOf(move.edge.text) || stairLetterOf(move.edge.back);
    if (edgeLetter) return edgeLetter;
  }
  const a = stairLetterOf(labelOf(fromNode));
  const b = stairLetterOf(labelOf(toNode));
  if (a && b && a !== b) return a;
  return a || b || null;
}

function capitalizeFirstLetter(text) {
  const s = String(text || '').trim();
  if (!s) return '';
  return s[0].toUpperCase() + s.slice(1);
}

function ensureSentenceEnd(text) {
  let s = String(text || '').trim();
  if (!s) return '';
  s = s.replace(/[,;:]\s*$/, '');
  if (!/[.!?…]$/.test(s)) s += '.';
  return s;
}

// Заменяет этажный фрагмент в исходной конструкции stairs на новый диапазон,
// сохраняя порядок слов и ориентир («По лестнице А у 201вю поднимитесь со 2 на 5 этаж.»).
function replaceStairsFloorRange(text, range, fromPlace, toPlace, viaMezz, opts) {
  const fullPatterns = [
    /(?<![\p{L}\p{N}])(?:с|со)\s+-?\d+\s*(?:этажа)?\s+на\s+-?\d+\s+этаж/iu,
    /(?<![\p{L}\p{N}])(?:с|со)\s+-?\d+\s*(?:этажа)?\s+на\s+(?:[-\d]+\s*(?:[а-яё]+\s*)?)?антресол[а-яё]*\s*(?:-?\d+\s+этажа)?/iu,
    /(?<![\p{L}\p{N}])с\s+(?:[-\d]+\s*(?:[а-яё]+\s*)?)?антресол[а-яё]*\s*(?:-?\d+\s+этажа)?\s+на\s+(?:(?:[-\d]+\s*(?:[а-яё]+\s*)?)?антресол[а-яё]*\s*(?:-?\d+\s+этажа)?|-?\d+\s+этаж)/iu,
    /(?<![\p{L}\p{N}])из\s+подвала\s+на\s+-?\d+\s+этаж/iu,
    /(?<![\p{L}\p{N}])(?:с|со)\s+-?\d+\s+этажа\s+в\s+подвал/iu,
  ];
  for (const re of fullPatterns) {
    if (re.test(text)) return { text: text.replace(re, range), replaced: true };
  }
  const originPatterns = [
    /(?<![\p{L}\p{N}])с\s+(?:[-\d]+\s*(?:[а-яё]+\s*)?)?антресол[а-яё]*\s*(?:-?\d+\s+этажа)?/iu,
    /(?<![\p{L}\p{N}])(?:с|со)\s+-?\d+\s+этажа/iu,
    /(?<![\p{L}\p{N}])из\s+подвала/iu,
  ];
  const destPatterns = [
    /(?<![\p{L}\p{N}])на\s+(?:[-\d]+\s*(?:[а-яё]+\s*)?)?антресол[а-яё]*\s*(?:-?\d+\s+этажа)?/iu,
    /(?<![\p{L}\p{N}])на\s+(?:следующий|предыдущий)\s+этаж/iu,
    /(?<![\p{L}\p{N}])на\s+-?\d+\s+этаж/iu,
    /(?<![\p{L}\p{N}])в\s+подвал/iu,
  ];
  const originRe = originPatterns.find((re) => re.test(text)) || null;
  const destRe = destPatterns.find((re) => re.test(text)) || null;
  if (originRe && destRe) {
    if (viaMezz && viaMezz.length) {
      let out = text.replace(originRe, range);
      out = out.replace(destRe, '').replace(/\s{2,}/g, ' ').replace(/\s+([.,;:])/g, '$1');
      return { text: out, replaced: true };
    }
    const newOrigin = floorPlaceOrigin(fromPlace, opts);
    const newDest = floorPlaceDestination(toPlace);
    if (newOrigin && newDest) {
      let out = text.replace(originRe, newOrigin);
      out = out.replace(destRe, newDest);
      return { text: out, replaced: true };
    }
    return { text: text.replace(originRe, range), replaced: true };
  }
  if (originRe) return { text: text.replace(originRe, range), replaced: true };
  if (destRe) return { text: text.replace(destRe, range), replaced: true };
  return { text, replaced: false };
}

// Заголовок сжатой лестничной серии: без промежуточных этажей/листов, с полным диапазоном.
// Антресоль сохраняется явными фразами «на антресоль N этажа» / «с антресоли N этажа».
function stairsChainTitle(firstText, fromPlace, toPlace, chainDir, viaMezz) {
  const text = cleanStepText(firstText, '');
  const fromFloor = fromPlace && !fromPlace.mezz ? fromPlace.floor : null;
  const toFloor = toPlace && !toPlace.mezz ? toPlace.floor : null;
  const hasMezz = !!(fromPlace && fromPlace.mezz) || !!(toPlace && toPlace.mezz);
  const bothKnown = !!(fromPlace && toPlace
    && (fromPlace.floor != null || fromPlace.mezz)
    && (toPlace.floor != null || toPlace.mezz));
  // «со 2» сохраняем в конструкциях «По лестнице … поднимитесь…» и с антресолью;
  // обычные проверенные «Поднимитесь по лестнице … со 2 на 3» сохраняют прежнее «с 2».
  const soTwo = /(?:^|[^\p{L}\p{N}])со\s+2(?!\d)/iu.test(text)
    && (/^По\s+[^,.()]*лестниц/iu.test(text) || /антресол/iu.test(text));
  const opts = { soTwo };
  let range = hasMezz || bothKnown ? floorPlaceRangePhrase(fromPlace, toPlace, opts) : '';
  // Антресоль внутри серии при обычных концах: не сжимаем её в обычный этаж.
  if (!hasMezz && viaMezz && viaMezz.length && range) {
    const src = floorPlaceOrigin(fromPlace, opts);
    const dst = floorPlaceDestination(toPlace);
    const via = floorPlaceDestination(viaMezz[0]);
    if (src && dst && via) range = `${src} ${via} и далее ${dst}`;
  }
  if (range) {
    const replaced = replaceStairsFloorRange(text, range, fromPlace, toPlace, viaMezz, opts);
    if (replaced.replaced) {
      let out = replaced.text.replace(/[\s,;]+к\s+[^]*$/iu, '');
      out = out.replace(/\s+([.,;:])/g, '$1').replace(/\s{2,}/g, ' ').trim();
      out = out.replace(/^[,;:.]\s*/, '');
      out = capitalizeFirstLetter(out);
      return cleanStepText(ensureSentenceEnd(out), 'Лестница');
    }
    let verb = chainDir === 'down' ? 'Спуститесь' : chainDir === 'up' ? 'Поднимитесь' : '';
    if (!verb) verb = /^спуст/i.test(text) ? 'Спуститесь' : /^подним/i.test(text) ? 'Поднимитесь' : 'Перейдите';
    let phrase = '';
    const m = /(по\s+[^,.()]*?лестниц[а-яё]*[^,.()]*?)(?=\s+(?:(?:с|со|на)\s+(?:-?\d+|этаж|антресол|след|пред)|поднимитесь|спуститесь|перейдите|идите|пройдите)|\s*[.,(]|$)/iu.exec(text);
    if (m) phrase = m[1].trim();
    return cleanStepText(ensureSentenceEnd(`${verb} ${lowerFirstLetter(phrase) || 'по лестнице'} ${range}`), 'Лестница');
  }
  return cleanStepText(compressVerticalTitle(firstText, 'stairs', fromFloor, toFloor, null, null), 'Лестница');
}

function makeCompressedVerticalStep(index, chainMoves, chainNodes, kind) {
  const firstNode = chainNodes[0];
  const lastNode = chainNodes[chainNodes.length - 1];
  const firstText = directionText(chainMoves[0]);
  const lastText = directionText(chainMoves[chainMoves.length - 1]);
  const firstParsed = parseFloorRange(firstText);
  const lastParsed = parseFloorRange(lastText);
  const firstPlaceParsed = parseFloorPlaceRange(firstText);
  const lastPlaceParsed = parseFloorPlaceRange(lastText);
  const fromPlace = pickFloorPlace(floorPlaceOfNode(index, firstNode), firstPlaceParsed.from);
  const toPlace = pickFloorPlace(floorPlaceOfNode(index, lastNode), lastPlaceParsed.to);
  const viaMezz = [];
  for (let k = 1; k < chainNodes.length - 1; k++) {
    const p = floorPlaceOfNode(index, chainNodes[k]);
    if (p && p.mezz) viaMezz.push(p);
  }
  const fromFloor = floorOfNode(index, firstNode) ?? firstParsed.from;
  const toFloor = floorOfNode(index, lastNode) ?? lastParsed.to;
  const title = kind === 'stairs'
    ? stairsChainTitle(firstText, fromPlace, toPlace, verticalDir(firstText), viaMezz)
    : cleanStepText(compressVerticalTitle(firstText, kind, fromFloor, toFloor, firstNode, lastNode), kind === 'lift' ? 'Лифт' : 'Переход');
  const arrival = journeyPoint(index, lastNode);
  return {
    kind,
    title,
    detail: cleanStepText(pairText(firstNode, lastNode), ''),
    level: arrival.level,
    points: [arrival.point],
    from: firstNode.id,
    to: lastNode.id,
  };
}

function pushPoint(points, point) {
  const last = points[points.length - 1];
  if (last && Math.abs(last[0] - point[0]) < 0.01 && Math.abs(last[1] - point[1]) < 0.01) return;
  points.push([point[0], point[1]]);
}

// Чистим пользовательский текст шага от листов, швов, служебных id и координат.
function cleanStepText(text, fallback = '') {
  let s = String(text == null ? '' : text);
  if (!s) return fallback;
  s = s.replace(/\s*\([^()]*(?:лист|шов|seam|sheet)[^()]*\)/giu, '');
  s = s.replace(/\bлист(?:ы|а|ов)?\s*№?\s*\d+(?:[^\s,;.)]*)?/giu, '');
  s = s.replace(/\bшов\s+[^\s,;.)]+/giu, '');
  s = s.replace(/\b(?:j|p|s|l|e|b|poi|gate|yard):[^\s,;.)]+/giu, '');
  s = s.replace(/\(\s*-?\d+(?:[.,]\d+)?\s*[,;]\s*-?\d+(?:[.,]\d+)?\s*\)/gu, '');
  s = s.replace(/\s*;?\s*безбарьерн[^.;]*/giu, '');
  s = s.replace(/\s*в сторону роста\s+[a-zа-я]\s+на северной схеме/giu, '');
  s = s.replace(/\(\s*\)/g, '');
  s = s.replace(/\s+([.,;:])/g, '$1');
  s = s.replace(/\s{2,}/g, ' ').trim();
  s = s.replace(/^[,;:.]\s*/, '');
  if (!s) return fallback;
  return s;
}

const STEP_DETAIL_FALLBACK = {
  walk: 'Пройдите по этажу.',
  street: 'по пешеходной сети',
  yard: 'Двор показан схематично.',
  stairs: 'по лестнице',
  lift: 'на лифте',
  exit: 'к выходу',
  guide: 'по указателям и подсказкам на месте',
  gap: 'участок не проверен',
  gate: 'Нужен пропуск.',
  stop: 'Промежуточная точка маршрута.',
};

function sanitizeStep(st) {
  if (!st || typeof st !== 'object') return st;
  const fallbackTitle = st.kind === 'yard' ? 'Пройдите по двору' : st.kind === 'gate' ? 'Проходная' : 'Шаг';
  const cleanedDetail = cleanStepText(st.detail, '');
  return {
    ...st,
    title: cleanStepText(st.title, fallbackTitle) || fallbackTitle,
    detail: cleanedDetail || STEP_DETAIL_FALLBACK[st.kind] || '',
  };
}

const PART_PHRASES = {
  north: {
    name: 'Северное крыло', acc: 'северное крыло', gen: 'северного крыла', dat: 'северному крылу',
    fromGen: 'из северного крыла', within: 'По северному крылу', withinTitle: 'Пройдите по северному крылу',
    arcWithin: 'По северному циркулю', arcWithinTitle: 'Пройдите по северному циркулю',
    adj: 'северного крыла', arcAdj: 'северному циркулю',
  },
  south: {
    name: 'Южное крыло', acc: 'южное крыло', gen: 'южного крыла', dat: 'южному крылу',
    fromGen: 'из южного крыла', within: 'По южному крылу', withinTitle: 'Пройдите по южному крылу',
    arcWithin: 'По южному циркулю', arcWithinTitle: 'Пройдите по южному циркулю',
    adj: 'южного крыла', arcAdj: 'южному циркулю',
  },
  tower: {
    name: 'Высотка', acc: 'высотку', gen: 'высотки', dat: 'высотке',
    fromGen: 'из высотки', within: 'Через холл высотки', withinTitle: 'Пройдите через холл высотки', adj: '',
  },
  palace: {
    name: 'Дворец', acc: 'дворец', gen: 'дворца', dat: 'дворцу',
    fromGen: 'из дворца', within: 'По дворцу', withinTitle: 'Пройдите по дворцу', adj: '',
  },
  club: {
    name: 'Дом физики', acc: 'Дом физики', gen: 'Дома физики', dat: 'Дому физики',
    fromGen: 'из Дома физики', within: 'По Дому физики', withinTitle: 'Пройдите по Дому физики', adj: '',
  },
};

function partInfoForSheet(index, sheet) {
  if (!index || !(index.composites instanceof Map)) return null;
  const comp = index.composites.get(sheet);
  if (!comp || typeof comp.title !== 'string' || !comp.title.trim()) return null;
  const role = String(comp.role || '').toLowerCase();
  let key = null;
  if (PART_PHRASES[role]) key = role;
  else {
    const t = `${comp.role || ''} ${comp.title}`.toLowerCase();
    if (/север|north/.test(t)) key = 'north';
    else if (/юж|south/.test(t)) key = 'south';
    else if (/высот|tower/.test(t)) key = 'tower';
    else if (/двор|palace/.test(t)) key = 'palace';
    else if (/физик|club/.test(t)) key = 'club';
  }
  if (!key) return null;
  return { key, sheet, title: comp.title.trim() };
}

// Семантическая дуга — только по реальным узлам-переходам сети (arc в id узла-стыка),
// а не по любому коридору крыла. У лестниц с суффиксом arc (s:...:arc) это имя площадки,
// поэтому сама лестница дугой не считается.
function isArcSemanticNode(node) {
  return !!node && node.kind === 'junction'
    && /(?:^|[:._-])arc(?=$|[:._-]|\d)/i.test(String(node.id || ''));
}

function walkSegmentsUseArc(segs, startSeg, endSeg) {
  for (let s = startSeg; s <= endSeg; s++) {
    if (isArcSemanticNode(segs[s].fromNode) || isArcSemanticNode(segs[s].toNode)) return true;
  }
  return false;
}

function partWithin(curP, arc, title = false) {
  if (!curP) return '';
  if (arc && curP.arcWithin) return title ? curP.arcWithinTitle : curP.arcWithin;
  return title ? curP.withinTitle : curP.within;
}

function partTransitionPhrase(fromKey, toKey, arc = false) {
  const f = PART_PHRASES[fromKey];
  const t = PART_PHRASES[toKey];
  if (!t) return '';
  if (fromKey === 'tower' && toKey === 'north') return 'Через холл высотки в северное крыло';
  if (fromKey === 'tower' && toKey === 'south') return 'Через холл высотки в южное крыло';
  if (fromKey === 'north' && toKey === 'tower') {
    return arc ? 'Вдоль северного циркуля к высотке' : 'Из северного крыла к высотке';
  }
  if (fromKey === 'south' && toKey === 'tower') {
    return arc ? 'Вдоль южного циркуля к высотке' : 'Из южного крыла к высотке';
  }
  if (fromKey === 'palace' && toKey === 'tower') return 'Из дворца к высотке';
  if (fromKey === 'tower' && toKey === 'palace') return 'Через высотку к дворцу';
  if (fromKey === 'club' && toKey === 'tower') return 'Из Дома физики к высотке';
  if (fromKey === 'tower' && toKey === 'club') return 'Через высотку к Дому физики';
  if (fromKey === 'palace' && toKey === 'club') return 'Из дворца к Дому физики';
  if (fromKey === 'club' && toKey === 'palace') return 'Из Дома физики во дворец';
  if (fromKey === 'palace' && toKey === 'north') return 'Через переход у 219 в северное крыло';
  if (fromKey === 'north' && toKey === 'palace') return 'По северному коридору во дворец';
  if (fromKey === 'palace' && toKey === 'south') return 'Через переход у 247 в южное крыло';
  if (fromKey === 'south' && toKey === 'palace') return 'По переходу у 247 во дворец';
  return `К ${t.dat}`;
}

// Текст walk-шага при переходе между частями склеенного этажа/внутри части.
// Дуга (циркуль) упоминается только если сегмент реально идёт по arc-узлам;
// иначе — нейтральное «по южному/северному крылу».
function partWalkText(curInfo, nextInfo, firstNode, lastNode, arc = false) {
  const curKey = curInfo ? curInfo.key : null;
  const nextKey = nextInfo ? nextInfo.key : null;
  const fromLabel = labelOf(firstNode);
  const toLabel = labelOf(lastNode);
  const curP = curKey ? PART_PHRASES[curKey] : null;
  const nextP = nextKey ? PART_PHRASES[nextKey] : null;
  const hasTransition = !!(curKey && nextKey && curKey !== nextKey);
  const transition = hasTransition ? partTransitionPhrase(curKey, nextKey, arc) : '';

  if (firstNode.kind === 'room' && fromLabel) {
    let detail = 'Пройдите по этажу.';
    if (hasTransition) detail = `${transition}.`;
    else if (curP) detail = `${partWithin(curP, arc)}.`;
    return { title: roomExitTitle(firstNode), detail };
  }
  if (lastNode.kind === 'room' && toLabel) {
    let detail = 'Пройдите по этажу.';
    if (curP) detail = `${partWithin(curP, arc)}.`;
    else if (hasTransition) detail = `${transition}.`;
    return { title: roomTargetTitle(lastNode), detail };
  }
  if (hasTransition) {
    return {
      title: transition,
      detail: `Переход ${curP.fromGen} ${nextKey === 'palace' ? 'во дворец' : `в ${nextP.acc}`}.`,
    };
  }
  if (curP) {
    const stairTarget = toLabel ? /^Лестница\s+(.+)$/iu.exec(toLabel) : null;
    const detail = toLabel
      ? (stairTarget ? `к лестнице ${stairTarget[1]}` : `к «${toLabel}»`)
      : (fromLabel ? `от «${fromLabel}»` : 'к следующему ориентиру');
    return { title: partWithin(curP, arc, true), detail };
  }
  return walkStepText(firstNode, lastNode);
}

function lowerFirstLetter(text) {
  const s = String(text || '').trim();
  return s ? s[0].toLowerCase() + s.slice(1) : s;
}

// Небольшие помещения без номера (столовая, женский санузел на листе 120):
// понятные формулировки в шагах вместо «аудитория Столовая/Ж».
function specialRoomKind(node) {
  if (!node || node.kind !== 'room') return null;
  const names = [labelOf(node), node.displayLabel, node.name]
    .filter((v) => typeof v === 'string' && v.trim())
    .map((v) => v.trim().toLowerCase().replace(/ё/g, 'е'));
  for (const s of names) {
    if (s === 'столовая') return 'canteen';
    if (s === 'ж' || s === 'женский санузел' || s === 'женский туалет' || s === 'санузел ж') return 'wc';
  }
  return null;
}

const SPECIAL_ROOM_PHRASES = {
  canteen: { target: 'Идите к столовой', exit: 'Выйдите из столовой', approach: 'к столовой' },
  wc: { target: 'Идите к женскому санузлу', exit: 'Выйдите из женского санузла', approach: 'к женскому санузлу' },
};

function roomTargetTitle(node) {
  const sp = SPECIAL_ROOM_PHRASES[specialRoomKind(node)];
  if (sp) return sp.target;
  if (node && node.id === 'p:120:345') return 'Идите к читальному залу 345';
  const label = labelOf(node);
  if (/^\d/.test(label)) return `Идите к аудитории ${label}`;
  return `Идите к помещению «${label}»`;
}

function roomExitTitle(node) {
  const sp = SPECIAL_ROOM_PHRASES[specialRoomKind(node)];
  if (sp) return sp.exit;
  return `Выйдите из «${labelOf(node)}»`;
}

// «к «272а»» для обычной аудитории, «к столовой» / «к женскому санузлу» для особых помещений.
function roomApproachPhrase(node) {
  const sp = SPECIAL_ROOM_PHRASES[specialRoomKind(node)];
  if (sp) return sp.approach;
  return `к «${labelOf(node)}»`;
}

function staircaseTargetTitle(label) {
  const m = /^Лестница\s+(.+)$/iu.exec(label);
  if (!m) return null;
  const name = m[1].split('·')[0].trim();
  return name ? `Найдите лестницу ${name}` : null;
}

// УЛК, 1 этаж: короткие подписи только для walk-шага «отмеченный вход ↔ лев. лифты (холл 102)»
// и «отмеченный вход ↔ отмеченный вход». Остальные walk используют общий текст ниже.
const ULK_ENTRANCE_WALK_PHRASES = {
  'e:89:main': { from: 'От входа с Рубцовской набережной', to: 'Идите к выходу на Рубцовскую набережную' },
  'e:89:west': { from: 'От входа с Госпитального переулка', to: 'Идите к выходу в Госпитальный переулок' },
};

function ulkEntranceWalkText(fromNode, toNode) {
  const phraseOf = (node) => (
    node && node.sheet === 89 && isSelectableEntrance(node) ? ULK_ENTRANCE_WALK_PHRASES[node.id] || null : null
  );
  const fromP = phraseOf(fromNode);
  const toP = phraseOf(toNode);
  const fromLift = !!fromNode && fromNode.id === 'l:89:left';
  const toLift = !!toNode && toNode.id === 'l:89:left';
  if (fromP && toLift) return { title: 'Идите к лифтам в холле 102', detail: fromP.from };
  if (fromLift && toP) return { title: toP.to, detail: 'От лифтов в холле 102' };
  if (fromP && toP) return { title: toP.to, detail: fromP.from };
  return null;
}

function walkStepText(fromNode, toNode) {
  const ulkSpecial = ulkEntranceWalkText(fromNode, toNode);
  if (ulkSpecial) return ulkSpecial;
  const fromLabel = labelOf(fromNode);
  const toLabel = labelOf(toNode);
  if (fromNode.kind === 'room' && fromLabel) {
    const toNearJunction = toNode.kind === 'junction' && /^У\s+\S/u.test(toLabel);
    const toPhrase = toNode.kind === 'room' && toLabel ? roomApproachPhrase(toNode) : `к «${toLabel}»`;
    return {
      title: roomExitTitle(fromNode),
      detail: toLabel
        ? (toNearJunction ? `и идите до ориентира «${toLabel}»` : `и пройдите ${toPhrase}`)
        : 'и пройдите дальше по коридору',
    };
  }
  const orientation = fromLabel ? `Ориентир: ${lowerFirstLetter(fromLabel)}` : 'по этажу';
  if (toNode.kind === 'stairs' && toLabel) {
    const stairTitle = staircaseTargetTitle(toLabel);
    if (stairTitle) return { title: stairTitle, detail: orientation };
  }
  if (toNode.kind === 'room' && toLabel) {
    return {
      title: roomTargetTitle(toNode),
      detail: orientation,
    };
  }
  if (toLabel) {
    return {
      title: `Пройдите к «${toLabel}»`,
      detail: fromLabel ? `от «${fromLabel}»` : 'по этажу',
    };
  }
  if (fromLabel) {
    return {
      title: 'Пройдите по коридору',
      detail: `от «${fromLabel}»`,
    };
  }
  return {
    title: 'Пройдите по коридору',
    detail: 'до следующего ориентира',
  };
}

/* -------------------------------------------------------------------------- */
/* Вход в комнату только через другую комнату (320.1ю через 320ю)             */
/* -------------------------------------------------------------------------- */

// Явный источник подсказки для комнаты, попасть в которую можно только через порог
// другой комнаты того же листа (Map<roomId, outerRoomId>, лениво по индексу):
// 1) поля узла или его инцидентного walk-ребра through/viaRoom/enterVia (id или обозначение);
// 2) note узла «Доступ только через 320ю: …»;
// 3) note инцидентного walk-ребра «Вход в X через Y.» (например, «Вход в 320.1ю через 320ю.»).
// Геометрия и все рёбра индекса не сканируются: проверяются только сам узел и его рёбра.
const NESTED_REF_FIELDS = ['viaRoom', 'through', 'enterVia'];
const nestedAccessCache = new WeakMap();

function roomByRef(index, ref) {
  if (typeof ref !== 'string' || !ref.trim()) return null;
  const s = ref.trim();
  const direct = index.byId.get(s);
  if (direct && direct.kind === 'room') return direct;
  const norm = s.toLowerCase().replace(/ё/g, 'е');
  for (const n of index.byId.values()) {
    if (!n || n.kind !== 'room') continue;
    const names = [n.label, n.displayLabel, n.name].filter((v) => typeof v === 'string');
    if (names.some((v) => v.trim().toLowerCase().replace(/ё/g, 'е') === norm)) return n;
  }
  return null;
}

function nestedOuterRoom(index, room) {
  if (!index || !room || room.kind !== 'room') return null;
  let cache = nestedAccessCache.get(index);
  if (!cache) {
    cache = new Map();
    nestedAccessCache.set(index, cache);
  }
  if (cache.has(room.id)) return cache.get(room.id);
  const accept = (ref) => {
    const outer = roomByRef(index, ref);
    return outer && outer.id !== room.id && outer.sheet === room.sheet ? outer : null;
  };
  let outer = null;
  for (const field of NESTED_REF_FIELDS) {
    if (room[field] == null) continue;
    outer = accept(room[field]);
    if (outer) break;
  }
  if (!outer && typeof room.note === 'string') {
    const m = /Доступ\s+только\s+через\s+([^\s:,;]+)/iu.exec(room.note);
    if (m) outer = accept(m[1].replace(/\.+$/, ''));
  }
  if (!outer) {
    for (const rec of index.adj.get(room.id) || []) {
      const e = rec.edge;
      if (!e || e.kind !== 'walk') continue;
      for (const field of NESTED_REF_FIELDS) {
        if (e[field] == null) continue;
        outer = accept(e[field]);
        if (outer) break;
      }
      if (outer) break;
      if (typeof e.note === 'string') {
        const m = /Вход\s+в\s+(.+?)\s+через\s+([^\s,;]+)/iu.exec(e.note);
        if (m) {
          const inner = roomByRef(index, m[1]);
          if (inner && inner.id === room.id) {
            outer = accept(m[2].replace(/\.+$/, ''));
            if (outer) break;
          }
        }
      }
    }
  }
  cache.set(room.id, outer);
  return outer;
}

// Явный источник «через тамбур» (312ю): note комнаты «…через тамбур…» или note её
// инцидентного walk-ребра «Вход в 312ю … через тамбур…». Кэшируется по комнате.
const tambourCache = new WeakMap();

function roomViaTambour(index, room) {
  if (!index || !room || room.kind !== 'room') return false;
  let cache = tambourCache.get(index);
  if (!cache) {
    cache = new Map();
    tambourCache.set(index, cache);
  }
  if (cache.has(room.id)) return cache.get(room.id);
  let via = typeof room.note === 'string' && /через\s+тамбур/iu.test(room.note);
  if (!via) {
    for (const rec of index.adj.get(room.id) || []) {
      const e = rec.edge;
      if (!e || e.kind !== 'walk' || typeof e.note !== 'string' || !/через\s+тамбур/iu.test(e.note)) continue;
      const m = /Вход\s+в\s+(.+?)\s+[^]*?через\s+тамбур/iu.exec(e.note);
      if (!m) continue;
      const inner = roomByRef(index, m[1]);
      if (inner && inner.id === room.id) { via = true; break; }
    }
  }
  cache.set(room.id, via);
  return via;
}

// Приписка к деталям walk-шага: «Вход в 320.1ю — через 320ю.» при прибытии и
// «Выход из 320.1ю — через 320ю.» при выходе (в обе стороны), «Вход в 312ю — через тамбур.» /
// «Выход из 312ю — через тамбур.». Для прямого шага между внешней и внутренней комнатой
// (320ю ↔ 320.1ю) — отдельные заголовок и деталь без выхода в коридор.
function nestedAccessSentence(index, fromNode, toNode) {
  const exitOuter = fromNode && fromNode.kind === 'room' ? nestedOuterRoom(index, fromNode) : null;
  const entryOuter = toNode && toNode.kind === 'room' ? nestedOuterRoom(index, toNode) : null;
  const exitTambour = !exitOuter && fromNode && fromNode.kind === 'room' && roomViaTambour(index, fromNode);
  const entryTambour = !entryOuter && toNode && toNode.kind === 'room' && roomViaTambour(index, toNode);
  if (!exitOuter && !entryOuter && !exitTambour && !entryTambour) return '';
  const nameOf = (n) => labelOf(n) || n.id;
  const parts = [];
  if (exitOuter) parts.push(`Выход из ${nameOf(fromNode)} — через ${nameOf(exitOuter)}.`);
  else if (exitTambour) parts.push(`Выход из ${nameOf(fromNode)} — через тамбур.`);
  if (entryOuter) parts.push(`Вход в ${nameOf(toNode)} — через ${nameOf(entryOuter)}.`);
  else if (entryTambour) parts.push(`Вход в ${nameOf(toNode)} — через тамбур.`);
  return parts.join(' ');
}

function withNestedAccessHint(index, text, fromNode, toNode) {
  const nameOf = (n) => labelOf(n) || n.id;
  const exitOuter = fromNode && fromNode.kind === 'room' ? nestedOuterRoom(index, fromNode) : null;
  const entryOuter = toNode && toNode.kind === 'room' ? nestedOuterRoom(index, toNode) : null;
  // Две вложенные комнаты с одним и тем же внешним узлом (например, 507аю ↔ 507бю
  // внутри 507ю): одна внутренняя дверь назначения и общее пояснение без повторов.
  if (exitOuter && entryOuter && exitOuter.id === entryOuter.id) {
    return {
      ...text,
      title: `Пройдите к внутренней двери ${nameOf(toNode)}`,
      detail: `Обе двери внутри ${nameOf(exitOuter)}. В коридор выходить не нужно.`,
    };
  }
  // Прямой шаг внутренняя → внешняя (320.1ю → 320ю): внутренний выход, не в коридор.
  if (exitOuter && toNode && toNode.id === exitOuter.id) {
    return {
      ...text,
      title: `Выйдите в ${nameOf(toNode)}`,
      detail: `Выход из ${nameOf(fromNode)} — через ${nameOf(exitOuter)}. В коридор выходить не нужно.`,
    };
  }
  // Прямой шаг внешняя → внутренняя (320ю → 320.1ю): к внутренней двери, не в коридор.
  if (entryOuter && fromNode && fromNode.id === entryOuter.id) {
    return {
      ...text,
      title: `Пройдите к внутренней двери ${nameOf(toNode)}`,
      detail: `Вход в ${nameOf(toNode)} — через ${nameOf(entryOuter)}. В коридор выходить не нужно.`,
    };
  }
  const tail = nestedAccessSentence(index, fromNode, toNode);
  if (!tail) return text;
  const detail = text && typeof text.detail === 'string' ? text.detail.trim() : '';
  const sep = !detail || /[.!?…]$/.test(detail) ? ' ' : '. ';
  return { ...text, detail: `${detail}${sep}${tail}`.trim() };
}

function streetStepText(fromNode, toNode, useTunnel, movesCount = 0) {
  if (useTunnel) {
    return { title: TUNNEL_TITLE, detail: TUNNEL_DETAIL };
  }
  const a = labelOf(fromNode);
  const b = labelOf(toNode);
  // Длинный уличный переход (несколько перекрёстков): называем цель в заголовке.
  if (movesCount >= 4) {
    if (b) return { title: `Пройдите по улице к «${b}»`, detail: a ? `от «${a}» к «${b}»` : `к «${b}»` };
    if (a) return { title: `Пройдите по улице от «${a}»`, detail: 'по пешеходной сети' };
  }
  let detail = 'по пешеходной сети';
  if (a && b) detail = `от «${a}» к «${b}»`;
  else if (b) detail = `к «${b}»`;
  else if (a) detail = `от «${a}»`;
  return { title: 'Пройдите по улице', detail };
}

function syntheticGapText(move, fromNode, toNode) {
  const fl = nodeName(fromNode);
  const tl = nodeName(toNode);
  if (toNode.kind === 'room') {
    return {
      title: `Участок не размечен: пройдите к «${tl}»`,
      detail: 'От входа до аудитории нет размеченного прохода в данных; участок не проверен.',
    };
  }
  if (fromNode.kind === 'room') {
    return {
      title: `Участок не размечен: выйдите из «${fl}»`,
      detail: `Выход к «${tl}» не размечен; участок не проверен.`,
    };
  }
  if (toNode.kind === 'entrance') {
    return {
      title: 'Участок не размечен: войдите в корпус',
      detail: `Переход к «${tl}» не размечен; участок не проверен.`,
    };
  }
  if (fromNode.kind === 'entrance' && toNode.kind === 'building') {
    return {
      title: 'Участок не размечен: выйдите из корпуса',
      detail: `Переход к «${tl}» на улице не размечен; участок не проверен.`,
    };
  }
  return {
    title: 'Участок не размечен',
    detail: `Переход «${fl}» → «${tl}» не показан на плане и не проверен.`,
  };
}

function makeEdgeStep(index, move, fromNode, toNode) {
  const arrival = journeyPoint(index, toNode);
  const kind = move.kind;
  let title;
  let detail;
  if (kind === 'gap') {
    const text = directionText(move);
    if (text) {
      title = text;
      detail = `Участок не размечен: «${nodeName(fromNode)}» → «${nodeName(toNode)}»; не проверен.`;
    } else {
      const t = syntheticGapText(move, fromNode, toNode);
      title = t.title;
      detail = t.detail;
    }
  } else {
    title = directionText(move);
    if (!title) {
      title = kind === 'stairs' ? 'Лестница' : kind === 'lift' ? 'Лифт' : kind === 'exit' ? 'Выход' : 'Ориентир';
    }
    detail = pairText(fromNode, toNode);
  }
  return {
    kind,
    title,
    detail,
    level: arrival.level,
    points: [arrival.point],
    from: fromNode.id,
    to: toNode.id,
  };
}

function isImportantCrossroad(node) {
  if (!node || isGateNode(node)) return false;
  if (node.important === true || node.landmark === true) return true;
  if (node.kind === 'poi' || node.kind === 'entrance') return true;
  return !!labelOf(node);
}

function turnAngleDeg(prevPoint, nodePoint, nextPoint) {
  const ax = nodePoint[0] - prevPoint[0];
  const ay = nodePoint[1] - prevPoint[1];
  const bx = nextPoint[0] - nodePoint[0];
  const by = nextPoint[1] - nodePoint[1];
  const la = Math.hypot(ax, ay);
  const lb = Math.hypot(bx, by);
  if (la < 1e-6 || lb < 1e-6) return 0;
  const dot = Math.max(-1, Math.min(1, (ax * bx + ay * by) / (la * lb)));
  return (Math.acos(dot) * 180) / Math.PI;
}

// Двор: объединённый геометрический шаг для серии street с zone:"yard".
const YARD_SCHEMA_DETAIL = 'Двор показан схематично.';

function yardPlaceKind(node) {
  const id = node ? node.id : '';
  if (isGateNode(node)) return 'gate';
  if (id === 'yard:right') return 'doorR';
  if (id === 'yard:left') return 'doorL';
  if (id === 'yard:north') return 'north';
  if (id === 'j:0:acc-mon-c' || id === 'poi:0:monument') return 'monument';
  if (id === 'j:0:acc-lower-c') return 'central';
  return 'other';
}

function gateNameOf(node) {
  return nodeName(node) || 'КПП';
}

function yardGenericTitle(startNode, endNode, segMoves, seqNodes) {
  const sKind = yardPlaceKind(startNode);
  const eKind = yardPlaceKind(endNode);
  const gs = gateNameOf(startNode);
  const ge = gateNameOf(endNode);
  const hasTunnel = seqNodes.some((id) => id === 'j:0:acc-tunnel-n' || id === 'j:0:acc-tunnel-s');
  if (hasTunnel || sKind === 'north' || eKind === 'north') {
    if (sKind === 'north') return 'Войдите под арку и пройдите под дворцом, поверните направо';
    return 'Пройдите под дворцом и поверните налево, под арку';
  }
  if (sKind === 'gate' && eKind === 'monument') return `Пройдите от ${gs} к памятнику, мимо фонтана`;
  if (sKind === 'monument' && eKind === 'gate') return `Пройдите от памятника к ${ge}, мимо фонтана`;
  if (sKind === 'gate' && eKind === 'central') return `Пройдите от ${gs} к центральному проходу дворца, мимо фонтана`;
  if (sKind === 'central' && eKind === 'gate') return `Пройдите от центрального прохода дворца к ${ge}, мимо фонтана`;
  if (sKind === 'monument' && eKind === 'doorR') return 'Встаньте спиной к памятнику и идите к правому входу во дворец';
  if (sKind === 'monument' && eKind === 'doorL') return 'Встаньте спиной к памятнику и идите к левому входу во дворец';
  if ((sKind === 'doorR' || sKind === 'doorL') && eKind === 'monument') return 'От дверей дворца пройдите к памятнику';
  if ((sKind === 'doorR' || sKind === 'doorL') && eKind === 'central') return 'От дверей дворца пройдите к центральному проходу';
  if (sKind === 'central' && eKind === 'doorR') return 'Пройдите от центрального прохода дворца к правому входу во дворец';
  if (sKind === 'central' && eKind === 'doorL') return 'Пройдите от центрального прохода дворца к левому входу во дворец';
  if (sKind === 'gate' && eKind === 'doorR') return `Пройдите от ${gs} к правому входу во дворец`;
  if (sKind === 'gate' && eKind === 'doorL') return `Пройдите от ${gs} к левому входу во дворец`;
  if ((sKind === 'doorR' || sKind === 'doorL') && eKind === 'gate') return `От дверей дворца пройдите к ${ge}`;
  // Одиночное синтетическое ребро без известных ориентиров: сохраняем его направленный текст.
  if (segMoves.length === 1) {
    const text = cleanStepText(directionText(segMoves[0]), '');
    if (text) return text;
  }
  return 'Пройдите по двору';
}

function makeYardMergedStep(index, moves, nodeIds, startIdx, endIdx) {
  // moves[startIdx..endIdx-1], узлы nodeIds[startIdx..endIdx]
  const points = [];
  for (let k = startIdx; k < endIdx; k++) {
    const mv = moves[k];
    const fromNode = index.byId.get(nodeIds[k]);
    const toNode = index.byId.get(nodeIds[k + 1]);
    pushPoint(points, journeyPoint(index, fromNode).point);
    if (mv.edge && Array.isArray(mv.edge.via) && mv.edge.via.length) {
      const via = mv.dir === -1 ? [...mv.edge.via].reverse() : mv.edge.via;
      for (const p of via) {
        const tp = transformPoint(index, fromNode.sheet, p);
        pushPoint(points, tp.point);
      }
    }
    pushPoint(points, journeyPoint(index, toNode).point);
  }
  const startNode = index.byId.get(nodeIds[startIdx]);
  const endNode = index.byId.get(nodeIds[endIdx]);
  const segMoves = moves.slice(startIdx, endIdx);
  const seqNodes = nodeIds.slice(startIdx, endIdx + 1);
  const title = yardGenericTitle(startNode, endNode, segMoves, seqNodes);
  return {
    kind: 'yard',
    title,
    detail: YARD_SCHEMA_DETAIL,
    level: 0,
    points,
    from: startNode.id,
    to: endNode.id,
  };
}

// Делит серию дворовых рёбер на 1–2 шага: к памятнику и к двери / через тоннель.
function buildYardRunSteps(index, moves, nodeIds, fromIdx, toIdx) {
  const seq = nodeIds.slice(fromIdx, toIdx + 1);
  const posMon = seq.indexOf('j:0:acc-mon-c');
  const posLower = seq.indexOf('j:0:acc-lower-c');
  let splitPos = -1;
  if (posMon > 0 && posMon < seq.length - 1) {
    const after = seq.slice(posMon + 1);
    const before = seq.slice(0, posMon);
    const afterOnlyMonument = after.length === 1 && after[0] === 'poi:0:monument';
    const beforeOnlyMonument = before.length === 1 && before[0] === 'poi:0:monument';
    if (!afterOnlyMonument && !beforeOnlyMonument) splitPos = fromIdx + posMon;
  } else if (posLower > 0 && posLower < seq.length - 1) {
    splitPos = fromIdx + posLower;
  }
  if (splitPos > fromIdx && splitPos < toIdx) {
    return [
      makeYardMergedStep(index, moves, nodeIds, fromIdx, splitPos),
      makeYardMergedStep(index, moves, nodeIds, splitPos, toIdx),
    ];
  }
  return [makeYardMergedStep(index, moves, nodeIds, fromIdx, toIdx)];
}

// Сторона КПП по соседям в маршруте: двор/ГУК — территория, улица — город.
function gateSidePhrase(index, prevNode, nextNode) {
  const prevInside = !!prevNode && isInsideGuardedNode(index, prevNode);
  const nextInside = !!nextNode && isInsideGuardedNode(index, nextNode);
  if (!prevInside && nextInside) return 'Вход на территорию ГУК со стороны улицы';
  if (prevInside && !nextInside) return 'Выход с территории ГУК на улицу';
  if (prevInside && nextInside) return 'Проход через КПП по территории ГУК';
  return 'У КПП со стороны улицы';
}

function makeGateStep(index, gateNode, prevNode, nextNode) {
  const p = journeyPoint(index, gateNode);
  const title = labelOf(gateNode) || 'Проходная';
  const sidePhrase = gateSidePhrase(index, prevNode, nextNode);
  const sideField = typeof gateNode.side === 'string' ? gateNode.side.trim().replace(/\.$/, '') : '';
  const passField = typeof gateNode.pass === 'string' && gateNode.pass.trim()
    ? gateNode.pass.trim().replace(/\.$/, '')
    : 'Нужен пропуск';
  let detail = sidePhrase;
  if (sideField) detail += `. ${sideField}`;
  detail += `. ${passField}.`;
  return {
    kind: 'gate',
    title,
    detail,
    level: p.level,
    points: [p.point],
    from: gateNode.id,
    to: gateNode.id,
  };
}

function buildSteps(index, path) {
  const { nodes: nodeIds, moves } = path;
  const steps = [];
  const keepEmptyDetail = new WeakSet();
  const gateDone = new Set();
  const emitGateAt = (k) => {
    if (k < 0 || k >= nodeIds.length || gateDone.has(k)) return;
    const node = index.byId.get(nodeIds[k]);
    if (!isGateNode(node)) return;
    gateDone.add(k);
    steps.push(makeGateStep(index, node, index.byId.get(nodeIds[k - 1]), index.byId.get(nodeIds[k + 1])));
  };
  if (nodeIds.length) emitGateAt(0);
  let i = 0;
  while (i < moves.length) {
    emitGateAt(i);
    const move = moves[i];
    if (move.kind === 'walk' || move.kind === 'seam') {
      const startNode0 = index.byId.get(nodeIds[i]);
      const level = moveEndpointDisplay(index, moves[i], startNode0).level;
      const segs = [];
      let j = i;
      while (j < moves.length) {
        const mv = moves[j];
        if (mv.kind !== 'walk' && mv.kind !== 'seam') break;
        if (j > i && isGateNode(index.byId.get(nodeIds[j]))) break;
        const fromNode = index.byId.get(nodeIds[j]);
        const toNode = index.byId.get(nodeIds[j + 1]);
        const fromDisp = moveEndpointDisplay(index, mv, fromNode);
        const toDisp = moveEndpointDisplay(index, mv, toNode);
        if (fromDisp.level !== level || toDisp.level !== level) break;
        const pts = [];
        pushPoint(pts, fromDisp.point);
        if (mv.edge && Array.isArray(mv.edge.via) && mv.edge.via.length) {
          const via = mv.dir === -1 ? [...mv.edge.via].reverse() : mv.edge.via;
          for (const p of via) {
            const tp = transformPoint(index, fromNode.sheet, p);
            if (tp.level === level) pushPoint(pts, tp.point);
          }
        }
        pushPoint(pts, toDisp.point);
        segs.push({ fromNode, toNode, points: pts, move: mv });
        j++;
      }
      if (!segs.length) {
        // Страховка: не зацикливаемся и не теряем ребро.
        const fromNode = index.byId.get(nodeIds[i]);
        const toNode = index.byId.get(nodeIds[i + 1]);
        const fromDisp = moveEndpointDisplay(index, moves[i], fromNode);
        const toDisp = moveEndpointDisplay(index, moves[i], toNode);
        const pts = [];
        pushPoint(pts, fromDisp.point);
        pushPoint(pts, toDisp.point);
        const rawMoveText = directionText(moves[i]);
        const explicit = rawMoveText ? [cleanStepText(rawMoveText, '')].filter(Boolean) : [];
        let text = withNestedAccessHint(index, walkStepText(fromNode, toNode), fromNode, toNode);
        text = withExplicitWalkText(text, explicit, fromNode, toNode);
        const fallbackStep = {
          kind: 'walk',
          title: text.title,
          detail: text.detail,
          level: fromDisp.level,
          points: pts,
          from: fromNode.id,
          to: toNode.id,
        };
        if (text.keepEmptyDetail) keepEmptyDetail.add(fallbackStep);
        steps.push(fallbackStep);
        i++;
        continue;
      }
      // Переходы между частями склеенного этажа (швы внутри одной склейки): делим walk на части.
      const seamIndices = [];
      for (let s = 0; s < segs.length; s++) {
        if (segs[s].fromNode.sheet !== segs[s].toNode.sheet) seamIndices.push(s);
      }
      let partSplitActive = false;
      if (seamIndices.length) {
        partSplitActive = true;
        const involvedSheets = new Set();
        for (const sg of segs) {
          involvedSheets.add(sg.fromNode.sheet);
          involvedSheets.add(sg.toNode.sheet);
        }
        for (const sh of involvedSheets) {
          if (!partInfoForSheet(index, sh)) { partSplitActive = false; break; }
        }
      }
      // Повороты на важных перекрёстках (именованные/ориентиры/entrance или флаги): отдельные шаги.
      const splitAfter = new Set();
      if (partSplitActive) {
        // Шов в начале серии не отделяем пустым шагом — он войдёт в переход к следующей части.
        for (const s of seamIndices) if (s > 0 && s < segs.length - 1) splitAfter.add(s);
      }
      for (let s = 0; s < segs.length - 1; s++) {
        const midNode = segs[s].toNode;
        if (isGateNode(midNode)) { splitAfter.add(s); continue; }
        if (!isImportantCrossroad(midNode)) continue;
        const prevPts = segs[s].points;
        const nextPts = segs[s + 1].points;
        const prevPoint = prevPts.length >= 2 ? prevPts[prevPts.length - 2] : prevPts[0];
        const nodePoint = prevPts[prevPts.length - 1];
        const nextPoint = nextPts.length >= 2 ? nextPts[1] : nextPts[0];
        const angle = turnAngleDeg(prevPoint, nodePoint, nextPoint);
        const force = midNode.kind === 'poi' || midNode.kind === 'entrance'
          || midNode.important === true || midNode.landmark === true;
        if (force || angle >= TURN_SPLIT_DEG) splitAfter.add(s);
      }
      let startSeg = 0;
      const ends = [...splitAfter].sort((a, b) => a - b).map((s) => s + 1);
      ends.push(segs.length);
      for (const endSeg of ends) {
        if (endSeg <= startSeg) continue;
        const first = segs[startSeg];
        const last = segs[endSeg - 1];
        const points = first.points.map((p) => [p[0], p[1]]);
        for (let s = startSeg + 1; s < endSeg; s++) {
          for (const p of segs[s].points) pushPoint(points, p);
        }
        if (points.length < 2) {
          const endDisp = moveEndpointDisplay(index, moves[endSeg - 1], last.toNode);
          points.push([endDisp.point[0], endDisp.point[1]]);
        }
        let text;
        const arcSegment = walkSegmentsUseArc(segs, startSeg, endSeg - 1);
        if (partSplitActive) {
          const curSheet = first.fromNode.sheet;
          const curInfo = partInfoForSheet(index, curSheet);
          const endSheet = last.toNode.sheet;
          const nextInfo = endSheet !== curSheet ? partInfoForSheet(index, endSheet) : null;
          text = partWalkText(curInfo, nextInfo, first.fromNode, last.toNode, arcSegment);
        } else {
          const firstSheet = first.fromNode.sheet;
          const sameSheet = segs.slice(startSeg, endSeg).every((sg) => sg.fromNode.sheet === firstSheet && sg.toNode.sheet === firstSheet);
          const curInfo = sameSheet ? partInfoForSheet(index, firstSheet) : null;
          const lastLabel = labelOf(last.toNode);
          if (curInfo && first.fromNode.kind !== 'room' && last.toNode.kind !== 'room'
            && (!lastLabel || arcSegment)) {
            text = partWalkText(curInfo, null, first.fromNode, last.toNode, arcSegment);
          } else {
            text = walkStepText(first.fromNode, last.toNode);
          }
        }
        // Приписка о входе/выходе через другую комнату (320.1ю через 320ю) — на видимом walk-шаге.
        text = withNestedAccessHint(index, text, first.fromNode, last.toNode);
        // Явные text/back только тех рёбер, что вошли именно в этот шаг (после поворотов/швов).
        text = withExplicitWalkText(text, explicitMoveTexts(segs, startSeg, endSeg - 1), first.fromNode, last.toNode);
        const walkStep = {
          kind: 'walk',
          title: text.title,
          detail: text.detail,
          level,
          points,
          from: first.fromNode.id,
          to: last.toNode.id,
        };
        if (text.keepEmptyDetail) keepEmptyDetail.add(walkStep);
        steps.push(walkStep);
        startSeg = endSeg;
      }
      i = j;
    } else if (move.kind === 'street') {
      const startNode = index.byId.get(nodeIds[i]);
      if (move.edge && move.edge.zone === 'yard') {
        // Серия дворовых рёбер: объединяем в 1–2 шага (к памятнику и к двери / через тоннель),
        // сохраняя все via и точки в обоих направлениях.
        let j = i;
        while (j < moves.length && moves[j].kind === 'street' && moves[j].edge && moves[j].edge.zone === 'yard') {
          if (j > i && isGateNode(index.byId.get(nodeIds[j]))) break;
          j++;
        }
        const yardSteps = buildYardRunSteps(index, moves, nodeIds, i, j);
        for (const st of yardSteps) steps.push(st);
        i = j;
        continue;
      }
      const points = [];
      pushPoint(points, journeyPoint(index, startNode).point);
      let j = i;
      let endNode = startNode;
      while (j < moves.length && moves[j].kind === 'street') {
        const mv = moves[j];
        if (mv.edge && mv.edge.zone === 'yard') break;
        if (j > i && isGateNode(index.byId.get(nodeIds[j]))) break;
        const fromNode = index.byId.get(nodeIds[j]);
        const toNode = index.byId.get(nodeIds[j + 1]);
        if (mv.edge && Array.isArray(mv.edge.via) && mv.edge.via.length) {
          const via = mv.dir === -1 ? [...mv.edge.via].reverse() : mv.edge.via;
          for (const p of via) {
            const tp = transformPoint(index, fromNode.sheet, p);
            pushPoint(points, tp.point);
          }
        }
        const d = journeyPoint(index, toNode);
        pushPoint(points, d.point);
        endNode = toNode;
        j++;
      }
      if (j === i) {
        const toNode = index.byId.get(nodeIds[i + 1]);
        pushPoint(points, journeyPoint(index, toNode).point);
        endNode = toNode;
        j = i + 1;
      }
      const useTunnel = streetGroupUsesTunnel(index, moves, nodeIds, i, j);
      const { title, detail } = streetStepText(startNode, endNode, useTunnel, j - i);
      steps.push({
        kind: 'street',
        title,
        detail,
        level: 0,
        points,
        from: startNode.id,
        to: endNode.id,
      });
      i = j;
    } else if (move.kind === 'stairs' || move.kind === 'lift') {
      const kind = move.kind;
      const startNode = index.byId.get(nodeIds[i]);
      const firstToNode = index.byId.get(nodeIds[i + 1]);
      const chainDir = verticalDir(directionText(move));
      const chainBuilding = buildingKeyOfNode(index, startNode);
      const chainSuffix = verticalSuffix(startNode);
      const chainMoves = [move];
      const chainNodes = [startNode, firstToNode];
      let chainKey = kind === 'stairs' ? stairKeyForMove(move, startNode, firstToNode) : null;
      let j = i + 1;
      if (kind === 'lift') {
        const canLiftChain = !!chainSuffix
          && verticalSuffix(firstToNode) === chainSuffix
          && buildingKeyOfNode(index, firstToNode) === chainBuilding;
        if (canLiftChain) {
          while (j < moves.length) {
            const mv = moves[j];
            if (mv.kind !== kind) break;
            const fromNode = index.byId.get(nodeIds[j]);
            const toNode = index.byId.get(nodeIds[j + 1]);
            if (verticalDir(directionText(mv)) !== chainDir) break;
            if (verticalSuffix(fromNode) !== chainSuffix || verticalSuffix(toNode) !== chainSuffix) break;
            if (buildingKeyOfNode(index, fromNode) !== chainBuilding || buildingKeyOfNode(index, toNode) !== chainBuilding) break;
            chainMoves.push(mv);
            chainNodes.push(toNode);
            j++;
          }
        }
      } else {
        while (j < moves.length) {
          const mv = moves[j];
          if (mv.kind !== kind) break;
          const fromNode = index.byId.get(nodeIds[j]);
          const toNode = index.byId.get(nodeIds[j + 1]);
          const mvDir = verticalDir(directionText(mv));
          if (chainDir && mvDir && mvDir !== chainDir) break;
          if (buildingKeyOfNode(index, fromNode) !== chainBuilding || buildingKeyOfNode(index, toNode) !== chainBuilding) break;
          const nextKey = stairKeyForMove(mv, fromNode, toNode);
          let ok = true;
          if (chainKey && nextKey && chainKey !== nextKey) ok = false;
          else if (chainKey && !nextKey) {
            const aL = stairLetterOf(labelOf(fromNode));
            const bL = stairLetterOf(labelOf(toNode));
            if (aL && aL !== chainKey) ok = false;
            if (bL && bL !== chainKey) ok = false;
          } else if (!chainKey && nextKey) {
            const conflict = chainNodes.some((n) => {
              const l = stairLetterOf(labelOf(n));
              return l && l !== nextKey;
            });
            if (conflict) ok = false;
            else chainKey = nextKey;
          } else if (!chainKey && !nextKey) {
            const sfx = verticalSuffix(startNode);
            if (!sfx || verticalSuffix(fromNode) !== sfx || verticalSuffix(toNode) !== sfx) ok = false;
          }
          if (!ok) break;
          chainMoves.push(mv);
          chainNodes.push(toNode);
          j++;
        }
      }
      if (chainMoves.length > 1) {
        steps.push(makeCompressedVerticalStep(index, chainMoves, chainNodes, kind));
      } else {
        steps.push(makeEdgeStep(index, move, startNode, firstToNode));
      }
      i = j;
    } else {
      const fromNode = index.byId.get(nodeIds[i]);
      const toNode = index.byId.get(nodeIds[i + 1]);
      steps.push(makeEdgeStep(index, move, fromNode, toNode));
      i++;
    }
  }
  if (nodeIds.length) emitGateAt(nodeIds.length - 1);
  return steps.map((st) => {
    const out = sanitizeStep(st);
    if (keepEmptyDetail.has(st)) out.detail = '';
    return out;
  });
}

function makeStopStep(index, node) {
  const p = journeyPoint(index, node);
  return {
    kind: 'stop',
    title: cleanStepText(`Остановка: «${nodeName(node)}»`, 'Остановка'),
    detail: 'Промежуточная точка маршрута.',
    level: p.level,
    points: [p.point],
    from: node.id,
    to: node.id,
  };
}

function isRoomOrPoi(node) {
  return !!node && (node.kind === 'room' || node.kind === 'poi');
}

// Пара точек помещений/ориентиров одного и того же здания: синтетические gap
// (выйти к случайному выходу и «дойти» до комнаты) для такой пары запрещены.
// Реальные рёбра и явные gap-переходы проверяются раньше и остаются доступными.
function sameBuildingPointPair(index, aId, bId) {
  const a = index.byId.get(aId);
  const b = index.byId.get(bId);
  if (!isRoomOrPoi(a) || !isRoomOrPoi(b)) return false;
  // КПП — якорь границы ГУК, а не «случайный выход»: синтетический gap к нему допустим.
  if (isGateNode(a) || isGateNode(b)) return false;
  const sa = unambiguousStreetBuildingId(index, a);
  const sb = unambiguousStreetBuildingId(index, b);
  return sa != null && sb != null && sa === sb;
}

function hasAdjacentSyntheticGaps(path) {
  for (let i = 1; i < path.moves.length; i++) {
    if (path.moves[i - 1].synthetic && path.moves[i].synthetic) return true;
  }
  return false;
}

// Лестница резервных вариантов: без gap → с явными gap → с синтетическими gap (не более 2).
// Для внутренних точек ГУК на одном отображаемом этаже/сборке сначала ищем полноценный
// путь без вертикали, улицы и gap и не меняем этаж ради более дешёвого среза.
function findProfilePath(index, fromId, toId, allowed, preferLift, syntheticLinks) {
  const sameLevel = gukSameDisplayLevel(index, fromId, toId);
  let floorPolicy = isGukInternalPair(index, fromId, toId);
  if (floorPolicy && sameLevel != null) {
    const levelAllowed = new Set();
    for (const n of index.byId.values()) {
      if (displayedLevelOfSheet(index, n.sheet) !== sameLevel) continue;
      if (allowed && !allowed.has(n.id)) continue;
      levelAllowed.add(n.id);
    }
    if (levelAllowed.has(fromId) && levelAllowed.has(toId)) {
      const sameFloorPath = searchPath(index, fromId, toId, {
        preferLift,
        allowExplicitGap: false,
        syntheticLinks: null,
        allowed: levelAllowed,
        floorPolicy: true,
        sameFloorOnly: true,
      });
      if (sameFloorPath) return sameFloorPath;
    } else {
      floorPolicy = false;
    }
  }
  let path = searchPath(index, fromId, toId, {
    preferLift, allowExplicitGap: false, syntheticLinks: null, allowed, floorPolicy,
  });
  if (!path) {
    path = searchPath(index, fromId, toId, {
      preferLift, allowExplicitGap: true, syntheticLinks: null, allowed, floorPolicy,
    });
  }
  if (!path && syntheticLinks && !sameBuildingPointPair(index, fromId, toId)) {
    const candidate = searchPath(index, fromId, toId, {
      preferLift,
      allowExplicitGap: true,
      syntheticLinks,
      maxSynthetic: MAX_SYNTHETIC_GAPS,
      allowed,
      floorPolicy,
    });
    // Два пустых синтетических gap подряд через один и тот же якорь не предлагаем.
    if (candidate && !hasAdjacentSyntheticGaps(candidate)) {
      const syn = candidate.moves.filter((m) => m.synthetic).length;
      if (syn <= MAX_SYNTHETIC_GAPS) path = candidate;
    }
  }
  return path;
}

// КПП для внешней цели: адресный приоритет (контракт Astra), длина учитывается отдельно.
function gatePreferenceForTarget(index, node) {
  if (!node) return null;
  const ids = new Set();
  const own = Number(node.building);
  if (Number.isFinite(own)) ids.add(own);
  const sb = sheetBuildingId(index, node.sheet);
  if (Number.isFinite(sb)) ids.add(sb);
  let text = '';
  const addText = (v) => { if (typeof v === 'string') text += ` ${v}`; };
  addText(node.label);
  addText(node.displayLabel);
  if (Array.isArray(node.aliases)) for (const alias of node.aliases) addText(alias);
  if (index.atlasBuildings instanceof Map) {
    for (const id of ids) {
      const b = index.atlasBuildings.get(id);
      if (b) {
        addText(b.address);
        addText(b.name);
        addText(b.block);
      }
    }
  }
  const t = text.toLowerCase().replace(/ё/g, 'е');
  // Набережная: УЛК (20), Э (12), СМ (7) и адреса набережных → Портал (с Яузы).
  if (/рубцовск|лефортовск|набережн|наб\./.test(t)) return 'gate:portal';
  if (ids.has(20) || ids.has(12) || ids.has(7)) return 'gate:portal';
  // Южный подход со стороны Бригадирского / Квантум Парка → КПП №2.
  if (/бригадирск|квантум/.test(t) || ids.has(47)) return 'gate:2';
  if (ids.has(45) || ids.has(28) || ids.has(29) || ids.has(37) || ids.has(38) || ids.has(10) || ids.has(11)) return 'gate:2';
  // Подход от метро / северной части 2-й Бауманской (стр. 5, корпус 19) → КПП №1.
  if (ids.has(19) || ids.has(5) || ids.has(13) || ids.has(14)) return 'gate:1';
  if (/2-я бауманская,\s*д\.?\s*5\b/.test(t)) return 'gate:1';
  return null;
}

function gateIdOrder(gid) {
  const idx = GATE_IDS.indexOf(gid);
  return idx >= 0 ? idx : GATE_IDS.length;
}

function concatPaths(first, second) {
  return {
    nodes: [...first.nodes, ...second.nodes.slice(1)],
    moves: [...first.moves, ...second.moves],
    cost: (first.cost || 0) + (second.cost || 0),
  };
}

function pathGapCount(path) {
  let gaps = 0;
  let synthetic = 0;
  for (const m of (path && path.moves) || []) {
    if (m.kind === 'gap') gaps++;
    if (m.synthetic) synthetic++;
  }
  return { gaps, synthetic };
}

const SOUTH_WING_SHEETS = new Set([117, 118, 119, 120, 121, 122, 123, 124, 125]);
const NORTH_WING_SHEETS = new Set([102, 104, 105, 106, 107, 108, 109, 110]);
const PALACE_CLUB_SHEETS = new Set([60, 62, 64, 66, 67, 68, 69, 70, 71, 72, 111, 113, 115, 134]);
const PALACE_RIGHT_SHEETS = new Set([62, 64, 111]);
const PALACE_RIGHT_MIN_X = 2150;

// Дворец (листы 62/64/111, до поворота 180°): комнаты с исходной x > 2150 ближе
// к правому входу (241, 243, 245, 246, 312, 314, 316, 318, 319, 323 и т.п.);
// остальные (219, 329) — к левому.
function palaceRoomPrefersRight(node, sh) {
  if (!PALACE_RIGHT_SHEETS.has(sh) || !node || node.kind !== 'room') return false;
  const p = node.point;
  return Array.isArray(p) && Number.isFinite(Number(p[0])) && Number(p[0]) > PALACE_RIGHT_MIN_X;
}

// Приоритет стороны памятника для входящих/выходящих через КПП №1/2:
// южное крыло + 433 → yard:right; северное крыло + 294/Э10 → yard:north (тоннель);
// комнаты Дворца с x > 2150 → yard:right; остальной дворец (219) и Дом физики → yard:left.
// Не запрет: при недоступности стороны — обычный путь. Портал не затрагивается.
function preferredYardForGukNode(index, node) {
  if (!node) return null;
  const id = node.id;
  if (id === 'yard:right' || id === 'yard:left' || id === 'yard:north') return id;
  if (id === 'e:109:yard') return 'yard:north';
  const bid = nodeBuildingIdForZone(index, node);
  const sh = Number(node.sheet);
  const lbl = String(node.displayLabel || node.label || '').trim();
  if (id === 'p:78:433' || (lbl === '433' && (bid === 19 || sh === 78 || sh === 9104))) return 'yard:right';
  if (palaceRoomPrefersRight(node, sh)) return 'yard:right';
  if (bid === 22 || SOUTH_WING_SHEETS.has(sh)) return 'yard:right';
  if (bid === 21 || NORTH_WING_SHEETS.has(sh)) return 'yard:north';
  if (bid === 15 || bid === 17 || PALACE_CLUB_SHEETS.has(sh)) return 'yard:left';
  return null;
}

function choosePreferredInsidePath(index, fromId, toId, viaId, allowed, preferLift, syntheticLinks) {
  const normal = findProfilePath(index, fromId, toId, allowed, preferLift, syntheticLinks);
  if (!viaId || viaId === fromId || viaId === toId) return normal;
  if (!allowed || !allowed.has(viaId)) return normal;
  const first = findProfilePath(index, fromId, viaId, allowed, preferLift, syntheticLinks);
  const second = first ? findProfilePath(index, viaId, toId, allowed, preferLift, syntheticLinks) : null;
  let viaPath = null;
  if (first && second) {
    viaPath = concatPaths(first, second);
    const counts = pathGapCount(viaPath);
    if (counts.synthetic > MAX_SYNTHETIC_GAPS || hasAdjacentSyntheticGaps(viaPath)) viaPath = null;
  }
  if (!viaPath) return normal;
  if (!normal) return viaPath;
  const gv = pathGapCount(viaPath).gaps;
  const gn = pathGapCount(normal).gaps;
  return gv <= gn ? viaPath : normal;
}

// Переход границы ГУК (комната/точка комплекса ↔ внешний корпус/улица):
// путь раскладывается на «внутри охраняемой территории → выбранный КПП» и «КПП → снаружи».
// Явный options.gateId вставляется только здесь и не переназначается, если через него есть путь;
// если через явный КПП пути нет — резервный автоматический подбор.
function planBoundaryLeg(index, fromId, toId, fromIsGuk, preferLift, syntheticLinks, explicitGateId) {
  const insideId = fromIsGuk ? fromId : toId;
  const outsideId = fromIsGuk ? toId : fromId;
  const preference = gatePreferenceForTarget(index, index.byId.get(outsideId));
  const gateNodes = Array.isArray(index.gates) ? index.gates : [];
  const gateById = new Map(gateNodes.map((g) => [g.id, g]));
  const insideNode = index.byId.get(insideId);
  const sideYardPref = preferredYardForGukNode(index, insideNode);

  const tryGate = (gateNode) => {
    const gid = gateNode.id;
    const allowedInside = new Set(index.insideIds);
    allowedInside.add(gid);
    const allowedOutsideBase = new Set(index.outsideIds);
    allowedOutsideBase.add(gid);
    const allowedOutside = selectableAllowedForPair(
      index,
      allowedOutsideBase,
      fromIsGuk ? gid : fromId,
      fromIsGuk ? outsideId : gid,
    );
    // Сторона памятника важна только для КПП №1/2; Портал ведёт в высотку напрямую.
    const prefYard = (gid === 'gate:1' || gid === 'gate:2') ? sideYardPref : null;
    let pIn = null;
    let pOut = null;
    if (fromIsGuk) {
      pIn = choosePreferredInsidePath(index, insideId, gid, prefYard, allowedInside, preferLift, syntheticLinks);
      if (!pIn) return null;
      pOut = findProfilePath(index, gid, outsideId, allowedOutside, preferLift, syntheticLinks);
    } else {
      pOut = findProfilePath(index, fromId, gid, allowedOutside, preferLift, syntheticLinks);
      if (!pOut) return null;
      pIn = choosePreferredInsidePath(index, gid, insideId, prefYard, allowedInside, preferLift, syntheticLinks);
    }
    if (!pIn || !pOut) return null;
    const path = fromIsGuk ? concatPaths(pIn, pOut) : concatPaths(pOut, pIn);
    const synthetic = path.moves.filter((m) => m.synthetic).length;
    if (synthetic > MAX_SYNTHETIC_GAPS || hasAdjacentSyntheticGaps(path)) return null;
    const gaps = path.moves.filter((m) => m.kind === 'gap').length;
    return { gateId: gid, path, gaps };
  };

  const explicitRequested = explicitGateId || null;
  const explicitGate = explicitRequested ? (gateById.get(explicitRequested) || null) : null;

  // Явный КПП: если через него есть путь (в т.ч. частичный с gap) — используем именно его.
  if (explicitGate) {
    const direct = tryGate(explicitGate);
    if (direct) return { path: direct.path, gateId: direct.gateId, fallbackNote: '', failReason: '' };
  }

  const candidates = [];
  for (const gateNode of gateNodes) {
    const tried = tryGate(gateNode);
    if (!tried) continue;
    const bias = preference && gateNode.id !== preference ? GATE_PRIORITY_BIAS : 0;
    candidates.push({ ...tried, score: (tried.path.cost || 0) + bias });
  }
  candidates.sort((x, y) => (
    x.gaps - y.gaps
    || x.score - y.score
    || gateIdOrder(x.gateId) - gateIdOrder(y.gateId)
    || x.gateId.localeCompare(y.gateId)
  ));

  if (!explicitRequested) {
    if (!candidates.length) return null;
    const best = candidates[0];
    return { path: best.path, gateId: best.gateId, fallbackNote: '', failReason: '' };
  }

  // Явный КПП недостижим (или отсутствует в данных): другой КПП — только с явным объяснением замены.
  const requestedLabel = explicitGate ? `«${nodeName(explicitGate)}»` : '';
  if (!candidates.length) {
    const failReason = explicitGate
      ? `Через выбранный КПП ${requestedLabel} нет размеченного прохода; путь через другие КПП не найден.`
      : 'Выбранный КПП не найден в данных; путь через другие КПП не найден.';
    return { path: null, gateId: null, fallbackNote: '', failReason };
  }
  const best = candidates[0];
  const bestName = `«${nodeName(gateById.get(best.gateId) || { id: best.gateId })}»`;
  const fallbackNote = explicitGate
    ? `Выбранный КПП ${requestedLabel} недостижим: через него нет размеченного прохода — произведена замена, маршрут построен через ${bestName}.`
    : `Выбранный КПП не найден в данных — произведена замена, маршрут построен через ${bestName}.`;
  return { path: best.path, gateId: best.gateId, fallbackNote, failReason: '' };
}

function hasSelectableEntrances(index) {
  return !!(index && index.selectableBuildingSids instanceof Set && index.selectableBuildingSids.size);
}

// Ограничения для зданий с отмеченными входами (УЛК):
// - уличные маршруты не проходят сквозь здание как shortcut между уличными точками;
// - явный вход с улицы подходит только со своей стороны (через свой guide-ориентир),
//   без прохода через второй вход;
// - маршруты между узлами одного здания (в т.ч. west↔main) остаются внутри, без улицы.
function selectableAllowedForPair(index, allowed, fromId, toId) {
  if (!hasSelectableEntrances(index) || !(allowed instanceof Set)) return allowed;
  const interior = index.selectableInteriorIds;
  const entrances = index.selectableEntranceIds;
  const fromEntrance = entrances.has(fromId);
  const toEntrance = entrances.has(toId);
  const fromInterior = interior.has(fromId);
  const toInterior = interior.has(toId);
  const fromGroup = fromEntrance || fromInterior;
  const toGroup = toEntrance || toInterior;
  const out = new Set(allowed);
  if (!fromGroup && !toGroup) {
    for (const id of interior) out.delete(id);
    for (const id of entrances) out.delete(id);
    return out;
  }
  if (fromGroup && toGroup) {
    const keep = new Set([...interior, ...entrances, fromId, toId]);
    for (const id of [...out]) if (!keep.has(id)) out.delete(id);
    return out;
  }
  if (fromEntrance || toEntrance) {
    const entranceId = fromEntrance ? fromId : toId;
    for (const id of interior) out.delete(id);
    for (const id of entrances) if (id !== entranceId) out.delete(id);
    return out;
  }
  return out;
}

function findLegPath(index, fromId, toId, opts) {
  const { preferLift, syntheticLinks, gateId } = opts;
  const fromNode = index.byId.get(fromId);
  const toNode = index.byId.get(toId);
  const zFrom = endpointZone(index, fromNode);
  const zTo = endpointZone(index, toNode);
  const isBoundary = (zFrom === 'guk' && zTo === 'outside') || (zFrom === 'outside' && zTo === 'guk');
  let path = null;
  let note = '';
  let failReason = '';
  if (!index.hasGates) {
    // Старые данные без слоя КПП: прежнее поведение (резервный путь без зон).
    if (hasSelectableEntrances(index)) {
      const allAllowed = selectableAllowedForPair(index, new Set(index.byId.keys()), fromId, toId);
      path = findProfilePath(index, fromId, toId, allAllowed, preferLift, syntheticLinks);
    } else {
      path = findProfilePath(index, fromId, toId, null, preferLift, syntheticLinks);
    }
    if (gateId && isBoundary) {
      if (path) note = 'В данных нет размеченных КПП — выбранный КПП не учтён.';
      else failReason = 'В данных нет размеченных КПП, поэтому выбранный КПП учесть нельзя.';
    }
  } else if (zFrom === 'guk' && zTo === 'guk') {
    // ГУК → ГУК: только внутри комплекса/двора; КПП исключены даже при переданном gateId.
    path = findProfilePath(index, fromId, toId, index.insideIds, preferLift, syntheticLinks);
  } else if (zFrom === 'outside' && zTo === 'outside') {
    // Внешняя → внешняя: без ГУК/двора/КПП; переданный gateId на такой маршрут не влияет.
    const allowed = selectableAllowedForPair(index, new Set(index.outsideIds), fromId, toId);
    path = findProfilePath(index, fromId, toId, allowed, preferLift, syntheticLinks);
  } else if (zFrom === 'gate' || zTo === 'gate') {
    // КПП как старт/финиш равноправен; ведём в соответствующую зону без второго КПП.
    const base = (zFrom === 'guk' || zTo === 'guk') ? index.insideIds : index.outsideIds;
    const allowedBase = new Set(base);
    if (zFrom === 'gate') allowedBase.add(fromId);
    if (zTo === 'gate') allowedBase.add(toId);
    const allowed = selectableAllowedForPair(index, allowedBase, fromId, toId);
    const gateEndId = zFrom === 'gate' ? fromId : toId;
    const otherNode = zFrom === 'gate' ? toNode : fromNode;
    const prefYard = (gateEndId === 'gate:1' || gateEndId === 'gate:2')
      && endpointZone(index, otherNode) === 'guk'
      ? preferredYardForGukNode(index, otherNode)
      : null;
    path = choosePreferredInsidePath(index, fromId, toId, prefYard, allowed, preferLift, syntheticLinks);
  } else {
    const res = planBoundaryLeg(index, fromId, toId, zFrom === 'guk', preferLift, syntheticLinks, gateId);
    if (res && res.path) {
      path = res.path;
      note = res.fallbackNote || '';
    } else if (res && res.failReason) {
      failReason = res.failReason;
    }
  }
  if (!path) return { path: null, note: '', failReason };
  return { path, note, failReason: '' };
}

function explainNoPath(index, a, b) {
  const degA = (index.adj.get(a.id) || []).length;
  const degB = (index.adj.get(b.id) || []).length;
  const planReason = (node) => `${nodeName(node)} есть на плане, но проход ${node.kind === 'poi' ? 'к нему' : 'к ней'} не подтверждён.`;
  if (a.access === 'plan' && degA === 0) return planReason(a);
  if (b.access === 'plan' && degB === 0) return planReason(b);
  if (degA === 0) return `точка «${nodeName(a)}» не соединена ни с одним размеченным переходом.`;
  if (degB === 0) return `точка «${nodeName(b)}» не соединена ни с одним размеченным переходом.`;
  return 'связи между ними нет в размеченной сети (возможен разрыв между корпусами, этажами или группами данных).';
}

function isFloorOnlyNode(node) {
  return !!node && node.floorOnly === true;
}

// floorOnly вне ГУК — ориентир этажа без точной координаты: ведём до уличного ориентира корпуса b:.
function resolveFloorOnlyAnchor(index, node) {
  if (!node) return null;
  // Слой letters может явно указать anchorId (например, b:7).
  if (typeof node.anchorId === 'string' && node.anchorId.trim()) {
    const explicit = index.byId.get(node.anchorId.trim());
    if (explicit && explicit.kind === 'building' && explicit.sheet === 0) return explicit;
  }
  let bid = null;
  if (node.building !== undefined && node.building !== null && String(node.building).trim() !== '') {
    const b = Number(node.building);
    if (Number.isFinite(b)) bid = b;
  }
  if (bid == null && Number.isFinite(node.sheet) && node.sheet > 0) {
    const sb = sheetBuildingId(index, node.sheet);
    if (Number.isFinite(sb)) bid = sb;
  }
  if (bid == null) return null;
  const direct = index.byId.get(`b:${bid}`);
  if (direct && direct.kind === 'building' && direct.sheet === 0) return direct;
  for (const n of index.byId.values()) {
    if (n.kind === 'building' && n.sheet === 0 && Number(n.building) === bid) return n;
  }
  return null;
}

function floorOnlyNote(node, anchor) {
  return `«${nodeName(node)}» — ориентир этажа без точной координаты и подтверждённого входа: маршрут построен только до ориентира корпуса «${nodeName(anchor)}», не к двери аудитории.`;
}

// floorOnly внутри ГУК: не выводим на улицу через b:19, а ведём до достоверного узла
// нужного этажа своей части (лестница/лифт/вход) с честным ограничением.
const PART_GENITIVE_BY_BUILDING = {
  15: 'дворца',
  17: 'клубного корпуса',
  19: 'высотки',
  21: 'северного крыла',
  22: 'южного крыла',
};
const FLOOR_ORDINALS_RU = {
  1: 'Первый', 2: 'Второй', 3: 'Третий', 4: 'Четвёртый', 5: 'Пятый',
  6: 'Шестой', 7: 'Седьмой', 8: 'Восьмой', 9: 'Девятый', 10: 'Десятый',
  11: 'Одиннадцатый', 12: 'Двенадцатый', 13: 'Тринадцатый', 14: 'Четырнадцатый', 15: 'Пятнадцатый',
};

function floorOrdinalRu(floor) {
  const n = Number(floor);
  if (!Number.isFinite(n)) return null;
  if (n < 0) return 'Подвальный';
  return FLOOR_ORDINALS_RU[n] || `${n}-й`;
}

function gukFloorPartInfo(node) {
  if (!node) return null;
  const bid = Number(node.building);
  if (!GUK_BUILDINGS.has(bid)) return null;
  const gen = PART_GENITIVE_BY_BUILDING[bid] || 'корпуса';
  let floor = null;
  if (node.floor !== undefined && node.floor !== null && String(node.floor).trim() !== '') {
    const f = Number(node.floor);
    if (Number.isFinite(f)) floor = f;
  }
  const ord = floor != null ? floorOrdinalRu(floor) : null;
  const phrase = ord
    ? `${ord} этаж ${gen}, дальше номер уточните на месте`
    : `Ориентир этажа (${gen}), дальше номер уточните на месте`;
  return { bid, floor, gen, phrase };
}

function atlasLevelForGukFloor(index, bid, floor) {
  const b = index.atlasBuildings instanceof Map ? index.atlasBuildings.get(bid) : null;
  if (!b || !Array.isArray(b.levels)) return null;
  const target = String(floor);
  for (const lvl of b.levels) {
    if (!lvl || lvl.id == null) continue;
    if (String(lvl.label == null ? '' : lvl.label).trim() === target) return Number(lvl.id);
  }
  for (const lvl of b.levels) {
    if (!lvl || lvl.id == null) continue;
    const raw = String(lvl.label == null ? '' : lvl.label).trim();
    if (/антр/i.test(raw)) continue;
    const m = /^(-?\d+)/.exec(raw);
    if (m && Number(m[1]) === Number(floor)) return Number(lvl.id);
  }
  return null;
}

// Достоверные ориентиры листа: лестницы, лифты/холлы, входы (не комнаты и не спорные точки).
function reliableGukSheetNodes(index, sheet) {
  const list = [];
  for (const n of index.byId.values()) {
    if (n.sheet !== sheet) continue;
    if (n.uncertain === true || n.floorOnly === true) continue;
    if (n.kind === 'stairs' || n.kind === 'lift' || n.kind === 'entrance') list.push(n);
  }
  return list.sort((a, b) => String(a.id).localeCompare(String(b.id)));
}

// Кандидаты — достоверные узлы (лестница/лифт/вход) на листе нужного этажа части ГУК.
// Если на листе есть вход-шов из других частей, оставляем ближайшие к нему по листу.
function gukFloorAnchorCandidates(index, node) {
  const info = gukFloorPartInfo(node);
  if (!info || info.floor == null) return [];
  const sheet = atlasLevelForGukFloor(index, info.bid, info.floor);
  if (sheet == null) return [];
  const reliable = reliableGukSheetNodes(index, sheet).filter((n) => n.id !== node.id);
  if (!reliable.length) return [];
  const entries = new Set();
  for (const e of index.edges) {
    if (e.kind !== 'seam') continue;
    const a = index.byId.get(e.a);
    const b = index.byId.get(e.b);
    if (!a || !b) continue;
    if (a.sheet === sheet && b.sheet !== sheet) entries.add(a.id);
    if (b.sheet === sheet && a.sheet !== sheet) entries.add(b.id);
  }
  if (entries.size) {
    const dist = new Map();
    const queue = [];
    for (const id of entries) { dist.set(id, 0); queue.push(id); }
    for (let qi = 0; qi < queue.length; qi++) {
      const id = queue[qi];
      const d = dist.get(id);
      for (const rec of index.adj.get(id) || []) {
        if (rec.kind === 'gap') continue;
        const to = index.byId.get(rec.to);
        if (!to || to.sheet !== sheet) continue;
        if (to.kind === 'room' || to.uncertain === true || to.floorOnly === true) continue;
        if (dist.has(to.id)) continue;
        dist.set(to.id, d + 1);
        queue.push(to.id);
      }
    }
    let bestD = Infinity;
    for (const n of reliable) {
      const d = dist.get(n.id);
      if (d != null && d < bestD) bestD = d;
    }
    if (Number.isFinite(bestD)) {
      const filtered = reliable.filter((n) => dist.get(n.id) === bestD).map((n) => n.id).sort((a, b) => a.localeCompare(b));
      if (filtered.length) return filtered;
    }
  }
  return reliable.map((n) => n.id).sort((a, b) => a.localeCompare(b));
}

// Комната ГУК с однозначным листом/корпусом (не floorOnly, не uncertain, лист > 0).
function isGukRoomNode(index, node) {
  if (!node || node.kind !== 'room' || node.uncertain === true || isGateNode(node) || isFloorOnlyNode(node)) return false;
  const sh = Number(node.sheet);
  if (!Number.isFinite(sh) || sh <= 0) return false;
  const sb = sheetBuildingId(index, sh);
  if (!Number.isFinite(sb) || !GUK_BUILDINGS.has(sb)) return false;
  if (node.building !== undefined && node.building !== null && String(node.building).trim() !== '') {
    const own = Number(node.building);
    if (!Number.isFinite(own) || streetBuildingId(own) !== streetBuildingId(sb)) return false;
  }
  return true;
}

function roomUnverifiedHint(room) {
  const label = labelOf(room) || nodeName(room);
  return `Дальше до ${label} проход не проверен. Сверьтесь с планом.`;
}

// Компактный резерв для комнаты ГУК, если плечо вышло пустым (none) или единственным
// синтетическим gap к комнате: ведём доказанным путём до лестницы/лифта/холла ЕЁ листа,
// без линии к неподтверждённой двери, и добавляем честный текст про дальнейший проход.
function tryGukRoomLandingFallback(index, da, db, best, opts) {
  if (da.type !== 'node' || db.type !== 'node') return null;
  const nodeA = index.byId.get(da.id);
  const nodeB = index.byId.get(db.id);
  const roomA = isGukRoomNode(index, nodeA) ? nodeA : null;
  const roomB = isGukRoomNode(index, nodeB) ? nodeB : null;
  if (!roomA && !roomB) return null;
  // Для маршрута из комнаты ГУК наружу (не через ГУК/КПП) оставляем прежний честный gap:
  // резерв нужен для подходов к комнате ГУК (из ГУК/КПП/улицы) и обратных маршрутов к ГУК/КПП.
  if (roomA && !roomB && endpointZone(index, nodeB) === 'outside') return null;

  let variants = [];
  if (best) {
    const gp = pathGapCount(best.path);
    // Явные gap-рёбра и полноценные маршруты не подменяем.
    if (!(gp.gaps === 1 && gp.synthetic === 1)) return null;
    const nodes = best.path.nodes;
    const moves = best.path.moves;
    const incident = (room) => {
      if (!room) return false;
      const i = nodes.indexOf(room.id);
      if (i < 0) return false;
      if (i === 0) return !!(moves[0] && moves[0].synthetic);
      if (i === nodes.length - 1) return !!(moves[moves.length - 1] && moves[moves.length - 1].synthetic);
      return false;
    };
    const mustA = incident(roomA);
    const mustB = incident(roomB);
    if (!mustA && !mustB) return null;
    variants = [{ subA: mustA, subB: mustB }];
  } else {
    if (roomA) variants.push({ subA: true, subB: false });
    if (roomB) variants.push({ subA: false, subB: true });
    if (roomA && roomB) variants.push({ subA: true, subB: true });
  }

  for (const variant of variants) {
    const aCands = variant.subA
      ? reliableGukSheetNodes(index, roomA.sheet).map((n) => n.id)
      : [da.id];
    const bCands = variant.subB
      ? reliableGukSheetNodes(index, roomB.sheet).map((n) => n.id)
      : [db.id];
    if (!aCands.length || !bCands.length) continue;
    let pick = null;
    for (const ca of aCands) {
      for (const cb of bCands) {
        const r = findLegPath(index, ca, cb, opts);
        if (!r.path) continue;
        // Только доказанный путь до ориентира листа (без gap, явных и синтетических).
        if (pathGapCount(r.path).gaps !== 0) continue;
        const cost = r.path.cost || 0;
        if (!pick || cost < pick.cost) {
          pick = { a: ca, b: cb, path: r.path, note: r.note, cost, gaps: 0, synthetic: 0 };
        }
      }
    }
    if (!pick) continue;
    const hints = [];
    if (variant.subA && roomA) hints.push({ end: 'start', text: roomUnverifiedHint(roomA) });
    if (variant.subB && roomB) hints.push({ end: 'end', text: roomUnverifiedHint(roomB) });
    return { best: pick, hints };
  }
  return null;
}

export function planJourney(index, refs, options = {}) {
  const result = (status, steps, message) => {
    const gateIds = [];
    for (const st of steps) {
      if (st && st.kind === 'gate' && !gateIds.includes(st.from)) gateIds.push(st.from);
    }
    return { status, steps, message, gateIds };
  };
  if (!index || !(index.byId instanceof Map)) {
    return result('none', [], 'Индекс маршрутов недоступен.');
  }
  const preferLift = !!(options && options.preferLift);
  const gateId = options && typeof options.gateId === 'string' && options.gateId.trim()
    ? options.gateId.trim()
    : null;
  if (!Array.isArray(refs) || refs.length < 2) {
    return result('none', [], 'Нужно указать начальную и конечную точки (от 2 до 5).');
  }
  if (refs.length > 5) {
    return result('none', [], 'Слишком много точек маршрута: допустимо от 2 до 5 с промежуточными остановками.');
  }

  const descs = [];
  const originalIds = [];
  const floorNotes = []; // floorOnly вне ГУК
  const gukFloorPhrases = []; // floorOnly внутри ГУК
  for (const ref of refs) {
    const id = typeof ref === 'string' ? ref : (ref && typeof ref.id === 'string' ? ref.id : null);
    if (!id) return result('none', [], 'Некорректная ссылка на точку маршрута.');
    const node = index.byId.get(id);
    if (!node) {
      let hint = '';
      const tail = id.includes(':') ? id.split(':').filter(Boolean).pop() : id;
      const suggestions = searchJourney(index, tail || id, 3);
      if (suggestions.length) {
        hint = ` Возможно, вы имели в виду: ${suggestions.map((s) => `«${nodeName(s)}»`).join(', ')}.`;
      }
      return result('none', [], `Точка «${id}» не найдена в размеченной сети.${hint}`);
    }
    originalIds.push(id);
    if (isFloorOnlyNode(node)) {
      const gukInfo = gukFloorPartInfo(node);
      if (gukInfo) {
        const candidates = gukFloorAnchorCandidates(index, node);
        if (!candidates.length) {
          return result('none', [], `Маршрут к аудитории не строится: ${gukInfo.phrase}. Размеченный узел этого этажа в сети не найден; уличные обходы внутри ГУК не используются.`);
        }
        descs.push({ originalId: id, type: 'floorGuk', node, info: gukInfo, candidates, phrase: gukInfo.phrase });
        if (!gukFloorPhrases.includes(gukInfo.phrase)) gukFloorPhrases.push(gukInfo.phrase);
      } else {
        const anchor = resolveFloorOnlyAnchor(index, node);
        if (!anchor) {
          return result('none', [], `Точка «${nodeName(node)}» — ориентир этажа без точной координаты и подтверждённого входа; уличный ориентир её корпуса не найден в размеченной сети, поэтому маршрут к ней не строится.`);
        }
        const noteText = floorOnlyNote(node, anchor);
        if (!floorNotes.includes(noteText)) floorNotes.push(noteText);
        descs.push({ originalId: id, type: 'node', node: anchor, id: anchor.id });
      }
    } else {
      descs.push({ originalId: id, type: 'node', node, id });
    }
  }

  const keyOfDesc = (d) => (d.type === 'floorGuk' ? `fl:${d.originalId}` : d.id);
  const waypoints = [];
  for (const d of descs) {
    const k = keyOfDesc(d);
    if (!waypoints.length || waypoints[waypoints.length - 1]._key !== k) {
      d._key = k;
      waypoints.push(d);
    }
  }
  const gukPhraseTail = () => (gukFloorPhrases.length ? ` ${gukFloorPhrases.map((p) => `${p}.`).join(' ')}` : '');
  const floorTailAll = () => {
    const parts = [];
    if (gukFloorPhrases.length) parts.push(gukFloorPhrases.map((p) => `${p}.`).join(' '));
    for (const n of floorNotes) parts.push(n);
    return parts.length ? ` ${parts.join(' ')}` : '';
  };
  if (waypoints.length === 1) {
    const sameOriginal = originalIds.every((x) => x === originalIds[0]);
    if ((gukFloorPhrases.length || floorNotes.length) && !sameOriginal) {
      return result('none', [], `Маршрут к аудитории не строится:${floorTailAll()}`);
    }
    return result('same', [], `Начальная и конечная точки совпадают.${floorTailAll()}`);
  }

  const syntheticLinks = makeSyntheticLinks(index);
  const legs = [];
  const notes = [];
  const landingNotes = [];
  const resolved = new Map();
  // Резерв «до ориентира листа» — только для прямого маршрута без остановок/через и не для floorOnly.
  const allowLandingFallback = waypoints.length === 2 && descs.length === 2 && !descs.some((d) => d.type === 'floorGuk');
  for (let k = 0; k < waypoints.length - 1; k++) {
    const da = waypoints[k];
    const db = waypoints[k + 1];
    const aCands = da.type === 'floorGuk' ? (resolved.has(k) ? [resolved.get(k)] : da.candidates) : [da.id];
    const bCands = db.type === 'floorGuk' ? (resolved.has(k + 1) ? [resolved.get(k + 1)] : db.candidates) : [db.id];
    let best = null;
    let failReason = '';
    for (const ca of aCands) {
      for (const cb of bCands) {
        const r = findLegPath(index, ca, cb, { preferLift, syntheticLinks, gateId });
        if (r.path) {
          const cnt = pathGapCount(r.path);
          const cost = r.path.cost || 0;
          if (!best || cnt.gaps < best.gaps || (cnt.gaps === best.gaps && cost < best.cost)) {
            best = { a: ca, b: cb, path: r.path, note: r.note, gaps: cnt.gaps, cost };
          }
        } else if (r.failReason) {
          failReason = r.failReason;
        }
      }
    }
    let landingStartHints = [];
    let landingEndHints = [];
    if (allowLandingFallback) {
      const fb = tryGukRoomLandingFallback(index, da, db, best, { preferLift, syntheticLinks, gateId });
      if (fb) {
        best = fb.best;
        failReason = '';
        for (const h of fb.hints) {
          landingNotes.push(h.text);
          if (h.end === 'start') landingStartHints.push(h.text);
          else landingEndHints.push(h.text);
        }
      }
    }
    if (!best) {
      const aNode = da.type === 'floorGuk' ? da.node : index.byId.get(da.id);
      const bNode = db.type === 'floorGuk' ? db.node : index.byId.get(db.id);
      let reason = explainNoPath(index, aNode, bNode);
      const floorGukInvolved = da.type === 'floorGuk' || db.type === 'floorGuk';
      if (failReason) {
        reason += ` ${failReason}`;
      } else if (floorGukInvolved) {
        const other = da.type === 'floorGuk' ? db : da;
        const otherNode = other.type === 'floorGuk' ? null : index.byId.get(other.id);
        if (otherNode && index.hasGates && endpointZone(index, otherNode) === 'outside') {
          reason += ' Через КПП и внутри ГУК маршрут к узлу этого этажа не найден.';
        } else if (index.hasGates) {
          reason += ' Внутри комплекса ГУК маршрут к узлу этого этажа не найден; уличные обходы не используются.';
        }
      } else if (index.hasGates) {
        const za = endpointZone(index, aNode);
        const zb = endpointZone(index, bNode);
        if ((za === 'guk' && zb === 'outside') || (za === 'outside' && zb === 'guk')) {
          reason += ' Через КПП маршрут не найден.';
        } else if (za === 'guk' && zb === 'guk') {
          reason += ' Внутри ГУК путь не найден; выходить на улицу между помещениями комплекса нельзя.';
        } else if (za === 'outside' && zb === 'outside') {
          reason += ' Транзит через охраняемую территорию ГУК запрещён.';
        }
      }
      return result('none', [], `Не удалось построить участок «${nodeName(aNode)}» → «${nodeName(bNode)}»: ${reason}${floorTailAll()}`);
    }
    if (da.type === 'floorGuk') resolved.set(k, best.a);
    if (db.type === 'floorGuk') resolved.set(k + 1, best.b);
    let legSteps = buildSteps(index, best.path);
    const startPhrases = [
      ...(da.type === 'floorGuk' ? [`${da.phrase}.`] : []),
      ...landingStartHints,
    ];
    const endPhrases = [
      ...(db.type === 'floorGuk' ? [`${db.phrase}.`] : []),
      ...landingEndHints,
    ];
    if (legSteps.length) {
      if (startPhrases.length) {
        const firstSt = legSteps[0];
        legSteps[0] = sanitizeStep({ ...firstSt, detail: `${firstSt.detail} ${startPhrases.join(' ')}`.trim() });
      }
      if (endPhrases.length) {
        const idxLast = legSteps.length - 1;
        const lastSt = legSteps[idxLast];
        legSteps[idxLast] = sanitizeStep({ ...lastSt, detail: `${lastSt.detail} ${endPhrases.join(' ')}`.trim() });
      }
    }
    legs.push({ steps: legSteps, endId: best.b });
    if (best.note) notes.push(best.note);
  }

  const steps = [];
  let gaps = 0;
  for (let k = 0; k < legs.length; k++) {
    for (const st of legs[k].steps) {
      steps.push(st);
      if (st.kind === 'gap') gaps++;
    }
    if (k < legs.length - 1) {
      const stopNode = index.byId.get(legs[k].endId);
      if (stopNode) steps.push(makeStopStep(index, stopNode));
    }
  }
  const noteTail = notes.length ? ` ${notes.join(' ')}` : '';
  const floorTail = floorTailAll();
  const landingTail = landingNotes.length ? ` ${landingNotes.join(' ')}` : '';
  if (!steps.length) {
    if ((gukFloorPhrases.length || floorNotes.length) && waypoints.length > 1) {
      return result('partial', [], `Маршрут к аудитории не проверен.${floorTail}`);
    }
    // Резерв мог подставить обе разные точки к одному ориентиру листа: проверенной
    // линии между ними нет, поэтому это не «вы на месте», а непроверенный отрезок.
    if (landingNotes.length > 0) {
      return result('partial', [], `Проверенного маршрута к двери аудитории нет: проход не проверен.${landingTail}${noteTail}${floorTail}`);
    }
    return result('same', [], `Начальная и конечная точки совпадают.${noteTail}${floorTail}`);
  }
  if (gaps > 0) {
    return result('partial', steps, `Маршрут построен не полностью: неразмеченных участков — ${gaps}; он не проверен целиком.${noteTail}${landingTail}${floorTail}`);
  }
  if (landingNotes.length > 0) {
    return result('partial', steps, `Маршрут построен только до ориентира на этаже, не к двери аудитории; проход к аудитории не проверен.${landingTail}${noteTail}${floorTail}`);
  }
  if (gukFloorPhrases.length > 0) {
    const base = 'Маршрут построен только до узла этажа, не к аудитории; маршрут к аудитории не проверен.';
    const nonGukTail = floorNotes.length ? ` ${floorNotes.join(' ')}` : '';
    return result('partial', steps, `${base}${gukPhraseTail()}${noteTail}${nonGukTail}`);
  }
  if (floorNotes.length > 0) {
    return result('partial', steps, `Маршрут построен только до ориентира корпуса, не к двери аудитории; маршрут к аудитории не проверен.${noteTail}${floorTail}`);
  }
  return result('ok', steps, `Маршрут построен по размеченным переходам.${noteTail}`);
}
