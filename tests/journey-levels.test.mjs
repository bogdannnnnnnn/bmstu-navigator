// P4: выбор этажей/коридоров внутри ГУК и честный статус после резервной подстановки.
// Синтетика (без n.building: только sheetInfo + composites) + реальные public/network.
// Запуск: node --test tests/journey-levels.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildJourneyIndex, journeyPoint, planJourney } from '../public/js/journey.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

const NETWORK_ORDER = ['guk', 'tower', 'ulk', 'street', 'other', 'access', 'palace', 'links', 'halls', 'extra', 'upper', 'rooms', 'letters'];

// Единая синтетическая фикстура ГУК: листы 201–204 (корпус 22) и 205 (корпус 19).
// У узлов намеренно нет building — принадлежность и этаж берутся из sheetInfo/composites.
const FIXTURE_ATLAS = {
  buildings: [
    {
      id: 22,
      name: 'Южное крыло',
      block: 'A1 ГУК',
      levels: [
        { id: 201, label: '3', w: 6000, h: 6000 },
        { id: 202, label: '4', w: 6000, h: 6000 },
        { id: 203, label: '5', w: 6000, h: 6000 },
        { id: 204, label: '2', w: 6000, h: 6000 },
      ],
    },
    {
      id: 19,
      name: 'Высотка',
      block: 'A1 ГУК',
      levels: [
        { id: 205, label: '4', w: 6000, h: 6000 },
      ],
    },
  ],
};

const FIXTURE_COMPOSITES = {
  composites: [
    { id: 9202, floor: 2, label: '2 этаж', parts: [{ level: 204, scale: 1, offset: [0, 0] }] },
    { id: 9203, floor: 3, label: '3 этаж', parts: [{ level: 201, scale: 1, offset: [0, 0] }] },
    {
      id: 9204,
      floor: 4,
      label: '4 этаж',
      parts: [
        { level: 202, scale: 1, offset: [0, 0] },
        { level: 205, scale: 1, offset: [0, 0] },
      ],
    },
    { id: 9205, floor: 5, label: '5 этаж', parts: [{ level: 203, scale: 1, offset: [0, 0] }] },
  ],
};

const junction = (id, sheet, point, extra = {}) => ({ id, sheet, point, kind: 'junction', ...extra });
const stairsNode = (id, sheet, point, label = 'Лестница') => ({ id, sheet, point, kind: 'stairs', label });
const liftNode = (id, sheet, point, label = 'Лифт') => ({ id, sheet, point, kind: 'lift', label });
const roomNode = (id, sheet, point, label, extra = {}) => ({
  id, sheet, point, kind: 'room', label, center: [point[0] + 1, point[1] + 1], access: 'door', ...extra,
});
const walk = (a, b, extra = {}) => ({ a, b, kind: 'walk', ...extra });
const guide = (a, b, text = 'Пройдите по указателям вперёд.', back = 'Пройдите по указателям назад.') => ({
  a, b, kind: 'guide', text, back,
});
const gapEdge = (a, b) => ({
  a, b, kind: 'gap',
  text: 'Участок не проверен; пройдите по указателям на месте.',
  back: 'Участок не проверен; пройдите по указателям на месте.',
});
const stairsEdge = (a, b, fromFloor, toFloor) => ({
  a, b, kind: 'stairs',
  text: `Поднимитесь по лестнице с ${fromFloor} на ${toFloor} этаж.`,
  back: `Спуститесь по лестнице с ${toFloor} на ${fromFloor} этаж.`,
});
const liftEdge = (a, b, fromFloor, toFloor) => ({
  a, b, kind: 'lift',
  text: `Поднимитесь на лифте с ${fromFloor} на ${toFloor} этаж, если он работает.`,
  back: `Спуститесь на лифте с ${toFloor} на ${fromFloor} этаж, если он работает.`,
});

function buildFixtureIndex(nodes, edges, atlas = FIXTURE_ATLAS, composites = FIXTURE_COMPOSITES) {
  return buildJourneyIndex([{ nodes, edges }], atlas, composites);
}

const routeNodeIds = (route) => route.steps.flatMap((s) => [s.from, s.to]);
const kindsOf = (route) => route.steps.map((s) => s.kind);

function assertHonestSteps(route) {
  for (const st of route.steps) {
    assert.ok(Array.isArray(st.points));
    for (const p of st.points) {
      assert.ok(Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]));
    }
    if (['stairs', 'lift', 'exit', 'guide', 'gap', 'gate', 'stop'].includes(st.kind)) {
      assert.ok(st.points.length <= 1, `${st.kind}: неграфический шаг не должен рисовать линию`);
    }
  }
}

// Общие координаты сборки 9102 для проверки маршрутов 319↔511ю (листы 64/119/106).
function common9102(sheet, x, y) {
  if (sheet === 64) return [86.25 + (4096 - x) * 4.075, (1644 - y) * 4.075];
  if (sheet === 119) return [460 + 1.6 * x, 6420.62 + 1.6 * y];
  if (sheet === 106) return [9766.33 + 1.69 * x, 5940 + 1.69 * y];
  throw new Error(`нет преобразования листа ${sheet}`);
}
function hasCommonPoint(points, p, tol = 0.05) {
  return points.some((q) => Math.abs(q[0] - p[0]) <= tol && Math.abs(q[1] - p[1]) <= tol);
}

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
      if (data && typeof data === 'object' && Array.isArray(data.nodes)) {
        names.push(name);
        chunks.push(data);
      }
    } catch (err) {
      // Необязательный/повреждённый слой пропускаем, как приложение.
    }
  }
  return { names, chunks };
}

function loadRealIndex(t) {
  const { names, chunks } = loadAvailableNetworks();
  const atlasPath = path.join(root, 'public/atlas/index.json');
  const compsPath = path.join(root, 'public/data/composites.json');
  if (!names.includes('guk') || !names.includes('tower') || !names.includes('street')
    || !fs.existsSync(atlasPath) || !fs.existsSync(compsPath)) {
    t.skip('базовые сети или atlas/composites ещё не готовы');
    return null;
  }
  const atlas = JSON.parse(fs.readFileSync(atlasPath, 'utf8'));
  const comps = JSON.parse(fs.readFileSync(compsPath, 'utf8'));
  return buildJourneyIndex(chunks, atlas, comps);
}

/* -------------------------------------------------------------------------- */
/* Синтетические ловушки весов                                                 */
/* -------------------------------------------------------------------------- */

test('ГУК: полный путь на том же отображаемом этаже важнее дешёвых stairs+guide на другом', () => {
  const nodes = [
    stairsNode('s:202:a', 202, [0, 0], 'Лестница A'),
    stairsNode('s:202:b', 202, [4000, 0], 'Лестница B'),
    stairsNode('s:201:a', 201, [0, 0], 'Лестница A'),
    stairsNode('s:201:b', 201, [100, 0], 'Лестница B'),
  ];
  const edges = [
    // 4000 px / 55 ≈ 72.7 м — полноценный walk на 4 этаже.
    walk('s:202:a', 's:202:b'),
    // Старый дешёвый срез: 5 + guide 3 + 5 = 13 < 72.7.
    stairsEdge('s:202:a', 's:201:a', 4, 3),
    guide('s:201:a', 's:201:b'),
    stairsEdge('s:201:b', 's:202:b', 3, 4),
  ];
  const index = buildFixtureIndex(nodes, edges);
  assert.equal(index.defects.length, 0, JSON.stringify(index.defects));

  for (const [a, b] of [['s:202:a', 's:202:b'], ['s:202:b', 's:202:a']]) {
    const r = planJourney(index, [a, b]);
    assert.equal(r.status, 'ok');
    assert.deepEqual(kindsOf(r), ['walk'], `${a}→${b}: этаж не меняется ради среза`);
    assert.ok(r.steps.every((s) => s.level === 9204), 'все шаги на 4 этаже (сборка 9204)');
    assert.equal(r.steps[0].from, a);
    assert.equal(r.steps[r.steps.length - 1].to, b);
    assertHonestSteps(r);
  }
});

test('ГУК: guide функционален, но не бесплатная телепортация на другой конец', () => {
  // Один и тот же этаж: прямой длинный guide 4000 px против прямого walk той же длины.
  // При guide=3 без геометрии выиграл бы guide; с ценой длины/приоритета — реальный walk.
  {
    const index = buildFixtureIndex(
      [stairsNode('s:202:a', 202, [0, 0]), stairsNode('s:202:b', 202, [4000, 0])],
      [walk('s:202:a', 's:202:b'), guide('s:202:a', 's:202:b')],
    );
    for (const [a, b] of [['s:202:a', 's:202:b'], ['s:202:b', 's:202:a']]) {
      const r = planJourney(index, [a, b]);
      assert.equal(r.status, 'ok');
      assert.deepEqual(kindsOf(r), ['walk'], 'длинный guide не должен быть бесплатным телепортом');
      assertHonestSteps(r);
    }
  }

  // Единственный полноценный путь на этаже содержит функциональный guide:
  // он допустим и важнее более дешёвого обхода через другой этаж.
  {
    const nodes = [
      stairsNode('s:202:a', 202, [0, 0], 'Лестница A'),
      junction('j:202:g1', 202, [500, 0]),
      junction('j:202:g2', 202, [550, 0]),
      stairsNode('s:202:b', 202, [1000, 0], 'Лестница B'),
      stairsNode('s:201:a', 201, [0, 0], 'Лестница A'),
      stairsNode('s:201:b', 201, [10, 0], 'Лестница B'),
    ];
    const edges = [
      walk('s:202:a', 'j:202:g1'),
      guide('j:202:g1', 'j:202:g2'),
      walk('j:202:g2', 's:202:b'),
      // Сырой обход через 3 этаж дешевле (5+5+0.2), но это смена этажа ради среза.
      stairsEdge('s:202:a', 's:201:a', 4, 3),
      walk('s:201:a', 's:201:b'),
      stairsEdge('s:201:b', 's:202:b', 3, 4),
    ];
    const index = buildFixtureIndex(nodes, edges);
    for (const [a, b] of [['s:202:a', 's:202:b'], ['s:202:b', 's:202:a']]) {
      const r = planJourney(index, [a, b]);
      assert.equal(r.status, 'ok');
      assert.deepEqual(kindsOf(r), ['walk', 'guide', 'walk']);
      assert.ok(r.steps.every((s) => s.level === 9204));
      const g = r.steps.find((s) => s.kind === 'guide');
      assert.equal(g.points.length, 1, 'guide без линии');
      assert.equal(g.from, a === 's:202:a' ? 'j:202:g1' : 'j:202:g2');
      assert.match(g.title, /указател/i);
      assertHonestSteps(r);
    }
  }
});

test('ГУК: без пути на этаже — реальный walk через ближайший этаж важнее прыжка на два этажа за guide', () => {
  const baseNodes = [
    stairsNode('s:203:a', 203, [0, 0], 'Лестница A'),
    stairsNode('s:203:b', 203, [150, 0], 'Лестница B'),
    stairsNode('s:202:a', 202, [0, 0], 'Лестница A'),
    stairsNode('s:202:b', 202, [1650, 0], 'Лестница B'),
    stairsNode('s:201:a', 201, [0, 0], 'Лестница A'),
    junction('j:201:g1', 201, [30, 0]),
    junction('j:201:g2', 201, [40, 0]),
    stairsNode('s:201:b', 201, [150, 0], 'Лестница B'),
  ];
  const baseEdges = [
    // Лестничные цепочки A и B: 5↔4↔3.
    stairsEdge('s:203:a', 's:202:a', 5, 4),
    stairsEdge('s:202:a', 's:201:a', 4, 3),
    stairsEdge('s:203:b', 's:202:b', 5, 4),
    stairsEdge('s:202:b', 's:201:b', 4, 3),
    // 3 этаж: короткий guide-срез (сырые веса ~23.6 < 40.1 у 4 этажа).
    walk('s:201:a', 'j:201:g1'),
    guide('j:201:g1', 'j:201:g2'),
    walk('j:201:g2', 's:201:b'),
  ];
  const withNearFloor = buildFixtureIndex(baseNodes, [...baseEdges, walk('s:202:a', 's:202:b')]);
  for (const [a, b] of [['s:203:a', 's:203:b'], ['s:203:b', 's:203:a']]) {
    const r = planJourney(withNearFloor, [a, b]);
    assert.equal(r.status, 'ok');
    assert.ok(!r.steps.some((s) => s.kind === 'guide'), `${a}→${b}: без guide-прыжка через два этажа`);
    assert.ok(r.steps.some((s) => s.level === 9204 && s.kind === 'walk'), 'реальный walk на 4 этаже');
    assert.ok(r.steps.every((s) => s.level === 9204 || s.level === 9205), 'обход только через ближайший 4 этаж');
    assert.ok(!r.steps.some((s) => s.level === 9203), 'не прыжок на 3 этаж');
    assert.deepEqual(kindsOf(r), ['stairs', 'walk', 'stairs']);
    assertHonestSteps(r);
  }

  // Если ближайший этаж не соединяет, честный guide-обход через 3 этаж разрешён.
  const withoutNearFloor = buildFixtureIndex(baseNodes, baseEdges);
  const viaFar = planJourney(withoutNearFloor, ['s:203:a', 's:203:b']);
  assert.equal(viaFar.status, 'ok');
  assert.ok(viaFar.steps.some((s) => s.kind === 'guide'));
  assert.ok(viaFar.steps.some((s) => s.level === 9203));
  assert.ok(!viaFar.steps.some((s) => s.kind === 'gap'));
  assertHonestSteps(viaFar);
});

test('ГУК: между разными этажами guide тоже платный; при равной вертикали — коридор без лишних guide', () => {
  const nodes = [
    stairsNode('s:201:a', 201, [0, 0], 'Лестница A'),
    stairsNode('s:203:b', 203, [200, 0], 'Лестница B'),
    // Коридор 4 этажа: 1925 px / 55 = 35 м.
    stairsNode('s:202:x', 202, [0, 0], 'Лестница X'),
    stairsNode('s:202:y', 202, [1925, 0], 'Лестница Y'),
    // Параллельный guide-путь на 4 этаже: ~4.6 м walk + 2 коротких guide.
    junction('s:202:m', 202, [0, 100]),
    junction('j:202:g1', 202, [50, 100]),
    junction('j:202:g2', 202, [60, 100]),
    junction('j:202:g3', 202, [70, 100]),
    junction('j:202:g4', 202, [80, 100]),
    junction('s:202:p', 202, [275, 100]),
  ];
  const edges = [
    // Вариант-коридор: 3→4→5, 2 вертикальных шага, 0 guide.
    stairsEdge('s:201:a', 's:202:x', 3, 4),
    walk('s:202:x', 's:202:y'),
    stairsEdge('s:202:y', 's:203:b', 4, 5),
    // Вариант с guide: тоже 2 вертикальных шага, но 2 guide (оба геометрически короткие).
    stairsEdge('s:201:a', 's:202:m', 3, 4),
    walk('s:202:m', 'j:202:g1'),
    guide('j:202:g1', 'j:202:g2'),
    walk('j:202:g2', 'j:202:g3'),
    guide('j:202:g3', 'j:202:g4'),
    walk('j:202:g4', 's:202:p'),
    stairsEdge('s:202:p', 's:203:b', 4, 5),
  ];
  const index = buildFixtureIndex(nodes, edges);
  for (const [a, b] of [['s:201:a', 's:203:b'], ['s:203:b', 's:201:a']]) {
    const r = planJourney(index, [a, b]);
    assert.equal(r.status, 'ok');
    assert.deepEqual(kindsOf(r), ['stairs', 'walk', 'stairs'], `${a}→${b}: предпочесть коридор без лишних guide`);
    assert.ok(!r.steps.some((s) => s.kind === 'guide'));
    assert.ok(r.steps.some((s) => s.kind === 'walk' && s.level === 9204
      && ((s.from === 's:202:x' && s.to === 's:202:y') || (s.from === 's:202:y' && s.to === 's:202:x'))));
    assert.ok(!routeNodeIds(r).some((id) => /j:202:g\d/.test(id)), 'guide-ветка не выбрана');
    assertHonestSteps(r);
  }
});

test('ГУК: проход через комнату запрещён, порядок резервов и preferLift не ломаются', () => {
  // 1. Короткий путь через учебный кабинет на том же этаже не транзитный.
  {
    const nodes = [
      stairsNode('s:202:a', 202, [0, 0], 'Лестница A'),
      stairsNode('s:202:b', 202, [100, 0], 'Лестница B'),
      roomNode('p:202:r', 202, [50, 0], 'Учебный кабинет 401'),
      stairsNode('s:201:a', 201, [0, 0], 'Лестница A'),
      stairsNode('s:201:b', 201, [550, 0], 'Лестница B'),
    ];
    const edges = [
      walk('s:202:a', 'p:202:r'),
      walk('p:202:r', 's:202:b'),
      stairsEdge('s:202:a', 's:201:a', 4, 3),
      walk('s:201:a', 's:201:b'),
      stairsEdge('s:201:b', 's:202:b', 3, 4),
    ];
    const index = buildFixtureIndex(nodes, edges);
    const r = planJourney(index, ['s:202:a', 's:202:b']);
    assert.equal(r.status, 'ok');
    assert.ok(!routeNodeIds(r).includes('p:202:r'), 'кабинет нельзя использовать как проходной');
    assert.deepEqual(kindsOf(r), ['stairs', 'walk', 'stairs']);
    assertHonestSteps(r);
  }

  // 2. Явный gap на своём этаже не подменяет резерв без gap на другом этаже,
  // даже если обход длиннее по весу (порядок резервов: без gap → gap → synthetic).
  {
    const nodes = [
      stairsNode('s:202:a', 202, [0, 0], 'Лестница A'),
      stairsNode('s:202:b', 202, [100, 0], 'Лестница B'),
      stairsNode('s:201:a', 201, [0, 0], 'Лестница A'),
      stairsNode('s:201:b', 201, [11000, 0], 'Лестница B'),
    ];
    const edges = [
      gapEdge('s:202:a', 's:202:b'),
      stairsEdge('s:202:a', 's:201:a', 4, 3),
      walk('s:201:a', 's:201:b'),
      stairsEdge('s:201:b', 's:202:b', 3, 4),
    ];
    const index = buildFixtureIndex(nodes, edges);
    const r = planJourney(index, ['s:202:a', 's:202:b']);
    assert.equal(r.status, 'ok');
    assert.ok(!r.steps.some((s) => s.kind === 'gap'), 'резерв без gap важнее явного gap');
    assert.deepEqual(kindsOf(r), ['stairs', 'walk', 'stairs']);
    assertHonestSteps(r);
  }

  // 3. preferLift сохраняется и при политике этажей ГУК.
  {
    const nodes = [
      junction('j:203:a', 203, [0, 0]),
      junction('j:203:b', 203, [100, 0]),
      junction('s:203:a', 203, [10, 0]),
      junction('s:203:b', 203, [90, 0]),
      junction('l:203:a', 203, [20, 0]),
      junction('l:203:b', 203, [80, 0]),
      junction('s:202:a', 202, [10, 0]),
      junction('s:202:b', 202, [90, 0]),
      junction('l:202:a', 202, [20, 0]),
      junction('l:202:b', 202, [80, 0]),
    ];
    const edges = [
      walk('j:203:a', 's:203:a'),
      walk('j:203:a', 'l:203:a'),
      walk('j:203:b', 's:203:b'),
      walk('j:203:b', 'l:203:b'),
      walk('s:203:a', 's:202:a'), // фиктивные walk-стыки не нужны: ниже вертикали
    ];
    // Убираем ошибочный walk между листами и задаём корректную схему.
    edges.pop();
    edges.push(
      stairsEdge('j:203:a', 's:203:a', 5, 5), // не используется: лишняя пара отброшена валидатором
    );
    edges.pop();
    const cleanEdges = [
      walk('j:203:a', 's:203:a'),
      walk('j:203:a', 'l:203:a'),
      walk('j:203:b', 's:203:b'),
      walk('j:203:b', 'l:203:b'),
      // Вертикали лестницы и лифта с 5 на 4 этаж (узлы-площадки на листах 203/202).
      { ...stairsEdge('s:203:a', 's:202:a', 5, 4), a: 's:203:a', b: 's:202:a' },
      { ...stairsEdge('s:203:b', 's:202:b', 5, 4), a: 's:202:b', b: 's:203:b' },
      { ...liftEdge('l:203:a', 'l:202:a', 5, 4), a: 'l:203:a', b: 'l:202:a' },
      { ...liftEdge('l:203:b', 'l:202:b', 5, 4), a: 'l:202:b', b: 'l:203:b' },
      walk('s:202:a', 's:202:b'),
      walk('l:202:a', 'l:202:b'),
    ];
    const index = buildFixtureIndex(nodes, cleanEdges);
    const stairsWay = planJourney(index, ['j:203:a', 'j:203:b']);
    assert.equal(stairsWay.status, 'ok');
    assert.ok(stairsWay.steps.some((s) => s.kind === 'stairs'));
    assert.ok(!stairsWay.steps.some((s) => s.kind === 'lift'));
    const liftWay = planJourney(index, ['j:203:a', 'j:203:b'], { preferLift: true });
    assert.equal(liftWay.status, 'ok');
    assert.ok(liftWay.steps.some((s) => s.kind === 'lift'));
    assert.ok(!liftWay.steps.some((s) => s.kind === 'stairs'));
    assertHonestSteps(stairsWay);
    assertHonestSteps(liftWay);
  }
});

/* -------------------------------------------------------------------------- */
/* Ложный same после резервной подстановки и истинное совпадение               */
/* -------------------------------------------------------------------------- */

test('резерв к ориентиру листа не превращает разные точки в same; истинное совпадение остаётся same', () => {
  const index = buildFixtureIndex(
    [
      roomNode('p:204:iso', 204, [100, 100], '401'),
      stairsNode('s:204:land', 204, [300, 100], 'Лестница на этаже'),
    ],
    [],
  );
  for (const [a, b] of [['p:204:iso', 's:204:land'], ['s:204:land', 'p:204:iso']]) {
    const r = planJourney(index, [a, b]);
    assert.ok(r.status === 'partial' || r.status === 'none', `${a}→${b}: не same/ok, получено ${r.status}`);
    assert.notEqual(r.status, 'same');
    assert.notEqual(r.status, 'ok');
    assert.deepEqual(r.steps, [], 'фиктивная линия между разными точками не рисуется');
    assert.doesNotMatch(r.message, /совпадают|вы на месте/i);
    assert.match(r.message, /не проверен|нет проверенн/i);
  }
  for (const id of ['p:204:iso', 's:204:land']) {
    const same = planJourney(index, [id, id]);
    assert.equal(same.status, 'same');
    assert.deepEqual(same.steps, []);
    assert.match(same.message, /совпадают/i);
  }
});

/* -------------------------------------------------------------------------- */
/* Лист 120: подсказка «через 320ю» и заголовки Столовой/Ж (синтетика)         */
/* -------------------------------------------------------------------------- */

const ATLAS_120 = {
  buildings: [{ id: 22, name: 'Южное крыло', block: 'A1 ГУК', levels: [{ id: 120, label: '3', w: 4096, h: 3512 }] }],
};
const COMPOSITES_120 = {
  composites: [{
    id: 9103, floor: 3, label: '3 этаж',
    parts: [{ level: 120, scale: 1.64, offset: [460, 6471.42], role: 'south', title: 'Южное крыло' }],
  }],
};

function build120Index({ roomExtra = {}, walkExtra = {}, extraNodes = [], extraEdges = [] } = {}) {
  const nodes = [
    { id: 's:120:right', sheet: 120, point: [3000, 1500], kind: 'stairs', label: 'Лестница I', building: 22 },
    junction('j:120:corr', 120, [2000, 3041]),
    junction('j:120:u38', 120, [1406, 3110]),
    roomNode('p:120:320ю', 120, [1406, 3110], '320ю', { center: [1258, 3249], building: 22 }),
    roomNode('p:120:320.1ю', 120, [1481, 3180], '320.1ю', { center: [1553, 3242], building: 22, ...roomExtra }),
    roomNode('p:120:cafe', 120, [423, 2928], 'Столовая', { center: [212, 2588], building: 22, aliases: ['столовая южного крыла'] }),
    roomNode('p:120:wc', 120, [925, 2972], 'Ж', { center: [928, 2910], building: 22, aliases: ['женский туалет', 'санузел Ж'] }),
    roomNode('p:120:312ю', 120, [381.5, 2251.5], '312ю', {
      center: [210, 2276], building: 22,
      note: 'Вход из коридора через тамбур и внутренний порог; порог комнаты — центр дверного проёма.',
    }),
    roomNode('p:120:345', 120, [3600, 1271], '345', { center: [3600, 900], building: 22 }),
    roomNode('p:55:345', 120, [3500, 1300], '345', { center: [3500, 1100], building: 12 }),
    ...extraNodes,
  ];
  const edges = [
    walk('s:120:right', 'j:120:corr'),
    walk('j:120:corr', 'j:120:u38'),
    walk('j:120:u38', 'p:120:320ю'),
    walk('j:120:u38', 'p:120:320.1ю', { via: [[1406, 3180]], ...walkExtra }),
    walk('p:120:320ю', 'p:120:320.1ю', { via: [[1406, 3180]], ...walkExtra }),
    walk('j:120:corr', 'p:120:cafe'),
    walk('j:120:corr', 'p:120:wc'),
    walk('j:120:corr', 'p:120:312ю', { via: [[381.5, 2251.5]], note: 'Вход в 312ю из коридора через тамбур u14 и внутренний порог t=2248.' }),
    walk('j:120:corr', 'p:120:345'),
    walk('j:120:corr', 'p:55:345'),
    ...extraEdges,
  ];
  const index = buildJourneyIndex([{ nodes, edges }], ATLAS_120, COMPOSITES_120);
  assert.equal(index.defects.length, 0, JSON.stringify(index.defects));
  return index;
}

test('лист 120: подсказка «через 320ю» на основном пути и выходе (явный источник), заголовки Столовой и Ж', () => {
  const sources = [
    ['note ребра', {}, { note: 'Вход в 320.1ю через 320ю.' }],
    ['поле viaRoom на ребре', {}, { viaRoom: '320ю' }],
    ['note узла 320.1ю', { note: 'Доступ только через 320ю: общий порог [1406,3110], затем [1406,3180] и боковая дверь [1481,3180].' }, {}],
  ];
  for (const [label, roomExtra, walkExtra] of sources) {
    const index = build120Index({ roomExtra, walkExtra });
    // Основной путь: лестница → 320.1ю (через общий порог, без транзита через комнату 320ю).
    const to3101 = planJourney(index, ['s:120:right', 'p:120:320.1ю']);
    assert.equal(to3101.status, 'ok', `${label}: ${to3101.message}`);
    assert.deepEqual(kindsOf(to3101), ['walk'], label);
    assert.equal(to3101.steps[0].to, 'p:120:320.1ю', label);
    assert.equal(to3101.steps[0].title, 'Идите к аудитории 320.1ю', label);
    assert.match(to3101.steps[0].detail, /Вход в 320\.1ю — через 320ю\./, `${label}: ${to3101.steps[0].detail}`);
    assert.doesNotMatch(to3101.steps[0].detail, /В коридор выходить не нужно/, `${label}: обычный путь не про внутреннюю дверь`);
    // Выход: 320.1ю → лестница.
    const from3101 = planJourney(index, ['p:120:320.1ю', 's:120:right']);
    assert.equal(from3101.status, 'ok', `${label}: ${from3101.message}`);
    assert.deepEqual(kindsOf(from3101), ['walk'], label);
    assert.equal(from3101.steps[0].title, 'Выйдите из «320.1ю»', label);
    assert.match(from3101.steps[0].detail, /Выход из 320\.1ю — через 320ю\./, `${label}: ${from3101.steps[0].detail}`);
    // Прямая пара 320ю ↔ 320.1ю: к внутренней двери, без выхода в коридор (y ≥ 3110 листа 120, ось y=3041).
    for (const [a, b, title, detail] of [
      ['p:120:320ю', 'p:120:320.1ю', 'Пройдите к внутренней двери 320.1ю',
        'Вход в 320.1ю — через 320ю. В коридор выходить не нужно.'],
      ['p:120:320.1ю', 'p:120:320ю', 'Выйдите в 320ю',
        'Выход из 320.1ю — через 320ю. В коридор выходить не нужно.'],
    ]) {
      const r = planJourney(index, [a, b]);
      assert.equal(r.status, 'ok', `${label}: ${a}→${b}: ${r.message}`);
      assert.deepEqual(kindsOf(r), ['walk'], `${label}: ${a}→${b}`);
      assert.equal(r.steps.length, 1, `${label}: ${a}→${b}: один прямой шаг`);
      assert.equal(r.steps[0].from, a);
      assert.equal(r.steps[0].to, b);
      assert.equal(r.steps[0].title, title, `${label}: ${a}→${b}: заголовок`);
      assert.equal(r.steps[0].detail, detail, `${label}: ${a}→${b}: деталь`);
      for (const p of r.steps[0].points) {
        const sheetY = (p[1] - 6471.42) / 1.64;
        assert.ok(sheetY >= 3108, `${label}: ${a}→${b}: выход в коридор (y=${sheetY.toFixed(1)})`);
      }
    }
  }

  const index = build120Index({ roomExtra: { note: 'Доступ только через 320ю: общий порог [1406,3110].' } });
  // Столовая и Ж: понятные заголовки без «аудитория Столовая/Ж» и без «к «Столовая»/«Ж»».
  for (const [roomId, targetTitle, exitTitle] of [
    ['p:120:cafe', 'Идите к столовой', 'Выйдите из столовой'],
    ['p:120:wc', 'Идите к женскому санузлу', 'Выйдите из женского санузла'],
  ]) {
    const fwd = planJourney(index, ['s:120:right', roomId]);
    assert.equal(fwd.status, 'ok');
    assert.equal(fwd.steps[fwd.steps.length - 1].title, targetTitle);
    assert.doesNotMatch(`${fwd.steps[fwd.steps.length - 1].title} ${fwd.steps[fwd.steps.length - 1].detail}`, /аудитори/iu);
    const rev = planJourney(index, [roomId, 's:120:right']);
    assert.equal(rev.status, 'ok');
    assert.equal(rev.steps[0].title, exitTitle);
    assert.doesNotMatch(`${rev.steps[0].title} ${rev.steps[0].detail}`, /аудитори/iu);
    const fromCafe = planJourney(index, ['p:120:320ю', roomId]);
    assert.equal(fromCafe.status, 'ok');
    assert.doesNotMatch(`${fromCafe.steps[0].title} ${fromCafe.steps[0].detail}`, /«(?:Столовая|Ж)»|аудитори[яию]\s+(?:Столовая|Ж)/iu);
  }

  // 312ю: «через тамбур» только в шаге фактического входа/выхода (по явному note узла/ребра).
  const to312 = planJourney(index, ['s:120:right', 'p:120:312ю']);
  assert.equal(to312.status, 'ok');
  assert.equal(to312.steps[to312.steps.length - 1].to, 'p:120:312ю');
  assert.equal(to312.steps[to312.steps.length - 1].title, 'Идите к аудитории 312ю');
  assert.match(to312.steps[to312.steps.length - 1].detail, /Вход в 312ю — через тамбур\./);
  for (const st of to312.steps.slice(0, -1)) assert.doesNotMatch(`${st.title} ${st.detail}`, /тамбур/, 'тамбур упомянут только у порога 312ю');
  const from312 = planJourney(index, ['p:120:312ю', 's:120:right']);
  assert.equal(from312.status, 'ok');
  assert.equal(from312.steps[0].title, 'Выйдите из «312ю»');
  assert.match(from312.steps[0].detail, /Выход из 312ю — через тамбур\./);
  const past312 = planJourney(index, ['p:120:320ю', 'p:120:345']);
  assert.equal(past312.status, 'ok');
  for (const st of past312.steps) assert.doesNotMatch(`${st.title} ${st.detail}`, /тамбур/, 'в транзитном шаге мимо 312ю нет подсказки тамбура');

  // 345: читальный зал только для p:120:345; комната с тем же номером в другом корпусе (345э) — обычная аудитория.
  const to345 = planJourney(index, ['s:120:right', 'p:120:345']);
  assert.equal(to345.status, 'ok');
  assert.equal(to345.steps[to345.steps.length - 1].title, 'Идите к читальному залу 345');
  assert.doesNotMatch(`${to345.steps[to345.steps.length - 1].title} ${to345.steps[to345.steps.length - 1].detail}`, /аудитори/iu);
  const to345e = planJourney(index, ['s:120:right', 'p:55:345']);
  assert.equal(to345e.status, 'ok');
  assert.equal(to345e.steps[to345e.steps.length - 1].title, 'Идите к аудитории 345');
  assert.doesNotMatch(`${to345e.steps[to345e.steps.length - 1].title} ${to345e.steps[to345e.steps.length - 1].detail}`, /читальн/iu, '345э — не читальный зал');
});

/* -------------------------------------------------------------------------- */
/* Реальные данные                                                             */
/* -------------------------------------------------------------------------- */

test('реальные данные: 121:arc↔se — полный walk на 4-м; 12 направлений листа 120 только на 3-м', (t) => {
  const index = loadRealIndex(t);
  if (!index) return;
  const has = (id) => index.byId.has(id);

  for (const [a, b] of [['s:121:arc', 's:121:se'], ['s:121:se', 's:121:arc']]) {
    if (!has(a) || !has(b)) { t.skip(`нет ${a} или ${b}`); return; }
    const r = planJourney(index, [a, b]);
    assert.equal(r.status, 'ok', `${a}→${b}: ${r.message}`);
    assert.deepEqual(kindsOf(r), ['walk'], `${a}→${b}: должен быть полный walk по 121`);
    assert.ok(r.steps.every((s) => s.level === 9104), 'шаги на 4 этаже (сборка 9104)');
    assert.match(`${r.steps[0].title} ${r.steps[0].detail}`, /по южному циркулю/i,
      'дуга 4 этажа должна называться южным циркулем');
    assert.equal(r.steps[0].from, a);
    assert.equal(r.steps[r.steps.length - 1].to, b);
    assertHonestSteps(r);
  }

  const stairs120 = ['s:120:tip', 's:120:corner', 's:120:bar', 's:120:right'];
  if (!stairs120.every(has)) { t.skip('нет лестниц листа 120'); return; }
  let checked = 0;
  for (const a of stairs120) {
    for (const b of stairs120) {
      if (a === b) continue;
      const r = planJourney(index, [a, b]);
      assert.equal(r.status, 'ok', `${a}→${b}: ${r.message}`);
      const kinds = kindsOf(r);
      assert.ok(kinds.length > 0 && kinds.every((k) => k === 'walk'),
        `${a}→${b}: только обычный walk без guide/gap/вертикали/улицы, получено ${kinds.join(',')}`);
      assert.ok(!routeNodeIds(r).includes('poi:120:339ю'), `${a}→${b}: 339ю — комната, не транзит`);
      const level = journeyPoint(index, index.byId.get(a)).level;
      assert.equal(level, 9103, 'лист 120 отображается на 3-м этаже (сборка 9103)');
      assert.ok(r.steps.every((s) => s.level === level), `${a}→${b}: все шаги только на 3-м этаже`);
      assert.equal(r.steps[0].from, a);
      assert.equal(r.steps[r.steps.length - 1].to, b);
      assertHonestSteps(r);
      checked++;
    }
  }
  assert.equal(checked, 12, 'проверены все 12 направлений между 4 лестницами листа 120');
});

test('реальные данные: 122:right↔bar — обход на 4-й (если нет 5-го прохода); 339ю — полноценная комната с дверью', (t) => {
  const index = loadRealIndex(t);
  if (!index) return;
  const has = (id) => index.byId.has(id);
  if (!has('s:122:right') || !has('s:122:bar')) { t.skip('нет лестниц 122'); return; }
  for (const [a, b] of [['s:122:right', 's:122:bar'], ['s:122:bar', 's:122:right']]) {
    const r = planJourney(index, [a, b]);
    assert.equal(r.status, 'ok', `${a}→${b}: ${r.message}`);
    assert.ok(!r.steps.some((s) => ['gap', 'street', 'exit'].includes(s.kind)));
    const vertical = r.steps.some((s) => s.kind === 'stairs' || s.kind === 'lift');
    if (!vertical) {
      // Если сеть добавит сквозной проход через 513/515, допустим честный путь на 5-м.
      assert.ok(r.steps.every((s) => s.level === 9105), 'без вертикали — только 5 этаж');
    } else {
      // Иначе — реальный walk по ближайшему 4 этажу, а не прыжок через 3 этаж за guide.
      assert.ok(r.steps.every((s) => s.level === 9104 || s.level === 9105), 'обход только 4↔5');
      assert.ok(r.steps.some((s) => s.level === 9104), 'должен быть 4 этаж');
      assert.ok(r.steps.filter((s) => s.kind === 'walk').every((s) => s.level === 9104), 'walk на 4 этаже');
      assert.ok(!r.steps.some((s) => s.kind === 'guide'), 'без guide-среза');
      assert.ok(!r.steps.some((s) => s.level === 9103), 'не 3 этаж');
    }
    assertHonestSteps(r);
  }

  // P9: прежний ориентир poi:120:339ю стал полноценной комнатой с дверью (сеть листа 120
  // размечена от порога до порога) — маршрут от лестницы I без gap/guide и без частичного статуса.
  if (has('s:120:right') && has('poi:120:339ю')) {
    const room339 = index.byId.get('poi:120:339ю');
    assert.equal(room339.kind, 'room', '339ю — комната, не ориентир');
    assert.equal(room339.access, 'door', '339ю — подтверждённая дверь');
    for (const [a, b] of [['s:120:right', 'poi:120:339ю'], ['poi:120:339ю', 's:120:right']]) {
      const r = planJourney(index, [a, b]);
      assert.equal(r.status, 'ok', `${a}→${b}: ${r.message}`);
      assert.ok(r.steps.length > 0 && r.steps.every((s) => s.kind === 'walk'),
        `${a}→${b}: только walk, получено ${kindsOf(r).join(',')}`);
      assert.ok(r.steps.every((s) => s.level === 9103), `${a}→${b}: шаги на 3 этаже (сборка 9103)`);
      assert.ok(!r.steps.some((s) => s.kind === 'guide' || s.kind === 'gap'), `${a}→${b}: без guide/gap`);
      assert.equal(r.steps[0].from, a);
      assert.equal(r.steps[r.steps.length - 1].to, b);
      assert.doesNotMatch(r.message, /не проверен|не полностью/i);
      assertHonestSteps(r);
    }
  }
});

test('реальные данные: 319↔511ю — 8 шагов без guide через 4-й и В, 119↔высотка guide и 223ю gap сохранены', (t) => {
  const index = loadRealIndex(t);
  if (!index) return;
  const has = (id) => index.byId.has(id);

  if (has('p:111:319') && has('p:122:511ю')) {
    const roomLinks = index.adj.get('p:122:511ю') || [];
    const updatedDoor = roomLinks.some((rec) => ['walk', 'seam', 'guide'].includes(rec.kind));
    for (const [a, b] of [['p:111:319', 'p:122:511ю'], ['p:122:511ю', 'p:111:319']]) {
      const r = planJourney(index, [a, b]);
      assert.notEqual(r.status, 'same');
      assert.deepEqual(r.gateIds, []);
      assert.ok(!r.steps.some((s) => s.kind === 'gate' || s.kind === 'street'));
      if (updatedDoor) {
        const fwd = a === 'p:111:319';
        assert.equal(r.status, 'ok', `${a}→${b}: ${r.message}`);
        assert.equal(r.steps.length, 8, `${a}→${b}: ровно 8 шагов через 4-й и В`);
        assert.deepEqual(kindsOf(r), fwd
          ? ['walk', 'stairs', 'walk', 'walk', 'stairs', 'walk', 'stairs', 'walk']
          : ['walk', 'stairs', 'walk', 'stairs', 'walk', 'walk', 'stairs', 'walk'],
        `${a}→${b}: kinds через 4-й и В`);
        assert.deepEqual(r.steps.map((s) => s.level), fwd
          ? [9103, 9102, 9102, 9102, 9104, 9104, 9105, 9105]
          : [9105, 9104, 9104, 9102, 9102, 9102, 9103, 9103],
        `${a}→${b}: этажи 3→2→4→5`);
        assert.equal(r.steps[0].from, a);
        assert.equal(r.steps[r.steps.length - 1].to, b);
        assert.ok(!r.steps.some((s) => s.kind === 'guide'), `${a}→${b}: без guide`);
        assert.ok(!r.steps.some((s) => s.kind === 'gap'), `${a}→${b}: без gap`);
        const ids = new Set(routeNodeIds(r));
        for (const must of ['s:111:E', 's:64:E', 's:119:arc', 's:121:arc', 's:121:se', 's:122:bar']) {
          assert.ok(ids.has(must), `${a}→${b}: нет ${must}`);
        }
        assert.ok(!ids.has('j:120:c_arc7') && !ids.has('j:120:c_arc0'), 'без обхода концов дуги на 3 этаже');
        // Нет транзита через 247/201а/223/223ю и крюка к Г и назад.
        for (const bad of ['p:64:247', 'p:64:201а', 'p:106:223', 'p:119:223ю', 's:106:G']) {
          assert.ok(!ids.has(bad), `${a}→${b}: запрещённый транзит/крюк ${bad}`);
        }
        const pts = r.steps.flatMap((s) => s.points);
        assert.ok(hasCommonPoint(pts, common9102(119, 3865, 24.6125)), `${a}→${b}: шов (6644,6460)`);
        assert.ok(hasCommonPoint(pts, common9102(119, 3865, 110)), `${a}→${b}: ось x3865 [3865,110]`);
        assert.ok(hasCommonPoint(pts, common9102(119, 3865, 170)), `${a}→${b}: j:119:palace [3865,170]`);
        assert.ok(hasCommonPoint(pts, common9102(119, 3870, 230)), `${a}→${b}: [3870,230]`);
        assert.ok(!hasCommonPoint(pts, common9102(119, 3850, 170), 0.5), `${a}→${b}: зигзаг через 3850`);
        for (const [sheet, x, y, label] of [
          [64, 2472, 224, '247'], [64, 1596, 215, '201а'], [106, 415, 400, '223'],
          [119, 3320, 1837, '223ю'], [106, 525, 1745, 'Г'],
        ]) {
          assert.ok(!hasCommonPoint(pts, common9102(sheet, x, y), 1.0),
            `${a}→${b}: линия проходит через ${label}`);
        }
        const walk121 = r.steps.find((s) => s.kind === 'walk' && s.level === 9104
          && ((s.from === 's:121:arc' && s.to === 's:121:se') || (s.from === 's:121:se' && s.to === 's:121:arc')));
        assert.ok(walk121, 'полностью размеченный walk по циркулю 121');
        assert.match(`${walk121.title} ${walk121.detail}`, /по южному циркулю/i, 'дуга 121 — южный циркуль');
        // Упоминание циркуля в шагах 319↔511ю допустимо только на реальной дуге 121,
        // но не на правом коридоре 2 этажа у площадки I.
        const arcSteps = r.steps.filter((s) => /циркул/i.test(`${s.title} ${s.detail}`));
        assert.equal(arcSteps.length, 1, `${a}→${b}: циркуль упомянут только на дуге 121`);
        assert.equal(arcSteps[0], walk121);
        const corridor = r.steps.find((s) => s.kind === 'walk' && s.level === 9102
          && (s.from === 's:119:arc' || s.to === 's:119:arc'));
        assert.ok(corridor, 'участок 119 между площадкой I и переходом во дворец');
        assert.doesNotMatch(`${corridor.title} ${corridor.detail}`, /циркул/i,
          'правый коридор к дворцу — не дуга');
        assertHonestSteps(r);
      } else {
        // Сеть ещё без подтверждённой двери 511ю: не рисуем фиктивную линию к комнате.
        assert.ok(r.status === 'partial' || r.status === 'none');
        assert.ok(!r.steps.some((s) => s.from === 'p:122:511ю' || s.to === 'p:122:511ю'));
      }
    }
  }

  if (has('s:119:arc') && has('s:119:mid')) {
    // 119↔высотка: прежний guide от j:119:links_seam к s:119:arc остаётся, walk нет.
    if (has('j:119:links_seam')) {
      const guide119 = index.edges.find((e) => e.kind === 'guide'
        && ((e.a === 'j:119:links_seam' && e.b === 's:119:arc')
          || (e.a === 's:119:arc' && e.b === 'j:119:links_seam')));
      assert.ok(guide119, '119↔высотка: прежний guide сохранён');
      const walk119 = index.edges.find((e) => e.kind === 'walk'
        && ((e.a === 'j:119:links_seam' && e.b === 's:119:arc')
          || (e.a === 's:119:arc' && e.b === 'j:119:links_seam')));
      assert.equal(walk119, undefined, '119↔высотка: walk от внешнего якоря не появился');
    }
    const gap223 = index.edges.some((e) => e.kind === 'gap'
      && ((e.a === 'j:119:ex-d223' && e.b === 's:119:arc') || (e.a === 's:119:arc' && e.b === 'j:119:ex-d223')));
    assert.ok(gap223, '223ю gap у площадки I должен остаться');
    for (const [a, b] of [['s:119:arc', 's:119:mid'], ['s:119:mid', 's:119:arc']]) {
      const r = planJourney(index, [a, b]);
      assert.notEqual(r.status, 'same');
      if (gap223) {
        // На 2 этаже у 223ю gap: нельзя обещать непрерывность на одном этаже.
        if (r.steps.length && r.steps.every((s) => s.level === 9102)) {
          assert.equal(r.status, 'partial');
          assert.ok(r.steps.some((s) => s.kind === 'gap'));
        } else {
          assert.equal(r.status, 'ok');
          assert.ok(!r.steps.some((s) => s.kind === 'gap'));
          assert.ok(r.steps.some((s) => s.kind === 'stairs' || s.kind === 'lift'));
        }
      } else {
        // Если сеть починит проход, должен работать полный путь на 2 этаже без вертикали.
        assert.equal(r.status, 'ok');
        assert.ok(r.steps.every((s) => s.level === 9102));
        assert.ok(!r.steps.some((s) => ['stairs', 'lift', 'street', 'exit', 'gap'].includes(s.kind)));
      }
      assertHonestSteps(r);
    }
  }
});

test('реальные данные: ложный same после подстановки ориентира и истинное совпадение', (t) => {
  const index = loadRealIndex(t);
  if (!index) return;
  const has = (id) => index.byId.has(id);
  const pairs = [
    ['p:111:326', 's:111:I'],
    ['p:78:431.1', 'p:78:431.2'],
    ['p:64:261', 's:64:V'],
  ];
  for (const [a, b] of pairs) {
    if (!has(a) || !has(b)) continue;
    for (const [from, to] of [[a, b], [b, a]]) {
      const r = planJourney(index, [from, to]);
      assert.ok(r.status === 'partial' || r.status === 'none',
        `${from}→${to}: ожидался partial/none, получено ${r.status} (${r.message})`);
      assert.notEqual(r.status, 'same', `${from}→${to}: нельзя «вы на месте» после подстановки ориентира`);
      assert.notEqual(r.status, 'ok');
      assert.deepEqual(r.steps, [], `${from}→${to}: без фиктивной линии, когда проверенного отрезка нет`);
      assert.doesNotMatch(r.message, /совпадают/i);
      assert.match(r.message, /не проверен|нет проверенн/i);
    }
  }

  for (const id of ['s:64:V', 'p:64:261', 'p:111:326']) {
    if (!has(id)) continue;
    const same = planJourney(index, [id, id]);
    assert.equal(same.status, 'same', `${id}: истинное совпадение остаётся same`);
    assert.deepEqual(same.steps, []);
    assert.match(same.message, /совпадают/i);
  }
});
