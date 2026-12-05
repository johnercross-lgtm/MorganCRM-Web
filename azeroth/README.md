# Azeroth Capital (сервис)

Локальный Node-сервис рыночной аналитики для вкладки «Azeroth Capital» в Morgan CRM. Без зависимостей, Node ≥ 22.5 (`node:sqlite`).
Только чтение: ничего не покупает, не продаёт и не трогает игровой клиент.

- Запуск: автоматически через `npm run launch` / `npm run dev` (порт 8083, токен на каждый запуск, только 127.0.0.1).
- Данные: `MORGANCRM_AZEROTH_DATA`, иначе `/Volumes/KINGSTON/AI_Workspace/AzerothCapital/data` (если том подключён), иначе `~/Library/Application Support/MorganCRM/AzerothCapital`.
- Тесты: `npm test --prefix azeroth`.
- Источники, лимиты и срок хранения (30 дней): [docs/SOURCE_TERMS.md](docs/SOURCE_TERMS.md).
- Устройство: `src/sources` (tk.gg, Umbral, Forever AH) → `collector.mjs` (по расписанию снимков) → `db.mjs` (SQLite) → `context.mjs` → `analytics/*` (деньги в целых медных, стакан, рецепты, возможности, портфель FIFO, симуляции) → `views.mjs` / `server.mjs` (HTTP) → Next-прокси `/api/azeroth/*`.
- `tools.mjs` — детерминированные инструменты для будущего ИИ-аналитика (без LLM и ключей).
