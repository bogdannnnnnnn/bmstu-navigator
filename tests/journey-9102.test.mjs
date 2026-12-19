// Регрессия 9102 (2 этаж ГУК): маршруты 253↔279 (север), 243↔I (юг, s:119:arc), 219↔294
// по реальной сети public/network/*.json.
// Проверяет: пороги 253/253.1/255/257/259/260 (x1142/996/924/705/607/479, y785), ось коридора 64
// y=761 -> дверь [1458,761] -> холл [1655,755] -> изгиб через одноштриховый порог [1627,659]
// (двойная перегородка x1637..1674 не пересекается) -> конец [1654,310]; восстановленные переходы
// 64↔106 (север, шов (10092.5,6120)) и 64↔119 (юг, шов (6644,6460)) как walk -> seam -> walk
// с равными общими координатами стыков; 106: развилка [345,1745] -> проём [345,1907] -> cg0,
// пороги 279/281/277/272а/282/280/278 от осей x3652/y3268, Б [3540,2828] и В [1743,3156] на осях;
// 281.1 без двери; без транзита через 247/201а/223 и без крюка к Г и назад.
// p12 (wings.md): северный переход 64↔106 встроен в ось x193 врезкой развилки j:106:links_dfork [193,245]:
// короткие ступени [193,190]/[193,212] с явным text/back (fwd от шва / back к шву), затем прежняя ось
// через [193,1568]/[193,1745] к ex-gfork; ветвь [370,245] к порогу 223 [370,292] и площадке Д [420,245].
// Старое прямое ребро links_palN↔ex-gfork снято; шов (10092.5,6120) и опоры сохранены.
// Запуск: node --test tests/journey-9102.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildJourneyIndex, planJourney, journeyPoint } from '../public/js/journey.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const NET = path.join(root, 'public', 'network');
const ORDER = ['guk', 'tower', 'ulk', 'street', 'other', 'access', 'palace', 'links', 'halls', 'extra', 'upper', 'rooms', 'letters'];
const loadJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

const chunks = [];
for (const name of ORDER) {
  const p = path.join(NET, `${name}.json`);
  if (!fs.existsSync(p)) continue;
  const data = loadJson(p);
  if (data && typeof data === 'object' && Array.isArray(data.nodes)) chunks.push(data);
}
const atlas = loadJson(path.join(root, 'public', 'atlas', 'index.json'));
const composites = loadJson(path.join(root, 'public', 'data', 'composites.json'));
const index = buildJourneyIndex(chunks, atlas, composites);
const other = loadJson(path.join(NET, 'other.json'));
const tower = loadJson(path.join(NET, 'tower.json'));
const baseById = new Map([...other.nodes, ...tower.nodes].map((n) => [n.id, n]));

const COMP = composites.composites.find((c) => c.id === 9102);
const PART64 = COMP.parts.find((p) => p.level === 64);
const PART106 = COMP.parts.find((p) => p.level === 106);
const PART119 = COMP.parts.find((p) => p.level === 119);
const sheetInfo = new Map();
for (const b of atlas.buildings) for (const l of b.levels) sheetInfo.set(l.id, l);

// 9102: лист 64 — rotate 180, scale 4.075, offset [86.25, 0]; лист 106 — scale 1.69,
// offset [9766.33, 5940]; лист 119 — scale 1.6, offset [460, 6420.62].
function to9102(sheet, x, y) {
  const info = sheetInfo.get(sheet);
  if (sheet === 64) {
    return [Math.round((PART64.offset[0] + (info.w - x) * PART64.scale) * 100) / 100,
            Math.round((PART64.offset[1] + (info.h - y) * PART64.scale) * 100) / 100];
  }
  if (sheet === 119) {
    assert.equal(PART119.offset[0], 460);
    return [Math.round((PART119.offset[0] + x * PART119.scale) * 100) / 100,
            Math.round((PART119.offset[1] + y * PART119.scale) * 100) / 100];
  }
  assert.equal(sheet, 106);
  return [Math.round((PART106.offset[0] + x * PART106.scale) * 100) / 100,
          Math.round((PART106.offset[1] + y * PART106.scale) * 100) / 100];
}
const hasPoint = (points, p) => points.some((q) => Math.abs(q[0] - p[0]) <= 0.05 && Math.abs(q[1] - p[1]) <= 0.05);
const nodePoint = (id) => index.byId.get(id).point;
const routePoints = (r) => r.steps.flatMap((s) => s.points);
const routeIds = (r) => new Set(r.steps.flatMap((s) => [s.from, s.to]));
const FORBIDDEN_ROOMS = [
  ['p:64:247', 64, 2472, 224],
  ['p:64:201а', 64, 1596, 215],
  ['p:106:223', 106, 415, 400],
  ['p:119:223ю', 119, 3320, 1837],
];
function assertNoForbiddenTransit(r, label) {
  const pts = routePoints(r);
  const ids = routeIds(r);
  for (const [id, sheet, x, y] of FORBIDDEN_ROOMS) {
    assert.ok(!ids.has(id), `${label}: транзит через ${id}`);
    assert.ok(!hasPoint(pts, to9102(sheet, x, y)), `${label}: линия проходит через ${id}`);
  }
}
function assertNoHookToG(r, label) {
  const g = to9102(106, 525, 1745); // Г [525,1745]
  assert.ok(!routeIds(r).has('s:106:G'), `${label}: крюк к Г`);
  assert.ok(!hasPoint(routePoints(r), g), `${label}: крюк к Г и назад`);
}
const pt9102 = (id) => {
  const jp = journeyPoint(index, index.byId.get(id));
  assert.equal(jp.level, 9102, id);
  return jp.point.map((v) => Math.round(v * 100) / 100);
};

test('9102: сеть без дефектов индекса; пороги и центры 64/106 на месте', () => {
  assert.equal(index.defects.length, 0, JSON.stringify(index.defects.slice(0, 5)));
  for (const [rid, x] of [['260', 479], ['259', 607], ['257', 705], ['255', 924], ['253.1', 996], ['253', 1142]]) {
    const n = index.byId.get(`p:64:${rid}`);
    assert.ok(n, rid);
    assert.equal(n.access, 'door', rid);
    assert.deepEqual(n.point, [x, 785], rid);
    assert.deepEqual(n.center, baseById.get(`p:64:${rid}`).center, `${rid}: center сохранён`);
  }
  for (const [rid, pt] of [['279', [3716, 3042]], ['281', [3716, 3254]], ['277', [3729, 2829]],
    ['272а', [3515, 3213]], ['282', [2018, 3213]], ['280', [2155, 3213]], ['278', [2612, 3213]]]) {
    const n = index.byId.get(`p:106:${rid}`);
    assert.ok(n, rid);
    assert.equal(n.access, 'door', rid);
    assert.deepEqual(n.point, pt, rid);
    assert.deepEqual(n.center, baseById.get(`p:106:${rid}`).center, `${rid}: center сохранён`);
  }
  // площадки-патчи 106 (Г, Б, В)
  assert.deepEqual(nodePoint('s:106:G'), [525, 1745]);
  assert.deepEqual(nodePoint('s:106:B'), [3540, 2828]);
  assert.deepEqual(nodePoint('s:106:V'), [1743, 3156]);
  // конец северного коридора 64: ориентир «У 219», kind=junction, без alias/поисковой доступности
  const nend = index.byId.get('j:64:pal-N-end');
  assert.equal(nend.kind, 'junction');
  assert.equal(nend.label, 'У 219');
  assert.deepEqual(nend.point, [1654, 310]);
  assert.ok(!nend.aliases || nend.aliases.length === 0, 'без alias');
  // 281.1 без двери и рёбер; 201а/247 не транзит
  const n2811 = index.byId.get('p:106:281.1');
  assert.equal(n2811.access, 'plan');
  assert.equal((index.adj.get('p:106:281.1') || []).length, 0);
  for (const bad of ['p:64:201а', 'p:64:247']) {
    assert.equal((index.adj.get(bad) || []).length, 0, bad);
  }
  // p12: 223 — подтверждённая дверь [370,292] и ветвь-лист от развилки [370,245]; транзит через комнату
  // запрещён (room терминальна в journey.js), общий FORBIDDEN_ROOMS по-прежнему не пропускает линию через 223.
  const n223 = index.byId.get('p:106:223');
  assert.equal(n223.access, 'door', '223: подтверждённый порог');
  assert.deepEqual(n223.point, [370, 292]);
  const adj223 = index.adj.get('p:106:223') || [];
  assert.equal(adj223.length, 1, '223 — ветвь-лист, не транзит');
  assert.equal(adj223[0].to, 'j:106:links_d223');
  assert.equal(adj223[0].kind, 'walk');
});

test('9102: восстановленные швы 64↔119 и 64↔106 — walk-seam-walk, общие координаты стыков равны', () => {
  for (const [a, b, sheetB, common] of [
    ['j:64:links_palS', 'j:119:links_palS', 119, [6644, 6460]],
    ['j:64:links_palN', 'j:106:links_palN', 106, [10092.5, 6120]],
  ]) {
    const na = index.byId.get(a), nb = index.byId.get(b);
    assert.ok(na && nb, `${a}↔${b}`);
    assert.equal(na.sheet, 64); assert.equal(nb.sheet, sheetB);
    const pa = journeyPoint(index, na), pb = journeyPoint(index, nb);
    assert.equal(pa.level, 9102); assert.equal(pb.level, 9102);
    assert.ok(Math.abs(pa.point[0] - pb.point[0]) < 1e-3, `${a}↔${b}: x стыка не равны`);
    assert.ok(Math.abs(pa.point[1] - pb.point[1]) < 1e-3, `${a}↔${b}: y стыка не равны`);
    assert.ok(Math.abs(pa.point[0] - common[0]) < 1e-3 && Math.abs(pa.point[1] - common[1]) < 1e-3,
      `${a}↔${b}: общая точка ${pa.point} != ${common}`);
    const seams = index.edges.filter((e) => e.kind === 'seam'
      && ((e.a === a && e.b === b) || (e.a === b && e.b === a)));
    assert.equal(seams.length, 1, `${a}↔${b}: один seam`);
  }
  // Состав перехода: walk -> seam -> walk, без guide/gap.
  const edgeKinds = (a, b) => index.edges
    .filter((e) => (e.a === a && e.b === b) || (e.a === b && e.b === a))
    .map((e) => e.kind);
  assert.deepEqual(edgeKinds('j:64:pal-S-end', 'j:64:links_palS'), ['walk']);
  assert.deepEqual(edgeKinds('j:119:links_palS', 'j:119:palace'), ['walk']);
  assert.deepEqual(edgeKinds('j:64:pal-N-end', 'j:64:links_palN'), ['walk']);
  // p12: вместо одного длинного walk links_palN ↔ ex-gfork — две половины через врезку развилки [193,245];
  // старое прямое ребро снято, опоры [193,1568]/[193,1745] и шов (10092.5,6120) сохранены.
  assert.deepEqual(edgeKinds('j:106:links_palN', 'j:106:links_dfork'), ['walk']);
  assert.deepEqual(edgeKinds('j:106:links_dfork', 'j:106:ex-gfork'), ['walk']);
  assert.deepEqual(edgeKinds('j:106:links_palN', 'j:106:ex-gfork'), []);
  const eTop = index.edges.find((e) => e.kind === 'walk'
    && e.a === 'j:106:links_palN' && e.b === 'j:106:links_dfork');
  assert.ok(eTop, 'верхняя половина врезки 106');
  assert.deepEqual(eTop.via, [[193, 190], [193, 212]]);
  assert.equal(eTop.text, 'Пройдите короткие ступени у лестницы Д в северное крыло.');
  assert.equal(eTop.back, 'По коротким ступеням у лестницы Д пройдите в сторону дворца.');
  const eLow = index.edges.find((e) => e.kind === 'walk'
    && e.a === 'j:106:links_dfork' && e.b === 'j:106:ex-gfork');
  assert.ok(eLow, 'нижняя половина врезки 106');
  assert.deepEqual(eLow.via, [[193, 1568], [193, 1745]]);
  assert.deepEqual(nodePoint('j:106:links_palN'), [193, 106.508876]);
  assert.deepEqual(nodePoint('j:106:links_dfork'), [193, 245]);
  // ветвь [193,245] → [370,245]: порог 223 [370,292] и площадка Д [420,245]
  assert.deepEqual(nodePoint('j:106:links_d223'), [370, 245]);
  assert.deepEqual(nodePoint('s:106:D'), [420, 245]);
  assert.equal((index.adj.get('j:106:links_d223') || []).length, 3, 'развилка [370,245]: к 106:dfork, 223 и Д');
  for (const [a, b] of [['j:64:pal-S-end', 'j:119:palace'], ['j:64:pal-N-end', 's:106:G']]) {
    const bad = index.edges.filter((e) => ['guide', 'gap', 'seam'].includes(e.kind)
      && ((e.a === a && e.b === b) || (e.a === b && e.b === a)));
    assert.deepEqual(bad, [], `старый guide ${a}→${b} снят`);
  }
});

test('9102: 253 → 279 — ровно 2 walk одной 9102 (walk-seam-walk), status ok', () => {
  const r = planJourney(index, ['p:64:253', 'p:106:279']);
  assert.equal(r.status, 'ok', r.message);
  assert.deepEqual(r.steps.map((s) => s.kind), ['walk', 'walk']);
  assert.deepEqual(r.steps.map((s) => s.level), [9102, 9102]);
  assert.equal(r.steps[0].from, 'p:64:253');
  assert.equal(r.steps[0].to, 'j:106:links_palN');
  assert.equal(r.steps[0].title, 'Выйдите из «253»');
  assert.equal(r.steps[0].detail, 'Через переход у 219 в северное крыло.');
  assert.equal(r.steps[1].from, 'j:106:links_palN');
  assert.equal(r.steps[1].to, 'p:106:279');
  // p12: шаг 106 включает врезку коротких ступеней [193,190]/[193,212] с явным text/back —
  // заголовок шага берёт явный текст ребра (fwd от шва), базовая деталь маршрута сохраняется.
  assert.equal(r.steps[1].title, 'Пройдите короткие ступени у лестницы Д в северное крыло.');
  assert.equal(r.steps[1].detail, 'Идите к аудитории 279. По северному крылу.');
  for (let i = 1; i < r.steps.length; i++) assert.equal(r.steps[i].from, r.steps[i - 1].to);
  // шов 64↔106: одна и та же точка в общих координатах 9102
  const seamPoint = [10092.5, 6120];
  assert.deepEqual(to9102(64, 1640.478528, 142.159509), seamPoint);
  assert.deepEqual(to9102(106, 193, 106.508876), seamPoint);
  // начало/конец маршрута — пороги 253 [1142,785] и 279 [3716,3042]
  assert.deepEqual(r.steps[0].points[0], to9102(64, 1142, 785));
  assert.deepEqual(r.steps[0].points[r.steps[0].points.length - 1], seamPoint);
  assert.deepEqual(r.steps[1].points[0], seamPoint);
  assert.deepEqual(r.steps[1].points[r.steps[1].points.length - 1], to9102(106, 3716, 3042));
  // walk 64: дверь [1458,761], изгиб [1627,680]→[1627,659]→[1627,649], конец [1654,310],
  // порог (1653,296), ось x1640.4785 на y214 -> шов
  const w64 = r.steps[0].points;
  for (const p of [[1458, 761], [1627, 680], [1627, 659], [1627, 649], [1654, 310],
    [1653, 296], [1640.5, 214]]) {
    assert.ok(hasPoint(w64, to9102(64, p[0], p[1])), `walk 64 должен проходить через ${p}`);
  }
  assert.ok(!hasPoint(w64, to9102(64, 1655, 659)), 'нельзя пересекать двойную перегородку x1637..1674 на y659');
  // walk 106: врезка развилки [193,245] с короткими ступенями [193,190],[193,212], затем по x193
  // (1568,1745) -> развилка [345,1745] -> [345,1907] -> cg0 -> 279; не через Г [525,1745].
  const w106 = r.steps[1].points;
  for (const p of [[193, 190], [193, 212], [193, 245], [193, 1568], [193, 1745],
    [345, 1745], [345, 1907], [3716, 3042]]) {
    assert.ok(hasPoint(w106, to9102(106, p[0], p[1])), `walk 106 должен проходить через ${p}`);
  }
  const at106 = (p) => w106.findIndex((q) => Math.abs(q[0] - p[0]) <= 0.05 && Math.abs(q[1] - p[1]) <= 0.05);
  assert.ok(at106(to9102(106, 193, 190)) < at106(to9102(106, 193, 212))
    && at106(to9102(106, 193, 212)) < at106(to9102(106, 193, 245))
    && at106(to9102(106, 193, 245)) < at106(to9102(106, 193, 1568)),
  'врезка [193,245]: ступени 190→212→245 идут до спуска по оси');
  assert.ok(!hasPoint(w106, to9102(106, 370, 245)), 'ветвь к 223/Д не входит в маршрут 253↔279');
  assert.ok(!hasPoint(w106, to9102(106, 420, 245)), 'к площадке Д не заходим');
  assertNoHookToG(r, '253→279');
  assertNoForbiddenTransit(r, '253→279');
  // в шагах нет комнат-посредников, лестниц, улицы, дыр, guide/seam и смены этажа
  for (const s of r.steps) {
    for (const nid of [s.from, s.to]) {
      if (nid !== 'p:64:253' && nid !== 'p:106:279') {
        assert.notEqual(index.byId.get(nid).kind, 'room', nid);
      }
    }
    assert.ok(!['street', 'stairs', 'lift', 'gap', 'exit', 'gate', 'yard', 'guide', 'seam'].includes(s.kind), s.kind);
  }
});

test('9102: 279 → 253 — обратный маршрут 2 walk одной 9102 без guide', () => {
  const r = planJourney(index, ['p:106:279', 'p:64:253']);
  assert.equal(r.status, 'ok', r.message);
  assert.deepEqual(r.steps.map((s) => s.kind), ['walk', 'walk']);
  assert.deepEqual(r.steps.map((s) => s.level), [9102, 9102]);
  assert.equal(r.steps[0].from, 'p:106:279');
  assert.equal(r.steps[0].to, 'j:64:links_palN');
  // p12: обратный ход включает врезку коротких ступеней с явным back — заголовок шага по back-тексту.
  assert.equal(r.steps[0].title, 'По коротким ступеням у лестницы Д пройдите в сторону дворца.');
  assert.equal(r.steps[0].detail, 'По северному коридору во дворец.');
  assert.equal(r.steps[1].from, 'j:64:links_palN');
  assert.equal(r.steps[1].to, 'p:64:253');
  assert.equal(r.steps[1].title, 'Идите к аудитории 253');
  assert.equal(r.steps[1].detail, 'По дворцу.');
  for (let i = 1; i < r.steps.length; i++) assert.equal(r.steps[i].from, r.steps[i - 1].to);
  const seamPoint = [10092.5, 6120];
  assert.deepEqual(r.steps[0].points[0], to9102(106, 3716, 3042));
  assert.deepEqual(r.steps[0].points[r.steps[0].points.length - 1], seamPoint);
  assert.deepEqual(r.steps[1].points[0], seamPoint);
  assert.deepEqual(r.steps[1].points[r.steps[1].points.length - 1], to9102(64, 1142, 785));
  // обратный walk 106: от 279 к [345,1907] -> развилка [345,1745] -> x193 -> врезка [193,245] со
  // ступенями [193,212],[193,190] -> шов (без возврата и без ветви к 223/Д)
  const w106 = r.steps[0].points;
  for (const p of [[193, 1745], [193, 1568], [193, 245], [193, 212], [193, 190],
    [345, 1745], [345, 1907], [3716, 3042]]) {
    assert.ok(hasPoint(w106, to9102(106, p[0], p[1])), `обратный walk 106 через ${p}`);
  }
  const at106r = (p) => w106.findIndex((q) => Math.abs(q[0] - p[0]) <= 0.05 && Math.abs(q[1] - p[1]) <= 0.05);
  assert.ok(at106r(to9102(106, 193, 1745)) < at106r(to9102(106, 193, 1568))
    && at106r(to9102(106, 193, 1568)) < at106r(to9102(106, 193, 245))
    && at106r(to9102(106, 193, 245)) < at106r(to9102(106, 193, 212))
    && at106r(to9102(106, 193, 212)) < at106r(to9102(106, 193, 190)),
  'обратная врезка [193,245]: ось вверх, затем ступени 245→212→190 к шву');
  assert.ok(!hasPoint(w106, to9102(106, 370, 245)) && !hasPoint(w106, to9102(106, 420, 245)),
    'ветвь к 223/Д не входит в обратный маршрут 279↔253');
  // обратный walk 64 проходит ось x1640.5, порог (1653,296) и изгиб [1627,659], не сквозь перегородку
  const w64 = r.steps[1].points;
  for (const p of [[1640.5, 214], [1653, 296], [1654, 310], [1627, 649], [1627, 659],
    [1627, 680], [1458, 761], [1142, 785]]) {
    assert.ok(hasPoint(w64, to9102(64, p[0], p[1])), `обратный walk 64 через ${p}`);
  }
  assert.ok(!hasPoint(w64, to9102(64, 1655, 659)), 'двойная перегородка x1637..1674 не пересекается');
  assertNoHookToG(r, '279→253');
  assertNoForbiddenTransit(r, '279→253');
});

test('9102: 243 ↔ I (s:119:arc) — ровно 2 walk одной 9102 в обе стороны, стык (6644,6460), без guide', () => {
  const fwd = planJourney(index, ['p:64:243', 's:119:arc']);
  const rev = planJourney(index, ['s:119:arc', 'p:64:243']);
  const seamPoint = [6644, 6460];
  assert.deepEqual(to9102(64, 2486.736196, 58.723926), seamPoint);
  assert.deepEqual(to9102(119, 3865, 24.6125), seamPoint);
  for (const [r, label] of [[fwd, '243→I'], [rev, 'I→243']]) {
    assert.equal(r.status, 'ok', `${label}: ${r.message}`);
    assert.deepEqual(r.steps.map((s) => s.kind), ['walk', 'walk'], label);
    assert.deepEqual(r.steps.map((s) => s.level), [9102, 9102], label);
    for (let i = 1; i < r.steps.length; i++) assert.equal(r.steps[i].from, r.steps[i - 1].to, label);
    assert.ok(hasPoint(routePoints(r), seamPoint), `${label}: стык (6644,6460)`);
    assert.ok(!hasPoint(routePoints(r), to9102(119, 3850, 170)), `${label}: зигзаг через 3850`);
    assertNoForbiddenTransit(r, label);
    assertNoHookToG(r, label);
    for (const s of r.steps) {
      assert.ok(!['street', 'stairs', 'lift', 'gap', 'exit', 'gate', 'yard', 'guide', 'seam'].includes(s.kind), s.kind);
    }
  }
  // прямой ход: 243 -> южный коридор x2425 -> (6895.575,6100) -> стык -> 119 -> s:119:arc
  assert.equal(fwd.steps[0].from, 'p:64:243');
  assert.equal(fwd.steps[0].to, 'j:119:links_palS');
  assert.equal(fwd.steps[0].title, 'Выйдите из «243»');
  assert.equal(fwd.steps[0].detail, 'Через переход у 247 в южное крыло.');
  assert.equal(fwd.steps[1].from, 'j:119:links_palS');
  assert.equal(fwd.steps[1].to, 's:119:arc');
  assert.equal(fwd.steps[1].title, 'Пройдите по южному крылу');
  assert.equal(fwd.steps[1].detail, 'к лестнице у примыкания к высотке (у 227ю)');
  assert.deepEqual(fwd.steps[0].points[0], to9102(64, 2448, 377));
  assert.deepEqual(fwd.steps[0].points[fwd.steps[0].points.length - 1], seamPoint);
  assert.deepEqual(fwd.steps[1].points[0], seamPoint);
  assert.deepEqual(fwd.steps[1].points[fwd.steps[1].points.length - 1], to9102(119, 3570, 1525));
  const w64 = fwd.steps[0].points;
  for (const p of [[2436, 377], [2425, 310], [2425, 290], [2425, 280], [2425, 200],
    [2425, 168], [2425, 147.067485]]) {
    assert.ok(hasPoint(w64, to9102(64, p[0], p[1])), `юг 64 должен проходить через ${p}`);
  }
  assert.ok(!hasPoint(w64, to9102(64, 2472, 224)), 'не через 247');
  // 119: ось x3865 -> [3865,110] -> j:119:palace [3865,170] -> [3870,230] -> ... -> s:119:arc;
  // строгое возрастание Y к [3870,230] и далее, без шага назад 3865→3850→3870.
  const w119 = fwd.steps[1].points;
  for (const p of [[3865, 110], [3865, 170], [3870, 230], [3870, 1000], [3870, 1390],
    [3820, 1525], [3570, 1525]]) {
    assert.ok(hasPoint(w119, to9102(119, p[0], p[1])), `ход 119 должен проходить через ${p}`);
  }
  assert.deepEqual(nodePoint('j:119:palace'), [3865, 170]);
  assert.deepEqual(w119.slice(0, 4), [
    to9102(119, 3865, 24.6125), to9102(119, 3865, 110),
    to9102(119, 3865, 170), to9102(119, 3870, 230),
  ]);
  for (let i = 1; i < 4; i++) assert.ok(w119[i][1] > w119[i - 1][1], 'Y строго растёт к [3870,230]');
  // обратный ход: s:119:arc -> палата [3865,170] -> [3865,110] -> стык -> 64 -> 243
  assert.equal(rev.steps[0].from, 's:119:arc');
  assert.equal(rev.steps[0].to, 'j:64:links_palS');
  assert.equal(rev.steps[0].title, 'По переходу у 247 во дворец');
  assert.equal(rev.steps[0].detail, 'Переход из южного крыла во дворец.');
  assert.equal(rev.steps[1].from, 'j:64:links_palS');
  assert.equal(rev.steps[1].to, 'p:64:243');
  assert.equal(rev.steps[1].title, 'Идите к аудитории 243');
  assert.equal(rev.steps[1].detail, 'По дворцу.');
  assert.deepEqual(rev.steps[0].points[0], to9102(119, 3570, 1525));
  assert.deepEqual(rev.steps[0].points[rev.steps[0].points.length - 1], seamPoint);
  assert.deepEqual(rev.steps[1].points[0], seamPoint);
  assert.deepEqual(rev.steps[1].points[rev.steps[1].points.length - 1], to9102(64, 2448, 377));
  assert.ok(hasPoint(rev.steps[0].points, to9102(119, 3865, 110)), 'обратный через [3865,110]');
});

test('9102: 219 ↔ 294 — ровно 2 walk одной 9102 в обе стороны, без guide и крюка к Г', () => {
  const fwd = planJourney(index, ['p:64:219', 'p:106:294']);
  const rev = planJourney(index, ['p:106:294', 'p:64:219']);
  const seamPoint = [10092.5, 6120];
  for (const [r, label] of [[fwd, '219→294'], [rev, '294→219']]) {
    assert.equal(r.status, 'ok', `${label}: ${r.message}`);
    assert.deepEqual(r.steps.map((s) => s.kind), ['walk', 'walk'], label);
    assert.deepEqual(r.steps.map((s) => s.level), [9102, 9102], label);
    for (let i = 1; i < r.steps.length; i++) assert.equal(r.steps[i].from, r.steps[i - 1].to, label);
    assert.ok(hasPoint(routePoints(r), seamPoint), `${label}: шов (10092.5,6120)`);
    assertNoHookToG(r, label);
    assertNoForbiddenTransit(r, label);
    for (const s of r.steps) {
      assert.ok(!['street', 'stairs', 'lift', 'gap', 'exit', 'gate', 'yard', 'guide', 'seam'].includes(s.kind), s.kind);
    }
  }
  // прямой: 219 -> короткие ступени у выхода из 219 (слой palace, явный text) -> северный коридор 64 ->
  // порог (1653,296) -> шов -> врезка [193,245] (короткие ступени у лестницы Д) -> x193 -> 294
  assert.equal(fwd.steps[0].from, 'p:64:219');
  assert.equal(fwd.steps[0].to, 'j:106:links_palN');
  assert.match(fwd.steps[0].title, /ступен/iu, '219: явный текст коротких ступеней (слой palace)');
  assert.match(fwd.steps[0].title, /219/, '219: ориентир выхода');
  assert.equal(fwd.steps[0].detail, 'Через переход у 219 в северное крыло.');
  assert.equal(fwd.steps[1].from, 'j:106:links_palN');
  assert.equal(fwd.steps[1].to, 'p:106:294');
  assert.equal(fwd.steps[1].title, 'Пройдите короткие ступени у лестницы Д в северное крыло.');
  assert.equal(fwd.steps[1].detail, 'Идите к аудитории 294. По северному крылу.');
  assert.deepEqual(fwd.steps[0].points[0], to9102(64, 1614, 500));
  assert.deepEqual(fwd.steps[0].points[fwd.steps[0].points.length - 1], seamPoint);
  assert.deepEqual(fwd.steps[1].points[0], seamPoint);
  assert.deepEqual(fwd.steps[1].points[fwd.steps[1].points.length - 1], to9102(106, 858, 1920));
  const w64 = fwd.steps[0].points;
  for (const p of [[1655, 500], [1654, 310], [1653, 296], [1640.5, 214]]) {
    assert.ok(hasPoint(w64, to9102(64, p[0], p[1])), `ход 64 должен проходить через ${p}`);
  }
  assert.ok(!hasPoint(w64, to9102(64, 1596, 215)), 'не через 201а');
  const w106 = fwd.steps[1].points;
  for (const p of [[193, 190], [193, 212], [193, 245], [193, 1568], [193, 1745],
    [345, 1745], [345, 1907], [858, 1920]]) {
    assert.ok(hasPoint(w106, to9102(106, p[0], p[1])), `ход 106 должен проходить через ${p}`);
  }
  // обратный: 294 -> cg0 -> [345,1907] -> развилка -> x193 -> врезка [193,245] -> шов -> 64 -> 219
  assert.equal(rev.steps[0].from, 'p:106:294');
  assert.equal(rev.steps[0].to, 'j:64:links_palN');
  assert.equal(rev.steps[0].title, 'По коротким ступеням у лестницы Д пройдите в сторону дворца.');
  assert.equal(rev.steps[0].detail, 'По северному коридору во дворец.');
  assert.equal(rev.steps[1].from, 'j:64:links_palN');
  assert.equal(rev.steps[1].to, 'p:64:219');
  assert.match(rev.steps[1].title, /ступен/iu, '219: явный текст коротких ступеней у входа (слой palace)');
  assert.match(rev.steps[1].title, /219/, '219: ориентир входа');
  assert.equal(rev.steps[1].detail, 'Идите к аудитории 219. По дворцу.');
  assert.deepEqual(rev.steps[0].points[0], to9102(106, 858, 1920));
  assert.deepEqual(rev.steps[0].points[rev.steps[0].points.length - 1], seamPoint);
  assert.deepEqual(rev.steps[1].points[0], seamPoint);
  assert.deepEqual(rev.steps[1].points[rev.steps[1].points.length - 1], to9102(64, 1614, 500));
  for (const p of [[193, 1745], [193, 1568], [193, 245], [193, 212], [193, 190],
    [345, 1745], [345, 1907]]) {
    assert.ok(hasPoint(rev.steps[0].points, to9102(106, p[0], p[1])), `обратный 106 через ${p}`);
  }
  for (const p of [[1640.5, 214], [1653, 296], [1654, 310], [1655, 500], [1614, 500]]) {
    assert.ok(hasPoint(rev.steps[1].points, to9102(64, p[0], p[1])), `обратный 64 через ${p}`);
  }
});

test('9102: ближайшие пары 64 (253/253.1/255/257/259/260) — walk-only в обе стороны', () => {
  for (const [a, b, xa, xb] of [
    ['253', '253.1', 1142, 996], ['253.1', '255', 996, 924], ['255', '257', 924, 705],
    ['257', '259', 705, 607], ['259', '260', 607, 479],
  ]) {
    for (const [from, xf, to, xt] of [[a, xa, b, xb], [b, xb, a, xa]]) {
      const r = planJourney(index, [`p:64:${from}`, `p:64:${to}`]);
      assert.equal(r.status, 'ok', `${from}->${to}: ${r.message}`);
      assert.deepEqual(r.steps.map((s) => s.kind), ['walk'], `${from}->${to}`);
      assert.deepEqual(r.steps.map((s) => s.level), [9102], `${from}->${to}`);
      assert.deepEqual(r.steps[0].points[0], to9102(64, xf, 785), `${from} старт`);
      assert.deepEqual(r.steps[0].points[r.steps[0].points.length - 1], to9102(64, xt, 785), `${to} финиш`);
    }
  }
});

test('9102: ближайшие пары 106 (279/281/277/272а/282/280/278) — walk-only в обе стороны', () => {
  const pts = { '272а': [3515, 3213], 277: [3729, 2829], 279: [3716, 3042], 281: [3716, 3254],
    282: [2018, 3213], 280: [2155, 3213], 278: [2612, 3213] };
  for (const [a, b] of [['279', '281'], ['279', '277'], ['277', '272а'], ['281', '272а'],
    ['282', '280'], ['280', '278'], ['278', '272а'], ['282', '279'], ['280', '277']]) {
    for (const [from, to] of [[a, b], [b, a]]) {
      const r = planJourney(index, [`p:106:${from}`, `p:106:${to}`]);
      assert.equal(r.status, 'ok', `${from}->${to}: ${r.message}`);
      assert.deepEqual(r.steps.map((s) => s.kind), ['walk'], `${from}->${to}`);
      assert.deepEqual(r.steps.map((s) => s.level), [9102], `${from}->${to}`);
      const pp = r.steps[0].points;
      assert.deepEqual(pp[0], to9102(106, pts[from][0], pts[from][1]), `${from} старт`);
      assert.deepEqual(pp[pp.length - 1], to9102(106, pts[to][0], pts[to][1]), `${to} финиш`);
    }
  }
});

test('9102: 106 — оси и подходы (В, Б, 281.1 без двери); 64 — 219/225 не отрезаны', () => {
  // В [1743,3156] -> [1743,3207] -> ось y3268; Б [3540,2828] -> ось x3652 (ax277 [3652,2829])
  assert.deepEqual(nodePoint('j:106:ex-vbase'), [1743, 3268]);
  assert.deepEqual(nodePoint('j:106:ex-ax277'), [3652, 2829]);
  assert.deepEqual(nodePoint('j:106:ex-ax279'), [3652, 3042]);
  assert.deepEqual(nodePoint('j:106:ex-ax281'), [3652, 3254]);
  assert.deepEqual(nodePoint('j:106:ex-ax272a'), [3515, 3268]);
  assert.deepEqual(nodePoint('j:106:ex-ax282'), [2018, 3268]);
  assert.deepEqual(nodePoint('j:106:ex-ax280'), [2155, 3268]);
  assert.deepEqual(nodePoint('j:106:ex-ax278'), [2612, 3268]);
  // 64: 219 и 225 доступны из общего коридора через изгиб [1627,659] (не отрезаны), 201а не участвует
  for (const rid of ['219', '225']) {
    const r = planJourney(index, [`p:64:${rid}`, 'p:64:253']);
    assert.equal(r.status, 'ok', `${rid}↔253: ${r.message}`);
    assert.ok(r.steps.every((s) => s.kind === 'walk' && s.level === 9102), rid);
    assert.ok(r.steps.every((s) => s.from !== 'p:64:201а' && s.to !== 'p:64:201а'), rid);
    assert.ok(r.steps.every((s) => s.to !== `p:64:${rid}` || s.from !== 'p:64:201а'), rid);
  }
  // 281.1 остаётся plan: маршрут к ней не ok (нет двери)
  const r2811 = planJourney(index, ['p:106:279', 'p:106:281.1']);
  assert.notEqual(r2811.status, 'ok');
});
