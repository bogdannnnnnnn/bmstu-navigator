// P12: короткие лестницы внутри этажа (явные text/back на walk) и антресольные серии stairs.
// Синтетическая сеть по .studio/nav-ref/p12/palace.md: те же точки/пороги и направленные тексты,
// без опоры на то, что слой palace.json уже обновлён другим владельцем.
// Запуск: node --test tests/journey-small-stairs.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildJourneyIndex, planJourney, journeyPoint } from '../public/js/journey.js';

const PALACE_ATLAS = {
  buildings: [
    {
      id: 15,
      name: 'Учебный корпус - Слободской дворец',
      block: 'A1 ГУК',
      levels: [
        { id: 62, label: '1', w: 4096, h: 1636 },
        { id: 64, label: '2', w: 4096, h: 1644 },
        { id: 111, label: '3', w: 4096, h: 1629 },
        { id: 113, label: '2 антр', w: 4096, h: 1646 },
        { id: 115, label: '3 антр', w: 4096, h: 1644 },
      ],
    },
  ],
};

const PALACE_COMPS = {
  composites: [
    {
      id: 9103,
      floor: 3,
      label: '3 этаж · Дворец',
      parts: [
        { level: 111, role: 'palace', title: 'Дворец', scale: 4.12, offset: [47.56, 0], rotate: 180 },
      ],
    },
  ],
};

const STAIR_FWD = 'Пройдите по короткой лестнице из 341.3 в тамбур.';
const STAIR_BACK = 'Из тамбура пройдите по короткой лестнице в 341.3.';

const roomNode = (id, sheet, label, point, center, extra = {}) => ({
  id,
  sheet,
  floor: sheet === 111 ? '3' : undefined,
  kind: 'room',
  label,
  center,
  point,
  building: 15,
  access: 'door',
  aliases: [`ауд. ${label}`],
  ...extra,
});

const junctionNode = (id, sheet, point, extra = {}) => ({
  id,
  sheet,
  kind: 'junction',
  building: 15,
  point,
  ...extra,
});

function makePalaceFixture({ landingImportant = false, through3411 = false, doorPoint = false } = {}) {
  const nodes = [
    // s:111:V (В) → холл 34 → коридор 341 → 341.3 → короткая лестница → тамбур (341.1/341.2/327.1).
    { id: 's:111:V', sheet: 111, floor: '3', kind: 'stairs', building: 15, label: 'Лестница В · 3 этаж', point: [1650, 800] },
    junctionNode('j:111:pal-V', 111, [1650, 754]),
    junctionNode('j:111:pal-V-left', 111, [1520, 754]),
    junctionNode('j:111:hal-1483', 111, [1483, 754]),
    junctionNode('j:111:hal-1431', 111, [1431, 754]),
    junctionNode('j:111:pal-341', 111, [1369, 758]),
    junctionNode('j:111:pal-877', 111, [877, 758]),
    junctionNode('j:111:pal-815', 111, [798, 815], landingImportant ? { label: 'Площадка у 341.1' } : {}),
    junctionNode('j:111:pal-834', 111, [798, 834]),
    roomNode('p:111:341', 111, '341', [1369, 779], [1395, 810], { note: 'Порог 341 из коридора y758.' }),
    roomNode('p:111:341.3', 111, '341.3', [880, 758], [905, 790]),
    roomNode('p:111:341.1', 111, '341.1', [812, 815], [838, 835], through3411 ? { through: 'p:111:341.3' } : {}),
    roomNode('p:111:341.2', 111, '341.2', [798, 866], [826, 890]),
    roomNode('p:111:327.1', 111, '327.1', [779, 834], [750, 850]),
  ];
  const edges = [
    { a: 's:111:V', b: 'j:111:pal-V', kind: 'walk' },
    { a: 'j:111:pal-V', b: 'j:111:pal-V-left', kind: 'walk', via: [[1547, 754]] },
    { a: 'j:111:pal-V-left', b: 'j:111:hal-1483', kind: 'walk' },
    { a: 'j:111:hal-1483', b: 'j:111:hal-1431', kind: 'walk' },
    { a: 'j:111:hal-1431', b: 'j:111:pal-341', kind: 'walk', via: [[1369, 755]] },
    { a: 'j:111:pal-341', b: 'j:111:pal-877', kind: 'walk', via: [[1100, 758]] },
    { a: 'j:111:pal-341', b: 'p:111:341', kind: 'walk' },
    { a: 'j:111:pal-877', b: 'p:111:341.3', kind: 'walk' },
    // Только этот марш несёт явные text/back локальной лестницы.
    {
      a: 'j:111:pal-877',
      b: 'j:111:pal-815',
      kind: 'walk',
      via: [[799, 760], [799, 774], [799, 794], [798, 795]],
      text: STAIR_FWD,
      back: STAIR_BACK,
    },
    { a: 'j:111:pal-815', b: 'p:111:341.1', kind: 'walk', ...(doorPoint ? { doorPoint: [812, 815] } : {}) },
    { a: 'j:111:pal-815', b: 'j:111:pal-834', kind: 'walk' },
    { a: 'j:111:pal-834', b: 'p:111:341.2', kind: 'walk' },
    { a: 'j:111:pal-834', b: 'p:111:327.1', kind: 'walk' },
  ];
  return buildJourneyIndex([{ nodes, edges }], PALACE_ATLAS, PALACE_COMPS);
}

const stepText = (st) => `${st.title} ${st.detail}`;
const routeText = (route) => route.steps.map(stepText).join(' | ');
const allWalk = (route) => route.steps.every((s) => s.kind === 'walk');

function assertRouteShape(index, route) {
  for (const st of route.steps) {
    assert.deepEqual(Object.keys(st).sort(), ['detail', 'from', 'kind', 'level', 'points', 'title', 'to']);
    assert.ok(st.title.trim(), 'пустой title');
    assert.ok(st.detail.trim(), 'пустой detail');
  }
  for (let i = 1; i < route.steps.length; i++) {
    const a = route.steps[i - 1];
    const b = route.steps[i];
    assert.equal(b.from, a.to, `разрыв from/to между шагами ${i - 1} и ${i}`);
    assert.deepEqual(b.points[0], a.points[a.points.length - 1], `разрыв геометрии между шагами ${i - 1} и ${i}`);
  }
}

test('P12 341: короткая лестница — видимый walk-текст в обе стороны, без смены этажа и с линией до порога 341.1', () => {
  const index = makePalaceFixture();
  assert.equal(index.defects.length, 0, JSON.stringify(index.defects.slice(0, 5)));

  // Из В к 341.1: обычная линия доходит до порога 341.1, подсказка о лестнице видна, шаг остаётся walk 9103.
  const fromV = planJourney(index, ['s:111:V', 'p:111:341.1']);
  assertRouteShape(index, fromV);
  assert.equal(fromV.status, 'ok');
  assert.ok(fromV.steps.length >= 1 && allWalk(fromV), `только walk: ${fromV.steps.map((s) => s.kind).join(',')}`);
  assert.ok(fromV.steps.every((s) => s.level === 9103), 'уровень остаётся 9103, без ложного перехода на этаж');
  const last = fromV.steps[fromV.steps.length - 1];
  assert.equal(last.to, 'p:111:341.1', 'последний шаг заканчивается в 341.1');
  assert.deepEqual(last.points[last.points.length - 1], journeyPoint(index, 'p:111:341.1').point,
    'линия из В обязательно доходит до порога 341.1');
  assert.deepEqual(journeyPoint(index, 'p:111:341.1').point,
    journeyPoint(index, { ...index.byId.get('p:111:341.1'), point: [812, 815] }).point);
  assert.match(routeText(fromV), /Пройдите по короткой лестнице из 341\.3 в тамбур\./);
  assert.doesNotMatch(routeText(fromV), /Из тамбура пройдите/);
  assert.match(stepText(last), /341\.1/, 'цель шага не теряется при замене заголовка текстом ребра');

  const backV = planJourney(index, ['p:111:341.1', 's:111:V']);
  assertRouteShape(index, backV);
  assert.equal(backV.status, 'ok');
  assert.ok(allWalk(backV) && backV.steps.every((s) => s.level === 9103));
  assert.match(routeText(backV), /Из тамбура пройдите по короткой лестнице в 341\.3\./);
  assert.doesNotMatch(routeText(backV), /Пройдите по короткой лестнице из 341\.3/);
  assert.deepEqual(backV.steps[backV.steps.length - 1].points.slice(-1), [journeyPoint(index, 's:111:V').point]);

  // 341 → 341.1/341.2 по лестнице в тамбур через 341.3, обратно — обратный текст.
  const to3411 = planJourney(index, ['p:111:341', 'p:111:341.1']);
  assertRouteShape(index, to3411);
  assert.equal(to3411.status, 'ok');
  assert.ok(allWalk(to3411) && to3411.steps.every((s) => s.level === 9103));
  assert.match(routeText(to3411), /Пройдите по короткой лестнице из 341\.3 в тамбур\./);
  assert.doesNotMatch(routeText(to3411), /Из тамбура пройдите/);
  assert.deepEqual(to3411.steps[to3411.steps.length - 1].points.slice(-1), [journeyPoint(index, 'p:111:341.1').point]);

  const from3411 = planJourney(index, ['p:111:341.1', 'p:111:341']);
  assertRouteShape(index, from3411);
  assert.equal(from3411.status, 'ok');
  assert.match(routeText(from3411), /Из тамбура пройдите по короткой лестнице в 341\.3\./);
  assert.doesNotMatch(routeText(from3411), /Пройдите по короткой лестнице из 341\.3/);

  const to3412 = planJourney(index, ['p:111:341', 'p:111:341.2']);
  assert.equal(to3412.status, 'ok');
  assert.match(routeText(to3412), /Пройдите по короткой лестнице из 341\.3 в тамбур\./);
  const from3412 = planJourney(index, ['p:111:341.2', 'p:111:341']);
  assert.equal(from3412.status, 'ok');
  assert.match(routeText(from3412), /Из тамбура пройдите по короткой лестнице в 341\.3\./);

  // Внутриблочная 341.3 ↔ 341.1 из той же двери: без «выйдите в коридор».
  for (const [a, b, re] of [
    ['p:111:341.3', 'p:111:341.1', /Пройдите по короткой лестнице из 341\.3 в тамбур\./],
    ['p:111:341.1', 'p:111:341.3', /Из тамбура пройдите по короткой лестнице в 341\.3\./],
    ['p:111:341.3', 'p:111:341.2', /Пройдите по короткой лестнице из 341\.3 в тамбур\./],
    ['p:111:341.2', 'p:111:341.3', /Из тамбура пройдите по короткой лестнице в 341\.3\./],
  ]) {
    const r = planJourney(index, [a, b]);
    assertRouteShape(index, r);
    const label = `${a}→${b}`;
    assert.equal(r.status, 'ok', label);
    assert.ok(allWalk(r) && r.steps.every((s) => s.level === 9103), `${label}: только walk 9103`);
    assert.match(routeText(r), re, `${label}: направленный текст лестницы`);
    const other = re.source.includes('Из тамбура') ? /Пройдите по короткой лестнице из 341\.3/ : /Из тамбура пройдите/;
    assert.doesNotMatch(routeText(r), other, `${label}: без обратного текста`);
    assert.doesNotMatch(routeText(r), /коридор/i, `${label}: без «выйдите в коридор»`);
    assert.doesNotMatch(routeText(r), /аудитори[яию]\s+341\.3/u, `${label}: без чужого заголовка выхода`);
  }

  // 341.1 ↔ 341.2 по тамбуру и 327.1 ↔ 341.1: ступеней нет; 341 ↔ 341.3 тоже без ступеней.
  for (const [a, b] of [
    ['p:111:341.1', 'p:111:341.2'], ['p:111:341.2', 'p:111:341.1'],
    ['p:111:327.1', 'p:111:341.1'], ['p:111:341.1', 'p:111:327.1'],
    ['p:111:327.1', 'p:111:341.2'], ['p:111:341.2', 'p:111:327.1'],
    ['p:111:341', 'p:111:341.3'], ['p:111:341.3', 'p:111:341'],
    ['s:111:V', 'p:111:341'], ['p:111:341', 's:111:V'],
  ]) {
    const r = planJourney(index, [a, b]);
    assertRouteShape(index, r);
    const label = `${a}→${b}`;
    assert.equal(r.status, 'ok', label);
    assert.ok(allWalk(r) && r.steps.every((s) => s.level === 9103), `${label}: только walk 9103`);
    assert.doesNotMatch(routeText(r), /коротк|тамбур|ступен/iu, `${label}: без подсказки о коротких ступенях`);
  }
});

test('P12 341: через принудительный through 341.1 не появляется «В коридор выходить не нужно»', () => {
  const index = makePalaceFixture({ through3411: true });
  for (const [a, b, re] of [
    ['p:111:341.3', 'p:111:341.1', /Пройдите по короткой лестнице из 341\.3 в тамбур\./],
    ['p:111:341.1', 'p:111:341.3', /Из тамбура пройдите по короткой лестнице в 341\.3\./],
    ['p:111:341', 'p:111:341.1', /Пройдите по короткой лестнице из 341\.3 в тамбур\./],
  ]) {
    const r = planJourney(index, [a, b]);
    const label = `${a}→${b}`;
    assert.equal(r.status, 'ok', label);
    assert.ok(allWalk(r), label);
    assert.match(routeText(r), re, label);
    assert.doesNotMatch(routeText(r), /коридор/i, `${label}: без приписки про коридор`);
  }
});

test('P12 341: дверь-порог через doorPoint тоже даёт линию до порога 341.1', () => {
  const index = makePalaceFixture({ doorPoint: true });
  const r = planJourney(index, ['s:111:V', 'p:111:341.1']);
  assert.equal(r.status, 'ok');
  const last = r.steps[r.steps.length - 1];
  assert.equal(last.to, 'p:111:341.1');
  assert.deepEqual(last.points[last.points.length - 1], journeyPoint(index, { ...index.byId.get('p:111:341.1'), point: [812, 815] }).point);
  assert.match(routeText(r), /Пройдите по короткой лестнице из 341\.3 в тамбур\./);
});

test('P12 walk-текст: при повороте/важном перекрёстке остаётся только в своём шаге и не теряет точки', () => {
  const index = makePalaceFixture({ landingImportant: true });
  const fwd = planJourney(index, ['p:111:341.3', 'p:111:341.1']);
  assertRouteShape(index, fwd);
  assert.equal(fwd.status, 'ok');
  assert.ok(fwd.steps.length >= 2, `ожидается деление на важном перекрёстке, шагов: ${fwd.steps.length}`);
  assert.ok(allWalk(fwd) && fwd.steps.every((s) => s.level === 9103));
  const withHint = fwd.steps.filter((s) => /короткой лестнице/.test(stepText(s)));
  assert.equal(withHint.length, 1, 'текст лестницы ровно в одном шаге');
  assert.equal(withHint[0].title, STAIR_FWD);
  assert.ok(fwd.steps.some((s) => !/короткой лестнице|Из тамбура/.test(stepText(s))), 'соседний шаг без текста лестницы');
  const lastFwd = fwd.steps[fwd.steps.length - 1];
  assert.equal(lastFwd.to, 'p:111:341.1');
  assert.deepEqual(lastFwd.points[lastFwd.points.length - 1], journeyPoint(index, 'p:111:341.1').point);

  const rev = planJourney(index, ['p:111:341.1', 'p:111:341.3']);
  assertRouteShape(index, rev);
  assert.equal(rev.status, 'ok');
  const withBack = rev.steps.filter((s) => /Из тамбура пройдите/.test(stepText(s)));
  assert.equal(withBack.length, 1, 'обратный текст ровно в одном шаге');
  assert.equal(withBack[0].title, STAIR_BACK);
  assert.ok(rev.steps.some((s) => !/короткой лестнице|Из тамбура/.test(stepText(s))), 'соседний шаг без обратного текста');
  assert.deepEqual(rev.steps[rev.steps.length - 1].points.slice(-1), [journeyPoint(index, 'p:111:341.3').point]);

  // 341.1 ↔ 341.2 через тамбур при важной площадке тоже без лестницы, точки непрерывны.
  const hall = planJourney(index, ['p:111:341.1', 'p:111:341.2']);
  assertRouteShape(index, hall);
  assert.equal(hall.status, 'ok');
  assert.doesNotMatch(routeText(hall), /короткой лестниц|лестниц|тамбур/iu);
});

test('P12 walk-текст: шов между частями склейки сохраняет текст только на своём отрезке', () => {
  const atlas = {
    buildings: [{ id: 15, name: 'Дворец', block: 'A1 ГУК', levels: [{ id: 111, label: '3' }, { id: 112, label: '3' }] }],
  };
  const comps = {
    composites: [{
      id: 9103,
      floor: 3,
      label: '3 этаж · Дворец',
      parts: [
        { level: 111, role: 'palace', title: 'Дворец', scale: 1, offset: [0, 0], rotate: 0 },
        { level: 112, role: 'north', title: 'Северное крыло', scale: 1, offset: [0, 0], rotate: 0 },
      ],
    }],
  };
  const nodes = [
    roomNode('p:111:a', 111, '341.3', [10, 10], [15, 15]),
    junctionNode('j:111:a', 111, [20, 10]),
    junctionNode('j:112:b', 112, [20, 20]),
    roomNode('p:112:b', 112, '341.1', [30, 20], [35, 25]),
  ];
  const edges = [
    { a: 'p:111:a', b: 'j:111:a', kind: 'walk', text: STAIR_FWD, back: STAIR_BACK },
    { a: 'j:111:a', b: 'j:112:b', kind: 'seam' },
    { a: 'j:112:b', b: 'p:112:b', kind: 'walk' },
  ];
  const index = buildJourneyIndex([{ nodes, edges }], atlas, comps);
  assert.equal(index.defects.length, 0, JSON.stringify(index.defects.slice(0, 5)));

  const fwd = planJourney(index, ['p:111:a', 'p:112:b']);
  assertRouteShape(index, fwd);
  assert.equal(fwd.status, 'ok');
  assert.ok(fwd.steps.length >= 2, `шов должен делить walk на части, шагов: ${fwd.steps.length}`);
  assert.ok(fwd.steps.every((s) => s.kind === 'walk' && s.level === 9103));
  const fwdHint = fwd.steps.filter((s) => /короткой лестнице/.test(stepText(s)));
  assert.equal(fwdHint.length, 1, 'прямой текст только в одном шаге серии со швом');
  assert.equal(fwdHint[0].title, STAIR_FWD);
  assert.ok(fwd.steps.some((s) => !/короткой лестнице|Из тамбура/.test(stepText(s))), 'соседний шаг после шва без текста');
  assert.deepEqual(fwd.steps[fwd.steps.length - 1].points.slice(-1), [[30, 20]]);

  const rev = planJourney(index, ['p:112:b', 'p:111:a']);
  assertRouteShape(index, rev);
  assert.equal(rev.status, 'ok');
  assert.ok(rev.steps.length >= 2);
  const revHint = rev.steps.filter((s) => /Из тамбура пройдите/.test(stepText(s)));
  assert.equal(revHint.length, 1, 'обратный текст только в одном шаге серии со швом');
  assert.equal(revHint[0].title, STAIR_BACK);
  assert.ok(rev.steps.some((s) => !/короткой лестнице|Из тамбура/.test(stepText(s))), 'соседний шаг до шва без обратного текста');
  assert.deepEqual(rev.steps[rev.steps.length - 1].points.slice(-1), [[10, 10]]);
});

function makeMezzanineFixture({ opaqueMezz = false } = {}) {
  const atlas = {
    buildings: [{
      id: 15,
      name: 'Учебный корпус - Слободской дворец',
      block: 'A1 ГУК',
      levels: [
        { id: 62, label: '1', w: 4096, h: 1636 },
        { id: 64, label: '2', w: 4096, h: 1644 },
        { id: 111, label: '3', w: 4096, h: 1629 },
        { id: 113, label: opaqueMezz ? '2' : '2 антр', w: 4096, h: 1646 },
        { id: 115, label: opaqueMezz ? '3' : '3 антр', w: 4096, h: 1644 },
      ],
    }],
  };
  const nodes = [
    roomNode('p:62:r', 62, '101', [10, 0], [15, 5], { floor: '1' }),
    { id: 's:62:P', sheet: 62, floor: '1', point: [20, 0], kind: 'stairs', building: 15, label: 'Лестница P · 1 этаж' },
    { id: 's:64:P', sheet: 64, floor: '2', point: [20, 0], kind: 'stairs', building: 15, label: 'Лестница P · 2 этаж' },
    {
      id: 's:113:P', sheet: 113, floor: opaqueMezz ? '2' : '2 антр', point: [20, 0], kind: 'stairs', building: 15,
      label: 'Лестница P · антресоль 2 этажа',
    },
    roomNode('p:113:r', 113, '219а', [10, 10], [15, 15], { floor: opaqueMezz ? '2' : '2 антр' }),
    { id: 's:64:Q', sheet: 64, floor: '2', point: [40, 0], kind: 'stairs', building: 15, label: 'Лестница Q · 2 этаж' },
    { id: 's:111:Q', sheet: 111, floor: '3', point: [40, 0], kind: 'stairs', building: 15, label: 'Лестница Q · 3 этаж' },
    {
      id: 's:115:Q', sheet: 115, floor: opaqueMezz ? '3' : '3 антр', point: [40, 0], kind: 'stairs', building: 15,
      label: 'Лестница Q · антресоль 3 этажа',
    },
    roomNode('p:115:r', 115, '312а', [30, 10], [35, 15], { floor: opaqueMezz ? '3' : '3 антр' }),
  ];
  const edges = [
    { a: 'p:62:r', b: 's:62:P', kind: 'walk' },
    { a: 's:113:P', b: 'p:113:r', kind: 'walk' },
    { a: 's:62:P', b: 's:64:P', kind: 'stairs', text: 'Поднимитесь по лестнице P с 1 на 2 этаж.', back: 'Спуститесь по лестнице P с 2 на 1 этаж.' },
    {
      a: 's:64:P', b: 's:113:P', kind: 'stairs',
      text: 'Поднимитесь по лестнице P на антресоль 2 этажа.',
      back: 'Спуститесь по лестнице P с антресоли 2 этажа.',
    },
    { a: 's:64:Q', b: 's:111:Q', kind: 'stairs', text: 'Поднимитесь по лестнице Q на 3 этаж.', back: 'Спуститесь по лестнице Q на 2 этаж.' },
    {
      a: 's:111:Q', b: 's:115:Q', kind: 'stairs',
      text: 'Поднимитесь по лестнице Q на антресоль 3 этажа.',
      back: 'Спуститесь по лестнице Q с антресоли 3 этажа.',
    },
    { a: 's:115:Q', b: 'p:115:r', kind: 'walk' },
  ];
  return buildJourneyIndex([{ nodes, edges }], atlas, { composites: [] });
}

test('P12 антресоль: серия stairs с 113/115 сохраняет «на антресоль … этажа» и «с антресоли … этажа»', () => {
  for (const [opaque, label] of [[false, 'по метке листа'], [true, 'по явному тексту stairs']]) {
    const index = makeMezzanineFixture({ opaqueMezz: opaque });
    assert.equal(index.defects.length, 0, JSON.stringify(index.defects.slice(0, 5)));

    // 1 этаж → антресоль 2 этажа (62 → 64 → 113): серия сжата, антресоль не превращается в обычный этаж.
    const up2 = planJourney(index, ['p:62:r', 'p:113:r']);
    assertRouteShape(index, up2);
    assert.equal(up2.status, 'ok', `${label}: ${up2.message}`);
    assert.deepEqual(up2.steps.map((s) => s.kind), ['walk', 'stairs', 'walk'], label);
    const st2 = up2.steps[1];
    assert.equal(st2.title, 'Поднимитесь по лестнице P с 1 этажа на антресоль 2 этажа.', label);
    assert.equal(st2.from, 's:62:P');
    assert.equal(st2.to, 's:113:P');
    assert.equal(st2.level, 113);

    const down2 = planJourney(index, ['p:113:r', 'p:62:r']);
    assertRouteShape(index, down2);
    assert.equal(down2.status, 'ok', `${label}: ${down2.message}`);
    assert.deepEqual(down2.steps.map((s) => s.kind), ['walk', 'stairs', 'walk'], label);
    assert.equal(down2.steps[1].title, 'Спуститесь по лестнице P с антресоли 2 этажа на 1 этаж.', label);
    assert.equal(down2.steps[1].from, 's:113:P');
    assert.equal(down2.steps[1].to, 's:62:P');
    assert.equal(down2.steps[1].level, 62);

    // 2 этаж → антресоль 3 этажа (64 → 111 → 115): обратное направление тоже с антресолью.
    const up3 = planJourney(index, ['s:64:Q', 'p:115:r']);
    assertRouteShape(index, up3);
    assert.equal(up3.status, 'ok', `${label}: ${up3.message}`);
    const stairs3 = up3.steps.find((s) => s.kind === 'stairs');
    assert.ok(stairs3, label);
    assert.equal(stairs3.title, 'Поднимитесь по лестнице Q с 2 этажа на антресоль 3 этажа.', label);
    assert.equal(stairs3.from, 's:64:Q');
    assert.equal(stairs3.to, 's:115:Q');
    assert.equal(stairs3.level, 115);

    const down3 = planJourney(index, ['p:115:r', 's:64:Q']);
    assertRouteShape(index, down3);
    assert.equal(down3.status, 'ok', `${label}: ${down3.message}`);
    const stairs3b = down3.steps.find((s) => s.kind === 'stairs');
    assert.equal(stairs3b.title, 'Спуститесь по лестнице Q с антресоли 3 этажа на 2 этаж.', label);
    assert.equal(stairs3b.from, 's:115:Q');
    assert.equal(stairs3b.to, 's:64:Q');
    assert.equal(stairs3b.level, 64);
  }
});

test('P12 антресоль: антресоль внутри серии stairs не сжимается в обычный этаж', () => {
  const atlas = {
    buildings: [{
      id: 15,
      name: 'Дворец',
      block: 'A1 ГУК',
      levels: [{ id: 62, label: '1' }, { id: 113, label: '2 антр' }, { id: 111, label: '3' }],
    }],
  };
  const nodes = [
    { id: 's:62:R', sheet: 62, floor: '1', point: [0, 0], kind: 'stairs', label: 'Лестница R' },
    { id: 's:113:R', sheet: 113, floor: '2 антр', point: [0, 0], kind: 'stairs', label: 'Лестница R' },
    { id: 's:111:R', sheet: 111, floor: '3', point: [0, 0], kind: 'stairs', label: 'Лестница R' },
  ];
  const edges = [
    { a: 's:62:R', b: 's:113:R', kind: 'stairs', text: 'Поднимитесь по лестнице R на 2 этаж.', back: 'Спуститесь по лестнице R на 1 этаж.' },
    { a: 's:113:R', b: 's:111:R', kind: 'stairs', text: 'Поднимитесь по лестнице R на 3 этаж.', back: 'Спуститесь по лестнице R на 2 этаж.' },
  ];
  const index = buildJourneyIndex([{ nodes, edges }], atlas, { composites: [] });
  assert.equal(index.defects.length, 0, JSON.stringify(index.defects.slice(0, 5)));
  const up = planJourney(index, ['s:62:R', 's:111:R']);
  assertRouteShape(index, up);
  assert.equal(up.status, 'ok');
  assert.equal(up.steps.length, 1);
  assert.equal(up.steps[0].kind, 'stairs');
  assert.equal(up.steps[0].title, 'Поднимитесь по лестнице R с 1 этажа на антресоль 2 этажа и далее на 3 этаж.');
  const down = planJourney(index, ['s:111:R', 's:62:R']);
  assert.equal(down.status, 'ok');
  assert.equal(down.steps.length, 1);
  assert.equal(down.steps[0].title, 'Спуститесь по лестнице R с 3 этажа на антресоль 2 этажа и далее на 1 этаж.');
});

test('P12 антресоль: обычное сжатие серии stairs не изменилось', () => {
  const nodes = [
    { id: 's:41:left', sheet: 41, point: [10, 0], kind: 'stairs', label: 'Лестница P (левый блок)' },
    { id: 's:40:left', sheet: 40, point: [10, 0], kind: 'stairs', label: 'Лестница P (левый блок)' },
    { id: 's:39:left', sheet: 39, point: [10, 0], kind: 'stairs', label: 'Лестница P (левый блок)' },
    roomNode('p:41:r', 41, '401', [0, 0], [5, 5], { floor: '11' }),
    roomNode('p:39:r', 39, '301', [20, 0], [25, 5], { floor: '9' }),
  ];
  const atlas = {
    buildings: [{
      id: 15,
      name: 'Дворец',
      block: 'A1 ГУК',
      levels: [{ id: 41, label: '11' }, { id: 40, label: '10' }, { id: 39, label: '9' }],
    }],
  };
  const edges = [
    { a: 'p:41:r', b: 's:41:left', kind: 'walk' },
    { a: 's:39:left', b: 'p:39:r', kind: 'walk' },
    { a: 's:41:left', b: 's:40:left', kind: 'stairs', text: 'Спуститесь по лестнице P с 11 на 10 этаж.', back: 'Поднимитесь по лестнице P с 10 на 11 этаж.' },
    { a: 's:40:left', b: 's:39:left', kind: 'stairs', text: 'Спуститесь по лестнице P с 10 на 9 этаж.', back: 'Поднимитесь по лестнице P с 9 на 10 этаж.' },
  ];
  const index = buildJourneyIndex([{ nodes, edges }], atlas, { composites: [] });
  assert.equal(index.defects.length, 0, JSON.stringify(index.defects.slice(0, 5)));
  const down = planJourney(index, ['p:41:r', 'p:39:r']);
  assertRouteShape(index, down);
  assert.equal(down.status, 'ok');
  assert.equal(down.steps[1].title, 'Спуститесь по лестнице P с 11 на 9 этаж.');
  const up = planJourney(index, ['p:39:r', 'p:41:r']);
  assert.equal(up.status, 'ok');
  assert.equal(up.steps[1].title, 'Поднимитесь по лестнице P с 9 на 11 этаж.');
});

test('P12 сжатие stairs: «По лестнице … поднимитесь/спуститесь» — один глагол, один ориентир, верные этажи', () => {
  // Узлы без floor/меток листа: этажи и антресоль читаются из parseFloorPlaceRange по тексту рёбер.
  const nodes = [
    { id: 's:20:A', sheet: 20, point: [0, 0], kind: 'stairs', building: 15, label: 'Лестница А' },
    { id: 's:21:A', sheet: 21, point: [0, 0], kind: 'stairs', building: 15, label: 'Лестница А' },
    { id: 's:22:A', sheet: 22, point: [0, 0], kind: 'stairs', building: 15, label: 'Лестница А' },
  ];
  const edges = [
    {
      a: 's:20:A', b: 's:21:A', kind: 'stairs',
      text: 'По лестнице А у 201вю поднимитесь со 2 на 3 этаж',
      back: 'По лестнице А спуститесь с 3 на 2 этаж к 201вю',
    },
    {
      a: 's:21:A', b: 's:22:A', kind: 'stairs',
      text: 'Поднимитесь по лестнице А на 5 этаж.',
      back: 'По лестнице А спуститесь с 5 на 3 этаж к 201вю',
    },
  ];
  const index = buildJourneyIndex([{ nodes, edges }], { buildings: [] }, { composites: [] });
  assert.equal(index.defects.length, 0, JSON.stringify(index.defects.slice(0, 5)));

  const up = planJourney(index, ['s:20:A', 's:22:A']);
  assertRouteShape(index, up);
  assert.equal(up.status, 'ok');
  assert.equal(up.steps.length, 1);
  assert.equal(up.steps[0].kind, 'stairs');
  assert.equal(up.steps[0].title, 'По лестнице А у 201вю поднимитесь со 2 на 5 этаж.');
  assert.equal((up.steps[0].title.match(/поднимитесь/giu) || []).length, 1, 'ровно 1 глагол');
  assert.equal((up.steps[0].title.match(/201вю/gu) || []).length, 1, 'ровно 1 ориентир');
  assert.match(up.steps[0].title, /со 2 на 5 этаж/);

  const down = planJourney(index, ['s:22:A', 's:20:A']);
  assertRouteShape(index, down);
  assert.equal(down.status, 'ok');
  assert.equal(down.steps.length, 1);
  assert.equal(down.steps[0].title, 'По лестнице А спуститесь с 5 на 2 этаж.');
  assert.equal((down.steps[0].title.match(/спуститесь/giu) || []).length, 1, 'ровно 1 глагол (спуск)');
  assert.doesNotMatch(down.steps[0].title, /поднимитесь|201вю/iu, 'без лишнего глагола и промежуточной цели');
  assert.match(down.steps[0].title, /с 5 на 2 этаж/);

  // Антресоль и обычный «на N этаж» (кириллическое «на» без ASCII \\b).
  const mezzNodes = [
    { id: 's:62:P', sheet: 62, point: [0, 0], kind: 'stairs', building: 15, label: 'Лестница P' },
    { id: 's:64:P', sheet: 64, point: [0, 0], kind: 'stairs', building: 15, label: 'Лестница P' },
    { id: 's:113:P', sheet: 113, point: [0, 0], kind: 'stairs', building: 15, label: 'Лестница P' },
  ];
  const mezzEdges = [
    { a: 's:62:P', b: 's:64:P', kind: 'stairs', text: 'Поднимитесь по лестнице P с 1 на 2 этаж.', back: 'Спуститесь по лестнице P с 2 на 1 этаж.' },
    {
      a: 's:64:P', b: 's:113:P', kind: 'stairs',
      text: 'Поднимитесь по лестнице P на антресоль 2 этажа.',
      back: 'Спуститесь по лестнице P с антресоли 2 этажа.',
    },
  ];
  const mezzIndex = buildJourneyIndex([{ nodes: mezzNodes, edges: mezzEdges }], { buildings: [] }, { composites: [] });
  assert.equal(mezzIndex.defects.length, 0, JSON.stringify(mezzIndex.defects.slice(0, 5)));
  const upMezz = planJourney(mezzIndex, ['s:62:P', 's:113:P']);
  assert.equal(upMezz.status, 'ok');
  assert.equal(upMezz.steps[0].title, 'Поднимитесь по лестнице P с 1 этажа на антресоль 2 этажа.');
  const downMezz = planJourney(mezzIndex, ['s:113:P', 's:62:P']);
  assert.equal(downMezz.status, 'ok');
  assert.equal(downMezz.steps[0].title, 'Спуститесь по лестнице P с антресоли 2 этажа на 1 этаж.');

  // Старое проверенное сжатие «Поднимитесь … со 2 на 3» сохраняет прежнее «с 2 на 4».
  const oldNodes = [
    { id: 's:106:G', sheet: 106, point: [0, 0], kind: 'stairs', building: 15, label: 'Лестница Г' },
    { id: 's:104:G', sheet: 104, point: [0, 0], kind: 'stairs', building: 15, label: 'Лестница Г' },
    { id: 's:103:G', sheet: 103, point: [0, 0], kind: 'stairs', building: 15, label: 'Лестница Г' },
  ];
  const oldEdges = [
    { a: 's:106:G', b: 's:104:G', kind: 'stairs', text: 'Поднимитесь по лестнице Г со 2 на 3 этаж.', back: 'Спуститесь по лестнице Г с 3 на 2 этаж.' },
    { a: 's:104:G', b: 's:103:G', kind: 'stairs', text: 'Поднимитесь по лестнице Г с 3 на 4 этаж.', back: 'Спуститесь по лестнице Г с 4 на 3 этаж.' },
  ];
  const oldIndex = buildJourneyIndex([{ nodes: oldNodes, edges: oldEdges }], { buildings: [] }, { composites: [] });
  assert.equal(planJourney(oldIndex, ['s:106:G', 's:103:G']).steps[0].title, 'Поднимитесь по лестнице Г с 2 на 4 этаж.');
  assert.equal(planJourney(oldIndex, ['s:103:G', 's:106:G']).steps[0].title, 'Спуститесь по лестнице Г с 4 на 2 этаж.');
});

function makeExplicitTextFixture() {
  const r = (id, label, point, center) => ({
    id, sheet: 123, floor: '6', kind: 'room', label, center, point, building: 22, access: 'door', aliases: [],
  });
  const nodes = [
    r('p:123:606ю', '606ю', [0, 0], [5, 5]),
    r('p:123:604ю', '604ю', [10, 0], [15, 5]),
    { id: 's:123:corner', sheet: 123, floor: '6', kind: 'stairs', building: 22, point: [5, 10], label: 'Лестница Б у 606ю (6 этаж)' },
    r('p:118:100.1ю', '100.1ю', [20, 0], [25, 5]),
    { id: 's:118:end', sheet: 123, floor: '6', kind: 'stairs', building: 22, point: [20, 10], label: 'Лестница А у 100.1ю (1 этаж)' },
    r('p:67:249.6', '249.6', [30, 0], [35, 5]),
    { id: 's:67:249', sheet: 123, floor: '6', kind: 'stairs', building: 22, point: [30, 10], label: 'Малая лестница у 249.3 · 2 этаж' },
    r('p:123:101', '101', [40, 0], [45, 5]),
    { id: 'j:123:mid', sheet: 123, floor: '6', kind: 'junction', building: 22, point: [45, 0] },
    r('p:123:102', '102', [50, 0], [55, 5]),
  ];
  const edges = [
    {
      a: 'p:123:606ю', b: 'p:123:604ю', kind: 'walk',
      text: 'Пройдите по коротким ступеням к аудитории 604ю.',
      back: 'Пройдите по коротким ступеням от аудитории 604ю к 606ю.',
    },
    {
      a: 's:123:corner', b: 'p:123:604ю', kind: 'walk',
      text: 'Пройдите по коротким ступеням к аудитории 604ю.',
      back: 'Пройдите по коротким ступеням от аудитории 604ю к 606ю.',
    },
    {
      a: 's:118:end', b: 'p:118:100.1ю', kind: 'walk',
      text: 'Пройдите по коротким ступеням к залу 100ю.',
      back: 'Пройдите по коротким ступеням к лестнице А.',
    },
    {
      a: 's:67:249', b: 'p:67:249.6', kind: 'walk',
      text: 'На площадке поверните направо и пройдите три ступени к 249.3.',
      back: 'Пройдите три ступени у 249.3 и на площадке поверните налево.',
    },
    { a: 'p:123:101', b: 'j:123:mid', kind: 'walk', text: 'Первая команда', back: 'Обратно первая' },
    { a: 'j:123:mid', b: 'p:123:102', kind: 'walk', text: 'Вторая команда', back: 'Обратно вторая' },
  ];
  return buildJourneyIndex([{ nodes, edges }], { buildings: [] }, { composites: [] });
}

test('P12 walk-текст: связный шаг без повтора цели и оборванного «и …»', () => {
  const index = makeExplicitTextFixture();
  assert.equal(index.defects.length, 0, JSON.stringify(index.defects.slice(0, 5)));

  // 606ю → 604ю: цель уже названа в явном тексте — не повторяем её и не оставляем «и пройдите…» после точки.
  const direct = planJourney(index, ['p:123:606ю', 'p:123:604ю']);
  assertRouteShape(index, direct);
  assert.equal(direct.status, 'ok');
  assert.equal(direct.steps.length, 1);
  const dStep = direct.steps[0];
  assert.equal(dStep.title, 'Пройдите по коротким ступеням к аудитории 604ю.');
  assert.equal(dStep.detail, 'От «606ю».');
  assert.equal((stepText(dStep).match(/604ю/gu) || []).length, 1, 'цель 604ю названа один раз');
  assert.doesNotMatch(stepText(dStep), /\.\s*и\s+пройдите/iu);
  assert.doesNotMatch(dStep.detail, /^и\s/iu);
  assert.match(dStep.title, /[.!?…]$/);
  assert.match(dStep.detail, /^[А-ЯЁ]/u);

  const back = planJourney(index, ['p:123:604ю', 'p:123:606ю']);
  assert.equal(back.status, 'ok');
  const bStep = back.steps[0];
  assert.equal(bStep.title, 'Пройдите по коротким ступеням от аудитории 604ю к 606ю.');
  assert.equal((stepText(bStep).match(/606ю/gu) || []).length, 1, 'цель 606ю названа один раз');
  assert.doesNotMatch(stepText(bStep), /\.\s*и\s+пройдите/iu);
  assert.doesNotMatch(bStep.detail, /^и\s/iu);

  // 511ю→604ю (старт с лестницы): цель названа — повторный «Идите к аудитории 604ю» убран, ориентир сохранён.
  const fromStairs = planJourney(index, ['s:123:corner', 'p:123:604ю']);
  assertRouteShape(index, fromStairs);
  assert.equal(fromStairs.status, 'ok');
  const fStep = fromStairs.steps[0];
  assert.equal(fStep.title, 'Пройдите по коротким ступеням к аудитории 604ю.');
  assert.equal(fStep.detail, 'Ориентир: лестница Б у 606ю (6 этаж).');
  assert.equal((stepText(fStep).match(/604ю/gu) || []).length, 1, 'повтор приказа к 604ю убран');
  assert.doesNotMatch(stepText(fStep), /Идите к аудитории 604ю/iu);
  assert.match(stepText(fStep), /Ориентир: лестница Б у 606ю \(6 этаж\)\./);

  // 100ю ≠ 100.1ю: явный текст зовёт к 100ю, а цель шага — 100.1ю; цель сохранена отдельной фразой.
  const hall = planJourney(index, ['s:118:end', 'p:118:100.1ю']);
  assertRouteShape(index, hall);
  assert.equal(hall.status, 'ok');
  const hStep = hall.steps[0];
  assert.equal(hStep.title, 'Пройдите по коротким ступеням к залу 100ю.');
  assert.match(hStep.detail, /100\.1ю/, 'настоящая цель 100.1ю не потеряна');
  assert.doesNotMatch(hStep.detail, /^и\s/iu);
  assert.doesNotMatch(stepText(hStep), /\.\s*и\s+пройдите/iu);
  assert.match(stepText(hStep), /Ориентир: лестница А у 100\.1ю \(1 этаж\)\./);

  // 249.3 ≠ 249.6: текст зовёт к 249.3, цель — 249.6; цель и ориентир сохранены.
  const club = planJourney(index, ['s:67:249', 'p:67:249.6']);
  assertRouteShape(index, club);
  assert.equal(club.status, 'ok');
  const cStep = club.steps[0];
  assert.equal(cStep.title, 'На площадке поверните направо и пройдите три ступени к 249.3.');
  assert.match(cStep.detail, /249\.6/, 'настоящая цель 249.6 не потеряна');
  assert.doesNotMatch(stepText(cStep), /\.\s*и\s+пройдите/iu);
  assert.doesNotMatch(cStep.detail, /^и\s/iu);
  assert.match(cStep.detail, /Ориентир: малая лестница у 249\.3 · 2 этаж\./);

  // Несколько явных команд в одном шаге: между командами гарантированный разделитель.
  const multi = planJourney(index, ['p:123:101', 'p:123:102']);
  assertRouteShape(index, multi);
  assert.equal(multi.status, 'ok');
  assert.equal(multi.steps.length, 1);
  const mStep = multi.steps[0];
  assert.equal(mStep.title, 'Первая команда. Вторая команда.');
  assert.equal(mStep.detail, 'К аудитории 102.');
  assert.match(mStep.title, /[.!?…]$/);
  assert.match(mStep.detail, /^[А-ЯЁ]/u);
  const multiBack = planJourney(index, ['p:123:102', 'p:123:101']);
  assert.equal(multiBack.status, 'ok');
  assert.equal(multiBack.steps[0].title, 'Обратно вторая. Обратно первая.');
});

test('P12 walk-текст: 341.3↔341.1 сохраняет цель 341.1 и не повторяет 341.3 после точки', () => {
  const index = makePalaceFixture();
  const fwd = planJourney(index, ['p:111:341.3', 'p:111:341.1']);
  assert.equal(fwd.status, 'ok');
  const f = fwd.steps[0];
  assert.equal(f.title, STAIR_FWD);
  assert.match(f.detail, /341\.1/, 'цель 341.1 сохранена');
  assert.doesNotMatch(stepText(f), /\.\s*и\s+пройдите|коридор/iu);
  assert.doesNotMatch(f.detail, /^и\s/iu);
  assert.match(f.title, /[.!?…]$/);

  const rev = planJourney(index, ['p:111:341.1', 'p:111:341.3']);
  assert.equal(rev.status, 'ok');
  const b = rev.steps[0];
  assert.equal(b.title, STAIR_BACK);
  assert.equal((stepText(b).match(/341\.3/gu) || []).length, 1, 'цель 341.3 не повторяется приказом');
  assert.doesNotMatch(stepText(b), /\.\s*и\s+пройдите|коридор/iu);
  assert.match(b.detail, /^[А-ЯЁ]/u);
});
