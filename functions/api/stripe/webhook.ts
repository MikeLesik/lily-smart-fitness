import type { Env } from '../../../server/env';
import { json } from '../../../server/http';
import { nowSec } from '../../../server/db';
import { BRAND, retrieveCheckoutSession, verifyStripeSignature, type CheckoutSession } from '../../../server/stripe';
import { fulfillCheckoutSession, revokeByPaymentIntent } from '../../../server/orders';
import { ensurePurchaseEmail, onNewPurchase, onRefund } from '../../../server/purchase';
import { alert } from '../../../server/telegram';

/**
 * Вебхук Stripe. Аккаунт общий с Restore Lab: всё без metadata.brand = "lily" отвечаем 200 и пропускаем.
 * Идемпотентно: event_id пишется в stripe_events, заказ уникален по stripe_session_id.
 * События: checkout.session.completed, checkout.session.async_payment_succeeded, charge.refunded.
 * Письмо, аналитика и Telegram идут после ответа (waitUntil): Stripe не ждёт чужие сервисы.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  if (!env.STRIPE_WEBHOOK_SECRET) {
    waitUntil(alert(env, 'webhook-config', 'Вебхук Stripe не настроен: нет STRIPE_WEBHOOK_SECRET. Оплаты не засчитываются.'));
    return json({ error: 'not_configured' }, 500);
  }
  const raw = await request.text();
  if (!(await verifyStripeSignature(raw, request.headers.get('stripe-signature'), env.STRIPE_WEBHOOK_SECRET))) {
    return json({ error: 'bad_signature' }, 400);
  }

  let event: { id: string; type: string; data: { object: any } };
  try {
    event = JSON.parse(raw);
  } catch {
    return json({ error: 'bad_payload' }, 400);
  }

  try {
    return await handle(env, event, new URL(request.url).origin, waitUntil);
  } catch (err) {
    // Ответ 500: Stripe повторит событие. Человек узнаёт сразу, а не от покупательницы.
    waitUntil(alert(env, 'webhook-error', `Вебхук Stripe упал на событии ${event.type}: ${String(err)}. Stripe повторит, но проверь оплату.`));
    throw err;
  }
};

async function handle(
  env: Env,
  event: { id: string; type: string; data: { object: any } },
  origin: string,
  waitUntil: (p: Promise<unknown>) => void,
): Promise<Response> {
  const seen = await env.DB.prepare('SELECT 1 FROM stripe_events WHERE event_id = ?').bind(event.id).first();
  if (seen) return json({ received: true, duplicate: true });

  let ours = false;

  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    const session = event.data.object as CheckoutSession;
    ours = session.metadata?.brand === BRAND;
    if (ours) {
      const r = await fulfillCheckoutSession(env, session);
      const locale = session.metadata?.locale === 'en' ? 'en' : 'ru';
      if (r.result === 'created') {
        // Чек: не критично для выдачи доступа, ошибка только в лог.
        try {
          await fulfillCheckoutSession(env, await retrieveCheckoutSession(env, session.id));
        } catch (err) {
          console.warn('[stripe] receipt lookup failed', String(err));
        }
        waitUntil(onNewPurchase(env, r, session, origin));
      } else if (r.result === 'exists' && !r.order.purchase_email_at) {
        waitUntil(ensurePurchaseEmail(env, r.order, r.scope, locale, origin, r.expiresAt));
      } else if (r.result === 'skipped') {
        // Наш оплаченный платёж не засчитан (нет такой программы в каталоге или нет почты): нужен человек.
        waitUntil(alert(env, `order-skipped:${session.id}`, `Оплата прошла, но заказ не создан (${r.reason}). Сессия Stripe ${session.id}. Выдай доступ вручную в админке.`));
      }
    }
  } else if (event.type === 'charge.refunded') {
    const charge = event.data.object as { payment_intent?: string | null; refunded?: boolean };
    // Частичный возврат доступ не закрывает, только полный (refunded: true).
    if (charge.payment_intent && charge.refunded) {
      const revoked = await revokeByPaymentIntent(env, charge.payment_intent);
      ours = Boolean(revoked);
      if (revoked?.changed) waitUntil(onRefund(env, revoked.order, revoked.gift));
    }
  }

  if (ours) {
    await env.DB.prepare('INSERT OR IGNORE INTO stripe_events (event_id, type, received_at) VALUES (?, ?, ?)')
      .bind(event.id, event.type, nowSec())
      .run();
  }
  return json({ received: true });
}
