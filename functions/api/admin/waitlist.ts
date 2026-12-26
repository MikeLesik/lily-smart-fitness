import type { Env } from '../../../server/env';
import { json, readJson } from '../../../server/http';
import { requireAdmin } from '../../../server/admin';
import { removeFromWaitlist, sendWaitlist, waitlistStats } from '../../../server/waitlist';

/**
 * Лист ожидания программ «Скоро» (с 05.12.2026), только для админов.
 * GET → { programs: [{ scope, title, waiting, notified, onSale, entries: [{ email, locale, createdAt, notifiedAt, utm }] }] }.
 * POST { scope } → { ok: true, sent, failed }: письмо «программа открылась» всем, кто ждёт.
 *   409 not_on_sale: программу ещё нельзя купить; 400 invalid_scope: в листе этой программы никого.
 *   Не ушедшие письма остаются ждать: кнопку можно нажать ещё раз.
 * POST { action: 'delete', scope, email } → { ok: true }: убрать одну запись (с 26.12.2026); 404 not_found: её нет.
 */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const admin = await requireAdmin(env, request);
  if (admin instanceof Response) return admin;
  return json({ programs: await waitlistStats(env) });
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const admin = await requireAdmin(env, request);
  if (admin instanceof Response) return admin;
  const body = await readJson<{ scope: string; action?: string; email?: string }>(request);
  if (body.action === 'delete') {
    if (typeof body.scope !== 'string' || typeof body.email !== 'string') return json({ error: 'not_found' }, 404);
    if (!(await removeFromWaitlist(env, body.scope, body.email))) return json({ error: 'not_found' }, 404);
    console.log('[admin] waitlist delete', JSON.stringify({ by: admin.email, scope: body.scope }));
    return json({ ok: true });
  }
  const stat = (await waitlistStats(env)).find((s) => s.scope === body.scope);
  if (!stat) return json({ error: 'invalid_scope' }, 400);
  if (!stat.onSale) return json({ error: 'not_on_sale' }, 409);
  const result = await sendWaitlist(env, stat.scope, new URL(request.url).origin);
  return json({ ok: true, ...result });
};
