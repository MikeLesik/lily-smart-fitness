import type { Env } from '../../../server/env';
import { json, readJson } from '../../../server/http';
import { requireAdmin } from '../../../server/admin';

/**
 * POST { id, test: true | false } → { ok }: пометить учётку тестовой или снять пометку (с 26.12.2026).
 * Тестовая учётка работает как обычная (вход, письма, видео), но не идёт в цифры: сводка, блок «Сегодня», реклама.
 * 400 invalid: test не булево; 404 not_found: такой учётки нет.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const admin = await requireAdmin(env, request);
  if (admin instanceof Response) return admin;

  const body = await readJson<{ id: string; test: boolean }>(request);
  if (typeof body.test !== 'boolean') return json({ error: 'invalid' }, 400);
  if (typeof body.id !== 'string') return json({ error: 'not_found' }, 404);
  const res = await env.DB.prepare('UPDATE users SET is_test = ?1 WHERE id = ?2').bind(body.test ? 1 : 0, body.id).run();
  if (!res.meta.changes) return json({ error: 'not_found' }, 404);
  console.log('[admin] test flag', JSON.stringify({ by: admin.email, user: body.id, test: body.test }));
  return json({ ok: true });
};
