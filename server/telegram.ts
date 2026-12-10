import type { Env } from './env';
import { hmacHex, safeEqual } from './crypto';
import { nowSec } from './db';
import { fetchT } from './http';
import { hit } from './ratelimit';

/**
 * Уведомления в Telegram: о покупках и о вопросах с сайта (Лиле) и о сбоях (тому, кто следит за сайтом).
 * Бот один, ключ в секрете TELEGRAM_BOT_TOKEN. Получатели лежат в таблице notify_chats и выбираются в админке:
 * человек нажимает у бота «Старт», бот отвечает и запоминает чат (telegram_seen, вебхук /api/telegram/webhook),
 * админ видит его в списке и подключает. Вебхук, описание, команды, имя, фото и кнопку «Админка» бот получает
 * в setupBot: на боевом сайте сам при открытии админки, если вебхук ещё не наш, и по кнопке в админке.
 * Без ключа или без получателей уведомления молча не уходят. Ошибки Telegram никогда не ломают оплату и вход.
 */

const API = 'https://api.telegram.org';

export class TelegramError extends Error {}

export type NotifyKind = 'purchases' | 'alerts' | 'questions' | 'chat';

export interface NotifyChat {
  chat_id: string;
  title: string;
  purchases: number;
  alerts: number;
  /** Вопросы из чата-помощника, которые посетительница передала Лиле. */
  questions: number;
  /** Разговоры с чатом-помощником: вопрос и начало ответа (с 05.12.2026). */
  chat: number;
  created_at: number;
}

/**
 * Ключ бота из секрета. При вставке в Терминал туда может попасть лишнее: пробел, кавычки, «bot» перед ключом
 * или всё сообщение BotFather целиком (05.12.2026 так и вышло: Telegram отвечал «Not Found»). Поэтому из записанного
 * текста берётся то, что похоже на ключ: число, двоеточие и буквы, цифры, «_» или «-». Нет такого: бот не настроен.
 */
export function botToken(env: Env): string | null {
  const m = (env.TELEGRAM_BOT_TOKEN ?? '').match(/\d+:[A-Za-z0-9_-]{8,}/);
  return m ? m[0] : null;
}

/** Секрет задан, но ключа в нём не нашлось: админка скажет об этом прямо. */
export function botTokenMalformed(env: Env): boolean {
  return Boolean(env.TELEGRAM_BOT_TOKEN) && !botToken(env);
}

export function telegramConfigured(env: Env): boolean {
  return Boolean(botToken(env));
}

/** Вызов Bot API. Адрес с ключом в ошибки и в лог не попадает. */
export async function telegramCall<T>(env: Env, method: string, body: Record<string, unknown> = {}): Promise<T> {
  const token = botToken(env);
  if (!token) throw new TelegramError('not_configured');
  let res: Response;
  try {
    res = await fetchT(
      `${API}/bot${token}/${method}`,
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
  const { results } = await env.DB.prepare('SELECT chat_id, title, purchases, alerts, questions, chat, created_at FROM notify_chats ORDER BY created_at').all<NotifyChat>();
  return results;
}

/** questions не задан: вопросы с сайта получает тот, кто получает покупки; chat не задан: как questions. */
export async function saveChat(
  env: Env,
  chatId: string,
  title: string,
  purchases: boolean,
  alerts: boolean,
  questions: boolean = purchases,
  chat: boolean = questions,
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO notify_chats (chat_id, title, purchases, alerts, questions, chat, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
     ON CONFLICT(chat_id) DO UPDATE SET title = ?2, purchases = ?3, alerts = ?4, questions = ?5, chat = ?6`,
  )
    .bind(chatId, title.slice(0, 120), purchases ? 1 : 0, alerts ? 1 : 0, questions ? 1 : 0, chat ? 1 : 0, nowSec())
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

export interface TgChat {
  id: number;
  type: string;
  title?: string;
  first_name?: string;
  last_name?: string;
  username?: string;
}

/** Кто нажал у бота «Старт», написал ему или добавил его в группу: из этих чатов админ выбирает получателя. */
export async function recentChats(env: Env): Promise<ChatCandidate[]> {
  const { results } = await env.DB.prepare(
    'SELECT chat_id, title, username FROM telegram_seen ORDER BY last_seen DESC LIMIT 50',
  ).all<{ chat_id: string; title: string; username: string | null }>();
  return results.map((r) => ({ chatId: r.chat_id, title: r.title, username: r.username }));
}

/** Запомнить чат, который написал боту (вебхук). */
export async function rememberChat(env: Env, chat: TgChat): Promise<void> {
  const title = chat.title ?? ([chat.first_name, chat.last_name].filter(Boolean).join(' ') || String(chat.id));
  await env.DB.prepare(
    `INSERT INTO telegram_seen (chat_id, title, username, last_seen) VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT(chat_id) DO UPDATE SET title = ?2, username = ?3, last_seen = ?4`,
  )
    .bind(String(chat.id), title.slice(0, 120), chat.username ?? null, nowSec())
    .run();
}

/**
 * Секрет вебхука: Telegram присылает его в заголовке X-Telegram-Bot-Api-Secret-Token, чужие запросы без него
 * отклоняются. Выводится из AUTH_SECRET, отдельный секрет заводить не нужно.
 */
export function webhookSecret(env: Env): Promise<string> {
  return hmacHex(env.AUTH_SECRET, 'telegram-webhook');
}

export async function webhookAuthorized(env: Env, header: string | null): Promise<boolean> {
  if (!header) return false;
  return safeEqual(header, await webhookSecret(env));
}

export function webhookUrl(origin: string): string {
  return `${origin}/api/telegram/webhook`;
}

/** Профиль бота: что видно в Telegram до «Старт» и в карточке бота. Без длинных тире, на «ты». */
export const BOT_PROFILE = {
  name: 'LILY уведомления',
  description:
    'Служебный бот сайта lily.coach, где Лиля Лесик продаёт видеопрограммы тренировок. ' +
    'Присылает команде уведомления: новые покупки, вопросы, которые посетительницы передали Лиле с сайта, и сбои на сайте. ' +
    'Нажми «Старт», и администратор сможет подключить этот чат.',
  shortDescription: 'Уведомления сайта lily.coach: покупки, вопросы с сайта и сбои.',
  commands: [
    { command: 'start', description: 'Подключён ли чат и что сюда приходит' },
    { command: 'help', description: 'Что умеет бот' },
  ],
  menuButton: 'Админка',
  avatarPath: '/assets/images/bot-avatar.jpg',
};

/** Ответ бота на «Старт», «помощь» и любое сообщение в личке: подключён ли чат и что сюда приходит. */
export async function statusText(env: Env, chatId: string): Promise<string> {
  const chat = (await listChats(env)).find((c) => c.chat_id === chatId);
  if (!chat) {
    return (
      'Привет! Это служебный бот сайта lily.coach. Он присылает уведомления: новые покупки, вопросы, которые посетительницы передали Лиле с сайта, и сбои на сайте.\n\n' +
      'Этот чат пока не подключён. Администратор подключит его в админке: lily.coach/admin, раздел «Уведомления в Telegram». ' +
      'После этого здесь появится сообщение «Готово».'
    );
  }
  const kinds = [
    chat.purchases ? 'покупки' : '',
    chat.questions ? 'вопросы с сайта' : '',
    chat.chat ? 'разговоры с помощником' : '',
    chat.alerts ? 'сбои на сайте' : '',
  ].filter(Boolean);
  return (
    'Этот чат подключён к уведомлениям lily.coach.\n' +
    (kinds.length ? `Сюда приходят: ${kinds.join(', ')}.` : 'Сейчас сюда ничего не приходит: все виды уведомлений выключены.') +
    '\nЧто именно приходит, меняют в админке: lily.coach/admin.'
  );
}

/** Загрузка фото бота: Bot API принимает только новый файл JPG через multipart. */
async function setProfilePhoto(env: Env, jpg: Blob): Promise<void> {
  const token = botToken(env);
  if (!token) throw new TelegramError('not_configured');
  const form = new FormData();
  form.append('photo', JSON.stringify({ type: 'static', photo: 'attach://avatar' }));
  form.append('avatar', jpg, 'avatar.jpg');
  let res: Response;
  try {
    res = await fetchT(`${API}/bot${token}/setMyProfilePhoto`, { method: 'POST', body: form }, 15000);
  } catch {
    throw new TelegramError('telegram unreachable');
  }
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
  if (!res.ok || !data.ok) throw new TelegramError(data.description ?? `telegram ${res.status}`);
}

export interface SetupResult {
  webhook: boolean;
  profile: boolean;
  photo: boolean;
  menu: boolean;
  errors: string[];
}

/**
 * Настраивает бота: вебхук на этот сайт, имя, описание, команды, кнопку «Админка» (мини-приложение: открывает
 * lily.coach/admin внутри Telegram) и фото из assets. Вебхук обязателен, остальное по возможности: ошибка одного
 * шага не мешает другим. avatar: JPG фото бота (берётся из статики сайта).
 */
export async function setupBot(env: Env, origin: string, avatar: Blob | null): Promise<SetupResult> {
  const result: SetupResult = { webhook: false, profile: false, photo: false, menu: false, errors: [] };
  await telegramCall(env, 'setWebhook', {
    url: webhookUrl(origin),
    secret_token: await webhookSecret(env),
    allowed_updates: ['message', 'my_chat_member'],
    max_connections: 5,
  });
  result.webhook = true;
  const step = async (name: string, fn: () => Promise<unknown>): Promise<boolean> => {
    try {
      await fn();
      return true;
    } catch (err) {
      result.errors.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  };
  const named = await step('name', () => telegramCall(env, 'setMyName', { name: BOT_PROFILE.name }));
  const described = await step('description', () => telegramCall(env, 'setMyDescription', { description: BOT_PROFILE.description }));
  const short = await step('short', () => telegramCall(env, 'setMyShortDescription', { short_description: BOT_PROFILE.shortDescription }));
  const commands = await step('commands', () => telegramCall(env, 'setMyCommands', { commands: BOT_PROFILE.commands }));
  result.profile = named && described && short && commands;
  result.menu = await step('menu', () =>
    telegramCall(env, 'setChatMenuButton', {
      menu_button: { type: 'web_app', text: BOT_PROFILE.menuButton, web_app: { url: `${origin}/admin/` } },
    }),
  );
  if (avatar) result.photo = await step('photo', () => setProfilePhoto(env, avatar));
  else result.errors.push('photo: no avatar file');
  return result;
}

/** Фото бота из статики сайта (JPG); на Pages через привязку ASSETS, иначе по адресу сайта. */
export async function loadAvatar(env: Env & { ASSETS?: Fetcher }, origin: string): Promise<Blob | null> {
  const url = new URL(BOT_PROFILE.avatarPath, origin);
  try {
    const res = env.ASSETS ? await env.ASSETS.fetch(new Request(url)) : await fetch(url);
    if (!res.ok) return null;
    return new Blob([await res.arrayBuffer()], { type: 'image/jpeg' });
  } catch {
    return null;
  }
}

/**
 * Бот настраивает себя сам на боевом сайте: проверка «сайт жив» (/api/health, Worker lily-monitor раз в 15 минут) зовёт это не чаще раза
 * в 10 минут; если вебхук бота не на этот сайт (новый ключ, новый бот, сбой), настройка проходит заново.
 * Не бросает ошибок: о неудаче пишет в лог и в «Сбои» (если есть кому).
 */
export async function ensureBot(env: Env & { ASSETS?: Fetcher }, origin: string): Promise<SetupResult | null> {
  if (env.APP_ENV !== 'production' || !telegramConfigured(env)) return null;
  try {
    if (!(await hit(env, 'telegram:ensure', 1, 600))) return null;
    if (await webhookReady(env, origin)) return null;
    const result = await setupBot(env, origin, await loadAvatar(env, origin));
    console.log('[telegram] bot set up', JSON.stringify(result));
    return result;
  } catch (err) {
    console.warn('[telegram] ensure failed', String(err));
    return null;
  }
}

/** Задан ли у бота вебхук на этот сайт. */
export async function webhookReady(env: Env, origin: string): Promise<boolean> {
  const info = await telegramCall<{ url?: string }>(env, 'getWebhookInfo');
  return info.url === webhookUrl(origin);
}
