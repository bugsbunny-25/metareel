-- +goose Up
ALTER TABLE sessions ADD COLUMN rotated_at DATETIME;
ALTER TABLE sessions ADD COLUMN prev_token_hash TEXT;
ALTER TABLE sessions ADD COLUMN prev_valid_until DATETIME;
CREATE UNIQUE INDEX sessions_previous ON sessions(prev_token_hash) WHERE prev_token_hash IS NOT NULL;

CREATE TABLE ended_sessions (
    token_hash TEXT PRIMARY KEY,
    session_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    reason TEXT NOT NULL CHECK (reason IN ('expired','idle','revoked','logout','password_change','token_reuse','user_disabled')),
    ended_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX ended_sessions_legacy ON ended_sessions(token_hash) WHERE token_hash NOT GLOB 'sha256:*';
CREATE INDEX ended_sessions_time ON ended_sessions(ended_at);

-- Ending a session is one UPDATE. The reason exists only during the
-- statement. Direct deletes (including user cascades) count as revocation.
ALTER TABLE sessions ADD COLUMN end_reason TEXT;
-- +goose StatementBegin
CREATE TRIGGER end_session AFTER UPDATE OF end_reason ON sessions
WHEN NEW.end_reason IS NOT NULL BEGIN
    DELETE FROM sessions WHERE id = NEW.id;
END;
-- +goose StatementEnd
-- +goose StatementBegin
CREATE TRIGGER archive_session BEFORE DELETE ON sessions BEGIN
    INSERT INTO ended_sessions(token_hash, session_id, user_id, reason)
    VALUES (OLD.token_hash, OLD.id, OLD.user_id, COALESCE(OLD.end_reason, 'revoked'));
    INSERT INTO ended_sessions(token_hash, session_id, user_id, reason)
    SELECT OLD.prev_token_hash, OLD.id, OLD.user_id, COALESCE(OLD.end_reason, 'revoked')
    WHERE OLD.prev_token_hash IS NOT NULL;
END;
-- +goose StatementEnd

-- +goose Down
DROP TRIGGER archive_session;
DROP TRIGGER end_session;
DROP TABLE ended_sessions;
DROP INDEX sessions_previous;
ALTER TABLE sessions DROP COLUMN end_reason;
ALTER TABLE sessions DROP COLUMN prev_valid_until;
ALTER TABLE sessions DROP COLUMN prev_token_hash;
ALTER TABLE sessions DROP COLUMN rotated_at;
