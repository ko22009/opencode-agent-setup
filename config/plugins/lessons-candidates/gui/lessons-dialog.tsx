import { For, createSignal, onCleanup } from "solid-js"
import { usePlugin, type DialogHandle } from "@opencode/plugin/gui"
import type { Candidate } from "../parser.ts"

export function LessonsDialog(props: {
  candidates: readonly Candidate[]
  onApply: () => void
  dialog: DialogHandle
}) {
  const ctx = usePlugin()
  const [busy, setBusy] = createSignal(false)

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
  const timer = setInterval(() => void checkBusy(), 3000)
  onCleanup(() => clearInterval(timer))

  return (
    <ctx.ui.Dialog
      title="Кандидаты уроков"
      size="fit"
      footer={
        <div class="lessons-candidate-footer">
          <ctx.ui.Button
            variant="contrast"
            disabled={busy()}
            onClick={() => {
              props.dialog.close()
              props.onApply()
            }}
          >
            Применить
          </ctx.ui.Button>
        </div>
      }
    >
      <div class="lessons-dialog-divider">
        <div class="lessons-candidates">
        <For each={props.candidates}>
          {(candidate) => (
            <div class="lessons-candidate">
              <span class="lessons-candidate-badge lessons-candidate-date">{candidate.date}</span>
              <span class="lessons-candidate-text">{candidate.description}</span>
              <span class="lessons-candidate-badge lessons-candidate-project">{candidate.project}</span>
            </div>
          )}
        </For>
        </div>
      </div>
    </ctx.ui.Dialog>
  )
}
