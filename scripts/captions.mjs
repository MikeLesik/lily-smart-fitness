#!/usr/bin/env node
// Английские субтитры к видео Лили (этап C плана docs/PLAN-DEC-2026.md).
// Stream расшифровывает русскую речь, Claude переводит реплики на английский, английская дорожка
// загружается в Stream, русская удаляется. Файлы субтитров лежат в captions/ (в .gitignore: это текст платных тренировок).
//
//   npm run captions -- status <videoId…>       какие дорожки есть у видео в Stream
//   npm run captions -- transcribe <videoId…>   русская расшифровка Stream → captions/ru/<id>.vtt
//   npm run captions -- translate <videoId…>    captions/ru/<id>.vtt → captions/en/<id>.vtt
//   npm run captions -- upload <videoId…>       загрузить en, удалить ru
//   npm run captions -- all <videoId…>          три шага подряд
//
// videoId это id видео из content/catalog.json (free-01, glutes-01, glutes-01-preview…).
// Ключи из .dev.vars: STREAM_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, ANTHROPIC_API_KEY. Значения не печатаются.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseVtt, buildVtt, compareCues, wrapCue, dropHallucinations } from './vtt.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CAPTIONS = join(ROOT, 'captions');
const MODEL = 'claude-opus-5-5';
const API_VERSION = '2026-10-21';
const BATCH = 40;
const CONTEXT = 5;
const POLL_MS = 10_000;
const POLL_LIMIT_MS = 40 * 60_000;

function loadVars() {
  const vars = {};
  const file = join(ROOT, '.dev.vars');
  if (!existsSync(file)) return vars;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) vars[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
  }
  return vars;
}
const VARS = { ...loadVars(), ...process.env };
function need(name) {
  if (!VARS[name]) throw new Error(`${name} не задан в .dev.vars`);
  return VARS[name];
}

const catalog = JSON.parse(readFileSync(join(ROOT, 'content/catalog.json'), 'utf8'));
const videos = new Map(catalog.categories.flatMap((c) => c.videos.map((v) => [v.id, v])));
function uidOf(id) {
  const v = videos.get(id);
  if (!v) throw new Error(`нет видео ${id} в каталоге`);
  if (!v.providerVideoId) throw new Error(`у видео ${id} нет providerVideoId`);
  return v.providerVideoId;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const noSpeech = (id) => existsSync(join(CAPTIONS, 'ru', `${id}.none`)) && !existsSync(join(CAPTIONS, 'ru', `${id}.vtt`));

/* ---------- Stream ---------- */

function streamUrl(uid, rest = '') {
  return `https://api.cloudflare.com/client/v4/accounts/${need('CLOUDFLARE_ACCOUNT_ID')}/stream/${uid}/captions${rest}`;
}
async function stream(method, url, body) {
  const res = await fetch(url, { method, headers: { authorization: `Bearer ${need('STREAM_API_TOKEN')}` }, body });
  const type = res.headers.get('content-type') || '';
  if (type.includes('json')) {
    const data = await res.json();
    if (!data.success) throw new Error(`Stream ${method} ${res.status}: ${JSON.stringify(data.errors)}`);
    return data.result;
  }
  if (!res.ok) throw new Error(`Stream ${method} ${res.status}`);
  return res.text();
}
const listCaptions = (uid) => stream('GET', streamUrl(uid));
const findTrack = async (uid, lang) => (await listCaptions(uid)).find((c) => c.language === lang) ?? null;

async function status(id) {
  const tracks = await listCaptions(uidOf(id));
  const line = tracks.map((t) => `${t.language}:${t.status}${t.generated ? ' (auto)' : ''}`).join(', ');
  console.log(`${id}  ${line || 'дорожек нет'}`);
}

/** Запускает расшифровку (или перезапускает после ошибки). Возвращает true, если дорожка уже готова. */
async function startTranscription(id) {
  const uid = uidOf(id);
  const track = await findTrack(uid, 'ru');
  if (track?.status === 'ready') return true;
  if (track?.status === 'inprogress') return false;
  if (track?.status === 'error') await stream('DELETE', streamUrl(uid, '/ru'));
  await stream('POST', streamUrl(uid, '/ru/generate'));
  return false;
}

async function transcribe(ids) {
  for (const id of ids) {
    const ready = await startTranscription(id);
    console.log(`${id}  расшифровка ${ready ? 'уже готова' : 'запущена'}`);
  }
  const started = Date.now();
  const waiting = new Set(ids);
  while (waiting.size) {
    for (const id of [...waiting]) {
      const track = await findTrack(uidOf(id), 'ru');
      if (track?.status === 'ready') {
        const raw = parseVtt(await stream('GET', streamUrl(uidOf(id), '/ru/vtt')));
        const parsed = dropHallucinations(raw);
        mkdirSync(join(CAPTIONS, 'ru'), { recursive: true });
        const dropped = raw.cues.length - parsed.cues.length;
        if (!parsed.cues.length) {
          // Речи нет (музыка): дорожку убираем, файла нет, translate и upload это видео пропустят
          await stream('DELETE', streamUrl(uidOf(id), '/ru'));
          writeFileSync(join(CAPTIONS, 'ru', `${id}.none`), `${raw.cues.map((c) => c.text).join('\n')}\n`);
          console.log(`${id}  речи нет (${dropped} выдуманных реплик), субтитров не будет`);
        } else {
          writeFileSync(join(CAPTIONS, 'ru', `${id}.vtt`), buildVtt(parsed));
          console.log(`${id}  русская расшифровка: ${parsed.cues.length} реплик${dropped ? `, убрано выдуманных ${dropped}` : ''} → captions/ru/${id}.vtt`);
        }
        waiting.delete(id);
      } else if (track?.status === 'error') {
        console.log(`${id}  ОШИБКА расшифровки в Stream`);
        waiting.delete(id);
        process.exitCode = 1;
      }
    }
    if (!waiting.size) break;
    if (Date.now() - started > POLL_LIMIT_MS) throw new Error(`расшифровка не закончилась за 40 минут: ${[...waiting].join(', ')}`);
    await sleep(POLL_MS);
  }
}

/* ---------- перевод ---------- */

const glossary = JSON.parse(readFileSync(join(ROOT, 'scripts/captions-glossary.json'), 'utf8')).terms;
const SYSTEM = `You translate Russian subtitles of home workout videos into English. The coach is Lily Lesik, a nutritionist and personal trainer; she speaks to women doing the workout with her at home.

You get JSON with "lines": Russian subtitle lines in order, and "before": the last few lines already translated (Russian and English) for context.
Return ONLY a JSON array of English strings: exactly one string per input line, same order, same count. No commentary.

Rules:
- Translate the meaning, not word for word. Natural spoken English, second person, imperatives ("Lift your hips", "Exhale").
- Keep counts, numbers, sides (left/right) and body parts exactly.
- Do not add anything that is not said. Fillers ("ну", "вот", "так", "давайте") can be dropped.
- A line that is half of a sentence stays half of a sentence; the sentence continues in the next line.
- Each string at most 84 characters. Never return an empty string: if a line is only a filler or counting, give a short equivalent ("Okay.", "And again.", "Three, four.").
- The Russian is an automatic transcription and may contain misheard words. Use the workout context to recover the intended word; never translate obvious nonsense literally.
- Use these terms: ${Object.entries(glossary).map(([ru, en]) => `${ru} = ${en}`).join('; ')}.`;

async function claude(payload, attempt = 1) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': need('ANTHROPIC_API_KEY'), 'anthropic-version': API_VERSION, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 16000,
      output_config: { effort: 'medium' },
      system: SYSTEM,
      messages: [{ role: 'user', content: JSON.stringify(payload) }],
    }),
  });
  if (res.status === 429 || res.status >= 500) {
    if (attempt > 4) throw new Error(`Claude ${res.status}`);
    await sleep(5000 * attempt);
    return claude(payload, attempt + 1);
  }
  const data = await res.json();
  if (!res.ok) throw new Error(`Claude ${res.status}: ${data.error?.message ?? ''}`);
  if (data.stop_reason !== 'end_turn') throw new Error(`Claude stop_reason ${data.stop_reason}`);
  const text = data.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  return { text, usage: data.usage };
}

async function translateBatch(lines, before) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const { text, usage } = await claude({ before, lines });
    try {
      const json = JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1));
      if (!Array.isArray(json) || json.length !== lines.length || json.some((s) => typeof s !== 'string' || !s.trim())) {
        throw new Error(`получено ${Array.isArray(json) ? json.length : '?'} строк вместо ${lines.length}`);
      }
      return { out: json.map((s) => s.trim()), usage };
    } catch (err) {
      console.log(`   повтор (${attempt}): ${err.message}`);
    }
  }
  throw new Error('перевод не сошёлся за три попытки');
}

async function translate(ids) {
  for (const id of ids) {
    if (noSpeech(id)) { console.log(`${id}  речи нет, пропускаю`); continue; }
    const src = join(CAPTIONS, 'ru', `${id}.vtt`);
    if (!existsSync(src)) throw new Error(`нет ${src}: сначала transcribe`);
    const ru = parseVtt(readFileSync(src, 'utf8'));
    const en = { header: 'WEBVTT', cues: [] };
    let tokensIn = 0;
    let tokensOut = 0;
    for (let i = 0; i < ru.cues.length; i += BATCH) {
      const part = ru.cues.slice(i, i + BATCH);
      const before = en.cues.slice(-CONTEXT).map((c, k) => ({ ru: ru.cues[en.cues.length - Math.min(CONTEXT, en.cues.length) + k].text, en: c.text }));
      const { out, usage } = await translateBatch(part.map((c) => c.text.replace(/\n/g, ' ')), before);
      tokensIn += usage?.input_tokens ?? 0;
      tokensOut += usage?.output_tokens ?? 0;
      part.forEach((c, k) => en.cues.push({ id: c.id, timing: c.timing, text: wrapCue(out[k]) }));
      process.stdout.write(`\r${id}  переведено ${en.cues.length} из ${ru.cues.length}`);
    }
    const problems = compareCues(ru, en);
    if (problems.length) throw new Error(`${id}: перевод не совпал с оригиналом: ${problems.slice(0, 5).join('; ')}`);
    mkdirSync(join(CAPTIONS, 'en'), { recursive: true });
    writeFileSync(join(CAPTIONS, 'en', `${id}.vtt`), buildVtt(en));
    console.log(`\n${id}  → captions/en/${id}.vtt (токены: ${tokensIn} на вход, ${tokensOut} на выход)`);
  }
}

/* ---------- загрузка ---------- */

async function upload(ids) {
  for (const id of ids) {
    if (noSpeech(id)) { console.log(`${id}  речи нет, пропускаю`); continue; }
    const uid = uidOf(id);
    const file = join(CAPTIONS, 'en', `${id}.vtt`);
    if (!existsSync(file)) throw new Error(`нет ${file}: сначала translate`);
    const en = parseVtt(readFileSync(file, 'utf8'));
    const ru = existsSync(join(CAPTIONS, 'ru', `${id}.vtt`)) ? parseVtt(readFileSync(join(CAPTIONS, 'ru', `${id}.vtt`), 'utf8')) : null;
    if (ru && compareCues(ru, en).length) throw new Error(`${id}: английский файл не совпадает с русским по репликам`);
    const form = new FormData();
    form.append('file', new Blob([readFileSync(file)], { type: 'text/vtt' }), `${id}.en.vtt`);
    await stream('PUT', streamUrl(uid, '/en'), form);
    const track = await findTrack(uid, 'en');
    if (track?.status !== 'ready') throw new Error(`${id}: английская дорожка в статусе ${track?.status}`);
    if (await findTrack(uid, 'ru')) await stream('DELETE', streamUrl(uid, '/ru'));
    console.log(`${id}  английские субтитры загружены, русская дорожка удалена`);
  }
}

/* ---------- запуск ---------- */

const [command, ...ids] = process.argv.slice(2);
const commands = {
  status: async () => { for (const id of ids) await status(id); },
  transcribe: () => transcribe(ids),
  translate: () => translate(ids),
  upload: () => upload(ids),
  all: async () => { await transcribe(ids); await translate(ids); await upload(ids); },
};
if (!commands[command] || !ids.length) {
  console.log('npm run captions -- status|transcribe|translate|upload|all <videoId…>');
  process.exit(1);
}
commands[command]().catch((err) => {
  console.error(`ОШИБКА: ${err.message}`);
  process.exit(1);
});
