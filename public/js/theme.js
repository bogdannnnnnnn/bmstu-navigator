// Тема оболочки «день / ночь» (html[data-theme="day"|"night"]).
// Контракт с 3D: createCampus3D(..., { theme }) при создании и c3d.setTheme(theme, { instant: false }) при переключении.
// Хранилище читается безопасно (при отказе — день); переключатель обратим от фактического состояния html без очереди.

export const THEME_KEY = 'navigator.theme.v1';
const NIGHT = 'night';
const META_COLOR = { day: '#E9EFF6', night: '#1B2A3E' };

const root = () => (typeof document !== 'undefined' ? document.documentElement : null);

/** Текущая тема по фактическому DOM-состоянию (не по кэшу модуля). */
export function getTheme() {
  const r = root();
  return r && r.dataset.theme === NIGHT ? NIGHT : 'day';
}

/** Локальное предпочтение; без обязательного доступа к хранилищу (приватный режим, запрет cookies и т.п.). */
export function readStoredTheme() {
  try { return localStorage.getItem(THEME_KEY) === NIGHT ? NIGHT : 'day'; } catch (e) { return 'day'; }
}

function persistTheme(theme) {
  try { localStorage.setItem(THEME_KEY, theme); } catch (e) { /* хранилище недоступно — тема живёт в DOM */ }
}

function syncMeta(theme) {
  if (typeof document === 'undefined') return;
  const m = document.querySelector('meta[name="theme-color"]');
  if (m) m.setAttribute('content', META_COLOR[theme] || META_COLOR.day);
}

function prefersReduced() {
  try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; }
}

/** Иконка/подпись кнопки: днём — луна («Включить ночную тему»), ночью — солнце («Включить дневную тему»). */
function paintButton(theme, animate) {
  const btn = typeof document !== 'undefined' ? document.getElementById('btn-theme') : null;
  if (!btn) return;
  const night = theme === NIGHT;
  const label = night ? 'Включить дневную тему' : 'Включить ночную тему';
  btn.setAttribute('aria-label', label);
  btn.setAttribute('title', label);
  btn.setAttribute('aria-pressed', night ? 'true' : 'false');
  if (!animate || prefersReduced()) return; // reduced motion: сразу конечный кадр, без подсветки
  // Перезапуск 140-мс подсветки при быстром повторном клике — без накопления таймеров.
  btn.classList.remove('is-switching');
  void btn.offsetWidth;
  btn.classList.add('is-switching');
  if (btn._themeTimer) clearTimeout(btn._themeTimer);
  btn._themeTimer = setTimeout(() => { btn._themeTimer = 0; btn.classList.remove('is-switching'); }, 150);
}

let switchTimer = 0;
/** Короткое окно (≤380 мс), в котором цвета оболочки переходят за 320 мс; hover-переходы вне окна остаются 140 мс. */
function paintShellTransition(animate) {
  const r = root();
  if (!r) return;
  if (switchTimer) { clearTimeout(switchTimer); switchTimer = 0; }
  r.classList.remove('theme-switch');
  if (!animate || prefersReduced()) return;
  void r.offsetWidth;
  r.classList.add('theme-switch');
  switchTimer = setTimeout(() => { switchTimer = 0; r.classList.remove('theme-switch'); }, 380);
}

function callCampus3D(theme, getC3D) {
  let inst = null;
  try { inst = typeof getC3D === 'function' ? getC3D() : null; } catch (e) { inst = null; }
  if (inst && typeof inst.setTheme === 'function') {
    try { inst.setTheme(theme, { instant: false }); } catch (e) { /* 3D без темы/в переходном состоянии не ломает оболочку */ }
  }
}

/**
 * Применить тему. Идемпотентно: повторный вызов с той же темой не запускает анимацию и не дёргает 3D.
 * @param {'day'|'night'} theme
 * @param {{animate?: boolean, persist?: boolean, getC3D?: () => any}} [opts]
 */
export function applyTheme(theme, { animate = true, persist = true, getC3D = null } = {}) {
  const next = theme === NIGHT ? NIGHT : 'day';
  const r = root();
  if (!r) return next;
  const prev = getTheme();
  const changed = prev !== next;
  r.dataset.theme = next;
  syncMeta(next);
  paintButton(next, animate && changed);
  paintShellTransition(animate && changed);
  if (persist) persistTheme(next);
  if (changed) callCampus3D(next, getC3D);
  return next;
}

/** Переключение от текущего значения html (два быстрых клика возвращают исходную тему, без очереди). */
export function toggleTheme(opts = {}) {
  return applyTheme(getTheme() === NIGHT ? 'day' : NIGHT, opts);
}

/** Разовая инициализация: синхронизировать подпись/мета с html[data-theme] и повесить клик на #btn-theme. */
export function initTheme({ getC3D = null } = {}) {
  const r = root();
  if (!r) return;
  if (r.dataset.theme !== NIGHT && r.dataset.theme !== 'day') r.dataset.theme = readStoredTheme();
  const theme = getTheme();
  syncMeta(theme);
  paintButton(theme, false);
  const btn = document.getElementById('btn-theme');
  if (btn && !btn._themeBound) {
    btn._themeBound = true;
    btn.addEventListener('click', () => toggleTheme({ getC3D }));
  }
}
