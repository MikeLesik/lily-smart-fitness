import type { Env } from './env';
import { nowSec } from './db';
import { catalog, isComingSoon, type CatalogCategory } from './catalog';
import { notify } from './telegram';
import { sendWaitlistEmail } from './email';

/**
 * Лист ожидания программы «Скоро» (с 05.12.2026). Почта оставляется на странице программы (js/waitlist.js → /api/waitlist),
 * письмо «программа открылась» рассылает админ кнопкой в админке, когда программу можно купить.
 * Сразу письма не шлём: так форму нельзя использовать, чтобы засыпать чужой ящик письмами.
 */

export function waitlistCategory(scope: unknown): CatalogCategory | null {
  if (typeof scope !== 'string') return null;
  return catalog.categories.find((c) => c.slug === scope && !c.free && c.published !== false) ?? null;
}

/** Записывает почту. added: false, если она уже в списке этой программы. */
export async function joinWaitlist(
  env: Env,
  scope: string,
  email: string,
  locale: 'ru' | 'en',
  utm: Record<string, string | null>,
): Promise<{ added: boolean; total: number }> {
  const hasUtm = Object.values(utm).some(Boolean);
  const res = await env.DB.prepare(
    `INSERT INTO waitlist (scope, email, locale, utm, created_at) VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT(scope, email) DO NOTHING`,
  )
    .bind(scope, email, locale, hasUtm ? JSON.stringify(utm) : null, nowSec())
    .run();
  const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM waitlist WHERE scope = ? AND notified_at IS NULL').bind(scope).first<{ n: number }>();
  return { added: (res.meta.changes ?? 0) > 0, total: row?.n ?? 0 };
}

export interface WaitlistStat {
  scope: string;
  title: string;
  /** Ждут письма. */
  waiting: number;
  /** Письмо уже ушло. */
  notified: number;
  /** Программу можно купить: письмо можно рассылать. */
  onSale: boolean;
  /** Кто стоит в листе, новые сверху (с 26.12.2026): почта, язык, когда оставила, ушло ли письмо, метки источника. */
  entries: WaitlistEntry[];
}

export interface WaitlistEntry {
  email: string;
  locale: string;
  createdAt: number;
  notifiedAt: number | null;
  utm: Record<string, string | null> | null;
}

function parseUtm(raw: string | null): Record<string, string | null> | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? (v as Record<string, string | null>) : null;
  } catch {
    return null;
  }
}

export async function waitlistStats(env: Env): Promise<WaitlistStat[]> {
  const { results } = await env.DB.prepare(
    `SELECT scope, SUM(CASE WHEN notified_at IS NULL THEN 1 ELSE 0 END) AS waiting, SUM(CASE WHEN notified_at IS NULL THEN 0 ELSE 1 END) AS notified
     FROM waitlist GROUP BY scope ORDER BY scope`,
  ).all<{ scope: string; waiting: number; notified: number }>();
  const { results: rows } = await env.DB.prepare('SELECT scope, email, locale, utm, created_at, notified_at FROM waitlist ORDER BY created_at DESC LIMIT 1000').all<{
    scope: string;
    email: string;
    locale: string;
    utm: string | null;
    created_at: number;
    notified_at: number | null;
  }>();
  return results.map((r) => {
    const cat = catalog.categories.find((c) => c.slug === r.scope);
    return {
      scope: r.scope,
      title: cat?.title.ru ?? r.scope,
      waiting: Number(r.waiting ?? 0),
      notified: Number(r.notified ?? 0),
      onSale: Boolean(cat && !isComingSoon(cat)),
      entries: rows
        .filter((e) => e.scope === r.scope)
        .map((e) => ({ email: e.email, locale: e.locale, createdAt: e.created_at, notifiedAt: e.notified_at, utm: parseUtm(e.utm) })),
    };
  });
}

/** Удаление одной записи листа ожидания (пробная запись, опечатка в почте, просьба убрать адрес). false: такой записи нет. */
export async function removeFromWaitlist(env: Env, scope: string, email: string): Promise<boolean> {
  const res = await env.DB.prepare('DELETE FROM waitlist WHERE scope = ?1 AND email = ?2').bind(scope, email).run();
  return (res.meta.changes ?? 0) > 0;
}

/** Рассылка «программа открылась» тем, кто ждёт. Каждой одно письмо; не ушедшие остаются ждать (можно повторить). */
export async function sendWaitlist(env: Env, scope: string, origin: string): Promise<{ sent: number; failed: number }> {
  const cat = catalog.categories.find((c) => c.slug === scope);
  if (!cat) return { sent: 0, failed: 0 };
  const { results } = await env.DB.prepare('SELECT email, locale FROM waitlist WHERE scope = ? AND notified_at IS NULL ORDER BY created_at LIMIT 200')
    .bind(scope)
    .all<{ email: string; locale: string }>();
  let sent = 0;
  let failed = 0;
  for (const r of results) {
    const locale = r.locale === 'en' ? 'en' : 'ru';
    try {
      await sendWaitlistEmail(env, r.email, locale === 'en' ? cat.title.en || cat.title.ru : cat.title.ru, `${origin}${locale === 'en' ? '/en' : ''}/programs/${scope}/`, locale);
      await env.DB.prepare('UPDATE waitlist SET notified_at = ?3 WHERE scope = ?1 AND email = ?2').bind(scope, r.email, nowSec()).run();
      sent += 1;
    } catch (err) {
      console.warn('[waitlist] email failed', String(err));
      failed += 1;
    }
  }
  return { sent, failed };
}

/** Сообщение в Telegram тем, кто получает покупки: кто-то встал в лист ожидания. */
export function waitlistNotify(env: Env, cat: CatalogCategory, email: string, total: number): Promise<number> {
  return notify(env, 'purchases', `Лист ожидания: «${cat.title.ru}»\n${email}\nЖдут старта: ${total}`);
}
