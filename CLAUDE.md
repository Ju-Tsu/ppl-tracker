# PPL трекер — контекст проекта

Трекер тренировок и питания в виде Telegram Mini App. Общаемся по-русски.

Личный контекст (атлет, цели, статус, бэклог) — в `CLAUDE.local.md` (в .gitignore, в репо не попадает).
Репозиторий публичный: никаких личных данных, бэкапов, ID и токенов в коммитах.

## Логика расписания
- Сплит PPL, **N тренировок подряд → 1 день отдыха** (`settings.days`, по умолчанию 6), после отдыха новый блок начинается с Дня 1.
- Точка отсчёта — `state.anchor = {date, day, block}`.

## Структура
- `index.html` — всё приложение одним файлом (vanilla JS, без сборки). Хостинг — GitHub Pages.
- `worker/worker.js` — Cloudflare Worker: `/ping`, `/coach`, `/agent` (ИИ-тренер с инструментами), `/food` (фото или текст → КБЖУ JSON), `/send` (бот шлёт текст/файл в чат). Проверяет подпись Telegram `initData` (HMAC-SHA256, ключ `WebAppData`) и `ALLOWED_USERS`. Модель — `env.MODEL || 'claude-sonnet-5-5'`.
- `tests/app.test.js` — прогон приложения в jsdom. `tests/worker.test.mjs` — воркер с подменённым fetch. Запуск: `npm i && npm test`.
- `tests/fixture-v1.json` — синтетический бэкап формата Claude-трекера (реальные данные в репо НЕ класть).

## Данные (index.html)
- Хранилище: Telegram CloudStorage (≤1024 ключей, значение ≤4096 символов) → блобы режутся на чанки по 3800 символов: ключ `name` = число чанков, `name_0..n`. Вне Telegram — localStorage с префиксом `ppl:`.
- Ключи: `core` (settings, program, custom, anchor, foods, profile, weights), `hYYYYMM` (тренировки за месяц), `fYYYYMM` (питание за месяц, `{ 'YYYY-MM-DD': [entries] }`), `draft` (идущая тренировка), `chat` (переписка с ИИ-тренером).
- `state.settings = {rest, days, api, goals:{kcal,p,f,c}}`; тренировка в истории: `{id, day, name, start, end, ex:[{ex, sets:[{w,r}]}]}`; запись еды: `{id,t,n,g,kcal,p,f,c}` (c = чистые углеводы).
- Импорт принимает и бэкап Claude-трекера (`{program, history, custom, anchor, settings}`), и свой (`{app:'ppl-tg', state, history, meals}`).

## Стиль
Тёмная тема: фон #0c0d0e, карточки #1b1c1e, зелёная кнопка #3f7a5a, тепловая карта мышц жёлтый→красный, шрифт Manrope. Без эмодзи-иконок.
