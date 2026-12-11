#!/usr/bin/env node
// Portable harness adapter: exports the harness-agnostic core (AGENTS.md,
// portable rules, and Agent Skills) from config/ into Claude Code, Codex,
// or Cursor directory layouts without touching OpenCode-only files.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const CONFIG_DIR = path.join(REPO_ROOT, "config");
const MANIFEST_PATH = path.join(__dirname, "manifest.json");

export const TARGETS = {
  claude: {
    defaultDest: () => path.join(os.homedir(), ".claude"),
    coreFile: "CLAUDE.md",
    rulesDir: "rules",
    skillsDir: "skills",
    formatCore: (text) => text,
  },
  codex: {
    defaultDest: () => path.join(os.homedir(), ".codex"),
    coreFile: "AGENTS.md",
    rulesDir: "rules",
    skillsDir: "skills",
    formatCore: (text) => text,
  },
  cursor: {
    defaultDest: () => path.join(process.cwd(), ".cursor"),
    coreFile: path.join("rules", "core.mdc"),
    rulesDir: "rules",
    skillsDir: "skills",
    formatCore: (text) =>
      [
        "---",
        "description: Core engineering harness rules (synced from opencode-agent-setup)",
        "alwaysApply: true",
        "---",
        "",
        text,
      ].join("\n"),
  },
};

export function loadManifest() {
  return JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
}

function copyDirRecursive(src, dest, dryRun, copied) {
  if (!dryRun) fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath, dryRun, copied);
    } else if (entry.isFile()) {
      if (!dryRun) fs.copyFileSync(srcPath, destPath);
      copied.push(destPath);
    }
  }
}

export function syncTarget({ target, dest, dryRun = false }) {
  const spec = TARGETS[target];
  if (!spec) {
    throw new Error(
      `Unknown target "${target}". Supported: ${Object.keys(TARGETS).join(", ")}`
    );
  }

  const manifest = loadManifest();
  const targetDir = path.resolve(dest || spec.defaultDest());
  const copied = [];

  // 1. Core instructions file (AGENTS.md -> CLAUDE.md / AGENTS.md / rules/core.mdc)
  const coreSrc = path.join(CONFIG_DIR, manifest.portable.core);
  if (!fs.existsSync(coreSrc)) {
    throw new Error(`Missing core file: ${coreSrc}`);
  }
  const coreDest = path.join(targetDir, spec.coreFile);
  const coreContent = spec.formatCore(fs.readFileSync(coreSrc, "utf8"));
  if (!dryRun) {
    fs.mkdirSync(path.dirname(coreDest), { recursive: true });
    fs.writeFileSync(coreDest, coreContent, "utf8");
  }
  copied.push(coreDest);

  // 2. Portable rules
  for (const ruleFile of manifest.portable.rules) {
    const src = path.join(CONFIG_DIR, "rules", ruleFile);
    if (!fs.existsSync(src)) {
      throw new Error(`Missing portable rule: ${src}`);
    }
    const dst = path.join(targetDir, spec.rulesDir, ruleFile);
    if (!dryRun) {
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
    }
    copied.push(dst);
  }

  // 3. Portable Agent Skills
  for (const skillName of manifest.portable.skills) {
    const srcDir = path.join(CONFIG_DIR, "skills", skillName);
    if (!fs.existsSync(srcDir)) {
      throw new Error(`Missing portable skill: ${srcDir}`);
    }
    const dstDir = path.join(targetDir, spec.skillsDir, skillName);
    copyDirRecursive(srcDir, dstDir, dryRun, copied);
  }

  return { target, targetDir, dryRun, count: copied.length, files: copied };
}

function parseArgs(argv) {
  const opts = { target: "", dest: "", dryRun: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--target" || a === "-t") opts.target = argv[++i] || "";
    else if (a === "--dest" || a === "-d") opts.dest = argv[++i] || "";
    else if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--help" || a === "-h") opts.help = true;
  }
  return opts;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || !opts.target) {
    console.log(
      [
        "Usage: node adapters/sync.mjs --target <claude|codex|cursor> [--dest <dir>] [--dry-run]",
        "",
        "Exports portable AGENTS.md, rules, and skills from config/ without OpenCode-only files.",
        "Does not remove unrelated files (settings.json, auth, sessions) in the target directory.",
      ].join("\n")
    );
    process.exit(opts.help ? 0 : 1);
  }
  const res = syncTarget(opts);
  const mode = res.dryRun ? "DRY-RUN" : "SYNCED";
  console.log(`${mode} [${res.target}] -> ${res.targetDir} (${res.count} files)`);
}
