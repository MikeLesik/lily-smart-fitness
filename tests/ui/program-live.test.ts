// Живой первый экран страницы программы в браузере (src/js/program.js, 27.12.2026): беззвучная петля фоном,
// по нажатию минута с голосом Лили в том же video. Плеер Stream тут не нужен: звук в браузерах Apple включается
// только нажатием внутри того же документа, а video стоит прямо на странице, поэтому минута идёт с первого нажатия.
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderProgramPage } from '../../server/pages/program';
import type { Catalog } from '../../server/catalog';
import fixture from '../fixtures/catalog.json';
import realCatalog from '../../content/catalog.json';
import { $, click, doc, FakeServer, flush, read, restoreFromCache, setup, win } from './harness';

setup();

const SCRIPT = read('src/js/program.js');
const ROOT = path.resolve(import.meta.dirname, '../..');

const LIVE = {
  loop: '/assets/videos/postpartum/hero-loop.mp4?v=3',
  poster: '/assets/videos/postpartum/hero-loop.jpg?v=3',
  minute: '/assets/videos/postpartum/minute.mp4?v=3',
  minuteSec: 52,
  captions: '/assets/videos/postpartum/minute.en.vtt?v=3',
  hint: { ru: 'Вдох: таз назад. Выдох: толкаемся стопой.', en: 'Inhale: hips back. Exhale: push through the foot.' },
};

const UA = {
  iphoneInstagram:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/23C55 Instagram 410.0.0.25.76 (iPhone17,3; iOS 27_2; ru_RU; ru; scale=3.00; 1206x2622)',
  androidChrome: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
};

interface PageOptions {
  lang?: 'ru' | 'en';
  ua?: string;
  /** Системная настройка «меньше движения». */
  calm?: boolean;
  /** Экономия трафика. */
  saveData?: boolean;
  /** Браузер отказал в запуске (режим энергосбережения iPhone). */
  blocked?: boolean;
  /** Медленная сеть: браузер запуск принял, но видео ещё не пошло. */
  slow?: boolean;
}

interface Page {
  track: ReturnType<typeof vi.fn>;
  play: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  server: FakeServer;
  /** Блок подошёл к экрану (on) или ушёл с него: срабатывают наблюдатели страницы, которые следят за этим блоком. */
  seen: (selector: string, on: boolean) => void;
}

/** Что тесты читают у video: свойства, которые ставит скрипт. */
interface V {
  muted: boolean;
  loop: boolean;
  controls: boolean;
  paused: boolean;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  querySelector(selector: string): { getAttribute(name: string): string | null; hasAttribute(name: string): boolean } | null;
  dispatchEvent(event: unknown): boolean;
}

/** Элемент спрятан атрибутом hidden. */
function hidden(selector: string): boolean {
  return $(selector)!.hasAttribute('hidden');
}

async function page(opts: PageOptions = {}): Promise<Page> {
  const lang = opts.lang ?? 'ru';
  const c = structuredClone(fixture) as unknown as Catalog;
  const cat = c.categories.find((x) => x.slug === 'postpartum')!;
  Object.assign(cat, { landscape: true, heroLive: LIVE });
  const html = renderProgramPage(cat, lang);
  doc.documentElement.setAttribute('lang', lang);
  doc.body.innerHTML = html
    .slice(html.indexOf('<body'), html.indexOf('</body>'))
    .replace(/^<body[^>]*>/, '')
    .replace(/<script\b[^>]*><\/script>/g, '');
  const server = new FakeServer().on(`GET /api/videos/${$('[data-preview]')!.getAttribute('data-preview')}/playback`, {
    body: { kind: 'iframe', url: 'https://customer-test.cloudflarestream.com/token123/iframe' },
  });
  vi.stubGlobal('fetch', server.fetch);
  const track = vi.fn();
  vi.stubGlobal('track', track);
  const video = $('[data-live-video]') as unknown as V;
  let paused = true;
  Object.defineProperty(video, 'paused', { get: () => paused, configurable: true });
  const play = vi.fn(() => {
    if (opts.blocked) return Promise.reject(new Error('NotAllowedError'));
    paused = false;
    if (!opts.slow) video.dispatchEvent(new win.Event('playing'));
    return Promise.resolve();
  });
  const pause = vi.fn(() => {
    paused = true;
  });
  Object.defineProperty(video, 'play', { value: play, configurable: true });
  Object.defineProperty(video, 'pause', { value: pause, configurable: true });
  vi.stubGlobal(
    'navigator',
    { userAgent: opts.ua ?? UA.androidChrome, maxTouchPoints: 5, connection: { saveData: Boolean(opts.saveData) } },
  );
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: Boolean(opts.calm) && q.includes('prefers-reduced-motion') }));
  const observers: Array<{ targets: unknown[]; fire: (on: boolean) => void }> = [];
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      private self: { targets: unknown[]; fire: (on: boolean) => void };
      constructor(cb: (entries: Array<{ isIntersecting: boolean; target: unknown }>) => void) {
        const self = {
          targets: [] as unknown[],
          fire: (on: boolean) => cb(self.targets.map((target) => ({ isIntersecting: on, target }))),
        };
        this.self = self;
        observers.push(self);
      }
      observe(el: unknown) {
        this.self.targets.push(el);
      }
      unobserve() {}
      disconnect() {
        this.self.targets = [];
      }
    },
  );
  const seen = (selector: string, on: boolean) => {
    const el = $(selector);
    for (const o of observers) if (o.targets.includes(el)) o.fire(on);
  };
  new Function(SCRIPT)();
  await flush();
  return { track, play, pause, server, seen };
}

const root = () => $('[data-live]')!;
const video = () => $('[data-live-video]') as unknown as V;
const events = (track: ReturnType<typeof vi.fn>, name: string) => track.mock.calls.filter((c) => c[0] === name).map((c) => c[1]);

afterEach(() => {
  vi.unstubAllGlobals();
  doc.head.innerHTML = '';
});

describe('петля первого экрана', () => {
  it('идёт сама и без звука, в статистику уходит одна отметка «петля пошла»', async () => {
    const p = await page();
    expect(video().muted).toBe(true);
    expect(video().loop).toBe(true);
    expect(events(p.track, 'hero_loop')).toEqual([{ state: 'playing' }]);
    // Повторный круг петли новой отметки не даёт
    video().dispatchEvent(new win.Event('playing'));
    expect(events(p.track, 'hero_loop')).toHaveLength(1);
  });

  it('браузер отказал в запуске: остаётся кадр, в статистике «петля не пошла», кнопки работают', async () => {
    const p = await page({ blocked: true, ua: UA.iphoneInstagram });
    await flush(5000);
    expect(events(p.track, 'hero_loop')).toEqual([{ state: 'blocked' }]);
    expect(root().classList.contains('is-playing')).toBe(false);
    expect($('.prg-live-try')).not.toBeNull();
  });

  it('системная настройка «меньше движения»: петля стоит на кадре', async () => {
    const p = await page({ calm: true });
    expect(video().hasAttribute('autoplay')).toBe(false);
    expect(p.pause).toHaveBeenCalled();
    expect(p.play).not.toHaveBeenCalled();
    expect(events(p.track, 'hero_loop')).toEqual([{ state: 'off' }]);
  });

  it('экономия трафика: петля не грузится и не идёт', async () => {
    const p = await page({ saveData: true });
    expect(p.play).not.toHaveBeenCalled();
    expect(events(p.track, 'hero_loop')).toEqual([{ state: 'off' }]);
  });

  it('первый экран ушёл за край: петля встаёт на паузу, вернулся: идёт дальше', async () => {
    const p = await page();
    p.play.mockClear();
    p.seen('[data-live-video]', false);
    expect(p.pause).toHaveBeenCalledTimes(1);
    expect(video().paused).toBe(true);
    p.seen('[data-live-video]', true);
    expect(p.play).toHaveBeenCalledTimes(1);
    expect(video().paused).toBe(false);
  });

  it('пролистали дальше, пока петля ещё грузилась: пауза за краем экрана не записывается как отказ браузера', async () => {
    const p = await page({ slow: true });
    p.seen('[data-live-video]', false);
    await flush(5000);
    expect(events(p.track, 'hero_loop')).toEqual([]);
  });

  it('минуту со звуком уход первого экрана за край не останавливает', async () => {
    const p = await page();
    await click($('.prg-live-try'));
    p.pause.mockClear();
    p.seen('[data-live-video]', false);
    expect(p.pause).not.toHaveBeenCalled();
  });

  it('страницу вернули кнопкой «Назад» со страницы оплаты: петля идёт дальше', async () => {
    const p = await page();
    p.play.mockClear();
    await restoreFromCache();
    expect(p.play).toHaveBeenCalledTimes(1);
  });
});

describe('минута с голосом Лили', () => {
  it.each([
    ['золотая кнопка', '.prg-live-try'],
    ['нажатие по самому видео', '.prg-live-tap'],
  ])('%s: тот же video играет минуту со звуком и с управлением, с первого нажатия', async (_name, selector) => {
    const p = await page({ ua: UA.iphoneInstagram });
    p.play.mockClear();
    await click($(selector));
    const v = video();
    expect(v.getAttribute('src')).toBe(LIVE.minute);
    expect(v.muted).toBe(false);
    expect(v.loop).toBe(false);
    expect(v.controls).toBe(true);
    expect(p.play).toHaveBeenCalledTimes(1);
    expect(root().classList.contains('is-playing')).toBe(true);
    // Слой нажатия убран: дальше нажатия получает сам плеер; кнопка закрытия показана
    expect(hidden('.prg-live-tap')).toBe(true);
    expect(hidden('[data-live-close]')).toBe(false);
  });

  it('запуск минуты считается в статистике как превью, один раз', async () => {
    const p = await page();
    await click($('.prg-live-try'));
    expect(events(p.track, 'preview_play')).toEqual([{ video_id: 'postpartum-minute' }]);
    await click($('[data-live-close]'));
    await click($('.prg-live-try'));
    expect(events(p.track, 'preview_play')).toHaveLength(1);
  });

  it('минута кончилась: поверх последнего кадра «Купить» и «Посмотреть ещё раз», управление убрано', async () => {
    await page();
    await click($('.prg-live-try'));
    expect(hidden('[data-live-end]')).toBe(true);
    video().dispatchEvent(new win.Event('ended'));
    expect(hidden('[data-live-end]')).toBe(false);
    expect(root().classList.contains('is-ended')).toBe(true);
    expect(video().controls).toBe(false);
    expect($('[data-live-end] [data-buy="postpartum"]')).not.toBeNull();
  });

  it('«Посмотреть ещё раз» запускает минуту снова', async () => {
    const p = await page();
    await click($('.prg-live-try'));
    video().dispatchEvent(new win.Event('ended'));
    p.play.mockClear();
    await click($('[data-live-again]'));
    expect(p.play).toHaveBeenCalledTimes(1);
    expect(hidden('[data-live-end]')).toBe(true);
    expect(root().classList.contains('is-ended')).toBe(false);
    expect(video().controls).toBe(true);
  });

  it('кнопка закрытия возвращает петлю: без звука, по кругу, без управления', async () => {
    const p = await page();
    await click($('.prg-live-try'));
    p.play.mockClear();
    await click($('[data-live-close]'));
    const v = video();
    expect(v.getAttribute('src')).toBe(LIVE.loop);
    expect(v.muted).toBe(true);
    expect(v.loop).toBe(true);
    expect(v.controls).toBe(false);
    expect(p.play).toHaveBeenCalledTimes(1);
    expect(root().classList.contains('is-playing')).toBe(false);
    expect(hidden('.prg-live-tap')).toBe(false);
    expect(hidden('[data-live-close]')).toBe(true);
  });

  it('конец круга петли экран «после минуты» не показывает', async () => {
    await page();
    video().dispatchEvent(new win.Event('ended'));
    expect(hidden('[data-live-end]')).toBe(true);
  });

  it('английская страница: к минуте подключены английские субтитры и они включены', async () => {
    await page({ lang: 'en' });
    expect(video().querySelector('track')).toBeNull();
    await click($('.prg-live-try'));
    const t = video().querySelector('track')!;
    expect(t.getAttribute('src')).toBe(LIVE.captions);
    expect(t.getAttribute('srclang')).toBe('en');
    expect(t.getAttribute('kind')).toBe('subtitles');
    expect(t.hasAttribute('default')).toBe(true);
    // Вернулись к петле: субтитры убраны
    await click($('[data-live-close]'));
    expect(video().querySelector('track')).toBeNull();
  });

  it('русская страница субтитры не подключает', async () => {
    await page();
    await click($('.prg-live-try'));
    expect(video().querySelector('track')).toBeNull();
  });
});

describe('стили живого первого экрана', () => {
  const css = read('src/css/programs.css');

  it('пока идёт минута, кнопки спрятаны, но место занимают: липкая полоса «Купить» следит за ними и не выезжает на видео', () => {
    const rule = css.match(/\.prg-live\.is-playing \.prg-live-offer \{([^}]*)\}/)?.[1] ?? '';
    expect(rule).toContain('visibility: hidden');
    expect(rule).not.toContain('display');
  });

  it('кнопка закрытия стоит справа под верхним углом: в самих углах видео у iPhone свои кнопки (на весь экран и звук), а по центру лицо Лили', () => {
    const rule = css.match(/\.prg-live-close \{([^}]*)\}/)?.[1] ?? '';
    expect(rule).toContain('top: 3.5rem;');
    expect(rule).toContain('right: 0.5rem;');
    expect(rule).not.toMatch(/\bleft:/);
  });

  it('пока идёт минута, круглая кнопка чата убрана: на iPhone она ложилась на полосу перемотки видео', () => {
    expect(css).toMatch(/body:has\(\.prg-live\.is-playing\) \.chat-launcher \{\s*display: none;/);
  });

  it('телефон: строки под кнопками не заходят под круглую кнопку чата в правом нижнем углу', () => {
    expect(css).toMatch(/@media \(max-width: 767px\) \{\s*\.prg-live-offer \.prg-hero-terms,\s*\.prg-live-offer \.prg-hero-lang \{\s*padding-right: 4rem;/);
  });

  it('узкий телефон: золотая кнопка и строка над ней помещаются в одну строку', () => {
    const narrow = css.slice(css.indexOf('/* Живой первый экран: узкий телефон */'));
    expect(narrow).toMatch(/@media \(max-width: 374px\) \{[^@]*\.prg-live-try \{[^}]*letter-spacing: 0\.06em;/);
    expect(narrow).toMatch(/@media \(max-width: 374px\) \{[^@]*\.prg-live-line \{[^}]*font-size: var\(--text-xs\);/);
  });

  it('телефон: рядом с названием строки нет и подсказки по технике нет, над кнопками одна строка о программе', () => {
    const phone = css.slice(css.indexOf('/* Живой первый экран: телефон, одна строка над кнопками */'));
    expect(phone).toMatch(/@media \(max-width: 767px\) \{\s*\.prg-live-head \.prg-sub,\s*\.prg-live-hint \{\s*display: none;/);
    // С 768 px наоборот: строка стоит рядом с названием, над кнопками подсказка
    expect(css).toMatch(/@media \(min-width: 768px\) \{[^@]*\.prg-live-line \{\s*display: none;/);
  });
});

describe('плеер превью тренировок на странице с живым первым экраном', () => {
  it('iPhone: плеер Stream не ставится при загрузке страницы, а ждёт, пока его блок подойдёт к экрану', async () => {
    const p = await page({ ua: UA.iphoneInstagram });
    const route = `GET /api/videos/${$('[data-preview]')!.getAttribute('data-preview')}/playback`;
    expect(p.server.count(route)).toBe(0);
    expect($('[data-preview] iframe')).toBeNull();
    p.seen('[data-preview]', true);
    await flush();
    expect(p.server.count(route)).toBe(1);
    expect($('[data-preview] iframe')).not.toBeNull();
  });
});

describe('настоящий каталог: живой первый экран «Круглых ягодиц»', () => {
  const glutes = (realCatalog as unknown as Catalog).categories.find((c) => c.slug === 'glutes')!;
  const live = glutes.heroLive!;
  const file = (url: string) => path.join(ROOT, 'src', url.split('?')[0]);

  it('петля, кадр, минута и английские субтитры лежат в проекте, у каждого адреса есть версия', () => {
    for (const url of [live.loop, live.poster, live.minute, live.captions!]) {
      expect(url).toMatch(/^\/assets\/videos\/glutes\/[\w.-]+\?v=\d+$/);
      expect(existsSync(file(url)), url).toBe(true);
    }
  });

  it('петля лёгкая (до 700 КБ), кадр до 120 КБ, минута до 6 МБ', () => {
    expect(statSync(file(live.loop)).size).toBeLessThan(700 * 1024);
    expect(statSync(file(live.poster)).size).toBeLessThan(120 * 1024);
    expect(statSync(file(live.minute)).size).toBeLessThan(6 * 1024 * 1024);
  });

  it('подсказка по технике есть на двух языках, минута около минуты', () => {
    expect(live.hint?.ru).toBeTruthy();
    expect(live.hint?.en).toBeTruthy();
    expect(live.minuteSec).toBeGreaterThan(40);
    expect(live.minuteSec).toBeLessThan(90);
  });

  it('субтитры минуты: WebVTT, реплики идут по порядку и кончаются до конца видео', () => {
    const vtt = readFileSync(file(live.captions!), 'utf8');
    expect(vtt.startsWith('WEBVTT')).toBe(true);
    const sec = (s: string) => s.split(':').reduce((a, x) => a * 60 + Number(x), 0);
    const cues = [...vtt.matchAll(/(\d\d:\d\d:\d\d\.\d{3}) --> (\d\d:\d\d:\d\d\.\d{3})/g)].map((m) => [sec(m[1]), sec(m[2])]);
    expect(cues.length).toBeGreaterThan(8);
    let prev = 0;
    for (const [a, b] of cues) {
      expect(a).toBeGreaterThanOrEqual(prev);
      expect(b).toBeGreaterThan(a);
      prev = b;
    }
    expect(prev).toBeLessThanOrEqual(live.minuteSec + 0.5);
  });
});

describe('главная: текст первого экрана виден сразу', () => {
  it.each(['src/index.html', 'src/en/index.html'])('%s: у текста первого экрана нет появления лесенкой', (file) => {
    const html = read(file);
    const first = html.slice(html.indexOf('<section'), html.indexOf('</section>'));
    expect(first).toContain('hero-title');
    expect(first).not.toContain('hero-fade');
  });
});
