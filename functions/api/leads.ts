import type { Env } from '../../server/env';
import { json, readJson } from '../../server/http';
import { localeOf, startLogin } from '../../server/login-flow';
import { isComingSoon, publishedCategories } from '../../server/catalog';
import { getOrCreateUser, nowSec } from '../../server/db';

function cleanUtm(raw: unknown): Record<'utm_source' | 'utm_medium' | 'utm_campaign', string | null> {
  const get = (k: string) => {
    const v = raw && typeof raw === 'object' ? (raw as Record<string, unknown>)[k] : null;
    return typeof v === 'string' && v.trim() ? v.trim().slice(0, 100) : null;
  };
  return { utm_source: get('utm_source'), utm_medium: get('utm_medium'), utm_campaign: get('utm_campaign') };
}

/**
 * POST { email, consent, turnstileToken, utm, locale } → 200 { ok: true } и письмо с кодом.
 * Лид из /free/: пользователь (согласие на письма, UTM первого касания, язык) и право на бесплатную категорию.
 * Повторная заявка снимает только согласие по умолчанию (default), явное не трогает; UTM не перезаписывается. Дальше вход по коду: /api/auth/verify-code.
 * Урока ещё нет (в бесплатной категории нет видео): 409 coming_soon, без письма и без записи в базу.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const free = publishedCategories().find((c) => c.free);
  if (!free || isComingSoon(free)) return json({ error: 'coming_soon' }, 409);

  const body = await readJson<{ email: string; consent: boolean; turnstileToken: string; utm: unknown; locale: string }>(request);
  const locale = localeOf(body.locale);
  const utm = cleanUtm(body.utm);
  const consent = body.consent === true ? 1 : 0;

  return startLogin(env, request, { email: body.email, turnstileToken: body.turnstileToken, locale, ipKey: 'lead' }, async (email) => {
    // Новая учётка создаётся сразу с галочкой с /free/ (отмечена: free и сейчас; снята: без согласия), одним запросом.
    const user = await getOrCreateUser(env, email, locale, { given: consent === 1, source: 'free' });
    // Существующая учётка. Отмеченная галочка там, где согласия не было: новое согласие с /free/ сейчас,
    // от него считаются письма после урока (server/email-chains.ts).
    // Снятая галочка снимает только согласие по умолчанию (default), тем же полем, что снятие в профиле
    // (functions/api/consent.ts): consent_at и consent_source остаются. Явное согласие (free, profile) она не трогает:
    // форма принимает почту без входа, чужую подписку ею снять нельзя.
    // Отписку (unsubscribed_at) заявка не снимает: галочку на /free/ может поставить и не владелица почты.
    await env.DB.prepare(
      `UPDATE users SET
         consent_at = CASE WHEN ?2 = 1 AND marketing_consent = 0 THEN ?6 ELSE consent_at END,
         consent_source = CASE WHEN ?2 = 1 AND marketing_consent = 0 THEN 'free' ELSE consent_source END,
         marketing_consent = CASE
           WHEN ?2 = 1 THEN 1
           WHEN consent_source = 'default' AND unsubscribed_at IS NULL THEN 0
           ELSE marketing_consent END,
         utm_source = COALESCE(utm_source, ?3),
         utm_medium = COALESCE(utm_medium, ?4),
         utm_campaign = COALESCE(utm_campaign, ?5)
       WHERE id = ?1`,
    )
      .bind(user.id, consent, utm.utm_source, utm.utm_medium, utm.utm_campaign, nowSec())
      .run();
    await env.DB.prepare(
      `INSERT INTO entitlements (id, user_id, scope, source, status, created_at)
       SELECT ?1, ?2, ?3, 'free', 'active', ?4
       WHERE NOT EXISTS (SELECT 1 FROM entitlements WHERE user_id = ?2 AND scope = ?3 AND source = 'free')`,
    )
      .bind(crypto.randomUUID(), user.id, free.slug, nowSec())
      .run();
  });
};
