import type { Env } from '../../server/env';
import { json, readJson } from '../../server/http';
import { nowSec } from '../../server/db';
import { getSessionUser } from '../../server/session';

/**
 * Галочка «Письма от Лили» в профиле кабинета (этап B2 плана docs/PLAN-DEC-2026.md). Только вошедшая, иначе 401.
 * POST { consent: boolean } → { ok: true, marketingConsent }.
 * - true: marketing_consent = 1, consent_at = сейчас, consent_source = 'profile', unsubscribed_at = NULL (снимает отписку).
 *   Если согласие уже действует (галочка стоит, отписки нет), ничего не меняется: повтор не сдвигает начало цепочки писем.
 * - false: marketing_consent = 0, остальное не трогаем. Письма после урока прекращаются, служебные купившим остаются
 *   (их выключает только отписка по ссылке в письме), код входа и письмо о покупке приходят всегда.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const user = await getSessionUser(env, request);
  if (!user) return json({ error: 'login_required' }, 401);
  const body = await readJson<{ consent: boolean }>(request);
  if (typeof body.consent !== 'boolean') return json({ error: 'invalid_consent' }, 400);

  if (body.consent) {
    // В SET все выражения видят строку до правки, поэтому порядок полей не важен
    await env.DB.prepare(
      `UPDATE users SET
         consent_at = CASE WHEN marketing_consent = 1 AND unsubscribed_at IS NULL THEN consent_at ELSE ?2 END,
         consent_source = CASE WHEN marketing_consent = 1 AND unsubscribed_at IS NULL THEN consent_source ELSE 'profile' END,
         marketing_consent = 1,
         unsubscribed_at = NULL
       WHERE id = ?1`,
    )
      .bind(user.id, nowSec())
      .run();
  } else {
    await env.DB.prepare('UPDATE users SET marketing_consent = 0 WHERE id = ?').bind(user.id).run();
  }
  return json({ ok: true, marketingConsent: body.consent });
};
