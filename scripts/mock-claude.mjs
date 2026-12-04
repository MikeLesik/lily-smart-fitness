// Подставной Claude для локальной проверки окна «Задать вопрос» без ключа и без расходов.
// Отвечает потоком в том же виде, что Messages API (SSE: message_start, content_block_delta, message_delta, message_stop),
// по словам из последнего вопроса. Это не помощник: тексты здесь заранее написаны, они нужны только чтобы посмотреть окно.
//
// Запуск:
//   node scripts/mock-claude.mjs                      (порт 8799)
//   npx wrangler pages dev --port 8790 -b ANTHROPIC_API_KEY=mock -b ANTHROPIC_API_URL=http://127.0.0.1:8799/v1/messages
// ANTHROPIC_API_URL действует только при APP_ENV local или test (server/chat.ts).
//
// Особые вопросы: «отказ» (модель отказалась), «пусто» (пустой ответ), «ошибка» (Claude вернул 500), «занят» (529), «долго» (медленный ответ).
import { createServer } from 'node:http';

const PORT = Number(process.env.PORT ?? 8799);

/** [что ищем в вопросе, ответ со строкой <next>] */
const ANSWERS = [
  [/что нужно|инвентар|понадоб|what do i need/i, 'Для программы нужны коврик, резинка и гантель. Вместо гантели подойдёт бутылка воды.\n\nК третьей тренировке пригодится слайдер: его заменят носки на гладком полу.\n<next>preview, buy</next>'],
  [/новичк|beginner/i, 'Да, подойдёт. Лиля объясняет каждое движение: положение стоп, дыхание, технику. Начни с короткого видео про дыхание и разминки.\n<next>preview, buy</next>'],
  [/росси|russia/i, 'Stripe не принимает российские карты. Напиши Лиле: она подскажет, как оплатить переводом, и откроет доступ вручную.\n<next>ask_lily, telegram</next>'],
  [/остальн|когда выйд|come out/i, 'Сейчас открыты 3 тренировки из 8. Новые выходят по понедельникам и четвергам и сами появляются в кабинете, ближайшая 7 декабря. Доступ 60 дней с момента оплаты.\n<next>buy</next>'],
  [/сопровожд|coaching/i, 'Программы это готовые видеотренировки: платишь один раз и занимаешься сама. Сопровождение это работа с Лилей лично: питание, тренировки и режим под тебя, от €229 в месяц.\n\nЕсли хочешь сопровождение, передай Лиле пару слов о своей цели.\n<next>coaching, ask_lily</next>'],
  [/выбрать|choose/i, 'Расскажи пару слов о цели: подтянуть ягодицы, восстановиться после родов или что-то другое?\n<next></next>'],
  [/код|code/i, 'Проверь папку «Спам» и адрес почты, потом запроси код ещё раз: новый можно получить через минуту. Входить нужно с той почтой, на которую оформлена покупка.\n<next>login, ask_lily</next>'],
  [/бесплатн|free/i, 'Это короткий урок про диастаз: три причины, почему живот не уходит после родов, и что с этим делать. Оставляешь email, и урок открывается в кабинете.\n<next>free</next>'],
  [/болит|кровотеч/i, 'Мне жаль, что тебе плохо. С такими симптомами, пожалуйста, обратись к врачу как можно скорее, а тренировки отложи.\n<next></next>'],
];
const DEFAULT = 'Хороший вопрос. Точного ответа у меня нет, лучше уточнить у Лили: она ответит лично.\n<next>ask_lily, telegram</next>';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function lastQuestion(body) {
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  const last = messages.at(-1);
  return typeof last?.content === 'string' ? last.content : '';
}

createServer(async (req, res) => {
  if (req.method !== 'POST') {
    res.writeHead(404).end();
    return;
  }
  let raw = '';
  for await (const chunk of req) raw += chunk;
  let body = null;
  try {
    body = JSON.parse(raw);
  } catch {
    /* пустое тело */
  }
  const question = lastQuestion(body);
  const system = Array.isArray(body?.system) ? body.system.map((b) => b.text?.length ?? 0) : [];
  console.log(`[mock-claude] model=${body?.model} effort=${body?.output_config?.effort} system=${system.join('+')} messages=${body?.messages?.length} вопрос: ${question.slice(0, 80)}`);

  if (/ошибка/i.test(question)) {
    res.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'mock failure' } }));
    return;
  }
  if (/занят/i.test(question)) {
    res.writeHead(529, { 'content-type': 'application/json' }).end(JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }));
    return;
  }

  const refusal = /отказ/i.test(question);
  const empty = /пусто/i.test(question);
  const slow = /долго/i.test(question);
  const answer = refusal || empty ? '' : (ANSWERS.find(([re]) => re.test(question))?.[1] ?? DEFAULT);

  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  const send = (event) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  send({ type: 'message_start', message: { id: 'msg_mock', type: 'message', role: 'assistant', model: body?.model, content: [], usage: { input_tokens: 60, cache_read_input_tokens: 3200, output_tokens: 1 } } });
  // Размышление: блок приходит пустым, текста в нём нет
  send({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } });
  await sleep(slow ? 4000 : 600);
  send({ type: 'content_block_stop', index: 0 });
  send({ type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } });
  // Текст кусками по несколько знаков, как его отдаёт модель
  for (let i = 0; i < answer.length; ) {
    const size = 2 + Math.floor(Math.random() * 7);
    send({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: answer.slice(i, i + size) } });
    i += size;
    await sleep(slow ? 120 : 28);
  }
  send({ type: 'content_block_stop', index: 1 });
  send({ type: 'message_delta', delta: { stop_reason: refusal ? 'refusal' : 'end_turn', stop_sequence: null }, usage: { output_tokens: Math.ceil(answer.length / 3) } });
  send({ type: 'message_stop' });
  res.end();
}).listen(PORT, '127.0.0.1', () => console.log(`[mock-claude] слушаю http://127.0.0.1:${PORT}/v1/messages`));
