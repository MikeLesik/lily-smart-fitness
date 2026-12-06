import type { Env } from '../../server/env';
import { clientIp, json } from '../../server/http';
import { hit } from '../../server/ratelimit';
import { unsubscribe } from '../../server/email-chains';

/** Запросов отписки с одного адреса в час. */
export const UNSUBSCRIBE_PER_IP_HOUR = 30;

/**
 * POST → отписка от писем-цепочек (server/email-chains.ts): marketing_consent = 0, unsubscribed_at = сейчас.
 * Два пути:
 * - форма страницы /unsubscribe/ (поля u, t, lang) → 303 на /unsubscribe/?done=1 (EN /en/unsubscribe/?done=1);
 * - отписка в один клик из почтовой программы (RFC 8058, заголовок List-Unsubscribe-Post): u и t в адресе,
 *   тело «List-Unsubscribe=One-Click», заголовка Origin нет (общая проверка Origin в _middleware.ts такой запрос пропускает)
 *   → 200 { ok: true }.
 * Подпись не подошла: 400 invalid_link, база не тронута. Повтор ничего не ломает. GET здесь нет: ссылку открывают
 * почтовые сканеры, а отписывать их нельзя.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!(await hit(env, `unsub:ip:${clientIp(request)}`, UNSUBSCRIBE_PER_IP_HOUR, 3600))) return json({ error: 'limit' }, 429);

  const url = new URL(request.url);
  const type = request.headers.get('content-type') ?? '';
  let form: FormData | null = null;
  if (type.includes('application/x-www-form-urlencoded') || type.includes('multipart/form-data')) {
    try {
      form = await request.formData();
    } catch {
      form = null;
    }
  }
  const field = (name: string): string | null => {
    const value = form?.get(name);
    return typeof value === 'string' ? value : null;
  };
  const fromPage = field('u') !== null;
  const u = field('u') ?? url.searchParams.get('u') ?? '';
  const t = field('t') ?? url.searchParams.get('t') ?? '';

  if (!(await unsubscribe(env, u, t))) return json({ error: 'invalid_link' }, 400);
  if (fromPage) {
    const prefix = field('lang') === 'en' ? '/en' : '';
    return new Response(null, { status: 303, headers: { location: `${prefix}/unsubscribe/?done=1` } });
  }
  return json({ ok: true });
};
