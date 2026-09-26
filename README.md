# MorganCRM Web

Отдельный локальный web-клиент MorganCRM. Native приложение остаётся самостоятельным и использует собственные SwiftData и TDLib-хранилища.

## Требования

- macOS на Apple silicon — подключённый TDLib binary собран для `arm64`;
- Swift 6.0+;
- Node.js 20.9+ и npm;
- Telegram API ID и API hash из [my.telegram.org](https://my.telegram.org).

## Запуск

```sh
cd /Users/eugentamara/Developer/MorganCRM-Web
npm install --prefix frontend
npm run dev
```

Откройте `http://localhost:3000`. Backend доступен только на `127.0.0.1:8081`; при первом запуске введите Telegram API ID/hash, затем пройдите авторизацию Telegram. Секреты сохраняются в macOS Keychain backend-процессом.

Web использует отдельные каталоги:

- Telegram: `~/Library/Application Support/MorganCRMWeb/Telegram`
- CRM SQLite: `~/Library/Application Support/MorganCRMWeb/CRM.sqlite`

Они не читают, не мигрируют и не изменяют native store или TDLib session. Первое подключение требует отдельного входа Telegram.

## Состояние

Это рабочая основа с реальным TDLib backend, API/WebSocket и изолированной CRM базой. Сверяйте раздел «Известные ограничения» в `ARCHITECTURE.md`: функции, которые ещё не прошли реальную проверку на Telegram аккаунте и браузере, там явно отмечены.

## Структура

- `frontend/` — Next.js App Router, TypeScript, virtualized chat UI.
- `backend/` — Swift/Hummingbird API, отдельный TDLib-клиент и SQLite CRM.
- `ARCHITECTURE.md` — границы процессов, данных и безопасности.
- `NATIVE_TO_WEB_MAP.md` — карта native компонентов и решений по переносу.
