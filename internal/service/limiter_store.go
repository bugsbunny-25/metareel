package service

import (
	"cmp"
	"slices"
	"sync"
	"time"

	"golang.org/x/time/rate"
)

// limiterStore holds rate limiters by key (a client IP, username, API key)
// and expires them one by one. An entry left unused until its bucket has
// refilled completely is indistinguishable from a new one, so it is dropped
// on the next sweep without loosening any limit; so is one whose bucket is
// full again, however recently it was used. maxEntries caps memory under a
// flood of distinct keys: past it, entries are evicted fullest bucket first
// (least recently used first among equals), so a flood of keys that each
// spent a token or two goes before a caller that spent its whole allowance.
// New keys are never refused: refusing them instead would let one flood of
// distinct addresses (an IPv6 /64 is enough) lock every new caller out.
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
	swept := false
	if !now.Before(s.nextSweep) {
		s.sweepLocked(now)
		swept = true
	}
	if e, ok := s.entries[key]; ok {
		e.lastUsed = now
		// The limits changed (settings reloaded while this caller held the
		// old ones): apply them, keeping what the bucket has spent.
		if e.lim.Limit() != limit || e.lim.Burst() != burst {
			e.lim.SetLimitAt(now, limit)
			e.lim.SetBurstAt(now, burst)
			e.idleTTL = refillTime(limit, burst)
		}
		return e.lim
	}
	if len(s.entries) >= s.maxEntries {
		if !swept {
			s.sweepLocked(now)
		}
		if len(s.entries) >= s.maxEntries {
			s.evictLocked(now)
		}
	}
	lim := rate.NewLimiter(limit, burst)
	s.entries[key] = &limiterEntry{lim: lim, lastUsed: now, idleTTL: refillTime(limit, burst)}
	return lim
}

// refillTime is how long an empty bucket takes to fill completely.
func refillTime(limit rate.Limit, burst int) time.Duration {
	if limit > 0 && limit != rate.Inf {
		return time.Duration(float64(burst) / float64(limit) * float64(time.Second))
	}
	return time.Hour
}

// lookup returns key's limiter without creating one; a missing entry means
// a full bucket.
func (s *limiterStore) lookup(key string) (lim *rate.Limiter, found bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if e, ok := s.entries[key]; ok {
		e.lastUsed = s.now()
		return e.lim, true
	}
	return nil, false
}

// limiterFreshGrace is how long after its last get an entry with a full
// bucket is kept by a sweep. get hands the limiter out before its caller
// calls Allow (outside the store's lock), so a just-created or just-fetched
// entry is still full when a concurrent get sweeps; dropping it then would
// let that caller spend a token on a limiter nobody looks up again.
const limiterFreshGrace = time.Second

// sweepLocked drops entries idle for at least their refill time and those
// whose bucket is full again (past limiterFreshGrace): either is the same
// as a new entry.
func (s *limiterStore) sweepLocked(now time.Time) {
	for k, e := range s.entries {
		idle := now.Sub(e.lastUsed)
		if idle >= e.idleTTL || (idle >= limiterFreshGrace && fillRatio(e.lim, now) >= 1) {
			delete(s.entries, k)
		}
	}
	s.nextSweep = now.Add(limiterSweepEvery)
}

// fillRatio is the share of the burst a bucket holds at now (1 = full).
// Burst is read once: settings may change it concurrently.
func fillRatio(lim *rate.Limiter, now time.Time) float64 {
	burst := lim.Burst()
	if burst <= 0 {
		return 1
	}
	return lim.TokensAt(now) / float64(burst)
}

// evictLocked drops a tenth of the entries (at least one), fullest bucket
// first and least recently used first among equals. A full bucket is the
// same as a new entry, so dropping it gives no key an allowance; next go
// barely used ones (a flood of new keys that each made one request), and
// spent ones (a caller locked out) go last. A flood of new keys costs one
// scan per many inserts.
func (s *limiterStore) evictLocked(now time.Time) {
	type kv struct {
		key  string
		fill float64
		used time.Time
	}
	all := make([]kv, 0, len(s.entries))
	for k, e := range s.entries {
		all = append(all, kv{k, fillRatio(e.lim, now), e.lastUsed})
	}
	slices.SortFunc(all, func(a, b kv) int {
		if c := cmp.Compare(b.fill, a.fill); c != 0 {
			return c
		}
		return a.used.Compare(b.used)
	})
	for _, e := range all[:max(len(all)/10, 1)] {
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
