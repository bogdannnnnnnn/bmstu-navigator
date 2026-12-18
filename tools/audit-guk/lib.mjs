// Общая библиотека воспроизводимого аудита ГУК (навигатор).
// Использует настоящий public/js/journey.js и все доступные слои public/network/*.json.
// Только чтение данных; запись отчётов выполняет run.mjs в разрешённый каталог.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  buildJourneyIndex,
  planJourney,
  journeyPoint,
} from '../../public/js/journey.js';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const NAV_ROOT = path.resolve(HERE, '..', '..');
export const PROJECT_ROOT = path.resolve(NAV_ROOT, '..');
export const DEFAULT_AUDIT_DIR = path.join(PROJECT_ROOT, '.studio', 'qa', 'navigator', 'p4', 'audit');

export const NETWORK_ORDER = [
  'guk', 'tower', 'ulk', 'street', 'other',
  'access', 'palace', 'links', 'halls', 'extra', 'upper', 'rooms', 'letters',
];
export const GUK_BUILDINGS = [15, 17, 19, 21, 22];
export const GUK_BUILDING_SET = new Set(GUK_BUILDINGS);
export const GUK_BUILDING_NAMES = {
  15: 'Слободской дворец',
  17: 'Клубный корпус (Дом физики)',
  19: 'Высотка',
  21: 'Северное крыло',
  22: 'Южное крыло',
};

// Допуск сравнения координат в системе отображения (journeyPoint округляет до 0.01).
export const COORD_EPS = 0.15;
// Допуск выхода точки за границы листа/склейки.
export const BOUNDS_EPS = 1.0;
// Порог телепортации внутри одного геометрического шага (в координатах уровня отображения):
// максимальный законный сегмент в матрице ГУК ≈1222 px (дворцовые листы, scale≈4.1),
// поэтому скачок >2500 px на walk/yard (и >5000 px на street) — невалидный результат.
export const TELEPORT_SEGMENT_PX = 2500;
export const TELEPORT_STREET_SEGMENT_PX = 5000;

export function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function round2(v) {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

export function isFiniteNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

export function isPoint(p) {
  return Array.isArray(p) && p.length === 2 && isFiniteNum(p[0]) && isFiniteNum(p[1]);
}

export function dist(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

export function distPointToSegment(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return dist(p, a);
  let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

export function distPointToPolyline(p, points) {
  if (!Array.isArray(points) || points.length === 0) return Infinity;
  if (points.length === 1) return dist(p, points[0]);
  let best = Infinity;
  for (let i = 1; i < points.length; i++) {
    const d = distPointToSegment(p, points[i - 1], points[i]);
    if (d < best) best = d;
  }
  return best;
}

export function floorNumberFromLabel(label) {
  const raw = String(label == null ? '' : label).trim();
  const m = /^(-?\d+)/.exec(raw);
  return m ? Number(m[1]) : null;
}

export function isAltFloorLabel(label) {
  return /антр/i.test(String(label == null ? '' : label));
}

/* -------------------------------------------------------------------------- */
/* Загрузка модели                                                             */
/* -------------------------------------------------------------------------- */

export function loadModel({ root = NAV_ROOT } = {}) {
  const netDir = path.join(root, 'public', 'network');
  const present = fs.existsSync(netDir)
    ? fs.readdirSync(netDir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5))
    : [];
  const ordered = [
    ...NETWORK_ORDER.filter((n) => present.includes(n)),
    ...present.filter((n) => !NETWORK_ORDER.includes(n)).sort(),
  ];

  const layers = [];
  const chunks = [];
  const chunkNames = [];
  for (const name of ordered) {
    const file = path.join(netDir, `${name}.json`);
    const rel = path.relative(PROJECT_ROOT, file);
    const entry = {
      name,
      file: rel,
      order: NETWORK_ORDER.indexOf(name) >= 0 ? NETWORK_ORDER.indexOf(name) : 999,
      status: 'loaded',
      bytes: 0,
      sha256: null,
      nodes: 0,
      edges: 0,
      patches: 0,
      removeEdges: 0,
      error: null,
    };
    try {
      const buf = fs.readFileSync(file);
      entry.bytes = buf.length;
      entry.sha256 = sha256(buf);
      const data = JSON.parse(buf.toString('utf8'));
      if (!data || typeof data !== 'object' || !Array.isArray(data.nodes)) {
        entry.status = 'skipped';
        entry.error = 'нет массива nodes';
        layers.push(entry);
        continue;
      }
      entry.nodes = Array.isArray(data.nodes) ? data.nodes.length : 0;
      entry.edges = Array.isArray(data.edges) ? data.edges.length : 0;
      entry.patches = Array.isArray(data.patches) ? data.patches.length : 0;
      entry.removeEdges = Array.isArray(data.removeEdges) ? data.removeEdges.length : 0;
      layers.push(entry);
      chunks.push(data);
      chunkNames.push(name);
    } catch (err) {
      entry.status = 'error';
      entry.error = err && err.message ? err.message : String(err);
      layers.push(entry);
    }
  }

  const atlasFile = path.join(root, 'public', 'atlas', 'index.json');
  const compositesFile = path.join(root, 'public', 'data', 'composites.json');
  const atlasBuf = fs.readFileSync(atlasFile);
  const compositesBuf = fs.readFileSync(compositesFile);
  const atlas = JSON.parse(atlasBuf.toString('utf8'));
  const composites = JSON.parse(compositesBuf.toString('utf8'));

  const docs = {
    atlas: {
      file: path.relative(PROJECT_ROOT, atlasFile),
      sha256: sha256(atlasBuf),
      bytes: atlasBuf.length,
    },
    composites: {
      file: path.relative(PROJECT_ROOT, compositesFile),
      sha256: sha256(compositesBuf),
      bytes: compositesBuf.length,
    },
    journey: (() => {
      const f = path.join(root, 'public', 'js', 'journey.js');
      const b = fs.readFileSync(f);
      return {
        file: path.relative(PROJECT_ROOT, f),
        sha256: sha256(b),
        bytes: b.length,
      };
    })(),
    roomCodes: (() => {
      const f = path.join(root, 'public', 'js', 'room-codes.js');
      if (!fs.existsSync(f)) return null;
      const b = fs.readFileSync(f);
      return {
        file: path.relative(PROJECT_ROOT, f),
        sha256: sha256(b),
        bytes: b.length,
      };
    })(),
  };

  const index = buildJourneyIndex(chunks, atlas, composites);

  // Полная карта листов из atlas (включая антресоли, по которым может не быть узлов).
  const sheetInfo = new Map();
  const sheetConflicts = [];
  const atlasBuildings = new Map();
  for (const b of Array.isArray(atlas && atlas.buildings) ? atlas.buildings : []) {
    if (!b || typeof b !== 'object') continue;
    const bid = Number(b.id);
    if (!atlasBuildings.has(bid)) atlasBuildings.set(bid, b);
    for (const lvl of Array.isArray(b.levels) ? b.levels : []) {
      if (!lvl || lvl.id == null) continue;
      const sid = Number(lvl.id);
      const rec = {
        sheet: sid,
        building: bid,
        buildingName: b.name || '',
        block: b.block || '',
        label: lvl.label != null ? String(lvl.label) : '',
        floor: floorNumberFromLabel(lvl.label),
        alt: isAltFloorLabel(lvl.label),
        w: Number(lvl.w),
        h: Number(lvl.h),
      };
      if (sheetInfo.has(sid)) {
        sheetConflicts.push({ sheet: sid, kept: sheetInfo.get(sid).building, duplicate: bid });
        continue;
      }
      sheetInfo.set(sid, rec);
    }
  }

  const gukSheets = [...sheetInfo.values()]
    .filter((s) => GUK_BUILDING_SET.has(s.building))
    .map((s) => s.sheet)
    .sort((a, b) => a - b);
  const gukSheetSet = new Set(gukSheets);

  // Документы склеек и границы уровней отображения.
  const compositeDocs = new Map();
  const compositeList = Array.isArray(composites && composites.composites)
    ? composites.composites
    : (Array.isArray(composites) ? composites : []);
  for (const c of compositeList) {
    if (!c || c.id == null) continue;
    compositeDocs.set(Number(c.id), c);
  }

  const model = {
    root,
    sheets: { info: sheetInfo, guk: gukSheets, gukSet: gukSheetSet, conflicts: sheetConflicts },
    atlas,
    atlasBuildings,
    composites,
    compositeDocs,
    index,
    layers,
    chunkNames,
    chunkLayers: chunkNames,
    docs,
    loadedAt: new Date().toISOString(),
  };
  return model;
}

/* -------------------------------------------------------------------------- */
/* Листы, здания, координаты                                                   */
/* -------------------------------------------------------------------------- */

export function sheetOf(node) {
  const s = Number(node && node.sheet);
  return Number.isFinite(s) ? s : NaN;
}

export function buildingOfSheet(model, sheet) {
  const info = model.sheets.info.get(Number(sheet));
  return info ? info.building : null;
}

export function buildingOfNode(model, node) {
  const s = sheetOf(node);
  if (Number.isFinite(s) && s > 0) {
    const b = buildingOfSheet(model, s);
    if (b != null) return b;
  }
  if (node && node.building !== undefined && node.building !== null && String(node.building).trim() !== '') {
    const own = Number(node.building);
    if (Number.isFinite(own)) return own;
  }
  return null;
}

export function isGukSheet(model, sheet) {
  return model.sheets.gukSet.has(Number(sheet));
}

export function isGukNode(model, nodeOrId) {
  const node = typeof nodeOrId === 'string' ? model.index.byId.get(nodeOrId) : nodeOrId;
  if (!node) return false;
  const s = sheetOf(node);
  return s > 0 && isGukSheet(model, s);
}

export function floorOfSheet(model, sheet) {
  const info = model.sheets.info.get(Number(sheet));
  return info ? info.floor : null;
}

export function buildingKeyOfNode(model, node) {
  const b = buildingOfNode(model, node);
  return b;
}

// Точка листа (локальные px) -> система отображения (склейка/лист/улица).
export function sheetPointToDisplay(model, sheet, localPoint) {
  return journeyPoint(model.index, { sheet: Number(sheet), point: [localPoint[0], localPoint[1]] });
}

export function displayOfNode(model, nodeOrId) {
  const node = typeof nodeOrId === 'string' ? model.index.byId.get(nodeOrId) : nodeOrId;
  if (!node) return { level: null, point: null };
  return journeyPoint(model.index, node);
}

export function layerNameOfEdge(model, edge) {
  if (!edge) return null;
  const i = edge.chunk;
  return Number.isInteger(i) && i >= 0 && i < model.chunkNames.length ? model.chunkNames[i] : null;
}

// Границы системы отображения уровня: склейка (её w/h) или одиночный лист.
export function levelBounds(model, level) {
  if (!Number.isFinite(level) || level === 0) return null;
  const comp = model.compositeDocs.get(level);
  if (comp && isFiniteNum(comp.w) && isFiniteNum(comp.h)) {
    return { w: comp.w, h: comp.h, kind: 'composite' };
  }
  const s = model.sheets.info.get(level);
  if (s && isFiniteNum(s.w) && isFiniteNum(s.h)) {
    return { w: s.w, h: s.h, kind: 'sheet' };
  }
  return null;
}

// Размеры листа (для проверки via/doorPoint/узлов в локальных px).
export function sheetBounds(model, sheet) {
  const s = model.sheets.info.get(Number(sheet));
  if (!s || !isFiniteNum(s.w) || !isFiniteNum(s.h)) return null;
  return { w: s.w, h: s.h };
}

/* -------------------------------------------------------------------------- */
/* Контракт шагов и проверка геометрии маршрута                                */
/* -------------------------------------------------------------------------- */

export const STEP_KINDS = new Set(['walk', 'street', 'stairs', 'lift', 'exit', 'guide', 'gap', 'stop', 'gate', 'yard']);
export const GEOMETRIC_KINDS = new Set(['walk', 'street', 'yard']);
export const NON_GRAPHIC_KINDS = new Set(['stairs', 'lift', 'exit', 'guide', 'gap', 'stop', 'gate']);
const STEP_KEYS = ['detail', 'from', 'kind', 'level', 'points', 'title', 'to'];

const isTransitNode = (node) => !!node && !(node.kind === 'room' || node.access === 'plan');

export function makeAdjacency(model) {
  const byId = model.index.byId;
  const edges = model.index.edges;
  const adj = new Map();
  for (const id of byId.keys()) adj.set(id, []);
  for (const e of edges) {
    if (!byId.has(e.a) || !byId.has(e.b)) continue;
    adj.get(e.a).push({ to: e.b, edge: e, dir: 1 });
    adj.get(e.b).push({ to: e.a, edge: e, dir: -1 });
  }
  return adj;
}

// Компоненты связности по полному графу (все рёбра, все узлы).
export function fullComponents(model) {
  const adj = makeAdjacency(model);
  const comp = new Map();
  const comps = [];
  let cid = 0;
  for (const id of model.index.byId.keys()) {
    if (comp.has(id)) continue;
    const ids = [];
    const q = [id];
    comp.set(id, cid);
    while (q.length) {
      const cur = q.pop();
      ids.push(cur);
      for (const r of adj.get(cur) || []) {
        if (!comp.has(r.to)) {
          comp.set(r.to, cid);
          q.push(r.to);
        }
      }
    }
    comps.push(ids.sort());
    cid++;
  }
  return { comp, comps, adj };
}

// Компоненты транзитной связности (внутри охраняемой зоны ГУК, без транзита через room/plan).
// variant: 'noGap' (без рёбер gap) | 'withGap' (с явными gap-рёбрами).
export function transitComponents(model, variant = 'noGap') {
  const inside = model.index.insideIds;
  const byId = model.index.byId;
  const adj = new Map();
  const allowed = new Set();
  for (const id of inside) {
    const n = byId.get(id);
    if (!n || !isTransitNode(n)) continue;
    if (n.sheet === 0 && !model.index.yardNodes.has(id) && n.gate !== true) {
      // Внутренние узлы ГУК и двор; прочие лист-0 узлы в insideIds не попадают.
    }
    allowed.add(id);
    adj.set(id, []);
  }
  for (const e of model.index.edges) {
    if (variant === 'noGap' && e.kind === 'gap') continue;
    if (!allowed.has(e.a) || !allowed.has(e.b)) continue;
    if (e.zone === 'yard' || e.kind !== 'street' || true) {
      adj.get(e.a).push(e.b);
      adj.get(e.b).push(e.a);
    }
  }
  const comp = new Map();
  let cid = 0;
  for (const id of allowed) {
    if (comp.has(id)) continue;
    const q = [id];
    comp.set(id, cid);
    while (q.length) {
      const cur = q.pop();
      for (const to of adj.get(cur)) {
        if (!comp.has(to)) {
          comp.set(to, cid);
          q.push(to);
        }
      }
    }
    cid++;
  }
  return { comp, allowed, count: cid };
}

// Проверка, что лестничная/лифтовая цепочка from -> to существует по рёбрам нужного kind.
export function verticalChainPath(model, fromId, toId, kind) {
  if (fromId === toId) return [fromId];
  const byId = model.index.byId;
  const adj = new Map();
  for (const e of model.index.edges) {
    if (e.kind !== kind) continue;
    if (!byId.has(e.a) || !byId.has(e.b)) continue;
    if (!adj.has(e.a)) adj.set(e.a, []);
    if (!adj.has(e.b)) adj.set(e.b, []);
    adj.get(e.a).push(e.b);
    adj.get(e.b).push(e.a);
  }
  const prev = new Map();
  const seen = new Set([fromId]);
  const q = [fromId];
  for (let qi = 0; qi < q.length; qi++) {
    const cur = q[qi];
    if (cur === toId) {
      const out = [toId];
      let c = toId;
      while (c !== fromId) {
        c = prev.get(c);
        out.push(c);
      }
      return out.reverse();
    }
    for (const to of adj.get(cur) || []) {
      if (seen.has(to)) continue;
      seen.add(to);
      prev.set(to, cur);
      q.push(to);
    }
  }
  return null;
}

// Все реальные координаты порога/площадки узла в системе отображения.
export function doorCandidatesForNode(model, node) {
  const out = [];
  if (!node) return out;
  const base = displayOfNode(model, node);
  if (base.level != null && isPoint(base.point)) {
    out.push({ ...base, source: 'node.point' });
  }
  if (node.kind === 'room') {
    for (const e of model.index.edges) {
      if (e.kind !== 'walk' || !e.doorPoint) continue;
      if (e.doorRoomId !== node.id) continue;
      const p = sheetPointToDisplay(model, node.sheet, e.doorPoint);
      if (p.level != null && isPoint(p.point)) {
        out.push({ ...p, source: `doorPoint:${e.a}—${e.b}` });
      }
    }
  }
  return out;
}

export function matchCandidate(model, nodeId, level, point, eps = COORD_EPS) {
  const node = model.index.byId.get(nodeId);
  if (!node) return { matched: false, candidate: null, candidates: [] };
  const candidates = doorCandidatesForNode(model, node);
  for (const c of candidates) {
    if (c.level === level && dist(c.point, point) <= eps) {
      return { matched: true, candidate: c, candidates };
    }
  }
  return { matched: false, candidate: null, candidates };
}

function pushStepError(errors, code, message, extra = {}) {
  errors.push({ code, message, ...extra });
}

/**
 * Независимая проверка маршрута planJourney:
 * - форма шагов и контракт неграфических шагов;
 * - начало/конец линий в реальных координатах порога/площадки (doorPoint/node.point),
 *   с учётом composite-преобразования (journeyPoint);
 * - непрерывность между шагами/вертикалями/склейками, отсутствие телепортации;
 * - вертикальные серии подтверждаются лестничными/лифтовыми рёбрами графа;
 * - guide/gap не требуют линии (но их точка прибытия сверяется с узлом);
 * - внутри ГУК нет улицы/КПП/выходов наружу (двор через exit+yard допустим).
 */
export function auditRoute(model, route, opts = {}) {
  const errors = [];
  const warnings = [];
  const metrics = {
    stepCount: 0,
    geometricCount: 0,
    verticalCount: 0,
    guideCount: 0,
    gapCount: 0,
    exitCount: 0,
    gateCount: 0,
    streetCount: 0,
    yardCount: 0,
    maxSegment: 0,
    maxSegmentInfo: null,
    breaks: 0,
    guideGapBreaks: 0,
    targetMatched: false,
    sourceMatched: false,
    landingFallback: false,
    startLineMatched: false,
    endLineMatched: false,
    startPoint: null,
    endPoint: null,
    firstStepKind: null,
    lastStepKind: null,
    lastStepTo: null,
    firstStepFrom: null,
    verticalKinds: [],
    levels: [],
  };
  const fromId = opts.fromId || (typeof opts.from === 'string' ? opts.from : null);
  const toId = opts.toId || (typeof opts.to === 'string' ? opts.to : null);
  const fromNode = fromId ? model.index.byId.get(fromId) : null;
  const toNode = toId ? model.index.byId.get(toId) : null;
  const internalGuk = opts.internalGuk != null
    ? !!opts.internalGuk
    : !!(fromNode && toNode && isGukNode(model, fromNode) && isGukNode(model, toNode));

  if (!route || typeof route !== 'object') {
    pushStepError(errors, 'route_missing', 'planJourney не вернул объект маршрута.');
    return { ok: false, errors, warnings, metrics, internalGuk };
  }
  if (!['ok', 'partial', 'none', 'same'].includes(route.status)) {
    pushStepError(errors, 'bad_route_status', `Неожиданный status: ${route.status}`);
  }
  if (!Array.isArray(route.steps)) {
    pushStepError(errors, 'route_steps_missing', 'route.steps не массив.');
    return { ok: false, errors, warnings, metrics, internalGuk };
  }
  metrics.status = route.status;
  metrics.message = route.message || '';
  if (route.status === 'none' || route.status === 'same') {
    if (route.steps.length !== 0) {
      pushStepError(errors, 'steps_on_empty_route', `status=${route.status}, но steps содержит ${route.steps.length} шагов.`);
    }
    if (route.status === 'same' && fromId && toId && fromId !== toId) {
      pushStepError(errors, 'same_status_for_distinct_points', `planJourney вернул status=same с пустым steps для разных точек «${fromId}» и «${toId}» (цель не достигнута).`);
    }
    metrics.targetMatched = route.status === 'same' && fromId === toId;
    metrics.sourceMatched = metrics.targetMatched;
    return { ok: errors.length === 0, errors, warnings, metrics, internalGuk };
  }
  if (route.steps.length === 0) {
    // Честная изоляция (нет проверенного маршрута к двери) может возвращаться как partial с пустым steps
    // и сообщением «проход не проверен». Это не геометрический разрыв: допустимость partial без шагов
    // проверяется отдельно по границам узлов (для надёжных пар это дефект, для изолированных — нет).
    warnings.push({
      code: 'empty_partial_steps',
      message: `status=${route.status}, steps пуст: «${route.message || ''}».`,
    });
    metrics.targetMatched = false;
    metrics.sourceMatched = false;
    metrics.landingFallback = true;
    metrics.emptyPartial = true;
    return { ok: errors.length === 0, errors, warnings, metrics, internalGuk };
  }

  // 1. Форма шагов, уровни, точки.
  const steps = route.steps;
  metrics.stepCount = steps.length;
  metrics.firstStepFrom = steps[0] && steps[0].from;
  metrics.lastStepTo = steps[steps.length - 1] && steps[steps.length - 1].to;
  metrics.firstStepKind = steps[0] && steps[0].kind;
  metrics.lastStepKind = steps[steps.length - 1] && steps[steps.length - 1].kind;
  metrics.sourceMatched = !!fromId && metrics.firstStepFrom === fromId;
  metrics.targetMatched = !!toId && metrics.lastStepTo === toId;

  const validSteps = [];
  for (let i = 0; i < steps.length; i++) {
    const st = steps[i];
    if (!st || typeof st !== 'object') {
      pushStepError(errors, 'bad_step', `Шаг #${i} не объект.`, { step: i });
      continue;
    }
    const keys = Object.keys(st).sort();
    if (keys.length !== STEP_KEYS.length || keys.some((k, idx) => k !== STEP_KEYS[idx])) {
      pushStepError(errors, 'bad_step_keys', `Шаг #${i}: поля ${keys.join(',')} не соответствуют контракту.`, { step: i });
    }
    if (!STEP_KINDS.has(st.kind)) {
      pushStepError(errors, 'bad_step_kind', `Шаг #${i}: неизвестный kind «${st.kind}».`, { step: i });
    }
    if (!model.index.byId.has(st.from)) {
      pushStepError(errors, 'bad_step_from', `Шаг #${i}: from «${st.from}» отсутствует в индексе.`, { step: i });
    }
    if (!model.index.byId.has(st.to)) {
      pushStepError(errors, 'bad_step_to', `Шаг #${i}: to «${st.to}» отсутствует в индексе.`, { step: i });
    }
    if (!isFiniteNum(st.level)) {
      pushStepError(errors, 'bad_step_level', `Шаг #${i}: level не число.`, { step: i });
    }
    if (!Array.isArray(st.points)) {
      pushStepError(errors, 'bad_step_points', `Шаг #${i}: points не массив.`, { step: i });
      continue;
    }
    for (let pi = 0; pi < st.points.length; pi++) {
      if (!isPoint(st.points[pi])) {
        pushStepError(errors, 'bad_step_point', `Шаг #${i}: точка #${pi} не [x,y] с конечными числами.`, { step: i });
      }
    }
    if (typeof st.title !== 'string' || !st.title.trim()) {
      pushStepError(errors, 'empty_step_title', `Шаг #${i}: пустой title.`, { step: i });
    }
    if (typeof st.detail !== 'string') {
      pushStepError(errors, 'bad_step_detail', `Шаг #${i}: detail не строка.`, { step: i });
    }
    if (NON_GRAPHIC_KINDS.has(st.kind)) {
      metrics[`${st.kind}Count`] = (metrics[`${st.kind}Count`] || 0) + 1;
      if (st.points.length !== 1) {
        pushStepError(errors, 'nongraphic_point_count', `Шаг #${i} (${st.kind}): у неграфического шага должна быть ровно 1 точка, а не ${st.points.length}.`, { step: i });
      }
    } else if (GEOMETRIC_KINDS.has(st.kind)) {
      metrics.geometricCount++;
      if (st.points.length < 2) {
        pushStepError(errors, 'graphic_point_count', `Шаг #${i} (${st.kind}): у графического шага меньше 2 точек.`, { step: i });
      }
    }
    if (st.kind === 'stairs' || st.kind === 'lift') {
      metrics.verticalCount++;
      metrics.verticalKinds.push(st.kind);
    }
    validSteps.push({ step: st, index: i });
  }
  if (errors.some((e) => e.code === 'bad_step_points' || e.code === 'bad_step' || e.code === 'bad_step_from' || e.code === 'bad_step_to')) {
    return { ok: false, errors, warnings, metrics, internalGuk };
  }

  // 2. Цепочка from/to и содержимое шагов.
  for (let k = 0; k < validSteps.length; k++) {
    const { step: st, index: i } = validSteps[k];
    if (k > 0) {
      const prev = validSteps[k - 1].step;
      if (st.from !== prev.to) {
        metrics.breaks++;
        pushStepError(errors, 'step_chain_break', `Разрыв цепочки шагов #${i - 1}→#${i}: «${prev.to}» ≠ «${st.from}».`, { step: i });
      }
    }
    if (NON_GRAPHIC_KINDS.has(st.kind)) {
      const arrival = displayOfNode(model, st.to);
      if (arrival.level != null && isPoint(arrival.point)) {
        if (st.level !== arrival.level) {
          pushStepError(errors, 'arrival_level_mismatch', `Шаг #${i} (${st.kind} ${st.from}→${st.to}): level ${st.level} ≠ уровню прибытия ${arrival.level}.`, { step: i });
        }
        if (st.points.length === 1 && isPoint(st.points[0]) && dist(st.points[0], arrival.point) > COORD_EPS) {
          pushStepError(errors, 'arrival_point_mismatch', `Шаг #${i} (${st.kind} ${st.from}→${st.to}): точка прибытия [${st.points[0]}] ≠ координате узла прибытия [${arrival.point}] (${arrival.level}).`, { step: i });
        }
      }
      if (st.kind === 'stairs' || st.kind === 'lift') {
        const chain = verticalChainPath(model, st.from, st.to, st.kind);
        if (!chain) {
          pushStepError(errors, 'vertical_chain_missing', `Шаг #${i} (${st.kind} ${st.from}→${st.to}): в графе нет вертикальной цепочки из рёбер kind=${st.kind}.`, { step: i });
        } else if (chain.length > 1) {
          for (const id of chain) {
            if (!model.index.byId.has(id)) {
              pushStepError(errors, 'vertical_chain_bad_node', `Цепочка ${st.from}→${st.to} содержит неизвестный узел ${id}.`, { step: i });
            }
          }
        }
      }
      if (st.kind === 'gate') {
        if (st.from !== st.to) {
          pushStepError(errors, 'gate_from_ne_to', `Шаг КПП #${i}: from «${st.from}» ≠ to «${st.to}».`, { step: i });
        }
      }
      if (st.kind === 'stop' && st.from !== st.to) {
        pushStepError(errors, 'stop_from_ne_to', `Шаг остановки #${i}: from «${st.from}» ≠ to «${st.to}».`, { step: i });
      }
      if (st.kind === 'guide' || st.kind === 'gap') metrics.guideGapBreaks++;
    } else {
      // Геометрический шаг: level, границы, начало/конец в реальных координатах.
      const level = st.level;
      metrics.levels.push(level);
      const infoA = displayOfNode(model, st.from);
      const infoB = displayOfNode(model, st.to);
      if (infoA.level != null && level !== infoA.level) {
        pushStepError(errors, 'step_level_from_mismatch', `Шаг #${i} (${st.kind}): level ${level} ≠ уровню узла from ${st.from} (${infoA.level}).`, { step: i });
      }
      if (infoB.level != null && level !== infoB.level) {
        pushStepError(errors, 'step_level_to_mismatch', `Шаг #${i} (${st.kind}): level ${level} ≠ уровню узла to ${st.to} (${infoB.level}).`, { step: i });
      }
      const first = st.points[0];
      const last = st.points[st.points.length - 1];
      if (isPoint(first)) {
        const m = matchCandidate(model, st.from, level, first);
        if (!m.matched) {
          const exp = m.candidates.filter((c) => c.level === level).map((c) => c.point);
          pushStepError(errors, 'line_start_not_door_or_landing', `Шаг #${i} (${st.kind} ${st.from}→${st.to}): начало линии [${first}] не совпадает с реальной координатой узла/порога ${st.from} на уровне ${level} (ожидается ${JSON.stringify(exp)}).`, { step: i, actual: first, expected: exp });
        } else if (k === 0) {
          metrics.startLineMatched = true;
          metrics.startPoint = first;
        }
      }
      if (isPoint(last)) {
        const m = matchCandidate(model, st.to, level, last);
        if (!m.matched) {
          const exp = m.candidates.filter((c) => c.level === level).map((c) => c.point);
          pushStepError(errors, 'line_end_not_door_or_landing', `Шаг #${i} (${st.kind} ${st.from}→${st.to}): конец линии [${last}] не совпадает с реальной координатой узла/порога ${st.to} на уровне ${level} (ожидается ${JSON.stringify(exp)}).`, { step: i, actual: last, expected: exp });
        } else if (k === validSteps.length - 1) {
          metrics.endLineMatched = true;
          metrics.endPoint = last;
        }
      }
      const bounds = levelBounds(model, level);
      if (bounds) {
        for (let pi = 0; pi < st.points.length; pi++) {
          const p = st.points[pi];
          if (!isPoint(p)) continue;
          if (p[0] < -BOUNDS_EPS || p[1] < -BOUNDS_EPS || p[0] > bounds.w + BOUNDS_EPS || p[1] > bounds.h + BOUNDS_EPS) {
            pushStepError(errors, 'route_point_out_of_bounds', `Шаг #${i} (${st.kind}): точка #${pi} [${p}] вне границ уровня ${level} (${bounds.w}×${bounds.h}).`, { step: i });
          }
        }
      }
      // Длины сегментов (телепортация внутри шага).
      for (let pi = 1; pi < st.points.length; pi++) {
        const a = st.points[pi - 1];
        const b = st.points[pi];
        if (!isPoint(a) || !isPoint(b)) continue;
        const d = dist(a, b);
        if (d > metrics.maxSegment) {
          metrics.maxSegment = d;
          metrics.maxSegmentInfo = { step: i, kind: st.kind, from: st.from, to: st.to, a, b, length: round2(d), level };
        }
        const jumpLimit = st.kind === 'street' ? TELEPORT_STREET_SEGMENT_PX : TELEPORT_SEGMENT_PX;
        if (d > jumpLimit) {
          pushStepError(errors, 'teleport_segment', `Шаг #${i} (${st.kind} ${st.from}→${st.to}): скачок [${a}]→[${b}] длиной ${round2(d)} px > ${jumpLimit} px (телепортация).`, { step: i, a, b, length: round2(d), limit: jumpLimit });
        }
      }
    }
  }

  // 3. Непрерывность между геометрическими шагами (без неграфических вставок),
  //    а также между walk-сериями и после вертикалей.
  let lastGeom = null;
  for (let k = 0; k < validSteps.length; k++) {
    const { step: st, index: i } = validSteps[k];
    if (GEOMETRIC_KINDS.has(st.kind)) {
      if (lastGeom && lastGeom.directPrev) {
        // Непосредственно предыдущий шаг тоже геометрический: линия обязана быть непрерывной.
        if (st.level !== lastGeom.level) {
          metrics.breaks++;
          pushStepError(errors, 'geometric_level_jump', `Телепортация между шагами #${lastGeom.index} (уровень ${lastGeom.level}) и #${i} (уровень ${st.level}).`, { step: i });
        } else {
          const a = lastGeom.last;
          const b = st.points[0];
          if (isPoint(a) && isPoint(b) && dist(a, b) > COORD_EPS) {
            metrics.breaks++;
            pushStepError(errors, 'geometric_step_break', `Разрыв между шагами #${lastGeom.index}→#${i}: [${a}] ≠ [${b}] (Δ=${round2(dist(a, b))}).`, { step: i, previousStep: lastGeom.index, delta: round2(dist(a, b)) });
          }
        }
      } else if (lastGeom && !lastGeom.directPrev) {
        // Между геометрическими шагами был неграфический шаг (vertical/guide/gap/exit/gate/stop).
        // После вертикали или guide/gap следующий геометрический шаг обязан начинаться на уровне прибытия.
        if (lastGeom.bridge) {
          const bridge = lastGeom.bridge;
          if (bridge.kind === 'stairs' || bridge.kind === 'lift' || bridge.kind === 'exit') {
            if (bridge.level !== st.level) {
              metrics.breaks++;
              pushStepError(errors, 'level_break_after_vertical', `После шага #${bridge.index} (${bridge.kind}) уровень ${st.level} ≠ уровню прибытия ${bridge.level}.`, { step: i });
            }
          }
        }
      }
      lastGeom = {
        index: i,
        level: st.level,
        first: st.points[0],
        last: st.points[st.points.length - 1],
        directPrev: true,
        bridge: null,
      };
    } else {
      if (lastGeom) {
        lastGeom.directPrev = false;
        lastGeom.bridge = { kind: st.kind, index: i, level: st.level, from: st.from, to: st.to };
      }
      // keep accumulating latest bridge; consecutive non-graphic steps overwrite bridge with last one
    }
  }

  // 4. Целевой узел и резервный «ориентир этажа».
  if (opts.requireTarget) {
    if (fromId && !metrics.sourceMatched) {
      pushStepError(errors, 'route_start_not_source', `Маршрут начинается не в «${fromId}», а в «${metrics.firstStepFrom}».`);
    }
    if (toId && !metrics.targetMatched) {
      pushStepError(errors, 'route_end_not_target', `Маршрут заканчивается не в «${toId}», а в «${metrics.lastStepTo}».`);
    }
  }
  if ((fromId && !metrics.sourceMatched) || (toId && !metrics.targetMatched)) {
    metrics.landingFallback = true;
    if (!opts.requireTarget) {
      warnings.push({
        code: 'landing_fallback',
        message: `Маршрут ${fromId || '?'} → ${toId || '?'} не доходит до целевого узла (${metrics.firstStepFrom} → ${metrics.lastStepTo}).`,
      });
    }
  }

  // 5. Внутренний маршрут ГУК: без улицы/КПП/выходов наружу.
  if (internalGuk) {
    for (let k = 0; k < validSteps.length; k++) {
      const { step: st, index: i } = validSteps[k];
      if (st.kind === 'gate') {
        pushStepError(errors, 'gate_inside_guk', `Шаг КПП #${i} внутри маршрута ГУК→ГУК.`, { step: i });
      }
      if (st.kind === 'street') {
        pushStepError(errors, 'street_inside_guk', `Шаг street #${i} внутри маршрута ГУК→ГУК.`, { step: i });
      }
      if (st.kind === 'exit') {
        const a = model.index.byId.get(st.from);
        const b = model.index.byId.get(st.to);
        const streetNode = (a && a.sheet === 0) ? a : (b && b.sheet === 0 ? b : null);
        const prev = k > 0 ? validSteps[k - 1].step : null;
        const next = k + 1 < validSteps.length ? validSteps[k + 1].step : null;
        const adjacentYard = (prev && prev.kind === 'yard') || (next && next.kind === 'yard');
        const yardOk = streetNode && model.index.yardNodes.has(streetNode.id);
        if (!(yardOk && adjacentYard)) {
          pushStepError(errors, 'exit_outside_inside_guk', `Шаг exit #${i} (${st.from}→${st.to}) внутри ГУК ведёт не во двор (yard=${!!yardOk}, adjacentYard=${!!adjacentYard}).`, { step: i });
        }
      }
      if (st.kind === 'yard') {
        if (st.level !== 0) {
          pushStepError(errors, 'yard_not_level0', `Шаг yard #${i}: level ${st.level} ≠ 0.`, { step: i });
        }
      }
      for (const id of [st.from, st.to]) {
        if (!model.index.insideIds.has(id)) {
          pushStepError(errors, 'outside_node_inside_guk', `Шаг #${i} (${st.kind}) использует внешний узел ${id} внутри маршрута ГУК→ГУК.`, { step: i, node: id });
        }
      }
    }
  }

  return { ok: errors.length === 0, errors, warnings, metrics, internalGuk };
}

// Компактная сводка маршрута для отчётов (без полных шагов).
export function routeSummary(route, audit) {
  return {
    status: route.status,
    message: route.message,
    stepCount: Array.isArray(route.steps) ? route.steps.length : 0,
    gateIds: route.gateIds || [],
    kinds: Array.isArray(route.steps) ? route.steps.map((s) => s.kind) : [],
    firstFrom: route.steps && route.steps[0] ? route.steps[0].from : null,
    lastTo: route.steps && route.steps.length ? route.steps[route.steps.length - 1].to : null,
    auditOk: audit.ok,
    auditErrors: audit.errors,
    warnings: audit.warnings,
    metrics: {
      geometricCount: audit.metrics.geometricCount,
      verticalCount: audit.metrics.verticalCount,
      guideCount: audit.metrics.guideCount,
      gapCount: audit.metrics.gapCount,
      exitCount: audit.metrics.exitCount,
      streetCount: audit.metrics.streetCount,
      gateCount: audit.metrics.gateCount,
      maxSegment: round2(audit.metrics.maxSegment),
      breaks: audit.metrics.breaks,
      targetMatched: audit.metrics.targetMatched,
      sourceMatched: audit.metrics.sourceMatched,
      landingFallback: audit.metrics.landingFallback,
      startPoint: audit.metrics.startPoint,
      endPoint: audit.metrics.endPoint,
      firstStepKind: audit.metrics.firstStepKind,
      lastStepKind: audit.metrics.lastStepKind,
      levels: audit.metrics.levels,
    },
  };
}

export function runRoute(model, fromId, toId, options = {}) {
  const route = planJourney(model.index, [fromId, toId], options.planOptions || {});
  const audit = auditRoute(model, route, {
    fromId,
    toId,
    requireTarget: !!options.requireTarget,
    internalGuk: options.internalGuk,
  });
  return { route, audit, summary: routeSummary(route, audit) };
}

export function normalizeIdList(ids) {
  return [...new Set(ids)].sort((a, b) => String(a).localeCompare(String(b)));
}
