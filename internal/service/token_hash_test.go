package service

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"
)

func TestTokenDigestFormat(t *testing.T) {
	d := hashAPIKey("mr_abc")
	if !strings.HasPrefix(d, tokenDigestPrefix) || len(d) != len(tokenDigestPrefix)+64 || isLegacyDigest(d) {
		t.Fatalf("hashAPIKey = %q", d)
	}
	if hashAPIKey("mr_abc") != d {
		t.Fatal("digest is not deterministic")
	}
	// Per-purpose labels: the same secret hashes differently as a session.
	if hashSessionToken("mr_abc") == d {
		t.Fatal("api key and session digests share a label")
	}
	legacy := legacyAPIKeyHash("mr_abc")
	if len(legacy) != 64 || !isLegacyDigest(legacy) {
		t.Fatalf("legacy digest = %q", legacy)
	}
}

// A key stored with the old PBKDF2 digest still authenticates, is rewritten
// in the new format on first use, and keeps working afterwards.
func TestLegacyAPIKeyRehashedOnUse(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t)
	key, err := f.keys.Create(ctx, "tides")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.sqlDB.ExecContext(ctx, `UPDATE api_keys SET key_hash = ? WHERE id = ?`, legacyAPIKeyHash(key.Key), key.ID); err != nil {
		t.Fatal(err)
	}
	if err := f.keys.Load(ctx); err != nil {
		t.Fatal(err)
	}
	if f.keys.legacyKeys != 1 {
		t.Fatalf("legacyKeys = %d, want 1", f.keys.legacyKeys)
	}
	p, err := f.auth.Authenticate(ctx, Credentials{APIKey: key.Key})
	if err != nil || p.ID != key.ID {
		t.Fatalf("legacy key: %+v, %v", p, err)
	}
	stored := func() string {
		var h string
		if err := f.sqlDB.QueryRowContext(ctx, `SELECT key_hash FROM api_keys WHERE id = ?`, key.ID).Scan(&h); err != nil {
			t.Fatal(err)
		}
		return h
	}
	deadline := time.Now().Add(5 * time.Second)
	for stored() != hashAPIKey(key.Key) {
		if time.Now().After(deadline) {
			t.Fatalf("key_hash = %q, want it rehashed", stored())
		}
		time.Sleep(10 * time.Millisecond)
	}
	for {
		f.keys.mu.RLock()
		n := f.keys.legacyKeys
		f.keys.mu.RUnlock()
		if n == 0 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("in-memory index still counts a legacy key")
		}
		time.Sleep(10 * time.Millisecond)
	}
	if p, err := f.auth.Authenticate(ctx, Credentials{APIKey: key.Key}); err != nil || p.ID != key.ID {
		t.Fatalf("rehashed key: %+v, %v", p, err)
	}
	if _, err := f.auth.Authenticate(ctx, Credentials{APIKey: key.Key + "x"}); !errors.Is(err, ErrAPIKeyInvalid) {
		t.Fatalf("wrong key: err = %v", err)
	}
}

// A session stored with the old PBKDF2 digest still works, can be logged
// out and revoked, and is not rewritten (its probe key depends on it).
func TestLegacySessionFallback(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t)
	if _, err := f.users.Create(ctx, "alice", "long enough pw", RoleReader); err != nil {
		t.Fatal(err)
	}
	login := func() (*LoginResult, string) {
		res, err := f.sessions.Login(ctx, LoginInput{Username: "alice", Password: "long enough pw", IP: "10.0.0.1"})
		if err != nil {
			t.Fatal(err)
		}
		legacy := legacySessionHash(res.Token)
		if _, err := f.sqlDB.ExecContext(ctx, `UPDATE sessions SET token_hash = ? WHERE id = ?`, legacy, res.SessionID); err != nil {
			t.Fatal(err)
		}
		return res, legacy
	}
	a, legacyA := login()
	b, _ := login()
	f.sessions.legacy.Store(legacyUnknown)

	rec, err := f.sessions.Lookup(ctx, a.Token)
	if err != nil || rec.ID != a.SessionID {
		t.Fatalf("legacy session lookup: %+v, %v", rec, err)
	}
	var h string
	if err := f.sqlDB.QueryRowContext(ctx, `SELECT token_hash FROM sessions WHERE id = ?`, a.SessionID).Scan(&h); err != nil || h != legacyA {
		t.Fatalf("stored digest changed to %q (%v)", h, err)
	}
	// Revoking by id drops the cached entry even though it is cached under
	// the new-format digest.
	if err := f.sessions.RevokeForUser(ctx, rec.UserID, a.SessionID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.sessions.Lookup(ctx, a.Token); !errors.Is(err, ErrSessionInvalid) {
		t.Fatalf("revoked legacy session: err = %v", err)
	}
	// Logout finds the legacy digest.
	if err := f.sessions.Logout(ctx, b.Token); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := f.sqlDB.QueryRowContext(ctx, `SELECT COUNT(*) FROM sessions`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("sessions left = %d (%v), want 0", n, err)
	}
	// With none left, pruning settles the state and lookups skip the fallback.
	if _, err := f.sessions.PruneExpired(ctx); err != nil {
		t.Fatal(err)
	}
	if got := f.sessions.legacy.Load(); got != legacyNone {
		t.Fatalf("legacy state = %d, want legacyNone", got)
	}
	c, err := f.sessions.Login(ctx, LoginInput{Username: "alice", Password: "long enough pw", IP: "10.0.0.1"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.sessions.Lookup(ctx, c.Token); err != nil {
		t.Fatalf("new session: %v", err)
	}
}

// RevokeForUser and ListForUser only ever see the caller's own sessions.
func TestSessionsScopedToUser(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t)
	for _, u := range []string{"alice", "bob"} {
		if _, err := f.users.Create(ctx, u, "long enough pw", RoleReader); err != nil {
			t.Fatal(err)
		}
	}
	a, _ := f.sessions.Login(ctx, LoginInput{Username: "alice", Password: "long enough pw", IP: "10.0.0.1"})
	b, _ := f.sessions.Login(ctx, LoginInput{Username: "bob", Password: "long enough pw", IP: "10.0.0.2"})
	ra, _ := f.sessions.Lookup(ctx, a.Token)
	rb, _ := f.sessions.Lookup(ctx, b.Token)

	list, err := f.sessions.ListForUser(ctx, ra.UserID, ra.ID)
	if err != nil || len(list) != 1 || list[0].ID != ra.ID || !list[0].Current {
		t.Fatalf("ListForUser(alice) = %+v, %v", list, err)
	}
	if err := f.sessions.RevokeForUser(ctx, ra.UserID, rb.ID); !errors.Is(err, ErrSessionNotFound) {
		t.Fatalf("alice revoking bob's session: err = %v", err)
	}
	if _, err := f.sessions.Lookup(ctx, b.Token); err != nil {
		t.Fatalf("bob's session after alice's attempt: %v", err)
	}
	if err := f.sessions.RevokeForUser(ctx, rb.UserID, rb.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.sessions.Lookup(ctx, b.Token); !errors.Is(err, ErrSessionInvalid) {
		t.Fatalf("bob's revoked session: err = %v", err)
	}
}

// A revocation racing concurrent lookups never leaves the session cached:
// once RevokeUser returns, the token is refused.
func TestRevokeRacingLookupDoesNotRecache(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t)
	if _, err := f.users.Create(ctx, "alice", "long enough pw", RoleReader); err != nil {
		t.Fatal(err)
	}
	for i := range 20 {
		res, err := f.sessions.Login(ctx, LoginInput{Username: "alice", Password: "long enough pw", IP: fmt.Sprint("10.0.5.", i)})
		if err != nil {
			t.Fatalf("login %d: %v", i, err)
		}
		stop := make(chan struct{})
		done := make(chan struct{})
		go func() {
			defer close(done)
			for {
				select {
				case <-stop:
					return
				default:
					_, _ = f.sessions.Lookup(ctx, res.Token)
				}
			}
		}()
		if _, err := f.sessions.RevokeUser(ctx, "alice"); err != nil {
			t.Fatal(err)
		}
		close(stop)
		<-done
		if _, err := f.sessions.Lookup(ctx, res.Token); !errors.Is(err, ErrSessionInvalid) {
			t.Fatalf("iteration %d: revoked session still valid: %v", i, err)
		}
	}
}
