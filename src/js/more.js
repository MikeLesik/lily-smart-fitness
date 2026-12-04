/* ============================================
   LILY: длинный текст свёрнут, кнопка раскрывает целиком
   ============================================
   Для страниц программ (отзывы перед блоком покупки). Та же логика, что на главной в main.js, раздел 8a:
   кнопка [data-more] управляет текстом из aria-controls, число строк задаёт CSS (--clamp-lines).
   Текст, который длиннее всего на одну строку, виден полностью. Без JS кнопка скрыта, а текст виден целиком.
   Правишь здесь, проверь и main.js: поведение должно быть одинаковым. */

(function () {
  'use strict';

  var fitters = [];

  document.querySelectorAll('button[data-more][aria-controls]').forEach(function (more) {
    var text = document.getElementById(more.getAttribute('aria-controls'));
    if (!text) return;

    function fit() {
      if (more.getAttribute('aria-expanded') === 'true') return;
      text.classList.remove('is-clamped');
      var style = getComputedStyle(text);
      var lineHeight = parseFloat(style.lineHeight);
      var maxLines = (parseInt(style.getPropertyValue('--clamp-lines'), 10) || 6) + 1;
      var isLong = lineHeight > 0 && Math.round(text.scrollHeight / lineHeight) > maxLines;
      text.classList.toggle('is-clamped', isLong);
      more.hidden = !isLong;
    }

    more.addEventListener('click', function () {
      var open = more.getAttribute('aria-expanded') !== 'true';
      more.setAttribute('aria-expanded', String(open));
      text.classList.toggle('is-clamped', !open);
      more.textContent = open ? more.getAttribute('data-less') : more.getAttribute('data-more');
    });

    fitters.push(fit);
    fit();
  });

  if (!fitters.length) return;

  function fitAll() {
    fitters.forEach(function (fn) { fn(); });
  }

  // Высота строк меняется, когда догружается шрифт
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitAll);
  window.addEventListener('resize', fitAll, { passive: true });
})();
