import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import type { ApprovalRequest, UserApprovalChannel } from "@praxis/contracts";
import { callTool } from "./tools.js";
import type { McpEnvelope } from "./workflow-test-helpers.js";

const fixtures: string[] = [];
const profile = `# Reviewed Rails profile\nstack: [ruby, rails, postgresql, javascript]\nrequirementsFormat: user-story-gherkin\nrequiredArtifacts: [AGENTS.md, ARCHITECTURE.md, TESTING_TODO.md, README.md]\nenvironments: [isolated-docker, ci]\nknowledge:\n  path: agents/praxis-knowledge\n  ref: main\n  product: myip-netward\n  service: netward-rails\nquality:\n  build: bin/mcp-quality build\n  test: bin/mcp-quality test\n  coverage: bin/mcp-quality coverage\n`;
function project(text = profile) {
  const repo = mkdtempSync(join(tmpdir(), "praxis-profile-"));
  fixtures.push(repo);
  writeFileSync(join(repo, "Gemfile"), 'gem "rails"\n');
  writeFileSync(join(repo, ".project.proposed.yaml"), text);
  return repo;
}
afterEach(() => { for (const dir of fixtures.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function dialog(answer: "approve" | "reject" | "dismiss" = "approve", during?: () => void) {
  const seen: ApprovalRequest[] = [];
  const channel: UserApprovalChannel = { kind: "client-elicitation", async ask(request) { seen.push(request); during?.(); return { answer }; } };
  return { channel, seen };
}
const call = async (name: string, repo: string, args: Record<string, unknown> = {}, channel?: UserApprovalChannel) =>
  await callTool(name, { repo, ...args }, { role: "developer", version: "test", approvalChannel: channel }) as McpEnvelope;
const preview = (repo: string, args = {}) => call("praxis_project_init_preview", repo, { configPath: ".project.proposed.yaml", ...args });
const apply = (repo: string, fingerprint: string, channel?: UserApprovalChannel, args = {}) =>
  call("praxis_project_init_apply", repo, { configPath: ".project.proposed.yaml", previewFingerprint: fingerprint, confirmation: "YES", ...args }, channel);

describe("reviewed project profiles", () => {
  it("previews a complete Rails profile and writes exactly the shown bytes only after client approval", async () => {
    const repo = project();
    const p = await preview(repo);
    expect(p.ok, JSON.stringify(p.errors)).toBe(true);
    expect(p.data.preview.stack).toEqual(["ruby", "rails", "postgresql", "javascript"]);
    expect(p.data.preview.quality.test).toBe("bin/mcp-quality test");
    expect(p.data.preview.knowledge.path).toBe("agents/praxis-knowledge");
    expect(p.data.yaml).toBe(profile);
    expect(p.data.source).toMatchObject({ path: ".project.proposed.yaml", sha256: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(p.data.previewFingerprint).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(existsSync(join(repo, ".project"))).toBe(false);
    const { channel, seen } = dialog();
    const result = await apply(repo, p.data.previewFingerprint, channel);
    expect(result.ok, JSON.stringify(result.errors)).toBe(true);
    expect(result.data.wrote).toBe(true);
    expect(readFileSync(join(repo, ".project"), "utf8")).toBe(p.data.yaml);
    expect(seen).toHaveLength(1);
    expect(seen[0].description).toContain(profile);
    expect(seen[0].description).toContain(p.data.source.sha256);
    expect(result.data.approval).toEqual([expect.objectContaining({ action: "praxis_project_init_apply", assurance: "client-ui" })]);
    expect(readdirSync(repo).some(x => x.includes("praxis-init"))).toBe(false);
  });

  it("shows and writes the same final newline for a profile without one", async () => {
    const repo = project(profile.trimEnd());
    const p = await preview(repo);
    expect(p.ok).toBe(true);
    expect(p.data.yaml).toBe(profile);
    expect((await apply(repo, p.data.previewFingerprint, dialog().channel)).ok).toBe(true);
    expect(readFileSync(join(repo, ".project"), "utf8")).toBe(profile);
  });

  for (const answer of ["reject", "dismiss"] as const) it(`${answer} preserves a missing target`, async () => {
    const repo = project(); const p = await preview(repo);
    expect((await apply(repo, p.data.previewFingerprint, dialog(answer).channel)).code).toBe("APPROVAL_REJECTED");
    expect(existsSync(join(repo, ".project"))).toBe(false);
  });

  it("does not treat confirmation YES or a forged approval object as the person's decision", async () => {
    const repo = project(); const p = await preview(repo);
    expect((await apply(repo, p.data.previewFingerprint)).code).toBe("APPROVAL_CLIENT_UI_REQUIRED");
    expect((await apply(repo, p.data.previewFingerprint, undefined, { approved: true })).code).toBe("INVALID_INPUT");
    expect(existsSync(join(repo, ".project"))).toBe(false);
  });

  it("requires an explicit matching preview fingerprint before asking", async () => {
    const repo = project(); const { channel, seen } = dialog();
    const p = await preview(repo);
    expect((await call("praxis_project_init_apply", repo, { configPath: ".project.proposed.yaml", confirmation: "YES" }, channel)).ok).toBe(false);
    expect((await apply(repo, "sha256:" + "0".repeat(64), channel)).code).toBe("APPROVAL_SCOPE_MISMATCH");
    expect(seen).toHaveLength(0);
    expect((await apply(repo, p.data.previewFingerprint, channel, { confirmation: "NO" })).code).toBe("APPROVAL_REJECTED");
    expect(existsSync(join(repo, ".project"))).toBe(false);
  });

  it("does not switch to inference when a client loses configPath but retains the reviewed fingerprint", async () => {
    const repo = project(); const p = await preview(repo); const { channel, seen } = dialog();
    const result = await call("praxis_project_init_apply", repo, { previewFingerprint: p.data.previewFingerprint, confirmation: "YES" }, channel);
    expect(result.code).toBe("INVALID_INPUT"); expect(seen).toHaveLength(0);
    expect(existsSync(join(repo, ".project"))).toBe(false);
  });

  it("binds source bytes including comments before approval", async () => {
    const repo = project(); const p = await preview(repo); const { channel, seen } = dialog();
    writeFileSync(join(repo, ".project.proposed.yaml"), "# Changed after preview\n" + profile);
    expect((await apply(repo, p.data.previewFingerprint, channel)).code).toBe("APPROVAL_SCOPE_MISMATCH");
    expect(seen).toHaveLength(0);
    expect(existsSync(join(repo, ".project"))).toBe(false);
  });

  it("refuses source drift while the approval dialog is open", async () => {
    const repo = project(); const p = await preview(repo);
    const { channel } = dialog("approve", () => writeFileSync(join(repo, ".project.proposed.yaml"), profile.replace("ruby", "python")));
    expect((await apply(repo, p.data.previewFingerprint, channel)).code).toBe("APPROVAL_SCOPE_MISMATCH");
    expect(existsSync(join(repo, ".project"))).toBe(false);
  });

  for (const target of [".project", ".project.yaml", ".project.yml"]) it(`refuses ${target} appearing during approval and never overwrites it`, async () => {
    const repo = project(); const p = await preview(repo); const sentinel = "stack: [existing]\n";
    const { channel } = dialog("approve", () => writeFileSync(join(repo, target), sentinel));
    expect((await apply(repo, p.data.previewFingerprint, channel)).code).toBe("APPROVAL_SCOPE_MISMATCH");
    expect(readFileSync(join(repo, target), "utf8")).toBe(sentinel);
    if (target !== ".project") expect(existsSync(join(repo, ".project"))).toBe(false);
  });

  it("binds existing target bytes before approval, even when no write is planned", async () => {
    const repo = project(); writeFileSync(join(repo, ".project"), "stack: [ruby]\n");
    const p = await preview(repo); writeFileSync(join(repo, ".project"), "stack: [python]\n");
    const { channel, seen } = dialog();
    expect((await apply(repo, p.data.previewFingerprint, channel)).code).toBe("APPROVAL_SCOPE_MISMATCH");
    expect(seen).toHaveLength(0);
    expect(readFileSync(join(repo, ".project"), "utf8")).toBe("stack: [python]\n");
  });

  it("does not rewrite an existing project or execute any configured quality command", async () => {
    const repo = project(profile.replace("bin/mcp-quality test", "touch SHOULD_NOT_EXIST"));
    writeFileSync(join(repo, ".project"), "stack: [existing]\n");
    const p = await preview(repo); const { channel, seen } = dialog();
    expect(p.ok).toBe(true);
    const result = await apply(repo, p.data.previewFingerprint, channel);
    expect(result.ok).toBe(true); expect(result.data).toMatchObject({ wrote: false, reason: "already-exists" });
    expect(readFileSync(join(repo, ".project"), "utf8")).toBe("stack: [existing]\n");
    expect(existsSync(join(repo, "SHOULD_NOT_EXIST"))).toBe(false); expect(seen).toHaveLength(0);
  });

  it("initializes without running quality commands", async () => {
    const repo = project(profile.replace("bin/mcp-quality test", "touch SHOULD_NOT_EXIST")); const p = await preview(repo);
    expect((await apply(repo, p.data.previewFingerprint, dialog().channel)).ok).toBe(true);
    expect(existsSync(join(repo, "SHOULD_NOT_EXIST"))).toBe(false);
  });

  it.each(["../escape.yaml", "/tmp/outside.yaml", "bad\0path"])("refuses unsafe source path %s", async configPath => {
    expect((await preview(project(), { configPath })).ok).toBe(false);
  });

  it("refuses a source symlink, a directory and an oversized source", async () => {
    const repo = project(); symlinkSync(".project.proposed.yaml", join(repo, "link.yaml"));
    expect((await preview(repo, { configPath: "link.yaml" })).ok).toBe(false);
    mkdirSync(join(repo, "directory"));
    expect((await preview(repo, { configPath: "directory" })).ok).toBe(false);
    writeFileSync(join(repo, "large.yaml"), "#".repeat(65537));
    expect((await preview(repo, { configPath: "large.yaml" })).ok).toBe(false);
  });

  it("refuses a target symlink without changing its destination", async () => {
    const repo = project(); writeFileSync(join(repo, "sentinel"), "preserve"); symlinkSync("sentinel", join(repo, ".project"));
    expect((await preview(repo)).ok).toBe(false);
    expect(readFileSync(join(repo, "sentinel"), "utf8")).toBe("preserve");
  });

  it("refuses source and target FIFOs without opening a blocking reader", async () => {
    const repo = project();
    expect(spawnSync("mkfifo", [join(repo, "source.fifo")]).status).toBe(0);
    expect((await preview(repo, { configPath: "source.fifo" })).code).toBe("INVALID_INPUT");
    expect(spawnSync("mkfifo", [join(repo, ".project")]).status).toBe(0);
    expect((await preview(repo)).code).toBe("INVALID_INPUT");
  });

  it("refuses malformed UTF-8 instead of changing its meaning during decoding", async () => {
    const repo = project(); writeFileSync(join(repo, ".project.proposed.yaml"), Buffer.from([0x73, 0x74, 0x61, 0x63, 0x6b, 0x3a, 0xff]));
    expect((await preview(repo)).code).toBe("INVALID_INPUT");
  });

  it("bounds the complete written bytes including an added final newline", async () => {
    const prefix = "stack: [ruby]\n#";
    const repo = project(prefix + "x".repeat(65536 - Buffer.byteLength(prefix)));
    expect((await preview(repo)).code).toBe("INVALID_INPUT");
    expect(existsSync(join(repo, ".project"))).toBe(false);
  });

  it.each(["stack: [", "stack: ruby\n", "unknown: true\n", "quality:\n  typo: ignored\n", "knowledge:\n  typo: ignored\n", "jira:\n  token: secret\n", "stack: [ruby]\nstack: [python]\n"])("refuses malformed or unsupported profile %s", async text => {
    const repo = project(text); const result = await preview(repo);
    expect(result.code).toBe("INVALID_INPUT"); expect(existsSync(join(repo, ".project"))).toBe(false);
  });

  it("retains existing Node inference behavior when configPath is omitted", async () => {
    const repo = project(); writeFileSync(join(repo, "package.json"), JSON.stringify({ scripts: { test: "node --test", build: "tsc" } }));
    const p = await call("praxis_project_init_preview", repo);
    expect(p.ok).toBe(true); expect(p.data.preview.stack).toEqual(["node", "javascript"]);
    expect(p.data.preview.quality.test).toBe("npm test");
    const result = await call("praxis_project_init_apply", repo, { confirmation: "YES" }, dialog().channel);
    expect(result.ok).toBe(true); expect(readFileSync(join(repo, ".project"), "utf8")).toContain("npm test");
  });
});
