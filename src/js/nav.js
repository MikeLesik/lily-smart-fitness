/* ============================================
   LILY: меню разделов в светлой шапке на телефоне (страницы программ, рецептов, статей)
   ============================================
   Меню это <details class="prg-menu">: открывается и без скрипта. Скрипт только закрывает его
   по Esc (фокус возвращается на кнопку), по нажатию мимо меню и при уходе фокуса из него. */

(function () {
  'use strict';

  document.querySelectorAll('details.prg-menu').forEach(function (menu) {
    var button = menu.querySelector('summary');

    function close(focusButton) {
      if (!menu.open) return;
      menu.open = false;
      if (focusButton && button) button.focus();
    }

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && menu.open) close(true);
    });

    document.addEventListener('click', function (e) {
      if (menu.open && !menu.contains(e.target)) close(false);
    });

    menu.addEventListener('focusout', function (e) {
      if (e.relatedTarget && !menu.contains(e.relatedTarget)) close(false);
    });
  });
})();
