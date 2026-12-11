package service

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/bugsbunny-25/metareel/internal/repository"
)

// digestNow is after 12:00 UTC: the current chart date is 2026-06-20, so
// the default window is 06-14..06-20 and the previous one 06-07..06-13.
var digestNow = time.Date(2026, 6, 20, 15, 0, 0, 0, time.UTC)

func newDigestTest(t *testing.T) (*DigestService, *sql.DB) {
	t.Helper()
	ctx := context.Background()
	db := newTestDB(t)
	titles := []seedTitle{
		{Slug: "alpha", Name: "Alpha", Kind: "movie", TmdbID: "1"},
		{Slug: "bravo", Name: "Bravo", Kind: "movie", TmdbID: "2"},
		{Slug: "charlie", Name: "Charlie", Kind: "tv_show", TmdbID: "3"},
		{Slug: "delta", Name: "Delta", Kind: "movie", TmdbID: "4"},
		{Slug: "echo", Name: "Echo", Kind: "movie", TmdbID: "5"},
		{Slug: "foxtrot", Name: "Foxtrot", Kind: "movie", TmdbID: "6"},
		{Slug: "golf", Name: "Golf", Kind: "movie", TmdbID: "7"},
	}
	var rankings []seedRanking
	add := func(slug, from, to, country, provider, category string, rank int64) {
		for d := day(from); !d.After(day(to)); d = d.AddDate(0, 0, 1) {
			rankings = append(rankings, seedRanking{slug, d.Format(time.DateOnly), country, provider, category, rank})
		}
	}
	// Netflix US movies.
	add("golf", "2026-06-06", "2026-06-06", "US", "netflix", "movies", 1) // before the data read: ignored
	add("alpha", "2026-06-07", "2026-06-13", "US", "netflix", "movies", 1)
	add("alpha", "2026-06-14", "2026-06-20", "US", "netflix", "movies", 2)
	add("bravo", "2026-06-07", "2026-06-13", "US", "netflix", "movies", 2)
	add("bravo", "2026-06-14", "2026-06-20", "US", "netflix", "movies", 1)
	add("delta", "2026-06-07", "2026-06-17", "US", "netflix", "movies", 3) // leaves after 06-17
	add("echo", "2026-06-18", "2026-06-20", "US", "netflix", "movies", 3)  // new
	// Netflix DE movies: Alpha on the last day only.
	add("alpha", "2026-06-20", "2026-06-20", "DE", "netflix", "movies", 1)
	// Disney+ US TV: Foxtrot (a movie special) before, Charlie new.
	add("foxtrot", "2026-06-10", "2026-06-10", "US", "disney", "tv_shows", 1)
	add("charlie", "2026-06-19", "2026-06-20", "US", "disney", "tv_shows", 1)
	seed(t, db, titles, rankings)

	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := db.ExecContext(ctx, q, args...); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	for _, m := range []struct{ kind, id, title, released string }{
		{"movie", "1", "Alpha", "2026-01-10"}, {"movie", "2", "Bravo", "2025-05-01"}, {"tv", "3", "Charlie", "2024-02-02"},
		{"movie", "4", "Delta", "2026-06-22"}, {"movie", "5", "Echo", "2026-06-16"}, {"tv", "9", "India", "2020-01-01"},
	} {
		exec(`INSERT INTO tmdb_titles (tmdb_kind, tmdb_id, title, release_date) VALUES (?, ?, ?, ?)
			ON CONFLICT(tmdb_kind, tmdb_id) DO UPDATE SET title = excluded.title, release_date = excluded.release_date`, m.kind, m.id, m.title, m.released)
	}
	// Availability: Bravo added to Disney+ in two countries, Alpha to
	// Netflix (two tiers, one title), Echo removed; a rental, an event
	// before the window and one after now are left out.
	for _, e := range []struct {
		kind, id, country, monetization string
		provider                        int64
		name, event, at                 string
	}{
		{"movie", "1", "US", "flatrate", 8, "Netflix", "added", "2026-06-15 10:00:00"},
		{"movie", "1", "US", "ads", 1796, "Netflix Standard with Ads", "added", "2026-06-15 10:00:00"},
		{"movie", "2", "US", "flatrate", 337, "Disney Plus", "added", "2026-06-16 08:00:00"},
		{"movie", "2", "DE", "flatrate", 337, "Disney Plus", "added", "2026-06-16 09:00:00"},
		{"movie", "5", "US", "flatrate", 8, "Netflix", "removed", "2026-06-18 07:00:00"},
		{"movie", "4", "US", "rent", 2, "Apple TV", "added", "2026-06-16 07:00:00"},
		{"tv", "3", "US", "flatrate", 337, "Disney Plus", "added", "2026-06-13 23:59:59"},
		{"tv", "3", "DE", "flatrate", 337, "Disney Plus", "added", "2026-06-20 16:00:00"},
	} {
		exec(`INSERT INTO watch_provider_events (tmdb_kind, tmdb_id, country, monetization, provider_id, provider_name, event, observed_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, e.kind, e.id, e.country, e.monetization, e.provider, e.name, e.event, e.at)
	}
	// Episodes: Charlie (Disney+) S1E5 and the S2 premiere, India (Netflix)
	// one episode; one after the range.
	exec(`INSERT INTO tmdb_watch_providers (tmdb_kind, tmdb_id, country, monetization, provider_id, provider_name) VALUES
		('tv', '3', 'US', 'flatrate', 337, 'Disney Plus'), ('tv', '9', 'US', 'flatrate', 8, 'Netflix')`)
	exec(`INSERT INTO tmdb_episodes (tmdb_id, season_number, episode_number, air_date) VALUES
		('3', 1, 5, '2026-06-15'), ('3', 2, 1, '2026-06-19'), ('9', 4, 3, '2026-06-16'), ('3', 2, 2, '2026-06-28')`)
	// Cinema: Delta opens wide after the window, Echo limited then wide in
	// it; Alpha's release is out of range.
	exec(`INSERT INTO tmdb_release_dates (tmdb_kind, tmdb_id, country, release_type, release_date) VALUES
		('movie', '4', 'US', 3, '2026-06-22'), ('movie', '5', 'US', 2, '2026-06-16'), ('movie', '5', 'US', 3, '2026-06-19'),
		('movie', '1', 'US', 3, '2026-07-10'), ('movie', '4', 'US', 4, '2026-06-20')`)

	analytics := repository.NewAnalyticsRepository(db)
	breakouts := NewBreakoutService(analytics)
	breakouts.now = func() time.Time { return digestNow }
	calendar := NewCalendarService(repository.NewEpisodesRepository(db))
	calendar.now = breakouts.now
	s := NewDigestService(DigestDeps{Charts: analytics, History: repository.NewHistoryRepository(db),
		ReleaseDates: repository.NewReleaseDatesRepository(db), Breakouts: breakouts, Calendar: calendar,
		Facts: NewTitleFactsService(repository.NewMetadataRepository(db), nil)})
	s.now = breakouts.now
	return s, db
}

func names[T interface{ digestName() string }](list []T) string {
	out := make([]string, len(list))
	for i, e := range list {
		out[i] = e.digestName()
	}
	return strings.Join(out, ",")
}

func (t DigestTitle) digestName() string { return t.Name }

func provider(t *testing.T, out *DigestResponse, slug string) DigestProvider {
	t.Helper()
	for _, p := range out.Charts {
		if p.Provider == slug {
			return p
		}
	}
	t.Fatalf("no %s in %+v", slug, out.Charts)
	return DigestProvider{}
}

func TestDigestDefaultWindow(t *testing.T) {
	s, _ := newDigestTest(t)
	out, err := s.Digest(context.Background(), DigestQuery{Country: "US"})
	if err != nil {
		t.Fatal(err)
	}
	if out.Since != "2026-06-14" || out.Until != "2026-06-20" || out.PreviousFrom != "2026-06-07" || out.PreviousTo != "2026-06-13" {
		t.Fatalf("window = %s..%s, previous %s..%s", out.Since, out.Until, out.PreviousFrom, out.PreviousTo)
	}
	if len(out.Charts) != 2 || out.Charts[0].Provider != "netflix" {
		t.Fatalf("charts = %+v", out.Charts)
	}
	nf := provider(t, out, "netflix")
	if got := names(nf.Top); got != "Bravo,Alpha,Delta,Echo" {
		t.Errorf("top = %s", got)
	}
	if got := names(nf.New); got != "Echo" || nf.New[0].FirstDate != "2026-06-18" {
		t.Errorf("new = %s (%+v)", got, nf.New)
	}
	if got := names(nf.Climbers); got != "Bravo" || nf.Climbers[0].PreviousPoints != 63 || nf.Climbers[0].Points != 70 {
		t.Errorf("climbers = %s (%+v)", got, nf.Climbers)
	}
	if got := names(nf.Left); got != "Delta" || nf.Left[0].LastDate != "2026-06-17" {
		t.Errorf("left = %s (%+v)", got, nf.Left)
	}
	lr := nf.LongestRunning
	if got := names(lr); got != "Bravo,Alpha,Echo" || lr[0].Streak != 14 || !lr[0].StreakAtLeast || lr[2].Streak != 3 || lr[2].StreakAtLeast {
		t.Errorf("longest running = %s (%+v)", got, lr)
	}
	if nf.Counts != (DigestProviderCounts{Titles: 4, New: 1, Climbers: 1, Left: 1}) || nf.ChartDays != 7 || nf.LastChartDate != "2026-06-20" {
		t.Errorf("netflix = %+v", nf)
	}
	// Titles carry the TMDB namespace get_title takes, and the year.
	if e := nf.New[0]; e.Kind != "movie" || e.TmdbID == nil || *e.TmdbID != "5" || e.Year == nil || *e.Year != 2026 {
		t.Errorf("echo = %+v", e.DigestTitle)
	}
	dp := provider(t, out, "disney")
	if got := names(dp.New); got != "Charlie" || dp.New[0].Kind != "tv" {
		t.Errorf("disney new = %s", got)
	}
	if len(dp.Top) != 1 || len(dp.Left) != 0 {
		t.Errorf("disney: Foxtrot charted only before the window: %+v", dp)
	}

	a := out.Availability
	if a == nil || a.AddedTotal != 2 || a.RemovedTotal != 1 || names(a.Added) != "Alpha,Bravo" || names(a.Removed) != "Echo" {
		t.Fatalf("availability = %+v", a)
	}
	if got := a.Added[0].Services; len(got) != 2 {
		t.Errorf("alpha's services = %v, want both Netflix tiers on one row", got)
	}
	if a.Added[0].CountryCodes != nil {
		t.Error("a country digest lists country codes")
	}

	r := out.Releases
	if r == nil || r.From != "2026-06-14" || r.To != "2026-06-27" {
		t.Fatalf("releases = %+v", r)
	}
	if r.EpisodesTotal != 3 || len(r.Episodes) != 3 || r.Episodes[0].AirDate != "2026-06-15" || !r.Episodes[2].Premiere {
		t.Errorf("episodes = %+v", r.Episodes)
	}
	if got := names(r.Cinema); got != "Echo,Delta" || r.Cinema[0].Release != "limited" || r.Cinema[0].Date != "2026-06-16" || r.Cinema[1].Release != "wide" {
		t.Errorf("cinema = %s (%+v)", got, r.Cinema)
	}
	if out.Truncated {
		t.Error("truncated with nothing cut")
	}
}

func TestDigestBoundariesAndFilters(t *testing.T) {
	s, _ := newDigestTest(t)
	ctx := context.Background()

	// A window ending 06-17: Delta is still on the chart, Echo not yet.
	until := day("2026-06-17")
	out, err := s.Digest(ctx, DigestQuery{Until: &until, Country: "US", Providers: []string{"netflix"}})
	if err != nil {
		t.Fatal(err)
	}
	nf := provider(t, out, "netflix")
	if out.Since != "2026-06-11" || len(out.Charts) != 1 || len(nf.Left) != 0 || len(nf.New) != 0 {
		t.Errorf("until 06-17: since %s, %+v", out.Since, nf)
	}
	if got := names(nf.LongestRunning); got != "Bravo,Alpha,Delta" {
		t.Errorf("longest running to 06-17 = %s", got)
	}
	// Availability is cut at the end of until: Echo's removal (06-18) is out.
	if a := out.Availability; a.RemovedTotal != 0 || a.AddedTotal != 1 || names(a.Added) != "Alpha" {
		t.Errorf("availability to 06-17 for netflix = %+v", a)
	}

	// One day.
	since := day("2026-06-20")
	out, err = s.Digest(ctx, DigestQuery{Since: &since, Until: &since, Country: "US"})
	if err != nil {
		t.Fatal(err)
	}
	if out.PreviousFrom != "2026-06-19" || out.PreviousTo != "2026-06-19" || provider(t, out, "netflix").ChartDays != 1 {
		t.Errorf("one day: %+v", out)
	}

	// A country: Germany's chart starts on 06-20, so with nothing to
	// compare with nothing is "new"; Disney+ has no German chart.
	out, err = s.Digest(ctx, DigestQuery{Country: "de"})
	if err != nil {
		t.Fatal(err)
	}
	if de := provider(t, out, "netflix"); len(out.Charts) != 1 || names(de.Top) != "Alpha" || de.Counts.New != 0 || *out.Country != "DE" {
		t.Errorf("DE = %+v", out.Charts)
	}
	if a := out.Availability; a.AddedTotal != 1 || names(a.Added) != "Bravo" {
		t.Errorf("DE availability = %+v (Charlie's DE event is after now)", a)
	}

	// Providers narrow charts, availability and episodes.
	out, err = s.Digest(ctx, DigestQuery{Country: "US", Providers: []string{"disney"}})
	if err != nil {
		t.Fatal(err)
	}
	if len(out.Charts) != 1 || out.Charts[0].Provider != "disney" {
		t.Errorf("disney charts = %+v", out.Charts)
	}
	if a := out.Availability; names(a.Added) != "Bravo" || a.RemovedTotal != 0 {
		t.Errorf("disney availability = %+v", a)
	}
	if e := out.Releases.Episodes; out.Releases.EpisodesTotal != 2 || names(e) != "Charlie,Charlie" {
		t.Errorf("disney episodes = %+v", e)
	}

	// Worldwide: no releases (they need a country), country codes listed.
	out, err = s.Digest(ctx, DigestQuery{})
	if err != nil {
		t.Fatal(err)
	}
	if out.Releases != nil || !strings.Contains(strings.Join(out.Notes, ";"), "give a country") {
		t.Errorf("worldwide releases = %+v, notes %v", out.Releases, out.Notes)
	}
	nf = provider(t, out, "netflix")
	if nf.Countries != 2 || nf.Top[0].Name != "Alpha" || nf.Top[0].Countries != 2 {
		t.Errorf("worldwide netflix = %+v", nf)
	}
	if a := out.Availability; names(a.Added) != "Bravo,Alpha" || strings.Join(a.Added[0].CountryCodes, ",") != "DE,US" {
		t.Errorf("worldwide availability (most countries first) = %+v", a.Added)
	}

	// limit cuts lists and says so.
	out, err = s.Digest(ctx, DigestQuery{Country: "US", Limit: 1})
	if err != nil {
		t.Fatal(err)
	}
	nf = provider(t, out, "netflix")
	if len(nf.Top) != 1 || nf.Counts.Titles != 4 || !out.Truncated || len(out.Releases.Episodes) != 1 || !out.Releases.Episodes[0].Premiere {
		t.Errorf("limit 1: top %d, counts %+v, truncated %v, episodes %+v", len(nf.Top), nf.Counts, out.Truncated, out.Releases.Episodes)
	}
}

func TestDigestEmptyWindow(t *testing.T) {
	s, _ := newDigestTest(t)
	since, until := day("2026-03-01"), day("2026-03-07")
	out, err := s.Digest(context.Background(), DigestQuery{Since: &since, Until: &until, Country: "US"})
	if err != nil {
		t.Fatal(err)
	}
	if len(out.Charts) != 0 || len(out.Breakouts) != 0 || out.Availability.AddedTotal != 0 || out.Releases.EpisodesTotal != 0 || len(out.Releases.Cinema) != 0 {
		t.Errorf("empty window = %+v", out)
	}
	if out.Charts == nil || out.Availability.Added == nil || out.Releases.Episodes == nil {
		t.Error("empty lists must be [] in JSON, not null")
	}
}

func TestDigestValidation(t *testing.T) {
	s, _ := newDigestTest(t)
	tomorrow, d1, d2, far := day("2026-06-21"), day("2026-06-10"), day("2026-06-05"), day("2026-04-01")
	for _, q := range []DigestQuery{
		{Until: &tomorrow},
		{Since: &d1, Until: &d2},
		{Since: &far},
		{Country: "ZZ"},
		{Providers: []string{"Net flix"}},
		{Providers: strings.Split("a,b,c,d,e,f,g,h,i,j,k", ",")},
		{Services: []string{"netflix"}},
		{Country: "US", Services: []string{"a", "b", "c", "d"}},
		{Limit: 26},
		{Limit: -1},
	} {
		var v *ValidationError
		if _, err := s.Digest(context.Background(), q); !errors.As(err, &v) {
			t.Errorf("Digest(%+v) error = %v, want a validation error", q, err)
		}
	}
	// Live lists without JustWatch: a note, not an error.
	out, err := s.Digest(context.Background(), DigestQuery{Country: "US", Services: []string{"netflix"}})
	if err != nil || !strings.Contains(strings.Join(out.Notes, ";"), "not available") {
		t.Errorf("services without JustWatch: %v, notes %v", err, out.Notes)
	}
}

// TestDigestLargeDatabase: a worldwide 31-day digest over a database the
// size of a busy instance (every chart of 60 countries, 4 services, both
// categories, 62 days: about 300k rows) stays far inside the request
// deadline.
func TestDigestLargeDatabase(t *testing.T) {
	ctx := context.Background()
	db := newTestDB(t)
	const titles = 400
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	for i := 1; i <= titles; i++ {
		kind := "movie"
		if i%2 == 0 {
			kind = "tv_show"
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO titles (id, slug, name, kind, tmdb_id) VALUES (?, ?, ?, ?, ?)`,
			i, fmt.Sprintf("t-%d", i), fmt.Sprintf("Title %d", i), kind, fmt.Sprint(i)); err != nil {
			t.Fatal(err)
		}
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	countries := []string{"US", "GB", "DE", "FR", "ES", "IT", "BR", "MX", "CA", "AU", "JP", "KR", "IN", "NL", "SE", "NO", "DK", "FI", "PL", "PT",
		"AR", "CL", "CO", "PE", "TR", "GR", "AT", "CH", "BE", "IE", "NZ", "ZA", "SG", "MY", "PH", "TH", "ID", "VN", "TW", "HK",
		"CZ", "HU", "RO", "BG", "HR", "SK", "SI", "LT", "LV", "EE", "IL", "AE", "SA", "EG", "MA", "NG", "KE", "UA", "IS", "LU"}
	if raceEnabled {
		countries = countries[:15] // about 75k rows: the race detector is ~20x slower
	}
	var cv []string
	for i, c := range countries {
		cv = append(cv, fmt.Sprintf("(%d, '%s')", i, c))
	}
	start := digestNow.Truncate(24*time.Hour).AddDate(0, 0, -61)
	// Every chart of every day, generated in SQL (one statement). Titles
	// drift through the charts: each chart shows a window of the catalogue
	// that moves every few days.
	res, err := db.ExecContext(ctx, fmt.Sprintf(`
		WITH RECURSIVE days(d) AS (SELECT 0 UNION ALL SELECT d + 1 FROM days WHERE d < 61),
		ranks(r) AS (SELECT 1 UNION ALL SELECT r + 1 FROM ranks WHERE r < 10),
		countries(ci, code) AS (VALUES %s),
		providers(pi, slug) AS (VALUES (0, 'netflix'), (1, 'disney'), (2, 'amazon-prime'), (3, 'hbo-max')),
		categories(cat) AS (VALUES ('movies'), ('tv_shows'))
		INSERT INTO rankings (title_id, ranked_on, country, streaming_provider, category, rank)
		SELECT ((ci * 7 + pi * 31 + d / 3 + r * 13) %% %d) + 1, date(?, '+' || d || ' days'), code, slug, cat, r
		FROM days, ranks, countries, providers, categories`, strings.Join(cv, ", "), titles), start.Format(time.DateOnly))
	if err != nil {
		t.Fatal(err)
	}
	rows, _ := res.RowsAffected()
	analytics := repository.NewAnalyticsRepository(db)
	breakouts := NewBreakoutService(analytics)
	breakouts.now = func() time.Time { return digestNow }
	s := NewDigestService(DigestDeps{Charts: analytics, History: repository.NewHistoryRepository(db), Breakouts: breakouts,
		Facts: NewTitleFactsService(repository.NewMetadataRepository(db), nil)})
	s.now = breakouts.now
	since := digestNow.Truncate(24*time.Hour).AddDate(0, 0, -30)

	// The server's write timeout is 15 s; the digest must leave most of it.
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	t0 := time.Now()
	out, err := s.Digest(ctx, DigestQuery{Since: &since, Limit: 25})
	elapsed := time.Since(t0)
	if err != nil {
		t.Fatalf("digest over %d rows: %v", rows, err)
	}
	if len(out.Charts) != 4 || len(out.Charts[0].Top) != 25 {
		t.Fatalf("charts = %d providers", len(out.Charts))
	}
	t.Logf("worldwide 31-day digest over %d chart rows: %s", rows, elapsed)
	if !raceEnabled && elapsed > 5*time.Second {
		t.Errorf("digest took %s, want well under the 15 s deadline", elapsed)
	}
}
