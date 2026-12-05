import type { Env } from '../../../server/env';
import { json } from '../../../server/http';
import { rememberChat, statusText, telegramConfigured, webhookAuthorized, type TgChat } from '../../../server/telegram';

/**
 * Вебхук бота уведомлений (с 05.12.2026). Telegram присылает сюда сообщения боту и добавление бота в группу.
 * Запрос без верного X-Telegram-Bot-Api-Secret-Token (server/telegram.ts, webhookSecret) отклоняется.
 * Чат запоминается (telegram_seen): из этого списка админ подключает получателей.
 * В личке бот отвечает на любое сообщение, в группе только на /start и /help. Ответ уходит прямо в ответе вебхука
 * (Telegram выполняет метод из тела ответа), без отдельного запроса к Bot API.
 */

interface Update {
  message?: { chat?: TgChat; text?: string };
  my_chat_member?: { chat?: TgChat };
}

const COMMAND = /^\/(start|help)(@\w+)?(\s|$)/i;

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!telegramConfigured(env)) return json({ error: 'not_configured' }, 503);
  if (!(await webhookAuthorized(env, request.headers.get('x-telegram-bot-api-secret-token')))) {
    return json({ error: 'forbidden' }, 401);
  }
  const update = (await request.json().catch(() => null)) as Update | null;
  const chat = update?.message?.chat ?? update?.my_chat_member?.chat;
  if (!chat || typeof chat.id !== 'number') return json({ ok: true });

  await rememberChat(env, chat);

  const text = update?.message?.text ?? '';
  const isPrivate = chat.type === 'private';
  if (!update?.message || (!isPrivate && !COMMAND.test(text))) return json({ ok: true });

  return json({
    method: 'sendMessage',
    chat_id: chat.id,
    text: await statusText(env, String(chat.id)),
    link_preview_options: { is_disabled: true },
  });
};
