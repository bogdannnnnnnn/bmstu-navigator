// Канон обозначений аудиторий и корпусов для навигатора (слой letters).
// Чистый ES-модуль без DOM и сети. Контракт: .studio/nav-ref/p2/contract.md (раздел letters),
// описание полей и правила: docs/TIMETABLE.md.
//
// Экспорт:
//   applyRoomCodes(nodes, atlasIndex) -> nodes
// Дополнительно (для тестов и генерации letters.json):
//   SCHEDULE_PAIRS, BUILDINGS, SUFFIX_CODES, PREFIX_CODES, CANON_VERSION
//
// Принцип: доказанная точная пара из публичного расписания ЛКС
// (audiences[].name -> audiences[].building_id_building) важнее памятки и эвристики.
// Исходный label не изменяется; добавляются displayLabel, aliases, scheduleSource,
// canonStatus/canonNote и при необходимости floorOnly:true.

export const CANON_VERSION = '2026-12-19.1';
export const SCHEDULE_CHECKED = '2026-12-18';
export const SCHEDULE_URL = 'https://lks.bmstu.ru/schedule/';
export const NAVIGATION_URL = 'https://bmstu.ru/for-students/navigation';

// Точные пары «код аудитории -> id корпуса в ЛКС», собранные из публичных расписаний групп
// (без логина; только название аудитории, building_id_building и число встреч).
// Формат: "код": [buildingId, count]. Нормализация кода: lower, ё->е, без пробелов.
export const SCHEDULE_PAIRS = {"209": [5, 4], "003бм": [7, 4], "008м": [7, 17], "017м": [7, 5], "103м": [7, 44], "107м": [7, 54], "108м": [7, 27], "109м": [7, 51], "112.3м": [7, 34], "115м": [7, 53], "117м": [7, 49], "119.3м": [7, 26], "122м": [7, 13], "202м": [7, 3], "203м": [7, 9], "207м": [7, 9], "211м": [7, 1], "215м": [7, 36], "219м": [7, 8], "300м": [7, 50], "308м": [7, 2], "309.1м": [7, 46], "314м": [7, 11], "319.1м": [7, 12], "319.2м": [7, 4], "319м": [7, 12], "321м": [7, 24], "401вм": [7, 49], "404м": [7, 78], "405м": [7, 133], "406м": [7, 20], "407м": [7, 21], "412м": [7, 5], "417м": [7, 2], "501б.1м": [7, 2], "501бм": [7, 14], "503м": [7, 2], "504м": [7, 88], "505м": [7, 79], "507.1м": [7, 56], "510.2м": [7, 22], "511.1м": [7, 39], "513м": [7, 74], "517м": [7, 6], "605м": [7, 68], "607м": [7, 100], "609м": [7, 34], "610м": [7, 35], "611м": [7, 90], "612м": [7, 78], "614ам": [7, 3], "615м": [7, 114], "102мт": [8, 1], "114бмт": [8, 7], "314мт": [8, 6], "319мт": [8, 31], "321мт": [8, 6], "323амт": [8, 6], "422мт": [8, 6], "100.1э": [12, 22], "200.3э": [12, 37], "216.2э": [12, 26], "300э": [12, 36], "311э": [12, 79], "312.1э": [12, 41], "312.4э": [12, 21], "314.6э": [12, 32], "315э": [12, 33], "321э": [12, 30], "323э": [12, 77], "331э": [12, 40], "345э": [12, 47], "347э": [12, 56], "408э": [12, 2], "409э": [12, 26], "411э": [12, 60], "413э": [12, 96], "415э": [12, 87], "429.2э": [12, 2], "429.3э": [12, 8], "433э": [12, 26], "517э": [12, 135], "525э": [12, 201], "531э": [12, 31], "602э": [12, 12], "603э": [12, 15], "604э": [12, 10], "611э": [12, 25], "613э": [12, 28], "621э": [12, 21], "101": [15, 2], "104": [15, 16], "109": [15, 3], "111": [15, 12], "114": [15, 20], "116.8": [15, 4], "121.1": [15, 17], "122.7а": [15, 10], "136.5": [15, 2], "137": [15, 4], "202": [15, 48], "208": [15, 22], "212": [15, 46], "219.5": [15, 77], "230": [15, 35], "232": [15, 52], "240": [15, 68], "241": [15, 32], "243": [15, 28], "245а": [15, 12], "246": [15, 25], "261": [15, 27], "263": [15, 33], "271": [15, 7], "312": [15, 13], "312.а1": [15, 2], "314": [15, 12], "317б": [15, 2], "318": [15, 73], "319": [15, 102], "323": [15, 129], "326": [15, 1], "327.1": [15, 101], "329": [15, 28], "341г.1": [15, 1], "341г.11": [15, 78], "341г.13": [15, 74], "341г.15": [15, 16], "341г.2": [15, 56], "341г.3": [15, 48], "341г.5": [15, 18], "341г.5а": [15, 15], "175.1": [17, 32], "175.2": [17, 9], "297": [19, 38], "433": [19, 126], "531": [19, 25], "531.2": [19, 17], "533": [19, 111], "703а": [19, 34], "703б": [19, 28], "703в": [19, 29], "706": [19, 24], "804": [19, 6], "805": [19, 28], "808": [19, 18], "808.1": [19, 2], "809": [19, 2], "903.2": [19, 2], "903.3": [19, 24], "1017л": [20, 14], "1018л": [20, 7], "1019л": [20, 4], "1020л": [20, 21], "1022л": [20, 21], "1023л": [20, 28], "1024л": [20, 32], "1029л": [20, 26], "1030л": [20, 33], "1031л": [20, 33], "1032л": [20, 32], "1034л": [20, 40], "1035л": [20, 41], "1047л": [20, 37], "1048л": [20, 5], "1108л": [20, 78], "1111л": [20, 42], "1113л": [20, 42], "1115л": [20, 44], "1117л": [20, 41], "1119л": [20, 48], "1120л": [20, 43], "1121л": [20, 49], "1125л": [20, 41], "1127л": [20, 43], "1130л": [20, 39], "1131л": [20, 38], "1133л": [20, 36], "1134л": [20, 42], "1136л": [20, 42], "1137л": [20, 36], "1139л": [20, 47], "113л": [20, 38], "1141л": [20, 43], "1146.1л": [20, 15], "1147л": [20, 54], "114л": [20, 5], "141л": [20, 38], "145л": [20, 41], "212л": [20, 193], "216л": [20, 178], "218л": [20, 160], "220л": [20, 226], "222л": [20, 211], "224л": [20, 204], "225ал": [20, 50], "225л": [20, 41], "226л": [20, 121], "228л": [20, 123], "235л": [20, 32], "237л": [20, 28], "243л": [20, 39], "253л": [20, 41], "255л": [20, 48], "257л": [20, 36], "259л": [20, 48], "401л": [20, 32], "402л": [20, 10], "403л": [20, 1], "404л": [20, 1], "405л": [20, 5], "406л": [20, 1], "407л": [20, 2], "418л": [20, 4], "420л": [20, 1], "422л": [20, 3], "432л": [20, 3], "433л": [20, 1], "435л": [20, 20], "436л": [20, 2], "439л": [20, 3], "447л": [20, 12], "603л": [20, 3], "604л": [20, 11], "607л": [20, 10], "611л": [20, 18], "613л": [20, 52], "615л": [20, 51], "617л": [20, 48], "618л": [20, 47], "619л": [20, 55], "620л": [20, 9], "621л": [20, 10], "622л": [20, 12], "623л": [20, 38], "625ал": [20, 38], "629ал": [20, 13], "629л": [20, 4], "630ал": [20, 2], "630л": [20, 5], "631л": [20, 40], "632л": [20, 9], "633ал": [20, 5], "633л": [20, 5], "635л": [20, 2], "636ал": [20, 1], "636л": [20, 1], "649л": [20, 2], "708л": [20, 108], "711л": [20, 46], "713л": [20, 37], "717л": [20, 33], "718л": [20, 50], "720л": [20, 45], "725л": [20, 45], "727л": [20, 39], "729л": [20, 48], "731л": [20, 42], "732л": [20, 36], "733л": [20, 54], "734л": [20, 35], "736л": [20, 34], "739л": [20, 45], "744л": [20, 179], "748л": [20, 29], "806л": [20, 47], "811л": [20, 14], "815л": [20, 23], "817л": [20, 44], "818л": [20, 45], "820л": [20, 29], "822л": [20, 44], "824л": [20, 45], "829л": [20, 38], "830л": [20, 55], "831л": [20, 35], "832л": [20, 37], "834л": [20, 36], "836л": [20, 54], "847л": [20, 28], "902л": [20, 2], "908л": [20, 98], "911л": [20, 29], "913л": [20, 37], "915л": [20, 34], "917л": [20, 42], "918л": [20, 41], "919л": [20, 43], "921л": [20, 43], "922л": [20, 49], "923л": [20, 40], "924л": [20, 51], "935л": [20, 60], "936л": [20, 7], "944л": [20, 152], "947л": [20, 98], "185": [21, 7], "185.3": [21, 1], "188.1": [21, 4], "189.4": [21, 13], "189.5": [21, 48], "195.1": [21, 21], "195.2": [21, 1], "195.3": [21, 25], "195.6": [21, 35], "223": [21, 52], "286": [21, 10], "294": [21, 46], "382": [21, 78], "384": [21, 82], "386": [21, 66], "388": [21, 69], "390": [21, 56], "392": [21, 69], "395": [21, 35], "395.1": [21, 21], "395.2": [21, 21], "416": [21, 60], "417": [21, 106], "420": [21, 63], "422": [21, 55], "423": [21, 39], "424": [21, 67], "425": [21, 93], "426": [21, 63], "428": [21, 59], "430": [21, 78], "432": [21, 142], "502": [21, 117], "504": [21, 68], "505": [21, 110], "507": [21, 127], "510": [21, 117], "514": [21, 72], "520": [21, 182], "521": [21, 61], "522": [21, 56], "523": [21, 65], "523а": [21, 34], "524": [21, 207], "526": [21, 75], "527": [21, 112], "100.1ю": [22, 3], "100.а1ю": [22, 36], "100.аю": [22, 4], "104.а6ю": [22, 8], "104.а7ю": [22, 6], "104.а8ю": [22, 2], "113ю": [22, 4], "114ю": [22, 10], "117ю": [22, 20], "118ю": [22, 5], "200а.2ю": [22, 7], "296а.3": [22, 18], "300а.2ю": [22, 2], "300аю": [22, 3], "306ю": [22, 100], "309ю": [22, 29], "329ю": [22, 40], "330аю": [22, 24], "331ю": [22, 2], "333ю": [22, 48], "335ю": [22, 10], "405ю": [22, 121], "406ю": [22, 48], "407ю": [22, 43], "410ю": [22, 42], "411ю": [22, 52], "412ю": [22, 7], "413ю": [22, 87], "416аю": [22, 28], "417ю": [22, 77], "418ю": [22, 63], "419ю": [22, 123], "421ю": [22, 81], "422ю": [22, 145], "423ю": [22, 58], "424ю": [22, 107], "425ю": [22, 53], "427ю": [22, 48], "429ю": [22, 67], "501ю": [22, 205], "502ю": [22, 226], "513ю": [22, 190], "515ю": [22, 201], "600а.1ю": [22, 2], "600аю": [22, 14], "121т": [27, 71], "124т": [27, 68], "312т": [27, 3], "313т": [27, 33], "315т": [27, 13], "322т": [27, 12], "329т": [27, 160], "331т": [27, 38], "333т": [27, 23], "334т": [27, 2], "418т": [27, 91], "419т": [27, 52], "420т": [27, 58], "421т": [27, 39], "422т": [27, 81], "423т": [27, 66], "426т": [27, 70], "434т": [27, 57], "435т": [27, 69], "436т": [27, 60], "437т": [27, 55], "438т": [27, 34], "443т": [27, 38], "444т": [27, 35], "446т": [27, 24], "512т": [27, 26], "513т": [27, 70], "514т": [27, 45], "516т": [27, 73], "517т": [27, 53], "518т": [27, 24], "519т": [27, 60], "520т": [27, 47], "521т": [27, 65], "525т": [27, 41], "534т": [27, 165], "535т": [27, 24], "536т": [27, 37], "537т": [27, 40], "538т": [27, 49], "539т": [27, 59], "544т": [27, 38], "406бм": [28, 36], "407бм": [28, 16], "103х": [38, 63], "106х": [38, 7], "107х": [38, 66], "108х": [38, 70], "109х": [38, 67], "110х": [38, 34], "113х": [38, 48], "114х": [38, 43], "115х": [38, 149], "201х": [38, 208], "203х": [38, 35], "204х": [38, 33], "205х": [38, 43], "207х": [38, 59], "208х": [38, 45], "210х": [38, 44], "211х": [38, 42], "213х": [38, 49], "216х": [38, 48], "219х": [38, 43], "220х": [38, 68], "221х": [38, 194], "301х": [38, 174], "304х": [38, 56], "305х": [38, 38], "306х": [38, 35], "308х": [38, 35], "311х": [38, 30], "315х": [38, 34], "318х": [38, 30], "321х": [38, 27], "322х": [38, 35], "324х": [38, 172], "401к": [45, 52], "402к": [45, 45], "416к": [45, 46], "501к": [45, 51], "512к": [45, 40], "513к": [45, 44], "514к": [45, 42], "520к": [45, 36], "521к": [45, 48], "522к": [45, 45], "523к": [45, 36], "524к": [45, 30], "525к": [45, 38], "526к": [45, 43], "527к": [45, 29], "532к": [45, 54], "533к": [45, 41], "534к": [45, 47], "535к": [45, 78], "536к": [45, 39], "537к": [45, 34], "539к": [45, 35], "540к": [45, 53], "541к": [45, 40], "601к": [45, 18], "602к": [45, 35], "604к": [45, 34], "605к": [45, 37], "606к": [45, 25], "609к": [45, 36], "610к": [45, 26], "617к": [45, 28], "618к": [45, 38], "621к": [45, 35], "636к": [45, 98], "637к": [45, 106], "639к": [45, 41]};

// Обычные комнаты, которые слои rooms/palace добавляют по ручной геометрии точных совпадений ЛКС:
// 10 комнат корпуса 45 (листы 224/225) и 2 комнаты корпуса 15 (лист 111: 314, 329).
// В letters они не дублируются как floorOnly: 501 пара ЛКС остаётся 501, но эти 12 пар закрываются
// плановыми узлами, а не ориентирами этажа. Если сборка слоя ещё не обновлена, узлы временно
// отсутствуют в индексе — letters их не подменяет. 525к (224) и 636к (225) в список не входят —
// пока только floorOnly-этаж.
export const PLANNED_ROOMS = [
  { building: 45, sheet: 224, floor: 5, room: '522к', addedBy: 'rooms' },
  { building: 45, sheet: 224, floor: 5, room: '513к', addedBy: 'rooms' },
  { building: 45, sheet: 224, floor: 5, room: '534к', addedBy: 'rooms' },
  { building: 45, sheet: 224, floor: 5, room: '535к', addedBy: 'rooms' },
  { building: 45, sheet: 224, floor: 5, room: '539к', addedBy: 'rooms' },
  { building: 45, sheet: 224, floor: 5, room: '541к', addedBy: 'rooms' },
  { building: 45, sheet: 224, floor: 5, room: '536к', addedBy: 'rooms' },
  { building: 45, sheet: 225, floor: 6, room: '609к', addedBy: 'rooms' },
  { building: 45, sheet: 225, floor: 6, room: '617к', addedBy: 'rooms' },
  { building: 45, sheet: 225, floor: 6, room: '637к', addedBy: 'rooms' },
  // Дворец (корпус 15), лист 111 (3 этаж): визуально подтверждены 314 и 329, комнаты добавляет palace.
  { building: 15, sheet: 111, floor: 3, room: '314', addedBy: 'palace' },
  { building: 15, sheet: 111, floor: 3, room: '329', addedBy: 'palace' },
];

// Корпуса, для которых есть достоверное соответствие (атлас/расписание).
export const BUILDINGS = {
  5: { name: 'Сварочный корпус', tokens: [], letter: null },
  7: { name: 'Специальное машиностроение (СМ)', tokens: ['М'], letter: 'М' },
  8: { name: 'Учебное здание на 2-й Бауманской, 7 (ИБМ)', tokens: ['МТ', 'ИБМ'], letter: 'МТ' },
  11: { name: 'Медицинский центр', tokens: ['C1', 'С1'], letter: 'C1' },
  12: { name: 'Энергомашиностроение (Э)', tokens: ['Э'], letter: 'Э' },
  15: { name: 'Слободской дворец (ГУК)', tokens: [], letter: 'ГУК' },
  17: { name: 'Клубный корпус (Дом физики, ГУК)', tokens: [], letter: 'ГУК' },
  19: { name: 'Высотный корпус ГУК', tokens: [], letter: 'ГУК' },
  20: { name: 'Учебно-лабораторный корпус (УЛК)', tokens: ['Л', 'УЛК'], letter: 'Л' },
  21: { name: 'Северное крыло ГУК', tokens: [], letter: 'ГУК' },
  22: { name: 'Южное крыло ГУК', tokens: ['Ю'], letter: 'Ю' },
  27: { name: 'Технологический корпус', tokens: ['Т', 'Технологический корпус'], letter: 'Т', noAtlas: true },
  28: { name: 'Центр биомедицинских систем и технологий (БиоМед)', tokens: ['БМ'], letter: 'БМ' },
  38: { name: 'Химическая лаборатория (ХимЛаб, B1)', tokens: ['Х', 'X', 'B1', 'Б1', 'В1'], letter: 'Х' },
  39: { name: 'Исследовательский центр (B9)', tokens: ['B9', 'Б9', 'В9'], letter: 'B9' },
  45: { name: 'B4, B4K ЦК «Конгресс-холл»', tokens: ['B4', 'Б4', 'В4'], letter: 'B4' },
  47: { name: 'Квантум Парк (B2)', tokens: ['B2', 'Б2', 'В2'], letter: 'B2' },
};

// Буквы в конце номера (официальная легенда bmstu.ru + уточнение по ЛКС).
// display: как пишется в каноническом коде (буквенные — строчные, B/C — как в легенде).
export const SUFFIX_CODES = {
  'мт': { code: 'мт', display: 'мт', building: 8, status: 'schedule' },
  'бм': { code: 'бм', display: 'бм', building: 28, status: 'schedule' },
  'кк': { code: 'кк', display: 'кк', building: null, notBuilding: true, status: 'not-building', note: 'КК — компьютерный класс, не корпус.' },
  'b2': { code: 'b2', display: 'B2', building: 47, status: 'official' },
  'b4': { code: 'b4', display: 'B4', building: 45, status: 'official' },
  'b5': { code: 'b5', display: 'B5', building: null, status: 'official-no-atlas', note: 'Кластер «Технология защиты природы»: корпуса в атласе нет.' },
  'b6': { code: 'b6', display: 'B6', building: null, status: 'official-no-atlas', note: 'Кластер «Цифровое материаловедение»: корпуса в атласе нет.' },
  'b7': { code: 'b7', display: 'B7', building: null, status: 'official-no-atlas', note: 'Кластер информационных технологий: корпуса в атласе нет.' },
  'b8': { code: 'b8', display: 'B8', building: null, status: 'official-no-atlas', note: 'Федеральный испытательный центр: корпуса в атласе нет.' },
  'b9': { code: 'b9', display: 'B9', building: 39, status: 'official' },
  'c1': { code: 'c1', display: 'C1', building: 11, status: 'official' },
  'c3': { code: 'c3', display: 'C3', building: null, status: 'official-no-atlas', note: 'Роботоцентр: корпуса в атласе нет.' },
  'т': { code: 'т', display: 'т', building: null, scheduleBuildingId: 27, status: 'schedule-no-atlas', note: 'Технологический корпус (Т, в ЛКС building_id 27): в атласе и на планах его нет — это вспомогательная подсказка корпуса и этажа без точки на плане и без маршрута к двери; не путать с МТ (корпус 8).' },
  'э': { code: 'э', display: 'э', building: 12, status: 'schedule' },
  'м': { code: 'м', display: 'м', building: 7, status: 'schedule' },
  'л': { code: 'л', display: 'л', building: 20, status: 'schedule' },
  'ю': { code: 'ю', display: 'ю', building: 22, status: 'schedule' },
  'х': { code: 'х', display: 'х', building: 38, status: 'schedule' },
  // Внимание: по ЛКС суффикс «к» относится к корпусу 45 (B4/Конгресс-холл), а не к 29 (НТТС).
  'к': { code: 'к', display: 'к', building: 45, memoBuilding: 29, ambiguous: true, status: 'schedule-vs-memo' },
};

// Буквы перед номером (официальная легенда).
export const PREFIX_CODES = {
  'к': { code: 'К', building: 45, name: 'Конгресс-центр', status: 'official' },
  'кх': { code: 'КХ', building: 45, name: 'Инновационный хаб', status: 'official', note: 'КХ — Инновационный хаб (B4/45 по легенде), не НТТС (29).' },
};

const DEFAULT_SUFFIX = { 7: 'м', 8: 'мт', 11: 'C1', 12: 'э', 20: 'л', 28: 'бм' };
const SUFFIX_KEYS_2 = ['мт', 'бм', 'кк'];
const SUFFIX_KEYS_1 = ['э', 'м', 'л', 'ю', 'х', 'к', 'т'];
const SEARCHABLE = new Set(['room', 'poi']);

function normKey(value) {
  return String(value == null ? '' : value)
    .trim()
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/g, '');
}

function aliasKey(value) {
  return String(value == null ? '' : value)
    .trim()
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ');
}

function isFiniteBuilding(value) {
  return value !== null && value !== undefined && String(value).trim() !== '' && Number.isFinite(Number(value));
}

function buildSheetBuildingMap(atlasIndex) {
  const map = new Map();
  const buildings = atlasIndex && Array.isArray(atlasIndex.buildings) ? atlasIndex.buildings : [];
  for (const b of buildings) {
    const bid = Number(b && b.id);
    if (!Number.isFinite(bid) || !b || !Array.isArray(b.levels)) continue;
    for (const level of b.levels) {
      const lid = Number(level && (level.id ?? level));
      if (Number.isFinite(lid) && !map.has(lid)) map.set(lid, bid);
    }
  }
  return map;
}

function floorFromCode(code) {
  const m = String(code || '').trim().match(/^(\d+)/);
  if (!m) return null;
  const digits = m[1];
  if (digits.length >= 4) return Number(digits.slice(0, 2));
  if (digits.length === 3) return Number(digits.slice(0, 1));
  if (digits.length === 2) return Number(digits.slice(0, 1));
  return null;
}

function scheduleSourceFor(buildingId, count) {
  const b = BUILDINGS[buildingId];
  return {
    source: 'lks-public',
    title: 'ЛКС МГТУ · открытое расписание групп',
    url: SCHEDULE_URL,
    evidence: 'audiences[].building_id_building',
    buildingId,
    buildingName: b ? b.name : String(buildingId),
    pairs: count,
    checked: SCHEDULE_CHECKED,
  };
}

// Разбор метки: префикс (К/КХ), буквенный суффикс (в т.ч. неоднозначный «бм»/«кк»),
// B/C-код в конце, обычный номер. Немаркированные плановые метки (19-16, а20-1, Л206, -121,
// 4.1-2.10) не трогаем.
function parseLabel(label) {
  const raw = String(label == null ? '' : label).trim();
  if (!raw) return null;
  const compact = raw.replace(/\s+/g, '');

  const pm = raw.match(/^(КХ|KX|К|K)\s*(\d[\d.а-яa-z-]*)$/iu);
  if (pm) {
    const pk = pm[1].toLowerCase();
    const prefixKey = (pk === 'кх' || pk === 'kx') ? 'кх' : 'к';
    return { type: 'prefix', prefixKey, numberPart: pm[2] };
  }

  if (!/^\d/.test(compact)) return { type: 'nonstandard' };
  if (compact.includes('-')) return { type: 'nonstandard' };

  const bm = compact.match(/^(.*?)(B[2-9]|C[1-3])$/i);
  if (bm && bm[1] && /^\d[\d.а-яa-z.]*$/i.test(bm[1])) {
    const codeKey = bm[2].toLowerCase();
    return { type: 'suffix', variants: [{ codeKey, numberPart: bm[1] }] };
  }

  const variants = [];
  let handled2 = false;
  const lower = compact.toLowerCase();
  for (const k2 of SUFFIX_KEYS_2) {
    if (lower.length > k2.length && lower.endsWith(k2)) {
      const rawTail = compact.slice(-k2.length);
      // «123МТ» заглавными без точной пары ЛКС — скорее вариант номера, чем буквенный код.
      if (rawTail !== rawTail.toLowerCase() && !SCHEDULE_PAIRS[normKey(compact)]) continue;
      const rest = compact.slice(0, -k2.length);
      if (!/^\d/.test(rest)) continue;
      if (k2 === 'мт') {
        variants.push({ codeKey: 'мт', numberPart: rest });
      } else if (k2 === 'бм') {
        // 406бм = 406 + БМ (28) ИЛИ 406б + М (7): выбор по ЛКС/корпусу, иначе длинный код.
        variants.push({ codeKey: 'бм', numberPart: rest });
        variants.push({ codeKey: 'м', numberPart: rest + compact.charAt(rest.length) });
      } else if (k2 === 'кк') {
        variants.push({ codeKey: 'кк', numberPart: rest });
        variants.push({ codeKey: 'к', numberPart: rest + compact.charAt(rest.length) });
      }
      handled2 = true;
      break;
    }
  }
  if (!handled2) {
    const last = lower.charAt(lower.length - 1);
    const rawLast = compact.charAt(compact.length - 1);
    // Латинская x/X в конце — та же буква «х» в другой раскладке (304x -> 304х, корпус 38),
    // а не вариант номера. Кириллическая «х» работает как раньше.
    const latinX = last === 'x';
    const codeKey = SUFFIX_KEYS_1.includes(last) ? last : (latinX ? 'х' : null);
    // Заглавная буква в конце без точной пары ЛКС (например, «214Л» в корпусе 8) — вариант
    // номера, а не буквенный код корпуса; строчные «124т»/«525э» и точные пары ЛКС — код.
    const upperVariant = !latinX && rawLast !== rawLast.toLowerCase() && !SCHEDULE_PAIRS[normKey(compact)];
    if (codeKey && !upperVariant) {
      const rest = compact.slice(0, -1);
      if (/^\d[\d.а-яa-z.]*$/i.test(rest)) variants.push({ codeKey, numberPart: rest, latinX });
    }
  }
  if (variants.length) return { type: 'suffix', variants };
  return { type: 'plain', numberPart: compact };
}

function chooseVariant(variants, nodeBuilding) {
  const resolved = variants.map((v) => {
    const info = SUFFIX_CODES[v.codeKey];
    const display = v.numberPart + info.display;
    const key = normKey(display);
    const hit = SCHEDULE_PAIRS[key] || null;
    return { ...v, info, display, key, hit, mapped: info.building ?? null };
  });
  if (resolved.length > 1) {
    const hit = resolved[0].hit;
    if (hit) {
      const byHit = resolved.find((v) => v.mapped === hit[0] || (hit[0] === 27 && v.codeKey === 'т'));
      if (byHit) return byHit;
    }
    if (Number.isFinite(nodeBuilding)) {
      const byNode = resolved.find((v) => v.mapped === nodeBuilding);
      if (byNode) return byNode;
    }
  }
  return resolved[0];
}

function pushExtraAliases(list, seen, extras) {
  for (const value of extras) {
    if (typeof value !== 'string') continue;
    const v = value.trim();
    if (!v) continue;
    const k = aliasKey(v);
    if (seen.has(k)) continue;
    seen.add(k);
    list.push(v);
  }
}

function addCodeAliases(list, seen, displayLabel, numberPart, codeTokens) {
  for (const token of codeTokens) {
    const t = String(token || '').trim();
    if (!t) continue;
    pushExtraAliases(list, seen, [
      `${t} ${displayLabel}`,
      `${displayLabel} ${t}`,
      `${t} ${numberPart}`,
      `${numberPart} ${t}`,
    ]);
  }
}

function enrichNode(raw, sheetBuilding) {
  if (!raw || typeof raw !== 'object' || !SEARCHABLE.has(raw.kind)) return raw;
  const label = typeof raw.label === 'string' ? raw.label : '';
  if (!label.trim()) return raw;

  const existingAliases = Array.isArray(raw.aliases)
    ? raw.aliases.filter((a) => typeof a === 'string' && a.trim()).map((a) => a.trim())
    : [];
  const ownBuilding = isFiniteBuilding(raw.building) ? Number(raw.building) : null;
  const sheetBuildingId = Number.isFinite(Number(raw.sheet)) && Number(raw.sheet) > 0
    ? (sheetBuilding.get(Number(raw.sheet)) ?? null)
    : null;
  const effectiveBuilding = ownBuilding ?? sheetBuildingId;

  const out = { ...raw };
  let removedK = 0;

  // Метки чертежа (notation:"sheet") и немаркированные плановые обозначения не суффиксим.
  if (raw.notation === 'sheet') {
    out.label = label;
    out.aliases = [...existingAliases];
    out.displayLabel = label.trim();
    out.canonStatus = 'sheet';
    if (raw.floorOnly === true || raw.origin === 'letters') out.floorOnly = true;
    return out;
  }

  const parsed = parseLabel(label);
  if (!parsed || parsed.type === 'nonstandard') {
    out.label = label;
    out.aliases = [...existingAliases];
    out.displayLabel = label.trim();
    out.canonStatus = 'plan-label';
    if (raw.floorOnly === true || raw.origin === 'letters') out.floorOnly = true;
    return out;
  }

  // Персональное исключение южного крыла: 206б -> 206бю (по бланку), 296* — общий проход без буквы.
  const compactLabel = normKey(label);
  const is206bOverride = effectiveBuilding === 22 && compactLabel === '206б';
  // Южное крыло, лист 120: «330юа», «313юа», «325юв» — «ю» уже внутри обозначения перед
  // уточняющей буквой; стандартный суффикс «ю» не добавляется. Вариант из ЛКС — номер +
  // уточняющая буква + «ю» (330юа ↔ 330аю): точная пара ЛКС закрепляется за той же комнатой,
  // подпись плана (displayLabel) остаётся точно как на плане.
  const embeddedYu = effectiveBuilding === 22
    ? compactLabel.match(/^(\d[\d.]*[а-яa-z]*)ю([а-яa-z]+)$/iu)
    : null;
  // Читальный зал листа 120: подпись строго «345» (не 345э — это корпус 12); «345ю» — алиас.
  const is345Override = effectiveBuilding === 22 && compactLabel === '345';

  let displayLabel = parsed.type === 'plain' ? parsed.numberPart : label.trim();
  let numberPart = parsed.type === 'plain' ? parsed.numberPart : parsed.numberPart;
  let canonBuildingCode = null;
  let canonBuildingId = ownBuilding;
  let canonScheduleBuildingId = null;
  let status = 'plain';
  let note = null;
  let scheduleHit = null;
  let codeTokens = [];
  let hasLetter = false;
  let spacedSuffix = null;
  let prefixSpaced = null;
  let notBuildingCode = false;
  let variantAlias = null;

  if (parsed.type === 'prefix') {
    const info = PREFIX_CODES[parsed.prefixKey];
    numberPart = parsed.numberPart;
    displayLabel = info.code + numberPart;
    canonBuildingCode = info.code;
    hasLetter = true;
    prefixSpaced = `${info.code} ${numberPart}`;
    scheduleHit = SCHEDULE_PAIRS[normKey(displayLabel)] || null;
    const mapped = info.building ?? null;
    if (mapped != null && (ownBuilding == null || ownBuilding === mapped)) {
      canonBuildingId = mapped;
      status = scheduleHit && scheduleHit[0] === mapped ? 'schedule' : 'official';
      codeTokens = (BUILDINGS[mapped] && BUILDINGS[mapped].tokens) || [];
      if (scheduleHit && scheduleHit[0] !== mapped) scheduleHit = null;
    } else if (mapped != null) {
      canonBuildingId = ownBuilding;
      status = 'conflict';
      note = `Буква «${info.code}» перед номером указывает на корпус ${mapped}, а узел привязан к корпусу ${ownBuilding}.`;
      scheduleHit = null;
    } else {
      status = info.status || 'official-no-atlas';
    }
    if (info.note) note = info.note;
  } else if (is206bOverride) {
    numberPart = parsed.numberPart;
    displayLabel = '206бю';
    canonBuildingCode = 'Ю';
    canonBuildingId = 22;
    status = 'override';
    hasLetter = true;
    spacedSuffix = 'ю';
    note = 'На плане лист 119 (южное крыло) подписан «206б»; по бланку южного крыла канон — «206бю». Исходный label сохранён.';
    codeTokens = BUILDINGS[22].tokens;
  } else if (embeddedYu) {
    const basePart = embeddedYu[1];
    const tailPart = embeddedYu[2];
    const variant = basePart + tailPart + 'ю';
    const hit = SCHEDULE_PAIRS[normKey(variant)] || null;
    numberPart = basePart;
    displayLabel = label.trim();
    canonBuildingCode = SUFFIX_CODES['ю'].display;
    canonBuildingId = 22;
    hasLetter = true;
    codeTokens = BUILDINGS[22].tokens;
    variantAlias = variant;
    if (hit && hit[0] === 22) {
      scheduleHit = hit;
      status = 'schedule';
      if (compactLabel === '330юа') {
        note = 'На плане «330юа»; в ЛКС та же комната записана как «330аю» (корпус 22) — вариант написания, не вторая комната.';
      }
    } else {
      scheduleHit = null;
      status = 'official';
    }
  } else if (is345Override) {
    // Читальный зал южного крыла: подпись строго «345», без добавления «ю» к displayLabel.
    numberPart = parsed.numberPart;
    displayLabel = '345';
    canonBuildingId = 22;
    variantAlias = '345ю';
    const hit = SCHEDULE_PAIRS[normKey('345')] || null;
    if (hit && hit[0] === 22) {
      scheduleHit = hit;
      status = 'schedule';
    } else {
      scheduleHit = null;
      status = 'override';
      note = 'Подпись строго «345» (читальный зал, корпус 22); «345ю» — поисковый вариант написания, не путать с 345э (корпус 12).';
    }
  } else if (parsed.type === 'suffix') {
    const chosen = chooseVariant(parsed.variants, ownBuilding);
    numberPart = chosen.numberPart;
    displayLabel = chosen.display;
    const info = chosen.info;
    const mapped = chosen.mapped;
    hasLetter = true;
    spacedSuffix = info.display;
    canonBuildingCode = info.display;
    scheduleHit = chosen.hit;

    if (info.notBuilding) {
      notBuildingCode = true;
      canonBuildingId = ownBuilding;
      status = 'not-building';
      note = info.note || null;
      canonBuildingCode = 'КК';
      codeTokens = [];
      if (scheduleHit && scheduleHit[0] !== ownBuilding) scheduleHit = null;
    } else if (chosen.codeKey === 'к') {
      // Спорный суффикс: ЛКС относит «к» к 45 (B4), памятка — к 29 (НТТС).
      if (scheduleHit && scheduleHit[0] === 45) {
        if (ownBuilding == null || ownBuilding === 45) {
          canonBuildingId = 45;
          status = 'schedule';
          codeTokens = BUILDINGS[45].tokens;
        } else {
          canonBuildingId = ownBuilding;
          status = 'conflict';
          scheduleHit = null;
          note = `ЛКС относит аудиторию с «к» к корпусу 45 (B4/Конгресс-холл), а узел привязан к корпусу ${ownBuilding}. Нужна сверка.`;
        }
      } else if (effectiveBuilding === 29) {
        canonBuildingId = 29;
        status = 'ambiguous';
        scheduleHit = null;
        note = 'Памятка относит «к» после номера к НТТС (29), но публичное расписание ЛКС все встреченные «к» относит к B4 (45). Точной пары для этого номера нет — буква «к» для 29 не подтверждена и не навязывается.';
      } else {
        canonBuildingId = ownBuilding ?? null;
        status = 'ambiguous';
        scheduleHit = null;
        note = 'Неоднозначный суффикс «к»: по ЛКС — B4 (45), по памятке — НТТС (29). Точной пары в ЛКС нет; корпус не назначается до уточнения.';
      }
    } else if (chosen.codeKey === 'т') {
      // Технологический корпус: в ЛКС building_id 27, в атласе соответствия нет.
      if (ownBuilding == null || ownBuilding === 27) {
        canonBuildingId = ownBuilding ?? null;
        canonScheduleBuildingId = 27;
        status = scheduleHit && scheduleHit[0] === 27 ? 'schedule' : 'official';
        codeTokens = BUILDINGS[27].tokens;
        if (scheduleHit && scheduleHit[0] !== 27) scheduleHit = null;
        note = info.note;
      } else {
        canonBuildingId = ownBuilding;
        status = 'conflict';
        scheduleHit = null;
        note = `Суффикс «т» — Технологический корпус (в ЛКС 27), а узел привязан к корпусу ${ownBuilding}; соответствие не подтверждено.`;
      }
    } else if (mapped != null) {
      if (ownBuilding == null || ownBuilding === mapped) {
        canonBuildingId = mapped;
        const hitOk = scheduleHit && scheduleHit[0] === mapped;
        if (!hitOk) scheduleHit = null;
        status = hitOk ? 'schedule' : (info.status === 'schedule' ? 'official' : info.status);
        codeTokens = (BUILDINGS[mapped] && BUILDINGS[mapped].tokens) || [];
      } else {
        canonBuildingId = ownBuilding;
        status = 'conflict';
        scheduleHit = null;
        note = `Буква «${info.display}» в конце номера указывает на корпус ${mapped}, а узел привязан к корпусу ${ownBuilding}.`;
      }
    } else {
      canonBuildingId = ownBuilding ?? null;
      status = info.status || 'official-no-atlas';
      if (info.note) note = info.note;
      if (scheduleHit && (ownBuilding == null || scheduleHit[0] === ownBuilding)) {
        canonScheduleBuildingId = scheduleHit[0];
      } else {
        scheduleHit = null;
      }
    }
  } else {
    // Обычный номер без буквы корпуса.
    const defSuffix = effectiveBuilding != null ? DEFAULT_SUFFIX[effectiveBuilding] : null;
    if (defSuffix) {
      const key = defSuffix.toLowerCase();
      const info = SUFFIX_CODES[key];
      // display для C1 сохраняет регистр легенды, остальные — строчные.
      const suffixDisplay = info.display === 'C1' ? 'C1' : info.display;
      displayLabel = numberPart + suffixDisplay;
      canonBuildingCode = suffixDisplay;
      hasLetter = true;
      spacedSuffix = suffixDisplay;
      scheduleHit = SCHEDULE_PAIRS[normKey(displayLabel)] || null;
      const mapped = info.building ?? null;
      if (mapped != null && (ownBuilding == null || ownBuilding === mapped)) {
        canonBuildingId = mapped;
        const hitOk = scheduleHit && scheduleHit[0] === mapped;
        if (!hitOk) scheduleHit = null;
        status = hitOk ? 'schedule' : 'official';
        codeTokens = (BUILDINGS[mapped] && BUILDINGS[mapped].tokens) || [];
      } else {
        scheduleHit = null;
        status = 'plain';
      }
    } else {
      displayLabel = numberPart;
      canonBuildingId = ownBuilding;
      scheduleHit = SCHEDULE_PAIRS[normKey(displayLabel)] || null;
      if (scheduleHit && (ownBuilding == null || scheduleHit[0] === ownBuilding)) {
        status = 'schedule';
        canonScheduleBuildingId = scheduleHit[0];
        if (effectiveBuilding === 22 && normKey(displayLabel).startsWith('296')) {
          note = 'Общий проход без буквы «ю»: суффикс не добавляется.';
        }
      } else {
        scheduleHit = null;
        status = 'plain';
        if (effectiveBuilding === 22 && normKey(displayLabel).startsWith('296')) {
          note = 'Общий проход без буквы «ю»: суффикс не добавляется.';
        }
      }
    }
  }

  // Конкурирующие неверные алиасы «NNNк» у корпуса 29 (НТТС): по ЛКС «к» — это B4 (45).
  let keptAliases = existingAliases;
  if (effectiveBuilding === 29) {
    const baseKey = normKey(parsed.type === 'plain' ? parsed.numberPart : (numberPart || ''));
    keptAliases = existingAliases.filter((a) => {
      const ak = normKey(a).replace(/^ауд\.?/u, '');
      const bad = baseKey && ak === normKey(baseKey + 'к');
      if (bad) { removedK++; return false; }
      return true;
    });
    if (status === 'plain') {
      status = 'ambiguous';
      note = note || 'Корпус 29 (НТТС): суффикс «к» в публичном расписании ЛКС относится к B4 (45). Старые алиасы «NNNк» удалены; буква «к» для 29 не подтверждена и не назначается.';
    }
  }

  const aliases = [];
  const seen = new Set();
  for (const a of keptAliases) {
    const k = aliasKey(a);
    if (seen.has(k)) continue;
    seen.add(k);
    aliases.push(a);
  }
  // канонический код (чтобы searchJourney находил его без displayLabel)
  if (displayLabel !== label.trim()) pushExtraAliases(aliases, seen, [displayLabel]);
  if (spacedSuffix) pushExtraAliases(aliases, seen, [`${numberPart} ${spacedSuffix}`]);
  if (prefixSpaced) pushExtraAliases(aliases, seen, [prefixSpaced]);
  if (variantAlias) {
    pushExtraAliases(aliases, seen, [variantAlias, `ауд. ${variantAlias}`]);
    if (variantAlias.startsWith(numberPart) && variantAlias.length > numberPart.length) {
      pushExtraAliases(aliases, seen, [`${numberPart} ${variantAlias.slice(numberPart.length)}`]);
    }
  }
  if (hasLetter && codeTokens.length) {
    addCodeAliases(aliases, seen, displayLabel, numberPart, codeTokens);
  }
  // Х/х: поддержка ввода в другой раскладке — латинская x для 304х и кириллическая х для 304x.
  // Исходный label не меняется; displayLabel — канон с кириллической «х».
  if (hasLetter && canonBuildingCode === 'х') {
    const latinForms = [`${numberPart}x`, `${numberPart} x`];
    pushExtraAliases(aliases, seen, latinForms);
    if (codeTokens.length) {
      for (const token of codeTokens) {
        const t = String(token || '').trim();
        if (!t) continue;
        pushExtraAliases(aliases, seen, [`${t} ${numberPart}x`, `${numberPart}x ${t}`]);
      }
    }
  }

  out.label = label;
  out.aliases = aliases;
  out.displayLabel = displayLabel;
  out.canonStatus = status;
  if (canonBuildingCode) out.canonBuildingCode = canonBuildingCode;
  if (canonBuildingId != null) out.canonBuildingId = canonBuildingId;
  if (canonScheduleBuildingId != null) out.canonScheduleBuildingId = canonScheduleBuildingId;
  if (status === 'schedule' && canonScheduleBuildingId === 27) {
    // Вспомогательный ориентир Т: корпуса 27 нет в атласе — только подсказка корпуса и этажа.
    out.hintOnly = true;
    out.scheduleBuildingId = 27;
    out.scheduleBuildingName = 'Технологический корпус';
  } else {
    delete out.hintOnly;
    delete out.scheduleBuildingId;
    delete out.scheduleBuildingName;
  }
  if (note) out.canonNote = note;
  if (scheduleHit && (status === 'schedule')) {
    out.scheduleSource = scheduleSourceFor(scheduleHit[0], scheduleHit[1]);
  } else {
    delete out.scheduleSource;
  }
  if (removedK > 0) out.canonRemovedAliases = removedK;
  if (raw.floorOnly === true || raw.origin === 'letters' || raw.scheduleOnly === true) out.floorOnly = true;

  return out;
}

// Применяет канон к сырым узлам (после наложений, до normalizeNode в journey.js).
// Не мутирует входные объекты и не меняет label; возвращает массив той же длины.
export function applyRoomCodes(nodes, atlasIndex) {
  if (!Array.isArray(nodes)) return [];
  const sheetBuilding = buildSheetBuildingMap(atlasIndex);
  return nodes.map((raw) => enrichNode(raw, sheetBuilding));
}
