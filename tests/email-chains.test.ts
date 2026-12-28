// Письма-цепочки (этап B1 плана docs/PLAN-DEC-2026.md): server/email-chains.ts, sendLetter в server/email.ts,
// часы в functions/api/health.ts. Время передаётся в runEmailChains третьим аргументом; Resend подменяется.
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import emails from '../content/emails.json';
import { onRequestGet as health } from '../functions/api/health';
import { onRequestGet as loginByLink } from '../functions/api/auth/link';
import {
  LETTERS,
  chainsEnabled,
  dueLetters,
  isPersonal,
  leadProgram,
  letterKind,
  recipeOrder,
  renderLetter,
  runEmailChains,
  sampleVars,
  unsubscribeUrl,
  type LetterKey,
} from '../server/email-chains';
import { setCatalogForTests, type Catalog } from '../server/catalog';
import { accessText, duration, priceWithRise } from '../server/pages/i18n';
import { PROGRAM_REVIEWS } from '../server/pages/reviews';
import type { Env } from '../server/env';
import fixture from './fixtures/catalog.json';
import { call } from './helpers';

const DAY = 86400;
const HOUR = 3600;
/** Опорное время: 10 января 2027, 09:00 UTC. */
const T0 = Date.UTC(2027, 0, 10, 9) / 1000;
const ORIGIN = 'https://lily.coach';
const ON = { APP_ENV: 'production', EMAIL_CHAINS: 'on', RESEND_API_KEY: 're_test' } as Partial<Env>;

interface Sent {
  to: string[];
  subject: string;
  text: string;
  html: string;
  headers?: Record<string, string>;
}

let sent: Sent[] = [];
let resendStatus = 200;
let restore: (() => void) | null = null;

beforeEach(async () => {
  for (const table of ['email_log', 'known_videos', 'rate_limits', 'progress', 'entitlements', 'gifts', 'orders', 'sessions', 'users']) {
    await env.DB.prepare(`DELETE FROM ${table}`).run();
  }
  sent = [];
  resendStatus = 200;
  const original = globalThis.fetch;
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input as RequestInfo, init);
    if (new URL(req.url).hostname !== 'api.resend.com') return original(input as RequestInfo, init);
    if (resendStatus !== 200) return new Response(JSON.stringify({ message: 'down' }), { status: resendStatus });
    sent.push(await req.json());
    return new Response(JSON.stringify({ id: 'mail' }), { status: 200 });
  });
  restore = () => spy.mockRestore();
});

afterEach(() => {
  // Ни в одном ушедшем письме не осталось незаполненной подстановки
  for (const s of sent) expect(`${s.subject}\n${s.text}\n${s.html}`).not.toMatch(/\{\w+\}/);
  restore?.();
  restore = null;
  setCatalogForTests(fixture as unknown as Catalog);
});

const run = (now: number, extra: Partial<Env> = {}) => runEmailChains({ ...(env as unknown as Env), ...ON, ...extra } as Env, ORIGIN, now);

let counter = 0;

interface UserOpts {
  consent?: boolean;
  consentAt?: number | null;
  locale?: 'ru' | 'en';
  unsubscribedAt?: number | null;
  /** false = почта не подтверждена кодом (verified_at NULL) */
  verified?: boolean;
}

async function user(opts: UserOpts = {}): Promise<{ id: string; email: string }> {
  counter += 1;
  const id = crypto.randomUUID();
  const email = `chain-${counter}@example.com`;
  await env.DB.prepare(
    `INSERT INTO users (id, email, locale, marketing_consent, consent_at, consent_source, unsubscribed_at, verified_at, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0)`,
  )
    .bind(id, email, opts.locale ?? 'ru', opts.consent ? 1 : 0, opts.consentAt ?? null, opts.consent ? 'free' : null, opts.unsubscribedAt ?? null, opts.verified === false ? null : 1)
    .run();
  return { id, email };
}

async function right(
  userId: string,
  scope: string,
  source: 'stripe' | 'manual' | 'free',
  createdAt: number,
  opts: { expiresAt?: number | null; status?: 'active' | 'revoked' } = {},
): Promise<string> {
  const id = crypto.randomUUID();
  await env.DB.prepare('INSERT INTO entitlements (id, user_id, scope, source, status, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(id, userId, scope, source, opts.status ?? 'active', opts.expiresAt ?? null, createdAt)
    .run();
  return id;
}

/** Лид бесплатного урока с галочкой: право free и согласие в момент at. */
async function lead(at: number, opts: UserOpts = {}) {
  const u = await user({ consent: true, consentAt: at, ...opts });
  await right(u.id, 'free', 'free', at);
  return u;
}

/** Купившая программу: заказ и право stripe в момент at (срок как у программы в фикстуре). */
async function buyer(scope: string, at: number, opts: UserOpts & { expiresAt?: number | null; status?: 'active' | 'revoked' } = {}) {
  const u = await user(opts);
  const orderId = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO orders (id, user_id, email, stripe_session_id, amount, currency, items, status, created_at)
     VALUES (?, ?, ?, ?, 5900, 'eur', ?, 'paid', ?)`,
  )
    .bind(orderId, u.id, u.email, `cs_test_${orderId}`, JSON.stringify([scope]), at)
    .run();
  const expiresAt = opts.expiresAt !== undefined ? opts.expiresAt : scope === 'postpartum' ? at + 30 * DAY : null;
  const rightId = await right(u.id, scope, 'stripe', at, { expiresAt, status: opts.status });
  return { ...u, rightId };
}

async function progress(userId: string, videoId: string, completed = false) {
  await env.DB.prepare('INSERT INTO progress (user_id, video_id, seconds, completed, updated_at) VALUES (?, ?, 60, ?, 0)')
    .bind(userId, videoId, completed ? 1 : 0)
    .run();
}

async function logged(userId: string): Promise<Record<string, number>> {
  const { results } = await env.DB.prepare('SELECT letter, sent_at FROM email_log WHERE user_id = ? ORDER BY sent_at').bind(userId).all<{ letter: string; sent_at: number }>();
  return Object.fromEntries(results.map((r) => [r.letter, r.sent_at]));
}

async function logCount(): Promise<number> {
  return (await env.DB.prepare('SELECT COUNT(*) AS n FROM email_log').first<{ n: number }>())!.n;
}

/** Ключ письма с рецептом: 0 это письмо второго дня, дальше недельные (порядок рецептов в цепочке, recipeOrder). */
const recipeKey = (n: number) => `lead-recipe:${recipeOrder()[n].slug}`;

/**
 * Первая неделя при запусках раз в 12 часов (1-й, 13-й, 25-й час…): письмо каждый день.
 * first и story: общие письма или письма для пришедшей за тренировкой.
 */
const weekOne = (first = 'lead-1', story = 'lead-2', firstAt = T0 + 25 * HOUR): Record<string, number> => ({
  [first]: firstAt,
  // с 26.12.2026 письма идут через день (дни 1, 3, 5, 7, 9, 11, 13), письмо о программе стоит третьим
  [recipeKey(0)]: T0 + 73 * HOUR,
  'lead-3': T0 + 121 * HOUR,
  [story]: T0 + 169 * HOUR,
  'lead-review': T0 + 217 * HOUR,
  'lead-faq': T0 + 265 * HOUR,
  'lead-4': T0 + 313 * HOUR,
});

/**
 * Ссылки входа без кода (с 28.12.2026 ими идут ссылки в кабинет в письмах заявке) заменяет адресом, на который они
 * ведут: так проверки «куда ведёт кнопка» читаются как раньше. Саму ссылку входа сверяют тесты в конце файла.
 */
const direct = (text: string) =>
  text.replace(/https:\/\/lily\.coach\/api\/auth\/link\?u=[^&\s"]+&e=\d+&t=[0-9a-f]{32}&next=([^\s"<]+)/g, (_m, next: string) => ORIGIN + decodeURIComponent(next));

const subjectOf = (letter: LetterKey, locale: 'ru' | 'en' = 'ru') =>
  renderLetter(letter, locale, sampleVars(letter, locale), ORIGIN, `${ORIGIN}/unsubscribe/?u=x&t=y`).subject;

/** Каталог, где «Послеродовое восстановление» выходит частями: тренировки 6 и 7 ещё не готовы. */
function rollingPostpartum(ready = 5): Catalog {
  const c = structuredClone(fixture) as unknown as Catalog;
  const p = c.categories.find((x) => x.slug === 'postpartum')!;
  p.rolling = true;
  p.videos.forEach((v) => {
    const n = Number(/^postpartum-0(\d)$/.exec(v.id)?.[1] ?? 0);
    if (n > ready) {
      v.providerVideoId = null;
      v.durationSec = null;
    }
  });
  return c;
}

/** Каталог, где в бесплатном разделе рядом с уроком лежит короткая тренировка (как free-02 в настоящем каталоге). */
function withFreeWorkout(): Catalog {
  const c = structuredClone(fixture) as unknown as Catalog;
  const free = c.categories.find((x) => x.free)!;
  free.videos.push({
    ...free.videos[0],
    id: 'free-02',
    title: { ru: 'Тренировка для ягодиц', en: 'Glutes workout' },
    description: { ru: 'Опора стопы и раскрытие таза у стены.', en: 'Foot placement and a hip opener at the wall.' },
    equipment: { ru: 'стена для опоры', en: 'a wall for support' },
    durationSec: 301,
    landscape: true,
    captions: ['en'],
  });
  return c;
}

/** Лид, пришедший за бесплатной тренировкой: страница /free/glutes/ записала её id в users.lead_video. */
async function workoutLead(at: number, opts: UserOpts = {}, video = 'free-02') {
  const u = await lead(at, opts);
  await env.DB.prepare('UPDATE users SET lead_video = ? WHERE id = ?').bind(video, u.id).run();
  return u;
}

describe('письма после бесплатной тренировки (lead-1-workout, lead-2-workout)', () => {
  it('пришедшей за тренировкой первые два письма свои, про тренировку; дальше общие о программе', async () => {
    setCatalogForTests(withFreeWorkout());
    const u = await workoutLead(T0);
    for (let h = 1; h <= 14 * 24; h += 12) await run(T0 + h * HOUR);
    expect(await logged(u.id)).toEqual(weekOne('lead-1-workout', 'lead-2-workout'));
    expect(sent[0].subject).toBe('Твоя бесплатная тренировка ждёт в кабинете');
    expect(sent[0].text).toContain('«Тренировка для ягодиц»');
    expect(sent[0].text).toContain('5\u00a0мин');
    expect(sent[0].text).toContain('стена для опоры');
    // Кнопка ведёт сразу на тренировку в кабинете; метка письма стоит до решётки
    expect(direct(sent[0].text)).toContain(`${ORIGIN}/account/?utm_source=email&utm_medium=chain&utm_campaign=lead-1-workout#/v/free-02`);
    // Пятый день: письмо о программе; седьмой: история Лили без ссылки на статью о животе после родов
    expect(sent[2].subject).toBe(subjectOf('lead-3'));
    expect(sent[3].subject).toBe(subjectOf('lead-2'));
    expect(sent[3].text).not.toContain('/articles/');
    expect(sent[3].text).toContain(`${ORIGIN}/?utm_source=email&utm_medium=chain&utm_campaign=lead-2-workout#about`);
  });

  it('английской лиду письма о тренировке по-английски, со словом о субтитрах', async () => {
    setCatalogForTests(withFreeWorkout());
    await workoutLead(T0, { locale: 'en' });
    await run(T0 + DAY + 60);
    expect(sent[0].subject).toBe('Your free workout is waiting in your account');
    expect(sent[0].text).toContain('“Glutes workout”');
    expect(sent[0].text).toContain('English subtitles');
    expect(direct(sent[0].text)).toContain(`${ORIGIN}/en/account/?utm_source=email&utm_medium=chain&utm_campaign=lead-1-workout#/v/free-02`);
  });

  it('у тренировки нет английских субтитров: английское письмо о них не говорит', async () => {
    const c = withFreeWorkout();
    c.categories.find((x) => x.free)!.videos[1].captions = [];
    setCatalogForTests(c);
    await workoutLead(T0, { locale: 'en' });
    await run(T0 + DAY + 60);
    expect(sent[0].text).toContain('The workout is in Russian.');
    expect(sent[0].text).not.toContain('subtitles');
  });

  it('второе письмо о тренировке повторяет историю Лили из lead-2 слово в слово, кроме последнего абзаца и кнопки', () => {
    const all = emails as unknown as Record<string, Record<'ru' | 'en', { subject: string; paragraphs: string[]; button: { href: string } }>>;
    for (const locale of ['ru', 'en'] as const) {
      const story = all['lead-2'][locale];
      const twin = all['lead-2-workout'][locale];
      expect(twin.subject).toBe(story.subject);
      expect(twin.paragraphs.slice(0, 3)).toEqual(story.paragraphs.slice(0, 3));
      expect(JSON.stringify(twin)).not.toMatch(/articles|живот|belly/);
    }
  });

  it('пришедшей за уроком письма прежние, и когда тренировка в разделе есть', async () => {
    setCatalogForTests(withFreeWorkout());
    const u = await lead(T0);
    await run(T0 + DAY + 60);
    expect(Object.keys(await logged(u.id))).toEqual(['lead-1']);
    expect(sent[0].subject).toBe(subjectOf('lead-1'));
  });

  it('тренировки в каталоге уже нет или она не готова: уходят общие письма', async () => {
    const gone = await workoutLead(T0);
    await run(T0 + DAY + 60);
    expect(Object.keys(await logged(gone.id))).toEqual(['lead-1']);

    const c = withFreeWorkout();
    c.categories.find((x) => x.free)!.videos[1].providerVideoId = null;
    setCatalogForTests(c);
    const unready = await workoutLead(T0);
    await run(T0 + DAY + 120);
    expect(Object.keys(await logged(unready.id))).toEqual(['lead-1']);
  });

  it('первое письмо у женщины одно: после общего письмо о тренировке не уходит, второе идёт уже своё', async () => {
    setCatalogForTests(withFreeWorkout());
    const u = await lead(T0);
    await run(T0 + DAY + 60);
    await env.DB.prepare('UPDATE users SET lead_video = ? WHERE id = ?').bind('free-02', u.id).run();
    // Окно первого письма открыто до 4-го дня, но одно первое письмо она уже получила: на третий день идёт рецепт
    await run(T0 + 3 * DAY + 120);
    expect(Object.keys(await logged(u.id))).toEqual(['lead-1', recipeKey(0)]);
    await run(T0 + 5 * DAY + 180);
    expect(Object.keys(await logged(u.id))).toEqual(['lead-1', recipeKey(0), 'lead-3']);
    await run(T0 + 7 * DAY + 240);
    expect(Object.keys(await logged(u.id))).toEqual(['lead-1', recipeKey(0), 'lead-3', 'lead-2-workout']);
    for (let d = 8; d <= 15; d++) await run(T0 + d * DAY + 300);
    const keys = Object.keys(await logged(u.id));
    expect(keys).not.toContain('lead-1-workout');
    expect(keys).not.toContain('lead-2');
  });
});

describe('письма после бесплатного урока (lead-*)', () => {
  it('лид с галочкой получает lead-1 через сутки, раньше нет', async () => {
    const u = await lead(T0);
    expect(await run(T0 + 23 * HOUR)).toEqual({ sent: 0, failed: 0 });
    expect(await run(T0 + DAY + 60)).toEqual({ sent: 1, failed: 0 });
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toEqual([u.email]);
    expect(sent[0].subject).toBe(subjectOf('lead-1'));
    expect(direct(sent[0].text)).toContain(`${ORIGIN}/account/?utm_source=email&utm_medium=chain&utm_campaign=lead-1`);
    expect(Object.keys(await logged(u.id))).toEqual(['lead-1']);
  });

  it('lead-1 называет урок по названию его видео, а не по подзаголовку раздела', async () => {
    const c = withFreeWorkout();
    const free = c.categories.find((x) => x.free)!;
    free.title = { ru: 'Бесплатные видео', en: 'Free videos' };
    free.subtitle = { ru: 'Урок о диастазе и тренировка для ягодиц', en: 'A lesson on diastasis and a glutes workout' };
    setCatalogForTests(c);
    await lead(T0);
    await lead(T0, { locale: 'en' });
    await run(T0 + DAY + 60);
    const ru = sent.find((s) => s.subject === 'Твой бесплатный урок ждёт в кабинете')!;
    const en = sent.find((s) => s.subject === 'Your free lesson is waiting in your account')!;
    expect(ru.text).toContain('бесплатный урок «Диастаз: 3 причины»');
    expect(ru.text).not.toContain('тренировка для ягодиц');
    expect(en.text).toContain('the free lesson “Diastasis: 3 causes”');
  });

  it('без галочки и после отписки писем нет', async () => {
    const noConsent = await user({ consent: false });
    await right(noConsent.id, 'free', 'free', T0);
    await lead(T0, { unsubscribedAt: T0 + HOUR });
    for (let d = 1; d <= 12; d++) await run(T0 + d * DAY + 60);
    expect(sent).toHaveLength(0);
    expect(await logCount()).toBe(0);
  });

  it('лид, который не ввёл код из письма, получает все письма в те же дни', async () => {
    const u = await lead(T0, { verified: false });
    expect(await run(T0 + 23 * HOUR)).toEqual({ sent: 0, failed: 0 });
    for (let h = 1; h <= 14 * 24; h += 12) await run(T0 + h * HOUR);
    expect(await logged(u.id)).toEqual(weekOne());
    expect(sent).toHaveLength(7);
    for (const s of sent) expect(s.to).toEqual([u.email]);
    // В каждом письме есть «Отписаться»: адрес не подтверждён, это её способ остановить письма
    for (const s of sent) expect(s.text).toContain('/unsubscribe/');
  });

  it('не ввела код и пришла за тренировкой: два письма о тренировке, остальные общие', async () => {
    setCatalogForTests(withFreeWorkout());
    const u = await workoutLead(T0, { verified: false });
    for (let h = 1; h <= 14 * 24; h += 12) await run(T0 + h * HOUR);
    expect(Object.keys(await logged(u.id))).toEqual(['lead-1-workout', recipeKey(0), 'lead-3', 'lead-2-workout', 'lead-review', 'lead-faq', 'lead-4']);
  });

  it('не ввела код и отписалась после первого письма: остальные не уходят', async () => {
    const u = await lead(T0, { verified: false });
    await run(T0 + DAY + 60);
    await env.DB.prepare('UPDATE users SET marketing_consent = 0, unsubscribed_at = ? WHERE id = ?').bind(T0 + 2 * DAY, u.id).run();
    for (let d = 3; d <= 12; d++) await run(T0 + d * DAY + 60);
    expect(Object.keys(await logged(u.id))).toEqual(['lead-1']);
  });

  it('не вошла по коду: письма первых двух недель после первого начинаются с напоминания о её бесплатном видео; вошедшей и в рецепте третьей недели напоминания нет', async () => {
    const out = await lead(T0, { verified: false });
    const inside = await lead(T0);
    for (let h = 1; h <= 22 * 24; h += 12) await run(T0 + h * HOUR);
    const lesson = fixture.categories.find((c) => c.free)!.videos[0];
    const reminder = `Твоё бесплатное видео «${lesson.title.ru}» (${duration(lesson.durationSec ?? 0, 'ru')}) ещё не открыто. По ссылке оно откроется сразу, без кода: `;
    const recipes = recipeOrder();
    const reminded = sent.filter((x) => x.to[0] === out.email && x.text.includes(reminder)).map((x) => x.subject);
    // первое письмо само ведёт к видео, у письма с историей своя строка («по-прежнему ждёт»)
    expect(reminded).toEqual([
      `Рецепт от Лили: ${recipes[0].title.ru}`,
      subjectOf('lead-3'),
      subjectOf('lead-review'),
      subjectOf('lead-faq'),
      subjectOf('lead-4'),
    ]);
    const about = sent.find((x) => x.to[0] === out.email && x.subject === subjectOf('lead-3'))!;
    // напоминание стоит первой строкой письма и ведёт прямо к видео
    expect(direct(about.text).startsWith(`${reminder}${ORIGIN}/account/?utm_source=email&utm_medium=chain&utm_campaign=lead-3#/v/${lesson.id}\n\n`)).toBe(true);
    expect(about.html.replace(/\u00a0/g, ' ')).toContain('без кода: <a class="lm-link" href="');
    // рецепт третьей недели пришёл, но уже без напоминания
    expect(sent.some((x) => x.to[0] === out.email && x.subject === `Рецепт от Лили: ${recipes[1].title.ru}`)).toBe(true);
    expect(sent.filter((x) => x.to[0] === inside.email && x.text.includes(reminder))).toEqual([]);
  });

  it('пришла за уроком о диастазе: письмо о программе говорит, что она не восстановительная, и называет программу «Скоро»; пришедшей за тренировкой абзаца нет', async () => {
    const c = withFreeWorkout();
    Object.assign(c.categories.find((x) => x.slug === 'yagodicy')!, {
      caution: { ru: 'Это программа для ягодиц, не восстановительная.', en: 'This is a glutes program, not a recovery one.' },
    });
    c.categories.find((x) => x.slug === 'postpartum')!.salesPaused = true;
    setCatalogForTests(c);
    const lesson = await lead(T0);
    const workout = await workoutLead(T0);
    for (let h = 1; h <= 6 * 24; h += 12) await run(T0 + h * HOUR);
    const about = (email: string) => sent.find((x) => x.to[0] === email && x.subject === subjectOf('lead-3'))!.text.replace(/\u00a0/g, ' ');
    expect(about(lesson.email)).toContain('Это программа для ягодиц, не восстановительная.\n');
    expect(about(lesson.email)).toContain(
      `Программа «Послеродовое восстановление» скоро откроется: ${ORIGIN}/programs/postpartum/?utm_source=email&utm_medium=chain&utm_campaign=lead-3#wait`,
    );
    expect(about(workout.email)).not.toContain('не восстановительная');
    expect(about(workout.email)).not.toContain('скоро откроется');
    // письмо с отзывом Карины (она пишет о восстановлении после родов) и ценой: та же оговорка, только пришедшим за уроком
    for (let h = 6 * 24 + 12; h <= 14 * 24; h += 12) await run(T0 + h * HOUR);
    const price = (email: string) => sent.find((x) => x.to[0] === email && x.subject === subjectOf('lead-4'))!.text.replace(/\u00a0/g, ' ');
    expect(price(lesson.email)).toContain('Превью можно посмотреть бесплатно.\n\nЭто программа для ягодиц, не восстановительная.\n');
    expect(price(workout.email)).not.toContain('не восстановительная');
  });

  it('вошла по коду после первого письма: остальные идут в свои дни, как и без входа', async () => {
    const u = await lead(T0, { verified: false });
    await run(T0 + DAY + 60);
    await env.DB.prepare('UPDATE users SET verified_at = ? WHERE id = ?').bind(T0 + 2 * DAY, u.id).run();
    for (let h = 49; h <= 14 * 24; h += 12) await run(T0 + h * HOUR);
    expect(await logged(u.id)).toEqual(weekOne('lead-1', 'lead-2', T0 + DAY + 60));
  });

  it('не ввела код и галочки нет: не уходит и напоминание', async () => {
    const u = await user({ consent: false, verified: false });
    await right(u.id, 'free', 'free', T0);
    for (let d = 1; d <= 12; d++) await run(T0 + d * DAY + 60);
    expect(sent).toHaveLength(0);
  });

  it('первые две недели письмо через день: урок, рецепт, программа, история, отзыв, вопросы, отзыв с ценой; каждое один раз', async () => {
    const u = await lead(T0);
    for (let h = 1; h <= 14 * 24; h += 12) await run(T0 + h * HOUR);
    expect(await logged(u.id)).toEqual(weekOne());
    const first = recipeOrder()[0];
    expect(sent.map((s) => s.subject)).toEqual([
      subjectOf('lead-1'),
      `Рецепт от Лили: ${first.title.ru}`,
      subjectOf('lead-3'),
      subjectOf('lead-2'),
      subjectOf('lead-review'),
      subjectOf('lead-faq'),
      subjectOf('lead-4'),
    ]);
    // Письма о программе говорят о первой программе каталога, которую можно купить (в фикстуре «Сильные ягодицы»)
    expect(sent[2].text).toContain('Сильные ягодицы');
    expect(sent[2].text).toContain(`${ORIGIN}/programs/yagodicy/?utm_source=email&utm_medium=chain&utm_campaign=lead-3`);
    expect(sent[4].text).toContain('Сильные ягодицы');
    expect(sent[5].text).toContain('€39');
    expect(sent[6].text).toContain('€39');
  });

  it('после первых двух недель раз в неделю рецепт: на 21, 28 и 35 день, каждый раз новый', async () => {
    const u = await lead(T0);
    for (let h = 1; h <= 37 * 24; h += 12) await run(T0 + h * HOUR);
    const log = await logged(u.id);
    expect(log).toEqual({
      ...weekOne(),
      [recipeKey(1)]: T0 + (21 * 24 + 1) * HOUR,
      [recipeKey(2)]: T0 + (28 * 24 + 1) * HOUR,
      [recipeKey(3)]: T0 + (35 * 24 + 1) * HOUR,
    });
    expect(new Set(sent.map((s) => s.subject)).size).toBe(10);
  });

  it('рецепты идут по очереди из разных разделов, каждый один раз; когда они кончились, писем больше нет', async () => {
    const order = recipeOrder();
    expect(new Set(order.map((r) => r.slug)).size).toBe(order.length);
    expect(order.length).toBeGreaterThanOrEqual(20);
    expect(new Set(order.slice(0, 4).map((r) => r.group)).size).toBe(4);
    // Последний рецепт уходит на неделе с номером «сколько рецептов плюс одна» (рецепты идут с третьей недели);
    // лиду старше этого не уходит ничего
    await lead(T0 - (7 * (order.length + 1) + 4) * DAY);
    const last = await lead(T0 - 7 * (order.length + 1) * DAY - HOUR);
    await run(T0);
    expect(sent).toHaveLength(1);
    expect(Object.keys(await logged(last.id))).toEqual([recipeKey(order.length - 1)]);
  });

  it('письмо с рецептом: название, слова Лили о нём, состав, фото, ссылка на рецепт и строка о программе без цены', async () => {
    const first = recipeOrder()[0];
    // Лид 4 дня и час назад: из открытых окон (рецепт, программа, история) раньше закроется окно рецепта
    await lead(T0 - 4 * DAY - HOUR);
    await lead(T0 - 4 * DAY - HOUR, { locale: 'en' });
    await run(T0);
    const ru = sent.find((s) => s.subject === `Рецепт от Лили: ${first.title.ru}`)!;
    const en = sent.find((s) => s.subject === `A recipe from Lily: ${first.title.en}`)!;
    expect(ru.text).toContain(first.intro.ru);
    expect(ru.text).toContain(`${ORIGIN}/recipes/${first.slug}/?utm_source=email&utm_medium=chain&utm_campaign=lead-recipe`);
    expect(ru.html).toContain(`<img src="${ORIGIN}/assets/images/recipes/${first.slug}-400.jpg`);
    // esc() ставит неразрывные пробелы после коротких слов
    expect(ru.html.replace(/\u00a0/g, ' ')).toContain(`alt="${first.title.ru}"`);
    // состав стоит в самом письме, цена программы в нём не повторяется (она есть в письмах о программе)
    expect(ru.text).toContain(`Понадобится: ${first.ingredients[0].items.ru.join('; ')}`);
    expect(ru.text).toContain(`загляни в программу «Сильные ягодицы»: ${ORIGIN}/programs/yagodicy/?utm_source=email&utm_medium=chain&utm_campaign=lead-recipe`);
    expect(ru.text).not.toContain('€');
    expect(en.text).toContain(first.intro.en);
    expect(en.text).toContain(`${ORIGIN}/en/recipes/${first.slug}/?utm_source=email&utm_medium=chain&utm_campaign=lead-recipe`);
    expect(en.text).toContain(`have a look at “Strong glutes”: ${ORIGIN}/en/programs/yagodicy/?utm_source=email&utm_medium=chain&utm_campaign=lead-recipe`);
    expect(en.text).not.toContain('€');
  });

  it('купить сейчас нечего: рецепты идут, но без строки о программе', async () => {
    const c = structuredClone(fixture) as unknown as Catalog;
    for (const cat of c.categories) if (!cat.free) cat.salesPaused = true;
    setCatalogForTests(c);
    const u = await lead(T0 - 4 * DAY - HOUR);
    await run(T0);
    expect(Object.keys(await logged(u.id))).toEqual([recipeKey(0)]);
    expect(sent[0].text).not.toMatch(/стоит|программа «/);
    expect(sent[0].text).not.toMatch(/\n\n\n\n/);
  });

  it('между письмами одной женщине не меньше 20 часов', async () => {
    const u = await lead(T0);
    // На 3,5 день открыты окна lead-1 (до 4 дня) и lead-2: уходит то, чьё окно закроется раньше
    await run(T0 + 3.5 * DAY);
    expect(Object.keys(await logged(u.id))).toEqual(['lead-1']);
    await run(T0 + 3.5 * DAY + HOUR);
    await run(T0 + 3.5 * DAY + 19 * HOUR);
    expect(sent).toHaveLength(1);
    // Через 20 часов следующее: из открытых окон (рецепт, история, отзыв) раньше закроется окно рецепта
    await run(T0 + 3.5 * DAY + 21 * HOUR);
    expect(Object.keys(await logged(u.id))).toEqual(['lead-1', recipeKey(0)]);
  });

  it('письмо с закрытым окном не уходит: старому лиду не уходят письма первой недели, только рецепт своей недели', async () => {
    // Лид 30 дней назад: первые две недели давно прошли, открыто окно рецепта 28-го дня (второй еженедельный)
    const old = await lead(T0 - 30 * DAY);
    // Лид 7,5 дня назад: окна урока и рецепта закрылись (на 4-й и 6-й день), открыты программа и история;
    // раньше закроется окно письма о программе
    const recent = await lead(T0 - 7.5 * DAY);
    // Лид 17 дней назад: первые две недели кончились, до рецепта 21-го дня ещё четыре дня
    const between = await lead(T0 - 17 * DAY);
    await run(T0);
    expect(Object.keys(await logged(old.id))).toEqual([recipeKey(2)]);
    expect(Object.keys(await logged(recent.id))).toEqual(['lead-3']);
    expect(await logged(between.id)).toEqual({});
  });

  it('после покупки lead-письма прекращаются', async () => {
    const u = await lead(T0);
    await run(T0 + DAY + 60);
    expect(Object.keys(await logged(u.id))).toEqual(['lead-1']);
    await env.DB.prepare(
      `INSERT INTO orders (id, user_id, email, stripe_session_id, amount, currency, items, status, created_at)
       VALUES (?, ?, ?, 'cs_test_after_lead', 3900, 'eur', '["yagodicy"]', 'paid', ?)`,
    )
      .bind(crypto.randomUUID(), u.id, u.email, T0 + 2 * DAY)
      .run();
    await right(u.id, 'yagodicy', 'stripe', T0 + 2 * DAY);
    await progress(u.id, 'yagodicy-01');
    for (let d = 2; d <= 12; d++) await run(T0 + d * DAY + 60);
    expect(Object.keys(await logged(u.id))).toEqual(['lead-1']);
  });

  it('согласие, данное позже урока, двигает якорь', async () => {
    const u = await user({ consent: true, consentAt: T0 + 5 * DAY });
    await right(u.id, 'free', 'free', T0);
    // По уроку это было бы окно lead-3, но цепочка считается от согласия
    await run(T0 + 5 * DAY + 60);
    expect(sent).toHaveLength(0);
    await run(T0 + 6 * DAY + 60);
    expect(Object.keys(await logged(u.id))).toEqual(['lead-1']);
  });

  it('lead-3 и lead-4 не уходят, если купить сейчас нечего', async () => {
    const c = structuredClone(fixture) as unknown as Catalog;
    for (const cat of c.categories) if (!cat.free) cat.salesPaused = true;
    setCatalogForTests(c);
    const u = await lead(T0);
    // 7,5 дня: открыты окна письма о программе (закроется раньше) и истории Лили. Купить нечего: уходит только история
    await run(T0 + 7.5 * DAY);
    expect(Object.keys(await logged(u.id))).toEqual(['lead-2']);
    await run(T0 + 9.5 * DAY);
    await run(T0 + 11.5 * DAY);
    await run(T0 + 13.5 * DAY);
    expect(sent).toHaveLength(1);
  });
});

describe('надёжность запуска', () => {
  it('два запуска одновременно дают одно письмо', async () => {
    await lead(T0);
    const results = await Promise.all([run(T0 + DAY + 60), run(T0 + DAY + 60)]);
    expect(results.reduce((n, r) => n + r.sent, 0)).toBe(1);
    expect(sent).toHaveLength(1);
    expect(await logCount()).toBe(1);
  });

  it('Resend отказал: записи в email_log нет, следующий запуск отправляет', async () => {
    const u = await lead(T0);
    resendStatus = 500;
    expect(await run(T0 + DAY + 60)).toEqual({ sent: 0, failed: 1 });
    expect(await logged(u.id)).toEqual({});
    resendStatus = 200;
    expect(await run(T0 + DAY + 120)).toEqual({ sent: 1, failed: 0 });
    expect(Object.keys(await logged(u.id))).toEqual(['lead-1']);
  });

  it('не больше 10 за запуск и 50 за сутки', async () => {
    for (let i = 0; i < 60; i++) await lead(T0);
    const counts: number[] = [];
    for (let i = 0; i < 6; i++) counts.push((await run(T0 + DAY + 60)).sent);
    expect(counts).toEqual([10, 10, 10, 10, 10, 0]);
    expect(sent).toHaveLength(50);
    expect(await logCount()).toBe(50);
  });

  it('EMAIL_CHAINS off или среда не production: ничего не уходит', async () => {
    setCatalogForTests(rollingPostpartum());
    await lead(T0);
    const base = env as unknown as Env;
    expect(chainsEnabled({ ...base, APP_ENV: 'production', EMAIL_CHAINS: 'on' })).toBe(true);
    expect(chainsEnabled({ ...base, APP_ENV: 'production', EMAIL_CHAINS: 'off' })).toBe(false);
    expect(chainsEnabled({ ...base, APP_ENV: 'production', EMAIL_CHAINS: undefined })).toBe(false);
    expect(chainsEnabled({ ...base, APP_ENV: 'preview', EMAIL_CHAINS: 'on' })).toBe(false);
    expect(await run(T0 + DAY + 60, { EMAIL_CHAINS: 'off' })).toEqual({ sent: 0, failed: 0 });
    expect(await run(T0 + DAY + 60, { EMAIL_CHAINS: undefined })).toEqual({ sent: 0, failed: 0 });
    expect(await run(T0 + DAY + 60, { APP_ENV: 'preview' })).toEqual({ sent: 0, failed: 0 });
    expect(await run(T0 + DAY + 60, { APP_ENV: 'test' })).toEqual({ sent: 0, failed: 0 });
    expect(sent).toHaveLength(0);
    expect(await logCount()).toBe(0);
    // Выключенная цепочка и видео не записывает: первый запуск после включения ни о чём не объявит
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM known_videos').first<{ n: number }>())!.n).toBe(0);
  });
});

describe('служебные письма тем, у кого есть доступ к программе', () => {
  it('start-nudge только тем, у кого нет прогресса', async () => {
    const fresh = await buyer('postpartum', T0);
    const started = await buyer('postpartum', T0);
    await progress(started.id, 'postpartum-01');
    const previewOnly = await buyer('postpartum', T0);
    await progress(previewOnly.id, 'postpartum-01-preview');
    // Доступ выдан вручную (оплата переводом, в рублях): письма идут так же, как купившей на сайте (Михаил 14.12.2026)
    const manual = await user();
    await right(manual.id, 'postpartum', 'manual', T0, { expiresAt: T0 + 30 * DAY });

    await run(T0 + 2 * DAY);
    expect(sent).toHaveLength(0);
    await run(T0 + 3 * DAY + 60);
    expect(sent.map((s) => s.to[0]).sort()).toEqual([fresh.email, previewOnly.email, manual.email].sort());
    expect(Object.keys(await logged(manual.id))).toEqual(['start-nudge:postpartum']);
    expect(Object.keys(await logged(fresh.id))).toEqual(['start-nudge:postpartum']);
    expect(sent[0].subject).toBe(subjectOf('start-nudge').replace(/«[^»]+»/, '«Послеродовое восстановление»'));
    expect(sent[0].text).toContain(`${ORIGIN}/account/?utm_source=email&utm_medium=chain&utm_campaign=start-nudge#/c/postpartum`);
    expect(sent[0].text).toContain('«Тренировка 1»');
    for (let d = 4; d <= 10; d++) await run(T0 + d * DAY);
    expect(sent).toHaveLength(3);
  });

  it('доступ выдан вручную: новая тренировка и конец доступа приходят так же; бесплатный урок служебных писем не даёт', async () => {
    const catalog = rollingPostpartum(5);
    setCatalogForTests(catalog);
    const manual = await user();
    const rightId = await right(manual.id, 'postpartum', 'manual', T0 - 10 * DAY, { expiresAt: T0 + 20 * DAY });
    await progress(manual.id, 'postpartum-01');
    // Только бесплатный урок: доступа к программе нет
    const freeOnly = await user();
    await right(freeOnly.id, 'free', 'free', T0 - 10 * DAY);
    // Ручной доступ отозван
    const revoked = await user();
    await right(revoked.id, 'postpartum', 'manual', T0 - 10 * DAY, { expiresAt: T0 + 20 * DAY, status: 'revoked' });
    // Отписалась от писем
    const gone = await user({ unsubscribedAt: T0 - DAY });
    await right(gone.id, 'postpartum', 'manual', T0 - 10 * DAY, { expiresAt: T0 + 20 * DAY });
    // Доступ выдан после выхода тренировки: о ней письма нет
    const late = await user();
    await right(late.id, 'postpartum', 'manual', T0 + DAY + HOUR, { expiresAt: T0 + 40 * DAY });
    await progress(late.id, 'postpartum-01');

    await run(T0);
    expect(sent).toHaveLength(0);

    // Вышла шестая тренировка
    const next = structuredClone(catalog);
    const v6 = next.categories.find((c) => c.slug === 'postpartum')!.videos.find((v) => v.id === 'postpartum-06')!;
    v6.providerVideoId = 'aaaa0000bbbb1111cccc2222dddd3333';
    v6.durationSec = 780;
    setCatalogForTests(next);
    await run(T0 + DAY);
    await run(T0 + 2 * DAY);
    expect(sent.map((s) => s.to[0])).toEqual([manual.email]);
    expect(Object.keys(await logged(manual.id))).toEqual(['new-workout:postpartum-06']);
    expect(sent[0].text).toContain('«Тренировка 6»');

    // Доступ до T0 + 20 дней: письмо о конце доступа за 7 дней, один раз
    await run(T0 + 12 * DAY);
    expect(sent).toHaveLength(1);
    await run(T0 + 13 * DAY + 60);
    expect(sent).toHaveLength(2);
    expect(sent[1].to).toEqual([manual.email]);
    expect(Object.keys(await logged(manual.id))).toEqual(['new-workout:postpartum-06', `access-ending:${rightId}`]);
    for (let d = 14; d <= 21; d++) await run(T0 + d * DAY);
    expect(sent).toHaveLength(2);
    expect(await logged(freeOnly.id)).toEqual({});
    expect(await logged(revoked.id)).toEqual({});
    expect(await logged(gone.id)).toEqual({});
    expect(await logged(late.id)).toEqual({});
  });

  it('первый запуск записывает готовые видео без объявления; новое видео объявляется купившим раньше него', async () => {
    const catalog = rollingPostpartum(5);
    setCatalogForTests(catalog);
    const early = await buyer('postpartum', T0 - 10 * DAY, { expiresAt: T0 + 20 * DAY });
    await progress(early.id, 'postpartum-01');
    const other = await buyer('yagodicy', T0 - 10 * DAY);
    await progress(other.id, 'yagodicy-01');

    await run(T0);
    expect(sent).toHaveLength(0);
    const { results } = await env.DB.prepare('SELECT video_id, announce FROM known_videos ORDER BY video_id').all<{ video_id: string; announce: number }>();
    expect(results).toEqual(['01', '02', '03', '04', '05'].map((n) => ({ video_id: `postpartum-${n}`, announce: 0 })));

    // Вышла шестая тренировка
    const next = structuredClone(catalog);
    const v6 = next.categories.find((c) => c.slug === 'postpartum')!.videos.find((v) => v.id === 'postpartum-06')!;
    v6.providerVideoId = 'aaaa0000bbbb1111cccc2222dddd3333';
    v6.durationSec = 780;
    setCatalogForTests(next);
    await run(T0 + DAY);
    const row = await env.DB.prepare("SELECT first_seen_at, announce FROM known_videos WHERE video_id = 'postpartum-06'").first();
    expect(row).toEqual({ first_seen_at: T0 + DAY, announce: 1 });
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toEqual([early.email]);
    expect(Object.keys(await logged(early.id))).toEqual(['new-workout:postpartum-06']);
    expect(sent[0].text).toContain('«Тренировка 6»');
    expect(sent[0].text).toContain('Длина 13 мин.');
    expect(sent[0].text).toContain(`${ORIGIN}/account/?utm_source=email&utm_medium=chain&utm_campaign=new-workout#/v/postpartum-06`);

    // Купившая после выхода видео о нём письма не получает, даже пока окно открыто
    const late = await buyer('postpartum', T0 + DAY + HOUR);
    await progress(late.id, 'postpartum-01');
    for (let d = 2; d <= 5; d++) await run(T0 + d * DAY);
    expect(await logged(late.id)).toEqual({});
    expect(await logged(other.id)).toEqual({});
    expect(sent).toHaveLength(1);
  });

  it('замена UID у известного видео ничего не объявляет', async () => {
    const catalog = rollingPostpartum(5);
    setCatalogForTests(catalog);
    const early = await buyer('postpartum', T0 - 10 * DAY, { expiresAt: T0 + 20 * DAY });
    await progress(early.id, 'postpartum-01');
    await run(T0);

    const next = structuredClone(catalog);
    next.categories.find((c) => c.slug === 'postpartum')!.videos.find((v) => v.id === 'postpartum-02')!.providerVideoId = 'ffff0000eeee1111dddd2222cccc3333';
    setCatalogForTests(next);
    await run(T0 + DAY);
    await run(T0 + 2 * DAY);
    expect(sent).toHaveLength(0);
    const { results } = await env.DB.prepare('SELECT announce FROM known_videos').all<{ announce: number }>();
    expect(results).toHaveLength(5);
    expect(results.every((r) => r.announce === 0)).toBe(true);
  });

  it('программы без rolling в known_videos не попадают', async () => {
    const early = await buyer('postpartum', T0 - 10 * DAY, { expiresAt: T0 + 20 * DAY });
    await progress(early.id, 'postpartum-01');
    await run(T0);
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM known_videos').first<{ n: number }>())!.n).toBe(0);
  });

  it('access-ending за 7 дней до конца, один раз; отозванному праву и праву без срока нет', async () => {
    const ending = await buyer('postpartum', T0);
    await progress(ending.id, 'postpartum-01', true);
    await progress(ending.id, 'postpartum-02', true);
    await progress(ending.id, 'postpartum-03', false);
    const revoked = await buyer('postpartum', T0, { status: 'revoked' });
    await progress(revoked.id, 'postpartum-01');
    const forever = await buyer('yagodicy', T0);
    await progress(forever.id, 'yagodicy-01');
    // Купила ещё раз до конца первого доступа: про старое право не пишем
    const renewed = await buyer('postpartum', T0);
    await progress(renewed.id, 'postpartum-01');
    await right(renewed.id, 'postpartum', 'stripe', T0 + 20 * DAY, { expiresAt: T0 + 50 * DAY });

    await run(T0 + 22 * DAY);
    expect(sent).toHaveLength(0);
    await run(T0 + 23 * DAY + 60);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toEqual([ending.email]);
    expect(Object.keys(await logged(ending.id))).toEqual([`access-ending:${ending.rightId}`]);
    expect(sent[0].text).toContain('2 из 7 тренировок');
    expect(sent[0].text).toContain('9 февраля 2027');
    for (let d = 24; d <= 31; d++) await run(T0 + d * DAY);
    expect(sent).toHaveLength(1);
  });

  it('служебное письмо идёт купившей без галочки, но не отписавшейся', async () => {
    const plain = await buyer('postpartum', T0, { consent: false });
    await buyer('postpartum', T0, { consent: false, unsubscribedAt: T0 + HOUR });
    await run(T0 + 3 * DAY + 60);
    expect(sent.map((s) => s.to[0])).toEqual([plain.email]);
  });
});

describe('язык, подвал, тексты', () => {
  it('письмо на языке users.locale; в запросе к Resend есть List-Unsubscribe', async () => {
    const u = await lead(T0, { locale: 'en' });
    await run(T0 + DAY + 60);
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toBe(subjectOf('lead-1', 'en'));
    expect(direct(sent[0].text)).toContain(`${ORIGIN}/en/account/?utm_source=email&utm_medium=chain&utm_campaign=lead-1`);
    const page = await unsubscribeUrl({ ...(env as unknown as Env) }, ORIGIN, { id: u.id, locale: 'en' });
    expect(page).toMatch(new RegExp(`^${ORIGIN}/en/unsubscribe/\\?u=${u.id}&t=[0-9a-f]{32}$`));
    expect(sent[0].text).toContain(page);
    expect(sent[0].html).toContain(page.replace(/&/g, '&amp;'));
    const t = new URL(page).searchParams.get('t');
    expect(sent[0].headers?.['List-Unsubscribe']).toBe(`<${ORIGIN}/api/unsubscribe?u=${u.id}&t=${t}>`);
    expect(sent[0].headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
  });

  it('в каждом письме из content/emails.json есть RU и EN, нет длинного тире и незакрытых подстановок', () => {
    const all = emails as unknown as Record<string, Record<string, { subject: string; preheader?: string; style?: string; paragraphs: string[]; button: { text: string; href: string } }>>;
    expect(JSON.stringify(emails)).not.toContain('—');
    expect(JSON.stringify(emails)).not.toMatch(/возврат|скидк|промокод|refund|discount|promo/i);
    for (const letter of LETTERS) {
      for (const locale of ['ru', 'en'] as const) {
        const t = all[letter]?.[locale];
        expect(t, `${letter} ${locale}`).toBeTruthy();
        expect(t.subject.trim(), `${letter} ${locale}`).not.toBe('');
        // Личное письмо (style: personal) идёт простым текстом: скрытой строки и золотой кнопки у него нет
        const personal = t.style === 'personal';
        expect(personal, `${letter} ${locale}`).toBe(isPersonal(letter));
        if (!personal) expect((t.preheader ?? '').trim(), `${letter} ${locale}`).not.toBe('');
        expect(t.paragraphs.length, `${letter} ${locale}`).toBeGreaterThan(0);
        expect(t.button.text.trim(), `${letter} ${locale}`).not.toBe('');
        expect(t.button.href, `${letter} ${locale}`).toMatch(locale === 'en' ? /^\/en\// : /^\/(?!en\/)/);
        const r = renderLetter(letter, locale, sampleVars(letter, locale), ORIGIN, `${ORIGIN}/unsubscribe/?u=x&t=y`);
        // фигурные скобки есть только в блоке <style> каркаса письма (шрифт и тёмная тема)
        for (const part of [r.subject, r.text, r.html.replace(/<style>[\s\S]*?<\/style>/, '')]) expect(part, `${letter} ${locale}`).not.toMatch(/[{}]/);
        expect(r.text).toContain('utm_source=email&utm_medium=chain');
        if (personal) expect(r.html, `${letter} ${locale}`).not.toMatch(/<img|<table|#C4A265/);
        else expect(r.html).toContain('#C4A265');
        // Строки «почему пришло письмо» в подвале нет (Михаил 06.12.2026: «Это из писем удали»)
        for (const part of [r.text, r.html]) expect(part, `${letter} ${locale}`).not.toMatch(/получила это письмо|getting this email/);
        // «Отписаться» мелко в самом низу, после строки про Telegram (Михаил 06.12.2026: «Мелким внизу оставь»)
        for (const part of [r.text, r.html]) expect(part.lastIndexOf('/unsubscribe/'), `${letter} ${locale}`).toBeGreaterThan(part.indexOf('t.me/LilyLesik'));
        expect(r.html).toContain(`>${locale === 'ru' ? 'Отписаться' : 'Unsubscribe'}</a>`);
      }
    }
  });

  it('lead-4 и lead-review цитируют настоящие отзывы с главной слово в слово и с именем, каждый свой', () => {
    const all = emails as unknown as Record<string, Record<'ru' | 'en', { paragraphs: string[] }>>;
    for (const locale of ['ru', 'en'] as const) {
      const authors = (['lead-4', 'lead-review'] as const).map((letter) => {
        const text = all[letter][locale].paragraphs.join('\n');
        const review = PROGRAM_REVIEWS.find((r) => text.includes(r.text[locale]!));
        expect(review, `${letter} ${locale}`).toBeTruthy();
        expect(text).toContain(review!.author[locale]!);
        return review!.author[locale];
      });
      expect(new Set(authors).size).toBe(2);
    }
  });

  it('письмо с вопросами (lead-faq) отвечает словами главной: новичку, сколько времени, как открыть после оплаты', () => {
    const r = renderLetter('lead-faq', 'ru', sampleVars('lead-faq', 'ru'), ORIGIN, `${ORIGIN}/unsubscribe/?u=x&t=y`);
    expect(r.text).toContain('Программы Лили подойдут даже тем, кто никогда не брал в руки гантели');
    expect(r.text).toContain('Достаточно трёх раз в неделю');
    expect(r.text).toContain('код из 6 цифр, пароль не нужен');
    expect(r.text).toMatch(/стоит €\d+/);
  });

  it('dueLetters отдаёт не больше limit писем и по одному на человека', async () => {
    for (let i = 0; i < 4; i++) await lead(T0);
    const due = await dueLetters({ ...(env as unknown as Env), ...ON } as Env, T0 + 3.5 * DAY, 3);
    expect(due).toHaveLength(3);
    expect(new Set(due.map((d) => d.userId)).size).toBe(3);
    expect(due.every((d) => d.letter === 'lead-1' && d.logKey === 'lead-1')).toBe(true);
    expect(Object.keys(due[0].vars).sort()).toEqual(Object.keys(sampleVars('lead-1', 'ru')).sort());
  });
});

describe('письмо о повышении цены (price-rise)', () => {
  /** «Сильные ягодицы»: €39 до 10 января 2027 включительно (конец дня по Мадриду это 22:59:59 UTC), потом €59. */
  function withRise(): Catalog {
    const c = structuredClone(fixture) as unknown as Catalog;
    c.categories.find((x) => x.slug === 'yagodicy')!.priceRise = { after: '2027-01-10', amount: 5900 };
    return c;
  }
  /** Окно письма открывается за три дня до конца, утром: 8 января в 10:00 по Мадриду (09:00 UTC). */
  const OPENS = Date.UTC(2027, 0, 8, 9) / 1000;
  const RISES = Date.UTC(2027, 0, 10, 23) / 1000;
  const KEY = 'price-rise:yagodicy:2027-01-10';

  // Часы теста стоят на дне открытия окна: цена на сайте считается по настоящему времени, а не по времени запуска цепочки
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(OPENS * 1000));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('за три дня до повышения всем с галочкой без доступа к программе, один раз; до окна и после повышения ничего', async () => {
    setCatalogForTests(withRise());
    const old = await lead(OPENS - 300 * DAY);
    const noFree = await user({ consent: true, consentAt: OPENS - 50 * DAY });
    await run(OPENS - HOUR);
    expect(sent).toHaveLength(0);
    await run(OPENS + 600);
    expect(Object.keys(await logged(old.id))).toEqual([KEY]);
    expect(Object.keys(await logged(noFree.id))).toEqual([KEY]);
    await run(OPENS + DAY);
    await run(OPENS + 2 * DAY);
    expect(sent).toHaveLength(2);

    expect(sent[0].subject).toBe('С 11 января программа «Сильные ягодицы» будет стоить €59');
    expect(sent[0].text).toContain('До 10 января включительно программа «Сильные ягодицы» стоит €39. С 11 января цена будет €59.');
    expect(sent[0].text).toContain(`${ORIGIN}/programs/yagodicy/?utm_source=email&utm_medium=chain&utm_campaign=price-rise#buy`);

    // Пришла после повышения: письма нет
    const late = await user({ consent: true, consentAt: RISES - DAY });
    await run(RISES + 60);
    expect(await logged(late.id)).toEqual({});
  });

  it('английской подписчице по-английски', async () => {
    setCatalogForTests(withRise());
    await user({ consent: true, consentAt: OPENS - DAY, locale: 'en' });
    await run(OPENS + 600);
    expect(sent[0].subject).toBe('From 11 January, “Strong glutes” will cost €59');
    expect(sent[0].text).toContain('Until 10 January inclusive, “Strong glutes” costs €39.');
  });

  it('без галочки, отписавшейся и той, у кого программа уже есть (оплата, ручная выдача, право на всё), не уходит', async () => {
    setCatalogForTests(withRise());
    await user({ consent: false });
    await user({ consent: true, consentAt: OPENS - DAY, unsubscribedAt: OPENS - HOUR });
    await buyer('yagodicy', OPENS - 10 * DAY, { consent: true, consentAt: OPENS - 20 * DAY });
    const manual = await user({ consent: true, consentAt: OPENS - DAY });
    await right(manual.id, 'yagodicy', 'manual', OPENS - DAY);
    const all = await user({ consent: true, consentAt: OPENS - DAY });
    await right(all.id, 'all', 'stripe', OPENS - DAY);
    await run(OPENS + 600);
    await run(OPENS + DAY);
    expect(sent.filter((s) => /€59/.test(s.subject))).toHaveLength(0);
  });

  it('у купившей другую программу письмо есть: этой у неё нет', async () => {
    setCatalogForTests(withRise());
    const other = await buyer('zaryadka', OPENS - 30 * DAY, { consent: true, consentAt: OPENS - 40 * DAY });
    await run(OPENS + 600);
    expect(Object.keys(await logged(other.id))).toContain(KEY);
  });

  it('повышения нет или программу нельзя купить: письма нет', async () => {
    const u = await user({ consent: true, consentAt: OPENS - DAY });
    await run(OPENS + 600);
    const c = withRise();
    c.categories.find((x) => x.slug === 'yagodicy')!.salesPaused = true;
    setCatalogForTests(c);
    await run(OPENS + 1200);
    expect(await logged(u.id)).toEqual({});
  });

  it('лиду первой недели письмо о цене уходит в день открытия окна, письмо цепочки сдвигается на следующий запуск', async () => {
    setCatalogForTests(withRise());
    // Лид пришёл за 4 дня и час до открытия окна: в этот момент открыты рецепт, история и отзыв
    const u = await lead(OPENS - 4 * DAY - HOUR);
    await run(OPENS + 600);
    expect(Object.keys(await logged(u.id))).toEqual([KEY]);
    await run(OPENS + 21 * HOUR);
    expect(Object.keys(await logged(u.id))).toEqual([KEY, recipeKey(0)]);
  });
});

describe('часы: /api/health', () => {
  it('GET /api/health вызывает запуск цепочек не чаще раза в 14 минут', async () => {
    const now = Math.floor(Date.now() / 1000);
    const first = await lead(now - 1.5 * DAY);
    await call(health, { path: '/api/health', env: ON });
    expect(sent.map((s) => s.to[0])).toEqual([first.email]);

    // Второй вызов в те же 14 минут ничего не запускает, хотя письмо уже пора отправлять
    const second = await lead(now - 1.5 * DAY);
    await call(health, { path: '/api/health', env: ON });
    expect(sent).toHaveLength(1);

    // Выключенная цепочка: health отвечает как раньше, писем нет
    await env.DB.prepare('DELETE FROM rate_limits').run();
    await call(health, { path: '/api/health', env: { ...ON, EMAIL_CHAINS: 'off' } });
    expect(sent).toHaveLength(1);

    // Прошло 14 минут (окно счётчика сброшено): следующий вызов снова запускает
    await env.DB.prepare('DELETE FROM rate_limits').run();
    await call(health, { path: '/api/health', env: ON });
    expect(sent.map((s) => s.to[0])).toEqual([first.email, second.email]);
  });
});

// Пятый прогон ролей (26.12.2026): пришедшая за «5 минут для ягодиц» на третий день получала рецепт, на пятый
// письмо о программе без цены, и на нём отписывалась. Теперь на третий день письмо о самой тренировке.
describe('письмо о самой тренировке (lead-workout-tips)', () => {
  /** Тренировка с подсказками из видео (как free-02 в настоящем каталоге). */
  function withTips(): Catalog {
    const c = withFreeWorkout();
    const v = c.categories.find((x) => x.free)!.videos[1];
    v.tips = {
      ru: ['Стопа держит четыре точки опоры.', 'Возвращаясь, дави в стопу.'],
      en: ['The foot keeps four support points.', 'Push into the foot to come back up.'],
    };
    v.inProgram = { ru: 'Это упражнение из первой тренировки программы.', en: 'This exercise is from the first workout of the program.' };
    return c;
  }

  it('у пришедшей за тренировкой на третий день письмо о ней вместо рецепта: подсказки из каталога, кнопка на видео, строка о программе', async () => {
    setCatalogForTests(withTips());
    const u = await workoutLead(T0);
    for (let h = 1; h <= 14 * 24; h += 12) await run(T0 + h * HOUR);
    expect(Object.keys(await logged(u.id))).toEqual(['lead-1-workout', 'lead-workout-tips', 'lead-3', 'lead-2-workout', 'lead-review', 'lead-faq', 'lead-4']);
    const tips = sent[1];
    expect(tips.subject).toBe('Тренировка для ягодиц: на что смотреть, когда повторяешь');
    expect(tips.text).toContain('Стопа держит четыре точки опоры.');
    expect(tips.text).toContain('Возвращаясь, дави в стопу.');
    expect(tips.text).toContain('Это упражнение из первой тренировки программы.');
    expect(direct(tips.text)).toContain(`${ORIGIN}/account/?utm_source=email&utm_medium=chain&utm_campaign=lead-workout-tips#/v/free-02`);
    expect(tips.text).toContain(`${ORIGIN}/programs/${leadProgram()!.slug}/?utm_source=email&utm_medium=chain&utm_campaign=lead-workout-tips`);
    // цены в письме о тренировке нет: она в письме о программе на пятый день
    expect(tips.text).not.toContain('€');
    // рецепта в первые две недели у неё нет
    expect(sent.some((s) => s.subject.startsWith('Рецепт от Лили'))).toBe(false);
  });

  it('рецепты у неё идут с третьей недели и с первого рецепта; последний рецепт тоже уходит', async () => {
    setCatalogForTests(withTips());
    const u = await workoutLead(T0);
    for (let d = 1; d <= 14; d++) await run(T0 + d * DAY + 60);
    expect(Object.keys(await logged(u.id))).toHaveLength(7);
    await run(T0 + 21 * DAY + 60);
    expect(Object.keys(await logged(u.id))).toContain(recipeKey(0));
    await run(T0 + 28 * DAY + 60);
    expect(Object.keys(await logged(u.id))).toContain(recipeKey(1));
    const last = recipeOrder().length - 1;
    await run(T0 + (last + 3) * 7 * DAY + 60);
    expect(Object.keys(await logged(u.id))).toContain(recipeKey(last));
    // после последнего рецепта писем больше нет
    const count = await logCount();
    await run(T0 + (last + 4) * 7 * DAY + 60);
    expect(await logCount()).toBe(count);
  });

  it('рецепт третьего дня уже ушёл (до этой правки): письмо о тренировке вдогонку не идёт, недельные рецепты со второго', async () => {
    setCatalogForTests(withTips());
    const u = await workoutLead(T0);
    await run(T0 + DAY + 60);
    await env.DB.prepare('INSERT INTO email_log (user_id, letter, sent_at) VALUES (?, ?, ?)').bind(u.id, recipeKey(0), T0 + 3 * DAY).run();
    await run(T0 + 4 * DAY + 60);
    expect(Object.keys(await logged(u.id))).toEqual(['lead-1-workout', recipeKey(0)]);
    for (let d = 5; d <= 14; d++) await run(T0 + d * DAY + 60);
    expect(Object.keys(await logged(u.id))).not.toContain('lead-workout-tips');
    await run(T0 + 21 * DAY + 60);
    expect(Object.keys(await logged(u.id))).toContain(recipeKey(1));
  });

  it('пришедшей за уроком на третий день по-прежнему рецепт', async () => {
    setCatalogForTests(withTips());
    const u = await lead(T0);
    await run(T0 + DAY + 60);
    await run(T0 + 3 * DAY + 60);
    expect(Object.keys(await logged(u.id))).toEqual(['lead-1', recipeKey(0)]);
  });

  it('не вошла по коду: письмо о тренировке начинается с напоминания о её видео', async () => {
    setCatalogForTests(withTips());
    await workoutLead(T0, { verified: false });
    await run(T0 + DAY + 60);
    await run(T0 + 3 * DAY + 60);
    expect(sent[1].subject).toBe('Тренировка для ягодиц: на что смотреть, когда повторяешь');
    expect(sent[1].text.startsWith('Твоё бесплатное видео «Тренировка для ягодиц»')).toBe(true);
  });

  it('английской лиду письмо по-английски', async () => {
    setCatalogForTests(withTips());
    await workoutLead(T0, { locale: 'en' });
    await run(T0 + DAY + 60);
    await run(T0 + 3 * DAY + 60);
    expect(sent[1].subject).toBe('Glutes workout: what to watch when you repeat it');
    expect(sent[1].text).toContain('The foot keeps four support points.');
    expect(sent[1].text).toContain('This exercise is from the first workout of the program.');
    expect(direct(sent[1].text)).toContain(`${ORIGIN}/en/account/?utm_source=email&utm_medium=chain&utm_campaign=lead-workout-tips#/v/free-02`);
  });

  it('купить сейчас нечего: письмо уходит без строки о программе', async () => {
    const c = withTips();
    for (const cat of c.categories) if (!cat.free) cat.salesPaused = true;
    setCatalogForTests(c);
    await workoutLead(T0);
    await run(T0 + DAY + 60);
    await run(T0 + 3 * DAY + 60);
    expect(sent[1].subject).toBe('Тренировка для ягодиц: на что смотреть, когда повторяешь');
    expect(sent[1].text).not.toContain('/programs/');
    expect(sent[1].text).not.toContain('Это упражнение из первой тренировки программы.');
  });

  it('письмо есть в списке, с текстом на двух языках, вид «советы»', () => {
    expect(LETTERS).toContain('lead-workout-tips');
    expect(letterKind('lead-workout-tips' as LetterKey)).toBe('marketing');
    const all = emails as unknown as Record<string, Record<'ru' | 'en', { paragraphs: string[] }>>;
    expect(all['lead-workout-tips'].ru.paragraphs.length).toBe(all['lead-workout-tips'].en.paragraphs.length);
  });
});

describe('письмо о программе на пятый день (lead-3): цена и срок доступа', () => {
  it('называет цену со сроком и доступ: до пятого прогона ролей цена появлялась только на девятый день', async () => {
    await lead(T0);
    await lead(T0, { locale: 'en' });
    for (const d of [1, 3, 5]) await run(T0 + d * DAY + 60);
    const program = leadProgram()!;
    const ru = sent.find((s) => s.subject === subjectOf('lead-3'))!;
    const en = sent.find((s) => s.subject === subjectOf('lead-3', 'en'))!;
    expect(ru.text).toContain(`стоит ${priceWithRise(program, 'ru')}, ${accessText(program, 'ru')}.`);
    expect(en.text).toContain(`costs ${priceWithRise(program, 'en')}, ${accessText(program, 'en')}.`);
  });
});

describe('вход без кода из писем заявке (28.12.2026)', () => {
  const linkIn = (text: string) => new URL(/https:\/\/lily\.coach\/api\/auth\/link\?[^\s"<]+/.exec(text)![0]);

  it('кнопка письма о тренировке входит без кода и ведёт прямо на видео', async () => {
    setCatalogForTests(withFreeWorkout());
    const u = await workoutLead(T0, { verified: false });
    await progress(u.id, 'free-02');
    await run(T0 + DAY + 60);
    expect(sent[0].subject).toBe('Твоя бесплатная тренировка ждёт в кабинете');
    const url = linkIn(sent[0].text);
    expect(url.searchParams.get('u')).toBe(u.id);
    expect(url.searchParams.get('next')).toBe('/account/?utm_source=email&utm_medium=chain&utm_campaign=lead-1-workout#/v/free-02');
    // та же ссылка стоит на кнопке
    expect(sent[0].html).toContain(`class="lm-btn" href="${url.toString().replace(/&/g, '&amp;')}"`);
    // письмо говорит о кнопке, а не о коде
    expect(sent[0].text).toContain('без кода');
    expect(sent[0].text).toContain('7 дней');
    expect(sent[0].text).not.toContain('Пароль не нужен');

    const res = await call(loginByLink, { path: url.pathname + url.search });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('https://cabinet.lily-smart-fitness.pages.dev/account/?utm_source=email&utm_medium=chain&utm_campaign=lead-1-workout#/v/free-02');
    expect(res.headers.get('set-cookie')).toContain('lily_session=');
  });

  it('английское письмо ведёт в английский кабинет', async () => {
    setCatalogForTests(withFreeWorkout());
    await workoutLead(T0, { locale: 'en' });
    await run(T0 + DAY + 60);
    expect(linkIn(sent[0].text).searchParams.get('next')).toBe('/en/account/?utm_source=email&utm_medium=chain&utm_campaign=lead-1-workout#/v/free-02');
    expect(sent[0].text).toContain('no code needed');
    expect(sent[0].text).toContain('7 days');
  });

  it('напоминание не вошедшей говорит о ссылке без кода и ведёт по ней', async () => {
    const out = await lead(T0, { verified: false });
    for (let h = 25; h <= 6 * 24; h += 12) await run(T0 + h * HOUR);
    const about = sent.find((x) => x.to[0] === out.email && x.subject === subjectOf('lead-3'))!;
    expect(about.text).toContain('ещё не открыто. По ссылке оно откроется сразу, без кода: https://lily.coach/api/auth/link?');
    expect(about.text).not.toContain('на неё придёт код');
    expect(linkIn(about.text).searchParams.get('next')).toMatch(/^\/account\/\?utm_source=email&utm_medium=chain&utm_campaign=lead-3#\/v\//);
  });

  it('ссылки на страницы сайта остаются прямыми: входят только ссылки в кабинет', async () => {
    const u = await lead(T0);
    for (let h = 25; h <= 6 * 24; h += 12) await run(T0 + h * HOUR);
    const program = sent.find((x) => x.to[0] === u.email && x.subject === subjectOf('lead-3'))!;
    expect(program.text).toContain(`${ORIGIN}/programs/`);
    expect(program.text).not.toContain('/api/auth/link');
  });

  it('админу и купившей ссылки в письмах прямые, текст о коде прежний', async () => {
    const admin = await lead(T0);
    await env.DB.prepare("UPDATE users SET email = 'boss@example.com' WHERE id = ?").bind(admin.id).run();
    const paid = await buyer('postpartum', T0);
    for (let h = 25; h <= 4 * 24; h += 12) await run(T0 + h * HOUR);
    const first = sent.find((x) => x.to[0] === 'boss@example.com' && x.subject === subjectOf('lead-1'))!;
    expect(first.text).toContain(`${ORIGIN}/account/?utm_source=email&utm_medium=chain&utm_campaign=lead-1`);
    expect(first.text).toContain('мы пришлём код');
    const nudge = sent.find((x) => x.to[0] === paid.email)!;
    expect(nudge.text).toContain(`${ORIGIN}/account/?utm_source=email&utm_medium=chain&utm_campaign=start-nudge#/c/postpartum`);
    for (const s of sent) if (s.to[0] === 'boss@example.com' || s === nudge) expect(s.text).not.toContain('/api/auth/link');
  });

  it('пробное письмо и просмотр текста (без ссылки входа) говорят о коде, как раньше', () => {
    const r = renderLetter('lead-1-workout', 'ru', sampleVars('lead-1-workout', 'ru'), ORIGIN, `${ORIGIN}/unsubscribe/?u=x&t=y`);
    expect(r.text).toContain('Войти можно с любого устройства: введи свою почту, и мы пришлём код. Пароль не нужен.');
    expect(r.text).not.toContain('/api/auth/link');
    expect(`${r.subject}\n${r.text}\n${r.html}`).not.toMatch(/\{\w+\}/);
  });
});

describe('напоминание о бесплатной тренировке в день заявки (28.12.2026)', () => {
  // T0 = 10 января 2027, 09:00 UTC = 10:00 по Мадриду
  const madrid = (hour: number, minute = 0, day = 10) => Date.UTC(2027, 0, day, hour - 1, minute) / 1000;

  it('не запустила тренировку: письмо уходит в тот же вечер, с 18:00 по Мадриду, и больше не повторяется', async () => {
    setCatalogForTests(withFreeWorkout());
    const u = await workoutLead(madrid(10));
    expect(await run(madrid(14))).toEqual({ sent: 0, failed: 0 });
    expect(await run(madrid(17, 50))).toEqual({ sent: 0, failed: 0 });
    expect(await run(madrid(18, 5))).toEqual({ sent: 1, failed: 0 });
    expect(sent[0].subject).toBe('Твоя бесплатная тренировка ждёт в кабинете');
    expect(sent[0].to).toEqual([u.email]);
    // на следующий день то же письмо второй раз не уходит
    expect(await run(madrid(10, 5, 11))).toEqual({ sent: 0, failed: 0 });
    expect(await run(madrid(19, 0, 11))).toEqual({ sent: 0, failed: 0 });
    expect(Object.keys(await logged(u.id))).toEqual(['lead-1-workout']);
  });

  it('запустила тренировку: вечернего письма нет, первое письмо приходит через сутки', async () => {
    setCatalogForTests(withFreeWorkout());
    const u = await workoutLead(madrid(10));
    await progress(u.id, 'free-02');
    expect(await run(madrid(18, 5))).toEqual({ sent: 0, failed: 0 });
    expect(await run(madrid(20, 55))).toEqual({ sent: 0, failed: 0 });
    expect(await run(madrid(10, 5, 11))).toEqual({ sent: 1, failed: 0 });
  });

  it('вечером письмо не раньше чем через три часа после заявки', async () => {
    setCatalogForTests(withFreeWorkout());
    await workoutLead(madrid(17));
    expect(await run(madrid(18, 5))).toEqual({ sent: 0, failed: 0 });
    expect(await run(madrid(19, 55))).toEqual({ sent: 0, failed: 0 });
    expect(await run(madrid(20, 5))).toEqual({ sent: 1, failed: 0 });
  });

  it('заявка поздно вечером: ночью писем нет, письмо уходит утром после 9:00 по Мадриду', async () => {
    setCatalogForTests(withFreeWorkout());
    await workoutLead(madrid(18, 30));
    expect(await run(madrid(21, 35))).toEqual({ sent: 0, failed: 0 });
    expect(await run(madrid(23, 30))).toEqual({ sent: 0, failed: 0 });
    expect(await run(madrid(3, 0, 11))).toEqual({ sent: 0, failed: 0 });
    expect(await run(madrid(8, 50, 11))).toEqual({ sent: 0, failed: 0 });
    expect(await run(madrid(9, 5, 11))).toEqual({ sent: 1, failed: 0 });
  });

  it('заявка ночью: письмо уходит вечером того же дня, а не в 9 утра', async () => {
    setCatalogForTests(withFreeWorkout());
    await workoutLead(madrid(2));
    expect(await run(madrid(9, 5))).toEqual({ sent: 0, failed: 0 });
    expect(await run(madrid(18, 5))).toEqual({ sent: 1, failed: 0 });
  });

  it('пришедшей за уроком, без своей тренировки, в день заявки письма нет', async () => {
    await lead(madrid(10));
    expect(await run(madrid(18, 5))).toEqual({ sent: 0, failed: 0 });
    expect(await run(madrid(10, 5, 11))).toEqual({ sent: 1, failed: 0 });
  });

  it('отписавшейся и купившей вечернее письмо не уходит', async () => {
    setCatalogForTests(withFreeWorkout());
    await workoutLead(madrid(10), { unsubscribedAt: madrid(11) });
    const b = await workoutLead(madrid(10));
    await right(b.id, 'postpartum', 'manual', madrid(12));
    await run(madrid(18, 5));
    expect(sent.filter((x) => x.subject === 'Твоя бесплатная тренировка ждёт в кабинете')).toHaveLength(0);
  });
});
