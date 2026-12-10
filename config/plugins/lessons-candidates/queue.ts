import { readFileSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { parseCandidates, type Candidate } from "./parser.ts"

export const RULES_FILE = (() => {
  const base = process.env.XDG_CONFIG_HOME
    ? join(process.env.XDG_CONFIG_HOME, "opencode")
    : join(homedir(), ".config", "opencode")
  return join(base, "rules", "lessons.candidates.md")
})()

export function readCandidates(): Candidate[] {
  try {
    if (!statSync(RULES_FILE).isFile()) return []
    return parseCandidates(readFileSync(RULES_FILE, "utf8"))
  } catch {
    // Missing or unreadable queue means there is nothing to show.
    return []
  }
}
