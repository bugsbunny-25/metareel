package client

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"

	"github.com/go-resty/resty/v2"
)

func TestTMDBCredits(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/3/movie/1/credits":
			fmt.Fprint(w, `{"cast": [{"id": 10, "name": " Ryan Gosling ", "character": "Ryland Grace", "order": 0, "known_for_department": "Acting", "profile_path": "/r.jpg"}],
			  "crew": [{"id": 20, "name": "Phil Lord", "department": "Directing", "job": "Director"}, {"id": 21, "name": "Drew", "department": "Writing", "job": "Screenplay"}]}`)
		case "/3/tv/2":
			if r.URL.Query().Get("append_to_response") != "aggregate_credits" {
				t.Errorf("tv append = %q", r.URL.Query().Get("append_to_response"))
			}
			fmt.Fprint(w, `{"name": "BEEF", "created_by": [{"id": 30, "name": "Lee Sung Jin"}],
			  "aggregate_credits": {"cast": [{"id": 40, "name": "Steven Yeun", "order": 0, "total_episode_count": 10,
			    "roles": [{"character": "Cameo", "episode_count": 1}, {"character": "Danny Cho", "episode_count": 10}]}],
			  "crew": [{"id": 30, "name": "Lee Sung Jin", "department": "Directing", "jobs": [{"job": "Director", "episode_count": 3}, {"job": "Writer", "episode_count": 10}]}]}}`)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()
	base, _ := url.Parse(srv.URL)
	c := NewTMDB(resty.New().SetTransport(toServer{base}), "k")
	ctx := context.Background()

	m, err := c.Credits(ctx, "movie", "1")
	if err != nil {
		t.Fatal(err)
	}
	if len(m.Cast) != 1 || m.Cast[0] != (TMDBCredit{PersonID: 10, Name: "Ryan Gosling", ProfilePath: "/r.jpg", KnownFor: "Acting", Department: "Acting", Character: "Ryland Grace"}) ||
		len(m.Crew) != 2 || m.Crew[1].Job != "Screenplay" || m.Crew[1].Order != 1 {
		t.Fatalf("movie credits = %+v", m)
	}
	tv, err := c.Credits(ctx, "tv", "2")
	if err != nil {
		t.Fatal(err)
	}
	if len(tv.Cast) != 1 || tv.Cast[0].Character != "Danny Cho" || tv.Cast[0].Episodes != 10 {
		t.Fatalf("tv cast = %+v", tv.Cast)
	}
	// The creator first, then each crew job.
	if len(tv.Crew) != 3 || tv.Crew[0].Job != "Creator" || tv.Crew[1].Job != "Director" || tv.Crew[1].Episodes != 3 || tv.Crew[2].Job != "Writer" {
		t.Fatalf("tv crew = %+v", tv.Crew)
	}
	if got, err := c.Credits(ctx, "movie", "404"); got != nil || err != nil {
		t.Fatalf("unknown = %+v, %v", got, err)
	}
	if _, err := c.Credits(ctx, "movie", "1/../x"); err == nil {
		t.Fatal("non-numeric id accepted")
	}
	if _, err := c.Credits(ctx, "person", "1"); err == nil {
		t.Fatal("bad kind accepted")
	}
}

// Tracking's details call carries the credits in the same request.
func TestTMDBTitleDetailsCredits(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		appends := r.URL.Query().Get("append_to_response")
		switch r.URL.Path {
		case "/3/movie/1":
			if appends != "credits" {
				t.Errorf("movie append = %q", appends)
			}
			fmt.Fprint(w, `{"title": "Project Hail Mary", "release_date": "2026-03-20",
			  "credits": {"cast": [{"id": 10, "name": "Ryan Gosling", "character": "Ryland Grace", "order": 0}],
			    "crew": [{"id": 20, "name": "Phil Lord", "department": "Directing", "job": "Director"}]}}`)
		case "/3/movie/2":
			fmt.Fprint(w, `{"title": "No credits block"}`)
		case "/3/tv/3":
			if appends != "aggregate_credits,external_ids" {
				t.Errorf("tv append = %q", appends)
			}
			fmt.Fprint(w, `{"name": "BEEF", "first_air_date": "2023-04-06", "external_ids": {"imdb_id": "tt14403178"}, "created_by": [{"id": 30, "name": "Lee Sung Jin"}],
			  "aggregate_credits": {"cast": [{"id": 40, "name": "Steven Yeun", "order": 0, "total_episode_count": 10,
			    "roles": [{"character": "Danny Cho", "episode_count": 10}]}], "crew": []}}`)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()
	base, _ := url.Parse(srv.URL)
	c := NewTMDB(resty.New().SetTransport(toServer{base}), "k")
	ctx := context.Background()

	m, err := c.TitleDetails(ctx, "movie", "1")
	if err != nil || !m.Found || m.Credits == nil {
		t.Fatalf("movie = %+v, %v", m, err)
	}
	if len(m.Credits.Cast) != 1 || m.Credits.Cast[0].Character != "Ryland Grace" || len(m.Credits.Crew) != 1 || m.Credits.Crew[0].Job != "Director" {
		t.Fatalf("movie credits = %+v", m.Credits)
	}
	if none, err := c.TitleDetails(ctx, "movie", "2"); err != nil || !none.Found || none.Credits != nil {
		t.Fatalf("no credits block = %+v, %v; want nil credits", none, err)
	}
	tv, err := c.TitleDetails(ctx, "tv", "3")
	if err != nil || tv.Credits == nil {
		t.Fatalf("tv = %+v, %v", tv, err)
	}
	if len(tv.Credits.Cast) != 1 || tv.Credits.Cast[0].Episodes != 10 || len(tv.Credits.Crew) != 1 || tv.Credits.Crew[0].Job != "Creator" {
		t.Fatalf("tv credits = %+v", tv.Credits)
	}
	if tv.ImdbID != "tt14403178" {
		t.Errorf("tv imdb id = %q", tv.ImdbID)
	}
}
