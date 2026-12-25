import type { Env } from './env';
import { scopeTitle } from './catalog';
import { nowSec } from './db';
import { sendGiftEmail, sendPurchaseEmail } from './email';
import { giftByOrder, giftTerm, type Gift } from './gifts';
import { capture } from './analytics';
import { adminEmails } from './admin';
import { metaConfig, sendMetaEvents, validFbc } from './meta-capi';
import { alert, notify } from './telegram';
import type { CheckoutSession } from './stripe';
import { certificatePath, receiptNumber, type Order } from './orders';
import type { User } from './db';

type Locale = 'ru' | 'en';

function programTitle(scope: string, locale: Locale): string {
  const title = scopeTitle(scope);
  return (locale === 'en' && title?.en) || title?.ru || scope;
}

function money(amount: number, currency: string): string {
  const value = (amount / 100).toFixed(2).replace(/\.00$/, '').replace('.', ',');
  return currency.toLowerCase() === 'eur' ? `${value} €` : `${value} ${currency.toUpperCase()}`;
}

/**
 * Письмо «Доступ открыт»: одно на заказ. Отметка ставится до отправки (так два одновременных захода не отправят два письма)
 * и снимается при сбое: следующий заход (вебхук, возврат из Stripe, открытие кабинета) повторит.
 */
export async function ensurePurchaseEmail(
  env: Env,
  order: Pick<Order, 'id' | 'email'>,
  scope: string,
  locale: Locale,
  origin: string,
  expiresAt: number | null,
): Promise<boolean> {
  const claim = await env.DB.prepare("UPDATE orders SET purchase_email_at = ?1 WHERE id = ?2 AND purchase_email_at IS NULL AND status = 'paid'")
    .bind(nowSec(), order.id)
    .run();
  if (!claim.meta.changes) return false;
  try {
    // Заказ подарка: вместо «Доступ открыт» письмо с кодом и ссылкой на сертификат
    const gift = await giftByOrder(env, order.id);
    if (gift) await sendGiftEmail(env, order.email, giftEmailData(gift, origin), gift.locale === 'en' ? 'en' : 'ru');
    else await sendPurchaseEmail(env, order.email, programTitle(scope, locale), origin, locale, expiresAt);
    return true;
  } catch (err) {
    await env.DB.prepare('UPDATE orders SET purchase_email_at = NULL WHERE id = ?').bind(order.id).run();
    await alert(env, 'purchase-email', `Не ушло письмо о покупке, заказ ${receiptNumber(order.id)}: ${String(err)}. Повторим при следующем заходе покупательницы.`);
    return false;
  }
}

/** Данные письма о подарке: название на языке подарка, код, ссылки, до какого дня активировать, срок доступа. */
function giftEmailData(gift: Gift, origin: string) {
  const locale: Locale = gift.locale === 'en' ? 'en' : 'ru';
  return {
    title: programTitle(gift.scope, locale),
    code: gift.code,
    certificateUrl: `${origin}${certificatePath(gift.token, locale)}`,
    redeemUrl: `${origin}${locale === 'en' ? '/en' : ''}/gift/`,
    validUntil: gift.valid_until,
    term: giftTerm(gift.scope),
  };
}

/** Повтор писем о покупке, которые не ушли с первого раза (заказы старше двух минут без отметки). Зовётся при открытии кабинета. */
export async function retryPurchaseEmails(env: Env, user: User, origin: string): Promise<void> {
  const { results } = await env.DB.prepare(
    `SELECT o.id, o.email, o.items, (SELECT e.expires_at FROM entitlements e WHERE e.order_id = o.id LIMIT 1) AS expires_at
     FROM orders o WHERE o.user_id = ?1 AND o.status = 'paid' AND o.purchase_email_at IS NULL AND o.created_at < ?2`,
  )
    .bind(user.id, nowSec() - 120)
    .all<{ id: string; email: string; items: string; expires_at: number | null }>();
  for (const o of results) {
    const scope = (JSON.parse(o.items) as string[])[0];
    await ensurePurchaseEmail(env, o, scope, user.locale === 'en' ? 'en' : 'ru', origin, o.expires_at);
  }
}

/**
 * Покупка для Meta (server/meta-capi.ts): уходит, только если оплата началась после перехода по рекламе, то есть
 * в метаданных сессии Stripe есть годная метка клика fbc и строка браузера ua (их кладёт POST /api/checkout).
 * Покупки админов не уходят. Почта покупательницы и IP не уходят. Номер события = номер заказа: повтор Meta не посчитает.
 */
async function sendPurchaseToMeta(
  env: Env,
  r: { order: Order; user: User; scope: string; gift?: Gift },
  session: CheckoutSession,
  origin: string,
  locale: Locale,
): Promise<void> {
  if (!metaConfig(env)) return;
  const m = session.metadata ?? {};
  const fbc = validFbc(m.fbc);
  const userAgent = typeof m.ua === 'string' ? m.ua.trim() : '';
  if (!fbc || !userAgent) return;
  if (adminEmails(env).includes(r.user.email.toLowerCase())) return;
  const page = r.gift ? '/gift/' : r.scope === 'all' ? '/programs/' : `/programs/${r.scope}/`;
  await sendMetaEvents(env, [
    {
      name: 'Purchase',
      id: `purchase_${r.order.id}`,
      url: `${origin}${locale === 'en' ? '/en' : ''}${page}`,
      userAgent,
      fbc,
      product: { scope: r.scope, amount: session.amount_total ?? r.order.amount, currency: session.currency ?? r.order.currency },
    },
  ]);
}

/**
 * Новая покупка (первый раз по этой сессии): письмо «Доступ открыт», событие purchase в PostHog, покупка в Meta
 * (только пришедшей по рекламе) и сообщение Лиле в Telegram. Ошибки здесь не мешают выдаче доступа.
 */
export async function onNewPurchase(
  env: Env,
  r: { order: Order; user: User; scope: string; expiresAt: number | null; gift?: Gift },
  session: CheckoutSession,
  origin: string,
): Promise<void> {
  const locale: Locale = session.metadata?.locale === 'en' ? 'en' : 'ru';
  await ensurePurchaseEmail(env, r.order, r.scope, locale, origin, r.expiresAt);
  const m = session.metadata ?? {};
  await capture(env, 'purchase', r.user.id, {
    slug: r.scope,
    gift: Boolean(r.gift),
    amount: (session.amount_total ?? 0) / 100,
    currency: (session.currency ?? 'eur').toUpperCase(),
    locale,
    order_id: r.order.id,
    utm_source: m.utm_source ?? null,
    utm_medium: m.utm_medium ?? null,
    utm_campaign: m.utm_campaign ?? null,
  });
  try {
    await sendPurchaseToMeta(env, r, session, origin, locale);
  } catch (err) {
    console.warn('[meta-capi] purchase failed', String(err));
  }
  const source = [m.utm_source, m.utm_campaign].filter(Boolean).join(' / ');
  await notify(
    env,
    'purchases',
    [
      r.gift ? 'Подарок куплен на lily.coach' : 'Новая покупка на lily.coach',
      `«${programTitle(r.scope, 'ru')}», ${money(r.order.amount, r.order.currency)}`,
      `Покупательница: ${r.order.email}`,
      r.gift ? `Код ${r.gift.code}: доступ откроется, когда его активируют` : '',
      `Заказ ${receiptNumber(r.order.id)}`,
      source ? `Откуда: ${source}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
  );
}

/** Полный возврат: сообщение туда же, куда приходят покупки. */
export async function onRefund(
  env: Env,
  order: Pick<Order, 'id' | 'email' | 'amount' | 'currency' | 'items'>,
  gift: Pick<Gift, 'code' | 'status'> | null = null,
): Promise<void> {
  const scope = (JSON.parse(order.items) as string[])[0];
  const closed = !gift
    ? 'Доступ закрыт.'
    : gift.status === 'redeemed'
      ? `Это был подарок, код ${gift.code} уже активирован: доступ получательницы закрыт.`
      : `Это был подарок: код ${gift.code} больше не сработает.`;
  await notify(
    env,
    'purchases',
    `Возврат на lily.coach\n«${programTitle(scope, 'ru')}», ${money(order.amount, order.currency)}\nПокупательница: ${order.email}\nЗаказ ${receiptNumber(order.id)}. ${closed}`,
  );
}

/** Подарок активирован: сообщение тем, кто получает покупки, и событие в статистику (без почты). */
export async function onGiftRedeemed(env: Env, gift: Gift, recipient: User): Promise<void> {
  const order = await env.DB.prepare('SELECT id, email FROM orders WHERE id = ?').bind(gift.order_id).first<{ id: string; email: string }>();
  await capture(env, 'gift_redeem', recipient.id, { slug: gift.scope, order_id: gift.order_id });
  await notify(
    env,
    'purchases',
    [
      'Подарок активирован на lily.coach',
      `«${programTitle(gift.scope, 'ru')}», код ${gift.code}`,
      `Получательница: ${recipient.email}`,
      order ? `Подарила: ${order.email}, заказ ${receiptNumber(order.id)}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
  );
}
