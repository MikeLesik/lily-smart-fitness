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
  return ctx.next();
};
