-- Custom lists. Every statement is scoped by user_id, directly or through the
-- list it touches.

-- name: ListUserLists :many
SELECT id, name, note, numbered, created_at, updated_at
FROM user_lists
WHERE user_id = sqlc.arg(user_id)
ORDER BY updated_at DESC, id DESC;

-- name: CountUserLists :one
SELECT COUNT(*) FROM user_lists WHERE user_id = sqlc.arg(user_id);

-- name: GetUserList :one
SELECT id, name, note, numbered, created_at, updated_at
FROM user_lists
WHERE id = sqlc.arg(id) AND user_id = sqlc.arg(user_id);

-- name: CreateUserList :one
INSERT INTO user_lists (user_id, name, note, numbered)
VALUES (sqlc.arg(user_id), sqlc.arg(name), sqlc.narg(note), sqlc.arg(numbered))
RETURNING id;

-- name: UpdateUserList :execrows
UPDATE user_lists
SET name = sqlc.arg(name), note = sqlc.narg(note), numbered = sqlc.arg(numbered), updated_at = CURRENT_TIMESTAMP
WHERE id = sqlc.arg(id) AND user_id = sqlc.arg(user_id);

-- name: TouchUserList :execrows
UPDATE user_lists SET updated_at = CURRENT_TIMESTAMP
WHERE id = sqlc.arg(id) AND user_id = sqlc.arg(user_id);

-- name: DeleteUserList :execrows
DELETE FROM user_lists WHERE id = sqlc.arg(id) AND user_id = sqlc.arg(user_id);

-- ListUserListTitles is the titles of one list, or of all the user's lists
-- when list_id is 0, in the user's order, with what the user has seen of each.
-- Episode counts leave specials out.
-- name: ListUserListTitles :many
SELECT
    lt.list_id, lt.tmdb_kind, lt.tmdb_id, lt.position, lt.added_at,
    CAST(COALESCE(NULLIF(t.title, ''), NULLIF(c.title, ''), '') AS TEXT) AS title,
    CAST(COALESCE(NULLIF(t.release_date, ''), NULLIF(c.release_date, ''), '') AS TEXT) AS release_date,
    CAST(COALESCE(t.poster_path, c.poster_path, '') AS TEXT) AS poster_path,
    CAST(COALESCE(t.runtime, c.runtime, 0) AS INTEGER) AS runtime,
    CAST(COALESCE(t.genres, c.genres, '') AS TEXT) AS genres,
    i.average_rating AS imdb_rating,
    CAST(COALESCE(u.status, '') AS TEXT) AS status,
    u.rating,
    u.last_watched_at,
    CAST(COALESCE(u.watch_count, 0) AS INTEGER) AS watch_count,
    CAST(COALESCE(u.episodes_watched, 0) AS INTEGER) AS episodes_watched,
    CAST(CASE WHEN lt.tmdb_kind = 'tv' THEN COALESCE((SELECT COUNT(*) FROM tracked_episodes e
        WHERE e.tmdb_id = lt.tmdb_id AND e.season_number > 0 AND e.air_date <> ''
          AND e.air_date <= CAST(sqlc.arg(today) AS TEXT)), 0) ELSE 0 END AS INTEGER) AS aired_episodes,
    CAST(CASE WHEN lt.tmdb_kind = 'tv' THEN COALESCE((SELECT COUNT(*) FROM tracked_episodes e
        WHERE e.tmdb_id = lt.tmdb_id AND e.season_number > 0 AND e.air_date <> ''
          AND e.air_date <= CAST(sqlc.arg(today) AS TEXT)
          AND EXISTS (SELECT 1 FROM watch_entries w
                      WHERE w.user_id = l.user_id AND w.tmdb_kind = 'tv' AND w.tmdb_id = e.tmdb_id
                        AND w.season_number = e.season_number AND w.episode_number = e.episode_number)), 0)
        ELSE 0 END AS INTEGER) AS watched_episodes
FROM user_lists l
JOIN user_list_titles lt ON lt.list_id = l.id
LEFT JOIN tmdb_titles t ON t.tmdb_kind = lt.tmdb_kind AND t.tmdb_id = lt.tmdb_id
LEFT JOIN tracked_titles c ON c.tmdb_kind = lt.tmdb_kind AND c.tmdb_id = lt.tmdb_id
LEFT JOIN imdb_ratings i ON i.imdb_id = COALESCE(NULLIF(t.imdb_id, ''), NULLIF(c.imdb_id, ''))
LEFT JOIN user_titles u ON u.user_id = l.user_id AND u.tmdb_kind = lt.tmdb_kind AND u.tmdb_id = lt.tmdb_id
WHERE l.user_id = sqlc.arg(user_id)
  AND (CAST(sqlc.arg(list_id) AS INTEGER) = 0 OR l.id = sqlc.arg(list_id))
ORDER BY lt.list_id, lt.position, lt.added_at, lt.tmdb_kind, lt.tmdb_id;

-- name: CountUserListTitles :one
SELECT COUNT(*) FROM user_list_titles WHERE list_id = sqlc.arg(list_id);

-- name: NextUserListPosition :one
SELECT CAST(COALESCE(MAX(position), 0) + 1 AS INTEGER) AS next_position
FROM user_list_titles WHERE list_id = sqlc.arg(list_id);

-- MakeRoomInUserList moves the titles from a position on one down, so a title
-- can go back where it was.
-- name: MakeRoomInUserList :exec
UPDATE user_list_titles SET position = position + 1
WHERE list_id = sqlc.arg(list_id) AND position >= sqlc.arg(position);

-- name: AddUserListTitle :execrows
INSERT INTO user_list_titles (list_id, tmdb_kind, tmdb_id, position)
VALUES (sqlc.arg(list_id), sqlc.arg(tmdb_kind), sqlc.arg(tmdb_id), sqlc.arg(position))
ON CONFLICT(list_id, tmdb_kind, tmdb_id) DO NOTHING;

-- name: HasUserListTitle :one
SELECT COUNT(*) FROM user_list_titles
WHERE list_id = sqlc.arg(list_id) AND tmdb_kind = sqlc.arg(tmdb_kind) AND tmdb_id = sqlc.arg(tmdb_id);

-- name: DeleteUserListTitle :execrows
DELETE FROM user_list_titles
WHERE list_id = sqlc.arg(list_id) AND tmdb_kind = sqlc.arg(tmdb_kind) AND tmdb_id = sqlc.arg(tmdb_id);

-- name: ListUserListOrder :many
SELECT tmdb_kind, tmdb_id FROM user_list_titles
WHERE list_id = sqlc.arg(list_id)
ORDER BY position, added_at, tmdb_kind, tmdb_id;

-- name: SetUserListTitlePosition :exec
UPDATE user_list_titles SET position = sqlc.arg(position)
WHERE list_id = sqlc.arg(list_id) AND tmdb_kind = sqlc.arg(tmdb_kind) AND tmdb_id = sqlc.arg(tmdb_id);
