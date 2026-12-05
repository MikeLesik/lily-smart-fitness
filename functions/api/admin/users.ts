import type { Env } from '../../../server/env';
import { json } from '../../../server/http';
import { requireAdmin } from '../../../server/admin';

interface UserRow {
  id: string;
  email: string;
  locale: string;
  marketing_consent: number;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  created_at: number;
}

interface OrderRow {
  user_id: string;
  items: string;
  amount: number;
  currency: string;
  status: string;
  receipt_url: string | null;
  created_at: number;
  gift_code: string | null;
  gift_status: string | null;
  gift_valid_until: number | null;
  gift_redeemed_at: number | null;
  gift_redeemed_by: string | null;
}

/** GET ?q=<часть email>&limit= → { users: [{ ..., entitlements, orders }] }, новые сверху. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const admin = await requireAdmin(env, request);
  if (admin instanceof Response) return admin;

  const url = new URL(request.url);
  const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 100, 1), 500);

  const { results: users } = await env.DB.prepare(
    `SELECT id, email, locale, marketing_consent, utm_source, utm_medium, utm_campaign, created_at FROM users
     WHERE (?1 = '' OR email LIKE '%' || ?1 || '%') ORDER BY created_at DESC LIMIT ?2`,
  )
    .bind(q, limit)
    .all<UserRow>();
  if (!users.length) return json({ users: [] });

  // Права и заказы тем же отбором, подзапросом: у D1 предел в сто параметров, список id в IN (...) его превышал.
  const picked = `SELECT id FROM users WHERE (?1 = '' OR email LIKE '%' || ?1 || '%') ORDER BY created_at DESC LIMIT ?2`;
  const [ents, orders] = await Promise.all([
    env.DB.prepare(
      // Право из подарка: код, которым его активировали (заказ подарка у покупательницы, право у получательницы)
      `SELECT e.id, e.user_id, e.scope, e.source, e.status, e.expires_at, e.created_at, g.code AS gift_code
       FROM entitlements e LEFT JOIN gifts g ON g.order_id = e.order_id AND g.redeemed_by = e.user_id
       WHERE e.user_id IN (${picked}) ORDER BY e.created_at`,
    )
      .bind(q, limit)
      .all<{ id: string; user_id: string; scope: string; source: string; status: string; expires_at: number | null; created_at: number; gift_code: string | null }>(),
    env.DB.prepare(
      `SELECT o.user_id, o.items, o.amount, o.currency, o.status, o.receipt_url, o.created_at,
              g.code AS gift_code, g.status AS gift_status, g.valid_until AS gift_valid_until, g.redeemed_at AS gift_redeemed_at, r.email AS gift_redeemed_by
       FROM orders o LEFT JOIN gifts g ON g.order_id = o.id LEFT JOIN users r ON r.id = g.redeemed_by
       WHERE o.user_id IN (${picked}) ORDER BY o.created_at DESC`,
    )
      .bind(q, limit)
      .all<OrderRow>(),
  ]);

  return json({
    users: users.map((u) => ({
      id: u.id,
      email: u.email,
      locale: u.locale,
      marketingConsent: u.marketing_consent === 1,
      utm: { utm_source: u.utm_source, utm_medium: u.utm_medium, utm_campaign: u.utm_campaign },
      createdAt: u.created_at,
      entitlements: ents.results
        .filter((e) => e.user_id === u.id)
        .map((e) => ({
          id: e.id,
          scope: e.scope,
          source: e.source,
          status: e.status,
          expiresAt: e.expires_at,
          createdAt: e.created_at,
          ...(e.gift_code ? { giftCode: e.gift_code } : {}),
        })),
      orders: orders.results
        .filter((o) => o.user_id === u.id)
        .map((o) => ({
          scope: (JSON.parse(o.items) as string[])[0],
          amount: o.amount,
          currency: o.currency,
          status: o.status,
          receiptUrl: o.receipt_url,
          createdAt: o.created_at,
          ...(o.gift_code
            ? {
                gift: {
                  code: o.gift_code,
                  status: o.gift_status,
                  validUntil: o.gift_valid_until,
                  redeemedAt: o.gift_redeemed_at,
                  redeemedBy: o.gift_redeemed_by,
                },
              }
            : {}),
        })),
    })),
  });
};
