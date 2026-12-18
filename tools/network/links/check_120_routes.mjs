#!/usr/bin/env node
// Проверка planJourney на реальной сети для листа 120 (пути — от корня repo navigator/):
//   1) 12 направлений между s:120:{tip,corner,bar,right}: status=ok, только walk, все шаги
//      на листе 120 (уровень 9103), без stairs/lift/street/gap/guide и без транзита через комнаты;
//   2) 339ю — настоящая комната poi:120:339ю: туда-обратно от всех четырёх лестниц и от p:103:420
//      status=ok, 0 gap, последний/первый шаг — walk к/от комнаты, без выхода на улицу/Портал;
//   3) все 43 комнаты листа 120 (kind:room в upper): туда-обратно от s:120:tip — status=ok,
//      только walk на уровне 9103, без транзита через другие комнаты, без нулевых участков;
//   4) P0 320ю ↔ 320.1ю: прямое короткое walk-ребро через [1406,3180] без выхода в коридор,
//      основной спуск с оси на 320.1ю через порог 320ю [1406,3110] и [1406,3180] сохранён.
// Запуск: node tools/network/links/check_120_routes.mjs [OUT.json]
// Без аргумента пишет во временный файл (os.tmpdir()) и печатает путь; .studio не требуется.
// Код возврата 1, если хотя бы одна проверка не прошла.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildJourneyIndex, planJourney } from '../../../public/js/journey.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const NAV = path.resolve(here, '..', '..', '..'); // корень repo navigator/
const NET = path.join(NAV, 'public', 'network');
const OUT = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nav120_routes_')), 'routes_12_planJourney.json');
const ORDER = ['guk', 'tower', 'ulk', 'street', 'other', 'access', 'palace', 'links', 'halls', 'extra', 'upper', 'rooms', 'letters'];
const PRESENT = fs.readdirSync(NET).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));
const NAMES = [...ORDER.filter((n) => PRESENT.includes(n)), ...PRESENT.filter((n) => !ORDER.includes(n)).sort()];

const chunks = [];
for (const name of NAMES) {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(NET, `${name}.json`), 'utf8'));
    if (data && typeof data === 'object' && Array.isArray(data.nodes)) chunks.push(data);
  } catch (e) { /* необязательный слой не роняет проверку */ }
}
const atlas = JSON.parse(fs.readFileSync(path.join(NAV, 'public/atlas/index.json'), 'utf8'));
const comps = JSON.parse(fs.readFileSync(path.join(NAV, 'public/data/composites.json'), 'utf8'));
const index = buildJourneyIndex(chunks, atlas, comps);

const STAIRS = ['s:120:tip', 's:120:corner', 's:120:bar', 's:120:right'];
const POI = 'poi:120:339ю';
const ROOM_320 = 'p:120:320ю';
const ROOM_3201 = 'p:120:320.1ю';
const ALLOWED_STAIR_KINDS = new Set(['walk']);
const FORBIDDEN_KINDS = new Set(['stairs', 'lift', 'street', 'gap', 'yard', 'exit', 'gate', 'guide']);
const PORTAL_RE = /^(?:e:75:main|gate:|yard:|b:)/;
const ROOM_IDS_120 = [...index.byId.values()]
  .filter((n) => n.sheet === 120 && n.kind === 'room')
  .map((n) => n.id)
  .sort();

// Аффинное преобразование листа 120 в сборку 9103 (scale/offset из composites.json).
const comp9103 = comps.composites.find((c) => c.id === 9103);
const part120 = comp9103 && comp9103.parts.find((p) => p.level === 120);
function levelPoint(pt) {
  if (!part120) return null;
  return [part120.offset[0] + part120.scale * pt[0], part120.offset[1] + part120.scale * pt[1]];
}
function nearPoint(a, b, eps = 0.05) {
  return !!a && !!b && Math.abs(a[0] - b[0]) <= eps && Math.abs(a[1] - b[1]) <= eps;
}
function stepSegmentsOk(steps) {
  return steps.every((s) => {
    const pts = s.points || [];
    const linear = s.kind === 'walk' || s.kind === 'seam' || s.kind === 'street';
    if (!linear) return pts.length >= 1;
    if (pts.length < 2) return false;
    for (let i = 1; i < pts.length; i++) {
      if (Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) < 1e-3) return false;
    }
    return true;
  });
}
function chainOk(steps) {
  return steps.length > 0 && steps.every((s, i) => i === 0 || s.from === steps[i - 1].to);
}
function stepSummary(s) {
  return {
    from: s.from, to: s.to, kind: s.kind, title: s.title, detail: s.detail,
    level: s.level, points: s.points,
  };
}

// ---------- 1) 12 направлений между четырьмя лестницами листа 120 ----------
const routes = [];
let stairsAllOk = index.defects.length === 0;
for (const from of STAIRS) {
  for (const to of STAIRS) {
    if (from === to) continue;
    const r = planJourney(index, [from, to]);
    const kinds = r.steps.map((s) => s.kind);
    const endpointsOk = r.steps.length > 0 && r.steps[0].from === from && r.steps[r.steps.length - 1].to === to &&
      chainOk(r.steps);
    const stepsOn120 = r.steps.every((s) => {
      const a = index.byId.get(s.from), b = index.byId.get(s.to);
      return !!a && !!b && a.sheet === 120 && b.sheet === 120 && s.level === 9103;
    });
    const kindsOk = kinds.every((k) => ALLOWED_STAIR_KINDS.has(k)) && !kinds.some((k) => FORBIDDEN_KINDS.has(k));
    const noRooms = r.steps.every((s) => {
      const a = index.byId.get(s.from), b = index.byId.get(s.to);
      return !(a && a.kind === 'room') && !(b && b.kind === 'room');
    });
    const noZero = stepSegmentsOk(r.steps);
    const ok = r.status === 'ok' && endpointsOk && stepsOn120 && kindsOk && noRooms && noZero;
    if (!ok) stairsAllOk = false;
    routes.push({
      from, to, ok, status: r.status, kinds,
      steps: r.steps.map(stepSummary),
    });
  }
}

// ---------- 2) 339ю — настоящая комната: ok, 0 gap, walk от порога до порога ----------
const POI_PAIRS = [
  ...STAIRS.flatMap((s) => [[s, POI], [POI, s]]),
  ['p:103:420', POI], [POI, 'p:103:420'],
];
const poiRoutes = [];
let poiAllOk = true;
for (const [from, to] of POI_PAIRS) {
  const r = planJourney(index, [from, to]);
  const kinds = r.steps.map((s) => s.kind);
  const uses420 = from === 'p:103:420' || to === 'p:103:420';
  const allowedLevels = uses420 ? new Set([9103, 9104]) : new Set([9103]);
  const levelsOk = r.steps.every((s) => allowedLevels.has(s.level));
  const endpointsOk = r.steps.length > 0 && r.steps[0].from === from && r.steps[r.steps.length - 1].to === to &&
    chainOk(r.steps);
  const noGap = kinds.filter((k) => k === 'gap').length === 0;
  const noGuide = kinds.filter((k) => k === 'guide').length === 0;
  const kindsOk = uses420
    ? kinds.every((k) => ['walk', 'stairs', 'lift'].includes(k))
    : kinds.every((k) => k === 'walk');
  const noPortalOrStreet = r.steps.every((s) => {
    if (['street', 'yard', 'exit', 'gate', 'gap', 'guide'].includes(s.kind)) return false;
    if (PORTAL_RE.test(s.from) || PORTAL_RE.test(s.to)) return false;
    if (/Портал|проходн/i.test(`${s.title} ${s.detail}`)) return false;
    return true;
  });
  // 339ю участвует только как конечная точка маршрута (первый/последний шаг), не как транзит.
  const noPoiTransit = r.steps.every((s, i) => {
    if (i === 0 && s.from === POI && from === POI) return true;
    if (i === r.steps.length - 1 && s.to === POI && to === POI) return true;
    return s.from !== POI && s.to !== POI;
  });
  const firstEdge = r.steps[0];
  const lastEdge = r.steps[r.steps.length - 1];
  const endEdgeOk = to === POI
    ? (lastEdge && lastEdge.kind === 'walk' && lastEdge.to === POI && lastEdge.level === 9103)
    : (firstEdge && firstEdge.kind === 'walk' && firstEdge.from === POI && firstEdge.level === 9103);
  const noZero = stepSegmentsOk(r.steps);
  const ok = r.status === 'ok' && endpointsOk && levelsOk && noGap && noGuide && kindsOk &&
    noPortalOrStreet && noPoiTransit && endEdgeOk && noZero;
  if (!ok) poiAllOk = false;
  poiRoutes.push({
    from, to, ok, status: r.status, kinds,
    gapCount: kinds.filter((k) => k === 'gap').length,
    levels: [...new Set(r.steps.map((s) => s.level))],
    steps: r.steps.map(stepSummary),
  });
}

// ---------- 3) все 43 комнаты листа 120: туда-обратно от s:120:tip, только walk ----------
const roomRoutes = [];
let roomsAllOk = ROOM_IDS_120.length === 43;
for (const room of ROOM_IDS_120) {
  for (const [from, to] of [['s:120:tip', room], [room, 's:120:tip']]) {
    const r = planJourney(index, [from, to]);
    const kinds = r.steps.map((s) => s.kind);
    const endpointsOk = r.steps.length > 0 && r.steps[0].from === from &&
      r.steps[r.steps.length - 1].to === to && chainOk(r.steps);
    const kindsOk = kinds.every((k) => k === 'walk');
    const stepsOn120 = r.steps.every((s) => {
      const a = index.byId.get(s.from), b = index.byId.get(s.to);
      return !!a && !!b && a.sheet === 120 && b.sheet === 120 && s.level === 9103;
    });
    // Промежуточные точки шага — только развилки/лестницы листа 120, не другие комнаты.
    const noRoomTransit = r.steps.every((s, i) => {
      if (i === 0) {
        if (s.from !== from) return false;
        const a = index.byId.get(s.from);
        if (a && a.kind === 'room' && from !== room && from !== room) return false;
      } else if (s.from !== r.steps[i - 1].to) return false;
      if (i === r.steps.length - 1) {
        if (s.to !== to) return false;
        const b = index.byId.get(s.to);
        if (b && b.kind === 'room' && to !== room) return false;
      } else {
        const b = index.byId.get(s.to);
        if (b && b.kind === 'room') return false;
      }
      return s.from === from || s.from.startsWith('j:120:') || s.from.startsWith('s:120:');
    });
    const noZero = stepSegmentsOk(r.steps);
    const ok = r.status === 'ok' && endpointsOk && kindsOk && stepsOn120 && noRoomTransit && noZero;
    if (!ok) roomsAllOk = false;
    roomRoutes.push({
      room, from, to, ok, status: r.status, kinds,
      stepCount: r.steps.length,
      pointsCount: r.steps.reduce((n, s) => n + (s.points ? s.points.length : 0), 0),
    });
  }
}

// ---------- 4) P0: 320ю ↔ 320.1ю — прямой проход через [1406,3180], без петли в коридор ----------
const p320Pairs = [[ROOM_320, ROOM_3201], [ROOM_3201, ROOM_320]];
const p320Routes = [];
let p320AllOk = p320Pairs.length === 2;
const via320 = levelPoint([1406, 3180]);
const door320 = levelPoint([1406, 3110]);
const sideDoor = levelPoint([1481, 3180]);
for (const [from, to] of p320Pairs) {
  const r = planJourney(index, [from, to]);
  const kinds = r.steps.map((s) => s.kind);
  const step = r.steps[0];
  const pts = step && step.points ? step.points : [];
  const directed = from === ROOM_320 ? [door320, via320, sideDoor] : [sideDoor, via320, door320];
  const directOk = r.status === 'ok' && r.steps.length === 1 && step.kind === 'walk' &&
    step.from === from && step.to === to && step.level === 9103 &&
    pts.length === 3 &&
    nearPoint(pts[0], directed[0]) && nearPoint(pts[1], directed[1]) && nearPoint(pts[2], directed[2]);
  // Путь не выходит в коридор: длина 145 px листа * 1.64 = 237.8, а не петля через ось (>440).
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  const lenOk = part120 ? Math.abs(len - 145 * part120.scale) <= 1.0 : false;
  const ok = directOk && lenOk;
  if (!ok) p320AllOk = false;
  p320Routes.push({
    from, to, ok, status: r.status, kinds, steps: r.steps.map(stepSummary), lengthComposite: Math.round(len * 100) / 100,
  });
}
// Основной спуск с оси на 320.1ю сохранён (и проходит через [1406,3110] и [1406,3180]), а
// s:120:tip → 320.1ю идёт одним walk-шагом без петли до оси.
const descent = planJourney(index, ['s:120:tip', ROOM_3201]);
const descentPts = descent.steps.length === 1 && descent.steps[0].points ? descent.steps[0].points : [];
const descentOk = descent.status === 'ok' && descent.steps.length === 1 && descent.steps[0].kind === 'walk' &&
  descent.steps[0].level === 9103 && descent.steps[0].to === ROOM_3201 &&
  descentPts.some((p) => nearPoint(p, door320)) && descentPts.some((p) => nearPoint(p, via320)) &&
  nearPoint(descentPts[descentPts.length - 1], sideDoor) && stepSegmentsOk(descent.steps);
if (!descentOk) p320AllOk = false;
// Транзит через 320ю/320.1ю для других маршрутов запрещён: s:120:tip → s:120:corner не заходит в комнаты.
const cornerRoute = planJourney(index, ['s:120:tip', 's:120:corner']);
const cornerNo320 = cornerRoute.steps.every((s) => s.from !== ROOM_320 && s.to !== ROOM_320 &&
  s.from !== ROOM_3201 && s.to !== ROOM_3201);
if (!cornerNo320) p320AllOk = false;

const summary = {
  allOk: stairsAllOk && poiAllOk && roomsAllOk && p320AllOk,
  stairsAllOk,
  poiAllOk,
  roomsAllOk,
  p320AllOk,
  defects: index.defects.length,
  routes: routes.length,
  poiRoutes: poiRoutes.length,
  roomRoutes: roomRoutes.length,
  rooms: ROOM_IDS_120.length,
  p320Routes: p320Routes.length,
  byKinds: Object.fromEntries([...new Set(routes.map((r) => r.kinds.join('+')))].map((k) => [k, routes.filter((r) => r.kinds.join('+') === k).length])),
  poiStatuses: Object.fromEntries([...new Set(poiRoutes.map((r) => `${r.status}:gap=${r.gapCount}`))].map((k) => [k, poiRoutes.filter((r) => `${r.status}:gap=${r.gapCount}` === k).length])),
  roomStatuses: Object.fromEntries([...new Set(roomRoutes.map((r) => `${r.status}:${r.kinds.join('+')}`))].map((k) => [k, roomRoutes.filter((r) => `${r.status}:${r.kinds.join('+')}` === k).length])),
  note: 'Лист 120 (p9): 12 направлений s:120:{tip,corner,bar,right}: status=ok, только walk, все шаги на листе 120 (9103), без stairs/lift/street/gap/guide и транзита через комнаты. 339ю (комната poi:120:339ю): туда-обратно от 4 лестниц и p:103:420 — status=ok, 0 gap, без guide/улицы/Портала. Все 43 комнаты листа 120: туда-обратно от s:120:tip — status=ok, только walk (9103). 320ю↔320.1ю: прямой walk через [1406,3180] без выхода в коридор; спуск с оси на 320.1ю через [1406,3110],[1406,3180] сохранён; транзита через комнаты нет.',
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify({ summary, routes, poiRoutes, roomRoutes, p320Routes, descent: {
  ok: descentOk, status: descent.status, kinds: descent.steps.map((s) => s.kind),
  steps: descent.steps.map(stepSummary),
} }, null, 1) + '\n');
for (const r of routes) {
  console.log(`${r.ok ? 'OK ' : 'ERR'} ${r.from} -> ${r.to}: ${r.status} [${r.kinds.join(', ')}]`);
}
for (const r of poiRoutes) {
  console.log(`${r.ok ? 'OK ' : 'ERR'} ${r.from} -> ${r.to}: ${r.status} [${r.kinds.join(', ')}] gap=${r.gapCount} levels=${r.levels.join('/')}`);
}
const roomsBad = roomRoutes.filter((r) => !r.ok);
console.log(`${roomsBad.length === 0 && ROOM_IDS_120.length === 43 ? 'OK ' : 'ERR'} комнаты 120: ${ROOM_IDS_120.length}/43, маршрутов ${roomRoutes.length}, ошибок ${roomsBad.length}${roomsBad.length ? ' ' + JSON.stringify(roomsBad.slice(0, 3)) : ''}`);
for (const r of p320Routes) {
  console.log(`${r.ok ? 'OK ' : 'ERR'} ${r.from} -> ${r.to}: ${r.status} [${r.kinds.join(', ')}] len=${r.lengthComposite}`);
}
console.log(`${descentOk ? 'OK ' : 'ERR'} спуск s:120:tip -> ${ROOM_3201}: ${descent.status} [${descent.steps.map((s) => s.kind).join(', ')}]`);
console.log('ALL OK:', summary.allOk, '(stairs:', stairsAllOk, ', 339ю:', poiAllOk, ', rooms:', roomsAllOk, ', 320:', p320AllOk, ') →', OUT);
if (!summary.allOk) process.exit(1);
