// Синтетические unit-тесты v2 для navigator/public/js/journey.js:
// слои/патчи/removeEdges, displayLabel/uncertain/КПП в поиске, поворот частей composites,
// двор/КПП-шаги, профили зон ГУК, options.gateId и gateIds, физическая длина, повороты на перекрёстках.
// Запуск: node --test navigator/tests/journey-v2.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildJourneyIndex, searchJourney, planJourney, journeyPoint } from '../public/js/journey.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

const room = (id, sheet, point, label, building, extra = {}) => ({
  id,
  sheet,
  point,
  kind: 'room',
  label,
  center: [point[0] + 1, point[1] + 1],
  building,
  access: 'door',
  aliases: [`ауд. ${label}`],
  ...extra,
});
const junction = (id, sheet, point, extra = {}) => ({ id, sheet, point, kind: 'junction', ...extra });
const walk = (a, b, extra = {}) => ({ a, b, kind: 'walk', ...extra });
const street = (a, b, via, extra = {}) => ({ a, b, kind: 'street', ...(via ? { via } : {}), ...extra });
const exit = (a, b, text, back) => ({ a, b, kind: 'exit', text, back });
const guide = (a, b, text, back) => ({ a, b, kind: 'guide', text, back });

const STEP_KINDS = new Set(['walk', 'street', 'stairs', 'lift', 'exit', 'guide', 'gap', 'stop', 'gate', 'yard']);
const NON_GRAPHIC = new Set(['stairs', 'lift', 'exit', 'guide', 'gap', 'stop', 'gate']);

function assertStepShape(index, step) {
  assert.deepEqual(Object.keys(step).sort(), ['detail', 'from', 'kind', 'level', 'points', 'title', 'to']);
  assert.ok(STEP_KINDS.has(step.kind), `неизвестный kind шага: ${step.kind}`);
  assert.equal(typeof step.title, 'string');
  assert.ok(step.title.length > 0, 'title не должен быть пустым');
  assert.equal(typeof step.detail, 'string');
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
  if (step.kind === 'street' || step.kind === 'yard') assert.equal(step.level, 0);
}

function assertRouteShape(index, route) {
  assert.ok(['ok', 'partial', 'none', 'same'].includes(route.status));
  assert.ok(Array.isArray(route.steps));
  assert.equal(typeof route.message, 'string');
  assert.ok(route.message.length > 0);
  assert.ok(Array.isArray(route.gateIds), 'gateIds должен быть массивом');
  for (const id of route.gateIds) assert.ok(index.byId.has(id), `gateIds: неизвестный узел ${id}`);
  for (const step of route.steps) assertStepShape(index, step);
  const allText = [route.message, ...route.steps.flatMap((s) => [s.title, s.detail])].join(' ');
  assert.doesNotMatch(allText, /МГН|маломобил|безбарьер|доступн/i);
  const gateSteps = route.steps.filter((s) => s.kind === 'gate').map((s) => s.from);
  const uniq = [...new Set(gateSteps)];
  assert.deepEqual(route.gateIds, uniq, 'gateIds должны совпадать с шагами КПП по ходу движения');
}

/* -------------------------------------------------------------------------- */
/* Патчи и removeEdges                                                         */
/* -------------------------------------------------------------------------- */

test('слои: patches поверх сырых узлов, aliases объединяются, removeEdges до своих рёбер', () => {
  const base = {
    nodes: [
      room('p:1:a', 5, [1, 1], 'A', 5, { access: 'plan', aliases: ['один', 'общий'] }),
      room('p:1:b', 5, [50, 1], 'B', 5),
      junction('j:1:1', 5, [25, 1]),
    ],
    edges: [
      walk('p:1:a', 'j:1:1'),
      walk('p:1:a', 'p:1:b'), // будет удалено слоем
    ],
  };
  const overlay = {
    nodes: [],
    edges: [
      walk('p:1:a', 'p:1:b', { via: [[25, 5]] }), // своё ребро после удаления
      walk('p:1:a', 'j:1:1', { note: 'дубль после removeEdges не трогаем' }),
    ],
    patches: [
      {
        id: 'p:1:a', point: [10, 20], access: 'door', label: 'A2',
        aliases: ['два', 'общий', 'ауд. A2'], sheet: 999, kind: 'poi', center: [99, 99],
      },
      { id: 'p:missing', point: [0, 0] },
    ],
    removeEdges: [['p:1:b', 'p:1:a'], ['bad']],
  };
  const index = buildJourneyIndex([base, overlay], { buildings: [] }, { composites: [] });

  const a = index.byId.get('p:1:a');
  assert.equal(a.point[0], 10);
  assert.equal(a.point[1], 20);
  assert.equal(a.access, 'door');
  assert.equal(a.label, 'A2');
  assert.deepEqual(a.aliases, ['один', 'общий', 'два', 'ауд. A2']);
  assert.equal(a.sheet, 5, 'патч не меняет sheet');
  assert.equal(a.kind, 'room', 'патч не меняет kind');
  assert.deepEqual(a.center, [99, 99], 'патч обновляет center валидной парой');
  // Исходные данные не мутированы.
  assert.deepEqual(base.nodes[0].point, [1, 1]);
  assert.equal(base.nodes[0].access, 'plan');
  assert.deepEqual(base.nodes[0].center, [2, 2]);

  // Старое ребро a—b удалено в обоих направлениях (пара задана как b,a), новое добавлено.
  const ab = index.edges.filter((e) => (e.a === 'p:1:a' && e.b === 'p:1:b') || (e.a === 'p:1:b' && e.b === 'p:1:a'));
  assert.equal(ab.length, 1);
  assert.deepEqual(ab[0].via, [[25, 5]]);
  // Ребро a—j1 из базового слоя не удалено; дубль из overlay добавился (removeEdges его не касается).
  const aj = index.edges.filter((e) => (e.a === 'p:1:a' && e.b === 'j:1:1') || (e.a === 'j:1:1' && e.b === 'p:1:a'));
  assert.equal(aj.length, 2);

  const codes = index.defects.map((d) => d.code);
  assert.ok(codes.includes('patch-unknown-node'));
  assert.ok(codes.includes('bad-remove-edge'));
});

test('патчи podium: point и center берутся валидной парой (212л новый центр), невалидные пропускаются', () => {
  const rawNodes = [
    { id: 'p:90:212л', sheet: 90, point: [895, 130], kind: 'room', label: '212л', center: [895, 130], building: 20, access: 'plan', aliases: [] },
    { id: 'p:90:214л', sheet: 90, point: [1000, 104], kind: 'room', label: '214л', center: [1000, 104], building: 20, access: 'plan', aliases: [] },
    { id: 'p:90:216л', sheet: 90, point: [1100, 104], kind: 'room', label: '216л', center: [1100, 104], building: 20, access: 'plan', aliases: [] },
  ];
  const patches = [
    { id: 'p:90:212л', point: [1271, 143], center: [1271, 143] },
    { id: 'p:90:214л', point: [1408], center: [1408, '104'] },
    { id: 'p:90:216л', center: [1460, 104] },
  ];
  const atlas = {
    buildings: [{ id: 20, name: 'УЛК', block: 'E1 УЛК', levels: [{ id: 90, label: '2', w: 4096, h: 1546 }] }],
  };
  const index = buildJourneyIndex([{ nodes: rawNodes, edges: [], patches }], atlas, { composites: [] });

  const n212 = index.byId.get('p:90:212л');
  assert.deepEqual(n212.point, [1271, 143]);
  assert.deepEqual(n212.center, [1271, 143]);

  // Невалидные пары не применяются, старые валидные координаты сохраняются.
  const n214 = index.byId.get('p:90:214л');
  assert.deepEqual(n214.point, [1000, 104]);
  assert.deepEqual(n214.center, [1000, 104]);
  const bad = index.defects.filter((d) => d.code === 'bad-patch' && d.id === 'p:90:214л');
  assert.equal(bad.length, 2, JSON.stringify(index.defects));

  // center без point обновляет только center; исходные объекты не мутированы.
  const n216 = index.byId.get('p:90:216л');
  assert.deepEqual(n216.point, [1100, 104]);
  assert.deepEqual(n216.center, [1460, 104]);
  assert.deepEqual(rawNodes[0].point, [895, 130]);
  assert.deepEqual(rawNodes[0].center, [895, 130]);
  assert.deepEqual(rawNodes[1].point, [1000, 104]);
});

/* -------------------------------------------------------------------------- */
/* Поиск: displayLabel, alias, uncertain, «проходная»                          */
/* -------------------------------------------------------------------------- */

test('поиск: displayLabel/alias из room-codes находятся, исходный label сохранён, uncertain исключён', () => {
  const index = buildJourneyIndex([{
    nodes: [
      room('p:12:201', 12, [0, 0], '201', 12, { aliases: ['ауд. 201'] }),
      room('p:21:195.А.2', 21, [1, 1], '195.А.2', 21, { aliases: ['ауд. 195.А.2'] }),
      room('p:12:uncertain', 12, [2, 2], '999', 12, { uncertain: true, aliases: ['тайная 999'] }),
      { id: 'poi:1:uncertain', sheet: 21, point: [2, 2], kind: 'poi', label: 'Спорный ориентир', uncertain: true },
      { id: 'b:12', sheet: 0, point: [0, 0], kind: 'building', building: 12, label: 'Э' },
    ],
    edges: [],
  }], {
    buildings: [
      { id: 12, name: 'Энергомашиностроение', levels: [{ id: 12, label: '1' }] },
      { id: 21, name: 'Северное крыло', levels: [{ id: 21, label: '4' }] },
    ],
  }, { composites: [] });

  const ids = (q, limit = 12) => searchJourney(index, q, limit).map((n) => n.id);
  const canon = index.byId.get('p:12:201');
  // room-codes применяет канон: исходный label не изменён, displayLabel/алиасы добавлены.
  assert.equal(canon.label, '201');
  assert.equal(canon.displayLabel, '201э');
  assert.ok(canon.aliases.includes('201э'));
  assert.equal(ids('201')[0], 'p:12:201');
  assert.equal(ids('201э')[0], 'p:12:201', 'поиск по displayLabel');
  assert.equal(ids('Э 201')[0], 'p:12:201', 'поиск по alias «корпус+номер»');
  assert.equal(ids('201 э')[0], 'p:12:201', 'поиск по alias с пробелом');
  assert.equal(ids('ауд. 201')[0], 'p:12:201');
  assert.equal(ids('195.А.2')[0], 'p:21:195.А.2');
  assert.equal(ids('ауд. 195.А.2')[0], 'p:21:195.А.2');
  assert.deepEqual(ids('999'), []);
  assert.deepEqual(ids('999э'), []);
  assert.deepEqual(ids('тайная 999'), []);
  assert.deepEqual(ids('Спорный ориентир'), []);
  // Ненайденный alias из произвольного поля не выдумывается.
  assert.deepEqual(ids('канон'), []);
});

test('поиск особых ориентиров: Э10/Э-10/Э 10 → yard:north, Портал ГУК → gate:portal по id; дефисы и 102э не ломаются', () => {
  const index = buildJourneyIndex([{
    nodes: [
      { id: 'yard:north', sheet: 0, point: [0, 0], kind: 'poi', label: 'Северный двор ГУК · арка', aliases: ['северный двор'] },
      { id: 'gate:portal', sheet: 0, point: [1, 0], kind: 'poi', label: 'Портал', gate: true, aliases: [] },
      room('p:48:102', 48, [10, 10], '102', 12, { aliases: ['102э'] }),
      room('p:10:19-16', 10, [20, 20], '19-16', 3, { notation: 'sheet', aliases: [] }),
    ],
    edges: [],
  }], {
    buildings: [
      { id: 12, name: 'Энергомашиностроение', block: 'B2', levels: [{ id: 48, label: '1', w: 100, h: 100 }] },
      { id: 3, name: 'Корпус 3', block: 'C', levels: [{ id: 10, label: '1', w: 100, h: 100 }] },
    ],
  }, { composites: [] });
  const ids = (q) => searchJourney(index, q, 12).map((n) => n.id);

  for (const q of ['Э10', 'Э-10', 'э-10', 'Э 10', 'э 10', 'Э  10']) {
    assert.deepEqual(ids(q), ['yard:north'], q);
  }
  assert.deepEqual(ids('Портал ГУК'), ['gate:portal']);
  assert.deepEqual(ids('портал гук'), ['gate:portal']);

  // Приоритет и различение дефисов для настоящих номеров сохраняются.
  assert.equal(ids('102э')[0], 'p:48:102');
  assert.ok(!ids('102-э').includes('p:48:102'));
  assert.ok(!ids('102-э').includes('yard:north'));
  assert.equal(ids('19-16')[0], 'p:10:19-16');
  assert.ok(!ids('1916').includes('p:10:19-16'));
  // Нет точного id — нет подмены особым ориентиром.
  const noAnchors = buildJourneyIndex([{ nodes: [room('p:1:1', 5, [0, 0], '1', 5)], edges: [] }], { buildings: [] }, { composites: [] });
  assert.deepEqual(searchJourney(noAnchors, 'Э-10', 5), []);
  assert.deepEqual(searchJourney(noAnchors, 'Портал ГУК', 5), []);
});

function makeGatesFixture({ gate2Disconnected = false, gate2InsideDisconnected = false, outsideTargetDisconnected = false } = {}) {
  const atlas = {
    buildings: [
      { id: 15, name: 'Учебный корпус - Слободской дворец', block: 'A1 ГУК', address: '105005, Москва, 2-я Бауманская, д. 5, стр. 1', levels: [{ id: 62, label: '1', w: 1000, h: 1000 }] },
      { id: 19, name: 'Высотный учебно-лабораторный корпус', block: 'A1 ГУК', address: '105005, Москва, 2-я Бауманская, д. 5, стр. 4', levels: [{ id: 75, label: '1', w: 1000, h: 1000 }] },
      { id: 20, name: 'Учебно-лабораторный корпус (УЛК)', block: 'E1 УЛК', address: '105082, Москва, Рубцовская наб., д. 2/18', levels: [{ id: 97, label: '10', w: 1000, h: 1000 }] },
      { id: 21, name: 'Учебный корпус "Е - Н"', block: 'A1 ГУК', address: '105005, Москва, 2-я Бауманская, д. 5, стр. 3', levels: [{ id: 103, label: '4', w: 1000, h: 1000 }] },
      { id: 47, name: 'Административное здание', block: 'B2 Квантум-парк', address: '105005, Москва, Бригадирский переулок, 13 (Квантум парк)', levels: [{ id: 232, label: '4', w: 1000, h: 1000 }] },
      { id: 8, name: 'Учебное здание на 2-й Бауманской, 7', block: 'A1 ГУК', address: '105005, Москва, 2-я Бауманская, д. 7, стр. 1', levels: [{ id: 10, label: '1', w: 1000, h: 1000 }] },
    ],
  };

  const nodes = [
    // Внутри ГУК: высотка 1 этаж и дворец.
    room('p:75:433', 75, [100, 500], '433', 19),
    room('p:62:219', 62, [60, 500], '219', 15),
    room('p:62:220', 62, [560, 500], '220', 15),
    { id: 'p:75:plan', sheet: 75, point: [100, 300], kind: 'room', label: 'Плановая', center: [100, 300], building: 19, access: 'plan', aliases: [] },
    { id: 'p:75:uncertain', sheet: 75, point: [100, 350], kind: 'room', label: 'Туманная', center: [100, 350], building: 19, access: 'plan', uncertain: true, aliases: [] },
    junction('j:75:main', 75, [300, 500]),
    { id: 'e:75:main', sheet: 75, point: [500, 500], kind: 'entrance', label: 'Портал · вестибюль высотки', building: 19 },
    junction('j:62:right', 62, [500, 480], { kind: 'entrance', label: 'Правый вход дворца' }),
    { id: 'e:62:right', sheet: 62, point: [500, 500], kind: 'entrance', label: 'Правый вход дворца', building: 15 },
    { id: 'e:62:left', sheet: 62, point: [100, 500], kind: 'entrance', label: 'Левый вход дворца', building: 15 },

    // КПП на листе 0.
    { id: 'gate:1', sheet: 0, point: [0, 0], kind: 'poi', building: 19, gate: true, label: 'Проходная №1', aliases: ['Проходная №1 · 2-я Бауманская'] },
    { id: 'gate:2', sheet: 0, point: [0, 350], kind: 'poi', building: 19, gate: true, label: 'Проходная №2', aliases: ['Проходная №2 · Бригадирский'] },
    { id: 'gate:portal', sheet: 0, point: [200, 100], kind: 'poi', building: 19, gate: true, label: 'Портал', aliases: ['Выход к Яузе'] },
    // Старый уличный ориентир с псевдонимом «проходная №1» — не должен искаться по слову «проходная».
    { id: 'b:19', sheet: 0, point: [-50, 0], kind: 'building', building: 19, label: 'ГУК', aliases: ['проходная №1'] },

    // Двор (только yard-рёбра) и улица.
    junction('yard:right', 0, [30, 0]),
    junction('yard:left', 0, [80, 0]),
    junction('j:0:north', 0, [0, -50]),
    junction('j:0:emb', 0, [240, 130]),
    junction('j:0:south', 0, [0, 350]),
    { id: 'b:20', sheet: 0, point: [540, 130], kind: 'building', building: 20, label: 'УЛК' },
    { id: 'b:47', sheet: 0, point: [0, 500], kind: 'building', building: 47, label: 'Квантум Парк' },
    { id: 'b:8', sheet: 0, point: [0, -200], kind: 'building', building: 8, label: 'Учебное здание' },

    // Внешний корпус УЛК.
    room('p:97:1015л', 97, [50, 50], '1015л', 20),
    { id: 'e:97:main', sheet: 97, point: [0, 0], kind: 'entrance', label: 'Вход в УЛК', building: 20 },

    // floorOnly+sheet 0: ориентиры этажа без точной координаты (фиктивные точки не рисовать).
    {
      id: 'p:fl:20:1016', sheet: 0, point: [12345, -999], kind: 'room', label: '1016',
      center: [12345, -999], building: 20, access: 'plan', aliases: ['ауд. 1016'], floorOnly: true,
    },
    {
      id: 'p:fl:999:5', sheet: 0, point: [-777, 54321], kind: 'room', label: '5',
      center: [-777, 54321], building: 999, access: 'plan', aliases: [], floorOnly: true,
    },
    {
      id: 'p:fl:21:77', sheet: 0, point: [7777, 8888], kind: 'room', label: '77',
      center: [7777, 8888], building: 21, access: 'plan', aliases: [], floorOnly: true,
    },
  ];

  const edges = [
    // Внутри ГУК.
    walk('p:75:433', 'j:75:main'),
    walk('j:75:main', 'e:75:main'),
    guide('e:75:main', 'j:62:right', 'Пройдите по указателям из вестибюля высотки во дворец.', 'Пройдите по указателям из дворца к высотке.'),
    walk('j:62:right', 'e:62:right'),
    walk('j:62:right', 'p:62:220'),
    walk('p:62:219', 'e:62:left'),
    walk('p:62:220', 'e:62:right', { via: [[540, 500]] }),

    // Выходы и двор.
    exit('e:75:main', 'gate:portal', 'Выйдите из высотки через Портал к набережной.', 'Войдите в вестибюль высотки через Портал.'),
    exit('e:62:right', 'yard:right', 'Выйдите из дворца через правый вход во двор.', 'Войдите во дворец через правый вход из двора.'),
    exit('e:62:left', 'yard:left', 'Выйдите из дворца через левый вход во двор.', 'Войдите во дворец через левый вход из двора.'),
    street('gate:1', 'yard:right', null, { zone: 'yard', text: 'Пройдите от КПП №1 во двор.', back: 'Вернитесь из двора к КПП №1.' }),
    street('yard:left', 'yard:right', [[55, 5]], { zone: 'yard', text: 'Пройдите через двор к правому входу.', back: 'Пройдите через двор к левому входу.', schematic: true }),
    ...(gate2Disconnected || gate2InsideDisconnected ? [] : [street('yard:left', 'gate:2', null, { zone: 'yard', text: 'Пройдите от дворца к КПП №2.', back: 'Пройдите от КПП №2 к дворцу.' })]),

    // Уличная сеть снаружи.
    street('gate:1', 'j:0:north'),
    ...(gate2Disconnected ? [] : [street('gate:2', 'j:0:south')]),
    street('gate:portal', 'j:0:emb'),
    street('j:0:north', 'j:0:emb'),
    street('j:0:emb', 'j:0:south'),
    street('j:0:north', 'j:0:south'),
    street('j:0:north', 'b:8'),
    ...(outsideTargetDisconnected ? [] : [street('j:0:emb', 'b:20')]),
    street('j:0:south', 'b:47'),
    street('gate:1', 'b:19'),
    exit('e:97:main', 'b:20', 'Выйдите из УЛК.', 'Войдите в УЛК с улицы.'),
    walk('e:97:main', 'p:97:1015л'),
  ];

  return buildJourneyIndex([{ nodes, edges }], atlas, { composites: [] });
}

test('поиск КПП: слово «проходная» возвращает только gate-узлы, включая Портал; b:19 не попадает', () => {
  const index = makeGatesFixture();
  const ids = (q, limit = 12) => searchJourney(index, q, limit).map((n) => n.id);

  const gates = ids('проходная');
  assert.equal(gates.length, 3, `ожидались 3 КПП, получено: ${gates.join(', ')}`);
  assert.ok(gates.includes('gate:1') && gates.includes('gate:2') && gates.includes('gate:portal'));
  assert.ok(!gates.includes('b:19'), 'b:19 не ищется по слову «проходная»');
  assert.deepEqual(ids('проходная 2'), ['gate:2']);
  assert.deepEqual(ids('проходная портал'), ['gate:portal']);
  assert.equal(ids('Портал')[0], 'gate:portal');
  assert.ok(!ids('проходная').some((id) => id === 'p:62:219'));
});

/* -------------------------------------------------------------------------- */
/* Поворот частей composites                                                   */
/* -------------------------------------------------------------------------- */

test('composites: part.rotate 0/90/180/270 по часовой + перенос, затем scale/offset', () => {
  const atlas = {
    buildings: [{ id: 19, name: 'Высотка', levels: [{ id: 75, label: '1', w: 100, h: 40 }] }],
  };
  const point = [10, 5];
  const cases = [
    { rotate: 0, expected: [30, 30] },
    { rotate: 90, expected: [80, 40] },   // (h−y, x) = (35,10) → 10+2·35, 20+2·10
    { rotate: 180, expected: [190, 90] }, // (w−x, h−y) = (90,35)
    { rotate: 270, expected: [20, 200] }, // (y, w−x) = (5,90)
  ];
  for (const { rotate, expected } of cases) {
    const comps = {
      composites: [{
        id: 9101, floor: 1, label: '1 этаж',
        parts: [{ role: 'tower', level: 75, scale: 2, offset: [10, 20], rotate }],
      }],
    };
    const index = buildJourneyIndex([{
      nodes: [{ id: 'p:75:1', sheet: 75, point, kind: 'room', label: '1', center: [0, 0], building: 19 }],
      edges: [],
    }], atlas, comps);
    assert.equal(index.defects.length, 0, JSON.stringify(index.defects));
    assert.deepEqual(journeyPoint(index, 'p:75:1'), { level: 9101, point: expected }, `rotate ${rotate}`);
  }

  // Некорректный поворот и поворот без размеров листа фиксируются, часть не добавляется.
  const bad = buildJourneyIndex([], atlas, {
    composites: [{
      id: 9102, floor: 1, label: 'x',
      parts: [
        { role: 'a', level: 75, scale: 1, offset: [0, 0], rotate: 45 },
        { role: 'b', level: 999, scale: 1, offset: [0, 0], rotate: 90 },
      ],
    }],
  });
  const codes = bad.defects.map((d) => d.code);
  assert.ok(codes.includes('bad-composite-rotate'));
  assert.ok(codes.includes('composite-rotate-size'));
  assert.equal(bad.composites.has(75), false);
  assert.equal(bad.composites.has(999), false);
});

/* -------------------------------------------------------------------------- */
/* Профили зон, двор, КПП                                                      */
/* -------------------------------------------------------------------------- */

test('ГУК → ГУК: двор двумя дверями без КПП допустим, уличного обхода и КПП нет', () => {
  const index = makeGatesFixture();
  const route = planJourney(index, ['p:62:219', 'p:62:220']);
  assertRouteShape(index, route);
  assert.equal(route.status, 'ok');
  assert.deepEqual(route.gateIds, []);
  const kinds = route.steps.map((s) => s.kind);
  assert.deepEqual(kinds, ['walk', 'exit', 'yard', 'exit', 'walk']);
  assert.ok(!kinds.includes('gate'));
  assert.ok(!kinds.includes('street'));
  const yard = route.steps.find((s) => s.kind === 'yard');
  assert.equal(yard.title, 'Пройдите через двор к правому входу.');
  assert.match(yard.detail, /схематичн/i);
  assert.equal(yard.from, 'yard:left');
  assert.equal(yard.to, 'yard:right');
  assert.deepEqual(yard.points, [[80, 0], [55, 5], [30, 0]]);

  // Обратно: направленный текст back, тот же маршрут без КПП.
  const back = planJourney(index, ['p:62:220', 'p:62:219']);
  assertRouteShape(index, back);
  assert.equal(back.status, 'ok');
  assert.deepEqual(back.gateIds, []);
  assert.equal(back.steps.find((s) => s.kind === 'yard').title, 'Пройдите через двор к левому входу.');
  assert.deepEqual(back.steps.map((s) => s.kind), ['walk', 'exit', 'yard', 'exit', 'walk']);

  // Высотка → дворец: только внутри комплекса (guide между корпусами), без улицы и КПП.
  const inside = planJourney(index, ['p:75:433', 'p:62:219']);
  assertRouteShape(index, inside);
  assert.equal(inside.status, 'ok');
  assert.deepEqual(inside.gateIds, []);
  assert.ok(!inside.steps.some((s) => s.kind === 'gate' || s.kind === 'street'));
});

test('граница ГУК ↔ внешний корпус: авто-КПП по адресу/длине, gateIds по ходу движения', () => {
  const index = makeGatesFixture();

  // УЛК (Рубцовская наб.) из высотки → Портал.
  const toUlk = planJourney(index, ['p:75:433', 'b:20']);
  assertRouteShape(index, toUlk);
  assert.equal(toUlk.status, 'ok');
  assert.deepEqual(toUlk.gateIds, ['gate:portal']);
  assert.deepEqual(toUlk.steps.map((s) => s.kind), ['walk', 'exit', 'gate', 'street']);
  const gate = toUlk.steps[2];
  assert.equal(gate.from, 'gate:portal');
  assert.equal(gate.to, 'gate:portal');
  assert.equal(gate.title, 'Портал');
  assert.match(gate.detail, /Выход с территории ГУК/);
  assert.match(gate.detail, /Нужен пропуск/);
  assert.equal(gate.level, 0);
  assert.deepEqual(gate.points, [[200, 100]]);
  assert.equal(toUlk.steps[1].title, 'Выйдите из высотки через Портал к набережной.');
  assert.equal(toUlk.steps[3].from, 'gate:portal');
  assert.equal(toUlk.steps[3].to, 'b:20');

  // Обратно УЛК → высотка: вход через тот же Портал, сторона «Вход на территорию».
  const fromUlk = planJourney(index, ['b:20', 'p:75:433']);
  assertRouteShape(index, fromUlk);
  assert.equal(fromUlk.status, 'ok');
  assert.deepEqual(fromUlk.gateIds, ['gate:portal']);
  assert.deepEqual(fromUlk.steps.map((s) => s.kind), ['street', 'gate', 'exit', 'walk']);
  assert.match(fromUlk.steps[1].detail, /Вход на территорию ГУК/);
  assert.match(fromUlk.steps[1].detail, /Нужен пропуск/);
  assert.equal(fromUlk.steps[2].title, 'Войдите в вестибюль высотки через Портал.');

  // Квантум Парк (Бригадирский пер.) → КПП №2.
  const toQuantum = planJourney(index, ['p:75:433', 'b:47']);
  assertRouteShape(index, toQuantum);
  assert.equal(toQuantum.status, 'ok');
  assert.deepEqual(toQuantum.gateIds, ['gate:2']);
  assert.equal(toQuantum.steps.find((s) => s.kind === 'gate').title, 'Проходная №2');
  assert.equal(toQuantum.steps[toQuantum.steps.length - 1].kind, 'street');

  // 2-я Бауманская (север) → КПП №1.
  const toNorth = planJourney(index, ['p:75:433', 'b:8']);
  assertRouteShape(index, toNorth);
  assert.equal(toNorth.status, 'ok');
  assert.deepEqual(toNorth.gateIds, ['gate:1']);
  assert.equal(toNorth.steps.find((s) => s.kind === 'gate').title, 'Проходная №1');

  // Внешняя комната УЛК: граница также проходит через КПП.
  const toUlkRoom = planJourney(index, ['p:75:433', 'p:97:1015л']);
  assertRouteShape(index, toUlkRoom);
  assert.equal(toUlkRoom.status, 'ok');
  assert.deepEqual(toUlkRoom.gateIds, ['gate:portal']);
  assert.equal(toUlkRoom.steps[toUlkRoom.steps.length - 1].to, 'p:97:1015л');
  assert.doesNotMatch(toUlkRoom.message, /p:|gate:/);
});

test('options.gateId: явный КПП только на границе ГУК↔внешний корпус, внутренние/внешние плечи не трогает', () => {
  const index = makeGatesFixture();

  // Явный КПП №2 для УЛК: не переназначается, хотя Портал короче и приоритетнее.
  const forced = planJourney(index, ['p:75:433', 'b:20'], { gateId: 'gate:2' });
  assertRouteShape(index, forced);
  assert.equal(forced.status, 'ok');
  assert.deepEqual(forced.gateIds, ['gate:2']);
  assert.equal(forced.steps.find((s) => s.kind === 'gate').title, 'Проходная №2');
  assert.match(forced.steps.find((s) => s.kind === 'gate').detail, /Выход с территории ГУК/);

  const forcedBack = planJourney(index, ['p:62:219', 'b:47'], { gateId: 'gate:1' });
  assertRouteShape(index, forcedBack);
  assert.equal(forcedBack.status, 'ok');
  assert.deepEqual(forcedBack.gateIds, ['gate:1']);
  // Из дворца к КПП №1: walk, exit, yard (yard:left→yard:right? или yard:right), gate, street…
  assert.ok(forcedBack.steps.some((s) => s.kind === 'yard'));

  // Явный gateId не вставляется на плече ГУК→ГУК (и маршрут не меняется вовсе).
  const insideAuto = planJourney(index, ['p:62:219', 'p:62:220']);
  const inside = planJourney(index, ['p:62:219', 'p:62:220'], { gateId: 'gate:2' });
  assertRouteShape(index, inside);
  assert.equal(inside.status, 'ok');
  assert.deepEqual(inside.gateIds, []);
  assert.ok(!inside.steps.some((s) => s.kind === 'gate'));
  assert.deepEqual(inside.steps, insideAuto.steps, 'gateId не влияет на ГУК→ГУК');
  for (const st of inside.steps) {
    assert.ok(!/^gate:/.test(st.from) && !/^gate:/.test(st.to), 'в ГУК→ГУК не должно быть КПП');
  }

  // Явный gateId не вставляется между двумя внешними корпусами и не меняет маршрут.
  const externalAuto = planJourney(index, ['b:8', 'b:20']);
  const external = planJourney(index, ['b:8', 'b:20'], { gateId: 'gate:2' });
  assertRouteShape(index, external);
  assert.equal(external.status, 'ok');
  assert.deepEqual(external.gateIds, []);
  assert.ok(!external.steps.some((s) => s.kind === 'gate'));
  assert.deepEqual(external.steps, externalAuto.steps, 'gateId не влияет на маршрут двух внешних точек');
  assert.deepEqual(external.gateIds, externalAuto.gateIds);
  // И такой маршрут не идёт транзитом через охраняемую территорию/КПП.
  const nodeIds = new Set();
  for (const s of external.steps) { nodeIds.add(s.from); nodeIds.add(s.to); }
  for (const id of nodeIds) {
    assert.ok(!index.insideIds.has(id), `внешний маршрут не должен заходить в ГУК/двор: ${id}`);
    assert.ok(!/^(gate:|yard:)/.test(id), `внешний маршрут не должен проходить КПП/двор: ${id}`);
  }

  // Явный недостижимый КПП: НЕ молчаливая замена — в сообщении явно сказано о замене и причине.
  const broken = makeGatesFixture({ gate2Disconnected: true });
  const fallback = planJourney(broken, ['p:75:433', 'b:20'], { gateId: 'gate:2' });
  assertRouteShape(broken, fallback);
  assert.equal(fallback.status, 'ok');
  assert.deepEqual(fallback.gateIds, ['gate:portal']);
  assert.match(fallback.message, /замена/i);
  assert.match(fallback.message, /недостижим/);
  assert.match(fallback.message, /«Портал»/);

  // Явный КПП отсутствует в данных (есть только остальные) — тоже явная замена с причиной.
  const onlyPortal = buildJourneyIndex([{
    nodes: [
      room('p:1:r', 75, [0, 0], 'R', 19),
      { id: 'e:75:main', sheet: 75, point: [10, 0], kind: 'entrance', label: 'Портал · вестибюль высотки', building: 19 },
      { id: 'gate:portal', sheet: 0, point: [20, 0], kind: 'poi', building: 19, gate: true, label: 'Портал' },
      { id: 'b:20', sheet: 0, point: [50, 0], kind: 'building', building: 20, label: 'УЛК' },
      junction('j:0:1', 0, [35, 0]),
    ],
    edges: [
      walk('p:1:r', 'e:75:main'),
      exit('e:75:main', 'gate:portal', 'Выйдите через Портал.', 'Войдите через Портал.'),
      street('gate:portal', 'j:0:1'),
      street('j:0:1', 'b:20'),
    ],
  }], { buildings: [{ id: 20, name: 'УЛК', address: 'Рубцовская наб., д. 2/18', levels: [] }] }, { composites: [] });
  const missingGate = planJourney(onlyPortal, ['p:1:r', 'b:20'], { gateId: 'gate:2' });
  assertRouteShape(onlyPortal, missingGate);
  assert.equal(missingGate.status, 'ok');
  assert.deepEqual(missingGate.gateIds, ['gate:portal']);
  assert.match(missingGate.message, /не найден в данных/i);
  assert.match(missingGate.message, /замена/i);
  assert.match(missingGate.message, /«Портал»/);

  // Явный КПП достижим только частично (через gap): не подменяем, отдаём partial с объяснением.
  const partialGate = makeGatesFixture({ gate2InsideDisconnected: true });
  const partialRes = planJourney(partialGate, ['p:75:433', 'b:20'], { gateId: 'gate:2' });
  assertRouteShape(partialGate, partialRes);
  assert.equal(partialRes.status, 'partial');
  assert.deepEqual(partialRes.gateIds, ['gate:2']);
  assert.equal(partialRes.steps.find((s) => s.kind === 'gate').title, 'Проходная №2');
  assert.match(partialRes.message, /не проверен целиком/);
  assert.doesNotMatch(partialRes.message, /замен/i, 'явный КПП не заменяется, раз частичный путь через него есть');

  // Явный КПП недостижим и других путей нет: статус none с объяснением, без тихой подмены.
  const isolated = makeGatesFixture({ outsideTargetDisconnected: true });
  const none = planJourney(isolated, ['p:75:433', 'b:20'], { gateId: 'gate:2' });
  assertRouteShape(isolated, none);
  assert.equal(none.status, 'none');
  assert.deepEqual(none.steps, []);
  assert.deepEqual(none.gateIds, []);
  assert.match(none.message, /выбранный КПП/i);
  assert.match(none.message, /«Проходная №2»/);
  assert.match(none.message, /путь через другие КПП не найден/i);

  // В данных без КПП явный gateId не учитывается молча: честное ограничение в сообщении.
  const legacy = buildJourneyIndex([{
    nodes: [
      room('p:1:a', 75, [0, 0], 'A', 19),
      { id: 'e:1:exit', sheet: 75, point: [10, 0], kind: 'entrance', label: 'Выход из ГУК', building: 19 },
      { id: 'b:20', sheet: 0, point: [50, 0], kind: 'building', building: 20, label: 'УЛК' },
    ],
    edges: [
      walk('p:1:a', 'e:1:exit'),
      exit('e:1:exit', 'b:20', 'Выйдите из ГУК.', 'Войдите в ГУК.'),
    ],
  }], { buildings: [{ id: 20, name: 'УЛК', levels: [] }] }, { composites: [] });
  const legacyLeg = planJourney(legacy, ['p:1:a', 'b:20'], { gateId: 'gate:2' });
  assert.equal(legacyLeg.status, 'ok');
  assert.deepEqual(legacyLeg.gateIds, []);
  assert.match(legacyLeg.message, /нет размеченных КПП/i);
});

test('КПП как старт/финиш равноправен: внутрь/наружу без второго КПП, между КПП — только улица', () => {
  const index = makeGatesFixture();

  const roomToGate = planJourney(index, ['p:62:219', 'gate:2']);
  assertRouteShape(index, roomToGate);
  assert.equal(roomToGate.status, 'ok');
  assert.deepEqual(roomToGate.gateIds, ['gate:2']);
  assert.deepEqual(roomToGate.steps.map((s) => s.kind), ['walk', 'exit', 'yard', 'gate']);
  assert.match(roomToGate.steps[3].detail, /Выход с территории ГУК/);

  const gateToRoom = planJourney(index, ['gate:2', 'p:62:219']);
  assertRouteShape(index, gateToRoom);
  assert.equal(gateToRoom.status, 'ok');
  assert.deepEqual(gateToRoom.gateIds, ['gate:2']);
  assert.deepEqual(gateToRoom.steps.map((s) => s.kind), ['gate', 'yard', 'exit', 'walk']);
  assert.match(gateToRoom.steps[0].detail, /Вход на территорию ГУК/);

  const gateToOutside = planJourney(index, ['gate:1', 'b:47']);
  assertRouteShape(index, gateToOutside);
  assert.equal(gateToOutside.status, 'ok');
  assert.deepEqual(gateToOutside.gateIds, ['gate:1']);
  assert.deepEqual(gateToOutside.steps.map((s) => s.kind), ['gate', 'street']);
  assert.match(gateToOutside.steps[0].detail, /У КПП со стороны улицы/);

  const gateToGate = planJourney(index, ['gate:1', 'gate:2']);
  assertRouteShape(index, gateToGate);
  assert.equal(gateToGate.status, 'ok');
  assert.deepEqual(gateToGate.gateIds, ['gate:1', 'gate:2']);
  assert.deepEqual(gateToGate.steps.map((s) => s.kind), ['gate', 'street', 'gate']);
  assert.equal(gateToGate.steps[1].from, 'gate:1');
  assert.equal(gateToGate.steps[1].to, 'gate:2');
  // Прямой уличный отрезок j:north—j:south (400 м) не идёт через ГУК/двор.
  const nodeIds = gateToGate.steps.map((s) => s.from);
  assert.ok(!nodeIds.some((id) => index.insideIds.has(id)));
});

test('синтетический gap через КПП: plan-точка ГУК → внешний корпус; uncertain не используется', () => {
  const index = makeGatesFixture();

  const planToUlk = planJourney(index, ['p:75:plan', 'b:20']);
  assertRouteShape(index, planToUlk);
  assert.equal(planToUlk.status, 'partial');
  assert.equal(planToUlk.steps[0].kind, 'gap');
  assert.ok(planToUlk.gateIds.length === 1, 'переход границы ГУК всё равно проходит через КПП');
  const gate = index.byId.get(planToUlk.gateIds[0]);
  assert.ok(gate && gate.gate === true);
  assert.ok(planToUlk.steps.some((s) => s.kind === 'gate'));
  assert.match(planToUlk.message, /не проверен целиком/);

  const uncertain = planJourney(index, ['p:75:uncertain', 'b:20']);
  assertRouteShape(index, uncertain);
  assert.equal(uncertain.status, 'none');
  assert.deepEqual(uncertain.steps, []);
  assert.deepEqual(uncertain.gateIds, []);
  assert.deepEqual(searchJourney(index, 'Туманная'), []);
});

test('физическая длина, а не число узлов: цепочка коротких рёбер короче одного длинного via', () => {
  const index = buildJourneyIndex([{
    nodes: [
      junction('j:0:a', 0, [0, 0]),
      junction('j:0:b', 0, [100, 0]),
      junction('j:0:1', 0, [20, 0]),
      junction('j:0:2', 0, [40, 0]),
      junction('j:0:3', 0, [60, 0]),
      junction('j:0:4', 0, [80, 0]),
    ],
    edges: [
      street('j:0:a', 'j:0:b', [[50, 200]]), // 1 ребро, ~412 м
      street('j:0:a', 'j:0:1'),
      street('j:0:1', 'j:0:2'),
      street('j:0:2', 'j:0:3'),
      street('j:0:3', 'j:0:4'),
      street('j:0:4', 'j:0:b'), // 5 рёбер, ровно 100 м
    ],
  }], { buildings: [] }, { composites: [] });
  const route = planJourney(index, ['j:0:a', 'j:0:b']);
  assertRouteShape(index, route);
  assert.equal(route.status, 'ok');
  assert.deepEqual(route.steps.map((s) => s.kind), ['street']);
  assert.deepEqual(route.steps[0].points, [[0, 0], [20, 0], [40, 0], [60, 0], [80, 0], [100, 0]]);
  assert.equal(route.steps[0].from, 'j:0:a');
  assert.equal(route.steps[0].to, 'j:0:b');
});

/* -------------------------------------------------------------------------- */
/* Повороты на важных перекрёстках                                             */
/* -------------------------------------------------------------------------- */

test('повороты: именованный перекрёсток с поворотом делит walk-шаг, обычный перекрёсток — нет', () => {
  const nodes = [
    room('p:a', 5, [0, 0], 'A', undefined),
    junction('j:1:t', 5, [100, 0], { label: 'Главный перекрёсток' }),
    junction('j:1:u', 5, [100, 100]), // поворот без имени — не делим
    room('p:b', 5, [200, 100], 'B', undefined),
  ];
  const edges = [
    walk('p:a', 'j:1:t'),
    walk('j:1:t', 'j:1:u'),
    walk('j:1:u', 'p:b'),
  ];
  const index = buildJourneyIndex([{ nodes, edges }], { buildings: [] }, { composites: [] });
  const route = planJourney(index, ['p:a', 'p:b']);
  assertRouteShape(index, route);
  assert.equal(route.status, 'ok');
  assert.deepEqual(route.steps.map((s) => s.kind), ['walk', 'walk']);
  assert.equal(route.steps[0].from, 'p:a');
  assert.equal(route.steps[0].to, 'j:1:t');
  assert.deepEqual(route.steps[0].points, [[0, 0], [100, 0]]);
  assert.equal(route.steps[1].from, 'j:1:t');
  assert.equal(route.steps[1].to, 'p:b');
  assert.deepEqual(route.steps[1].points, [[100, 0], [100, 100], [200, 100]]);
  assert.match(route.steps[0].detail, /Главный перекрёсток/);
  assert.equal(route.steps[1].title, 'Идите к помещению «B»');
  assert.match(route.steps[1].detail, /Ориентир: главный перекрёсток/);

  // Без подписи тот же маршрут — один walk-шаг (старое поведение не ломается).
  const plain = buildJourneyIndex([{
    nodes: nodes.map((n) => (n.id === 'j:1:t' ? junction('j:1:t', 5, [100, 0]) : n)),
    edges,
  }], { buildings: [] }, { composites: [] });
  const plainRoute = planJourney(plain, ['p:a', 'p:b']);
  assert.deepEqual(plainRoute.steps.map((s) => s.kind), ['walk']);
  assert.deepEqual(plainRoute.steps[0].points, [[0, 0], [100, 0], [100, 100], [200, 100]]);
});

test('повороты: прямая через именованный ориентир тоже делится, а прямой безымянный — нет', () => {
  const index = buildJourneyIndex([{
    nodes: [
      room('p:a', 5, [0, 0], 'A', undefined),
      { id: 'poi:1:stand', sheet: 5, point: [50, 0], kind: 'poi', label: 'Стенд', building: 1 },
      junction('j:1:m', 5, [100, 0]),
      room('p:b', 5, [150, 0], 'B', undefined),
    ],
    edges: [walk('p:a', 'poi:1:stand'), walk('poi:1:stand', 'j:1:m'), walk('j:1:m', 'p:b')],
  }], { buildings: [] }, { composites: [] });
  const route = planJourney(index, ['p:a', 'p:b']);
  assert.deepEqual(route.steps.map((s) => s.kind), ['walk', 'walk']);
  assert.equal(route.steps[0].to, 'poi:1:stand');
  assert.equal(route.steps[1].from, 'poi:1:stand');
  assert.deepEqual(route.steps[1].points, [[50, 0], [100, 0], [150, 0]]);
});

/* -------------------------------------------------------------------------- */
/* floorOnly + sheet 0 и устойчивость к сломанному необязательному слою        */
/* -------------------------------------------------------------------------- */

test('floorOnly+sheet 0: без фиктивных точек, ограничение и b:-ориентир; без b: — отказ с сообщением', () => {
  const index = makeGatesFixture();
  const fl20 = 'p:fl:20:1016';
  const fl999 = 'p:fl:999:5';
  const flGuk = 'p:fl:21:77';
  const fakePoints = [[12345, -999], [-777, 54321], [7777, 8888]];
  const containsFake = (route) => route.steps.some((s) => s.points.some((p) => fakePoints.some((f) => f[0] === p[0] && f[1] === p[1])));

  // Старт обычный → floorOnly в корпусе 20 (есть b:20): ведём до b:20, partial + правдивое ограничение.
  const toFl = planJourney(index, ['p:75:433', fl20]);
  assertRouteShape(index, toFl);
  assert.equal(toFl.status, 'partial');
  assert.equal(containsFake(toFl), false, 'фиктивные точки floorOnly не рисуются');
  assert.ok(!toFl.steps.some((s) => s.from === fl20 || s.to === fl20), 'шаги не ссылаются на floorOnly-точку');
  assert.equal(toFl.steps[toFl.steps.length - 1].to, 'b:20');
  assert.deepEqual(toFl.gateIds, ['gate:portal']);
  assert.match(toFl.message, /ориентир этажа/i);
  assert.match(toFl.message, /только до ориентира корпуса/i);
  assert.match(toFl.message, /не проверен/i);
  assert.match(toFl.message, /1016/);
  assert.match(toFl.message, /УЛК/);
  assert.doesNotMatch(toFl.message, /p:fl|b:20|gate:/);

  // Обратно floorOnly → обычная точка: старт с b:20, тот же КПП и ограничение.
  const fromFl = planJourney(index, [fl20, 'p:75:433']);
  assertRouteShape(index, fromFl);
  assert.equal(fromFl.status, 'partial');
  assert.equal(containsFake(fromFl), false);
  assert.equal(fromFl.steps[0].from, 'b:20');
  assert.deepEqual(fromFl.gateIds, ['gate:portal']);
  assert.match(fromFl.message, /ориентир этажа/i);

  // floorOnly в ГУК без надёжного узла своего этажа: не выводим на улицу/КПП, а none с объяснением.
  const toFlGuk = planJourney(index, ['p:75:433', flGuk]);
  assertRouteShape(index, toFlGuk);
  assert.equal(toFlGuk.status, 'none');
  assert.deepEqual(toFlGuk.steps, []);
  assert.deepEqual(toFlGuk.gateIds, []);
  assert.equal(containsFake(toFlGuk), false);
  assert.match(toFlGuk.message, /Ориентир этажа \(северного крыла\), дальше номер уточните на месте/);
  assert.match(toFlGuk.message, /уличные обходы внутри ГУК не используются/i);

  // Здания 999 нет и b:999 нет: маршрут не строится, сообщение правдиво и без служебных id.
  const noBuilding = planJourney(index, ['p:75:433', fl999]);
  assertRouteShape(index, noBuilding);
  assert.equal(noBuilding.status, 'none');
  assert.deepEqual(noBuilding.steps, []);
  assert.deepEqual(noBuilding.gateIds, []);
  assert.match(noBuilding.message, /ориентир этажа/i);
  assert.match(noBuilding.message, /не найден/i);
  assert.doesNotMatch(noBuilding.message, /p:fl|b:20/);

  // b:20 → floorOnly того же корпуса: якоря совпали, но исходные точки разные — отказ с ограничением.
  const collapsed = planJourney(index, ['b:20', fl20]);
  assertRouteShape(index, collapsed);
  assert.equal(collapsed.status, 'none');
  assert.deepEqual(collapsed.steps, []);
  assert.match(collapsed.message, /ориентир этажа/i);

  // Одна и та же floorOnly-точка дважды — same с честным ограничением.
  const sameFl = planJourney(index, [fl20, fl20]);
  assertRouteShape(index, sameFl);
  assert.equal(sameFl.status, 'same');
  assert.deepEqual(sameFl.steps, []);
  assert.match(sameFl.message, /ориентир этажа/i);

  // floorOnly-точка находится поиском (подтверждённый ориентир этажа, не uncertain).
  assert.equal(searchJourney(index, '1016', 5)[0].id, fl20);
});

test('сломанный или отсутствующий необязательный слой не роняет сборку и остальные маршруты', () => {
  const base = {
    nodes: [
      room('p:103:420', 103, [0, 0], '420', 21),
      junction('j:103:1', 103, [10, 0]),
      room('p:103:421', 103, [20, 0], '421', 21),
    ],
    edges: [walk('p:103:420', 'j:103:1'), walk('j:103:1', 'p:103:421')],
  };
  const chunks = [
    null,
    base,
    { nodes: 'broken', edges: 42, patches: 'oops', removeEdges: 'nope' },
    'not-an-object',
    [],
    {
      nodes: [null, 7, { id: 'bad id' }, { id: 'x', sheet: 0, point: [0, 0], kind: 'poi', label: 'X' }],
      edges: [null, { a: 1, b: 2 }],
      patches: [null, { id: 'no-such' }],
      removeEdges: [null, ['x', 'x']],
    },
    undefined,
  ];
  let index;
  assert.doesNotThrow(() => { index = buildJourneyIndex(chunks, null, null); });
  assert.ok(index.byId.has('p:103:420'));
  assert.ok(index.byId.has('p:103:421'));
  const route = planJourney(index, ['p:103:420', 'p:103:421']);
  assert.equal(route.status, 'ok');
  assert.deepEqual(route.steps.map((s) => s.kind), ['walk']);
  assert.deepEqual(route.steps[0].points, [[0, 0], [10, 0], [20, 0]]);
  assert.equal(searchJourney(index, '420')[0].id, 'p:103:420');
  const codes = new Set(index.defects.map((d) => d.code));
  for (const code of ['missing-chunk', 'bad-chunk-nodes', 'bad-chunk-edges', 'bad-patches', 'bad-remove-edges', 'bad-patch', 'bad-remove-edge', 'patch-unknown-node']) {
    assert.ok(codes.has(code), `ожидался дефект ${code}`);
  }
});

test('H2 вертикаль: лифт неизбежен (лестница на старте gap) — остаёмся на лифте; остановка разрешает смену', () => {
  const liftEdge = (a, b, fromF, toF) => ({
    a, b, kind: 'lift',
    text: `Можно подняться на лифте P с ${fromF} на ${toF} этаж, если он работает.`,
    back: `Можно спуститься на лифте P с ${toF} на ${fromF} этаж, если он работает.`,
  });
  const stairEdge = (a, b, fromF, toF) => ({
    a, b, kind: 'stairs',
    text: `Поднимитесь по лестнице P с ${fromF} на ${toF} этаж.`,
    back: `Спуститесь по лестнице P с ${toF} на ${fromF} этаж.`,
  });
  const nodes = [
    room('p:start', 1, [0, 0], 'Старт', undefined),
    junction('j:1:hall', 1, [10, 0]),
    { id: 's:1:left', sheet: 1, point: [20, 0], kind: 'stairs', label: 'Лестница P' },
    { id: 'l:1:left', sheet: 1, point: [30, 0], kind: 'lift', label: 'Лифт P' },
    room('p:top', 4, [0, 0], 'Цель', undefined),
    { id: 's:4:left', sheet: 4, point: [20, 0], kind: 'stairs', label: 'Лестница P' },
    { id: 'l:4:left', sheet: 4, point: [30, 0], kind: 'lift', label: 'Лифт P' },
  ];
  const edges = [
    walk('p:start', 'j:1:hall'),
    walk('j:1:hall', 'l:1:left'),
    {
      a: 'j:1:hall', b: 's:1:left', kind: 'gap',
      text: 'Выход к лестнице P на 1 этаже не размечен.', back: 'Вход с лестницы P на 1 этаже не размечен.',
    },
    walk('l:4:left', 'p:top'),
    walk('s:4:left', 'p:top'),
  ];
  for (let f = 1; f < 4; f++) {
    nodes.push(
      { id: `s:${f + 1}:left`, sheet: f + 1, point: [20, 0], kind: 'stairs', label: 'Лестница P' },
      { id: `l:${f + 1}:left`, sheet: f + 1, point: [30, 0], kind: 'lift', label: 'Лифт P' },
    );
    edges.push(stairEdge(`s:${f}:left`, `s:${f + 1}:left`, f, f + 1));
    edges.push(liftEdge(`l:${f}:left`, `l:${f + 1}:left`, f, f + 1));
  }
  // На 2 этаже лифт и лестница связаны коридором — без штрафа был бы соблазн перескочить на лестницу.
  edges.push(walk('l:2:left', 's:2:left'));
  const index = buildJourneyIndex([{ nodes, edges }], { buildings: [] }, { composites: [] });

  // Вверх: лифт 1→4 целиком, без лестницы и без gap.
  const up = planJourney(index, ['p:start', 'p:top']);
  assertRouteShape(index, up);
  assert.equal(up.status, 'ok');
  assert.deepEqual(up.steps.map((s) => s.kind), ['walk', 'lift', 'walk']);
  assert.match(up.steps[1].title, /с 1 на 4 этаж/);
  assert.match(up.steps[1].title, /если он работает/);
  assert.equal(up.steps[1].from, 'l:1:left');
  assert.equal(up.steps[1].to, 'l:4:left');

  // Вниз: тот же лифт 4→1 целиком.
  const down = planJourney(index, ['p:top', 'p:start']);
  assertRouteShape(index, down);
  assert.equal(down.status, 'ok');
  assert.deepEqual(down.steps.map((s) => s.kind), ['walk', 'lift', 'walk']);
  assert.match(down.steps[1].title, /с 4 на 1 этаж/);

  // С промежуточной остановкой на 2 этаже смена режима разрешена: лифт 1→2, stop, лестница 2→4.
  const viaStop = planJourney(index, ['p:start', 'l:2:left', 'p:top']);
  assertRouteShape(index, viaStop);
  assert.equal(viaStop.status, 'ok');
  assert.deepEqual(viaStop.steps.map((s) => s.kind), ['walk', 'lift', 'stop', 'walk', 'stairs', 'walk']);
  assert.match(viaStop.steps[1].title, /с 1 на 2 этаж/);
  assert.match(viaStop.steps[4].title, /с 2 на 4 этаж/);

  // preferLift сохраняется; обычная лестница при доступном старте — на реальных данных (ниже).
  const upLift = planJourney(index, ['p:start', 'p:top'], { preferLift: true });
  assert.deepEqual(upLift.steps.map((s) => s.kind), ['walk', 'lift', 'walk']);
});

test('floorOnly ГУК: достоверный ближайший узел этажа своей части, partial без линии к аудитории', () => {
  const atlas = {
    buildings: [
      { id: 19, name: 'Высотка', block: 'A1 ГУК', levels: [{ id: 75, label: '1', w: 1000, h: 1000 }] },
      { id: 22, name: 'Южное крыло', block: 'A1 ГУК', levels: [{ id: 120, label: '3', w: 1000, h: 1000 }] },
    ],
  };
  const nodes = [
    room('p:75:420', 75, [100, 500], '420', 19),
    junction('j:75:1', 75, [300, 500]),
    { id: 's:75:left', sheet: 75, point: [400, 500], kind: 'stairs', label: 'Лестница Б (левая)', building: 19 },
    junction('j:120:links_seam', 120, [0, 0]),
    { id: 's:120:right', sheet: 120, point: [10, 0], kind: 'stairs', label: 'Лестница I в блоке у высотки (3 этаж)', building: 22 },
    junction('j:120:mid', 120, [400, 0]),
    { id: 's:120:tip', sheet: 120, point: [500, 0], kind: 'stairs', label: 'Лестница А в торце крыла (3 этаж)', building: 22 },
    {
      id: 'l:19:808', sheet: 0, point: [9999, 9999], kind: 'room', label: '808', center: [9999, 9999],
      building: 19, floor: '1', floorOnly: true, access: 'plan', aliases: [],
    },
    {
      id: 'l:19:909', sheet: 0, point: [8888, 8888], kind: 'room', label: '909', center: [8888, 8888],
      building: 19, floor: '9', floorOnly: true, access: 'plan', aliases: [],
    },
    {
      id: 'l:22:306ю', sheet: 0, point: [7777, 7777], kind: 'room', label: '306ю', center: [7777, 7777],
      building: 22, floor: '3', floorOnly: true, access: 'plan', aliases: [],
    },
  ];
  const edges = [
    walk('p:75:420', 'j:75:1'),
    walk('j:75:1', 's:75:left'),
    guide('j:75:1', 'j:120:links_seam', 'Пройдите по указателям в южное крыло.', 'Пройдите по указателям к высотке.'),
    walk('j:120:links_seam', 's:120:right'),
    walk('s:120:right', 'j:120:mid'),
    walk('j:120:mid', 's:120:tip'),
  ];
  const index = buildJourneyIndex([{ nodes, edges }], atlas, { composites: [] });

  const toTower = planJourney(index, ['p:75:420', 'l:19:808']);
  assertRouteShape(index, toTower);
  assert.equal(toTower.status, 'partial');
  assert.deepEqual(toTower.gateIds, []);
  assert.equal(toTower.steps[toTower.steps.length - 1].to, 's:75:left');
  assert.ok(!toTower.steps.some((s) => s.from === 'l:19:808' || s.to === 'l:19:808'));
  assert.ok(!toTower.steps.some((s) => s.kind === 'gate' || s.kind === 'street'));
  assert.match(toTower.message, /Первый этаж высотки, дальше номер уточните на месте/);

  // Другой корпус ГУК: выбирается ближайший к маршруту достоверный узел 3 этажа южного крыла.
  const toSouth = planJourney(index, ['p:75:420', 'l:22:306ю']);
  assertRouteShape(index, toSouth);
  assert.equal(toSouth.status, 'partial');
  assert.equal(toSouth.steps[toSouth.steps.length - 1].to, 's:120:right');
  assert.match(toSouth.message, /Третий этаж южного крыла, дальше номер уточните на месте/);
  assert.ok(!toSouth.steps.some((s) => s.from === 'l:22:306ю' || s.to === 'l:22:306ю'));
  assert.ok(!toSouth.steps.some((s) => s.kind === 'gate' || s.kind === 'street'));

  // Нет листа/узла такого этажа: none с объяснением, без уличных обходов.
  const noFloor = planJourney(index, ['p:75:420', 'l:19:909']);
  assertRouteShape(index, noFloor);
  assert.equal(noFloor.status, 'none');
  assert.deepEqual(noFloor.steps, []);
  assert.deepEqual(noFloor.gateIds, []);
  assert.match(noFloor.message, /Девятый этаж высотки, дальше номер уточните на месте/);
  assert.match(noFloor.message, /уличные обходы внутри ГУК не используются/);
});

test('комната ГУК на плане: резерв до ориентира её листа; явные gap, стопы, другой корпус и полный маршрут не подменяются', () => {
  const atlas = {
    buildings: [
      { id: 19, name: 'Высотка', block: 'A1 ГУК', levels: [
        { id: 75, label: '1', w: 1000, h: 1000 },
        { id: 82, label: '8', w: 1000, h: 1000 },
        { id: 90, label: '9', w: 1000, h: 1000 },
      ] },
      { id: 47, name: 'Квантум', block: 'B2 Квантум-парк', levels: [{ id: 232, label: '4', w: 1000, h: 1000 }] },
    ],
  };
  const nodes = [
    { id: 'gate:1', sheet: 0, point: [0, 0], kind: 'poi', building: 19, gate: true, label: 'Проходная №1' },
    { id: 's:82:left', sheet: 82, point: [100, 0], kind: 'stairs', label: 'Лестница В (левая)', building: 19 },
    { id: 'l:82:left', sheet: 82, point: [120, 0], kind: 'lift', label: 'Лифт В', building: 19 },
    room('p:82:804', 82, [300, 0], '804', 19, { access: 'plan', aliases: [] }),
    room('p:82:703в', 82, [320, 0], '703в', 19, { access: 'door', aliases: [] }),
    room('p:82:502', 82, [400, 0], '502', 19, { access: 'door', aliases: [] }),
    room('p:90:909', 90, [500, 0], '909', 19, { access: 'plan', aliases: [] }),
    room('p:0:amb', 0, [600, 0], '999', 19, { access: 'plan', aliases: [] }),
    room('p:232:117', 232, [0, 100], '117', 47, { access: 'plan', aliases: [] }),
    room('p:232:207', 232, [50, 100], '207', 47, { access: 'plan', aliases: [] }),
  ];
  const edges = [
    guide('gate:1', 's:82:left', 'Войдите в высотку.', 'Выйдите из высотки.'),
    walk('s:82:left', 'l:82:left'),
    walk('s:82:left', 'p:82:703в'),
    { a: 's:82:left', b: 'p:82:502', kind: 'gap', text: 'Подход к 502 не размечен.', back: 'Подход к 502 не размечен.' },
  ];
  const index = buildJourneyIndex([{ nodes, edges }], atlas, { composites: [] });

  // gate:1 → 804: единственный synthetic gap заменяется доказанным путём до s:82:left своего листа.
  const fwd = planJourney(index, ['gate:1', 'p:82:804']);
  assertRouteShape(index, fwd);
  assert.equal(fwd.status, 'partial');
  assert.ok(!fwd.steps.some((s) => s.kind === 'gap'));
  assert.equal(fwd.steps[fwd.steps.length - 1].to, 's:82:left');
  assert.ok(!fwd.steps.some((s) => s.from === 'p:82:804' || s.to === 'p:82:804'));
  for (const s of fwd.steps) for (const p of s.points) assert.notDeepEqual(p, [301, 1]);
  assert.match(fwd.steps[fwd.steps.length - 1].detail, /Дальше до 804 проход не проверен\. Сверьтесь с планом\./);
  assert.match(fwd.message, /Дальше до 804 проход не проверен/);
  assert.match(fwd.message, /не к двери аудитории/);

  // Обратно: partial начинается с ориентира листа, без линии к комнате.
  const rev = planJourney(index, ['p:82:804', 'gate:1']);
  assertRouteShape(index, rev);
  assert.equal(rev.status, 'partial');
  assert.equal(rev.steps[0].from, 's:82:left');
  assert.ok(!rev.steps.some((s) => s.from === 'p:82:804' || s.to === 'p:82:804'));
  assert.match(rev.steps[0].detail, /Дальше до 804 проход не проверен/);
  assert.match(rev.message, /Дальше до 804 проход не проверен/);

  // Явный gap (502) не подменяется резервом.
  for (const [a, b] of [['gate:1', 'p:82:502'], ['p:82:502', 'gate:1']]) {
    const r = planJourney(index, [a, b]);
    assertRouteShape(index, r);
    assert.equal(r.status, 'partial');
    assert.ok(r.steps.some((s) => s.kind === 'gap'), `${a}→${b}: явный gap должен остаться`);
    assert.match(r.message, /неразмеченных участков — 1/);
    assert.doesNotMatch(r.message, /Дальше до 502/);
  }

  // Полный маршрут к двери не меняется.
  const full = planJourney(index, ['gate:1', 'p:82:703в']);
  assertRouteShape(index, full);
  assert.equal(full.status, 'ok');
  assert.equal(full.steps[full.steps.length - 1].to, 'p:82:703в');
  assert.doesNotMatch(full.message, /Дальше до/);

  // На листе 90 нет достоверного ориентира — честно остаётся synthetic gap; sheet 0 неоднозначен — none.
  const noReliable = planJourney(index, ['gate:1', 'p:90:909']);
  assertRouteShape(index, noReliable);
  assert.equal(noReliable.status, 'partial');
  assert.ok(noReliable.steps.some((s) => s.kind === 'gap'));
  assert.doesNotMatch(noReliable.message, /Дальше до/);
  const ambiguous = planJourney(index, ['gate:1', 'p:0:amb']);
  assertRouteShape(index, ambiguous);
  assert.equal(ambiguous.status, 'none');
  assert.deepEqual(ambiguous.steps, []);
  assert.doesNotMatch(ambiguous.message, /Дальше до/);

  // С промежуточной остановкой резерв не применяется: честный отказ без подмены на ориентир.
  const viaStop = planJourney(index, ['gate:1', 's:82:left', 'p:82:804']);
  assertRouteShape(index, viaStop);
  assert.equal(viaStop.status, 'none');
  assert.deepEqual(viaStop.steps, []);
  assert.doesNotMatch(viaStop.message, /Дальше до/);

  // Другой корпус (47) не трогаем: 117→207 остаётся none, как раньше.
  const other = planJourney(index, ['p:232:117', 'p:232:207']);
  assertRouteShape(index, other);
  assert.equal(other.status, 'none');
  assert.deepEqual(other.steps, []);
});

/* -------------------------------------------------------------------------- */
/* Реальные данные: только доступные сети из public/network                    */
/* -------------------------------------------------------------------------- */

const NETWORK_ORDER = ['guk', 'tower', 'ulk', 'street', 'other', 'access', 'palace', 'links', 'halls', 'extra', 'upper', 'rooms', 'letters'];

function loadAvailableNetworks() {
  const dir = path.join(root, 'public/network');
  const present = fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5))
    : [];
  const ordered = [
    ...NETWORK_ORDER.filter((n) => present.includes(n)),
    ...present.filter((n) => !NETWORK_ORDER.includes(n)).sort(),
  ];
  const names = [];
  const chunks = [];
  for (const name of ordered) {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(dir, `${name}.json`), 'utf8'));
      // Как fetch(...).catch(() => null) в приложении: повреждённый/недоступный файл пропускаем.
      if (data && typeof data === 'object' && Array.isArray(data.nodes)) {
        names.push(name);
        chunks.push(data);
      }
    } catch (e) {
      // необязательный слой не должен ронять сборку доступных сетей
    }
  }
  return { names, chunks };
}

test('реальные данные: доступные сети public/network — поиск, КПП, двор, лестницы, части, floorOnly, H2', (t) => {
  const { names, chunks } = loadAvailableNetworks();
  if (!names.includes('guk') || !names.includes('tower') || !names.includes('street')) {
    t.skip('базовые сети ещё не готовы');
    return;
  }
  const atlasPath = path.join(root, 'public/atlas/index.json');
  const compsPath = path.join(root, 'public/data/composites.json');
  if (!fs.existsSync(atlasPath) || !fs.existsSync(compsPath)) {
    t.skip('нет atlas/index.json или composites.json');
    return;
  }
  const atlas = JSON.parse(fs.readFileSync(atlasPath, 'utf8'));
  const comps = JSON.parse(fs.readFileSync(compsPath, 'utf8'));
  let index;
  assert.doesNotThrow(() => { index = buildJourneyIndex(chunks, atlas, comps); });
  assert.ok(index.byId.size > 0);
  assert.ok(Array.isArray(index.defects));
  const has = (id) => index.byId.has(id);
  const forbiddenRe = /лист\s*\d|шов\s|\b(?:j|p|s|l|e|b|poi|gate|yard):\S+|\(\s*-?\d+(?:[.,]\d+)?\s*[,;]\s*-?\d+(?:[.,]\d+)?\s*\)/iu;
  const checkClean = (r, label) => {
    assertRouteShape(index, r);
    for (const st of r.steps) {
      assert.ok(st.title && st.title.length > 0, `${label}: пустой title`);
      assert.ok(st.detail && st.detail.length > 0, `${label}: пустой detail (${st.kind} ${st.title})`);
      const txt = `${st.title} ${st.detail}`;
      assert.doesNotMatch(txt, forbiddenRe, `${label}: лист/шов/id/координаты в «${txt}»`);
      assert.doesNotMatch(txt, /undefined|NaN|\[object/i, `${label}: тех. мусор в «${txt}»`);
    }
  };
  const routeNodeIds = (r) => r.steps.flatMap((s) => [s.from, s.to]);
  const flatYardPoints = (r) => {
    const out = [];
    for (const st of r.steps.filter((s) => s.kind === 'yard')) {
      for (const p of st.points) {
        const last = out[out.length - 1];
        if (!last || Math.abs(last[0] - p[0]) > 0.01 || Math.abs(last[1] - p[1]) > 0.01) out.push(p);
      }
    }
    return out;
  };

  // Поиск: 420 находится в ГУК, uncertain не попадает в выдачу.
  const r420 = searchJourney(index, '420', 20);
  assert.ok(r420.length > 0);
  assert.ok(r420.some((n) => n.id === 'p:103:420'), JSON.stringify(r420.map((n) => n.id)));
  for (const n of r420) assert.notEqual(n.uncertain, true);

  // Особые ориентиры по id: Э10/Э-10/Э 10 → yard:north, Портал ГУК → gate:portal; 102э не теряет приоритет.
  if (has('yard:north')) {
    for (const q of ['Э10', 'Э-10', 'Э 10', 'э 10']) {
      assert.equal(searchJourney(index, q, 5)[0]?.id, 'yard:north', q);
    }
  }
  if (has('gate:portal')) {
    assert.equal(searchJourney(index, 'Портал ГУК', 5)[0]?.id, 'gate:portal');
  }
  if (has('p:48:102')) {
    assert.equal(searchJourney(index, '102э', 5)[0]?.id, 'p:48:102');
    assert.ok(!searchJourney(index, '102-э', 5).some((n) => n.id === 'p:48:102'));
  }

  // Слой access доступен: «проходная» ищет только КПП; 420 → УЛК идёт через один КПП с пропуском.
  if (names.includes('access') && index.gates.length) {
    const gates = searchJourney(index, 'проходная', 12);
    assert.ok(gates.length >= 1);
    assert.ok(gates.every((n) => n.gate === true), `по слову «проходная» не только КПП: ${gates.map((n) => n.id).join(', ')}`);
    assert.ok(!gates.some((n) => n.id === 'b:19'));
    assert.equal(searchJourney(index, 'проходная 1', 3)[0]?.id, 'gate:1');

    if (has('p:103:420') && has('b:20')) {
      const toUlk = planJourney(index, ['p:103:420', 'b:20']);
      checkClean(toUlk, '420→b:20');
      assert.ok(toUlk.status === 'ok' || toUlk.status === 'partial');
      assert.equal(toUlk.gateIds.length, 1);
      const gateStep = toUlk.steps.find((s) => s.kind === 'gate');
      assert.ok(gateStep, 'должен быть отдельный шаг КПП');
      assert.equal(gateStep.from, toUlk.gateIds[0]);
      assert.equal(gateStep.to, toUlk.gateIds[0]);
      assert.equal(gateStep.points.length, 1);
      assert.match(gateStep.detail, /Нужен пропуск/);
      assert.match(`${gateStep.title} ${gateStep.detail}`, /КПП|Портал/);

      // Явный другой КПП: либо честно использован он, либо в сообщении явная замена с причиной.
      const forced = planJourney(index, ['p:103:420', 'b:20'], { gateId: 'gate:2' });
      checkClean(forced, '420→b:20 gate:2');
      assert.ok(forced.status !== 'none');
      assert.equal(forced.gateIds.length, 1);
      if (forced.gateIds[0] !== 'gate:2') assert.match(forced.message, /замен|недостижим|не найден/i);
      else assert.match(forced.steps.find((s) => s.kind === 'gate').title, /КПП/i);
    }

    // Две внешние точки: без КПП, gateId не влияет.
    if (has('b:8') && has('b:20')) {
      const ext = planJourney(index, ['b:8', 'b:20']);
      checkClean(ext, 'b:8→b:20');
      assert.ok(ext.status === 'ok' || ext.status === 'partial');
      assert.deepEqual(ext.gateIds, []);
      assert.ok(!ext.steps.some((s) => s.kind === 'gate'));
      const extForced = planJourney(index, ['b:8', 'b:20'], { gateId: 'gate:2' });
      assert.deepEqual(extForced.steps, ext.steps);
      assert.deepEqual(extForced.gateIds, ext.gateIds);
      // Улица с подземным переходом: понятный заголовок и предупреждение.
      const st = ext.steps.find((s) => s.kind === 'street');
      assert.ok(st);
      assert.equal(st.title, 'Подземный переход под Госпитальным переулком');
      assert.equal(st.detail, 'Не переходите Яузу.');
    }
  }

  // Внутренние маршруты ГУК: без КПП и без улицы (yard-двор допустим), gateId не влияет.
  const gukPairs = [['p:78:433', 'p:121:427ю'], ['p:103:420', 'p:121:420ю'], ['p:103:420', 'p:64:219']];
  for (const [a, b] of gukPairs) {
    if (!has(a) || !has(b)) continue;
    const r = planJourney(index, [a, b]);
    checkClean(r, `${a}→${b}`);
    if (r.status === 'ok' || r.status === 'partial') {
      assert.deepEqual(r.gateIds, [], `${a}→${b}: КПП на внутреннем маршруте`);
      assert.ok(!r.steps.some((s) => s.kind === 'gate' || s.kind === 'street'), `${a}→${b}: улица/КПП на внутреннем маршруте`);
    }
    const withGate = planJourney(index, [a, b], { gateId: 'gate:2' });
    checkClean(withGate, `${a}→${b} gate:2`);
    assert.deepEqual(withGate.gateIds, []);
    assert.deepEqual(withGate.steps, r.steps, `${a}→${b}: gateId не должен влиять на ГУК→ГУК`);
  }

  // gateIds всегда согласован с шагами КПП (для всех доступных реальных пар).
  if (has('p:103:420') && has('b:47')) {
    const toQuantum = planJourney(index, ['p:103:420', 'b:47']);
    checkClean(toQuantum, '420→b:47');
    if (toQuantum.status !== 'none') {
      const gateSteps = toQuantum.steps.filter((s) => s.kind === 'gate');
      if (index.gates.length) assert.equal(gateSteps.length, 1);
      assert.equal(gateSteps[0].from, toQuantum.gateIds[0]);
    }
  }

  /* P0-2: сторона памятника для КПП №1/2 */
  if (names.includes('access') && has('gate:2') && has('p:121:427ю')) {
    // №2 ↔ 427ю: правая сторона памятника через yard:right, без тоннеля/Э10.
    const fwd = planJourney(index, ['gate:2', 'p:121:427ю']);
    const rev = planJourney(index, ['p:121:427ю', 'gate:2']);
    for (const [r, label] of [[fwd, 'gate:2→427ю'], [rev, '427ю→gate:2']]) {
      checkClean(r, label);
      assert.equal(r.status, 'ok');
      assert.deepEqual(r.gateIds, ['gate:2']);
      const ids = routeNodeIds(r);
      assert.ok(ids.includes('yard:right'), `${label}: должен идти через yard:right`);
      assert.ok(!ids.includes('yard:north') && !ids.includes('e:109:yard'), `${label}: не должен идти через тоннель/Э10`);
      const yards = r.steps.filter((s) => s.kind === 'yard');
      assert.ok(yards.length >= 1 && yards.length <= 2, `${label}: двор слит в ${yards.length} шагов`);
      assert.ok(yards.some((s) => /к правому входу во дворец|От дверей дворца/.test(s.title)));
      for (const y of yards) assert.equal(y.detail, 'Двор показан схематично.');
      assert.ok(!r.steps.some((s) => s.kind === 'gap'));
    }
    // Точные слитые фразы и сохранение всех via/точек в обе стороны.
    assert.deepEqual(fwd.steps.filter((s) => s.kind === 'yard').map((s) => s.title), [
      'Пройдите от КПП №2 к памятнику, мимо фонтана',
      'Встаньте спиной к памятнику и идите к правому входу во дворец',
    ]);
    assert.deepEqual(rev.steps.filter((s) => s.kind === 'yard').map((s) => s.title), [
      'От дверей дворца пройдите к памятнику',
      'Пройдите от памятника к КПП №2, мимо фонтана',
    ]);
    assert.deepEqual(flatYardPoints(rev).slice().reverse(), flatYardPoints(fwd), 'двор: via/точки в обе стороны');
  }

  for (const [a, b] of [
    ['gate:1', 'p:122:501ю'], ['p:122:501ю', 'gate:1'],
    ['gate:1', 'p:78:433'], ['p:78:433', 'gate:1'],
  ]) {
    if (!has(a) || !has(b) || !index.gates.length) continue;
    const r = planJourney(index, [a, b]);
    checkClean(r, `${a}→${b}`);
    assert.equal(r.status, 'ok');
    assert.deepEqual(r.gateIds, ['gate:1']);
    const ids = routeNodeIds(r);
    assert.ok(ids.includes('yard:right'), `${a}→${b}: южное крыло/433 через yard:right`);
    assert.ok(!ids.includes('yard:north') && !ids.includes('e:109:yard'), `${a}→${b}: без тоннеля/Э10`);
    assert.ok(r.steps.filter((s) => s.kind === 'yard').some((s) => /правому входу|От дверей дворца/.test(s.title)));
  }

  for (const [a, b] of [
    ['gate:1', 'p:64:219'], ['p:64:219', 'gate:1'],
    ['gate:1', 'poi:67:dom-fiziki'], ['poi:67:dom-fiziki', 'gate:1'],
    ['gate:2', 'p:64:219'], ['p:64:219', 'gate:2'],
  ]) {
    if (!has(a) || !has(b) || !index.gates.length) continue;
    const r = planJourney(index, [a, b]);
    checkClean(r, `${a}→${b}`);
    assert.equal(r.status, 'ok');
    assert.equal(r.gateIds.length, 1);
    const ids = routeNodeIds(r);
    assert.ok(ids.includes('yard:left'), `${a}→${b}: 219/Дом физики через yard:left`);
    assert.ok(!ids.includes('yard:right') && !ids.includes('yard:north'), `${a}→${b}: без правой/северной стороны`);
    assert.ok(!ids.includes('e:62:right'), `${a}→${b}: без правого входа во дворец`);
    assert.ok(r.steps.filter((s) => s.kind === 'yard').some((s) => /левому входу|От дверей дворца/.test(s.title)));
  }

  // Дворец: комнаты с исходной x > 2150 (в т.ч. 312, 241, 243, 245, 246, 314, 316, 318, 319, 323)
  // через yard:right и лестницы Е/И, без левого входа и прохода через весь дворец; обратно зеркально.
  if (index.gates.length) {
    const rightRooms = ['p:64:241', 'p:64:243', 'p:64:245', 'p:64:246', 'p:111:312', 'p:111:314', 'p:111:316', 'p:111:318', 'p:111:319', 'p:111:323'];
    for (const gateId of ['gate:1', 'gate:2']) {
      for (const roomId of rightRooms) {
        if (!has(gateId) || !has(roomId)) continue;
        for (const [a, b, label] of [[gateId, roomId, `${gateId}→${roomId}`], [roomId, gateId, `${roomId}→${gateId}`]]) {
          const r = planJourney(index, [a, b]);
          checkClean(r, label);
          assert.equal(r.status, 'ok', label);
          assert.deepEqual(r.gateIds, [gateId], label);
          const ids = routeNodeIds(r);
          assert.ok(ids.includes('yard:right'), `${label}: должен идти через yard:right`);
          assert.ok(ids.includes('e:62:right'), `${label}: через правый вход`);
          assert.ok(!ids.includes('yard:left') && !ids.includes('e:62:left'), `${label}: не через левый вход`);
          assert.ok(!r.steps.some((s) => s.kind === 'gap'), `${label}: без gap`);
          const stairsTitles = r.steps.filter((s) => s.kind === 'stairs').map((s) => s.title).join(' | ');
          assert.match(stairsTitles, /лестнице Е/, `${label}: ${stairsTitles}`);
          if (label.includes('312')) assert.match(stairsTitles, /лестнице И/, `${label}: ${stairsTitles}`);
        }
      }
      // 219 и 329 остаются на левой стороне (и зеркально на выходе).
      for (const leftRoom of ['p:64:219', 'p:111:329']) {
        if (!has(gateId) || !has(leftRoom)) continue;
        for (const [a, b, label] of [[gateId, leftRoom, `${gateId}→${leftRoom}`], [leftRoom, gateId, `${leftRoom}→${gateId}`]]) {
          const r = planJourney(index, [a, b]);
          checkClean(r, label);
          const ids = routeNodeIds(r);
          assert.ok(ids.includes('yard:left'), `${label}: должен идти через yard:left`);
          assert.ok(!ids.includes('yard:right') && !ids.includes('e:62:right'), `${label}: не через правый вход`);
          assert.ok(ids.includes('e:62:left'), `${label}: через левый вход`);
        }
      }
    }
    if (has('gate:1') && has('p:111:312')) {
      const r = planJourney(index, ['gate:1', 'p:111:312']);
      assert.equal(r.status, 'ok');
      const yardTitles = r.steps.filter((s) => s.kind === 'yard').map((s) => s.title);
      assert.ok(yardTitles.some((t) => /правому входу во дворец/.test(t)), yardTitles.join(' | '));
      const stairsTitles = r.steps.filter((s) => s.kind === 'stairs').map((s) => s.title);
      assert.deepEqual(stairsTitles, [
        'Поднимитесь по лестнице Е на 2 этаж.',
        'Поднимитесь по лестнице И на 3 этаж.',
      ]);
      // Тексты подхода: «Найдите лестницу Е» + ориентир, без «Пройдите к «Лестница …»».
      const firstWalk = r.steps.find((s) => s.kind === 'walk' && s.from === 'e:62:right' && s.to === 's:62:E');
      assert.ok(firstWalk, 'должен быть walk от правого входа к лестнице Е');
      assert.equal(firstWalk.title, 'Найдите лестницу Е');
      assert.equal(firstWalk.detail, 'Ориентир: правый вход с площади');

      const back = planJourney(index, ['p:111:312', 'gate:1']);
      assert.equal(back.status, 'ok');
      const backYard = back.steps.filter((s) => s.kind === 'yard').map((s) => s.title);
      assert.deepEqual(backYard, [
        'От дверей дворца пройдите к памятнику',
        'Пройдите от памятника к КПП №1, мимо фонтана',
      ]);
      assert.ok(!back.steps.some((s) => /Выйдите из .*входа во дворец/.test(s.title)), 'двери уже пройдены');
      assert.deepEqual(back.steps.filter((s) => s.kind === 'stairs').map((s) => s.title), [
        'Спуститесь по лестнице И на 2 этаж.',
        'Спуститесь по лестнице Е на 1 этаж.',
      ]);
    }
  }

  for (const [a, b, gateId] of [
    ['gate:1', 'p:106:294', 'gate:1'], ['p:106:294', 'gate:1', 'gate:1'],
    ['gate:2', 'p:106:294', 'gate:2'], ['p:106:294', 'gate:2', 'gate:2'],
    ['gate:1', 'e:109:yard', 'gate:1'], ['e:109:yard', 'gate:1', 'gate:1'],
  ]) {
    if (!has(a) || !has(b) || !index.gates.length) continue;
    const r = planJourney(index, [a, b]);
    checkClean(r, `${a}→${b}`);
    assert.equal(r.status, 'ok');
    assert.deepEqual(r.gateIds, [gateId]);
    const ids = routeNodeIds(r);
    assert.ok(ids.includes('yard:north'), `${a}→${b}: север через yard:north`);
    assert.ok(!ids.includes('yard:right') && !ids.includes('yard:left'), `${a}→${b}: без правой/левой стороны`);
    const yards = r.steps.filter((s) => s.kind === 'yard');
    assert.ok(yards.length >= 1 && yards.length <= 2);
    for (const y of yards) assert.equal(y.detail, 'Двор показан схематично.');
    const yardTitles = yards.map((s) => s.title).join(' | ');
    if (a.startsWith('gate:')) assert.match(yardTitles, /Пройдите под дворцом и поверните налево, под арку/);
    else assert.match(yardTitles, /Войдите под арку и пройдите под дворцом, поверните направо/);
    if (a === 'gate:1' && b === 'e:109:yard') {
      assert.deepEqual(yards.map((s) => s.title), [
        'Пройдите от КПП №1 к центральному проходу дворца, мимо фонтана',
        'Пройдите под дворцом и поверните налево, под арку',
      ]);
    }
    if (a === 'e:109:yard' && b === 'gate:1') {
      assert.deepEqual(yards.map((s) => s.title), [
        'Войдите под арку и пройдите под дворцом, поверните направо',
        'Пройдите от центрального прохода дворца к КПП №1, мимо фонтана',
      ]);
    }
  }

  // Явный КПП сохраняется, но сторона памятника по цели всё равно выбирается верно.
  if (has('b:20') && has('gate:2') && has('p:121:427ю') && has('p:64:219')) {
    const rRight = planJourney(index, ['b:20', 'p:121:427ю'], { gateId: 'gate:2' });
    checkClean(rRight, 'b:20→427ю gate:2');
    assert.deepEqual(rRight.gateIds, ['gate:2']);
    assert.ok(routeNodeIds(rRight).includes('yard:right'));
    const rLeft = planJourney(index, ['b:20', 'p:64:219'], { gateId: 'gate:2' });
    checkClean(rLeft, 'b:20→219 gate:2');
    assert.deepEqual(rLeft.gateIds, ['gate:2']);
    assert.ok(routeNodeIds(rLeft).includes('yard:left'));
  }

  /* P0-4: переходы между частями склеенного этажа */
  if (has('p:103:420') && has('p:121:427ю')) {
    const fwd = planJourney(index, ['p:103:420', 'p:121:427ю']);
    const rev = planJourney(index, ['p:121:427ю', 'p:103:420']);
    for (const [r, label] of [[fwd, '420→427ю'], [rev, '427ю→420']]) {
      checkClean(r, label);
      assert.equal(r.status, 'ok');
      assert.deepEqual(r.gateIds, []);
      const steps = r.steps;
      assert.ok(steps.length >= 2 && steps.length <= 4, `${label}: шагов ${steps.length}`);
      for (let i = 1; i < steps.length; i++) {
        assert.equal(steps[i].from, steps[i - 1].to, `${label}: разрыв между шагами`);
        assert.deepEqual(steps[i].points[0], steps[i - 1].points[steps[i - 1].points.length - 1], `${label}: разрыв геометрии`);
      }
      assert.ok(!steps.some((s) => /Пройдите по коридору/.test(s.title)), `${label}: остался скучный «Пройдите по коридору»`);
    }
    assert.match(fwd.steps[0].detail, /Вдоль северного циркуля к высотке/);
    assert.match(fwd.steps[1].title, /Через холл высотки в южное крыло/);
    assert.match(fwd.steps[fwd.steps.length - 1].title, /Идите к аудитории 427ю/);
    assert.match(rev.steps[0].detail, /Вдоль южного циркуля к высотке/);
    assert.match(rev.steps[1].title, /Через холл высотки в северное крыло/);
    assert.match(rev.steps[rev.steps.length - 1].title, /Идите к аудитории 420/);
  }

  // №1 → 501ю: правый вход/южное крыло, без скучных «Пройдите по коридору» и без служебных деталей.
  if (has('gate:1') && has('p:122:501ю') && index.gates.length) {
    const r = planJourney(index, ['gate:1', 'p:122:501ю']);
    checkClean(r, 'gate:1→501ю');
    assert.ok(!r.steps.some((s) => /Пройдите по коридору/.test(s.title)));
  }

  // Целевая аудитория: «Идите к аудитории 420» + ориентир на предыдущем шаге.
  if (has('p:82:804') && has('p:103:420')) {
    const r = planJourney(index, ['p:82:804', 'p:103:420']);
    checkClean(r, '804→420');
    const last = r.steps[r.steps.length - 1];
    assert.equal(last.kind, 'walk');
    assert.equal(last.to, 'p:103:420');
    assert.equal(last.title, 'Идите к аудитории 420');
    assert.equal(last.detail, 'Ориентир: лестница у 432');
  }

  // УЛК ↔ 433: оба направления, через Портал, без листов/швов/id в текстах.
  if (has('p:99:1015л') && has('p:78:433') && index.gates.length) {
    for (const [a, b] of [['p:99:1015л', 'p:78:433'], ['p:78:433', 'p:99:1015л']]) {
      const r = planJourney(index, [a, b]);
      checkClean(r, `${a}→${b}`);
      assert.equal(r.status, 'ok');
      assert.deepEqual(r.gateIds, ['gate:portal']);
      const gs = r.steps.find((s) => s.kind === 'gate');
      assert.match(gs.detail, /Нужен пропуск/);
      assert.ok(!r.steps.some((s) => /Пройдите по коридору/.test(s.title)));
    }
  }

  /* P0-3: лестничные серии без противоречий, без листов; 2↔4 сжимается в один шаг через обе лестницы */
  if (has('p:103:420') && has('p:103:432') && has('p:106:294')) {
    for (const [a, b, expectedTitle, stairFrom, stairTo] of [
      ['p:103:432', 'p:106:294', 'Спуститесь по лестнице Г с 4 на 2 этаж.', 's:103:arc', 's:106:G'],
      ['p:106:294', 'p:103:432', 'Поднимитесь по лестнице Г с 2 на 4 этаж.', 's:106:G', 's:103:arc'],
      ['p:103:420', 'p:106:294', 'Спуститесь по лестнице В с 4 на 2 этаж.', 's:103:stairV', 's:106:V'],
      ['p:106:294', 'p:103:420', 'Поднимитесь по лестнице В с 2 на 4 этаж.', 's:106:V', 's:103:stairV'],
    ]) {
      const r = planJourney(index, [a, b]);
      checkClean(r, `${a}→${b}`);
      assert.equal(r.status, 'ok');
      assert.equal(r.steps[0].from, a, `${a}→${b}: старт маршрута`);
      assert.equal(r.steps[r.steps.length - 1].to, b, `${a}→${b}: финиш маршрута`);
      const stairs = r.steps.filter((s) => s.kind === 'stairs');
      assert.equal(stairs.length, 1, `${a}→${b}: 2↔4 должна сжаться в один шаг (${expectedTitle})`);
      assert.equal(stairs[0].title, expectedTitle, `${a}→${b}: точный заголовок лестницы`);
      assert.equal(stairs[0].from, stairFrom, `${a}→${b}: начало лестничного шага`);
      assert.equal(stairs[0].to, stairTo, `${a}→${b}: конец лестничного шага`);
      assert.ok(!/лист/i.test(`${stairs[0].title} ${stairs[0].detail}`));
    }
  }

  /* P0-1: floorOnly ГУК — достоверный узел этажа своей части, partial без линии к аудитории.
     8 прежних l:22:* из расписания и poi:120:339ю стали полноценными room листа 120 (см. journey-120.test.mjs),
     поэтому единственный оставшийся floorOnly южного крыла — 300а.2ю (на плане 120 его нет). */
  if (has('p:103:420') && has('l:22:300а.2ю')) {
    const FL = 'l:22:300а.2ю';
    assert.equal(index.byId.get(FL).floorOnly, true, `${FL}: остаётся ориентиром этажа`);
    const fwd = planJourney(index, ['p:103:420', FL]);
    const rev = planJourney(index, [FL, 'p:103:420']);
    for (const [r, label] of [[fwd, '420→300а.2ю'], [rev, '300а.2ю→420']]) {
      checkClean(r, label);
      assert.equal(r.status, 'partial');
      assert.deepEqual(r.gateIds, []);
      assert.ok(!r.steps.some((s) => s.from === FL || s.to === FL), `${label}: фиктивная точка аудитории`);
      assert.ok(!r.steps.some((s) => s.kind === 'gate' || s.kind === 'street'), `${label}: улица/КПП на внутреннем маршруте ГУК`);
      assert.match(r.message, /Третий этаж южного крыла, дальше номер уточните на месте/);
      assert.match(r.message, /не к аудитории/);
      for (const st of r.steps) {
        for (const p of st.points) assert.notDeepEqual(p, [-73.5, -92.3], `${label}: точка b:19 вместо этажа`);
      }
    }
    assert.equal(fwd.steps[fwd.steps.length - 1].to, 's:120:right');
    assert.equal(rev.steps[0].from, 's:120:right');
  }
  if (has('b:20') && has('l:22:300а.2ю') && index.gates.length) {
    const FL = 'l:22:300а.2ю';
    const toFl = planJourney(index, ['b:20', FL]);
    checkClean(toFl, 'b:20→300а.2ю');
    assert.equal(toFl.status, 'partial');
    assert.equal(toFl.gateIds.length, 1);
    assert.ok(index.byId.get(toFl.gateIds[0]).gate === true);
    const gs = toFl.steps.find((s) => s.kind === 'gate');
    assert.ok(gs && /Нужен пропуск/.test(gs.detail));
    assert.ok(!toFl.steps.some((s) => s.from === FL || s.to === FL));
    assert.equal(toFl.steps[toFl.steps.length - 1].to, 's:120:right');
    assert.match(toFl.message, /Третий этаж южного крыла, дальше номер уточните на месте/);
  }
  if (has('b:47') && has('l:22:300а.2ю') && index.gates.length) {
    const FL = 'l:22:300а.2ю';
    const toFl = planJourney(index, ['b:47', FL]);
    checkClean(toFl, 'b:47→300а.2ю');
    assert.equal(toFl.status, 'partial');
    assert.equal(toFl.gateIds.length, 1);
    assert.equal(toFl.steps[toFl.steps.length - 1].to, 's:120:right');
    assert.match(toFl.message, /Третий этаж южного крыла, дальше номер уточните на месте/);
  }

  /* H2: лифт неизбежен — остаёмся на лифте; обычная лестница и preferLift сохранены */
  if (has('e:89:main') && has('p:99:1015л')) {
    for (const [a, b, fromF, toF] of [
      ['e:89:main', 'p:99:1015л', '1', '10'],
      ['p:99:1015л', 'e:89:main', '10', '1'],
    ]) {
      for (const preferLift of [false, true]) {
        const r = planJourney(index, [a, b], { preferLift });
        checkClean(r, `${a}→${b}`);
        assert.equal(r.status, 'ok');
        assert.deepEqual(r.gateIds, []);
        assert.deepEqual(r.steps.map((s) => s.kind), ['walk', 'lift', 'walk'], `${a}→${b}: без лестницы и gap`);
        const lift = r.steps[1];
        assert.ok(lift.title.includes(`с ${fromF} на ${toF} этаж`), lift.title);
        assert.match(lift.title, /если он работает/);
        assert.equal(r.steps[0].to, a === 'e:89:main' ? 'l:89:left' : 'l:99:left', 'посадка на лифт видна отдельным шагом');
      }
    }
  }

  if (has('e:89:main') && has('p:97:822л')) {
    const r = planJourney(index, ['e:89:main', 'p:97:822л']);
    checkClean(r, 'e:89:main→822л');
    assert.equal(r.status, 'ok');
    assert.deepEqual(r.steps.map((s) => s.kind), ['walk', 'lift', 'walk']);
    assert.match(r.steps[1].title, /с 1 на 8 этаж/);
  }

  if (has('p:121:427ю') && has('p:99:1015л') && index.gates.length) {
    const fwd = planJourney(index, ['p:121:427ю', 'p:99:1015л']);
    checkClean(fwd, '427ю→1015л');
    assert.equal(fwd.status, 'ok');
    assert.deepEqual(fwd.gateIds, ['gate:portal']);
    const last3 = fwd.steps.slice(-3);
    assert.deepEqual(last3.map((s) => s.kind), ['walk', 'lift', 'walk'], '427ю→1015л: в УЛК один лифт 1→10');
    assert.match(last3[1].title, /с 1 на 10 этаж/);
    assert.ok(!fwd.steps.some((s) => (s.kind === 'lift' || s.kind === 'stairs') && /1 на 2 этаж/.test(s.title)), 'нет «лифт 1→2, потом пешком»');
    assert.ok(!fwd.steps.some((s) => s.kind === 'gap'));
    // Понятная фраза для улицы/перехода: без голого «Пройдите по улице».
    const streetFwd = fwd.steps.find((s) => s.kind === 'street');
    assert.equal(streetFwd.title, 'Пройдите по улице к «УЛК»');
    assert.match(streetFwd.detail, /Портал/);
    assert.match(streetFwd.detail, /УЛК/);

    const rev = planJourney(index, ['p:99:1015л', 'p:121:427ю']);
    checkClean(rev, '1015л→427ю');
    assert.equal(rev.status, 'ok');
    assert.deepEqual(rev.gateIds, ['gate:portal']);
    const first3 = rev.steps.slice(0, 3);
    assert.deepEqual(first3.map((s) => s.kind), ['walk', 'lift', 'walk'], '1015л→427ю: в УЛК один лифт 10→1');
    assert.match(first3[1].title, /с 10 на 1 этаж/);
    assert.ok(!rev.steps.some((s) => (s.kind === 'lift' || s.kind === 'stairs') && /2 на 1 этаж/.test(s.title)));
    const streetRev = rev.steps.find((s) => s.kind === 'street');
    assert.equal(streetRev.title, 'Пройдите по улице к «Портал»');
  }

  // Остановка на промежуточном этаже разрешает смену лифт→лестница (плечи независимы).
  if (has('e:89:main') && has('l:90:left') && has('p:99:1015л')) {
    const via = planJourney(index, ['e:89:main', 'l:90:left', 'p:99:1015л']);
    checkClean(via, 'e:89:main→l:90:left→1015л');
    assert.equal(via.status, 'ok');
    assert.deepEqual(via.steps.map((s) => s.kind), ['walk', 'lift', 'stop', 'walk', 'stairs', 'walk']);
    assert.match(via.steps[1].title, /с 1 на 2 этаж/);
    assert.match(via.steps[4].title, /с 2 на 10 этаж/);
  }

  if (has('p:99:1015л') && has('p:97:822л')) {
    for (const preferLift of [false, true]) {
      const fwd = planJourney(index, ['p:99:1015л', 'p:97:822л'], { preferLift });
      const rev = planJourney(index, ['p:97:822л', 'p:99:1015л'], { preferLift });
      for (const [r, label] of [[fwd, '1015л→822л'], [rev, '822л→1015л']]) checkClean(r, label);
      if (!preferLift) {
        assert.deepEqual(fwd.steps.map((s) => s.kind), ['walk', 'stairs', 'walk']);
        assert.match(fwd.steps[1].title, /с 10 на 8 этаж/);
        assert.deepEqual(rev.steps.map((s) => s.kind), ['walk', 'stairs', 'walk']);
        assert.match(rev.steps[1].title, /с 8 на 10 этаж/);
      } else {
        assert.deepEqual(fwd.steps.map((s) => s.kind), ['walk', 'lift', 'walk']);
        assert.match(fwd.steps[1].title, /с 10 на 8 этаж/);
        assert.match(fwd.steps[1].title, /если он работает/);
        assert.deepEqual(rev.steps.map((s) => s.kind), ['walk', 'lift', 'walk']);
        assert.match(rev.steps[1].title, /с 8 на 10 этаж/);
      }
    }
  }
});
