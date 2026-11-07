import { randomUUID, createHash } from "node:crypto";
import { constants, closeSync, fstatSync, fsyncSync, linkSync, lstatSync, openSync, readSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { parseDocument } from "yaml";
import { ApprovalError, obtainUserApproval, runApprovedMutation, subjectDigest, verifyUserApproval } from "@praxis/contracts";
import { PROJECT_FILE_NAMES, ProjectConfigSchema } from "@praxis/project-config";
import { containedPath } from "./path-guard.js";

export const MAX_PROJECT_PROFILE_BYTES = 64 * 1024;
const ACTION = "praxis_project_init_apply";
const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const strictSchema = ProjectConfigSchema.strict().extend({
  knowledge: ProjectConfigSchema.shape.knowledge.removeDefault().strict().default({}),
  jira: ProjectConfigSchema.shape.jira.removeDefault().strict().default({}),
  quality: ProjectConfigSchema.shape.quality.removeDefault().strict().default({}),
});

/** Reads only bounded regular files, without following a link or blocking on a FIFO. */
function readProfileFile(path: string): Buffer {
  let fd: number | undefined;
  try {
    const before = lstatSync(path);
    if (!before.isFile() || before.isSymbolicLink() || before.size > MAX_PROJECT_PROFILE_BYTES) throw new Error("unsafe file");
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.size > MAX_PROJECT_PROFILE_BYTES) throw new Error("unsafe file");
    const bytes = Buffer.alloc(MAX_PROJECT_PROFILE_BYTES + 1);
    // readFileSync could allocate arbitrarily if a regular file grows after fstat.
    let size = 0;
    while (size < bytes.length) {
      const n = readSync(fd, bytes, size, bytes.length - size, null);
      if (n === 0) break;
      size += n;
    }
    if (size > MAX_PROJECT_PROFILE_BYTES) throw new Error("oversized file");
    return bytes.subarray(0, size);
  } catch {
    throw new Error("INVALID_INPUT: project profile and existing targets must be bounded regular files, never symlinks");
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function targetState(repo: string) {
  return PROJECT_FILE_NAMES.map(name => {
    const path = join(repo, name);
    try {
      lstatSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { name, sha256: null };
      throw error;
    }
    return { name, sha256: sha256(readProfileFile(path)) };
  });
}

export function previewProjectProfile(repoInput: string, configPath: unknown) {
  let repo: string;
  let sourcePath: string;
  try {
    repo = realpathSync(resolve(repoInput));
    if (!lstatSync(repo).isDirectory()) throw new Error("not directory");
    sourcePath = containedPath(repo, configPath);
    // containedPath resolves links; the source itself must also be a regular lexical file.
    if (typeof configPath !== "string" || lstatSync(join(repo, configPath)).isSymbolicLink()) throw new Error("source symlink");
  } catch {
    throw new Error("INVALID_INPUT: configPath must identify a regular file inside the repository");
  }
  const bytes = readProfileFile(sourcePath);
  const raw = bytes.toString("utf8");
  if (!Buffer.from(raw, "utf8").equals(bytes)) throw new Error("INVALID_INPUT: project profile must be UTF-8");
  let preview;
  try {
    const document = parseDocument(raw, { uniqueKeys: true, version: "1.2" });
    if (document.errors.length || document.warnings.length) throw new Error("invalid YAML");
    preview = strictSchema.parse(document.toJS({ maxAliasCount: 32 }));
  } catch {
    throw new Error("INVALID_INPUT: project profile must contain valid YAML matching the complete project schema; unknown keys are refused");
  }
  const yaml = raw.endsWith("\n") ? raw : raw + "\n";
  if (Buffer.byteLength(yaml, "utf8") > MAX_PROJECT_PROFILE_BYTES) throw new Error("INVALID_INPUT: the complete project profile exceeds 64 KiB");
  const source = { path: relative(repo, sourcePath), sha256: sha256(bytes) };
  const targets = targetState(repo);
  const existing = targets.some(t => t.sha256 !== null) ? "present" : "missing";
  const fingerprint = subjectDigest(JSON.stringify({ action: ACTION, repo, source, yaml, targets }));
  return {
    wrote: false,
    repo,
    preview,
    yaml,
    source,
    targets,
    existing,
    previewFingerprint: fingerprint,
    notes: existing === "present" ? ["An existing .project variant is never overwritten by init."] : ["The complete reviewed profile is created only after the client's approval. No quality command runs during init."],
  };
}

function requireFingerprint(actual: string, expected: unknown): void {
  if (typeof expected !== "string" || !expected.length) throw new Error("INVALID_INPUT: reviewed configPath requires previewFingerprint from its matching preview");
  if (actual !== expected) throw new ApprovalError("APPROVAL_SCOPE_MISMATCH", "The reviewed project profile or target state changed; preview again. Nothing was written.");
}

export async function applyProjectProfile(repo: string, configPath: unknown, fingerprint: unknown, confirmation?: string) {
  const plan = previewProjectProfile(repo, configPath);
  requireFingerprint(plan.previewFingerprint, fingerprint);
  if (plan.existing === "present") return { wrote: false, reason: "already-exists", path: join(plan.repo, plan.targets.find(t => t.sha256 !== null)!.name) };
  const request = {
    action: ACTION,
    kind: "development_action" as const,
    summary: `Create ${join(plan.repo, ".project")} from the reviewed project profile`,
    description: `Source: ${plan.source.path}\nSource SHA256: ${plan.source.sha256}\nPreview fingerprint: ${plan.previewFingerprint}\n\nCreates ${join(plan.repo, ".project")} with exactly this content:\n\n${plan.yaml}\nNo quality command is executed. Existing project files are never overwritten.`,
    subject: plan.previewFingerprint,
  };
  const approval = await obtainUserApproval(request, { confirmation, repo: plan.repo });
  // The user can leave the dialog open while either the profile or the target changes.
  requireFingerprint(previewProjectProfile(plan.repo, configPath).previewFingerprint, plan.previewFingerprint);
  verifyUserApproval(approval, { action: ACTION, subject: request.subject });
  return runApprovedMutation(approval, () => {
    const target = join(plan.repo, ".project");
    const temporary = join(plan.repo, `.project.praxis-init-${randomUUID()}.tmp`);
    let fd: number | undefined;
    let created: { dev: number; ino: number } | undefined;
    try {
      fd = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      created = fstatSync(fd);
      writeFileSync(fd, plan.yaml, "utf8");
      fsyncSync(fd);
      closeSync(fd);
      fd = undefined;
      requireFingerprint(previewProjectProfile(plan.repo, configPath).previewFingerprint, plan.previewFingerprint);
      // A hard link publishes complete bytes atomically and refuses an existing target.
      linkSync(temporary, target);
      return { wrote: true, path: target, config: plan.preview, source: plan.source, previewFingerprint: plan.previewFingerprint };
    } finally {
      if (fd !== undefined) closeSync(fd);
      if (created) {
        try {
          const current = lstatSync(temporary);
          if (current.dev === created.dev && current.ino === created.ino) unlinkSync(temporary);
        } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      }
    }
  });
}
