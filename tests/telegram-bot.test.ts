// Бот уведомлений отвечает сам (05.12.2026): вебхук /api/telegram/webhook, ответ на «Старт», список написавших
// для админки, настройка профиля бота (вебхук, имя, описание, команды, кнопка «Админка», фото).
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onRequestPost as tgWebhook } from '../functions/api/telegram/webhook';
import { onRequestGet as telegramGet, onRequestPost as telegramPost } from '../functions/api/admin/telegram';
import { onRequestGet as health } from '../functions/api/health';
import { BOT_PROFILE, saveChat, webhookSecret } from '../server/telegram';
import type { Env } from '../server/env';
import { call, loginAs } from './helpers';

const E = env as unknown as Env;
const TG = { TELEGRAM_BOT_TOKEN: '123:test-token' };
const ORIGIN = 'https://cabinet.lily-smart-fitness.pages.dev';
const ASSETS = {
  async fetch(): Promise<Response> {
    return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), { headers: { 'content-type': 'image/jpeg' } });
  },
};

interface NetCall {
  path: string;
  json: any;
  raw: string;
}

let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
});

beforeEach(async () => {
  await env.DB.prepare('DELETE FROM notify_chats').run();
  await env.DB.prepare('DELETE FROM telegram_seen').run();
});

/** Подменяет запросы к api.telegram.org; webhookUrl: что вернуть на getWebhookInfo. */
function mockTelegram(webhookUrl = '') {
  const calls: NetCall[] = [];
  const original = globalThis.fetch;
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input as RequestInfo, init);
    const url = new URL(req.url);
    if (url.hostname !== 'api.telegram.org') return original(input as RequestInfo, init);
    const raw = await req.text();
    let json: any = null;
    try {
      json = JSON.parse(raw);
    } catch {
      json = null;
    }
    calls.push({ path: url.pathname, json, raw });
    let result: unknown = true;
    if (url.pathname.endsWith('/getMe')) result = { username: 'lily_notify_bot', first_name: 'LILY уведомления' };
    if (url.pathname.endsWith('/getWebhookInfo')) result = { url: webhookUrl };
    return new Response(JSON.stringify({ ok: true, result }), { headers: { 'content-type': 'application/json' } });
  });
  restore = () => spy.mockRestore();
  return calls;
}

async function update(body: unknown, secret?: string | null) {
  const token = secret === undefined ? await webhookSecret(E) : secret;
  return call(tgWebhook, {
    path: '/api/telegram/webhook',
    rawBody: JSON.stringify(body),
    headers: token ? { 'x-telegram-bot-api-secret-token': token } : {},
    env: TG,
  });
}

const lily = { id: 111, type: 'private', first_name: 'Лиля', last_name: 'Лесик', username: 'LilyLesik' };

describe('вебхук бота', () => {
  it('без секрета или с чужим секретом: 401, чат не запоминается', async () => {
    expect((await update({ message: { chat: lily, text: '/start' } }, null)).status).toBe(401);
    expect((await update({ message: { chat: lily, text: '/start' } }, 'wrong')).status).toBe(401);
    const { results } = await env.DB.prepare('SELECT * FROM telegram_seen').all();
    expect(results).toHaveLength(0);
  });

  it('«Старт» в личке: бот отвечает, что чат не подключён, и запоминает его для админки', async () => {
    const res = await update({ message: { chat: lily, text: '/start' } });
    expect(res.status).toBe(200);
    const body = await res.json<any>();
    expect(body).toMatchObject({ method: 'sendMessage', chat_id: 111 });
    expect(body.text).toContain('Этот чат пока не подключён');
    expect(body.text).toContain('lily.coach/admin');
    const row = await env.DB.prepare('SELECT title, username FROM telegram_seen WHERE chat_id = ?').bind('111').first();
    expect(row).toEqual({ title: 'Лиля Лесик', username: 'LilyLesik' });
  });

  it('подключённый чат: бот перечисляет, что сюда приходит', async () => {
    await saveChat(E, '111', 'Лиля', true, false, true);
    const body = await (await update({ message: { chat: lily, text: 'привет' } })).json<any>();
    expect(body.text).toContain('Этот чат подключён');
    expect(body.text).toContain('Сюда приходят: покупки, вопросы с сайта, разговоры с помощником.');
  });

  it('группа: на обычные сообщения бот молчит, на /start отвечает; добавление в группу запоминается', async () => {
    const group = { id: -1001, type: 'supergroup', title: 'Команда Лили' };
    expect(await (await update({ my_chat_member: { chat: group } })).json()).toEqual({ ok: true });
    expect(await (await update({ message: { chat: group, text: 'всем привет' } })).json()).toEqual({ ok: true });
    const reply = await (await update({ message: { chat: group, text: '/start@lily_notify_bot' } })).json<any>();
    expect(reply).toMatchObject({ method: 'sendMessage', chat_id: -1001 });
    const row = await env.DB.prepare('SELECT title FROM telegram_seen WHERE chat_id = ?').bind('-1001').first();
    expect(row).toEqual({ title: 'Команда Лили' });
  });
});

describe('админка и бот', () => {
  it('в «Написали боту» те, кто нажал «Старт»; подключённые оттуда пропадают', async () => {
    mockTelegram();
    const boss = await loginAs('boss@example.com');
    await update({ message: { chat: lily, text: '/start' } });
    await update({ message: { chat: { id: 222, type: 'private', first_name: 'Михаил' }, text: '/start' } });
    const first = await (await call(telegramGet, { cookie: boss.cookie, env: TG })).json<any>();
    expect(first.bot).toEqual({ username: 'lily_notify_bot', name: 'LILY уведомления' });
    expect(first.setup).toBeUndefined();
    expect([...first.candidates].sort((a: any, b: any) => a.chatId.localeCompare(b.chatId))).toEqual([
      { chatId: '111', title: 'Лиля Лесик', username: 'LilyLesik' },
      { chatId: '222', title: 'Михаил', username: null },
    ]);
    expect((await call(telegramPost, { cookie: boss.cookie, env: TG, body: { action: 'add', chatId: '111' } })).status).toBe(200);
    const second = await (await call(telegramGet, { cookie: boss.cookie, env: TG })).json<any>();
    expect(second.candidates.map((c: any) => c.chatId)).toEqual(['222']);
  });

  it('«Обновить профиль бота»: вебхук с секретом, имя, описание, команды, кнопка «Админка», фото', async () => {
    const calls = mockTelegram();
    const boss = await loginAs('boss@example.com');
    const res = await call(telegramPost, { cookie: boss.cookie, env: { ...TG, ASSETS } as Partial<Env>, body: { action: 'setup' } });
    expect(res.status).toBe(200);
    expect((await res.json<any>()).setup).toEqual({ webhook: true, profile: true, photo: true, menu: true, errors: [] });
    const by = (m: string) => calls.find((c) => c.path.endsWith(`/${m}`));
    expect(by('setWebhook')!.json).toMatchObject({
      url: `${ORIGIN}/api/telegram/webhook`,
      secret_token: await webhookSecret(E),
      allowed_updates: ['message', 'my_chat_member'],
    });
    expect(by('setMyName')!.json).toEqual({ name: BOT_PROFILE.name });
    expect(by('setMyDescription')!.json.description).toBe(BOT_PROFILE.description);
    expect(by('setMyShortDescription')!.json.short_description).toBe(BOT_PROFILE.shortDescription);
    expect(by('setMyCommands')!.json.commands.map((c: any) => c.command)).toEqual(['start', 'help']);
    expect(by('setChatMenuButton')!.json.menu_button).toEqual({ type: 'web_app', text: 'Админка', web_app: { url: `${ORIGIN}/admin/` } });
    // фото уходит multipart: поле photo ссылается на приложенный файл
    expect(by('setMyProfilePhoto')!.raw).toContain('attach://avatar');
    for (const t of [BOT_PROFILE.description, BOT_PROFILE.shortDescription, BOT_PROFILE.name]) expect(t).not.toContain('—');
    expect(BOT_PROFILE.description.length).toBeLessThanOrEqual(512);
    expect(BOT_PROFILE.shortDescription.length).toBeLessThanOrEqual(120);
  });

  it('боевой сайт: админка сама настраивает бота, если вебхук не на этот сайт, и не трогает, если на этот', async () => {
    let calls = mockTelegram('');
    const boss = await loginAs('boss@example.com');
    const prodEnv = { ...TG, APP_ENV: 'production', ASSETS } as Partial<Env>;
    const first = await (await call(telegramGet, { cookie: boss.cookie, env: prodEnv })).json<any>();
    expect(first.setup).toMatchObject({ webhook: true });
    expect(calls.some((c) => c.path.endsWith('/setWebhook'))).toBe(true);
    restore?.();
    calls = mockTelegram(`${ORIGIN}/api/telegram/webhook`);
    const second = await (await call(telegramGet, { cookie: boss.cookie, env: prodEnv })).json<any>();
    expect(second.setup).toBeUndefined();
    expect(calls.some((c) => c.path.endsWith('/setWebhook'))).toBe(false);
  });

  it('не боевая среда: сама бота не трогает (один ключ на две среды перетягивал бы вебхук)', async () => {
    const calls = mockTelegram('');
    const boss = await loginAs('boss@example.com');
    await call(telegramGet, { cookie: boss.cookie, env: TG });
    expect(calls.some((c) => c.path.endsWith('/setWebhook'))).toBe(false);
  });
});

describe('бот настраивается сам через проверку «сайт жив»', () => {
  it('боевой сайт: /api/health настраивает бота, если вебхук не на этот сайт; не чаще раза в 10 минут', async () => {
    await env.DB.prepare("DELETE FROM rate_limits").run();
    let calls = mockTelegram('');
    const prodEnv = { ...TG, APP_ENV: 'production', ASSETS } as Partial<Env>;
    expect((await call(health, { path: '/api/health', env: prodEnv })).status).toBeLessThan(600);
    expect(calls.some((c) => c.path.endsWith('/setWebhook'))).toBe(true);
    expect(calls.some((c) => c.path.endsWith('/setMyProfilePhoto'))).toBe(true);
    restore?.();
    calls = mockTelegram('');
    await call(health, { path: '/api/health', env: prodEnv });
    expect(calls).toHaveLength(0);
  });

  it('не боевая среда или без ключа: бота не трогает', async () => {
    await env.DB.prepare("DELETE FROM rate_limits").run();
    const calls = mockTelegram('');
    await call(health, { path: '/api/health', env: TG });
    await call(health, { path: '/api/health', env: { APP_ENV: 'production' } as Partial<Env> });
    expect(calls).toHaveLength(0);
  });
});

describe('ключ бота с лишним текстом', () => {
  it('пробелы, кавычки, «bot» и всё сообщение BotFather: сайт берёт из записанного только сам ключ', async () => {
    for (const raw of [
      ' 123456:AAH-abcdefghijklmnopqrstuvwxyz0123 ',
      '"123456:AAH-abcdefghijklmnopqrstuvwxyz0123"',
      'bot123456:AAH-abcdefghijklmnopqrstuvwxyz0123',
      'Done! Use this token to access the HTTP API:\n123456:AAH-abcdefghijklmnopqrstuvwxyz0123\nKeep your token secure',
    ]) {
      const calls = mockTelegram();
      const res = await update({ message: { chat: lily, text: '/start' } });
      expect(res.status).toBe(200);
      const boss = await loginAs('boss@example.com');
      await call(telegramGet, { cookie: boss.cookie, env: { TELEGRAM_BOT_TOKEN: raw } as Partial<Env> });
      expect(calls.length).toBeGreaterThan(0);
      for (const c of calls) expect(c.path.startsWith('/bot123456:AAH-abcdefghijklmnopqrstuvwxyz0123/'), raw).toBe(true);
      restore?.();
      restore = null;
    }
  });

  it('в секрете нет ничего похожего на ключ: админка так и говорит, в Telegram не ходим', async () => {
    const calls = mockTelegram();
    const boss = await loginAs('boss@example.com');
    const body = await (await call(telegramGet, { cookie: boss.cookie, env: { TELEGRAM_BOT_TOKEN: 'не тот текст' } as Partial<Env> })).json<any>();
    expect(body).toMatchObject({ configured: true, bot: null, error: 'ключ бота записан неверно, запиши его заново' });
    expect(calls).toHaveLength(0);
  });
});
