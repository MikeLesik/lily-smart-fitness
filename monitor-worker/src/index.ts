/**
 * Worker lily-monitor: часы и сторож lily.coach. Запускается только по расписанию (раз в 15 минут), своего адреса нет.
 * Зачем отдельный Worker: у Pages Functions расписания нет, а расписание GitHub срабатывало 1–4 раза в сутки
 * вместо раза в 15 минут (разбор 10.12.2026). Логика в monitor.ts, здесь только привязки:
 *   DB     боевая база сайта, из неё читается список получателей «Сбои» (notify_chats), больше ничего;
 *   STATE  KV: что Worker помнит между запусками (идёт ли сбой, кому писать, проверен ли ключ бота);
 *   TELEGRAM_BOT_TOKEN  секрет Worker: тот же ключ бота уведомлений, что у сайта. Записывает владелец.
 *                       Без него Worker остаётся часами для /api/health, а о сбое пишет только в журнал.
 * Отправка идёт тем же кодом, что у сайта (server/telegram.ts): ключ из секрета по образцу, срок на запрос,
 * адрес с ключом в журнал не попадает. Вебхук и профиль бота Worker не трогает.
 */
import type { Env as SiteEnv } from '../../server/env';
import { botToken, listChats, sendMessage, telegramCall } from '../../server/telegram';
import { checkAll, parseMemory, targets, tick, type Net, type Ports } from './monitor';

export interface MonitorEnv {
  DB: D1Database;
  STATE: KVNamespace;
  /** https://lily.coach */
  SITE?: string;
  TELEGRAM_BOT_TOKEN?: string;
}

const STATE_KEY = 'state';
/** Метка «пришли пробное сообщение»: wrangler kv key put test 1 (docs/RUNBOOK.md). */
const TEST_KEY = 'test';

const realNet: Net = {
  fetch: (url, init) => fetch(url, init),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export function ports(env: MonitorEnv, net: Net = realNet): Ports {
  // Сайтовому коду Telegram нужны только база и ключ; сообщения идут без пометки среды, как с боевого сайта.
  const site: SiteEnv = { DB: env.DB, AUTH_SECRET: '', APP_ENV: 'production', TELEGRAM_BOT_TOKEN: env.TELEGRAM_BOT_TOKEN };
  const list = targets((env.SITE ?? 'https://lily.coach').replace(/\/+$/, ''));
  return {
    check: () => checkAll(list, net),
    load: async () => parseMemory(await env.STATE.get(STATE_KEY)),
    save: (memory) => env.STATE.put(STATE_KEY, JSON.stringify(memory)),
    recipients: async () =>
      (await listChats(site))
        .filter((chat) => chat.alerts === 1)
        .map((chat) => String(chat.chat_id))
        .sort(),
    canSend: () => Boolean(botToken(site)),
    send: async (chatId, text) => {
      await sendMessage(site, chatId, text);
    },
    botName: async () => (await telegramCall<{ username?: string }>(site, 'getMe')).username ?? 'бот',
    takeTest: async () => {
      if ((await env.STATE.get(TEST_KEY)) === null) return false;
      await env.STATE.delete(TEST_KEY);
      return true;
    },
    now: () => Math.floor(Date.now() / 1000),
    log: (entry) => console.log(JSON.stringify({ monitor: 'lily.coach', ...entry })),
  };
}

export default {
  async scheduled(_controller, env) {
    await tick(ports(env));
  },
} satisfies ExportedHandler<MonitorEnv>;
