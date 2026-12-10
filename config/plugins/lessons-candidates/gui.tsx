import { Plugin, Slot, Command, Style } from "@opencode/plugin/gui"
import { For, Show, createSignal, onCleanup } from "solid-js"
import type { Candidate } from "./parser.ts"
import { hasProcessingTask, shellTasks, type ActiveTask } from "./shared.ts"
import { LessonsRpc } from "./rpc.ts"
import { LessonsDialog } from "./gui/lessons-dialog.tsx"
import css from "./gui/lessons.css?inline"

// The window cannot read the queue file, so it polls the server part. A steady
// poll is enough: the queue changes when a human edits Markdown.
const POLL_MS = 3000

// Count to the right of the word, no flag glyph. The spinner sits to the left
// of this text in the header and lives while the lessons processing session is
// active, not only for the duration of the Apply call.
const label = (count: number) => `${count === 1 ? "lesson" : "lessons"} ${count}`

// The in-progress trigger opens its own task-only popover and never mixes with
// the lessons count.
const inProgressLabel = (count: number) => `in progress ${count}`

export default Plugin.define({
  setup(ctx) {
    const [candidates, setCandidates] = createSignal<readonly Candidate[]>([])
    // Running sessions, including the current chat. Counting it lets the pill
    // explain why Apply stays blocked while the user is inside an active session.
    const [tasks, setTasks] = createSignal<readonly ActiveTask[]>([])
    const [busy, setBusy] = createSignal(false)
    // True only while the Apply call runs, so the header spinner starts on the
    // click itself and not only on the next session poll.
    const [processing, setProcessing] = createSignal(false)
    // The Apply RPC returns before the created session finishes its work, so the
    // spinner stays on while either the call runs or that session is still active.
    const processingActive = () => processing() || hasProcessingTask(tasks())
    let applying = false

    // In-progress rows come from two sources: running sessions (session.active()
    // lists them by id, session.get() supplies each title) and running shells
    // (client.shell.list(), with metadata.sessionID naming the owning session).
    // The current chat is an ordinary row too: it shows the same title and opens
    // the current chat on click, so the count matches what Apply waits on.
    const refreshTasks = async () => {
      try {
        const [activeRaw, shellRaw] = await Promise.all([
          ctx.client.session.active(),
          ctx.client.shell.list(),
        ])
        const active = ((activeRaw as { data?: Record<string, unknown> })?.data ?? activeRaw) as Record<string, unknown>
        const ids = Object.keys(active)
        const infos = await Promise.all(
          ids.map(async (id) => {
            try {
              const info = await ctx.client.session.get({ sessionID: id })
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
        // Compare the whole list: any change must reach the tooltip, while an
        // unchanged poll keeps the open popover mounted.
        if (JSON.stringify(next) !== JSON.stringify(tasks())) setTasks(next)
      } catch {
        // Keep the last known list while the server is unreachable.
      }
    }

    const refreshCandidates = async () => {
      try {
        // Read the client here: it is replaced after a server restart.
        const next = await ctx.client.rpc(LessonsRpc).list({})
        const current = candidates()
        // Update the signal only when the content really changed: an unchanged
        // poll must not recreate the mounted menu and close an open popover.
        const changed =
          next.length !== current.length || next.some((item, index) => item.label !== current[index]?.label)
        if (changed) setCandidates(next)
      } catch {
        // Keep the last known list while the server is unreachable.
      }
    }

    const refresh = async () => {
      await Promise.all([refreshCandidates(), refreshTasks()])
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
        // Refresh before clearing `processing` so the spinner never blinks off
        // between the RPC return and the first task poll.
        await refresh()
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

    // Clicking a row shows that session in the tab strip. A row without a
    // session id (a shell whose metadata names no session) stays informational.
    const openTask = (task: ActiveTask) => {
      if (!task.sessionID) return
      const server =
        ctx.sessions.current()?.server.id ??
        ctx.sessions.list().find((ref) => ref.id === task.sessionID)?.server.id
      if (!server) return
      ctx.tabs.open({ server, id: task.sessionID }, { focus: true })
    }

    // In-progress rows are clickable when they name a session. They show only
    // the task title, never a status label.
    const taskRows = (taskList: readonly ActiveTask[]) =>
      taskList.map((task) => ({
        label: task.title,
        disabled: !task.sessionID,
        onSelect: () => openTask(task),
      }))

    // Hover content for the in-progress pill: the running tasks the click menu
    // also shows, rendered as a compact read-only stack. The empty branch keeps
    // the tooltip meaningful if the pill is shown with no tasks.
    const tasksTooltip = () => {
      const list = tasks()
      if (list.length === 0) return "Задач в работе нет"
      return (
        <div class="lessons-tooltip-list">
          <For each={list}>
            {(task) => (
              <div class="lessons-tooltip-item">
                <span class="lessons-tooltip-text">{task.title}</span>
              </div>
            )}
          </For>
        </div>
      )
    }

    // The lesson menu holds lesson rows and the Apply action only. No group
    // heading: the trigger already names the menu and the header pill shows the
    // count, so a "lessons" heading inside the list is redundant.
    const menuItems = (list: readonly Candidate[], isBusy: boolean) => {
      const rows = list.map((candidate) => ({
        label: candidate.date ? `[${candidate.date}] ${candidate.description}` : candidate.description,
        keys: [candidate.project],
        disabled: true,
        onSelect: () => {},
      }))
      return [
        ...rows,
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
              <ctx.ui.Tooltip value={tasksTooltip()} placement="bottom">
                <div class="lessons-header-menu">
                  <ctx.ui.Menu
                    label={inProgressLabel(tasks().length)}
                    trigger="button"
                    placement="bottom-start"
                    items={taskRows(tasks())}
                  />
                </div>
              </ctx.ui.Tooltip>
            </Show>
            <Show when={candidates().length > 0 || processingActive()}>
              <ctx.ui.Tooltip value="Кандидаты правил" placement="bottom">
                <div class="lessons-header-menu">
                  <Show when={processingActive()}>
                    <ctx.ui.Loader size="small" />
                  </Show>
                  <Show when={candidates().length > 0}>
                    <ctx.ui.Menu
                      label={label(candidates().length)}
                      trigger="button"
                      items={menuItems(candidates(), busy())}
                    />
                  </Show>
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
