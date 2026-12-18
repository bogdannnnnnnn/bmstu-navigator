// Проверка целостности координат, порогов и поиска по реальным данным навигатора.
// Запуск: node --test navigator/tests/map-coordinates.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildJourneyIndex, searchJourney } from '../public/js/journey.js';
import { normalizeLevel, collectLabels } from '../public/js/floor3d.js';
import { sheetImageUrl, SCHEME_SHEETS, SCHEME120_FOOTPRINT } from '../public/js/atlas-api.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const publicDir = path.join(root, 'public');

const EXPECTED_LEVELS = [78, 97, 99, 103, 120, 121];
const NET_FILES = ['guk', 'tower', 'ulk', 'street', 'other'];
// Центры комнат проверяются в пикселях листа, пороги — в единицах листа (1 unit = interiors.unit px).
const CENTER_TOLERANCE_PX = 1;
const DOOR_TOLERANCE_UNITS = 1;
const EPS = 1e-9;

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

const interiorsIndex = readJson(path.join(publicDir, 'interiors', 'index.json'));
const levels = (interiorsIndex.levels || []).map(Number);
const interiorsByLevel = new Map(
  levels.map((level) => [level, readJson(path.join(publicDir, 'interiors', `${level}.json`))]),
);

const chunkRecords = NET_FILES.map((name) => ({
  name,
  chunk: readJson(path.join(publicDir, 'network', `${name}.json`)),
}));
const chunks = chunkRecords.map((record) => record.chunk);

const atlasIndex = readJson(path.join(publicDir, 'atlas', 'index.json'));
const composites = readJson(path.join(publicDir, 'data', 'composites.json'));
const journeyIndex = buildJourneyIndex(chunks, atlasIndex, composites);

const measuredRooms = [];
for (const { name, chunk } of chunkRecords) {
  for (const node of chunk.nodes || []) {
    if (node && node.kind === 'room' && levels.includes(Number(node.sheet))) {
      measuredRooms.push({ file: name, node, sheet: Number(node.sheet) });
    }
  }
}

function validPoint(point) {
  return Array.isArray(point)
    && point.length >= 2
    && Number.isFinite(point[0])
    && Number.isFinite(point[1]);
}

function validSegment(segment) {
  return Array.isArray(segment)
    && segment.length >= 4
    && Number.isFinite(segment[0])
    && Number.isFinite(segment[1])
    && Number.isFinite(segment[2])
    && Number.isFinite(segment[3]);
}

// На 97 и 99 у номеров в сети есть конечная «л», которой нет в имени комнаты interiors.
function roomNameKey(sheet, value) {
  const text = String(value == null ? '' : value);
  return sheet === 97 || sheet === 99 ? text.replace(/л$/u, '') : text;
}

function pointSegmentDistance(point, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthSq = dx * dx + dy * dy;
  let t = lengthSq === 0 ? 0 : ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / lengthSq;
  t = Math.max(0, Math.min(1, t));
  const qx = a[0] + t * dx;
  const qy = a[1] + t * dy;
  return Math.hypot(point[0] - qx, point[1] - qy);
}

function pointInPolygon(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i][0];
    const yi = polygon[i][1];
    const xj = polygon[j][0];
    const yj = polygon[j][1];
    const crosses = (yi > point[1]) !== (yj > point[1]);
    if (crosses && point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function validPolygon(polygon) {
  return Array.isArray(polygon)
    && polygon.length >= 3
    && polygon.every((p) => validPoint(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));
}

// Расстояние от точки до многоугольника: 0 внутри/на границе, иначе до ближайшего ребра.
function distanceToPolygon(point, polygon) {
  if (pointInPolygon(point, polygon)) return 0;
  let best = Infinity;
  for (let i = 0; i < polygon.length; i++) {
    const next = (i + 1) % polygon.length;
    best = Math.min(best, pointSegmentDistance(point, polygon[i], polygon[next]));
  }
  return best;
}

function nearestDoorDistance(point, doors) {
  let best = null;
  for (let i = 0; i < doors.length; i++) {
    const door = doors[i];
    if (!validSegment(door)) continue;
    const distance = pointSegmentDistance(point, [door[0], door[1]], [door[2], door[3]]);
    if (!best || distance < best.distance) {
      best = { index: i, distance, segment: [door[0], door[1], door[2], door[3]] };
    }
  }
  return best;
}

function sheetUnit(interior) {
  const unit = interior && interior.unit;
  return Number.isFinite(unit) && unit > 0 ? unit : null;
}

// Порог measured в px, допуск задан в unit; unit листа переводит px в unit (px / unit).
function measureDoorDistance(point, doors, unit) {
  if (!validPoint(point)) return { error: 'invalid-point' };
  if (!Number.isFinite(unit) || unit <= 0) return { error: 'invalid-unit' };
  if (!Array.isArray(doors) || doors.length === 0) return { error: 'no-doors' };
  const nearest = nearestDoorDistance(point, doors);
  if (!nearest) return { error: 'no-valid-doors' };
  const px = nearest.distance;
  const units = px / unit;
  return {
    ...nearest,
    px,
    units,
    unit,
    within: units <= DOOR_TOLERANCE_UNITS + EPS,
  };
}

function fmt(value) {
  return Number.isFinite(value) ? value.toFixed(2) : String(value);
}

test('interiors/index.json содержит ровно шесть проверяемых листов', () => {
  assert.deepEqual(
    levels.slice().sort((a, b) => a - b),
    EXPECTED_LEVELS,
    `Ожидались листы ${EXPECTED_LEVELS.join(', ')}, получены: ${levels.join(', ')}`,
  );
});

test('1. center каждой комнаты попадает в свой polygon interiors.rooms (допуск 1 px)', () => {
  const failures = [];
  let checked = 0;
  for (const { file, node, sheet } of measuredRooms) {
    const id = node.id ?? '(без id)';
    const prefix = `[лист ${sheet}] ${file} ${id} (label ${JSON.stringify(node.label ?? null)})`;
    if (!validPoint(node.center)) {
      failures.push(`${prefix}: отсутствует корректный center`);
      continue;
    }
    const interior = interiorsByLevel.get(sheet);
    const roomKey = roomNameKey(sheet, node.label);
    const rooms = (interior.rooms || []).filter(
      (room) => room && roomNameKey(sheet, room.name) === roomKey,
    );
    if (rooms.length === 0) {
      failures.push(`${prefix}: не найдена interiors.room с name=${JSON.stringify(roomKey)}`);
      continue;
    }
    if (rooms.length > 1) {
      failures.push(`${prefix}: найдено ${rooms.length} interiors.room с name=${JSON.stringify(roomKey)}`);
      continue;
    }
    const polygon = rooms[0].polygon;
    if (!validPolygon(polygon)) {
      failures.push(`${prefix}: некорректный polygon у interiors.room ${JSON.stringify(rooms[0].name)}`);
      continue;
    }
    const distance = distanceToPolygon(node.center, polygon);
    checked++;
    if (!(distance <= CENTER_TOLERANCE_PX + EPS)) {
      failures.push(
        `${prefix}: center [${node.center[0]}, ${node.center[1]}] вне polygon комнаты `
        + `${JSON.stringify(rooms[0].name)} на ${fmt(distance)} px (допуск ${CENTER_TOLERANCE_PX} px)`,
      );
    }
  }
  assert.ok(measuredRooms.length > 0, 'Не найдено ни одной измеряемой комнаты');
  assert.equal(
    failures.length,
    0,
    `Нарушения попадания center в polygon: ${failures.length} из ${measuredRooms.length} комнат `
      + `(проверено геометрически ${checked}):\n${failures.join('\n')}`,
  );
});

test('interiors.unit конечный и > 0 для каждого проверяемого листа', () => {
  const failures = [];
  for (const level of levels) {
    const interior = interiorsByLevel.get(level);
    const unit = interior && interior.unit;
    if (!Number.isFinite(unit) || unit <= 0) {
      failures.push(`лист ${level}: interiors.unit=${JSON.stringify(unit)} (ожидалось конечное число > 0)`);
    }
  }
  assert.equal(
    failures.length,
    0,
    `Некорректный interiors.unit (${failures.length}):\n${failures.join('\n')}`,
  );
});

test('калибровка: center в px (1 px), пороги в unit (1 unit = interiors.unit px)', () => {
  const unit = 25;
  const doors = [[0, 0, 0, 10]];
  const polygon = [[0, 0], [10, 0], [10, 10], [0, 10]];

  // Центры: допуск ровно 1 px листа, unit к ним не применяется.
  assert.ok(distanceToPolygon([10.9, 5], polygon) <= CENTER_TOLERANCE_PX + EPS);
  assert.ok(distanceToPolygon([11, 5], polygon) <= CENTER_TOLERANCE_PX + EPS);
  assert.ok(!(distanceToPolygon([11.01, 5], polygon) <= CENTER_TOLERANCE_PX + EPS));

  // Пороги: 24 px при unit=25 — это 0.96 unit (< 1), хотя больше 1 px.
  const near = measureDoorDistance([24, 5], doors, unit);
  assert.equal(near.error, undefined);
  assert.equal(near.px, 24);
  assert.equal(near.units, 24 / 25);
  assert.equal(near.within, true);

  // Граница допуска: ровно 1 unit = 25 px проходит, чуть больше — нет.
  const boundary = measureDoorDistance([25, 5], doors, unit);
  assert.equal(boundary.units, 1);
  assert.equal(boundary.within, true);
  const over = measureDoorDistance([25.01, 5], doors, unit);
  assert.ok(over.units > DOOR_TOLERANCE_UNITS);
  assert.equal(over.within, false);

  // Некорректный unit не должен пропускать проверку.
  for (const badUnit of [NaN, Infinity, 0, -5, null, undefined, '25']) {
    assert.equal(measureDoorDistance([0, 0], doors, badUnit).error, 'invalid-unit');
  }
});

test('2a. point комнат access:"door" не дальше 1 unit от реального порога interiors.doors', () => {
  const failures = [];
  const maxBySheet = new Map();
  let checked = 0;
  for (const { file, node, sheet } of measuredRooms) {
    if (node.access !== 'door') continue;
    const prefix = `[лист ${sheet}] ${file} ${node.id} (label ${JSON.stringify(node.label ?? null)})`;
    if (!validPoint(node.point)) {
      failures.push(`${prefix}: отсутствует корректный point`);
      continue;
    }
    const interior = interiorsByLevel.get(sheet);
    const doors = (interior && interior.doors) || [];
    if (doors.length === 0) {
      failures.push(`${prefix}: в interiors.doors листа ${sheet} нет порогов`);
      continue;
    }
    const unit = sheetUnit(interior);
    if (unit === null) {
      failures.push(
        `${prefix}: interiors.unit=${JSON.stringify(interior && interior.unit)} не конечный и > 0`,
      );
      continue;
    }
    const measured = measureDoorDistance(node.point, doors, unit);
    checked++;
    if (measured.error) {
      failures.push(`${prefix}: ${measured.error} (interiors.doors листа ${sheet})`);
      continue;
    }
    const prevMax = maxBySheet.get(sheet);
    if (!prevMax || measured.units > prevMax.units) {
      maxBySheet.set(sheet, {
        id: node.id, px: measured.px, units: measured.units, unit,
      });
    }
    if (!measured.within) {
      failures.push(
        `${prefix}: point [${node.point[0]}, ${node.point[1]}] дальше ${fmt(measured.px)} px = `
        + `${fmt(measured.units)} unit (interiors.unit=${fmt(unit)} px) от ближайшего `
        + `interiors.doors[${measured.index}] ${JSON.stringify(measured.segment)} `
        + `(допуск ${DOOR_TOLERANCE_UNITS} unit = ${fmt(unit)} px)`,
      );
    }
  }
  const maxima = levels.map((sheet) => {
    const max = maxBySheet.get(sheet);
    return max
      ? `лист ${sheet}: ${fmt(max.px)} px = ${fmt(max.units)} unit (${max.id}, unit=${fmt(max.unit)} px)`
      : `лист ${sheet}: нет измерений`;
  });
  assert.ok(measuredRooms.length > 0, 'Не найдено ни одной измеряемой комнаты');
  assert.equal(
    failures.length,
    0,
    `Нарушения порога .point у access:"door": ${failures.length} (проверено ${checked}); `
      + `максимум по листам: ${maxima.join('; ')}:\n${failures.join('\n')}`,
  );
});

test('2b. doorPoint рёбер walk не дальше 1 unit от реального порога interiors.doors', () => {
  const failures = [];
  const maxBySheet = new Map();
  let checked = 0;
  for (const { name, chunk } of chunkRecords) {
    const nodesById = new Map((chunk.nodes || []).map((node) => [node.id, node]));
    for (const edge of chunk.edges || []) {
      if (!edge || edge.kind !== 'walk' || edge.doorPoint == null) continue;
      const edgeLabel = `[${name}] ${edge.a}—${edge.b}`;
      const a = nodesById.get(edge.a);
      const b = nodesById.get(edge.b);
      const endpointSheets = [a?.sheet, b?.sheet].map(Number).filter(Number.isFinite);
      if (!endpointSheets.some((sheet) => levels.includes(sheet))) continue;
      if (!a || !b) {
        failures.push(`${edgeLabel}: не найден конец ребра с doorPoint [${edge.doorPoint}]`);
        continue;
      }
      if (Number(a.sheet) !== Number(b.sheet)) {
        failures.push(`${edgeLabel}: walk с doorPoint соединяет разные листы ${a.sheet} и ${b.sheet}`);
        continue;
      }
      const sheet = Number(a.sheet);
      if (!levels.includes(sheet)) continue;
      if (!validPoint(edge.doorPoint)) {
        failures.push(`${edgeLabel}: некорректный doorPoint ${JSON.stringify(edge.doorPoint)}`);
        continue;
      }
      const interior = interiorsByLevel.get(sheet);
      const doors = (interior && interior.doors) || [];
      if (doors.length === 0) {
        failures.push(`${edgeLabel}: в interiors.doors листа ${sheet} нет порогов`);
        continue;
      }
      const unit = sheetUnit(interior);
      if (unit === null) {
        failures.push(
          `${edgeLabel} [лист ${sheet}]: interiors.unit=${JSON.stringify(interior && interior.unit)} `
          + 'не конечный и > 0',
        );
        continue;
      }
      const measured = measureDoorDistance(edge.doorPoint, doors, unit);
      checked++;
      if (measured.error) {
        failures.push(`${edgeLabel} [лист ${sheet}]: ${measured.error}`);
        continue;
      }
      const prevMax = maxBySheet.get(sheet);
      if (!prevMax || measured.units > prevMax.units) {
        maxBySheet.set(sheet, {
          id: `${edge.a}—${edge.b}`, px: measured.px, units: measured.units, unit,
        });
      }
      if (!measured.within) {
        failures.push(
          `${edgeLabel} [лист ${sheet}]: doorPoint [${edge.doorPoint[0]}, ${edge.doorPoint[1]}] дальше `
          + `${fmt(measured.px)} px = ${fmt(measured.units)} unit (interiors.unit=${fmt(unit)} px) `
          + `от ближайшего interiors.doors[${measured.index}] ${JSON.stringify(measured.segment)} `
          + `(допуск ${DOOR_TOLERANCE_UNITS} unit = ${fmt(unit)} px)`,
        );
      }
    }
  }
  const maxima = levels.map((sheet) => {
    const max = maxBySheet.get(sheet);
    return max
      ? `лист ${sheet}: ${fmt(max.px)} px = ${fmt(max.units)} unit (${max.id}, unit=${fmt(max.unit)} px)`
      : `лист ${sheet}: нет doorPoint`;
  });
  assert.equal(
    failures.length,
    0,
    `Нарушения порога .doorPoint у walk: ${failures.length} (проверено ${checked}); `
      + `максимум по листам: ${maxima.join('; ')}:\n${failures.join('\n')}`,
  );
});

test('3a. buildJourneyIndex: нет defects и отсутствующих уровней', () => {
  const defectLines = journeyIndex.defects.map((defect) => {
    const where = [];
    if (defect.id) where.push(defect.id);
    if (defect.a || defect.b) where.push(`${defect.a ?? '?'}—${defect.b ?? '?'}`);
    return `${defect.code}${where.length ? ` [${where.join('; ')}]` : ''}: ${defect.message}`;
  });
  const missingLevels = [];
  for (const { name, chunk } of chunkRecords) {
    for (const node of chunk.nodes || []) {
      const sheet = Number(node?.sheet);
      if (!Number.isFinite(sheet) || sheet === 0) continue;
      if (!journeyIndex.sheetInfo.has(sheet)) {
        missingLevels.push(`[${name}] ${node.id}: лист ${sheet} отсутствует в sheetInfo (atlas/index.json)`);
      }
    }
  }
  for (const level of levels) {
    if (!journeyIndex.sheetInfo.has(level)) {
      missingLevels.push(`interiors/index.json: лист ${level} отсутствует в sheetInfo (atlas/index.json)`);
    }
  }
  assert.equal(
    journeyIndex.defects.length,
    0,
    `buildJourneyIndex вернул defects (${journeyIndex.defects.length}):\n${defectLines.join('\n')}`,
  );
  assert.equal(
    missingLevels.length,
    0,
    `Отсутствующие уровни (${missingLevels.length}):\n${missingLevels.join('\n')}`,
  );
});

// ── Лист 120: 43 именованных помещения, реальные id сети, сборка 9103 ──
const allNetNodes = [];
const allNetChunks = [];
{
  const netDir = path.join(publicDir, 'network');
  for (const file of fs.readdirSync(netDir).filter((f) => f.endsWith('.json')).sort()) {
    const doc = readJson(path.join(netDir, file));
    allNetChunks.push(doc);
    for (const node of doc.nodes || []) if (node && typeof node === 'object') allNetNodes.push({ file, node });
  }
}
const allNetworkIndex = buildJourneyIndex(allNetChunks, atlasIndex, composites);

// Контракт .studio/nav-ref/p9/120.md: технический nodeId полигона (со старыми пропусками) → имя на карте.
const SCHEME120_ROOMS = {
  'u:120:3': '300аю', 'u:120:6': '300ю', 'u:120:8': '302ю', 'u:120:9': '304ю',
  'u:120:10': '306ю', 'u:120:11': '308ю', 'u:120:12': '310ю', 'u:120:13': '312ю',
  'u:120:15': '316ю', 'u:120:16': 'Столовая', 'u:120:19': '301ю', 'u:120:20': '303ю',
  'u:120:21': '303аю', 'u:120:23': '305ю', 'u:120:24': '307ю', 'u:120:26': '309ю',
  'u:120:27': '311ю', 'u:120:62': 'Ж', 'u:120:63': '313юа', 'u:120:29': '313ю',
  'u:120:30': '315ю', 'u:120:31': '317ю', 'u:120:32': '319ю', 'u:120:33': '321ю',
  'u:120:34': '323ю', 'u:120:35': '318ю', 'u:120:38': '320ю', 'u:120:40': '320.1ю',
  'u:120:41': '328ю', 'u:120:42': '330ю', 'u:120:43': '330юа', 'u:120:46': '336ю',
  'u:120:48': '325ю', 'u:120:49': '325юв', 'u:120:50': '327ю', 'u:120:51': '329ю',
  'u:120:52': '331ю', 'u:120:53': '333ю', 'u:120:54': '335ю', 'u:120:55': '337ю',
  'u:120:56': '339ю', 'u:120:58': '339аю', 'u:120:59': '345',
};
// Восемь прежних id расписания отданы самим комнатам вместо floorOnly-дублей.
const SCHEME120_SCHEDULE = {
  '300аю': 'l:22:300аю', '306ю': 'l:22:306ю', '309ю': 'l:22:309ю', '329ю': 'l:22:329ю',
  '330юа': 'l:22:330аю', '331ю': 'l:22:331ю', '333ю': 'l:22:333ю', '335ю': 'l:22:335ю',
};
const SCHEME120_SPECIAL_IDS = { '339ю': 'poi:120:339ю', 'Столовая': 'p:120:cafe', 'Ж': 'p:120:wc' };
const scheme120IdFor = (name) => SCHEME120_SCHEDULE[name] || SCHEME120_SPECIAL_IDS[name] || `p:120:${name}`;
const SCHEME120_NAMES = Object.values(SCHEME120_ROOMS).sort((a, b) => a.localeCompare(b, 'ru'));
const shownName = (n) => String(n && (n.displayLabel || n.label) || '').trim();
const aliasesLower = (n) => (Array.isArray(n && n.aliases) ? n.aliases : []).map((a) => String(a).trim().toLowerCase());

test('120: interiors/120.json — 43 именованных помещения с техническими u:120:N (с пропусками), центры внутри polygon', () => {
  const inter = interiorsByLevel.get(120);
  assert.ok(inter, 'лист 120 есть в interiors/index.json');
  assert.equal(Number(inter.w), 4096, 'ширина листа 120');
  assert.equal(Number(inter.h), 3512, 'высота листа 120');
  const rooms = inter.rooms || [];
  const named = rooms.filter((r) => r && String(r.name == null ? '' : r.name).trim() !== '');
  assert.equal(named.length, 43, `именованных помещений 43 (получено ${named.length})`);
  const byNode = new Map();
  for (const room of named) {
    const nodeId = String(room.nodeId || '');
    assert.match(nodeId, /^u:120:\d+$/, `${room.name}: технический nodeId u:120:N сохранён`);
    assert.ok(!byNode.has(nodeId), `${nodeId}: nodeId не повторяется`);
    byNode.set(nodeId, String(room.name).trim());
  }
  assert.deepEqual([...byNode.keys()].sort((a, b) => Number(a.split(':').pop()) - Number(b.split(':').pop())).map((k) => [k, byNode.get(k)]),
    Object.entries(SCHEME120_ROOMS).sort((a, b) => Number(a[0].split(':').pop()) - Number(b[0].split(':').pop())),
    'точное соответствие u:120:N ↔ имя на карте (включая u62 «Ж», u63 «313юа», u49 «325юв»)');
  assert.ok(!byNode.has('u:120:1') && !byNode.has('u:120:2'), 'пропуски старых технических id сохранены');
  assert.ok(!named.some((r) => String(r.name).includes('300а.2ю')), '300а.2ю на листе 120 отсутствует');
  for (const room of rooms) {
    assert.ok(validPolygon(room.polygon), `${room.nodeId || room.name || 'подсобка'}: корректный polygon`);
    assert.ok(validPoint(room.center), `${room.nodeId || room.name || 'подсобка'}: корректный center`);
  }
  for (const room of named) {
    const dist = distanceToPolygon(room.center, room.polygon);
    assert.ok(dist <= CENTER_TOLERANCE_PX + EPS, `${room.nodeId} (${room.name}): center внутри своего polygon (${fmt(dist)} px)`);
  }
});

test('120: сеть — 43 подтверждённых помещения с реальными id, center = центр комнаты, point = порог из doors, алиасы', () => {
  const inter = interiorsByLevel.get(120);
  const roomByNode = new Map((inter.rooms || []).filter((r) => r && r.nodeId).map((r) => [String(r.nodeId), r]));
  const roomByName = new Map([...roomByNode.values()].filter((r) => String(r.name || '').trim()).map((r) => [String(r.name).trim(), r]));
  // Старые технические u:120:N и «?» в сети листа 120 больше не используются.
  for (const { file, node } of allNetNodes) {
    assert.ok(!/^u:120:\d+$/.test(String(node.id || '')), `[${file}] ${node.id}: старый технический id убран из сети`);
  }
  const sheetAll = allNetNodes.filter((x) => Number(x.node.sheet) === 120).map((x) => x.node);
  assert.equal(sheetAll.filter((n) => n.uncertain === true).length, 0, 'на листе 120 нет uncertain-«?»');
  const nodes = [...allNetworkIndex.byId.values()].filter((n) => Number(n.sheet) === 120
    && ['room', 'poi'].includes(n.kind) && n.floorOnly !== true && !n.uncertain);
  assert.equal(nodes.length, 43, `на листе 120 ровно 43 выбираемых помещения (получено ${nodes.length})`);
  const byShown = new Map(nodes.map((n) => [shownName(n), n]));
  assert.equal(byShown.size, 43, 'имена на листе 120 уникальны');
  assert.deepEqual([...byShown.keys()].sort((a, b) => a.localeCompare(b, 'ru')), SCHEME120_NAMES, 'состав имён совпадает с картой (различия 319/319ю, 330ю/330юа и т.д. сохранены)');
  for (const name of SCHEME120_NAMES) {
    const n = byShown.get(name);
    assert.ok(n, `нет узла «${name}»`);
    assert.equal(n.id, scheme120IdFor(name), `${name}: реальный id сети`);
    assert.equal(n.kind, 'room', `${name}: полноценная комната`);
    assert.equal(n.access, 'door', `${name}: доступ через реальную дверь`);
    assert.equal(Number(n.building), 22, `${name}: корпус 22`);
    assert.equal(Number(n.floor), 3, `${name}: 3 этаж`);
    assert.equal(n.floorOnly === true, false, `${name}: не floorOnly-заглушка`);
    // center — из полигона комнаты (совпадает с именем на карте), а не дверь/старая точка ориентира.
    const room = roomByName.get(name);
    assert.ok(room, `${name}: комната в interiors/120.json`);
    assert.ok(validPoint(n.center), `${name}: center корректен`);
    const dc = Math.hypot(n.center[0] - room.center[0], n.center[1] - room.center[1]);
    assert.ok(dc <= 0.01, `${name}: center сети [${n.center}] совпадает с центром полигона [${room.center}] (Δ=${dc.toFixed(4)} px)`);
    assert.equal(n.nodeId, undefined, `${name}: сеть не подменяет технический nodeId`);
    // point — реальный порог из interiors.doors (середина отрезка); у Столовой открытый вход (423,2928).
    assert.ok(validPoint(n.point), `${name}: point корректен`);
    if (name === 'Столовая') {
      const dOpen = Math.hypot(n.point[0] - 423, n.point[1] - 2928);
      assert.ok(dOpen <= 1, `Столовая: открытый вход [${n.point}] ≈ [423, 2928] (Δ=${dOpen.toFixed(3)} px)`);
    } else {
      let bestDoor = Infinity;
      for (const sg of inter.doors || []) {
        const mx = (sg[0] + sg[2]) / 2, my = (sg[1] + sg[3]) / 2;
        bestDoor = Math.min(bestDoor, Math.hypot(n.point[0] - mx, n.point[1] - my));
      }
      assert.ok(bestDoor <= 1, `${name}: point [${n.point}] — порог из doors (Δ=${bestDoor.toFixed(3)} px)`);
    }
  }
  // Восемь id расписания: по одному узлу на id, без floorOnly-дубля в letters.
  for (const [name, id] of Object.entries(SCHEME120_SCHEDULE)) {
    const hits = allNetNodes.filter((x) => String(x.node.id) === id);
    assert.equal(hits.length, 1, `${id}: ровно один узел в сети (без дубля floorOnly)`);
    assert.equal(Number(hits[0].node.sheet), 120, `${id}: лист 120`);
    assert.notEqual(hits[0].node.floorOnly, true, `${id}: не floorOnly`);
    assert.equal(shownName(hits[0].node), name, `${id}: подпись ${name}`);
  }
  // 339ю — id комнаты, алиас «Студенческий совет»; 345 — подпись строго «345» и алиасы; 330юа — алиас «330аю».
  assert.ok(aliasesLower(byShown.get('330юа')).includes('330аю'), '330юа: алиас 330аю');
  assert.ok(aliasesLower(byShown.get('339ю')).includes('студенческий совет'), '339ю: алиас «Студенческий совет»');
  for (const al of ['читальный зал', '345 гук', '345ю']) assert.ok(aliasesLower(byShown.get('345')).includes(al), `345: алиас «${al}»`);
  assert.ok(!aliasesLower(byShown.get('345')).includes('345э'), '345 не путается с 345э');
  for (const [name, al] of [['313юа', '313аю'], ['325юв', '325вю'], ['339аю', '339юа']]) {
    assert.ok(aliasesLower(byShown.get(name)).includes(al), `${name}: алиас «${al}»`);
  }
  assert.ok(aliasesLower(byShown.get('Столовая')).includes('столовая южного крыла'), 'Столовая: алиас «столовая южного крыла»');
  for (const al of ['женский туалет', 'санузел ж']) assert.ok(aliasesLower(byShown.get('Ж')).includes(al), `Ж: алиас «${al}»`);
  // 300а.2ю остаётся только этажом (floorOnly), не дверью листа 120.
  const noDoor = [...allNetworkIndex.byId.values()].filter((n) => Number(n.sheet) === 120
    && [shownName(n), ...(n.aliases || [])].some((v) => String(v).includes('300а.2ю')));
  assert.equal(noDoor.length, 0, '300а.2ю не привязана к двери листа 120');
  // Поиск: каждое имя и вариант «330аю» находят узел своей комнаты.
  const misses = [];
  for (const name of SCHEME120_NAMES) {
    const want = scheme120IdFor(name);
    const found = searchJourney(allNetworkIndex, name, 12);
    if (!found.some((item) => item && item.id === want)) misses.push(`${name} → ${want} (получено: ${found.map((x) => x.id).join(', ') || '—'})`);
  }
  for (const q of ['330аю', '345ю', 'читальный зал', 'Студенческий совет']) {
    const want = q === '330аю' ? 'l:22:330аю' : (q === '345ю' || q === 'читальный зал') ? 'p:120:345' : 'poi:120:339ю';
    const found = searchJourney(allNetworkIndex, q, 12);
    if (!found.some((item) => item && item.id === want)) misses.push(`«${q}» → ${want} (получено: ${found.map((x) => x.id).join(', ') || '—'})`);
  }
  assert.equal(misses.length, 0, `Поиск не нашёл помещения листа 120:\n${misses.join('\n')}`);
});

test('9103: 43 именованных помещения 120 — ручная часть, .clip шва X=6944.56, метки по имени комнаты (id сети ≠ nodeId)', () => {
  assert.deepEqual([...SCHEME_SHEETS], [120]);
  assert.deepEqual(SCHEME120_FOOTPRINT.map((r) => [...r]), [[0, 380, 3954, 3512], [3180, 0, 3954, 380], [3954, 0, 3995, 950]]);
  const comp = composites.composites.find((c) => Number(c.id) === 9103);
  assert.ok(comp, 'сборка 9103 в composites.json');
  const towerPart = comp.parts.find((p) => p.role === 'tower');
  const XL = towerPart.offset[0] + composites.anchors.left[0];
  const XR = towerPart.offset[0] + composites.anchors.right[0];
  assert.equal(XL, 6944.56, 'шов с высоткой 77 — строго X=6944.56');
  const dims = new Map();
  for (const b of atlasIndex.buildings) for (const l of b.levels) dims.set(Number(l.id), [l.w, l.h]);
  const clipFor = (role) => (role === 'south' ? { x1: XL } : role === 'tower' ? { x0: XL, x1: XR } : role === 'north' ? { x0: XR } : undefined);
  // netRooms как в app.js: узлы листа 120 из индекса сети (после канона расписания).
  const net120 = [...allNetworkIndex.byId.values()]
    .filter((n) => Number(n.sheet) === 120 && ['room', 'poi'].includes(n.kind) && n.floorOnly !== true)
    .map((n) => {
      const c = n.center || n.point;
      const uncertain = !!n.uncertain;
      const name = uncertain ? '?' : String(n.displayLabel || n.label || '').trim();
      const aliases = [];
      for (const v of [n.label, n.displayLabel, ...(Array.isArray(n.aliases) ? n.aliases : [])]) {
        const s = typeof v === 'string' ? v.trim() : '';
        if (s && s !== '?' && !aliases.includes(s)) aliases.push(s);
      }
      return {
        id: n.id, sheet: 120, name, center: [Number(c[0]), Number(c[1])], uncertain, inferred: !!n.inferred,
        ...(aliases.length ? { aliases } : {}),
      };
    })
    .filter((n) => n.uncertain || n.name);
  assert.equal(net120.length, 43, `в netRooms 120 — 43 именованные метки (получено ${net120.length})`);
  assert.equal(net120.filter((n) => n.uncertain).length, 0, 'в netRooms 120 нет «?»');
  const parts = comp.parts.map((p) => {
    const geo = readJson(path.join(publicDir, 'atlas', `${p.level}.json`));
    const dimsPair = dims.get(Number(p.level));
    const inter = interiorsByLevel.get(Number(p.level));
    return {
      w: geo.w || (dimsPair && dimsPair[0]), h: geo.h || (dimsPair && dimsPair[1]),
      walls: geo.walls || [], slabs: geo.slabs || [],
      imageUrl: sheetImageUrl(p.level),
      offset: p.offset, scale: p.scale,
      rotate: Number.isFinite(Number(p.rotate)) ? Number(p.rotate) : 0,
      clip: clipFor(p.role),
      interior: inter || undefined,
      netRooms: Number(p.level) === 120 ? net120 : [],
    };
  });
  const res = normalizeLevel({ id: 9103, label: comp.label, w: comp.w, h: comp.h, parts });
  assert.ok(res.norm, JSON.stringify(res.error));
  assert.equal(res.manual, true);
  assert.equal(res.counts.parts, 5);
  assert.equal(res.counts.manualParts, 1, 'ручная часть в 9103 одна — 120');
  assert.equal(res.counts.rasterParts, 4, 'остальные четыре части — растровые');
  const south = res.norm.parts[0];
  assert.equal(south.rot, 0);
  assert.ok(south.interior && south.interior.id === 120 && south.interior.unit > 0, 'ручная геометрия 120 на месте');
  assert.equal(south.ox, 460); assert.equal(south.oy, 6471.42); assert.equal(south.s, 1.64);
  // Шов с 77 хранится у ручной части в .clip (а не только в .rasterClip) и совпадает с локальным X=3954.
  assert.ok(south.clip && Math.abs(south.clip.x1 - XL) < EPS, `120 .clip.x1=${south.clip && south.clip.x1} (нужно 6944.56)`);
  assert.ok(Math.abs(south.ox + 3954 * south.s - XL) < EPS, '3954·1.64 + 460 = 6944.56');
  assert.ok(Math.abs(towerPart.offset[0] + composites.anchors.left[0] - XL) < EPS, 'шов башни 102+6842.56 = 6944.56');
  assert.ok(Math.abs(res.norm.U - 1.64 * south.interior.unit) < EPS, 'U = 1.64 · unit(120)');
  // Геометрия 120: ниже y=950 — прежний шов X=3954 (в общих координатах ≤ XL); выше y=950
  // край может выходить в полосу X>3954 (до 3995), т.к. высотка 77 начинается только с y≈1091.
  let maxLowerX = -Infinity, maxUpperX = -Infinity;
  for (const poly of south.interior.slabs) for (const [x, y] of poly) {
    if (y > 950 + 1e-6) maxLowerX = Math.max(maxLowerX, x);
    if (y <= 950 + 1e-6) maxUpperX = Math.max(maxUpperX, x);
  }
  assert.ok(maxLowerX <= 3954 + 1e-6, `interior.slabs 120 ниже y=950 ≤ 3954 (${maxLowerX})`);
  assert.ok(maxUpperX <= 3995 + 1e-6, `interior.slabs 120 выше y=950 ≤ 3995 (${maxUpperX})`);
  for (const poly of south.interior.walls) for (const [x, y] of poly) {
    if (y > 950 + 1e-6) assert.ok(x <= 3954 + 1e-6, `стена 120 ниже y=950 ≤ 3954: (${x}, ${y})`);
  }
  const tower = res.norm.parts[1];
  assert.ok((tower.oy - south.oy) / south.s > 950, 'высотка 77 начинается ниже уровня y=950 листа 120');
  assert.ok(Math.abs((tower.oy - south.oy) / south.s - 1091.34) < 0.05, 'высотка 77 начинается с y≈1091 в координатах 120');
  // Белый растр 120 в сборке режется по трём занятым прямоугольникам: верхний левый угол
  // (до y≈380) не перекрывает стену 313 дворца 111, узкая полоса выступа x=3954..3995 / y=0..950 сохранена.
  const sRasterBoxes = (south.rasterClips || []).map((poly) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [lx, ly] of poly) {
      const cx = south.ox + lx * south.s, cy = south.oy + ly * south.s;
      if (cx < x0) x0 = cx; if (cx > x1) x1 = cx; if (cy < y0) y0 = cy; if (cy > y1) y1 = cy;
    }
    return { x0, y0, x1, y1 };
  });
  assert.equal(sRasterBoxes.length, 3, 'растр 120 в 9103 — три занятых прямоугольника');
  const sCovers = (x, y) => sRasterBoxes.some((r) => x >= r.x0 - 1e-6 && x <= r.x1 + 1e-6 && y >= r.y0 - 1e-6 && y <= r.y1 + 1e-6);
  assert.ok(!sCovers(1000, 6600), 'белый растр 120 не заходит в верхний левый угол (стена 313)');
  assert.ok(sCovers(1000, 8000) && sCovers(6000, 6600), 'тело и узел Д 120 в растре сборки');
  assert.ok(sCovers(6975, 6600), 'полоса выступа 120 (x 3954..3995, y 0..950) в растре сборки');
  const stripBox = sRasterBoxes.find((r) => r.x0 >= XL - 1e-6);
  assert.ok(stripBox && Math.abs(stripBox.x1 - (460 + 3995 * 1.64)) < 1e-4 && Math.abs(stripBox.y1 - (6471.42 + 950 * 1.64)) < 1e-4, 'полоса выступа 120 в общих координатах');
  for (const r of sRasterBoxes.filter((b) => b !== stripBox)) assert.ok(r.x1 <= XL + 1e-6, `тело/верх 120 в 9103 не правее шва ${XL} (${r.x1})`);
  // Дворец 111 не рисует поверх 120 (узел Д и полоса выступа вычтены), но стена 313 слева вверху цела.
  const palaceParts = res.norm.parts[3];
  assert.ok(palaceParts && Array.isArray(palaceParts.rasterClips) && palaceParts.rasterClips.length >= 2, 'у дворца 111 есть rasterClips');
  const pBoxes = palaceParts.rasterClips.map((poly) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [lx, ly] of poly) {
      const cx = palaceParts.ox + lx * palaceParts.s, cy = palaceParts.oy + ly * palaceParts.s;
      if (cx < x0) x0 = cx; if (cx > x1) x1 = cx; if (cy < y0) y0 = cy; if (cy > y1) y1 = cy;
    }
    return { x0, y0, x1, y1 };
  });
  const pCovers = (x, y) => pBoxes.some((r) => x >= r.x0 - 1e-6 && x <= r.x1 + 1e-6 && y >= r.y0 - 1e-6 && y <= r.y1 + 1e-6);
  assert.ok(pCovers(1000, 6600), 'дворец 111 сохраняет стену 313 (x≈1000, y≈6600)');
  assert.ok(!pCovers(6000, 6600) && !pCovers(6975, 6600), 'дворец 111 не перекрывает узел Д и полосу выступа 120');
  let minTowerX = Infinity;
  for (const [x] of tower.rasterClip || []) minTowerX = Math.min(minTowerX, tower.ox + x * tower.s);
  assert.ok(Math.abs(minTowerX - XL) < 1e-6, `rasterClip башни 77 начинается с ${XL} (${minTowerX})`);
  // 43 метки 120 при сборке: collectLabels сопоставляет узел сети с полигоном по имени
  // (id сети l:22:/p:120:/poi:120: ≠ nodeId u:120:N) и ставит метку в центр комнаты.
  const labels = collectLabels(res.norm);
  const labels120 = labels.filter((l) => l.scheme120);
  assert.equal(labels120.length, 43, `меток 120 в сборке: ${labels120.length}`);
  assert.equal(labels120.filter((l) => l.uncertain || l.name === '?').length, 0, 'на 120 нет «?»');
  const roomById = new Map(south.interior.rooms.filter((r) => r.nodeId).map((r) => [String(r.nodeId), r]));
  const usedNodes = new Set();
  for (const name of SCHEME120_NAMES) {
    const wantId = scheme120IdFor(name);
    const lab = labels120.find((l) => l.id === wantId);
    assert.ok(lab, `метка ${wantId} (${name}) в сборке`);
    assert.equal(lab.name, name, `${wantId}: имя метки`);
    assert.equal(lab.uncertain, false);
    assert.equal(lab.sheet, 120);
    assert.ok(lab.match === 'name' || lab.match === 'alias', `${name}: сопоставление по имени/алиасу (${lab.match})`);
    const room = roomById.get(String(lab.nodeId));
    assert.ok(room, `${name}: найден полигон ${lab.nodeId}`);
    assert.equal(String(room.name).trim(), name, `${name}: nodeId ${lab.nodeId} принадлежит своей комнате`);
    usedNodes.add(String(lab.nodeId));
    assert.ok(pointInPolygon([room.center[0], room.center[1]], room.polygon) || distanceToPolygon(room.center, room.polygon) <= 1, `${name}: center внутри polygon`);
    // Метка в общих координатах = центр полигона комнаты в части 120.
    const px = lab.x * res.norm.U + res.norm.W / 2;
    const py = lab.z * res.norm.U + res.norm.H / 2;
    const ex = south.ox + room.center[0] * south.s;
    const ey = south.oy + room.center[1] * south.s;
    assert.ok(Math.hypot(px - ex, py - ey) <= 1e-4, `${name}: метка в center комнаты (${ex.toFixed(2)}, ${ey.toFixed(2)}), а не в двери/старом ориентире`);
  }
  assert.equal(usedNodes.size, 43, 'все 43 полигона использованы по одному разу');
  // 339ю — комната (u56, центр ~3153,1660), а не прежний ориентир у лестницы I [3704,1458].
  const p339 = labels120.find((l) => l.id === 'poi:120:339ю');
  assert.equal(p339.nodeId, 'u:120:56');
  const px339 = p339.x * res.norm.U + res.norm.W / 2;
  const py339 = p339.z * res.norm.U + res.norm.H / 2;
  assert.ok(Math.hypot(px339 - (460 + 3704 * 1.64), py339 - (6471.42 + 1458 * 1.64)) > 200, '339ю больше не старый ориентир у лестницы I');
  assert.equal(labels.filter((l) => l.uncertain).length, 0, 'в 9103 нет «?»-меток 120');
});

test('URL листа 120: одна функция sheetImageUrl → plans/120.svg; SVG 4096×3512 без внешнего растра', () => {
  assert.equal(sheetImageUrl(120), 'plans/120.svg');
  assert.equal(sheetImageUrl('120'), 'plans/120.svg');
  assert.equal(sheetImageUrl(121), 'atlas/121.webp');
  assert.equal(sheetImageUrl(77), 'atlas/77.webp');
  const svgPath = path.join(publicDir, 'plans', '120.svg');
  assert.ok(fs.existsSync(svgPath), 'public/plans/120.svg существует');
  const svg = fs.readFileSync(svgPath, 'utf8');
  assert.match(svg, /<svg\b[^>]*\bwidth\s*=\s*["']4096(?:px)?["']/i, 'SVG width=4096');
  assert.match(svg, /<svg\b[^>]*\bheight\s*=\s*["']3512(?:px)?["']/i, 'SVG height=3512');
  assert.match(svg, /<svg\b[^>]*\bviewBox\s*=\s*["']0[\s,]+0[\s,]+4096[\s,]+3512["']/i, 'SVG viewBox 0 0 4096 3512');
  assert.ok(!/<image\b[^>]*\b(?:href|src)\s*=\s*["'](?:https?:|data:image|file:|\/\/)/i.test(svg), 'без внешнего растра внутри вектора');
  assert.ok(!/<script\b/i.test(svg), 'без скриптов в SVG');
  for (const f of ['app.js', 'floor3d.js', 'journey-map.js']) {
    const src = fs.readFileSync(path.join(publicDir, 'js', f), 'utf8');
    assert.ok(!/atlas\/120\.webp/.test(src), `${f}: архивное фото 120 не используется как изображение`);
  }
});

test('120: открытый стык у шва (условно — при наличии финальной геометрии)', (t) => {
  const inter = interiorsByLevel.get(120);
  if (!inter || !Array.isArray(inter.walls) || !inter.walls.length || !Array.isArray(inter.slabs) || !inter.slabs.length) {
    t.skip('геометрия 120 ещё не поставлена');
    return;
  }
  const segHitsRect = (x1, y1, x2, y2, r) => {
    let t0 = 0, t1 = 1;
    const dx = x2 - x1, dy = y2 - y1;
    for (const [p, q] of [[-dx, x1 - r.x0], [dx, r.x1 - x1], [-dy, y1 - r.y0], [dy, r.y1 - y1]]) {
      if (p === 0) { if (q < 0) return false; continue; }
      const u = q / p;
      if (p < 0) { if (u > t1) return false; if (u > t0) t0 = u; } else { if (u < t0) return false; if (u < t1) t1 = u; }
    }
    return t0 <= t1;
  };
  const polyHitsRect = (poly, r) => {
    for (const [x, y] of poly) if (x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1) return true;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      if (segHitsRect(a[0], a[1], b[0], b[1], r)) return true;
    }
    return pointInPolygon([(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2], poly);
  };
  // Свободный стык вправо (3954, 1510…1630), ось y=1570: ни одна стена 120 не заходит в полосу.
  const band = { x0: 3943.5, x1: 3964.5, y0: 1510.5, y1: 1629.5 };
  const walls = inter.walls.filter((poly) => validPolygon(poly));
  assert.ok(walls.length > 0, 'стены 120 присутствуют');
  const hits = walls.filter((poly) => polyHitsRect(poly, band));
  assert.equal(hits.length, 0, `открытый стык 120 (y 1510..1630) перекрыт стенами: ${hits.length}`);
  assert.equal(walls.filter((poly) => pointInPolygon([3954, 1570], poly)).length, 0, 'замок шва (3954, 1570) свободен от стен');
});

test('3b. поисковый roundtrip по всем номерам комнат 5 JSON с лимитом 12', () => {
  const failures = [];
  let total = 0;
  for (const { name, chunk } of chunkRecords) {
    for (const node of chunk.nodes || []) {
      if (!node || node.kind !== 'room') continue;
      total++;
      const label = typeof node.label === 'string' ? node.label : '';
      if (!label.trim()) {
        failures.push(`[${name}] ${node.id}: пустой label комнаты`);
        continue;
      }
      const found = searchJourney(journeyIndex, label, 12);
      if (!Array.isArray(found) || !found.some((item) => item && item.id === node.id)) {
        const got = Array.isArray(found) && found.length
          ? found.map((item) => item && item.id).join(', ')
          : '—';
        failures.push(
          `[${name}] ${node.id} (лист ${node.sheet}, номер ${JSON.stringify(label)}): `
          + `не найден в searchJourney(..., 12); получено: ${got}`,
        );
      }
    }
  }
  assert.ok(total > 0, 'Не найдено ни одной комнаты для поискового roundtrip');
  assert.equal(
    failures.length,
    0,
    `Провалы поискового roundtrip: ${failures.length} из ${total} комнат:\n${failures.join('\n')}`,
  );
});
