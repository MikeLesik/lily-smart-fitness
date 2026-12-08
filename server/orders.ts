import type { Env } from './env';
import { accessExpiresAt, scopeTitle } from './catalog';
import { getOrCreateUser, nowSec, type User } from './db';
import { BRAND, type CheckoutSession } from './stripe';
import { ensureGift, giftByOrder, type Gift } from './gifts';

export interface Order {
  id: string;
  user_id: string;
  email: string;
  stripe_session_id: string;
  stripe_payment_intent: string | null;
  amount: number;
  currency: string;
  items: string;
  status: 'paid' | 'refunded';
  receipt_url: string | null;
  login_used_at: number | null;
  /** Когда ушло письмо «Доступ открыт»; null = ещё не ушло. */
  purchase_email_at: number | null;
  created_at: number;
}

export type FulfillResult =
  | { result: 'skipped'; reason: string }
  | { result: 'unpaid' }
  | {
      result: 'created' | 'exists';
      order: Order;
      user: User;
      scope: string;
      /** Срок права (секунды Unix), null = бессрочно. У подарка null: право появится при активации. */
      expiresAt: number | null;
      /** Заказ подарка: код и ссылка на сертификат. Права у плательщицы нет. */
      gift?: Gift;
    };

function paymentIntentId(s: CheckoutSession): string | null {
  if (!s.payment_intent) return null;
  return typeof s.payment_intent === 'string' ? s.payment_intent : s.payment_intent.id;
}

function receiptUrl(s: CheckoutSession): string | null {
  const pi = s.payment_intent;
  if (!pi || typeof pi === 'string') return null;
  const charge = pi.latest_charge;
  return charge && typeof charge !== 'string' ? charge.receipt_url ?? null : null;
}

function utmOf(s: CheckoutSession): string | null {
  const m = s.metadata ?? {};
  const utm: Record<string, string> = {};
  for (const k of ['utm_source', 'utm_medium', 'utm_campaign']) if (m[k]) utm[k] = m[k];
  return Object.keys(utm).length ? JSON.stringify(utm) : null;
}

export function getOrderBySession(env: Env, sessionId: string): Promise<Order | null> {
  return env.DB.prepare('SELECT * FROM orders WHERE stripe_session_id = ?').bind(sessionId).first<Order>();
}

/**
 * Заказ и право по оплаченной Checkout Session. Идемпотентно: повтор с той же сессией ничего не дублирует.
 * Вызывается из вебхука и из /api/checkout/complete (что придёт первым).
 */
export async function fulfillCheckoutSession(env: Env, s: CheckoutSession): Promise<FulfillResult> {
  if (s.metadata?.brand !== BRAND) return { result: 'skipped', reason: 'foreign' };
  if (s.payment_status !== 'paid' && s.payment_status !== 'no_payment_required') return { result: 'unpaid' };
  // Дальше платёж наш и оплачен: любой пропуск ниже это потерянный заказ, вызывающий обязан о нём оповестить.
  const scope = s.metadata?.scope ?? '';
  // Программу могли снять с продажи, пока у покупательницы была открыта страница оплаты: оплаченное всё равно засчитываем.
  if (!scopeTitle(scope)) return { result: 'skipped', reason: 'unknown_scope' };
  // Почта, заданная при создании сессии (вошедшая или гостья с формой), главнее той, что передал кошелёк:
  // покупка из своего кабинета остаётся в нём, какой бы адрес ни стоял в Apple Pay или Google Pay.
  // У страницы оплаты Stripe эти два поля совпадают. Гостья с кошельком: customer_email пуст, берём почту кошелька.
  const email = (s.customer_email || s.customer_details?.email || '').trim().toLowerCase();
  if (!email) return { result: 'skipped', reason: 'no_email' };

  const user = await getOrCreateUser(env, email, s.metadata?.locale === 'en' ? 'en' : 'ru');
  // UTM первого касания у пользователя: из метаданных оплаты, если раньше не было.
  const meta = s.metadata ?? {};
  if (meta.utm_source || meta.utm_medium || meta.utm_campaign) {
    await env.DB.prepare(
      `UPDATE users SET utm_source = COALESCE(utm_source, ?2), utm_medium = COALESCE(utm_medium, ?3),
         utm_campaign = COALESCE(utm_campaign, ?4)
       WHERE id = ?1 AND utm_source IS NULL AND utm_medium IS NULL AND utm_campaign IS NULL`,
    )
      .bind(user.id, meta.utm_source ?? null, meta.utm_medium ?? null, meta.utm_campaign ?? null)
      .run();
  }
  const now = nowSec();
  const inserted = await env.DB.prepare(
    `INSERT INTO orders (id, user_id, email, stripe_session_id, stripe_payment_intent, amount, currency, items, status, receipt_url, utm, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'paid', ?, ?, ?)
     ON CONFLICT(stripe_session_id) DO NOTHING`,
  )
    .bind(
      crypto.randomUUID(),
      user.id,
      email,
      s.id,
      paymentIntentId(s),
      s.amount_total ?? 0,
      (s.currency ?? 'eur').toLowerCase(),
      JSON.stringify([scope]),
      receiptUrl(s),
      utmOf(s),
      now,
    )
    .run();

  const order = (await getOrderBySession(env, s.id))!;
  if (order.status !== 'paid') {
    // Возвращённый заказ: права не выдаём. У подарка отдаём его код, чтобы ссылка возврата вела на сертификат («отменён»).
    const gift = s.metadata?.kind === 'gift' ? await giftByOrder(env, order.id) : null;
    return { result: 'exists', order, user, scope, expiresAt: null, ...(gift ? { gift } : {}) };
  }

  const receipt = receiptUrl(s);
  if (receipt && !order.receipt_url) {
    await env.DB.prepare('UPDATE orders SET receipt_url = ? WHERE id = ?').bind(receipt, order.id).run();
    order.receipt_url = receipt;
  }
  const result = inserted.meta.changes > 0 ? 'created' : 'exists';
  // Подарок: права у плательщицы нет, вместо него код. Повтор по той же сессии отдаёт тот же код.
  if (s.metadata?.kind === 'gift') {
    const gift = await ensureGift(env, order.id, scope, s.metadata?.locale === 'en' ? 'en' : 'ru', order.created_at);
    return { result, order, user, scope, expiresAt: null, gift };
  }
  // Срок считается от выдачи права: у программы со сроком expires_at = сейчас + accessMonths месяцев (или accessDays дней).
  // Повтор по той же сессии права не дублирует и срок не продлевает (уникальный индекс order_id + scope).
  await env.DB.prepare(
    `INSERT OR IGNORE INTO entitlements (id, user_id, scope, source, order_id, status, expires_at, created_at)
     VALUES (?, ?, ?, 'stripe', ?, 'active', ?, ?)`,
  )
    .bind(crypto.randomUUID(), order.user_id, scope, order.id, accessExpiresAt(scope, now), now)
    .run();
  const ent = await env.DB.prepare('SELECT expires_at FROM entitlements WHERE order_id = ? AND scope = ?')
    .bind(order.id, scope)
    .first<{ expires_at: number | null }>();

  return { result, order, user, scope, expiresAt: ent?.expires_at ?? null };
}

/**
 * Полный возврат: заказ refunded, его права revoked. Чужой платёж (нет заказа) игнорируется: null.
 * changed = false, если заказ уже был отменён раньше (повторное событие).
 * Заказ подарка: неактивированный код отменяется, у активированного закрывается право получательницы (оно с этим order_id).
 */
export async function revokeByPaymentIntent(
  env: Env,
  paymentIntent: string,
): Promise<{ order: Order; changed: boolean; gift: Gift | null } | null> {
  const order = await env.DB.prepare('SELECT * FROM orders WHERE stripe_payment_intent = ?').bind(paymentIntent).first<Order>();
  if (!order) return null;
  // Одной транзакцией: код отменяется раньше, чем закрываются права. Активация, которая идёт в ту же секунду,
  // либо успела до возврата (её право закроется здесь), либо уже видит отменённый код. Отдельным запросом после
  // пакета код оставался рабочим на мгновение, и активация в этот промежуток давала доступ по возвращённому заказу.
  await env.DB.batch([
    env.DB.prepare("UPDATE orders SET status = 'refunded' WHERE id = ?").bind(order.id),
    env.DB.prepare("UPDATE gifts SET status = 'cancelled' WHERE order_id = ? AND status = 'active'").bind(order.id),
    env.DB.prepare("UPDATE entitlements SET status = 'revoked' WHERE order_id = ?").bind(order.id),
  ]);
  const gift = await giftByOrder(env, order.id);
  return { order, changed: order.status !== 'refunded', gift };
}

/**
 * Можно ли по ссылке возврата из оплаты войти без кода. Только в запись, где нет ничего, кроме этой покупки:
 * почта ни разу не подтверждена кодом, других заказов и прав (в том числе выданных вручную) нет.
 * Email при оплате вводит плательщик, и Stripe его не проверяет: в существующий кабинет так входить нельзя.
 */
export async function isUntouchedAccount(env: Env, order: Order): Promise<boolean> {
  const row = await env.DB.prepare(
    `SELECT u.verified_at,
       (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id AND o.id != ?2) AS other_orders,
       (SELECT COUNT(*) FROM entitlements e WHERE e.user_id = u.id AND (e.order_id IS NULL OR e.order_id != ?2)) AS other_rights
     FROM users u WHERE u.id = ?1`,
  )
    .bind(order.user_id, order.id)
    .first<{ verified_at: number | null; other_orders: number; other_rights: number }>();
  return Boolean(row) && row!.verified_at === null && row!.other_orders === 0 && row!.other_rights === 0;
}

/** Ставит отметку о входе по ссылке возврата. true, если это первый раз. */
export async function claimCheckoutLogin(env: Env, orderId: string): Promise<boolean> {
  const res = await env.DB.prepare('UPDATE orders SET login_used_at = ? WHERE id = ? AND login_used_at IS NULL')
    .bind(nowSec(), orderId)
    .run();
  return res.meta.changes > 0;
}

/** Номер чека: первые 8 шестнадцатеричных знаков id заказа двумя четвёрками, «1A2B-3C4D». */
export function receiptNumber(orderId: string): string {
  const hex = orderId.replace(/[^0-9a-f]/gi, '').slice(0, 8).toUpperCase();
  return `${hex.slice(0, 4)}-${hex.slice(4)}`;
}

/**
 * Заказы для кабинета: из них кабинет рисует свой чек (#/receipt/<id>).
 * Ссылка на чек Stripe (receipt_url) в браузер не уходит: там реквизиты общего аккаунта.
 */
export async function getUserOrders(env: Env, userId: string) {
  const { results } = await env.DB.prepare(
    `SELECT o.id, o.items, o.amount, o.currency, o.status, o.created_at, g.token AS gift_token, g.status AS gift_status
     FROM orders o LEFT JOIN gifts g ON g.order_id = o.id WHERE o.user_id = ? ORDER BY o.created_at DESC`,
  )
    .bind(userId)
    .all<{ id: string; items: string; amount: number; currency: string; status: string; created_at: number; gift_token: string | null; gift_status: string | null }>();
  return results.map((o) => {
    const scope = (JSON.parse(o.items) as string[])[0];
    return {
      id: o.id,
      number: receiptNumber(o.id),
      scope,
      title: scopeTitle(scope),
      amount: o.amount,
      currency: o.currency,
      status: o.status,
      createdAt: o.created_at,
      // Подарок: ключ страницы сертификата (/gift/certificate/?t=…, язык кабинет добавит сам) и активирован ли код
      ...(o.gift_token ? { gift: { status: o.gift_status, token: o.gift_token } } : {}),
    };
  });
}

/** Страница сертификата подарка на языке подарка. */
export function certificatePath(token: string, locale: string = 'ru'): string {
  return `${locale === 'en' ? '/en' : ''}/gift/certificate/?t=${encodeURIComponent(token)}`;
}
