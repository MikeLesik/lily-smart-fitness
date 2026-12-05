import type { Env } from '../../../server/env';
import { json, readJson } from '../../../server/http';
import { requireAdmin } from '../../../server/admin';
import { sendWaitlist, waitlistStats } from '../../../server/waitlist';

/**
 * Лист ожидания программ «Скоро» (с 05.12.2026), только для админов.
 * GET → { programs: [{ scope, title, waiting, notified, onSale }] }.
 * POST { scope } → { ok: true, sent, failed }: письмо «программа открылась» всем, кто ждёт.
 *   409 not_on_sale: программу ещё нельзя купить; 400 invalid_scope: в листе этой программы никого.
 *   Не ушедшие письма остаются ждать: кнопку можно нажать ещё раз.
 */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const admin = await requireAdmin(env, request);
  if (admin instanceof Response) return admin;
  return json({ programs: await waitlistStats(env) });
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const admin = await requireAdmin(env, request);
  if (admin instanceof Response) return admin;
  const body = await readJson<{ scope: string }>(request);
  const stat = (await waitlistStats(env)).find((s) => s.scope === body.scope);
  if (!stat) return json({ error: 'invalid_scope' }, 400);
  if (!stat.onSale) return json({ error: 'not_on_sale' }, 409);
  const result = await sendWaitlist(env, stat.scope, new URL(request.url).origin);
  return json({ ok: true, ...result });
};
