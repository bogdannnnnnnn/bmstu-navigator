// Чистый модуль маршрутизации по размеченной сети навигатора (без DOM и сетевых запросов).
// Контракт: .studio/nav-ref/network.md; описание поведения и коды дефектов: docs/JOURNEY.md.
//
// Экспорт:
//   buildJourneyIndex(chunks, atlasIndex, composites) -> index
//   searchJourney(index, text, limit = 12) -> Node[]
//   planJourney(index, refs, { preferLift = false } = {}) -> { status, steps, message }
//   journeyPoint(index, node) -> { level, point }

const NODE_KINDS = new Set(['room', 'building', 'poi', 'junction', 'stairs', 'lift', 'entrance']);
const EDGE_KINDS = new Set(['walk', 'street', 'seam', 'stairs', 'lift', 'exit', 'guide', 'gap']);
const TEXT_REQUIRED = new Set(['stairs', 'lift', 'exit', 'guide']);
const SEARCHABLE_KINDS = new Set(['room', 'building', 'poi']);
const ROOM_FILLERS = new Set(['ауд', 'аудитория', 'аудитории', 'аудиторию', 'каб', 'кабинет', 'кабинеты', 'комната']);

// ГУК в атласе разрезан на три здания (Высотка 19, Северное крыло 21, Южное крыло 22),
// а на улице это один ориентир b:19 (проходная №1). Остальные здания совпадают по id.
const STREET_BUILDING_ALIAS = new Map([[19, 19], [21, 19], [22, 19]]);

const MAX_SYNTHETIC_GAPS = 2;
const GAP_COST = 90;
const TUNNEL_WAY_ID = 316603147;
const TUNNEL_TITLE = 'Подземный переход под Госпитальным переулком';
const TUNNEL_DETAIL = 'Не переходите Яузу.';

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

function processComposites(composites, defects) {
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

const GUK_GROUP = [19, 21, 22];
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
    if (node.kind !== 'building') continue;
    const bid = Number(node.building);
    if (!Number.isFinite(bid)) continue;
    const targets = new Set([bid]);
    if (bid === 19) for (const g of GUK_GROUP) targets.add(g);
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

  return {
    a,
    b,
    kind,
    text,
    back,
    via,
    doorPoint,
    doorRoomId,
    wayIds: [...wayIds],
    chunk: chunkIndex,
  };
}

export function buildJourneyIndex(chunks, atlasIndex, composites) {
  const defects = [];

  const { bySheet: compositesBySheet, byId: compositeDocs } = processComposites(composites, defects);
  const { sheetInfo, buildings: atlasBuildings } = processAtlas(atlasIndex, defects);

  const byId = new Map();
  const adj = new Map();
  const nodeChunk = new Map();
  const chunkNodes = new Map();
  const nodeWayIds = new Map();
  const taggedWayIds = new Set();
  const rawEdges = [];

  const list = Array.isArray(chunks) ? chunks : [];
  if (!Array.isArray(chunks)) {
    addDefect(defects, 'chunks-invalid', 'chunks не массив: доступных групп данных нет.');
  }

  for (let ci = 0; ci < list.length; ci++) {
    const chunk = list[ci];
    if (!chunk || typeof chunk !== 'object') {
      addDefect(defects, 'missing-chunk', `Группа данных №${ci} недоступна или пуста.`, { chunk: ci });
      continue;
    }
    let rawNodes = [];
    if (Array.isArray(chunk.nodes)) rawNodes = chunk.nodes;
    else addDefect(defects, 'bad-chunk-nodes', `В группе №${ci} отсутствует массив nodes.`, { chunk: ci });

    const own = [];
    for (const raw of rawNodes) {
      const node = normalizeNode(raw, ci, defects);
      if (!node) continue;
      if (byId.has(node.id)) {
        addDefect(defects, 'duplicate-node', `Узел ${node.id} повторяется; оставлена первая версия.`, { id: node.id, chunk: ci });
        continue;
      }
      byId.set(node.id, node);
      adj.set(node.id, []);
      nodeChunk.set(node.id, ci);
      own.push(node);
      const nWays = new Set();
      collectWayIds(raw, nWays);
      if (nWays.size) {
        nodeWayIds.set(node.id, [...nWays]);
        for (const w of nWays) taggedWayIds.add(w);
      }
    }
    chunkNodes.set(ci, own);

    if (Array.isArray(chunk.edges)) {
      for (const edge of chunk.edges) rawEdges.push({ edge, ci });
    } else {
      addDefect(defects, 'bad-chunk-edges', `В группе №${ci} отсутствует массив edges.`, { chunk: ci });
    }
  }

  const edges = [];
  for (const { edge: raw, ci } of rawEdges) {
    const edge = normalizeEdge(raw, ci, byId, compositesBySheet, defects);
    if (!edge) continue;
    edges.push(edge);
    for (const w of edge.wayIds) taggedWayIds.add(w);
    const na = byId.get(edge.a);
    const nb = byId.get(edge.b);
    const length = edge.kind === 'street'
      ? polylineLength([na.point, ...edge.via, nb.point])
      : 0;
    adj.get(edge.a).push({ to: edge.b, kind: edge.kind, edge, dir: 1, length });
    adj.get(edge.b).push({ to: edge.a, kind: edge.kind, edge, dir: -1, length });
  }

  const { terms: buildingTerms, termsById: buildingTermsById } = buildBuildingTerms(atlasBuildings, byId);

  return {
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
  };
}

/* -------------------------------------------------------------------------- */
/* Координаты отображения (склейки)                                            */
/* -------------------------------------------------------------------------- */

function transformPoint(index, sheet, point) {
  if (sheet === 0) return { level: 0, point: [point[0], point[1]] };
  const info = index && index.composites instanceof Map ? index.composites.get(sheet) : null;
  if (!info) return { level: sheet, point: [point[0], point[1]] };
  return {
    level: info.compositeId,
    point: [
      round2(info.offset[0] + point[0] * info.scale),
      round2(info.offset[1] + point[1] * info.scale),
    ],
  };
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
  const aliases = Array.isArray(node.aliases) ? node.aliases : [];
  const fields = [];
  if (label) fields.push({ text: label, norm: normText(label), isLabel: true });
  for (const alias of aliases) {
    const norm = normText(alias);
    if (norm) fields.push({ text: alias, norm, isLabel: false });
  }
  return { label, aliases, fields };
}

function nodeSearchFields(index, node) {
  const base = ownNodeSearchFields(node);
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

function makeSearchResult(index, node, best) {
  const label = typeof node.label === 'string' ? node.label.trim() : '';
  const aliases = Array.isArray(node.aliases) ? node.aliases : [];
  const kindWeight = node.kind === 'room' ? 0 : node.kind === 'building' ? 1 : 2;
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
    if (!SEARCHABLE_KINDS.has(node.kind)) continue;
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

export function searchJourney(index, text, limit = 12) {
  if (!index || !(index.byId instanceof Map)) return [];
  const limNum = Number(limit);
  const lim = Number.isFinite(limNum) ? Math.max(0, Math.floor(limNum)) : 12;
  if (lim === 0) return [];
  const q = normText(text);
  if (!q) return [];
  const qTokens = q.split(' ').filter(Boolean);

  const split = findBuildingSplit(index, qTokens);
  if (split) return searchCombined(index, split, lim);

  const results = [];
  for (const node of index.byId.values()) {
    if (!SEARCHABLE_KINDS.has(node.kind)) continue;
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
  if (kind === 'street') {
    // Улица: длина полилинии в метрах (масштаб 1 метр ≈ 1/100 условной единицы),
    // чтобы выбирался реальный кратчайший переход (в т.ч. тоннель), а не путь по числу рёбер.
    if (move && Number.isFinite(move.length) && move.length > 0) return 0.01 + move.length / 100;
    return 1;
  }
  switch (kind) {
    case 'walk':
    case 'seam':
      return 1;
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

function searchPath(index, startId, goalId, opts = {}) {
  const preferLift = !!opts.preferLift;
  const allowExplicitGap = opts.allowExplicitGap !== false;
  const syntheticLinks = opts.syntheticLinks || null;
  const maxSynthetic = opts.maxSynthetic == null ? MAX_SYNTHETIC_GAPS : opts.maxSynthetic;
  const useSyn = !!syntheticLinks;
  const keyOf = (id, used) => (useSyn ? `${id}\u0000${used}` : id);

  const dist = new Map();
  const prev = new Map();
  let seq = 0;
  const heap = new MinHeap((x, y) => (x.cost - y.cost) || (x.seq - y.seq));
  const startKey = keyOf(startId, 0);
  dist.set(startKey, 0);
  heap.push({ key: startKey, id: startId, used: 0, cost: 0, seq: seq++ });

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
      return { nodes, moves };
    }
    const node = index.byId.get(cur.id);
    if (!node) continue;
    if (cur.id !== startId && cur.id !== goalId && isTerminalNode(node)) continue;

    const relax = (toId, kind, move, nextUsed) => {
      if (!index.byId.has(toId)) return;
      const nk = keyOf(toId, nextUsed);
      const nc = cur.cost + edgeCost(kind, preferLift, move);
      const old = dist.get(nk);
      if (old === undefined || nc < old) {
        dist.set(nk, nc);
        prev.set(nk, { prevKey: cur.key, move });
        heap.push({ key: nk, id: toId, used: nextUsed, cost: nc, seq: seq++ });
      }
    };

    const list = index.adj.get(cur.id) || [];
    for (const rec of list) {
      if (rec.kind === 'gap' && !allowExplicitGap) continue;
      relax(rec.to, rec.kind, rec, cur.used);
    }
    if (useSyn && cur.used < maxSynthetic) {
      const links = syntheticLinks.get(cur.id) || [];
      for (const link of links) {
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
  for (const n of index.byId.values()) {
    if (n.kind === 'building' && n.sheet === 0) {
      const sid = unambiguousStreetBuildingId(index, n);
      if (sid != null) buildings.push({ node: n, sid });
    } else if (n.kind === 'entrance' && n.sheet !== 0) {
      const sid = unambiguousStreetBuildingId(index, n);
      if (sid != null) entrances.push({ node: n, sid });
    }
  }

  for (const node of index.byId.values()) {
    if (node.sheet === 0) continue;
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
    }
    if (node.kind === 'entrance') {
      for (const b of buildings) {
        if (b.sid === sid) linkBoth(node.id, b.node.id, 'entrance-building');
      }
    }
  }
  return links;
}

function labelOf(node) {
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

function floorRangePhrase(fromFloor, toFloor) {
  if (fromFloor != null && toFloor != null) {
    if (fromFloor < 0 && toFloor >= 0) return `из подвала на ${toFloor} этаж`;
    if (fromFloor >= 0 && toFloor < 0) return `с ${fromFloor} этажа в подвал`;
    if (fromFloor < 0 && toFloor < 0) return 'в подвале';
    return `с ${fromFloor} на ${toFloor} этаж`;
  }
  if (fromFloor != null) return `с ${fromFloor} этажа`;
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

function makeCompressedVerticalStep(index, chainMoves, chainNodes, kind) {
  const firstNode = chainNodes[0];
  const lastNode = chainNodes[chainNodes.length - 1];
  const firstText = directionText(chainMoves[0]);
  const lastText = directionText(chainMoves[chainMoves.length - 1]);
  const firstParsed = parseFloorRange(firstText);
  const lastParsed = parseFloorRange(lastText);
  const fromFloor = floorOfNode(index, firstNode) ?? firstParsed.from;
  const toFloor = floorOfNode(index, lastNode) ?? lastParsed.to;
  const title = compressVerticalTitle(firstText, kind, fromFloor, toFloor, firstNode, lastNode);
  const arrival = journeyPoint(index, lastNode);
  return {
    kind,
    title,
    detail: pairText(firstNode, lastNode),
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

function walkStepText(fromNode, toNode) {
  const fromLabel = labelOf(fromNode);
  const toLabel = labelOf(toNode);
  if (fromNode.kind === 'room' && fromLabel) {
    return {
      title: `Выйдите из «${fromLabel}»`,
      detail: toLabel ? `и пройдите к «${toLabel}»` : 'и пройдите дальше по коридору',
    };
  }
  return {
    title: 'Пройдите по коридору',
    detail: toLabel ? `к «${toLabel}»` : 'до следующего ориентира',
  };
}

function streetStepText(fromNode, toNode, useTunnel) {
  if (useTunnel) {
    return { title: TUNNEL_TITLE, detail: TUNNEL_DETAIL };
  }
  const a = labelOf(fromNode);
  const b = labelOf(toNode);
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

function buildSteps(index, path) {
  const { nodes: nodeIds, moves } = path;
  const steps = [];
  let i = 0;
  while (i < moves.length) {
    const move = moves[i];
    if (move.kind === 'walk' || move.kind === 'seam') {
      const startNode = index.byId.get(nodeIds[i]);
      const startDisplay = moveEndpointDisplay(index, moves[i], startNode);
      const level = startDisplay.level;
      const points = [];
      pushPoint(points, startDisplay.point);
      let j = i;
      let endNode = startNode;
      while (j < moves.length) {
        const mv = moves[j];
        if (mv.kind !== 'walk' && mv.kind !== 'seam') break;
        const fromNode = index.byId.get(nodeIds[j]);
        const toNode = index.byId.get(nodeIds[j + 1]);
        const toDisplay = moveEndpointDisplay(index, mv, toNode);
        if (toDisplay.level !== level) break;
        if (mv.edge && Array.isArray(mv.edge.via) && mv.edge.via.length) {
          const via = mv.dir === -1 ? [...mv.edge.via].reverse() : mv.edge.via;
          for (const p of via) {
            const tp = transformPoint(index, fromNode.sheet, p);
            if (tp.level === level) pushPoint(points, tp.point);
          }
        }
        pushPoint(points, toDisplay.point);
        endNode = toNode;
        j++;
      }
      if (j === i) {
        // На всякий случай: не должно случаться после валидации, но не зацикливаемся.
        const toNode = index.byId.get(nodeIds[i + 1]);
        const d = moveEndpointDisplay(index, moves[i], toNode);
        pushPoint(points, d.point);
        endNode = toNode;
        j = i + 1;
      }
      const { title, detail } = walkStepText(startNode, endNode);
      steps.push({
        kind: 'walk',
        title,
        detail,
        level,
        points,
        from: startNode.id,
        to: endNode.id,
      });
      i = j;
    } else if (move.kind === 'street') {
      const startNode = index.byId.get(nodeIds[i]);
      const points = [];
      pushPoint(points, journeyPoint(index, startNode).point);
      let j = i;
      let endNode = startNode;
      while (j < moves.length && moves[j].kind === 'street') {
        const mv = moves[j];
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
      const useTunnel = streetGroupUsesTunnel(index, moves, nodeIds, i, j);
      const { title, detail } = streetStepText(startNode, endNode, useTunnel);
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
      const chainSuffix = verticalSuffix(startNode);
      const chainBuilding = buildingKeyOfNode(index, startNode);
      const canChain = !!chainSuffix
        && verticalSuffix(firstToNode) === chainSuffix
        && buildingKeyOfNode(index, firstToNode) === chainBuilding;
      const chainMoves = [move];
      const chainNodes = [startNode, firstToNode];
      let j = i + 1;
      if (canChain) {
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
  return steps;
}

function makeStopStep(index, node) {
  const p = journeyPoint(index, node);
  return {
    kind: 'stop',
    title: `Остановка: «${nodeName(node)}»`,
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

function planLeg(index, fromId, toId, preferLift, syntheticLinks) {
  let path = searchPath(index, fromId, toId, { preferLift, allowExplicitGap: false, syntheticLinks: null });
  if (!path) {
    path = searchPath(index, fromId, toId, { preferLift, allowExplicitGap: true, syntheticLinks: null });
  }
  if (!path && syntheticLinks && !sameBuildingPointPair(index, fromId, toId)) {
    const candidate = searchPath(index, fromId, toId, {
      preferLift,
      allowExplicitGap: true,
      syntheticLinks,
      maxSynthetic: MAX_SYNTHETIC_GAPS,
    });
    // Два пустых синтетических gap подряд через один и тот же якорь не предлагаем.
    if (candidate && !hasAdjacentSyntheticGaps(candidate)) path = candidate;
  }
  if (!path) return null;
  return buildSteps(index, path);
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

export function planJourney(index, refs, options = {}) {
  const result = (status, steps, message) => ({ status, steps, message });
  if (!index || !(index.byId instanceof Map)) {
    return result('none', [], 'Индекс маршрутов недоступен.');
  }
  const preferLift = !!(options && options.preferLift);
  if (!Array.isArray(refs) || refs.length < 2) {
    return result('none', [], 'Нужно указать начальную и конечную точки (от 2 до 5).');
  }
  if (refs.length > 5) {
    return result('none', [], 'Слишком много точек маршрута: допустимо от 2 до 5 с промежуточными остановками.');
  }

  const ids = [];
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
    ids.push(id);
  }

  const waypoints = [];
  for (const id of ids) {
    if (!waypoints.length || waypoints[waypoints.length - 1] !== id) waypoints.push(id);
  }
  if (waypoints.length === 1) {
    return result('same', [], 'Начальная и конечная точки совпадают.');
  }

  const syntheticLinks = makeSyntheticLinks(index);
  const legs = [];
  for (let k = 0; k < waypoints.length - 1; k++) {
    const a = waypoints[k];
    const b = waypoints[k + 1];
    const steps = planLeg(index, a, b, preferLift, syntheticLinks);
    if (!steps) {
      const na = index.byId.get(a);
      const nb = index.byId.get(b);
      const reason = explainNoPath(index, na, nb);
      return result('none', [], `Не удалось построить участок «${nodeName(na)}» → «${nodeName(nb)}»: ${reason}`);
    }
    legs.push(steps);
  }

  const steps = [];
  let gaps = 0;
  for (let k = 0; k < legs.length; k++) {
    for (const st of legs[k]) {
      steps.push(st);
      if (st.kind === 'gap') gaps++;
    }
    if (k < legs.length - 1) {
      steps.push(makeStopStep(index, index.byId.get(waypoints[k + 1])));
    }
  }
  if (!steps.length) return result('same', [], 'Начальная и конечная точки совпадают.');
  if (gaps > 0) {
    return result('partial', steps, `Маршрут построен не полностью: неразмеченных участков — ${gaps}; он не проверен целиком.`);
  }
  return result('ok', steps, 'Маршрут построен по размеченным переходам.');
}
