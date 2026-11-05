import { test } from "vitest";
import assert from "node:assert/strict";
import { mkdtempSync, chmodSync, writeFileSync, rmSync } from "node:fs";
import { delimiter, join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { codexServerEnv } from "./codex-server-env.mjs";

test("host toolchains resolve while tokens, approval bypasses and relative PATH entries do not propagate", () => {
  const root = mkdtempSync(join(tmpdir(), "praxis host tools "));
  try {
    const executable = join(root, "praxis-fixture-tool");
    writeFileSync(executable, "#!/bin/sh\nprintf 'HOST_TOOL_OK'\n");
    chmodSync(executable, 0o700);
    const env = codexServerEnv({
      PATH: ["", ".", "relative/toolchain", root, root].join(delimiter),
      HOME: root, PRAXIS_APPROVAL_MODE: "trusted-client", PRAXIS_TEST_APPROVALS: "1",
      PRAXIS_GITLAB_TOKEN: "fixture-not-a-real-token", OTHER_SECRET: "fixture",
    });
    const result = spawnSync("praxis-fixture-tool", [], { env, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, "HOST_TOOL_OK");
    assert.deepEqual(Object.keys(env).sort(), ["HOME", "PATH", "PRAXIS_SKIP_DOTENV"]);
    assert(!env.PATH.split(delimiter).some((part) => ["", ".", "relative/toolchain"].includes(part)));
    assert.equal(env.PATH.split(delimiter).filter((part) => part === root).length, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
