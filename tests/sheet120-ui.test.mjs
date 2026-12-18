// Проверки UI листа 120 (южное крыло, 3 этаж) и сборки 9103:
// ссылки на чертёж/архивное фото, спокойные подписи и легенда, выбор «Номер на плане»,
// 2D-оверлей только вблизи/у выбранного, 3D-имена и клики, отсутствие «?» и «339ю — ориентир».
// Запуск: node --test navigator/tests/sheet120-ui.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  sheetImageUrl, sheetPlanUrl, sheetArchivePhotoUrl, isSchemeSheet, shouldProbeFullScan,
  SCHEME_SHEETS, SCHEME120_FOOTPRINT, scheme120FootprintCommon,
} from '../public/js/atlas-api.js';
import {
  scheme120LabelVisible, scheme120LabelMode, SCHEME120_NEAR_ZOOM, SCHEME120_NEAR_PX, SCHEME120_READABLE_PX,
  parseAcademicLabels, academicLabelWidthFactor, collectLabels, normalizeLevel,
} from '../public/js/floor3d.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const app = read('public/js/app.js');
const f3 = read('public/js/floor3d.js');
const jm = read('public/js/journey-map.js');
const css = read('public/css/app.css');
const html = read('public/index.html');

const LEGEND = 'Крупно — номера аудиторий. Дробь — инвентарный номер и площадь. Размеры в метрах.';
const OLD_PHRASES = [
  '339ю — ориентир',
  'Это не номера аудиторий',
  'Над чертой — инвентарный номер',
  'Вручную сделано только',
  'Схема сборки',
  'Схема · лист 120',
  'масштаб 1.64',
  'шов с высоткой на месте',
  'Схема восстановлена по чертежу',
  'План восстановлен по фото',
  'Знаком „?“ отмечены помещения',
  'На плане южного крыла пока нет номеров аудиторий',
  'Все помещения подписаны',
];

test('URL листа 120: единая функция sheetImageUrl; архивное фото — только explicit-ссылкой, без фонового HEAD', () => {
  assert.deepEqual([...SCHEME_SHEETS], [120]);
  assert.equal(isSchemeSheet(120), true);
  assert.equal(isSchemeSheet('120'), true);
  assert.equal(isSchemeSheet(121), false);
  assert.equal(sheetImageUrl(120), 'plans/120.svg');
  assert.equal(sheetImageUrl(121), 'atlas/121.webp');
  assert.equal(sheetPlanUrl(120), 'plans/120.svg');
  assert.equal(sheetArchivePhotoUrl(120), 'atlas/full/120.webp');
  // Фоновая проверка архива HEAD: 120 — никогда; обычные одиночные листы — да; сборки — нет.
  assert.equal(shouldProbeFullScan(120, false), false, '120: без HEAD /atlas/full/120.webp при загрузке');
  assert.equal(shouldProbeFullScan('120', false), false);
  assert.equal(shouldProbeFullScan(121, false), true);
  assert.equal(shouldProbeFullScan(9103, true), false);
  assert.equal(shouldProbeFullScan(9104, true), false);
  assert.ok(app.includes('shouldProbeFullScan(levelId, isCompositeLevel)'), 'app.js использует общую проверку');
  const scanCall = app.indexOf('checkFullScan(levelId).then');
  assert.ok(scanCall > 0 && app.slice(Math.max(0, scanCall - 160), scanCall).includes('shouldProbeFullScan'), 'checkFullScan вызывается только под условием');
  // 3 непересекающихся прямоугольника 120 (локальные x0,y0,x1,y1), не весь bbox.
  assert.deepEqual(SCHEME120_FOOTPRINT.map((r) => [...r]), [[0, 380, 3954, 3512], [3180, 0, 3954, 380], [3954, 0, 3995, 950]]);
  const common = scheme120FootprintCommon({ ox: 460, oy: 6471.42, scale: 1.64 });
  assert.deepEqual(common.map((r) => [Number(r.x0.toFixed(2)), Number(r.y0.toFixed(2)), Number(r.x1.toFixed(2)), Number(r.y1.toFixed(2))]), [
    [460, 7094.62, 6944.56, 12231.1],
    [5675.2, 6471.42, 6944.56, 7094.62],
    [6944.56, 6471.42, 7011.8, 8029.42],
  ]);
  // Приложение/3D/маршрут берут картинку только из sheetImageUrl; литерала фото 120 нет.
  for (const [name, src] of [['app.js', app], ['floor3d.js', f3], ['journey-map.js', jm]]) {
    assert.ok(!/atlas\/120\.webp/.test(src), `${name}: atlas/120.webp не используется как изображение`);
  }
  assert.ok(!/atlas\/full\/120\.webp/.test(app + f3 + jm), 'прямой литерал архива 120 только в atlas-api.js');
  assert.ok(/atlas\/full\/120\.webp/.test(read('public/js/atlas-api.js')), 'atlas-api.js содержит URL архива 120');
  assert.equal((app.match(/imageUrl:\s*sheetImageUrl\(/g) || []).length, 2, 'app.js: imageUrl через sheetImageUrl в обоих ветках');
  assert.ok(!/imageUrl:\s*levelImageUrl\(/.test(app), 'старый levelImageUrl в app.js не используется');
  assert.equal((jm.match(/href:\s*sheetImageUrl\(/g) || []).length, 2, 'journey-map.js: href через sheetImageUrl');
  assert.ok(!/href:\s*`atlas\/\$\{/.test(jm), 'journey-map.js: нет прямых webp-шаблонов');
});

test('App: карточки 120 и 9103 — новая легенда, без «339ю — ориентир» и «?»; ссылки доступного размера', () => {
  for (const text of [
    'Южное крыло · 3 этаж',
    LEGEND,
    'Чертёж ↗',
    'PDF А1 ↗',
    'Исходное фото ↗',
    'Номер на плане',
    'Показать',
    'Отсюда',
    'Сюда',
  ]) {
    assert.ok(app.includes(text), `app.js: нет текста «${text}»`);
  }
  for (const banned of OLD_PHRASES) {
    assert.ok(!app.includes(banned), `app.js: устаревший текст «${banned}» должен быть убран из UI`);
  }
  assert.ok(app.includes(`const SCHEME120_LEGEND = '${LEGEND}';`), 'единая константа легенды 120');
  assert.ok(app.includes('sheetPlanUrl(120)') && app.includes('sheetArchivePhotoUrl(120)'), 'ссылки 120 через atlas-api');
  assert.ok(/fullBtn = \(singleSheetView && !isSchemeSheet\(levelNum\)\)/.test(app), 'для 120 нет кнопки «Весь чертёж»');
  assert.ok(app.includes('Весь чертёж ↗'), 'для остальных листов «Весь чертёж» сохранён');
  // Счётчик номеров берёт только подтверждённые метки (для 120 это 43 именованные комнаты).
  assert.equal((app.match(/netRoomCount \+= nr\.filter\(\(r\) => !r\.uncertain\)\.length/g) || []).length, 2, 'netRoomCount только по подтверждённым');
  assert.ok(!app.includes('netRoomCount += nr.length'), 'старый счёт всех меток убран');
  // Одиночный 120: легенда + выбор номера + подсказка клика + ссылки (в т.ч. на оригинал).
  const singleBranch = app.slice(app.indexOf('if (singleIs120) {'), app.indexOf('} else if (compHas120) {'));
  assert.ok(singleBranch.includes('${SCHEME120_LEGEND}'), 'карточка 120: легенда о крупных номерах и дроби (через общую константу)');
  assert.ok(!singleBranch.includes('ориентир'), 'карточка 120: без старого ориентира 339ю');
  assert.ok(!/все\s+(?:комнаты|помещения|аудитории)/i.test(singleBranch), 'карточка 120 не обещает все комнаты');
  assert.ok(singleBranch.includes('pickRow'), 'карточка 120: строка выбора «Номер на плане»');
  assert.ok(singleBranch.includes('schemeLinks'), 'ссылки на чертёж и оригинал');
  const linksBlock = app.slice(app.indexOf('const schemeLinks ='), app.indexOf('const fullBtn ='));
  assert.ok(linksBlock.includes('Чертёж ↗') && linksBlock.includes('Исходное фото ↗') && linksBlock.includes('sheetPlanUrl(120)') && linksBlock.includes('sheetArchivePhotoUrl(120)'), 'ссылки на чертёж и оригинал');
  // PDF А1: строго между чертежом и фото, относительный путь plans/120.pdf, доступное имя, без фоновых запросов.
  const iPlan = linksBlock.indexOf('Чертёж ↗');
  const iPdf = linksBlock.indexOf('PDF А1 ↗');
  const iPhoto = linksBlock.indexOf('Исходное фото ↗');
  assert.ok(iPlan > 0 && iPlan < iPdf && iPdf < iPhoto, 'PDF А1 ↗ между «Чертёж ↗» и «Исходное фото ↗»');
  assert.equal((linksBlock.match(/<a class="cc-link"/g) || []).length, 3, 'три ссылки в одном блоке .cc-links-row');
  const rowOpen = '<div class="cc-links-row">';
  const linksRow = linksBlock.slice(linksBlock.indexOf(rowOpen) + rowOpen.length, linksBlock.indexOf('</div>'));
  assert.equal((linksRow.match(/<div\b/g) || []).length, 0, 'три ссылки одной строкой разметки, без обёрток-строк');
  assert.ok(linksRow.includes('href="plans/120.pdf"'), 'PDF 120: относительный путь plans/120.pdf как у SVG');
  assert.ok(!/href="(?:\/|https?:)/i.test(linksRow), 'PDF 120 и ссылки листа 120: относительные URL');
  assert.ok(linksBlock.includes('aria-label="План южного крыла, 3 этаж, PDF для печати на А1"'), 'доступное название PDF А1');
  assert.equal((app + html).split('plans/120.pdf').length - 1, 1, 'PDF 120 упомянут только явной ссылкой (без preload/fetch/HEAD)');
  assert.ok(!/(?:preload|fetch\s*\(|\.HEAD\b|new\s+Image\s*\()[^\n]{0,120}plans\/120\.pdf/.test(app + html), 'PDF 120 не запрашивается фоном');
  // 9103: один блок «Южное крыло» с легендой и ссылками; compNote о «5 частях» не дублируется.
  const compStart = app.indexOf('if (compHas120) {', app.indexOf('let compHtml'));
  assert.ok(compStart > 0, 'ветка compHas120 в сборке карточки');
  const compBlock = app.slice(compStart, app.indexOf('} else if (sheetOf', compStart));
  const elseIdx = compBlock.indexOf('} else {');
  assert.ok(elseIdx > 0, 'у сборки есть ветка для остальных compNote');
  const ifPart = compBlock.slice(0, elseIdx);
  const elsePart = compBlock.slice(elseIdx);
  assert.ok(ifPart.includes('<div class="cc-label">Южное крыло</div>'));
  assert.ok(ifPart.includes('schemeLinks') && ifPart.includes('${SCHEME120_LEGEND}'), '9103: легенда 120 в блоке «Южное крыло»');
  assert.ok(!ifPart.includes('ориентир'), '9103: без старого ориентира 339ю');
  assert.ok(!ifPart.includes('compNote'), 'для 9103 общий compNote с «5 частями» не выводится');
  assert.ok(elsePart.includes('compNote(comp)'), 'для остальных сборок compNote сохранён');
  // 9103: легенда не дублируется в planLegend; там только выбор номера и подсказка.
  const legendPart = app.slice(app.indexOf("if (singleIs120) {\n        planLegend"), app.indexOf('} else if (f.manual) {'));
  assert.ok(legendPart.includes('} else if (compHas120) {'));
  const compLegend = legendPart.slice(legendPart.indexOf('} else if (compHas120) {'), legendPart.indexOf('} else if (f.manual) {'));
  assert.ok(compLegend.includes('planLegend = `${pickRow}'), '9103: pickRow в planLegend');
  assert.ok(!compLegend.includes('SCHEME120_LEGEND'), '9103: легенда не повторяется в planLegend');
  assert.ok(!compLegend.includes('planLegend = \'\';'), '9103: старая пустая легенда заменена выбором номера');
  // Строка выбора: select «Номер на плане» + кнопка «Показать»; значения — реальные id сети.
  const pickBlock = app.slice(app.indexOf('const roomsForPick = f.manual'), app.indexOf('if (singleIs120) {', app.indexOf('const roomsForPick = f.manual')));
  assert.ok(pickBlock.includes('floorViewer.getRooms'), 'список комнат из getRooms');
  assert.ok(pickBlock.includes('.sort((a, b) => a.name.localeCompare(b.name'), 'естественная сортировка по имени');
  assert.ok(pickBlock.includes('<option value="${esc(r.id)}">${esc(r.name)}</option>'), 'value — id сети, текст — имя с карты');
  assert.ok(pickBlock.includes('id="floor-room-pick"') && pickBlock.includes('aria-label="Номер на плане"'), 'доступный селектор');
  assert.ok(pickBlock.includes('data-show-room-pick>Показать</button>'), 'кнопка «Показать»');
  const showHandler = app.slice(app.indexOf("if (e.target.closest('[data-show-room-pick]'))"), app.indexOf("if (e.target.closest('[data-open-route]'))"));
  assert.ok(showHandler.includes('floorViewer.showRoom(sel.value)'), '«Показать» вызывает showRoom по реальному id');
  // Селектор остальных ручных листов по-прежнему строится из getRooms (без «?»).
  assert.ok(/floorViewer\.getRooms && floorViewer\.getRooms\(\)/.test(app));
  const getRoomsSrc = f3.slice(f3.indexOf('function getRooms()'), f3.indexOf('function getSelectedRoom()'));
  assert.ok(getRoomsSrc.includes('!r.uncertain'), 'getRooms исключает «?»');
  assert.ok(getRoomsSrc.includes("!== '?'"), 'getRooms исключает текстовый «?»');
  assert.ok(getRoomsSrc.includes('return { id: r.id || r.name, name: disp ? disp.text : r.name'), 'getRooms отдаёт реальный id сети');
  // Ссылки — доступная область не меньше 36px.
  const linkRule = css.slice(css.indexOf('.cc-link {'), css.indexOf('.cc-link:hover'));
  assert.match(linkRule, /min-height:\s*36px/);
  assert.match(linkRule, /min-width:\s*36px/);
});

test('120 в 2D: оверлей по data-x/y/size из 120.svg — читаемый номер прозрачной кнопкой, мелкий компактной меткой; 3D прежний', () => {
  // Разбор реального 120.svg: 43 напечатанных учебных номера из #academic-labels [data-label].
  const svg = read('public/plans/120.svg');
  const acad = parseAcademicLabels(svg);
  assert.equal(acad.size, 43, 'из 120.svg разобраны все 43 подписи #academic-labels');
  const a300 = acad.get('300аю');
  assert.deepEqual(a300, { label: '300аю', x: 362.76, y: 550, size: 26 });
  assert.deepEqual(acad.get('320.1ю'), { label: '320.1ю', x: 1553, y: 3211.5, size: 26 });
  assert.deepEqual(acad.get('325юв'), { label: '325юв', x: 2324.64, y: 2554.59, size: 17 });
  assert.equal(acad.get('столовая').size, 32);
  assert.equal(acad.get('345').size, 32);
  assert.equal(acad.get('ж').x, 928.5);
  // Это координаты напечатанной подписи, а не центроид полигона комнаты (300аю: 550 vs 580.748).
  const inter = JSON.parse(read('public/interiors/120.json'));
  const room300 = inter.rooms.find((r) => r.name === '300аю');
  assert.ok(room300 && Math.abs(room300.center[1] - a300.y) > 20, 'data-y напечатанного номера не равен центроиду');
  // Разбор ограничен группой #academic-labels: чужие data-label не попадают.
  assert.equal(parseAcademicLabels('<svg><g data-label="X" data-x="1" data-y="2" data-size="9"></g></svg>').size, 0);
  assert.equal(parseAcademicLabels('<svg><g id="academic-labels"><g data-label="A1" data-x="5" data-y="6" data-size="26"></g></g><g id="other"><g data-label="B2" data-x="1" data-y="2" data-size="9"></g></g></svg>').size, 1);
  // Ширина печатного номера в долях data-size и порог читаемости ≈12 px.
  assert.equal(SCHEME120_READABLE_PX, 12);
  assert.equal(scheme120LabelMode(11.9), 'small');
  assert.equal(scheme120LabelMode(12), 'hotspot');
  assert.equal(scheme120LabelMode(19.6), 'hotspot');
  assert.equal(scheme120LabelMode(NaN), 'small');
  assert.ok(Math.abs(academicLabelWidthFactor('300ю') - 2.4) < 1e-9);
  assert.ok(Math.abs(academicLabelWidthFactor('320.1ю') - 3.3) < 1e-9);
  assert.ok(academicLabelWidthFactor('Ж') < 0.5);
  // Запасное правило приближения сохранено для случая недоступного SVG.
  assert.equal(SCHEME120_NEAR_ZOOM, 2);
  assert.equal(SCHEME120_NEAR_PX, 30);
  assert.equal(scheme120LabelVisible(1, 120, '2d', false), false);
  assert.equal(scheme120LabelVisible(2, 30, '2d', false), true);
  assert.equal(scheme120LabelVisible(1, 5, '2d', true), true);
  assert.equal(scheme120LabelVisible(1, 5, '3d', false), true);
  // Загрузка: SVG читается параллельно картинкам и привязывается к меткам 120; при сбое — null (запасной путь).
  assert.ok(f3.includes("const acadP = fetchScheme120Academic(norm, urls, ctrl.signal).catch(() => null);"), 'SVG читается параллельно загрузке листа');
  assert.ok(f3.includes('async function fetchScheme120Academic(norm, urls, signal)'), 'загрузчик data-* подписей');
  assert.ok(f3.includes("const res = await fetch(url, { signal });") && f3.includes('return parseAcademicLabels(await res.text());'), 'разбор реального SVG, без ручного перечня');
  assert.ok(f3.includes('applyScheme120Academic(built.labels, norm, acadMap)'), 'привязка к меткам после сборки уровня');
  const applyFn = f3.slice(f3.indexOf('function applyScheme120Academic('), f3.indexOf('async function fetchScheme120Academic('));
  assert.ok(applyFn.includes('const a = acadMap.get(normLabelName(lab.name));'), 'сопоставление по имени метки');
  assert.ok(applyFn.includes('x: ((part.ox + a.x * part.s) - norm.W / 2) * wf,') && applyFn.includes('z: ((part.oy + a.y * part.s) - norm.H / 2) * wf,'), 'мировые координаты из data-x/data-y (а не center комнаты)');
  assert.ok(applyFn.includes('size: a.size * unitWorld,') && applyFn.includes('w: a.size * academicLabelWidthFactor(lab.name) * unitWorld,'), 'кегль и ширина из data-size');
  // updateLabels: ветка 2D 120 привязана к academic, 3D — прежние общие правила.
  const labelFn = f3.slice(f3.indexOf('function updateLabels()'), f3.indexOf('function matchRoom('));
  assert.ok(!labelFn.includes('if (is2d && r.scheme120) continue;'), 'старое полное скрытие 120 в 2D убрано');
  assert.ok(!labelFn.includes('scheme120QuestionVisible') && !labelFn.includes('339ю'), 'без старого режима «?» и ориентира');
  assert.ok(labelFn.includes('if (r.scheme120 && !disp.interactive) continue;'), 'на 120 не выводится «?» ни в 2D, ни в 3D');
  assert.ok(labelFn.includes('const acad = is2d && r.scheme120 && r.academic ? r.academic : null;'), 'data-* подписи применяются только в 2D 120/9103');
  assert.ok(labelFn.includes('const pr = backend.projectPoint(acad ? acad.x : r.x, r.y != null ? r.y : 0.05, acad ? acad.z : r.z, w, h);'), 'позиция — academic.x/z, а не центроид');
  assert.ok(labelFn.includes('const printPx = acad.size * k;'), 'высота печатного номера на экране');
  assert.ok(labelFn.includes("if (scheme120LabelMode(printPx) === 'hotspot') {"), 'читаемый → прозрачная кнопка, мелкий → компактная метка');
  assert.ok(labelFn.includes('wl = Math.max(24, Math.round(acad.w * k + 2));') && labelFn.includes('lh = Math.max(24, Math.round(printPx + 2));'), 'hotspot: min-height 24 по ширине/высоте печатного номера');
  assert.ok(labelFn.includes('hotspot = true;') && labelFn.includes('small = true;'), 'два режима 2D 120');
  assert.ok(labelFn.includes("wl = disp.text.length * 7.2 + 12;\n          lh = 17;"), 'мелкий номер — компактная метка 17px ровно на нём');
  assert.ok(labelFn.includes("el.innerHTML = '<span class=\"frl-sr\"></span>';") && labelFn.includes('el.firstChild.textContent = it.disp.text;'), 'доступный текст hotspot без второго видимого номера');
  assert.ok(labelFn.includes("${it.hotspot ? ' is-hotspot' : ''}${it.small ? ' is-small' : ''}${it.near120 ? ' is-near' : ''}"), 'классы is-hotspot / is-small / is-near');
  assert.ok(labelFn.includes("el.style.width = it.hotspot ? `${it.w}px` : '';") && labelFn.includes("el.style.height = it.hotspot ? `${it.h}px` : '';"), 'размер hotspot совпадает с расчётом коллизий');
  assert.ok(!/el\.textContent = .* 2 раза/.test(labelFn));
  assert.ok(labelFn.includes("if (!acad && k > 0 && r.size * k < 13) {"), '3D и прочие листы: прежнее правило размера');
  assert.ok(labelFn.includes("if (!scheme120LabelVisible(curZoom, k > 0 ? r.size * k : 0, modeNow, isActive)) continue;"), 'запасной путь без SVG');
  assert.ok(labelFn.includes("near120 = is2d && r.scheme120;\n        wl = near120 ? Math.max(34, disp.text.length * 7.6 + 18) : disp.text.length * 7.2 + 12;\n        lh = near120 ? 24 : 17;"), 'запасные метки 24px, если SVG не разобран');
  // 3D: сцена/зум/правила не изменены.
  assert.ok(!/scheme120/.test(f3.slice(f3.indexOf('function zoomBy('), f3.indexOf('function fit()'))), 'зум 3D не знает про лист 120');
  assert.ok(!/scheme120/.test(f3.slice(f3.indexOf('function showRoom('), f3.indexOf('function getRooms()'))), 'showRoom/зум не меняют поведение 3D для 120');
  assert.equal(f3.includes('scheme120QuestionVisible'), false, 'старая функция «?» 120 удалена');
  assert.ok(f3.includes("return backendIsFallback ? '2d' : requestedMode;"), 'Canvas-fallback работает тем же путём (2d)');
  assert.ok(f3.includes('const is120 = norm.parts.map((p) => isScheme120Part(p, singleSheet, levelArg));'), 'fallback-рендер 120 сохранён');
  // Активная метка и приоритет коллизии (последний закрытый номер) + соседние метки под попапом.
  assert.ok(labelFn.includes('if (closedPriority && (selectedRoom || !(curZoom > 1.02))) closedPriority = null;'), 'приоритет закрытого номера только на кадре приближения');
  assert.ok(labelFn.includes('const isPriority = !isActive && disp.interactive && isPriRef(r);'), 'последний закрытый номер не активен');
  assert.ok(labelFn.includes('const rank = (it) => (it.active ? 0 : it.priority ? 1 : 2);'), 'сортировка: активная → приоритет → остальные');
  assert.ok(labelFn.includes('if (!it.active && !it.priority && placed.some((p) => !(rc.x1 < p.x0 || rc.x0 > p.x1 || rc.y1 < p.y0 || rc.y0 > p.y1))) continue;'), 'прореживание не отбрасывает активную и последнюю закрытую метки');
  assert.ok(labelFn.includes("${it.priority ? ' is-priority' : ''}"), 'класс is-priority без активной окраски');
  assert.ok(labelFn.includes('placed.push({\n          x0: activePopupBox.left - 4, y0: activePopupBox.top - 4,\n          x1: activePopupBox.left + activePopupBox.w + 4, y1: activePopupBox.top + activePopupBox.h + 4,\n        });'), 'область попапа зарезервирована от соседних меток');
  assert.ok(labelFn.includes('let top = ai.py - ph - 8;') && labelFn.includes('if (top < minY) top = ai.py + ai.it.h + 8;'), 'попап над (или под) активной меткой, не на номере');
  // selectRoom/showRoom/камера: приоритет ставится при закрытии и сбрасывается при движении камеры/смене режима.
  const selFn = f3.slice(f3.indexOf('function selectRoom(ref)'), f3.indexOf('function showRoom(ref)'));
  assert.ok(selFn.includes('if (selectedRoom) closedPriority = { ref: selectedRoom };'), '× запоминает последний выбранный номер');
  assert.ok(selFn.includes('selectedRoom = hit.id || hit.name;\n    closedPriority = null;'), 'новый выбор сбрасывает приоритет');
  assert.ok(f3.slice(f3.indexOf('function showRoom(ref)'), f3.indexOf('function getRooms()')).includes('closedPriority = null;'), 'showRoom сбрасывает приоритет');
  for (const fnName of ['zoomAt(', 'panByPixels(', 'orbitByPixels(', 'setMode(', 'zoomBy(', 'orbitBy(', 'fit(', 'resetView(', 'setInsets(', 'setView(']) {
    const at = f3.indexOf('function ' + fnName);
    assert.ok(at > 0, fnName);
    const chunk = f3.slice(at, at + 260);
    assert.ok(chunk.includes('closedPriority = null;'), `${fnName}: движение камеры/смена режима сбрасывает приоритет коллизии`);
  }
  // Кнопка: клик выбирает и показывает по реальному id сети (cur.id), затем onRoomSelect(ref).
  const clickBlock = f3.slice(f3.indexOf("el.addEventListener('click', (ev) => {"), f3.indexOf("} else {\n          // uncertain"));
  assert.ok(clickBlock.includes('if (cur.uncertain) return;'));
  assert.ok(clickBlock.includes('const ref = cur.id || cur.name;'), 'для «Отсюда»/«Сюда» и выбора используется реальный id сети');
  assert.ok(clickBlock.includes('showRoom(ref);'));
  assert.ok(clickBlock.includes('opts.onRoomSelect(ref);'));
  const matchFn = f3.slice(f3.indexOf('function matchRoom(ref)'), f3.indexOf('function selectRoom(ref)'));
  assert.ok(matchFn.includes("const byId = labelRooms.find((r) => !r.uncertain && r.id && String(r.id) === key);"));
  assert.ok(matchFn.includes('return byName.length === 1 ? byName[0] : null;'));
  // getRooms отдаёт sheet (120/9103) — реальные id и лист.
  assert.ok(app.includes('out.push({ id: n.id, sheet: id, name,'), 'netRoomsForSheet передаёт sheet метки');
  const getRoomsSrc = f3.slice(f3.indexOf('function getRooms()'), f3.indexOf('function getSelectedRoom()'));
  assert.ok(getRoomsSrc.includes('return { id: r.id || r.name, name: disp ? disp.text : r.name, sheet: r.sheet || null };'));
  // CSS: hotspot прозрачен и лишь с лёгким синим контуром/тинтом, доступный текст скрыт; мелкая метка непрозрачна.
  const cssRule = (sel) => {
    const at = css.indexOf(sel);
    assert.ok(at >= 0, `нет CSS ${sel}`);
    const open = css.indexOf('{', at);
    const close = css.indexOf('}', open);
    return css.slice(open + 1, close);
  };
  const hot = cssRule('.floor-room-lbl.is-hotspot {');
  assert.match(hot, /background:\s*transparent;/);
  assert.match(hot, /border:\s*1\.5px solid transparent;/);
  assert.match(hot, /color:\s*transparent;/);
  const hotHover = cssRule('.floor-room-lbl.is-hotspot:hover, .floor-room-lbl.is-hotspot:focus-visible {');
  assert.match(hotHover, /background:\s*rgba\(37, 95, 245, \.08\);/);
  assert.match(hotHover, /border-color:\s*rgba\(37, 95, 245, \.85\);/);
  // Последний закрытый номер (is-priority) — только приоритет коллизии, без активной окраски.
  assert.ok(!/\.is-priority\s*\{/.test(css), 'is-priority не имеет собственной окраски');
  assert.ok(!labelFn.includes("it.priority ? ' is-active'"), 'закрытый номер не получает is-active');
  const hotActive = cssRule('.floor-room-lbl.is-hotspot.is-active {');
  assert.match(hotActive, /background:\s*rgba\(37, 95, 245, \.12\);/);
  assert.match(hotActive, /border-color:\s*#255ff5;/);
  assert.ok(!/#255ff5/.test(hotActive.match(/background:[^;]*/)[0]) && !/background:\s*#fff/.test(hotActive), 'выбранный hotspot не закрашивает печатный номер');
  const sr = cssRule('.floor-room-lbl .frl-sr {');
  assert.match(sr, /position:\s*absolute;/);
  assert.match(sr, /width:\s*1px;/);
  assert.match(sr, /height:\s*1px;/);
  assert.match(sr, /clip-path:\s*inset\(50%\);/);
  assert.match(cssRule('.floor-room-lbl.is-small {'), /background:\s*#fff;/, 'мелкая метка полностью непрозрачна');
  assert.match(cssRule('.floor-room-lbl.is-small.is-active {'), /background:\s*#255ff5;/, 'выбранная мелкая метка синяя');
  assert.ok(/\.floor-room-lbl:focus-visible\s*\{[^}]*outline:\s*2px solid #255ff5;[^}]*outline-offset:\s*2px;/s.test(css), 'видимый фокус метки');
  assert.ok(/\.floor-room-lbl\.is-active\s*\{[^}]*background:\s*#255ff5;[^}]*color:\s*#fff;/s.test(css), 'активная метка прочих листов/3D прежняя');
  assert.ok(!/\.floor-room-lbl\.is-quiet/.test(css), 'старый компактный «?» 120 удалён');
  assert.ok(!/\.floor-room-lbl\.is-uncertain\s*\{/.test(css), 'стили чужих «?» не переопределяются');
  assert.ok(f3.includes('if (uniformSize != null && !r.uncertain) size = uniformSize;'), '«?» не раздуваются в сборке');
  assert.ok(f3.includes('const partIs120 = !!(part.interior && isSchemeSheet(part.interior.id));'));
  assert.ok(f3.includes('scheme120: partIs120,'));
});

test('collectLabels 120: id сети отличается от nodeId полигона — привязка по имени, геометрия комнаты важнее center сети', () => {
  const room = (nodeId, name, cx, cy, half = 30) => ({
    nodeId, name, center: [cx, cy],
    polygon: [[cx - half, cy - half], [cx + half, cy - half], [cx + half, cy + half], [cx - half, cy + half]],
  });
  const interior = {
    id: 120, w: 4096, h: 3512, unit: 40.3,
    slabs: [[[0, 0], [4096, 0], [4096, 3512], [0, 3512]]], walls: [], doors: [], windows: [], stairs: [],
    rooms: [
      room('u:120:3', '300аю', 370, 720),
      room('u:120:42', '330юа', 2304, 3110),
      room('u:120:56', '339ю', 3153, 1660),
      room('u:120:58', '339аю', 3764, 1720),
      room('u:120:59', '345', 3660, 1271),
      room('u:120:16', 'Столовая', 302, 2955, 60),
      room('u:120:62', 'Ж', 925, 2972, 14),
      { name: '', center: [150, 523], polygon: [[100, 480], [200, 480], [200, 560], [100, 560]] },
    ],
  };
  const netRooms = [
    { id: 'l:22:300аю', name: '300аю', center: [999, 999], sheet: 120 },
    { id: 'l:22:330аю', name: '330юа', center: [999, 999], sheet: 120, aliases: ['330юа', '330аю'] },
    { id: 'poi:120:339ю', name: '339ю', center: [3704, 1458], sheet: 120, aliases: ['Студенческий совет'] },
    { id: 'p:120:339аю', name: '339юа', center: [1, 1], sheet: 120, aliases: ['339аю'] },
    { id: 'p:120:345', name: '345', center: [1, 1], sheet: 120 },
    { id: 'p:120:cafe', name: 'Столовая', center: [1, 1], sheet: 120, aliases: ['столовая южного крыла'] },
    { id: 'p:120:wc', name: 'Ж', center: [1, 1], sheet: 120, aliases: ['женский туалет', 'санузел Ж'] },
  ];
  const res = normalizeLevel({ id: 120, label: '3', w: 4096, h: 3512, walls: [], slabs: [[[0, 0], [100, 0], [100, 100], [0, 100]]], imageUrl: 'plans/120.svg', interior, netRooms });
  assert.ok(res.norm, JSON.stringify(res.error));
  const labels = collectLabels(res.norm);
  assert.equal(labels.length, 7);
  const byId = new Map(labels.map((l) => [l.id, l]));
  const U = res.norm.U;
  const world = (px, py) => [(px - 4096 / 2) / U, (py - 3512 / 2) / U];
  const check = (id, nodeId, match, cx, cy) => {
    const l = byId.get(id);
    assert.ok(l, `метка ${id}`);
    assert.equal(l.scheme120, true);
    assert.equal(l.uncertain, false);
    assert.equal(l.nodeId, nodeId, `${id}: найден полигон ${nodeId}`);
    assert.equal(l.match, match, `${id}: способ сопоставления ${match}`);
    const [wx, wz] = world(cx, cy);
    assert.ok(Math.abs(l.x - wx) < 1e-9 && Math.abs(l.z - wz) < 1e-9, `${id}: метка в центре комнаты (${cx},${cy}), а не в center сети`);
  };
  // id сети l:22:/poi:120:/p:120: ≠ nodeId u:120:N — сопоставление по имени.
  check('l:22:300аю', 'u:120:3', 'name', 370, 720);
  check('l:22:330аю', 'u:120:42', 'name', 2304, 3110);
  check('poi:120:339ю', 'u:120:56', 'name', 3153, 1660);
  check('p:120:345', 'u:120:59', 'name', 3660, 1271);
  check('p:120:cafe', 'u:120:16', 'name', 302, 2955);
  check('p:120:wc', 'u:120:62', 'name', 925, 2972);
  // Алиас сети «339юа» ведёт к комнате «339аю» (разные 339ю/339аю не путаются).
  check('p:120:339аю', 'u:120:58', 'alias', 3764, 1720);
  // Неименованная комната без метки сети не подписывается, лишних меток нет.
  assert.equal(labels.filter((l) => l.name === '?').length, 0);
});

test('9103/120 в 3D/2D: 120 — ручная часть, у чужих растров и белого растра 120 только 3 прямоугольника', () => {
  assert.ok(f3.includes('p.interior && isSchemeSheet(p.interior.id)'), 'вычитание включается только для сборки с ручным 120');
  assert.ok(f3.includes('scheme120FootprintCommon({ ox: p.ox, oy: p.oy, scale: p.s })'), 'вычитаются 3 занятых прямоугольника 120');
  assert.ok(f3.includes('const overlayPolys = (compositeRaster || mixedManual)'));
  assert.ok(/\(\(mixedManual && Array\.isArray\(part\.rasterClips\) && part\.rasterClips\.length\)/.test(f3), 'overlay (в т.ч. белый растр 120) режется rasterClips');
  assert.ok(f3.includes('const paperPolys = Array.isArray(part.rasterClips)'), 'белая подложка не-ручных частей режется rasterClips');
  assert.ok(f3.includes('const clipPolys = Array.isArray(part.rasterClips)'), 'Canvas2D-fallback режет по rasterClips');
  assert.ok(f3.includes('part.clip = { x0: clip.x0, y0: clip.y0, x1: clip.x1, y1: clip.y1 }'));
  // SVG: упрощённая растеризация на белый холст размеров листа, без fetch/Blob/правки тегов.
  assert.ok(f3.includes('function rasterizeSvgToCanvas(img, width, height)'));
  assert.ok(f3.includes("if (!/\\.svg(?:[?#]|$)/i.test(String(url || ''))) return pr;"));
  const rasterFn = f3.slice(f3.indexOf('function rasterizeSvgToCanvas('), f3.indexOf('function loadImage(url'));
  assert.ok(rasterFn.includes("ctx.fillStyle = '#FFFFFF'") && rasterFn.includes('ctx.drawImage(img, 0, 0, w, h)'), 'белый холст и отрисовка SVG');
  assert.ok(!/fetch\s*\(|new Blob|createObjectURL|setAttr|match\s*\(/.test(rasterFn), 'в растеризации SVG нет fetch/Blob/регулярок');
  assert.ok(!f3.includes('new Blob') && !f3.includes('createObjectURL'), 'floor3d.js не использует Blob для SVG');
  assert.ok(f3.includes('THREE.Texture(img)'));
  assert.ok(f3.includes("const byId = labelRooms.find((r) => !r.uncertain && r.id"));
});

test('120 при минификации: WebGL — локальная гамма-компенсация с mipmaps только для 120; Canvas fallback — ровные ступени ×1/2', () => {
  // WebGL: mipmaps и фильтры сохранены, компенсация подключается только к материалу части 120.
  assert.ok(f3.includes('tex.minFilter = THREE.LinearMipmapLinearFilter;'));
  assert.ok(f3.includes('tex.magFilter = THREE.LinearFilter;'));
  assert.ok(f3.includes('tex.generateMipmaps = true;'));
  assert.ok(f3.includes('const partIs120 = isScheme120Part(part, singleSheet, levelArg);'));
  assert.ok(f3.includes('if (partIs120) {\n            applyScheme120MinContrast(THREE, mat,'));
  const glMatFn = f3.slice(f3.indexOf('function applyScheme120MinContrast('), f3.indexOf('const scheme120MipCache'));
  assert.ok(glMatFn.includes('mat.onBeforeCompile') && glMatFn.includes('pow(') && glMatFn.includes('vec3( 2.2 )'), 'гамма-компенсация 2.2 в материале');
  assert.ok(glMatFn.includes('dFdx( vMapUv )') && glMatFn.includes('dFdy( vMapUv )') && glMatFn.includes('smoothstep( 1.0, 2.0, s120Foot )'), 'только при минификации, LOD 0 не меняется');
  assert.ok(!/ACESFilmic|toneMappingExposure\s*=|outputColorSpace\s*=/.test(glMatFn), 'без глобальной коррекции renderer');
  const partFn = f3.slice(f3.indexOf('function isScheme120Part('), f3.indexOf('function applyScheme120MinContrast('));
  assert.ok(partFn.includes('isSchemeSheet(part.interior.id)') && partFn.includes('isSchemeSheet(levelArg.id)'), 'только лист 120 (сам или в 9103), без id комнат');
  // Canvas fallback: кэш ступеней ×1/2 по фактическому размеру канвы (dpr), полный масштаб — исходник.
  assert.ok(f3.includes('const scheme120MipCache = typeof WeakMap === \'function\' ? new WeakMap() : null;'));
  assert.ok(f3.includes("const is120 = norm.parts.map((p) => isScheme120Part(p, singleSheet, levelArg));"));
  assert.ok(f3.includes('const src = (level.is120 && level.is120[0]) ? scheme120DrawSource(img, iw, dpr) : img;'));
  assert.ok(f3.includes('const src = (level.is120 && level.is120[i]) ? scheme120DrawSource(img, iw, dpr) : img;'));
  const fbFn = f3.slice(f3.indexOf('function scheme120DrawSource('), f3.indexOf('/* ─────────────────────── Canvas2D-fallback'));
  assert.ok(fbFn.includes('target >= sw * 0.75') && fbFn.includes('return img;'), 'полный масштаб и увеличение не меняются');
  assert.ok(fbFn.includes('cur.w / 2') && fbFn.includes('cur.h / 2') && fbFn.includes('imageSmoothingQuality = \'high\''), 'ступени ×1/2 с высоким сглаживанием');
  assert.ok(fbFn.includes('(Number(dpr) || 1)'), 'цель в пикселях канвы с учётом dpr, без привязки к устройству');
  assert.ok(!/fetch\s*\(|new Blob|createObjectURL|toDataURL/.test(fbFn), 'без сетевых запросов и тяжёлых перерисовок');
});

test('app: swapSides сбрасывает прежнее оповещение clearToast() до пересборки маршрута', () => {
  const i = app.indexOf('function swapSides()');
  const j = app.indexOf('function clearSide(', i);
  assert.ok(i > 0 && j > i, 'swapSides найден');
  const fn = app.slice(i, j);
  assert.ok(fn.includes('clearToast()'), 'swapSides вызывает clearToast()');
  assert.ok(fn.indexOf('clearToast()') < fn.indexOf('recompute('), 'clearToast() до recompute/render');
});

test('UI/Onest/палитра сохранены; ссылки без новой анимации, reduced-motion и fallback на месте', () => {
  assert.ok(css.includes("font-family: 'Onest'"), 'Onest сохранён');
  assert.ok(html.includes('href="css/app.css"'), 'index.html подключает прежний app.css (Onest)');
  assert.ok(css.includes('--accent: #255FF5'), 'прежний акцент оболочки сохранён');
  const linksBlock = css.slice(css.indexOf('.cc-links-row'), css.indexOf('.cc-link:focus-visible') + 120);
  assert.ok(!/animation|@keyframes|transition/.test(linksBlock), 'ссылки без новой анимации');
  assert.ok(!/@keyframes\s+[a-z-]*120/i.test(css) && !/animation[^;]*120/i.test(css));
  assert.ok(f3.includes('reducedMotion'));
});

test('app: мобильный лист сам сворачивается для завершённого одноуровневого внутреннего ok-маршрута при выборе/swap, но не в renderAll/resize', () => {
  const helperFn = app.slice(app.indexOf('function isCompleteSingleLevelInternalRoute()'), app.indexOf('function collapseSheetForCompleteRouteOnMobile()'));
  assert.ok(helperFn.includes("S.jroute.status === 'ok'"), 'только status ok (partial/предупреждения не прячем)');
  assert.ok(helperFn.includes('if (S.activeStep >= 0) return false;'), 'только без активного шага');
  assert.ok(helperFn.includes('if (!S.origin || !S.dest || !isNet(S.origin) || !isNet(S.dest)) return false;'), 'оба конца');
  assert.ok(helperFn.includes('S.via.length') && helperFn.includes("'stop'"), 'без промежуточных остановок');
  assert.ok(helperFn.includes("String(lvl) === '0'") && helperFn.includes('String(st.level) === String(lvl)'), 'одноуровневый внутренний (не улица)');
  assert.ok(helperFn.includes('gateIds') && helperFn.includes("'street'") && helperFn.includes("'gate'"), 'внутренний: без улицы/КПП/выхода');
  assert.ok(!/9102|9103|\b253\b|\b279\b/.test(helperFn), 'без хардкода этажа или id');
  const collapseFn = app.slice(app.indexOf('function collapseSheetForCompleteRouteOnMobile()'), app.indexOf('function chooseItem('));
  assert.ok(collapseFn.includes("if (!isMobile() || S.mode !== 'route') return false;"));
  assert.ok(collapseFn.includes('if (!isCompleteSingleLevelInternalRoute()) return false;'));
  assert.ok(collapseFn.includes("S.sheet = 'collapsed';"));
  const chooseFn = app.slice(app.indexOf('function chooseItem(idx)'), app.indexOf('/* Отрисовка', app.indexOf('function chooseItem(idx)')));
  assert.ok(chooseFn.includes("const explicitFill = side === 'to' || (side === 'from' && S.destPicked);"), 'явное назначение или старт при уже выбранной цели');
  const chooseRecompute = chooseFn.indexOf('recompute({ keepStep: false });', chooseFn.indexOf('const explicitFill'));
  const chooseCollapse = chooseFn.indexOf('collapseSheetForCompleteRouteOnMobile()');
  const chooseRender = chooseFn.indexOf('renderAll();', chooseCollapse);
  assert.ok(chooseCollapse > chooseRecompute && chooseRender > chooseCollapse, 'collapse после recompute и до renderAll');
  assert.ok(chooseFn.includes('if (autoCollapsed) focusGuidance();'), 'фокус на видимой кнопке после сворачивания');
  const swapFn = app.slice(app.indexOf('function swapSides()'), app.indexOf('function clearSide('));
  assert.ok(swapFn.indexOf('clearToast();') > 0 && swapFn.indexOf('clearToast();') < swapFn.indexOf('S.origin'));
  const swapRecompute = swapFn.indexOf('recompute({ keepStep: false });');
  const swapCollapse = swapFn.indexOf('collapseSheetForCompleteRouteOnMobile()');
  const swapRender = swapFn.indexOf('renderAll();', swapCollapse);
  assert.ok(swapCollapse > swapRecompute && swapRender > swapCollapse, 'swap: collapse после recompute и до renderAll');
  assert.ok(swapFn.includes('if (autoCollapsed) focusGuidance();'));
  const renderAllFn = app.slice(app.indexOf('function renderAll()'), app.indexOf('function renderChrome()'));
  assert.ok(!renderAllFn.includes("S.sheet = 'collapsed'"), 'renderAll не закрывает лист');
  const resizeStart = app.indexOf("window.addEventListener('resize', () => {");
  const resizeBlock = app.slice(resizeStart, app.indexOf('  scheduleSingleGateMarker();', resizeStart));
  assert.ok(resizeBlock.includes('if (isMobile()) renderSheet();'), 'resize обновляет лист без смены S.sheet');
  assert.ok(!resizeBlock.includes("S.sheet = 'collapsed'"), 'resize не закрывает лист повторно');
});

test('CSS <380px: только логомарка в шапке; в обзоре маршрута бейдж слева от трёх кнопок масштаба, 390/desktop не затронуты', () => {
  const marker = '@media (max-width: 379.98px)';
  const at = css.lastIndexOf(marker);
  assert.ok(at >= 0, 'есть компактный медиазапрос <380px');
  const block = css.slice(at);
  assert.ok(block.includes('.brand-word { display: none; }'), '.brand-word скрыт на <380px (aria-label у ссылки остаётся)');
  assert.ok(block.includes('#journey-root:not([hidden]) ~ .atlas-controls { justify-content: flex-end; }'), 'кнопки масштаба справа при видимом journey-root');
  assert.ok(block.includes('#journey-root:not([hidden]) .jmap-badge {'), 'бейдж карты маршрута на той же строке слева');
  assert.match(block, /\.jmap-badge\s*\{[^}]*left:\s*16px\s*!important;[^}]*top:\s*17px\s*!important;[^}]*max-width:\s*calc\(100% - 160px\);/s, 'left 16px, top 17px, max-width с зазором до трёх кнопок');
  const before = css.slice(0, at);
  assert.ok(!/\.brand-word\s*\{[^}]*display:\s*none/.test(before), 'на 390/desktop слово «Бауманка» не скрыто');
});
