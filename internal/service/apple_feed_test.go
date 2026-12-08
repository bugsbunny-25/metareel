package service

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/PuerkitoBio/goquery"

	"github.com/bugsbunny-25/metareel/internal/client"
	"github.com/bugsbunny-25/metareel/internal/repository"
	"github.com/bugsbunny-25/metareel/internal/scraper/flixpatrol"
)

// Apple's US top movies feed and FlixPatrol's Apple TV Store chart, both of
// 2026-12-07 (read a few hours apart, so ranks 6-10 differ).
var (
	dec7Feed = []client.ITunesMovie{
		fm(1, "6829126960", "You Can See Everything", "2026-10-16"),
		fm(2, "1801", "The Odyssey (2026)", "2026-07-17"),
		fm(3, "1802", "Spider-Man: Brand New Day", "2026-07-31"),
		fm(4, "1803", "Heart of the Beast", "2026-09-25"),
		fm(5, "1804", "Street Fighter", "2026-10-16"),
		fm(6, "1440766431", "Illumination Presents: Dr. Seuss' The Grinch", "2018-11-09"),
		fm(7, "1805", "Rudolph the Red-Nosed Reindeer", "2016-06-07"),
		fm(8, "271743745", "Dr. Seuss' How the Grinch Stole Christmas", "2000-11-17"),
		fm(9, "1806", "Primetime", "2026-09-25"),
		fm(10, "1807", "Whalefall", "2026-10-14"),
		fm(11, "1808", "Verity", "2026-10-02"),
		fm(12, "1809", "Resident Evil (2026)", "2026-09-18"),
	}
	dec7Chart = []flixpatrol.Entry{
		{Rank: 1, Name: "You Can See Everything", Slug: "you-can-see-everything", TitleKind: flixpatrol.TitleKindMovie},
		{Rank: 2, Name: "The Odyssey", Slug: "the-odyssey-2026", TitleKind: flixpatrol.TitleKindMovie},
		{Rank: 3, Name: "Spider-Man: Brand New Day", Slug: "spider-man-brand-new-day", TitleKind: flixpatrol.TitleKindMovie},
		{Rank: 4, Name: "Heart of the Beast", Slug: "heart-of-the-beast", TitleKind: flixpatrol.TitleKindMovie},
		{Rank: 5, Name: "Street Fighter", Slug: "street-fighter-2026", TitleKind: flixpatrol.TitleKindMovie},
		{Rank: 6, Name: "The Grinch", Slug: "the-grinch", TitleKind: flixpatrol.TitleKindMovie},
		{Rank: 7, Name: "The Grinch", Slug: "the-grinch", TitleKind: flixpatrol.TitleKindMovie},
		{Rank: 8, Name: "Primetime", Slug: "primetime", TitleKind: flixpatrol.TitleKindMovie},
		{Rank: 9, Name: "Whalefall", Slug: "whalefall", TitleKind: flixpatrol.TitleKindMovie},
		{Rank: 10, Name: "Rudolph the Red-Nosed Reindeer", Slug: "rudolph-the-red-nosed-reindeer", TitleKind: flixpatrol.TitleKindMovie},
	}
)

func slugsOf(entries []flixpatrol.Entry) []string {
	out := make([]string, len(entries))
	for i, e := range entries {
		out[i] = e.Slug
	}
	return out
}

func TestAlignAppleChart(t *testing.T) {
	withChange := func(rank int, slug, name string) []flixpatrol.Entry {
		out := append([]flixpatrol.Entry(nil), dec7Chart...)
		out[rank-1].Slug, out[rank-1].Name = slug, name
		return out
	}
	tests := []struct {
		name    string
		chart   []flixpatrol.Entry
		feed    []client.ITunesMovie
		years   knownYears
		want    []flixpatrol.Entry
		reasons []string
	}{
		{
			name:  "repeated title, years unknown: the better name fit keeps it",
			chart: dec7Chart, feed: dec7Feed, years: knownYears{},
			want:    withChange(7, "itunes-id271743745-2000", "Dr. Seuss' How the Grinch Stole Christmas"),
			reasons: []string{"repeated"},
		},
		{
			name:  "repeated title matched to the 2000 film: the 2018 row is split off",
			chart: dec7Chart, feed: dec7Feed, years: knownYears{"the-grinch": 2000},
			want:    withChange(6, "itunes-id1440766431-2018", "Illumination Presents: Dr. Seuss' The Grinch"),
			reasons: []string{"year"},
		},
		{
			name:  "wrong edition: slug year far from Apple's",
			chart: append(append([]flixpatrol.Entry(nil), dec7Chart[:9]...), flixpatrol.Entry{Rank: 10, Name: "Resident Evil", Slug: "resident-evil-2002", TitleKind: flixpatrol.TitleKindMovie}),
			feed:  dec7Feed, years: knownYears{"resident-evil-2002": 2002, "the-grinch": 2018},
			want: func() []flixpatrol.Entry {
				out := withChange(7, "itunes-id271743745-2000", "Dr. Seuss' How the Grinch Stole Christmas")
				out[9] = flixpatrol.Entry{Rank: 10, Name: "Resident Evil (2026)", Slug: "itunes-id1809-2026", TitleKind: flixpatrol.TitleKindMovie}
				return out
			}(),
			reasons: []string{"year", "year"},
		},
		{
			name:  "year within a year of Apple's is the same film",
			chart: dec7Chart[:2], feed: dec7Feed, years: knownYears{"the-odyssey-2026": 2025},
			want: dec7Chart[:2],
		},
		{
			name:  "Apple lists the same film twice: left as FlixPatrol has it",
			chart: []flixpatrol.Entry{{Rank: 1, Name: "Elf", Slug: "elf", TitleKind: flixpatrol.TitleKindMovie}, {Rank: 2, Name: "Elf", Slug: "elf", TitleKind: flixpatrol.TitleKindMovie}},
			feed:  []client.ITunesMovie{fm(1, "1", "Elf", "2003-11-07"), fm(2, "2", "Elf", "2003-11-07")},
			years: knownYears{},
			want:  []flixpatrol.Entry{{Rank: 1, Name: "Elf", Slug: "elf", TitleKind: flixpatrol.TitleKindMovie}, {Rank: 2, Name: "Elf", Slug: "elf", TitleKind: flixpatrol.TitleKindMovie}},
		},
		{
			name:  "nothing to line up with: unchanged",
			chart: dec7Chart, feed: []client.ITunesMovie{fm(1, "9", "Something Else", "2020-01-01")}, years: knownYears{"the-grinch": 2000},
			want: dec7Chart,
		},
		{
			name:  "far apart in rank: not lined up",
			chart: dec7Chart[5:7], feed: []client.ITunesMovie{fm(20, "271743745", "Dr. Seuss' How the Grinch Stole Christmas", "2000-11-17")}, years: knownYears{"the-grinch": 2018},
			want: dec7Chart[5:7],
		},
		{name: "empty feed", chart: dec7Chart, feed: nil, years: knownYears{}, want: dec7Chart},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			before := strings.Join(slugsOf(tc.chart), ",")
			got, fixes := alignAppleChart(tc.chart, tc.feed, tc.years)
			if strings.Join(slugsOf(tc.chart), ",") != before {
				t.Fatal("input entries were modified")
			}
			if len(got) != len(tc.want) {
				t.Fatalf("got %d rows, want %d", len(got), len(tc.want))
			}
			for i := range got {
				if got[i] != tc.want[i] {
					t.Errorf("row %d = %+v, want %+v", i+1, got[i], tc.want[i])
				}
			}
			var reasons []string
			for _, f := range fixes {
				reasons = append(reasons, f.Reason)
				if f.describe() == "" {
					t.Error("empty description")
				}
			}
			if strings.Join(reasons, ",") != strings.Join(tc.reasons, ",") {
				t.Errorf("reasons = %v, want %v", reasons, tc.reasons)
			}
		})
	}
}

func TestNameWords(t *testing.T) {
	if got := strings.Join(nameWords("Dr. Seuss' How the Grinch & Café: Part II"), " "); got != "dr seuss how the grinch and cafe part ii" {
		t.Errorf("nameWords = %q", got)
	}
	if wordFit(nameWords("The Grinch"), nameWords("Rudolph the Red-Nosed Reindeer")) != 0 {
		t.Error("unrelated names fit")
	}
}

func TestFeedTitleSlug(t *testing.T) {
	for _, tc := range []struct {
		id   string
		year int
		want string
	}{{"271743745", 2000, "itunes-id271743745-2000"}, {"12", 0, "itunes-id12"}, {"x1", 2000, ""}, {"", 2000, ""}} {
		got := flixpatrol.FeedTitleSlug(tc.id, tc.year)
		if got != tc.want {
			t.Errorf("FeedTitleSlug(%q, %d) = %q, want %q", tc.id, tc.year, got, tc.want)
		}
		if got != "" && !flixpatrol.IsFeedTitleSlug(got) {
			t.Errorf("IsFeedTitleSlug(%q) = false", got)
		}
	}
	if flixpatrol.YearFromSlug("itunes-id271743745-2000") != 2000 {
		t.Error("YearFromSlug does not read a feed slug's year")
	}
	if flixpatrol.IsFeedTitleSlug("itunes-the-movie") || flixpatrol.IsFeedTitleSlug("the-grinch") {
		t.Error("FlixPatrol slug taken for a feed slug")
	}
}

// fakeAppleFeed serves a fixed feed or fails.
type fakeAppleFeed struct {
	feed  []client.ITunesMovie
	err   error
	panic bool
	hang  bool
	calls int
}

func (f *fakeAppleFeed) TopMovies(ctx context.Context, country string, limit int) ([]client.ITunesMovie, error) {
	f.calls++
	switch {
	case f.panic:
		panic("feed exploded")
	case f.hang:
		<-ctx.Done()
		return nil, ctx.Err()
	}
	return f.feed, f.err
}

// The scrape of an Apple TV Store chart with the feed working, failing,
// panicking, or for a day the feed doesn't cover.
func TestFlixPatrolJobAppleFeed(t *testing.T) {
	html, err := os.ReadFile("../scraper/flixpatrol/testdata/itunes_united_states_2026-12-07.html")
	if err != nil {
		t.Fatal(err)
	}
	target := []FlixPatrolScrapeTarget{{CountrySlug: "united-states", Provider: flixpatrol.ProviderAppleTVStore}}
	run := func(t *testing.T, feed *fakeAppleFeed, opts FlixPatrolRunOptions) (*ScrapeReport, *repository.FlixPatrolRepository, []string) {
		t.Helper()
		job, f, repo := newJobFixture(t, map[string]bool{"/itunes/united-states/": true})
		f.html = string(html)
		if feed != nil {
			job.WithAppleFeed(feed)
			job.appleFeedTimeout = 200 * time.Millisecond
		}
		var logs []string
		opts.RunLog = func(level, msg string) { logs = append(logs, level+": "+msg) }
		rep, err := job.Run(context.Background(), target, opts)
		if err != nil {
			t.Fatal(err)
		}
		if len(rep.Results) == 0 {
			t.Fatal("no results")
		}
		return rep, repo, logs
	}
	chartSlugs := func(t *testing.T, repo *repository.FlixPatrolRepository, date string) []string {
		t.Helper()
		items, err := repo.ListTop10ByProvider(context.Background(), ptrTime(day(date)), "US", "itunes", "movies")
		if err != nil {
			t.Fatal(err)
		}
		var out []string
		for _, it := range items {
			out = append(out, it.Slug)
		}
		return out
	}
	const today = "2026-04-28" // the fixture job's current chart date
	fpSlugs := strings.Join(slugsOf(func() []flixpatrol.Entry {
		out := append([]flixpatrol.Entry(nil), dec7Chart...)
		return out
	}()), ",")

	t.Run("fixes the repeated title, keeps FlixPatrol's signature", func(t *testing.T) {
		feed := &fakeAppleFeed{feed: dec7Feed}
		rep, repo, logs := run(t, feed, FlixPatrolRunOptions{})
		res := rep.Results[len(rep.Results)-1]
		if res.Status != TargetSucceeded || res.FeedFixes != 1 {
			t.Fatalf("result = %+v", res)
		}
		got := chartSlugs(t, repo, today)
		if got[6] != "itunes-id271743745-2000" || got[5] != "the-grinch" {
			t.Fatalf("chart = %v", got)
		}
		title, err := repo.GetTitleBySlug(context.Background(), "itunes-id271743745-2000")
		if err != nil || title == nil || title.Name != "Dr. Seuss' How the Grinch Stole Christmas" || title.Kind != "movie" {
			t.Fatalf("feed title = %+v, %v", title, err)
		}
		snap, err := repo.ChartSnapshotsForDate(context.Background(), day(today), "US", "itunes")
		if err != nil {
			t.Fatal(err)
		}
		if want := repository.ChartSignature(chartEntries(dec7Chart, nil)); snap["movies"].Signature != want {
			t.Errorf("signature = %q, want FlixPatrol's %q", snap["movies"].Signature, want)
		}
		if !strings.Contains(strings.Join(logs, "\n"), "repeats FlixPatrol's the-grinch title") {
			t.Errorf("run log = %v", logs)
		}
	})

	for name, feed := range map[string]*fakeAppleFeed{
		"feed error":   {err: errors.New("itunes rss us: status 503")},
		"feed panics":  {panic: true},
		"empty feed":   {feed: []client.ITunesMovie{}},
		"feed missing": nil,
	} {
		t.Run(name+": FlixPatrol's chart stored, run succeeds", func(t *testing.T) {
			rep, repo, logs := run(t, feed, FlixPatrolRunOptions{})
			res := rep.Results[len(rep.Results)-1]
			if res.Status != TargetSucceeded || res.FeedFixes != 0 {
				t.Fatalf("result = %+v", res)
			}
			if got := strings.Join(chartSlugs(t, repo, today), ","); got != fpSlugs {
				t.Fatalf("chart = %s", got)
			}
			if feed != nil && feed.calls != 1 {
				t.Errorf("feed calls = %d", feed.calls)
			}
			if feed != nil && !strings.Contains(strings.Join(logs, "\n"), "FlixPatrol's chart kept as is") {
				t.Errorf("run log = %v", logs)
			}
		})
	}

	t.Run("feed hangs: gives up after the timeout", func(t *testing.T) {
		start := time.Now()
		rep, _, _ := run(t, &fakeAppleFeed{hang: true}, FlixPatrolRunOptions{})
		if rep.Results[len(rep.Results)-1].Status != TargetSucceeded {
			t.Fatalf("results = %+v", rep.Results)
		}
		if d := time.Since(start); d > 5*time.Second {
			t.Errorf("took %s", d)
		}
	})

	t.Run("past days are not checked (the feed only has today)", func(t *testing.T) {
		feed := &fakeAppleFeed{feed: dec7Feed}
		rep, repo, _ := run(t, feed, FlixPatrolRunOptions{Dates: []time.Time{day("2026-04-20")}})
		if rep.Results[0].Status != TargetSucceeded || feed.calls != 0 {
			t.Fatalf("results = %+v, feed calls = %d", rep.Results, feed.calls)
		}
		if got := strings.Join(chartSlugs(t, repo, "2026-04-20"), ","); got != fpSlugs {
			t.Fatalf("chart = %s", got)
		}
	})
}

func ptrTime(t time.Time) *time.Time { return &t }

// fm is one feed row.
func fm(rank int, appleID, name, released string) client.ITunesMovie {
	return client.ITunesMovie{Rank: rank, AppleID: appleID, Name: name, ReleaseDate: released}
}

// pageFetcher records the FlixPatrol pages asked for and fails them all.
type pageFetcher struct{ urls []string }

func (f *pageFetcher) Fetch(_ context.Context, pageURL, _ string, _ bool) (*goquery.Document, error) {
	f.urls = append(f.urls, pageURL)
	return nil, errors.New("unexpected status 404")
}

// Matching a feed title doesn't ask FlixPatrol for a page it doesn't have.
func TestEnrichSkipsFlixPatrolPageForFeedTitles(t *testing.T) {
	ctx := context.Background()
	db := newTestDB(t)
	repo := repository.NewFlixPatrolRepository(db)
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	var ids []int64
	for _, slug := range []string{"itunes-id271743745-2000", "the-grinch"} {
		title, err := repo.EnsureTitle(ctx, slug, "The Grinch", "movie")
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, title.ID)
	}
	f := &pageFetcher{}
	enricher := NewTitleEnricher(log, repo, NewMappingWriter(log, repository.NewMappingRepository(db)), NewTitleMatcher(log, f, nil, nil, nil), nil)
	if _, err := enricher.Run(ctx, EnrichOptions{TitleIDs: ids}); err != nil {
		t.Fatal(err)
	}
	if len(f.urls) != 1 || !strings.Contains(f.urls[0], "/title/the-grinch/") {
		t.Fatalf("FlixPatrol pages fetched = %v, want only the-grinch's", f.urls)
	}
}
