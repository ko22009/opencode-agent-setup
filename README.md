# OpenCode harness

Готовый набор настроек OpenCode: оркестратор, субагенты, правила и скиллы под подписку opencode-go. Репозиторий ставит каталог `~/.config/opencode` и заменяет прежнюю конфигурацию резервной копией.

Источник истины для ролей и моделей - живой `~/.config/opencode`. Значения в `config/agents/*.md` и `config/opencode.json` задают поведение, здесь описано текущее состояние.

## Роли и модели

- Оркестратор `hy4-flash#high`: планирование, приёмка, запуск субагентов, коммит после проверок.
- `developer` `deepseek-v4.1-flash#low`: код, сборка, проверки, заголовок коммита.
- `analyst` `deepseek-v4.1-flash#low`: чтение, гипотезы, риски, финальная оценка. Файлы не меняет.
- `ui-developer` `deepseek-v4.1-flash#low`: разработка и приёмка UI. Android-ветка: источник чисел - `uiautomator dump` с границами в px, скриншот только для оптики.
- `explore` и `title` `deepseek-v4.1-flash#low`: быстрый поиск и заголовки сессий.
- `reviewer` `qwen3.8-flash#medium`: ревью по diff.
- `auditor` `glm-5.3-flash#high`: только по триггеру - тупиковые баги, деньги, доступы, секреты.

Точные модели и параметры ролей живут в `config/agents/*.md` и `config/opencode.json`. Слепая оценка и бенч-харнесс UI вынесены отдельно в `ui-bench`, в этот репозиторий не входят.

## Схема

```mermaid
flowchart TD
    O["Оркестратор<br/>hy4-flash#high"]
    A["analyst<br/>deepseek-v4.1-flash#low"]
    D["developer<br/>deepseek-v4.1-flash#low"]
    U["ui-developer<br/>deepseek-v4.1-flash#low"]
    R["reviewer<br/>qwen3.8-flash#medium"]
    AU["auditor<br/>glm-5.3-flash#high<br/>по триггеру"]
    C["Коммит оркестратора"]
    L["Очередь уроков<br/>rules/lessons.candidates.md"]

    O -->|задание| A
    O -->|задание| D
    O -->|UI-задача| U
    A -->|гипотезы и оценка| O
    D -->|diff, сборка, проверки| R
    U -->|UI-правка и замер| R
    R -->|возврат по diff| D
    R -->|критичное| AU
    R -->|одобрено| O
    O -->|после проверок| C
    O -->|урок строкой| L
    L -->|пачка @rules-candidates -> rules-edit| O
```

## Поток задачи

1. Оркестратор читает правила и решает: правка с известной причиной и малым объёмом либо анализ и правка через субагента.
2. `analyst` даёт гипотезы и оценку, `developer` или `ui-developer` правит, собирает и проверяет, готовит заголовок коммита.
3. `reviewer` смотрит только diff и возвращает замечания тому же исполнителю. Критичные места уходят вторым мнением к `auditor`.
4. После одобрения коммитит оркестратор. В отчёте остаётся строка «Урок:».

## Уроки и правила

- Уроки копятся в `rules/lessons.candidates.md`.
- Урок — применимое правило или практика, не результат замера; результаты замеров идут в отчёт измерений.
- Команда `@rules-candidates` или фраза «обработай кандидатов» передаёт пачку в `rules-edit`: отдельная сессия, бэкапы, сверка с фактами, проверка живого подхвата.
- Правила меняются только пачкой по команде владельца, не в ходе обычной задачи.

## Состав

- `config/opencode.json` - агенты, модели, разрешения, MCP.
- `config/cli.json` - настройки CLI (`mouse`).
- `config/plugins/` - плагин уроков `lessons-candidates`, подключён в `opencode.json`; после установки нужен `npm install`.
- `config/AGENTS.md` - ядро правил.
- `config/agents/` - `analyst.md`, `developer.md`, `reviewer.md`, `auditor.md`, `ui-developer.md`.
- `config/rules/` - настройка моделей, ревью, UI, цикл, отчёты, очередь уроков.
- `config/skills/` - agent-tuning, brainstorming, browser-automation, context7-research, network-server-operations, opencode-plugin-dev, powershell-utf8, project-rules, review-bench, rules-candidates, rules-edit, systematic-debugging, test-driven-development.
- `install.ps1`, `install.sh`, `rollback.ps1`, `rollback.sh`.

## Установка

Windows:

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

macOS / Linux:

```bash
bash ./install.sh
```

Добавьте `-NoLaunch` или `--no-launch`, чтобы только установить конфиг без запуска OpenCode. Скрипт копирует содержимое `config/` в `~/.config/opencode`, прежний каталог переносит в `~/.config/opencode.bak-<время>`.

Плагин уроков требует зависимостей: выполните `npm install` в каталоге `config/plugins/lessons-candidates` шаблона до установки, иначе `plugins/lessons-candidates` не загрузится.

## Откат

```powershell
powershell -ExecutionPolicy Bypass -File .\rollback.ps1
```

```bash
bash ./rollback.sh [путь к резервной копии]
```

Без аргумента берётся последняя копия `opencode.bak-*`. Текущее состояние сохраняется как `opencode.pre-rollback-<время>`.

## Требования

OpenCode и подписка opencode-go. Node нужен для Playwright, Context7 подключён удалённо. Точные модели зафиксированы в `config/agents/*.md` и `config/opencode.json`.
