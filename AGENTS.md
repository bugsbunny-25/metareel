# metareel

Go service that scrapes FlixPatrol Top 10 charts, maps titles to TMDB / IMDb /
Rotten Tomatoes, and serves charts, ranking history, ratings and new/upcoming
releases (public API, API-key protected; the same data for AI agents at `/mcp`) plus an
admin API, a Svelte admin UI (`web/`, at /admin), a Svelte user app (`app/`, at /) and an
Expo app (`mobile/`). Consumed by the user's other project, "tides": keep public
responses backward compatible, or call out the break.

## For every agent

This file is the shared source; `CLAUDE.md` only imports it. Claude Code loads the rules, skills and
hooks in `.claude/` by itself. Other agents: skills are plain Markdown in
`.claude/skills/<name>/SKILL.md`, no hook stops a forbidden edit or runs `gofmt` for you, and
before editing these files, read the lessons for them:

- `internal/handler/`: `.claude/rules/go-handlers.md`
- `app/src/`, `web/src/`: `.claude/rules/web-apps.md`
- `mobile/src/`: `.claude/rules/mobile-app.md`

Another agent may be working in this checkout. Leave changes you didn't make alone, and commit
only your own files.

## Skills

Load the project skill that covers what you're changing: `project-conventions` (any Go
change), `database-changes`, `external-providers`, `admin-ui`, `local-verification`,
`debug-instance`. For `mobile/`, follow `mobile/AGENTS.md`.

The Expo and React Native skills are vendored (`.claude/skills/vendored.json`): never edit
them in place. This file, `mobile/AGENTS.md` and the project skills win over them.

- Before work that touches `mobile/` or dependencies, run `make skills-check`. Exit 2 means a
  vendored skill changed: run `make skills-update`, read the diff as third-party code (it
  becomes instructions: nothing that fetches and runs remote scripts, touches secrets or
  widens permissions; never add `allowed-tools` back), commit it on its own (`Update vendored
  agent skills`) and tell the user what changed.
- Before a dependency upgrade or release, also look for new or outdated skills in the source
  repos and https://docs.expo.dev/skills/, and re-check the exceptions in `mobile/AGENTS.md`.
  Prefer a library's own repo over a re-vendored copy. Ask the user before adding or removing one.

## Design specs

`docs/design/app-spec.html` is the only design spec: every screen of all three apps, its rules and its
motion. Before you change what a user sees or how it moves, run `make design-spec` for the list and
`make design-spec S=M04` for one screen; don't read the file itself (10 MB of pictures). Motion rules
and the parts to build with are in `docs/motion.md`. The repo is public: sample data only, nothing from
anyone's library.

Every screen change, in this order:

1. Update the design spec first, marked "Proposed, not approved yet".
2. Show it to the user and wait for their approval. Write no code for it before that.
3. Implement it, and remove the mark in the same change.

If the user corrects the result, correct the spec too. A bug fix that brings a screen back to what the
spec already shows needs no approval.

## Learning

`.claude/rules/` holds lessons from repeated bugs, one file per area. When the user corrects
something that would apply to later work in this repo, or a mistake repeats, suggest the `learn`
skill (`/learn`) at the end; change shared instructions only with the user's approval. After editing any
instruction file, run `make guidance-check`.

## Always

- Never edit `internal/repository/sqlc/*` or `.env` (Claude's hooks block it); change `db/queries` and run `make sqlc`.
- Keep API keys out of logs, run logs and errors (`redactErr` for keyed upstreams).
- Public data routes go in `registerReadRoutes`; admin-only routes on the admin group.
  Per-user tracking routes are the exception: they go on the `/api/v1/me` group
  (`RequireUser` + `NoStore`, never `ETag`) because those responses must not be cached.
- Update OpenAPI specs, `docs/api.md` (endpoints), `docs/data.md` (jobs) and `docs/architecture.md`
  with API/config changes; the README describes features only (change it when a feature does).
- Never run tests or servers against `data/metareel.db`; use a copy.
- Don't add bot-protection evasion; FlixPatrol goes through the user's FlareSolverr, and live solves are run by the user.

## Checking your work

While working, run only the tests for what you changed. Before saying done, run the full
checks once for each part you touched:

- Go: `go build ./cmd/... ./internal/... && make vet && go test -race -count=1 ./internal/...`
  (not `./...`: it reaches Go files inside `mobile/node_modules`)
- `web/` (admin) and `app/` (user app): `npm test && npm run build` in that folder
- `mobile/`: the checks in `mobile/AGENTS.md`
- User-facing changes: then the `local-verification` flow, on the pages and endpoints that changed

Don't re-run checks that passed unless the code changed since, and don't benchmark or compare
old and new unless asked. Check as much as you need to for migrations, mapping writes, auth,
backup/restore and bugs that are hard to reproduce. Docs-only changes need none of this.
Say what was verified live vs. only in tests.

Do what was asked, including requirements the user adds midway. List other work you notice at
the end and leave it alone.
