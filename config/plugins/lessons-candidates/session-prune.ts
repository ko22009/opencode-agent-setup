import { readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

export const SESSION_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000
export const PRUNE_HOUR = 22

export interface PrunableSession {
  readonly id: string
  readonly parentID?: string | null
  readonly time?: {
    readonly created?: unknown
    readonly updated?: unknown
    readonly busy?: unknown
    readonly idle?: unknown
  }
}

export interface SessionPruneClient {
  list(input?: {
    readonly limit?: number
    readonly parentID?: string | null
    readonly archived?: boolean
    readonly cursor?: string
  }): Promise<{
    readonly data: readonly PrunableSession[]
    readonly cursor?: { readonly next?: string }
  }>
  remove(input: { readonly sessionID: string }): Promise<unknown>
}

export function toEpochMs(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : undefined
  if (typeof value === "string") {
    const ms = Date.parse(value)
    return Number.isFinite(ms) ? ms : undefined
  }
  if (typeof value === "object" && value !== null && "epochMillis" in value) {
    const ms = (value as { epochMillis: unknown }).epochMillis
    return typeof ms === "number" && Number.isFinite(ms) ? ms : undefined
  }
  return undefined
}

export function isSessionBusy(time?: PrunableSession["time"]): boolean {
  const busy = toEpochMs(time?.busy)
  if (busy === undefined) return false
  const idle = toEpochMs(time?.idle)
  return idle === undefined || busy > idle
}

export function shouldPruneSession(session: PrunableSession, cutoffMs: number): boolean {
  if (session.parentID) return false
  if (isSessionBusy(session.time)) return false
  const updated = toEpochMs(session.time?.updated) ?? toEpochMs(session.time?.created)
  if (updated === undefined) return false
  return updated < cutoffMs
}

export function localDateKey(now: Date): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, "0")
  const d = String(now.getDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

export function msUntilNextHour(now: Date, hour = PRUNE_HOUR): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, 0, 0, 0)
  if (next.getTime() <= now.getTime()) next.setDate(next.getDate() + 1)
  return next.getTime() - now.getTime()
}

export function readLastPruneDate(stampPath: string): string | undefined {
  try {
    const v = readFileSync(stampPath, "utf8").trim()
    return v || undefined
  } catch {
    return undefined
  }
}

export function writeLastPruneDate(stampPath: string, dateKey: string): void {
  try {
    writeFileSync(stampPath, `${dateKey}\n`, "utf8")
  } catch {
    // Non-fatal: the next startup may run another idempotent sweep.
  }
}

/** Delete root sessions (both active and archived) older than `maxAgeMs`.
 * Removing a root session cascades to its child subagent sessions; active
 * roots keep their children even if a child is older. */
export async function pruneOldSessions(
  client: SessionPruneClient,
  opts: { nowMs?: number; maxAgeMs?: number } = {},
): Promise<number> {
  const nowMs = opts.nowMs ?? Date.now()
  const cutoffMs = nowMs - (opts.maxAgeMs ?? SESSION_MAX_AGE_MS)
  const seen = new Set<string>()
  const toRemove: string[] = []

  for (const archived of [false, true]) {
    let cursor: string | undefined
    for (let page = 0; page < 100; page += 1) {
      const res = await client.list({ limit: 100, parentID: null, archived, cursor })
      for (const s of res.data) {
        if (seen.has(s.id)) continue
        seen.add(s.id)
        if (shouldPruneSession(s, cutoffMs)) toRemove.push(s.id)
      }
      const next = res.cursor?.next
      if (!next || next === cursor || res.data.length === 0) break
      cursor = next
    }
  }

  let removed = 0
  for (const sessionID of toRemove) {
    try {
      await client.remove({ sessionID })
      removed += 1
    } catch {
      // Skip busy or already-removed sessions without aborting the sweep.
    }
  }
  return removed
}

/** Schedule a daily evening sweep (default 22:00 local time) plus a delayed
 * catch-up run on startup if OpenCode starts after 22:00 and today's sweep
 * has not happened yet. */
export function startDailySessionPruner(
  client: SessionPruneClient,
  opts: {
    pruneHour?: number
    maxAgeMs?: number
    startupDelayMs?: number
    stampPath?: string
  } = {},
): void {
  const pruneHour = opts.pruneHour ?? PRUNE_HOUR
  const maxAgeMs = opts.maxAgeMs ?? SESSION_MAX_AGE_MS
  const startupDelayMs = opts.startupDelayMs ?? 30_000
  const stampPath = opts.stampPath ?? join(tmpdir(), "opencode-session-prune.date")
  let running = false

  const runOnce = async () => {
    if (running) return
    running = true
    try {
      await pruneOldSessions(client, { maxAgeMs })
      writeLastPruneDate(stampPath, localDateKey(new Date()))
    } catch {
      // Never crash the plugin server on transient API errors.
    } finally {
      running = false
    }
  }

  const scheduleNext = () => {
    const delay = Math.max(1000, msUntilNextHour(new Date(), pruneHour))
    const timer = setTimeout(async () => {
      await runOnce()
      scheduleNext()
    }, delay)
    timer.unref?.()
  }

  const now = new Date()
  if (now.getHours() >= pruneHour && readLastPruneDate(stampPath) !== localDateKey(now)) {
    const boot = setTimeout(() => void runOnce(), startupDelayMs)
    boot.unref?.()
  }
  scheduleNext()
}
