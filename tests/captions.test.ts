// Английские субтитры (этап C плана docs/PLAN-DEC-2026.md): разбор WebVTT, проверка перевода, фильтр выдуманных фраз.
import { describe, expect, it } from 'vitest';
import { buildVtt, compareCues, dropHallucinations, isHallucination, parseVtt, wrapCue } from '../scripts/vtt';

const RU = `WEBVTT

1
00:00:00.000 --> 00:00:04.140
Твой диастаз не уменьшается по этим трем причинам.

2
00:00:04.420 --> 00:00:07.060
Первое. Ты недоедаешь
полноценный белок.

NOTE служебная заметка

3
00:00:07.500 --> 00:00:09.000 align:start
Субтитры сделал DimaTorzok
`;

describe('WebVTT', () => {
  it('разбор WebVTT сохраняет число реплик, время и строки текста, пропускает NOTE', () => {
    const vtt = parseVtt(RU);
    expect(vtt.header).toBe('WEBVTT');
    expect(vtt.cues).toHaveLength(3);
    expect(vtt.cues[0]).toEqual({ id: '1', timing: '00:00:00.000 --> 00:00:04.140', text: 'Твой диастаз не уменьшается по этим трем причинам.' });
    expect(vtt.cues[1].text).toBe('Первое. Ты недоедаешь\nполноценный белок.');
    expect(vtt.cues[2].timing).toBe('00:00:07.500 --> 00:00:09.000 align:start');
  });

  it('сборка файла начинается с WEBVTT и читается обратно без потерь', () => {
    const vtt = parseVtt(RU);
    const text = buildVtt(vtt);
    expect(text.startsWith('WEBVTT\n\n1\n00:00:00.000')).toBe(true);
    expect(parseVtt(text)).toEqual(vtt);
    expect(parseVtt(buildVtt({ header: '', cues: vtt.cues })).header).toBe('WEBVTT');
  });

  it('не WebVTT: ошибка', () => {
    expect(() => parseVtt('1\n00:00:00.000 --> 00:00:01.000\nтекст')).toThrow();
  });

  it('перевод с другим числом реплик или другим временем отвергается', () => {
    const ru = parseVtt(RU);
    const ok = { header: 'WEBVTT', cues: ru.cues.map((c) => ({ ...c, text: 'text' })) };
    expect(compareCues(ru, ok)).toEqual([]);
    expect(compareCues(ru, { header: 'WEBVTT', cues: ok.cues.slice(1) })[0]).toMatch(/cue count/);
    const shifted = { header: 'WEBVTT', cues: ok.cues.map((c, i) => (i === 1 ? { ...c, timing: '00:00:05.000 --> 00:00:07.060' } : c)) };
    expect(compareCues(ru, shifted)).toEqual(['timing of cue 2']);
    const empty = { header: 'WEBVTT', cues: ok.cues.map((c, i) => (i === 0 ? { ...c, text: ' ' } : c)) };
    expect(compareCues(ru, empty)).toEqual(['empty cue 1']);
  });

  it('длинная реплика переносится на две строки не длиннее 42 знаков, короткая остаётся в одну', () => {
    expect(wrapCue('Lift your hips.')).toBe('Lift your hips.');
    const wrapped = wrapCue('Check that your plate has 1.6 grams of complete protein per kilo of body weight.');
    const lines = wrapped.split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0].length).toBeLessThanOrEqual(42);
    expect(lines.join(' ')).toBe('Check that your plate has 1.6 grams of complete protein per kilo of body weight.');
  });

  it('выдуманные распознаванием подписи на музыке убираются, обычная речь остаётся', () => {
    expect(isHallucination('Субтитры сделал DimaTorzok')).toBe(true);
    expect(isHallucination('Продолжение следует...')).toBe(true);
    expect(isHallucination('Субтитры создавал DimaTorzok')).toBe(true);
    expect(isHallucination('Делаем вдох в рёбра')).toBe(false);
    const vtt = dropHallucinations(parseVtt(RU));
    expect(vtt.cues.map((c) => c.id)).toEqual(['1', '2']);
  });
});
