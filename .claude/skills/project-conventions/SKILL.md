---
name: project-conventions
description: Architecture, layering rules and change checklists for the metareel Go service (scraper, public/admin API, ratings, releases, admin UI). Use before changing Go code, adding endpoints, config or background jobs.
user-invocable: false
---

# metareel conventions

Go 1.27 service that scrapes FlixPatrol Top 10 charts on a schedule, maps titles to
TMDB / IMDb / Rotten Tomatoes, and serves charts, ranking history, ratings and
new/upcoming releases over a public API plus an admin API + Svelte admin UI.

## Layers (top → bottom; never skip a layer)

| Dir | Role |
|---|---|
| `cmd/server` | Entry point. `cmd/fpcheck` = one-off scrape + mapping check (no DB). |
| `internal/router` | Route registration. `registerReadRoutes` is mounted twice: on the public group (`Authenticate`: API key or user session) and under `/api/v1/admin` (`AdminAuth`: no key; an admin session when `AUTH_REQUIRE_ADMIN_LOGIN` is on; used by the UI). Sign-in lives under `/api/v1/auth`. Admin-only routes go on `admin` only. |
| `internal/handler` | Thin: parse/validate input → call service → map errors to status. `admin.go` holds admin/key/settings handlers; `auth.go` the `Authenticate` / `AdminAuth` middleware and login/logout; `users_admin.go` user and session management (`PrincipalFrom(c)` = the caller). |
| `internal/service` | Business logic. One service per concern: reads (`top10_read`, `title_rankings`, `charts`, `title_overview`, `analytics`, `ratings` + `ratings_batch`, `releases`), admin (`title_admin`, `users` + `sessions` + `auth` (sign-in, `Principal`), `title_candidates`, `api_keys`, `admin_stats`, `task_schedule_admin`, `admin_jobs`, `data_quality`), jobs (`flixpatrol_job`, `title_enrich` + `title_matcher` + `title_match`, `mapping_writer` + `mapping_compute` + `title_mapping` (sync, `mapping.refresh`), `title_metadata`, `netflix_import`, `imdb_import`, `maintenance`, `alerts`, `health`). |
| `internal/repository` | Wrappers over sqlc code; convert `sql.Null*` ↔ pointers. Never put SQL here. |
| `internal/repository/sqlc` | **Generated. Never edit** (a hook blocks it). See the `database-changes` skill. |
| `internal/client` | Typed clients: JustWatch GraphQL, TMDB, Rotten Tomatoes (Algolia), MDBList, Wikidata, FlareSolverr. See `external-providers`. |
| `internal/scraper/flixpatrol` | FlixPatrol parsing behind the `Fetcher` interface (`CollyFetcher` or `FlareSolverrFetcher`, wrapped in `LoggingFetcher`). |
| `internal/tasks`, `internal/scheduler` | Task types (`tasks.Types`), payloads and `tasks.ForSchedule` (task + options incl. `asynq.Unique`); `handlers.Runner` records runs for every job; DB-driven periodic schedules for every type. |
| `internal/config` | Env config (caarlos0/env). Every new var → `config.go`, `.env.example`, `docs/architecture.md` table. |
| `web/` | Svelte 5 admin UI, built to `web/dist` with Vite base `/admin/`, served at /admin. See `admin-ui`. |
| `app/` | Svelte 5 user app (Screening Room design: dark, artwork-led, analytics on every screen), built to `app/dist`, served at /. Uses the public API and `/api/v1/me` with the session cookie, never an API key. |

## Rules

- **Errors → HTTP status**: `*service.ValidationError` → 400, `sql.ErrNoRows` / `ErrTitleNotFound` → 404, upstream failures (`ErrUpstream`, `ErrRatingsUnavailable`) → 502, else 500 with a generic message. Never return internal error text for 500s: write every 500 with `handler.InternalError(c, err)` (or `InternalErrorMsg`), which records the cause so the request's `REQUEST_ERROR` log line carries it; never `c.JSON(http.StatusInternalServerError, …)` directly.
- **Secrets**: API keys never appear in logs, run logs, errors or task payloads. Wrap HTTP client errors from keyed APIs with `redactErr` (`internal/client/redact.go`). API keys and session tokens (256-bit random) are stored only as keyed SHA-256 digests (`tokenDigest` in `service/token_hash.go`: `sha256:` + HMAC with a per-purpose label); passwords use argon2id. Never store a low-entropy secret under a fast hash.
- **Logging**: `log/slog` JSON. Log failures at warn/error with context (ids, url, provider), successes at info/debug. Background job progress also goes to the run log via `FlixPatrolRunOptions.RunLog` (shown in the admin UI) — keep those messages human-readable.
- **External calls**: always a timeout and a `ctx`; long jobs check `ctx.Done()`; be polite (request delays for FlixPatrol).
- **Mappings have one writer**: change `titles.tmdb_id` / `netflix_titles.tmdb_id` only through a `MappingWriter` session (`service/mapping_writer.go` → `repository/mapping_write_repo.go`). Writers store `mapping_evidence` (manual / netflix_id / match); the mapping is then computed from the title's and its linked titles' evidence (`service/mapping_compute.go`) — never copy a mapping onto another title. Each change is recorded in `mapping_events` in the same transaction; call `session.Flush` when done so `mapping.refresh` follows up (TMDB details, IDs, seasons). Keep inline work database-only.
- **External IDs live only on `tmdb_titles`** (IMDb, Wikidata, RT, Metacritic, Letterboxd, Netflix, JustWatch), each with a `*_source`; write them only through `saveTmdbIDs` with the right source (`manual` > `tmdb` > `wikidata` > `match` > `netflix`), which never lets a weaker source replace a stronger one. `netflix` = a Netflix title's Tudum ID copied onto its TMDB title by `SyncNetflixIDs`; matching must not treat it as evidence (`RefsByNetflixID(…, false)`). The view `mapping_refs` is the read-only mapping reference (one row per chart title with every ID); never write to it, and recreate it before dropping a column it uses. IDs entered by hand go to `TitleMappingService.SetManualIDs`. `titles.legacy_*` / `netflix_titles.legacy_imdb_id` are unread leftovers kept for rollback — don't use them.
- **Kinds**: `titles.kind` is `movie | tv_show` and is the TMDB namespace of `tmdb_id`; it can differ from the chart category (a special in the TV chart can be a movie). TMDB-keyed URLs use `movie | tv`. `rankings.category` is `movies | tv_shows`.
- **Times**: schedules and charts are UTC. FlixPatrol's "today" switches at 12:00 UTC.
- Don't store data the user asked to be live (releases are fetched from JustWatch per request; only the per-country service list is cached in memory).

## Adding an endpoint (checklist)

1. Service method + `ValidationError`s for bad input; table-driven test (use `newTestDB(t)` for real SQLite with migrations).
2. Handler using existing error mappers (`writeTitleError`, `writeReleasesError`, …).
3. Route: public data → `registerReadRoutes` (gets both public + admin copies); admin-only → `admin` group.
4. OpenAPI: `internal/openapi/spec/public.yaml` or `admin.yaml` (validate YAML; quote descriptions containing `: `).
5. `docs/api.md` endpoint table; `docs/architecture.md` if a flow changed; README only if it adds a feature.
6. Verify live (see `local-verification`): auth (401 without key on public routes), happy path, error codes.

## Adding a background job (checklist)

1. Task type constant in `internal/tasks/definition.go` (+ `Types`, `Timeout`), description in `service/admin_jobs.go` (`taskTypeInfo`).
2. Service with `Run(ctx, …, runLog)` returning a JSON-able summary; errors only for real failures.
3. `handlers.JobFunc` in `tasks/handlers/jobs.go`, registered in `tasks/runtime/bootstrap.go`.
4. Optional default schedule (migration insert); docs: `docs/data.md` "Jobs", `docs/architecture.md` jobs table.
5. FlixPatrol fetches must use the shared `SerialFetcher` (bootstrap), never a new fetcher.

## Commands

- `go build ./cmd/... ./internal/... && make vet && go test -race -count=1 ./internal/...` (scoped: `./...` also walks `mobile/node_modules`)
- `make sqlc` (needs `make tools` once: sqlc v1.31.1, goose v3.28.0)
- UI: `cd web && npm run build` (admin) and `cd app && npm test && npm run build` (user app; `npm test` runs its vitest unit tests)
- A PostToolUse hook gofmts edited Go files and vets their package; fix what it reports.
