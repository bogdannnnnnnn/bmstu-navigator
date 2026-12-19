// Целевые проверки входов УЛК (e:89:west / e:89:main) и формулировок переходов 9102.
// Реальные данные public/network/*.json + локальная фикстура поиска без внешних зависимостей.
// Запуск: node --test navigator/tests/ulk-entrances.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildJourneyIndex, searchJourney, planJourney, journeyPoint } from '../public/js/journey.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const NET = path.join(root, 'public', 'network');
const ORDER = ['guk', 'tower', 'ulk', 'street', 'other', 'access', 'palace', 'links', 'halls', 'extra', 'upper', 'rooms', 'letters'];
const loadJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const chunks = ORDER.map((name) => loadJson(path.join(NET, `${name}.json`)));
const atlas = loadJson(path.join(root, 'public', 'atlas', 'index.json'));
const composites = loadJson(path.join(root, 'public', 'data', 'composites.json'));
const index = buildJourneyIndex(chunks, atlas, composites);

const WEST = 'e:89:west';
const MAIN = 'e:89:main';
const STREET_WEST = 'b:20';
const STREET_MAIN = 'j:0:0205';
const ROOMS = ['p:97:822л', 'p:99:1015л'];

const searchIds = (q, limit = 12) => searchJourney(index, q, limit).map((n) => n.id);
const nodePoint = (id) => journeyPoint(index, index.byId.get(id)).point;
const routeIds = (r) => [...new Set(r.steps.flatMap((s) => [s.from, s.to]))];
const stepPairs = (r) => r.steps.map((s) => [s.from, s.to]);
const flatPoints = (steps) => steps.flatMap((s) => s.points).filter((p, i, arr) => i === 0 || Math.hypot(p[0] - arr[i - 1][0], p[1] - arr[i - 1][1]) > 0.01);
const close = (a, b, eps = 0.01) => !!a && !!b && Math.hypot(a[0] - b[0], a[1] - b[1]) <= eps;

test('УЛК: данные входов и индексация без дефектов', () => {
  assert.deepEqual(index.defects, []);
  for (const id of [WEST, MAIN]) {
    const n = index.byId.get(id);
    assert.ok(n, id);
    assert.equal(n.sheet, 89);
    assert.equal(n.kind, 'entrance');
    assert.equal(Number(n.building), 20);
    assert.equal(n.entranceSelectable, true);
    assert.notEqual(n.gate, true);
  }
  assert.equal(index.byId.get(WEST).label, 'УЛК · Госпитальный переулок');
  assert.equal(index.byId.get(MAIN).label, 'УЛК · Рубцовская набережная');
  assert.ok(index.selectableEntranceIds.has(WEST) && index.selectableEntranceIds.has(MAIN));
  assert.ok(index.selectableBuildingSids.has(20));
});

test('УЛК: поиск только отмеченных входов по естественным запросам', () => {
  for (const q of ['вход УЛК', 'УЛК вход', 'Вход УЛК']) {
    const ids = searchIds(q, 12);
    assert.ok(ids.includes(WEST), `${q}: нет западного входа (${ids.join(', ')})`);
    assert.ok(ids.includes(MAIN), `${q}: нет главного входа (${ids.join(', ')})`);
    assert.ok(ids.every((id) => id === WEST || id === MAIN), `${q}: лишние результаты ${ids.join(', ')}`);
  }
  for (const q of ['Рубцовская', 'набережная УЛК', 'УЛК набережная', 'УЛК · Рубцовская набережная', 'УЛК Рубцовская набережная']) {
    assert.equal(searchIds(q)[0], MAIN, q);
  }
  for (const q of ['Госпитальный', 'Госпитальный переулок', 'УЛК Госпитальный', 'Королёв', 'УЛК · Госпитальный переулок', 'УЛК Госпитальный переулок']) {
    assert.equal(searchIds(q)[0], WEST, q);
  }
  // На «УЛК» первый — корпус b:20; отмеченные входы также доступны в выдаче.
  const ulk = searchIds('УЛК', 12);
  assert.equal(ulk[0], 'b:20');
  assert.ok(ulk.includes(WEST) && ulk.includes(MAIN), ulk.join(', '));

  // Обычные номера и КПП ГУК без регрессий.
  assert.equal(searchIds('1015л')[0], 'p:99:1015л');
  assert.equal(searchIds('822л')[0], 'p:97:822л');
  assert.equal(searchIds('1015')[0], 'p:84:1015');
  assert.equal(searchIds('420')[0], 'p:103:420');
  assert.equal(searchIds('УЛК 822л')[0], 'p:97:822л');
  assert.equal(searchIds('ГУК 420')[0], 'p:103:420');
  assert.deepEqual(searchIds('проходная', 12).sort(), ['gate:1', 'gate:2', 'gate:portal']);
  assert.equal(searchIds('проходная 1', 3)[0], 'gate:1');
  assert.equal(searchIds('КПП 1')[0], 'gate:1');

  // Другие entrance без флага entranceSelectable не доступны поиском.
  for (const node of index.byId.values()) {
    if (node.kind !== 'entrance' || node.id === WEST || node.id === MAIN) continue;
    const queries = [node.label, ...(Array.isArray(node.aliases) ? node.aliases : [])].filter((x) => typeof x === 'string' && x.trim());
    for (const q of queries) {
      assert.ok(!searchIds(q, 20).includes(node.id), `неотмеченный вход ${node.id} найден по «${q}»`);
    }
  }
});

test('УЛК: поиск по естественным запросам работает и без готовых алиасов (фикстура)', () => {
  const fixture = buildJourneyIndex([{
    nodes: [
      { id: 'b:20', sheet: 0, point: [0, 0], kind: 'building', building: 20, label: 'УЛК', aliases: ['Учебно-лабораторный корпус'] },
      { id: WEST, sheet: 89, point: [10, 10], kind: 'entrance', building: 20, label: 'УЛК · Госпитальный переулок', entranceSelectable: true },
      { id: MAIN, sheet: 89, point: [90, 10], kind: 'entrance', building: 20, label: 'УЛК · Рубцовская набережная', entranceSelectable: true },
      { id: 'e:89:hidden', sheet: 89, point: [50, 10], kind: 'entrance', building: 20, label: 'УЛК · служебный вход' },
      { id: 'e:89:gated', sheet: 89, point: [60, 10], kind: 'entrance', building: 20, label: 'УЛК · вход с КПП', entranceSelectable: true, gate: true },
    ],
    edges: [],
  }], {
    buildings: [{ id: 20, name: 'Учебно-лабораторный корпус (УЛК)', block: 'E1 УЛК', levels: [{ id: 89, label: '1', w: 200, h: 100 }] }],
  }, { composites: [] });
  const ids = (q, limit = 12) => searchJourney(fixture, q, limit).map((n) => n.id);

  for (const q of ['вход УЛК', 'УЛК вход']) {
    const r = ids(q);
    assert.ok(r.includes(WEST) && r.includes(MAIN), q);
    assert.ok(!r.includes('e:89:hidden') && !r.includes('e:89:gated'), q);
  }
  assert.equal(ids('Набережная')[0], MAIN);
  assert.equal(ids('набережная УЛК')[0], MAIN);
  assert.equal(ids('УЛК набережная')[0], MAIN);
  assert.equal(ids('Рубцовская')[0], MAIN);
  assert.equal(ids('Госпитальный')[0], WEST);
  assert.equal(ids('Госпитальный переулок')[0], WEST);
  assert.equal(ids('УЛК Госпитальный')[0], WEST);
  assert.equal(ids('Королёв')[0], WEST);
  assert.equal(ids('УЛК · Госпитальный переулок')[0], WEST);
  assert.equal(ids('УЛК · Рубцовская набережная')[0], MAIN);
  const ulk = ids('УЛК');
  assert.equal(ulk[0], 'b:20');
  assert.ok(ulk.includes(WEST) && ulk.includes(MAIN), ulk.join(', '));
  assert.ok(!ulk.includes('e:89:hidden') && !ulk.includes('e:89:gated'), ulk.join(', '));
  assert.ok(!ids('служебный вход').includes('e:89:hidden'));
});

test('УЛК: с обоих входов прямо внутрь к 822л и 1015л и обратно (preferLift 0/1)', () => {
  for (const entrance of [WEST, MAIN]) {
    for (const room of ROOMS) {
      for (const pair of [[entrance, room], [room, entrance]]) {
        for (const preferLift of [false, true]) {
          const r = planJourney(index, pair, { preferLift });
          const label = `${pair[0]}→${pair[1]} preferLift=${preferLift}`;
          assert.equal(r.status, 'ok', `${label}: ${r.message}`);
          assert.deepEqual(r.gateIds, [], label);
          assert.ok(r.steps.every((s) => s.kind === 'walk' || s.kind === 'lift'), `${label}: ${r.steps.map((s) => s.kind).join(',')}`);
          assert.ok(!r.steps.some((s) => s.level === 0 || ['guide', 'street', 'exit', 'gap'].includes(s.kind)), `${label}: выход на улицу/разрыв`);
          const walk89 = r.steps.filter((s) => s.kind === 'walk' && s.level === 89);
          const pts = flatPoints(walk89);
          const entranceAtStart = pair[0] === entrance;
          const entrancePt = entranceAtStart ? pts[0] : pts[pts.length - 1];
          assert.ok(close(entrancePt, nodePoint(entrance)), `${label}: линия входа не у порога входа`);
          assert.equal(r.steps[0].from, pair[0], label);
          assert.equal(r.steps[r.steps.length - 1].to, pair[1], label);
          assert.ok(r.steps.some((s) => s.kind === 'lift'), `${label}: нет вертикали на лифте`);
        }
      }
    }
  }
});

test('УЛК: west↔main — только линия внутри, без улицы и guide', () => {
  for (const pair of [[WEST, MAIN], [MAIN, WEST]]) {
    for (const preferLift of [false, true]) {
      const r = planJourney(index, pair, { preferLift });
      const label = `${pair[0]}→${pair[1]}`;
      assert.equal(r.status, 'ok', `${label}: ${r.message}`);
      assert.deepEqual(r.gateIds, [], label);
      assert.ok(r.steps.length >= 1, label);
      assert.ok(r.steps.every((s) => s.kind === 'walk' && s.level === 89), `${label}: ${r.steps.map((s) => `${s.kind}@${s.level}`).join(',')}`);
      assert.ok(!routeIds(r).some((id) => id === 'b:20' || id === STREET_MAIN), label);
      const pts = flatPoints(r.steps);
      assert.ok(close(pts[0], nodePoint(pair[0])), `${label}: старт не у входа`);
      assert.ok(close(pts[pts.length - 1], nodePoint(pair[1])), `${label}: финиш не у входа`);
    }
  }
});

test('УЛК: b:20↔j:0:0205 и соседние уличные пары — по улице без транзита сквозь УЛК', () => {
  for (const pair of [[STREET_WEST, STREET_MAIN], [STREET_MAIN, STREET_WEST], ['b:19', STREET_MAIN], [STREET_MAIN, 'b:19']]) {
    const r = planJourney(index, pair);
    const label = `${pair[0]}→${pair[1]}`;
    assert.equal(r.status, 'ok', `${label}: ${r.message}`);
    assert.deepEqual(r.gateIds, [], label);
    assert.ok(r.steps.length === 1 && r.steps[0].kind === 'street' && r.steps[0].level === 0, `${label}: ${r.steps.map((s) => s.kind).join(',')}`);
    assert.equal(r.steps[0].from, pair[0], label);
    assert.equal(r.steps[0].to, pair[1], label);
    const used = routeIds(r);
    assert.ok(!used.some((id) => id.startsWith('e:89:') || index.selectableInteriorIds.has(id)), `${label}: транзит через УЛК`);
  }
});

test('УЛК: явный вход с улицы встречает со своей стороны (b:20 для west, j:0:0205 для main)', () => {
  const cases = [
    { entrance: WEST, street: STREET_WEST, otherStreet: STREET_MAIN },
    { entrance: MAIN, street: STREET_MAIN, otherStreet: STREET_WEST },
  ];
  for (const { entrance, street, otherStreet } of cases) {
    const otherEntrance = entrance === WEST ? MAIN : WEST;
    for (const [a, b] of [['b:19', entrance], [entrance, 'b:19'], [STREET_WEST, entrance], [entrance, STREET_WEST], [STREET_MAIN, entrance], [entrance, STREET_MAIN]]) {
      if (a === b) continue;
      const r = planJourney(index, [a, b]);
      const label = `${a}→${b}`;
      assert.equal(r.status, 'ok', `${label}: ${r.message}`);
      assert.deepEqual(r.gateIds, [], `${label}: уличный подход не должен идти через КПП ГУК`);
      assert.ok(!r.steps.some((s) => s.kind === 'gate'), `${label}: лишний шаг КПП`);
      const ids = routeIds(r);
      assert.ok(!ids.includes(otherEntrance), `${label}: заход через второй вход ${otherEntrance}`);
      assert.ok(!ids.some((id) => index.selectableInteriorIds.has(id)), `${label}: проход внутри УЛК на уличном плече`);
      const guideSteps = r.steps.filter((s) => s.kind === 'guide');
      assert.equal(guideSteps.length, 1, `${label}: ровно один guide к входу`);
      const ends = new Set([guideSteps[0].from, guideSteps[0].to]);
      assert.ok(ends.has(entrance) && ends.has(street), `${label}: guide не к своему ориентиру ${street}: ${[...ends].join(',')}`);
      assert.equal(r.steps[0].from, a, label);
      assert.equal(r.steps[r.steps.length - 1].to, b, label);
      assert.match(guideSteps[0].title, /пропуск/i, `${label}: нет текстового ориентира про пропуск`);
      assert.match(guideSteps[0].title, /уточн/i, `${label}: нет пометки уточнить доступ`);
      assert.ok(!ids.includes(otherStreet) || a === otherStreet || b === otherStreet, `${label}: обход через чужой ориентир ${otherStreet}`);
    }
    // Обратная сторона: от входа к чужому ориентиру — через свой ориентир и улицу, не сквозь УЛК.
    const cross = planJourney(index, [entrance, otherStreet]);
    assert.equal(cross.status, 'ok', `${entrance}→${otherStreet}`);
    assert.equal(cross.steps[0].kind, 'guide');
    assert.equal(cross.steps[0].from, entrance, `${entrance}→${otherStreet}`);
    assert.equal(cross.steps[0].to, street, `${entrance}→${otherStreet}`);
    assert.ok(!routeIds(cross).includes(otherEntrance), `${entrance}→${otherStreet}: второй вход в маршруте`);
    assert.ok(!cross.steps.some((s) => s.level === 89 && s.kind !== 'guide'), `${entrance}→${otherStreet}: walk внутри УЛК`);
  }
});

test('УЛК: от ориентира к комнате и обратно — подход с нужной стороны', () => {
  for (const room of ROOMS) {
    for (const [street, entrance, otherEntrance] of [
      [STREET_WEST, WEST, MAIN],
      [STREET_MAIN, MAIN, WEST],
    ]) {
      for (const pair of [[street, room], [room, street]]) {
        const r = planJourney(index, pair);
        const label = `${pair[0]}→${pair[1]}`;
        assert.equal(r.status, 'ok', `${label}: ${r.message}`);
        const guideSteps = r.steps.filter((s) => s.kind === 'guide');
        assert.equal(guideSteps.length, 1, `${label}: ${r.steps.map((s) => s.kind).join(',')}`);
        assert.deepEqual(new Set([guideSteps[0].from, guideSteps[0].to]), new Set([street, entrance]), label);
        assert.ok(!routeIds(r).includes(otherEntrance), `${label}: заход через второй вход`);
      }
    }
  }
});

test('УЛК: подписи walk вход↔лев. лифты (холл 102) и вход↔вход', () => {
  const lift = 'l:89:left';
  for (const room of ROOMS) {
    const fromWest = planJourney(index, [WEST, room]);
    assert.equal(fromWest.status, 'ok');
    assert.equal(fromWest.steps[0].kind, 'walk');
    assert.equal(fromWest.steps[0].to, lift);
    assert.equal(fromWest.steps[0].title, 'Идите к лифтам в холле 102');
    assert.equal(fromWest.steps[0].detail, 'От входа с Госпитального переулка');

    const fromMain = planJourney(index, [MAIN, room]);
    assert.equal(fromMain.status, 'ok');
    assert.equal(fromMain.steps[0].kind, 'walk');
    assert.equal(fromMain.steps[0].to, lift);
    assert.equal(fromMain.steps[0].title, 'Идите к лифтам в холле 102');
    assert.equal(fromMain.steps[0].detail, 'От входа с Рубцовской набережной');

    const toWest = planJourney(index, [room, WEST]);
    assert.equal(toWest.status, 'ok');
    const lastWest = toWest.steps[toWest.steps.length - 1];
    assert.equal(lastWest.kind, 'walk');
    assert.equal(lastWest.from, lift);
    assert.equal(lastWest.title, 'Идите к выходу в Госпитальный переулок');
    assert.equal(lastWest.detail, 'От лифтов в холле 102');

    const toMain = planJourney(index, [room, MAIN]);
    assert.equal(toMain.status, 'ok');
    const lastMain = toMain.steps[toMain.steps.length - 1];
    assert.equal(lastMain.kind, 'walk');
    assert.equal(lastMain.from, lift);
    assert.equal(lastMain.title, 'Идите к выходу на Рубцовскую набережную');
    assert.equal(lastMain.detail, 'От лифтов в холле 102');
  }
  for (const preferLift of [false, true]) {
    const westToMain = planJourney(index, [WEST, MAIN], { preferLift });
    assert.equal(westToMain.status, 'ok');
    assert.deepEqual(westToMain.steps.map((s) => s.kind), ['walk']);
    assert.equal(westToMain.steps[0].title, 'Идите к выходу на Рубцовскую набережную');
    assert.equal(westToMain.steps[0].detail, 'От входа с Госпитального переулка');

    const mainToWest = planJourney(index, [MAIN, WEST], { preferLift });
    assert.equal(mainToWest.status, 'ok');
    assert.deepEqual(mainToWest.steps.map((s) => s.kind), ['walk']);
    assert.equal(mainToWest.steps[0].title, 'Идите к выходу в Госпитальный переулок');
    assert.equal(mainToWest.steps[0].detail, 'От входа с Рубцовской набережной');
  }
  // Прочие walk не изменены.
  const other = planJourney(index, ['p:99:1015л', 'p:97:822л']);
  assert.equal(other.status, 'ok');
  assert.equal(other.steps[0].title, 'Выйдите из «1015л»');
  assert.equal(other.steps[other.steps.length - 1].title, 'Идите к аудитории 822л');
  const mainRoom = planJourney(index, [MAIN, 'p:97:822л']);
  assert.equal(mainRoom.steps[mainRoom.steps.length - 1].title, 'Идите к аудитории 822л');
  assert.equal(mainRoom.steps[mainRoom.steps.length - 1].detail, 'Ориентир: лифты левого блока (2 шахты, холл 51)');
});

test('9102: формулировки переходов дворец↔север/юг по ключам частей, без «в дворец»', () => {
  const northFwd = planJourney(index, ['p:64:253', 'p:106:279']);
  assert.equal(northFwd.status, 'ok');
  assert.equal(northFwd.steps[0].kind, 'walk');
  assert.equal(northFwd.steps[0].title, 'Выйдите из «253»');
  assert.equal(northFwd.steps[0].detail, 'Через переход у 219 в северное крыло.');
  // 9102, сторона Д: короткие ступени у лестницы Д идут с явным текстом в обе стороны.
  assert.equal(northFwd.steps[1].kind, 'walk');
  assert.equal(northFwd.steps[1].title, 'Пройдите короткие ступени у лестницы Д в северное крыло.');
  assert.equal(northFwd.steps[1].detail, 'Идите к аудитории 279. По северному крылу.');

  const northRev = planJourney(index, ['p:106:279', 'p:64:253']);
  assert.equal(northRev.status, 'ok');
  assert.equal(northRev.steps[0].kind, 'walk');
  assert.equal(northRev.steps[0].title, 'По коротким ступеням у лестницы Д пройдите в сторону дворца.');
  assert.equal(northRev.steps[0].detail, 'По северному коридору во дворец.');
  assert.equal(northRev.steps[1].kind, 'walk');
  assert.equal(northRev.steps[1].title, 'Идите к аудитории 253');
  assert.equal(northRev.steps[1].detail, 'По дворцу.');

  const southFwd = planJourney(index, ['p:64:243', 's:119:arc']);
  assert.equal(southFwd.status, 'ok');
  assert.equal(southFwd.steps[0].kind, 'walk');
  assert.equal(southFwd.steps[0].title, 'Выйдите из «243»');
  assert.equal(southFwd.steps[0].detail, 'Через переход у 247 в южное крыло.');

  const southRev = planJourney(index, ['s:119:arc', 'p:64:243']);
  assert.equal(southRev.status, 'ok');
  assert.equal(southRev.steps[0].kind, 'walk');
  assert.equal(southRev.steps[0].title, 'По переходу у 247 во дворец');
  assert.equal(southRev.steps[0].detail, 'Переход из южного крыла во дворец.');
  for (const r of [northFwd, northRev, southFwd, southRev]) {
    for (const s of r.steps) {
      assert.ok(!/\bв\s+дворец\b/i.test(`${s.title} ${s.detail}`), `«в дворец» в шаге: ${s.title} | ${s.detail}`);
    }
  }
  // Переходы через высотку не затронуты.
  const tower = planJourney(index, ['p:103:420', 'p:121:427ю']);
  assert.equal(tower.status, 'ok');
  assert.ok(tower.steps.some((s) => s.title === 'Через холл высотки в южное крыло'));
  assert.ok(tower.steps.some((s) => s.title === 'Выйдите из «420»' && s.detail === 'Вдоль северного циркуля к высотке.'));
  assert.ok(!tower.steps.some((s) => /\bв\s+дворец\b/i.test(`${s.title} ${s.detail}`)));
});
