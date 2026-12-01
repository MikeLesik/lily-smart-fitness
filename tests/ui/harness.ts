// Стенд для тестов кабинета: тело настоящей страницы src/account/index.html, настоящий src/js/account.js,
// подменённый fetch. Среда happy-dom (vitest.ui.config.ts). Типов DOM в tsconfig проекта нет (он собран под Workers),
// поэтому окно и документ объявлены здесь типами happy-dom.
import nodeConsole from 'node:console';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, vi } from 'vitest';
import type { Document as HappyDocument, Element as HappyElement, Window as HappyWindow } from 'happy-dom';

declare const window: HappyWindow;
declare const document: HappyDocument;

export const win = window;
export const doc = document;

const ROOT = path.resolve(import.meta.dirname, '../..');

/** Файл проекта как текст, путь от корня репозитория. */
export function read(file: string): string {
  return readFileSync(path.join(ROOT, file), 'utf8');
}

const SCRIPT = read('src/js/account.js');
const PAGES = { ru: 'src/account/index.html', en: 'src/en/account/index.html' };

/** VERSION из account.js: с ней кабинет сравнивает client из /api/catalog. */
export const VERSION = Number(SCRIPT.match(/var VERSION = (\d+);/)?.[1]);

// Настоящий setTimeout, пока часы не подменены: happy-dom шлёт hashchange своим таймером, мимо подменённых часов
const realSetTimeout = setTimeout;

function realWait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    realSetTimeout(resolve, ms);
  });
}

/* ---------- сервер ---------- */

export interface Reply {
  status?: number;
  body?: unknown;
}

/** Ответ сервера; 'network' = запрос не дошёл, 'hang' = сервер молчит (запрос оборвёт только таймаут кабинета). */
export type Answer = Reply | 'network' | 'hang';
export type Handler = Answer | ((body: unknown) => Answer);

export interface Call {
  method: string;
  path: string;
  body: unknown;
}

interface FetchInit {
  method?: string;
  body?: string;
  signal?: { addEventListener(type: 'abort', fn: () => void): void };
}

/** Подмена сервера: ответы по ключу «МЕТОД путь», журнал запросов. Неизвестный адрес отвечает 404, как functions/api/[[path]].ts. */
export class FakeServer {
  calls: Call[] = [];
  private routes = new Map<string, Handler>();

  /** Обычный сервер: отвечает на первую загрузку кабинета (/api/me, /api/catalog, /api/progress). */
  static with(me: unknown, catalog: unknown, progress: unknown[] = []): FakeServer {
    return new FakeServer()
      .on('GET /api/me', { body: me })
      .on('GET /api/catalog', { body: catalog })
      .on('GET /api/progress', { body: { progress } });
  }

  on(route: string, handler: Handler): this {
    this.routes.set(route, handler);
    return this;
  }

  /** Плеер попросит ссылку на видео: отвечаем, как functions/api/videos/[id]/playback.ts. */
  playable(...ids: string[]): this {
    for (const id of ids) {
      this.on(`GET /api/videos/${id}/playback`, {
        body: { kind: 'iframe', url: `https://customer-test.cloudflarestream.com/${id}.token/iframe`, expiresAt: 1796126400 },
      });
    }
    return this;
  }

  /** Сколько раз кабинет обращался по адресу: count('GET /api/me'). */
  count(route: string): number {
    return this.calls.filter((c) => `${c.method} ${c.path}` === route).length;
  }

  fetch = (input: string, init: FetchInit = {}): Promise<unknown> => {
    const method = (init.method ?? 'GET').toUpperCase();
    const body = init.body === undefined ? undefined : JSON.parse(init.body);
    this.calls.push({ method, path: input, body });
    const handler = this.routes.get(`${method} ${input}`) ?? { status: 404, body: { error: 'not_found' } };
    const answer = typeof handler === 'function' ? handler(body) : handler;
    if (answer === 'network') return Promise.reject(new TypeError('Failed to fetch'));
    if (answer === 'hang') {
      return new Promise((_, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('The operation was aborted')));
      });
    }
    const status = answer.status ?? 200;
    return Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      json: () => Promise.resolve(structuredClone(answer.body ?? {})),
    });
  };
}

/* ---------- страница ---------- */

export interface BootOptions {
  lang?: 'ru' | 'en';
  /** Адрес внутри кабинета: '#/c/glutes'. */
  hash?: string;
  /** Параметры адреса: '?paid=glutes'. */
  search?: string;
}

/** Ждёт, пока кабинет обработает уже пришедшие ответы; ms двигает часы (таймеры в тестах подменены). */
export async function flush(ms = 0): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

/**
 * Открывает кабинет: кладёт в документ тело страницы (без её <script>), ставит адрес и запускает account.js.
 * Повторный вызов в том же тесте = перезагрузка страницы в той же вкладке (sessionStorage остаётся).
 */
export async function boot(server: FakeServer, opts: BootOptions = {}): Promise<void> {
  const lang = opts.lang ?? 'ru';
  const html = read(PAGES[lang]);
  const body = html.match(/<body class="([^"]*)">([\s\S]*)<\/body>/);
  if (!body) throw new Error(`В ${PAGES[lang]} не нашёлся <body class="…">`);
  dropListeners();
  win.history.replaceState(null, '', (lang === 'en' ? '/en/account/' : '/account/') + (opts.search ?? '') + (opts.hash ?? ''));
  // Смена адреса выше могла поставить в очередь hashchange: пусть он уйдёт, пока его никто не слушает
  await realWait(5);
  doc.documentElement.setAttribute('lang', html.match(/<html lang="([^"]+)"/)?.[1] ?? '');
  doc.title = html.match(/<title>([^<]*)<\/title>/)?.[1] ?? '';
  doc.body.className = body[1];
  doc.body.innerHTML = body[2].replace(/<script[\s\S]*?<\/script>/g, '').replace(/<noscript>[\s\S]*?<\/noscript>/g, '');
  vi.stubGlobal('fetch', server.fetch);
  new Function(SCRIPT)();
  await flush();
}

/** Переход внутри кабинета: меняет hash, как нажатие на ссылку. */
export async function go(hash: string): Promise<void> {
  win.location.hash = hash;
  await realWait(5);
  await flush();
}

/** Нажатие на элемент, затем ждём ответы. */
export async function click(el: HappyElement | null): Promise<void> {
  if (!el) throw new Error('Нажимать не на что: элемент не найден');
  el.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
  await flush();
}

let visibility = 'visible';

/** Вкладку убрали с экрана. */
export function hideTab(): void {
  visibility = 'hidden';
  doc.dispatchEvent(new win.Event('visibilitychange'));
}

/** Вкладка вернулась на экран. */
export async function showTab(): Promise<void> {
  visibility = 'visible';
  doc.dispatchEvent(new win.Event('visibilitychange'));
  await flush();
}

/** Страницу достали из кеша переходов (кнопка «Назад»): pageshow с persisted. */
export async function restoreFromCache(): Promise<void> {
  const event = new win.Event('pageshow');
  Object.defineProperty(event, 'persisted', { value: true });
  win.dispatchEvent(event);
  await flush();
}

/* ---------- DOM ---------- */

export function $(selector: string): HappyElement | null {
  return doc.querySelector(selector);
}

export function $$(selector: string): HappyElement[] {
  return Array.from(doc.querySelectorAll(selector));
}

/** Текст элемента одной строкой: переносы и неразрывные пробелы заменены обычным пробелом. */
export function text(el: HappyElement | null | undefined): string {
  return (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

export function app(): HappyElement {
  const el = $('#app');
  if (!el) throw new Error('На странице нет #app');
  return el;
}

/* ---------- плеер Cloudflare Stream ---------- */

export interface FakePlayer {
  /** Событие плеера: 'play', 'timeupdate', 'pause', 'ended'. */
  emit(event: string): void;
  currentTime: number;
}

/**
 * Подмена SDK плеера (window.Stream): кабинет подписывается на события плеера, тест их присылает.
 * Без неё кабинет пошёл бы за скриптом на embed.cloudflarestream.com.
 */
export function fakeStream(): FakePlayer {
  const listeners = new Map<string, Set<() => void>>();
  const player: FakePlayer & { addEventListener(e: string, fn: () => void): void; removeEventListener(e: string, fn: () => void): void } = {
    currentTime: 0,
    addEventListener(event, fn) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)?.add(fn);
    },
    removeEventListener(event, fn) {
      listeners.get(event)?.delete(fn);
    },
    emit(event) {
      listeners.get(event)?.forEach((fn) => fn());
    },
  };
  vi.stubGlobal('Stream', () => player);
  return player;
}

/* ---------- изоляция тестов ---------- */

type Target = { addEventListener: Function; removeEventListener: Function };
const added: { target: Target; args: unknown[] }[] = [];
const originals = new Map<Target, Function>();

/** Запоминает обработчики, которые кабинет вешает на window и document: между тестами (и «перезагрузками») их надо снять. */
function trackListeners(target: Target): void {
  const original = target.addEventListener;
  originals.set(target, original);
  target.addEventListener = function (this: unknown, ...args: unknown[]) {
    added.push({ target, args });
    return original.apply(target, args);
  };
}

function dropListeners(): void {
  for (const { target, args } of added.splice(0)) target.removeEventListener(args[0], args[1], args[2]);
}

/** Вызывается один раз в файле теста: подменённые часы, чистая вкладка и перехват переходов на каждый тест. */
export function setup(): { reload: ReturnType<typeof vi.fn>; replace: ReturnType<typeof vi.fn>; beacon: ReturnType<typeof vi.fn> } {
  const spies = { reload: vi.fn(), replace: vi.fn(), beacon: vi.fn(() => true) };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T10:00:00Z'));
    spies.reload.mockClear();
    spies.replace.mockClear();
    spies.beacon.mockClear();
    // Настоящие reload и replace увели бы happy-dom со страницы, sendBeacon пошёл бы в сеть
    vi.spyOn(win.location, 'reload').mockImplementation(spies.reload);
    vi.spyOn(win.location, 'replace').mockImplementation(spies.replace);
    vi.spyOn(win.navigator, 'sendBeacon').mockImplementation(spies.beacon);
    // happy-dom не загружает страницу в iframe плеера и пишет об этом в консоль Node (её он получил при старте среды):
    // это ожидаемо, остальные ошибки показываем
    const error = nodeConsole.error;
    vi.spyOn(nodeConsole, 'error').mockImplementation((...args: unknown[]) => {
      if (!String(args[0]).includes('Iframe page loading is disabled')) error.apply(nodeConsole, args);
    });
    visibility = 'visible';
    Object.defineProperty(doc, 'visibilityState', { configurable: true, get: () => visibility });
    trackListeners(win as unknown as Target);
    trackListeners(doc as unknown as Target);
    win.sessionStorage.clear();
  });

  afterEach(() => {
    // Сначала возвращаем подменённые глобальные (fetch, Stream, в одном тесте и sessionStorage), потом чистим вкладку
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    dropListeners();
    for (const [target, original] of originals) target.addEventListener = original;
    originals.clear();
    delete (doc as unknown as { visibilityState?: string }).visibilityState;
    doc.body.innerHTML = '';
    doc.body.className = '';
    win.sessionStorage.clear();
    vi.useRealTimers();
  });

  return spies;
}
