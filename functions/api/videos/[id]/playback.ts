import type { Env } from '../../../../server/env';
import { json } from '../../../../server/http';
import { findVideo } from '../../../../server/catalog';
import { canWatch } from '../../../../server/access';
import { getActiveEntitlements } from '../../../../server/db';
import { getSession } from '../../../../server/session';
import { getPlayback } from '../../../../server/video-provider';
import { claimPlayback, isSingleDeviceVideo } from '../../../../server/playback-lock';
import { adminEmails } from '../../../../server/admin';

/**
 * GET → { kind: 'iframe', url, expiresAt } (подписанная ссылка на 2 часа).
 * 401 login_required, 403 forbidden (на предпросмотре платное видео только админам), 404 not_found, 503 video_unavailable.
 * Платное видео заодно закрепляется за этим устройством (server/playback-lock.ts).
 */
export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  const id = typeof params.id === 'string' ? params.id : '';
  const found = findVideo(id);
  if (!found) return json({ error: 'not_found' }, 404);

  const session = await getSession(env, request);
  const user = session?.user ?? null;
  const entitlements = user ? await getActiveEntitlements(env, user.id) : [];
  if (!canWatch(found.video, found.category, user, entitlements)) {
    return user ? json({ error: 'forbidden' }, 403) : json({ error: 'login_required' }, 401);
  }

  // Предпросмотр открыт всем и принимает тестовую карту Stripe, а видео те же, что на боевом сайте:
  // платное видео там получают только админы. Превью и бесплатный урок работают как обычно.
  if (env.APP_ENV === 'preview' && isSingleDeviceVideo(found.video, found.category) && !(user && adminEmails(env).includes(user.email))) {
    return json({ error: 'forbidden', reason: 'preview_admins_only' }, 403);
  }

  const playback = await getPlayback(env, found.video);
  if (!playback) return json({ error: 'video_unavailable' }, 503);
  if (session && isSingleDeviceVideo(found.video, found.category)) {
    await claimPlayback(env, session.user.id, session.sessionHash, found.video.id);
  }
  return json(playback);
};
