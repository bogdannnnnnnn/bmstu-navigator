// Интеграционные проверки UI сети/масок/клубного корпуса (node --test tests/).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sheetMaskPolicy, validateInteriorData } from '../public/js/floor3d.js';
import { buildJourneyIndex, searchJourney, planJourney } from '../public/js/journey.js';
import * as core from '../public/js/core.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const plan = JSON.parse(read('public/data/plan.json'));

test('маска slab: одиночный лист — скан целиком; составной — маска только для перекрытий; ручные 3D неизменны', () => {
  assert.deepEqual(sheetMaskPolicy(1, false), { maskScan: false, fullRect: true, manual3d: false });
  assert.deepEqual(sheetMaskPolicy(1, true), { maskScan: false, fullRect: true, manual3d: true });
  assert.deepEqual(sheetMaskPolicy(3, true), { maskScan: true, fullRect: false, manual3d: true });
  const f3 = read('public/js/floor3d.js');
  assert.match(f3, /singleSheet \? \[fullRect\(part\)\] : part\.slabs/);
  assert.match(f3, /if \(norm\.parts\.length === 1\) \{/); // canvas fallback: полный прямоугольник без ctx.clip
  assert.match(f3, /fullScanUrl|sheetMaskPolicy/);
});

test('UI: единый поиск, «Через», «Отсюда/Сюда», «Весь чертёж», journey-map и setInsets подключены', () => {
  const app = read('public/js/app.js');
  const html = read('public/index.html');
  for (const s of ["from './journey.js'", 'NET_FILES', 'unifiedItems', 'planJourney', 'data-bld-route', 'data-via-del', 'btn-via-add', 'journey-root', 'Весь чертёж', 'atlas/full/', 'setInsets', 'onRoomAction', 'routeForRoom', 'netRoomsForSheet']) {
    assert.ok(app.includes(s) || html.includes(s), `нет фрагмента: ${s}`);
  }
  assert.ok(html.includes('id="input-via"') && html.includes('id="journey-root"'));
  assert.ok(fs.existsSync(path.join(root, 'public/js/journey-map.js')));
});

test('Дом физики · Клубный корпус: совместное имя, плоская подсветка кровли, без legacy-дубля и тех. путей', () => {
  const sl = JSON.parse(read('public/data/site-layout.json'));
  const b17 = sl.buildings.find((b) => b.atlasId === 17);
  assert.equal(b17.name, 'Клубный корпус'); // данные site-layout не переименовываем
  const c3 = read('public/js/campus3d.js');
  const c2 = read('public/js/campus.js');
  const app = read('public/js/app.js');
  for (const src of [c3, c2]) {
    assert.ok(src.includes('Дом физики · Клубный корпус'), 'нет совместной подписи на карте');
    assert.ok(src.includes('CLUB_ROOF_QUAD'));
    assert.ok(src.includes('[4.5, -117]') && src.includes('[52.7, -100.45]') && src.includes('[45.3, -78.5]') && src.includes('[-3.1, -96.7]'));
    assert.ok(!src.includes('Клубный корпус · стр. 2'), 'старая раздельная подпись');
  }
  // Новая геометрия: подсветка Дома физики «драпируется» по фактическому профилю кровли Северного крыла
  // (скос + площадка внутри CLUB_ROOF_QUAD), а не плоским квадом на фиксированной высоте; второй объём запрещён.
  assert.ok(c3.includes('CLUB_ROOF_Y') && /CLUB_ROOF_Y\s*=\s*byKey\.get\('atlas:21'\)\.roof\.topY/.test(c3), 'высота подсветки привязана к фактической кровле Северного крыла');
  assert.ok(c3.includes('function clubHighlightGeometry') && /function clubHighlightGeometry[\s\S]{0,900}pointInRing\(x, z, q\) \? roofHeightAt\(plans, baseY, rise, x, z\) : null/.test(c3), 'подсветка клуба повторяет рельеф кровли (draped) в пределах CLUB_ROOF_QUAD');
  assert.ok(!/new THREE\.Mesh\([^\n]*roofGeometry\(\[\{ outer: CLUB_ROOF_QUAD/.test(c3), 'нет плоского квада-подсветки на фиксированной высоте');
  assert.ok(/} else if \(id === 17\) \{[\s\S]{0,400}?\} else if \(id === 3\) \{/.test(c3) && !/} else if \(id === 17\) \{[\s\S]{0,400}?wallsGeometry/.test(c3), 'для Дома физики не строится отдельный объём/стены');
  assert.ok(!c3.includes('SphereGeometry(1.5'), 'у клуба не должно быть отдельной точки-маркера');
  assert.ok(c2.includes("pathOf(CLUB_ROOF_QUAD)") && c2.includes('data-club-roof'));
  // legacy-запись pl:dom_fiziki удалена из plan.json и build_plan.py
  assert.ok(!plan.rooms.some((r) => r.id === 'pl:dom_fiziki'));
  assert.ok(!(plan.places || []).some((x) => x.id === 'pl:dom_fiziki' || x.title === 'Дом физики'));
  assert.ok(!read('tools/build_plan.py').includes('pl:dom_fiziki'));
  // каталог/панель: совместное имя, без «отдельной точки, не это название»
  assert.ok(app.includes("'Клубный корпус · Дом физики'"));
  assert.ok(app.includes('Дом физики · Клубный корпус'));
  assert.ok(!app.includes('не это название'));
  assert.ok(!app.includes('в размеченной сети (network/*.json)'));
  assert.ok(!app.includes('found[0] || null'));
  assert.ok(!app.includes('Файл /atlas/index.json'));
  // кампусный поиск: сетевые room/poi открывают лист (showNodeOnPlan), здание — карточку; без маршрута 420
  assert.ok(app.includes('showNodeOnPlan(n.id)'));
  assert.ok(app.includes('catalogItemForNetBuilding'));
  assert.ok(app.includes('legacyDupOfNet'));
});

test('сеть: реальные 5 JSON (если уже есть) — контрольные пары по настоящему графу', (t) => {
  const files = ['guk', 'tower', 'ulk', 'street', 'other'];
  const present = files.filter((f) => fs.existsSync(path.join(root, `public/network/${f}.json`)));
  if (present.length < 5) { t.skip(`network: готово ${present.length}/5 (${present.join(', ')})`); return; }
  const chunks = files.map((f) => JSON.parse(read(`public/network/${f}.json`)));
  const atlas = JSON.parse(read('public/atlas/index.json'));
  const comp = JSON.parse(read('public/data/composites.json'));
  const idx = buildJourneyIndex(chunks, atlas, comp);
  const idBy = (q, kind) => { const n = searchJourney(idx, q, 10).find((x) => x.kind === kind && x.label === q); return n ? n.id : null; };
  const check = (ids, expect) => {
    const res = planJourney(idx, ids, {});
    assert.ok(expect.includes(res.status), `${ids.join(' → ')}: статус ${res.status} (${res.message})`);
    return res;
  };
  const i420 = idBy('420', 'room'), i420u = idBy('420ю', 'room');
  const i1015 = idBy('1015л', 'room'), i822 = idBy('822л', 'room');
  const i427 = idBy('427ю', 'room');
  if (i420 && i420u) check([i420, i420u], ['ok']);
  if (i1015 && i822) { const r = check([i1015, i822], ['ok']); assert.ok(r.steps.some((s) => s.kind === 'stairs')); }
  if (idx.byId.has('b:19') && idx.byId.has('b:20')) {
    check(['b:19', 'b:20'], ['ok']);
    if (idx.byId.has('b:47')) check(['b:47', 'b:19', 'b:20'], ['ok']);
  }
  if (i427 && i1015) check([i427, i1015], ['ok', 'partial']); // честно: зависит от полноты разметки
});

test('P0: номер на плане — только узлы сети листа; маршрут по точному id; без глобального поиска и «аудитория»', () => {
  const f3 = read('public/js/floor3d.js');
  const app = read('public/js/app.js');
  assert.match(f3, /ТОЛЬКО узлы сети данного листа/);
  assert.match(f3, /function matchRoom\(ref\)/);
  const r0 = app.indexOf('function routeForRoom(');
  const r1 = app.indexOf('function netBuildingNode(', r0);
  assert.ok(r0 > 0 && r1 > r0);
  const body = app.slice(r0, r1);
  assert.ok(body.includes('byId.get(String(nodeId))'));
  assert.ok(!body.includes('searchJourney'), 'routeForRoom не должен искать по имени глобально');
  assert.ok(!/Аудитория \$\{it\.r\.name\}/.test(f3));
  assert.ok(app.includes('План с чертежа'));
  assert.ok(!app.includes('стены и двери не размечались'));
  assert.ok(app.includes('planBadgesHtml') && app.includes('Только на плане'));
  assert.ok(!app.includes('__p = prio(x.node)'), 'поиск не должен пересортировывать выдачу journey.js');
});

test('поиск сети: приоритетные примеры и Дом физики на листе 67 (если network/tower.json обновлён)', (t) => {
  const files = ['guk', 'tower', 'ulk', 'street', 'other'];
  if (!files.every((f) => fs.existsSync(path.join(root, `public/network/${f}.json`)))) { t.skip('network ещё не готов'); return; }
  const chunks = files.map((f) => JSON.parse(read(`public/network/${f}.json`)));
  const atlas = JSON.parse(read('public/atlas/index.json'));
  const comp = JSON.parse(read('public/data/composites.json'));
  const idx = buildJourneyIndex(chunks, atlas, comp);
  const dom = idx.byId.get('poi:67:dom-fiziki');
  if (!dom) { t.skip('tower.json ещё не обновлён владельцем'); return; }
  assert.equal(dom.sheet, 67);
  assert.equal(dom.building, 17);
  assert.equal(dom.access, 'plan');
  assert.equal(dom.kind, 'poi');
  assert.ok(!idx.byId.has('poi:76:dom-fiziki'));
  const first = (q) => { const r = searchJourney(idx, q, 8)[0]; return r || null; };
  for (const q of ['Дом физики', 'Клубный корпус']) {
    const n = first(q);
    assert.ok(n && n.id === 'poi:67:dom-fiziki', `${q} → ${n && n.id}`);
  }
  const ex = [['Казармы 117', 185, '117'], ['БМ 404', 155, '404'], ['1015л', 99, '1015л']];
  for (const [q, sheet, label] of ex) {
    const n = searchJourney(idx, q, 8).find((x) => x.sheet === sheet && x.label === label);
    assert.ok(n, `${q} должен находить лист ${sheet} (${label})`);
    const top = first(q);
    assert.ok(top && top.sheet === sheet, `${q}: первым должен быть лист ${sheet}, а не ${top && top.sheet}`);
  }
});

test('P0: метки листа очищаются полностью, селектор синхронизирован, Дом физики — POI листа 67, нет связи — целевой план', () => {
  const f3 = read('public/js/floor3d.js');
  const app = read('public/js/app.js');
  assert.ok(f3.includes('function clearLabelEls()'));
  assert.ok(!f3.includes('while (labelsEl.firstChild && labelsEl.firstChild !== roomPop)'));
  assert.ok(app.includes('function syncRoomPick(roomId)'));
  assert.ok(app.includes("['room', 'poi'].includes(n.kind)"));
  assert.ok(app.includes('function journeyPlanFallback()'));
  assert.ok(app.includes('function journeyStageActive()'));
  assert.ok(app.includes('Между Северным крылом и Слободским дворцом. Ориентир на втором этаже — круглый холл рядом с 249.3–249.6.'));
  assert.ok(!app.includes('≈ 24, −95'));
  // одиночный poi листа 67 проходит в netRooms и получает фокус как комната
  const src = app.slice(app.indexOf('function netRoomsForSheet'), app.indexOf('function applyRouteSide'));
  assert.ok(src.includes("['room', 'poi']"));
});
