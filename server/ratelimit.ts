import type { Env } from './env';
import { nowSec } from './db';
import { hmacHex } from './crypto';

/** Старше этого счётчики никому не нужны: самое длинное окно лимита один час. */
const KEEP_SEC = 2 * 24 * 60 * 60;

/**
 * Фиксированное окно в D1. Возвращает true, если запрос укладывается в лимит.
 * Счётчик растёт и у отклонённых запросов.
 * Ключ хранится хешем: адреса и почты в таблице лимитов в открытом виде не лежат.
 */
export async function hit(env: Env, key: string, limit: number, windowSec: number): Promise<boolean> {
  const now = nowSec();
  const windowStart = now - (now % windowSec);
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (key, window_start, count) VALUES (?1, ?2, 1)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN window_start = ?2 THEN count + 1 ELSE 1 END,
       window_start = ?2
     RETURNING count`,
  )
    .bind(await hmacHex(env.AUTH_SECRET, `rl:${key}`), windowStart)
    .first<{ count: number }>();
  // Примерно раз на сто запросов убираем старые счётчики, чтобы таблица не росла.
  if (Math.random() < 0.01) await cleanRateLimits(env, now);
  return (row?.count ?? 1) <= limit;
}

export async function cleanRateLimits(env: Env, now = nowSec()): Promise<void> {
  await env.DB.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(now - KEEP_SEC).run();
}
