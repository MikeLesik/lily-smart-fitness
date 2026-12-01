import { defineConfig } from 'vitest/config';

// Тесты браузерной части (tests/ui): страница и скрипт кабинета в happy-dom, сеть подменена.
// Серверные тесты (пул Cloudflare Workers, D1) идут отдельно, из vitest.config.ts.
export default defineConfig({
  test: {
    environment: 'happy-dom',
    include: ['tests/ui/**/*.test.ts'],
    environmentOptions: {
      happyDOM: {
        url: 'https://lily.coach/account/',
        settings: {
          // Наружу тесты не ходят: ни за скриптом плеера Stream, ни за стилями (страницу в iframe happy-dom и так не грузит)
          disableJavaScriptFileLoading: true,
          disableCSSFileLoading: true,
          navigation: {
            disableMainFrameNavigation: true,
            disableChildFrameNavigation: true,
            disableChildPageNavigation: true,
          },
        },
      },
    },
  },
});
