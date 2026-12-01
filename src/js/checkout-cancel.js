// Повтор покупки той же программы: data-buy подхватывает js/buy.js
(function () {
  var scope = new URLSearchParams(location.search).get('scope');
  var btn = document.querySelector('[data-retry]');
  if (scope && /^[\w-]+$/.test(scope)) {
    btn.setAttribute('data-buy', scope);
    btn.hidden = false;
  }
})();
