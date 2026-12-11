import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parseCandidates } from "./parser.ts"

const FIXTURE = [
  "# Очередь кандидатов уроков",
  "",
  "## Формат записи",
  "",
  "### YYYY-MM-DD — короткая тема",
  "",
  "- Урок:",
  "- Основание:",
  "",
  "## Кандидаты",
  "",
  "### 2026-12-09 — доступность моделей проверять через CLI",
  "",
  "- Урок: сверять каталог через CLI.",
  "",
  "### 2026-12-09 — стенд ревьюеров: замена qwen/glm не состоялась",
  "",
  "## Обработано",
  "",
  "### 2026-12-08 — старый урок уже в правилах",
  "",
].join("\n")

function fixtureFile(content: string): { file: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "lessons-candidates-"))
  const file = join(dir, "lessons.candidates.md")
  writeFileSync(file, content, "utf8")
  return { file, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

test("parses active candidates from a temp fixture and skips template/processed", () => {
  const { file, cleanup } = fixtureFile(FIXTURE)
  try {
    const items = parseCandidates(readFileSync(file, "utf8"))
    assert.deepEqual(
      items.map((item) => item.title),
      [
        "2026-12-09 — доступность моделей проверять через CLI",
        "2026-12-09 — стенд ревьюеров: замена qwen/glm не состоялась",
      ],
    )
    assert.deepEqual(
      items.map((item) => item.label),
      [
        "09.12: доступность моделей проверять через CLI",
        "09.12: стенд ревьюеров: замена qwen/glm не состоялась",
      ],
    )
    assert.deepEqual(
      items.map((item) => [item.project, item.date]),
      [
        ["global", "09.12"],
        ["global", "09.12"],
      ],
    )
  } finally {
    cleanup()
  }
})

test("sorts candidates by ISO date descending", () => {
  const content = [
    "## Кандидаты",
    "### 2026-12-09 — older",
    "### 2026-12-10 — newer",
    "### 2026-11-30 — oldest",
  ].join("\n")
  assert.deepEqual(
    parseCandidates(content).map((item) => item.date),
    ["10.12", "09.12", "30.11"],
  )
})

test("formats project, date, and description for the row label", () => {
  const content = [
    "## Кандидаты",
    "### 2026-12-09 — fake global rule",
    "- Проект: Глобальные правила агентов",
    "### 2026-12-10 — project rule",
    "- Проект: lazytv",
    "## Обработано",
  ].join("\n")
  assert.deepEqual(
    parseCandidates(content).map((item) => item.label),
    ["10.12: project rule", "09.12: fake global rule"],
  )
})

test("falls back to headings outside processed sections", () => {
  const content = [
    "## random notes",
    "### keep this heading",
    "## Обработано",
    "### drop this heading",
  ].join("\n")
  assert.deepEqual(
    parseCandidates(content).map((item) => item.title),
    ["keep this heading"],
  )
})

test("uses flat bullets when the candidates section has no headings", () => {
  const content = ["## Кандидаты", "- first bullet", "- second bullet", "  - nested detail"].join("\n")
  assert.deepEqual(
    parseCandidates(content).map((item) => item.title),
    ["first bullet", "second bullet"],
  )
})

test("activates a level-1 candidates section", () => {
  const content = ["# Кандидаты", "### first", "## Обработано", "### old"].join("\n")
  assert.deepEqual(
    parseCandidates(content).map((item) => item.title),
    ["first"],
  )
})

test("does not exclude a section named unprocessed candidates", () => {
  const content = [
    "## Необработанные кандидаты",
    "### still open",
    "## Обработано",
    "### already applied",
  ].join("\n")
  assert.deepEqual(
    parseCandidates(content).map((item) => item.title),
    ["still open"],
  )
})

test("returns an empty list for malformed or empty input", () => {
  assert.deepEqual(parseCandidates(""), [])
  assert.deepEqual(parseCandidates("```not markdown"), [])
  assert.deepEqual(parseCandidates("## Кандидаты\n\n### YYYY-MM-DD — шаблон"), [])
})

test("does not fall back to headings inside a tasks section", () => {
  const content = ["## Задачи", "### 2026-12-10 — a background task"].join("\n")
  assert.deepEqual(
    parseCandidates(content).map((item) => item.title),
    [],
  )
})

test("does not count hypotheses and owner-clarification sections as candidates", () => {
  const content = [
    "## Гипотезы",
    "### 2026-12-09 — стенд перед заменой роли",
    "## На уточнение владельца",
    "### 2026-12-08 — вопрос владельцу",
  ].join("\n")
  assert.deepEqual(
    parseCandidates(content).map((item) => item.title),
    [],
  )
})

test("strips branch, path, and markdown extras from project badge", () => {
  const content = [
    "## Кандидаты",
    "### 2026-12-11 — первый урок",
    "- Проект: sdkcache-site, `vps/sdkcache-site/resume/index.html`",
    "### 2026-12-11 — второй урок",
    "- Проект: LazyTV, ветка `bench/harness-lazytv`",
    "### 2026-12-11 — третий урок",
    "- Проект: `opencode` (плагин)",
    "### 2026-12-11 — четвёртый урок",
    "- Проект: global, opencode.json",
    "### 2026-12-11 — пятый урок",
    "- Проект: макет чужого сайта во временном каталоге",
    "### 2026-12-11 — шестой урок",
    "- Проект: very-long-project-name-exceeding-limit",
  ].join("\n")
  assert.deepEqual(
    parseCandidates(content).map((item) => item.project),
    ["sdkcache-site", "LazyTV", "opencode", "global", "global", "very-long-project…"],
  )
})
