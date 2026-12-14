package service

import (
	"database/sql"
	"errors"
	"strings"
	"testing"
	"time"
)

func TestRefreshRotation(t *testing.T) {
	ctx := t.Context()
	f := newAuthFixture(t)
	if _, err := f.users.Create(ctx, "alice", "long enough pw", RoleReader); err != nil {
		t.Fatal(err)
	}
	s := f.sessions
	login, err := s.Login(ctx, LoginInput{Username: "alice", Password: "long enough pw", RememberDevice: true})
	if err != nil {
		t.Fatal(err)
	}
	same, err := s.Refresh(ctx, login.Token, "")
	if err != nil || same.Rotated || same.LoginResult != *login {
		t.Fatalf("unexpected initial refresh: %v", err)
	}
	if _, err = s.Lookup(ctx, login.Token); err != nil {
		t.Fatal(err)
	}
	if _, err = f.sqlDB.Exec("UPDATE sessions SET created_at=datetime('now','-2 days'),expires_at=datetime('now','+1 day')"); err != nil {
		t.Fatal(err)
	}
	s.cfg.MaxLifetime = 5 * 24 * time.Hour
	type result struct {
		out *RefreshResult
		err error
	}
	ch := make(chan result, 2)
	for range 2 {
		go func() { out, err := s.Refresh(ctx, login.Token, ""); ch <- result{out, err} }()
	}
	a, b := <-ch, <-ch
	if a.err != nil {
		a, b = b, a
	}
	if a.err != nil || !errors.Is(b.err, ErrTokenRotated) || !a.out.Rotated || a.out.Token == login.Token || a.out.ProbeKey == login.ProbeKey || a.out.SessionID != login.SessionID {
		t.Fatalf("concurrent rotation: %v, %v", a.err, b.err)
	}
	if d := time.Until(a.out.ExpiresAt); d < 71*time.Hour || d > 73*time.Hour {
		t.Fatalf("capped lifetime %v", d)
	}
	if _, err = s.Lookup(ctx, login.Token); err != nil {
		t.Fatal(err)
	}
	if _, err = s.Refresh(ctx, login.Token, ""); !errors.Is(err, ErrTokenRotated) {
		t.Fatal(err)
	}
	if _, err = f.sqlDB.Exec("UPDATE sessions SET prev_valid_until=datetime('now','-1 minute')"); err != nil {
		t.Fatal(err)
	}
	if _, err = s.Lookup(ctx, login.Token); err == nil {
		t.Fatal("cached previous token after grace")
	}
	if _, err = s.Refresh(ctx, login.Token, ""); !errors.Is(err, ErrSessionRevoked) {
		t.Fatal(err)
	}
	for _, token := range []string{login.Token, a.out.Token} {
		if _, err = s.Lookup(ctx, token); !errors.Is(err, ErrSessionRevoked) {
			t.Fatal(err)
		}
		if _, reason, err := f.repo.LookupEndedSession(ctx, hashSessionToken(token)); err != nil || reason != "token_reuse" {
			t.Fatalf("%s %v", reason, err)
		}
	}
	if _, err = f.sqlDB.Exec("UPDATE ended_sessions SET ended_at=datetime('now','-31 days')"); err != nil {
		t.Fatal(err)
	}
	if _, err = s.PruneExpired(ctx); err != nil {
		t.Fatal(err)
	}
	if _, _, err := f.repo.LookupEndedSession(ctx, hashSessionToken(login.Token)); !errors.Is(err, sql.ErrNoRows) {
		t.Fatal(err)
	}
	if _, err = s.Refresh(ctx, login.Token, ""); err != ErrSessionInvalid {
		t.Fatal(err)
	}
}

func TestRefreshLegacyAndExpiry(t *testing.T) {
	ctx := t.Context()
	f := newAuthFixture(t)
	if _, err := f.users.Create(ctx, "alice", "long enough pw", RoleReader); err != nil {
		t.Fatal(err)
	}
	s := f.sessions
	login, err := s.Login(ctx, LoginInput{Username: "alice", Password: "long enough pw"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = f.sqlDB.Exec("UPDATE sessions SET token_hash=?,created_at=datetime('now','-2 days')", legacySessionHash(login.Token)); err != nil {
		t.Fatal(err)
	}
	out, err := s.Refresh(ctx, login.Token, "")
	if err != nil || !out.Rotated {
		t.Fatal(err)
	}
	rec, err := f.repo.GetActiveSession(ctx, hashSessionToken(out.Token), s.cfg.idle())
	if err != nil || !strings.HasPrefix(rec.TokenHash, "sha256:") {
		t.Fatal(err)
	}
	if _, err = s.Refresh(ctx, login.Token, ""); !errors.Is(err, ErrTokenRotated) {
		t.Fatal(err)
	}
	if _, err = f.sqlDB.Exec("UPDATE sessions SET expires_at=datetime('now','-1 day')"); err != nil {
		t.Fatal(err)
	}
	if _, err = s.Refresh(ctx, out.Token, ""); !errors.Is(err, ErrSessionExpired) {
		t.Fatal(err)
	}
	if _, err = s.PruneExpired(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err = s.Lookup(ctx, login.Token); !errors.Is(err, ErrSessionExpired) {
		t.Fatal(err)
	}
	if _, err = s.Lookup(ctx, out.Token); !errors.Is(err, ErrSessionExpired) {
		t.Fatal(err)
	}
}
