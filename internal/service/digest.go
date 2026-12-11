package service

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/sync/errgroup"

	"github.com/bugsbunny-25/metareel/internal/repository"
	"github.com/bugsbunny-25/metareel/internal/scraper/flixpatrol"
)

// DigestService summarises what changed in a date window in one response:
// chart entries and exits per provider, breakouts, streaming availability
// changes and releases. It reads what the chart, breakout, availability,
// calendar and release services read, so a newsletter or report needs one
// call instead of ten.
type DigestService struct {
	charts       *repository.AnalyticsRepository
	history      *repository.HistoryRepository
	releaseDates *repository.ReleaseDatesRepository
	breakouts    *BreakoutService
	calendar     *CalendarService
	facts        *TitleFactsService
	releases     *ReleasesService // nil: no live JustWatch lists
	now          func() time.Time
}

// DigestDeps are the digest's sources; Breakouts, Calendar, Facts and
// Releases may be nil (their sections are then left out, with a note).
type DigestDeps struct {
	Charts       *repository.AnalyticsRepository
	History      *repository.HistoryRepository
	ReleaseDates *repository.ReleaseDatesRepository
	Breakouts    *BreakoutService
	Calendar     *CalendarService
	Facts        *TitleFactsService
	Releases     *ReleasesService
}

func NewDigestService(d DigestDeps) *DigestService {
	return &DigestService{charts: d.Charts, history: d.History, releaseDates: d.ReleaseDates, breakouts: d.Breakouts,
		calendar: d.Calendar, facts: d.Facts, releases: d.Releases, now: time.Now}
}

const (
	digestDefaultDays  = 7
	digestMaxDays      = 31
	digestAheadDays    = 7  // releases and episodes: this many days after the window too
	digestUpcomingDays = 14 // live upcoming lists: days after the window
	digestDefaultLimit = 5
	digestMaxLimit     = 25
	digestMaxProviders = 10
	digestMaxServices  = 3
	digestSampleSize   = 10 // countries / services listed per row
	// digestLiveTimeout bounds the live JustWatch lists, so a slow upstream
	// costs that section, not the whole digest.
	digestLiveTimeout = 6 * time.Second
)

// DigestQuery selects the window and scope. Zero values take the defaults.
type DigestQuery struct {
	Since     *time.Time // first day; default 6 days before Until (7 days)
	Until     *time.Time // last day; default the current chart date
	Country   string     // ISO code; "" = every country
	Providers []string   // FlixPatrol provider slugs; none = every streaming service
	Services  []string   // live new / upcoming lists for these services (needs Country; at most 3)
	Limit     int        // items per list (default 5, max 25)
}

// DigestTitle is a title in the digest, in the TMDB namespace get_title and
// /titles/tmdb take, with its stored ratings.
type DigestTitle struct {
	Name        string   `json:"name"`
	Kind        string   `json:"kind"` // movie | tv
	TmdbID      *string  `json:"tmdb_id,omitempty"`
	Year        *int     `json:"year,omitempty"`
	IMDbRating  *float64 `json:"imdb_rating,omitempty"`
	Tomatometer *int64   `json:"tomatometer,omitempty"`
	facts       TitleFacts
	country     string // for FactsTargets
}

// DigestChartEntry is a title on a provider's charts in the window.
type DigestChartEntry struct {
	DigestTitle
	Points         int64  `json:"points"` // chart points in the window (rank 1 = 10 … rank 10 = 1, per chart and day)
	PreviousPoints int64  `json:"previous_points,omitempty"`
	BestRank       int64  `json:"best_rank,omitempty"`
	Days           int    `json:"days,omitempty"`      // days on a chart in the window
	Countries      int    `json:"countries,omitempty"` // countries charted in during the window
	FirstDate      string `json:"first_date,omitempty"`
	LastDate       string `json:"last_date,omitempty"`
	// Streak (longest_running): consecutive stored chart days up to the
	// window's last chart day; StreakAtLeast when it began before the data
	// the digest reads (the previous window), so it is longer.
	Streak        int  `json:"streak,omitempty"`
	StreakAtLeast bool `json:"streak_at_least,omitempty"`
}

// DigestProviderCounts are the full sizes of a provider's lists.
type DigestProviderCounts struct {
	Titles   int `json:"titles"`   // charting in the window
	New      int `json:"new"`      // not on a chart in the previous window
	Climbers int `json:"climbers"` // more points per chart day than in the previous window
	Left     int `json:"left"`     // charted in the window, gone by its last chart day
}

// DigestProvider is one chart provider's movement in the window.
type DigestProvider struct {
	Provider       string               `json:"provider"`
	Countries      int                  `json:"countries"`  // countries with a chart in the window
	ChartDays      int                  `json:"chart_days"` // dates stored in the window
	LastChartDate  string               `json:"last_chart_date"`
	Counts         DigestProviderCounts `json:"counts"`
	Top            []DigestChartEntry   `json:"top"`             // most points in the window
	New            []DigestChartEntry   `json:"new"`             // first on a chart since the previous window, by points
	Climbers       []DigestChartEntry   `json:"climbers"`        // biggest gain in points per chart day
	Left           []DigestChartEntry   `json:"left"`            // off every chart by the window's last chart day, by points
	LongestRunning []DigestChartEntry   `json:"longest_running"` // on the charts now, longest streak first
	points         int64                // every title's points in the window, for ordering
	truncated      bool                 // some list was cut to the limit
}

// DigestBreakout is a title rising in several countries at the window's end.
type DigestBreakout struct {
	DigestTitle
	RisingCountries int      `json:"rising_countries"`
	Score           int64    `json:"score"`
	Countries       []string `json:"countries"` // rising countries, biggest gain first (at most 10)
	Providers       []string `json:"providers"`
}

// DigestOffer is a title that arrived on, or left, streaming services.
type DigestOffer struct {
	DigestTitle
	Services     []string `json:"services"`                // service names (at most 10)
	Countries    int      `json:"countries"`               // countries it changed in
	CountryCodes []string `json:"country_codes,omitempty"` // at most 10; worldwide digests only
	Date         string   `json:"date"`                    // first observed (UTC day)
	ReleaseDate  string   `json:"release_date,omitempty"`
}

// DigestAvailability: subscription, free and ad-supported offers added and
// removed in the window (rent / buy are left out), most countries first.
type DigestAvailability struct {
	AddedTotal   int64         `json:"added_total"`
	RemovedTotal int64         `json:"removed_total"`
	Added        []DigestOffer `json:"added"`
	Removed      []DigestOffer `json:"removed"`
}

// DigestEpisode is a charting show's episodes on one date.
type DigestEpisode struct {
	DigestTitle
	AirDate  string   `json:"air_date"`
	Season   int64    `json:"season"`
	Episodes int      `json:"episodes"`
	Premiere bool     `json:"season_premiere,omitempty"`
	Finale   bool     `json:"season_finale,omitempty"`
	Services []string `json:"services,omitempty"`
}

// DigestCinemaRelease is a film opening in cinemas.
type DigestCinemaRelease struct {
	DigestTitle
	Date    string `json:"date"`
	Release string `json:"release"` // wide | limited
}

// DigestLiveRelease is a title from a live JustWatch list.
type DigestLiveRelease struct {
	DigestTitle
	Date   *string `json:"date"`
	Season *int    `json:"season,omitempty"`
}

// DigestServiceReleases are one service's live new and upcoming titles.
type DigestServiceReleases struct {
	Service       string              `json:"service"`
	NewTotal      int                 `json:"new_total"`
	New           []DigestLiveRelease `json:"new"`
	UpcomingTotal int                 `json:"upcoming_total"`
	Upcoming      []DigestLiveRelease `json:"upcoming"`
}

// DigestReleases: episodes of charting shows and cinema openings in the
// window and the week after it (stored data, one country), plus live
// JustWatch lists for the services asked for.
type DigestReleases struct {
	From          string                  `json:"from"`
	To            string                  `json:"to"`
	EpisodesTotal int                     `json:"episodes_total"`
	Episodes      []DigestEpisode         `json:"episodes"` // season premieres and finales first
	CinemaTotal   int                     `json:"cinema_total"`
	Cinema        []DigestCinemaRelease   `json:"cinema"`
	Services      []DigestServiceReleases `json:"services,omitempty"`
}

// DigestResponse is everything that changed in the window.
type DigestResponse struct {
	Since        string              `json:"since"`
	Until        string              `json:"until"`
	PreviousFrom string              `json:"previous_from"` // the window compared with (same length, just before)
	PreviousTo   string              `json:"previous_to"`
	Country      *string             `json:"country"`
	Providers    []string            `json:"providers,omitempty"`
	Charts       []DigestProvider    `json:"charts"` // most points first
	Breakouts    []DigestBreakout    `json:"breakouts"`
	Availability *DigestAvailability `json:"availability,omitempty"`
	Releases     *DigestReleases     `json:"releases,omitempty"`
	// Truncated: some list holds fewer items than its total (see counts
	// and *_total); raise limit or narrow the scope for more.
	Truncated bool `json:"truncated,omitempty"`
	// Notes say which sections were left out and why.
	Notes []string `json:"notes,omitempty"`
}

// Digest builds the digest. Charts and availability always come back;
// breakouts, episodes, cinema openings and live lists when their source is
// configured and the scope allows (notes say otherwise).
func (s *DigestService) Digest(ctx context.Context, q DigestQuery) (*DigestResponse, error) {
	w, err := s.window(q)
	if err != nil {
		return nil, err
	}
	country, err := validCountry(q.Country, false)
	if err != nil {
		return nil, err
	}
	providers, err := digestProviders(q.Providers)
	if err != nil {
		return nil, err
	}
	limit := q.Limit
	if limit == 0 {
		limit = digestDefaultLimit
	}
	if limit < 1 || limit > digestMaxLimit {
		return nil, &ValidationError{Message: fmt.Sprintf("limit must be 1-%d", digestMaxLimit)}
	}
	services, err := digestServices(q.Services, country)
	if err != nil {
		return nil, err
	}

	out := &DigestResponse{Since: digestDay(w.since), Until: digestDay(w.until), PreviousFrom: digestDay(w.prevFrom), PreviousTo: digestDay(w.prevTo),
		Country: optStr(country), Providers: providers, Charts: []DigestProvider{}, Breakouts: []DigestBreakout{}}

	// Live JustWatch lists are the slow part: start them first.
	var (
		live     []DigestServiceReleases
		liveErr  error
		liveDone = make(chan struct{})
	)
	if len(services) > 0 && s.releases != nil {
		go func() {
			defer close(liveDone)
			live, liveErr = s.liveReleases(ctx, country, services, w, limit)
		}()
	} else {
		close(liveDone)
		if len(services) > 0 {
			out.Notes = append(out.Notes, "releases.services: live JustWatch lists are not available on this server")
		}
	}

	if err := s.chartSections(ctx, out, w, country, providers, limit); err != nil {
		<-liveDone
		return nil, err
	}
	if err := s.availability(ctx, out, w, country, providers, limit); err != nil {
		<-liveDone
		return nil, err
	}
	if country == "" {
		out.Notes = append(out.Notes, "releases: give a country for episodes, cinema openings and live service lists")
	} else if err := s.storedReleases(ctx, out, w, country, providers, limit); err != nil {
		<-liveDone
		return nil, err
	}

	<-liveDone
	if out.Releases != nil && live != nil {
		out.Releases.Services = live
	}
	if liveErr != nil {
		out.Notes = append(out.Notes, "releases.services: "+liveErr.Error())
	}
	if err := s.fill(ctx, out); err != nil {
		return nil, err
	}
	return out, nil
}

// --- window and inputs -------------------------------------------------------------

type digestWindow struct {
	since, until     time.Time // the window, inclusive days
	prevFrom, prevTo time.Time // the window before it, same length
	days             int
	// availUntil: availability events before this time count (the day after
	// until, or now when until was not given).
	availUntil time.Time
}

func (s *DigestService) window(q DigestQuery) (digestWindow, error) {
	now := s.now().UTC()
	today := now.Truncate(24 * time.Hour)
	w := digestWindow{until: flixpatrol.EffectiveTop10Date(now), availUntil: now}
	if q.Until != nil {
		w.until = q.Until.UTC().Truncate(24 * time.Hour)
		if w.until.After(today) {
			return w, &ValidationError{Message: "until must not be in the future"}
		}
		w.availUntil = w.until.AddDate(0, 0, 1)
	}
	w.since = w.until.AddDate(0, 0, -(digestDefaultDays - 1))
	if q.Since != nil {
		w.since = q.Since.UTC().Truncate(24 * time.Hour)
	}
	if w.since.After(w.until) {
		return w, &ValidationError{Message: "since must be on or before until"}
	}
	w.days = int(w.until.Sub(w.since).Hours()/24) + 1
	if w.days > digestMaxDays {
		return w, &ValidationError{Message: fmt.Sprintf("the window must be at most %d days", digestMaxDays)}
	}
	w.prevTo = w.since.AddDate(0, 0, -1)
	w.prevFrom = w.since.AddDate(0, 0, -w.days)
	return w, nil
}

func digestProviders(raw []string) ([]string, error) {
	var out []string
	for _, p := range raw {
		p, err := validProvider(p)
		if err != nil {
			return nil, err
		}
		if p != "" && !slices.Contains(out, p) {
			out = append(out, p)
		}
	}
	if len(out) > digestMaxProviders {
		return nil, &ValidationError{Message: fmt.Sprintf("at most %d providers", digestMaxProviders)}
	}
	return out, nil
}

func digestServices(raw []string, country string) ([]string, error) {
	var out []string
	for _, sv := range raw {
		if sv = strings.TrimSpace(sv); sv != "" && !slices.Contains(out, sv) {
			out = append(out, sv)
		}
	}
	if len(out) > digestMaxServices {
		return nil, &ValidationError{Message: fmt.Sprintf("at most %d services (each is a live JustWatch query)", digestMaxServices)}
	}
	if len(out) > 0 && country == "" {
		return nil, &ValidationError{Message: "services need a country"}
	}
	return out, nil
}

func digestDay(t time.Time) string { return repository.FormatDate(t) }

// --- charts ------------------------------------------------------------------------

type digestChartKey struct{ country, provider, category string }

// digestAcc is one title's chart record within one provider's scope.
type digestAcc struct {
	title         DigestTitle
	points, prev  int64
	bestRank      int64
	dates         map[string]bool // window dates on a chart
	countries     map[string]bool // window countries
	firstDate     string          // first window date
	lastDate      string          // last date on a chart (window or before)
	onDates       map[digestChartKey]map[string]bool
	inEnd         bool
	streak        int
	streakAtLeast bool
}

func (s *DigestService) chartSections(ctx context.Context, out *DigestResponse, w digestWindow, country string, providers []string, limit int) error {
	var rows []repository.ChartEntryRow
	if len(providers) == 0 {
		r, err := s.charts.ChartEntries(ctx, repository.ChartEntryFilter{From: w.prevFrom, To: w.until, Country: country})
		if err != nil {
			return err
		}
		rows = r
	}
	for _, p := range providers { // one query each: a store chart only comes back when named
		r, err := s.charts.ChartEntries(ctx, repository.ChartEntryFilter{From: w.prevFrom, To: w.until, Country: country, Provider: p})
		if err != nil {
			return err
		}
		rows = append(rows, r...)
	}
	byProvider := map[string][]repository.ChartEntryRow{}
	for _, r := range rows {
		byProvider[r.Provider] = append(byProvider[r.Provider], r)
	}
	for provider, prows := range byProvider {
		if p, ok := digestProvider(provider, prows, w, limit); ok {
			out.Charts = append(out.Charts, p)
		}
	}
	sort.Slice(out.Charts, func(i, j int) bool {
		a, b := out.Charts[i], out.Charts[j]
		if a.points != b.points {
			return a.points > b.points
		}
		return a.Provider < b.Provider
	})
	for _, p := range out.Charts {
		out.Truncated = out.Truncated || p.truncated
	}
	return s.breakoutSection(ctx, out, w, country, providers, limit)
}

// digestProvider summarises one provider's charts (rows: from the previous
// window's start to the window's end). ok is false when nothing charted in
// the window.
func digestProvider(provider string, rows []repository.ChartEntryRow, w digestWindow, limit int) (DigestProvider, bool) {
	since, prevFrom := digestDay(w.since), digestDay(w.prevFrom)
	chartDates := map[digestChartKey][]string{} // sorted below
	seenDate := map[digestChartKey]map[string]bool{}
	accs := map[string]*digestAcc{}
	onChart := map[digestChartKey][]*digestAcc{} // titles seen on each chart
	windowDates, countries := map[string]bool{}, map[string]bool{}
	for _, r := range rows {
		k := digestChartKey{r.Country, r.Provider, r.Category}
		if seenDate[k] == nil {
			seenDate[k] = map[string]bool{}
		}
		if !seenDate[k][r.Date] {
			seenDate[k][r.Date] = true
			chartDates[k] = append(chartDates[k], r.Date)
		}
		key := "id:" + strconv.FormatInt(r.TitleID, 10)
		if r.TmdbID != nil && *r.TmdbID != "" {
			key = factsKind(r.Kind) + ":" + *r.TmdbID
		}
		a := accs[key]
		if a == nil {
			a = &digestAcc{title: DigestTitle{Name: r.Name, Kind: factsKind(r.Kind), TmdbID: r.TmdbID},
				dates: map[string]bool{}, countries: map[string]bool{}, onDates: map[digestChartKey]map[string]bool{}}
			accs[key] = a
		}
		if a.onDates[k] == nil {
			a.onDates[k] = map[string]bool{}
			onChart[k] = append(onChart[k], a)
		}
		a.onDates[k][r.Date] = true
		if r.Date > a.lastDate {
			a.lastDate = r.Date
		}
		if r.Date < since {
			a.prev += Points(r.Rank)
			continue
		}
		windowDates[r.Date] = true
		countries[r.Country] = true
		a.points += Points(r.Rank)
		if a.bestRank == 0 || r.Rank < a.bestRank {
			a.bestRank = r.Rank
		}
		a.dates[r.Date] = true
		a.countries[r.Country] = true
		if a.firstDate == "" || r.Date < a.firstDate {
			a.firstDate = r.Date
		}
	}
	if len(windowDates) == 0 {
		return DigestProvider{}, false
	}
	prevDates := map[string]bool{}
	lastChartDate := ""
	// The end of each chart that has data in the window: its last date in it.
	for k, dates := range chartDates {
		sort.Strings(dates)
		chartDates[k] = dates
		for _, d := range dates {
			if d < since {
				prevDates[d] = true
			}
		}
		end := dates[len(dates)-1]
		if end < since {
			continue // stale chart: says nothing about the window's end
		}
		if end > lastChartDate {
			lastChartDate = end
		}
		for _, a := range onChart[k] {
			on := a.onDates[k]
			if !on[end] {
				continue
			}
			a.inEnd = true
			// Consecutive stored dates of this chart, back from its end.
			n, i := 0, len(dates)-1
			for ; i >= 0 && on[dates[i]]; i-- {
				n++
			}
			atLeast := i < 0 && dates[0] <= prevFrom // ran back to the first date read
			if n > a.streak || (n == a.streak && atLeast) {
				a.streak, a.streakAtLeast = n, atLeast
			}
		}
	}

	nWin, nPrev := float64(len(windowDates)), float64(len(prevDates))
	perDayGain := func(a *digestAcc) float64 {
		if nPrev == 0 {
			return 0
		}
		return float64(a.points)/nWin - float64(a.prev)/nPrev
	}
	var top, fresh, climbers, left, running []*digestAcc
	var total int64
	for _, a := range accs {
		total += a.points
		if a.points > 0 {
			top = append(top, a)
			switch {
			case a.prev == 0 && nPrev > 0:
				fresh = append(fresh, a)
			case a.prev > 0 && perDayGain(a) > 0:
				climbers = append(climbers, a)
			}
		}
		if a.inEnd {
			running = append(running, a)
		} else if a.points > 0 {
			left = append(left, a)
		}
	}
	byPoints := func(list []*digestAcc) {
		sort.Slice(list, func(i, j int) bool {
			if list[i].points != list[j].points {
				return list[i].points > list[j].points
			}
			if list[i].bestRank != list[j].bestRank {
				return list[i].bestRank < list[j].bestRank
			}
			return list[i].title.Name < list[j].title.Name
		})
	}
	byPoints(top)
	byPoints(fresh)
	byPoints(left)
	sort.Slice(climbers, func(i, j int) bool {
		if gi, gj := perDayGain(climbers[i]), perDayGain(climbers[j]); gi != gj {
			return gi > gj
		}
		return climbers[i].title.Name < climbers[j].title.Name
	})
	sort.Slice(running, func(i, j int) bool {
		a, b := running[i], running[j]
		if a.streak != b.streak {
			return a.streak > b.streak
		}
		if a.streakAtLeast != b.streakAtLeast {
			return a.streakAtLeast
		}
		if a.points != b.points {
			return a.points > b.points
		}
		return a.title.Name < b.title.Name
	})

	p := DigestProvider{Provider: provider, Countries: len(countries), ChartDays: len(windowDates), LastChartDate: lastChartDate,
		Counts: DigestProviderCounts{Titles: len(top), New: len(fresh), Climbers: len(climbers), Left: len(left)}, points: total,
		truncated: max(len(top), len(fresh), len(climbers), len(left), len(running)) > limit}
	p.Top = digestEntries(top, limit, func(a *digestAcc, e *DigestChartEntry) {})
	p.New = digestEntries(fresh, limit, func(a *digestAcc, e *DigestChartEntry) { e.FirstDate = a.firstDate })
	p.Climbers = digestEntries(climbers, limit, func(a *digestAcc, e *DigestChartEntry) { e.PreviousPoints = a.prev })
	p.Left = digestEntries(left, limit, func(a *digestAcc, e *DigestChartEntry) { e.LastDate = a.lastDate })
	p.LongestRunning = digestEntries(running, limit, func(a *digestAcc, e *DigestChartEntry) {
		e.Streak, e.StreakAtLeast = a.streak, a.streakAtLeast
	})
	return p, true
}

func digestEntries(list []*digestAcc, limit int, extra func(*digestAcc, *DigestChartEntry)) []DigestChartEntry {
	if len(list) > limit {
		list = list[:limit]
	}
	out := make([]DigestChartEntry, 0, len(list))
	for _, a := range list {
		e := DigestChartEntry{DigestTitle: a.title, Points: a.points, BestRank: a.bestRank, Days: len(a.dates), Countries: len(a.countries)}
		extra(a, &e)
		out = append(out, e)
	}
	return out
}

func (s *DigestService) breakoutSection(ctx context.Context, out *DigestResponse, w digestWindow, country string, providers []string, limit int) error {
	if s.breakouts == nil {
		out.Notes = append(out.Notes, "breakouts: not available on this server")
		return nil
	}
	q := BreakoutQuery{Date: &w.until, Window: min(w.days, breakoutMaxWindow), Limit: breakoutMaxLimit}
	if len(providers) == 1 {
		q.Provider = providers[0]
	}
	b, err := s.breakouts.all(ctx, q)
	if err != nil {
		var v *ValidationError
		if errors.As(err, &v) {
			out.Notes = append(out.Notes, "breakouts: "+v.Message)
			return nil
		}
		return err
	}
	for _, it := range b.Items {
		var codes, provs []string
		relevant := country == ""
		for _, c := range it.Countries {
			if len(providers) > 0 && !slices.Contains(providers, c.Provider) {
				continue
			}
			if !slices.Contains(codes, c.Country) {
				codes = append(codes, c.Country)
			}
			if !slices.Contains(provs, c.Provider) {
				provs = append(provs, c.Provider)
			}
		}
		if len(codes) == 0 {
			continue
		}
		// A country digest keeps the breakouts that chart there.
		if country != "" && (slices.Contains(codes, country) || slices.Contains(it.ChartingCountries, country)) {
			relevant = true
		}
		if !relevant {
			continue
		}
		if len(out.Breakouts) == limit {
			out.Truncated = true
			break
		}
		sort.Strings(provs)
		out.Breakouts = append(out.Breakouts, DigestBreakout{
			DigestTitle:     DigestTitle{Name: it.Name, Kind: factsKind(it.Kind), TmdbID: it.TmdbID},
			RisingCountries: it.RisingCountries, Score: it.Score, Countries: sample(codes), Providers: provs,
		})
	}
	return nil
}

func sample(list []string) []string {
	if len(list) > digestSampleSize {
		return list[:digestSampleSize]
	}
	return list
}

// --- availability ------------------------------------------------------------------

func (s *DigestService) availability(ctx context.Context, out *DigestResponse, w digestWindow, country string, providers []string, limit int) error {
	if s.history == nil {
		out.Notes = append(out.Notes, "availability: not available on this server")
		return nil
	}
	var ids []int64
	for _, p := range providers {
		ids = append(ids, chartProviderTMDB[p]...)
	}
	if len(providers) > 0 && len(ids) == 0 {
		out.Notes = append(out.Notes, "availability: none of the providers has a known TMDB watch provider")
		return nil
	}
	const ts = "2006-01-02 15:04:05"
	a := &DigestAvailability{Added: []DigestOffer{}, Removed: []DigestOffer{}}
	for _, ev := range []string{repository.OfferAdded, repository.OfferRemoved} {
		changes, total, err := s.history.OfferTitleChanges(ctx, repository.OfferTitleChangeFilter{
			Since: w.since.Format(ts), Until: w.availUntil.UTC().Format(ts), Event: ev, Country: country, ProviderIDs: ids, Limit: int64(limit),
		})
		if err != nil {
			return err
		}
		list := make([]DigestOffer, 0, len(changes))
		for _, c := range changes {
			tmdbID := c.TmdbID
			o := DigestOffer{DigestTitle: DigestTitle{Name: c.Title, Kind: c.TmdbKind, TmdbID: &tmdbID, country: country},
				Services: sample(c.ProviderNames), Countries: int(c.CountryCount), CountryCodes: sample(c.Countries),
				Date: firstN(c.FirstObservedAt, 10), ReleaseDate: c.ReleaseDate}
			if country != "" {
				o.CountryCodes = nil
			}
			list = append(list, o)
		}
		if int(total) > len(list) {
			out.Truncated = true
		}
		if ev == repository.OfferAdded {
			a.Added, a.AddedTotal = list, total
		} else {
			a.Removed, a.RemovedTotal = list, total
		}
	}
	out.Availability = a
	return nil
}

func firstN(s string, n int) string {
	if len(s) > n {
		return s[:n]
	}
	return s
}

// --- releases ----------------------------------------------------------------------

func (s *DigestService) storedReleases(ctx context.Context, out *DigestResponse, w digestWindow, country string, providers []string, limit int) error {
	to := w.until.AddDate(0, 0, digestAheadDays)
	r := &DigestReleases{From: digestDay(w.since), To: digestDay(to), Episodes: []DigestEpisode{}, Cinema: []DigestCinemaRelease{}}
	out.Releases = r

	if s.calendar == nil {
		out.Notes = append(out.Notes, "releases.episodes: not available on this server")
	} else {
		cal, err := s.calendar.Calendar(ctx, CalendarQuery{Country: country, From: &w.since, To: &to})
		if err != nil {
			return err
		}
		var ids []int64
		for _, p := range providers {
			ids = append(ids, chartProviderTMDB[p]...)
		}
		var keep []CalendarEntry
		for _, e := range cal.Items {
			if len(ids) > 0 && !slices.ContainsFunc(e.Offers, func(o repository.CalendarOffer) bool { return slices.Contains(ids, o.ProviderID) }) {
				continue
			}
			keep = append(keep, e)
		}
		r.EpisodesTotal = len(keep)
		// Premieres and finales first, then the rest, each by date.
		sort.SliceStable(keep, func(i, j int) bool {
			hi, hj := keep[i].Premiere || keep[i].Finale, keep[j].Premiere || keep[j].Finale
			if hi != hj {
				return hi
			}
			return keep[i].AirDate < keep[j].AirDate
		})
		if len(keep) > limit {
			keep, out.Truncated = keep[:limit], true
		}
		sort.SliceStable(keep, func(i, j int) bool { return keep[i].AirDate < keep[j].AirDate })
		for _, e := range keep {
			tmdbID := e.TmdbID
			ep := DigestEpisode{DigestTitle: DigestTitle{Name: e.Title, Kind: "tv", TmdbID: &tmdbID, country: country},
				AirDate: e.AirDate, Season: e.SeasonNumber, Episodes: len(e.Episodes), Premiere: e.Premiere, Finale: e.Finale}
			for _, o := range e.Offers {
				if !slices.Contains(ep.Services, o.ProviderName) {
					ep.Services = append(ep.Services, o.ProviderName)
				}
			}
			ep.Services = sample(ep.Services)
			r.Episodes = append(r.Episodes, ep)
		}
	}

	if s.releaseDates == nil {
		out.Notes = append(out.Notes, "releases.cinema: not available on this server")
		return nil
	}
	dates, err := s.releaseDates.TheatricalReleaseDates(ctx, country, digestDay(w.since), digestDay(to))
	if err != nil {
		return err
	}
	// Each film's first theatrical release in the range (wide over limited
	// on the same day).
	best := map[string]repository.ReleaseDate{}
	var order []string
	for _, d := range dates {
		if (d.Type != 2 && d.Type != 3) || d.Date < digestDay(w.since) || d.Date > digestDay(to) {
			continue
		}
		cur, ok := best[d.TmdbID]
		if !ok {
			order = append(order, d.TmdbID)
		}
		if !ok || d.Date < cur.Date || (d.Date == cur.Date && d.Type > cur.Type) {
			best[d.TmdbID] = d
		}
	}
	sort.SliceStable(order, func(i, j int) bool {
		a, b := best[order[i]], best[order[j]]
		if a.Date != b.Date {
			return a.Date < b.Date
		}
		return a.Title < b.Title
	})
	r.CinemaTotal = len(order)
	if len(order) > limit {
		order, out.Truncated = order[:limit], true
	}
	for _, id := range order {
		d := best[id]
		tmdbID := d.TmdbID
		release := "wide"
		if d.Type == 2 {
			release = "limited"
		}
		r.Cinema = append(r.Cinema, DigestCinemaRelease{DigestTitle: DigestTitle{Name: d.Title, Kind: "movie", TmdbID: &tmdbID, country: country},
			Date: d.Date, Release: release})
	}
	return nil
}

// liveReleases fetches each service's new titles in the window and its
// upcoming titles in the two weeks after it (after today, for a window in
// the past: JustWatch only lists what is announced now), from JustWatch.
func (s *DigestService) liveReleases(ctx context.Context, country string, services []string, w digestWindow, limit int) ([]DigestServiceReleases, error) {
	ctx, cancel := context.WithTimeout(ctx, digestLiveTimeout)
	defer cancel()
	out := make([]DigestServiceReleases, len(services))
	upFrom := w.until.AddDate(0, 0, 1)
	if today := s.now().UTC().Truncate(24 * time.Hour); today.After(upFrom) {
		upFrom = today
	}
	upTo := upFrom.AddDate(0, 0, digestUpcomingDays-1)
	var mu sync.Mutex
	var failed []string
	g, gctx := errgroup.WithContext(ctx)
	for i, sv := range services {
		g.Go(func() error {
			res := DigestServiceReleases{Service: sv, New: []DigestLiveRelease{}, Upcoming: []DigestLiveRelease{}}
			newR, err := s.releases.GetNew(gctx, ReleasesQuery{CountryCode: country, Service: sv, From: &w.since, To: &w.until})
			if err == nil {
				res.Service = newR.Service.Name
				res.NewTotal = len(newR.Items)
				res.New = liveItems(newR.Items, limit, country)
				var up *ReleasesResponse
				if up, err = s.releases.GetUpcoming(gctx, ReleasesQuery{CountryCode: country, Service: sv, From: &upFrom, To: &upTo}); err == nil {
					res.UpcomingTotal = len(up.Items)
					res.Upcoming = liveItems(up.Items, limit, country)
				}
			}
			if err != nil {
				var v *ValidationError
				msg := "unavailable"
				switch {
				case errors.As(err, &v):
					msg = v.Message
				case errors.Is(err, context.DeadlineExceeded):
					msg = "timed out"
				}
				mu.Lock()
				failed = append(failed, sv+": "+msg)
				mu.Unlock()
			}
			out[i] = res
			return nil
		})
	}
	_ = g.Wait()
	var err error
	if len(failed) > 0 {
		sort.Strings(failed)
		err = errors.New(strings.Join(failed, "; "))
	}
	return out, err
}

func liveItems(items []ReleaseItem, limit int, country string) []DigestLiveRelease {
	// Rated titles first, so the cap keeps the notable ones.
	items = slices.Clone(items)
	sort.SliceStable(items, func(i, j int) bool {
		vi, vj := int64(0), int64(0)
		if items[i].IMDbVotes != nil {
			vi = int64(*items[i].IMDbVotes)
		}
		if items[j].IMDbVotes != nil {
			vj = int64(*items[j].IMDbVotes)
		}
		return vi > vj
	})
	if len(items) > limit {
		items = items[:limit]
	}
	out := make([]DigestLiveRelease, 0, len(items))
	for _, it := range items {
		r := DigestLiveRelease{DigestTitle: DigestTitle{Name: it.Title, Kind: it.Kind, TmdbID: it.TmdbID, Year: it.Year,
			IMDbRating: it.IMDbRating, country: country}, Date: it.Date, Season: it.SeasonNumber}
		if it.Tomatometer != nil {
			t := int64(*it.Tomatometer)
			r.Tomatometer = &t
		}
		out = append(out, r)
	}
	return out
}

// --- facts ---------------------------------------------------------------------------

// titles lists every title in the digest.
func (r *DigestResponse) titles() []*DigestTitle {
	var out []*DigestTitle
	for i := range r.Charts {
		p := &r.Charts[i]
		for _, list := range [][]DigestChartEntry{p.Top, p.New, p.Climbers, p.Left, p.LongestRunning} {
			for j := range list {
				out = append(out, &list[j].DigestTitle)
			}
		}
	}
	for i := range r.Breakouts {
		out = append(out, &r.Breakouts[i].DigestTitle)
	}
	if a := r.Availability; a != nil {
		for i := range a.Added {
			out = append(out, &a.Added[i].DigestTitle)
		}
		for i := range a.Removed {
			out = append(out, &a.Removed[i].DigestTitle)
		}
	}
	if rel := r.Releases; rel != nil {
		for i := range rel.Episodes {
			out = append(out, &rel.Episodes[i].DigestTitle)
		}
		for i := range rel.Cinema {
			out = append(out, &rel.Cinema[i].DigestTitle)
		}
	}
	return out
}

// FactsTargets: every title in the digest, for its year and stored ratings.
func (r *DigestResponse) FactsTargets() []FactsTarget {
	titles := r.titles()
	out := make([]FactsTarget, 0, len(titles))
	for _, t := range titles {
		out = append(out, FactsTarget{Kind: t.Kind, TmdbID: t.TmdbID, Country: t.country, Facts: &t.facts})
	}
	return out
}

// fill adds each title's year and stored IMDb rating and Tomatometer (one
// metadata and one ratings query for the whole digest; live list items
// keep JustWatch's).
func (s *DigestService) fill(ctx context.Context, out *DigestResponse) error {
	if s.facts == nil {
		return nil
	}
	if err := s.facts.FillWith(ctx, out, FactsOptions{Ratings: true}); err != nil {
		return err
	}
	for _, t := range out.titles() {
		if t.Year == nil {
			t.Year = t.facts.Year
		}
		if rt := t.facts.Ratings; rt != nil {
			if rt.IMDb != nil {
				v := rt.IMDb.Rating
				t.IMDbRating = &v
			}
			if rt.RottenTomatoes != nil && rt.RottenTomatoes.CriticsScore != nil {
				t.Tomatometer = rt.RottenTomatoes.CriticsScore
			}
		}
	}
	return nil
}
