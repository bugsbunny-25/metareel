package service

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"github.com/bugsbunny-25/metareel/internal/client"
	"github.com/bugsbunny-25/metareel/internal/repository"
)

// The overview's one-request sections: chart_days across every country,
// rankings_charts, netflix_weeks with the latest engagement row, and the
// metadata section in another language.
func TestOverviewSections2(t *testing.T) {
	db := newTestDB(t)
	ctx := context.Background()
	countries := []string{"US", "GB", "DE", "FR", "ES", "IT", "BR"}
	var rankings []seedRanking
	// Seven countries, one day each; DE is #1 on 2026-10-03, the best of that day.
	for i, c := range countries {
		rankings = append(rankings, seedRanking{"show", fmt.Sprintf("2026-10-%02d", 1+i%3), c, "netflix", "tv_shows", int64(2 + i)})
	}
	rankings = append(rankings,
		seedRanking{"show", "2026-10-03", "DE", "netflix", "tv_shows", 1},
		seedRanking{"show", "2026-06-01", "US", "netflix", "tv_shows", 1}, // more than 84 days before the last day
		seedRanking{"show", "2026-10-04", "US", "netflix", "tv_shows", 3})
	seed(t, db, []seedTitle{{Slug: "show", Name: "Show", Kind: "tv_show", TmdbID: "500"}}, rankings)
	for _, stmt := range []string{
		`INSERT INTO tmdb_titles (tmdb_kind, tmdb_id, title, overview, logo_path, seasons, details_fetched_at)
		 VALUES ('tv', '500', 'Show', 'A show.', '/en.png', '[{"season_number":1,"name":"Season 1","episode_count":8},{"season_number":2,"name":"Season 2","episode_count":8}]', '2026-10-01 00:00:00')
		 ON CONFLICT (tmdb_kind, tmdb_id) DO UPDATE SET title = excluded.title, overview = excluded.overview, logo_path = excluded.logo_path,
		   seasons = excluded.seasons, details_fetched_at = excluded.details_fetched_at`,
		`INSERT INTO netflix_titles (id, show_title, kind, match_status, tmdb_kind, tmdb_id) VALUES (1, 'Show', 'tv_show', 'matched', 'tv', '500')`,
		`INSERT INTO netflix_engagement (period_start, period_end, kind, title, hours_viewed, views, netflix_title_id, season_number) VALUES
		 ('2025-07-01', '2025-12-31', 'tv_show', 'Show: Season 1', 900, 90, 1, 1),
		 ('2026-01-01', '2026-06-30', 'tv_show', 'Show: Season 1', 100, 10, 1, 1),
		 ('2026-01-01', '2026-06-30', 'tv_show', 'Show: Season 2', 500, 50, 1, 2)`,
	} {
		if _, err := db.Exec(stmt); err != nil {
			t.Fatalf("%s: %v", stmt, err)
		}
	}
	for w := 0; w < 10; w++ {
		week := fmt.Sprintf("2026-%02d-%02d", 7+w/4, 1+7*(w%4))
		if _, err := db.Exec(`INSERT INTO netflix_top10_global (week, category, weekly_rank, netflix_title_id, show_title, weekly_views, weekly_hours_viewed)
			VALUES (?, 'TV (English)', ?, 1, 'Show', ?, ?)`, week, 1+w%10, 1000+w, 5000+w); err != nil {
			t.Fatal(err)
		}
	}
	meta := repository.NewMetadataRepository(db)
	src := &fakeLocalized{by: map[string]*client.TMDBLocalized{
		"tv:500:de-DE": {Name: "Die Show", Overview: "Eine Serie.", SeasonNames: map[int]string{1: "Staffel 1"}},
	}}
	ov := NewTitleOverviewService(repository.NewAnalyticsRepository(db), repository.NewFlixPatrolRepository(db), meta, nil).
		WithEngagement(repository.NewEngagementRepository(db)).WithLocalizer(NewFactsLocalizer(src))
	ref := TmdbRef{Kind: "tv", ID: "500"}

	inc, err := ParseIncludes("metadata,rankings,chart_days,netflix,netflix_weeks")
	if err != nil {
		t.Fatal(err)
	}
	out, err := ov.Overview(ctx, ref, OverviewQuery{Include: inc, Countries: []string{"US", "GB"}, Language: "de-DE"})
	if err != nil {
		t.Fatal(err)
	}
	// chart_days ignores countries=: all seven countries count.
	var days []string
	for _, d := range *out.ChartDays {
		days = append(days, fmt.Sprintf("%s#%d", d.Date, d.Rank))
	}
	if strings.Join(days, ",") != "2026-10-01#2,2026-10-02#3,2026-10-03#1,2026-10-04#3" {
		t.Errorf("chart_days = %v", days)
	}
	// rankings and their chart summaries: the countries asked only.
	if len(out.RankingsCharts) != 2 {
		t.Fatalf("rankings_charts = %+v", out.RankingsCharts)
	}
	for _, c := range out.RankingsCharts {
		if c.Country == "US" && (c.DaysInTop10 != 3 || c.BestRank != 1 || c.LastDate != "2026-10-04" || c.LastRank != 3) {
			t.Errorf("US chart = %+v", c)
		}
	}
	// netflix_weeks: the last 8 of 10 weeks, newest first.
	weeks := *out.NetflixWeeks
	if len(weeks) != 8 || weeks[0].Week != "2026-09-08" || weeks[7].Week != "2026-07-15" || zeroIfNil(weeks[0].Views) != 1009 || zeroIfNil(weeks[0].HoursViewed) != 5009 {
		t.Errorf("netflix_weeks = %+v", weeks)
	}
	// Latest report: the newest period's most-viewed row.
	if le := out.Netflix.LatestEngagement; le == nil || le.PeriodStart != "2026-01-01" || zeroIfNil(le.Views) != 50 {
		t.Errorf("latest_engagement = %+v", le)
	}
	// German metadata, English where TMDB has no German (season 2's name, the logo).
	m := out.Metadata
	if derefStr(m.LocalizedName) != "Die Show" || derefStr(m.Overview) != "Eine Serie." || derefStr(m.LogoPath) != "/en.png" ||
		derefStr(m.FactsLanguage) != "de-DE" || strings.Join(m.FactsFallback, ",") != "logo_path" ||
		m.Seasons[0].Name != "Staffel 1" || m.Seasons[1].Name != "Season 2" {
		t.Errorf("metadata = %+v", m)
	}

	// Without the new includes and language, none of it appears.
	def, _ := ParseIncludes("")
	plain, err := ov.Overview(ctx, ref, OverviewQuery{Include: def})
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(plain)
	for _, k := range []string{"chart_days", "netflix_weeks", "rankings_charts", "localized_name", "facts_language"} {
		if strings.Contains(string(raw), `"`+k+`"`) {
			t.Errorf("default overview has %s", k)
		}
	}
	if derefStr(plain.Metadata.Overview) != "A show." || plain.Netflix.LatestEngagement == nil {
		t.Errorf("default overview: %+v", plain.Metadata)
	}
}
