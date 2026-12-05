import type { Env } from './env';
import { fetchT } from './http';

/**
 * Чтение статистики из PostHog для админки (с 05.12.2026, задача Михаила «аналитику сделай сильнее»).
 * Нужен личный ключ PostHog (phx_…, права Query: Read и Project: Read) в секрете POSTHOG_API_KEY.
 * Проект ищется по публичному ключу сайта (POSTHOG_KEY), если номер не задан в POSTHOG_PROJECT_ID.
 * Запросы на языке HogQL, ответ: строки как массивы значений.
 */

export class PosthogError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }
}

/** eu.i.posthog.com (приём событий) → eu.posthog.com (API чтения). */
export function posthogApiHost(env: Env): string {
  const ingest = (env.POSTHOG_HOST ?? 'https://eu.i.posthog.com').replace(/\/$/, '');
  return ingest.replace('://eu.i.', '://eu.').replace('://us.i.', '://us.');
}

export function posthogReadable(env: Env): boolean {
  return Boolean(env.POSTHOG_API_KEY && /^phx_/.test(env.POSTHOG_API_KEY.trim()));
}

async function request<T>(env: Env, path: string, init: RequestInit = {}, timeout = 12000): Promise<T> {
  let res: Response;
  try {
    res = await fetchT(
      posthogApiHost(env) + path,
      {
        ...init,
        headers: { authorization: `Bearer ${(env.POSTHOG_API_KEY ?? '').trim()}`, 'content-type': 'application/json' },
      },
      timeout,
    );
  } catch {
    throw new PosthogError('posthog unreachable');
  }
  const data = (await res.json().catch(() => ({}))) as T & { detail?: string };
  if (!res.ok) throw new PosthogError(data?.detail ?? `posthog ${res.status}`, res.status);
  return data;
}

let projectCache: { key: string; id: string } | null = null;

/** Номер проекта: из POSTHOG_PROJECT_ID или из списка проектов ключа (тот, чей публичный ключ = POSTHOG_KEY). */
export async function posthogProjectId(env: Env): Promise<string> {
  if (env.POSTHOG_PROJECT_ID) return env.POSTHOG_PROJECT_ID;
  const key = env.POSTHOG_API_KEY ?? '';
  if (projectCache && projectCache.key === key) return projectCache.id;
  const data = await request<{ results?: { id: number | string; api_token?: string }[] }>(env, '/api/projects/');
  const list = data.results ?? [];
  const site = list.find((p) => p.api_token && p.api_token === env.POSTHOG_KEY) ?? (list.length === 1 ? list[0] : undefined);
  if (!site) throw new PosthogError('project not found');
  projectCache = { key, id: String(site.id) };
  return projectCache.id;
}

/** Запрос HogQL. name видно в журнале запросов PostHog. */
export async function hogql(env: Env, name: string, query: string): Promise<unknown[][]> {
  const project = await posthogProjectId(env);
  const data = await request<{ results?: unknown[][] }>(
    env,
    `/api/projects/${encodeURIComponent(project)}/query/`,
    { method: 'POST', body: JSON.stringify({ name, query: { kind: 'HogQLQuery', query } }) },
    15000,
  );
  return data.results ?? [];
}

/** Для тестов: забыть найденный проект. */
export function resetPosthogCache(): void {
  projectCache = null;
}
