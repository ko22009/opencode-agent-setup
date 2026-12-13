import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadManifest, syncTarget } from "./sync.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONFIG_DIR = path.join(REPO_ROOT, "config");

test("manifest covers every skill in config/skills without overlap", () => {
  const m = loadManifest();
  const actualSkills = fs
    .readdirSync(path.join(CONFIG_DIR, "skills"), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  const ocSkills = m.opencode_only
    .filter((p) => p.startsWith("skills/"))
    .map((p) => p.slice("skills/".length));
  const combined = [...m.portable.skills, ...ocSkills].sort();
  assert.deepEqual(combined, actualSkills);
  const overlap = m.portable.skills.filter((s) => ocSkills.includes(s));
  assert.deepEqual(overlap, []);
});

test("syncTarget exports claude, codex, and cursor cleanly without OpenCode-only files", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "harness-adapter-test-"));
  try {
    // Claude Code
    const claudeDir = path.join(tmp, "claude");
    const claudeRes = syncTarget({ target: "claude", dest: claudeDir });
    assert.ok(claudeRes.count > 10);
    assert.ok(fs.existsSync(path.join(claudeDir, "CLAUDE.md")));
    assert.ok(fs.existsSync(path.join(claudeDir, "skills", "arch-discovery", "SKILL.md")));
    assert.ok(fs.existsSync(path.join(claudeDir, "skills", "frontend-ui", "SKILL.md")));
    assert.ok(fs.existsSync(path.join(claudeDir, "skills", "backend-reliable", "SKILL.md")));
    assert.ok(fs.existsSync(path.join(claudeDir, "skills", "copy-editing", "SKILL.md")));
    assert.ok(fs.existsSync(path.join(claudeDir, "skills", "web-seo-perf", "SKILL.md")));
    assert.equal(fs.existsSync(path.join(claudeDir, "opencode.json")), false);
    assert.equal(fs.existsSync(path.join(claudeDir, "skills", "opencode-plugin-dev")), false);

    // Codex
    const codexDir = path.join(tmp, "codex");
    syncTarget({ target: "codex", dest: codexDir });
    assert.ok(fs.existsSync(path.join(codexDir, "AGENTS.md")));
    assert.ok(fs.existsSync(path.join(codexDir, "rules", "review-checks.md")));
    assert.equal(fs.existsSync(path.join(codexDir, "rules", "opencode-config.md")), false);

    // Cursor
    const cursorDir = path.join(tmp, "cursor");
    syncTarget({ target: "cursor", dest: cursorDir });
    const mdc = fs.readFileSync(path.join(cursorDir, "rules", "core.mdc"), "utf8");
    assert.match(mdc, /^---\nalwaysApply: true|^---\ndescription:.*\nalwaysApply: true/s);
    assert.ok(fs.existsSync(path.join(cursorDir, "skills", "frontend-ui", "SKILL.md")));

    // Dry-run does not create directory
    const dryDir = path.join(tmp, "dry");
    const dryRes = syncTarget({ target: "codex", dest: dryDir, dryRun: true });
    assert.ok(dryRes.count > 10);
    assert.equal(fs.existsSync(dryDir), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
