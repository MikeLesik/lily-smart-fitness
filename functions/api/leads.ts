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
 * POST { email, consent, turnstileToken, utm, locale, video } → 200 { ok: true } и письмо с кодом.
 * Лид из /free/: пользователь (согласие на письма, UTM первого касания, язык) и право на бесплатную категорию.
 * Согласие на письма заявка даёт сама: с 25.12.2026 галочки на форме нет (решение Михаила: «галочку надо по умолчанию
 * делать и не показывать, но возможность отключить в личном кабинете»), форма шлёт consent: true. Согласие по умолчанию
 * даётся один раз, тем, у кого его ещё не было (consent_at пуст): снятое в кабинете и отписку заявка не возвращает.
 * Повторной заявкой согласие не снимается, UTM не перезаписывается. Дальше вход по коду: /api/auth/verify-code.
 * video: id видео бесплатного раздела со страницы одной тренировки (/free/glutes/). Запоминается в users.lead_video:
 * от него зависят первые два письма после заявки (server/email-chains.ts). Чужой id и мусор молча пропускаются.
 * Урока ещё нет (в бесплатной категории нет видео): 409 coming_soon, без письма и без записи в базу.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const free = publishedCategories().find((c) => c.free);
  if (!free || isComingSoon(free)) return json({ error: 'coming_soon' }, 409);

  const body = await readJson<{ email: string; consent: boolean; turnstileToken: string; utm: unknown; locale: string; video: unknown }>(request);
  const locale = localeOf(body.locale);
  const utm = cleanUtm(body.utm);
  const consent = body.consent === true ? 1 : 0;
  const video = typeof body.video === 'string' && free.videos.some((v) => v.id === body.video && !v.preview) ? body.video : null;

  return startLogin(env, request, { email: body.email, turnstileToken: body.turnstileToken, locale, ipKey: 'lead' }, async (email) => {
    const user = await getOrCreateUser(env, email, locale);
    // Согласия ещё не было (consent_at пуст): когда дано и что оно по умолчанию ('default'; 'free' у прежних заявок значит
    // галочку, поставленную на форме). От consent_at считаются письма после урока (server/email-chains.ts).
    // Было и снято (галочка в кабинете, отписка из письма): заявка его не возвращает, форму заполняет и не владелица почты.
    await env.DB.prepare(
      `UPDATE users SET
         consent_at = CASE WHEN ?2 = 1 AND consent_at IS NULL THEN ?6 ELSE consent_at END,
         consent_source = CASE WHEN ?2 = 1 AND consent_at IS NULL THEN 'default' ELSE consent_source END,
         marketing_consent = CASE WHEN ?2 = 1 AND consent_at IS NULL THEN 1 ELSE marketing_consent END,
         utm_source = COALESCE(utm_source, ?3),
         utm_medium = COALESCE(utm_medium, ?4),
         utm_campaign = COALESCE(utm_campaign, ?5),
         lead_video = COALESCE(?7, lead_video)
       WHERE id = ?1`,
    )
      .bind(user.id, consent, utm.utm_source, utm.utm_medium, utm.utm_campaign, nowSec(), video)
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
