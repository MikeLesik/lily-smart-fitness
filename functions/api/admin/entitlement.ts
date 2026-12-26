import type { Env } from '../../../server/env';
import { json, readJson } from '../../../server/http';
import { readManualPayment, requireAdmin } from '../../../server/admin';
import { catalog } from '../../../server/catalog';
import { nowSec } from '../../../server/db';
import { EmailError, sendPurchaseEmail } from '../../../server/email';

const DAY = 86400;
/** Продление за один раз: от дня до двух лет. */
const MAX_DAYS = 730;

interface Row {
  id: string;
  user_id: string;
  scope: string;
  source: string;
  status: string;
  expires_at: number | null;
  email: string;
  locale: string;
}

/**
 * Действия с одним доступом (с 26.12.2026: раньше продлить доступ или записать оплату можно было только запросом в базу).
 * POST { id, action: 'extend', days } → { ok, expiresAt }: продлить на days дней. Считает от конца срока, если он ещё
 *   не наступил, иначе от сегодня. 409 no_term: доступ бессрочный; 409 revoked: доступ отозван; 400 invalid_days.
 * POST { id, action: 'payment', amount, currency, note } → { ok }: оплата ручного доступа (перевод). amount в минимальных
 *   единицах валюты, null стирает запись об оплате. 409 not_manual: доступ не ручной (у покупки сумма в заказе).
 * POST { id, action: 'email' } → { ok, to }: письмо «Доступ открыт» на почту человека, на его языке, со сроком доступа.
 *   409 not_active: доступ отозван или закончился; 409 free: бесплатный урок; 502 email_failed: почта не приняла.
 * 404 not_found: такого доступа нет; 400 invalid_action.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const admin = await requireAdmin(env, request);
  if (admin instanceof Response) return admin;

  const body = await readJson<{ id: string; action: string; days?: unknown; amount?: unknown; currency?: unknown; note?: unknown }>(request);
  if (typeof body.action !== 'string' || !['extend', 'payment', 'email'].includes(body.action)) return json({ error: 'invalid_action' }, 400);
  if (typeof body.id !== 'string') return json({ error: 'not_found' }, 404);
  const row = await env.DB.prepare(
    `SELECT e.id, e.user_id, e.scope, e.source, e.status, e.expires_at, u.email, u.locale
     FROM entitlements e JOIN users u ON u.id = e.user_id WHERE e.id = ?`,
  )
    .bind(body.id)
    .first<Row>();
  if (!row) return json({ error: 'not_found' }, 404);
  const now = nowSec();

  if (body.action === 'extend') {
    if (typeof body.days !== 'number' || !Number.isInteger(body.days) || body.days < 1 || body.days > MAX_DAYS) return json({ error: 'invalid_days' }, 400);
    if (row.status !== 'active') return json({ error: 'revoked' }, 409);
    if (row.expires_at === null) return json({ error: 'no_term' }, 409);
    const expiresAt = Math.max(row.expires_at, now) + body.days * DAY;
    await env.DB.prepare('UPDATE entitlements SET expires_at = ?1 WHERE id = ?2').bind(expiresAt, row.id).run();
    console.log('[admin] extend', JSON.stringify({ by: admin.email, entitlement: row.id, days: body.days, expiresAt }));
    return json({ ok: true, expiresAt });
  }

  if (body.action === 'payment') {
    const pay = readManualPayment(body);
    if (!pay) return json({ error: 'invalid_payment' }, 400);
    if (row.source !== 'manual') return json({ error: 'not_manual' }, 409);
    await env.DB.prepare('UPDATE entitlements SET paid_amount = ?1, paid_currency = ?2, note = ?3 WHERE id = ?4')
      .bind(pay.amount, pay.currency, pay.note, row.id)
      .run();
    console.log('[admin] payment', JSON.stringify({ by: admin.email, entitlement: row.id, amount: pay.amount, currency: pay.currency }));
    return json({ ok: true });
  }

  // Письмо «Доступ открыт»: только по действующему доступу к программе
  if (row.source === 'free') return json({ error: 'free' }, 409);
  if (row.status !== 'active' || (row.expires_at !== null && row.expires_at <= now)) return json({ error: 'not_active' }, 409);
  const locale = row.locale === 'en' ? 'en' : 'ru';
  const item = [...catalog.categories, ...catalog.bundles].find((c) => c.slug === row.scope);
  const title = item ? (locale === 'en' ? item.title.en || item.title.ru : item.title.ru) : row.scope;
  try {
    await sendPurchaseEmail(env, row.email, title, new URL(request.url).origin, locale, row.expires_at);
  } catch (err) {
    if (!(err instanceof EmailError)) throw err;
    return json({ error: 'email_failed' }, 502);
  }
  console.log('[admin] access email', JSON.stringify({ by: admin.email, entitlement: row.id }));
  return json({ ok: true, to: row.email });
};
