import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { join, resolve } from "node:path"

// Pre-commit gate for agent shell calls. Registered from index.ts via
// ctx.tool.hook("execute.before"); it never mutates the command, only fails
// the call with a human-readable list of findings.

const SEGMENTS = /&&|\|\||[;\n\r]|(?<!\|)\|(?!\|)/
const GIT_TOKEN = /^(?:.*[\\/])?git(?:\.exe)?$/i
// Global git flags that consume the next token as their value.
const VALUE_FLAGS = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--super-prefix"])

/** Subcommands of every `git` invocation in a (possibly compound) command line. */
export function gitSubcommands(command: string): string[] {
  const verbs: string[] = []
  for (const raw of command.split(SEGMENTS)) {
    const tokens = raw.trim().split(/\s+/).filter(Boolean)
    const at = tokens.findIndex((t) => GIT_TOKEN.test(t))
    if (at === -1) continue
    let i = at + 1
    while (i < tokens.length && tokens[i].startsWith("-")) {
      i += VALUE_FLAGS.has(tokens[i]) ? 2 : 1
    }
    if (i < tokens.length) verbs.push(tokens[i])
  }
  return verbs
}

export function isGitCommitCommand(command: string): boolean {
  return gitSubcommands(command).includes("commit")
}

export function isGitAddCommand(command: string): boolean {
  return gitSubcommands(command).includes("add")
}

/** `git commit -a` stages everything itself and bypasses the index journal.
 * Detects `-a`/`--all` in any position after the commit verb, including the
 * packed short cluster `-am`. */
export function isGitCommitAll(command: string): boolean {
  for (const raw of command.split(SEGMENTS)) {
    const tokens = raw.trim().split(/\s+/).filter(Boolean)
    const at = tokens.findIndex((t) => GIT_TOKEN.test(t))
    if (at === -1) continue
    let i = at + 1
    while (i < tokens.length && tokens[i].startsWith("-")) {
      i += VALUE_FLAGS.has(tokens[i]) ? 2 : 1
    }
    if (tokens[i] !== "commit") continue
    for (let j = i + 1; j < tokens.length; j++) {
      const t = tokens[j]
      if (t === "--all" || t.startsWith("--all=")) return true
      if (/^-[A-Za-z]*a[A-Za-z]*$/.test(t)) return true
    }
  }
  return false
}

/** True when the same command stages (`git add`) before committing, so the
 * pre-commit index is stale: boundary and eol checks cannot see what add
 * stages mid-call. Such chains must be split into separate calls. */
export function stagesThenCommits(command: string): boolean {
  // Any commit that follows any add in the same call blocks: the index state
  // at commit time is invisible to the gate, even if a commit ran before add.
  let sawAdd = false
  for (const verb of gitSubcommands(command)) {
    if (verb === "add") sawAdd = true
    else if (verb === "commit" && sawAdd) return true
  }
  return false
}

/** Files newly staged by this session's add. Without a pre-call snapshot
 * (`before === null`) nothing is attributed: the add may have staged foreign
 * work, and guessing would defeat the boundary check. */
export function journalDiff(before: readonly string[] | null, after: readonly string[]): string[] {
  if (before === null) return []
  const seen = new Set(before)
  return after.filter((f) => !seen.has(f))
}

/** Case- and slash-insensitive key, Windows paths are case-insensitive. */
export function fileKey(dir: string, path: string): string {
  return resolve(dir, path).replaceAll("\\", "/").toLowerCase()
}

const XML_META = /\.(xml|xsd|xslt?|csproj|fsproj|vbproj|projitems|props|targets|nuspec|config|manifest|metaproj)$/i

export function isXmlOrMetadata(path: string): boolean {
  const name = path.replaceAll("\\", "/").split("/").pop() ?? path
  return XML_META.test(name) || /metadata/i.test(name)
}

export interface EolEntry {
  index: string
  worktree: string
  attr: string
  path: string
}

/** One line of `git ls-files --eol`, e.g. `i/lf w/crlf attr/text eol=lf\tapp.xaml`. */
export function parseEolLine(line: string): EolEntry | undefined {
  const m = /^(i\/\S+)\s+(w\/\S+)\s+(attr\/.*)\t(.*)$/.exec(line)
  if (!m) return undefined
  return { index: m[1], worktree: m[2], attr: m[3].slice("attr/".length).trim(), path: m[4] }
}

interface RunResult {
  code: number | null
  stdout: string
  stderr: string
}

/** Run a command; on spawn failure or timeout resolve with code null so callers can pass instead of blocking. */
export function run(cmd: string, args: string[], cwd: string, timeoutMs: number): Promise<RunResult> {
  return new Promise((done) => {
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(cmd, args, { cwd, windowsHide: true })
    } catch {
      return done({ code: null, stdout: "", stderr: "spawn failed" })
    }
    let stdout = ""
    let stderr = ""
    let settled = false
    const finish = (value: RunResult) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      done(value)
    }
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL")
      } catch {}
      finish({ code: null, stdout, stderr: stderr + "\ntimeout" })
    }, timeoutMs)
    child.stdout?.on("data", (d) => (stdout += String(d)))
    child.stderr?.on("data", (d) => (stderr += String(d)))
    child.on("error", () => finish({ code: null, stdout, stderr }))
    child.on("close", (code) => finish({ code, stdout, stderr }))
  })
}

/** Repository root for a directory; undefined when it is not a git repo. */
export async function gitToplevel(dir: string): Promise<string | undefined> {
  const r = await run("git", ["rev-parse", "--show-toplevel"], dir, 10000)
  if (r.code !== 0) return undefined
  const top = r.stdout.trim()
  return top || undefined
}

/** File names currently staged, relative to the repository root. */
export async function stagedFiles(dir: string): Promise<{ toplevel: string; files: string[] } | undefined> {
  const toplevel = await gitToplevel(dir)
  if (!toplevel) return undefined
  const r = await run("git", ["diff", "--cached", "--name-only"], toplevel, 10000)
  if (r.code !== 0) return undefined
  return { toplevel, files: r.stdout.split(/\r?\n/).filter(Boolean) }
}

export interface GateOptions {
  /** Milliseconds for git plumbing calls. */
  gitTimeoutMs?: number
  /** Milliseconds for the project review script. */
  scriptTimeoutMs?: number
}

/**
 * Findings that must be fixed before the commit runs. Empty array means the
 * commit may proceed. Technical failures (no repo, spawn error, timeout) are
 * reported as pass, never as a block.
 */
export async function commitGateIssues(dir: string, touched: ReadonlySet<string>, opts: GateOptions = {}): Promise<string[]> {
  const gitTimeoutMs = opts.gitTimeoutMs ?? 10000
  const staged = await stagedFiles(dir)
  if (!staged || staged.files.length === 0) return []
  const { toplevel, files } = staged
  const issues: string[] = []

  // 1. EOL hygiene for generated XML/metadata (rules/report-checks.md).
  const xmlFiles = files.filter(isXmlOrMetadata)
  if (xmlFiles.length) {
    const r = await run("git", ["ls-files", "--eol"], toplevel, gitTimeoutMs)
    if (r.code === 0) {
      const entries = new Map<string, EolEntry>()
      for (const line of r.stdout.split(/\r?\n/)) {
        const e = parseEolLine(line)
        if (e) entries.set(e.path.replaceAll("\\", "/"), e)
      }
      for (const f of xmlFiles) {
        const e = entries.get(f.replaceAll("\\", "/"))
        if (!e) continue
        if (e.index === "i/crlf") issues.push(`${f}: в индексе с CRLF, нужен LF`)
        else if (!/eol=lf/.test(e.attr) && e.worktree === "w/crlf")
          issues.push(`${f}: CRLF в рабочем дереве и нет eol=lf в .gitattributes`)
      }
    }
  }

  // 2. Index boundaries: only files this session edited or added may be staged.
  if (touched.size > 0) {
    const foreign = files.filter((f) => !touched.has(fileKey(toplevel, f)))
    if (foreign.length) issues.push(`в индексе файлы вне правок и git add этой сессии: ${foreign.join(", ")}`)
  }

  // 3. Project review script, only when it exists (lazytv-style gate).
  const script = join(toplevel, "tools", "check-review-input.ps1")
  if (existsSync(script)) {
    const r = await run("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script], toplevel, opts.scriptTimeoutMs ?? 120000)
    if (r.code === null) {
      // Technical failure: do not block, the agent reports it honestly.
    } else if (r.code !== 0) {
      const tail = (r.stdout + "\n" + r.stderr).trim().split(/\r?\n/).filter(Boolean).slice(-5).join(" / ")
      issues.push(`tools/check-review-input.ps1 завершился с кодом ${r.code}: ${tail}`)
    }
  }

  return issues
}
