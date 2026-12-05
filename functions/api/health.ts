import type { Env } from '../../server/env';
import { json } from '../../server/http';
import { ensureBot } from '../../server/telegram';

/**
 * GET → 200 { ok: true } или 503 { ok: false, failed: [...] }. Для внешней проверки «сайт жив» (.github/workflows/monitor.yml).
 * Проверяет базу и то, что заданы ключи, без которых не работают вход, видео и оплата. Значений не отдаёт.
 * Заодно на боевом сайте проверяет бота уведомлений (не чаще раза в 10 минут, после ответа): если вебхук не на этот
 * сайт, бот настраивается заново (server/telegram.ts, ensureBot). Так бот готов без захода в админку.
 */
export const onRequestGet: PagesFunction<Env & { ASSETS?: Fetcher }> = async ({ env, request, waitUntil }) => {
  waitUntil(ensureBot(env, new URL(request.url).origin));
  const failed: string[] = [];
  try {
    await env.DB.prepare('SELECT 1').first();
  } catch {
    failed.push('db');
  }
  if (!env.AUTH_SECRET) failed.push('auth_secret');
  if (env.APP_ENV === 'production' || env.APP_ENV === 'preview') {
    if (!env.RESEND_API_KEY) failed.push('email');
    if (!env.STREAM_SIGNING_JWK) failed.push('video');
    if (!env.STRIPE_SECRET_KEY || !env.STRIPE_WEBHOOK_SECRET) failed.push('payments');
  }
  return failed.length ? json({ ok: false, failed }, 503) : json({ ok: true });
};
