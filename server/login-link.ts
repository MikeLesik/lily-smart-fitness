import type { Env } from './env';
import { nowSec } from './db';
import { hmacHex, safeEqual } from './crypto';
import { adminEmails } from './admin';

/**
 * Вход по кнопке из письма, без кода (28.12.2026, решение Михаила «Письмо с кнопкой»).
 *
 * Зачем: из шести заявок с рекламы трое не прошли ввод кода, а трое вошедших не запустили тренировку и вернуться к ней
 * им было нечем: письмо с кодом было без ссылки, а кнопка письма цепочки снова требовала почту и код.
 *
 * Ссылка: /api/auth/link?u=<id>&e=<до какой секунды>&t=<подпись>&next=<куда вести>. Подпись: первые 32 знака HMAC от
 * «link:<id>:<e>» ключом AUTH_SECRET, в базе ничего не хранится. Живёт 7 дней и работает не один раз: это дорога
 * назад к бесплатной тренировке, а не разовый пропуск.
 *
 * Кому: только учётке, в которой нечего беречь (linkAllowed): нет заказов, нет доступа к программам (оплата, подарок,
 * ручная выдача) и это не админ. Письмо могут переслать, и ссылка откроет кабинет тому, кому переслали; у такой
 * учётки там бесплатные видео. Покупательница входит только по коду. Проверка идёт в момент нажатия: купила после
 * письма, старая ссылка больше не входит.
 */
export const LINK_TTL_SEC = 7 * 86400;

async function signature(env: Env, userId: string, expires: number): Promise<string> {
  return (await hmacHex(env.AUTH_SECRET, `link:${userId}:${expires}`)).slice(0, 32);
}

/** Можно ли пускать в эту учётку по ссылке из письма. */
export async function linkAllowed(env: Env, user: { id: string; email: string }): Promise<boolean> {
  if (adminEmails(env).includes(user.email.toLowerCase())) return false;
  const row = await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM orders o WHERE o.user_id = ?1) AS orders,
            (SELECT COUNT(*) FROM entitlements e WHERE e.user_id = ?1 AND e.source IN ('stripe', 'manual')) AS rights`,
  )
    .bind(user.id)
    .first<{ orders: number; rights: number }>();
  return Boolean(row) && row!.orders === 0 && row!.rights === 0;
}

/** Подпись и срок ссылки для учётки: считаются один раз на письмо, дальше в них подставляют адреса возврата. */
export async function linkMaker(env: Env, origin: string, userId: string, at: number = nowSec()): Promise<(next: string) => string> {
  const expires = at + LINK_TTL_SEC;
  const t = await signature(env, userId, expires);
  return (next) => `${origin}/api/auth/link?u=${encodeURIComponent(userId)}&e=${expires}&t=${t}&next=${encodeURIComponent(next)}`;
}

/** Ссылка входа: next это путь на этом же сайте, вместе с меткой и «#…» (адрес экрана кабинета). */
export async function loginLink(env: Env, origin: string, userId: string, next: string, at: number = nowSec()): Promise<string> {
  return (await linkMaker(env, origin, userId, at))(next);
}

/** Подходит ли подпись и не вышел ли срок. Ничего не меняет. */
export async function checkLoginLink(env: Env, userId: unknown, expires: unknown, token: unknown, now: number = nowSec()): Promise<boolean> {
  if (typeof userId !== 'string' || typeof expires !== 'string' || typeof token !== 'string') return false;
  if (!userId || userId.length > 64 || !/^\d{9,11}$/.test(expires) || !/^[0-9a-f]{32}$/.test(token)) return false;
  const until = Number(expires);
  if (until <= now) return false;
  return safeEqual(token, await signature(env, userId, until));
}

const FALLBACK = '/account/';

/** Куда вести после ссылки: только путь этого сайта («/…», не «//…»), иначе кабинет. */
export function safeNext(next: unknown, origin: string): string {
  if (typeof next !== 'string' || next.length > 400 || !/^\/(?![/\\])/.test(next)) return FALLBACK;
  try {
    const url = new URL(next, origin);
    return url.origin === origin ? url.pathname + url.search + url.hash : FALLBACK;
  } catch {
    return FALLBACK;
  }
}
