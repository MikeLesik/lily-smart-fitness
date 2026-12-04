-- Чат-помощник на сайте (04.12.2026): вопросы, которые посетительница передала Лиле, и их получатели в Telegram.
-- Сама переписка с помощником в базе не хранится: она живёт во вкладке браузера.

-- Третий вид уведомлений: «Вопросы» (вопрос с сайта, переданный Лиле). Сначала он включён тем, кто получает «Покупки».
ALTER TABLE notify_chats ADD COLUMN questions INTEGER NOT NULL DEFAULT 0;
UPDATE notify_chats SET questions = purchases;

-- Вопрос Лиле из окна чата: то, что посетительница сама написала в форме, и как с ней связаться.
CREATE TABLE chat_leads (
  id TEXT PRIMARY KEY,
  -- email в нижнем регистре или ник Telegram без «@»
  contact TEXT NOT NULL,
  contact_kind TEXT NOT NULL CHECK (contact_kind IN ('email', 'telegram')),
  message TEXT NOT NULL,
  -- откуда открыли окно: home | program | programs | account | free | other
  page TEXT NOT NULL,
  -- код программы, если окно открыто на её странице
  slug TEXT,
  locale TEXT NOT NULL DEFAULT 'ru',
  -- если посетительница вошла в кабинет
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  -- new = ждёт ответа, done = Лиля ответила (ставится в админке)
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'done')),
  -- скольким чатам Telegram ушло сообщение; 0 = вопрос виден только в админке
  notified INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX chat_leads_created ON chat_leads (created_at);
