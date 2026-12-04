import type { Env } from '../../../server/env';
import { json, readJson } from '../../../server/http';
import { requireAdmin } from '../../../server/admin';
import {
  botInfo,
  listChats,
  recentChats,
  removeChat,
  saveChat,
  sendMessage,
  telegramConfigured,
  TelegramError,
} from '../../../server/telegram';

/**
 * Уведомления в Telegram, только для админов.
 * GET → { configured, bot: { username, name } | null, chats: [{ chatId, title, purchases, alerts, questions }], candidates: [{ chatId, title, username }], error? }.
 *   candidates: кто недавно написал боту и ещё не подключён.
 * POST { action: 'add' | 'set' | 'remove' | 'test', chatId, purchases?, alerts?, questions? } → { ok: true }.
 *   questions: вопросы из чата-помощника; не задан = как purchases.
 *   add: чат должен быть среди candidates; ему уходит приветствие. 400 unknown_chat, 502 telegram_error, 503 not_configured.
 */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const admin = await requireAdmin(env, request);
  if (admin instanceof Response) return admin;

  const chats = (await listChats(env)).map((c) => ({
    chatId: c.chat_id,
    title: c.title,
    purchases: c.purchases === 1,
    alerts: c.alerts === 1,
    questions: c.questions === 1,
  }));
  if (!telegramConfigured(env)) return json({ configured: false, bot: null, chats, candidates: [] });
  try {
    const [bot, recent] = await Promise.all([botInfo(env), recentChats(env)]);
    const connected = new Set(chats.map((c) => c.chatId));
    return json({ configured: true, bot, chats, candidates: recent.filter((c) => !connected.has(c.chatId)) });
  } catch (err) {
    return json({ configured: true, bot: null, chats, candidates: [], error: err instanceof TelegramError ? err.message : 'telegram_error' });
  }
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const admin = await requireAdmin(env, request);
  if (admin instanceof Response) return admin;
  if (!telegramConfigured(env)) return json({ error: 'not_configured' }, 503);

  const body = await readJson<{ action: string; chatId: string; purchases: boolean; alerts: boolean; questions: boolean }>(request);
  const chatId = typeof body.chatId === 'string' && /^-?\d{1,20}$/.test(body.chatId) ? body.chatId : null;
  if (!chatId) return json({ error: 'invalid_chat' }, 400);
  const known = (await listChats(env)).find((c) => c.chat_id === chatId);

  try {
    if (body.action === 'add') {
      const candidate = (await recentChats(env)).find((c) => c.chatId === chatId);
      if (!candidate) return json({ error: 'unknown_chat' }, 400);
      const purchases = body.purchases !== false;
      const alerts = body.alerts === true;
      await sendMessage(env, chatId, 'Готово. Сюда будут приходить уведомления lily.coach.');
      const questions = typeof body.questions === 'boolean' ? body.questions : purchases;
      await saveChat(env, chatId, candidate.username ? `${candidate.title} (@${candidate.username})` : candidate.title, purchases, alerts, questions);
      return json({ ok: true });
    }
    if (!known) return json({ error: 'unknown_chat' }, 400);
    if (body.action === 'set') {
      // Старая админка в кеше браузера вопросов не присылает: тогда оставляем, как было
      const questions = typeof body.questions === 'boolean' ? body.questions : known.questions === 1;
      await saveChat(env, chatId, known.title, body.purchases === true, body.alerts === true, questions);
      return json({ ok: true });
    }
    if (body.action === 'remove') {
      await removeChat(env, chatId);
      return json({ ok: true });
    }
    if (body.action === 'test') {
      await sendMessage(env, chatId, 'Проверка: уведомления lily.coach доходят.');
      return json({ ok: true });
    }
    return json({ error: 'invalid_action' }, 400);
  } catch (err) {
    if (err instanceof TelegramError) return json({ error: 'telegram_error', detail: err.message }, 502);
    throw err;
  }
};
