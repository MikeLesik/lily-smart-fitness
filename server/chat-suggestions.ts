import { isComingSoon, publishedCategories, type CatalogCategory } from './catalog';
import type { ChatContext } from './chat';

/**
 * Готовые вопросы под приветствием в окне чата: три или четыре, по странице, с которой окно открыли,
 * и по тому, что уже есть у посетительницы. Нажатие отправляет вопрос как свой.
 * Тексты черновые (RU на «ты»), до согласования с Лилей.
 */

function owns(ctx: ChatContext, slug: string): boolean {
  return ctx.entitlements.some((e) => e.scope === slug || e.scope === 'all');
}

function freeReady(): boolean {
  const free = publishedCategories().find((c) => c.free);
  return Boolean(free) && !isComingSoon(free as CatalogCategory);
}

const RU = {
  equipment: 'Что нужно для тренировок?',
  beginner: 'Подойдёт ли новичку?',
  upcoming: 'Когда выйдут остальные тренировки?',
  length: 'Сколько длится тренировка?',
  russia: 'Как оплатить из России?',
  access: 'На сколько открывается доступ?',
  whenOpens: 'Когда откроется программа?',
  inside: 'Что будет внутри?',
  free: 'Что в бесплатном уроке?',
  start: 'С чего начать?',
  myAccess: 'До какого числа мой доступ?',
  devices: 'Как смотреть на другом устройстве?',
  choose: 'Какую программу выбрать?',
  coaching: 'Чем сопровождение отличается от программ?',
  receipt: 'Где мой чек?',
  lily: 'Как задать вопрос Лиле лично?',
  code: 'Не приходит код для входа',
  afterFree: 'Что смотреть после бесплатного урока?',
};

const EN: typeof RU = {
  equipment: 'What do I need for the workouts?',
  beginner: 'Is it suitable for beginners?',
  upcoming: 'When do the other workouts come out?',
  length: 'How long is a workout?',
  russia: 'How long do I keep access?',
  access: 'How long do I keep access?',
  whenOpens: 'When will the program open?',
  inside: 'What will be inside?',
  free: 'What is in the free lesson?',
  start: 'Where do I start?',
  myAccess: 'Until when do I have access?',
  devices: 'How do I watch on another device?',
  choose: 'Which program should I choose?',
  coaching: 'How is coaching different from the programs?',
  receipt: 'Where is my receipt?',
  lily: 'How do I ask Lily personally?',
  code: 'The sign-in code does not arrive',
  afterFree: 'What should I watch after the free lesson?',
};

export function chatSuggestions(ctx: ChatContext): string[] {
  const t = ctx.lang === 'en' ? EN : RU;
  const free = freeReady();
  let keys: Array<keyof typeof RU>;
  const cat = ctx.program;
  if (ctx.page === 'program' && cat) {
    if (owns(ctx, cat.slug)) keys = ['start', cat.rolling ? 'upcoming' : 'length', 'myAccess', 'devices'];
    else if (isComingSoon(cat)) keys = ['whenOpens', 'inside', 'beginner', ...(free ? (['free'] as const) : [])];
    else keys = ['equipment', 'beginner', cat.rolling ? 'upcoming' : 'length', ctx.lang === 'en' ? 'access' : 'russia'];
  } else if (ctx.page === 'account') {
    keys = ctx.loggedIn ? ['start', 'devices', 'receipt', 'lily'] : ['code', 'choose', 'lily'];
  } else if (ctx.page === 'free') {
    keys = ['free', 'afterFree', 'choose'];
  } else {
    keys = ['choose', 'coaching', ctx.lang === 'en' ? 'access' : 'russia', ...(free ? (['free'] as const) : [])];
  }
  return [...new Set(keys.map((k) => t[k]))].slice(0, 4);
}
