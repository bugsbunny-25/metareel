-- +goose Up
-- Lists a user makes themselves ("Bank holiday films"), films and shows mixed.
-- The watchlist is not one of them: it stays a status in user_titles. How much
-- of a list was seen comes from the diary, so nothing about it is stored here.
CREATE TABLE user_lists (
    id         INTEGER PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    note       TEXT,
    numbered   INTEGER NOT NULL DEFAULT 1,  -- 0 = shown without numbers
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP -- renamed, or its titles changed
);
CREATE INDEX idx_user_lists_user ON user_lists(user_id, updated_at);

CREATE TABLE user_list_titles (
    list_id   INTEGER NOT NULL REFERENCES user_lists(id) ON DELETE CASCADE,
    tmdb_kind TEXT NOT NULL,                -- movie | tv
    tmdb_id   TEXT NOT NULL,
    position  INTEGER NOT NULL,             -- 1-based, the user's order
    added_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (list_id, tmdb_kind, tmdb_id)
) WITHOUT ROWID;

-- The IMDb ID of titles users track, so the watchlist can show and filter by
-- the IMDb rating of a title that never charted. '' when TMDB has none; NULL
-- means the row was cached before this column existed, which is how the
-- tracked.titles.refresh job finds rows to backfill.
ALTER TABLE tracked_titles ADD COLUMN imdb_id TEXT;

-- An episode's own picture and description, for the season lists. Filled when
-- a show's episodes are next fetched (at most a day after someone opens it).
ALTER TABLE tracked_episodes ADD COLUMN still_path TEXT;
ALTER TABLE tracked_episodes ADD COLUMN overview TEXT;

-- +goose Down
ALTER TABLE tracked_episodes DROP COLUMN overview;
ALTER TABLE tracked_episodes DROP COLUMN still_path;
ALTER TABLE tracked_titles DROP COLUMN imdb_id;
DROP TABLE user_list_titles;
DROP TABLE user_lists;
