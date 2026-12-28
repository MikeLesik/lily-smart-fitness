// Экраны кабинета: гость, открытая и закрытая программа, вид видео (kind), галочка писем в профиле.
import { describe, expect, it } from 'vitest';
import { $, $$, app, boot, click, FakeServer, fakeStream, go, setup, text } from './harness';
import { catalog, glutes, GLUTES_UNTIL, GUEST, me, owns, postpartum, USER, video, withoutKind, type FxCatalog } from './fixtures';

const spies = setup();

/** Покупательница «Круглых ягодиц»: доступ до 31 января. */
const OWNER = me({ entitlements: [owns('glutes', GLUTES_UNTIL)] });

/** Строки списка тренировок: название и то, куда ведёт строка (null = не ссылка). */
function rows(): { title: string; href: string | null; meta: string }[] {
  return $$('ol.cab-videos > li').map((li) => ({
    title: text(li.querySelector('.cab-video-title')),
    href: li.querySelector('a.cab-video')?.getAttribute('href') ?? null,
    meta: text(li.querySelector('.cab-video-meta')),
  }));
}

/** Каталог, в котором у «Круглых ягодиц» есть ещё одно видео (вставлено после разминки). */
function glutesWith(extra: ReturnType<typeof video>): FxCatalog {
  const cat = glutes();
  cat.videos.splice(2, 0, extra);
  return catalog({ categories: [cat] });
}

describe('гость', () => {
  it('уходит на вход и после него вернётся на тот же экран', async () => {
    const server = FakeServer.with(GUEST, catalog());
    await boot(server, { hash: '#/c/glutes' });

    expect(spies.replace).toHaveBeenCalledTimes(1);
    expect(spies.replace).toHaveBeenCalledWith('/login/?next=' + encodeURIComponent('/account/#/c/glutes'));
    // Кабинет гостю не рисуется: на экране остаётся строка загрузки, пока браузер уходит на вход
    expect($('.cab-loading')).not.toBeNull();
    expect($('h1')).toBeNull();
  });

  it('в английском кабинете уходит на /en/login/', async () => {
    await boot(FakeServer.with(GUEST, catalog()), { lang: 'en' });

    expect(spies.replace).toHaveBeenCalledWith('/en/login/?next=' + encodeURIComponent('/en/account/'));
  });
});

describe('дни выхода новых тренировок (releaseDays, releaseDate)', () => {
  /** «Круглые ягодицы», где у второй и третьей тренировки назначен день, у четвёртой нет. */
  function scheduled(): FxCatalog {
    const cat = glutes();
    cat.releaseDays = { ru: 'по понедельникам и четвергам', en: 'every Monday and Thursday' };
    cat.videos.find((v) => v.id === 'glutes-02')!.releaseDate = '2026-12-07';
    cat.videos.find((v) => v.id === 'glutes-03')!.releaseDate = '2026-12-10';
    cat.videos.find((v) => v.id === 'glutes-04')!.releaseDate = null;
    return catalog({ categories: [cat] });
  }

  it('открытая программа: у будущих тренировок день выхода, без дня «Скоро», под списком дни недели', async () => {
    await boot(FakeServer.with(OWNER, scheduled()), { hash: '#/c/glutes' });

    expect(rows().slice(2)).toEqual([
      { title: 'Тренировка 2', href: null, meta: 'Выйдет 7 декабря' },
      { title: 'Тренировка 3', href: null, meta: 'Выйдет 10 декабря' },
      { title: 'Тренировка 4', href: null, meta: 'Скоро' },
    ]);
    expect(text($('.cab-upcoming-note'))).toBe('Новые тренировки выходят по понедельникам и четвергам.');
  });

  it('закрытая программа: в тексте про покупку те же дни недели', async () => {
    await boot(FakeServer.with(me(), scheduled()), { hash: '#/c/glutes' });

    expect(text(app())).toContain('После покупки откроются готовые тренировки, новые выходят по понедельникам и четвергам.');
    expect(rows().some((r) => r.meta === 'Выйдет 7 декабря')).toBe(true);
  });

  it('английский кабинет: Out on 7 December', async () => {
    await boot(FakeServer.with(OWNER, scheduled()), { hash: '#/c/glutes', lang: 'en' });

    expect(rows()[2]).toEqual({ title: 'Workout 2', href: null, meta: 'Out on 7 December' });
    expect(text($('.cab-upcoming-note'))).toBe('New workouts come out every Monday and Thursday.');
  });
});

describe('горизонтальное видео в вертикальной программе (landscape у видео)', () => {
  /** Бесплатный раздел: вертикальный урок и горизонтальная тренировка на 5 минут. Сервер отдаёт landscape у каждого видео. */
  function freeWithWorkout(perVideo = true): FxCatalog {
    const cat = catalog();
    const free = cat.categories.find((c) => c.slug === 'free')!;
    if (perVideo) free.videos[0].landscape = false;
    free.videos.push(
      video('free-02', { ru: 'Тренировка для ягодиц: 5 минут', en: 'Glutes workout: 5 minutes' }, {
        durationSec: 301,
        cover: '/assets/images/programs/free/02.jpg',
        ...(perVideo ? { landscape: true } : {}),
      }),
    );
    return cat;
  }

  it('миниатюра и плеер этого видео 16:9, у соседнего вертикального 9:16', async () => {
    fakeStream();
    const server = FakeServer.with(OWNER, freeWithWorkout()).playable('free-01', 'free-02');
    await boot(server, { hash: '#/c/free' });

    expect($$('.cab-video-cover').map((img) => [img.getAttribute('src'), img.className, img.getAttribute('width')])).toEqual([
      ['/assets/images/programs/free/01-480.jpg', 'cab-video-cover', '480'],
      ['/assets/images/programs/free/02-480.jpg', 'cab-video-cover cab-video-cover--wide', '854'],
    ]);

    await go('#/v/free-02');
    expect(text($('h1'))).toBe('Тренировка для ягодиц: 5 минут');
    expect($('#player')?.className).toBe('cab-player cab-player--wide');
    expect($('.cab-watch')?.className).toBe('cab-watch cab-watch--wide');

    await go('#/v/free-01');
    expect($('#player')?.className).toBe('cab-player');
    expect($('.cab-watch')?.className).toBe('cab-watch');
  });

  it('сервер без поля у видео (до 25.12.2026): решает landscape программы, как раньше', async () => {
    fakeStream();
    await boot(FakeServer.with(OWNER, freeWithWorkout(false)).playable('free-02'), { hash: '#/v/free-02' });
    expect($('#player')?.className).toBe('cab-player');
  });
});

describe('открытая программа, которая выходит частями (rolling, landscape)', () => {
  it('вступительное видео стоит над кнопкой «Начать», в списке разминка, готовая тренировка и «Скоро»', async () => {
    await boot(FakeServer.with(OWNER, catalog()), { hash: '#/c/glutes' });

    expect(text($('h1'))).toBe('Круглые ягодицы');
    expect(text($('.cab-head .cab-meta'))).toBe('1 тренировка · 26 мин');
    // Дата показывается по часам зрительницы: конец 31 января в Мадриде восточнее уже 1 февраля
    expect(text($('.cab-access'))).toMatch(/^Доступ до (31 января|1 февраля) 2027/);

    // Порядок блоков: вступительное видео, кнопка, список
    const blocks = Array.from(app().children).map((el) => el.className);
    const lead = blocks.indexOf('cab-videos cab-videos--lead');
    const actions = blocks.indexOf('cab-actions');
    const list = blocks.indexOf('cab-videos');
    expect(lead).toBeGreaterThan(-1);
    expect(actions).toBeGreaterThan(lead);
    expect(list).toBeGreaterThan(actions);

    const intro = $('.cab-videos--lead a.cab-video');
    expect(intro?.getAttribute('href')).toBe('#/v/glutes-breathing');
    expect(text(intro)).toBe('Как дышать51 с · посмотри перед началом');
    expect($$('.cab-videos--lead > li')).toHaveLength(1);

    const start = $('.cab-actions .btn-primary');
    expect(text(start)).toBe('Начать');
    expect(start?.getAttribute('href')).toBe('#/v/glutes-01');
    expect($('[data-buy]')).toBeNull();

    // В списке: разминка, готовая тренировка, потом места под будущие; превью и вступительного видео здесь нет
    expect(rows()).toEqual([
      { title: 'Разминка', href: '#/v/glutes-warmup', meta: '5,5 мин · перед каждой тренировкой' },
      { title: 'Тренировка 1', href: '#/v/glutes-01', meta: '26 мин' },
      { title: 'Тренировка 2', href: null, meta: 'Скоро' },
      { title: 'Тренировка 3', href: null, meta: 'Скоро' },
      { title: 'Тренировка 4', href: null, meta: 'Скоро' },
    ]);
    expect(text($('.cab-upcoming-note'))).toBe('Новые тренировки появляются здесь по мере выхода.');

    // Горизонтальная программа: миниатюры 16:9
    const covers = $$('.cab-video-cover');
    expect(covers).toHaveLength(3);
    for (const img of covers) {
      expect(img.className).toBe('cab-video-cover cab-video-cover--wide');
      expect(img.getAttribute('width')).toBe('854');
    }
    expect(covers[0].getAttribute('src')).toBe('/assets/images/programs/glutes/breathing-480.jpg');
  });

  it('после вступительного видео зовёт на разминку, после разминки на тренировку', async () => {
    fakeStream();
    const server = FakeServer.with(OWNER, catalog()).playable('glutes-breathing', 'glutes-warmup', 'glutes-01');
    await boot(server, { hash: '#/v/glutes-breathing' });

    expect(text($('h1'))).toBe('Как дышать');
    expect($('#player iframe')).not.toBeNull();
    expect($('#player')?.className).toBe('cab-player cab-player--wide');
    let next = $('#after .btn-primary');
    expect(text(next)).toBe('Дальше: Разминка');
    expect(next?.getAttribute('href')).toBe('#/v/glutes-warmup');

    await go('#/v/glutes-warmup');
    next = $('#after .btn-primary');
    expect(text(next)).toBe('Дальше: Тренировка 1');
    expect(next?.getAttribute('href')).toBe('#/v/glutes-01');

    // На тренировке: «Сначала сделай разминку», а дальше только к программе (следующие ещё не вышли)
    await go('#/v/glutes-01');
    expect(text($('.cab-warmup-note'))).toBe('Сначала сделай разминку: Разминка, 5,5 мин');
    expect($('.cab-warmup-note a')?.getAttribute('href')).toBe('#/v/glutes-warmup');
    expect($$('#after a').map((a) => [text(a), a.getAttribute('href')])).toEqual([['К программе', '#/c/glutes']]);
  });

  it('в «Моих программах» стоит карточкой «Продолжить» и ведёт на первую тренировку', async () => {
    await boot(FakeServer.with(OWNER, catalog()));

    expect(text($('h1'))).toBe('Мои программы');
    expect($('.cab-continue')?.getAttribute('href')).toBe('#/v/glutes-01');
    expect(text($('.cab-continue-title'))).toBe('Круглые ягодицы');
    // Срок доступа виден сразу на первом экране кабинета (Лиля 08.12.2026: «чтобы видели, когда курс пропадёт»)
    expect(text($('.cab-continue-until'))).toMatch(/^Доступ до (31 января|1 февраля) 2027/);
    expect($('[data-nav="programs"]')?.getAttribute('aria-current')).toBe('page');
  });
});

describe('программа без доступа', () => {
  it('срок доступа и срок цены видны до покупки: в строке под названием и над кнопкой «Купить»; у купившей их нет', async () => {
    const rising = () => {
      const c = catalog() as unknown as { categories: Array<Record<string, unknown>> };
      Object.assign(c.categories.find((x) => x.slug === 'glutes')!, {
        accessUntil: null,
        accessDays: null,
        accessMonths: 2,
        priceRise: { until: '2027-01-10', price: { amount: 8900, currency: 'eur' } },
      });
      return c as never;
    };
    await boot(FakeServer.with(me(), rising()), { hash: '#/c/glutes' });
    expect(text($('.cab-head .cab-meta'))).toMatch(/ · доступ 2 месяца$/);
    expect(text($('.cab-offer-price'))).toBe('€89 €69 до 10 января, потом €89');

    await boot(FakeServer.with(OWNER, rising()), { hash: '#/c/glutes' });
    expect(text($('.cab-head .cab-meta'))).not.toContain('доступ 2');
    expect($('.cab-offer-price')).toBeNull();
  });

  it('показывает кнопку «Купить» и превью, видео под замком', async () => {
    await boot(FakeServer.with(me(), catalog()), { hash: '#/c/glutes' });

    const buy = $('.cab-actions [data-buy]');
    expect(text(buy)).toBe('Купить · €69');
    expect(buy?.getAttribute('data-buy')).toBe('glutes');
    expect(buy?.getAttribute('data-buy-title')).toBe('Круглые ягодицы');
    expect(buy?.getAttribute('data-buy-price')).toBe('€69');

    const preview = $('.cab-actions .cab-secondary');
    expect(text(preview)).toBe('Смотреть превью · 31 с');
    expect(preview?.getAttribute('href')).toBe('#/v/glutes-01-preview');
    expect(text($('#app > .cab-text'))).toBe(
      'Превью тренировок можно посмотреть бесплатно. После покупки откроются готовые тренировки, новые появляются по мере выхода.',
    );

    // Кнопки «Начать» нет, вступительное видео и разминка под замком, строка тренировки ведёт на её превью
    expect($('.cab-videos--lead')).toBeNull();
    expect(rows()).toEqual([
      { title: 'Как дышать', href: null, meta: '51 с · посмотри перед началом' },
      { title: 'Разминка', href: null, meta: '5,5 мин · перед каждой тренировкой' },
      { title: 'Тренировка 1', href: '#/v/glutes-01-preview', meta: '26 мин' },
      { title: 'Тренировка 2', href: null, meta: 'Скоро' },
      { title: 'Тренировка 3', href: null, meta: 'Скоро' },
      { title: 'Тренировка 4', href: null, meta: 'Скоро' },
    ]);
    expect($$('ol.cab-videos .cab-video-state').map((el) => text(el))).toEqual(['Закрыто', 'Закрыто']);
  });

  it('в «Моих программах» стоит в «Ещё программы» с ценой', async () => {
    await boot(FakeServer.with(me(), catalog()));

    const row = $('a.cab-row[href="#/c/glutes"]');
    expect(text(row?.querySelector('.cab-row-price'))).toBe('€69');
    expect(row?.querySelector('.cab-row-arrow')).toBeNull();
    expect(text(row?.querySelector('.cab-row-meta'))).toBe('1 тренировка · 26 мин · превью бесплатно');
  });

  it('закрытую тренировку не просит у сервера: сразу «Купить»', async () => {
    const server = FakeServer.with(me(), catalog());
    await boot(server, { hash: '#/v/glutes-01' });

    expect($('#player')).toBeNull();
    expect(text($('.cab-locked .cab-text'))).toContain('Эта тренировка входит в программу «Круглые ягодицы».');
    expect($('.cab-locked [data-buy="glutes"]')).not.toBeNull();
    expect(server.count('GET /api/videos/glutes-01/playback')).toBe(0);
  });

  it('срок доступа закончился: «Купить снова»', async () => {
    const expired = me({ expired: [{ scope: 'glutes', expiresAt: 1795000000 }] });
    await boot(FakeServer.with(expired, catalog()), { hash: '#/c/glutes' });

    expect(text($('.cab-actions [data-buy="glutes"]'))).toBe('Купить снова · €69');
    expect(text($('#app > .cab-text'))).toContain('Доступ к программе закончился');
  });
});

describe('вид видео (kind в /api/catalog)', () => {
  it('видео незнакомого вида пропускается: ни строки, ни счёта, ни страницы', async () => {
    const cooldown = video('glutes-cooldown', { ru: 'Заминка', en: 'Cool-down' }, { kind: 'cooldown', durationSec: 300 });
    const server = FakeServer.with(OWNER, glutesWith(cooldown)).playable('glutes-cooldown', 'glutes-warmup');
    await boot(server, { hash: '#/c/glutes' });

    expect(app().textContent).not.toContain('Заминка');
    expect(text($('.cab-head .cab-meta'))).toBe('1 тренировка · 26 мин');
    expect($('.cab-actions .btn-primary')?.getAttribute('href')).toBe('#/v/glutes-01');
    expect(rows().map((r) => r.title)).toEqual(['Разминка', 'Тренировка 1', 'Тренировка 2', 'Тренировка 3', 'Тренировка 4']);

    // После разминки «Дальше» ведёт на тренировку, а не на незнакомое видео, которое стоит в каталоге сразу за ней
    fakeStream();
    await go('#/v/glutes-warmup');
    expect($('#after .btn-primary')?.getAttribute('href')).toBe('#/v/glutes-01');

    // По прямой ссылке такого видео нет, плеер за ним не ходит
    await go('#/v/glutes-cooldown');
    expect(text($('h1'))).toBe('Такого видео нет');
    expect(server.count('GET /api/videos/glutes-cooldown/playback')).toBe(0);
  });

  it('kind важнее прежних флагов', async () => {
    // Флаги говорят «обычная тренировка», kind говорит «вступительное видео»: верим kind
    const hello = video('glutes-hello', { ru: 'Знакомство', en: 'Hello' }, { kind: 'intro', durationSec: 40 });
    const cat = glutes();
    cat.videos = cat.videos.filter((v) => v.id !== 'glutes-breathing');
    cat.videos.unshift(hello);
    await boot(FakeServer.with(OWNER, catalog({ categories: [cat] })), { hash: '#/c/glutes' });

    expect($('.cab-videos--lead a.cab-video')?.getAttribute('href')).toBe('#/v/glutes-hello');
    expect(rows().map((r) => r.title)).not.toContain('Знакомство');
    expect(text($('.cab-head .cab-meta'))).toBe('1 тренировка · 26 мин');
  });

  it('ответ без kind (сервер до 01.12.2026) читается по прежним флагам: экран тот же', async () => {
    await boot(FakeServer.with(OWNER, catalog()), { hash: '#/c/glutes' });
    const withKind = app().innerHTML;

    await boot(FakeServer.with(OWNER, withoutKind(catalog())), { hash: '#/c/glutes' });
    expect(app().innerHTML).toBe(withKind);
    expect(rows()).toHaveLength(5);

    await boot(FakeServer.with(me(), catalog()), { hash: '#/c/glutes' });
    const lockedWithKind = app().innerHTML;
    await boot(FakeServer.with(me(), withoutKind(catalog())), { hash: '#/c/glutes' });
    expect(app().innerHTML).toBe(lockedWithKind);
  });
});

describe('программа снята с продажи (comingSoon при готовых видео)', () => {
  /** Каталог, где «Послеродовое восстановление» не продаётся: сервер отдаёт comingSoon, видео на месте. */
  function pausedCatalog(): FxCatalog {
    const cat = postpartum();
    cat.comingSoon = true;
    return catalog({ categories: [cat] });
  }

  it('у кого доступ есть, программа открыта как обычно: список тренировок и «Начать»', async () => {
    const server = FakeServer.with(me({ entitlements: [owns('postpartum')] }), pausedCatalog());
    await boot(server, { hash: '#/c/postpartum' });

    expect(text($('h1'))).toBe('Послеродовое восстановление');
    expect(rows().length).toBeGreaterThan(0);
    expect(rows().every((r) => r.href !== null)).toBe(true);
    expect(text(app())).toContain('Начать');
    expect(text(app())).not.toContain('Видео появятся скоро');
  });

  it('у кого доступа нет: «Скоро», без «Купить» и без списка', async () => {
    const server = FakeServer.with(me(), pausedCatalog());
    await boot(server, { hash: '#/c/postpartum' });

    expect(text(app())).toContain('Видео появятся скоро');
    expect($('[data-buy]')).toBeNull();
    expect(rows()).toEqual([]);
    // в кабинете у программы «Скоро» есть дорога в лист ожидания: форма на странице программы (26.12.2026)
    const wait = $('a[href="/programs/postpartum/#wait"]');
    expect(text(wait)).toBe('Сообщить о старте');

    await go('#/');
    expect(text(app())).toContain('Скоро');
    expect($('[data-buy="postpartum"]')).toBeNull();
  });
});

describe('английские субтитры', () => {
  /** Каталог, где у вступительного видео «Круглых ягодиц» есть английские субтитры. */
  function captioned(): FxCatalog {
    const cat = glutes();
    cat.videos.find((v) => v.id === 'glutes-breathing')!.captions = ['en'];
    return catalog({ categories: [cat] });
  }

  async function frameSrc(cat: FxCatalog, lang: 'ru' | 'en', id: string): Promise<string> {
    fakeStream();
    await boot(FakeServer.with(OWNER, cat).playable(id), { lang, hash: '#/v/' + id });
    const src = $('#player iframe')?.getAttribute('src');
    expect(src, 'плеер на экране').toBeTruthy();
    return src!;
  }

  it('английский кабинет включает английскую дорожку у видео с субтитрами', async () => {
    expect(await frameSrc(captioned(), 'en', 'glutes-breathing')).toContain('defaultTextTrack=en');
  });

  it('русский кабинет дорожку не включает: субтитры остаются кнопкой плеера', async () => {
    expect(await frameSrc(captioned(), 'ru', 'glutes-breathing')).not.toContain('defaultTextTrack');
  });

  it('у видео без субтитров английский кабинет ничего не добавляет', async () => {
    expect(await frameSrc(catalog(), 'en', 'glutes-breathing')).not.toContain('defaultTextTrack');
  });
});

describe('профиль: галочка «Письма от Лили»', () => {
  const withConsent = (on: boolean) => me({ user: { ...USER, marketingConsent: on } });

  function box(): { checked: boolean; getAttribute(name: string): string | null } {
    const el = $('#consent') as unknown as { checked: boolean; getAttribute(name: string): string | null } | null;
    expect(el, 'галочка на экране').not.toBeNull();
    return el!;
  }

  function consentCalls(server: FakeServer): unknown[] {
    return server.calls.filter((c) => c.method === 'POST' && c.path === '/api/consent').map((c) => c.body);
  }

  it('строка с галочкой и пояснением; состояние из /api/me', async () => {
    await boot(FakeServer.with(withConsent(true), catalog()), { hash: '#/profile' });
    expect(text($('.cab-consent'))).toBe('Письма от Лили: советы и новости программ');
    // галочка в профиле выключает только советы: об этом и сказано под ней (роль F4 путала её с отпиской из письма)
    expect(text($('#consent-note'))).toBe('Галочка отключает только советы и рецепты. Код входа, письмо о покупке и письма о твоей программе от неё не зависят.');
    expect(box().checked).toBe(true);
    expect(box().getAttribute('aria-describedby')).toBe('consent-note');
    expect($('#consent-error')?.hasAttribute('hidden')).toBe(true);

    await boot(FakeServer.with(withConsent(false), catalog()), { hash: '#/profile' });
    expect(box().checked).toBe(false);
  });

  it('отписалась по ссылке из письма: под галочкой сказано, что отписана от всех писем и что галочка их вернёт (роль F4)', async () => {
    const off = me({ user: { ...USER, marketingConsent: false, unsubscribed: true } });
    const server = FakeServer.with(off, catalog()).on('POST /api/consent', () => ({ body: { ok: true, marketingConsent: true } }));
    await boot(server, { hash: '#/profile' });
    expect(box().checked).toBe(false);
    expect(text($('#consent-note'))).toBe('Ты отписалась от всех писем. Галочка вернёт советы и письма о твоей программе. Код входа и письмо о покупке приходят всегда.');
    // поставила галочку: отписка снята, подпись снова обычная
    await click($('#consent'));
    expect(box().checked).toBe(true);
    expect(text($('#consent-note'))).toBe('Галочка отключает только советы и рецепты. Код входа, письмо о покупке и письма о твоей программе от неё не зависят.');

    await boot(FakeServer.with(off, catalog()), { lang: 'en', hash: '#/profile' });
    expect(text($('#consent-note'))).toBe('You have unsubscribed from all emails. Ticking this brings back tips and emails about your program. Your sign-in code and purchase email always arrive.');
  });

  it('английский кабинет', async () => {
    await boot(FakeServer.with(withConsent(false), catalog()), { lang: 'en', hash: '#/profile' });
    expect(text($('.cab-consent'))).toBe('Emails from Lily: tips and program news');
    expect(text($('#consent-note'))).toBe('This switches off tips and recipes only. Your sign-in code, purchase email and emails about your program do not depend on it.');
  });

  it('нажатие шлёт POST /api/consent; галочка стоит так, как ответил сервер', async () => {
    const server = FakeServer.with(withConsent(false), catalog()).on('POST /api/consent', (body) => ({
      body: { ok: true, marketingConsent: (body as { consent: boolean }).consent },
    }));
    await boot(server, { hash: '#/profile' });
    await click($('#consent'));
    expect(consentCalls(server)).toEqual([{ consent: true }]);
    expect(box().checked).toBe(true);

    await click($('#consent'));
    expect(consentCalls(server)).toEqual([{ consent: true }, { consent: false }]);
    expect(box().checked).toBe(false);
    expect($('#consent-error')?.hasAttribute('hidden')).toBe(true);
  });

  it('сервер не сохранил или нет связи: галочка возвращается, под ней строка об ошибке', async () => {
    for (const answer of [{ status: 500, body: { error: 'server_error' } }, 'network' as const]) {
      const server = FakeServer.with(withConsent(true), catalog()).on('POST /api/consent', answer);
      await boot(server, { hash: '#/profile' });
      await click($('#consent'));
      expect(consentCalls(server)).toEqual([{ consent: false }]);
      expect(box().checked).toBe(true);
      expect($('#consent-error')?.hasAttribute('hidden')).toBe(false);
      expect(text($('#consent-error'))).toBe('Не получилось сохранить. Проверь интернет и попробуй ещё раз.');
    }
  });

  it('сессия закончилась: уходит на вход', async () => {
    const server = FakeServer.with(withConsent(false), catalog()).on('POST /api/consent', { status: 401, body: { error: 'login_required' } });
    await boot(server, { hash: '#/profile' });
    await click($('#consent'));
    expect(spies.replace).toHaveBeenCalledWith('/login/?next=' + encodeURIComponent('/account/#/profile'));
  });

  it('ответ сервера без marketingConsent (до 06.12.2026): строки нет, профиль на месте', async () => {
    await boot(FakeServer.with(me(), catalog()), { hash: '#/profile' });
    expect($('#consent')).toBeNull();
    expect(text(app())).toContain('anna@example.com');
  });
});

describe('под бесплатным видео: предложение программы (с 25.12.2026)', () => {
  const offer = () => $('.cab-offer');
  const offered = () => offer()?.querySelector('[data-buy]')?.getAttribute('data-buy') ?? null;

  it('программы ещё нет: блок с первой программой, которую можно купить, кнопка «Купить» и ссылка на программу', async () => {
    fakeStream();
    await boot(FakeServer.with(me(), catalog()).playable('free-01'), { hash: '#/v/free-01' });
    const words = text(offer()?.querySelector('.cab-text'));
    // В тестовом каталоге первой стоит «Послеродовое восстановление»
    expect(words).toMatch(/^Хочешь заниматься дальше\? Программа «Послеродовое восстановление»: \d+\sтренир/);
    // срок доступа виден до окна оплаты (роль B2 решила, что доступ навсегда)
    expect(words).toMatch(/ · доступ 30 дней\.$/);
    expect(offered()).toBe('postpartum');
    expect(text(offer()?.querySelector('[data-buy]'))).toBe('Купить · €69');
    expect(offer()?.querySelector('a.cab-secondary')?.getAttribute('href')).toBe('#/c/postpartum');
    expect(text(offer()?.querySelector('a.cab-secondary'))).toBe('О программе');
  });

  it('в блоке сказано, что понадобится для программы; у программы без инвентаря строки нет (роль B2)', async () => {
    fakeStream();
    const c = catalog() as unknown as { categories: Array<Record<string, unknown>> };
    c.categories.find((x) => x.slug === 'postpartum')!.equipment = { ru: 'коврик и полотенце', en: 'a mat and a towel' };
    await boot(FakeServer.with(me(), c).playable('free-01'), { hash: '#/v/free-01' });
    expect(text(offer()?.querySelector('.cab-offer-needs'))).toBe('Что понадобится: коврик и полотенце.');
    await boot(FakeServer.with(me(), c).playable('free-01'), { lang: 'en', hash: '#/v/free-01' });
    expect(text(offer()?.querySelector('.cab-offer-needs'))).toBe('What you need: a mat and a towel.');
    await boot(FakeServer.with(me(), catalog()).playable('free-01'), { hash: '#/v/free-01' });
    expect(offer()?.querySelector('.cab-offer-needs')).toBeNull();
  });

  it('срок доступа в блоке: в месяцах со склонением, без срока у программы строки о доступе нет', async () => {
    fakeStream();
    const months = catalog();
    Object.assign(months.categories.find((c) => c.slug === 'postpartum')!, { accessDays: null, accessMonths: 2 });
    await boot(FakeServer.with(me(), months).playable('free-01'), { hash: '#/v/free-01' });
    expect(text(offer()?.querySelector('.cab-text'))).toMatch(/ · доступ 2 месяца\.$/);

    const forever = catalog();
    Object.assign(forever.categories.find((c) => c.slug === 'postpartum')!, { accessDays: null, accessMonths: null });
    await boot(FakeServer.with(me(), forever).playable('free-01'), { hash: '#/v/free-01' });
    expect(text(offer()?.querySelector('.cab-text'))).not.toContain('доступ');
  });

  it('купленную программу не предлагает: берёт следующую; куплены все, блока нет', async () => {
    fakeStream();
    await boot(FakeServer.with(me({ entitlements: [owns('postpartum', GLUTES_UNTIL)] }), catalog()).playable('free-01'), { hash: '#/v/free-01' });
    expect(offered()).toBe('glutes');

    const both = me({ entitlements: [owns('glutes', GLUTES_UNTIL), owns('postpartum', GLUTES_UNTIL)] });
    await boot(FakeServer.with(both, catalog()).playable('free-01'), { hash: '#/v/free-01' });
    expect(offer()).toBeNull();
  });

  it('программу «Скоро» не предлагает', async () => {
    fakeStream();
    const cat = catalog();
    cat.categories.find((c) => c.slug === 'postpartum')!.comingSoon = true;
    await boot(FakeServer.with(me(), cat).playable('free-01'), { hash: '#/v/free-01' });
    expect(offered()).toBe('glutes');
  });

  it('на платной тренировке и на превью блока нет', async () => {
    fakeStream();
    await boot(FakeServer.with(OWNER, catalog()).playable('glutes-01'), { hash: '#/v/glutes-01' });
    expect(offer()).toBeNull();
    await boot(FakeServer.with(me(), catalog()).playable('glutes-01-preview'), { hash: '#/v/glutes-01-preview' });
    expect(offer()).toBeNull();
  });

  it('объявлено повышение цены: под текстом зачёркнутая цена после срока, цена сейчас и срок; без повышения строки нет', async () => {
    fakeStream();
    await boot(FakeServer.with(me(), catalog()).playable('free-01'), { hash: '#/v/free-01' });
    expect(offer()?.querySelector('.cab-offer-price')).toBeNull();

    const rising = catalog() as unknown as { categories: Array<Record<string, unknown>> };
    rising.categories[0].priceRise = { until: '2027-01-10', price: { amount: 8900, currency: 'eur' } };
    fakeStream();
    await boot(FakeServer.with(me(), rising as never).playable('free-01'), { hash: '#/v/free-01' });
    const line = offer()?.querySelector('.cab-offer-price');
    // рядом с зачёркнутой ценой сказано, что это цена после срока (синтетический тест 25.12.2026: без «потом» читалось как «было €89»)
    expect(text(line)).toBe('€89 €69 до 10 января, потом €89');
    expect(text(line?.querySelector('s'))).toBe('€89');
    expect(line?.querySelector('s')?.getAttribute('title')).toBe('с 11 января €89');
  });

  it('кнопка под бесплатным видео зовёт к бесплатным видео, а не «к программе»: программа стоит блоком ниже', async () => {
    fakeStream();
    await boot(FakeServer.with(me(), catalog()).playable('free-01'), { hash: '#/v/free-01' });
    const after = $$('#after a').map((a) => [text(a), a.getAttribute('href')]);
    expect(after).toContainEqual(['К бесплатным видео', '#/c/free']);
    expect(after.map((x) => x[0])).not.toContain('К программе');
  });

  it('английский кабинет со сроком цены', async () => {
    const rising = catalog() as unknown as { categories: Array<Record<string, unknown>> };
    rising.categories[0].priceRise = { until: '2027-01-10', price: { amount: 8900, currency: 'eur' } };
    fakeStream();
    await boot(FakeServer.with(me(), rising as never).playable('free-01'), { lang: 'en', hash: '#/v/free-01' });
    expect(text(offer()?.querySelector('.cab-offer-price'))).toBe('€89 €69 until 10 January, then €89');
    expect(offer()?.querySelector('.cab-offer-price s')?.getAttribute('title')).toBe('from 11 January €89');
  });

  it('английский кабинет', async () => {
    fakeStream();
    await boot(FakeServer.with(me(), catalog()).playable('free-01'), { lang: 'en', hash: '#/v/free-01' });
    expect(text(offer()?.querySelector('.cab-text'))).toMatch(/^Want to keep going\? The “Postpartum recovery” program: \d+\sworkout/);
    expect(text(offer()?.querySelector('[data-buy]'))).toBe('Buy · €69');
    expect(text(offer()?.querySelector('a.cab-secondary'))).toBe('About the program');
  });
});

describe('пришла за бесплатной тренировкой: её видео первым на главном экране (user.leadVideo, 28.12.2026)', () => {
  /** Бесплатный раздел, как на lily.coach: урок о диастазе и тренировка на 5 минут. */
  function withWorkout(): FxCatalog {
    const cat = catalog();
    const free = cat.categories.find((c) => c.slug === 'free')!;
    free.title = { ru: 'Бесплатные видео', en: 'Free videos' };
    free.videos.push(
      video('free-02', { ru: 'Тренировка для ягодиц: 5 минут', en: 'Glutes workout: 5 minutes' }, {
        durationSec: 301,
        cover: '/assets/images/programs/free/02.jpg',
        landscape: true,
      }),
    );
    return cat;
  }
  const LEAD = me({ user: { ...USER, leadVideo: 'free-02' }, entitlements: [owns('free', null, 'free')] });

  it('карточка наверху: обложка, название и длина её тренировки, кнопка ведёт прямо на видео', async () => {
    await boot(FakeServer.with(LEAD, withWorkout()));

    const card = $('.cab-continue')!;
    expect(card.getAttribute('href')).toBe('#/v/free-02');
    expect(text(card.querySelector('.cab-continue-title'))).toBe('Тренировка для ягодиц: 5 минут');
    expect(text(card.querySelector('.cab-meta'))).toBe('5 мин');
    expect(text(card.querySelector('.btn-primary'))).toBe('Смотреть');
    const img = card.querySelector('img')!;
    expect(img.getAttribute('src')).toBe('/assets/images/programs/free/02-480.jpg');
    // первая карточка экрана: обложка грузится сразу, не «по мере прокрутки»
    expect(img.getAttribute('loading')).toBe('eager');
    expect(card.className).toBe('cab-continue cab-continue--video');
    // Раздел с уроком остаётся ниже, строкой
    expect($$('a.cab-row').map((a) => a.getAttribute('href'))).toContain('#/c/free');
  });

  it('английский кабинет: Watch', async () => {
    await boot(FakeServer.with(LEAD, withWorkout()), { lang: 'en' });

    expect(text($('.cab-continue-title'))).toBe('Glutes workout: 5 minutes');
    expect(text($('.cab-continue .btn-primary'))).toBe('Watch');
  });

  it('остановилась на середине: «Остановилась на…» и «Продолжить»', async () => {
    await boot(FakeServer.with(LEAD, withWorkout(), [{ videoId: 'free-02', seconds: 80, completed: false, updatedAt: 1 }]));

    expect($('.cab-continue')?.getAttribute('href')).toBe('#/v/free-02');
    expect(text($('.cab-continue .cab-meta'))).toBe('Остановилась на 1:20 из 5 мин');
    expect(text($('.cab-continue .btn-primary'))).toBe('Продолжить');
  });

  it('досмотрела тренировку: наверху снова раздел бесплатных видео', async () => {
    await boot(FakeServer.with(LEAD, withWorkout(), [{ videoId: 'free-02', seconds: 301, completed: true, updatedAt: 1 }]));

    expect(text($('.cab-continue-title'))).toBe('Бесплатные видео');
    expect($('.cab-continue')?.className).toBe('cab-continue');
  });

  it('купила программу: наверху программа, а не бесплатная тренировка', async () => {
    const buyer = me({ user: { ...USER, leadVideo: 'free-02' }, entitlements: [owns('free', null, 'free'), owns('glutes', GLUTES_UNTIL)] });
    await boot(FakeServer.with(buyer, withWorkout()));

    expect(text($('.cab-continue-title'))).toBe('Круглые ягодицы');
  });

  it('видео из заявки нет в каталоге или сервер поле не отдаёт: главный экран как раньше', async () => {
    const gone = me({ user: { ...USER, leadVideo: 'free-99' }, entitlements: [owns('free', null, 'free')] });
    await boot(FakeServer.with(gone, withWorkout()));
    expect(text($('.cab-continue-title'))).toBe('Бесплатные видео');

    await boot(FakeServer.with(me({ entitlements: [owns('free', null, 'free')] }), withWorkout()));
    expect(text($('.cab-continue-title'))).toBe('Бесплатные видео');
    expect($('.cab-continue')?.getAttribute('href')).toBe('#/v/free-01');
  });
});
