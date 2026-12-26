// Страницы «email → код → кабинет» (src/js/lead.js) в браузерной среде: бесплатный урок /free/ и страница одной
// бесплатной тренировки для рекламы /free/glutes/ (с 25.12.2026). Разметка берётся из настоящих файлов страниц.
import { describe, expect, it, vi } from 'vitest';
import { $, $$, doc, FakeServer, flush, read, setup, text, win } from './harness';
import { catalog, GUEST, me, video, type FxCatalog } from './fixtures';

setup();

const SCRIPT = read('src/js/lead.js');
const PAGES = {
  lesson: 'src/free/index.html',
  lessonEn: 'src/en/free/index.html',
  workout: 'src/free/glutes/index.html',
  workoutEn: 'src/en/free/glutes/index.html',
};

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
  };
}

/** Каталог, где в бесплатном разделе вертикальный урок и горизонтальная тренировка на 5 минут. */
function withWorkout(): FxCatalog {
  const cat = catalog();
  cat.categories.find((c) => c.slug === 'free')!.videos.push(
    video('free-02', { ru: 'Тренировка для ягодиц: 5 минут', en: 'Glutes workout: 5 minutes' }, {
      durationSec: 301,
      description: { ru: 'Короткая тренировка из программы «Круглые ягодицы».', en: 'A short workout from the Round glutes program.' },
      landscape: true,
    }),
  );
  return cat;
}

async function page(file: string, server: FakeServer): Promise<void> {
  const html = read(file);
  doc.documentElement.setAttribute('lang', /<html lang="en"/.test(html) ? 'en' : 'ru');
  // Теги script страницы happy-dom не грузит: убираем их, скрипт формы запускаем сами
  doc.body.innerHTML = html
    .slice(html.indexOf('<body'), html.indexOf('</body>'))
    .replace(/^<body[^>]*>/, '')
    .replace(/<script\b[^>]*><\/script>/g, '');
  vi.stubGlobal('fetch', server.fetch);
  vi.stubGlobal('localStorage', memoryStorage());
  new Function(SCRIPT)();
  await flush();
}

const titles = () => $$('[data-free="videos"] .cab-video-title').map((el) => text(el));
const step = () => $('#lead')?.getAttribute('data-step');

describe('страница бесплатной тренировки для рекламы /free/glutes/', () => {
  it('гостья видит форму без галочки писем, в «Что внутри» только эта тренировка', async () => {
    await page(PAGES.workout, FakeServer.with(GUEST, withWorkout()));
    expect(step()).toBe('email');
    expect(text($('h1'))).toBe('Бесплатная тренировка');
    expect(text($('#lead-form button[type="submit"]'))).toBe('Получить тренировку');
    expect($('#lead-consent')).toBeNull();
    expect(text($('[data-lead-step="email"] .lead-fine'))).toBe(
      'Email нужен, чтобы открыть тренировку. Будем присылать письма от Лили: первые две недели через день, потом раз в неделю. Отписаться можно в любом письме или в кабинете. Политика обработки данных',
    );
    expect(titles()).toEqual(['Тренировка для ягодиц: 5 минут']);
    expect(text($('[data-free="videos"] .cab-video-meta'))).toBe('5 мин');
  });

  it('вошедшую ведёт прямо на эту тренировку, а не в раздел', async () => {
    await page(PAGES.workout, FakeServer.with(me(), withWorkout()));
    expect(step()).toBe('member');
    expect($('[data-lesson-link]')?.getAttribute('href')).toBe('/account/#/v/free-02');
    const jump = $('[data-lead-jump]');
    expect(jump?.getAttribute('href')).toBe('/account/#/v/free-02');
    expect(text(jump)).toBe('Смотреть тренировку');
  });

  it('тренировки в каталоге нет: вместо формы «скоро»', async () => {
    await page(PAGES.workout, FakeServer.with(GUEST, catalog()));
    expect(step()).toBe('soon');
    expect(text($('[data-lead-step="soon"] .lead-soon'))).toBe('Тренировка скоро появится.');
  });

  it('английская страница: те же правила, ссылка в английский кабинет', async () => {
    await page(PAGES.workoutEn, FakeServer.with(me(), withWorkout()));
    expect(text($('h1'))).toBe('Free workout');
    expect(titles()).toEqual(['Glutes workout: 5 minutes']);
    expect($('[data-lesson-link]')?.getAttribute('href')).toBe('/en/account/#/v/free-02');
    expect(text($('[data-lead-jump]'))).toBe('Watch the workout');
  });

  it('заявка несёт id тренировки (сервер запомнит, за чем пришли); с /free/ id не уходит', async () => {
    const submit = async (file: string) => {
      const s = FakeServer.with(GUEST, withWorkout()).on('POST /api/leads', { body: { ok: true } });
      await page(file, s);
      ($('#lead-email') as unknown as { value: string }).value = 'anna@example.com';
      $('#lead-form')!.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
      await flush();
      return s.calls.find((c) => c.path === '/api/leads')!.body as Record<string, unknown>;
    };
    expect(await submit(PAGES.workout)).toMatchObject({ email: 'anna@example.com', consent: true, video: 'free-02' });
    expect(await submit(PAGES.lesson)).not.toHaveProperty('video');
  });

  it('галочки писем нет ни на одной из четырёх страниц: заявка сама даёт согласие, под кнопкой сказано, где его отключить', async () => {
    for (const file of Object.values(PAGES)) {
      const html = read(file);
      expect(html, file).not.toContain('lead-consent');
      expect(html, file).not.toContain('type="checkbox"');
      const s = FakeServer.with(GUEST, withWorkout()).on('POST /api/leads', { body: { ok: true } });
      await page(file, s);
      const fine = text($('[data-lead-step="email"] .lead-fine'));
      if (/<html lang="en"/.test(html)) expect(fine, file).toContain("We'll also send you emails from Lily: every other day for the first two weeks, then once a week. You can unsubscribe in any email or in your account.");
      else expect(fine, file).toContain('Будем присылать письма от Лили: первые две недели через день, потом раз в неделю. Отписаться можно в любом письме или в кабинете.');
      ($('#lead-email') as unknown as { value: string }).value = 'anna@example.com';
      $('#lead-form')!.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
      await flush();
      expect(s.calls.find((c) => c.path === '/api/leads')!.body, file).toMatchObject({ email: 'anna@example.com', consent: true });
    }
  });

  it('подключает тот же скрипт, что и /free/', () => {
    const version = (file: string) => read(file).match(/<script src="\/js\/lead\.js\?v=(\d+)"><\/script>/)?.[1];
    expect(version(PAGES.lesson)).toBeTruthy();
    for (const file of [PAGES.lessonEn, PAGES.workout, PAGES.workoutEn]) expect(version(file)).toBe(version(PAGES.lesson));
  });

  // С 26.12.2026 страница открыта для поиска (Михаил: «Да собери»): это единственная страница сайта под запрос
  // «бесплатная тренировка для ягодиц дома». До этого она была закрыта как рекламная.
  it('страница открыта для поиска: запрета индексации нет, canonical на себя, в заголовке есть «дома»', () => {
    const pages = [
      { file: PAGES.workout, url: 'https://lily.coach/free/glutes/', title: 'Бесплатная тренировка для ягодиц дома, 5 минут · Lily' },
      { file: PAGES.workoutEn, url: 'https://lily.coach/en/free/glutes/', title: 'Free glutes workout at home, 5 minutes · Lily' },
    ];
    for (const p of pages) {
      const html = read(p.file);
      expect(html, p.file).not.toMatch(/<meta name="robots"[^>]*noindex/i);
      expect(html, p.file).toContain(`<link rel="canonical" href="${p.url}">`);
      expect(html, p.file).toContain(`<title>${p.title}</title>`);
    }
  });
});

describe('страница бесплатного урока /free/ с двумя видео в разделе', () => {
  it('показывает оба видео и ведёт в раздел', async () => {
    await page(PAGES.lesson, FakeServer.with(me(), withWorkout()));
    expect(titles()).toEqual(['Диастаз: 3 причины', 'Тренировка для ягодиц: 5 минут']);
    expect(text($('[data-free="video"]'))).toBe('2 видео');
    expect($('[data-lesson-link]')?.getAttribute('href')).toBe('/account/#/c/free');
    expect(text($('[data-lead-jump]'))).toBe('Смотреть урок');
  });

  it('заголовок страницы остаётся «Бесплатный урок», как бы ни назывался раздел в кабинете', async () => {
    const renamed = () => {
      const cat = withWorkout();
      cat.categories.find((c) => c.slug === 'free')!.title = { ru: 'Бесплатные видео', en: 'Free videos' };
      return cat;
    };
    await page(PAGES.lesson, FakeServer.with(GUEST, renamed()));
    expect(text($('#lead-title'))).toBe('Бесплатный урок');
    await page(PAGES.lessonEn, FakeServer.with(GUEST, renamed()));
    expect(text($('#lead-title'))).toBe('Free lesson');
  });
});
