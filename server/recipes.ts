import raw from '../content/recipes.json';
import type { Localized } from './catalog';

/**
 * Бесплатные рецепты Лили (/recipes/): данные из content/recipes.json.
 * Тексты из её Telegram-канала, собранные в состав и шаги; черновик до согласования с Лилей.
 */

export type RecipeGroupId = 'breakfast' | 'mains' | 'snacks' | 'desserts';

export interface RecipeGroup {
  id: RecipeGroupId;
  title: Localized;
}

export interface IngredientBlock {
  /** Подзаголовок блока («Для крема»); у единственного блока его нет. */
  title?: Localized;
  items: { ru: string[]; en: string[] };
}

export interface Recipe {
  slug: string;
  group: RecipeGroupId;
  /**
   * channel: запись Лили в Telegram-канале (текст её, есть ссылка на запись);
   * instagram: её рилс в Instagram (текст её из подписи к рилсу, есть ссылка на видео);
   * photo: её фото тарелки из закрытой группы, рецепт к нему написан сайтом (ссылки нет, группа закрытая);
   * так же записаны рецепты, которые Михаил прислал её текстом с фото.
   */
  origin: 'channel' | 'instagram' | 'photo';
  /** Номер записи в канале t.me/Lily_Smart_Fitness; только у origin: channel. */
  post?: number;
  /** Код рилса в адресе instagram.com/reel/<код>/; только у origin: instagram. */
  reel?: string;
  /** Дата записи или фото, ГГГГ-ММ-ДД. */
  date: string;
  /** В записи есть видео приготовления. */
  video: boolean;
  /**
   * Размер большого фото /assets/images/recipes/<slug>.jpg (4:5); маленькое <slug>-400.jpg всегда 400×500.
   * v: версия в адресе (?v=), по умолчанию 1; новое фото под прежним именем = v на единицу больше, иначе браузер покажет старое.
   */
  photo: { width: number; height: number; v?: number };
  /**
   * Фото внутри рецепта, под текстом шага step (считая с 1): /assets/images/recipes/<slug>-<name>.jpg, рядом .webp,
   * без увеличения. caption: подпись под фото, она же alt. v как у photo.
   */
  stepPhoto?: { step: number; name: string; width: number; height: number; v?: number; caption: Localized };
  title: Localized;
  intro: Localized;
  yield?: Localized;
  ingredients: IngredientBlock[];
  /** Шаги приготовления; пусто, если в записи только состав, а процесс на видео. */
  steps: { ru: string[]; en: string[] };
  /** Совет Лили. */
  tip?: Localized;
}

interface RecipesFile {
  groups: RecipeGroup[];
  recipes: Recipe[];
}

const data = raw as unknown as RecipesFile;

export const CHANNEL = 'https://t.me/Lily_Smart_Fitness';
export const INSTAGRAM_REEL = 'https://www.instagram.com/reel';

export const recipeGroups: RecipeGroup[] = data.groups;
export const recipes: Recipe[] = data.recipes;

export function findRecipe(slug: string): Recipe | undefined {
  return recipes.find((r) => r.slug === slug);
}

export function recipesInGroup(group: RecipeGroupId): Recipe[] {
  return recipes.filter((r) => r.group === group);
}

export function recipePhoto(r: Recipe, small = false): string {
  return `/assets/images/recipes/${r.slug}${small ? '-400' : ''}.jpg?v=${r.photo.v ?? 1}`;
}

/** Адрес фото внутри рецепта (stepPhoto) или null, если его нет. */
export function recipeStepPhoto(r: Recipe): string | null {
  const p = r.stepPhoto;
  return p ? `/assets/images/recipes/${r.slug}-${p.name}.jpg?v=${p.v ?? 1}` : null;
}

/** Ссылка на запись в канале; у рецептов по фото из закрытой группы её нет. */
export function recipePostUrl(r: Recipe): string | null {
  if (r.origin === 'instagram' && r.reel) return `${INSTAGRAM_REEL}/${r.reel}/`;
  return r.origin === 'channel' && r.post ? `${CHANNEL}/${r.post}` : null;
}
