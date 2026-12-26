import type { Env } from '../../../server/env';
import { clientIp, json, readJson } from '../../../server/http';
import { getSessionUser } from '../../../server/session';
import { getActiveEntitlements } from '../../../server/db';
import { freeWorkoutOf } from '../../../server/catalog';
import { hit } from '../../../server/ratelimit';
import { alert } from '../../../server/telegram';
import {
  chatConfigured,
  chatEvents,
  chatLang,
  chatPage,
  chatProgram,
  ChatUpstreamError,
  fallbackEvent,
  IP_DAILY,
  IP_PER_MINUTE,
  MAX_MESSAGE_CHARS,
  openClaudeStream,
  requestBody,
  SITE_DAILY,
  VISITOR_DAILY,
  type ChatContext,
  type ChatEvent,
} from '../../../server/chat';
import { chatSuggestions } from '../../../server/chat-suggestions';
import { forwardChat, type ForwardOutcome } from '../../../server/chat-forward';

const DAY = 24 * 60 * 60;
/** Номер посетителя из браузера (analytics.js) или номер вкладки, который chat.js заводит сам. */
const VISITOR = /^[a-f0-9]{32}$/;

async function context(env: Env, request: Request, body: { page?: unknown; slug?: unknown; lang?: unknown }): Promise<{ ctx: ChatContext; userId: string | null }> {
  const user = await getSessionUser(env, request);
  const program = chatProgram(body.slug);
  const page = chatPage(body.page);
  return {
    userId: user?.id ?? null,
    ctx: {
      // Страница программы без известной программы (сняли с сайта): обычный разговор о сайте
      page: page === 'program' && !program ? 'other' : page,
      // На /free/<программа>/ (бесплатная тренировка-проба) программа тоже известна; у урока /free/ её нет
      program: page === 'program' || (page === 'free' && program && freeWorkoutOf(program)) ? program : null,
      lang: chatLang(body.lang),
      loggedIn: Boolean(user),
      entitlements: user ? await getActiveEntitlements(env, user.id) : [],
    },
  };
}

/**
 * GET ?page=&slug=&lang= → { enabled, suggestions: [..] }.
 * enabled: помощник включён (задан ключ Claude). suggestions: готовые вопросы для этой страницы и этой посетительницы.
 */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const q = new URL(request.url).searchParams;
  const { ctx } = await context(env, request, { page: q.get('page'), slug: q.get('slug'), lang: q.get('lang') });
  return json({ enabled: chatConfigured(env), suggestions: chatSuggestions(ctx) });
};

function sse(event: ChatEvent): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`);
}

/**
 * POST { message, history: [{ role, text, actions? }], page, slug, lang, visitor } → поток событий (text/event-stream):
 *   { type: 'delta', text }, в конце { type: 'done', text, actions } или { type: 'fallback', text, actions, reason }.
 * Ошибки до начала ответа обычным JSON: 400 empty | too_long, 429 limit (scope: visitor | site), 503 not_configured | busy,
 * 502 upstream.
 * Переписка на сервере не хранится и в лог не пишется: историю присылает браузер. С 05.12.2026 вопрос и начало ответа
 * уходят в Telegram тем, у кого в админке стоит галочка «Чат» (server/chat-forward.ts).
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  if (!chatConfigured(env)) return json({ error: 'not_configured' }, 503);

  const body = await readJson<{ message: string; history: unknown; page: string; slug: string; lang: string; visitor: string }>(request);
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  if (!message) return json({ error: 'empty' }, 400);
  if (message.length > MAX_MESSAGE_CHARS) return json({ error: 'too_long', max: MAX_MESSAGE_CHARS }, 400);

  const { ctx, userId } = await context(env, request, body);
  const ip = clientIp(request);
  const visitor = userId ?? (typeof body.visitor === 'string' && VISITOR.test(body.visitor) ? body.visitor : `ip:${ip}`);

  // Лимиты считаются по порядку: адрес (частота и день), посетительница, весь сайт
  const allowed =
    (await hit(env, `chat:ipm:${ip}`, IP_PER_MINUTE, 60)) &&
    (await hit(env, `chat:ipd:${ip}`, IP_DAILY, DAY)) &&
    (await hit(env, `chat:v:${visitor}`, VISITOR_DAILY, DAY));
  if (!allowed) return json({ error: 'limit', scope: 'visitor' }, 429);
  if (!(await hit(env, 'chat:site', SITE_DAILY, DAY))) {
    // Один раз в день: потолок держится до полуночи UTC, повторять оповещение незачем
    if (await hit(env, 'chat:site-alert', 1, DAY)) {
      waitUntil(alert(env, 'chat:site', `Чат-помощник дошёл до потолка ${SITE_DAILY} ответов в день и до завтра отвечает ссылкой на Telegram Лили.`));
    }
    return json({ error: 'limit', scope: 'site' }, 429);
  }

  let upstream: Response;
  try {
    upstream = await openClaudeStream(env, requestBody(ctx, body.history, message));
  } catch (err) {
    const e = err instanceof ChatUpstreamError ? err : new ChatUpstreamError(0, 'error', String(err));
    // Перегрузка и лимит Claude проходят сами; остальное (ключ, формат запроса, баланс) должен увидеть человек
    const busy = e.status === 429 || e.status === 529 || e.status === 503 || e.status === 0;
    if (busy) {
      console.warn(`[chat] Claude занят: ${e.status} ${e.kind}`);
      return json({ error: 'busy' }, 503);
    }
    waitUntil(alert(env, `chat:upstream:${e.status}`, `Чат-помощник не отвечает: Claude вернул ${e.status} ${e.kind}. ${e.message}`));
    return json({ error: 'upstream' }, 502);
  }

  const events = chatEvents(upstream, ctx);
  // Разговор уходит в Telegram (галочка «Чат» у получателя) один раз: после ответа или когда окно закрыли раньше
  let forwarded = false;
  const forward = (outcome: ForwardOutcome, answer = ''): Promise<unknown> => {
    if (forwarded) return Promise.resolve();
    forwarded = true;
    return forwardChat(env, visitor, { question: message, answer, outcome, ctx });
  };
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await events.next();
        if (next.done) {
          controller.close();
          return;
        }
        controller.enqueue(sse(next.value));
        // Окно уже получило конец ответа; пересылка идёт до закрытия потока, ответ этим не задерживается
        if (next.value.type === 'done' || next.value.type === 'fallback') await forward(next.value.type, next.value.text);
      } catch (err) {
        console.warn('[chat] stream failed', String(err));
        const fb = fallbackEvent(ctx.lang, 'stream_error');
        controller.enqueue(sse(fb));
        await forward('fallback', fb.text);
        controller.close();
      }
    },
    // Окно закрыли, не дождавшись ответа: бросаем и чтение Claude
    async cancel() {
      waitUntil(forward('closed'));
      await events.return(undefined);
    },
  });
  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      // no-transform: по пути ответ не сжимают и не копят, слова доходят по мере появления
      'cache-control': 'no-store, no-transform',
      'x-accel-buffering': 'no',
    },
  });
};
