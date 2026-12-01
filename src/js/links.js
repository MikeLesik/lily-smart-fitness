/* UTM: первое касание в localStorage.lily_utm (формат как в buy.js)
   и те же utm_* дальше по внутренним ссылкам (data-utm). */
(function () {
  'use strict';
  var q = new URLSearchParams(location.search);
  var pass = [];
  q.forEach(function (v, k) { if (/^utm_[a-z_]+$/.test(k) && v) pass.push([k, v.slice(0, 100)]); });
  if (!pass.length) return;
  var first = {};
  ['utm_source', 'utm_medium', 'utm_campaign'].forEach(function (k) { if (q.get(k)) first[k] = q.get(k).slice(0, 100); });
  try {
    if (Object.keys(first).length && !localStorage.getItem('lily_utm')) localStorage.setItem('lily_utm', JSON.stringify(first));
  } catch (e) { /* приватный режим */ }
  document.querySelectorAll('a[data-utm]').forEach(function (a) {
    var url = new URL(a.getAttribute('href'), location.href);
    pass.forEach(function (p) { url.searchParams.set(p[0], p[1]); });
    a.setAttribute('href', url.pathname + url.search + url.hash);
  });
})();
