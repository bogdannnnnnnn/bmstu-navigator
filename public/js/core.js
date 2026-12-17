// Ядро навигатора: нормализация, расшифровка номеров, поиск, маршрутизация,
// указания шагов, сериализация состояния. Без DOM и без сети — тестируется в Node.

export const ACCURACY_LEVELS = ['схема', 'схема (силуэт)', 'схема (ИУ3)', 'привязка'];
export const CANONICAL = { from: 'r:420', to: 'r:427ю' };

/* ------------------------------------------------------------------ */
/* Текст                                                               */
/* ------------------------------------------------------------------ */

export function normText(s) {
  return String(s == null ? '' : s)
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[–—−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normCompact(s) {
  return normText(s).replace(/[\s\-.()«»"'`]/g, '');
}

/** Очистка поискового запроса: регистр, пробелы, «ауд./аудитория/каб.», ё→е. */
export function cleanQuery(q) {
  let t = normText(q);
  t = t.replace(/^(аудитория|аудитор\.|ауд\.?|кабинет|каб\.?|комната|комн\.?|ауд|каб)\s+/g, '');
  return t.trim();
}

/** Вариант запроса, похожий на номер аудитории (для строгого сопоставления). */
export function roomLike(q) {
  const t = cleanQuery(q).replace(/\s+/g, '').replace(/\./g, '');
  if (!t) return null;
  const up = t.toUpperCase().replace(/K/g, 'К').replace(/X/g, 'Х');
  const m = up.match(/^(КХ|К)?(\d{3,4})([А-ЯЁA-Z0-9]{0,3})$/);
  if (!m) return null;
  return { prefix: m[1] || null, digits: m[2], suffixRaw: normalizeSuffix(m[3] || '') };
}

/** Кириллические В/С в суффиксах B2/C1 → латиница; регистр → верхний. */
export function normalizeSuffix(suf) {
  let s = String(suf || '').toUpperCase();
  if (/^[ВС]\d$/.test(s)) s = s.replace('В', 'B').replace('С', 'C');
  return s;
}

function capitalize(s) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/* ------------------------------------------------------------------ */
/* Расшифровка номера по правилам МГТУ                                 */
/* ------------------------------------------------------------------ */

const FLOOR_WORD = ['этаж', 'этажа', 'этажей'];

export function pluralFloor(n) {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return FLOOR_WORD[2];
  if (b === 1) return FLOOR_WORD[0];
  if (b >= 2 && b <= 4) return FLOOR_WORD[1];
  return FLOOR_WORD[2];
}

/**
 * Расшифровать номер аудитории, для которого нет плана этажа.
 * Возвращает null, если строка не похожа на номер аудитории.
 */
export function decodeRoomNumber(raw, directory) {
  const rl = roomLike(raw);
  if (!rl) return null;
  const digits = rl.digits;
  const floor = digits.length === 4 ? parseInt(digits.slice(0, 2), 10) : parseInt(digits[0], 10);
  const ordinal = parseInt(digits.slice(-2), 10);
  const suffix = rl.suffixRaw || null;
  const prefix = rl.prefix || null;
  if (!Number.isFinite(floor) || floor < 1 || floor > 15 || !Number.isFinite(ordinal) || ordinal < 1) {
    return { kind: 'invalid', raw: String(raw), text: 'Не удалось разобрать номер', detail: 'Проверьте номер аудитории' };
  }
  const prefixCodes = (directory && directory.prefixCodes) || [];
  const suffixCodes = (directory && directory.suffixCodes) || [];
  const knownNotes = (directory && directory.knownNotes) || {};

  const prefixInfo = prefix ? prefixCodes.find((c) => c.code === prefix) : null;
  const suffixInfo = suffix ? suffixCodes.find((c) => c.code === suffix) : null;

  let building = null;
  let buildingShort = null;
  let wingKind = 'unknown';
  let suffixNote = null;

  if (prefix) {
    if (prefixInfo) {
      building = prefixInfo.name;
      buildingShort = prefixInfo.short;
      wingKind = 'other';
    } else {
      building = 'Корпус не определён';
      wingKind = 'unknown';
    }
    if (suffix) suffixNote = 'Буква в конце номера при букве корпуса в начале не учитывается.';
  } else if (suffix) {
    if (suffixInfo) {
      building = suffixInfo.name;
      buildingShort = suffixInfo.short;
      if (suffix === 'Ю') wingKind = 'guk-south';
      else if (['Т', 'Л', 'Х', 'К', 'М', 'Э', 'МТ', 'БМ', 'КК'].includes(suffix)) wingKind = 'other';
      else wingKind = 'other';
    } else {
      building = `Корпус с буквой «${suffix}» не найден в официальном списке`;
      buildingShort = `корпус «${suffix}»`;
      wingKind = 'unknown';
      suffixNote = 'Проверьте букву корпуса: в официальном списке такого обозначения нет.';
    }
  } else {
    building = 'Главный корпус (Северное крыло или центральная часть)';
    buildingShort = 'ГУК · Северное крыло / центр';
    wingKind = 'guk-central';
  }

  const suffixDisplay = suffix ? (/^[A-Z]\d$/.test(suffix) ? suffix : suffix.toLowerCase()) : '';
  const code = `${prefix || ''}${digits}${suffixDisplay}`;
  const note = knownNotes[code.toUpperCase()] || knownNotes[code] || null;
  const parts = [`${floor} этаж`];
  if (buildingShort) parts.push(buildingShort);
  parts.push(`ауд. ${digits.slice(-2)}`);
  return {
    kind: 'decoded',
    raw: String(raw).trim(),
    code,
    floor,
    ordinal,
    prefix,
    suffix,
    building,
    buildingShort,
    wingKind,
    title: `Аудитория ${code}`,
    label: `По номеру ${code} нет плана этажа`,
    detail: parts.join(' · '),
    note: note ? note.text : null,
    extra: suffixNote,
    routable: false,
  };
}

/* ------------------------------------------------------------------ */
/* RoomLite и поиск                                                    */
/* ------------------------------------------------------------------ */

export function roomLite(room) {
  return {
    id: room.id,
    floor: String(room.floor),
    number: room.number || null,
    title: room.title,
    short: room.short || room.number || room.title,
    dept: room.dept || null,
    wing: room.wing || null,
    kind: room.kind || 'room',
    node: room.node || null,
    routable: !!room.routable,
    entry: room.entry || null,
    label: room.label || null,
    note: room.note || null,
    accuracy: room.accuracy || null,
    provenance: room.provenance || null,
    aliases: room.aliases || [],
    isPlace: room.isPlace || false,
  };
}

export function allEntries(plan) {
  const rooms = (plan.rooms || []).map((r) => ({ ...r, isPlace: false }));
  const places = (plan.places || []).map((p) => ({ ...p, isPlace: true, kind: p.kind || 'place' }));
  return [...rooms, ...places];
}

export function entryById(plan, id) {
  const e = allEntries(plan).find((x) => x.id === id);
  return e ? roomLite(e) : null;
}

function entryHaystack(e, directory) {
  const parts = [
    e.number || '', e.title || '', e.short || '', e.dept || '', e.id || '',
    `этаж ${e.floor}`, `${e.floor} этаж`,
    e.wing === 'north' ? 'северное крыло' : e.wing === 'south' ? 'южное крыло' : e.wing === 'central' ? 'центральный корпус' : '',
  ];
  if (e.aliases) parts.push(...e.aliases);
  const extra = (directory && directory.extraAliases) || [];
  for (const a of extra) {
    const targets = Array.isArray(a.to) ? a.to : [a.to];
    if (targets.includes(e.id)) parts.push(...(a.q || []));
  }
  return parts.join(' | ');
}

/**
 * Поиск по аудиториям, местам и ориентирам.
 * Возвращает { entries: [{entry, score}], decoded: decodeInfo|null }.
 * Для «номерных» запросов (420, 427ю, 501ю, 1015л, 404) — только точное совпадение
 * с записью плана; иначе отдельная расшифровка «нет плана этажа».
 */
export function searchEntries(query, plan, directory, opts = {}) {
  const limit = opts.limit || 8;
  const raw = cleanQuery(query);
  if (!raw) return { entries: [], decoded: null };
  const q = normText(raw);
  const qc = normCompact(raw);
  const entries = allEntries(plan);

  // 1) номерной запрос?
  const rl = roomLike(raw);
  if (rl) {
    const codeUp = `${rl.prefix || ''}${rl.digits}${rl.suffixRaw || ''}`;
    const exact = entries.filter((e) => e.number && normCompact(e.number) === normCompact(codeUp));
    const decoded = exact.length ? null : decodeRoomNumber(raw, directory);
    return { entries: exact.slice(0, limit).map((e) => ({ entry: roomLite(e), score: 100 })), decoded };
  }

  // 2) текстовый запрос
  const scored = [];
  for (const e of entries) {
    const lite = roomLite(e);
    const title = normText(`${e.short || ''} ${e.title || ''} ${e.number || ''}`);
    const titleC = normCompact(title);
    const dept = normText(e.dept || '');
    const hay = normText(entryHaystack(e, directory));
    const hayC = normCompact(hay);
    let score = 0;
    if (title === q || titleC === qc) score = 100;
    else if (title.startsWith(q) || titleC.startsWith(qc)) score = 82;
    else if (hayC.startsWith(qc)) score = 74;
    else if (new RegExp(`(^|[\\s|,·-])${escapeRe(q)}`).test(hay)) score = 66;
    else if (hay.includes(q) || hayC.includes(qc)) score = 48;
    if (!score) continue;
    if (dept && (dept === q || dept.startsWith(q))) score += 8;
    if (lite.routable) score += 3;
    scored.push({ entry: lite, score });
  }
  scored.sort((a, b) => b.score - a.score || Number(a.entry.floor) - Number(b.entry.floor) ||
    String(a.entry.short).localeCompare(String(b.entry.short), 'ru'));
  return { entries: scored.slice(0, limit), decoded: null };
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Разбор ссылки из URL/поля ввода: id, номер, короткое имя или алиас.
 * → { entry } | { decoded } | null
 */
export function resolveRef(ref, plan, directory) {
  if (ref == null) return null;
  const s = String(ref).trim();
  if (!s) return null;
  const entries = allEntries(plan);
  let e = entries.find((x) => x.id === s);
  if (e) return { entry: roomLite(e) };
  const qc = normCompact(cleanQuery(s));
  if (!qc) return null;
  e = entries.find((x) => (x.number && normCompact(x.number) === qc) || normCompact(x.short) === qc);
  if (e) return { entry: roomLite(e) };
  const extra = (directory && directory.extraAliases) || [];
  for (const a of extra) {
    if ((a.q || []).some((q) => normCompact(q) === qc)) {
      const first = Array.isArray(a.to) ? a.to[0] : a.to;
      e = entries.find((x) => x.id === first);
      if (e) return { entry: roomLite(e) };
    }
  }
  // алиас из самой записи
  e = entries.find((x) => (x.aliases || []).some((al) => normCompact(al) === qc));
  if (e) return { entry: roomLite(e) };
  // номер без плана → расшифровка
  const dec = decodeRoomNumber(s, directory);
  if (dec && dec.kind === 'decoded') return { decoded: dec };
  return null;
}

export function refForEntry(entry) {
  if (!entry) return '';
  if (entry.number) return entry.number;
  return entry.id;
}

/* ------------------------------------------------------------------ */
/* Маршрутизация                                                       */
/* ------------------------------------------------------------------ */

function nodeMap(plan) {
  const m = new Map();
  for (const n of plan.graph.nodes) m.set(n.id, n);
  return m;
}

function edgeMap(plan) {
  const m = new Map();
  for (const e of plan.graph.edges) m.set(e.id, e);
  return m;
}

/** Кратчайший путь по графу (Дейкстра). → [{edge, dir, from, to}] | null */
export function shortestPath(plan, fromNode, toNode) {
  const nodes = nodeMap(plan);
  if (!nodes.has(fromNode) || !nodes.has(toNode)) return null;
  if (fromNode === toNode) return [];
  const adj = new Map();
  for (const e of plan.graph.edges) {
    if (!nodes.has(e.from) || !nodes.has(e.to)) continue;
    if (!adj.has(e.from)) adj.set(e.from, []);
    if (!adj.has(e.to)) adj.set(e.to, []);
    adj.get(e.from).push({ edge: e, to: e.to, dir: 'fwd' });
    adj.get(e.to).push({ edge: e, to: e.from, dir: 'rev' });
  }
  const dist = new Map();
  const prev = new Map();
  const done = new Set();
  dist.set(fromNode, 0);
  const order = plan.graph.edges.map((e) => e.id);
  const idx = new Map(order.map((id, i) => [id, i]));
  while (true) {
    let cur = null;
    let best = Infinity;
    for (const [id, d] of dist) {
      if (done.has(id)) continue;
      if (d < best - 1e-9) { best = d; cur = id; }
    }
    if (cur == null) break;
    if (cur === toNode) break;
    done.add(cur);
    const list = (adj.get(cur) || []).slice().sort((a, b) => (idx.get(a.edge.id) - idx.get(b.edge.id)));
    for (const { edge, to, dir } of list) {
      const nd = best + edge.weight;
      if (nd < (dist.get(to) ?? Infinity) - 1e-9) {
        dist.set(to, nd);
        prev.set(to, { from: cur, edge, dir });
      }
    }
  }
  if (!prev.has(toNode)) return null;
  const path = [];
  let cur = toNode;
  while (cur !== fromNode) {
    const p = prev.get(cur);
    path.push({ edge: p.edge, dir: p.dir, from: p.from, to: cur });
    cur = p.from;
  }
  path.reverse();
  return path;
}

function edgePoints(edge, dir, fromNode, toNode) {
  const g = edge.geom || { type: 'line' };
  if (g.type === 'arc') {
    const a0 = dir === 'fwd' ? g.a0 : g.a1;
    const a1 = dir === 'fwd' ? g.a1 : g.a0;
    const span = Math.abs(a1 - a0);
    const n = Math.max(3, Math.ceil(span / 5));
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const a = a0 + ((a1 - a0) * i) / n;
      const r = (a * Math.PI) / 180;
      pts.push([g.center[0] + g.r * Math.cos(r), g.center[1] - g.r * Math.sin(r)]);
    }
    return pts;
  }
  return [[fromNode.x, fromNode.y], [toNode.x, toNode.y]];
}

function bboxOf(points) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of points) {
    if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y;
  }
  if (!Number.isFinite(x0)) return null;
  return { x0, y0, x1, y1 };
}

function unionBox(a, b) {
  if (!a) return b ? { ...b } : null;
  if (!b) return { ...a };
  return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
}

function padBox(box, pad, minSize = 0) {
  if (!box) return null;
  let { x0, y0, x1, y1 } = box;
  x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const w = Math.max(x1 - x0, minSize), h = Math.max(y1 - y0, minSize);
  return { x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2 };
}

/** «к аудитории 427ю» / «к кафедре ИУ3» / «к ориентиру «Красная площадь»» — без обещания двери. */
function enterPhrase(rm) {
  if (rm.kind === 'room') return `к аудитории ${rm.short || rm.number || rm.title}`;
  if (rm.kind === 'dept') return `к кафедре ${rm.short || rm.title}`;
  return `к ориентиру «${rm.title}»`;
}
/** «От аудитории 420» / «От кафедры ИУ3» / «От ориентира «…»» */
function exitPhrase(rm) {
  if (rm.kind === 'room') return `От аудитории ${rm.short || rm.number || rm.title}`;
  if (rm.kind === 'dept') return `От кафедры ${rm.short || rm.title}`;
  return `От ориентира «${rm.title}»`;
}

export function formatVia(shorts) {
  if (!shorts || !shorts.length) return '';
  const parsed = shorts.map((s) => {
    const m = String(s).match(/^(\d+)(.*)$/);
    return m ? { num: parseInt(m[1], 10), suf: m[2] || '', raw: String(s) } : null;
  });
  if (parsed.every(Boolean) && parsed.length >= 3) {
    const suf = parsed[0].suf;
    const step = parsed[1].num - parsed[0].num;
    if ((step === 2 || step === -2) && parsed.every((p, i) => p.suf === suf && (i === 0 || p.num - parsed[i - 1].num === step))) {
      return `${parsed[0].raw}–${parsed[parsed.length - 1].raw}`;
    }
  }
  return shorts.join(', ');
}

/**
 * Построить маршрут между записями.
 * Возвращает Route ({ok:true,...}) либо {ok:false, reason, message}.
 */
export function buildRoute(plan, origin, dest, opts = {}) {
  if (!origin || !dest) return { ok: false, reason: 'incomplete', message: 'Выберите начало и конец маршрута' };
  if (origin.id === dest.id) return { ok: false, reason: 'same', message: 'Начало и конец совпадают' };
  const fail = (reason, message) => ({ ok: false, reason, message, from: origin, to: dest });
  if (!origin.routable || !origin.node) {
    return fail('unroutable', `Маршрут не построен: для «${origin.short}» вход не подтверждён открытой схемой`);
  }
  if (!dest.routable || !dest.node) {
    return fail('unroutable', `Маршрут не построен: для «${dest.short}» вход не подтверждён открытой схемой`);
  }
  const nodes = nodeMap(plan);
  const edges = edgeMap(plan);
  const path = shortestPath(plan, origin.node, dest.node);
  if (!path) return fail('no-path', 'Маршрут не найден в подключённом графе');

  // --- сегменты по этажам ---
  const segments = [];
  let curFloor = null;
  let curPts = null;
  const pushPt = (floor, pt) => {
    const f = String(floor);
    if (f !== curFloor) {
      curFloor = f; curPts = [pt]; segments.push({ floor: f, points: curPts });
    } else {
      const last = curPts[curPts.length - 1];
      if (!last || Math.hypot(last[0] - pt[0], last[1] - pt[1]) > 0.01) curPts.push(pt);
    }
  };
  const itemPts = []; // точки каждого ребра пути (для шагов)
  for (const it of path) {
    const e = it.edge;
    if (e.kind === 'stairs') { itemPts.push([]); continue; }
    const fromN = nodes.get(it.from), toN = nodes.get(it.to);
    const pts = edgePoints(e, it.dir, fromN, toN).map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]);
    itemPts.push(pts);
    for (const p of pts) pushPt(e.floor, p);
  }
  // если маршрут состоит только из вертикальных рёбер (не бывает в наших данных) — не падаем
  const allPts = segments.flatMap((s) => s.points);
  if (!allPts.length) return fail('no-path', 'Маршрут не найден');

  const steps = buildSteps(plan, path, itemPts, origin, dest, segments);
  const floors = [];
  for (const s of segments) if (!floors.includes(s.floor)) floors.push(s.floor);
  for (const st of steps) for (const f of st.floors) if (!floors.includes(f)) floors.push(f);
  floors.sort((a, b) => Number(a) - Number(b));

  const route = {
    ok: true,
    from: origin,
    to: dest,
    fromFloor: String(origin.floor),
    toFloor: String(dest.floor),
    floors,
    multiFloor: floors.length > 1,
    segments,
    steps,
    bounds: padBox(bboxOf(allPts), 26),
    order: path.map((p) => p.edge.id),
    length: path.reduce((s, p) => s + p.edge.weight, 0),
  };
  route.overlap = computeOverlap(plan, origin, dest, path);
  return route;
}

function corridorRoomMap(plan) {
  const m = new Map();
  const nodeById = nodeMap(plan);
  const roomByRoomNode = new Map();
  for (const r of plan.rooms || []) if (r.node) roomByRoomNode.set(r.node, r);
  for (const e of plan.graph.edges || []) {
    if (e.kind !== 'door') continue;
    const a = nodeById.get(e.from), b = nodeById.get(e.to);
    if (!a || !b) continue;
    if (a.kind === 'room' && b.kind !== 'room') m.set(b.id, roomByRoomNode.get(a.id));
    if (b.kind === 'room' && a.kind !== 'room') m.set(a.id, roomByRoomNode.get(b.id));
  }
  return m;
}

function buildSteps(plan, path, itemPts, origin, dest, segments) {
  const nodes = nodeMap(plan);
  const legs = new Map((plan.legs || []).map((l) => [l.id, l]));
  const roomByNode = new Map();
  for (const r of plan.rooms || []) if (r.node) roomByNode.set(r.node, r);
  for (const p of plan.places || []) if (p.node) roomByNode.set(p.node, p);
  const roomByCorridor = corridorRoomMap(plan);

  // двери в начале/конце
  let items = path.map((it, i) => ({ ...it, pts: itemPts[i] }));
  let exitRoom = null, enterRoom = null;
  while (items.length && items[0].edge.kind === 'door') {
    exitRoom = roomByNode.get(items[0].edge.from) || roomByNode.get(items[0].edge.to) || null;
    items.shift();
  }
  while (items.length && items[items.length - 1].edge.kind === 'door') {
    enterRoom = roomByNode.get(items[items.length - 1].edge.to) || roomByNode.get(items[items.length - 1].edge.from) || null;
    items.pop();
  }

  // группировка
  const groups = [];
  const isStairs = (it) => it.edge.kind === 'stairs' || it.edge.kind === 'stairs_access';
  for (const it of items) {
    const last = groups[groups.length - 1];
    if (isStairs(it)) {
      if (last && last.type === 'stairs') last.items.push(it);
      else groups.push({ type: 'stairs', items: [it] });
    } else if (it.edge.leg) {
      if (last && last.type === 'leg' && last.leg.id === it.edge.leg) last.items.push(it);
      else groups.push({ type: 'leg', leg: legs.get(it.edge.leg), items: [it] });
    } else {
      if (last && last.type === 'plain') last.items.push(it);
      else groups.push({ type: 'plain', items: [it] });
    }
  }

  const steps = [];
  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi];
    const isFirst = gi === 0;
    const isLast = gi === groups.length - 1;
    const step = { kind: 'move', icon: 'straight', landmark: '', floor: '', floors: [], points: [], bounds: null };

    if (g.type === 'leg') {
      const L = g.leg;
      const dir = g.items[0].dir;
      const legEdgesFwd = plan.graph.edges.filter((e) => e.leg === L.id).map((e) => e.id);
      const firstId = g.items[0].edge.id, lastId = g.items[g.items.length - 1].edge.id;
      const completeFwd = dir === 'fwd' && firstId === legEdgesFwd[0] && lastId === legEdgesFwd[legEdgesFwd.length - 1];
      const completeRev = dir === 'rev' && firstId === legEdgesFwd[legEdgesFwd.length - 1] && lastId === legEdgesFwd[0];

      let base = dir === 'fwd' ? L.baseFwd : L.baseRev;
      let text = base;
      if (L.viaRooms) {
        const via = [];
        for (const it of g.items) {
          const rm = roomByCorridor.get(it.to) || (roomByNode.get(it.to) && roomByNode.get(it.to).kind === 'room' ? roomByNode.get(it.to) : null);
          if (rm && rm.id !== origin.id && rm.id !== dest.id) via.push(rm.short || rm.number || rm.title);
        }
        if (via.length) text += ` мимо ${formatVia(via)}`;
      }
      const suffix = dir === 'fwd' ? (completeFwd ? (L.suffixFwd || '') : '') : (completeRev ? (L.suffixRev || '') : '');
      if (suffix) text += suffix;
      if (L.accuracy) step.accuracy = L.accuracy;

      if (isFirst) {
        if (exitRoom) {
          // до подтверждения двери — «от аудитории», а не «выйдите в дверь»
          text = `${exitPhrase(exitRoom)} ${text}`;
        } else if (dir === 'fwd' && L.firstPrefixFwd) {
          text = L.firstPrefixFwd + text;
        }
      }
      if (isLast && enterRoom) {
        // цель шага — «к аудитории / к ориентиру», без утверждения «войдите в дверь»
        const low = text.toLowerCase();
        const shortL = String(enterRoom.short || enterRoom.number || '').toLowerCase();
        const titleStem = String(enterRoom.title || '').toLowerCase().slice(0, 5);
        const mentioned = (shortL && low.includes(shortL)) || (titleStem && low.includes(titleStem));
        if (!mentioned) text += `, ${enterPhrase(enterRoom)}`;
      }
      step.text = capitalize(text);
      step.icon = dir === 'fwd' ? L.iconFwd : L.iconRev;
      step.landmark = dir === 'fwd' ? L.landmarkFwd : L.landmarkRev;
      step.kind = 'move';
    } else if (g.type === 'stairs') {
      const vertical = g.items.filter((it) => it.edge.kind === 'stairs');
      let delta = 0;
      for (const it of vertical) {
        const s = it.edge.stairs || {};
        delta += it.dir === 'fwd' ? (s.toFloor - s.fromFloor) : (s.fromFloor - s.toFloor);
      }
      const last = g.items[g.items.length - 1];
      const lastNode = nodes.get(last.to);
      step.floor = String(lastNode.floor);
      step.kind = 'stairs';
      step.icon = delta >= 0 ? 'stairs-up' : 'stairs-down';
      const v0 = vertical[0];
      const custom = v0 && v0.edge.stairs && v0.edge.stairs.labelFwd ? v0.edge.stairs : null;
      if (custom) {
        const dirV = v0.dir;
        step.text = capitalize(dirV === 'fwd' ? custom.labelFwd : (custom.labelRev || custom.labelFwd));
        step.landmark = custom.landmark || '';
      } else {
        const n = Math.abs(delta);
        step.text = delta >= 0
          ? `Поднимитесь по лестнице у 432 на ${n} ${pluralFloor(n)} выше`
          : `Спуститесь по лестнице у 432 на ${n} ${pluralFloor(n)} ниже`;
        step.landmark = 'Лестница у 432';
        step.landmark = 'Лестница у 432';
      }
      step.floors = [...new Set(g.items.map((it) => String(it.edge.floor)).concat(String(lastNode.floor)))].sort();
    } else {
      // plain
      step.text = capitalize(isFirst && exitRoom ? `${exitPhrase(exitRoom)} идите по коридору` : 'идите по коридору');
      step.icon = 'straight';
      step.kind = 'move';
    }

    // точки шага (на этаже шага)
    if (g.type === 'stairs') {
      const after = [];
      let seenVertical = false;
      for (const it of g.items) {
        if (it.edge.kind === 'stairs') { seenVertical = true; continue; }
        if (seenVertical) after.push(...it.pts);
      }
      let pts = after.map((p) => [p[0], p[1]]);
      if (!pts.length) {
        const lastNode = nodes.get(g.items[g.items.length - 1].to);
        pts = [[lastNode.x, lastNode.y]];
      }
      step.points = pts;
      step.floors = step.floors && step.floors.length ? step.floors : [step.floor];
    } else {
      const pts = [];
      for (const it of g.items) for (const p of it.pts) {
        const last = pts[pts.length - 1];
        if (!last || Math.hypot(last[0] - p[0], last[1] - p[1]) > 0.01) pts.push([p[0], p[1]]);
      }
      step.points = pts;
      step.floor = String(g.items[0].edge.floor);
      step.floors = [step.floor];
      // этаж шага: для входа в комнату другого этажа не бывает; для дуг всё в одном этаже
    }
    if (!step.floor) step.floor = step.floors[0] || String(origin.floor);
    step.bounds = padBox(bboxOf(step.points), 20, 150);
    steps.push(step);
  }

  // вторая часть: bounds лестничных шагов расширяем следующим шагом на том же этаже
  for (let i = 0; i < steps.length; i++) {
    const st = steps[i];
    if (st.kind === 'stairs' && steps[i + 1] && steps[i + 1].floor === st.floor) {
      const nb = bboxOf(steps[i + 1].points);
      st.bounds = padBox(unionBox(bboxOf(st.points), nb), 24, 170);
    }
    st.index = i;
  }
  // если шагов нет (теоретически) — один шаг «Вы на месте»
  if (!steps.length) {
    steps.push({
      index: 0, text: 'Вы уже на месте', icon: 'finish', landmark: dest.short,
      kind: 'finish', floor: String(dest.floor), floors: [String(dest.floor)],
      points: dest.entry ? [[dest.entry.x, dest.entry.y]] : [], bounds: null,
    });
  }
  return steps;
}

function computeOverlap(plan, origin, dest, path) {
  const canon = shortestPath(plan, CANONICAL.from, CANONICAL.to);
  if (!canon) return null;
  const isCanonical = (origin.id === CANONICAL.from && dest.id === CANONICAL.to) ||
    (origin.id === CANONICAL.to && dest.id === CANONICAL.from);
  if (isCanonical) return null;
  const canonIds = new Set(canon.map((c) => c.edge.id));
  const shared = path.filter((p) => canonIds.has(p.edge.id));
  if (!shared.length) return null;
  const corridorRoom = corridorRoomMap(plan);
  const southRooms = [], northRooms = [], otherRooms = [];
  for (const it of shared) {
    const rm = corridorRoom.get(it.to);
    if (!rm) continue;
    const s = rm.short || rm.number || rm.title;
    if (it.edge.floor === 4 && /^c:s:/.test(it.to)) { if (!southRooms.includes(s)) southRooms.push(s); }
    else if ((it.edge.floor === 4 && /^c:n:/.test(it.to)) || (it.edge.floor === 3 && /^c:n3:/.test(it.to))) { if (!northRooms.includes(s)) northRooms.push(s); }
    else if (!otherRooms.includes(s)) otherRooms.push(s);
  }
  let text = 'галерея центрального корпуса';
  if (southRooms.length >= 2) text = `Южный циркуль: ${southRooms[0]} → ${southRooms[southRooms.length - 1]}`;
  else if (southRooms.length === 1) text = `Южный циркуль: ${southRooms[0]}`;
  else if (northRooms.length >= 2) text = `Северный циркуль: ${formatVia(northRooms)}`;
  else if (northRooms.length === 1) text = `Северный циркуль: ${northRooms[0]}`;
  else if (otherRooms.length) text = otherRooms.join(', ');
  return {
    with: '420 → 427ю',
    edgeIds: shared.map((s) => s.edge.id),
    rooms: [...southRooms, ...northRooms, ...otherRooms],
    text,
    south: southRooms.length >= 1 && southRooms.length >= northRooms.length,
  };
}

/* ------------------------------------------------------------------ */
/* Сводка и состояние URL                                              */
/* ------------------------------------------------------------------ */

export function routeSummary(route, plan) {
  if (!route || !route.ok) return '';
  const code = (plan.building && plan.building.code) || 'ГУК';
  const fl = route.floors;
  let where;
  if (fl.length === 1) where = `${fl[0]} этаж`;
  else where = `${fl.join(' → ')} этаж`;
  const n = route.steps.length;
  const word = n % 10 === 1 && n % 100 !== 11 ? 'шаг' : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'шага' : 'шагов');
  return `${code} · ${where} · ${n} ${word}`;
}

export function parseUrlState(search, plan, directory) {
  const p = new URLSearchParams(search || '');
  const scene = p.get('scene') === 'b' ? 'b' : 'a';
  const mode = p.get('mode') === 'campus' ? 'campus' : 'route';
  const mapMode = p.get('view') === '2d' ? '2d' : '3d';
  const out = {
    scene, mode, mapMode,
    from: p.get('from') || null, to: p.get('to') || null,
    floor: null, step: null, building: p.get('building') || null,
  };
  const fromRef = out.from ? resolveRef(out.from, plan, directory) : null;
  const toRef = out.to ? resolveRef(out.to, plan, directory) : null;
  const fromResolved = fromRef || (out.from ? { raw: out.from } : null);
  const toResolved = toRef || (out.to ? { raw: out.to } : null);
  out.fromResolved = fromResolved;
  out.toResolved = toResolved;
  const st = p.get('step');
  if (st != null && st !== '' && /^\d+$/.test(st)) out.step = parseInt(st, 10);
  const fl = p.get('floor');
  if (fl && plan.floors && plan.floors[fl]) out.floor = fl;
  return out;
}

export function buildSearchString(s) {
  const p = new URLSearchParams();
  if (s.mode) p.set('mode', s.mode);
  if (s.mode === 'campus' && s.campus) {
    const c = s.campus;
    if (c.view === '2d') p.set('view', '2d');
    if (c.building) p.set('building', String(c.building));
    if (c.level != null) p.set('level', String(c.level));
    const put = (k, v) => { if (v != null && Number.isFinite(+v)) p.set(k, String(Math.round(+v * 100) / 100)); };
    put('az', c.az); put('el', c.el); put('zoom', c.zoom); put('d', c.d);
    put('faz', c.faz); put('ftilt', c.ftilt); put('fzoom', c.fzoom);
  } else {
    if (s.mapMode === '2d') p.set('view', '2d');
    if (s.fromRef) p.set('from', s.fromRef);
    if (s.toRef) p.set('to', s.toRef);
    if (s.floor) p.set('floor', String(s.floor));
    if (s.step != null && s.step >= 0) p.set('step', String(s.step));
  }
  const str = p.toString();
  return str ? `?${str}` : '?';
}
