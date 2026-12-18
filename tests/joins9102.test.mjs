// Интеграция производных листов сборки 9102 (ГУК, 2 этаж): единый путь sheetImageUrl(levelId, compositeId)
// и изоляция от остальных листов и сборок. Пиксельные проверки — tests/atlas/test_joins9102.py.
// Запуск: node --test navigator/tests/joins9102.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  sheetImageUrl, sheetCompositeUrl, JOIN_9102_ID, JOIN_9102_LEVELS, SCHEME_SHEETS, isSchemeSheet,
} from '../public/js/atlas-api.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const nav = path.resolve(here, '..');
const read = (rel) => fs.readFileSync(path.join(nav, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(nav, rel));

test('sheetImageUrl(levelId, compositeId): производные plans/9102/{64,119,106}.webp только для сборки 9102', () => {
  assert.equal(JOIN_9102_ID, 9102);
  assert.deepEqual([...JOIN_9102_LEVELS], [64, 106, 119]);
  // 9102 (числом и строкой): три листа стыков — производные
  for (const lvl of [64, 106, 119]) {
    assert.equal(sheetImageUrl(lvl, 9102), `plans/9102/${lvl}.webp`, `лист ${lvl} в 9102`);
    assert.equal(sheetImageUrl(String(lvl), '9102'), `plans/9102/${lvl}.webp`, `лист ${lvl} строкой в 9102`);
    assert.equal(sheetCompositeUrl(lvl), `plans/9102/${lvl}.webp`);
    // без второго аргумента и с чужими сборками — прежний оригинал atlas/{id}.webp
    assert.equal(sheetImageUrl(lvl), `atlas/${lvl}.webp`, `одиночный лист ${lvl}`);
    for (const other of [undefined, null, '', 0, 9101, 9103, 9104, 9105, '9101', '9100', 'plans']) {
      assert.equal(sheetImageUrl(lvl, other), `atlas/${lvl}.webp`, `лист ${lvl}, сборка ${JSON.stringify(other)} — оригинал`);
    }
  }
  // прочие листы внутри 9102 не подменяются
  for (const lvl of [76, 67, 77, 1061, 640, 1190]) {
    assert.equal(sheetImageUrl(lvl, 9102), `atlas/${lvl}.webp`, `лист ${lvl} вне производных`);
  }
  // лист 120 (ручная схема) сохраняет приоритет и в 9102, и без сборки
  assert.deepEqual([...SCHEME_SHEETS], [120]);
  assert.equal(sheetImageUrl(120, 9102), 'plans/120.svg');
  assert.equal(sheetImageUrl('120'), 'plans/120.svg');
  assert.equal(isSchemeSheet(120), true);
  assert.equal(sheetImageUrl(121, 9102), 'atlas/121.webp');
  assert.equal(sheetImageUrl(9102, 9102), 'atlas/9102.webp', 'сам id сборки как лист не подменяется');
});

test('изоляция: литерал plans/9102 есть только в atlas-api.js; app.js передаёт id сборки, journey-map.js — id части', () => {
  const api = read('public/js/atlas-api.js');
  assert.ok(api.includes('plans/${JOIN_9102_ID}/'), 'atlas-api.js строит путь plans/9102/{id}.webp');
  assert.ok(api.includes('Number(compositeId) === JOIN_9102_ID'), 'второй аргумент сравнивается с 9102');
  assert.ok(!/atlas\/full\/9102/.test(api), 'архивных ссылок на 9102 нет');
  // ни один другой модуль приложения не содержит литерала «plans/9102»
  const jsFiles = fs.readdirSync(path.join(nav, 'public', 'js')).filter((f) => f.endsWith('.js') && f !== 'atlas-api.js');
  for (const f of jsFiles) {
    const src = read(`public/js/${f}`);
    assert.ok(!src.includes('plans/9102'), `${f}: нет прямого литерала plans/9102`);
  }
  // app.js (ветка сборки, 2D и 3D через общий floorViewer): sheetImageUrl(p.level, Number(comp.id)); одиночный лист — без 2-го аргумента
  const app = read('public/js/app.js');
  assert.ok(app.includes('imageUrl: sheetImageUrl(p.level, Number(comp.id))'), 'app.js передаёт числовой id сборки');
  assert.equal((app.match(/imageUrl:\s*sheetImageUrl\(/g) || []).length, 2, 'app.js: обе ветки через sheetImageUrl');
  assert.ok(app.includes('imageUrl: sheetImageUrl(levelId)'), 'одиночный лист — прежний вызов');
  // journey-map.js: части сборки получают id сборки (comp.id), одиночный лист — без него
  const jm = read('public/js/journey-map.js');
  assert.equal((jm.match(/href:\s*sheetImageUrl\(pi\.level, comp\.id != null \? comp\.id : level\)/g) || []).length, 1, 'journey-map.js: части склейки — с id сборки');
  assert.ok(jm.includes('href: sheetImageUrl(level)'), 'journey-map.js: одиночный лист — прежний вызов');
  assert.equal((jm.match(/href:\s*sheetImageUrl\(/g) || []).length, 2, 'journey-map.js: ровно два href через sheetImageUrl');
});

test('файлы производных: ровно 64/106/119.webp, lossless WebP (VP8L), не пустые; сборка 9102 не менялась', () => {
  const dir = path.join(nav, 'public', 'plans', '9102');
  assert.ok(fs.existsSync(dir), 'каталог public/plans/9102 существует');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['106.webp', '119.webp', '64.webp'], 'в каталоге только три производных листа 9102');
  for (const lvl of [64, 106, 119]) {
    const p = path.join(dir, `${lvl}.webp`);
    const buf = fs.readFileSync(p);
    assert.ok(buf.length > 200000, `${lvl}.webp: не пустой (${buf.length} байт)`);
    assert.equal(buf.toString('latin1', 0, 4), 'RIFF', `${lvl}.webp: RIFF`);
    assert.equal(buf.toString('latin1', 8, 12), 'WEBP', `${lvl}.webp: WEBP`);
    assert.equal(buf.toString('latin1', 12, 16), 'VP8L', `${lvl}.webp: lossless-поток VP8L`);
    assert.ok(buf.includes(Buffer.from('VP8L')), `${lvl}.webp: чанк VP8L присутствует`);
    const orig = fs.readFileSync(path.join(nav, 'public', 'atlas', `${lvl}.webp`));
    assert.ok(!orig.equals(buf), `${lvl}.webp: производная отличается от оригинала`);
  }
  // исходники генератора на месте
  assert.ok(exists('tools/atlas/joins9102/build_joins9102.py'), 'генератор build_joins9102.py');
  assert.ok(exists('tools/atlas/joins9102/README.md'), 'README генератора');
  // matrices/composites.json не переписывались под производные: 9102 по-прежнему ссылается на atlas-уровни
  const comp = JSON.parse(read('public/data/composites.json'));
  const c9102 = comp.composites.find((c) => c.id === 9102);
  assert.deepEqual(c9102.parts.map((p) => p.level), [119, 76, 106, 64, 67], 'состав 9102 прежний');
  assert.deepEqual(c9102.parts.find((p) => p.level === 64).offset, [86.25, 0]);
  assert.equal(c9102.parts.find((p) => p.level === 64).rotate, 180);
  assert.equal(c9102.parts.find((p) => p.level === 64).scale, 4.075);
  // маршрутная сеть ссылается на те же листы 64/106/119 (сборка 9102), а не на plans/9102
  for (const f of fs.readdirSync(path.join(nav, 'public', 'network')).filter((x) => x.endsWith('.json'))) {
    assert.ok(!read(`public/network/${f}`).includes('plans/9102'), `network/${f}: без ссылок на plans/9102`);
  }
});
