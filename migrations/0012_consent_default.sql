-- Галочка «Письма от Лили» по умолчанию (Михаил 18.12.2026): разово ставится тем, кто её ни разу не ставил и не снимал.
-- Снявшие галочку в профиле (consent_at есть) и отписавшиеся по ссылке (unsubscribed_at есть) не трогаются.
-- consent_at = created_at, а не «сейчас»: якорь писем после урока остаётся на дате учётки, старым лидам цепочка заново не уходит.
-- Новые учётки получают ту же галочку в getOrCreateUser (server/db.ts). Схема не меняется, старый код после миграции работает как раньше.

UPDATE users
SET marketing_consent = 1, consent_at = created_at, consent_source = 'default'
WHERE marketing_consent = 0 AND consent_at IS NULL AND unsubscribed_at IS NULL;
