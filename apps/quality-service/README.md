# @flagridge/quality-service

Quality service for MR reviews, codebase audits, and rollback/return metrics (WBS 6.x).

## Status

**EXTERNAL ROLLOUT BLOCKED** without a legacy/deploy target and ops ownership. Local/dev use only until Epic 6 rollout criteria are met.

## Storage

Uses Node.js `node:sqlite` (`DatabaseSync`) when the process provides it, and bundled **sql.js** WASM otherwise. Desktop users do not install SQLite or native addons.

Tables: `reviews`, `audits`, `rollback_events`, `return_events`, `task_completions`.

Env: `FLAGRIDGE_QUALITY_DB` (default for CLI: `.flagridge-quality/quality.sqlite`).

## CLI

```bash
flagridge-quality review --mr <ref> [--project <id>]
flagridge-quality review-path --path <repo> [--handoff <json>] [--project <id>]
flagridge-quality audit --path <repo> [--project <id>]
flagridge-quality report --project <id>
flagridge-quality metrics [--project <id>]
```

`review-path` and HTTP `POST /reviews/path` share the same review engine and persistence.

## HTTP

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/health` | Liveness |
| `GET` | `/metrics?project=<id>` | Aggregate metrics |
| `POST` | `/reviews/path` | Run path review from Developer handoff |
| `GET` | `/reviews/:id` | Retrieve persisted review |

### `POST /reviews/path`

Request:

```json
{
  "projectId": "<project id>",
  "path": "<repository path>",
  "handoff": { "...": "developer.quality.handoff" }
}
```

Behavior:

1. Validate request shape
2. Validate handoff with `DeveloperToQualityHandoffSchema` (`@flagridge/contracts`)
3. Require verification readiness (required checks `passed`)
4. Enforce `FLAGRIDGE_QUALITY_ALLOWED_ROOT` (path must resolve inside it)
5. Run the same `reviewPath` engine as CLI (discovery, acceptance, npm test rerun)
6. Persist review + audit in SQLite
7. Return:

```json
{
  "reviewId": 1,
  "projectId": "...",
  "workPackageId": "...",
  "verdict": "pass|fail",
  "findings": []
}
```

Contract/request errors → **4xx** JSON `{ error, message }`.  
A completed review with failing code/acceptance checks → **200** with `verdict: "fail"`.

### Path security

`FLAGRIDGE_QUALITY_ALLOWED_ROOT` — required for HTTP path reviews. Requested `path` is canonicalized and must stay under this root (traversal / outside-root → 400).

Example (external acceptance):

```bash
export FLAGRIDGE_QUALITY_ALLOWED_ROOT=/path/to/flagridge-acceptance
export FLAGRIDGE_QUALITY_DB=/tmp/flagridge-quality.sqlite
export PORT=8787
npm run start -w @flagridge/quality-service
```

## Env

| Variable | Purpose |
|----------|---------|
| `PORT` | HTTP listen port (default `8787`) |
| `FLAGRIDGE_QUALITY_DB` | SQLite file path |
| `FLAGRIDGE_QUALITY_ALLOWED_ROOT` | Allowed filesystem root for path reviews |

## Docker

```bash
docker compose up --build quality-service
```

Compose mounts host `${FLAGRIDGE_QUALITY_HOST_ROOT:-.}` at `/work` and sets `FLAGRIDGE_QUALITY_ALLOWED_ROOT=/work`. Override `FLAGRIDGE_QUALITY_HOST_ROOT` to your acceptance tree (e.g. `/path/to/flagridge-acceptance`).

Reviews persist under the `quality-data` volume (`FLAGRIDGE_QUALITY_DB=/data/quality.sqlite`) across restarts.
