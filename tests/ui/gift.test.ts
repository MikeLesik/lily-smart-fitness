// Страница «Подарить программу» и сертификат (src/js/gift.js, с 05.12.2026) в браузерной среде:
// разметка та же, что рисует server/pages/gift.ts.
import { describe, expect, it, vi } from 'vitest';
import { renderGiftCertificate, renderGiftPage } from '../../server/pages/gift';
import { setCatalogForTests, type Catalog } from '../../server/catalog';
import fixture from '../fixtures/catalog.json';
import { $, doc, FakeServer, flush, read, setup, text, win } from './harness';

setup();

const SCRIPT = read('src/js/gift.js');

function mount(html: string, lang: 'ru' | 'en', url: string): void {
  doc.documentElement.setAttribute('lang', lang);
  // Теги script страницы happy-dom не грузит: убираем их, скрипт страницы запускаем сами
  doc.body.innerHTML = html
    .slice(html.indexOf('<body'), html.indexOf('</body>'))
    .replace(/^<body[^>]*>/, '')
    .replace(/<script\b[^>]*><\/script>/g, '');
  win.history.replaceState(null, '', url);
}

/** Страница /gift/ (по умолчанию RU) с фикстурой каталога и запуск скрипта. */
async function giftPage(server: FakeServer, opts: { lang?: 'ru' | 'en'; url?: string; program?: string } = {}) {
  const lang = opts.lang ?? 'ru';
  setCatalogForTests(fixture as unknown as Catalog);
  mount(renderGiftPage(lang, opts.program ?? null), lang, opts.url ?? (lang === 'en' ? '/en/gift/' : '/gift/'));
  vi.stubGlobal('fetch', server.fetch);
  const assign = vi.spyOn(win.location, 'assign').mockImplementation(() => {});
  const track = vi.fn();
  (win as unknown as { track: unknown }).track = track;
  new Function(SCRIPT)();
  await flush();
  return { assign, track };
}

function setValue(selector: string, value: string): void {
  ($(selector) as unknown as { value: string }).value = value;
}

function submit(selector: string): void {
  $(selector)!.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
}

describe('подарить программу', () => {
  it('выбранная программа в адресе и цена на кнопке; другая программа меняет цену', async () => {
    await giftPage(new FakeServer(), { program: 'postpartum' });
    expect(($('input[name="scope"]:checked') as unknown as { value: string }).value).toBe('postpartum');
    expect(text($('[data-gift-pay]'))).toContain('59');
    const other = $('input[name="scope"][value="zaryadka"]') as unknown as { checked: boolean };
    other.checked = true;
    ($('input[name="scope"][value="zaryadka"]') as unknown as { dispatchEvent(e: unknown): void }).dispatchEvent(
      new win.Event('change', { bubbles: true }),
    );
    expect(text($('[data-gift-pay]'))).toContain('25');
  });

  it('почта с опечаткой: строка ошибки, запроса нет', async () => {
    const s = new FakeServer();
    await giftPage(s);
    setValue('[data-gift-form] input[type="email"]', 'anna@');
    submit('[data-gift-form]');
    await flush();
    expect(text($('[data-gift-error]'))).toBe('Проверь email: кажется, в нём опечатка.');
    expect(s.count('POST /api/checkout')).toBe(0);
  });

  it('оплата: gift=true, язык и метки уходят на сервер, дальше страница Stripe', async () => {
    const s = new FakeServer().on('POST /api/checkout', { body: { url: 'https://checkout.stripe.com/c/pay/cs_gift' } });
    const { assign, track } = await giftPage(s, { program: 'postpartum' });
    setValue('[data-gift-form] input[type="email"]', ' giver@example.com ');
    submit('[data-gift-form]');
    await flush();
    expect(s.calls.find((c) => c.path === '/api/checkout')?.body).toEqual({
      scope: 'postpartum',
      email: 'giver@example.com',
      gift: true,
      locale: 'ru',
      utm: {},
    });
    expect(track).toHaveBeenCalledWith('checkout_start', { slug: 'postpartum', kind: 'gift' });
    expect(assign).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/cs_gift');
  });

  it('вернулась со страницы Stripe кнопкой «Назад»: кнопка снова рабочая', async () => {
    const s = new FakeServer().on('POST /api/checkout', { body: { url: 'https://checkout.stripe.com/c/pay/cs_gift' } });
    await giftPage(s, { program: 'postpartum' });
    setValue('[data-gift-form] input[type="email"]', 'giver@example.com');
    submit('[data-gift-form]');
    await flush();
    const pay = $('[data-gift-pay]') as unknown as { disabled: boolean };
    expect(pay.disabled).toBe(true);
    const back = new win.Event('pageshow') as unknown as { persisted: boolean };
    back.persisted = true;
    win.dispatchEvent(back as unknown as Parameters<typeof win.dispatchEvent>[0]);
    expect(pay.disabled).toBe(false);
    expect(text($('[data-gift-pay]'))).toContain('59');
    submit('[data-gift-form]');
    await flush();
    expect(s.count('POST /api/checkout')).toBe(2);
  });

  it('вошедшей почта подставляется из кабинета', async () => {
    const s = new FakeServer().on('GET /api/me', { body: { user: { email: 'me@example.com' } } });
    await giftPage(s);
    expect(($('[data-gift-form] input[type="email"]') as unknown as { value: string }).value).toBe('me@example.com');
  });
});

describe('получила подарок: код', () => {
  it('не вошла: название и срок, «Войти и активировать» запоминает код во вкладке', async () => {
    const s = new FakeServer().on('POST /api/gift/redeem', {
      status: 401,
      body: { error: 'login_required', gift: { scope: 'postpartum', title: { ru: 'Восстановление', en: 'Recovery' }, term: { days: 30 } } },
    });
    await giftPage(s);
    setValue('#gift-code', 'lily-abcd-efgh');
    submit('[data-gift-redeem]');
    await flush();
    expect(text($('[data-gift-result] p'))).toBe(
      'Подарок: «Восстановление», доступ 30 дней с активации. Войди по своей почте, чтобы программа осталась в твоём кабинете.',
    );
    const login = $('[data-gift-result] a')!;
    expect(text(login)).toBe('Войти и активировать');
    expect(login.getAttribute('href')).toBe('/login/?next=' + encodeURIComponent('/gift/?redeem=1#redeem'));
    login.dispatchEvent(new win.Event('click', { bubbles: true, cancelable: true }));
    expect(win.sessionStorage.getItem('lily_gift_code')).toBe('lily-abcd-efgh');
  });

  it('вернулась после входа: код из вкладки активируется сам, форма прячется', async () => {
    win.sessionStorage.setItem('lily_gift_code', 'LILY-ABCD-EFGH');
    const s = new FakeServer().on('POST /api/gift/redeem', {
      body: { ok: true, scope: 'postpartum', title: { ru: 'Восстановление', en: 'Recovery' }, expiresAt: Date.UTC(2027, 1, 3, 12) / 1000 },
    });
    await giftPage(s, { url: '/gift/?redeem=1#redeem' });
    expect(s.calls.find((c) => c.path === '/api/gift/redeem')?.body).toEqual({ code: 'LILY-ABCD-EFGH' });
    expect(text($('[data-gift-result] p'))).toBe('Готово! Программа «Восстановление» в твоём кабинете, доступ до 3 февраля 2027.');
    expect($('[data-gift-result] a')!.getAttribute('href')).toBe('/account/#/c/postpartum');
    expect($('[data-gift-redeem]')!.classList.contains('is-done')).toBe(true);
    expect(win.sessionStorage.getItem('lily_gift_code')).toBeNull();
  });

  it('ссылка из сертификата подставляет код', async () => {
    await giftPage(new FakeServer(), { url: '/gift/#LILY-ABCD-EFGH' });
    expect(($('#gift-code') as unknown as { value: string }).value).toBe('LILY-ABCD-EFGH');
    expect(win.location.hash).toBe('#redeem');
  });

  it('испорченный адрес после # не ломает страницу: код из вкладки всё равно активируется', async () => {
    win.sessionStorage.setItem('lily_gift_code', 'LILY-ABCD-EFGH');
    const s = new FakeServer().on('POST /api/gift/redeem', { body: { ok: true, scope: 'postpartum', title: { ru: 'Восстановление' }, expiresAt: null } });
    await giftPage(s, { url: '/gift/?redeem=1#LILY%E0%A4' });
    expect(s.count('POST /api/gift/redeem')).toBe(1);
  });

  it('программа уже есть: код не потрачен; неизвестный код помечает поле', async () => {
    let answer: { status: number; body: unknown } = {
      status: 409,
      body: { error: 'already_owned', gift: { scope: 'postpartum', title: { ru: 'Восстановление' }, term: null } },
    };
    const s = new FakeServer().on('POST /api/gift/redeem', () => answer);
    await giftPage(s);
    setValue('#gift-code', 'LILY-ABCD-EFGH');
    submit('[data-gift-redeem]');
    await flush();
    expect(text($('[data-gift-result] p'))).toBe('У тебя уже есть доступ к программе «Восстановление». Код не потрачен: его можно подарить другой.');

    answer = { status: 404, body: { error: 'invalid_code' } };
    submit('[data-gift-redeem]');
    await flush();
    expect(text($('[data-gift-result] p'))).toBe('Такого кода нет. Проверь буквы и цифры: в коде нет нуля и буквы О.');
    expect($('#gift-code')!.getAttribute('aria-invalid')).toBe('true');
  });
});

describe('сертификат', () => {
  const gift = {
    id: 'g1',
    code: 'LILY-ABCD-EFGH',
    token: 'tok_0123456789abcdefghij',
    scope: 'postpartum',
    order_id: 'o1',
    locale: 'ru',
    status: 'active' as const,
    valid_until: Date.UTC(2027, 11, 5) / 1000,
    redeemed_by: null,
    redeemed_at: null,
    created_at: Date.UTC(2026, 11, 5) / 1000,
    order_status: 'paid',
  };

  it('«Сохранить или распечатать» открывает печать; «Переслать» без меню «Поделиться» копирует текст со ссылкой на код', async () => {
    setCatalogForTests(fixture as unknown as Catalog);
    mount(renderGiftCertificate(gift, 'ru', { paid: true, now: Date.UTC(2026, 11, 5) / 1000 }), 'ru', '/gift/certificate/?t=' + gift.token);
    const print = vi.fn();
    vi.stubGlobal('print', print);
    (win as unknown as { print: unknown }).print = print;
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', Object.create(win.navigator, { share: { value: undefined }, clipboard: { value: { writeText } } }));
    new Function(SCRIPT)();
    await flush();

    expect(text($('.gift-cert'))).toContain('LILY-ABCD-EFGH');
    $('[data-gift-print]')!.dispatchEvent(new win.Event('click', { bubbles: true }));
    expect(print).toHaveBeenCalled();

    $('[data-gift-share]')!.dispatchEvent(new win.Event('click', { bubbles: true }));
    await flush();
    const shared = (writeText.mock.calls[0] as unknown as [string])[0];
    expect(shared).toContain('https://lily.coach/gift/#LILY-ABCD-EFGH');
    expect(text($('[data-gift-share-msg]'))).toBe('Текст скопирован: вставь его в сообщение.');
  });
});
