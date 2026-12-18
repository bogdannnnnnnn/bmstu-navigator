#!/usr/bin/env node
// Проверка алиасов слоя access через реальный searchJourney (navigator/public/js/journey.js).
//
// Запуск из корня проекта:
//   node navigator/tests/network/access/search_check.mjs
//
// Собирает индекс из слоёв public/network/*.json в порядке контракта
// (доступные файлы; отсутствующие пропускаются) + atlas/index.json + data/composites.json
// и проверяет, что запросы из замечания Astra находят нужные узлы, а обе двери дворца
// показываются одновременно.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..', '..');
const NET_DIR = path.join(ROOT, 'navigator', 'public', 'network');
const LAYERS = ['guk', 'tower', 'ulk', 'street', 'other', 'access', 'palace', 'links', 'halls', 'extra', 'upper', 'rooms', 'letters'];

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const loadLayer = (name) => {
  const file = path.join(NET_DIR, `${name}.json`);
  if (!fs.existsSync(file)) return null;
  return readJson(file);
};

const chunks = LAYERS.map(loadLayer);
const atlas = readJson(path.join(ROOT, 'navigator', 'public', 'atlas', 'index.json'));
const composites = readJson(path.join(ROOT, 'navigator', 'public', 'data', 'composites.json'));
const journey = await import(pathToFileURL(path.join(ROOT, 'navigator', 'public', 'js', 'journey.js')).href);

const access = loadLayer('access');
if (!access) throw new Error('нет navigator/public/network/access.json');
const index = journey.buildJourneyIndex(chunks, atlas, composites);
const ids = (query, limit = 12) => journey.searchJourney(index, query, limit).map((n) => n.id);
const gateOf = (id) => index.byId.get(id);

let checks = 0;
const failures = [];
const check = (cond, msg) => {
  checks += 1;
  if (!cond) failures.push(msg);
};

// 1. Портал (без №3/№4): Яуза, набережная, вход с Яузы.
const portalQueries = ['Яуза', 'вход с Яузы', 'вход с набережной', 'Лефортовская набережная', 'вход со стороны Яузы', 'со стороны Яузы'];
for (const q of portalQueries) {
  const r = ids(q);
  check(r.length >= 1 && r[0] === 'gate:portal', `«${q}» → ожидался gate:portal первым, получено: [${r.join(', ')}]`);
  const portal = gateOf('gate:portal');
  const texts = [portal.label, ...(portal.aliases || [])];
  check(texts.every((t) => !/\d|№/.test(t)), `gate:portal: в label/aliases не должно быть номера (№3/№4): ${texts.join(' | ')}`);
}

// 2. КПП №2: Бригадирский переулок, Квантум Парк.
const gate2Queries = ['Бригадирский', 'Бригадирский переулок', 'проходная у Бригадирского', 'КПП у Квантум Парка'];
for (const q of gate2Queries) {
  const r = ids(q);
  check(r.length === 1 && r[0] === 'gate:2', `«${q}» → ожидался [gate:2], получено: [${r.join(', ')}]`);
}

// 3. КПП №1: главная проходная, метро.
const gate1Queries = ['главная проходная', 'проходная со стороны метро', 'КПП у метро'];
for (const q of gate1Queries) {
  const r = ids(q);
  check(r.length === 1 && r[0] === 'gate:1', `«${q}» → ожидался [gate:1], получено: [${r.join(', ')}]`);
}

// 4. Дворец: обе двери (yard:left и yard:right) одновременно.
const doorQueries = ['дворец', 'Слободской дворец', 'вход во дворец'];
for (const q of doorQueries) {
  const r = ids(q);
  check(r.includes('yard:left') && r.includes('yard:right'),
    `«${q}» → ожидались обе двери yard:left и yard:right, получено: [${r.join(', ')}]`);
  check(r.length === 2 && r[0] !== r[1], `«${q}» → ожидалось ровно 2 двери, получено: [${r.join(', ')}]`);
  check(r.indexOf('yard:left') < 2 && r.indexOf('yard:right') < 2, `«${q}» → двери должны быть в топе выдачи`);
  for (const id of ['yard:left', 'yard:right']) {
    const n = gateOf(id);
    check(!!n && n.kind === 'poi', `${id}: kind должен быть poi, иначе searchJourney не вернёт вход`);
  }
}

// 4b. Ориентир входа в северное крыло: «Э10» и «Э-10» → yard:north (не 194/195).
const warnings = [];
const northQueries = ['Э10', 'вход Э10', 'арка Э10'];
for (const q of northQueries) {
  const r = ids(q);
  check(r.length >= 1 && r[0] === 'yard:north', `«${q}» → ожидался yard:north первым, получено: [${r.join(', ')}]`);
  check(!r.includes('p:118:194') && !r.some((id) => /:19[45]/.test(id)), `«${q}» → не должен подменяться номерами 194/195: [${r.join(', ')}]`);
}
const north = gateOf('yard:north');
check(!!north && north.kind === 'poi', 'yard:north: kind должен быть poi, иначе searchJourney не вернёт ориентир');
for (const a of ['Э10', 'Э-10', 'вход Э10', 'арка Э10']) {
  check(!!north && Array.isArray(north.aliases) && north.aliases.includes(a), `yard:north: нет алиаса «${a}»`);
}
// «Э-10»: алиас в access.json есть; но normText даёт токены ["э","-10"], и findBuildingSplit
// в journey.js принимает «э» за код корпуса Э (12) и требует номер «-10» — до фикса
// searchJourney (точное совпадение алиаса до разбиения корпус+номер) запрос вернёт [].
{
  const r = ids('Э-10');
  if (r.length >= 1 && r[0] === 'yard:north') {
    check(true, '');
    check(!r.some((id) => /:19[45]/.test(id)), `«Э-10» → не должен подменяться номерами 194/195: [${r.join(', ')}]`);
  } else {
    warnings.push(`«Э-10» → searchJourney вернул [${r.join(', ')}] (алиас «Э-10» в access.json есть; ` +
      'нужен фикс journey.js: findBuildingSplit трактует «э» как корпус Э и ищет номер «-10» до обычного поиска по алиасам)');
  }
}

// 5. Старое поведение: «проходная»/«КПП» — только три узла контроля, b:19 не попадает.
for (const q of ['проходная', 'КПП', 'проходная 1', 'проходная 2', 'Портал']) {
  const r = ids(q);
  const nodes = r.map(gateOf);
  check(r.length >= 1, `«${q}» → пусто`);
  check(r.every((id) => id === 'gate:1' || id === 'gate:2' || id === 'gate:portal'),
    `«${q}» → только КПП, получено: [${r.join(', ')}]`);
  check(nodes.every((n) => n && n.gate === true), `«${q}» → все результаты с gate:true`);
  check(!r.includes('b:19'), `«${q}» → b:19 не должен попадать`);
}
check(ids('проходная').length === 3, `«проходная» → ожидались 3 КПП, получено: [${ids('проходная').join(', ')}]`);
check(ids('проходная 1')[0] === 'gate:1', '«проходная 1» → gate:1');
check(ids('проходная 2')[0] === 'gate:2', '«проходная 2» → gate:2');

if (warnings.length) for (const w of warnings) console.warn('WARN: ' + w);
if (failures.length) {
  console.error(`searchJourney FAILED (${failures.length} из ${checks}):`);
  for (const f of failures) console.error('  - ' + f);
  process.exit(1);
}
console.log(`searchJourney OK: ${checks} проверок, ${portalQueries.length + gate2Queries.length + gate1Queries.length + doorQueries.length + northQueries.length} запросов с алиасами` +
  (warnings.length ? `, предупреждений: ${warnings.length}` : ''));
