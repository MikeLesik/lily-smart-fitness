import type { Env } from '../../../server/env';
import { clientIp, json, normalizeEmail, readJson } from '../../../server/http';
import { findSellable } from '../../../server/catalog';
import { getActiveEntitlements, nowSec } from '../../../server/db';
import { alert } from '../../../server/telegram';
import { getSessionUser } from '../../../server/session';
import { hit } from '../../../server/ratelimit';
import { createCheckoutSession, StripeError } from '../../../server/stripe';

const HOUR = 60 * 60;

function cleanUtm(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const k of ['utm_source', 'utm_medium', 'utm_campaign']) {
    const v = (raw as Record<string, unknown>)[k];
    if (typeof v === 'string' && v.trim()) out[k] = v.trim().slice(0, 100);
  }
  return out;
}

/**
 * POST { scope, email?, utm?, locale? } → { url } Stripe Checkout.
 * Регистрация до оплаты не нужна: гостю достаточно email. Вошедшая платит со своим email.
 * 400 invalid_scope | invalid_email, 409 coming_soon (видео ещё нет, в Stripe не идём) | already_owned,
 * 429, 502 stripe_error, 503 payments_unavailable.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  if (!(await hit(env, `checkout:ip:${clientIp(request)}`, 30, HOUR))) return json({ error: 'rate_limited' }, 429);

  const body = await readJson<{ scope: string; email: string; utm: unknown; locale: string }>(request);
  const item = typeof body.scope === 'string' ? findSellable(body.scope) : null;
  if (!item) return json({ error: 'invalid_scope' }, 400);
  if (item.comingSoon) return json({ error: 'coming_soon' }, 409);

  const user = await getSessionUser(env, request);
  const email = user?.email ?? normalizeEmail(body.email);
  if (!email) return json({ error: 'invalid_email' }, 400);

  if (user) {
    const owned = await getActiveEntitlements(env, user.id);
    if (owned.some((e) => e.scope === 'all' || e.scope === item.scope)) return json({ error: 'already_owned' }, 409);
  }

  if (!env.STRIPE_SECRET_KEY) return json({ error: 'payments_unavailable' }, 503);

  try {
    const session = await createCheckoutSession(env, {
      item,
      email,
      userId: user?.id,
      origin: new URL(request.url).origin,
      locale: body.locale === 'en' ? 'en' : 'ru',
      utm: cleanUtm(body.utm),
      // У программы с доступом до даты страница оплаты не живёт дольше самого доступа (обычный срок у Stripe 24 часа).
      expiresAt: item.accessEndsAt ? Math.min(nowSec() + 23 * HOUR, item.accessEndsAt) : undefined,
    });
    if (!session.url) throw new StripeError(0, undefined, 'no session url');
    return json({ url: session.url });
  } catch (err) {
    const detail = err instanceof StripeError ? `${err.status} ${err.code} ${err.message}` : String(err);
    console.error('[checkout] stripe error', detail);
    waitUntil(alert(env, 'checkout-stripe', `Не открывается оплата (${item.scope}): ${detail}`));
    return json({ error: 'stripe_error' }, 502);
  }
};
