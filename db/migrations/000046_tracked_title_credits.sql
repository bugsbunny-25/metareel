-- +goose Up
-- Cast and key crew of titles users track, so personal People stats cover
-- titles that never charted. tmdb_credits references tmdb_titles, and
-- tracked-only titles must stay out of tmdb_titles (the mapping and metadata
-- jobs work from it), so they get their own table. People are shared with
-- tmdb_credits through tmdb_people.
CREATE TABLE tracked_title_credits (
    tmdb_kind     TEXT NOT NULL,
    tmdb_id       TEXT NOT NULL,
    person_id     INTEGER NOT NULL REFERENCES tmdb_people(person_id),
    credit_type   TEXT NOT NULL,         -- cast | crew (validated in Go)
    job           TEXT NOT NULL,         -- '' for cast; Director, Screenplay, Creator, ...
    department    TEXT NOT NULL,
    character     TEXT,
    credit_order  INTEGER NOT NULL,
    episodes      INTEGER,
    PRIMARY KEY (tmdb_kind, tmdb_id, credit_type, job, person_id),
    FOREIGN KEY (tmdb_kind, tmdb_id) REFERENCES tracked_titles(tmdb_kind, tmdb_id) ON DELETE CASCADE
) WITHOUT ROWID;
CREATE INDEX idx_tracked_title_credits_person ON tracked_title_credits(person_id);

-- When the credits were last stored; NULL = never, which is how the
-- tracked.titles.refresh job finds rows to backfill.
ALTER TABLE tracked_titles ADD COLUMN credits_fetched_at TEXT;

-- +goose Down
ALTER TABLE tracked_titles DROP COLUMN credits_fetched_at;
DROP INDEX idx_tracked_title_credits_person;
DROP TABLE tracked_title_credits;
