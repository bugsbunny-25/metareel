package service

import (
	"context"
	"log/slog"
	"regexp"
	"strings"
	"sync"
	"time"

	"golang.org/x/sync/singleflight"

	"github.com/bugsbunny-25/metareel/internal/client"
	"github.com/bugsbunny-25/metareel/internal/repository"
)

// Localized TitleFacts (language=, feature localized_facts), and chart rows
// that say what they lack (facts_status, ratings_status; feature
// chart_facts_complete) and queue the fetch that fills it.

// FactsOptions selects the optional parts of TitleFacts.
type FactsOptions struct {
	Ratings  bool   // include=ratings: stored ratings and ratings_status
	Language string // language=: localized text ("" = stored English, unchanged)
}

// FactsLanguageEnglish is the language of stored TMDB text.
const FactsLanguageEnglish = "en-US"

// Values of facts_status and ratings_status.
const (
	FactsPending   = "pending" // TMDB details not stored yet (a fetch is queued)
	RatingsOK      = "ok"      // ratings set
	RatingsNone    = "none"    // fetched, and no provider rates the title
	RatingsPending = "pending" // never fetched (a fetch is queued)
)

var languageRe = regexp.MustCompile(`^([a-zA-Z]{2})(?:-([a-zA-Z]{2}))?$`)

// ParseLanguage validates a language= value: a BCP 47 language tag of an
// ISO 639-1 language and optional ISO 3166-1 region, as TMDB takes it
// ("de", "de-DE", "pt-BR"). It returns the normalized tag ("" for "").
func ParseLanguage(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", nil
	}
	m := languageRe.FindStringSubmatch(raw)
	if m == nil {
		return "", &ValidationError{Message: "invalid language, expected a BCP 47 tag such as de-DE or fr"}
	}
	tag := strings.ToLower(m[1])
	if m[2] != "" {
		tag += "-" + strings.ToUpper(m[2])
	}
	return tag, nil
}

// storedLanguage reports whether lang is what stored TMDB text is in, so no
// TMDB request is needed.
func storedLanguage(lang string) bool { return lang == "en" || lang == "en-US" }

// localizedSource is TMDB's per-language text of a title.
type localizedSource interface {
	Localized(ctx context.Context, kind, tmdbID, lang string) (*client.TMDBLocalized, error)
}

const (
	localizedCacheMax  = 5000
	localizedParallel  = 6
	localizedBudget    = 8 * time.Second // per response; rows not ready fall back to English
	localizedFetchTime = 6 * time.Second // under the budget, so a failure counts before the response goes
	pendingRequeue     = 30 * time.Minute // a pending title is queued again after this
	ratingsQueueMax    = 20               // ratings fetched in the background per response
	localizedFailedFor = 5 * time.Minute  // a failed title + language is not asked again for this long
	localizedPause     = time.Minute      // after a TMDB failure (no success since), nothing is asked for this long
)

// FactsLocalizer fetches and caches (per title and language, for
// personCacheTTL) titles' localized text. One is shared by every service
// that serves language=.
type FactsLocalizer struct {
	src     localizedSource
	cache   *tmdbCache[string, *client.TMDBLocalized]
	fetches singleflight.Group
	now     func() time.Time

	// failed: when TMDB last failed per title + language, so an outage
	// doesn't cost every request the whole budget.
	failedMu   sync.Mutex
	failed     map[string]time.Time
	pausedTill time.Time
}

// NewFactsLocalizer returns a localizer over TMDB (nil src: nothing is
// localized, every row is English).
func NewFactsLocalizer(src localizedSource) *FactsLocalizer {
	return &FactsLocalizer{src: src, cache: newTMDBCache[string, *client.TMDBLocalized](localizedCacheMax), now: time.Now}
}

// get returns refs' localized text keyed by ref.String(); refs TMDB failed
// for, or not fetched within the budget, are left out.
func (l *FactsLocalizer) get(ctx context.Context, refs []repository.TmdbRef, lang string) map[string]*client.TMDBLocalized {
	out := map[string]*client.TMDBLocalized{}
	if l == nil || l.src == nil || len(refs) == 0 {
		return out
	}
	// While TMDB is failing only cached text is served; the rest is English.
	paused := l.paused()
	ctx, cancel := context.WithTimeout(ctx, localizedBudget)
	defer cancel()
	var (
		mu  sync.Mutex
		wg  sync.WaitGroup
		sem = make(chan struct{}, localizedParallel)
	)
	for _, ref := range refs {
		key := ref.String() + ":" + lang
		if v, miss, ok := l.cache.get(key, l.now()); ok {
			if !miss {
				out[ref.String()] = v
			}
			continue
		}
		if paused || l.recentlyFailed(key) {
			continue
		}
		wg.Add(1)
		go func(ref repository.TmdbRef, key string) {
			defer wg.Done()
			select {
			case sem <- struct{}{}:
			case <-ctx.Done():
				return
			}
			defer func() { <-sem }()
			ch := l.fetches.DoChan(key, func() (any, error) {
				fctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), localizedFetchTime)
				defer cancel()
				v, err := l.src.Localized(fctx, ref.Kind, ref.ID, lang)
				if err != nil {
					l.markFailed(key)
					return nil, err
				}
				l.markOK()
				l.cache.put(key, v, v == nil, l.now())
				return v, nil
			})
			select {
			case r := <-ch:
				if v, _ := r.Val.(*client.TMDBLocalized); r.Err == nil && v != nil {
					mu.Lock()
					out[ref.String()] = v
					mu.Unlock()
				}
			case <-ctx.Done():
			}
		}(ref, key)
	}
	wg.Wait()
	mu.Lock()
	defer mu.Unlock()
	return out
}

func (l *FactsLocalizer) recentlyFailed(key string) bool {
	l.failedMu.Lock()
	defer l.failedMu.Unlock()
	at, ok := l.failed[key]
	return ok && l.now().Sub(at) < localizedFailedFor
}

func (l *FactsLocalizer) paused() bool {
	l.failedMu.Lock()
	defer l.failedMu.Unlock()
	return l.now().Before(l.pausedTill)
}

func (l *FactsLocalizer) markOK() {
	l.failedMu.Lock()
	defer l.failedMu.Unlock()
	l.pausedTill = time.Time{}
}

func (l *FactsLocalizer) markFailed(key string) {
	l.failedMu.Lock()
	defer l.failedMu.Unlock()
	l.pausedTill = l.now().Add(localizedPause)
	if l.failed == nil || len(l.failed) > localizedCacheMax {
		l.failed = map[string]time.Time{}
	}
	l.failed[key] = l.now()
}

// localize sets f's localized fields from loc (nil = TMDB had nothing),
// falling back to the stored English text per field.
func localize(f *TitleFacts, m *repository.TmdbMetadata, lang string, loc *client.TMDBLocalized) {
	english := FactsLanguageEnglish
	if m == nil {
		return
	}
	name := nonEmpty(m.Title)
	if storedLanguage(lang) {
		f.LocalizedName, f.FactsLanguage = name, &english
		return
	}
	var fallback []string
	translated := false
	switch {
	case loc != nil && loc.Name != "":
		n := loc.Name
		f.LocalizedName, translated = &n, true
	case loc != nil && loc.Translated && loc.DefaultName != "":
		// Translated, with the same title in that language.
		n := loc.DefaultName
		f.LocalizedName, translated = &n, true
	default:
		f.LocalizedName = name
		if name != nil {
			fallback = append(fallback, "localized_name")
		}
	}
	if loc != nil && loc.Overview != "" {
		o := loc.Overview
		f.Overview, translated = &o, true
	} else if f.Overview != nil {
		fallback = append(fallback, "overview")
	}
	if loc != nil && loc.LogoPath != "" {
		p := loc.LogoPath
		f.LogoPath = &p
	} else if f.LogoPath != nil {
		fallback = append(fallback, "logo_path")
	}
	l := lang
	if !translated {
		l = english
		fallback = nil // all of it is English: nothing fell back within the row
	}
	f.FactsLanguage, f.FactsFallback = &l, fallback
}

// backgroundQueue runs fetches for titles chart readers found incomplete,
// each title at most once per pendingRequeue.
type backgroundQueue struct {
	mu     sync.Mutex
	queued map[string]time.Time
	now    func() time.Time
}

// take returns the refs not queued within pendingRequeue and marks them.
func (q *backgroundQueue) take(refs []repository.TmdbRef, max int) []repository.TmdbRef {
	q.mu.Lock()
	defer q.mu.Unlock()
	if q.queued == nil {
		q.queued = map[string]time.Time{}
	}
	now := q.now()
	if len(q.queued) > 10000 {
		for k, at := range q.queued {
			if now.Sub(at) >= pendingRequeue {
				delete(q.queued, k)
			}
		}
	}
	var out []repository.TmdbRef
	for _, ref := range refs {
		if len(out) >= max {
			break
		}
		if at, ok := q.queued[ref.String()]; ok && now.Sub(at) < pendingRequeue {
			continue
		}
		q.queued[ref.String()] = now
		out = append(out, ref)
	}
	return out
}

// WithTMDB adds localized text (language=) from TMDB.
func (s *TitleFactsService) WithTMDB(src localizedSource) *TitleFactsService {
	return s.WithLocalizer(NewFactsLocalizer(src))
}

// WithLocalizer adds localized text (language=) from a shared localizer.
func (s *TitleFactsService) WithLocalizer(l *FactsLocalizer) *TitleFactsService {
	s.localizer = l
	return s
}

// localizeMetadata sets a title overview's metadata section in lang:
// overview, logo_path and season names from TMDB's translation (English per
// field where it has none), with localized_name, facts_language and
// facts_fallback as on chart rows.
func localizeMetadata(m *repository.TmdbMetadata, lang string, loc *client.TMDBLocalized) {
	f := TitleFacts{Overview: m.Overview, LogoPath: m.LogoPath}
	localize(&f, m, lang, loc)
	m.Overview, m.LogoPath = f.Overview, f.LogoPath
	m.LocalizedName, m.FactsLanguage, m.FactsFallback = f.LocalizedName, f.FactsLanguage, f.FactsFallback
	if loc != nil && len(loc.SeasonNames) > 0 && len(m.Seasons) > 0 {
		seasons := make([]repository.TmdbSeason, len(m.Seasons))
		for i, se := range m.Seasons {
			if n := loc.SeasonNames[se.Number]; n != "" {
				se.Name = n
			}
			seasons[i] = se
		}
		m.Seasons = seasons
	}
}

// WithDetailsQueue sets what fetches TMDB details of chart rows that have
// none yet (in the server: enqueuing mapping.refresh for them).
func (s *TitleFactsService) WithDetailsQueue(log *slog.Logger, queue func(ctx context.Context, refs []repository.TmdbRef) error) *TitleFactsService {
	s.log, s.detailsQueue = log, queue
	return s
}

// queuePending hands refs without details to the details queue, and refs
// without fetched ratings to a background ratings fetch.
func (s *TitleFactsService) queuePending(ctx context.Context, noDetails, noRatings []repository.TmdbRef) {
	if refs := s.pendingDetails.take(noDetails, len(noDetails)); len(refs) > 0 && s.detailsQueue != nil {
		if err := s.detailsQueue(context.WithoutCancel(ctx), refs); err != nil && s.log != nil {
			s.log.Warn("queue tmdb details for chart rows failed", slog.Int("titles", len(refs)), slog.Any("err", err))
		}
	}
	refs := s.pendingRatings.take(noRatings, ratingsQueueMax)
	if len(refs) == 0 || s.ratings == nil {
		return
	}
	if s.ratingsQueue != nil {
		s.ratingsQueue(refs)
		return
	}
	go func() {
		bctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Minute)
		defer cancel()
		for _, ref := range refs {
			if _, err := s.ratings.GetRatings(bctx, TmdbRef{Kind: ref.Kind, ID: ref.ID}, false); err != nil && s.log != nil {
				s.log.Warn("background ratings fetch failed", slog.String("title", ref.String()), slog.Any("err", err))
			}
			if bctx.Err() != nil {
				return
			}
		}
	}()
}
