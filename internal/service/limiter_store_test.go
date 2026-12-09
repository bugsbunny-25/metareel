package service

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"golang.org/x/time/rate"
)

func mustGet(t *testing.T, s *limiterStore, key string, every time.Duration, burst int) {
	t.Helper()
	if s.get(key, every, burst) == nil {
		t.Fatalf("get(%q) returned nil", key)
	}
}

func TestLimiterStoreExpiresEntriesIndividually(t *testing.T) {
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	s := newLimiterStore(100)
	s.now = func() time.Time { return now }

	// Refill times: "slow" 5 x 30s = 150s, "fast" 10 x 1s = 10s.
	slow := s.get("slow", 30*time.Second, 5)
	slow.AllowN(now, 5)
	s.get("fast", time.Second, 10).AllowN(now, 1)
	if s.size() != 2 {
		t.Fatalf("size = %d, want 2", s.size())
	}
	// After a minute the fast bucket is full again and goes; the slow one
	// (still refilling) stays and is the same limiter, so its state is kept.
	now = now.Add(limiterSweepEvery)
	if got := s.get("slow", 30*time.Second, 5); got != slow {
		t.Fatal("slow limiter was replaced before it refilled")
	}
	if s.size() != 1 {
		t.Fatalf("size after sweep = %d, want 1 (only slow)", s.size())
	}
	// Using an entry keeps it; leaving it for its refill time drops it.
	now = now.Add(80 * time.Second)
	s.get("other", time.Hour, 1).AllowN(now, 1)
	if s.size() != 2 {
		t.Fatalf("size = %d, want slow kept (used 80s ago, still refilling)", s.size())
	}
	now = now.Add(2 * time.Minute)
	mustGet(t, s, "other", time.Hour, 1)
	if s.size() != 1 {
		t.Fatalf("size = %d, want slow dropped after its refill time", s.size())
	}
}

// A bucket that has filled up again is swept even if it was used recently
// (a successful login looking its username up keeps it "used"): it is the
// same as a new entry, so dropping it loosens nothing.
func TestLimiterStoreSweepsRefilledBuckets(t *testing.T) {
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	s := newLimiterStore(100)
	s.now = func() time.Time { return now }
	s.get("refilled", 6*time.Second, 10).AllowN(now, 1)
	s.get("spent", 30*time.Second, 10).AllowN(now, 10)
	for range 5 {
		now = now.Add(20 * time.Second)
		s.lookup("refilled") // keeps lastUsed fresh
		s.lookup("spent")
	}
	now = now.Add(limiterFreshGrace)       // past the grace a fresh entry gets
	mustGet(t, s, "trigger", time.Hour, 1) // ~100s on: sweeps
	if _, found := s.lookup("refilled"); found {
		t.Fatal("refilled bucket was kept")
	}
	if _, found := s.lookup("spent"); !found {
		t.Fatal("still refilling bucket was swept")
	}
}

// Past the cap, entries are evicted fullest bucket first: a flood of new
// keys that each made one request goes before an older caller that spent
// its whole allowance. New keys are never refused: that would let one flood
// of distinct addresses lock every new caller out.
func TestLimiterStoreCapEvictsFullestBucketsFirst(t *testing.T) {
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	s := newLimiterStore(20)
	s.now = func() time.Time { return now }
	spent := s.get("spent", 6*time.Second, 10)
	spent.AllowN(now, 10) // locked out
	for i := range 19 {
		now = now.Add(time.Millisecond)
		s.get(fmt.Sprint("flood", i), 6*time.Second, 10).AllowN(now, 1) // 9 of 10 left
	}
	for i := range 40 { // over the cap: each eviction drops a tenth
		now = now.Add(time.Millisecond)
		s.get(fmt.Sprint("more", i), 6*time.Second, 10).AllowN(now, 1)
	}
	if s.size() > 20 {
		t.Fatalf("size = %d, want at most 20", s.size())
	}
	if got, found := s.lookup("spent"); !found || got != spent {
		t.Fatal("spent (oldest) bucket was evicted before barely used ones")
	}

	// A store full of spent buckets still accepts a new key, dropping the
	// least recently used spent one.
	s = newLimiterStore(3)
	s.now = func() time.Time { return now }
	for i := range 3 {
		now = now.Add(time.Second)
		s.get(fmt.Sprint("s", i), time.Hour, 1).AllowN(now, 1)
	}
	now = now.Add(time.Second)
	if l := s.get("new", time.Hour, 1); !l.AllowN(now, 1) {
		t.Fatal("new key got a spent limiter")
	}
	if _, found := s.lookup("s0"); found {
		t.Fatal("least recently used spent entry was kept")
	}
	if _, found := s.lookup("s2"); !found {
		t.Fatal("most recently used spent entry was evicted")
	}
}

// A caller that read the old limits before a settings reload can't recreate
// its limiter with them: the next get applies the new ones, keeping what the
// bucket has spent.
func TestLimiterStoreAppliesChangedLimits(t *testing.T) {
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	s := newLimiterStore(100)
	s.now = func() time.Time { return now }
	old := s.getLimit("k", rate.Limit(1), 10)
	old.AllowN(now, 10)
	lim := s.getLimit("k", rate.Limit(0.5), 4)
	if lim != old {
		t.Fatal("limiter replaced: spent tokens would be forgotten")
	}
	if lim.Limit() != 0.5 || lim.Burst() != 4 {
		t.Fatalf("limits = %v/%d, want 0.5/4", lim.Limit(), lim.Burst())
	}
	if lim.AllowN(now, 1) {
		t.Fatal("spent bucket allowed a request after the limits changed")
	}
}

// Refused attempts create no username entries, and failures from other
// usernames below the store's cap can't push a locked-out username out and
// reset its lockout.
func TestLoginLockoutSurvivesUsernameFlood(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t)
	if _, err := f.users.Create(ctx, "alice", "long enough pw", RoleReader); err != nil {
		t.Fatal(err)
	}
	f.sessions.userLimit = newLimiterStore(100)
	for i := range 5 {
		_, _ = f.sessions.Login(ctx, LoginInput{Username: "alice", Password: "wrong password", IP: fmt.Sprint("10.9.0.", i)})
	}
	// Refused attempts (IP over its limit) create no username entries.
	for i := range 50 {
		_, _ = f.sessions.Login(ctx, LoginInput{Username: fmt.Sprint("flood", i), Password: "wrong password", IP: "10.9.1.1"})
	}
	// Failed attempts for other usernames from many IPs; alice stays locked out.
	for i := range 50 {
		_, _ = f.sessions.Login(ctx, LoginInput{Username: fmt.Sprint("other", i), Password: "wrong password", IP: fmt.Sprint("10.9.2.", i)})
	}
	if _, err := f.sessions.Login(ctx, LoginInput{Username: "alice", Password: "long enough pw", IP: "10.9.3.1"}); !errors.Is(err, ErrLoginRateLimited) {
		t.Fatalf("alice after flood: err = %v, want ErrLoginRateLimited", err)
	}
}

// A sweep run by one caller's get must not drop an entry another caller just
// got and has not yet spent from (its bucket is still full): that token
// would be spent on a limiter nobody looks up again.
func TestLimiterSweepKeepsFreshEntry(t *testing.T) {
	now := time.Unix(1_000_000, 0)
	s := newLimiterStore(100)
	s.now = func() time.Time { return now }
	a := s.get("a", time.Minute, 1) // not yet spent: full bucket
	now = now.Add(10 * time.Millisecond)
	s.nextSweep = now // the next get sweeps
	s.get("b", time.Minute, 1)
	if !a.Allow() {
		t.Fatal("first request refused")
	}
	if s.get("a", time.Minute, 1).Allow() {
		t.Fatal("second request allowed: the fresh entry was swept before its caller spent from it")
	}
	// A full bucket past the grace period is still swept (same as a new entry).
	now = now.Add(2 * limiterFreshGrace)
	s.nextSweep = now
	s.get("c", time.Minute, 1)
	if _, ok := s.lookup("b"); ok {
		t.Fatal("full entry past the grace period kept")
	}
}
