-- Personal export (GET /api/v1/me/export): everything one user entered.
-- Every query is scoped by user_id; shared rows (titles, venues, disc
-- releases) are read only through the user's own rows.

-- name: ExportWatches :many
SELECT
    w.id, w.subject_kind, w.tmdb_kind, w.tmdb_id, w.season_number, w.episode_number,
    w.ended_at, w.started_at, w.tz, w.watched_on, w.time_precision,
    w.rating, w.liked, w.is_rewatch, w.watch_number, w.notes, w.venue_kind, w.source,
    w.venue_name_at_watch, w.venue_city_at_watch, w.seat, w.screening_type, w.event_name, w.with_qa,
    w.price_minor, w.fees_minor, w.concessions_minor, w.face_value_minor, w.currency, w.tickets_count, w.booking_source,
    w.provider_name, w.monetization, w.media, w.edition, w.device,
    w.dimension, w.resolution, w.hdr, w.audio_format, w.frame_rate, w.audio_language, w.subtitle_language,
    w.content_aspect_ratio_text, w.content_aspect_variable, w.screen_aspect_ratio,
    w.screen_width, w.screen_height, w.screen_dim_unit,
    w.created_at, w.updated_at, w.utc_offset_minutes,
    CAST(COALESCE(vs.name, '') AS TEXT) AS screen_name,
    vs.number AS screen_number,
    CAST(COALESCE(NULLIF(t.title, ''), NULLIF(tt.title, ''), '') AS TEXT) AS title,
    CAST(COALESCE(CAST(substr(COALESCE(NULLIF(t.release_date, ''), NULLIF(tt.release_date, '')), 1, 4) AS INTEGER), tt.year, 0) AS INTEGER) AS year,
    CAST(COALESCE(t.imdb_id, '') AS TEXT) AS imdb_id,
    CAST(COALESCE(s.plan, '') AS TEXT) AS subscription_plan,
    CAST(COALESCE((SELECT json_group_array(x.name) FROM (SELECT ut.name FROM watch_entry_tags wt JOIN user_tags ut ON ut.id = wt.tag_id
        WHERE wt.entry_id = w.id AND ut.user_id = w.user_id ORDER BY ut.name COLLATE NOCASE, ut.id) x), '[]') AS TEXT) AS tags_json,
    CAST(COALESCE((SELECT json_group_array(x.slug) FROM (SELECT f.slug FROM watch_entry_formats wf JOIN watch_formats f ON f.id = wf.format_id
        WHERE wf.entry_id = w.id ORDER BY f.slug) x), '[]') AS TEXT) AS formats_json
FROM watch_entries w
LEFT JOIN tracked_titles tt ON tt.tmdb_kind = w.tmdb_kind AND tt.tmdb_id = w.tmdb_id
LEFT JOIN tmdb_titles t ON t.tmdb_kind = w.tmdb_kind AND t.tmdb_id = w.tmdb_id
LEFT JOIN cinema_subscriptions s ON s.id = w.subscription_id AND s.user_id = w.user_id
LEFT JOIN venue_screens vs ON vs.id = w.screen_id
WHERE w.user_id = sqlc.arg(user_id)
ORDER BY w.ended_at, w.id;

-- name: ExportTitles :many
SELECT
    u.tmdb_kind, u.tmdb_id, u.status, u.rating, u.favorite, u.watchlist_position, u.watchlist_note,
    u.first_watched_at, u.last_watched_at, u.watch_count, u.episodes_watched, u.created_at, u.updated_at,
    CAST(COALESCE(NULLIF(t.title, ''), NULLIF(tt.title, ''), '') AS TEXT) AS title,
    CAST(COALESCE(CAST(substr(COALESCE(NULLIF(t.release_date, ''), NULLIF(tt.release_date, '')), 1, 4) AS INTEGER), tt.year, 0) AS INTEGER) AS year,
    CAST(COALESCE(t.imdb_id, '') AS TEXT) AS imdb_id
FROM user_titles u
LEFT JOIN tracked_titles tt ON tt.tmdb_kind = u.tmdb_kind AND tt.tmdb_id = u.tmdb_id
LEFT JOIN tmdb_titles t ON t.tmdb_kind = u.tmdb_kind AND t.tmdb_id = u.tmdb_id
WHERE u.user_id = sqlc.arg(user_id)
ORDER BY u.status, u.watchlist_position, u.created_at, u.tmdb_kind, u.tmdb_id;

-- name: ExportTags :many
SELECT ut.name, ut.created_at,
    CAST((SELECT COUNT(*) FROM watch_entry_tags wt WHERE wt.tag_id = ut.id) AS INTEGER) AS watches
FROM user_tags ut
WHERE ut.user_id = sqlc.arg(user_id)
ORDER BY ut.name COLLATE NOCASE;

-- name: ExportLists :many
SELECT l.id, l.name, l.note, l.numbered, l.created_at, l.updated_at,
    CAST(COALESCE((SELECT json_group_array(json_object('position', x.position, 'tmdb_kind', x.tmdb_kind, 'tmdb_id', x.tmdb_id,
        'imdb_id', x.imdb_id, 'title', x.title, 'year', x.year, 'added_at', x.added_at)) FROM (
        SELECT ROW_NUMBER() OVER (ORDER BY lt.position, lt.added_at, lt.tmdb_kind, lt.tmdb_id) AS position,
            lt.tmdb_kind, lt.tmdb_id, lt.added_at,
            COALESCE(NULLIF(t.imdb_id, ''), tt.imdb_id, '') AS imdb_id,
            COALESCE(NULLIF(t.title, ''), NULLIF(tt.title, ''), '') AS title,
            COALESCE(CAST(substr(COALESCE(NULLIF(t.release_date, ''), NULLIF(tt.release_date, '')), 1, 4) AS INTEGER), tt.year, 0) AS year
        FROM user_list_titles lt
        LEFT JOIN tracked_titles tt ON tt.tmdb_kind = lt.tmdb_kind AND tt.tmdb_id = lt.tmdb_id
        LEFT JOIN tmdb_titles t ON t.tmdb_kind = lt.tmdb_kind AND t.tmdb_id = lt.tmdb_id
        WHERE lt.list_id = l.id ORDER BY 1) x), '[]') AS TEXT) AS titles_json
FROM user_lists l
WHERE l.user_id = sqlc.arg(user_id)
ORDER BY l.created_at, l.id;

-- name: ExportSubscriptions :many
SELECT id, plan, chain, price_minor, currency, period, started_on, ended_on, note, created_at,
    CAST(COALESCE((SELECT json_group_array(json_object('started_on', x.started_on, 'ended_on', x.ended_on)) FROM (
        SELECT p.started_on, p.ended_on FROM cinema_subscription_periods p WHERE p.subscription_id = s.id
        ORDER BY p.started_on, p.rowid) x), '[]') AS TEXT) AS periods_json,
    CAST(COALESCE((SELECT json_group_array(json_object('effective_on', x.effective_on, 'price_minor', x.price_minor)) FROM (
        SELECT pr.effective_on, pr.price_minor FROM cinema_subscription_prices pr WHERE pr.subscription_id = s.id
        ORDER BY pr.effective_on, pr.rowid) x), '[]') AS TEXT) AS prices_json
FROM cinema_subscriptions s
WHERE s.user_id = sqlc.arg(user_id)
ORDER BY s.started_on, s.id;

-- name: ExportDiscs :many
SELECT
    c.id, c.purchased_on, c.price_minor, c.currency, c.retailer, c.condition, c.notes, c.created_at,
    r.id AS release_id, r.barcode, r.title AS release_title, r.edition, r.media_format, r.packaging,
    r.has_slipcover, r.region, r.country, r.studio, r.label, r.release_date,
    r.discs, r.special_features, r.notes AS release_notes,
    CAST(COALESCE((SELECT json_group_array(json_object('tmdb_kind', x.tmdb_kind, 'tmdb_id', x.tmdb_id, 'season_number', x.season_number)) FROM (
        SELECT rt.tmdb_kind, rt.tmdb_id, rt.season_number FROM disc_release_titles rt WHERE rt.release_id = r.id
        ORDER BY rt.position) x), '[]') AS TEXT) AS titles_json
FROM disc_copies c
JOIN disc_releases r ON r.id = c.release_id
WHERE c.user_id = sqlc.arg(user_id)
ORDER BY c.created_at, c.id;

-- ExportDiscParts is the parts of the box sets the user owns a copy of.
-- name: ExportDiscParts :many
SELECT
    p.id, p.parent_id, p.position, p.barcode, p.title, p.edition, p.media_format, p.packaging,
    p.has_slipcover, p.region, p.country, p.studio, p.label, p.release_date,
    p.discs, p.special_features, p.notes,
    CAST(COALESCE((SELECT json_group_array(json_object('tmdb_kind', x.tmdb_kind, 'tmdb_id', x.tmdb_id, 'season_number', x.season_number)) FROM (
        SELECT rt.tmdb_kind, rt.tmdb_id, rt.season_number FROM disc_release_titles rt WHERE rt.release_id = p.id
        ORDER BY rt.position) x), '[]') AS TEXT) AS titles_json
FROM disc_releases p
WHERE p.parent_id IN (SELECT c.release_id FROM disc_copies c WHERE c.user_id = sqlc.arg(user_id))
ORDER BY p.parent_id, p.position, p.id;

-- name: ExportPreferences :one
SELECT CAST(COALESCE((SELECT data FROM user_preferences WHERE user_id = sqlc.arg(user_id)), '{}') AS TEXT) AS data;
