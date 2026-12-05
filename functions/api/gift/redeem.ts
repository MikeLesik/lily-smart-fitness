import type { Env } from '../../../server/env';
import { clientIp, json, readJson } from '../../../server/http';
import { hit } from '../../../server/ratelimit';
import { getSessionUser } from '../../../server/session';
import { scopeTitle } from '../../../server/catalog';
import { checkGift, giftTerm, normalizeGiftCode, redeemGift, type Gift } from '../../../server/gifts';
import { onGiftRedeemed } from '../../../server/purchase';
import { alert } from '../../../server/telegram';

/** Проверок кода с одного адреса в час и активаций одной вошедшей в час: честной получательнице хватает с запасом. */
export const GIFT_PER_IP_HOUR = 20;
export const GIFT_PER_USER_HOUR = 10;

function giftInfo(gift: Gift) {
  return { scope: gift.scope, title: scopeTitle(gift.scope), term: giftTerm(gift.scope) };
}

const ERRORS = {
  invalid: { error: 'invalid_code', status: 404 },
  used: { error: 'used', status: 409 },
  expired: { error: 'expired', status: 410 },
  cancelled: { error: 'cancelled', status: 410 },
  unavailable: { error: 'unavailable', status: 410 },
} as const;

/**
 * Активация подарочного кода (страница /gift/, js/gift.js).
 * POST { code } →
 *   вошла: 200 { ok, scope, title, expiresAt, again? } (again: код уже был активирован ею же);
 *   не вошла, код годится: 401 { error: 'login_required', gift: { scope, title, term } } — страница ведёт на вход и возвращается.
 * 400 invalid_code (не похоже на код), 404 invalid_code, 409 used | already_owned (у неё уже есть доступ: код не потрачен),
 * 410 expired | cancelled | unavailable, 429 rate_limited.
 * Каждая попытка считается: перебирать коды нельзя.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  if (!(await hit(env, `gift:ip:${clientIp(request)}`, GIFT_PER_IP_HOUR, 60 * 60))) return json({ error: 'rate_limited' }, 429);
  const body = await readJson<{ code: string }>(request);
  const code = normalizeGiftCode(body.code);
  if (!code) return json({ error: 'invalid_code' }, 400);

  const user = await getSessionUser(env, request);
  if (!user) {
    const r = await checkGift(env, code);
    if (r.result === 'ok') return json({ error: 'login_required', gift: giftInfo(r.gift) }, 401);
    const e = ERRORS[r.result as keyof typeof ERRORS];
    return json({ error: e.error }, e.status);
  }

  if (!(await hit(env, `gift:user:${user.id}`, GIFT_PER_USER_HOUR, 60 * 60))) return json({ error: 'rate_limited' }, 429);
  const r = await redeemGift(env, user, code);
  if (r.result === 'redeemed' || r.result === 'already_yours') {
    if (r.result === 'redeemed') {
      const done = onGiftRedeemed(env, r.gift, user);
      if (typeof waitUntil === 'function') waitUntil(done);
      else await done;
    }
    return json({ ok: true, ...giftInfo(r.gift), expiresAt: r.expiresAt, ...(r.result === 'already_yours' ? { again: true } : {}) });
  }
  if (r.result === 'already_owned') return json({ error: 'already_owned', gift: giftInfo(r.gift) }, 409);
  if (r.result === 'unavailable') {
    // Оплаченный подарок на программу, которой больше нет в каталоге: нужен человек
    const sent = alert(env, `gift-unavailable:${code}`, `Подарочный код ${code} не активируется: программы нет в каталоге. Выдай доступ вручную или верни деньги.`);
    if (typeof waitUntil === 'function') waitUntil(sent);
  }
  const e = ERRORS[r.result];
  return json({ error: e.error }, e.status);
};
