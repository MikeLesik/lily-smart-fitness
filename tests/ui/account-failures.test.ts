// Сбои сети: первая загрузка, ссылка на видео, сохранение прогресса, проверка устройства, выход.
// Необработанный отказ промиса роняет прогон vitest, так что каждый тест здесь заодно проверяет, что их нет.
import { describe, expect, it } from 'vitest';
import { $, $$, boot, click, FakeServer, fakeStream, flush, setup, text } from './harness';
import { catalog, GLUTES_UNTIL, me, owns } from './fixtures';

const spies = setup();

const OWNER = me({ entitlements: [owns('glutes', GLUTES_UNTIL)] });
const TIMEOUT = 12000;
const RETRY_PAUSE = 600;

/** Экран ошибки первой загрузки: строка, кнопка перезагрузки, ссылка на Лилю в Telegram. */
function expectLoadError(): void {
  expect($('.cab-loading')).toBeNull();
  expect(text($('h1'))).toBe('Нет связи с сервером');
  expect(text($('#app > .cab-text'))).toBe('Проверь интернет и обнови страницу.');
  expect(text($('#app [data-action="reload"]'))).toBe('Обновить');
  const help = $('.cab-load-help a');
  expect(text($('.cab-load-help'))).toBe('Если не помогло: написать Лиле в Telegram');
  expect(help?.getAttribute('href')).toBe(
    'https://t.me/LilyLesik?text=' + encodeURIComponent('Привет, Лиля! Не открывается личный кабинет.'),
  );
  expect(help?.getAttribute('target')).toBe('_blank');
}

describe('первая загрузка', () => {
  it('/api/me не отвечает: вместо «Загружаем кабинет…» экран ошибки с кнопкой перезагрузки', async () => {
    const server = FakeServer.with(me(), catalog()).on('GET /api/me', 'network');
    await boot(server);

    // Первый сбой: кабинет ещё ждёт повтора
    expect($('.cab-loading')).not.toBeNull();
    await flush(RETRY_PAUSE);

    expectLoadError();
    // Один автоматический повтор GET, не больше
    expect(server.count('GET /api/me')).toBe(2);
    expect(server.count('GET /api/catalog')).toBe(1);

    await click($('#app [data-action="reload"]'));
    expect(spies.reload).toHaveBeenCalledTimes(1);
  });

  it('сервер молчит: запрос обрывается через 12 секунд, после повтора экран ошибки', async () => {
    const server = FakeServer.with(me(), catalog()).on('GET /api/me', 'hang');
    await boot(server);

    await flush(TIMEOUT - 1);
    expect(server.count('GET /api/me')).toBe(1);
    expect($('.cab-loading')).not.toBeNull();

    await flush(1 + RETRY_PAUSE);
    expect(server.count('GET /api/me')).toBe(2);
    expect($('.cab-loading')).not.toBeNull();

    await flush(TIMEOUT);
    expectLoadError();
    expect(server.count('GET /api/me')).toBe(2);
  });

  it('/api/catalog отвечает 500: экран ошибки', async () => {
    const server = FakeServer.with(me(), catalog()).on('GET /api/catalog', { status: 500, body: { error: 'server_error' } });
    await boot(server);
    await flush(RETRY_PAUSE);

    expectLoadError();
    expect(server.count('GET /api/catalog')).toBe(2);
  });

  it('вместо каталога пришло что-то другое: экран ошибки, а не вечная загрузка', async () => {
    await boot(FakeServer.with(me(), { categories: 'скоро' }));

    expectLoadError();
  });

  it('первый запрос сорвался, повтор удался: кабинет открывается', async () => {
    let n = 0;
    const server = FakeServer.with(me(), catalog()).on('GET /api/me', () => (++n === 1 ? 'network' : { body: OWNER }));
    await boot(server);
    await flush(RETRY_PAUSE);

    expect(text($('h1'))).toBe('Мои программы');
    expect(text($('.cab-continue-title'))).toBe('Круглые ягодицы');
  });

  it('/api/progress не отвечает: кабинет открывается, просто без прогресса', async () => {
    const server = FakeServer.with(OWNER, catalog()).on('GET /api/progress', 'network');
    await boot(server, { hash: '#/c/glutes' });
    await flush(RETRY_PAUSE);

    expect(text($('h1'))).toBe('Круглые ягодицы');
    expect(text($('.cab-actions .btn-primary'))).toBe('Начать');
  });

  it('английский кабинет: экран ошибки на английском', async () => {
    await boot(FakeServer.with(me(), catalog()).on('GET /api/me', 'network'), { lang: 'en' });
    await flush(RETRY_PAUSE);

    expect(text($('h1'))).toBe('No connection to the server');
    expect(text($('#app [data-action="reload"]'))).toBe('Reload');
    expect(text($('.cab-load-help'))).toBe('If that does not help: message Lily on Telegram');
  });
});

describe('ссылка на видео', () => {
  it('не пришла: строка об ошибке с кнопкой вместо плеера', async () => {
    const server = FakeServer.with(OWNER, catalog()).on('GET /api/videos/glutes-01/playback', 'network');
    await boot(server, { hash: '#/v/glutes-01' });

    expect(text($('.cab-player-msg'))).toBe('Загружаем видео…');
    await flush(RETRY_PAUSE);

    expect($('#player')).toBeNull();
    expect(text($('.cab-panel .cab-text'))).toBe('Нет связи с сервером. Проверь интернет и обнови страницу.');
    expect(text($('.cab-panel [data-action="reload"]'))).toBe('Обновить');
    expect(server.count('GET /api/videos/glutes-01/playback')).toBe(2);
  });

  it('403: видео закрыто, предлагаем купить', async () => {
    const server = FakeServer.with(OWNER, catalog()).on('GET /api/videos/glutes-01/playback', { status: 403, body: { error: 'forbidden' } });
    await boot(server, { hash: '#/v/glutes-01' });

    expect($('#player')).toBeNull();
    expect($('.cab-locked [data-buy="glutes"]')).not.toBeNull();
    expect(server.count('GET /api/videos/glutes-01/playback')).toBe(1);
  });

  it('404: такого видео нет', async () => {
    const server = FakeServer.with(OWNER, catalog()).on('GET /api/videos/glutes-01/playback', { status: 404, body: { error: 'not_found' } });
    await boot(server, { hash: '#/v/glutes-01' });

    expect(text($('h1'))).toBe('Такого видео нет');
  });

  it('503 video_unavailable: «временно недоступно», без повтора запроса', async () => {
    const server = FakeServer.with(OWNER, catalog()).on('GET /api/videos/glutes-01/playback', {
      status: 503,
      body: { error: 'video_unavailable' },
    });
    await boot(server, { hash: '#/v/glutes-01' });
    await flush(RETRY_PAUSE);

    expect(text($('.cab-panel .cab-text'))).toBe('Видео временно недоступно. Попробуй позже.');
    expect(server.count('GET /api/videos/glutes-01/playback')).toBe(1);
  });

  it('401: сессия закончилась, уходим на вход', async () => {
    const server = FakeServer.with(OWNER, catalog()).on('GET /api/videos/glutes-01/playback', { status: 401, body: { error: 'login_required' } });
    await boot(server, { hash: '#/v/glutes-01' });

    expect(spies.replace).toHaveBeenCalledWith('/login/?next=' + encodeURIComponent('/account/#/v/glutes-01'));
  });
});

describe('видео играет, связь пропала', () => {
  it('прогресс не сохранился: строка под видео; сохранился снова: строка уходит', async () => {
    const stream = fakeStream();
    let online = false;
    const server = FakeServer.with(OWNER, catalog())
      .playable('glutes-01')
      .on('POST /api/progress', () => (online ? { body: { ok: true } } : 'network'));
    await boot(server, { hash: '#/v/glutes-01' });

    const iframe = $('#player iframe');
    const note = $('#conn');
    expect(iframe).not.toBeNull();
    expect(note?.hasAttribute('hidden')).toBe(true);

    // Плеер сообщил время: первое сохранение уходит сразу
    stream.currentTime = 120;
    stream.emit('timeupdate');
    await flush();

    expect(server.calls.at(-1)).toEqual({ method: 'POST', path: '/api/progress', body: { videoId: 'glutes-01', seconds: 120, completed: false } });
    expect(note?.hasAttribute('hidden')).toBe(false);
    expect(text(note)).toBe('Нет связи с сервером. Место остановки пока не сохраняется.');
    // POST не повторяется сам, плеер на месте
    expect(server.count('POST /api/progress')).toBe(1);
    expect($('#player iframe')).toBe(iframe);

    online = true;
    stream.currentTime = 150;
    stream.emit('timeupdate');
    stream.emit('pause');
    await flush();

    expect(server.calls.at(-1)?.body).toEqual({ videoId: 'glutes-01', seconds: 150, completed: false });

    expect(note?.hasAttribute('hidden')).toBe(true);
    expect(text(note)).toBe('');
  });

  it('отказ сервера сохранить прогресс (403) строку не показывает', async () => {
    const stream = fakeStream();
    const server = FakeServer.with(OWNER, catalog())
      .playable('glutes-01')
      .on('POST /api/progress', { status: 403, body: { error: 'forbidden' } });
    await boot(server, { hash: '#/v/glutes-01' });

    stream.currentTime = 60;
    stream.emit('timeupdate');
    await flush();

    expect(server.count('POST /api/progress')).toBe(1);
    expect($('#conn')?.hasAttribute('hidden')).toBe(true);
  });

  it('проверка устройства осталась без ответа: плеер на месте, под ним строка', async () => {
    fakeStream();
    const server = FakeServer.with(OWNER, catalog()).playable('glutes-01').on('POST /api/videos/glutes-01/heartbeat', 'hang');
    await boot(server, { hash: '#/v/glutes-01' });
    const iframe = $('#player iframe');

    await flush(30000);
    expect(server.count('POST /api/videos/glutes-01/heartbeat')).toBe(1);
    await flush(TIMEOUT);

    expect($('#player iframe')).toBe(iframe);
    expect(text($('#conn'))).toBe('Нет связи с сервером. Место остановки пока не сохраняется.');
    expect($('#conn')?.hasAttribute('hidden')).toBe(false);
  });

  it('видео открыли на другом устройстве: плеер убран, «Смотреть здесь»', async () => {
    fakeStream();
    const server = FakeServer.with(OWNER, catalog())
      .playable('glutes-01')
      .on('POST /api/videos/glutes-01/heartbeat', { body: { active: false } });
    await boot(server, { hash: '#/v/glutes-01' });

    await flush(30000);

    expect($('#player')).toBeNull();
    expect(text($('.cab-panel .cab-text'))).toContain('Ты открыла видео на другом устройстве.');
    expect(text($('.cab-panel [data-action="reload"]'))).toBe('Смотреть здесь');
  });
});

describe('выход', () => {
  it('сервер не ответил: остаёмся в кабинете, кнопка снова работает, под ней строка', async () => {
    const server = FakeServer.with(OWNER, catalog()).on('POST /api/auth/logout', 'network');
    await boot(server, { hash: '#/profile' });

    const button = $('[data-action="logout"]');
    expect($('#logout-error')?.hasAttribute('hidden')).toBe(true);
    await click(button);

    expect(spies.replace).not.toHaveBeenCalled();
    expect(button?.hasAttribute('disabled')).toBe(false);
    expect(text($('#logout-error'))).toBe('Не получилось выйти. Проверь интернет и попробуй ещё раз.');
    expect($('#logout-error')?.hasAttribute('hidden')).toBe(false);
  });

  it('сервер ответил: уходим на страницу входа', async () => {
    const server = FakeServer.with(OWNER, catalog()).on('POST /api/auth/logout', { body: { ok: true } });
    await boot(server, { hash: '#/profile' });

    expect($$('.cab-list-value').map((el) => text(el))).toContain('anna@example.com');
    await click($('[data-action="logout"]'));

    expect(spies.replace).toHaveBeenCalledWith('/login/');
  });
});
