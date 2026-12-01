#!/bin/sh
# Резервная копия боевой базы lily-coach в папку backups/ (она в .gitignore: в копии почты клиентов).
# Запуск: npm run db:backup. Как восстановить, написано в docs/RUNBOOK.md.
set -eu
cd "$(dirname "$0")/.."
mkdir -p backups
out="backups/lily-coach-$(date +%Y-%m-%d-%H%M).sql"
npx wrangler d1 export lily-coach --env production --remote --output "$out"
echo "Готово: $out ($(wc -c < "$out" | tr -d ' ') байт)"
