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
// under a flood of distinct keys: past it, entries whose bucket is full are
// evicted (least recently used first); if none is, new keys are refused
// rather than letting any limit restart early.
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
// every with the given burst. ok is false when the store is full of entries
// still refilling: callers must then refuse the request (fail closed), since
// dropping one of them would hand its key a fresh allowance.
func (s *limiterStore) get(key string, every time.Duration, burst int) (lim *rate.Limiter, ok bool) {
	return s.getLimit(key, rate.Every(every), burst)
}

// getLimit is get with the rate given as events per second.
func (s *limiterStore) getLimit(key string, limit rate.Limit, burst int) (*rate.Limiter, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	if !now.Before(s.nextSweep) {
		s.sweepLocked(now)
	}
	if e, ok := s.entries[key]; ok {
		e.lastUsed = now
		return e.lim, true
	}
	if !s.roomLocked(now) {
		return nil, false
	}
	ttl := time.Hour
	if limit > 0 && limit != rate.Inf {
		ttl = time.Duration(float64(burst) / float64(limit) * float64(time.Second))
	}
	lim := rate.NewLimiter(limit, burst)
	s.entries[key] = &limiterEntry{lim: lim, lastUsed: now, idleTTL: ttl}
	return lim, true
}

// lookup returns key's limiter without creating one; a missing entry means
// a full bucket. hasRoom reports whether a new entry could be added.
func (s *limiterStore) lookup(key string) (lim *rate.Limiter, found, hasRoom bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	if e, ok := s.entries[key]; ok {
		e.lastUsed = now
		return e.lim, true, true
	}
	return nil, false, s.roomLocked(now)
}

// roomLocked makes room for one more entry if the store is full, by
// sweeping and then evicting entries whose bucket is already full again.
func (s *limiterStore) roomLocked(now time.Time) bool {
	if len(s.entries) < s.maxEntries {
		return true
	}
	s.sweepLocked(now)
	if len(s.entries) >= s.maxEntries {
		s.evictLocked(now)
	}
	return len(s.entries) < s.maxEntries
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

// evictLocked drops up to a tenth of the entries (at least one), least
// recently used first, but only ones whose bucket is full: those are
// indistinguishable from new entries, so no key gains an allowance. A
// flood of new keys costs one scan per many inserts.
func (s *limiterStore) evictLocked(now time.Time) {
	type kv struct {
		key  string
		used time.Time
	}
	full := make([]kv, 0, len(s.entries))
	for k, e := range s.entries {
		if e.lim.TokensAt(now) >= float64(e.lim.Burst()) {
			full = append(full, kv{k, e.lastUsed})
		}
	}
	slices.SortFunc(full, func(a, b kv) int { return a.used.Compare(b.used) })
	n := min(len(full), max(len(s.entries)/10, 1))
	for _, e := range full[:n] {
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
