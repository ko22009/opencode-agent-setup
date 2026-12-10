import { Plugin } from "@opencode/plugin/tui"
import { Show, createEffect, createSignal, onCleanup } from "solid-js"
import { unwatchFile, watchFile } from "node:fs"
import type { Candidate } from "./parser.ts"
import { APPLY_PROMPT, SESSION_TITLE, hasProcessingTask, shellTasks, type ActiveTask } from "./shared.ts"
import { RULES_FILE, readCandidates } from "./queue.ts"

export default Plugin.define({
  id: "lessons-candidates",
  setup(context) {
    const [candidates, setCandidates] = createSignal<Candidate[]>(readCandidates())
    // Running sessions, including the current chat. Counting it lets the pill
    // explain why Apply stays blocked while the user is inside an active session.
    const [tasks, setTasks] = createSignal<readonly ActiveTask[]>([])
    const [processing, setProcessing] = createSignal(false)
    // Apply only creates the session; keep the indicator running while that
    // session still works, not just during the call.
    const processingActive = () => processing() || hasProcessingTask(tasks())
    const refresh = () => {
      const next = readCandidates()
      setCandidates(next)
      return next
    }

    // In-progress rows come from running sessions (session.active() by id,
    // session.get() for titles) and running shells (client.shell.list(), with
    // metadata.sessionID naming the owning session). The route's session is an
    // ordinary row too: same title, and a click opens the current chat.
    const refreshTasks = async () => {
      try {
        const [activeRaw, shellRaw] = await Promise.all([
          context.client.session.active(),
          context.client.shell.list(),
        ])
        const active = ((activeRaw as { data?: Record<string, unknown> })?.data ?? activeRaw) as Record<string, unknown>
        const ids = Object.keys(active)
        const infos = await Promise.all(
          ids.map(async (id) => {
            try {
              const info = await context.client.session.get({ sessionID: id })
              return { id, title: info.title?.trim() || id }
            } catch {
              // A session can stop between active() and get(); drop it.
              return undefined
            }
          }),
        )
        const sessionTasks: ActiveTask[] = infos
          .filter((item): item is { id: string; title: string } => item !== undefined)
          .map((item) => ({ id: item.id, title: item.title, sessionID: item.id }))
        const shells = (Array.isArray(shellRaw) ? shellRaw : (shellRaw as { data?: unknown })?.data) as
          | Parameters<typeof shellTasks>[0]
          | undefined
        const next = [...sessionTasks, ...shellTasks(shells ?? [])]
        if (JSON.stringify(next) !== JSON.stringify(tasks())) setTasks(next)
      } catch {
        // Keep the last known list while the server is unreachable.
      }
    }

    const onFileChange = () => refresh()
    watchFile(RULES_FILE, { interval: 1000 }, onFileChange)
    void refreshTasks()
    const tasksTimer = setInterval(() => void refreshTasks(), 3000)

    const warning = context.theme?.text?.feedback?.warning?.base ?? context.theme?.text?.base

    let applying = false

    const apply = async () => {
      if (applying) return
      applying = true
      setProcessing(true)
      let sessionID: string | undefined
      try {
        const route = context.ui.router.current()
        if (route.type !== "session") {
          context.ui.toast.show({ message: "Откройте сессию и повторите", variant: "error" })
          return
        }
        const active = await context.client.session.active()
        if (Object.keys(active).length > 0) {
          context.ui.toast.show({ message: "Дождитесь завершения работы: есть работающая сессия", variant: "warning" })
          return
        }
        let tokens: number | undefined
        try {
          await context.data.session.sync(route.sessionID)
          const info = context.data.session.get(route.sessionID)
          if (info) {
            tokens =
              info.tokens.input + info.tokens.output + info.tokens.reasoning + info.tokens.cache.read + info.tokens.cache.write
          }
        } catch {
          // Report below; do not compact on a guess.
        }
        if (tokens === undefined) {
          context.ui.toast.show({ message: "Порог компакции не подтверждён: применяю без компакции", variant: "warning" })
        }
        if (tokens !== undefined && tokens > 200000) {
          await context.client.session.compact({ sessionID: route.sessionID })
          await Promise.race([
            context.client.session.wait({ sessionID: route.sessionID }),
            new Promise((_, reject) => setTimeout(() => reject(new Error("compaction timeout")), 120000)),
          ])
        }
        const created = await context.client.session.create({ title: SESSION_TITLE })
        const session = (created as { data?: { id?: string } })?.data ?? (created as { id?: string })
        sessionID = session?.id
        if (!sessionID) throw new Error("session id is missing in the response")
        await context.client.session.prompt({
          sessionID,
          text: APPLY_PROMPT,
          skills: [{ id: "rules-candidates" }],
        })
        context.ui.dialog.clear()
        context.ui.router.navigate({ type: "session", sessionID })
        context.ui.toast.show({ message: "Сессия обработки кандидатов создана", variant: "success" })
        // Fill the task list before clearing `processing` so the indicator does
        // not flicker off until the next poll.
        await refreshTasks()
      } catch (error) {
        if (sessionID) {
          try {
            // The v2.5.0 client exposes session.remove, not session.delete.
            await context.client.session.remove({ sessionID })
          } catch {
            // Keep the original error; a stale session is less harmful than hiding it.
          }
        }
        context.ui.toast.show({
          title: "Не удалось применить",
          message: error instanceof Error ? error.message : String(error),
          variant: "error",
        })
      } finally {
        applying = false
        setProcessing(false)
      }
    }

    const openDialog = async () => {
      const list = refresh()
      if (list.length === 0) {
        context.ui.toast.show({ message: "Необработанных кандидатов нет", variant: "info" })
        return
      }
      try {
        await context.ui.dialog.select({
          title: `Кандидаты уроков: ${list.length}`,
          options: list.map((candidate, index) => ({
            title: candidate.title,
            value: `candidate:${index}`,
            category: "lessons",
          })),
          actions: [
            {
              bind: "ctrl+a",
              title: "Применить",
              side: "right",
              selection: "none",
              onTrigger: () => apply(),
            },
          ],
        })
      } catch (error) {
        context.ui.toast.show({
          title: "Не удалось открыть список",
          message: error instanceof Error ? error.message : String(error),
          variant: "error",
        })
      }
    }

    // In-progress rows have their own list so they never join the lesson dialog
    // nor the candidate count. A row with a session id opens that session; a row
    // without one stays informational and cannot be chosen.
    const openTasks = async () => {
      await refreshTasks()
      const taskList = tasks()
      if (taskList.length === 0) {
        context.ui.toast.show({ message: "Задач в работе нет", variant: "info" })
        return
      }
      try {
        const chosen = await context.ui.dialog.select({
          title: `in progress: ${taskList.length}`,
          options: taskList.map((task, index) => ({
            title: task.title,
            value: `task:${index}`,
            category: "in progress",
            disabled: !task.sessionID,
          })),
        })
        if (chosen === undefined) return
        const index = Number(chosen.slice("task:".length))
        const sessionID = taskList[index]?.sessionID
        if (sessionID) context.ui.router.navigate({ type: "session", sessionID })
      } catch (error) {
        context.ui.toast.show({
          title: "Не удалось открыть список",
          message: error instanceof Error ? error.message : String(error),
          variant: "error",
        })
      }
    }

    const unregisterSlot = context.ui.slot({
      append: "prompt.footer.status",
      render: () => (
        <Show when={candidates().length > 0 || tasks().length > 0}>
          <box flexDirection="row" gap={1}>
            <Show when={tasks().length > 0}>
              <Indicator
                count={() => tasks().length}
                processing={() => false}
                word={() => "in progress"}
                fg={warning}
                onOpen={() => void openTasks()}
              />
            </Show>
            <Show when={candidates().length > 0}>
              <Indicator count={() => candidates().length} processing={processingActive} fg={warning} onOpen={() => void openDialog()} />
            </Show>
          </box>
        </Show>
      ),
    })

    const unregisterKeymap = context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "lessons-candidates.open",
          title: "Lessons: показать необработанных кандидатов",
          group: "Lessons",
          palette: true,
          run: () => void openDialog(),
        },
      ],
    }))

    return () => {
      unwatchFile(RULES_FILE, onFileChange)
      clearInterval(tasksTimer)
      unregisterSlot?.()
      unregisterKeymap?.()
    }
  },
})

function Indicator(props: {
  count: () => number
  processing: () => boolean
  word?: (count: number) => string
  fg?: string
  onOpen: () => void
}) {
  let pressed = false
  // OpenTUI has no loader component, so a short braille cycle stands in for the
  // GUI spinner. It runs while the lessons processing session is active.
  const frames = ["◐", "◓", "◑", "◒"]
  const [frame, setFrame] = createSignal(0)
  createEffect(() => {
    if (!props.processing()) {
      setFrame(0)
      return
    }
    const timer = setInterval(() => setFrame((value) => (value + 1) % frames.length), 100)
    onCleanup(() => clearInterval(timer))
  })
  const word = (count: number) => props.word?.(count) ?? (count === 1 ? "lesson" : "lessons")
  return (
    <text
      selectable={false}
      fg={props.fg}
      onMouseDown={(event: { button?: number; preventDefault?: () => void }) => {
        if (event.button !== 0) return
        pressed = true
        event.preventDefault?.()
      }}
      onMouseUp={(event: { button?: number }) => {
        if (event.button !== 0 || !pressed) return
        pressed = false
        props.onOpen()
      }}
      onMouseOut={() => {
        pressed = false
      }}
    >
      {props.processing() ? ` ${frames[frame()]} ` : " "}
      {`${word(props.count())} ${props.count()}`}
    </text>
  )
}
