import { esc } from './html';
import { accessTerm, nextDay, priceRise, type AccessTerm, type CatalogCategory, type Localized, type LocalizedList, type Price } from '../catalog';

/**
 * Тексты продающих страниц /programs/ (RU) и /en/programs/ (EN).
 * RU на «ты», в женском роде, без длинных тире. Всё черновик до согласования с Лилей.
 */

export type Lang = 'ru' | 'en';

export const SITE = 'https://lily.coach';
export const TELEGRAM = 'https://t.me/LilyLesik';

const ru = {
  ogLocale: 'ru_RU',
  ogLocaleAlt: 'en_US',
  prefix: '',
  logoLabel: 'Lily, на главную',
  navLabel: 'Разделы сайта',
  navPrograms: 'Программы',
  navFree: 'Бесплатный урок',
  navRecipes: 'Рецепты',
  navGift: 'Подарить программу',
  navLogin: 'Войти',
  navMenu: 'Меню',

  workoutForms: ['тренировка', 'тренировки', 'тренировок'],
  programForms: ['программа', 'программы', 'программ'],
  minutes: '{n} мин',
  seconds: '{n} с',
  decimal: ',',
  forever: 'доступ навсегда',
  /** Срок доступа программы с accessMonths или accessDays: «доступ 2 месяца», «доступ 30 дней». */
  accessFor: 'доступ {n} {unit}',
  dayForms: ['день', 'дня', 'дней'],
  monthForms: ['месяц', 'месяца', 'месяцев'],
  /** Программа с датой конца доступа (accessUntil): «доступ до 31 января». */
  accessUntil: 'доступ до {date}',
  /** Программа выходит частями (rolling): «8 тренировок · открыта 1» и строка под списком. */
  openForms: ['открыта {n}', 'открыты {n}', 'открыто {n}'],
  rollingNoteForms: [
    'Сейчас открыта {n} тренировка из {total}.',
    'Сейчас открыты {n} тренировки из {total}.',
    'Сейчас открыто {n} тренировок из {total}.',
  ],
  rollingMore: 'Новые появляются в кабинете по мере выхода.',
  /** Дней недели у программы нет, а день выхода следующей тренировки назначен (releaseDate). */
  rollingNext: 'Следующая выйдет {date}.',
  buyPointRolling: 'Новые тренировки появляются в кабинете по мере выхода',
  /** У программы с днями выхода (releaseDays): «Новые выходят по понедельникам и четвергам, следующая 7 декабря.» */
  rollingDays: 'Новые выходят {days}.',
  rollingDaysNext: 'Новые выходят {days}, следующая {date}.',
  buyPointDays: 'Новые тренировки выходят {days}',
  monthsGen: ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'],
  oneTime: 'разовая оплата',

  buy: 'Купить · {price}',
  buyShort: 'Купить',
  more: 'Подробнее',
  morePrefix: 'Подробнее о программе',
  watchPreview: 'Смотреть превью',
  // Первый экран с плеером (программа с горизонтальным видео): строка под плеером, под кнопкой и строка о Лиле.
  // Цифры в heroByText те же, что в aboutText (сверяет tests/program-hero.test.ts).
  heroNote: 'Превью бесплатно, без регистрации',
  heroTerms: 'Одна оплата, {access}',
  /** Строка условий при объявленном повышении: перед ней стоит зачёркнутая цена после срока. */
  heroTermsRise: '{price} до {date}, потом {next} · {access}',
  /** Ссылка на бесплатную тренировку-пробу под кнопкой «Купить» (freeWorkout у программы). */
  heroFree: 'Бесплатная тренировка: {length}',
  /** Язык видео на первом экране английской страницы; в русской версии строки нет. */
  heroLanguage: '',
  heroLanguageSubtitles: '',
  heroByName: 'Лиля Лесик',
  heroByText: ', тренер и нутрициолог. 5+\u00a0лет практики, 360+\u00a0клиенток',
  playPreview: 'Смотреть превью, {d}',
  playChip: 'Смотреть · {d}',
  // Живой первый экран (heroLive у программы): петля фоном, минута с голосом Лили по нажатию. Тексты черновые до Лили.
  liveTry: 'Попробовать с Лилей · {d}',
  liveTryAria: 'Включить видео со звуком: Лиля объясняет упражнение, {d}',
  liveMin: '{n} мин',
  liveVideoLabel: 'Лиля показывает упражнение из программы',
  liveClose: 'Закрыть видео',
  liveEndTitle: 'Так же подробно Лиля объясняет каждое упражнение',
  liveAgain: 'Посмотреть ещё раз',

  // Превью
  previewTitle: 'Посмотри начало',
  previewText: '{part} бесплатно, без регистрации.',
  previewFirstMinute: 'Первая минута',
  previewMinuteHalf: 'Первые полторы минуты',
  previewFirstN: 'Первые {n} {unit}',
  secondForms: ['секунда', 'секунды', 'секунд'],
  minuteForms: ['минута', 'минуты', 'минут'],
  previewFrameTitle: 'Превью: {title}',
  previewLoading: 'Загружаем видео…',
  previewUnavailable: 'Превью сейчас недоступно. Попробуй позже.',
  previewNetwork: 'Нет связи. Проверь интернет и нажми ещё раз.',
  // Превью у каждой тренировки (обложки и превью из каталога, схема 26.11)
  previewTitleEach: 'Посмотри превью',
  previewTextEach: 'Превью тренировок бесплатно, без регистрации.',
  epPreview: 'Превью · {d}',
  epPreviewAria: 'Смотреть превью: {title}, {d}',
  epAlt: '{title}, {d}',

  // Для кого, что внутри
  forWhomTitle: 'Для кого',
  birthTitle: 'После родов',
  birthMeta: 'Отвечает Лиля',
  birthClearance: 'Когда нужно разрешение врача?',
  birthAsk: 'Написать Лиле',
  insideTitle: 'Что внутри',
  freeMark: 'бесплатно',
  lockedLabel: 'Закрыто, откроется после покупки',
  equipment: 'Что понадобится: {list}.',
  videoEquipment: 'Что понадобится: {list}',

  // Цена
  buyTitle: 'Одна оплата, доступ навсегда',
  buyTitleTerm: 'Одна оплата, доступ на {n} {unit}',
  buyTitleUntil: 'Одна оплата, доступ до {date}',
  buyFor: 'программа «{title}»',
  /** Объявленное повышение цены рядом с ценой: «€69 до 10 января, потом €89». */
  priceUntil: 'до {date}, потом {price}',
  /** Скрытая подпись зачёркнутой цены для экранного диктора: «с 11 января €89». */
  priceFrom: 'с {date}',
  buyPoints: [
    'Смотри с телефона, планшета или компьютера',
    'Вход по email и коду из письма, без пароля',
    'Программа откроется сразу после оплаты',
  ],
  /** Язык видео в блоке покупки: только на английской странице (в русской версии строки нет). */
  videoLanguage: '',
  videoLanguageSubtitles: '',
  russiaPay: 'Оплатить из России переводом',
  /** Продолжение строки после ссылки «Оплатить из России переводом». */
  russiaPayTail: ' в рублях. Доступ Лиля откроет вручную.',
  /** Строка под кнопками блока покупки: подарочный сертификат (страница /gift/). */
  giftLink: 'Подарить программу',
  giftTail: ': код придёт тебе на почту, доступ начнётся с активации.',
  stickyLabel: 'Покупка программы',
  bundleOffer: 'Или все программы за {price} вместо {sum}',

  // «Скоро»: в программе ещё нет видео, купить нельзя
  soon: 'Скоро',
  soonTitle: 'Программа скоро появится',
  soonInside: 'Видео появятся скоро.',
  soonWrite: 'Написать Лиле',
  /** Строка под листом ожидания: чем заняться, пока программа закрыта ({link} = soonFreeLink на /free/, {title} и {length} урока). */
  soonFree: 'А пока посмотри {link}: «{title}», {length}.',
  soonFreeLink: 'бесплатный урок Лили',
  // Лист ожидания у программы «Скоро» (js/waitlist.js)
  waitText: 'Оставь email: пришлём одно письмо, когда программа откроется.',
  waitEmail: 'Твой email',
  waitButton: 'Сообщить о старте',

  // О Лиле
  aboutTitle: 'О Лиле',
  aboutText: 'Лиля Лесик, персональный тренер (Gray Institute USA, FPA) и сертифицированный нутрициолог. 5+ лет практики, 360+ клиенток.',
  aboutLink: 'Подробнее о Лиле',
  aboutAlt: 'Лиля Лесик',
  /** Отзывы на странице программы (server/pages/reviews.ts): карточки с главной, строка под заголовком честно говорит, о чём они. */
  reviewsTitle: 'Что говорят клиентки',
  reviewsMeta: 'Отзывы о домашних тренировках с Лилей',
  reviewsAll: 'Все отзывы',
  reviewsMore: 'Читать полностью',
  reviewsLess: 'Свернуть',

  // FAQ
  faqTitle: 'Частые вопросы',
  faq: [
    {
      q: 'Как я получу доступ?',
      a: 'Сразу после оплаты откроется личный кабинет с программой, а на почту придёт письмо. Входить можно с любого устройства: вводишь email и код из письма, пароль не нужен.',
    },
    {
      q: 'На чём смотреть?',
      a: 'На телефоне, планшете или компьютере, в обычном браузере. Видео остаётся у тебя навсегда, смотри сколько угодно раз.',
      aTerm: 'На телефоне, планшете или компьютере, в обычном браузере. Доступ открыт {n} {unit} с момента оплаты, за это время смотри сколько угодно раз.',
      aUntil: 'На телефоне, планшете или компьютере, в обычном браузере. Доступ открыт до {date} включительно, до этого дня смотри сколько угодно раз.',
    },
    {
      q: 'Я в России. Как оплатить?',
      a: 'Stripe не принимает российские карты. Напиши Лиле в Telegram: она подскажет, как оплатить, и откроет доступ вручную.',
      link: 'telegram-russia',
    },
    {
      q: 'Карта не проходит. Что делать?',
      a: 'Попробуй другую карту, Apple Pay или Google Pay. Не получается: напиши Лиле в Telegram, она поможет.',
      link: 'telegram-question',
    },
  ] as FaqText[],
  faqTelegramLink: 'Написать Лиле в Telegram',
  /** Вход в чат-помощник (js/chat.js): кнопка в блоке покупки и строка под FAQ. */
  askQuestion: 'Задать вопрос',
  askMore: 'Не нашла ответ?',

  telegramQuestion: 'Привет, Лиля! У меня вопрос про программу «{title}».',
  telegramRussia: 'Привет, Лиля! Я из России и хочу купить программу «{title}».',
  telegramGeneral: 'Привет, Лиля! У меня вопрос про видеопрограммы.',

  // Каталог /programs/
  indexTitle: 'Видеопрограммы',
  indexDocTitle: 'Видеопрограммы Лили Лесик · Lily',
  indexDescription: 'Видеопрограммы Лили Лесик для дома, в своём темпе. Разовая оплата картой, вход по email без пароля. Срок доступа указан на странице программы.',
  indexLead: 'Тренировки с Лилей дома, в своём темпе. Оплата один раз, срок доступа указан у каждой программы.',
  /** Язык видео в списке программ: только в английской версии. */
  indexLanguage: '',
  indexLanguageSubtitles: '',
  programsLabel: 'Программы',
  bundleTitle: 'Все программы',
  bundleBoth: 'Обе программы и все новые, которые появятся.',
  bundleMany: 'Все {n} {programs} и новые, которые появятся.',
  bundleInstead: 'вместо {sum}',
  freeTitle: 'Можно начать бесплатно',
  freeText: 'Посмотри бесплатный урок: {subtitle}.',
  /** Когда у продаваемой программы есть бесплатная тренировка: зовём на неё и на урок ({workout} = её название). */
  freeTextWorkout: 'Попробуй бесплатную тренировку «{workout}» или посмотри урок: {subtitle}.',
  freeTextNoSubtitle: 'Посмотри бесплатный урок Лили.',
  freeButton: 'Бесплатный урок',

  programDocTitle: '{title} · видеопрограмма Лили Лесик',
  imageAlt: 'Лиля Лесик в программе «{title}»',

  // Рецепты (/recipes/, server/pages/recipes.ts)
  recipesTitle: 'Рецепты',
  recipesDocTitle: 'Рецепты Лили Лесик, нутрициолога · Lily',
  recipesDescription: 'Бесплатные рецепты Лили Лесик, нутрициолога: завтраки, обеды и ужины, закуски и десерты из простых продуктов.',
  recipesLead: 'Простые блюда, которые Лиля Лесик, нутрициолог, готовит дома для себя и семьи: из её Telegram-канала и с её тарелок. Раздел бесплатный.',
  recipeDocTitle: '{title} · рецепт Лили Лесик',
  recipeAll: 'Все рецепты',
  recipeIngredients: 'Понадобится',
  recipeSteps: 'Как готовить',
  recipeStepsVideo: 'Как готовить, Лиля показывает в видео.',
  recipeTip: 'Совет Лили.',
  recipeSourceVideo: 'Видео приготовления в Telegram-канале Лили',
  recipeSource: 'Запись в Telegram-канале Лили',
  recipeSourceInstagram: 'Видео в Instagram Лили',
  recipeMore: 'Ещё рецепты',
  recipeChannelTitle: 'Новые рецепты в Telegram',
  recipeChannelText: 'Лиля делится рецептами в своём Telegram-канале. Подпишись, чтобы не пропустить новые.',
  recipeChannelButton: 'Подписаться на канал',
  recipeCtaTitle: 'Тренировки с Лилей',
  recipeCtaText: 'Видеопрограммы для дома: около 25 минут на тренировку, каждое движение Лиля объясняет.',
  recipeCtaButton: 'Смотреть программы',
  recipeChannel: 'Telegram-канал Лили',
  recipeAuthor: 'Лиля Лесик',
  recipeTelegramText: 'Привет, Лиля! У меня вопрос.',

  // Отписка от писем-цепочек (/unsubscribe/, server/pages/unsubscribe.ts)
  unsubDocTitle: 'Отписка от писем · Lily',
  unsubDescription: 'Отписка от писем Лили Лесик.',
  unsubTitle: 'Отписаться от писем',
  unsubText:
    'Нажми «Отписаться», и письма от Лили на адрес {email} больше не будут приходить: ни советы, ни письма о твоей программе (новые тренировки, конец доступа). Код входа и письмо о покупке приходить будут. Вернуть письма можно галочкой в профиле кабинета.',
  /** Для той, кому письмо пришло на почту, которую она не оставляла (в окне оплаты почту не проверяют). */
  unsubNotYou: 'Не оставляла эту почту на lily.coach? Значит, её ввели по ошибке: нажми «Отписаться», и писем больше не будет.',
  unsubButton: 'Отписаться',
  unsubNote: 'Код входа и письмо о покупке будут приходить как раньше.',
  unsubDoneTitle: 'Готово',
  unsubDoneText: 'Ты отписалась от писем Лили. Код входа и письмо о покупке приходить будут.',
  unsubHome: 'На главную',
  unsubBadTitle: 'Ссылка не подошла',
  unsubBadText: 'Возможно, она скопирована не целиком. Напиши Лиле в Telegram, и мы отпишем тебя вручную.',
  unsubBadLink: 'Написать в Telegram',
  unsubTelegramText: 'Привет, Лиля! Хочу отписаться от писем lily.coach.',

  // Подвал
  footerLegal: 'Документы',
  terms: 'Оферта',
  privacy: 'Конфиденциальность',
  telegram: 'Telegram',
  switchLang: 'English',
  switchLangCode: 'en',
};

/** aTerm: ответ для программы со сроком доступа ({n} {unit}); aUntil: для программы с датой конца ({date}); иначе берётся a. */
type FaqText = { q: string; a: string; aTerm?: string; aUntil?: string; link?: 'telegram-russia' | 'telegram-question' };
export type Strings = typeof ru;

const en: Strings = {
  ogLocale: 'en_US',
  ogLocaleAlt: 'ru_RU',
  prefix: '/en',
  logoLabel: 'Lily, home',
  navLabel: 'Site sections',
  navPrograms: 'Programs',
  navFree: 'Free lesson',
  navRecipes: 'Recipes',
  navGift: 'Gift a program',
  navLogin: 'Sign in',
  navMenu: 'Menu',

  workoutForms: ['workout', 'workouts', 'workouts'],
  programForms: ['program', 'programs', 'programs'],
  minutes: '{n} min',
  seconds: '{n} s',
  decimal: '.',
  forever: 'lifetime access',
  accessFor: '{n} {unit} of access',
  dayForms: ['day', 'days', 'days'],
  monthForms: ['month', 'months', 'months'],
  accessUntil: 'access until {date}',
  openForms: ['{n} open now', '{n} open now', '{n} open now'],
  rollingNoteForms: [
    '{n} workout of {total} is open now.',
    '{n} workouts of {total} are open now.',
    '{n} workouts of {total} are open now.',
  ],
  rollingMore: 'New ones appear in your account as they come out.',
  rollingNext: 'The next one comes out on {date}.',
  buyPointRolling: 'New workouts appear in your account as they come out',
  rollingDays: 'New ones come out {days}.',
  rollingDaysNext: 'New ones come out {days}, the next one on {date}.',
  buyPointDays: 'New workouts come out {days}',
  monthsGen: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  oneTime: 'one-time payment',

  buy: 'Buy · {price}',
  buyShort: 'Buy',
  more: 'Details',
  morePrefix: 'About the program',
  watchPreview: 'Watch preview',
  heroNote: 'Free preview, no sign-up',
  heroTerms: 'One payment, {access}',
  heroTermsRise: '{price} until {date}, then {next} · {access}',
  heroFree: 'Free workout: {length}',
  heroLanguage: 'In Russian, without English subtitles',
  heroLanguageSubtitles: 'In Russian with English subtitles',
  heroByName: 'Lily Lesik',
  heroByText: ', trainer and nutritionist. 5+\u00a0years of practice, 360+\u00a0clients',
  playPreview: 'Watch preview, {d}',
  playChip: 'Watch · {d}',
  liveTry: 'Try it with Lily · {d}',
  liveTryAria: 'Play with sound: Lily explains the exercise, {d}',
  liveMin: '{n} min',
  liveVideoLabel: 'Lily demonstrates an exercise from the program',
  liveClose: 'Close the video',
  liveEndTitle: 'Lily explains every exercise in the same detail',
  liveAgain: 'Watch again',

  previewTitle: 'Watch the start',
  previewText: '{part}, free and without signing up.',
  previewFirstMinute: 'The first minute',
  previewMinuteHalf: 'The first 90 seconds',
  previewFirstN: 'The first {n} {unit}',
  secondForms: ['second', 'seconds', 'seconds'],
  minuteForms: ['minute', 'minutes', 'minutes'],
  previewFrameTitle: 'Preview: {title}',
  previewLoading: 'Loading video…',
  previewUnavailable: 'The preview is not available right now. Please try again later.',
  previewNetwork: 'No connection. Check your internet and tap again.',
  previewTitleEach: 'Watch a preview',
  previewTextEach: 'Workout previews are free, no sign-up needed.',
  epPreview: 'Preview · {d}',
  epPreviewAria: 'Watch preview: {title}, {d}',
  epAlt: '{title}, {d}',

  forWhomTitle: 'Who it is for',
  birthTitle: 'After birth',
  birthMeta: 'Lily answers',
  birthClearance: 'When do you need your doctor’s clearance?',
  birthAsk: 'Message Lily',
  insideTitle: 'What is inside',
  freeMark: 'free',
  lockedLabel: 'Locked, opens after purchase',
  equipment: 'What you need: {list}.',
  videoEquipment: 'What you need: {list}',

  buyTitle: 'Pay once, keep it forever',
  buyTitleTerm: 'Pay once, {n} {unit} of access',
  buyTitleUntil: 'Pay once, access until {date}',
  buyFor: 'the “{title}” program',
  priceUntil: 'until {date}, then {price}',
  priceFrom: 'from {date}',
  buyPoints: [
    'Watch on your phone, tablet or computer',
    'Sign in with your email and a code, no password',
    'The program opens right after payment',
  ],
  videoLanguage: 'The workout videos are in Russian, without English subtitles',
  videoLanguageSubtitles: 'The workout videos are in Russian with English subtitles',
  russiaPay: 'Pay by transfer from Russia',
  russiaPayTail: ' in rubles. Lily will open your access manually.',
  giftLink: 'Gift this program',
  giftTail: ': a code by email.',
  stickyLabel: 'Buy the program',
  bundleOffer: 'Or get all programs for {price} instead of {sum}',

  soon: 'Coming soon',
  soonTitle: 'This program is coming soon',
  soonInside: 'The videos are coming soon.',
  soonWrite: 'Message Lily',
  soonFree: 'Meanwhile, watch {link}: “{title}”, {length}.',
  soonFreeLink: 'Lily’s free lesson',
  waitText: 'Leave your email: we will send one email when the program opens.',
  waitEmail: 'Your email',
  waitButton: 'Tell me when it opens',

  aboutTitle: 'About Lily',
  aboutText: 'Lily Lesik is a personal trainer (Gray Institute USA, FPA) and a certified nutritionist. 5+ years of practice, 360+ clients.',
  aboutLink: 'More about Lily',
  aboutAlt: 'Lily Lesik',
  reviewsTitle: 'What clients say',
  reviewsMeta: 'Reviews of home workouts with Lily',
  reviewsAll: 'All reviews',
  reviewsMore: 'Read more',
  reviewsLess: 'Show less',

  faqTitle: 'Questions',
  faq: [
    {
      q: 'How do I get access?',
      a: 'Your account with the program opens right after payment, and you get an email. Sign in from any device with your email and a code from the email. No password needed.',
    },
    {
      q: 'Where can I watch?',
      a: 'On your phone, tablet or computer, in any browser. The videos stay yours for good, watch them as often as you like.',
      aTerm: 'On your phone, tablet or computer, in any browser. Access lasts {n} {unit} from payment, and you can watch as often as you like during that time.',
      aUntil: 'On your phone, tablet or computer, in any browser. Access lasts until {date} inclusive, and you can watch as often as you like until then.',
    },
    {
      q: 'I am in Russia. How can I pay?',
      a: 'Stripe does not accept Russian cards. Message Lily on Telegram: she will tell you how to pay and open access for you manually.',
      link: 'telegram-russia',
    },
    {
      q: 'My card is declined. What do I do?',
      a: 'Try another card, Apple Pay or Google Pay. If that does not work, message Lily on Telegram and she will help.',
      link: 'telegram-question',
    },
  ],
  faqTelegramLink: 'Message Lily on Telegram',
  askQuestion: 'Ask a question',
  askMore: 'Didn’t find your answer?',

  telegramQuestion: 'Hi Lily! I have a question about the “{title}” program.',
  telegramRussia: 'Hi Lily! I am in Russia and want to buy the “{title}” program.',
  telegramGeneral: 'Hi Lily! I have a question about the video programs.',

  indexTitle: 'Video programs',
  indexDocTitle: 'Video programs by Lily Lesik · Lily',
  indexDescription: 'Home workout programs by Lily Lesik, at your own pace. One-time card payment, sign in by email, no password. Each program page shows how long access lasts.',
  indexLead: 'Train at home with Lily, at your own pace. Pay once, each program shows how long access lasts.',
  indexLanguage: 'The videos are in Russian.',
  indexLanguageSubtitles: 'The videos are in Russian with English subtitles.',
  programsLabel: 'Programs',
  bundleTitle: 'All programs',
  bundleBoth: 'Both programs and every new one that comes out.',
  bundleMany: 'All {n} {programs} and every new one that comes out.',
  bundleInstead: 'instead of {sum}',
  freeTitle: 'Start for free',
  freeText: 'Watch the free lesson: {subtitle}.',
  freeTextWorkout: 'Try the free “{workout}” or watch the lesson: {subtitle}.',
  freeTextNoSubtitle: 'Watch Lily’s free lesson.',
  freeButton: 'Free lesson',

  programDocTitle: '{title} · video program by Lily Lesik',
  imageAlt: 'Lily Lesik in the “{title}” program',

  recipesTitle: 'Recipes',
  recipesDocTitle: 'Recipes by nutritionist Lily Lesik · Lily',
  recipesDescription: 'Free recipes by nutritionist Lily Lesik: breakfasts, lunch and dinner, snacks and desserts made from simple ingredients.',
  recipesLead: 'Simple dishes that nutritionist Lily Lesik cooks at home for herself and her family, from her Telegram channel and her own plates. This section is free.',
  recipeDocTitle: '{title} · a recipe by Lily Lesik',
  recipeAll: 'All recipes',
  recipeIngredients: 'Ingredients',
  recipeSteps: 'Method',
  recipeStepsVideo: 'Lily shows how to make it in the video.',
  recipeTip: 'Lily’s tip.',
  recipeSourceVideo: 'Cooking video in Lily’s Telegram channel (in Russian)',
  recipeSource: 'Post in Lily’s Telegram channel (in Russian)',
  recipeSourceInstagram: 'Video on Lily’s Instagram (in Russian)',
  recipeMore: 'More recipes',
  recipeChannelTitle: 'New recipes on Telegram',
  recipeChannelText: 'Lily shares recipes in her Telegram channel (in Russian). Subscribe so you don’t miss new ones.',
  recipeChannelButton: 'Subscribe to the channel',
  recipeCtaTitle: 'Work out with Lily',
  recipeCtaText: 'Home video programs: about 25 minutes per workout, and Lily explains every move.',
  recipeCtaButton: 'See the programs',
  recipeChannel: 'Lily’s Telegram channel',
  recipeAuthor: 'Lily Lesik',
  recipeTelegramText: 'Hi Lily! I have a question.',

  unsubDocTitle: 'Unsubscribe · Lily',
  unsubDescription: 'Unsubscribe from Lily Lesik’s emails.',
  unsubTitle: 'Unsubscribe from emails',
  unsubText:
    'Press “Unsubscribe” and emails from Lily to {email} will stop: both tips and emails about your program (new workouts, access ending). Sign-in codes and purchase emails will still arrive. You can turn emails back on with the checkbox in your account profile.',
  unsubNotYou: 'Did not leave this email on lily.coach? Someone entered it by mistake: press “Unsubscribe” and the emails will stop.',
  unsubButton: 'Unsubscribe',
  unsubNote: 'Sign-in codes and purchase emails will still arrive.',
  unsubDoneTitle: 'Done',
  unsubDoneText: 'You have unsubscribed from Lily’s emails. Sign-in codes and purchase emails will still arrive.',
  unsubHome: 'Home',
  unsubBadTitle: 'This link does not work',
  unsubBadText: 'It may not have been copied in full. Message Lily on Telegram and we will unsubscribe you by hand.',
  unsubBadLink: 'Message on Telegram',
  unsubTelegramText: 'Hi Lily! I would like to unsubscribe from the lily.coach emails.',

  footerLegal: 'Legal',
  terms: 'Terms',
  privacy: 'Privacy',
  telegram: 'Telegram',
  switchLang: 'Русский',
  switchLangCode: 'ru',
};

export const STRINGS: Record<Lang, Strings> = { ru, en };

export function fmt(str: string, vars: Record<string, string | number>): string {
  return str.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : ''));
}

export function loc(obj: Localized | undefined | null, lang: Lang): string {
  if (!obj) return '';
  return (lang === 'en' ? obj.en : obj.ru) || obj.ru || '';
}

export function locList(obj: LocalizedList | undefined, lang: Lang): string[] {
  if (!obj) return [];
  const list = lang === 'en' ? obj.en : obj.ru;
  return list && list.length ? list : obj.ru;
}

/** RU: 1 тренировка, 2 тренировки, 5 тренировок. EN: forms[0] для 1, иначе forms[1]. */
export function plural(n: number, forms: string[], lang: Lang): string {
  if (lang === 'en') return n === 1 ? forms[0] : forms[1];
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return forms[0];
  if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return forms[1];
  return forms[2];
}

/** 1346 → «22 мин», 90 → «1,5 мин» (EN «1.5 min»), 40 → «40 с». Как в кабинете. */
export function duration(sec: number, lang: Lang): string {
  const t = STRINGS[lang];
  if (sec < 60) return fmt(t.seconds, { n: Math.round(sec) });
  const min = sec / 60;
  const frac = min - Math.floor(min);
  if (min < 10 && frac >= 0.25 && frac < 0.75) return fmt(t.minutes, { n: `${Math.floor(min)}${t.decimal}5` });
  return fmt(t.minutes, { n: Math.round(min) });
}

/** €39, €39,90 (EN €39.90), 3900 ₽. Как в кабинете и buy.js. */
export function formatPrice(p: Price | null | undefined, lang: Lang): string {
  if (!p) return '';
  const value = p.amount / 100;
  const num = value % 1 === 0 ? String(value) : value.toFixed(2).replace('.', STRINGS[lang].decimal);
  const sym = ({ eur: '€', usd: '$', rub: '₽' } as Record<string, string>)[p.currency.toLowerCase()];
  if (sym === '₽') return `${num} ₽`;
  return sym ? `${sym}${num}` : `${num} ${p.currency.toUpperCase()}`;
}

/** Цена для schema.org: «39.00». */
export function schemaPrice(p: Price): string {
  return (p.amount / 100).toFixed(2);
}

/** «Первые полторы минуты», «Первая минута», «Первые 40 секунд». */
export function previewPart(sec: number, lang: Lang): string {
  const t = STRINGS[lang];
  if (sec < 55) {
    const n = Math.round(sec);
    return fmt(t.previewFirstN, { n, unit: plural(n, t.secondForms, lang) });
  }
  if (sec <= 65) return t.previewFirstMinute;
  if (sec <= 100) return t.previewMinuteHalf;
  const n = Math.round(sec / 60);
  return fmt(t.previewFirstN, { n, unit: plural(n, t.minuteForms, lang) });
}

export function telegramLink(text: string): string {
  return `${TELEGRAM}?text=${encodeURIComponent(text)}`;
}

/** «31 января» (EN «31 January») из даты каталога «2027-01-31»; год не пишем, челлендж идёт сейчас. */
export function dayMonth(date: string, lang: Lang): string {
  const [, m, d] = date.split('-').map(Number);
  return `${d} ${STRINGS[lang].monthsGen[m - 1]}`;
}

/** «до 10 января, потом €89» (EN «until 10 January, then €89»), пока объявленное повышение цены впереди; иначе пусто. */
export function priceRiseNote(cat: CatalogCategory, lang: Lang): string {
  const rise = priceRise(cat);
  return rise ? fmt(STRINGS[lang].priceUntil, { date: dayMonth(rise.until, lang), price: formatPrice(rise.price, lang) }) : '';
}

/**
 * Цена после срока, зачёркнутая рядом с ценой сейчас (Михаил 25.12.2026: «зачёркивай»), готовым HTML; без объявленного
 * повышения пусто. Это цена, которая будет, а не которая была: строка рядом («до 10 января, потом €89») и скрытая
 * подпись для экранного диктора («с 11 января») говорят это прямо. После даты зачёркнутой цены нет.
 */
export function priceWasHtml(cat: CatalogCategory, lang: Lang): string {
  const rise = priceRise(cat);
  if (!rise) return '';
  const from = fmt(STRINGS[lang].priceFrom, { date: dayMonth(nextDay(rise.until), lang) });
  return `<s class="prg-price-was"><span class="visually-hidden">${esc(from)} </span>${esc(formatPrice(rise.price, lang))}</s>`;
}

/** Цена словами письма и справки: «€69 до 10 января, потом €89», после даты и без повышения просто «€89». */
export function priceWithRise(cat: CatalogCategory, lang: Lang): string {
  const note = priceRiseNote(cat, lang);
  return formatPrice(cat.price, lang) + (note ? ` ${note}` : '');
}

/** «31 октября 2024» (EN «31 October 2024») из даты «2024-10-31». */
export function dayMonthYear(date: string, lang: Lang): string {
  return `${dayMonth(date, lang)} ${date.slice(0, 4)}`;
}

/**
 * «доступ до 31 января» для программы с датой конца (accessUntil), «доступ 2 месяца» или «доступ 30 дней»
 * (EN «2 months of access», «30 days of access») для программы со сроком, иначе «доступ навсегда».
 */
export function accessText(
  cat: { accessMonths?: number | null; accessDays?: number | null; accessUntil?: string | null },
  lang: Lang,
): string {
  const t = STRINGS[lang];
  if (cat.accessUntil) return fmt(t.accessUntil, { date: dayMonth(cat.accessUntil, lang) });
  const term = accessTerm(cat);
  return term ? fmt(t.accessFor, accessVars(term, lang)) : t.forever;
}

/** Подстановки {n} {unit} для текстов про срок: 2 «месяца», 30 «дней». */
export function accessVars(term: AccessTerm, lang: Lang): Record<string, string | number> {
  const t = STRINGS[lang];
  return { n: term.n, unit: plural(term.n, term.unit === 'month' ? t.monthForms : t.dayForms, lang) };
}
