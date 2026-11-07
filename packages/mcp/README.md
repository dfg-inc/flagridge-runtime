Praxis MCP is the Claude Desktop / Cowork protocol adapter over the same operations used by `@praxis/cli`.

It is bundled into **Praxis Runtime** (`claude-extensions/praxis-runtime.mcpb` as `server/praxis-mcp.cjs`). Role plugins no longer ship a duplicate MCP. It is not part of `make release-local` tgz distribution.

## Runtime

- Official MCP TypeScript SDK `@modelcontextprotocol/server` **2.0.0**
- Stdio entry: `serveStdio(factory, { legacy: "serve" })` (modern 2026-07-28 + legacy initialize)
- Node **>= 20**
- stdout is MCP protocol only; diagnostics go to stderr
- Heavy work (Jira, git, Quality service) runs only inside tool handlers
- `--role runtime` exposes the complete stable tool API; role isolation is in Skills

MCPB launches:

```
node ${__dirname}/server/praxis-mcp.cjs --role runtime
```

Jira settings are injected as `PRAXIS_JIRA_*` from `user_config`. Invalid `--role` exits immediately with `PRAXIS_MCP_ROLE_INVALID`.

## Reviewed project profiles

For a Rails or another non-Node project, prepare a complete YAML profile inside the
repository, for example `.project.proposed.yaml`. Call `praxis_project_init_preview`
with `repo` and `configPath: ".project.proposed.yaml"`. The result includes the full
YAML/config, source SHA256, existing target state and `previewFingerprint`.

After reviewing the actual content, call `praxis_project_init_apply` with the same
`repo`/`configPath`, that `previewFingerprint`, and `confirmation: "YES"`. The client
still asks the person to approve the exact content. Agent confirmation alone is
never approval. The profile and all `.project` variants are rechecked after the
dialog; changed source/target state requires a new preview. Init creates only a
missing `.project`; it does not replace or repair an existing profile.

Only bounded regular UTF-8 YAML files inside the repository are accepted (64 KiB
maximum). Absolute/traversing paths, source/target symlinks, FIFOs, duplicate YAML
keys and unknown schema fields are refused. Use the public project schema;
credentials do not belong in the profile. Configured quality commands are shown
as data and are never executed by init. Omitting `configPath` keeps the existing
package.json inference route and its approval behavior.
