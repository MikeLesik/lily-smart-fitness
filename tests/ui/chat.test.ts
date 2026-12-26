// Окно «Задать вопрос» src/js/chat.js в браузерной среде: открытие, вопрос и ответ потоком, кнопки под ответом,
// форма «Вопрос Лиле», сбои и выключенный помощник. Сервер подменён; что он делает на самом деле, проверяет tests/chat.test.ts.
import { describe, expect, it, vi } from 'vitest';
import type { Element as HappyElement } from 'happy-dom';
import { ASSET_VERSIONS } from '../../server/pages/layout';
import { $, $$, click, doc, flush, read, setup, text, win } from './harness';

setup();

const SCRIPT = read('src/js/chat.js');

interface Sent {
  method: string;
  path: string;
  body: any;
}

/** Ответ потоком: тест сам подаёт куски и закрывает поток. */
class Stream {
  private waiting: Array<(step: { done: boolean; value?: Uint8Array }) => void> = [];
  private queue: Array<{ done: boolean; value?: Uint8Array }> = [];
  private push(step: { done: boolean; value?: Uint8Array }) {
    const next = this.waiting.shift();
    if (next) next(step);
    else this.queue.push(step);
  }
  /** Событие сервера: { type: 'delta' | 'done' | 'fallback', ... }. */
  event(ev: Record<string, unknown>) {
    this.push({ done: false, value: new TextEncoder().encode(`data: ${JSON.stringify(ev)}\n\n`) });
  }
  raw(textChunk: string) {
    this.push({ done: false, value: new TextEncoder().encode(textChunk) });
  }
  end() {
    this.push({ done: true });
  }
  response() {
    return {
      ok: true,
      status: 200,
      body: {
        getReader: () => ({
          read: () =>
            new Promise<{ done: boolean; value?: Uint8Array }>((resolve) => {
              const step = this.queue.shift();
              if (step) resolve(step);
              else this.waiting.push(resolve);
            }),
        }),
      },
    };
  }
}

interface Api {
  calls: Sent[];
  /** Следующий ответ на POST /api/chat: поток или { status, body }. */
  chat: Array<Stream | { status: number; body: unknown } | 'network'>;
  lead: { status: number; body: unknown };
  config: { enabled: boolean; suggestions: string[] };
}

function fakeApi(over: Partial<Api> = {}): Api {
  const api: Api = {
    calls: [],
    chat: [],
    lead: { status: 200, body: { ok: true, notified: true } },
    config: { enabled: true, suggestions: ['Что нужно для тренировок?', 'Подойдёт ли новичку?'] },
    ...over,
  };
  const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(structuredClone(body)) });
  vi.stubGlobal('fetch', (input: string, init: { method?: string; body?: string } = {}) => {
    const method = (init.method ?? 'GET').toUpperCase();
    const path = input.split('?')[0];
    api.calls.push({ method, path: input, body: init.body ? JSON.parse(init.body) : undefined });
    if (method === 'GET' && path === '/api/chat') return Promise.resolve(json(200, api.config));
    if (method === 'POST' && path === '/api/chat') {
      const next = api.chat.shift();
      if (!next || next === 'network') return Promise.reject(new TypeError('Failed to fetch'));
      return Promise.resolve(next instanceof Stream ? next.response() : json(next.status, next.body));
    }
    if (method === 'POST' && path === '/api/chat/lead') return Promise.resolve(json(api.lead.status, api.lead.body));
    return Promise.resolve(json(404, { error: 'not_found' }));
  });
  return api;
}

const track = vi.fn();

/**
 * Хранилище браузера в памяти: в Node 25 глобальный localStorage занят недоделанным хранилищем самого Node,
 * в Node 22 на CI его нет вовсе (так же сделано в analytics.test.ts).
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

/** Страница с кнопкой «Задать вопрос» и запущенным chat.js. */
async function boot(opts: { path?: string; lang?: 'ru' | 'en'; title?: string } = {}): Promise<void> {
  win.history.replaceState(null, '', opts.path ?? '/programs/glutes/');
  doc.documentElement.setAttribute('lang', opts.lang ?? 'ru');
  doc.body.innerHTML =
    `<main><a class="cab-secondary" href="https://t.me/LilyLesik?text=hi" target="_blank" rel="noopener" data-ask` +
    `${opts.title === '' ? '' : ` data-ask-title="${opts.title ?? 'Круглые ягодицы'}"`}>Задать вопрос</a></main>`;
  vi.stubGlobal('localStorage', memoryStorage());
  track.mockClear();
  vi.stubGlobal('track', track);
  new Function(SCRIPT)();
  await flush();
}

/** Типов DOM в tsconfig проекта нет (он собран под Workers): поля формы описаны здесь. */
type Field = HappyElement & { value: string; disabled: boolean; hidden: boolean };

const dialog = () => $('.chat-dialog') as (HappyElement & { open: boolean }) | null;
const input = () => $('#chat-input') as Field;
const messages = () => $$('.chat-log > .chat-msg');
const last = () => messages().at(-1) ?? null;
const buttons = (el: HappyElement | null) => Array.from(el?.querySelectorAll('.chat-actions > *') ?? []);
const chatCalls = (api: Api) => api.calls.filter((c) => c.method === 'POST' && c.path === '/api/chat');

async function open(): Promise<void> {
  await click($('[data-ask]'));
}

async function ask(question: string): Promise<void> {
  input().value = question;
  $('.chat-form')?.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  await flush();
}

describe('страница, с которой открыто окно', () => {
  it('со страницы бесплатной тренировки /free/glutes/ в запросе идёт её программа, со страницы урока программы нет', async () => {
    const api = fakeApi({ chat: [new Stream()] });
    await boot({ path: '/free/glutes/' });
    await open();
    await ask('Это бесплатно?');
    expect(chatCalls(api).map((c) => [(c.body as { page: string }).page, (c.body as { slug: string | null }).slug])).toEqual([['free', 'glutes']]);

    const lesson = fakeApi({ chat: [new Stream()] });
    await boot({ path: '/en/free/', lang: 'en' });
    await open();
    await ask('Is it free?');
    expect(chatCalls(lesson).map((c) => [(c.body as { page: string }).page, (c.body as { slug: string | null }).slug])).toEqual([['free', null]]);
  });
});

describe('кнопка «Подарить программу» под ответом (роль D2 пятого прогона)', () => {
  it('ведёт на страницу подарка с выбранной программой; без программы на саму страницу; чужой текст в адрес не попадает', async () => {
    const stream = new Stream();
    fakeApi({ chat: [stream] });
    await boot({ path: '/' });
    await open();
    await ask('Хочу подарить программу сестре');
    stream.event({ type: 'done', text: 'Можно.', actions: [{ kind: 'gift', slug: 'glutes' }, { kind: 'gift' }, { kind: 'gift', slug: 'x&y=1' }] });
    stream.end();
    await flush(50);
    expect(buttons(last()).map((b) => [text(b), b.getAttribute('href')])).toEqual([
      ['Подарить программу', '/gift/?program=glutes'],
      ['Подарить программу', '/gift/'],
      ['Подарить программу', '/gift/'],
    ]);
  });

  it('английское окно', async () => {
    const stream = new Stream();
    fakeApi({ chat: [stream] });
    await boot({ path: '/en/', lang: 'en' });
    await open();
    await ask('Can I buy it as a gift?');
    stream.event({ type: 'done', text: 'Yes.', actions: [{ kind: 'gift', slug: 'glutes' }] });
    stream.end();
    await flush(50);
    expect(buttons(last()).map((b) => [text(b), b.getAttribute('href')])).toEqual([['Gift a program', '/en/gift/?program=glutes']]);
  });
});

describe('кнопка бесплатной тренировки под ответом', () => {
  it('ведёт на страницу тренировки и названа тренировкой; без адреса и с чужим адресом это урок на /free/', async () => {
    const stream = new Stream();
    fakeApi({ chat: [stream] });
    await boot();
    await open();
    await ask('Есть бесплатная тренировка?');
    stream.event({
      type: 'done',
      text: 'Есть.',
      actions: [{ kind: 'free', path: '/free/glutes/' }, { kind: 'free' }, { kind: 'free', path: 'https://example.com/free/x/' }],
    });
    stream.end();
    await flush(50);
    const row = buttons(last());
    expect(row.map((b) => [text(b), b.getAttribute('href')])).toEqual([
      ['Бесплатная тренировка', '/free/glutes/'],
      ['Бесплатный урок', '/free/'],
      ['Бесплатный урок', '/free/'],
    ]);
  });
});

describe('кнопка в углу экрана', () => {
  const launcher = () => $('.chat-launcher');

  it('стоит на странице одна, с логотипом и подписью для скринридера, название программы берёт у кнопки страницы', async () => {
    fakeApi();
    await boot();

    expect($$('.chat-launcher')).toHaveLength(1);
    expect(launcher()?.tagName).toBe('BUTTON');
    expect(launcher()?.getAttribute('aria-label')).toBe('Задать вопрос');
    expect(launcher()?.getAttribute('data-ask-title')).toBe('Круглые ягодицы');
    expect(launcher()?.querySelector('img')?.getAttribute('src')).toBe('/assets/images/favicon.png');
    expect(launcher()?.querySelector('img')?.getAttribute('alt')).toBe('');
  });

  it('открывает то же окно, что и кнопка на странице', async () => {
    fakeApi();
    await boot();
    await click(launcher());

    expect(dialog()?.open).toBe(true);
    expect(text($('.chat-intro .chat-text'))).toContain('про программу «Круглые ягодицы»');
    expect(doc.documentElement.classList.contains('chat-open')).toBe(true);
    expect(track).toHaveBeenCalledWith('chat_open', { slug: 'glutes' });
  });

  it('на странице без названия программы открывает общее окно, в английской версии подпись английская', async () => {
    fakeApi();
    await boot({ path: '/en/programs/', lang: 'en', title: '' });

    expect(launcher()?.getAttribute('aria-label')).toBe('Ask a question');
    expect(launcher()?.hasAttribute('data-ask-title')).toBe(false);
    await click(launcher());
    expect(dialog()?.open).toBe(true);
  });
});

describe('окно открывается', () => {
  it('по нажатию на [data-ask]: ссылка в Telegram не срабатывает, в окне приветствие с названием программы и готовые вопросы', async () => {
    const api = fakeApi();
    await boot();
    const link = $('[data-ask]')!;
    const event = new win.MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(event);
    await flush();

    expect(event.defaultPrevented).toBe(true);
    expect(dialog()?.open).toBe(true);
    expect(text($('.chat-title'))).toBe('Вопрос о программе');
    expect(text($('.chat-sub'))).toBe('Отвечает AI-помощник Лили');
    expect(text($('.chat-intro .chat-text'))).toContain('про программу «Круглые ягодицы»');
    expect($$('.chat-suggest-item').map((b) => text(b))).toEqual(['Что нужно для тренировок?', 'Подойдёт ли новичку?']);
    // Строки «AI может ошибаться. Переписка на сайте не хранится.» в окне нет (Михаил, 04.12.2026: «это убери»)
    expect(text($('.chat-foot'))).toBe('Лиле лично: Telegram');
    expect($('.chat-foot a')?.getAttribute('href')).toMatch(/^https:\/\/t\.me\/LilyLesik\?text=/);
    // Настройки спросили с адресом страницы
    expect(api.calls.find((c) => c.method === 'GET')?.path).toBe('/api/chat?page=program&slug=glutes&lang=ru');
    expect(doc.documentElement.classList.contains('chat-open')).toBe(true);
    expect(track).toHaveBeenCalledWith('chat_open', { slug: 'glutes' });
    // Диктору: переписка подписана, ответ читается из отдельной строки
    expect($('.chat-log')?.getAttribute('role')).toBe('log');
    expect($('.chat-dialog [role="status"]')?.getAttribute('aria-live')).toBe('polite');
    expect(input().getAttribute('enterkeyhint')).toBe('send');
  });

  it('Ctrl или Cmd с нажатием оставляют обычную ссылку', async () => {
    fakeApi();
    await boot();
    const event = new win.MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true });
    $('[data-ask]')!.dispatchEvent(event);
    await flush();
    expect(event.defaultPrevented).toBe(false);
    expect(dialog()).toBeNull();
  });

  it('на главной и по-английски: общий заголовок, английские тексты', async () => {
    const api = fakeApi({ config: { enabled: true, suggestions: ['Which program should I choose?'] } });
    await boot({ path: '/en/', lang: 'en', title: '' });
    await open();
    expect(text($('.chat-title'))).toBe('Ask a question');
    expect(text($('.chat-intro .chat-text'))).toContain('I’m Lily’s AI assistant');
    expect(input().getAttribute('placeholder')).toBe('Type your question');
    expect(api.calls[0].path).toBe('/api/chat?page=home&lang=en');
  });

  it('закрытие возвращает страницу в прежний вид', async () => {
    fakeApi();
    await boot();
    await open();
    await click($('.chat-close'));
    expect(dialog()?.open).toBe(false);
    expect(doc.documentElement.classList.contains('chat-open')).toBe(false);
  });
});

describe('вопрос и ответ', () => {
  it('ответ печатается по мере прихода, в конце под ним кнопки; оплата первая и с тем же data-buy, что на странице', async () => {
    const stream = new Stream();
    const api = fakeApi({ chat: [stream] });
    await boot();
    await open();
    await click($$('.chat-suggest-item')[0]);

    // Вопрос ушёл: страница, язык, номер посетителя, пустая история
    const sent = chatCalls(api)[0].body;
    expect(sent).toMatchObject({ message: 'Что нужно для тренировок?', history: [], page: 'program', slug: 'glutes', lang: 'ru' });
    expect(sent.visitor).toMatch(/^[a-f0-9]{32}$/);
    expect(track).toHaveBeenCalledWith('chat_message', { slug: 'glutes' });
    // Готовые вопросы убраны, сообщение посетительницы справа, ответ ещё пустой и «печатается»
    expect($('.chat-suggest')).toBeNull();
    expect(messages().map((m) => m.className)).toEqual(['chat-msg chat-msg--user', 'chat-msg chat-msg--bot is-streaming']);
    expect(($('.chat-send') as Field).disabled).toBe(true);

    stream.event({ type: 'delta', text: 'Нужны коврик' });
    await flush();
    expect(text(last()?.querySelector('.chat-text'))).toBe('Нужны коврик');
    // Событие может прийти разрезанным на части
    stream.raw('data: {"type":"delta","te');
    await flush();
    stream.raw('xt":" и резинка."}\n\n');
    await flush();
    expect(text(last()?.querySelector('.chat-text'))).toBe('Нужны коврик и резинка.');

    stream.event({
      type: 'done',
      text: 'Нужны коврик и резинка.',
      actions: [{ kind: 'preview', slug: 'glutes', title: 'Круглые ягодицы' }, { kind: 'buy', slug: 'glutes', title: 'Круглые ягодицы', price: '€69' }, { kind: 'ask_lily' }],
    });
    stream.end();
    await flush(50);

    expect(last()?.className).toBe('chat-msg chat-msg--bot');
    const row = buttons(last());
    expect(row.map((b) => text(b))).toEqual(['Купить · €69', 'Смотреть превью', 'Передать Лиле']);
    expect(row[0].className).toBe('chat-btn chat-btn--primary');
    expect(row[0].getAttribute('data-buy')).toBe('glutes');
    expect(row[0].getAttribute('data-buy-title')).toBe('Круглые ягодицы');
    expect(row[0].getAttribute('data-buy-price')).toBe('€69');
    // Превью на этой же странице: якорь, который подхватывает program.js
    expect(row[1].getAttribute('href')).toBe('#preview');
    expect(row[1].hasAttribute('data-preview-play')).toBe(true);
    expect(text($('.chat-dialog [role="status"]'))).toBe('Помощник: Нужны коврик и резинка.');
    expect(($('.chat-send') as Field).disabled).toBe(false);

    // Переписка сохранена во вкладке
    const saved = JSON.parse(win.sessionStorage.getItem('lily_chat') ?? '{}');
    expect(saved.messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant']);
  });

  it('второй вопрос несёт историю: прошлый вопрос, ответ и его кнопки (только вид и код программы)', async () => {
    const first = new Stream();
    const second = new Stream();
    const api = fakeApi({ chat: [first, second] });
    await boot();
    await open();
    await ask('Сколько стоит?');
    first.event({ type: 'done', text: '€69.', actions: [{ kind: 'buy', slug: 'glutes', title: 'Круглые ягодицы', price: '€69' }] });
    first.end();
    await flush();

    await ask('А новичку?');
    expect(chatCalls(api)[1].body.history).toEqual([
      { role: 'user', text: 'Сколько стоит?' },
      { role: 'assistant', text: '€69.', actions: [{ kind: 'buy', slug: 'glutes' }] },
    ]);
    second.end();
    await flush();
  });

  it('Enter отправляет, Shift+Enter нет; пока идёт ответ, второй вопрос не уходит', async () => {
    const stream = new Stream();
    const api = fakeApi({ chat: [stream] });
    await boot();
    await open();
    input().value = 'Первый';
    input().dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true }));
    await flush();
    expect(chatCalls(api)).toHaveLength(0);
    input().dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await flush();
    expect(chatCalls(api)).toHaveLength(1);
    await ask('Второй');
    expect(chatCalls(api)).toHaveLength(1);
    stream.end();
    await flush();
  });

  it('«Купить» под ответом: событие в статистику и окно закрывается (дальше окно покупки открывает buy.js)', async () => {
    const stream = new Stream();
    fakeApi({ chat: [stream] });
    await boot();
    await open();
    await ask('Хочу купить');
    stream.event({ type: 'done', text: 'Вот кнопка.', actions: [{ kind: 'buy', slug: 'glutes', title: 'Круглые ягодицы', price: '€69' }] });
    stream.end();
    await flush();
    await click(buttons(last())[0]);
    expect(track).toHaveBeenCalledWith('chat_buy_click', { slug: 'glutes' });
    expect(dialog()?.open).toBe(false);
  });

  it('переписка переходит на другую страницу той же вкладки', async () => {
    const stream = new Stream();
    fakeApi({ chat: [stream] });
    await boot();
    await open();
    await ask('Сколько стоит?');
    stream.event({ type: 'done', text: '€69.', actions: [] });
    stream.end();
    await flush();

    // Новая страница: окна ещё нет, переписка поднимается из sessionStorage
    fakeApi();
    await boot({ path: '/', title: '' });
    await open();
    expect(messages().map((m) => text(m))).toEqual(['Сколько стоит?', '€69.']);
    expect($('.chat-suggest')).toBeNull();
    // «Очистить переписку» возвращает приветствие с готовыми вопросами
    await click($('.chat-foot button'));
    expect(messages()).toHaveLength(0);
    expect($$('.chat-suggest-item').length).toBe(2);
    expect(JSON.parse(win.sessionStorage.getItem('lily_chat') ?? '{}').messages).toEqual([]);
  });
});

describe('ответа нет', () => {
  it('сервер прислал fallback (модель отказалась): его текст с кнопками к Лиле, вопрос в историю не идёт', async () => {
    const refused = new Stream();
    const next = new Stream();
    const api = fakeApi({ chat: [refused, next] });
    await boot();
    await open();
    await ask('Странный вопрос');
    refused.event({ type: 'delta', text: 'Нача' });
    refused.event({ type: 'fallback', reason: 'refusal', text: 'Здесь лучше ответит сама Лиля.', actions: [{ kind: 'ask_lily' }, { kind: 'telegram' }] });
    refused.end();
    await flush();
    expect(last()?.className).toBe('chat-msg chat-msg--bot chat-msg--note');
    expect(text(last()?.querySelector('.chat-text'))).toBe('Здесь лучше ответит сама Лиля.');
    expect(buttons(last()).map((b) => text(b))).toEqual(['Передать Лиле', 'Написать в Telegram']);
    expect(buttons(last())[1].getAttribute('target')).toBe('_blank');

    await ask('Обычный вопрос');
    expect(chatCalls(api)[1].body.history).toEqual([]);
    next.end();
    await flush();
  });

  it('нет связи: строка с «Повторить», повтор задаёт тот же вопрос', async () => {
    const stream = new Stream();
    const api = fakeApi({ chat: ['network', stream] });
    await boot();
    await open();
    await ask('Что нужно?');
    expect(text(last()?.querySelector('.chat-text'))).toBe('Нет связи. Проверь интернет и попробуй ещё раз.');
    const again = buttons(last())[0];
    expect(text(again)).toBe('Повторить');
    await click(again);
    expect(chatCalls(api)).toHaveLength(2);
    expect(chatCalls(api)[1].body).toMatchObject({ message: 'Что нужно?', history: [] });
    stream.event({ type: 'done', text: 'Коврик.', actions: [] });
    stream.end();
    await flush();
    expect(messages().map((m) => text(m))).toEqual(['Что нужно?', 'Коврик.']);
  });

  it('лимит на день: к Лиле, без «Повторить»; Claude занят: «Повторить»', async () => {
    fakeApi({ chat: [{ status: 429, body: { error: 'limit', scope: 'visitor' } }, { status: 503, body: { error: 'busy' } }] });
    await boot();
    await open();
    await ask('Ещё вопрос');
    expect(text(last()?.querySelector('.chat-text'))).toContain('На сегодня вопросов помощнику достаточно');
    expect(buttons(last()).map((b) => text(b))).toEqual(['Передать Лиле', 'Написать в Telegram']);
    await ask('И ещё');
    expect(text(last()?.querySelector('.chat-text'))).toContain('Попробуй через минуту');
    expect(buttons(last()).map((b) => text(b))).toEqual(['Повторить']);
  });

  it('поток оборвался после части ответа: пришедший текст остаётся ответом', async () => {
    const stream = new Stream();
    fakeApi({ chat: [stream] });
    await boot();
    await open();
    await ask('Вопрос');
    stream.event({ type: 'delta', text: 'Половина отве' });
    stream.end();
    await flush();
    expect(last()?.className).toBe('chat-msg chat-msg--bot');
    expect(text(last())).toBe('Половина отве');
  });
});

describe('помощник выключен', () => {
  it('без ключа на сервере: поля ввода нет, окно предлагает оставить вопрос Лиле или написать в Telegram', async () => {
    fakeApi({ config: { enabled: false, suggestions: [] } });
    await boot();
    await open();
    await flush();
    expect(text($('.chat-intro .chat-text'))).toBe('Помощник сейчас не на связи. Оставь вопрос Лиле, она ответит лично.');
    expect(Array.from($('.chat-intro')!.querySelectorAll('.chat-actions > *')).map((b) => text(b))).toEqual(['Передать Лиле', 'Написать в Telegram']);
    expect(($('.chat-form') as Field).hidden).toBe(true);
    expect($('.chat-suggest')).toBeNull();
  });

  it('сервер ответил not_configured уже на вопрос: вопрос убран, окно переходит в тот же вид', async () => {
    fakeApi({ chat: [{ status: 503, body: { error: 'not_configured' } }] });
    await boot();
    await open();
    await ask('Вопрос');
    expect(messages()).toHaveLength(0);
    expect(text($('.chat-intro .chat-text'))).toContain('не на связи');
    expect(($('.chat-form') as Field).hidden).toBe(true);
  });
});

describe('вопрос Лиле', () => {
  async function openLead(api: Partial<Api> = {}) {
    const stream = new Stream();
    const fake = fakeApi({ chat: [stream], ...api });
    await boot();
    await open();
    await ask('Хочу сопровождение, цель похудеть');
    stream.event({ type: 'done', text: 'Передам Лиле.', actions: [{ kind: 'ask_lily' }] });
    stream.end();
    await flush();
    await click(buttons(last())[0]);
    return fake;
  }
  const contact = () => $('#chat-contact') as Field;
  const submit = async () => {
    $('.chat-lead')?.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    await flush();
  };

  it('форма в том же окне: вопрос подставлен, контакт проверяется, Лиле уходит только то, что в форме', async () => {
    const api = await openLead();
    expect(text($('.chat-title'))).toBe('Вопрос Лиле');
    expect(text($('.chat-sub'))).toBe('Лиля ответит лично');
    expect(($('.chat-log') as Field).hidden).toBe(true);
    expect(($('#chat-lead-message') as Field).value).toBe('Хочу сопровождение, цель похудеть');
    expect(text($('.chat-hint'))).toBe('Лиля получит только этот текст и контакт.');

    contact().value = 'мой телефон';
    await submit();
    expect(text($('.chat-error'))).toBe('Проверь контакт: нужен email или ник в Telegram.');
    expect(api.calls.some((c) => c.path === '/api/chat/lead')).toBe(false);

    contact().value = '@anna_fit';
    await submit();
    const sent = api.calls.find((c) => c.path === '/api/chat/lead')!.body;
    expect(sent).toMatchObject({ contact: '@anna_fit', message: 'Хочу сопровождение, цель похудеть', page: 'program', slug: 'glutes', lang: 'ru' });
    expect(Object.keys(sent).sort()).toEqual(['contact', 'lang', 'message', 'page', 'slug', 'visitor']);

    // Обратно в переписку, с подтверждением
    expect(text($('.chat-title'))).toBe('Вопрос о программе');
    expect(last()?.className).toBe('chat-msg chat-msg--bot chat-msg--note');
    expect(text(last())).toBe('Готово, вопрос у Лили. Она ответит тебе в Telegram.');
    expect(track).toHaveBeenCalledWith('chat_lead', { slug: 'glutes' });
  });

  it('контакт почтой: «ответит на почту»; в Telegram не ушло: честно сказано и кнопка Telegram', async () => {
    await openLead();
    contact().value = 'anna@example.com';
    await submit();
    expect(text(last())).toBe('Готово, вопрос у Лили. Она ответит тебе на почту.');

    await openLead({ lead: { status: 200, body: { ok: true, notified: false } } });
    contact().value = 'anna@example.com';
    await submit();
    expect(text(last()?.querySelector('.chat-text'))).toContain('Вопрос записан, Лиля увидит его чуть позже');
    expect(buttons(last()).map((b) => text(b))).toEqual(['Написать в Telegram']);
  });

  it('третий вопрос за день: форма остаётся, под ней объяснение', async () => {
    await openLead({ lead: { status: 429, body: { error: 'limit' } } });
    contact().value = '@anna_fit';
    await submit();
    expect(text($('.chat-title'))).toBe('Вопрос Лиле');
    expect(text($('.chat-error'))).toContain('Сегодня ты уже передала Лиле два вопроса');
  });

  it('«Назад к переписке» возвращает переписку', async () => {
    await openLead();
    await click($('.chat-back'));
    expect(text($('.chat-title'))).toBe('Вопрос о программе');
    expect(($('.chat-log') as Field).hidden).toBe(false);
    expect(($('.chat-lead') as Field).hidden).toBe(true);
  });
});

// 24.12.2026, Михаил выбрал из макетов вариант 5 «во весь экран»: тёмный экран с фото Лили и крупным «Привет!»,
// вопросы лентой карточек, в ответе карточка программы. До этого окно было белой карточкой со списком вопросов.
describe('экран приветствия с фото Лили', () => {
  const hero = () => dialog()?.classList.contains('is-hero');

  it('пока переписки нет: фото, крупное «Привет!», подпись «AI-помощник Лили», под ними текст и подпись к вопросам', async () => {
    fakeApi();
    await boot();
    await open();
    expect(hero()).toBe(true);
    const photo = $('.chat-hero img');
    expect(photo?.getAttribute('src')).toBe('/assets/images/lily-about.jpg?v=4');
    expect($('.chat-hero source')?.getAttribute('srcset')).toBe('/assets/images/lily-about.webp?v=4');
    expect(photo?.getAttribute('alt')).toBe('Лиля Лесик');
    expect(text($('.chat-hello'))).toBe('Привет!');
    // Рядом с фото Лили сказано, что отвечает не она
    expect(text($('.chat-tag'))).toBe('AI-помощник Лили');
    // «Привет!» стоит один раз: в тексте под ним его нет
    expect(text($('.chat-intro .chat-text'))).toBe(
      'Я AI-помощник Лили. Отвечу про программу «Круглые ягодицы», оплату и вход в кабинет. Личный вопрос передам Лиле.',
    );
    expect(text($('.chat-suggest-label'))).toBe('Частые вопросы');
    expect(($('.chat-intro') as Field).hidden).toBe(false);
  });

  // Михаил 26.12.2026: «Мне не нравятся длинные стрелки». В карточке вопроса тот же значок, что у золотой кнопки
  // отправки (нажала на карточку, вопрос ушёл), в кружке; длинной стрелки 28×10 больше нет
  it('в карточке вопроса короткая стрелка вверх, тот же значок, что у кнопки отправки', async () => {
    fakeApi();
    await boot();
    await open();
    const icons = $$('.chat-suggest-item .chat-suggest-go svg');
    expect(icons).toHaveLength(2);
    const send = $('.chat-send svg path')?.getAttribute('d');
    expect(send).toBeTruthy();
    for (const icon of icons) {
      expect(icon.getAttribute('viewBox')).toBe('0 0 24 24');
      expect(icon.querySelector('path')?.getAttribute('d')).toBe(send);
    }
  });

  it('по-английски и без программы', async () => {
    fakeApi({ config: { enabled: true, suggestions: ['Which program should I choose?'] } });
    await boot({ path: '/en/', lang: 'en', title: '' });
    await open();
    expect(text($('.chat-hello'))).toBe('Hi!');
    expect(text($('.chat-tag'))).toBe('Lily’s AI assistant');
    expect($('.chat-hero img')?.getAttribute('alt')).toBe('Lily Lesik');
    expect(text($('.chat-intro .chat-text'))).toBe(
      'I’m Lily’s AI assistant. I can help you choose a program and explain payment and signing in. A personal question I’ll pass on to Lily.',
    );
    expect(text($('.chat-suggest-label'))).toBe('Common questions');
  });

  it('после первого вопроса экран приветствия убран, в шапке маленькое фото; «Очистить переписку» его возвращает', async () => {
    const stream = new Stream();
    fakeApi({ chat: [stream] });
    await boot();
    await open();
    await ask('Сколько стоит?');
    expect(hero()).toBe(false);
    expect(($('.chat-intro') as Field).hidden).toBe(true);
    expect($('.chat-avatar img')?.getAttribute('src')).toBe('/assets/images/lily-about.jpg?v=4');
    // Фото в шапке украшение: кто отвечает, сказано строкой рядом
    expect($('.chat-avatar img')?.getAttribute('alt')).toBe('');
    expect(text($('.chat-sub'))).toBe('Отвечает AI-помощник Лили');
    stream.event({ type: 'done', text: '€69.', actions: [] });
    stream.end();
    await flush();

    await click($('.chat-foot button'));
    expect(hero()).toBe(true);
    expect(($('.chat-intro') as Field).hidden).toBe(false);
  });

  it('помощник выключен: экрана с фото нет, строка «не на связи» с кнопками на месте', async () => {
    fakeApi({ config: { enabled: false, suggestions: [] } });
    await boot();
    await open();
    await flush();
    expect(hero()).toBe(false);
    expect(($('.chat-intro') as Field).hidden).toBe(false);
    expect(($('.chat-hero') as Field).hidden).toBe(true);
    expect(text($('.chat-intro .chat-text'))).toContain('не на связи');
  });

  it('форма «Вопрос Лиле» открывается без экрана с фото, «Назад к переписке» его возвращает', async () => {
    fakeApi({ config: { enabled: false, suggestions: [] } });
    await boot();
    await open();
    await flush();
    await click(Array.from($('.chat-intro')!.querySelectorAll('.chat-actions > *'))[0]);
    expect(hero()).toBe(false);
    expect(($('.chat-lead') as Field).hidden).toBe(false);
  });

  it('клавиатура на телефоне: экран с фото сворачивается, поле ввода и вопросы остаются на виду', async () => {
    const handlers: Record<string, () => void> = {};
    const vv = {
      height: 800,
      offsetTop: 0,
      addEventListener: (type: string, fn: () => void) => void (handlers[type] = fn),
      removeEventListener: (type: string) => void delete handlers[type],
    };
    vi.stubGlobal('visualViewport', vv);
    Object.defineProperty(doc.documentElement, 'clientHeight', { configurable: true, value: 800 });
    try {
      fakeApi();
      await boot();
      await open();
      expect(hero()).toBe(true);

      vv.height = 460;
      handlers.resize();
      expect(dialog()?.classList.contains('is-keyboard')).toBe(true);
      expect(hero()).toBe(false);
      // Приветствие и вопросы не пропали: убрано только фото
      expect(($('.chat-intro') as Field).hidden).toBe(false);
      expect($$('.chat-suggest-item')).toHaveLength(2);

      vv.height = 800;
      handlers.resize();
      expect(hero()).toBe(true);
    } finally {
      await click($('.chat-close'));
      vi.stubGlobal('visualViewport', undefined);
      delete (doc.documentElement as unknown as { clientHeight?: number }).clientHeight;
    }
  });
});

describe('карточка программы в ответе', () => {
  const CARD = { cover: '/assets/images/programs/glutes.jpg', meta: '8 тренировок, доступ 2 месяца' };
  const GLUTES = { slug: 'glutes', title: 'Круглые ягодицы', ...CARD };
  const cards = () => Array.from(last()?.querySelectorAll('.chat-card') ?? []);
  const inCard = (card: HappyElement) => Array.from(card.querySelectorAll('.chat-card-actions > *'));

  async function answer(actions: unknown[], path?: string): Promise<void> {
    const stream = new Stream();
    fakeApi({ chat: [stream] });
    await boot(path ? { path, title: '' } : {});
    await open();
    await ask('Что нужно для тренировок?');
    stream.event({ type: 'done', text: 'Нужны резинка и гантель.', actions });
    stream.end();
    await flush();
  }

  it('кнопки программы собраны в карточку: обложка, название, строка о ней, «Купить» и «Превью»; остальные кнопки под ней', async () => {
    await answer([{ kind: 'preview', ...GLUTES }, { kind: 'buy', price: '€69', ...GLUTES }, { kind: 'ask_lily' }]);
    expect(cards()).toHaveLength(1);
    const card = cards()[0];
    expect(card.querySelector('img')?.getAttribute('src')).toBe('/assets/images/programs/glutes.jpg');
    expect(card.querySelector('source')?.getAttribute('srcset')).toBe('/assets/images/programs/glutes.webp');
    // Название стоит рядом текстом: диктору фото повторять нечего
    expect(card.querySelector('img')?.getAttribute('alt')).toBe('');
    expect(text(card.querySelector('.chat-card-title'))).toBe('Круглые ягодицы');
    expect(text(card.querySelector('.chat-card-meta'))).toBe('8 тренировок, доступ 2 месяца');

    const row = inCard(card);
    expect(row.map((b) => text(b))).toEqual(['Купить · €69', 'Превью']);
    expect(row[0].className).toBe('chat-btn chat-btn--primary');
    expect(row[0].getAttribute('data-buy')).toBe('glutes');
    expect(row[0].getAttribute('data-buy-title')).toBe('Круглые ягодицы');
    expect(row[0].getAttribute('data-buy-price')).toBe('€69');
    expect(row[1].getAttribute('href')).toBe('#preview');
    expect(row[1].hasAttribute('data-preview-play')).toBe(true);
    // Вне карточки остаётся только то, что не про программу
    expect(buttons(last()).map((b) => text(b))).toEqual(['Передать Лиле']);
  });

  it('«Купить» в карточке: событие в статистику и окно закрывается', async () => {
    await answer([{ kind: 'buy', price: '€69', ...GLUTES }]);
    await click(inCard(cards()[0])[0]);
    expect(track).toHaveBeenCalledWith('chat_buy_click', { slug: 'glutes' });
    expect(dialog()?.open).toBe(false);
  });

  it('две программы в одном ответе: две карточки, каждая со своими кнопками', async () => {
    const post = { slug: 'postpartum', title: 'Послеродовое восстановление', cover: '/assets/images/programs/postpartum.jpg', meta: '7 тренировок, скоро' };
    await answer([{ kind: 'buy', price: '€69', ...GLUTES }, { kind: 'program', ...post }], '/');
    expect(cards().map((c) => text(c.querySelector('.chat-card-title')))).toEqual(['Круглые ягодицы', 'Послеродовое восстановление']);
    expect(cards().map((c) => inCard(c).map((b) => text(b)))).toEqual([['Купить · €69'], ['О программе']]);
    expect(inCard(cards()[1])[0].getAttribute('href')).toBe('/programs/postpartum/');
    expect(buttons(last())).toHaveLength(0);
  });

  it('на странице самой программы «О программе» не нужна: карточки без кнопок нет', async () => {
    await answer([{ kind: 'program', ...GLUTES }]);
    expect(cards()).toHaveLength(0);
    expect(buttons(last())).toHaveLength(0);
  });

  it('обложка не с этого сайта: карточки нет, кнопки стоят обычным рядом', async () => {
    await answer([{ kind: 'buy', price: '€69', ...GLUTES, cover: 'https://example.com/x.jpg' }, { kind: 'ask_lily' }]);
    expect(cards()).toHaveLength(0);
    expect(buttons(last()).map((b) => text(b))).toEqual(['Купить · €69', 'Передать Лиле']);
  });

  it('та же программа в следующем ответе: карточка не повторяется, её кнопки стоят обычным рядом', async () => {
    const first = new Stream();
    const second = new Stream();
    fakeApi({ chat: [first, second] });
    await boot();
    await open();
    await ask('Что нужно для тренировок?');
    first.event({ type: 'done', text: 'Резинка и гантель.', actions: [{ kind: 'buy', price: '€69', ...GLUTES }] });
    first.end();
    await flush();
    await ask('Подойдёт ли новичку?');
    second.event({ type: 'done', text: 'Да.', actions: [{ kind: 'preview', ...GLUTES }, { kind: 'buy', price: '€69', ...GLUTES }] });
    second.end();
    await flush();

    expect($$('.chat-log .chat-card')).toHaveLength(1);
    expect(cards()).toHaveLength(0);
    expect(buttons(last()).map((b) => text(b))).toEqual(['Купить · €69', 'Смотреть превью']);
    expect(buttons(last())[0].getAttribute('data-buy')).toBe('glutes');
    // После перезагрузки страницы картина та же: карточка у первого ответа, у второго кнопки
    fakeApi();
    await boot();
    await open();
    expect($$('.chat-log .chat-card')).toHaveLength(1);
    expect(messages()[1].querySelector('.chat-card')).not.toBeNull();
    expect(cards()).toHaveLength(0);
  });

  it('карточка остаётся после перехода на другую страницу вкладки', async () => {
    await answer([{ kind: 'buy', price: '€69', ...GLUTES }, { kind: 'preview', ...GLUTES }]);
    fakeApi();
    await boot({ path: '/', title: '' });
    await open();
    expect(text(cards()[0].querySelector('.chat-card-meta'))).toBe('8 тренировок, доступ 2 месяца');
    // С другой страницы превью ведёт на страницу программы
    expect(inCard(cards()[0])[1].getAttribute('href')).toBe('/programs/glutes/#preview');
  });
});

describe('вид окна в chat.css', () => {
  const css = read('src/css/chat.css');

  it('окно тёмное, на телефоне во весь экран и держится над клавиатурой', () => {
    expect(css).toMatch(/\.chat-dialog \{[^}]*background: var\(--warm-black\);/);
    expect(css).toMatch(/\.chat-dialog \{[^}]*color: var\(--cream\);/);
    expect(css).toMatch(/@media \(max-width: 599px\) \{\s*\.chat-dialog \{[^}]*inset: auto 0 var\(--chat-bottom, 0px\) 0;[^}]*height: var\(--chat-vh, 100dvh\);/);
  });

  it('поле ввода не меньше 16 px: iPhone не приближает страницу при вводе', () => {
    expect(css).toMatch(/\.chat-input \{[^}]*font: 500 1\.25rem\//);
  });

  it('экран с фото показан только в виде is-hero', () => {
    expect(css).toMatch(/\.chat-dialog:not\(\.is-hero\) \.chat-hero[^{]*\{\s*display: none;/);
  });

  it('значок карточки вопроса стоит справа внизу в кружке с золотым кольцом, сам значок маленький', () => {
    const rule = css.match(/\n\.chat-suggest-go \{[^}]*\}/)?.[0] || '';
    expect(rule).toMatch(/align-self: flex-end;/);
    expect(rule).toMatch(/border: 1px solid rgba\(196, 162, 101, 0\.75\);/);
    expect(rule).toMatch(/border-radius: 50%;/);
    expect(rule).toMatch(/width: 1\.75rem;[^}]*height: 1\.75rem;/);
    expect(css).toMatch(/\n\.chat-suggest-go svg \{[^}]*width: 0\.875rem;[^}]*height: 0\.875rem;/);
  });
});

describe('подключение на страницах', () => {
  const version = (html: string, file: string) => Number(html.match(new RegExp(`${file}\\?v=(\\d+)`))?.[1]);

  it('главная RU и EN: строка под FAQ, chat.css и chat.js той же версии, что на страницах программ', () => {
    for (const page of ['src/index.html', 'src/en/index.html']) {
      const html = read(page);
      expect(html, page).toMatch(/<p class="ask-more reveal">[^<]+<a href="https:\/\/t\.me\/LilyLesik\?text=[^"]+" target="_blank" rel="noopener" data-ask>/);
      expect(version(html, 'chat\\.css'), page).toBe(ASSET_VERSIONS.chatCss);
      expect(version(html, 'chat\\.js'), page).toBe(ASSET_VERSIONS.chatJs);
      // Встроенных обработчиков нет: политика содержимого их не пропустит
      expect(html, page).not.toMatch(/<a[^>]*data-ask[^>]*onclick/);
    }
  });

  // Рецепты с 05.12.2026 рисует сервер (server/pages/recipes.ts) общим шаблоном страниц: chat.css и chat.js там из layout.ts
  it('кабинет и бесплатный урок, RU и EN: подключены chat.css и chat.js тех же версий (кнопка в углу экрана)', () => {
    for (const page of ['src/account/index.html', 'src/en/account/index.html', 'src/free/index.html', 'src/en/free/index.html', 'src/free/glutes/index.html', 'src/en/free/glutes/index.html']) {
      const html = read(page);
      expect(html, page).toMatch(/<link rel="stylesheet" href="\/css\/chat\.css\?v=\d+">/);
      expect(html, page).toMatch(/<script src="\/js\/chat\.js\?v=\d+"><\/script>/);
      expect(version(html, 'chat\\.css'), page).toBe(ASSET_VERSIONS.chatCss);
      expect(version(html, 'chat\\.js'), page).toBe(ASSET_VERSIONS.chatJs);
    }
  });

  it('в кабинете на экране с видео кнопки в углу нет: правило в chat.css', () => {
    expect(read('src/css/chat.css')).toMatch(/body:has\(\.cab-player\) \.chat-launcher\s*\{\s*display: none;/);
  });

  it('тексты окна есть на обоих языках, без длинных тире', () => {
    const dict = SCRIPT.slice(SCRIPT.indexOf('var I18N = {'), SCRIPT.indexOf('var T = I18N[LANG];'));
    const keys = (lang: string) => [...dict.slice(dict.indexOf(`${lang}: {`)).matchAll(/^\s{6}(\w+):/gm)].map((m) => m[1]);
    const ru = keys('ru').slice(0, keys('ru').indexOf('tgTextProgram') + 1);
    const en = keys('en');
    expect(en).toEqual(ru);
    expect(dict).not.toContain('—');
  });
});

// 05.12.2026, «удобно на телефоне»: кнопка чата встаёт в липкую панель, а не висит над контентом
describe('кнопка чата и липкие панели на телефоне', () => {
  it('панели отдают место справа, кнопка 48 px в панели', () => {
    const css = read('src/css/chat.css');
    expect(css).toMatch(/body:has\(\.chat-launcher\) \.sticky-cta,\s*body:has\(\.chat-launcher\) \.prg-sticky \{\s*padding-right: calc\(var\(--container-padding\) \+ 3\.5rem\);/);
    expect(css).toMatch(/body:has\(\.sticky-cta\.visible\) \.chat-launcher,\s*body:has\(\.prg-sticky\.is-shown\) \.chat-launcher \{[^}]*width: 3rem;/);
  });
});
