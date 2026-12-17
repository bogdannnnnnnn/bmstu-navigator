// Тесты ядра навигатора (node --test tests/).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as core from '../public/js/core.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const plan = JSON.parse(fs.readFileSync(path.join(root, 'public/data/plan.json'), 'utf8'));
const directory = JSON.parse(fs.readFileSync(path.join(root, 'public/data/directory.json'), 'utf8'));
const E = (id) => core.entryById(plan, id);
const route = (a, b) => core.buildRoute(plan, E(a), E(b));

test('канонический маршрут 420 → 427ю: 5 шагов, 4 этаж, две дуги и галерея', () => {
  const r = route('r:420', 'r:427ю');
  assert.equal(r.ok, true);
  assert.equal(r.floors.join(','), '4');
  assert.equal(r.steps.length, 5);
  assert.match(r.steps[0].text, /^От аудитории 420 идите по Северному циркулю мимо 422–432 к лестнице у 432$/);
  assert.match(r.steps[2].text, /галерее мимо центральной лестницы/);
  assert.equal(r.steps[3].icon, 'straight');
  assert.match(r.steps[3].text, /^Продолжайте прямо от галереи к Южному циркулю$/);
  assert.match(r.steps[4].text, /^Идите по Южному циркулю мимо 429ю, к аудитории 427ю$/);
  assert.ok(!r.steps.some((s) => /поверните налево|поверните направо|войдите в/i.test(s.text)));
  assert.equal(r.overlap, null);
});

test('обратный маршрут 427ю → 420 пересчитывает подсказки и иконки', () => {
  const r = route('r:427ю', 'r:420');
  assert.equal(r.ok, true);
  assert.equal(r.steps.length, 5);
  assert.equal(r.steps[0].icon, 'curve-right');
  assert.match(r.steps[0].text, /^От аудитории 427ю/);
  assert.equal(r.steps[1].icon, 'straight');
  assert.match(r.steps[1].text, /от Южного циркуля к галерее/);
  assert.equal(r.steps[3].icon, 'straight');
  assert.match(r.steps[4].text, /мимо 432–422, к аудитории 420$/);
});

test('маршрут 420 → 384 спускается по лестнице у 432 на 3 этаж', () => {
  const r = route('r:420', 'r:384');
  assert.equal(r.ok, true);
  assert.deepEqual(r.floors, ['3', '4']);
  const stairs = r.steps.find((s) => s.kind === 'stairs');
  assert.ok(stairs);
  assert.equal(stairs.icon, 'stairs-down');
  assert.equal(stairs.floor, '3');
  assert.match(stairs.text, /Спуститесь по лестнице у 432 на 1 этаж ниже/);
  assert.match(r.steps[r.steps.length - 1].text, /мимо 390–386, к аудитории 384$/);
});

test('маршрут 420 → 219: спуск на 2 этажа и переход к 219', () => {
  const r = route('r:420', 'r:219');
  assert.equal(r.ok, true);
  assert.equal(r.steps.length, 4);
  assert.match(r.steps[2].text, /на 2 этажа ниже/);
  assert.equal(r.steps[2].floor, '2');
  assert.match(r.steps[3].text, /к аудитории 219/);
});

test('сценарий ИУ3: вход с 2-й Бауманской → 2-й → 4-й → 5-й этаж, overlap с 420 → 427ю', () => {
  const r = route('pl:entrance_bauman', 'r:iu3');
  assert.equal(r.ok, true);
  assert.deepEqual(r.floors, ['2', '4', '5']);
  assert.equal(r.steps.length, 6);
  assert.match(r.steps[0].text, /2-й Бауманской/);
  assert.match(r.steps[1].text, /прямо к подъёму на 4-й этаж у 429ю/);
  assert.match(r.steps[2].text, /Поднимитесь на 4-й этаж/);
  assert.equal(r.steps[2].landmark, 'Лестница у 429ю');
  assert.match(r.steps[3].text, /мимо 429ю–417ю к концу Южного циркуля/);
  assert.match(r.steps[4].text, /Поднимитесь на 5-й этаж/);
  assert.equal(r.steps[4].landmark, 'Лестница у 417ю');
  assert.match(r.steps[5].text, /кафедре ИУ3/);
  assert.ok(r.overlap && /Южный циркуль: 429ю → 427ю/.test(r.overlap.text));
});

test('обратный маршрут ИУ3 → вход ГУК', () => {
  const r = route('r:iu3', 'pl:entrance_bauman');
  assert.equal(r.ok, true);
  assert.equal(r.steps.length, 6);
  assert.match(r.steps[1].text, /Спуститесь на 4-й этаж/);
  assert.equal(r.steps[1].landmark, 'Лестница у 417ю');
  assert.match(r.steps[2].text, /мимо 417ю–429ю к площадке у лестницы/);
  assert.match(r.steps[3].text, /Спуститесь на 2-й этаж/);
  assert.equal(r.steps[3].landmark, 'Лестница у 429ю');
  assert.match(r.steps[5].text, /выйдите на 2-ю Бауманскую/);
});

test('нерoutable и одинаковые точки: честный отказ без выдуманных шагов', () => {
  const r1 = route('r:420', 'r:stolovaya_a');
  assert.equal(r1.ok, false);
  assert.equal(r1.reason, 'unroutable');
  const r2 = route('r:420', 'r:420');
  assert.equal(r2.ok, false);
  assert.equal(r2.reason, 'same');
  const r3 = route('r:435', 'r:406ю');
  assert.equal(r3.ok, true);
  assert.deepEqual(r3.floors, ['4']);
});

test('расшифровка номеров: 501ю, 1015л, 345ю, 822л, 522т, 304х, 120т, 404 ≠ 404ю', () => {
  const d = (q) => core.decodeRoomNumber(q, directory);
  assert.equal(d('501ю').floor, 5);
  assert.equal(d('501ю').code, '501ю');
  assert.match(d('501ю').note, /501ю и 502ю/);
  assert.match(d('501ю').note, /не через лестницу ИУ3/);
  assert.match(d('502ю').note, /особый подъём/);
  assert.match(d('1015л').detail, /10 этаж · УЛК · ауд\. 15/);
  assert.match(d('345ю').detail, /3 этаж · Южное крыло ГУК · ауд\. 45/);
  assert.match(d('822л').detail, /8 этаж · УЛК · ауд\. 22/);
  assert.match(d('522т').detail, /5 этаж · Технологический корпус · ауд\. 22/);
  assert.match(d('304х').detail, /3 этаж · Химическая лаборатория · ауд\. 04/);
  assert.match(d('120т').detail, /1 этаж · Технологический корпус · ауд\. 20/);
  const a = d('404'), b = d('404ю');
  assert.notEqual(a.code, b.code);
  assert.match(a.detail, /ГУК · Северное крыло \/ центр/);
  assert.match(b.detail, /Южное крыло ГУК/);
  assert.match(core.decodeRoomNumber('К501', directory).detail, /Конгресс-центр/);
  assert.match(core.decodeRoomNumber('КХ501', directory).detail, /Инновационный хаб/);
  assert.match(core.decodeRoomNumber('501к', directory).detail, /Инжиниринговый центр/);
  assert.match(core.decodeRoomNumber('427B2', directory).detail, /Квантум Парк/);
});

test('поиск: 404 не подставляет 404ю; ИУ3/ИУ-3; 427 ю; Вход ГУК; столовая', () => {
  const s = (q) => core.searchEntries(q, plan, directory);
  assert.equal(s('404').entries.length, 0);
  assert.equal(s('404').decoded.code, '404');
  assert.equal(s('404ю').entries.length, 0);
  assert.equal(s('ИУ3').entries[0].entry.id, 'r:iu3');
  assert.equal(s('ИУ-3').entries[0].entry.id, 'r:iu3');
  assert.equal(s('427 ю').entries[0].entry.id, 'r:427ю');
  assert.equal(s('427Ю').entries[0].entry.id, 'r:427ю');
  assert.equal(s('ауд. 420').entries[0].entry.id, 'r:420');
  assert.equal(s('Вход ГУК').entries[0].entry.id, 'pl:entrance_bauman');
  assert.equal(s('2-я Бауманская').entries[0].entry.id, 'pl:entrance_bauman');
  assert.equal(s('501ю').entries.length, 0);
  assert.equal(s('501ю').decoded.code, '501ю');
  assert.equal(s('столовая').entries.length, 2);
  assert.equal(s('420').decoded, null);
});

test('URL: разбор и сериализация (маршрут и кампус)', () => {
  const u = core.parseUrlState('?scene=b&from=420&to=427%D1%8E&step=2&floor=4', plan, directory);
  assert.equal(u.scene, 'b');
  assert.equal(u.fromResolved.entry.id, 'r:420');
  assert.equal(u.toResolved.entry.id, 'r:427ю');
  assert.equal(u.step, 2);
  const qs = core.buildSearchString({ scene: 'a', mode: 'campus', campus: { view: '3d', building: 'atlas:15', level: 113, az: 22, el: 47, zoom: 1.2, faz: -20, ftilt: 52, fzoom: 1.5 } });
  assert.match(qs, /mode=campus/);
  assert.match(qs, /building=atlas%3A15/);
  assert.match(qs, /level=113/);
  assert.match(qs, /faz=-20/);
  assert.equal(core.parseUrlState('?from=501%D1%8E', plan, directory).fromResolved.decoded.code, '501ю');
});

test('сводка и formatVia', () => {
  assert.equal(core.routeSummary(route('r:420', 'r:427ю'), plan), 'ГУК · 4 этаж · 5 шагов');
  assert.equal(core.formatVia(['422', '424', '426', '428']), '422–428');
  assert.equal(core.formatVia(['429ю', '427ю', '425ю']), '429ю–425ю');
  assert.equal(core.formatVia(['430', '432']), '430, 432');
});
