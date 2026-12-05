# Morgan CRM Web

Локальный CRM-клиент для работы с клиентами в Telegram (и WhatsApp): список диалогов, статусы, папки, задачи, доступы, «Фокус», календарь macOS, проекты агентов. Работает на вашем Mac и ничего не отправляет на чужие серверы.

> **Хотите развернуть у себя вместе с Claude Code?** Откройте Claude Code в этой папке и напишите:
> «Прочитай `docs/DEPLOY_WITH_CLAUDE.md` и разверни Morgan CRM на этом Mac». В файле всё расписано пошагово.

## Требования

- Mac на Apple silicon (вложенный TDLib собран для `arm64`), macOS 14+;
- Xcode (Swift 6+); [Node.js](https://nodejs.org) 22.5+ и npm;
- Telegram API ID и API hash с [my.telegram.org](https://my.telegram.org) (бесплатно, на свой аккаунт).

## Запуск

```sh
npm run doctor   # проверит, что всё нужное есть
npm run setup    # один раз: зависимости frontend и WhatsApp-моста
npm run launch   # соберёт backend (первый раз 5–15 минут) и откроет http://localhost:3000
npm run stop     # остановить
```

При первом входе приложение попросит Telegram API ID/hash и номер телефона, затем код из Telegram. Секреты сохраняются в связке ключей macOS (Keychain).

## Что где лежит

- `frontend/` — Next.js (React 19), интерфейс;
- `backend/` — Swift/Hummingbird: Telegram (TDLib), CRM на SQLite, календарь macOS (EventKit), проекты агентов;
- `whatsapp/` — необязательный мост WhatsApp (Node, Baileys): подключение по QR-коду, неофициально, возможна блокировка номера;
- `scripts/dev.mjs` — launcher (`launch` / `stop` / `status`), `scripts/doctor.mjs` — проверка окружения;
- `ARCHITECTURE.md`, `NATIVE_TO_WEB_MAP.md` — устройство и границы процессов.

Данные приложения: `~/Library/Application Support/MorganCRMWeb` (Telegram и CRM), `~/Library/Application Support/MorganCRM/WhatsApp` (WhatsApp). Репозиторий их не содержит.

## Безопасность

У приложения нет входа по паролю. Backend слушает только `127.0.0.1`, а разделы с доступами клиентов, «Агенты», WhatsApp и мини-приложения ботов открываются только из локального окна. Не выставляйте порт 3000 в интернет.
