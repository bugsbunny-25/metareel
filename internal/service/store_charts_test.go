package service

import (
	"context"
	"os"
	"testing"

	"github.com/bugsbunny-25/metareel/internal/repository"
	"github.com/bugsbunny-25/metareel/internal/scraper/flixpatrol"
)

// Store (buy / rent) charts are read by name only: reads across services
// and the streaming-arrival evidence leave them out.
func TestStoreChartsStayOutOfStreamingReads(t *testing.T) {
	ctx := context.Background()
	db := newTestDB(t)
	repo := repository.NewFlixPatrolRepository(db)

	odyssey, err := repo.EnsureTitle(ctx, "the-odyssey-2026", "The Odyssey", "movie")
	if err != nil {
		t.Fatal(err)
	}
	other, err := repo.EnsureTitle(ctx, "apex-2026", "Apex", "movie")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `UPDATE titles SET tmdb_id = CASE id WHEN ? THEN '1001' ELSE '1002' END`, odyssey.ID); err != nil {
		t.Fatal(err)
	}
	// The same title twice in one store chart (FlixPatrol links two films
	// to one page) is stored at both ranks.
	for _, c := range []repository.ChartWrite{
		{Country: "US", StreamingProvider: "itunes", Entries: []repository.ChartEntry{
			{TitleID: odyssey.ID, Slug: odyssey.Slug, Rank: 1}, {TitleID: odyssey.ID, Slug: odyssey.Slug, Rank: 2}}},
		{Country: "US", StreamingProvider: "netflix", Entries: []repository.ChartEntry{{TitleID: other.ID, Slug: other.Slug, Rank: 1}}},
	} {
		c.RankedOn, c.Category, c.Source = day("2026-12-07"), "movies", "flixpatrol"
		if err := repo.SaveChart(ctx, c); err != nil {
			t.Fatal(err)
		}
	}

	analytics := repository.NewAnalyticsRepository(db)
	providers := func(f repository.ChartEntryFilter) map[string]int {
		t.Helper()
		f.From, f.To = day("2026-12-01"), day("2026-12-31")
		rows, err := analytics.ChartEntries(ctx, f)
		if err != nil {
			t.Fatal(err)
		}
		out := map[string]int{}
		for _, r := range rows {
			out[r.Provider]++
		}
		return out
	}
	if got := providers(repository.ChartEntryFilter{}); got["itunes"] != 0 || got["netflix"] != 1 {
		t.Errorf("all services = %v, want netflix only", got)
	}
	if got := providers(repository.ChartEntryFilter{Provider: "itunes"}); got["itunes"] != 2 {
		t.Errorf("itunes by name = %v, want 2 rows", got)
	}

	all, err := repo.ListTop10AllProviders(ctx, nil, "US", "movies")
	if err != nil {
		t.Fatal(err)
	}
	for _, it := range all {
		if flixpatrol.IsStore(flixpatrol.Provider(it.StreamingProvider)) {
			t.Errorf("all-providers Top 10 has store row %+v", it)
		}
	}
	store, err := repo.ListTop10ByProvider(ctx, nil, "US", "itunes", "movies")
	if err != nil {
		t.Fatal(err)
	}
	if len(store) != 2 || store[0].Slug != "the-odyssey-2026" || store[1].Rank != 2 {
		t.Errorf("itunes Top 10 = %+v", store)
	}

	first, err := repository.NewReleaseDatesRepository(db).FirstMovieCharts(ctx, "US", []string{"1001", "1002"})
	if err != nil {
		t.Fatal(err)
	}
	if len(first) != 1 || first[0].Provider != "netflix" {
		t.Errorf("first streaming charts = %+v, want the netflix one only", first)
	}
}

func TestProviderKind(t *testing.T) {
	for slug, want := range map[string]string{"itunes": "store", "amazon": "streaming", "amazon-prime": "streaming", "netflix": "streaming"} {
		if got := ProviderKind(slug); got != want {
			t.Errorf("ProviderKind(%s) = %s, want %s", slug, got, want)
		}
	}
}

// A store target stores only its movies chart.
func TestFlixPatrolJobStoreChartMoviesOnly(t *testing.T) {
	job, f, repo := newJobFixture(t, map[string]bool{"/itunes/united-states/": true})
	html, err := os.ReadFile("../scraper/flixpatrol/testdata/itunes_united_states_2026-12-07.html")
	if err != nil {
		t.Fatal(err)
	}
	f.html = string(html)
	rep, err := job.Run(context.Background(), []FlixPatrolScrapeTarget{{CountrySlug: "united-states", Provider: flixpatrol.ProviderAppleTVStore}}, FlixPatrolRunOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if len(rep.Results) != 1 || rep.Results[0].Status != TargetSucceeded || rep.Results[0].Movies != 10 || rep.Results[0].TVShows != 0 {
		t.Fatalf("results = %+v", rep.Results)
	}
	snaps, err := repo.ChartSnapshotsForDate(context.Background(), day("2026-04-28"), "US", "itunes")
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := snaps["movies"]; !ok || len(snaps) != 1 {
		t.Fatalf("stored charts = %v, want movies only", snaps)
	}
}
