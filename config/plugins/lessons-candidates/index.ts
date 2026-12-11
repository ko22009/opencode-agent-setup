import { Plugin } from "@opencode/plugin"
import { resolve } from "node:path"
import { commitGateIssues, commitPathspecs, fileKey, isGitAddCommand, isGitBranchForceDelete, isGitCommitAll, isGitCommitCommand, journalDiff, stagesThenCommits, stagedFiles } from "./commit-gate.ts"
import { readCandidates } from "./queue.ts"
import { LessonsRpc } from "./rpc.ts"
import { APPLY_PROMPT, SESSION_TITLE } from "./shared.ts"

// The window cannot touch the queue file, so the server part exposes it over
// RPC; the GUI's ComposerPill reads `list` and starts processing with `apply`.
export default Plugin.define({
  id: "lessons-candidates",
  async setup(context) {
    // Two windows or clients share this server part; guard so only one creates
    // the processing session at a time.
    let applying = false

    // Pre-commit gate (rules/report-checks.md): eol of staged XML/metadata,
    // the project check-review-input.ps1 when present, and index boundaries.
    // `touched` journals only what THIS session staged (diff against a
    // pre-call snapshot) or edited, so pre-staged foreign work never becomes
    // "own" (lessons.candidates.md record "чужой staged файл"). An empty
    // journal blocks: nothing was attributed, so every staged file is foreign.
    const touched = new Map<string, Set<string>>()
    const preAdd = new Map<string, string[] | null>()
    // When an orchestrator resumes an existing subagent session with a new
    // description, OpenCode keeps the session's original title; record the
    // latest description so the in-progress pill reflects the current step.
    const latestTitles = new Map<string, string>()
    const sessionDir = async (sessionID: string): Promise<string> => {
      try {
        const info = (await context.session.get({ sessionID })) as { location?: { directory?: string } }
        const dir = info?.location?.directory
        if (typeof dir === "string" && dir) return dir
      } catch {
        // Fall through to the server cwd; a wrong base only widens paths.
      }
      return process.cwd()
    }
    const targetOf = async (sessionID: string, workdir?: string) => {
      const base = await sessionDir(sessionID)
      return workdir ? resolve(base, workdir) : base
    }
    const journal = (sessionID: string) => {
      let set = touched.get(sessionID)
      if (!set) touched.set(sessionID, (set = new Set()))
      return set
    }

    await context.tool.hook("execute.before", async (event) => {
      const input = (event.input ?? {}) as { command?: string; path?: string; workdir?: string; sessionID?: string; description?: string }
      if (event.tool === "subagent") {
        const sid = typeof input.sessionID === "string" ? input.sessionID.trim() : ""
        const desc = typeof input.description === "string" ? input.description.trim() : ""
        if (sid && desc) latestTitles.set(sid, desc)
        return
      }
      if (event.tool === "shell") {
        const command = typeof input.command === "string" ? input.command : ""
        if (isGitBranchForceDelete(command)) {
          throw new Error("Удаление ветки через git branch -D (или -d -f) заблокировано хуком: используйте git branch -d после мержа.")
        }
        // Snapshot the index right before every git add so execute.after can
        // attribute only the files this add newly staged.
        if (isGitAddCommand(command)) {
          const staged = await stagedFiles(await targetOf(event.sessionID, input.workdir))
          preAdd.set(event.id, staged ? staged.files : null)
        }
        if (!isGitCommitCommand(command)) return
        // add-then-commit in one call stages files the boundary and eol checks
        // cannot see before the commit runs; force splitting the calls.
        const issues = stagesThenCommits(command)
          ? ["git add и git commit в одном вызове: гейт видит индекс до add, раздели вызовы"]
          : await commitGateIssues(await targetOf(event.sessionID, input.workdir), touched.get(event.sessionID) ?? new Set())
        const pathspecs = commitPathspecs(command)
        if (pathspecs.length) issues.push(`git commit с pathspec (${pathspecs.join(", ")}) стейджит файлы мимо журнала сессии; добавьте файлы через git add и коммитьте без путей`)
        if (isGitCommitAll(command)) issues.push("git commit -a стейджит всё и обходит границу сессии; добавьте файлы через git add")
        if (issues.length) throw new Error(`Коммит заблокирован предкоммитным гейтом: ${issues.join(". ")}. Исправьте и повторите проверку.`)
        return
      }
      // Built-in file-changing tools per docs (permissions.mdx: edit targets
      // are edit, write, patch). Custom or MCP write-like tools are not
      // journaled; boundary findings for them are honestly uncovered.
      if (event.tool === "edit" || event.tool === "write" || event.tool === "patch") {
        if (typeof input.path !== "string" || !input.path) return
        journal(event.sessionID).add(fileKey(await targetOf(event.sessionID), input.path))
      }
    })

    await context.tool.hook("execute.after", async (event) => {
      if (event.tool !== "shell") return
      const snapshot = preAdd.get(event.id)
      preAdd.delete(event.id)
      if (snapshot === undefined || event.status !== "completed") return
      const input = (event.input ?? {}) as { command?: string; workdir?: string }
      const command = typeof input.command === "string" ? input.command : ""
      if (!isGitAddCommand(command)) return
      const staged = await stagedFiles(await targetOf(event.sessionID, input.workdir))
      if (!staged) return
      const set = journal(event.sessionID)
      for (const f of journalDiff(snapshot, staged.files)) set.add(fileKey(staged.toplevel, f))
    })
    await context.rpc.register(LessonsRpc, {
      async list() {
        return readCandidates()
      },
      async titles() {
        return Array.from(latestTitles, ([sessionID, title]) => ({ sessionID, title }))
      },
      async apply() {
        if (applying) throw new Error("apply is already in progress")
        applying = true
        let sessionID: string | undefined
        try {
          const session = await context.session.create({ title: SESSION_TITLE })
          sessionID = session.id
          if (!sessionID) throw new Error("session id is missing in the response")
          await context.session.prompt({
            sessionID,
            text: APPLY_PROMPT,
            skills: [{ id: "rules-candidates" }],
          })
          return { sessionID }
        } catch (error) {
          if (sessionID) {
            try {
              // The v2.5.0 client exposes session.remove, not session.delete.
              await context.session.remove({ sessionID })
            } catch {
              // Keep the original error; a stale session is less harmful than hiding it.
            }
          }
          throw error
        } finally {
          applying = false
        }
      },
    })
  },
})
