package service

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"regexp"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"golang.org/x/sync/singleflight"

	"github.com/bugsbunny-25/metareel/internal/client"
	"github.com/bugsbunny-25/metareel/internal/repository"
	"github.com/bugsbunny-25/metareel/internal/repository/sqlc"
	"github.com/bugsbunny-25/metareel/internal/scraper/flixpatrol"
)

// TitleOverviewService answers per-title questions across sources: metadata,
// chart performance, ratings, where to watch and Netflix's official numbers.
type TitleOverviewService struct {
	analytics *repository.AnalyticsRepository
	flix      *repository.FlixPatrolRepository
	metadata  *repository.MetadataRepository
	ratings   *RatingsService
	mapping   *TitleMappingService // optional: the overview's ids section
	// engagement: optional, Netflix engagement report rows
	engagement *repository.EngagementRepository
	// letterboxd: optional, resolves Letterboxd links in Lookup
	letterboxd letterboxdResolver
	// timeline, releases: optional, the timeline and releases sections
	timeline *TimelineService
	releases *ReleaseWindowsService
	now      func() time.Time

	// details: optional, fetches and stores TMDB details for a title metareel
	// has never seen (Trending, search), so its page has metadata and where
	// to watch. One attempt per title per detailsRetry, missing or not.
	details      detailsFetcher
	detailsMu    sync.Mutex
	detailsTried map[string]time.Time
	detailsGroup singleflight.Group

	localizer *FactsLocalizer // optional: language=
}

// WithLocalizer serves the metadata section in other languages (language=).
func (s *TitleOverviewService) WithLocalizer(l *FactsLocalizer) *TitleOverviewService {
	s.localizer = l
	return s
}

// detailsFetcher fetches and stores one title's TMDB details
// (TitleMetadataService.RefreshDetails); nil, nil when TMDB has no such title.
type detailsFetcher interface {
	RefreshDetails(ctx context.Context, ref repository.TmdbRef) (*client.TMDBFullDetails, error)
}

const (
	detailsRetry    = 6 * time.Hour
	detailsTriedMax = 5000
)

func NewTitleOverviewService(analytics *repository.AnalyticsRepository, flix *repository.FlixPatrolRepository, metadata *repository.MetadataRepository, ratings *RatingsService) *TitleOverviewService {
	return &TitleOverviewService{analytics: analytics, flix: flix, metadata: metadata, ratings: ratings, now: time.Now}
}

// WithSections enables the timeline and releases overview sections.
func (s *TitleOverviewService) WithSections(timeline *TimelineService, releases *ReleaseWindowsService) *TitleOverviewService {
	s.timeline, s.releases = timeline, releases
	return s
}

// WithEngagement adds Netflix engagement report rows to Netflix numbers.
func (s *TitleOverviewService) WithEngagement(repo *repository.EngagementRepository) *TitleOverviewService {
	s.engagement = repo
	return s
}

// WithDetailsFetcher fetches TMDB details on demand for titles that have none
// stored (never charted, not on a watchlist).
func (s *TitleOverviewService) WithDetailsFetcher(f detailsFetcher) *TitleOverviewService {
	s.details = f
	s.detailsTried = map[string]time.Time{}
	return s
}

// fetchDetails stores ref's TMDB details once per detailsRetry and reports
// whether it ran a fetch. Concurrent requests for one title share the fetch.
func (s *TitleOverviewService) fetchDetails(ctx context.Context, ref TmdbRef) bool {
	if s.details == nil {
		return false
	}
	key := ref.String()
	now := s.now()
	s.detailsMu.Lock()
	if at, ok := s.detailsTried[key]; ok && now.Sub(at) < detailsRetry {
		s.detailsMu.Unlock()
		return false
	}
	if len(s.detailsTried) >= detailsTriedMax {
		for k, at := range s.detailsTried {
			if now.Sub(at) >= detailsRetry {
				delete(s.detailsTried, k)
			}
		}
	}
	s.detailsMu.Unlock()
	_, err, _ := s.detailsGroup.Do(key, func() (any, error) {
		_, err := s.details.RefreshDetails(context.WithoutCancel(ctx), ref)
		s.detailsMu.Lock()
		s.detailsTried[key] = s.now()
		s.detailsMu.Unlock()
		return nil, err
	})
	if err != nil {
		slog.Warn("on-demand tmdb details failed", slog.String("ref", key), slog.Any("err", err))
	}
	return err == nil
}

// WithMapping adds every known external ID to overviews.
func (s *TitleOverviewService) WithMapping(mapping *TitleMappingService) *TitleOverviewService {
	s.mapping = mapping
	return s
}

// --- stats ----------------------------------------------------------------------

// TitleStats is a title's chart performance across every chart.
type TitleStats struct {
	TotalPoints   int64          `json:"total_points"`
	DaysOnCharts  int64          `json:"days_on_charts"` // distinct dates on any chart
	Appearances   int64          `json:"appearances"`    // chart × date entries
	PeakRank      *int64         `json:"peak_rank"`
	DaysAtNumber1 int64          `json:"days_at_number_1"` // distinct dates at #1 on some chart
	Debut         *ChartMoment   `json:"debut"`
	LastSeen      *ChartMoment   `json:"last_seen"`
	LongestStreak int64          `json:"longest_streak_days"` // consecutive dates on one chart
	Countries     []string       `json:"countries"`
	Providers     []string       `json:"providers"`
	Spread        []CountryDebut `json:"spread"` // first date per country, in order
	Charts        []ChartSummary `json:"charts"`
}

// ChartMoment is a title's rank on a chart on a date.
type ChartMoment struct {
	Date     string `json:"date"`
	Country  string `json:"country"`
	Provider string `json:"provider"`
	Category string `json:"category"`
	Rank     int64  `json:"rank"`
}

// CountryDebut is when a title first charted in a country.
type CountryDebut struct {
	Country   string `json:"country"`
	FirstDate string `json:"first_date"`
	DaysAfter int    `json:"days_after_debut"`
}

// Stats computes chart performance from date-ordered snapshots.
func Stats(rankings []RankingSnapshot) TitleStats {
	st := TitleStats{Countries: []string{}, Providers: []string{}, Spread: []CountryDebut{}, Charts: summarizeCharts(rankings)}
	if len(rankings) == 0 {
		return st
	}
	dates, number1 := map[string]bool{}, map[string]bool{}
	countries, providers := map[string]bool{}, map[string]bool{}
	firstByCountry := map[string]string{}
	type chartKey struct{ country, provider, category string }
	chartDates := map[chartKey][]string{}
	for _, r := range rankings {
		st.TotalPoints += Points(r.Rank)
		st.Appearances++
		dates[r.Date] = true
		if r.Rank == 1 {
			number1[r.Date] = true
		}
		if st.PeakRank == nil || r.Rank < *st.PeakRank {
			rank := r.Rank
			st.PeakRank = &rank
		}
		m := ChartMoment{Date: r.Date, Country: r.Country, Provider: r.Provider, Category: r.Category, Rank: r.Rank}
		if st.Debut == nil || r.Date < st.Debut.Date || (r.Date == st.Debut.Date && r.Rank < st.Debut.Rank) {
			d := m
			st.Debut = &d
		}
		if st.LastSeen == nil || r.Date > st.LastSeen.Date || (r.Date == st.LastSeen.Date && r.Rank < st.LastSeen.Rank) {
			l := m
			st.LastSeen = &l
		}
		countries[r.Country] = true
		providers[r.Provider] = true
		if f, ok := firstByCountry[r.Country]; !ok || r.Date < f {
			firstByCountry[r.Country] = r.Date
		}
		k := chartKey{r.Country, r.Provider, r.Category}
		chartDates[k] = append(chartDates[k], r.Date)
	}
	st.DaysOnCharts, st.DaysAtNumber1 = int64(len(dates)), int64(len(number1))
	st.Countries, st.Providers = sortedKeys(countries), sortedKeys(providers)
	debut, _ := time.Parse(repository.DateLayout, st.Debut.Date)
	for c, d := range firstByCountry {
		t, _ := time.Parse(repository.DateLayout, d)
		st.Spread = append(st.Spread, CountryDebut{Country: c, FirstDate: d, DaysAfter: int(t.Sub(debut).Hours() / 24)})
	}
	sort.Slice(st.Spread, func(i, j int) bool {
		if st.Spread[i].FirstDate != st.Spread[j].FirstDate {
			return st.Spread[i].FirstDate < st.Spread[j].FirstDate
		}
		return st.Spread[i].Country < st.Spread[j].Country
	})
	for _, ds := range chartDates {
		sort.Strings(ds)
		run := int64(1)
		for i := 1; i < len(ds); i++ {
			a, _ := time.Parse(repository.DateLayout, ds[i-1])
			b, _ := time.Parse(repository.DateLayout, ds[i])
			switch b.Sub(a) {
			case 24 * time.Hour:
				run++
			case 0:
			default:
				run = 1
			}
			if run > st.LongestStreak {
				st.LongestStreak = run
			}
		}
		if st.LongestStreak == 0 {
			st.LongestStreak = 1
		}
	}
	return st
}

// rankingsForRef loads every chart appearance of a TMDB title.
func (s *TitleOverviewService) rankingsForRef(ctx context.Context, ref TmdbRef, q RankingHistoryQuery) (*TitleRankingsResponse, error) {
	top := NewTop10ReadService(s.flix)
	return top.GetTitleRankings(ctx, ref, q)
}

// TitleStatsResponse is GET /titles/tmdb/{kind}/{id}/stats.
type TitleStatsResponse struct {
	Kind   string        `json:"kind"`
	TmdbID string        `json:"tmdb_id"`
	Titles []RankedTitle `json:"titles"`
	TitleStats
}

func (s *TitleOverviewService) Stats(ctx context.Context, ref TmdbRef, q RankingHistoryQuery) (*TitleStatsResponse, error) {
	r, err := s.rankingsForRef(ctx, ref, q)
	if err != nil {
		return nil, err
	}
	return &TitleStatsResponse{Kind: ref.Kind, TmdbID: ref.ID, Titles: r.Titles, TitleStats: Stats(r.Rankings)}, nil
}

// --- availability -------------------------------------------------------------

// AvailabilityResponse is where a title can be watched.
type AvailabilityResponse struct {
	Kind        string                     `json:"kind"`
	TmdbID      string                     `json:"tmdb_id"`
	Country     *string                    `json:"country"`
	FetchedAt   *time.Time                 `json:"fetched_at"`
	Attribution string                     `json:"attribution"`
	Countries   map[string]*CountryOffers  `json:"countries"`
	Providers   []repository.WatchProvider `json:"-"`
}

// CountryOffers groups a country's providers by monetization.
type CountryOffers struct {
	Link     *string                    `json:"link"`
	Flatrate []repository.WatchProvider `json:"flatrate"`
	Free     []repository.WatchProvider `json:"free"`
	Ads      []repository.WatchProvider `json:"ads"`
	Rent     []repository.WatchProvider `json:"rent"`
	Buy      []repository.WatchProvider `json:"buy"`
}

// ErrNoMetadata means TMDB metadata for the title has not been fetched yet.
var ErrNoMetadata = errors.New("no TMDB metadata for this title yet")

func (s *TitleOverviewService) Availability(ctx context.Context, ref TmdbRef, country string) (*AvailabilityResponse, error) {
	country, err := validCountry(country, false)
	if err != nil {
		return nil, err
	}
	meta, err := s.metadata.Get(ctx, ref)
	if err != nil {
		return nil, err
	}
	if meta == nil || meta.DetailsFetchedAt == nil {
		return nil, ErrNoMetadata
	}
	providers, err := s.metadata.WatchProviders(ctx, ref, country)
	if err != nil {
		return nil, err
	}
	out := &AvailabilityResponse{Kind: ref.Kind, TmdbID: ref.ID, Country: optStr(country), FetchedAt: meta.DetailsFetchedAt,
		Attribution: "Watch provider data by JustWatch, via TMDB", Countries: map[string]*CountryOffers{}}
	for _, p := range providers {
		c := out.Countries[p.Country]
		if c == nil {
			c = &CountryOffers{Link: p.Link, Flatrate: []repository.WatchProvider{}, Free: []repository.WatchProvider{},
				Ads: []repository.WatchProvider{}, Rent: []repository.WatchProvider{}, Buy: []repository.WatchProvider{}}
			out.Countries[p.Country] = c
		}
		p.Link = nil // per country, above
		p.ChartProvider = ChartProviderOf(p.ProviderID)
		switch p.Monetization {
		case "flatrate":
			c.Flatrate = append(c.Flatrate, p)
		case "free":
			c.Free = append(c.Free, p)
		case "ads":
			c.Ads = append(c.Ads, p)
		case "rent":
			c.Rent = append(c.Rent, p)
		case "buy":
			c.Buy = append(c.Buy, p)
		}
	}
	return out, nil
}

// --- netflix --------------------------------------------------------------------

// TitleNetflixResponse is a title's Netflix official Top 10 history.
type TitleNetflixResponse struct {
	Kind         string                      `json:"kind"`
	TmdbID       string                      `json:"tmdb_id"`
	WeeksGlobal  int                         `json:"weeks_in_global_top10"`
	BestRank     *int64                      `json:"best_global_rank"`
	TotalViews   int64                       `json:"total_views"`
	TotalHours   int64                       `json:"total_hours_viewed"`
	Countries    []string                    `json:"countries"`
	Seasons      []NetflixSeasonSummary      `json:"seasons"` // TV: one per season title, by season number
	Global       []repository.NetflixWeekRow `json:"global"`
	CountryWeeks []repository.NetflixWeekRow `json:"country_weeks"`
	// Engagement: the title's rows in Netflix's "What We Watched" reports
	// (half-yearly hours viewed and views), newest period first.
	Engagement []repository.EngagementRow `json:"engagement"`
}

// NetflixSeasonSummary is one season's run in Netflix's official Top 10.
type NetflixSeasonSummary struct {
	SeasonNumber *int64  `json:"season_number"` // null = not mapped yet
	SeasonSource *string `json:"season_source"`
	SeasonTitle  string  `json:"season_title"`
	WeeksGlobal  int     `json:"weeks_in_global_top10"`
	BestRank     *int64  `json:"best_global_rank"`
	TotalViews   int64   `json:"total_views"`
	TotalHours   int64   `json:"total_hours_viewed"`
	FirstWeek    string  `json:"first_week"`
	LastWeek     string  `json:"last_week"`
	Countries    int     `json:"countries"`
}

func (s *TitleOverviewService) Netflix(ctx context.Context, ref TmdbRef) (*TitleNetflixResponse, error) {
	global, countries, err := s.analytics.NetflixForTitle(ctx, ref.Kind, ref.ID)
	if err != nil {
		return nil, err
	}
	if len(global) == 0 && len(countries) == 0 {
		return nil, ErrTitleNotFound
	}
	out := &TitleNetflixResponse{Kind: ref.Kind, TmdbID: ref.ID, Global: global, CountryWeeks: countries, Countries: []string{}}
	weeks, cs := map[string]bool{}, map[string]bool{}
	for _, g := range global {
		weeks[g.Week] = true
		if out.BestRank == nil || g.Rank < *out.BestRank {
			r := g.Rank
			out.BestRank = &r
		}
		if g.Views != nil {
			out.TotalViews += *g.Views
		}
		if g.HoursViewed != nil {
			out.TotalHours += *g.HoursViewed
		}
	}
	for _, c := range countries {
		cs[c.Country] = true
	}
	out.WeeksGlobal, out.Countries = len(weeks), sortedKeys(cs)
	out.Seasons = netflixSeasonSummaries(global, countries)
	out.Engagement = []repository.EngagementRow{}
	if s.engagement != nil {
		if out.Engagement, err = s.engagement.ForTmdb(ctx, ref); err != nil {
			return nil, err
		}
	}
	return out, nil
}

// netflixSeasonSummaries groups a TV title's Netflix weeks by season title.
func netflixSeasonSummaries(global, countries []repository.NetflixWeekRow) []NetflixSeasonSummary {
	type acc struct {
		NetflixSeasonSummary
		weeks, countries map[string]bool
	}
	byTitle := map[string]*acc{}
	var order []string
	get := func(r repository.NetflixWeekRow) *acc {
		if r.SeasonTitle == nil {
			return nil
		}
		a := byTitle[*r.SeasonTitle]
		if a == nil {
			a = &acc{SeasonTitle: *r.SeasonTitle, SeasonNumber: r.SeasonNumber, SeasonSource: r.SeasonSource,
				FirstWeek: r.Week, LastWeek: r.Week, weeks: map[string]bool{}, countries: map[string]bool{}}
			byTitle[*r.SeasonTitle] = a
			order = append(order, *r.SeasonTitle)
		}
		a.FirstWeek, a.LastWeek = min(a.FirstWeek, r.Week), max(a.LastWeek, r.Week)
		return a
	}
	for _, r := range global {
		a := get(r)
		if a == nil {
			continue
		}
		a.weeks[r.Week] = true
		if a.BestRank == nil || r.Rank < *a.BestRank {
			v := r.Rank
			a.BestRank = &v
		}
		if r.Views != nil {
			a.TotalViews += *r.Views
		}
		if r.HoursViewed != nil {
			a.TotalHours += *r.HoursViewed
		}
	}
	for _, r := range countries {
		if a := get(r); a != nil {
			a.countries[r.Country] = true
		}
	}
	out := make([]NetflixSeasonSummary, 0, len(order))
	for _, t := range order {
		a := byTitle[t]
		a.WeeksGlobal, a.Countries = len(a.weeks), len(a.countries)
		out = append(out, a.NetflixSeasonSummary)
	}
	sort.SliceStable(out, func(i, j int) bool {
		a, b := out[i].SeasonNumber, out[j].SeasonNumber
		switch {
		case a != nil && b != nil && *a != *b:
			return *a < *b
		case (a == nil) != (b == nil):
			return a != nil
		}
		return out[i].FirstWeek < out[j].FirstWeek
	})
	return out
}

// --- lookup ---------------------------------------------------------------------

// LookupResult maps an external ID to TMDB titles and FlixPatrol titles.
type LookupResult struct {
	Refs   []LookupRef   `json:"items"`
	Titles []RankedTitle `json:"flixpatrol_titles"`
}

type LookupRef struct {
	Kind   string `json:"kind"`
	TmdbID string `json:"tmdb_id"`
}

var (
	imdbIDRe = regexp.MustCompile(`^tt\d{5,10}$`)
	slugRe   = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,200}$`)
)

// Lookup finds titles by IMDb ID, TMDB ID (kind:id) or FlixPatrol slug.
func (s *TitleOverviewService) Lookup(ctx context.Context, imdbID, tmdb, slug, netflixID string) (*LookupResult, error) {
	set := 0
	for _, v := range []string{imdbID, tmdb, slug, netflixID} {
		if strings.TrimSpace(v) != "" {
			set++
		}
	}
	if set != 1 {
		return nil, &ValidationError{Message: "give exactly one of imdb, tmdb (kind:id), slug or netflix"}
	}
	out := &LookupResult{Refs: []LookupRef{}, Titles: []RankedTitle{}}
	refs := map[string]bool{}
	addRef := func(kind, id string) {
		if id != "" && !refs[kind+":"+id] {
			refs[kind+":"+id] = true
			out.Refs = append(out.Refs, LookupRef{Kind: kind, TmdbID: id})
		}
	}
	// A title's IMDb ID and RT slug are its TMDB title's.
	metaCache := map[repository.TmdbRef]*repository.TmdbMetadata{}
	addTitle := func(t sqlc.Title) error {
		rt := RankedTitle{Slug: t.Slug, Name: t.Name}
		if ref := repository.TitleRef(t); ref.ID != "" {
			m, ok := metaCache[ref]
			if !ok {
				var err error
				if m, err = s.metadata.Get(ctx, ref); err != nil {
					return err
				}
				metaCache[ref] = m
			}
			if m != nil {
				rt.IMDbID, rt.RottenTomatoesURL = m.IMDbID, m.RottenTomatoesID
			}
		}
		out.Titles = append(out.Titles, rt)
		return nil
	}
	switch {
	case imdbID != "":
		imdbID = strings.TrimSpace(imdbID)
		if !imdbIDRe.MatchString(imdbID) {
			return nil, &ValidationError{Message: "invalid imdb id, expected tt1234567"}
		}
		titles, err := s.analytics.TitlesByIMDb(ctx, imdbID)
		if err != nil {
			return nil, err
		}
		for _, t := range titles {
			if err := addTitle(t); err != nil {
				return nil, err
			}
			if t.TmdbID.Valid {
				addRef(tmdbKindOf(flixpatrol.TitleKind(t.Kind)), t.TmdbID.String)
			}
		}
		more, err := s.analytics.TmdbRefsByIMDb(ctx, imdbID)
		if err != nil {
			return nil, err
		}
		for _, r := range more {
			addRef(r.Kind, r.ID)
		}
	case tmdb != "":
		kind, id, ok := strings.Cut(strings.TrimSpace(tmdb), ":")
		if !ok {
			return nil, &ValidationError{Message: "tmdb must be kind:id, e.g. movie:425"}
		}
		ref, err := ParseTmdbRef(kind, id)
		if err != nil {
			return nil, err
		}
		titles, err := s.analytics.TitlesByTmdb(ctx, titleKindForTmdb(ref.Kind), ref.ID)
		if err != nil {
			return nil, err
		}
		for _, t := range titles {
			if err := addTitle(t); err != nil {
				return nil, err
			}
		}
		meta, err := s.metadata.Get(ctx, ref)
		if err != nil {
			return nil, err
		}
		if len(titles) > 0 || meta != nil {
			addRef(ref.Kind, ref.ID)
		}
	case netflixID != "":
		netflixID = strings.TrimSpace(netflixID)
		if !tmdbNumericRe.MatchString(netflixID) {
			return nil, &ValidationError{Message: "invalid netflix id, expected the number in netflix.com/title/<id>"}
		}
		refs, err := s.metadata.RefsByNetflixID(ctx, netflixID, true)
		if err != nil {
			return nil, err
		}
		for _, ref := range refs {
			addRef(ref.Kind, ref.ID)
			titles, err := s.analytics.TitlesByTmdb(ctx, titleKindForTmdb(ref.Kind), ref.ID)
			if err != nil {
				return nil, err
			}
			for _, t := range titles {
				if err := addTitle(t); err != nil {
					return nil, err
				}
			}
		}
	default:
		slug = strings.ToLower(strings.TrimSpace(slug))
		if !slugRe.MatchString(slug) {
			return nil, &ValidationError{Message: "invalid slug"}
		}
		t, err := s.flix.GetTitleBySlug(ctx, slug)
		if err != nil {
			return nil, err
		}
		if t != nil {
			if err := addTitle(*t); err != nil {
				return nil, err
			}
			if t.TmdbID.Valid {
				addRef(tmdbKindOf(flixpatrol.TitleKind(t.Kind)), t.TmdbID.String)
			}
		}
	}
	if len(out.Refs) == 0 && len(out.Titles) == 0 {
		return nil, ErrTitleNotFound
	}
	return out, nil
}

// --- overview -------------------------------------------------------------------

// OverviewQuery selects the sections of a title overview.
type OverviewQuery struct {
	Country string // filters availability and current positions
	// Countries: the rankings, timeline and releases sections' countries
	// (default: Country, else every country).
	Countries []string
	Include   map[string]bool // see OverviewIncludes
	Language  string          // metadata text in this language ("" = stored English)
}

// OverviewIncludes are the sections GET /titles/tmdb/{kind}/{id} returns
// by default; OverviewExtraIncludes only when asked for.
var (
	OverviewIncludes      = []string{"metadata", "stats", "current", "ratings", "availability", "netflix"}
	OverviewExtraIncludes = []string{"rankings", "timeline", "releases", "chart_days", "netflix_weeks"}
)

// maxOverviewCountries caps countries= (one timeline per country).
const maxOverviewCountries = 10

const (
	chartDaysBack   = 84 // chart_days: days back from the last day seen
	netflixWeeksMax = 8  // netflix_weeks: the most recent weeks
)

// ParseIncludes parses include=a,b ("" = the default sections).
func ParseIncludes(raw string) (map[string]bool, error) {
	out := map[string]bool{}
	if strings.TrimSpace(raw) == "" {
		for _, k := range OverviewIncludes {
			out[k] = true
		}
		return out, nil
	}
	valid := map[string]bool{}
	for _, k := range append(append([]string{}, OverviewIncludes...), OverviewExtraIncludes...) {
		valid[k] = true
	}
	for p := range strings.SplitSeq(raw, ",") {
		p = strings.ToLower(strings.TrimSpace(p))
		if p == "" {
			continue
		}
		if !valid[p] {
			return nil, &ValidationError{Message: fmt.Sprintf("invalid include %q, expected any of %s,%s", p, strings.Join(OverviewIncludes, ","), strings.Join(OverviewExtraIncludes, ","))}
		}
		out[p] = true
	}
	return out, nil
}

// TitleOverview combines everything known about a TMDB title.
type TitleOverview struct {
	Kind         string                   `json:"kind"`
	TmdbID       string                   `json:"tmdb_id"`
	Titles       []RankedTitle            `json:"flixpatrol_titles"`
	Metadata     *repository.TmdbMetadata `json:"metadata,omitempty"`
	Stats        *TitleStats              `json:"stats,omitempty"`
	Current      []ChartMoment            `json:"current_positions,omitempty"`
	Ratings      *RatingsResponse         `json:"ratings,omitempty"`
	Availability *AvailabilityResponse    `json:"availability,omitempty"`
	Netflix      *NetflixSummary          `json:"netflix,omitempty"`
	// Rankings: every chart entry (include=rankings), in the countries asked.
	Rankings []RankingSnapshot `json:"rankings,omitempty"`
	// Timeline: one per country asked, or one across countries (include=timeline).
	Timeline []*TimelineResponse `json:"timeline,omitempty"`
	// Releases: a movie's releases in the countries asked (include=releases).
	Releases *TitleReleasesResponse `json:"releases,omitempty"`
	// RankingsCharts (include=rankings): one summary per country, provider
	// and category of the rankings section, as GET .../rankings has them.
	RankingsCharts []ChartSummary `json:"rankings_charts,omitempty"`
	// ChartDays (include=chart_days): the best rank on any chart in any
	// country for each day the title charted, up to 84 days back from the
	// last day seen, oldest first; independent of countries=.
	ChartDays *[]ChartDayRank `json:"chart_days,omitempty"`
	// NetflixWeeks (include=netflix_weeks): the title's rows in Netflix's
	// global Top 10 in its 8 most recent weeks there, newest first.
	NetflixWeeks *[]NetflixWeek `json:"netflix_weeks,omitempty"`
	IDs      *TitleExternalIDs      `json:"ids,omitempty"`    // every known external ID
	Errors   map[string]string      `json:"errors,omitempty"` // sections that could not be loaded
}

// NetflixSummary is the overview's Netflix section (weeks via /netflix).
type NetflixSummary struct {
	WeeksGlobal int      `json:"weeks_in_global_top10"`
	BestRank    *int64   `json:"best_global_rank"`
	TotalViews  int64    `json:"total_views"`
	TotalHours  int64    `json:"total_hours_viewed"`
	Countries   []string `json:"countries"`
	// Seasons (TV) with their own Netflix runs; weeks via /netflix.
	Seasons []NetflixSeasonSummary `json:"seasons,omitempty"`
	// LatestEngagement: the title's row in the newest "What We Watched"
	// report (the most-viewed one when a show has a row per season).
	LatestEngagement *repository.EngagementRow `json:"latest_engagement,omitempty"`
}

// ChartDayRank is a title's best rank on any chart on one day.
type ChartDayRank struct {
	Date string `json:"date"`
	Rank int64  `json:"rank"`
}

// NetflixWeek is one row of a title in Netflix's global Top 10.
type NetflixWeek struct {
	Week         string  `json:"week"` // the week's first day (Monday)
	Category     string  `json:"category"`
	Rank         int64   `json:"rank"`
	Views        *int64  `json:"views"`
	HoursViewed  *int64  `json:"hours_viewed"`
	SeasonNumber *int64  `json:"season_number"` // TV; null when not mapped
	SeasonTitle  *string `json:"season_title"`
}

// Overview returns a title's sections; a missing section (e.g. no ratings
// provider reachable) is reported in Errors rather than failing the request.
// ErrTitleNotFound when nothing at all is known about the title.
func (s *TitleOverviewService) Overview(ctx context.Context, ref TmdbRef, q OverviewQuery) (*TitleOverview, error) {
	country, err := validCountry(q.Country, false)
	if err != nil {
		return nil, err
	}
	countries, err := overviewCountries(q.Countries, country)
	if err != nil {
		return nil, err
	}
	out := &TitleOverview{Kind: ref.Kind, TmdbID: ref.ID, Titles: []RankedTitle{}, Errors: map[string]string{}}
	known := false

	meta, err := s.metadata.Get(ctx, ref)
	if err != nil {
		return nil, err
	}
	// No details yet (a ratings lookup may have stored only IDs): fetch them.
	if (meta == nil || meta.DetailsFetchedAt == nil) && s.fetchDetails(ctx, ref) {
		if meta, err = s.metadata.Get(ctx, ref); err != nil {
			return nil, err
		}
	}
	if meta != nil {
		known = true
		if q.Include["metadata"] {
			if q.Language != "" && detailsStored(meta) {
				var loc *client.TMDBLocalized
				if !storedLanguage(q.Language) {
					loc = s.localizer.get(ctx, []repository.TmdbRef{{Kind: ref.Kind, ID: ref.ID}}, q.Language)[ref.String()]
				}
				localizeMetadata(meta, q.Language, loc)
			}
			out.Metadata = meta
		}
	}

	rankings, err := s.rankingsForRef(ctx, ref, RankingHistoryQuery{})
	switch {
	case errors.Is(err, ErrTitleNotFound):
	case err != nil:
		return nil, err
	default:
		known = true
		out.Titles = rankings.Titles
		if q.Include["stats"] {
			st := Stats(rankings.Rankings)
			out.Stats = &st
		}
		if q.Include["current"] {
			out.Current = s.currentPositions(ctx, rankings.Rankings, country)
		}
		if q.Include["rankings"] {
			out.Rankings = rankingsIn(rankings.Rankings, countries)
			out.RankingsCharts = summarizeCharts(out.Rankings)
		}
		if q.Include["chart_days"] {
			days := chartDays(rankings.Rankings)
			out.ChartDays = &days
		}
	}
	if q.Include["chart_days"] && out.ChartDays == nil {
		out.ChartDays = &[]ChartDayRank{}
	}

	if q.Include["netflix"] || q.Include["netflix_weeks"] {
		nf, err := s.Netflix(ctx, ref)
		switch {
		case errors.Is(err, ErrTitleNotFound):
		case err != nil:
			out.Errors["netflix"] = "unavailable"
		default:
			known = true
			if q.Include["netflix"] {
				out.Netflix = &NetflixSummary{WeeksGlobal: nf.WeeksGlobal, BestRank: nf.BestRank, TotalViews: nf.TotalViews, TotalHours: nf.TotalHours,
					Countries: nf.Countries, Seasons: nf.Seasons, LatestEngagement: latestEngagement(nf.Engagement)}
			}
			if q.Include["netflix_weeks"] {
				weeks := netflixWeeks(nf.Global)
				out.NetflixWeeks = &weeks
			}
		}
		if q.Include["netflix_weeks"] && out.NetflixWeeks == nil {
			out.NetflixWeeks = &[]NetflixWeek{}
		}
	}
	if !known {
		return nil, ErrTitleNotFound
	}
	if ids, err := s.mapping.ExternalIDs(ctx, ref); err != nil {
		out.Errors["ids"] = "unavailable"
	} else {
		out.IDs = ids
	}
	if q.Include["availability"] {
		av, err := s.Availability(ctx, ref, country)
		switch {
		case errors.Is(err, ErrNoMetadata):
		case err != nil:
			out.Errors["availability"] = "unavailable"
		default:
			out.Availability = av
		}
	}
	if q.Include["ratings"] && s.ratings != nil {
		r, err := s.ratings.GetRatings(ctx, ref, false)
		if err != nil {
			out.Errors["ratings"] = "unavailable"
		} else {
			out.Ratings = r
		}
	}
	if q.Include["timeline"] && s.timeline != nil {
		s.addTimelines(ctx, out, ref, countries)
	}
	if q.Include["releases"] && s.releases != nil && ref.Kind == "movie" {
		rel, err := s.releases.TitleReleases(ctx, ref, "")
		switch {
		case errors.Is(err, ErrTitleNotFound):
		case err != nil:
			out.Errors["releases"] = "unavailable"
		default:
			out.Releases = releasesIn(rel, countries)
		}
	}
	if len(out.Errors) == 0 {
		out.Errors = nil
	}
	return out, nil
}

// chartDays returns the best rank per day over every chart, from the last
// day seen back chartDaysBack days, oldest first.
func chartDays(rankings []RankingSnapshot) []ChartDayRank {
	best := map[string]int64{}
	last := ""
	for _, r := range rankings {
		if b, ok := best[r.Date]; !ok || r.Rank < b {
			best[r.Date] = r.Rank
		}
		last = max(last, r.Date)
	}
	out := []ChartDayRank{}
	if last == "" {
		return out
	}
	end, err := time.Parse(repository.DateLayout, last)
	if err != nil {
		return out
	}
	from := end.AddDate(0, 0, -chartDaysBack).Format(repository.DateLayout)
	for d, r := range best {
		if d >= from {
			out = append(out, ChartDayRank{Date: d, Rank: r})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Date < out[j].Date })
	return out
}

// netflixWeeks returns the global Top 10 rows of the netflixWeeksMax most
// recent weeks, newest first (best rank first within a week).
func netflixWeeks(global []repository.NetflixWeekRow) []NetflixWeek {
	rows := slices.Clone(global)
	sort.SliceStable(rows, func(i, j int) bool {
		if rows[i].Week != rows[j].Week {
			return rows[i].Week > rows[j].Week
		}
		return rows[i].Rank < rows[j].Rank
	})
	out := []NetflixWeek{}
	weeks := map[string]bool{}
	for _, r := range rows {
		if !weeks[r.Week] && len(weeks) == netflixWeeksMax {
			break
		}
		weeks[r.Week] = true
		out = append(out, NetflixWeek{Week: r.Week, Category: r.Category, Rank: r.Rank, Views: r.Views, HoursViewed: r.HoursViewed,
			SeasonNumber: r.SeasonNumber, SeasonTitle: r.SeasonTitle})
	}
	return out
}

// latestEngagement returns the most-viewed row of the newest report period
// (rows come newest period first); nil without rows.
func latestEngagement(rows []repository.EngagementRow) *repository.EngagementRow {
	var best *repository.EngagementRow
	for i := range rows {
		r := &rows[i]
		if r.PeriodStart != rows[0].PeriodStart {
			break
		}
		if best == nil || zeroIfNil(r.Views) > zeroIfNil(best.Views) ||
			(zeroIfNil(r.Views) == zeroIfNil(best.Views) && zeroIfNil(r.HoursViewed) > zeroIfNil(best.HoursViewed)) {
			best = r
		}
	}
	if best == nil {
		return nil
	}
	cp := *best
	return &cp
}

// overviewCountries validates countries= (deduplicated, at most
// maxOverviewCountries); empty falls back to country (nil = every country).
func overviewCountries(raw []string, country string) ([]string, error) {
	var out []string
	seen := map[string]bool{}
	for _, r := range raw {
		c, err := validCountry(r, false)
		if err != nil {
			return nil, err
		}
		if c != "" && !seen[c] {
			seen[c] = true
			out = append(out, c)
		}
	}
	if len(out) > maxOverviewCountries {
		return nil, &ValidationError{Message: fmt.Sprintf("too many countries: at most %d", maxOverviewCountries)}
	}
	if len(out) == 0 && country != "" {
		out = []string{country}
	}
	return out, nil
}

// rankingsIn keeps the rankings in countries (nil = all).
func rankingsIn(rankings []RankingSnapshot, countries []string) []RankingSnapshot {
	out := []RankingSnapshot{}
	for _, r := range rankings {
		if len(countries) == 0 || slices.Contains(countries, r.Country) {
			out = append(out, r)
		}
	}
	return out
}

// releasesIn keeps a movie's releases in countries (nil = all).
func releasesIn(rel *TitleReleasesResponse, countries []string) *TitleReleasesResponse {
	if len(countries) == 0 {
		return rel
	}
	cp := *rel
	cp.Countries = []CountryReleases{}
	for _, c := range rel.Countries {
		if slices.Contains(countries, c.Country) {
			cp.Countries = append(cp.Countries, c)
		}
	}
	return &cp
}

// addTimelines adds one timeline per country (or one across countries).
func (s *TitleOverviewService) addTimelines(ctx context.Context, out *TitleOverview, ref TmdbRef, countries []string) {
	if len(countries) == 0 {
		countries = []string{""}
	}
	for _, c := range countries {
		tl, err := s.timeline.Timeline(ctx, ref, TimelineQuery{Country: c})
		if err != nil {
			if !errors.Is(err, ErrTitleNotFound) {
				out.Errors["timeline"] = "unavailable"
			}
			continue
		}
		out.Timeline = append(out.Timeline, tl)
	}
}

// currentPositions returns the title's entries on each chart's latest stored
// date (i.e. where it charts right now).
func (s *TitleOverviewService) currentPositions(ctx context.Context, rankings []RankingSnapshot, country string) []ChartMoment {
	out := []ChartMoment{}
	if len(rankings) == 0 {
		return out
	}
	charts := NewChartsService(s.analytics)
	catalog, err := charts.Catalog(ctx, country, "")
	if err != nil {
		return out
	}
	latest := map[string]string{}
	for _, c := range catalog.Items {
		latest[c.Country+"|"+c.Provider+"|"+c.Category] = c.LatestDate
	}
	for _, r := range rankings {
		if country != "" && r.Country != country {
			continue
		}
		if latest[r.Country+"|"+r.Provider+"|"+r.Category] == r.Date {
			out = append(out, ChartMoment{Date: r.Date, Country: r.Country, Provider: r.Provider, Category: r.Category, Rank: r.Rank})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Rank < out[j].Rank })
	return out
}

// letterboxdResolver turns a Letterboxd link into a TMDB reference.
type letterboxdResolver interface {
	Resolve(ctx context.Context, link string) (client.LetterboxdRef, error)
}

// WithLetterboxd lets Lookup resolve Letterboxd links (shared to the mobile app).
func (s *TitleOverviewService) WithLetterboxd(r letterboxdResolver) *TitleOverviewService {
	s.letterboxd = r
	return s
}

// LookupLetterboxd resolves a boxd.it or letterboxd.com film link to its
// TMDB title, plus the charted titles mapped to it. The title is returned
// even when metareel has never charted it: Letterboxd vouches for the id.
// LookupQuery names a title by exactly one external reference.
type LookupQuery struct {
	IMDb       string // tt…
	TMDB       string // kind:id
	Slug       string // FlixPatrol slug
	Netflix    string // Netflix title ID
	Letterboxd string // boxd.it or letterboxd.com film link
}

// LookupAny resolves whichever one reference q gives: Lookup, or
// LookupLetterboxd for a Letterboxd link.
func (s *TitleOverviewService) LookupAny(ctx context.Context, q LookupQuery) (*LookupResult, error) {
	if strings.TrimSpace(q.Letterboxd) == "" {
		return s.Lookup(ctx, q.IMDb, q.TMDB, q.Slug, q.Netflix)
	}
	for _, v := range []string{q.IMDb, q.TMDB, q.Slug, q.Netflix} {
		if strings.TrimSpace(v) != "" {
			return nil, &ValidationError{Message: "give exactly one of imdb, tmdb (kind:id), slug, netflix or letterboxd"}
		}
	}
	return s.LookupLetterboxd(ctx, q.Letterboxd)
}

func (s *TitleOverviewService) LookupLetterboxd(ctx context.Context, link string) (*LookupResult, error) {
	link = strings.TrimSpace(link)
	if !client.IsLetterboxdURL(link) {
		return nil, &ValidationError{Message: "letterboxd must be a boxd.it or letterboxd.com link"}
	}
	if s.letterboxd == nil {
		return nil, fmt.Errorf("%w: letterboxd lookups are not configured", ErrUpstream)
	}
	ref, err := s.letterboxd.Resolve(ctx, link)
	switch {
	case err == nil:
	case errors.Is(err, client.ErrLetterboxdNotFilm):
		return nil, &ValidationError{Message: "that Letterboxd link is not a film"}
	case errors.Is(err, client.ErrLetterboxdNoTMDB):
		return nil, fmt.Errorf("%w: the Letterboxd film has no TMDB id", ErrTitleNotFound)
	default:
		return nil, fmt.Errorf("%w: letterboxd: %v", ErrUpstream, err)
	}
	out, err := s.Lookup(ctx, "", ref.Kind+":"+ref.TmdbID, "", "")
	if errors.Is(err, ErrTitleNotFound) || errors.Is(err, sql.ErrNoRows) {
		out, err = &LookupResult{Refs: []LookupRef{}, Titles: []RankedTitle{}}, nil
	}
	if err != nil {
		return nil, err
	}
	if len(out.Refs) == 0 {
		out.Refs = append(out.Refs, LookupRef{Kind: ref.Kind, TmdbID: ref.TmdbID})
	}
	return out, nil
}

func zeroIfNil(p *int64) int64 {
	if p == nil {
		return 0
	}
	return *p
}
