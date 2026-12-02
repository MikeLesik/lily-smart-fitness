// Окно покупки src/js/buy.js в браузерной среде: путь «карта» (страница Stripe) и кнопки кошельков
// (Apple Pay, Google Pay) прямо в окне. Сервер и Stripe.js подменены. Что сервер делает с ui: 'wallet',
// проверяет tests/wallet.test.ts.
import nodeConsole from 'node:console';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Element as HappyElement } from 'happy-dom';
import { WALLET_API_VERSION } from '../../server/stripe';
import { $, click, doc, FakeServer, flush, read, setup, text, win } from './harness';

setup();

// buy.js следит за страницей (MutationObserver), чтобы у купленных программ вместо «Купить» стояло «Открыть».
// В браузере скрипт живёт одну страницу; здесь страница общая на все тесты, поэтому наблюдателей прошлого теста отключаем.
type ObserverCallback = (...args: unknown[]) => void;
interface PageObserver {
  disconnect(): void;
}
const RealObserver = (win as unknown as { MutationObserver: new (callback: ObserverCallback) => PageObserver }).MutationObserver;
const observers: PageObserver[] = [];
beforeEach(() => {
  vi.stubGlobal(
    'MutationObserver',
    class extends RealObserver {
      constructor(callback: ObserverCallback) {
        super(callback);
        observers.push(this);
      }
    },
  );
});
afterEach(() => {
  observers.splice(0).forEach((o) => o.disconnect());
});

const SCRIPT = read('src/js/buy.js');
const PAGE_URL = 'https://checkout.stripe.com/c/pay/cs_test_page';

const GUEST = { user: null };
const MEMBER = { user: { id: 'u1', email: 'anna@example.com' } };

function catalog(wallet: { key: string } | null) {
  return {
    client: 20,
    wallet,
    categories: [
      { slug: 'glutes', title: { ru: 'Круглые ягодицы', en: 'Round Glutes' }, price: { amount: 6900, currency: 'EUR' }, comingSoon: false },
      { slug: 'postpartum', title: { ru: 'Послеродовое восстановление', en: 'Postpartum Recovery' }, price: { amount: 6900, currency: 'EUR' }, comingSoon: false },
    ],
    bundles: [],
  };
}

const KEY = { key: 'pk_test_51Wallet0000' };

/** Сервер: /api/me, /api/catalog и /api/checkout (кошельку clientSecret, карте адрес страницы Stripe). */
function serverFor(me: unknown, wallet: { key: string } | null = KEY): FakeServer {
  return FakeServer.with(me, catalog(wallet)).on('POST /api/checkout', (body) => {
    const b = body as { scope: string; ui?: string };
    return b.ui === 'wallet' ? { body: { clientSecret: `cs_secret_${b.scope}` } } : { body: { url: PAGE_URL } };
  });
}

const walletRequests = (s: FakeServer) => s.calls.filter((c) => c.path === '/api/checkout' && (c.body as { ui?: string }).ui === 'wallet');
const cardRequests = (s: FakeServer) => s.calls.filter((c) => c.path === '/api/checkout' && !(c.body as { ui?: string }).ui);

interface FakeWallet {
  /** Параметры initCheckoutElementsSdk и createExpressCheckoutElement. */
  init: Record<string, unknown>;
  options: Record<string, unknown>;
  element: { on: ReturnType<typeof vi.fn>; mount: ReturnType<typeof vi.fn>; unmount: ReturnType<typeof vi.fn>; destroy: ReturnType<typeof vi.fn> };
  /** actions.confirm: по умолчанию не завершается, как при удачной оплате (Stripe.js уводит со страницы). */
  confirm: ReturnType<typeof vi.fn>;
  /** Событие кнопок: 'availablepaymentmethodschange', 'confirm', 'loaderror'. */
  emit(event: string, payload?: unknown): void;
  /** Событие change у SDK: Stripe прислал сессию с суммой. */
  total(amount: string): void;
}

/**
 * Подмена Stripe.js (window.Stripe) по документации Stripe: Stripe(key, options).initCheckoutElementsSdk({clientSecret})
 * → sdk.on('change'), sdk.createExpressCheckoutElement(options), sdk.loadActions() → { type: 'success', actions }.
 */
function fakeStripe(opts: { actions?: 'fail' } = {}) {
  const wallets: FakeWallet[] = [];
  const instance = {
    initCheckoutElementsSdk: vi.fn((init: Record<string, unknown>) => {
      const handlers = new Map<string, Array<(payload?: unknown) => void>>();
      const sdkHandlers = new Map<string, Array<(payload?: unknown) => void>>();
      const add = (map: typeof handlers) => (event: string, fn: (payload?: unknown) => void) => {
        map.set(event, [...(map.get(event) ?? []), fn]);
      };
      const wallet: FakeWallet = {
        init,
        options: {},
        element: { on: vi.fn(add(handlers)), mount: vi.fn(), unmount: vi.fn(), destroy: vi.fn() },
        confirm: vi.fn(() => new Promise(() => {})),
        emit: (event, payload) => (handlers.get(event) ?? []).forEach((fn) => fn(payload)),
        total: (amount) => (sdkHandlers.get('change') ?? []).forEach((fn) => fn({ total: { total: { amount } } })),
      };
      wallets.push(wallet);
      return {
        on: add(sdkHandlers),
        createExpressCheckoutElement: (options: Record<string, unknown>) => {
          wallet.options = options;
          return wallet.element;
        },
        loadActions: () =>
          Promise.resolve(opts.actions === 'fail' ? { type: 'error', error: { message: 'no session' } } : { type: 'success', actions: { confirm: wallet.confirm } }),
      };
    }),
  };
  const Stripe = vi.fn((_key: string, _options?: unknown) => instance);
  vi.stubGlobal('Stripe', Stripe);
  return { Stripe, instance, wallets };
}

/** Браузер, который умеет кошельки: Chrome и Edge дают Payment Request API, Safari ещё и ApplePaySession. */
function walletBrowser(): void {
  vi.stubGlobal('PaymentRequest', function PaymentRequest() {});
}

const APPLE = { paymentMethods: { applePay: { available: true }, googlePay: { available: false } } };
const NO_BUTTONS = { paymentMethods: undefined };

/** Страница с кнопками «Купить» двух программ и запущенным buy.js. */
async function page(server: FakeServer, lang: 'ru' | 'en' = 'ru') {
  doc.documentElement.setAttribute('lang', lang);
  doc.body.innerHTML =
    '<a href="/programs/glutes/" id="buy" data-buy="glutes">Купить</a>' +
    '<a href="/programs/postpartum/" id="buy2" data-buy="postpartum">Купить</a>';
  vi.stubGlobal('fetch', server.fetch);
  const assign = vi.spyOn(win.location, 'assign').mockImplementation(() => {});
  const track = vi.fn();
  vi.stubGlobal('track', track);
  new Function(SCRIPT)();
  await flush();
  return { assign, track };
}

const dialog = () => $('.buy-dialog') as (HappyElement & { open: boolean }) | null;
const shown = (selector: string) => {
  const el = $(selector);
  if (!el) throw new Error(`В окне нет ${selector}`);
  return !el.hasAttribute('hidden');
};
const submit = () => $('.buy-submit') as (HappyElement & { disabled: boolean }) | null;
const stripeScripts = () => Array.from(doc.querySelectorAll('script')).filter((s) => (s.getAttribute('src') ?? '').includes('stripe'));

/** Отправка формы окна: кнопка «Перейти к оплате». */
async function pay(): Promise<void> {
  $('.buy-dialog form')?.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  await flush();
}

describe('кошельки выключены или недоступны: всё как раньше', () => {
  it('сервер не отдал ключ: гостья видит прежнее окно с email, Stripe.js не загружается', async () => {
    walletBrowser();
    const server = serverFor(GUEST, null);
    await page(server);
    await click($('#buy'));
    expect(dialog()?.open).toBe(true);
    expect(text($('.buy-title'))).toBe('Оплата: «Круглые ягодицы»');
    expect(shown('[data-buy-email]')).toBe(true);
    expect(shown('[data-buy-wallet]')).toBe(false);
    expect(shown('[data-buy-or]')).toBe(false);
    expect(text(submit())).toBe('Перейти к оплате · €69');
    // Промокоды выключены: в примечании о них ни слова
    expect(text($('.buy-note'))).toBe('Оплата через Stripe: карта, Apple Pay или Google Pay.');
    expect(stripeScripts()).toEqual([]);
    expect(walletRequests(server)).toEqual([]);
    expect(server.calls.some((c) => c.path === '/api/checkout')).toBe(false);
  });

  it('сервер не отдал ключ: вошедшая сразу уходит на страницу Stripe, окно не открывается', async () => {
    walletBrowser();
    const server = serverFor(MEMBER, null);
    const { assign, track } = await page(server);
    await click($('#buy'));
    expect(assign).toHaveBeenCalledWith(PAGE_URL);
    expect(dialog()).toBeNull();
    expect(cardRequests(server)).toHaveLength(1);
    expect(track).toHaveBeenCalledWith('checkout_start', { slug: 'glutes', method: 'card' });
    expect(stripeScripts()).toEqual([]);
  });

  it('браузер не умеет ни Apple Pay, ни Google Pay: ключ есть, но Stripe.js не загружается', async () => {
    const stripe = fakeStripe();
    const server = serverFor(GUEST);
    await page(server);
    await click($('#buy'));
    expect(dialog()?.open).toBe(true);
    expect(shown('[data-buy-wallet]')).toBe(false);
    expect(stripe.Stripe).not.toHaveBeenCalled();
    expect(walletRequests(server)).toEqual([]);
  });

  it('гостья платит картой: email, «Перейти к оплате», переход на страницу Stripe', async () => {
    const server = serverFor(GUEST, null);
    const { assign, track } = await page(server);
    await click($('#buy'));
    ($('#buy-email') as unknown as { value: string }).value = 'anna@example.com';
    await pay();
    expect(cardRequests(server)[0].body).toMatchObject({ scope: 'glutes', email: 'anna@example.com', locale: 'ru' });
    expect(assign).toHaveBeenCalledWith(PAGE_URL);
    expect(track).toHaveBeenCalledWith('checkout_start', { slug: 'glutes', method: 'card' });
  });

  it('второе нажатие «Купить», пока идёт запрос, вторую оплату не начинает', async () => {
    const server = serverFor(MEMBER, null);
    await page(server);
    $('#buy')?.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
    $('#buy')?.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
    await flush();
    expect(cardRequests(server)).toHaveLength(1);
  });
});

describe('гостья и кошелёк', () => {
  it('Stripe.js подгружается только по нажатию «Купить», с js.stripe.com и из того же выпуска, что версия API на сервере', async () => {
    walletBrowser();
    // Файл не загрузится (в тестах сеть закрыта): важно, что тег появился только после нажатия
    const append = vi.spyOn(doc.head, 'appendChild').mockImplementation(((node: unknown) => node) as never);
    const server = serverFor(GUEST);
    await page(server);
    expect(append).not.toHaveBeenCalled();
    await click($('#buy'));
    const tag = append.mock.calls[0][0] as unknown as { src: string; async: boolean };
    const release = /^https:\/\/js\.stripe\.com\/([a-z]+)\/stripe\.js$/.exec(tag.src)?.[1];
    expect(release, `адрес Stripe.js: ${tag.src}`).toBeTruthy();
    expect(WALLET_API_VERSION.endsWith(`.${release}`)).toBe(true);
    expect(SCRIPT).not.toMatch(/<script/i);
  });

  it('окно открывается сразу; когда Stripe показал кнопку, появляются блок кошелька, «или картой» и сумма', async () => {
    walletBrowser();
    const stripe = fakeStripe();
    const server = serverFor(GUEST);
    await page(server);
    await click($('#buy'));

    // Окно уже открыто, под кнопку кошелька держится место, разделителя ещё нет
    expect(dialog()?.open).toBe(true);
    expect(shown('[data-buy-email]')).toBe(true);
    expect(shown('[data-buy-wallet]')).toBe(true);
    expect(shown('[data-buy-or]')).toBe(false);
    expect(shown('[data-buy-wallet-note]')).toBe(false);

    // Сессия для кошелька: без почты (её передаст кошелёк), один раз
    expect(walletRequests(server)).toHaveLength(1);
    expect(walletRequests(server)[0].body).toMatchObject({ scope: 'glutes', ui: 'wallet', locale: 'ru' });
    expect((walletRequests(server)[0].body as { email?: string }).email).toBeUndefined();

    // Stripe.js: публичный ключ из каталога, язык страницы, без панели для тестов
    expect(stripe.Stripe).toHaveBeenCalledWith('pk_test_51Wallet0000', { locale: 'ru', developerTools: { assistant: { enabled: false } } });
    const w = stripe.wallets[0];
    expect(w.init.clientSecret).toBe('cs_secret_glutes');
    expect(w.init.elementsOptions).toEqual({ appearance: { variables: { borderRadius: '2px' } } });
    // Только Apple Pay и Google Pay, кнопка высотой с нашу
    expect(w.options).toEqual({
      buttonHeight: 48,
      buttonType: { applePay: 'buy', googlePay: 'buy' },
      paymentMethods: { link: 'never', amazonPay: 'never', paypal: 'never', klarna: 'never' },
    });
    // Кнопки стоят в окне
    expect(w.element.mount).toHaveBeenCalledTimes(1);
    expect((w.element.mount.mock.calls[0][0] as HappyElement).hasAttribute('data-buy-wallet-slot')).toBe(true);

    w.total('€69.00');
    w.emit('availablepaymentmethodschange', APPLE);
    await flush();
    expect(shown('[data-buy-wallet]')).toBe(true);
    expect(shown('[data-buy-or]')).toBe(true);
    expect(text($('[data-buy-or]'))).toBe('или картой');
    expect(text($('[data-buy-wallet-note]'))).toBe('Доступ откроется на почту из Apple Pay или Google Pay. К оплате €69.00.');
    // Путь «карта» остаётся под разделителем
    expect(shown('[data-buy-email]')).toBe(true);
    expect(text(submit())).toBe('Перейти к оплате · €69');
  });

  it('Stripe ответил, что кнопок нет: блок кошелька исчезает, до конца вкладки больше не спрашиваем', async () => {
    walletBrowser();
    const stripe = fakeStripe();
    const server = serverFor(GUEST);
    await page(server);
    await click($('#buy'));
    stripe.wallets[0].emit('availablepaymentmethodschange', NO_BUTTONS);
    await flush();
    expect(shown('[data-buy-wallet]')).toBe(false);
    expect(shown('[data-buy-or]')).toBe(false);
    expect(shown('[data-buy-email]')).toBe(true);

    await click($('[data-buy-close]'));
    await click($('#buy2'));
    expect(dialog()?.open).toBe(true);
    expect(shown('[data-buy-wallet]')).toBe(false);
    expect(walletRequests(server)).toHaveLength(1);
    expect(stripe.wallets).toHaveLength(1);
  });

  it('оплата кошельком: подтверждение уходит в Stripe, «Перейти к оплате» на это время выключена', async () => {
    walletBrowser();
    const stripe = fakeStripe();
    const server = serverFor(GUEST);
    const { track, assign } = await page(server);
    await click($('#buy'));
    const w = stripe.wallets[0];
    w.emit('availablepaymentmethodschange', APPLE);
    await flush();

    const event = { expressPaymentType: 'apple_pay', paymentFailed: vi.fn() };
    w.emit('confirm', event);
    await flush();
    expect(w.confirm).toHaveBeenCalledTimes(1);
    expect(w.confirm).toHaveBeenCalledWith({ expressCheckoutConfirmEvent: event });
    expect(track).toHaveBeenCalledWith('checkout_start', { slug: 'glutes', method: 'apple_pay' });
    expect(submit()?.disabled).toBe(true);
    expect(event.paymentFailed).not.toHaveBeenCalled();

    // Пока идёт оплата кошельком, вторая оплата не начинается: ни картой, ни повторным подтверждением
    await pay();
    w.emit('confirm', { expressPaymentType: 'apple_pay', paymentFailed: vi.fn() });
    await flush();
    expect(cardRequests(server)).toEqual([]);
    expect(assign).not.toHaveBeenCalled();
    expect(w.confirm).toHaveBeenCalledTimes(1);
  });

  it('оплата кошельком не прошла: строка об ошибке, после неё можно заплатить картой', async () => {
    walletBrowser();
    const stripe = fakeStripe();
    const server = serverFor(GUEST);
    const { assign } = await page(server);
    await click($('#buy'));
    const w = stripe.wallets[0];
    w.confirm.mockResolvedValueOnce({ type: 'error', error: { message: 'Your card was declined.' } });
    w.emit('availablepaymentmethodschange', APPLE);
    w.emit('confirm', { expressPaymentType: 'google_pay', paymentFailed: vi.fn() });
    await flush();
    expect(text($('.buy-error'))).toBe('Оплата не прошла. Попробуй ещё раз или оплати картой.');
    expect(shown('.buy-error')).toBe(true);
    expect(submit()?.disabled).toBe(false);
    expect(shown('[data-buy-wallet]')).toBe(true);

    ($('#buy-email') as unknown as { value: string }).value = 'anna@example.com';
    await pay();
    expect(cardRequests(server)).toHaveLength(1);
    expect(assign).toHaveBeenCalledWith(PAGE_URL);
  });

  it('кошелёк ещё не готов (действия оплаты не загрузились): подтверждение отклоняется', async () => {
    walletBrowser();
    const stripe = fakeStripe({ actions: 'fail' });
    const server = serverFor(GUEST);
    await page(server);
    await click($('#buy'));
    // Stripe не отдал действия оплаты: кошелёк убран со страницы, окно как раньше
    expect(shown('[data-buy-wallet]')).toBe(false);
    expect(stripe.wallets[0].element.destroy).toHaveBeenCalled();
    expect(shown('[data-buy-email]')).toBe(true);
  });

  it('Stripe.js не загрузился: место под кнопку исчезает, окно как раньше', async () => {
    walletBrowser();
    // Файл не приходит и об ошибке не сообщает: ждём свои 8 секунд
    vi.spyOn(doc.head, 'appendChild').mockImplementation(((node: unknown) => node) as never);
    const server = serverFor(GUEST);
    await page(server);
    await click($('#buy'));
    expect(shown('[data-buy-wallet]')).toBe(true);
    await flush(8000);
    expect(shown('[data-buy-wallet]')).toBe(false);
    expect(shown('[data-buy-or]')).toBe(false);
    expect(shown('[data-buy-email]')).toBe(true);
    expect(text(submit())).toBe('Перейти к оплате · €69');
  });

  it('сервер не дал сессию кошелька (лимит, сбой Stripe): окно как раньше, Stripe.js кнопок не рисует', async () => {
    for (const reply of [{ status: 429, body: { error: 'rate_limited' } }, { status: 502, body: { error: 'stripe_error' } }, 'network' as const]) {
      walletBrowser();
      const stripe = fakeStripe();
      const server = FakeServer.with(GUEST, catalog(KEY)).on('POST /api/checkout', reply);
      await page(server);
      await click($('#buy'));
      expect(dialog()?.open).toBe(true);
      expect(shown('[data-buy-wallet]')).toBe(false);
      expect(shown('.buy-error')).toBe(false);
      expect(stripe.instance.initCheckoutElementsSdk).not.toHaveBeenCalled();
      doc.body.innerHTML = '';
    }
  });

  it('Stripe молчит после установки кнопок: через 8 секунд место под кнопку исчезает', async () => {
    walletBrowser();
    const stripe = fakeStripe();
    await page(serverFor(GUEST));
    await click($('#buy'));
    expect(shown('[data-buy-wallet]')).toBe(true);
    await flush(8000);
    expect(shown('[data-buy-wallet]')).toBe(false);
    expect(stripe.wallets[0].element.destroy).toHaveBeenCalled();
  });

  it('повторное открытие той же программы сессию кошелька не дублирует; у другой программы свои кнопки', async () => {
    walletBrowser();
    const stripe = fakeStripe();
    const server = serverFor(GUEST);
    await page(server);
    await click($('#buy'));
    stripe.wallets[0].emit('availablepaymentmethodschange', APPLE);
    await click($('[data-buy-close]'));
    await click($('#buy'));
    expect(walletRequests(server)).toHaveLength(1);
    expect(shown('[data-buy-or]')).toBe(true);
    expect(stripe.wallets[0].element.mount).toHaveBeenCalledTimes(1);

    await click($('[data-buy-close]'));
    await click($('#buy2'));
    expect(text($('.buy-title'))).toBe('Оплата: «Послеродовое восстановление»');
    expect(walletRequests(server).map((c) => (c.body as { scope: string }).scope)).toEqual(['glutes', 'postpartum']);
    // Кнопки первой программы из окна ушли, второй встали; Stripe.js на странице один
    expect(stripe.wallets[0].element.unmount).toHaveBeenCalledTimes(1);
    expect(stripe.wallets[1].element.mount).toHaveBeenCalledTimes(1);
    expect(stripe.Stripe).toHaveBeenCalledTimes(1);
    // У второй программы Stripe ещё не ответил: место есть, разделителя нет
    expect(shown('[data-buy-wallet]')).toBe(true);
    expect(shown('[data-buy-or]')).toBe(false);
  });

  it('через полчаса кошелёк создаётся заново: сессия оплаты Stripe не вечная', async () => {
    walletBrowser();
    const stripe = fakeStripe();
    const server = serverFor(GUEST);
    await page(server);
    await click($('#buy'));
    stripe.wallets[0].emit('availablepaymentmethodschange', APPLE);
    await click($('[data-buy-close]'));
    await flush(31 * 60 * 1000);
    await click($('#buy'));
    expect(walletRequests(server)).toHaveLength(2);
    expect(stripe.wallets[0].element.destroy).toHaveBeenCalled();
    expect(stripe.wallets).toHaveLength(2);
  });

  it('«скоро»: окно с этой строкой, кошелёк не готовится', async () => {
    walletBrowser();
    const stripe = fakeStripe();
    const cat = catalog(KEY);
    cat.categories[0].comingSoon = true;
    const server = FakeServer.with(GUEST, cat);
    await page(server);
    await click($('#buy'));
    expect(text($('.buy-error'))).toBe('Программа скоро появится.');
    expect(shown('[data-buy-wallet]')).toBe(false);
    expect(stripe.Stripe).not.toHaveBeenCalled();
    expect(server.calls.some((c) => c.path === '/api/checkout')).toBe(false);
  });

  it('английская страница: тексты на английском, Stripe.js на английском', async () => {
    walletBrowser();
    const stripe = fakeStripe();
    await page(serverFor(GUEST), 'en');
    await click($('#buy'));
    const w = stripe.wallets[0];
    w.total('€69.00');
    w.emit('availablepaymentmethodschange', { paymentMethods: { googlePay: { available: true } } });
    await flush();
    expect(stripe.Stripe.mock.calls[0][1]).toMatchObject({ locale: 'en' });
    expect(text($('.buy-title'))).toBe('Buy “Round Glutes”');
    expect(text($('[data-buy-or]'))).toBe('or pay by card');
    expect(text($('[data-buy-wallet-note]'))).toBe('Your access is linked to the email from Apple Pay or Google Pay. Total: €69.00.');
    expect(text($('.buy-note'))).toBe('Payment via Stripe: card, Apple Pay or Google Pay.');
  });
});

describe('вошедшая и кошелёк', () => {
  it('кошелёк есть: окно открывается, когда Stripe показал кнопку; в окне кнопки, сумма и «Перейти к оплате» без email', async () => {
    walletBrowser();
    const stripe = fakeStripe();
    const server = serverFor(MEMBER);
    const { assign } = await page(server);
    await click($('#buy'));

    // Пока Stripe не ответил, окна нет: кнопки стоят в невидимом месте, кнопка «Купить» занята
    expect(dialog()?.open ?? false).toBe(false);
    expect($('#buy')?.getAttribute('aria-busy')).toBe('true');
    const w = stripe.wallets[0];
    expect((w.element.mount.mock.calls[0][0] as HappyElement).className).toBe('buy-wallet-probe');
    expect($('.buy-wallet-probe')?.getAttribute('aria-hidden')).toBe('true');
    expect(assign).not.toHaveBeenCalled();

    w.total('€69.00');
    w.emit('availablepaymentmethodschange', APPLE);
    await flush();
    expect(dialog()?.open).toBe(true);
    expect($('#buy')?.hasAttribute('aria-busy')).toBe(false);
    // Кнопки переехали в окно: сняты с невидимого места и поставлены в слот
    expect(w.element.unmount).toHaveBeenCalledTimes(1);
    expect((w.element.mount.mock.calls[1][0] as HappyElement).hasAttribute('data-buy-wallet-slot')).toBe(true);
    expect(shown('[data-buy-wallet]')).toBe(true);
    expect(shown('[data-buy-or]')).toBe(true);
    // Почта у неё своя: поля email и строки про почту кошелька нет
    expect(shown('[data-buy-email]')).toBe(false);
    expect(text($('[data-buy-wallet-note]'))).toBe('К оплате €69.00.');
    expect(cardRequests(server)).toEqual([]);

    await pay();
    expect(cardRequests(server)).toHaveLength(1);
    expect(assign).toHaveBeenCalledWith(PAGE_URL);
  });

  it('кошелька нет: уходит на страницу Stripe без окна, как раньше', async () => {
    walletBrowser();
    const stripe = fakeStripe();
    const server = serverFor(MEMBER);
    const { assign } = await page(server);
    await click($('#buy'));
    stripe.wallets[0].emit('availablepaymentmethodschange', NO_BUTTONS);
    await flush();
    expect(assign).toHaveBeenCalledWith(PAGE_URL);
    expect(dialog()?.open ?? false).toBe(false);
    expect(stripe.wallets[0].element.unmount).toHaveBeenCalled();
  });

  it('Stripe молчит: через 4 секунды уходит на страницу Stripe', async () => {
    walletBrowser();
    fakeStripe();
    const server = serverFor(MEMBER);
    const { assign } = await page(server);
    await click($('#buy'));
    await flush(3900);
    expect(assign).not.toHaveBeenCalled();
    await flush(200);
    expect(assign).toHaveBeenCalledWith(PAGE_URL);
    expect(dialog()?.open ?? false).toBe(false);
  });

  it('Stripe.js не загрузился: уходит на страницу Stripe', async () => {
    walletBrowser();
    // happy-dom файлы не загружает и сообщает об ошибке загрузки: так же ведёт себя браузер без доступа к js.stripe.com.
    // Об этой ошибке он ещё и пишет в консоль: здесь она ожидаема.
    vi.spyOn(nodeConsole, 'error').mockImplementation(() => {});
    const server = serverFor(MEMBER);
    const { assign } = await page(server);
    await click($('#buy'));
    await flush(50);
    expect(assign).toHaveBeenCalledWith(PAGE_URL);
    expect(dialog()?.open ?? false).toBe(false);
  });

  it('сервер ответил «уже куплено» (страница об этом не знала): окно без оплаты, кнопка ведёт в кабинет', async () => {
    walletBrowser();
    const stripe = fakeStripe();
    const server = FakeServer.with(MEMBER, catalog(KEY)).on('POST /api/checkout', { status: 409, body: { error: 'already_owned' } });
    const { assign } = await page(server);
    await click($('#buy'));
    expect(dialog()?.open).toBe(true);
    expect(text($('.buy-title'))).toBe('«Круглые ягодицы»');
    expect(text($('.buy-error'))).toBe('Эта программа уже есть в твоём кабинете.');
    // Платить не за что: вместо «Перейти к оплате · €69» кнопка в кабинет, строки про оплату нет
    expect(text(submit())).toBe('Открыть кабинет');
    expect(submit()?.disabled).toBe(false);
    expect(shown('.buy-note')).toBe(false);
    expect(shown('[data-buy-wallet]')).toBe(false);
    expect(stripe.instance.initCheckoutElementsSdk).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
    await pay();
    expect(assign).toHaveBeenCalledWith('/account/#/c/glutes');
    // Одного ответа сервера хватило: второй раз за тем же отказом не ходим
    expect(server.calls.filter((c) => c.path === '/api/checkout')).toHaveLength(1);
  });

  it('после «уже куплено» окно другой программы снова про оплату', async () => {
    const server = FakeServer.with(MEMBER, catalog(null)).on('POST /api/checkout', (body) =>
      (body as { scope: string }).scope === 'glutes' ? { status: 409, body: { error: 'already_owned' } } : { status: 502, body: { error: 'stripe_error' } },
    );
    await page(server);
    await click($('#buy'));
    expect(text(submit())).toBe('Открыть кабинет');
    await click($('[data-buy-close]'));
    await click($('#buy2'));
    expect(text($('.buy-title'))).toBe('Оплата: «Послеродовое восстановление»');
    expect(text(submit())).toBe('Перейти к оплате · €69');
    expect(shown('.buy-note')).toBe(true);
  });

  it('готовый кошелёк при втором нажатии «Купить» открывает окно сразу', async () => {
    walletBrowser();
    const stripe = fakeStripe();
    const server = serverFor(MEMBER);
    await page(server);
    await click($('#buy'));
    stripe.wallets[0].emit('availablepaymentmethodschange', APPLE);
    await flush();
    await click($('[data-buy-close]'));
    expect(dialog()?.open).toBe(false);
    await click($('#buy'));
    expect(dialog()?.open).toBe(true);
    expect(shown('[data-buy-or]')).toBe(true);
    expect(walletRequests(server)).toHaveLength(1);
  });
});

/** Вошедшая, у которой программа «Круглые ягодицы» уже куплена. */
const OWNER = { user: { id: 'u1', email: 'anna@example.com' }, entitlements: [{ scope: 'glutes', source: 'stripe', expiresAt: null }] };

/** Страница с произвольной разметкой и запущенным buy.js. */
async function pageWith(html: string, server: FakeServer, lang: 'ru' | 'en' = 'ru') {
  doc.documentElement.setAttribute('lang', lang);
  doc.body.innerHTML = html;
  vi.stubGlobal('fetch', server.fetch);
  const assign = vi.spyOn(win.location, 'assign').mockImplementation(() => {});
  new Function(SCRIPT)();
  await flush();
  return { assign };
}

describe('уже куплено: купить заново не предлагаем', () => {
  it('кнопка «Купить» купленной программы становится ссылкой «Открыть» в кабинет, остальные не меняются', async () => {
    const server = serverFor(OWNER);
    await page(server);
    const owned = $('#buy');
    expect(text(owned)).toBe('Открыть');
    expect(owned?.getAttribute('href')).toBe('/account/#/c/glutes');
    expect(owned?.hasAttribute('data-buy')).toBe(false);
    expect(text($('#buy2'))).toBe('Купить');
    expect($('#buy2')?.getAttribute('data-buy')).toBe('postpartum');
    // Ни окна, ни сессий оплаты
    expect(dialog()).toBeNull();
    expect(server.calls.some((c) => c.path === '/api/checkout')).toBe(false);
  });

  it('карточка, нарисованная после загрузки страницы (главная, кабинет), тоже получает «Открыть»', async () => {
    await page(serverFor(OWNER));
    doc.body.insertAdjacentHTML(
      'beforeend',
      '<a id="late" class="btn-primary program-card-buy" href="/programs/glutes/" data-buy="glutes" data-buy-title="Круглые ягодицы"' +
        ' data-analytics="course_buy_click" aria-label="Купить: Круглые ягодицы, €69">Купить</a>',
    );
    await flush(20);
    const late = $('#late');
    expect(text(late)).toBe('Открыть');
    expect(late?.getAttribute('href')).toBe('/account/#/c/glutes');
    expect(late?.getAttribute('aria-label')).toBe('Открыть: Круглые ягодицы');
    // Это уже не нажатие «Купить»: в статистику покупок оно не идёт
    expect(late?.hasAttribute('data-analytics')).toBe(false);
  });

  it('покупку всё же начали (кнопку не успели переделать): сразу программа в кабинете, без окна и без Stripe', async () => {
    walletBrowser();
    const stripe = fakeStripe();
    const server = serverFor(OWNER);
    const { assign } = await page(server);
    (win as unknown as { LilyBuy: { start(scope: string, info?: unknown): void } }).LilyBuy.start('glutes', {});
    await flush();
    expect(assign).toHaveBeenCalledWith('/account/#/c/glutes');
    expect(dialog()?.open ?? false).toBe(false);
    expect(stripe.Stripe).not.toHaveBeenCalled();
    expect(server.calls.some((c) => c.path === '/api/checkout')).toBe(false);
  });

  it('право на все программы: «Открыть» у каждой; английская страница ведёт в английский кабинет', async () => {
    const all = { user: OWNER.user, entitlements: [{ scope: 'all', source: 'admin', expiresAt: null }] };
    await page(serverFor(all), 'en');
    expect(text($('#buy'))).toBe('Open');
    expect($('#buy')?.getAttribute('href')).toBe('/en/account/#/c/glutes');
    expect(text($('#buy2'))).toBe('Open');
    expect($('#buy2')?.getAttribute('href')).toBe('/en/account/#/c/postpartum');
  });

  it('гостья и вошедшая без покупок: кнопки «Купить» на месте', async () => {
    for (const me of [GUEST, MEMBER, { user: MEMBER.user, entitlements: [] }]) {
      await page(serverFor(me));
      expect(text($('#buy'))).toBe('Купить');
      expect($('#buy')?.getAttribute('data-buy')).toBe('glutes');
    }
  });
});

describe('вошедшая: «Войти» ведёт в кабинет', () => {
  const LINKS =
    '<a id="nav" href="/login/" data-nav-login>Войти</a>' +
    '<a id="long" href="/login/" data-nav-login="long">Уже покупала? Войти в кабинет</a>';

  it('вошедшая: «Кабинет» и «Открыть кабинет»', async () => {
    await pageWith(LINKS, serverFor(MEMBER));
    expect(text($('#nav'))).toBe('Кабинет');
    expect($('#nav')?.getAttribute('href')).toBe('/account/');
    expect(text($('#long'))).toBe('Открыть кабинет');
    expect($('#long')?.getAttribute('href')).toBe('/account/');
  });

  it('гостья: ссылки входа не меняются', async () => {
    await pageWith(LINKS, serverFor(GUEST));
    expect(text($('#nav'))).toBe('Войти');
    expect($('#nav')?.getAttribute('href')).toBe('/login/');
    expect(text($('#long'))).toBe('Уже покупала? Войти в кабинет');
  });

  it('на главной RU и EN ссылки входа помечены для buy.js', () => {
    for (const file of ['src/index.html', 'src/en/index.html']) {
      const html = read(file);
      expect(html.match(/data-nav-login(?!=)/g) ?? []).toHaveLength(3);
      expect(html.match(/data-nav-login="long"/g) ?? []).toHaveLength(1);
    }
  });
});

describe('фокус при открытии окна', () => {
  it('гостья: фокус в поле email', async () => {
    await page(serverFor(GUEST, null));
    await click($('#buy'));
    expect(doc.activeElement).toBe($('#buy-email'));
  });

  it('окно без поля email (вошедшая): фокус на заголовке, а не на крестике', async () => {
    await page(FakeServer.with(MEMBER, catalog(null)).on('POST /api/checkout', { status: 502, body: { error: 'stripe_error' } }));
    await click($('#buy'));
    expect(dialog()?.open).toBe(true);
    expect($('.buy-title')?.getAttribute('tabindex')).toBe('-1');
    expect(doc.activeElement).toBe($('.buy-title'));
  });
});
