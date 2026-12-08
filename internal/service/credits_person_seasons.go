package service

import (
	"context"
	"sort"
	"strconv"
	"sync"
	"time"

	"github.com/bugsbunny-25/metareel/internal/client"
	"github.com/bugsbunny-25/metareel/internal/repository"
)

// A person's TV credits per season (GET /people/{id}?seasons=true): each
// show's season list and per-season aggregate credits, one TMDB request per
// 20 seasons, cached per show and shared by everyone on it.

// showSeasonsSource is TMDB's per-season credits of a show.
type showSeasonsSource interface {
	ShowSeasonCredits(ctx context.Context, tvID int, seasons []int) (*client.TMDBShowSeasons, error)
}

const (
	maxSeasonShows       = 40  // default shows looked up per person request (most episodes first)
	maxSeasonShowsLimit  = 100 // highest seasons_limit a caller may ask for
	maxShowSeasons       = 60 // seasons per show (3 requests)
	seasonFetchParallel  = 6
	seasonsRequestBudget = 25 * time.Second
	showSeasonsCacheMax  = 300
	seasonsPerRequest    = 20
)

// Status of a person's season credits.
const (
	SeasonsComplete    = "complete"
	SeasonsPartial     = "partial"     // some shows were skipped (cap) or failed
	SeasonsUnavailable = "unavailable" // TMDB failed for every show
)

// FilmographySeason is one season of a show a person is credited in.
type FilmographySeason struct {
	TmdbID       string  `json:"tmdb_id"` // the show
	Title        string  `json:"title"`
	SeasonNumber int     `json:"season_number"` // 0 = specials
	SeasonName   *string `json:"season_name"`
	AirDate      *string `json:"air_date"` // the season's first air date; null if not announced
	Year         *int    `json:"year"`
	// EpisodeCount: episodes of the season the person is credited in;
	// SeasonEpisodes: episodes the season has.
	EpisodeCount   int      `json:"episode_count"`
	SeasonEpisodes *int     `json:"season_episode_count"`
	PosterPath     *string  `json:"poster_path"` // the season's poster, else the show's
	Roles          []string `json:"roles"`       // "as <character>" for cast, else the job
	Departments    []string `json:"departments"`
	// Credits: one entry per role in the season, each with its own episode
	// count (person_season_credits).
	Credits []SeasonCredit `json:"credits"`
	// FactsLanguage (language=): the language season_name is in.
	FactsLanguage *string `json:"facts_language,omitempty"`
}

// SeasonCredit is one role of a person in one season: a cast role
// (Department "Acting", Character set, Job nil) or a crew job (Job set,
// Character nil).
type SeasonCredit struct {
	Department   string  `json:"department"`
	Job          *string `json:"job"`
	Character    *string `json:"character"` // TMDB's character name, no "as " prefix
	EpisodeCount int     `json:"episode_count"`
}

// ShowWithoutSeasons is a TV credit TMDB has no per-season credits of the
// person for, so it has no filmography_seasons entries.
type ShowWithoutSeasons struct {
	TmdbID       string   `json:"tmdb_id"`
	Title        string   `json:"title"`
	FirstAirDate *string  `json:"first_air_date"`
	Departments  []string `json:"departments"`
}

// personSeasonsResult is what personSeasons found.
type personSeasonsResult struct {
	seasons  []FilmographySeason
	status   string
	without  []ShowWithoutSeasons
	skipped  []string // show TMDB ids not looked up (over the limit, or TMDB failed)
}

type seasonShow struct {
	id     int
	title  string
	date   string
	depts  []string
	weight int // most episodes in any credit
	pop    float64
}

// personSeasons returns a person's TV credits per season, a status, the
// shows without per-season credits and the shows not looked up. limit caps
// the shows looked up (most episodes first).
func (s *CreditsService) personSeasons(ctx context.Context, personID int64, credits []client.TMDBPersonCredit, limit int) personSeasonsResult {
	byID := map[int]*seasonShow{}
	var all []*seasonShow
	for _, c := range credits {
		if c.Kind != "tv" || c.ID <= 0 {
			continue
		}
		sh := byID[c.ID]
		if sh == nil {
			sh = &seasonShow{id: c.ID, title: c.Title, date: c.Date, pop: c.Popularity, depts: []string{}}
			byID[c.ID] = sh
			all = append(all, sh)
		}
		sh.weight = max(sh.weight, c.EpisodeCount)
		if c.Department != "" && !containsFold(sh.depts, c.Department) {
			sh.depts = append(sh.depts, c.Department)
		}
	}
	src, ok := s.tmdb.(showSeasonsSource)
	if !ok || s.tmdb == nil || !s.tmdb.Enabled() {
		skipped := make([]string, 0, len(all))
		for _, sh := range all {
			skipped = append(skipped, strconv.Itoa(sh.id))
		}
		return personSeasonsResult{seasons: []FilmographySeason{}, status: SeasonsUnavailable,
			without: []ShowWithoutSeasons{}, skipped: skipped}
	}
	shows := make([]*seasonShow, 0, len(byID))
	for _, sh := range byID {
		shows = append(shows, sh)
	}
	sort.Slice(shows, func(i, j int) bool {
		if shows[i].weight != shows[j].weight {
			return shows[i].weight > shows[j].weight
		}
		if shows[i].pop != shows[j].pop {
			return shows[i].pop > shows[j].pop
		}
		return shows[i].id < shows[j].id
	})
	status := SeasonsComplete
	skipped := []string{}
	if limit <= 0 {
		limit = maxSeasonShows
	}
	if len(shows) > limit {
		for _, sh := range shows[limit:] {
			skipped = append(skipped, strconv.Itoa(sh.id))
		}
		shows, status = shows[:limit], SeasonsPartial
	}

	ctx, cancel := context.WithTimeout(ctx, seasonsRequestBudget)
	defer cancel()
	results := make([]*client.TMDBShowSeasons, len(shows))
	failedAt := make([]bool, len(shows))
	failed := 0
	var (
		wg  sync.WaitGroup
		mu  sync.Mutex
		sem = make(chan struct{}, seasonFetchParallel)
	)
	for i, sh := range shows {
		wg.Add(1)
		go func(i int, id int) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			r, err := s.showSeasons(ctx, src, id)
			mu.Lock()
			defer mu.Unlock()
			if err != nil {
				failed++
				failedAt[i] = true
				return
			}
			results[i] = r
		}(i, sh.id)
	}
	wg.Wait()
	if failed > 0 {
		status = SeasonsPartial
		if failed == len(shows) {
			status = SeasonsUnavailable
		}
	}

	out := []FilmographySeason{}
	without := []ShowWithoutSeasons{}
	for i, show := range results {
		if failedAt[i] {
			skipped = append(skipped, strconv.Itoa(shows[i].id))
			continue
		}
		var got []FilmographySeason
		if show != nil {
			got = seasonsOf(show, shows[i].title, personID)
		}
		if len(got) == 0 {
			sh := shows[i]
			without = append(without, ShowWithoutSeasons{TmdbID: strconv.Itoa(sh.id), Title: sh.title,
				FirstAirDate: strPtrOrNil(sh.date), Departments: sh.depts})
			continue
		}
		out = append(out, got...)
	}
	sort.SliceStable(out, func(i, j int) bool {
		a, b := out[i].AirDate, out[j].AirDate
		if (a == nil) != (b == nil) {
			return a == nil
		}
		if a != nil && *a != *b {
			return *a > *b
		}
		if out[i].TmdbID != out[j].TmdbID {
			return out[i].TmdbID < out[j].TmdbID
		}
		return out[i].SeasonNumber > out[j].SeasonNumber
	})
	sort.SliceStable(without, func(i, j int) bool {
		a, b := without[i].FirstAirDate, without[j].FirstAirDate
		if (a == nil) != (b == nil) {
			return a == nil
		}
		if a != nil && *a != *b {
			return *a > *b
		}
		return without[i].TmdbID < without[j].TmdbID
	})
	return personSeasonsResult{seasons: out, status: status, without: without, skipped: skipped}
}

// seasonsOf lists the seasons of show the person is credited in.
func seasonsOf(show *client.TMDBShowSeasons, title string, personID int64) []FilmographySeason {
	if title == "" {
		title = show.Name
	}
	meta := map[int]client.TMDBShowSeason{}
	for _, se := range show.Seasons {
		meta[se.Number] = se
	}
	bySeason := map[int]*FilmographySeason{}
	var order []int
	for _, c := range show.People[personID] {
		fs := bySeason[c.Season]
		if fs == nil {
			m := meta[c.Season]
			fs = &FilmographySeason{TmdbID: strconv.Itoa(show.ID), Title: title, SeasonNumber: c.Season,
				SeasonName: strPtrOrNil(m.Name), AirDate: strPtrOrNil(m.AirDate), Year: yearPtr(m.AirDate),
				PosterPath: strPtrOrNil(m.PosterPath), Roles: []string{}, Departments: []string{}, Credits: []SeasonCredit{}}
			if fs.PosterPath == nil {
				fs.PosterPath = strPtrOrNil(show.PosterPath)
			}
			if m.EpisodeCount > 0 {
				n := m.EpisodeCount
				fs.SeasonEpisodes = &n
			}
			bySeason[c.Season] = fs
			order = append(order, c.Season)
		}
		role := c.Job
		if c.Department == "Acting" {
			role = "Actor"
			if c.Character != "" {
				role = "as " + c.Character
			}
		}
		if role != "" && !containsFold(fs.Roles, role) {
			fs.Roles = append(fs.Roles, role)
		}
		if c.Department != "" && !containsFold(fs.Departments, c.Department) {
			fs.Departments = append(fs.Departments, c.Department)
		}
		fs.EpisodeCount = max(fs.EpisodeCount, c.EpisodeCount)
		fs.Credits = append(fs.Credits, seasonCredit(c))
	}
	out := make([]FilmographySeason, 0, len(order))
	for _, n := range order {
		out = append(out, *bySeason[n])
	}
	return out
}

// seasonCredit is one TMDB aggregate-credit role as a SeasonCredit.
func seasonCredit(c client.TMDBSeasonCredit) SeasonCredit {
	if c.Department == "Acting" {
		return SeasonCredit{Department: "Acting", Character: strPtrOrNil(c.Character), EpisodeCount: c.EpisodeCount}
	}
	return SeasonCredit{Department: c.Department, Job: strPtrOrNil(c.Job), EpisodeCount: c.EpisodeCount}
}

// showSeasons returns a show's seasons with every season's credits, from
// the cache or TMDB (seasons 0-19 first, then 20 at a time as the show has
// them, up to maxShowSeasons). nil, nil when TMDB has no such show.
func (s *CreditsService) showSeasons(ctx context.Context, src showSeasonsSource, id int) (*client.TMDBShowSeasons, error) {
	key := int64(id)
	if v, _, ok := s.shows.get(key, s.clock()); ok {
		return v, nil
	}
	v, err, _ := s.fetches.Do("show-seasons:"+strconv.Itoa(id), func() (any, error) {
		fctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), personFetchTimeout)
		defer cancel()
		var show *client.TMDBShowSeasons
		for from := 0; from < maxShowSeasons; from += seasonsPerRequest {
			if show != nil {
				last := 0
				for _, se := range show.Seasons {
					last = max(last, se.Number)
				}
				if last < from {
					break
				}
			}
			nums := make([]int, 0, seasonsPerRequest)
			for n := from; n < from+seasonsPerRequest; n++ {
				nums = append(nums, n)
			}
			part, err := src.ShowSeasonCredits(fctx, id, nums)
			if err != nil {
				return nil, err
			}
			if part == nil {
				break
			}
			if show == nil {
				show = part
				continue
			}
			for pid, cs := range part.People {
				show.People[pid] = append(show.People[pid], cs...)
			}
			show.Fetched = append(show.Fetched, part.Fetched...)
		}
		s.shows.put(key, show, show == nil, s.clock())
		return show, nil
	})
	if err != nil {
		return nil, err
	}
	show, _ := v.(*client.TMDBShowSeasons)
	return show, nil
}

// localizePerson sets the names of a person's charted titles and of their
// seasons in lang (TMDB's translation, else English per name), with the
// language each name is in. Characters stay as TMDB lists them: TMDB keeps
// one character name per credit, not one per language.
func (s *CreditsService) localizePerson(ctx context.Context, out *PersonResponse, lang string) {
	english := FactsLanguageEnglish
	var refs []repository.TmdbRef
	seen := map[string]bool{}
	add := func(kind, id string) {
		ref := repository.TmdbRef{Kind: kind, ID: id}
		if !seen[ref.String()] {
			seen[ref.String()] = true
			refs = append(refs, ref)
		}
	}
	for _, t := range out.Titles {
		add(t.Kind, t.TmdbID)
	}
	for _, se := range out.FilmographySeasons {
		add("tv", se.TmdbID)
	}
	var loc map[string]*client.TMDBLocalized
	if !storedLanguage(lang) {
		loc = s.localizer.get(ctx, refs, lang)
	}
	for i := range out.Titles {
		t := &out.Titles[i]
		name, l := t.Title, english
		if v := loc[t.Kind+":"+t.TmdbID]; v != nil && v.Name != "" {
			name, l = v.Name, lang
		}
		t.LocalizedName, t.FactsLanguage = &name, &l
	}
	for i := range out.FilmographySeasons {
		se := &out.FilmographySeasons[i]
		l := english
		if v := loc["tv:"+se.TmdbID]; v != nil && v.SeasonNames[se.SeasonNumber] != "" {
			n := v.SeasonNames[se.SeasonNumber]
			se.SeasonName, l = &n, lang
		}
		se.FactsLanguage = &l
	}
}
