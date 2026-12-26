-- Админка 26.12.2026 (Михаил: «Все делай» на шесть предложенных доработок).
-- Всё добавлено пустыми столбцами: прежний код сайта с этой схемой работает как раньше.

-- Тестовая учётка: в цифры сводки, блока «Сегодня» и рекламы не идёт. Админы (ADMIN_EMAILS) не идут и без пометки.
ALTER TABLE users ADD COLUMN is_test INTEGER NOT NULL DEFAULT 0;

-- Оплата доступа, выданного вручную (перевод): сумма в минимальных единицах валюты (копейки, центы), валюта, заметка.
ALTER TABLE entitlements ADD COLUMN paid_amount INTEGER;
ALTER TABLE entitlements ADD COLUMN paid_currency TEXT;
ALTER TABLE entitlements ADD COLUMN note TEXT;

-- Доставка письма цепочки: номер письма в Resend и что о нём сообщил Resend (functions/api/resend/webhook.ts).
ALTER TABLE email_log ADD COLUMN resend_id TEXT;
ALTER TABLE email_log ADD COLUMN delivered_at INTEGER;
ALTER TABLE email_log ADD COLUMN opened_at INTEGER;
ALTER TABLE email_log ADD COLUMN bounced_at INTEGER;
CREATE INDEX email_log_resend_id ON email_log(resend_id);
