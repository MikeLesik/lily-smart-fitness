import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequestPost as events } from '../functions/api/events';
import { hmacHex } from '../server/crypto';
import type { Env } from '../server/env';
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

  describe('замер: сколько были на странице и докуда долистали', () => {
    const VID = 'b4e19d2c6f8a43799e1d2a3b4c5d6e7f';

    /** Счётчик запросов этого адреса за текущий час доведён до упора: следующий запрос уже сверх лимита. */
    async function exhaust(key: string): Promise<void> {
      const now = Math.floor(Date.now() / 1000);
      await env.DB.prepare('INSERT OR REPLACE INTO rate_limits (key, window_start, count) VALUES (?, ?, ?)')
        .bind(await hmacHex((env as unknown as Env).AUTH_SECRET, `rl:${key}`), now - (now % 3600), 1_000_000)
        .run();
    }

    it('page_time уходит с числом секунд, page_scroll с процентом; страница, метки и посетитель как у просмотра', async () => {
      const sent = posthogMock();
      const page = { path: '/programs/glutes/', vid: VID, locale: 'ru', utm_source: 'meta_ads', utm_medium: 'paid', utm_campaign: 'glutes_test_1' };
      expect((await call(events, { env: PH, body: { event: 'page_time', props: { ...page, seconds: 15 } } })).status).toBe(204);
      expect((await call(events, { env: PH, body: { event: 'page_scroll', props: { ...page, percent: 50 } } })).status).toBe(204);
      expect(sent.map((e) => e.event)).toEqual(['page_time', 'page_scroll']);
      expect(sent.map((e) => e.distinct_id)).toEqual([`v_${VID}`, `v_${VID}`]);
      expect(sent[0].properties).toMatchObject({ seconds: 15, slug: 'glutes', $pathname: '/programs/glutes/', utm_source: 'meta_ads', utm_campaign: 'glutes_test_1', visitor: VID });
      expect(sent[0].properties.percent).toBeUndefined();
      expect(sent[1].properties).toMatchObject({ percent: 50, slug: 'glutes', utm_source: 'meta_ads' });
      expect(sent[1].properties.seconds).toBeUndefined();
    });

    it('принимаются все отметки, которые шлёт скрипт', async () => {
      const sent = posthogMock();
      for (const seconds of [5, 15, 30, 60, 120, 300]) await call(events, { env: PH, body: { event: 'page_time', props: { path: '/', seconds } } });
      for (const percent of [10, 25, 50, 75, 100]) await call(events, { env: PH, body: { event: 'page_scroll', props: { path: '/', percent } } });
      expect(sent.map((e) => e.properties.seconds ?? e.properties.percent)).toEqual([5, 15, 30, 60, 120, 300, 10, 25, 50, 75, 100]);
    });

    it('другое число, строка или пусто: 400, в PostHog ничего не уходит', async () => {
      const sent = posthogMock();
      for (const props of [{ seconds: 7 }, { seconds: '15' }, { seconds: -5 }, { seconds: 15.5 }, { seconds: null }, {}, { percent: 50 }]) {
        expect((await call(events, { env: PH, body: { event: 'page_time', props: { path: '/', ...props } } })).status).toBe(400);
      }
      for (const props of [{ percent: 33 }, { percent: '50' }, { percent: 1000 }, { percent: 0 }, {}, { seconds: 15 }]) {
        expect((await call(events, { env: PH, body: { event: 'page_scroll', props: { path: '/', ...props } } })).status).toBe(400);
      }
      expect((await call(events, { env: PH, body: { event: 'page_time' } })).status).toBe(400);
      expect(sent).toEqual([]);
    });

    it('у остальных событий секунды и процент в PostHog не попадают', async () => {
      const sent = posthogMock();
      await call(events, { env: PH, body: { event: 'page_view', props: { path: '/', seconds: 15, percent: 50 } } });
      await call(events, { env: PH, body: { event: 'page_time', props: { path: '/', seconds: 15, percent: 50 } } });
      expect(sent[0].properties.seconds).toBeUndefined();
      expect(sent[0].properties.percent).toBeUndefined();
      expect(sent[1].properties.seconds).toBe(15);
      expect(sent[1].properties.percent).toBeUndefined();
    });

    it('у замера свой счётчик запросов: он не съедает лимит просмотров и покупок', async () => {
      const sent = posthogMock();
      const ip = freshIp();
      // Замер с адреса сверх своего лимита: молча отбрасывается, остальные события с того же адреса идут
      await exhaust(`events:engage:ip:${ip}`);
      expect((await call(events, { env: PH, ip, body: { event: 'page_time', props: { path: '/', seconds: 5 } } })).status).toBe(204);
      expect((await call(events, { env: PH, ip, body: { event: 'page_scroll', props: { path: '/', percent: 25 } } })).status).toBe(204);
      expect(sent).toEqual([]);
      await call(events, { env: PH, ip, body: { event: 'page_view', props: { path: '/' } } });
      await call(events, { env: PH, ip, body: { event: 'checkout_start', props: { slug: 'glutes' } } });
      expect(sent.map((e) => e.event)).toEqual(['$pageview', 'checkout_start']);
    });

    it('и наоборот: лимит остальных событий исчерпан, замер с того же адреса идёт своим счётчиком', async () => {
      const sent = posthogMock();
      const ip = freshIp();
      await exhaust(`events:ip:${ip}`);
      await call(events, { env: PH, ip, body: { event: 'page_view', props: { path: '/' } } });
      expect(sent).toEqual([]);
      await call(events, { env: PH, ip, body: { event: 'page_time', props: { path: '/', seconds: 5 } } });
      expect(sent.map((e) => e.event)).toEqual(['page_time']);
    });
  });

  describe('страница видео в кабинете (video_page, js/account.js)', () => {
    it('уходит с состоянием, программой и видео', async () => {
      const sent = posthogMock();
      for (const state of ['shown', 'no_sdk', 'wait10', 'wait30', 'locked', 'elsewhere', 'unavailable', 'network']) {
        expect((await call(events, { env: PH, body: { event: 'video_page', props: { path: '/account/', state, slug: 'free', video_id: 'free-02' } } })).status).toBe(204);
      }
      expect(sent.map((e) => e.properties.state)).toEqual(['shown', 'no_sdk', 'wait10', 'wait30', 'locked', 'elsewhere', 'unavailable', 'network']);
      expect(sent[0]).toMatchObject({ event: 'video_page', properties: { slug: 'free', video_id: 'free-02', $pathname: '/account/' } });
    });

    it('незнакомое состояние: 400', async () => {
      const sent = posthogMock();
      for (const props of [{ state: 'playing' }, { state: 10 }, {}]) {
        expect((await call(events, { env: PH, body: { event: 'video_page', props: { path: '/account/', ...props } } })).status).toBe(400);
      }
      expect(sent).toEqual([]);
    });
  });

  describe('петля первого экрана страницы программы (hero_loop, js/program.js)', () => {
    it('уходит с состоянием петли: пошла сама, браузер отказал или выключена', async () => {
      const sent = posthogMock();
      for (const state of ['playing', 'blocked', 'off']) {
        expect((await call(events, { env: PH, body: { event: 'hero_loop', props: { path: '/programs/glutes/', state } } })).status).toBe(204);
      }
      expect(sent.map((e) => e.event)).toEqual(['hero_loop', 'hero_loop', 'hero_loop']);
      expect(sent.map((e) => e.properties.state)).toEqual(['playing', 'blocked', 'off']);
      expect(sent[0].properties).toMatchObject({ slug: 'glutes', $pathname: '/programs/glutes/' });
    });

    it('незнакомое состояние или без него: 400, в PostHog ничего не уходит', async () => {
      const sent = posthogMock();
      for (const props of [{ state: 'paused' }, { state: 1 }, { state: '' }, {}]) {
        expect((await call(events, { env: PH, body: { event: 'hero_loop', props: { path: '/programs/glutes/', ...props } } })).status).toBe(400);
      }
      expect(sent).toEqual([]);
    });

    it('у остальных событий состояние петли в PostHog не попадает', async () => {
      const sent = posthogMock();
      await call(events, { env: PH, body: { event: 'page_view', props: { path: '/', state: 'playing' } } });
      expect(sent[0].properties.state).toBeUndefined();
    });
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
