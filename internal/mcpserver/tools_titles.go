package mcpserver

import (
	"context"
	"slices"
	"strconv"
	"strings"

	"github.com/bugsbunny-25/metareel/internal/service"
)

// --- search_titles ----------------------------------------------------------------

type searchTitlesIn struct {
	Query      string `json:"query,omitempty" jsonschema:"Title name to search for (2+ letters). Matches every title that charted, in any language it is known by."`
	Kind       string `json:"kind,omitempty" jsonschema:"Only movies or only TV shows (TMDB namespace)."`
	Limit      int    `json:"limit,omitempty" jsonschema:"Most results to return (default 20, max 50)."`
	IMDb       string `json:"imdb,omitempty" jsonschema:"Look a title up by IMDb ID (tt…) instead of searching."`
	TMDB       string `json:"tmdb,omitempty" jsonschema:"Look a title up by TMDB reference kind:id (movie:425, tv:1399)."`
	Netflix    string `json:"netflix,omitempty" jsonschema:"Look a title up by Netflix title ID (from a netflix.com/title/ URL)."`
	Slug       string `json:"slug,omitempty" jsonschema:"Look a title up by FlixPatrol slug."`
	Letterboxd string `json:"letterboxd,omitempty" jsonschema:"Look a film up by its letterboxd.com or boxd.it link."`
}

type searchTitlesOut struct {
	// Items: search results, best first (with query).
	Items []service.SearchResult `json:"items,omitempty"`
	// Lookup: the TMDB titles an external ID maps to, and the FlixPatrol
	// titles mapped to them (with imdb / tmdb / netflix / slug / letterboxd).
	Lookup *service.LookupResult `json:"lookup,omitempty"`
}

func (s *Server) searchTitles(ctx context.Context, in searchTitlesIn) (searchTitlesOut, error) {
	q := service.LookupQuery{IMDb: in.IMDb, TMDB: in.TMDB, Slug: in.Slug, Netflix: in.Netflix, Letterboxd: in.Letterboxd}
	if q != (service.LookupQuery{}) {
		if in.Query != "" {
			return searchTitlesOut{}, invalid("give either query or one external ID (imdb, tmdb, netflix, slug, letterboxd), not both")
		}
		out, err := s.deps.Overview.LookupAny(ctx, q)
		if err != nil {
			return searchTitlesOut{}, err
		}
		return searchTitlesOut{Lookup: out}, nil
	}
	if in.Query == "" {
		return searchTitlesOut{}, invalid("give query, or one external ID (imdb, tmdb, netflix, slug, letterboxd)")
	}
	out, err := s.deps.Search.Search(ctx, service.SearchQuery{Q: in.Query, Kind: in.Kind, Limit: in.Limit})
	if err != nil {
		return searchTitlesOut{}, err
	}
	return searchTitlesOut{Items: out.Items}, nil
}

// --- get_title ----------------------------------------------------------------------

// Sections of get_title: the overview's own, plus credits and the two
// history series, which come from other services.
var (
	titleOverviewSections = append(append([]string{}, service.OverviewIncludes...), service.OverviewExtraIncludes...)
	titleExtraSections    = []string{"credits", "history", "availability_history"}
)

type getTitleIn struct {
	Kind      string   `json:"kind" jsonschema:"TMDB namespace: movie or tv."`
	TmdbID    int64    `json:"tmdb_id" jsonschema:"TMDB ID (from search_titles)."`
	Include   []string `json:"include,omitempty" jsonschema:"Sections to return. Default: metadata, stats, current, ratings, plus availability when country is given. Others: netflix (Netflix Top 10 totals), rankings (every chart entry, newest last), timeline (dated events), releases (a movie's release dates per country), chart_days (best rank per day), netflix_weeks, credits (cast and crew), history (IMDb rating, TMDB popularity and Wikipedia views over time), availability_history (streaming offers added and removed)."`
	Country   string   `json:"country,omitempty" jsonschema:"ISO country code: limits availability, current positions and availability_history to one country."`
	Countries []string `json:"countries,omitempty" jsonschema:"ISO country codes for the rankings, timeline and releases sections (default: country, else all; at most 10)."`
	Language  string   `json:"language,omitempty" jsonschema:"Metadata text in this language (e.g. de, pt-BR); default English."`
	Limit     int      `json:"limit,omitempty" jsonschema:"Most items per list section (rankings, timeline events, credits, availability events; default 50, max 500)."`
}

type getTitleOut struct {
	Overview            *service.TitleOverview                    `json:"overview"`
	Credits             *service.TitleCreditsResponse             `json:"credits,omitempty"`
	History             *service.TitleHistoryResponse             `json:"history,omitempty"`
	AvailabilityHistory *service.TitleAvailabilityHistoryResponse `json:"availability_history,omitempty"`
	// Truncated names the sections cut to limit.
	Truncated []string `json:"truncated,omitempty"`
}

func (s *Server) getTitle(ctx context.Context, in getTitleIn) (getTitleOut, error) {
	ref, err := service.ParseTmdbRef(in.Kind, strconv.FormatInt(in.TmdbID, 10))
	if err != nil {
		return getTitleOut{}, err
	}
	limit, err := limitOr(in.Limit, 50, 500)
	if err != nil {
		return getTitleOut{}, err
	}
	include := in.Include
	if len(include) == 0 {
		include = []string{"metadata", "stats", "current", "ratings"}
		if in.Country != "" {
			include = append(include, "availability")
		}
	}
	sections := map[string]bool{}
	var overviewKeys []string
	for _, inc := range include {
		inc = strings.ToLower(strings.TrimSpace(inc))
		sections[inc] = true
		if !slices.Contains(titleExtraSections, inc) {
			overviewKeys = append(overviewKeys, inc)
		}
	}
	overviewInclude, err := service.ParseIncludes(strings.Join(overviewKeys, ","))
	if err != nil {
		return getTitleOut{}, err
	}
	if len(overviewKeys) == 0 {
		overviewInclude = map[string]bool{} // only extra sections: no overview sections either
	}
	lang, err := service.ParseLanguage(in.Language)
	if err != nil {
		return getTitleOut{}, err
	}
	ov, err := s.deps.Overview.Overview(ctx, ref, service.OverviewQuery{Country: in.Country, Countries: in.Countries, Include: overviewInclude, Language: lang})
	if err != nil {
		return getTitleOut{}, err
	}
	out := getTitleOut{Overview: ov}
	cut := func(name string, truncated bool) {
		if truncated {
			out.Truncated = append(out.Truncated, name)
		}
	}
	if n := len(ov.Rankings); n > limit {
		ov.Rankings = ov.Rankings[n-limit:] // oldest first: keep the newest
		cut("rankings", true)
	}
	for _, tl := range ov.Timeline {
		var t bool
		tl.Events, t = capList(tl.Events, limit)
		cut("timeline", t)
	}
	if sections["credits"] {
		if s.deps.Credits == nil {
			return getTitleOut{}, errUnavailable
		}
		cr, err := s.deps.Credits.TitleCredits(ctx, ref)
		if err != nil {
			return getTitleOut{}, err
		}
		var tc, tw bool
		cr.Cast, tc = capList(cr.Cast, limit)
		cr.Crew, tw = capList(cr.Crew, limit)
		cut("credits", tc || tw)
		out.Credits = cr
	}
	if sections["history"] {
		h, err := s.deps.History.TitleHistory(ctx, ref, service.TitleHistoryQuery{})
		if err != nil {
			return getTitleOut{}, err
		}
		out.History = h
	}
	if sections["availability_history"] {
		h, err := s.deps.History.TitleAvailabilityHistory(ctx, ref, in.Country)
		if err != nil {
			return getTitleOut{}, err
		}
		var t bool
		h.Events, t = capList(h.Events, limit)
		cut("availability_history", t)
		out.AvailabilityHistory = h
	}
	return out, nil
}

// --- get_person ---------------------------------------------------------------------

type getPersonIn struct {
	PersonID int64  `json:"person_id,omitempty" jsonschema:"TMDB person ID (from get_title credits or a name search)."`
	Name     string `json:"name,omitempty" jsonschema:"Find people by name instead (TMDB search, most popular first); returns matches, not a profile."`
	Seasons  bool   `json:"seasons,omitempty" jsonschema:"Add the person's TV credits per season (slower: looks up each show)."`
	Language string `json:"language,omitempty" jsonschema:"Title names in this language (e.g. de); default unchanged."`
	Limit    int    `json:"limit,omitempty" jsonschema:"Most titles per list (charting titles, filmography, seasons; default 50, max 500). For name searches, most matches (default 8, max 20)."`
}

type getPersonOut struct {
	Matches []service.PersonSearchResult `json:"matches,omitempty"`
	Person  *service.PersonResponse      `json:"person,omitempty"`
	// Truncated names the lists cut to limit.
	Truncated []string `json:"truncated,omitempty"`
}

func (s *Server) getPerson(ctx context.Context, in getPersonIn) (getPersonOut, error) {
	if s.deps.Credits == nil {
		return getPersonOut{}, errUnavailable
	}
	switch {
	case in.Name != "" && in.PersonID != 0:
		return getPersonOut{}, invalid("give person_id or name, not both")
	case in.Name != "":
		limit, err := limitOr(in.Limit, 8, 20)
		if err != nil {
			return getPersonOut{}, err
		}
		m, err := s.deps.Credits.SearchPeople(ctx, in.Name, limit)
		if err != nil {
			return getPersonOut{}, err
		}
		return getPersonOut{Matches: m}, nil
	case in.PersonID <= 0:
		return getPersonOut{}, invalid("give person_id or name")
	}
	limit, err := limitOr(in.Limit, 50, 500)
	if err != nil {
		return getPersonOut{}, err
	}
	lang, err := service.ParseLanguage(in.Language)
	if err != nil {
		return getPersonOut{}, err
	}
	p, err := s.deps.Credits.Person(ctx, in.PersonID, service.PersonQuery{Seasons: in.Seasons, Language: lang})
	if err != nil {
		return getPersonOut{}, err
	}
	out := getPersonOut{Person: p}
	var t bool
	if p.Titles, t = capList(p.Titles, limit); t {
		out.Truncated = append(out.Truncated, "titles")
	}
	if p.Filmography, t = capList(p.Filmography, limit); t {
		out.Truncated = append(out.Truncated, "filmography")
	}
	if p.FilmographySeasons, t = capList(p.FilmographySeasons, limit); t {
		out.Truncated = append(out.Truncated, "filmography_seasons")
	}
	return out, nil
}
