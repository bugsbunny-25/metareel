package mcpserver

import (
	"context"
	"errors"
	"slices"
	"strings"
	"time"

	"github.com/bugsbunny-25/metareel/internal/repository"
	"github.com/bugsbunny-25/metareel/internal/service"
)

// chartFacts are the inputs every chart tool shares.
type chartFacts struct {
	IncludeRatings bool   `json:"include_ratings,omitempty" jsonschema:"Add stored IMDb / Rotten Tomatoes ratings to each row."`
	Language       string `json:"language,omitempty" jsonschema:"Title names and overviews in this language (e.g. de, pt-BR); default English."`
}

func (f chartFacts) options() (service.FactsOptions, error) {
	return factsOptions(f.IncludeRatings, f.Language)
}

// categories expands a category input ("" = both) into chart categories.
func categories(raw string) ([]string, error) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "", "both", "all":
		return []string{"movies", "tv_shows"}, nil
	case "movies", "movie":
		return []string{"movies"}, nil
	case "tv_shows", "tv-shows", "tv":
		return []string{"tv_shows"}, nil
	}
	return nil, invalid("invalid category %q, expected movies or tv_shows", raw)
}

// netflixCategory maps a chart category onto the prefix of Netflix's own
// list names ("Films (English)", "TV (Non-English)", or "Films" / "TV" in a
// country's list); "" keeps every list.
func netflixCategory(raw string) (string, error) {
	cats, err := categories(raw)
	switch {
	case err != nil:
		return "", err
	case len(cats) > 1:
		return "", nil
	case cats[0] == "movies":
		return "Films", nil
	}
	return "TV", nil
}

// --- get_top10 -------------------------------------------------------------------------

type getTop10In struct {
	Source   string `json:"source,omitempty" jsonschema:"flixpatrol (default): the daily Top 10 per country and service; netflix_official: Netflix's own weekly Top 10 (global, or a country); netflix_most_popular: Netflix's all-time most popular list."`
	Country  string `json:"country,omitempty" jsonschema:"ISO country code. For flixpatrol, leave empty (or global) with a provider to rank the provider's titles across every country by chart points. For netflix_official, empty means global."`
	Provider string `json:"provider,omitempty" jsonschema:"FlixPatrol provider slug (netflix, amazon-prime, disney, hbo-max, apple-tv, …; see list_providers). Empty: every provider in the country."`
	Category string `json:"category,omitempty" jsonschema:"movies or tv_shows; default both. For the Netflix sources, movies means every Films list and tv_shows every TV list."`
	Date     string `json:"date,omitempty" jsonschema:"Chart date YYYY-MM-DD (flixpatrol); default the latest chart."`
	Week     string `json:"week,omitempty" jsonschema:"Week YYYY-MM-DD (netflix_official, the week's Sunday); default the latest."`
	Limit    int    `json:"limit,omitempty" jsonschema:"Most rows per chart (default 50, max 300). One provider's chart has 10 rows; a country's all-provider list has 10 per provider."`
	chartFacts
}

type getTop10Out struct {
	Source string `json:"source"`
	// Charts (flixpatrol, a country): one per category.
	Charts []*service.Top10Response `json:"charts,omitempty"`
	// Global (flixpatrol, no country): the provider's titles across countries, by points.
	Global *service.LeaderboardResponse `json:"global,omitempty"`
	// NetflixWeek (netflix_official) and NetflixMostPopular (netflix_most_popular).
	NetflixWeek        *service.NetflixWeekResponse    `json:"netflix_week,omitempty"`
	NetflixMostPopular *service.NetflixPopularResponse `json:"netflix_most_popular,omitempty"`
	Truncated          bool                            `json:"truncated,omitempty"`
}

func (s *Server) getTop10(ctx context.Context, in getTop10In) (getTop10Out, error) {
	limit, err := limitOr(in.Limit, 50, 300)
	if err != nil {
		return getTop10Out{}, err
	}
	opts, err := in.options()
	if err != nil {
		return getTop10Out{}, err
	}
	source := strings.ToLower(strings.TrimSpace(in.Source))
	if source == "" {
		source = "flixpatrol"
	}
	out := getTop10Out{Source: source}
	switch source {
	case "netflix_official":
		prefix, err := netflixCategory(in.Category)
		if err != nil {
			return out, err
		}
		w, err := s.deps.Analytics.NetflixWeek(ctx, in.Country, in.Week, "")
		if err != nil {
			return out, err
		}
		w.Items = slices.DeleteFunc(w.Items, func(it service.NetflixWeekItem) bool { return !strings.HasPrefix(it.Category, prefix) })
		if err := s.fill(ctx, w, opts); err != nil {
			return out, err
		}
		w.Items, out.Truncated = capList(w.Items, limit)
		out.NetflixWeek = w
		return out, nil
	case "netflix_most_popular":
		prefix, err := netflixCategory(in.Category)
		if err != nil {
			return out, err
		}
		p, err := s.deps.Analytics.NetflixMostPopular(ctx, "")
		if err != nil {
			return out, err
		}
		p.Items = slices.DeleteFunc(p.Items, func(it repository.NetflixPopularRow) bool { return !strings.HasPrefix(it.Category, prefix) })
		p.Items, out.Truncated = capList(p.Items, limit)
		out.NetflixMostPopular = p
		return out, nil
	case "flixpatrol":
	default:
		return out, invalid("invalid source %q, expected flixpatrol, netflix_official or netflix_most_popular", in.Source)
	}
	date, err := parseDay("date", in.Date)
	if err != nil {
		return out, err
	}
	if c := strings.ToLower(strings.TrimSpace(in.Country)); c == "" || c == "global" {
		if in.Provider == "" {
			return out, invalid("give a country, or a provider to rank its titles across every country")
		}
		category := in.Category
		if category == "both" {
			category = ""
		}
		g, err := s.deps.Charts.Leaderboard(ctx, service.LeaderboardQuery{Period: "day", Date: date, Provider: in.Provider, Category: category, Limit: min(limit, 200)})
		if err != nil {
			return out, err
		}
		if err := s.fill(ctx, g, opts); err != nil {
			return out, err
		}
		out.Global = g
		return out, nil
	}
	cats, err := categories(in.Category)
	if err != nil {
		return out, err
	}
	q := service.Top10Query{CountryCode: in.Country, Provider: in.Provider}
	if date != nil {
		q.Date = *date
	}
	var firstErr error
	for _, cat := range cats {
		var get func(context.Context, service.Top10Query) (*service.Top10Response, error)
		switch {
		case cat == "movies" && in.Provider != "":
			get = s.deps.Top10.GetMoviesByProvider
		case cat == "movies":
			get = s.deps.Top10.GetMoviesAllProviders
		case in.Provider != "":
			get = s.deps.Top10.GetTVShowsByProvider
		default:
			get = s.deps.Top10.GetTVShowsAllProviders
		}
		chart, err := get(ctx, q)
		if errors.Is(err, service.ErrTop10NotFound) && len(cats) > 1 {
			// Like GET /top10/{country}: one category missing is fine.
			firstErr = err
			continue
		}
		if err != nil {
			return out, err
		}
		if err := s.fill(ctx, chart, opts); err != nil {
			return out, err
		}
		var t bool
		chart.Items, t = capList(chart.Items, limit)
		out.Truncated = out.Truncated || t
		out.Charts = append(out.Charts, chart)
	}
	if len(out.Charts) == 0 && firstErr != nil {
		return out, firstErr
	}
	return out, nil
}

// --- get_chart_movement ----------------------------------------------------------------

type getChartMovementIn struct {
	View         string `json:"view" jsonschema:"movers: climbers, fallers, debuts, re-entries and exits on one chart (needs country and provider); breakouts: titles rising in several countries at once; changes: charts stored or re-scraped since a time (a change feed for polling); trending: what is trending on TMDB today."`
	Country      string `json:"country,omitempty" jsonschema:"ISO country code (movers)."`
	Provider     string `json:"provider,omitempty" jsonschema:"FlixPatrol provider slug (movers; optional filter for breakouts)."`
	Category     string `json:"category,omitempty" jsonschema:"movies or tv_shows; default both (movers, breakouts)."`
	Kind         string `json:"kind,omitempty" jsonschema:"breakouts: movie or tv_show; trending: all, movie or tv."`
	Date         string `json:"date,omitempty" jsonschema:"Chart date YYYY-MM-DD (movers, breakouts); default the latest."`
	Since        string `json:"since,omitempty" jsonschema:"changes: RFC 3339 time or YYYY-MM-DD; default 24 hours ago. Pass the previous result's next to continue."`
	Window       int    `json:"window,omitempty" jsonschema:"breakouts: days to compare over (1-14, default 3)."`
	MinCountries int    `json:"min_countries,omitempty" jsonschema:"breakouts: least countries a title must rise in (default 2)."`
	MinClimb     int    `json:"min_climb,omitempty" jsonschema:"breakouts: least places climbed per country (1-9, default 3)."`
	Limit        int    `json:"limit,omitempty" jsonschema:"Most items (breakouts default 50 max 200; changes default 200 max 1000; trending default 20 max 20)."`
	chartFacts
}

type getChartMovementOut struct {
	View      string                        `json:"view"`
	Movers    *service.MoversResponse       `json:"movers,omitempty"`
	Breakouts *service.BreakoutsResponse    `json:"breakouts,omitempty"`
	Changes   *service.ChartChangesResponse `json:"changes,omitempty"`
	Trending  *service.TitleListResponse    `json:"trending,omitempty"`
	Truncated bool                          `json:"truncated,omitempty"`
}

func (s *Server) getChartMovement(ctx context.Context, in getChartMovementIn) (getChartMovementOut, error) {
	out := getChartMovementOut{View: in.View}
	opts, err := in.options()
	if err != nil {
		return out, err
	}
	date, err := parseDay("date", in.Date)
	if err != nil {
		return out, err
	}
	category := in.Category
	if category == "both" {
		category = ""
	}
	switch in.View {
	case "movers":
		m, err := s.deps.Charts.Movers(ctx, service.MoversQuery{Country: in.Country, Provider: in.Provider, Category: category, Date: date})
		if err != nil {
			return out, err
		}
		if err := s.fill(ctx, m, opts); err != nil {
			return out, err
		}
		out.Movers = m
	case "breakouts":
		b, err := s.deps.Breakouts.Breakouts(ctx, service.BreakoutQuery{Date: date, Window: in.Window, MinCountries: in.MinCountries,
			MinClimb: in.MinClimb, Category: category, Provider: in.Provider, Kind: in.Kind, Limit: in.Limit})
		if err != nil {
			return out, err
		}
		if err := s.fill(ctx, b, opts); err != nil {
			return out, err
		}
		out.Breakouts = b
	case "changes":
		since, err := parseSince(in.Since)
		if err != nil {
			return out, err
		}
		limit, err := limitOr(in.Limit, 200, 1000)
		if err != nil {
			return out, err
		}
		var from time.Time // zero: the service's default window
		if since != nil {
			from = *since
		}
		c, err := s.deps.Charts.Changes(ctx, from, int64(limit))
		if err != nil {
			return out, err
		}
		out.Changes = c
	case "trending":
		if s.deps.Lists == nil {
			return out, errUnavailable
		}
		limit, err := limitOr(in.Limit, 20, 20)
		if err != nil {
			return out, err
		}
		t, err := s.deps.Lists.Trending(ctx, in.Kind)
		if err != nil {
			return out, err
		}
		t.Items, out.Truncated = capList(t.Items, limit)
		out.Trending = t
	default:
		return out, invalid("invalid view %q, expected movers, breakouts, changes or trending", in.View)
	}
	return out, nil
}

// --- get_leaderboard ------------------------------------------------------------------

type getLeaderboardIn struct {
	Period   string `json:"period,omitempty" jsonschema:"day, week (default), month, or custom (with from and to)."`
	Date     string `json:"date,omitempty" jsonschema:"End of the period, YYYY-MM-DD; default the current chart date."`
	From     string `json:"from,omitempty" jsonschema:"Custom period start, YYYY-MM-DD."`
	To       string `json:"to,omitempty" jsonschema:"Custom period end, YYYY-MM-DD."`
	Country  string `json:"country,omitempty" jsonschema:"ISO country code; default every country."`
	Provider string `json:"provider,omitempty" jsonschema:"FlixPatrol provider slug; default every provider."`
	Category string `json:"category,omitempty" jsonschema:"movies or tv_shows; default both."`
	Kind     string `json:"kind,omitempty" jsonschema:"movie or tv_show (the title's TMDB kind); default both."`
	Sort     string `json:"sort,omitempty" jsonschema:"points (default) or days_at_number_1."`
	Limit    int    `json:"limit,omitempty" jsonschema:"Most titles (default 50, max 200)."`
	chartFacts
}

func (s *Server) getLeaderboard(ctx context.Context, in getLeaderboardIn) (*service.LeaderboardResponse, error) {
	date, err := parseDay("date", in.Date)
	if err != nil {
		return nil, err
	}
	from, err := parseDay("from", in.From)
	if err != nil {
		return nil, err
	}
	to, err := parseDay("to", in.To)
	if err != nil {
		return nil, err
	}
	limit, err := limitOr(in.Limit, 50, 200)
	if err != nil {
		return nil, err
	}
	opts, err := in.options()
	if err != nil {
		return nil, err
	}
	period := in.Period
	if period == "" {
		period = "week"
	}
	category := in.Category
	if category == "both" {
		category = ""
	}
	out, err := s.deps.Charts.Leaderboard(ctx, service.LeaderboardQuery{Period: period, Date: date, From: from, To: to,
		Country: in.Country, Provider: in.Provider, Category: category, Kind: in.Kind, Sort: in.Sort, Limit: limit})
	if err != nil {
		return nil, err
	}
	return out, s.fill(ctx, out, opts)
}

// --- get_chart_history ---------------------------------------------------------------

type getChartHistoryIn struct {
	Country   string `json:"country" jsonschema:"ISO country code."`
	Provider  string `json:"provider" jsonschema:"FlixPatrol provider slug."`
	Category  string `json:"category" jsonschema:"movies or tv_shows."`
	From      string `json:"from,omitempty" jsonschema:"First day, YYYY-MM-DD (default 7 days before to; at most 92 days)."`
	To        string `json:"to,omitempty" jsonschema:"Last day, YYYY-MM-DD (default the latest chart)."`
	DatesOnly bool   `json:"dates_only,omitempty" jsonschema:"Only list the dates this chart has stored (newest first), to see what history exists."`
	Limit     int    `json:"limit,omitempty" jsonschema:"dates_only: most dates (default 90, max 366)."`
	chartFacts
}

type getChartHistoryOut struct {
	History *service.ChartHistoryResponse `json:"history,omitempty"`
	Dates   *service.ChartDatesResponse   `json:"dates,omitempty"`
}

func (s *Server) getChartHistory(ctx context.Context, in getChartHistoryIn) (getChartHistoryOut, error) {
	if in.DatesOnly {
		limit, err := limitOr(in.Limit, 90, 366)
		if err != nil {
			return getChartHistoryOut{}, err
		}
		d, err := s.deps.Charts.Dates(ctx, in.Country, in.Provider, in.Category, int64(limit))
		return getChartHistoryOut{Dates: d}, err
	}
	from, err := parseDay("from", in.From)
	if err != nil {
		return getChartHistoryOut{}, err
	}
	to, err := parseDay("to", in.To)
	if err != nil {
		return getChartHistoryOut{}, err
	}
	opts, err := in.options()
	if err != nil {
		return getChartHistoryOut{}, err
	}
	h, err := s.deps.Charts.History(ctx, service.HistoryQuery{Country: in.Country, Provider: in.Provider, Category: in.Category, From: from, To: to})
	if err != nil {
		return getChartHistoryOut{}, err
	}
	if err := s.fill(ctx, h, opts); err != nil {
		return getChartHistoryOut{}, err
	}
	return getChartHistoryOut{History: h}, nil
}
