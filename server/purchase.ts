import type { Env } from './env';
import { scopeTitle } from './catalog';
import { nowSec } from './db';
import { sendPurchaseEmail } from './email';
import { capture } from './analytics';
import { alert, notify } from './telegram';
import type { CheckoutSession } from './stripe';
import { receiptNumber, type Order } from './orders';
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
    await sendPurchaseEmail(env, order.email, programTitle(scope, locale), origin, locale, expiresAt);
    return true;
  } catch (err) {
    await env.DB.prepare('UPDATE orders SET purchase_email_at = NULL WHERE id = ?').bind(order.id).run();
    await alert(env, 'purchase-email', `Не ушло письмо о покупке, заказ ${receiptNumber(order.id)}: ${String(err)}. Повторим при следующем заходе покупательницы.`);
    return false;
  }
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
 * Новая покупка (первый раз по этой сессии): письмо «Доступ открыт», событие purchase в PostHog и сообщение Лиле в Telegram.
 * Ошибки здесь не мешают выдаче доступа.
 */
export async function onNewPurchase(
  env: Env,
  r: { order: Order; user: User; scope: string; expiresAt: number | null },
  session: CheckoutSession,
  origin: string,
): Promise<void> {
  const locale: Locale = session.metadata?.locale === 'en' ? 'en' : 'ru';
  await ensurePurchaseEmail(env, r.order, r.scope, locale, origin, r.expiresAt);
  const m = session.metadata ?? {};
  await capture(env, 'purchase', r.user.id, {
    slug: r.scope,
    amount: (session.amount_total ?? 0) / 100,
    currency: (session.currency ?? 'eur').toUpperCase(),
    locale,
    order_id: r.order.id,
    utm_source: m.utm_source ?? null,
    utm_medium: m.utm_medium ?? null,
    utm_campaign: m.utm_campaign ?? null,
  });
  const source = [m.utm_source, m.utm_campaign].filter(Boolean).join(' / ');
  await notify(
    env,
    'purchases',
    [
      'Новая покупка на lily.coach',
      `«${programTitle(r.scope, 'ru')}», ${money(r.order.amount, r.order.currency)}`,
      `Покупательница: ${r.order.email}`,
      `Заказ ${receiptNumber(r.order.id)}`,
      source ? `Откуда: ${source}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
  );
}

/** Полный возврат: сообщение туда же, куда приходят покупки. */
export async function onRefund(env: Env, order: Pick<Order, 'id' | 'email' | 'amount' | 'currency' | 'items'>): Promise<void> {
  const scope = (JSON.parse(order.items) as string[])[0];
  await notify(
    env,
    'purchases',
    `Возврат на lily.coach\n«${programTitle(scope, 'ru')}», ${money(order.amount, order.currency)}\nПокупательница: ${order.email}\nЗаказ ${receiptNumber(order.id)}. Доступ закрыт.`,
  );
}
