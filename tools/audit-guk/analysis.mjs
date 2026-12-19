// Аналитика аудита ГУК: инвентаризация, аудит рёбер/стыков, связность всех пар,
// детерминированная матрица planJourney и ключевые маршруты (319↔511ю, лестница В).
import {
  GUK_BUILDINGS,
  GUK_BUILDING_NAMES,
  GUK_BUILDING_SET,
  COORD_EPS,
  BOUNDS_EPS,
  STEP_KINDS,
  GEOMETRIC_KINDS,
  NON_GRAPHIC_KINDS,
  buildingOfNode,
  buildingOfSheet,
  buildingKeyOfNode,
  displayOfNode,
  doorCandidatesForNode,
  dist,
  distPointToPolyline,
  floorOfSheet,
  floorNumberFromLabel,
  fullComponents,
  isGukNode,
  isGukSheet,
  isPoint,
  layerNameOfEdge,
  levelBounds,
  makeAdjacency,
  matchCandidate,
  normalizeIdList,
  round2,
  runRoute,
  sheetBounds,
  sheetOf,
  sheetPointToDisplay,
  transitComponents,
  verticalChainPath,
} from './lib.mjs';

const isAltSheet = (model, sheet) => {
  const info = model.sheets.info.get(Number(sheet));
  return !!(info && info.alt);
};

function gukNodesOf(model) {
  return [...model.index.byId.values()].filter((n) => isGukNode(model, n));
}

function sortedById(nodes) {
  return [...nodes].sort((a, b) => String(a.id).localeCompare(String(b.id)));
}

function incidentByNode(model) {
  const adj = makeAdjacency(model);
  return adj;
}

function componentLabels(model) {
  const fc = fullComponents(model);
  const byCid = new Map();
  for (const n of gukNodesOf(model)) {
    const cid = fc.comp.get(n.id);
    if (!byCid.has(cid)) byCid.set(cid, []);
    byCid.get(cid).push(n);
  }
  const ordered = [...byCid.entries()].sort((x, y) => {
    const dx = y[1].length - x[1].length;
    if (dx !== 0) return dx;
    return String(x[1][0].id).localeCompare(String(y[1][0].id));
  });
  const labels = new Map();
  ordered.forEach(([cid], idx) => labels.set(cid, idx === 0 ? 'main' : `fragment-${idx}`));
  const mainCid = ordered.length ? ordered[0][0] : null;
  return { fc, byCid, ordered, labels, mainCid };
}

/* -------------------------------------------------------------------------- */
/* Инвентаризация                                                              */
/* -------------------------------------------------------------------------- */

export function analyzeInventory(model) {
  const byId = model.index.byId;
  const adj = makeAdjacency(model);
  const adjRecs = (id) => adj.get(id) || [];
  const cl = componentLabels(model);
  const gukNodes = gukNodesOf(model);
  const gukEdgesTouching = model.index.edges.filter((e) => {
    const a = byId.get(e.a);
    const b = byId.get(e.b);
    return isGukNode(model, a) || isGukNode(model, b);
  });

  // ---- Листы ГУК ----
  const sheets = [];
  for (const sheet of model.sheets.guk) {
    const info = model.sheets.info.get(sheet);
    const nodes = gukNodes.filter((n) => sheetOf(n) === sheet);
    const counts = {
      rooms: 0, roomsDoor: 0, roomsPlan: 0, roomsOther: 0,
      stairs: 0, lifts: 0, entrances: 0, junctions: 0, pois: 0,
      uncertain: 0, isolated: 0,
    };
    for (const n of nodes) {
      if (n.kind === 'room') {
        counts.rooms++;
        if (n.access === 'door') counts.roomsDoor++;
        else if (n.access === 'plan') counts.roomsPlan++;
        else counts.roomsOther++;
      } else if (n.kind === 'stairs') counts.stairs++;
      else if (n.kind === 'lift') counts.lifts++;
      else if (n.kind === 'entrance') counts.entrances++;
      else if (n.kind === 'junction') counts.junctions++;
      else if (n.kind === 'poi') counts.pois++;
      if (n.uncertain === true) counts.uncertain++;
      if (adjRecs(n.id).length === 0) counts.isolated++;
    }
    const edgesTouching = model.index.edges.filter((e) => {
      const a = byId.get(e.a);
      const b = byId.get(e.b);
      return (a && sheetOf(a) === sheet) || (b && sheetOf(b) === sheet);
    });
    const byKind = {};
    for (const e of edgesTouching) byKind[e.kind] = (byKind[e.kind] || 0) + 1;
    const comp = model.index.composites instanceof Map ? model.index.composites.get(sheet) : null;
    const mainNodes = nodes.filter((n) => cl.labels.get(cl.fc.comp.get(n.id)) === 'main').length;
    sheets.push({
      sheet,
      id: sheet,
      building: info.building,
      buildingName: GUK_BUILDING_NAMES[info.building] || info.buildingName || '',
      label: info.label,
      floor: info.floor,
      alt: info.alt,
      w: info.w,
      h: info.h,
      composite: comp ? {
        id: comp.compositeId,
        scale: comp.scale,
        rotate: comp.rotate || 0,
        offset: comp.offset,
        role: comp.role,
      } : null,
      nodeCount: nodes.length,
      mainComponentNodes: mainNodes,
      edgeCount: edgesTouching.length,
      edgeKinds: byKind,
      counts,
      empty: nodes.length === 0,
      ids: nodes.map((n) => n.id).sort(),
    });
  }

  // ---- Лестницы ----
  const classifyStair = (node) => {
    const recs = adjRecs(node.id);
    const vertical = recs.filter((r) => r.edge.kind === 'stairs' || r.edge.kind === 'lift');
    const nonVertical = recs.filter((r) => !(r.edge.kind === 'stairs' || r.edge.kind === 'lift'));
    if (recs.length === 0) return 'isolated';
    if (vertical.length === 0) return 'walk-only-deadend';
    if (nonVertical.length === 0) return 'vertical-only-landing';
    return 'vertical-landing';
  };
  const classifyLift = (node) => {
    const recs = adjRecs(node.id);
    const vertical = recs.filter((r) => r.edge.kind === 'lift');
    if (recs.length === 0) return 'isolated';
    if (vertical.length === 0) return 'lift-hall-no-vertical';
    return 'lift-vertical';
  };
  const edgeNeighborSummary = (recs) => recs.map((r) => ({
    kind: r.edge.kind,
    to: r.to,
    toSheet: sheetOf(byId.get(r.to)),
    text: r.dir === 1 ? r.edge.text : r.edge.back,
  }));

  const stairs = [];
  for (const n of sortedById(gukNodes.filter((x) => x.kind === 'stairs'))) {
    const recs = adjRecs(n.id);
    const classification = classifyStair(n);
    const vertical = recs.filter((r) => r.edge.kind === 'stairs');
    stairs.push({
      id: n.id,
      sheet: sheetOf(n),
      building: buildingOfNode(model, n),
      floor: floorOfSheet(model, sheetOf(n)),
      label: n.label || '',
      point: n.point,
      display: displayOfNode(model, n),
      degree: recs.length,
      verticalEdgeCount: vertical.length,
      nonVerticalEdgeCount: recs.length - recs.filter((r) => r.edge.kind === 'stairs' || r.edge.kind === 'lift').length,
      classification,
      categories: [
        classification,
        ...(recs.length === 1 ? ['dead-end'] : []),
        ...(recs.length === 0 ? ['isolated'] : []),
        ...(vertical.length === 0 ? ['no-vertical'] : []),
      ],
      component: cl.labels.get(cl.fc.comp.get(n.id)) || 'detached',
      neighbors: edgeNeighborSummary(recs),
    });
  }

  // ---- Лифты ----
  const lifts = [];
  for (const n of sortedById(gukNodes.filter((x) => x.kind === 'lift'))) {
    const recs = adjRecs(n.id);
    const classification = classifyLift(n);
    const vertical = recs.filter((r) => r.edge.kind === 'lift');
    lifts.push({
      id: n.id,
      sheet: sheetOf(n),
      building: buildingOfNode(model, n),
      floor: floorOfSheet(model, sheetOf(n)),
      label: n.label || '',
      point: n.point,
      display: displayOfNode(model, n),
      degree: recs.length,
      verticalEdgeCount: vertical.length,
      classification,
      categories: [
        classification,
        ...(recs.length === 1 ? ['dead-end'] : []),
        ...(recs.length === 0 ? ['isolated'] : []),
        ...(vertical.length === 0 ? ['no-vertical-shaft'] : []),
      ],
      component: cl.labels.get(cl.fc.comp.get(n.id)) || 'detached',
      neighbors: edgeNeighborSummary(recs),
    });
  }

  // ---- Вертикальные рёбра и цепочки ----
  const verticalEdges = [];
  for (const e of model.index.edges) {
    if (e.kind !== 'stairs' && e.kind !== 'lift') continue;
    const a = byId.get(e.a);
    const b = byId.get(e.b);
    if (!isGukNode(model, a) && !isGukNode(model, b)) continue;
    verticalEdges.push({
      a: e.a,
      b: e.b,
      kind: e.kind,
      layer: layerNameOfEdge(model, e),
      aSheet: sheetOf(a),
      bSheet: sheetOf(b),
      aBuilding: buildingOfNode(model, a),
      bBuilding: buildingOfNode(model, b),
      aFloor: floorOfSheet(model, sheetOf(a)),
      bFloor: floorOfSheet(model, sheetOf(b)),
      aFloorLabel: model.sheets.info.get(sheetOf(a))?.label ?? null,
      bFloorLabel: model.sheets.info.get(sheetOf(b))?.label ?? null,
      aKind: a.kind,
      bKind: b.kind,
      text: e.text,
      back: e.back,
      chunk: e.chunk,
    });
  }
  verticalEdges.sort((x, y) => `${x.kind}|${x.a}|${x.b}`.localeCompare(`${y.kind}|${y.a}|${y.b}`));

  function buildChains(kind) {
    const edges = verticalEdges.filter((e) => e.kind === kind);
    const gAdj = new Map();
    for (const e of edges) {
      if (!gAdj.has(e.a)) gAdj.set(e.a, []);
      if (!gAdj.has(e.b)) gAdj.set(e.b, []);
      gAdj.get(e.a).push(e.b);
      gAdj.get(e.b).push(e.a);
    }
    const seen = new Set();
    const chains = [];
    for (const start of [...gAdj.keys()].sort((a, b) => a.localeCompare(b))) {
      if (seen.has(start)) continue;
      const q = [start];
      seen.add(start);
      const ids = [];
      while (q.length) {
        const cur = q.pop();
        ids.push(cur);
        for (const to of gAdj.get(cur) || []) {
          if (!seen.has(to)) {
            seen.add(to);
            q.push(to);
          }
        }
      }
      ids.sort((a, b) => {
        const na = byId.get(a);
        const nb = byId.get(b);
        const fa = floorOfSheet(model, sheetOf(na));
        const fb = floorOfSheet(model, sheetOf(nb));
        if (fa != null && fb != null && fa !== fb) return fa - fb;
        return a.localeCompare(b);
      });
      const chainEdges = edges.filter((e) => ids.includes(e.a) && ids.includes(e.b));
      const floors = ids.map((id) => floorOfSheet(model, sheetOf(byId.get(id))));
      const nonConsecutive = [];
      for (const e of chainEdges) {
        if (e.aFloor != null && e.bFloor != null && Math.abs(e.aFloor - e.bFloor) !== 1) {
          nonConsecutive.push({ a: e.a, b: e.b, aFloor: e.aFloor, bFloor: e.bFloor });
        }
      }
      const buildings = normalizeIdList(ids.map((id) => buildingOfNode(model, byId.get(id))).filter((x) => x != null));
      chains.push({
        kind,
        building: buildings.length === 1 ? buildings[0] : buildings,
        ids,
        sheets: ids.map((id) => sheetOf(byId.get(id))),
        floors,
        edgeCount: chainEdges.length,
        edges: chainEdges.map((e) => `${e.a}↔${e.b}`),
        labels: ids.map((id) => ({ id, label: byId.get(id).label || '' })),
        consecutiveFloors: nonConsecutive.length === 0,
        nonConsecutive,
        nodeAccess: ids.map((id) => {
          const recs = adjRecs(id);
          const nonVertical = recs.filter((r) => !(r.edge.kind === kind));
          return {
            id,
            sheet: sheetOf(byId.get(id)),
            degree: recs.length,
            nonVerticalKinds: normalizeIdList(nonVertical.map((r) => r.edge.kind)),
            hasFloorAccess: nonVertical.length > 0,
          };
        }),
        branchDegrees: ids.map((id) => ({ id, verticalDegree: (gAdj.get(id) || []).length })),
      });
    }
    chains.sort((x, y) => `${x.building}|${x.kind}|${x.floors.join(',')}|${x.ids.join(',')}`.localeCompare(`${y.building}|${y.kind}|${y.floors.join(',')}|${y.ids.join(',')}`));
    return chains;
  }
  const stairChains = buildChains('stairs');
  const liftChains = buildChains('lift');

  // ---- Доступ комнат ----
  const rooms = sortedById(gukNodes.filter((n) => n.kind === 'room'));
  const planRooms = rooms.filter((n) => n.access === 'plan');
  const doorRooms = rooms.filter((n) => n.access === 'door');
  const otherRooms = rooms.filter((n) => n.access !== 'door' && n.access !== 'plan');

  const planBySheet = new Map();
  for (const n of planRooms) {
    const sh = sheetOf(n);
    if (!planBySheet.has(sh)) planBySheet.set(sh, []);
    planBySheet.get(sh).push(n.id);
  }
  const planOnly = {
    total: planRooms.length,
    withEdges: planRooms.filter((n) => adjRecs(n.id).length > 0).map((n) => n.id),
    byBuilding: Object.fromEntries(GUK_BUILDINGS.map((b) => [b, planRooms.filter((n) => buildingOfNode(model, n) === b).length])),
    bySheet: [...planBySheet.entries()].sort((a, b) => a[0] - b[0]).map(([sheet, ids]) => ({
      sheet,
      building: buildingOfSheet(model, sheet),
      floor: floorOfSheet(model, sheet),
      count: ids.length,
      ids: ids.sort(),
    })),
    ids: planRooms.map((n) => n.id),
  };

  const isTransitNeighbor = (id) => {
    const n = byId.get(id);
    return !!n && !(n.kind === 'room' || n.access === 'plan');
  };
  const nestedDoors = [];
  const doorDegree = { '0': 0, '1': 0, '2+': 0 };
  for (const n of doorRooms) {
    const recs = adjRecs(n.id);
    if (recs.length === 0) doorDegree['0']++;
    else if (recs.length === 1) doorDegree['1']++;
    else doorDegree['2+']++;
    if (recs.length > 0 && !recs.some((r) => isTransitNeighbor(r.to))) {
      nestedDoors.push({
        id: n.id,
        sheet: sheetOf(n),
        neighbors: recs.map((r) => ({ to: r.to, kind: r.edge.kind, toKind: byId.get(r.to)?.kind || null })),
      });
    }
  }
  const doors = {
    total: doorRooms.length,
    byBuilding: Object.fromEntries(GUK_BUILDINGS.map((b) => [b, doorRooms.filter((n) => buildingOfNode(model, n) === b).length])),
    degreeHistogram: doorDegree,
    isolated: doorRooms.filter((n) => adjRecs(n.id).length === 0).map((n) => n.id),
    nested: nestedDoors,
    nestedIds: nestedDoors.map((x) => x.id),
    multiEdge: doorRooms.filter((n) => adjRecs(n.id).length >= 2).map((n) => ({
      id: n.id,
      edges: adjRecs(n.id).map((r) => ({ kind: r.edge.kind, to: r.to })),
    })),
    doorPointEdges: model.index.edges.filter((e) => e.doorPoint).length,
    ids: doorRooms.map((n) => n.id),
  };

  // ---- Изолированные узлы и тупики ----
  const isolatedNodes = gukNodes.filter((n) => adjRecs(n.id).length === 0);
  const isolatedByClass = {};
  for (const n of isolatedNodes) {
    const key = `${n.kind}/${n.access || 'none'}`;
    if (!isolatedByClass[key]) isolatedByClass[key] = [];
    isolatedByClass[key].push(n.id);
  }
  const isolated = {
    total: isolatedNodes.length,
    byClass: Object.fromEntries(Object.entries(isolatedByClass).sort((a, b) => a[0].localeCompare(b[0])).map(([k, ids]) => [k, { count: ids.length, ids: ids.sort() }])),
    nonRoom: isolatedNodes.filter((n) => n.kind !== 'room').map((n) => ({
      id: n.id, kind: n.kind, sheet: sheetOf(n), label: n.label || '', access: n.access || null,
    })),
    stairs: isolatedNodes.filter((n) => n.kind === 'stairs').map((n) => n.id),
    lifts: isolatedNodes.filter((n) => n.kind === 'lift').map((n) => n.id),
    junctions: isolatedNodes.filter((n) => n.kind === 'junction').map((n) => n.id),
    pois: isolatedNodes.filter((n) => n.kind === 'poi').map((n) => n.id),
  };

  const transitDeadEnds = [];
  for (const n of gukNodes) {
    if (n.kind === 'room' || n.kind === 'poi') continue;
    const recs = adjRecs(n.id);
    if (recs.length !== 1) continue;
    transitDeadEnds.push({
      id: n.id,
      kind: n.kind,
      sheet: sheetOf(n),
      building: buildingOfNode(model, n),
      label: n.label || '',
      onlyEdge: { kind: recs[0].edge.kind, to: recs[0].to, toSheet: sheetOf(byId.get(recs[0].to)) },
      component: cl.labels.get(cl.fc.comp.get(n.id)) || 'detached',
    });
  }
  const stairsWithoutVertical = stairs.filter((s) => s.verticalEdgeCount === 0).map((s) => ({
    id: s.id, sheet: s.sheet, building: s.building, label: s.label, classification: s.classification, degree: s.degree, component: s.component,
  }));
  const stairLandingsWithoutFloorAccess = stairs.filter((s) => s.verticalEdgeCount > 0 && s.nonVerticalEdgeCount === 0).map((s) => ({
    id: s.id, sheet: s.sheet, building: s.building, label: s.label, degree: s.degree, component: s.component,
    neighbors: s.neighbors,
  }));

  // ---- guide / gap ----
  const guideGap = { guide: [], gap: [] };
  for (const e of model.index.edges) {
    if (e.kind !== 'guide' && e.kind !== 'gap') continue;
    const a = byId.get(e.a);
    const b = byId.get(e.b);
    if (!isGukNode(model, a) && !isGukNode(model, b)) continue;
    const rec = {
      a: e.a,
      b: e.b,
      layer: layerNameOfEdge(model, e),
      aSheet: sheetOf(a),
      bSheet: sheetOf(b),
      aBuilding: buildingOfNode(model, a),
      bBuilding: buildingOfNode(model, b),
      aKind: a.kind,
      bKind: b.kind,
      bothGuk: isGukNode(model, a) && isGukNode(model, b),
      aInside: model.index.insideIds.has(e.a),
      bInside: model.index.insideIds.has(e.b),
      text: e.text,
      back: e.back,
    };
    guideGap[e.kind].push(rec);
  }
  for (const k of ['guide', 'gap']) {
    guideGap[k].sort((x, y) => `${x.a}|${x.b}`.localeCompare(`${y.a}|${y.b}`));
  }
  const guideGapSummary = {
    guideCount: guideGap.guide.length,
    gapCount: guideGap.gap.length,
    guideBothGuk: guideGap.guide.filter((e) => e.bothGuk).length,
    gapBothGuk: guideGap.gap.filter((e) => e.bothGuk).length,
    gapEdges: guideGap.gap,
    guideEdges: guideGap.guide,
    note: 'guide — неграфический ориентир (линия не требуется); gap — неразмеченный участок (маршрут с ним partial).',
  };

  // ---- Компоненты связности (полный граф, только узлы ГУК) ----
  const componentRec = ([cid, nodes], label) => ({
    label,
    cid,
    gukNodeCount: nodes.length,
    totalComponentNodes: cl.fc.comps[cid] ? cl.fc.comps[cid].length : nodes.length,
    kinds: nodes.reduce((acc, n) => { acc[n.kind] = (acc[n.kind] || 0) + 1; return acc; }, {}),
    buildings: normalizeIdList(nodes.map((n) => buildingOfNode(model, n)).filter((x) => x != null)),
    sheets: normalizeIdList(nodes.map((n) => sheetOf(n))),
    nodeIds: nodes.map((n) => n.id).sort(),
    endpoints: nodes.filter((n) => (n.kind === 'room' && n.access === 'door') || n.kind === 'stairs' || n.kind === 'lift')
      .map((n) => n.id).sort(),
    isMain: label === 'main',
  });
  const mainComponent = cl.ordered.length ? componentRec(cl.ordered[0], 'main') : null;
  const multiFragments = cl.ordered.slice(1).filter(([, nodes]) => nodes.length > 1)
    .map(([cid, nodes], idx) => componentRec([cid, nodes], `fragment-${idx + 1}`));
  const singleNodes = cl.ordered.slice(1).filter(([, nodes]) => nodes.length === 1).map(([, nodes]) => nodes[0]);
  const singleByClass = {};
  for (const n of singleNodes) {
    const k = `${n.kind}/${n.access || 'none'}`;
    singleByClass[k] = (singleByClass[k] || 0) + 1;
  }
  const components = {
    main: mainComponent,
    // fragments — только многоузловые отсоединённые фрагменты; одиночные изолированные узлы — в isolated/singletonSummary.
    fragments: multiFragments,
    all: [mainComponent, ...multiFragments].filter(Boolean),
    singletonSummary: {
      count: singleNodes.length,
      byClass: singleByClass,
      nonRoomIds: singleNodes.filter((n) => n.kind !== 'room').map((n) => n.id).sort(),
      planRoomIdsInPlanOnly: singleNodes.filter((n) => n.kind === 'room' && n.access === 'plan').length,
    },
  };

  // ---- Развилки/узлы ветвления транзитного графа ГУК ----
  const tcNoGap = transitComponents(model, 'noGap');
  const tAllowed = tcNoGap.allowed;
  const tAdj = new Map();
  for (const id of tAllowed) tAdj.set(id, new Set());
  for (const e of model.index.edges) {
    if (e.kind === 'gap') continue;
    if (!tAdj.has(e.a) || !tAdj.has(e.b)) continue;
    tAdj.get(e.a).add(e.b);
    tAdj.get(e.b).add(e.a);
  }
  const branchNodes = [];
  for (const id of tAdj.keys()) {
    const deg = tAdj.get(id).size;
    if (deg >= 3) {
      const n = byId.get(id);
      branchNodes.push({
        id,
        degree: deg,
        kind: n.kind,
        sheet: sheetOf(n),
        building: buildingOfNode(model, n),
        label: n.label || '',
        component: tcNoGap.comp.get(id),
      });
    }
  }
  branchNodes.sort((a, b) => (b.degree - a.degree) || a.id.localeCompare(b.id));

  // Мосты и точки сочленения транзитного графа (без gap), только узлы ГУК/двора.
  function articulationAndBridges() {
    const disc = new Map();
    const low = new Map();
    const parent = new Map();
    const ap = new Set();
    const bridges = [];
    let timer = 0;
    const ids = [...tAdj.keys()].sort();
    const dfs = (root) => {
      const stack = [{ u: root, it: null }];
      disc.set(root, ++timer);
      low.set(root, disc.get(root));
      parent.set(root, null);
      let rootChildren = 0;
      while (stack.length) {
        const frame = stack[stack.length - 1];
        const u = frame.u;
        if (!frame.it) frame.it = [...tAdj.get(u)].sort()[Symbol.iterator]();
        const nxt = frame.it.next();
        if (nxt.done) {
          stack.pop();
          const p = parent.get(u);
          if (p != null) {
            low.set(p, Math.min(low.get(p), low.get(u)));
            if (parent.get(p) != null && low.get(u) >= disc.get(p)) ap.add(p);
            if (low.get(u) > disc.get(p)) bridges.push([p, u].sort());
          } else if (rootChildren > 1) {
            ap.add(u);
          }
          continue;
        }
        const v = nxt.value;
        if (!disc.has(v)) {
          parent.set(v, u);
          if (u === root) rootChildren++;
          disc.set(v, ++timer);
          low.set(v, disc.get(v));
          stack.push({ u: v, it: null });
        } else if (v !== parent.get(u)) {
          low.set(u, Math.min(low.get(u), disc.get(v)));
        }
      }
    };
    for (const id of ids) if (!disc.has(id)) dfs(id);
    return { articulationPoints: [...ap].sort(), bridges: bridges.sort((a, b) => a.join('|').localeCompare(b.join('|'))) };
  }
  const tarjan = articulationAndBridges();

  // Все посадочные площадки (stairs + lift) по листам atlas ГУК: для проверки «все площадки по atlas».
  const landingsByAtlas = sheets.map((s) => {
    const st = stairs.filter((x) => x.sheet === s.sheet);
    const lf = lifts.filter((x) => x.sheet === s.sheet);
    return {
      sheet: s.sheet,
      building: s.building,
      label: s.label,
      floor: s.floor,
      alt: s.alt,
      stairs: st.map((x) => ({ id: x.id, label: x.label, classification: x.classification, component: x.component, verticalEdgeCount: x.verticalEdgeCount, degree: x.degree })),
      lifts: lf.map((x) => ({ id: x.id, label: x.label, classification: x.classification, component: x.component, verticalEdgeCount: x.verticalEdgeCount, degree: x.degree })),
      count: st.length + lf.length,
    };
  });

  const totals = {
    sheets: sheets.length,
    sheetsWithNodes: sheets.filter((s) => s.nodeCount > 0).length,
    emptySheets: sheets.filter((s) => s.empty).map((s) => s.sheet),
    altSheets: sheets.filter((s) => s.alt).map((s) => s.sheet),
    gukNodes: gukNodes.length,
    gukEdgesTouching: gukEdgesTouching.length,
    verticalEdges: verticalEdges.length,
    stairNodes: stairs.length,
    liftNodes: lifts.length,
    stairChains: stairChains.length,
    liftChains: liftChains.length,
    rooms: rooms.length,
    doorRooms: doorRooms.length,
    planRooms: planRooms.length,
    otherRooms: otherRooms.length,
    isolatedNodes: isolatedNodes.length,
    transitDeadEnds: transitDeadEnds.length,
    guideEdges: guideGap.guide.length,
    gapEdges: guideGap.gap.length,
  };

  return {
    generatedFrom: {
      layers: model.layers.map((l) => l.name),
      sourceHashes: model.docs,
    },
    totals,
    sheets,
    landingsByAtlas,
    stairs,
    lifts,
    verticals: {
      edges: verticalEdges,
      chains: [...stairChains, ...liftChains],
      stairChains,
      liftChains,
    },
    access: {
      rooms: {
        total: rooms.length,
        door: doorRooms.length,
        plan: planRooms.length,
        other: otherRooms.length,
        otherIds: otherRooms.map((n) => n.id),
        byBuilding: Object.fromEntries(GUK_BUILDINGS.map((b) => [b, {
          rooms: rooms.filter((n) => buildingOfNode(model, n) === b).length,
          doors: doorRooms.filter((n) => buildingOfNode(model, n) === b).length,
          plan: planRooms.filter((n) => buildingOfNode(model, n) === b).length,
        }])),
      },
      doors,
      planOnly,
    },
    categories: {
      planOnly: { count: planRooms.length, withEdges: planOnly.withEdges.length },
      deadEnds: {
        transitDeadEnds: transitDeadEnds.length,
        stairsWalkOnly: stairsWithoutVertical.length,
        stairLandingsWithoutFloorAccess: stairLandingsWithoutFloorAccess.length,
      },
      lifts: {
        total: lifts.length,
        vertical: lifts.filter((l) => l.classification === 'lift-vertical').length,
        hallNoShaft: lifts.filter((l) => l.classification === 'lift-hall-no-vertical').length,
        isolated: lifts.filter((l) => l.classification === 'isolated').length,
        chains: liftChains.length,
      },
      isolated: { total: isolatedNodes.length, nonRoom: isolated.nonRoom.length, planRooms: planRooms.filter((n) => adjRecs(n.id).length === 0).length },
      guideGap: { guide: guideGap.guide.length, gap: guideGap.gap.length },
    },
    deadEnds: {
      transitDeadEnds,
      stairsWithoutVertical,
      stairLandingsWithoutFloorAccess,
      stairsWalkOnlyOrIsolated: stairsWithoutVertical,
    },
    isolated,
    guideGap: guideGapSummary,
    components,
    forks: {
      transitComponentsNoGap: tcNoGap.count,
      branchNodes,
      branchNodeCount: branchNodes.length,
      articulationPoints: tarjan.articulationPoints,
      articulationPointCount: tarjan.articulationPoints.length,
      bridges: tarjan.bridges,
      bridgeCount: tarjan.bridges.length,
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Аудит каждого ребра и стыка                                                 */
/* -------------------------------------------------------------------------- */

function parseFloorRangeText(text) {
  const t = String(text || '');
  let m = /с\s+(-?\d+)\s+(?:на|по)\s+(-?\d+)/iu.exec(t);
  if (m) return { from: Number(m[1]), to: Number(m[2]) };
  m = /со\s+(-?\d+)\s+(?:на|по)\s+(-?\d+)/iu.exec(t);
  if (m) return { from: Number(m[1]), to: Number(m[2]) };
  return null;
}

// Разбор словесных формул антресоли в инструкции вертикального ребра:
//   «на антресоль N этажа» — движение НА антресоль; «с антресоли N этажа» — движение С антресоли.
// Регистр/ё/пробелы нормализуются; возвращаются все найденные номера этажей по обеим формулам.
function parseMezzanineFloorText(text) {
  const t = String(text == null ? '' : text).toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
  const toward = [];
  const from = [];
  const reToward = /(?:^|[^а-яa-z])на\s+антресоль\s+(-?\d+)\s+этажа(?=$|[^а-яa-z])/gu;
  const reFrom = /(?:^|[^а-яa-z])с\s+антресоли\s+(-?\d+)\s+этажа(?=$|[^а-яa-z])/gu;
  let m;
  while ((m = reToward.exec(t)) !== null) toward.push(Number(m[1]));
  while ((m = reFrom.exec(t)) !== null) from.push(Number(m[1]));
  return {
    normalized: t,
    toward,
    from,
    mentionsMezzanine: /антресол/.test(t),
  };
}

// Строгая проверка одной инструкции (text или back) для пары «этаж N ↔ антресоль этого же N».
// direction='toward': инструкция ведёт на антресоль — обязана содержать «на антресоль N этажа»
//   и не содержать «с антресоли M этажа». direction='from': обязана содержать «с антресоли N этажа»
//   и не содержать «на антресоль M этажа». Номер этажа сверяется с N; повреждённые/пустые подписи — не ok.
function validateMezzanineInstruction(text, floor, direction) {
  const parsed = parseMezzanineFloorText(text);
  const expected = direction === 'toward'
    ? `на антресоль ${floor} этажа`
    : `с антресоли ${floor} этажа`;
  const own = direction === 'toward' ? parsed.toward : parsed.from;
  const wrong = direction === 'toward' ? parsed.from : parsed.toward;
  const ok = own.length > 0 && own.every((v) => v === floor) && wrong.length === 0;
  return {
    direction,
    expected,
    ok,
    toward: parsed.toward,
    from: parsed.from,
    mentionsMezzanine: parsed.mentionsMezzanine,
  };
}

// Строгая классификация вертикального ребра для антресольной пары «этаж N ↔ антресоль этого же N»:
// только stairs разных планов (листов) одного корпуса с одинаковым НОМЕРОМ этажа и ровно одним alt-листом
// по model.sheets.info. Для остальных пар (лифты, разные корпуса, два не-alt или два alt-листа, разные
// этажи, один лист) возвращает null — там действуют прежние правила «несоседних» этажей.
export function classifySameFloorAltStairs({ kind, aSheet, bSheet, buildingA, buildingB, floorA, floorB, infoA, infoB }) {
  if (kind !== 'stairs') return null;
  if (aSheet === bSheet || !(aSheet > 0) || !(bSheet > 0)) return null;
  if (!infoA || !infoB) return null;
  if (buildingA == null || buildingB == null || buildingA !== buildingB) return null;
  if (floorA == null || floorB == null || floorA !== floorB) return null;
  const altA = infoA.alt === true;
  const altB = infoB.alt === true;
  if (altA === altB) return null;
  return {
    floor: floorA,
    altSheet: altA ? aSheet : bSheet,
    altSide: altA ? 'a' : 'b',
    // направление text (a→b): с антресоли, если a — антресоль; на антресоль, если антресоль — b.
    textDirection: altA ? 'from' : 'toward',
    // направление back (b→a) всегда противоположно text.
    backDirection: altA ? 'toward' : 'from',
  };
}

export function analyzeEdges(model) {
  const byId = model.index.byId;
  const adj = makeAdjacency(model);
  const cl = componentLabels(model);
  const edgesOut = [];
  const defects = [];
  const warningsAll = [];
  const scopeEdges = model.index.edges.filter((e) => {
    const a = byId.get(e.a);
    const b = byId.get(e.b);
    return isGukNode(model, a) || isGukNode(model, b);
  });

  for (const e of scopeEdges) {
    const a = byId.get(e.a);
    const b = byId.get(e.b);
    const errors = [];
    const warnings = [];
    const err = (code, message, extra = {}) => errors.push({ code, message, ...extra });
    const warn = (code, message, extra = {}) => warnings.push({ code, message, ...extra });
    const metrics = {};
    const kind = e.kind;
    const aSheet = sheetOf(a);
    const bSheet = sheetOf(b);
    const aGuk = isGukNode(model, a);
    const bGuk = isGukNode(model, b);

    if (!a || !b) {
      err('missing_endpoint', `Ребро ${e.a}—${e.b} ссылается на отсутствующий узел.`);
    }
    if (a && b && typeof kind === 'string' && STEP_KINDS.has(kind)) {
      // базовая форма уже провалидирована journey.js; здесь — геометрия и стыки
    }
    metrics.sheets = [aSheet, bSheet];
    metrics.buildings = [a ? buildingOfNode(model, a) : null, b ? buildingOfNode(model, b) : null];
    metrics.layer = layerNameOfEdge(model, e);

    if (a && b) {
      if (kind === 'walk') {
        if (aSheet !== bSheet) err('walk_cross_sheet', `walk ${e.a}—${e.b} соединяет листы ${aSheet} и ${bSheet}.`);
        if (aSheet > 0) {
          const bounds = sheetBounds(model, aSheet);
          if (!bounds) {
            err('walk_unknown_sheet', `walk ${e.a}—${e.b}: лист ${aSheet} отсутствует в atlas.`);
          } else {
            const useDoorA = e.doorPoint && e.doorRoomId === e.a;
            const useDoorB = e.doorPoint && e.doorRoomId === e.b;
            const pts = [
              { p: useDoorA ? e.doorPoint : a.point, src: useDoorA ? 'doorPoint' : 'point(a)' },
              ...(Array.isArray(e.via) ? e.via.map((p, i) => ({ p, src: `via[${i}]` })) : []),
              { p: useDoorB ? e.doorPoint : b.point, src: useDoorB ? 'doorPoint' : 'point(b)' },
            ];
            for (const { p, src } of pts) {
              if (!isPoint(p)) {
                err('walk_bad_point', `walk ${e.a}—${e.b}: ${src} не корректная точка.`);
                continue;
              }
              if (p[0] < -BOUNDS_EPS || p[1] < -BOUNDS_EPS || p[0] > bounds.w + BOUNDS_EPS || p[1] > bounds.h + BOUNDS_EPS) {
                err('walk_point_out_of_bounds', `walk ${e.a}—${e.b}: ${src} [${p}] вне листа ${aSheet} (${bounds.w}×${bounds.h}).`);
              }
            }
            let total = 0;
            let maxSeg = 0;
            for (let i = 1; i < pts.length; i++) {
              if (!isPoint(pts[i - 1].p) || !isPoint(pts[i].p)) continue;
              const d = dist(pts[i - 1].p, pts[i].p);
              total += d;
              if (d > maxSeg) maxSeg = d;
            }
            metrics.length = round2(total);
            metrics.maxSegment = round2(maxSeg);
            if (total < 0.01) warn('walk_zero_length', `walk ${e.a}—${e.b}: нулевая длина полилинии.`);
            if (e.via && e.via.length) metrics.viaCount = e.via.length;
            if (e.doorPoint) {
              metrics.doorPoint = e.doorPoint;
              metrics.doorRoomId = e.doorRoomId;
              if (!isPoint(e.doorPoint)) err('bad_door_point', `walk ${e.a}—${e.b}: doorPoint не корректная точка.`);
              else if (aSheet > 0 && bounds) {
                if (e.doorPoint[0] < -BOUNDS_EPS || e.doorPoint[1] < -BOUNDS_EPS || e.doorPoint[0] > bounds.w + BOUNDS_EPS || e.doorPoint[1] > bounds.h + BOUNDS_EPS) {
                  err('door_point_out_of_bounds', `walk ${e.a}—${e.b}: doorPoint [${e.doorPoint}] вне листа ${aSheet}.`);
                }
              }
              const roomNode = e.doorRoomId === e.a ? a : (e.doorRoomId === e.b ? b : null);
              if (!roomNode) err('door_point_room_missing', `walk ${e.a}—${e.b}: doorPoint без комнаты.`);
              else if (e.doorPoint && roomNode.point && dist(e.doorPoint, roomNode.point) > 0.01) {
                metrics.doorPointOffset = round2(dist(e.doorPoint, roomNode.point));
              }
            }
          }
        }
      } else if (kind === 'seam') {
        const pa = displayOfNode(model, a);
        const pb = displayOfNode(model, b);
        if (pa.level !== pb.level) {
          err('seam_level_mismatch', `seam ${e.a}—${e.b}: уровни отображения ${pa.level} ≠ ${pb.level}.`);
        } else if (pa.level != null) {
          const gap = dist(pa.point, pb.point);
          metrics.seamGap = round2(gap);
          metrics.level = pa.level;
          if (gap > 5) err('seam_gap', `seam ${e.a}—${e.b}: остаточный разрыв ${round2(gap)} px > 5 px на уровне ${pa.level}.`);
          else if (gap > 0.5) warn('seam_residual_gap', `seam ${e.a}—${e.b}: остаточный разрыв ${round2(gap)} px (уровень ${pa.level}).`);
        }
      } else if (kind === 'stairs' || kind === 'lift') {
        if (aSheet === bSheet) err('vertical_same_sheet', `${kind} ${e.a}—${e.b}: один лист ${aSheet}.`);
        if (aSheet === 0 || bSheet === 0) err('vertical_on_street', `${kind} ${e.a}—${e.b}: ведёт на лист 0.`);
        if (a.kind !== kind) err('vertical_a_kind', `${kind} ${e.a}—${e.b}: узел ${e.a} имеет kind=${a.kind}.`);
        if (b.kind !== kind) err('vertical_b_kind', `${kind} ${e.a}—${e.b}: узел ${e.b} имеет kind=${b.kind}.`);
        const ba = buildingOfNode(model, a);
        const bb = buildingOfNode(model, b);
        if (ba != null && bb != null && ba !== bb) {
          err('vertical_cross_building', `${kind} ${e.a}—${e.b}: разные корпуса ${ba} ≠ ${bb}.`);
        }
        const ia = model.sheets.info.get(Number(aSheet));
        const ib = model.sheets.info.get(Number(bSheet));
        const fa = floorOfSheet(model, aSheet);
        const fb = floorOfSheet(model, bSheet);
        metrics.floors = [fa, fb];
        // Антресольная пара «этаж N ↔ антресоль этого же N» (только stairs одного корпуса, разные листы,
        // одинаковый номер этажа, ровно один alt по model.sheets.info): вместо ложного «несоседние»
        // проверяем обе инструкции на антресоль и правильный номер этажа (в обе стороны записи).
        // Все прочие пары (включая same-floor без ровно одного alt, лифты, разные корпуса) сохраняют
        // прежнее предупреждение vertical_nonconsecutive_floor_labels без исключений.
        const sameFloorAlt = classifySameFloorAltStairs({
          kind, aSheet, bSheet, buildingA: ba, buildingB: bb, floorA: fa, floorB: fb, infoA: ia, infoB: ib,
        });
        if (sameFloorAlt) {
          const n = sameFloorAlt.floor;
          const textCheck = validateMezzanineInstruction(e.text, n, sameFloorAlt.textDirection);
          const backCheck = validateMezzanineInstruction(e.back, n, sameFloorAlt.backDirection);
          metrics.mezzanineStairs = {
            floor: n,
            altSheet: sameFloorAlt.altSheet,
            altSide: sameFloorAlt.altSide,
            text: {
              direction: textCheck.direction,
              expected: textCheck.expected,
              ok: textCheck.ok,
              toward: textCheck.toward,
              from: textCheck.from,
              mentionsMezzanine: textCheck.mentionsMezzanine,
            },
            back: {
              direction: backCheck.direction,
              expected: backCheck.expected,
              ok: backCheck.ok,
              toward: backCheck.toward,
              from: backCheck.from,
              mentionsMezzanine: backCheck.mentionsMezzanine,
            },
            valid: textCheck.ok && backCheck.ok,
          };
          if (!textCheck.ok) {
            err('vertical_mezzanine_text_mismatch',
              `${kind} ${e.a}—${e.b}: text «${e.text || ''}» должен вести ${textCheck.expected} (лист-антресоль ${sameFloorAlt.altSheet}, этаж ${n}; листы ${aSheet}→${bSheet}).`);
          }
          if (!backCheck.ok) {
            err('vertical_mezzanine_back_mismatch',
              `${kind} ${e.a}—${e.b}: back «${e.back || ''}» должен вести ${backCheck.expected} (лист-антресоль ${sameFloorAlt.altSheet}, этаж ${n}; листы ${bSheet}→${aSheet}).`);
          }
        } else if (fa != null && fb != null && Math.abs(fa - fb) !== 1) {
          warn('vertical_nonconsecutive_floor_labels', `${kind} ${e.a}—${e.b}: по подписям atlas этажи ${fa}→${fb} не соседние (листы ${aSheet}→${bSheet}).`);
        }
        const pt = parseFloorRangeText(e.text);
        const pbk = parseFloorRangeText(e.back);
        if (pt) {
          metrics.textFloors = pt;
          if (fa != null && fb != null && (pt.from !== fa || pt.to !== fb)) {
            err('vertical_text_floor_mismatch', `${kind} ${e.a}—${e.b}: text «${e.text}» не совпадает с листами ${fa}→${fb}.`);
          }
        } else {
          metrics.textFloors = null;
        }
        if (pbk) {
          metrics.backFloors = pbk;
          if (fa != null && fb != null && (pbk.from !== fb || pbk.to !== fa)) {
            err('vertical_back_floor_mismatch', `${kind} ${e.a}—${e.b}: back «${e.back}» не совпадает с листами ${fb}→${fa}.`);
          }
        } else {
          metrics.backFloors = null;
        }
      } else if (kind === 'exit') {
        const aStreet = aSheet === 0;
        const bStreet = bSheet === 0;
        if (aStreet === bStreet) err('exit_not_street', `exit ${e.a}—${e.b}: не соединяет корпус и лист 0.`);
        else {
          const streetNode = aStreet ? a : b;
          metrics.streetNode = streetNode.id;
          metrics.isYard = model.index.yardNodes.has(streetNode.id);
        }
      } else if (kind === 'guide' || kind === 'gap') {
        metrics.bothGuk = aGuk && bGuk;
        if (!e.text || !e.back) warn('guide_gap_text', `${kind} ${e.a}—${e.b}: пустой text/back (обычно не критично для маршрута).`);
      } else if (kind === 'street') {
        if (aSheet !== 0 || bSheet !== 0) err('street_not_sheet0', `street ${e.a}—${e.b}: не лист 0.`);
        metrics.zone = e.zone || '';
      }
    }

    const status = errors.length ? 'error' : (warnings.length ? 'warn' : 'ok');
    edgesOut.push({
      a: e.a,
      b: e.b,
      kind,
      layer: layerNameOfEdge(model, e),
      status,
      errors,
      warnings,
      metrics,
      text: e.text || '',
      back: e.back || '',
    });
    for (const x of errors) defects.push({ scope: 'edge', edge: `${e.a}—${e.b}`, kind, ...x });
    for (const x of warnings) warningsAll.push({ scope: 'edge', edge: `${e.a}—${e.b}`, kind, ...x });
  }

  // ---- Стыки-узлы ----
  const nodeIssues = [];
  const nodeIssuesWarn = [];
  let nodesChecked = 0;
  for (const n of gukNodesOf(model)) {
    nodesChecked++;
    const sh = sheetOf(n);
    const bounds = sheetBounds(model, sh);
    if (bounds && isPoint(n.point)) {
      if (n.point[0] < -BOUNDS_EPS || n.point[1] < -BOUNDS_EPS || n.point[0] > bounds.w + BOUNDS_EPS || n.point[1] > bounds.h + BOUNDS_EPS) {
        nodeIssues.push({ code: 'node_out_of_bounds', id: n.id, sheet: sh, point: n.point, bounds });
      }
    } else if (!isPoint(n.point)) {
      nodeIssues.push({ code: 'node_bad_point', id: n.id, sheet: sh, point: n.point });
    }
    if (n.building !== undefined && n.building !== null && String(n.building).trim() !== '') {
      const sb = buildingOfSheet(model, sh);
      const own = Number(n.building);
      if (Number.isFinite(own) && sb != null && own !== sb) {
        nodeIssuesWarn.push({ code: 'node_building_mismatch', id: n.id, sheet: sh, nodeBuilding: own, sheetBuilding: sb });
      }
    }
    if (n.uncertain === true) {
      nodeIssuesWarn.push({ code: 'uncertain_node', id: n.id, sheet: sh, kind: n.kind });
    }
  }

  const adjRecs = (id) => adj.get(id) || [];
  const gukNodes = gukNodesOf(model);
  const stairs = gukNodes.filter((n) => n.kind === 'stairs');
  const lifts = gukNodes.filter((n) => n.kind === 'lift');
  const stairLandingsWithoutFloorAccess = stairs.filter((n) => {
    const recs = adjRecs(n.id);
    const v = recs.filter((r) => r.edge.kind === 'stairs' || r.edge.kind === 'lift');
    return v.length > 0 && recs.length === v.length;
  }).map((n) => n.id).sort();
  const stairNoVertical = stairs.filter((n) => !adjRecs(n.id).some((r) => r.edge.kind === 'stairs' || r.edge.kind === 'lift')).map((n) => ({
    id: n.id, sheet: sheetOf(n), degree: adjRecs(n.id).length, isolated: adjRecs(n.id).length === 0,
  }));
  const liftNoVertical = lifts.filter((n) => !adjRecs(n.id).some((r) => r.edge.kind === 'lift')).map((n) => ({
    id: n.id, sheet: sheetOf(n), degree: adjRecs(n.id).length, isolated: adjRecs(n.id).length === 0,
  }));

  const byKind = {};
  for (const e of edgesOut) {
    if (!byKind[e.kind]) byKind[e.kind] = { total: 0, ok: 0, warn: 0, error: 0 };
    byKind[e.kind].total++;
    byKind[e.kind][e.status]++;
  }
  const seamGaps = edgesOut.filter((e) => e.kind === 'seam' && e.metrics.seamGap != null)
    .map((e) => ({ edge: `${e.a}—${e.b}`, gap: e.metrics.seamGap, level: e.metrics.level }))
    .sort((x, y) => y.gap - x.gap);
  const verticalTextStats = {
    parsed: edgesOut.filter((e) => (e.kind === 'stairs' || e.kind === 'lift') && e.metrics.textFloors).length,
    unparsed: edgesOut.filter((e) => (e.kind === 'stairs' || e.kind === 'lift') && !e.metrics.textFloors).length,
    mismatch: edgesOut.filter((e) => (e.kind === 'stairs' || e.kind === 'lift') && e.errors.some((x) => /vertical_(text|back)_floor_mismatch/.test(x.code))).length,
  };
  // Явная сводка проверки антресольных пар «этаж N ↔ антресоль этого же N»: валидные, повреждённые подписи.
  const mezzStairsEdges = edgesOut.filter((e) => e.metrics && e.metrics.mezzanineStairs);
  const verticalMezzanineStairs = {
    total: mezzStairsEdges.length,
    valid: mezzStairsEdges.filter((e) => e.metrics.mezzanineStairs.valid).length,
    invalid: mezzStairsEdges.filter((e) => !e.metrics.mezzanineStairs.valid).length,
    edges: mezzStairsEdges.map((e) => {
      const m = e.metrics.mezzanineStairs;
      return {
        edge: `${e.a}—${e.b}`,
        a: e.a,
        b: e.b,
        status: e.status,
        floor: m.floor,
        altSheet: m.altSheet,
        altSide: m.altSide,
        valid: m.valid,
        textOk: m.text.ok,
        textDirection: m.text.direction,
        textExpected: m.text.expected,
        backOk: m.back.ok,
        backDirection: m.back.direction,
        backExpected: m.back.expected,
        errors: e.errors.map((x) => x.code),
      };
    }),
  };

  return {
    summary: {
      scope: 'edges with at least one GUK-sheet endpoint',
      edgesChecked: edgesOut.length,
      edgesOk: edgesOut.filter((e) => e.status === 'ok').length,
      edgesWarn: edgesOut.filter((e) => e.status === 'warn').length,
      edgesError: edgesOut.filter((e) => e.status === 'error').length,
      byKind,
      nodesChecked,
      nodeErrors: nodeIssues.length,
      nodeWarnings: nodeIssuesWarn.length,
      seamCount: seamGaps.length,
      seamMaxGap: seamGaps.length ? seamGaps[0].gap : 0,
      seamResiduals: seamGaps,
      verticalTextStats,
      verticalMezzanineStairs,
      stairLandingsWithoutFloorAccess,
      stairNoVertical,
      liftNoVertical,
      errorCount: defects.length,
      warningCount: warningsAll.length,
    },
    edges: edgesOut,
    joints: {
      nodesChecked,
      nodeIssues,
      nodeWarnings: nodeIssuesWarn,
      stairLandingsWithoutFloorAccess,
      stairNoVertical,
      liftNoVertical,
    },
    defects,
    warnings: warningsAll,
  };
}

/* -------------------------------------------------------------------------- */
/* Связность всех пар доступных дверей/лестниц                                 */
/* -------------------------------------------------------------------------- */

function endpointTagInfo(model, endpointIds, variantMap) {
  // variantMap: { noGap: {comp, allowed}, withGap: {comp, allowed} } — для транзитных узлов.
  const byId = model.index.byId;
  const adj = makeAdjacency(model);
  const tagsNoGap = new Map();
  const tagsWithGap = new Map();
  const directNoGap = new Map();
  const directGap = new Map();
  const endpointSet = new Set(endpointIds);
  for (const id of endpointIds) {
    directNoGap.set(id, new Set());
    directGap.set(id, new Set());
  }
  for (const id of endpointIds) {
    const node = byId.get(id);
    const recs = adj.get(id) || [];
    for (const variantName of ['noGap', 'withGap']) {
      const compMap = variantName === 'noGap' ? variantMap.noGap.comp : variantMap.withGap.comp;
      const tags = new Set();
      if (compMap.has(id)) tags.add(compMap.get(id));
      for (const r of recs) {
        if (variantName === 'noGap' && r.edge.kind === 'gap') continue;
        if (compMap.has(r.to)) tags.add(compMap.get(r.to));
        if (endpointSet.has(r.to)) {
          if (r.edge.kind === 'gap') {
            if (variantName === 'withGap') directGap.get(id).add(r.to);
          } else {
            directNoGap.get(id).add(r.to);
            if (variantName === 'withGap') directGap.get(id).add(r.to);
          }
        }
      }
      if (variantName === 'noGap') tagsNoGap.set(id, tags);
      else tagsWithGap.set(id, tags);
    }
  }
  function intersects(a, b) {
    for (const x of a) if (b.has(x)) return true;
    return false;
  }
  function connectedNoGap(a, b) {
    return directNoGap.get(a).has(b) || intersects(tagsNoGap.get(a), tagsNoGap.get(b));
  }
  function connectedWithGap(a, b) {
    if (connectedNoGap(a, b)) return true;
    if (directGap.get(a).has(b)) return true;
    return intersects(tagsWithGap.get(a), tagsWithGap.get(b));
  }
  return { tagsNoGap, tagsWithGap, directNoGap, directGap, connectedNoGap, connectedWithGap };
}

function computePairStats(list, tagInfo, byId, model) {
  const total = list.length * (list.length - 1) / 2;
  let noGap = 0;
  let gapOnly = 0;
  let disconnected = 0;
  const perNode = new Map(list.map((id) => [id, {
    disconnected: 0, gapOnly: 0, sampleDisconnected: [], sampleGapOnly: [],
  }]));
  const disconnectedGroups = new Map();
  const keyOf = (id) => {
    const node = byId.get(id);
    const kind = node.kind;
    const comp = model._cl ? model._cl.labels.get(model._cl.fc.comp.get(id)) : '?';
    return `${kind}:${comp}`;
  };
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i];
      const b = list[j];
      const okNoGap = tagInfo.connectedNoGap(a, b);
      if (okNoGap) {
        noGap++;
        continue;
      }
      const okGap = tagInfo.connectedWithGap(a, b);
      if (okGap) {
        gapOnly++;
        const pa = perNode.get(a);
        const pb = perNode.get(b);
        pa.gapOnly++;
        pb.gapOnly++;
        if (pa.sampleGapOnly.length < 8) pa.sampleGapOnly.push(b);
        if (pb.sampleGapOnly.length < 8) pb.sampleGapOnly.push(a);
      } else {
        disconnected++;
        const pa = perNode.get(a);
        const pb = perNode.get(b);
        pa.disconnected++;
        pb.disconnected++;
        if (pa.sampleDisconnected.length < 8) pa.sampleDisconnected.push(b);
        if (pb.sampleDisconnected.length < 8) pb.sampleDisconnected.push(a);
        const ga = keyOf(a);
        const gb = keyOf(b);
        const gk = ga <= gb ? `${ga} ↔ ${gb}` : `${gb} ↔ ${ga}`;
        disconnectedGroups.set(gk, (disconnectedGroups.get(gk) || 0) + 1);
      }
    }
  }
  const problemNodes = [];
  for (const [id, st] of perNode.entries()) {
    const tagsNoGap = tagInfo.tagsNoGap.get(id) || new Set();
    // Проблемные узлы: отсоединённые (disconnected>0) либо собственно gap-only узлы
    // (у основной компоненты gapOnlyPeers — это лишь пары с gap-комнатами, их не раздуваем).
    if (st.disconnected === 0 && !(st.gapOnly > 0 && tagsNoGap.size === 0)) continue;
    const node = byId.get(id);
    problemNodes.push({
      id,
      kind: node.kind,
      sheet: sheetOf(node),
      building: buildingOfNode(model, node),
      degree: (model.index.adj.get(id) || []).length,
      disconnectedPeers: st.disconnected,
      gapOnlyPeers: st.gapOnly,
      tagsNoGap: [...(tagInfo.tagsNoGap.get(id) || [])].sort((x, y) => x - y),
      tagsWithGap: [...(tagInfo.tagsWithGap.get(id) || [])].sort((x, y) => x - y),
      sampleDisconnected: st.sampleDisconnected,
      sampleGapOnly: st.sampleGapOnly,
    });
  }
  problemNodes.sort((a, b) => (b.disconnectedPeers - a.disconnectedPeers) || a.id.localeCompare(b.id));
  return {
    endpoints: list.length,
    totalPairs: total,
    connectedNoGapPairs: noGap,
    gapOnlyPairs: gapOnly,
    disconnectedPairs: disconnected,
    disconnectedGroups: [...disconnectedGroups.entries()].sort((a, b) => b[1] - a[1]).map(([pair, count]) => ({ pair, count })),
    problemNodes,
  };
}

export function analyzeConnectivity(model) {
  const byId = model.index.byId;
  const cl = componentLabels(model);
  model._cl = cl; // для computePairStats (не сериализуется)
  const gukNodes = gukNodesOf(model);
  const doors = sortedById(gukNodes.filter((n) => n.kind === 'room' && n.access === 'door')).map((n) => n.id);
  const stairs = sortedById(gukNodes.filter((n) => n.kind === 'stairs')).map((n) => n.id);
  const lifts = sortedById(gukNodes.filter((n) => n.kind === 'lift')).map((n) => n.id);
  const doorsAndStairs = normalizeIdList([...doors, ...stairs]);
  const all = normalizeIdList([...doors, ...stairs, ...lifts]);

  const vNoGap = transitComponents(model, 'noGap');
  const vWithGap = transitComponents(model, 'withGap');
  const variantMap = { noGap: vNoGap, withGap: vWithGap };

  // Главная транзитная компонента (по числу узлов).
  const compSizes = new Map();
  for (const cid of vNoGap.comp.values()) compSizes.set(cid, (compSizes.get(cid) || 0) + 1);
  let mainTransitComp = null;
  let mainTransitSize = -1;
  for (const [cid, sz] of compSizes.entries()) {
    if (sz > mainTransitSize || (sz === mainTransitSize && (mainTransitComp == null || cid < mainTransitComp))) {
      mainTransitSize = sz;
      mainTransitComp = cid;
    }
  }
  // Узел-представитель главной транзитной компоненты (для справки).
  let mainTransitSample = null;
  for (const [id, cid] of vNoGap.comp.entries()) {
    if (cid === mainTransitComp && (mainTransitSample == null || id.localeCompare(mainTransitSample) < 0)) mainTransitSample = id;
  }

  const res = {};
  for (const [label, list] of [['doors', doors], ['stairs', stairs], ['lifts', lifts], ['doorsAndStairs', doorsAndStairs], ['all', all]]) {
    const tagInfo = endpointTagInfo(model, list, variantMap);
    const stats = computePairStats(list, tagInfo, byId, model);
    // Классификация каждого узла относительно главной транзитной компоненты.
    const classified = list.map((id) => {
      const node = byId.get(id);
      const tags = tagInfo.tagsNoGap.get(id) || new Set();
      const tagsG = tagInfo.tagsWithGap.get(id) || new Set();
      const inMainNoGap = tags.has(mainTransitComp);
      const inMainWithGap = tagsG.has(mainTransitComp);
      return {
        id,
        kind: node.kind,
        sheet: sheetOf(node),
        building: buildingOfNode(model, node),
        degree: (model.index.adj.get(id) || []).length,
        fullComponent: cl.labels.get(cl.fc.comp.get(id)) || 'detached',
        inMainTransitNoGap: inMainNoGap,
        inMainTransitWithGap: inMainWithGap,
        transitStatus: inMainNoGap ? 'main-no-gap' : (inMainWithGap ? 'gap-only' : 'disconnected'),
        tagsNoGap: [...tags].sort((a, b) => a - b),
        tagsWithGap: [...tagsG].sort((a, b) => a - b),
      };
    });
    res[label] = {
      stats,
      nodes: classified,
      summary: {
        endpoints: list.length,
        mainNoGap: classified.filter((n) => n.transitStatus === 'main-no-gap').length,
        gapOnly: classified.filter((n) => n.transitStatus === 'gap-only').length,
        disconnected: classified.filter((n) => n.transitStatus === 'disconnected').length,
        disconnectedIds: classified.filter((n) => n.transitStatus === 'disconnected').map((n) => n.id),
        gapOnlyIds: classified.filter((n) => n.transitStatus === 'gap-only').map((n) => n.id),
      },
    };
  }
  delete model._cl;

  const fullFragments = cl.ordered.slice(1).filter(([, nodes]) => nodes.length > 1).map(([, nodes], idx) => ({
    label: `fragment-${idx + 1}`,
    gukNodeCount: nodes.length,
    kinds: nodes.reduce((acc, n) => { acc[n.kind] = (acc[n.kind] || 0) + 1; return acc; }, {}),
    sheets: normalizeIdList(nodes.map((n) => sheetOf(n))),
    nodes: nodes.map((n) => n.id).sort(),
    endpoints: nodes.filter((n) => (n.kind === 'room' && n.access === 'door') || n.kind === 'stairs' || n.kind === 'lift').map((n) => n.id).sort(),
  }));

  return {
    definition: {
      doors: 'узлы ГУК kind=room access=door (не uncertain/floorOnly)',
      stairs: 'узлы ГУК kind=stairs',
      lifts: 'узлы ГУК kind=lift',
      transit: 'внутри index.insideIds; транзит через room/plan запрещён; gap-рёбра учитываются отдельно',
      allPairs: 'каждая неупорядоченная пара различных узлов набора; статус: connectedNoGap / gapOnly / disconnected',
    },
    mainTransitComponent: { id: mainTransitComp, size: mainTransitSize, sampleNode: mainTransitSample },
    transitComponents: { noGap: vNoGap.count, withGap: vWithGap.count },
    fullFragments,
    ...res,
  };
}

/* -------------------------------------------------------------------------- */
/* Детерминированная матрица planJourney                                       */
/* -------------------------------------------------------------------------- */

function reachableTransitInfo(model) {
  const vNoGap = transitComponents(model, 'noGap');
  const sizes = new Map();
  for (const cid of vNoGap.comp.values()) sizes.set(cid, (sizes.get(cid) || 0) + 1);
  let mainCid = null;
  let best = -1;
  for (const [cid, sz] of sizes.entries()) {
    if (sz > best || (sz === best && (mainCid == null || cid < mainCid))) {
      best = sz;
      mainCid = cid;
    }
  }
  return { vNoGap, mainCid };
}

export function selectMatrixPoints(model) {
  const byId = model.index.byId;
  const adj = makeAdjacency(model);
  const degOf = (id) => (adj.get(id) || []).length;
  const gukNodes = gukNodesOf(model);
  const doorNodes = gukNodes.filter((n) => n.kind === 'room' && n.access === 'door' && degOf(n.id) > 0);
  const stairNodes = gukNodes.filter((n) => n.kind === 'stairs' && degOf(n.id) > 0);
  const sheets = normalizeIdList([...doorNodes, ...stairNodes].map((n) => sheetOf(n))).map(Number);

  function extremes(nodes) {
    if (!nodes.length) return [];
    const pick = (cmp) => [...nodes].sort(cmp)[0];
    const cands = [
      pick((a, b) => (a.point[0] - b.point[0]) || (a.point[1] - b.point[1]) || a.id.localeCompare(b.id)),
      pick((a, b) => (b.point[0] - a.point[0]) || (a.point[1] - b.point[1]) || a.id.localeCompare(b.id)),
      pick((a, b) => (a.point[1] - b.point[1]) || (a.point[0] - b.point[0]) || a.id.localeCompare(b.id)),
      pick((a, b) => (b.point[1] - a.point[1]) || (a.point[0] - b.point[0]) || a.id.localeCompare(b.id)),
    ];
    const map = new Map();
    for (const n of cands) map.set(n.id, n);
    return [...map.values()].sort((a, b) => a.id.localeCompare(b.id));
  }

  const { vNoGap, mainCid } = reachableTransitInfo(model);
  const perSheet = new Map();
  for (const sheet of sheets) {
    const doors = doorNodes.filter((n) => sheetOf(n) === sheet);
    const stairs = stairNodes.filter((n) => sheetOf(n) === sheet);
    const exD = extremes(doors);
    const exS = extremes(stairs);
    const allEx = new Map();
    for (const n of [...exD, ...exS]) allEx.set(n.id, n);
    const all = [...allEx.values()].sort((a, b) => a.id.localeCompare(b.id));
    const repPool = all.length ? all : [...doors, ...stairs].sort((a, b) => a.id.localeCompare(b.id));
    // Представитель листа для межэтажных пар — крайний узел из главной транзитной компоненты
    // (отсоединённые фрагменты проверяются внутрилистовыми парами и разделом связности).
    const repMain = repPool.filter((n) => vNoGap.comp.get(n.id) === mainCid);
    const repFrom = repMain.length ? repMain : repPool;
    const rep = repFrom.length
      ? [...repFrom].sort((a, b) => (a.point[0] - b.point[0]) || (a.point[1] - b.point[1]) || a.id.localeCompare(b.id))[0]
      : null;
    perSheet.set(sheet, {
      sheet,
      doors: doors.map((n) => n.id).sort(),
      stairs: stairs.map((n) => n.id).sort(),
      doorExtremes: exD.map((n) => ({ id: n.id, label: n.label || '', point: n.point })),
      stairExtremes: exS.map((n) => ({ id: n.id, label: n.label || '', point: n.point })),
      extremes: all.map((n) => n.id),
      rep: rep ? { id: rep.id, kind: rep.kind, label: rep.label || '', point: rep.point } : null,
    });
  }

  const reachableStairs = stairNodes.filter((n) => vNoGap.comp.get(n.id) === mainCid).map((n) => n.id).sort();
  const unreachableStairs = stairNodes.filter((n) => vNoGap.comp.get(n.id) !== mainCid).map((n) => n.id).sort();

  // Основная компонента полного графа: нужна как запасной выбор точки этажа для листа, где в транзитной
  // компоненте нет ничего, кроме самой лестницы (антресоль 124: единственная подтверждённая дверь 101.а2ю —
  // терминальная комната и в транзитный граф не входит; без этого s:124:end оставалась без точки этажа).
  const fc = fullComponents(model);
  const fullGukSizes = new Map();
  for (const n of gukNodes) {
    const cid = fc.comp.get(n.id);
    if (cid != null) fullGukSizes.set(cid, (fullGukSizes.get(cid) || 0) + 1);
  }
  let mainFullCid = null;
  let bestFull = -1;
  for (const [cid, sz] of fullGukSizes) {
    if (sz > bestFull || (sz === bestFull && (mainFullCid == null || cid < mainFullCid))) {
      bestFull = sz;
      mainFullCid = cid;
    }
  }
  const floorPointBySheet = new Map();
  for (const sheet of sheets) {
    const onSheet = gukNodes.filter((n) => sheetOf(n) === sheet && degOf(n.id) > 0);
    const inMain = onSheet.filter((n) => vNoGap.comp.get(n.id) === mainCid);
    const doorCands = inMain.filter((n) => n.kind === 'room' && n.access === 'door').sort((a, b) => a.id.localeCompare(b.id));
    const transitCands = inMain.filter((n) => n.kind !== 'room' && n.kind !== 'poi' && n.kind !== 'stairs')
      .sort((a, b) => a.id.localeCompare(b.id));
    const other = inMain.filter((n) => n.kind === 'stairs' || n.kind === 'poi').sort((a, b) => a.id.localeCompare(b.id));
    let pick = doorCands[0] || transitCands[0] || other[0] || null;
    if (!pick || pick.kind === 'stairs') {
      // Точка этажа не должна совпадать с самой лестницей: для такого листа берём подтверждённую дверь
      // (терминальную комнату) с того же листа из основной компоненты полного графа.
      const doorFallback = onSheet
        .filter((n) => n.kind === 'room' && n.access === 'door' && fc.comp.get(n.id) === mainFullCid)
        .sort((a, b) => a.id.localeCompare(b.id));
      if (doorFallback.length) pick = doorFallback[0];
    }
    floorPointBySheet.set(sheet, pick ? { id: pick.id, kind: pick.kind, label: pick.label || '', point: pick.point, sheet } : null);
  }

  return {
    sheets: [...perSheet.values()],
    sheetMap: perSheet,
    reachableStairs,
    unreachableStairs,
    floorPointBySheet,
    mainTransitCid: mainCid,
  };
}

export function buildRouteMatrix(model) {
  const sel = selectMatrixPoints(model);
  const specsByKey = new Map();
  const add = (from, to, tag, note = '') => {
    if (!from || !to || from === to) return;
    const key = `${from}->${to}`;
    if (!specsByKey.has(key)) {
      specsByKey.set(key, { id: key, from, to, tags: [], notes: [] });
    }
    const rec = specsByKey.get(key);
    if (!rec.tags.includes(tag)) rec.tags.push(tag);
    if (note) rec.notes.push(note);
  };
  const tagOrder = new Map([
    ['special-319-511yu', 0],
    ['between-sheets', 1],
    ['within-sheet-extremes', 2],
    ['stair-floor-point', 3],
  ]);

  // 1. Между листами: все упорядоченные пары представителей листов (в обе стороны).
  const reps = sel.sheets.filter((s) => s.rep).map((s) => ({ sheet: s.sheet, id: s.rep.id }));
  for (const a of reps) {
    for (const b of reps) {
      if (a.sheet === b.sheet) continue;
      add(a.id, b.id, 'between-sheets', `лист ${a.sheet} → лист ${b.sheet}`);
    }
  }

  // 2. Внутри листа: все пары крайних дверей/лестниц в обе стороны.
  for (const s of sel.sheets) {
    const ex = s.extremes;
    for (let i = 0; i < ex.length; i++) {
      for (let j = i + 1; j < ex.length; j++) {
        add(ex[i], ex[j], 'within-sheet-extremes', `лист ${s.sheet}`);
        add(ex[j], ex[i], 'within-sheet-extremes', `лист ${s.sheet}`);
      }
    }
  }

  // 3. Все достижимые лестницы ↔ детерминированная точка на их этаже (в обе стороны).
  for (const stairId of sel.reachableStairs) {
    const node = model.index.byId.get(stairId);
    const sheet = sheetOf(node);
    const pt = sel.floorPointBySheet.get(sheet);
    if (!pt || pt.id === stairId) continue;
    add(stairId, pt.id, 'stair-floor-point', `лист ${sheet}: ${stairId} ↔ ${pt.id}`);
    add(pt.id, stairId, 'stair-floor-point', `лист ${sheet}: ${pt.id} ↔ ${stairId}`);
  }

  // 4. Специальная пара 319 ↔ 511ю (в обе стороны).
  if (model.index.byId.has('p:111:319') && model.index.byId.has('p:122:511ю')) {
    add('p:111:319', 'p:122:511ю', 'special-319-511yu');
    add('p:122:511ю', 'p:111:319', 'special-319-511yu');
  }

  const specs = [...specsByKey.values()].sort((a, b) => {
    const ta = Math.min(...a.tags.map((t) => tagOrder.get(t) ?? 99));
    const tb = Math.min(...b.tags.map((t) => tagOrder.get(t) ?? 99));
    return (ta - tb) || a.from.localeCompare(b.from) || a.to.localeCompare(b.to);
  });
  return { specs, selection: sel };
}

export function analyzeRouteMatrix(model, matrix = null) {
  const m = matrix || buildRouteMatrix(model);
  const rows = [];
  const failures = [];
  const noneList = [];
  const sameForDistinctList = [];
  const fallbackList = [];
  const partialGapList = [];
  const partialOtherList = [];
  const errorsByCode = {};
  const statusByTag = {};
  const totalsByTag = {};
  let routesOk = 0;
  let routesPartial = 0;
  let routesNone = 0;
  let routesSame = 0;
  let auditOkCount = 0;
  let auditErrorCount = 0;
  let routeMethod = 'planJourney';

  for (const spec of m.specs) {
    const { route, audit, summary } = runRoute(model, spec.from, spec.to, { requireTarget: false });
    const tagCounts = {};
    for (const tag of spec.tags) {
      if (!totalsByTag[tag]) totalsByTag[tag] = { routes: 0, ok: 0, partial: 0, none: 0, same: 0, auditOk: 0, auditErrors: 0 };
      if (!statusByTag[tag]) statusByTag[tag] = {};
    }
    if (route.status === 'ok') routesOk++;
    else if (route.status === 'partial') routesPartial++;
    else if (route.status === 'none') routesNone++;
    else if (route.status === 'same') routesSame++;
    if (audit.ok) auditOkCount++; else auditErrorCount++;
    for (const tag of spec.tags) {
      totalsByTag[tag].routes++;
      totalsByTag[tag][route.status] = (totalsByTag[tag][route.status] || 0) + 1;
      if (audit.ok) totalsByTag[tag].auditOk++; else totalsByTag[tag].auditErrors++;
      statusByTag[tag][route.status] = (statusByTag[tag][route.status] || 0) + 1;
    }
    for (const err of audit.errors) {
      errorsByCode[err.code] = (errorsByCode[err.code] || 0) + 1;
    }
    const row = {
      from: spec.from,
      to: spec.to,
      tags: spec.tags,
      notes: spec.notes,
      status: route.status,
      firstFrom: summary.firstFrom,
      lastTo: summary.lastTo,
      stepCount: summary.stepCount,
      kinds: summary.kinds,
      auditOk: audit.ok,
      auditErrorCodes: audit.errors.map((e) => e.code),
      warningCodes: audit.warnings.map((e) => e.code),
      metrics: summary.metrics,
    };
    rows.push(row);
    if (!audit.ok) {
      failures.push({
        from: spec.from,
        to: spec.to,
        tags: spec.tags,
        status: route.status,
        message: route.message,
        errors: audit.errors,
        steps: route.steps,
      });
    }
    if (route.status === 'none') {
      noneList.push({ from: spec.from, to: spec.to, tags: spec.tags, message: route.message });
    }
    if (route.status === 'same' && spec.from !== spec.to) {
      sameForDistinctList.push({
        from: spec.from,
        to: spec.to,
        tags: spec.tags,
        message: route.message,
        firstFrom: summary.firstFrom,
        lastTo: summary.lastTo,
      });
    }
    if (route.status === 'partial') {
      if (audit.metrics.landingFallback || (summary.lastTo !== spec.to || summary.firstFrom !== spec.from)) {
        fallbackList.push({
          from: spec.from,
          to: spec.to,
          tags: spec.tags,
          firstFrom: summary.firstFrom,
          lastTo: summary.lastTo,
          gapCount: audit.metrics.gapCount,
          guideCount: audit.metrics.guideCount,
          message: route.message,
        });
      } else if (audit.metrics.gapCount > 0) {
        partialGapList.push({ from: spec.from, to: spec.to, tags: spec.tags, gapCount: audit.metrics.gapCount, message: route.message });
      } else {
        partialOtherList.push({ from: spec.from, to: spec.to, tags: spec.tags, message: route.message });
      }
    }
  }

  return {
    routeMethod,
    matrix: {
      totalRoutes: m.specs.length,
      byTag: totalsByTag,
      selection: {
        sheetsWithEndpoints: m.selection.sheets.map((s) => s.sheet),
        sheetReps: Object.fromEntries(m.selection.sheets.filter((s) => s.rep).map((s) => [s.sheet, s.rep])),
        extremesBySheet: Object.fromEntries(m.selection.sheets.map((s) => [s.sheet, { doors: s.doorExtremes, stairs: s.stairExtremes }])),
        reachableStairs: m.selection.reachableStairs,
        unreachableStairs: m.selection.unreachableStairs,
        floorPointBySheet: Object.fromEntries([...m.selection.floorPointBySheet.entries()].map(([sh, p]) => [sh, p])),
        counts: {
          sheets: m.selection.sheets.length,
          betweenSheetRepsOrdered: m.specs.filter((s) => s.tags.includes('between-sheets')).length,
          withinSheetExtremeRoutes: m.specs.filter((s) => s.tags.includes('within-sheet-extremes')).length,
          stairFloorPointRoutes: m.specs.filter((s) => s.tags.includes('stair-floor-point')).length,
          specialRoutes: m.specs.filter((s) => s.tags.includes('special-319-511yu')).length,
        },
      },
    },
    totals: {
      routes: m.specs.length,
      ok: routesOk,
      partial: routesPartial,
      none: routesNone,
      same: routesSame,
      auditOk: auditOkCount,
      auditErrors: auditErrorCount,
      routesWithErrors: failures.length,
      errorsByCode,
    },
    issues: {
      none: noneList,
      sameForDistinct: sameForDistinctList,
      fallback: fallbackList,
      partialGap: partialGapList,
      partialOther: partialOtherList,
    },
    failures,
    rows,
  };
}

/* -------------------------------------------------------------------------- */
/* Ключевые проверки: 319↔511ю, лестница В (3↔4↔5 и новая 2↔3)                */
/* -------------------------------------------------------------------------- */

export const SPEC_511YU = {
  sheet: 122,
  fromSheet: 111,
  roomId: 'p:122:511ю',
  fromId: 'p:111:319',
  // FR: от порога 319 на [2414,559] к уточнённому порогу 511ю на [2400,2603]
  // через [2400,2700] и лестницу В на пятом этаже (s:122:bar, ≈[2270,2700]).
  fromDoorLocal: [2414, 559],
  doorLocal: [2400, 2603],
  tamburLocal: [2400, 2700],
  stairId: 's:122:bar',
  stairLocal: [2270, 2700],
  // Уточнённые пороги/тамбур — точные координаты (допуск 5 px листа);
  // приблизительная оценка площадки лестницы В — прежний допуск 45 px (не ослаблен).
  thresholdToleranceLocalPx: 5,
  stairApproxToleranceLocalPx: 45,
};

function geometryOnLevel(route, level) {
  const points = [];
  const polylines = [];
  for (const st of route.steps || []) {
    if (st.level !== level) continue;
    if (Array.isArray(st.points) && st.points.length) {
      for (const p of st.points) if (isPoint(p)) points.push(p);
      if (GEOMETRIC_KINDS.has(st.kind)) polylines.push(st.points);
    }
  }
  return { points, polylines };
}

function minDistanceRouteGeometry(route, level, target) {
  const { points, polylines } = geometryOnLevel(route, level);
  let best = Infinity;
  for (const p of points) {
    const d = dist(p, target);
    if (d < best) best = d;
  }
  for (const pl of polylines) {
    const d = distPointToPolyline(target, pl);
    if (d < best) best = d;
  }
  return { distance: best, hasGeometry: points.length > 0 || polylines.length > 0 };
}

function routeReferencesNode(route, id) {
  return (route.steps || []).some((st) => st.from === id || st.to === id);
}

function nearestDoorCandidateInfo(model, node, targetDisplay, scale, toleranceLocalPx) {
  const cands = node ? doorCandidatesForNode(model, node) : [];
  let nearest = null;
  for (const c of cands) {
    if (c.level !== targetDisplay.level) continue;
    const d = dist(c.point, targetDisplay.point);
    if (!nearest || d < nearest.distanceDisplay) {
      nearest = {
        source: c.source,
        point: c.point,
        level: c.level,
        distanceDisplay: round2(d),
        distanceLocalPx: round2(d / scale),
      };
    }
  }
  return {
    doorCandidates: cands.map((c) => ({ source: c.source, level: c.level, point: c.point })),
    nearestDoorCandidate: nearest,
    matchesExpected: !!(nearest && nearest.distanceLocalPx <= toleranceLocalPx),
  };
}

export function analyzeKeyRoutes(model) {
  const byId = model.index.byId;
  const compositeScale = (sheet) => (
    model.index.composites instanceof Map && model.index.composites.get(sheet)
      ? model.index.composites.get(sheet).scale : 1
  );
  const scale122 = compositeScale(SPEC_511YU.sheet);
  const scale111 = compositeScale(SPEC_511YU.fromSheet);
  const thresholdTol = SPEC_511YU.thresholdToleranceLocalPx;
  const stairTol = SPEC_511YU.stairApproxToleranceLocalPx;
  const tolDisplay = thresholdTol * scale122;
  const fromTolDisplay = thresholdTol * scale111;
  const stairTolDisplay = stairTol * scale122;
  const doorTargetDisplay = sheetPointToDisplay(model, SPEC_511YU.sheet, SPEC_511YU.doorLocal);
  const tamburTargetDisplay = sheetPointToDisplay(model, SPEC_511YU.sheet, SPEC_511YU.tamburLocal);
  const stairTargetDisplay = sheetPointToDisplay(model, SPEC_511YU.sheet, SPEC_511YU.stairLocal);
  const fromTargetDisplay = sheetPointToDisplay(model, SPEC_511YU.fromSheet, SPEC_511YU.fromDoorLocal);

  const room = byId.get(SPEC_511YU.roomId) || null;
  const roomDoor = nearestDoorCandidateInfo(model, room, doorTargetDisplay, scale122, thresholdTol);
  const roomInfo = {
    id: SPEC_511YU.roomId,
    exists: !!room,
    kind: room ? room.kind : null,
    access: room ? room.access || null : null,
    degree: room ? (model.index.adj.get(room.id) || []).length : 0,
    point: room ? room.point : null,
    doorCandidates: roomDoor.doorCandidates,
    nearestDoorCandidate: roomDoor.nearestDoorCandidate,
    doorMatchesExpected: roomDoor.matchesExpected,
    expectedLocal: SPEC_511YU.doorLocal,
    toleranceLocalPx: thresholdTol,
  };

  const fromRoomNode = byId.get(SPEC_511YU.fromId) || null;
  const fromDoor = nearestDoorCandidateInfo(model, fromRoomNode, fromTargetDisplay, scale111, thresholdTol);
  const fromRoomInfo = {
    id: SPEC_511YU.fromId,
    exists: !!fromRoomNode,
    kind: fromRoomNode ? fromRoomNode.kind : null,
    access: fromRoomNode ? fromRoomNode.access || null : null,
    degree: fromRoomNode ? (model.index.adj.get(fromRoomNode.id) || []).length : 0,
    point: fromRoomNode ? fromRoomNode.point : null,
    doorCandidates: fromDoor.doorCandidates,
    nearestDoorCandidate: fromDoor.nearestDoorCandidate,
    matchesExpected: fromDoor.matchesExpected,
    expectedLocal: SPEC_511YU.fromDoorLocal,
    toleranceLocalPx: thresholdTol,
  };

  const stairNode = byId.get(SPEC_511YU.stairId) || null;
  const stairInfo = {
    id: SPEC_511YU.stairId,
    exists: !!stairNode,
    kind: stairNode ? stairNode.kind : null,
    sheet: stairNode ? sheetOf(stairNode) : null,
    point: stairNode ? stairNode.point : null,
    expectedLocal: SPEC_511YU.stairLocal,
    toleranceLocalPx: stairTol,
    note: 'Ожидаемая геометрия линии у лестницы В на листе 122: проходит в пределах прежнего допуска от ≈[2270,2700].',
  };

  const dirs = [
    { name: 'forward', from: SPEC_511YU.fromId, to: SPEC_511YU.roomId },
    { name: 'reverse', from: SPEC_511YU.roomId, to: SPEC_511YU.fromId },
  ];
  const routes = {};
  for (const dir of dirs) {
    const { route, audit, summary } = runRoute(model, dir.from, dir.to, { requireTarget: true });
    const level = doorTargetDisplay.level;
    const fromLevel = fromTargetDisplay.level;
    const doorGeom = minDistanceRouteGeometry(route, level, doorTargetDisplay.point);
    const tamburGeom = minDistanceRouteGeometry(route, level, tamburTargetDisplay.point);
    const stairGeom = minDistanceRouteGeometry(route, level, stairTargetDisplay.point);
    const fromGeom = minDistanceRouteGeometry(route, fromLevel, fromTargetDisplay.point);
    const geometricSteps = (route.steps || []).filter((s) => GEOMETRIC_KINDS.has(s.kind));
    const firstGeom = geometricSteps[0] || null;
    const lastGeom = geometricSteps[geometricSteps.length - 1] || null;
    const doorEndpointPoint = dir.name === 'forward'
      ? (lastGeom && lastGeom.points[lastGeom.points.length - 1]) || null
      : (firstGeom && firstGeom.points[0]) || null;
    const fromEndpointPoint = dir.name === 'forward'
      ? (firstGeom && firstGeom.points[0]) || null
      : (lastGeom && lastGeom.points[lastGeom.points.length - 1]) || null;
    const doorEndpointDistanceDisplay = doorEndpointPoint && isPoint(doorEndpointPoint)
      ? round2(dist(doorEndpointPoint, doorTargetDisplay.point))
      : null;
    const fromEndpointDistanceDisplay = fromEndpointPoint && isPoint(fromEndpointPoint)
      ? round2(dist(fromEndpointPoint, fromTargetDisplay.point))
      : null;
    const checks = {
      statusOk: route.status === 'ok',
      auditOk: audit.ok,
      targetReached: summary.lastTo === dir.to && summary.firstFrom === dir.from,
      fromEndpointNearExpected: fromEndpointDistanceDisplay != null && fromEndpointDistanceDisplay <= fromTolDisplay,
      fromEndpointAtRealDoor: (() => {
        if (!fromEndpointPoint || !isPoint(fromEndpointPoint)) return false;
        const m = matchCandidate(model, SPEC_511YU.fromId, fromLevel, fromEndpointPoint);
        return m.matched;
      })(),
      doorEndpointNearExpected: doorEndpointDistanceDisplay != null && doorEndpointDistanceDisplay <= tolDisplay,
      doorEndpointAtRealDoor: (() => {
        if (!doorEndpointPoint || !isPoint(doorEndpointPoint)) return false;
        const m = matchCandidate(model, SPEC_511YU.roomId, level, doorEndpointPoint);
        return m.matched;
      })(),
      tamburNearExpected: tamburGeom.hasGeometry && tamburGeom.distance <= tolDisplay,
      stairNearExpected: stairGeom.hasGeometry && stairGeom.distance <= stairTolDisplay,
      referencesStair: routeReferencesNode(route, SPEC_511YU.stairId),
      noStreetOrGate: !(route.steps || []).some((s) => s.kind === 'street' || s.kind === 'gate'),
    };
    routes[dir.name] = {
      from: dir.from,
      to: dir.to,
      route,
      audit,
      summary,
      checks,
      geometry: {
        level,
        fromLevel,
        scale: scale122,
        fromScale: scale111,
        toleranceLocalPx: thresholdTol,
        toleranceDisplayPx: round2(tolDisplay),
        fromToleranceDisplayPx: round2(fromTolDisplay),
        stairToleranceLocalPx: stairTol,
        stairToleranceDisplayPx: round2(stairTolDisplay),
        fromEndpointDistanceDisplay,
        fromEndpointDistanceLocalPx: fromEndpointDistanceDisplay == null ? null : round2(fromEndpointDistanceDisplay / scale111),
        fromPolylineDistanceLocalPx: fromGeom.hasGeometry ? round2(fromGeom.distance / scale111) : null,
        doorEndpointDistanceDisplay,
        doorEndpointDistanceLocalPx: doorEndpointDistanceDisplay == null ? null : round2(doorEndpointDistanceDisplay / scale122),
        doorPolylineDistanceLocalPx: doorGeom.hasGeometry ? round2(doorGeom.distance / scale122) : null,
        tamburDistanceLocalPx: tamburGeom.hasGeometry ? round2(tamburGeom.distance / scale122) : null,
        stairDistanceLocalPx: stairGeom.hasGeometry ? round2(stairGeom.distance / scale122) : null,
        expected: {
          fromDoor: { local: SPEC_511YU.fromDoorLocal, display: fromTargetDisplay },
          door: { local: SPEC_511YU.doorLocal, display: doorTargetDisplay },
          tambur: { local: SPEC_511YU.tamburLocal, display: tamburTargetDisplay },
          stair: { local: SPEC_511YU.stairLocal, display: stairTargetDisplay },
        },
      },
      ok: Object.values(checks).every(Boolean),
    };
  }

  // ---- Лестница В: 3↔4↔5 и новая 2↔3 ----
  const chain345Edges = [];
  for (const [a, b] of [['s:120:bar', 's:121:se'], ['s:121:se', 's:122:bar']]) {
    const found = model.index.edges.filter((e) => e.kind === 'stairs'
      && ((e.a === a && e.b === b) || (e.a === b && e.b === a)));
    chain345Edges.push({
      a, b, found: found.length > 0, count: found.length,
      edges: found.map((e) => ({ a: e.a, b: e.b, kind: e.kind, text: e.text, back: e.back, layer: layerNameOfEdge(model, e) })),
    });
  }
  const pairChecks = {};
  for (const [name, a, b] of [
    ['bar3-se4', 's:120:bar', 's:121:se'],
    ['se4-bar5', 's:121:se', 's:122:bar'],
    ['bar3-bar5', 's:120:bar', 's:122:bar'],
  ]) {
    if (!byId.has(a) || !byId.has(b)) {
      pairChecks[name] = { a, b, missing: true, ok: false };
      continue;
    }
    const fwd = runRoute(model, a, b, { requireTarget: true });
    const rev = runRoute(model, b, a, { requireTarget: true });
    pairChecks[name] = {
      a, b,
      missing: false,
      verticalPath: verticalChainPath(model, a, b, 'stairs'),
      fwd: { status: fwd.route.status, auditOk: fwd.audit.ok, summary: fwd.summary },
      rev: { status: rev.route.status, auditOk: rev.audit.ok, summary: rev.summary },
      ok: fwd.route.status === 'ok' && fwd.audit.ok && rev.route.status === 'ok' && rev.audit.ok,
    };
  }
  // Цепочка лестницы В в инвентаре (2↔3↔4↔5 после появления 183↔120:bar).
  const vAdj = new Map();
  for (const e of model.index.edges) {
    if (e.kind !== 'stairs') continue;
    if (!byId.has(e.a) || !byId.has(e.b)) continue;
    if (!vAdj.has(e.a)) vAdj.set(e.a, []);
    if (!vAdj.has(e.b)) vAdj.set(e.b, []);
    vAdj.get(e.a).push(e.b);
    vAdj.get(e.b).push(e.a);
  }
  const chainFloors = [];
  if (vAdj.has('s:122:bar')) {
    const seen = new Set(['s:122:bar']);
    const q = ['s:122:bar'];
    while (q.length) {
      const cur = q.pop();
      chainFloors.push({ id: cur, sheet: sheetOf(byId.get(cur)), floor: floorOfSheet(model, sheetOf(byId.get(cur))) });
      for (const to of vAdj.get(cur) || []) {
        if (!seen.has(to)) {
          seen.add(to);
          q.push(to);
        }
      }
    }
  }
  chainFloors.sort((a, b) => (a.floor ?? 99) - (b.floor ?? 99) || a.id.localeCompare(b.id));

  const chain345 = {
    edges: chain345Edges,
    edgesOk: chain345Edges.every((e) => e.found),
    pairs: pairChecks,
    stairsChainOfBar: chainFloors,
    stairsFloorsOfBar: [...new Set(chainFloors.map((x) => x.floor).filter((x) => x != null))].sort((a, b) => a - b),
    ok: chain345Edges.every((e) => e.found) && Object.values(pairChecks).every((p) => p.ok),
  };

  // Новая 2↔3 В: ребро kind=stairs между листом 119 и s:120:bar (или лестницей В на 120).
  const stairsEdges119_120 = model.index.edges.filter((e) => {
    if (e.kind !== 'stairs') return false;
    const a = byId.get(e.a);
    const b = byId.get(e.b);
    if (!a || !b) return false;
    const sa = sheetOf(a);
    const sb = sheetOf(b);
    return (sa === 119 && sb === 120) || (sa === 120 && sb === 119);
  }).map((e) => {
    const a = byId.get(e.a);
    const b = byId.get(e.b);
    const n119 = sheetOf(a) === 119 ? a : b;
    const n120 = sheetOf(a) === 120 ? a : b;
    return {
      a: e.a, b: e.b, kind: e.kind, layer: layerNameOfEdge(model, e), text: e.text, back: e.back,
      node119: { id: n119.id, label: n119.label || '', point: n119.point, kind: n119.kind },
      node120: { id: n120.id, label: n120.label || '', point: n120.point, kind: n120.kind },
    };
  });
  const looksV = (rec) => rec.node120.id === 's:120:bar'
    || /Лестница\s+[ВV]\b/iu.test(rec.node120.label || '')
    || /Лестница\s+[ВV]\b/iu.test(rec.node119.label || '')
    || /лестниц[а-яё]*\s+[ВV]\b/iu.test(rec.text || '');
  const vCandidates = stairsEdges119_120.filter(looksV);
  const new23V = {
    allStairsEdges119_120: stairsEdges119_120,
    candidates: vCandidates,
    found: vCandidates.length > 0,
    expected: 'новая лестница В 2↔3: stairs-ребро между листом 119 и s:120:bar (лист 120)',
  };
  if (vCandidates.length) {
    const c = vCandidates[0];
    const fwd = runRoute(model, c.node119.id, 's:120:bar', { requireTarget: true });
    const rev = runRoute(model, 's:120:bar', c.node119.id, { requireTarget: true });
    new23V.selected = c;
    new23V.routes = {
      fwd: { from: c.node119.id, to: 's:120:bar', status: fwd.route.status, auditOk: fwd.audit.ok, summary: fwd.summary },
      rev: { from: 's:120:bar', to: c.node119.id, status: rev.route.status, auditOk: rev.audit.ok, summary: rev.summary },
    };
    new23V.ok = fwd.route.status === 'ok' && fwd.audit.ok && rev.route.status === 'ok' && rev.audit.ok;
  } else {
    new23V.ok = false;
  }
  // Лестница В: в одной лестничной цепочке 2↔3↔4↔5.
  const chainConnectivity = {
    has2345: [2, 3, 4, 5].every((f) => chain345.stairsFloorsOfBar.includes(f)),
    floors: chain345.stairsFloorsOfBar,
  };
  const verticals = {
    chain345,
    new23V,
    chainConnectivity,
    ok: chain345.ok && new23V.ok && chainConnectivity.has2345,
  };

  const ok511 = fromRoomInfo.matchesExpected && roomInfo.doorMatchesExpected && routes.forward.ok && routes.reverse.ok;
  return {
    spec: SPEC_511YU,
    from319: fromRoomInfo,
    room511: roomInfo,
    stairBar: stairInfo,
    routes: routes,
    ok511,
    verticals,
    ok: ok511 && verticals.ok,
  };
}
