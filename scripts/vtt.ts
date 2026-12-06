// Разбор и сборка файлов субтитров WebVTT для scripts/captions.mjs (английские субтитры к видео Лили).
// Без зависимостей и без Node API: файл импортирует и скрипт (Node убирает типы сам), и тест (tests/captions.test.ts).

export interface Cue {
  /** Номер или имя реплики, если он был в файле */
  id: string | null;
  /** Строка времени целиком: «00:00:01.000 --> 00:00:03.500» и настройки после неё */
  timing: string;
  /** Текст реплики, строки через \n */
  text: string;
}

export interface Vtt {
  /** Первая строка файла и заголовочный блок до первой реплики */
  header: string;
  cues: Cue[];
}

/** Разбор WebVTT: блоки через пустую строку, первый блок заголовок, NOTE и STYLE пропускаются. */
export function parseVtt(source: string): Vtt {
  const text = source.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const blocks = text.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  if (!blocks.length || !blocks[0].startsWith('WEBVTT')) throw new Error('not a WebVTT file');
  const header = blocks[0];
  const cues: Cue[] = [];
  for (const block of blocks.slice(1)) {
    if (/^(NOTE|STYLE|REGION)\b/.test(block)) continue;
    const lines = block.split('\n');
    const timingAt = lines.findIndex((l) => l.includes('-->'));
    if (timingAt === -1 || timingAt > 1) throw new Error(`bad cue: ${block.slice(0, 60)}`);
    cues.push({
      id: timingAt === 1 ? lines[0].trim() : null,
      timing: lines[timingAt].trim(),
      text: lines.slice(timingAt + 1).join('\n').trim(),
    });
  }
  return { header, cues };
}

export function buildVtt(vtt: Vtt): string {
  const body = vtt.cues.map((c) => (c.id ? `${c.id}\n` : '') + `${c.timing}\n${c.text}`).join('\n\n');
  return `${vtt.header.startsWith('WEBVTT') ? vtt.header : 'WEBVTT'}\n\n${body}\n`;
}

/**
 * Перевод годится, если реплик столько же и время у каждой то же, что в русском файле.
 * Возвращает список расхождений (пустой = годится).
 */
export function compareCues(source: Vtt, translated: Vtt): string[] {
  const problems: string[] = [];
  if (!translated.header.startsWith('WEBVTT')) problems.push('header');
  if (source.cues.length !== translated.cues.length) {
    problems.push(`cue count ${translated.cues.length} != ${source.cues.length}`);
    return problems;
  }
  source.cues.forEach((c, i) => {
    if (c.timing !== translated.cues[i].timing) problems.push(`timing of cue ${i + 1}`);
    if (!translated.cues[i].text.trim()) problems.push(`empty cue ${i + 1}`);
  });
  return problems;
}

/**
 * Реплика не длиннее двух строк по max знаков: короткая в одну строку, длинная переносится
 * по пробелу ближе к середине. Слишком длинную не режет (вторая строка может быть длиннее max).
 */
export function wrapCue(text: string, max = 42): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const middle = flat.length / 2;
  let best = -1;
  for (let i = 0; i < flat.length; i++) {
    if (flat[i] !== ' ') continue;
    if (i > max) break;
    if (best === -1 || Math.abs(i - middle) < Math.abs(best - middle)) best = i;
  }
  if (best === -1) return flat;
  return `${flat.slice(0, best)}\n${flat.slice(best + 1)}`;
}

/**
 * Фразы, которые распознавание речи выдумывает на музыке и тишине (подписи субтитровщиков из обучающих данных).
 * Видео без речи (превью под музыку) после фильтра остаётся без реплик: субтитров у него не будет.
 */
const HALLUCINATIONS: RegExp[] = [
  /субтитр\S*\s+(сделал|создавал|делал|подготовил|редактировал)/i,
  /редактор\s+субтитров/i,
  /корректор\s+[а-яё]\.?\s*[а-яё]/i,
  /продолжение\s+следует/i,
  /спасибо\s+за\s+просмотр/i,
  /подписывайтесь\s+на\s+(канал|наш)/i,
  /dimatorzok/i,
  /amara\.org/i,
];

export function isHallucination(text: string): boolean {
  return HALLUCINATIONS.some((re) => re.test(text));
}

export function dropHallucinations(vtt: Vtt): Vtt {
  return { header: vtt.header, cues: vtt.cues.filter((c) => !isHallucination(c.text)) };
}
