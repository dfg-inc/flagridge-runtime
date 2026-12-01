#!/usr/bin/env node
/**
 * Product role Skills for Claude UI must use MCP tools, not the Flagridge CLI.
 */
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const ROLES = ["ba", "architect", "developer", "quality"];
const FORBIDDEN_PRIVATE = [
  /plugins\/jira\/tools\//,
  /jira-workflow\.mjs/,
  /tools\/flagridge\.mjs/,
];

const UI_SKILLS = {
  ba: [
    "jira-epic-analysis",
    "resume-ba-work",
    "ba-jira-status",
    "jira-analyze-epic",
  ],
  architect: [
    "plan-jira-epic",
    "resume-architecture",
    "materialize-work-package",
    "architecture-status",
    "jira-plan-epic",
  ],
  developer: [
    "implement-work-package",
    "resume-work-package",
    "developer-status",
    "claim-work-package",
    "git-status",
    "connect-git",
    "prepare-git-delivery",
    "commit-approved-changes",
    "publish-branch",
    "create-merge-request",
    "check-delivery-status",
  ],
  quality: ["review-work-package", "resume-qa", "quality-status", "verify-work-package"],
};

const FORBIDDEN_CLI = [
  /\$\{CLAUDE_PLUGIN_ROOT\}\/bin\/flagridge/,
  /\bbin\/flagridge\b/,
  /flagridge ba preview/,
  /flagridge ba apply/,
  /flagridge architect preview/,
  /flagridge architect apply/,
  /flagridge developer claim/,
  /flagridge quality review/,
  /flagridge doctor --json/,
  /launchctl setenv/,
  /source \.env/,
];

const ROLE_FORBIDDEN_TOOLS = {
  ba: [
    "flagridge_architect_preview",
    "flagridge_architect_apply",
    "flagridge_developer_claim",
    "flagridge_developer_complete",
    "flagridge_quality_review",
    "flagridge_quality_apply_preview",
    "flagridge_quality_apply",
    "flagridge_quality_apply_status",
    "flagridge_quality_review_show",
    "flagridge_quality_ensure",
    "flagridge_work_package_list",
    "flagridge_work_package_show",
  ],
  architect: [
    "flagridge_ba_preview",
    "flagridge_ba_apply",
    "flagridge_developer_claim",
    "flagridge_developer_complete",
    "flagridge_quality_review",
    "flagridge_quality_apply_preview",
    "flagridge_quality_apply",
    "flagridge_quality_apply_status",
    "flagridge_quality_review_show",
    "flagridge_quality_ensure",
  ],
  developer: [
    "flagridge_ba_preview",
    "flagridge_ba_apply",
    "flagridge_architect_preview",
    "flagridge_architect_apply",
    "flagridge_quality_review",
    "flagridge_quality_apply_preview",
    "flagridge_quality_apply",
    "flagridge_quality_apply_status",
    "flagridge_quality_review_show",
    "flagridge_quality_ensure",
  ],
  quality: [
    "flagridge_ba_preview",
    "flagridge_ba_apply",
    "flagridge_architect_preview",
    "flagridge_architect_apply",
    "flagridge_developer_claim",
    "flagridge_developer_complete",
  ],
};

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) walk(abs, out);
    else if (name === "SKILL.md") out.push(abs);
  }
  return out;
}

const violations = [];
for (const role of ROLES) {
  for (const file of walk(join(root, "plugins", role, "skills"))) {
    const text = readFileSync(file, "utf8");
    for (const re of FORBIDDEN_PRIVATE) {
      if (re.test(text)) {
        violations.push(`${relative(root, file)} matches ${re}`);
      }
    }
  }
  for (const skill of UI_SKILLS[role]) {
    const file = join(root, "plugins", role, "skills", skill, "SKILL.md");
    if (!existsSync(file)) {
      violations.push(`missing UI skill ${relative(root, file)}`);
      continue;
    }
    const text = readFileSync(file, "utf8");
    for (const re of FORBIDDEN_CLI) {
      if (re.test(text)) {
        violations.push(`${relative(root, file)} teaches CLI (${re})`);
      }
    }
    if (!/flagridge_[a-z_]+/.test(text)) {
      violations.push(`${relative(root, file)} does not invoke MCP tools`);
    }
    if (!text.includes("FLAGRIDGE_RUNTIME_UNAVAILABLE")) {
      violations.push(`${relative(root, file)} missing FLAGRIDGE_RUNTIME_UNAVAILABLE`);
    }
    if (!text.includes("JIRA_CONFIG_UNAVAILABLE")) {
      violations.push(`${relative(root, file)} missing JIRA_CONFIG_UNAVAILABLE`);
    }
    if (!/Flagridge Runtime/.test(text)) {
      violations.push(`${relative(root, file)} does not mention Flagridge Runtime`);
    }
    for (const tool of ROLE_FORBIDDEN_TOOLS[role]) {
      if (text.includes(tool)) {
        violations.push(`${relative(root, file)} uses other-role tool ${tool}`);
      }
    }
    if (/preview/.test(skill) || /apply|materialize|analysis|implement|review|claim|plan-jira|jira-analyze|jira-plan|resume/.test(skill)) {
      if (!/approval|confirm|wait|STOP|do not (immediately )?apply|human/i.test(text) && /apply/.test(text)) {
        violations.push(`${relative(root, file)} missing human approval gate`);
      }
    }
    if (/(flagridge_ba_apply|flagridge_architect_apply|flagridge_developer_claim|flagridge_quality_apply|flagridge_developer_git_commit|flagridge_developer_git_publish|flagridge_developer_git_connect_apply|flagridge_developer_git_merge_request)/.test(text)) {
      if (!/approval|confirm|wait|STOP|Do not .*apply/i.test(text)) {
        violations.push(`${relative(root, file)} write tool without human gate language`);
      }
    }
    if (role === "architect" && text.includes("flagridge_architect_preview")) {
      if (!/workPackageId/.test(text)) {
        violations.push(`${relative(root, file)} calls flagridge_architect_preview without workPackageId scope`);
      }
      if (!/scope|explicit|not a hint/i.test(text)) {
        violations.push(`${relative(root, file)} does not treat workPackageId as explicit scope`);
      }
    }
  }
}

if (violations.length) {
  console.error("Skill CLI/MCP contract failed:");
  for (const v of violations) console.error(`  ${v}`);
  process.exit(1);
}
console.log(`Skill MCP contract OK (${ROLES.join(", ")}).`);
