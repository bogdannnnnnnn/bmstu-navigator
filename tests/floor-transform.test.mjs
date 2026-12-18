// Поворот частей составного плана (rp.rotate) и правила меток netRooms для floor3d.js.
// Запуск: node --test navigator/tests/floor-transform.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ROTATIONS,
  UNCERTAIN_LABEL,
  parseRotate,
  rotatedSize,
  rotatePoint,
  toOriginal,
  rasterAffine,
  rasterScreenMatrix,
  normalizeNetRooms,
  roomDisplay,
} from '../public/js/floor-transform.js';
import { normalizeLevel, sheetMaskPolicy } from '../public/js/floor3d.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));

const approx = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;
const approxPt = (p, q, eps = 1e-9) => approx(p[0], q[0], eps) && approx(p[1], q[1], eps);

function rect(w, h) {
  // прямоугольник по часовой в осях X→, Y↓ (как cleanPolys)
  return [[0, 0], [w, 0], [w, h], [0, h]];
}

function interiorFor(w, h, roomName = '420') {
  return {
    id: 1, w, h, unit: 10,
    slabs: [rect(w, h)],
    walls: [],
    rooms: [{ name: roomName, center: [Math.min(20, w / 2), Math.min(20, h / 2)], polygon: [[0, 0], [w, 0], [w, h], [0, h]] }],
    doors: [], windows: [], stairs: [],
  };
}

function part(over = {}) {
  const w = over.w || 100;
  const h = over.h || 50;
  return {
    w, h,
    slabs: [rect(w, h)],
    walls: [],
    imageUrl: `atlas/${over.level || 1}.webp`,
    ...over,
  };
}

/* ─────────────────────────── чистая математика поворота ─────────────────────────── */

test('parseRotate: только 0/90/180/270; null/undefined — поле не задано (0), мусор — NaN', () => {
  assert.deepEqual([...ROTATIONS], [0, 90, 180, 270]);
  assert.equal(parseRotate(null), 0);
  assert.equal(parseRotate(undefined), 0);
  for (const r of [0, 90, 180, 270]) {
    assert.equal(parseRotate(r), r);
    assert.equal(parseRotate(String(r)), r);
  }
  for (const bad of [45, -90, 360, 90.5, '90.5', '', '  ', 'abc', NaN, {}, [], true]) {
    assert.ok(Number.isNaN(parseRotate(bad)), `должно быть NaN: ${JSON.stringify(bad)}`);
  }
});

test('rotatePoint: по часовой X→, Y↓ вокруг начала + перенос в положительный квадрант', () => {
  const w = 400, h = 300;
  // 90°: (x,y) → (h-y, x), размеры (h,w); [+h, 0]
  assert.deepEqual(rotatedSize(w, h, 90), [h, w]);
  assert.deepEqual(rotatePoint(0, 0, w, h, 90), [h, 0]);       // верх-лево листа → верх-право повёрнутого
  assert.deepEqual(rotatePoint(w, 0, w, h, 90), [h, w]);
  assert.deepEqual(rotatePoint(w, h, w, h, 90), [0, w]);
  assert.deepEqual(rotatePoint(0, h, w, h, 90), [0, 0]);
  // 180°: (x,y) → (w-x, h-y), размеры (w,h); [+w, +h]
  assert.deepEqual(rotatedSize(w, h, 180), [w, h]);
  assert.deepEqual(rotatePoint(0, 0, w, h, 180), [w, h]);
  assert.deepEqual(rotatePoint(w, 0, w, h, 180), [0, h]);
  assert.deepEqual(rotatePoint(w, h, w, h, 180), [0, 0]);
  assert.deepEqual(rotatePoint(0, h, w, h, 180), [w, 0]);
  // 270°: (x,y) → (y, w-x), размеры (h,w); [0, +w]
  assert.deepEqual(rotatedSize(w, h, 270), [h, w]);
  assert.deepEqual(rotatePoint(0, 0, w, h, 270), [0, w]);
  assert.deepEqual(rotatePoint(w, 0, w, h, 270), [0, 0]);
  assert.deepEqual(rotatePoint(w, h, w, h, 270), [h, 0]);
  assert.deepEqual(rotatePoint(0, h, w, h, 270), [h, w]);
  // 0° — тождество
  assert.deepEqual(rotatedSize(w, h, 0), [w, h]);
  assert.deepEqual(rotatePoint(17, 23, w, h, 0), [17, 23]);

  // все углы и произвольные точки остаются в положительном квадранте [0,w']×[0,h']
  for (const rot of ROTATIONS) {
    const [rw, rh] = rotatedSize(w, h, rot);
    for (const [x, y] of [[0, 0], [w, 0], [w, h], [0, h], [123.4, 56.7], [399.9, 0.2]]) {
      const [px, py] = rotatePoint(x, y, w, h, rot);
      assert.ok(px >= -1e-9 && px <= rw + 1e-9 && py >= -1e-9 && py <= rh + 1e-9, `rot ${rot}: (${x},${y}) → (${px},${py})`);
      // обратное отображение возвращает исходный пиксель листа
      assert.ok(approxPt(toOriginal(px, py, w, h, rot), [x, y], 1e-9), `toOriginal rot ${rot}`);
      // центр листа остаётся центром повёрнутого листа
      assert.ok(approxPt(rotatePoint(w / 2, h / 2, w, h, rot), [rw / 2, rh / 2], 1e-9));
    }
  }
});

test('rasterAffine / rasterScreenMatrix: пиксель исходного webp попадает точно в повёрнутую часть', () => {
  const w = 200, h = 100;
  const ppu = 2.5, cx = 140, cy = -35;
  for (const rot of ROTATIONS) {
    const aff = rasterAffine(w, h, rot);
    const m = rasterScreenMatrix(aff, ppu, cx, cy);
    for (const [u, v] of [[0, 0], [w, 0], [w, h], [0, h], [37, 81]]) {
      const [px, py] = rotatePoint(u, v, w, h, rot);
      // аффинное отображение = rotatePoint
      assert.ok(approx(aff.a * u + aff.c * v + aff.e, px), `aff x rot ${rot}`);
      assert.ok(approx(aff.b * u + aff.d * v + aff.f, py), `aff y rot ${rot}`);
      // CTM Canvas2D: пиксель растра (u,v) → та же экранная точка, что и локальный (px,py) части
      const sx = m.a * u + m.c * v + m.e;
      const sy = m.b * u + m.d * v + m.f;
      assert.ok(approx(sx, cx + ppu * px), `screen x rot ${rot}: ${sx} vs ${cx + ppu * px}`);
      assert.ok(approx(sy, cy + ppu * py), `screen y rot ${rot}: ${sy} vs ${cy + ppu * py}`);
    }
    // UV-путь three.js использует toOriginal: точка повёрнутой части → пиксель листа
    const [lx, ly] = [73.5, 19.25];
    const [ou, ov] = toOriginal(lx, ly, w, h, rot);
    const [backX, backY] = rotatePoint(ou, ov, w, h, rot);
    assert.ok(approxPt([backX, backY], [lx, ly]), `UV roundtrip rot ${rot}`);
  }
});

/* ─────────────────────────── netRooms: имена, флаги, поворот ─────────────────────────── */

test('normalizeNetRooms: name = displayLabel || name || label, поворот center, без фильтра по буквам', () => {
  const rooms = normalizeNetRooms([
    { id: 'r:420', name: '420', center: [10, 20] },
    { id: 'r:420u', displayLabel: '420ю', label: '420 (старое)', center: [10, 20], sheet: 118 },
    { id: 'r:label', label: '1015л', point: [200, 100] },
    { id: 'r:letter', name: '427Ю', center: [0, 0] }, // буква в другом регистре — не повод отбрасывать
    { id: 'r:suffix', displayLabel: '431а', name: '431a', label: '431a', center: [50, 25], inferred: true },
  ], 200, 100, 90);
  assert.equal(rooms.length, 5);
  assert.deepEqual(rooms[0], { id: 'r:420', name: '420', center: [80, 10], uncertain: false, inferred: false, sheet: null });
  assert.equal(rooms[1].name, '420ю');
  assert.equal(rooms[1].sheet, 118);
  assert.deepEqual(rooms[1].center, [80, 10]);
  assert.equal(rooms[2].name, '1015л');
  assert.deepEqual(rooms[2].center, [0, 200]); // (200,100) → (h-y=0, x=200)
  assert.equal(rooms[3].name, '427Ю');
  assert.equal(rooms[4].name, '431а');
  assert.equal(rooms[4].inferred, true);
  assert.equal(rooms[4].center !== undefined, true);
});

test('normalizeNetRooms: uncertain (без имени можно) и inferred; мусорные записи отбрасываются', () => {
  const rooms = normalizeNetRooms([
    { id: 'u:1', uncertain: true, center: [5, 5], inferred: true }, // флаги вместе → uncertain старше
    { id: 'u:2', uncertain: true, name: '???', label: '?', point: [100, 50] },
    { id: 'i:1', name: '420', inferred: true, center: [10, 20] },
    { id: 'bad:1', name: '', center: [1, 1] },        // не uncertain и без имени — нельзя подписать
    { id: 'bad:2', name: '420', center: ['x', 1] },   // нечисловой центр
    { id: 'bad:3', name: '420' },                      // нет center/point
    null, 'строка', 42,
  ], 100, 50, 180);
  assert.equal(rooms.length, 3);
  assert.deepEqual(rooms[0], { id: 'u:1', name: '', center: [95, 45], uncertain: true, inferred: false, sheet: null });
  assert.equal(rooms[1].uncertain, true);
  assert.equal(rooms[1].inferred, false);
  assert.deepEqual(rooms[1].center, [0, 0]);
  assert.equal(rooms[2].inferred, true);
  assert.equal(rooms[2].uncertain, false);
  assert.deepEqual(rooms[2].center, [90, 30]);
});

test('roomDisplay: «?» с доступным текстом «Номер не подтверждён» vs приглушённое «≈номер»', () => {
  const u = roomDisplay({ name: '', uncertain: true });
  assert.deepEqual(u, {
    text: '?',
    ariaLabel: UNCERTAIN_LABEL,
    title: 'Номер не подтверждён',
    interactive: false,
    uncertain: true,
    inferred: false,
    muted: true,
  });
  assert.equal(UNCERTAIN_LABEL, 'Номер не подтверждён');

  const plain = roomDisplay({ name: '420' });
  assert.equal(plain.text, '420');
  assert.equal(plain.interactive, true);
  assert.equal(plain.inferred, false);
  assert.equal(plain.muted, false);
  assert.equal(plain.ariaLabel, 'Номер 420: показать на плане');

  const inf = roomDisplay({ name: '431а', inferred: true });
  assert.equal(inf.text, '≈431а');
  assert.equal(inf.interactive, true);
  assert.equal(inf.inferred, true);
  assert.equal(inf.muted, true);
  assert.match(inf.ariaLabel, /предположительно/);
  assert.match(inf.title, /Предположительно/);

  // уже стоящий «≈» не удваиваем
  assert.equal(roomDisplay({ name: '≈431а', inferred: true }).text, '≈431а');
  assert.equal(roomDisplay(null), null);
  assert.equal(roomDisplay({ name: '   ' }), null);
});

/* ─────────────────────────── normalizeLevel: составной план с rotate ─────────────────────────── */

test('normalizeLevel: rotate 90/180/270 применяется к slabs, netRooms, bbox; interior только при rotate 0', () => {
  const level = {
    id: 9101,
    label: '1 этаж · синтетика',
    // w/h не заданы — должны вывестись из повёрнутых частей: ox + w'*scale
    parts: [
      part({
        level: 118, w: 200, h: 100, rotate: 90, scale: 2, offset: [50, 30],
        netRooms: [
          { id: 'r:1', displayLabel: '101', label: '101-старое', center: [10, 20] },
          { id: 'u:1', uncertain: true, center: [200, 100], inferred: true },
        ],
        interior: { broken: true }, // у повёрнутой части (90°) interior игнорируется целиком
      }),
      part({
        level: 75, w: 120, h: 60, rotate: 180, scale: 1, offset: [500, 0],
        netRooms: [{ id: 'r:2', name: '202', center: [5, 7] }],
        interior: interiorFor(120, 60, '202'), // тоже отбрасывается: поворот 180°
      }),
      part({
        level: 109, w: 80, h: 40, rotate: 270, scale: 1.5, offset: [700, 10],
        netRooms: [{ id: 'r:3', name: '303', point: [10, 5] }],
      }),
      part({
        level: 21, w: 50, h: 20, rotate: 0, scale: 1, offset: [900, 0],
        netRooms: [{ id: 'r:4', name: '404', center: [1, 2], sheet: 21 }],
        interior: interiorFor(50, 20, '404'), // rotate 0 — ручная 3D-часть сохраняет interior (как 78/103/121 в 9104)
      }),
    ],
  };
  const res = normalizeLevel(level);
  assert.ok(res.norm, JSON.stringify(res.error));
  const { norm, counts, manual } = res;
  assert.equal(manual, true, 'часть с rotate 0 и interior остаётся ручной 3D-геометрией');
  assert.equal(counts.parts, 4);
  assert.equal(counts.manualParts, 1);
  assert.equal(counts.rasterParts, 3);
  assert.equal(norm.meters, true);
  assert.equal(norm.U, 10); // d.s * interior.unit = 1 * 10
  assert.equal(norm.W, 950);  // max(50+100*2, 500+120, 700+40*1.5, 900+50)
  assert.equal(norm.H, 430);  // max(30+200*2, 0+60, 10+80*1.5, 20)

  const [a, b, c, d] = norm.parts;
  // ── часть A: rotate 90, исходный лист 200×100 → локальные 100×200
  assert.equal(a.rot, 90);
  assert.deepEqual([a.w, a.h, a.rw, a.rh], [100, 200, 200, 100]);
  assert.deepEqual([a.ox, a.oy, a.s], [50, 30, 2]);
  assert.equal(a.interior, undefined);
  // slabs повёрнуты: (0,0),(200,0),(200,100),(0,100) → (100,0),(100,200),(0,200),(0,0)
  assert.ok(approxPt(a.slabs[0][0], [100, 0]) && approxPt(a.slabs[0][1], [100, 200]) && approxPt(a.slabs[0][2], [0, 200]) && approxPt(a.slabs[0][3], [0, 0]));
  assert.deepEqual(a.netRooms[0], { id: 'r:1', name: '101', center: [80, 10], uncertain: false, inferred: false, sheet: null });
  assert.deepEqual(a.netRooms[1], { id: 'u:1', name: '', center: [0, 200], uncertain: true, inferred: false, sheet: null });

  // ── часть B: rotate 180
  assert.equal(b.rot, 180);
  assert.deepEqual([b.w, b.h, b.rw, b.rh], [120, 60, 120, 60]);
  assert.equal(b.interior, undefined);
  assert.deepEqual(b.slabs[0], [[120, 60], [0, 60], [0, 0], [120, 0]]);
  assert.deepEqual(b.netRooms[0].center, [115, 53]);

  // ── часть C: rotate 270, исходный лист 80×40 → локальные 40×80
  assert.equal(c.rot, 270);
  assert.deepEqual([c.w, c.h, c.rw, c.rh], [40, 80, 80, 40]);
  assert.deepEqual(c.slabs[0], [[0, 80], [0, 0], [40, 0], [40, 80]]);
  assert.deepEqual(c.netRooms[0].center, [5, 70]); // (10,5) → (y=5, w-x=70)

  // ── часть D: rotate 0 — interior СОХРАНЯЕТСЯ (ручная 3D-часть), не повёрнута
  assert.equal(d.rot, 0);
  assert.ok(d.interior && d.interior.rooms.length === 1 && d.interior.rooms[0].name === '404');
  assert.deepEqual([d.w, d.h, d.rw, d.rh], [50, 20, 50, 20]);
  assert.deepEqual(d.netRooms[0], { id: 'r:4', name: '404', center: [1, 2], uncertain: false, inferred: false, sheet: 21 });
});

test('normalizeLevel: rotate принимает числовую строку, мусор — INVALID_LEVEL', () => {
  const mk = (rotate) => ({ id: 1, label: 'x', w: 300, h: 200, parts: [part({ level: 1, w: 100, h: 50, rotate, offset: [0, 0], scale: 1 })] });
  const okRes = normalizeLevel(mk('270'));
  assert.ok(okRes.norm, JSON.stringify(okRes.error));
  assert.equal(okRes.norm.parts[0].rot, 270);
  assert.deepEqual([okRes.norm.parts[0].w, okRes.norm.parts[0].h], [50, 100]);
  for (const bad of [45, -90, 360, 90.5, 'abc', '', true]) {
    const r = normalizeLevel(mk(bad));
    assert.ok(r.error, `rotate=${JSON.stringify(bad)} должен быть ошибкой`);
    assert.equal(r.error.code, 'INVALID_LEVEL');
    assert.equal(r.error.message, 'Некорректный поворот части этажа');
  }
});

test('normalizeLevel: clip задаётся в общих координатах уровня и применяется ПОСЛЕ поворота/scale/offset', () => {
  // лист 200×100, rotate 90 → локальные 100×200; scale 2, offset [50, 30]
  // общие координаты плиты: x 50..250, y 30..430; clip [60..160]×[100..300] → локальные x' 5..55, y' 35..135
  const res = normalizeLevel({
    id: 1, label: 'clip', w: 300, h: 500,
    parts: [part({
      level: 118, w: 200, h: 100, rotate: 90, scale: 2, offset: [50, 30],
      clip: { x0: 60, x1: 160, y0: 100, y1: 300 },
      netRooms: [
        { id: 'in', name: 'внутри', center: [50, 50] },   // → лок. (50, 50) → общ. (150, 130) — внутри clip
        { id: 'out', name: 'снаружи', center: [0, 0] },   // → лок. (100, 0) → общ. (250, 30) — вне clip
      ],
    })],
  });
  assert.ok(res.norm, JSON.stringify(res.error));
  const p = res.norm.parts[0];
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of p.slabs[0]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  assert.ok(approxPt([x0, y0], [5, 35], 1e-6), `bbox ${x0},${y0}`);
  assert.ok(approxPt([x1, y1], [55, 135], 1e-6), `bbox ${x1},${y1}`);
  assert.equal(p.netRooms.length, 1);
  assert.equal(p.netRooms[0].id, 'in');
  assert.deepEqual(p.netRooms[0].center, [50, 50]); // координата остаётся в локальной (повёрнутой) системе
  // явный шов сохранён отдельно: полный прямоугольник листа, обрезанный ТОЛЬКО clip (без автостен)
  assert.deepEqual(p.clip, { x0: 60, y0: 100, x1: 160, y1: 300 });
  assert.ok(Array.isArray(p.rasterClip) && p.rasterClip.length === 4, 'rasterClip — прямоугольник полного листа по шву');
  let rx0 = Infinity, rx1 = -Infinity, ry0 = Infinity, ry1 = -Infinity;
  for (const [x, y] of p.rasterClip) { rx0 = Math.min(rx0, x); rx1 = Math.max(rx1, x); ry0 = Math.min(ry0, y); ry1 = Math.max(ry1, y); }
  assert.ok(approxPt([rx0, ry0], [5, 35], 1e-6) && approxPt([rx1, ry1], [55, 135], 1e-6), 'rasterClip совпадает с локальными границами шва');
});

test('normalizeLevel: ручные 3D-планы и прежние склейки без rotate не меняются', () => {
  // одиночный ручной лист
  const single = normalizeLevel({
    id: 121, label: '4', w: 80, h: 40,
    slabs: [rect(80, 40)], walls: [], imageUrl: 'atlas/121.webp',
    interior: interiorFor(80, 40, '420'),
    netRooms: [{ id: 'r:420', name: '420', center: [20, 20] }],
  });
  assert.ok(single.norm, JSON.stringify(single.error));
  assert.equal(single.manual, true);
  const sp = single.norm.parts[0];
  assert.equal(sp.rot, 0);
  assert.deepEqual([sp.w, sp.h, sp.rw, sp.rh], [80, 40, 80, 40]);
  assert.ok(sp.interior && sp.interior.rooms.length === 1);
  assert.deepEqual(sp.netRooms[0].center, [20, 20]);

  // прежняя склейка: у части нет поля rotate → interior сохраняется
  const legacy = normalizeLevel({
    id: 9104, label: '4 этаж', w: 400, h: 200,
    parts: [
      { ...part({ level: 121, w: 100, h: 50, rotate: undefined, offset: [0, 0], scale: 2 }), interior: interiorFor(100, 50, '420') },
      part({ level: 103, w: 100, h: 50, offset: [200, 0], scale: 1 }),
    ],
  });
  // rotate: undefined в объекте — поле фактически отсутствует (как в старом composites.json)
  assert.ok(legacy.norm, JSON.stringify(legacy.error));
  assert.equal(legacy.manual, true);
  assert.equal(legacy.norm.parts[0].interior !== undefined, true);
  assert.equal(legacy.norm.parts[0].rot, 0);
  assert.equal(legacy.norm.parts[0].interior.rooms[0].name, '420');
});

test('normalizeLevel: реальные части composites.json (ГУК 1–5) нормализуются; rotate учитывается', () => {
  const comps = readJson('public/data/composites.json');
  const atlas = readJson('public/atlas/index.json');
  const dims = new Map();
  for (const b of atlas.buildings) for (const l of b.levels) dims.set(l.id, [l.w, l.h]);
  assert.ok(comps.composites.length >= 3);
  for (const comp of comps.composites.slice(0, 3)) {
    const parts = comp.parts.map((p) => {
      const [w, h] = dims.get(p.level) || [comp.w, comp.h];
      return part({
        level: p.level, w, h, offset: p.offset, scale: p.scale,
        ...(p.rotate != null ? { rotate: p.rotate } : {}),
      });
    });
    const res = normalizeLevel({ id: comp.id, label: comp.label, w: comp.w, h: comp.h, parts });
    assert.ok(res.norm, `composite ${comp.id}: ${JSON.stringify(res.error)}`);
    assert.equal(res.manual, false);
    assert.equal(res.norm.parts.length, comp.parts.length);
    for (let i = 0; i < parts.length; i++) {
      const rot = Number(comp.parts[i].rotate) || 0;
      const [ew, eh] = rotatedSize(parts[i].w, parts[i].h, rot);
      assert.deepEqual([res.norm.parts[i].w, res.norm.parts[i].h], [ew, eh]);
      assert.deepEqual([res.norm.parts[i].rw, res.norm.parts[i].rh], [parts[i].w, parts[i].h]);
      assert.equal(res.norm.parts[i].rot, rot);
    }
  }
});

test('normalizeLevel 9104: ручные 3D-части 78+103+121 сохраняют interior, клуб 69 (rotate 270) — растр; швы joints.md', () => {
  const comps = readJson('public/data/composites.json');
  const atlas = readJson('public/atlas/index.json');
  const dims = new Map();
  for (const b of atlas.buildings) for (const l of b.levels) dims.set(l.id, [l.w, l.h]);
  const comp = comps.composites.find((c) => c.id === 9104);
  const tower = comp.parts.find((p) => p.role === 'tower');
  const XL = tower.offset[0] + comps.anchors.left[0];
  const XR = tower.offset[0] + comps.anchors.right[0];
  const inter = new Map([121, 78, 103].map((id) => [id, readJson(`public/interiors/${id}.json`)]));
  const clipFor = (role) => (role === 'south' ? { x1: XL } : role === 'tower' ? { x0: XL, x1: XR } : role === 'north' ? { x0: XR } : undefined);
  // как app.js: rotate передаётся числом (0 для старых трёх), clip — швы joints.md, interior — из /interiors/
  const parts = comp.parts.map((p) => {
    const [w, h] = dims.get(p.level);
    return part({
      level: p.level, w, h, slabs: [rect(w, h)], walls: [], offset: p.offset, scale: p.scale,
      rotate: Number.isFinite(Number(p.rotate)) ? Number(p.rotate) : 0,
      clip: clipFor(p.role),
      interior: inter.get(p.level),
    });
  });
  const res = normalizeLevel({ id: comp.id, label: comp.label, w: comp.w, h: comp.h, parts });
  assert.ok(res.norm, JSON.stringify(res.error));
  assert.equal(res.manual, true, '4 этаж снова ручной 3D-план (объёмные стены/пороги)');
  assert.equal(res.counts.parts, 4);
  assert.equal(res.counts.manualParts, 3);
  assert.equal(res.counts.rasterParts, 1);
  const [south, towerP, north, club] = res.norm.parts;
  for (const p of [south, towerP, north]) {
    assert.equal(p.rot, 0);
    assert.ok(p.interior && p.interior.walls.length > 0 && p.interior.rooms.length > 0, `ручная геометрия листа ${p.rw}×${p.rh} на месте`);
    assert.ok(Array.isArray(p.rasterClip) && p.rasterClip.length === 4, 'растр части режется только явным швом joints.md');
  }
  assert.equal(club.rot, 270);
  assert.equal(club.interior, undefined);
  assert.equal(club.rasterClip, undefined);
  assert.deepEqual([club.ox, club.oy], [15930, 0]);
  assert.ok(approx(res.norm.U, south.s * south.interior.unit, 1e-9), 'U — общий масштаб метров (высотка листа 121)');
  // внутренние плиты ручных частей обрезаны швами joints.md (XL/XR), как и растр
  const commonX = (p, lx) => p.ox + lx * p.s;
  let maxS = -Infinity;
  for (const poly of south.interior.slabs) for (const [x] of poly) maxS = Math.max(maxS, commonX(south, x));
  assert.ok(maxS <= XL + 1e-6, `south interior slab ≤ XL (${maxS} ≤ ${XL})`);
  let minN = Infinity;
  for (const poly of north.interior.slabs) for (const [x] of poly) minN = Math.min(minN, commonX(north, x));
  assert.ok(minN >= XR - 1e-6, `north interior slab ≥ XR (${minN} ≥ ${XR})`);
  // та же сборка без rotate-числа у старых частей (rotate отсутствует) тоже manual
  const partsNoRot = comp.parts.map((p) => {
    const [w, h] = dims.get(p.level);
    return part({ level: p.level, w, h, slabs: [rect(w, h)], walls: [], offset: p.offset, scale: p.scale, ...(p.rotate != null ? { rotate: p.rotate } : {}), clip: clipFor(p.role), interior: inter.get(p.level) });
  });
  const res2 = normalizeLevel({ id: comp.id, label: comp.label, w: comp.w, h: comp.h, parts: partsNoRot });
  assert.ok(res2.norm && res2.manual && res2.counts.manualParts === 3 && res2.counts.rasterParts === 1);
});

test('composites.json: 23 листа в 5 сборках, привязки joints.md (dx=460, dy, rotate 180/270), без «секций»', () => {
  const comps = readJson('public/data/composites.json');
  const atlas = readJson('public/atlas/index.json');
  const atlasIds = new Set();
  for (const b of atlas.buildings) for (const l of b.levels) atlasIds.add(l.id);
  // эталон из .studio/nav-ref/p2/joints.md: [role, level, rotate, scale, offset]
  const EXPECT = {
    9101: [1, 17157, 12598, [
      ['south', 118, 0, 1.63, [460, 6495.74]], ['tower', 75, 0, 1, [6882.89, 8295.92]],
      ['north', 109, 0, 1.775, [9885.84, 5980]], ['palace', 62, 180, 4.115, [51.95, 0]],
      ['club', 66, 270, 0.917, [15455, 3725]],
    ]],
    9102: [2, 16778, 12193, [
      ['south', 119, 0, 1.6, [460, 6420.62]], ['tower', 76, 0, 1, [6756.4, 8261.22]],
      ['north', 106, 0, 1.69, [9766.33, 5940]], ['palace', 64, 180, 4.075, [86.25, 0]],
      ['club', 67, 270, 0.924, [15296, 3704]],
    ]],
    9103: [3, 16924, 12232, [
      ['south', 120, 0, 1.64, [460, 6471.42]], ['tower', 77, 0, 1, [6842.56, 8261.22]],
      ['north', 104, 0, 1.69, [9852.49, 5940]], ['palace', 111, 180, 4.12, [47.56, 0]],
      ['club', 68, 270, 0.919, [15347, 3710]],
    ]],
    9104: [4, 17285, 8447, [
      ['south', 121, 0, 1.72, [460, 2946.38]], ['tower', 78, 0, 1, [7253.48, 4242.58]],
      ['north', 103, 0, 1.714, [10264.37, 2520]], ['club', 69, 270, 0.89, [15930, 0]],
    ]],
    9105: [5, 16910, 8592, [
      ['south', 122, 0, 1.63, [460, 2951.93]], ['tower', 79, 0, 1, [6878, 4212.58]],
      ['north', 102, 0, 1.714, [9888.89, 2490]], ['club', 70, 270, 0.89, [15545, 0]],
    ]],
  };
  assert.equal(comps.composites.length, 5);
  const allLevels = [];
  for (const comp of comps.composites) {
    const [floor, W, H, expParts] = EXPECT[comp.id];
    assert.equal(comp.floor, floor);
    assert.equal(comp.w, W, `${comp.id} w`);
    assert.equal(comp.h, H, `${comp.id} h`);
    assert.equal(comp.parts.length, expParts.length, `${comp.id}: частей ${comp.parts.length}`);
    assert.equal(comp.parts.length, floor <= 3 ? 5 : 4, '1–3 этажи — 5 частей, 4–5 — 4 части');
    comp.parts.forEach((p, i) => {
      const [role, level, rotate, scale, offset] = expParts[i];
      assert.equal(p.role, role, `${comp.id}[${i}].role`);
      assert.equal(p.level, level, `${comp.id}[${i}].level`);
      assert.equal(p.rotate || 0, rotate, `${comp.id}[${i}].rotate`);
      assert.ok(approx(p.scale, scale, 1e-12), `${comp.id}[${i}].scale ${p.scale}`);
      assert.deepEqual(p.offset, offset, `${comp.id}[${i}].offset`);
      assert.ok(atlasIds.has(p.level), `лист ${p.level} есть в atlas/index.json`);
      allLevels.push(p.level);
    });
  }
  // охват: 23 листа, все уникальны, ни один не склеен сам с собой / дважды
  assert.equal(allLevels.length, 23);
  assert.equal(new Set(allLevels).size, 23);
  const txt = JSON.stringify(comps);
  assert.ok(!/секц/i.test(txt), 'в composites.json не должно быть названий старых «секций»');
  assert.ok(!/3 секции/i.test(txt));
  // старые три части сохранили взаимное положение: к прежним offset (база main 4703f1e)
  // добавлены dx=460 и dy этажа; проверяем, что разности координат не изменились
  const OLD = {
    9101: { dy: 5980, sx: 0, sy: 515.74, tx: 6422.89, ty: 2315.92, nx: 9425.84, ny: 0 },
    9102: { dy: 5940, sx: 0, sy: 480.62, tx: 6296.4, ty: 2321.22, nx: 9306.33, ny: 0 },
    9103: { dy: 5940, sx: 0, sy: 531.42, tx: 6382.56, ty: 2321.22, nx: 9392.49, ny: 0 },
    9104: { dy: 2520, sx: 0, sy: 426.38, tx: 6793.48, ty: 1722.58, nx: 9804.37, ny: 0 },
    9105: { dy: 2490, sx: 0, sy: 461.93, tx: 6418.0, ty: 1722.58, nx: 9428.89, ny: 0 },
  };
  for (const comp of comps.composites) {
    const [s, t, n] = comp.parts;
    const o = OLD[comp.id];
    assert.ok(approx(s.offset[0], o.sx + 460) && approx(s.offset[1], o.sy + o.dy), `${comp.id} south = old + [460, dy]`);
    assert.ok(approx(t.offset[0], o.tx + 460) && approx(t.offset[1], o.ty + o.dy), `${comp.id} tower = old + [460, dy]`);
    assert.ok(approx(n.offset[0], o.nx + 460) && approx(n.offset[1], o.ny + o.dy), `${comp.id} north = old + [460, dy]`);
    assert.ok(approx(t.offset[0] - s.offset[0], o.tx - o.sx), `${comp.id} tower.x − south.x не изменился`);
    assert.ok(approx(n.offset[0] - s.offset[0], o.nx - o.sx), `${comp.id} north.x − south.x не изменился`);
    assert.ok(approx(t.offset[1] - s.offset[1], o.ty - o.sy), `${comp.id} tower.y − south.y не изменился`);
    assert.ok(approx(n.offset[1] - s.offset[1], o.ny - o.sy), `${comp.id} north.y − south.y не изменился`);
  }
});

test('sheetMaskPolicy не изменён; floor3d.js экспортирует normalizeLevel и использует floor-transform.js', () => {
  assert.deepEqual(sheetMaskPolicy(1, false), { maskScan: false, fullRect: true, manual3d: false });
  assert.deepEqual(sheetMaskPolicy(1, true), { maskScan: false, fullRect: true, manual3d: true });
  assert.deepEqual(sheetMaskPolicy(3, true), { maskScan: true, fullRect: false, manual3d: true });
  assert.equal(typeof normalizeLevel, 'function');
  const src = fs.readFileSync(path.join(root, 'public/js/floor3d.js'), 'utf8');
  for (const frag of ["from './floor-transform.js'", 'drawRotatedImage', 'rasterScreenMatrix', 'normalizeNetRooms', 'roomDisplay', 'function clearLabelEls()']) {
    assert.ok(src.includes(frag), `floor3d.js: нет ${frag}`);
  }
});
