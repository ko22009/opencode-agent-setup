// Shared copy so the TUI and GUI create the same processing session with the
// same instruction, and the two halves cannot drift apart.
export const SESSION_TITLE = "Обработка кандидатов уроков"

// Apply only creates the session and returns its id; the work continues after
// the RPC resolves, so the spinner must follow the session, not the call.
export const hasProcessingTask = (tasks: readonly ActiveTask[]) =>
  tasks.some((task) => task.title === SESSION_TITLE)

export const APPLY_PROMPT = [
  "Обработай необработанных кандидатов уроков из ~/.config/opencode/rules/lessons.candidates.md через скилл rules-candidates.",
  "Перенеси подтверждённые уроки в правила по процедуре скилла, отметь обработанные записи и не меняй файлы в обход процедуры.",
].join(" ")

// One entry of the in-progress list: a running background session or a running
// shell task. `sessionID` is the session to open on click; when it is absent the
// row stays informational.
export type ActiveTask = {
  id: string
  title: string
  sessionID?: string
}

/** The running shells as they come from `client.shell.list()`. */
export type ShellSource = {
  readonly id: string
  readonly status: string
  readonly command: string
  readonly metadata: Record<string, unknown>
}

const COMMAND_LIMIT = 40

const shortCommand = (command: string) =>
  command.length > COMMAND_LIMIT ? `${command.slice(0, COMMAND_LIMIT)}…` : command

// Shell rows never carry a title of their own, so the command stands in. A shell
// knows its owning session through `metadata.sessionID`; without it the row has
// no target and stays informational.
export function shellTasks(shells: readonly ShellSource[]): ActiveTask[] {
  return shells
    .filter((shell) => shell.status === "running")
    .map((shell) => {
      const sessionID = typeof shell.metadata.sessionID === "string" ? shell.metadata.sessionID : undefined
      return { id: `shell:${shell.id}`, title: shortCommand(shell.command), sessionID }
    })
}
