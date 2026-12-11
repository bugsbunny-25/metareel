package mcpserver

import (
	"context"
	"database/sql"
	"encoding/json"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/bugsbunny-25/metareel/internal/repository"
	"github.com/bugsbunny-25/metareel/internal/repository/repotest"
	"github.com/bugsbunny-25/metareel/internal/scraper/flixpatrol"
	"github.com/bugsbunny-25/metareel/internal/service"
)

type testEnv struct {
	srv    *Server
	db     *sql.DB
	keys   *service.APIKeyService
	apiKey string
	today  string // the current chart date
}

// newTestEnv builds the server over a migrated test database with two
// charting titles, like the server wires it (no upstream clients).
func newTestEnv(t *testing.T) testEnv {
	t.Helper()
	ctx := context.Background()
	dir, err := os.MkdirTemp("", "metareel-mcp-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	db := repotest.Open(t, "../../db/migrations", filepath.Join(dir, "test.db"))
	log := slog.New(slog.NewTextHandler(io.Discard, nil))

	keys := service.NewAPIKeyService(log, repository.NewAPIKeyRepository(db))
	if err := keys.Load(ctx); err != nil {
		t.Fatal(err)
	}
	key, err := keys.Create(ctx, "agent")
	if err != nil {
		t.Fatal(err)
	}

	today := flixpatrol.EffectiveTop10Date(time.Now()).Format(time.DateOnly)
	yesterday := flixpatrol.EffectiveTop10Date(time.Now()).AddDate(0, 0, -1).Format(time.DateOnly)
	if _, err := db.ExecContext(ctx, `INSERT INTO titles (id, slug, name, kind, tmdb_id) VALUES
		(1, 'inception-2010', 'Inception', 'movie', '27205'), (2, 'heat-1995', 'Heat', 'movie', '949')`); err != nil {
		t.Fatalf("seed titles: %v", err)
	}
	flixRepo := repository.NewFlixPatrolRepository(db)
	for _, c := range []struct {
		date, country string
		order         []int64
	}{{yesterday, "US", []int64{2, 1}}, {today, "US", []int64{1, 2}}, {today, "DE", []int64{1}}} {
		var entries []repository.ChartEntry
		for i, id := range c.order {
			entries = append(entries, repository.ChartEntry{TitleID: id, Rank: int64(i + 1)})
		}
		d, _ := time.Parse(time.DateOnly, c.date)
		if err := flixRepo.SaveChart(ctx, repository.ChartWrite{RankedOn: d, Country: c.country, StreamingProvider: "netflix", Category: "movies", Entries: entries}); err != nil {
			t.Fatalf("seed chart: %v", err)
		}
	}

	metadata := repository.NewMetadataRepository(db)
	analytics := repository.NewAnalyticsRepository(db)
	history := repository.NewHistoryRepository(db)
	episodes := repository.NewEpisodesRepository(db)
	ratings := service.NewRatingsService(log, repository.NewRatingsRepository(db), flixRepo, nil, nil, nil, nil, service.RatingsServiceConfig{})
	top10 := service.NewTop10ReadService(flixRepo).WithMetadata(metadata)
	facts := service.NewTitleFactsService(metadata, ratings)
	breakouts := service.NewBreakoutService(analytics)
	calendar := service.NewCalendarService(episodes)
	srv := New(Deps{
		Auth:           service.NewAuthService(keys, nil),
		Top10:          top10,
		Facts:          facts,
		Charts:         service.NewChartsService(analytics),
		Overview:       service.NewTitleOverviewService(analytics, flixRepo, metadata, ratings),
		Search:         service.NewSearchService(repository.NewSearchRepository(db)),
		Ratings:        ratings,
		History:        service.NewHistoryService(history, metadata),
		Calendar:       calendar,
		Breakouts:      breakouts,
		Discover:       service.NewDiscoverService(repository.NewDiscoverRepository(db), analytics, episodes, metadata),
		Credits:        service.NewCreditsService(repository.NewCreditsRepository(db), metadata),
		ReleaseWindows: service.NewReleaseWindowsService(repository.NewReleaseDatesRepository(db), metadata, analytics),
		Analytics: service.NewAnalyticsService(analytics, metadata, repository.NewImportsRepository(db), repository.NewRatingsRepository(db)).
			WithEpisodes(episodes).WithCredits(repository.NewCreditsRepository(db)),
		Digest: service.NewDigestService(service.DigestDeps{Charts: analytics, History: history,
			ReleaseDates: repository.NewReleaseDatesRepository(db), Breakouts: breakouts, Calendar: calendar, Facts: facts}),
		// Releases and Lists need JustWatch / TMDB: left out, their tools say so.
	}, Options{Version: "test", Log: log})
	return testEnv{srv: srv, db: db, keys: keys, apiKey: key.Key, today: today}
}

// connect opens an in-memory client session to the server.
func (e testEnv) connect(t *testing.T) *mcp.ClientSession {
	t.Helper()
	ctx := context.Background()
	st, ct := mcp.NewInMemoryTransports()
	if _, err := e.srv.MCP().Connect(ctx, st, nil); err != nil {
		t.Fatal(err)
	}
	cs, err := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "v0"}, nil).Connect(ctx, ct, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = cs.Close() })
	return cs
}

// call calls a tool and decodes its structured result into out (nil: skip).
// It fails the test on a tool error unless wantErr is set, and returns the
// error text.
func call(t *testing.T, cs *mcp.ClientSession, name string, args any, out any) string {
	t.Helper()
	res, err := cs.CallTool(context.Background(), &mcp.CallToolParams{Name: name, Arguments: args})
	if err != nil {
		t.Fatalf("%s: %v", name, err)
	}
	if res.IsError {
		var b strings.Builder
		for _, c := range res.Content {
			if tc, ok := c.(*mcp.TextContent); ok {
				b.WriteString(tc.Text)
			}
		}
		return b.String()
	}
	if out != nil {
		raw, err := json.Marshal(res.StructuredContent)
		if err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal(raw, out); err != nil {
			t.Fatalf("%s: decode %s: %v", name, raw, err)
		}
	}
	return ""
}

func mustCall(t *testing.T, cs *mcp.ClientSession, name string, args any, out any) {
	t.Helper()
	if msg := call(t, cs, name, args, out); msg != "" {
		t.Fatalf("%s(%v): tool error: %s", name, args, msg)
	}
}

func TestListTools(t *testing.T) {
	cs := newTestEnv(t).connect(t)
	res, err := cs.ListTools(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"discover", "get_analytics", "get_availability_changes", "get_chart_history", "get_chart_movement",
		"get_digest", "get_leaderboard", "get_new_and_upcoming", "get_person", "get_title", "get_top10", "list_countries",
		"list_providers", "list_services", "search_titles"}
	var got []string
	for _, tool := range res.Tools {
		got = append(got, tool.Name)
		if tool.Annotations == nil || !tool.Annotations.ReadOnlyHint {
			t.Errorf("%s is not marked read-only", tool.Name)
		}
		if len(tool.Description) < 60 {
			t.Errorf("%s: description too short to say when to use it", tool.Name)
		}
		if tool.OutputSchema == nil {
			t.Errorf("%s has no output schema", tool.Name)
		}
	}
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("tools = %v, want %v", got, want)
	}
	// Enums reach the input schema.
	for _, tool := range res.Tools {
		if tool.Name != "get_analytics" {
			continue
		}
		raw, _ := json.Marshal(tool.InputSchema)
		if !strings.Contains(string(raw), `"netflix_calibration"`) {
			t.Errorf("get_analytics schema lacks the report enum: %s", raw)
		}
	}
}

func TestTop10(t *testing.T) {
	env := newTestEnv(t)
	cs := env.connect(t)

	var out getTop10Out
	mustCall(t, cs, "get_top10", map[string]any{"country": "US", "provider": "netflix", "category": "movies"}, &out)
	if len(out.Charts) != 1 || len(out.Charts[0].Items) != 2 {
		t.Fatalf("charts = %+v", out.Charts)
	}
	first := out.Charts[0].Items[0]
	if first.Name != "Inception" || first.Rank != 1 || first.PreviousRank == nil || *first.PreviousRank != 2 {
		t.Errorf("first row = %+v", first)
	}

	// Both categories: the missing TV chart is skipped, not an error.
	out = getTop10Out{}
	mustCall(t, cs, "get_top10", map[string]any{"country": "US"}, &out)
	if len(out.Charts) != 1 || out.Charts[0].Category != "movies" {
		t.Fatalf("both categories = %+v", out.Charts)
	}

	// limit caps rows and says so.
	out = getTop10Out{}
	mustCall(t, cs, "get_top10", map[string]any{"country": "US", "provider": "netflix", "category": "movies", "limit": 1}, &out)
	if len(out.Charts[0].Items) != 1 || !out.Truncated {
		t.Errorf("limit 1 = %d rows, truncated %v", len(out.Charts[0].Items), out.Truncated)
	}

	// Across countries for one provider.
	out = getTop10Out{}
	mustCall(t, cs, "get_top10", map[string]any{"provider": "netflix", "category": "movies"}, &out)
	if out.Global == nil || len(out.Global.Items) != 2 {
		t.Fatalf("global = %+v", out.Global)
	}

	for _, tc := range []struct {
		args map[string]any
		want string
	}{
		{map[string]any{"source": "bogus"}, "enum"}, // the input schema refuses it
		{map[string]any{"country": "US", "date": "yesterday"}, "YYYY-MM-DD"},
		{map[string]any{"country": "US", "limit": 1000}, "limit"},
		{map[string]any{}, "give a country"},
		{map[string]any{"country": "ZZ", "provider": "netflix", "category": "movies"}, "invalid input"},
	} {
		if msg := call(t, cs, "get_top10", tc.args, nil); !strings.Contains(msg, tc.want) {
			t.Errorf("get_top10(%v) error = %q, want it to mention %q", tc.args, msg, tc.want)
		}
	}
}

func TestSearchAndTitle(t *testing.T) {
	cs := newTestEnv(t).connect(t)

	var found searchTitlesOut
	mustCall(t, cs, "search_titles", map[string]any{"query": "incep"}, &found)
	if len(found.Items) == 0 || found.Items[0].TmdbID != "27205" || found.Items[0].Kind != "movie" {
		t.Fatalf("search = %+v", found.Items)
	}
	found = searchTitlesOut{}
	mustCall(t, cs, "search_titles", map[string]any{"tmdb": "movie:949"}, &found)
	if found.Lookup == nil || len(found.Lookup.Titles) != 1 || found.Lookup.Titles[0].Name != "Heat" {
		t.Fatalf("lookup = %+v", found.Lookup)
	}
	for _, args := range []map[string]any{{}, {"query": "heat", "imdb": "tt0113277"}, {"imdb": "tt1", "letterboxd": "https://boxd.it/abc"}} {
		if msg := call(t, cs, "search_titles", args, nil); !strings.Contains(msg, "invalid input") {
			t.Errorf("search_titles(%v) error = %q", args, msg)
		}
	}

	var title getTitleOut
	mustCall(t, cs, "get_title", map[string]any{"kind": "movie", "tmdb_id": 27205, "include": []string{"stats", "current", "rankings"}, "limit": 2}, &title)
	ov := title.Overview
	if ov == nil || ov.Stats == nil || len(ov.Current) == 0 {
		t.Fatalf("overview = %+v", ov)
	}
	if len(ov.Rankings) != 2 || !strings.Contains(strings.Join(title.Truncated, ","), "rankings") {
		t.Errorf("rankings = %d, truncated %v; want the 2 newest of 3", len(ov.Rankings), title.Truncated)
	}
	if ov.Ratings != nil || ov.Metadata != nil {
		t.Error("sections not asked for were returned")
	}
	// The schema refuses an include that doesn't exist; the service refuses a bad kind.
	if msg := call(t, cs, "get_title", map[string]any{"kind": "movie", "tmdb_id": 27205, "include": []string{"everything"}}, nil); msg == "" {
		t.Error("unknown include accepted")
	}
	if msg := call(t, cs, "get_title", map[string]any{"kind": "book", "tmdb_id": 1}, nil); msg == "" {
		t.Error("kind book accepted")
	}
	if msg := call(t, cs, "get_title", map[string]any{"kind": "movie", "tmdb_id": 1, "include": []string{"stats"}}, nil); !strings.Contains(msg, "not found") {
		t.Errorf("unknown title error = %q", msg)
	}
}

func TestChartTools(t *testing.T) {
	env := newTestEnv(t)
	cs := env.connect(t)

	var lb service.LeaderboardResponse
	mustCall(t, cs, "get_leaderboard", map[string]any{"country": "US", "period": "week"}, &lb)
	if len(lb.Items) != 2 {
		t.Fatalf("leaderboard = %+v", lb.Items)
	}

	var hist getChartHistoryOut
	mustCall(t, cs, "get_chart_history", map[string]any{"country": "US", "provider": "netflix", "category": "movies"}, &hist)
	if hist.History == nil || len(hist.History.Days) != 2 {
		t.Fatalf("history = %+v", hist.History)
	}
	hist = getChartHistoryOut{}
	mustCall(t, cs, "get_chart_history", map[string]any{"country": "US", "provider": "netflix", "category": "movies", "dates_only": true}, &hist)
	if hist.Dates == nil || len(hist.Dates.Items) != 2 {
		t.Fatalf("dates = %+v", hist.Dates)
	}

	var mv getChartMovementOut
	mustCall(t, cs, "get_chart_movement", map[string]any{"view": "movers", "country": "US", "provider": "netflix"}, &mv)
	if mv.Movers == nil || len(mv.Movers.Charts) == 0 {
		t.Fatalf("movers = %+v", mv.Movers)
	}
	mv = getChartMovementOut{}
	mustCall(t, cs, "get_chart_movement", map[string]any{"view": "changes", "since": "2000-01-01"}, &mv)
	if mv.Changes == nil || len(mv.Changes.Items) == 0 {
		t.Fatalf("changes = %+v", mv.Changes)
	}
	mustCall(t, cs, "get_chart_movement", map[string]any{"view": "breakouts"}, nil)
	if msg := call(t, cs, "get_chart_movement", map[string]any{"view": "trending"}, nil); !strings.Contains(msg, "not available") {
		t.Errorf("trending without TMDB = %q", msg)
	}
	if msg := call(t, cs, "get_chart_movement", map[string]any{"view": "changes", "since": "last week"}, nil); !strings.Contains(msg, "RFC 3339") {
		t.Errorf("bad since = %q", msg)
	}
}

func TestOtherTools(t *testing.T) {
	cs := newTestEnv(t).connect(t)

	var countries listCountriesOut
	mustCall(t, cs, "list_countries", map[string]any{}, &countries)
	if len(countries.Countries) < 50 {
		t.Errorf("countries = %d", len(countries.Countries))
	}
	var providers listProvidersOut
	mustCall(t, cs, "list_providers", map[string]any{"charts": true}, &providers)
	if providers.Charts == nil || len(providers.Charts.Items) == 0 {
		t.Errorf("providers = %+v", providers)
	}

	var changes service.AvailabilityChangesResponse
	mustCall(t, cs, "get_availability_changes", map[string]any{"country": "US"}, &changes)
	if msg := call(t, cs, "get_availability_changes", map[string]any{"event": "gone"}, nil); msg == "" {
		t.Error("event gone accepted")
	}

	mustCall(t, cs, "discover", map[string]any{"mode": "hidden_gems", "country": "US"}, nil)
	mustCall(t, cs, "discover", map[string]any{"mode": "elsewhere", "country": "US"}, nil)
	if msg := call(t, cs, "discover", map[string]any{"mode": "rotation", "country": "US", "subscribed": []int{8, -1}}, nil); !strings.Contains(msg, "invalid input") {
		t.Errorf("rotation with a bad provider = %q", msg)
	}

	for _, report := range []string{"decay", "genres", "country_similarity", "people", "release_windows"} {
		var a getAnalyticsOut
		mustCall(t, cs, "get_analytics", map[string]any{"report": report}, &a)
		if a.Report != report || a.Result == nil {
			t.Errorf("%s = %+v", report, a)
		}
	}

	var cal getNewAndUpcomingOut
	mustCall(t, cs, "get_new_and_upcoming", map[string]any{"view": "calendar", "country": "US"}, &cal)
	if cal.Calendar == nil {
		t.Error("calendar missing")
	}
	if msg := call(t, cs, "get_new_and_upcoming", map[string]any{"view": "new", "country": "US", "service": "netflix"}, nil); !strings.Contains(msg, "not available") {
		t.Errorf("new without JustWatch = %q", msg)
	}
	if msg := call(t, cs, "list_services", map[string]any{"country": "US"}, nil); !strings.Contains(msg, "not available") {
		t.Errorf("services without JustWatch = %q", msg)
	}
	if msg := call(t, cs, "get_person", map[string]any{}, nil); !strings.Contains(msg, "invalid input") {
		t.Errorf("get_person without id = %q", msg)
	}
}

func TestOutputCap(t *testing.T) {
	env := newTestEnv(t)
	addTool(env.srv, "big", "Big", "Returns more than the output cap, to check that it is refused rather than sent.", nil,
		func(context.Context, struct{}) (map[string]string, error) {
			return map[string]string{"x": strings.Repeat("a", maxOutputBytes+1)}, nil
		})
	cs := env.connect(t)
	if msg := call(t, cs, "big", map[string]any{}, nil); !strings.Contains(msg, "too large") {
		t.Errorf("oversized result = %q", msg)
	}
}

func TestInternalErrorsStayGeneric(t *testing.T) {
	env := newTestEnv(t)
	addTool(env.srv, "broken", "Broken", "Fails with an internal error whose text must not reach the client.", nil,
		func(context.Context, struct{}) (map[string]string, error) {
			return nil, sql.ErrConnDone
		})
	cs := env.connect(t)
	if msg := call(t, cs, "broken", map[string]any{}, nil); msg != "internal error" {
		t.Errorf("internal error text = %q", msg)
	}
}

func TestNetflixCategory(t *testing.T) {
	for raw, want := range map[string]string{"": "", "both": "", "movies": "Films", "tv_shows": "TV", "tv": "TV"} {
		if got, err := netflixCategory(raw); err != nil || got != want {
			t.Errorf("netflixCategory(%q) = %q, %v; want %q", raw, got, err, want)
		}
	}
	if _, err := netflixCategory("Films (English)"); err == nil {
		t.Error("a Netflix list name was accepted as a category")
	}
}

func TestCapLists(t *testing.T) {
	var v any
	if err := json.Unmarshal([]byte(`{"a":[1,2,3],"b":{"c":[{"d":[1,2,3]},{"d":[1]}]},"e":[1]}`), &v); err != nil {
		t.Fatal(err)
	}
	var cut []string
	got, _ := json.Marshal(capLists(v, 2, "$", &cut))
	if string(got) != `{"a":[1,2],"b":{"c":[{"d":[1,2]},{"d":[1]}]},"e":[1]}` {
		t.Errorf("capped = %s", got)
	}
	slices.Sort(cut)
	if strings.Join(cut, ",") != "$.a,$.b.c[].d" {
		t.Errorf("cut = %v", cut)
	}
}
