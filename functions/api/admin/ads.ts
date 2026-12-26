import type { Env } from '../../../server/env';
import { json } from '../../../server/http';
import { adminList, realUser, requireAdmin } from '../../../server/admin';
import { endOfDay } from '../../../server/catalog';
import { MetaError, adReport } from '../../../server/meta-ads';

const DAY = 86400;
/** Метка источника в ссылках рекламы Meta (utm_source). По ней сайт узнаёт пришедших с рекламы. */
const AD_SOURCE = 'meta_ads';

interface Site {
  leads: number;
  checkouts: number;
  purchases: number;
  revenue: number;
}

const emptySite = (): Site => ({ leads: 0, checkouts: 0, purchases: 0, revenue: 0 });

/** Дата по Мадриду «ГГГГ-ММ-ДД» для момента ts (секунды). */
function madridDate(ts: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ts * 1000));
}

/**
 * Раздел «Реклама» в админке (с 26.12.2026), только для админов.
 * GET ?days=7|30|90 (по умолчанию 7: сегодня и шесть дней до него, по Мадриду) → {
 *   configured: записан ли ключ Meta (META_ADS_TOKEN); days, since, until;
 *   account: { name, currency } — рекламный кабинет;
 *   campaigns: [{ id, name, status, spend, impressions, clicks, metaLeads, metaPurchases, site }] — кампании с показами
 *     за период, дороже сверху; spend в центах; site: { leads, checkouts, purchases, revenue } — что сделали на сайте
 *     люди, пришедшие по ссылкам этой кампании (метки utm_campaign её объявлений);
 *   other: [{ utm, leads, checkouts, purchases, revenue }] — люди с рекламы, чья метка не нашлась ни в одной кампании
 *     (старые объявления; без ключа Meta сюда идут все);
 *   totals: { spend, impressions, clicks, leads, checkouts, purchases, revenue };
 *   error: 'meta' и detail, если Meta не ответила или отказала; error: 'account', если ключ видит несколько рекламных
 *     кабинетов, а номер нужного не записан в META_AD_ACCOUNT (сайт не угадывает, чтобы не показать чужой): цифры сайта
 *     при этом отдаются.
 * }
 * Цифры сайта: человек пришёл с меткой utm_source=meta_ads (первое касание, users.utm_*); заявка = право на бесплатный
 * урок, выданное за период; начатая оплата = строка checkout_starts; покупка = оплаченный заказ. Тестовые учётки и админы
 * не считаются. Из Meta только читается; ключ в ответ не попадает.
 */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const admin = await requireAdmin(env, request);
  if (admin instanceof Response) return admin;

  const asked = Number(new URL(request.url).searchParams.get('days'));
  const days = [7, 30, 90].includes(asked) ? asked : 7;
  const now = Math.floor(Date.now() / 1000);
  const until = madridDate(now);
  const since = madridDate(now - (days - 1) * DAY);
  // Начало дня since по Мадриду: тот же период, что считает Meta
  const from = endOfDay(since) - (DAY - 1);

  const admins = adminList(env);
  const who = `u.utm_source = '${AD_SOURCE}' AND ${realUser('u', '?2')}`;
  const [leads, checkouts, purchases] = await Promise.all([
    env.DB.prepare(
      `SELECT COALESCE(u.utm_campaign, '') AS utm, COUNT(DISTINCT u.id) AS n
       FROM entitlements e JOIN users u ON u.id = e.user_id
       WHERE e.source = 'free' AND e.created_at >= ?1 AND ${who} GROUP BY utm`,
    )
      .bind(from, admins)
      .all<{ utm: string; n: number }>(),
    env.DB.prepare(
      `SELECT COALESCE(u.utm_campaign, '') AS utm, COUNT(DISTINCT u.id) AS n
       FROM checkout_starts s JOIN users u ON u.id = s.user_id
       WHERE s.created_at >= ?1 AND ${who} GROUP BY utm`,
    )
      .bind(from, admins)
      .all<{ utm: string; n: number }>(),
    env.DB.prepare(
      `SELECT COALESCE(u.utm_campaign, '') AS utm, COUNT(*) AS n, COALESCE(SUM(o.amount), 0) AS sum
       FROM orders o JOIN users u ON u.id = o.user_id
       WHERE o.status = 'paid' AND o.created_at >= ?1 AND ${who} GROUP BY utm`,
    )
      .bind(from, admins)
      .all<{ utm: string; n: number; sum: number }>(),
  ]);

  const byUtm = new Map<string, Site>();
  const at = (utm: string): Site => {
    if (!byUtm.has(utm)) byUtm.set(utm, emptySite());
    return byUtm.get(utm)!;
  };
  for (const r of leads.results) at(r.utm).leads = Number(r.n);
  for (const r of checkouts.results) at(r.utm).checkouts = Number(r.n);
  for (const r of purchases.results) {
    at(r.utm).purchases = Number(r.n);
    at(r.utm).revenue = Number(r.sum);
  }

  const base = { days, since, until };
  const totals = { spend: 0, impressions: 0, clicks: 0, ...emptySite() };
  for (const s of byUtm.values()) {
    totals.leads += s.leads;
    totals.checkouts += s.checkouts;
    totals.purchases += s.purchases;
    totals.revenue += s.revenue;
  }
  const rest = (used: Set<string>) =>
    [...byUtm.entries()]
      .filter(([utm]) => !used.has(utm))
      .map(([utm, s]) => ({ utm, ...s }))
      .sort((a, b) => b.leads + b.purchases - (a.leads + a.purchases) || a.utm.localeCompare(b.utm));

  if (!env.META_ADS_TOKEN) return json({ configured: false, ...base, totals, campaigns: [], other: rest(new Set()) });

  let report;
  try {
    report = await adReport(env, since, until);
  } catch (err) {
    if (!(err instanceof MetaError)) throw err;
    console.warn('[ads] meta', err.message);
    return json({ configured: true, error: err.kind, detail: err.message, ...base, totals, campaigns: [], other: rest(new Set()) });
  }

  const used = new Set<string>();
  const campaigns = report.campaigns.map((c) => {
    const site = emptySite();
    for (const utm of c.utms) {
      // Одна метка в двух кампаниях: цифры сайта достаются первой (той, что дороже), иначе они посчитались бы дважды
      if (used.has(utm)) continue;
      used.add(utm);
      const s = byUtm.get(utm);
      if (!s) continue;
      site.leads += s.leads;
      site.checkouts += s.checkouts;
      site.purchases += s.purchases;
      site.revenue += s.revenue;
    }
    totals.spend += c.spend;
    totals.impressions += c.impressions;
    totals.clicks += c.clicks;
    return { id: c.id, name: c.name, status: c.status, spend: c.spend, impressions: c.impressions, clicks: c.clicks, metaLeads: c.metaLeads, metaPurchases: c.metaPurchases, site };
  });

  return json({ configured: true, ...base, account: report.account, totals, campaigns, other: rest(used) });
};
