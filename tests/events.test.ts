import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequestPost as events } from '../functions/api/events';
import { call, freshIp, loginAs } from './helpers';

afterEach(() => vi.restoreAllMocks());

const PH = { POSTHOG_KEY: 'phc_test', POSTHOG_HOST: 'https://eu.i.posthog.com' };

function posthogMock() {
  const sent: any[] = [];
  const original = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input as RequestInfo, init);
    if (new URL(req.url).hostname === 'eu.i.posthog.com') {
      sent.push(await req.json());
      return new Response('{"status":"Ok"}');
    }
    return original(input as RequestInfo, init);
  });
  return sent;
}

describe('POST /api/events', () => {
  it('page_view уходит в PostHog как $pageview с путём, UTM и без персоны для гостя', async () => {
    const sent = posthogMock();
    const res = await call(events, {
      env: PH,
      headers: { 'user-agent': 'TestUA/1.0' },
      body: { event: 'page_view', props: { path: '/programs/yagodicy/', referrer: 'https://l.instagram.com/x', locale: 'ru', utm_source: 'instagram', utm_medium: 'bio', utm_campaign: 'nov' } },
    });
    expect(res.status).toBe(204);
    expect(sent).toHaveLength(1);
    const e = sent[0];
    expect(e.event).toBe('$pageview');
    expect(e.distinct_id).toMatch(/^anon_[a-f0-9]{32}$/);
    expect(e.properties).toMatchObject({
      $current_url: 'https://cabinet.lily-smart-fitness.pages.dev/programs/yagodicy/',
      $pathname: '/programs/yagodicy/',
      $referring_domain: 'l.instagram.com',
      $raw_user_agent: 'TestUA/1.0',
      $process_person_profile: false,
      slug: 'yagodicy',
      locale: 'ru',
      utm_source: 'instagram',
      utm_medium: 'bio',
      utm_campaign: 'nov',
    });
  });

  it('анонимный id одинаковый для того же IP и браузера, разный для другого IP', async () => {
    const sent = posthogMock();
    const ip = freshIp();
    const ua = { 'user-agent': 'Same/1' };
    await call(events, { env: PH, ip, headers: ua, body: { event: 'page_view', props: { path: '/' } } });
    await call(events, { env: PH, ip, headers: ua, body: { event: 'checkout_start', props: { slug: 'zaryadka' } } });
    await call(events, { env: PH, ip: freshIp(), headers: ua, body: { event: 'page_view', props: { path: '/' } } });
    expect(sent[0].distinct_id).toBe(sent[1].distinct_id);
    expect(sent[2].distinct_id).not.toBe(sent[0].distinct_id);
  });

  it('вошедшая: distinct_id = id пользователя, как у purchase с сервера', async () => {
    const sent = posthogMock();
    const { cookie, userId } = await loginAs();
    await call(events, { env: PH, cookie, body: { event: 'video_start', props: { slug: 'yagodicy', video_id: 'yagodicy-01' } } });
    expect(sent[0].distinct_id).toBe(userId);
    expect(sent[0].properties.$process_person_profile).toBe(true);
    expect(sent[0].properties).toMatchObject({ slug: 'yagodicy', video_id: 'yagodicy-01' });
  });

  describe('номер посетителя из браузера', () => {
    const VID = 'a3f09c1d5e7b42688d0c1f2e3a4b5c6d';

    it('гостья с номером: один и тот же человек с любого адреса и в любой день', async () => {
      const sent = posthogMock();
      await call(events, { env: PH, ip: freshIp(), headers: { 'user-agent': 'Phone/1' }, body: { event: 'page_view', props: { path: '/', vid: VID } } });
      await call(events, { env: PH, ip: freshIp(), headers: { 'user-agent': 'Phone/1' }, body: { event: 'preview_play', props: { slug: 'glutes', vid: VID } } });
      expect(sent.map((e) => e.distinct_id)).toEqual([`v_${VID}`, `v_${VID}`]);
      expect(sent[0].properties).toMatchObject({ visitor: VID, $process_person_profile: false });
      // В PostHog номер идёт своим свойством, поле vid из браузера туда не попадает
      expect(sent[0].properties.vid).toBeUndefined();
      expect(sent[0].properties.internal).toBeUndefined();
    });

    it('номер не того вида не принимается: считаем по-старому, хешем на день', async () => {
      const sent = posthogMock();
      for (const vid of ['short', VID.toUpperCase(), `${VID}00`, '<script>alert(1)</script>', 42, null]) {
        await call(events, { env: PH, body: { event: 'page_view', props: { path: '/', vid } } });
      }
      expect(sent).toHaveLength(6);
      for (const e of sent) {
        expect(e.distinct_id).toMatch(/^anon_[a-f0-9]{32}$/);
        expect(e.properties.visitor).toBeUndefined();
      }
    });

    it('вход склеивает номер браузера с учёткой: $identify с номером гостьи', async () => {
      const sent = posthogMock();
      const { cookie, userId } = await loginAs();
      await call(events, { env: PH, cookie, body: { event: 'login_success', props: { path: '/login/', vid: VID } } });
      expect(sent.map((e) => e.event).sort()).toEqual(['$identify', 'login_success']);
      const identify = sent.find((e) => e.event === '$identify');
      expect(identify.distinct_id).toBe(userId);
      expect(identify.properties).toMatchObject({ $anon_distinct_id: `v_${VID}`, visitor: VID });
      const login = sent.find((e) => e.event === 'login_success');
      expect(login.distinct_id).toBe(userId);
      expect(login.properties.visitor).toBe(VID);
    });

    it('кабинет тоже склеивает (вход без кода после оплаты, вход до появления номера), остальные страницы нет', async () => {
      const sent = posthogMock();
      const { cookie, userId } = await loginAs();
      await call(events, { env: PH, cookie, body: { event: 'page_view', props: { path: '/account/', vid: VID } } });
      await call(events, { env: PH, cookie, body: { event: 'page_view', props: { path: '/en/account/', vid: VID } } });
      expect(sent.filter((e) => e.event === '$identify')).toHaveLength(2);
      expect(sent.filter((e) => e.event === '$identify').every((e) => e.distinct_id === userId)).toBe(true);

      sent.length = 0;
      await call(events, { env: PH, cookie, body: { event: 'page_view', props: { path: '/programs/glutes/', vid: VID } } });
      await call(events, { env: PH, cookie, body: { event: 'video_start', props: { slug: 'glutes', video_id: 'glutes-01', vid: VID } } });
      expect(sent.map((e) => e.event)).toEqual(['$pageview', 'video_start']);
    });

    it('без номера склеивать нечего; гостья в кабинете (сессии нет) учётку не получает', async () => {
      const sent = posthogMock();
      const { cookie } = await loginAs();
      await call(events, { env: PH, cookie, body: { event: 'login_success', props: { path: '/login/' } } });
      await call(events, { env: PH, body: { event: 'page_view', props: { path: '/account/', vid: VID } } });
      expect(sent.map((e) => e.event)).toEqual(['login_success', '$pageview']);
      expect(sent[1].distinct_id).toBe(`v_${VID}`);
    });

    it('заходы админа помечены internal, чтобы их можно было убрать из отчёта', async () => {
      const sent = posthogMock();
      const admin = await loginAs('boss@example.com');
      const client = await loginAs();
      await call(events, { env: PH, cookie: admin.cookie, body: { event: 'page_view', props: { path: '/', vid: VID } } });
      await call(events, { env: PH, cookie: client.cookie, body: { event: 'page_view', props: { path: '/' } } });
      expect(sent[0].properties.internal).toBe(true);
      expect(sent[1].properties.internal).toBeUndefined();
    });
  });

  it('из сети Meta (проверки ссылок и рекламы) событие уходит с отметкой robot: meta, из других сетей без неё', async () => {
    const sent = posthogMock();
    await call(events, { env: PH, cf: { asn: 32934 }, body: { event: 'page_view', props: { path: '/programs/', referrer: 'https://www.facebook.com/' } } });
    await call(events, { env: PH, cf: { asn: 3352 }, body: { event: 'page_view', props: { path: '/programs/' } } });
    await call(events, { env: PH, body: { event: 'page_view', props: { path: '/' } } });
    expect(sent).toHaveLength(3);
    expect(sent[0].properties.robot).toBe('meta');
    expect(sent[1].properties.robot).toBeUndefined();
    expect(sent[2].properties.robot).toBeUndefined();
  });

  it('только события из плана; лишние свойства отбрасываются', async () => {
    const sent = posthogMock();
    expect((await call(events, { env: PH, body: { event: 'purchase', props: {} } })).status).toBe(400);
    expect((await call(events, { env: PH, body: { event: 'hack' } })).status).toBe(400);
    await call(events, { env: PH, body: { event: 'lead_submit', props: { slug: 'free', email: 'x@example.com', evil: '<script>' } } });
    expect(sent).toHaveLength(1);
    expect(sent[0].properties.email).toBeUndefined();
    expect(sent[0].properties.evil).toBeUndefined();
  });

  it('без POSTHOG_KEY отвечает 204 и ничего не отправляет', async () => {
    const sent = posthogMock();
    expect((await call(events, { body: { event: 'page_view', props: { path: '/' } } })).status).toBe(204);
    expect(sent).toEqual([]);
  });
});
