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

export function levelImageUrl(levelId) {
  return `${BASE}${encodeURIComponent(levelId)}.webp`;
}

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
    rooms.push({ name: String(r.name == null ? '' : r.name).trim(), center: [cx, cy], polygon: r.polygon.map((q) => [Number(q[0]), Number(q[1])]) });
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
