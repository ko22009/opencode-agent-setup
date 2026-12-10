export type Candidate = {
  /** Raw heading text, kept for existing consumers such as the TUI list. */
  title: string
  /** Ready-to-show row: "global, 9 декабря: описание". */
  label: string
  /** Normalized project: "global" or the `- Проект:` value. */
  project: string
  /** Formatted date without year, for example "9 декабря", or null. */
  date: string | null
  /** Text after the dash in the heading. */
  description: string
}

export type Task = {
  /** Raw heading text, kept for the TUI list. */
  title: string
  /** Normalized project: "global" or the `- Проект:` value. */
  project: string
  /** Formatted date without year, for example "10.12", or null. */
  date: string | null
  /** Text after the dash in the heading. */
  description: string
  /** `- Статус:` value when present, otherwise null. */
  status: string | null
}

const MAX_TITLE = 160

const EXCLUDED_SECTION = /(обработано|архив|processed|формат|шаблон|template|example)/i

// Background task lists live in a separate file (in-progress.md), but the
// lessons queue may still carry a historical `## Задачи` section. Tasks are not
// lesson candidates, so a task section never feeds the candidate fallback.
const TASK_SECTION = /(^|\s)(задач\w*|tasks?\b|in-progress)/i

const STATUS_LINE = /^[-*+]\s*Статус\s*:\s*(.+?)\s*$/i

type Entry = {
  title: string
  project: string
}

function cleanTitle(value: string): string {
  return value
    .replace(/^[\s>*_`]+/, "")
    .replace(/[\s*_`]+$/, "")
    .replace(/\*\*|`/g, "")
    .replace(/\s+/g, " ")
    .slice(0, MAX_TITLE)
    .trim()
}

function isCandidateSection(name: string): boolean {
  if (EXCLUDED_SECTION.test(name)) return false
  // Match section names that start with the queue name, not a document title
  // such as "Очередь кандидатов уроков".
  return /^(необработанн\w*\s+)?кандидат/i.test(name) || /^candidates?\b/i.test(name)
}

function isExcludedSection(name: string): boolean {
  return EXCLUDED_SECTION.test(name)
}

function isTaskSection(name: string): boolean {
  return TASK_SECTION.test(name)
}

function parseHeading(line: string): { level: number; title: string } | undefined {
  const match = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
  if (!match) return undefined
  return { level: match[1].length, title: cleanTitle(match[2]) }
}

function parseBullet(line: string): string | undefined {
  const match = /^[-*+]\s+(.+?)\s*$/.exec(line)
  if (!match) return undefined
  return cleanTitle(match[1])
}

function parseProject(line: string): string | undefined {
  const match = /^[-*+]\s*Проект\s*:\s*(.+?)\s*$/i.exec(line)
  return match ? match[1].trim() : undefined
}

function normalizeProject(value: string): string {
  // Global agent rules are described in several ways; the owner wants "global".
  return /^(global|глобальн)/i.test(value) ? "global" : value
}

function formatDate(iso: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!match) return null
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12) return null
  return `${String(day).padStart(2, "0")}.${String(month).padStart(2, "0")}`
}

function isoOf(entry: Entry): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(entry.title)
  return match ? match[1] : null
}

// Newest first. ISO YYYY-MM-DD sorts lexicographically; entries without a date
// keep their relative order at the end.
function compareByIso(a: Entry, b: Entry): number {
  const ai = isoOf(a)
  const bi = isoOf(b)
  if (ai && bi) return ai < bi ? 1 : ai > bi ? -1 : 0
  if (ai) return -1
  if (bi) return 1
  return 0
}

function toCandidate(entry: Entry): Candidate {
  const heading = /^(\d{4}-\d{2}-\d{2})\s*[—–-]\s*(.+)$/.exec(entry.title)
  const date = heading ? formatDate(heading[1]) : null
  const description = heading ? heading[2].trim() : entry.title
  const label = date ? `${date}: ${description}` : description
  return { title: entry.title, label, project: entry.project, date, description }
}

/**
 * Parses the unprocessed lessons queue. The file is human-edited Markdown, so
 * this intentionally tolerates missing sections and falls back to headings
 * outside processed/template sections instead of throwing.
 */
export function parseCandidates(markdown: string): Candidate[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n")

  let currentSection = ""
  let inCandidates = false
  let sawCandidateSection = false
  let currentEntry: Entry | undefined
  const sectionHeadings: Entry[] = []
  const fallbackHeadings: Entry[] = []
  const bullets: Entry[] = []

  for (const line of lines) {
    const heading = parseHeading(line)
    if (heading) {
      currentEntry = undefined
      if (heading.level <= 2) {
        currentSection = heading.title
        inCandidates = isCandidateSection(heading.title)
        if (inCandidates) sawCandidateSection = true
      } else if (heading.level === 3 && !/YYYY-MM-DD/.test(heading.title)) {
        const entry: Entry = { title: heading.title, project: "global" }
        currentEntry = entry
        if (inCandidates) sectionHeadings.push(entry)
        else if (!isExcludedSection(currentSection) && !isTaskSection(currentSection)) fallbackHeadings.push(entry)
      }
      continue
    }
    if (!inCandidates) continue
    const project = parseProject(line)
    if (project && currentEntry) {
      currentEntry.project = normalizeProject(project)
      continue
    }
    const bullet = parseBullet(line)
    if (bullet && !/YYYY-MM-DD/.test(bullet)) {
      const entry: Entry = { title: bullet, project: "global" }
      bullets.push(entry)
      currentEntry = entry
    }
  }

  // Prefer the explicit candidates section. Fall back to headings outside
  // processed/template sections, then to a flat bullet list.
  const chosen = sawCandidateSection
    ? sectionHeadings.length > 0
      ? sectionHeadings
      : bullets
    : fallbackHeadings.length > 0
      ? fallbackHeadings
      : bullets
  // Newest first. ISO YYYY-MM-DD sorts lexicographically; entries without a
  // date keep their relative order at the end.
  const ordered = [...chosen].sort(compareByIso)
  const seen = new Set<string>()
  const result: Candidate[] = []
  for (const entry of ordered) {
    if (!entry.title || seen.has(entry.title)) continue
    seen.add(entry.title)
    result.push(toCandidate(entry))
  }
  return result
}

type TaskEntry = Entry & { status: string | null }

/**
 * Parses the background task list (`in-progress.md`). Tasks live in their own
 * file and are never lesson candidates, so they must not touch the lessons
 * count. A level-3 heading outside a template section is one task; a
 * `- Статус:` line and `- Проект:` line attach to it.
 */
export function parseTasks(markdown: string): Task[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n")

  let currentSection = ""
  let current: TaskEntry | undefined
  const collected: TaskEntry[] = []

  for (const line of lines) {
    const heading = parseHeading(line)
    if (heading) {
      current = undefined
      if (heading.level <= 2) {
        currentSection = heading.title
      } else if (heading.level === 3 && !/YYYY-MM-DD/.test(heading.title) && !isExcludedSection(currentSection)) {
        const entry: TaskEntry = { title: heading.title, project: "global", status: null }
        current = entry
        collected.push(entry)
      }
      continue
    }
    if (!current) continue
    const project = parseProject(line)
    if (project) {
      current.project = normalizeProject(project)
      continue
    }
    const status = STATUS_LINE.exec(line)
    if (status) current.status = cleanTitle(status[1])
  }

  const ordered = [...collected].sort(compareByIso)
  const seen = new Set<string>()
  const result: Task[] = []
  for (const entry of ordered) {
    if (!entry.title || seen.has(entry.title)) continue
    seen.add(entry.title)
    const candidate = toCandidate(entry)
    result.push({
      title: candidate.title,
      project: candidate.project,
      date: candidate.date,
      description: candidate.description,
      status: entry.status,
    })
  }
  return result
}
