package service

import (
	"context"
	"io"
	"log/slog"
	"testing"

	"github.com/bugsbunny-25/metareel/internal/client"
	"github.com/bugsbunny-25/metareel/internal/repository"
)

// tasteKeys returns the values of key in a ranked taste breakdown.
func tasteKeys(t *testing.T, out map[string]any, field, key string) []string {
	t.Helper()
	var got []string
	for _, row := range out[field].([]map[string]any) {
		got = append(got, row[key].(string))
	}
	return got
}

// A title that never charted (not in tmdb_titles) counts in the genre,
// country and language breakdowns from what tracking cached for it.
func TestStatsCountNonChartingTitles(t *testing.T) {
	s, src, alice, _ := newTrackingEnv(t)
	ctx := context.Background()
	src.details["movie/27205"] = client.TMDBTitleDetails{Title: "Inception", ReleaseDate: "2010-07-15", Year: 2010,
		Runtime: 148, Genres: []string{"Science Fiction", "Action"}, OriginCountries: []string{"US", "GB"},
		OriginalLanguage: "en", Found: true}
	mustLog(t, s, alice, WatchInput{Kind: "movie", TmdbID: "27205", EndedAt: "2026-03-01T22:00:00Z"})

	out, err := s.YearInReview(ctx, alice, 2026)
	if err != nil {
		t.Fatalf("summary: %v", err)
	}
	if got := tasteKeys(t, out, "genres", "genre"); len(got) != 2 || got[0] != "Action" || got[1] != "Science Fiction" {
		t.Errorf("genres = %v, want [Action Science Fiction]", got)
	}
	if got := tasteKeys(t, out, "countries", "country"); len(got) != 2 {
		t.Errorf("countries = %v, want GB and US", got)
	}
	if got := tasteKeys(t, out, "languages", "language"); len(got) != 1 || got[0] != "en" {
		t.Errorf("languages = %v, want [en]", got)
	}
}

// The refresh job backfills rows cached before metadata was stored, leaves
// charted titles to the metadata job, and refetches everything on force.
func TestRefreshTrackedTitleMetadata(t *testing.T) {
	s, src, alice, _, db := newTrackingEnvDB(t)
	ctx := context.Background()
	mustLog(t, s, alice, WatchInput{Kind: "movie", TmdbID: "27205", EndedAt: "2026-03-01T22:00:00Z"})
	mustLog(t, s, alice, WatchInput{Kind: "movie", TmdbID: "155", EndedAt: "2026-03-02T22:00:00Z"})
	// Both cached the old way (no metadata); 155 has since charted.
	if _, err := db.Exec(`UPDATE tracked_titles SET genres = NULL, origin_countries = NULL, original_language = NULL`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO tmdb_titles (tmdb_kind, tmdb_id, title, genres) VALUES ('movie', '155', 'The Dark Knight', '["Crime"]')`); err != nil {
		t.Fatal(err)
	}
	out, err := s.YearInReview(ctx, alice, 2026)
	if err != nil {
		t.Fatal(err)
	}
	if got := tasteKeys(t, out, "genres", "genre"); len(got) != 1 || got[0] != "Crime" {
		t.Fatalf("genres before refresh = %v, want only the charted title's [Crime]", got)
	}

	src.details["movie/27205"] = client.TMDBTitleDetails{Title: "Inception", Runtime: 148,
		Genres: []string{"Science Fiction"}, OriginalLanguage: "en", Found: true}
	titles := NewTrackedTitleService(slog.New(slog.NewTextHandler(io.Discard, nil)), src, repository.NewTrackingRepository(db), nil)
	calls := src.calls
	rep, err := titles.RefreshMetadata(ctx, false, nil)
	if err != nil {
		t.Fatalf("refresh: %v", err)
	}
	if rep.Titles != 1 || rep.Due != 1 || rep.Fetched != 1 || src.calls-calls != 1 {
		t.Errorf("report = %+v after %d calls, want the one uncharted title fetched", rep, src.calls-calls)
	}
	out, err = s.YearInReview(ctx, alice, 2026)
	if err != nil {
		t.Fatal(err)
	}
	if got := tasteKeys(t, out, "genres", "genre"); len(got) != 2 {
		t.Errorf("genres after refresh = %v, want Crime and Science Fiction", got)
	}

	// Nothing is due once filled, even when TMDB lists no genres ('[]').
	src.details["movie/27205"] = client.TMDBTitleDetails{Title: "Inception", Found: true}
	if rep, err = titles.RefreshMetadata(ctx, true, nil); err != nil || rep.Due != 1 || rep.Fetched != 1 {
		t.Fatalf("forced refresh = %+v, %v; want 1 due and fetched", rep, err)
	}
	if rep, err = titles.RefreshMetadata(ctx, false, nil); err != nil || rep.Due != 0 {
		t.Errorf("refresh after a title with no genres = %+v, %v; want nothing due", rep, err)
	}

	src.enabled = false
	if rep, err = titles.RefreshMetadata(ctx, false, nil); err != nil || rep.Skipped == "" {
		t.Errorf("refresh without TMDB = %+v, %v; want skipped", rep, err)
	}
}
