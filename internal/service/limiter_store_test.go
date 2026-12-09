package service

import (
	"fmt"
	"testing"
	"time"
)

func TestLimiterStoreExpiresEntriesIndividually(t *testing.T) {
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	s := newLimiterStore(100)
	s.now = func() time.Time { return now }

	// Refill times: "slow" 5 x 30s = 150s, "fast" 10 x 1s = 10s.
	slow := s.get("slow", 30*time.Second, 5)
	s.get("fast", time.Second, 10)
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
	now = now.Add(149 * time.Second)
	s.get("other", time.Second, 1)
	if s.size() != 2 {
		t.Fatalf("size = %d, want slow kept (used 149s ago)", s.size())
	}
	now = now.Add(2 * time.Minute)
	s.get("other", time.Second, 1)
	if s.size() != 1 {
		t.Fatalf("size = %d, want slow dropped after its refill time", s.size())
	}
}

func TestLimiterStoreCapEvictsLeastRecentlyUsed(t *testing.T) {
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	s := newLimiterStore(20)
	s.now = func() time.Time { return now }
	keep := s.get("keep", time.Hour, 5)
	for i := range 19 {
		now = now.Add(time.Millisecond)
		s.get(fmt.Sprint("k", i), time.Hour, 5)
	}
	now = now.Add(time.Millisecond)
	s.get("keep", time.Hour, 5) // most recently used
	s.get("new", time.Hour, 5)  // over the cap: evicts the oldest tenth
	if n := s.size(); n > 20 || n < 18 {
		t.Fatalf("size = %d, want 18-20", n)
	}
	if s.get("keep", time.Hour, 5) != keep {
		t.Fatal("recently used entry was evicted")
	}
	s.mu.Lock()
	_, oldest := s.entries["k0"]
	s.mu.Unlock()
	if oldest {
		t.Fatal("least recently used entry survived eviction")
	}
}

func TestLimiterStoreKeepsLoginLockout(t *testing.T) {
	// A flood of other usernames from one IP no longer wipes a locked-out
	// username's limiter (the old map was reset wholesale past 10000).
	s := newLimiterStore(maxLimiterEntries)
	victim := s.get("alice", 30*time.Second, 5)
	for range 5 {
		victim.Allow()
	}
	for i := range 500 {
		s.get(fmt.Sprint("u", i), 30*time.Second, 5)
	}
	if s.get("alice", 30*time.Second, 5).Tokens() >= 1 {
		t.Fatal("lockout lost")
	}
}
