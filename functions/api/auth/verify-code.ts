import type { Env } from '../../../server/env';
import { clientIp, json, normalizeEmail, readJson } from '../../../server/http';
import { hit } from '../../../server/ratelimit';
import { checkLoginCode } from '../../../server/auth';
import { getOrCreateUser, nowSec } from '../../../server/db';
import { createSession } from '../../../server/session';
import { localeOf } from '../../../server/login-flow';

const HOUR = 60 * 60;
const PER_IP_PER_HOUR = 60;
/** Пять кодов в час по пять попыток: больше проверок на одну почту честному входу не нужно. */
const PER_EMAIL_PER_HOUR = 25;

/**
 * POST { email, code, locale? } → 200 { ok, user } + cookie сессии. locale задаёт язык нового пользователя.
 * Ошибки: invalid_code (с attemptsLeft), code_expired, too_many_attempts (429), rate_limited (429).
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const body = await readJson<{ email: string; code: string; locale: string }>(request);

  if (!(await hit(env, `verify:ip:${clientIp(request)}`, PER_IP_PER_HOUR, HOUR))) {
    return json({ error: 'rate_limited' }, 429);
  }

  const email = normalizeEmail(body.email);
  if (!email) return json({ error: 'invalid_email' }, 400);
  const code = typeof body.code === 'string' ? body.code.replace(/\s+/g, '') : '';
  if (!/^\d{6}$/.test(code)) return json({ error: 'invalid_code_format' }, 400);

  if (!(await hit(env, `verify:email:${email}`, PER_EMAIL_PER_HOUR, HOUR))) return json({ error: 'rate_limited' }, 429);

  const check = await checkLoginCode(env, email, code);
  if (!check.ok) {
    const { ok: _ok, ...error } = check;
    return json(error, check.error === 'too_many_attempts' ? 429 : 400);
  }

  const user = await getOrCreateUser(env, email, localeOf(body.locale));
  // Первый вход по коду подтверждает почту. Сессии, выданные до этого без кода (вход по ссылке возврата из оплаты), закрываются:
  // если кто-то оплатил программу на чужую почту, её владелица не делит кабинет с плательщиком.
  const first = await env.DB.prepare('UPDATE users SET verified_at = ?1 WHERE id = ?2 AND verified_at IS NULL').bind(nowSec(), user.id).run();
  if (first.meta.changes > 0) await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id).run();
  const setCookie = await createSession(env, user.id);
  return json({ ok: true, user: { id: user.id, email: user.email } }, 200, { 'set-cookie': setCookie });
};
