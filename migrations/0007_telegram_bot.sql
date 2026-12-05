-- Бот уведомлений отвечает сам (05.12.2026). Telegram присылает сообщения боту на /api/telegram/webhook,
-- бот отвечает на «Старт» и запоминает чат. Из этого списка админ подключает получателей.
-- Раньше список брали из getUpdates, но он не работает, когда у бота задан вебхук.
CREATE TABLE telegram_seen (
  chat_id TEXT PRIMARY KEY,
  -- имя человека или название группы, как их показывает Telegram
  title TEXT NOT NULL,
  -- ник без «@», если есть
  username TEXT,
  last_seen INTEGER NOT NULL
);

CREATE INDEX telegram_seen_last ON telegram_seen (last_seen);
