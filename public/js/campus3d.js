// Объёмный архитектурный макет кампуса МГТУ (WebGL, локальный three.js r180).
// Данные: site-layout.json v2 (реальная посадка, метры) + campus-scene.json / osm-context.json (Яуза, мосты, улицы, парки, деревья;
// © OpenStreetMap contributors, ODbL 1.0) + материалы public/materials/{arcade,tower,palace,glass,brick,ulk,zinc,verdigris,gravel}.webp
// (соглашение: фасад 4 этажа × 4 пролёта ≈ 14×14 м, кровли ≈ 10 м; при отсутствии файла — процедурный аналог).
// 2D-ортография и fallback без WebGL — campus.js (SVG).

import * as THREE from '../assets/vendor/three/three.module.min.js';
import {
  cleanRing, ringArea, polyCentroid, polyBBox, pointInRing, pointToRingDist, offsetRing, insetRing, normRing,
  planPartRoof, skirtData, porticoSpec,
  GATES, GATE_LABELS, GATE_ANCHORS, GATEHOUSE_OSM, FOUNTAIN, MONUMENT, PORTAL, MONUMENT_RING, YARD_PATHS,
  ULK_BRIDGE, ULK_BRIDGE_PROFILE, ulkBridgeDeckY, ulkBridgeAt, ulkBridgeResample, GUK_FOCUS, GROUND_Y, CAMERA_LIMITS,
  viewportInfo, projectPoint, groundPointAtScreen, zoomAtGround, panGround, pinchStep, fitViewToPoints,
  layoutLabels, leaderAnchor, isGatehouseContextPolygon, yardBlocksTree, PALACE_PORTICO, distPointSeg, yardUV,
} from './campus-geometry.js';
import {
  ENTRANCE_COLORS, ENTRANCE_LABEL, ENTRANCE_C3D_CSS, isUlkAtlasId, readEntrances, entranceLabelSize,
  entranceLayoutId, entranceGroundPoint, makeEntranceLayoutItem, entranceLeaderGeometry,
} from './entrance-labels.js';
import {
  RIVER_FACADES, RIVER_ROOFS, ASTRA_PATH, ASTRA_TYPES, THEME_MS, THEME_MS_LOW, THEME_EASE, WINDOW_SEQ,
  GLASS, NIGHT_TARGETS, THEME_TONE, smoothstep, cubicBezierEase, facadeRowLayout, parseAstraMesh,
} from './campus-light.js';

/** Свой CSS подписей КПП/Портала (подключается из JS, без правки app.css). */
export function injectCampusStyles(href) {
  if (typeof document === 'undefined' || !document.head) return;
  const url = href || new URL('../css/campus-nav.css', import.meta.url).href;
  if (document.querySelector('link[data-campus-nav-css]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet'; link.href = url; link.dataset.campusNavCss = '1';
  document.head.appendChild(link);
}

export function isCampusWebGLAvailable() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch (e) { return false; }
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const FLOOR_H = 3.5;          // высота этажа, м (4 этажа = 14 м = 1 тайл фасада)
const TILE = 14;              // тайл фасада, м (4 этажа × 4 пролёта)
const ROOF_TILE = 10;         // тайл кровли, м
// Дом физики · Клубный корпус (стр. 2): участок общей кровли между Северным крылом и Слободским дворцом
// (четырёхугольник в метрах site-layout), плоская подсветка на существующей поверхности, без второго объёма.
const CLUB_ROOF_QUAD = [[4.5, -117], [52.7, -100.45], [45.3, -78.5], [-3.1, -96.7]];
const CLUB_ANCHOR_XZ = [24, -95];   // приближение (не вход и не парковка)
let CLUB_ROOF_Y = 19.06;            // верх кровли Северного крыла (уточняется после постройки кровли)
const TARGET_Y = 2;                 // постоянная высота цели камеры (не меняется при pan/zoom/orbit)
const GATE_ZOOM = 1.32;             // «достаточный масштаб» для подписей КПП вне фокуса ГУК
const GATE_ANCHOR_Y = { 'gate:1': 5.2, 'gate:2': 5.0, 'gate:portal': 4.4 }; // кольцо — на настоящем входе (портал: фасад со стороны Яузы)

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

/* ------------------------------------------------------------------ */
/* Процедурные материалы-аналоги (используются, пока нет webp)        */
/* ------------------------------------------------------------------ */

const FALLBACK_STYLE = {
  palace:  { wall: '#EFE4D0', wall2: '#E6D8C0', glass: ['#6F9BDD', '#A9C8F2'], frame: '#FBF7EE', floors: 4, bays: 4, arch: true },
  tower:   { wall: '#ECEFF3', wall2: '#E2E7EE', glass: ['#5F8FD8', '#A3C5F0'], frame: '#FFFFFF', floors: 4, bays: 4, pilaster: true },
  arcade:  { wall: '#EAECEF', wall2: '#DFE3E9', glass: ['#6E9ADB', '#B4D0F3'], frame: '#F9FAFC', floors: 4, bays: 4, bands: true },
  glass:   { wall: '#DCE8F7', wall2: '#D2E0F2', glass: ['#6C99DB', '#A8C9F3'], frame: '#F4F8FD', floors: 4, bays: 4, curtain: true },
  brick:   { wall: '#B86A52', wall2: '#A85D47', glass: ['#6D98D8', '#A6C6EF'], frame: '#F3EEE6', floors: 4, bays: 4, brick: true },
  ulk:     { wall: '#E8EEF6', wall2: '#DDE6F1', glass: ['#5E8FD9', '#9FC3F0'], frame: '#FFFFFF', floors: 4, bays: 4, fins: true },
  copper:  { wall: '#C4875A', wall2: '#B3774C', glass: ['#8A5B3A', '#A96F45'], frame: '#D9A374', floors: 4, bays: 8, lamella: true },
  // процедурные подложки для новых материалов river/*.webp (используются только при отказе картинки)
  quantum: { wall: '#DDE6F2', wall2: '#D2DDEB', glass: ['#5B8CD6', '#9FC6F2'], frame: '#F4F8FD', floors: 4, bays: 4, curtain: true },
  lab:     { wall: '#E7DCCB', wall2: '#DCCFB9', glass: ['#5E8FD5', '#A3C5F0'], frame: '#F7F3EA', floors: 4, bays: 4 },
  stone:   { wall: '#D9D2C2', wall2: '#CEC6B4', glass: ['#4F7CC4', '#8FB4E8'], frame: '#EFEAE0', floors: 4, bays: 4 },
  amber:   { wall: '#D8B27A', wall2: '#C9A268', glass: ['#5A86C8', '#A6C4EA'], frame: '#F3E3C6', floors: 4, bays: 4, curtain: true },
  slab:    { wall: '#C9CED2', wall2: '#BFC5CA', glass: ['#5684C6', '#9DBFE9'], frame: '#E8ECEF', floors: 4, bays: 4, fins: true },
  civic:   { wall: '#E9E0CE', wall2: '#DED2BC', glass: ['#5A86CC', '#9DBFE9'], frame: '#F8F4EC', floors: 4, bays: 4, bands: true },
};

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

function fallbackFacade(name) {
  const S = FALLBACK_STYLE[name] || FALLBACK_STYLE.arcade;
  return canvasTex(512, 512, (g, W, H) => {
    // фон-стена (верх = верх тайла = 4-й этаж)
    const wg = g.createLinearGradient(0, 0, 0, H);
    wg.addColorStop(0, S.wall); wg.addColorStop(1, S.wall2);
    g.fillStyle = wg; g.fillRect(0, 0, W, H);
    if (S.brick) {
      for (let y = 0; y < H; y += 8) {
        g.fillStyle = 'rgba(90,45,32,0.10)'; g.fillRect(0, y, W, 1.2);
        for (let x = (y / 8) % 2 ? 0 : 16; x < W; x += 32) { g.fillStyle = 'rgba(90,45,32,0.08)'; g.fillRect(x, y, 1.2, 8); }
      }
      for (let i = 0; i < 500; i++) { const r = Math.abs(Math.sin(i * 12.9) * 43758.5) % 1; g.fillStyle = `rgba(${r > 0.5 ? '255,220,200' : '60,25,15'},${0.05 + r * 0.06})`; g.fillRect(r * W, ((i * 53) % H), 10, 4); }
    }
    const bays = S.bays, floors = S.floors;
    const cw = W / bays, ch = H / floors;
    // горизонтальные пояса
    for (let f = 0; f < floors; f++) {
      const y0 = f * ch;
      g.fillStyle = S.brick ? 'rgba(245,235,220,0.55)' : 'rgba(255,255,255,0.65)';
      g.fillRect(0, y0, W, 5);
      g.fillStyle = 'rgba(120,135,160,0.22)'; g.fillRect(0, y0 + 5, W, 3);
    }
    for (let f = 0; f < floors; f++) {
      for (let b = 0; b < bays; b++) {
        const x0 = b * cw, y0 = f * ch;
        const r = Math.abs(Math.sin((b + 1) * 12.9898 + (f + 1) * 78.233) * 43758.5453) % 1;
        if (S.curtain || S.fins) {
          // сплошное остекление с импостами
          const mx = S.fins ? 9 : 5;
          const wx = x0 + mx, wy = y0 + 10, ww = cw - mx * 2, wh = ch - 17;
          const gl = g.createLinearGradient(wx, wy, wx + ww, wy + wh);
          gl.addColorStop(0, S.glass[0]); gl.addColorStop(0.55, S.glass[1]); gl.addColorStop(1, S.glass[0]);
          g.fillStyle = gl; g.fillRect(wx, wy, ww, wh);
          g.fillStyle = 'rgba(255,255,255,0.30)'; g.fillRect(wx, wy, ww, 4);
          g.fillStyle = r > 0.82 ? 'rgba(255,236,190,0.75)' : 'rgba(255,255,255,0.18)';
          if (r > 0.82) g.fillRect(wx + 2, wy + 4, ww - 4, wh - 8);
          g.fillStyle = S.frame;
          g.fillRect(x0 + (S.fins ? 0 : 1.5), y0 + 4, S.fins ? 5 : 3, ch - 8); // стойка
          g.fillStyle = 'rgba(255,255,255,0.85)'; g.fillRect(x0, y0 + ch - 9, cw, 3); // ригель
          if (S.fins) { g.fillStyle = 'rgba(30,60,110,0.25)'; g.fillRect(x0 + 5, y0 + 10, 1.5, ch - 17); }
          continue;
        }
        // обычное окно в каменной стене
        const wx = x0 + cw * 0.26, wy = y0 + ch * 0.22, ww = cw * 0.48, wh = ch * 0.56;
        const frame = S.brick ? 4 : 5.5;
        g.fillStyle = S.frame;
        if (S.arch) {
          g.beginPath(); g.moveTo(wx - frame, wy + wh + frame); g.lineTo(wx - frame, wy + ww * 0.5);
          g.arc(wx + ww / 2, wy + ww * 0.5, ww / 2 + frame, Math.PI, 0); g.lineTo(wx + ww + frame, wy + wh + frame); g.closePath(); g.fill();
          g.fillStyle = 'rgba(120,100,70,0.25)'; g.fillRect(wx - frame - 2, wy + wh + frame, ww + frame * 2 + 4, 3);
        } else {
          g.fillStyle = 'rgba(120,110,95,0.30)'; g.fillRect(wx - frame + 1.5, wy - frame + 2, ww + frame * 2 - 3, wh + frame * 2 - 2);
          g.fillStyle = S.frame; g.fillRect(wx - frame, wy - frame, ww + frame * 2, wh + frame * 2);
        }
        const gl = g.createLinearGradient(wx, wy, wx + ww, wy + wh);
        if (r > 0.9) { gl.addColorStop(0, '#F3DDB4'); gl.addColorStop(1, '#E9C88F'); }
        else { gl.addColorStop(0, S.glass[0]); gl.addColorStop(0.55, '#8FB6EE'); gl.addColorStop(1, S.glass[1]); }
        g.fillStyle = gl;
        if (S.arch) { g.beginPath(); g.moveTo(wx, wy + wh); g.lineTo(wx, wy + ww * 0.5); g.arc(wx + ww / 2, wy + ww * 0.5, ww / 2, Math.PI, 0); g.lineTo(wx + ww, wy + wh); g.closePath(); g.fill(); }
        else g.fillRect(wx, wy, ww, wh);
        g.fillStyle = 'rgba(255,255,255,0.42)'; g.fillRect(wx + 1.5, wy + 1.5, ww - 3, 4);
        g.fillStyle = 'rgba(255,255,255,0.32)'; g.fillRect(wx + ww / 2 - 1, wy, 2, wh);
        g.fillStyle = 'rgba(255,255,255,0.22)'; g.fillRect(wx, wy + wh * 0.5 - 0.8, ww, 1.6);
        g.fillStyle = 'rgba(30,55,95,0.25)'; g.fillRect(wx, wy + wh - 3, ww, 3);
        if (S.pilaster) {
          g.fillStyle = 'rgba(255,255,255,0.75)'; g.fillRect(x0 + 2, y0, 7, ch);
          g.fillStyle = 'rgba(130,145,168,0.28)'; g.fillRect(x0 + 9, y0, 2, ch);
          g.fillStyle = 'rgba(160,172,190,0.35)'; g.fillRect(x0 + cw - 4, y0, 3, ch);
        }
      }
    }
    // лёгкая тень у подножия тайла (цоколь)
    g.fillStyle = 'rgba(80,70,58,0.18)'; g.fillRect(0, H - 6, W, 6);
  });
}

function fallbackRoof(name) {
  return canvasTex(512, 512, (g, W, H) => {
    if (name === 'zinc') {
      const bg = g.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#B9C5D2'); bg.addColorStop(0.5, '#A8B6C6'); bg.addColorStop(1, '#B4C1CF');
      g.fillStyle = bg; g.fillRect(0, 0, W, H);
      const n = 12, sw = W / n;
      for (let i = 0; i <= n; i++) {
        const x = i * sw;
        g.fillStyle = 'rgba(255,255,255,0.55)'; g.fillRect(x - 2, 0, 3, H);
        g.fillStyle = 'rgba(52,70,96,0.45)'; g.fillRect(x + 1, 0, 3, H);
        g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(x + 4, 0, sw * 0.35, H);
      }
      for (let i = 0; i < 8; i++) { const y = ((i * 0.37) % 1) * H; g.fillStyle = 'rgba(40,58,84,0.28)'; g.fillRect((i * 137) % W, y, sw, 2); }
    } else if (name === 'gravel') {
      const bg = g.createLinearGradient(0, 0, W, H);
      bg.addColorStop(0, '#E7E2D8'); bg.addColorStop(0.5, '#DDD7CB'); bg.addColorStop(1, '#E4DED3');
      g.fillStyle = bg; g.fillRect(0, 0, W, H);
      const r = rng(5);
      for (let i = 0; i < 2600; i++) { const x = r() * W, y = r() * H, s = 1 + r() * 2.4; g.fillStyle = r() > 0.5 ? `rgba(120,118,112,${0.12 + r() * 0.22})` : `rgba(255,255,255,${0.25 + r() * 0.3})`; g.fillRect(x, y, s, s); }
      g.strokeStyle = 'rgba(120,114,104,0.25)'; g.lineWidth = 2;
      for (let i = 0; i <= 4; i++) { g.beginPath(); g.moveTo(i * W / 4, 0); g.lineTo(i * W / 4, H); g.stroke(); g.beginPath(); g.moveTo(0, i * H / 4); g.lineTo(W, i * H / 4); g.stroke(); }
    } else if (name === 'verdigris') {
      const bg = g.createLinearGradient(0, 0, W, H);
      bg.addColorStop(0, '#7FB7A2'); bg.addColorStop(0.5, '#6DA893'); bg.addColorStop(1, '#86BCA8');
      g.fillStyle = bg; g.fillRect(0, 0, W, H);
      for (let i = 0; i < 14; i++) {
        const x = (i / 14) * W;
        g.fillStyle = 'rgba(235,250,244,0.45)'; g.fillRect(x, 0, 3, H);
        g.fillStyle = 'rgba(30,72,62,0.30)'; g.fillRect(x + 3, 0, 3, H);
        g.fillStyle = 'rgba(255,255,255,0.10)'; g.fillRect(x + 6, 0, W / 14 * 0.5, H);
      }
      const r = rng(11);
      for (let i = 0; i < 60; i++) { g.fillStyle = `rgba(${r() > 0.5 ? '190,230,214' : '60,110,95'},0.10)`; g.beginPath(); g.ellipse(r() * W, r() * H, 14 + r() * 30, 8 + r() * 16, 0, 0, 6.3); g.fill(); }
    } else if (name === 'copper') {
      const n = 8, sw = W / n;
      for (let i = 0; i < n; i++) {
        const x = i * sw;
        const lg = g.createLinearGradient(x, 0, x + sw, 0);
        lg.addColorStop(0, '#D9A06C'); lg.addColorStop(0.45, '#B97A4C'); lg.addColorStop(0.55, '#A2663D'); lg.addColorStop(1, '#8C5632');
        g.fillStyle = lg; g.fillRect(x, 0, sw, H);
        g.fillStyle = 'rgba(40,22,10,0.42)'; g.fillRect(x, 0, 3, H);
        g.fillStyle = 'rgba(255,225,190,0.35)'; g.fillRect(x + 4, 0, 4, H);
      }
    } else {
      // ровная светлая кровля/камень
      const bg = g.createLinearGradient(0, 0, W, H);
      bg.addColorStop(0, '#F1F3F6'); bg.addColorStop(1, '#E4E8EE');
      g.fillStyle = bg; g.fillRect(0, 0, W, H);
      const r = rng(3);
      for (let i = 0; i < 500; i++) { g.fillStyle = `rgba(140,150,165,${0.04 + r() * 0.05})`; g.fillRect(r() * W, r() * H, 2, 2); }
    }
  });
}

/** Фасция из фальца: сплошная дымчато-серебристая полоса с вертикальными фальцами (своя процедурная текстура). */
function fallbackFrieze() {
  return canvasTex(512, 64, (g, W, H) => {
    const bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#C3CBD5'); bg.addColorStop(0.35, '#AAB4C0'); bg.addColorStop(1, '#98A3B0');
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    for (let i = 0; i < 4; i++) {
      const x = (i + 0.5) * (W / 4);
      g.fillStyle = 'rgba(240,245,250,0.55)'; g.fillRect(x - 2.5, 0, 2.5, H);
      g.fillStyle = 'rgba(58,70,86,0.42)'; g.fillRect(x, 0, 2, H);
      g.fillStyle = 'rgba(255,255,255,0.14)'; g.fillRect(x + 2, 0, 10, H);
    }
    g.fillStyle = 'rgba(40,52,68,0.30)'; g.fillRect(0, H - 3, W, 3);
    g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(0, 0, W, 2);
  });
}

/* ------------------------------------------------------------------ */
/* Геометрия                                                           */
/* ------------------------------------------------------------------ */

/** Внутренняя точка реального контура (наибольшая часть): центроид, иначе самая «глубокая» точка сетки. */
function interiorPointXZ(parts) {
  let best = null, bestA = 0;
  for (const p of parts || []) {
    const ring = cleanRing(p.outer || []);
    if (ring.length < 3) continue;
    const a = Math.abs(ringArea(ring));
    if (a > bestA) { bestA = a; best = ring; }
  }
  if (!best) return [0, 0];
  const c = polyCentroid(best);
  if (pointInRing(c[0], c[1], best)) return c;
  const q = polyBBox(best);
  let fx = c[0], fz = c[1], fd = -Infinity;
  const N = 22;
  for (let i = 1; i < N; i++) {
    for (let j = 1; j < N; j++) {
      const x = q.x0 + ((q.x1 - q.x0) * i) / N, z = q.y0 + ((q.y1 - q.y0) * j) / N;
      if (!pointInRing(x, z, best)) continue;
      let d = Infinity;
      for (let k = 0; k < best.length; k++) {
        const a = best[k], b = best[(k + 1) % best.length];
        const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1;
        let t = ((x - a[0]) * dx + (z - a[1]) * dz) / l2; t = clamp(t, 0, 1);
        d = Math.min(d, Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t)));
      }
      const score = d - 0.015 * Math.hypot(x - c[0], z - c[1]);
      if (score > fd) { fd = score; fx = x; fz = z; }
    }
  }
  return [fx, fz];
}
function bboxOfParts(parts) {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  parts.forEach((p) => { const q = polyBBox(p.outer); b.x0 = Math.min(b.x0, q.x0); b.y0 = Math.min(b.y0, q.y0); b.x1 = Math.max(b.x1, q.x1); b.y1 = Math.max(b.y1, q.y1); });
  return b;
}
/** Пропорциональное уменьшение кольца к центроиду контура (только для выпуклых контуров: башни Высотки). */
function scalePoly(ring, cx, cy, f) { return ring.map((p) => [cx + (p[0] - cx) * f, cy + (p[1] - cy) * f]); }

/** Вертикальные стены по контурам с UV по длине контура (без разрыва окон на дугах). */
class GeoBuilder {
  constructor() { this.pos = []; this.nor = []; this.uv = []; }
  quad(a, b, c, d, na, nb, nc, nd, uva, uvb, uvc, uvd) {
    const P = this.pos, N = this.nor, U = this.uv;
    P.push(...a, ...b, ...c, ...a, ...c, ...d);
    N.push(...na, ...nb, ...nc, ...na, ...nc, ...nd);
    U.push(...uva, ...uvb, ...uvc, ...uva, ...uvc, ...uvd);
  }
  wallRing(ring, y0, y1, v0, v1) {
    const r = cleanRing(ring);
    if (r.length < 3) return;
    const ccw = ringArea(r) > 0;
    let s = 0;
    for (let i = 0; i < r.length; i++) {
      const p = r[i], q = r[(i + 1) % r.length];
      const dx = q[0] - p[0], dz = q[1] - p[1], len = Math.hypot(dx, dz);
      if (len < 0.01) continue;
      let nx = dz / len, nz = -dx / len;
      if (!ccw) { nx = -nx; nz = -nz; }
      const u0 = s / TILE, u1 = (s + len) / TILE;
      const a = [p[0], y0, p[1]], b = [q[0], y0, q[1]], c = [q[0], y1, q[1]], d = [p[0], y1, p[1]];
      const n = [nx, 0, nz];
      // Обход треугольников согласован с наружной нормалью n: при ccw — (a,d,c,b), иначе (b,c,d,a).
      // Прежний обход (a,b,c,d) давал геометрическую нормаль внутрь, и DoubleSide переворачивал свет на фасадах.
      if (ccw) this.quad(a, d, c, b, n, n, n, n, [u0, v0], [u0, v1], [u1, v1], [u1, v0]);
      else this.quad(b, c, d, a, n, n, n, n, [u1, v0], [u1, v1], [u0, v1], [u0, v0]);
      s += len;
    }
  }
  build(seed = null) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (seed != null) g.setAttribute('aSeed', new THREE.BufferAttribute(new Float32Array(this.pos.length / 3).fill(seed), 1));
    g.computeBoundingSphere();
    return g;
  }
}

/**
 * Стены по контурам. Для высоты, кратной этажу (3.5 м), вертикальные UV выравниваются по рядам
 * (верх — на границе тайла, без резаных полуокон); иначе — прежняя раскладка от vBase.
 * seed (0..1) — детерминированный номер здания для ночного шейдера (пролёты/этажи/полоса неба).
 */
function wallsGeometry(parts, y0, y1, vBase = 0, seed = null) {
  const b = new GeoBuilder();
  let v0, v1;
  const layout = vBase === 0 ? facadeRowLayout(y1 - y0) : null;
  if (layout) { v0 = layout.v0; v1 = layout.v1; }
  else { v0 = vBase / TILE; v1 = (vBase + (y1 - y0)) / TILE; }
  parts.forEach((p) => {
    b.wallRing(p.outer, y0, y1, v0, v1);
    (p.holes || []).forEach((h) => b.wallRing(h, y0, y1, v0, v1));
  });
  return b.build(seed);
}

/** Пояс-карниз/парапет: выступающий поясок по контуру. */
function parapetGeometry(parts, y0, y1, out = 0.4) {
  const b = new GeoBuilder();
  parts.forEach((p) => {
    [p.outer, ...(p.holes || [])].forEach((ringRaw) => {
      const ring = cleanRing(ringRaw);
      if (ring.length < 3) return;
      const outer = offsetRing(ring, out);
      b.wallRing(outer, y0, y1, 0, 1);
      // верхняя грань пояса (кольцо между ring и outer на y1)
      const ccw = ringArea(ring) > 0;
      let s = 0;
      for (let i = 0; i < ring.length; i++) {
        const a1 = ring[i], b1 = ring[(i + 1) % ring.length], a2 = outer[i], b2 = outer[(i + 1) % ring.length];
        const len = Math.hypot(b1[0] - a1[0], b1[1] - a1[1]);
        const u0 = s / TILE, u1 = (s + len) / TILE;
        const up = [0, 1, 0];
        const A = [a1[0], y1, a1[1]], B = [b1[0], y1, b1[1]], C = [b2[0], y1, b2[1]], D = [a2[0], y1, a2[1]];
        if (ccw) b.quad(A, B, C, D, up, up, up, up, [u0, 0.5], [u1, 0.5], [u1, 0.6], [u0, 0.6]);
        else b.quad(B, A, D, C, up, up, up, up, [u1, 0.5], [u0, 0.5], [u0, 0.6], [u1, 0.6]);
        s += len;
      }
    });
  });
  return b.build();
}

/** Горизонтальная крыша из полигонов с дырами; UV = метры / ROOF_TILE. */
function roofGeometry(parts, y) {
  const geos = [];
  parts.forEach((p) => {
    const shape = new THREE.Shape();
    const ring = cleanRing(p.outer);
    ring.forEach((q, i) => { if (i) shape.lineTo(q[0], -q[1]); else shape.moveTo(q[0], -q[1]); });
    shape.closePath();
    (p.holes || []).forEach((hRaw) => {
      const h = cleanRing(hRaw); if (h.length < 3) return;
      const path = new THREE.Path();
      h.forEach((q, i) => { if (i) path.lineTo(q[0], -q[1]); else path.moveTo(q[0], -q[1]); });
      path.closePath(); shape.holes.push(path);
    });
    try {
      const g = new THREE.ShapeGeometry(shape);
      g.rotateX(-Math.PI / 2);
      const pos = g.attributes.position;
      const uv = new Float32Array(pos.count * 2);
      for (let i = 0; i < pos.count; i++) { uv[i * 2] = pos.getX(i) / ROOF_TILE; uv[i * 2 + 1] = pos.getZ(i) / ROOF_TILE; }
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      g.translate(0, y, 0);
      geos.push(g);
    } catch (e) { /* пропускаем битый контур */ }
  });
  if (!geos.length) return null;
  // слияние неиндексированных геометрий
  let total = 0; const parts2 = geos.map((g) => { const ng = g.index ? g.toNonIndexed() : g; total += ng.attributes.position.count; return ng; });
  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), uv = new Float32Array(total * 2);
  let o = 0;
  for (const g of parts2) {
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    uv.set(g.attributes.uv.array, o * 2);
    o += g.attributes.position.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.computeBoundingSphere();
  return out;
}

function ribbonGeometry(points, width, y) {
  const pos = [], idx = [], n = points.length;
  if (n < 2) return null;
  for (let i = 0; i < n; i++) {
    const p = points[i], p0 = points[Math.max(0, i - 1)], p1 = points[Math.min(n - 1, i + 1)];
    let tx = p1[0] - p0[0], tz = p1[1] - p0[1]; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
    const nx = -tz, nz = tx, w = (typeof width === 'function' ? width(i / (n - 1)) : width) / 2;
    pos.push(p[0] + nx * w, y, p[1] + nz * w, p[0] - nx * w, y, p[1] - nz * w);
    if (i < n - 1) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

function mergeColored(geoms) {
  let total = 0;
  const parts = geoms.map((g) => { const c = g.userData._col || [1, 1, 1]; const ng = g.index ? g.toNonIndexed() : g; ng.userData._col = c; total += ng.attributes.position.count; return ng; });
  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), col = new Float32Array(total * 3);
  let o = 0;
  for (const g of parts) {
    pos.set(g.attributes.position.array, o * 3);
    if (g.attributes.normal) nor.set(g.attributes.normal.array, o * 3);
    const c = g.userData._col || [1, 1, 1];
    for (let i = 0; i < g.attributes.position.count; i++) { col[(o + i) * 3] = c[0]; col[(o + i) * 3 + 1] = c[1]; col[(o + i) * 3 + 2] = c[2]; }
    o += g.attributes.position.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.computeBoundingSphere();
  return out;
}
const _col = new THREE.Color();
function rgbOf(hex) { _col.set(hex); return [_col.r, _col.g, _col.b]; }

/* ------------------------------------------------------------------ */
/* Сцена                                                               */
/* ------------------------------------------------------------------ */

export function createCampus3D(root, opts) {
  let site = opts.site;
  let osm = opts.osm || {};
  const sceneData = opts.scene || null;
  const MAT_BASE = opts.materialsBase || 'materials/';
  if (!(site && site.schema === 'navigator.site-layout/2' && osm && osm.schema === 'navigator.osm-context/1')) {
    return null; // новый рендер требует реальных данных (v2 + OSM-контекст)
  }
  const OSM_URL = 'https://www.openstreetmap.org/copyright';
  const reduced = () => !!(opts.reducedMotion && opts.reducedMotion());
  let W = Math.max(1, root.clientWidth), H = Math.max(1, root.clientHeight);
  let dpr = Math.min(window.devicePixelRatio || 1, 2);
  let insets = { top: 0, right: 0, bottom: 0, left: 0 };
  injectCampusStyles();

  let renderer;
  try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' }); }
  catch (e) { return null; }
  if (!renderer || !renderer.getContext()) return null;
  renderer.setPixelRatio(dpr);
  renderer.setSize(W, H, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap || THREE.PCFShadowMap;
  renderer.domElement.className = 'c3d-canvas';
  renderer.domElement.setAttribute('aria-label', 'Объёмный макет кампуса МГТУ им. Н.Э. Баумана');
  root.appendChild(renderer.domElement);

  const labelsEl = document.createElement('div');
  labelsEl.className = 'c3d-labels';
  root.appendChild(labelsEl);
  // Компактные стили выносок входов УЛК — программно в root сцены, общий CSS не меняется.
  const entranceStyle = document.createElement('style');
  entranceStyle.dataset.entranceStyles = '1';
  entranceStyle.textContent = ENTRANCE_C3D_CSS;
  root.appendChild(entranceStyle);
  const attrib = document.createElement('a');
  attrib.className = 'c3d-attrib';
  attrib.href = OSM_URL; attrib.target = '_blank'; attrib.rel = 'noopener noreferrer';
  attrib.textContent = '© OpenStreetMap contributors';
  attrib.title = 'Данные OpenStreetMap — ODbL 1.0';
  root.appendChild(attrib);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, W / H, 12, 7000);

  // --- свет: тёплый боковой ключ правее камеры + холодное заполнение (день) / лунный боковой ключ с тенью (ночь) ---
  const toneDay = THEME_TONE.day, toneNight = THEME_TONE.night;
  const hemi = new THREE.HemisphereLight(new THREE.Color(toneDay.hemiSky), new THREE.Color(toneDay.hemiGround), toneDay.hemiIntensity);
  scene.add(hemi);
  function configShadowLight(light) {
    light.castShadow = true;
    light.shadow.mapSize.set(2048, 2048);
    const sc = light.shadow.camera;
    sc.left = -720; sc.right = 720; sc.top = 680; sc.bottom = -680; sc.near = 40; sc.far = 1750;
    sc.updateProjectionMatrix();
    light.shadow.bias = -0.0005;
    light.shadow.normalBias = 0.5;
    light.shadow.radius = 5;
  }
  const sun = new THREE.DirectionalLight(new THREE.Color(toneDay.sunColor), toneDay.sunIntensity);
  sun.position.set(620, 470, 90);            // правее камеры: светлый известняк и боковая тень
  sun.target.position.set(30, 0, -120);
  configShadowLight(sun);
  scene.add(sun, sun.target);
  const fill = new THREE.DirectionalLight(new THREE.Color(toneDay.fillColor), toneDay.fillIntensity);
  fill.position.set(-280, 230, -140);        // днём — холодное заполнение, ночью — лунный ключ (с направленной тенью)
  fill.target.position.set(30, 0, -120);
  configShadowLight(fill);
  scene.add(fill, fill.target);
  // Тень неподвижной сцены: пересчёт только при изменении геометрии/света, не каждый кадр (autoUpdate=false).
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;

  const world = new THREE.Group();
  scene.add(world);
  const disposables = [];
  const track = (x) => { if (x) disposables.push(x); return x; };

  /* ---------- материалы: тема день/ночь, river/*.webp (alpha — маска стекла), шейдер фасадов ---------- */
  const textures = {};           // name → texture (river webp или процедурная подложка)
  const mats = {};              // name → материал
  const riverNeed = new Map();  // name → [materials], которым нужна river-текстура
  const texLoader = new THREE.TextureLoader();
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const riverBase = `${MAT_BASE}river/`;
  // 1×1 белая непрозрачная заглушка: до прихода webp alpha=255 → окна не светятся и не отражают.
  const TEX_EMPTY = track(new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1));
  TEX_EMPTY.needsUpdate = true;

  // Цветовые регистры темы: { m, day, night } — material.color интерполируется по ночности кадра.
  // themeEmissive: { m, day, night } — emissiveIntensity (тёплый поручень мостика и т.п.).
  const themeCols = [];
  const themeEmissive = [];
  function themeColor(spec) {
    const c = new THREE.Color();
    if (spec == null) return c.set('#ffffff');
    if (Array.isArray(spec)) return c.setRGB(spec[0], spec[1], spec[2]);
    if (spec.isColor) return c.copy(spec);
    return c.set(spec);
  }
  function registerTint(m, nightSpec, daySpec = null) {
    const day = daySpec != null ? themeColor(daySpec) : m.color.clone();
    const night = nightSpec != null ? themeColor(nightSpec) : day.clone();
    themeCols.push({ m, day, night });
    m.color.copy(day);
    return m;
  }
  const tints = THEME_TONE.tints;

  /* --- шейдер фасадов: alpha текстуры — маска стекла (255 — не светить/не отражать);
     коэффициент покрытия окна = clamp((1-alpha)*1.16, 0, 1); днём и ночью стекло отражает небо (френель),
     ночью — приглушённые крупные полосы и каскад тёплых окон. Нормали согласованы с обходом стен. --- */
  const U = {
    uNight: { value: 0 }, uSeq: { value: 0 },
    uNightLow: { value: new THREE.Color(GLASS.nightLow) }, uNightHigh: { value: new THREE.Color(GLASS.nightHigh) },
    uNightStrip: { value: new THREE.Color(GLASS.nightStrip) }, uNightGain: { value: GLASS.nightGain },
    uNightFresnel: { value: GLASS.nightFresnel }, uNightFresnelMin: { value: GLASS.nightFresnelMin },
    uDayLow: { value: new THREE.Color(GLASS.dayLow) }, uDayHigh: { value: new THREE.Color(GLASS.dayHigh) },
    uDayFresnel: { value: GLASS.dayFresnel },
    uWinA: { value: new THREE.Color(GLASS.wins[0]) }, uWinB: { value: new THREE.Color(GLASS.wins[1]) },
    uWinC: { value: new THREE.Color(GLASS.wins[2]) }, uWinGain: { value: GLASS.winGain },
  };

  const FACADE_VS_HEAD = 'attribute float aSeed;\nvarying vec3 vC3dWorld;\nvarying vec3 vC3dNormal;\nvarying float vC3dSeed;\n';
  const FACADE_VS_BODY = '#include <begin_vertex>\n  vC3dWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\n  vC3dNormal = normalize(mat3(modelMatrix) * objectNormal);\n  vC3dSeed = aSeed;';
  const FACADE_FS_MAP = '#ifdef USE_MAP\n\tvec4 sampledDiffuseColor = texture2D( map, vMapUv );\n\tdiffuseColor.rgb *= sampledDiffuseColor.rgb;\n#endif';
  const WS = WINDOW_SEQ;
  const FACADE_FS_DECLS = `
uniform float uNight;
uniform float uSeq;
uniform float uLit;
uniform float uProb;
uniform float uDayGain;
uniform float uNightGloss;
uniform vec3 uNightLow;
uniform vec3 uNightHigh;
uniform vec3 uNightStrip;
uniform float uNightGain;
uniform float uNightFresnel;
uniform float uNightFresnelMin;
uniform vec3 uDayLow;
uniform vec3 uDayHigh;
uniform float uDayFresnel;
uniform vec3 uWinA;
uniform vec3 uWinB;
uniform vec3 uWinC;
uniform float uWinGain;
varying vec3 vC3dWorld;
varying vec3 vC3dNormal;
varying float vC3dSeed;
float c3dHash1(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float c3dHash2(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
void c3dGlass(inout vec4 diffuseColor, inout float roughnessFactor, inout float metalnessFactor, inout vec3 totalEmissiveRadiance) {
#ifdef USE_MAP
  float a = texture2D(map, vMapUv).a;
#else
  float a = 1.0;
#endif
  vec3 V = normalize(cameraPosition - vC3dWorld);
  vec3 N = normalize(vC3dNormal);
  if (!gl_FrontFacing) N = -N;
  // Горизонтальные торцы (крышка цилиндра зала УЛК и т.п.) не светятся и не бликуют.
  float flatMask = 1.0 - smoothstep(0.55, 0.80, abs(N.y));
  float cov = clamp((1.0 - a) * 1.16, 0.0, 1.0) * flatMask;
  roughnessFactor = mix(roughnessFactor, 0.22, cov);
  metalnessFactor = mix(metalnessFactor, 0.14, cov);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float seed = vC3dSeed;
  float bx = vMapUv.x * 4.0;
  float fy = vMapUv.y * 4.0;
  float bay = floor(bx);
  float flr = floor(fy);
  float alongM = vMapUv.x * 14.0;   // длина вдоль фасада, м (тайл = 14 м)
  float hgt = smoothstep(0.0, 55.0, vC3dWorld.y);
  // Широкая нерегулярная вариация на масштабе 35–80+ м (не фиксированная полоска каждые 14–16 м).
  float waveA = 0.5 + 0.5 * sin(alongM * 0.081 + seed * 6.2831);       // ~78 м
  float waveB = 0.5 + 0.5 * sin(alongM * 0.163 + 2.1 + seed * 3.7);   // ~39 м
  float waveC = 0.5 + 0.5 * sin(alongM * 0.047 + 4.3 + seed * 9.1);   // ~134 м
  float floorVar = c3dHash2(vec2(bay + seed * 41.0, flr * 1.7 + 3.0));
  // День: отражение неба — мягкий градиент по высоте/фасаду + френель по углу обзора (витражи ярче, стены спокойнее).
  float fresD = pow(1.0 - ndv, uDayFresnel);
  float softD = 0.80 + 0.20 * (waveA * 0.55 + waveC * 0.45);
  float angleD = 0.55 + 0.85 * fresD + 0.12 * waveB;
  vec3 reflD = mix(uDayLow, uDayHigh, hgt) * (softD * angleD * uDayGain);
  totalEmissiveRadiance += reflD * cov * (1.0 - uNight);
  if (uNight > 0.0005) {
    // Ночь: глубокое синее стекло; полосы приглушены (~0.12–0.19 прежней яркости), в высотке ещё ниже.
    float fresN = mix(uNightFresnelMin, 1.0, pow(1.0 - ndv, uNightFresnel));
    float stripN = smoothstep(0.40, 0.95, waveA * 0.68 + waveB * 0.32);
    vec3 reflN = mix(uNightLow, uNightHigh, hgt) + uNightStrip * stripN;
    reflN *= fresN * (0.86 + 0.24 * floorVar) * (uNightGain * uNightGloss);
    totalEmissiveRadiance += reflN * cov * uNight;
    // Окна: детерминированные группы ${WS.groupMin}–${WS.groupMax} по этажу и номеру пролёта/здания; тёплый свет на фоне синего.
    float ground = step(vC3dWorld.y, 3.6);
    float gs = ${WS.groupMin}.0 + floor(c3dHash1(flr * 3.17 + seed * 41.3 + 1.3) * ${(WS.groupMax - WS.groupMin + 1).toFixed(1)});
    float grp = floor(bay / gs);
    float hg = c3dHash1(seed * 7.7 + flr * 13.1 + grp * 5.3 + 0.37);
    float hStart = c3dHash1(seed * 3.9 + flr * 5.7 + grp * 9.1 + 0.73);
    float start = mix(${WS.from.toFixed(2)}, ${(WS.to - WS.ramp).toFixed(2)}, hStart);
    float prob = mix(${WS.pBase.toFixed(2)}, ${WS.pGround.toFixed(2)}, ground) * uProb;
    float seq = smoothstep(start, start + ${WS.ramp.toFixed(2)}, uSeq) * step(hg, prob);
    float hw = c3dHash2(vec2(grp + flr * 7.0 + seed * 13.0, bay * 0.37 + 2.0));
    float hb = 0.82 + 0.30 * c3dHash2(vec2(bay + 3.0, flr + seed * 5.0));
    vec3 winc = hw < 0.36 ? uWinA : (hw < 0.70 ? uWinB : uWinC);
    float glow = seq * cov * hb * uWinGain * step(0.001, uLit);
    totalEmissiveRadiance += winc * glow * uNight;
    diffuseColor.rgb *= mix(1.0, 0.34, cov * uNight);
  }
}`;

  function makeFacadeMat(name, { lit = true, prob = 1.0, glossDay = null, nightGloss = null } = {}) {
    const isCurtain = GLASS.curtain.includes(name);
    const gDay = glossDay != null ? glossDay : (isCurtain ? 1 : 0);
    const gNight = nightGloss != null ? nightGloss : (name === 'tower' ? GLASS.towerNightGain : (isCurtain ? 1.15 : 0.95));
    const m = new THREE.MeshStandardMaterial({ map: TEX_EMPTY, color: 0xffffff, roughness: 0.9, metalness: 0.0, side: THREE.DoubleSide, emissive: new THREE.Color(THEME_TONE.facadeEmissive), emissiveIntensity: 0 });
    themeEmissive.push({ m, day: 0, night: 1 }); // мягкая ночная подсветка фасадов #192740 (0 днём → 1 ночью)
    const uLit = { value: lit ? 1 : 0 };
    const uProb = { value: prob };
    const uDayGain = { value: lerp(GLASS.dayGainWall, GLASS.dayGainCurtain, gDay) };
    const uNightGloss = { value: gNight };
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uNight = U.uNight; shader.uniforms.uSeq = U.uSeq; shader.uniforms.uLit = uLit;
      shader.uniforms.uProb = uProb; shader.uniforms.uDayGain = uDayGain; shader.uniforms.uNightGloss = uNightGloss;
      shader.uniforms.uNightLow = U.uNightLow; shader.uniforms.uNightHigh = U.uNightHigh;
      shader.uniforms.uNightStrip = U.uNightStrip; shader.uniforms.uNightGain = U.uNightGain;
      shader.uniforms.uNightFresnel = U.uNightFresnel; shader.uniforms.uNightFresnelMin = U.uNightFresnelMin;
      shader.uniforms.uDayLow = U.uDayLow; shader.uniforms.uDayHigh = U.uDayHigh; shader.uniforms.uDayFresnel = U.uDayFresnel;
      shader.uniforms.uWinA = U.uWinA; shader.uniforms.uWinB = U.uWinB; shader.uniforms.uWinC = U.uWinC;
      shader.uniforms.uWinGain = U.uWinGain;
      shader.vertexShader = FACADE_VS_HEAD + shader.vertexShader.replace('#include <begin_vertex>', FACADE_VS_BODY);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <map_fragment>', FACADE_FS_MAP)
        .replace('#include <clipping_planes_pars_fragment>', '#include <clipping_planes_pars_fragment>\n' + FACADE_FS_DECLS)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\tc3dGlass(diffuseColor, roughnessFactor, metalnessFactor, totalEmissiveRadiance);');
    };
    m.customProgramCacheKey = () => 'c3d-facade-v2';
    m.name = `facade:${name}${lit ? '' : ':unlit'}${prob < 0.999 ? ':sparse' : ''}`;
    return track(m);
  }
  const wantRiver = (name, m) => { if (!riverNeed.has(name)) riverNeed.set(name, []); riverNeed.get(name).push(m); return m; };
  function makeRoofMat(name) {
    return track(new THREE.MeshStandardMaterial({ map: TEX_EMPTY, color: 0xffffff, roughness: 0.86, metalness: 0, side: THREE.DoubleSide }));
  }

  /* --- загрузка river/*.webp: одна попытка на имя, без старых корневых webp; при отказе — процедурная подложка --- */
  function applyRiverTexture(name, t) {
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = maxAniso;
    t.premultiplyAlpha = false;
    (riverNeed.get(name) || []).forEach((m) => { m.map = t; m.needsUpdate = true; });
    textures[name] = t;
    track(t);
    requestRender();
  }
  function loadRiverTextures() {
    const names = RIVER_FACADES.concat(RIVER_ROOFS);
    names.forEach((name) => {
      const list = riverNeed.get(name) || [];
      if (!list.length) return;
      texLoader.load(`${riverBase}${name}.webp`, (t) => { if (!destroyed) applyRiverTexture(name, t); else { try { t.dispose(); } catch (e) { /* noop */ } } },
        undefined, () => {
          if (destroyed) return;
          // Отказ картинки: лёгкая процедурная подложка (alpha=255 → окна не светятся), сцена цела.
          try { applyRiverTexture(name, RIVER_FACADES.includes(name) ? fallbackFacade(name) : fallbackRoof(name)); } catch (e) { /* остаётся заглушка */ }
        });
    });
  }

  /* --- фасады и кровли river/*.webp --- */
  RIVER_FACADES.forEach((name) => {
    const m = makeFacadeMat(name, { lit: true });
    mats[name] = wantRiver(name, m);
    registerTint(m, tints.facadeNight);
  });
  // 4 учебных стеклянных объёма у кольца: окна загораются реже (~20% групп); 2 общежития (stone) — контекст без свечения.
  const ctxRingGlass = wantRiver('glass', makeFacadeMat('glass', { lit: true, prob: WINDOW_SEQ.ringProb }));
  const ctxDormStone = wantRiver('stone', makeFacadeMat('stone', { lit: false }));
  registerTint(ctxRingGlass, tints.facadeNight);
  registerTint(ctxDormStone, tints.facadeNightCtx);
  RIVER_ROOFS.forEach((name) => {
    const m = makeRoofMat(name);
    mats[name] = wantRiver(name, m);
    registerTint(m, tints[name]);
  });

  // Фасция из фальца (дымчато-серебристая, утопленная в стену) и прежний светлый камень парапетов/портиков.
  const matFrieze = track(new THREE.MeshStandardMaterial({ map: track(fallbackFrieze()), color: 0xffffff, roughness: 0.42, metalness: 0.35, side: THREE.DoubleSide }));
  mats.frieze = matFrieze;
  registerTint(matFrieze, tints.frieze);
  const matStone = track(new THREE.MeshStandardMaterial({ map: track(fallbackRoof('stone')), color: 0xffffff, roughness: 0.9, metalness: 0, side: THREE.DoubleSide }));
  mats.trim = matStone;
  registerTint(matStone, tints.trim);

  // дополнительные плоские материалы (без внешних текстур): день → ночь
  const plainMat = (name, color, o = {}) => {
    const m = track(new THREE.MeshStandardMaterial({ color, roughness: o.roughness != null ? o.roughness : 0.9, metalness: o.metalness || 0, side: THREE.DoubleSide }));
    mats[name] = m;
    registerTint(m, o.night != null ? o.night : (tints[o.tint] || null));
    return m;
  };
  plainMat('warm', '#D8C19A', { roughness: 0.93, tint: 'warm' });
  plainMat('ochre', '#C8933F', { roughness: 0.86, tint: 'ochre' });
  plainMat('ochre_dark', '#A6782F', { roughness: 0.9, tint: 'ochreDark' });
  plainMat('falc', '#7F8A97', { roughness: 0.85, tint: 'falc' }); // приглушённая окантовка кровель (было #3C4654)
  plainMat('granite', '#B9B4AB', { roughness: 0.86, tint: 'granite' });
  plainMat('granite_dark', '#8E8A84', { roughness: 0.86, tint: 'graniteDark' });
  plainMat('sage', '#7FA6B0', { roughness: 0.68, tint: 'sage' });
  plainMat('door', '#3A3F49', { roughness: 0.7, metalness: 0.15, tint: 'door' });
  plainMat('glass_dark', '#6E93C8', { roughness: 0.25, metalness: 0.1, tint: 'glassDark' });
  plainMat('roof_dark', '#3F4854', { roughness: 0.86, tint: 'roofDark' });
  plainMat('white_light', '#F5F2EA', { roughness: 0.8, tint: 'whiteLight' });
  plainMat('bronze', '#7a5c3e', { roughness: 0.5, metalness: 0.5, tint: 'bronze' });
  // Тёплый поручень пешеходного мостика УЛК: днём тёплый тон, ночью — мягкое тёплое свечение (без ламп, в кадре ~#dcc292).
  const matRailWarm = track(new THREE.MeshStandardMaterial({ color: '#E9CDA0', roughness: 0.7, metalness: 0.08, emissive: new THREE.Color('#dcc292'), emissiveIntensity: 0, side: THREE.DoubleSide }));
  mats.railWarm = matRailWarm;
  registerTint(matRailWarm, tints.railWarm, '#E9CDA0');
  themeEmissive.push({ m: matRailWarm, day: 0, night: 0.82 });
  const matBronze = mats.bronze;
  loadRiverTextures();

  /* ---------- земля: большое мягкое основание (край не попадает в кадр) ---------- */
  {
    const gtex = canvasTex(1024, 1024, (g, Wc, Hc) => {
      const bg = g.createLinearGradient(0, 0, Wc, Hc);
      bg.addColorStop(0, '#F8F7F4'); bg.addColorStop(0.5, '#F4F3F0'); bg.addColorStop(1, '#F6F5F1');
      g.fillStyle = bg; g.fillRect(0, 0, Wc, Hc);
      const gl = g.createRadialGradient(Wc * 0.55, Hc * 0.45, 30, Wc * 0.55, Hc * 0.45, Wc * 0.62);
      gl.addColorStop(0, 'rgba(255,255,255,0.42)'); gl.addColorStop(0.55, 'rgba(255,255,255,0.14)'); gl.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gl; g.fillRect(0, 0, Wc, Hc);
      const gl2 = g.createRadialGradient(Wc * 0.12, Hc * 0.88, 30, Wc * 0.12, Hc * 0.88, Wc * 0.5);
      gl2.addColorStop(0, 'rgba(214,222,234,0.30)'); gl2.addColorStop(1, 'rgba(214,222,234,0)');
      g.fillStyle = gl2; g.fillRect(0, 0, Wc, Hc);
    });
    gtex.wrapS = THREE.ClampToEdgeWrapping; gtex.wrapT = THREE.ClampToEdgeWrapping;
    track(gtex);
    const gm = registerTint(track(new THREE.MeshStandardMaterial({ map: gtex, roughness: 1, metalness: 0 })), tints.ground, '#ffffff');
    const ground = new THREE.Mesh(track(new THREE.PlaneGeometry(11000, 11000)), gm);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(60, 0, -230);
    ground.receiveShadow = true;
    world.add(ground);
  }

  /* ---------- данные сцены (campus-scene.json или osm-context) ---------- */
  const sd = sceneData && sceneData.schema === 'navigator.campus-scene/1' ? sceneData : null;
  const riverAxis = (sd && sd.river && sd.river.axis) || (osm.water && osm.water.river && osm.water.river.points) || [];
  const riverW = (sd && sd.river && sd.river.width) || 38;
  const waterPolygons = (sd && sd.waterPolygons) || (osm.water && osm.water.polygons) || [];
  const embankments = (sd && sd.embankments) || (osm.water && osm.water.embankments) || [];
  const bridges = (sd && sd.bridges) || [];
  const roads = (sd && sd.roads) || osm.roads || {};
  const parks = (sd && sd.parks) || osm.parks || [];
  const trees = ((sd && sd.trees) || []).filter((t) => !yardBlocksTree(t.x, t.y != null ? t.y : t.z)).map((t) => ({ x: t.x, z: t.y != null ? t.y : t.z, r: t.r, tone: t.tone }));

  // смещённая линия вдоль полилинии (off > 0 — вправо от направления)
  const offsetLine = (pts, off) => pts.map((p, i) => {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[Math.min(pts.length - 1, i + 1)];
    let tx = p1[0] - p0[0], tz = p1[1] - p0[1]; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
    return [p[0] - tz * off, p[1] + tx * off];
  });

  /* ---------- парки / газоны: живые зелёные, слоями без coplanar z-fighting ---------- */
  {
    const PARK_COL = { forest: '#93C99B', grass: '#B2DCA3', garden: '#9CD19E', pitch: '#A8D8B2', playground: '#CBE5BA', stadium: '#A8D8B2' };
    const buckets = [[], [], [], []];
    parks.forEach((p, idx) => {
      if (!p.poly || p.poly.length < 3) return;
      const sh = new THREE.Shape();
      p.poly.forEach((q, i) => { if (i) sh.lineTo(q[0], -q[1]); else sh.moveTo(q[0], -q[1]); });
      let g;
      try { g = new THREE.ShapeGeometry(sh); } catch (e) { return; }
      const b = idx % 4;
      g.rotateX(-Math.PI / 2); g.translate(0, 0.14 + b * 0.06, 0);
      g.userData._col = rgbOf(PARK_COL[p.kind] || '#AED8AA');
      buckets[b].push(g);
    });
    buckets.forEach((geoms, b) => {
      if (!geoms.length) return;
      const m = new THREE.Mesh(track(mergeColored(geoms)), registerTint(track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -(b + 1), polygonOffsetUnits: -(b + 1) })), tints.park, '#ffffff'));
      m.receiveShadow = true;
      world.add(m);
    });
  }

  /* ---------- дороги: белёсые улицы с тротуарами; слои разнесены по высоте + polygonOffset ---------- */
  {
    const addLayer = (polylines, width, y, color, off, tintKey) => {
      const list = [];
      (polylines || []).forEach((r) => {
        const pts = r.points || r;
        if (!pts || pts.length < 2) return;
        const g = ribbonGeometry(pts, width, y);
        if (g) { g.userData._col = rgbOf(color); list.push(g); }
      });
      if (!list.length) return;
      const m = new THREE.Mesh(track(mergeColored(list)), registerTint(track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -off, polygonOffsetUnits: -off })), tintKey ? tints[tintKey] : null, '#ffffff'));
      m.receiveShadow = true;
      world.add(m);
    };
    // OSM-путь моста у УЛК (way 1217994895) приходит и в roads.minor: исключаем дубль, чтобы плоская полоса
    // дороги не рисовалась поверх воды и настила (мост строим отдельно по реальной ломаной).
    const dupOfBridge = (pts) => {
      if (!pts || pts.length < 2) return false;
      let nearPts = 0;
      for (const p of pts) {
        if (p[0] < 470 || p[0] > 675 || p[1] < -630 || p[1] > -500) continue;
        let d = Infinity;
        for (let i = 0; i < ULK_BRIDGE.points.length - 1; i++) d = Math.min(d, distPointSeg(p[0], p[1], ULK_BRIDGE.points[i], ULK_BRIDGE.points[i + 1]));
        if (d < 5.5) nearPts++;
      }
      return nearPts >= 2 && nearPts >= Math.ceil(pts.length * 0.6);
    };
    const rp = (r) => r.points || r;
    const minorRoads = (roads.minor || []).filter((r) => !dupOfBridge(rp(r)));
    const majorRoads = (roads.major || []).filter((r) => !dupOfBridge(rp(r)));
    addLayer(minorRoads, 3.0, 0.70, '#E6EBF2', 6, 'roadMinor');
    addLayer(majorRoads, 12.6, 0.76, '#DCE2EA', 7, 'roadEdge');   // тротуары/борт
    addLayer(majorRoads, 8.6, 0.82, '#F4F7FB', 8, 'road');        // проезжая часть (день — бело-серая)
    addLayer(roads.rail, 2.0, 0.78, '#C9D0DA', 7, 'rail');
  }

  /* ---------- Яуза: светлая бирюза с тонким обрамлением берегов и набережными дорожками ---------- */
  {
    let axis = riverAxis;
    // страховка: продлить концы, если ось короткая (не из campus-scene)
    if (axis.length >= 2) {
      const ext = (p0, p1) => { const dx = p0[0] - p1[0], dy = p0[1] - p1[1], l = Math.hypot(dx, dy) || 1; return [p0[0] + (dx / l) * 700, p0[1] + (dy / l) * 700]; };
      if (!sd) axis = [ext(axis[0], axis[1]), ...axis, ext(axis[axis.length - 1], axis[axis.length - 2])];
    }
    const addRibbon = (pts, w, y, color, off = 2, shadow = true, tintKey = null) => {
      const g = ribbonGeometry(pts, w, y);
      if (!g) return null;
      const m = new THREE.Mesh(track(g), registerTint(track(new THREE.MeshStandardMaterial({ color, roughness: 0.72, metalness: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -off, polygonOffsetUnits: -off })), tintKey ? tints[tintKey] : null));
      if (shadow) m.receiveShadow = true;
      world.add(m); return m;
    };
    // пруды: кромка и вода разнесены по высоте (без ряби/z-fighting)
    waterPolygons.forEach((poly) => {
      if (!poly || poly.length < 3) return;
      let cx = 0, cz = 0; poly.forEach((q) => { cx += q[0]; cz += q[1]; }); cx /= poly.length; cz /= poly.length;
      const mk = (scale, y, color, off, tintKey) => {
        const sh = new THREE.Shape();
        poly.forEach((q, i) => { const x = cx + (q[0] - cx) * scale, z = cz + (q[1] - cz) * scale; if (i) sh.lineTo(x, -z); else sh.moveTo(x, -z); });
        let g; try { g = new THREE.ShapeGeometry(sh); } catch (e) { return null; }
        g.rotateX(-Math.PI / 2); g.translate(0, y, 0);
        const m = new THREE.Mesh(track(g), registerTint(track(new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -off, polygonOffsetUnits: -off })), tintKey ? tints[tintKey] : null));
        m.receiveShadow = true; world.add(m); return m;
      };
      mk(1.0, 0.36, '#3A86A2', 4, 'pondEdge');     // тёмная кромка берега
      mk(0.972, 0.42, '#70BED6', 5, 'waterPond');  // вода — бирюза (день → #66aabd)
    });
    if (axis.length > 1) {
      // Одна непрерывная бирюзовая вода с тёмными кромками берега — без расходящихся слоёв и второго «русла»
      addRibbon(axis, riverW, 0.46, '#70BED6', 3, true, 'water');
      [riverW / 2 + 0.25, -(riverW / 2 + 0.25)].forEach((off) => addRibbon(offsetLine(axis, off), 1.7, 0.53, '#3E8AA6', 5, false, 'waterEdge'));
      // набережные пешеходные дорожки — по одной на берег, отдельно от воды (не сливаются с водой)
      [riverW / 2 + 4.9, -(riverW / 2 + 4.9)].forEach((off) => {
        const line = offsetLine(axis, off);
        addRibbon(line, 3.2, 0.60, '#C9D8DC', 5, false, 'walkEdge');
        addRibbon(line, 2.0, 0.63, '#FBF8EF', 6, false, 'walkCore');
      });
    }
    (embankments || []).forEach((em) => { /* линии набережных уже в дорогах; доп. подсветка не нужна */ });

    /* ---------- мосты: Госпитальный (дорожный) + пешеходный у УЛК по реальной ломаной OSM ---------- */
    bridges.filter((br) => !(br.kind === 'foot' || br.kind === 'footbridge' || /УЛК/i.test(br.name || '') || /Пешеходн/i.test(br.name || ''))).forEach((br) => {
      const pts = br.points || [];
      if (pts.length < 2) return;
      const w = br.deckWidth || 12;
      const yDeck = 2.0;
      const deck = ribbonGeometry(pts, w, yDeck);
      if (deck) {
        const m = new THREE.Mesh(track(deck), registerTint(track(new THREE.MeshStandardMaterial({ color: '#FCFAF5', roughness: 0.85, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -10, polygonOffsetUnits: -10 })), tints.bridge));
        m.castShadow = true; m.receiveShadow = true; world.add(m);
      }
      // бортики/перила и лёгкая тень-подложка
      const sh = ribbonGeometry(pts, w + 5, 0.9);
      if (sh) world.add(new THREE.Mesh(track(sh), track(new THREE.MeshBasicMaterial({ color: '#27456e', transparent: true, opacity: 0.14, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -9, polygonOffsetUnits: -9 }))));
      [w / 2 - 0.4, -(w / 2 - 0.4)].forEach((off) => {
        const rail = offsetLine(pts, off);
        const rg = ribbonGeometry(rail, 0.9, yDeck + 0.55);
        if (rg) { const rm = new THREE.Mesh(track(rg), registerTint(track(new THREE.MeshStandardMaterial({ color: '#EEF2F7', roughness: 0.8, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -11, polygonOffsetUnits: -11 })), tints.bridgeRail)); rm.castShadow = true; world.add(rm); }
      });
      // опоры у берегов — от земли до настила
      [0, pts.length - 1].forEach((idx) => {
        const p = pts[idx];
        const pier = new THREE.Mesh(track(new THREE.BoxGeometry(w * 0.8, yDeck, 2.2)), registerTint(track(new THREE.MeshStandardMaterial({ color: '#DDE5EF', roughness: 0.9 })), tints.bridgePier));
        pier.position.set(p[0], yDeck / 2, p[1]); pier.rotation.y = Math.atan2(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]);
        pier.castShadow = true; world.add(pier);
      });
    });

    /* ---------- пешеходный мост у УЛК: way=1217994895 (данные OSM) ----------
       Профиль по спецификации: настил 4.9 м в центре (над водой и пересекающими набережными дорогами),
       плавные спуски к земле на участках за дорогами; светлые борта повторяют профиль; под настилом
       чистый пролёт над водой и проезжей частью; опоры — только на суше вне дорог. Охра. */
    {
      const w = ULK_BRIDGE.width;
      const prof = ULK_BRIDGE_PROFILE;
      const deckMat = mats.ochre, underMat = mats.ochre_dark, edgeMat = mats.white_light, pierMat = mats.granite, railMat = mats.railWarm;
      const line = ulkBridgeResample(2.0); // [x, z, s, tx, tz]
      const n = line.length;
      const ys = line.map((p) => ulkBridgeDeckY(p[2]));
      const addStrip = (pos, idx, mat, mark) => {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.setIndex(idx); g.computeVertexNormals(); g.computeBoundingSphere();
        const m = new THREE.Mesh(track(g), mat); m.castShadow = true; m.receiveShadow = false;
        if (mark) m.userData.ulkBridge = true;
        world.add(m); return m;
      };
      // 1) настил и нижняя кромка (толщина) — профилированные ленты
      const deckPos = [], deckIdx = [], underPos = [], underIdx = [];
      for (let i = 0; i < n; i++) {
        const p = line[i], nx = -p[4], nz = p[3];
        const hw = w / 2, uw = (w - 0.34) / 2, y = ys[i];
        deckPos.push(p[0] + nx * hw, y, p[1] + nz * hw, p[0] - nx * hw, y, p[1] - nz * hw);
        underPos.push(p[0] + nx * uw, y - 0.2, p[1] + nz * uw, p[0] - nx * uw, y - 0.2, p[1] - nz * uw);
        if (i < n - 1) { const a = i * 2; deckIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); underIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      }
      addStrip(deckPos, deckIdx, deckMat, true);
      addStrip(underPos, underIdx, underMat, false);
      // 2) светлые борта (поручень + вертикальная стенка) повторяют профиль настила
      [w / 2 - 0.16, -(w / 2 - 0.16)].forEach((off) => {
        const tPos = [], tIdx = [], wPos = [], wIdx = [];
        for (let i = 0; i < n; i++) {
          const p = line[i], nx = -p[4], nz = p[3], y = ys[i];
          const x = p[0] + nx * off, z = p[1] + nz * off;
          tPos.push(x + nx * 0.17, y + 0.58, z + nz * 0.17, x - nx * 0.17, y + 0.58, z - nz * 0.17);
          wPos.push(x, y - 0.2, z, x, y + 0.58, z);
          if (i < n - 1) { const a = i * 2; tIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); wIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
        }
        addStrip(tPos, tIdx, railMat, false);   // тёплый поручень (ночью ~#dcc292)
        addStrip(wPos, wIdx, edgeMat, false);   // светлый борт
      });
      // 3) опоры: от земли (y=0) до низа настила; только на суше вне проезжей части; в воде и над дорогами — пролёт
      prof.pierS.forEach((s) => {
        if (s > prof.waterS[0] - 1 && s < prof.waterS[1] + 1) return; // в воде опор нет
        const yDeck = ulkBridgeDeckY(s);
        const h = yDeck - 0.2; if (h < 0.3) return;
        const a = ulkBridgeAt(s);
        const yaw = Math.atan2(a.tx, a.tz);
        const shaft = new THREE.Mesh(track(new THREE.BoxGeometry(0.78, h, 0.78)), pierMat);
        shaft.position.set(a.x, h / 2, a.z); shaft.rotation.y = yaw; shaft.castShadow = true; shaft.receiveShadow = false; world.add(shaft);
        if (h > 1.6) {
          const cap = new THREE.Mesh(track(new THREE.BoxGeometry(1.35, 0.26, 1.35)), pierMat); cap.position.set(a.x, h - 0.13, a.z); cap.rotation.y = yaw; cap.castShadow = true; world.add(cap);
          const foot = new THREE.Mesh(track(new THREE.BoxGeometry(1.45, 0.34, 1.45)), pierMat); foot.position.set(a.x, 0.17, a.z); foot.rotation.y = yaw; foot.castShadow = true; foot.receiveShadow = false; world.add(foot);
        }
      });
    }
  }
  /* ---------- корпуса кампуса: архитектурные миниатюры ---------- */
  const buildingsData = (site.buildings || []).filter((b) => !b.archive).map((b) => {
    const parts = [];
    if (Array.isArray(b.parts) && b.parts.length) b.parts.forEach((p) => { if (p && p.outer && p.outer.length >= 3) parts.push({ outer: p.outer, holes: p.holes || [] }); });
    else if (b.outer && b.outer.length >= 3) parts.push({ outer: b.outer, holes: b.holes || [] });
    else if (b.center) {
      const hw = (b.w || 14) / 2, hd = (b.d || 10) / 2, [ccx, ccy] = b.center;
      parts.push({ outer: [[ccx - hw, ccy - hd], [ccx + hw, ccy - hd], [ccx + hw, ccy + hd], [ccx - hw, ccy + hd]], holes: [] });
    }
    return { ...b, _parts: parts };
  }).filter((b) => b._parts.length);

  const buildings = [];
  const pickables = [];

  function addMesh(group, geo, mat, key, pick = true) {
    if (!geo) return null;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.userData.key = key;
    group.add(mesh);
    if (pick) pickables.push(mesh);
    return mesh;
  }
  function skirtMesh(sk, mat) {
    if (!sk) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(sk.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(sk.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(sk.uv, 2));
    g.computeBoundingSphere();
    return g;
  }
  /** Высота кровельного профиля части в точке (x,z) — для подсветки Дома физики на кровле крыла. */
  function roofHeightAt(plans, y1, rise, x, z) {
    for (const pl of plans) {
      if (!pointInRing(x, z, pl.outer)) continue;
      if ((pl.holes || []).some((h) => pointInRing(x, z, h))) return null;
      if (pl.mode === 'skos') {
        if (pointInRing(x, z, pl.capOuter) && !pl.capHoles.some((h) => pointInRing(x, z, h))) return y1 + rise;
        const distToEdge = pointToRingDist(x, z, pl.outer);
        const k = clamp((distToEdge - 0.22) / Math.max(0.1, pl.d), 0, 1);
        return y1 + rise * k;
      }
      return y1;
    }
    return null;
  }

  /**
   * Кровля v2: парапет по контуру + закрытая плита по исходному контуру, внутриконтурный скос
   * (отступ по нормали 0.4…1.6 м) к заглублённой плоской кровле; если отступ невозможен —
   * закрытая плоская кровля по исходному контуру с узким тёмным фальцем.
   * Возвращает { topY, baseY, plans, rise }.
   */
  function layRoof(group, parts, wallTop, { out = 0.45, ph = 0.75, mat = 'gravel', rise = 0.85, key, pick = true } = {}) {
    const y1 = wallTop + ph;
    const plans = parts.map((p) => planPartRoof(p));
    const pm = mats[mat] || mats.gravel, seamMat = mats.falc;
    addMesh(group, track(parapetGeometry(parts, wallTop, y1, out)), matStone, key, pick);
    let topY = y1;
    plans.forEach((pl) => {
      // закрытая плита по исходному контуру — щелей под карнизом нет
      addMesh(group, track(roofGeometry([{ outer: pl.outer, holes: pl.holes }], y1 - 0.015)), pm, key, pick);
      if (pl.mode === 'skos') {
        const y2 = y1 + rise;
        topY = Math.max(topY, y2);
        addMesh(group, track(skirtMesh(skirtData(pl.outer, pl.capOuter, y1, y2), pm)), pm, key, pick);
        (pl.holes || []).forEach((h, i) => {
          addMesh(group, track(skirtMesh(skirtData(h, pl.capHoles[i], y1, y2), pm)), pm, key, pick);
        });
        addMesh(group, track(roofGeometry([{ outer: pl.capOuter, holes: pl.capHoles }], y2)), pm, key, pick);
      } else if (pl.seam) {
        // узкий тёмный фальц по периметру плоской кровли
        addMesh(group, track(roofGeometry([{ outer: pl.seam.outer, holes: [pl.seam.inner] }], y1 + 0.02)), seamMat, key, pick);
      }
    });
    return { topY, baseY: y1, parapetTop: y1, plans, rise };
  }

  /** Фасция под карнизом: сплошная утопленная полоса из фальца вровень со стеной (прежний вынос 0.55 убран). */
  function friezeBand(group, parts, y, h, key, pick = true) {
    addMesh(group, track(wallsGeometry(parts, y, y + h, 0)), matFrieze, key, pick);
  }
  /** Пропорциональное уменьшение контура (только для выпуклых контуров: ярусы Высотки). */
  function scaledPart(parts, ccx, ccz, f) {
    return parts.map((p) => ({ outer: scalePoly(normRing(p.outer), ccx, ccz, f), holes: (p.holes || []).map((h) => scalePoly(normRing(h), ccx, ccz, f)) }));
  }

  buildingsData.forEach((b) => {
    const key = b.key || `atlas:${b.atlasId}`;
    const group = new THREE.Group();
    world.add(group);
    const bb = bboxOfParts(b._parts);
    const cx = (bb.x0 + bb.x1) / 2, cz = (bb.y0 + bb.y1) / 2;
    const id = b.atlasId;
    const parts = b._parts;
    const facadeSeed = ((id * 37) % 101) / 101; // детерминированный номер здания для ночного шейдера
    let topY = 0;
    let labelY = 12;
    let roofInfo = null;

    const simple = ({ floors, mat, roof = 'gravel', roofOut = 0.45, ph = 0.75, rise = 0.85, band = null, labelH = null }) => {
      const Hh = floors * FLOOR_H;
      addMesh(group, track(wallsGeometry(parts, 0, Hh, 0, facadeSeed)), mats[mat], key);
      let roofBase = Hh;
      if (band) { friezeBand(group, parts, Hh, band.h, key); roofBase = Hh + band.h; }
      roofInfo = layRoof(group, parts, roofBase, { out: roofOut, ph, mat: roof, rise, key });
      topY = roofInfo.topY;
      labelY = labelH || topY + 2;
    };

    if (id === 15) {
      /* Слободской дворец: 3 этажа, кровля со внутриконтурным скосом, портик строго по фасаду к площади */
      const Hh = 3 * FLOOR_H; // ровно 3 ряда palace
      addMesh(group, track(wallsGeometry(parts, 0, Hh, 0, facadeSeed)), mats.palace, key);
      roofInfo = layRoof(group, parts, Hh, { out: 0.55, ph: 0.9, mat: 'verdigris', rise: 1.0, key });
      topY = roofInfo.topY; labelY = topY + 2;
      const spec = porticoSpec(parts[0].outer);
      if (spec) {
        // Локальные оси: +X — наружу от фасада (на площадь к памятнику), +Z — вдоль фасада от (-42.8,9.5) к (-29.2,-26.4).
        const pg = new THREE.Group();
        pg.position.set(spec.center[0], 0, spec.center[1]);
        pg.rotation.y = spec.yaw;
        const W = spec.width, D = spec.depth;
        const podH = PALACE_PORTICO.podiumH, colH = PALACE_PORTICO.colHeight, colR = PALACE_PORTICO.colDiameter / 2;
        const warm = mats.warm, stone = matStone;
        const frontX = D - 1.35; // передняя грань подиума (локальный X)
        // тёплый цоколь-подиум: от земли (y=0) до podH
        const pod = new THREE.Mesh(track(new THREE.BoxGeometry(frontX + 1.0, podH, W)), warm);
        pod.position.set((frontX - 1.0) / 2, podH / 2, 0); pod.castShadow = true; pod.receiveShadow = true; pg.add(pod);
        // ступени: каждая стоит на земле и примыкает к подиуму
        const stepH = podH / 5, stepD = 0.62;
        for (let k = 0; k < 4; k++) {
          const h = podH - (k + 1) * stepH;
          const len = stepD * (4 - k);
          const st = new THREE.Mesh(track(new THREE.BoxGeometry(len, h, W + 0.7 - k * 0.12)), warm);
          st.position.set(frontX + len / 2, h / 2, 0); st.castShadow = true; st.receiveShadow = true; pg.add(st);
        }
        // 6 колонн: база → ствол → капитель; всё стоит на подиуме
        const colX = D - 2.35;
        const colGeo = track(new THREE.CylinderGeometry(colR * 0.86, colR, colH, 16));
        const baseGeo = track(new THREE.BoxGeometry(colR * 2.3, 0.32, colR * 2.3));
        const capGeo = track(new THREE.BoxGeometry(colR * 2.15, 0.42, colR * 2.15));
        const margin = 2.9;
        for (let i = 0; i < 6; i++) {
          const z = -W / 2 + margin + i * ((W - 2 * margin) / 5);
          const base = new THREE.Mesh(baseGeo, stone); base.position.set(colX, podH + 0.16, z); base.castShadow = true; base.receiveShadow = true; pg.add(base);
          const col = new THREE.Mesh(colGeo, stone); col.position.set(colX, podH + 0.32 + colH / 2, z); col.castShadow = true; col.receiveShadow = true; pg.add(col);
          const cap = new THREE.Mesh(capGeo, stone); cap.position.set(colX, podH + 0.32 + colH + 0.21, z); cap.castShadow = true; cap.receiveShadow = true; pg.add(cap);
        }
        const colTop = podH + 0.32 + colH + 0.42;
        // антаблемент на колоннах
        const entH = PALACE_PORTICO.entablatureH;
        const ent = new THREE.Mesh(track(new THREE.BoxGeometry(D + 0.6, entH, W + 1.0)), stone);
        ent.position.set((D - 0.9 - 0.9) / 2, colTop + entH / 2, 0);
        ent.castShadow = true; ent.receiveShadow = true; pg.add(ent);
        // фронтон на антаблементе: треугольная призма, ось (глубина) — вдоль локального X
        const pedH = PALACE_PORTICO.pedimentH;
        const pedShape = new THREE.Shape();
        pedShape.moveTo(-(W + 1.0) / 2, 0); pedShape.lineTo((W + 1.0) / 2, 0); pedShape.lineTo(0, pedH); pedShape.closePath();
        const pedD = D - 0.3;
        const pedGeo = track(new THREE.ExtrudeGeometry(pedShape, { depth: pedD, bevelEnabled: false }));
        pedGeo.rotateY(Math.PI / 2); // x→−Z (ширина), z→+X (глубина)
        pedGeo.translate(-0.5, colTop + entH, 0);
        const ped = new THREE.Mesh(pedGeo, stone); ped.castShadow = true; ped.receiveShadow = true; pg.add(ped);
        group.add(pg);
        pod.userData.key = key; ent.userData.key = key; pickables.push(pod, ent);
      }
    } else if (id === 19) {
      /* Высотка: 1–8 этажи, терраса со скосом, 9–12 (74%), техуровень 13, фонарь; надстройки стоят на кровле */
      const lowH = 8 * FLOOR_H;
      addMesh(group, track(wallsGeometry(parts, 0, lowH, 0, facadeSeed)), mats.tower, key);
      addMesh(group, track(parapetGeometry(parts, 5 * FLOOR_H, 5 * FLOOR_H + 0.6, 0.35)), matStone, key); // пояс на высоте крыльев
      const r1 = layRoof(group, parts, lowH, { out: 0.55, ph: 0.85, mat: 'gravel', rise: 0.7, key });
      const up = scaledPart(parts, cx, cz, 0.74);
      const upH = 4 * FLOOR_H; // верхний ярус — ровно 4 ряда tower
      const upBase = r1.topY; // 9–12 этажи начинаются прямо с кровли террасы
      const upWallTop = upBase + upH;
      addMesh(group, track(wallsGeometry(up, upBase, upWallTop, 0, (facadeSeed + 0.37) % 1)), mats.tower, key);
      const r2 = layRoof(group, up, upWallTop, { out: 0.65, ph: 0.9, mat: 'zinc', rise: 0.8, key });
      const tech = scaledPart(parts, cx, cz, 0.52);
      const techBase = r2.topY;
      addMesh(group, track(wallsGeometry(tech, techBase, techBase + 3.2, 0)), matStone, key);
      const r3 = layRoof(group, tech, techBase + 3.2, { out: 0.4, ph: 0.5, mat: 'zinc', rise: 0.55, key });
      const lantern = scaledPart(parts, cx, cz, 0.24);
      addMesh(group, track(wallsGeometry(lantern, r3.topY, r3.topY + 3.3, 0)), mats.zinc, key);
      const r4 = layRoof(group, lantern, r3.topY + 3.3, { out: 0.28, ph: 0.4, mat: 'zinc', rise: 1.0, key });
      topY = r4.topY;
      labelY = upBase + upH + 4;
      // портал на фасаде со стороны Яузы (контрактная точка [51.82, 27.34] на ребре Высотки)
      {
        const ex = PORTAL.edgeB[0] - PORTAL.edgeA[0], ez = PORTAL.edgeB[1] - PORTAL.edgeA[1];
        const el0 = Math.hypot(ex, ez) || 1; const pnx = ez / el0, pnz = -ex / el0; // внешняя нормаль (на Яузу)
        const pg = new THREE.Group();
        pg.position.set(PORTAL.x, 0, PORTAL.z); pg.rotation.y = Math.atan2(-pnz, pnx);
        const warm = mats.warm;
        const door = new THREE.Mesh(track(new THREE.BoxGeometry(0.5, 4.3, 2.9)), mats.door); door.position.set(0.14, 2.15, 0); pg.add(door);
        [-1.85, 1.85].forEach((z) => { const p = new THREE.Mesh(track(new THREE.BoxGeometry(0.75, 4.9, 0.62)), warm); p.position.set(0.3, 2.45, z); p.castShadow = true; p.receiveShadow = true; pg.add(p); });
        const lintel = new THREE.Mesh(track(new THREE.BoxGeometry(0.85, 0.72, 4.5)), warm); lintel.position.set(0.32, 5.24, 0); lintel.castShadow = true; lintel.receiveShadow = true; pg.add(lintel);
        const corn = new THREE.Mesh(track(new THREE.BoxGeometry(1.1, 0.24, 5.0)), matStone); corn.position.set(0.42, 5.72, 0); corn.castShadow = true; pg.add(corn);
        const step1 = new THREE.Mesh(track(new THREE.BoxGeometry(1.3, 0.16, 4.2)), matStone); step1.position.set(1.05, 0.08, 0); step1.receiveShadow = true; pg.add(step1);
        const step2 = new THREE.Mesh(track(new THREE.BoxGeometry(0.9, 0.16, 3.6)), matStone); step2.position.set(0.55, 0.24, 0); step2.receiveShadow = true; pg.add(step2);
        group.add(pg); pg.traverse((o) => { if (o.isMesh) { o.userData.key = key; pickables.push(o); } });
      }
    } else if (id === 20) {
      /* УЛК: низ 3 ряда ulk (контур OSM); выше — пластина вдоль оси (358,−554)→(525,−710), ширина ~17 м, ровно 9 рядов;
         фасция из фальца вровень со стеной; две лестничные башни, белая торцовая стена на опорах, низкий полукруглый зал */
      const lowH = 3 * FLOOR_H;
      addMesh(group, track(wallsGeometry(parts, 0, lowH, 0, facadeSeed)), mats.ulk, key);
      const lowRoof = layRoof(group, parts, lowH, { out: 0.5, ph: 0.8, mat: 'gravel', rise: 0.7, key });
      const A = [358, -554], B = [525, -710];
      const dx = B[0] - A[0], dz = B[1] - A[1];
      const L = Math.hypot(dx, dz);
      const ux = dx / L, uz = dz / L;
      const nx = -uz, nz = ux;
      const yawP = Math.atan2(-uz, ux);
      const LW = (t, s) => [A[0] + ux * t * L + nx * s, A[1] + uz * t * L + nz * s];
      const lpoly = (pts) => ({ outer: pts.map(([t, s]) => LW(t, s)), holes: [] });
      const half = 8.5;
      const plateT0 = 0.012, plateT1 = 0.985;
      const platePart = lpoly([[plateT0, -half], [plateT1, -half], [plateT1, half], [plateT0, half]]);
      const plateY0 = lowRoof.topY, plateWallH = 9 * FLOOR_H; // пластина стоит на кровле низкого объёма: ровно 9 рядов
      const plateWallTop = plateY0 + plateWallH;
      addMesh(group, track(wallsGeometry([platePart], plateY0, plateWallTop, 0, (facadeSeed + 0.21) % 1)), mats.ulk, key);
      friezeBand(group, [platePart], plateWallTop, 1.5, key);
      const plateRoof = layRoof(group, [platePart], plateWallTop + 1.5, { out: 0.4, ph: 0.75, mat: 'zinc', rise: 0.8, key });
      topY = plateRoof.topY;
      labelY = topY + 2;
      // две трапециевидные лестничные башни на северо-западе (от земли)
      const tc1 = ((392 - A[0]) * ux + (-588 - A[1]) * uz) / L;
      const tc2 = ((464 - A[0]) * ux + (-655 - A[1]) * uz) / L;
      [{ tc: tc1, wIn: 12.5, wOut: 8.6, depth: 9.2 }, { tc: tc2, wIn: 12.0, wOut: 8.0, depth: 8.8 }].forEach(({ tc, wIn, wOut, depth }) => {
        const t0 = tc - wIn / (2 * L), t1 = tc + wIn / (2 * L);
        const t0o = tc - wOut / (2 * L), t1o = tc + wOut / (2 * L);
        const sIn = -half - 0.05, sOut = -half - depth;
        const trap = lpoly([[t0, sIn], [t1, sIn], [t1o, sOut], [t0o, sOut]]);
        const tTop = Math.ceil((plateWallTop + 2.6) / FLOOR_H) * FLOOR_H; // целое число рядов (14) — без резаных окон
        addMesh(group, track(wallsGeometry([trap], 0, tTop, 0, (facadeSeed + 0.53) % 1)), mats.ulk, key);
        layRoof(group, [trap], tTop, { out: 0.35, ph: 0.7, mat: 'zinc', rise: 0.7, key });
      });
      // белая торцовая стена на опорах со стороны Госпитального моста (юго-западный конец)
      {
        const tW = plateT0 - 0.6 / L;
        const wallPart = lpoly([[tW - 0.45 / L, -half - 0.6], [tW + 0.45 / L, -half - 0.6], [tW + 0.45 / L, half + 0.6], [tW - 0.45 / L, half + 0.6]]);
        addMesh(group, track(wallsGeometry([wallPart], plateY0, plateY0 + plateWallH + 1.4, 0)), matStone, key);
        [-half + 2.4, half - 2.4].forEach((s) => {
          const col = lpoly([[tW - 0.85 / L, s - 1.0], [tW + 0.85 / L, s - 1.0], [tW + 0.85 / L, s + 1.0], [tW - 0.85 / L, s + 1.0]]);
          addMesh(group, track(wallsGeometry([col], 0, plateY0, 0)), matStone, key);
        });
      }
      // низкий полукруглый зрительный зал на юго-востоке (на земле): 2 целых ряда стекла (7 м)
      {
        const hallR = 9.2, hallH = 2 * FLOOR_H;
        const [hx, hz] = LW(0.46, 38.6);
        const hallGeo = track(new THREE.CylinderGeometry(hallR, hallR, hallH, 26, 1, false, 0, Math.PI));
        { const uv = hallGeo.attributes.uv; const arc = Math.PI * hallR;
          for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (arc / TILE), 0.5 + 0.5 * uv.getY(i));
          uv.needsUpdate = true; }
        const hall = new THREE.Mesh(hallGeo, mats.glass);
        hall.position.set(hx, hallH / 2, hz); hall.rotation.y = yawP - Math.PI / 2;
        hall.castShadow = true; hall.receiveShadow = true; hall.userData.key = key; group.add(hall); pickables.push(hall);
      }
    } else if (id === 21) {
      /* Северное крыло ГУК: arcade, 5 рядов (17.5 м), кровля zinc */
      simple({ floors: 5, mat: 'arcade', roofOut: 0.5, roof: 'zinc', rise: 0.85 });
    } else if (id === 22) {
      /* Южное крыло ГУК: arcade, 6 рядов (21 м), кровля zinc */
      simple({ floors: 6, mat: 'arcade', roofOut: 0.5, roof: 'zinc', rise: 0.85 });
    } else if (id === 17) {
      /* Дом физики · Клубный корпус (стр. 2) — часть ГУК: отдельный объём не рисуем,
         при выборе показываем плоскую голубую подсветку по кровле Северного крыла. */
    } else if (id === 3) {
      simple({ floors: 3, mat: 'brick', roofOut: 0.4, roof: 'zinc' });
    } else if (id === 4) {
      /* Э-1, стр. 20 — тот же контур, что и стр. 19: второй объём не рендерим, высоту берём у стр. 19 */
      topY = 0; labelY = 2;
    } else if (id === 2) {
      simple({ floors: 4, mat: 'brick', roofOut: 0.4, roof: 'zinc' });
    } else if (id === 5) {
      simple({ floors: 3, mat: 'brick', roofOut: 0.4, roof: 'zinc' });
      // фонарь на кровле — стоит на верхней площадке, контур внутри исходного (не висит над двором)
      const lInset = insetRing(parts[0].outer, 1.6);
      const lsc = lInset ? [{ outer: lInset, holes: [] }] : scaledPart(parts, cx, cz, 0.5);
      const lb = topY;
      addMesh(group, track(wallsGeometry(lsc, lb, lb + 2.6, 0, (facadeSeed + 0.71) % 1)), mats.glass, key);
      const lr = layRoof(group, lsc, lb + 2.6, { out: 0.22, ph: 0.35, mat: 'zinc', rise: 0.5, key });
      topY = lr.topY; labelY = topY + 2;
    } else if (id === 8) {
      simple({ floors: 5, mat: 'civic', roofOut: 0.5, roof: 'gravel', rise: 0.9 });
    } else if (id === 13) {
      simple({ floors: 2, mat: 'brick', roofOut: 0.35, roof: 'gravel' });
    } else if (id === 14) {
      simple({ floors: 2, mat: 'civic', roofOut: 0.35, roof: 'gravel' });
    } else if (id === 12) {
      simple({ floors: 6, mat: 'arcade', roofOut: 0.5, roof: 'gravel' });
    } else if (id === 7) {
      /* 8 рядов stone (28 м); прежний пояс-решётка убран */
      simple({ floors: 8, mat: 'stone', roofOut: 0.5, roof: 'gravel' });
    } else if (id === 18) {
      simple({ floors: 3, mat: 'ulk', roofOut: 0.45, roof: 'gravel' });
    } else if (id === 45) {
      simple({ floors: 5, mat: 'glass', roofOut: 0.5, roof: 'zinc', band: { h: 2.2 } });
    } else if (id === 47) {
      simple({ floors: 5, mat: 'quantum', roofOut: 0.5, roof: 'zinc', band: { h: 2.4 } });
    } else if (id === 38) {
      /* 3 ряда lab (10.5 м), кровля zinc; пояса нет */
      simple({ floors: 3, mat: 'lab', roofOut: 0.45, roof: 'zinc' });
    } else if (id === 39) {
      simple({ floors: 6, mat: 'slab', roofOut: 0.5, roof: 'zinc', band: { h: 2.0 } });
    } else if (id === 37) {
      simple({ floors: 2, mat: 'civic', roofOut: 0.45, roof: 'verdigris', rise: 0.9 });
    } else if (id === 28) {
      simple({ floors: 4, mat: 'amber', roofOut: 0.45, roof: 'zinc', band: { h: 2.0 } });
    } else if (id === 29) {
      simple({ floors: 5, mat: 'slab', roofOut: 0.45, roof: 'gravel', band: { h: 1.8 } });
    } else if (id === 11) {
      simple({ floors: 5, mat: 'civic', roofOut: 0.45, roof: 'zinc' });
    } else if (id === 10) {
      simple({ floors: 3, mat: 'civic', roofOut: 0.4, roof: 'gravel' });
    } else {
      simple({ floors: Math.max(2, Math.round((b.height || 14) / FLOOR_H)), mat: 'arcade', roofOut: 0.4, roof: 'gravel' });
    }

    // Клубный корпус: высота ориентира над Северным крылом (адресная точка на кровле wing)
    if (id === 17) { topY = 0; labelY = 21.1; }
    // лёгкая контактная тень-подложка под зданием (мягкое пятно); у стр. 20 (дубль стр. 19) не дублируем
    if (id !== 17 && id !== 4) {
      const pad = parts.map((p) => ({ outer: offsetRing(normRing(p.outer), 2.2), holes: [] }));
      const g = roofGeometry(pad, 0.92);
      if (g) {
        const m = new THREE.Mesh(track(g), track(new THREE.MeshBasicMaterial({ color: 0x27456e, transparent: true, opacity: 0.14, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -10, polygonOffsetUnits: -10 })));
        m.renderOrder = 0;
        world.add(m);
      }
    }

    let anchorXZ;
    if (id === 17) anchorXZ = CLUB_ANCHOR_XZ.slice();
    else if (id === 3 || id === 4) {
      // Э-1 стр. 19 и стр. 20 — один контур: якоря подписей разнесены по разным концам контура
      const ring = normRing(parts[0].outer); const pbb = polyBBox(ring); const c = polyCentroid(ring);
      const dir = id === 3 ? [-0.6, 0.8] : [0.6, -0.8];
      let best = null, bestS = -Infinity;
      for (let i = 1; i < 18; i++) for (let j = 1; j < 18; j++) {
        const x = pbb.x0 + (pbb.x1 - pbb.x0) * i / 18, z = pbb.y0 + (pbb.y1 - pbb.y0) * j / 18;
        if (!pointInRing(x, z, ring)) continue;
        const d = pointToRingDist(x, z, ring);
        const s = Math.min(d, 4.5) * 1.1 + ((x - c[0]) * dir[0] + (z - c[1]) * dir[1]) * 0.7;
        if (s > bestS) { bestS = s; best = [x, z]; }
      }
      anchorXZ = best || c;
    } else anchorXZ = interiorPointXZ(parts);

    buildings.push({
      key, atlasId: id, meta: b, group, parts,
      bb, x: cx, z: cz, height: topY, labelY: labelY || topY + 2,
      roof: roofInfo,
      anchorXZ,
      anchor: new THREE.Vector3(anchorXZ[0], labelY || topY + 2, anchorXZ[1]),
    });
  });
  const byKey = new Map(buildings.map((b) => [b.key, b]));
  const groupMeta = (site.groups || []).find((g) => g.key === 'guk') || null;
  // «Э-1, стр. 20» — тот же объём, что «стр. 19»: берём высоты у стр. 19
  if (byKey.has('atlas:4') && byKey.has('atlas:3')) {
    const b3 = byKey.get('atlas:3'), b4 = byKey.get('atlas:4');
    b4.height = b3.height; b4.labelY = b3.labelY;
    b4.bb = { ...b4.bb };
  }
  // Дом физики: верх кровли Северного крыла (подсветка ложится на фактическую кровлю)
  if (byKey.has('atlas:21') && byKey.get('atlas:21').roof) CLUB_ROOF_Y = byKey.get('atlas:21').roof.topY + 0.04;

  /* ---------- двор: проходные-домики, портал, фонтан, памятник, дорожки ---------- */
  {
    const yardMat = (color, o = {}) => track(new THREE.MeshStandardMaterial({ color, roughness: o.roughness != null ? o.roughness : 0.95, metalness: o.metalness || 0, side: THREE.DoubleSide, polygonOffset: !!o.off, polygonOffsetFactor: -(o.off || 0), polygonOffsetUnits: -(o.off || 0) }));
    // дорожки двора (мощение): подложка + светлое ядро, выше земли и газонов
    const addPath = (pts, width, y, color, off) => {
      const g = ribbonGeometry(pts, width, y);
      if (!g) return;
      const m = new THREE.Mesh(track(g), yardMat(color, { roughness: 0.96, off }));
      m.receiveShadow = true; world.add(m);
    };
    YARD_PATHS.forEach((pts) => { addPath(pts, 4.2, 0.545, '#DDD5C3', 9); addPath(pts, 3.3, 0.575, '#F5F0E3', 10); });
    addPath(MONUMENT_RING, 4.2, 0.545, '#DDD5C3', 9); addPath(MONUMENT_RING, 3.3, 0.575, '#F5F0E3', 10);

    // два каменных светлых домика проходных по многоугольникам OSM + портал (плоская тёмная крыша, боковые стёкла)
    [{ id: 'gate:1', h: 4.5 }, { id: 'gate:2', h: 4.2 }].forEach(({ id, h }) => {
      const outer = GATEHOUSE_OSM[id].outer;
      const wallParts = [{ outer, holes: [] }];
      addMesh(world, track(wallsGeometry(wallParts, 0, h, 0)), mats.palace, null, false);
      // тёмная плоская крыша с небольшим свесом (закрытая сверху и по фаске)
      const roofRing = offsetRing(normRing(outer), 0.38);
      const roofBase = h + 0.02, roofTop = h + 0.42;
      const fascia = addMesh(world, track(wallsGeometry([{ outer: roofRing, holes: [] }], roofBase, roofTop, 0)), mats.roof_dark, null, false);
      addMesh(world, track(roofGeometry([{ outer: roofRing, holes: [] }], roofTop)), mats.roof_dark, null, false);
      addMesh(world, track(roofGeometry([{ outer: normRing(outer), holes: [] }], roofBase - 0.01)), mats.roof_dark, null, false);
      addMesh(world, track(roofGeometry([{ outer: roofRing, holes: [] }], roofBase)), mats.roof_dark, null, false);
      void fascia;
      // тёплый цоколь по низу стен
      addMesh(world, track(wallsGeometry([{ outer: offsetRing(normRing(outer), 0.07), holes: [] }], 0, 0.55, 0)), mats.warm, null, false);
      // боковые стёкла на коротких сторонах (витрины по ходу движения)
      const ring = normRing(outer);
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
        if (len > 10.5) continue; // длинные стороны — глухие стены, короткие — боковые витрины
        const nx = dz / len, nz = -dx / len;
        const t0 = 0.16, t1 = 0.84;
        const a2 = [a[0] + dx * t0 + nx * 0.09, a[1] + dz * t0 + nz * 0.09];
        const b2 = [a[0] + dx * t1 + nx * 0.09, a[1] + dz * t1 + nz * 0.09];
        const gb = new GeoBuilder();
        const n = [nx, 0, nz];
        gb.quad([a2[0], 0.95, a2[1]], [b2[0], 0.95, b2[1]], [b2[0], h - 0.55, b2[1]], [a2[0], h - 0.55, a2[1]], n, n, n, n, [0, 0], [1, 0], [1, 1], [0, 1]);
        addMesh(world, track(gb.build()), mats.glass_dark, null, false);
      }
    });

    // фонтан r=5 м: каменный борт, вода, малая шалфейно-синяя чаша
    {
      const fx = FOUNTAIN.x, fz = FOUNTAIN.z, R = FOUNTAIN.r;
      const rim = new THREE.Mesh(track(new THREE.CylinderGeometry(R, R + 0.12, 0.62, 44)), matStone);
      rim.position.set(fx, 0.31, fz); rim.castShadow = true; rim.receiveShadow = true; world.add(rim);
      const pool = new THREE.Mesh(track(new THREE.CylinderGeometry(R - 0.42, R - 0.42, 0.08, 40)), yardMat('#A7C6CC', { roughness: 0.35 }));
      pool.position.set(fx, 0.62, fz); pool.receiveShadow = true; world.add(pool);
      const stem = new THREE.Mesh(track(new THREE.CylinderGeometry(0.5, 0.85, 1.0, 18)), matStone);
      stem.position.set(fx, 1.0, fz); stem.castShadow = true; world.add(stem);
      const bowl = new THREE.Mesh(track(new THREE.CylinderGeometry(FOUNTAIN.bowlR, 0.95, 0.58, 30)), mats.sage);
      bowl.position.set(fx, 1.62, fz); bowl.castShadow = true; bowl.receiveShadow = true; world.add(bowl);
      const bowlWater = new THREE.Mesh(track(new THREE.CylinderGeometry(FOUNTAIN.bowlR - 0.22, FOUNTAIN.bowlR - 0.22, 0.06, 26)), yardMat('#AECBD1', { roughness: 0.3 }));
      bowlWater.position.set(fx, 1.92, fz); world.add(bowlWater);
      const jet = new THREE.Mesh(track(new THREE.CylinderGeometry(0.1, 0.16, 0.75, 10)), mats.sage);
      jet.position.set(fx, 2.3, fz); world.add(jet);
    }

    // памятник: бронзовая миниатюра на гранитном постаменте
    {
      const mx = MONUMENT.x, mz = MONUMENT.z;
      const base = new THREE.Mesh(track(new THREE.BoxGeometry(3.2, 0.42, 3.2)), mats.granite);
      base.position.set(mx, 0.21, mz); base.castShadow = true; base.receiveShadow = true; world.add(base);
      const block = new THREE.Mesh(track(new THREE.BoxGeometry(2.1, 1.35, 2.1)), mats.granite_dark);
      block.position.set(mx, 0.42 + 0.675, mz); block.castShadow = true; block.receiveShadow = true; world.add(block);
      const cap = new THREE.Mesh(track(new THREE.BoxGeometry(2.4, 0.2, 2.4)), mats.granite);
      cap.position.set(mx, 1.77 + 0.1, mz); cap.castShadow = true; world.add(cap);
      const robe = new THREE.Mesh(track(new THREE.CylinderGeometry(0.46, 0.74, 1.55, 14)), matBronze);
      robe.position.set(mx, 1.97 + 0.775, mz); robe.castShadow = true; world.add(robe);
      const torso = new THREE.Mesh(track(new THREE.CylinderGeometry(0.42, 0.5, 0.82, 14)), matBronze);
      torso.position.set(mx, 3.52 + 0.41, mz); torso.castShadow = true; world.add(torso);
      const head = new THREE.Mesh(track(new THREE.SphereGeometry(0.32, 14, 10)), matBronze);
      head.position.set(mx, 4.6, mz); head.castShadow = true; world.add(head);
      const arm = new THREE.Mesh(track(new THREE.CylinderGeometry(0.14, 0.18, 0.9, 10)), matBronze);
      arm.position.set(mx + 0.5, 3.85, mz + 0.12); arm.rotation.z = -0.75; arm.castShadow = true; world.add(arm);
    }

    // Газон перед дворцом: ряд невысоких кустов и мелких лиственных деревьев по краям площади
    // вдоль внутренней границы (в глубину от КПП к дворцу); аллеи, фонтан и памятник не занимаем.
    {
      const leafMat = ['#6F9A7A', '#7CA585', '#89AE8E'].map((c) => track(new THREE.MeshStandardMaterial({ color: c, roughness: 0.96, metalness: 0, flatShading: true })));
      const trunkMat = track(new THREE.MeshStandardMaterial({ color: 0x8E7B66, roughness: 0.95 }));
      const blobGeo = track(new THREE.IcosahedronGeometry(1, 1));
      const trunkGeo = track(new THREE.CylinderGeometry(0.07, 0.11, 1, 6));
      const plant = (x, z, kind, seed) => {
        if (yardBlocksTree(x, z, 0.8)) return false;
        for (const rec of buildings) {
          if (rec.meta.group !== 'guk') continue;
          for (const part of rec.parts) {
            const ring = cleanRing(part.outer);
            if (pointInRing(x, z, ring) || pointToRingDist(x, z, ring) < 1.6) return false;
          }
        }
        const r = rng(seed);
        if (kind === 'tree') {
          const h = 3.5 + r() * 0.7;
          const tr = new THREE.Mesh(trunkGeo, trunkMat); tr.scale.set(1.3, h, 1.3); tr.position.set(x, h / 2, z); tr.castShadow = true; world.add(tr);
          const cr = 1.25 + r() * 0.3;
          [[0, h + cr * 0.55, 0, 1], [0.62, h + cr * 0.34, 0.34, 0.64], [-0.56, h + cr * 0.4, -0.3, 0.6]].forEach(([ox, oy, oz, sc]) => {
            const c = new THREE.Mesh(blobGeo, leafMat[Math.floor(r() * leafMat.length)]);
            c.position.set(x + ox, oy, z + oz); c.scale.set(cr * sc, cr * sc * 0.92, cr * sc); c.rotation.y = r() * 6.28; c.castShadow = true; world.add(c);
          });
        } else {
          const cr = 0.95 + r() * 0.3;
          [[0, 0.56, 0, 1], [0.58, 0.46, 0.32, 0.66], [-0.5, 0.48, -0.28, 0.62]].forEach(([ox, oy, oz, sc]) => {
            const c = new THREE.Mesh(blobGeo, leafMat[Math.floor(r() * leafMat.length)]);
            c.position.set(x + ox, oy + cr * 0.3, z + oz); c.scale.set(cr * sc, cr * sc * 0.78, cr * sc); c.rotation.y = r() * 6.28; c.castShadow = true; c.receiveShadow = true; world.add(c);
          });
        }
        return true;
      };
      // Два ряда в глубину по краям площади вдоль внутренней границы газонов (uv north.png:
      // левый газон u≈238, v=310…390; правый u≈860, v=306…386; шаг 16uv ≈ 4 м, ~19 м от стен),
      // чередование низкий куст / мелкое лиственное дерево; аллеи, фонтан и памятник не занимаем.
      let plants = 0;
      [[238, 310, 1], [860, 306, 3]].forEach(([u0, v0, salt]) => {
        for (let k = 0; k < 6; k++) {
          const p = yardUV(u0 + (k % 2 ? 4 : -4), v0 + k * 16);
          if (plant(p[0], p[1], k % 2 === 1 ? 'tree' : 'bush', 4100 + salt * 100 + k * 7)) plants++;
        }
      });
      world.userData.lawnPlants = plants;
    }
  }

  /* ---------- деревья: 3D-кроны разных размеров — существующие + аллеи вдоль Яузы, парк на противоположном берегу, дворы ---------- */
  {
    const TONES = ['#5F9C74', '#78B584', '#93C892', '#AFD7A2'];
    const rT = rng(20261216);
    const inPoly = (x, z, poly) => { let inside = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const xi = poly[i][0], zi = poly[i][1], xj = poly[j][0], zj = poly[j][1]; if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi) + xi)) inside = !inside; } return inside; };
    const segDist = (x, z, a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1]; const l2 = dx * dx + dz * dz || 1; let t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / l2, 0, 1); return Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t)); };
    const riverDist = (x, z) => { let d = Infinity; for (let i = 0; i < riverAxis.length - 1; i++) d = Math.min(d, segDist(x, z, riverAxis[i], riverAxis[i + 1])); return d; };
    const blk = [];
    buildingsData.forEach((b) => { const q = bboxOfParts(b._parts); blk.push({ x0: q.x0, x1: q.x1, z0: q.y0, z1: q.y1, pad: 3.5 }); });
    (osm.buildings || []).forEach((b) => { const poly = b.poly || b.outer || []; if (poly.length < 3) return; const q = polyBBox(poly); blk.push({ x0: q.x0, x1: q.x1, z0: q.y0, z1: q.y1, pad: 2.0 }); });
    const clearOfBuildings = (x, z) => { for (const q of blk) { if (x > q.x0 - q.pad && x < q.x1 + q.pad && z > q.z0 - q.pad && z < q.z1 + q.pad) return false; } return true; };
    const majorLines = [];
    (roads.major || []).forEach((r) => { const pts = r.points || r; if (pts && pts.length > 1) majorLines.push(pts); });
    const roadDist = (x, z) => { let d = Infinity; for (const pts of majorLines) for (let i = 0; i < pts.length - 1; i++) { const dd = segDist(x, z, pts[i], pts[i + 1]); if (dd < d) d = dd; } return d; };
    const bridgePts = [];
    bridges.forEach((br) => (br.points || []).forEach((p) => bridgePts.push(p)));
    ULK_BRIDGE.points.forEach((p) => bridgePts.push(p));
    const nearBridge = (x, z, r) => bridgePts.some((p) => Math.hypot(x - p[0], z - p[1]) < r);
    const waterBlocked = (x, z) => waterPolygons.some((poly) => poly && poly.length >= 3 && inPoly(x, z, poly));
    // Исключения посадки: площадь перед порталом Высотки (вдоль фасада ±22 м от 51.9,27.15 и наружу до +21 м по нормали .926,.378)
    // и двор под мембраной r<23 вокруг (−207,−94) — там остаётся только заданный дуб.
    const portalForecourt = (x, z) => {
      const dx = x - 51.9, dz = z - 27.15;
      const along = dx * -0.378 + dz * 0.926;
      const out = dx * 0.926 + dz * 0.378;
      return Math.abs(along) <= 22 && out >= -2 && out <= 21;
    };
    const membraneCourt = (x, z) => Math.hypot(x + 207, z + 94) < 23;
    const okGround = (x, z, minRiver) => clearOfBuildings(x, z) && !waterBlocked(x, z) && !yardBlocksTree(x, z) && !portalForecourt(x, z) && !membraneCourt(x, z) && riverDist(x, z) > (minRiver != null ? minRiver : riverW / 2 + 8) && roadDist(x, z) > 6.5;
    const list = trees.filter((t) => { const z = t.y != null ? t.y : t.z; return !portalForecourt(t.x, z) && !membraneCourt(t.x, z); }).map((t) => ({ x: t.x, z: t.y != null ? t.y : t.z, r: t.r || 4.6, tone: t.tone }));
    const tooClose = (x, z, min) => { for (const t of list) if (Math.hypot(t.x - x, t.z - z) < (min || 5.2)) return true; return false; };
    const addT = (x, z, r, tone) => list.push({ x, z, r, tone });
    const pickTone = () => ['a', 'b', 'c', 'd'][Math.floor(rT() * 4)];
    // 1) аллеи вдоль Яузы (по ряду на каждом берегу)
    for (const off of [riverW / 2 + 10.5, -(riverW / 2 + 10.5)]) {
      const line = offsetLine(riverAxis, off);
      let acc = 0;
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1], b = line[i]; const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]); const step = 15;
        let t = (step - acc) % step;
        for (; t < segLen; t += step) {
          const x = a[0] + (b[0] - a[0]) * (t / segLen), z = a[1] + (b[1] - a[1]) * (t / segLen);
          if (x < -140 || x > 760 || z < -800 || z > 340) continue;
          if (nearBridge(x, z, 16)) continue;
          if (!okGround(x, z) || tooClose(x, z, 6)) continue;
          addT(x, z, 3.6 + rT() * 2.0, pickTone());
        }
        acc = (acc + segLen) % step;
      }
    }
    // 2) парк на противоположном берегу и другие парки/скверы (≈1 дерево на 900 м²)
    parks.forEach((p) => {
      if (!p.poly || p.poly.length < 3) return;
      if (!['forest', 'grass', 'garden'].includes(p.kind)) return;
      const q = polyBBox(p.poly);
      const area = Math.abs(ringArea(p.poly));
      const want = Math.min(260, Math.max(2, Math.round(area / 900)));
      let placed = 0, tries = 0;
      while (placed < want && tries < want * 30) {
        tries++;
        const x = q.x0 + rT() * (q.x1 - q.x0), z = q.y0 + rT() * (q.y1 - q.y0);
        if (!inPoly(x, z, p.poly)) continue;
        if (!okGround(x, z) || tooClose(x, z, 5.5)) continue;
        addT(x, z, 3.8 + rT() * 3.0, pickTone());
        placed++;
      }
    });
    // 3) дворы и газоны у корпусов кампуса
    {
      let placed = 0, tries = 0;
      while (placed < 110 && tries < 4000) {
        tries++;
        const x = -300 + rT() * 820, z = -720 + rT() * 900;
        if (!okGround(x, z) || tooClose(x, z, 6)) continue;
        let dmin = Infinity;
        for (const b of buildings) dmin = Math.min(dmin, Math.hypot(x - b.x, z - b.z));
        if (dmin > 95) continue;
        addT(x, z, 3.4 + rT() * 2.6, pickTone());
        placed++;
      }
    }
    if (list.length) {
      const blobsPer = 3;
      const trunkGeo = track(new THREE.CylinderGeometry(0.42, 0.62, 2.6, 6));
      const trunkMat = registerTint(track(new THREE.MeshStandardMaterial({ color: 0x9B8872, roughness: 0.95 })), tints.trunk);
      const crownGeo = track(new THREE.IcosahedronGeometry(1, 1));
      const crownMat = registerTint(track(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0, flatShading: true })), tints.crown, '#ffffff');
      const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, list.length);
      const crowns = new THREE.InstancedMesh(crownGeo, crownMat, list.length * blobsPer);
      trunks.castShadow = true; crowns.castShadow = true; crowns.receiveShadow = true;
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), col = new THREE.Color();
      const r = rng(9001);
      const offs = [[0, 0.0, 0, 1.0], [0.62, -0.12, 0.34, 0.68], [-0.52, -0.18, -0.42, 0.62]];
      const TI = { a: 0, b: 1, c: 2, d: 3 };
      list.forEach((t, i) => {
        p.set(t.x, 1.3, t.z); s.set(1, 1, 1); q.identity(); m.compose(p, q, s); trunks.setMatrixAt(i, m);
        const rad = t.r || 4.6;
        const baseCol = TONES[TI[t.tone] != null ? TI[t.tone] : 0];
        for (let k = 0; k < blobsPer; k++) {
          const o = offs[k];
          const ang = (i * 1.7 + k * 2.1) % 6.28;
          const ox = (o[0] * Math.cos(ang) - o[2] * Math.sin(ang)) * rad;
          const oz = (o[0] * Math.sin(ang) + o[2] * Math.cos(ang)) * rad;
          const rr = rad * o[3] * (0.9 + r() * 0.22);
          p.set(t.x + ox, 2.4 + rad * 0.62 + o[1] * rad, t.z + oz);
          s.set(rr, rr * 0.86, rr);
          q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), ang * 2.3);
          m.compose(p, q, s);
          crowns.setMatrixAt(i * blobsPer + k, m);
          col.set(baseCol);
          col.offsetHSL(0, (r() - 0.5) * 0.04, (r() - 0.5) * 0.07);
          crowns.setColorAt(i * blobsPer + k, col);
        }
      });
      trunks.instanceMatrix.needsUpdate = true; crowns.instanceMatrix.needsUpdate = true;
      if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
      world.add(trunks, crowns);
      world.userData.treeCount = list.length;
    }
  }

  /* ---------- центральный кластер: амфитеатр и заданный дуб (центр −207,−94); старый полушар-купол со спицами не рендерим (декор — river/astra.bin) ---------- */
  {
    const dx = -207, dz = -94;
    // амфитеатр (низкие кольца)
    [[17, 1.6], [11, 2.6], [5.5, 3.4]].forEach(([rr, hh]) => {
      const st = new THREE.Mesh(track(new THREE.CylinderGeometry(rr, rr + 0.6, 1.0, 28)), matStone);
      st.position.set(dx, hh - 0.5, dz); st.receiveShadow = true; st.castShadow = true; world.add(st);
    });
    // дуб: крона диаметром ≈10 м (радиус ≈5 м), ствол из чаши амфитеатра
    {
      const oakTrunkMat = registerTint(track(new THREE.MeshStandardMaterial({ color: 0x9B8872, roughness: 0.95 })), tints.trunk);
      const trunk = new THREE.Mesh(track(new THREE.CylinderGeometry(0.7, 0.9, 5, 7)), oakTrunkMat);
      trunk.position.set(dx, 4.2 + 2.5, dz); trunk.castShadow = true; world.add(trunk);
      const cMat = registerTint(track(new THREE.MeshStandardMaterial({ color: 0x6FAE7E, roughness: 0.95, flatShading: true })), tints.oak);
      const cGeo = track(new THREE.IcosahedronGeometry(1, 1));
      [[0, 10.3, 0, 4.4], [2.6, 9.4, 1.4, 2.5], [-2.4, 9.5, -1.5, 2.4], [0.3, 11.8, -0.6, 2.3]].forEach(([ox, oy, oz, rr]) => {
        const c = new THREE.Mesh(cGeo, cMat); c.position.set(dx + ox, oy, dz + oz); c.scale.set(rr, rr * 0.88, rr); c.castShadow = true; world.add(c);
      });
    }
  }

  /* ---------- контекстные кварталы OSM: тише кампуса; 4 соседних корпуса (glass+zinc) и 2 общежития (stone+zinc) — по ТЗ ---------- */
  {
    const wallCols = ['#F6F7FA', '#F1F3F7', '#F8F8F6', '#F3F5F9', '#F7F6F3', '#EEF1F6'];
    const wallGeoms = [];
    const roofGeoms = [];
    const r = rng(4242);
    const ctxGroup = new THREE.Group();
    ctxGroup.name = 'context-special';
    world.add(ctxGroup);
    // Особые объёмы контекста (не pickable, без подписей): 4 объёма у кольца — учебные (glass, редкий свет ~20%), общежития — без свечения (stone).
    const SPECIAL_CTX = {
      'Bauman Digital World': { kind: 'ring', floors: 5, frieze: 2.2 },
      'Цифровое материаловедение': { kind: 'ring', floors: 5, frieze: 2.2 },
      'Зелёные технологии': { kind: 'ring', floors: 5, frieze: 2.2 },
      'Федеральный испытательный центр': { kind: 'ring', floors: 5, frieze: 2.2 },
    };
    const nearXZ = (pt, x, z, eps = 0.25) => Math.abs(pt[0] - x) <= eps && Math.abs(pt[1] - z) <= eps;
    const isFalseYard = (poly) => nearXZ(poly[0], -241.3, -97.2);          // ложное здание OSM: внутренний двор под кольцом
    const isOldDorm = (poly) => nearXZ(poly[0], 127.2, -494.7) || nearXZ(poly[0], 192.3, -476.2); // башни старых общежитий у 18
    const specialCtxStats = { built: 0, dorms: 0, skippedYard: 0 };
    const buildSpecialCtx = (poly, holes, spec) => {
      const partsC = [{ outer: poly, holes: holes || [] }];
      const Hh = spec.floors * FLOOR_H;
      const mat = spec.kind === 'ring' ? ctxRingGlass : ctxDormStone;   // кольцо: учебные (свет редко); общежития: контекст без свечения
      const seed = (((poly[0][0] * 0.713 + poly[0][1] * 0.291) % 1) + 1) % 1;
      addMesh(ctxGroup, track(wallsGeometry(partsC, 0, Hh, 0, seed)), mat, null, false);
      let roofBase = Hh;
      if (spec.frieze) { friezeBand(ctxGroup, partsC, Hh, spec.frieze, null, false); roofBase += spec.frieze; }
      // Кровля как у 45: парапет + плоская zinc со скосом (ph 0.75 + rise 0.80 = 1.55 м).
      layRoof(ctxGroup, partsC, roofBase, { out: 0.5, ph: 0.75, mat: 'zinc', rise: 0.8, key: null, pick: false });
    };
    (osm.buildings || []).forEach((b, idx) => {
      const poly = (b.poly || b.outer || []).map((p) => [p[0], p[1]]);
      if (poly.length < 3) return;
      if (isGatehouseContextPolygon(poly)) return; // домики проходных строим отдельно, окружением не дублируем
      if (isFalseYard(poly)) { specialCtxStats.skippedYard++; return; } // фильтр ложного здания OSM
      const nm = b.name || '';
      if (SPECIAL_CTX[nm]) { buildSpecialCtx(poly, b.holes, SPECIAL_CTX[nm]); specialCtxStats.built++; return; }
      if (isOldDorm(poly)) { buildSpecialCtx(poly, b.holes, { kind: 'dorm', floors: 16, frieze: 0 }); specialCtxStats.dorms++; return; }
      const levels = b.levels || 0;
      const h = clamp(b.height || (levels ? levels * 3.1 : 8 + r() * 7.5), 5, 30);
      const part = { outer: poly, holes: b.holes || [] };
      try {
        const wg = wallsGeometry([part], 0, h, 0);
        wg.userData._col = rgbOf(wallCols[idx % wallCols.length]);
        wallGeoms.push(wg);
        const rg = roofGeometry([part], h + 0.02);
        if (rg) { rg.userData._col = rgbOf('#E9F3FC'); roofGeoms.push(rg); }   // день → ~#d5dadf, не белый
      } catch (e) { /* noop */ }
    });
    if (wallGeoms.length) {
      const ctxWallMat = track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, side: THREE.DoubleSide, emissive: new THREE.Color(THEME_TONE.contextWallEmissive), emissiveIntensity: 0 }));
      themeEmissive.push({ m: ctxWallMat, day: 0, night: 1 }); // фоновые стены: мягкая ночная подсветка #19293c
      const wm = new THREE.Mesh(track(mergeColored(wallGeoms)), registerTint(ctxWallMat, tints.contextWall, '#ffffff'));
      wm.castShadow = true; wm.receiveShadow = true; world.add(wm);
      const rm = new THREE.Mesh(track(mergeColored(roofGeoms)), registerTint(track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, side: THREE.DoubleSide })), tints.contextRoof, '#ffffff'));
      rm.receiveShadow = true; world.add(rm);
    }
    world.userData.contextSpecial = specialCtxStats;
  }

  /* ---------- декор river/astra.bin: статичные буферы по типам, без кликов, BVH и пересборки в кадрах ---------- */
  const decor = { group: null, abort: null, loaded: false, error: null, parsed: null };
  const DECOR_T = THEME_TONE.decor;
  function decorEmissiveCode(type) {
    if (type === 0) return `\ttotalEmissiveRadiance += vColor.rgb * vec3(1.06, 1.0, 0.92) * (${DECOR_T.matte.toFixed(2)} * uNight);`;
    if (type === 1) return `\ttotalEmissiveRadiance += vColor.rgb * vec3(1.10, 1.0, 0.86) * (${DECOR_T.metal.toFixed(2)} * uNight);`;
    if (type === 2) return '\ttotalEmissiveRadiance += vColor.rgb * (0.06 * uNight);';
    if (type === 3) return `\t{ vec3 gc = mix(vColor.rgb, vec3(1.0, 0.86, 0.62), 0.22); totalEmissiveRadiance += mix(gc, vColor.rgb, uNight) * mix(${DECOR_T.glowDay.toFixed(2)}, ${DECOR_T.glowNight.toFixed(2)}, uNight); }`;
    // тип 4: перламутровая мембрана — складки дифференцированы по мировой нормали, ночью холодное белое в меру
    return `\t{ float fold = smoothstep(-0.55, 0.90, dot(normalize(vC3dNW), normalize(vec3(0.35, 0.85, 0.40)))); totalEmissiveRadiance += vec3(${DECOR_T.membraneCol.map((v) => v.toFixed(2)).join(', ')}) * mix(${DECOR_T.membraneDay.toFixed(2)}, ${DECOR_T.membraneNight.toFixed(2)}, uNight) * (0.50 + 0.85 * fold); }`;
  }
  function makeDecorMat(type) {
    const P = type === 4 ? { roughness: 0.34, metalness: 0.04 }
      : type === 3 ? { roughness: 0.62, metalness: 0.0 }
      : type === 1 ? { roughness: 0.36, metalness: 0.72 }
      : type === 2 ? { roughness: 0.15, metalness: 0.34 }
      : { roughness: 0.92, metalness: 0.0 };
    const m = track(new THREE.MeshStandardMaterial({ vertexColors: true, color: 0xffffff, roughness: P.roughness, metalness: P.metalness, side: THREE.DoubleSide }));
    const code = decorEmissiveCode(type);
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uNight = U.uNight;
      shader.vertexShader = 'varying vec3 vC3dNW;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vC3dNW = normalize(mat3(modelMatrix) * objectNormal);');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uNight;\nvarying vec3 vC3dNW;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + code);
    };
    m.customProgramCacheKey = () => `c3d-decor-v2-${type}`;
    m.name = `decor:${ASTRA_TYPES[type] || 'matte'}`;
    if (type <= 2) registerTint(m, tints.decor, '#ffffff');
    return m;
  }
  function buildAstraDecor(parsed) {
    const group = new THREE.Group();
    group.name = 'astra-decor';
    parsed.groups.forEach((g) => {
      if (!g.vertices) return;
      const geo = track(new THREE.BufferGeometry());
      geo.setAttribute('position', new THREE.BufferAttribute(g.positions, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(g.normals, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(g.colors, 3));
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, makeDecorMat(g.type));
      mesh.castShadow = g.type <= 2;
      mesh.receiveShadow = true;
      mesh.userData.decor = true;     // в pickables не добавляется: декор не перехватывает клики
      group.add(mesh);
    });
    return group;
  }
  function loadAstraDecor() {
    if (typeof fetch !== 'function' || typeof AbortController === 'undefined') { decor.error = 'no-fetch'; return; }
    const ctrl = new AbortController();
    decor.abort = ctrl;
    fetch(`${MAT_BASE}${ASTRA_PATH}`, { signal: ctrl.signal })
      .then((res) => { if (!res.ok) throw new Error('HTTP ' + res.status); return res.arrayBuffer(); })
      .then((buf) => {
        if (destroyed) return;
        const parsed = parseAstraMesh(buf);
        const group = buildAstraDecor(parsed);
        decor.group = group; decor.loaded = true; decor.error = null;
        decor.parsed = { quads: parsed.count, triangles: parsed.triangles, skipped: parsed.skipped, unknown: parsed.unknown, bounds: parsed.bounds, types: parsed.groups.map((g) => g.vertices / 6) };
        world.add(group);
        renderer.shadowMap.needsUpdate = true;   // новый кастер — один пересчёт тени
        requestRender();
      })
      .catch((err) => {
        if (destroyed) return;
        decor.error = err && err.name === 'AbortError' ? 'aborted' : String((err && err.message) || err);
      });
  }
  loadAstraDecor();

  /* ---------- выделение: мягкая подложка под корпусом; Дом физики — подсветка по кровле крыла ---------- */
  let selectedKey = null;
  let selectedGate = null;
  let selGroup = null;
  function markGateLabels() {
    labelsEl.querySelectorAll('.c3d-gate[data-gate]').forEach((b) => b.classList.toggle('is-selected', b.dataset.gate === selectedGate));
  }
  function selectGate(id) {
    const k = id && GATES[id] ? id : null;
    selectedGate = k;
    markGateLabels();
    return !!k;
  }
  function clearSel() {
    if (selGroup) { world.remove(selGroup); selGroup.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); selGroup = null; }
  }
  /** Подсветка Дома физики: голубая плоскость, повторяющая фактический профиль кровли Северного крыла (скос + площадка). */
  function clubHighlightGeometry() {
    const wing = byKey.get('atlas:21');
    if (!wing || !wing.roof) return null;
    const { plans, baseY, rise } = wing.roof;
    const q = CLUB_ROOF_QUAD;
    const qb = polyBBox(q);
    const N = 20, M = 16;
    const grid = [];
    for (let j = 0; j <= M; j++) {
      const row = [];
      for (let i = 0; i <= N; i++) {
        const x = qb.x0 + (qb.x1 - qb.x0) * i / N, z = qb.y0 + (qb.y1 - qb.y0) * j / M;
        const h = pointInRing(x, z, q) ? roofHeightAt(plans, baseY, rise, x, z) : null;
        row.push(h == null ? null : [x, h + 0.06, z]);
      }
      grid.push(row);
    }
    const pos = [], nor = [];
    const tri = (a, b, c) => { pos.push(...a, ...b, ...c); nor.push(0, 1, 0, 0, 1, 0, 0, 1, 0); };
    for (let j = 0; j < M; j++) for (let i = 0; i < N; i++) {
      const a = grid[j][i], b = grid[j][i + 1], c = grid[j + 1][i + 1], d = grid[j + 1][i];
      if (a && b && c) tri(a, b, c);
      if (a && c && d) tri(a, c, d);
    }
    if (!pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.computeBoundingSphere();
    return g;
  }
  function setSelected(key) {
    const k = key ? String(key) : null;
    selectedKey = k && (k === 'group:guk' || byKey.has(k)) ? k : null;
    clearSel();
    if (selectedKey === 'group:guk') {
      applyCamera(); render(); rebuildLabels(); updateLabels();
      return;
    }
    const rec = selectedKey ? byKey.get(selectedKey) : null;
    if (rec) {
      selGroup = new THREE.Group();
      if (rec.atlasId === 17) {
        const pg = clubHighlightGeometry();
        if (pg) {
          const mat = new THREE.MeshBasicMaterial({ color: 0x2f6bf2, transparent: true, opacity: 0.42, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -12, polygonOffsetUnits: -12 });
          const mesh = new THREE.Mesh(pg, mat);
          mesh.renderOrder = 3; mesh.userData.key = 'atlas:17'; mesh.userData.clubRoof = true;
          selGroup.add(mesh);
        }
        world.add(selGroup);
        applyCamera(); render(); rebuildLabels(); updateLabels();
        return;
      }
      if (rec.atlasId !== 4) { // контур стр. 20 совпадает со стр. 19 — подложку не дублируем
        rec.parts.forEach((part) => {
          const ring = cleanRing(part.outer);
          const padP = { outer: offsetRing(normRing(ring), 3.4), holes: [] };
          const pg = roofGeometry([padP], 0.98);
          if (pg) selGroup.add(new THREE.Mesh(pg, new THREE.MeshBasicMaterial({ color: 0x2f6bf2, transparent: true, opacity: 0.22, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -12, polygonOffsetUnits: -12 })));
        });
      } else if (byKey.has('atlas:3')) {
        byKey.get('atlas:3').parts.forEach((part) => {
          const padP = { outer: offsetRing(normRing(part.outer), 3.4), holes: [] };
          const pg = roofGeometry([padP], 0.98);
          if (pg) selGroup.add(new THREE.Mesh(pg, new THREE.MeshBasicMaterial({ color: 0x2f6bf2, transparent: true, opacity: 0.22, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -12, polygonOffsetUnits: -12 })));
        });
      }
      world.add(selGroup);
    }
    applyCamera(); render(); rebuildLabels(); updateLabels();
  }

  /* ---------- подписи с тонкими направляющими и табличками КПП/Портала ---------- */
  const NS_SVG = 'http://www.w3.org/2000/svg';
  const LABELS = [
    { key: 'group:guk', group: true, text: 'ГУК', p: 1, main: true, m: 0 },
    { key: 'atlas:20', text: 'УЛК', p: 1, m: 9 },
    { key: 'atlas:38', text: 'Химлаб', p: 1, m: 1 },
    { key: 'atlas:47', text: 'Квантум Парк', p: 1, m: 2 },
    { key: 'atlas:45', text: 'Конгресс-холл', p: 1, m: 9 },
    { key: 'atlas:12', text: 'Энергомашиностроение', p: 1, m: 9 },
    { key: 'atlas:11', text: 'Медцентр', p: 1, m: 9 },
    { key: 'atlas:39', text: 'ПИШ', p: 1, m: 3 },
    { key: 'atlas:37', text: 'Фанагорийские казармы', p: 2 },
    { key: 'atlas:7', text: 'Спецмашиностроение', p: 2 },
    { key: 'atlas:18', text: 'Стилобат', p: 2 },
    { key: 'atlas:28', text: 'Биомед', p: 2 },
    { key: 'atlas:29', text: 'НТС', p: 2 },
    { key: 'atlas:2', text: 'МТ-6', p: 3 },
    { key: 'atlas:5', text: 'Сварочный', p: 3 },
    { key: 'atlas:8', text: '2-я Бауманская, 7', p: 3 },
    { key: 'atlas:15', text: 'Слободской дворец', p: 0, gukPart: true },
    { key: 'atlas:19', text: 'Высотка', p: 0, gukPart: true },
    { key: 'atlas:21', text: 'Северное крыло', p: 0, gukPart: true },
    { key: 'atlas:22', text: 'Южное крыло', p: 0, gukPart: true },
    { key: 'atlas:17', text: 'Дом физики · Клубный корпус', p: 0, gukPart: true },
    { key: 'atlas:3', text: 'Э-1, стр. 19', p: 0, gukPart: true },
    { key: 'atlas:4', text: 'Э-1, стр. 20', p: 0, gukPart: true },
  ];
  const GUK_PART_ORDER = ['atlas:15', 'atlas:19', 'atlas:21', 'atlas:22', 'atlas:17', 'atlas:3', 'atlas:4'];
  let labelNodes = [];
  let leadersSvg = null;
  const _ray = new THREE.Raycaster();
  const _rd = new THREE.Vector3();
  function anchorFor(def) {
    if (def.entrance) return entranceGroundPoint(def.entrance.campusPoint, GROUND_Y);
    if (def.group) {
      // ГУК: якорь ВЫШЕ башни Высотки (над фонарём), чтобы метка не пряталась за объёмом
      const tower = byKey.get('atlas:19') || buildings[0];
      return [tower.anchorXZ[0], Math.max(tower.labelY + 2, tower.height + 8), tower.anchorXZ[1]];
    }
    if (def.gate) { const g = GATES[def.gate]; return [g.x, GATE_ANCHOR_Y[def.gate] || 5.4, g.z]; }
    const rec = byKey.get(def.key);
    if (!rec) return null;
    return [rec.anchorXZ[0], rec.labelY || rec.height + 2, rec.anchorXZ[1]];
  }
  function rebuildLabels() {
    labelsEl.innerHTML = '';
    leadersSvg = document.createElementNS(NS_SVG, 'svg');
    leadersSvg.setAttribute('class', 'c3d-leaders');
    leadersSvg.setAttribute('aria-hidden', 'true');
    labelsEl.appendChild(leadersSvg);
    labelNodes = [];
    const add = (def) => {
      const anchor = anchorFor(def);
      if (!anchor) return;
      const btn = document.createElement('button');
      btn.type = 'button';
      if (def.entrance) {
        // Существующий класс кнопки + data-entrance (не gate): стили заданы программно в ENTRANCE_C3D_CSS.
        btn.className = 'c3d-gate';
        btn.dataset.entrance = def.entrance.id;
        btn.textContent = def.text;
        btn.setAttribute('aria-label', def.text);
        btn.addEventListener('click', (e) => { e.stopPropagation(); if (opts.onEntrance) opts.onEntrance(def.entrance.id); });
      } else if (def.gate) {
        btn.className = 'c3d-gate' + (def.sub ? ' c3d-gate--two' : '');
        btn.dataset.gate = def.gate;
        if (def.sub) {
          btn.innerHTML = `<span class="c3d-gate-main">${def.text}</span><span class="c3d-gate-sub">${def.sub}</span>`;
          btn.setAttribute('aria-label', `${def.text} — ${def.sub}`);
        } else {
          btn.textContent = def.text;
          btn.setAttribute('aria-label', def.text);
        }
        btn.addEventListener('click', (e) => { e.stopPropagation(); selectedGate = def.gate; markGateLabels(); if (opts.onGate) opts.onGate(def.gate); });
      } else {
        btn.className = 'c3d-lbl' + (def.main ? ' is-main' : '') + (def.key === selectedKey ? ' is-selected' : '');
        btn.dataset.key = def.key;
        btn.innerHTML = `<span class="c3d-lbl-pill">${def.text}</span>`;
        btn.addEventListener('click', (e) => { e.stopPropagation(); if (opts.onSelect) opts.onSelect(def.key, { fromLabel: true }); });
      }
      btn.style.display = 'inline-flex'; btn.style.visibility = 'hidden'; btn.style.left = '-9999px'; btn.style.top = '0px';
      labelsEl.appendChild(btn);
      const fallback = def.entrance ? entranceLabelSize(def.text) : { w: 60, h: 24 };
      const w = btn.offsetWidth || fallback.w, h = btn.offsetHeight || fallback.h;
      btn.style.display = 'none'; btn.style.visibility = '';
      labelNodes.push({ def, el: btn, anchor, w, h });
    };
    GATE_LABELS.forEach((g) => add({ gate: g.id, text: g.text, sub: g.id === 'gate:portal' ? 'со стороны Яузы' : null }));
    LABELS.forEach((def) => add(def));
    // Входы УЛК: только при выбранном корпусе atlasId 20; в других состояниях узлов нет вовсе.
    const selRec = selectedKey && selectedKey !== 'group:guk' ? byKey.get(selectedKey) : null;
    if (selRec && isUlkAtlasId(selRec.atlasId)) {
      readEntrances(opts.getEntrances).forEach((ent, i) => add({
        entrance: ent, id: entranceLayoutId(ent.id), idx: i, text: ent.text,
      }));
    }
  }
  function updateLabels() {
    if (!labelNodes.length) return;
    const vp = vpInfo();
    const cur = curView();
    const zoomK = view.refDist / Math.max(1, view.dist);
    const mobile = W < 760;
    const gukFocus = selectedKey === 'group:guk' || view.kind === 'guk';
    const selRec = selectedKey && selectedKey !== 'group:guk' ? byKey.get(selectedKey) : null;
    const selIsGuk = gukFocus || !!(selRec && selRec.meta && selRec.meta.group === 'guk');
    const bounds = { x0: vp.x0 + 6, y0: vp.y0 + 6, x1: vp.x1 - 6, y1: vp.y1 - 8 };
    const items = [];
    for (const ln of labelNodes) {
      const { def, anchor, el, w, h } = ln;
      if (def.entrance) {
        const pr = projectPoint(cur, vp, FOV, anchor);
        if (!pr.ok || pr.x < vp.x0 - 36 || pr.x > vp.x1 + 36 || pr.y < vp.y0 - 36 || pr.y > vp.y1 + 36) { el.style.display = 'none'; continue; }
        const item = makeEntranceLayoutItem(def.entrance, def.idx, pr.x, pr.y);
        item.w = w; item.h = h;
        items.push({ ...item, ln });
        continue;
      }
      if (def.gate) {
        const pr = projectPoint(cur, vp, FOV, anchor);
        let show = false;
        if (pr.ok) {
          const near = pr.x > vp.x0 - 70 && pr.x < vp.x1 + 70 && pr.y > vp.y0 - 50 && pr.y < vp.y1 + 50;
          if (gukFocus) show = near; // при фокусе ГУК — всегда все три
          else if (zoomK >= GATE_ZOOM && pr.x > vp.x0 && pr.x < vp.x1 && pr.y > vp.y0 && pr.y < vp.y1) show = true;
        }
        if (!show) { el.style.display = 'none'; continue; }
        const gi = Math.max(0, GATE_LABELS.findIndex((g) => g.id === def.gate));
        // Карточки КПП чуть отодвинуты от крыш на короткие выноски; «Портал» — выше на сторону Яузы
        // (подпись с экранной выноской к истинному входу, отдельно от «Высотки»).
        const bias = def.gate === 'gate:portal' ? [116, -(h + 86), 84, -(h + 112)] : [0, -(h + 34)];
        items.push({ id: def.gate, ax: pr.x, ay: pr.y, w, h, prio: -100 + gi, must: gukFocus, bias, ln });
        continue;
      }
      if (def.group) {
        if (selIsGuk) { el.style.display = 'none'; continue; }
        const pr = projectPoint(cur, vp, FOV, anchor);
        if (!pr.ok || pr.x < vp.x0 - 30 || pr.x > vp.x1 + 30 || pr.y < vp.y0 - 30 || pr.y > vp.y1 + 30) { el.style.display = 'none'; continue; }
        items.push({ id: def.key, ax: pr.x, ay: pr.y, w, h, prio: 0, ln });
        continue;
      }
      if (def.gukPart) {
        if (!gukFocus && def.key !== selectedKey) { el.style.display = 'none'; continue; }
      } else if (gukFocus) {
        // при фокусе ГУК остальные подписи подчинены табличкам КПП и фасадам ГУК
        el.style.display = 'none'; continue;
      } else if (def.key !== selectedKey) {
        if (mobile) { if (!(def.m != null && def.m <= 3)) { el.style.display = 'none'; continue; } }
        else {
          const okP = def.p === 1 || (def.p === 2 && zoomK > 1.22) || (def.p === 3 && zoomK > 1.75);
          if (!okP) { el.style.display = 'none'; continue; }
        }
        if (def.p > 0 && !def.main) {
          _ray.set(camera.position, _rd.set(anchor[0] - camera.position.x, anchor[1] - camera.position.y, anchor[2] - camera.position.z).normalize());
          _ray.far = Math.hypot(anchor[0] - camera.position.x, anchor[1] - camera.position.y, anchor[2] - camera.position.z) - 4;
          const hit = _ray.intersectObjects(pickables, false);
          if (hit.length && hit[0].object.userData.key !== def.key) { el.style.display = 'none'; continue; }
        }
      }
      const pr = projectPoint(cur, vp, FOV, anchor);
      if (!pr.ok || pr.x < vp.x0 - 40 || pr.x > vp.x1 + 40 || pr.y < vp.y0 - 30 || pr.y > vp.y1 + 30) { el.style.display = 'none'; continue; }
      let prio;
      if (def.gukPart) prio = gukFocus ? -50 + Math.max(0, GUK_PART_ORDER.indexOf(def.key)) : -5;
      else if (def.key === selectedKey) prio = -5;
      else prio = def.p;
      items.push({ id: def.key, ax: pr.x, ay: pr.y, w, h, prio, ln });
    }
    const placed = layoutLabels(items, bounds, { pad: 2, dotPad: 8 });
    if (leadersSvg) {
      while (leadersSvg.firstChild) leadersSvg.removeChild(leadersSvg.firstChild);
      leadersSvg.setAttribute('width', W); leadersSvg.setAttribute('height', H); leadersSvg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    }
    const svg = (tag, attrs) => {
      if (!leadersSvg) return null;
      const n = document.createElementNS(NS_SVG, tag);
      for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v);
      leadersSvg.appendChild(n); return n;
    };
    for (const it of items) {
      const ln = it.ln, def = ln.def;
      const pos = placed.get(it.id);
      if (!pos) { ln.el.style.display = 'none'; continue; }
      ln.el.style.display = (def.gate || def.entrance) ? 'inline-flex' : 'block';
      const left = Math.round(pos.x), top = Math.round(pos.y);
      ln.el.style.left = `${left}px`;
      ln.el.style.top = `${top}px`;
      if (def.gate) ln.el.classList.toggle('is-selected', selectedGate === def.gate);
      const ax = it.ax, ay = it.ay;
      const geomRect = def.entrance ? { x: left, y: top, w: pos.w, h: pos.h } : { x: pos.x, y: pos.y, w: pos.w, h: pos.h };
      const [px, py] = leaderAnchor(geomRect, ax, ay);
      const dist = Math.hypot(ax - px, ay - py);
      const ux = dist > 0.001 ? (ax - px) / dist : 0, uy = dist > 0.001 ? (ay - py) / dist : 0;
      if (def.gate) {
        // синее малое кольцо с белым ореолом в точке якоря; выноска-линия с точкой у плашки — не обрывается
        svg('circle', { cx: ax.toFixed(1), cy: ay.toFixed(1), r: 7.4, fill: 'none', stroke: 'rgba(255,255,255,.96)', 'stroke-width': 3.2 });
        if (dist > 8) svg('line', { x1: px.toFixed(1), y1: py.toFixed(1), x2: (ax - ux * 6).toFixed(1), y2: (ay - uy * 6).toFixed(1), stroke: '#255ff5', 'stroke-width': 1.5, 'stroke-linecap': 'round' });
        svg('circle', { cx: ax.toFixed(1), cy: ay.toFixed(1), r: 5.2, fill: '#fff', stroke: '#255ff5', 'stroke-width': 2 });
        svg('circle', { cx: ax.toFixed(1), cy: ay.toFixed(1), r: 1.6, fill: '#255ff5' });
        if (dist > 8) svg('circle', { cx: px.toFixed(1), cy: py.toFixed(1), r: 2.4, fill: '#255ff5', stroke: '#fff', 'stroke-width': 1.1 });
      } else if (def.entrance) {
        // выноска входа УЛК: короткий указатель от плашки, тонкая линия к основанию, синяя точка с белым ободком
        const geo = entranceLeaderGeometry(geomRect, ax, ay);
        if (geo.hasLine) {
          svg('line', { x1: geo.lineX1.toFixed(1), y1: geo.lineY1.toFixed(1), x2: geo.lineX2.toFixed(1), y2: geo.lineY2.toFixed(1), stroke: ENTRANCE_COLORS.white, 'stroke-width': 3, 'stroke-linecap': 'round', opacity: 0.86 });
          svg('line', { x1: geo.lineX1.toFixed(1), y1: geo.lineY1.toFixed(1), x2: geo.lineX2.toFixed(1), y2: geo.lineY2.toFixed(1), stroke: ENTRANCE_COLORS.blue, 'stroke-width': ENTRANCE_LABEL.lineWidth, 'stroke-linecap': 'round' });
        }
        if (geo.hasLeader) svg('polygon', { points: geo.pointerPoints, fill: ENTRANCE_COLORS.blue });
        svg('circle', { cx: ax.toFixed(1), cy: ay.toFixed(1), r: ENTRANCE_LABEL.haloR, fill: ENTRANCE_COLORS.white, stroke: ENTRANCE_COLORS.haloStroke, 'stroke-width': 0.7 });
        svg('circle', { cx: ax.toFixed(1), cy: ay.toFixed(1), r: ENTRANCE_LABEL.dotR, fill: ENTRANCE_COLORS.blue });
      } else {
        const sel = def.key === selectedKey || (def.gukPart && !gukFocus);
        const col = sel ? '#255ff5' : (def.gukPart ? '#255ff5' : (def.group ? '#255ff5' : '#7C93B3'));
        if (dist > 2.5) svg('line', { x1: px.toFixed(1), y1: py.toFixed(1), x2: ax.toFixed(1), y2: ay.toFixed(1), stroke: col, 'stroke-width': 1.2, 'stroke-linecap': 'round', opacity: sel ? 0.95 : 0.7 });
        svg('circle', { cx: ax.toFixed(1), cy: ay.toFixed(1), r: 3, fill: col, stroke: '#fff', 'stroke-width': 1.5 });
      }
    }
  }

  /* ---------- камера: hero (ГУК крупно) / overview / фокус ГУК (сверху со стороны 2-й Бауманской) ---------- */
  const view = { x: -9, y: TARGET_Y, z: -16, az: 42, el: 33, dist: 1000, refDist: 1000, kind: 'hero' };
  // Стартовый hero по арт-ТЗ: 3/4 со стороны Яузы, x=−9, z=−16, az=42°, el=33°, свободный кадр 408 м (узкий экран — 420 м).
  const HERO = { x: -9, z: -16, az: 42, el: 33, width: 408, widthNarrow: 420 };
  const heroWidth = () => (vpInfo().aw < 600 ? HERO.widthNarrow : HERO.width);
  const FOV = 30;
  const overviewPts = (() => {
    const pts = [];
    buildings.forEach((b) => {
      if (b.atlasId === 4 || b.atlasId === 17) return;
      b.parts.forEach((part) => {
        const ring = cleanRing(part.outer);
        const step = Math.max(1, Math.floor(ring.length / 14));
        for (let i = 0; i < ring.length; i += step) {
          pts.push([ring[i][0], 0, ring[i][1]]);
          pts.push([ring[i][0], Math.min(b.height, 46), ring[i][1]]);
        }
      });
    });
    return pts;
  })();
  // ГУК целиком + три проходные: фокус сверху со стороны 2-й Бауманской (Яуза сверху, площадь внизу)
  const gukPts = (() => {
    const pts = [];
    buildings.forEach((b) => {
      if (b.meta.group !== 'guk' || b.atlasId === 17) return;
      b.parts.forEach((part) => {
        const ring = cleanRing(part.outer);
        const step = Math.max(1, Math.floor(ring.length / 18));
        for (let i = 0; i < ring.length; i += step) {
          pts.push([ring[i][0], 0, ring[i][1]]);
          pts.push([ring[i][0], Math.min(b.height, 50), ring[i][1]]);
        }
      });
    });
    for (const gid of ['gate:1', 'gate:2', 'gate:portal']) { const g = GATES[gid]; pts.push([g.x, 0, g.z]); pts.push([g.x, GATE_ANCHOR_Y[gid], g.z]); }
    return pts;
  })();
  let anim = null, rafId = null, destroyed = false, userMoved = false;

  /* ---------- тема день/ночь: единственная новая анимация кадра — 920 мс (слабое устройство — 420 мс) ---------- */
  const rootEl = document.documentElement;
  const theme = { target: 'day', night: 0, seq: 0, anim: null, dirty: false, contextLost: false, lastDuration: THEME_MS };
  let lowPowerOverride = null;
  function lowPower() {
    if (lowPowerOverride != null) return lowPowerOverride;
    if (opts.lowPower != null) return !!opts.lowPower;
    const nav = typeof navigator !== 'undefined' ? navigator : {};
    return !!((nav.hardwareConcurrency && nav.hardwareConcurrency <= 2) || (nav.deviceMemory != null && nav.deviceMemory <= 2));
  }
  function normTheme(v) { return v === 'night' ? 'night' : 'day'; }
  function htmlTheme() { return rootEl && rootEl.getAttribute('data-theme') === 'night' ? 'night' : 'day'; }
  const _themeColTmp = new THREE.Color();
  const _themeClearTmp = new THREE.Color();
  const _themeClear = new THREE.Color("#e6e5e0");
  /** Единый кадр темы: свет (ключ гаснет → синее заполнение), альбедо материалов и uniform-ы окон/стекла. */
  function applyTheme(night, seq) {
    U.uNight.value = night; U.uSeq.value = seq;
    theme.night = night; theme.seq = seq;
    const k = 1 - smoothstep(THEME_TONE.keyFade[0], THEME_TONE.keyFade[1], night); // 1 — день, 0 — ключ погас
    sun.intensity = lerp(toneNight.sunIntensity, toneDay.sunIntensity, k);
    sun.color.set(toneDay.sunColor).lerp(_themeColTmp.set(toneNight.sunColor), 1 - k);
    const a = smoothstep(THEME_TONE.ambFade[0], THEME_TONE.ambFade[1], night);
    hemi.color.set(toneDay.hemiSky).lerp(_themeColTmp.set(toneNight.hemiSky), a);
    hemi.groundColor.set(toneDay.hemiGround).lerp(_themeColTmp.set(toneNight.hemiGround), a);
    hemi.intensity = lerp(toneDay.hemiIntensity, toneNight.hemiIntensity, a);
    fill.color.set(toneDay.fillColor).lerp(_themeColTmp.set(toneNight.fillColor), a);
    fill.intensity = lerp(toneDay.fillIntensity, toneNight.fillIntensity, a);
    // Фон/clear в тон земли (день #e6e5e0, ночь — синие сумерки) — без шва по краю сцены.
    _themeClear.set(toneDay.clear).lerp(_themeClearTmp.set(toneNight.clear), a);
    renderer.setClearColor(_themeClear, 1);
    for (let i = 0; i < themeCols.length; i++) {
      const r = themeCols[i];
      r.m.color.copy(r.day).lerp(r.night, night);
    }
    for (let i = 0; i < themeEmissive.length; i++) {
      const r = themeEmissive[i];
      r.m.emissiveIntensity = lerp(r.day, r.night, night);
    }
  }
  const canvasHidden = () => destroyed || document.hidden || !dom.isConnected || dom.getClientRects().length === 0;
  /** Немедленно привести кадр к целевому состоянию (reduced motion, скрытая вкладка/канвас, потеря контекста, dispose). */
  function finishThemeNow(renderNow = true) {
    if (theme.anim) { cancelAnimationFrame(theme.anim.raf); theme.anim = null; }
    const to = theme.target === 'night' ? 1 : 0;
    applyTheme(to, to);
    if (!renderNow || theme.contextLost || canvasHidden()) { theme.dirty = true; return; }
    theme.dirty = false;
    render();
  }
  /**
   * Публичный переключатель темы: c3d.setTheme('night'|'day', { instant = false }).
   * Обратим с текущего значения (без очереди): новый вызов отменяет текущий rAF и стартует с текущих night/seq.
   */
  function setTheme(name, { instant = false } = {}) {
    const tgt = normTheme(name);
    if (destroyed) return theme.target;
    theme.target = tgt;
    const to = tgt === 'night' ? 1 : 0;
    if (theme.anim) { cancelAnimationFrame(theme.anim.raf); theme.anim = null; }
    if (instant || reduced() || theme.contextLost) { finishThemeNow(); return tgt; }
    const fromN = theme.night, fromS = theme.seq;
    if (Math.abs(fromN - to) < 1e-4 && Math.abs(fromS - to) < 1e-4) { applyTheme(to, to); requestRender(); return tgt; }
    const dur = lowPower() ? THEME_MS_LOW : THEME_MS;
    theme.lastDuration = dur;
    const dir = tgt === 'night' ? 1 : -1;
    const t0 = performance.now();
    const rec = { raf: 0 };
    theme.anim = rec;
    const step = (now) => {
      if (theme.anim !== rec) return;
      if (destroyed) { theme.anim = null; return; }
      if (theme.contextLost || canvasHidden()) { finishThemeNow(false); return; } // скрытая вкладка/канвас/потеря контекста — стоп на конечном кадре
      const raw = clamp((now - t0) / dur, 0, 1);
      const eased = cubicBezierEase(raw, THEME_EASE[0], THEME_EASE[1], THEME_EASE[2], THEME_EASE[3]);
      const night = dir > 0 ? lerp(fromN, 1, eased) : lerp(fromN, 0, eased);
      const seq = dir > 0 ? lerp(fromS, 1, raw) : lerp(fromS, 0, raw);
      applyTheme(night, seq);
      render();
      if (raw < 1) rec.raf = requestAnimationFrame(step);
      else { theme.anim = null; applyTheme(to, to); render(); theme.dirty = false; }
    };
    rec.raf = requestAnimationFrame(step);
    return tgt;
  }

  function vpInfo() { return viewportInfo(W, H, insets); }
  function curView() { return { x: view.x, y: view.y, z: view.z, az: view.az, el: view.el, dist: view.dist }; }
  function setCam(v) { view.x = v.x; view.y = TARGET_Y; view.z = v.z; view.az = v.az; view.el = v.el; view.dist = v.dist; }
  function applyCamera() {
    const az = (view.az * Math.PI) / 180, el = (view.el * Math.PI) / 180, ce = Math.cos(el);
    camera.position.set(view.x + view.dist * ce * Math.sin(az), view.y + view.dist * Math.sin(el), view.z + view.dist * ce * Math.cos(az));
    camera.lookAt(view.x, view.y, view.z);
    const vp = vpInfo();
    camera.aspect = W / H;
    camera.setViewOffset(W, H, W / 2 - vp.cx, H / 2 - vp.cy, W, H);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }
  /** Дистанция, при которой в свободной области видно widthMeters метров (на плоскости цели). */
  function distForWidth(widthMeters) {
    const vp = vpInfo();
    const tan = Math.tan((FOV * Math.PI) / 360);
    return clamp((widthMeters * H) / (2 * tan * vp.aw), 80, 4200);
  }
  function heroCam() { return { x: HERO.x, y: TARGET_Y, z: HERO.z, az: HERO.az, el: HERO.el, dist: distForWidth(heroWidth()) }; }
  function computeOverview() { return fitViewToPoints(overviewPts, { az: 38, el: 40, fov: FOV, vp: vpInfo(), pad: 0.94, y: TARGET_Y }); }
  function computeGuk() { return fitViewToPoints(gukPts, { az: GUK_FOCUS.az, el: GUK_FOCUS.el, fov: FOV, vp: vpInfo(), pad: GUK_FOCUS.pad, y: TARGET_Y }); }
  function computeFocus(rec) {
    const el = clamp(view.el, 34, 56), az = view.az;
    const pts = [];
    rec.parts.forEach((part) => {
      cleanRing(part.outer).forEach((p) => { pts.push([p[0], 0, p[1]]); pts.push([p[0], Math.min(rec.height || 14, 46), p[1]]); });
    });
    return fitViewToPoints(pts, { az, el, fov: FOV, vp: vpInfo(), pad: 0.88, y: TARGET_Y });
  }
  function animateView(to, dur, done) {
    if (anim) { cancelAnimationFrame(anim.raf); anim = null; }
    const target = { x: to.x, y: TARGET_Y, z: to.z, az: to.az, el: to.el, dist: to.dist };
    if (reduced() || !dur) { setCam(target); applyCamera(); render(); updateLabels(); if (done) done(); return; }
    const from = curView();
    const t0 = performance.now();
    anim = { raf: 0 };
    const step = (now) => {
      if (destroyed) return;
      const t = clamp((now - t0) / dur, 0, 1), e = easeInOut(t);
      setCam({ x: lerp(from.x, target.x, e), y: TARGET_Y, z: lerp(from.z, target.z, e), az: lerp(from.az, target.az, e), el: lerp(from.el, target.el, e), dist: lerp(from.dist, target.dist, e) });
      applyCamera(); render(); updateLabels();
      if (t < 1) anim.raf = requestAnimationFrame(step); else { anim = null; if (done) done(); }
    };
    anim.raf = requestAnimationFrame(step);
  }
  function heroView({ instant = false } = {}) {
    userMoved = false; view.kind = 'hero';
    const h = heroCam(); view.refDist = h.dist;
    animateView(h, instant || reduced() ? 0 : 560);
  }
  function overview({ instant = false } = {}) {
    userMoved = false; view.kind = 'overview';
    const fit = computeOverview(); view.refDist = fit.dist;
    animateView(fit, instant || reduced() ? 0 : 560);
  }
  function focusGuk({ instant = false } = {}) {
    userMoved = true; view.kind = 'guk';
    const fit = computeGuk(); view.refDist = fit.dist;
    animateView(fit, instant || reduced() ? 0 : 560);
  }
  function focusBuilding(key, { instant = false } = {}) {
    const k = String(key == null ? '' : key);
    if (k === 'group:guk' || k === 'guk') {
      if (selectedKey !== 'group:guk') setSelected('group:guk');
      focusGuk({ instant });
      return;
    }
    const rec = byKey.get(k);
    if (!rec) return;
    userMoved = true; view.kind = 'focus';
    const fit = computeFocus(rec); view.refDist = fit.dist;
    animateView(fit, instant || reduced() ? 0 : 560);
  }
  function zoomBy(f) {
    userMoved = true;
    const vp = vpInfo();
    const next = zoomAtGround(curView(), vp, FOV, vp.cx, vp.cy, f || 1);
    animateView(next, reduced() ? 0 : 200);
  }
  function orbitBy(dAz, dEl) {
    userMoved = true;
    const c = curView();
    animateView({ ...c, az: c.az + (dAz || 0), el: clamp(c.el + (dEl || 0), 20, 82) }, reduced() ? 0 : 200);
  }
  function setInsets(next) {
    if (!next) return;
    insets = { top: next.top || 0, right: next.right || 0, bottom: next.bottom || 0, left: next.left || 0 };
    if (!userMoved) {
      if (view.kind === 'overview') { const fit = computeOverview(); view.refDist = fit.dist; setCam(fit); }
      else if (view.kind === 'hero') { const h = heroCam(); view.refDist = h.dist; setCam(h); }
      else if (view.kind === 'guk') { const fit = computeGuk(); view.refDist = fit.dist; setCam(fit); }
    }
    applyCamera(); render(); updateLabels();
  }
  function resize() {
    W = Math.max(1, root.clientWidth); H = Math.max(1, root.clientHeight);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr); renderer.setSize(W, H, false);
    if (!userMoved) setInsets(insets); else { applyCamera(); render(); updateLabels(); }
  }

  function render() { if (!destroyed && !theme.contextLost) renderer.render(scene, camera); }
  function requestRender() {
    if (destroyed || rafId != null) return;
    rafId = requestAnimationFrame(() => {
      rafId = null;
      if (destroyed) return;
      if (theme.contextLost) { theme.dirty = true; return; }
      theme.dirty = false; render(); updateLabels();
    });
  }

  /* ---------- взаимодействие: привязка к земле, постоянная высота цели, точка под курсором не двигается ---------- */
  let hoverKey = null;
  const pointers = new Map();
  let drag = null, pinch = null;
  const ray = new THREE.Raycaster(); const ndc = new THREE.Vector2();
  function pick(cx, cy) {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.x = ((cx - r.left) / r.width) * 2 - 1; ndc.y = -((cy - r.top) / r.height) * 2 + 1;
    ray.setFromCamera(ndc, camera);
    const hits = ray.intersectObjects(pickables, false);
    return hits.length ? hits[0].object.userData.key : null;
  }
  function localXY(clientX, clientY) {
    const r = renderer.domElement.getBoundingClientRect();
    return [clientX - r.left, clientY - r.top];
  }
  function onDown(e) {
    if (renderer.domElement.setPointerCapture) { try { renderer.domElement.setPointerCapture(e.pointerId); } catch (err) { /* noop */ } }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (anim) { cancelAnimationFrame(anim.raf); anim = null; }
    if (pointers.size === 1) drag = { mode: (e.button === 2 || e.shiftKey) ? 'pan' : 'orbit', x: e.clientX, y: e.clientY, tx: e.clientX, ty: e.clientY, moved: false };
    else if (pointers.size === 2) {
      const [p0, p1] = [...pointers.values()];
      const [cx, cy] = localXY((p0.x + p1.x) / 2, (p0.y + p1.y) / 2);
      pinch = { prev: { cx, cy, d: Math.max(1, Math.hypot(p0.x - p1.x, p0.y - p1.y)) } };
      drag = { mode: 'pinch', moved: true, x: p0.x, y: p0.y, tx: p0.x, ty: p0.y };
    }
    renderer.domElement.style.cursor = 'grabbing';
  }
  function onMove(e) {
    if (!pointers.has(e.pointerId)) {
      if (e.pointerType === 'mouse') { const k = pick(e.clientX, e.clientY); if (k !== hoverKey) { hoverKey = k; renderer.domElement.style.cursor = k ? 'pointer' : 'grab'; } }
      return;
    }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2 && pinch) {
      const [p0, p1] = [...pointers.values()];
      const [cx, cy] = localXY((p0.x + p1.x) / 2, (p0.y + p1.y) / 2);
      const next = { cx, cy, d: Math.max(1, Math.hypot(p0.x - p1.x, p0.y - p1.y)) };
      const v = pinchStep(curView(), vpInfo(), FOV, pinch.prev, next, CAMERA_LIMITS);
      pinch.prev = next; // инкрементально: дрейф от начального центра не накапливается
      setCam(v); userMoved = true; applyCamera(); requestRender();
      return;
    }
    if (!drag) return;
    if (Math.abs(e.clientX - drag.tx) + Math.abs(e.clientY - drag.ty) > 5) drag.moved = true;
    if (!drag.moved) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (drag.mode === 'orbit') { view.az -= dx * 0.32; view.el = clamp(view.el + dy * 0.24, 20, 82); }
    else if (drag.mode === 'pan') {
      const [lx, ly] = localXY(drag.x, drag.y);
      setCam(panGround(curView(), vpInfo(), FOV, dx, dy, lx, ly, { groundY: GROUND_Y }));
    }
    drag.x = e.clientX; drag.y = e.clientY;
    userMoved = true; applyCamera(); requestRender();
  }
  function onUp(e) {
    const was = drag; pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 0) {
      drag = null; renderer.domElement.style.cursor = hoverKey ? 'pointer' : 'grab';
      if (was && !was.moved && e.type === 'pointerup' && e.button !== 2) {
        const key = pick(e.clientX, e.clientY);
        if (key && opts.onSelect) opts.onSelect(key, { fromMap: true });
      }
      if (opts.onViewChange && was && was.moved) opts.onViewChange(getView());
    } else if (pointers.size === 1) {
      const [p] = [...pointers.values()]; drag = { mode: 'orbit', x: p.x, y: p.y, tx: p.x, ty: p.y, moved: true };
    }
  }
  function onWheel(e) {
    e.preventDefault();
    if (anim) { cancelAnimationFrame(anim.raf); anim = null; }
    const [mx, my] = localXY(e.clientX, e.clientY);
    const f = Math.exp(clamp(e.deltaY, -200, 200) * 0.0013); // f > 1 — отдалить
    const v = zoomAtGround(curView(), vpInfo(), FOV, mx, my, 1 / f, { minD: CAMERA_LIMITS.minDist, maxD: CAMERA_LIMITS.maxDist, groundY: GROUND_Y });
    setCam(v); userMoved = true;
    applyCamera(); requestRender();
    if (opts.onViewChange) { clearTimeout(onWheel._t); onWheel._t = setTimeout(() => opts.onViewChange(getView()), 240); }
  }
  const dom = renderer.domElement;
  dom.style.touchAction = 'none'; dom.style.cursor = 'grab';
  dom.addEventListener('pointerdown', onDown); dom.addEventListener('pointermove', onMove);
  dom.addEventListener('pointerup', onUp); dom.addEventListener('pointercancel', onUp);
  dom.addEventListener('pointerleave', () => { if (!pointers.size) { hoverKey = null; dom.style.cursor = 'grab'; } });
  dom.addEventListener('wheel', onWheel, { passive: false });
  dom.addEventListener('contextmenu', (e) => e.preventDefault());
  // Скрытая вкладка/канвас и потеря контекста останавливают анимацию темы на конечном кадре; восстановление — один кадр.
  const onVisibility = () => {
    if (document.hidden) { if (theme.anim) finishThemeNow(false); }
    else if (theme.dirty && !destroyed && !theme.contextLost) { theme.dirty = false; requestRender(); }
  };
  document.addEventListener('visibilitychange', onVisibility);
  dom.addEventListener('webglcontextlost', (e) => { e.preventDefault(); theme.contextLost = true; if (theme.anim) finishThemeNow(false); }, false);
  dom.addEventListener('webglcontextrestored', () => { theme.contextLost = false; renderer.shadowMap.needsUpdate = true; requestRender(); }, false);
  // html[data-theme] может менять UI (другой lead) без вызова setTheme — следим и синхронизируемся без повторного запуска.
  let themeObserver = null;
  if (typeof MutationObserver !== 'undefined' && rootEl) {
    themeObserver = new MutationObserver(() => { const want = htmlTheme(); if (want !== theme.target) setTheme(want); });
    themeObserver.observe(rootEl, { attributes: true, attributeFilter: ['data-theme'] });
  }
  const ro = new ResizeObserver(() => {
    const nw = root.clientWidth, nh = root.clientHeight;
    if (nw && nh && (nw !== W || nh !== H)) resize();
  });
  ro.observe(root);

  function getView() { return { az: +view.az.toFixed(1), el: +view.el.toFixed(1), zoom: +(view.refDist / Math.max(1, view.dist)).toFixed(3), d: Math.round(view.dist), kind: view.kind }; }
  function setView(v) {
    if (!v) return;
    if (typeof v.az === 'number') view.az = v.az;
    if (typeof v.el === 'number') view.el = clamp(v.el, 20, 82);
    if (typeof v.d === 'number' && v.d > 0) view.dist = clamp(v.d, CAMERA_LIMITS.minDist, CAMERA_LIMITS.maxDist);
    else if (typeof v.zoom === 'number' && v.zoom > 0) {
      // zoom трактуем относительно текущей опорной дистанции (hero для hero-вида)
      if (view.kind === 'hero') view.refDist = distForWidth(heroWidth());
      view.dist = clamp(view.refDist / v.zoom, CAMERA_LIMITS.minDist, CAMERA_LIMITS.maxDist);
    }
    userMoved = true; view.kind = 'free'; view.y = TARGET_Y;
    applyCamera(); render(); updateLabels();
  }

  // --- тема при создании: opts.theme → html[data-theme] → день; без анимации на старте ---
  {
    const initT = normTheme(opts.theme != null ? opts.theme : htmlTheme());
    theme.target = initT;
    const v = initT === 'night' ? 1 : 0;
    applyTheme(v, v);
    renderer.shadowMap.needsUpdate = true;
  }
  // --- старт: hero (как раньше) ---
  { const h = heroCam(); setCam(h); view.refDist = h.dist; }
  applyCamera(); render(); rebuildLabels(); updateLabels();

  const themeApi = {
    get target() { return theme.target; },
    get night() { return theme.night; },
    get seq() { return theme.seq; },
    get animating() { return !!theme.anim; },
    get duration() { return lowPower() ? THEME_MS_LOW : THEME_MS; },
    uniforms: U,          // общие uniform-ы стекла/окон (для замеров и точечной отладки)
    tone: THEME_TONE,     // свет, clear, ночные множители материалов
    targets: NIGHT_TARGETS,
    setLowPower(v) { lowPowerOverride = v == null ? null : !!v; return lowPower(); },
    setTheme, // то же, что c3d.setTheme — для проб
  };
  const api = {
    setSelected,
    selectGate,
    setTheme,
    getTheme: () => theme.target,
    focusBuilding,
    focusGuk,
    overview,
    heroView,
    resetView: overview,
    zoomBy, orbitBy, setInsets, setView, getView, resize, render,
    getDom: () => dom,
    _three: {
      renderer, scene, camera, sun, fill, hemi, world, view, buildings, pickables, mats, textures,
      theme: themeApi, decor, themeCols,
      get W() { return W; }, get H() { return H; }, get insets() { return insets; },
      vpInfo, curView, projectPoint: (P) => projectPoint(curView(), vpInfo(), FOV, P), fitGuk: computeGuk,
      groundAt: (x, y) => groundPointAtScreen(curView(), vpInfo(), FOV, x, y, GROUND_Y),
      get selectedKey() { return selectedKey; },
    },
    dispose() {
      destroyed = true;
      if (anim) cancelAnimationFrame(anim.raf);
      if (theme.anim) { cancelAnimationFrame(theme.anim.raf); theme.anim = null; }
      if (rafId != null) cancelAnimationFrame(rafId);
      if (themeObserver) { try { themeObserver.disconnect(); } catch (e) { /* noop */ } themeObserver = null; }
      document.removeEventListener('visibilitychange', onVisibility);
      if (decor.abort) { try { decor.abort.abort(); } catch (e) { /* noop */ } decor.abort = null; }
      ro.disconnect();
      dom.removeEventListener('pointerdown', onDown); dom.removeEventListener('pointermove', onMove);
      dom.removeEventListener('pointerup', onUp); dom.removeEventListener('pointercancel', onUp);
      dom.removeEventListener('wheel', onWheel);
      clearSel();
      disposables.forEach((d) => { try { d.dispose && d.dispose(); } catch (e) { /* noop */ } });
      scene.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
      renderer.dispose();
      if (typeof window !== 'undefined' && window.__campus3d === api) window.__campus3d = null;
      root.innerHTML = '';
    },
  };
  if (typeof window !== 'undefined') window.__campus3d = api;
  return api;
}
