// P9: лист 120 (южное крыло ГУК, 3 этаж, сборка 9103) по реальной сети public/network.
// Контракт (.studio/nav-ref/p9/120.md): 43 выбираемых назначения; маршруты от порога до порога —
// только обычный walk на 9103 без guide/gap и без транзита через комнаты; 320.1ю доступна
// только через 320ю (подсказка в деталях туда и обратно, 320ю ↔ 320.1ю без выхода в коридор);
// Столовая и Ж — понятные заголовки без «аудитория Столовая/Ж»; 345 на 120 не путать с 345э;
// 300а.2ю по-прежнему только этаж; 8 прежних l:22:* и poi:120:339ю — полноценные room с дверями.
// Запуск: node --test tests/journey-120.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildJourneyIndex, planJourney, searchJourney } from '../public/js/journey.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const NET = path.join(root, 'public', 'network');
const ORDER = ['guk', 'tower', 'ulk', 'street', 'other', 'access', 'palace', 'links', 'halls', 'extra', 'upper', 'rooms', 'letters'];
const chunks = [];
for (const name of ORDER) {
  chunks.push(JSON.parse(fs.readFileSync(path.join(NET, `${name}.json`), 'utf8')));
}
const atlas = JSON.parse(fs.readFileSync(path.join(root, 'public', 'atlas', 'index.json'), 'utf8'));
const composites = JSON.parse(fs.readFileSync(path.join(root, 'public', 'data', 'composites.json'), 'utf8'));
const index = buildJourneyIndex(chunks, atlas, composites);

const has = (id) => index.byId.has(id);
const byId = (id) => index.byId.get(id);

// 43 выбираемых назначения листа 120: 41 номер + обозначения Столовая и Ж.
const ROOMS = [
  ['l:22:300аю', '300аю'],
  ['p:120:300ю', '300ю'],
  ['p:120:302ю', '302ю'],
  ['p:120:304ю', '304ю'],
  ['l:22:306ю', '306ю'],
  ['p:120:308ю', '308ю'],
  ['p:120:310ю', '310ю'],
  ['p:120:312ю', '312ю'],
  ['p:120:316ю', '316ю'],
  ['p:120:cafe', 'Столовая'],
  ['p:120:301ю', '301ю'],
  ['p:120:303ю', '303ю'],
  ['p:120:303аю', '303аю'],
  ['p:120:305ю', '305ю'],
  ['p:120:307ю', '307ю'],
  ['l:22:309ю', '309ю'],
  ['p:120:311ю', '311ю'],
  ['p:120:wc', 'Ж'],
  ['p:120:313юа', '313юа'],
  ['p:120:313ю', '313ю'],
  ['p:120:315ю', '315ю'],
  ['p:120:317ю', '317ю'],
  ['p:120:319ю', '319ю'],
  ['p:120:321ю', '321ю'],
  ['p:120:323ю', '323ю'],
  ['p:120:318ю', '318ю'],
  ['p:120:320ю', '320ю'],
  ['p:120:320.1ю', '320.1ю'],
  ['p:120:328ю', '328ю'],
  ['p:120:330ю', '330ю'],
  ['l:22:330аю', '330юа'],
  ['p:120:336ю', '336ю'],
  ['p:120:325ю', '325ю'],
  ['p:120:325юв', '325юв'],
  ['p:120:327ю', '327ю'],
  ['l:22:329ю', '329ю'],
  ['l:22:331ю', '331ю'],
  ['l:22:333ю', '333ю'],
  ['l:22:335ю', '335ю'],
  ['p:120:337ю', '337ю'],
  ['poi:120:339ю', '339ю'],
  ['p:120:339аю', '339аю'],
  ['p:120:345', '345'],
];
const ROOM_IDS = ROOMS.map(([id]) => id);
const SCHEDULE_ROOM_IDS = [
  'l:22:300аю', 'l:22:306ю', 'l:22:309ю', 'l:22:329ю',
  'l:22:330аю', 'l:22:331ю', 'l:22:333ю', 'l:22:335ю',
];
const STAIRS = ['s:120:tip', 's:120:corner', 's:120:bar', 's:120:right'];
const FORBIDDEN_TEXT_RE = /лист\s*\d|шов\s|\b(?:j|p|s|l|e|b|poi|gate|yard):\S+|\(\s*-?\d+(?:[.,]\d+)?\s*[,;]\s*-?\d+(?:[.,]\d+)?\s*\)|undefined|NaN|\[object/iu;

const kindsOf = (r) => r.steps.map((s) => s.kind);
const routeNodeIds = (r) => r.steps.flatMap((s) => [s.from, s.to]);
const shownLabel = (n) => (typeof n.displayLabel === 'string' && n.displayLabel.trim()) || n.label;

function assertWalk9103(r, label) {
  assert.equal(r.status, 'ok', `${label}: ${r.message}`);
  assert.deepEqual(r.gateIds, [], `${label}: на внутреннем маршруте 120 не должно быть КПП`);
  assert.ok(r.steps.length > 0, `${label}: нет шагов`);
  for (const st of r.steps) {
    assert.equal(st.kind, 'walk', `${label}: шаг «${st.title}» имеет kind=${st.kind}, ожидается только walk (${kindsOf(r).join(',')})`);
    assert.equal(st.level, 9103, `${label}: шаг «${st.title}» на уровне ${st.level}, ожидается 9103`);
    assert.ok(typeof st.title === 'string' && st.title.trim(), `${label}: пустой title`);
    assert.ok(typeof st.detail === 'string' && st.detail.trim(), `${label}: пустой detail (${st.title})`);
    assert.doesNotMatch(`${st.title} ${st.detail}`, FORBIDDEN_TEXT_RE, `${label}: служебный текст в «${st.title} ${st.detail}»`);
    assert.ok(Array.isArray(st.points) && st.points.length >= 1, `${label}: нет точек шага`);
    for (const p of st.points) {
      assert.ok(Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]), `${label}: битая точка`);
    }
    assert.doesNotMatch(`${st.title} ${st.detail}`, /аудитори[яию]\s+(?:Столовая|Ж)\b/iu, `${label}: «аудитория Столовая/Ж»`);
  }
  for (let i = 1; i < r.steps.length; i++) {
    assert.equal(r.steps[i].from, r.steps[i - 1].to, `${label}: разрыв между шагами ${i - 1} и ${i}`);
  }
  assert.doesNotMatch(r.message, /не проверен|не полностью|частичн/i, `${label}: сообщение частичного маршрута «${r.message}»`);
}

test('120: индекс без дефектов; ровно 43 выбираемых room с дверью на листе 120; поиск без дублей', () => {
  assert.equal(index.defects.length, 0, JSON.stringify(index.defects.slice(0, 5)));
  const rooms120 = [...index.byId.values()].filter((n) => n.sheet === 120 && n.kind === 'room');
  assert.equal(rooms120.length, 43, `комнат на листе 120: ${rooms120.length}`);
  assert.deepEqual(rooms120.map((n) => n.id).sort(), [...ROOM_IDS].sort(), 'состав 43 назначений листа 120');

  for (const [id, label] of ROOMS) {
    const n = byId(id);
    assert.ok(n, `${id}: узел отсутствует`);
    assert.equal(n.kind, 'room', `${id}: kind=${n.kind}`);
    assert.equal(n.access, 'door', `${id}: access=${n.access}`);
    assert.equal(n.sheet, 120, `${id}: sheet=${n.sheet}`);
    assert.equal(n.building, 22, `${id}: building=${n.building}`);
    assert.equal(n.floor, 3, `${id}: floor=${n.floor}`);
    assert.equal(n.floorOnly, undefined, `${id}: комната не floorOnly`);
    assert.equal(n.label, label, `${id}: label «${n.label}» ≠ «${label}»`);
    assert.ok(Array.isArray(n.point) && n.point.length === 2 && n.point.every(Number.isFinite), `${id}: нет порога point`);
    assert.ok(Array.isArray(n.center) && n.center.length === 2 && n.center.every(Number.isFinite), `${id}: нет center`);
    assert.ok(Array.isArray(n.aliases), `${id}: aliases не массив`);
    const walkEdges = (index.adj.get(id) || []).filter((rec) => rec.kind === 'walk');
    assert.ok(walkEdges.length >= 1, `${id}: нет ни одного walk-ребра (двери)`);

    const res = searchJourney(index, label, 30);
    assert.ok(res.length >= 1, `поиск «${label}»: пусто`);
    assert.equal(res[0].id, id, `поиск «${label}»: первым должен быть ${id}, получено ${res.map((r) => r.id).join(', ')}`);
    assert.equal(shownLabel(res[0]), label, `поиск «${label}»: подпись «${shownLabel(res[0])}»`);
    const ids = res.map((r) => r.id);
    assert.equal(new Set(ids).size, ids.length, `поиск «${label}»: дубли id`);
    // Устаревший floorOnly-ориентир с тем же обозначением не должен дублировать комнату.
    for (const other of res) {
      if (other.id === id || other.floorOnly !== true) continue;
      const names = [other.label, other.displayLabel, ...(other.aliases || [])];
      assert.ok(!names.includes(label), `поиск «${label}»: дубль floorOnly ${other.id}`);
    }
  }
});

test('120: поиск — алиасы, 330юа/330аю, 345 на 120 ≠ 345э, 300а.2ю остаётся ориентиром этажа', () => {
  const firstId = (q) => {
    const res = searchJourney(index, q, 12);
    assert.ok(res.length >= 1, `поиск «${q}»: пусто`);
    return res[0].id;
  };
  const cases = [
    ['330юа', 'l:22:330аю'],
    ['330аю', 'l:22:330аю'],
    ['313аю', 'p:120:313юа'],
    ['325вю', 'p:120:325юв'],
    ['339юа', 'p:120:339аю'],
    ['читальный зал', 'p:120:345'],
    ['345 ГУК', 'p:120:345'],
    ['ГУК 345', 'p:120:345'],
    ['345ю', 'p:120:345'],
    ['столовая южного крыла', 'p:120:cafe'],
    ['женский туалет', 'p:120:wc'],
    ['санузел Ж', 'p:120:wc'],
    ['Студенческий совет', 'poi:120:339ю'],
    ['339ю', 'poi:120:339ю'],
    ['320.1 ГУК', 'p:120:320.1ю'],
    ['320.1ю', 'p:120:320.1ю'],
    ['320ю', 'p:120:320ю'],
  ];
  for (const [q, id] of cases) assert.equal(firstId(q), id, `поиск «${q}»`);

  // 330аю — вариант написания той же комнаты 330юа, не второе помещение.
  assert.equal(byId('l:22:330аю').label, '330юа', 'подпись комнаты — 330юа');
  assert.equal(shownLabel(byId('l:22:330аю')), '330юа', 'поисковая подпись — 330юа');
  const same330 = [...index.byId.values()].filter((n) => n.sheet === 120 && n.kind === 'room'
    && [n.label, n.displayLabel, ...(n.aliases || [])].some((v) => v === '330аю' || v === '330юа'));
  assert.deepEqual(same330.map((n) => n.id), ['l:22:330аю'], '330аю/330юа — одна комната');

  // 345: на листе 120 подпись строго «345»; 345э — отдельная комната корпуса 12.
  const r345 = searchJourney(index, '345', 12);
  assert.equal(r345[0].id, 'p:120:345', '«345» первым находит комнату листа 120');
  assert.equal(shownLabel(r345[0]), '345', 'подпись 345 строго «345»');
  const r345e = searchJourney(index, '345э', 12);
  assert.equal(r345e[0].id, 'p:55:345', '«345э» находит комнату корпуса Э');
  assert.equal(shownLabel(r345e[0]), '345э', 'подпись 345э');
  assert.ok(!r345e.some((n) => n.id === 'p:120:345'), '«345э» не находит 345 листа 120');

  // 300а.2ю на плане 120 отсутствует — остаётся floorOnly-ориентиром этажа (не комната).
  const fl = byId('l:22:300а.2ю');
  assert.ok(fl, 'l:22:300а.2ю отсутствует');
  assert.equal(fl.floorOnly, true, '300а.2ю остаётся floorOnly');
  assert.equal(fl.sheet, 0, '300а.2ю — ориентир этажа (sheet 0)');
  assert.equal(firstId('300а.2ю'), 'l:22:300а.2ю');
  assert.ok(![...index.byId.values()].some((n) => n.sheet === 120 && n.kind === 'room'
    && [n.label, n.displayLabel, ...(n.aliases || [])].some((v) => v === '300а.2ю')),
  'на листе 120 нет комнаты 300а.2ю');
});

test('120: все внутренние пары (43 комнаты + 4 лестницы) — status ok, только обычный walk 9103', () => {
  const nodes = [...ROOM_IDS, ...STAIRS];
  for (const id of nodes) assert.ok(has(id), `нет узла ${id}`);
  let pairs = 0;
  for (const a of nodes) {
    for (const b of nodes) {
      if (a === b) continue;
      const r = planJourney(index, [a, b]);
      assertWalk9103(r, `${a}→${b}`);
      assert.equal(r.steps[0].from, a, `${a}→${b}: старт шага`);
      assert.equal(r.steps[r.steps.length - 1].to, b, `${a}→${b}: финиш шага`);
      // Комнаты — только начало и конец маршрута, не транзит.
      for (const nid of new Set(routeNodeIds(r))) {
        const n = byId(nid);
        if (n && n.kind === 'room') assert.ok(nid === a || nid === b, `${a}→${b}: транзит через комнату ${nid}`);
      }
      pairs++;
    }
  }
  assert.equal(pairs, nodes.length * (nodes.length - 1), 'проверены все упорядоченные внутренние пары');
});

test('120: 320.1ю — только через 320ю; подсказка в деталях туда и обратно; 320ю↔320.1ю без выхода в коридор', () => {
  const X = 'p:120:320.1ю';
  const Y = 'p:120:320ю';
  const others = ['s:120:tip', 's:120:bar', 'p:120:300ю', 'p:120:319ю', 'p:120:321ю', 'p:120:cafe'];
  for (const a of others) {
    const fwd = planJourney(index, [a, X]);
    assertWalk9103(fwd, `${a}→320.1ю`);
    const last = fwd.steps[fwd.steps.length - 1];
    assert.equal(last.to, X, `${a}→320.1ю: последний шаг к 320.1ю`);
    if (a.startsWith('s:')) assert.equal(last.title, 'Идите к аудитории 320.1ю', `${a}→320.1ю: обычный заголовок`);
    assert.match(last.detail, /Вход в 320\.1ю — через 320ю\./, `${a}→320.1ю: деталь входа «${last.detail}»`);
    assert.doesNotMatch(last.detail, /В коридор выходить не нужно/, `${a}→320.1ю: обычный путь не про внутреннюю дверь`);
    assert.ok(!routeNodeIds(fwd).includes(Y), `${a}→320.1ю: 320ю не должна быть транзитной комнатой графа`);

    const rev = planJourney(index, [X, a]);
    assertWalk9103(rev, `320.1ю→${a}`);
    const first = rev.steps[0];
    assert.equal(first.from, X, `320.1ю→${a}: первый шаг от 320.1ю`);
    assert.equal(first.title, 'Выйдите из «320.1ю»', `320.1ю→${a}: обычный заголовок выхода`);
    assert.match(first.detail, /Выход из 320\.1ю — через 320ю\./, `320.1ю→${a}: деталь выхода «${first.detail}»`);
    assert.doesNotMatch(first.detail, /В коридор выходить не нужно/, `320.1ю→${a}: обычный путь не про внутреннюю дверь`);
    assert.ok(!routeNodeIds(rev).includes(Y), `320.1ю→${a}: 320ю не должна быть транзитной комнатой графа`);
  }

  // 320ю ↔ 320.1ю: внутренний переход, а не выход в коридор и обратно.
  // Координаты 9103 → лист 120: x=(X−460)/1.64, y=(Y−6471.42)/1.64; ось коридора y≈3041, порог 320ю y=3110.
  const sheet120Y = (pt) => (pt[1] - 6471.42) / 1.64;
  const fwd = planJourney(index, [Y, X]);
  assertWalk9103(fwd, '320ю→320.1ю');
  assert.equal(fwd.steps.length, 1, '320ю→320.1ю: один прямой шаг к внутренней двери');
  assert.equal(fwd.steps[0].from, Y, '320ю→320.1ю: старт 320ю');
  assert.equal(fwd.steps[0].to, X, '320ю→320.1ю: финиш 320.1ю');
  assert.equal(fwd.steps[0].title, 'Пройдите к внутренней двери 320.1ю', '320ю→320.1ю: заголовок внутренней двери');
  assert.equal(fwd.steps[0].detail, 'Вход в 320.1ю — через 320ю. В коридор выходить не нужно.',
    '320ю→320.1ю: деталь входа без выхода в коридор');
  const ptsFwd = fwd.steps.flatMap((s) => s.points);
  assert.ok(ptsFwd.length >= 2 && ptsFwd.length <= 6, `320ю→320.1ю: лишние точки маршрута (${ptsFwd.length})`);
  for (const p of ptsFwd) {
    assert.ok(sheet120Y(p) >= 3108, `320ю→320.1ю: маршрут выходит в коридор (y=${sheet120Y(p).toFixed(1)} < 3108)`);
  }

  const rev = planJourney(index, [X, Y]);
  assertWalk9103(rev, '320.1ю→320ю');
  assert.equal(rev.steps.length, 1, '320.1ю→320ю: один прямой шаг выхода');
  assert.equal(rev.steps[0].from, X, '320.1ю→320ю: старт 320.1ю');
  assert.equal(rev.steps[0].to, Y, '320.1ю→320ю: финиш 320ю');
  assert.equal(rev.steps[0].title, 'Выйдите в 320ю', '320.1ю→320ю: заголовок выхода в 320ю');
  assert.equal(rev.steps[0].detail, 'Выход из 320.1ю — через 320ю. В коридор выходить не нужно.',
    '320.1ю→320ю: деталь выхода без выхода в коридор');
  const ptsRev = rev.steps.flatMap((s) => s.points);
  assert.ok(ptsRev.length >= 2 && ptsRev.length <= 6, `320.1ю→320ю: лишние точки маршрута (${ptsRev.length})`);
  for (const p of ptsRev) {
    assert.ok(sheet120Y(p) >= 3108, `320.1ю→320ю: маршрут выходит в коридор (y=${sheet120Y(p).toFixed(1)} < 3108)`);
  }
});

test('120: Столовая и Ж — понятные заголовки шагов без «аудитория Столовая/Ж»', () => {
  for (const [roomId, targetTitle, exitTitle, approachRe] of [
    ['p:120:cafe', 'Идите к столовой', 'Выйдите из столовой', /к столовой/],
    ['p:120:wc', 'Идите к женскому санузлу', 'Выйдите из женского санузла', /к женскому санузлу/],
  ]) {
    for (const from of ['s:120:tip', 's:120:bar']) {
      const toRoom = planJourney(index, [from, roomId]);
      assertWalk9103(toRoom, `${from}→${roomId}`);
      const last = toRoom.steps[toRoom.steps.length - 1];
      assert.equal(last.to, roomId);
      assert.equal(last.title, targetTitle, `${from}→${roomId}: заголовок`);
      assert.doesNotMatch(`${last.title} ${last.detail}`, /аудитори/iu, `${from}→${roomId}: «аудитория»`);
      assert.doesNotMatch(`${last.title} ${last.detail}`, /«(?:Столовая|Ж)»/u, `${from}→${roomId}: лишние кавычки`);

      const fromRoom = planJourney(index, [roomId, from]);
      assertWalk9103(fromRoom, `${roomId}→${from}`);
      const first = fromRoom.steps[0];
      assert.equal(first.from, roomId);
      assert.equal(first.title, exitTitle, `${roomId}→${from}: заголовок`);
      assert.doesNotMatch(`${first.title} ${first.detail}`, /аудитори/iu, `${roomId}→${from}: «аудитория»`);
      assert.doesNotMatch(`${first.title} ${first.detail}`, /«(?:Столовая|Ж)»/u, `${roomId}→${from}: лишние кавычки`);
    }
    // Из соседней комнаты: одна комната → другая, в детали — нормальный подход без ««Столовая»/«Ж»».
    const fromRoom = planJourney(index, ['p:120:311ю', roomId]);
    assertWalk9103(fromRoom, `311ю→${roomId}`);
    const step = fromRoom.steps[fromRoom.steps.length - 1];
    assert.equal(step.to, roomId);
    assert.match(`${step.title} ${step.detail}`, approachRe, `311ю→${roomId}: подход «${step.title} ${step.detail}»`);
    assert.doesNotMatch(`${step.title} ${step.detail}`, /«(?:Столовая|Ж)»|аудитори[яию]\s+(?:Столовая|Ж)/iu, `311ю→${roomId}: формулировка`);
  }
});

test('120: 312ю — «через тамбур» при входе/выходе; 345 — «читальный зал» только для p:120:345', () => {
  const R312 = 'p:120:312ю';
  for (const from of ['s:120:tip', 's:120:bar', 'p:120:311ю', 'p:120:313ю']) {
    const fwd = planJourney(index, [from, R312]);
    assertWalk9103(fwd, `${from}→312ю`);
    const last = fwd.steps[fwd.steps.length - 1];
    assert.equal(last.to, R312, `${from}→312ю: последний шаг входит в 312ю`);
    assert.match(last.detail, /Вход в 312ю — через тамбур\./, `${from}→312ю: деталь входа «${last.detail}»`);
    for (const st of fwd.steps.slice(0, -1)) {
      assert.doesNotMatch(`${st.title} ${st.detail}`, /тамбур/iu, `${from}→312ю: тамбур только у фактического входа в 312ю`);
    }
    assert.ok(!last.title.includes('аудитория 312ю'));

    const rev = planJourney(index, [R312, from]);
    assertWalk9103(rev, `312ю→${from}`);
    const first = rev.steps[0];
    assert.equal(first.from, R312, `312ю→${from}: первый шаг выходит из 312ю`);
    assert.match(first.detail, /Выход из 312ю — через тамбур\./, `312ю→${from}: деталь выхода «${first.detail}»`);
    for (const st of rev.steps.slice(1)) {
      assert.doesNotMatch(`${st.title} ${st.detail}`, /тамбур/iu, `312ю→${from}: тамбур только у фактического выхода из 312ю`);
    }
  }
  // Транзит мимо 312ю (соседние комнаты) не получает подсказку о тамбуре.
  for (const [a, b] of [['p:120:311ю', 'p:120:313ю'], ['p:120:311ю', 'p:120:316ю']]) {
    const r = planJourney(index, [a, b]);
    assertWalk9103(r, `${a}→${b}`);
    for (const st of r.steps) assert.doesNotMatch(`${st.title} ${st.detail}`, /тамбур/iu, `${a}→${b}: без подсказки о тамбуре`);
  }

  // 345 на 120: «Идите к читальному залу 345», без «аудитории 345».
  for (const from of ['s:120:tip', 's:120:right', 's:120:bar']) {
    const to345 = planJourney(index, [from, 'p:120:345']);
    assertWalk9103(to345, `${from}→345`);
    const last = to345.steps[to345.steps.length - 1];
    assert.equal(last.to, 'p:120:345');
    assert.equal(last.title, 'Идите к читальному залу 345', `${from}→345: заголовок читального зала`);
    assert.doesNotMatch(`${last.title} ${last.detail}`, /аудитори/iu, `${from}→345: без «аудитории»`);
    const rev = planJourney(index, ['p:120:345', from]);
    assertWalk9103(rev, `345→${from}`);
    for (const st of rev.steps) assert.doesNotMatch(st.title, /аудитории 345|читальному залу/iu, 'выход из 345 без цели-аудитории');
  }
  // 345э — отдельная комната корпуса 12, заголовок читального зала к ней не относится.
  assert.equal(shownLabel(byId('p:55:345')), '345э', '345э — отдельная подпись');
  assert.notEqual(byId('p:55:345').id, byId('p:120:345').id, '345 и 345э — разные комнаты');
  assert.ok(![...index.byId.values()].some((n) => n.id !== 'p:120:345' && n.label === '345'
    && [n.displayLabel, ...(n.aliases || [])].some((v) => v === 'читальный зал')), 'читальный зал не приписан другой 345');
});

test('120: 300а.2ю — только этаж (partial без линии к двери); 8 l:22:* и poi:120:339ю — room с дверями', () => {
  const FL = 'l:22:300а.2ю';
  assert.ok(has(FL), `${FL} отсутствует`);
  for (const [a, b] of [['p:120:311ю', FL], [FL, 'p:120:311ю']]) {
    const r = planJourney(index, [a, b]);
    assert.equal(r.status, 'partial', `${a}→${b}: 300а.2ю — только ориентир этажа (${r.message})`);
    assert.ok(!r.steps.some((s) => s.from === FL || s.to === FL), `${a}→${b}: фиктивная точка floorOnly`);
    assert.ok(!r.steps.some((s) => s.kind === 'gap' || s.kind === 'gate' || s.kind === 'street'), `${a}→${b}: gap/улица/КПП`);
    assert.ok(r.steps.length > 0 && r.steps.every((s) => s.kind === 'walk' && s.level === 9103), `${a}→${b}: walk 9103 до узла этажа`);
    assert.match(r.message, /Третий этаж южного крыла, дальше номер уточните на месте/);
    assert.match(r.message, /не к аудитории/);
  }
  const toFl = planJourney(index, ['s:120:right', FL]);
  assert.equal(toFl.status, 'partial', 's:120:right → 300а.2ю: partial');
  assert.deepEqual(toFl.steps, [], 's:120:right → 300а.2ю: без фиктивной линии к аудитории');

  // 8 прежних id расписания и прежний poi:120:339ю — полноценные room с дверью и полным walk 9103.
  for (const id of [...SCHEDULE_ROOM_IDS, 'poi:120:339ю']) {
    const n = byId(id);
    assert.ok(n, `${id} отсутствует`);
    assert.equal(n.kind, 'room', `${id}: kind=${n.kind}`);
    assert.equal(n.access, 'door', `${id}: access=${n.access}`);
    assert.equal(n.sheet, 120, `${id}: sheet=${n.sheet}`);
    assert.notEqual(n.floorOnly, true, `${id}: не floorOnly`);
    assert.ok((index.adj.get(id) || []).some((rec) => rec.kind === 'walk'), `${id}: нет walk-ребра двери`);
    for (const from of ['s:120:tip', 'p:120:311ю']) {
      for (const [a, b] of [[from, id], [id, from]]) {
        const r = planJourney(index, [a, b]);
        assertWalk9103(r, `${a}→${b}`);
        assert.equal(r.steps[0].from, a, `${a}→${b}: старт`);
        assert.equal(r.steps[r.steps.length - 1].to, b, `${a}→${b}: финиш`);
      }
    }
  }
});
