package client

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

const itunesTwoEntries = `{"feed":{"updated":{"label":"2026-12-07T22:04:29-07:00"},"entry":[
 {"im:name":{"label":"Illumination Presents: Dr. Seuss' The Grinch"},"id":{"label":"https://itunes.apple.com/us/movie/x/id1440766431","attributes":{"im:id":"1440766431"}},"im:releaseDate":{"label":"2018-11-09T00:00:00-07:00"}},
 {"im:name":{"label":"Dr. Seuss' How the Grinch Stole Christmas"},"id":{"attributes":{"im:id":"271743745"}},"im:releaseDate":{"label":"2000-11-17T00:00:00-07:00"}}]}}`

func TestITunesRSSTopMovies(t *testing.T) {
	var path string
	tests := []struct {
		name    string
		status  int
		body    string
		want    []ITunesMovie
		wantErr string
	}{
		{name: "list", status: 200, body: itunesTwoEntries, want: []ITunesMovie{
			{Rank: 1, AppleID: "1440766431", Name: "Illumination Presents: Dr. Seuss' The Grinch", ReleaseDate: "2018-11-09"},
			{Rank: 2, AppleID: "271743745", Name: "Dr. Seuss' How the Grinch Stole Christmas", ReleaseDate: "2000-11-17"},
		}},
		{name: "one entry is an object", status: 200,
			body: `{"feed":{"entry":{"im:name":{"label":"Elf"},"id":{"attributes":{"im:id":"12"}},"im:releaseDate":{"label":"bad"}}}}`,
			want: []ITunesMovie{{Rank: 1, AppleID: "12", Name: "Elf"}}},
		{name: "no entries", status: 200, body: `{"feed":{"title":{"label":"Top Films"}}}`, want: []ITunesMovie{}},
		{name: "broken rows dropped, ranks kept", status: 200,
			body: `{"feed":{"entry":[{"im:name":{"label":""},"id":{"attributes":{"im:id":"1"}}},{"im:name":{"label":"B"},"id":{"attributes":{"im:id":"x"}}},{"im:name":{"label":"C"},"id":{"attributes":{"im:id":"3"}}}]}}`,
			want: []ITunesMovie{{Rank: 3, AppleID: "3", Name: "C"}}},
		{name: "unknown storefront", status: 400, body: `<html>`, wantErr: "status 400"},
		{name: "not json", status: 200, body: `<html>`, wantErr: "decode"},
		{name: "no feed", status: 200, body: `{}`, wantErr: "no feed"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				path = r.URL.Path
				w.WriteHeader(tc.status)
				_, _ = w.Write([]byte(tc.body))
			}))
			defer srv.Close()
			c := NewITunesRSS(time.Second)
			c.baseURL = srv.URL
			got, err := c.TopMovies(context.Background(), "US", 25)
			if tc.wantErr != "" {
				if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
					t.Fatalf("err = %v, want %q", err, tc.wantErr)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if path != "/us/rss/topmovies/limit=25/json" {
				t.Errorf("path = %s", path)
			}
			if len(got) != len(tc.want) {
				t.Fatalf("got %+v, want %+v", got, tc.want)
			}
			for i := range got {
				if got[i] != tc.want[i] {
					t.Errorf("row %d = %+v, want %+v", i, got[i], tc.want[i])
				}
			}
		})
	}
	if y := (ITunesMovie{ReleaseDate: "2000-11-17"}).Year(); y != 2000 {
		t.Errorf("Year = %d", y)
	}
}

func TestITunesRSSTimeoutAndBadCountry(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		<-r.Context().Done() // never answers
	}))
	defer srv.Close()
	c := NewITunesRSS(50 * time.Millisecond)
	c.baseURL = srv.URL
	if _, err := c.TopMovies(context.Background(), "us", 25); err == nil {
		t.Fatal("want a timeout error")
	}
	if _, err := c.TopMovies(context.Background(), "usa", 25); err == nil || !strings.Contains(err.Error(), "invalid country") {
		t.Fatalf("err = %v", err)
	}
}
