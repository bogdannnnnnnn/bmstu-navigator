// Загрузка комплекта /atlas (read-only): index.json, {level}.json, shapes.json.
// Комплект генерирует другая сессия lead; при отсутствии/ошибке — честная ошибка, без подмены.

const BASE = 'atlas/';

export class AtlasError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

async function fetchJson(url, { signal } = {}) {
  let res;
  try {
    res = await fetch(url, { signal, cache: 'no-store' });
  } catch (err) {
    if (err && err.name === 'AbortError') throw err;
    throw new AtlasError('NETWORK', `Не удалось запросить ${url}`);
  }
  if (!res.ok) throw new AtlasError(res.status === 404 ? 'NOT_FOUND' : 'HTTP_ERROR', `Файл ${url} недоступен (HTTP ${res.status})`);
  try {
    return await res.json();
  } catch (err) {
    throw new AtlasError('BAD_JSON', `Файл ${url} повреждён (не JSON)`);
  }
}

/** Проверка структуры index.json по контракту. */
export function validateIndex(idx) {
  if (!idx || typeof idx !== 'object' || !Array.isArray(idx.buildings)) {
    throw new AtlasError('BAD_INDEX', 'index.json не содержит списка buildings');
  }
  const seenB = new Set();
  const seenL = new Set();
  const buildings = [];
  for (const b of idx.buildings) {
    if (!b || typeof b.id !== 'number' || typeof b.name !== 'string') {
      throw new AtlasError('BAD_INDEX', 'В index.json у корпуса нет числового id или name');
    }
    if (seenB.has(b.id)) throw new AtlasError('BAD_INDEX', `Дублирующийся id корпуса: ${b.id}`);
    seenB.add(b.id);
    const levels = [];
    for (const l of (Array.isArray(b.levels) ? b.levels : [])) {
      if (!l || typeof l.id !== 'number' || typeof l.label !== 'string') {
        throw new AtlasError('BAD_INDEX', `В корпусе ${b.id} некорректный уровень`);
      }
      if (seenL.has(l.id)) throw new AtlasError('BAD_INDEX', `Дублирующийся id уровня: ${l.id} (одноимённые этажи должны иметь уникальные id)`);
      seenL.add(l.id);
      levels.push({ id: l.id, label: l.label, w: Number(l.w) || 0, h: Number(l.h) || 0, buildingId: b.id });
    }
    buildings.push({
      id: b.id, block: b.block || `B${String(b.id).padStart(2, '0')}`, name: b.name,
      address: b.address || '', levels,
    });
  }
  return { buildings };
}

/** Загрузить и провалидировать /atlas/index.json. Бросает AtlasError. */
export async function loadAtlasIndex({ signal } = {}) {
  const raw = await fetchJson(`${BASE}index.json`, { signal });
  return validateIndex(raw);
}

/** Загрузить /atlas/{level_id}.json (стены/плиты). Проверяет форму. */
export async function loadLevelGeometry(levelId, { signal } = {}) {
  const url = `${BASE}${encodeURIComponent(levelId)}.json`;
  const raw = await fetchJson(url, { signal });
  if (!raw || typeof raw !== 'object') throw new AtlasError('BAD_LEVEL', `Уровень ${levelId}: пустой JSON`);
  const walls = Array.isArray(raw.walls) ? raw.walls : [];
  const slabs = Array.isArray(raw.slabs) ? raw.slabs : [];
  const okPoly = (p) => Array.isArray(p) && p.length >= 3 && p.every((pt) => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1]));
  if (!walls.every(okPoly) || !slabs.every(okPoly)) {
    throw new AtlasError('BAD_LEVEL', `Уровень ${levelId}: полигоны стен/плит имеют неверный формат`);
  }
  if (!walls.length && !slabs.length) {
    throw new AtlasError('EMPTY_LEVEL', `Уровень ${levelId}: в файле нет ни стен, ни плит`);
  }
  const w = Number(raw.w), h = Number(raw.h);
  return { w: Number.isFinite(w) && w > 0 ? w : null, h: Number.isFinite(h) && h > 0 ? h : null, walls, slabs };
}

// ── Единая функция URL изображения листа ────────────────────────────────────
// Лист 120 (южное крыло, 3 этаж) — новая ручная схема по чертежу: везде
// (атлас 2D/3D, сборка 9103, одиночные и составные маршруты) используется
// вектор plans/120.svg вместо старого фото. Архивное фото atlas/full/120.webp —
// только по явной ссылке «Исходное фото ↗». Остальные листы — прежний webp.
export const SCHEME_SHEETS = Object.freeze([120]);

// Занятая областью листа 120 в его локальных координатах [x0,y0,x1,y1]:
// [0,380,3954,3512] — основное тело (запад-юг-циркуль-высотка), [3180,0,3954,380] —
// приставной узел Д справа вверху до шва, [3954,0,3995,950] — узкая полоса выступа
// круглых частей фасада за шов (высотка 77 начинается только с y≈1091, поэтому сверху
// полоса свободна). Верхний левый угол листа пуст: у чужих растров и белого растра 120
// вычитаются только эти три непересекающихся прямоугольника, а не весь bbox — стена 313
// дворца 111 сохраняется. Шов с высоткой внизу остаётся X=3954.
export const SCHEME120_SEAM_X = 3954;
export const SCHEME120_TOP_X = 3995;
export const SCHEME120_TOP_Y = 950;
export const SCHEME120_FOOTPRINT = Object.freeze([
  Object.freeze([0, 380, 3954, 3512]),
  Object.freeze([3180, 0, 3954, 380]),
  Object.freeze([3954, 0, 3995, 950]),
]);

/** Те же прямоугольники в общих координатах сборки: common = offset + local · scale. */
export function scheme120FootprintCommon({ ox = 0, oy = 0, scale = 1 } = {}) {
  return SCHEME120_FOOTPRINT.map(([x0, y0, x1, y1]) => ({
    x0: ox + x0 * scale, y0: oy + y0 * scale,
    x1: ox + x1 * scale, y1: oy + y1 * scale,
  }));
}

export function isSchemeSheet(levelId) {
  return SCHEME_SHEETS.includes(Number(levelId));
}

export function sheetPlanUrl(levelId) {
  return `plans/${encodeURIComponent(levelId)}.svg`;
}

export function sheetArchivePhotoUrl(levelId) {
  return `${BASE}full/${encodeURIComponent(levelId)}.webp`;
}

// Сборка 9102 (ГУК, 2 этаж): производные листы с восстановленными переходами 64↔119 (юг) и
// 64↔106 (север) — plans/9102/{64,119,106}.webp. Используются ТОЛЬКО внутри сборки 9102
// (второй аргумент compositeId === 9102): одиночные листы, архивы atlas/, другие сборки и
// самостоятельные виды 64/106/119 остаются на прежних atlas/{id}.webp.
export const JOIN_9102_ID = 9102;
export const JOIN_9102_LEVELS = Object.freeze([64, 106, 119]);

export function sheetCompositeUrl(levelId) {
  return `plans/${JOIN_9102_ID}/${encodeURIComponent(Number(levelId))}.webp`;
}

export function sheetImageUrl(levelId, compositeId) {
  const lvl = Number(levelId);
  if (isSchemeSheet(lvl)) return sheetPlanUrl(lvl);
  if (compositeId !== undefined && compositeId !== null && Number(compositeId) === JOIN_9102_ID
      && JOIN_9102_LEVELS.includes(lvl)) {
    return sheetCompositeUrl(lvl);
  }
  return `${BASE}${encodeURIComponent(levelId)}.webp`;
}

/**
 * Нужно ли фоново проверять архив full/{id}.webp HEAD-запросом при открытии листа.
 * Составные сборки не проверяются; для листа 120 (новая схема) архив доступен только
 * по явному переходу «Исходное фото ↗» — без HEAD при загрузке.
 */
export function shouldProbeFullScan(levelId, isCompositeLevel = false) {
  return !isCompositeLevel && !isSchemeSheet(levelId);
}

/** Прежнее имя — тот же URL (для совместимости импортов). */
export const levelImageUrl = sheetImageUrl;

// ── Ручной разбор интерьеров (/interiors/): index.json + {level}.json ──────────
// Контракт: index = { levels: [78, 103, 121, ...] }; ID.json =
// { id, w, h, slabs:[poly], walls:[poly], rooms:[{name,center:[x,y],polygon:poly}],
//   doors:[[x1,y1,x2,y2]], windows:[[x1,y1,x2,y2]], stairs:[{polygon:poly,steps}], unit }.
// poly = [[x,y],...]; unit — ≈метр в пикселях webp отдельной части.

const INTERIORS = 'interiors/';

export function validateInteriorsIndex(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.levels)) {
    throw new AtlasError('BAD_INTERIORS_INDEX', 'interiors/index.json не содержит списка levels');
  }
  const levels = [];
  for (const l of raw.levels) {
    const n = Number(l);
    if (!Number.isInteger(n) || n <= 0) throw new AtlasError('BAD_INTERIORS_INDEX', `interiors/index.json: некорректный id листа ${JSON.stringify(l)}`);
    if (!levels.includes(n)) levels.push(n);
  }
  return { levels };
}

export function validateInterior(raw, expectId) {
  const bad = (m) => { throw new AtlasError('BAD_INTERIOR', m); };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) bad('Данные ручного разбора не объект');
  const id = Number(raw.id);
  if (expectId != null && id !== Number(expectId)) bad(`interiors/${expectId}.json: id=${raw.id} не совпадает с запрошенным листом`);
  const w = Number(raw.w), h = Number(raw.h), unit = Number(raw.unit);
  if (!(w > 0) || !(h > 0) || !Number.isFinite(w) || !Number.isFinite(h)) bad(`interiors/${id}: неверные размеры листа`);
  if (!(unit > 0) || !Number.isFinite(unit)) bad(`interiors/${id}: неверный unit (пикселей на метр)`);
  const okPoly = (p) => Array.isArray(p) && p.length >= 3 && p.every((q) => Array.isArray(q) && q.length >= 2 && Number.isFinite(Number(q[0])) && Number.isFinite(Number(q[1])));
  const okSeg = (s) => Array.isArray(s) && s.length >= 4 && [0, 1, 2, 3].every((k) => Number.isFinite(Number(s[k])));
  const slabs = (Array.isArray(raw.slabs) ? raw.slabs : []).filter(okPoly);
  if (!slabs.length) bad(`interiors/${id}: нет плит (slabs)`);
  const walls = (Array.isArray(raw.walls) ? raw.walls : []).filter(okPoly);
  const rooms = [];
  (Array.isArray(raw.rooms) ? raw.rooms : []).forEach((r) => {
    if (!r || !okPoly(r.polygon)) return;
    let cx = r.center && Number(r.center[0]), cy = r.center && Number(r.center[1]);
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) {
      let sx = 0, sy = 0; r.polygon.forEach((q) => { sx += Number(q[0]); sy += Number(q[1]); });
      cx = sx / r.polygon.length; cy = sy / r.polygon.length;
    }
    const room = { name: String(r.name == null ? '' : r.name).trim(), center: [cx, cy], polygon: r.polygon.map((q) => [Number(q[0]), Number(q[1])]) };
    // nodeId (напр. u:120:N) — стабильная связь комнаты ручного макета с узлом сети
    if (r.nodeId != null && String(r.nodeId).trim()) room.nodeId = String(r.nodeId).trim();
    rooms.push(room);
  });
  const doors = (Array.isArray(raw.doors) ? raw.doors : []).filter(okSeg).map((s) => [Number(s[0]), Number(s[1]), Number(s[2]), Number(s[3])]);
  const windows = (Array.isArray(raw.windows) ? raw.windows : []).filter(okSeg).map((s) => [Number(s[0]), Number(s[1]), Number(s[2]), Number(s[3])]);
  const stairs = [];
  (Array.isArray(raw.stairs) ? raw.stairs : []).forEach((s) => {
    if (!s || !okPoly(s.polygon) || s.polygon.length !== 4) return;
    const steps = Math.round(Number(s.steps));
    if (!(steps >= 1)) return;
    stairs.push({ polygon: s.polygon.map((q) => [Number(q[0]), Number(q[1])]), steps: Math.min(80, steps) });
  });
  return { id, w, h, unit, slabs, walls, rooms, doors, windows, stairs };
}

/** index.json ручных разборов; если файла ещё нет (404) — пустой список, без ошибки. */
export async function loadInteriorsIndex({ signal } = {}) {
  let res;
  try {
    res = await fetch(`${INTERIORS}index.json`, { signal, cache: 'no-store' });
  } catch (err) {
    if (err && err.name === 'AbortError') throw err;
    return { levels: [] };
  }
  if (res.status === 404) return { levels: [] };
  if (!res.ok) throw new AtlasError('HTTP_ERROR', `Файл ${INTERIORS}index.json недоступен (HTTP ${res.status})`);
  let raw;
  try { raw = await res.json(); } catch (e) { throw new AtlasError('BAD_JSON', 'interiors/index.json повреждён (не JSON)'); }
  return validateInteriorsIndex(raw);
}

/** Ленивая загрузка ручного разбора листа /interiors/{id}.json. */
export async function loadInterior(levelId, { signal } = {}) {
  const url = `${INTERIORS}${encodeURIComponent(levelId)}.json`;
  const raw = await fetchJson(url, { signal });
  return validateInterior(raw, levelId);
}
