// Проверка целостности координат, порогов и поиска по реальным данным навигатора.
// Запуск: node --test navigator/tests/map-coordinates.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildJourneyIndex, searchJourney } from '../public/js/journey.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const publicDir = path.join(root, 'public');

const EXPECTED_LEVELS = [78, 97, 99, 103, 121];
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

test('interiors/index.json содержит ровно пять проверяемых листов', () => {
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
