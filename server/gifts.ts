import type { Env } from './env';
import { accessExpiresAt, accessTerm, catalog, scopeTitle } from './catalog';
import { getActiveEntitlements, nowSec, type User } from './db';
import { randomToken } from './crypto';

/**
 * Подарочный сертификат (с 05.12.2026, «Делай п2» Михаила).
 * Программу оплачивают в подарок (POST /api/checkout с gift: true): заказ обычный, права при оплате нет.
 * Покупательница получает письмо с кодом и ссылкой на страницу сертификата (её можно распечатать или переслать).
 * Получательница вводит код на /gift/, входит по своей почте и получает доступ со дня активации.
 * Код одноразовый, активировать его можно год с оплаты. Полный возврат отменяет код, а если он уже активирован,
 * закрывает доступ получательницы (право записано с order_id заказа подарка).
 */

/** Сколько дней после оплаты код можно активировать. */
export const GIFT_VALID_DAYS = 365;

/** Знаки кода: без 0, O, 1, I, L, чтобы код с бумаги не путали. 31 знак, 8 знаков в коде: около 8,5·10¹¹ вариантов. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export interface Gift {
  id: string;
  code: string;
  token: string;
  scope: string;
  order_id: string;
  locale: string;
  status: 'active' | 'redeemed' | 'cancelled';
  valid_until: number;
  redeemed_by: string | null;
  redeemed_at: number | null;
  created_at: number;
}

/** Новый код вида LILY-7KQ4-M2XP: равномерно случайные знаки из ALPHABET. */
export function newGiftCode(): string {
  const chars: string[] = [];
  const buf = new Uint8Array(16);
  // 248 = 31 × 8: байты от 248 и выше отбрасываем, иначе первые знаки выпадали бы чаще
  while (chars.length < 8) {
    crypto.getRandomValues(buf);
    for (const b of buf) if (b < 248 && chars.length < 8) chars.push(ALPHABET[b % ALPHABET.length]);
  }
  return `LILY-${chars.slice(0, 4).join('')}-${chars.slice(4).join('')}`;
}

/**
 * Код, как его ввели (любой регистр, пробелы и тире, с «LILY» или без) → LILY-XXXX-XXXX.
 * Не похоже на код → null.
 */
export function normalizeGiftCode(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 40) return null;
  let s = value.toUpperCase().replace(/[\s\-‐‑–—_.]/g, '');
  if (s.startsWith('LILY')) s = s.slice(4);
  if (s.length !== 8) return null;
  for (const ch of s) if (!ALPHABET.includes(ch)) return null;
  return `LILY-${s.slice(0, 4)}-${s.slice(4)}`;
}

export function giftByOrder(env: Env, orderId: string): Promise<Gift | null> {
  return env.DB.prepare('SELECT * FROM gifts WHERE order_id = ?').bind(orderId).first<Gift>();
}

export function giftByCode(env: Env, code: string): Promise<Gift | null> {
  return env.DB.prepare('SELECT * FROM gifts WHERE code = ?').bind(code).first<Gift>();
}

/** Подарок для страницы сертификата: сам подарок, статус заказа (возврат) и когда активирован. */
export async function giftByToken(env: Env, token: string): Promise<(Gift & { order_status: string }) | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  return env.DB.prepare('SELECT g.*, o.status AS order_status FROM gifts g JOIN orders o ON o.id = g.order_id WHERE g.token = ?')
    .bind(token)
    .first<Gift & { order_status: string }>();
}

/**
 * До какого момента код можно активировать: год с оплаты. У программы с доступом до даты (accessUntil) не позже
 * конца доступа: код, активированный после этой даты, открыл бы уже закрытую программу.
 */
export function giftValidUntil(scope: string, paidAt: number): number {
  const year = paidAt + GIFT_VALID_DAYS * 86400;
  const cat = catalog.categories.find((c) => c.slug === scope);
  const end = cat?.accessUntil ? accessExpiresAt(scope, paidAt) : null;
  return end ? Math.min(year, end) : year;
}

/**
 * Подарок к оплаченному заказу. Идемпотентно: повтор (вебхук после возврата из Stripe) отдаёт тот же подарок.
 * Совпадение кода с чужим (почти невозможно) даёт новую попытку с другим кодом.
 */
export async function ensureGift(env: Env, orderId: string, scope: string, locale: string, paidAt: number): Promise<Gift> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const existing = await giftByOrder(env, orderId);
    if (existing) return existing;
    await env.DB.prepare(
      `INSERT INTO gifts (id, code, token, scope, order_id, locale, status, valid_until, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)
       ON CONFLICT DO NOTHING`,
    )
      .bind(crypto.randomUUID(), newGiftCode(), randomToken(), scope, orderId, locale === 'en' ? 'en' : 'ru', giftValidUntil(scope, paidAt), paidAt)
      .run();
  }
  const gift = await giftByOrder(env, orderId);
  if (!gift) throw new Error(`gift for order ${orderId} not created`);
  return gift;
}

/** Срок доступа программы для текстов подарка: месяцы или дни с активации, дата конца или ничего (бессрочно). */
export function giftTerm(scope: string): { months: number } | { days: number } | { until: string } | null {
  const cat = catalog.categories.find((c) => c.slug === scope);
  if (cat?.accessUntil) return { until: cat.accessUntil };
  const term = accessTerm(cat);
  if (!term) return null;
  return term.unit === 'month' ? { months: term.n } : { days: term.n };
}

export type RedeemResult =
  | { result: 'redeemed' | 'already_yours'; gift: Gift; expiresAt: number | null }
  | { result: 'already_owned'; gift: Gift }
  | { result: 'invalid' | 'used' | 'expired' | 'cancelled' | 'unavailable' };

/** Можно ли активировать код (без входа и без изменений): для ответа гостье «войди, чтобы активировать». */
export async function checkGift(env: Env, code: string): Promise<RedeemResult | { result: 'ok'; gift: Gift }> {
  const gift = await giftByCode(env, code);
  if (!gift) return { result: 'invalid' };
  if (gift.status === 'redeemed') return { result: 'used' };
  if (gift.status === 'cancelled') return { result: 'cancelled' };
  if (gift.valid_until < nowSec()) return { result: 'expired' };
  if (!scopeTitle(gift.scope)) return { result: 'unavailable' };
  return { result: 'ok', gift };
}

/**
 * Код уже активирован этой вошедшей: её право ещё действует (already_yours) или закрыто возвратом
 * либо отозвано в админке (cancelled). Без проверки возвращённый подарок отвечал «программа уже в твоём кабинете».
 */
async function alreadyRedeemed(env: Env, gift: Gift, userId: string): Promise<RedeemResult> {
  const row = await env.DB.prepare('SELECT expires_at, status FROM entitlements WHERE order_id = ? AND scope = ? AND user_id = ?')
    .bind(gift.order_id, gift.scope, userId)
    .first<{ expires_at: number | null; status: string }>();
  if (!row || row.status !== 'active') return { result: 'cancelled' };
  return { result: 'already_yours', gift, expiresAt: row.expires_at };
}

/**
 * Активация кода вошедшей. Право получает она, срок считается от активации, order_id = заказ подарка.
 * Если доступ к программе у неё уже есть, код не тратится (already_owned): его можно подарить другой.
 * Отметка «активирован» и право пишутся одной транзакцией: два одновременных нажатия дают одно право.
 */
export async function redeemGift(env: Env, user: User, code: string): Promise<RedeemResult> {
  const gift = await giftByCode(env, code);
  if (!gift) return { result: 'invalid' };
  if (gift.status === 'redeemed') {
    return gift.redeemed_by === user.id ? alreadyRedeemed(env, gift, user.id) : { result: 'used' };
  }
  if (gift.status === 'cancelled') return { result: 'cancelled' };
  const now = nowSec();
  if (gift.valid_until < now) return { result: 'expired' };
  if (!scopeTitle(gift.scope)) return { result: 'unavailable' };

  const owned = await getActiveEntitlements(env, user.id);
  if (owned.some((e) => e.scope === gift.scope || e.scope === 'all')) return { result: 'already_owned', gift };

  const expiresAt = accessExpiresAt(gift.scope, now);
  // Доступ программы уже кончился (accessUntil в прошлом): код не тратим, открывать нечего
  if (expiresAt !== null && expiresAt <= now) return { result: 'expired' };
  const [claim] = await env.DB.batch([
    env.DB.prepare("UPDATE gifts SET status = 'redeemed', redeemed_by = ?1, redeemed_at = ?2 WHERE id = ?3 AND status = 'active'").bind(user.id, now, gift.id),
    env.DB.prepare(
      `INSERT OR IGNORE INTO entitlements (id, user_id, scope, source, order_id, status, expires_at, created_at)
       SELECT ?4, ?1, scope, 'stripe', order_id, 'active', ?5, ?2 FROM gifts
       WHERE id = ?3 AND status = 'redeemed' AND redeemed_by = ?1 AND redeemed_at = ?2`,
    ).bind(user.id, now, gift.id, crypto.randomUUID(), expiresAt),
  ]);
  if (!claim.meta.changes) {
    // Кто-то успел раньше: эта же вошедшая (второе нажатие) или другая
    const fresh = await giftByCode(env, code);
    if (fresh?.status === 'redeemed' && fresh.redeemed_by === user.id) return alreadyRedeemed(env, fresh, user.id);
    return { result: fresh?.status === 'cancelled' ? 'cancelled' : 'used' };
  }
  return { result: 'redeemed', gift: { ...gift, status: 'redeemed', redeemed_by: user.id, redeemed_at: now }, expiresAt };
}
