// Свежий доступ, когда вкладка вернулась на экран, и старый скрипт против нового каталога (client > VERSION).
import { describe, expect, it, vi } from 'vitest';
import { $, boot, click, FakeServer, fakeStream, flush, go, hideTab, restoreFromCache, setup, showTab, text, VERSION, win } from './harness';
import { catalog, glutes, GLUTES_UNTIL, GUEST, me, order, owns } from './fixtures';

const spies = setup();

const MINUTE = 60000;
/** Доступ, выданный вручную в админке. */
const GRANTED = me({ entitlements: [owns('glutes', GLUTES_UNTIL, 'manual')] });

/** Вкладку убрали с экрана на ms миллисекунд и вернули. */
async function away(ms: number): Promise<void> {
  hideTab();
  await flush(ms);
  await showTab();
}

describe('вкладка вернулась на экран', () => {
  it('раньше чем через минуту ничего не перечитывает', async () => {
    const server = FakeServer.with(me(), catalog());
    await boot(server, { hash: '#/c/glutes' });

    await away(MINUTE);

    expect(server.count('GET /api/me')).toBe(1);
    expect(server.count('GET /api/catalog')).toBe(1);
  });

  it('доступ выдали в админке: через минуту программа открыта без перезагрузки страницы', async () => {
    const server = FakeServer.with(me(), catalog());
    await boot(server, { hash: '#/c/glutes' });
    expect($('.cab-actions [data-buy="glutes"]')).not.toBeNull();

    server.on('GET /api/me', { body: GRANTED });
    await away(MINUTE + 1);

    expect(server.count('GET /api/me')).toBe(2);
    expect(server.count('GET /api/catalog')).toBe(2);
    // Прогресс не перечитывается: только доступ и каталог
    expect(server.count('GET /api/progress')).toBe(1);
    expect($('[data-buy]')).toBeNull();
    expect(text($('.cab-actions .btn-primary'))).toBe('Начать');
    expect($('.cab-videos--lead a.cab-video')?.getAttribute('href')).toBe('#/v/glutes-breathing');
    expect(spies.reload).not.toHaveBeenCalled();
  });

  it('ничего не изменилось: экран не перерисовывается', async () => {
    const server = FakeServer.with(GRANTED, catalog());
    await boot(server, { hash: '#/c/glutes' });
    const heading = $('h1');
    const scroll = vi.spyOn(win, 'scrollTo');

    await away(MINUTE + 1);

    expect(server.count('GET /api/me')).toBe(2);
    expect($('h1')).toBe(heading);
    expect(scroll).not.toHaveBeenCalled();

    // Отсчёт минуты идёт от последней удачной загрузки: сразу второй раз не ходим
    await away(1000);
    expect(server.count('GET /api/me')).toBe(2);
  });

  it('каталог изменился (вышла новая тренировка): экран перерисован, страница не прокручивается к началу', async () => {
    const server = FakeServer.with(GRANTED, catalog());
    await boot(server, { hash: '#/c/glutes' });
    expect($('a.cab-video[href="#/v/glutes-02"]')).toBeNull();
    const scroll = vi.spyOn(win, 'scrollTo');

    const next = glutes();
    const second = next.videos.find((v) => v.id === 'glutes-02');
    if (second) Object.assign(second, { durationSec: 1500, ready: true });
    server.on('GET /api/catalog', { body: catalog({ categories: [next] }) });
    await away(MINUTE + 1);

    expect($('a.cab-video[href="#/v/glutes-02"]')).not.toBeNull();
    expect(text($('.cab-head .cab-meta'))).toBe('2 тренировки · 51 мин');
    expect(scroll).not.toHaveBeenCalled();
  });

  it('срок доступа закончился, пока вкладка была скрыта: «Купить снова»', async () => {
    const server = FakeServer.with(GRANTED, catalog());
    await boot(server, { hash: '#/c/glutes' });
    expect(text($('.cab-actions .btn-primary'))).toBe('Начать');

    server.on('GET /api/me', { body: me({ expired: [{ scope: 'glutes', expiresAt: GLUTES_UNTIL }] }) });
    await away(MINUTE + 1);

    expect(text($('.cab-actions [data-buy="glutes"]'))).toBe('Купить снова · €69');
    expect($('.cab-videos--lead')).toBeNull();
  });

  it('появилась покупка: профиль перерисован, у покупки ссылка на чек', async () => {
    const server = FakeServer.with(me(), catalog());
    await boot(server, { hash: '#/profile' });
    expect($('a[href^="#/receipt/"]')).toBeNull();

    const paid = order('glutes', { ru: 'Круглые ягодицы', en: 'Round glutes' });
    server.on('GET /api/me', { body: me({ entitlements: [owns('glutes', GLUTES_UNTIL)], orders: [paid] }) });
    await away(MINUTE + 1);

    expect($('a[href^="#/receipt/"]')?.getAttribute('href')).toBe('#/receipt/' + paid.id);
    expect($('[data-nav="profile"]')?.getAttribute('aria-current')).toBe('page');
  });

  it('страница из кеша переходов (pageshow persisted) обновляется так же', async () => {
    const server = FakeServer.with(me(), catalog());
    await boot(server, { hash: '#/c/glutes' });

    server.on('GET /api/me', { body: GRANTED });
    await flush(MINUTE + 1);
    await restoreFromCache();

    expect(server.count('GET /api/me')).toBe(2);
    expect(text($('.cab-actions .btn-primary'))).toBe('Начать');
  });

  it('плеер на экране не трогает: тот же iframe, обновлены только данные', async () => {
    fakeStream();
    const server = FakeServer.with(me(), catalog()).playable('glutes-01-preview');
    await boot(server, { hash: '#/v/glutes-01-preview' });
    const iframe = $('#player iframe');
    expect(iframe).not.toBeNull();
    expect($('#after [data-buy="glutes"]')).not.toBeNull();

    server.on('GET /api/me', { body: GRANTED });
    await away(MINUTE + 1);

    expect(server.count('GET /api/me')).toBe(2);
    // Экран с плеером остался как был: тот же iframe, вторую ссылку на видео не просили
    expect($('#player iframe')).toBe(iframe);
    expect($('#after [data-buy="glutes"]')).not.toBeNull();
    expect(server.count('GET /api/videos/glutes-01-preview/playback')).toBe(1);

    // А данные свежие: программа уже открыта
    await go('#/c/glutes');
    expect($('[data-buy]')).toBeNull();
    expect(text($('.cab-actions .btn-primary'))).toBe('Начать');
  });

  it('«открыто на другом устройстве» не трогает: видео само себе не возвращает', async () => {
    fakeStream();
    const server = FakeServer.with(GRANTED, catalog())
      .playable('glutes-01')
      .on('POST /api/videos/glutes-01/heartbeat', { body: { active: false } });
    await boot(server, { hash: '#/v/glutes-01' });
    await flush(30000);
    expect(text($('.cab-panel [data-action="reload"]'))).toBe('Смотреть здесь');

    server.on('GET /api/me', { body: me({ entitlements: [owns('glutes', GLUTES_UNTIL, 'manual'), owns('postpartum')] }) });
    await away(MINUTE + 1);

    expect(server.count('GET /api/me')).toBe(2);
    expect(text($('.cab-panel [data-action="reload"]'))).toBe('Смотреть здесь');
    expect(server.count('GET /api/videos/glutes-01/playback')).toBe(1);
  });

  it('обновление не удалось: экран как был, следующая попытка при следующем возвращении', async () => {
    const server = FakeServer.with(GRANTED, catalog());
    await boot(server, { hash: '#/c/glutes' });
    const heading = $('h1');

    server.on('GET /api/me', 'network');
    await away(MINUTE + 1);
    await flush(600);

    expect($('h1')).toBe(heading);
    expect(text($('h1'))).toBe('Круглые ягодицы');
    expect(server.count('GET /api/me')).toBe(3);

    server.on('GET /api/me', { body: GRANTED });
    await away(1000);
    expect(server.count('GET /api/me')).toBe(4);
  });

  it('сессия закончилась: уходим на вход', async () => {
    const server = FakeServer.with(GRANTED, catalog());
    await boot(server, { hash: '#/profile' });

    server.on('GET /api/me', { body: GUEST });
    await away(MINUTE + 1);

    expect(spies.replace).toHaveBeenCalledWith('/login/?next=' + encodeURIComponent('/account/#/profile'));
  });
});

describe('старый скрипт против нового каталога (client больше VERSION)', () => {
  const NEWER = VERSION + 1;

  it('перезагружает страницу ровно один раз, потом показывает строку и работает дальше', async () => {
    const server = FakeServer.with(GRANTED, catalog({ client: NEWER }));
    await boot(server);

    // Первая загрузка: перезагрузка, экран не рисуется
    expect(spies.reload).toHaveBeenCalledTimes(1);
    expect($('.cab-loading')).not.toBeNull();
    expect($('#update')).toBeNull();
    expect(win.sessionStorage.getItem('lily_reload_v')).toBe(String(NEWER));

    // Страница перезагрузилась, а скрипт всё ещё старый (страница из кеша): второй раз не перезагружаем
    await boot(server);
    expect(spies.reload).toHaveBeenCalledTimes(1);
    expect(text($('h1'))).toBe('Мои программы');
    const notice = $('#update');
    expect(text(notice?.querySelector('p'))).toBe('Вышло обновление кабинета. Обнови страницу. Обновить');
    // Строка стоит над содержимым, вне #app: смена экрана её не стирает
    expect(notice?.nextElementSibling).toBe($('#app'));
    await go('#/c/glutes');
    expect(text($('h1'))).toBe('Круглые ягодицы');
    expect($('#update')).toBe(notice);

    await click(notice?.querySelector('button') ?? null);
    expect(spies.reload).toHaveBeenCalledTimes(2);

    // И после ручной перезагрузки кабинет сам страницу не перезагружает
    await boot(server);
    expect(spies.reload).toHaveBeenCalledTimes(2);
    expect($('#update')).not.toBeNull();
  });

  it('сервер ждёт ещё более новую версию: перезагрузка снова одна', async () => {
    win.sessionStorage.setItem('lily_reload_v', String(NEWER));
    await boot(FakeServer.with(GRANTED, catalog({ client: NEWER + 1 })));

    expect(spies.reload).toHaveBeenCalledTimes(1);
    expect(win.sessionStorage.getItem('lily_reload_v')).toBe(String(NEWER + 1));
  });

  it('client равен VERSION, меньше её или отсутствует: ничего не делает', async () => {
    for (const client of [VERSION, VERSION - 1, undefined]) {
      await boot(FakeServer.with(GRANTED, catalog({ client })));

      expect(text($('h1'))).toBe('Мои программы');
      expect($('#update')).toBeNull();
    }
    expect(spies.reload).not.toHaveBeenCalled();
    expect(win.sessionStorage.getItem('lily_reload_v')).toBeNull();
  });

  it('sessionStorage недоступен: не перезагружает (иначе по кругу), показывает строку', async () => {
    const denied = (): never => {
      throw new Error('SecurityError');
    };
    vi.stubGlobal('sessionStorage', { getItem: denied, setItem: denied });
    await boot(FakeServer.with(GRANTED, catalog({ client: NEWER })));

    expect(spies.reload).not.toHaveBeenCalled();
    expect($('#update')).not.toBeNull();
    expect(text($('h1'))).toBe('Мои программы');
  });

  it('английский кабинет: строка на английском', async () => {
    win.sessionStorage.setItem('lily_reload_v', String(NEWER));
    await boot(FakeServer.with(GRANTED, catalog({ client: NEWER })), { lang: 'en' });

    expect(text($('#update p'))).toBe('Your account page has been updated. Reload the page. Reload');
  });

  it('новая версия пришла, пока вкладка была скрыта: без плеера перезагрузка', async () => {
    const server = FakeServer.with(GRANTED, catalog({ client: VERSION }));
    await boot(server, { hash: '#/c/glutes' });

    server.on('GET /api/catalog', { body: catalog({ client: NEWER }) });
    await away(MINUTE + 1);

    expect(spies.reload).toHaveBeenCalledTimes(1);
  });

  it('новая версия пришла, пока играет видео: плеер на месте, вместо перезагрузки строка', async () => {
    fakeStream();
    const server = FakeServer.with(GRANTED, catalog({ client: VERSION })).playable('glutes-01');
    await boot(server, { hash: '#/v/glutes-01' });
    const iframe = $('#player iframe');

    server.on('GET /api/catalog', { body: catalog({ client: NEWER }) });
    await away(MINUTE + 1);

    expect(spies.reload).not.toHaveBeenCalled();
    expect($('#player iframe')).toBe(iframe);
    expect($('#update')).not.toBeNull();
  });

  it('подтверждение оплаты переживает перезагрузку: ?paid возвращается в адрес', async () => {
    const server = FakeServer.with(GRANTED, catalog({ client: NEWER }));
    await boot(server, { search: '?paid=glutes' });

    expect(spies.reload).toHaveBeenCalledTimes(1);
    expect(win.location.search).toBe('?paid=glutes');

    await boot(server, { search: win.location.search });
    expect(text($('.cab-paid'))).toContain('Оплата прошла. «Круглые ягодицы» уже открыта');
    expect(win.location.search).toBe('');
  });
});
