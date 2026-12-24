package service

import (
	"context"
	"errors"
	"fmt"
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
	titles.gap = 0
	calls := src.calls
	rep, err := titles.RefreshMetadata(ctx, false, nil)
	if err != nil {
		t.Fatalf("refresh: %v", err)
	}
	if rep.Titles != 1 || rep.Due != 1 || rep.Fetched != 1 || rep.Credits != 1 || src.calls-calls != 1 {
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

// The backdrop comes with the title for a film that never charted, is left
// out when TMDB has none, and is backfilled for rows cached before it was
// stored; a charted title's own comes first.
func TestTrackedTitleBackdrop(t *testing.T) {
	s, src, alice, _, db := newTrackingEnvDB(t)
	ctx := context.Background()
	src.details["movie/27205"] = client.TMDBTitleDetails{Title: "Inception", BackdropPath: "/wide.jpg", Found: true}
	src.details["movie/155"] = client.TMDBTitleDetails{Title: "The Dark Knight", Found: true}
	backdrop := func(id string) any {
		t.Helper()
		out, err := s.GetTitleState(ctx, alice, "movie", id)
		if err != nil {
			t.Fatal(err)
		}
		return out["title"].(map[string]any)["backdrop_path"]
	}
	if got := backdrop("27205"); got != "/wide.jpg" {
		t.Errorf("backdrop = %v, want /wide.jpg", got)
	}
	if got := backdrop("155"); got != nil {
		t.Errorf("backdrop = %v, want none", got)
	}

	if _, err := db.Exec(`UPDATE tracked_titles SET backdrop_path = NULL WHERE tmdb_id = '27205'`); err != nil {
		t.Fatal(err)
	}
	titles := NewTrackedTitleService(slog.New(slog.NewTextHandler(io.Discard, nil)), src, repository.NewTrackingRepository(db), nil)
	titles.gap = 0
	// Only the row without one is due: 155 has none on TMDB ('').
	if _, err := db.Exec(`UPDATE tracked_titles SET credits_fetched_at = CURRENT_TIMESTAMP`); err != nil {
		t.Fatal(err)
	}
	if rep, err := titles.RefreshMetadata(ctx, false, nil); err != nil || rep.Due != 1 || rep.Fetched != 1 {
		t.Fatalf("refresh = %+v, %v; want the one row without a backdrop", rep, err)
	}
	if got := backdrop("27205"); got != "/wide.jpg" {
		t.Errorf("backdrop after refresh = %v, want /wide.jpg", got)
	}

	if _, err := db.Exec(`INSERT INTO tmdb_titles (tmdb_kind, tmdb_id, title, backdrop_path) VALUES ('movie', '27205', 'Inception', '/charted.jpg')`); err != nil {
		t.Fatal(err)
	}
	if got := backdrop("27205"); got != "/charted.jpg" {
		t.Errorf("charted backdrop = %v, want /charted.jpg", got)
	}
}

// A title TMDB no longer has (404) is stamped and not asked for again; a run
// where every request fails is an error, and a run of failures stops early.
func TestRefreshTrackedTitleMetadataFailures(t *testing.T) {
	s, src, alice, _, db := newTrackingEnvDB(t)
	ctx := context.Background()
	for i := range 25 {
		src.details[fmt.Sprint("movie/", 1000+i)] = client.TMDBTitleDetails{Title: "Film", Found: true}
		mustLog(t, s, alice, WatchInput{Kind: "movie", TmdbID: fmt.Sprint(1000 + i), EndedAt: "2026-03-01T22:00:00Z"})
	}
	if _, err := db.Exec(`UPDATE tracked_titles SET title = 'Kept', genres = NULL, origin_countries = NULL, credits_fetched_at = NULL`); err != nil {
		t.Fatal(err)
	}
	titles := NewTrackedTitleService(slog.New(slog.NewTextHandler(io.Discard, nil)), src, repository.NewTrackingRepository(db), nil)
	titles.gap = 0

	// TMDB down: the run stops after creditsMaxFailStreak and reports it.
	src.err = errors.New("tmdb: 503")
	calls := src.calls
	rep, err := titles.RefreshMetadata(ctx, false, nil)
	if err == nil || rep.Failed != creditsMaxFailStreak || src.calls-calls != creditsMaxFailStreak {
		t.Fatalf("all failing = %+v after %d calls, %v; want an error after %d", rep, src.calls-calls, err, creditsMaxFailStreak)
	}

	// A few failures and nothing else is still an error.
	if _, err := db.Exec(`DELETE FROM tracked_titles WHERE tmdb_id != '1000'`); err != nil {
		t.Fatal(err)
	}
	if rep, err := titles.RefreshMetadata(ctx, false, nil); err == nil || rep.Failed != 1 {
		t.Fatalf("one failing = %+v, %v; want an error", rep, err)
	}

	// Not on TMDB (no details): stamped, display data kept, not due again.
	src.err = nil
	delete(src.details, "movie/1000")
	if _, err := db.Exec(`UPDATE tracked_titles SET fetched_at = '2020-01-01 00:00:00' WHERE tmdb_id = '1000'`); err != nil {
		t.Fatal(err)
	}
	if rep, err := titles.RefreshMetadata(ctx, false, nil); err != nil || rep.Missing != 1 {
		t.Fatalf("missing = %+v, %v", rep, err)
	}
	var title, fetchedAt string
	if err := db.QueryRow(`SELECT title, fetched_at FROM tracked_titles WHERE tmdb_id = '1000'`).Scan(&title, &fetchedAt); err != nil || title != "Kept" {
		t.Fatalf("title after 404 = %q, %v; want kept", title, err)
	}
	// fetched_at is stamped too, so the title stops sorting as the oldest.
	if fetchedAt <= "2020-01-01 00:00:00" {
		t.Fatalf("fetched_at after 404 = %q, want stamped now", fetchedAt)
	}
	if rep, err := titles.RefreshMetadata(ctx, false, nil); err != nil || rep.Due != 0 {
		t.Fatalf("after 404 = %+v, %v; want nothing due", rep, err)
	}
}

// personNames returns the names in a People ranking.
func personNames(t *testing.T, out map[string]any) []string {
	t.Helper()
	var got []string
	for _, p := range out["people"].([]repository.PersonStat) {
		got = append(got, p.Name)
	}
	return got
}

// A title that never charted counts in People stats from the credits
// tracking cached with it; a charted title whose credits were fetched keeps
// its chart-side credits, and one whose credits were not falls back.
func TestStatsPeopleNonChartingTitles(t *testing.T) {
	s, src, alice, _, db := newTrackingEnvDB(t)
	ctx := context.Background()
	src.details["movie/27205"] = client.TMDBTitleDetails{Title: "Inception", Found: true, Credits: &client.TMDBCredits{
		Cast: []client.TMDBCredit{{PersonID: 6193, Name: "Leonardo DiCaprio", Department: "Acting", Character: "Cobb"}},
		Crew: []client.TMDBCredit{{PersonID: 525, Name: "Christopher Nolan", Department: "Directing", Job: "Director"},
			{PersonID: 999, Name: "Grip", Department: "Crew", Job: "Key Grip"}}, // not a kept job
	}}
	src.details["movie/155"] = client.TMDBTitleDetails{Title: "The Dark Knight", Found: true, Credits: &client.TMDBCredits{
		Cast: []client.TMDBCredit{{PersonID: 3894, Name: "Christian Bale", Department: "Acting"}},
	}}
	src.details["movie/1124"] = client.TMDBTitleDetails{Title: "The Prestige", Found: true, Credits: &client.TMDBCredits{
		Cast: []client.TMDBCredit{{PersonID: 3894, Name: "Christian Bale", Department: "Acting"}},
		Crew: []client.TMDBCredit{{PersonID: 525, Name: "Christopher Nolan", Department: "Directing", Job: "Director"}},
	}}
	mustLog(t, s, alice, WatchInput{Kind: "movie", TmdbID: "27205", EndedAt: "2026-03-01T22:00:00Z"})
	mustLog(t, s, alice, WatchInput{Kind: "movie", TmdbID: "155", EndedAt: "2026-03-02T22:00:00Z"})
	mustLog(t, s, alice, WatchInput{Kind: "movie", TmdbID: "1124", EndedAt: "2026-03-03T22:00:00Z"})

	// 155 has since charted and the credits job fetched its credits; 1124
	// charted too, but its credits were not fetched yet.
	for _, q := range []string{
		`INSERT INTO tmdb_titles (tmdb_kind, tmdb_id, title, credits_fetched_at) VALUES ('movie', '155', 'The Dark Knight', CURRENT_TIMESTAMP)`,
		`INSERT INTO tmdb_titles (tmdb_kind, tmdb_id, title) VALUES ('movie', '1124', 'The Prestige')`,
		`INSERT INTO tmdb_people (person_id, name) VALUES (1810, 'Heath Ledger')`,
		`INSERT INTO tmdb_credits (tmdb_kind, tmdb_id, person_id, credit_type, job, department, credit_order)
		 VALUES ('movie', '155', 1810, 'cast', '', 'Acting', 0)`,
	} {
		if _, err := db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}

	cast, err := s.TopPeople(ctx, alice, "", "", "", 10)
	if err != nil {
		t.Fatal(err)
	}
	// Bale counts once (The Prestige, from tracking), not for The Dark
	// Knight, whose chart-side credits list only Ledger.
	got := personNames(t, cast)
	want := []string{"Christian Bale", "Heath Ledger", "Leonardo DiCaprio"}
	if len(got) != len(want) {
		t.Fatalf("cast = %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("cast = %v, want %v", got, want)
		}
	}
	for _, p := range cast["people"].([]repository.PersonStat) {
		if p.Titles != 1 {
			t.Errorf("%s titles = %d, want 1", p.Name, p.Titles)
		}
	}
	directors, err := s.TopPeople(ctx, alice, "", "", "Director", 10)
	if err != nil {
		t.Fatal(err)
	}
	if ps := directors["people"].([]repository.PersonStat); len(ps) != 1 || ps[0].Name != "Christopher Nolan" || ps[0].Titles != 2 {
		t.Errorf("directors = %+v, want Nolan on 2 titles", ps)
	}
	if grips, err := s.TopPeople(ctx, alice, "", "", "Key Grip", 10); err != nil || len(grips["people"].([]repository.PersonStat)) != 0 {
		t.Errorf("key grips = %v, %v; want none (job not kept)", grips, err)
	}

	// Pruning keeps people only tracked titles credit.
	n, err := repository.NewCreditsRepository(db).PruneOrphanPeople(ctx)
	if err != nil || n != 0 {
		t.Errorf("pruned %d, %v; want 0", n, err)
	}
}

// The refresh job backfills credits of rows cached before credits were
// stored (one request brings details and credits), and their people then
// count in People stats.
func TestRefreshTrackedTitleCredits(t *testing.T) {
	s, src, alice, _, db := newTrackingEnvDB(t)
	ctx := context.Background()
	src.details["movie/27205"] = client.TMDBTitleDetails{Title: "Inception", Genres: []string{"Action"}, Found: true}
	src.details["tv/1396"] = client.TMDBTitleDetails{Title: "Breaking Bad", Genres: []string{"Drama"}, Found: true}
	mustLog(t, s, alice, WatchInput{Kind: "movie", TmdbID: "27205", EndedAt: "2026-03-01T22:00:00Z"})
	if _, err := s.titles.Resolve(ctx, "tv", "1396"); err != nil {
		t.Fatal(err)
	}
	// Both cached before credits were stored; genres are already there.
	if _, err := db.Exec(`UPDATE tracked_titles SET credits_fetched_at = NULL`); err != nil {
		t.Fatal(err)
	}
	src.details["movie/27205"] = client.TMDBTitleDetails{Title: "Inception", Genres: []string{"Action"}, Found: true,
		Credits: &client.TMDBCredits{Cast: []client.TMDBCredit{{PersonID: 6193, Name: "Leonardo DiCaprio", Department: "Acting"}}}}
	src.details["tv/1396"] = client.TMDBTitleDetails{Title: "Breaking Bad", Genres: []string{"Drama"}, Found: true,
		Credits: &client.TMDBCredits{Crew: []client.TMDBCredit{{PersonID: 66633, Name: "Vince Gilligan", Department: "Writing", Job: "Creator"}}}}

	titles := NewTrackedTitleService(slog.New(slog.NewTextHandler(io.Discard, nil)), src, repository.NewTrackingRepository(db), nil)
	titles.gap = 0
	calls := src.calls
	rep, err := titles.RefreshMetadata(ctx, false, nil)
	if err != nil {
		t.Fatal(err)
	}
	if rep.Due != 2 || rep.Fetched != 2 || rep.Credits != 2 || src.calls-calls != 2 {
		t.Fatalf("report = %+v after %d calls, want 2 due, fetched with credits in one call each", rep, src.calls-calls)
	}
	var stored int
	if err := db.QueryRow(`SELECT COUNT(*) FROM tracked_title_credits`).Scan(&stored); err != nil || stored != 2 {
		t.Fatalf("stored credits = %d, %v; want 2", stored, err)
	}
	cast, err := s.TopPeople(ctx, alice, "", "", "", 10)
	if err != nil {
		t.Fatal(err)
	}
	if got := personNames(t, cast); len(got) != 1 || got[0] != "Leonardo DiCaprio" {
		t.Errorf("cast = %v, want [Leonardo DiCaprio]", got)
	}

	// Filled: nothing due, even for a title TMDB lists no credits for.
	src.details["movie/27205"] = client.TMDBTitleDetails{Title: "Inception", Genres: []string{"Action"}, Found: true}
	if rep, err = titles.RefreshMetadata(ctx, true, nil); err != nil || rep.Due != 2 {
		t.Fatalf("forced refresh = %+v, %v; want 2 due", rep, err)
	}
	if err := db.QueryRow(`SELECT COUNT(*) FROM tracked_title_credits`).Scan(&stored); err != nil || stored != 1 {
		t.Errorf("stored credits after refetch = %d, %v; want 1 (Inception's replaced by none)", stored, err)
	}
	if rep, err = titles.RefreshMetadata(ctx, false, nil); err != nil || rep.Due != 0 {
		t.Errorf("refresh after filling = %+v, %v; want nothing due", rep, err)
	}
}
