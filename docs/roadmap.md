# Roadmap

Open work and the decisions behind it, as of 2026-12-22. Remove an item when it ships.

## Open

**Approved designs.** Follow-through motion, Undo and nine design changes, in order, with their status:
[design/README.md](design/README.md).

**Read performance.** Do this only if measurements show a problem: title-page latency during a
scrape, and `EXPLAIN QUERY PLAN` on the chart and venue queries. Candidates:

- Ratings are fetched one title at a time (`GetTitleRatings`, called from `ratings_batch.go`,
  `title_facts.go` and `analytics.go` in `internal/service`).
- `COUNT(DISTINCT d.ranked_on)` subqueries in `db/queries/top10_read.sql` could be a CTE.
- More reads could use the read-only pool; venue search could use FTS5; `synchronous=NORMAL`.

**Letterboxd import.** Planned, not scheduled. Reuse the import service behind TV Time and Suite.
Export in Letterboxd's format already exists.

**Checks still to do on real hardware.** Motion and haptics on a phone, screen readers, and web LCP
and INP (see [motion.md](motion.md)).

**Ideas, not planned.** Plex or Jellyfin sync, custom lists, and a SQLite job runner in place of
Redis and Asynq.

## Decided (2026-12-09)

- A fresh install requires admin login (`AUTH_REQUIRE_ADMIN_LOGIN` defaults to `true`).
- Venues have an owner. Readers edit or delete only their own; imported OpenStreetMap venues and
  other people's are admin-only.
- The public Android APK allows cleartext HTTP to any host, so `http://` home servers work. The
  weaker transport security was accepted.
- `mobile-checks` is a required check on `main`; `web-build` and `app-build` are optional.
- Physical media stays, always on.
- Not doing: trimming physical media, dropping the fold module, household or social features.
