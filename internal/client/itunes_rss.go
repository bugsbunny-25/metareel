package client

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// ITunesRSS reads Apple's public iTunes Store charts (no key): the top
// movies of a storefront right now. It only ever has the current chart, so
// it can check today's Apple TV Store chart but not past days.
type ITunesRSS struct {
	http    *http.Client
	baseURL string // https://itunes.apple.com
}

func NewITunesRSS(timeout time.Duration) *ITunesRSS {
	if timeout <= 0 || timeout > 15*time.Second {
		timeout = 15 * time.Second // a check, not worth holding a scrape up for
	}
	return &ITunesRSS{http: &http.Client{Timeout: timeout}, baseURL: "https://itunes.apple.com"}
}

// ITunesMovie is one row of the top movies feed.
type ITunesMovie struct {
	Rank        int    // 1-based position in the feed
	AppleID     string // e.g. "6829126960"
	Name        string // e.g. "Dr. Seuss' How the Grinch Stole Christmas"
	ReleaseDate string // YYYY-MM-DD, "" if unknown
}

// Year is the release year, 0 if unknown.
func (m ITunesMovie) Year() int {
	var y int
	if len(m.ReleaseDate) >= 4 {
		_, _ = fmt.Sscanf(m.ReleaseDate[:4], "%d", &y)
	}
	return y
}

// maxFeedBytes caps what is read of a response (25 entries are ~60 KB).
const maxFeedBytes = 4 << 20

// TopMovies returns the storefront's top movies (country: ISO 3166-1
// alpha-2), at most limit (1..100). An empty feed is an empty slice; an
// unknown storefront, a non-200 answer or a body that isn't the expected
// JSON is an error.
func (c *ITunesRSS) TopMovies(ctx context.Context, country string, limit int) ([]ITunesMovie, error) {
	country = strings.ToLower(strings.TrimSpace(country))
	if len(country) != 2 {
		return nil, fmt.Errorf("itunes rss: invalid country %q", country)
	}
	if limit < 1 || limit > 100 {
		limit = 25
	}
	u := fmt.Sprintf("%s/%s/rss/topmovies/limit=%d/json", c.baseURL, country, limit)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, fmt.Errorf("itunes rss: %w", err)
	}
	req.Header.Set("Accept", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, fmt.Errorf("itunes rss %s: %w", country, err)
	}
	defer func() { _ = resp.Body.Close() }()
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxFeedBytes))
	if err != nil {
		return nil, fmt.Errorf("itunes rss %s: read: %w", country, err)
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("itunes rss %s: status %d", country, resp.StatusCode)
	}
	return parseITunesTopMovies(body)
}

type itunesLabel struct {
	Label string `json:"label"`
}

type itunesEntry struct {
	Name itunesLabel `json:"im:name"`
	ID   struct {
		Attributes struct {
			ID string `json:"im:id"`
		} `json:"attributes"`
	} `json:"id"`
	ReleaseDate itunesLabel `json:"im:releaseDate"`
}

func parseITunesTopMovies(body []byte) ([]ITunesMovie, error) {
	var doc struct {
		Feed *struct {
			Entry json.RawMessage `json:"entry"`
		} `json:"feed"`
	}
	if err := json.Unmarshal(body, &doc); err != nil {
		return nil, fmt.Errorf("itunes rss: decode: %w", err)
	}
	if doc.Feed == nil {
		return nil, fmt.Errorf("itunes rss: no feed in response")
	}
	raw := bytes.TrimSpace(doc.Feed.Entry)
	var entries []itunesEntry
	switch {
	case len(raw) == 0 || bytes.Equal(raw, []byte("null")):
		return []ITunesMovie{}, nil // the storefront has no chart right now
	case raw[0] == '{': // a feed of one entry is an object, not a list
		var e itunesEntry
		if err := json.Unmarshal(raw, &e); err != nil {
			return nil, fmt.Errorf("itunes rss: decode entry: %w", err)
		}
		entries = []itunesEntry{e}
	default:
		if err := json.Unmarshal(raw, &entries); err != nil {
			return nil, fmt.Errorf("itunes rss: decode entries: %w", err)
		}
	}
	out := make([]ITunesMovie, 0, len(entries))
	for i, e := range entries {
		m := ITunesMovie{Rank: i + 1, AppleID: strings.TrimSpace(e.ID.Attributes.ID), Name: strings.TrimSpace(e.Name.Label)}
		if d := e.ReleaseDate.Label; len(d) >= 10 {
			if _, err := time.Parse("2006-01-02", d[:10]); err == nil {
				m.ReleaseDate = d[:10]
			}
		}
		if m.Name == "" || !isDigits(m.AppleID) {
			continue // keep the rank numbering; just don't offer a broken row
		}
		out = append(out, m)
	}
	return out, nil
}
