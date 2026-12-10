-- +goose Up
-- Logging or deleting a single episode now moves a show between watching and
-- completed (advanceShowStatus), as marking always did. Before that, a show
-- watched one logged episode at a time kept its watchlist, empty or watching
-- status.
-- This applies the same rule to those shows: completed when every aired
-- episode outside specials has been seen, watching otherwise. As in 000047,
-- only rows whose last change came from a watch are touched, so a status set
-- by hand after the newest watch stays.
UPDATE user_titles
SET status = CASE
        WHEN (SELECT COUNT(*) FROM tracked_episodes e
              WHERE e.tmdb_id = user_titles.tmdb_id AND e.season_number > 0
                AND e.air_date IS NOT NULL AND e.air_date <> '' AND e.air_date <= date('now')) > 0
         AND NOT EXISTS (SELECT 1 FROM tracked_episodes e
                         WHERE e.tmdb_id = user_titles.tmdb_id AND e.season_number > 0
                           AND e.air_date IS NOT NULL AND e.air_date <> '' AND e.air_date <= date('now')
                           AND NOT EXISTS (SELECT 1 FROM watch_entries w
                                           WHERE w.user_id = user_titles.user_id AND w.tmdb_kind = 'tv'
                                             AND w.tmdb_id = e.tmdb_id AND w.season_number = e.season_number
                                             AND w.episode_number = e.episode_number))
        THEN 'completed' ELSE 'watching' END,
    watchlist_position = NULL,
    updated_at = CURRENT_TIMESTAMP
WHERE tmdb_kind = 'tv'
  AND status IN ('', 'watchlist', 'watching')
  AND EXISTS (SELECT 1 FROM tracked_episodes e
              JOIN watch_entries w ON w.tmdb_id = e.tmdb_id AND w.season_number = e.season_number
                                  AND w.episode_number = e.episode_number
              WHERE w.user_id = user_titles.user_id AND w.tmdb_kind = 'tv'
                AND e.tmdb_id = user_titles.tmdb_id AND e.season_number > 0)
  AND updated_at <= (SELECT MAX(w.updated_at) FROM watch_entries w
                     WHERE w.user_id = user_titles.user_id
                       AND w.tmdb_kind = user_titles.tmdb_kind
                       AND w.tmdb_id = user_titles.tmdb_id);

-- +goose Down
-- Nothing to undo: the previous status of each row is not kept.
SELECT 1;
