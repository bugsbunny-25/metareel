package service

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/bugsbunny-25/metareel/internal/client"
	"github.com/bugsbunny-25/metareel/internal/repository"
)

func TestTitleFactsFillTop10(t *testing.T) {
	db := posterFixture(t)
	ctx := context.Background()
	if _, err := db.Exec(`
		UPDATE tmdb_titles SET overview = 'A show.', backdrop_path = '/show-bd.jpg', release_date = '2024-03-01',
		  runtime = 48, number_of_seasons = 3, genres = '["Drama","Crime"]',
		  certifications = '{"US":"TV-MA","GB":"15"}', logo_path = '/show-logo.png'
		WHERE tmdb_kind = 'tv' AND tmdb_id = '200';
		UPDATE tmdb_titles SET overview = 'A special.', release_date = '2025-12-24', runtime = 95, number_of_seasons = 2,
		  certifications = '{"GB":"12"}'
		WHERE tmdb_kind = 'movie' AND tmdb_id = '100';
		INSERT INTO title_ratings (tmdb_kind, tmdb_id, refreshed_at) VALUES ('tv', '200', '2026-10-01 00:00:00');
		INSERT INTO title_rating_sources (tmdb_kind, tmdb_id, provider, source, value, fetched_at)
		VALUES ('tv', '200', 'rottentomatoes', 'tomatoes', 91, '2026-10-01 00:00:00')`); err != nil {
		t.Fatalf("seed: %v", err)
	}
	meta := repository.NewMetadataRepository(db)
	top := NewTop10ReadService(repository.NewFlixPatrolRepository(db)).WithMetadata(meta)
	ratings := &RatingsService{
		log: slog.New(slog.NewTextHandler(io.Discard, nil)), repo: repository.NewRatingsRepository(db),
		ttl: 12 * time.Hour, preferred: ProviderJustWatch,
		now: func() time.Time { return time.Date(2026, 10, 3, 12, 0, 0, 0, time.UTC) },
	}
	facts := NewTitleFactsService(meta, ratings)

	get := func(withRatings bool) map[string]Top10Result {
		out, err := top.GetTVShowsByProvider(ctx, Top10Query{CountryCode: "US", Provider: "netflix"})
		if err != nil {
			t.Fatal(err)
		}
		if err := facts.Fill(ctx, out, withRatings); err != nil {
			t.Fatal(err)
		}
		bySlug := map[string]Top10Result{}
		for _, it := range out.Items {
			bySlug[it.Slug] = it
		}
		return bySlug
	}

	rows := get(false)
	show := rows["show"]
	if show.TmdbKind != "tv" || derefStr(show.Overview) != "A show." || derefStr(show.BackdropPath) != "/show-bd.jpg" ||
		show.Year == nil || *show.Year != 2024 || show.Runtime == nil || *show.Runtime != 48 ||
		show.SeasonCount == nil || *show.SeasonCount != 3 || len(show.Genres) != 2 || show.Ratings != nil {
		t.Errorf("show facts = %+v", show.TitleFacts)
	}
	// The chart's country picks the certification.
	if derefStr(show.Certification) != "TV-MA" || derefStr(show.LogoPath) != "/show-logo.png" {
		t.Errorf("show certification/logo = %v / %v", show.Certification, show.LogoPath)
	}
	// A movie on the TV chart: movie namespace, never a season count; no US
	// certification, no logo.
	if sp := rows["special"]; sp.TmdbKind != "movie" || derefStr(sp.Overview) != "A special." || sp.SeasonCount != nil ||
		sp.Certification != nil || sp.LogoPath != nil {
		t.Errorf("special facts = %+v", sp.TitleFacts)
	}
	// Matched without metadata: only the kind. Unmatched: nothing.
	if b := rows["bare"]; b.TmdbKind != "tv" || b.Overview != nil || b.BackdropPath != nil {
		t.Errorf("bare facts = %+v", b.TitleFacts)
	}
	if n := rows["nomatch"]; n.TmdbKind != "" {
		t.Errorf("nomatch facts = %+v", n.TitleFacts)
	}

	rows = get(true)
	r := rows["show"].Ratings
	if r == nil || r.RottenTomatoes == nil || deref64(r.RottenTomatoes.CriticsScore) != 91 || !r.Stale {
		t.Fatalf("show ratings = %+v", r)
	}
	if rows["special"].Ratings != nil {
		t.Errorf("special has no stored ratings, got %+v", rows["special"].Ratings)
	}
}

func TestTitleFactsFillChartResponses(t *testing.T) {
	db, charts, _ := newChartsFixtureDB(t)
	if _, err := db.Exec(`INSERT INTO tmdb_titles (tmdb_kind, tmdb_id, title, overview) VALUES ('movie', '2', 'B', 'Bee.')
		ON CONFLICT (tmdb_kind, tmdb_id) DO UPDATE SET overview = excluded.overview`); err != nil {
		t.Fatal(err)
	}
	facts := NewTitleFactsService(repository.NewMetadataRepository(db), nil)
	ctx := context.Background()

	movers, err := charts.Movers(ctx, MoversQuery{Country: "us", Provider: "netflix"})
	if err != nil {
		t.Fatal(err)
	}
	board, err := charts.Leaderboard(ctx, LeaderboardQuery{Period: "week"})
	if err != nil {
		t.Fatal(err)
	}
	hist, err := charts.History(ctx, HistoryQuery{Country: "us", Provider: "netflix", Category: "movies"})
	if err != nil {
		t.Fatal(err)
	}
	for _, h := range []FactsHolder{movers, board, hist} {
		if err := facts.Fill(ctx, h, true); err != nil {
			t.Fatal(err)
		}
		seen := false
		for _, tg := range h.FactsTargets() {
			if tg.TmdbID != nil && *tg.TmdbID == "2" {
				seen = true
				if derefStr(tg.Facts.Overview) != "Bee." || tg.Facts.TmdbKind != "movie" {
					t.Errorf("%T: b facts = %+v", h, *tg.Facts)
				}
			}
		}
		if _, ok := h.(*MoversResponse); !ok && !seen {
			t.Errorf("%T: title b missing", h)
		}
	}
}

func TestParseFactsInclude(t *testing.T) {
	for raw, want := range map[string]bool{"": false, "ratings": true, " Ratings ,": true} {
		got, err := ParseFactsInclude(raw)
		if err != nil || got != want {
			t.Errorf("%q: got %v, %v", raw, got, err)
		}
	}
	if _, err := ParseFactsInclude("ratings,timeline"); err == nil {
		t.Error("unknown include should fail")
	}
}

func TestTrendingSeasonCounts(t *testing.T) {
	db := newTestDB(t)
	if _, err := db.Exec(`INSERT INTO tmdb_titles (tmdb_kind, tmdb_id, title, number_of_seasons) VALUES ('tv', '7', 'Seven', 4)`); err != nil {
		t.Fatal(err)
	}
	lister := &listOf{items: []client.TMDBListItem{
		{Kind: "tv", ID: "7", Title: "Seven", Overview: "Story."},
		{Kind: "tv", ID: "8", Title: "Unknown"},
		{Kind: "movie", ID: "7", Title: "Film"},
	}}
	s := NewTitleListsService(lister).WithMetadata(repository.NewMetadataRepository(db))
	out, err := s.Trending(context.Background(), "")
	if err != nil {
		t.Fatal(err)
	}
	if c := out.Items[0].SeasonCount; c == nil || *c != 4 || out.Items[0].Overview != "Story." {
		t.Errorf("known show = %+v", out.Items[0])
	}
	if out.Items[1].SeasonCount != nil || out.Items[2].SeasonCount != nil {
		t.Errorf("unknown show / movie got a season count: %+v", out.Items[1:])
	}
	// The cached list itself is never changed.
	if lister.items[0].SeasonCount != nil {
		t.Error("cached item was modified")
	}
}

type listOf struct{ items []client.TMDBListItem }

func (l *listOf) Enabled() bool { return true }
func (l *listOf) Trending(context.Context, string, string) ([]client.TMDBListItem, error) {
	return l.items, nil
}
func (l *listOf) NowPlaying(context.Context, string) ([]client.TMDBListItem, error) {
	return l.items, nil
}

func deref64(v *int64) int64 {
	if v == nil {
		return 0
	}
	return *v
}

func TestOverviewExtraSections(t *testing.T) {
	_, _, overview := newChartsFixtureDB(t)
	ctx := context.Background()
	ref := TmdbRef{Kind: "movie", ID: "1"}

	def, err := ParseIncludes("")
	if err != nil {
		t.Fatal(err)
	}
	out, err := overview.Overview(ctx, ref, OverviewQuery{Include: def})
	if err != nil {
		t.Fatal(err)
	}
	if out.Rankings != nil || out.Timeline != nil || out.Releases != nil {
		t.Fatal("rankings, timeline and releases must be opt-in")
	}

	inc, err := ParseIncludes("rankings")
	if err != nil {
		t.Fatal(err)
	}
	all, err := overview.Overview(ctx, ref, OverviewQuery{Include: inc})
	if err != nil {
		t.Fatal(err)
	}
	in, err := overview.Overview(ctx, ref, OverviewQuery{Include: inc, Countries: []string{"in", "IN"}})
	if err != nil {
		t.Fatal(err)
	}
	if len(all.Rankings) != 3 || len(in.Rankings) != 1 || in.Rankings[0].Country != "IN" {
		t.Fatalf("rankings: all=%d in=%+v", len(all.Rankings), in.Rankings)
	}
	if _, err := overview.Overview(ctx, ref, OverviewQuery{Include: inc, Countries: []string{"US", "IN", "GB", "DE", "FR", "ES"}}); err != nil {
		t.Errorf("6 countries (cap 10): %v", err)
	}
	if _, err := overview.Overview(ctx, ref, OverviewQuery{Include: inc,
		Countries: []string{"US", "IN", "GB", "DE", "FR", "ES", "IT", "BR", "MX", "JP", "KR"}}); err == nil {
		t.Error("more than 10 countries should fail")
	}
	if _, err := overview.Overview(ctx, ref, OverviewQuery{Include: inc, Countries: []string{"XX"}}); err == nil {
		t.Error("an invalid country should fail")
	}
	if _, err := ParseIncludes("timeline,releases,nope"); err == nil {
		t.Error("unknown include should fail")
	}
}

func TestChartProviderIDsAndLogos(t *testing.T) {
	if ChartProviderOf(1796) != "netflix" || ChartProviderOf(119) != "amazon-prime" || ChartProviderOf(1825) != "" {
		t.Fatalf("ChartProviderOf: %q %q %q", ChartProviderOf(1796), ChartProviderOf(119), ChartProviderOf(1825))
	}
	charts, _ := newChartsFixture(t)
	db := newTestDB(t)
	if _, err := db.Exec(`
		INSERT INTO tmdb_titles (tmdb_kind, tmdb_id, title) VALUES ('movie', '1', 'A');
		INSERT INTO tmdb_watch_providers (tmdb_kind, tmdb_id, country, monetization, provider_id, provider_name, logo_path)
		VALUES ('movie', '1', 'US', 'flatrate', 8, 'Netflix', '/nfx.png'), ('movie', '1', 'US', 'flatrate', 1796, 'Netflix with Ads', '');`); err != nil {
		t.Fatal(err)
	}
	logos := NewProviderLogos(repository.NewMetadataRepository(db))
	got, err := logos.Get(context.Background())
	if err != nil || got[8] != "/nfx.png" || len(got) != 1 {
		t.Fatalf("logos = %v, %v", got, err)
	}
	charts.WithProviderLogos(logos)
	providers, err := charts.Providers(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range providers {
		if p.Slug == "netflix" {
			if p.TMDBProviderID != 8 || len(p.TMDBProviderIDs) != 3 || derefStr(p.LogoPath) != "/nfx.png" {
				t.Errorf("netflix provider = %+v", p)
			}
			return
		}
	}
	t.Fatal("netflix missing from providers")
}

func TestListsLogoAndCinemaCertification(t *testing.T) {
	db := newTestDB(t)
	if _, err := db.Exec(`INSERT INTO tmdb_titles (tmdb_kind, tmdb_id, title, logo_path, certifications)
		VALUES ('movie', '7', 'Film', '/film-logo.png', '{"US":"PG"}')`); err != nil {
		t.Fatal(err)
	}
	lister := &listOf{items: []client.TMDBListItem{{Kind: "movie", ID: "7", Title: "Film"}}}
	s := NewTitleListsService(lister).WithMetadata(repository.NewMetadataRepository(db))
	ctx := context.Background()
	cin, err := s.InCinemas(ctx, "us")
	if err != nil {
		t.Fatal(err)
	}
	if it := cin.Items[0]; derefStr(it.LogoPath) != "/film-logo.png" || derefStr(it.Certification) != "PG" {
		t.Errorf("in cinemas item = %+v", it)
	}
	tr, err := s.Trending(ctx, "movie")
	if err != nil {
		t.Fatal(err)
	}
	if it := tr.Items[0]; derefStr(it.LogoPath) != "/film-logo.png" || it.Certification != nil {
		t.Errorf("trending item = %+v (no country, so no certification)", it)
	}
}

func TestSaveDetailsStoresCertificationsAndLogo(t *testing.T) {
	db := newTestDB(t)
	meta := repository.NewMetadataRepository(db)
	ctx := context.Background()
	d := &client.TMDBFullDetails{Kind: "tv", ID: "9", Title: "Nine", Certifications: map[string]string{"US": "TV-14"}, LogoPath: "/nine.png"}
	if err := meta.SaveDetails(ctx, d, false); err != nil {
		t.Fatal(err)
	}
	m, err := meta.Get(ctx, repository.TmdbRef{Kind: "tv", ID: "9"})
	if err != nil || m == nil {
		t.Fatalf("get: %v %v", m, err)
	}
	if m.Certifications["US"] != "TV-14" || derefStr(m.LogoPath) != "/nine.png" {
		t.Errorf("stored = %v / %v", m.Certifications, m.LogoPath)
	}
	// A refresh without them clears both (TMDB dropped them).
	d.Certifications, d.LogoPath = nil, ""
	if err := meta.SaveDetails(ctx, d, false); err != nil {
		t.Fatal(err)
	}
	if m, _ = meta.Get(ctx, repository.TmdbRef{Kind: "tv", ID: "9"}); m.Certifications != nil || m.LogoPath != nil {
		t.Errorf("after refresh = %v / %v", m.Certifications, m.LogoPath)
	}
}

type fakeLocalized struct {
	mu    sync.Mutex
	calls map[string]int
	by    map[string]*client.TMDBLocalized // "kind:id:lang"
}

func (f *fakeLocalized) Localized(_ context.Context, kind, id, lang string) (*client.TMDBLocalized, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.calls == nil {
		f.calls = map[string]int{}
	}
	key := kind + ":" + id + ":" + lang
	f.calls[key]++
	if v, ok := f.by[key]; ok {
		return v, nil
	}
	return &client.TMDBLocalized{}, nil
}

// A German chart: text from TMDB's German translation where it has one,
// English per field where not, and each row saying which.
func TestTitleFactsLocalizedChart(t *testing.T) {
	db := posterFixture(t)
	ctx := context.Background()
	if _, err := db.Exec(`
		UPDATE tmdb_titles SET title = 'Show', overview = 'A show.', logo_path = '/show-logo.png', details_fetched_at = '2026-10-01 00:00:00'
		WHERE tmdb_kind = 'tv' AND tmdb_id = '200';
		UPDATE tmdb_titles SET title = 'Special', overview = 'A special.', details_fetched_at = '2026-10-01 00:00:00'
		WHERE tmdb_kind = 'movie' AND tmdb_id = '100';
		UPDATE tmdb_titles SET title = 'Blank', details_fetched_at = '2026-10-01 00:00:00' WHERE tmdb_kind = 'tv' AND tmdb_id = '300'`); err != nil {
		t.Fatal(err)
	}
	src := &fakeLocalized{by: map[string]*client.TMDBLocalized{
		"tv:200:de-DE":    {Name: "Die Show", Overview: "Eine Serie.", LogoPath: "/show-de.png"},
		"movie:100:de-DE": {Name: "Das Special", Translated: true}, // no German overview, no German logo
		// A German translation with no title: the title is the same in German.
		"tv:300:de-DE": {Translated: true, DefaultName: "Blank", Overview: "Leer."},
	}}
	facts := NewTitleFactsService(repository.NewMetadataRepository(db), nil).WithTMDB(src)
	var queued [][]repository.TmdbRef
	facts.WithDetailsQueue(nil, func(_ context.Context, refs []repository.TmdbRef) error {
		queued = append(queued, refs)
		return nil
	})
	top := NewTop10ReadService(repository.NewFlixPatrolRepository(db)).WithMetadata(repository.NewMetadataRepository(db))
	get := func(lang string) map[string]Top10Result {
		out, err := top.GetTVShowsByProvider(ctx, Top10Query{CountryCode: "US", Provider: "netflix"})
		if err != nil {
			t.Fatal(err)
		}
		if err := facts.FillWith(ctx, out, FactsOptions{Language: lang}); err != nil {
			t.Fatal(err)
		}
		rows := map[string]Top10Result{}
		for _, it := range out.Items {
			rows[it.Slug] = it
		}
		return rows
	}

	rows := get("de-DE")
	show := rows["show"]
	if derefStr(show.LocalizedName) != "Die Show" || derefStr(show.Overview) != "Eine Serie." || derefStr(show.LogoPath) != "/show-de.png" ||
		derefStr(show.FactsLanguage) != "de-DE" || len(show.FactsFallback) != 0 || show.FactsStatus != nil {
		t.Errorf("show = %+v", show.TitleFacts)
	}
	sp := rows["special"]
	if derefStr(sp.LocalizedName) != "Das Special" || derefStr(sp.Overview) != "A special." || derefStr(sp.FactsLanguage) != "de-DE" ||
		strings.Join(sp.FactsFallback, ",") != "overview" {
		t.Errorf("special = %+v", sp.TitleFacts)
	}
	// Translated, same title in German: not a fallback.
	if b := rows["blank"]; derefStr(b.LocalizedName) != "Blank" || derefStr(b.FactsLanguage) != "de-DE" || b.FactsFallback != nil {
		t.Errorf("blank = %+v", b.TitleFacts)
	}
	// A row whose details aren't stored: pending, no text, and its fetch queued once.
	if b := rows["bare"]; derefStr(b.FactsStatus) != FactsPending || b.FactsLanguage != nil || b.TmdbKind != "tv" {
		t.Errorf("bare = %+v", b.TitleFacts)
	}
	if len(queued) != 1 || len(queued[0]) != 1 || queued[0][0].String() != "tv:400" {
		t.Errorf("queued = %v", queued)
	}
	// Cached per title and language; the pending row isn't queued again at once.
	get("de-DE")
	if src.calls["tv:200:de-DE"] != 1 || len(queued) != 1 {
		t.Errorf("calls %v, queued %v", src.calls, queued)
	}
	if src.calls["tv:400:de-DE"] != 0 {
		t.Error("a pending row was localized")
	}
	// No French translation at all: English, and said so.
	if fr := get("fr-FR")["show"]; derefStr(fr.LocalizedName) != "Show" || derefStr(fr.Overview) != "A show." ||
		derefStr(fr.FactsLanguage) != "en-US" || fr.FactsFallback != nil {
		t.Errorf("fr-FR = %+v", fr.TitleFacts)
	}
	// English asked: stored text, no TMDB request.
	if en := get("en-US")["show"]; derefStr(en.LocalizedName) != "Show" || derefStr(en.Overview) != "A show." || derefStr(en.FactsLanguage) != "en-US" {
		t.Errorf("en-US = %+v", en.TitleFacts)
	}
	// Without language= nothing new appears on a row with details.
	if plain := get("")["show"]; plain.LocalizedName != nil || plain.FactsLanguage != nil || plain.FactsStatus != nil || derefStr(plain.Overview) != "A show." {
		t.Errorf("plain = %+v", plain.TitleFacts)
	}
	for raw, want := range map[string]string{"de-de": "de-DE", "FR": "fr", " pt-br ": "pt-BR", "": ""} {
		if got, err := ParseLanguage(raw); err != nil || got != want {
			t.Errorf("ParseLanguage(%q) = %q, %v", raw, got, err)
		}
	}
	for _, bad := range []string{"german", "de_DE", "deu-DE", "de-DEU"} {
		if _, err := ParseLanguage(bad); err == nil {
			t.Errorf("ParseLanguage(%q) should fail", bad)
		}
	}
}

// include=ratings tells "no ratings exist" from "not fetched yet", and
// queues a fetch for the latter.
func TestTitleFactsRatingsStatus(t *testing.T) {
	db := posterFixture(t)
	ctx := context.Background()
	if _, err := db.Exec(`
		INSERT INTO title_ratings (tmdb_kind, tmdb_id, refreshed_at) VALUES ('tv', '200', '2026-10-03 00:00:00');
		INSERT INTO title_rating_sources (tmdb_kind, tmdb_id, provider, source, value, fetched_at)
		VALUES ('tv', '200', 'rottentomatoes', 'tomatoes', 91, '2026-10-03 00:00:00');
		INSERT INTO title_ratings (tmdb_kind, tmdb_id, refreshed_at) VALUES ('movie', '100', '2026-10-03 00:00:00')`); err != nil {
		t.Fatal(err)
	}
	meta := repository.NewMetadataRepository(db)
	ratings := &RatingsService{
		log: slog.New(slog.NewTextHandler(io.Discard, nil)), repo: repository.NewRatingsRepository(db),
		ttl: 12 * time.Hour, preferred: ProviderJustWatch,
		now: func() time.Time { return time.Date(2026, 10, 3, 12, 0, 0, 0, time.UTC) },
	}
	facts := NewTitleFactsService(meta, ratings)
	var fetched []string
	facts.ratingsQueue = func(refs []repository.TmdbRef) {
		for _, r := range refs {
			fetched = append(fetched, r.String())
		}
	}
	top := NewTop10ReadService(repository.NewFlixPatrolRepository(db)).WithMetadata(meta)
	get := func(withRatings bool) map[string]Top10Result {
		out, err := top.GetTVShowsByProvider(ctx, Top10Query{CountryCode: "US", Provider: "netflix"})
		if err != nil {
			t.Fatal(err)
		}
		if err := facts.FillWith(ctx, out, FactsOptions{Ratings: withRatings}); err != nil {
			t.Fatal(err)
		}
		rows := map[string]Top10Result{}
		for _, it := range out.Items {
			rows[it.Slug] = it
		}
		return rows
	}
	rows := get(true)
	for slug, want := range map[string]string{"show": RatingsOK, "special": RatingsNone, "blank": RatingsPending, "bare": RatingsPending} {
		if got := derefStr(rows[slug].RatingsStatus); got != want {
			t.Errorf("%s ratings_status = %q, want %q", slug, got, want)
		}
	}
	if rows["show"].Ratings == nil || rows["special"].Ratings != nil || rows["nomatch"].RatingsStatus != nil {
		t.Errorf("ratings: show %+v special %+v nomatch %v", rows["show"].Ratings, rows["special"].Ratings, rows["nomatch"].RatingsStatus)
	}
	sort.Strings(fetched)
	if strings.Join(fetched, ",") != "tv:300,tv:400" {
		t.Errorf("queued ratings = %v, want the two pending titles", fetched)
	}
	get(true)
	if len(fetched) != 2 {
		t.Errorf("pending ratings queued again at once: %v", fetched)
	}
	if rows := get(false); rows["show"].RatingsStatus != nil {
		t.Error("ratings_status without include=ratings")
	}
}

type failingLocalized struct{ calls int }

func (f *failingLocalized) Localized(context.Context, string, string, string) (*client.TMDBLocalized, error) {
	f.calls++
	return nil, errors.New("tmdb movie localized status 503")
}

// A TMDB outage is not asked again on every request.
func TestFactsLocalizerBacksOff(t *testing.T) {
	src := &failingLocalized{}
	now := time.Date(2026, 12, 8, 0, 0, 0, 0, time.UTC)
	l := NewFactsLocalizer(src)
	l.now = func() time.Time { return now }
	refs := []repository.TmdbRef{{Kind: "movie", ID: "1"}}
	for range 3 {
		if got := l.get(context.Background(), refs, "de-DE"); len(got) != 0 {
			t.Fatalf("got %v", got)
		}
	}
	if src.calls != 1 {
		t.Errorf("calls = %d, want 1 within the back-off", src.calls)
	}
	// Other titles aren't asked either while TMDB is failing.
	l.get(context.Background(), []repository.TmdbRef{{Kind: "movie", ID: "2"}}, "de-DE")
	if src.calls != 1 {
		t.Errorf("calls = %d, want none during the pause", src.calls)
	}
	now = now.Add(localizedFailedFor)
	l.get(context.Background(), refs, "de-DE")
	if src.calls != 2 {
		t.Errorf("calls = %d, want a retry after the back-off", src.calls)
	}
}
