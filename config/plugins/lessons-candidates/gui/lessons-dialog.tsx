import { For } from "solid-js"
import { usePlugin, type DialogHandle } from "@opencode/plugin/gui"
import type { Candidate } from "../parser.ts"

export function LessonsDialog(props: {
  candidates: readonly Candidate[]
  // Shared with the parent poll; the dialog no longer runs its own interval.
  busy: () => boolean
  onApply: () => void
  dialog: DialogHandle
}) {
  const ctx = usePlugin()

  return (
    <ctx.ui.Dialog
      title="Кандидаты уроков"
      size="fit"
      footer={
        <div class="lessons-candidate-footer">
          <ctx.ui.Button
            variant="contrast"
            disabled={props.busy()}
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
