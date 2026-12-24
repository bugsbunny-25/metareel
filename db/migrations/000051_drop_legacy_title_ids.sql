-- +goose Up
-- The IDs and Rotten Tomatoes backoff that titles and Netflix titles kept
-- themselves. 000014 moved them to tmdb_titles and the mapping evidence and
-- left these for one release, for rollback; nothing reads or writes them.
DROP INDEX idx_titles_imdb_id;
ALTER TABLE titles DROP COLUMN legacy_imdb_id;
ALTER TABLE titles DROP COLUMN legacy_rt_url;
ALTER TABLE titles DROP COLUMN legacy_justwatch_id;
ALTER TABLE titles DROP COLUMN legacy_wikidata_id;
ALTER TABLE titles DROP COLUMN legacy_rt_attempts;
ALTER TABLE titles DROP COLUMN legacy_next_rt_at;
ALTER TABLE netflix_titles DROP COLUMN legacy_imdb_id;

-- +goose Down
-- The columns come back empty: 000014's Down expects them.
ALTER TABLE netflix_titles ADD COLUMN legacy_imdb_id TEXT;
ALTER TABLE titles ADD COLUMN legacy_next_rt_at DATETIME;
ALTER TABLE titles ADD COLUMN legacy_rt_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE titles ADD COLUMN legacy_wikidata_id TEXT;
ALTER TABLE titles ADD COLUMN legacy_justwatch_id TEXT;
ALTER TABLE titles ADD COLUMN legacy_rt_url TEXT;
ALTER TABLE titles ADD COLUMN legacy_imdb_id TEXT;
CREATE INDEX idx_titles_imdb_id ON titles(legacy_imdb_id);
