// Окно покупки src/js/buy.js в браузерной среде: что покупаем (обложка, состав, цена), оплата картой
// (страница Stripe) и кнопки кошельков (Apple Pay, Google Pay) прямо в окне. Сервер и Stripe.js подменены. Что сервер делает с ui: 'wallet',
// проверяет tests/wallet.test.ts.
import nodeConsole from 'node:console';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Element as HappyElement } from 'happy-dom';
import { WALLET_API_VERSION } from '../../server/stripe';
import { renderProgramPage } from '../../server/pages/program';
import { setCatalogForTests, type Catalog } from '../../server/catalog';
import fixture from '../fixtures/catalog.json';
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
/** Вошедшая, у которой программа «Круглые ягодицы» уже куплена. */
const OWNER = { user: { id: 'u1', email: 'anna@example.com' }, entitlements: [{ scope: 'glutes', source: 'stripe', expiresAt: null }] };

function catalog(wallet: { key: string } | null) {
  return {
    client: 20,
    wallet,
    categories: [
      {
        slug: 'glutes',
        title: { ru: 'Круглые ягодицы', en: 'Round Glutes' },
        price: { amount: 6900, currency: 'EUR' },
        comingSoon: false,
        cover: '/assets/images/programs/glutes.jpg',
        accessUntil: '2027-01-31',
        // 8 тренировок; вступление, разминка и превью в счёт не идут
        videos: [
          { id: 'glutes-breathing', intro: true },
          { id: 'glutes-warmup', warmup: true },
          { id: 'glutes-01-preview', preview: true },
          ...Array.from({ length: 8 }, (_, i) => ({ id: `glutes-0${i + 1}` })),
        ],
      },
      {
        slug: 'postpartum',
        title: { ru: 'Послеродовое восстановление', en: 'Postpartum Recovery' },
        price: { amount: 6900, currency: 'EUR' },
        comingSoon: false,
        accessDays: 30,
        videos: Array.from({ length: 7 }, (_, i) => ({ id: `postpartum-0${i + 1}` })),
      },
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
  /** Событие change у SDK: Stripe прислал сессию с суммой (в минимальных единицах валюты). */
  total(minor: number, currency: string): void;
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
        total: (minor, currency) =>
          (sdkHandlers.get('change') ?? []).forEach((fn) => fn({ currency, total: { total: { amount: String(minor / 100), minorUnitsAmount: minor } } })),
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

/** Режим экономии трафика (Save-Data): заранее кошелёк не готовится, только по нажатию «Купить». */
function dataSaver(): void {
  vi.stubGlobal('navigator', Object.assign(Object.create(win.navigator), { connection: { saveData: true } }));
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

const metaLines = () => Array.from(doc.querySelectorAll('[data-buy-meta] span')).map((s) => s.textContent);
const loadingNow = () => $('[data-buy-actions]')?.hasAttribute('data-loading') ?? false;
const secondary = () => submit()?.classList.contains('is-secondary') ?? false;
const email = () => $('#buy-email') as unknown as { value: string };

describe('окно покупки: что покупаем', () => {
  it('открывается сразу по нажатию, до ответов сервера: название с кнопки, на месте кнопок заглушка', async () => {
    const server = serverFor(GUEST, null).on('GET /api/catalog', 'hang');
    doc.documentElement.setAttribute('lang', 'ru');
    doc.body.innerHTML = '<a href="#buy" id="buy" data-buy="glutes" data-buy-title="Круглые ягодицы" data-buy-price="€69">Купить · €69</a>';
    vi.stubGlobal('fetch', server.fetch);
    vi.spyOn(win.location, 'assign').mockImplementation(() => {});
    new Function(SCRIPT)();
    await flush();
    await click($('#buy'));
    expect(dialog()?.open).toBe(true);
    expect(text($('.buy-title'))).toBe('Круглые ягодицы');
    expect(text($('[data-buy-sum]'))).toBe('€69');
    expect(loadingNow()).toBe(true);
    // Заглушка вместо кнопок: платить ещё нечем
    expect((submit() as unknown as { style: { display: string } }).style.display).toBe('none');
    expect($('#buy')?.getAttribute('aria-busy')).toBe('true');
    // Каталог так и не пришёл (8 секунд): окно всё равно рабочее, с оплатой картой
    await flush(8000);
    expect(loadingNow()).toBe(false);
    expect($('#buy')?.hasAttribute('aria-busy')).toBe(false);
    expect(text(submit())).toBe('Перейти к оплате');
    expect(shown('[data-buy-email]')).toBe(true);
  });

  it('программа из каталога: обложка, название, состав и срок отдельными строками, «К оплате» с ценой', async () => {
    await page(serverFor(GUEST, null));
    await click($('#buy'));
    expect(loadingNow()).toBe(false);
    expect(text($('.buy-title'))).toBe('Круглые ягодицы');
    // Тренировки без превью, разминки и вступления; срок с заглавной буквы на своей строке
    expect(metaLines()).toEqual(['8 тренировок', 'Доступ до 31 января']);
    expect(text($('[data-buy-total] [data-buy-label]'))).toBe('К оплате');
    expect(text($('[data-buy-sum]'))).toBe('€69');
    // «Доступ 2 месяца» и сумма без этих слов читались как подписка (пятый прогон ролей, 26.12.2026)
    expect(text($('[data-buy-once]'))).toBe('Одна оплата, без подписки');
    expect($('[data-buy-cover] img')?.getAttribute('src')).toBe('/assets/images/programs/glutes.jpg');
    expect($('[data-buy-cover] img')?.getAttribute('alt')).toBe('');
  });

  it('срок в днях и программа без обложки', async () => {
    await page(serverFor(GUEST, null));
    await click($('#buy2'));
    expect(text($('.buy-title'))).toBe('Послеродовое восстановление');
    expect(metaLines()).toEqual(['7 тренировок', 'Доступ 30 дней']);
    expect(shown('[data-buy-cover]')).toBe(false);
  });

  it('английская страница', async () => {
    await page(serverFor(GUEST, null), 'en');
    await click($('#buy'));
    expect(text($('.buy-title'))).toBe('Round Glutes');
    expect(metaLines()).toEqual(['8 workouts', 'Access until 31 January']);
    expect(text($('[data-buy-total] [data-buy-label]'))).toBe('Total');
    expect(text($('[data-buy-once]'))).toBe('One payment, no subscription');
    expect(text(submit())).toBe('Continue to payment');
    expect(text($('#buy-email-hint'))).toBe('Your access is linked to this email. We will send a sign-in link there.');
  });

  it('«скоро»: строка об этом, ни цены к оплате, ни кнопки, ни Stripe', async () => {
    walletBrowser();
    const stripe = fakeStripe();
    const cat = catalog(KEY);
    cat.categories[0].comingSoon = true;
    const server = FakeServer.with(GUEST, cat);
    await page(server);
    await click($('#buy'));
    expect(text($('.buy-error'))).toBe('Программа скоро появится.');
    expect(shown('[data-buy-total]')).toBe(false);
    expect(shown('[data-buy-wallet]')).toBe(false);
    expect(shown('[data-buy-email]')).toBe(false);
    expect(shown('.buy-note')).toBe(false);
    expect((submit() as unknown as { style: { display: string } }).style.display).toBe('none');
    expect(stripe.Stripe).not.toHaveBeenCalled();
    expect(server.calls.some((c) => c.path === '/api/checkout')).toBe(false);
  });
});

describe('оплата картой: кошельков нет', () => {
  it('гостья: поле email с пояснением и одна главная кнопка; Stripe.js не загружается', async () => {
    walletBrowser();
    const server = serverFor(GUEST, null);
    await page(server);
    await click($('#buy'));
    expect(shown('[data-buy-email]')).toBe(true);
    expect(text($('#buy-email-hint'))).toBe('На эту почту откроется доступ и придёт письмо со входом в кабинет.');
    expect(shown('[data-buy-wallet]')).toBe(false);
    expect(text(submit())).toBe('Перейти к оплате');
    expect(secondary()).toBe(false);
    // Про доступ сказано под полем: второй подписи нет
    expect(shown('.buy-note')).toBe(false);
    expect(stripeScripts()).toEqual([]);
    expect(server.calls.some((c) => c.path === '/api/checkout')).toBe(false);
  });

  it('гостья платит: email уходит на сервер, переход на страницу Stripe', async () => {
    const server = serverFor(GUEST, null);
    const { assign, track } = await page(server);
    await click($('#buy'));
    email().value = 'anna@example.com';
    await pay();
    expect(cardRequests(server)[0].body).toMatchObject({ scope: 'glutes', email: 'anna@example.com', locale: 'ru' });
    expect(assign).toHaveBeenCalledWith(PAGE_URL);
    // Сначала «Нажали Купить» (открылось окно), потом «Начали оплату»
    expect(track.mock.calls.map((c) => c[0])).toEqual(['buy_open', 'checkout_start']);
    expect(track).toHaveBeenCalledWith('buy_open', { slug: 'glutes' });
    expect(track).toHaveBeenCalledWith('checkout_start', { slug: 'glutes', method: 'card' });
  });

  it('гостья с опечаткой в email: строка об ошибке, на сервер не идём', async () => {
    const server = serverFor(GUEST, null);
    await page(server);
    await click($('#buy'));
    email().value = 'anna@';
    await pay();
    expect(text($('.buy-error'))).toBe('Проверь email: кажется, в нём опечатка.');
    expect(cardRequests(server)).toEqual([]);
    expect(shown('[data-buy-email]')).toBe(true);
  });

  it('гостья нажала оплату с пустым полем: просим ввести email, об опечатке не говорим', async () => {
    const server = serverFor(GUEST, null);
    await page(server);
    await click($('#buy'));
    await pay();
    expect(text($('.buy-error'))).toBe('Введи email: на него придёт доступ.');
    expect(cardRequests(server)).toEqual([]);
  });

  it('под кнопками сказано, кто принимает оплату, и есть выход «Вопрос перед оплатой»', async () => {
    const server = serverFor(GUEST, null);
    await page(server);
    await click($('#buy'));
    expect(text($('.buy-secure'))).toBe('Оплату принимает Stripe: карта, Apple Pay, Google Pay. Вопрос перед оплатой');
    const ask = $('.buy-secure a');
    expect(ask?.hasAttribute('data-ask')).toBe(true);
    // Без скрипта чата это обычная ссылка на Telegram Лили
    expect(ask?.getAttribute('href')).toMatch(/^https:\/\/t\.me\/LilyLesik/);
    expect(ask?.getAttribute('data-ask-title')).toBe('Круглые ягодицы');
  });

  it('«Вопрос перед оплатой» закрывает окно покупки: чат открывается поверх страницы, а не поверх окна', async () => {
    const server = serverFor(GUEST, null);
    await page(server);
    await click($('#buy'));
    expect(dialog()?.open).toBe(true);
    await click($('.buy-secure a'));
    expect(dialog()?.open).toBe(false);
  });

  it('английская страница: строка об оплате и вопрос по-английски', async () => {
    const server = serverFor(GUEST, null);
    await page(server, 'en');
    await click($('#buy'));
    expect(text($('.buy-secure'))).toBe('Payment is handled by Stripe: card, Apple Pay, Google Pay. Ask before you pay');
  });

  it('вошедшая: окно без email, оплата по кнопке (сама страница Stripe не открывается)', async () => {
    walletBrowser();
    const server = serverFor(MEMBER, null);
    const { assign, track } = await page(server);
    await click($('#buy'));
    expect(dialog()?.open).toBe(true);
    expect(shown('[data-buy-email]')).toBe(false);
    expect(text(submit())).toBe('Перейти к оплате');
    expect(secondary()).toBe(false);
    expect(text($('.buy-note'))).toBe('Доступ откроется сразу после оплаты.');
    expect(shown('.buy-note')).toBe(true);
    expect(assign).not.toHaveBeenCalled();
    expect(cardRequests(server)).toEqual([]);
    await pay();
    expect(cardRequests(server)).toHaveLength(1);
    expect((cardRequests(server)[0].body as { email?: string }).email).toBeUndefined();
    expect(assign).toHaveBeenCalledWith(PAGE_URL);
    expect(track).toHaveBeenCalledWith('checkout_start', { slug: 'glutes', method: 'card' });
    expect(stripeScripts()).toEqual([]);
  });

  it('второе нажатие, пока идёт запрос, вторую оплату не начинает', async () => {
    const server = serverFor(MEMBER, null);
    await page(server);
    await click($('#buy'));
    const form = $('.buy-dialog form');
    form?.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    expect(text(submit())).toBe('Открываем оплату…');
    expect(submit()?.disabled).toBe(true);
    form?.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    await flush();
    expect(cardRequests(server)).toHaveLength(1);
  });

  it('сервер не открыл оплату: строка об ошибке, кнопка снова рабочая', async () => {
    const server = FakeServer.with(MEMBER, catalog(null)).on('POST /api/checkout', { status: 502, body: { error: 'stripe_error' } });
    const { assign } = await page(server);
    await click($('#buy'));
    await pay();
    expect(text($('.buy-error'))).toBe('Не получилось открыть оплату. Попробуй ещё раз через минуту.');
    expect(submit()?.disabled).toBe(false);
    expect(text(submit())).toBe('Перейти к оплате');
    expect(assign).not.toHaveBeenCalled();
  });

  it('браузер не умеет ни Apple Pay, ни Google Pay: ключ есть, но Stripe.js не загружается', async () => {
    const stripe = fakeStripe();
    const server = serverFor(GUEST);
    await page(server);
    await click($('#buy'));
    expect(dialog()?.open).toBe(true);
    expect(shown('[data-buy-wallet]')).toBe(false);
    expect(shown('[data-buy-email]')).toBe(true);
    expect(stripe.Stripe).not.toHaveBeenCalled();
    expect(walletRequests(server)).toEqual([]);
  });
});

describe('кошелёк: Apple Pay и Google Pay в окне', () => {
  it('Stripe.js берётся с js.stripe.com, из того же выпуска, что версия API на сервере; в режиме экономии трафика только по нажатию', async () => {
    walletBrowser();
    dataSaver();
    // Файл не загрузится (в тестах сеть закрыта): важно, что тег появился только после нажатия
    const append = vi.spyOn(doc.head, 'appendChild').mockImplementation(((node: unknown) => node) as never);
    const server = serverFor(GUEST);
    await page(server);
    expect(append).not.toHaveBeenCalled();
    expect(walletRequests(server)).toEqual([]);
    await click($('#buy'));
    expect(walletRequests(server)).toHaveLength(1);
    const tag = append.mock.calls[0][0] as unknown as { src: string; async: boolean };
    const release = /^https:\/\/js\.stripe\.com\/([a-z]+)\/stripe\.js$/.exec(tag.src)?.[1];
    expect(release, `адрес Stripe.js: ${tag.src}`).toBeTruthy();
    expect(WALLET_API_VERSION.endsWith(`.${release}`)).toBe(true);
    expect(SCRIPT).not.toMatch(/<script/i);
  });

  it('гостья: под кнопку кошелька держится место, оплата картой стоит второй кнопкой, поля email нет', async () => {
    walletBrowser();
    const stripe = fakeStripe();
    const server = serverFor(GUEST);
    await page(server);
    await click($('#buy'));

    expect(dialog()?.open).toBe(true);
    expect(shown('[data-buy-wallet]')).toBe(true);
    expect($('[data-buy-wallet]')?.hasAttribute('data-ready')).toBe(false);
    expect(shown('[data-buy-email]')).toBe(false);
    expect(text(submit())).toBe('Оплатить картой');
    expect(secondary()).toBe(true);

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
    // Кнопка стоит в окне
    expect(w.element.mount).toHaveBeenCalledTimes(1);
    expect((w.element.mount.mock.calls[0][0] as HappyElement).hasAttribute('data-buy-wallet-slot')).toBe(true);

    w.emit('availablepaymentmethodschange', APPLE);
    await flush();
    expect($('[data-buy-wallet]')?.hasAttribute('data-ready')).toBe(true);
    // Гостья платит без ввода email: говорим, на какую почту придёт доступ
    expect(text($('.buy-note'))).toBe('Доступ откроется сразу после оплаты, на почту из Apple Pay.');
    expect(shown('.buy-note')).toBe(true);
    expect(shown('[data-buy-email]')).toBe(false);
    expect(text(submit())).toBe('Оплатить картой');
    expect(secondary()).toBe(true);
  });

  it('подпись называет тот кошелёк, который показал Stripe', async () => {
    const cases: Array<[unknown, string]> = [
      [{ paymentMethods: { googlePay: { available: true } } }, 'Доступ откроется сразу после оплаты, на почту из Google Pay.'],
      [{ paymentMethods: { applePay: true, googlePay: true } }, 'Доступ откроется сразу после оплаты, на почту из Apple Pay или Google Pay.'],
    ];
    for (const [methods, note] of cases) {
      walletBrowser();
      const stripe = fakeStripe();
      await page(serverFor(GUEST));
      await click($('#buy'));
      stripe.wallets[0].emit('availablepaymentmethodschange', methods);
      await flush();
      expect(text($('.buy-note'))).toBe(note);
      doc.body.innerHTML = '';
    }
  });

  it('гостья выбрала карту: «Оплатить картой» открывает поле email, оплата по следующему нажатию', async () => {
    walletBrowser();
    const stripe = fakeStripe();
    const server = serverFor(GUEST);
    const { assign } = await page(server);
    await click($('#buy'));
    stripe.wallets[0].emit('availablepaymentmethodschange', APPLE);
    await flush();

    await pay();
    expect(cardRequests(server)).toEqual([]);
    expect(shown('[data-buy-email]')).toBe(true);
    expect(doc.activeElement).toBe($('#buy-email'));
    expect(text(submit())).toBe('Перейти к оплате');
    expect(secondary()).toBe(false);
    expect(shown('.buy-note')).toBe(false);
    // Кнопка кошелька остаётся сверху
    expect(shown('[data-buy-wallet]')).toBe(true);

    email().value = 'anna@example.com';
    await pay();
    expect(cardRequests(server)[0].body).toMatchObject({ scope: 'glutes', email: 'anna@example.com' });
    expect(assign).toHaveBeenCalledWith(PAGE_URL);
  });

  it('вошедшая: окно сразу, без ожидания Stripe; email не нужен, картой по второй кнопке', async () => {
    walletBrowser();
    const stripe = fakeStripe();
    const server = serverFor(MEMBER);
    const { assign } = await page(server);
    await click($('#buy'));
    expect(dialog()?.open).toBe(true);
    expect($('#buy')?.hasAttribute('aria-busy')).toBe(false);
    expect(shown('[data-buy-wallet]')).toBe(true);
    expect(shown('[data-buy-email]')).toBe(false);
    expect(text(submit())).toBe('Оплатить картой');
    expect(assign).not.toHaveBeenCalled();

    stripe.wallets[0].emit('availablepaymentmethodschange', APPLE);
    await flush();
    // Почта у неё своя: про почту кошелька ни слова
    expect(text($('.buy-note'))).toBe('Доступ откроется сразу после оплаты.');
    expect(secondary()).toBe(true);
    expect(cardRequests(server)).toEqual([]);

    await pay();
    expect(shown('[data-buy-email]')).toBe(false);
    expect(cardRequests(server)).toHaveLength(1);
    expect(assign).toHaveBeenCalledWith(PAGE_URL);
  });

  it('сумма к оплате берётся из сессии Stripe, когда он её прислал', async () => {
    walletBrowser();
    const stripe = fakeStripe();
    await page(serverFor(MEMBER));
    await click($('#buy'));
    expect(text($('[data-buy-sum]'))).toBe('€69');
    stripe.wallets[0].total(5900, 'eur');
    await flush();
    expect(text($('[data-buy-sum]'))).toBe('€59');
  });

  it('Stripe ответил, что кнопок нет: остаётся оплата картой, до конца вкладки больше не спрашиваем', async () => {
    walletBrowser();
    const stripe = fakeStripe();
    const server = serverFor(GUEST);
    await page(server);
    await click($('#buy'));
    stripe.wallets[0].emit('availablepaymentmethodschange', NO_BUTTONS);
    await flush();
    expect(shown('[data-buy-wallet]')).toBe(false);
    expect(shown('[data-buy-email]')).toBe(true);
    expect(text(submit())).toBe('Перейти к оплате');
    expect(secondary()).toBe(false);

    await click($('[data-buy-close]'));
    await click($('#buy2'));
    expect(dialog()?.open).toBe(true);
    expect(shown('[data-buy-wallet]')).toBe(false);
    expect(walletRequests(server)).toHaveLength(1);
    expect(stripe.wallets).toHaveLength(1);
  });

  it('вошедшая без кошелька: кнопка оплаты картой становится главной, сама страница Stripe не открывается', async () => {
    walletBrowser();
    const stripe = fakeStripe();
    const server = serverFor(MEMBER);
    const { assign } = await page(server);
    await click($('#buy'));
    stripe.wallets[0].emit('availablepaymentmethodschange', NO_BUTTONS);
    await flush();
    expect(shown('[data-buy-wallet]')).toBe(false);
    expect(text(submit())).toBe('Перейти к оплате');
    expect(secondary()).toBe(false);
    expect(assign).not.toHaveBeenCalled();
  });

  it('оплата кошельком: подтверждение уходит в Stripe, оплата картой на это время выключена', async () => {
    walletBrowser();
    const stripe = fakeStripe();
    const server = serverFor(MEMBER);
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
    const server = serverFor(MEMBER);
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

    await pay();
    expect(cardRequests(server)).toHaveLength(1);
    expect(assign).toHaveBeenCalledWith(PAGE_URL);
  });

  it('Stripe не отдал действия оплаты: кошелёк убран, остаётся оплата картой', async () => {
    walletBrowser();
    const stripe = fakeStripe({ actions: 'fail' });
    await page(serverFor(GUEST));
    await click($('#buy'));
    expect(shown('[data-buy-wallet]')).toBe(false);
    expect(stripe.wallets[0].element.destroy).toHaveBeenCalled();
    expect(shown('[data-buy-email]')).toBe(true);
    expect(text(submit())).toBe('Перейти к оплате');
  });

  it('Stripe.js не загрузился: через 8 секунд место под кнопку исчезает, остаётся оплата картой', async () => {
    walletBrowser();
    // Файл не приходит и об ошибке не сообщает: ждём свои 8 секунд
    vi.spyOn(doc.head, 'appendChild').mockImplementation(((node: unknown) => node) as never);
    await page(serverFor(GUEST));
    await click($('#buy'));
    expect(shown('[data-buy-wallet]')).toBe(true);
    await flush(8000);
    expect(shown('[data-buy-wallet]')).toBe(false);
    expect(shown('[data-buy-email]')).toBe(true);
    expect(text(submit())).toBe('Перейти к оплате');
    expect(secondary()).toBe(false);
  });

  it('Stripe.js сообщил об ошибке загрузки: сразу оплата картой', async () => {
    walletBrowser();
    // happy-dom файлы не загружает и сообщает об ошибке загрузки: так же ведёт себя браузер без доступа к js.stripe.com.
    // Об этой ошибке он ещё и пишет в консоль: здесь она ожидаема.
    vi.spyOn(nodeConsole, 'error').mockImplementation(() => {});
    await page(serverFor(MEMBER));
    await click($('#buy'));
    await flush(50);
    expect(dialog()?.open).toBe(true);
    expect(shown('[data-buy-wallet]')).toBe(false);
    expect(text(submit())).toBe('Перейти к оплате');
  });

  it('сервер не дал сессию кошелька (лимит, сбой Stripe): оплата картой, строки об ошибке нет', async () => {
    for (const reply of [{ status: 429, body: { error: 'rate_limited' } }, { status: 502, body: { error: 'stripe_error' } }, 'network' as const]) {
      walletBrowser();
      const stripe = fakeStripe();
      const server = FakeServer.with(GUEST, catalog(KEY)).on('POST /api/checkout', reply);
      await page(server);
      await click($('#buy'));
      expect(dialog()?.open).toBe(true);
      expect(shown('[data-buy-wallet]')).toBe(false);
      expect(shown('.buy-error')).toBe(false);
      expect(shown('[data-buy-email]')).toBe(true);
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
    expect($('[data-buy-wallet]')?.hasAttribute('data-ready')).toBe(true);
    expect(stripe.wallets[0].element.mount).toHaveBeenCalledTimes(1);

    await click($('[data-buy-close]'));
    await click($('#buy2'));
    expect(text($('.buy-title'))).toBe('Послеродовое восстановление');
    expect(walletRequests(server).map((c) => (c.body as { scope: string }).scope)).toEqual(['glutes', 'postpartum']);
    // Кнопки первой программы из окна ушли, второй встали; Stripe.js на странице один
    expect(stripe.wallets[0].element.unmount).toHaveBeenCalledTimes(1);
    expect(stripe.wallets[1].element.mount).toHaveBeenCalledTimes(1);
    expect(stripe.Stripe).toHaveBeenCalledTimes(1);
    // У второй программы Stripe ещё не ответил: место есть, кнопка не готова
    expect(shown('[data-buy-wallet]')).toBe(true);
    expect($('[data-buy-wallet]')?.hasAttribute('data-ready')).toBe(false);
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

  it('английская страница: Stripe.js на английском, подписи на английском', async () => {
    walletBrowser();
    const stripe = fakeStripe();
    await page(serverFor(GUEST), 'en');
    await click($('#buy'));
    stripe.wallets[0].emit('availablepaymentmethodschange', { paymentMethods: { googlePay: { available: true } } });
    await flush();
    expect(stripe.Stripe.mock.calls[0][1]).toMatchObject({ locale: 'en' });
    expect(text(submit())).toBe('Pay by card');
    expect(text($('.buy-note'))).toBe('Access opens right after payment, on the email from Google Pay.');
  });

  it('сервер ответил «уже куплено» (страница об этом не знала): окно без оплаты, кнопка ведёт в кабинет', async () => {
    walletBrowser();
    const stripe = fakeStripe();
    const server = FakeServer.with(MEMBER, catalog(KEY)).on('POST /api/checkout', { status: 409, body: { error: 'already_owned' } });
    const { assign } = await page(server);
    await click($('#buy'));
    expect(dialog()?.open).toBe(true);
    expect(text($('.buy-title'))).toBe('Круглые ягодицы');
    expect(text($('.buy-error'))).toBe('Эта программа уже есть в твоём кабинете.');
    // Платить не за что: ни суммы к оплате, ни кошелька, ни подписи; кнопка ведёт в кабинет
    expect(text(submit())).toBe('Открыть кабинет');
    expect(secondary()).toBe(false);
    expect(submit()?.disabled).toBe(false);
    expect(shown('[data-buy-total]')).toBe(false);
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
    const server = FakeServer.with(MEMBER, catalog(null)).on('POST /api/checkout', { status: 409, body: { error: 'already_owned' } });
    await page(server);
    await click($('#buy'));
    await pay();
    expect(text(submit())).toBe('Открыть кабинет');
    await click($('[data-buy-close]'));
    await click($('#buy2'));
    expect(text($('.buy-title'))).toBe('Послеродовое восстановление');
    expect(text(submit())).toBe('Перейти к оплате');
    expect(shown('[data-buy-total]')).toBe(true);
    expect(shown('.buy-note')).toBe(true);
    expect(shown('.buy-error')).toBe(false);
  });
});

describe('кошелёк заранее: готовится сразу после загрузки страницы', () => {
  it('кошелёк готовится до нажатия, окно открывается сразу готовым, с кнопкой на месте', async () => {
    walletBrowser();
    const stripe = fakeStripe();
    const server = serverFor(GUEST);
    await page(server);

    // Нажатия ещё не было: сессия кошелька уже создана, кнопка стоит в закрытом окне
    expect(walletRequests(server)).toHaveLength(1);
    expect((walletRequests(server)[0].body as { scope: string }).scope).toBe('glutes');
    expect(dialog()?.open ?? false).toBe(false);
    expect(dialog()?.hasAttribute('data-warm')).toBe(true);
    const w = stripe.wallets[0];
    expect((w.element.mount.mock.calls[0][0] as HappyElement).hasAttribute('data-buy-wallet-slot')).toBe(true);
    w.emit('availablepaymentmethodschange', APPLE);
    await flush();

    $('#buy')?.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
    // Без ожидания: ни заглушки, ни занятой кнопки, кошелёк готов в ту же секунду
    expect(dialog()?.open).toBe(true);
    expect(loadingNow()).toBe(false);
    expect($('#buy')?.hasAttribute('aria-busy')).toBe(false);
    expect(shown('[data-buy-wallet]')).toBe(true);
    expect($('[data-buy-wallet]')?.hasAttribute('data-ready')).toBe(true);
    expect(text($('.buy-title'))).toBe('Круглые ягодицы');
    expect(metaLines()).toEqual(['8 тренировок', 'Доступ до 31 января']);
    expect(text(submit())).toBe('Оплатить картой');
    // Кнопку не снимали и не ставили заново, вторую сессию не создавали
    expect(w.element.mount).toHaveBeenCalledTimes(1);
    expect(w.element.unmount).not.toHaveBeenCalled();
    expect(walletRequests(server)).toHaveLength(1);
    expect(stripe.wallets).toHaveLength(1);
  });

  it('готовится кошелёк одной программы: первой на странице', async () => {
    walletBrowser();
    fakeStripe();
    const server = serverFor(GUEST);
    await page(server);
    expect(walletRequests(server).map((c) => (c.body as { scope: string }).scope)).toEqual(['glutes']);
  });

  it('следующая страница в той же вкладке берёт ту же сессию оплаты, новая не создаётся', async () => {
    walletBrowser();
    const first = fakeStripe();
    const server = serverFor(GUEST);
    await page(server);
    expect(walletRequests(server)).toHaveLength(1);
    expect(first.wallets[0].init.clientSecret).toBe('cs_secret_glutes');

    const next = serverFor(GUEST).on('POST /api/checkout', { body: { clientSecret: 'cs_secret_other' } });
    const second = fakeStripe();
    await page(next);
    expect(walletRequests(next)).toEqual([]);
    expect(second.wallets[0].init.clientSecret).toBe('cs_secret_glutes');
  });

  it('после входа сессия нужна новая: в прежней нет почты кабинета', async () => {
    walletBrowser();
    fakeStripe();
    await page(serverFor(GUEST));
    const asMember = serverFor(MEMBER);
    fakeStripe();
    await page(asMember);
    expect(walletRequests(asMember)).toHaveLength(1);
  });

  it('оплата кошельком забирает сессию: на следующей странице создаётся новая', async () => {
    walletBrowser();
    const stripe = fakeStripe();
    await page(serverFor(GUEST));
    stripe.wallets[0].emit('availablepaymentmethodschange', APPLE);
    await click($('#buy'));
    stripe.wallets[0].emit('confirm', { expressPaymentType: 'apple_pay', paymentFailed: vi.fn() });
    await flush();
    const next = serverFor(GUEST);
    fakeStripe();
    await page(next);
    expect(walletRequests(next)).toHaveLength(1);
  });

  it('кошельки выключены или программа «скоро»: заранее ничего не готовится, Stripe.js не загружается', async () => {
    const soon = catalog(KEY);
    soon.categories[0].comingSoon = true;
    const servers = [serverFor(GUEST, null), FakeServer.with(GUEST, soon)];
    for (const server of servers) {
      walletBrowser();
      const stripe = fakeStripe();
      await page(server);
      expect(stripe.Stripe).not.toHaveBeenCalled();
      expect(server.calls.some((c) => c.path === '/api/checkout')).toBe(false);
      expect(dialog()).toBeNull();
      doc.body.innerHTML = '';
    }
  });

  it('купленную программу не готовим: кошелёк берётся для следующей, которую ещё можно купить', async () => {
    walletBrowser();
    fakeStripe();
    const server = serverFor(OWNER);
    await page(server);
    expect(walletRequests(server).map((c) => (c.body as { scope: string }).scope)).toEqual(['postpartum']);
  });

  it('пока окно закрыто, кошельку даётся 30 секунд, а не 8: на медленной связи он успевает к нажатию', async () => {
    walletBrowser();
    const stripe = fakeStripe();
    const server = serverFor(GUEST);
    await page(server);
    await flush(20000);
    expect(stripe.wallets[0].element.destroy).not.toHaveBeenCalled();
    stripe.wallets[0].emit('availablepaymentmethodschange', APPLE);
    await click($('#buy'));
    expect($('[data-buy-wallet]')?.hasAttribute('data-ready')).toBe(true);
    expect(walletRequests(server)).toHaveLength(1);
  });

  it('кошелёк так и не ответил за 30 секунд: убираем, по нажатию попробуем заново', async () => {
    walletBrowser();
    const stripe = fakeStripe();
    const server = serverFor(GUEST);
    await page(server);
    await flush(30000);
    expect(stripe.wallets[0].element.destroy).toHaveBeenCalled();
    await click($('#buy'));
    expect(walletRequests(server)).toHaveLength(2);
  });

  it('режим отладки: строка с временем подготовки кошелька; без него строки нет', async () => {
    walletBrowser();
    const stripe = fakeStripe();
    await page(serverFor(GUEST));
    await click($('#buy'));
    expect($('.buy-debug')).toBeNull();
    doc.body.innerHTML = '';

    win.sessionStorage.setItem('lily_wallet_debug', '1');
    const again = fakeStripe();
    await page(serverFor(GUEST));
    again.wallets[0].emit('availablepaymentmethodschange', APPLE);
    await click($('#buy'));
    const line = text($('.buy-debug'));
    expect(line).toContain('отладка');
    expect(line).toContain('кошелёк тогда: ready');
    expect(line).toContain('(заранее)');
    expect(line).toContain('(из вкладки)');
    expect(stripe.wallets).toHaveLength(1);
  });

  it('браузер без кошельков: Stripe.js не загружается, даже когда кнопка на экране', async () => {
    const stripe = fakeStripe();
    const server = serverFor(GUEST);
    await page(server);
    expect(stripe.Stripe).not.toHaveBeenCalled();
    expect(walletRequests(server)).toEqual([]);
    expect(stripeScripts()).toEqual([]);
  });

  it('Stripe ответил «кнопок нет» ещё до нажатия: окно открывается сразу с оплатой картой', async () => {
    walletBrowser();
    const stripe = fakeStripe();
    await page(serverFor(GUEST));
    stripe.wallets[0].emit('availablepaymentmethodschange', NO_BUTTONS);
    await flush();
    await click($('#buy'));
    expect(shown('[data-buy-wallet]')).toBe(false);
    expect(shown('[data-buy-email]')).toBe(true);
    expect(text(submit())).toBe('Перейти к оплате');
  });
});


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
    // Ни сессии кошелька, ни оплаты картой для купленной программы
    expect(stripe.wallets.map((w) => w.init.clientSecret)).not.toContain('cs_secret_glutes');
    expect(server.calls.filter((c) => c.path === '/api/checkout').map((c) => (c.body as { scope: string }).scope)).not.toContain('glutes');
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

// 05.12.2026: Лиля (доступ к «Послеродовому» выдан вручную) видела на главной «Скоро · сообщить о старте» у своей же программы
describe('программа «Скоро», а доступ к ней уже есть: «Открыть» вместо листа ожидания', () => {
  const PAUSED_OWNER = { user: OWNER.user, entitlements: [{ scope: 'postpartum', source: 'manual', expiresAt: null }] };
  // Разметка «Скоро» как у карточки главной (main.js) и списка программ (programs-index.ts)
  const CARDS =
    '<a id="home" class="program-card-soon program-card-wait" href="/programs/postpartum/#wait" data-wait="postpartum"' +
    ' data-wait-title="Послеродовое восстановление" data-owned-class="btn-primary program-card-buy">Скоро<span>сообщить о старте</span></a>' +
    '<p id="list" class="prg-soon" data-wait="postpartum" data-wait-title="Послеродовое восстановление" data-owned-class="btn-primary">Скоро</p>';

  /** Страница программы «Скоро» с сервера (postpartum на паузе), без тегов script. */
  function soonPage(): string {
    const c = structuredClone(fixture) as unknown as Catalog;
    c.categories.find((x) => x.slug === 'postpartum')!.salesPaused = true;
    setCatalogForTests(c);
    const html = renderProgramPage(c.categories.find((x) => x.slug === 'postpartum')!, 'ru');
    setCatalogForTests(fixture as unknown as Catalog);
    return html
      .slice(html.indexOf('<body'), html.indexOf('</body>'))
      .replace(/^<body[^>]*>/, '')
      .replace(/<script\b[^>]*><\/script>/g, '');
  }

  it('карточки главной и списка программ: «Открыть» кнопкой в кабинет', async () => {
    await pageWith(CARDS, serverFor(PAUSED_OWNER));
    const home = doc.querySelector('.program-card-buy');
    expect(text(home)).toBe('Открыть');
    expect(home?.getAttribute('href')).toBe('/account/#/c/postpartum');
    expect(home?.getAttribute('aria-label')).toBe('Открыть: Послеродовое восстановление');
    expect(doc.querySelectorAll('[data-wait]').length).toBe(0);
    expect(doc.querySelectorAll('a[data-owned="postpartum"]').length).toBe(2);
    expect(doc.body.textContent).not.toContain('сообщить о старте');
  });

  it('страница программы: вместо листа ожидания «Программа уже в твоём кабинете» и «Открыть»', async () => {
    await pageWith(soonPage(), serverFor(PAUSED_OWNER));
    expect($('form[data-waitlist]')).toBeNull();
    expect(text($('#prg-buy-title'))).toBe('Программа уже в твоём кабинете');
    const open = $('#buy a[data-owned="postpartum"]');
    expect(text(open)).toBe('Открыть');
    expect(open?.getAttribute('href')).toBe('/account/#/c/postpartum');
  });

  it('без доступа к этой программе лист ожидания на месте (гостья и купившая другую)', async () => {
    for (const me of [GUEST, OWNER]) {
      await pageWith(CARDS + soonPage(), serverFor(me));
      expect(doc.querySelectorAll('[data-wait]').length).toBe(2);
      expect($('form[data-waitlist]')).not.toBeNull();
      expect(text($('#prg-buy-title'))).toBe('Программа скоро появится');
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
  it('гостья без кошелька: фокус в поле email', async () => {
    await page(serverFor(GUEST, null));
    await click($('#buy'));
    expect(doc.activeElement).toBe($('#buy-email'));
  });

  it('окно без поля email: фокус на названии программы, а не на крестике', async () => {
    await page(serverFor(MEMBER, null));
    await click($('#buy'));
    expect(dialog()?.open).toBe(true);
    expect($('.buy-title')?.getAttribute('tabindex')).toBe('-1');
    expect(doc.activeElement).toBe($('.buy-title'));
  });

  it('гостья с кошельком: клавиатура сама не выскакивает, фокус на названии', async () => {
    walletBrowser();
    fakeStripe();
    await page(serverFor(GUEST));
    await click($('#buy'));
    expect(doc.activeElement).toBe($('.buy-title'));
  });
});

// 05.12.2026, «удобно на телефоне»: окно покупки снизу, с полем email наверху (не по фокусу, а по показу поля)
describe('окно покупки на телефоне', () => {
  it('снизу, а с полем email наверху', () => {
    const css = read('src/css/buy.css');
    const phone = css.slice(css.indexOf('@media (max-width: 599px)'));
    expect(phone).toMatch(/\.buy-dialog \{[^}]*margin: auto 0 0;/);
    expect(phone).toMatch(/\.buy-dialog:has\(\.buy-email:not\(\[hidden\]\)\) \{[^}]*margin: 0\.5rem 0 auto;/);
    expect(phone).not.toContain(':focus) {');
  });
});

// Письмо о начатой оплате ведёт на страницу программы с ?pay=<программа>: окно покупки открывается само,
// без второго нажатия «Купить» (пятый прогон ролей, 26.12.2026: «снова Купить, почта, карта»).
describe('ссылка из письма: окно покупки открывается само (?pay=)', () => {
  const at = (url: string) => win.history.replaceState({}, '', url);
  afterEach(() => at('/'));

  it('?pay=glutes открывает окно этой программы, отмечает buy_open и убирает метку из адреса', async () => {
    at('/programs/glutes/?pay=glutes&from=checkout-1#buy');
    const { track } = await page(serverFor(GUEST, null));
    expect(dialog()?.open).toBe(true);
    expect(text($('.buy-title'))).toBe('Круглые ягодицы');
    expect(shown('[data-buy-email]')).toBe(true);
    expect(track).toHaveBeenCalledWith('buy_open', { slug: 'glutes', from: 'link' });
    // обновление страницы и «Назад» окно заново не открывают; остальное в адресе и якорь на месте
    expect(win.location.search).toBe('?from=checkout-1');
    expect(win.location.hash).toBe('#buy');
  });

  it('программа уже куплена: вместо окна оплаты сразу программа в кабинете', async () => {
    at('/programs/glutes/?pay=glutes');
    const { assign } = await page(serverFor(OWNER, null));
    expect(dialog()?.open ?? false).toBe(false);
    expect(assign).toHaveBeenCalledWith('/account/#/c/glutes');
  });

  it('кнопки «Купить» этой программы на странице нет или метка не похожа на код программы: ничего не открывается', async () => {
    at('/programs/glutes/?pay=morning');
    await page(serverFor(GUEST, null));
    expect(dialog()?.open ?? false).toBe(false);
    at('/programs/glutes/?pay=%3Cscript%3E');
    await page(serverFor(GUEST, null));
    expect(dialog()?.open ?? false).toBe(false);
  });

  it('без метки окно само не открывается', async () => {
    at('/programs/glutes/#buy');
    const { track } = await page(serverFor(GUEST, null));
    expect(dialog()?.open ?? false).toBe(false);
    expect(track).not.toHaveBeenCalledWith('buy_open', expect.anything());
  });
});
