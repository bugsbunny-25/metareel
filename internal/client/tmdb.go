package client

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"github.com/go-resty/resty/v2"
)

// TMDBClient is a small wrapper around the TMDB API, used to map scraped titles
// to TMDB + IMDb IDs.
type TMDBClient struct {
	http   *resty.Client
	apiKey string
}

func NewTMDB(httpClient *resty.Client, apiKey string) *TMDBClient {
	return &TMDBClient{http: httpClient, apiKey: strings.TrimSpace(apiKey)}
}

func (c *TMDBClient) Enabled() bool { return c != nil && c.apiKey != "" }

type tmdbSearchResp struct {
	Results []struct {
		ID            int    `json:"id"`
		Title         string `json:"title"`          // movies
		OriginalTitle string `json:"original_title"` // movies
		ReleaseDate   string `json:"release_date"`   // movies, YYYY-MM-DD
		Name          string `json:"name"`           // tv
		OriginalName  string `json:"original_name"`  // tv
		FirstAirDate  string `json:"first_air_date"` // tv, YYYY-MM-DD
		PosterPath    string `json:"poster_path"`
	} `json:"results"`
}

// TMDBSearchResult is a single movie or TV search hit.
type TMDBSearchResult struct {
	ID            int
	Title         string
	OriginalTitle string
	Year          int    // 0 if TMDB has no release / first-air date
	ReleaseDate   string // YYYY-MM-DD release / first-air date, "" if none
	PosterPath    string // TMDB poster path, "" if none
}

// SearchMovie returns TMDB movie search results for query, most relevant first.
func (c *TMDBClient) SearchMovie(ctx context.Context, query string) ([]TMDBSearchResult, error) {
	return c.search(ctx, "movie", query, 0)
}

// SearchMovieYear returns TMDB movie search results for query among movies
// released (in any country) in year, most relevant first.
func (c *TMDBClient) SearchMovieYear(ctx context.Context, query string, year int) ([]TMDBSearchResult, error) {
	return c.search(ctx, "movie", query, year)
}

// SearchTV returns TMDB TV search results for query, most relevant first.
func (c *TMDBClient) SearchTV(ctx context.Context, query string) ([]TMDBSearchResult, error) {
	return c.search(ctx, "tv", query, 0)
}

func (c *TMDBClient) search(ctx context.Context, kind string, query string, year int) ([]TMDBSearchResult, error) {
	if !c.Enabled() {
		return nil, nil
	}
	params := map[string]string{
		"api_key": c.apiKey,
		"query":   query,
	}
	if year > 0 {
		params["year"] = strconv.Itoa(year)
	}
	var out tmdbSearchResp
	resp, err := c.http.R().
		SetContext(ctx).
		SetQueryParams(params).
		SetResult(&out).
		Get("https://api.themoviedb.org/3/search/" + kind)
	if err != nil {
		return nil, fmt.Errorf("tmdb search %s: %w", kind, redactErr(err))
	}
	if resp.IsError() {
		return nil, fmt.Errorf("tmdb search %s status %d", kind, resp.StatusCode())
	}

	results := make([]TMDBSearchResult, 0, len(out.Results))
	for _, r := range out.Results {
		res := TMDBSearchResult{ID: r.ID, Title: r.Title, OriginalTitle: r.OriginalTitle, Year: yearFromDate(r.ReleaseDate), ReleaseDate: r.ReleaseDate, PosterPath: r.PosterPath}
		if kind == "tv" {
			res.Title, res.OriginalTitle, res.Year, res.ReleaseDate = r.Name, r.OriginalName, yearFromDate(r.FirstAirDate), r.FirstAirDate
		}
		if len(res.ReleaseDate) != 10 {
			res.ReleaseDate = ""
		}
		results = append(results, res)
	}
	return results, nil
}

func yearFromDate(date string) int {
	if len(date) < 4 {
		return 0
	}
	y, err := strconv.Atoi(date[:4])
	if err != nil {
		return 0
	}
	return y
}

type tmdbExternalIDs struct {
	IMDbID     string `json:"imdb_id"`
	WikidataID string `json:"wikidata_id"`
}

func (c *TMDBClient) MovieExternalIDs(ctx context.Context, tmdbID int) (string, string, error) {
	if !c.Enabled() || tmdbID == 0 {
		return "", "", nil
	}
	var out tmdbExternalIDs
	resp, err := c.http.R().
		SetContext(ctx).
		SetQueryParams(map[string]string{"api_key": c.apiKey}).
		SetResult(&out).
		Get(fmt.Sprintf("https://api.themoviedb.org/3/movie/%d/external_ids", tmdbID))
	if err != nil {
		return "", "", fmt.Errorf("tmdb movie external ids: %w", redactErr(err))
	}
	if resp.IsError() {
		return "", "", fmt.Errorf("tmdb movie external ids status %d", resp.StatusCode())
	}
	return strings.TrimSpace(out.IMDbID), strings.TrimSpace(out.WikidataID), nil
}

func (c *TMDBClient) TVExternalIDs(ctx context.Context, tmdbID int) (string, string, error) {
	if !c.Enabled() || tmdbID == 0 {
		return "", "", nil
	}
	var out tmdbExternalIDs
	resp, err := c.http.R().
		SetContext(ctx).
		SetQueryParams(map[string]string{"api_key": c.apiKey}).
		SetResult(&out).
		Get(fmt.Sprintf("https://api.themoviedb.org/3/tv/%d/external_ids", tmdbID))
	if err != nil {
		return "", "", fmt.Errorf("tmdb tv external ids: %w", redactErr(err))
	}
	if resp.IsError() {
		return "", "", fmt.Errorf("tmdb tv external ids status %d", resp.StatusCode())
	}
	return strings.TrimSpace(out.IMDbID), strings.TrimSpace(out.WikidataID), nil
}

// Details returns the title and release / first-air year of a TMDB movie or
// TV show; kind is "movie" or "tv".
func (c *TMDBClient) Details(ctx context.Context, kind string, tmdbID string) (string, int, error) {
	if !c.Enabled() {
		return "", 0, nil
	}
	if kind != "movie" && kind != "tv" {
		return "", 0, fmt.Errorf("invalid tmdb kind %q", kind)
	}
	var out struct {
		Title        string `json:"title"`
		Name         string `json:"name"`
		ReleaseDate  string `json:"release_date"`
		FirstAirDate string `json:"first_air_date"`
	}
	resp, err := c.http.R().
		SetContext(ctx).
		SetQueryParams(map[string]string{"api_key": c.apiKey}).
		SetResult(&out).
		Get(fmt.Sprintf("https://api.themoviedb.org/3/%s/%s", kind, tmdbID))
	if err != nil {
		return "", 0, fmt.Errorf("tmdb %s details: %w", kind, redactErr(err))
	}
	if resp.StatusCode() == 404 {
		return "", 0, nil
	}
	if resp.IsError() {
		return "", 0, fmt.Errorf("tmdb %s details status %d", kind, resp.StatusCode())
	}
	if kind == "tv" {
		return out.Name, yearFromDate(out.FirstAirDate), nil
	}
	return out.Title, yearFromDate(out.ReleaseDate), nil
}

// TMDBTitleDetails is the display metadata tracking caches for a title that
// never appeared on a chart, so a diary page needs no TMDB call per row.
type TMDBTitleDetails struct {
	Title            string
	OriginalTitle    string
	ReleaseDate      string // YYYY-MM-DD release / first-air date, "" if none
	Year             int
	PosterPath       string
	BackdropPath     string
	Runtime          int // minutes; TV: the first of episode_run_time
	NumberOfSeasons  int
	NumberOfEpisodes int
	// Seasons is TMDB's season list for a show, season 0 (specials)
	// included. number_of_seasons leaves season 0 out, so tracking uses this
	// to know which seasons to fetch.
	Seasons []TMDBSeason
	// Genres are names; OriginCountries are ISO 3166-1 codes (a movie
	// without origin_country falls back to its production countries, as in
	// TMDBFullDetails); OriginalLanguage is ISO 639-1. Personal stats use
	// them for titles that never charted.
	Genres           []string
	OriginCountries  []string
	OriginalLanguage string
	ImdbID           string // tt1234567, "" when TMDB has none
	// Credits are the title's cast and crew, fetched in the same request
	// (append_to_response=credits, or aggregate_credits for TV) so personal
	// People stats cover titles that never charted. nil when the response
	// carried no credits block (then stored credits are kept).
	Credits *TMDBCredits
	Found   bool // false when TMDB has no such title (404)
}

// TitleDetails fetches the display metadata of one TMDB movie or TV show.
// A 404 returns Found false and no error, so a wrong ID is a 404 from the
// API rather than a 502.
func (c *TMDBClient) TitleDetails(ctx context.Context, kind, tmdbID string) (TMDBTitleDetails, error) {
	if !c.Enabled() {
		return TMDBTitleDetails{}, nil
	}
	if kind != "movie" && kind != "tv" {
		return TMDBTitleDetails{}, fmt.Errorf("invalid tmdb kind %q", kind)
	}
	var out struct {
		Title            string `json:"title"`
		OriginalTitle    string `json:"original_title"`
		ReleaseDate      string `json:"release_date"`
		Name             string `json:"name"`
		OriginalName     string `json:"original_name"`
		FirstAirDate     string `json:"first_air_date"`
		PosterPath       string `json:"poster_path"`
		BackdropPath     string `json:"backdrop_path"`
		Runtime          int    `json:"runtime"`
		EpisodeRunTime   []int  `json:"episode_run_time"`
		NumberOfSeasons  int    `json:"number_of_seasons"`
		NumberOfEpisodes int    `json:"number_of_episodes"`
		OriginalLanguage string `json:"original_language"`
		Genres           []struct {
			Name string `json:"name"`
		} `json:"genres"`
		OriginCountry       []string `json:"origin_country"`
		ProductionCountries []struct {
			ISO string `json:"iso_3166_1"`
		} `json:"production_countries"`
		Seasons []struct {
			Number       int    `json:"season_number"`
			Name         string `json:"name"`
			AirDate      string `json:"air_date"`
			EpisodeCount int    `json:"episode_count"`
		} `json:"seasons"`
		ImdbID      string `json:"imdb_id"` // movies only
		ExternalIDs struct {
			ImdbID string `json:"imdb_id"`
		} `json:"external_ids"` // appended for TV
		// Appended credits: movies as credits {cast, crew}; TV as the show's
		// created_by plus aggregate_credits (every season).
		Credits          *tmdbMovieCredits         `json:"credits"`
		CreatedBy        []tmdbPerson              `json:"created_by"`
		AggregateCredits *tmdbShowAggregateCredits `json:"aggregate_credits"`
	}
	appends := "credits"
	if kind == "tv" {
		appends = "aggregate_credits,external_ids"
	}
	// A long-running show's aggregate credits can be large; 8 MB is plenty.
	resp, err := c.http.R().
		SetContext(ctx).
		SetQueryParams(map[string]string{"api_key": c.apiKey, "append_to_response": appends}).
		SetResponseBodyLimit(8 << 20).
		Get(fmt.Sprintf("https://api.themoviedb.org/3/%s/%s", kind, tmdbID))
	if err != nil {
		return TMDBTitleDetails{}, fmt.Errorf("tmdb %s title details: %w", kind, redactErr(err))
	}
	if resp.StatusCode() == 404 {
		return TMDBTitleDetails{}, nil
	}
	if resp.IsError() {
		return TMDBTitleDetails{}, fmt.Errorf("tmdb %s title details status %d", kind, resp.StatusCode())
	}
	if err := json.Unmarshal(resp.Body(), &out); err != nil {
		return TMDBTitleDetails{}, fmt.Errorf("tmdb %s title details: decode: %w", kind, err)
	}
	d := TMDBTitleDetails{
		Title: out.Title, OriginalTitle: out.OriginalTitle, ReleaseDate: out.ReleaseDate,
		PosterPath: out.PosterPath, BackdropPath: out.BackdropPath, Runtime: out.Runtime,
		NumberOfSeasons: out.NumberOfSeasons, NumberOfEpisodes: out.NumberOfEpisodes,
		OriginalLanguage: out.OriginalLanguage, OriginCountries: out.OriginCountry,
		ImdbID: out.ImdbID,
		Found:  true,
	}
	for _, g := range out.Genres {
		d.Genres = append(d.Genres, g.Name)
	}
	if len(d.OriginCountries) == 0 {
		for _, c := range out.ProductionCountries {
			d.OriginCountries = append(d.OriginCountries, c.ISO)
		}
	}
	if kind == "tv" {
		d.Title, d.OriginalTitle, d.ReleaseDate = out.Name, out.OriginalName, out.FirstAirDate
		d.ImdbID = out.ExternalIDs.ImdbID
		if len(out.EpisodeRunTime) > 0 {
			d.Runtime = out.EpisodeRunTime[0]
		}
		for _, s := range out.Seasons {
			d.Seasons = append(d.Seasons, TMDBSeason{
				Number: s.Number, Name: s.Name, AirDate: s.AirDate, EpisodeCount: s.EpisodeCount})
		}
	}
	switch {
	case kind == "movie" && out.Credits != nil:
		d.Credits = out.Credits.toCredits()
	case kind == "tv" && out.AggregateCredits != nil:
		d.Credits = (&tmdbTVCredits{CreatedBy: out.CreatedBy, AggregateCredits: out.AggregateCredits}).toCredits()
	}
	if len(d.ReleaseDate) != 10 {
		d.ReleaseDate = ""
	}
	d.Year = yearFromDate(d.ReleaseDate)
	return d, nil
}

// TMDBFound is a TMDB title found by an external ID.
type TMDBFound struct {
	Kind  string // movie | tv
	ID    string
	Title string
	Year  int
}

// FindByExternalID returns the TMDB titles with an IMDb (tt…) or Wikidata
// (Q…) ID, via /find. Other IDs are rejected before any request.
func (c *TMDBClient) FindByExternalID(ctx context.Context, id string) ([]TMDBFound, error) {
	if !c.Enabled() {
		return nil, nil
	}
	var source string
	switch {
	case imdbTitleRe.MatchString(id):
		source = "imdb_id"
	case WikidataQIDRe.MatchString(id):
		source = "wikidata_id"
	default:
		return nil, fmt.Errorf("unsupported external id %q", id)
	}
	var out struct {
		Movies []struct {
			ID          int    `json:"id"`
			Title       string `json:"title"`
			ReleaseDate string `json:"release_date"`
		} `json:"movie_results"`
		TV []struct {
			ID           int    `json:"id"`
			Name         string `json:"name"`
			FirstAirDate string `json:"first_air_date"`
		} `json:"tv_results"`
	}
	resp, err := c.http.R().
		SetContext(ctx).
		SetQueryParams(map[string]string{"api_key": c.apiKey, "external_source": source}).
		SetResult(&out).
		Get("https://api.themoviedb.org/3/find/" + id)
	if err != nil {
		return nil, fmt.Errorf("tmdb find: %w", redactErr(err))
	}
	if resp.IsError() {
		return nil, fmt.Errorf("tmdb find status %d", resp.StatusCode())
	}
	found := make([]TMDBFound, 0, len(out.Movies)+len(out.TV))
	for _, m := range out.Movies {
		found = append(found, TMDBFound{Kind: "movie", ID: strconv.Itoa(m.ID), Title: m.Title, Year: yearFromDate(m.ReleaseDate)})
	}
	for _, t := range out.TV {
		found = append(found, TMDBFound{Kind: "tv", ID: strconv.Itoa(t.ID), Title: t.Name, Year: yearFromDate(t.FirstAirDate)})
	}
	return found, nil
}

var imdbTitleRe = regexp.MustCompile(`^tt\d{5,10}$`)

// DiscoverMoviesInput narrows TMDB's movie discovery.
type DiscoverMoviesInput struct {
	Language   string // ISO 639-1 original language, e.g. "te"
	From, To   string // YYYY-MM-DD, any country's release date
	RuntimeMin int    // minutes; 0 = no bound
	RuntimeMax int
}

// DiscoverMovies lists movies in an original language released (anywhere)
// between From and To, most popular first. It is how a title known only by a
// translated name and a release date is found.
func (c *TMDBClient) DiscoverMovies(ctx context.Context, in DiscoverMoviesInput) ([]TMDBSearchResult, error) {
	if !c.Enabled() {
		return nil, nil
	}
	params := map[string]string{
		"api_key":                c.apiKey,
		"with_original_language": in.Language,
		"release_date.gte":       in.From,
		"release_date.lte":       in.To,
		"sort_by":                "popularity.desc",
		"include_adult":          "false",
	}
	if in.RuntimeMin > 0 {
		params["with_runtime.gte"] = strconv.Itoa(in.RuntimeMin)
	}
	if in.RuntimeMax > 0 {
		params["with_runtime.lte"] = strconv.Itoa(in.RuntimeMax)
	}
	var out tmdbSearchResp
	resp, err := c.http.R().SetContext(ctx).SetQueryParams(params).SetResult(&out).
		Get("https://api.themoviedb.org/3/discover/movie")
	if err != nil {
		return nil, fmt.Errorf("tmdb discover movie: %w", redactErr(err))
	}
	if resp.IsError() {
		return nil, fmt.Errorf("tmdb discover movie status %d", resp.StatusCode())
	}
	results := make([]TMDBSearchResult, 0, len(out.Results))
	for _, r := range out.Results {
		res := TMDBSearchResult{ID: r.ID, Title: r.Title, OriginalTitle: r.OriginalTitle, Year: yearFromDate(r.ReleaseDate), ReleaseDate: r.ReleaseDate, PosterPath: r.PosterPath}
		if len(res.ReleaseDate) != 10 {
			res.ReleaseDate = ""
		}
		results = append(results, res)
	}
	return results, nil
}

// TMDBTVDBFound is what TMDB knows by one TheTVDB ID: shows, movies, or the
// episode it names (TheTVDB numbers shows, movies and episodes separately,
// so the caller says which it means by looking at the right list).
type TMDBTVDBFound struct {
	Movies   []TMDBFound
	TV       []TMDBFound
	Episodes []TMDBFoundEpisode
}

// TMDBFoundEpisode is an episode found by its TheTVDB ID.
type TMDBFoundEpisode struct {
	ShowID        string
	SeasonNumber  int
	EpisodeNumber int
}

var tvdbIDRe = regexp.MustCompile(`^[0-9]{1,10}$`)

// FindByTVDB returns the TMDB titles and episodes with a TheTVDB ID, via
// /find. A non-numeric ID is rejected before any request.
func (c *TMDBClient) FindByTVDB(ctx context.Context, tvdbID string) (TMDBTVDBFound, error) {
	if !c.Enabled() {
		return TMDBTVDBFound{}, nil
	}
	if !tvdbIDRe.MatchString(tvdbID) {
		return TMDBTVDBFound{}, fmt.Errorf("unsupported tvdb id %q", tvdbID)
	}
	var out struct {
		Movies []struct {
			ID          int    `json:"id"`
			Title       string `json:"title"`
			ReleaseDate string `json:"release_date"`
		} `json:"movie_results"`
		TV []struct {
			ID           int    `json:"id"`
			Name         string `json:"name"`
			FirstAirDate string `json:"first_air_date"`
		} `json:"tv_results"`
		Episodes []struct {
			ShowID        int `json:"show_id"`
			SeasonNumber  int `json:"season_number"`
			EpisodeNumber int `json:"episode_number"`
		} `json:"tv_episode_results"`
	}
	resp, err := c.http.R().
		SetContext(ctx).
		SetQueryParams(map[string]string{"api_key": c.apiKey, "external_source": "tvdb_id"}).
		SetResult(&out).
		Get("https://api.themoviedb.org/3/find/" + tvdbID)
	if err != nil {
		return TMDBTVDBFound{}, fmt.Errorf("tmdb find tvdb: %w", redactErr(err))
	}
	if resp.IsError() {
		return TMDBTVDBFound{}, fmt.Errorf("tmdb find tvdb status %d", resp.StatusCode())
	}
	var found TMDBTVDBFound
	for _, m := range out.Movies {
		found.Movies = append(found.Movies, TMDBFound{Kind: "movie", ID: strconv.Itoa(m.ID), Title: m.Title, Year: yearFromDate(m.ReleaseDate)})
	}
	for _, t := range out.TV {
		found.TV = append(found.TV, TMDBFound{Kind: "tv", ID: strconv.Itoa(t.ID), Title: t.Name, Year: yearFromDate(t.FirstAirDate)})
	}
	for _, e := range out.Episodes {
		if e.ShowID > 0 {
			found.Episodes = append(found.Episodes, TMDBFoundEpisode{
				ShowID: strconv.Itoa(e.ShowID), SeasonNumber: e.SeasonNumber, EpisodeNumber: e.EpisodeNumber,
			})
		}
	}
	return found, nil
}

// TMDB watch provider IDs of Netflix (the standard plan and "Netflix basic
// with Ads"), as in watch/providers and JustWatch package IDs.
var TMDBNetflixProviderIDs = []int{8, 1796}

// WatchProviderCountries returns the countries where any of providerIDs
// streams a title (flatrate, free or ads), from TMDB's watch providers
// (data by JustWatch). Nil when TMDB has no such title.
func (c *TMDBClient) WatchProviderCountries(ctx context.Context, kind, tmdbID string, providerIDs []int) ([]string, error) {
	if !c.Enabled() {
		return nil, nil
	}
	if kind != "movie" && kind != "tv" {
		return nil, fmt.Errorf("invalid tmdb kind %q", kind)
	}
	type offer struct {
		ProviderID int `json:"provider_id"`
	}
	var out struct {
		Results map[string]struct {
			Flatrate []offer `json:"flatrate"`
			Free     []offer `json:"free"`
			Ads      []offer `json:"ads"`
		} `json:"results"`
	}
	resp, err := c.http.R().
		SetContext(ctx).
		SetQueryParams(map[string]string{"api_key": c.apiKey}).
		SetResult(&out).
		Get(fmt.Sprintf("https://api.themoviedb.org/3/%s/%s/watch/providers", kind, tmdbID))
	if err != nil {
		return nil, fmt.Errorf("tmdb %s watch providers: %w", kind, redactErr(err))
	}
	if resp.StatusCode() == 404 {
		return nil, nil
	}
	if resp.IsError() {
		return nil, fmt.Errorf("tmdb %s watch providers status %d", kind, resp.StatusCode())
	}
	want := map[int]bool{}
	for _, id := range providerIDs {
		want[id] = true
	}
	var countries []string
	for country, r := range out.Results {
		for _, list := range [][]offer{r.Flatrate, r.Free, r.Ads} {
			found := false
			for _, o := range list {
				if want[o.ProviderID] {
					found = true
					break
				}
			}
			if found {
				countries = append(countries, country)
				break
			}
		}
	}
	sort.Strings(countries)
	return countries, nil
}

// AlternativeTitles returns a title's alternative titles on TMDB (other
// countries' and languages' names). Nil when TMDB has no such title.
func (c *TMDBClient) AlternativeTitles(ctx context.Context, kind, tmdbID string) ([]string, error) {
	if !c.Enabled() {
		return nil, nil
	}
	if kind != "movie" && kind != "tv" {
		return nil, fmt.Errorf("invalid tmdb kind %q", kind)
	}
	type alt struct {
		Title string `json:"title"`
	}
	var out struct {
		Titles  []alt `json:"titles"`  // movies
		Results []alt `json:"results"` // tv
	}
	resp, err := c.http.R().
		SetContext(ctx).
		SetQueryParams(map[string]string{"api_key": c.apiKey}).
		SetResult(&out).
		Get(fmt.Sprintf("https://api.themoviedb.org/3/%s/%s/alternative_titles", kind, tmdbID))
	if err != nil {
		return nil, fmt.Errorf("tmdb %s alternative titles: %w", kind, redactErr(err))
	}
	if resp.StatusCode() == 404 {
		return nil, nil
	}
	if resp.IsError() {
		return nil, fmt.Errorf("tmdb %s alternative titles status %d", kind, resp.StatusCode())
	}
	var titles []string
	for _, a := range append(out.Titles, out.Results...) {
		if t := strings.TrimSpace(a.Title); t != "" {
			titles = append(titles, t)
		}
	}
	return titles, nil
}

// WatchProviderLogos returns the logo path of every watch provider TMDB
// lists for movies or TV (any region), by provider ID. Nil, nil when no
// API key is configured.
func (c *TMDBClient) WatchProviderLogos(ctx context.Context) (map[int64]string, error) {
	if !c.Enabled() {
		return nil, nil
	}
	out := map[int64]string{}
	for _, kind := range []string{"movie", "tv"} {
		var body struct {
			Results []struct {
				ProviderID int64  `json:"provider_id"`
				LogoPath   string `json:"logo_path"`
			} `json:"results"`
		}
		resp, err := c.http.R().
			SetContext(ctx).
			SetQueryParams(map[string]string{"api_key": c.apiKey}).
			SetResult(&body).
			Get("https://api.themoviedb.org/3/watch/providers/" + kind)
		if err != nil {
			return nil, fmt.Errorf("tmdb %s watch provider list: %w", kind, redactErr(err))
		}
		if resp.IsError() {
			return nil, fmt.Errorf("tmdb %s watch provider list status %d", kind, resp.StatusCode())
		}
		for _, p := range body.Results {
			if p.ProviderID > 0 && p.LogoPath != "" && out[p.ProviderID] == "" {
				out[p.ProviderID] = p.LogoPath
			}
		}
	}
	return out, nil
}
