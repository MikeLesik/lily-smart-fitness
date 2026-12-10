// Отдельный Worker lily-monitor (monitor-worker/): раз в 15 минут открывает четыре адреса сайта и пишет в Telegram
// получателям «Сбои», когда сайт перестал отвечать и когда заработал снова. Сеть и время подменяются.
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ATTEMPTS,
  PAUSE_MS,
  REMIND_SEC,
  checkAll,
  checkTarget,
  decide,
  parseMemory,
  probe,
  targets,
  tick,
  type Down,
  type Failure,
  type Memory,
  type Net,
  type Ports,
} from '../monitor-worker/src/monitor';
import { ports, type MonitorEnv } from '../monitor-worker/src/index';
import { saveChat } from '../server/telegram';
import type { Env } from '../server/env';
import workflow from '../.github/workflows/monitor.yml?raw';
import wranglerToml from '../monitor-worker/wrangler.toml?raw';

const SITE = 'https://lily.coach';
const T0 = Date.UTC(2026, 11, 10, 17, 30) / 1000; // 10 декабря 2026, 18:30 по Мадриду

/** Ответы сайта по адресам: строка = тело с кодом 200, число = код ответа, функция = своё поведение. */
type Reply = string | number | (() => Response | Promise<Response>);
const HEALTHY: Record<string, Reply> = {
  '/': '<title>LILY</title>',
  '/programs/': '<a href="/programs/glutes/">',
  '/api/catalog': '{"categories":[]}',
  '/api/health': '{"ok":true}',
};

function fakeNet(replies: Record<string, Reply | Reply[]> = {}) {
  const calls: string[] = [];
  const sleeps: number[] = [];
  const seen: Record<string, number> = {};
  const net: Net = {
    async fetch(url, init) {
      const path = new URL(url).pathname;
      calls.push(path);
      expect(init.redirect).toBe('manual');
      const planned = replies[path] ?? HEALTHY[path];
      const n = seen[path] ?? 0;
      seen[path] = n + 1;
      const reply = Array.isArray(planned) ? planned[Math.min(n, planned.length - 1)] : planned;
      if (typeof reply === 'function') return reply();
      if (typeof reply === 'number') return new Response('nope', { status: reply });
      return new Response(reply);
    },
    async sleep(ms) {
      sleeps.push(ms);
    },
  };
  return { net, calls, sleeps };
}

describe('что проверяем', () => {
  it('те же четыре адреса и строки, что в мониторе GitHub', () => {
    const list = targets(SITE);
    expect(list.map((t) => t.url)).toEqual([`${SITE}/`, `${SITE}/programs/`, `${SITE}/api/catalog`, `${SITE}/api/health`]);
    for (const t of list) {
      expect(workflow, t.url).toContain(`check ${t.url} '${t.expect}'`);
    }
    expect((workflow.match(/^\s+check https:/gm) ?? []).length).toBe(list.length);
  });

  it('расписание раз в 15 минут, боевая база, без своего адреса', () => {
    expect(wranglerToml).toContain('crons = ["*/15 * * * *"]');
    expect(wranglerToml).toContain('workers_dev = false');
    expect(wranglerToml).toContain('database_name = "lily-coach"');
    expect(wranglerToml).not.toMatch(/\d{6,}:[A-Za-z0-9_-]{20,}/); // ключ бота в файл не попадает
  });
});

describe('одна попытка', () => {
  const [home, , , health] = targets(SITE);

  it('200 и нужная строка: всё в порядке', async () => {
    expect(await probe(home, fakeNet().net.fetch)).toBeNull();
  });

  it('нет строки в ответе', async () => {
    expect(await probe(home, fakeNet({ '/': 'пусто' }).net.fetch)).toBe('в ответе нет «LILY»');
  });

  it('код ответа не 2xx, перенаправление тоже сбой', async () => {
    expect(await probe(home, fakeNet({ '/': 500 }).net.fetch)).toBe('ответ 500');
    expect(await probe(home, fakeNet({ '/': 301 }).net.fetch)).toBe('ответ 301');
  });

  it('/api/health с 503 называет, что именно не на месте', async () => {
    const down = () => new Response('{"ok":false,"failed":["db","email"]}', { status: 503 });
    expect(await probe(health, fakeNet({ '/api/health': down }).net.fetch)).toBe('ответ 503 (db, email)');
  });

  it('нет ответа за отведённое время и сбой сети', async () => {
    const slow = () => {
      throw new DOMException('timed out', 'TimeoutError');
    };
    const broken = () => {
      throw new TypeError('network');
    };
    expect(await probe(home, fakeNet({ '/': slow }).net.fetch)).toBe('нет ответа за 20 секунд');
    expect(await probe(home, fakeNet({ '/': broken }).net.fetch)).toBe('не открывается');
  });
});

describe('три попытки с паузой', () => {
  const [home] = targets(SITE);

  it('короткий сбой не считается: вторая попытка удалась', async () => {
    const { net, calls, sleeps } = fakeNet({ '/': [502, '<title>LILY</title>'] });
    expect(await checkTarget(home, net)).toBeNull();
    expect(calls).toEqual(['/', '/']);
    expect(sleeps).toEqual([PAUSE_MS]);
  });

  it('три неудачи подряд: сбой с причиной последней попытки', async () => {
    const { net, calls, sleeps } = fakeNet({ '/': [502, 502, 503] });
    expect(await checkTarget(home, net)).toEqual({ url: `${SITE}/`, reason: 'ответ 503' });
    expect(calls.length).toBe(ATTEMPTS);
    expect(sleeps).toEqual([PAUSE_MS, PAUSE_MS]);
  });

  it('все адреса: живой сайт открывается по одному разу, сбои идут в порядке адресов', async () => {
    const ok = fakeNet();
    expect(await checkAll(targets(SITE), ok.net)).toEqual([]);
    expect(ok.calls.sort()).toEqual(['/', '/api/catalog', '/api/health', '/programs/']);

    const bad = fakeNet({ '/api/health': 503, '/programs/': 'без ссылок' });
    expect((await checkAll(targets(SITE), bad.net)).map((f) => f.url)).toEqual([`${SITE}/programs/`, `${SITE}/api/health`]);
  });
});

describe('когда писать', () => {
  const healthDown: Failure[] = [{ url: `${SITE}/api/health`, reason: 'ответ 503 (db)' }];
  const allDown: Failure[] = targets(SITE).map((t) => ({ url: t.url, reason: 'не открывается' }));
  const alerted: Down = { since: T0, alertedAt: T0, failed: [`${SITE}/api/health`] };

  it('сайт жив и был жив: молчим', () => {
    expect(decide(null, [], T0)).toEqual({ kind: 'ok', message: null, down: null });
  });

  it('первый сбой: сообщение с адресом и причиной', () => {
    const d = decide(null, healthDown, T0);
    expect(d.kind).toBe('down');
    expect(d.message).toContain('Сбой на lily.coach');
    expect(d.message).toContain(`${SITE}/api/health: ответ 503 (db)`);
    expect(d.down).toEqual({ since: T0, alertedAt: 0, failed: [`${SITE}/api/health`] });
  });

  it('тот же сбой через 15 минут: молчим, через час напоминаем', () => {
    expect(decide(alerted, healthDown, T0 + 900)).toEqual({ kind: 'quiet', message: null, down: alerted });
    expect(decide(alerted, healthDown, T0 + REMIND_SEC - 1).kind).toBe('quiet');
    const d = decide(alerted, healthDown, T0 + 3600);
    expect(d.kind).toBe('still');
    expect(d.message).toContain('продолжается');
    expect(d.message).toContain('18:30');
    expect(d.message).toContain('1 ч 0 мин');
  });

  it('список упавшего изменился: пишем сразу', () => {
    const d = decide(alerted, allDown, T0 + 900);
    expect(d.kind).toBe('changed');
    expect(d.message).toContain(`${SITE}/: не открывается`);
    expect(d.down?.failed.length).toBe(4);
    expect(d.down?.since).toBe(T0);
  });

  it('о сбое ещё никому не сказали: повторяем первое сообщение', () => {
    const silent: Down = { ...alerted, alertedAt: 0 };
    const d = decide(silent, healthDown, T0 + 900);
    expect(d.kind).toBe('down');
    expect(d.message).toContain('Сбой на lily.coach');
    expect(d.down?.since).toBe(T0);
  });

  it('сайт ожил: пишем, сколько не отвечал; если о сбое не писали, молчим', () => {
    const d = decide(alerted, [], T0 + 45 * 60);
    expect(d).toMatchObject({ kind: 'up', down: null });
    expect(d.message).toContain('снова отвечает');
    expect(d.message).toContain('18:30');
    expect(d.message).toContain('45 мин');
    expect(decide({ ...alerted, alertedAt: 0 }, [], T0 + 900)).toEqual({ kind: 'up', message: null, down: null });
  });

  it('в сообщениях нет длинных тире', () => {
    const texts = [decide(null, allDown, T0), decide(alerted, healthDown, T0 + 3600), decide(alerted, allDown, T0 + 900), decide(alerted, [], T0 + 900)];
    for (const t of texts) expect(t.message).not.toMatch(/[—–]/);
  });
});

describe('память', () => {
  it('пусто или мусор: чистое состояние', () => {
    const empty: Memory = { down: null, chats: [], bot: null };
    expect(parseMemory(null)).toEqual(empty);
    expect(parseMemory('{не json')).toEqual(empty);
    expect(parseMemory('{"down":{"since":"вчера"},"chats":"все"}')).toEqual(empty);
  });

  it('записанное читается обратно', () => {
    const memory: Memory = { down: { since: T0, alertedAt: T0, failed: ['a'] }, chats: ['1', '2'], bot: 'lily_bot' };
    expect(parseMemory(JSON.stringify(memory))).toEqual(memory);
  });
});

/** Подставные порты: что упало, кто получатели, что запомнено. */
function fakePorts(over: Partial<Ports> & { failed?: Failure[]; memory?: Memory; chats?: string[]; key?: boolean; now?: number } = {}) {
  const sent: { chat: string; text: string }[] = [];
  const saved: Memory[] = [];
  const logs: Record<string, unknown>[] = [];
  let memory: Memory = over.memory ?? { down: null, chats: [], bot: null };
  const base: Ports = {
    check: async () => over.failed ?? [],
    load: async () => memory,
    save: async (m) => {
      memory = m;
      saved.push(m);
    },
    recipients: async () => over.chats ?? ['100', '200'],
    canSend: () => over.key ?? true,
    send: async (chat, text) => {
      sent.push({ chat, text });
    },
    botName: async () => 'lily_notify_bot',
    takeTest: async () => false,
    now: () => over.now ?? T0,
    log: (entry) => {
      logs.push(entry);
    },
  };
  const p: Ports = { ...base, ...over };
  return { p, sent, saved, logs, current: () => memory };
}

describe('один запуск', () => {
  const failed: Failure[] = [{ url: `${SITE}/api/health`, reason: 'ответ 503 (db)' }];
  const steady: Memory = { down: null, chats: ['100', '200'], bot: 'lily_notify_bot' };

  it('сайт жив: никому не пишет, в память не пишет, в журнале одна строка', async () => {
    const { p, sent, saved, logs } = fakePorts({ memory: steady });
    const result = await tick(p);
    expect(result).toMatchObject({ ok: true, kind: 'ok', sent: 0 });
    expect(sent).toEqual([]);
    expect(saved).toEqual([]);
    expect(logs).toEqual([expect.objectContaining({ ok: true, kind: 'ok', failed: [], recipients: 2, sent: 0 })]);
  });

  it('первый запуск с ключом: проверяет ключ и запоминает получателей и имя бота', async () => {
    const { p, sent, saved } = fakePorts();
    await tick(p);
    expect(sent).toEqual([]);
    expect(saved).toEqual([{ down: null, chats: ['100', '200'], bot: 'lily_notify_bot' }]);
  });

  it('сбой: пишет всем получателям «Сбои» и запоминает, что сказал', async () => {
    const { p, sent, current } = fakePorts({ failed, memory: steady });
    const result = await tick(p);
    expect(result).toMatchObject({ ok: false, kind: 'down', sent: 2 });
    expect(sent.map((s) => s.chat)).toEqual(['100', '200']);
    expect(sent[0].text).toContain('ответ 503 (db)');
    expect(current().down).toEqual({ since: T0, alertedAt: T0, failed: [`${SITE}/api/health`] });
  });

  it('сбой, потом тишина, напоминание через час, потом «снова отвечает»', async () => {
    const world = fakePorts({ failed, memory: steady });
    await tick(world.p);
    await tick({ ...world.p, now: () => T0 + 900 });
    expect(world.sent.length).toBe(2);
    await tick({ ...world.p, now: () => T0 + 3600 });
    expect(world.sent.length).toBe(4);
    expect(world.sent[3].text).toContain('продолжается');
    expect(world.current().down?.alertedAt).toBe(T0 + 3600);
    await tick({ ...world.p, check: async () => [], now: () => T0 + 4500 });
    expect(world.sent.length).toBe(6);
    expect(world.sent[5].text).toContain('снова отвечает');
    expect(world.current().down).toBeNull();
  });

  it('без ключа бота: сбой только в журнале и в памяти, запись в память одна', async () => {
    const world = fakePorts({ failed, memory: { ...steady, bot: null }, key: false });
    await tick(world.p);
    await tick({ ...world.p, now: () => T0 + 900 });
    expect(world.sent).toEqual([]);
    expect(world.saved.length).toBe(1);
    expect(world.current().down).toEqual({ since: T0, alertedAt: 0, failed: [`${SITE}/api/health`] });
    expect(world.logs[0]).toMatchObject({ ok: false, telegram: 'нет ключа', failed: [`${SITE}/api/health: ответ 503 (db)`] });
    // Ключ появился, сайт всё ещё лежит: первое сообщение уходит
    await tick({ ...world.p, canSend: () => true, now: () => T0 + 1800 });
    expect(world.sent.length).toBe(2);
    expect(world.sent[0].text).toContain('Сбой на lily.coach');
    expect(world.current().down?.alertedAt).toBe(T0 + 1800);
  });

  it('Telegram не принял сообщение: повторяет в следующий запуск', async () => {
    let broken = true;
    const world = fakePorts({ failed, memory: steady });
    const send = world.p.send;
    const p: Ports = {
      ...world.p,
      send: async (chat, text) => {
        if (broken) throw new Error('telegram unreachable');
        return send(chat, text);
      },
    };
    expect((await tick(p)).sent).toBe(0);
    expect(world.current().down?.alertedAt).toBe(0);
    broken = false;
    expect((await tick({ ...p, now: () => T0 + 900 })).sent).toBe(2);
    expect(world.current().down?.alertedAt).toBe(T0 + 900);
  });

  it('один получатель недоступен: остальным доходит', async () => {
    const world = fakePorts({ failed, memory: steady });
    const send = world.p.send;
    const p: Ports = {
      ...world.p,
      send: async (chat, text) => {
        if (chat === '100') throw new Error('blocked');
        return send(chat, text);
      },
    };
    expect((await tick(p)).sent).toBe(1);
    expect(world.sent.map((s) => s.chat)).toEqual(['200']);
  });

  it('база не отвечает: получатели из памяти', async () => {
    const world = fakePorts({
      failed,
      memory: steady,
      recipients: async () => {
        throw new Error('D1_ERROR');
      },
    });
    await tick(world.p);
    expect(world.sent.map((s) => s.chat)).toEqual(['100', '200']);
    expect(world.current().chats).toEqual(['100', '200']);
  });

  it('память не читается: запуск всё равно проходит', async () => {
    const world = fakePorts({
      failed,
      load: async () => {
        throw new Error('KV down');
      },
    });
    expect((await tick(world.p)).sent).toBe(2);
  });

  it('ключ бота не подходит: в журнале сказано прямо', async () => {
    const world = fakePorts({
      botName: async () => {
        throw new Error('Unauthorized');
      },
    });
    await tick(world.p);
    expect(world.logs[0]).toMatchObject({ telegram: 'ключ не проверен' });
    expect(world.current().bot).toBeNull();
  });

  it('пробное сообщение по метке: уходит один раз', async () => {
    let flag = true;
    const world = fakePorts({
      memory: steady,
      takeTest: async () => {
        const was = flag;
        flag = false;
        return was;
      },
    });
    await tick(world.p);
    await tick(world.p);
    expect(world.sent.length).toBe(2);
    expect(world.sent[0].text).toContain('Проверка связи');
    expect(world.sent[0].text).not.toMatch(/[—–]/);
  });
});

describe('привязки Worker: база, память, Telegram', () => {
  const E = env as unknown as Env;
  const kv = (env as unknown as { MONITOR_STATE: KVNamespace }).MONITOR_STATE;
  const monitorEnv = (over: Partial<MonitorEnv> = {}): MonitorEnv => ({
    DB: E.DB,
    STATE: kv,
    SITE,
    TELEGRAM_BOT_TOKEN: 'BotFather: 123456:test-token_ABC',
    ...over,
  });

  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  beforeEach(async () => {
    await E.DB.prepare('DELETE FROM notify_chats').run();
    await kv.delete('state');
    await kv.delete('test');
    await saveChat(E, '111', 'Михаил', true, true);
    await saveChat(E, '222', 'Лиля', true, false);
    await saveChat(E, '333', 'Группа', false, true);
  });

  function mockTelegram() {
    const calls: { path: string; json: any }[] = [];
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input as RequestInfo, init);
      const url = new URL(req.url);
      if (url.hostname !== 'api.telegram.org') throw new Error(`unexpected request to ${url.hostname}`);
      calls.push({ path: url.pathname, json: await req.json() });
      const result = url.pathname.endsWith('/getMe') ? { username: 'lily_notify_bot' } : true;
      return new Response(JSON.stringify({ ok: true, result }), { headers: { 'content-type': 'application/json' } });
    });
    restore = () => spy.mockRestore();
    return calls;
  }

  it('получатели: только чаты с галочкой «Сбои»', async () => {
    expect(await ports(monitorEnv(), fakeNet().net).recipients()).toEqual(['111', '333']);
  });

  it('ключ берётся из секрета по образцу; без секрета писать нечем', () => {
    expect(ports(monitorEnv(), fakeNet().net).canSend()).toBe(true);
    expect(ports(monitorEnv({ TELEGRAM_BOT_TOKEN: undefined }), fakeNet().net).canSend()).toBe(false);
  });

  it('память живёт в KV', async () => {
    const p = ports(monitorEnv(), fakeNet().net);
    expect(await p.load()).toEqual({ down: null, chats: [], bot: null });
    const memory: Memory = { down: { since: T0, alertedAt: T0, failed: ['x'] }, chats: ['111'], bot: 'b' };
    await p.save(memory);
    expect(await p.load()).toEqual(memory);
  });

  it('метка пробного сообщения снимается после первого чтения', async () => {
    const p = ports(monitorEnv(), fakeNet().net);
    expect(await p.takeTest()).toBe(false);
    await kv.put('test', '1');
    expect(await p.takeTest()).toBe(true);
    expect(await p.takeTest()).toBe(false);
  });

  it('полный запуск: сбой уходит в Telegram получателям «Сбои», ключ в адресе чистый', async () => {
    const calls = mockTelegram();
    const { net } = fakeNet({ '/api/health': () => new Response('{"ok":false,"failed":["db"]}', { status: 503 }) });
    const result = await tick(ports(monitorEnv(), net));
    expect(result).toMatchObject({ ok: false, kind: 'down', sent: 2 });
    const sends = calls.filter((c) => c.path.endsWith('/sendMessage'));
    expect(sends.map((c) => c.json.chat_id)).toEqual(['111', '333']);
    expect(sends[0].path).toBe('/bot123456:test-token_ABC/sendMessage');
    expect(sends[0].json.text).toContain('https://lily.coach/api/health: ответ 503 (db)');
    expect(sends[0].json.text).not.toContain('[');
    const stored = parseMemory(await kv.get('state'));
    expect(stored.chats).toEqual(['111', '333']);
    expect(stored.bot).toBe('lily_notify_bot');
    expect(stored.down?.failed).toEqual(['https://lily.coach/api/health']);
  });

  it('полный запуск на живом сайте: /api/health открыт один раз, сообщений нет', async () => {
    const calls = mockTelegram();
    const { net, calls: opened } = fakeNet();
    const result = await tick(ports(monitorEnv(), net));
    expect(result).toMatchObject({ ok: true, sent: 0 });
    expect(opened.filter((path) => path === '/api/health').length).toBe(1);
    expect(calls.filter((c) => c.path.endsWith('/sendMessage'))).toEqual([]);
  });
});
