import { readFileSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { parseCandidates, parseTasks, type Candidate, type Task } from "./parser.ts"

const RULES_DIR = (() => {
  const base = process.env.XDG_CONFIG_HOME
    ? join(process.env.XDG_CONFIG_HOME, "opencode")
    : join(homedir(), ".config", "opencode")
  return join(base, "rules")
})()

export const RULES_FILE = join(RULES_DIR, "lessons.candidates.md")

// Background tasks live in their own file so they never mix with lesson
// candidates nor count toward the lessons badge.
export const TASKS_FILE = join(RULES_DIR, "in-progress.md")

export function readCandidates(): Candidate[] {
  try {
    if (!statSync(RULES_FILE).isFile()) return []
    return parseCandidates(readFileSync(RULES_FILE, "utf8"))
  } catch {
    // Missing or unreadable queue means there is nothing to show.
    return []
  }
}

export function readTasks(): Task[] {
  try {
    if (!statSync(TASKS_FILE).isFile()) return []
    return parseTasks(readFileSync(TASKS_FILE, "utf8"))
  } catch {
    // Missing or unreadable task file means there is nothing to show.
    return []
  }
}
