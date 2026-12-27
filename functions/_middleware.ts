/**
 * Служебный адрес боевого сайта (lily-smart-fitness.pages.dev) отдаёт ту же выкладку, что lily.coach. Поиск
 * проиндексировал его вместо lily.coach (05.12.2026), поэтому он навсегда перенаправляет на lily.coach с тем же путём.
 * Предпросмотры веток (<ветка>.lily-smart-fitness.pages.dev) и адреса выкладок не трогаем: на них идут проверки.
 */
export const PAGES_DEV_HOST = 'lily-smart-fitness.pages.dev';
export const SITE = 'https://lily.coach';

export const onRequest: PagesFunction = async (ctx) => {
  const url = new URL(ctx.request.url);
  if (url.hostname === PAGES_DEV_HOST) {
    return new Response(null, { status: 301, headers: { location: SITE + url.pathname + url.search, 'cache-control': 'public, max-age=86400' } });
  }
  return videoRange(ctx.request, await ctx.next());
};

/**
 * Видео по частям (27.12.2026). Safari на iPhone и Mac просит видео кусками (заголовок Range) и без ответа 206
 * может его не показать. На lily.coach куски отдаёт кеш Cloudflare перед сайтом, а на предпросмотре (*.pages.dev)
 * кеша нет: сервер файлов Pages на запрос куска отвечал целым файлом с кодом 200. Поэтому кусок вырезаем сами.
 * Только свои видеофайлы (ответ 200 с типом video/*, запрос GET с одним куском); они небольшие (петля и минута
 * первого экрана программы, видео главной: до нескольких МБ), файл читается в память целиком.
 * Непонятный Range и несколько кусков сразу: файл целиком, как разрешает стандарт.
 */
async function videoRange(request: Request, res: Response): Promise<Response> {
  if (request.method !== 'GET' || res.status !== 200) return res;
  if (!(res.headers.get('content-type') ?? '').startsWith('video/')) return res;
  const whole = () => {
    const headers = new Headers(res.headers);
    headers.set('accept-ranges', 'bytes');
    return new Response(res.body, { status: 200, headers });
  };
  const asked = /^bytes=(\d*)-(\d*)$/.exec((request.headers.get('range') ?? '').trim());
  if (!asked || (!asked[1] && !asked[2])) return whole();

  const data = await res.arrayBuffer();
  const total = data.byteLength;
  const headers = new Headers(res.headers);
  headers.set('accept-ranges', 'bytes');
  let start: number;
  let end: number;
  if (!asked[1]) {
    // «bytes=-N»: последние N байт
    start = Math.max(0, total - Number(asked[2]));
    end = total - 1;
  } else {
    start = Number(asked[1]);
    end = asked[2] ? Math.min(Number(asked[2]), total - 1) : total - 1;
  }
  if (asked[1] && asked[2] && Number(asked[2]) < start) {
    headers.set('content-length', String(total));
    return new Response(data, { status: 200, headers });
  }
  if (start >= total || end < start) {
    headers.set('content-range', `bytes */${total}`);
    headers.delete('content-length');
    return new Response(null, { status: 416, headers });
  }
  headers.set('content-range', `bytes ${start}-${end}/${total}`);
  headers.set('content-length', String(end - start + 1));
  return new Response(data.slice(start, end + 1), { status: 206, headers });
}
