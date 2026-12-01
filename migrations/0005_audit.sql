-- Аудит 01.12.2026: подтверждённая почта, письмо о покупке с повтором, получатели уведомлений Telegram.

-- Когда владелица почты впервые вошла по коду из письма. NULL = почта ещё не подтверждена:
-- только в такую запись можно войти без кода по ссылке возврата из оплаты.
ALTER TABLE users ADD COLUMN verified_at INTEGER;
-- Все, кто уже есть, считаются подтверждёнными: вход после оплаты у них только по коду.
UPDATE users SET verified_at = created_at;

-- Когда ушло письмо «Доступ открыт». NULL = ещё не ушло, следующий заход повторит.
ALTER TABLE orders ADD COLUMN purchase_email_at INTEGER;
UPDATE orders SET purchase_email_at = created_at;

-- Чаты Telegram, куда бот шлёт уведомления: о покупках (purchases) и о сбоях (alerts).
CREATE TABLE notify_chats (
  chat_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  purchases INTEGER NOT NULL DEFAULT 1,
  alerts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
