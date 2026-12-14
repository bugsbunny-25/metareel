package service

import (
	"context"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"strconv"
	"time"

	"github.com/bugsbunny-25/metareel/internal/repository"
)

var (
	ErrSessionExpired = fmt.Errorf("session expired: %w", ErrSessionInvalid)
	ErrSessionRevoked = fmt.Errorf("session revoked: %w", ErrSessionInvalid)
	ErrTokenRotated   = errors.New("token rotated")
)

type RefreshResult struct {
	LoginResult
	Rotated bool `json:"rotated"`
}

type endedSession struct {
	id    int64
	cause error
	reuse bool
}

func (e *endedSession) Error() string { return ErrSessionInvalid.Error() }
func (e *endedSession) Unwrap() error { return e.cause }

// AuthFailure records only the sanitized reason and request metadata.
// Deduplicate by session ID so both generations share the same allowance.
func (s *SessionService) AuthFailure(err error, ip, path string) string {
	code, reason := "invalid_token", "unknown_token"
	var ended *endedSession
	switch {
	case errors.Is(err, ErrInvalidLogin):
		code, reason = "invalid_credentials", "bad_password"
	case errors.As(err, &ended):
		code = "session_revoked"
		if errors.Is(err, ErrSessionExpired) {
			code = "session_expired"
		}
		reason = code
		if ended.reuse {
			reason = "token_reuse"
		} else if !s.failureLimits.get(strconv.FormatInt(ended.id, 10), 10*time.Minute, 1).Allow() {
			return code
		}
	}
	if s != nil {
		s.log.Warn("auth failure", "reason", reason, "ip", ip, "path", path)
	}
	return code
}

// resolve bypasses the cache for refresh. Ordinary reads may use a previous
// token during grace, but it must never be cached as a current credential.
func (s *SessionService) resolve(ctx context.Context, token, ip string) (repository.SessionRecord, error) {
	var zero repository.SessionRecord
	if !looksLikeSessionToken(token) {
		return zero, ErrSessionInvalid
	}
	hash := hashSessionToken(token)
	rec, err := s.repo.GetActiveSession(ctx, hash, s.cfg.idle())
	if errors.Is(err, sql.ErrNoRows) {
		failure := s.classify(ctx, hash)
		if !errors.Is(failure, sql.ErrNoRows) {
			return zero, failure
		}
		if !s.legacyPossible(ctx) && !s.archivedLegacy.Load() {
			return zero, ErrSessionInvalid
		}
		if !allowLegacy(s.legacyLimits, ip) {
			return zero, ErrRateLimited
		}
		hash = legacySessionHash(token)
		rec, err = s.repo.GetActiveSession(ctx, hash, s.cfg.idle())
		if errors.Is(err, sql.ErrNoRows) {
			err = s.classify(ctx, hash)
			if errors.Is(err, sql.ErrNoRows) {
				err = ErrSessionInvalid
			}
		}
	}
	if err != nil {
		return zero, err
	}
	now := s.now()
	if !now.Before(s.expiry(rec)) {
		return zero, s.end(ctx, rec.ID, hash, "expired")
	}
	if rec.Previous && !now.Before(rec.PrevValidUntil) {
		return zero, s.end(ctx, rec.ID, hash, "token_reuse")
	}
	return rec, nil
}

func (s *SessionService) classify(ctx context.Context, hash string) error {
	id, reason, err := s.repo.LookupEndedSession(ctx, hash)
	if err != nil {
		return err
	}
	s.forgetSession(id, hash)
	if reason == "expired" || reason == "idle" {
		return &endedSession{id: id, cause: ErrSessionExpired}
	}
	if reason == "token_reuse" {
		// Distinguish reuse of a live session from another request after revocation.
		prev, _, err := s.repo.GetSessionByPrevHash(ctx, hash)
		if err == nil {
			return s.end(ctx, prev, hash, reason)
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return err
		}
	}
	return &endedSession{id: id, cause: ErrSessionRevoked}
}

func (s *SessionService) end(ctx context.Context, id int64, hash, reason string) error {
	if err := s.repo.EndSession(ctx, id, hash, reason); err != nil {
		return err
	}
	s.forgetSession(id, hash)
	if reason == "expired" {
		return &endedSession{id: id, cause: ErrSessionExpired}
	}
	return &endedSession{id: id, cause: ErrSessionRevoked, reuse: true}
}

func (s *SessionService) expiry(rec repository.SessionRecord) time.Time {
	if cap := rec.CreatedAt.Add(s.cfg.MaxLifetime); s.cfg.MaxLifetime > 0 && cap.Before(rec.ExpiresAt) {
		return cap
	}
	return rec.ExpiresAt
}

func (s *SessionService) Refresh(ctx context.Context, token, ip string) (*RefreshResult, error) {
	s.mu.Lock()
	gen := s.revGen
	s.mu.Unlock()
	rec, err := s.resolve(ctx, token, ip)
	if err != nil {
		return nil, err
	}
	if !s.refreshLimits.get(strconv.FormatInt(rec.ID, 10), 10*time.Second, 5).Allow() {
		return nil, ErrRateLimited
	}
	if rec.Previous {
		return nil, ErrTokenRotated
	}
	now := s.now().UTC().Truncate(time.Second)
	issued := rec.RotatedAt
	if issued.IsZero() {
		issued = rec.CreatedAt
	}
	rotate := now.Sub(issued) >= s.cfg.RotateAfter
	if rotate {
		next, hash, err := generateSessionToken()
		if err != nil {
			return nil, err
		}
		ttl := s.cfg.TTL
		if rec.RememberDevice {
			ttl = s.cfg.DeviceTTL
		}
		rec.ExpiresAt = now.Add(ttl)
		rec.ExpiresAt = s.expiry(rec)
		until := now.Add(s.cfg.RotateGrace)
		won, err := s.repo.RotateSession(ctx, rec, hash, now, until, rec.ExpiresAt, s.cfg.idle())
		if err != nil {
			return nil, err
		}
		if !won {
			return nil, ErrTokenRotated
		}
		s.forgetDigest(hashSessionToken(token))
		// Only our own invalidation is expected. A concurrent revoke prevents caching.
		gen++
		legacy := isLegacyDigest(rec.TokenHash)
		rec.TokenHash, rec.RotatedAt, rec.PrevValidUntil = hash, now, until
		token = next
		s.cacheSession(gen, hash, rec, now)
		if legacy || s.legacy.Load() == legacyPresent {
			s.refreshLegacy(ctx)
		}
	} else if err := s.repo.TouchSession(ctx, rec.ID); err != nil {
		return nil, err
	}
	return &RefreshResult{Rotated: rotate, LoginResult: LoginResult{
		Token: token, SessionID: rec.ID, ExpiresAt: s.expiry(rec), RememberDevice: rec.RememberDevice,
		ProbeKey: hex.EncodeToString(probeKey(rec.TokenHash)), User: SessionUser{ID: rec.UserID, Username: rec.Username, Role: rec.Role},
	}}, nil
}
