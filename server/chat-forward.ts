import type { Env } from './env';
import { catalog } from './catalog';
import { hmacHex } from './crypto';
import { notify } from './telegram';
import { PAGE_NAMES } from './chat-leads';
import type { ChatContext } from './chat';

/**
 * Пересылка разговоров с чатом-помощником в Telegram (с 05.12.2026, Михаил: «транслировать в бота то, что пишут
 * AI-помощнику»; решение «пока без предупреждения в окне и абзаца в политике»). Получают чаты с галочкой «Чат».
 * Уходит вопрос, начало ответа, страница и кто спрашивает (гостья или вошедшая, что у неё куплено).
 * Почта, IP и номер браузера не уходят: вместо номера короткая метка, по которой видно, что вопросы от одного человека.
 * На сервере разговор по-прежнему не хранится: ни в базе, ни в логе.
 */

export const FORWARD_ANSWER_CHARS = 700;

export type ForwardOutcome = 'done' | 'fallback' | 'closed';

export interface ForwardInput {
  question: string;
  /** Текст ответа (при fallback: что показало окно). */
  answer: string;
  outcome: ForwardOutcome;
  ctx: ChatContext;
  /** Метка собеседницы: 4 знака. */
  who: string;
}

function title(scope: string): string {
  return catalog.categories.find((c) => c.slug === scope)?.title.ru ?? scope;
}

function cut(text: string, max: number): string {
  const t = text.trim();
  return t.length > max ? t.slice(0, max).replace(/\s+\S*$/, '') + '…' : t;
}

export function forwardText(f: ForwardInput): string {
  const where = f.ctx.program ? `программа «${f.ctx.program.title.ru}»` : PAGE_NAMES[f.ctx.page];
  const owned = f.ctx.entitlements.filter((e) => e.source !== 'free').map((e) => title(e.scope));
  const person = !f.ctx.loggedIn ? 'гостья' : owned.length ? `вошла, куплено: ${owned.join(', ')}` : 'вошла в кабинет';
  const answer =
    f.outcome === 'closed'
      ? 'Окно закрыли, не дождавшись ответа.'
      : f.outcome === 'fallback'
        ? 'Помощник не ответил сам и предложил написать Лиле.'
        : `Помощник: ${cut(f.answer, FORWARD_ANSWER_CHARS)}`;
  return [
    'Вопрос помощнику',
    `${where}${f.ctx.lang === 'en' ? ', английская версия' : ''} · ${person} · собеседница ${f.who}`,
    '',
    f.question.trim(),
    '',
    answer,
  ].join('\n');
}

/** Короткая метка человека из номера посетителя или id учётки: одна и та же у всех её вопросов, но не сам номер. */
export async function visitorTag(env: Env, visitor: string): Promise<string> {
  return (await hmacHex(`${env.AUTH_SECRET}:chat-forward`, visitor)).slice(0, 4);
}

/** Шлёт разговор в чаты с галочкой «Чат». Ошибки не бросает (notify их глотает). */
export async function forwardChat(env: Env, visitor: string, f: Omit<ForwardInput, 'who'>): Promise<number> {
  try {
    return await notify(env, 'chat', forwardText({ ...f, who: await visitorTag(env, visitor) }));
  } catch (err) {
    console.warn('[chat-forward] failed', String(err));
    return 0;
  }
}
