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
// evicted first (least recently used first), since dropping them loosens
// nothing. Only when every entry is still refilling are the least recently
// used ones dropped anyway: refusing new keys instead would let one flood of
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
	if !now.Before(s.nextSweep) {
		s.sweepLocked(now)
	}
	if e, ok := s.entries[key]; ok {
		e.lastUsed = now
		return e.lim
	}
	s.makeRoomLocked(now)
	ttl := time.Hour
	if limit > 0 && limit != rate.Inf {
		ttl = time.Duration(float64(burst) / float64(limit) * float64(time.Second))
	}
	lim := rate.NewLimiter(limit, burst)
	s.entries[key] = &limiterEntry{lim: lim, lastUsed: now, idleTTL: ttl}
	return lim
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

// makeRoomLocked makes room for one more entry if the store is full, by
// sweeping and then evicting.
func (s *limiterStore) makeRoomLocked(now time.Time) {
	if len(s.entries) < s.maxEntries {
		return
	}
	s.sweepLocked(now)
	if len(s.entries) >= s.maxEntries {
		s.evictLocked(now)
	}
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

// evictLocked drops a tenth of the entries (at least one). Entries whose
// bucket is full go first, least recently used first: they are
// indistinguishable from new entries, so no key gains an allowance. Only if
// there are too few of those are spent ones dropped, least recently used
// first. A flood of new keys costs one scan per many inserts.
func (s *limiterStore) evictLocked(now time.Time) {
	type kv struct {
		key  string
		full bool
		used time.Time
	}
	all := make([]kv, 0, len(s.entries))
	for k, e := range s.entries {
		all = append(all, kv{k, e.lim.TokensAt(now) >= float64(e.lim.Burst()), e.lastUsed})
	}
	slices.SortFunc(all, func(a, b kv) int {
		if a.full != b.full {
			if a.full {
				return -1
			}
			return 1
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
