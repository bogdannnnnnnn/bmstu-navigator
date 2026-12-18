// Тесты канона аудиторий/корпусов (letters): room-codes.js, letters.json и связка с journey.js.
// Запуск: node --test navigator/tests/room-codes.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  applyRoomCodes,
  SCHEDULE_PAIRS,
  BUILDINGS,
  SUFFIX_CODES,
  PREFIX_CODES,
  PLANNED_ROOMS,
  CANON_VERSION,
  SCHEDULE_URL,
} from '../public/js/room-codes.js';
import { buildJourneyIndex, searchJourney, planJourney } from '../public/js/journey.js';

const readJson = (rel) => JSON.parse(fs.readFileSync(new URL(rel, import.meta.url), 'utf8'));
const atlas = readJson('../public/atlas/index.json');
const composites = readJson('../public/data/composites.json');
const letters = readJson('../public/network/letters.json');

function codeOne(raw) {
  const input = { id: 't:1', sheet: 0, point: [10, 20], kind: 'room', ...raw };
  const snapshot = JSON.stringify(input);
  const out = applyRoomCodes([input], atlas);
  assert.equal(out.length, 1);
  assert.equal(JSON.stringify(input), snapshot, 'входной узел не мутируется');
  return out[0];
}

test('канон: обязательные точные пары ЛКС и отсутствие 29 у «к»', () => {
  assert.ok(Object.keys(SCHEDULE_PAIRS).length >= 500);
  const expect = {
    '525к': 45, '521к': 45, '636к': 45, '637к': 45,
    '525э': 12, '517э': 12, '822л': 20, '502ю': 22, '417ю': 22,
    '304х': 38, '201х': 38, '406бм': 28, '407бм': 28,
    '319мт': 8, '422мт': 8, '319м': 7, '405м': 7,
    '521т': 27, '525т': 27, '124т': 27,
  };
  for (const [room, b] of Object.entries(expect)) {
    assert.deepEqual(SCHEDULE_PAIRS[room]?.slice(0, 1), [b], `${room} -> ${b}`);
  }
  for (const [room, [b]] of Object.entries(SCHEDULE_PAIRS)) {
    assert.notEqual(b, 29, `в ЛКС нет пар с корпусом 29 (${room})`);
    if (room.endsWith('к')) assert.equal(b, 45, `суффикс «к» в ЛКС — корпус 45 (${room})`);
  }
  assert.equal(SCHEDULE_PAIRS['522т'], undefined, '522т нет в текущей выгрузке ЛКС — не выдумываем');
  assert.equal(SCHEDULE_PAIRS['297ю'], undefined);
  assert.equal(SCHEDULE_PAIRS['296ю'], undefined);
});

test('канон: 525к, алиасы корпуса до/после и пробелы, scheduleSource', () => {
  const n = codeOne({ label: '525к', building: 45 });
  assert.equal(n.label, '525к');
  assert.equal(n.displayLabel, '525к');
  assert.equal(n.canonStatus, 'schedule');
  assert.equal(n.canonBuildingId, 45);
  assert.equal(n.scheduleSource.buildingId, 45);
  assert.equal(n.scheduleSource.source, 'lks-public');
  assert.equal(n.scheduleSource.url, SCHEDULE_URL);
  assert.equal(n.scheduleSource.checked, '2026-12-18');
  for (const a of ['525 к', 'B4 525к', '525к B4', 'Б4 525к', '525к Б4', 'B4 525', '525 B4', 'В4 525к']) {
    assert.ok(n.aliases.includes(a), `алиас «${a}»`);
  }
  const again = applyRoomCodes([n], atlas)[0];
  assert.deepEqual(again.aliases, n.aliases, 'повторное применение идемпотентно');
  assert.equal(again.displayLabel, '525к');
});

test('канон: 206б -> 206бю, 296* без «ю», 297ю не выдумывается', () => {
  const n206 = codeOne({ label: '206б', building: 22, sheet: 119 });
  assert.equal(n206.label, '206б');
  assert.equal(n206.displayLabel, '206бю');
  assert.equal(n206.canonStatus, 'override');
  assert.ok(n206.aliases.includes('206бю'));
  assert.equal(n206.scheduleSource, undefined, '206бю нет в ЛКС — только бланк');

  for (const label of ['296', '296.1', '296а', '296а.1', '296а.2', '296а.3']) {
    const n = codeOne({ label, building: 22, sheet: 119 });
    assert.equal(n.displayLabel, label);
    assert.ok(!n.aliases.some((a) => /ю/i.test(a)), `${label}: без алиасов с «ю»`);
    assert.match(n.canonNote || '', /без буквы|общий проход/i);
  }
  const n296a3 = codeOne({ label: '296а.3', building: 22, sheet: 119 });
  assert.equal(n296a3.scheduleSource.buildingId, 22, 'точная пара 296а.3 -> 22 из ЛКС');

  assert.ok(!Object.keys(SCHEDULE_PAIRS).some((k) => k.startsWith('297') && k !== '297'));
  assert.deepEqual(SCHEDULE_PAIRS['297']?.slice(0, 1), [19]);
  const n297 = codeOne({ label: '297', building: 19, sheet: 76 });
  assert.equal(n297.displayLabel, '297');
  assert.equal(n297.scheduleSource.buildingId, 19);
});

test('канон: буквы корпусов из легенды и ЛКС (л, м, э, мт, бм, х, B2/B4/B9/C1)', () => {
  const cases = [
    [{ label: '525', building: 12 }, '525э', 12, true],
    [{ label: '525э', building: 12 }, '525э', 12, true],
    [{ label: '123', building: 7, aliases: ['ауд. 123', '123м'] }, '123м', 7, false],
    [{ label: '406 бм', building: 28 }, '406бм', 28, true],
    [{ label: '406', building: 28 }, '406бм', 28, true],
    [{ label: '319мт', building: 8 }, '319мт', 8, true],
    [{ label: '214Л', building: 8 }, '214Лмт', 8, false],
    [{ label: '304х', building: 38 }, '304х', 38, true],
    [{ label: '1015л', building: 20 }, '1015л', 20, false],
    [{ label: '822л', building: 20 }, '822л', 20, true],
    [{ label: '525B4', building: 45 }, '525B4', 45, false],
    [{ label: '303C1', building: 11 }, '303C1', 11, false],
  ];
  for (const [raw, display, b, hasSource] of cases) {
    const n = codeOne(raw);
    assert.equal(n.label, raw.label, 'исходный label не меняется');
    assert.equal(n.displayLabel, display, `${raw.label}: displayLabel`);
    assert.equal(n.canonBuildingId, b, `${raw.label}: корпус`);
    assert.equal(!!n.scheduleSource, hasSource, `${raw.label}: scheduleSource`);
  }
  // 501б в корпусе 7 — это «501б» + «м», а не «501» + «бм» (28)
  const n501b = codeOne({ label: '501б', building: 7 });
  assert.equal(n501b.displayLabel, '501бм');
  assert.equal(n501b.scheduleSource.buildingId, 7);
  const n501bm = codeOne({ label: '501бм', building: 7 });
  assert.equal(n501bm.canonBuildingId, 7);
  assert.equal(n501bm.displayLabel, '501бм');
  // 406бм в корпусе 28 — это «406» + «бм», а не «406б» + «м»
  const n406bm = codeOne({ label: '406бм', building: 28 });
  assert.equal(n406bm.canonBuildingId, 28);
  assert.equal(n406bm.scheduleSource.buildingId, 28);
  // КК — компьютерный класс, не корпус
  const nkk = codeOne({ label: '101кк', building: 7 });
  assert.equal(nkk.displayLabel, '101кк');
  assert.equal(nkk.canonStatus, 'not-building');
  assert.equal(nkk.canonBuildingCode, 'КК');
  assert.ok(!nkk.aliases.some((a) => /^М 101кк/i.test(a)), 'КК не получает букву корпуса');
  assert.match(nkk.canonNote || '', /не корпус/i);
});

test('канон: корпус 29 (НТТС) — конкурирующие алиасы «NNNк» удаляются', () => {
  const n = codeOne({ label: '108', building: 29, aliases: ['ауд. 108', '108к', '108 к'] });
  assert.equal(n.label, '108');
  assert.equal(n.displayLabel, '108');
  assert.equal(n.canonStatus, 'ambiguous');
  assert.equal(n.canonBuildingId, 29);
  assert.ok(!n.aliases.some((a) => a.replace(/\s+/g, '').toLowerCase() === '108к'), '108к удалён');
  assert.ok(n.aliases.includes('ауд. 108'), 'безопасные алиасы сохранены');
  assert.equal(n.scheduleSource, undefined);
  assert.match(n.canonNote || '', /ЛКС|не подтверждена/i);
});

test('канон: неоднозначный «к» без точной пары не привязывается к B4/29', () => {
  const n = codeOne({ label: '999к', building: null });
  assert.equal(n.label, '999к');
  assert.equal(n.displayLabel, '999к');
  assert.equal(n.canonStatus, 'ambiguous');
  assert.equal(n.canonBuildingId, undefined);
  assert.equal(n.scheduleSource, undefined);
  assert.ok(!n.aliases.some((a) => /(B4|Б4|В4)/i.test(a)), 'без алиасов B4 без пары');
  assert.match(n.canonNote || '', /неоднознач/i);
  // «к» с точной парой ЛКС, но в плане другого корпуса — конфликт, не перепривязка
  const conflict = codeOne({ label: '525к', building: 21 });
  assert.equal(conflict.canonStatus, 'conflict');
  assert.equal(conflict.canonBuildingId, 21);
  assert.equal(conflict.scheduleSource, undefined);
});

test('канон: Т (Технологический) — корпус 27 без атласа, не путать с МТ', () => {
  const n = codeOne({ label: '525т', building: null });
  assert.equal(n.displayLabel, '525т');
  assert.equal(n.canonStatus, 'schedule');
  assert.equal(n.canonScheduleBuildingId, 27);
  assert.equal(n.canonBuildingId, undefined, 'корпус 27 не назначается как корпус атласа');
  assert.equal(n.scheduleSource.buildingId, 27);
  assert.match(n.canonNote || '', /Технологический/);
  assert.ok(n.aliases.includes('Т 525т'));
  const memoOnly = codeOne({ label: '522т', building: null });
  assert.equal(memoOnly.displayLabel, '522т');
  assert.equal(memoOnly.canonScheduleBuildingId, 27);
  assert.equal(memoOnly.scheduleSource, undefined, '522т нет в ЛКС — только канон буквы Т');
  // МТ — это корпус 8, а не 27
  assert.equal(SUFFIX_CODES['мт'].building, 8);
  assert.equal(SUFFIX_CODES['т'].scheduleBuildingId, 27);
  assert.equal(SUFFIX_CODES['т'].building, null);
});

test('канон: префиксы К/КХ — Конгресс-центр/Инновационный хаб (45), не НТТС (29)', () => {
  const k = codeOne({ label: 'К525', building: null });
  assert.equal(k.displayLabel, 'К525');
  assert.equal(k.canonBuildingId, 45);
  assert.equal(k.canonStatus, 'official');
  assert.ok(k.aliases.includes('К 525'));
  const kh = codeOne({ label: 'КХ101', building: 45 });
  assert.equal(kh.displayLabel, 'КХ101');
  assert.equal(kh.canonBuildingId, 45);
  assert.match(kh.canonNote || '', /не НТТС|Инновационный хаб/i);
  assert.equal(PREFIX_CODES['кх'].building, 45);
  assert.equal(PREFIX_CODES['к'].building, 45);
  // префикс К в чужом корпусе — конфликт
  const bad = codeOne({ label: 'К525', building: 29 });
  assert.equal(bad.canonStatus, 'conflict');
});

test('канон: notation:"sheet" и плановые метки не суффиксятся и не ломаются', () => {
  for (const [raw, status] of [
    [{ label: '19-16', building: 3, sheet: 10, notation: 'sheet' }, 'sheet'],
    [{ label: '1.1', building: 38, sheet: 197, notation: 'sheet' }, 'sheet'],
    [{ label: '195.А.2', building: 21, sheet: 106 }, 'plain'],
    [{ label: '3.А2', building: 5, sheet: 18 }, 'plain'],
    [{ label: 'а20-1', building: 4, sheet: 12 }, 'plan-label'],
  ]) {
    const n = codeOne(raw);
    assert.equal(n.label, raw.label);
    assert.equal(n.displayLabel, raw.label);
    assert.equal(n.canonStatus, status);
    assert.ok(!n.aliases.some((a) => /(B4|Б4|Э|Х|Л|М|Ю|B1)/.test(a)), `${raw.label}: без чужих букв`);
  }
});

test('канон: служебные узлы не трогаются, неверный вход не роняет', () => {
  const j = { id: 'j:1', sheet: 1, point: [0, 0], kind: 'junction' };
  const out = applyRoomCodes([j, null, { bad: true }], atlas);
  assert.equal(out.length, 3);
  assert.equal(out[0], j);
  assert.deepEqual(applyRoomCodes(null, atlas), []);
});

// ---- Интеграция с реальными данными и journey.js ----

const baseFiles = ['guk', 'tower', 'ulk', 'street', 'other'];
const baseChunks = baseFiles.map((name) => readJson(`../public/network/${name}.json`));
const baseNodes = baseChunks.flatMap((c) => c.nodes);
const baseEdges = baseChunks.flatMap((c) => c.edges);
// Прочие слои (могут появляться/обновляться параллельно; отсутствие не ломает тест).
const stackLayers = ['access', 'palace', 'links', 'halls', 'extra', 'upper', 'rooms'];
const stackChunks = stackLayers.map((name) => {
  try { return readJson(`../public/network/${name}.json`); } catch { return null; }
}).filter(Boolean);
const stackNodes = stackChunks.flatMap((c) => (Array.isArray(c.nodes) ? c.nodes : []));
const stackEdges = [...baseEdges, ...stackChunks.flatMap((c) => (Array.isArray(c.edges) ? c.edges : []))];
const mergedRaw = [...baseNodes, ...stackNodes, ...letters.nodes];
const coded = applyRoomCodes(mergedRaw, atlas);
const index = buildJourneyIndex([{ nodes: coded, edges: [...stackEdges, ...(letters.edges || [])] }], atlas, composites);
const ids = (q, limit = 12) => searchJourney(index, q, limit).map((n) => n.id);

test('letters.json: схема, полнота и согласованность с room-codes.js', () => {
  assert.equal(letters.schema, 'navigator.letters/1');
  assert.equal(letters.version, CANON_VERSION);
  for (const key of ['nodes', 'edges', 'patches', 'removeEdges']) assert.ok(Array.isArray(letters[key]), key);
  assert.deepEqual(letters.edges, []);
  assert.deepEqual(letters.patches, []);
  assert.deepEqual(letters.removeEdges, []);
  assert.ok(letters.sources.some((s) => s.id === 'bmstu-navigation'));
  assert.ok(letters.sources.some((s) => s.id === 'lks-public'));
  assert.ok(letters.sources.some((s) => s.id === 'pk-bmstu-2889'));

  const suffix = Object.fromEntries(letters.letters.suffix.map((x) => [x.letter, x]));
  assert.equal(suffix['Л'].building, 20);
  assert.equal(suffix['М'].building, 7);
  assert.equal(suffix['Э'].building, 12);
  assert.equal(suffix['МТ'].building, 8);
  assert.equal(suffix['БМ'].building, 28);
  assert.equal(suffix['Х'].building, 38);
  assert.equal(suffix['Ю'].building, 22);
  assert.equal(suffix['К'].building, 45);
  assert.equal(suffix['К'].memoBuilding, 29);
  assert.equal(suffix['Т'].building, null);
  assert.equal(suffix['Т'].scheduleBuildingId, 27);
  assert.equal(suffix['B2'].building, 47);
  assert.equal(suffix['B4'].building, 45);
  assert.equal(suffix['B9'].building, 39);
  assert.equal(suffix['C1'].building, 11);
  assert.equal(suffix['КК'].building, null);
  assert.equal(suffix['КК'].status, 'not-building');
  for (const letter of ['B5', 'B6', 'B7', 'B8', 'C3']) assert.equal(suffix[letter].building, null);
  const prefix = Object.fromEntries(letters.letters.prefix.map((x) => [x.letter, x]));
  assert.equal(prefix['К'].building, 45);
  assert.equal(prefix['КХ'].building, 45);
  assert.notEqual(prefix['КХ'].building, 29);
  assert.ok(letters.canon.ambiguous.some((a) => a.letter === 'к'));

  assert.equal(letters.schedule.pairs.length, Object.keys(SCHEDULE_PAIRS).length);
  assert.equal(letters.schedule.pairs.length, 501);
  assert.equal(letters.schedule.floorOnly, letters.floorOnly.length);
  assert.equal(letters.schedule.floorOnly, 117);
  assert.equal(letters.schedule.matchedBasePlan, 362);
  assert.equal(letters.schedule.matchedRoomsLayer, 10);
  assert.equal(letters.schedule.matchedPalaceLayer, 2);
  assert.equal(letters.schedule.matchedExistingInline, 10);
  assert.equal(letters.schedule.matchedOnPlan, 384);
  assert.equal(
    letters.schedule.matchedBasePlan + letters.schedule.matchedRoomsLayer + letters.schedule.matchedPalaceLayer
    + letters.schedule.matchedExistingInline + letters.schedule.floorOnly, 501,
  );
  assert.equal(letters.schedule.plannedRooms, 12);
  assert.equal(letters.plannedRooms.length, 12);
  assert.equal(PLANNED_ROOMS.length, 12);
  assert.equal(letters.inlineMatched.length, 10);
  assert.deepEqual(letters.inlineMatched.map((x) => x.id).sort(), [
    'l:22:300аю', 'l:22:306ю', 'l:22:309ю', 'l:22:329ю', 'l:22:330аю', 'l:22:331ю', 'l:22:333ю', 'l:22:335ю',
    'p:123:600а.1ю', 'p:123:600аю',
  ]);
  assert.equal(letters.inlineMatched.every((x) => x.layer === 'upper' && x.building === 22 && [120, 123].includes(x.sheet)), true);
  assert.equal(letters.inlineMatched.filter((x) => x.sheet === 120).length, 8);
  assert.equal(letters.inlineMatched.filter((x) => x.sheet === 123).length, 2);
  for (const p of letters.schedule.pairs) {
    assert.deepEqual(SCHEDULE_PAIRS[p.room]?.slice(0, 1), [p.building], `pair ${p.room}`);
    assert.notEqual(p.building, 29);
  }
  // Примеры из задания
  const ex = (room) => letters.examples.find((e) => e.room === room);
  assert.equal(ex('525к').building, 45);
  assert.equal(ex('521к').building, 45);
  assert.equal(ex('636к').building, 45);
  assert.equal(ex('304х').building, 38);
  assert.equal(ex('417ю').building, 22);
  assert.equal(ex('822л').building, 20);
  assert.equal(ex('525э').building, 12);
  assert.equal(ex('525к').source, 'lks-public');
  assert.equal(ex('522т').scheduleBuildingId, 27);
});

test('letters.json: floorOnly 117 — 525к/521к/636к, 22:120 (300а.2ю), 45:224/225; 10 B4 + 2 palace + 10 inline без дублей', () => {
  const fo = new Map(letters.floorOnly.map((f) => [f.id, f]));
  assert.equal(letters.floorOnly.length, 117);
  assert.equal(letters.nodes.length, 117);
  const nodeIds = new Set(letters.nodes.map((n) => n.id));
  assert.equal(nodeIds.size, letters.nodes.length, 'id уникальны');
  assert.deepEqual([...nodeIds].sort(), [...fo.keys()].sort(), 'nodes и floorOnly — одни и те же id');

  // 12 плановых комнат: 10 B4/45 (rooms, листы 224/225) + 2 дворца 15/111 (palace)
  const plannedRooms = new Set(['522к', '513к', '534к', '535к', '539к', '541к', '536к', '609к', '617к', '637к', '314', '329']);
  assert.equal(plannedRooms.size, 12);
  assert.deepEqual(letters.plannedRooms.map((p) => p.room).sort(), [...plannedRooms].sort());
  assert.equal(letters.plannedRooms.filter((p) => p.addedBy === 'rooms' && p.building === 45).length, 10);
  assert.equal(letters.plannedRooms.filter((p) => p.addedBy === 'palace' && p.building === 15).length, 2);
  for (const p of letters.plannedRooms) {
    assert.ok(!fo.has(`l:${p.building}:${p.room}`), `нет floorOnly для плановой комнаты ${p.building}:${p.room}`);
    assert.ok(!letters.nodes.some((n) => n.id === `l:${p.building}:${p.room}`));
    assert.ok(letters.schedule.pairs.some((x) => x.building === p.building && x.room === p.room), `пара ЛКС ${p.room} сохранена`);
  }
  assert.equal(letters.plannedRooms.filter((p) => p.sheet === 224).length, 7);
  assert.equal(letters.plannedRooms.filter((p) => p.sheet === 225).length, 3);
  assert.deepEqual(letters.plannedRooms.filter((p) => p.addedBy === 'palace').map((p) => [p.room, p.building, p.sheet, p.floor, p.count]).sort(),
    [['314', 15, 111, 3, 12], ['329', 15, 111, 3, 28]]);
  assert.ok(!fo.has('l:15:314') && !fo.has('l:15:329'), '314/329 дворца — не floorOnly');
  assert.equal(letters.floorOnly.filter((f) => f.building === 15).length, 0);
  assert.ok(!letters.nodes.some((n) => n.id === 'l:15:314' || n.id === 'l:15:329'));

  // 2 существующие комнаты upper на 123: floorOnly удалены, расписание закреплено
  for (const [room, cnt] of [['600а.1ю', 2], ['600аю', 14]]) {
    assert.ok(!fo.has(`l:22:${room}`), `нет floorOnly l:22:${room}`);
    assert.ok(!letters.nodes.some((n) => n.id === `l:22:${room}`));
    const im = letters.inlineMatched.find((x) => x.room === room);
    assert.ok(im, `inlineMatched ${room}`);
    assert.equal(im.building, 22);
    assert.equal(im.sheet, 123);
    assert.equal(im.layer, 'upper');
    assert.equal(im.count, cnt);
  }
  // 8 комнат листа 120 (upper) закрывают прежние floorOnly 22:120
  for (const room of ['300аю', '306ю', '309ю', '329ю', '330аю', '331ю', '333ю', '335ю']) {
    assert.ok(!fo.has(`l:22:${room}`), `нет floorOnly l:22:${room}`);
    assert.ok(!letters.nodes.some((n) => n.id === `l:22:${room}`));
    const im = letters.inlineMatched.find((x) => x.room === room);
    assert.ok(im, `inlineMatched ${room}`);
    assert.equal(im.building, 22);
    assert.equal(im.sheet, 120);
    assert.equal(im.layer, 'upper');
    assert.equal(im.floor, 3);
    assert.equal(im.id, `l:22:${room}`);
    assert.equal(im.count, SCHEDULE_PAIRS[room][1]);
  }
  assert.equal(letters.inlineMatched.find((x) => x.room === '330аю').displayLabel, '330юа');
  assert.equal(letters.floorOnly.filter((f) => f.building === 22).length, 6);
  // 300а.2ю на плане отсутствует — строго только этаж
  assert.ok(fo.has('l:22:300а.2ю'), '300а.2ю остаётся floorOnly');
  assert.equal(fo.get('l:22:300а.2ю').scheduleSource.pairs, 2);

  // 525к, 521к, 636к — пока только этаж (floorOnly)
  for (const room of ['525к', '521к', '636к']) {
    const id = `l:45:${room}`;
    assert.ok(fo.has(id), `floorOnly ${id}`);
    const f = fo.get(id);
    assert.equal(f.building, 45);
    assert.equal(f.floorOnly, true);
    assert.equal(f.routeable, false);
    assert.equal(f.scheduleSource.buildingId, 45);
    const n = letters.nodes.find((x) => x.id === id);
    assert.equal(n.floorOnly, true);
    assert.equal(n.sheet, 0);
    assert.equal(n.building, 45);
    assert.equal(n.hasPoint, true);
    assert.equal(n.anchorId, 'b:45');
    assert.ok(n.aliases.includes(`Б4 ${room}`));
    assert.match(n.canonNote || '', /не отмечен|не дверь/i);
  }
  assert.ok(!fo.has('l:45:522к') && !fo.has('l:45:637к'));

  // 22:120 — 9 пар: 8 комнат upper (inline) + 300а.2ю строго floorOnly
  const s22 = letters.schedule.pairs.filter((p) => p.building === 22 && p.room.startsWith('3')).map((p) => p.room).sort();
  assert.deepEqual(s22, ['300а.2ю', '300аю', '306ю', '309ю', '329ю', '330аю', '331ю', '333ю', '335ю']);
  for (const room of s22) {
    if (room === '300а.2ю') {
      assert.ok(fo.has(`l:22:${room}`), '22:120 floorOnly 300а.2ю');
      continue;
    }
    assert.ok(!fo.has(`l:22:${room}`), `22:120 inline (не floorOnly) ${room}`);
    assert.ok(letters.inlineMatched.some((x) => x.id === `l:22:${room}`), `22:120 inlineMatched ${room}`);
  }
  // 45:224 — 21 пара: 7 комнат rooms + 14 floorOnly (включая 525к)
  const s45 = letters.schedule.pairs.filter((p) => p.building === 45 && p.room.startsWith('5')).map((p) => p.room).sort();
  assert.equal(s45.length, 21);
  assert.equal(s45.filter((room) => fo.has(`l:45:${room}`)).length, 14);
  for (const room of ['501к', '512к', '514к', '520к', '521к', '523к', '524к', '525к', '526к', '527к', '532к', '533к', '537к', '540к']) {
    assert.ok(fo.has(`l:45:${room}`), `45:224 floorOnly ${room}`);
  }
  for (const room of ['513к', '522к', '534к', '535к', '536к', '539к', '541к']) {
    assert.ok(!fo.has(`l:45:${room}`), `45:224 rooms, не floorOnly ${room}`);
  }
  // 45:225 — 13 пар: 3 комнаты rooms (609к, 617к, 637к) + 10 floorOnly (включая 636к)
  const s45_6 = letters.schedule.pairs.filter((p) => p.building === 45 && p.room.startsWith('6')).map((p) => p.room).sort();
  assert.equal(s45_6.length, 13);
  assert.equal(s45_6.filter((room) => fo.has(`l:45:${room}`)).length, 10);
  for (const room of ['609к', '617к', '637к']) assert.ok(!fo.has(`l:45:${room}`));
  for (const room of ['601к', '602к', '604к', '605к', '606к', '610к', '618к', '621к', '636к', '639к']) {
    assert.ok(fo.has('l:45:' + room), `45:225 floorOnly ${room}`);
  }
  assert.equal(fo.get('l:45:636к').scheduleSource.buildingId, 45);

  // Т/27 — подсказка без точки, корпус не привязан к атласу
  const tRoom = fo.get('l:27:525т');
  assert.equal(tRoom.building, null);
  assert.equal(tRoom.scheduleBuildingId, 27);
  assert.equal(tRoom.hasPoint, false);
  assert.equal(tRoom.buildingCode, 'Т');
  assert.equal(tRoom.hintOnly, true);
  assert.match(tRoom.note || '', /вспомогательн|подсказка|без точки|не путать с МТ/i);
  const tNode = letters.nodes.find((n) => n.id === 'l:27:525т');
  assert.equal(tNode.hasPoint, false);
  assert.equal(tNode.floorOnly, true);
  assert.equal(tNode.building ?? null, null);
  assert.equal(tNode.hintOnly, true);
  assert.equal(tNode.scheduleBuildingId, 27);
  assert.equal(tNode.scheduleBuildingName, 'Технологический корпус');
  assert.ok(!tNode.anchorId);
  assert.ok(!('pointIsAnchor' in tNode) || tNode.pointIsAnchor === false);
  assert.equal(letters.floorOnly.filter((f) => f.hintOnly === true).length, 42);
  assert.equal(letters.floorOnly.filter((f) => f.hasPoint === false).length, 42);
  assert.equal(letters.floorOnly.filter((f) => f.hasPoint === true).length, 75);

  // Х (38) и БМ (28) — floorOnly, не настоящие точки
  for (const b of [38, 28]) {
    const entries = letters.floorOnly.filter((f) => f.building === b);
    assert.ok(entries.length > 0);
    for (const f of entries) {
      assert.equal(f.floorOnly, true);
      assert.equal(f.hasPoint, true);
      assert.equal(f.routeable, false);
      assert.match(f.note || '', /не доказано|не дверь/i);
    }
  }
  assert.equal(letters.floorOnly.filter((f) => f.building === 38).length, 33);
  assert.equal(letters.floorOnly.filter((f) => f.building === 28).length, 2);
  for (const id of ['l:38:304х', 'l:28:406бм', 'l:28:407бм']) assert.ok(fo.has(id), id);

  // ни один floorOnly не привязан к 29/чужим корпусам
  assert.ok(!letters.floorOnly.some((f) => f.building === 29));
  assert.ok(!letters.nodes.some((n) => n.building === 29));
  assert.ok(!letters.floorOnly.some((f) => f.scheduleBuildingId === 29));
  assert.equal(stackEdges.filter((e) => nodeIds.has(e.a) || nodeIds.has(e.b)).length, 0, 'нет рёбер к floorOnly');
});

test('journey: поиск по оригиналам и канону (19-16, 195.А.2, 420/420ю, 206б/206бю, 296)', () => {
  assert.ok(ids('19-16').includes('p:10:19-16'));
  assert.ok(ids('195.А.2').includes('p:106:195.А.2'));
  // 420 и 420ю не подменяют друг друга
  const r420 = searchJourney(index, '420', 8);
  assert.equal(r420[0].id, 'p:103:420');
  assert.equal(r420[0].displayLabel, '420');
  assert.ok(ids('420').includes('p:121:420ю'));
  assert.equal(searchJourney(index, '420 ю', 4)[0].id, 'p:121:420ю');
  assert.equal(index.byId.get('p:121:420ю').label, '420ю');
  // 206б -> 206бю, label сохранён
  const n206 = index.byId.get('p:119:206б');
  assert.equal(n206.label, '206б');
  assert.equal(n206.displayLabel, '206бю');
  assert.ok(ids('206б').includes('p:119:206б'));
  assert.ok(ids('206бю').includes('p:119:206б'));
  // 296 без «ю»
  const n296 = index.byId.get('p:119:296');
  assert.equal(n296.displayLabel, '296');
  assert.ok(!(n296.aliases || []).some((a) => /ю/i.test(a)));
  assert.equal(searchJourney(index, '296ю', 12).some((n) => n.building === 22 && /^296/.test(n.label)), false);
  // 297 — корпус 19, без 297ю
  assert.equal(index.byId.get('p:76:297').displayLabel, '297');
  assert.equal([...index.byId.values()].some((n) => (n.label === '297ю') || (n.displayLabel === '297ю') || (n.aliases || []).includes('297ю')), false);
  // 108к у корпуса 29 удалён
  const n108 = index.byId.get('p:157:108');
  assert.equal(n108.displayLabel, '108');
  assert.ok(!(n108.aliases || []).some((a) => a.replace(/\s+/g, '').toLowerCase() === '108к'));
  assert.equal(ids('108к').includes('p:157:108'), false);
});

test('journey: поиск точных пар, канона и floorOnly (525к, 822л, 304х, 525э, 406 бм, 525т)', () => {
  for (const q of ['525к', '525 к', 'B4 525к', 'Б4 525к', '525к Б4', '525к B4', '525 B4', 'Б4 525']) {
    assert.ok(ids(q).includes('l:45:525к'), `запрос «${q}» находит 525к`);
  }
  assert.ok(ids('636к').includes('l:45:636к'));
  assert.ok(ids('521к').includes('l:45:521к'));
  assert.ok(ids('822л').includes('p:97:822л'));
  for (const q of ['УЛК 822л', '822л УЛК', 'л 822']) assert.ok(ids(q).includes('p:97:822л'), q);
  assert.ok(ids('304х').includes('l:38:304х'));
  for (const q of ['Х 304х', 'х 304', '304 X', 'B1 304х']) assert.ok(ids(q).includes('l:38:304х'), q);
  assert.ok(ids('525э').includes('p:50:525'));
  assert.equal(index.byId.get('p:50:525').displayLabel, '525э');
  assert.ok(ids('Э 525').includes('p:50:525'));
  assert.ok(ids('406 бм').includes('l:28:406бм'));
  assert.ok(ids('406бм').includes('l:28:406бм'));
  assert.ok(ids('БМ 406').includes('l:28:406бм'));
  assert.ok(ids('525т').includes('l:27:525т'));
  assert.ok(ids('Т 525т').includes('l:27:525т'));
  assert.equal(ids('522т').length, 0, '522т нет в ЛКС — узла нет');
  // floorOnly не имеет рёбер и не притворяется дверью
  assert.equal((index.adj.get('l:45:525к') || []).length, 0);
  assert.equal(index.byId.get('l:45:525к').floorOnly, true);
});

test('journey: floorOnly ведёт только к ориентиру корпуса; Т — отказ без точки', () => {
  const toK = planJourney(index, ['b:19', 'l:45:525к']);
  assert.ok(['ok', 'partial'].includes(toK.status), `статус ${toK.status}`);
  assert.match(toK.message, /ориентир|не к двери/i);
  assert.match(toK.message, /525к/);
  assert.ok(!toK.steps.some((s) => s.from === 'l:45:525к' || s.to === 'l:45:525к'), 'шаги не заканчиваются в floorOnly-точке');
  assert.doesNotMatch(toK.message, /НТТС|29/);

  const toT = planJourney(index, ['b:20', 'l:27:525т']);
  assert.equal(toT.status, 'none');
  assert.deepEqual(toT.steps, []);
  assert.match(toT.message, /525т/);
  assert.match(toT.message, /не строится|не найден/i);

  // существующий маршрут 420 -> 420ю не сломан
  const ok = planJourney(index, ['p:103:420', 'p:121:420ю']);
  assert.equal(ok.status, 'ok');
  assert.ok(ok.steps.length > 0);
});

test('сводка 501/384/117 и срезы 22:120/123, 45:224/225, 15:111 — строго по letters.json, слоям и ЛКС', () => {
  const normLabel = (v) => String(v ?? '').trim().toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, '');
  // --- 1. Арифметика 501 = 362 + 10 + 2 + 10 + 117 (без внешних файлов) ---
  assert.equal(letters.schedule.pairs.length, 501);
  assert.equal(new Set(letters.schedule.pairs.map((p) => `${p.building}|${p.room}`)).size, 501, 'пары ЛКС без дублей');
  assert.equal(new Set(letters.schedule.pairs.map((p) => p.room)).size, 501, 'номера пар уникальны среди корпусов канона');
  assert.equal(letters.schedule.distinctRoomBuildingPairs, 501);
  assert.equal(letters.schedule.matchedBasePlan, 362);
  assert.equal(letters.schedule.matchedRoomsLayer, 10);
  assert.equal(letters.schedule.matchedPalaceLayer, 2);
  assert.equal(letters.schedule.matchedExistingInline, 10);
  assert.equal(letters.schedule.matchedOnPlan, 384);
  assert.equal(letters.schedule.floorOnly, 117);
  assert.equal(letters.floorOnly.length, 117);
  assert.equal(letters.nodes.length, 117);
  assert.equal(letters.plannedRooms.length, 12);
  assert.equal(letters.inlineMatched.length, 10);
  assert.equal(362 + 10 + 2 + 10 + 117, 501);
  assert.equal(letters.floorOnly.filter((f) => f.hasPoint === true).length, 75);
  assert.equal(letters.floorOnly.filter((f) => f.hasPoint === false).length, 42);
  assert.equal(letters.floorOnly.filter((f) => f.hintOnly === true).length, 42);
  assert.equal(letters.floorOnly.filter((f) => f.building === 29 || f.scheduleBuildingId === 29).length, 0);

  // Каждая пара ЛКС либо закрыта узлом в слоях/плане, либо лежит в floorOnly, либо в plannedRooms — ровно одно место.
  const foKeys = new Set(letters.floorOnly.map((f) => `${f.scheduleBuildingId ?? f.building}|${f.room}`));
  const plannedKeys = new Set(letters.plannedRooms.map((p) => `${p.building}|${p.room}`));
  const inlineKeys = new Set(letters.inlineMatched.map((p) => `${p.building}|${p.room}`));
  for (const p of letters.schedule.pairs) {
    const key = `${p.building}|${p.room}`;
    assert.equal(SCHEDULE_PAIRS[p.room]?.[0], p.building, `список ЛКС: ${p.room} -> ${p.building}`);
    const buckets = [foKeys.has(key), plannedKeys.has(key), inlineKeys.has(key)].filter(Boolean).length;
    assert.ok(buckets <= 1, `пара ${key} не должна быть одновременно в floorOnly/planned/inline`);
    if (buckets === 0) {
      // закрыта базовым планом: узел с таким каноном и корпусом реально есть в слоях
      const baseNode = [...index.byId.values()].find((n) => !n.floorOnly && n.kind === 'room'
        && Number(n.building) === p.building && normLabel(n.displayLabel || n.label) === p.room);
      assert.ok(baseNode, `базовая пара ${key} закрыта узлом плана`);
      assert.equal(baseNode.scheduleSource?.buildingId, p.building, `расписание закреплено на ${baseNode.id}`);
    }
  }
  // В index нет floorOnly-узлов, дублирующих не-floorOnly узлы с тем же номером и корпусом.
  for (const fo of letters.floorOnly) {
    const dup = [...index.byId.values()].find((n) => !n.floorOnly && n.kind === 'room'
      && Number(n.building) === fo.building && normLabel(n.displayLabel || n.label) === fo.room);
    assert.equal(dup, undefined, `floorOnly ${fo.id} не дублирует узел ${dup?.id}`);
  }

  // --- 2. 22:120 — 8 комнат upper (inline) + 300а.2ю строго floorOnly ---
  const r22_120 = letters.schedule.pairs.filter((p) => p.building === 22 && /^3\d\d/.test(p.room)).map((p) => p.room).sort();
  assert.deepEqual(r22_120, ['300а.2ю', '300аю', '306ю', '309ю', '329ю', '330аю', '331ю', '333ю', '335ю']);
  for (const room of r22_120) {
    const id = `l:22:${room}`;
    const node = index.byId.get(id);
    if (room === '300а.2ю') {
      assert.ok(foKeys.has(`22|${room}`), '22:120 floorOnly 300а.2ю');
      assert.equal(node?.floorOnly, true, '300а.2ю — только этаж');
      assert.equal(node?.sheet, 0);
      continue;
    }
    assert.ok(!foKeys.has(`22|${room}`), `22:120 не floorOnly ${room}`);
    assert.ok(inlineKeys.has(`22|${room}`), `22:120 inlineMatched ${room}`);
    assert.ok(node, `узел ${id} существует в upper/сети`);
    assert.equal(node.kind, 'room', `${id}: настоящая комната`);
    assert.equal(node.floorOnly, undefined, `${id}: не floorOnly`);
    assert.equal(node.sheet, 120, `${id}: лист 120`);
    assert.equal(node.building, 22);
    assert.equal(node.floor, 3);
    assert.equal(node.scheduleSource?.buildingId, 22, `${id}: расписание закреплено на 22`);
    assert.equal(node.scheduleSource?.pairs, SCHEDULE_PAIRS[room][1], `${id}: число встреч ЛКС`);
  }
  assert.equal(index.byId.get('l:22:330аю').label, '330юа', 'подпись плана 330юа');
  assert.equal(index.byId.get('p:120:330юа'), undefined, 'отдельной комнаты p:120:330юа нет');

  // --- 3. 22:123 — 2 существующие комнаты upper (расписание на них, не floorOnly) ---
  const r22_123 = letters.schedule.pairs.filter((p) => p.building === 22 && /^600/.test(p.room)).map((p) => [p.room, p.count]).sort();
  assert.deepEqual(r22_123, [['600а.1ю', 2], ['600аю', 14]]);
  for (const [room, cnt] of r22_123) {
    assert.ok(!foKeys.has(`22|${room}`), `нет floorOnly для 22:${room}`);
    assert.ok(inlineKeys.has(`22|${room}`), `inlineMatched для 22:${room}`);
    const node = index.byId.get(`p:123:${room}`);
    assert.ok(node && node.kind === 'room' && !node.floorOnly, `существующая комната p:123:${room}`);
    assert.equal(node.scheduleSource?.buildingId, 22);
    assert.equal(node.scheduleSource?.pairs, cnt);
  }
  assert.equal(index.byId.has('l:22:600а.1ю'), false);
  assert.equal(index.byId.has('l:22:600аю'), false);

  // --- 4. 45:224 — 21 пара: 7 комнат rooms + 14 floorOnly (525к — floorOnly) ---
  const r45_224 = letters.schedule.pairs.filter((p) => p.building === 45 && /^5\d\d/.test(p.room)).map((p) => p.room).sort();
  assert.equal(r45_224.length, 21);
  const plan224 = letters.plannedRooms.filter((p) => p.building === 45 && p.sheet === 224).map((p) => p.room).sort();
  assert.deepEqual(plan224, ['513к', '522к', '534к', '535к', '536к', '539к', '541к']);
  const fo224 = r45_224.filter((room) => foKeys.has(`45|${room}`));
  assert.equal(fo224.length, 14);
  assert.deepEqual(fo224, ['501к', '512к', '514к', '520к', '521к', '523к', '524к', '525к', '526к', '527к', '532к', '533к', '537к', '540к']);
  for (const room of plan224) {
    const p = letters.plannedRooms.find((x) => x.room === room);
    assert.equal(p.addedBy, 'rooms');
    assert.equal(p.building, 45);
    assert.equal(SCHEDULE_PAIRS[room]?.[0], 45);
    assert.ok(!foKeys.has(`45|${room}`));
  }
  assert.ok(foKeys.has('45|525к'));
  assert.equal(index.byId.get('l:45:525к')?.floorOnly, true);

  // --- 5. 45:225 — 13 пар: 3 комнаты rooms + 10 floorOnly (636к — floorOnly) ---
  const r45_225 = letters.schedule.pairs.filter((p) => p.building === 45 && /^6\d\d/.test(p.room)).map((p) => p.room).sort();
  assert.equal(r45_225.length, 13);
  const plan225 = letters.plannedRooms.filter((p) => p.building === 45 && p.sheet === 225).map((p) => p.room).sort();
  assert.deepEqual(plan225, ['609к', '617к', '637к']);
  const fo225 = r45_225.filter((room) => foKeys.has(`45|${room}`));
  assert.equal(fo225.length, 10);
  assert.deepEqual(fo225, ['601к', '602к', '604к', '605к', '606к', '610к', '618к', '621к', '636к', '639к']);
  for (const room of plan225) {
    const p = letters.plannedRooms.find((x) => x.room === room);
    assert.equal(p.addedBy, 'rooms');
    assert.equal(p.building, 45);
    assert.equal(SCHEDULE_PAIRS[room]?.[0], 45);
    assert.ok(!foKeys.has(`45|${room}`));
  }
  assert.ok(foKeys.has('45|636к'));
  assert.equal(index.byId.get('l:45:636к')?.floorOnly, true);
  // 10 B4 + 2 palace — ровно 12 плановых комнат
  assert.equal(letters.plannedRooms.filter((p) => p.addedBy === 'rooms').length, 10);
  assert.equal(letters.plannedRooms.filter((p) => p.addedBy === 'palace').length, 2);

  // --- 6. 15:111 — 18 пар: 314 и 329 от palace, остальные 16 на базовом плане; floorOnly 0 ---
  const floorOf = (room) => { const d = room.match(/^(\d+)/)?.[1] || ''; return d.length >= 4 ? Number(d.slice(0, 2)) : Number(d.slice(0, 1)); };
  const r15_111 = letters.schedule.pairs.filter((p) => p.building === 15 && floorOf(p.room) === 3).map((p) => p.room);
  assert.equal(r15_111.length, 18);
  const plan15 = letters.plannedRooms.filter((p) => p.building === 15).map((p) => [p.room, p.sheet, p.addedBy, p.count]).sort();
  assert.deepEqual(plan15, [['314', 111, 'palace', 12], ['329', 111, 'palace', 28]]);
  assert.deepEqual(SCHEDULE_PAIRS['314'].slice(0, 2), [15, 12]);
  assert.deepEqual(SCHEDULE_PAIRS['329'].slice(0, 2), [15, 28]);
  assert.equal(letters.floorOnly.filter((f) => f.building === 15).length, 0);
  assert.equal(letters.floorOnly.some((f) => f.room === '314' || f.room === '329'), false);
  for (const room of r15_111) {
    const isPlanned = room === '314' || room === '329';
    assert.equal(plannedKeys.has(`15|${room}`), isPlanned, `15:111 ${room} — palace только для 314/329`);
    if (!isPlanned) {
      const baseNode = [...index.byId.values()].find((n) => !n.floorOnly && n.kind === 'room' && Number(n.building) === 15 && normLabel(n.displayLabel || n.label) === normLabel(room));
      assert.ok(baseNode, `15:111 ${room} есть на базовом плане`);
      assert.equal(baseNode.scheduleSource?.buildingId, 15);
    }
  }
  // Если palace уже добавил 314/329 — расписание закреплено на них; если ещё нет — см. отдельный тест с синтезом.
  for (const room of ['314', '329']) {
    const nodes15 = [...index.byId.values()].filter((n) => n.kind === 'room' && !n.floorOnly && Number(n.building) === 15 && normLabel(n.displayLabel || n.label) === normLabel(room));
    const inPalace = layerNodesOf('palace').some((n) => n.kind === 'room' && Number(n.building) === 15 && Number(n.sheet) === 111 && n.label === room);
    if (inPalace) {
      assert.equal(nodes15.length, 1, `palace содержит ровно одну комнату ${room}`);
      assert.equal(nodes15[0].scheduleSource?.buildingId, 15);
    } else {
      assert.equal(nodes15.length, 0, `без palace.json узла ${room} в letters нет (не подменяем)`);
      assert.equal(letters.plannedRooms.find((p) => p.room === room)?.presentInLayer, false);
    }
    assert.equal(index.byId.has(`l:15:${room}`), false);
  }

  // --- 7. 38 (Х) и 28 (БМ): floorOnly, не настоящие точки ---
  assert.equal(letters.floorOnly.filter((f) => f.building === 38).length, 33);
  assert.equal(letters.floorOnly.filter((f) => f.building === 28).length, 2);
  for (const id of ['l:38:304х', 'l:28:406бм', 'l:28:407бм']) {
    assert.ok(foKeys.has(`${id.split(':')[1]}|${id.split(':')[2]}`), `floorOnly ${id}`);
    const n = index.byId.get(id);
    assert.ok(n && n.floorOnly === true && n.kind === 'poi');
    assert.equal((index.adj.get(id) || []).length, 0, `${id}: без рёбер/двери`);
  }
  // --- 8. 27 (Т): 42 вспомогательные подсказки hintOnly ---
  const fo27 = letters.floorOnly.filter((f) => f.scheduleBuildingId === 27);
  assert.equal(fo27.length, 42);
  assert.ok(fo27.every((f) => f.hintOnly === true && f.hasPoint === false && f.building === null && f.routeable === false));

  // --- 9. floorOnly-узлы не имеют рёбер и не привязаны к 29 ---
  const foIds = new Set(letters.floorOnly.map((f) => f.id));
  assert.equal(stackEdges.filter((e) => foIds.has(e.a) || foIds.has(e.b)).length, 0);
  assert.ok(!letters.nodes.some((n) => n.building === 29 || n.canonBuildingId === 29));
});

// Локальные внешние отчёты (.studio/...) — не часть поставки navigator/: в копии navigator без .studio
// тест пропускается; если папка есть, отсутствие файлов или расхождение — ошибка.
// Исторический отчёт p2 (18.12.2026, до появления 8 комнат листа 120 в upper): проверяем его
// внутреннюю согласованность как архив; актуальные счётчики (501 = 362+10+2+10+117) — в letters.json.
test('внешние исторические отчёты .studio/qa/navigator/p2/letters (18.12, до 8 комнат 120; skip без папки)', (t) => {
  const dirUrl = new URL('../../.studio/qa/navigator/p2/letters/', import.meta.url);
  if (!fs.existsSync(dirUrl)) {
    t.skip('.studio/qa/navigator/p2/letters отсутствует — внешние отчёты не проверяются');
    return;
  }
  const jsonUrl = new URL('verified-pairs.json', dirUrl);
  const mdUrl = new URL('verified-pairs.md', dirUrl);
  assert.ok(fs.existsSync(jsonUrl), 'папка .studio есть, но verified-pairs.json отсутствует');
  assert.ok(fs.existsSync(mdUrl), 'папка .studio есть, но verified-pairs.md отсутствует');
  const vp = JSON.parse(fs.readFileSync(jsonUrl, 'utf8'));
  assert.equal(vp.schema, 'navigator.letters.verified-pairs/1');
  assert.equal(vp.totals.pairs, 501);
  assert.equal(vp.totals.matchedBasePlan, 362);
  assert.equal(vp.totals.matchedRoomsLayer, 10);
  assert.equal(vp.totals.matchedPalaceLayer, 2);
  assert.equal(vp.totals.matchedExistingInline, 2);
  assert.equal(vp.totals.matchedOnPlan, 376);
  assert.equal(vp.totals.floorOnly, 125);
  assert.equal(vp.totals.nodesWithPoint, 83);
  assert.equal(vp.totals.noPointHints, 42);
  assert.equal(vp.totals.plannedRooms, 12);
  assert.equal(vp.plannedRooms.length, 12);
  assert.equal(vp.inlineMatched.length, 2);
  const s22 = vp.sheets['22:120'];
  assert.equal(s22.building, 22);
  assert.equal(s22.sheet, 120);
  assert.equal(s22.rooms.length, 9);
  assert.deepEqual(s22.rooms.map((r) => r.room).sort(), ['300а.2ю', '300аю', '306ю', '309ю', '329ю', '330аю', '331ю', '333ю', '335ю']);
  assert.ok(s22.rooms.every((r) => r.floorOnly && !r.planNode && r.floorOnlyId));
  const s123 = vp.sheets['22:123'];
  assert.equal(s123.building, 22);
  assert.equal(s123.sheet, 123);
  assert.equal(s123.rooms.length, 2);
  assert.ok(s123.rooms.every((r) => r.inlineNode && !r.floorOnly && r.planNode && r.inlineNode.layer === 'upper'));
  assert.deepEqual(s123.rooms.map((r) => r.inlineNode.id).sort(), ['p:123:600а.1ю', 'p:123:600аю']);
  const s45 = vp.sheets['45:224'];
  assert.equal(s45.building, 45);
  assert.equal(s45.sheet, 224);
  assert.equal(s45.rooms.length, 21);
  assert.deepEqual(s45.rooms.filter((r) => r.planned).map((r) => r.room).sort(), ['513к', '522к', '534к', '535к', '536к', '539к', '541к']);
  const fo45 = s45.rooms.filter((r) => r.floorOnly).map((r) => r.room);
  assert.equal(fo45.length, 14);
  for (const room of ['501к', '521к', '525к', '540к']) assert.ok(fo45.includes(room));
  assert.ok(s45.rooms.every((r) => r.planNode !== r.floorOnly));
  assert.ok(s45.rooms.filter((r) => r.planned).every((r) => r.sheet === 224 && r.floorOnlyId === null && r.addedBy === 'rooms'));
  const s45_6 = vp.sheets['45:225'];
  assert.equal(s45_6.building, 45);
  assert.equal(s45_6.sheet, 225);
  assert.equal(s45_6.rooms.length, 13);
  assert.deepEqual(s45_6.rooms.filter((r) => r.planned).map((r) => r.room).sort(), ['609к', '617к', '637к']);
  const fo225 = s45_6.rooms.filter((r) => r.floorOnly);
  assert.equal(fo225.length, 10);
  assert.ok(fo225.some((r) => r.room === '636к' && r.floorOnlyId === 'l:45:636к'));
  const s15 = vp.sheets['15:111'];
  assert.equal(s15.building, 15);
  assert.equal(s15.sheet, 111);
  assert.equal(s15.rooms.length, 18);
  assert.deepEqual(s15.rooms.filter((r) => r.planned).map((r) => r.room).sort(), ['314', '329']);
  assert.ok(s15.rooms.filter((r) => r.planned).every((r) => r.addedBy === 'palace' && r.floorOnly === false && r.sheet === 111));
  assert.ok(s15.rooms.filter((r) => !r.planned).every((r) => r.matchedBase && !r.floorOnly));
  assert.ok(!JSON.stringify(vp).includes('teacher'), 'в перечне нет преподавателей');
  assert.ok(!JSON.stringify(vp).includes('группа'), 'в перечне нет групп');
  const md = fs.readFileSync(mdUrl, 'utf8');
  assert.match(md, /45:225/);
  assert.match(md, /522к.*обычная комната rooms, лист 224/);
  assert.match(md, /525к.*floorOnly/);
  assert.match(md, /636к.*floorOnly/);
  assert.match(md, /22:123/);
  assert.match(md, /600а\.1ю.*существующая комната \(upper, лист 123\)/);
  assert.match(md, /15:111/);
  assert.match(md, /314.*обычная комната palace, лист 111/);
  assert.match(md, /329.*обычная комната palace, лист 111/);
  assert.match(md, /38 \(Х/);
  assert.match(md, /27 \(Т/);
  assert.match(md, /floorOnly: 125/);
});

// Плановые комнаты: rooms добавляет 10 комнат B4/45 на 224/225, palace — 2 комнаты 15/111 (314, 329).
// Сборка этих слоёв может быть ещё не обновлена — тогда недостающие узлы синтезируются в тесте;
// если уже обновлена — используются реальные. 600а.1ю/600аю уже есть в upper (inline).
const layerNodesOf = (name) => { try { return readJson(`../public/network/${name}.json`).nodes || []; } catch { return []; } };
const plannedInLayers = (p) => [...layerNodesOf(p.addedBy), ...layerNodesOf('rooms'), ...layerNodesOf('palace')].some((n) => n.kind === 'room'
  && Number(n.building) === p.building && Number(n.sheet) === p.sheet
  && (n.label === p.room || n.displayLabel === p.room));
const missingPlanned = PLANNED_ROOMS.filter((p) => !plannedInLayers(p));
const futureNodes = missingPlanned.map((p) => ({
  id: `test:future:${p.building}:${p.sheet}:${p.room}`, sheet: p.sheet, floor: String(p.floor), kind: 'room',
  label: p.room, building: p.building, point: [500, 500], center: [500, 500], access: 'door',
}));
const futureIndex = buildJourneyIndex(
  [{ nodes: applyRoomCodes([...mergedRaw, ...futureNodes], atlas), edges: [...stackEdges, ...(letters.edges || [])] }], atlas, composites,
);

test('rooms B4: 10 плановых комнат не дублируются с floorOnly; 525к и 636к — только этаж', () => {
  const foIds = new Set(letters.floorOnly.map((f) => f.id));
  const b4Planned = PLANNED_ROOMS.filter((p) => p.building === 45);
  assert.equal(b4Planned.length, 10);
  for (const p of b4Planned) {
    assert.ok(!foIds.has(`l:45:${p.room}`), `letters не содержит floorOnly для ${p.room}`);
    const matches = [...futureIndex.byId.values()].filter((n) => Number(n.building) === 45
      && (n.displayLabel || n.label) === p.room && n.kind === 'room');
    assert.equal(matches.length, 1, `ровно один плановый узел ${p.room} (не дубль)`);
    const node = matches[0];
    assert.equal(node.floorOnly, undefined, `${p.room}: обычная комната, не floorOnly`);
    assert.equal(node.label, p.room);
    assert.equal(node.displayLabel, p.room);
    assert.ok(!String(node.id).startsWith('l:'), `${p.room}: id плановый, не floorOnly`);
    assert.equal(node.scheduleSource?.buildingId, 45, `${p.room}: расписание закреплено (45)`);
    const found = searchJourney(futureIndex, p.room, 12);
    assert.ok(found.some((n) => n.id === node.id), `поиск «${p.room}» находит плановый узел`);
    assert.ok(found.every((n) => !(n.floorOnly && n.building === 45 && (n.displayLabel || n.label) === p.room)));
  }
  // 525к и 636к остаются floorOnly (только этаж), без планового дубля
  for (const room of ['525к', '636к']) {
    const fo = futureIndex.byId.get(`l:45:${room}`);
    assert.ok(fo && fo.floorOnly === true, `${room}: floorOnly`);
    assert.equal((futureIndex.adj.get(fo.id) || []).length, 0);
    const res = searchJourney(futureIndex, room, 12);
    assert.equal(res[0].id, `l:45:${room}`);
    assert.equal(res.some((n) => !n.floorOnly && Number(n.building) === 45 && n.label === room), false);
  }
  for (const room of ['522к', '637к', '609к']) {
    assert.ok(searchJourney(futureIndex, `Б4 ${room}`, 12).some((n) => !n.floorOnly && Number(n.building) === 45 && n.label === room), `Б4 ${room}`);
    assert.ok(searchJourney(futureIndex, `${room} Б4`, 12).some((n) => !n.floorOnly && Number(n.building) === 45 && n.label === room), `${room} Б4`);
  }
  if (missingPlanned.filter((p) => p.building === 45).length === 0) {
    for (const p of b4Planned) {
      const found = searchJourney(index, p.room, 12).filter((n) => !n.floorOnly && Number(n.building) === 45 && n.label === p.room);
      assert.equal(found.length, 1, `реальная сборка rooms содержит ${p.room}`);
    }
  }
});

test('palace 15/111: 314 и 329 — плановые комнаты, не floorOnly, расписание закрепляется', () => {
  const palacePlanned = PLANNED_ROOMS.filter((p) => p.addedBy === 'palace');
  assert.deepEqual(palacePlanned.map((p) => [p.room, p.building, p.sheet, p.floor]), [['314', 15, 111, 3], ['329', 15, 111, 3]]);
  const foIds = new Set(letters.floorOnly.map((f) => f.id));
  for (const p of palacePlanned) {
    assert.ok(!foIds.has(`l:15:${p.room}`), `letters не содержит floorOnly для 15:${p.room}`);
    const matches = [...futureIndex.byId.values()].filter((n) => n.kind === 'room' && Number(n.building) === 15
      && (n.displayLabel || n.label) === p.room && !n.floorOnly);
    assert.equal(matches.length, 1, `ровно одна комната 15:${p.room} (не дубль)`);
    const node = matches[0];
    assert.ok(!String(node.id).startsWith('l:'), `${p.room}: не floorOnly`);
    assert.equal(node.label, p.room, 'исходный label не меняется');
    assert.equal(node.displayLabel, p.room);
    assert.equal(node.scheduleSource?.buildingId, 15, `${p.room}: расписание закреплено на 15`);
    const expectedCount = p.room === '314' ? 12 : 28;
    assert.equal(node.scheduleSource?.pairs, expectedCount);
    const res = searchJourney(futureIndex, p.room, 12);
    assert.ok(res.some((n) => n.id === node.id), `поиск «${p.room}» находит комнату`);
    assert.ok(!res.some((n) => n.floorOnly && n.building === 15));
    assert.ok(searchJourney(futureIndex, `ГУК ${p.room}`, 12).some((n) => n.id === node.id), `ГУК ${p.room}`);
  }
  assert.equal(futureIndex.byId.has('l:15:314'), false);
  assert.equal(futureIndex.byId.has('l:15:329'), false);
  assert.ok(!letters.floorOnly.some((f) => f.building === 15));
  assert.ok(letters.unresolved.some((u) => u.id === 'palace-111-314-329'));
});

test('inline 22/123: 600а.1ю и 600аю — существующие комнаты upper, floorOnly удалены, расписание на них', () => {
  for (const [id, room, cnt] of [['p:123:600а.1ю', '600а.1ю', 2], ['p:123:600аю', '600аю', 14]]) {
    const n = index.byId.get(id);
    assert.ok(n, `существующий узел ${id}`);
    assert.equal(n.kind, 'room');
    assert.equal(n.floorOnly, undefined);
    assert.equal(n.label, room);
    assert.equal(n.displayLabel, room);
    assert.equal(n.scheduleSource?.buildingId, 22, `${id}: расписание закреплено на 22`);
    assert.equal(n.scheduleSource?.pairs, cnt);
    assert.equal(n.canonStatus, 'schedule');
  }
  assert.equal(index.byId.has('l:22:600а.1ю'), false);
  assert.equal(index.byId.has('l:22:600аю'), false);
  assert.equal(searchJourney(index, '600а.1ю', 12)[0].id, 'p:123:600а.1ю');
  assert.ok(searchJourney(index, '600аю', 12).some((n) => n.id === 'p:123:600аю'));
  assert.equal(searchJourney(index, '600а.1ю', 12).some((n) => n.floorOnly), false);
  assert.equal(searchJourney(index, '600аю', 12).some((n) => n.floorOnly), false);
  assert.ok(letters.unresolved.some((u) => u.id === 'inline-123-600'));
});

test('канон листа 120: 330юа/330аю, 313юа, 325юв без лишнего «ю»; 345 строго без суффикса', () => {
  // 330юа — подпись плана; пара ЛКС называется 330аю (корпус 22, 24 встречи), это та же комната
  const n330 = codeOne({ label: '330юа', building: 22, sheet: 120, aliases: ['330аю'] });
  assert.equal(n330.label, '330юа', 'исходная подпись не меняется');
  assert.equal(n330.displayLabel, '330юа', 'никакого «330юаю»');
  assert.equal(n330.canonStatus, 'schedule');
  assert.equal(n330.canonBuildingId, 22);
  assert.deepEqual([n330.scheduleSource.buildingId, n330.scheduleSource.pairs], [22, 24]);
  assert.ok(n330.aliases.includes('330аю'), 'вариант написания из ЛКС');
  // 330аю как отдельная метка (не комната upper) по-прежнему канонизируется как 330аю → 22
  const n330a = codeOne({ label: '330аю', building: 22 });
  assert.equal(n330a.displayLabel, '330аю');
  assert.equal(n330a.scheduleSource.buildingId, 22);
  assert.equal(n330a.scheduleSource.pairs, 24);
  // 313юа и 325юв: «ю» уже внутри обозначения — стандартный суффикс не добавляется
  for (const [label, alias, display] of [['313юа', '313аю', '313юа'], ['325юв', '325вю', '325юв']]) {
    const n = codeOne({ label, building: 22, sheet: 120, aliases: [alias] });
    assert.equal(n.displayLabel, display, `${label}: без лишнего «ю»`);
    assert.equal(n.canonStatus, 'official');
    assert.equal(n.canonBuildingId, 22);
    assert.ok(n.aliases.includes(alias), `${label}: алиас ${alias}`);
    assert.ok(!n.aliases.some((a) => a.includes(display + 'ю')), `${label}: нет ${display}ю`);
  }
  // 345 — читальный зал: подпись строго 345, «345ю» только алиас; 345э не затрагивается
  const n345 = codeOne({ label: '345', building: 22, sheet: 120, aliases: ['читальный зал', '345 ГУК', '345ю'] });
  assert.equal(n345.label, '345');
  assert.equal(n345.displayLabel, '345');
  assert.equal(n345.canonStatus, 'override');
  assert.equal(n345.canonBuildingId, 22);
  assert.equal(n345.scheduleSource, undefined);
  for (const a of ['читальный зал', '345 ГУК', '345ю']) assert.ok(n345.aliases.includes(a), `345: ${a}`);
  assert.ok(!n345.aliases.some((a) => /345э/i.test(a)), '345 не получает 345э');
  // 300а.2ю остаётся обычной парой ЛКС 22 (2 встречи) — наверх его не поднимаем
  const n300 = codeOne({ label: '300а.2ю', building: 22 });
  assert.equal(n300.displayLabel, '300а.2ю');
  assert.deepEqual([n300.scheduleSource.buildingId, n300.scheduleSource.pairs], [22, 2]);
});

test('лист 120 upper: 43 комнаты, точные ID, расписание 8 пар, алиасы и поиск; 300а.2ю только этаж', () => {
  const upper120 = readJson('../public/network/upper.json').nodes.filter((n) => n.sheet === 120);
  const expectIds = [
    'l:22:300аю', 'l:22:306ю', 'l:22:309ю', 'l:22:329ю', 'l:22:330аю', 'l:22:331ю', 'l:22:333ю', 'l:22:335ю',
    'poi:120:339ю',
    'p:120:300ю', 'p:120:302ю', 'p:120:304ю', 'p:120:308ю', 'p:120:310ю', 'p:120:312ю', 'p:120:316ю',
    'p:120:301ю', 'p:120:303ю', 'p:120:303аю', 'p:120:305ю', 'p:120:307ю', 'p:120:311ю',
    'p:120:313ю', 'p:120:315ю', 'p:120:317ю', 'p:120:319ю', 'p:120:321ю', 'p:120:323ю',
    'p:120:318ю', 'p:120:320ю', 'p:120:320.1ю', 'p:120:328ю', 'p:120:330ю', 'p:120:336ю',
    'p:120:325ю', 'p:120:325юв', 'p:120:327ю', 'p:120:337ю', 'p:120:339аю', 'p:120:345',
    'p:120:cafe', 'p:120:wc', 'p:120:313юа',
  ];
  assert.equal(expectIds.length, 43);
  assert.equal(upper120.length, 43, '43 именованные комнаты листа 120');
  assert.deepEqual(upper120.map((n) => n.id).sort(), [...expectIds].sort(), 'ID точно по контракту');
  assert.equal(new Set(upper120.map((n) => n.label)).size, 43, 'подписи уникальны');
  assert.equal(new Set(upper120.map((n) => n.center.join(','))).size, 43, 'center не дублируются');
  assert.equal(new Set(upper120.map((n) => n.point.join(','))).size, 43, 'пороги не дублируются');
  for (const n of upper120) {
    assert.equal(n.kind, 'room', n.id);
    assert.equal(n.access, 'door', n.id);
    assert.equal(n.building, 22, n.id);
    assert.equal(n.floor, 3, n.id);
    assert.notDeepEqual(n.point, n.center, `${n.id}: point (порог) и center (комната) — разные точки`);
    assert.ok(Array.isArray(n.aliases) && n.aliases.length > 0, `${n.id}: алиасы`);
  }
  // старые серые u:120:* и POI-ориентир удалены; 339ю — комната (проверяется ниже)
  assert.equal(upper120.some((n) => n.id.startsWith('u:120:') || n.uncertain), false);
  assert.equal(upper120.some((n) => n.kind !== 'room'), false);

  // 8 бывших floorOnly из расписания — теперь настоящие комнаты, не floorOnly, без дублей
  for (const room of ['300аю', '306ю', '309ю', '329ю', '330аю', '331ю', '333ю', '335ю']) {
    const id = `l:22:${room}`;
    const node = index.byId.get(id);
    assert.ok(node, `узел ${id}`);
    assert.equal(node.kind, 'room');
    assert.equal(node.access, 'door');
    assert.equal(node.floorOnly, undefined);
    assert.equal(node.building, 22);
    assert.equal(node.floor, 3);
    assert.equal(node.scheduleSource?.buildingId, 22, `${id}: расписание`);
    assert.equal(node.scheduleSource?.pairs, SCHEDULE_PAIRS[room][1], `${id}: встреч ЛКС`);
    const expectLabel = room === '330аю' ? '330юа' : room;
    assert.equal(node.label, expectLabel, `${id}: подпись`);
    assert.equal(node.displayLabel, expectLabel, `${id}: displayLabel`);
    assert.equal(searchJourney(index, expectLabel, 12)[0].id, id, `поиск «${expectLabel}»`);
  }
  // ни одной второй комнаты 330аю/330юа
  const rooms330 = [...index.byId.values()].filter((n) => !n.floorOnly && n.kind === 'room' && n.building === 22
    && ['330юа', '330аю'].includes(n.label));
  assert.deepEqual(rooms330.map((n) => n.id), ['l:22:330аю'], 'ровно одна комната 330юа');
  assert.equal(index.byId.has('p:120:330юа'), false, 'отдельной p:120:330юа нет');
  for (const q of ['330юа', '330аю', '330 аю']) {
    assert.deepEqual(ids(q, 12).filter((id) => id === 'l:22:330аю'), ['l:22:330аю'], `поиск «${q}» находит 330юа`);
    assert.equal(searchJourney(index, q, 12).some((n) => n.floorOnly && n.building === 22), false, `${q}: без floorOnly-дубля`);
  }
  // 330ю (1845,3110) и 330юа — разные комнаты
  assert.equal(index.byId.get('p:120:330ю').label, '330ю');
  assert.equal(index.byId.get('l:22:330аю').label, '330юа');
  assert.notEqual(index.byId.get('p:120:330ю').id, index.byId.get('l:22:330аю').id);

  // 300а.2ю — строго только этаж (floorOnly), не комната upper и без дубля
  const fo300 = index.byId.get('l:22:300а.2ю');
  assert.ok(fo300 && fo300.floorOnly === true, '300а.2ю только этаж');
  assert.equal(fo300.kind, 'poi');
  assert.equal(fo300.sheet, 0);
  assert.equal(upper120.some((n) => n.label === '300а.2ю'), false, 'на листе 120 комнаты 300а.2ю нет');
  assert.equal([...index.byId.values()].some((n) => !n.floorOnly && n.kind === 'room' && n.building === 22
    && (n.displayLabel || n.label) === '300а.2ю'), false);
  assert.deepEqual(searchJourney(index, '300а.2ю', 12).map((n) => n.id), ['l:22:300а.2ю']);
  assert.equal(searchJourney(index, '300а.2ю', 12)[0].floorOnly, true);

  // 339ю — настоящая комната с прежним id poi:120:339ю, алиас «Студенческий совет»
  const n339 = index.byId.get('poi:120:339ю');
  assert.ok(n339);
  assert.equal(n339.kind, 'room');
  assert.equal(n339.access, 'door');
  assert.equal(n339.label, '339ю');
  assert.equal(n339.floorOnly, undefined);
  assert.ok(n339.aliases.includes('Студенческий совет'));
  assert.ok(n339.aliases.includes('ауд. 339ю'));
  assert.ok(ids('Студенческий совет').includes('poi:120:339ю'));
  assert.ok(ids('339ю').includes('poi:120:339ю'));

  // 345 — читальный зал, строго «345»; 345э (корпус 12) не сломан и ищется отдельно
  const n345 = index.byId.get('p:120:345');
  assert.ok(n345);
  assert.equal(n345.label, '345');
  assert.equal(n345.displayLabel, '345');
  assert.equal(n345.building, 22);
  for (const a of ['читальный зал', '345 ГУК', '345ю']) assert.ok(n345.aliases.includes(a), `345: ${a}`);
  for (const q of ['345', '345ю', '345 ю', 'читальный зал', '345 ГУК', 'ГУК 345']) {
    assert.ok(ids(q).includes('p:120:345'), `поиск «${q}» находит 345`);
  }
  const n345e = index.byId.get('p:55:345');
  assert.ok(n345e, '345э во дворце/Э корпусе на месте');
  assert.equal(n345e.displayLabel, '345э');
  assert.equal(n345e.building, 12);
  assert.deepEqual(ids('345э'), ['p:55:345'], '345э ищется отдельно от 345');
  assert.equal(ids('345э').includes('p:120:345'), false);
  assert.equal(searchJourney(index, '345', 12)[0].id, 'p:120:345', 'по «345» первой идёт комната 345');

  // алиасы комнат 120
  for (const [q, id] of [
    ['313аю', 'p:120:313юа'], ['325вю', 'p:120:325юв'], ['339юа', 'p:120:339аю'],
    ['читальный зал', 'p:120:345'], ['345 ГУК', 'p:120:345'],
    ['столовая южного крыла', 'p:120:cafe'], ['женский туалет', 'p:120:wc'], ['санузел Ж', 'p:120:wc'],
  ]) {
    assert.ok(ids(q).includes(id), `поиск «${q}» находит ${id}`);
  }
  assert.equal(index.byId.get('p:120:cafe').label, 'Столовая');
  assert.equal(index.byId.get('p:120:wc').label, 'Ж');
  // «319», «320», «330» во дворце и 345э не сломаны новыми комнатами
  assert.equal(index.byId.get('p:111:330').label, '330');
  assert.equal(index.byId.get('p:111:330').displayLabel, '330');
  assert.equal(index.byId.get('p:111:330').building, 15);
  assert.ok(ids('дворец 330').includes('p:111:330'));
  assert.ok(ids('330').includes('p:111:330'));
  assert.equal(index.byId.get('p:111:319').label, '319');
  assert.equal(index.byId.get('p:111:319').building, 15);
  assert.ok(ids('319').includes('p:111:319'));
  assert.ok(ids('320').includes('p:55:320'), '320э остаётся в поиске');
  assert.ok(ids('320').includes('p:120:320ю'));
  assert.ok(!ids('320.1ю').some((id) => id === 'p:120:320ю'), '320.1ю не подменяет 320ю');
});

test('номер+буква не скрывается за одноимённым планом без буквы', () => {
  const sheet003 = index.byId.get('p:31:003Б');
  if (sheet003) assert.equal(sheet003.displayLabel, '003Б');
  assert.ok(ids('003бм').includes('l:7:003бм'));
  const shadowNode = { id: 'test:plan525', sheet: 224, floor: '5', kind: 'room', label: '525', building: 45, point: [10, 10], center: [10, 10], access: 'door' };
  const shadowIndex = buildJourneyIndex(
    [{ nodes: applyRoomCodes([...mergedRaw, shadowNode], atlas), edges: [...stackEdges, ...(letters.edges || [])] }], atlas, composites,
  );
  const fo = shadowIndex.byId.get('l:45:525к');
  assert.ok(fo && fo.floorOnly === true);
  assert.equal((shadowIndex.adj.get(fo.id) || []).length, 0);
  assert.ok(searchJourney(shadowIndex, '525к', 12).some((n) => n.id === 'l:45:525к'), '525к не скрыт планом 525');
  assert.ok(searchJourney(shadowIndex, '525 к', 12).some((n) => n.id === 'l:45:525к'));
  assert.ok(searchJourney(shadowIndex, 'Б4 525к', 12).some((n) => n.id === 'l:45:525к'));
  assert.ok(searchJourney(shadowIndex, '525', 12).some((n) => n.id === 'test:plan525'), 'план 525 находится по запросу без буквы');
  assert.equal(shadowIndex.byId.get('test:plan525').displayLabel, '525', 'план без буквы не получает чужую букву');
  assert.ok(!letters.floorOnly.some((f) => f.building === 45 && f.room === '522к'));
});

test('Х (38) и БМ (28): остались floorOnly, не настоящие точки, ищутся по буквам', () => {
  for (const [id, anchor, room] of [['l:38:304х', 'b:38', '304х'], ['l:38:201х', 'b:38', '201х'], ['l:28:406бм', 'b:28', '406бм'], ['l:28:407бм', 'b:28', '407бм']]) {
    const n = index.byId.get(id);
    assert.ok(n, `узел ${id}`);
    assert.equal(n.kind, 'poi', 'не настоящая комната');
    assert.equal(n.floorOnly, true);
    assert.equal(n.hasPoint, true);
    assert.equal(n.pointIsAnchor, true);
    assert.equal(n.anchorId, anchor);
    assert.equal(n.buildingCode ?? (n.building === 38 ? 'х' : 'бм'), n.building === 38 ? 'х' : 'бм');
    assert.equal((index.adj.get(id) || []).length, 0, 'нет рёбер/двери');
    assert.match(n.canonNote || '', /не доказано|не дверь/i);
    assert.equal(n.displayLabel, room);
  }
  for (const [q, id] of [
    ['304х', 'l:38:304х'], ['304 х', 'l:38:304х'], ['х 304', 'l:38:304х'], ['X 304', 'l:38:304х'],
    ['B1 304х', 'l:38:304х'], ['304х Х', 'l:38:304х'], ['ХимЛаб 304х', 'l:38:304х'],
    ['304x', 'l:38:304х'], ['304X', 'l:38:304х'], ['304 x', 'l:38:304х'], ['x 304', 'l:38:304х'], ['X 304x', 'l:38:304х'],
    ['406 бм', 'l:28:406бм'], ['406бм', 'l:28:406бм'], ['БМ 406', 'l:28:406бм'], ['бм 406', 'l:28:406бм'],
    ['407 бм', 'l:28:407бм'], ['407бм', 'l:28:407бм'], ['БМ 407', 'l:28:407бм'],
  ]) {
    assert.ok(ids(q).includes(id), `запрос «${q}» находит ${id}`);
  }
  for (const id of ['l:38:304х', 'l:28:406бм']) {
    const r = planJourney(index, ['b:19', id]);
    assert.ok(['ok', 'partial'].includes(r.status), `${id}: статус ${r.status}`);
    assert.match(r.message, /ориентир|не к двери/i);
    assert.ok(!r.steps.some((s) => s.to === id || s.from === id));
  }
  assert.ok(![...index.byId.values()].some((n) => !n.floorOnly && n.kind === 'room' && n.building === 38 && (n.displayLabel || n.label) === '304х'));
  assert.ok(![...index.byId.values()].some((n) => !n.floorOnly && n.kind === 'room' && n.building === 28 && ['406бм', '407бм'].includes(n.displayLabel || n.label)));
});

test('латинская x и кириллическая х: 304x ↔ 304х, метки не ломаются', () => {
  // Канон: метка 304x (латинская x) -> displayLabel 304х, label не меняется, расписание 38
  const nx = codeOne({ label: '304x', building: 38 });
  assert.equal(nx.label, '304x');
  assert.equal(nx.displayLabel, '304х');
  assert.equal(nx.canonStatus, 'schedule');
  assert.equal(nx.canonBuildingId, 38);
  assert.equal(nx.scheduleSource.buildingId, 38);
  assert.equal(nx.scheduleSource.pairs, 56);
  const nxAliases = new Set([nx.label, ...nx.aliases].map((a) => a.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ')));
  for (const a of ['304х', '304x', '304 x', '304 х', 'x 304x', 'x 304', 'b1 304х']) assert.ok(nxAliases.has(a), `алиас ${a}`);
  // Заглавная латинская X — тоже раскладка х, а не вариант номера
  const nX = codeOne({ label: '304X', building: 38 });
  assert.equal(nX.label, '304X');
  assert.equal(nX.displayLabel, '304х');
  assert.equal(nX.canonBuildingId, 38);
  // Кириллическая метка 304х остаётся как была, получает латинские алиасы
  const nc = codeOne({ label: '304х', building: 38 });
  assert.equal(nc.label, '304х');
  assert.equal(nc.displayLabel, '304х');
  assert.equal(nc.canonStatus, 'schedule');
  const ncAliases = new Set([nc.label, ...nc.aliases].map((a) => a.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ')));
  assert.ok(ncAliases.has('304x'));
  assert.ok(ncAliases.has('304 x'));
  // Поиск по существующему floorOnly 304х: любая раскладка
  const fo = index.byId.get('l:38:304х');
  assert.equal(fo.label, '304х');
  assert.equal(fo.displayLabel, '304х');
  for (const q of ['304х', '304x', '304X', '304 x', '304 х', 'x 304', 'х 304', 'X 304', 'X 304x']) {
    assert.ok(ids(q).includes('l:38:304х'), `запрос «${q}» находит 304х`);
  }
  // Плановая комната с меткой 304x: ищется и по 304х, и по 304x; исходная метка цела
  const xPlan = { id: 'test:plan304x', sheet: 197, floor: '1', kind: 'room', label: '304x', building: 38, point: [10, 10], center: [10, 10], access: 'plan' };
  const xIndex = buildJourneyIndex(
    [{ nodes: applyRoomCodes([...mergedRaw, xPlan], atlas), edges: [...stackEdges, ...(letters.edges || [])] }], atlas, composites,
  );
  const xn = xIndex.byId.get('test:plan304x');
  assert.equal(xn.label, '304x');
  assert.equal(xn.displayLabel, '304х');
  assert.equal(xn.scheduleSource?.buildingId, 38);
  for (const q of ['304х', '304x', '304X', '304 x', 'x 304']) {
    assert.ok(searchJourney(xIndex, q, 12).some((n) => n.id === 'test:plan304x'), `поиск «${q}» находит план 304x`);
  }
  // «не ломать текущие метки»: 304х остаётся 304х, а не переписывается в 304x
  assert.equal(index.byId.get('l:38:304х').label, '304х');
  assert.equal(xn.label, '304x');
});

test('Т (27): вспомогательные floorOnly с пояснениями, без точки и без маршрута', () => {
  const tNode = index.byId.get('l:27:525т');
  assert.equal(tNode.hintOnly, true);
  assert.equal(tNode.scheduleBuildingId, 27);
  assert.equal(tNode.scheduleBuildingName, 'Технологический корпус');
  assert.equal(tNode.hasPoint, false);
  assert.equal(tNode.building ?? null, null);
  assert.equal(tNode.pointIsAnchor, false);
  assert.match(tNode.canonNote || '', /вспомогательн|подсказк|без точки|не путать с МТ/i);
  assert.equal(tNode.scheduleSource.buildingId, 27);
  assert.equal(index.byId.get('l:27:525т')?.floorOnly, true);
  assert.ok(!('hintOnly' in index.byId.get('l:45:525к')), 'hintOnly только у Т');
  assert.ok(letters.unresolved.some((u) => u.id === 'suffix-t' && /hintOnly|вспомогательн/i.test(u.rule || '')));
  const r = planJourney(index, ['b:20', 'l:27:525т']);
  assert.equal(r.status, 'none');
  assert.match(r.message, /525т/);
  assert.match(r.message, /не строится|не найден/i);
});
