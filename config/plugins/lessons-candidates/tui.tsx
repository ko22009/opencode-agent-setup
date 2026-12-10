import { Plugin } from "@opencode/plugin/tui"
import { Show, createEffect, createSignal, onCleanup } from "solid-js"
import { unwatchFile, watchFile } from "node:fs"
import type { Candidate, Task } from "./parser.ts"
import { APPLY_PROMPT, SESSION_TITLE } from "./shared.ts"
import { RULES_FILE, TASKS_FILE, readCandidates, readTasks } from "./queue.ts"

export default Plugin.define({
  id: "lessons-candidates",
  setup(context) {
    const [candidates, setCandidates] = createSignal<Candidate[]>(readCandidates())
    // Background tasks come from a separate file and never count as lessons.
    const [tasks, setTasks] = createSignal<Task[]>(readTasks())
    const [processing, setProcessing] = createSignal(false)
    const refresh = () => {
      const next = readCandidates()
      setCandidates(next)
      setTasks(readTasks())
      return next
    }

    const onFileChange = () => refresh()
    watchFile(RULES_FILE, { interval: 1000 }, onFileChange)
    watchFile(TASKS_FILE, { interval: 1000 }, onFileChange)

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
      const taskList = tasks()
      if (list.length === 0 && taskList.length === 0) {
        context.ui.toast.show({ message: "Необработанных кандидатов нет", variant: "info" })
        return
      }
      try {
        await context.ui.dialog.select({
          title: `Кандидаты уроков: ${list.length}`,
          options: [
            // Lessons first, then todos; each is its own category so a task
            // never shows under the lessons heading and vice versa.
            ...list.map((candidate, index) => ({
              title: candidate.title,
              value: `candidate:${index}`,
              category: "lessons",
            })),
            ...taskList.map((task, index) => ({
              title: task.date ? `[${task.date}] ${task.description}` : task.description,
              value: `task:${index}`,
              category: "todos",
              disabled: true,
            })),
          ],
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

    const unregisterSlot = context.ui.slot({
      append: "prompt.footer.status",
      render: () => (
        <Show when={candidates().length > 0 || tasks().length > 0}>
          <Indicator count={() => candidates().length} processing={processing} fg={warning} onOpen={() => void openDialog()} />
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
      unwatchFile(TASKS_FILE, onFileChange)
      unregisterSlot?.()
      unregisterKeymap?.()
    }
  },
})

function Indicator(props: { count: () => number; processing: () => boolean; fg?: string; onOpen: () => void }) {
  let pressed = false
  // OpenTUI has no loader component, so a short braille cycle stands in for the
  // GUI spinner. It runs only while Apply is processing.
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
  const word = (count: number) => (count === 1 ? "lesson" : "lessons")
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
