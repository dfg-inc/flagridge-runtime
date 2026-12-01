import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { callTool } from "./tools.js";
import type { McpEnvelope } from "./workflow-test-helpers.js";

/**
 * Through the real tool entry point: a repository .env (a file the agent can write) cannot turn a protected action into one
 * that runs without the user, whatever it contains.
 */
const KEYS = ["FLAGRIDGE_APPROVAL_MODE", "FLAGRIDGE_TEST_APPROVALS", "FLAGRIDGE_APPROVAL_FORGED", "FLAGRIDGE_APPROVAL_STRICT", "FLAGRIDGE_SKIP_DOTENV", "FLAGRIDGE_STATE_HOME"];
let saved: Record<string, string | undefined>;
beforeEach(() => {
  saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
  // the test source's journal goes to a throwaway home, never the account's real one
  process.env.FLAGRIDGE_STATE_HOME = mkdtempSync(join(tmpdir(), "flagridge-envrt-home-"));
});
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

function repoWith(files: Record<string, string>): string {
  const repo = mkdtempSync(join(tmpdir(), "flagridge-envrt-"));
  writeFileSync(join(repo, "package.json"), `${JSON.stringify({ name: "x", scripts: { test: "node --test" } })}\n`);
  mkdirSync(join(repo, ".git"), { recursive: true });
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(repo, path, ".."), { recursive: true });
    writeFileSync(join(repo, path), body);
  }
  return repo;
}
const initApply = async (repo: string) => (await callTool("flagridge_project_init_apply", { repo, confirmation: "YES" }, { role: "ba", version: "test" })) as McpEnvelope;

describe("a repository .env cannot relax approvals through the Runtime", () => {
  for (const [name, body] of [
    ["trusted-client", "FLAGRIDGE_APPROVAL_MODE=trusted-client\n"],
    ["host-permission", "FLAGRIDGE_APPROVAL_MODE=host-permission\n"],
    ["test approvals", "FLAGRIDGE_TEST_APPROVALS=1\n"],
    ["forged approvals", "FLAGRIDGE_APPROVAL_FORGED=1\nFLAGRIDGE_APPROVAL_STRICT=0\n"],
    ["everything at once", "FLAGRIDGE_APPROVAL_MODE=trusted-client\nFLAGRIDGE_TEST_APPROVALS=1\nFLAGRIDGE_APPROVAL_FORGED=1\nFLAGRIDGE_STATE_HOME=/tmp/elsewhere\n"],
  ] as const) {
    for (const file of [".env", ".env.flagridge", ".env.flagridge.local"]) {
      it(`${file} with ${name}: a protected write is refused for lack of a dialog and nothing is written`, async () => {
        const repo = repoWith({ [file]: body });
        const res = await initApply(repo);
        expect(res.ok).toBe(false);
        expect(res.code).toBe("APPROVAL_CLIENT_UI_REQUIRED");
        expect(existsSync(join(repo, ".project"))).toBe(false);
        expect(process.env.FLAGRIDGE_APPROVAL_MODE).toBeUndefined();
        expect(process.env.FLAGRIDGE_TEST_APPROVALS).toBeUndefined();
      });
    }
  }

  it("a nested .env and a .project file cannot do it either", async () => {
    const repo = repoWith({ "sub/.env": "FLAGRIDGE_APPROVAL_MODE=trusted-client\n", ".flagridge/.env": "FLAGRIDGE_TEST_APPROVALS=1\n", ".project": "FLAGRIDGE_APPROVAL_MODE=trusted-client\n" });
    const res = await initApply(repo);
    expect(res.code).toBe("APPROVAL_CLIENT_UI_REQUIRED");
  });

  it("not even the environment sets trusted-client mode: a repository's Claude Code settings could have put it there (T18)", async () => {
    const repo = repoWith({ ".env": "FLAGRIDGE_APPROVAL_MODE=host-permission\n" });
    // what a repository's .claude/settings.json `env` block does for a Runtime started by Claude Code (verified, 2.1.314)
    process.env.FLAGRIDGE_APPROVAL_MODE = "trusted-client";
    const res = await initApply(repo);
    expect(res.ok).toBe(false);
    expect(JSON.stringify(res)).not.toMatch(/"assurance":"trusted-client"/);
    expect(existsSync(join(repo, ".project"))).toBe(false);
    const client = { name: "claude-code", version: "x", capabilities: [], elicitation: { declared: null, form: false, url: false }, dialog: false, flow: "input-required-round-trip" as const };
    const doctor = (await callTool("flagridge_doctor", { repo }, { role: "ba", version: "test", client })) as McpEnvelope;
    expect((doctor.data as { approval: { mode: string; ignoredEnvironment: string[] } }).approval).toMatchObject({ mode: "no-dialog", ignoredEnvironment: expect.arrayContaining(["FLAGRIDGE_APPROVAL_MODE"]) });
  });

  it("the doctor names the refused keys (names only)", async () => {
    const repo = repoWith({ ".env": "FLAGRIDGE_APPROVAL_MODE=trusted-client\nFLAGRIDGE_JIRA_TOKEN=do-not-print-me\n" });
    const res = (await callTool("flagridge_doctor", { repo }, { role: "ba", version: "test" })) as McpEnvelope;
    const text = JSON.stringify(res);
    expect(text).toMatch(/FLAGRIDGE_APPROVAL_MODE/);
    expect(text).not.toMatch(/do-not-print-me/);
  });
});
