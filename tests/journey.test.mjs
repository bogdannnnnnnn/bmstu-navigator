// Синтетические unit-тесты чистого модуля маршрутов navigator/public/js/journey.js.
// Запуск: node --test navigator/tests/journey.test.mjs (или из navigator/: node --test tests/).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildJourneyIndex, searchJourney, planJourney, journeyPoint } from '../public/js/journey.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

const ATLAS = {
  buildings: [
    { id: 19, name: 'Высотка', block: 'A1 ГУК', levels: [{ id: 78, label: '4' }, { id: 75, label: '1' }] },
    { id: 20, name: 'УЛК', block: 'E1 УЛК', levels: [{ id: 97, label: '10' }, { id: 99, label: '10' }, { id: 92, label: '4' }] },
    { id: 21, name: 'Северное крыло', block: 'A1 ГУК', levels: [{ id: 103, label: '4' }, { id: 106, label: '2' }] },
    { id: 22, name: 'Южное крыло', block: 'A1 ГУК', levels: [{ id: 121, label: '4' }] },
  ],
};

// Синтетическая склейка с простыми коэффициентами:
//   121 -> [2x, 100 + 2y], 78 -> [1000 + x, 100 + y], 103 -> [2000 + 3x, 100 + 3y] (уровень 9104)
//   106 -> [5000 + x, y] (уровень 9102)
const COMPS = {
  composites: [
    {
      id: 9104,
      floor: 4,
      label: '4 этаж · 3 секции',
      parts: [
        { role: 'south', level: 121, scale: 2, offset: [0, 100] },
        { role: 'tower', level: 78, scale: 1, offset: [1000, 100] },
        { role: 'north', level: 103, scale: 3, offset: [2000, 100] },
      ],
    },
    {
      id: 9102,
      floor: 2,
      label: '2 этаж · 3 секции',
      parts: [{ role: 'north', level: 106, scale: 1, offset: [5000, 0] }],
    },
  ],
};

const room = (id, sheet, point, label, building, extra = {}) => ({
  id,
  sheet,
  point,
  kind: 'room',
  label,
  center: [point[0] + 5, point[1] + 5],
  building,
  access: 'door',
  aliases: [`ауд. ${label}`],
  ...extra,
});

const junction = (id, sheet, point) => ({ id, sheet, point, kind: 'junction' });

function makeMainChunks() {
  const guk = {
    nodes: [
      room('p:103:420', 103, [300, 400], '420', 21),
      room('p:103:421', 103, [300, 420], '421', 21),
      room('p:121:420ю', 121, [40, 50], '420ю', 22),
      room('p:121:427ю', 121, [60, 70], '427ю', 22),
      room('p:78:433', 78, [200, 300], '433', 19),
      room('p:106:219', 106, [200, 150], '219', 21),
      {
        id: 'p:103:plan2',
        sheet: 103,
        point: [50, 60],
        kind: 'room',
        label: 'Витрина',
        center: [50, 60],
        building: 21,
        access: 'plan',
        aliases: [],
      },
      junction('j:103:1', 103, [400, 400]),
      junction('j:103:2', 103, [500, 400]),
      junction('j:121:1', 121, [50, 80]),
      junction('j:78:1', 78, [220, 300]),
      junction('j:106:1', 106, [150, 120]),
      { id: 's:103:arc', sheet: 103, point: [350, 350], kind: 'stairs', label: 'Лестница у 432' },
      { id: 's:106:arc', sheet: 106, point: [100, 100], kind: 'stairs', label: 'Лестница у 432 · 2 этаж' },
      { id: 'l:103:hall', sheet: 103, point: [360, 360], kind: 'lift', label: 'Лифт у 432' },
      { id: 'l:106:hall', sheet: 106, point: [120, 110], kind: 'lift', label: 'Лифт · 2 этаж' },
      { id: 'e:103:exit', sheet: 103, point: [380, 450], kind: 'entrance', label: 'Выход к проходной №1', building: 21 },
    ],
    edges: [
      { a: 'p:103:420', b: 'j:103:1', kind: 'walk', via: [] },
      { a: 'p:103:421', b: 'j:103:1', kind: 'walk', via: [[350, 410]] },
      { a: 'j:103:1', b: 'j:103:2', kind: 'walk', via: [[450, 400]] },
      { a: 'j:103:2', b: 'j:121:1', kind: 'seam' },
      { a: 'j:121:1', b: 'p:121:427ю', kind: 'walk' },
      { a: 'j:121:1', b: 'p:121:420ю', kind: 'walk' },
      { a: 'j:103:2', b: 'j:78:1', kind: 'seam' },
      { a: 'j:78:1', b: 'p:78:433', kind: 'walk' },
      { a: 'j:103:1', b: 's:103:arc', kind: 'walk' },
      { a: 'j:103:1', b: 'l:103:hall', kind: 'walk' },
      { a: 'j:103:1', b: 'e:103:exit', kind: 'walk' },
      {
        a: 's:103:arc', b: 's:106:arc', kind: 'stairs',
        text: 'Спуститесь на 2 этаж.', back: 'Поднимитесь на 4 этаж.',
      },
      {
        a: 'l:103:hall', b: 'l:106:hall', kind: 'lift',
        text: 'Спуститесь на лифте на 2 этаж.', back: 'Поднимитесь на лифте на 4 этаж.',
      },
      { a: 's:106:arc', b: 'j:106:1', kind: 'walk' },
      { a: 'l:106:hall', b: 'j:106:1', kind: 'walk' },
      { a: 'j:106:1', b: 'p:106:219', kind: 'walk' },
      {
        a: 'e:103:exit', b: 'b:19', kind: 'exit',
        text: 'Выйдите из ГУК к проходной №1.', back: 'Войдите в ГУК через проходную №1.',
      },
    ],
  };

  const street = {
    nodes: [
      { id: 'b:19', sheet: 0, point: [0, 0], kind: 'building', building: 19, label: 'ГУК', aliases: ['Главное учебное здание', 'проходная №1'] },
      { id: 'b:20', sheet: 0, point: [300, -200], kind: 'building', building: 20, label: 'УЛК', aliases: ['Учебно-лабораторный корпус'] },
      { id: 'b:47', sheet: 0, point: [-150, 80], kind: 'building', building: 47, label: 'Квантум Парк' },
      { id: 'b:12', sheet: 0, point: [-300, -250], kind: 'building', building: 12, label: 'Э' },
      junction('j:0:1', 0, [100, -60]),
      junction('j:0:2', 0, [200, -130]),
    ],
    edges: [
      { a: 'b:19', b: 'j:0:1', kind: 'street', via: [[60, -30]] },
      { a: 'j:0:1', b: 'j:0:2', kind: 'street', via: [[150, -95]] },
      { a: 'j:0:2', b: 'b:20', kind: 'street' },
      { a: 'b:47', b: 'j:0:1', kind: 'street' },
    ],
  };

  const ulk = {
    nodes: [
      room('p:97:1015л', 97, [100, 100], '1015л', 20),
      { id: 'e:97:vestibule', sheet: 97, point: [50, 50], kind: 'entrance', label: 'Вестибюль УЛК', building: 20 },
      junction('j:97:1', 97, [80, 80]),
      {
        id: 'p:97:plan', sheet: 97, point: [300, 300], kind: 'room', label: '1020',
        center: [300, 300], building: 20, access: 'plan', aliases: [],
      },
    ],
    edges: [
      { a: 'p:97:1015л', b: 'j:97:1', kind: 'walk' },
      { a: 'j:97:1', b: 'e:97:vestibule', kind: 'walk' },
      {
        a: 'e:97:vestibule', b: 'b:20', kind: 'exit',
        text: 'Выйдите из УЛК к остановке.', back: 'Войдите в УЛК с улицы.',
      },
    ],
  };

  return [guk, street, ulk];
}

function mainIndex() {
  return buildJourneyIndex(makeMainChunks(), ATLAS, COMPS);
}

const STEP_KINDS = new Set(['walk', 'street', 'stairs', 'lift', 'exit', 'guide', 'gap', 'stop']);
const NON_GRAPHIC = new Set(['stairs', 'lift', 'exit', 'guide', 'gap', 'stop']);

function assertStepShape(index, step) {
  assert.deepEqual(Object.keys(step).sort(), ['detail', 'from', 'kind', 'level', 'points', 'title', 'to']);
  assert.ok(STEP_KINDS.has(step.kind), `неизвестный kind шага: ${step.kind}`);
  assert.equal(typeof step.title, 'string');
  assert.ok(step.title.length > 0, 'title не должен быть пустым');
  assert.equal(typeof step.detail, 'string');
  assert.equal(typeof step.from, 'string');
  assert.equal(typeof step.to, 'string');
  assert.ok(index.byId.has(step.from), `from ${step.from} должен быть узлом`);
  assert.ok(index.byId.has(step.to), `to ${step.to} должен быть узлом`);
  assert.ok(typeof step.level === 'number' && Number.isFinite(step.level));
  assert.ok(Array.isArray(step.points));
  for (const p of step.points) {
    assert.ok(Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]));
  }
  if (NON_GRAPHIC.has(step.kind)) {
    assert.ok(step.points.length <= 1, `${step.kind}: неграфический шаг не должен рисовать линию`);
  } else {
    assert.ok(step.points.length >= 2, `${step.kind}: графический шаг должен иметь линию`);
  }
  if (step.kind === 'street') assert.equal(step.level, 0);
}

function assertRouteShape(index, route) {
  assert.ok(['ok', 'partial', 'none', 'same'].includes(route.status));
  assert.ok(Array.isArray(route.steps));
  assert.equal(typeof route.message, 'string');
  assert.ok(route.message.length > 0);
  for (const step of route.steps) assertStepShape(index, step);
  const allText = [route.message, ...route.steps.flatMap((s) => [s.title, s.detail])].join(' ');
  assert.doesNotMatch(allText, /МГН|маломобил|безбарьер|доступн/i);
}

/* -------------------------------------------------------------------------- */
/* buildJourneyIndex + journeyPoint                                            */
/* -------------------------------------------------------------------------- */

test('buildJourneyIndex: byId, рёбра в обе стороны, склейки и journeyPoint', () => {
  const index = mainIndex();
  assert.ok(index.byId instanceof Map);
  assert.equal(index.byId.size, 27);
  assert.equal(index.defects.length, 0, JSON.stringify(index.defects));
  assert.equal(index.edges.length, 24);

  const n420 = index.byId.get('p:103:420');
  assert.deepEqual(journeyPoint(index, n420), { level: 9104, point: [2900, 1300] });
  assert.deepEqual(journeyPoint(index, index.byId.get('p:121:427ю')), { level: 9104, point: [120, 240] });
  assert.deepEqual(journeyPoint(index, index.byId.get('p:78:433')), { level: 9104, point: [1200, 400] });
  assert.deepEqual(journeyPoint(index, index.byId.get('p:106:219')), { level: 9102, point: [5200, 150] });
  assert.deepEqual(journeyPoint(index, index.byId.get('p:97:1015л')), { level: 97, point: [100, 100] });
  assert.deepEqual(journeyPoint(index, index.byId.get('b:19')), { level: 0, point: [0, 0] });
  // Поддержка передачи id строкой и защита от мусора.
  assert.deepEqual(journeyPoint(index, 'p:103:420'), { level: 9104, point: [2900, 1300] });
  assert.deepEqual(journeyPoint(index, null), { level: null, point: null });
});

test('journeyPoint: реальный composites.json (121/78/103/62/66 → 9104/9101, офсеты и повороты по joints.md)', () => {
  const realComps = JSON.parse(fs.readFileSync(path.join(root, 'public/data/composites.json'), 'utf8'));
  const realAtlas = JSON.parse(fs.readFileSync(path.join(root, 'public/atlas/index.json'), 'utf8'));
  const index = buildJourneyIndex([{
    nodes: [
      room('r1', 121, [877, 375], '427ю', 22),
      room('r2', 78, [1000, 1000], '433', 19),
      room('r3', 103, [300, 400], '420', 21),
      { id: 'r4', sheet: 0, point: [-70, -91], kind: 'building', building: 19, label: 'ГУК' },
      room('r5', 97, [10, 20], 'X', 20),
      { id: 'r6', sheet: 84, point: [3, 4], kind: 'junction' },
      room('r7', 62, [100, 200], '314', 15),
      room('r8', 66, [100, 200], '101', 17),
    ],
    edges: [],
  }], realAtlas, realComps);

  // Реальные офсеты/масштабы/повороты частей по .studio/nav-ref/p2/joints.md
  // (dx=460 и dy этажа у трёх прежних секций; дворец 180°, Дом физики 270°).
  const byId = new Map(realComps.composites.map((c) => [Number(c.id), c]));
  const part = (cid, role) => byId.get(cid).parts.find((p) => p.role === role);
  assert.equal(byId.get(9104).parts.length, 4);
  assert.equal(byId.get(9101).parts.length, 5);
  assert.equal(part(9104, 'south').level, 121);
  assert.equal(part(9104, 'south').scale, 1.72);
  assert.deepEqual(part(9104, 'south').offset, [460, 2946.38]);
  assert.equal(part(9104, 'south').rotate ?? 0, 0);
  assert.equal(part(9104, 'tower').scale, 1);
  assert.deepEqual(part(9104, 'tower').offset, [7253.48, 4242.58]);
  assert.equal(part(9104, 'north').scale, 1.714);
  assert.deepEqual(part(9104, 'north').offset, [10264.37, 2520]);
  assert.equal(part(9104, 'club').level, 69);
  assert.equal(part(9104, 'club').rotate, 270);
  assert.equal(part(9104, 'club').scale, 0.89);
  assert.deepEqual(part(9104, 'club').offset, [15930, 0]);

  const table = {
    9101: { dy: 5980, palace: [62, 180, 4.115, 51.95, 0], club: [66, 270, 0.917, 15455, 3725] },
    9102: { dy: 5940, palace: [64, 180, 4.075, 86.25, 0], club: [67, 270, 0.924, 15296, 3704] },
    9103: { dy: 5940, palace: [111, 180, 4.12, 47.56, 0], club: [68, 270, 0.919, 15347, 3710] },
    9104: { dy: 2520, palace: null, club: [69, 270, 0.89, 15930, 0] },
    9105: { dy: 2490, palace: null, club: [70, 270, 0.89, 15545, 0] },
  };
  for (const [cidStr, spec] of Object.entries(table)) {
    const cid = Number(cidStr);
    const comp = byId.get(cid);
    assert.ok(comp, `склейка ${cid}`);
    for (const role of ['south', 'tower', 'north']) {
      const p = part(cid, role);
      assert.ok(p, `${cid}:${role}`);
      assert.ok(p.offset[0] >= 460, `${cid}:${role}: dx=460 должен входить в offset`);
      assert.equal(p.rotate ?? 0, 0, `${cid}:${role}: старые секции без поворота`);
    }
    assert.equal(comp.parts.length, spec.palace ? 5 : 4);
    if (spec.palace) {
      const p = part(cid, 'palace');
      assert.deepEqual([p.level, p.rotate, p.scale, p.offset[0], p.offset[1]], spec.palace);
    }
    const cl = part(cid, 'club');
    assert.deepEqual([cl.level, cl.rotate, cl.scale, cl.offset[0], cl.offset[1]], spec.club);
  }
  // Три прежние секции: сдвиг dx=460 и dy этажа относительно старых offset (9101..9105).
  assert.deepEqual(part(9101, 'south').offset, [460, 6495.74]);
  assert.deepEqual(part(9101, 'tower').offset, [6882.89, 8295.92]);
  assert.deepEqual(part(9101, 'north').offset, [9885.84, 5980]);
  assert.deepEqual(part(9105, 'tower').offset, [6878, 4212.58]);
  assert.deepEqual(part(9105, 'north').offset, [9888.89, 2490]);

  assert.deepEqual(journeyPoint(index, 'r1'), { level: 9104, point: [1968.44, 3591.38] });
  assert.deepEqual(journeyPoint(index, 'r2'), { level: 9104, point: [8253.48, 5242.58] });
  assert.deepEqual(journeyPoint(index, 'r3'), { level: 9104, point: [10778.57, 3205.6] });
  assert.deepEqual(journeyPoint(index, 'r4'), { level: 0, point: [-70, -91] });
  assert.deepEqual(journeyPoint(index, 'r5'), { level: 97, point: [10, 20] });
  // 84 не входит в склейки, остаётся одиночным листом.
  assert.deepEqual(journeyPoint(index, 'r6'), { level: 84, point: [3, 4] });
  // Повёрнутые части 9101: дворец (rotate 180, scale 4.115, offset [51.95,0]) и
  // Дом физики (rotate 270, scale 0.917, offset [15455,3725]); w/h из atlas.
  // r7 [100,200] на листе 62 (w=4096,h=1636): (4096−100, 1636−200)=(3996,1436).
  assert.deepEqual(journeyPoint(index, 'r7'), { level: 9101, point: [16495.49, 5909.14] });
  // r8 [100,200] на листе 66 (w=3037,h=1544): (y, w−x)=(200,2937).
  assert.deepEqual(journeyPoint(index, 'r8'), { level: 9101, point: [15638.4, 6418.23] });
});

test('buildJourneyIndex: отсутствие групп и документов не роняет модуль', () => {
  const index = buildJourneyIndex([null, undefined, { nodes: [] }], undefined, undefined);
  assert.equal(index.byId.size, 0);
  assert.ok(index.defects.some((d) => d.code === 'missing-chunk'));
  assert.ok(index.defects.some((d) => d.code === 'atlas-missing'));
  assert.ok(index.defects.some((d) => d.code === 'composites-missing'));
  assert.deepEqual(searchJourney(index, '420'), []);
  assert.equal(planJourney(index, ['a', 'b']).status, 'none');

  const badDocs = buildJourneyIndex([], { buildings: 'нет' }, { composites: 'нет' });
  assert.ok(badDocs.defects.some((d) => d.code === 'atlas-invalid'));
  assert.ok(badDocs.defects.some((d) => d.code === 'composites-invalid'));

  const empty = buildJourneyIndex(undefined, ATLAS, { composites: [] });
  assert.equal(empty.byId.size, 0);
  assert.ok(empty.defects.some((d) => d.code === 'chunks-invalid'));
});

test('buildJourneyIndex: дефектные узлы и рёбра фиксируются и не попадают в граф', () => {
  const index = buildJourneyIndex([
    {
      nodes: [
        junction('n1', 1, [0, 0]),
        junction('n2', 2, [0, 0]),
        junction('n3', 1, [1, 1]),
        junction('n4', 121, [0, 0]),
        junction('n5', 78, [0, 0]),
        junction('n6', 121, [2, 2]),
        junction('st1', 0, [0, 0]),
        junction('st2', 0, [5, 5]),
        { id: 'rm', sheet: 1, point: [3, 3], kind: 'room', label: 'R', center: [3, 3] },
      ],
      edges: [
        { a: 'n1', b: 'n2', kind: 'walk' },                          // walk-cross-sheet
        { a: 'st1', b: 'st2', kind: 'walk' },                        // walk-on-street
        { a: 'n1', b: 'n3', kind: 'street' },                        // street-outside
        { a: 'n1', b: 'n2', kind: 'seam' },                          // seam-not-composite
        { a: 'n4', b: 'n5', kind: 'seam', via: [[1, 1]] },           // seam-with-via
        { a: 'n4', b: 'n6', kind: 'seam' },                          // seam-same-sheet
        { a: 'n1', b: 'n3', kind: 'stairs', text: 'x', back: 'y' },  // vertical-same-sheet
        { a: 'st1', b: 'n1', kind: 'stairs', text: 'x', back: 'y' }, // vertical-on-street
        { a: 'n1', b: 'n3', kind: 'exit', text: 'x', back: 'y' },    // exit-not-street
        { a: 'n1', b: 'n3', kind: 'guide', text: 'только text' },    // missing-text
        { a: 'n1', b: 'rm', kind: 'walk', via: 'bad' },              // bad-via
        { a: 'n1', b: 'n1', kind: 'walk' },                          // self-edge
        { a: 'n1', b: 'missing', kind: 'walk' },                     // unknown-node
        // Валидные рёбра:
        { a: 'n4', b: 'n5', kind: 'seam' },
        { a: 'n1', b: 'n4', kind: 'stairs', text: 'x', back: 'y' },
        { a: 'st1', b: 'n1', kind: 'exit', text: 'Выход', back: 'Вход' },
        { a: 'n1', b: 'n3', kind: 'guide', text: 'Ориентир', back: 'Обратно' },
        { a: 'n1', b: 'n3', kind: 'walk' },
      ],
    },
  ], ATLAS, COMPS);

  const codes = new Set(index.defects.map((d) => d.code));
  for (const code of [
    'walk-cross-sheet', 'walk-on-street', 'street-outside', 'seam-not-composite', 'seam-with-via',
    'seam-same-sheet', 'vertical-same-sheet', 'vertical-on-street', 'exit-not-street', 'missing-text',
    'bad-via', 'self-edge', 'unknown-node',
  ]) {
    assert.ok(codes.has(code), `ожидался дефект ${code}`);
  }
  assert.equal(index.edges.length, 5);
  for (const e of index.edges) {
    assert.ok(index.byId.has(e.a) && index.byId.has(e.b));
    assert.notEqual(e.a, e.b);
  }
  // Невалидное ребро не создало смежности.
  assert.equal(index.adj.get('n1').filter((r) => r.to === 'n2').length, 0);
  assert.equal(index.adj.get('st2').length, 0);
});

test('buildJourneyIndex: дубликаты, битые узлы и неполные данные соседней группы', () => {
  const index = buildJourneyIndex([
    null,
    {
      nodes: [
        room('p:1:a', 1, [0, 0], 'A', undefined),
        room('p:1:a', 1, [5, 5], 'A-дубль', undefined),
        { id: 'p:1:bad', sheet: 1, point: ['x', 2], kind: 'room', label: 'Bad', center: [0, 0] },
        { id: 'p:1:nocenter', sheet: 1, point: [7, 0], kind: 'room', label: 'C' },
        junction('j:1:1', 1, [5, 0]),
        room('p:1:b', 1, [10, 0], 'B', undefined),
      ],
      edges: [
        { a: 'p:1:a', b: 'j:1:1', kind: 'walk' },
        { a: 'j:1:1', b: 'p:1:b', kind: 'walk' },
        { a: 'j:1:1', b: 'unknown:x', kind: 'walk' },
        { a: 'j:1:1', b: 'p:1:b', kind: 'teleport' },
        { a: 'p:1:a', b: 'j:1:1', kind: 'walk', via: [[1, 'bad']] },
      ],
    },
    {
      nodes: [
        { id: 's:2:a', sheet: 2, point: [0, 0], kind: 'stairs', label: 'Лестница' },
        { id: 's:3:a', sheet: 3, point: [0, 0], kind: 'stairs', label: 'Лестница' },
      ],
      edges: [
        { a: 's:2:a', b: 's:3:a', kind: 'stairs', text: 'Спуститесь.' },
      ],
    },
    undefined,
  ], undefined, undefined);

  assert.equal(index.byId.get('p:1:a').label, 'A');
  assert.equal(index.byId.has('p:1:bad'), false);
  assert.equal(index.byId.has('p:1:nocenter'), true);
  assert.equal(index.byId.has('s:2:a'), true);
  assert.equal(index.byId.has('s:3:a'), true);
  assert.equal(index.edges.length, 2);
  const codes = index.defects.map((d) => d.code);
  for (const code of [
    'missing-chunk', 'atlas-missing', 'composites-missing', 'duplicate-node', 'bad-node-point',
    'room-missing-center', 'unknown-node', 'bad-edge-kind', 'bad-via', 'missing-text',
  ]) {
    assert.ok(codes.includes(code), `ожидался дефект ${code}`);
  }
  // Битая лестница без back не должна связать этажи.
  assert.equal(index.adj.get('s:2:a').length, 0);
  assert.equal(index.adj.get('s:3:a').length, 0);

  const ok = planJourney(index, ['p:1:a', 'p:1:b']);
  assert.equal(ok.status, 'ok');
  assert.equal(ok.steps.length, 1);
  assert.equal(ok.steps[0].from, 'p:1:a');
  assert.equal(ok.steps[0].to, 'p:1:b');
  assert.deepEqual(ok.steps[0].points, [[0, 0], [5, 0], [10, 0]]);
  assertRouteShape(index, ok);

  const blocked = planJourney(index, ['p:1:a', 's:2:a']);
  assert.equal(blocked.status, 'none');
  assert.deepEqual(blocked.steps, []);
  assert.match(blocked.message, /Лестница/);
  assert.match(blocked.message, /не соединена/);
  assert.doesNotMatch(blocked.message, /s:2:a|p:1:a/, 'служебные id не выводятся для корректных refs');
  assertRouteShape(index, blocked);
});

/* -------------------------------------------------------------------------- */
/* searchJourney                                                               */
/* -------------------------------------------------------------------------- */

function makeSearchIndex() {
  return buildJourneyIndex([{
    nodes: [
      room('p:103:420', 103, [1, 1], '420', 21),
      room('p:121:420ю', 121, [2, 2], '420ю', 22),
      room('p:99:1015л', 99, [3, 3], '1015л', 20),
      room('p:99:822л', 99, [3, 4], '822л', 20),
      { id: 'j:103:x', sheet: 103, point: [4, 4], kind: 'junction', label: '420' },
      { id: 's:103:a', sheet: 103, point: [5, 5], kind: 'stairs', label: 'Лестница у 420' },
      { id: 'e:103:e', sheet: 103, point: [6, 6], kind: 'entrance', label: '420 вход' },
      { id: 'b:19', sheet: 0, point: [0, 0], kind: 'building', building: 19, label: 'ГУК', aliases: ['Главное учебное здание', 'проходная №1'] },
      { id: 'b:20', sheet: 0, point: [10, 10], kind: 'building', building: 20, label: 'УЛК', aliases: ['Учебно-лабораторный корпус'] },
      { id: 'poi:phys', sheet: 103, point: [7, 7], kind: 'poi', label: 'Дом физики', aliases: ['маятник Фуко'], building: 21 },
    ],
    edges: [],
  }], ATLAS, COMPS);
}

test('searchJourney: 420 ≠ 420ю, точные совпадения сверху, служебные узлы не засоряют список', () => {
  const index = makeSearchIndex();
  const ids = (text, limit) => searchJourney(index, text, limit).map((n) => n.id);

  const r420 = searchJourney(index, '420');
  assert.equal(r420[0].id, 'p:103:420');
  assert.ok(r420.some((n) => n.id === 'p:121:420ю'), 'частичное совпадение 420ю может быть ниже');
  assert.ok(!r420.some((n) => n.id === 'j:103:x' || n.id === 's:103:a' || n.id === 'e:103:e'));
  assert.ok(r420.findIndex((n) => n.id === 'p:103:420') < r420.findIndex((n) => n.id === 'p:121:420ю'));

  const r420yu = searchJourney(index, '420ю');
  assert.equal(r420yu[0].id, 'p:121:420ю');
  assert.ok(!r420yu.some((n) => n.id === 'p:103:420'), '420 не должен находиться по запросу 420ю');

  assert.equal(searchJourney(index, 'ауд. 420')[0].id, 'p:103:420');
  assert.equal(searchJourney(index, '1015')[0].id, 'p:99:1015л');
  assert.equal(searchJourney(index, '1015л')[0].id, 'p:99:1015л');
  assert.equal(searchJourney(index, '822л')[0].id, 'p:99:822л');
  assert.equal(searchJourney(index, 'улк')[0].id, 'b:20');
  assert.equal(searchJourney(index, 'Учебно-лабораторный корпус')[0].id, 'b:20');
  assert.equal(searchJourney(index, 'дом физики')[0].id, 'poi:phys');
  assert.equal(searchJourney(index, 'маятник фуко')[0].id, 'poi:phys');

  for (const node of searchJourney(index, '420', 2)) {
    assert.ok(['room', 'building', 'poi'].includes(node.kind));
  }
  assert.equal(searchJourney(index, '420', 2).length, 2);
  assert.deepEqual(searchJourney(index, '420', 0), []);
  assert.deepEqual(searchJourney(index, '   '), []);
  assert.deepEqual(searchJourney(index, 'нет-такого-номера'), []);
});

/* -------------------------------------------------------------------------- */
/* planJourney: сквозные сценарии                                              */
/* -------------------------------------------------------------------------- */

test('planJourney: смена уровня 420 → 219, по умолчанию лестница, обратно text/back', () => {
  const index = mainIndex();
  const route = planJourney(index, ['p:103:420', 'p:106:219']);
  assertRouteShape(index, route);
  assert.equal(route.status, 'ok');
  assert.deepEqual(route.steps.map((s) => s.kind), ['walk', 'stairs', 'walk']);

  const walk1 = route.steps[0];
  assert.equal(walk1.level, 9104);
  assert.equal(walk1.from, 'p:103:420');
  assert.equal(walk1.to, 's:103:arc');
  assert.deepEqual(walk1.points[0], [2900, 1300]);
  assert.deepEqual(walk1.points[walk1.points.length - 1], [3050, 1150]);
  assert.match(walk1.title, /420/);

  const stairs = route.steps[1];
  assert.equal(stairs.kind, 'stairs');
  assert.equal(stairs.title, 'Спуститесь на 2 этаж.');
  assert.equal(stairs.level, 9102, 'шаг лестницы показывается на уровне прибытия');
  assert.deepEqual(stairs.points, [[5100, 100]]);
  assert.equal(stairs.from, 's:103:arc');
  assert.equal(stairs.to, 's:106:arc');

  const walk2 = route.steps[2];
  assert.equal(walk2.level, 9102);
  assert.equal(walk2.from, 's:106:arc');
  assert.equal(walk2.to, 'p:106:219');
  assert.deepEqual(walk2.points, [[5100, 100], [5150, 120], [5200, 150]]);

  const back = planJourney(index, ['p:106:219', 'p:103:420']);
  assertRouteShape(index, back);
  assert.equal(back.status, 'ok');
  assert.deepEqual(back.steps.map((s) => s.kind), ['walk', 'stairs', 'walk']);
  assert.equal(back.steps[1].title, 'Поднимитесь на 4 этаж.');
  assert.equal(back.steps[1].level, 9104);
  assert.deepEqual(back.steps[1].points, [[3050, 1150]]);
  assert.equal(back.steps[0].level, 9102);
  assert.equal(back.steps[2].level, 9104);
  assert.deepEqual(back.steps[0].points, [[5200, 150], [5150, 120], [5100, 100]]);
  assert.deepEqual(back.steps[2].points, [[3050, 1150], [3200, 1300], [2900, 1300]]);
}, );

test('planJourney: предпочтение лифта и симметрия обратного маршрута', () => {
  const index = mainIndex();
  const lift = planJourney(index, ['p:103:420', 'p:106:219'], { preferLift: true });
  assertRouteShape(index, lift);
  assert.equal(lift.status, 'ok');
  assert.deepEqual(lift.steps.map((s) => s.kind), ['walk', 'lift', 'walk']);
  assert.equal(lift.steps[1].title, 'Спуститесь на лифте на 2 этаж.');
  assert.equal(lift.steps[1].level, 9102);
  assert.deepEqual(lift.steps[1].points, [[5120, 110]]);

  const liftBack = planJourney(index, ['p:106:219', 'p:103:420'], { preferLift: true });
  assertRouteShape(index, liftBack);
  assert.equal(liftBack.status, 'ok');
  assert.deepEqual(liftBack.steps.map((s) => s.kind), ['walk', 'lift', 'walk']);
  assert.equal(liftBack.steps[1].title, 'Поднимитесь на лифте на 4 этаж.');
  assert.equal(liftBack.steps[1].level, 9104);
  assert.deepEqual(liftBack.steps[1].points, [[3080, 1180]]);

  // Без предпочтения и с предпочтением маршруты симметричны по шагам.
  for (const preferLift of [false, true]) {
    const f = planJourney(index, ['p:103:420', 'p:106:219'], { preferLift });
    const b = planJourney(index, ['p:106:219', 'p:103:420'], { preferLift });
    assert.deepEqual(f.steps.map((s) => s.kind), [...b.steps].reverse().map((s) => s.kind));
    assert.equal(f.steps[0].from, b.steps[b.steps.length - 1].to);
    assert.equal(f.steps[f.steps.length - 1].to, b.steps[0].from);
    for (const st of [...f.steps, ...b.steps]) assertStepShape(index, st);
  }
});

test('planJourney: улица и выходы, 420 → 1015л и обратно, сквозная группировка', () => {
  const index = mainIndex();
  const route = planJourney(index, ['p:103:420', 'p:97:1015л']);
  assertRouteShape(index, route);
  assert.equal(route.status, 'ok');
  assert.deepEqual(route.steps.map((s) => s.kind), ['walk', 'exit', 'street', 'exit', 'walk']);

  const [walk1, exit1, street, exit2, walk2] = route.steps;
  assert.equal(walk1.level, 9104);
  assert.equal(walk1.from, 'p:103:420');
  assert.equal(walk1.to, 'e:103:exit');
  assert.equal(exit1.level, 0);
  assert.equal(exit1.title, 'Выйдите из ГУК к проходной №1.');
  assert.equal(exit1.points.length, 1);
  assert.deepEqual(exit1.points, [[0, 0]]);
  assert.equal(exit1.from, 'e:103:exit');
  assert.equal(exit1.to, 'b:19');

  assert.equal(street.level, 0);
  assert.equal(street.from, 'b:19');
  assert.equal(street.to, 'b:20');
  assert.equal(street.title, 'Пройдите по улице');
  assert.match(street.detail, /ГУК/);
  assert.match(street.detail, /УЛК/);
  assert.deepEqual(street.points, [[0, 0], [60, -30], [100, -60], [150, -95], [200, -130], [300, -200]]);

  assert.equal(exit2.level, 97);
  assert.equal(exit2.title, 'Войдите в УЛК с улицы.');
  assert.equal(exit2.from, 'b:20');
  assert.equal(exit2.to, 'e:97:vestibule');
  assert.deepEqual(exit2.points, [[50, 50]]);

  assert.equal(walk2.level, 97);
  assert.equal(walk2.from, 'e:97:vestibule');
  assert.equal(walk2.to, 'p:97:1015л');
  assert.deepEqual(walk2.points, [[50, 50], [80, 80], [100, 100]]);

  const back = planJourney(index, ['p:97:1015л', 'p:103:420']);
  assertRouteShape(index, back);
  assert.equal(back.status, 'ok');
  assert.deepEqual(back.steps.map((s) => s.kind), ['walk', 'exit', 'street', 'exit', 'walk']);
  assert.equal(back.steps[1].title, 'Выйдите из УЛК к остановке.');
  assert.equal(back.steps[3].title, 'Войдите в ГУК через проходную №1.');
  assert.equal(back.steps[2].from, 'b:20');
  assert.equal(back.steps[2].to, 'b:19');
  assert.deepEqual(back.steps[2].points, [[300, -200], [200, -130], [150, -95], [100, -60], [60, -30], [0, 0]]);
});

test('planJourney: склейка 9104, шов и единый шаг по этажу; via и группировка', () => {
  const index = mainIndex();
  const route = planJourney(index, ['p:103:420', 'p:121:427ю']);
  assertRouteShape(index, route);
  assert.equal(route.status, 'ok');
  assert.deepEqual(route.steps.map((s) => s.kind), ['walk']);
  const step = route.steps[0];
  assert.equal(step.level, 9104);
  assert.equal(step.from, 'p:103:420');
  assert.equal(step.to, 'p:121:427ю');
  assert.deepEqual(step.points, [
    [2900, 1300],
    [3200, 1300],
    [3350, 1300],
    [3500, 1300],
    [100, 260],
    [120, 240],
  ]);

  const rev = planJourney(index, ['p:121:427ю', 'p:103:420']);
  assertRouteShape(index, rev);
  assert.equal(rev.status, 'ok');
  assert.deepEqual(rev.steps.map((s) => s.kind), ['walk']);
  assert.deepEqual(rev.steps[0].points, [...step.points].reverse());
  assert.match(rev.steps[0].title, /427ю/);

  const short = planJourney(index, ['p:103:420', 'p:103:421']);
  assertRouteShape(index, short);
  assert.equal(short.status, 'ok');
  assert.equal(short.steps.length, 1);
  assert.deepEqual(short.steps[0].points, [[2900, 1300], [3200, 1300], [3050, 1330], [2900, 1360]]);

  const toTower = planJourney(index, ['p:103:420', 'p:78:433']);
  assertRouteShape(index, toTower);
  assert.equal(toTower.status, 'ok');
  assert.deepEqual(toTower.steps.map((s) => s.kind), ['walk']);
  assert.equal(toTower.steps[0].level, 9104);
  assert.deepEqual(toTower.steps[0].points[toTower.steps[0].points.length - 1], [1200, 400]);
});

test('planJourney: 420 и 420ю — разные аудитории, маршрут ведёт ровно в запрошенную', () => {
  const index = mainIndex();
  const to420 = planJourney(index, ['p:103:420', 'p:121:420ю']);
  assertRouteShape(index, to420);
  assert.equal(to420.status, 'ok');
  assert.equal(to420.steps[to420.steps.length - 1].to, 'p:121:420ю');
  assert.notEqual(to420.steps[to420.steps.length - 1].to, 'p:121:427ю');

  const to427 = planJourney(index, ['p:103:420', 'p:121:427ю']);
  assert.equal(to427.status, 'ok');
  assert.equal(to427.steps[to427.steps.length - 1].to, 'p:121:427ю');
  assert.notEqual(to427.steps[to427.steps.length - 1].to, 'p:121:420ю');
  // Маршруты различаются конечной точкой и последним отрезком.
  assert.notDeepEqual(to420.steps[0].points, to427.steps[0].points);
  assert.equal(index.byId.get('p:103:420').id === index.byId.get('p:121:420ю').id, false);
});

test('planJourney: две двери комнаты — нельзя пройти через кабинет транзитом', () => {
  const index = buildJourneyIndex([{
    nodes: [
      room('p:A', 5, [0, 10], 'A', undefined),
      junction('j:1', 5, [10, 10]),
      room('p:R', 5, [20, 10], 'R', undefined),
      junction('j:2', 5, [30, 10]),
      room('p:B', 5, [40, 10], 'B', undefined),
    ],
    edges: [
      { a: 'p:A', b: 'j:1', kind: 'walk' },
      { a: 'j:1', b: 'p:R', kind: 'walk' }, // дверь 1
      { a: 'p:R', b: 'j:2', kind: 'walk' }, // дверь 2
      { a: 'j:2', b: 'p:B', kind: 'walk' },
    ],
  }], ATLAS, { composites: [] });

  // К самой комнате R можно прийти с любой из двух дверей.
  const aToR = planJourney(index, ['p:A', 'p:R']);
  assertRouteShape(index, aToR);
  assert.equal(aToR.status, 'ok');
  assert.deepEqual(aToR.steps.map((s) => s.kind), ['walk']);
  assert.equal(aToR.steps[0].to, 'p:R');
  assert.equal(aToR.steps[0].level, 5);
  assert.deepEqual(aToR.steps[0].points, [[0, 10], [10, 10], [20, 10]]);

  const bToR = planJourney(index, ['p:B', 'p:R']);
  assertRouteShape(index, bToR);
  assert.equal(bToR.status, 'ok');
  assert.equal(bToR.steps[0].from, 'p:B');
  assert.equal(bToR.steps[0].to, 'p:R');
  assert.deepEqual(bToR.steps[0].points, [[40, 10], [30, 10], [20, 10]]);

  // Сквозь комнату R в соседний кабинет B вести нельзя.
  const through = planJourney(index, ['p:A', 'p:B']);
  assertRouteShape(index, through);
  assert.equal(through.status, 'none');
  assert.deepEqual(through.steps, []);
  assert.match(through.message, /связи между ними нет/);
  assert.equal(planJourney(index, ['p:B', 'p:A']).status, 'none');
});

test('planJourney: промежуточная остановка stopover и отказ от прямой подмены', () => {
  const index = mainIndex();
  const direct = planJourney(index, ['p:103:420', 'p:97:1015л']);
  assert.equal(direct.status, 'ok');
  assert.deepEqual(direct.steps.map((s) => s.kind), ['walk', 'exit', 'street', 'exit', 'walk']);

  const via = planJourney(index, ['p:103:420', 'b:47', 'p:97:1015л']);
  assertRouteShape(index, via);
  assert.equal(via.status, 'ok');
  assert.deepEqual(via.steps.map((s) => s.kind), ['walk', 'exit', 'street', 'stop', 'street', 'exit', 'walk']);
  const stop = via.steps[3];
  assert.equal(stop.kind, 'stop');
  assert.equal(stop.from, 'b:47');
  assert.equal(stop.to, 'b:47');
  assert.equal(stop.level, 0);
  assert.deepEqual(stop.points, [[-150, 80]]);
  assert.match(stop.title, /Квантум Парк/);
  // Первая нога заканчивается на остановке, вторая начинается с неё.
  assert.equal(via.steps[2].to, 'b:47');
  assert.equal(via.steps[4].from, 'b:47');
  assert.ok(via.steps.length > direct.steps.length);

  const viaBack = planJourney(index, ['p:97:1015л', 'b:47', 'p:103:420']);
  assertRouteShape(index, viaBack);
  assert.equal(viaBack.status, 'ok');
  assert.equal(viaBack.steps.filter((s) => s.kind === 'stop').length, 1);
  assert.equal(viaBack.steps.find((s) => s.kind === 'stop').from, 'b:47');

  // Прямой путь 420 → 1015л существует, но через изолированный b:12 пройти нельзя:
  // заказ с остановкой неполный — прямую подмену не строим.
  const impossible = planJourney(index, ['p:103:420', 'b:12', 'p:97:1015л']);
  assertRouteShape(index, impossible);
  assert.equal(impossible.status, 'none');
  assert.deepEqual(impossible.steps, []);
  assert.match(impossible.message, /b:12|«Э»/);
  assert.doesNotMatch(impossible.message, /Маршрут построен/);

  // 2–5 точек: пять допустимы, шесть и одна — нет.
  const five = planJourney(index, ['p:103:420', 'b:47', 'p:97:1015л', 'b:47', 'p:103:420']);
  assertRouteShape(index, five);
  assert.equal(five.status, 'ok');
  assert.equal(five.steps.filter((s) => s.kind === 'stop').length, 3);
  assert.equal(planJourney(index, ['p:103:420']).status, 'none');
  assert.equal(planJourney(index, ['p:103:420', 'b:47', 'p:97:1015л', 'b:47', 'p:103:420', 'b:47']).status, 'none');
  assert.equal(planJourney(index, ['p:103:420', 'p:103:420']).status, 'same');
  assert.deepEqual(planJourney(index, ['p:103:420', 'p:103:420']).steps, []);
});

test('planJourney: неразмеченные участки gap дают partial и не выдаются за проверенные', () => {
  const index = mainIndex();

  // От видимой на плане аудитории в ГУК через улицу к видимой аудитории в УЛК:
  // gap до выхода/улицы, реальная улица, gap от входа до аудитории.
  const partial = planJourney(index, ['p:103:plan2', 'p:97:plan']);
  assertRouteShape(index, partial);
  assert.equal(partial.status, 'partial');
  assert.deepEqual(partial.steps.map((s) => s.kind), ['gap', 'street', 'gap']);
  assert.match(partial.message, /не проверен целиком/);

  const [gap1, street, gap2] = partial.steps;
  assert.equal(gap1.from, 'p:103:plan2');
  assert.equal(gap1.to, 'b:19');
  assert.equal(gap1.level, 0);
  assert.deepEqual(gap1.points, [[0, 0]]);
  assert.match(gap1.title + gap1.detail, /не размечен|не проверен/);

  assert.equal(street.level, 0);
  assert.equal(street.from, 'b:19');
  assert.equal(street.to, 'b:20');

  assert.equal(gap2.from, 'b:20');
  assert.equal(gap2.to, 'p:97:plan');
  assert.equal(gap2.level, 97);
  assert.deepEqual(gap2.points, [[300, 300]]);
  assert.match(gap2.title, /не размечен/);
  assert.match(gap2.detail, /не проверен/);

  // Один конец видим на плане: 420 → plan-only 1020.
  const oneSide = planJourney(index, ['p:103:420', 'p:97:plan']);
  assertRouteShape(index, oneSide);
  assert.equal(oneSide.status, 'partial');
  assert.deepEqual(oneSide.steps.map((s) => s.kind), ['walk', 'exit', 'street', 'gap']);
  assert.equal(oneSide.steps[3].to, 'p:97:plan');
  assert.equal(oneSide.steps[3].level, 97);

  const oneSideBack = planJourney(index, ['p:97:plan', 'p:103:420']);
  assertRouteShape(index, oneSideBack);
  assert.equal(oneSideBack.status, 'partial');
  assert.deepEqual(oneSideBack.steps.map((s) => s.kind), ['gap', 'street', 'exit', 'walk']);
  assert.equal(oneSideBack.steps[0].from, 'p:97:plan');
  assert.equal(oneSideBack.steps[0].to, 'b:20');
  assert.equal(oneSideBack.steps[0].level, 0);
  assert.equal(oneSideBack.steps[2].title, 'Войдите в ГУК через проходную №1.');
  assert.equal(oneSideBack.steps[2].level, 9104);
});

test('planJourney: явное ребро gap и текстовый guide', () => {
  const gapIndex = buildJourneyIndex([{
    nodes: [
      room('p:a', 1, [0, 0], 'A', undefined),
      room('p:b', 1, [10, 10], 'B', undefined),
    ],
    edges: [
      { a: 'p:a', b: 'p:b', kind: 'gap', text: 'Перейдите по указателям.', back: 'Вернитесь по указателям.' },
    ],
  }], ATLAS, { composites: [] });
  const fwd = planJourney(gapIndex, ['p:a', 'p:b']);
  assertRouteShape(gapIndex, fwd);
  assert.equal(fwd.status, 'partial');
  assert.deepEqual(fwd.steps.map((s) => s.kind), ['gap']);
  assert.equal(fwd.steps[0].title, 'Перейдите по указателям.');
  assert.equal(fwd.steps[0].level, 1);
  assert.deepEqual(fwd.steps[0].points, [[10, 10]]);
  const rev = planJourney(gapIndex, ['p:b', 'p:a']);
  assertRouteShape(gapIndex, rev);
  assert.equal(rev.status, 'partial');
  assert.equal(rev.steps[0].title, 'Вернитесь по указателям.');
  assert.deepEqual(rev.steps[0].points, [[0, 0]]);

  const guideIndex = buildJourneyIndex([{
    nodes: [
      room('p:a', 5, [0, 0], 'А', undefined),
      room('p:b', 5, [100, 0], 'Б', undefined),
    ],
    edges: [
      { a: 'p:a', b: 'p:b', kind: 'guide', text: 'Идите по указателям к Б.', back: 'Идите по указателям к А.' },
    ],
  }], ATLAS, { composites: [] });
  const guided = planJourney(guideIndex, ['p:a', 'p:b']);
  assertRouteShape(guideIndex, guided);
  assert.equal(guided.status, 'ok');
  assert.deepEqual(guided.steps.map((s) => s.kind), ['guide']);
  assert.equal(guided.steps[0].title, 'Идите по указателям к Б.');
  assert.equal(guided.steps[0].level, 5);
  assert.deepEqual(guided.steps[0].points, [[100, 0]]);
});

test('planJourney: нет связей и план без якоря — точная причина, без произвольной прямой', () => {
  const index = mainIndex();
  const none = planJourney(index, ['p:103:420', 'b:12']);
  assertRouteShape(index, none);
  assert.equal(none.status, 'none');
  assert.deepEqual(none.steps, []);
  assert.match(none.message, /b:12|«Э»/);

  // Видимая на плане комната без входа/корпуса в данных: gap-якоря нет.
  const lonely = buildJourneyIndex([{
    nodes: [
      room('p:500:1', 500, [0, 0], '1', undefined),
      room('p:500:2', 500, [10, 0], '2', undefined),
      {
        id: 'p:500:plan', sheet: 500, point: [5, 5], kind: 'room', label: 'Витрина',
        center: [5, 5], access: 'plan', aliases: [],
      },
    ],
    edges: [
      { a: 'p:500:1', b: 'p:500:2', kind: 'walk' },
    ],
  }], ATLAS, { composites: [] });
  const noPlan = planJourney(lonely, ['p:500:1', 'p:500:plan']);
  assertRouteShape(lonely, noPlan);
  assert.equal(noPlan.status, 'none');
  assert.deepEqual(noPlan.steps, []);
  assert.match(noPlan.message, /Витрина есть на плане, но проход к ней не подтверждён/);
  assert.doesNotMatch(noPlan.message, /p:500:plan|p:500:1/);

  // Неизвестная точка: причина и подсказка по похожему номеру.
  const missing = planJourney(index, ['p:103:420', 'p:103:42']);
  assertRouteShape(index, missing);
  assert.equal(missing.status, 'none');
  assert.deepEqual(missing.steps, []);
  assert.match(missing.message, /не найдена/);
  assert.match(missing.message, /Возможно/);
  assert.match(missing.message, /420/);
});

/* -------------------------------------------------------------------------- */
/* doorPoint на ребре walk с одной комнатой                                    */
/* -------------------------------------------------------------------------- */

function makeDoorPointIndex() {
  const comps = {
    composites: [{
      id: 9104,
      floor: 4,
      label: '4 этаж · секция',
      parts: [{ role: 'tower', level: 78, scale: 2, offset: [10, 20] }],
    }],
  };
  const atlas = {
    buildings: [
      { id: 19, name: 'Высотка', levels: [{ id: 78, label: '4' }] },
      { id: 21, name: 'Северное крыло', levels: [{ id: 103, label: '4' }] },
    ],
  };
  return buildJourneyIndex([{
    nodes: [
      room('p:78:433', 78, [10, 20], '433', 19),
      room('p:78:427', 78, [-10, 0], '427', 19),
      room('p:78:420', 78, [130, 0], '420', 21),
      junction('j:78:w', 78, [0, 0]),
      junction('j:78:e', 78, [100, 0]),
      junction('j:78:e2', 78, [120, 0]),
    ],
    edges: [
      { a: 'p:78:433', b: 'j:78:w', kind: 'walk' },
      { a: 'j:78:w', b: 'p:78:427', kind: 'walk' },
      {
        a: 'j:78:e', b: 'p:78:433', kind: 'walk',
        via: [[97, 15], [96, 25]],
        doorPoint: [95, 35],
      },
      { a: 'j:78:e', b: 'j:78:e2', kind: 'walk' },
      { a: 'j:78:e2', b: 'p:78:420', kind: 'walk' },
    ],
  }], atlas, comps);
}

test('doorPoint: восточный порог вместо основной двери, в композите, в обе стороны и с via', () => {
  const index = makeDoorPointIndex();
  assert.equal(index.defects.length, 0, JSON.stringify(index.defects));
  const doorEdge = index.edges.find((e) => e.doorPoint);
  assert.deepEqual(doorEdge.doorPoint, [95, 35]);
  assert.equal(doorEdge.doorRoomId, 'p:78:433');

  // 433 → 420 (восток): старт ровно в doorPoint [95,35] → [10+190, 20+70] = [200,90],
  // затем via в обратном порядке и восточный коридор. Основной порог [30,60] не используется.
  const east = planJourney(index, ['p:78:433', 'p:78:420']);
  assertRouteShape(index, east);
  assert.equal(east.status, 'ok');
  assert.deepEqual(east.steps.map((s) => s.kind), ['walk']);
  assert.equal(east.steps[0].level, 9104);
  assert.equal(east.steps[0].from, 'p:78:433');
  assert.equal(east.steps[0].to, 'p:78:420');
  assert.deepEqual(east.steps[0].points, [
    [200, 90],  // doorPoint [95,35]
    [202, 70],  // via [96,25]
    [204, 50],  // via [97,15]
    [210, 20],  // j:78:e [100,0]
    [250, 20],  // j:78:e2 [120,0]
    [270, 20],  // p:78:420 [130,0]
  ]);
  assert.notDeepEqual(east.steps[0].points[0], [30, 60]);

  // Обратно 420 → 433: тот же walk-шаг заканчивается ровно в doorPoint.
  const eastBack = planJourney(index, ['p:78:420', 'p:78:433']);
  assertRouteShape(index, eastBack);
  assert.equal(eastBack.status, 'ok');
  assert.equal(eastBack.steps[0].to, 'p:78:433');
  assert.deepEqual(eastBack.steps[0].points, [...east.steps[0].points].reverse());
  assert.deepEqual(eastBack.steps[0].points[eastBack.steps[0].points.length - 1], [200, 90]);

  // 433 → 427 (запад): ребро без doorPoint, старт/финиш на основном пороге [30,60].
  const west = planJourney(index, ['p:78:433', 'p:78:427']);
  assertRouteShape(index, west);
  assert.equal(west.status, 'ok');
  assert.equal(west.steps[0].level, 9104);
  assert.deepEqual(west.steps[0].points, [[30, 60], [10, 20], [-10, 20]]);
  const westBack = planJourney(index, ['p:78:427', 'p:78:433']);
  assertRouteShape(index, westBack);
  assert.equal(westBack.status, 'ok');
  assert.deepEqual(westBack.steps[0].points, [[-10, 20], [10, 20], [30, 60]]);

  // Сквозной проход через 433 запрещён, даже при двух дверях.
  const through = planJourney(index, ['p:78:420', 'p:78:427']);
  assertRouteShape(index, through);
  assert.equal(through.status, 'none');
  assert.deepEqual(through.steps, []);
  assert.match(through.message, /связи между ними нет/);
});

test('doorPoint: невалидный или неуместный doorPoint фиксируется и игнорируется', () => {
  const index = buildJourneyIndex([{
    nodes: [
      room('p:a', 5, [0, 0], 'A', undefined),
      room('p:b', 5, [10, 0], 'B', undefined),
      junction('j:1', 5, [5, 0]),
      { id: 's:1', sheet: 1, point: [0, 0], kind: 'stairs' },
      { id: 's:2', sheet: 2, point: [0, 0], kind: 'stairs' },
    ],
    edges: [
      { a: 'p:a', b: 'p:b', kind: 'walk', doorPoint: [1, 1] },        // 2 комнаты
      { a: 'p:a', b: 'j:1', kind: 'walk', doorPoint: ['x', 1] },     // битая точка
      { a: 's:1', b: 's:2', kind: 'stairs', text: 'Вниз.', back: 'Вверх.', doorPoint: [1, 1] }, // не walk
    ],
  }], { buildings: [] }, { composites: [] });
  const codes = index.defects.map((d) => d.code);
  assert.ok(codes.includes('door-point-room-count'));
  assert.ok(codes.includes('bad-door-point'));
  assert.ok(codes.includes('door-point-not-walk'));
  assert.equal(index.edges.every((e) => e.doorPoint == null), true);

  const route = planJourney(index, ['p:a', 'p:b']);
  assertRouteShape(index, route);
  assert.equal(route.status, 'ok');
  assert.deepEqual(route.steps[0].points, [[0, 0], [10, 0]]);
});

/* -------------------------------------------------------------------------- */
/* P0 поиск: коллизии label, ГУК, суффиксы, 101.1 ≠ 1011                      */
/* -------------------------------------------------------------------------- */

function makeSearchP0Index() {
  const nodes = [
    room('p:78:433', 78, [1, 1], '433', 19),
    room('p:56:433', 56, [2, 2], '433', 12, { aliases: ['ауд. 433', '433э'] }),
    room('p:223:433', 223, [3, 3], '433', 45),
    room('p:78:433а', 78, [4, 4], '433а', 19),
    room('p:103:420', 103, [5, 5], '420', 21),
    room('p:232:420', 232, [6, 6], '420', 47),
    room('p:121:420ю', 121, [7, 7], '420ю', 22),
    room('p:99:1015л', 99, [8, 8], '1015л', 20, { aliases: ['ауд. 1015л', '1015'] }),
    room('p:48:101.1', 48, [9, 9], '101.1', 12, { aliases: ['ауд. 101.1', '101.1э'] }),
    room('p:99:1011л', 99, [10, 10], '1011л', 20, { aliases: ['ауд. 1011л'] }),
    room('p:84:1015', 84, [11, 11], '1015', 19, { aliases: ['ауд. 1015'] }),
    room('p:50:101', 50, [12, 12], '101', 12, { aliases: ['ауд. 101'] }),
    room('p:51:999', 51, [13, 13], '999', 19, { aliases: ['101'] }), // псевдоним, не label
    room('p:228:-101', 228, [14, 14], '-101', 47, { aliases: ['ауд. -101'] }),
  ];
  return buildJourneyIndex([{ nodes, edges: [] }], {
    buildings: [
      { id: 19, name: 'Высотка', levels: [{ id: 78, label: '4' }, { id: 84, label: '10' }] },
      { id: 20, name: 'УЛК', levels: [{ id: 97, label: '8' }, { id: 99, label: '10' }] },
      { id: 21, name: 'Северное крыло', levels: [{ id: 103, label: '4' }] },
      { id: 22, name: 'Южное крыло', levels: [{ id: 121, label: '4' }] },
      { id: 12, name: 'Э', levels: [{ id: 48, label: '1' }, { id: 50, label: '1' }, { id: 56, label: '4' }] },
      { id: 45, name: 'Конгресс-холл', levels: [{ id: 223, label: '4' }] },
      { id: 47, name: 'Квантум Парк', levels: [{ id: 228, label: '-1' }, { id: 232, label: '4' }, { id: 51, label: '1' }] },
    ],
  }, { composites: [] });
}

test('searchJourney P0: при равном точном label без суффикса первым идёт ГУК, суффиксы сохранены', () => {
  const index = makeSearchP0Index();
  const ids = (q, limit) => searchJourney(index, q, limit).map((n) => n.id);

  assert.deepEqual(ids('433')[0], 'p:78:433');
  const r433 = ids('433');
  assert.ok(r433.includes('p:56:433'), 'Э-корпус с тем же номером не вытесняется');
  assert.ok(r433.includes('p:223:433'));
  assert.ok(r433.includes('p:78:433а'), 'суффикс а не теряется');
  assert.ok(r433.indexOf('p:78:433') < r433.indexOf('p:56:433'));
  assert.ok(r433.indexOf('p:78:433') < r433.indexOf('p:223:433'));

  const r420 = ids('420');
  assert.equal(r420[0], 'p:103:420');
  assert.ok(r420.includes('p:232:420'));
  assert.ok(r420.includes('p:121:420ю'), '420ю не вытесняется запросом 420');
  assert.ok(r420.indexOf('p:103:420') < r420.indexOf('p:121:420ю'));

  assert.deepEqual(ids('420ю'), ['p:121:420ю']);
  assert.deepEqual(ids('433э'), ['p:56:433']);
  assert.deepEqual(ids('1015л'), ['p:99:1015л']);
  assert.ok(ids('433а').includes('p:78:433а') && ids('433а')[0] === 'p:78:433а');
  assert.equal(ids('ауд. 433')[0], 'p:78:433', 'равные точные псевдонимы тоже ставят ГУК первым');

  // Псевдоним не вытесняет точный label, даже если узел с псевдонимом — ГУК.
  const r101 = ids('101');
  assert.equal(r101[0], 'p:50:101');
  assert.ok(r101.indexOf('p:50:101') < r101.indexOf('p:51:999'));
  // 101.1 не путается ни с 1011, ни с 101; 1011 не путается с 101.1.
  assert.deepEqual(ids('101.1'), ['p:48:101.1']);
  assert.deepEqual(ids('1011'), ['p:99:1011л']);
  const rNeg = ids('-101');
  assert.equal(rNeg[0], 'p:228:-101');
  assert.ok(!rNeg.includes('p:50:101'));
});

/* -------------------------------------------------------------------------- */
/* P1 улица: ориентир тоннеля только при реальном участке                      */
/* -------------------------------------------------------------------------- */

function makeStreetFixture({ tunnel = true, tagWay = false, shortAlt = false } = {}) {
  const nodes = [
    { id: 'b:19', sheet: 0, point: [0, 0], kind: 'building', building: 19, label: 'ГУК' },
    { id: 'b:20', sheet: 0, point: [230, 0], kind: 'building', building: 20, label: 'УЛК' },
    { id: 'b:47', sheet: 0, point: [0, 120], kind: 'building', building: 47, label: 'Квантум Парк' },
    { id: 'j:0:alt', sheet: 0, point: [115, 40], kind: 'junction' },
  ];
  const edges = [
    { a: 'b:19', b: 'j:0:alt', kind: 'street' },
    { a: 'j:0:alt', b: 'b:20', kind: 'street' },
    { a: 'b:47', b: 'b:19', kind: 'street' },
  ];
  if (tunnel) {
    nodes.push(
      {
        id: 'e:0:tunnel_w', sheet: 0, point: [100, 0], kind: 'entrance',
        label: 'Подземный переход под Госпитальной улицей у Госпитального переулка (вход со стороны кампуса)',
      },
      {
        id: 'e:0:tunnel_e', sheet: 0, point: [130, 0], kind: 'entrance',
        label: 'Подземный переход под Госпитальной улицей у Госпитального переулка (выход к УЛК)',
      },
    );
    const tunnelEdge = { a: 'e:0:tunnel_w', b: 'e:0:tunnel_e', kind: 'street', via: [[115, 8]] };
    if (tagWay) tunnelEdge.way = 'w316603147';
    edges.push(
      { a: 'b:19', b: 'e:0:tunnel_w', kind: 'street' },
      tunnelEdge,
      { a: 'e:0:tunnel_e', b: 'b:20', kind: 'street' },
    );
  }
  if (shortAlt) {
    // Альтернативный путь короче тоннеля — при явной метке way маршрут его не выберет.
    const alt = nodes.find((n) => n.id === 'j:0:alt');
    alt.point = [115, 5];
  }
  return buildJourneyIndex([{ nodes, edges }], { buildings: [] }, { composites: [] });
}

test('P1 улица: ГУК ↔ УЛК через реальный тоннель получает ориентир, обратно тоже', () => {
  for (const fixture of [
    makeStreetFixture({ tunnel: true, tagWay: false }),
    makeStreetFixture({ tunnel: true, tagWay: true }),
  ]) {
    const fwd = planJourney(fixture, ['b:19', 'b:20']);
    assertRouteShape(fixture, fwd);
    assert.equal(fwd.status, 'ok');
    assert.deepEqual(fwd.steps.map((s) => s.kind), ['street']);
    assert.equal(fwd.steps[0].title, 'Подземный переход под Госпитальным переулком');
    assert.equal(fwd.steps[0].detail, 'Не переходите Яузу.');
    assert.equal(fwd.steps[0].level, 0);

    const rev = planJourney(fixture, ['b:20', 'b:19']);
    assertRouteShape(fixture, rev);
    assert.equal(rev.status, 'ok');
    assert.equal(rev.steps[0].title, 'Подземный переход под Госпитальным переулком');
    assert.equal(rev.steps[0].detail, 'Не переходите Яузу.');
    assert.deepEqual(rev.steps[0].points, [...fwd.steps[0].points].reverse());
  }
});

test('P1 улица: без реального участка тоннеля или на другой улице ориентир не подставляется', () => {
  // Улица ГУК ↔ УЛК есть, но тоннеля в данных нет.
  const noTunnel = makeStreetFixture({ tunnel: false });
  const plain = planJourney(noTunnel, ['b:19', 'b:20']);
  assertRouteShape(noTunnel, plain);
  assert.equal(plain.status, 'ok');
  assert.equal(plain.steps[0].title, 'Пройдите по улице');
  assert.doesNotMatch(plain.steps[0].detail, /Яузу|Подземный/);

  // Тоннель есть, но маршрут идёт по другой улице (ГУК → Квантум Парк).
  const tunnel = makeStreetFixture({ tunnel: true, tagWay: false });
  const other = planJourney(tunnel, ['b:19', 'b:47']);
  assertRouteShape(tunnel, other);
  assert.equal(other.status, 'ok');
  assert.equal(other.steps[0].title, 'Пройдите по улице');
  assert.doesNotMatch(other.steps[0].detail, /Яузу|Подземный/);

  // Явная метка w316603147 есть, но альтернативный путь короче — идём мимо тоннеля.
  const taggedAvoid = makeStreetFixture({ tunnel: true, tagWay: true, shortAlt: true });
  const avoided = planJourney(taggedAvoid, ['b:19', 'b:20']);
  assertRouteShape(taggedAvoid, avoided);
  assert.equal(avoided.status, 'ok');
  assert.equal(avoided.steps[0].title, 'Пройдите по улице');
  assert.doesNotMatch(avoided.steps[0].detail, /Яузу|Подземный/);
});

/* -------------------------------------------------------------------------- */
/* P1 вертикаль: серия одной лестницы/лифта → один шаг                         */
/* -------------------------------------------------------------------------- */

function makeVerticalChainIndex() {
  const nodes = [
    room('p:top', 41, [0, 0], 'Верх', undefined),
    room('p:bot', 38, [20, 0], 'Низ', undefined),
    { id: 's:41:left', sheet: 41, point: [10, 0], kind: 'stairs', label: 'Лестница P (левый блок)' },
    { id: 's:40:left', sheet: 40, point: [10, 0], kind: 'stairs', label: 'Лестница P (левый блок)' },
    { id: 's:39:left', sheet: 39, point: [10, 0], kind: 'stairs', label: 'Лестница P (левый блок)' },
    { id: 's:38:left', sheet: 38, point: [10, 0], kind: 'stairs', label: 'Лестница P (левый блок)' },
  ];
  const edges = [
    { a: 'p:top', b: 's:41:left', kind: 'walk' },
    { a: 's:38:left', b: 'p:bot', kind: 'walk' },
    {
      a: 's:41:left', b: 's:40:left', kind: 'stairs',
      text: 'Спуститесь по лестнице P с 11 на 10 этаж.', back: 'Поднимитесь по лестнице P с 10 на 11 этаж.',
    },
    {
      a: 's:40:left', b: 's:39:left', kind: 'stairs',
      text: 'Спуститесь по лестнице P с 10 на 9 этаж.', back: 'Поднимитесь по лестнице P с 9 на 10 этаж.',
    },
    {
      a: 's:39:left', b: 's:38:left', kind: 'stairs',
      text: 'Спуститесь по лестнице P с 9 на 8 этаж.', back: 'Поднимитесь по лестнице P с 8 на 9 этаж.',
    },
  ];
  return buildJourneyIndex([{ nodes, edges }], { buildings: [] }, { composites: [] });
}

test('P1 вертикаль: серия одной лестницы сжимается в один шаг с прибытием на конечный уровень', () => {
  const index = makeVerticalChainIndex();
  const down = planJourney(index, ['p:top', 'p:bot']);
  assertRouteShape(index, down);
  assert.equal(down.status, 'ok');
  assert.deepEqual(down.steps.map((s) => s.kind), ['walk', 'stairs', 'walk']);
  const st = down.steps[1];
  assert.equal(st.title, 'Спуститесь по лестнице P с 11 на 8 этаж.');
  assert.equal(st.level, 38);
  assert.equal(st.from, 's:41:left');
  assert.equal(st.to, 's:38:left');
  assert.deepEqual(st.points, [[10, 0]]);

  const up = planJourney(index, ['p:bot', 'p:top']);
  assertRouteShape(index, up);
  assert.equal(up.status, 'ok');
  assert.deepEqual(up.steps.map((s) => s.kind), ['walk', 'stairs', 'walk']);
  assert.equal(up.steps[1].title, 'Поднимитесь по лестнице P с 8 на 11 этаж.');
  assert.equal(up.steps[1].level, 41);
  assert.equal(up.steps[1].from, 's:38:left');
  assert.equal(up.steps[1].to, 's:41:left');
  assert.deepEqual(up.steps[1].points, [[10, 0]]);
});

test('P1 вертикаль: разные площадки и stops не склеиваются', () => {
  const index = makeVerticalChainIndex();

  // Остановка на промежуточной площадке разрывает серию на два шага.
  const withStop = planJourney(index, ['p:top', 's:39:left', 'p:bot']);
  assertRouteShape(index, withStop);
  assert.equal(withStop.status, 'ok');
  assert.deepEqual(withStop.steps.map((s) => s.kind), ['walk', 'stairs', 'stop', 'stairs', 'walk']);
  const firstStairs = withStop.steps[1];
  const secondStairs = withStop.steps[3];
  assert.equal(firstStairs.title, 'Спуститесь по лестнице P с 11 на 9 этаж.');
  assert.equal(firstStairs.level, 39);
  assert.equal(firstStairs.to, 's:39:left');
  assert.equal(secondStairs.title, 'Спуститесь по лестнице P с 9 на 8 этаж.');
  assert.equal(secondStairs.level, 38);
  assert.equal(secondStairs.from, 's:39:left');
  assert.equal(withStop.steps[2].kind, 'stop');

  // Разные лестничные клетки/площадки (суффикс left → right) не склеиваются.
  const diff = buildJourneyIndex([{
    nodes: [
      room('p:top', 41, [0, 0], 'Верх', undefined),
      room('p:bot', 39, [20, 0], 'Низ', undefined),
      { id: 's:41:left', sheet: 41, point: [10, 0], kind: 'stairs', label: 'Лестница P' },
      { id: 's:40:right', sheet: 40, point: [10, 0], kind: 'stairs', label: 'Лестница K' },
      { id: 's:39:right', sheet: 39, point: [10, 0], kind: 'stairs', label: 'Лестница K' },
    ],
    edges: [
      { a: 'p:top', b: 's:41:left', kind: 'walk' },
      { a: 's:39:right', b: 'p:bot', kind: 'walk' },
      {
        a: 's:41:left', b: 's:40:right', kind: 'stairs',
        text: 'Спуститесь по лестнице P с 11 на 10 этаж.', back: 'Поднимитесь по лестнице P с 10 на 11 этаж.',
      },
      {
        a: 's:40:right', b: 's:39:right', kind: 'stairs',
        text: 'Спуститесь по лестнице K с 10 на 9 этаж.', back: 'Поднимитесь по лестнице K с 9 на 10 этаж.',
      },
    ],
  }], { buildings: [] }, { composites: [] });
  const route = planJourney(diff, ['p:top', 'p:bot']);
  assertRouteShape(diff, route);
  assert.equal(route.status, 'ok');
  assert.deepEqual(route.steps.map((s) => s.kind), ['walk', 'stairs', 'stairs', 'walk']);
  assert.equal(route.steps[1].title, 'Спуститесь по лестнице P с 11 на 10 этаж.');
  assert.equal(route.steps[1].to, 's:40:right');
  assert.equal(route.steps[2].title, 'Спуститесь по лестнице K с 10 на 9 этаж.');
  assert.equal(route.steps[2].from, 's:40:right');
});

function makeLiftChainIndex() {
  const nodes = [
    room('p:top', 51, [0, 0], 'Верх', undefined),
    room('p:bot', 48, [20, 0], 'Низ', undefined),
    { id: 'l:51:left', sheet: 51, point: [10, 0], kind: 'lift', label: 'Лифты левого блока (2 шахты)' },
    { id: 'l:50:left', sheet: 50, point: [10, 0], kind: 'lift', label: 'Лифты левого блока (2 шахты)' },
    { id: 'l:49:left', sheet: 49, point: [10, 0], kind: 'lift', label: 'Лифты левого блока (2 шахты)' },
    { id: 'l:48:left', sheet: 48, point: [10, 0], kind: 'lift', label: 'Лифты левого блока (2 шахты)' },
  ];
  const liftEdge = (a, b, fromF, toF) => ({
    a, b, kind: 'lift',
    text: `Можно спуститься на лифте левого блока с ${fromF} на ${toF} этаж, если он работает; на площадках видна одна и та же пара шахт.`,
    back: `Можно подняться на лифте левого блока с ${toF} на ${fromF} этаж, если он работает; на площадках видна одна и та же пара шахт.`,
  });
  return buildJourneyIndex([{
    nodes,
    edges: [
      { a: 'p:top', b: 'l:51:left', kind: 'walk' },
      { a: 'l:48:left', b: 'p:bot', kind: 'walk' },
      liftEdge('l:51:left', 'l:50:left', 12, 11),
      liftEdge('l:50:left', 'l:49:left', 11, 10),
      liftEdge('l:49:left', 'l:48:left', 10, 9),
    ],
  }], { buildings: [] }, { composites: [] });
}

test('P1 вертикаль: серия одного лифта сжимается в один шаг и сохраняет оговорку о работе', () => {
  const index = makeLiftChainIndex();
  const down = planJourney(index, ['p:top', 'p:bot']);
  assertRouteShape(index, down);
  assert.equal(down.status, 'ok');
  assert.deepEqual(down.steps.map((s) => s.kind), ['walk', 'lift', 'walk']);
  const st = down.steps[1];
  assert.match(st.title, /^Можно спуститься на лифте левого блока с 12 на 9 этаж, если он работает;/);
  assert.match(st.title, /если он работает/);
  assert.equal(st.level, 48);
  assert.equal(st.from, 'l:51:left');
  assert.equal(st.to, 'l:48:left');
  assert.deepEqual(st.points, [[10, 0]]);

  const up = planJourney(index, ['p:bot', 'p:top']);
  assertRouteShape(index, up);
  assert.equal(up.status, 'ok');
  assert.deepEqual(up.steps.map((s) => s.kind), ['walk', 'lift', 'walk']);
  assert.match(up.steps[1].title, /^Можно подняться на лифте левого блока с 9 на 12 этаж, если он работает;/);
  assert.equal(up.steps[1].level, 51);
});

/* -------------------------------------------------------------------------- */
/* P0 поиск: корпус + номер в любом порядке, общие имена, notation:sheet       */
/* -------------------------------------------------------------------------- */

function makeBuildingComboIndex({ withClubNode = false } = {}) {
  const atlas = {
    buildings: [
      { id: 19, name: 'Высотный учебно-лабораторный корпус', block: 'A1 ГУК', levels: [{ id: 78, label: '4' }] },
      { id: 20, name: 'Учебно-лабораторный корпус (УЛК)', block: 'E1 УЛК', levels: [{ id: 99, label: '10' }] },
      { id: 21, name: 'Учебный корпус "Е - Н"', block: 'A1 ГУК', levels: [{ id: 103, label: '4' }] },
      { id: 22, name: 'Учебный корпус "2Е -2Н"', block: 'A1 ГУК', levels: [{ id: 121, label: '4' }] },
      { id: 28, name: 'Центр биомедицинсиких систем и технологий', block: 'C2 БиоМед', levels: [{ id: 155, label: '4' }] },
      { id: 37, name: 'B3 Фанагорийские казармы', block: 'B3 Фанагорийские казармы', levels: [{ id: 185, label: '1' }] },
      { id: 12, name: 'Учебно-лабораторный корпус "Энергомашиностроение"', block: 'D1 ЭК', levels: [{ id: 48, label: '1' }, { id: 50, label: '1' }] },
      { id: 47, name: 'Административное здание', block: 'B2 Квантум-парк', levels: [{ id: 232, label: '4' }, { id: 66, label: '1' }] },
      { id: 17, name: 'Клубный корпус', block: 'A1 ГУК', levels: [{ id: 66, label: '1' }] },
    ],
  };
  const nodes = [
    room('p:78:433', 78, [1, 1], '433', 19),
    room('p:103:420', 103, [2, 2], '420', 21),
    room('p:121:420ю', 121, [3, 3], '420ю', 22),
    room('p:99:1015л', 99, [4, 4], '1015л', 20, { aliases: ['ауд. 1015л', '1015'] }),
    room('p:155:404', 155, [5, 5], '404', 28, { aliases: ['ауд. 404', '404бм'] }),
    room('p:185:117', 185, [6, 6], '117', 37, { aliases: ['ауд. 117'] }),
    room('p:185:117а', 185, [7, 7], '117а', 37, { aliases: ['ауд. 117а'] }),
    room('p:48:101.1', 48, [8, 8], '101.1', 12, { aliases: ['ауд. 101.1', '101.1э'] }),
    room('p:50:101', 50, [9, 9], '101', 12, { aliases: ['ауд. 101'] }),
    room('p:66:170', 66, [10, 10], '170', 17, { aliases: ['ауд. 170'] }),
    {
      id: 'p:232:101', sheet: 232, point: [11, 11], kind: 'room', label: '101',
      center: [11, 11], building: 47, access: 'plan', notation: 'sheet',
    },
    { id: 'b:19', sheet: 0, point: [0, 0], kind: 'building', building: 19, label: 'ГУК', aliases: ['Главный учебный корпус', 'проходная №1'] },
    { id: 'b:20', sheet: 0, point: [0, 10], kind: 'building', building: 20, label: 'УЛК', aliases: ['Учебно-лабораторный корпус'] },
    { id: 'b:28', sheet: 0, point: [0, 20], kind: 'building', building: 28, label: 'Биомед', aliases: ['Центр биомедицинских систем и технологий', 'C2'] },
    { id: 'b:37', sheet: 0, point: [0, 30], kind: 'building', building: 37, label: 'Фанагорийские казармы', aliases: ['B3'] },
    { id: 'b:12', sheet: 0, point: [0, 40], kind: 'building', building: 12, label: 'Энергомашиностроение', aliases: ['Э', 'Энергомаш', 'D1'] },
    { id: 'b:47', sheet: 0, point: [0, 50], kind: 'building', building: 47, label: 'Квантум Парк', aliases: ['B2', 'Квантум'] },
  ];
  if (withClubNode) {
    nodes.push({
      id: 'b:17', sheet: 0, point: [0, 60], kind: 'building', building: 17,
      label: 'Корпус 17', aliases: [],   // намеренно не «Клубный корпус»: имя берётся из atlasBuildings
    });
  }
  return buildJourneyIndex([{ nodes, edges: [] }], atlas, { composites: [] });
}

test('searchJourney: корпус + номер в любом порядке (ГУК, УЛК/л, БМ, B3/В3, точка и суффикс)', () => {
  const index = makeBuildingComboIndex();
  const ids = (q, limit) => searchJourney(index, q, limit).map((n) => n.id);

  assert.deepEqual(ids('Гук 433'), ['p:78:433']);
  assert.equal(ids('420 гук')[0], 'p:103:420');
  assert.ok(ids('420 гук').indexOf('p:103:420') < ids('420 гук').indexOf('p:121:420ю'));
  assert.deepEqual(ids('420ю ГУК'), ['p:121:420ю']);
  assert.deepEqual(ids('1015л УЛК'), ['p:99:1015л']);
  assert.deepEqual(ids('1015 л'), ['p:99:1015л']);
  assert.deepEqual(ids('БМ 404'), ['p:155:404']);
  assert.deepEqual(ids('404 бм'), ['p:155:404']);
  assert.deepEqual(ids('Казармы 117'), ['p:185:117', 'p:185:117а']);
  assert.deepEqual(ids('117 казармы'), ['p:185:117', 'p:185:117а']);
  assert.deepEqual(ids('B3 117'), ['p:185:117', 'p:185:117а']);
  assert.deepEqual(ids('117 B3'), ['p:185:117', 'p:185:117а']);
  assert.deepEqual(ids('В3 117'), ['p:185:117', 'p:185:117а']);
  assert.deepEqual(ids('117 В3'), ['p:185:117', 'p:185:117а']);
  assert.deepEqual(ids('№ 420'), ['p:103:420', 'p:121:420ю']);
  assert.deepEqual(ids('101.1 Э'), ['p:48:101.1']);
  assert.deepEqual(ids('Э 101.1'), ['p:48:101.1']);
  assert.deepEqual(ids('420 ю'), ['p:121:420ю']);
  // Точка и суффикс не теряются: 101.1 не становится 101/1011, 420ю не становится 420.
  assert.deepEqual(ids('101.1'), ['p:48:101.1']);
  assert.deepEqual(ids('101.1 БМ'), []);
  assert.deepEqual(ids('420ю'), ['p:121:420ю']);
  // ID узлов не используются как имена.
  assert.deepEqual(ids('p:78:433'), []);
  assert.deepEqual(ids('b:37'), []);
  assert.deepEqual(ids('b:19'), []);
});

test('searchJourney: notation:"sheet" понижается в ранге, но находится в своём корпусе', () => {
  const index = makeBuildingComboIndex();
  const ids = (q) => searchJourney(index, q, 10).map((n) => n.id);
  const r101 = ids('101');
  assert.ok(r101.includes('p:50:101'));
  assert.ok(r101.includes('p:232:101'));
  assert.ok(r101.indexOf('p:50:101') < r101.indexOf('p:232:101'), 'обычная аудитория выше notation:sheet');
  assert.deepEqual(ids('Квантум 101'), ['p:232:101']);
});

test('searchJourney: корпус без номера — «Клубный корпус» → b:17 только если узел определён', () => {
  const without = makeBuildingComboIndex({ withClubNode: false });
  assert.deepEqual(searchJourney(without, 'Клубный корпус'), [], 'без узла b:17 точка не выдумывается');
  // Комната в корпусе 17 при этом ищется по сочетанию корпуса и номера.
  assert.deepEqual(searchJourney(without, 'Клубный корпус 170').map((n) => n.id), ['p:66:170']);

  const withNode = makeBuildingComboIndex({ withClubNode: true });
  const found = searchJourney(withNode, 'Клубный корпус');
  assert.ok(found.length > 0);
  assert.equal(found[0].id, 'b:17');
  assert.equal(found[0].kind, 'building');
});

/* -------------------------------------------------------------------------- */
/* Синтетические gap: несколько зданий в одной группе JSON                     */
/* -------------------------------------------------------------------------- */

function makeMultiBuildingGapIndex() {
  const atlas = {
    buildings: [
      { id: 5, name: 'Сварочный корпус', block: 'A1 ГУК', levels: [{ id: 13, label: '1' }] },
      { id: 7, name: 'Учебно-лабораторный корпус "Машиностроение"', block: 'D2 СМК', levels: [{ id: 28, label: '2' }, { id: 29, label: '1' }] },
      { id: 12, name: 'Учебно-лабораторный корпус "Энергомашиностроение"', block: 'D1 ЭК', levels: [{ id: 48, label: '1' }, { id: 51, label: '2' }, { id: 56, label: '4' }] },
      { id: 28, name: 'Центр биомедицинсиких систем и технологий', block: 'C2 БиоМед', levels: [{ id: 152, label: '1' }, { id: 155, label: '4' }] },
      { id: 19, name: 'Высотный учебно-лабораторный корпус', block: 'A1 ГУК', levels: [{ id: 78, label: '4' }] },
      { id: 21, name: 'Учебный корпус "Е - Н"', block: 'A1 ГУК', levels: [{ id: 103, label: '4' }] },
      { id: 22, name: 'Учебный корпус "2Е -2Н"', block: 'A1 ГУК', levels: [{ id: 121, label: '4' }] },
      { id: 20, name: 'Учебно-лабораторный корпус (УЛК)', block: 'E1 УЛК', levels: [{ id: 97, label: '10' }] },
      { id: 37, name: 'B3 Фанагорийские казармы', block: 'B3 Фанагорийские казармы', levels: [{ id: 185, label: '1' }] },
    ],
  };
  const planRoom = (id, sheet, label, building) => ({
    id, sheet, point: [1, 1], kind: 'room', label, center: [1, 1], building, access: 'plan', aliases: [],
  });
  const nodes = [
    // Одна общая группа JSON для всех корпусов (как other.json).
    planRoom('p:51:201', 51, '201', 12),
    planRoom('p:56:401', 56, '401', 12),
    planRoom('p:28:207', 28, '207', 7),
    planRoom('p:29:101', 29, '101', 7),
    planRoom('p:155:404', 155, '404', 28),
    planRoom('p:103:777', 103, '777', 21), // ГУК, Северное крыло → общий 19
    planRoom('p:121:778', 121, '778', 22), // ГУК, Южное крыло → общий 19
    planRoom('p:97:888', 97, '888', 20),
    // Битые/неоднозначные корпуса: не должны связываться друг с другом.
    planRoom('p:999:a', 999, '901', undefined),
    planRoom('p:998:b', 998, '902', undefined),
    {
      id: 'p:13:903', sheet: 13, point: [1, 1], kind: 'room', label: '903', center: [1, 1],
      building: 12, access: 'plan', aliases: [], // лист 13 из атласа = корпус 5, противоречие
    },
    { id: 'e:13:main', sheet: 13, point: [5, 5], kind: 'entrance', label: 'Вход в Сварочный корпус', building: 5 },
    { id: 'e:48:main', sheet: 48, point: [6, 6], kind: 'entrance', label: 'Вход в корпус Э', building: 12 },
    { id: 'e:152:main', sheet: 152, point: [7, 7], kind: 'entrance', label: 'Вход в корпус БМ', building: 28 },
    { id: 'e:999:main', sheet: 999, point: [8, 8], kind: 'entrance', label: 'Неизвестный вход' },
    { id: 'e:185:main', sheet: 185, point: [9, 9], kind: 'entrance', label: 'Вход в B3', building: 37 },
    { id: 'b:5', sheet: 0, point: [0, 100], kind: 'building', building: 5, label: 'Сварочный' },
    { id: 'b:7', sheet: 0, point: [100, 0], kind: 'building', building: 7, label: 'Спецмашиностроение', aliases: ['М'] },
    { id: 'b:12', sheet: 0, point: [200, 0], kind: 'building', building: 12, label: 'Энергомашиностроение', aliases: ['Э'] },
    { id: 'b:28', sheet: 0, point: [300, 0], kind: 'building', building: 28, label: 'Биомед', aliases: ['БМ'] },
    { id: 'b:37', sheet: 0, point: [400, 100], kind: 'building', building: 37, label: 'Фанагорийские казармы', aliases: ['B3'] },
    { id: 'b:19', sheet: 0, point: [0, 0], kind: 'building', building: 19, label: 'ГУК' },
    { id: 'b:20', sheet: 0, point: [50, 0], kind: 'building', building: 20, label: 'УЛК' },
  ];
  const edges = [
    { a: 'b:7', b: 'b:12', kind: 'street' },
    { a: 'b:12', b: 'b:5', kind: 'street' },
    { a: 'b:28', b: 'b:7', kind: 'street' },
    { a: 'b:19', b: 'b:20', kind: 'street' },
    // Подлинный реальный переход через вход Сварочного не должен ломаться.
    { a: 'e:13:main', b: 'b:5', kind: 'gap', text: 'Выйдите из Сварочного корпуса.', back: 'Войдите в Сварочный корпус.' },
  ];
  return buildJourneyIndex([{ nodes, edges }], atlas, { composites: [] });
}

test('синтетический gap: вход чужого корпуса из того же JSON не используется', () => {
  const index = makeMultiBuildingGapIndex();

  // Э (12) → Э (12): plan-only в одном корпусе — none, без gap-петли через тот же вход/улицу.
  const same = planJourney(index, ['p:51:201', 'p:56:401']);
  assertRouteShape(index, same);
  assert.equal(same.status, 'none');
  assert.deepEqual(same.steps, []);
  assert.match(same.message, /201 есть на плане, но проход к ней не подтверждён/);
  assert.doesNotMatch(same.message, /p:51:201|p:56:401/);

  // М (7) → Э (12): выход М → street b:7→b:12 → Э, без e:13:main (Сварочный) и без e:48:main.
  const mToE = planJourney(index, ['p:28:207', 'p:51:201']);
  assertRouteShape(index, mToE);
  assert.equal(mToE.status, 'partial');
  assert.deepEqual(mToE.steps.map((s) => s.kind), ['gap', 'street', 'gap']);
  assert.equal(mToE.steps[0].from, 'p:28:207');
  assert.equal(mToE.steps[0].to, 'b:7');
  assert.equal(mToE.steps[1].from, 'b:7');
  assert.equal(mToE.steps[1].to, 'b:12');
  assert.equal(mToE.steps[2].from, 'b:12');
  assert.equal(mToE.steps[2].to, 'p:51:201');
  const mToEIds = mToE.steps.flatMap((s) => [s.from, s.to]);
  assert.ok(!mToEIds.includes('e:13:main'));
  assert.ok(!mToEIds.includes('e:48:main'));

  // БМ (28) → М (7): улица b:28→b:7 не пропускается.
  const bmToM = planJourney(index, ['p:155:404', 'p:29:101']);
  assertRouteShape(index, bmToM);
  assert.equal(bmToM.status, 'partial');
  assert.deepEqual(bmToM.steps.map((s) => s.kind), ['gap', 'street', 'gap']);
  assert.equal(bmToM.steps[0].to, 'b:28');
  assert.equal(bmToM.steps[1].from, 'b:28');
  assert.equal(bmToM.steps[1].to, 'b:7');
  assert.equal(bmToM.steps[2].from, 'b:7');
  assert.equal(bmToM.steps[2].to, 'p:29:101');

  // М → М (оба plan-only в корпусе 7) — none, не два пустых gap.
  const mToM = planJourney(index, ['p:28:207', 'p:29:101']);
  assertRouteShape(index, mToM);
  assert.equal(mToM.status, 'none');
  assert.deepEqual(mToM.steps, []);

  // Обратные направления симметричны по наличию улицы.
  const eToM = planJourney(index, ['p:51:201', 'p:28:207']);
  assertRouteShape(index, eToM);
  assert.equal(eToM.status, 'partial');
  assert.deepEqual(eToM.steps.map((s) => s.kind), ['gap', 'street', 'gap']);
  assert.equal(eToM.steps[0].to, 'b:12');
  assert.equal(eToM.steps[1].to, 'b:7');
  assert.equal(eToM.steps[2].to, 'p:28:207');
});

test('синтетический gap: общий ГУК 19/21/22, неизвестный ≠ неизвестный, явный gap цел', () => {
  const index = makeMultiBuildingGapIndex();

  // ГУК (крыло 21 → street id 19) → УЛК (20): только b:19 → b:20.
  const gukToUlk = planJourney(index, ['p:103:777', 'p:97:888']);
  assertRouteShape(index, gukToUlk);
  assert.equal(gukToUlk.status, 'partial');
  assert.deepEqual(gukToUlk.steps.map((s) => s.kind), ['gap', 'street', 'gap']);
  assert.equal(gukToUlk.steps[0].to, 'b:19');
  assert.equal(gukToUlk.steps[1].from, 'b:19');
  assert.equal(gukToUlk.steps[1].to, 'b:20');
  assert.equal(gukToUlk.steps[2].to, 'p:97:888');

  // Два plan-only в общем ГУК (крылья 21 и 22) — тот же корпус 19: none.
  const gukWings = planJourney(index, ['p:103:777', 'p:121:778']);
  assertRouteShape(index, gukWings);
  assert.equal(gukWings.status, 'none');
  assert.deepEqual(gukWings.steps, []);

  // Неизвестные корпуса не связываются друг с другом (и с неизвестным входом).
  const unknown = planJourney(index, ['p:999:a', 'p:998:b']);
  assertRouteShape(index, unknown);
  assert.equal(unknown.status, 'none');
  assert.deepEqual(unknown.steps, []);

  // Противоречивый корпус (building 12 vs лист 13 = корпус 5) не получает синтетический gap.
  const ambiguous = planJourney(index, ['p:13:903', 'p:51:201']);
  assertRouteShape(index, ambiguous);
  assert.equal(ambiguous.status, 'none');
  assert.deepEqual(ambiguous.steps, []);

  // Подлинный явный gap e:13:main ↔ b:5 (Сварочный) продолжает работать.
  const realGap = planJourney(index, ['e:13:main', 'b:5']);
  assertRouteShape(index, realGap);
  assert.equal(realGap.status, 'partial');
  assert.deepEqual(realGap.steps.map((s) => s.kind), ['gap']);
  assert.equal(realGap.steps[0].title, 'Выйдите из Сварочного корпуса.');
  assert.equal(realGap.steps[0].level, 0);
});

/* -------------------------------------------------------------------------- */
/* Поиск: пунктуационные метки помещений (дефисы, точки, буквы)                */
/* -------------------------------------------------------------------------- */

function makePunctuationLabelIndex() {
  const atlas = {
    buildings: [
      { id: 19, name: 'Высотный учебно-лабораторный корпус', block: 'A1 ГУК', levels: [{ id: 78, label: '4' }] },
      { id: 21, name: 'Учебный корпус "Е - Н"', block: 'A1 ГУК', levels: [{ id: 106, label: '2' }] },
      { id: 3, name: 'Учебно-лабораторное здание каф Э-1', block: 'A1 ГУК', levels: [{ id: 10, label: '1' }] },
      { id: 5, name: 'Сварочный корпус', block: 'A1 ГУК', levels: [{ id: 18, label: '1' }, { id: 13, label: '1' }] },
      { id: 4, name: 'Учебно-лабораторное здание каф Э-1', block: 'A1 ГУК', levels: [{ id: 12, label: '1' }] },
      { id: 13, name: 'Мастерская кафедры СМ-9', block: 'A1 ГУК', levels: [{ id: 58, label: '1' }] },
      { id: 20, name: 'Учебно-лабораторный корпус (УЛК)', block: 'E1 УЛК', levels: [{ id: 99, label: '10' }] },
    ],
  };
  const sheetRoom = (id, sheet, label, building) => ({
    id, sheet, point: [1, 1], kind: 'room', label, center: [1, 1], building, access: 'plan', aliases: [],
    notation: 'sheet',
  });
  const nodes = [
    room('p:106:195.А.2', 106, [1, 1], '195.А.2', 21, { aliases: ['ауд. 195.А.2'], access: 'plan' }),
    room('p:106:195.А.3', 106, [2, 2], '195.А.3', 21, { aliases: ['ауд. 195.А.3'], access: 'plan' }),
    sheetRoom('p:10:19-16', 10, '19-16', 3), // notation:"sheet" в фактических данных
    sheetRoom('p:18:3.А2', 18, '3.А2', 5),
    room('p:18:3.А1', 18, [3, 3], '3.А1', 5, { aliases: ['ауд. 3.А1'], access: 'plan' }),
    sheetRoom('p:58:33-2', 58, '33-2', 13),
    sheetRoom('p:12:20-2', 12, '20-2', 4),
    sheetRoom('p:12:а20-1', 12, 'а20-1', 4),
    room('p:121:400а.1ю', 121, [4, 4], '400а.1ю', 22, { aliases: ['ауд. 400а.1ю'], access: 'plan' }),
    // Контрольные узлы, на которые раньше ложно разбирался запрос как «корпус + номер».
    room('p:78:16', 78, [5, 5], '16', 19, { aliases: ['ауд. 16'], access: 'plan' }),
    room('p:103:16', 103, [6, 6], '16', 21, { aliases: ['ауд. 16'], access: 'plan' }),
    room('p:99:2', 99, [7, 7], '2', 20, { aliases: ['ауд. 2'], access: 'plan' }),
    { id: 'b:19', sheet: 0, point: [0, 0], kind: 'building', building: 19, label: 'ГУК' },
  ];
  // Лист 121 (крыло 22) не обязателен для атласа в этом синтетическом тесте: узел сохраняет building:22.
  nodes.find((n) => n.id === 'p:121:400а.1ю').building = 22;
  return buildJourneyIndex([{ nodes, edges: [] }], atlas, { composites: [] });
}

test('searchJourney: точные метки с дефисами/точками/буквами находятся сами, не нормализуются до номера', () => {
  const index = makePunctuationLabelIndex();
  const ids = (q, limit) => searchJourney(index, q, limit).map((n) => n.id);

  // Каждый точный номер с пунктуацией/буквами находит сам себя первым.
  assert.deepEqual(ids('195.А.2', 10)[0], 'p:106:195.А.2');
  assert.deepEqual(ids('195.А.3', 10)[0], 'p:106:195.А.3');
  assert.equal(ids('19-16', 10)[0], 'p:10:19-16');
  assert.equal(ids('3.А2', 10)[0], 'p:18:3.А2');
  assert.equal(ids('33-2', 10)[0], 'p:58:33-2');
  assert.equal(ids('20-2', 10)[0], 'p:12:20-2');
  assert.equal(ids('а20-1', 10)[0], 'p:12:а20-1');
  assert.equal(ids('400а.1ю', 10)[0], 'p:121:400а.1ю');

  // 19-16 не разбирается как «корпус 19 + номер 16» и не подменяется комнатой 16.
  const r19 = ids('19-16', 10);
  assert.ok(r19.includes('p:10:19-16'));
  assert.ok(!r19.includes('p:78:16'));
  assert.equal(searchJourney(index, '19-16', 10)[0].notation, 'sheet', 'notation:"sheet" у 19-16 сохраняется');
  assert.equal(searchJourney(index, '33-2', 10)[0].notation, 'sheet');
  // 20-2 не уходит в корпус 20 / комнату 2.
  assert.ok(!ids('20-2', 10).includes('p:99:2'));

  // Инженерные метки не схлопываются в обычный номер без пунктуации.
  assert.ok(!ids('3А2', 10).includes('p:18:3.А2'));
  assert.ok(!ids('3 а2', 10).includes('p:18:3.А2'));
  assert.ok(!ids('3 2', 10).includes('p:18:3.А2'));
  assert.ok(!ids('195 а 2', 10).includes('p:106:195.А.2'));
  assert.ok(!ids('1916', 10).includes('p:10:19-16'));

  // Остальные фильтры/различения (420 ≠ 420ю, Казармы 117, B3/В3) проверяются соседними тестами.
});

/* -------------------------------------------------------------------------- */
/* Казармы B3: 117 ↔ 207 без синтетического выхода к парадному входу          */
/* -------------------------------------------------------------------------- */

function makeB3RegressionIndex() {
  const atlas = {
    buildings: [
      { id: 37, name: 'B3 Фанагорийские казармы', block: 'B3 Фанагорийские казармы', levels: [{ id: 185, label: '1' }, { id: 186, label: '2' }] },
      { id: 28, name: 'Центр биомедицинсиких систем и технологий', block: 'C2 БиоМед', levels: [{ id: 155, label: '4' }] },
      { id: 7, name: 'Учебно-лабораторный корпус "Машиностроение"', block: 'D2 СМК', levels: [{ id: 29, label: '1' }] },
    ],
  };
  const nodes = [
    room('p:185:117', 185, [0, 0], '117', 37),
    {
      id: 'p:186:207', sheet: 186, point: [10, 10], kind: 'room', label: '207',
      center: [10, 10], building: 37, access: 'plan', aliases: ['ауд. 207'],
    },
    room('p:186:208', 186, [20, 10], '208', 37),
    { id: 'p:155:404', sheet: 155, point: [30, 10], kind: 'room', label: '404', center: [30, 10], building: 28, access: 'plan', aliases: [] },
    { id: 'p:29:101', sheet: 29, point: [40, 10], kind: 'room', label: '101', center: [40, 10], building: 7, access: 'plan', aliases: [] },
    junction('j:185:h1', 185, [0, 10]),
    junction('j:186:hN', 186, [20, 0]),
    { id: 's:185:lk2', sheet: 185, point: [5, 10], kind: 'stairs', label: 'Лестница ЛК №2', building: 37 },
    { id: 's:186:lk2', sheet: 186, point: [5, 0], kind: 'stairs', label: 'Лестница ЛК №2', building: 37 },
    { id: 'e:185:main', sheet: 185, point: [0, 20], kind: 'entrance', label: 'Вход в корпус B3 · главный вход (портик)', building: 37 },
    { id: 'b:37', sheet: 0, point: [-10, 0], kind: 'building', building: 37, label: 'Фанагорийские казармы', aliases: ['B3'] },
    { id: 'b:28', sheet: 0, point: [10, 0], kind: 'building', building: 28, label: 'Биомед', aliases: ['БМ', 'C2'] },
    { id: 'b:7', sheet: 0, point: [20, 0], kind: 'building', building: 7, label: 'Спецмашиностроение', aliases: ['М'] },
  ];
  const edges = [
    { a: 'p:185:117', b: 'j:185:h1', kind: 'walk', via: [[0, 3]] },
    { a: 'j:185:h1', b: 's:185:lk2', kind: 'walk' },
    { a: 'e:185:main', b: 'j:185:h1', kind: 'walk' },
    {
      a: 's:185:lk2', b: 's:186:lk2', kind: 'stairs',
      text: 'Поднимитесь по лестнице ЛК №2 на 2 этаж.', back: 'Спуститесь по лестнице ЛК №2 на 1 этаж.',
    },
    { a: 's:186:lk2', b: 'j:186:hN', kind: 'walk' },
    { a: 'j:186:hN', b: 'p:186:208', kind: 'walk', via: [[22, 4]] },
    {
      a: 'e:185:main', b: 'b:37', kind: 'gap',
      text: 'Выйдите из корпуса B3 через главный вход (портик) во двор; подход к точке корпуса b:37 на схеме кампуса не размечен.',
      back: 'Войдите в корпус B3 через главный вход (портик) со стороны двора; подход от точки корпуса b:37 на схеме кампуса не размечен.',
    },
    { a: 'b:37', b: 'b:28', kind: 'street' },
    { a: 'b:28', b: 'b:7', kind: 'street' },
  ];
  return buildJourneyIndex([{ nodes, edges }], atlas, { composites: [] });
}

test('Казармы B3: 117 ↔ 207 — none без synthetic gap к входу, сообщение без служебных id', () => {
  const index = makeB3RegressionIndex();
  for (const pair of [['p:185:117', 'p:186:207'], ['p:186:207', 'p:185:117']]) {
    const r = planJourney(index, pair);
    assertRouteShape(index, r);
    assert.equal(r.status, 'none');
    assert.deepEqual(r.steps, []);
    assert.match(r.message, /207 есть на плане, но проход к ней не подтверждён/);
    assert.doesNotMatch(r.message, /\(p:[^)]+\)|p:186:207|p:185:117|e:185:main|b:37/);
    assert.ok(!r.message.includes('(p:'));
  }

  // 207 (plan-only) и 208 (дверь) того же корпуса — тоже none, без выхода через парадный вход.
  const to208 = planJourney(index, ['p:186:207', 'p:186:208']);
  assertRouteShape(index, to208);
  assert.equal(to208.status, 'none');
  assert.deepEqual(to208.steps, []);

  // Подтверждённая лестница 117 → 208 сохраняется.
  const stairs = planJourney(index, ['p:185:117', 'p:186:208']);
  assertRouteShape(index, stairs);
  assert.equal(stairs.status, 'ok');
  assert.deepEqual(stairs.steps.map((s) => s.kind), ['walk', 'stairs', 'walk']);
  assert.equal(stairs.steps[1].title, 'Поднимитесь по лестнице ЛК №2 на 2 этаж.');
  assert.equal(stairs.steps[1].from, 's:185:lk2');
  assert.equal(stairs.steps[1].to, 's:186:lk2');
});

test('Казармы B3: маршруты из/к входу, b:37 и к другим зданиям сохранены', () => {
  const index = makeB3RegressionIndex();

  // Вход ↔ 207: синтетический gap допустим (вход — не помещение/ориентир), partial.
  const fromEntrance = planJourney(index, ['e:185:main', 'p:186:207']);
  assertRouteShape(index, fromEntrance);
  assert.equal(fromEntrance.status, 'partial');
  assert.deepEqual(fromEntrance.steps.map((s) => s.kind), ['gap']);
  assert.equal(fromEntrance.steps[0].from, 'e:185:main');
  assert.equal(fromEntrance.steps[0].to, 'p:186:207');
  const toEntrance = planJourney(index, ['p:186:207', 'e:185:main']);
  assertRouteShape(index, toEntrance);
  assert.equal(toEntrance.status, 'partial');
  assert.deepEqual(toEntrance.steps.map((s) => s.kind), ['gap']);
  assert.equal(toEntrance.steps[0].to, 'e:185:main');

  // 117 ↔ вход — реальный walk без gap.
  const roomToEntrance = planJourney(index, ['p:185:117', 'e:185:main']);
  assertRouteShape(index, roomToEntrance);
  assert.equal(roomToEntrance.status, 'ok');
  assert.deepEqual(roomToEntrance.steps.map((s) => s.kind), ['walk']);

  // b:37 ↔ 117 — реальный gap e:185:main ↔ b:37 + walk.
  const fromBuilding = planJourney(index, ['b:37', 'p:185:117']);
  assertRouteShape(index, fromBuilding);
  assert.equal(fromBuilding.status, 'partial');
  assert.deepEqual(fromBuilding.steps.map((s) => s.kind), ['gap', 'walk']);
  assert.match(fromBuilding.steps[0].title, /^Войдите в корпус B3/);

  // 117 → другой корпус (БМ): реальный выход + улица + синтетический gap у цели в другом здании.
  const otherBuilding = planJourney(index, ['p:185:117', 'p:155:404']);
  assertRouteShape(index, otherBuilding);
  assert.equal(otherBuilding.status, 'partial');
  assert.deepEqual(otherBuilding.steps.map((s) => s.kind), ['walk', 'gap', 'street', 'gap']);
  assert.equal(otherBuilding.steps[1].to, 'b:37');
  assert.equal(otherBuilding.steps[2].from, 'b:37');
  assert.equal(otherBuilding.steps[2].to, 'b:28');
  assert.equal(otherBuilding.steps[3].from, 'b:28');
  assert.equal(otherBuilding.steps[3].to, 'p:155:404');

  // 117 → b:28 и b:7 — улица из b:37 работает.
  const toB28 = planJourney(index, ['p:185:117', 'b:28']);
  assertRouteShape(index, toB28);
  assert.equal(toB28.status, 'partial');
  assert.deepEqual(toB28.steps.map((s) => s.kind), ['walk', 'gap', 'street']);
  assert.equal(toB28.steps[2].to, 'b:28');
});
