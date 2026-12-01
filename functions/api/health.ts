import type { Env } from '../../server/env';
import { json } from '../../server/http';

/**
 * GET → 200 { ok: true } или 503 { ok: false, failed: [...] }. Для внешней проверки «сайт жив» (.github/workflows/monitor.yml).
 * Проверяет базу и то, что заданы ключи, без которых не работают вход, видео и оплата. Значений не отдаёт.
 */
export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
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
