// Shared copy so the TUI and GUI create the same processing session with the
// same instruction, and the two halves cannot drift apart.
export const SESSION_TITLE = "Обработка кандидатов уроков"

export const APPLY_PROMPT = [
  "Обработай необработанных кандидатов уроков из ~/.config/opencode/rules/lessons.candidates.md через скилл rules-candidates.",
  "Перенеси подтверждённые уроки в правила по процедуре скилла, отметь обработанные записи и не меняй файлы в обход процедуры.",
].join(" ")
