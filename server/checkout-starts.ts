import type { Env } from './env';
import { getOrCreateUser, nowSec } from './db';

/**
 * Начало оплаты: почта известна (гостья ввела её в окне покупки или вошедшая нажала «Оплатить картой»), страница
 * оплаты Stripe создана. Запоминаем, кто и что начал оплачивать: если оплата не завершится, цепочка напомнит
 * письмами checkout-1 (через час) и checkout-2 (через сутки), server/email-chains.ts.
 * Учётка создаётся, если её ещё нет: без кода входа и без прав, как у лида, не дошедшего до кабинета.
 * Одна строка на человека и программу; повтор обновляет время.
 */
export async function recordCheckoutStart(env: Env, email: string, scope: string, locale: 'ru' | 'en', now: number = nowSec()): Promise<void> {
  const user = await getOrCreateUser(env, email, locale);
  await env.DB.prepare(
    `INSERT INTO checkout_starts (user_id, scope, created_at) VALUES (?1, ?2, ?3)
     ON CONFLICT (user_id, scope) DO UPDATE SET created_at = excluded.created_at`,
  )
    .bind(user.id, scope, now)
    .run();
}
