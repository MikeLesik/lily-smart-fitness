import type { Env } from '../../../server/env';
import { json } from '../../../server/http';
import { requireAdmin } from '../../../server/admin';
import { endOfDay } from '../../../server/catalog';
import { nowSec } from '../../../server/db';

/**
 * Сводка для верха админки (с 05.12.2026, задача Михаила «сделай по дизайну админку качественно»), только для админов.
 * GET → {
 *   sales: { today, week, month, total: { count, sum } }  — оплаченные заказы (без возвратов), sum в центах, евро;
 *   refunds: число полных возвратов;
 *   users: { total, week }, leads: { total, week }        — лиды: кто получил бесплатный урок;
 *   questions: { waiting }                                 — вопросы Лиле с сайта без отметки «Отвечено»;
 *   recent: [{ email, items, amount, currency, status, createdAt }] — последние 6 заказов.
 * }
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

  const [sales, refunds, users, leads, questions, recent] = await Promise.all([
    env.DB.prepare(
      `SELECT
         SUM(CASE WHEN created_at >= ?1 THEN 1 ELSE 0 END) AS today_count,
         SUM(CASE WHEN created_at >= ?1 THEN amount ELSE 0 END) AS today_sum,
         SUM(CASE WHEN created_at >= ?2 THEN 1 ELSE 0 END) AS week_count,
         SUM(CASE WHEN created_at >= ?2 THEN amount ELSE 0 END) AS week_sum,
         SUM(CASE WHEN created_at >= ?3 THEN 1 ELSE 0 END) AS month_count,
         SUM(CASE WHEN created_at >= ?3 THEN amount ELSE 0 END) AS month_sum,
         COUNT(*) AS total_count,
         COALESCE(SUM(amount), 0) AS total_sum
       FROM orders WHERE status = 'paid'`,
    )
      .bind(dayStart, week, month)
      .first<Record<string, number | null>>(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM orders WHERE status = 'refunded'`).first<{ n: number }>(),
    env.DB.prepare(`SELECT COUNT(*) AS total, SUM(CASE WHEN created_at >= ?1 THEN 1 ELSE 0 END) AS week FROM users`)
      .bind(week)
      .first<{ total: number; week: number | null }>(),
    env.DB.prepare(
      `SELECT COUNT(*) AS total, SUM(CASE WHEN u.created_at >= ?1 THEN 1 ELSE 0 END) AS week FROM users u
       WHERE EXISTS (SELECT 1 FROM entitlements e WHERE e.user_id = u.id AND e.source = 'free')`,
    )
      .bind(week)
      .first<{ total: number; week: number | null }>(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM chat_leads WHERE status = 'new'`).first<{ n: number }>(),
    env.DB.prepare(
      `SELECT o.email, o.items, o.amount, o.currency, o.status, o.created_at, EXISTS (SELECT 1 FROM gifts g WHERE g.order_id = o.id) AS gift
       FROM orders o ORDER BY o.created_at DESC LIMIT 6`,
    ).all<{
      gift: number;
      email: string;
      items: string;
      amount: number;
      currency: string;
      status: string;
      created_at: number;
    }>(),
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
