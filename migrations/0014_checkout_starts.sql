-- Начатая, но не законченная оплата (25.12.2026, Михаил: «Нажала «Купить», ввела почту, не оплатила: письмо через час
-- и через сутки»). POST /api/checkout после создания страницы оплаты Stripe записывает, кто и какую программу начал
-- оплачивать (server/checkout-starts.ts); письма checkout-1 и checkout-2 отправляет цепочка (server/email-chains.ts).
-- Одна строка на человека и программу: повторное начало оплаты обновляет created_at.
-- Сессии кошелька (Apple Pay, Google Pay) сюда не пишутся: они готовятся при загрузке страницы, без нажатия «Купить».
-- Старый код таблицу не читает и не пишет: миграцию можно применить до выкладки.
CREATE TABLE checkout_starts (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, scope)
);
CREATE INDEX checkout_starts_created_at ON checkout_starts(created_at);
