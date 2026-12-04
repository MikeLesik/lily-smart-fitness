import type { Env } from '../../../server/env';
import { json, readJson } from '../../../server/http';
import { requireAdmin } from '../../../server/admin';
import { listLeads, setLeadStatus } from '../../../server/chat-leads';

/**
 * Вопросы Лиле из окна чата, только для админов.
 * GET → { questions: [{ id, contact, kind, message, page, slug, locale, status, notified, createdAt, userEmail }] }, новые сверху.
 * POST { id, status: 'done' | 'new' } → { ok: true }: отметка «отвечено». 400 invalid, 404 not_found.
 */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const admin = await requireAdmin(env, request);
  if (admin instanceof Response) return admin;
  const rows = await listLeads(env);
  return json({
    questions: rows.map((r) => ({
      id: r.id,
      contact: r.contact,
      kind: r.contact_kind,
      message: r.message,
      page: r.page,
      slug: r.slug,
      locale: r.locale,
      status: r.status,
      notified: r.notified > 0,
      createdAt: r.created_at,
      userEmail: r.user_email,
    })),
  });
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const admin = await requireAdmin(env, request);
  if (admin instanceof Response) return admin;
  const body = await readJson<{ id: string; status: string }>(request);
  if (typeof body.id !== 'string' || (body.status !== 'done' && body.status !== 'new')) return json({ error: 'invalid' }, 400);
  return (await setLeadStatus(env, body.id, body.status)) ? json({ ok: true }) : json({ error: 'not_found' }, 404);
};
