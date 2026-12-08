package service

import (
	"context"
	"log/slog"
	"sync"
	"time"

	"github.com/bugsbunny-25/metareel/internal/repository"
)

// chartProviderTMDB maps each FlixPatrol chart provider to its TMDB watch
// provider IDs: the main one first, then its other tiers (ads, premium,
// regional) that count as the same service. Store channels (e.g. "HBO Max
// Amazon Channel") are separate services and not listed.
var chartProviderTMDB = map[string][]int64{
	"netflix":        {8, 1796, 175}, // Netflix, Standard with Ads, Kids
	"hbo-max":        {1899, 2284},   // HBO Max, HBO Max on U-Next (JP)
	"disney":         {337, 122},     // Disney Plus, Disney+ (Hotstar regions)
	"amazon-prime":   {119, 9, 2100}, // Prime Video (two regional IDs), with Ads
	"paramount-plus": {531, 2303, 2304, 2616},
	"peacock":        {386, 387},
	"apple-tv":       {350},
	"itunes":         {2}, // Apple TV Store (buy / rent)
}

var tmdbChartProvider = func() map[int64]string {
	out := map[int64]string{}
	for slug, ids := range chartProviderTMDB {
		for _, id := range ids {
			out[id] = slug
		}
	}
	return out
}()

// ChartProviderOf returns the FlixPatrol chart provider slug a TMDB watch
// provider belongs to ("" = none).
func ChartProviderOf(tmdbProviderID int64) string {
	return tmdbChartProvider[tmdbProviderID]
}

// ProviderLogos maps TMDB watch provider IDs to their logo paths, read from
// stored watch providers and kept in memory for providerLogosTTL. With TMDB,
// providers no stored title has get their logo from TMDB's watch provider
// list (fetched once a day), so every service TMDB knows has one.
type ProviderLogos struct {
	metadata *repository.MetadataRepository
	now      func() time.Time
	tmdb     providerListSource
	log      *slog.Logger

	mu      sync.Mutex
	logos   map[int64]string
	fetched time.Time

	listMu      sync.Mutex
	list        map[int64]string
	listFetched time.Time
	listTried   time.Time
}

// providerListSource is TMDB's watch provider list.
type providerListSource interface {
	WatchProviderLogos(ctx context.Context) (map[int64]string, error)
}

const (
	providerLogosTTL     = 6 * time.Hour
	providerListTTL      = 24 * time.Hour
	providerListRetry    = 10 * time.Minute
	providerListTimeout  = 10 * time.Second
)

// WithTMDB fills logos the stored watch providers lack from TMDB's list.
func (p *ProviderLogos) WithTMDB(src providerListSource, log *slog.Logger) *ProviderLogos {
	p.tmdb, p.log = src, log
	return p
}

func NewProviderLogos(metadata *repository.MetadataRepository) *ProviderLogos {
	return &ProviderLogos{metadata: metadata, now: time.Now}
}

// Get returns the logo map (empty, never nil, when nothing is stored). A
// failed refresh keeps serving the previous map.
func (p *ProviderLogos) Get(ctx context.Context) (map[int64]string, error) {
	if p == nil {
		return map[int64]string{}, nil
	}
	list := p.tmdbList(ctx)
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.logos != nil && p.now().Sub(p.fetched) < providerLogosTTL {
		return withListed(p.logos, list), nil
	}
	logos, err := p.metadata.ProviderLogos(ctx)
	if err != nil {
		if p.logos != nil {
			return withListed(p.logos, list), nil
		}
		return nil, err
	}
	p.logos, p.fetched = logos, p.now()
	return withListed(logos, list), nil
}

// withListed returns stored logos plus listed ones for providers that have
// none stored (stored logos win, so logos already served never change).
func withListed(stored, listed map[int64]string) map[int64]string {
	if len(listed) == 0 {
		return stored
	}
	out := make(map[int64]string, len(stored)+len(listed))
	for id, l := range listed {
		out[id] = l
	}
	for id, l := range stored {
		out[id] = l
	}
	return out
}

// tmdbList returns TMDB's watch provider logos, fetched at most once a day
// (a failure is retried after providerListRetry; meanwhile the last list,
// or none, is used).
func (p *ProviderLogos) tmdbList(ctx context.Context) map[int64]string {
	if p.tmdb == nil {
		return nil
	}
	p.listMu.Lock()
	defer p.listMu.Unlock()
	now := p.now()
	if p.list != nil && now.Sub(p.listFetched) < providerListTTL {
		return p.list
	}
	if !p.listTried.IsZero() && now.Sub(p.listTried) < providerListRetry {
		return p.list
	}
	p.listTried = now
	fctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), providerListTimeout)
	defer cancel()
	list, err := p.tmdb.WatchProviderLogos(fctx)
	if err != nil {
		if p.log != nil {
			p.log.Warn("tmdb watch provider list failed", "error", err)
		}
		return p.list
	}
	if list != nil {
		p.list, p.listFetched = list, now
	}
	return p.list
}

// logoPtr returns the logo of id, or nil.
func logoPtr(logos map[int64]string, id int64) *string {
	if l, ok := logos[id]; ok && l != "" {
		return &l
	}
	return nil
}
