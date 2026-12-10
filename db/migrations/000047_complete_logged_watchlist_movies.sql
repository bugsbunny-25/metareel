-- +goose Up
-- Logging a movie now moves it from watchlist/watching to completed
-- (TrackingService.completeMovie). Before that change a logged movie stayed on
-- the watchlist, so this completes the ones left behind. Only rows whose last
-- change came from a watch (updated_at no later than the newest watch's) are
-- touched: a film put back on the watchlist after it was watched, to see it
-- again, has a later updated_at and stays where it is.
UPDATE user_titles
SET status = 'completed',
    watchlist_position = NULL,
    updated_at = CURRENT_TIMESTAMP
WHERE tmdb_kind = 'movie'
  AND status IN ('watchlist', 'watching')
  AND watch_count > 0
  AND updated_at <= (SELECT MAX(w.updated_at) FROM watch_entries w
                     WHERE w.user_id = user_titles.user_id
                       AND w.tmdb_kind = user_titles.tmdb_kind
                       AND w.tmdb_id = user_titles.tmdb_id);

-- +goose Down
-- Nothing to undo: the previous status of each row is not kept.
SELECT 1;
