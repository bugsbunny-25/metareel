package service

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/bugsbunny-25/metareel/internal/client"
	"github.com/bugsbunny-25/metareel/internal/repository"
)

func newListEnv(t *testing.T) (*ListService, *TrackingService, int64, int64, *sql.DB) {
	t.Helper()
	s, _, alice, bob, db := newTrackingEnvDB(t)
	return NewListService(repository.NewListsRepository(db), nil, s), s, alice, bob, db
}

func ref(kind, id string) repository.ListTitleRef { return repository.ListTitleRef{Kind: kind, ID: id} }

func listIDs(out map[string]any) string {
	var ids []string
	for _, t := range out["titles"].([]repository.UserListTitle) {
		ids = append(ids, t.ID)
	}
	return strings.Join(ids, " ")
}

func TestLists(t *testing.T) {
	lists, tracking, alice, bob, _ := newListEnv(t)
	ctx := context.Background()

	name, note := "  Bank   holiday films ", " for the sofa "
	out, err := lists.Create(ctx, alice, ListInput{Name: &name, Note: &note, Titles: []repository.ListTitleRef{ref("movie", "27205")}})
	if err != nil {
		t.Fatal(err)
	}
	sum := out["list"].(ListSummary)
	if sum.Name != "Bank holiday films" || sum.Note == nil || *sum.Note != "for the sofa" || !sum.Numbered || sum.Titles != 1 || sum.Seen != 0 {
		t.Fatalf("created = %+v", sum)
	}
	id := sum.ID

	for _, r := range []repository.ListTitleRef{ref("movie", "155"), ref("tv", "1396"), ref("movie", "155")} {
		if out, err = lists.AddTitle(ctx, alice, id, r, 0); err != nil {
			t.Fatal(err)
		}
	}
	if got := listIDs(out); got != "27205 155 1396" {
		t.Fatalf("order = %s; adding a title twice must not repeat or move it", got)
	}

	// Seen comes from the diary: a film once, a show when nothing aired is left.
	mustLog(t, tracking, alice, WatchInput{Kind: "movie", TmdbID: "155", EndedAt: "2026-03-01T22:00:00Z"})
	one := int64(1)
	if _, err := tracking.MarkEpisodes(ctx, alice, "1396", MarkEpisodesInput{Scope: ScopeSeason, SeasonNumber: &one}); err != nil {
		t.Fatal(err)
	}
	if out, _ = lists.Get(ctx, alice, id); out["list"].(ListSummary).Seen != 1 {
		t.Errorf("seen = %d with a show part-way, want 1", out["list"].(ListSummary).Seen)
	}
	if show := out["titles"].([]repository.UserListTitle)[2]; show.WatchedEpisodes != 3 || show.AiredEpisodes != 5 || show.Seen {
		t.Errorf("show = %+v, want 3 of 5 and not seen", show)
	}
	if _, err := tracking.MarkEpisodes(ctx, alice, "1396", MarkEpisodesInput{Scope: ScopeAll}); err != nil {
		t.Fatal(err)
	}
	if out, _ = lists.Get(ctx, alice, id); out["list"].(ListSummary).Seen != 2 {
		t.Errorf("seen = %d, want 2", out["list"].(ListSummary).Seen)
	}

	// Reorder: named first, the rest after; unknown and repeated names ignored.
	out, err = lists.Reorder(ctx, alice, id, []repository.ListTitleRef{ref("tv", "1396"), ref("movie", "1"), ref("tv", "1396"), ref("movie", "155")})
	if err != nil || listIDs(out) != "1396 155 27205" {
		t.Fatalf("reordered = %s, %v", listIDs(out), err)
	}
	// Remove and put back where it was, as Undo does.
	for range 2 { // a repeated removal is no error
		if err := lists.RemoveTitle(ctx, alice, id, ref("movie", "155")); err != nil {
			t.Fatal(err)
		}
	}
	if out, err = lists.AddTitle(ctx, alice, id, ref("movie", "155"), 2); err != nil || listIDs(out) != "1396 155 27205" {
		t.Fatalf("after undo = %s, %v", listIDs(out), err)
	}

	// Only what isn't started goes on the watchlist.
	added, err := lists.AddToWatchlist(ctx, alice, id)
	if err != nil || fmt.Sprint(added["added"]) != "[{movie 27205}]" {
		t.Fatalf("added to watchlist = %v, %v", added["added"], err)
	}
	if again, _ := lists.AddToWatchlist(ctx, alice, id); len(again["added"].([]repository.ListTitleRef)) != 0 {
		t.Errorf("adding again = %v, want nothing", again)
	}

	all, err := lists.All(ctx, alice, "movie", "155")
	if err != nil {
		t.Fatal(err)
	}
	if l := all["lists"].([]ListSummary); len(l) != 1 || l[0].Contains == nil || !*l[0].Contains || l[0].Titles != 3 {
		t.Errorf("all = %+v", l)
	}

	off, empty := false, ""
	out, err = lists.Update(ctx, alice, id, ListInput{Numbered: &off, Note: &empty})
	if sum = out["list"].(ListSummary); err != nil || sum.Numbered || sum.Note != nil || sum.Name != "Bank holiday films" {
		t.Errorf("updated = %+v, %v", sum, err)
	}

	// Nobody else can see or change it.
	if l, _ := lists.All(ctx, bob, "", ""); len(l["lists"].([]ListSummary)) != 0 {
		t.Error("bob sees alice's list")
	}
	_, get := lists.Get(ctx, bob, id)
	_, upd := lists.Update(ctx, bob, id, ListInput{Name: &name})
	_, add := lists.AddTitle(ctx, bob, id, ref("movie", "155"), 0)
	_, ord := lists.Reorder(ctx, bob, id, []repository.ListTitleRef{ref("movie", "155")})
	_, wl := lists.AddToWatchlist(ctx, bob, id)
	for what, err := range map[string]error{"get": get, "update": upd, "add": add, "reorder": ord, "watchlist": wl,
		"remove": lists.RemoveTitle(ctx, bob, id, ref("movie", "155")), "delete": lists.Delete(ctx, bob, id)} {
		if !errors.Is(err, sql.ErrNoRows) {
			t.Errorf("bob's %s = %v, want not found", what, err)
		}
	}

	if err := lists.Delete(ctx, alice, id); err != nil {
		t.Fatal(err)
	}
	if err := lists.Delete(ctx, alice, id); !errors.Is(err, sql.ErrNoRows) {
		t.Errorf("deleting twice = %v", err)
	}
	if st, _ := tracking.GetTitleState(ctx, alice, "movie", "155"); st["state"].(*repository.UserTitle).WatchCount != 1 {
		t.Error("deleting a list touched the diary")
	}
}

func TestListValidation(t *testing.T) {
	lists, _, alice, _, _ := newListEnv(t)
	ctx := context.Background()
	str := func(s string) *string { return &s }
	for name, in := range map[string]ListInput{
		"no name":    {},
		"blank name": {Name: str("  ")},
		"long name":  {Name: str(strings.Repeat("x", 101))},
		"long note":  {Name: str("a"), Note: str(strings.Repeat("x", 1001))},
		"bad title":  {Name: str("a"), Titles: []repository.ListTitleRef{ref("person", "1")}},
	} {
		if _, err := lists.Create(ctx, alice, in); !isValidation(err) {
			t.Errorf("%s: %v, want a validation error", name, err)
		}
	}
	out, err := lists.Create(ctx, alice, ListInput{Name: str("a")})
	if err != nil {
		t.Fatal(err)
	}
	id := out["list"].(ListSummary).ID
	if _, err := lists.AddTitle(ctx, alice, id, ref("movie", "424242"), 0); !errors.Is(err, ErrTrackedTitleUnknown) {
		t.Errorf("a title TMDB doesn't have = %v", err)
	}
	if _, err := lists.Reorder(ctx, alice, id, nil); !isValidation(err) {
		t.Errorf("empty order = %v", err)
	}
}

// The undo of a bulk mark removes exactly the watches it stored.
func TestUnmarkWatchesByID(t *testing.T) {
	s, _, alice, bob := newTrackingEnv(t)
	ctx := context.Background()
	two, one := int64(2), int64(1)
	mustLog(t, s, alice, WatchInput{Kind: "tv", TmdbID: "1396", SeasonNumber: &one, EpisodeNumber: &one, EndedAt: "2026-03-01T22:00:00Z"})
	out, err := s.MarkEpisodes(ctx, alice, "1396", MarkEpisodesInput{Scope: ScopeUpTo, SeasonNumber: &two, EpisodeNumber: &one})
	if err != nil || out["marked"] != 3 {
		t.Fatalf("marked = %v, %v", out["marked"], err)
	}
	ids := out["watch_ids"].([]int64)
	if out, err = s.UnmarkWatches(ctx, bob, "1396", ids, false); err != nil || out["removed"] != int64(0) {
		t.Fatalf("bob removed %v, %v", out["removed"], err)
	}
	for _, want := range []int64{3, 0} { // repeating it is safe
		if out, err = s.UnmarkWatches(ctx, alice, "1396", ids, false); err != nil || out["removed"] != want {
			t.Fatalf("removed = %v, %v; want %d", out["removed"], err, want)
		}
	}
	st, _ := s.GetTitleState(ctx, alice, "tv", "1396")
	if u := st["state"].(*repository.UserTitle); u.EpisodesWatched != 1 || u.Status != StatusWatching {
		t.Errorf("after undo = %+v, want the first episode still watched", u)
	}
	if _, err := s.UnmarkWatches(ctx, alice, "1396", nil, false); !isValidation(err) {
		t.Errorf("no ids = %v", err)
	}
}

// The watchlist carries genres and the IMDb rating, for a title that never
// charted too; unknown ones are left out.
func TestWatchlistFilterFields(t *testing.T) {
	s, src, alice, _, db := newTrackingEnvDB(t)
	ctx := context.Background()
	src.details["movie/27205"] = client.TMDBTitleDetails{Title: "Inception", Genres: []string{"Action", "Science Fiction"}, ImdbID: "tt1375666", Found: true}
	if _, err := db.Exec(`INSERT INTO imdb_ratings (imdb_id, average_rating, num_votes) VALUES ('tt1375666', 8.8, 100), ('tt0468569', 9.0, 100)`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO tmdb_titles (tmdb_kind, tmdb_id, title, genres, imdb_id) VALUES ('movie', '155', 'The Dark Knight', '["Crime"]', 'tt0468569')`); err != nil {
		t.Fatal(err)
	}
	status := StatusWatchlist
	for _, id := range []string{"27205", "155", "999"} {
		if _, err := s.SetTitleState(ctx, alice, "movie", id, TitleStateInput{Status: &status}); err != nil {
			t.Fatal(err)
		}
	}
	out, err := s.ListTitles(ctx, alice, ListTitlesInput{Status: StatusWatchlist})
	if err != nil {
		t.Fatal(err)
	}
	rows := out["titles"].([]repository.UserTitle)
	if len(rows) != 3 || fmt.Sprint(rows[0].Genres) != "[Action Science Fiction]" || rows[0].ImdbRating == nil || *rows[0].ImdbRating != 8.8 ||
		fmt.Sprint(rows[1].Genres) != "[Crime]" || rows[1].ImdbRating == nil || *rows[1].ImdbRating != 9 ||
		len(rows[2].Genres) != 0 || rows[2].ImdbRating != nil {
		t.Errorf("rows = %+v", rows)
	}
}
