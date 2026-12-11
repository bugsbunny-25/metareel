package mcpserver

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/bugsbunny-25/metareel/internal/service"
)

func TestListPrompts(t *testing.T) {
	cs := newTestEnv(t).connect(t)
	res, err := cs.ListPrompts(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	required := map[string]map[string]bool{
		"market_snapshot":     {"country": true, "period": false},
		"new_on_streaming":    {"country": true, "services": false, "since": false},
		"title_report":        {"title": true, "country": false},
		"weekly_top10_digest": {"country": false, "providers": false},
	}
	var got []string
	for _, p := range res.Prompts {
		got = append(got, p.Name)
		if len(p.Description) < 100 || !strings.Contains(p.Description, "Use it") {
			t.Errorf("%s: the description should say when to use it: %q", p.Name, p.Description)
		}
		if p.Title == "" {
			t.Errorf("%s has no title", p.Name)
		}
		want := required[p.Name]
		if len(p.Arguments) != len(want) {
			t.Errorf("%s arguments = %d, want %d", p.Name, len(p.Arguments), len(want))
		}
		for _, a := range p.Arguments {
			if req, ok := want[a.Name]; !ok || req != a.Required || a.Description == "" {
				t.Errorf("%s argument %+v", p.Name, a)
			}
		}
	}
	if strings.Join(got, ",") != "market_snapshot,new_on_streaming,title_report,weekly_top10_digest" {
		t.Fatalf("prompts = %v", got)
	}
}

func getPrompt(t *testing.T, cs *mcp.ClientSession, name string, args map[string]string) (string, error) {
	t.Helper()
	res, err := cs.GetPrompt(context.Background(), &mcp.GetPromptParams{Name: name, Arguments: args})
	if err != nil {
		return "", err
	}
	if len(res.Messages) != 1 || res.Messages[0].Role != "user" || res.Description == "" {
		t.Fatalf("%s: result %+v", name, res)
	}
	text, ok := res.Messages[0].Content.(*mcp.TextContent)
	if !ok {
		t.Fatalf("%s: content %T", name, res.Messages[0].Content)
	}
	return text.Text, nil
}

func TestGetPrompts(t *testing.T) {
	env := newTestEnv(t)
	env.srv.now = func() time.Time { return time.Date(2026, 12, 11, 9, 0, 0, 0, time.UTC) }
	cs := env.connect(t)

	for _, tc := range []struct {
		name string
		args map[string]string
		want []string // every one must appear in the text
	}{
		{"weekly_top10_digest", nil, []string{`get_digest with {"limit": 10}`, "get_top10", "get_title", "worldwide", `"provider": "netflix"`, "# Streaming Top 10", "Rules:"}},
		{"weekly_top10_digest", map[string]string{"country": "de", "providers": "netflix, disney"}, []string{`"country": "DE"`, `{"providers": ["netflix", "disney"], "limit": 10, "country": "DE"}`, "netflix, disney"}},
		{"weekly_top10_digest", map[string]string{"country": "global"}, []string{"worldwide (every country)"}},
		{"new_on_streaming", map[string]string{"country": "US"}, []string{"get_digest", `"since": "2026-12-04"`, "availability.added", "get_new_and_upcoming", "## Worth watching"}},
		{"new_on_streaming", map[string]string{"country": "gb", "services": "netflix,dnp", "since": "2026-12-01"}, []string{"list_services", `"since": "2026-12-01"`, "netflix, dnp", "releases.services"}},
		{"title_report", map[string]string{"title": "Wednesday"}, []string{`{"query": "Wednesday"}`, "get_title", "chart_days", "rankings", "get_chart_history", "## Chart run"}},
		{"title_report", map[string]string{"title": "tv:119051", "country": "US"}, []string{`{"tmdb": "tv:119051"}`, `"country": "US"`}},
		{"title_report", map[string]string{"title": "tt0113277"}, []string{`{"imdb": "tt0113277"}`}},
		{"market_snapshot", map[string]string{"country": "BR"}, []string{"get_leaderboard", `"period": "week"`, `"since": "2026-12-04"`, `"report": "genres"`, "discover", "## Key takeaways"}},
		{"market_snapshot", map[string]string{"country": "BR", "period": "month"}, []string{`"period": "month"`, `"since": "2026-11-11"`}},
	} {
		text, err := getPrompt(t, cs, tc.name, tc.args)
		if err != nil {
			t.Errorf("%s(%v): %v", tc.name, tc.args, err)
			continue
		}
		for _, w := range tc.want {
			if !strings.Contains(text, w) {
				t.Errorf("%s(%v) lacks %q:\n%s", tc.name, tc.args, w, text)
			}
		}
		if strings.Contains(text, "%!") {
			t.Errorf("%s(%v): formatting error in the text:\n%s", tc.name, tc.args, text)
		}
	}

	for _, tc := range []struct {
		name string
		args map[string]string
		want string
	}{
		{"market_snapshot", nil, "country"},                  // required, refused by the SDK
		{"new_on_streaming", map[string]string{}, "country"}, // required
		{"title_report", map[string]string{"country": "US"}, "title"},
		{"market_snapshot", map[string]string{"country": "USA"}, "invalid country"},
		{"market_snapshot", map[string]string{"country": "ZZ"}, "unknown country"},
		{"market_snapshot", map[string]string{"country": "US", "period": "year"}, "invalid period"},
		{"weekly_top10_digest", map[string]string{"providers": "netflix;drop"}, "invalid providers"},
		{"weekly_top10_digest", map[string]string{"region": "US"}, "unknown argument"},
		{"new_on_streaming", map[string]string{"country": "US", "since": "last week"}, "YYYY-MM-DD"},
		{"new_on_streaming", map[string]string{"country": "US", "since": "2026-12-25"}, "in the future"},
		{"new_on_streaming", map[string]string{"country": "US", "since": "2026-09-01"}, "31 days"},
		{"new_on_streaming", map[string]string{"country": "US", "services": "a,b,c,d"}, "at most 3"},
		{"title_report", map[string]string{"title": strings.Repeat("x", 201)}, "1-200"},
		{"no_such_prompt", nil, "no_such_prompt"},
	} {
		if _, err := getPrompt(t, cs, tc.name, tc.args); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s(%v) error = %v, want it to mention %q", tc.name, tc.args, err, tc.want)
		}
	}
}

func TestDigestTool(t *testing.T) {
	env := newTestEnv(t)
	cs := env.connect(t)

	var out service.DigestResponse
	mustCall(t, cs, "get_digest", map[string]any{"country": "US"}, &out)
	if len(out.Charts) != 1 || out.Charts[0].Provider != "netflix" || out.Until != env.today {
		t.Fatalf("digest = %+v", out)
	}
	nf := out.Charts[0]
	// Both have 19 points (ranks 1 and 2 on two days): ties go by name.
	if len(nf.Top) != 2 || nf.Top[1].Name != "Inception" || nf.Top[1].Kind != "movie" || *nf.Top[1].TmdbID != "27205" || nf.Top[1].Points != 19 {
		t.Errorf("top = %+v", nf.Top)
	}
	if out.Releases == nil || out.Availability == nil {
		t.Errorf("a country digest lacks sections: %+v", out)
	}

	// Worldwide ("global"): both countries' charts, no releases.
	out = service.DigestResponse{}
	mustCall(t, cs, "get_digest", map[string]any{"country": "global", "limit": 1}, &out)
	if out.Country != nil || len(out.Charts) != 1 || out.Charts[0].Countries != 2 || len(out.Charts[0].Top) != 1 || !out.Truncated || out.Releases != nil {
		t.Errorf("global = %+v", out)
	}

	// An explicit window: yesterday alone has Heat at #1.
	yesterday, _ := time.Parse(time.DateOnly, env.today)
	y := yesterday.AddDate(0, 0, -1).Format(time.DateOnly)
	out = service.DigestResponse{}
	mustCall(t, cs, "get_digest", map[string]any{"country": "US", "since": y, "until": y}, &out)
	if len(out.Charts) != 1 || out.Charts[0].Top[0].Name != "Heat" || out.Since != y {
		t.Errorf("yesterday = %+v", out.Charts)
	}

	// Empty: a provider with no charts, or a window before any data.
	out = service.DigestResponse{}
	mustCall(t, cs, "get_digest", map[string]any{"country": "US", "providers": []string{"disney"}}, &out)
	if len(out.Charts) != 0 {
		t.Errorf("disney = %+v", out.Charts)
	}
	out = service.DigestResponse{}
	mustCall(t, cs, "get_digest", map[string]any{"since": "2026-01-01", "until": "2026-01-07"}, &out)
	if len(out.Charts) != 0 || len(out.Breakouts) != 0 {
		t.Errorf("January = %+v", out)
	}

	for _, tc := range []struct {
		args map[string]any
		want string
	}{
		{map[string]any{"since": "last week"}, "YYYY-MM-DD"},
		{map[string]any{"since": env.today, "until": y}, "since must be on or before until"},
		{map[string]any{"since": "2026-01-01", "until": "2026-03-01"}, "at most 31 days"},
		{map[string]any{"services": []string{"netflix"}}, "services need a country"},
		{map[string]any{"limit": 100}, "limit"},
		{map[string]any{"country": "ZZ"}, "invalid input"},
	} {
		if msg := call(t, cs, "get_digest", tc.args, nil); !strings.Contains(msg, tc.want) {
			t.Errorf("get_digest(%v) error = %q, want it to mention %q", tc.args, msg, tc.want)
		}
	}
}
