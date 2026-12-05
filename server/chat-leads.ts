import type { Env } from './env';
import { nowSec } from './db';
import { normalizeEmail } from './http';
import { catalog } from './catalog';
import { notify } from './telegram';
import type { ChatLang, ChatPage } from './chat';

/**
 * Вопрос Лиле из окна чата. Посетительница на сайте анонимна, поэтому форма просит, как с ней связаться
 * (email или ник в Telegram), и текст вопроса. Лиле уходит только то, что написано в форме, и страница,
 * с которой спросили. Вопрос сохраняется в chat_leads (виден в админке) и уходит в Telegram получателям «Вопросы».
 */

export const MAX_LEAD_CHARS = 1000;
/** Вопросов Лиле в день от одной посетительницы. */
export const LEADS_PER_VISITOR = 2;
/** И с одного адреса (за ним может быть несколько человек). */
export const LEADS_PER_IP = 6;

export interface Contact {
  kind: 'email' | 'telegram';
  value: string;
}

/** «anna@example.com» → email; «@anna_fit», «t.me/anna_fit» → ник Telegram; иначе null. */
export function parseContact(raw: unknown): Contact | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value || value.length > 254) return null;
  const email = normalizeEmail(value);
  if (email) return { kind: 'email', value: email };
  const nick = value.replace(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\//i, '').replace(/^@/, '');
  return /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(nick) ? { kind: 'telegram', value: nick } : null;
}

export interface LeadInput {
  contact: Contact;
  message: string;
  page: ChatPage;
  slug: string | null;
  lang: ChatLang;
  userId: string | null;
}

export const PAGE_NAMES: Record<ChatPage, string> = {
  home: 'главная',
  program: 'страница программы',
  programs: 'список программ',
  account: 'кабинет',
  free: 'бесплатный урок',
  other: 'сайт',
};

/** Текст сообщения для Telegram. */
export function leadText(lead: LeadInput): string {
  const program = lead.slug ? catalog.categories.find((c) => c.slug === lead.slug)?.title.ru : null;
  const where = program ? `программа «${program}»` : PAGE_NAMES[lead.page];
  const contact = lead.contact.kind === 'telegram' ? `@${lead.contact.value} (https://t.me/${lead.contact.value})` : lead.contact.value;
  return [
    'Вопрос с сайта',
    `Откуда: ${where}${lead.lang === 'en' ? ', английская версия' : ''}`,
    `Ответить: ${contact}`,
    '',
    lead.message,
  ].join('\n');
}

/** Сохраняет вопрос и шлёт его в Telegram. notified: скольким чатам дошло (0 = вопрос только в админке). */
export async function createLead(env: Env, lead: LeadInput): Promise<{ id: string; notified: number }> {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO chat_leads (id, contact, contact_kind, message, page, slug, locale, user_id, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
  )
    .bind(id, lead.contact.value, lead.contact.kind, lead.message, lead.page, lead.slug, lead.lang, lead.userId, nowSec())
    .run();
  const notified = await notify(env, 'questions', leadText(lead));
  if (notified) await env.DB.prepare('UPDATE chat_leads SET notified = ?2 WHERE id = ?1').bind(id, notified).run();
  return { id, notified };
}

export interface LeadRow {
  id: string;
  contact: string;
  contact_kind: 'email' | 'telegram';
  message: string;
  page: string;
  slug: string | null;
  locale: string;
  status: 'new' | 'done';
  notified: number;
  created_at: number;
  /** Почта кабинета, если посетительница была вошедшей. */
  user_email: string | null;
}

/** Последние вопросы, новые сверху. */
export async function listLeads(env: Env, limit = 100): Promise<LeadRow[]> {
  const { results } = await env.DB.prepare(
    `SELECT l.id, l.contact, l.contact_kind, l.message, l.page, l.slug, l.locale, l.status, l.notified, l.created_at, u.email AS user_email
     FROM chat_leads l LEFT JOIN users u ON u.id = l.user_id
     ORDER BY l.created_at DESC, l.id LIMIT ?`,
  )
    .bind(limit)
    .all<LeadRow>();
  return results;
}

/** Отметка «отвечено» и обратно. false: такого вопроса нет. */
export async function setLeadStatus(env: Env, id: string, status: 'new' | 'done'): Promise<boolean> {
  const res = await env.DB.prepare('UPDATE chat_leads SET status = ?2 WHERE id = ?1').bind(id, status).run();
  return (res.meta.changes ?? 0) > 0;
}
