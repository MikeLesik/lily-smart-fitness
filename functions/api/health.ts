import type { Env } from '../../server/env';
import { json } from '../../server/http';
import { alert, ensureBot } from '../../server/telegram';
import { chainsEnabled, runEmailChains } from '../../server/email-chains';
import { hit } from '../../server/ratelimit';

/** Письма-цепочки запускаются из проверки «сайт жив» не чаще раза в это число секунд (14 минут). */
const CHAINS_EVERY_SEC = 840;

/**
 * Часы писем-цепочек: у Pages нет расписания, а Worker lily-monitor (monitor-worker/) открывает /api/health раз в 15 минут.
 * Выключенная цепочка (EMAIL_CHAINS не on или не боевой сайт) не трогает даже счётчик.
 */
async function emailChainsTick(env: Env, origin: string): Promise<void> {
  if (!chainsEnabled(env)) return;
  try {
    if (!(await hit(env, 'chains:run', 1, CHAINS_EVERY_SEC))) return;
    const result = await runEmailChains(env, origin);
    if (result.failed) {
      await alert(env, 'chains', `Письма-цепочки: не ушло ${result.failed} (ушло ${result.sent}). Повторим в следующий запуск.`);
    }
  } catch (err) {
    console.error('[chains] run failed', err);
    await alert(env, 'chains', `Письма-цепочки: запуск упал: ${String(err)}`);
  }
}

/**
 * GET → 200 { ok: true } или 503 { ok: false, failed: [...] }. Для проверки «сайт жив»: Worker lily-monitor
 * (monitor-worker/, раз в 15 минут) и запасной монитор GitHub (.github/workflows/monitor.yml, несколько раз в сутки).
 * Проверяет базу и то, что заданы ключи, без которых не работают вход, видео и оплата. Значений не отдаёт.
 * Заодно на боевом сайте проверяет бота уведомлений (не чаще раза в 10 минут, после ответа): если вебхук не на этот
 * сайт, бот настраивается заново (server/telegram.ts, ensureBot). Так бот готов без захода в админку.
 * И запускает письма-цепочки (server/email-chains.ts), тоже после ответа и не чаще раза в 14 минут.
 */
export const onRequestGet: PagesFunction<Env & { ASSETS?: Fetcher }> = async ({ env, request, waitUntil }) => {
  const origin = new URL(request.url).origin;
  waitUntil(ensureBot(env, origin));
  waitUntil(emailChainsTick(env, origin));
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
