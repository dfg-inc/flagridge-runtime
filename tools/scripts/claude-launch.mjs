#!/usr/bin/env node
/**
 * Launch Claude Code for a Flagridge role. No secrets in logs.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROLES = {
  ba: { pkg: "@flagridge/ba", prompt: "plugins/ba/prompts/jira-role.md" },
  architect: {
    pkg: "@flagridge/architect",
    prompt: "plugins/architect/prompts/jira-role.md",
  },
  developer: {
    pkg: "@flagridge/developer",
    prompt: "plugins/developer/prompts/jira-role.md",
  },
  qa: { pkg: "@flagridge/quality", prompt: "plugins/quality/prompts/jira-role.md" },
};

export function redact(text) {
  return String(text ?? "").replace(
    /FLAGRIDGE_JIRA_TOKEN=[^\s]+/g,
    "FLAGRIDGE_JIRA_TOKEN=<redacted>",
  );
}

export function findClaudeBin(env = process.env) {
  const override = env.FLAGRIDGE_CLAUDE_BIN;
  if (override) return override;
  const r = spawnSync("sh", ["-c", "command -v claude"], {
    encoding: "utf8",
    env: { PATH: env.PATH || "" },
  });
  const path = (r.stdout ?? "").trim();
  return path || null;
}

function fail(msg) {
  throw new Error(msg);
}

export function requiredJiraEnv(env = process.env) {
  const mode = env.FLAGRIDGE_JIRA_MODE ?? "cloud";
  const base = ["FLAGRIDGE_JIRA_MODE", "FLAGRIDGE_JIRA_BASE_URL", "FLAGRIDGE_JIRA_PROJECT_KEY", "FLAGRIDGE_JIRA_TOKEN"];
  if (mode === "cloud") base.push("FLAGRIDGE_JIRA_EMAIL");
  return base.filter((k) => !env[k]);
}

export function pluginDir(repo, role) {
  return join(repo, "node_modules", ROLES[role].pkg);
}

export function renderPrompt(root, role, vars) {
  const file = join(root, ROLES[role].prompt);
  let text = existsSync(file)
    ? readFileSync(file, "utf8")
    : `Flagridge ${role} role. Epic={{EPIC}} WP={{WP}} Repo={{REPO}}`;
  for (const [k, v] of Object.entries(vars)) {
    text = text.replaceAll(`{{${k}}}`, String(v ?? ""));
  }
  return text;
}

export function launchRole(opts) {
  const repo = resolve(opts.repo);
  const role = opts.role;
  const bin = findClaudeBin(opts.env ?? process.env);
  if (!bin) {
    fail(
      "Claude Code executable not found.\nInstall/configure Claude Code before running Flagridge role commands.\nOverride with FLAGRIDGE_CLAUDE_BIN=/path/to/claude",
    );
  }
  const missing = requiredJiraEnv(opts.env ?? process.env);
  if (missing.length) {
    fail(`missing required Jira env: ${missing.join(", ")} (token not printed)`);
  }
  const dir = pluginDir(repo, role);
  const pluginJson = join(dir, ".claude-plugin", "plugin.json");
  if (!existsSync(pluginJson)) {
    fail(
      `Flagridge ${role} plugin is not installed in target repository (${dir}).\nRun:\nmake install-test VERSION=<ver> TEST_REPO=${repo}`,
    );
  }
  const prompt = renderPrompt(opts.flagridgeRoot, role, {
    EPIC: opts.epic ?? "",
    WP: opts.wp ?? "",
    REPO: repo,
  });
  const args = ["--plugin-dir", dir, prompt];
  if (opts.dryLaunch) {
    return { bin, cwd: repo, args, env: opts.env ?? process.env, prompt };
  }
  const r = spawnSync(bin, args, {
    cwd: repo,
    stdio: "inherit",
    env: opts.env ?? process.env,
  });
  if ((r.status ?? 1) !== 0) {
    fail(redact(`Claude Code exited ${r.status ?? 1}`));
  }
  return { bin, cwd: repo, args };
}

const thisFile = fileURLToPath(import.meta.url);
if (process.argv[1] && resolve(process.argv[1]) === thisFile) {
  fail("use tools/flagridge.mjs ba|architect|developer|qa");
}
