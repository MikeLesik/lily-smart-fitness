// Скрипт статистики src/js/analytics.js в браузерной среде: номер посетителя в localStorage и отказ от учёта.
// Что сервер делает с номером, проверяет tests/events.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Element as HappyElement } from 'happy-dom';
import { doc, read, win } from './harness';

const SCRIPT = read('src/js/analytics.js');
const DAY = 24 * 60 * 60 * 1000;
const START = new Date('2026-12-02T09:00:00Z').getTime();

interface Sent {
  event: string;
  props: Record<string, unknown>;
}

let bodies: { text(): Promise<string> }[] = [];

/**
 * Хранилище браузера в памяти, своё на каждый тест. Своё, а не из happy-dom: в Node 25 глобальный localStorage
 * уже занят недоделанным хранилищем самого Node (без файла у него нет методов), в Node 22 на CI его нет вовсе.
 */
function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
  };
}

let store = memoryStorage();

/** Обработчики, которые скрипт повесил на окно за тест (прокрутка): после теста их снимаем, иначе они доживут до следующего. */
let listeners: unknown[][] = [];
const START_PATH = win.location.pathname;

/** Что ушло на /api/events с начала теста. */
async function sent(): Promise<Sent[]> {
  return Promise.all(bodies.map(async (b) => JSON.parse(await b.text()) as Sent));
}

/** Загрузка страницы: тело и запуск скрипта (как <script defer>). */
function load(html = '', lang = 'ru'): void {
  doc.documentElement.setAttribute('lang', lang);
  doc.body.innerHTML = html;
  new Function(SCRIPT)();
}

function track(event: string, props?: Record<string, unknown>): void {
  (win as unknown as { track(e: string, p?: Record<string, unknown>): void }).track(event, props);
}

function saved(): { id: string; t: number } | null {
  return JSON.parse(store.getItem('lily_vid') ?? 'null');
}

function click(el: HappyElement | null): void {
  if (!el) throw new Error('Нажимать не на что: элемент не найден');
  el.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
}

/** События замера с начала теста: всё, кроме просмотра страницы. */
async function measured(): Promise<[string, unknown][]> {
  return (await sent()).filter((e) => e.event !== 'page_view').map((e) => [e.event, e.props.seconds ?? e.props.percent]);
}

function setVisibility(state: 'visible' | 'hidden'): void {
  Object.defineProperty(doc, 'visibilityState', { configurable: true, get: () => state });
}

function setScroll(y: number): void {
  Object.defineProperty(win, 'pageYOffset', { configurable: true, writable: true, value: y });
}

/** Страница высотой height на экране высотой screen. */
function setPage(height: number, screen: number): void {
  Object.defineProperty(doc.documentElement, 'scrollHeight', { configurable: true, get: () => height });
  Object.defineProperty(win, 'innerHeight', { configurable: true, writable: true, value: screen });
}

/** Пролистали до y: событие прокрутки и пауза, за которую скрипт успевает замерить. */
function scrollTo(y: number): void {
  setScroll(y);
  win.dispatchEvent(new win.Event('scroll'));
  vi.advanceTimersByTime(300);
}

const POLICY =
  '<p data-stats-box hidden>5.4. Учёт можно отключить. <span data-stats-state role="status"></span> <button type="button" data-stats-toggle>…</button></p>';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  bodies = [];
  store = memoryStorage();
  vi.stubGlobal('localStorage', store);
  vi.spyOn(win.navigator, 'sendBeacon').mockImplementation(((url: string, body: { text(): Promise<string> }) => {
    if (url === '/api/events') bodies.push(body);
    return true;
  }) as never);
  listeners = [];
  const add = win.addEventListener as unknown as (...args: unknown[]) => void;
  vi.spyOn(win, 'addEventListener').mockImplementation(((...args: unknown[]) => {
    listeners.push(args);
    return add.apply(win, args);
  }) as never);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const args of listeners) (win.removeEventListener as unknown as (...a: unknown[]) => void)(...args);
  delete (doc as unknown as { visibilityState?: string }).visibilityState;
  delete (doc.documentElement as unknown as { scrollHeight?: number }).scrollHeight;
  setScroll(0);
  win.history.replaceState({}, '', START_PATH);
  doc.body.innerHTML = '';
  delete (win as unknown as { track?: unknown }).track;
  vi.useRealTimers();
});

describe('номер посетителя', () => {
  it('первый визит заводит номер и шлёт его с просмотром страницы', async () => {
    load();
    const events = await sent();
    expect(events).toHaveLength(1);
    expect(events[0].event).toBe('page_view');
    expect(events[0].props.vid).toMatch(/^[a-f0-9]{32}$/);
    expect(saved()).toEqual({ id: events[0].props.vid, t: START });
  });

  it('тот же номер у следующих событий и у визита на другой день', async () => {
    load();
    track('preview_play', { slug: 'glutes' });
    vi.setSystemTime(START + 5 * DAY);
    load();
    track('checkout_start', { slug: 'glutes' });
    const ids = (await sent()).map((e) => e.props.vid);
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(1);
    // Срок идёт от первого визита, новые визиты его не продлевают
    expect(saved()?.t).toBe(START);
  });

  it('у двух браузеров номера разные', async () => {
    load();
    store.clear();
    load();
    const [a, b] = (await sent()).map((e) => e.props.vid);
    expect(a).not.toBe(b);
  });

  it('через 13 месяцев номер меняется', async () => {
    load();
    vi.setSystemTime(START + 394 * DAY);
    load();
    vi.setSystemTime(START + 396 * DAY);
    load();
    const [first, stillSame, renewed] = (await sent()).map((e) => e.props.vid);
    expect(stillSame).toBe(first);
    expect(renewed).toMatch(/^[a-f0-9]{32}$/);
    expect(renewed).not.toBe(first);
    expect(saved()).toEqual({ id: renewed, t: START + 396 * DAY });
  });

  it('испорченная запись заменяется новым номером', async () => {
    for (const broken of ['{oops', '"строка"', '{"id":"не номер","t":1}', JSON.stringify({ id: 'a'.repeat(32), t: START + DAY })]) {
      store.setItem('lily_vid', broken);
      load();
      expect(saved()?.id).toMatch(/^[a-f0-9]{32}$/);
      expect(saved()?.id).not.toBe('a'.repeat(32));
      expect(saved()?.t).toBe(START);
    }
    expect(await sent()).toHaveLength(4);
  });

  it('браузер не даёт хранить: событие уходит без номера, сервер посчитает по-старому', async () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => undefined,
    });
    load(POLICY);
    const events = await sent();
    expect(events).toHaveLength(1);
    expect(events[0].props.vid).toBeUndefined();
    // Отказ запомнить негде: кнопки нет
    expect(doc.querySelector('[data-stats-box]')?.hasAttribute('hidden')).toBe(true);
  });

  it('хранилища нет совсем: то же самое', async () => {
    vi.stubGlobal('localStorage', undefined);
    load(POLICY);
    const events = await sent();
    expect(events).toHaveLength(1);
    expect(events[0].props.vid).toBeUndefined();
    expect(doc.querySelector('[data-stats-box]')?.hasAttribute('hidden')).toBe(true);
  });
});

describe('отказ от учёта', () => {
  it('кнопка в политике: нажатие стирает номер, и события больше не уходят', async () => {
    load(POLICY);
    const box = doc.querySelector('[data-stats-box]');
    const button = doc.querySelector('[data-stats-toggle]');
    const state = doc.querySelector('[data-stats-state]');
    expect(box?.hasAttribute('hidden')).toBe(false);
    expect(button?.textContent).toBe('Не учитывать мои посещения');
    expect(button?.getAttribute('aria-pressed')).toBe('false');
    expect(state?.textContent).toBe('');
    expect(saved()).not.toBeNull();

    click(button);
    expect(store.getItem('lily_stats_off')).toBe('1');
    expect(saved()).toBeNull();
    expect(button?.textContent).toBe('Учитывать снова');
    expect(button?.getAttribute('aria-pressed')).toBe('true');
    expect(state?.textContent).toBe('Посещения с этого устройства не учитываются.');

    track('preview_play', { slug: 'glutes' });
    expect(await sent()).toHaveLength(1); // только просмотр страницы до отказа
    expect(saved()).toBeNull();
  });

  it('отказ действует на следующих страницах: ни события, ни номера', async () => {
    store.setItem('lily_stats_off', '1');
    load();
    track('checkout_start', { slug: 'glutes' });
    expect(await sent()).toEqual([]);
    expect(saved()).toBeNull();
  });

  it('«Учитывать снова» возвращает учёт с новым номером', async () => {
    load(POLICY);
    const before = saved()?.id;
    const button = doc.querySelector('[data-stats-toggle]');
    click(button);
    click(button);
    expect(store.getItem('lily_stats_off')).toBeNull();
    expect(button?.textContent).toBe('Не учитывать мои посещения');
    expect(doc.querySelector('[data-stats-state]')?.textContent).toBe('');

    track('preview_play', { slug: 'glutes' });
    const events = await sent();
    expect(events).toHaveLength(2);
    expect(events[1].props.vid).toMatch(/^[a-f0-9]{32}$/);
    expect(events[1].props.vid).not.toBe(before);
  });

  it('английская страница: тексты на английском', () => {
    load(POLICY, 'en');
    const button = doc.querySelector('[data-stats-toggle]');
    expect(button?.textContent).toBe('Don’t count my visits');
    click(button);
    expect(button?.textContent).toBe('Count my visits again');
    expect(doc.querySelector('[data-stats-state]')?.textContent).toBe('Visits from this device are not counted.');
  });

  it('на страницах политики есть блок отказа, скрытый до запуска скрипта', () => {
    for (const page of ['src/legal/privacy/index.html', 'src/en/legal/privacy/index.html']) {
      const html = read(page);
      const box = html.match(/<p data-stats-box hidden>[\s\S]*?<\/p>/)?.[0] ?? '';
      expect(box).toMatch(/<button type="button"[^>]*data-stats-toggle/);
      expect(box).toMatch(/<span data-stats-state role="status">/);
      expect(html).toContain('/js/analytics.js?v=');
    }
  });
});

describe('метка рекламного клика (fbc) для событий в Meta', () => {
  const AD = '/programs/glutes/?utm_source=meta_ads&utm_medium=paid&utm_campaign=glutes_sales&fbclid=IwY2xjawAbCdEf_123-xyz';
  const MARK = `fb.1.${START}.IwY2xjawAbCdEf_123-xyz`;

  function utm(): Record<string, string> | null {
    return JSON.parse(store.getItem('lily_utm') ?? 'null');
  }

  it('переход по рекламе (fbclid вместе с utm_source=meta_ads): метка записана и уходит с событиями', async () => {
    win.history.replaceState({}, '', AD);
    load();
    expect(utm()).toEqual({ utm_source: 'meta_ads', utm_medium: 'paid', utm_campaign: 'glutes_sales', fbc: MARK });
    track('buy_open', { slug: 'glutes' });
    const events = await sent();
    expect(events.map((e) => e.event)).toEqual(['page_view', 'buy_open']);
    expect(events[0].props.fbc).toBe(MARK);
    expect(events[1].props.fbc).toBe(MARK);
    // Адрес страницы уходит без параметров: сам fbclid в событии только внутри метки
    expect(events[0].props.path).toBe('/programs/glutes/');
  });

  it('fbclid без метки рекламы (ссылка из шапки Instagram, пересланная ссылка): метка не пишется', async () => {
    for (const url of ['/programs/glutes/?utm_source=instagram&utm_medium=bio&fbclid=TEST123', '/programs/glutes/?fbclid=TEST123', '/?utm_medium=paid&fbclid=TEST123']) {
      store.clear();
      win.history.replaceState({}, '', url);
      load();
      expect(utm()?.fbc, url).toBeUndefined();
    }
    expect((await sent()).some((e) => 'fbc' in e.props)).toBe(false);
    // Без меток UTM запись не заводится вовсе
    win.history.replaceState({}, '', '/programs/glutes/?fbclid=TEST123');
    store.clear();
    load();
    expect(utm()).toBeNull();
  });

  it('реклама без fbclid: метки нет', async () => {
    win.history.replaceState({}, '', '/programs/glutes/?utm_source=meta_ads&utm_medium=paid');
    load();
    expect(utm()).toEqual({ utm_source: 'meta_ads', utm_medium: 'paid' });
    expect((await sent())[0].props.fbc).toBeUndefined();
  });

  it('метки UTM первого касания остаются, метка клика добавляется к ним', () => {
    store.setItem('lily_utm', JSON.stringify({ utm_source: 'instagram', utm_medium: 'bio' }));
    win.history.replaceState({}, '', AD);
    load();
    expect(utm()).toEqual({ utm_source: 'instagram', utm_medium: 'bio', fbc: MARK });
  });

  it('новый клик по рекламе заменяет прежнюю метку', () => {
    win.history.replaceState({}, '', AD);
    load();
    vi.setSystemTime(START + DAY);
    win.history.replaceState({}, '', '/?utm_source=meta_ads&fbclid=SecondClick_2');
    load();
    expect(utm()).toEqual({ utm_source: 'meta_ads', utm_medium: 'paid', utm_campaign: 'glutes_sales', fbc: `fb.1.${START + DAY}.SecondClick_2` });
  });

  it('на следующих страницах метка берётся из хранилища', async () => {
    win.history.replaceState({}, '', AD);
    load();
    vi.setSystemTime(START + 2 * DAY);
    win.history.replaceState({}, '', '/gift/');
    load();
    track('checkout_start', { slug: 'glutes' });
    const events = await sent();
    expect(events.map((e) => e.props.fbc)).toEqual([MARK, MARK, MARK]);
    expect(utm()?.fbc).toBe(MARK);
  });

  it('через семь дней метка не уходит и стирается, метки UTM остаются', async () => {
    win.history.replaceState({}, '', AD);
    load();
    vi.setSystemTime(START + 7 * DAY + 60_000);
    win.history.replaceState({}, '', '/programs/glutes/');
    load();
    track('buy_open', { slug: 'glutes' });
    const events = await sent();
    expect(events).toHaveLength(3);
    expect(events[1].props.fbc).toBeUndefined();
    expect(events[2].props.fbc).toBeUndefined();
    expect(utm()).toEqual({ utm_source: 'meta_ads', utm_medium: 'paid', utm_campaign: 'glutes_sales' });
  });

  it('метка не того вида в хранилище не уходит и стирается', async () => {
    for (const bad of ['IwY2xjawAbCdEf', 'fb.1.123.abc', `fb.1.${START}.a b`, 42, { x: 1 }]) {
      store.setItem('lily_utm', JSON.stringify({ utm_source: 'meta_ads', fbc: bad }));
      load();
      expect(utm(), String(bad)).toEqual({ utm_source: 'meta_ads' });
    }
    expect((await sent()).some((e) => 'fbc' in e.props)).toBe(false);
  });

  it('fbclid с посторонними знаками или слишком длинный: метка не пишется', () => {
    for (const id of ['a%20b', '%3Cscript%3E', 'a.b', 'x'.repeat(481)]) {
      store.clear();
      win.history.replaceState({}, '', `/?utm_source=meta_ads&fbclid=${id}`);
      load();
      expect(utm(), id).toEqual({ utm_source: 'meta_ads' });
    }
  });

  it('отказ от учёта: метка не пишется', async () => {
    store.setItem('lily_stats_off', '1');
    win.history.replaceState({}, '', AD);
    load();
    expect(utm()).toEqual({ utm_source: 'meta_ads', utm_medium: 'paid', utm_campaign: 'glutes_sales' });
    expect(await sent()).toEqual([]);
  });

  it('кнопка «Не учитывать мои посещения» стирает метку, метки UTM остаются', () => {
    win.history.replaceState({}, '', AD);
    load(POLICY);
    expect(utm()?.fbc).toBe(MARK);
    click(doc.querySelector('[data-stats-toggle]'));
    expect(utm()).toEqual({ utm_source: 'meta_ads', utm_medium: 'paid', utm_campaign: 'glutes_sales' });
    // «Учитывать снова» метку не возвращает
    click(doc.querySelector('[data-stats-toggle]'));
    expect(utm()?.fbc).toBeUndefined();
  });

  it('браузер не даёт хранить: страница работает, событие уходит без метки', async () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => undefined,
    });
    win.history.replaceState({}, '', AD);
    load();
    const events = await sent();
    expect(events).toHaveLength(1);
    expect(events[0].props.fbc).toBeUndefined();
  });

  it('событие не может подменить метку своим свойством', async () => {
    win.history.replaceState({}, '', AD);
    load();
    track('buy_open', { slug: 'glutes', fbc: 'fb.1.1.чужая' });
    expect((await sent())[1].props.fbc).toBe(MARK);
    win.history.replaceState({}, '', '/');
    store.clear();
    load();
    track('buy_open', { slug: 'glutes', fbc: 'fb.1.1.x' });
    expect((await sent())[3].props.fbc).toBeUndefined();
  });

  it('испорченная запись меток: заводится заново из меток этого визита', () => {
    for (const broken of ['{не json', '{}', '"строка"', '[1,2]']) {
      store.setItem('lily_utm', broken);
      win.history.replaceState({}, '', AD);
      load();
      expect(utm(), broken).toEqual({ utm_source: 'meta_ads', utm_medium: 'paid', utm_campaign: 'glutes_sales', fbc: MARK });
    }
  });

  it('срок и вид метки в скрипте те же, что на сервере', () => {
    const server = read('server/meta-capi.ts');
    const ttl = SCRIPT.match(/var FBC_TTL = ([^;]+);/)?.[1];
    expect(ttl).toBe('7 * 24 * 60 * 60 * 1000');
    expect(server.match(/export const FBC_MAX_AGE_MS = ([^;]+);/)?.[1]).toBe(ttl);
    const shape = SCRIPT.match(/var FBC = (\/.+\/);/)?.[1];
    expect(shape).toBeTruthy();
    expect(server.match(/const FBC = (\/.+\/);/)?.[1]).toBe(shape);
  });

  it('событие петли первого экрана (hero_loop) скрипт пропускает вместе с её состоянием', async () => {
    load();
    track('hero_loop', { state: 'blocked' });
    const events = await sent();
    expect(events.map((e) => e.event)).toEqual(['page_view', 'hero_loop']);
    expect(events[1].props.state).toBe('blocked');
  });

  it('версия analytics.js одна на всех страницах и в шаблоне страниц с сервера', () => {
    const layout = read('server/pages/layout.ts');
    const v = Number(layout.match(/analyticsJs: (\d+)/)?.[1]);
    expect(v).toBeGreaterThanOrEqual(7);
    const pages = [
      'src/index.html', 'src/en/index.html',
      'src/login/index.html', 'src/en/login/index.html', 'src/account/index.html', 'src/en/account/index.html',
      'src/free/index.html', 'src/en/free/index.html', 'src/free/glutes/index.html', 'src/en/free/glutes/index.html', 'src/links/index.html', 'src/en/links/index.html',
      'src/checkout/success/index.html', 'src/en/checkout/success/index.html', 'src/checkout/cancel/index.html', 'src/en/checkout/cancel/index.html',
      'src/legal/privacy/index.html', 'src/en/legal/privacy/index.html', 'src/legal/terms/index.html', 'src/en/legal/terms/index.html',
    ];
    for (const page of pages) {
      const found = read(page).match(/\/js\/analytics\.js\?v=(\d+)/);
      expect(found, page).not.toBeNull();
      expect(Number(found?.[1]), page).toBe(v);
    }
  });
});

describe('замер: сколько были на странице и докуда долистали', () => {
  // Стенд открыт на странице кабинета (vitest.ui.config.ts), а там замера нет: тесты идут на главной
  beforeEach(() => win.history.replaceState({}, '', '/'));

  it('через 5, 15 и 30 секунд на странице уходит page_time с числом секунд', async () => {
    load();
    vi.advanceTimersByTime(4_000);
    expect(await measured()).toEqual([]);
    vi.advanceTimersByTime(1_000);
    expect(await measured()).toEqual([['page_time', 5]]);
    vi.advanceTimersByTime(26_000);
    expect(await measured()).toEqual([
      ['page_time', 5],
      ['page_time', 15],
      ['page_time', 30],
    ]);
    // Тот же посетитель и та же страница, что у просмотра
    const [view, first] = await sent();
    expect(first.props.vid).toBe(view.props.vid);
    expect(first.props.path).toBe(view.props.path);
  });

  it('пока вкладка скрыта, секунды не идут', async () => {
    load();
    vi.advanceTimersByTime(3_000);
    setVisibility('hidden');
    vi.advanceTimersByTime(10 * 60_000);
    expect(await measured()).toEqual([]);
    setVisibility('visible');
    vi.advanceTimersByTime(1_000);
    expect(await measured()).toEqual([]);
    vi.advanceTimersByTime(1_000);
    expect(await measured()).toEqual([['page_time', 5]]);
  });

  it('после пяти минут замер времени кончается: шесть отметок на страницу', async () => {
    load();
    vi.advanceTimersByTime(3 * 60 * 60_000);
    expect(await measured()).toEqual([
      ['page_time', 5],
      ['page_time', 15],
      ['page_time', 30],
      ['page_time', 60],
      ['page_time', 120],
      ['page_time', 300],
    ]);
  });

  it('прокрутка: уходит самая дальняя новая отметка, каждая один раз', async () => {
    // Листать можно 4000 px: 10% это 400 px от верха
    setPage(4800, 800);
    load();
    scrollTo(200);
    expect(await measured()).toEqual([]);
    scrollTo(450);
    expect(await measured()).toEqual([['page_scroll', 10]]);
    // Вернулась наверх и снова вниз до того же места: новой отметки нет
    scrollTo(0);
    scrollTo(450);
    expect(await measured()).toEqual([['page_scroll', 10]]);
    // Сразу до 60%: уходит одна отметка 50, без 25
    scrollTo(2400);
    expect(await measured()).toEqual([
      ['page_scroll', 10],
      ['page_scroll', 50],
    ]);
    // До самого низа (с запасом в несколько пикселей): 100
    scrollTo(3990);
    expect(await measured()).toEqual([
      ['page_scroll', 10],
      ['page_scroll', 50],
      ['page_scroll', 100],
    ]);
  });

  it('несколько прокруток подряд замеряются один раз, по последнему месту', async () => {
    setPage(4800, 800);
    load();
    for (const y of [100, 600, 1100]) {
      setScroll(y);
      win.dispatchEvent(new win.Event('scroll'));
    }
    vi.advanceTimersByTime(300);
    expect(await measured()).toEqual([['page_scroll', 25]]);
  });

  it('страницу в один экран листать некуда: прокрутка не считается', async () => {
    setPage(850, 800);
    load();
    scrollTo(50);
    expect(await measured()).toEqual([]);
  });

  it('в кабинете, на входе и на возврате из оплаты замера нет, просмотр страницы уходит', async () => {
    for (const path of ['/account/', '/en/account/', '/login/', '/en/login/', '/checkout/success/', '/en/checkout/cancel/']) {
      win.history.replaceState({}, '', path);
      setPage(4800, 800);
      load();
      scrollTo(3000);
      vi.advanceTimersByTime(60_000);
    }
    const events = await sent();
    expect(events.map((e) => e.event)).toEqual(Array(6).fill('page_view'));
    expect(events[0].props.path).toBe('/account/');
  });

  it('на странице программы замер есть', async () => {
    win.history.replaceState({}, '', '/programs/glutes/');
    setPage(4800, 800);
    load();
    scrollTo(3000);
    vi.advanceTimersByTime(5_000);
    expect(await measured()).toEqual([
      ['page_scroll', 75],
      ['page_time', 5],
    ]);
    expect((await sent())[1].props.path).toBe('/programs/glutes/');
  });

  it('отметки в скрипте те же, что принимает сервер', () => {
    const server = read('functions/api/events.ts');
    const list = (text: string, re: RegExp): number[] => JSON.parse(text.match(re)?.[1] ?? '[]');
    const time = list(SCRIPT, /var TIME_MARKS = (\[[^\]]+\]);/);
    const scroll = list(SCRIPT, /var SCROLL_MARKS = (\[[^\]]+\]);/);
    expect(time).toHaveLength(6);
    expect(scroll).toHaveLength(5);
    expect(list(server, /page_time: \{ prop: 'seconds', values: (\[[^\]]+\]) \}/)).toEqual(time);
    expect(list(server, /page_scroll: \{ prop: 'percent', values: (\[[^\]]+\]) \}/)).toEqual(scroll);
  });

  it('отказ от учёта выключает и замер', async () => {
    store.setItem('lily_stats_off', '1');
    setPage(4800, 800);
    load();
    scrollTo(3000);
    vi.advanceTimersByTime(60_000);
    expect(await sent()).toEqual([]);
  });
});
