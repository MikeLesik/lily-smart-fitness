-- Письма-цепочки (декабрь 2026, этап B1 плана docs/PLAN-DEC-2026.md): согласие, отписка, журнал писем, известные видео.
-- Код в server/email-chains.ts. Выключатель EMAIL_CHAINS в wrangler.toml.

ALTER TABLE users ADD COLUMN consent_at INTEGER;
ALTER TABLE users ADD COLUMN consent_source TEXT;      -- free | profile
ALTER TABLE users ADD COLUMN unsubscribed_at INTEGER;  -- NULL = не отписана
CREATE TABLE email_log (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  letter TEXT NOT NULL,           -- lead-1, start-nudge:glutes, new-workout:glutes-04, access-ending:<id права>
  sent_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, letter)
);
CREATE INDEX email_log_sent_at ON email_log(sent_at);
CREATE TABLE known_videos (
  video_id TEXT PRIMARY KEY,
  first_seen_at INTEGER NOT NULL,
  announce INTEGER NOT NULL DEFAULT 0   -- 1 = о нём пишем купившим
);
