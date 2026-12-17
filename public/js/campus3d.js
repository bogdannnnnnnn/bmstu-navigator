// Объёмный архитектурный макет кампуса МГТУ (WebGL, локальный three.js r180).
// Данные: site-layout.json v2 (реальная посадка, метры) + campus-scene.json / osm-context.json (Яуза, мосты, улицы, парки, деревья;
// © OpenStreetMap contributors, ODbL 1.0) + материалы public/materials/{arcade,tower,palace,glass,brick,ulk,zinc,verdigris,gravel}.webp
// (соглашение: фасад 4 этажа × 4 пролёта ≈ 14×14 м, кровли ≈ 10 м; при отсутствии файла — процедурный аналог).
// 2D-ортография и fallback без WebGL — campus.js (SVG).

import * as THREE from '../assets/vendor/three/three.module.min.js';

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
const CLUB_ROOF_Y = 19.06;          // верх кровли Северного крыла в этом месте (19.02 + зазор)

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

/* ------------------------------------------------------------------ */
/* Геометрия                                                           */
/* ------------------------------------------------------------------ */

function ringArea(ring) {
  let a = 0;
  for (let i = 0; i < ring.length; i++) { const p = ring[i], q = ring[(i + 1) % ring.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return a / 2;
}
function cleanRing(ring) {
  const out = [];
  for (const p of ring) { const l = out[out.length - 1]; if (!l || Math.hypot(l[0] - p[0], l[1] - p[1]) > 0.05) out.push([p[0], p[1]]); }
  if (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < 0.05) out.pop();
  return out;
}
function polyCentroid(ring) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length];
    const f = p[0] * q[1] - q[0] * p[1];
    a += f; cx += (p[0] + q[0]) * f; cy += (p[1] + q[1]) * f;
  }
  if (Math.abs(a) < 1e-6) { const b = ring.reduce((s, p) => [s[0] + p[0], s[1] + p[1]], [0, 0]); return [b[0] / ring.length, b[1] / ring.length]; }
  return [cx / (3 * a), cy / (3 * a)];
}
function pointInRing(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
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
function polyBBox(poly) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of poly) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
  return { x0, y0, x1, y1 };
}
function bboxOfParts(parts) {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  parts.forEach((p) => { const q = polyBBox(p.outer); b.x0 = Math.min(b.x0, q.x0); b.y0 = Math.min(b.y0, q.y0); b.x1 = Math.max(b.x1, q.x1); b.y1 = Math.max(b.y1, q.y1); });
  return b;
}
function scalePoly(ring, cx, cy, f) { return ring.map((p) => [cx + (p[0] - cx) * f, cy + (p[1] - cy) * f]); }
function offsetRing(ring, dist) {
  // смещение простого кольца по внешней нормали (для парапетов/карнизов)
  const n = ring.length, out = [];
  const ccw = ringArea(ring) > 0;
  for (let i = 0; i < n; i++) {
    const p = ring[(i - 1 + n) % n], c = ring[i], q = ring[(i + 1) % n];
    let e1x = c[0] - p[0], e1y = c[1] - p[1], e2x = q[0] - c[0], e2y = q[1] - c[1];
    const l1 = Math.hypot(e1x, e1y) || 1, l2 = Math.hypot(e2x, e2y) || 1;
    e1x /= l1; e1y /= l1; e2x /= l2; e2y /= l2;
    // внешняя нормаль для кольца с area>0 (x вправо, y вниз): (dy, -dx)
    let n1x = e1y, n1y = -e1x, n2x = e2y, n2y = -e2x;
    if (!ccw) { n1x = -n1x; n1y = -n1y; n2x = -n2x; n2y = -n2y; }
    let mx = n1x + n2x, my = n1y + n2y;
    const ml = Math.hypot(mx, my) || 1; mx /= ml; my /= ml;
    const cosHalf = Math.max(0.35, mx * n1x + my * n1y);
    const d = Math.min(dist, dist / cosHalf);
    out.push([c[0] + mx * d, c[1] + my * d]);
  }
  return out;
}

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
      this.quad(a, b, c, d, n, n, n, n, [u0, v0], [u1, v0], [u1, v1], [u0, v1]);
      s += len;
    }
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.computeBoundingSphere();
    return g;
  }
}

function wallsGeometry(parts, y0, y1, vBase = 0) {
  const b = new GeoBuilder();
  const v0 = vBase / TILE, v1 = (vBase + (y1 - y0)) / TILE;
  parts.forEach((p) => {
    b.wallRing(p.outer, y0, y1, v0, v1);
    (p.holes || []).forEach((h) => b.wallRing(h, y0, y1, v0, v1));
  });
  return b.build();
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
  renderer.domElement.setAttribute('aria-label', 'Объёмный макет кампуса МГУ им. Н.Э. Баумана');
  root.appendChild(renderer.domElement);

  const labelsEl = document.createElement('div');
  labelsEl.className = 'c3d-labels';
  root.appendChild(labelsEl);
  const attrib = document.createElement('a');
  attrib.className = 'c3d-attrib';
  attrib.href = OSM_URL; attrib.target = '_blank'; attrib.rel = 'noopener noreferrer';
  attrib.textContent = '© OpenStreetMap contributors';
  attrib.title = 'Данные OpenStreetMap — ODbL 1.0';
  root.appendChild(attrib);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, W / H, 12, 7000);

  // --- свет: широкое мягкое солнце + прохладное небо ---
  scene.add(new THREE.HemisphereLight(0xeef5ff, 0xb9cbe2, 1.02));
  const sun = new THREE.DirectionalLight(0xfff4e2, 2.18);
  sun.position.set(-330, 470, 260);
  sun.target.position.set(30, 0, -120);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -640; sun.shadow.camera.right = 640;
  sun.shadow.camera.top = 560; sun.shadow.camera.bottom = -560;
  sun.shadow.camera.near = 40; sun.shadow.camera.far = 1700;
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.5;
  sun.shadow.radius = 5;
  scene.add(sun, sun.target);
  const fill = new THREE.DirectionalLight(0xd7e6ff, 0.32);
  fill.position.set(320, 220, -260);
  scene.add(fill);

  const world = new THREE.Group();
  scene.add(world);
  const disposables = [];
  const track = (x) => { if (x) disposables.push(x); return x; };

  /* ---------- материалы ---------- */
  const textures = {};           // name → texture (webp или процедурный)
  const mats = {};               // name → MeshStandardMaterial
  const texLoader = new THREE.TextureLoader();
  function makeMat(name) {
    const isRoof = ['zinc', 'verdigris', 'gravel'].includes(name);
    const isPlain = ['stone', 'roof_light', 'bronze', 'white', 'water', 'copper'].includes(name);
    let tex;
    if (name === 'stone') tex = fallbackRoof('stone');
    else if (name === 'roof_light') tex = fallbackRoof('light');
    else if (name === 'copper') tex = fallbackRoof('copper');
    else tex = isRoof ? fallbackRoof(name) : fallbackFacade(name);
    track(tex);
    textures[name] = tex;
    const m = new THREE.MeshStandardMaterial({
      map: name === 'bronze' ? null : tex,
      color: name === 'bronze' ? 0x7a5c3e : (name === 'white' ? 0xffffff : 0xffffff),
      roughness: name === 'bronze' ? 0.55 : (name === 'glass' || name === 'ulk' ? 0.55 : 0.88),
      metalness: name === 'bronze' ? 0.45 : 0.0,
      side: THREE.DoubleSide,
    });
    if (name === 'bronze') { m.color.set('#7a5c3e'); m.roughness = 0.5; m.metalness = 0.5; }
    mats[name] = track(m);
    // подгружаем настоящий webp материала (если он есть) — заменяем map на лету
    if (!isPlain) {
      texLoader.load(`${MAT_BASE}${name}.webp`, (t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
        if (name === 'copper') t.wrapS = THREE.RepeatWrapping;
        m.map = t; m.needsUpdate = true;
        textures[name] = t;
        track(t);
        requestRender();
      }, undefined, () => { /* файла ещё нет — остаётся процедурный аналог */ });
    }
    return m;
  }
  ['palace', 'tower', 'arcade', 'glass', 'brick', 'ulk', 'zinc', 'verdigris', 'gravel', 'copper', 'stone', 'roof_light', 'bronze'].forEach(makeMat);
  const matStone = mats.stone;
  const matBronze = mats.bronze;

  /* ---------- земля: большое мягкое основание (край не попадает в кадр) ---------- */
  {
    const gtex = canvasTex(1024, 1024, (g, Wc, Hc) => {
      const bg = g.createLinearGradient(0, 0, Wc, Hc);
      bg.addColorStop(0, '#EEF4FA'); bg.addColorStop(0.5, '#E7EFF8'); bg.addColorStop(1, '#E0E9F4');
      g.fillStyle = bg; g.fillRect(0, 0, Wc, Hc);
      const gl = g.createRadialGradient(Wc * 0.55, Hc * 0.45, 30, Wc * 0.55, Hc * 0.45, Wc * 0.62);
      gl.addColorStop(0, 'rgba(255,255,255,0.62)'); gl.addColorStop(0.55, 'rgba(255,255,255,0.2)'); gl.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gl; g.fillRect(0, 0, Wc, Hc);
      const gl2 = g.createRadialGradient(Wc * 0.12, Hc * 0.88, 30, Wc * 0.12, Hc * 0.88, Wc * 0.5);
      gl2.addColorStop(0, 'rgba(205,222,240,0.42)'); gl2.addColorStop(1, 'rgba(205,222,240,0)');
      g.fillStyle = gl2; g.fillRect(0, 0, Wc, Hc);
    });
    gtex.wrapS = THREE.ClampToEdgeWrapping; gtex.wrapT = THREE.ClampToEdgeWrapping;
    track(gtex);
    const gm = track(new THREE.MeshStandardMaterial({ map: gtex, roughness: 1, metalness: 0 }));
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
  const trees = ((sd && sd.trees) || []).map((t) => ({ x: t.x, z: t.y != null ? t.y : t.z, r: t.r, tone: t.tone }));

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
      const m = new THREE.Mesh(track(mergeColored(geoms)), track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -(b + 1), polygonOffsetUnits: -(b + 1) })));
      m.receiveShadow = true;
      world.add(m);
    });
  }

  /* ---------- дороги: белёсые улицы с тротуарами; слои разнесены по высоте + polygonOffset ---------- */
  {
    const addLayer = (polylines, width, y, color, off) => {
      const list = [];
      (polylines || []).forEach((r) => {
        const pts = r.points || r;
        if (!pts || pts.length < 2) return;
        const g = ribbonGeometry(pts, width, y);
        if (g) { g.userData._col = rgbOf(color); list.push(g); }
      });
      if (!list.length) return;
      const m = new THREE.Mesh(track(mergeColored(list)), track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -off, polygonOffsetUnits: -off })));
      m.receiveShadow = true;
      world.add(m);
    };
    addLayer(roads.minor, 3.0, 0.70, '#F2F5FA', 6);
    addLayer(roads.major, 12.6, 0.76, '#DFE8F3', 7);   // тротуары/борт
    addLayer(roads.major, 8.6, 0.82, '#FFFFFF', 8);    // проезжая часть
    addLayer(roads.rail, 2.0, 0.78, '#C4D0DF', 7);
  }

  /* ---------- Яуза: светлая бирюза с тонким обрамлением берегов и набережными дорожками ---------- */
  {
    let axis = riverAxis;
    // страховка: продлить концы, если ось короткая (не из campus-scene)
    if (axis.length >= 2) {
      const ext = (p0, p1) => { const dx = p0[0] - p1[0], dy = p0[1] - p1[1], l = Math.hypot(dx, dy) || 1; return [p0[0] + (dx / l) * 700, p0[1] + (dy / l) * 700]; };
      if (!sd) axis = [ext(axis[0], axis[1]), ...axis, ext(axis[axis.length - 1], axis[axis.length - 2])];
    }
    const addRibbon = (pts, w, y, color, off = 2, shadow = true) => {
      const g = ribbonGeometry(pts, w, y);
      if (!g) return null;
      const m = new THREE.Mesh(track(g), track(new THREE.MeshStandardMaterial({ color, roughness: 0.72, metalness: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -off, polygonOffsetUnits: -off })));
      if (shadow) m.receiveShadow = true;
      world.add(m); return m;
    };
    // пруды: кромка и вода разнесены по высоте (без ряби/z-fighting)
    waterPolygons.forEach((poly) => {
      if (!poly || poly.length < 3) return;
      let cx = 0, cz = 0; poly.forEach((q) => { cx += q[0]; cz += q[1]; }); cx /= poly.length; cz /= poly.length;
      const mk = (scale, y, color, off) => {
        const sh = new THREE.Shape();
        poly.forEach((q, i) => { const x = cx + (q[0] - cx) * scale, z = cz + (q[1] - cz) * scale; if (i) sh.lineTo(x, -z); else sh.moveTo(x, -z); });
        let g; try { g = new THREE.ShapeGeometry(sh); } catch (e) { return null; }
        g.rotateX(-Math.PI / 2); g.translate(0, y, 0);
        const m = new THREE.Mesh(track(g), track(new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -off, polygonOffsetUnits: -off })));
        m.receiveShadow = true; world.add(m); return m;
      };
      mk(1.0, 0.36, '#E9F6F3', 4);    // светлая кромка
      mk(0.972, 0.44, '#8FD5D6', 5);  // вода — светлая бирюза
      mk(0.62, 0.50, '#B7E7E3', 6);   // светлая середина
    });
    if (axis.length > 1) {
      addRibbon(axis, riverW + 7.5, 0.38, '#E8F6F3', 2);       // светлая отмель/кромка
      addRibbon(axis, riverW, 0.46, '#84D0D4', 3);             // вода — светлая бирюза
      addRibbon(axis, riverW * 0.5, 0.52, '#B4E6E2', 4);       // светлая середина
      // тонкое обрамление берегов
      [riverW / 2 + 1.0, -(riverW / 2 + 1.0)].forEach((off) => addRibbon(offsetLine(axis, off), 1.15, 0.60, '#6BAFBF', 5, false));
      // набережные пешеходные дорожки с тонкой каймой (оба берега)
      [riverW / 2 + 5.6, -(riverW / 2 + 5.6)].forEach((off) => {
        const line = offsetLine(axis, off);
        addRibbon(line, 3.8, 0.64, '#C6D8DE', 5, false);
        addRibbon(line, 2.4, 0.67, '#FBF8EF', 6, false);
      });
    }
    (embankments || []).forEach((em) => { /* линии набережных уже в дорогах; доп. подсветка не нужна */ });

    /* ---------- 2 моста ---------- */
    bridges.forEach((br) => {
      const pts = br.points || [];
      if (pts.length < 2) return;
      const w = br.deckWidth || (br.kind === 'foot' || br.kind === 'footbridge' ? 5.5 : 12);
      const yDeck = br.kind === 'foot' || br.kind === 'footbridge' ? 1.5 : 2.0;
      const deck = ribbonGeometry(pts, w, yDeck);
      if (deck) {
        const m = new THREE.Mesh(track(deck), track(new THREE.MeshStandardMaterial({ color: '#FCFAF5', roughness: 0.85, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -10, polygonOffsetUnits: -10 })));
        m.castShadow = true; m.receiveShadow = true; world.add(m);
      }
      // бортики/перила и лёгкая тень-подложка
      const sh = ribbonGeometry(pts, w + 5, 0.9);
      if (sh) world.add(new THREE.Mesh(track(sh), track(new THREE.MeshBasicMaterial({ color: '#27456e', transparent: true, opacity: 0.14, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -9, polygonOffsetUnits: -9 }))));
      [w / 2 - 0.4, -(w / 2 - 0.4)].forEach((off) => {
        const rail = offsetLine(pts, off);
        const rg = ribbonGeometry(rail, 0.9, yDeck + 0.55);
        if (rg) { const rm = new THREE.Mesh(track(rg), track(new THREE.MeshStandardMaterial({ color: '#EEF2F7', roughness: 0.8, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -11, polygonOffsetUnits: -11 }))); rm.castShadow = true; world.add(rm); }
      });
      // опоры у берегов
      [0, pts.length - 1].forEach((idx) => {
        const p = pts[idx];
        const pier = new THREE.Mesh(track(new THREE.BoxGeometry(w * 0.8, yDeck, 2.2)), track(new THREE.MeshStandardMaterial({ color: '#DDE5EF', roughness: 0.9 })));
        pier.position.set(p[0], yDeck / 2, p[1]); pier.rotation.y = Math.atan2(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]);
        pier.castShadow = true; world.add(pier);
      });
    });
  }

  /* ---------- корпуса кампуса: архитектурные миниатюры ---------- */
  const buildingsData = (site.buildings || []).filter((b) => !b.archive).map((b) => {
    const parts = [];
    if (Array.isArray(b.parts) && b.parts.length) b.parts.forEach((p) => { if (p && p.outer && p.outer.length >= 3) parts.push({ outer: p.outer, holes: p.holes || [] }); });
    else if (b.outer && b.outer.length >= 3) parts.push({ outer: b.outer, holes: b.holes || [] });
    else if (b.center) {
      const hw = (b.w || 14) / 2, hd = (b.d || 10) / 2, [cx, cy] = b.center;
      parts.push({ outer: [[cx - hw, cy - hd], [cx + hw, cy - hd], [cx + hw, cy + hd], [cx - hw, cy + hd]], holes: [] });
    }
    return { ...b, _parts: parts };
  }).filter((b) => b._parts.length);

  const buildings = [];
  const pickables = [];

  function addMesh(group, geo, mat, key, pick = true) {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.userData.key = key;
    group.add(mesh);
    if (pick) pickables.push(mesh);
    return mesh;
  }
  function rectPart(cx, cz, w, d, yaw) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    return { outer: [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([px, pz]) => [cx + px * c - pz * s, cz + px * s + pz * c]), holes: [] };
  }
  /** Ступенчатая «скатная» кровля: несколько уменьшенных ярусов. */
  function tieredRoof(group, parts, baseY, tiers, matName, key, pick = true) {
    const bb = bboxOfParts(parts);
    const cx = (bb.x0 + bb.x1) / 2, cz = (bb.y0 + bb.y1) / 2;
    let y = baseY;
    tiers.forEach((t, i) => {
      const scaled = parts.map((p) => ({ outer: scalePoly(p.outer, cx, cz, t.scale), holes: (p.holes || []).map((h) => scalePoly(h, cx, cz, t.scale)) }));
      const h = t.h;
      const wg = wallsGeometry(scaled, y, y + h, 0);
      addMesh(group, track(wg), mats[matName], key, pick);
      y += h;
      if (i < tiers.length - 1) {
        const rg = roofGeometry(scaled, y + 0.01);
        if (rg) addMesh(group, track(rg), mats[matName], key, pick);
      }
    });
    const top = roofGeometry(parts.map((p) => ({ outer: scalePoly(p.outer, cx, cz, tiers[tiers.length - 1].scale), holes: (p.holes || []).map((h) => scalePoly(h, cx, cz, tiers[tiers.length - 1].scale)) })), y + 0.02);
    if (top) addMesh(group, track(top), mats[matName], key, pick);
    return y;
  }
  /** Пояс из медных ламелей по контуру (выступающий сверху). */
  function lamellaBand(group, parts, y, h, key) {
    const outer = parts.map((p) => ({ outer: offsetRing(p.outer, 0.55), holes: (p.holes || []).map((hh) => offsetRing(hh, -0.55)) }));
    const wg = wallsGeometry(outer, y, y + h, 0);
    addMesh(group, track(wg), mats.copper, key, true);
    const rg = parapetGeometry(parts.map((p) => ({ outer: offsetRing(p.outer, 0.55), holes: [] })), y + h, y + h + 0.25, 0.3);
    addMesh(group, track(rg), matStone, key, true);
  }

  buildingsData.forEach((b) => {
    const key = b.key || `atlas:${b.atlasId}`;
    const group = new THREE.Group();
    world.add(group);
    const bb = bboxOfParts(b._parts);
    const cx = (bb.x0 + bb.x1) / 2, cz = (bb.y0 + bb.y1) / 2;
    const wid = Math.max(bb.x1 - bb.x0, bb.y1 - bb.y0);
    const r = rng(((b.atlasId || 1) * 2654435761) >>> 0);
    const id = b.atlasId;
    const parts = b._parts;
    let topY = 0;
    let labelY = 12;
    const cornice = (y, out = 0.45, h = 0.8) => addMesh(group, track(parapetGeometry(parts, y, y + h, out)), matStone, key, true);

    const simple = ({ floors, mat, roof = 'gravel', roofOut = 0.45, tier = null, roofMat = 'zinc', band = null, glassTop = 0, labelH = null }) => {
      const Hh = floors * FLOOR_H;
      addMesh(group, track(wallsGeometry(parts, 0, Hh, 0)), mats[mat], key);
      cornice(Hh, roofOut, 0.75);
      let y = Hh;
      if (tier) {
        y = tieredRoof(group, parts, Hh, tier, roofMat, key);
      } else {
        const rg = roofGeometry(parts, Hh + 0.03);
        if (rg) addMesh(group, track(rg), mats[roof], key);
        y = Hh + 0.78;
      }
      if (glassTop > 0) {
        // стеклянная надстройка (отдельный объём)
        const sc = parts.map((p) => ({ outer: scalePoly(p.outer, cx, cz, 0.58), holes: (p.holes || []).map((h) => scalePoly(h, cx, cz, 0.58)) }));
        const gH = glassTop;
        addMesh(group, track(wallsGeometry(sc, y, y + gH, 0)), mats.glass, key);
        const pg = parapetGeometry(sc, y + gH, y + gH + 0.5, 0.35); addMesh(group, track(pg), matStone, key);
        const rg = roofGeometry(sc, y + gH + 0.52); if (rg) addMesh(group, track(rg), mats.zinc, key);
        y += gH + 0.6;
      }
      if (band) lamellaBand(group, parts, y - (band.atTop ? 0.05 : 0), band.h, key);
      topY = y;
      labelY = labelH || topY + 2;
    };

    if (id === 15) {
      /* Слободской дворец: 3 этажа, портик с колоннами и фронтоном, скатная зелёная кровля */
      const Hh = 3 * FLOOR_H + 0.6;
      addMesh(group, track(wallsGeometry(parts, 0, Hh, 0)), mats.palace, key);
      cornice(Hh, 0.55, 0.9);
      topY = tieredRoof(group, parts, Hh + 0.9, [{ scale: 0.95, h: 1.3 }, { scale: 0.82, h: 1.3 }, { scale: 0.62, h: 1.2 }], 'verdigris', key);
      labelY = topY + 2;
      // портик у фасада около (−44,−15)
      const target = [-44, -15];
      let best = null;
      const ring = cleanRing(parts[0].outer);
      const ccw = ringArea(ring) > 0;
      for (let i = 0; i < ring.length; i++) {
        const p = ring[i], q = ring[(i + 1) % ring.length];
        const dx = q[0] - p[0], dz = q[1] - p[1], l2 = dx * dx + dz * dz || 1;
        const t = clamp(((target[0] - p[0]) * dx + (target[1] - p[1]) * dz) / l2, 0, 1);
        const px = p[0] + dx * t, pz = p[1] + dz * t;
        const d = Math.hypot(px - target[0], pz - target[1]);
        if (!best || d < best.d) best = { d, px, pz, dx, dz, len: Math.sqrt(l2) };
      }
      if (best) {
        const tx = best.dx / best.len, tz = best.dz / best.len;
        let nx = tz, nz = -tx; if (!ccw) { nx = -nx; nz = -nz; } // внешняя нормаль
        const yaw = Math.atan2(-nz, nx); // локальная +X → наружу
        const pg = new THREE.Group();
        pg.position.set(best.px, 0, best.pz);
        pg.rotation.y = yaw;
        const wP = 15, depth = 5.2;
        // подиум и ступени
        const podium = new THREE.Mesh(track(new THREE.BoxGeometry(depth, 1.6, wP)), matStone); podium.position.set(depth / 2 - 0.8, 0.8, 0); podium.castShadow = true; podium.receiveShadow = true; pg.add(podium);
        for (let s = 0; s < 4; s++) {
          const st = new THREE.Mesh(track(new THREE.BoxGeometry(0.95, 0.4, wP + 1.6 - s * 0.2)), matStone);
          st.position.set(depth - 0.35 + s * 0.95, 1.4 - s * 0.4, 0); st.castShadow = true; st.receiveShadow = true; pg.add(st);
        }
        // 6 колонн
        const colGeo = track(new THREE.CylinderGeometry(0.62, 0.72, 9.2, 12));
        for (let i = 0; i < 6; i++) {
          const z = -wP / 2 + 1.4 + i * ((wP - 2.8) / 5);
          const col = new THREE.Mesh(colGeo, matStone);
          col.position.set(depth - 1.1, 1.6 + 4.6, z); col.castShadow = true; col.receiveShadow = true; pg.add(col);
          const cap = new THREE.Mesh(track(new THREE.BoxGeometry(1.5, 0.5, 1.5)), matStone); cap.position.set(depth - 1.1, 11.2, z); cap.castShadow = true; pg.add(cap);
          const base = new THREE.Mesh(track(new THREE.BoxGeometry(1.6, 0.5, 1.6)), matStone); base.position.set(depth - 1.1, 1.85, z); pg.add(base);
        }
        // антаблемент и фронтон
        const ent = new THREE.Mesh(track(new THREE.BoxGeometry(depth + 0.4, 1.5, wP + 0.6)), matStone); ent.position.set(depth / 2 - 0.6, 12.2, 0); ent.castShadow = true; ent.receiveShadow = true; pg.add(ent);
        const pedShape = new THREE.Shape();
        pedShape.moveTo(-(wP + 0.6) / 2, 0); pedShape.lineTo((wP + 0.6) / 2, 0); pedShape.lineTo(0, 2.6); pedShape.closePath();
        const pedGeo = track(new THREE.ExtrudeGeometry(pedShape, { depth: depth * 0.6, bevelEnabled: false }));
        pedGeo.rotateY(Math.PI / 2);
        const ped = new THREE.Mesh(pedGeo, matStone); ped.position.set(depth / 2 - 0.4 + depth * 0.3, 12.95, 0); ped.rotation.y = 0; ped.castShadow = true; pg.add(ped);
        // фронтон ориентирован вдоль оси Z (ширина) — повернём плоскость
        ped.rotation.y = -Math.PI / 2; ped.position.set(depth - 0.2 - depth * 0.3, 12.95, 0);
        group.add(pg);
        pickables.push(podium, ent);
        podium.userData.key = key; ent.userData.key = key;
      }
    } else if (id === 19) {
      /* Высотка: 1–8 широко, 9–12 — 74% ширины (террасы), 13 — техуровень; три карниза; портик с 6 колоннами и 6 статуями */
      const lowH = 8 * FLOOR_H;           // 28 м
      addMesh(group, track(wallsGeometry(parts, 0, lowH, 0)), mats.tower, key);
      cornice(5 * FLOOR_H, 0.35, 0.6);    // карниз на высоте крыльев (17.5 м)
      cornice(lowH, 0.55, 0.85);          // карниз над 8-м
      addMesh(group, track(roofGeometry(parts, lowH + 0.03)), mats.gravel, key); // террасы
      const up = parts.map((p) => ({ outer: scalePoly(p.outer, cx, cz, 0.74), holes: [] }));
      const upH = 4 * FLOOR_H;            // 14 м → 42
      const upTop = lowH + 0.85 + upH;
      addMesh(group, track(wallsGeometry(up, lowH + 0.85, upTop, 0)), mats.tower, key);
      cornice(upTop, 0.65, 0.9);          // каменный пояс над 12-м
      addMesh(group, track(roofGeometry(up, upTop + 0.03)), mats.zinc, key);
      // 13-й технический уровень (не ряд окон) + фонарь
      const tech = parts.map((p) => ({ outer: scalePoly(p.outer, cx, cz, 0.52), holes: [] }));
      const techY = upTop + 0.9;
      addMesh(group, track(wallsGeometry(tech, techY, techY + 3.2, 0)), matStone, key);
      addMesh(group, track(parapetGeometry(tech, techY + 3.2, techY + 3.7, 0.4)), matStone, key);
      addMesh(group, track(roofGeometry(tech, techY + 3.72)), mats.zinc, key);
      const lantern = parts.map((p) => ({ outer: scalePoly(p.outer, cx, cz, 0.24), holes: [] }));
      addMesh(group, track(wallsGeometry(lantern, techY + 3.7, techY + 7.2, 0)), mats.zinc, key);
      addMesh(group, track(roofGeometry(lantern, techY + 7.25)), mats.zinc, key);
      topY = techY + 7.3;
      labelY = lowH + 0.85 + upH + 10;
      // портик: ребро (44,46)→(60,8), центр (52,27), нормаль наружу (0.927,0.375), глубина ~7 м
      {
        const cxp = 52, czp = 27;
        const tx = 0.388, tz = -0.922;           // вдоль ребра
        const nx = 0.927, nz = 0.375;            // наружу (на реку)
        const yaw = Math.atan2(-nz, nx);         // локальная +X → наружу
        const pg = new THREE.Group();
        pg.position.set(cxp, 0, czp);
        pg.rotation.y = yaw;
        const wP = 17.5, depth = 7.0;
        // подиум и широкая лестница
        const pod = new THREE.Mesh(track(new THREE.BoxGeometry(depth + 1.2, 2.6, wP)), matStone);
        pod.position.set(depth / 2 - 0.4, 1.3, 0); pod.castShadow = true; pod.receiveShadow = true; pg.add(pod);
        for (let s = 0; s < 6; s++) {
          const st = new THREE.Mesh(track(new THREE.BoxGeometry(1.05, 2.3 - s * 0.38, wP + 2.4 - s * 0.25)), matStone);
          st.position.set(depth + 0.4 + s * 1.0, (2.3 - s * 0.38) / 2, 0); st.castShadow = true; st.receiveShadow = true; pg.add(st);
        }
        // 6 колонн
        const colGeo = track(new THREE.CylinderGeometry(0.78, 0.9, 10.6, 14));
        const pedGeo2 = track(new THREE.BoxGeometry(1.7, 1.6, 1.7));
        const statGeo = track(new THREE.ConeGeometry(0.62, 2.7, 8));
        const headGeo = track(new THREE.SphereGeometry(0.42, 8, 6));
        for (let i = 0; i < 6; i++) {
          const z = -wP / 2 + 1.5 + i * ((wP - 3.0) / 5);
          const col = new THREE.Mesh(colGeo, matStone); col.position.set(depth - 1.2, 2.6 + 5.3, z); col.castShadow = true; col.receiveShadow = true; pg.add(col);
          const cap = new THREE.Mesh(track(new THREE.BoxGeometry(1.9, 0.55, 1.9)), matStone); cap.position.set(depth - 1.2, 13.4, z); cap.castShadow = true; pg.add(cap);
          const base = new THREE.Mesh(track(new THREE.BoxGeometry(2.0, 0.55, 2.0)), matStone); base.position.set(depth - 1.2, 2.85, z); pg.add(base);
        }
        // антаблемент
        const ent = new THREE.Mesh(track(new THREE.BoxGeometry(depth + 0.6, 1.7, wP + 0.8)), matStone);
        ent.position.set(depth / 2 - 0.7, 14.5, 0); ent.castShadow = true; ent.receiveShadow = true; pg.add(ent);
        // 6 бронзовых скульптур на красноватых цоколях (на антаблементе)
        for (let i = 0; i < 6; i++) {
          const z = -wP / 2 + 1.5 + i * ((wP - 3.0) / 5);
          const ped = new THREE.Mesh(pedGeo2, mats.brick); ped.position.set(depth - 1.2, 16.2, z); ped.castShadow = true; pg.add(ped);
          const fig = new THREE.Mesh(statGeo, matBronze); fig.position.set(depth - 1.2, 18.4, z); fig.castShadow = true; pg.add(fig);
          const head = new THREE.Mesh(headGeo, matBronze); head.position.set(depth - 1.2, 20.0, z); head.castShadow = true; pg.add(head);
        }
        group.add(pg);
        pod.userData.key = key; ent.userData.key = key; pickables.push(pod, ent);
      }
    } else if (id === 20) {
      /* УЛК: низ 3 этажа (контур w28450053); выше — длинная плоская пластина ВДОЛЬ оси (358,−554)→(525,−710),
         ширина ~17 м; две трапециевидные лестничные башни на северо-западе (примыкают к пластине),
         белая торцовая стена на опорах со стороны Госпитального моста, низкий полукруглый зал на юго-востоке */
      const lowH = 3 * FLOOR_H; // 10.5 м
      addMesh(group, track(wallsGeometry(parts, 0, lowH, 0)), mats.ulk, key);
      cornice(lowH, 0.5, 0.8);
      addMesh(group, track(roofGeometry(parts, lowH + 0.03)), mats.gravel, key);
      // ось пластины: A=(358,−554) → B=(525,−710); локальная +X = u (+0.731,−0.682), +Z = n (+0.683,+0.731, к реке)
      const A = [358, -554], B = [525, -710];
      const dx = B[0] - A[0], dz = B[1] - A[1];
      const L = Math.hypot(dx, dz);
      const ux = dx / L, uz = dz / L;
      const nx = -uz, nz = ux;
      const yawP = Math.atan2(-uz, ux);
      const LW = (t, s) => [A[0] + ux * t * L + nx * s, A[1] + uz * t * L + nz * s];
      const lpoly = (pts) => ({ outer: pts.map(([t, s]) => LW(t, s)), holes: [] });
      const half = 8.5;                         // ширина пластины ~17 м
      const plateT0 = 0.012, plateT1 = 0.985;
      const platePart = lpoly([[plateT0, -half], [plateT1, -half], [plateT1, half], [plateT0, half]]);
      const plateY0 = lowH + 0.8, plateH = 9 * FLOOR_H; // 31.5 → верх 42.8
      addMesh(group, track(wallsGeometry([platePart], plateY0, plateY0 + plateH, 0)), mats.ulk, key);
      addMesh(group, track(parapetGeometry([platePart], plateY0 + plateH, plateY0 + plateH + 0.8, 0.4)), matStone, key);
      addMesh(group, track(roofGeometry([platePart], plateY0 + plateH + 0.83)), mats.zinc, key);
      lamellaBand(group, [platePart], plateY0 + plateH - 2.2, 1.5, key);
      topY = plateY0 + plateH + 0.9;
      labelY = topY + 2;
      // две трапециевидные лестничные башни на северо-западе: примыкают к пластине в точках наружного контура (392,−588) и (464,−655)
      const tc1 = ((392 - A[0]) * ux + (-588 - A[1]) * uz) / L;   // ≈0.21
      const tc2 = ((464 - A[0]) * ux + (-655 - A[1]) * uz) / L;   // ≈0.64
      [{ tc: tc1, wIn: 12.5, wOut: 8.6, depth: 9.2 }, { tc: tc2, wIn: 12.0, wOut: 8.0, depth: 8.8 }].forEach(({ tc, wIn, wOut, depth }) => {
        const t0 = tc - wIn / (2 * L), t1 = tc + wIn / (2 * L);
        const t0o = tc - wOut / (2 * L), t1o = tc + wOut / (2 * L);
        const sIn = -half - 0.05, sOut = -half - depth;
        const trap = lpoly([[t0, sIn], [t1, sIn], [t1o, sOut], [t0o, sOut]]);
        const tTop = plateY0 + plateH + 2.4;
        addMesh(group, track(wallsGeometry([trap], 0, tTop, 0)), mats.ulk, key);
        addMesh(group, track(parapetGeometry([trap], tTop, tTop + 0.7, 0.35)), matStone, key);
        addMesh(group, track(roofGeometry([trap], tTop + 0.73)), mats.zinc, key);
      });
      // белая торцовая стена на опорах со стороны Госпитального моста (юго-западный конец)
      {
        const tW = plateT0 - 0.6 / L;
        const wallPart = lpoly([[tW - 0.45 / L, -half - 0.6], [tW + 0.45 / L, -half - 0.6], [tW + 0.45 / L, half + 0.6], [tW - 0.45 / L, half + 0.6]]);
        addMesh(group, track(wallsGeometry([wallPart], plateY0, plateY0 + plateH + 1.6, 0)), matStone, key);
        [-half + 2.4, half - 2.4].forEach((s) => {
          const col = lpoly([[tW - 0.85 / L, s - 1.0], [tW + 0.85 / L, s - 1.0], [tW + 0.85 / L, s + 1.0], [tW - 0.85 / L, s + 1.0]]);
          addMesh(group, track(wallsGeometry([col], 0, plateY0, 0)), matStone, key);
        });
      }
      // низкий полукруглый зрительный зал на юго-востоке (на краю подиума, сторона +n)
      {
        const hallR = 9.2, hallH = 7.4;
        const [hx, hz] = LW(0.46, 38.6);
        const hall = new THREE.Mesh(track(new THREE.CylinderGeometry(hallR, hallR, hallH, 26, 1, false, 0, Math.PI)), mats.glass);
        hall.position.set(hx, hallH / 2, hz); hall.rotation.y = yawP - Math.PI / 2;
        hall.castShadow = true; hall.receiveShadow = true; hall.userData.key = key; group.add(hall); pickables.push(hall);
      }
    } else if (id === 21) {
      simple({ floors: 5, mat: 'arcade', roofOut: 0.5, tier: [{ scale: 0.955, h: 1.5 }], roofMat: 'zinc', roof: 'gravel' });
    } else if (id === 22) {
      simple({ floors: 6, mat: 'arcade', roofOut: 0.5, tier: [{ scale: 0.96, h: 1.5 }], roofMat: 'zinc', roof: 'gravel' });
    } else if (id === 17) {
      /* Дом физики · Клубный корпус (стр. 2) — часть ГУК: отдельный объём не рисуем,
         при выборе показываем плоской голубой подсветкой участка кровли и совместной подписью. */
    } else if (id === 3 || id === 4) {
      simple({ floors: 3, mat: 'brick', roofOut: 0.4, roof: 'zinc' });
    } else if (id === 2) {
      simple({ floors: 4, mat: 'brick', roofOut: 0.4, roof: 'zinc' });
    } else if (id === 5) {
      simple({ floors: 3, mat: 'brick', roofOut: 0.4, roof: 'zinc' });
      // фонарь на кровле
      const lsc = parts.map((p) => ({ outer: scalePoly(p.outer, cx, cz, 0.5), holes: [] }));
      addMesh(group, track(wallsGeometry(lsc, 11.2, 14.0, 0)), mats.glass, key);
      addMesh(group, track(roofGeometry(lsc, 14.05)), mats.zinc, key);
      topY = 14.1; labelY = 16;
    } else if (id === 8) {
      simple({ floors: 5, mat: 'palace', roofOut: 0.5, tier: [{ scale: 0.94, h: 1.4 }], roofMat: 'zinc', roof: 'gravel' });
    } else if (id === 13) {
      simple({ floors: 2, mat: 'brick', roofOut: 0.35, roof: 'gravel' });
    } else if (id === 14) {
      simple({ floors: 2, mat: 'arcade', roofOut: 0.35, roof: 'gravel' });
    } else if (id === 12) {
      simple({ floors: 6, mat: 'tower', roofOut: 0.5, roof: 'gravel', glassTop: 5.6 });
    } else if (id === 7) {
      simple({ floors: 8, mat: 'arcade', roofOut: 0.5, roof: 'gravel', glassTop: 6.4, band: { atTop: false, h: 2.0 } });
    } else if (id === 18) {
      simple({ floors: 3, mat: 'arcade', roofOut: 0.45, roof: 'gravel' });
    } else if (id === 45) {
      simple({ floors: 5, mat: 'glass', roofOut: 0.5, roof: 'zinc', glassTop: 5.2, band: { atTop: false, h: 2.2 } });
    } else if (id === 47) {
      simple({ floors: 5, mat: 'tower', roofOut: 0.5, roof: 'zinc', glassTop: 6.0, band: { atTop: false, h: 2.4 } });
    } else if (id === 38) {
      simple({ floors: 4, mat: 'arcade', roofOut: 0.45, roof: 'gravel', band: { atTop: true, h: 2.4 } });
    } else if (id === 39) {
      simple({ floors: 5, mat: 'glass', roofOut: 0.5, roof: 'zinc', glassTop: 4.8, band: { atTop: false, h: 2.0 } });
    } else if (id === 37) {
      simple({ floors: 2, mat: 'brick', roofOut: 0.45, tier: [{ scale: 0.93, h: 1.5 }, { scale: 0.78, h: 1.3 }], roofMat: 'verdigris', roof: 'verdigris' });
    } else if (id === 28) {
      simple({ floors: 4, mat: 'glass', roofOut: 0.45, roof: 'zinc', band: { atTop: false, h: 2.0 } });
    } else if (id === 29) {
      simple({ floors: 5, mat: 'arcade', roofOut: 0.45, roof: 'gravel', glassTop: 4.4, band: { atTop: false, h: 1.8 } });
    } else if (id === 11) {
      simple({ floors: 5, mat: 'palace', roofOut: 0.45, roof: 'zinc' });
    } else if (id === 10) {
      simple({ floors: 3, mat: 'arcade', roofOut: 0.4, roof: 'gravel' });
    } else {
      simple({ floors: Math.max(2, Math.round((b.height || 14) / FLOOR_H)), mat: 'arcade', roofOut: 0.4, roof: 'gravel' });
    }

    // Клубный корпус: высота ориентира над Северным крылом (адресная точка на кровле wing)
    if (id === 17) { topY = 0; labelY = 21.1; }
    // лёгкая контактная тень-подложка под зданием (мягкое пятно)
    if (id !== 17) {
      const pad = parts.map((p) => ({ outer: offsetRing(p.outer, 2.2), holes: [] }));
      const g = roofGeometry(pad, 0.92);
      if (g) {
        // мягкая контактная подложка над слоями земли/дорог (без z-fighting)
        const m = new THREE.Mesh(track(g), track(new THREE.MeshBasicMaterial({ color: 0x27456e, transparent: true, opacity: 0.14, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -10, polygonOffsetUnits: -10 })));
        m.renderOrder = 0;
        world.add(m);
      }
    }

    const anchorXZ = id === 17 ? CLUB_ANCHOR_XZ.slice() : interiorPointXZ(parts);
    buildings.push({
      key, atlasId: id, meta: b, group, parts,
      bb, x: cx, z: cz, height: topY, labelY: labelY || topY + 2,
      anchorXZ,
      anchor: new THREE.Vector3(anchorXZ[0], labelY || topY + 2, anchorXZ[1]),
    });
  });
  const byKey = new Map(buildings.map((b) => [b.key, b]));
  const groupMeta = (site.groups || []).find((g) => g.key === 'guk') || null;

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
    const nearBridge = (x, z, r) => bridgePts.some((p) => Math.hypot(x - p[0], z - p[1]) < r);
    const waterBlocked = (x, z) => waterPolygons.some((poly) => poly && poly.length >= 3 && inPoly(x, z, poly));
    const okGround = (x, z, minRiver) => clearOfBuildings(x, z) && !waterBlocked(x, z) && riverDist(x, z) > (minRiver != null ? minRiver : riverW / 2 + 8) && roadDist(x, z) > 6.5;
    const list = trees.map((t) => ({ x: t.x, z: t.z, r: t.r || 4.6, tone: t.tone }));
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
      const trunkMat = track(new THREE.MeshStandardMaterial({ color: 0x9B8872, roughness: 0.95 }));
      const crownGeo = track(new THREE.IcosahedronGeometry(1, 1));
      const crownMat = track(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0, flatShading: true }));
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

  /* ---------- центральный кластер: белый мембранный купол над амфитеатром (центр ≈ (−211,−95), R ≈ 28 м) ---------- */
  {
    const dx = -211, dz = -95, R = 28, baseY = 2.6, rise = 15.5;
    const domeMat = track(new THREE.MeshStandardMaterial({ color: 0xFFFFFF, transparent: true, opacity: 0.66, roughness: 0.16, metalness: 0.0, emissive: 0x9fbfe6, emissiveIntensity: 0.22, side: THREE.DoubleSide, depthWrite: false }));
    const dome = new THREE.Mesh(track(new THREE.SphereGeometry(R, 44, 20, 0, Math.PI * 2, 0, Math.PI / 2)), domeMat);
    dome.scale.y = rise / R;
    dome.position.set(dx, baseY, dz);
    dome.renderOrder = 2;
    world.add(dome);
    // радиальные рёбра + кольца (чуть темнее мембраны, рисуются поверх купола)
    const ribMat = track(new THREE.MeshBasicMaterial({ color: 0x6F92BE, transparent: true, opacity: 0.92, depthWrite: false }));
    const ribGeo = track(new THREE.CylinderGeometry(1, 1, 1, 5));
    const apex = new THREE.Vector3(dx, baseY + rise, dz);
    for (let k = 0; k < 20; k++) {
      const a = (k / 20) * Math.PI * 2;
      const rim = new THREE.Vector3(dx + Math.cos(a) * (R + 0.12), baseY, dz + Math.sin(a) * (R + 0.12));
      const mid = new THREE.Vector3(dx + Math.cos(a) * R * 0.72, baseY + rise * Math.sqrt(1 - 0.72 * 0.72) + 0.05, dz + Math.sin(a) * R * 0.72);
      [[apex, mid], [mid, rim]].forEach(([p0, p1]) => {
        const len = p0.distanceTo(p1);
        const rib = new THREE.Mesh(ribGeo, ribMat);
        rib.scale.set(0.22, len, 0.22);
        rib.position.copy(p0).add(p1).multiplyScalar(0.5);
        rib.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), p1.clone().sub(p0).normalize());
        rib.renderOrder = 3;
        world.add(rib);
      });
    }
    [0.5, 0.8].forEach((f) => {
      const ring = new THREE.Mesh(track(new THREE.TorusGeometry(R * f, 0.24, 6, 44)), ribMat);
      ring.rotation.x = Math.PI / 2; ring.position.set(dx, baseY + rise * Math.sqrt(1 - f * f), dz);
      ring.renderOrder = 3;
      world.add(ring);
    });
    const baseRing = new THREE.Mesh(track(new THREE.TorusGeometry(R, 0.34, 6, 48)), track(new THREE.MeshStandardMaterial({ color: 0xF2F7FD, roughness: 0.5, metalness: 0.1 })));
    baseRing.rotation.x = Math.PI / 2; baseRing.position.set(dx, baseY, dz); baseRing.castShadow = true; world.add(baseRing);
    // амфитеатр под куполом (низкие кольца) + дерево
    [[17, 1.6], [11, 2.6], [5.5, 3.4]].forEach(([rr, hh]) => {
      const st = new THREE.Mesh(track(new THREE.CylinderGeometry(rr, rr + 0.6, 1.0, 28)), matStone);
      st.position.set(dx, hh - 0.5, dz); st.receiveShadow = true; st.castShadow = true; world.add(st);
    });
    {
      const trunk = new THREE.Mesh(track(new THREE.CylinderGeometry(0.7, 0.9, 5, 7)), track(new THREE.MeshStandardMaterial({ color: 0x9B8872, roughness: 0.95 })));
      trunk.position.set(dx, 4.2 + 2.5, dz); world.add(trunk);
      const cMat = track(new THREE.MeshStandardMaterial({ color: 0x6FAE7E, roughness: 0.95, flatShading: true }));
      const cGeo = track(new THREE.IcosahedronGeometry(4.6, 1));
      [[0, 11.6, 0, 1], [3.1, 10.6, 1.6, 0.62], [-2.8, 10.7, -1.9, 0.6]].forEach(([ox, oy, oz, sc]) => {
        const c = new THREE.Mesh(cGeo, cMat); c.position.set(dx + ox, oy, dz + oz); c.scale.setScalar(sc); c.castShadow = true; world.add(c);
      });
    }
  }

  /* ---------- контекстные кварталы OSM: почти белые, разные высоты ---------- */
  {
    const wallCols = ['#F6F7FA', '#F1F3F7', '#F8F8F6', '#F3F5F9', '#F7F6F3', '#EEF1F6'];
    const wallGeoms = [];
    const roofGeoms = [];
    const r = rng(4242);
    (osm.buildings || []).forEach((b, idx) => {
      const poly = (b.poly || b.outer || []).map((p) => [p[0], p[1]]);
      if (poly.length < 3) return;
      const levels = b.levels || 0;
      const h = clamp(b.height || (levels ? levels * 3.1 : 8 + r() * 7.5), 5, 30);
      const part = { outer: poly, holes: b.holes || [] };
      try {
        const wg = wallsGeometry([part], 0, h, 0);
        wg.userData._col = rgbOf(wallCols[idx % wallCols.length]);
        wallGeoms.push(wg);
        const rg = roofGeometry([part], h + 0.02);
        if (rg) { rg.userData._col = rgbOf('#FCFCFA'); roofGeoms.push(rg); }
      } catch (e) { /* noop */ }
    });
    if (wallGeoms.length) {
      const wm = new THREE.Mesh(track(mergeColored(wallGeoms)), track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, side: THREE.DoubleSide })));
      wm.castShadow = true; wm.receiveShadow = true; world.add(wm);
      const rm = new THREE.Mesh(track(mergeColored(roofGeoms)), track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, side: THREE.DoubleSide })));
      rm.receiveShadow = true; world.add(rm);
    }
  }

  /* ---------- выделение: только мягкая подложка под корпусом + подсветка метки (без синих боксов/контуров) ---------- */
  let selectedKey = null;
  let selGroup = null;
  function clearSel() {
    if (selGroup) { world.remove(selGroup); selGroup.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); selGroup = null; }
  }
  function setSelected(key) {
    selectedKey = key && byKey.has(key) ? key : null;
    clearSel();
    const rec = selectedKey ? byKey.get(selectedKey) : null;
    if (rec) {
      selGroup = new THREE.Group();
      if (rec.atlasId === 17) {
        // Дом физики · Клубный корпус: плоская голубая подсветка прямо на существующей кровле
        // (четырёхугольник участка общей кровли; второй объём не строим). Якорь ≈ 24, −95.
        const pg = roofGeometry([{ outer: CLUB_ROOF_QUAD, holes: [] }], CLUB_ROOF_Y);
        if (pg) {
          const mat = new THREE.MeshBasicMaterial({ color: 0x2f6bf2, transparent: true, opacity: 0.42, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -12, polygonOffsetUnits: -12 });
          const mesh = new THREE.Mesh(pg, mat);
          mesh.renderOrder = 3;
          mesh.userData.key = 'atlas:17';
          mesh.userData.clubRoof = true;
          selGroup.add(mesh);
        }
        world.add(selGroup);
        applyCamera(); render(); rebuildLabels(); updateLabels();
        return;
      }
      rec.parts.forEach((part) => {
        const ring = cleanRing(part.outer);
        const padP = { outer: offsetRing(ring, 3.4), holes: [] };
        const pg = roofGeometry([padP], 0.98);
        if (pg) selGroup.add(new THREE.Mesh(pg, new THREE.MeshBasicMaterial({ color: 0x2f6bf2, transparent: true, opacity: 0.22, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -12, polygonOffsetUnits: -12 })));
      });
      world.add(selGroup);
    }
    applyCamera(); render(); rebuildLabels(); updateLabels();
  }

  /* ---------- подписи с тонкими направляющими ---------- */
  // m — порядок меток на узком экране (телефон): только 0..3 (ГУК, Химлаб, Квантум Парк, ПИШ); остальные — на десктопе или при выборе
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
    { key: 'atlas:15', text: 'Слободской дворец', p: 0, whenGukPart: true },
    { key: 'atlas:19', text: 'Высотка', p: 0, whenGukPart: true },
    { key: 'atlas:21', text: 'Северное крыло', p: 0, whenGukPart: true },
    { key: 'atlas:22', text: 'Южное крыло', p: 0, whenGukPart: true },
    { key: 'atlas:17', text: 'Дом физики · Клубный корпус', p: 0, whenGukPart: true },
    { key: 'atlas:3', text: 'Э-1, стр. 19', p: 0, whenGukPart: true },
    { key: 'atlas:4', text: 'Э-1, стр. 20', p: 0, whenGukPart: true },
  ];
  let labelNodes = [];
  function anchorFor(def) {
    if (def.group) {
      // ГУК: якорь ВЫШЕ башни Высотки (над фонарём), чтобы метка не пряталась за объёмом
      const tower = byKey.get('atlas:19') || buildings[0];
      return new THREE.Vector3(tower.anchorXZ[0], Math.max(tower.labelY + 2, tower.height + 8), tower.anchorXZ[1]);
    }
    const rec = byKey.get(def.key);
    if (!rec) return null;
    return rec.anchor.clone();
  }
  function rebuildLabels() {
    labelsEl.innerHTML = '';
    labelNodes = [];
    const selRec = selectedKey ? byKey.get(selectedKey) : null;
    const selIsGukPart = selRec && selRec.meta.group === 'guk';
    LABELS.forEach((def) => {
      if (def.whenGukPart && !selIsGukPart) return;
      if (def.group && selIsGukPart) return;
      if (def.whenGukPart && def.key !== selectedKey) return;
      const rec = def.group ? null : byKey.get(def.key);
      if (!def.group && !rec) return;
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'c3d-lbl' + (def.main ? ' is-main' : '') + (def.key === selectedKey ? ' is-selected' : '');
      el.dataset.key = def.key;
      el.innerHTML = `<span class="c3d-lbl-pill">${def.text}</span><i class="c3d-lbl-line"></i><b class="c3d-lbl-dot"></b>`;
      el.addEventListener('click', (e) => { e.stopPropagation(); if (opts.onSelect) opts.onSelect(def.key, { fromLabel: true }); });
      labelsEl.appendChild(el);
      labelNodes.push({ def, el, anchor: anchorFor(def), w: 0, h: 0, line: 16 });
    });
  }
  const _v = new THREE.Vector3();
  const _ray = new THREE.Raycaster();
  const _rd = new THREE.Vector3();
  function projectAnchor(anchor) {
    _v.copy(anchor).project(camera);
    return { x: (_v.x * 0.5 + 0.5) * W, y: (1 - (_v.y * 0.5 + 0.5)) * H, z: _v.z };
  }
  function updateLabels() {
    if (!labelNodes.length) return;
    const nd = availNdc();
    const xl = (nd.xl * 0.5 + 0.5) * W + 8, xr = (nd.xr * 0.5 + 0.5) * W - 8;
    const yt = (1 - (nd.yt * 0.5 + 0.5)) * H + 6, yb = (1 - (nd.yb * 0.5 + 0.5)) * H - 8;
    const zoomK = view.refDist / Math.max(1, view.dist);
    const mobile = W < 760;
    const maxLabels = mobile ? 4 : 99;
    const placed = [];
    const placedDots = [];
    const cand = [];
    labelNodes.forEach((ln) => {
      const { def, anchor } = ln;
      if (!anchor) return;
      const isSel = def.key === selectedKey || (def.group && selectedKey && byKey.get(selectedKey) && byKey.get(selectedKey).meta.group === 'guk');
      const mobileOk = mobile ? (def.m != null && def.m <= 3) : (def.p === 1 || (def.p === 2 && zoomK > 1.22) || (def.p === 3 && zoomK > 1.75));
      let show = def.whenGukPart ? true : (isSel || mobileOk);
      if (!show) { ln.el.style.display = 'none'; return; }
      // окклюзия (кроме выбранной/главной)
      if (def.p > 0 && !isSel && !def.main) {
        _ray.set(camera.position, _rd.copy(anchor).sub(camera.position).normalize());
        _ray.far = camera.position.distanceTo(anchor) - 4;
        const hit = _ray.intersectObjects(pickables, false);
        if (hit.length && hit[0].object.userData.key !== def.key) { ln.el.style.display = 'none'; return; }
      }
      const pr = projectAnchor(anchor);
      if (pr.z > 1 || pr.z < -1) { ln.el.style.display = 'none'; return; }
      const inAvail = !(pr.x < xl - 20 || pr.x > xr + 20 || pr.y < yt - 10 || pr.y > yb + 10);
      const inCanvas = pr.x >= 0 && pr.x <= W && pr.y >= 0 && pr.y <= H;
      // на мобильном/любом экране выбранный корпус не прячем, пока якорь в пределах канваса
      if (!inAvail && !(isSel && inCanvas)) { ln.el.style.display = 'none'; return; }
      if (!ln.w) { ln.el.style.display = 'block'; ln.w = ln.el.offsetWidth || 60; ln.h = ln.el.offsetHeight || 24; }
      const mPrio = mobile ? (def.main ? -2 : (def.m != null ? def.m : 9)) : 0;
      cand.push({ ln, ax: pr.x, ay: pr.y, prio: (def.key === selectedKey ? -1 : (def.main ? 0 : def.p)) + mPrio * 0.001, isSel });
    });
    cand.sort((a, b) => a.prio - b.prio);
    const overlaps = (rc, arr) => arr.some((p) => !(rc.x1 < p.x0 || rc.x0 > p.x1 || rc.y1 < p.y0 || rc.y0 > p.y1));
    let shown = 0;
    cand.forEach((c) => {
      const { ln, ax, ay } = c;
      if (shown >= maxLabels && !c.isSel) { ln.el.style.display = 'none'; return; }
      const pw = ln.w, ph = ln.h; // весь блок (пилюля + линия + точка)
      const pillH = ph - ln.line - 4;
      const tries = [
        [ax - pw / 2, ay - ph - 2], [ax - pw / 2 + 22, ay - ph - 18], [ax - pw / 2 - 22, ay - ph - 18],
        [ax - pw - 6, ay - pillH / 2 - 6], [ax + 6, ay - pillH / 2 - 6], [ax - pw / 2, ay - ph - 36],
        [ax - pw / 2 - 34, ay - ph - 26], [ax - pw / 2 + 34, ay - ph - 26],
        [ax - pw / 2 + 54, ay - ph - 16], [ax - pw / 2 - 54, ay - ph - 16],
        [ax - pw / 2, ay - ph - 66], [ax - pw / 2, ay + 14],
        [ax + 18, ay - ph / 2], [ax - pw - 18, ay - ph / 2],
        [ax + 84, ay - pillH / 2 - 6], [ax - pw - 84, ay - pillH / 2 - 6],
      ];
      let pos = null;
      for (const [x, y] of tries) {
        const bx0 = x, by0 = y, bx1 = x + pw, by1 = y + ph;
        if (bx0 < xl || bx1 > xr || by0 < yt || by1 > yb) continue;
        const rc = { x0: bx0 - 3, y0: by0 - 3, x1: bx1 + 3, y1: by1 + 3 };
        if (overlaps(rc, placed) || overlaps(rc, placedDots)) continue;
        pos = [x, y]; placed.push(rc); break;
      }
      if (!pos) { if (c.isSel) { const x = clamp(ax - pw / 2, xl, xr - pw), y = clamp(ay - ph - 4, yt, yb - ph); pos = [x, y]; } else { ln.el.style.display = 'none'; return; } }
      ln.el.style.display = 'block';
      ln.el.style.left = `${Math.round(pos[0])}px`;
      ln.el.style.top = `${Math.round(pos[1])}px`;
      placedDots.push({ x0: ax - 8, y0: ay - 8, x1: ax + 8, y1: ay + 8 });
      shown++;
      const dot = ln.el.querySelector('.c3d-lbl-dot');
      const line = ln.el.querySelector('.c3d-lbl-line');
      // направляющая от низа пилюли к якорю (если якорь в пределах досягаемости)
      const px = clamp(ax - pos[0], 12, pw - 12);
      const dx = ax - (pos[0] + px), dy = ay - (pos[1] + ph - 4);
      const len = Math.hypot(dx, dy);
      if (len > 4 && len < (c.isSel ? 280 : 120)) {
        dot.style.display = 'block'; line.style.display = 'block';
        dot.style.left = `${Math.round(px + dx)}px`; dot.style.top = `${Math.round(ph - 4 + dy)}px`;
        line.style.left = `${Math.round(px)}px`; line.style.top = `${Math.round(pillH - 2)}px`;
        line.style.height = `${Math.max(2, Math.round(len - 4))}px`;
        line.style.transform = `rotate(${Math.atan2(dx, -dy) * 180 / Math.PI}deg)`;
        line.style.transformOrigin = 'top center';
      } else { dot.style.display = 'none'; line.style.display = 'none'; }
    });
  }

  /* ---------- камера: hero (ГУК крупно) / overview (весь кампус) / focus ---------- */
  const view = { target: new THREE.Vector3(30, 2, -5), az: 38, el: 38, dist: 1000, refDist: 1000, kind: 'hero' };
  const HERO = { x: -8, z: -25, width: 458 };
  const overviewBox = (() => {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    buildings.forEach((b) => { x0 = Math.min(x0, b.bb.x0); x1 = Math.max(x1, b.bb.x1); z0 = Math.min(z0, b.bb.y0); z1 = Math.max(z1, b.bb.y1); });
    return { x0: x0 - 26, x1: x1 + 26, z0: z0 - 26, z1: z1 + 30 };
  })();
  // реальные точки контуров для плотного обзора «весь кампус»
  const overviewPts = (() => {
    const pts = [];
    buildings.forEach((b) => {
      b.parts.forEach((part) => {
        const ring = cleanRing(part.outer);
        const step = Math.max(1, Math.floor(ring.length / 14));
        for (let i = 0; i < ring.length; i += step) {
          pts.push(new THREE.Vector3(ring[i][0], 0, ring[i][1]));
          pts.push(new THREE.Vector3(ring[i][0], Math.min(b.height, 46), ring[i][1]));
        }
      });
    });
    return pts;
  })();
  let anim = null, rafId = null, destroyed = false, userMoved = false;

  function availRect() {
    const l = insets.left || 0, r = insets.right || 0, t = insets.top || 0, b = insets.bottom || 0;
    return { x: l, y: t, w: Math.max(120, W - l - r), h: Math.max(120, H - t - b) };
  }
  function availNdc() {
    const l = insets.left || 0, r = insets.right || 0, t = insets.top || 0, b = insets.bottom || 0;
    return { xl: (l / W) * 2 - 1, xr: ((W - r) / W) * 2 - 1, yt: 1 - (t / H) * 2, yb: 1 - ((H - b) / H) * 2 };
  }
  function applyCamera() {
    const az = (view.az * Math.PI) / 180, el = (view.el * Math.PI) / 180, ce = Math.cos(el);
    camera.position.set(view.target.x + view.dist * ce * Math.sin(az), view.target.y + view.dist * Math.sin(el), view.target.z + view.dist * ce * Math.cos(az));
    camera.lookAt(view.target);
    const a = availRect();
    const Cx = a.x + a.w / 2, Cy = a.y + a.h / 2;
    camera.aspect = W / H;
    camera.setViewOffset(W, H, W / 2 - Cx, H / 2 - Cy, W, H);
    camera.updateProjectionMatrix();
  }
  /** Дистанция, при которой в свободной области видно widthMeters метров (на плоскости цели). */
  function distForWidth(widthMeters) {
    const a = availRect();
    // px/м = H / (2·dist·tan(vfov/2)) → ширина свободной области в метрах = a.w / (H / (2·dist·tan)) → dist = width * H / (2·tan * a.w)
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    return clamp((widthMeters * H) / (2 * tan * a.w), 80, 4200);
  }
  function heroCam() {
    const el = 38, az = 38;
    const dist = distForWidth(HERO.width);
    return { target: new THREE.Vector3(HERO.x, 2, HERO.z), az, el, dist };
  }
  function computeFitBox(box, azDeg, elDeg, pad = 0.94) {
    const pts = [];
    [[box.x0, box.z0], [box.x1, box.z0], [box.x1, box.z1], [box.x0, box.z1]].forEach(([x, z]) => { pts.push(new THREE.Vector3(x, 0, z)); pts.push(new THREE.Vector3(x, 22, z)); });
    const target = new THREE.Vector3((box.x0 + box.x1) / 2, 0, (box.z0 + box.z1) / 2);
    return fitPoints(pts, target, azDeg, elDeg, pad);
  }
  function computeFitPoints(pts, azDeg, elDeg, pad = 0.94) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    pts.forEach((p) => { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); });
    return fitPoints(pts, new THREE.Vector3((x0 + x1) / 2, 0, (z0 + z1) / 2), azDeg, elDeg, pad);
  }
  function fitPoints(pts, target, azDeg, elDeg, pad = 0.94) {
    const az = (azDeg * Math.PI) / 180, el = (elDeg * Math.PI) / 180;
    let dist = 900;
    const nd = availNdc(); const a = availRect();
    const tmp = new THREE.PerspectiveCamera(camera.fov, W / H, 12, 7000);
    const v = new THREE.Vector3();
    const Cx = a.x + a.w / 2, Cy = a.y + a.h / 2;
    for (let it = 0; it < 7; it++) {
      tmp.position.set(target.x + dist * Math.cos(el) * Math.sin(az), target.y + dist * Math.sin(el), target.z + dist * Math.cos(el) * Math.cos(az));
      tmp.lookAt(target);
      tmp.setViewOffset(W, H, W / 2 - Cx, H / 2 - Cy, W, H);
      tmp.updateProjectionMatrix(); tmp.updateMatrixWorld();
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const p of pts) { v.copy(p).project(tmp); x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); }
      const wN = (nd.xr - nd.xl) * pad, hN = (nd.yt - nd.yb) * pad;
      const need = Math.max((x1 - x0) / wN, (y1 - y0) / hN);
      const dxN = (x0 + x1) / 2 - (nd.xl + nd.xr) / 2, dyN = (y0 + y1) / 2 - (nd.yt + nd.yb) / 2;
      const halfH = Math.tan((camera.fov * Math.PI) / 360) * dist, halfW = halfH * (W / H);
      const fwd = new THREE.Vector3().subVectors(target, tmp.position).normalize();
      const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
      const up = new THREE.Vector3().crossVectors(right, fwd).normalize();
      target.addScaledVector(right, dxN * halfW * 0.94);
      target.addScaledVector(up, dyN * halfH * 0.94);
      dist = clamp(dist * Math.max(0.25, need), 40, 5200);
    }
    return { target, dist };
  }
  function animateView(to, dur, done) {
    if (anim) { cancelAnimationFrame(anim.raf); anim = null; }
    if (reduced() || !dur) {
      view.target.copy(to.target); view.dist = to.dist; view.az = to.az; view.el = to.el;
      applyCamera(); render(); updateLabels(); if (done) done();
      return;
    }
    const from = { target: view.target.clone(), dist: view.dist, az: view.az, el: view.el };
    const t0 = performance.now();
    anim = { raf: 0 };
    const step = (now) => {
      if (destroyed) return;
      const t = clamp((now - t0) / dur, 0, 1), e = easeInOut(t);
      view.target.lerpVectors(from.target, to.target, e);
      view.dist = lerp(from.dist, to.dist, e);
      view.az = lerp(from.az, to.az, e);
      view.el = lerp(from.el, to.el, e);
      applyCamera(); render(); updateLabels();
      if (t < 1) anim.raf = requestAnimationFrame(step); else { anim = null; if (done) done(); }
    };
    anim.raf = requestAnimationFrame(step);
  }
  function heroView({ instant = false } = {}) {
    userMoved = false; view.kind = 'hero';
    const h = heroCam();
    view.refDist = h.dist;
    animateView(h, instant || reduced() ? 0 : 560);
  }
  function overview({ instant = false } = {}) {
    userMoved = false; view.kind = 'overview';
    const az = 38, el = 40;
    const fit = computeFitPoints(overviewPts, az, el, 0.94);
    view.refDist = fit.dist;
    animateView({ ...fit, az, el }, instant || reduced() ? 0 : 560);
  }
  function focusBuilding(key, { instant = false } = {}) {
    const rec = byKey.get(key);
    if (!rec) return;
    userMoved = true; view.kind = 'focus';
    const el = clamp(view.el, 34, 56);
    const m = Math.max(rec.bb.x1 - rec.bb.x0, rec.bb.y1 - rec.bb.y0) * 0.85 + 30;
    const box = { x0: (rec.bb.x0 + rec.bb.x1) / 2 - m, x1: (rec.bb.x0 + rec.bb.x1) / 2 + m, z0: (rec.bb.y0 + rec.bb.y1) / 2 - m * 0.85, z1: (rec.bb.y0 + rec.bb.y1) / 2 + m * 0.85 };
    const fit = computeFitBox(box, view.az, el, 0.95);
    view.refDist = fit.dist;
    animateView({ ...fit, az: view.az, el }, instant || reduced() ? 0 : 560);
  }
  function zoomBy(f) {
    userMoved = true;
    animateView({ target: view.target.clone(), dist: clamp(view.dist / (f || 1), 70, 3800), az: view.az, el: view.el }, reduced() ? 0 : 200);
  }
  function orbitBy(dAz, dEl) {
    userMoved = true;
    animateView({ target: view.target.clone(), dist: view.dist, az: view.az + (dAz || 0), el: clamp(view.el + (dEl || 0), 20, 82) }, reduced() ? 0 : 200);
  }
  function setInsets(next) {
    if (!next) return;
    insets = { top: next.top || 0, right: next.right || 0, bottom: next.bottom || 0, left: next.left || 0 };
    if (!userMoved) {
      if (view.kind === 'overview') { const fit = computeFitPoints(overviewPts, 38, 40, 0.94); view.refDist = fit.dist; view.target.copy(fit.target); view.dist = fit.dist; view.az = 38; view.el = 40; }
      else if (view.kind === 'hero') { const h = heroCam(); view.refDist = h.dist; view.target.copy(h.target); view.dist = h.dist; }
    }
    applyCamera(); render(); updateLabels();
  }
  function resize() {
    W = Math.max(1, root.clientWidth); H = Math.max(1, root.clientHeight);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr); renderer.setSize(W, H, false);
    if (!userMoved) setInsets(insets); else { applyCamera(); render(); updateLabels(); }
  }

  function render() { if (!destroyed) renderer.render(scene, camera); }
  function requestRender() {
    if (rafId != null) return;
    rafId = requestAnimationFrame(() => { rafId = null; render(); updateLabels(); });
  }

  /* ---------- взаимодействие ---------- */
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
  function panPixels(dx, dy) {
    const perPx = (2 * Math.tan((camera.fov * Math.PI) / 360) * view.dist) / H;
    const az = (view.az * Math.PI) / 180;
    const rx = Math.cos(az), rz = -Math.sin(az), fx = -Math.sin(az), fz = -Math.cos(az);
    const k = perPx / Math.max(0.3, Math.sin((view.el * Math.PI) / 180));
    view.target.x -= dx * rx * perPx + dy * fx * k;
    view.target.z -= dx * rz * perPx + dy * fz * k;
  }
  function onDown(e) {
    if (renderer.domElement.setPointerCapture) renderer.domElement.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (anim) { cancelAnimationFrame(anim.raf); anim = null; }
    if (pointers.size === 1) drag = { mode: (e.button === 2 || e.shiftKey) ? 'pan' : 'orbit', x: e.clientX, y: e.clientY, tx: e.clientX, ty: e.clientY, moved: false };
    else if (pointers.size === 2) {
      const pts = [...pointers.values()]; const cx = (pts[0].x + pts[1].x) / 2, cz = (pts[0].y + pts[1].y) / 2;
      pinch = { d: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y), dist: view.dist, cx, cz };
      drag = { mode: 'pinch', moved: true, x: cx, y: cz, tx: cx, ty: cz };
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
      const pts = [...pointers.values()]; const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const cx = (pts[0].x + pts[1].x) / 2, cz = (pts[0].y + pts[1].y) / 2;
      if (pinch.d > 0) { view.dist = clamp(pinch.dist * (pinch.d / Math.max(10, d)), 70, 3800); panPixels(cx - pinch.cx, cz - pinch.cz); }
      userMoved = true; applyCamera(); requestRender(); return;
    }
    if (!drag) return;
    if (Math.abs(e.clientX - drag.tx) + Math.abs(e.clientY - drag.ty) > 5) drag.moved = true;
    if (!drag.moved) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (drag.mode === 'orbit') { view.az -= dx * 0.32; view.el = clamp(view.el + dy * 0.24, 20, 82); }
    else if (drag.mode === 'pan') panPixels(dx, dy);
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
    const f = Math.exp(clamp(e.deltaY, -200, 200) * 0.0013);
    if (anim) { cancelAnimationFrame(anim.raf); anim = null; }
    const rect = renderer.domElement.getBoundingClientRect();
    const mx = ((e.clientX - rect.left) / rect.width) * 2 - 1, my = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
    const before = view.dist, after = clamp(view.dist * f, 70, 3800);
    const halfH = Math.tan((camera.fov * Math.PI) / 360) * before, halfW = halfH * (W / H);
    const fwd = new THREE.Vector3().subVectors(view.target, camera.position).normalize();
    const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
    const up = new THREE.Vector3().crossVectors(right, fwd).normalize();
    view.target.addScaledVector(right, mx * halfW * (1 - after / before)).addScaledVector(up, my * halfH * (1 - after / before) * 0.6);
    view.dist = after; userMoved = true;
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
    if (typeof v.d === 'number' && v.d > 0) view.dist = clamp(v.d, 70, 3800);
    else if (typeof v.zoom === 'number' && v.zoom > 0) {
      // zoom трактуем относительно текущей опорной дистанции (hero для hero-вида)
      if (view.kind === 'hero') view.refDist = distForWidth(HERO.width);
      view.dist = clamp(view.refDist / v.zoom, 70, 3800);
    }
    userMoved = true; view.kind = 'free';
    applyCamera(); render(); updateLabels();
  }

  // --- старт ---
  view.target.set(HERO.x, 2, HERO.z); view.az = 38; view.el = 38;
  view.refDist = distForWidth(HERO.width); view.dist = view.refDist;
  applyCamera(); render(); rebuildLabels(); updateLabels();

  return {
    setSelected,
    focusBuilding,
    overview,
    heroView,
    resetView: overview,
    zoomBy, orbitBy, setInsets, setView, getView, resize, render,
    getDom: () => dom,
    _three: { renderer, scene, camera, sun, world, view, buildings, pickables, mats, textures, get overviewBox() { return overviewBox; }, get W() { return W; }, get H() { return H; }, get insets() { return insets; }, computeFitBox, availNdc, availRect },
    dispose() {
      destroyed = true;
      if (anim) cancelAnimationFrame(anim.raf);
      if (rafId != null) cancelAnimationFrame(rafId);
      ro.disconnect();
      dom.removeEventListener('pointerdown', onDown); dom.removeEventListener('pointermove', onMove);
      dom.removeEventListener('pointerup', onUp); dom.removeEventListener('pointercancel', onUp);
      dom.removeEventListener('wheel', onWheel);
      clearSel();
      disposables.forEach((d) => { try { d.dispose && d.dispose(); } catch (e) { /* noop */ } });
      scene.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
      renderer.dispose();
      root.innerHTML = '';
    },
  };
}
