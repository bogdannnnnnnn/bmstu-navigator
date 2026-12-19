// Исполняемые строгие тесты навигатора ГУК (реальный public/js/journey.js + все доступные слои public/network/*.json).
// Запуск: node --test navigator/tests/guk-continuity.test.mjs
//
// FR и принципы:
// - 319 ↔ 511ю: от порога 319 на [2414,559] к уточнённому порогу 511ю на [2400,2603]
//   через тамбур [2400,2700] и лестницу В на пятом этаже (s:122:bar, ≈[2270,2700]);
// - лестница В 2–5 (новая 2↔3 + 3↔4↔5 в одной лестничной цепочке);
// - все площадки (stairs/lift) по atlas ГУК (корпуса 15/17/19/21/22, node.building не всегда задан);
// - геометрическая непрерывность и отсутствие телепортаций/фиктивных линий на guide/gap в широкой матрице;
// - без неверного status=same для разных точек;
// - известные границы неполных данных (plan-only/служебные/изолированные помещения, вложенные двери,
//   неподтверждённые guide/gap-переходы, отсоединённые фрагменты) фиксируются отдельно от дефектов:
//   настоящая изоляция при честном partial/none допустима, реальный разрыв — невалидный результат.
// Тесты НЕ требуют отсутствия неразмеченных кабинетов/лестниц и НЕ запрещают допустимые none/partial
// для граничных узлов; геометрические критерии не ослабляются.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  loadModel,
  auditRoute,
  runRoute,
  buildingOfNode,
  buildingOfSheet,
  displayOfNode,
  dist,
  doorCandidatesForNode,
  floorOfSheet,
  isGukNode,
  isGukSheet,
  isPoint,
  matchCandidate,
  sheetOf,
  sheetPointToDisplay,
  GEOMETRIC_KINDS,
  NON_GRAPHIC_KINDS,
  TELEPORT_SEGMENT_PX,
  NETWORK_ORDER,
  COORD_EPS,
} from '../tools/audit-guk/lib.mjs';
import {
  analyzeInventory,
  analyzeEdges,
  analyzeConnectivity,
  buildRouteMatrix,
  analyzeRouteMatrix,
  analyzeKeyRoutes,
  selectMatrixPoints,
  classifySameFloorAltStairs,
  SPEC_511YU,
} from '../tools/audit-guk/analysis.mjs';
import { floorLabelGapsSummary } from '../tools/audit-guk/run.mjs';
import { planJourney, journeyPoint } from '../public/js/journey.js';

const model = loadModel();

let invCache = null;
let edgesCache = null;
let connCache = null;
let matrixCache = null;
let matrixResCache = null;
let keyCache = null;
let selectionCache = null;
let landingCache = null;
const getInv = () => (invCache ??= analyzeInventory(model));
const getEdges = () => (edgesCache ??= analyzeEdges(model));
const getConn = () => (connCache ??= analyzeConnectivity(model));
const getSelection = () => (selectionCache ??= selectMatrixPoints(model));
const getMatrix = () => (matrixCache ??= buildRouteMatrix(model));
const getMatrixRes = () => (matrixResCache ??= analyzeRouteMatrix(model, getMatrix()));
const getKey = () => (keyCache ??= analyzeKeyRoutes(model));

function boundarySet() {
  const c = getConn();
  return new Set([...c.doorsAndStairs.summary.disconnectedIds, ...c.doorsAndStairs.summary.gapOnlyIds]);
}

function transitStatusOf(queryNodeId) {
  const c = getConn();
  const d = c.doorsAndStairs.nodes.find((n) => n.id === queryNodeId);
  if (d) return d.transitStatus;
  const l = c.lifts.nodes.find((n) => n.id === queryNodeId);
  if (l) return l.transitStatus;
  const door = c.doors.nodes.find((n) => n.id === queryNodeId);
  if (door) return door.transitStatus;
  const st = c.stairs.nodes.find((n) => n.id === queryNodeId);
  if (st) return st.transitStatus;
  return null;
}

function isReliableEndpoint(id) {
  return transitStatusOf(id) === 'main-no-gap';
}

function assertGeometryAudit(audit, label) {
  assert.equal(audit.ok, true, `${label}: ошибки геометрии/контракта: ${JSON.stringify(audit.errors)}`);
  assert.equal(audit.metrics.breaks, 0, `${label}: разрывы/скачки между шагами: ${audit.metrics.breaks}`);
  assert.ok(audit.metrics.maxSegment <= TELEPORT_SEGMENT_PX, `${label}: телепортация внутри шага ${audit.metrics.maxSegment} px > ${TELEPORT_SEGMENT_PX} px`);
}

function formatFailures(failures) {
  return failures.slice(0, 12).map((f) => `${f.name || f.code || ''}: ${f.summary || f.message || JSON.stringify(f)}`).join('\n');
}

/* -------------------------------------------------------------------------- */
/* 01. Atlas: все листы ГУК, узлы без node.building                           */
/* -------------------------------------------------------------------------- */

test('01 · atlas ГУК: все листы корпусов 15/17/19/21/22 и узлы без node.building', () => {
  const GUK = new Set([15, 17, 19, 21, 22]);
  const atlasSheets = [];
  for (const b of model.atlas.buildings || []) {
    if (!GUK.has(Number(b.id))) continue;
    for (const lv of b.levels || []) atlasSheets.push(Number(lv.id));
  }
  const expectedSheets = [...new Set(atlasSheets)].sort((a, b) => a - b);
  assert.ok(expectedSheets.length > 0, 'в atlas нет листов ГУК');
  assert.deepEqual(model.sheets.guk, expectedSheets, 'набор листов ГУК должен совпадать с atlas/index (building 15,17,19,21,22)');

  const inv = getInv();
  assert.equal(inv.sheets.length, expectedSheets.length, 'инвентарь должен содержать все листы ГУК из atlas');
  assert.deepEqual(inv.sheets.map((s) => s.sheet), expectedSheets);
  for (const s of inv.sheets) {
    const info = model.sheets.info.get(s.sheet);
    assert.ok(info, `лист ${s.sheet} отсутствует в atlas`);
    assert.ok(GUK.has(s.building), `лист ${s.sheet} приписан не к корпусу ГУК: ${s.building}`);
    assert.equal(s.building, info.building, `корпус листа ${s.sheet}`);
    assert.equal(s.building, buildingOfSheet(model, s.sheet));
    assert.equal(s.label, info.label, `подпись листа ${s.sheet}`);
    assert.equal(s.w, info.w);
    assert.equal(s.h, info.h);
  }

  // Все доступные слои сети прочитаны, сборка индекса без дефектов.
  const loadedNames = model.layers.filter((l) => l.status === 'loaded').map((l) => l.name);
  assert.equal(model.layers.filter((l) => l.status !== 'loaded').length, 0, `слои с ошибками чтения: ${JSON.stringify(model.layers.filter((l) => l.status !== 'loaded'))}`);
  for (const name of NETWORK_ORDER) {
    assert.ok(loadedNames.includes(name), `слой public/network/${name}.json должен быть доступен и загружен (все слои контракта)`);
  }
  assert.deepEqual(model.index.defects, [], 'buildJourneyIndex зафиксировал дефекты данных');

  // Все узлы ГУК привязаны к листам atlas; node.building может отсутствовать, но не противоречит листу.
  const allNodes = [...model.index.byId.values()];
  const gukNodes = allNodes.filter((n) => isGukNode(model, n));
  assert.ok(gukNodes.length > 0, 'в сети нет узлов ГУК');
  let missingBuildingField = 0;
  for (const n of gukNodes) {
    assert.ok(isGukSheet(model, sheetOf(n)), `узел ${n.id}: лист ${n.sheet} не из atlas ГУК`);
    const bySheet = buildingOfSheet(model, sheetOf(n));
    assert.ok(GUK.has(bySheet), `узел ${n.id}: лист ${n.sheet} → корпус ${bySheet}`);
    assert.equal(buildingOfNode(model, n), bySheet, `узел ${n.id}: корпус должен определяться по листу atlas (node.building не всегда задан)`);
    if (n.building === undefined || n.building === null || String(n.building).trim() === '') missingBuildingField++;
    else assert.equal(Number(n.building), bySheet, `узел ${n.id}: node.building=${n.building} противоречит листу ${n.sheet} (${bySheet})`);
  }
  assert.ok(missingBuildingField > 0, 'в данных ожидаются узлы без node.building (проверка вывода корпуса по atlas)');
  assert.equal(inv.totals.gukNodes, gukNodes.length);
});

/* -------------------------------------------------------------------------- */
/* 02. Инвентаризация и все площадки по atlas                                  */
/* -------------------------------------------------------------------------- */

test('02 · инвентаризация: stairs, вертикали, доступ, plan-only, тупики, лифты, изолированные, guide/gap + все площадки по atlas', () => {
  const inv = getInv();
  const idx = model.index;
  const byId = idx.byId;
  const gukNodes = [...byId.values()].filter((n) => isGukNode(model, n));

  // Лестницы и лифты.
  const idxStairs = gukNodes.filter((n) => n.kind === 'stairs').map((n) => n.id).sort();
  const idxLifts = gukNodes.filter((n) => n.kind === 'lift').map((n) => n.id).sort();
  assert.deepEqual(inv.stairs.map((s) => s.id).sort(), idxStairs, 'инвентарь лестниц должен покрывать все узлы kind=stairs ГУК');
  assert.deepEqual(inv.lifts.map((l) => l.id).sort(), idxLifts, 'инвентарь лифтов должен покрывать все узлы kind=lift ГУК');
  assert.equal(inv.totals.stairNodes, idxStairs.length);
  assert.equal(inv.totals.liftNodes, idxLifts.length);
  const stairClasses = new Set(['vertical-landing', 'vertical-only-landing', 'walk-only-deadend', 'isolated']);
  const liftClasses = new Set(['lift-vertical', 'lift-hall-no-vertical', 'isolated']);
  for (const s of inv.stairs) {
    assert.ok(stairClasses.has(s.classification), `лестница ${s.id}: неизвестная классификация ${s.classification}`);
    assert.equal(s.sheet, sheetOf(byId.get(s.id)), `лестница ${s.id}: лист узла`);
    assert.equal(buildingOfNode(model, byId.get(s.id)), buildingOfSheet(model, s.sheet), `лестница ${s.id}: корпус по atlas`);
    assert.ok(Array.isArray(s.categories) && s.categories.includes(s.classification), `лестница ${s.id}: категории`);
  }
  for (const l of inv.lifts) {
    assert.ok(liftClasses.has(l.classification), `лифт ${l.id}: неизвестная классификация ${l.classification}`);
    assert.equal(buildingOfNode(model, byId.get(l.id)), buildingOfSheet(model, l.sheet), `лифт ${l.id}: корпус по atlas`);
  }

  // Вертикальные рёбра и цепочки.
  const idxVertical = idx.edges.filter((e) => {
    if (e.kind !== 'stairs' && e.kind !== 'lift') return false;
    const a = byId.get(e.a);
    const b = byId.get(e.b);
    return isGukNode(model, a) || isGukNode(model, b);
  });
  assert.equal(inv.verticals.edges.length, idxVertical.length, 'инвентарь вертикальных рёбер должен покрывать все stairs/lift рёбра ГУК');
  assert.equal(inv.totals.verticalEdges, idxVertical.length);
  const chains = inv.verticals.chains;
  const chainEdgesCount = chains.reduce((sum, c) => sum + c.edgeCount, 0);
  assert.equal(chainEdgesCount, idxVertical.length, 'каждое вертикальное ребро должно входить ровно в одну цепочку');
  for (const c of chains) {
    assert.ok(c.ids.length >= 2, `цепочка ${c.kind} ${c.ids.join('↔')}: меньше 2 узлов`);
    assert.equal(c.edgeCount, c.edges.length, `цепочка ${c.ids.join('↔')}: edgeCount`);
    for (const id of c.ids) assert.ok(byId.has(id), `цепочка ссылается на отсутствующий узел ${id}`);
  }

  // Доступ и plan-only.
  const planIds = gukNodes.filter((n) => n.kind === 'room' && n.access === 'plan').map((n) => n.id).sort();
  const doorIds = gukNodes.filter((n) => n.kind === 'room' && n.access === 'door').map((n) => n.id).sort();
  assert.deepEqual([...inv.access.planOnly.ids].sort(), planIds, 'plan-only список должен совпадать с access=plan');
  assert.deepEqual([...inv.access.doors.ids].sort(), doorIds, 'doors список должен совпадать с access=door');
  assert.equal(inv.totals.planRooms, planIds.length);
  assert.equal(inv.totals.doorRooms, doorIds.length);
  assert.equal(inv.access.planOnly.bySheet.reduce((s, x) => s + x.count, 0), planIds.length, 'plan-only по листам');
  for (const g of inv.access.planOnly.bySheet) {
    assert.equal(g.count, g.ids.length);
    assert.ok(inv.sheets.some((s) => s.sheet === g.sheet), `plan-only ссылается на неизвестный лист ${g.sheet}`);
  }
  const nestedSet = new Set(inv.access.doors.nestedIds);
  for (const n of inv.access.doors.nested) {
    assert.ok(nestedSet.has(n.id));
    assert.ok(doorIds.includes(n.id), `вложенная дверь ${n.id} должна быть access=door`);
  }

  // Изолированные и guide/gap.
  const isolatedCount = gukNodes.filter((n) => (idx.adj.get(n.id) || []).length === 0).length;
  assert.equal(inv.isolated.total, isolatedCount, 'изолированные узлы');
  assert.equal(Object.values(inv.isolated.byClass).reduce((s, x) => s + x.count, 0), isolatedCount);
  const idxGuide = idx.edges.filter((e) => e.kind === 'guide' && (isGukNode(model, byId.get(e.a)) || isGukNode(model, byId.get(e.b))));
  const idxGap = idx.edges.filter((e) => e.kind === 'gap' && (isGukNode(model, byId.get(e.a)) || isGukNode(model, byId.get(e.b))));
  assert.equal(inv.guideGap.guideCount, idxGuide.length, 'guide-рёбра ГУК');
  assert.equal(inv.guideGap.gapCount, idxGap.length, 'gap-рёбра ГУК');
  assert.equal(inv.guideGap.guideEdges.length, idxGuide.length);
  assert.equal(inv.guideGap.gapEdges.length, idxGap.length);

  // Все площадки по atlas: каждый stairs/lift ГУК лежит на листе atlas ГУК; landingsByAtlas покрывает все листы и узлы.
  assert.equal(inv.landingsByAtlas.length, inv.sheets.length, 'landingsByAtlas должен содержать все листы ГУК из atlas');
  const landingIds = [];
  for (const row of inv.landingsByAtlas) {
    assert.ok(model.sheets.gukSet.has(row.sheet), `площадки: лист ${row.sheet} не из ГУК atlas`);
    for (const x of [...row.stairs, ...row.lifts]) {
      landingIds.push(x.id);
      assert.ok(byId.has(x.id), `площадка ${x.id} отсутствует в индексе`);
      assert.equal(sheetOf(byId.get(x.id)), row.sheet, `площадка ${x.id}: лист не совпадает с atlas-строкой ${row.sheet}`);
    }
  }
  assert.deepEqual([...new Set(landingIds)].sort(), [...new Set([...idxStairs, ...idxLifts])].sort(), 'все площадки (stairs+lift) должны быть учтены по atlas');
});

/* -------------------------------------------------------------------------- */
/* 03. Аудит каждого ребра и стыка                                             */
/* -------------------------------------------------------------------------- */

test('03 · аудит каждого ребра/стыка: геометрия, границы листов, швы, вертикали, подписи', () => {
  const e = getEdges();
  const idx = model.index;
  const byId = idx.byId;
  const expectedEdges = idx.edges.filter((ed) => isGukNode(model, byId.get(ed.a)) || isGukNode(model, byId.get(ed.b))).length;
  assert.equal(e.summary.edgesChecked, expectedEdges, 'аудит должен покрывать каждое ребро, касающееся листа ГУК');
  assert.equal(e.summary.edgesError, 0, `ошибки рёбер: ${JSON.stringify(e.defects.slice(0, 5))}`);
  assert.equal(e.summary.nodeErrors, 0, `ошибки узлов/стыков: ${JSON.stringify(e.joints.nodeIssues.slice(0, 5))}`);
  assert.equal(e.edges.filter((ed) => ed.status === 'error').length, 0);
  assert.equal(e.joints.nodeIssues.length, 0);
  assert.equal(e.joints.nodesChecked, getInv().totals.gukNodes, 'проверены все узлы ГУК');
  const byKindSum = Object.values(e.summary.byKind).reduce((s, x) => s + x.total, 0);
  assert.equal(byKindSum, e.summary.edgesChecked, 'сумма по видам рёбер');
  assert.ok(e.summary.seamMaxGap <= 5, `остаточный разрыв шва ${e.summary.seamMaxGap} px > 5 px`);
  assert.equal(e.summary.verticalTextStats.mismatch, 0, 'тексты вертикалей не должны противоречить этажам листов');
  for (const ed of e.edges) {
    if (ed.kind === 'stairs' || ed.kind === 'lift') {
      assert.notEqual(ed.metrics.sheets[0], ed.metrics.sheets[1], `${ed.a}—${ed.b}: вертикаль между разными листами`);
      assert.equal(ed.errors.length, 0, `${ed.a}—${ed.b}: ошибки вертикали ${JSON.stringify(ed.errors)}`);
      if (ed.metrics.mezzanineStairs) {
        // p12: антресольная пара «этаж N ↔ антресоль N» не считается «несоседней»; инструкции проверяются строго.
        assert.equal(ed.metrics.mezzanineStairs.valid, true, `${ed.a}—${ed.b}: антресольная пара должна быть валидной`);
        assert.equal(ed.warnings.filter((x) => x.code === 'vertical_nonconsecutive_floor_labels').length, 0,
          `${ed.a}—${ed.b}: ложное предупреждение «несоседние» для антресольной пары`);
      }
    }
    if (ed.kind === 'seam') {
      assert.ok(ed.metrics.seamGap <= 5, `шов ${ed.a}—${ed.b}: ${ed.metrics.seamGap} px`);
    }
  }
});

/* -------------------------------------------------------------------------- */
/* 04. Связность всех пар дверей и лестниц; границы отдельно от дефектов       */
/* -------------------------------------------------------------------------- */

test('04 · связность всех пар дверей и лестниц: полный перебор пар, надёжные пары без разрывов, изоляция — граница', () => {
  const c = getConn();
  const inv = getInv();
  const ds = c.doorsAndStairs;
  assert.equal(ds.summary.endpoints, inv.totals.doorRooms + inv.totals.stairNodes, 'набор пар: все двери (access=door) + все лестницы');
  assert.equal(ds.nodes.length, ds.summary.endpoints);
  assert.equal(ds.stats.totalPairs, ds.summary.endpoints * (ds.summary.endpoints - 1) / 2, 'должны быть проверены все неупорядоченные пары');
  assert.equal(ds.stats.connectedNoGapPairs + ds.stats.gapOnlyPairs + ds.stats.disconnectedPairs, ds.stats.totalPairs, 'каждая пара должна быть классифицирована');
  assert.equal(ds.summary.mainNoGap + ds.summary.gapOnly + ds.summary.disconnected, ds.summary.endpoints);
  assert.equal(c.all.stats.totalPairs, c.all.summary.endpoints * (c.all.summary.endpoints - 1) / 2, 'все пары с лифтами');

  // Надёжные пары: узлы главной транзитной компоненты без gap. Их связность гарантируется графом,
  // отсутствие разрывов/телепортаций — аудитом каждого ребра/стыка (03) и матрицей (06–07).
  const reliable = ds.nodes.filter((n) => n.transitStatus === 'main-no-gap');
  const mainId = c.mainTransitComponent.id;
  assert.ok(reliable.length > 0, 'должны существовать надёжные (main-no-gap) узлы');
  for (const n of reliable) {
    assert.ok(n.tagsNoGap.includes(mainId), `надёжный узел ${n.id} должен принадлежать главной транзитной компоненте ${mainId}`);
  }
  assert.ok(ds.stats.connectedNoGapPairs >= reliable.length * (reliable.length - 1) / 2, 'все пары надёжных узлов должны быть connectedNoGap');
  const edges = getEdges();
  assert.equal(edges.summary.edgesError, 0, 'аудит рёбер/стыков не должен находить разрывов для надёжных пар');
  assert.equal(edges.summary.nodeErrors, 0);

  // Границы неполных данных: disconnected/gapOnly узлы не считаются дефектом (честные partial/none допустимы).
  const boundary = boundarySet();
  assert.ok(boundary.size === ds.summary.disconnectedIds.length + ds.summary.gapOnlyIds.length, 'граница = disconnected + gapOnly');
  for (const id of ds.summary.disconnectedIds) {
    const n = inv.stairs.find((x) => x.id === id) || inv.lifts.find((x) => x.id === id) || inv.access.doors.nested.find((x) => x.id === id);
    const isFragment = c.fullFragments.some((f) => f.endpoints.includes(id) || f.nodes.includes(id));
    const isNested = inv.access.doors.nestedIds.includes(id);
    const stairBoundary = inv.stairs.some((s) => s.id === id && ['walk-only-deadend', 'isolated', 'vertical-only-landing'].includes(s.classification));
    assert.ok(isFragment || isNested || stairBoundary || (n && n.id === id), `disconnected узел ${id} должен иметь зафиксированную причину границы`);
  }
  for (const id of ds.summary.gapOnlyIds) {
    const node = model.index.byId.get(id);
    assert.ok(node && node.kind === 'room', `gapOnly узел ${id} должен быть комнатой`);
  }
});

/* -------------------------------------------------------------------------- */
/* 05. Все площадки по atlas: достижимые — ok; изолированные — честные partial/none */
/* -------------------------------------------------------------------------- */

function computeLandingRoutes() {
  if (landingCache) return landingCache;
  const inv = getInv();
  const sel = getSelection();
  const rows = [];
  for (const landing of [...inv.stairs, ...inv.lifts]) {
    const sheet = landing.sheet;
    const point = sel.floorPointBySheet.get(sheet);
    if (!point || point.id === landing.id) {
      rows.push({ landing: landing.id, sheet, skipped: true, reason: point ? 'floor_point_is_self' : 'no_reachable_floor_point_in_matrix_selection' });
      continue;
    }
    const reliable = isReliableEndpoint(landing.id);
    for (const [from, to] of [[landing.id, point.id], [point.id, landing.id]]) {
      const { route, audit, summary } = runRoute(model, from, to, { requireTarget: false });
      rows.push({
        landing: landing.id,
        sheet,
        reliable,
        from,
        to,
        status: route.status,
        message: route.message,
        auditOk: audit.ok,
        auditErrors: audit.errors,
        metrics: audit.metrics,
        summary,
      });
    }
  }
  landingCache = rows;
  return rows;
}

test('05 · все площадки по atlas: достижимые площадки ↔ точка этажа (обе стороны), изолированные — честные partial/none, не same', () => {
  const inv = getInv();
  const sel = getSelection();
  const rows = computeLandingRoutes();
  const mainIds = new Set(getConn().doorsAndStairs.nodes.filter((n) => n.transitStatus === 'main-no-gap').map((n) => n.id));
  const liftMainIds = new Set(getConn().lifts.nodes.filter((n) => n.transitStatus === 'main-no-gap').map((n) => n.id));
  const mainResultIds = new Set([...mainIds, ...liftMainIds]);

  // У каждой достижимой площадки (кроме sheet без другой точки и самой себя) есть точка этажа из матрицы.
  for (const landing of [...inv.stairs, ...inv.lifts]) {
    if (mainResultIds.has(landing.id)) {
      const p = sel.floorPointBySheet.get(landing.sheet);
      assert.ok(p, `площадка ${landing.id} (лист ${landing.sheet}, atlas): для достижимой площадки должна существовать точка этажа`);
      assert.ok(isGukSheet(model, landing.sheet), `площадка ${landing.id}: лист ${landing.sheet} по atlas`);
      assert.equal(p.sheet, landing.sheet, `точка этажа для ${landing.id} должна быть на том же листе ${landing.sheet}`);
    }
  }

  const failures = [];
  let checked = 0;
  for (const row of rows) {
    if (row.skipped) {
      if (row.reliable) failures.push({ code: 'landing_without_floor_point', summary: `${row.landing}: надёжная площадка без точки этажа (${row.reason})` });
      continue;
    }
    checked++;
    const label = `площадка ${row.landing} (лист ${row.sheet}): ${row.from}→${row.to}`;
    if (row.reliable) {
      if (row.status !== 'ok' || !row.auditOk || row.auditErrors.length) {
        failures.push({ code: 'reliable_landing_route_failed', summary: `${label}: status=${row.status}, auditOk=${row.auditOk}, errors=${JSON.stringify(row.auditErrors)}, msg=${row.message}` });
      } else {
        assert.equal(row.summary.firstFrom, row.from);
        assert.equal(row.summary.lastTo, row.to);
        assert.ok(row.metrics.maxSegment <= TELEPORT_SEGMENT_PX, `${label}: телепортация`);
        assert.equal(row.metrics.breaks, 0);
      }
    } else {
      // Изолированная/несвязанная площадка: допустимы только честные none/partial (или ok, если реально связано),
      // но НЕ неверный same для разных точек и НЕ ошибки геометрии.
      if (row.status === 'same') {
        failures.push({ code: 'landing_wrong_same', summary: `${label}: status=same для разных точек (${row.message})` });
      } else if (row.auditErrors.length) {
        failures.push({ code: 'landing_geometry_error', summary: `${label}: ${JSON.stringify(row.auditErrors)}` });
      } else if (row.status === 'partial') {
        const honest = row.metrics.gapCount > 0 || /не проверен|ориентир|только до|не полностью|неразмечен/i.test(row.message);
        if (!honest) failures.push({ code: 'landing_dishonest_partial', summary: `${label}: partial без gap/честного ограничения: ${row.message}` });
      }
    }
  }
  assert.ok(checked > 0, 'должны быть проверены маршруты площадок');
  assert.deepEqual(failures, [], `Проблемы площадок (${failures.length}):\n${formatFailures(failures)}`);
});

/* -------------------------------------------------------------------------- */
/* 06. Широкая матрица planJourney                                             */
/* -------------------------------------------------------------------------- */

test('06 · широкая матрица planJourney: между/по этажам в обе стороны, крайние двери/лестницы, все достижимые лестницы ↔ точка этажа', () => {
  const m = getMatrix();
  const mr = getMatrixRes();
  const sel = m.selection;
  assert.ok(m.specs.length >= 1000, `широкая матрица должна содержать не менее 1000 маршрутов (сейчас ${m.specs.length})`);
  assert.equal(mr.totals.routes, m.specs.length);
  assert.ok(mr.matrix.byTag['special-319-511yu']?.routes === 2, '319↔511ю в обе стороны');
  assert.ok(mr.matrix.byTag['between-sheets']?.routes > 0, 'маршруты между листами');
  assert.ok(mr.matrix.byTag['within-sheet-extremes']?.routes > 0, 'маршруты между крайними дверями/лестницами листа');
  assert.ok(mr.matrix.byTag['stair-floor-point']?.routes > 0, 'маршруты лестница ↔ точка этажа');

  // Обе стороны для межлистовых пар: для каждой пары листов представители дают A→B и B→A.
  const repRows = mr.rows.filter((r) => r.tags.includes('between-sheets'));
  const seen = new Set(repRows.map((r) => `${r.from}->${r.to}`));
  for (const r of repRows) {
    assert.ok(seen.has(`${r.to}->${r.from}`), `для межлистового маршрута ${r.from}->${r.to} нет обратного`);
  }
  // Представители — крайние точки листов.
  for (const s of sel.sheets) {
    if (!s.rep) continue;
    assert.ok(s.extremes.includes(s.rep.id), `представитель листа ${s.sheet} (${s.rep.id}) не из крайних дверей/лестниц`);
  }

  // Все достижимые лестницы ↔ точка их этажа (в обе стороны), статус ok и геометрия валидна.
  assert.ok(sel.reachableStairs.length > 0, 'должны быть достижимые лестницы');
  const stairRows = mr.rows.filter((r) => r.tags.includes('stair-floor-point'));
  for (const stairId of sel.reachableStairs) {
    const node = model.index.byId.get(stairId);
    const point = sel.floorPointBySheet.get(sheetOf(node));
    assert.ok(point && point.id !== stairId, `лестница ${stairId} (лист ${sheetOf(node)}): нет точки этажа`);
    const fwd = mr.rows.find((r) => r.from === stairId && r.to === point.id && r.tags.includes('stair-floor-point'));
    const rev = mr.rows.find((r) => r.from === point.id && r.to === stairId && r.tags.includes('stair-floor-point'));
    assert.ok(fwd && rev, `лестница ${stairId}: нет маршрутов в обе стороны к точке этажа ${point.id}`);
    for (const r of [fwd, rev]) {
      assert.equal(r.status, 'ok', `лестница ${stairId} ↔ ${point.id}: status=${r.status}`);
      assert.equal(r.auditOk, true, `лестница ${stairId} ↔ ${point.id}: ошибки ${JSON.stringify(r.auditErrorCodes)}`);
      assert.equal(r.firstFrom, r.from);
      assert.equal(r.lastTo, r.to);
    }
  }
  assert.ok(stairRows.length >= sel.reachableStairs.length * 2, 'матрица должна содержать все маршруты лестница ↔ точка этажа');
});

/* -------------------------------------------------------------------------- */
/* 07. Геометрия, непрерывность, телепортации                                  */
/* -------------------------------------------------------------------------- */

test('07 · геометрия широкой матрицы: непрерывность до/после вертикалей и между walk, реальные пороги/площадки, без телепортаций', () => {
  const mr = getMatrixRes();
  // Ошибки геометрии/контракта (кроме отдельно проверяемого неверного same).
  const geomFailures = mr.failures.filter((f) => f.errors.some((e) => e.code !== 'same_status_for_distinct_points'));
  assert.deepEqual(geomFailures.map((f) => ({ from: f.from, to: f.to, errors: f.errors })).slice(0, 10), [], `Ошибки геометрии/контракта в матрице (${geomFailures.length}):\n${formatFailures(geomFailures)}`);

  // partial разрешён только с честной причиной (gap или landing fallback).
  assert.equal(mr.issues.partialOther.length, 0, `partial без gap/landing fallback: ${JSON.stringify(mr.issues.partialOther.slice(0, 5))}`);

  // Непрерывность/телепортации по метрикам каждого маршрута матрицы.
  const badRows = [];
  for (const r of mr.rows) {
    if (r.status === 'same' && r.from !== r.to) continue; // отдельный тест 09 про неверный same
    if (r.auditOk !== true) badRows.push({ from: r.from, to: r.to, errors: r.auditErrorCodes });
    if ((r.metrics?.breaks || 0) !== 0) badRows.push({ from: r.from, to: r.to, breaks: r.metrics.breaks });
    if ((r.metrics?.maxSegment || 0) > TELEPORT_SEGMENT_PX) badRows.push({ from: r.from, to: r.to, maxSegment: r.metrics.maxSegment });
    if ((r.metrics?.streetCount || 0) > 0 || (r.metrics?.gateCount || 0) > 0) badRows.push({ from: r.from, to: r.to, street: r.metrics.streetCount, gate: r.metrics.gateCount });
  }
  assert.deepEqual(badRows.slice(0, 15), [], `Нарушения непрерывности/телепортации/улицы внутри ГУК (${badRows.length}): ${JSON.stringify(badRows.slice(0, 5))}`);
  assert.ok(mr.rows.some((r) => r.status === 'ok' && (r.metrics?.verticalCount || 0) > 0), 'в матрице должны быть ok-маршруты с вертикалями');
  assert.ok(mr.rows.some((r) => r.status === 'ok' && (r.metrics?.geometricCount || 0) >= 1), 'в матрице должны быть ok-маршруты с линиями');
});

/* -------------------------------------------------------------------------- */
/* 08. Границы vs надёжные пары в матрице                                      */
/* -------------------------------------------------------------------------- */

test('08 · матрица: none/landing fallback/partial-gap только для граничных узлов; надёжные пары не подменяются', () => {
  const mr = getMatrixRes();
  const boundary = boundarySet();
  const nonSpecial = (rec) => !Array.isArray(rec.tags) || !rec.tags.includes('special-319-511yu');
  const isBoundary = (id) => boundary.has(id);

  const noneCritical = mr.issues.none.filter((x) => nonSpecial(x) && !isBoundary(x.from) && !isBoundary(x.to));
  assert.equal(noneCritical.length, 0, `none для надёжных пар: ${JSON.stringify(noneCritical.slice(0, 8))}`);
  const fallbackCritical = mr.issues.fallback.filter((x) => nonSpecial(x) && !isBoundary(x.from) && !isBoundary(x.to));
  assert.equal(fallbackCritical.length, 0, `landing fallback для надёжных пар: ${JSON.stringify(fallbackCritical.slice(0, 8))}`);
  const gapCritical = mr.issues.partialGap.filter((x) => nonSpecial(x) && !isBoundary(x.from) && !isBoundary(x.to));
  assert.equal(gapCritical.length, 0, `gap-partial для надёжных пар: ${JSON.stringify(gapCritical.slice(0, 8))}`);

  // Граничные none честные (не «совпадают») и не являются ошибкой; сообщение содержит причину.
  for (const x of mr.issues.none.filter(nonSpecial)) {
    assert.ok(x.message && !/совпадают/i.test(x.message), `none для граничной пары ${x.from}→${x.to} должен быть честным: ${x.message}`);
  }
  for (const x of mr.issues.fallback.filter(nonSpecial)) {
    assert.match(x.message || '', /не проверен|ориентир|только до|не полностью|неразмечен/i, `landing fallback ${x.from}→${x.to} должен честно сообщать ограничение: ${x.message}`);
  }
  for (const x of mr.issues.partialGap.filter(nonSpecial)) {
    assert.match(x.message || '', /не проверен|не полностью|неразмечен/i, `partial с gap ${x.from}→${x.to} должен честно сообщать: ${x.message}`);
  }

  // Честный partial с пустым steps (нет проверенного маршрута к двери) допустим только для граничного узла
  // и только с честным сообщением; для надёжной пары это дефект.
  const emptyPartialRows = mr.rows.filter((r) => r.status === 'partial' && r.stepCount === 0);
  const badEmptyPartial = [];
  for (const r of emptyPartialRows) {
    if (!isBoundary(r.from) && !isBoundary(r.to)) badEmptyPartial.push(`${r.from}→${r.to}: partial без шагов для надёжной пары`);
    const { route } = runRoute(model, r.from, r.to, { requireTarget: false });
    if (!/не проверен|неразмечен|ориентир|нет проверенного/i.test(route.message || '')) {
      badEmptyPartial.push(`${r.from}→${r.to}: partial без шагов без честного сообщения: ${route.message}`);
    }
  }
  assert.deepEqual(badEmptyPartial.slice(0, 10), [], `Недопустимый partial с пустым steps (${badEmptyPartial.length}): ${badEmptyPartial.slice(0, 5).join('; ')}`);

  // ok-маршруты матрицы (кроме same) обязаны начинаться/заканчиваться в запрошенных узлах.
  const brokenOk = mr.rows.filter((r) => r.status === 'ok' && (r.firstFrom !== r.from || r.lastTo !== r.to));
  assert.equal(brokenOk.length, 0, `status=ok без достижения концов: ${JSON.stringify(brokenOk.slice(0, 5).map((r) => [r.from, r.to, r.firstFrom, r.lastTo]))}`);

  // Надёжные узлы матрицы: ни один маршрут между ними не должен быть none/fallback/gap-partial/same.
  const reliableBad = mr.rows.filter((r) => {
    if (r.tags.includes('special-319-511yu')) return false;
    if (!isReliableEndpoint(r.from) || !isReliableEndpoint(r.to)) return false;
    if (['none', 'same'].includes(r.status)) return true;
    if (r.status === 'partial' && (r.firstFrom !== r.from || r.lastTo !== r.to || (r.metrics?.gapCount || 0) > 0)) return true;
    return false;
  });
  assert.equal(reliableBad.length, 0, `невалидные исходы для маршрутов между надёжными узлами: ${JSON.stringify(reliableBad.slice(0, 8).map((r) => [r.from, r.to, r.status]))}`);
});

/* -------------------------------------------------------------------------- */
/* 09. Без неверного same                                                      */
/* -------------------------------------------------------------------------- */

test('09 · planJourney: status=same только для совпадающих точек; для разных изолированных — честные partial/none', () => {
  const mr = getMatrixRes();
  const distinctSame = mr.rows.filter((r) => r.status === 'same' && r.from !== r.to);
  assert.equal(
    mr.issues.sameForDistinct.length,
    0,
    `planJourney вернул status=same для ${mr.issues.sameForDistinct.length} пар РАЗНЫХ недостижимых точек (должны быть честные none/partial, не same). Примеры: ${mr.issues.sameForDistinct.slice(0, 12).map((x) => `${x.from}→${x.to} (${x.message})`).join('; ')}`,
  );
  assert.equal(distinctSame.length, 0);
  assert.equal(mr.rows.filter((r) => r.status === 'same').length, 0, 'в матрице нет совпадающих пар, значит status=same недопустим');
});

/* -------------------------------------------------------------------------- */
/* 10. Guide/gap: без фиктивных линий                                          */
/* -------------------------------------------------------------------------- */

test('10 · guide/gap: ровно одна точка прибытия, без фиктивной линии и без требования линии через них', () => {
  const mr = getMatrixRes();
  const rows = mr.rows.filter((r) => r.status !== 'same');
  const guideRow = rows.find((r) => r.kinds.includes('guide') && r.auditOk);
  const gapRow = rows.find((r) => r.kinds.includes('gap') && r.auditOk);
  assert.ok(guideRow, 'в матрице должен найтись валидный маршрут с guide');
  assert.ok(gapRow, 'в матрице должен найтись валидный маршрут с gap');
  assert.ok(rows.some((r) => r.kinds.includes('guide')), 'маршруты с guide присутствуют');
  assert.ok(rows.some((r) => r.kinds.includes('gap')), 'маршруты с gap присутствуют');

  for (const row of [guideRow, gapRow]) {
    const { route, audit } = runRoute(model, row.from, row.to, { requireTarget: false });
    assert.equal(audit.ok, true, `${row.from}→${row.to}: audit должен быть валиден (guide/gap не требует линии): ${JSON.stringify(audit.errors)}`);
    assert.equal(audit.metrics.breaks, 0);
    const nonGraphicSteps = route.steps.filter((s) => s.kind === 'guide' || s.kind === 'gap');
    assert.ok(nonGraphicSteps.length > 0, `${row.from}→${row.to}: ожидался шаг guide/gap`);
    for (const st of nonGraphicSteps) {
      assert.ok(NON_GRAPHIC_KINDS.has(st.kind));
      assert.equal(st.points.length, 1, `шаг ${st.kind} ${st.from}→${st.to}: должна быть ровно 1 точка прибытия, без фиктивной линии`);
      const arrival = displayOfNode(model, st.to);
      assert.ok(isPoint(arrival.point));
      assert.ok(dist(st.points[0], arrival.point) <= COORD_EPS, `шаг ${st.kind}: точка прибытия должна совпадать с узлом ${st.to}`);
    }
    // Геометрические шаги до/после guide/gap не должны рисовать линию через разрыв:
    // их конечные точки обязаны быть в реальных координатах своих узлов/порогов (проверено auditRoute),
    // а guide/gap остаётся неграфическим (1 точка).
    for (const st of route.steps.filter((s) => GEOMETRIC_KINDS.has(s.kind))) {
      assert.ok(st.points.length >= 2, `геометрический шаг ${st.kind} ${st.from}→${st.to} должен иметь линию`);
    }
  }
  const gapData = runRoute(model, gapRow.from, gapRow.to, { requireTarget: false });
  assert.equal(gapData.route.status, 'partial', 'маршрут с gap обязан быть partial (непроверенный участок)');
  assert.match(gapData.route.message, /не проверен|не полностью|неразмечен/i);
  assert.ok(gapData.audit.metrics.gapCount > 0);
});

/* -------------------------------------------------------------------------- */
/* 11. FR: 319 ↔ 511ю                                                          */
/* -------------------------------------------------------------------------- */

test('11 · FR 319↔511ю: реальные пороги [2414,559] у 319 и уточнённый [2400,2603] у 511ю (допуск 5 px листа)', () => {
  const key = getKey();
  const failed = [];
  if (!key.from319.matchesExpected) {
    failed.push({ name: 'from319', summary: `p:111:319: ближайший порог ${JSON.stringify(key.from319.nearestDoorCandidate)} ≠ [${SPEC_511YU.fromDoorLocal}] (допуск ${SPEC_511YU.thresholdToleranceLocalPx} px листа ${SPEC_511YU.fromSheet})` });
  }
  if (!key.room511.doorMatchesExpected) {
    failed.push({ name: 'room511', summary: `p:122:511ю: access=${key.room511.access}, degree=${key.room511.degree}; ближайший порог ${JSON.stringify(key.room511.nearestDoorCandidate)} ≠ [${SPEC_511YU.doorLocal}] (допуск ${SPEC_511YU.thresholdToleranceLocalPx} px листа ${SPEC_511YU.sheet})` });
  }
  assert.deepEqual(failed, [], `Пороги FR 319↔511ю не выполнены:\n${formatFailures(failed)}`);
});

test('12 · FR 319↔511ю: маршрут в обе стороны от порога 319 [2414,559] к порогу 511ю [2400,2603] через тамбур [2400,2700] и В на пятом', () => {
  const key = getKey();
  const failures = [];
  const geomChecks = [
    ['fromEndpointNearExpected', 'fromEndpointDistanceLocalPx', SPEC_511YU.thresholdToleranceLocalPx, 'порог 319 [2414,559]'],
    ['doorEndpointNearExpected', 'doorEndpointDistanceLocalPx', SPEC_511YU.thresholdToleranceLocalPx, 'порог 511ю [2400,2603]'],
    ['tamburNearExpected', 'tamburDistanceLocalPx', SPEC_511YU.thresholdToleranceLocalPx, 'тамбур [2400,2700]'],
    ['stairNearExpected', 'stairDistanceLocalPx', SPEC_511YU.stairApproxToleranceLocalPx, 'лестница В ≈[2270,2700]'],
  ];
  for (const dir of ['forward', 'reverse']) {
    const rr = key.routes[dir];
    const label = dir === 'forward' ? '319→511ю' : '511ю→319';
    for (const [name, ok] of Object.entries(rr.checks)) {
      if (!ok) failures.push({ name: `${label}:${name}`, summary: `status=${rr.route.status}, firstFrom=${rr.summary.firstFrom}, lastTo=${rr.summary.lastTo}, msg=${rr.route.message}` });
    }
    for (const [checkName, metricKey, tolerance, human] of geomChecks) {
      const value = rr.geometry[metricKey];
      if (!(typeof value === 'number' && value <= tolerance)) {
        failures.push({ name: `${label}:${checkName}:${metricKey}`, summary: `${human}: отклонение ${value ?? '∞'} px > ${tolerance} px` });
      }
    }
    if (rr.route.status !== 'ok') failures.push({ name: `${label}:status`, summary: `ожидается status=ok, получен ${rr.route.status}: ${rr.route.message}` });
    if (!rr.audit.ok) failures.push({ name: `${label}:audit`, summary: JSON.stringify(rr.audit.errors.slice(0, 5)) });
    if (!rr.checks.referencesStair) failures.push({ name: `${label}:stair`, summary: `в шагах нет лестницы В ${SPEC_511YU.stairId}` });
    if (!rr.checks.noStreetOrGate) failures.push({ name: `${label}:street`, summary: 'внутри ГУК есть street/gate' });
    // Реальные координаты концов линии: порог 319 и порог 511ю (уже в checks, дублируем явной проверкой matchCandidate).
    const geomSteps = rr.route.steps.filter((s) => GEOMETRIC_KINDS.has(s.kind));
    if (geomSteps.length) {
      const firstP = geomSteps[0].points[0];
      const lastP = geomSteps[geomSteps.length - 1].points[geomSteps[geomSteps.length - 1].points.length - 1];
      const startPt = dir === 'forward' ? firstP : lastP;
      const endPt = dir === 'forward' ? lastP : firstP;
      if (!matchCandidate(model, SPEC_511YU.fromId, sheetPointToDisplay(model, SPEC_511YU.fromSheet, SPEC_511YU.fromDoorLocal).level, startPt).matched) {
        failures.push({ name: `${label}:startLine`, summary: `начало линии ${JSON.stringify(startPt)} не в реальном пороге 319` });
      }
      if (!matchCandidate(model, SPEC_511YU.roomId, sheetPointToDisplay(model, SPEC_511YU.sheet, SPEC_511YU.doorLocal).level, endPt).matched) {
        failures.push({ name: `${label}:endLine`, summary: `конец линии ${JSON.stringify(endPt)} не в реальном пороге 511ю` });
      }
    } else {
      failures.push({ name: `${label}:noGeomSteps`, summary: 'в маршруте нет геометрических шагов с линией' });
    }
  }
  assert.deepEqual(failures, [], `FR 319↔511ю не выполнен (${failures.length}):\n${formatFailures(failures)}`);
});

/* -------------------------------------------------------------------------- */
/* 13. FR: лестница В 2–5                                                      */
/* -------------------------------------------------------------------------- */

test('13 · FR лестница В 2–5: новая 2↔3 + 3↔4↔5 в одной лестничной цепочке (s:120:bar↔s:121:se↔s:122:bar) с маршрутами в обе стороны', () => {
  const key = getKey();
  const failures = [];
  for (const e of key.verticals.chain345.edges) {
    if (!e.found) failures.push({ name: `edge:${e.a}↔${e.b}`, summary: 'нет stairs-ребра 3↔4↔5' });
  }
  for (const [name, p] of Object.entries(key.verticals.chain345.pairs)) {
    if (!p.ok) failures.push({ name: `pair:${name}`, summary: `fwd=${p.fwd?.status}/${p.fwd?.auditOk}, rev=${p.rev?.status}/${p.rev?.auditOk}` });
  }
  if (!key.verticals.new23V.found) {
    failures.push({
      name: 'new23V:missing',
      summary: `нет stairs-ребра В 2↔3 между листом 119 и s:120:bar; существующие stairs 119↔120: ${key.verticals.new23V.allStairsEdges119_120.map((e) => `${e.a}↔${e.b}`).join(', ') || 'нет'}`,
    });
  }
  if (!key.verticals.chainConnectivity.has2345) {
    failures.push({ name: 'chain:floors', summary: `цепочка s:122:bar имеет этажи [${key.verticals.chainConnectivity.floors.join(', ')}], ожидается 2↔3↔4↔5` });
  }
  if (key.verticals.new23V.routes) {
    for (const dir of ['fwd', 'rev']) {
      const r = key.verticals.new23V.routes[dir];
      if (r.status !== 'ok' || !r.auditOk) failures.push({ name: `new23V:${dir}`, summary: `${r.from}→${r.to}: status=${r.status}, auditOk=${r.auditOk}` });
    }
  }
  if (!key.verticals.ok) failures.push({ name: 'verticals.ok', summary: 'общая проверка лестницы В не пройдена' });
  assert.deepEqual(failures, [], `Лестница В 2–5 не выполнена (${failures.length}):\n${formatFailures(failures)}`);
});

/* -------------------------------------------------------------------------- */
/* 14. p12: антресольные лестницы «этаж N ↔ антресоль N» и обычные разрывы     */
/* -------------------------------------------------------------------------- */

function syntheticEdgeAudit(sheets, nodes, edges) {
  const info = new Map(model.sheets.info);
  const guk = [...model.sheets.guk];
  for (const s of sheets) {
    info.set(s.sheet, {
      sheet: s.sheet,
      building: s.building,
      buildingName: '',
      block: '',
      label: s.label,
      floor: Number(/^(-?\d+)/.exec(s.label || '')[1]),
      alt: /антр/i.test(s.label || ''),
      w: 4096,
      h: 4096,
    });
    if (!guk.includes(s.sheet)) guk.push(s.sheet);
  }
  const byId = new Map(model.index.byId);
  for (const n of nodes) byId.set(n.id, n);
  const synModel = {
    ...model,
    sheets: { ...model.sheets, info, guk, gukSet: new Set(guk) },
    index: { ...model.index, byId, edges: [...model.index.edges, ...edges] },
  };
  return analyzeEdges(synModel);
}

test('14 · p12: антресольные лестницы «этаж N ↔ антресоль N» — без ложного «несоседние»; валидные/повреждённые подписи/обычные разрывы', () => {
  // --- A. Реальные данные: 6 подтверждённых переходов p12 (64/113, 111/115, 66/71, 118/124) ---
  const e = getEdges();
  const mezz = e.summary.verticalMezzanineStairs;
  assert.ok(mezz, 'в сводке аудита есть вертикальные антресольные пары');
  assert.equal(mezz.total, 6, 'ровно 6 антресольных stairs-пар «этаж N ↔ антресоль N»');
  assert.equal(mezz.valid, 6, 'все 6 подтверждённых пар имеют корректные инструкции в обе стороны');
  assert.equal(mezz.invalid, 0, 'повреждённых подписей нет');
  const expectedReal = new Map([
    ['s:64:219a—s:113:219a', { floor: 2, altSheet: 113 }],
    ['s:64:218—s:113:218', { floor: 2, altSheet: 113 }],
    ['s:111:312a—s:115:312a', { floor: 3, altSheet: 115 }],
    ['s:111:I—s:115:I', { floor: 3, altSheet: 115 }],
    ['s:66:178—s:71:178', { floor: 1, altSheet: 71 }],
    ['s:118:end—s:124:end', { floor: 1, altSheet: 124 }],
  ]);
  assert.deepEqual(new Set(mezz.edges.map((x) => x.edge)), new Set(expectedReal.keys()));
  for (const row of mezz.edges) {
    const ex = expectedReal.get(row.edge);
    assert.equal(row.valid, true, row.edge);
    assert.equal(row.status, 'ok', row.edge);
    assert.equal(row.floor, ex.floor, row.edge);
    assert.equal(row.altSheet, ex.altSheet, row.edge);
    assert.equal(row.altSide, 'b', row.edge);
    assert.equal(row.textOk, true, row.edge);
    assert.equal(row.backOk, true, row.edge);
    assert.deepEqual(row.errors, [], row.edge);
    assert.equal(row.textDirection, 'toward', row.edge);
    assert.equal(row.textExpected, `на антресоль ${ex.floor} этажа`, row.edge);
    assert.equal(row.backDirection, 'from', row.edge);
    assert.equal(row.backExpected, `с антресоли ${ex.floor} этажа`, row.edge);
    const ed = e.edges.find((x) => x.a === row.a && x.b === row.b && x.kind === 'stairs');
    assert.ok(ed, row.edge);
    assert.equal(ed.status, 'ok', row.edge);
    assert.deepEqual(ed.errors, [], row.edge);
    assert.deepEqual(ed.warnings, [], row.edge);
    assert.equal(ed.metrics.mezzanineStairs.valid, true, row.edge);
    assert.equal(ed.metrics.mezzanineStairs.floor, ex.floor, row.edge);
    assert.equal(ed.metrics.mezzanineStairs.altSheet, ex.altSheet, row.edge);
    assert.equal(ed.metrics.mezzanineStairs.text.ok, true, row.edge);
    assert.equal(ed.metrics.mezzanineStairs.back.ok, true, row.edge);
    assert.equal(ed.metrics.mezzanineStairs.text.expected, `на антресоль ${ex.floor} этажа`, row.edge);
    assert.equal(ed.metrics.mezzanineStairs.back.expected, `с антресоли ${ex.floor} этажа`, row.edge);
  }
  const nonconsecReal = e.edges.filter((x) => x.warnings.some((w) => w.code === 'vertical_nonconsecutive_floor_labels'));
  assert.deepEqual(nonconsecReal, [],
    'в реальных данных нет ложных «несоседних» для антресольных пар и нет обычных разрывов этажей');
  assert.equal(e.summary.verticalTextStats.mismatch, 0, 'прежняя проверка этажей в text/back не сломана');
  assert.equal(e.summary.edgesError, 0, 'ошибок рёбер нет');

  // --- B. Предикат строгости: только stairs разных листов одного корпуса, одинаковый НОМЕР этажа, ровно один alt ---
  const base = { alt: false };
  const alt = { alt: true };
  const pred = (over = {}) => classifySameFloorAltStairs({
    kind: 'stairs', aSheet: 64, bSheet: 113, buildingA: 15, buildingB: 15,
    floorA: 2, floorB: 2, infoA: base, infoB: alt, ...over,
  });
  assert.deepEqual(pred(), { floor: 2, altSheet: 113, altSide: 'b', textDirection: 'toward', backDirection: 'from' });
  // обратная запись: антресоль — первый конец, text ведёт С антресоли, back — НА антресоль
  assert.deepEqual(pred({ aSheet: 113, bSheet: 64, infoA: alt, infoB: base }),
    { floor: 2, altSheet: 113, altSide: 'a', textDirection: 'from', backDirection: 'toward' });
  const predNulls = [
    ['lift', { kind: 'lift' }],
    ['same sheet', { bSheet: 64 }],
    ['cross building', { buildingB: 17 }],
    ['different floor', { floorB: 3 }],
    ['both non-alt', { infoB: base }],
    ['both alt', { infoA: alt, infoB: alt }],
    ['no sheet info', { infoA: null }],
    ['floor null', { floorA: null }],
    ['street sheet', { aSheet: 0, infoA: null }],
  ];
  for (const [label, over] of predNulls) assert.equal(pred(over), null, `предикат не должен срабатывать: ${label}`);

  // --- C. Синтетика: валидные (прямая и обратная запись), повреждённые подписи, неверные пары и обычные разрывы ---
  const sheets = [
    { sheet: 9001, label: '4', building: 15 },
    { sheet: 9002, label: '4 антр', building: 15 },
    { sheet: 9003, label: '4', building: 15 },
    { sheet: 9004, label: '4 антр', building: 15 },
    { sheet: 9005, label: '4 антр', building: 17 },
    { sheet: 9006, label: '1', building: 15 },
    { sheet: 9007, label: '3', building: 15 },
  ];
  // [tag, aSheet, bSheet, kind, text, back]
  const cases = [
    ['valid', 9001, 9002, 'stairs', 'Поднимитесь по лестнице на антресоль 4 этажа.', 'Спуститесь с антресоли 4 этажа на 4 этаж.'],
    ['rev', 9002, 9001, 'stairs', 'Спуститесь с антресоли 4 этажа на 4 этаж.', 'Поднимитесь по лестнице на антресоль 4 этажа.'],
    ['case', 9001, 9002, 'stairs', 'ПОДНИМИТЕСЬ  НА АНТРЕСОЛЬ 4 ЭТАЖА.', 'спуститесь с антресоли 4 этажа.'],
    ['badnum', 9001, 9002, 'stairs', 'Поднимитесь на антресоль 3 этажа.', 'Спуститесь с антресоли 4 этажа.'],
    ['nonum', 9001, 9002, 'stairs', 'Поднимитесь на антресоль.', 'Спуститесь с антресоли 4 этажа.'],
    ['wrongdir', 9001, 9002, 'stairs', 'Спуститесь с антресоли 4 этажа.', 'Спуститесь с антресоли 4 этажа.'],
    ['bothdirs', 9001, 9002, 'stairs', 'Спуститесь с антресоли 4 этажа и поднимитесь на антресоль 4 этажа.', 'Спуститесь с антресоли 4 этажа.'],
    ['badbacknum', 9001, 9002, 'stairs', 'Поднимитесь на антресоль 4 этажа.', 'Спуститесь с антресоли 5 этажа.'],
    ['plainback', 9001, 9002, 'stairs', 'Поднимитесь на антресоль 4 этажа.', 'Спуститесь на 3 этаж.'],
    ['emptyback', 9001, 9002, 'stairs', 'Поднимитесь на антресоль 4 этажа.', ''],
    ['revbad', 9002, 9001, 'stairs', 'Поднимитесь на антресоль 4 этажа.', 'Спуститесь с антресоли 4 этажа.'],
    ['gap', 9006, 9007, 'stairs', 'Поднимитесь с 1 на 3 этаж.', 'Спуститесь с 3 на 1 этаж.'],
    ['samefloornonalt', 9001, 9003, 'stairs', 'Поднимитесь на 4 этаж.', 'Спуститесь на 4 этаж.'],
    ['samefloorbothalt', 9002, 9004, 'stairs', 'Поднимитесь на антресоль 4 этажа.', 'Спуститесь с антресоли 4 этажа.'],
    ['crossbuilding', 9001, 9005, 'stairs', 'Поднимитесь на антресоль 4 этажа.', 'Спуститесь с антресоли 4 этажа.'],
    ['liftalt', 9001, 9002, 'lift', 'Лифт: поднимитесь на 4 этаж.', 'Лифт: спуститесь на 4 этаж.'],
  ];
  const nodes = [];
  const edges = [];
  for (const [tag, aSheet, bSheet, kind, text, back] of cases) {
    const aId = `s:${aSheet}:${tag}`;
    const bId = `s:${bSheet}:${tag}`;
    nodes.push({ id: aId, sheet: aSheet, point: [100, 100], kind });
    nodes.push({ id: bId, sheet: bSheet, point: [100, 100], kind });
    edges.push({ a: aId, b: bId, kind, text, back });
  }
  const syn = syntheticEdgeAudit(sheets, nodes, edges);
  const out = new Map();
  for (const [tag, aSheet, bSheet, kind] of cases) {
    const aId = `s:${aSheet}:${tag}`;
    const bId = `s:${bSheet}:${tag}`;
    const row = syn.edges.find((x) => x.a === aId && x.b === bId && x.kind === kind);
    assert.ok(row, `синтетическое ребро ${tag} не найдено в аудите`);
    out.set(tag, row);
  }
  const codes = (row, list = 'errors') => row[list].map((x) => x.code);
  const hasNonconsecWarn = (row) => codes(row, 'warnings').includes('vertical_nonconsecutive_floor_labels');

  // Валидная пара (обычный этаж → антресоль): status ok, без предупреждений, явные метрики проверки.
  {
    const row = out.get('valid');
    assert.equal(row.status, 'ok');
    assert.deepEqual(row.errors, []);
    assert.deepEqual(row.warnings, []);
    assert.deepEqual(row.metrics.mezzanineStairs, {
      floor: 4,
      altSheet: 9002,
      altSide: 'b',
      text: { direction: 'toward', expected: 'на антресоль 4 этажа', ok: true, toward: [4], from: [], mentionsMezzanine: true },
      back: { direction: 'from', expected: 'с антресоли 4 этажа', ok: true, toward: [], from: [4], mentionsMezzanine: true },
      valid: true,
    });
  }
  // Обратная запись (антресоль → обычный этаж): text — «с антресоли 4 этажа», back — «на антресоль 4 этажа».
  {
    const row = out.get('rev');
    assert.equal(row.status, 'ok');
    assert.deepEqual(row.errors, []);
    assert.deepEqual(row.warnings, []);
    assert.equal(row.metrics.mezzanineStairs.altSide, 'a');
    assert.equal(row.metrics.mezzanineStairs.altSheet, 9002);
    assert.equal(row.metrics.mezzanineStairs.text.direction, 'from');
    assert.equal(row.metrics.mezzanineStairs.text.expected, 'с антресоли 4 этажа');
    assert.equal(row.metrics.mezzanineStairs.text.ok, true);
    assert.equal(row.metrics.mezzanineStairs.back.direction, 'toward');
    assert.equal(row.metrics.mezzanineStairs.back.expected, 'на антресоль 4 этажа');
    assert.equal(row.metrics.mezzanineStairs.back.ok, true);
    assert.equal(row.metrics.mezzanineStairs.valid, true);
  }
  // Нормализация регистра/пробелов не ломает валидную подпись.
  {
    const row = out.get('case');
    assert.equal(row.status, 'ok');
    assert.equal(row.metrics.mezzanineStairs.valid, true);
  }
  // Повреждённые text-подписи: неверный номер, нет числа, перепутанное направление, обе формулы.
  for (const tag of ['badnum', 'nonum', 'wrongdir', 'bothdirs']) {
    const row = out.get(tag);
    assert.equal(row.status, 'error', tag);
    assert.deepEqual(codes(row), ['vertical_mezzanine_text_mismatch'], tag);
    assert.equal(row.errors[0].message.includes('на антресоль 4 этажа'), true, `${tag}: сообщение с ожидаемой формулой`);
    assert.equal(row.metrics.mezzanineStairs.text.ok, false, tag);
    assert.equal(row.metrics.mezzanineStairs.back.ok, true, tag);
    assert.equal(row.metrics.mezzanineStairs.valid, false, tag);
    assert.equal(hasNonconsecWarn(row), false, `${tag}: для антресольной пары остаётся явная ошибка подписи, а не «несоседние»`);
  }
  assert.equal(out.get('badnum').metrics.mezzanineStairs.text.toward[0], 3, 'badnum: найден неверный номер 3');
  // Повреждённые back-подписи: неверный номер, обычная формулировка без антресоли, пустой back.
  for (const tag of ['badbacknum', 'plainback', 'emptyback']) {
    const row = out.get(tag);
    assert.equal(row.status, 'error', tag);
    assert.deepEqual(codes(row), ['vertical_mezzanine_back_mismatch'], tag);
    assert.equal(row.errors[0].message.includes('с антресоли 4 этажа'), true, `${tag}: сообщение с ожидаемой формулой`);
    assert.equal(row.metrics.mezzanineStairs.text.ok, true, tag);
    assert.equal(row.metrics.mezzanineStairs.back.ok, false, tag);
    assert.equal(row.metrics.mezzanineStairs.valid, false, tag);
  }
  assert.equal(out.get('badbacknum').metrics.mezzanineStairs.back.from[0], 5, 'badbacknum: найден неверный номер 5');
  // Обратная запись с непереставленными подписями: обе инструкции ведут не в ту сторону.
  {
    const row = out.get('revbad');
    assert.equal(row.status, 'error');
    assert.deepEqual(codes(row).sort(), ['vertical_mezzanine_back_mismatch', 'vertical_mezzanine_text_mismatch']);
    assert.equal(row.metrics.mezzanineStairs.text.direction, 'from');
    assert.equal(row.metrics.mezzanineStairs.text.ok, false);
    assert.equal(row.metrics.mezzanineStairs.back.direction, 'toward');
    assert.equal(row.metrics.mezzanineStairs.back.ok, false);
    assert.equal(row.metrics.mezzanineStairs.valid, false);
  }
  // Обычный разрыв этажей (1↔3, не антресоль): прежнее предупреждение сохраняется.
  {
    const row = out.get('gap');
    assert.equal(row.status, 'warn');
    assert.deepEqual(row.warnings.map((x) => x.code), ['vertical_nonconsecutive_floor_labels']);
    assert.deepEqual(row.errors, []);
    assert.equal(row.metrics.mezzanineStairs, undefined);
  }
  // Неверные пары не получают исключения: same-floor без ровно одного alt / оба alt / другой корпус / лифт.
  for (const tag of ['samefloornonalt', 'samefloorbothalt', 'crossbuilding', 'liftalt']) {
    const row = out.get(tag);
    assert.equal(hasNonconsecWarn(row), true, `${tag}: предупреждение «несоседние» должно сохраниться`);
    assert.equal(row.metrics.mezzanineStairs, undefined, `${tag}: исключение для антресольных stairs не применяется`);
  }
  assert.equal(out.get('crossbuilding').errors.some((x) => x.code === 'vertical_cross_building'), true,
    'crossbuilding: ошибка другого корпуса сохранена');
  // Сводка синтетического прогона: реальные 6 пар (все валидные) + 11 синтетических антресольных stairs-пар
  // (валидных 3, повреждённых 8); lift/обычные разрывы/неверные пары в счёт не входят.
  const synMezz = syn.summary.verticalMezzanineStairs;
  assert.equal(synMezz.total, mezz.total + 11);
  assert.equal(synMezz.valid, mezz.valid + 3);
  assert.equal(synMezz.invalid, mezz.invalid + 8);
  assert.equal(synMezz.total, 17);
  assert.equal(synMezz.valid, 9);
  assert.equal(synMezz.invalid, 8);
  const synOnly = synMezz.edges.filter((x) => x.a.includes(':900'));
  assert.equal(synOnly.length, 11);
  assert.deepEqual(new Set(synOnly.filter((x) => x.valid).map((x) => x.edge)), new Set([
    's:9001:valid—s:9002:valid', 's:9002:rev—s:9001:rev', 's:9001:case—s:9002:case',
  ]));
  assert.equal(synOnly.some((x) => x.a.includes(':liftalt') || x.a.includes(':gap')
    || x.a.includes(':samefloor') || x.a.includes(':crossbuilding')), false);

  // --- D. Общее сообщение run.mjs: без ложного утверждения про лист 84/высотку/11-12 ---
  const msg = floorLabelGapsSummary([{ a: 's:9001:gap', b: 's:9007:gap' }]);
  assert.ok(msg.includes('s:9001:gap—s:9007:gap'), 'сообщение перечисляет рёбра разрывов');
  assert.match(msg, /антресольные пары/i, 'сообщение отличает обычные разрывы от антресольных пар');
  assert.ok(!/84|Высотк|11\/12/i.test(msg), `сообщение не должно упоминать лист 84/высотку: ${msg}`);
});
