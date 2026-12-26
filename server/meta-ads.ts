// Чтение статистики рекламного кабинета Meta для раздела «Реклама» в админке (с 26.12.2026).
// Только запросы GET к Marketing API: кампании, расход, показы, клики. Сайт в Meta ничего не меняет и не создаёт.
// Ключ (META_ADS_TOKEN) уходит только в заголовке Authorization, в адрес запроса и в ответ админке не попадает.
import type { Env } from './env';
import { fetchT } from './http';

/** Версия Graph API: та же, что у локальных скриптов рекламы (~/Claude/Artifacts/meta-ads). */
const GRAPH = 'https://graph.facebook.com/v27.0';
/** Сколько секунд помнить ответ Meta: админка перечитывает раздел при каждом открытии, а лимиты Meta на чтение невелики. */
const CACHE_SEC = 5 * 60;

export interface AdCampaign {
  id: string;
  name: string;
  /** effective_status кампании: ACTIVE, PAUSED и другие; '' если Meta её в списке не отдала. */
  status: string;
  /** Расход в минимальных единицах валюты кабинета (центы). */
  spend: number;
  impressions: number;
  /** Клики по ссылке (inline_link_clicks). */
  clicks: number;
  /** Заявки и покупки, как их засчитала сама Meta (пиксель и Conversions API). */
  metaLeads: number;
  metaPurchases: number;
  /** Метки utm_campaign из ссылок объявлений кампании: по ним к кампании привязываются цифры сайта. */
  utms: string[];
}

export interface AdReport {
  account: { name: string; currency: string };
  campaigns: AdCampaign[];
}

/**
 * kind 'meta': Meta не ответила или отказала (ключ истёк, нет прав).
 * kind 'account': ключ видит несколько рекламных кабинетов, а номер нужного не записан (META_AD_ACCOUNT).
 */
export class MetaError extends Error {
  constructor(
    message: string,
    readonly kind: 'meta' | 'account' = 'meta',
  ) {
    super(message);
  }
}

const cache = new Map<string, { at: number; report: AdReport }>();

/** Ошибка Meta для админки: код и текст без ключа (Meta иногда повторяет ключ в тексте ошибки). */
function describe(status: number, body: string, token: string): string {
  let code = '';
  let message = '';
  try {
    const err = (JSON.parse(body) as { error?: { code?: unknown; message?: unknown } }).error;
    if (err) {
      code = err.code === undefined ? '' : String(err.code);
      message = typeof err.message === 'string' ? err.message : '';
    }
  } catch {
    message = '';
  }
  const safe = message
    .split(token)
    .join('…')
    .replace(/[A-Za-z0-9_-]{40,}/g, '…')
    .slice(0, 160);
  return `ответ ${status}${code ? `, код ${code}` : ''}${safe ? `: ${safe}` : ''}`;
}

async function get<T>(token: string, path: string, params: Record<string, string>): Promise<T> {
  const url = `${GRAPH}${path}?${new URLSearchParams(params).toString()}`;
  let res: Response;
  try {
    res = await fetchT(url, { method: 'GET', headers: { authorization: `Bearer ${token}` } }, 12_000);
  } catch {
    throw new MetaError('нет ответа');
  }
  const text = await res.text();
  if (!res.ok) throw new MetaError(describe(res.status, text, token));
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new MetaError(`ответ ${res.status}, не JSON`);
  }
}

const int = (v: unknown): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? n : 0;
};

/** Число действий нужного вида: берётся первый вид из списка, который есть (виды дублируют друг друга, складывать нельзя). */
function actions(list: { action_type?: string; value?: string }[] | undefined, types: string[]): number {
  for (const type of types) {
    const hit = (list ?? []).find((a) => a.action_type === type);
    if (hit) return int(hit.value);
  }
  return 0;
}

/**
 * Номер кабинета в виде «act_123»: из настройки («act_123» или «123») или единственный кабинет ключа.
 * Если ключ видит несколько кабинетов, сайт не угадывает (26.12.2026: ключ Михаила видит три, и выбор «где больше
 * потрачено» взял не кабинет Лили): чужая реклама в админке не нужна, поэтому отчёт не читается, пока номер не записан.
 */
async function account(env: Env, token: string): Promise<{ id: string; name: string; currency: string }> {
  const raw = (env.META_AD_ACCOUNT ?? '').trim();
  if (raw) {
    const id = raw.startsWith('act_') ? raw : `act_${raw}`;
    const a = await get<{ name?: string; currency?: string }>(token, `/${id}`, { fields: 'name,currency' });
    return { id, name: a.name ?? '', currency: a.currency ?? 'EUR' };
  }
  const list = await get<{ data?: { account_id?: string; name?: string; currency?: string; amount_spent?: string }[] }>(token, '/me/adaccounts', {
    fields: 'account_id,name,currency',
    limit: '50',
  });
  const all = (list.data ?? []).filter((a) => a.account_id);
  if (!all.length) throw new MetaError('у ключа нет рекламного кабинета');
  if (all.length > 1) throw new MetaError('у ключа несколько рекламных кабинетов', 'account');
  return { id: `act_${all[0].account_id}`, name: all[0].name ?? '', currency: all[0].currency ?? 'EUR' };
}

/**
 * Кампании с расходом за период since…until (даты «ГГГГ-ММ-ДД» включительно, по часам кабинета), дороже сверху.
 * Кампания без показов за период в отчёт не попадает. MetaError: Meta не ответила или отказала (ключ истёк, нет прав).
 */
export async function adReport(env: Env, since: string, until: string): Promise<AdReport> {
  const token = env.META_ADS_TOKEN;
  if (!token) throw new MetaError('ключ не записан');
  const key = `${token} ${env.META_AD_ACCOUNT ?? ''} ${since} ${until}`;
  const now = Math.floor(Date.now() / 1000);
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_SEC) return hit.report;

  const acc = await account(env, token);
  const [insights, campaigns, ads] = await Promise.all([
    get<{
      data?: {
        campaign_id?: string;
        campaign_name?: string;
        spend?: string;
        impressions?: string;
        inline_link_clicks?: string;
        actions?: { action_type?: string; value?: string }[];
      }[];
    }>(token, `/${acc.id}/insights`, {
      level: 'campaign',
      fields: 'campaign_id,campaign_name,spend,impressions,inline_link_clicks,actions,account_currency',
      time_range: JSON.stringify({ since, until }),
      limit: '200',
    }),
    get<{ data?: { id?: string; name?: string; effective_status?: string }[] }>(token, `/${acc.id}/campaigns`, {
      fields: 'name,effective_status',
      limit: '200',
    }),
    get<{ data?: { campaign_id?: string; creative?: unknown }[] }>(token, `/${acc.id}/ads`, {
      fields: 'campaign_id,creative{url_tags,object_story_spec,asset_feed_spec}',
      limit: '300',
    }),
  ]);

  // Метки из ссылок объявлений: ссылка лежит в разных местах креатива, поэтому ищем по всему его тексту
  const utms = new Map<string, Set<string>>();
  for (const ad of ads.data ?? []) {
    if (!ad.campaign_id || !ad.creative) continue;
    const text = JSON.stringify(ad.creative);
    for (const m of text.matchAll(/utm_campaign(?:=|%3D)([\w-]+)/g)) {
      if (!utms.has(ad.campaign_id)) utms.set(ad.campaign_id, new Set());
      utms.get(ad.campaign_id)!.add(m[1]);
    }
  }
  const status = new Map((campaigns.data ?? []).map((c) => [c.id ?? '', c.effective_status ?? '']));

  const report: AdReport = {
    account: { name: acc.name, currency: acc.currency },
    campaigns: (insights.data ?? [])
      .filter((row) => row.campaign_id)
      .map((row) => ({
        id: row.campaign_id!,
        name: row.campaign_name ?? '',
        status: status.get(row.campaign_id!) ?? '',
        spend: Math.round(Number(row.spend ?? 0) * 100) || 0,
        impressions: int(row.impressions),
        clicks: int(row.inline_link_clicks),
        metaLeads: actions(row.actions, ['lead', 'offsite_conversion.fb_pixel_lead', 'onsite_conversion.lead_grouped']),
        metaPurchases: actions(row.actions, ['purchase', 'omni_purchase', 'offsite_conversion.fb_pixel_purchase']),
        utms: [...(utms.get(row.campaign_id!) ?? [])],
      }))
      .sort((a, b) => b.spend - a.spend),
  };
  cache.set(key, { at: now, report });
  return report;
}
