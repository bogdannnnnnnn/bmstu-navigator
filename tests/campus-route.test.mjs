// Автопроверки p7: быстрая пара «Откуда/Куда» в кампусе, входы УЛК, разметка и связка с app.js.
// Запуск: node --test tests/campus-route.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  campusRouteVisible, endpointChosen, bothEndpointsChosen, isCompleteInternalRoute, sheetAfterCampusPick,
  endpointSheetInIndex, bothEndpointsInternalInIndex, ULK_ENTRANCE_PASS_NOTE, hasUlkEntranceGuide,
  ULK_ENTRANCE_IDS, ULK_ENTRANCE_SHORT, ULK_ENTRANCE_FULL, ulkEntranceShort, ulkEntranceFull,
  isSelectableEntranceNode, isSelectableUlkEntranceNode, planLabelForNode, liveUlkEntrances,
} from '../public/js/campus-route.js';
import { buildJourneyIndex, searchJourney, planJourney } from '../public/js/journey.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const readJson = (rel) => JSON.parse(read(rel));
const app = read('public/js/app.js');
const campusRouteSrc = read('public/js/campus-route.js');
const html = read('public/index.html');
const css = read('public/css/app.css');

const NET_FILES = ['guk', 'tower', 'ulk', 'street', 'other', 'access', 'palace', 'links', 'halls', 'extra', 'upper', 'rooms', 'letters'];
const journeys = buildJourneyIndex(
  NET_FILES.map((name) => readJson(`public/network/${name}.json`)),
  readJson('public/atlas/index.json'),
  readJson('public/data/composites.json'),
);

/** Фрагмент app.js между начальной и конечной строкой (пустая строка — если маркера нет). */
function appSlice(start, end) {
  const i = app.indexOf(start);
  if (i < 0) return '';
  const j = app.indexOf(end, i + start.length);
  return j < 0 ? '' : app.slice(i, j);
}

const slices = {
  completePick: appSlice('function isCompleteInternalRouteForCampusPick()', 'function activateRouteFromCampus()'),
  activate: appSlice('function activateRouteFromCampus()', 'function chooseCampusRouteItem('),
  openOd: appSlice('function openCampusRouteListbox(side)', 'function clearCampusRouteEndpoint('),
  chooseOd: appSlice('function chooseCampusRouteItem(idx)', 'function clearCampusRouteSide('),
  resetScroll: appSlice('function resetCampusBodyScroll()', 'function backToCampusCatalog()'),
  back: appSlice('function backToCampusCatalog()', 'function openRouteInputFromCampus()'),
  openRoute: appSlice('function openRouteInputFromCampus()', 'function campusNoticeHtml()'),
  selectBuilding: appSlice('function selectCampusBuilding(key', 'function resetCampusBodyScroll()'),
  renderCampus: appSlice('function renderCampusPanel()', 'function catalogItemHtml(it)'),
  showToast: appSlice('function showToast(text, ms = 2300)', 'function clearToast()'),
  openLevel: appSlice('async function openLevelById(levelId', 'function closeFloor('),
  ulkBlock: appSlice('function ulkEntrancesBlockHtml(it, floorMode)', 'function campusCardHtml('),
  campusCard: appSlice('function campusCardHtml(it', 'function renderCampusPanel()'),
  netRooms: appSlice('function netRoomsForSheet(sheetId)', 'function applyRouteSide('),
  applyUrl: appSlice('// маршрут\n  S.via = [];', '// «Действительный финиш»'),
  routeChooseItem: appSlice('function chooseItem(idx)', '/* ------------------------------------------------------------------ */\n/* Пара «Откуда / Куда»'),
  renderSummary: appSlice('function renderSummary()', 'const JSTEP_ICON'),
};

test('реальные быстрые пары 253→279 и 319→511ю: статус ok, внутренние, на телефоне сворачиваются', () => {
  const first = (q) => searchJourney(journeys, q, 10)[0];
  const cases = [
    { from: '253', to: '279', ids: ['p:64:253', 'p:106:279'], levels: ['9102'], stairs: false },
    { from: '319', to: '511ю', ids: ['p:111:319', 'p:122:511ю'], levels: ['9102', '9103', '9104', '9105'], stairs: true },
  ];
  for (const c of cases) {
    const a = first(c.from), b = first(c.to);
    assert.ok(a && b, `${c.from}→${c.to}: быстрый поиск должен находить обе точки`);
    assert.deepEqual([a.id, b.id], c.ids, `${c.from}→${c.to}: первые подсказки — точные узлы`);
    const jroute = planJourney(journeys, [a.id, b.id], {});
    assert.equal(jroute.status, 'ok', `${c.from}→${c.to}: status ok`);
    assert.deepEqual(jroute.gateIds || [], [], `${c.from}→${c.to}: без КПП`);
    assert.equal(jroute.steps[0].from, a.id);
    assert.equal(jroute.steps.at(-1).to, b.id);
    const levels = [...new Set(jroute.steps.map((s) => String(s.level)))].sort();
    assert.deepEqual(levels, c.levels.slice().sort(), `${c.from}→${c.to}: уровни шагов`);
    if (c.stairs) assert.ok(jroute.steps.some((s) => s.kind === 'stairs'), '319→511ю: есть переход по лестнице');
    assert.equal(
      isCompleteInternalRoute({ jroute, index: journeys, origin: a.id, dest: b.id }),
      true,
      `${c.from}→${c.to}: полный внутренний маршрут`,
    );
    assert.equal(
      sheetAfterCampusPick({ mobile: true, completeInternal: true }),
      'collapsed',
      `${c.from}→${c.to}: на телефоне лист сворачивается до «Начать маршрут»`,
    );
    assert.equal(sheetAfterCampusPick({ mobile: false, completeInternal: true }), null, 'десктоп лист не трогает');
  }
});

test('partial, улица, внешний вход и ограничивающие флаги не сворачивают лист', () => {
  const partial = planJourney(journeys, ['p:121:427ю', 'p:89:104л'], {});
  assert.equal(partial.status, 'partial');
  assert.equal(
    isCompleteInternalRoute({ jroute: partial, index: journeys, origin: 'p:121:427ю', dest: 'p:89:104л' }),
    false,
    'partial не сворачиваем',
  );
  assert.equal(sheetAfterCampusPick({ mobile: true, completeInternal: false }), 'expanded');

  const street = planJourney(journeys, ['b:19', 'b:20'], {});
  assert.equal(street.status, 'ok');
  assert.deepEqual(street.gateIds || [], []);
  assert.ok(street.steps.some((s) => s.kind === 'street' && String(s.level) === '0'), 'b:19→b:20: уличный шаг 0 уровня');
  assert.equal(
    isCompleteInternalRoute({ jroute: street, index: journeys, origin: 'b:19', dest: 'b:20' }),
    false,
    'уличный ok-маршрут не сворачиваем',
  );

  const outer = planJourney(journeys, ['p:103:420', 'b:20'], {});
  assert.equal(outer.status, 'ok');
  assert.ok((outer.gateIds || []).length > 0, 'внешний маршрут идёт через КПП');
  assert.ok(outer.steps.some((s) => ['exit', 'gate', 'street'].includes(s.kind)), 'есть внешний участок');
  const outerEnds = { index: journeys, origin: 'p:103:420', dest: 'b:20' };
  assert.equal(isCompleteInternalRoute({ jroute: outer, ...outerEnds }), false);
  assert.equal(isCompleteInternalRoute({ jroute: outer, ...outerEnds, gateChoice: true }), false);

  const base = planJourney(journeys, ['p:64:253', 'p:106:279'], {});
  const baseArgs = { jroute: base, index: journeys, origin: 'p:64:253', dest: 'p:106:279' };
  assert.equal(isCompleteInternalRoute(baseArgs), true);
  const blocked = [
    ['через', { via: [{ id: 'p:64:253' }] }],
    ['активный шаг', { activeStep: 0 }],
    ['оповещение', { fromNotice: { kind: 'decoded' } }],
    ['наружный конец sheet=0', { origin: 'b:20' }],
    ['конец не найден в индексе', { dest: 'нет:такого:узла' }],
    ['карточка выбора входа', { gateChoice: true }],
  ];
  for (const [name, patch] of blocked) {
    assert.equal(isCompleteInternalRoute({ ...baseArgs, ...patch }), false, `${name}: не сворачиваем`);
  }
});

test('граница входа УЛК: b:20↔822л — наружные и раскрыты; e:89:west/main↔822л и west↔main — внутренние и свёрнуты', () => {
  const first = (q) => searchJourney(journeys, q, 10)[0];
  assert.equal(first('УЛК').id, 'b:20', 'быстрый ввод «УЛК» ведёт на уличный b:20');
  assert.equal(first('822л').id, 'p:97:822л');
  assert.equal(endpointSheetInIndex(journeys, 'b:20'), 0, 'у b:20 реальный sheet=0');
  assert.equal(endpointSheetInIndex(journeys, 'p:97:822л'), 97);
  assert.equal(bothEndpointsInternalInIndex(journeys, 'b:20', 'p:97:822л'), false);
  assert.equal(bothEndpointsInternalInIndex(journeys, 'e:89:west', 'p:97:822л'), true);
  assert.equal(endpointSheetInIndex(null, 'p:97:822л'), null, 'без индекса конец не считается внутренним');

  // Два направления b:20 ↔ 822л: снаружи/к выходу — статус ok, без КПП, но лист не сворачиваем.
  for (const [a, b] of [['b:20', 'p:97:822л'], ['p:97:822л', 'b:20']]) {
    const jroute = planJourney(journeys, [a, b], {});
    assert.equal(jroute.status, 'ok', `${a}→${b}: status ok`);
    assert.deepEqual(jroute.gateIds || [], [], `${a}→${b}: без КПП`);
    if (a === 'b:20') {
      assert.ok(jroute.steps[0].kind === 'guide' && String(jroute.steps[0].level) === '89',
        'b:20→822л: первый guide уже имеет level=89 — именно этот случай ловит предикат');
    }
    const origin = journeys.byId.get(a), dest = journeys.byId.get(b);
    const complete = isCompleteInternalRoute({ jroute, index: journeys, origin, dest });
    assert.equal(complete, false, `${a}→${b}: наружный конец sheet=0 не сворачиваем`);
    assert.equal(sheetAfterCampusPick({ mobile: true, completeInternal: complete }), 'expanded', `${a}→${b}: лист раскрыт`);
  }

  // Внутренние концы: входы листа 89 — полноценные внутренние точки; оба направления к 822л и между входами сворачиваются.
  const internalPairs = [
    ['e:89:west', 'p:97:822л'], ['p:97:822л', 'e:89:west'],
    ['e:89:main', 'p:97:822л'], ['p:97:822л', 'e:89:main'],
    ['e:89:west', 'e:89:main'], ['e:89:main', 'e:89:west'],
  ];
  for (const [a, b] of internalPairs) {
    assert.ok([89, 97].includes(endpointSheetInIndex(journeys, a)) && [89, 97].includes(endpointSheetInIndex(journeys, b)),
      `${a}↔${b}: реальные листы концов не нулевые`);
    const jroute = planJourney(journeys, [a, b], {});
    assert.equal(jroute.status, 'ok', `${a}→${b}: status ok`);
    assert.deepEqual(jroute.gateIds || [], [], `${a}→${b}: без КПП`);
    const complete = isCompleteInternalRoute({
      jroute, index: journeys, origin: journeys.byId.get(a), dest: journeys.byId.get(b),
    });
    assert.equal(complete, true, `${a}↔${b}: полный внутренний маршрут`);
    assert.equal(sheetAfterCampusPick({ mobile: true, completeInternal: complete }), 'collapsed', `${a}↔${b}: свёрнут`);
  }

  // Предикат не хардкодит локальные id/текст: только реальный sheet концов из индекса.
  const predicateSrc = campusRouteSrc.slice(
    campusRouteSrc.indexOf('export function endpointSheetInIndex('),
    campusRouteSrc.indexOf('export function sheetAfterCampusPick('),
  );
  const predicateCode = predicateSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.ok(predicateCode.includes('node.sheet') && predicateCode.includes('a !== 0 && b !== 0'));
  assert.ok(!/b:20|e:89|822|УЛК/.test(predicateCode), 'без локальных id и текста в коде предиката');
});

test('подсказка о пропуске УЛК: guide улица↔вход УЛК в ok-маршруте (оба направления), внутренние и partial — без подмены', () => {
  assert.equal(ULK_ENTRANCE_PASS_NOTE, 'Для входа в УЛК нужен пропуск. Уточните, открыт ли вход.');
  const out = planJourney(journeys, ['b:20', 'p:97:822л'], {});
  const back = planJourney(journeys, ['p:97:822л', 'b:20'], {});
  assert.equal(out.status, 'ok');
  assert.equal(back.status, 'ok');
  assert.ok(out.steps.some((s) => s.kind === 'guide' && s.from === 'b:20' && s.to === 'e:89:west'), 'b:20→822л: guide с улицы во вход');
  assert.ok(back.steps.some((s) => s.kind === 'guide' && s.from === 'e:89:west' && s.to === 'b:20'), '822л→b:20: обратный guide');
  assert.equal(hasUlkEntranceGuide({ jroute: out, index: journeys }), true);
  assert.equal(hasUlkEntranceGuide({ jroute: back, index: journeys }), true);

  // Оба входа УЛК (west/main) и оба направления guide подходят.
  for (const id of ['e:89:west', 'e:89:main']) {
    assert.equal(isSelectableUlkEntranceNode(journeys.byId.get(id)), true);
    assert.equal(hasUlkEntranceGuide({ jroute: { status: 'ok', steps: [{ kind: 'guide', from: 'b:20', to: id }] }, index: journeys }), true, `b:20→${id}`);
    assert.equal(hasUlkEntranceGuide({ jroute: { status: 'ok', steps: [{ kind: 'guide', from: id, to: 'b:20' }] }, index: journeys }), true, `${id}→b:20`);
  }

  // Внутренние маршруты (вход листа 89 — полноценный конец) и улица без входа не дают эту подсказку.
  for (const [a, b] of [
    ['e:89:west', 'p:97:822л'], ['e:89:main', 'p:97:822л'],
    ['e:89:west', 'e:89:main'], ['e:89:main', 'e:89:west'], ['b:19', 'b:20'],
  ]) {
    const jr = planJourney(journeys, [a, b], {});
    assert.equal(jr.status, 'ok');
    assert.equal(hasUlkEntranceGuide({ jroute: jr, index: journeys }), false, `${a}→${b}: нет guide через вход УЛК с улицы`);
  }
  const partial = planJourney(journeys, ['p:121:427ю', 'p:89:104л'], {});
  assert.equal(partial.status, 'partial');
  assert.equal(hasUlkEntranceGuide({ jroute: partial, index: journeys }), false, 'partial не подменяет предупреждение');
  assert.equal(hasUlkEntranceGuide({ jroute: { ...out, status: 'partial' }, index: journeys }), false, 'status≠ok не подменяем');
  assert.equal(hasUlkEntranceGuide({ jroute: { status: 'ok', steps: [{ kind: 'walk', from: 'b:20', to: 'e:89:west' }] }, index: journeys }), false, 'нужен именно guide');
  assert.equal(hasUlkEntranceGuide({ jroute: out, index: null }), false, 'без реального индекса не угадываем');

  // Не-УЛК, вход без флага и вход другого корпуса/листа не подменяют подсказку.
  const baseEntrance = journeys.byId.get('e:89:west');
  const fake = {
    byId: new Map([
      ['street:0', { id: 'street:0', kind: 'building', sheet: 0, building: 20 }],
      ['ulk:unflagged', { ...baseEntrance, id: 'ulk:unflagged', entranceSelectable: false }],
      ['entrance:other', { id: 'entrance:other', kind: 'entrance', sheet: 90, building: 21, entranceSelectable: true, label: 'Другой вход' }],
    ]),
  };
  for (const to of ['ulk:unflagged', 'entrance:other']) {
    assert.equal(isSelectableUlkEntranceNode(fake.byId.get(to)), false);
    assert.equal(hasUlkEntranceGuide({ jroute: { status: 'ok', steps: [{ kind: 'guide', from: 'street:0', to }] }, index: fake }), false, `${to} не вход УЛК`);
  }
  assert.equal(isSelectableUlkEntranceNode(fake.byId.get('street:0')), false);
});

test('входы УЛК: живой индекс, короткие подписи, флаг; без данных — пусто, b:20 не подменяет', () => {
  assert.deepEqual(ULK_ENTRANCE_IDS, ['e:89:west', 'e:89:main']);
  const west = journeys.byId.get('e:89:west');
  const main = journeys.byId.get('e:89:main');
  assert.ok(west && main, 'в живом индексе есть оба входа УЛК');
  for (const [id, n] of [['e:89:west', west], ['e:89:main', main]]) {
    assert.equal(n.kind, 'entrance');
    assert.equal(Number(n.building), 20);
    assert.equal(Number(n.sheet), 89);
    assert.equal(n.entranceSelectable, true);
    assert.equal(isSelectableEntranceNode(n), true);
    assert.equal(ulkEntranceShort(id), ULK_ENTRANCE_SHORT[id]);
    assert.equal(ulkEntranceFull(id), ULK_ENTRANCE_FULL[id]);
  }
  assert.equal(ulkEntranceShort('e:89:west'), 'Госпитальный пер.');
  assert.equal(ulkEntranceShort('e:89:main'), 'Набережная');
  assert.equal(ulkEntranceFull('e:89:west'), 'УЛК · Госпитальный переулок');
  assert.equal(ulkEntranceFull('e:89:main'), 'УЛК · Рубцовская набережная');
  assert.equal(planLabelForNode(west), 'Госпитальный пер.');
  assert.equal(planLabelForNode(main), 'Набережная');

  const b20 = journeys.byId.get('b:20');
  assert.ok(b20 && b20.kind === 'building');
  assert.equal(isSelectableEntranceNode(b20), false);
  const live = liveUlkEntrances(journeys);
  assert.deepEqual(live, [
    { id: 'e:89:west', text: 'Госпитальный пер.', campusPoint: west.campusPoint.slice(0, 2).map(Number) },
    { id: 'e:89:main', text: 'Набережная', campusPoint: main.campusPoint.slice(0, 2).map(Number) },
  ]);
  assert.ok(!live.some((e) => e.id === 'b:20'), 'уличный b:20 не входит в входы УЛК');
  assert.notEqual(live[0].campusPoint, west.campusPoint, 'координаты передаются копией');

  assert.deepEqual(liveUlkEntrances(null), [], 'без индекса — без выдуманных входов');
  assert.deepEqual(liveUlkEntrances({ byId: new Map() }), [], 'пустой индекс — пусто');
  const noLive = new Map([
    ['b:20', b20],
    ['e:89:west', { ...west, entranceSelectable: false }],
    ['e:89:main', { ...main, building: 21 }],
  ]);
  assert.deepEqual(liveUlkEntrances({ byId: noLive }), [], 'без флага/чужой корпус не подменяют живые данные');
  const onlyWest = liveUlkEntrances({ byId: new Map([['e:89:west', west]]) });
  assert.deepEqual(onlyWest.map((e) => e.id), ['e:89:west']);
  assert.deepEqual(liveUlkEntrances({ byId: new Map([['e:89:main', { ...main, campusPoint: [NaN, 1] }]]) }), []);
  const plainEntrance = { id: 'e:89:main', kind: 'entrance', entranceSelectable: false, sheet: 89, label: 'Старое имя входа' };
  assert.equal(isSelectableEntranceNode(plainEntrance), false);
  assert.equal(planLabelForNode(plainEntrance), 'Старое имя входа');
  assert.equal(isSelectableEntranceNode({ ...west, sheet: 0 }), false, 'вход без листа не метка плана');
});

test('разметка первого экрана и CSS: пара до поиска/каталога, ARIA, выбранный корпус, in-card сообщения', () => {
  const at = (s, from = 0) => html.indexOf(s, from);
  const panel = at('id="campus-panel"');
  const head = at('class="panel-head campus-head"', panel);
  const selected = at('id="campus-selected"', head);
  const route = at('id="campus-route"', selected);
  const search = at('id="campus-search"', route);
  const body = at('id="campus-panel-body"', search);
  assert.ok(panel >= 0 && head > panel && selected > head && route > selected && search > route && body > search,
    'порядок: шапка → строка выбранного корпуса → быстрая пара → общий поиск → каталог');

  const routeBlock = html.slice(route, search);
  assert.match(routeBlock, /id="campus-route-title"[^>]*>Маршрут по кампусу</);
  for (const side of ['from', 'to']) {
    const input = routeBlock.match(new RegExp(`<input[^>]*id="campus-${side}"[^>]*>`))?.[0] || '';
    assert.ok(input, `поле campus-${side}`);
    assert.match(input, /role="combobox"/);
    assert.match(input, /aria-autocomplete="list"/);
    assert.match(input, /aria-controls="campus-route-listbox"/);
    assert.match(input, /aria-expanded="false"/);
    assert.match(input, /placeholder="кабинет или корпус"/);
    assert.ok(routeBlock.includes(`<label for="campus-${side}">`), `label для campus-${side}`);
    assert.ok(routeBlock.includes(`class="campus-route-clear" type="button" data-side="${side}"`), `очистка ${side}`);
  }
  assert.match(routeBlock, /id="campus-route-listbox" role="listbox" aria-label="Подсказки маршрута"/);
  assert.match(routeBlock, /<button[^>]*id="campus-btn-swap"[^>]*type="button"/);

  const selectedBlock = html.slice(selected, route);
  assert.match(selectedBlock, /id="btn-campus-back"[^>]*type="button"[^>]*>[\s\S]*?>Каталог</);
  assert.ok(selectedBlock.includes('id="campus-selected-name"'));
  assert.match(selectedBlock, /id="btn-campus-selected-route"[^>]*type="button"[^>]*>Маршрут</);
  assert.match(html, /id="campus-toast" class="panel-toast" role="status" aria-live="polite" hidden/);
  assert.match(html, /id="route-toast" class="panel-toast" role="status" aria-live="polite" hidden/);

  const fieldRule = css.match(/\.campus-route-field\s*\{[^}]*\}/s)?.[0] || '';
  assert.ok(fieldRule.includes('height: 44px') && fieldRule.includes('background: #fff') && fieldRule.includes('border: 1px solid #D9E3F0'));
  assert.ok(css.includes('.campus-route-field:focus-within { border-color: #255FF5;'));
  assert.ok(css.includes('.panel-campus[data-view="map"].has-selection:not(.is-od-open) .campus-route { display: none; }'));
  assert.ok(css.includes('#campus-toast {') && css.includes('position: absolute; left: 12px; right: 12px; bottom: 2px;'));
  assert.ok(css.includes('@media (prefers-reduced-motion: reduce)') && css.includes('.campus-swap:active .ic { transform: none !important; }'));

  // 320×568: шапка «Кампус» скрыта только в карте с выбранным корпусом и видимой строкой «Каталог · имя · Маршрут»;
  // кнопки УЛК — в одну строку без иконок, 44px, шрифт 12px; этаж/каталог/390×844 не затронуты.
  const narrow = css.slice(
    css.indexOf('@media (max-width: 760px) and (max-height: 660px) {'),
    css.indexOf('@media (prefers-reduced-motion: reduce)', css.indexOf('@media (max-width: 760px) and (max-height: 660px) {')),
  );
  assert.ok(narrow.length > 0, 'есть блок невысоких телефонов');
  const scope = '.panel-campus[data-view="map"].has-selection:not(.is-od-open)';
  assert.ok(narrow.includes(`${scope} .campus-head { display: none; }`), 'дублируемая шапка скрыта в нужной области');
  assert.ok(narrow.includes(`${scope} .ulk-entrance-chips`) && narrow.includes('flex-wrap: nowrap'));
  const chipRule = narrow.match(new RegExp(`${scope.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\.ulk-entrance-chip\\s*\\{[^}]*\\}`, 's'))?.[0] || '';
  assert.ok(chipRule.includes('height: 44px') && chipRule.includes('min-height: 44px'));
  assert.ok(chipRule.includes('font-size: 12px') && chipRule.includes('padding: 0 8px') && chipRule.includes('white-space: nowrap'));
  assert.ok(narrow.includes(`${scope} .ulk-entrance-chip .ic { display: none; }`), 'иконки двери скрыты только у кнопок УЛК');
  assert.equal((css.match(/\.has-selection:not\(\.is-od-open\) \.campus-head \{ display: none; \}/g) || []).length, 1,
    'скрытие шапки объявлено один раз и только в узком блоке');
});

test('связка app.js: единый поиск, автопереход и фокус, скролл, выбранный корпус, fallback в карточке', () => {
  assert.ok(slices.openOd.includes('unifiedItems(q, 10)'), 'подсказки пары идут через общий unifiedItems');
  assert.ok(!/searchJourney\(|campusSearch\(/.test(slices.openOd), 'своего поиска в паре кампуса нет');
  assert.ok(slices.chooseOd.includes('commitEndpointChoice(side, item)'), 'выбор пишется общим commitEndpointChoice');
  assert.ok(!slices.chooseOd.includes('searchJourney('), 'выбор не дублирует поиск');
  assert.ok(slices.chooseOd.includes('bothEndpointsChosen(S)') && slices.chooseOd.includes('activateRouteFromCampus();'),
    'после явного выбора второй точки — сразу маршрут');

  assert.ok(slices.completePick.includes('isCompleteInternalRoute({'));
  assert.ok(slices.completePick.includes('index: net.index') && slices.completePick.includes('origin: S.origin')
    && slices.completePick.includes('dest: S.dest'), 'оба конца проверяются через реальный индекс сети');
  assert.ok(!slices.completePick.includes('netEnds'), 'одного булева флага без sheet концов недостаточно');
  assert.ok(!/b:20|e:89|822|УЛК/.test(slices.completePick), 'без локальных id и текста в связке app');
  assert.ok(slices.completePick.includes('gateChoice: !!gateUiState()'), 'карточка выбора входа не сворачивается');

  assert.ok(slices.renderSummary.includes("const ulkEntryPass = jr.status === 'ok'"), 'подсказка о пропуске — только для ok-маршрута');
  assert.ok(slices.renderSummary.includes('hasUlkEntranceGuide({ jroute: jr, index: net.index })'), 'guide через вход УЛК проверяется по индексу');
  assert.ok(slices.renderSummary.includes("(!jr.message || jr.message === 'Маршрут построен по размеченным переходам.')"),
    'общая фраза заменяется только если нет своего важного сообщения');
  assert.ok(slices.renderSummary.includes("const overlapText = ulkEntryPass ? ULK_ENTRANCE_PASS_NOTE : (jr.message || '');"));
  assert.ok(slices.renderSummary.includes('<span>${esc(overlapText)}</span></div>'), 'текст остаётся в существующей .overlap-note');
  assert.ok(slices.renderSummary.includes("jr.status === 'partial' ? ' is-warn' : ''")
    && slices.renderSummary.includes("jr.status === 'partial' ? 'info' : 'route'"), 'partial и важные предупреждения не подменяются');

  assert.ok(slices.activate.includes('const complete = isCompleteInternalRouteForCampusPick();'));
  assert.ok(slices.activate.includes('sheetAfterCampusPick({ mobile: isMobile(), completeInternal: complete })'));
  assert.ok(slices.activate.includes("const focusStart = isMobile() && complete && sheet === 'collapsed';"));
  assert.equal((slices.activate.match(/if \(focusStart\) focusGuidance\(\);/g) || []).length, 2,
    'фокус на «Начать маршрут» ставится сразу и после догрузки сцены');
  assert.ok(slices.activate.includes("S.mode = 'route';") && slices.activate.includes('updateUrl();'));
  assert.ok(!/isCompleteSingleLevelInternalRoute|collapseSheetForCompleteRouteOnMobile/.test(slices.activate),
    'пара в кампусе не использует старое одноэтажное правило вкладки «Маршрут»');
  assert.ok(slices.routeChooseItem.includes('const autoCollapsed = explicitFill && collapseSheetForCompleteRouteOnMobile();'),
    'обычная вкладка «Маршрут» сохраняет собственное сворачивание');
  assert.ok(app.includes("if (!isMobile() || S.mode !== 'route') return false;\n  if (!isCompleteSingleLevelInternalRoute()) return false;"),
    'обычное сворачивание вкладки «Маршрут» не изменено');

  assert.ok(slices.resetScroll.includes("$('#campus-panel-body')") && slices.resetScroll.includes('body.scrollTop = 0;'));
  assert.ok(slices.selectBuilding.includes('renderCampusPanel();\n  updateCampusControls();\n  updateUrl();\n  resetCampusBodyScroll();'),
    'новый выбор корпуса открывает верх карточки');
  assert.ok(slices.back.includes('S.campus.buildingKey = null;') && slices.back.includes('resetCampusBodyScroll();'),
    'возврат к каталогу сбрасывает выбранный корпус и скролл');
  assert.ok(slices.openRoute.includes("if (isMobile() && S.sheet !== 'expanded') { S.sheet = 'expanded'; renderSheet(); }")
    && slices.openRoute.indexOf('target.focus') > slices.openRoute.indexOf('renderSheet();'),
    '«Маршрут» из строки корпуса раскрывает лист и даёт доступ к полю ввода');
  assert.ok(app.includes("if (ui.campusBack) ui.campusBack.addEventListener('click', backToCampusCatalog);"));
  assert.ok(app.includes("if (ui.campusSelectedRoute) ui.campusSelectedRoute.addEventListener('click', openRouteInputFromCampus);"));

  assert.ok(slices.renderCampus.includes("ui.campusPanel.classList.toggle('has-selection', !!selectedItem)"));
  assert.ok(slices.renderCampus.includes("ui.campusSelectedName.textContent = selectedItem ? (selectedItem.name || selectedItem.code || '') : '';"));
  assert.ok(slices.renderCampus.includes("ui.campusSelected.setAttribute('aria-label', selectedItem"), 'доступное имя выбранного корпуса');
  assert.ok(slices.applyUrl.includes("} else if (initial && S.mode === 'route') {"), 'демо только у явной вкладки «Маршрут»');
  assert.ok(slices.applyUrl.includes('// campus без from/to') && slices.applyUrl.includes("setSideFromResolved('from', null);"),
    'первая страница кампуса без демо и без старых концов');

  assert.ok(slices.showToast.includes("const host = isMobile() ? (S.mode === 'campus' ? ui.campusToast : ui.routeToast) : null;"),
    'на телефоне toast показывается внутри активной карточки');
  assert.ok(slices.openLevel.includes('floorState.fallback = !!fb;'));
  assert.ok(slices.openLevel.includes("showFloorNote(found.item, found.level, 'ok', foText);"),
    'fallback-сообщение не выводится поверх плана через floor-note');
  assert.ok(slices.renderCampus.includes("WebGL недоступен — показан 2D-режим.") && slices.renderCampus.includes('floor-inline-note'));
});

test('связка app.js: входы УЛК в обоих mount, карточка перед уровнями, метки плана, 9102 и sheetImageUrl', () => {
  const options3d = appSlice('createCampus3D(ui.campus3dRoot, {', 'if (!c3d)');
  const options2d = appSlice('mountCampus(ui.campusRoot, {', 'applyCampusLayers();');
  for (const [name, block] of [['createCampus3D', options3d], ['mountCampus', options2d]]) {
    assert.ok(block.includes('getEntrances: () => liveUlkEntrances(net.index)'), `${name}: getEntrances из живого индекса`);
    assert.ok(block.includes('onEntrance: (id) => showNodeOnPlan(id)'), `${name}: onEntrance через showNodeOnPlan`);
  }
  assert.equal((app.match(/getEntrances: \(\) => liveUlkEntrances\(net\.index\)/g) || []).length, 2);
  assert.equal((app.match(/onEntrance: \(id\) => showNodeOnPlan\(id\)/g) || []).length, 2);

  assert.ok(slices.ulkBlock.includes('if (!isUlk) return \'\';') && slices.ulkBlock.includes('const list = liveUlkEntrances(net.index);'));
  assert.ok(slices.ulkBlock.includes("if (!list.length) return '';"), 'без живых данных блок не выдумывается');
  assert.ok(slices.ulkBlock.includes('const full = ulkEntranceFull(e.id) || `УЛК · ${e.text}`;'));
  assert.ok(slices.ulkBlock.includes('data-ulk-entrance="${esc(e.id)}" aria-label="${esc(full)}" title="${esc(full)}"'));
  assert.ok(slices.ulkBlock.includes('${icon(\'door\', \'\', 15)}${esc(e.text)}'), 'кнопка входа с иконкой door и короткой подписью');
  assert.ok(slices.ulkBlock.includes('<div class="cc-label">Входы</div>'));
  assert.ok(slices.ulkBlock.includes('<div class="cc-note ulk-entrance-note">Нужен пропуск. Уточните, открыт ли вход.</div>'));
  assert.ok(slices.campusCard.includes('const ulkEntrances = ulkEntrancesBlockHtml(it, floorMode);'));
  assert.ok(slices.campusCard.indexOf('${ulkEntrances}') > 0
    && slices.campusCard.indexOf('${ulkEntrances}') < slices.campusCard.indexOf("${!floorMode ? levelsBlock : ''}"),
    'блок входов УЛК идёт перед уровнями');

  const bodyClick = appSlice("$('#campus-panel-body').addEventListener('click'", "// камера этажа");
  assert.ok(bodyClick.includes("const ulkEntrance = e.target.closest('[data-ulk-entrance]');"));
  assert.ok(bodyClick.includes('showNodeOnPlan(ulkEntrance.dataset.ulkEntrance);'), 'клик по входу открывает узел на листе');
  assert.ok(bodyClick.indexOf('const gateBtn') < bodyClick.indexOf('const ulkEntrance'));
  assert.ok(!/handleCampusGate\(ulkEntrance/.test(bodyClick), 'вход УЛК не превращается в КПП ГУК');

  assert.ok(slices.netRooms.includes('const selectableEntrance = isSelectableEntranceNode(n);'));
  assert.ok(slices.netRooms.includes("if (!selectableEntrance && !['room', 'poi'].includes(n.kind)) continue;"));
  assert.ok(slices.netRooms.includes('selectableEntrance ? planLabelForNode(n) : String(n.displayLabel || n.label || \'\').trim()'));
  assert.ok(slices.netRooms.includes('inferred: selectableEntrance ? false : !!n.inferred'));

  assert.ok(app.includes('imageUrl: sheetImageUrl(p.level, Number(comp.id))'), '9102/сборка: sheetImageUrl(sid, compositeId)');
  assert.ok(app.includes('imageUrl: sheetImageUrl(levelId)'), 'одиночный лист без второго аргумента');
  assert.ok(app.includes('const restored9102 = comp && Number(comp.id) === 9102'));
  assert.ok(app.includes('Переходы у 219 и 247 восстановлены по схеме.'));
});
