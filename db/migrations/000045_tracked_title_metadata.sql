-- +goose Up
-- Genres, origin countries and original language for titles users track,
-- so personal stats cover titles that never charted (those are not in
-- tmdb_titles). genres is a JSON array of names, '[]' when TMDB lists none;
-- NULL means the row was cached before these columns existed, which is how
-- the tracked.titles.refresh job finds rows to backfill.
ALTER TABLE tracked_titles ADD COLUMN genres TEXT;
ALTER TABLE tracked_titles ADD COLUMN origin_countries TEXT;  -- JSON array of ISO 3166-1 codes
ALTER TABLE tracked_titles ADD COLUMN original_language TEXT; -- ISO 639-1

INSERT INTO task_schedules (task_type, name, enabled, max_retries, request_delay_seconds)
VALUES ('tracked.titles.refresh', 'Tracked titles', 1, 2, 0)
ON CONFLICT(name) DO NOTHING;
INSERT INTO task_schedule_run_times (schedule_id, run_time_utc)
SELECT id, '05:45' FROM task_schedules WHERE name = 'Tracked titles'
ON CONFLICT(schedule_id, run_time_utc) DO NOTHING;

-- +goose Down
DELETE FROM task_schedules WHERE task_type = 'tracked.titles.refresh';
ALTER TABLE tracked_titles DROP COLUMN original_language;
ALTER TABLE tracked_titles DROP COLUMN origin_countries;
ALTER TABLE tracked_titles DROP COLUMN genres;
