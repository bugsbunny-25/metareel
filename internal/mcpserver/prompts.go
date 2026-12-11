package mcpserver

import (
	"context"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/bugsbunny-25/metareel/internal/scraper/flixpatrol"
)

// Prompts are report templates: each says which tools to call, in what
// order, and what to write. They read nothing themselves; arguments are
// checked and written into the instructions as concrete tool inputs.

// promptArg is one prompt argument: its description says what it takes.
type promptArg struct {
	name, description string
	required          bool
}

// addPrompt registers a prompt whose handler gets its arguments checked
// (unknown names refused; the SDK refuses a missing required one).
func (s *Server) addPrompt(name, title, description string, args []promptArg, build func(args map[string]string) (string, error)) {
	p := &mcp.Prompt{Name: name, Title: title, Description: description}
	known := map[string]bool{}
	for _, a := range args {
		p.Arguments = append(p.Arguments, &mcp.PromptArgument{Name: a.name, Description: a.description, Required: a.required})
		known[a.name] = true
	}
	s.mcp.AddPrompt(p, func(_ context.Context, req *mcp.GetPromptRequest) (*mcp.GetPromptResult, error) {
		in := map[string]string{}
		for k, v := range req.Params.Arguments {
			if !known[k] {
				return nil, fmt.Errorf("unknown argument %q", k)
			}
			in[k] = strings.TrimSpace(v)
		}
		text, err := build(in)
		if err != nil {
			return nil, err
		}
		return &mcp.GetPromptResult{
			Description: description,
			Messages:    []*mcp.PromptMessage{{Role: "user", Content: &mcp.TextContent{Text: text}}},
		}, nil
	})
}

var (
	countryArgRe  = regexp.MustCompile(`^[A-Za-z]{2}$`)
	providerArgRe = regexp.MustCompile(`^[a-z0-9-]+$`)
	serviceArgRe  = regexp.MustCompile(`^[A-Za-z0-9 ._+-]+$`)
	imdbArgRe     = regexp.MustCompile(`^tt\d+$`)
)

// promptCountry checks a country argument: a known ISO code, or "" /
// "global" (returned as "") when allowed.
func promptCountry(raw string, required bool) (string, error) {
	if raw == "" || strings.EqualFold(raw, "global") {
		if required {
			return "", fmt.Errorf("country is required: an ISO 3166-1 alpha-2 code such as US")
		}
		return "", nil
	}
	if !countryArgRe.MatchString(raw) {
		return "", fmt.Errorf("invalid country %q: expected an ISO 3166-1 alpha-2 code such as US", raw)
	}
	code := strings.ToUpper(raw)
	if _, err := flixpatrol.GetCountryCodeFromISO(code); err != nil {
		return "", fmt.Errorf("unknown country %q (see list_countries)", raw)
	}
	return code, nil
}

// promptList splits a comma-separated list argument and checks each item.
func promptList(name, raw string, re *regexp.Regexp, max int) ([]string, error) {
	var out []string
	for item := range strings.SplitSeq(raw, ",") {
		if item = strings.TrimSpace(item); item == "" {
			continue
		}
		if !re.MatchString(item) {
			return nil, fmt.Errorf("invalid %s %q", name, item)
		}
		out = append(out, item)
	}
	if len(out) > max {
		return nil, fmt.Errorf("at most %d %s", max, name)
	}
	return out, nil
}

// promptDate checks an optional YYYY-MM-DD argument, defaulting to def.
func promptDate(name, raw string, def time.Time, today time.Time) (string, error) {
	if raw == "" {
		return def.Format(time.DateOnly), nil
	}
	d, err := time.Parse(time.DateOnly, raw)
	if err != nil {
		return "", fmt.Errorf("invalid %s %q: expected YYYY-MM-DD", name, raw)
	}
	if d.After(today) {
		return "", fmt.Errorf("%s %s is in the future", name, raw)
	}
	if today.Sub(d) > 30*24*time.Hour {
		return "", fmt.Errorf("%s %s is more than 31 days ago (get_digest reads at most 31 days)", name, raw)
	}
	return raw, nil
}

// providersInput is the providers input for a tool call, with its
// trailing comma ("" = leave it out).
func providersInput(items []string) string {
	if len(items) == 0 {
		return ""
	}
	return `"providers": ["` + strings.Join(items, `", "`) + `"], `
}

func scopeText(country string) string {
	if country == "" {
		return "worldwide (every country)"
	}
	return "in " + country
}

// countryInput is the country input for a tool call ("" = leave it out).
func countryInput(country string) string {
	if country == "" {
		return ""
	}
	return fmt.Sprintf(`, "country": %q`, country)
}

// Shared rules for every report.
const reportRules = `Rules:
- Use only what the tools return; never invent titles, ranks, dates or scores. If a section comes back empty, say so in one line or leave it out.
- Name every title with its year when known. Show IMDb (x.x/10) and Rotten Tomatoes (xx%) only where the tools give them.
- Chart points: rank 1 = 10 points ... rank 10 = 1, per chart per day; say "points" when you use them.
- Dates are UTC; FlixPatrol's chart day switches at 12:00 UTC.
- If a tool says a list was truncated, mention that the list is partial rather than calling again with a huge limit.`

func (s *Server) registerPrompts() {
	s.addPrompt("weekly_top10_digest", "Weekly Top 10 digest",
		"Write a newsletter-ready markdown digest of the past week's streaming Top 10 charts for a country (or worldwide): the biggest titles, new entries, climbers, exits, breakouts and what is coming next. Use it for a weekly newsletter, a team update or a 'what was popular this week' post.",
		[]promptArg{
			{"country", "ISO 3166-1 alpha-2 code (e.g. US, DE); empty or global for worldwide.", false},
			{"providers", "Comma-separated FlixPatrol provider slugs to cover (e.g. netflix,disney); empty for every streaming service.", false},
		},
		func(a map[string]string) (string, error) {
			country, err := promptCountry(a["country"], false)
			if err != nil {
				return "", err
			}
			providers, err := promptList("providers", a["providers"], providerArgRe, 10)
			if err != nil {
				return "", err
			}
			cover := "every streaming service"
			if len(providers) > 0 {
				cover = strings.Join(providers, ", ")
			}
			return fmt.Sprintf(`Write this week's streaming Top 10 digest %s, covering %s, as a newsletter in markdown.

Steps (metareel MCP tools):
1. Call get_digest with {%s"limit": 10%s} (the default window is the last 7 chart days). It returns, per provider: top, new, climbers, left and longest_running, plus breakouts, availability and (with a country) releases.
2. Call get_top10 with {"category": "both"%s} for today's charts%s, to name each service's current #1 movie and show.
3. Pick the 2-3 biggest stories (a new #1, a big debut, a long run ending, a breakout) and call get_title for each with {"kind": ..., "tmdb_id": ..., "include": ["metadata", "stats", "ratings"]} to add a one-line synopsis and genre.

Output (markdown, about 400-700 words):
# Streaming Top 10: week of <since> to <until> (%s)
One-paragraph intro with the single biggest story.
## This week's biggest titles   (per service: a short ranked list of the top 5 with points and best rank)
## New this week                (new entries, with the date they first charted)
## Climbing                     (climbers: points this week vs last)
## Dropped off                  (left: titles gone by the end of the week)
## Still going                  (longest_running: streak in days; say "at least" when streak_at_least is set)
## Breaking out worldwide       (breakouts: how many countries, which ones)
## Coming up                    (releases: season premieres, finales and cinema openings in the next week, if a country is set)
End with a one-line note on the data source (metareel, FlixPatrol Top 10 charts) and the window covered.

%s`, scopeText(country), cover, providersInput(providers), countryInput(country), countryInput(country)+countryOrGlobalTop10(country, providers), top10Hint(country), countryLabel(country), reportRules), nil
		})

	s.addPrompt("new_on_streaming", "New on streaming",
		"Write a 'new on streaming' roundup for one country: titles that arrived on (and left) subscription services since a date, what the services announced next, and which of the new arrivals are worth watching by their ratings. Use it for 'what's new on Netflix/Disney+ this week' posts and release roundups.",
		[]promptArg{
			{"country", "ISO 3166-1 alpha-2 code (e.g. US, GB).", true},
			{"services", "Comma-separated streaming services, as FlixPatrol slugs or JustWatch short names from list_services (e.g. netflix,disney); at most 3. Empty: every service, without the live lists.", false},
			{"since", "First day to cover, YYYY-MM-DD (at most 31 days ago); default 7 days ago.", false},
		},
		func(a map[string]string) (string, error) {
			country, err := promptCountry(a["country"], true)
			if err != nil {
				return "", err
			}
			services, err := promptList("services", a["services"], serviceArgRe, 3)
			if err != nil {
				return "", err
			}
			today := s.now().UTC().Truncate(24 * time.Hour)
			since, err := promptDate("since", a["since"], today.AddDate(0, 0, -7), today)
			if err != nil {
				return "", err
			}
			var steps strings.Builder
			if len(services) > 0 {
				fmt.Fprintf(&steps, `1. Call list_services with {"country": %q} and check each of %s is listed (use the short name it shows; drop and mention any that is not).
2. Call get_digest with {"country": %q, "since": %q, "providers": <the services that are FlixPatrol chart providers, e.g. netflix>, "services": <the checked services>, "limit": 15}. Read availability.added and availability.removed (subscription, free and ad-supported offers), releases.services[].new (live JustWatch list of titles added in the window) and releases.services[].upcoming (announced for the next two weeks).
3. For each service, if releases.services[].new_total is larger than what came back, call get_new_and_upcoming with {"view": "new", "country": %q, "service": <service>, "from": %q, "limit": 50} for the full list.
4. For up to 5 standout arrivals (best IMDb rating with enough votes, or charting already), call get_title with {"kind": ..., "tmdb_id": ..., "include": ["metadata", "ratings", "current"], "country": %q}.`,
					country, strings.Join(services, ", "), country, since, country, since, country)
			} else {
				fmt.Fprintf(&steps, `1. Call get_digest with {"country": %q, "since": %q, "limit": 20}. Read availability.added and availability.removed (subscription, free and ad-supported offers; services lists the service names).
2. Call list_services with {"country": %q}, pick the 2-3 services with the most additions, and call get_new_and_upcoming with {"view": "upcoming", "country": %q, "service": <service>, "limit": 20} for each, for what comes next.
3. For up to 5 standout arrivals (best IMDb rating with enough votes, or charting already), call get_title with {"kind": ..., "tmdb_id": ..., "include": ["metadata", "ratings", "current"], "country": %q}.`,
					country, since, country, country, country)
			}
			return fmt.Sprintf(`Write a "new on streaming" roundup for %s since %s, in markdown.

Steps (metareel MCP tools):
%s

Output (markdown):
# New on streaming in %s: %s to today
A two-sentence intro naming the most notable arrival.
## Worth watching   (3-5 standouts: title (year), service, one-line synopsis, IMDb / Rotten Tomatoes)
## Just arrived     (grouped by service: title (year), date added, ratings when known)
## Leaving          (removed titles, grouped by service)
## Coming soon      (announced titles with dates)
Keep lists to at most 15 items per service; say how many more there were.

%s`, country, since, steps.String(), country, since, reportRules), nil
		})

	s.addPrompt("title_report", "Title deep dive",
		"Write a deep-dive report on one movie or show: what it is, how it performed on the Top 10 charts over time and across countries, its ratings and where it streams. Use it when asked 'how is X doing', for a title spotlight, or before writing about one title.",
		[]promptArg{
			{"title", "The title's name (e.g. Wednesday), or a reference: movie:27205 / tv:119051 (TMDB) or an IMDb ID (tt…).", true},
			{"country", "ISO 3166-1 alpha-2 code to focus availability and current ranks on (e.g. US); empty for every country.", false},
		},
		func(a map[string]string) (string, error) {
			title := a["title"]
			if title == "" || len(title) > 200 {
				return "", fmt.Errorf("title must be 1-200 characters")
			}
			country, err := promptCountry(a["country"], false)
			if err != nil {
				return "", err
			}
			find := fmt.Sprintf(`Call search_titles with {"query": %q}. If several titles match, pick the one that charted most (or ask the user when it is genuinely ambiguous), and note its kind and tmdb_id.`, title)
			switch {
			case strings.HasPrefix(title, "movie:") || strings.HasPrefix(title, "tv:"):
				find = fmt.Sprintf(`Call search_titles with {"tmdb": %q} to confirm the title and get its kind and tmdb_id.`, title)
			case imdbArgRe.MatchString(title):
				find = fmt.Sprintf(`Call search_titles with {"imdb": %q} to resolve the title's kind and tmdb_id.`, title)
			}
			return fmt.Sprintf(`Write a deep-dive report on %q%s, in markdown.

Steps (metareel MCP tools):
1. %s
2. Call get_title with {"kind": <kind>, "tmdb_id": <tmdb_id>, "include": ["metadata", "stats", "current", "ratings", "availability", "netflix", "timeline", "chart_days"]%s, "limit": 100}. This is the core: metadata, chart stats (points, days, best rank, countries), current positions, ratings, where it streams, Netflix's own numbers and dated events.
3. Call get_title again with {"kind": <kind>, "tmdb_id": <tmdb_id>, "include": ["rankings", "history"]%s, "limit": 200} for the chart history entry by entry and its IMDb rating / popularity over time. For a movie, add "releases" to see its theatrical-to-streaming path.
4. Pick the chart where it peaked (country, provider, category from rankings) and call get_chart_history for that chart around its best week, to see what it competed with.
5. Optional: call get_title with "include": ["credits"] for the lead cast and director if the report needs them.

Output (markdown):
# <Title> (<year>): chart report
Summary: 3-4 sentences answering "how big is it, where, and is it still growing?"
## At a glance       (a small table: kind, genres, runtime / seasons, IMDb, Rotten Tomatoes, streaming services)
## Chart run         (first and last charted, best rank, total days and points, countries reached; the trajectory in words)
## Where it hit hardest (top countries and services, from rankings / stats)
## Competition       (what it shared the chart with at its peak)
## Ratings and buzz  (ratings now vs over time, popularity trend)
## What's next       (new seasons, release dates, availability changes from the timeline)

%s`, title, countryText(country), find, countryInput(country), countryInput(country), reportRules), nil
		})

	s.addPrompt("market_snapshot", "Market snapshot",
		"Write an analyst-style snapshot of one country's streaming market: who leads the charts, what is rising, which genres and originals win, how fast titles burn out and which services are gaining. Use it for market reports, competitive analysis and 'how does streaming look in X right now'.",
		[]promptArg{
			{"country", "ISO 3166-1 alpha-2 code (e.g. US, BR).", true},
			{"period", "week (default) or month: the span the leaderboard and digest cover.", false},
		},
		func(a map[string]string) (string, error) {
			country, err := promptCountry(a["country"], true)
			if err != nil {
				return "", err
			}
			period := strings.ToLower(a["period"])
			switch period {
			case "":
				period = "week"
			case "week", "month":
			default:
				return "", fmt.Errorf("invalid period %q: expected week or month", a["period"])
			}
			today := s.now().UTC().Truncate(24 * time.Hour)
			since := today.AddDate(0, 0, -7)
			if period == "month" {
				since = today.AddDate(0, 0, -30)
			}
			return fmt.Sprintf(`Write an analyst-style market snapshot of streaming in %s for the past %s, in markdown.

Steps (metareel MCP tools):
1. Call get_top10 with {"country": %q, "category": "both"} for the current charts of every service.
2. Call get_leaderboard with {"country": %q, "period": %q, "limit": 25} for the titles with the most chart points, and once more per category ({"category": "movies"} / {"category": "tv_shows"}) if one dominates.
3. Call get_digest with {"country": %q, "since": %q, "limit": 10} for new entries, climbers, exits, breakouts and availability changes; compare charts[].counts across providers to see which service is gaining.
4. Call get_analytics for {"report": "genres", "country": %q}, {"report": "origins", "country": %q}, {"report": "decay", "country": %q} and {"report": "release_lag", "country": %q} (limit 10 each).
5. Optional: call discover with {"mode": "rotation", "country": %q} for which services are worth paying for now, and {"mode": "elsewhere", "country": %q} for hits abroad not streamable here yet.

Output (markdown, like an analyst's note):
# %s streaming market: <period dates>
## Key takeaways     (3-5 bullets with numbers: share of points, counts, changes vs the previous period)
## Service league table (a table: service, chart points or titles in the Top 10, new entries, trend)
## Top titles        (a table of the top 10 by points: title, service, kind, points, days)
## Momentum          (new entries, climbers and breakouts; what is fading)
## What wins here    (genres, originals vs licensed, how long titles last, release-to-chart lag)
## Outlook           (upcoming releases and services to watch)
## Method            (one paragraph: FlixPatrol daily Top 10s, chart points, the window)
Quantify every claim from the tool output; mark interpretation as such.

%s`, country, period, country, country, period, country, since.Format(time.DateOnly), country, country, country, country, country, country, country, reportRules), nil
		})
}

func countryText(country string) string {
	if country == "" {
		return ""
	}
	return " with a focus on " + country
}

func countryLabel(country string) string {
	if country == "" {
		return "worldwide"
	}
	return country
}

func top10Hint(country string) string {
	if country == "" {
		return " (worldwide: this ranks one provider's titles across every country; repeat it for each provider you cover)"
	}
	return ""
}

// countryOrGlobalTop10 adds the provider to get_top10 when the digest is
// worldwide (get_top10 needs a country or a provider).
func countryOrGlobalTop10(country string, providers []string) string {
	if country != "" {
		return ""
	}
	p := "netflix"
	if len(providers) > 0 {
		p = providers[0]
	}
	return fmt.Sprintf(`, "provider": %q`, p)
}
