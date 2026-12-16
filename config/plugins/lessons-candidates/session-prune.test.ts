import { test } from "node:test"
import assert from "node:assert/strict"
import {
  isSessionBusy,
  localDateKey,
  msUntilNextHour,
  pruneOldSessions,
  SESSION_MAX_AGE_MS,
  shouldPruneSession,
  toEpochMs,
  type PrunableSession,
  type SessionPruneClient,
} from "./session-prune.ts"

test("toEpochMs handles numbers, Dates, ISO strings and DateTime objects", () => {
  assert.equal(toEpochMs(1700000000000), 1700000000000)
  assert.equal(toEpochMs(new Date("2026-12-16T00:00:00Z")), Date.parse("2026-12-16T00:00:00Z"))
  assert.equal(toEpochMs("2026-12-16T00:00:00Z"), Date.parse("2026-12-16T00:00:00Z"))
  assert.equal(toEpochMs({ epochMillis: 1700000000123 }), 1700000000123)
  assert.equal(toEpochMs(undefined), undefined)
  assert.equal(toEpochMs("not-a-date"), undefined)
})

test("isSessionBusy detects running sessions without blocking idle ones", () => {
  assert.equal(isSessionBusy({ busy: 200, idle: 100 }), true)
  assert.equal(isSessionBusy({ busy: 200 }), true)
  assert.equal(isSessionBusy({ busy: 100, idle: 200 }), false)
  assert.equal(isSessionBusy({}), false)
})

test("shouldPruneSession selects only idle root sessions older than cutoff", () => {
  const now = 10_000_000_000
  const cutoff = now - SESSION_MAX_AGE_MS
  assert.equal(shouldPruneSession({ id: "old", time: { updated: cutoff - 1 } }, cutoff), true)
  assert.equal(shouldPruneSession({ id: "fresh", time: { updated: cutoff + 1 } }, cutoff), false)
  assert.equal(shouldPruneSession({ id: "child", parentID: "root", time: { updated: cutoff - 10 } }, cutoff), false)
  assert.equal(shouldPruneSession({ id: "busy", time: { updated: cutoff - 10, busy: cutoff - 5 } }, cutoff), false)
})

test("msUntilNextHour schedules 22:00 today before 22:00 and tomorrow after", () => {
  const before = new Date(2026, 11, 16, 21, 30, 0, 0)
  assert.equal(msUntilNextHour(before, 22), 30 * 60 * 1000)
  const after = new Date(2026, 11, 16, 23, 0, 0, 0)
  assert.equal(msUntilNextHour(after, 22), 23 * 60 * 60 * 1000)
  assert.equal(localDateKey(after), "2026-12-16")
})

test("pruneOldSessions removes old active and archived roots with pagination", async () => {
  const now = 10_000_000_000
  const old = now - SESSION_MAX_AGE_MS - 1000
  const fresh = now - 1000
  const active: PrunableSession[] = [
    { id: "a-old", time: { updated: old } },
    { id: "a-fresh", time: { updated: fresh } },
    { id: "a-busy", time: { updated: old, busy: old + 1 } },
  ]
  const archived: PrunableSession[] = [
    { id: "arch-old-1", time: { updated: old } },
    { id: "arch-old-2", time: { updated: old } },
  ]
  const removed: string[] = []
  const client: SessionPruneClient = {
    async list(input) {
      if (!input?.archived) return { data: active }
      if (!input.cursor) return { data: [archived[0]], cursor: { next: "p2" } }
      return { data: [archived[1]] }
    },
    async remove({ sessionID }) {
      removed.push(sessionID)
    },
  }

  const count = await pruneOldSessions(client, { nowMs: now })
  assert.equal(count, 3)
  assert.deepEqual(removed, ["a-old", "arch-old-1", "arch-old-2"])
})
