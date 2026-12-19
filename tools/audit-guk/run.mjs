#!/usr/bin/env node
// Воспроизводимый аудит ГУК навигатора.
// Запуск (из любого каталога): node navigator/tools/audit-guk/run.mjs
// Пишет только в .studio/qa/navigator/p4/audit/ (или --out внутри этого каталога).
// Данные public/network и tools/network не изменяет.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_AUDIT_DIR,
  NAV_ROOT,
  PROJECT_ROOT,
  loadModel,
  round2,
} from './lib.mjs';
import {
  analyzeInventory,
  analyzeEdges,
  analyzeConnectivity,
  buildRouteMatrix,
  analyzeRouteMatrix,
  analyzeKeyRoutes,
  SPEC_511YU,
} from './analysis.mjs';

function parseArgs(argv) {
  const args = { outDir: DEFAULT_AUDIT_DIR, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') args.help = true;
    else if (a === '--out') {
      const v = argv[++i];
      if (!v) throw new Error('--out требует путь');
      args.outDir = path.resolve(process.cwd(), v);
    } else {
      throw new Error(`Неизвестный аргумент: ${a}`);
    }
  }
  return args;
}

function assertOutputDirAllowed(dir) {
  const allowed = path.resolve(DEFAULT_AUDIT_DIR);
  const resolved = path.resolve(dir);
  if (resolved !== allowed && !resolved.startsWith(allowed + path.sep)) {
    throw new Error(`Отчёты разрешено писать только в ${allowed} (получено ${resolved}).`);
  }
}

function uniq(arr) {
  return [...new Set(arr)];
}

// Общее сообщение о несоседних подписях этажей atlas на вертикальных рёбрах (обычные разрывы).
// Антресольные пары «этаж N ↔ антресоль N» (64/113, 111/115, 66/71, 118/124 и т.п.) сюда не попадают:
// они проверяются отдельно (analysis.mjs → verticalMezzanineStairs), поэтому сообщение не упоминает
// конкретные листы/номера высотки.
export function floorLabelGapsSummary(floorLabelWarn) {
  return `Несоседние подписи этажей atlas на вертикальных рёбрах (обычные разрывы, не антресольные пары «этаж N ↔ антресоль N»): ${floorLabelWarn.map((e) => `${e.a}—${e.b}`).join(', ')}.`;
}

function buildSummary({ model, inventory, edges, connectivity, matrix, matrixAnalysis, key, outDir }) {
  const keyChecks = [];
  const kc = (name, ok, detail = null) => keyChecks.push({ name, ok: !!ok, ...(detail ? { detail } : {}) });
  kc('spec511:from319DoorExpected', key.from319.matchesExpected, {
    access: key.from319.access,
    degree: key.from319.degree,
    nearest: key.from319.nearestDoorCandidate,
    expectedLocal: SPEC_511YU.fromDoorLocal,
    toleranceLocalPx: SPEC_511YU.thresholdToleranceLocalPx,
  });
  kc('spec511:roomDoorExpected', key.room511.doorMatchesExpected, {
    access: key.room511.access,
    degree: key.room511.degree,
    nearest: key.room511.nearestDoorCandidate,
    expectedLocal: SPEC_511YU.doorLocal,
    toleranceLocalPx: SPEC_511YU.thresholdToleranceLocalPx,
  });
  for (const dir of ['forward', 'reverse']) {
    for (const [name, ok] of Object.entries(key.routes[dir].checks)) {
      kc(`spec511:${dir}:${name}`, ok, {
        status: key.routes[dir].route.status,
        lastTo: key.routes[dir].summary.lastTo,
        firstFrom: key.routes[dir].summary.firstFrom,
        geometry: {
          fromEndpointDistanceLocalPx: key.routes[dir].geometry.fromEndpointDistanceLocalPx,
          doorEndpointDistanceLocalPx: key.routes[dir].geometry.doorEndpointDistanceLocalPx,
          tamburDistanceLocalPx: key.routes[dir].geometry.tamburDistanceLocalPx,
          stairDistanceLocalPx: key.routes[dir].geometry.stairDistanceLocalPx,
        },
      });
    }
  }
  for (const e of key.verticals.chain345.edges) {
    kc(`chain345:edge:${e.a}↔${e.b}`, e.found);
  }
  for (const [name, pair] of Object.entries(key.verticals.chain345.pairs)) {
    kc(`chain345:pair:${name}:fwd`, pair.fwd && pair.fwd.status === 'ok' && pair.fwd.auditOk);
    kc(`chain345:pair:${name}:rev`, pair.rev && pair.rev.status === 'ok' && pair.rev.auditOk);
  }
  kc('new23V:edge119ToStairV120', key.verticals.new23V.found);
  if (key.verticals.new23V.routes) {
    kc('new23V:fwd', key.verticals.new23V.routes.fwd.status === 'ok' && key.verticals.new23V.routes.fwd.auditOk);
    kc('new23V:rev', key.verticals.new23V.routes.rev.status === 'ok' && key.verticals.new23V.routes.rev.auditOk);
  }
  kc('chain2345:oneStairChain', key.verticals.chainConnectivity.has2345, { floors: key.verticals.chainConnectivity.floors });

  const connDS = connectivity.doorsAndStairs;
  const connAll = connectivity.all;
  const warningsCodes = {};
  for (const w of edges.warnings) warningsCodes[w.code] = (warningsCodes[w.code] || 0) + 1;
  const defects = [];
  const boundaries = [];
  const boundarySet = new Set([...connDS.summary.disconnectedIds, ...connDS.summary.gapOnlyIds]);
  const isBoundaryEndpoint = (id) => boundarySet.has(id);
  const isSpecialRow = (rec) => Array.isArray(rec.tags) && rec.tags.includes('special-319-511yu');
  const thresholdTol = SPEC_511YU.thresholdToleranceLocalPx;

  // 1) FR: 511ю и геометрия 319↔511ю от порога 319 [2414,559] к порогу 511ю [2400,2603]
  if (!key.from319.matchesExpected) {
    defects.push({
      code: '319_no_door_at_expected_threshold',
      summary: `p:111:319: access=${key.from319.access}, degree=${key.from319.degree}; ближайшая реальная точка (${key.from319.nearestDoorCandidate?.source || 'нет'}) отклоняется от порога [${SPEC_511YU.fromDoorLocal}] на ${key.from319.nearestDoorCandidate?.distanceLocalPx ?? '∞'} px листа ${SPEC_511YU.fromSheet} (допуск ${thresholdTol}).`,
      ids: [SPEC_511YU.fromId],
    });
  }
  if (!key.room511.doorMatchesExpected) {
    defects.push({
      code: '511yu_no_door_at_expected_threshold',
      summary: `p:122:511ю: access=${key.room511.access}, degree=${key.room511.degree}; ближайшая реальная точка (${key.room511.nearestDoorCandidate?.source || 'нет'}) отклоняется от уточнённого порога [${SPEC_511YU.doorLocal}] на ${key.room511.nearestDoorCandidate?.distanceLocalPx ?? '∞'} px листа 122 (допуск ${thresholdTol}).`,
      ids: [SPEC_511YU.roomId],
    });
  }
  for (const dir of ['forward', 'reverse']) {
    const rr = key.routes[dir];
    const failed = Object.entries(rr.checks).filter(([, ok]) => !ok).map(([name]) => name);
    if (failed.length) {
      defects.push({
        code: `511yu_route_${dir}_failed`,
        summary: `${dir === 'forward' ? '319→511ю' : '511ю→319'}: status=${rr.route.status}, firstFrom=${rr.summary.firstFrom || null}, lastTo=${rr.summary.lastTo || null}; не выполнены: ${failed.join(', ')}; отклонения (px листа 111/122): порог319=${rr.geometry.fromEndpointDistanceLocalPx ?? '∞'}, порог511=${rr.geometry.doorEndpointDistanceLocalPx ?? '∞'}, тамбур=${rr.geometry.tamburDistanceLocalPx ?? '∞'}, лестница В≈[2270,2700]=${rr.geometry.stairDistanceLocalPx ?? '∞'}; сообщение: «${rr.route.message}»`,
        ids: [SPEC_511YU.fromId, SPEC_511YU.roomId, 's:122:bar'],
        details: {
          status: rr.route.status,
          checks: rr.checks,
          geometry: rr.geometry,
          failed,
          stepKinds: (rr.route.steps || []).map((s) => s.kind),
          lastSteps: (rr.route.steps || []).slice(-3).map((s) => ({ kind: s.kind, from: s.from, to: s.to, level: s.level, points: s.points })),
        },
      });
    }
  }
  // 2) новая 2↔3 В (часть цепочки 2–5 В)
  if (!key.verticals.new23V.ok) {
    defects.push({
      code: 'stair_V_2_3_missing_or_broken',
      summary: `Новая лестница В 2↔3 не подтверждена: найдено подходящих stairs-рёбер 119↔120: ${key.verticals.new23V.candidates.length}; все stairs-рёбра 119↔120: ${key.verticals.new23V.allStairsEdges119_120.map((e) => `${e.a}↔${e.b}`).join(', ') || 'нет'}; этажи лестничной цепочки s:122:bar: [${key.verticals.chainConnectivity.floors.join(', ')}] (ожидается 2↔3↔4↔5).`,
      ids: ['s:120:bar', 's:121:se', 's:122:bar'],
    });
  }
  // 3) неверный same для разных точек — реальный дефект планировщика (изоляция допустима только как честные partial/none)
  if (matrixAnalysis.issues.sameForDistinct.length) {
    const samples = matrixAnalysis.issues.sameForDistinct.slice(0, 5);
    defects.push({
      code: 'planner_same_status_for_distinct_points',
      summary: `planJourney вернул status=same с пустым steps для ${matrixAnalysis.issues.sameForDistinct.length} пар разных недостижимых точек (например, ${samples.map((x) => `${x.from}→${x.to}`).join('; ')}). Это ложное «совпадение» вместо честных none/partial.`,
      ids: uniq(matrixAnalysis.issues.sameForDistinct.flatMap((x) => [x.from, x.to])).slice(0, 80),
      details: {
        count: matrixAnalysis.issues.sameForDistinct.length,
        pairs: matrixAnalysis.issues.sameForDistinct.map((x) => ({ from: x.from, to: x.to, tags: x.tags })),
      },
    });
  }
  // 4) матрица: граничные none/fallback/gap допустимы, критические — дефект
  const noneBoundary = matrixAnalysis.issues.none.filter((x) => !isSpecialRow(x) && (isBoundaryEndpoint(x.from) || isBoundaryEndpoint(x.to)));
  const noneCritical = matrixAnalysis.issues.none.filter((x) => !isSpecialRow(x) && !isBoundaryEndpoint(x.from) && !isBoundaryEndpoint(x.to));
  if (noneCritical.length) {
    defects.push({
      code: 'matrix_none_for_reliable_pair',
      summary: `Матрица planJourney: ${noneCritical.length} маршрут(ов) status=none между надёжными (не граничными) узлами; пример: ${noneCritical[0].from}→${noneCritical[0].to}.`,
      ids: uniq(noneCritical.flatMap((x) => [x.from, x.to])).slice(0, 80),
      details: { count: noneCritical.length, pairs: noneCritical.map((x) => ({ from: x.from, to: x.to, tags: x.tags })) },
    });
  }
  const fallbackNonSpecial = matrixAnalysis.issues.fallback.filter((x) => !isSpecialRow(x));
  const fallbackBoundary = fallbackNonSpecial.filter((x) => isBoundaryEndpoint(x.from) || isBoundaryEndpoint(x.to));
  const fallbackCritical = fallbackNonSpecial.filter((x) => !isBoundaryEndpoint(x.from) && !isBoundaryEndpoint(x.to));
  if (fallbackCritical.length) {
    defects.push({
      code: 'matrix_landing_fallback_for_reliable_pair',
      summary: `Матрица planJourney: ${fallbackCritical.length} маршрут(ов) к надёжным узлам подменяют цель ориентиром листа (landing fallback); цели: ${uniq(fallbackCritical.map((x) => x.lastTo !== x.to ? x.to : x.from)).join(', ')}.`,
      ids: uniq(fallbackCritical.flatMap((x) => [x.from, x.to])).slice(0, 80),
      details: { count: fallbackCritical.length, sample: fallbackCritical.slice(0, 20) },
    });
  }
  const gapPartialNonSpecial = matrixAnalysis.issues.partialGap.filter((x) => !isSpecialRow(x));
  const partialGapCritical = gapPartialNonSpecial.filter((x) => !isBoundaryEndpoint(x.from) && !isBoundaryEndpoint(x.to));
  if (partialGapCritical.length) {
    defects.push({
      code: 'matrix_partial_gap_for_reliable_pair',
      summary: `Матрица planJourney: ${partialGapCritical.length} маршрут(ов) между надёжными узлами требуют gap; пример: ${partialGapCritical[0].from}→${partialGapCritical[0].to}.`,
      ids: uniq(partialGapCritical.flatMap((x) => [x.from, x.to])).slice(0, 80),
      details: { count: partialGapCritical.length, sample: partialGapCritical.slice(0, 10) },
    });
  }
  if (matrixAnalysis.issues.partialOther.length) {
    defects.push({
      code: 'matrix_partial_without_gap_or_landing_reason',
      summary: `Матрица planJourney: ${matrixAnalysis.issues.partialOther.length} partial-маршрут(ов) без gap и без честного landing fallback.`,
      ids: uniq(matrixAnalysis.issues.partialOther.flatMap((x) => [x.from, x.to])).slice(0, 80),
      details: { count: matrixAnalysis.issues.partialOther.length, sample: matrixAnalysis.issues.partialOther.slice(0, 10) },
    });
  }
  // 5) прочие ошибки аудита маршрутов (телепортации/разрывы/контракт/улица/КПП)
  const otherMatrixFailures = matrixAnalysis.failures.filter((f) => !f.errors.every((e) => e.code === 'same_status_for_distinct_points'));
  if (otherMatrixFailures.length) {
    defects.push({
      code: 'matrix_route_geometry_or_contract_errors',
      summary: `Матрица planJourney: ${otherMatrixFailures.length} маршрут(ов) с ошибками геометрии/контракта (коды: ${uniq(otherMatrixFailures.flatMap((f) => f.errors.map((e) => e.code))).join(', ')}).`,
      ids: uniq(otherMatrixFailures.flatMap((f) => [f.from, f.to])).slice(0, 80),
      details: { count: otherMatrixFailures.length, sample: otherMatrixFailures.slice(0, 5).map((f) => ({ from: f.from, to: f.to, errors: f.errors })) },
    });
  }
  // 6) ошибки рёбер/стыков
  if (edges.summary.edgesError > 0 || edges.summary.nodeErrors > 0) {
    defects.push({
      code: 'edge_or_joint_errors',
      summary: `Аудит рёбер/стыков: ошибок рёбер ${edges.summary.edgesError}, ошибок узлов ${edges.summary.nodeErrors}.`,
      ids: uniq(edges.defects.flatMap((d) => [d.edge]).filter(Boolean)).slice(0, 80),
    });
  }

  // Известные границы неполных данных (НЕ дефекты; честные partial/none допустимы).
  boundaries.push({
    code: 'incomplete_plan_only_rooms',
    summary: `Служебные/plan-only комнаты без подтверждённого порога: ${inventory.totals.planRooms} (с рёбрами: ${inventory.access.planOnly.withEdges.length}); это неразмеченные кабинеты — маршрут к ним не обязан быть ok. Полный список по листам — inventory.json → access.planOnly.bySheet.`,
    details: {
      count: inventory.totals.planRooms,
      withEdges: inventory.access.planOnly.withEdges.length,
      byBuilding: inventory.access.planOnly.byBuilding,
      sheetsWithPlanOnly: inventory.access.planOnly.bySheet.length,
    },
  });
  boundaries.push({
    code: 'incomplete_isolated_endpoints',
    summary: `Изолированные/отсоединённые двери и лестницы: ${connDS.summary.disconnected} узлов (${connDS.summary.disconnectedIds.join(', ')}); disconnected-пар ${connDS.stats.disconnectedPairs} из ${connDS.stats.totalPairs}. Настоящая изоляция при честном partial/none допустима и дефектом не считается.`,
    ids: connDS.summary.disconnectedIds,
    details: {
      disconnectedPairs: connDS.stats.disconnectedPairs,
      totalPairs: connDS.stats.totalPairs,
      groups: connDS.stats.disconnectedGroups,
      problemNodes: connDS.stats.problemNodes,
      fullFragments: connectivity.fullFragments,
    },
  });
  boundaries.push({
    code: 'incomplete_gap_only_transitions',
    summary: `Переходы, подтверждённые только gap-ребром: ${connDS.summary.gapOnly} двер(и) (${connDS.summary.gapOnlyIds.join(', ')}), gapOnly-пар ${connDS.stats.gapOnlyPairs}; partial с gap и без линии через gap допустим.`,
    ids: connDS.summary.gapOnlyIds,
    details: { gapOnlyPairs: connDS.stats.gapOnlyPairs, gapEdges: inventory.guideGap.gapEdges },
  });
  boundaries.push({
    code: 'incomplete_nested_door_rooms',
    summary: `Двери только через другую комнату (транзит через room запрещён; допустим честный partial до ориентира листа): ${inventory.access.doors.nestedIds.join(', ') || '—'}.`,
    ids: inventory.access.doors.nestedIds,
  });
  boundaries.push({
    code: 'incomplete_service_nodes_and_dead_ends',
    summary: `Служебные/тупиковые узлы: транзитных тупиков ${inventory.totals.transitDeadEnds}; лестниц без вертикалей (${inventory.deadEnds.stairsWithoutVertical.length}): ${inventory.deadEnds.stairsWithoutVertical.map((x) => x.id).join(', ') || '—'}; площадок только с вертикалями (${inventory.deadEnds.stairLandingsWithoutFloorAccess.length}): ${inventory.deadEnds.stairLandingsWithoutFloorAccess.map((x) => x.id).join(', ') || '—'}; лифтовых холлов без шахт: ${edges.summary.liftNoVertical.map((x) => x.id).join(', ') || '—'}; изолированных не-комнат: ${inventory.isolated.nonRoom.length}.`,
    details: {
      transitDeadEnds: inventory.totals.transitDeadEnds,
      stairsWithoutVertical: inventory.deadEnds.stairsWithoutVertical,
      stairLandingsWithoutFloorAccess: inventory.deadEnds.stairLandingsWithoutFloorAccess,
      liftHallsWithoutShaft: edges.summary.liftNoVertical,
      isolatedNonRoom: inventory.isolated.nonRoom,
      uncertainNodes: inventory.sheets.reduce((n, s) => n + (s.counts.uncertain || 0), 0),
    },
  });
  boundaries.push({
    code: 'incomplete_unconfirmed_guide_gap',
    summary: `Не подтверждённые переходами участки guide/gap: guide=${inventory.guideGap.guideCount}, gap=${inventory.guideGap.gapCount}; gap-рёбра: ${inventory.guideGap.gapEdges.map((e) => `${e.a}↔${e.b}`).join(', ') || '—'}. Для guide/gap линия не требуется (ровно 1 точка прибытия), partial допустим.`,
    details: { guideCount: inventory.guideGap.guideCount, gapCount: inventory.guideGap.gapCount, gapEdges: inventory.guideGap.gapEdges, guideEdges: inventory.guideGap.guideEdges },
  });
  boundaries.push({
    code: 'incomplete_detached_fragments',
    summary: `Отсоединённые фрагменты графа ГУК: ${inventory.components.fragments.map((f) => `${f.label} (${f.gukNodeCount} узлов, листы [${f.sheets.join(', ')}], endpoints [${f.endpoints.join(', ') || '—'}])`).join('; ') || '—'}; одиночных изолированных компонент: ${inventory.components.singletonSummary.count}.`,
    details: { fragments: inventory.components.fragments, singletons: inventory.components.singletonSummary },
  });
  const emptyPartialBoundary = fallbackBoundary.filter((x) => !x.firstFrom && !x.lastTo && (x.gapCount || 0) === 0);
  boundaries.push({
    code: 'allowed_matrix_boundaries',
    summary: `Допустимые исходы матрицы для граничных узлов: none=${noneBoundary.length}, landing fallback/partial=${fallbackBoundary.length} (из них честный partial с пустым steps к изолированной двери=${emptyPartialBoundary.length}), partial из-за gap=${gapPartialNonSpecial.length} (критических gap=${partialGapCritical.length}; special 319↔511ю проверяется отдельно по FR).`,
    details: {
      allowedNone: noneBoundary,
      allowedFallback: fallbackBoundary,
      allowedEmptyPartial: emptyPartialBoundary,
      allowedGapPartial: gapPartialNonSpecial,
    },
  });

  // Подозрительные технические места (не блокирующие; границы неполных данных — отдельно в boundaries).
  const suspicious = [];
  if (edges.summary.seamMaxGap > 0.5) {
    suspicious.push({
      code: 'seam_residual_gaps',
      summary: `Остаточные разрывы швов (линия маршрута их перекрывает): ${edges.summary.seamResiduals.filter((x) => x.gap > 0.5).map((x) => `${x.edge}: ${x.gap} px`).join('; ')}.`,
    });
  }
  const zeroWalks = edges.edges.filter((e) => e.warnings.some((w) => w.code === 'walk_zero_length'));
  if (zeroWalks.length) {
    suspicious.push({
      code: 'zero_length_walks',
      summary: `Нулевые walk-рёбра (координаты узлов совпадают): ${zeroWalks.map((e) => `${e.a}—${e.b}`).join(', ')}.`,
    });
  }
  const floorLabelWarn = edges.edges.filter((e) => e.warnings.some((w) => w.code === 'vertical_nonconsecutive_floor_labels'));
  if (floorLabelWarn.length) {
    suspicious.push({
      code: 'vertical_floor_label_gaps',
      summary: floorLabelGapsSummary(floorLabelWarn),
    });
  }

  const checks = {
    sheets: {
      total: inventory.totals.sheets,
      withNodes: inventory.totals.sheetsWithNodes,
      empty: inventory.totals.emptySheets,
      atlasBuildings: [15, 17, 19, 21, 22],
    },
    nodes: {
      gukNodesChecked: inventory.totals.gukNodes,
      edgeAuditNodesChecked: edges.summary.nodesChecked,
      nodeErrors: edges.summary.nodeErrors,
      indexDefects: model.index.defects.length,
    },
    edges: {
      checked: edges.summary.edgesChecked,
      ok: edges.summary.edgesOk,
      warn: edges.summary.edgesWarn,
      error: edges.summary.edgesError,
      byKind: edges.summary.byKind,
      seamMaxGap: edges.summary.seamMaxGap,
      verticalTextStats: edges.summary.verticalTextStats,
      mezzanineStairs: edges.summary.verticalMezzanineStairs,
    },
    connectivity: {
      doors: connectivity.doors.summary.endpoints,
      stairs: connectivity.stairs.summary.endpoints,
      lifts: connectivity.lifts.summary.endpoints,
      doorsAndStairsPairs: {
        total: connDS.stats.totalPairs,
        connectedNoGap: connDS.stats.connectedNoGapPairs,
        gapOnly: connDS.stats.gapOnlyPairs,
        disconnected: connDS.stats.disconnectedPairs,
      },
      allWithLiftsPairs: {
        total: connAll.stats.totalPairs,
        connectedNoGap: connAll.stats.connectedNoGapPairs,
        gapOnly: connAll.stats.gapOnlyPairs,
        disconnected: connAll.stats.disconnectedPairs,
      },
      reliablePairsNote: 'connectedNoGap-пары проверены через связность графа и аудит каждого ребра/стыка (разрывы/телепортации ловятся line_* / geometric_* / arrival_* / vertical_* в auditRoute).',
    },
    matrix: {
      totalRoutes: matrixAnalysis.totals.routes,
      ok: matrixAnalysis.totals.ok,
      partial: matrixAnalysis.totals.partial,
      none: matrixAnalysis.totals.none,
      same: matrixAnalysis.totals.same,
      auditOk: matrixAnalysis.totals.auditOk,
      auditErrors: matrixAnalysis.totals.auditErrors,
      routesWithErrors: matrixAnalysis.totals.routesWithErrors,
      byTag: matrixAnalysis.matrix.byTag,
      selectionCounts: matrixAnalysis.matrix.selection.counts,
      selectionCountsDetail: {
        sheetsWithEndpoints: matrixAnalysis.matrix.selection.sheetsWithEndpoints.length,
        reachableStairs: matrixAnalysis.matrix.selection.reachableStairs.length,
        unreachableStairs: matrixAnalysis.matrix.selection.unreachableStairs,
        stairFloorPointRoutes: matrixAnalysis.matrix.selection.counts.stairFloorPointRoutes,
      },
      boundaryAllowed: {
        none: noneBoundary.length,
        landingFallback: fallbackBoundary.length,
        partialGap: gapPartialNonSpecial.length,
        partialGapCritical: partialGapCritical.length,
      },
      critical: {
        none: noneCritical.length,
        landingFallback: fallbackCritical.length,
        partialGap: partialGapCritical.length,
        partialOther: matrixAnalysis.issues.partialOther.length,
        sameForDistinct: matrixAnalysis.issues.sameForDistinct.length,
        geometryOrContract: otherMatrixFailures.length,
      },
    },
    key: {
      total: keyChecks.length,
      passed: keyChecks.filter((c) => c.ok).length,
      failed: keyChecks.filter((c) => !c.ok).length,
      failedChecks: keyChecks.filter((c) => !c.ok).map((c) => c.name),
      checks: keyChecks,
    },
  };

  const forks = {
    components: {
      main: inventory.components.main ? {
        label: inventory.components.main.label,
        gukNodeCount: inventory.components.main.gukNodeCount,
        kinds: inventory.components.main.kinds,
      } : null,
      singletons: inventory.components.singletonSummary,
      fragments: inventory.components.fragments.map((f) => ({
        label: f.label,
        gukNodeCount: f.gukNodeCount,
        kinds: f.kinds,
        sheets: f.sheets,
        endpoints: f.endpoints,
        nodeIds: f.nodeIds,
      })),
    },
    transit: {
      mainComponent: connectivity.mainTransitComponent,
      componentsNoGap: connectivity.transitComponents.noGap,
      componentsWithGap: connectivity.transitComponents.withGap,
      gapOnlyEndpoints: connDS.summary.gapOnlyIds,
      disconnectedEndpoints: connDS.summary.disconnectedIds,
    },
    branchNodes: {
      count: inventory.forks.branchNodeCount,
      top: inventory.forks.branchNodes.slice(0, 25),
      allInInventory: 'inventory.json → forks.branchNodes',
    },
    articulationAndBridges: {
      articulationPointCount: inventory.forks.articulationPointCount,
      bridgeCount: inventory.forks.bridgeCount,
      articulationPointsInInventory: 'inventory.json → forks.articulationPoints',
      bridgesInInventory: 'inventory.json → forks.bridges',
    },
    keyRouteBranch: {
      '319→511ю': {
        currentPath: key.routes.forward.route.steps.map((s) => `${s.kind}: ${s.from} → ${s.to}`),
        currentResult: {
          status: key.routes.forward.route.status,
          lastTo: key.routes.forward.summary.lastTo,
          message: key.routes.forward.route.message,
        },
        expected: {
          from: SPEC_511YU.fromId,
          fromThresholdLocal: SPEC_511YU.fromDoorLocal,
          target: SPEC_511YU.roomId,
          thresholdLocal: SPEC_511YU.doorLocal,
          tamburLocal: SPEC_511YU.tamburLocal,
          stair: SPEC_511YU.stairId,
          stairLocal: SPEC_511YU.stairLocal,
          thresholdToleranceLocalPx: SPEC_511YU.thresholdToleranceLocalPx,
          stairApproxToleranceLocalPx: SPEC_511YU.stairApproxToleranceLocalPx,
        },
      },
      stairV: {
        chain345: key.verticals.chain345.stairsChainOfBar,
        chainFloors: key.verticals.chainConnectivity.floors,
        new23VFound: key.verticals.new23V.found,
      },
    },
    stairChains: inventory.verticals.stairChains.map((c) => ({
      building: c.building,
      floors: c.floors,
      ids: c.ids,
      edgeCount: c.edgeCount,
      consecutiveFloors: c.consecutiveFloors,
    })),
    liftChains: inventory.verticals.liftChains.map((c) => ({
      building: c.building,
      floors: c.floors,
      ids: c.ids,
      edgeCount: c.edgeCount,
      consecutiveFloors: c.consecutiveFloors,
      nonConsecutive: c.nonConsecutive,
    })),
  };

  const summary = {
    kind: 'guk-navigator-audit',
    generatedAt: new Date().toISOString(),
    nodeVersion: process.version,
    projectRoot: PROJECT_ROOT,
    navigatorRoot: NAV_ROOT,
    outDir: path.relative(PROJECT_ROOT, outDir),
    howToRun: 'node navigator/tools/audit-guk/run.mjs',
    howToTest: 'node --test navigator/tests/guk-continuity.test.mjs',
    dataSnapshot: {
      layers: model.layers,
      docs: model.docs,
      indexDefects: model.index.defects,
      indexNodes: model.index.byId.size,
      indexEdges: model.index.edges.length,
    },
    ok: defects.length === 0 && keyChecks.every((c) => c.ok) && edges.summary.edgesError === 0 && edges.summary.nodeErrors === 0 && otherMatrixFailures.length === 0,
    hardDefectCount: defects.length,
    boundaryCount: boundaries.length,
    defects,
    boundaries,
    suspicious,
    checks,
    forks,
    inventoryTotals: inventory.totals,
    inventoryCategories: inventory.categories,
  };
  return { summary, defects, boundaries, suspicious, keyChecks, forks, checks };
}

function fmtList(ids, limit = 60) {
  if (!ids || !ids.length) return '—';
  if (ids.length <= limit) return ids.join(', ');
  return `${ids.slice(0, limit).join(', ')} … (+${ids.length - limit})`;
}

function buildReportMd({ summary, inventory, edges, connectivity, matrix, matrixAnalysis, key, model }) {
  const L = [];
  const s = summary;
  const kc = s.checks;
  const ds = connectivity.doorsAndStairs;
  L.push('# ГУК · аудит связности и геометрии маршрутов (сырой отчёт)');
  L.push('');
  L.push(`Сгенерировано: ${s.generatedAt}; Node ${s.nodeVersion}`);
  L.push(`Команда: \`${s.howToRun}\`; тесты: \`${s.howToTest}\``);
  L.push(`Статус: **${s.ok ? 'OK' : 'ЕСТЬ ДЕФЕКТЫ'}** (дефектов: ${s.hardDefectCount}, известных границ неполных данных: ${s.boundaryCount}, технических подозрительных мест: ${s.suspicious.length})`);
  L.push('');
  L.push('## Снимок данных');
  L.push('');
  L.push('| Слой | Файл | Узлы | Рёбра | Патчи | removeEdges | SHA-256 |');
  L.push('|---|---|---:|---:|---:|---:|---|');
  for (const l of model.layers) {
    L.push(`| ${l.name} | ${l.file} | ${l.nodes} | ${l.edges} | ${l.patches} | ${l.removeEdges} | \`${(l.sha256 || '').slice(0, 12)}\` |`);
  }
  L.push('');
  L.push(`atlas/index.json: \`${model.docs.atlas.sha256.slice(0, 12)}\`; composites.json: \`${model.docs.composites.sha256.slice(0, 12)}\`; journey.js: \`${model.docs.journey.sha256.slice(0, 12)}\`; room-codes.js: \`${(model.docs.roomCodes && model.docs.roomCodes.sha256 || '').slice(0, 12)}\`.`);
  L.push(`Индекс journey.js: узлов ${model.index.byId.size}, рёбер ${model.index.edges.length}, дефектов сборки ${model.index.defects.length}.`);
  L.push('');
  L.push('## Число проверок (компактно)');
  L.push('');
  L.push(`- Листы ГУК (atlas, корпуса 15/17/19/21/22): **${kc.sheets.total}** (с узлами ${kc.sheets.withNodes}, пустые [${kc.sheets.empty.join(', ')}], антресольные [${inventory.totals.altSheets.join(', ')}]).`);
  L.push(`- Узлы ГУК в инвентаре: **${inventory.totals.gukNodes}**; проверено стыков-узлов: ${edges.summary.nodesChecked}, ошибок узлов: ${edges.summary.nodeErrors}.`);
  L.push(`- Рёбра (хотя бы один конец — лист ГУК): **${edges.summary.edgesChecked}**; ok ${edges.summary.edgesOk}, warn ${edges.summary.edgesWarn}, error ${edges.summary.edgesError}; по kinds: ${Object.entries(edges.summary.byKind).map(([k, v]) => `${k} ${v.total}`).join(', ')}.`);
  const vm = edges.summary.verticalMezzanineStairs;
  L.push(`- Антресольные лестницы «этаж N ↔ антресоль этого же N» (stairs, один корпус, разные листы, ровно один alt): проверено **${vm.total}**, валидных ${vm.valid}, повреждённых подписей ${vm.invalid}${vm.total ? `: ${vm.edges.map((x) => `${x.a}↔${x.b} (${x.valid ? 'ok' : 'повреждено'}: ${x.textExpected} / ${x.backExpected})`).join('; ')}` : ''}.`);
  L.push(`- Связность всех пар (двери+лестницы): узлов ${ds.summary.endpoints}, пар **${ds.stats.totalPairs}**; connectedNoGap ${ds.stats.connectedNoGapPairs}, gapOnly ${ds.stats.gapOnlyPairs}, disconnected ${ds.stats.disconnectedPairs}.`);
  L.push(`- Связность всех пар (двери+лестницы+лифты): узлов ${connectivity.all.summary.endpoints}, пар **${connectivity.all.stats.totalPairs}**; noGap ${connectivity.all.stats.connectedNoGapPairs}, gapOnly ${connectivity.all.stats.gapOnlyPairs}, disconnected ${connectivity.all.stats.disconnectedPairs}.`);
  L.push(`- Матрица planJourney: маршрутов **${kc.matrix.totalRoutes}**; ok ${kc.matrix.ok}, partial ${kc.matrix.partial}, none ${kc.matrix.none}, same ${kc.matrix.same}; аудит геометрии ok ${kc.matrix.auditOk}, ошибок ${kc.matrix.auditErrors} (маршрутов с ошибками ${kc.matrix.routesWithErrors}).`);
  L.push(`  - по тегам: ${Object.entries(kc.matrix.byTag).map(([t, v]) => `${t} ${v.routes} (ok ${v.ok || 0}, partial ${v.partial || 0}, none ${v.none || 0}, same ${v.same || 0}, auditErr ${v.auditErrors || 0})`).join('; ')}.`);
  L.push(`- Ключевые проверки 319↔511ю и лестницы В: **${kc.key.total}**, пройдено ${kc.key.passed}, провалено ${kc.key.failed}${kc.key.failedChecks.length ? ` (${kc.key.failedChecks.join(', ')})` : ''}.`);
  L.push(`- Инвентарь: лестниц ${inventory.totals.stairNodes}, лифтов ${inventory.totals.liftNodes}, вертикальных рёбер ${inventory.totals.verticalEdges} (цепочек лестниц ${inventory.totals.stairChains}, лифтов ${inventory.totals.liftChains}); комнат ${inventory.totals.rooms} (двери ${inventory.totals.doorRooms}, plan-only ${inventory.totals.planRooms}); изолированных узлов ${inventory.totals.isolatedNodes}; тупиков-транзитных ${inventory.totals.transitDeadEnds}; guide ${inventory.totals.guideEdges}, gap ${inventory.totals.gapEdges}.`);
  L.push('');
  L.push('## Известные границы неполных данных (не дефекты)');
  L.push('');
  L.push('Служебные/изолированные помещения, plan-only комнаты, вложенные двери, не подтверждённые переходы guide/gap и отсоединённые фрагменты. Настоящая изоляция при честном partial/none допустима; реальным дефектом считается только невалидный результат (неверный same, разрыв/телепортация геометрии, фиктивная линия через guide/gap, ложный ok/none у надёжной пары).');
  L.push('');
  for (const b of s.boundaries || []) {
    L.push(`- \`${b.code}\`: ${b.summary}`);
  }
  L.push('');
  L.push('## Дефекты (фактические)');
  L.push('');
  if (!s.defects.length) {
    L.push('Дефектов не обнаружено.');
  } else {
    s.defects.forEach((d, i) => {
      L.push(`### ${i + 1}. \`${d.code}\``);
      L.push('');
      L.push(d.summary);
      if (d.ids && d.ids.length) L.push(`- id: ${fmtList(d.ids, 80)}`);
      L.push('');
    });
  }
  L.push('## Точные развилки');
  L.push('');
  L.push('### Компоненты графа ГУК (полный граф)');
  L.push('');
  const main = s.forks.components.main;
  if (main) L.push(`- Главная компонента: ${main.gukNodeCount} узлов ГУК (${Object.entries(main.kinds).map(([k, v]) => `${k}:${v}`).join(', ')}).`);
  for (const f of s.forks.components.fragments) {
    L.push(`- ${f.label}: ${f.gukNodeCount} узлов (${Object.entries(f.kinds).map(([k, v]) => `${k}:${v}`).join(', ')}), листы [${f.sheets.join(', ')}], endpoints: ${f.endpoints.join(', ') || '—'}; все узлы: ${fmtList(f.nodeIds, 40)}.`);
  }
  const sg = s.forks.components.singletons;
  L.push(`- Одиночные изолированные компоненты: ${sg.count} (${Object.entries(sg.byClass).map(([k, v]) => `${k}:${v}`).join(', ')}); не-комнаты: ${sg.nonRoomIds.join(', ') || '—'}.`);
  L.push('');
  L.push('### Транзитные компоненты (без транзита через room/plan, внутри ГУК/двора)');
  L.push('');
  L.push(`- noGap компонент: ${s.forks.transit.componentsNoGap}; withGap: ${s.forks.transit.componentsWithGap}; главная транзитная: id ${s.forks.transit.mainComponent.id}, узлов ${s.forks.transit.mainComponent.size}, пример ${s.forks.transit.mainComponent.sampleNode}.`);
  L.push(`- gap-only достижимы: ${fmtList(s.forks.transit.gapOnlyEndpoints, 40)}.`);
  L.push(`- disconnected endpoints: ${fmtList(s.forks.transit.disconnectedEndpoints, 40)}.`);
  L.push('');
  L.push('### Ветвления/узлы сочленения (транзитный граф без gap)');
  L.push('');
  L.push(`- Узлов ветвления (degree ≥ 3): ${s.forks.branchNodes.count}; точек сочленения: ${s.forks.articulationAndBridges.articulationPointCount}; мостов: ${s.forks.articulationAndBridges.bridgeCount}. Полные списки — inventory.json → forks.`);
  L.push(`- Крупнейшие развилки: ${s.forks.branchNodes.top.slice(0, 15).map((b) => `${b.id} (deg ${b.degree}, лист ${b.sheet}${b.label ? ', ' + b.label : ''})`).join('; ')}.`);
  L.push('');
  L.push('### Развилка ключевого маршрута 319↔511ю');
  L.push('');
  const kr = s.forks.keyRouteBranch['319→511ю'];
  L.push(`- Текущий путь 319→511ю (${kr.currentResult.status}, lastTo=${kr.currentResult.lastTo || '—'}): ${kr.currentPath.join(' | ')}.`);
  L.push(`- Ожидание FR: от порога 319 [${kr.expected.fromThresholdLocal.join(', ')}] (лист ${SPEC_511YU.fromSheet}) к уточнённому порогу 511ю [${kr.expected.thresholdLocal.join(', ')}] (лист 122) через тамбур [${kr.expected.tamburLocal.join(', ')}] и лестницу В ${kr.expected.stair} ≈[${kr.expected.stairLocal.join(', ')}]; допуск порогов/тамбура ${SPEC_511YU.thresholdToleranceLocalPx} px, площадки лестницы В прежний ${SPEC_511YU.stairApproxToleranceLocalPx} px.`);
  L.push(`- Обратный 511ю→319: status=${key.routes.reverse.route.status}, firstFrom=${key.routes.reverse.summary.firstFrom || '—'}, lastTo=${key.routes.reverse.summary.lastTo || '—'}.`);
  L.push(`- Лестница В: цепочка от s:122:bar: ${s.forks.keyRouteBranch.stairV.chain345.map((x) => `${x.id}@лист${x.sheet}(${x.floor})`).join(' → ')}; этажи [${s.forks.keyRouteBranch.stairV.chainFloors.join(', ')}]; новая 2↔3 найдена: ${s.forks.keyRouteBranch.stairV.new23VFound}.`);
  L.push('');
  L.push('### Лестничные и лифтовые цепочки (инвентарь)');
  L.push('');
  L.push(`- Лестницы: ${s.forks.stairChains.map((c) => `b${c.building} [${c.floors.join('-')}]: ${c.ids.join('↔')}`).join('; ')}.`);
  L.push(`- Лифты: ${s.forks.liftChains.map((c) => `b${c.building} [${c.floors.join('-')}]: ${c.ids.join('↔')}${c.consecutiveFloors ? '' : ' (несоседние подписи этажей)'}`).join('; ')}.`);
  L.push('');
  L.push('## Сомнительные места');
  L.push('');
  for (const x of s.suspicious) {
    L.push(`- \`${x.code}\`: ${x.summary}`);
  }
  L.push('');
  L.push('## Детали ключевых проверок 511ю');
  L.push('');
  L.push(`- Комната ${key.from319.id}: exists=${key.from319.exists}, access=${key.from319.access}, degree=${key.from319.degree}, point=${JSON.stringify(key.from319.point)}, кандидаты порога: ${key.from319.doorCandidates.map((c) => `${c.source}@${c.level}:${JSON.stringify(c.point)}`).join('; ') || '—'}; ближайший к [${SPEC_511YU.fromDoorLocal}]: ${JSON.stringify(key.from319.nearestDoorCandidate)} (допуск ${SPEC_511YU.thresholdToleranceLocalPx} px).`);
  L.push(`- Комната ${key.room511.id}: exists=${key.room511.exists}, access=${key.room511.access}, degree=${key.room511.degree}, point=${JSON.stringify(key.room511.point)}, кандидаты порога: ${key.room511.doorCandidates.map((c) => `${c.source}@${c.level}:${JSON.stringify(c.point)}`).join('; ') || '—'}; ближайший к [${SPEC_511YU.doorLocal}]: ${JSON.stringify(key.room511.nearestDoorCandidate)} (допуск ${SPEC_511YU.thresholdToleranceLocalPx} px).`);
  for (const dir of ['forward', 'reverse']) {
    const rr = key.routes[dir];
    L.push(`- ${dir} (${rr.from}→${rr.to}): status=${rr.route.status}, auditOk=${rr.audit.ok}, checks=${JSON.stringify(rr.checks)}; геометрия (px листов 111/122): порог319=${rr.geometry.fromEndpointDistanceLocalPx ?? '∞'}, порог511=${rr.geometry.doorEndpointDistanceLocalPx ?? '∞'}, тамбур=${rr.geometry.tamburDistanceLocalPx ?? '∞'}, лестница=${rr.geometry.stairDistanceLocalPx ?? '∞'}; сообщение: «${rr.route.message}».`);
  }
  L.push('');
  L.push('## Связность: точные группы');
  L.push('');
  const prob = ds.stats.problemNodes;
  L.push(`- Проблемные узлы (двери+лестницы): ${prob.map((p) => `${p.id} [${p.kind}, лист ${p.sheet}, deg ${p.degree}, disconnected ${p.disconnectedPeers}, gapOnly ${p.gapOnlyPeers}]`).join('; ')}.`);
  L.push(`- Группы disconnected-пар: ${ds.stats.disconnectedGroups.map((g) => `${g.pair} × ${g.count}`).join('; ') || '—'}.`);
  L.push(`- gap-only узлы: ${ds.summary.gapOnlyIds.join(', ') || '—'}; gap-рёбра: ${inventory.guideGap.gapEdges.map((e) => `${e.a}↔${e.b} (${e.layer})`).join('; ') || '—'}.`);
  L.push('');
  L.push('## Матрица planJourney: проблемы');
  L.push('');
  L.push(`- none (${matrixAnalysis.issues.none.length}): ${matrixAnalysis.issues.none.map((x) => `${x.from}→${x.to}`).join('; ') || '—'}.`);
  L.push(`- same для разных точек (${matrixAnalysis.issues.sameForDistinct.length}): ${matrixAnalysis.issues.sameForDistinct.slice(0, 30).map((x) => `${x.from}→${x.to}`).join('; ') || '—'}${matrixAnalysis.issues.sameForDistinct.length > 30 ? ' …' : ''}.`);
  L.push(`- landing fallback (${matrixAnalysis.issues.fallback.length}): цели ${fmtList(uniq(matrixAnalysis.issues.fallback.map((x) => x.lastTo !== x.to ? x.to : x.from)), 50)}.`);
  L.push(`- partial из-за явного gap (${matrixAnalysis.issues.partialGap.length}): ${uniq(matrixAnalysis.issues.partialGap.map((x) => [x.from, x.to].includes('p:122:502ю') ? '502ю' : 'p:102:*')).join(', ')}.`);
  L.push(`- partial по иной причине: ${matrixAnalysis.issues.partialOther.length}.`);
  L.push(`- Ошибки геометрии/контракта маршрутов: ${matrixAnalysis.failures.filter((f) => !f.errors.every((e) => e.code === 'same_status_for_distinct_points')).length}.`);
  L.push('');
  L.push('## Инструкции');
  L.push('');
  L.push('- Перевыпуск аудита после изменений сети: `node navigator/tools/audit-guk/run.mjs` (из корня проекта или любого каталога; отчёты пишутся в `.studio/qa/navigator/p4/audit/`).');
  L.push('- Строгие тесты: `node --test navigator/tests/guk-continuity.test.mjs`. Они используют реальный `journey.js` и все доступные слои `public/network/*.json`, не ослабляют ожидания под текущие дефекты.');
  L.push('- Сырые отчёты: `summary.json`, `inventory.json`, `edges.json`, `connectivity.json`, `routes.json`, `key-routes.json`, `report.md` в этом каталоге.');
  L.push('- Аудит ничего не правит в `public/network` и `tools/network`; хеши входов зафиксированы в `summary.json`.');
  L.push('');
  return L.join('\n');
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('Использование: node navigator/tools/audit-guk/run.mjs [--out <каталог внутри .studio/qa/navigator/p4/audit>]');
    return;
  }
  assertOutputDirAllowed(args.outDir);
  fs.mkdirSync(args.outDir, { recursive: true });

  const t0 = performance.now();
  const model = loadModel();
  const inventory = analyzeInventory(model);
  const edges = analyzeEdges(model);
  const connectivity = analyzeConnectivity(model);
  const matrix = buildRouteMatrix(model);
  const matrixAnalysis = analyzeRouteMatrix(model, matrix);
  const key = analyzeKeyRoutes(model);
  const built = buildSummary({ model, inventory, edges, connectivity, matrix, matrixAnalysis, key, outDir: args.outDir });
  const reportMd = buildReportMd({ summary: built.summary, inventory, edges, connectivity, matrix, matrixAnalysis, key, model });

  const writeJson = (name, obj) => {
    const file = path.join(args.outDir, name);
    fs.writeFileSync(file, JSON.stringify(obj, null, 1) + '\n');
    return file;
  };
  const files = [];
  files.push(writeJson('summary.json', built.summary));
  files.push(writeJson('inventory.json', inventory));
  files.push(writeJson('edges.json', edges));
  files.push(writeJson('connectivity.json', connectivity));
  files.push(writeJson('routes.json', matrixAnalysis));
  files.push(writeJson('key-routes.json', {
    spec: key.spec,
    from319: key.from319,
    room511: key.room511,
    stairBar: key.stairBar,
    routes: key.routes,
    verticals: key.verticals,
    ok511: key.ok511,
    ok: key.ok,
  }));
  const reportFile = path.join(args.outDir, 'report.md');
  fs.writeFileSync(reportFile, reportMd + '\n');
  files.push(reportFile);

  const ms = Math.round(performance.now() - t0);
  const s = built.summary;
  console.log(`ГУК-аудит: ${s.ok ? 'OK' : 'ЕСТЬ ДЕФЕКТЫ'} (дефектов ${s.hardDefectCount}, границ неполных данных ${s.boundaryCount}, технических подозрительных ${s.suspicious.length}), ${ms} мс`);
  console.log(`Проверки: листы ${s.checks.sheets.total}, узлы ${s.inventoryTotals.gukNodes}, рёбра ${s.checks.edges.checked}, пары двери+лестницы ${s.checks.connectivity.doorsAndStairsPairs.total}, маршруты planJourney ${s.checks.matrix.totalRoutes}, ключевые ${s.checks.key.total} (провалено ${s.checks.key.failed}).`);
  for (const d of s.defects) console.log(`- ДЕФЕКТ ${d.code}: ${d.summary.split('\n')[0].slice(0, 320)}`);
  console.log(`Отчёты: ${path.relative(PROJECT_ROOT, args.outDir)}/ (${files.map((f) => path.basename(f)).join(', ')})`);
}

const selfPath = fileURLToPath(import.meta.url);
const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
const isDirectRun = !!invokedPath && (invokedPath === selfPath
  || (fs.existsSync(invokedPath) && fs.realpathSync(invokedPath) === fs.realpathSync(selfPath)));
if (isDirectRun) main();
