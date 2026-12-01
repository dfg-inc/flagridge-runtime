#!/usr/bin/env node
/**
 * Write dist/release-meta.json for GitHub Releases (no publish).
 *
 * Env:
 *   GITHUB_SHA or CI_COMMIT_SHA
 *   GITHUB_REF_NAME or CI_COMMIT_TAG (optional; defaults to v$version)
 *   FLAGRIDGE_RELEASE_ARTIFACT_NAME
 *   FLAGRIDGE_RELEASE_SEARCH_ROOT
 *   FLAGRIDGE_RELEASE_PACKAGE_NAME (optional)
 *   FLAGRIDGE_RELEASE_KIND  mcpb | zip
 */
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";

function walkFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walkFiles(p, out);
    else out.push(p);
  }
  return out;
}

function findArtifact(searchRoot, exactName) {
  const matches = walkFiles(searchRoot).filter((p) => basename(p) === exactName);
  if (!matches.length) {
    throw new Error(`artifact ${exactName} not found under ${searchRoot}`);
  }
  const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8"));
  const versioned = matches.filter((p) => p.includes("/" + pkg.version + "/"));
  const pool = versioned.length ? versioned : matches;
  return pool.sort().at(-1);
}

function loadCompatibility(root, kind, version) {
  const manifestPath = join(root, "vendor/manifest.json");
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const core = existsSync(manifestPath)
    ? JSON.parse(readFileSync(manifestPath, "utf8"))
    : null;
  const base = {
    productVersion: version,
    packageJsonVersion: pkg.version,
    engines: pkg.engines || {},
    coreVendor: core
      ? {
          vendorManifestVersion: core.version,
          coreBaselineSha: core.baseline || null,
          packages: core.packages || [],
        }
      : null,
  };
  if (kind === "mcpb") {
    return {
      ...base,
      installModel: "Claude Desktop extension (MCPB)",
      requires: [],
      notes:
        "Shared Runtime for all role ZIPs. Install role plugins from their own GitHub Releases.",
    };
  }
  return {
    ...base,
    installModel: "Claude Desktop / Cowork role plugin ZIP",
    requires: ["flagridge-runtime (MCPB from dfg-inc/flagridge-runtime Releases)"],
    notes:
      "Skills ZIP only. Requires shared Runtime MCPB. Version independently of other products.",
  };
}

function required(name) {
  const v = process.env[name];
  if (!v) throw new Error(`missing env ${name}`);
  return v;
}

const root = process.cwd();
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const version = pkg.version;
const sha =
  process.env.GITHUB_SHA ||
  process.env.CI_COMMIT_SHA ||
  "unknown";
const tag =
  process.env.GITHUB_REF_NAME ||
  process.env.CI_COMMIT_TAG ||
  `v${version}`;
if (process.env.GITHUB_REF_NAME || process.env.CI_COMMIT_TAG) {
  const expected = `v${version}`;
  if (tag !== expected && tag !== version) {
    throw new Error(`tag must match package.json version: got ${tag}, expected ${expected}`);
  }
}
const artifactName = required("FLAGRIDGE_RELEASE_ARTIFACT_NAME");
const searchRoot = required("FLAGRIDGE_RELEASE_SEARCH_ROOT");
const packageName =
  process.env.FLAGRIDGE_RELEASE_PACKAGE_NAME || pkg.name || "flagridge-product";
// an .mcpb is the Runtime extension, anything else a role plugin ZIP: the artifact decides when the kind is not given
const kind = process.env.FLAGRIDGE_RELEASE_KIND || (artifactName.endsWith(".mcpb") ? "mcpb" : "zip");

const artifactPath = findArtifact(searchRoot, artifactName);
const bytes = readFileSync(artifactPath);
const sha256 = createHash("sha256").update(bytes).digest("hex");

const meta = {
  schemaVersion: 1,
  product: packageName,
  version,
  tag,
  sourceSha: sha,
  repository: `https://github.com/dfg-inc/${packageName}`,
  artifact: {
    file: artifactName,
    path: artifactPath,
    sha256,
    bytes: bytes.length,
    kind,
  },
  compatibility: loadCompatibility(root, kind, version),
  publishedAt: new Date().toISOString(),
};

mkdirSync(join(root, "dist"), { recursive: true });
const out = join(root, "dist", "release-meta.json");
writeFileSync(out, JSON.stringify(meta, null, 2) + "\n");
console.log(`wrote ${out}`);
console.log(`sha256 ${sha256} ${artifactPath}`);
