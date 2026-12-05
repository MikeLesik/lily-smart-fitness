-- Подарочный сертификат (с 05.12.2026): программу оплачивают в подарок, покупательница получает код,
-- получательница вводит его на /gift/ и получает доступ со дня активации.
-- Заказ подарка обычный (orders), права при оплате не выдаются: право появляется при активации,
-- у получательницы, с order_id этого заказа (так полный возврат закрывает и его).

CREATE TABLE gifts (
  id TEXT PRIMARY KEY,
  -- Код с сертификата, LILY-XXXX-XXXX (без похожих знаков 0, O, 1, I, L). Хранится как есть:
  -- покупательница видит его на странице сертификата, админ в админке.
  code TEXT NOT NULL UNIQUE,
  -- Случайный ключ ссылки на страницу сертификата (/gift/certificate/?t=...).
  token TEXT NOT NULL UNIQUE,
  scope TEXT NOT NULL,
  order_id TEXT NOT NULL UNIQUE REFERENCES orders(id),
  locale TEXT NOT NULL DEFAULT 'ru',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'redeemed', 'cancelled')),
  -- До какого момента код можно активировать (секунды Unix): год с оплаты.
  valid_until INTEGER NOT NULL,
  redeemed_by TEXT REFERENCES users(id),
  redeemed_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX gifts_redeemed_by ON gifts(redeemed_by);
