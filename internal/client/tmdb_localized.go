package client

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
)

// TMDBLocalized is a title's text in one language, from its TMDB
// translations: only what TMDB has in that language ("" = no translation;
// the caller falls back to English).
type TMDBLocalized struct {
	Name     string
	Overview string
	// LogoPath: the best-voted logo tagged with the language ("" = none).
	LogoPath string
	// SeasonNames: TV season names in the language, by season number
	// (only seasons TMDB names; nil for movies).
	SeasonNames map[int]string
	// Translated: TMDB has a translation in the language. Its title is
	// often empty when the title is the same in that language; then
	// DefaultName (TMDB's name for the title in that language) is it.
	Translated  bool
	DefaultName string
}

type tmdbLocalizedResp struct {
	Title   string `json:"title"` // movies
	Name    string `json:"name"`  // tv
	Seasons []struct {
		Number int    `json:"season_number"`
		Name   string `json:"name"`
	} `json:"seasons"`
	Translations struct {
		Translations []struct {
			Country  string `json:"iso_3166_1"`
			Language string `json:"iso_639_1"`
			Data     struct {
				Title    string `json:"title"`
				Name     string `json:"name"`
				Overview string `json:"overview"`
			} `json:"data"`
		} `json:"translations"`
	} `json:"translations"`
	Images struct {
		Logos []struct {
			FilePath    string  `json:"file_path"`
			Language    *string `json:"iso_639_1"`
			VoteAverage float64 `json:"vote_average"`
			VoteCount   int     `json:"vote_count"`
		} `json:"logos"`
	} `json:"images"`
}

// Localized fetches a title's name, overview and logo in lang (a BCP 47 tag
// such as de-DE or de) from its TMDB translations and images, in one
// request. It returns nil, nil when TMDB has no such title or no API key is
// configured.
func (c *TMDBClient) Localized(ctx context.Context, kind, tmdbID, lang string) (*TMDBLocalized, error) {
	if !c.Enabled() {
		return nil, nil
	}
	if kind != "movie" && kind != "tv" {
		return nil, fmt.Errorf("invalid tmdb kind %q", kind)
	}
	iso, _, _ := strings.Cut(lang, "-")
	resp, err := c.http.R().
		SetContext(ctx).
		SetQueryParams(map[string]string{"api_key": c.apiKey, "language": lang,
			"append_to_response": "translations,images", "include_image_language": iso}).
		Get(fmt.Sprintf("https://api.themoviedb.org/3/%s/%s", kind, tmdbID))
	if err != nil {
		return nil, fmt.Errorf("tmdb %s localized: %w", kind, redactErr(err))
	}
	if resp.StatusCode() == 404 {
		return nil, nil
	}
	if resp.IsError() {
		return nil, fmt.Errorf("tmdb %s localized status %d", kind, resp.StatusCode())
	}
	return parseLocalized(kind, lang, resp.Body())
}

func parseLocalized(kind, lang string, body []byte) (*TMDBLocalized, error) {
	var r tmdbLocalizedResp
	if err := json.Unmarshal(body, &r); err != nil {
		return nil, fmt.Errorf("tmdb localized: decode: %w", err)
	}
	iso, region, _ := strings.Cut(lang, "-")
	out := &TMDBLocalized{}
	// The translation for the language and region first, then the
	// language's other regions, each field on its own.
	for _, exact := range []bool{true, false} {
		for _, t := range r.Translations.Translations {
			if !strings.EqualFold(t.Language, iso) || (exact && (region == "" || !strings.EqualFold(t.Country, region))) {
				continue
			}
			out.Translated = true
			name := t.Data.Name
			if kind == "movie" {
				name = t.Data.Title
			}
			if out.Name == "" {
				out.Name = strings.TrimSpace(name)
			}
			if out.Overview == "" {
				out.Overview = strings.TrimSpace(t.Data.Overview)
			}
		}
	}
	out.DefaultName = strings.TrimSpace(r.Name)
	if kind == "movie" {
		out.DefaultName = strings.TrimSpace(r.Title)
	}
	logos := r.Images.Logos
	sort.SliceStable(logos, func(i, j int) bool {
		if logos[i].VoteAverage != logos[j].VoteAverage {
			return logos[i].VoteAverage > logos[j].VoteAverage
		}
		return logos[i].VoteCount > logos[j].VoteCount
	})
	for _, l := range logos {
		if l.Language != nil && strings.EqualFold(*l.Language, iso) && l.FilePath != "" {
			out.LogoPath = l.FilePath
			break
		}
	}
	if kind == "tv" {
		out.SeasonNames = map[int]string{}
		for _, s := range r.Seasons {
			if n := strings.TrimSpace(s.Name); n != "" {
				out.SeasonNames[s.Number] = n
			}
		}
	}
	return out, nil
}
