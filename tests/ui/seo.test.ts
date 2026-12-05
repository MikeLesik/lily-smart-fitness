// Разметка о Лиле на главной (schema.org, 05.12.2026): кто она и что это за сайт, для поиска и ИИ-помощников.
// Факты те же, что в «Обо мне»; ссылки на её страницы в соцсетях; один @id на всём сайте (рецепты ссылаются на него).
import { describe, expect, it } from 'vitest';
import { read } from './harness';

function graph(html: string): any[] {
  const m = /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html);
  expect(m).not.toBeNull();
  return JSON.parse((m as RegExpExecArray)[1])['@graph'];
}

describe('главная: разметка Person и WebSite', () => {
  for (const [file, name, about] of [
    ['src/index.html', 'Лиля Лесик', 'Персональный тренер: Gray Institute USA, FPA'],
    ['src/en/index.html', 'Lily Lesik', 'Gray Institute USA, FPA'],
  ] as const) {
    it(file, () => {
      const html = read(file);
      const [person, site] = graph(html);
      expect(person['@type']).toBe('Person');
      expect(person['@id']).toBe('https://lily.coach/#lily');
      expect(person.name).toBe(name);
      expect(person.sameAs).toEqual(['https://www.instagram.com/kpmvl', 'https://t.me/Lily_Smart_Fitness', 'https://www.tiktok.com/@lilylesikcoach', 'https://www.youtube.com/@lilylesikcoach']);
      expect(person.hasCredential.map((c: any) => c.recognizedBy?.name).filter(Boolean)).toEqual(['Gray Institute', 'FPA']);
      // Те же цифры и квалификация, что видит человек в «Обо мне»
      expect(html).toContain(about);
      expect(person.description).toContain('5+');
      expect(person.description).toContain('360+');
      expect(site['@type']).toBe('WebSite');
      expect(site.publisher['@id']).toBe('https://lily.coach/#lily');
      expect(JSON.stringify([person, site])).not.toContain('—');
    });
  }
});
