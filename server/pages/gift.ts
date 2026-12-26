import { accessTerm, catalog, isComingSoon, isMainVideo, paidCategories, type CatalogCategory, hasEnglishSubtitles } from '../catalog';
import type { Gift } from '../gifts';
import { formatDate } from '../email';
import { esc, picture } from './html';
import { SITE, STRINGS, accessText, fmt, formatPrice, loc, plural, priceRiseNote, type Lang } from './i18n';
import { pageUrl, renderDocument } from './layout';
import { coverOf } from './program';

/**
 * Подарочный сертификат (с 05.12.2026): страница /gift/ (подарить программу и ввести код) и страница сертификата
 * /gift/certificate/?t=… (код, распечатать, переслать). Логика на странице в js/gift.js, сервер в server/gifts.ts.
 * Тексты на «ты», в женском роде, черновик до согласования с Лилей.
 */

const SEP = ' · ';

const T = {
  ru: {
    docTitle: 'Подарить программу тренировок · Lily',
    description:
      'Подарочный сертификат на программу домашних тренировок с Лилей Лесик: оплачиваешь сейчас, доступ начинается в день, когда код активируют.',
    title: 'Подари тренировки с Лилей',
    lead: 'Оплачиваешь программу сейчас, сертификат с кодом приходит тебе на почту сразу после оплаты. Даришь, когда захочешь: доступ начнётся в день, когда код активируют.',
    haveCode: 'Получила подарок?',
    haveCodeLink: 'Введи код',
    chooseOne: 'Программа в подарок',
    chooseMany: 'Выбери программу',
    fromActivation: ' с активации',
    about: 'О программе',
    emailLabel: 'Твоя почта',
    emailHint: 'Сюда придёт сертификат с кодом. Получательнице ничего не уйдёт, пока ты сама не подаришь.',
    pay: 'Оплатить подарок · {price}',
    payNote: 'Оплата картой, Apple Pay или Google Pay на странице Stripe.',
    // Есть Apple Pay или Google Pay (js/gift.js): кнопка кошелька главная, карта второй кнопкой
    or: 'или',
    payCard: 'Оплатить картой · {price}',
    payNoteCard: 'Оплата картой на странице Stripe.',
    none: 'Сейчас подарить нечего: программы скоро появятся.',
    stepsTitle: 'Как это работает',
    steps: [
      'Оплачиваешь программу. Код можно активировать в течение года.',
      'Получаешь на почту сертификат с кодом: его можно распечатать, сохранить в PDF или переслать.',
      'Получательница вводит код на этой странице и входит по своей почте. Программа появляется у неё в кабинете, срок доступа считается с этого дня.',
    ],
    redeemTitle: 'Получила подарок?',
    redeemText: 'Введи код с сертификата. Потом войдёшь по своей почте, и программа появится в твоём кабинете.',
    codeLabel: 'Код подарка',
    redeem: 'Активировать',

    certDocTitle: 'Подарочный сертификат · Lily',
    certKicker: 'Подарочный сертификат',
    certSub: 'Домашние тренировки с Лилей Лесик',
    certCodeLabel: 'Код подарка',
    certHow: 'Как получить: открой {url}, введи код и войди по своей почте.',
    certUntil: 'Активировать до {date}.',
    statusPaid: 'Оплата прошла. Копия сертификата у тебя на почте.',
    statusActive: 'Код ещё не активирован.',
    statusRedeemed: 'Подарок активирован {date}.',
    statusCancelled: 'Подарок отменён: код больше не работает.',
    statusExpired: 'Срок активации прошёл.',
    print: 'Сохранить или распечатать',
    share: 'Переслать',
    shareText: 'Подарок для тебя: программа «{title}» с Лилей Лесик. Код {code}. Открой {url} и войди по своей почте, программа появится в твоём кабинете.',
    certPrivate: 'По этой ссылке виден код подарка: не публикуй её.',
    giftAgain: 'Подарить ещё',
  },
  en: {
    docTitle: 'Gift a workout program · Lily',
    description:
      'A gift certificate for a home workout program with Lily Lesik: pay now, access starts on the day the code is activated.',
    title: 'Give workouts with Lily as a gift',
    lead: 'You pay for the program now and get a certificate with a code by email right after payment. Give it whenever you like: access starts on the day the code is activated.',
    haveCode: 'Got a gift?',
    haveCodeLink: 'Enter the code',
    chooseOne: 'The gift',
    chooseMany: 'Choose a program',
    fromActivation: ' from activation',
    about: 'About the program',
    emailLabel: 'Your email',
    emailHint: 'The certificate with the code comes here. Nothing is sent to the recipient until you give it.',
    pay: 'Pay for the gift · {price}',
    payNote: 'Pay by card, Apple Pay or Google Pay on the Stripe page.',
    or: 'or',
    payCard: 'Pay by card · {price}',
    payNoteCard: 'Card payment on the Stripe page.',
    none: 'There is nothing to gift right now: programs are coming soon.',
    stepsTitle: 'How it works',
    steps: [
      'You pay for the program. The code can be activated within a year.',
      'You get a certificate with the code by email: print it, save it as a PDF or forward it.',
      'The recipient enters the code on this page and signs in with her email. The program appears in her account, and access counts from that day.',
    ],
    redeemTitle: 'Got a gift?',
    redeemText: 'Enter the code from the certificate. Then sign in with your email, and the program will appear in your account.',
    codeLabel: 'Gift code',
    redeem: 'Activate',

    certDocTitle: 'Gift certificate · Lily',
    certKicker: 'Gift certificate',
    certSub: 'Home workouts with Lily Lesik',
    certCodeLabel: 'Gift code',
    certHow: 'How to get it: open {url}, enter the code and sign in with your email.',
    certUntil: 'Activate by {date}.',
    statusPaid: 'Payment received. A copy of the certificate is in your inbox.',
    statusActive: 'The code has not been activated yet.',
    statusRedeemed: 'The gift was activated on {date}.',
    statusCancelled: 'The gift was cancelled: the code no longer works.',
    statusExpired: 'The activation period is over.',
    print: 'Save or print',
    share: 'Forward',
    shareText: 'A gift for you: the “{title}” program with Lily Lesik. Code {code}. Open {url} and sign in with your email, the program will appear in your account.',
    certPrivate: 'This link shows the gift code: do not post it publicly.',
    giftAgain: 'Give another',
  },
};

/** Что можно подарить: платные программы, которые продаются (не «Скоро» и не закрытые вручную). */
export function giftablePrograms(): CatalogCategory[] {
  return paidCategories().filter((c) => !isComingSoon(c));
}

function workoutsTotal(cat: CatalogCategory): number {
  return cat.videos.filter(isMainVideo).length;
}

/** «8 тренировок · доступ 2 месяца с активации» */
function giftMeta(cat: CatalogCategory, lang: Lang): string {
  const t = STRINGS[lang];
  const n = workoutsTotal(cat);
  const term = accessText(cat, lang) + (accessTerm(cat) ? T[lang].fromActivation : '');
  return [n ? `${n} ${plural(n, t.workoutForms, lang)}` : '', term].filter(Boolean).join(SEP);
}

function programOption(cat: CatalogCategory, lang: Lang, checked: boolean, index: number): string {
  const title = loc(cat.title, lang);
  const price = formatPrice(cat.price, lang);
  const language = hasEnglishSubtitles(cat) ? STRINGS[lang].heroLanguageSubtitles : STRINGS[lang].heroLanguage;
  return (
    `<li><label class="gift-program">` +
    `<input class="gift-program-input" type="radio" name="scope" value="${esc(cat.slug)}" data-price="${esc(price)}"${checked ? ' checked' : ''}>` +
    picture({ src: coverOf(cat), alt: '', width: 480, height: 600, className: 'prg-cover gift-program-cover', eager: index === 0 }) +
    `<span class="gift-program-body">` +
    `<span class="gift-program-title">${esc(title)}</span>` +
    `<span class="gift-program-meta">${esc(giftMeta(cat, lang))}</span>` +
    `<span class="gift-program-price">${esc(price)}</span>` +
    // объявленное повышение цены: подарок после срока стоит столько же, сколько программа
    (priceRiseNote(cat, lang) ? `<span class="gift-program-term">${esc(priceRiseNote(cat, lang))}</span>` : '') +
    // английская версия: язык видео (подарок выбирают, не открывая страницу программы)
    (language ? `<span class="gift-program-term">${esc(language)}</span>` : '') +
    `</span>` +
    `</label>` +
    `<a class="gift-program-link" href="${STRINGS[lang].prefix}/programs/${esc(cat.slug)}/">${esc(T[lang].about)}</a>` +
    `</li>`
  );
}

/** /gift/ и /en/gift/. program: программа из ?program= (ссылка «Подарить» со страницы программы) выбрана сразу. */
export function renderGiftPage(lang: Lang, program?: string | null): string {
  const g = T[lang];
  const list = giftablePrograms();
  const chosen = list.find((c) => c.slug === program) ?? list[0];

  const buy = chosen
    ? `<form class="gift-form" data-gift-form novalidate>` +
      `<fieldset class="gift-fieldset">` +
      `<legend class="prg-h2 gift-legend">${esc(list.length > 1 ? g.chooseMany : g.chooseOne)}</legend>` +
      `<ul class="gift-programs">${list.map((c, i) => programOption(c, lang, c === chosen, i)).join('')}</ul>` +
      `</fieldset>` +
      // Кнопка Apple Pay или Google Pay без перехода на страницу Stripe (js/gift.js). Пока её нет, блок скрыт:
      // он лежит на странице невидимым, чтобы Stripe нарисовал кнопку заранее (css/programs.css).
      `<div class="gift-wallet" data-gift-wallet hidden>` +
      `<div class="gift-wallet-button" data-gift-wallet-button></div>` +
      `<p class="gift-hint gift-wallet-note" data-gift-wallet-note></p>` +
      `<p class="gift-or" aria-hidden="true"><span>${esc(g.or)}</span></p>` +
      `</div>` +
      `<label class="cab-label gift-label" for="gift-email">${esc(g.emailLabel)}</label>` +
      `<input class="cab-input" type="email" id="gift-email" name="email" autocomplete="email" inputmode="email" required aria-describedby="gift-email-hint">` +
      `<p class="gift-hint" id="gift-email-hint">${esc(g.emailHint)}</p>` +
      `<button type="submit" class="btn-primary gift-submit" data-gift-pay data-label="${esc(g.pay)}" data-card-label="${esc(g.payCard)}">${esc(fmt(g.pay, { price: formatPrice(chosen.price, lang) }))}</button>` +
      `<p class="cab-error" role="alert" data-gift-error hidden></p>` +
      `<p class="gift-hint gift-pay-note" data-gift-pay-note data-card-note="${esc(g.payNoteCard)}">${esc(g.payNote)}</p>` +
      `</form>`
    : `<p class="prg-lead">${esc(g.none)}</p>`;

  const body =
    `<section class="prg-intro gift-intro" aria-labelledby="gift-title">` +
    `<h1 class="prg-title" id="gift-title">${esc(g.title)}</h1>` +
    `<p class="prg-lead">${esc(g.lead)}</p>` +
    `<p class="prg-pay-note gift-have-code">${esc(g.haveCode)} <a href="#redeem">${esc(g.haveCodeLink)}</a></p>` +
    `</section>` +
    `<section class="prg-section gift-buy" id="buy" aria-label="${esc(g.chooseOne)}">${buy}</section>` +
    `<section class="prg-section gift-steps" aria-labelledby="gift-steps-title">` +
    `<h2 class="prg-h2" id="gift-steps-title">${esc(g.stepsTitle)}</h2>` +
    `<ol class="gift-steps-list">${g.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>` +
    `</section>` +
    `<section class="prg-section gift-redeem" id="redeem" aria-labelledby="gift-redeem-title">` +
    `<div class="prg-buy-box">` +
    `<h2 class="prg-h2" id="gift-redeem-title">${esc(g.redeemTitle)}</h2>` +
    `<p class="gift-hint">${esc(g.redeemText)}</p>` +
    `<form class="gift-redeem-form" data-gift-redeem novalidate>` +
    `<label class="cab-label gift-label" for="gift-code">${esc(g.codeLabel)}</label>` +
    `<input class="cab-input gift-code-input" type="text" id="gift-code" name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="LILY-XXXX-XXXX" maxlength="20" required>` +
    `<button type="submit" class="btn-primary gift-submit">${esc(g.redeem)}</button>` +
    `<div class="gift-redeem-result" role="status" aria-live="polite" data-gift-result hidden></div>` +
    `</form>` +
    `</div>` +
    `</section>`;

  const first = chosen ?? list[0];
  return renderDocument({
    lang,
    title: g.docTitle,
    description: g.description,
    path: '/gift/',
    ogType: 'website',
    image: first
      ? { url: `${SITE}${coverOf(first)}`, width: 480, height: 600, alt: g.title }
      : { url: `${SITE}/assets/images/og-image.jpg`, width: 1200, height: 630, alt: g.title },
    structuredData: {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      name: g.title,
      url: pageUrl(lang, '/gift/'),
      description: g.description,
    },
    current: 'gift',
    body,
    withGift: true,
    telegramText: STRINGS[lang].telegramGeneral,
  });
}

/** Страница сертификата: код, программа, как активировать; кнопки «Распечатать» и «Переслать» (js/gift.js). */
export function renderGiftCertificate(
  gift: Gift & { order_status: string },
  lang: Lang,
  opts: { paid?: boolean; now?: number; /** Адрес сайта, где выдан код (предпросмотр или lily.coach): на нём код и активируют. */ origin?: string } = {},
): string {
  const g = T[lang];
  const prefix = STRINGS[lang].prefix;
  const cat = catalog.categories.find((c) => c.slug === gift.scope);
  const title = cat ? loc(cat.title, lang) : gift.scope;
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const cancelled = gift.status === 'cancelled' || gift.order_status === 'refunded';
  const redeemed = !cancelled && gift.status === 'redeemed';
  const expired = !cancelled && !redeemed && gift.valid_until < now;
  const usable = !cancelled && !redeemed && !expired;

  const status = cancelled
    ? g.statusCancelled
    : redeemed
      ? fmt(g.statusRedeemed, { date: formatDate(gift.redeemed_at ?? now, lang) })
      : expired
        ? g.statusExpired
        : opts.paid
          ? g.statusPaid
          : g.statusActive;

  const origin = opts.origin ?? SITE;
  const redeemUrl = `${origin}${prefix}/gift/#${gift.code}`;
  const howUrl = `${origin.replace(/^https?:\/\//, '')}${prefix}/gift`;
  const share = fmt(g.shareText, { title, code: gift.code, url: redeemUrl });
  const body =
    `<section class="gift-cert-page" aria-label="${esc(g.certKicker)}">` +
    `<p class="gift-cert-status${usable ? '' : ' is-off'}" role="status">${esc(status)}</p>` +
    `<article class="gift-cert${usable ? '' : ' gift-cert--off'}">` +
    `<p class="gift-cert-brand"><img src="/assets/images/favicon.png" alt="" width="28" height="28"><span>LILY</span></p>` +
    `<p class="gift-cert-kicker">${esc(g.certKicker)}</p>` +
    `<h1 class="gift-cert-title">${esc(title)}</h1>` +
    `<p class="gift-cert-sub">${esc(g.certSub)}</p>` +
    (cat ? `<p class="gift-cert-meta">${esc(giftMeta(cat, lang))}</p>` : '') +
    `<div class="gift-cert-code"><span class="gift-cert-code-label">${esc(g.certCodeLabel)}</span><strong class="gift-cert-code-value">${esc(gift.code)}</strong></div>` +
    `<p class="gift-cert-how">${esc(fmt(g.certHow, { url: howUrl }))} ${esc(fmt(g.certUntil, { date: formatDate(gift.valid_until, lang) }))}</p>` +
    `</article>` +
    (usable
      ? `<div class="prg-actions gift-cert-actions">` +
        `<button type="button" class="btn-primary" data-gift-print>${esc(g.print)}</button>` +
        `<button type="button" class="cab-secondary" data-gift-share data-share-text="${esc(share)}" data-share-title="${esc(g.certKicker)}">${esc(g.share)}</button>` +
        `</div>` +
        `<p class="gift-hint gift-cert-private" data-gift-share-msg role="status" aria-live="polite">${esc(g.certPrivate)}</p>`
      : `<div class="prg-actions gift-cert-actions"><a class="cab-secondary" href="${prefix}/gift/">${esc(g.giftAgain)}</a></div>`) +
    `</section>`;

  return renderDocument({
    lang,
    title: g.certDocTitle,
    description: g.description,
    path: '/gift/certificate/',
    ogType: 'website',
    image: { url: `${SITE}/assets/images/og-image.jpg`, width: 1200, height: 630, alt: g.certKicker },
    head: '<meta name="robots" content="noindex, nofollow">',
    structuredData: { '@context': 'https://schema.org', '@type': 'WebPage', name: g.certKicker },
    current: 'gift',
    body,
    withGift: true,
    // Сертификат на своём языке: переключатель языка ведёт на главную, ссылки на другой язык нет
    ruOnly: true,
    telegramText: STRINGS[lang].telegramGeneral,
  });
}
