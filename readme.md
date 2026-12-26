# discord-los-bot

Discord-бот: онбординг (эмодзи → роль), `/roll`, `/rolls`, `/roll-channel`,
рейтинговые матчи (Bo1–Bo5, тиры, топ). NestJS 11, TypeScript, SQLite,
discord.js v14, Vitest.

## Локальная разработка

```bash
pnpm install
cp .env.example .env
pnpm run start:dev
pnpm run test
pnpm run lint
task deploy:discord-commands
```

## Архитектура

Feature-based layout:

```
src/
  modules/<feature>/     # бизнес-логика + feature-модуль
    *.service.ts         # доменные сервисы (без discord.js)
    discord/             # Discord-адаптеры: команды, gateway, presenter
  platforms/
    discord/             # общий Discord-клиент и маршрутизация команд
    telegram/            # Telegram-сервис (заглушка)
  database/
    entities/            # TypeORM-сущности
    migrations/          # миграции (migrationsRun: true, synchronize: false)
  config/                # конфигурация Nest
scripts/
  deploy-discord-commands.ts   # регистрация slash-команд в Discord API
```

Доменная логика живёт в `modules/<feature>/*.service.ts`,
Discord UI — в `modules/<feature>/discord/` (parse → service → present).
Новая slash-команда требует и регистрацию хендлера
(`*.discord.commands.ts`, `onModuleInit`), и определение в
`scripts/deploy-discord-commands.ts`, затем `task deploy:discord-commands`.
Импорты — ESM + NodeNext: относительные пути с расширением `.js`.

### Модули

| Модуль | Назначение |
|--------|------------|
| `onboarding` | Правила эмодзи → роль, обработчики реакций |
| `rolling` | `/roll`, `/rolls`, `/roll-channel` |
| `leaderboard` | Рейтинговые матчи Bo1–Bo5 с раундами, тиры, топ, админ-настройка |

## Переменные окружения

Копировать из `.env.example`:

| Переменная | Назначение |
|------------|------------|
| `DISCORD_TOKEN` | Токен бота |
| `DISCORD_APP_ID` или `APP_ID` | Application ID для регистрации slash-команд |
| `DB_PATH` | Путь к SQLite (по умолчанию `./data/bot.sqlite`) |
| `TELEGRAM_BOT_TOKEN` | Опционально; пустой — Telegram отключён |
| `SPECIAL_USERNAMES`, `SPECIAL_FLAGS` | Пасхалки модуля rolling |

## Настройка Discord-бота

1. В Developer Portal включить **Server Members Intent**.
2. Роль бота должна быть **выше** управляемых рейтинговых ролей
   и иметь разрешение **Manage Roles**.

## Leaderboard

- Серия матча — `RatingMatch` + дочерние `RatingMatchRound`
  (карта и победитель раунда в каждой строке).
- Результат серии вычисляется `LeaderboardSeriesService` —
  победителя/проигравшего из Discord для многораундовых форматов
  не принимать.
- Рейтинг применяется один раз за верифицированную серию
  через `LeaderboardRatingService` (пока заглушка ±1).
- Верификация — реакция на сообщение о матче
  (`GuildMessageReactions` + partials).

## CLI

Административный CLI по локальной базе (commander, запуск через
`src/cli.ts` → `CliAppModule`):

```bash
pnpm run build          # один раз, если dist/ нет или устарел
pnpm run cli -- <команда> [опции]
```

Глобальный флаг `--yes` пропускает подтверждения. Команды, помеченные
**(подтв.)**, спрашивают подтверждение перед выполнением (кроме случая
`--yes`). `*` — обязательная опция.

| Команда | Описание | Опции |
|---------|----------|-------|
| `guild list` | Все настроенные гильдии и их конфигурация; с `--guild` — одна гильдия | `--guild <id>` |
| `guild top` | Топ гильдии | `--guild <id>`\*, `--size <n>` (по умолчанию 10) |
| `guild player show` | Сводка игрока | `--guild <id>`\*, `--player <id>`\* |
| `guild player rating adjust` **(подтв.)** | Изменить рейтинг | `--guild <id>`\*, `--player <id>`\*, `--delta <n>`\*, `--format <format>` (без — все форматы) |
| `guild player rating reset` **(подтв.)** | Сбросить рейтинг | `--guild <id>`\*, `--player <id>`\*, `--rating <n>` (по умолчанию начальный) |
| `guild player stats reset` **(подтв.)** | Сбросить статистику | `--guild <id>`\*, `--player <id>`\*, `--reset-calibration` (сбросить и историю калибровки) |
| `guild player freeze` **(подтв.)** | Заморозить игрока (ре-калибровка) | `--guild <id>`\*, `--player <id>`\* |
| `guild match list` | Матчи гильдии | `--guild <id>`\*, `--player <id>`, `--status <status>` (`pending`, `verified`, `cancelled`), `--limit <n>` (по умолчанию 10) |
| `guild match show` | Детали матча по id | `--id <n>`\* |
| `guild match refresh` **(подтв.)** | Обновить сообщения матчей в Discord | `--guild <id>`\*, `--matches <ids>`\* (id матчей или сообщений, через запятую) |
| `guild setup formats` **(подтв.)** | Фаворитные форматы гильдии | `--guild <id>`\*, `--formats <list>`\* (через запятую, напр. `1x1,2x2`) |
| `guild setup special-roles` **(подтв.)** | Роли калибровки и заморозки | `--guild <id>`\*, `--calibration-role <id>`\*, `--freeze-role <id>`\* |
| `guild setup tier-role` **(подтв.)** | Сопоставить тир с ролью Discord | `--guild <id>`\*, `--tier <name>`\*, `--role <id>`\* |
| `guild cache reset` | Перезагрузить кэш карт и героев (в рамках процесса CLI) | — |

Команды `rating adjust`, `rating reset`, `stats reset`, `freeze` и
`match refresh` после изменения данных синхронизируют роли в Discord
(нужен валидный `DISCORD_TOKEN`; при сбое логина синхронизация
пропускается с сообщением).

## Добавление нового модуля

1. `src/modules/<name>/` — сервис, модуль, типы.
2. `discord/<name>.discord.commands.ts` (+ gateway/presenter при необходимости).
3. Зарегистрировать модуль в `src/app.module.ts`.
4. При необходимости — сущности и миграция.
5. Vitest-спецификации для сервисов и Discord-адаптеров.
6. Slash-команды — в deploy-скрипт и `task deploy:discord-commands`.

## Развёртывание

Локально: `test → lint → docker build → smoke → docker save → scp`.
На сервере — blue-green: `docker load → старт следующего compose-проекта →
health-gate → promotion или откат`. Требуются Docker + Compose v2 на сервере
и go-task локально.

### Настройки

Создать `.deploy.env` (в `.gitignore`):

```ini
DEPLOY_HOST=your-host
DEPLOY_USER=your-user
DEPLOY_REMOTE_DIR=/path/to/discord-los-bot
```

`DEPLOY_HOST` — `Host`-алиас из `~/.ssh/config` или hostname.

### Ключ

```bash
task keygen
ssh-copy-id -i .deploy/id_ed25519_deploy.pub "$DEPLOY_USER@$DEPLOY_HOST"
```

### Подготовка сервера

```bash
sudo usermod -aG docker "$DEPLOY_USER"   # затем перелогиниться
mkdir -p "$DEPLOY_REMOTE_DIR/data"
```

Создать `.env` на сервере по образцу `.env.example`
(`DB_PATH=/app/data/bot.sqlite`).

### Деплой

```bash
task deploy
```

Шаги: `preflight → test → lint → build → smoke → save → upload → upload:assets → remote`.

На сервере `remote-deploy.sh` работает blue-green:

- два compose-проекта `bot-a` и `bot-b` чередуются; текущий хранится
  в маркере `.deploy/current` (одна строка — имя проекта);
- новый образ стартует первым, старым контейнером остаётся отвечать;
- health-gate: опрос `/health` внутри нового контейнера каждые 2 с
  (таймаут 90 с); 200 = Discord залогинен + БД отвечает;
- успех: старый проект удаляется (`down`, чтобы не воскресал при ребуте
  хоста), маркер обновляется;
- провал: новый проект удаляется, печатаются его логи, `task deploy`
  завершается с ошибкой — прод продолжает работать на старом образе;
- предыдущий образ сохраняется тегом `discord-los-bot:rollback`.

Ручной откат после «успешного», но сломанного деплоя (на сервере):

```bash
docker compose -p bot-b -f docker-compose.prod.yml down   # текущий проект
docker tag discord-los-bot:rollback discord-los-bot:latest
docker compose -p bot-a -f docker-compose.prod.yml up -d  # предыдущий проект
echo bot-a > .deploy/current
```

Имена `bot-a`/`bot-b` в командах — если маркером указан другой проект,
подставьте его.

### Структура на сервере

После деплоя в `$DEPLOY_REMOTE_DIR`:

```
$DEPLOY_REMOTE_DIR/
├── .env                    # создаётся вручную, деплой его не трогает
├── docker-compose.prod.yml # загружается при каждом деплое
├── artifacts/              # пустая: tar удаляется после docker load
├── .deploy/
│   └── current             # маркер blue-green: имя текущего проекта
├── deploy/
│   └── remote-deploy.sh    # загружается при каждом деплое
└── data/
    └── bot.sqlite          # создаёт контейнер (volume ./data:/app/data)
```

Исходники и `Dockerfile` на сервер не попадают; каталог `.deploy/` на
сервере создаёт сам скрипт деплоя.
`data/heroes.json` и `data/maps.json` загружаются в `deploy`
(только если изменились — по checksum go-task) или отдельно
через `task upload:assets`.

### Прочее

```bash
task verify       # локально: build → save → docker load → inspect → smoke
task smoke        # смоук-тест образа: загрузка dist/app.module.js в контейнере
task rehearse     # репетиция blue-green деплоя на стаб-образах (без прода)
task clean        # удалить artifacts/*.tar*
task download:db  # скачать серверный bot.sqlite в data/<host>_bot.sqlite
task upload:db    # загрузить data/<host>_bot.sqlite (спрашивает подтверждение)
task upload:assets  # загрузить data/heroes.json и data/maps.json
```
