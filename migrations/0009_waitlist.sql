-- Лист ожидания программы, которая «Скоро» (05.12.2026, пункт 4 из списка «что ещё сделаем» Михаила).
-- Посетительница оставляет почту на странице программы; когда продажа откроется, админ рассылает одно письмо.
CREATE TABLE waitlist (
  scope TEXT NOT NULL,
  email TEXT NOT NULL,
  -- язык страницы, на которой оставили почту: на нём и письмо
  locale TEXT NOT NULL DEFAULT 'ru',
  -- utm первого касания (JSON) или NULL
  utm TEXT,
  created_at INTEGER NOT NULL,
  -- когда ушло письмо «программа открылась»; NULL = ещё ждёт
  notified_at INTEGER,
  PRIMARY KEY (scope, email)
);
