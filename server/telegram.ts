import type { Env } from './env';
import { nowSec } from './db';
import { fetchT } from './http';
import { hit } from './ratelimit';

/**
 * Уведомления в Telegram: о покупках и о вопросах с сайта (Лиле) и о сбоях (тому, кто следит за сайтом).
 * Бот один, ключ в секрете TELEGRAM_BOT_TOKEN. Получатели лежат в таблице notify_chats и выбираются в админке:
 * человек пишет боту любое сообщение, админ видит его в списке и подключает.
 * Без ключа или без получателей уведомления молча не уходят. Ошибки Telegram никогда не ломают оплату и вход.
 */

const API = 'https://api.telegram.org';

export class TelegramError extends Error {}

export type NotifyKind = 'purchases' | 'alerts' | 'questions';

export interface NotifyChat {
  chat_id: string;
  title: string;
  purchases: number;
  alerts: number;
  /** Вопросы из чата-помощника, которые посетительница передала Лиле. */
  questions: number;
  created_at: number;
}

export function telegramConfigured(env: Env): boolean {
  return Boolean(env.TELEGRAM_BOT_TOKEN);
}

/** Вызов Bot API. Адрес с ключом в ошибки и в лог не попадает. */
export async function telegramCall<T>(env: Env, method: string, body: Record<string, unknown> = {}): Promise<T> {
  if (!env.TELEGRAM_BOT_TOKEN) throw new TelegramError('not_configured');
  let res: Response;
  try {
    res = await fetchT(
      `${API}/bot${env.TELEGRAM_BOT_TOKEN}/${method}`,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
      8000,
    );
  } catch {
    throw new TelegramError('telegram unreachable');
  }
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string };
  if (!res.ok || !data.ok) throw new TelegramError(data.description ?? `telegram ${res.status}`);
  return data.result as T;
}

export function sendMessage(env: Env, chatId: string, text: string): Promise<unknown> {
  return telegramCall(env, 'sendMessage', { chat_id: chatId, text, link_preview_options: { is_disabled: true } });
}

export async function listChats(env: Env): Promise<NotifyChat[]> {
  const { results } = await env.DB.prepare('SELECT chat_id, title, purchases, alerts, questions, created_at FROM notify_chats ORDER BY created_at').all<NotifyChat>();
  return results;
}

/** questions не задан: вопросы с сайта получает тот, кто получает покупки. */
export async function saveChat(
  env: Env,
  chatId: string,
  title: string,
  purchases: boolean,
  alerts: boolean,
  questions: boolean = purchases,
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO notify_chats (chat_id, title, purchases, alerts, questions, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
     ON CONFLICT(chat_id) DO UPDATE SET title = ?2, purchases = ?3, alerts = ?4, questions = ?5`,
  )
    .bind(chatId, title.slice(0, 120), purchases ? 1 : 0, alerts ? 1 : 0, questions ? 1 : 0, nowSec())
    .run();
}

export async function removeChat(env: Env, chatId: string): Promise<void> {
  await env.DB.prepare('DELETE FROM notify_chats WHERE chat_id = ?').bind(chatId).run();
}

/** Не боевая среда помечается, чтобы тестовая покупка не выглядела настоящей. */
function envMark(env: Env): string {
  return env.APP_ENV === 'production' ? '' : `[${env.APP_ENV ?? 'test'}] `;
}

/** Рассылает текст подписанным чатам. Возвращает, скольким дошло. Не бросает ошибок. */
export async function notify(env: Env, kind: NotifyKind, text: string): Promise<number> {
  if (!telegramConfigured(env)) return 0;
  let sent = 0;
  try {
    const chats = (await listChats(env)).filter((c) => c[kind] === 1);
    for (const chat of chats) {
      try {
        await sendMessage(env, chat.chat_id, envMark(env) + text);
        sent += 1;
      } catch (err) {
        console.warn('[telegram] send failed', kind, String(err));
      }
    }
  } catch (err) {
    console.warn('[telegram] notify failed', String(err));
  }
  return sent;
}

/**
 * Сбой, о котором должен узнать человек: пишет в лог и в чаты «сбои».
 * Один и тот же сбой (key) шлётся не чаще раза в десять минут, чтобы поломка не завалила сообщениями.
 */
export async function alert(env: Env, key: string, text: string): Promise<void> {
  console.error(`[alert] ${key}: ${text}`);
  if (!telegramConfigured(env)) return;
  try {
    if (!(await hit(env, `alert:${key}`, 1, 600))) return;
    await notify(env, 'alerts', `Сбой на lily.coach\n${text}`);
  } catch (err) {
    console.warn('[telegram] alert failed', String(err));
  }
}

export interface BotInfo {
  username: string;
  name: string;
}

export async function botInfo(env: Env): Promise<BotInfo> {
  const me = await telegramCall<{ username?: string; first_name?: string }>(env, 'getMe');
  return { username: me.username ?? '', name: me.first_name ?? '' };
}

export interface ChatCandidate {
  chatId: string;
  title: string;
  username: string | null;
}

interface TgChat {
  id: number;
  type: string;
  title?: string;
  first_name?: string;
  last_name?: string;
  username?: string;
}

/** Кто недавно писал боту (или куда его добавили): из этих чатов админ выбирает получателя. */
export async function recentChats(env: Env): Promise<ChatCandidate[]> {
  const updates = await telegramCall<Array<{ message?: { chat?: TgChat }; my_chat_member?: { chat?: TgChat } }>>(env, 'getUpdates', {
    limit: 100,
    timeout: 0,
    allowed_updates: ['message', 'my_chat_member'],
  });
  const seen = new Map<string, ChatCandidate>();
  for (const u of updates) {
    const chat = u.message?.chat ?? u.my_chat_member?.chat;
    if (!chat) continue;
    const title = chat.title ?? [chat.first_name, chat.last_name].filter(Boolean).join(' ') ?? '';
    seen.set(String(chat.id), { chatId: String(chat.id), title: title || String(chat.id), username: chat.username ?? null });
  }
  return [...seen.values()];
}
