-- Пересылка разговоров с чатом-помощником в Telegram (05.12.2026, Михаил: «транслировать в бота то, что пишут AI-помощнику»).
-- Отдельная галочка «Чат» у получателя. Сразу включена тем, кто получает вопросы с сайта; дальше меняется в админке.
ALTER TABLE notify_chats ADD COLUMN chat INTEGER NOT NULL DEFAULT 0;
UPDATE notify_chats SET chat = questions;
