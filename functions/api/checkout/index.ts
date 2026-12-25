import type { Env } from '../../../server/env';
import { clientIp, json, normalizeEmail, readJson } from '../../../server/http';
import { findSellable } from '../../../server/catalog';
import { getActiveEntitlements, nowSec } from '../../../server/db';
import { alert } from '../../../server/telegram';
import { getSessionUser } from '../../../server/session';
import { hit } from '../../../server/ratelimit';
import { createCheckoutSession, StripeError, walletConfig } from '../../../server/stripe';
import { metaConfig, validFbc } from '../../../server/meta-capi';
import { recordCheckoutStart } from '../../../server/checkout-starts';

const HOUR = 60 * 60;

/**
 * Метки первого касания из браузера (localStorage.lily_utm): три метки UTM и, если отправка в Meta включена
 * (server/meta-capi.ts), годная метка рекламного клика fbc вместе со строкой браузера ua. Всё это уходит в метаданные
 * сессии Stripe: по ним после оплаты сервер отправит покупку в Meta (server/purchase.ts). В базу сайта fbc и ua не пишутся.
 * Без годной метки строка браузера не пишется.
 */
function cleanUtm(raw: unknown, request: Request, env: Env): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const k of ['utm_source', 'utm_medium', 'utm_campaign']) {
    const v = (raw as Record<string, unknown>)[k];
    if (typeof v === 'string' && v.trim()) out[k] = v.trim().slice(0, 100);
  }
  const fbc = metaConfig(env) ? validFbc((raw as Record<string, unknown>).fbc) : null;
  const ua = (request.headers.get('user-agent') ?? '').trim().slice(0, 400);
  if (fbc && ua) {
    out.fbc = fbc;
    out.ua = ua;
  }
  return out;
}

/**
 * POST { scope, email?, utm?, locale?, ui?, gift? } → { url } Stripe Checkout.
 * gift: true — подарок (server/gifts.ts): после оплаты придёт сертификат с кодом, плательщице доступ не открывается.
 * Поэтому у подарка нет проверки «уже куплено», а почта нужна только для письма с сертификатом: вошедшая может указать
 * любую (без своей почты в теле берётся почта кабинета). С 05.12.2026 подарок платят и кошельком на странице подарка
 * (ui: "wallet", js/gift.js): гостье сертификат придёт на почту из кошелька, вошедшей на почту кабинета.
 * Регистрация до оплаты не нужна: гостю достаточно email. Вошедшая платит со своим email.
 * ui: "wallet" → { clientSecret }: сессия для кнопок Apple Pay и Google Pay в окне покупки (без страницы Stripe).
 * Гостье почта здесь не нужна: её передаёт кошелёк, поле email в этом режиме не читается.
 * 400 invalid_scope | invalid_email, 409 coming_soon (видео ещё нет, в Stripe не идём) | already_owned,
 * 429, 502 stripe_error, 503 payments_unavailable | wallets_unavailable (нет публичного ключа Stripe).
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const body = await readJson<{ scope: string; email: string; utm: unknown; locale: string; ui: string; gift: boolean }>(request);
  const gift = body.gift === true;
  const wallet = body.ui === 'wallet';
  // Сессия кошелька создаётся при каждом открытии окна покупки, поэтому у неё свой счётчик: он не съедает попытки оплаты.
  const allowed = wallet
    ? await hit(env, `checkout-wallet:ip:${clientIp(request)}`, 60, HOUR)
    : await hit(env, `checkout:ip:${clientIp(request)}`, 30, HOUR);
  if (!allowed) return json({ error: 'rate_limited' }, 429);

  const item = typeof body.scope === 'string' ? findSellable(body.scope) : null;
  if (!item) return json({ error: 'invalid_scope' }, 400);
  if (item.comingSoon) return json({ error: 'coming_soon' }, 409);

  const user = await getSessionUser(env, request);
  // Подарок кошельком: сессия готовится до того, как почту ввели, поэтому почта из тела не читается (как у покупки)
  const email = gift && !wallet
    ? (body.email ? normalizeEmail(body.email) : user?.email ?? null)
    : user?.email ?? (wallet ? null : normalizeEmail(body.email));
  if (!email && !wallet) return json({ error: 'invalid_email' }, 400);

  if (user && !gift) {
    const owned = await getActiveEntitlements(env, user.id);
    if (owned.some((e) => e.scope === 'all' || e.scope === item.scope)) return json({ error: 'already_owned' }, 409);
  }

  if (!env.STRIPE_SECRET_KEY) return json({ error: 'payments_unavailable' }, 503);
  if (wallet && !walletConfig(env)) return json({ error: 'wallets_unavailable' }, 503);

  try {
    const session = await createCheckoutSession(env, {
      item,
      email,
      userId: user?.id,
      origin: new URL(request.url).origin,
      locale: body.locale === 'en' ? 'en' : 'ru',
      utm: cleanUtm(body.utm, request, env),
      // У программы с доступом до даты страница оплаты не живёт дольше самого доступа (обычный срок у Stripe 24 часа).
      expiresAt: item.accessEndsAt ? Math.min(nowSec() + 23 * HOUR, item.accessEndsAt) : undefined,
      ui: wallet ? 'wallet' : 'page',
      gift,
    });
    if (wallet) {
      if (!session.client_secret) throw new StripeError(0, undefined, 'no client secret');
      return json({ clientSecret: session.client_secret });
    }
    if (!session.url) throw new StripeError(0, undefined, 'no session url');
    // Покупка себе с известной почтой: запоминаем начало оплаты для писем о брошенной оплате. Сбой записи оплате не мешает.
    if (!gift && email) {
      waitUntil(
        recordCheckoutStart(env, email, item.scope, body.locale === 'en' ? 'en' : 'ru').catch((err) => console.error('[checkout] start not recorded', String(err))),
      );
    }
    return json({ url: session.url });
  } catch (err) {
    const detail = err instanceof StripeError ? `${err.status} ${err.code} ${err.message}` : String(err);
    console.error('[checkout] stripe error', detail);
    // Кошелёк не открылся: оплата картой через страницу Stripe остаётся, но человек должен узнать.
    const what = wallet
      ? `Не создаётся оплата ${gift ? 'подарка ' : ''}кошельком (кнопки Apple Pay и Google Pay не появятся, карта работает)`
      : gift
        ? 'Не открывается оплата подарка'
        : 'Не открывается оплата';
    waitUntil(alert(env, wallet ? 'checkout-wallet-stripe' : 'checkout-stripe', `${what} (${item.scope}): ${detail}`));
    return json({ error: 'stripe_error' }, 502);
  }
};
