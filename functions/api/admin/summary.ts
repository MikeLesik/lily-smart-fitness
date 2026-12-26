import type { Env } from '../../../server/env';
import { json } from '../../../server/http';
import { adminList, realUser, requireAdmin } from '../../../server/admin';
import { endOfDay } from '../../../server/catalog';
import { nowSec } from '../../../server/db';

/**
 * Сводка для верха админки (с 05.12.2026, задача Михаила «сделай по дизайну админку качественно»), только для админов.
 * GET → {
 *   sales: { today, week, month, total: { count, sum } }  — оплаченные заказы (без возвратов), sum в центах, евро;
 *   refunds: число полных возвратов;
 *   users: { total, week }, leads: { total, week }        — лиды: кто получил бесплатный урок;
 *   questions: { waiting }                                 — вопросы Лиле с сайта без отметки «Отвечено»;
 *   recent: [{ email, items, amount, currency, status, createdAt }] — последние 6 заказов;
 *   manual: [{ currency, count, sum }] — оплаты доступов, выданных вручную (перевод), по валютам; отозванные не в счёт.
 * }
 * С 26.12.2026 в цифры не идут тестовые учётки и админы (realUser в server/admin.ts): их заказы, учётки и лиды.
 * «Сегодня» считается по времени Мадрида, неделя и месяц как последние 7 и 30 суток.
 */

interface Sales {
  count: number;
  sum: number;
}

function madridToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const admin = await requireAdmin(env, request);
  if (admin instanceof Response) return admin;

  const now = nowSec();
  const dayStart = endOfDay(madridToday()) - 86399;
  const week = now - 7 * 86400;
  const month = now - 30 * 86400;

  const admins = adminList(env);
  const [sales, refunds, users, leads, questions, recent, manual] = await Promise.all([
    env.DB.prepare(
      `SELECT
         SUM(CASE WHEN o.created_at >= ?1 THEN 1 ELSE 0 END) AS today_count,
         SUM(CASE WHEN o.created_at >= ?1 THEN o.amount ELSE 0 END) AS today_sum,
         SUM(CASE WHEN o.created_at >= ?2 THEN 1 ELSE 0 END) AS week_count,
         SUM(CASE WHEN o.created_at >= ?2 THEN o.amount ELSE 0 END) AS week_sum,
         SUM(CASE WHEN o.created_at >= ?3 THEN 1 ELSE 0 END) AS month_count,
         SUM(CASE WHEN o.created_at >= ?3 THEN o.amount ELSE 0 END) AS month_sum,
         COUNT(*) AS total_count,
         COALESCE(SUM(o.amount), 0) AS total_sum
       FROM orders o JOIN users u ON u.id = o.user_id WHERE o.status = 'paid' AND ${realUser('u', '?4')}`,
    )
      .bind(dayStart, week, month, admins)
      .first<Record<string, number | null>>(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM orders o JOIN users u ON u.id = o.user_id WHERE o.status = 'refunded' AND ${realUser('u', '?1')}`)
      .bind(admins)
      .first<{ n: number }>(),
    env.DB.prepare(`SELECT COUNT(*) AS total, SUM(CASE WHEN u.created_at >= ?1 THEN 1 ELSE 0 END) AS week FROM users u WHERE ${realUser('u', '?2')}`)
      .bind(week, admins)
      .first<{ total: number; week: number | null }>(),
    env.DB.prepare(
      `SELECT COUNT(*) AS total, SUM(CASE WHEN u.created_at >= ?1 THEN 1 ELSE 0 END) AS week FROM users u
       WHERE EXISTS (SELECT 1 FROM entitlements e WHERE e.user_id = u.id AND e.source = 'free') AND ${realUser('u', '?2')}`,
    )
      .bind(week, admins)
      .first<{ total: number; week: number | null }>(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM chat_leads WHERE status = 'new'`).first<{ n: number }>(),
    env.DB.prepare(
      `SELECT o.email, o.items, o.amount, o.currency, o.status, o.created_at, EXISTS (SELECT 1 FROM gifts g WHERE g.order_id = o.id) AS gift
       FROM orders o JOIN users u ON u.id = o.user_id WHERE ${realUser('u', '?1')} ORDER BY o.created_at DESC LIMIT 6`,
    )
      .bind(admins)
      .all<{
      gift: number;
      email: string;
      items: string;
      amount: number;
      currency: string;
      status: string;
      created_at: number;
    }>(),
    env.DB.prepare(
      `SELECT e.paid_currency AS currency, COUNT(*) AS count, SUM(e.paid_amount) AS sum
       FROM entitlements e JOIN users u ON u.id = e.user_id
       WHERE e.source = 'manual' AND e.status = 'active' AND e.paid_amount IS NOT NULL AND e.paid_currency IS NOT NULL AND ${realUser('u', '?1')}
       GROUP BY e.paid_currency ORDER BY e.paid_currency`,
    )
      .bind(admins)
      .all<{ currency: string; count: number; sum: number }>(),
  ]);

  const s = sales ?? {};
  const pair = (count: string, sum: string): Sales => ({ count: Number(s[count] ?? 0), sum: Number(s[sum] ?? 0) });
  const items = (raw: string): string[] => {
    try {
      const v = JSON.parse(raw);
      return Array.isArray(v) ? v.map(String) : [];
    } catch {
      return [];
    }
  };

  return json({
    sales: {
      today: pair('today_count', 'today_sum'),
      week: pair('week_count', 'week_sum'),
      month: pair('month_count', 'month_sum'),
      total: pair('total_count', 'total_sum'),
    },
    refunds: refunds?.n ?? 0,
    users: { total: users?.total ?? 0, week: users?.week ?? 0 },
    leads: { total: leads?.total ?? 0, week: leads?.week ?? 0 },
    questions: { waiting: questions?.n ?? 0 },
    manual: manual.results.map((m) => ({ currency: m.currency, count: Number(m.count), sum: Number(m.sum) })),
    recent: recent.results.map((o) => ({
      email: o.email,
      items: items(o.items),
      amount: o.amount,
      currency: o.currency,
      status: o.status,
      createdAt: o.created_at,
      ...(o.gift ? { gift: true } : {}),
    })),
  });
};
