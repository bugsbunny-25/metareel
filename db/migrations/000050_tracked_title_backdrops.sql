-- +goose Up
-- The wide artwork of titles users track, so the page of a title that never
-- charted has some too. '' when TMDB has none; NULL means the row was cached
-- before this column existed, which is how the tracked.titles.refresh job
-- finds rows to backfill.
ALTER TABLE tracked_titles ADD COLUMN backdrop_path TEXT;

-- +goose Down
ALTER TABLE tracked_titles DROP COLUMN backdrop_path;
