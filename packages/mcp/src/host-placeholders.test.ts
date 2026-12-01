import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { callTool } from "./tools.js";
import type { McpEnvelope } from "./workflow-test-helpers.js";

// REQ-CFG-001 through the real MCP entry point: Claude Desktop passes every blank optional setting as a literal
// ${user_config.*} template, and no tool may treat that as configuration.
const SETTINGS = [
  "FLAGRIDGE_JIRA_BASE_URL", "FLAGRIDGE_JIRA_EMAIL", "FLAGRIDGE_JIRA_PROJECT_KEY", "FLAGRIDGE_JIRA_TOKEN",
  "FLAGRIDGE_GITHUB_TOKEN", "FLAGRIDGE_GITHUB_API_URL", "FLAGRIDGE_GITLAB_TOKEN", "FLAGRIDGE_GITLAB_BASE_URL",
];
let saved: Record<string, string | undefined>;
beforeEach(() => {
  saved = Object.fromEntries(SETTINGS.map((k) => [k, process.env[k]]));
  for (const key of SETTINGS) process.env[key] = `\${user_config.${key.slice(7).toLowerCase()}}`;
});
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const call = async (tool: string, repo: string, args: Record<string, unknown> = {}) =>
  (await callTool(tool, { repo, ...args }, { role: "ba", version: "test" })) as McpEnvelope;

describe("unexpanded Desktop placeholders through MCP tools", () => {
  it("every read tool treats them as unset and never echoes a template", async () => {
    const repo = mkdtempSync(join(tmpdir(), "flagridge-ph-"));
    for (const [tool, args] of [
      ["flagridge_doctor", {}],
      ["flagridge_workflow_status", {}],
      ["flagridge_workflow_inspect", { view: "overview" }],
      ["flagridge_session_start", { role: "ba" }],
      ["flagridge_project_status", {}],
    ] as const) {
      const res = await call(tool, repo, args);
      expect(res.ok, `${tool}: ${JSON.stringify(res.errors)}`).toBe(true);
      expect(JSON.stringify(res), tool).not.toContain("${");
    }
    const doctor = await call("flagridge_doctor", repo);
    expect(doctor.data.approval).toMatchObject({ mode: "no-dialog" });
    expect(doctor.data.jira.configured).toBe(false);
    expect(doctor.data.github.tokenConfigured).toBe(false);
  });

  it("a protected write is refused without confirmation, and without a dialog even with it: a blank approval setting changes nothing", async () => {
    const repo = mkdtempSync(join(tmpdir(), "flagridge-ph-"));
    const res = await call("flagridge_project_init_apply", repo, {});
    expect(res.ok).toBe(false);
    expect(res.code).toBe("CONFIRMATION_REQUIRED");
    const refused = await call("flagridge_project_init_apply", repo, { confirmation: "YES" });
    expect(refused.ok).toBe(false);
    expect(refused.code).toBe("APPROVAL_CLIENT_UI_REQUIRED");
  });
});
