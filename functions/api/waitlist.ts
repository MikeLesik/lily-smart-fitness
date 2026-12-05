import type { Env } from '../../server/env';
import { clientIp, json, normalizeEmail, readJson } from '../../server/http';
import { hit } from '../../server/ratelimit';
import { isComingSoon } from '../../server/catalog';
import { joinWaitlist, waitlistCategory, waitlistNotify } from '../../server/waitlist';

/** С одного адреса записей в час и попыток на одну почту в сутки. */
export const WAITLIST_PER_IP_HOUR = 10;
export const WAITLIST_PER_EMAIL_DAY = 5;

function cleanUtm(raw: unknown): Record<'utm_source' | 'utm_medium' | 'utm_campaign', string | null> {
  const get = (k: string) => {
    const v = raw && typeof raw === 'object' ? (raw as Record<string, unknown>)[k] : null;
    return typeof v === 'string' && v.trim() ? v.trim().slice(0, 100) : null;
  };
  return { utm_source: get('utm_source'), utm_medium: get('utm_medium'), utm_campaign: get('utm_campaign') };
}

/**
 * Лист ожидания программы «Скоро» (с 05.12.2026): форма на странице программы (js/waitlist.js).
 * POST { scope, email, locale, utm } → 200 { ok: true, added } (added: false, если почта уже в списке).
 * 400 invalid_scope | invalid_email, 409 on_sale (программу уже можно купить), 429 limit.
 * Письма сразу не уходят (форму нельзя использовать, чтобы засыпать чужой ящик); новая запись = сообщение в Telegram
 * тем, кто получает покупки. Письмо «программа открылась» рассылает админ (functions/api/admin/waitlist.ts).
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const body = await readJson<{ scope: string; email: string; locale: string; utm: unknown }>(request);
  const cat = waitlistCategory(body.scope);
  if (!cat) return json({ error: 'invalid_scope' }, 400);
  const email = normalizeEmail(body.email);
  if (!email) return json({ error: 'invalid_email' }, 400);
  if (!isComingSoon(cat)) return json({ error: 'on_sale' }, 409);

  const ip = clientIp(request);
  const allowed = (await hit(env, `waitlist:ip:${ip}`, WAITLIST_PER_IP_HOUR, 60 * 60)) && (await hit(env, `waitlist:email:${email}`, WAITLIST_PER_EMAIL_DAY, 24 * 60 * 60));
  if (!allowed) return json({ error: 'limit' }, 429);

  const locale = body.locale === 'en' ? 'en' : 'ru';
  const { added, total } = await joinWaitlist(env, cat.slug, email, locale, cleanUtm(body.utm));
  if (added) {
    const sent = waitlistNotify(env, cat, email, total);
    if (typeof waitUntil === 'function') waitUntil(sent);
    else await sent;
  }
  return json({ ok: true, added });
};
