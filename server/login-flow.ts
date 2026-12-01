import type { Env } from './env';
import { clientIp, json, normalizeEmail } from './http';
import { hit } from './ratelimit';
import { verifyTurnstile } from './turnstile';
import { randomCode } from './crypto';
import { saveLoginCode } from './auth';
import { EmailError, sendLoginCode } from './email';
import { alert } from './telegram';

const HOUR = 60 * 60;
const PER_EMAIL_PER_HOUR = 5;
const PER_IP_PER_HOUR = 20;

export type Locale = 'ru' | 'en';

export function localeOf(value: unknown): Locale {
  return value === 'en' ? 'en' : 'ru';
}

/**
 * Общий путь «прислать код»: лимит по IP, проверка email, Turnstile, лимит по email, код, письмо.
 * beforeSend выполняется после всех проверок (например, сохранить лида).
 * Ответ не зависит от того, есть ли такой пользователь.
 */
export async function startLogin(
  env: Env,
  request: Request,
  input: { email: unknown; turnstileToken: unknown; locale: Locale; ipKey: string },
  beforeSend?: (email: string) => Promise<void>,
): Promise<Response> {
  const ip = clientIp(request);
  if (!(await hit(env, `${input.ipKey}:ip:${ip}`, PER_IP_PER_HOUR, HOUR))) return json({ error: 'rate_limited' }, 429);

  const email = normalizeEmail(input.email);
  if (!email) return json({ error: 'invalid_email' }, 400);

  if (!(await verifyTurnstile(env, input.turnstileToken, ip))) return json({ error: 'captcha_failed' }, 400);

  if (!(await hit(env, `code:email:${email}`, PER_EMAIL_PER_HOUR, HOUR))) return json({ error: 'rate_limited' }, 429);

  if (beforeSend) await beforeSend(email);

  if (!(await sendFreshCode(env, email, input.locale))) return json({ error: 'email_failed' }, 502);
  return json({ ok: true });
}

/** Новый код на почту. false, если письмо не ушло (о сбое уходит оповещение). */
async function sendFreshCode(env: Env, email: string, locale: Locale): Promise<boolean> {
  const code = randomCode();
  await saveLoginCode(env, email, code);
  try {
    await sendLoginCode(env, email, code, locale);
    return true;
  } catch (err) {
    if (!(err instanceof EmailError)) throw err;
    await alert(env, 'login-email', `Не уходит письмо с кодом входа: ${err.message}`);
    return false;
  }
}

/**
 * Код без формы входа: после оплаты, когда у почты уже есть кабинет и войти можно только по коду.
 * Лимит по почте тот же, что у формы. Возвращает, ушло ли письмо.
 */
export async function issueLoginCode(env: Env, email: string, locale: Locale): Promise<boolean> {
  if (!(await hit(env, `code:email:${email}`, PER_EMAIL_PER_HOUR, HOUR))) return false;
  return sendFreshCode(env, email, locale);
}
