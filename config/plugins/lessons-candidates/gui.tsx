import { Plugin, Slot, Command, Style } from "@opencode/plugin/gui"
import { Show, createSignal, onCleanup } from "solid-js"
import type { Candidate, Task } from "./parser.ts"
import { LessonsRpc } from "./rpc.ts"
import { LessonsDialog } from "./gui/lessons-dialog.tsx"
import css from "./gui/lessons.css?inline"

// The window cannot read the queue file, so it polls the server part. A steady
// poll is enough: the queue changes when a human edits Markdown.
const POLL_MS = 3000

// Count to the right of the word, no flag glyph. The spinner sits to the left
// of this text in the header and shows only while Apply runs.
const label = (count: number) => `${count === 1 ? "lesson" : "lessons"} ${count}`

// The todos count is a plain pill: it only reflects background tasks and never
// mixes with the lessons count.
const todosLabel = (count: number) => `todos ${count}`

export default Plugin.define({
  setup(ctx) {
    const [candidates, setCandidates] = createSignal<readonly Candidate[]>([])
    // Background tasks come from a separate file and never count as lessons.
    const [tasks, setTasks] = createSignal<readonly Task[]>([])
    const [busy, setBusy] = createSignal(false)
    // True only while the Apply call runs, so the header spinner starts on the
    // click itself and not only on the next session poll.
    const [processing, setProcessing] = createSignal(false)
    let applying = false

    const refresh = async () => {
      try {
        // Read the client here: it is replaced after a server restart.
        const [next, nextTasks] = await Promise.all([
          ctx.client.rpc(LessonsRpc).list({}),
          ctx.client.rpc(LessonsRpc).tasks({}),
        ])
        const current = candidates()
        // Update the signal only when the content really changed: an unchanged
        // poll must not recreate the mounted menu and close an open popover.
        const changed =
          next.length !== current.length || next.some((item, index) => item.label !== current[index]?.label)
        if (changed) setCandidates(next)
        const currentTasks = tasks()
        const tasksChanged =
          nextTasks.length !== currentTasks.length ||
          nextTasks.some(
            (item, index) =>
              item.title !== currentTasks[index]?.title || item.status !== currentTasks[index]?.status,
          )
        if (tasksChanged) setTasks(nextTasks)
      } catch {
        // Keep the last known list while the server is unreachable.
      }
    }

    void refresh()
    const timer = setInterval(() => void refresh(), POLL_MS)

    const checkBusy = async () => {
      try {
        const raw = (await ctx.client.session.active()) as unknown
        const active = (raw as { data?: Record<string, unknown> })?.data ?? (raw as Record<string, unknown>)
        setBusy(active ? Object.keys(active).length > 0 : false)
      } catch {
        // Keep the last known state while the server is unreachable.
      }
    }
    void checkBusy()
    const busyTimer = setInterval(() => void checkBusy(), POLL_MS)
    onCleanup(() => {
      clearInterval(timer)
      clearInterval(busyTimer)
    })

    const apply = async () => {
      if (applying) return
      applying = true
      setProcessing(true)
      try {
        const session = ctx.sessions.current()
        if (!session) {
          ctx.toast.show({ title: "Не удалось определить текущую сессию", description: "Откройте сессию и повторите", variant: "error" })
          return
        }
        const active = await ctx.client.session.active()
        if (Object.keys(active).length > 0) {
          ctx.toast.show({ title: "Дождитесь завершения работы", description: "Есть работающая сессия; apply заблокирован" })
          return
        }
        let tokens: number | undefined
        try {
          const info = await ctx.client.session.get({ sessionID: session.id })
          tokens = info.tokens.input + info.tokens.output + info.tokens.reasoning + info.tokens.cache.read + info.tokens.cache.write
        } catch {
          ctx.toast.show({
            title: "Порог компакции не подтверждён",
            description: "Не удалось получить токены; применяю без компакции",
          })
        }
        if (tokens !== undefined && tokens > 200000) {
          await ctx.client.session.compact({ sessionID: session.id })
          await Promise.race([
            ctx.client.session.wait({ sessionID: session.id }),
            new Promise((_, reject) => setTimeout(() => reject(new Error("compaction timeout")), 120000)),
          ])
        }
        const { sessionID } = await ctx.client.rpc(LessonsRpc).apply({ sessionID: session.id })
        ctx.toast.show({ title: "Сессия обработки кандидатов создана", description: sessionID, variant: "success" })
        void refresh()
      } catch (error) {
        ctx.toast.show({
          title: "Не удалось применить",
          description: error instanceof Error ? error.message : String(error),
          variant: "error",
        })
      } finally {
        applying = false
        setProcessing(false)
      }
    }

    // One dialog for the command palette; the component owns the layout.
    const openDialog = () => {
      const list = candidates()
      ctx.dialogs.open((dialog) => (
        <LessonsDialog candidates={list} onApply={() => void apply()} dialog={dialog} />
      ))
    }

    const menuItems = (list: readonly Candidate[], taskList: readonly Task[], isBusy: boolean) => {
      // Lessons first, then todos: each is its own group with its own count, so
      // a task never appears under the lessons heading and vice versa.
      const lessonRows = list.map((candidate) => ({
        label: candidate.date ? `[${candidate.date}] ${candidate.description}` : candidate.description,
        keys: [candidate.project],
        disabled: true,
        onSelect: () => {},
      }))
      const taskRows = taskList.map((task) => ({
        label: task.date ? `[${task.date}] ${task.description}` : task.description,
        keys: [task.project],
        disabled: true,
        onSelect: () => {},
      }))
      const entries = [
        ...(lessonRows.length > 0 ? [{ type: "group" as const, label: "lessons", items: lessonRows }] : []),
        ...(taskRows.length > 0 ? [{ type: "group" as const, label: "todos", items: taskRows }] : []),
      ]
      return [
        ...entries,
        { type: "separator" as const },
        { label: "Применить", disabled: isBusy, onSelect: () => void apply() },
      ]
    }

    ctx.add(Style, css)

    // Restored structure from the working revision: Tooltip > div wrapper >
    // ctx.ui.Menu. The trigger is the host Menu button inside the div.
    ctx.add(Slot, {
      at: "session.header" as const,
      render: () => (
        <Show when={candidates().length > 0 || tasks().length > 0}>
          <div class="lessons-header">
            <Show when={tasks().length > 0}>
              <span class="lessons-header-count">{todosLabel(tasks().length)}</span>
            </Show>
            <Show when={candidates().length > 0}>
              <ctx.ui.Tooltip value="Кандидаты правил" placement="bottom">
                <div class="lessons-header-menu">
                  <Show when={processing()}>
                    <ctx.ui.Loader size="small" />
                  </Show>
                  <ctx.ui.Menu
                    label={label(candidates().length)}
                    trigger="button"
                    items={menuItems(candidates(), tasks(), busy())}
                  />
                </div>
              </ctx.ui.Tooltip>
            </Show>
          </div>
        </Show>
      ),
    })

    // The same entry as plain text in the command palette.
    ctx.add(Command, () => {
      const list = candidates()
      if (list.length === 0) return undefined
      return {
        id: "candidates",
        title: label(list.length),
        group: "Usage",
        keywords: "usage tokens",
        run: openDialog,
      }
    })
  },
})
