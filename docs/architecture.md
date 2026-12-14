# metareel — Architecture

## Overview

metareel is a Go backend service that scrapes daily Top 10 streaming rankings from [FlixPatrol](https://flixpatrol.com), matches each title to TMDB / IMDb / Rotten Tomatoes (JustWatch GraphQL, TMDB, Wikidata SPARQL, RT's search index), adds TMDB metadata and watch providers, Netflix's official weekly Top 10 and IMDb's ratings dataset, persists everything in SQLite, and exposes a JSON REST API for charts, title performance, ratings, availability and analytics.

The HTTP contract is defined by embedded OpenAPI specs (`/openapi/public.yaml` and `/openapi/admin.yaml`) and served through Swagger UI (`/docs` and `/docs/admin`).

The service runs three concurrent subsystems in a single process:

| Subsystem | Role |
|---|---|
| **Echo HTTP server** | Serves the read API and admin endpoints |
| **Asynq worker** | Processes background scrape jobs pulled from Redis |
| **Asynq periodic task manager** | Reads cron schedules from the DB and enqueues jobs automatically |

---

## Component Architecture

```mermaid
graph TB
    subgraph process["metareel process"]
        subgraph http["HTTP layer"]
            Echo["Echo v5\nHTTP Server\n:8080"]
            MW["Middleware\n(Recover, RequestID,\nLogger, Gzip, CORS,\nBodyLimit)"]
            Handler["Handler\n(Top10, Admin)"]
            MCP["mcpserver\n(/mcp, read-only tools)"]
            OpenAPI["OpenAPI module\n(spec + Swagger UI assets)"]
        end

        subgraph taskinfra["Task infrastructure"]
            Worker["Asynq Worker\n(goroutine)"]
            Scheduler["Asynq PeriodicTaskManager\n(goroutine, syncs DB every 1 min)"]
            AsynqClient["Asynq Client\n(enqueue)"]
        end

        subgraph services["Service layer"]
            Top10Svc["Top10ReadService"]
            AdminSvc["TaskScheduleAdminService"]
            FlixJob["FlixPatrolJob"]
        end

        subgraph clients["External clients"]
            Resty["Resty HTTP Client\n(timeout + retry)"]
            Colly["Colly Collector\n(async scraper)"]
            TMDB["TMDB Client\n(REST)"]
            JustWatch["JustWatch Client\n(GraphQL)"]
        end

        subgraph repo["Repository layer  (sqlc-generated)"]
            FlixRepo["FlixPatrolRepository"]
            ScheduleRepo["TaskScheduleRepository"]
            TaskRunRepo["TaskRunRepository"]
        end

        SQLite[("SQLite\n(WAL mode)\ndata/metareel.db")]
    end

    Redis[("Redis\n(Asynq queue)")]
    FlixPatrolSite["flixpatrol.com"]
    TMDBAPI["api.themoviedb.org"]
    JustWatchAPI["apis.justwatch.com\n(GraphQL)"]
    Client(["HTTP client\n(browser / curl)"])
    WebUI["web/dist\n(static SPA)"]

    Client -->|REST + docs request| Echo
    Echo --> MW --> Handler
    Echo -->|/docs + /openapi/*.yaml| OpenAPI
    Handler --> Top10Svc
    Echo -->|/mcp + API key| MCP
    MCP --> Top10Svc
    Handler --> AdminSvc
    AdminSvc --> AsynqClient
    AsynqClient -->|enqueue task| Redis

    Scheduler -->|reads schedules every 1 min| ScheduleRepo
    Scheduler -->|enqueues cron tasks| Redis
    Redis -->|dequeue| Worker
    Worker -->|route by task type| FlixJob

    Top10Svc --> FlixRepo
    FlixJob --> Colly
    FlixJob --> TMDB
    FlixJob --> JustWatch
    FlixJob --> FlixRepo
    FlixJob --> TaskRunRepo

    Colly -->|HTTP GET| FlixPatrolSite
    TMDB --> Resty -->|HTTPS| TMDBAPI
    JustWatch -->|GraphQL POST| JustWatchAPI

    FlixRepo --> SQLite
    ScheduleRepo --> SQLite
    TaskRunRepo --> SQLite

    Echo -.->|static fallback| WebUI
```

Gzip skips responses that are already compressed (`router.precompressed`):
backup downloads (`/api/v1/admin/backups/…`, `application/gzip`), disc
pictures (`/api/v1/disc-images/…`) and the `csv` / `letterboxd` export zips.
Compressing them again would only drop `Content-Length` and break `Range`
requests (resumed backup downloads). `NoStore` adds `Authorization, Cookie`
to `Vary` rather than replacing Gzip's `Accept-Encoding`.

---

## Startup & Initialization Flow

```mermaid
sequenceDiagram
    participant main
    participant config
    participant server
    participant SQLite
    participant Goose
    participant Redis
    participant AsynqWorker
    participant AsynqScheduler
    participant Echo

    main->>config: Load() — parse env / .env file
    main->>server: Run(ctx, cfg, log)

    server->>SQLite: repository.LockDatabase(DSN, shared) — <db>.lock; `metareel restore` needs it exclusively
    server->>SQLite: repository.Open(DSN)\nSetMaxOpenConns(1) — serialize writes
    server->>Goose: repository.Migrate() — apply pending goose migrations
    server->>Redis: asynq.NewClient(redisOpt)
    server->>Redis: asynq.NewServer(redisOpt, concurrency=10)

    Note over server: runtime.Build() wires all task dependencies
    server->>AsynqWorker: worker.Run(mux) — goroutine
    server->>AsynqScheduler: scheduler.NewPeriodicTaskManager()\n+ periodicManager.Run() — goroutine
    server->>Echo: echo.New() + router.Register() + httpServer.ListenAndServe() — goroutine

    Note over server: Block on SIGINT/SIGTERM or fatal goroutine error

    server->>AsynqScheduler: periodicManager.Shutdown()
    server->>AsynqWorker: worker.Shutdown()
    server->>Echo: httpServer.Shutdown(10s timeout)
    server->>SQLite: PRAGMA wal_checkpoint(FULL) then db.Close()
```

---

## Jobs

Every background job is an asynq task type run from a DB schedule
(`task_schedules.task_type`) or on demand (`POST /api/v1/admin/jobs/:type/run`,
`/backfill`, a schedule's run-now). `tasks.ForSchedule` builds the task and its
options for both paths; every task is enqueued with `asynq.Unique`, so the same
run can't be queued twice (409 from the API). asynq archives a task whose
last attempt failed and keeps its lock until it expires (the job's timeout),
so manual runs (`/jobs/:type/run`, a schedule's run-now, `/backfill`) first
delete an identical archived task (`enqueueUnique`, through the inspector)
and enqueue again; only a queued, running or retrying copy is a conflict. `handlers.Runner` records each
attempt in `task_runs` (status `started | succeeded | partial | failed`,
target counts, JSON `summary`) and `task_run_logs`, and posts an alert when the
last attempt fails (`ALERT_WEBHOOK_URL`). Ad-hoc runs have no `schedule_id`.

| Task type | Service | Notes |
|---|---|---|
| `flixpatrol.top10.scrape` | `FlixPatrolJob` | Charts only; tags the new TV rankings with seasons, enqueues `titles.enrich` for new titles and hourly re-checks for unpublished charts |
| `titles.enrich` | `TitleEnricher` (+ `TitleMatcher`) | Mapping sync (linked Netflix titles' mappings first), matching with backoff, RT via Wikidata then search (per TMDB title, backoff in `tmdb_titles.next_rt_at`), mapping sync; then seasons |
| `titles.metadata` | `TitleMetadataService` | TMDB details (incl. TV season lists, age certifications from `release_dates` / `content_ratings` and the logo from `images`) + watch providers with each offer's URL from JustWatch (`title_offers.go`), Wikidata IDs, films' Wikidata distributors (P750, `tmdb_titles.distributors`, monthly); then seasons |

A title the job never covers (never charted, not watchlisted, e.g. one opened
from Trending or search) gets its TMDB details on demand: the title overview
(`/titles/tmdb/{kind}/{id}`) fetches and stores them through
`TitleMetadataService.RefreshDetails` the first time it finds none, at most
once per title every 6 hours (shared by concurrent requests), so the page has
metadata and where to watch instead of a 404.
| `ratings.prewarm` | `RatingsService.Prewarm` | Charting titles' expired ratings |
| `netflix.top10.import` | `NetflixImporter.Run` | Netflix TSVs, matching of up to 400 due Netflix titles (mapping sync, Netflix IDs, Wikidata, JustWatch), seasons |
| `netflix.titles.match` | `NetflixImporter.RunMatch` | Netflix title matching backlog (or `title_ids`), Netflix IDs of up to 200 more titles, then seasons |
| `imdb.ratings.import` | `IMDbImporter` | IMDb `title.ratings.tsv.gz`; known IDs also go to `imdb_rating_history` when changed |
| `notifications.dispatch` | `PushService.Run` | Mobile push notifications (see [Push notifications](#push-notifications-servicepush_notifygo)); hourly, does nothing unless `PUSH_ENABLED` |
| `tracked.titles.refresh` | `TrackedTitleService.RefreshMetadata` | Genres, origin countries, original language and credits of `tracked_titles` rows that never charted and were cached without them (`genres IS NULL` or `credits_fetched_at IS NULL`), via `TitleDetails` (credits appended, one request per title, 250 ms apart); 1,000 a run; force refetches every uncharted row. Charted titles get theirs in `tmdb_titles` / `tmdb_credits` from the metadata and credits jobs |
| `venues.import` | `VenueImporter` | Cinemas from OpenStreetMap (see [Cinema import](#cinema-import-servicevenue_importgo)); run by hand, no schedule |
| `tmdb.credits.refresh` | `CreditsRefresher` | `tmdb_people` + `tmdb_credits` of every TMDB title: `/movie/{id}/credits`, or `/tv/{id}?append_to_response=aggregate_credits` (with `created_by` as Creator); keeps the top 25 cast and the jobs in `creditJobs` (TV: 10 per job by episodes); never-fetched first, again after 60 days (`tmdb_titles.credits_fetched_at`), 1,000 a run, 250 ms apart; each title replaced in one transaction |
| `tmdb.episodes.refresh` | `EpisodesRefresher` | `tmdb_episodes` of TV shows with a stored TMDB season list: seasons aired in the last 3 years, undated and the latest (`append_to_response=season/N`, 20 per request, 250 ms apart); due daily when an episode airs within -14..+60 days or a season starts within 30 days, weekly for returning statuses, else monthly (`tmdb_titles.episodes_fetched_at`); each fetched season replaced in one transaction |
| `wikipedia.pageviews.import` | `PageviewsImporter` | English Wikipedia daily user views (Wikimedia REST, `client.Wikimedia`) of titles with `tmdb_titles.enwiki_title`, since the last stored day (90 days first); 350 ms apart (200 requests/minute limit), `Retry-After` honoured on 429 |
| `netflix.engagement.import` | `NetflixEngagementImporter` | "What We Watched" `.xlsx` reports from `app_settings` `netflix.engagement.urls` (defaults in code; a run's `url` adds one), parsed by `internal/xlsx`; each period replaced in one transaction, rows linked by name to Netflix Top 10 titles / season titles |
| `tmdb.popularity.import` | `TMDBPopularityImporter` | TMDB daily ID exports (`movie_ids_MM_DD_YYYY.json.gz`, `tv_series_ids_…`): popularity of known TMDB titles into `tmdb_popularity_history`; yesterday's file until today's is out |
| `mapping.refresh` | `TitleMappingService.Refresh` | Queued by the mapping writer after mapping changes, and by `TitleFactsService` (`MappingWriter.QueueRefresh`) for chart rows without TMDB details (payload: `tmdb_refs`, `netflix_title_ids`; not unique): TMDB details (skipped if fetched within 24 h and an IMDb ID is known) + Wikidata IDs (titles never looked up; the metadata job rechecks the rest) of the TMDB titles now mapped to, seasons of the Netflix titles that changed or sit on those TMDB titles, ranking season tags. Run by hand (empty payload) it first runs a mapping sync |
| `maintenance` | `MaintenanceService` | Retention, stale-chart alerts, deletes `tmdb_people` without any `tmdb_credits` or `tracked_title_credits` left and expired / idle `sessions`, `PRAGMA optimize` |
| `backup.create` | `BackupService` | `VACUUM INTO` on a connection of its own (one read transaction: consistent, doesn't hold the writer) into a work dir inside `BACKUP_DIR`; empties `BackupCacheTables` (`imdb_ratings`, `task_run_logs`, `poster_colors`), `BackupSignedOutTables` (`sessions`, `ended_sessions`: no live sign-ins in an archive) and the `imdb.ratings` import marker, `VACUUM`; tars `manifest.json` + `metareel.db` + `MEDIA_DIR` (gzip), renames it into place, deletes archives beyond `BACKUP_KEEP`. Same code as `metareel backup`; restore is `service.Restore`, CLI only (see [data.md](data.md#backup-and-restore)) |

FlixPatrol fetches from every job go through one `flixpatrol.SerialFetcher`:
one page at a time, `SCRAPER_MIN_INTERVAL` apart.

"Then seasons" is `SeasonMapper.Refresh` (`service/seasons.go`): every Netflix
season title not fixed by hand is (re)mapped to a TMDB season number by
`ResolveNetflixSeason` (explicit "Season N" / "S N" / "Limited Series" →
TMDB season name → "Part / Volume / Chapter N" → TMDB season aired just
before it first charted, or before a date in the title → single-season show),
then FlixPatrol TV rankings whose chart did not name a season get one
(`rankings.season_source`): on Netflix charts the best-ranked mapped season of
the show in Netflix's Top 10 that week (country list, else global), otherwise
the latest TMDB season aired by that date. Admin fixes of a Netflix season or
title remap just that title (`RefreshTitle`).

Netflix titles are reviewed under `/api/v1/admin/netflix/titles` like
FlixPatrol titles: manual IDs lock a title (`match_status = manual`) and
rematch queues `netflix.titles.match` for it.

### TMDB mapping (`service/title_mapping*.go`, `service/netflix_ids.go`)

TMDB titles (`tmdb_titles`) are the hub of one mapping: `titles.kind` +
`tmdb_id` and `netflix_titles.tmdb_kind` + `tmdb_id` point at them
(`netflix_titles.kind` stays Netflix's list, which can differ). Each TMDB
title is the only home of external IDs: IMDb, Wikidata, RT, Metacritic,
Letterboxd, `netflix_id` (Wikidata P1874 / Tudum) and `justwatch_id`; titles
and Netflix titles read them through their mapping (the old per-title
columns are kept as `legacy_*` for one release, unread). Each ID has a
`*_source` column (`manual` > `tmdb` > `wikidata` > `match` > `netflix`), and every write
goes through one query (`saveTmdbIDs` → `SaveTmdbIDs`) that only replaces an
ID from the same or a weaker source: TMDB details, Wikidata, matching
(IDs a JustWatch match came with) and ratings (IDs found while fetching).
IMDb / Wikidata / RT IDs given by hand (FlixPatrol / Netflix title PATCH,
remap by IMDb or Wikidata ID) go to `TitleMappingService.SetManualIDs` as
`manual`; `""` clears one and hands it back to the next refresh. The RT
lookup (`titles.enrich`) works per TMDB title (`tmdb_titles.rt_attempts`,
`next_rt_at`), so manual titles get slugs too.
A Netflix title's own Netflix ID (Tudum) also becomes its TMDB title's while
that has none (source `netflix`, the weakest: any other source replaces it).
`MetadataRepository.SyncNetflixIDs` keeps these copies in step with the
Netflix titles' mappings (dropping a copy whose Netflix title moved away); it
runs in every `mapping.refresh` and after each Netflix ID pass. Netflix-ID
matching ignores copied IDs (they only repeat the title's own mapping);
`GET /titles/lookup?netflix=` finds them.
`GET /admin/data-quality` lists mapped titles whose deciding evidence came
with an IMDb ID other than their TMDB title's (`imdb_mismatches`, with the
evidence kind and source), and Netflix titles whose own Netflix ID differs
from their TMDB title's when that came from a stronger source than a copy
(`netflix_id_mismatches`; `other_title_has_id` marks a special or season of a
show whose own Netflix title has the ID; titles fixed by hand last).

**Evidence.** A title's mapping is computed, never copied
(`service/mapping_compute.go`). Writers store `mapping_evidence` — one row
per title and kind: `manual` (fixed by hand, possibly as unmapped),
`netflix_id` (a Netflix title's Netflix ID), `match` (automatic match, with
the IMDb ID it came with and, for Netflix, the FlixPatrol title it went
through). `computeMapping` takes the title's strongest evidence and that of
the titles directly linked to it (see Sharing): a fix by hand on the title
stands; otherwise the group's anchor wins (`match_source`
`flixpatrol_title` / `netflix_title` when it is another title's), else the
title's own evidence, else nothing (a title that had a mapping becomes
`pending`). Each write recomputes the titles it touches and their linked
titles in the same transaction, so withdrawing evidence (rematch, clear)
withdraws what was shared from it with no undo bookkeeping. Rematch without
clear deletes the `manual` evidence, so the title's own earlier match applies
again; a fix that is all the title has is kept as `match` evidence instead,
so the mapping stays until matching finds another.

**One writer.** Every change to `titles.tmdb_id` / `netflix_titles.tmdb_id`
goes through `MappingWriter` (`service/mapping_writer.go`) and its
repository methods (`repository/mapping_write_repo.go`): automatic matches,
Netflix-ID matches, admin fixes, rematch / clear, sharing over links,
withdrawing shared mappings and remaps. Each write records a
`mapping_events` row (action, TMDB title before / after, source, actor = job
type, `mapping.sync` or `admin`) in the same transaction
(`GET /admin/mapping-events`). Writes happen in a `MappingSession` per job or
request; the session collects the TMDB titles newly mapped to and the
Netflix titles that changed and, on `Flush`, queues one `mapping.refresh`
for them. Inline work stays database-only (evidence + sync); admin fixes also
fetch the target's TMDB details when none are stored, so the response shows
the title. Without a queue (tests), the refresh runs inline.

`TitleMappingService.Sync` (run by the matching jobs, admin fixes,
`mapping.refresh` and `POST /admin/mappings/sync`; database only):

1. **Links** (`title_links`): `ComputeTitleLinks` pairs a Netflix title with
   a FlixPatrol title of the same normalized name (chart or page name, with or
   without ": Season N") on Netflix's chart of the same list (Films ↔
   `movies`, TV ↔ `tv_shows`) in the same or an adjacent Netflix week.
2. **Sharing**: each title weighs only itself and the titles directly linked
   to it that are linked to nothing else (so a fix never spreads through an
   intermediary, and a Netflix title linked to a show and its same-name
   revival fills neither); the anchor of that set is a title fixed by hand, else a Netflix
   title mapped by its Netflix ID, else FlixPatrol's match, else Netflix's.
   A non-manual title takes the anchor's TMDB kind + ID (`match_source`
   `flixpatrol_title` / `netflix_title`). A set whose deciding tier disagrees
   is a conflict (counted in the sync report and listed under Mapping → TMDB mappings →
   Conflicts): each title keeps its own evidence. Sync recomputes every
   linked title (and titles that lost a link) from evidence; a title that
   loses a mapping it had taken is recorded as `unshare` and falls back to its
   own. Netflix titles that changed get their seasons remapped by the
   follow-up `mapping.refresh`.

Netflix title matching order (`NetflixImporter.matchTitles`): mapping sync →
Netflix IDs (`resolveNetflixIDs`: Tudum's Top 10 search by show title, an
item whose name — a season title for TV — list and a charted week agree;
season IDs → show ID through the public title page's redirect; Netflix ID →
TMDB via `tmdb_titles.netflix_id`, else Wikidata P1874) → a same-name
FlixPatrol title in the same list → Wikidata items with a Netflix ID by
English label (`pickWikidataNetflix`; a title with its own Netflix ID only
takes an item with that ID, so the 2010 film is not taken for the 2025
remake) → JustWatch's US Netflix catalogue (the
list's kind, then the other) → TMDB (`netflix_tmdb.go`: search the list's
kind, then the other; hits whose title or original title is the name, else
an alternative title of the top hits, released no later than the year it
first charted; the only one TMDB shows streaming on Netflix in any country,
or among several the only recent release: `tmdb_netflix`,
`tmdb_netflix_alt_title`) → a unique exact name in JustWatch US → mapping
sync. Before that, label matches (`wikidata_netflix`) that the title's own
Netflix ID contradicts (its TMDB title has another, non-copied Netflix ID)
are cleared through the mapping writer (`clear` event) and matched again
(`requeueContradicted`, `contradicted_label_matches` in the run summary).
IMDb / Wikidata IDs given by hand resolve to TMDB through TMDB's
`/find`, then Wikidata (`TitleMetadataService.ResolveExternalID`).

## Scrape Job Flow

```mermaid
sequenceDiagram
    participant Trigger as Scheduler / run-now / backfill
    participant Worker as FlixPatrolHandler
    participant Job as FlixPatrolJob
    participant FP as FlixPatrol (via FlareSolverr)
    participant DB as SQLite
    participant Q as asynq

    Trigger->>Worker: flixpatrol.top10.scrape {targets, backfill_days, recheck_hours | dates}
    Worker->>DB: task_runs (started)
    Job->>FP: fetcher health check (all targets fail fast if down)
    loop each target × date (gaps from the last backfill_days, then today; oldest first)
        Job->>DB: chart_snapshots for date? → skip if every category stored (both, or movies for store charts)
        Job->>FP: GET /top10/{provider}/{country}/{date}/
        alt same content as the previous stored date and re-check window open
            Note over Job: not_fresh: not stored
        else
            Job->>DB: EnsureTitle per entry (new titles: match_status pending)
            Job->>DB: SaveChart (one transaction: delete chart, insert ranks + season numbers, upsert chart_snapshots)
        end
        Note over Job: 3 consecutive fetch failures stop the remaining pages
    end
    Worker->>Q: titles.enrich {title_ids: new titles}
    Worker->>Q: re-check not_fresh targets in 1h (until recheck deadline)
    Worker->>DB: task_runs (succeeded | partial | failed, counts, per-target summary)
    Note over Worker: failed pages → error → asynq retry; stored charts are skipped
```

Store charts (`flixpatrol.IsStore`: `itunes`, the Apple TV Store) are the
buy / rent movie chart, scraped like a streaming service's page but movies only
(FlixPatrol has store TV charts for few countries). Their titles are often not
on streaming yet, so they stay out of everything that means "streaming":
`ChartEntries` without a provider, the all-provider Top 10 reads and the
release windows' first-chart evidence skip them; they are read by name.
`/providers` marks them `kind: store`, and the apps call the chart "Buy or
Rent". FlixPatrol sometimes links two films to one title page (both Grinch
films -> `the-grinch`) or a row to the wrong film.

**Apple feed check** (`service/apple_feed.go`, `client.ITunesRSS`). For the
current date only (the iTunes RSS feed `itunes.apple.com/{cc}/rss/topmovies`
has no history), the job reads Apple's top 25 for the country and pairs each
FlixPatrol row with a feed row within 4 ranks whose name holds every word of
FlixPatrol's. It changes a row in two cases:

- **repeated**: one FlixPatrol title at several ranks for different Apple films;
  the row that fits best keeps the title, the others become Apple's film;
- **year**: the title's known year (matched TMDB year, else the slug's) is more
  than 1 year off Apple's release year.

A changed row is stored under a feed title, slug `itunes-id<AppleID>-<year>`,
named as Apple names it; the matcher maps it like any title (with the year), and
`titles.enrich` skips the FlixPatrol page fetch for it. Ranks are never changed
(the feed is a different moment than FlixPatrol's day), and the chart keeps
FlixPatrol's content signature, so freshness and re-checks behave as before.
Each fix goes to the run log; the target result counts them in `feed_fixes`.
The check cannot fail the scrape: a feed error, timeout (20 s), empty feed,
panic, or a feed title that cannot be saved keeps FlixPatrol's row, with a
warning in the run log. Past dates and backfills are stored as FlixPatrol has them.

## Title Matching Flow (`titles.enrich`)

```mermaid
sequenceDiagram
    participant E as TitleEnricher
    participant DB as SQLite
    participant FP as FlixPatrol title page
    participant JW as JustWatch
    participant TMDB
    participant WD as Wikidata SPARQL
    participant RT as RT search index

    E->>DB: titles due (pending / unmatched past next_match_at) or given title_ids
    loop each title
        opt FlixPatrol page never read
            E->>FP: /title/{slug}/ → name, kind, premiere date, country (stored as fp_*)
        end
        E->>JW: urlV2 path, then popularTitles search (chart's country + service)
        alt no title + year match
            E->>TMDB: search movie / tv
        end
        E->>DB: SaveTitleMatch (matched, or unmatched with retry +1/+3/+7/+30 days)
        opt matched
            E->>TMDB: details + external IDs + watch providers (tmdb_titles, tmdb_watch_providers)
            E->>JW: offers of the title in every provider country (one aliased query) -> each provider's url
        end
    end
    E->>WD: one batch: RT / Metacritic / Letterboxd / IMDb IDs by TMDB ID
    E->>RT: search titles still without an RT slug
    E->>DB: SaveTitleRTAttempt (slug, or retry with the same backoff)
```

`manual` titles (fixed in the admin UI) are never changed by automation.
`POST /api/v1/admin/titles/:id/rematch` clears the backoff (and with
`clear: true`, the IDs) and queues the title.

## Webhooks (`service/webhooks.go`)

A loop in the server process (`WebhookService.Run`, every 30 s, stopped
before the database closes) follows two sources with cursors in
`app_settings`:

- `webhooks.cursor.charts`: `chart_snapshots.changed_at` (set when a chart is
  stored or its content changes). Each pass re-reads charts changed up to 2
  minutes before the cursor (a re-scraped chart keeps its row id and gets its
  new `changed_at` when its transaction commits, possibly behind a cursor a
  concurrent pass already moved); repeats are dropped by event id
  (`UNIQUE(webhook_id, event_id)`). The re-read pages by (`changed_at`, id)
  (`ListChartsChangedAfter`), skips charts the dispatcher already handled (an
  in-memory id -> `changed_at` set for the lookback; empty after a restart)
  and turns at most 500 charts into events per pass. The cursor is the newest
  handled `changed_at`, so thousands of charts sharing one timestamp (a bulk
  import) are worked through over a few passes instead of stalling the
  cursor. A chart the read API rejects (e.g. an unknown country) yields no
  events rather than failing the pass. Charts at or before
  `webhooks.cursor.charts_floor` (where following started: time and highest
  row id) are never sent, so a first start doesn't replay history. Each chart
  is read through `Top10ReadService` and yields `chart.updated` plus
  `title.entered` (no `previous_rank`) and `title.number_one` (rank 1, not 1
  before); title events are keyed by chart and title, so a re-scrape doesn't
  repeat them.
- `webhooks.cursor.offers`: `watch_provider_events.id` →
  `availability.added` / `availability.removed`.
- `title.breakout`: when a pass queued events for charts of the current chart
  date or the two before it, and a webhook subscribes to the type,
  `BreakoutService` computes breakouts (defaults) for each such date and the
  day before; titles that are breakouts on the date but weren't the day before
  are queued, keyed by title and date. A title that keeps rising is announced
  once; a backfill of older dates announces nothing.

Events are queued in `webhook_deliveries` for each enabled webhook
subscribed to the type, then POSTed (10 s timeout, no redirects, no proxy,
response read up to 300 bytes for the error) with an HMAC-SHA256 signature.
The dialer checks every resolved address (`webhookDialControl`, so DNS
rebinding is covered): no link-local, multicast, unspecified or broadcast
addresses, loopback only with `WEBHOOK_ALLOW_LOOPBACK`. A receiver that
can't be reached is skipped for the rest of the pass. Failures
back off 1 m, 5 m, 30 m, 2 h, 12 h, then fail; finished deliveries older
than 30 days are pruned hourly. Errors never include the URL (it may carry
tokens) or the secret, which is stored in `webhooks.secret` (it is needed to
sign) and only returned when created or rotated.

CORS headers are only sent for the public API (the `Skipper` in
`router.Register`); the admin group runs `handler.SameOriginWrites`, which
refuses non-GET requests a browser marks as cross-site (`Sec-Fetch-Site`
other than same-origin / none, or an `Origin` whose host is not the request's
`Host` / `X-Forwarded-Host`, the latter only from `SERVER_TRUSTED_PROXIES`:
`handler.TrustForwarded`, an `e.Pre` middleware, deletes forwarded host /
scheme headers from every other peer; or whose scheme is not the request's,
`handler.effectiveScheme`: https over TLS or with a trusted
`X-Forwarded-Proto: https`, else http, the same rule that makes session
cookies `Secure`), so pages on other sites can't drive the
admin API (open, or signed in with a SameSite=Strict cookie); clients without
those headers (curl) pass. Forwarded values are read leftmost-first across
every header line, skipping blank entries, so a trusted proxy must overwrite
or strip the client's own `X-Forwarded-Host` / `-Proto` rather than append to
them.

## Push notifications (`service/push_notify.go`)

The mobile app registers its Expo push token with `PUT /me/devices`
(`user_devices`, tied to the registering session: signing out deletes the
session and the device with it). `notifications.dispatch` (hourly at :15)
then:

1. Fetches receipts for tickets older than 15 minutes (`push_tickets`; Expo
   keeps them about a day) and disables devices reported
   `DeviceNotRegistered`.
2. Reads `watch_provider_events` after its own cursor
   (`notifications.cursor.offers` in `app_settings`; the first run only sets
   it, so history is never sent), 500 at a time.
3. For each title that was `added` as `flatrate`, `free` or `ads`, finds users
   with it on their watchlist and an active device, whose preferences have
   `notify_watchlist_arrivals`, the event's `country`, and the provider among
   their `services` (any provider when they list none).
4. Records `(user, watchlist_arrival, kind:id)` in `notification_log` (so each
   title is announced once per user) and sends "Now on <service>" to every
   device through `client.ExpoPush` (100 per request), with `data.url` =
   `/title/<kind>/<id>` for the app to open and Android channel `arrivals`.
   If a request fails, that batch's log rows are removed and the cursor stays,
   so the next run retries.

Re-registering a token that belongs to another user moves the device to
the caller: that is how a phone switches accounts, and tokens are never
returned by the API, so taking over someone's device needs their token from
elsewhere (accepted).

Arrivals only exist for titles whose watch providers are refreshed: the
`titles.metadata` candidates include every watchlisted title on the short
window, ranked after titles that are actually charting so a long watchlist
can't crowd them out of a run. Push and access tokens never reach logs or
errors; Expo's error messages quote the push token, so only error codes are
kept.

## Letterboxd links (`client/letterboxd.go`)

`GET /titles/lookup?letterboxd=` (the mobile app's share sheet) resolves a
`boxd.it` short link or a `letterboxd.com` film / review URL: redirects are
followed by hand (at most 3, only to boxd.it or letterboxd.com), the film slug
is read from the path, and the film page's `data-tmdb-id` / `data-tmdb-type`
give the TMDB title. A plain GET, no cookies, no challenge handling: anything
but a 200 is an upstream error (502) and the app falls back to a title search.
Answers are cached in memory (a day; a link that isn't a film or has no TMDB
id for an hour).

## Title search (`service/search.go`)

`GET /search` matches the names of every mapped TMDB title (TMDB title and
original title, FlixPatrol chart / page names, Netflix Top 10 names) from an
in-memory index: names folded (lowercase, accents removed, `&` → and,
punctuation → spaces) and split into words. The index is rebuilt when
`SearchIndexStamp` (counts and latest updates of `tmdb_titles`, `titles`,
`netflix_titles`, the newest chart and Netflix week) changes, checked at most
every 30 s; the rebuild is not cancelled with the triggering request and a
failed rebuild keeps the old index. Queries are capped at 200 bytes and 8
words, and scoring stops when the request is cancelled. Scores: whole name 100, prefix 85, all query words starting words
in order 70 / any order 60, substring 40; ties go to the most recently
charted title.

## Mapping review queue (`service/mapping_review.go`)

`GET /admin/mappings/review` (Mapping → Review queue) scores every automatic
mapping (FlixPatrol and Netflix titles not fixed by hand) 0–100 by how
likely it is wrong and lists the riskiest first (default `min_risk=25`;
`subject`, `reason` filters). Signals add up: the match source's base risk
(`sourceRisk`: 0 for a FlixPatrol title page path or a Netflix ID, up to 35
for a unique-name fallback; ≥ 20 shows as `weak_source`), `not_on_provider`
(+35: TMDB lists no offer of the service it charted on, in any country and
form — only checked when it charted there within 60 days before the offers
were fetched, since titles leave services; `providerOffers` maps FlixPatrol
providers to TMDB provider IDs), `released_later` (+40: TMDB release year
after it first charted), `imdb_mismatch` (+30: the match came with another
IMDb ID), `year_mismatch` (+25: films whose FlixPatrol premiere year is more
than a year off), `no_offers` (+15), `name_differs` (+15: the chart name,
without season suffixes, neither is nor contains TMDB's title), `no_details`
(+5). Computed on request; nothing is stored.

Each queue row has two one-click fixes in the admin UI: **Looks right** saves
the current TMDB title by hand, and **Find fix** loads
`GET /admin/mappings/review/{subject}/{id}/suggestions`
(`service/mapping_review_fix.go`), then **Use this** saves a suggestion by
hand. Both saves use the title / Netflix title PATCH, so the title leaves
the queue. Suggestions come from a live JustWatch + TMDB search of the name
(and its base without a season) in both kinds, scored on the same signals
as the queue; the best five are checked for an offer of the charted service.
Calls run one at a time with searches 500 ms apart (up to 8 searches and 5
offer lookups each), results without search errors are kept for 5 minutes,
and only numeric TMDB IDs are suggested.

### Golden mappings (`service/golden_mappings_test.go`)

`testdata/golden_mappings/cases.json` holds chart titles that were hard to
map (each fixed or confirmed by hand on the deployed instance), and
`http.json` holds the JustWatch and TMDB responses recorded for them. The
test runs `TitleMatcher.Match` (FlixPatrol) and the Netflix TMDB step against
the recordings. Each case must reach its `want`, or match its `known_miss`
(the current wrong or missing result, with why), so any change in matching
shows up. After a matcher change, or to add a case, re-record with
`GOLDEN_RECORD=1 TMDB_API_KEY=... go test -run TestGoldenMappings ./internal/service/`,
which makes live requests and drops `api_key` from the recorded keys.

## Title origins (`service/origins.go`)

`ClassifyOrigin(provider, movie, metadata)` says where a title on a
service's chart comes from; it runs at read time (chart entries' `origin`,
`GET /analytics/origins`), so rule changes apply to every stored chart.
`mediaGroups` lists each media group with the FlixPatrol providers it owns,
their own original brands, its other studios / channels, whether it is a
theatrical major, and the year its streaming originals start. Brands match
whole names ignoring case, or a prefix when they end in `*`.

0. **original (Netflix)** — on Netflix charts, a title with
   `tmdb_titles.netflix_premiere` (Netflix's engagement reports give a
   release date for Netflix-branded titles only, including regional
   exclusives such as some Korean dramas and WWE Raw); set by
   `netflix.engagement.import` from report rows linked to Netflix Top 10
   titles, or by a unique name of the right kind with a fitting year
   (`markOriginals`). Elsewhere it makes Netflix the owner when nothing else
   does.
1. **original** — TV: one of the service's own networks (TMDB `networks`,
   e.g. HBO / Max on hbo-max); films (and shows without networks): the
   service's studio among the production companies (Amazon MGM Studios,
   Apple Studios); films: the service among the Wikidata distributors, no
   other distributor a major studio or another streamer, released no
   earlier than the group's originals (Wikidata also lists streamers that
   carry licensed films, e.g. Netflix on Jumanji).
2. Otherwise the **owner** is the first group matching the networks (TV),
   then the production companies, then the distributors (studios only).
   Same group as the provider → **in_house**; another or none →
   **licensed**.
3. **unknown** — no metadata, a provider without rules, or no owner and no
   decisive source (no network for a show, no Wikidata distributors for a
   film): metareel does not guess "licensed".

Known limits: non-Netflix originals with no Wikidata distributors come out
unknown (Netflix's are covered by its engagement reports once a report
lists them, up to six months after release); co-productions take the first
recognised company (Spider-Man on Disney+ counts as Marvel's); regional
"originals" licensed from a local network are licensed.

## Episodes, calendar and release patterns (`service/episodes.go`, `service/analytics_release_patterns.go`)

`tmdb.episodes.refresh` stores TMDB episodes (`tmdb_episodes`) of the TV
shows that have a TMDB season list (charting shows and Netflix Top 10
titles), so only shows metareel knows are covered. Air dates are TMDB's,
usually the original network or service release, not per country.

- `GET /api/v1/calendar/{country}` joins episodes airing in the range with the
  show's current subscription / free / ads offers in that country
  (`tmdb_watch_providers`), one entry per show, season and date.
- `GET /api/v1/analytics/release-patterns` classifies seasons by their release
  dates (`classifyRelease`: one date = binge; 2-4 dates averaging 2+ episodes =
  batch; otherwise by the median gap: 5-9 days weekly, at most 2 daily, else
  irregular) and measures each season x chart run over the window after the
  premiere from `rankings` (tagged with the season, or untagged), counting a
  chart only when `chart_snapshots` cover the whole window.

## Cinema import (`service/venue_import.go`)

`venues.import` reads every `amenity=cinema` node, way and relation of a
country from an Overpass API instance (`client/overpass.go`, one query per
country, `out center tags`, 5 s apart; a 429/504 or a timed-out query is
retried twice, 30 s apart). Each becomes a venue: `name` (`name:en` when the
name has no Latin letters), `brand` as chain, `addr:*`, the element's
coordinates, the IANA zone at them (`tzf`, embedded boundaries, no network)
and `start_date` / `opening_date` when it is a full date. Unnamed and
`access=private|no` elements are skipped; one cinema mapped as a node and its
building (same name within 150 m) is imported once. The address is
`addr:full`, else the house number with `addr:street` (or `addr:place`, for
addresses without a street). A cinema with no address of its own (often a
point inside a mall or building) borrows one: a query, only when needed,
returns addressed features within 75 m of such cinemas and the addressed
ways and relations they sit inside (`is_in`); the nearest point within 75 m
wins, else the nearest area within 300 m, and its city and state come along
when the cinema has none. `addr:postcode` is kept (migration 39, `venues.postcode`,
tidied to single spaces and upper case) and borrowed with an address. A
cinema with a postcode but no city or state takes the ones most often named
with that postcode by the country's other cinemas and the nearby addressed
features (none on a tie); a US ZIP also gives the state from its first three
digits (`venue_postcode.go`; no such table for India, whose PIN prefixes
cross state lines). Hand-entered venues get the state from a US ZIP the same
way. A cinema still without a city takes the nearest `place=city|town` node
within 20 km (another query, only when needed).

Matching, in order: `venue_refs` `osm_id` (`node/123`); the `wikidata` tag
against a venue's `wikidata_id` (ignored when several cinemas carry the same
ID, or it equals `brand:wikidata`: that is the chain's); the same normalised
name within 300 m, or in the same city for a venue without coordinates, when
exactly one venue qualifies. Matches only fill empty fields
(`FillVenueBlanks`) and gain the refs they lack (`AddVenueRefIfFree`, which
never moves a ref held by another venue); everything else is created. Nothing
is deleted: a cinema gone from OSM is counted (`gone`) and kept, since watches
may point at it. Each country is written in one transaction; a failing
country is reported and the others still run.

Historic cinemas follow, per country (`venue_import_historic.go`, skipped
with a warning if Wikidata fails): Wikidata's closed cinemas
(`client/wikidata_api.go`), found with the action API's search
(`haswbstatement:P31=Q41253 haswbstatement:P17=<country>` plus state of use
permanently closed or demolished, or a dissolved date; read oldest-first and
newest-first because search stops at 10,000) and fetched with
`wbgetentities`, 50 at a time. SPARQL was tried first and times out on a
country this size. Each needs a name and coordinates; it gets the address
(P6375), the nearest town, the zone, `opened_on`/`closed_on` when the date is
to the day (P1619 or P571; P3999 or P576), and year- or month-precision dates
and "demolished" in the note. It matches a venue holding its Wikidata ID, or
one of the same name nearby without one; a match OSM shows open only gains
the opening date and address, so a rebuilt or reopened cinema is never
closed. Unmatched ones are created `closed`.

Venue search (`ListVenues`) matches up to four words, each anywhere in the
name, chain, city, address or postcode, and ranks names starting with the first word
first, then open cinemas before closed ones. The user app's picker includes
closed cinemas.

Merging (`POST /admin/venues/{id}/merge`, `repository/venue_merge_repo.go`)
folds a duplicate into the cinema kept in one transaction: watches, screens
and former names move, the duplicate's name becomes a former name (to its
closed_on), its refs move unless the kept venue has one of that source,
`replaced_by_venue_id` pointers move, empty fields are filled from it, and it
is deleted. Watches keep their `venue_name_at_watch`.

## Venue ownership (`service/tracking_venues.go`)

Venues are shared, but changes are owned: `CreateVenue` records the caller in
`venues.created_by`, and every change (venue, screens, former names, delete)
goes through `editableVenue`, which allows it for that user or an admin and
returns `ErrVenueNotYours` (403) otherwise. The handler builds the
`service.VenueEditor` from the principal: admin role, or any request through
the admin API (`AdminAuth` marks it), may change every venue. Venue reads set
`can_edit` per caller so `app/` hides "Add a screen" on someone else's cinema.
Imported venues and rows from before ownership have `created_by` NULL and are
admin-only; deleting a user sets it NULL (`ON DELETE SET NULL`).

## Cinema subscriptions (`service/tracking_subscriptions.go`)

`cinema_subscriptions` (migration 35) holds a user's plans: name, chain,
price per `month` or `year` in minor units with a currency, `started_on`
(first billing day) and `ended_on`. Migration 38 adds its history:
`cinema_subscription_periods` (runs: cancelling and resubscribing leaves a
gap between two periods; only the last may be open, and they may not
overlap) and `cinema_subscription_prices` (a price from each date; the
earliest also covers bills before its date). The plan's `started_on`,
`ended_on` and `price_minor` are kept in step as a summary (first start, last
end, the price in effect today). The API takes `periods` and `prices`; a
client that omits them edits the stored history through the summary fields
(the first start, the last end, today's price). A watch has `subscription_id` (only the
user's own plan; checked on write) and `face_value_minor`, what the ticket
would have cost; `price_minor` stays what was paid (an upcharge).
`GET /me/subscriptions/savings` works it out on read: each run bills on its
start day and each month or year after it (clamped to month ends) up to
today or its end, at the price in effect on each bill day, and the gaps
between runs bill nothing; covered watches in the plan's currency are valued at their face
value or the median single ticket paid at the plan's chain (venue chain or
name containing it), else at any cinema, in that currency; savings = value -
bills - extras paid on covered watches. The what-if sums the last 12 months
of paid tickets at each well-known plan's chain. No currency conversion.

## Credits and people (`service/credits.go`)

`GET /api/v1/titles/tmdb/{kind}/{id}/credits` reads the stored credits; a
title with none stored (or one metareel doesn't know) gets the same
selection (`keepCredits`) live from TMDB, cached in memory with the people
(`tmdbCache`: 12 hours, misses an hour, 1,000 entries each), `source: tmdb`.
`GET /api/v1/me/people/search` is TMDB's person search, for the user app's
search palette.
`GET /api/v1/titles/trending` and `GET /api/v1/titles/in-cinemas/{country}`
(`service/title_lists.go`) are TMDB's `/trending/{kind}/day` and
`/movie/now_playing?region=`, asked live for the home screens' Trending and In
cinemas rows and kept in memory for 30 minutes per list and country (a failed
refresh serves the last list). Nothing is stored. Each response adds the
`season_count` of shows with stored TMDB details (one batch read of
`tmdb_titles`, on a copy so the cached list is never changed). The apps' Top 10 badge needs
no endpoint of its own: one `/top10/{country}` per country (every service's
latest charts, ~12 KB gzipped) is cached and matched locally.
`GET /api/v1/people/{id}` lists a person's credited titles with each title's
FlixPatrol record (`ListPersonChartStats`, all stored charts), and adds their
TMDB profile and filmography (`service/credits_person.go`): one
`/person/{id}?append_to_response=combined_credits,external_ids` request,
merged to one entry per title, kept in memory for 12 hours (a miss for an
hour; at most 1,000 people; concurrent requests for one person share a fetch).
Nothing of it is stored. A TMDB failure leaves `details` null with
`details_status: unavailable` for a person metareel has credits for, and is a
502 for one it doesn't; a person known only to TMDB is still returned.
With `seasons=true` (`service/credits_person_seasons.go`) each TV show of the
filmography is fetched as `/tv/{id}?append_to_response=season/0/aggregate_credits,...,season/19/aggregate_credits`
(one request per 20 seasons, up to 60; aggregate credits include guest stars),
and the person's roles and episode counts per season become
`filmography_seasons`. Shows are cached for 12 hours (at most 300) and shared
by everyone credited on them; a request looks up at most 40 shows (most
episodes first; `seasons_limit` up to 100), 6 at a time within 25 seconds,
and says `partial` when it skipped or failed some; those show IDs are in
`seasons_skipped`. Each season lists `credits`, one per role from the
aggregate credits (cast `roles[]`, crew `jobs[]`) with its own episode count;
shows TMDB has (or doesn't have) without credits of the person are in
`filmography_shows_without_seasons`. TMDB's `/credit/{id}` is not used: its
season list is incomplete for regular cast.
`GET /api/v1/analytics/people` sums each title's chart points in the range
(`ChartEntries` with the usual filters) and credits them in full to every
person credited in the role (actors: billing order under 10), once per
person and title.

## Release windows (`service/release_dates.go`)

`titles.metadata` already asks TMDB for `release_dates` with every movie's
details; `SaveDetails` now keeps the earliest date of each type per country in
`tmdb_release_dates` (replacing the movie's rows). TMDB has no streaming
type, so the streaming arrival per country is observed, as the earlier of:

- the first `added` subscription / free / ads offer in `watch_provider_events`
  (seen at a metadata refresh, so up to a few days late; offers already there
  at a title's first refresh have no event);
- the movie's first FlixPatrol streaming chart day (not a store chart) in the country, when that chart was
  stored on at least 80% of the 14 days before (not the chart's first days or
  right after a gap).

Observations before the theatrical release are ignored. Windows start at the
wide theatrical date (type 3), else the limited one (type 2).
`GET /api/v1/titles/tmdb/movie/{id}/releases` shows one movie per country;
`GET /api/v1/analytics/release-windows` sums up the movies released in theaters
in a country in a range.

## MCP server (`internal/mcpserver`)

A second front end to the read services, beside `internal/handler`: the Model
Context Protocol for AI agents, on the official Go SDK
(`github.com/modelcontextprotocol/go-sdk`). `router.registerMCP` builds it from
the same `Handler`'s services and mounts it at `/mcp` when `MCP_ENABLED`
(default on).

- **Tools call services, never routes.** Each tool has typed input (its JSON
  Schema inferred from the struct, enums added in `addTool`) and typed output
  (service response types, with list caps and a `truncated` flag). Tools are
  task-shaped, not one per route: 15 tools over the ~60 read routes (the map
  is in `docs/api.md`). Logic a handler and a tool both need lives in the
  service (`TitleOverviewService.LookupAny`, `ChartsService.Changes`' default
  window, `DiscoverService.Rotation`'s subscribed-ID checks); chart rows get
  `TitleFactsService.FillWith` as the chart handlers do.
- **Auth.** `auth.RequireBearerToken` with a verifier that calls
  `AuthService.Authenticate` with the token as an API key, so keys, digests,
  last-use tracking and the per-key rate limit are the public API's. Session
  tokens are refused: v1 serves shared data only (`RequireUser` keeps `/me`
  for people). `X-API-Key` is copied to `Authorization` first; a rate-limited
  key is passed through marked and answered 429 by `rateLimited` (the SDK
  middleware can only answer 401/403/400/500). The router passes the client IP
  (through trusted proxies) for the per-IP limits.
- **Transport.** Streamable HTTP, stateless and JSON-only: every request is a
  complete POST/response, so it fits the server's read/write timeouts and needs
  no session store. `limitCalls` gives each `tools/call` a context deadline of
  `SERVER_WRITE_TIMEOUT` and logs it (`MCP_TOOL_CALL`: tool, key id/name,
  latency). The SDK's DNS-rebinding guard is off because every request needs a
  key (a reverse proxy on the same host would otherwise get 403).
- **Errors.** `toolError` mirrors `writeData`: validation, not-found and
  upstream errors keep their text; anything else is logged and reported as
  `internal error`. Results over 256 KB are refused with a hint to narrow the
  query.
- **Digest.** `get_digest` calls `DigestService.Digest` (`service/digest.go`),
  which combines what the chart, breakout, availability, calendar and release
  services read into one bounded response: one `ChartEntries` read per
  provider filter over the window and the window before it (at most 62 days),
  `BreakoutService` over the window, the grouped
  `SummarizeWatchProviderEvents` query (one row per title and event, so a
  week's thousands of offer events cost one indexed scan, not a page of raw
  events), `CalendarService`, stored theatrical release dates and, when asked
  for, live JustWatch lists in parallel under their own 6 s timeout. Titles
  are filled with stored year and ratings in one `FillWith`. A worldwide
  31-day digest over ~300k chart rows takes about 0.6 s
  (`TestDigestLargeDatabase`).
- **Prompts.** `registerPrompts` (`prompts.go`) adds report templates
  (`weekly_top10_digest`, `new_on_streaming`, `title_report`,
  `market_snapshot`). A prompt reads no data: its handler checks the
  arguments (known countries, dates within get_digest's range, list sizes)
  and returns one user message naming the tools to call with concrete inputs
  and the markdown to write. `limitCalls` logs each `prompts/get`
  (`MCP_PROMPT_GET`).
- **Later.** Per-user tools behind user tokens. Push stays with webhooks.

## Static UI routes

`registerStatic` serves two SPAs, with paths relative to the working
directory (echo binds its filesystem root at `echo.New()`, so `c.File` never
resolves an absolute path):

- **Admin console** from `UI_STATIC_DIR` (`web/dist`) on `/admin` and
  `/admin/*`. It is built with Vite `base: '/admin/'`, so its assets are
  `/admin/assets/...`; any other path under `/admin` loads its `index.html`
  (hash router).
- **User app** from `APP_STATIC_DIR` (`app/dist`) on the `/*` catch-all: real
  files are served as they are, anything else loads its `index.html` (hash
  router). Without a user app build, `/` redirects to `/admin/`.

Caching follows Vite's output: files under `assets/` are named by content hash,
so they're sent with `Cache-Control: public, max-age=31536000, immutable`;
`index.html` (and every fallback to it) gets `no-cache`, so a new build is
picked up on the next load. A missing `assets/` file is a 404, not
`index.html`, so a tab still running an older build fails to load an old chunk
cleanly. The user app loads each page except Home as its own chunk
(`app/src/lib/pages.svelte.js`), fetches a page's chunk when you point at, focus
or touch a link to it (plus Title and Charts when idle after sign-in), and shows a
"Try again / Reload" message when a chunk can't be fetched.

`filepath.Clean("/"+param)` keeps every lookup inside its app directory (`..`
can't climb out); `internal/router/static_test.go` covers both apps, the
fallbacks, caching headers and traversal.

The user app (`app/`) calls the public routes and `/api/v1/me` with the
session cookie set by `/api/v1/auth/login`, so it needs a signed-in user and
never holds an API key. Its view model joins three things client-side: the
Top 10 (which carries `poster_path`), the batch ratings endpoint, and the
user's `/me/titles` map. Chart screens therefore cost a fixed handful of
requests, not one per title. The Watchlist page reads that same map (so a
toggle anywhere shows at once) plus one `/me/watchlist/insights` call; the
Diary pages `/me/watches` by cursor and groups by `watched_on`, never
`ended_at`. The Library page is the same map filtered and sorted client-side;
its menu writes status and favourite with `PUT /me/titles/{kind}/{id}` and
clears them with `DELETE` (watches stay; a title with none leaves the map).
Stats makes two calls per year (`/me/stats/year`, `/me/stats/ratings` for that
calendar year) and joins posters from the map; panels with no data behind them
(people before credits are fetched, spend without ticket prices) are left out
rather than shown empty, and amounts are never converted between currencies.
The log dialog builds the whole `WatchInput`, context included. Because
`PUT /me/watches/{id}` replaces a watch and the diary list returns a slimmer
watch (no seat, fees, picture fields), editing first fetches
`GET /me/watches/{id}` and keeps Save disabled until it has; a watch is
re-expressed in the zone it was filed in, so an untouched save changes only
`updated_at`. Times are entered as wall time in one zone -- the chosen
cinema's (`venues.timezone`), else the watch's own `tz`, else the browser's
-- converted to an instant client-side and sent with that `tz`. Amounts are
typed in major units and sent as minor units using the currency's fraction
digits (`Intl.NumberFormat`). Streaming services are stored by name
(`provider_name`), suggested from `/services/{country}`; a stored
`provider_id` is kept only while the name is unchanged.
Home media reuses the format taxonomy: categories `disc` (`dvd`, `blu-ray`,
`uhd-blu-ray`) and `label` (Criterion, Arrow Video, …; migration 33, which
also adds common cinema formats). A physical-media watch carries its disc and
label as formats, so they get admin-managed logos and show on the diary and
in Stats like cinema formats; `media` is still set (`bluray_4k`, `bluray`,
`dvd`, or VHS / file / print without a disc format) so older readers keep
working. The console's Cinemas page edits venues through admin copies of the
`/me/venues` routes; the same rules apply (watches snapshot the name and
city; a venue with watches is closed, not deleted).
`GET /me/venues/nearby` (`TrackingService.NearbyVenues`) computes a
latitude/longitude box around the point (every longitude near the poles or
across the antimeridian), lists up to 5,000 cinemas in it through the
`idx_venues_lat_lon` index (`ListVenuesInBox`, with the caller's watch count
and latest watch there), then computes haversine distances in Go, keeps those
within the radius and sorts them; a cinema the user has watched at counts as
250 m closer. The request logger (`handler.RequestLogger`, echo's default
with `redactURI`) logs `lat` and `lon` as `REDACTED`. Every 500 is written
through `handler.InternalError`, which keeps the error on the request so its
`REQUEST_ERROR` line (level error, with the request id) says what failed; the
client gets only `internal server error`. Admins can upload format
logos in bulk: the console matches each file to a format by its name
(`<slug>.<ext>`). Logo files are not kept in the repo (they are trademarks); they live only in the database once uploaded.

Premium-format logos are uploaded in the console (Premium formats) as the
raw image to `PUT /admin/watch-formats/{id}/logo` and kept in SQLite
(`watch_format_logos`, migration 32), so they're backed up with everything
else. The type comes from the bytes (`logoType`): PNG, JPEG, WebP or GIF by
signature, with the dimensions read from the header and capped (a small file
must not decode to a huge bitmap in every viewer's browser), or an SVG that
`checkSVG` parses and allow-lists. It must be UTF-8 (UTF-16 or another
charset could hide markup), have no DOCTYPE internal subset or stylesheet
instruction, and use only drawing elements (plus `<style>`), matched on local
name so a namespace prefix can't smuggle a `script`; editor bookkeeping
(Inkscape, Sodipodi, RDF metadata) is skipped, but an SVG or XHTML element
hidden inside it is still checked. Attributes are checked after the parser
decodes character references: no `on*`, and `href`/`url()` only to `#` ids.
CSS (in `<style>` or `style`) may not use `@`-rules, escapes or outside
`url()`s. The allow-list is one layer; the sandboxing CSP and `<img>`-only
rendering are the others. `watch_formats.
logo_version` (a content hash) is put into every format's `logo_url`, so a
logo URL is immutable and a new upload is a new URL; `GET /formats/{slug}/
logo` sends `Cache-Control: immutable` only for the current version, plus a
sandboxing CSP and nosniff, so even an SVG opened directly can't run
anything. The route sits in `registerReadRoutes`: the user app loads it
under `/api/v1` with its session, the console under `/api/v1/admin` (list,
create and update responses there rewrite `logo_url` to that copy). The ETag
middleware keeps a `Cache-Control` a handler set only when it is `private`
or `no-store`, so nothing on the keyed API can become shared-cacheable. The apps draw logos on
a dark plate; `watch_formats.logo_display` (migration 34) says whether to show
a logo in its colours or `mono` (clients draw it white with a CSS filter; the
file is unchanged). The console sets `mono` after an upload when 40% or more of
the logo's visible pixels are dark and its corners are transparent, measuring
an SVG with its `<foreignObject>` removed (Chrome won't read pixels back from
one that has it). PNG and single-frame GIF uploads have fully transparent edges
trimmed server-side (`trimTransparent`, re-encoded as PNG). `checkSVG` accepts
Illustrator exports: an internal DTD subset of plain URL-valued entities (its
namespace declarations, fed to the parser), `<switch>`, Adobe's namespaces as
editor data, and a `<foreignObject>` whose contents are only editor data or
drawing elements; a `<style>` inside skipped content is refused.
Discover reads the three `/discover/:country/*` routes. The page loads
`/rotation` once (with the user's `services` preference as `subscribed`) and
shares its services: their `provider_ids` map plan and channel offers
("HBO Max Amazon Channel") to the service you'd pay for, on every tab, with a
name-tidying fallback for providers outside the main services. Hidden gems
fetches the best 200 once and filters client-side, so filters are instant
and the per-service tally shows what each service would leave.
Settings splits what follows the user from what belongs to a device.
Preferences are one JSON object per user in `user_preferences` (validated in
`validPreferences`, so a new key needs no table rebuild). Their ETag is a
hash of the stored JSON; `If-Match` writes and every PATCH save through a
compare-and-swap on that JSON (`SaveUserPreferencesIf`: an UPDATE ... WHERE
data = the JSON read, or an insert when there was none), so two devices can't
overwrite each other; a PATCH without `If-Match` re-reads and retries up to 5
times. The
app loads them after the reference lists and applies the default
country/service only on a browser that has none of its own, so the top-bar
pickers keep working per device. `ShowQueue` uses `stale_days` when the
request has none. The theme stays in `localStorage`. Account routes reuse the
session and user services: `CheckPassword` verifies the current password
under the sign-in rate limit, `ChangeOwnPassword` ends the user's other
sessions, and `RevokeForUser` refuses ids that aren't the caller's, so one
user can never end another's session.
Search queries both search endpoints in parallel (debounced, older
requests aborted) and drops TMDB hits already listed as charted; an ID or link
skips text search and goes to `/titles/lookup`, which only knows titles in
metareel's catalogue.

## Admin console scope

The admin console is for operations: overview, mapping, data health,
schedules and runs, premium formats, cinemas, settings, API keys, backups and
users. The chart and analytics views (Top 10 charts, leaderboards, movers,
breakouts, Netflix Top 10, trends, patterns, people, discovery, new & upcoming
and the episode calendar) live only in the user app, which reads the public
routes with its session; the console's sidebar links to them, and its old
`#/top10`, `#/insights` and `#/releases` URLs redirect there. The title
drawers keep their Timeline, Credits and Releases tabs (credits link to the
person's page in the user app). The admin copies of the read routes stay
mounted (`registerReadRoutes` serves both groups) though the console no longer
calls most of them.

## Discovery (`service/discover.go`)

Three per-country views for tides over the titles metareel knows, computed
on request from `imdb_ratings` (through `tmdb_titles.imdb_id`),
`tmdb_watch_providers`, `rankings`, `watch_provider_events` and
`tmdb_episodes`:

- `GET /api/v1/discover/{country}/hidden-gems`: rated, streamable in the
  country (flatrate / free / ads), and no Top 10 points there in the window.
  Ranked by a Bayesian average (prior 6.5 over 25,000 votes).
- `GET /api/v1/discover/{country}/elsewhere`: Top 10 points in other
  countries over the window, none in the country, details fetched, and no
  streaming offer in the country.
- `GET /api/v1/discover/{country}/rotation`: services with flatrate / ads
  offers, a service's plans and channels grouped through `providerOffers`
  (others only with `include_other`), scored as chart points of their titles (in the country, or every
  country without charts there) + 10 per show with episodes coming + 3 per
  arrival + 1 per top-rated title. The best `slots` are recommended.

## Breakouts and spread lag (`service/breakouts.go`, `service/analytics_spread.go`)

- `GET /api/v1/breakouts` (`service/breakouts.go`) reads `rankings` for the
  date minus `window` + 8 days. Per chart it compares the latest stored date
  (the date, or the day before) with the latest stored date at least `window`
  days earlier (at most 7 days further back). Titles are grouped by TMDB title,
  as on leaderboards. A title rises on a chart when it entered it or climbed
  `min_climb` places; per country the chart with the biggest points gain
  counts, and a breakout rises in `min_countries` countries.
- `GET /api/v1/analytics/spread-lag` (`service/analytics_spread.go`) finds each
  title's first appearance per country from `rankings` (range minus 30 days to
  range end plus `window`). The first one is the debut; the other countries
  are followed for `window` days. A country whose stored charts start less
  than 30 days before the debut is unknown for that title, and a debut in such
  a country is dropped, since an earlier appearance could be missing.

## Public API Authentication (`service/auth.go`, `service/sessions.go`, `service/users.go`)

The public API accepts an API key or a user's session; `handler.Authenticate`
(on the `/api/v1` group and `/api/v1/auth/me`) turns the request into
`service.Credentials` and `AuthService.Authenticate` returns a `Principal`
(`api_key`, `user` or `anonymous`), stored on the Echo context
(`handler.PrincipalFrom`).

- Credential choice: `X-API-Key` → API key; else `Authorization: Bearer`
  → session token when it starts with `mrs_`, otherwise API key; else the
  `metareel_session` cookie. Only one credential is checked, and one that is
  sent must be valid (no fallback to the cookie or to anonymous).
- The admin console has its own sign-in: `/auth/login`, `/auth/logout` and
  `/auth/session` with `?client=admin` use the `metareel_admin_session`
  cookie, and `AdminAuth` reads only that cookie (or a Bearer session). The
  public and `/me` routes read only `metareel_session`. So the app at `/` and
  the console at `/admin`, same origin, never show each other's sign-in.
- Token digests (`service/token_hash.go`): API keys and session tokens are
  256-bit random values, so they are stored as `sha256:` + hex
  HMAC-SHA256(per-purpose label, token) (`tokenDigest`); a slow KDF adds
  nothing against brute force there. Passwords keep argon2id. Rows from
  before this format hold an unprefixed PBKDF2-SHA256 digest
  (`legacyTokenDigest`, 4096 rounds): API keys found that way are rewritten
  in the new format on first use (`RehashAPIKey`, in the background); legacy
  sessions upgrade at rotation, which also supplies the new probe key.
  The fallback includes previous and retained legacy hashes. While
  legacy keys or sessions remain, a credential matching nothing current costs
  a PBKDF2 digest, so those are limited per client IP (a burst of 20, then
  one a second, for keys and sessions each); past that the request gets 429,
  not 401, so a real client isn't signed out.
- API keys are looked up in `APIKeyService`'s in-memory digest map (no DB).
  Sessions are looked up by digest in
  `SessionService`, which caches active sessions for 30 s; revocations made
  in the process (logout, password change, disable, role change) drop the
  cache entries at once, ones made by the CLI are seen within 30 s.
  `GetActiveSession` checks expiry, idle time and that the user is enabled
  in one query. Normal reads update `last_seen_at` at most once a minute.
- `POST /api/v1/auth/refresh` always checks SQLite and touches the session.
  Rotation compares the current digest and session ID in one update. It
  starts a new TTL window capped by lifetime from creation. Only current
  tokens enter the cache. A previous token after grace ends the session.
  SQLite archives both hashes before deletion, including cascades. See
  [failure logging and Fail2Ban](fail2ban.md).
- The user app checks its cookie on open and on a return to the foreground
  more than five minutes after a successful check. The browser handles
  `Set-Cookie`. Concurrent data requests, uploads, exports and protected
  images wait for the check. A burst of API 401s shares one forced check.
  Each refused request can be replayed once for the same session. A changed
  session ends the old tab's local state. Transient errors preserve it.
- Without credentials the request passes only when API keys are optional
  (`app_settings` `public_api.require_key`). The public rate limit then applies
  per caller: `key:<id>`, `user:<id>` or `ip:<addr>`.
- `POST /api/v1/auth/login` (`SessionService.Login`): per-IP limiter on every
  attempt, per-username limiter on failed ones; unknown and disabled users are
  verified against a dummy argon2id hash so they fail like a wrong password;
  at most 4 argon2id hashes run at once (19 MiB each). The response sets the
  HttpOnly, SameSite=Strict cookie and returns the token once. `/api/v1/auth`
  sits behind `SameOriginWrites`, so other sites can't sign a browser in or out.
  Native clients send neither `Origin` nor `Sec-Fetch-Site`, so their Bearer
  writes pass that check (`TestNativeClientBearerWrites`).
- Device sessions: a login with `remember_device` stores `sessions.remember_device`
  and gets `AUTH_DEVICE_SESSION_TTL`; `GetActiveSession`, `ListActiveSessions`
  and `DeleteExpiredSessions` pick the idle timeout per row
  (`AUTH_DEVICE_SESSION_IDLE_TIMEOUT` for device sessions). `device_name` is
  cleaned (control characters dropped, 64 runes) and listed with the session.
- Local-URL probe (`SessionService.Probe`, `POST /api/v1/auth/probe`, no
  credentials): `probe_key = HMAC-SHA256(token_digest, "metareel/probe/v1")`
  is returned at login and rotation and recomputed from the stored digest, never stored;
  the answer is `HMAC-SHA256(probe_key, nonce)`. Unknown or ended sessions are
  answered with a per-process random key so live ids aren't revealed; 20
  probes per IP, then 1 a second.
- Client IP (`c.RealIP()`, used by every rate limit and stored on sessions):
  the connecting address unless `SERVER_TRUSTED_PROXIES` is set, in which case
  `echo.ExtractIPFromXFFHeader` walks `X-Forwarded-For` through only those
  ranges (loopback and private ranges are not trusted implicitly). The same
  list gates `X-Forwarded-Host` / `-Proto` / `Forwarded` (`TrustForwarded`).
- Rate limiters (public API per key / user / IP, sign-in per IP and per
  username, probe per IP) live in a `limiterStore`: an entry unused for the
  time its bucket takes to refill is dropped by a sweep (at most once a
  minute), which can't loosen a limit. Past 10 000 entries a tenth is
  evicted: entries whose bucket is full again go first (least recently used
  first), and spent ones only when there are too few full ones. New keys are
  never refused, because a flood of distinct addresses (one IPv6 /64) would
  then lock every new caller out of sign-in or the public API. Username entries are created only by failed logins
  (`loginFailed`), and `allowLogin` stops at the per-IP limit first, so
  refused attempts can't crowd them out. Previously the whole map was wiped
  at 10 000, which let a flood of usernames reset a username's lockout.
- The session cache can't outlive a revocation: every invalidation bumps a
  generation counter, `Lookup` caches a row only if none happened while it
  read it, and revocations forget the cache both before and after the
  delete.
- `/me/sessions/:id` (`RevokeForUser`) and the account's session list
  (`ListForUser`) query with `WHERE user_id = ?`, so the delete itself can't
  touch another user's session.
- Users are created by `AUTH_ADMIN_*` on first start (`server.bootstrapAdmin`,
  only while `users` is empty) and managed with `metareel user …`
  (`cmd/server/user.go`) or the console's Users & sessions page.

### Admin console sign-in (`handler.AdminAuth`)

With `AUTH_REQUIRE_ADMIN_LOGIN` (default `true`) the admin group (after `SameOriginWrites`)
needs a session (cookie or `Bearer mrs_…`) of a user with role `admin`:
401 without one, 403 for readers; API keys are ignored there. Admin requests
skip the public rate limit (`AuthService.AuthenticateSession`). Without the
setting a valid session still identifies the caller (for "you" in the UI and
the self-protection rules) but nothing is refused, except the backup list and
download: `handler.RequireAdminSession` answers 403 there unless a signed-in
admin made the request, because archives hold password and API-key hashes
and webhook secrets. The console has no sign-in screen with the setting off,
so there it says to turn admin sign-in on or copy archives from `BACKUP_DIR`.

- `GET /api/v1/auth/session` tells the console whether to show its sign-in
  screen (`admin_login_required`, `user`); the console also returns to it on
  any 401 from the admin API (`setUnauthorizedHandler` in `web/src/lib/api.js`).
- `/api/v1/admin/users…` and `/sessions…` (`handler/users_admin.go`) manage
  accounts; changes are logged with the acting admin. `UserService` refuses to
  demote, disable or delete the last enabled admin (`ErrLastAdmin`), and the
  handler refuses those changes to the caller's own account. Changing your own
  password keeps the current session (`RevokeUserExcept`).
- Startup logs `admin console access` with the number of enabled admins, and
  an error when sign-in is required but none exists.

## Tracking (`service/tracking.go`, `service/tracking_titles.go`)

Poster colours (`service/poster_colors.go`): `GET /me/titles/{kind}/{id}`
adds `poster_color` (#rrggbb, the mean of every pixel of TMDB's w92 poster)
for the mobile app's tinted heroes. The first request for a poster downloads
it from `image.tmdb.org` (2 s budget, only paths matching a TMDB image path,
512 KB cap) and caches the result in `poster_colors` by poster path; a failure
just leaves the field out.

`/api/v1/me/...` is one user's watchlist, statuses, watch log and tags. The
group is wired in `router.Register` as
`SameOriginWrites, h.Authenticate, h.RequireUser, handler.NoStore` and is
deliberately **not** part of `registerReadRoutes`:

- `RequireUser` (`handler/tracking.go`) refuses an `api_key` or `anonymous`
  principal with 401. An API key identifies an integration, not a person, so
  it cannot act for a user. `Authenticate` still runs first, so the rate
  limit applies as usual.
- `NoStore` replaces `handler.ETag`, which wraps the shared read routes:
  these responses are per-user and must never be cached or revalidated
  (`Cache-Control: private, no-store`, `Vary: Authorization, Cookie`).
- `SameOriginWrites` is required because the session cookie authenticates
  browser writes here.
- Every repository method takes the user's id and every statement in
  `db/queries/tracking.sql` is scoped by it. A row belonging to someone else
  is reported as missing (404), never as forbidden, so ids do not leak.

Writes go through `TrackingRepository` on the **writer** connection, in one
transaction each (insert or update, replace tags, recompute the roll-up);
list and diary reads use a second instance of the same repository on the
read-only pool, like the other read services.

`TrackedTitleService` searches TMDB (`/search/movie`, `/search/tv`) and
resolves a `(kind, id)` on demand: it serves the stored snapshot while it is
fresh, else fetches `TitleDetails` and caches it in `tracked_titles`, genres,
origin countries and original language included, for personal stats.
`TitleDetails` appends the credits (`append_to_response=credits`, or
`aggregate_credits` for TV with `created_by` as Creator), so the same request
fills `tracked_title_credits` with the `keepCredits` selection the chart-side
credits job uses, in the same transaction. The `tracked.titles.refresh` job
(`RefreshMetadata`) backfills rows cached before those were stored
(`genres IS NULL`, `credits_fetched_at IS NULL`; `[]` or no credit rows means
TMDB lists none). A TMDB
404 becomes `ErrTrackedTitleUnknown` (HTTP 404), so a mistyped id cannot be
stored; a TMDB outage falls back to the cached snapshot, and with no
`TMDB_API_KEY` tracking keeps working with empty metadata instead of failing.

### Glance (`service/tracking_glance.go`)

`GET /me/glance` is the mobile widgets' one call: `UpNext` (3 shows),
the first of `UpcomingEpisodes` in the next 60 days, the active cinema plan
with the most covered watches (its `planSavings`, current month) and the
newest diary entry. No new queries; the app stores the response for its
widgets and refreshes it after a sync and from the background task.

### Time

Clients send UTC instants and the server stores UTC text in
`CURRENT_TIMESTAMP` format (`repository.FormatTimestamp`), so stored values
compare against `datetime('now')`. `ended_at` is what a client logs;
`started_at` is stored only when sent.

`tz` is an IANA zone name, validated with `time.LoadLocation` (which works in
the `scratch` image because `cmd/server/main.go` imports `_ "time/tzdata"`).
The offset in force at that instant is derived from it and stored in
`utc_offset_minutes`. Both are kept: the name so an edit crossing a DST
change can be recomputed, the offset so SQLite can do date arithmetic without
a zone database, and so a later tzdata revision of historical rules cannot
move stored days.

`watched_on` is the local day of the watch's **start** (`started_at`, else
`ended_at` minus the title's runtime). It is computed once at write time and
then fixed, so a TMDB runtime revision cannot move an entry to another day;
`runtime_minutes_used` / `runtime_source` record which runtime was used. An
imprecise `time_precision` (`day` / `month` / `year`) is normalised to the
earliest instant it could mean, local midnight on the 1st of January as
needed, and no runtime is subtracted.

Because clients send instants rather than local wall-clock times, the two
ambiguous local times cannot arise: the repeated hour each autumn is two
distinct instants, and the skipped hour each spring is none. This is covered
by `TestLogWatchHandlesDSTEdges`.

### Ratings and rewatches

A rating belongs to a watch. "My rating" for a title is the rating of the
most recent rated watch, maintained on `user_titles.rating` by
`RollupUserTitle`; `SetTitleState` refuses a rating outright so there is only
one place one can come from. Ratings are integers 1-10, half-stars out of
five, with no zero (as on Letterboxd).

`client_key` is the client's idempotency key: a replay returns the stored
watch with 200 instead of creating a duplicate. Deletes are permanent.

### Episodes

A show is watched one episode at a time: `LogWatch` refuses a `tv` title
without `season_number` and `episode_number`, and resolves the episode (for
its own runtime and TMDB episode ID) before storing the watch.

`TrackedTitleService.ResolveEpisodes` caches every season of a show from
TMDB, reusing `client.TVSeasonEpisodes`, which batches up to 20 seasons per
request through `append_to_response`. The season list comes from the show's
own details, which include season 0; `number_of_seasons` does not.
`trackedEpisodesTTL` is a day, shorter than the title TTL, because an episode
missing from the cache is an episode missing from up-next.

An episode's details (`GET /me/shows/{id}/episodes/{season}/{episode}`) come
live from TMDB's episode endpoint (`TMDBClient.TVEpisode`: synopsis, still,
score, directors, writers, at most 12 guest stars) and are not stored; when
TMDB fails the cached `tracked_episodes` row answers with `live: false`. The
user's watches of the episode are read from the diary filtered to the show.

Bulk marking (`POST /me/shows/{id}/watched`) selects episodes with
`ListMarkableEpisodes`, whose `scope` is `episode`, `season`, `up_to` or
`all`. Marking sets `AiredOnly` and `OnlyUnwatched`, so it never rewatches
what the user has already seen and never marks an unaired episode; unmarking
sets neither. All the episodes in one mark share a time, which is why the
precision defaults to a day.

`advanceShowStatus` moves a show between `watching` and `completed` as
episodes are marked and unmarked, and as single episode watches are logged or
deleted (`LogWatch` / `DeleteWatch`), so the up-next queue works without a status
being set by hand. It only ever changes a status that is empty, `watchlist`,
`watching` or `completed`; one the user chose is left alone.

Movies have the same rule in one direction: `LogWatch` calls `completeMovie`,
which moves a movie from `watchlist` or `watching` to `completed` (dropping its
watchlist position). Deleting a watch does not move it back, since the status
it had before is not kept. Migration 000047 completed the logged movies that
were left on the watchlist before this rule existed, and 000048 applied the
show rule to shows whose episodes were logged one at a time before logging
advanced them (both only touch rows whose last change came from a watch, so a
status set by hand afterwards stays).

Progress is counted, not stored: the denominator is the episodes that have
aired, and it moves as a show airs. `UpNext` picks the first aired, unwatched
episode per show with a `ROW_NUMBER()` window, skipping specials.

`ShowQueue` (`GET /me/shows`) is one query, `ListShowQueue`: per show, the
cached episodes (seasons 1+) flagged aired and seen, aggregated into counts,
minutes left and the next air date, joined to the first aired unseen episode.
`stageOf` then sorts each show into a stage in Go: a chosen `on_hold` or
`dropped` wins, a `completed` with nothing logged is `caught_up`, no aired
episode left is `caught_up` (or `not_started` with nothing seen), a next
episode that is E1 of a season aired within `stale_days` with no watch since
that day is `new_episodes` (`premieredSince`), else no episode seen is
`not_started`, else `last_watched_at` against `stale_days` picks `watching`
or `stalled`. The new-episodes window is the stale window, so a premiere left
alone falls straight to `not_started` or `stalled` when it closes.
Stages come from episodes rather than the stored status because a new episode
can air after `advanceShowStatus` last ran. `Upcoming` (`GET /me/upcoming`)
lists cached episodes after today for shows not on hold, dropped or unwanted.

Both first call `refreshShowEpisodes`, because the queue is only as good as
the cache and nothing else refreshes `tracked_episodes`: it re-fetches up to
12 shows whose lists are missing or older than `trackedEpisodesTTL`
(never-fetched first, four at a time), logs failures and carries on. A
package mutex makes the two calls a page makes together share one refresh.

### Where and how a watch happened

`SetWatchEntryContext` writes the ~36 context columns in one statement,
separate from `InsertWatchEntry`, so the insert keeps a readable parameter
list; both run inside the same transaction as the tags, formats and roll-up.

`TrackingService.resolveContext` validates the enums in Go (not by CHECK
constraints, so a new value needs no table rebuild), normalises what should
be normalised and fills in what the venue and screen already know:

- the venue's name and city are **snapshotted onto the watch**, so a later
  rename or closure cannot rewrite what the diary says you went to;
- the venue's IANA `timezone` becomes the watch's zone when the client sends
  none, which is what makes the local day right when you are away;
- the screen's aspect ratio and geometry fill in anything the watch did not
  carry;
- aspect ratios are parsed from what the viewer wrote (`1.43:1`, `16:9`,
  `1.9`) into a number as well as the text, because TMDB has no
  aspect-ratio data at all;
- screen sizes are stored as entered **and** normalised to metres, so a
  screen measured in feet still compares with one measured in metres;
- money is integer minor units with an ISO 4217 currency that is required
  whenever an amount is given, so nothing is ever a float.

Formats are referenced by slug and resolved to ids, refusing unknown or
retired ones. `venue_refs` follows the same multi-source pattern as the title
mapping. Only Google's place id may be stored indefinitely under their terms,
which is why no other Google place data is kept.

A venue watches point at cannot be deleted (409); its status is set to closed
instead, so the diary keeps its meaning.

### Stats (`service/tracking_stats.go`)

The `/me/stats/...` endpoints aggregate one user's log. They add no tables:
everything is computed from `watch_entries` and the chart-side tables, read
through the read-only pool.

- **Time watched** is not a stored column. `runtime_minutes_used` is only set
  when a start was derived from it, so every aggregate resolves minutes as
  `COALESCE(runtime_minutes_used, episode runtime, title runtime, 0)` through
  left joins to `tracked_episodes`, `tmdb_titles` and `tracked_titles`.
- **Hour of day** uses the offset stored with the watch:
  `strftime('%H', datetime(ended_at, utc_offset_minutes || ' minutes'))`.
  Only minute-precision watches are bucketed, since an imprecise one has no
  meaningful hour.
- **Streaks** are computed in Go from the per-day rows rather than in SQL. A
  streak that ran to yesterday counts as current.
- **Genres, countries, decades and languages** are decoded in Go from
  `tmdb_titles`' JSON columns, following the same approach as the chart-side
  genre analytics rather than relying on SQLite's JSON functions.
- **Detailed stats** (`/me/stats/detailed`, `tracking_stats_detailed.go`)
  read one row per watch of a kind (`StatsWatchRows`, with its minutes,
  title, poster and genres) and group them in Go: totals, top titles by
  time, 12 weekly (Monday-start) and monthly trends plus every year, the day
  of the week, ratings, genres by titles, binges (most episodes of one show
  on one local day) and streaks. Actors and directors come from
  `StatsTopPeople`, now filtered by kind. It reads `tmdb_credits`, and for a
  title whose chart-side credits were never fetched (`tmdb_titles` row
  missing or `credits_fetched_at` NULL) `tracked_title_credits`, so titles
  that never charted count too. For shows it adds stages (the
  queue's `stageOf`), time left (aired, unseen episodes of shows being
  watched, stalled or not started), upcoming runtime by month for six
  months, and a catch-up date from the last eight weeks' pace.
- **Ratings against the crowd** compare a 1-10 half-star rating directly with
  TMDB and IMDb (both 0-10) and with a Rotten Tomatoes percentage divided by
  ten. TMDB and IMDb come back nullable; the Rotten Tomatoes value arrives
  through a scalar subquery, which sqlc types as non-null, so it carries -1
  as its "unknown" sentinel and the repository turns that back into nil. A
  missing score is excluded from the average gap rather than treated as zero.
- **Watchlist insights** join `user_titles` to `rankings`,
  `tmdb_watch_providers` and `watch_provider_events`. These are read-only
  joins by `(tmdb_kind, tmdb_id)`; tracking still holds no foreign key into
  the chart domain. `watch_provider_events` records changes already observed,
  so there is no "leaving soon" to offer -- only what has gone. "Streaming
  now" is narrowed to the user's `services` preference (widened to each
  service's plans and channels with the provider families Discover's
  rotation uses) unless they have none or ask for `services=all`.

Not yet available: the Letterboxd import. Venue data is entered by
hand or by outside id for now; a bulk seed from Overture or Foursquare OS
Places, and Wikidata enrichment for historic cinemas, would land on the
existing schema without changing it.

### Personal export (`service/export.go`)

`GET /api/v1/me/export` on the `/me` group (`RequireUser` + `NoStore`, no
ETag). `ExportRepository` reads only rows with the caller's `user_id`
(`db/queries/export.sql`) on the read pool, all in one read-only transaction
(`ExportRepository.Snapshot`) so the sections agree: watches (with title and
year from the TMDB title row, else the cached one, IMDb ID, tags and format
slugs as JSON arrays, the plan's name, the screen's name and number, the UTC
offset), `user_titles` (status, title rating, favourite, watchlist order and
note), tags with their watch counts, cinema subscriptions with periods and
prices, disc copies with their release (its discs, special features and
notes) and TMDB titles, a box set's parts in order with their own titles, and
the preferences document. Lists built with `json_group_array` are ordered.
Shared rows (titles, releases) are reached only through the user's own. The
handler builds the file in memory (personal data is small) so a failure is a
500, not half a download:

- `json`: one `PersonalExport` document.
- `csv`: a zip of `watches`, `titles`, `watchlist`, `tags`, `subscriptions`,
  `discs` and `disc_parts` (box-set parts, by `box_release_id`) CSVs,
  `preferences.json` and a README (units: half-stars, minor units, UTC).
  Text cells starting with a tab, CR or LF, or with `=`, `+`, `-`, `@` after
  leading spaces / a BOM / control characters, get a leading `'` (`csvSafe`)
  so spreadsheets don't run them as formulas: disc releases are shared rows
  any user can edit. Plain decimal numbers are left as they are (`+Inf` and
  `-NaN` are not numbers there).
- `letterboxd`: a zip in Letterboxd's import format (`tmdbID`, `imdbID`,
  `Title`, `Year`, `WatchedDate`, `Rating` 0.5–5, `Rewatch`, `Tags`; RFC 4180
  CSV via `encoding/csv`, quotes doubled, line breaks in titles and tags
  turned into spaces): the film diary (month / year precision watches get no
  `WatchedDate` and no `Rewatch`), films rated
  without a watch, and the film watchlist. TV is left out (Letterboxd has none)
  and so are notes (private here, public as a review there). Files are split
  into parts under 950 kB, each with the header (the importer's limit is 1 MB).

### Imports (`service/tracking_import*.go`)

A user brings their history in from **TV Time** (the GDPR data export, CSV
files) or **Suite** (its export: `manifest.json`, `movies.ndjson`,
`shows.ndjson`) under `/api/v1/me/imports`, from the user app's Import page
(`#/import`). The zip is the request body (the global 1 MB body limit skips
this one route, which has its own 128 MB limit and a 20-minute read deadline); the format is worked out from
the files inside (`parseExport`). The body is spooled to a temp file in
`TMPDIR` (the image points it at `/app/data`, as `scratch` has no `/tmp`;
memory if no temp file can be made) and the zip and each CSV / NDJSON file
inside are streamed from it, each file capped at 128 MB uncompressed, so a
large export isn't held in memory twice in a 512 MB container.

```mermaid
stateDiagram-v2
    [*] --> matching: upload (parsed and staged)
    matching --> ready: every title matched or not
    ready --> importing: commit
    importing --> done
    done --> undone: undo
    matching --> failed
    importing --> failed
    failed --> matching: retry
    failed --> importing: retry
```

- **Staging.** The upload is parsed into one `user_import_items` row per
  title, holding what the export said about it as JSON (watches with their
  instants, watchlist / favourite / stopped / for-later flags, TheTVDB ids).
  Nothing reaches the diary until the user commits.
- **Background work.** `ImportService.Run` (started by `server.Run`, stopped
  before the database closes) works through imports in `matching` or
  `importing`. All progress is in the rows, so a restart resumes an import;
  committing an item writes its watches and marks it committed in one
  transaction, so nothing is written twice.
- **Matching** (`matchItem`, 4 at a time): a TMDB id (Suite movies) is
  checked; a TheTVDB id (every show) goes through TMDB `/find`; a movie the
  user already logged at exactly the same second is that movie (an app that
  copied another app's history keeps its timestamps); otherwise a name search
  accepts only an exact release date, the same name in the same year (one
  year either side) or the only hit released within a week. A name in a
  non-Latin script (TV Time writes names in the app's language) gives the
  original language, and TMDB discover by language, release date (+/- 3 days)
  and runtime (+/- 10 min) accepts a single film and offers the rest as
  candidates. A show's episode watches are matched by season and episode
  number, then by TheTVDB episode id through `/find` for numbers TMDB lacks.
- **Review.** Unmatched items carry candidates; `PUT .../items/{id}` matches
  one by hand or skips it.
- **Writing** (`commitItem`): duplicates are never written. A first viewing
  is added only when the user has no watch of that movie or episode yet, from
  any source; a rewatch only when no watch of it is within 36 hours. Bulk
  marks (TV Time's `is_unitary = false`, or 3+ episodes of a show stamped
  with the same second) are stored with day precision, like a season marked
  here. Flags become statuses (stopped -> dropped, for later with episodes
  seen -> on_hold, followed and not started -> watchlist), favourites carry
  over, and a status the user chose (dropped, on hold, not interested) is
  never overridden; shows then move between watching and completed as when
  marked by hand, and a movie on the watchlist that the import adds a new
  watch of is completed, as when logged (a duplicate-only re-import leaves it
  alone). Watches are tagged with `source` (tvtime / suite) and
  `import_id`.
- **Undo** deletes the watches with that `import_id` and puts back each
  title's state from `prev_state`, saved when it was written.

### Physical media (`service/discs*.go`)

The discs users own: DVDs, Blu-rays, 4K UHDs, Steelbooks and box sets, with
their pictures, per-disc specs and what each copy cost. Web: the user app's
Collection tab (`#/collection`, `#/collection/:id`); mobile: You -> Collection
(a shelf of spines) and a barcode scanner.

```mermaid
erDiagram
    disc_releases ||--o{ disc_releases : "parts (parent_id)"
    disc_releases ||--o{ disc_release_titles : "what is on it"
    disc_releases ||--o{ disc_release_images : pictures
    disc_releases ||--o{ disc_copies : "users' copies"
    users ||--o{ disc_copies : owns
```

- **Releases are shared, copies are private.** A `disc_releases` row is an
  edition as published (barcode, format, packaging, region, studio, label,
  discs and special features as JSON). Like venues, it is reference data: the
  second person to scan a barcode gets the first one's release, and anyone who
  owns a copy may correct it (`canEdit`). A `disc_copies` row is one user's
  copy: price in minor units with its currency, retailer, purchase date,
  condition, notes. Deleting a copy keeps the release.
- **Box sets.** A release can hold several TMDB titles, each disc saying which
  one it carries (`title_index`) and, for TV, its season. When the pieces are
  cases of their own (three Steelbooks in an outer box), each is a part
  (`parent_id`) with its own discs, specs and pictures; parts can't nest, and a
  copy always points at the top-level release. Totals count a part's discs and
  titles with its box.
- **TMDB links.** `disc_release_titles` stores `(tmdb_kind, tmdb_id,
  season_number)`, never chart ids, and every title is resolved through
  `TrackedTitleService` so names and posters show without a TMDB call per row.
  `GET /me/discs?tmdb_kind=&tmdb_id=` finds the copies holding a title, box-set
  parts included.
- **Barcode lookup** (`discs_lookup.go`). A code is normalised to GTIN-13
  (check digit verified). A known barcode answers with its release. Otherwise
  UPCitemdb is asked (`client/upcitemdb.go`; free trial without
  `UPCITEMDB_API_KEY`, about 100 lookups a day) and its answer cached in
  `disc_barcode_lookups` (180 days found, 14 days not found; a rate limit is
  not cached). The retailer's product title is parsed into a draft: format
  (4K / 3D / Blu-ray / HD DVD / DVD), Steelbook, slipcover, edition, box set,
  seasons, boutique label, and the clean title, which is searched on TMDB (TV
  when it names seasons; for box sets also TMDB collections whose name
  contains it). Blu-ray.com is deliberately not used: it has no API, its
  robots.txt disallows search, and its covers are its own scans.
- **Pictures** (`discs_images.go`). Uploads are sniffed (never trusted by
  extension), bounded (25 MB, 50 MP), decoded one at a time, scaled to 2000 px
  plus a 480 px thumbnail, turned upright from the JPEG's EXIF orientation and
  re-encoded (JPEG, or PNG when transparent, e.g. disc art), which drops all
  metadata. Files live under `MEDIA_DIR/discs/<sha[:2]>/<sha256>[_thumb].ext`,
  named by content, so the image route serves them `private, immutable`, and a
  file is deleted only when no picture row uses it. Importing a picture by URL
  is limited to the release's cached lookup images and TMDB images, and the
  fetch dials only public addresses (`publicOnlyDialer` checks the IP after
  DNS, redirects included).

## Read API Flow

```mermaid
sequenceDiagram
    participant Client
    participant Echo
    participant Handler
    participant Top10Svc as Top10ReadService
    participant FactsSvc as TitleFactsService
    participant FlixRepo as FlixPatrolRepository
    participant SQLite

    Client->>Echo: GET /api/v1/top10/movies/{country}[?date=YYYY-MM-DD]
    Echo->>Handler: GetTop10MoviesAllProviders(c)
    Handler->>Handler: parseDate(date) — optional, validate YYYY-MM-DD
    Handler->>Top10Svc: GetMoviesAllProviders(ctx, Top10Query)
    Top10Svc->>Top10Svc: validateQuery — check country ISO code
    Top10Svc->>FlixRepo: ListTop10AllProviders(date or nil, country, "movies")
    FlixRepo->>SQLite: SELECT rankings JOIN titles WHERE country=? AND category=?\nAND ranked_on = COALESCE(date, each provider's latest date)\n+ previous_rank (rank on the chart's previous scraped date)\n+ days_in_top10 (dates on the chart so far)
    SQLite-->>FlixRepo: rows
    FlixRepo-->>Top10Svc: []Top10Item
    Top10Svc->>Top10Svc: withTitleMetadata — one batch read of tmdb_titles\nfor origin + poster_path
    Top10Svc-->>Handler: *Top10Response{items: [{date, rank, previous_rank, days_in_top10, provider, slug, name, kind, tmdb_id, imdb_id, poster_path, origin}]}
    Handler->>FactsSvc: FillWith(ctx, response, include=ratings?, language=?)
    FactsSvc->>SQLite: one batch read of tmdb_titles (+ stored title_ratings with include=ratings)
    FactsSvc->>FactsSvc: language=: FactsLocalizer (TMDB translations, cached per title + language)
    FactsSvc->>FactsSvc: queue mapping.refresh for rows without details, background ratings for never-rated rows
    FactsSvc-->>Handler: rows + tmdb_kind, backdrop_path, overview, release_date, year, runtime, season_count, genres[, ratings, ratings_status][, localized_name, facts_language][, facts_status]
    Handler-->>Client: 200 JSON
```

Service identity (`service/provider_ids.go`): `chartProviderTMDB` maps each
FlixPatrol chart provider to its TMDB watch provider IDs (main first, then the
ad / premium / regional tiers that count as it; store channels are separate
services). Responses that name a service add `chart_provider` from that map
and TMDB's `logo_path` from `ProviderLogos` (one stored logo per provider ID
from `tmdb_watch_providers`, kept in memory for 6 hours; providers no stored
title has get theirs from TMDB's `/watch/providers/{movie,tv}` list, fetched
once a day and retried after 10 minutes when it fails; stored logos win, so a
logo already served never changes): `/services` (whose
JustWatch package ID is the TMDB provider ID), `/providers`, title
availability, `/availability/changes` and the rotation's services.
`/services` also carries JustWatch's own icon for each package as `icon_url`
(a full `images.justwatch.com` URL, from the packages query, cached with the
package list), the fallback for services TMDB has no logo for. Clients
match services by ID, never by name.

Every chart-shaped response (Top 10s, chart history, movers, breakouts,
leaderboards, Netflix's weekly Top 10) goes through `TitleFactsService.Fill`
in its handler: the response lists its rows (`FactsHolder`) and the service
fills their stored TMDB facts in one query, plus stored ratings (never a
refresh) with `include=ratings`. Webhooks and analytics reuse the same
services without it. A row whose TMDB details aren't stored gets
`facts_status: pending` and its title is handed to `mapping.refresh`
(`MappingWriter.QueueRefresh`); with `include=ratings`, `ratings_status`
tells `ok` / `none` (a `title_ratings` row with no value) / `pending` (no row),
and up to 20 pending titles per response are rated in a background goroutine
(`RatingsService.GetRatings`). Both queues skip a title queued in the last
30 minutes (`backgroundQueue`, in memory).

`language=` (`service/title_facts_localized.go`): `FactsLocalizer` asks TMDB
`/{kind}/{id}?language=..&append_to_response=translations,images` once per
title and language (6 at a time, an 8-second budget per response, cached 12
hours in a `tmdbCache` of 5,000 entries; one localizer is shared by chart
rows, the title overview and `/people/{id}`). The translation for the
language and region wins, then the language's other regions, per field; the
logo is the best-voted one tagged with the language. Anything missing falls
back to the stored English value, and `facts_language` / `facts_fallback`
say so. `en` and `en-US` need no request.

`kind` on a chart entry is what the title is (and so the TMDB namespace of
`tmdb_id`), which can differ from the chart's category: a stand-up special
in the TV chart is usually a movie on FlixPatrol's title page, JustWatch and
TMDB. The scraper tries the title page's kind first, then the chart's.

Ranking history (`GET /api/v1/titles/tmdb/{movie|tv}/{id}/rankings`, and the
batch `GET /api/v1/titles/tmdb/rankings?ids=movie:425,tv:154385`) looks up
every title row with that TMDB ID and kind, then returns its chart
appearances and a per-chart summary.

The title timeline (`GET /api/v1/titles/tmdb/{movie|tv}/{id}/timeline`,
`TimelineService`) derives dated events at request time from data already
stored, nothing new is written: chart debuts / peaks / #1 runs / re-entries
from the title's rankings (a re-entry needs a 7+ day gap and a stored
`chart_snapshots` date of that chart in between, so scrape gaps don't count),
`watch_provider_events` grouped per day, provider and offer type, value
changes of the rating history tables (displayed precision; one provider per
source), Wikipedia pageview spikes (3x the 28-day median, 1,000+ views),
Netflix Top 10 weeks and engagement rows, and TMDB release / season dates.

---

## Ratings Flow

`GET /api/v1/titles/tmdb/{movie|tv}/{id}/ratings` serves `title_ratings` +
`title_rating_sources` if refreshed within `RATINGS_TTL`; otherwise (or with
`?refresh=true`) it refreshes, collapsing concurrent refreshes of one title:

```mermaid
sequenceDiagram
    participant Svc as RatingsService
    participant DB as SQLite
    participant MDB as MDBList
    participant TMDB
    participant JW as JustWatch
    participant RT as RT Algolia index

    Svc->>DB: title_ratings (stored JustWatch ID, RT slug, name, year)<br/>+ the TMDB title's IMDb / RT IDs + titles with this TMDB ID (name)
    opt MDBLIST_API_KEY set
        Svc->>MDB: GET /tmdb/{movie|show}/{id}
        MDB-->>Svc: title, year, imdb_id, all ratings (+ RT link → slug hint)
    end
    opt name still unknown && TMDB_API_KEY set
        Svc->>TMDB: GET /{movie|tv}/{id}
    end
    Svc->>JW: node(stored id), else search name → match TMDB ID
    JW-->>Svc: imdb score/votes, tomatoMeter, certifiedFresh, tmdb, jwRating
    Svc->>RT: search by slug (stored / tmdb_titles.rt_id / MDBList link) → exact vanity hit
    alt no slug hit
        Svc->>RT: Seerr-style search: title similarity × year closeness
    end
    Svc->>DB: upsert title_ratings; replace each successful provider's sources;<br/>save found IMDb / RT IDs on tmdb_titles (source match)
```

Headline values: IMDb from the preferred provider (then the other); RT
critics / audience / Certified Fresh from RT itself, falling back to the
preferred provider, then the other. Providers that fail keep their previous
rows; if every provider fails, stored ratings are returned with `stale: true`.

---

## Periodic Schedule Sync Flow

The PeriodicTaskManager polls the DB every minute and adjusts the Asynq cron schedule dynamically, without restarts.

```mermaid
sequenceDiagram
    participant AsynqScheduler as Asynq\nPeriodicTaskManager
    participant DBProvider as DBPeriodicTaskConfigProvider
    participant ScheduleRepo as TaskScheduleRepository
    participant SQLite
    participant Redis

    loop every 1 minute (SyncInterval)
        AsynqScheduler->>DBProvider: GetConfigs()
        DBProvider->>ScheduleRepo: ListFlixPatrolTop10TaskScheduleConfigs()
        ScheduleRepo->>SQLite: SELECT task_schedules JOIN targets JOIN run_times\nWHERE enabled = 1
        SQLite-->>ScheduleRepo: []FlixPatrolTaskSchedule
        ScheduleRepo-->>DBProvider: schedules with targets and HH:MM run times
        DBProvider->>DBProvider: Convert HH:MM → cron spec "MM HH * * *"
        DBProvider-->>AsynqScheduler: []*PeriodicTaskConfig{Cronspec, Task, MaxRetry, Queue}
        AsynqScheduler->>Redis: Register/update cron entries in Asynq
    end

    Note over AsynqScheduler,Redis: At cron fire time, Asynq enqueues the task
```

---

## Database Schema

A single SQLite file (`data/metareel.db`, WAL mode). Chart dates
(`rankings.ranked_on`, `chart_snapshots.ranked_on`, Netflix `week`) are plain
ISO `YYYY-MM-DD` text so SQLite's date functions work; bind them as strings
(`repository.FormatDate`), never `time.Time`.

Added since the diagram below:

| Table | Purpose |
|---|---|
| `chart_snapshots` | One row per stored chart (date × country × provider × category): entry count, content `signature`, `scraped_at`, `changed_at` |
| `titles` (new columns) | `match_status` (pending / matched / unmatched / manual), `match_source`, `matched_name/year`, `match_attempts`, `next_match_at`, `fp_*` (FlixPatrol title page); `legacy_*` = its former ID / RT backoff columns (unread, dropped next release) |
| `tmdb_titles` | TMDB metadata per TMDB title + every external ID (IMDb, Wikidata, RT, Metacritic, Letterboxd, `netflix_id`, `justwatch_id`), each with a `*_source` (manual / tmdb / wikidata / match / netflix); RT search backoff (`rt_attempts`, `next_rt_at`); `certifications` (JSON country to rating: movies' theatrical certification first, TV content ratings) and `logo_path` (English logo, else the original language's), migration 44, filled by the next details refresh |
| `mapping_refs` (view) | The mapping reference: one row per chart title (a FlixPatrol title paired with its linked Netflix title when both map to the same TMDB title, or a Netflix title on its own; unmapped ones too) with TMDB kind / ID / title, IMDb, Wikidata, RT slug, Metacritic and Letterboxd slugs, JustWatch ID, Netflix ID, FlixPatrol slug / kind and Netflix title / kind. Derived, never written (`GET /admin/mapping-refs`, "Export reference" in the UI) |
| `title_links` | Netflix title ↔ FlixPatrol title that are the same title; linked titles share one TMDB mapping |
| `mapping_events` | History of every mapping change (subject, action, TMDB title before / after, source, actor), written with the change |
| `mapping_evidence` | What each source says a title is (subject, kind manual / netflix_id / match, TMDB title, source, IMDb ID it came with); mappings are computed from it |
| `tmdb_watch_providers` | Watch providers per title × country × monetization; `link` = TMDB's watch page, `url` = the title on the service (JustWatch offer, matched by package ID = TMDB provider ID). `tmdb_titles.offers_fetched_at` = last JustWatch offers lookup |
| `netflix_titles`, `netflix_top10_global`, `netflix_top10_countries`, `netflix_most_popular` | Netflix's official Top 10 and their TMDB matches (`kind` = Netflix's list, `tmdb_kind` = TMDB namespace, `netflix_id` + `netflix_id_checked_at` from Tudum's search) |
| `netflix_seasons` | One row per Netflix season title: `season_number`, `season_source` (parsed / tmdb_name / number / tmdb_air_date / tmdb_single / manual), the season's own `netflix_id` |
| `tmdb_titles.seasons`, `rankings.season_source` | TMDB season list (JSON) of TV shows; where a ranking's season came from (chart / netflix / tmdb_air_date) |
| `imdb_ratings` | IMDb dataset ratings (known IMDb IDs by default) |
| `imdb_rating_history`, `title_rating_history` | Rating history (migration 17): IMDb dataset rating + votes per day, and each provider's rating sources (from `SaveTitleRatings`), written only when the value changed since the previous row (step series; `/history` adds the point in effect at `from`) |
| `tmdb_popularity_history` | TMDB popularity per title per day from the daily exports |
| `tmdb_release_dates` | Movies' TMDB release dates: earliest date (and note) per country and type 1-6 (premiere, theatrical limited, theatrical, digital, physical, TV), replaced on every details refresh; migration 24 seeded type 4 from `tmdb_titles.digital_release_dates`, which is still written |
| `tmdb_people`, `tmdb_credits`, `tmdb_titles.credits_fetched_at` | TMDB people (name, profile, known-for department) and their cast / crew credits per title (job, character, billing order, TV episodes), migration 25; read by title credits, people and people analytics |
| `users`, `sessions` | Accounts that can sign in (argon2id hashes) and their sessions (SHA-256 token digests; older rows PBKDF2) |
| `tracked_titles` | On-demand TMDB snapshot (title, year, poster, runtime, season / episode counts; genres, origin countries and original language since migration 45, for stats; `credits_fetched_at` since migration 46) of titles a user tracks. Display only, refreshed after `trackedTitleTTL`. Deliberately NOT `tmdb_titles`: a user can track anything on TMDB, and those rows must never be picked up by the mapping, metadata, credits or ratings jobs. Reads prefer the richer `tmdb_titles` row when the title has charted |
| `user_titles` | One user's state per title: `status` (watchlist / watching / completed / dropped / on_hold / not_interested, validated in Go), `favorite`, `watchlist_position` / `watchlist_note`, and the roll-up of their watches (`watch_count`, `first_watched_at`, `last_watched_at`, `rating` = the most recent rated watch), recomputed by `RollupUserTitle` on every write |
| `watch_entries` | One row per watch, so a rewatch is another row with its own rating and tags (`watch_number`, `is_rewatch`). `watch_number` is the watch's place in time among the title's watches (per episode for a show), ordered by `ended_at` then `id`; every write renumbers the title in the same transaction (`rollup` → `RenumberWatches`), and migration 000030 repaired rows numbered by log order. Instants are UTC text in `CURRENT_TIMESTAMP` format; `watched_on` is the frozen local day. `UNIQUE(user_id, client_key)` makes logging idempotent. Episode watches (`subject_kind = episode`) fill the season / episode columns |
| `user_imports`, `user_import_items`, `watch_entries.import_id` | Imports from TV Time and Suite (migration 42): the staged import (`status` matching / ready / importing / done / undone / failed, the user's `tz`, a parse summary) and one item per title (the export's data as JSON, the TMDB match and how it was made, candidates, episodes matched, the write's result and the title state it replaced). `watch_entries.import_id` marks the watches an import wrote so it can be undone |
| `disc_releases`, `disc_release_titles`, `disc_release_images`, `disc_copies`, `disc_barcode_lookups` | Physical media (migration 43). Releases are shared reference data (one per barcode; `parent_id` makes box-set parts; discs and special features as JSON), their TMDB titles (with an optional season) and pictures (files under `MEDIA_DIR`, named by content hash); copies are per user (price in minor units + currency, retailer, purchase date, condition). Barcode service answers are cached per barcode, misses included |
| `user_tags`, `watch_entry_tags` | A user's tags (unique per user, `NOCASE`) attached per watch, not per title |
| `tracked_title_credits` | Cast and key crew of tracked titles (migration 46), same columns as `tmdb_credits` and the same `tmdb_people`; references `tracked_titles` because `tmdb_credits` references `tmdb_titles`, which tracked-only titles must stay out of. Read only by personal People stats, as the fallback for titles without chart-side credits |
| `tracked_episodes`, `tracked_titles.episodes_fetched_at` | Every season's episodes of a tracked show (migration 28), fetched on demand. Separate from `tmdb_episodes`, which `tmdb.episodes.refresh` fills with recent / upcoming / latest seasons only: that is right for the calendar but cannot answer "have I seen all of season 2". Carries TMDB's episode ID, which survives renumbering |
| `user_titles.episodes_watched` | Distinct episodes of a show seen at least once, so progress ignores rewatches; maintained by `RollupUserTitle` next to `watch_count` |
| `watch_formats`, `watch_entry_formats` | The premium-format taxonomy admins maintain (migration 29), seeded with 19 rows. `category` (brand / projection / sound / motion / dimension) separates the independent axes a cinema format mixes, which is what keeps "all my 70mm screenings" answerable. Rows are deactivated, never deleted, because watches reference them for good |
| `venues`, `venue_aliases`, `venue_refs`, `venue_screens` | Cinemas as shared reference data (`created_by` = the user who added one, who may change it with admins; NULL for imports and older rows, which are admin-only: `service.VenueEditor`), their former names, their ids in outside catalogues (`google_place_id`, `osm_id`, `wikidata_id`, `fsq_id`, `overture_id`) and their auditoriums. Screen geometry lives on the screen, normalised to metres (`width_m`) so screens compare; `effective_from` / `effective_to` cover a retrofit |
| `watch_entries` (context columns) | Where and how a watch happened: venue and screen plus a snapshot of the venue's name and city on the night, seat, screening type, money in minor units with an ISO 4217 currency, streaming provider, physical media and edition, dimension / resolution / HDR / audio, and both aspect ratios as written and as numbers |
| `tmdb_episodes`, `tmdb_titles.episodes_fetched_at` | TV episodes per show / season / episode: name, air date (TMDB's, NULL = TBA), `episode_type` (standard / finale / mid_season), runtime (migration 23); read by the episode calendar and release patterns |
| `tmdb_titles.enwiki_title`, `wikipedia_pageviews` | English Wikipedia article from Wikidata (sitelink, looked up monthly by `titles.metadata`, migration 20) and its daily user pageviews per project |
| `tmdb_titles.netflix_premiere`, `netflix_premiere_source` | Earliest Netflix premiere of a Netflix-branded title per the engagement reports (`linked` through a Netflix Top 10 title, or `name`), migration 22; marks Netflix originals for the origin classifier |
| `netflix_engagement` | Netflix engagement report rows per period × kind × title: hours viewed, runtime, views, available globally, premiere date (originals only), and the Netflix Top 10 title / season it is linked to (migration 21) |
| `tmdb_titles.distributors` | A film's distributors on Wikidata (P750, English labels, JSON), `distributors_fetched_at` (migration 18); one of the origin signals |
| `watch_provider_events` | Offers that appeared / disappeared between two TMDB refreshes of a title (`added` / `removed`, `previous_check_at` → `observed_at`), computed in `MetadataRepository.SaveDetails` by diffing the stored providers; a title's first refresh is the baseline (no events) |
| `users` | Accounts that can sign in (migration 26): username (unique, case-insensitive), argon2id `password_hash` (PHC string), `role` admin / reader (validated in Go), `disabled`, `last_login_at` |
| `ended_sessions` | Token hashes, session and user IDs, end reason and time for classifying failed requests |
| `sessions` | Sign-in sessions: `token_hash` (`sha256:…`, or an unprefixed PBKDF2 digest for sessions from before that) (the token is only given to the client), `expires_at` (renewed at rotation), `last_seen_at` (idle timeout; touched at most once a minute), user agent, IP; deleted with their user |
| `data_imports` | Last imported ETag / Last-Modified per file |
| `task_schedules` (new columns) | `backfill_days`, `recheck_hours`; `task_type` validated in Go |
| `task_runs` (new columns) | nullable `schedule_id`, `targets_*` counts, `summary` JSON; status adds `partial` |

```mermaid
erDiagram
    titles {
        INTEGER id PK
        TEXT slug UK "flixpatrol slug e.g. roommates-2026"
        TEXT name
        TEXT kind "movie | tv_show"
        TEXT tmdb_id "computed from mapping_evidence"
        TEXT legacy_imdb_id "unread; IDs live on tmdb_titles"
        TEXT legacy_rt_url "unread; IDs live on tmdb_titles"
        DATETIME created_at
        DATETIME updated_at
    }

    rankings {
        INTEGER id PK
        INTEGER title_id FK
        DATE ranked_on
        CHAR2 country "ISO 3166-1 alpha-2"
        TEXT streaming_provider "netflix | hbo-max | ..."
        TEXT category "movies | tv_shows | overall"
        INTEGER rank "1–10"
        INTEGER season_number
        TEXT season_source "chart | netflix | tmdb_air_date"
        DATETIME scraped_at
    }

    task_schedules {
        INTEGER id PK
        TEXT task_type "flixpatrol.top10.scrape"
        TEXT name UK
        BOOLEAN enabled
        INTEGER max_retries
        INTEGER request_delay_seconds
        BOOLEAN respect_robots
        TEXT user_agent
        DATETIME created_at
        DATETIME updated_at
    }

    task_schedule_targets {
        INTEGER id PK
        INTEGER schedule_id FK
        TEXT country_slug "flixpatrol slug e.g. united-states"
        TEXT provider_slug "netflix | hbo-max | ..."
    }

    task_schedule_run_times {
        INTEGER id PK
        INTEGER schedule_id FK
        TEXT run_time_utc "HH:MM"
    }

    task_runs {
        INTEGER id PK
        INTEGER schedule_id FK
        TEXT task_type
        TEXT asynq_task_id
        TEXT status "started | succeeded | failed"
        INTEGER retry_count
        INTEGER max_retry
        DATETIME started_at
        DATETIME finished_at
        TEXT error_message
    }

    task_run_logs {
        INTEGER id PK
        INTEGER run_id FK
        TEXT level "debug | info | warn | error"
        TEXT message
        DATETIME created_at
    }

    titles ||--o{ rankings : "has many"
    task_schedules ||--o{ task_schedule_targets : "has many"
    task_schedules ||--o{ task_schedule_run_times : "has many"
    task_schedules ||--o{ task_runs : "has many"
    task_runs ||--o{ task_run_logs : "has many"
```

Key constraints:
- `rankings` has a unique index on `(ranked_on, country, streaming_provider, category, rank)` — upserts replace stale title references cleanly.
- `titles` is keyed on `slug` (FlixPatrol URL slug). Its TMDB ID is computed from evidence; other IDs live on `tmdb_titles` and are only replaced by an equal or stronger source.
- `task_schedules.name` is unique — the admin API returns `409 Conflict` on duplicates.
- The writer pool is capped at 1 (`SetMaxOpenConns(1)`) to serialize writes; a separate read-only pool (`DATABASE_READ_CONNS`, `query_only`) serves the read API alongside it (WAL).
- The tracking tables have no foreign keys into the chart domain: they
  reference TMDB by `(tmdb_kind, tmdb_id)` text, so a user can log a title
  metareel has never charted, and nothing a job does to `titles` /
  `tmdb_titles` can touch user data. Their only foreign key is `users(id)`,
  `ON DELETE CASCADE`, so deleting a user takes their tracking data with it.

---

## API Contract

The API reference is OpenAPI-first and is not duplicated in this architecture document.

- Public spec (YAML): `GET /openapi/public.yaml`
- Admin spec (YAML): `GET /openapi/admin.yaml`
- Public Swagger UI: `GET /docs`
- Admin Swagger UI: `GET /docs/admin`

Implementation note: both YAML specs and Swagger UI HTML are embedded from `internal/openapi/` into the server binary.

---

## Direct Dependencies

### Runtime dependencies (`go.mod` direct requires)

| Package | Version | Role |
|---|---|---|
| `github.com/labstack/echo/v5` | v5.1.0 | HTTP server and router |
| `github.com/hibiken/asynq` | v0.26.0 | Redis-backed background task queue and scheduler |
| `github.com/redis/go-redis/v9` | v9.18.0 | Redis client (used by `asynq` and the cache wrapper) |
| `github.com/gocolly/colly/v2` | v2.3.0 | Web scraping framework (async, robots.txt, rate limiting) |
| `github.com/PuerkitoBio/goquery` | v1.11.0 | jQuery-style HTML parsing (used inside Colly callbacks) |
| `github.com/go-resty/resty/v2` | v2.17.2 | HTTP client with retry and timeout for external REST APIs; its own logging (transport errors while retrying, with the full URL) goes through `redactingLogger` to slog, so query-string keys are hidden |
| `github.com/hasura/go-graphql-client` | v0.16.0 | GraphQL client for the JustWatch API |
| `modernc.org/sqlite` | v1.49.1 | Pure-Go SQLite driver (no CGO — enables fully static binary) |
| `github.com/pressly/goose/v3` | v3.27.0 | SQL migration runner (up/down, versioned files) |
| `github.com/caarlos0/env/v11` | v11.4.0 | Struct-tag-based environment variable parsing |
| `github.com/joho/godotenv` | v1.5.1 | Loads `.env` file into the process environment at startup |
| `golang.org/x/crypto` | v0.58.0 | argon2id password hashing for user accounts |
| `golang.org/x/term` | v0.47.0 | Password prompt without echo in `metareel user …` |
| `golang.org/x/image` | v0.48.0 | Scaling disc pictures (Catmull-Rom) and decoding WebP uploads |
| `github.com/modelcontextprotocol/go-sdk` | v1.9.1 | MCP server at `/mcp` (Streamable HTTP, bearer auth, typed tools) |
| `github.com/google/jsonschema-go` | v0.4.3 | Tool input schemas (inferred, with enums added); the MCP SDK's own schema library |

### Dev-only dependencies (`tools/go.mod`)

| Package | Role |
|---|---|
| `github.com/air-verse/air` | Hot-reload server (`make dev-server-air`) |
| `github.com/go-delve/delve` | Local debugger backend for attach/launch workflows |
| `github.com/hibiken/asynqmon` | Web UI for inspecting Asynq queues (`make dev-asynqmon`) |
| `github.com/alicebob/miniredis/v2` | In-process Redis for local dev (`make dev-redis-up`) |

### Code generation tools (installed via `make tools`)

| Tool | Role |
|---|---|
| `github.com/sqlc-dev/sqlc` | Generates type-safe Go from `db/queries/*.sql` |
| `github.com/pressly/goose/v3` CLI | Runs migrations from the terminal (`make migrate-*`) |

### Standard library packages used

`context`, `database/sql`, `encoding/json`, `log/slog`, `net/http`, `os`, `os/signal`, `sync`, `syscall`, `time`

---

## Configuration Reference

All config is loaded from environment variables (with `.env` auto-loaded in development). See `.env.example` for the complete list.

| Variable | Default | Description |
|---|---|---|
| `APP_ENV` | `development` | Environment tag |
| `SERVER_HOST` | `0.0.0.0` | Bind address |
| `SERVER_PORT` | `8080` | Listen port |
| `SERVER_READ_TIMEOUT` | `15s` | Time to read a request, body included. Import uploads (20 min), disc picture uploads (10 min) and rankings exports (10 min) get longer, per route (`handler.ExtendDeadlines`) |
| `SERVER_WRITE_TIMEOUT` | `15s` | Time to write a response; extended on the same routes as the read timeout |
| `SERVER_SHUTDOWN_TIMEOUT` | `10s` | Graceful shutdown window |
| `SERVER_TRUSTED_PROXIES` | (empty) | Reverse proxies (IPs/CIDRs, comma separated) whose `X-Forwarded-For`, `X-Forwarded-Host` and `X-Forwarded-Proto` are believed; from other peers (and when empty) forwarded headers are ignored. A listed proxy must overwrite or strip client-supplied `X-Forwarded-Host` / `-Proto` (the leftmost value wins), and a TLS proxy must send `X-Forwarded-Proto: https` (admin writes and sign-in compare the `Origin` scheme). While it is empty, the first request carrying such headers logs one warning (header names and peer only) |
| `LOG_LEVEL` | `info` | `debug` / `info` / `warn` / `error` |
| `LOG_FILE_PATH` | *(empty)* | Also append the JSON log to this file (its directory is created); empty logs to stdout only. In the container use a path under `/app/data`, e.g. `/app/data/metareel.log` |
| `DATABASE_URL` | `file:./data/metareel.db?...` | SQLite DSN (WAL + busy timeout + FK enforcement). Whatever it says, `repository.Open` turns foreign keys on, raises `busy_timeout` to at least 5000 ms and (writer only, unless the DSN sets `_txlock`) begins write transactions `IMMEDIATE` |
| `DATABASE_MIGRATIONS_DIR` | `db/migrations` | Goose migrations directory |
| `PUSH_ENABLED` | `false` | Send mobile push notifications (`notifications.dispatch`); off, the job does nothing |
| `EXPO_ACCESS_TOKEN` | — | Expo access token, only if the Expo project requires one for push (never logged) |
| `EXPO_PUSH_URL` | `https://exp.host` | Expo push service base URL |
| `WEBHOOK_ALLOW_LOOPBACK` | `false` | Let webhook URLs resolve to loopback (a receiver on the same host outside Docker); link-local, multicast and unspecified addresses are always refused |
| `DATABASE_READ_CONNS` | `4` | Read-only connections (`query_only`) serving charts, analytics and title overviews next to the single writer; `0` serves them from the writer |
| `REDIS_ADDR` | `localhost:6379` | Redis address |
| `REDIS_PASSWORD` | _(empty)_ | Redis auth password |
| `REDIS_DB` | `0` | Redis logical DB index |
| `ASYNQ_QUEUE` | `default` | Asynq queue name |
| `ASYNQ_CONCURRENCY` | `10` | Asynq worker goroutine count |
| `HTTP_CLIENT_TIMEOUT` | `20s` | Resty request timeout |
| `HTTP_CLIENT_RETRY_COUNT` | `2` | Resty auto-retry count on 5xx / network error |
| `HTTP_CLIENT_USER_AGENT` | `metareel/0.1` | User-Agent for TMDB + JustWatch requests |
| `SCRAPER_USER_AGENT` | `metareel-bot/0.1` | Colly User-Agent header |
| `SCRAPER_PARALLELISM` | `4` | Colly concurrent requests per domain |
| `SCRAPER_REQUEST_TIMEOUT` | `20s` | Colly per-request timeout |
| `FLARESOLVERR_URL` | _(empty)_ | FlareSolverr base URL (e.g. `http://flaresolverr:8191`); when set, FlixPatrol pages are fetched through it instead of Colly |
| `FLARESOLVERR_MAX_TIMEOUT` | `60s` | Max time FlareSolverr may spend on one page |
| `FLARESOLVERR_SESSION` | `metareel` | FlareSolverr browser session reused across requests (blank = new browser per page) |
| `FLARESOLVERR_SESSION_TTL` | `30m` | FlareSolverr recreates the session after this long |
| `UI_STATIC_DIR` | `web/dist` | Admin console build, served at `/admin` |
| `APP_STATIC_DIR` | `app/dist` | User app build, served at `/` |
| `UI_SERVE_STATIC` | `true` | Enable / disable static file serving |
| `MCP_ENABLED` | `true` | Serve the MCP endpoint at `/mcp` (read-only tools for AI agents, authenticated with public API keys); off, `/mcp` is not routed |
| `TMDB_API_KEY` | _(empty)_ | TMDB v3 API key — ID enrichment disabled when blank |
| `RATINGS_TTL` | `12h` | How long stored ratings are served before a request refreshes them |
| `RATINGS_PREFERRED_PROVIDER` | `justwatch` | `justwatch` or `mdblist`: wins when both have an IMDb / RT value |
| `MDBLIST_API_KEY` | _(empty)_ | Enables MDBList as a ratings provider |
| `MEDIA_DIR` | `./data/media` | Where disc pictures are stored (`discs/` below it); keep it on the same volume as the database and back both up |
| `BACKUP_DIR` | `./data/backups` | Where `metareel backup` and the `backup.create` job write archives (database without cache tables + `MEDIA_DIR`) |
| `BACKUP_KEEP` | `7` | Archives kept in `BACKUP_DIR`; older ones are deleted after each backup (0 keeps all) |
| `BARCODE_LOOKUP_ENABLED` | `true` | Look scanned disc barcodes up on UPCitemdb |
| `UPCITEMDB_API_KEY` | _(empty)_ | UPCitemdb paid plan; without it the free trial endpoint (about 100 lookups a day) is used |
| `SCRAPER_MIN_INTERVAL` | `2s` | Minimum gap between FlixPatrol page fetches across all jobs |
| `NETFLIX_TOP10_COUNTRIES` | _(empty)_ | Netflix per-country Top 10 to keep: ISO codes, empty = the FlixPatrol schedules' countries, `all` = every country |
| `VENUES_IMPORT_COUNTRIES` | `US,GB,IN` | Countries `venues.import` brings cinemas in for when a run names none (ISO codes, comma separated) |
| `VENUES_OVERPASS_URL` | `https://overpass-api.de/api/interpreter` | Overpass API instance `venues.import` reads OpenStreetMap from |
| `IMDB_DATASET_SCOPE` | `known` | `known` = only IMDb IDs metareel has, `all` = the whole dataset (~1.6M rows) |
| `DOWNLOAD_TIMEOUT` | `10m` | One Netflix / IMDb file download |
| `NETFLIX_TOP10_SEARCH` | `true` | Look Netflix titles' Netflix IDs up on Tudum's Top 10 search (an undocumented persisted GraphQL query, sent anonymously) |
| `NETFLIX_TOP10_SEARCH_QUERY_ID` | `592260c9-…` | Persisted query ID of Tudum's `Top10SearchQuery`; update when Netflix changes its page (errors say `PERSISTED_QUERY_NOT_FOUND`) |
| `NETFLIX_TOP10_SEARCH_QUERY_VERSION` | `102` | Its version |
| `ALERT_WEBHOOK_URL` | _(empty)_ | Webhook for failed runs and stale charts (contains a secret for some services; never logged) |
| `ALERT_WEBHOOK_FORMAT` | `json` | `json`, `slack`, `discord` or `ntfy` |
| `ALERT_STALE_CHART_HOURS` | `24` | Alert when a scheduled chart's next date has been due this long |
| `ALERT_COOLDOWN` | `12h` | Minimum time between repeats of one alert |
| `RUN_RETENTION_DAYS` | `90` | The maintenance job deletes older task runs and logs |
| `AUTH_REQUIRE_ADMIN_LOGIN` | `true` | Require a signed-in admin for the admin console and `/api/v1/admin`; `false` leaves them open (LAN only) |
| `AUTH_SESSION_ROTATE_AFTER` | `24h` | Minimum token age for rotation on refresh |
| `AUTH_SESSION_ROTATE_GRACE` | `2m` | Previous token acceptance window for in-flight requests |
| `AUTH_SESSION_MAX_LIFETIME` | `0` | Optional hard limit from login, zero disables it |
| `AUTH_ENDED_SESSION_RETENTION` | `720h` | How long maintenance keeps ended token hashes and reasons |
| `AUTH_SESSION_TTL` | `720h` | Window from login or rotation for a user's sign-in session |
| `AUTH_SESSION_IDLE_TIMEOUT` | `168h` | A session unused this long ends (capped at the TTL) |
| `AUTH_DEVICE_SESSION_TTL` | `4320h` | Window from login or rotation for a "remember this device" session (mobile app) |
| `AUTH_DEVICE_SESSION_IDLE_TIMEOUT` | `2160h` | A device session unused this long ends (capped at its TTL) |
| `AUTH_ADMIN_USERNAME` | _(empty)_ | Creates the first admin on startup while no users exist |
| `AUTH_ADMIN_PASSWORD` / `AUTH_ADMIN_PASSWORD_FILE` | _(empty)_ | That admin's password, or a file holding it (trailing newline trimmed); never logged |

---

## Project Layout

```
metareel/
├── cmd/
│   └── server/
│       └── main.go               # Entrypoint — loads config, calls server.Run
├── internal/
│   ├── client/
│   │   ├── resty.go              # Resty factory (timeout, retry, headers)
│   │   ├── tmdb.go               # TMDB REST client (search + external IDs)
│   │   ├── tmdb_details.go       # TMDB details + external IDs + watch providers (one call)
│   │   ├── justwatch.go          # JustWatch GraphQL client (title ID lookup)
│   │   ├── justwatch_offers.go   # a title's offers (service URLs) in many countries per request
│   │   ├── wikidata_sparql.go    # Wikidata SPARQL: IDs by TMDB ID, items by Netflix ID / label / QID
│   │   ├── netflix_top10.go      # Tudum Top 10 search (Netflix IDs) + season → show ID
│   │   └── download.go           # Netflix / IMDb file downloads, skipped when unchanged
│   ├── config/
│   │   └── config.go             # Config struct + Load() via caarlos0/env
│   ├── constants/
│   │   └── iso3166.go            # ISO 3166-1 alpha-2 country code enum
│   ├── handler/
│   │   └── handler.go            # Echo handlers + request parsing + error mapping
│   ├── mcpserver/                # MCP server at /mcp: read-only tools and report prompts over the services, API-key bearer auth
│   ├── openapi/
│   │   ├── openapi.go            # Embedded OpenAPI YAML + Swagger UI helpers
│   │   ├── spec/                 # public/admin OpenAPI specs
│   │   └── swaggerui/            # Embedded Swagger UI HTML templates
│   ├── repository/
│   │   ├── repository.go         # DB open + Goose migration bootstrap
│   │   ├── flixpatrol_repo.go    # Title + ranking upserts
│   │   ├── task_schedule_repo.go # Schedule CRUD + target management
│   │   ├── task_run_repo.go      # Task run + log persistence
│   │   ├── top10_read_repo.go    # Top 10 read queries
│   │   └── sqlc/                 # sqlc-generated code (do not edit)
│   ├── router/
│   │   └── router.go             # Route registration + middleware + static SPA
│   ├── scheduler/
│   │   ├── manager.go            # Asynq PeriodicTaskManager factory
│   │   └── provider.go           # DBPeriodicTaskConfigProvider (DB → cron specs)
│   ├── scraper/
│   │   ├── colly.go              # Colly collector factory (rate limit, async)
│   │   └── flixpatrol/
│   │       ├── scraper.go        # Top10URL builder + ScrapeTop10 + HTML parser
│   │       └── country.go        # FlixPatrol slug ↔ ISO 3166-1 alpha-2 mapping
│   ├── server/
│   │   └── server.go             # Dependency wiring + graceful shutdown
│   ├── service/
│   │   ├── flixpatrol_job.go      # Chart scrape (gaps, freshness, partial runs)
│   │   ├── title_matcher.go       # FlixPatrol title → TMDB / IMDb / RT matching
│   │   ├── title_enrich.go        # titles.enrich job (matching backlog + RT)
│   │   ├── title_metadata.go      # titles.metadata job (TMDB + Wikidata)
│   │   ├── netflix_import.go      # Netflix official Top 10 import + matching (netflix.titles.match)
│   │   ├── netflix_admin.go       # Netflix title / season mapping review (admin)
│   │   ├── netflix_ids.go         # Netflix IDs from Tudum's search, Netflix ID → TMDB
│   │   ├── mapping_writer.go      # the only writer of mappings: evidence, sessions, events, refresh queue
│   │   ├── mapping_compute.go     # a title's mapping from its and its linked titles' evidence
│   │   ├── title_mapping.go       # TMDB-keyed mapping: links + sharing (sync), mapping.refresh
│   │   ├── title_mapping_admin.go # mapping page: list, IDs per TMDB title, remap
│   │   ├── seasons.go             # season numbers: Netflix season titles, FlixPatrol TV rankings
│   │   ├── imdb_import.go         # IMDb ratings dataset import
│   │   ├── charts.go              # catalog, history, movers, leaderboards, changes, export
│   │   ├── title_overview.go      # title overview, stats, availability, lookup
│   │   ├── episodes.go            # tmdb.episodes.refresh job, episode calendar
│   │   ├── credits.go             # tmdb.credits.refresh job, title credits, people, people analytics
│   │   ├── analytics_release_patterns.go # binge / batch / weekly seasons and their chart runs
│   │   ├── analytics_spread.go    # spread lag: days from a title's first country to the others
│   │   ├── breakouts.go           # titles rising in several countries at once (+ title.breakout webhooks)
│   │   ├── discover.go            # hidden gems, trending elsewhere, subscription rotation
│   │   ├── release_dates.go       # movie release dates per country, streaming arrivals, release windows
│   │   ├── timeline.go            # title timeline: events from charts, availability, ratings, pageviews, Netflix, TMDB dates
│   │   ├── title_offers.go        # watch provider URLs from JustWatch offers (metadata refresh)
│   │   ├── analytics.go           # decay, similarity, release lag, ratings vs popularity, genres, Netflix calibration
│   │   ├── data_quality.go        # admin data-quality report
│   │   ├── maintenance.go, alerts.go, health.go
│   │   ├── task_schedule_admin.go # Admin CRUD + manual task enqueue
│   │   ├── title_admin.go         # Title metadata patch/update service
│   │   └── top10_read.go          # Read-only Top 10 query service
│   └── tasks/
│       ├── definition.go          # Task type constants + payload structs + constructors
│       ├── schedule.go            # schedule → task + enqueue options (Unique)
│       ├── handlers/
│       │   ├── runner.go          # task_runs / logs / alerts for every job
│       │   ├── jobs.go            # non-FlixPatrol job handlers
│       │   ├── flixpatrol.go      # Asynq handler: run scrape → queue matching / re-checks
│       │   └── mux.go             # Asynq ServeMux builder
│       └── runtime/
│           └── bootstrap.go       # Wires all task dependencies into a Bootstrap struct
├── db/
│   ├── migrations/
│   │   └── 000001_init.sql       # Full schema (titles, rankings, task_* tables)
│   └── queries/                  # sqlc input files (one per domain)
├── web/
│   └── dist/                     # Built SPA assets (not committed; mount or copy in)
├── mobile/                       # Expo / React Native app (own package.json; see mobile/README.md)
│   ├── src/api/schema.ts         # Generated from internal/openapi/spec/public.yaml
│   ├── src/theme/tokens.ts       # Generated from app/src/tokens.css
│   └── plugins/with-home-http.js # plain HTTP: local hosts on iOS, any host on Android
├── tools/
│   ├── go.mod                    # Isolated dev tool deps (air, asynqmon, miniredis)
│   └── cmd/devredis/main.go      # In-process miniredis server for local dev
├── .air.run.toml                 # Air run profile (hot reload only)
├── .air.debug.toml               # Air debug profile (hot reload + Delve)
├── Dockerfile                    # Multi-stage; final stage: scratch + static binary
├── docker-compose.yml            # server + redis (512 MB / 160 MB memory caps)
├── Makefile                      # All developer workflows
└── sqlc.yaml                     # sqlc codegen config
```

---

## Key Design Decisions

**Pure-Go SQLite (`modernc.org/sqlite`)**
No CGO dependency means the final Docker image is built on `scratch` and is fully static (~15–20 MB). The trade-off is that `modernc` is slightly slower than `mattn/go-sqlite3` for high-throughput write workloads — acceptable here since rankings are written by background jobs, not hot paths.

**Single SQLite writer connection, separate read pool**
`SetMaxOpenConns(1)` serializes all writes. Combined with WAL mode (reads don't block the writer), this eliminates `SQLITE_BUSY` under concurrent API + worker load without needing a mutex. Read-only services (charts, top 10, analytics, title overviews, history) use a second handle (`repository.OpenReadOnly`, `DATABASE_READ_CONNS` connections, each `PRAGMA query_only`) so API reads don't queue behind job writes or each other; services that also write (ratings, admin, jobs) stay on the writer. A write through the read pool fails with "readonly database".

Every connection, writer and readers, gets `foreign_keys=1` and a `busy_timeout` of at least 5000 ms from `repository.SafeDSN`, even when a custom `DATABASE_URL` leaves them out or turns them off (a longer timeout in the DSN is kept). The writer also gets `_txlock=immediate`: a transaction takes the write lock at `BEGIN`, where SQLite waits under `busy_timeout`, instead of upgrading a read snapshot on its first write, which fails at once with `SQLITE_BUSY` when another process (the `metareel user` CLI) wrote in between. In process this changes nothing, since the writer is one connection; WAL readers are never blocked by it. `synchronous` and `temp_store` stay as the DSN sets them.

**Asynq over a simpler cron package**
Asynq gives persistent, Redis-backed job state, retries with backoff, task deduplication, and the `PeriodicTaskManager` which can reload schedules from the DB every minute — meaning schedule changes take effect without a restart.

**Scrapes store charts; matching is a separate job**
A scrape fetches only chart pages, so it is quick and a slow or failing
upstream (JustWatch, TMDB, RT) can't stall or fail it. New titles are matched
by `titles.enrich` straight after; unmatched titles back off (1, 3, 7, 30
days) instead of costing lookups on every scrape.

**JustWatch-first, TMDB-fallback ID matching**
JustWatch returns both TMDB and IMDb IDs in a single call. TMDB is only queried if JustWatch fails, reducing external API rate-limit exposure.

**Partial runs and idempotent retries**
A failed chart page doesn't stop a run; the run is `partial` and asynq
retries it. Charts already stored for the date are skipped, so a retry only
fetches what failed.

**WAL checkpoint on shutdown**
`PRAGMA wal_checkpoint(FULL)` merges the write-ahead log into the main database file before closing. This ensures that any tool or backup script that opens only `metareel.db` (not the `-wal`/`-shm` side files) sees fully committed data.
