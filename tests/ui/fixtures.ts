// Ответы сервера для тестов кабинета. Форма каталога повторяет publicCatalog() из server/catalog.ts
// (без provider и providerVideoId, с kind и client), форма /api/me повторяет functions/api/me.ts.

export interface Localized {
  ru: string;
  en: string;
}

export interface FxVideo {
  id: string;
  title: Localized;
  description: Localized | null;
  equipment: Localized | null;
  durationSec: number | null;
  /** День выхода будущей тренировки «ГГГГ-ММ-ДД»; в ответе сервера до 04.12.2026 поля нет. */
  releaseDate?: string | null;
  /** В ответе сервера до 01.12.2026 поля нет: см. withoutKind. */
  kind?: string;
  preview: boolean;
  previewOf: string | null;
  warmup: boolean;
  intro: boolean;
  cover: string | null;
  /** Языки субтитров; в ответе сервера до 06.12.2026 поля нет. */
  captions?: string[];
  /** Горизонтальное видео 16:9; в ответе сервера до 25.12.2026 поля нет (тогда решает landscape программы). */
  landscape?: boolean;
  ready: boolean;
}

export interface FxCategory {
  slug: string;
  title: Localized;
  subtitle: Localized | null;
  cover: string | null;
  free: boolean;
  price: { amount: number; currency: string } | null;
  accessDays: number | null;
  accessUntil: string | null;
  landscape: boolean;
  rolling: boolean;
  /** Дни выхода новых тренировок; в ответе сервера до 04.12.2026 поля нет. */
  releaseDays?: Localized | null;
  comingSoon: boolean;
  videos: FxVideo[];
}

export interface FxCatalog {
  client?: number;
  categories: FxCategory[];
  bundles: unknown[];
}

export interface FxEntitlement {
  scope: string;
  source: string;
  expiresAt: number | null;
}

export interface FxOrder {
  id: string;
  number: string;
  scope: string;
  title: Localized | null;
  amount: number;
  currency: string;
  status: string;
  createdAt: number;
}

export interface FxMe {
  /**
   * marketingConsent: галочка «Письма от Лили» в профиле; в ответе сервера до 06.12.2026 поля нет.
   * leadVideo: бесплатное видео, за которым пришла (страница /free/<slug>/); в ответе сервера до 28.12.2026 поля нет.
   */
  user: { id: string; email: string; locale: string; marketingConsent?: boolean; unsubscribed?: boolean; leadVideo?: string | null } | null;
  entitlements: FxEntitlement[];
  expired: { scope: string; expiresAt: number }[];
  orders: FxOrder[];
}

export function video(id: string, title: Localized, over: Partial<FxVideo> = {}): FxVideo {
  return {
    id,
    title,
    description: null,
    equipment: null,
    durationSec: 600,
    kind: 'workout',
    preview: false,
    previewOf: null,
    warmup: false,
    intro: false,
    cover: null,
    ready: true,
    ...over,
  };
}

/** Место под будущую тренировку программы, которая выходит частями: видео ещё не загружено. */
function upcoming(id: string, n: number): FxVideo {
  return video(id, { ru: `Тренировка ${n}`, en: `Workout ${n}` }, { durationSec: null, ready: false });
}

/** «Круглые ягодицы»: горизонтальное видео, выходит частями, доступ до даты; порядок видео как в content/catalog.json. */
export function glutes(): FxCategory {
  return {
    slug: 'glutes',
    title: { ru: 'Круглые ягодицы', en: 'Round glutes' },
    subtitle: { ru: 'Челлендж с резинкой и гантелью', en: 'A challenge with a band and a dumbbell' },
    cover: '/assets/images/programs/glutes.jpg',
    free: false,
    price: { amount: 6900, currency: 'eur' },
    accessDays: null,
    accessUntil: '2027-01-31',
    landscape: true,
    rolling: true,
    comingSoon: false,
    videos: [
      video('glutes-breathing', { ru: 'Как дышать', en: 'How to breathe' }, {
        kind: 'intro',
        intro: true,
        durationSec: 51,
        cover: '/assets/images/programs/glutes/breathing.jpg',
      }),
      video('glutes-warmup', { ru: 'Разминка', en: 'Warm-up' }, {
        kind: 'warmup',
        warmup: true,
        durationSec: 336,
        equipment: { ru: 'коврик', en: 'a mat' },
        cover: '/assets/images/programs/glutes/warmup.jpg',
      }),
      video('glutes-01-preview', { ru: 'Тренировка 1: превью', en: 'Workout 1: preview' }, {
        kind: 'preview',
        preview: true,
        previewOf: 'glutes-01',
        durationSec: 31,
        cover: '/assets/images/programs/glutes/01.jpg',
      }),
      video('glutes-01', { ru: 'Тренировка 1', en: 'Workout 1' }, {
        durationSec: 1570,
        equipment: { ru: 'резинка и гантель', en: 'a resistance band and a dumbbell' },
        cover: '/assets/images/programs/glutes/01.jpg',
      }),
      upcoming('glutes-02', 2),
      upcoming('glutes-03', 3),
      upcoming('glutes-04', 4),
    ],
  };
}

/** «Послеродовое восстановление»: обычная программа, две тренировки с превью, доступ 30 дней. */
export function postpartum(): FxCategory {
  return {
    slug: 'postpartum',
    title: { ru: 'Послеродовое восстановление', en: 'Postpartum recovery' },
    subtitle: { ru: 'Стопы, спина, руки и ягодицы', en: 'Feet, back, arms and glutes' },
    cover: '/assets/images/programs/postpartum.jpg',
    free: false,
    price: { amount: 6900, currency: 'eur' },
    accessDays: 30,
    accessUntil: null,
    landscape: false,
    rolling: false,
    comingSoon: false,
    videos: [
      video('postpartum-01-preview', { ru: 'Тренировка для стоп: превью', en: 'Foot workout: preview' }, {
        kind: 'preview',
        preview: true,
        previewOf: 'postpartum-01',
        durationSec: 30,
        cover: '/assets/images/programs/postpartum/01.jpg',
      }),
      video('postpartum-01', { ru: 'Тренировка для стоп', en: 'Foot workout' }, {
        durationSec: 878,
        cover: '/assets/images/programs/postpartum/01.jpg',
      }),
      video('postpartum-02', { ru: 'Подвижность спины и таза', en: 'Back and pelvis mobility' }, {
        durationSec: 1330,
        cover: '/assets/images/programs/postpartum/02.jpg',
      }),
    ],
  };
}

export function freeLesson(): FxCategory {
  return {
    slug: 'free',
    title: { ru: 'Бесплатный урок', en: 'Free lesson' },
    subtitle: { ru: 'Почему живот не уходит после родов', en: 'Why the belly stays after giving birth' },
    cover: '/assets/images/programs/free.jpg',
    free: true,
    price: null,
    accessDays: null,
    accessUntil: null,
    landscape: false,
    rolling: false,
    comingSoon: false,
    videos: [
      video('free-01', { ru: 'Диастаз: 3 причины', en: 'Diastasis: 3 causes' }, {
        durationSec: 64,
        cover: '/assets/images/programs/free/01.jpg',
      }),
    ],
  };
}

/** Каталог, как его отдаёт /api/catalog. client по умолчанию нет: кабинет тогда версию не сверяет. */
export function catalog(over: Partial<FxCatalog> = {}): FxCatalog {
  return { categories: [postpartum(), glutes(), freeLesson()], bundles: [], ...over };
}

/** Тот же каталог, каким его отдавал сервер до появления kind: только флаги preview, warmup, intro. */
export function withoutKind(cat: FxCatalog): FxCatalog {
  return {
    ...cat,
    categories: cat.categories.map((c) => ({
      ...c,
      videos: c.videos.map((v) => {
        const copy = { ...v };
        delete copy.kind;
        return copy;
      }),
    })),
  };
}

export const USER = { id: 'u_1', email: 'anna@example.com', locale: 'ru' };

/** Конец 31 января 2027 по времени Мадрида: до этого дня открыта программа glutes. */
export const GLUTES_UNTIL = 1801436399;

export function me(over: Partial<FxMe> = {}): FxMe {
  return { user: USER, entitlements: [], expired: [], orders: [], ...over };
}

export const GUEST: FxMe = { user: null, entitlements: [], expired: [], orders: [] };

/** Действующее право. source: 'stripe' (оплата), 'manual' (выдано в админке) или 'free'. */
export function owns(scope: string, expiresAt: number | null = null, source = 'stripe'): FxEntitlement {
  return { scope, source, expiresAt };
}

export function order(scope: string, title: Localized, over: Partial<FxOrder> = {}): FxOrder {
  return {
    id: 'a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
    number: 'A1B2-C3D4',
    scope,
    title,
    amount: 6900,
    currency: 'eur',
    status: 'paid',
    createdAt: 1796119200,
    ...over,
  };
}
