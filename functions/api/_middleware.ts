import type { Env } from '../../server/env';
import { json } from '../../server/http';
import { alert } from '../../server/telegram';
import { API_SECURITY_HEADERS } from '../../server/security-headers';

/**
 * Для всех /api/*:
 * - POST/PUT/PATCH/DELETE только со своего сайта (Origin совпадает с адресом запроса);
 * - ответы не кешируются и идут с защитными заголовками (server/security-headers.ts);
 * - необработанная ошибка превращается в JSON 500, о ней уходит оповещение (server/telegram.ts).
 */
export const onRequest: PagesFunction<Env> = async (ctx) => {
  const { request } = ctx;
  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    const origin = request.headers.get('origin');
    if (origin && origin !== new URL(request.url).origin) {
      return json({ error: 'bad_origin' }, 403, { 'cache-control': 'no-store' });
    }
  }

  let res: Response;
  try {
    res = await ctx.next();
  } catch (err) {
    console.error('[api] unhandled', err);
    const path = new URL(request.url).pathname;
    ctx.waitUntil(alert(ctx.env, `api:${path}`, `Ошибка сервера на ${method} ${path}: ${String(err)}`));
    res = json({ error: 'server_error' }, 500);
  }
  res = new Response(res.body, res);
  // Ответ со своим no-store (поток чата добавляет к нему no-transform) оставляем как есть
  if (!res.headers.get('cache-control')?.includes('no-store')) res.headers.set('cache-control', 'no-store');
  for (const [name, value] of Object.entries(API_SECURITY_HEADERS)) res.headers.set(name, value);
  return res;
};
