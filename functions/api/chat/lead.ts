import type { Env } from '../../../server/env';
import { clientIp, json, readJson } from '../../../server/http';
import { getSessionUser } from '../../../server/session';
import { hit } from '../../../server/ratelimit';
import { chatLang, chatPage, chatProgram } from '../../../server/chat';
import { createLead, LEADS_PER_IP, LEADS_PER_VISITOR, MAX_LEAD_CHARS, parseContact } from '../../../server/chat-leads';

const DAY = 24 * 60 * 60;
const VISITOR = /^[a-f0-9]{32}$/;

/**
 * POST { contact, message, page, slug, lang, visitor } → 200 { ok: true, notified }.
 * Вопрос Лиле из окна чата: сохраняется в chat_leads и уходит в Telegram получателям «Вопросы».
 * notified: false = в Telegram не дошло (бот не подключён или нет получателей), вопрос виден только в админке.
 * 400 invalid_contact | empty | too_long, 429 limit (две заявки в день от посетительницы).
 * Работает и без ключа Claude: передать вопрос можно, даже когда помощник выключен.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const body = await readJson<{ contact: string; message: string; page: string; slug: string; lang: string; visitor: string }>(request);
  const contact = parseContact(body.contact);
  if (!contact) return json({ error: 'invalid_contact' }, 400);
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  if (message.length < 3) return json({ error: 'empty' }, 400);
  if (message.length > MAX_LEAD_CHARS) return json({ error: 'too_long', max: MAX_LEAD_CHARS }, 400);

  const user = await getSessionUser(env, request);
  const ip = clientIp(request);
  const visitor = user?.id ?? (typeof body.visitor === 'string' && VISITOR.test(body.visitor) ? body.visitor : `ip:${ip}`);
  const allowed = (await hit(env, `chat-lead:ip:${ip}`, LEADS_PER_IP, DAY)) && (await hit(env, `chat-lead:v:${visitor}`, LEADS_PER_VISITOR, DAY));
  if (!allowed) return json({ error: 'limit' }, 429);

  const page = chatPage(body.page);
  const program = chatProgram(body.slug);
  const { notified } = await createLead(env, {
    contact,
    message,
    page,
    slug: program?.slug ?? null,
    lang: chatLang(body.lang),
    userId: user?.id ?? null,
  });
  return json({ ok: true, notified: notified > 0 });
};
