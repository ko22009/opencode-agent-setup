import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  addPathspecs,
  commitGateIssues,
  commitPathspecs,
  currentBranch,
  fileKey,
  gitSubcommands,
  isGitAddCommand,
  isGitBranchForceDelete,
  isGitCommitAll,
  isGitCommitCommand,
  isXmlOrMetadata,
  journalDiff,
  masterBranchWarning,
  parseEolLine,
  run,
  stagesThenCommits,
  stagedFiles,
} from "./commit-gate.ts"

function tmpRepo(): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "gate-"))
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

async function git(dir: string, ...args: string[]) {
  const r = await run("git", args, dir, 20000)
  assert.equal(r.code, 0, `git ${args.join(" ")} failed: ${r.stderr}`)
  return r
}

async function initRepo(dir: string) {
  await git(dir, "init", "-q")
  // Pin line endings to the repository default so the user's core.autocrlf
  // cannot change what the gate sees in the index.
  await git(dir, "config", "core.autocrlf", "false")
}

test("detects git verbs in compound commands", () => {
  assert.ok(isGitCommitCommand("git commit -m 'x'"))
  assert.ok(isGitCommitCommand("git add a && git commit -m x"))
  assert.ok(isGitCommitCommand("cd repo; git -C sub commit -m x"))
  assert.ok(isGitAddCommand("git add -A"))
  assert.ok(gitSubcommands("git -c user.name=x commit --amend").includes("commit"))
  assert.ok(!isGitCommitCommand("git commit-tree HEAD"))
  assert.ok(!isGitCommitCommand("git log --oneline -5"))
  assert.ok(!isGitCommitCommand("echo done"))
  assert.ok(!isGitAddCommand("rg add file"))
})

test("detects commit -a in any position including packed flags", () => {
  assert.ok(isGitCommitAll("git commit -a -m x"))
  assert.ok(isGitCommitAll("git commit --all --message x"))
  assert.ok(isGitCommitAll("git commit -am x"))
  assert.ok(isGitCommitAll("git commit -m x -a"))
  assert.ok(isGitCommitAll("git commit -m x --amend -a"))
  assert.ok(!isGitCommitAll("git commit -m x"))
  assert.ok(!isGitCommitAll("git commit --amend -m x"))
  assert.ok(!isGitCommitAll("git log --oneline --all"))
})

test("blocks force branch deletion (-D / -d -f) while allowing safe -d", () => {
  assert.ok(isGitBranchForceDelete("git branch -D feat"))
  assert.ok(isGitBranchForceDelete("git branch -d -f feat"))
  assert.ok(isGitBranchForceDelete("git branch -f -d feat"))
  assert.ok(isGitBranchForceDelete("git branch --delete --force feat"))
  assert.ok(isGitBranchForceDelete("git branch -df feat"))
  assert.ok(isGitBranchForceDelete("git -C sub branch -D feat"))
  assert.ok(isGitBranchForceDelete('cmd /c "git branch -D feat"'))
  assert.ok(isGitBranchForceDelete("git branch -d a && git branch -D b"))
  assert.ok(!isGitBranchForceDelete("git branch -d feat"))
  assert.ok(!isGitBranchForceDelete("git branch --delete feat"))
  assert.ok(!isGitBranchForceDelete("git branch --merged main"))
  assert.ok(!isGitBranchForceDelete("git branch -d -- -D"))
  assert.ok(!isGitBranchForceDelete('git commit -m "remove -D flag"'))
})

test("classifies XML and metadata paths", () => {
  assert.ok(isXmlOrMetadata("app/src/main/AndroidManifest.xml"))
  assert.ok(isXmlOrMetadata("proj/LazyTV.csproj"))
  assert.ok(isXmlOrMetadata("docs/METADATA.json"))
  assert.ok(!isXmlOrMetadata("src/main.kt"))
})

test("parses ls-files --eol lines", () => {
  const e = parseEolLine("i/crlf\tw/crlf\tattr/\t\ta.xaml")
  assert.equal(e?.path, "a.xaml")
  const f = parseEolLine("i/lf    w/lf    attr/text eol=lf\tb.xml")
  assert.equal(f?.index, "i/lf")
  assert.match(f?.attr ?? "", /eol=lf/)
  assert.equal(parseEolLine("i/none"), undefined)
})

test("fileKey normalizes slashes and case", () => {
  assert.equal(fileKey("C:/Repo", "src\\A.xml"), fileKey("C:/Repo", "src/A.XML").toLowerCase())
})

test("gate passes outside a git repository", async () => {
  const { dir, cleanup } = tmpRepo()
  try {
    assert.deepEqual(await commitGateIssues(dir, new Set()), [])
  } finally {
    cleanup()
  }
})

test("gate blocks staged CRLF XML without eol=lf attribute", async () => {
  const { dir, cleanup } = tmpRepo()
  try {
    await initRepo(dir)
    writeFileSync(join(dir, "a.xml"), "<x>\r\n  <y/>\r\n</x>\r\n")
    await git(dir, "add", "a.xml")
    const issues = await commitGateIssues(dir, new Set([fileKey(dir, "a.xml")]))
    assert.ok(issues.some((i) => i.includes("a.xml") && /CRLF/.test(i)), JSON.stringify(issues))
  } finally {
    cleanup()
  }
})

test("gate is silent for LF file with eol=lf attribute", async () => {
  const { dir, cleanup } = tmpRepo()
  try {
    await initRepo(dir)
    writeFileSync(join(dir, ".gitattributes"), "*.xml text eol=lf\n")
    writeFileSync(join(dir, "a.xml"), "<x>\n  <y/>\n</x>\n")
    await git(dir, "add", ".gitattributes", "a.xml")
    const issues = await commitGateIssues(dir, new Set([fileKey(dir, "a.xml"), fileKey(dir, ".gitattributes")]))
    assert.deepEqual(issues, [])
  } finally {
    cleanup()
  }
})

test("gate blocks foreign staged files and allows journal-covered ones", async () => {
  const { dir, cleanup } = tmpRepo()
  try {
    await initRepo(dir)
    writeFileSync(join(dir, "mine.txt"), "1\n")
    writeFileSync(join(dir, "foreign.txt"), "2\n")
    await git(dir, "add", "mine.txt", "foreign.txt")
    const issues = await commitGateIssues(dir, new Set([fileKey(dir, "mine.txt")]))
    assert.ok(issues.some((i) => i.includes("foreign.txt") && i.includes("вне правок")), JSON.stringify(issues))
    assert.ok(!issues.some((i) => i.includes("mine.txt")))
    // An empty journal is not a pass: the session staged nothing, so every
    // staged file is foreign and the commit is blocked.
    assert.ok(
      (await commitGateIssues(dir, new Set())).some((i) => i.includes("вне правок")),
      "empty journal must block staged files",
    )
  } finally {
    cleanup()
  }
})

test("detects commit pathspecs that bypass the index journal", () => {
  assert.deepEqual(commitPathspecs("git commit -m x file.txt"), ["file.txt"])
  assert.deepEqual(commitPathspecs("git commit -m x -- file1 file2"), ["file1", "file2"])
  // Packed -a is blocked by isGitCommitAll anyway; the walk stays conservative.
  assert.deepEqual(commitPathspecs("git commit -am x"), ["x"])
})

test("quoted messages, redirects and flag values are not pathspecs", () => {
  assert.deepEqual(commitPathspecs('git commit -m "fix two words"'), [])
  assert.deepEqual(commitPathspecs("git commit -m 'a | b' -m body"), [])
  assert.deepEqual(commitPathspecs("git commit -m x > build.log"), [])
  assert.deepEqual(commitPathspecs("git commit --trailer 'Sign: x' -m y"), [])
  assert.deepEqual(commitPathspecs("git commit --amend --no-edit"), [])
  assert.deepEqual(commitPathspecs("git commit"), [])
  assert.deepEqual(commitPathspecs("git -C sub commit -m x"), [])
  assert.deepEqual(commitPathspecs("git log --oneline -5"), [])
})

test("sees git commands inside shell wrappers", () => {
  assert.ok(isGitCommitCommand('cmd /c "git commit -m x"'))
  assert.ok(isGitCommitCommand("powershell -Command 'git commit -m x'"))
  assert.ok(isGitCommitCommand('cmd /c "git add x && git commit -m y"'))
  assert.ok(isGitCommitAll('cmd /c "git commit -am x"'))
  assert.deepEqual(commitPathspecs('cmd /c "git commit -m x file.txt"'), ["file.txt"])
  // A quoted message inside a wrapper must not turn into pathspecs.
  assert.deepEqual(commitPathspecs('git commit -m "fix two words"'), [])
})

test("detects add-before-commit chains in one command", () => {
  assert.ok(stagesThenCommits("git checkout -b feat && git add x && git commit -m m"))
  assert.ok(stagesThenCommits("git add x && git commit -m m"))
  assert.ok(stagesThenCommits("git add -A; git commit -a"))
  // A commit after the first add in the same call must block even when an
  // earlier commit precedes the add (commit; add; commit --amend).
  assert.ok(stagesThenCommits("git commit -m x; git add y; git commit --amend --no-edit"))
  assert.ok(!stagesThenCommits("git commit -m m && git add x"))
  assert.ok(!stagesThenCommits("git add x"))
  assert.ok(!stagesThenCommits("git commit -m m"))
})

test("warns about master only in projects with mandatory feature branches", async () => {
  const { dir, cleanup } = tmpRepo()
  try {
    await initRepo(dir)
    await git(dir, "symbolic-ref", "HEAD", "refs/heads/master")
    assert.equal(await currentBranch(dir), "master")
    const toplevel = (await git(dir, "rev-parse", "--show-toplevel")).stdout.trim().replaceAll("\\", "/").toLowerCase()
    const projects = new Set([toplevel])
    assert.equal(await masterBranchWarning(dir, projects), "сейчас ветка master, коммит уйдёт в master")
    assert.equal(await masterBranchWarning(dir, new Set()), undefined)
    await git(dir, "symbolic-ref", "HEAD", "refs/heads/feature")
    assert.equal(await masterBranchWarning(dir, projects), undefined)
  } finally {
    cleanup()
  }
})

test("journal only grows by files newly staged by this session's add", () => {
  // Foreign work was already staged before the agent ran `git add mine.txt`.
  const before = ["foreign.txt", "shared.md"]
  const after = ["foreign.txt", "mine.txt", "shared.md"]
  assert.deepEqual(journalDiff(before, after), ["mine.txt"])
  // Without a pre-snapshot nothing may be attributed (an add may have staged everything).
  assert.deepEqual(journalDiff(null, after), [])
  assert.deepEqual(journalDiff([], ["new.xml"]), ["new.xml"])
})

test("gate still blocks foreign staged files when journal came from add diff", async () => {
  const { dir, cleanup } = tmpRepo()
  try {
    await initRepo(dir)
    // Foreign file staged before this session started.
    writeFileSync(join(dir, "foreign.txt"), "f\n")
    await git(dir, "add", "foreign.txt")
    const pre = (await stagedFiles(dir))!.files
    writeFileSync(join(dir, "mine.txt"), "m\n")
    await git(dir, "add", "mine.txt")
    const cur = await stagedFiles(dir)
    const journal = new Set(cur!.files.filter((f) => !pre.includes(f)).map((f) => fileKey(cur!.toplevel, f)))
    assert.deepEqual([...journal].length, 1, "journal must contain only the session's add")
    const issues = await commitGateIssues(dir, journal)
    assert.ok(issues.some((i) => i.includes("foreign.txt") && i.includes("вне правок")), JSON.stringify(issues))
  } finally {
    cleanup()
  }
})

test("extracts explicit non-wildcard pathspecs from git add", () => {
  assert.deepEqual(addPathspecs("git add docs/vpn-network.md"), ["docs/vpn-network.md"])
  assert.deepEqual(addPathspecs("git add -- docs/a.md docs/b.md"), ["docs/a.md", "docs/b.md"])
  assert.deepEqual(addPathspecs('git -C sub add -f "dir/my file.md"'), ["dir/my file.md"])
  assert.deepEqual(addPathspecs("git add -A"), [])
  assert.deepEqual(addPathspecs("git add ."), [])
  assert.deepEqual(addPathspecs("git add -u"), [])
  assert.deepEqual(addPathspecs("git add docs/*.md"), [])
  assert.deepEqual(addPathspecs("git add :(top)docs/a.md"), [])
  assert.deepEqual(addPathspecs("git add docs/a.md > out.log"), ["docs/a.md"])
})

test("gate runs project check-review-input.ps1 only when it exists", async () => {
  const { dir, cleanup } = tmpRepo()
  try {
    await initRepo(dir)
    writeFileSync(join(dir, "a.txt"), "a\n")
    await git(dir, "add", "a.txt")
    const touched = new Set([fileKey(dir, "a.txt")])
    assert.deepEqual(await commitGateIssues(dir, touched), [])
    mkdirSync(join(dir, "tools"))
    writeFileSync(join(dir, "tools", "check-review-input.ps1"), "Write-Output 'finding: device address in body'\nexit 1\n")
    const issues = await commitGateIssues(dir, touched, { scriptTimeoutMs: 60000 })
    assert.ok(issues.some((i) => i.includes("check-review-input.ps1") && i.includes("device address")), JSON.stringify(issues))
  } finally {
    cleanup()
  }
})
