import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { workflowEventsPath } from "@flagridge/contracts";
import { channelForOpenClassic } from "./test-user-choice.js";
import { callTool } from "./tools.js";
import type { McpEnvelope } from "./workflow-test-helpers.js";

const VERSION = "test";
type Traced = McpEnvelope & { trace?: { traceId: string; callId: string } };

let home: string;
let saved: string | undefined;
let repo: string;
beforeEach(() => {
  saved = process.env.FLAGRIDGE_STATE_HOME;
  home = mkdtempSync(join(tmpdir(), "flagridge-trace-home-"));
  process.env.FLAGRIDGE_STATE_HOME = home;
  repo = mkdtempSync(join(tmpdir(), "flagridge-trace-repo-"));
});
afterEach(() => {
  if (saved === undefined) delete process.env.FLAGRIDGE_STATE_HOME;
  else process.env.FLAGRIDGE_STATE_HOME = saved;
  rmSync(home, { recursive: true, force: true });
  rmSync(repo, { recursive: true, force: true });
});

async function call(tool: string, role: string, args: Record<string, unknown>): Promise<Traced> {
  return (await callTool(tool, { repo, ...args }, { role, version: VERSION, approvalChannel: channelForOpenClassic(tool, args) })) as Traced;
}

/** A real MCP preview then apply, as the clients do. */
async function step(role: string, command: object): Promise<Traced> {
  const previewed = await call("flagridge_workflow_preview", role, { command: JSON.stringify(command) });
  expect(previewed.ok, JSON.stringify(previewed.errors)).toBe(true);
  const applied = await call("flagridge_workflow_apply", role, {
    command: JSON.stringify(command),
    confirmation: "YES",
    previewFingerprint: previewed.data.fingerprint as string,
  });
  expect(applied.ok, JSON.stringify(applied.errors)).toBe(true);
  return applied;
}

const open = (title: string) => ({ action: "open", mode: "classic", projectId: "trace", title, request: `Work on ${title}` });

describe("trace IDs and the workflow event log (through MCP tools)", () => {
  it("puts a trace on a result and keeps one trace for a Work Item across calls", async () => {
    const opened = await step("ba", open("Alpha feature"));
    const workItemId = opened.data.workItemId as string;
    expect(opened.trace?.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(opened.trace?.callId).toMatch(/^[0-9a-f]{16}$/);

    const status = await call("flagridge_workflow_status", "ba", { workItemId });
    const inspect = await call("flagridge_workflow_inspect", "ba", { workItemId });
    expect(status.trace?.traceId).toBe(opened.trace?.traceId);
    expect(inspect.trace?.traceId).toBe(opened.trace?.traceId);
    expect(new Set([opened.trace?.callId, status.trace?.callId, inspect.trace?.callId]).size).toBe(3);
  });

  it("gives another Work Item its own trace", async () => {
    const a = await step("ba", open("Alpha feature"));
    const b = await step("ba", open("Beta feature"));
    expect(b.data.workItemId).not.toBe(a.data.workItemId);
    expect(b.trace?.traceId).not.toBe(a.trace?.traceId);
  });

  it("reads the log back through flagridge_workflow_events, with an intact chain, and does not log the reading", async () => {
    const opened = await step("ba", open("Alpha feature"));
    const workItemId = opened.data.workItemId as string;
    await call("flagridge_workflow_status", "ba", { workItemId });

    const first = await call("flagridge_workflow_events", "ba", { workItemId });
    const second = await call("flagridge_workflow_events", "ba", { workItemId });
    expect(first.ok).toBe(true);
    expect(first.trace).toBeUndefined();
    expect(first.data.chain).toEqual({ ok: true, checked: first.data.events.length });
    expect(second.data.events.length).toBe(first.data.events.length);

    const tools = (first.data.events as Array<{ tool: string; status: string; traceId: string; workItemId: string }>).map((e) => e.tool);
    expect(tools).toContain("flagridge_workflow_apply");
    expect(tools).toContain("flagridge_workflow_status");
    expect(tools).not.toContain("flagridge_workflow_events");
    expect(new Set((first.data.events as Array<{ traceId: string }>).map((e) => e.traceId)).size).toBe(1);
    expect((first.data.events as Array<{ workItemId: string }>).every((e) => e.workItemId === workItemId)).toBe(true);
    expect(first.data.note).toMatch(/not evidence/);
  });

  it("filters by trace ID and limits to the newest events", async () => {
    const opened = await step("ba", open("Alpha feature"));
    const workItemId = opened.data.workItemId as string;
    for (let i = 0; i < 4; i += 1) await call("flagridge_workflow_status", "ba", { workItemId });
    const newest = await call("flagridge_workflow_events", "ba", { workItemId, limit: 2 });
    expect(newest.data.events).toHaveLength(2);
    expect(newest.data.truncated).toBe(true);
    const other = await call("flagridge_workflow_events", "ba", { workItemId, traceId: "0".repeat(32) });
    expect(other.data.events).toEqual([]);
  });

  it("records a refused call with its code and keeps argument values out of the log", async () => {
    const refused = await call("flagridge_workflow_apply", "ba", {
      command: JSON.stringify({ action: "open", mode: "classic", projectId: "trace", title: "ghp_supersecrettokenvalue123456", request: "x" }),
    });
    expect(refused.ok).toBe(false);
    expect(refused.trace?.callId).toMatch(/^[0-9a-f]{16}$/);

    const log = await call("flagridge_workflow_events", "ba", {});
    const events = log.data.events as Array<{ tool: string; status: string; code: string | null }>;
    const mine = events.find((e) => e.tool === "flagridge_workflow_apply");
    expect(mine).toBeDefined();
    expect(["error", "blocked"]).toContain(mine?.status);
    expect(mine?.code).toBeTruthy();

    const dir = join(home, "events");
    const files: string[] = [];
    const walk = (d: string) => {
      for (const name of readdirSync(d, { withFileTypes: true })) {
        if (name.isDirectory()) walk(join(d, name.name));
        else files.push(join(d, name.name));
      }
    };
    walk(dir);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) expect(readFileSync(file, "utf8")).not.toMatch(/ghp_|supersecret/);
  });

  it("shows the current run in flagridge_doctor: the last call, the last one that was not ok, the chain", async () => {
    const opened = await step("ba", open("Alpha feature"));
    const workItemId = opened.data.workItemId as string;
    await call("flagridge_workflow_apply", "ba", { workItemId, command: JSON.stringify({ action: "add-requirement", id: "REQ-T-1", statement: "x", acceptanceCriteria: ["y"] }) });
    const doctor = await call("flagridge_doctor", "ba", {});
    const log = doctor.data.eventLog as Record<string, any>;
    expect(doctor.ok).toBe(true);
    expect(log.available).toBe(true);
    expect(log.workItemId).toBe(workItemId);
    expect(log.chainOk).toBe(true);
    expect(log.events).toBeGreaterThanOrEqual(2);
    expect(log.lastNotOk?.tool).toBe("flagridge_workflow_apply");
    expect(log.lastNotOk?.code).toBeTruthy();
    expect(log.readWith).toBe("flagridge_workflow_events");
    expect(JSON.stringify(log)).not.toMatch(/REQ-T-1|statement/);
  });

  it("keeps the log outside the repository", async () => {
    const opened = await step("ba", open("Alpha feature"));
    const path = workflowEventsPath(repo, opened.data.workItemId as string);
    expect(path.startsWith(home)).toBe(true);
    expect(path.startsWith(repo)).toBe(false);
    expect(readdirSync(repo).includes("events")).toBe(false);
  });

  it("neither writes nor reads the log when the state home is inside the repository", async () => {
    process.env.FLAGRIDGE_STATE_HOME = join(repo, ".state");
    const status = await call("flagridge_capabilities", "ba", {});
    expect(status.ok).toBe(true);
    expect(status.trace).toBeUndefined();
    expect(readdirSync(repo)).not.toContain(".state");
    const read = await call("flagridge_workflow_events", "ba", {});
    expect(read.ok).toBe(false);
    expect(read.code).toBe("EVENT_LOG_UNAVAILABLE");
  });

  it("does not change a result when the log cannot be written", async () => {
    const blocker = join(home, "blocker");
    writeFileSync(blocker, "x");
    process.env.FLAGRIDGE_STATE_HOME = blocker;
    const status = await call("flagridge_capabilities", "ba", {});
    expect(status.ok).toBe(true);
    expect(status.trace).toBeUndefined();
  });
});
