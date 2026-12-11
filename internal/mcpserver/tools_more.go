package mcpserver

import (
	"context"
	"encoding/json"
	"slices"

	"github.com/bugsbunny-25/metareel/internal/scraper/flixpatrol"
	"github.com/bugsbunny-25/metareel/internal/service"
)

// --- get_new_and_upcoming ------------------------------------------------------------

type getNewAndUpcomingIn struct {
	View       string `json:"view" jsonschema:"new: titles added to a streaming service, per day; upcoming: titles announced for a service; calendar: upcoming TV episodes of charting shows; in_cinemas: films now playing in cinemas (TMDB)."`
	Country    string `json:"country" jsonschema:"ISO country code."`
	Service    string `json:"service,omitempty" jsonschema:"new / upcoming: the streaming service, as a FlixPatrol slug (netflix, disney, …) or a JustWatch short name from list_services."`
	From       string `json:"from,omitempty" jsonschema:"First day, YYYY-MM-DD (new, upcoming, calendar)."`
	To         string `json:"to,omitempty" jsonschema:"Last day, YYYY-MM-DD (new, upcoming, calendar)."`
	Kind       string `json:"kind,omitempty" jsonschema:"new / upcoming: movie or tv; default both."`
	Language   string `json:"language,omitempty" jsonschema:"new / upcoming: title language (default en)."`
	ProviderID string `json:"provider_id,omitempty" jsonschema:"calendar: only shows on this TMDB watch provider ID (see list_providers)."`
	Limit      int    `json:"limit,omitempty" jsonschema:"Most items (default 100, max 500)."`
}

type getNewAndUpcomingOut struct {
	View      string                     `json:"view"`
	Releases  *service.ReleasesResponse  `json:"releases,omitempty"`
	Calendar  *service.CalendarResponse  `json:"calendar,omitempty"`
	InCinemas *service.TitleListResponse `json:"in_cinemas,omitempty"`
	Truncated bool                       `json:"truncated,omitempty"`
}

func (s *Server) getNewAndUpcoming(ctx context.Context, in getNewAndUpcomingIn) (getNewAndUpcomingOut, error) {
	out := getNewAndUpcomingOut{View: in.View}
	limit, err := limitOr(in.Limit, 100, 500)
	if err != nil {
		return out, err
	}
	from, err := parseDay("from", in.From)
	if err != nil {
		return out, err
	}
	to, err := parseDay("to", in.To)
	if err != nil {
		return out, err
	}
	switch in.View {
	case "new", "upcoming":
		if s.deps.Releases == nil {
			return out, errUnavailable
		}
		if in.Service == "" {
			return out, invalid("service is required for new and upcoming (see list_services)")
		}
		get := s.deps.Releases.GetNew
		if in.View == "upcoming" {
			get = s.deps.Releases.GetUpcoming
		}
		r, err := get(ctx, service.ReleasesQuery{CountryCode: in.Country, Service: in.Service, From: from, To: to, Kind: in.Kind, Language: in.Language})
		if err != nil {
			return out, err
		}
		r.Items, out.Truncated = capList(r.Items, limit)
		out.Truncated = out.Truncated || r.Truncated
		out.Releases = r
	case "calendar":
		c, err := s.deps.Calendar.Calendar(ctx, service.CalendarQuery{Country: in.Country, From: from, To: to, ProviderID: in.ProviderID})
		if err != nil {
			return out, err
		}
		c.Items, out.Truncated = capList(c.Items, limit)
		out.Calendar = c
	case "in_cinemas":
		if s.deps.Lists == nil {
			return out, errUnavailable
		}
		l, err := s.deps.Lists.InCinemas(ctx, in.Country)
		if err != nil {
			return out, err
		}
		l.Items, out.Truncated = capList(l.Items, limit)
		out.InCinemas = l
	default:
		return out, invalid("invalid view %q, expected new, upcoming, calendar or in_cinemas", in.View)
	}
	return out, nil
}

// --- get_availability_changes --------------------------------------------------------

type getAvailabilityChangesIn struct {
	Since        string `json:"since,omitempty" jsonschema:"RFC 3339 time or YYYY-MM-DD; default 7 days ago."`
	Country      string `json:"country,omitempty" jsonschema:"ISO country code; default every country."`
	Event        string `json:"event,omitempty" jsonschema:"added or removed; default both."`
	Monetization string `json:"monetization,omitempty" jsonschema:"flatrate (subscription), free, ads, rent or buy; default all."`
	ProviderID   string `json:"provider_id,omitempty" jsonschema:"Only this TMDB watch provider ID (see list_providers)."`
	Limit        int    `json:"limit,omitempty" jsonschema:"Most events (default 200, max 1000)."`
}

func (s *Server) getAvailabilityChanges(ctx context.Context, in getAvailabilityChangesIn) (*service.AvailabilityChangesResponse, error) {
	since, err := parseSince(in.Since)
	if err != nil {
		return nil, err
	}
	limit, err := limitOr(in.Limit, 200, 1000)
	if err != nil {
		return nil, err
	}
	return s.deps.History.AvailabilityChanges(ctx, service.AvailabilityChangesQuery{Since: since, Country: in.Country, Event: in.Event,
		Monetization: in.Monetization, ProviderID: in.ProviderID, Limit: limit})
}

// --- discover ------------------------------------------------------------------------

type discoverIn struct {
	Mode         string  `json:"mode" jsonschema:"hidden_gems: highly rated titles streamable in the country that never made its Top 10; elsewhere: titles charting in other countries but not streamable here; rotation: which services to subscribe to next, from what is charting and coming."`
	Country      string  `json:"country" jsonschema:"ISO country code."`
	Kind         string  `json:"kind,omitempty" jsonschema:"hidden_gems / elsewhere: movie or tv; default both."`
	ProviderID   int64   `json:"provider_id,omitempty" jsonschema:"hidden_gems: only titles on this TMDB watch provider ID."`
	MinRating    float64 `json:"min_rating,omitempty" jsonschema:"hidden_gems: least IMDb rating (1-10, default 7.5)."`
	MinVotes     int64   `json:"min_votes,omitempty" jsonschema:"hidden_gems: least IMDb votes (default 5000)."`
	Days         int     `json:"days,omitempty" jsonschema:"Window in days (hidden_gems 7-180, default 90; elsewhere 1-30, default 7; rotation 7-90, default 30)."`
	Limit        int     `json:"limit,omitempty" jsonschema:"hidden_gems / elsewhere: most titles (default 50, max 200)."`
	Subscribed   []int64 `json:"subscribed,omitempty" jsonschema:"rotation: TMDB provider IDs the viewer already pays for (at most 20)."`
	Slots        int     `json:"slots,omitempty" jsonschema:"rotation: how many services to pay for (1-10, default 2)."`
	MinTitles    int     `json:"min_titles,omitempty" jsonschema:"rotation: least titles for a service to be suggested (default 10)."`
	IncludeOther bool    `json:"include_other,omitempty" jsonschema:"rotation: also rank providers outside the main streaming services."`
}

type discoverOut struct {
	Mode       string                      `json:"mode"`
	HiddenGems *service.HiddenGemsResponse `json:"hidden_gems,omitempty"`
	Elsewhere  *service.ElsewhereResponse  `json:"elsewhere,omitempty"`
	Rotation   *service.RotationResponse   `json:"rotation,omitempty"`
}

func (s *Server) discover(ctx context.Context, in discoverIn) (discoverOut, error) {
	out := discoverOut{Mode: in.Mode}
	var err error
	switch in.Mode {
	case "hidden_gems":
		out.HiddenGems, err = s.deps.Discover.HiddenGems(ctx, service.HiddenGemsQuery{Country: in.Country, Kind: in.Kind, ProviderID: in.ProviderID,
			MinRating: in.MinRating, MinVotes: in.MinVotes, Days: in.Days, Limit: in.Limit})
	case "elsewhere":
		out.Elsewhere, err = s.deps.Discover.Elsewhere(ctx, service.ElsewhereQuery{Country: in.Country, Kind: in.Kind, Days: in.Days, Limit: in.Limit})
	case "rotation":
		out.Rotation, err = s.deps.Discover.Rotation(ctx, service.RotationQuery{Country: in.Country, Days: in.Days, Subscribed: in.Subscribed,
			Slots: in.Slots, MinTitles: in.MinTitles, IncludeOther: in.IncludeOther})
	default:
		err = invalid("invalid mode %q, expected hidden_gems, elsewhere or rotation", in.Mode)
	}
	return out, err
}

// --- get_analytics -------------------------------------------------------------------

// analyticsReports are get_analytics' reports, by name.
var analyticsReports = []any{"decay", "country_similarity", "release_lag", "ratings_vs_popularity", "genres", "origins",
	"release_patterns", "spread_lag", "people", "netflix_calibration", "release_windows"}

type getAnalyticsIn struct {
	Report   string `json:"report" jsonschema:"decay: how fast titles fall off the charts; country_similarity: how alike countries' charts are; release_lag: days from release to charting; ratings_vs_popularity: ratings against chart points; genres: genre share of chart points; origins: originals vs licensed over time; release_patterns: weekly vs binge drops and how they chart; spread_lag: how a title spreads across countries; people: actors / directors with the most chart points; netflix_calibration: FlixPatrol ranks against Netflix's official numbers; release_windows: theatrical-to-digital windows of recent films."`
	From     string `json:"from,omitempty" jsonschema:"First day, YYYY-MM-DD (default depends on the report, usually the last 30-90 days)."`
	To       string `json:"to,omitempty" jsonschema:"Last day, YYYY-MM-DD (default the latest chart)."`
	Country  string `json:"country,omitempty" jsonschema:"ISO country code filter."`
	Provider string `json:"provider,omitempty" jsonschema:"FlixPatrol provider slug filter."`
	Category string `json:"category,omitempty" jsonschema:"movies or tv_shows filter."`
	Kind     string `json:"kind,omitempty" jsonschema:"movie or tv_show filter."`
	Interval string `json:"interval,omitempty" jsonschema:"origins: week or month."`
	Window   string `json:"window,omitempty" jsonschema:"release_patterns / spread_lag: days after a premiere or debut to compare."`
	Role     string `json:"role,omitempty" jsonschema:"people: actor, director, writer, …"`
	Limit    int    `json:"limit,omitempty" jsonschema:"Most items in every list of the report (default 100, max 500); people and release_windows also pass it to the report."`
}

type getAnalyticsOut struct {
	Report string `json:"report"`
	// Result: the report, shaped as the matching /api/v1/analytics endpoint
	// returns it, with every list cut to limit.
	Result any `json:"result"`
	// Truncated lists the JSON paths of the lists that were cut.
	Truncated []string `json:"truncated,omitempty"`
}

// capLists cuts every array in a decoded JSON value to n items, recording
// the paths it cut.
func capLists(v any, n int, path string, cut *[]string) any {
	switch x := v.(type) {
	case map[string]any:
		for k, e := range x {
			x[k] = capLists(e, n, path+"."+k, cut)
		}
	case []any:
		if len(x) > n {
			x = x[:n]
			*cut = append(*cut, path)
		}
		for i, e := range x {
			x[i] = capLists(e, n, path+"[]", cut)
		}
		return x
	}
	return v
}

func (s *Server) getAnalytics(ctx context.Context, in getAnalyticsIn) (getAnalyticsOut, error) {
	out := getAnalyticsOut{Report: in.Report}
	from, err := parseDay("from", in.From)
	if err != nil {
		return out, err
	}
	to, err := parseDay("to", in.To)
	if err != nil {
		return out, err
	}
	listCap, err := limitOr(in.Limit, 100, 500)
	if err != nil {
		return out, err
	}
	a := s.deps.Analytics
	q := service.AnalyticsQuery{From: from, To: to, Country: in.Country, Provider: in.Provider, Category: in.Category,
		Kind: in.Kind, Interval: in.Interval, Window: in.Window, Role: in.Role, Limit: in.Limit}
	var res any
	switch in.Report {
	case "decay":
		res, err = a.Decay(ctx, q)
	case "country_similarity":
		res, err = a.CountrySimilarity(ctx, q)
	case "release_lag":
		res, err = a.ReleaseLag(ctx, q)
	case "ratings_vs_popularity":
		res, err = a.RatingsVsPopularity(ctx, q)
	case "genres":
		res, err = a.Genres(ctx, q)
	case "origins":
		res, err = a.Origins(ctx, q)
	case "release_patterns":
		res, err = a.ReleasePatterns(ctx, q)
	case "spread_lag":
		res, err = a.SpreadLag(ctx, q)
	case "people":
		res, err = a.People(ctx, q)
	case "netflix_calibration":
		res, err = a.NetflixCalibration(ctx, q)
	case "release_windows":
		res, err = s.deps.ReleaseWindows.Windows(ctx, service.ReleaseWindowsQuery{From: from, To: to, Country: in.Country, Limit: in.Limit})
	default:
		return out, invalid("invalid report %q", in.Report)
	}
	if err != nil {
		return out, err
	}
	// Reports are different shapes: cap their lists generically, on the JSON.
	raw, err := json.Marshal(res)
	if err != nil {
		return out, err
	}
	var generic any
	if err := json.Unmarshal(raw, &generic); err != nil {
		return out, err
	}
	out.Result = capLists(generic, listCap, "$", &out.Truncated)
	slices.Sort(out.Truncated)
	return out, nil
}

// --- list_countries / list_providers / list_services -----------------------------------

type listCountriesIn struct{}

type listCountriesOut struct {
	Countries []flixpatrol.Country `json:"countries"`
}

func (s *Server) listCountries(context.Context, listCountriesIn) (listCountriesOut, error) {
	return listCountriesOut{Countries: s.deps.Charts.Countries()}, nil
}

type listProvidersIn struct {
	Charts   bool   `json:"charts,omitempty" jsonschema:"Also list the stored charts (country, provider, category) with their latest date."`
	Country  string `json:"country,omitempty" jsonschema:"charts: only this ISO country code."`
	Provider string `json:"provider,omitempty" jsonschema:"charts: only this provider slug."`
}

type listProvidersOut struct {
	Providers []service.ProviderInfo        `json:"providers"`
	Charts    *service.ChartCatalogResponse `json:"charts,omitempty"`
}

func (s *Server) listProviders(ctx context.Context, in listProvidersIn) (listProvidersOut, error) {
	p, err := s.deps.Charts.Providers(ctx)
	if err != nil {
		return listProvidersOut{}, err
	}
	out := listProvidersOut{Providers: p}
	if in.Charts {
		if out.Charts, err = s.deps.Charts.Catalog(ctx, in.Country, in.Provider); err != nil {
			return out, err
		}
	}
	return out, nil
}

type listServicesIn struct {
	Country string `json:"country" jsonschema:"ISO country code."`
}

func (s *Server) listServices(ctx context.Context, in listServicesIn) (*service.ServicesResponse, error) {
	if s.deps.Releases == nil {
		return nil, errUnavailable
	}
	return s.deps.Releases.ListServices(ctx, in.Country)
}
