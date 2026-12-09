package service

import (
	"slices"
	"sync"
	"time"

	"golang.org/x/time/rate"
)

// limiterStore holds rate limiters by key (a client IP, username, API key)
// and expires them one by one. An entry left unused until its bucket has
// refilled completely is indistinguishable from a new one, so it is dropped
// on the next sweep without loosening any limit. maxEntries caps memory
// under a flood of distinct keys: past it, the least recently used entries
// are evicted (only then can a limit restart early, for the idlest keys).
type limiterStore struct {
	mu         sync.Mutex
	now        func() time.Time
	maxEntries int
	entries    map[string]*limiterEntry
	nextSweep  time.Time
}

type limiterEntry struct {
	lim      *rate.Limiter
	lastUsed time.Time
	idleTTL  time.Duration // time to refill the whole burst
}

// limiterSweepEvery bounds how often expired entries are looked for.
const limiterSweepEvery = time.Minute

func newLimiterStore(maxEntries int) *limiterStore {
	return &limiterStore{now: time.Now, maxEntries: maxEntries, entries: map[string]*limiterEntry{}}
}

// get returns the limiter for key, creating one that refills one token per
// every with the given burst.
func (s *limiterStore) get(key string, every time.Duration, burst int) *rate.Limiter {
	return s.getLimit(key, rate.Every(every), burst)
}

// getLimit is get with the rate given as events per second.
func (s *limiterStore) getLimit(key string, limit rate.Limit, burst int) *rate.Limiter {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	if !now.Before(s.nextSweep) {
		s.sweepLocked(now)
	}
	if e, ok := s.entries[key]; ok {
		e.lastUsed = now
		return e.lim
	}
	if len(s.entries) >= s.maxEntries {
		s.sweepLocked(now)
		if len(s.entries) >= s.maxEntries {
			s.evictLocked()
		}
	}
	ttl := time.Hour
	if limit > 0 && limit != rate.Inf {
		ttl = time.Duration(float64(burst) / float64(limit) * float64(time.Second))
	}
	lim := rate.NewLimiter(limit, burst)
	s.entries[key] = &limiterEntry{lim: lim, lastUsed: now, idleTTL: ttl}
	return lim
}

// sweepLocked drops entries idle for at least their refill time.
func (s *limiterStore) sweepLocked(now time.Time) {
	for k, e := range s.entries {
		if now.Sub(e.lastUsed) >= e.idleTTL {
			delete(s.entries, k)
		}
	}
	s.nextSweep = now.Add(limiterSweepEvery)
}

// evictLocked drops the least recently used tenth of the entries (at least
// one), so a flood of new keys costs one scan per many inserts.
func (s *limiterStore) evictLocked() {
	type kv struct {
		key  string
		used time.Time
	}
	all := make([]kv, 0, len(s.entries))
	for k, e := range s.entries {
		all = append(all, kv{k, e.lastUsed})
	}
	slices.SortFunc(all, func(a, b kv) int { return a.used.Compare(b.used) })
	n := max(len(all)/10, 1)
	for _, e := range all[:n] {
		delete(s.entries, e.key)
	}
}

// reset drops every limiter (when the limits themselves change).
func (s *limiterStore) reset() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.entries = map[string]*limiterEntry{}
}

// size returns the number of entries held.
func (s *limiterStore) size() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.entries)
}
