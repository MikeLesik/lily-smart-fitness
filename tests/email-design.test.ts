// Вид писем (24.12.2026, Михаил выбрал макет «Письмо 1, код на плашке»): общий каркас letterShell в server/email.ts.
// Светлая тема целиком во встроенных стилях, тёмная в блоке <style> по классам lm-*, шрифт Cormorant Garamond
// со своего сервера, сверху знак и LILY. Письмо с кодом: шесть цифр подряд на тёмной плашке.
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import headersFile from '../src/_headers?raw';
import { setCatalogForTests, type Catalog } from '../server/catalog';
import { mailAssets, sendGiftEmail, sendLoginCode, sendPurchaseEmail, sendWaitlistEmail } from '../server/email';
import { renderLetter, sampleVars } from '../server/email-chains';
import type { Env } from '../server/env';
import fixture from './fixtures/catalog.json';

const SITE = 'https://lily.coach';
const PREVIEW = 'https://cabinet.lily-smart-fitness.pages.dev';
const PROD = { ...env, APP_ENV: 'production', RESEND_API_KEY: 're_test' } as unknown as Env;

interface Sent {
  subject: string;
  text: string;
  html: string;
}

let sent: Sent[] = [];
let restore: (() => void) | null = null;

beforeEach(() => {
  setCatalogForTests(structuredClone(fixture) as unknown as Catalog);
  sent = [];
  const original = globalThis.fetch;
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input as RequestInfo, init);
    if (new URL(req.url).hostname !== 'api.resend.com') return original(input as RequestInfo, init);
    sent.push(await req.json());
    return new Response(JSON.stringify({ id: 'mail' }), { status: 200 });
  });
  restore = () => spy.mockRestore();
});

afterEach(() => restore?.());

/** Видимый текст письма: без <head>, без тегов; между соседними тегами ничего не вставляется. */
function visible(html: string): string {
  return html.replace(/<head>[\s\S]*?<\/head>/, '').replace(/<[^>]+>/g, '');
}

/** Все письма сайта: имя и HTML. */
async function allLetters(e: Env = PROD): Promise<Array<{ name: string; html: string }>> {
  sent = [];
  await sendLoginCode(e, 'a@example.com', '515461', 'ru');
  await sendLoginCode(e, 'a@example.com', '515461', 'en');
  await sendPurchaseEmail(e, 'a@example.com', 'Круглые ягодицы', SITE, 'ru', Date.UTC(2027, 1, 24) / 1000);
  await sendWaitlistEmail(e, 'a@example.com', 'Послеродовое восстановление', `${SITE}/programs/postpartum/`, 'ru');
  await sendGiftEmail(
    e,
    'a@example.com',
    { title: 'Круглые ягодицы', code: 'LILY-ABCD-EFGH', certificateUrl: `${SITE}/gift/certificate/?t=x`, redeemUrl: `${SITE}/gift/`, validUntil: Date.UTC(2027, 11, 24) / 1000, term: { months: 2 } },
    'ru',
  );
  const names = ['код входа RU', 'код входа EN', 'покупка', 'лист ожидания', 'подарок'];
  const list = sent.map((s, i) => ({ name: names[i], html: s.html }));
  list.push({ name: 'цепочка lead-1', html: renderLetter('lead-1', 'ru', sampleVars('lead-1', 'ru'), SITE, `${SITE}/unsubscribe/?u=x&t=y`).html });
  list.push({ name: 'цепочка new-workout EN', html: renderLetter('new-workout', 'en', sampleVars('new-workout', 'en'), SITE, `${SITE}/en/unsubscribe/?u=x&t=y`).html });
  return list;
}

describe('каркас писем', () => {
  it('у каждого письма: метка двух тем, блок тёмной темы, шрифт сайта, знак и LILY', async () => {
    const letters = await allLetters();
    expect(letters).toHaveLength(7);
    for (const { name, html } of letters) {
      expect(html, name).toContain('<meta name="color-scheme" content="light dark">');
      expect(html, name).toContain('<meta name="supported-color-schemes" content="light dark">');
      expect(html, name).toContain('@media (prefers-color-scheme: dark)');
      // шрифт со своего сервера: кириллица и латиница, один файл на все веса
      expect(html, name).toContain("@font-face{font-family:'Cormorant Garamond'");
      expect(html, name).toContain(`url(${SITE}/assets/fonts/cormorant-garamond-normal-cyrillic.woff2)`);
      expect(html, name).toContain(`url(${SITE}/assets/fonts/cormorant-garamond-normal-latin.woff2)`);
      expect(html, name).toContain('font-weight:300 700');
      // шапка: знак двумя картинками (тёмная и светлая) и слово LILY
      expect(html, name).toContain(`src="${SITE}/assets/images/mail/mark.png"`);
      expect(html, name).toContain(`src="${SITE}/assets/images/mail/mark-light.png"`);
      expect(html.match(/<img\b[^>]*>/g)!.every((img) => / alt=""/.test(img)), name).toBe(true);
      expect(html, name).toMatch(/letter-spacing:0\.34em[^>]*>LILY</);
      expect(html, name).toContain('background:#C4A265');
    }
  });

  it('светлая тема стоит во встроенных стилях: письмо без <style> остаётся правильным', async () => {
    for (const { name, html } of await allLetters()) {
      const bare = html.replace(/<style>[\s\S]*?<\/style>/, '');
      expect(bare, name).toMatch(/<body[^>]*style="[^"]*background:#F5F0EB/);
      expect(bare, name).toContain('background:#FDFCFA');
      expect(bare, name).toContain('max-width:480px');
      expect(bare, name).toContain('color:#1A1714');
      // светлый знак без стилей не виден
      expect(bare, name).toMatch(/<div class="lm-mark-dark" style="display:none;[^"]*"><img[^>]*mark-light\.png/);
    }
  });

  it('у каждого элемента с цветом текста есть класс тёмной темы, и у класса есть правило', async () => {
    for (const { name, html } of await allLetters()) {
      const style = html.match(/<style>([\s\S]*?)<\/style>/)![1];
      const dark = style.slice(style.indexOf('@media (prefers-color-scheme: dark)'));
      const tags = html.replace(/<head>[\s\S]*?<\/head>/, '').match(/<[a-z0-9]+\b[^>]*\bstyle="[^"]*"[^>]*>/g) ?? [];
      const colored = tags.filter((t) => /(?:^|[;"\s])color:#/.test(t.match(/style="([^"]*)"/)![1]));
      expect(colored.length, name).toBeGreaterThan(3);
      for (const tag of colored) {
        const cls = tag.match(/class="([^"]*)"/)?.[1] ?? '';
        const lm = cls.split(/\s+/).filter((c) => c.startsWith('lm-'));
        expect(lm.length, `${name}: ${tag.slice(0, 120)}`).toBeGreaterThan(0);
        for (const c of lm) expect(dark, `${name}: .${c}`).toContain(`.${c}{`);
      }
      // фон страницы и карточки в тёмной теме: тёплый чёрный, рамка карточки золотая
      expect(dark, name).toContain('.lm-bg{background:#1A1714!important');
      expect(dark, name).toMatch(/\.lm-card\{background:#1A1714!important;border-color:rgba\(196,162,101,0\.34\)!important/);
      expect(dark, name).toContain('.lm-ink{color:#F5F0EB!important');
      expect(dark, name).toContain('.lm-muted{color:rgba(245,240,235,0.68)!important');
      expect(dark, name).toContain('.lm-link{color:#8A9A7A!important');
    }
  });

  it('шрифт Cormorant Garamond во всех строках; системный остаётся только у мелкой строки «Отписаться»', async () => {
    for (const { name, html } of await allLetters()) {
      const body = html.replace(/<head>[\s\S]*?<\/head>/, '');
      const cells = body.match(/<(?:td|a|div|span)\b[^>]*\bstyle="[^"]*font-size:(?!1px)[^"]*"[^>]*>/g) ?? [];
      expect(cells.length, name).toBeGreaterThan(3);
      for (const cell of cells) {
        if (/font-size:12px/.test(cell)) continue;
        expect(cell, name).toContain("'Cormorant Garamond'");
      }
      expect(body.replace(/<tr><td[^>]*font-size:12px[\s\S]*?<\/td><\/tr>/, ''), name).not.toContain('Arial');
      // ровные цифры: у Cormorant по умолчанию они старого стиля
      expect(body, name).toContain('font-variant-numeric:lining-nums');
    }
  });

  it('шрифт и знак берутся с того сайта, который отправил письмо', async () => {
    expect(mailAssets({ APP_ENV: 'production' } as Env)).toBe(SITE);
    expect(mailAssets({ APP_ENV: 'preview' } as Env)).toBe(PREVIEW);
    expect(mailAssets({ APP_ENV: 'local' } as Env)).toBe(SITE);
    expect(mailAssets({} as Env)).toBe(SITE);
    await sendLoginCode({ ...PROD, APP_ENV: 'preview' } as Env, 'a@example.com', '123456', 'ru');
    expect(sent.at(-1)!.html).toContain(`src="${PREVIEW}/assets/images/mail/mark.png"`);
    expect(sent.at(-1)!.html).toContain(`url(${PREVIEW}/assets/fonts/cormorant-garamond-normal-cyrillic.woff2)`);
    expect(sent.at(-1)!.html).not.toContain(`${SITE}/assets/`);
    // письмо цепочки: адрес сайта, с которого его собрали
    const r = renderLetter('lead-1', 'ru', sampleVars('lead-1', 'ru'), PREVIEW, `${PREVIEW}/unsubscribe/?u=x&t=y`);
    expect(r.html).toContain(`src="${PREVIEW}/assets/images/mail/mark.png"`);
  });
});

describe('письмо с кодом входа', () => {
  it('шесть цифр стоят подряд: их ищут кнопка «Скопировать код» в Gmail и автоподстановка Apple', async () => {
    await sendLoginCode(PROD, 'a@example.com', '515461', 'ru');
    const { html, subject, text } = sent[0];
    expect(visible(html)).toContain('515461');
    // зазор между тройками только отступом: между цифрами нет ни пробела, ни знака
    expect(html).toMatch(/>515<\/span><span[^>]*>461<\/span>/);
    expect(html).not.toMatch(/515[\s\u00a0\u2009&]+461/);
    expect(subject).toBe('Код для входа: 515461');
    expect(text).toBe(
      'Твой код для входа в личный кабинет lily.coach:\n\n515461\n\nКод действует 10 минут. Если ты не запрашивала вход, просто проигнорируй это письмо.\n\nВопросы можно задать Лиле в Telegram: https://t.me/LilyLesik\n',
    );
  });

  it('заголовок, плашка с золотыми цифрами и прежний текст о сроке', async () => {
    await sendLoginCode(PROD, 'a@example.com', '515461', 'ru');
    await sendLoginCode(PROD, 'a@example.com', '515461', 'en');
    const [ru, en] = sent.map((s) => s.html);
    expect(visible(ru)).toContain('Твой код для входа');
    expect(visible(ru)).toContain('в личный кабинет lily.coach');
    expect(visible(ru)).toContain('Код действует 10 минут. Если ты не запрашивала вход, просто проигнорируй это письмо.');
    expect(visible(en)).toContain('Your sign-in code');
    expect(visible(en)).toContain('for your lily.coach account');
    expect(visible(en)).toContain('The code is valid for 10 minutes. If you did not ask to sign in, just ignore this email.');
    for (const html of [ru, en]) {
      const plate = html.match(/<td class="lm-code"[^>]*style="([^"]*)"/)![1];
      expect(plate).toContain('background:#1A1714');
      expect(plate).toContain('color:#D4B87A');
      expect(plate).toContain('font-size:50px');
      expect(plate).toContain('font-weight:600');
      expect(plate).toContain('letter-spacing:0.14em');
      expect(plate).toContain("font-family:'Cormorant Garamond','Times New Roman',Times,serif");
      // письмо с кодом по центру
      expect(html).toMatch(/text-align:center[^"]*"[^>]*>(?:Твой код для входа|Your sign-in code)</);
    }
    // тёмная тема: плашка прозрачная с золотой рамкой
    expect(ru).toMatch(/\.lm-code\{background:rgba\(245,240,235,0\.04\)!important;border-color:#C4A265!important/);
  });
});

describe('остальные письма', () => {
  it('код подарка стоит на такой же плашке, цифры мельче', async () => {
    const gift = (await allLetters()).find((l) => l.name === 'подарок')!.html;
    const cell = gift.match(/<td class="lm-code"[^>]*style="([^"]*)"[^>]*>([^<]*)</)!;
    expect(cell[2]).toBe('LILY-ABCD-EFGH');
    expect(cell[1]).toContain('background:#1A1714');
    expect(cell[1]).toContain('color:#D4B87A');
    expect(Number(cell[1].match(/font-size:(\d+)px/)![1])).toBeLessThan(32);
  });

  it('письма с длинным текстом: заголовок и текст слева, кнопка золотая прописными', async () => {
    for (const { name, html } of (await allLetters()).filter((l) => !l.name.startsWith('код входа'))) {
      const body = html.replace(/<head>[\s\S]*?<\/head>/, '');
      // по центру только шапка: остальные строки без выравнивания по центру
      const centered = body.match(/<td\b[^>]*text-align:center[^>]*>/g) ?? [];
      expect(centered.length, name).toBeLessThanOrEqual(2);
      const button = body.match(/<a\b[^>]*background:#C4A265[^>]*>/)![0];
      expect(button, name).toContain('color:#1A1714');
      expect(button, name).toContain('text-transform:uppercase');
      expect(button, name).toContain('font-size:14px');
      expect(button, name).toContain('font-weight:700');
      expect(button, name).toContain('letter-spacing:0.14em');
      expect(button, name).toContain('border-radius:2px');
      // строка помощи после тонкого разделителя
      expect(body.indexOf('class="lm-hr"'), name).toBeGreaterThan(-1);
      expect(body.indexOf('class="lm-hr"'), name).toBeLessThan(body.indexOf('t.me/LilyLesik'));
    }
  });

  it('«Отписаться» у писем цепочки мелко, 12 px, в самом низу', async () => {
    const r = renderLetter('lead-1', 'ru', sampleVars('lead-1', 'ru'), SITE, `${SITE}/unsubscribe/?u=x&t=y`);
    expect(r.html).toMatch(/<td[^>]*font-size:12px[^>]*><a[^>]*href="https:\/\/lily\.coach\/unsubscribe\/\?u=x&amp;t=y"[^>]*>Отписаться<\/a><\/td>/);
    expect(r.html.lastIndexOf('/unsubscribe/')).toBeGreaterThan(r.html.indexOf('t.me/LilyLesik'));
  });
});

describe('файлы для писем на сайте', () => {
  it('шрифты отдаются любому адресу: почтовая программа грузит их с чужой страницы', () => {
    const lines = headersFile.split('\n');
    const start = lines.findIndex((l: string) => l.trim() === '/assets/fonts/*');
    expect(start).toBeGreaterThan(-1);
    const block: string[] = [];
    for (let i = start + 1; i < lines.length && /^\s+\S/.test(lines[i]); i += 1) block.push(lines[i].trim());
    expect(block).toContain('Access-Control-Allow-Origin: *');
    expect(block).toContain('Cache-Control: public, max-age=31536000, immutable');
    // общего запрета отдавать файлы чужим страницам нет
    expect(headersFile).not.toContain('Cross-Origin-Resource-Policy');
  });
});
