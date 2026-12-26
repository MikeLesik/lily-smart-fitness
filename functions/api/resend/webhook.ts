import type { Env } from '../../../server/env';
import { json } from '../../../server/http';
import { nowSec } from '../../../server/db';

/** Сообщение старше или новее этого срока не принимается: защита от повтора перехваченного запроса. */
const TOLERANCE_SEC = 5 * 60;

function fromBase64(s: string): Uint8Array | null {
  try {
    return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/**
 * Подпись уведомления Resend (её ставит Svix): HMAC-SHA256 от строки «<svix-id>.<svix-timestamp>.<тело>», ключ это
 * base64 из секрета после «whsec_». В заголовке svix-signature через пробел может быть несколько подписей вида
 * «v1,<base64>» (после смены секрета): достаточно одной верной. Сравнение через crypto.subtle.verify, за постоянное время.
 */
export async function verifyResendSignature(secret: string, id: string, timestamp: string, body: string, header: string, now: number): Promise<boolean> {
  const ts = Number(timestamp);
  if (!id || !Number.isFinite(ts) || Math.abs(now - ts) > TOLERANCE_SEC) return false;
  const raw = fromBase64(secret.replace(/^whsec_/, ''));
  if (!raw || !raw.length) return false;
  const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const data = new TextEncoder().encode(`${id}.${timestamp}.${body}`);
  for (const part of header.split(' ')) {
    const [version, value] = part.split(',');
    if (version !== 'v1' || !value) continue;
    const sig = fromBase64(value);
    if (sig && (await crypto.subtle.verify('HMAC', key, sig, data))) return true;
  }
  return false;
}

/** Событие Resend → столбец email_log. Остальные события (отправлено, клик, задержка) не нужны. */
const COLUMN: Record<string, 'delivered_at' | 'opened_at' | 'bounced_at'> = {
  'email.delivered': 'delivered_at',
  'email.opened': 'opened_at',
  'email.bounced': 'bounced_at',
};

/**
 * POST /api/resend/webhook: уведомления Resend о письмах (с 26.12.2026). Вебхук заводится в кабинете Resend на этот
 * адрес, его секрет лежит в RESEND_WEBHOOK_SECRET. По номеру письма (data.email_id) находится строка email_log
 * (номер записывает runEmailChains) и отмечается: дошло, открыто, адрес отклонён. Время берётся из события, первое
 * записанное не перезаписывается (события приходят не по порядку и повторяются).
 * Жалоба на спам (email.complained) отписывает человека от писем цепочки, как ссылка «Отписаться».
 * Письма не из цепочки (код входа, «Доступ открыт») в журнале не значатся: ответ 200, ничего не меняется.
 * 503 not_configured: секрет не записан; 401 bad_signature: подпись или время не сошлись.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const secret = env.RESEND_WEBHOOK_SECRET;
  if (!secret) return json({ error: 'not_configured' }, 503);

  const body = await request.text();
  const now = nowSec();
  const ok = await verifyResendSignature(
    secret,
    request.headers.get('svix-id') ?? '',
    request.headers.get('svix-timestamp') ?? '',
    body,
    request.headers.get('svix-signature') ?? '',
    now,
  );
  if (!ok) return json({ error: 'bad_signature' }, 401);

  let event: { type?: unknown; created_at?: unknown; data?: { email_id?: unknown } };
  try {
    event = JSON.parse(body);
  } catch {
    return json({ ok: true });
  }
  const emailId = event.data?.email_id;
  if (typeof event.type !== 'string' || typeof emailId !== 'string' || !emailId) return json({ ok: true });
  const parsed = typeof event.created_at === 'string' ? Math.floor(Date.parse(event.created_at) / 1000) : NaN;
  const at = Number.isFinite(parsed) && parsed > 0 ? parsed : now;

  const column = COLUMN[event.type];
  if (column) {
    await env.DB.prepare(`UPDATE email_log SET ${column} = ?1 WHERE resend_id = ?2 AND ${column} IS NULL`).bind(at, emailId).run();
  } else if (event.type === 'email.complained') {
    await env.DB.prepare(
      `UPDATE users SET marketing_consent = 0, unsubscribed_at = COALESCE(unsubscribed_at, ?1)
       WHERE id IN (SELECT user_id FROM email_log WHERE resend_id = ?2)`,
    )
      .bind(now, emailId)
      .run();
    console.log('[resend] complaint: unsubscribed', emailId);
  }
  return json({ ok: true });
};
