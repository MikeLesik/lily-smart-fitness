import type { Localized } from '../catalog';

/**
 * Отзывы для страницы программы: три карточки с главной про домашние тренировки (Карина, Виктория, Мария).
 * Тексты, имена и подписи к фото совпадают с главной буква в букву (сверяет tests/ui/reviews.test.ts): отзывы настоящие,
 * в них правим только опечатки, и сначала на главной. Это отзывы о занятиях с Лилей, а не о конкретной программе:
 * так и написано строкой под заголовком блока.
 */
export interface ProgramReview {
  /** Номер фото: /assets/images/reviews/NN.jpg и .webp, 720×576. */
  photo: string;
  photoVersion: number;
  alt: Localized;
  text: Localized;
  author: Localized;
}

export const PROGRAM_REVIEWS: ProgramReview[] = [
  {
    photo: "01",
    photoVersion: 1,
    alt: { ru: "Карина: до и после домашних тренировок", en: "Karina: before and after home workouts" },
    text: {
      ru: "Я родила всего 6 месяцев назад. Пока ещё нет нормального сна, зачастую в тарелке хаос, времени идти в спортзал нет, поэтому я доверилась Лиле и её домашним тренировкам. Я ещё не в самой своей лучшей форме, но промежуточный результат очень мне нравится и даёт мотивацию продолжать: я уже могу надеть старые джинсы и чувствовать себя уверенно. Рада, что решилась на эти тренировки всего по 20 минут.",
      en: "I gave birth just 6 months ago. I still don’t get proper sleep, my plate is often chaos and there is no time for the gym, so I trusted Lily and her home workouts. I’m not in my best shape yet, but I really like the result so far and it keeps me going: I can already wear my old jeans and feel confident. I’m glad I went for these workouts, just 20 minutes each.",
    },
    author: { ru: "Карина, Краснодар", en: "Karina, Krasnodar" },
  },
  {
    photo: "07",
    photoVersion: 1,
    alt: { ru: "Виктория: до и после домашних тренировок", en: "Victoria: before and after home workouts" },
    text: {
      ru: "Мне были необходимы домашние тренировки с грамотным тренером, так как времени на спортзал нет, а красивое тело хочется. Я не ожидала, что домашние тренировки могут так изменить тело, дать энергию, разгрузить тело от сидячей работы.",
      en: "I needed home workouts with a knowledgeable trainer: there is no time for the gym, but I do want a beautiful body. I didn’t expect home workouts could change my body this much, give me energy and take the load of a desk job off it.",
    },
    author: { ru: "Виктория, США", en: "Victoria, USA" },
  },
  {
    photo: "03",
    photoVersion: 1,
    alt: { ru: "Мария: до и после тренировок с Лилей", en: "Maria: before and after training with Lily" },
    text: {
      ru: "У меня был гибрид: домашние тренировки и тренировки в спортзале, и я их продолжаю. Тренировки с Лилей показали мне, что моё тело наконец может быть другим: более подтянутым, ровным и сильным. И я очень этому рада!",
      en: "I had a hybrid: home workouts plus the gym, and I’m keeping both up. Training with Lily showed me that my body can finally be different: more toned, more even and stronger. And I’m so happy about it!",
    },
    author: { ru: "Мария, Нидерланды", en: "Maria, the Netherlands" },
  },
];
