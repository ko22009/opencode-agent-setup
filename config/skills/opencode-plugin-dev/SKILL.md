---
name: opencode-plugin-dev
description: "Разработка и отладка плагинов OpenCode V2, особенно TUI. Триггеры: «плагин opencode», «TUI плагин», «слот в TUI», «как добавить кнопку в opencode», «вызвать API из плагина», «скилл в prompt OpenCode», «почему плагин не грузится». Загружать перед написанием кода, использующего @opencode/plugin, @opencode/client или OpenTUI, и перед правкой cli.json или каталога plugins."
---

# Плагины OpenCode V2

Сводка подтверждённых фактов и уроков по плагинам OpenCode. Версия фактов: OpenCode v2.5.0. При обновлении OpenCode перепроверять локальный `/api/openapi.json` и документацию, версию указывать в тексте.

## Источники фактов

1. Официальная документация V2: `https://opencode.ai/docs/`, разделы `build/plugins`, `build/plugins/cli`, `cli/config`, `cli/keybinds`, `build/api`. V1-доки использовать только для миграции.
2. OpenTUI: запрашивать через Context7 (`/anomalyco/opentui`), не по памяти. В OpenTUI нет события `click`, клик это пара `onMouseDown` и `onMouseUp`, левая кнопка равна 0.
3. Фактическая схема установленного сервера: `opencode api get /api/openapi.json`. Она обязательнее одноимённых схем из других разделов и любого клиентского типа без привязки к эндпоинту.
4. Загрузка плагинов: `opencode api get /api/plugin`, `opencode plugin list`.
5. Точные стили хоста брать из установленного Desktop: распаковать заголовок `resources/app.asar` и прочитать `out/renderer/assets/main-*.css` (например, стиль `[data-component=context-tool-group-trigger] [data-slot=context-tool-group-usage]` задаёт `color`, `font-family`, `font-size: 13px`, `font-weight: 440`, `line-height`, `letter-spacing: -0.04px`).
6. Визуальный результат разрабатывает и принимает `ui-developer`, а не общий `developer`: он правит стили, разметку и компоненты, снимает скрин и считает зазоры по всем парам соседних элементов, правила в его agent-файле. Одних `tsc` и `vite build` для визуальной приёмки недостаточно. Общий `developer` сдаёт числа из CSS и исходника хоста, в поиск hotkey и разбор `app.asar` не уходит. В Desktop GUI computed style недоступен: у Electron-процесса нет CDP-порта, доступен только UI Automation. Поэтому геометрию меряют по скриншоту с нормализацией по scale, а источник расхождения ищут в CSS и бандле, а не в глифах. 2026-12-10, OpenCode v2.5.0.
7. После правки GUI-бандла перезагружать плагин самому: `npx vite build`, затем `opencode service restart` (предупредить, что прервутся активные сессии), затем `opencode api plugin.gui --param "id=<id>"` и сверить, что revision изменился и в бандле есть новые значения. CLI `opencode plugin` не имеет подкоманды reload, а в `/openapi.json` нет эндпоинта перезагрузки плагина (проверено 2026-12-10). Владелец не хочет тратить шаги на Settings > Extensions > Plugins. Обычного `opencode service restart` после сборки и проверки revision через `opencode api plugin.gui` достаточно: watcher бандла подхватывает файл. Полный рестарт Desktop или toggle в Settings допустим только как fallback, если revision уже новый, а окно показывает старый вид.
8. Любой UI плагина делать по стайл-гайду OpenCode, а не «от себя»: сначала читать исходники компонентов на GitHub (`anomalyco/opencode`, например `packages/ui/src/actions/button/button.css`, `packages/gui-plugins/src/context/indicator.tsx`, `packages/app/src/session/header/*`) и CSS установленного Desktop из `resources/app.asar`. Использовать host-компоненты (`ctx.ui.Dialog`, `Button`, `Menu`, `footer`) и CSS-переменные `--v2-*`, а не собственные рамки, жёсткие hex и выдуманные размеры. Если точного аналога в исходниках нет, не подбирать значения на глаз, а прямо сказать об этом владельцу в отчёте: что именно не найдено, что использовано вместо этого и почему это не стопроцентное совпадение.

## Локальная загрузка

- Каталог `~/.config/opencode/plugins/<name>/` грузится штатным discovery. Для TUI-части нужна server-часть: `index.ts` с `Plugin.define({ id, setup() {} })`. Без неё TUI-часть `tui.tsx` не попадает в список плагинов.
- Успех проверять по `/api/plugin`: запись с `features: {"server":true,"tui":true}` и `state.status: "active"`.
- CLI-настройки лежат только в `~/.config/opencode/cli.json`. Для мышиного ввода включать `"mouse": true`, иначе клик по элементу плагина может не срабатывать. Запасной вход всегда делать через палитру команд.
- После правки `tui.tsx` TUI подхватывает его при следующем старте или `/reload`.

## TUI API

- Импорт: `import { Plugin } from "@opencode/plugin/tui"`, entrypoint `Plugin.define({ id, setup(context) })`.
- Индикатор в строке статуса под промптом: `context.ui.slot({ append: "prompt.footer.status", render })`. Другие точки: `home.footer.status`, `prompt.footer`, `sidebar.footer`, `session.composer.top`, `app`. Слоты имеют фиксированные позиции, вставить элемент между встроенными иконками нельзя.
- Список с кнопкой: `context.ui.dialog.select({ title, options, actions })`, действие с `selection: "none"` срабатывает по бинду, клику и Tab+Enter. `context.ui.dialog.clear()` закрывает диалог.
- Клавиатура: `context.keymap.layer(() => ({ mode: "global", commands: [...] }))`, команда с `palette: true` появляется в палитре.
- Переход в сессию: `context.ui.router.navigate({ type: "session", sessionID })`.
- Ресурсы (watchFile, подписки, слоты, keymap) освобождать в функции cleanup, которую `setup` возвращает.

## Вызовы API из плагина

Точные формы из OpenAPI v2.5.0:

- `POST /api/session` создаёт сессию, `title` разрешён, `location` опционален и имеет вид `{ directory }` с запретом лишних полей. Если форма локации из TUI-контекста не доказана, `location` не передавать.
- `POST /api/session/{sessionID}/prompt` требует `text`, возвращается после постановки сообщения в очередь, не после окончания агента. Поэтому закрывать диалог и делать navigate можно сразу после вызова.
- Поле `skills` этого эндпоинта имеет тип `PromptInput.SkillAttachment`: обязателен только `id`, лишние поля запрещены. Передавать `skills: [{ id: "rules-candidates" }]`. Похожая схема `Prompt.SkillAttachment` требует `id` и `name`, но этим эндпоинтом не используется.
- Удаление сессии в клиенте v2.5.0: `session.remove({ sessionID })`, метода `session.delete` нет.

## Серверные хуки V2

Факты 2026-12-10, OpenCode v2.5.0, сверено Context7 `/anomalyco/opencode`:

- Инструмент shell называется `shell`, `bash` — legacy-алис; вход `{command, workdir, timeout, background}` (`packages/core/src/tool/plugin/shell.ts`).
- `ctx.tool.hook("execute.before", cb)` получает `{tool, input, sessionID, agent, messageID, id}`, `input` мутабелен; `throw` в колбэке отклоняет вызов инструмента (docs `build/plugins/server.mdx`, типы `packages/plugin/src/promise/tool.ts`).
- `execute.after` получает те же поля плюс `status: "completed"|"error"` и `result`/`error` — гейт «до действия» вешается только на `execute.before`.
- События коммита/мержа нет; предкоммитные проверки (eol, проектный скрипт, границы индекса) делаются хуком на `tool === "shell"` по regex от `input.command`, каталог сессии — `context.session.get({sessionID})` → `location.directory` (`packages/schema/src/session.ts`).
- В серверной части плагина доступны `node:fs` и `node:child_process`; spawned-процессы ограничивать таймаутом и убивать в cleanup (migrate-v1.mdx).
- Правки этого плагина ведёт `developer` по команде владельца в конфиг-каталоге, `reviewer` проверяет, `analyst` только анализирует и даёт финальную оценку; активация хуков — после рестарта сервиса оркестратором.

## Уроки

- 2026-12-09. Перед вызовом API сверять схему конкретного поля эндпоинта, а не одноимённую схему из соседнего раздела. Доказательство: локальный OpenAPI и блокер в `~/.config/opencode/plugins/lessons-candidates/tui.tsx:59`, где `name` в `skills` ломал запрос.
- 2026-12-09. TUI-only плагин без правки `cli.json` должен иметь в папке no-op server-часть для штатного discovery. Доказательство: `~/.config/opencode/plugins/lessons-candidates/index.ts` и статус `active` с `tui: true` в `/api/plugin`.
- 2026-12-09. Элемент реестра GUI `ComposerPill` это объект с методом `show(input): ComposerPillView | undefined`, а не сам вью. Передача `{id, label, rows}` через фабрику проходит сборку Vite, но падает в хосте; ловится только `npx tsc --noEmit`. Доказательство: типы `@opencode/plugin/dist/gui/registries.d.ts` и блокер ревью `~/.config/opencode/plugins/lessons-candidates/gui.tsx`.
- 2026-12-09. GUI-часть OpenCode Desktop не может читать файлы через Node fs: окно должно получать данные через RPC серверной части, а `./gui-experimental` обязан быть одним готовым CJS-бандлом от Vite preset `gui()`. Доказательство: `rpc.ts`, `index.ts`, `gui.tsx`, `vite.config.ts` и `dist/gui-experimental.cjs` в `~/.config/opencode/plugins/lessons-candidates/`.
- 2026-12-09. После добавления exports `./gui-experimental` фоновый сервис нужно перезапустить: до рестарта `/api/plugin` показывает только `server` и `tui`, а `opencode api plugin.gui --param "id=<id>"` отвечает 404. После рестарта появляется `features.gui: true`, в логах watcher на бандл, а endpoint отдаёт код и revision. Доказательство: `opencode service restart`, `/api/plugin`, `/api/plugin/gui`, лог `opencode.log`.
- 2026-12-09. Верстку GUI-модалки делают компоненты хоста: действие кладётся в `footer` `ctx.ui.Dialog`, строки списка остаются обычным текстом, отступы и `font-weight: normal` задаются scoped-классами через `ctx.add(Style, css)`. `tsc` и `vite build` не ловят визуальные косяки, нужен скриншот. Доказательство: `gui/lessons-dialog.tsx`, `gui/lessons.css` и скриншот модалки уроков в `~/.config/opencode/plugins/lessons-candidates/`.
- 2026-12-09. ComposerPill живёт в строке над композером рядом с индикатором расхода токенов, но капсула принадлежит хосту: публичный API не позволяет снять рамку, фон и жирный. Попытка стилизовать через `[aria-label="..."]` и `ctx.add(Style, ...)` на живом DOM не подтвердилась. Доказательство: типы `ComposerPill`/`ComposerPillView` в `@opencode/plugin/dist/gui/registries.d.ts` и скриншоты с пилюлей уроков.

## Как сделать UI неотличимым от нативного

Перед каждой UI-правкой пройти чек-лист:

1. Найти в исходниках OpenCode тот же компонент или ближайший аналог и выписать все состояния: default, hover, active/pressed, expanded, focus, disabled. Не копировать только обычное состояние.
2. Использовать host-компонент из `@opencode/plugin/gui`, если он есть: `Dialog` с `footer`, `Button`, `Menu`, `Tooltip`, `MenuItem`. Если публичный SDK не даёт нужного примитива, прямо сказать об этом владельцу, а не заменять его самописным DOM молча.
3. Перенести не только цвет, но и геометрию: `height`, `padding`, `gap`, `border-radius`, `background`, `border`/`box-shadow`, `line-height`, `letter-spacing`, `font-weight`, `font-variant-numeric`. Для размеров брать переменные хоста (`--spacing`, `--v2-*`) или значения из исходника, а не «похоже».
4. Состояние expand/active брать из реального атрибута хоста (`data-expanded`, `aria-expanded`), найденного в types/JS/CSS. Hover оборачивать в `@media (hover: hover)`, pressed использовать `var(--v2-overlay-simple-overlay-pressed)`.
5. Tooltip ставить с тем же `placement`, что у соседних элементов этой же поверхности: в шапке сессии используется `bottom`, а не дефолт компонента.
6. Курсор, фокус и доступность должны быть такими же, как у аналогичного хост-элемента. Проверяйте это в исходнике или computed style: в репозиторном `button.css` стоит базовый `cursor: pointer`, но host CSS может переопределять его на `default !important`. Не задавайте `cursor` от себя и не запрещайте его blanket-правилом: сначала выясните, что реально делает хост, затем повторите это. Роли и фокус тоже должны соответствовать host-компоненту.
7. После правки обязательно: `tsc`, сборка, тесты, `service restart`, сверка revision `/api/plugin/gui`, затем живой скриншот после полного рестарта Desktop. Пока скриншот не подтвердил вид, не называть задачу визуально принятой.
8. Изоляция UI-проблемы: если элемент не виден, проверять по шагам простой текст → `Tooltip` → `Menu` в том же слоте. Так видно, на каком именно шаге элемент исчезает. Не гадать про «плагин не грузится», пока `slot registered`, `command registered` и `RPC ok` не подтверждены тостами или логами.
9. Временная диагностика (тосты, `DIAG`-тексты) перед сдачей удаляется и ищется grep-ом исходника и минифицированного бандла. В пользовательском интерфейсе мусорные тосты недопустимы.
10. Изменять вложенность меню «по вкусу» нельзя: рабочая связка `Tooltip > div > Menu`, вариант `div > Tooltip > Menu` ломал появление подсказки. После любого изменения вложенности заново проверять и клик, и наведение.

## Ограничения

- Не выдумывать API: любая форма поля или команды сначала сверяется с документацией и локальным OpenAPI установленной версии.
- Не менять модели, агенты и MCP без прямого разрешения владельца.
- Не переносить в этот скилл непроверенные догадки: неподтверждённое помечать как гипотезу с указанием, что именно не проверено.
- Подтверждённые новые факты по OpenCode добавлять сюда же, с датой, версией OpenCode и доказательством.
