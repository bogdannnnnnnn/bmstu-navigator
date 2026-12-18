// Регрессия: закрытие «Справки»/«Избранного» по Esc или крестику возвращает фокус на нажатую кнопку;
// клик мимо и переключение на другой поповер фокус не перехватывают.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const app = fs.readFileSync(path.join(root, 'public/js/app.js'), 'utf8');

test('closePopovers: restoreFocus возвращает фокус на кнопку открытого поповера (#btn-fav / #btn-help)', () => {
  assert.ok(app.includes('function popoverTrigger(id)'), 'есть сопоставление поповер → кнопка');
  const fn = app.slice(app.indexOf('function popoverTrigger(id)'), app.indexOf('function hidePanelToast(host)'));
  assert.ok(fn.includes("if (id === '#popover-fav') return $('#btn-fav');"));
  assert.ok(fn.includes("if (id === '#popover-help') return $('#btn-help');"));
  assert.ok(fn.includes('function closePopovers({ restoreFocus = false } = {})'), 'restoreFocus по умолчанию выключен');
  assert.ok(fn.indexOf('restoreFocus') < fn.indexOf("['#popover-fav', '#popover-help', '#building-menu']"), 'цель возврата определяется до скрытия поповеров');
  assert.ok(fn.includes('if (returnTo && typeof returnTo.focus === \'function\') returnTo.focus({ preventScroll: true });'), 'фокус возвращается после скрытия');
  assert.ok(!app.includes('lastFocusBeforePopover'), 'неиспользуемая переменная lastFocusBeforePopover удалена');
});

test('фокус возвращается только при Esc и крестике; клик мимо и открытие другого поповера не трогают фокус', () => {
  const bind = app.slice(app.indexOf('function bindEvents()'), app.indexOf('/* Публичный API для отладки/QA'));
  // Esc в document.keydown
  const keyStart = bind.indexOf("document.addEventListener('keydown', (e) => {");
  const keyBlock = bind.slice(keyStart, bind.indexOf('  // Карточка КПП: раскрытие radio-списка', keyStart));
  assert.ok(keyBlock.includes('closePopovers({ restoreFocus: true });'), 'Esc возвращает фокус на кнопку поповера');
  // клик мимо (document.click) — без возврата фокуса
  const clickStart = bind.indexOf("document.addEventListener('click', (e) => {");
  const clickBlock = bind.slice(clickStart, bind.indexOf("document.addEventListener('keydown'", clickStart));
  const outside = clickBlock.slice(clickBlock.indexOf("if (!e.target.closest('#popover-fav')"));
  assert.ok(outside.startsWith("if (!e.target.closest('#popover-fav') && !e.target.closest('#popover-help') && !e.target.closest('#building-menu') && !e.target.closest('#btn-building')) closePopovers();"), 'наружный клик закрывает поповеры без restoreFocus');
  // крестик в обоих поповерах
  assert.ok(bind.includes("if (e.target.closest('[data-close-pop]')) closePopovers({ restoreFocus: true });"), 'крестик «Избранного» возвращает фокус');
  assert.ok(bind.includes("$('#popover-help').addEventListener('click', (e) => { if (e.target.closest('[data-close-pop]')) closePopovers({ restoreFocus: true }); });"), 'крестик «Справки» возвращает фокус');
  // переключение с одного поповера на другой: togglePopover закрывает старый без restoreFocus и фокусирует новый
  const togg = app.slice(app.indexOf('function togglePopover(id, btn)'), app.indexOf('/** Закрыть поповеры.'));
  const toggBody = togg.slice(togg.indexOf('{'), togg.lastIndexOf('}') + 1);
  assert.ok(toggBody.includes('closePopovers();') && !toggBody.includes('restoreFocus'), 'переключение поповеров не возвращает фокус на старую кнопку');
});
