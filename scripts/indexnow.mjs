#!/usr/bin/env node
// IndexNow (с 05.12.2026): сообщает Bing и Яндексу (через api.indexnow.org) все адреса из карты сайта lily.coach,
// чтобы новые и изменённые страницы попадали в поиск за часы, а не недели. Поиск ChatGPT опирается на Bing.
// Запуск после выкладки в main, когда появились или поменялись страницы: npm run indexnow
// Ключ не секрет: по стандарту он лежит открыто в корне сайта (src/<ключ>.txt), так поисковик проверяет, что сайт наш.
const KEY = 'a31e963a5f199cc328b0f2faedacdaf1';
const HOST = 'lily.coach';

const sitemap = await fetch(`https://${HOST}/sitemap.xml`).then((r) => r.text());
const urlList = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
if (!urlList.length) {
  console.error('В карте сайта нет адресов');
  process.exit(1);
}
const check = await fetch(`https://${HOST}/${KEY}.txt`).then((r) => r.text());
if (check.trim() !== KEY) {
  console.error(`Файл ключа https://${HOST}/${KEY}.txt не отдаёт ключ: сначала выложи сайт`);
  process.exit(1);
}
const res = await fetch('https://api.indexnow.org/indexnow', {
  method: 'POST',
  headers: { 'content-type': 'application/json; charset=utf-8' },
  body: JSON.stringify({ host: HOST, key: KEY, keyLocation: `https://${HOST}/${KEY}.txt`, urlList }),
});
console.log(`IndexNow: ${res.status} ${res.statusText}, адресов ${urlList.length}`);
if (res.status >= 300) {
  console.error(await res.text());
  process.exit(1);
}
