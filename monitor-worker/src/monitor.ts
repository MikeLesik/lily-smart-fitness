/**
 * Логика проверки «сайт жив» для отдельного Worker lily-monitor (расписание раз в 15 минут, см. ../wrangler.toml).
 * Здесь нет ни привязок Cloudflare, ни сети: всё внешнее приходит через Net и Ports, поэтому логика целиком
 * проверяется тестами (tests/monitor-worker.test.ts). Привязки (база, KV, Telegram) собирает index.ts.
 *
 * Что делает один запуск (tick):
 * 1. Открывает те же четыре адреса, что запасной монитор GitHub (.github/workflows/monitor.yml), с теми же строками
 *    и тремя попытками. Заодно это часы сайта: /api/health запускает письма-цепочки и настройку бота.
 * 2. Сбой: пишет получателям «Сбои» из админки. Один раз при падении, дальше раз в час и при смене списка упавшего,
 *    и один раз, когда сайт снова отвечает. Не каждые 15 минут.
 * 3. Одной строкой пишет итог в журнал Worker.
 */

export const ATTEMPTS = 3;
export const PAUSE_MS = 30_000;
export const TIMEOUT_MS = 20_000;
/** Напоминание о сбое, который продолжается: раз в час. Запас 5 минут, чтобы запуск чуть раньше часа не пропускал его. */
export const REMIND_SEC = 55 * 60;
export const USER_AGENT = 'lily-monitor/1 (+https://lily.coach)';

export interface Target {
  url: string;
  /** Строка, которая должна быть в ответе. */
  expect: string;
}

/** Те же адреса и строки, что в .github/workflows/monitor.yml (сверяет тест). */
export function targets(site: string): Target[] {
  return [
    { url: `${site}/`, expect: 'LILY' },
    { url: `${site}/programs/`, expect: '/programs/' },
    { url: `${site}/api/catalog`, expect: '"categories"' },
    { url: `${site}/api/health`, expect: '"ok":true' },
  ];
}

export interface Failure {
  url: string;
  reason: string;
}

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export interface Net {
  fetch: Fetcher;
  sleep(ms: number): Promise<void>;
}

/** Что именно не на месте по ответу /api/health: { ok: false, failed: ["db"] } → «db». */
function healthDetail(body: string): string {
  try {
    const data = JSON.parse(body) as { failed?: unknown };
    if (Array.isArray(data.failed) && data.failed.length) return ` (${data.failed.map(String).join(', ').slice(0, 80)})`;
  } catch {
    // не JSON: причины не знаем
  }
  return '';
}

/**
 * Одна попытка. null = всё в порядке, иначе причина по-русски.
 * Как curl --fail в мониторе GitHub: любой код, кроме 2xx, считается сбоем, перенаправление тоже (за ним не идём).
 */
export async function probe(target: Target, fetcher: Fetcher): Promise<string | null> {
  try {
    const res = await fetcher(target.url, {
      headers: { 'user-agent': USER_AGENT, 'cache-control': 'no-cache' },
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await res.text();
    if (res.status < 200 || res.status > 299) return `ответ ${res.status}${healthDetail(body)}`;
    if (!body.includes(target.expect)) return `в ответе нет «${target.expect}»`;
    return null;
  } catch (err) {
    const name = (err as { name?: string } | null)?.name;
    return name === 'TimeoutError' || name === 'AbortError' ? `нет ответа за ${TIMEOUT_MS / 1000} секунд` : 'не открывается';
  }
}

/** Три попытки с паузой: короткий сбой или идущая выкладка не повод для сообщения. */
export async function checkTarget(target: Target, net: Net): Promise<Failure | null> {
  let reason = '';
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    const result = await probe(target, net.fetch);
    if (result === null) return null;
    reason = result;
    if (attempt < ATTEMPTS) await net.sleep(PAUSE_MS);
  }
  return { url: target.url, reason };
}

/** Все адреса разом (запуск не дольше двух минут даже при полном падении). Сбои идут в порядке адресов. */
export async function checkAll(list: Target[], net: Net): Promise<Failure[]> {
  const results = await Promise.all(list.map((target) => checkTarget(target, net)));
  return results.filter((f): f is Failure => f !== null);
}

/** Сбой, который сейчас идёт. */
export interface Down {
  /** Когда заметили, секунды. */
  since: number;
  /** Когда последний раз о нём написали; 0 = ещё никому не дошло. */
  alertedAt: number;
  /** Адреса, которые не отвечали в прошлый запуск. */
  failed: string[];
}

/** Всё, что Worker помнит между запусками (одна запись в KV). */
export interface Memory {
  down: Down | null;
  /** Последний известный список получателей «Сбои»: на случай, когда упала сама база. */
  chats: string[];
  /** Имя бота, если ключ проверен запросом getMe. */
  bot: string | null;
}

function isStrings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string');
}

/** Запись из KV. Пусто или мусор: чистое состояние, запуск от этого не падает. */
export function parseMemory(raw: string | null): Memory {
  const empty: Memory = { down: null, chats: [], bot: null };
  if (!raw) return empty;
  try {
    const data = JSON.parse(raw) as { down?: Partial<Down> | null; chats?: unknown; bot?: unknown };
    const d = data.down;
    const down =
      d && typeof d.since === 'number' && typeof d.alertedAt === 'number' && isStrings(d.failed)
        ? { since: d.since, alertedAt: d.alertedAt, failed: d.failed }
        : null;
    return { down, chats: isStrings(data.chats) ? data.chats : [], bot: typeof data.bot === 'string' ? data.bot : null };
  } catch {
    return empty;
  }
}

export type Kind = 'ok' | 'down' | 'still' | 'changed' | 'quiet' | 'up';

export interface Decision {
  kind: Kind;
  /** Что написать получателям «Сбои»; null = молчим. */
  message: string | null;
  /** Новое состояние сбоя (alertedAt выставляет tick, когда сообщение дошло). */
  down: Down | null;
}

const MADRID = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Madrid', day: 'numeric', month: 'long' });
const MADRID_TIME = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** «10 декабря, 18:30 по Мадриду». */
function when(sec: number): string {
  const date = new Date(sec * 1000);
  return `${MADRID.format(date)}, ${MADRID_TIME.format(date)} по Мадриду`;
}

/** «45 мин», «1 ч 0 мин». */
function lasted(sec: number): string {
  const minutes = Math.max(1, Math.round(sec / 60));
  return minutes < 60 ? `${minutes} мин` : `${Math.floor(minutes / 60)} ч ${minutes % 60} мин`;
}

function lines(failures: Failure[]): string {
  return failures.map((f) => `${f.url}: ${f.reason}`).join('\n');
}

/** Решает, писать ли и что. Чистая функция: прошлое состояние, что упало сейчас, время. */
export function decide(prev: Down | null, failures: Failure[], now: number): Decision {
  if (!failures.length) {
    if (!prev) return { kind: 'ok', message: null, down: null };
    // О сбое так никому и не написали (не было ключа или Telegram не принял): радовать тоже нечем.
    const message = prev.alertedAt ? `lily.coach снова отвечает\nНе отвечал с ${when(prev.since)}, ${lasted(now - prev.since)}.` : null;
    return { kind: 'up', message, down: null };
  }
  const failed = failures.map((f) => f.url);
  const first = `Сбой на lily.coach\nПроверка «сайт жив»: сайт не отвечает как надо.\n${lines(failures)}\nПроверяю раз в 15 минут. Напишу, когда заработает.`;
  if (!prev) return { kind: 'down', message: first, down: { since: now, alertedAt: 0, failed } };
  if (!prev.alertedAt) return { kind: 'down', message: first, down: { ...prev, failed } };
  if (failed.join('\n') !== prev.failed.join('\n')) {
    return {
      kind: 'changed',
      message: `Сбой на lily.coach: список изменился\nСейчас не отвечает как надо (сбой с ${when(prev.since)}):\n${lines(failures)}`,
      down: { ...prev, failed },
    };
  }
  if (now - prev.alertedAt >= REMIND_SEC) {
    return {
      kind: 'still',
      message: `Сбой на lily.coach продолжается\nНе отвечает с ${when(prev.since)}, уже ${lasted(now - prev.since)}.\n${lines(failures)}`,
      down: prev,
    };
  }
  return { kind: 'quiet', message: null, down: prev };
}

/** Всё внешнее для одного запуска. Настоящие собирает index.ts, подставные тесты. */
export interface Ports {
  check(): Promise<Failure[]>;
  load(): Promise<Memory>;
  save(memory: Memory): Promise<void>;
  /** Чаты с галочкой «Сбои» из базы сайта. Бросает ошибку, если база не ответила. */
  recipients(): Promise<string[]>;
  /** Есть ли у Worker ключ бота. */
  canSend(): boolean;
  send(chatId: string, text: string): Promise<void>;
  /** Имя бота по ключу (getMe): так ключ проверяется без сообщений людям. */
  botName(): Promise<string>;
  /** Метка «пришли пробное сообщение» (ставится вручную, см. docs/RUNBOOK.md). Читается один раз. */
  takeTest(): Promise<boolean>;
  now(): number;
  log(entry: Record<string, unknown>): void;
}

export interface TickResult {
  ok: boolean;
  kind: Kind;
  failed: Failure[];
  sent: number;
}

function brief(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).slice(0, 200);
}

/** Рассылает текст; возвращает, скольким дошло. Недоступный получатель остальным не мешает. */
async function sendAll(p: Ports, chats: string[], text: string, warnings: string[]): Promise<number> {
  let sent = 0;
  for (const chat of chats) {
    try {
      await p.send(chat, text);
      sent += 1;
    } catch (err) {
      warnings.push(`не ушло в Telegram: ${brief(err)}`);
    }
  }
  return sent;
}

/** Один запуск по расписанию. Ошибок наружу не бросает, кроме сбоя самой проверки адресов. */
export async function tick(p: Ports): Promise<TickResult> {
  const warnings: string[] = [];
  let memory: Memory = { down: null, chats: [], bot: null };
  try {
    memory = await p.load();
  } catch (err) {
    warnings.push(`память не читается: ${brief(err)}`);
  }

  const failed = await p.check();
  const now = p.now();

  let chats = memory.chats;
  try {
    chats = await p.recipients();
  } catch (err) {
    warnings.push(`получатели из памяти, база не ответила: ${brief(err)}`);
  }

  const canSend = p.canSend();
  let bot = memory.bot;
  if (canSend && !bot) {
    try {
      bot = await p.botName();
    } catch (err) {
      warnings.push(`ключ бота не прошёл проверку: ${brief(err)}`);
    }
  }

  const decision = decide(memory.down, failed, now);
  let down = decision.down;
  let sent = 0;
  if (decision.message) {
    sent = canSend ? await sendAll(p, chats, decision.message, warnings) : 0;
    if (decision.kind !== 'up') {
      if (sent > 0 && down) down = { ...down, alertedAt: now };
      // Не дошло никому: первое сообщение о сбое повторится в следующий запуск (alertedAt остался 0),
      // а напоминание и смена списка повторятся, потому что состояние остаётся прежним.
      else if (decision.kind !== 'down') down = memory.down;
    }
  }

  let test = false;
  try {
    test = await p.takeTest();
  } catch (err) {
    warnings.push(`метка пробного сообщения не читается: ${brief(err)}`);
  }
  if (test && canSend) {
    const state = failed.length ? 'Сайт сейчас не отвечает как надо.' : 'Сайт сейчас отвечает.';
    sent += await sendAll(p, chats, `Проверка связи: монитор lily.coach работает и может писать сюда. ${state}`, warnings);
  }

  const next: Memory = { down, chats, bot };
  if (JSON.stringify(next) !== JSON.stringify(memory)) {
    try {
      await p.save(next);
    } catch (err) {
      warnings.push(`память не записалась: ${brief(err)}`);
    }
  }

  p.log({
    ok: failed.length === 0,
    kind: decision.kind,
    failed: failed.map((f) => `${f.url}: ${f.reason}`),
    recipients: chats.length,
    sent,
    telegram: !canSend ? 'нет ключа' : bot ? `@${bot}` : 'ключ не проверен',
    ...(warnings.length ? { warnings } : {}),
  });
  return { ok: failed.length === 0, kind: decision.kind, failed, sent };
}
