package service

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"
)

func mustGet(t *testing.T, s *limiterStore, key string, every time.Duration, burst int) {
	t.Helper()
	if _, ok := s.get(key, every, burst); !ok {
		t.Fatalf("get(%q) refused", key)
	}
}

func TestLimiterStoreExpiresEntriesIndividually(t *testing.T) {
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	s := newLimiterStore(100)
	s.now = func() time.Time { return now }

	// Refill times: "slow" 5 x 30s = 150s, "fast" 10 x 1s = 10s.
	slow, _ := s.get("slow", 30*time.Second, 5)
	mustGet(t, s, "fast", time.Second, 10)
	if s.size() != 2 {
		t.Fatalf("size = %d, want 2", s.size())
	}
	// After a minute the fast bucket is full again and goes; the slow one
	// (still refilling) stays and is the same limiter, so its state is kept.
	now = now.Add(limiterSweepEvery)
	if got, _ := s.get("slow", 30*time.Second, 5); got != slow {
		t.Fatal("slow limiter was replaced before it refilled")
	}
	if s.size() != 1 {
		t.Fatalf("size after sweep = %d, want 1 (only slow)", s.size())
	}
	// Using an entry keeps it; leaving it for its refill time drops it.
	now = now.Add(149 * time.Second)
	mustGet(t, s, "other", time.Second, 1)
	if s.size() != 2 {
		t.Fatalf("size = %d, want slow kept (used 149s ago)", s.size())
	}
	now = now.Add(2 * time.Minute)
	mustGet(t, s, "other", time.Second, 1)
	if s.size() != 1 {
		t.Fatalf("size = %d, want slow dropped after its refill time", s.size())
	}
}

// Past the cap only entries with a full bucket are evicted (least recently
// used first); when every entry is still refilling, new keys are refused.
func TestLimiterStoreCapNeverEvictsSpentBuckets(t *testing.T) {
	s := newLimiterStore(20)
	spent, _ := s.get("spent", time.Hour, 5)
	for range 5 {
		spent.Allow()
	}
	for i := range 19 {
		mustGet(t, s, fmt.Sprint("k", i), time.Hour, 5) // full buckets
	}
	mustGet(t, s, "new", time.Hour, 5) // over the cap: evicts a tenth (2), full ones only
	if s.size() != 19 {
		t.Fatalf("size = %d, want 19", s.size())
	}
	if got, _ := s.get("spent", time.Hour, 5); got != spent {
		t.Fatal("spent bucket was evicted")
	}

	// Now fill with spent buckets only: the store refuses new keys.
	s = newLimiterStore(3)
	for i := range 3 {
		l, _ := s.get(fmt.Sprint("s", i), time.Hour, 1)
		l.Allow()
	}
	if _, ok := s.get("new", time.Hour, 1); ok {
		t.Fatal("store full of spent buckets accepted a new key")
	}
	if _, found, room := s.lookup("new"); found || room {
		t.Fatalf("lookup = found %v room %v, want neither", found, room)
	}
}

// A flood of other usernames (failed or refused attempts) can't push a
// locked-out username's limiter out and reset its lockout.
func TestLoginLockoutSurvivesUsernameFlood(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t)
	if _, err := f.users.Create(ctx, "alice", "long enough pw", RoleReader); err != nil {
		t.Fatal(err)
	}
	f.sessions.userLimit = newLimiterStore(10)
	for i := range 5 {
		_, _ = f.sessions.Login(ctx, LoginInput{Username: "alice", Password: "wrong password", IP: fmt.Sprint("10.9.0.", i)})
	}
	// Refused attempts (IP over its limit) create no username entries.
	for i := range 50 {
		_, _ = f.sessions.Login(ctx, LoginInput{Username: fmt.Sprint("flood", i), Password: "wrong password", IP: "10.9.1.1"})
	}
	// Failed attempts from many IPs fill the store; alice stays locked out.
	for i := range 50 {
		_, _ = f.sessions.Login(ctx, LoginInput{Username: fmt.Sprint("other", i), Password: "wrong password", IP: fmt.Sprint("10.9.2.", i)})
	}
	if _, err := f.sessions.Login(ctx, LoginInput{Username: "alice", Password: "long enough pw", IP: "10.9.3.1"}); !errors.Is(err, ErrLoginRateLimited) {
		t.Fatalf("alice after flood: err = %v, want ErrLoginRateLimited", err)
	}
}
