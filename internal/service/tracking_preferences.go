package service

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
)

// ErrPreferencesChanged: If-Match named a version of the preferences that is
// no longer the stored one (another device saved in between).
var ErrPreferencesChanged = errors.New("preferences changed since they were read")

// Preferences are what a user sets once and expects on every device. Each
// is optional; an unset one falls back to the client's or the server's
// default. Device-only choices (the theme) are not stored here.
type Preferences struct {
	// Country (ISO 3166-1 alpha-2) and Provider (chart service slug) the app
	// opens with on a device that has no choice of its own yet.
	Country  *string `json:"country,omitempty"`
	Provider *string `json:"provider,omitempty"`
	// Currency (ISO 4217) prefilled for ticket and rental prices.
	Currency *string `json:"currency,omitempty"`
	// ScreenUnit is how screen sizes are entered: m or ft.
	ScreenUnit *string `json:"screen_unit,omitempty"`
	// StaleDays is how long without a watch moves a show part way through
	// from "watching" to "stalled" in GET /me/shows (7-365, default 30).
	StaleDays *int `json:"stale_days,omitempty"`
	// Services are the TMDB provider IDs of the streaming services the user
	// pays for (at most 20): Discover's rotation reads them as subscribed.
	Services []int64 `json:"services,omitempty"`
	// NotifyWatchlistArrivals: send a push notification (mobile app) when a
	// title on the watchlist arrives on one of Services (any service when
	// none are listed) in Country. Off unless set.
	NotifyWatchlistArrivals *bool `json:"notify_watchlist_arrivals,omitempty"`
	// Countries are ISO 3166-1 codes in the user's order (at most 20): a
	// title page charts its Top 10 run in the first of them it charted in.
	Countries []string `json:"countries,omitempty"`
	// HideSpoilers: the user's own screens hide the picture, description and
	// guest stars of an episode they haven't watched. On unless set to false.
	// The clients do the hiding; no response leaves anything out.
	HideSpoilers *bool `json:"hide_spoilers,omitempty"`
	// HideEpisodeNames also hides the names ("Episode 4"). Off unless true.
	HideEpisodeNames *bool `json:"hide_episode_names,omitempty"`
	// SetupDone: the first-run setup was finished or skipped, on any device.
	SetupDone *bool `json:"setup_done,omitempty"`
}

const maxPreferredServices = 20

const maxPreferredCountries = 20

var providerSlugRe = regexp.MustCompile(`^[a-z0-9]+(-[a-z0-9]+)*$`)

// Preferences returns the user's preferences and when they were last saved.
func (s *TrackingService) Preferences(ctx context.Context, userID int64) (map[string]any, error) {
	p, updated, err := s.preferences(ctx, userID)
	if err != nil {
		return nil, err
	}
	out := map[string]any{"preferences": p}
	if updated != "" {
		out["updated_at"] = updated
	}
	return out, nil
}

func (s *TrackingService) preferences(ctx context.Context, userID int64) (Preferences, string, error) {
	raw, updated, err := s.read.UserPreferences(ctx, userID)
	if err != nil {
		return Preferences{}, "", err
	}
	var p Preferences
	if err := json.Unmarshal([]byte(raw), &p); err != nil {
		// Stored by this code, so this should not happen; an unreadable row
		// behaves like no preferences rather than breaking every read.
		s.log.Warn("unreadable user preferences", "user_id", userID, "error", err)
		return Preferences{}, updated, nil
	}
	return p, updated, nil
}

// preferencesETag is the strong ETag of stored preferences JSON.
func preferencesETag(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return `"` + hex.EncodeToString(sum[:8]) + `"`
}

// etagMatches reports whether an If-Match header value names etag ("*", or
// a comma-separated list; a weak W/ prefix is ignored).
func etagMatches(ifMatch, etag string) bool {
	for t := range strings.SplitSeq(ifMatch, ",") {
		t = strings.TrimPrefix(strings.TrimSpace(t), "W/")
		if t == "*" || t == etag {
			return true
		}
	}
	return false
}

// PreferencesWithETag returns the user's preferences as Preferences does,
// and the ETag of what is stored.
func (s *TrackingService) PreferencesWithETag(ctx context.Context, userID int64) (map[string]any, string, error) {
	raw, _, err := s.write.UserPreferences(ctx, userID)
	if err != nil {
		return nil, "", err
	}
	out, err := s.Preferences(ctx, userID)
	return out, preferencesETag(raw), err
}

// SetPreferences validates and replaces the user's preferences. Omitted or
// null fields are cleared.
func (s *TrackingService) SetPreferences(ctx context.Context, userID int64, in Preferences) (map[string]any, error) {
	out, _, err := s.SetPreferencesIf(ctx, userID, in, "")
	return out, err
}

// SetPreferencesIf is SetPreferences that saves only while the stored
// preferences still match ifMatch (an If-Match header; "" = always). It
// returns the saved preferences and their new ETag; ErrPreferencesChanged
// when they no longer match.
func (s *TrackingService) SetPreferencesIf(ctx context.Context, userID int64, in Preferences, ifMatch string) (map[string]any, string, error) {
	data, err := validPreferences(in)
	if err != nil {
		return nil, "", err
	}
	if ifMatch == "" {
		if err := s.write.SaveUserPreferences(ctx, userID, data); err != nil {
			return nil, "", err
		}
		return s.PreferencesWithETag(ctx, userID)
	}
	raw, _, err := s.write.UserPreferences(ctx, userID)
	if err != nil {
		return nil, "", err
	}
	if !etagMatches(ifMatch, preferencesETag(raw)) {
		return nil, "", ErrPreferencesChanged
	}
	ok, err := s.write.SaveUserPreferencesIf(ctx, userID, data, raw)
	if err != nil {
		return nil, "", err
	}
	if !ok {
		return nil, "", ErrPreferencesChanged
	}
	return s.PreferencesWithETag(ctx, userID)
}

// PatchPreferences merges the given keys into the user's preferences (a
// null value clears that key; keys not given are kept) and saves them only
// while the stored preferences are still the ones merged into, so two
// devices patching different keys never lose each other's change. With
// ifMatch set it also fails with ErrPreferencesChanged when the stored
// preferences no longer match it.
func (s *TrackingService) PatchPreferences(ctx context.Context, userID int64, patch map[string]json.RawMessage, ifMatch string) (map[string]any, string, error) {
	for k := range patch {
		if !preferenceKeys[k] {
			return nil, "", &ValidationError{Message: fmt.Sprintf("unknown preference %q", k)}
		}
	}
	for attempt := 0; ; attempt++ {
		raw, _, err := s.write.UserPreferences(ctx, userID)
		if err != nil {
			return nil, "", err
		}
		if ifMatch != "" && !etagMatches(ifMatch, preferencesETag(raw)) {
			return nil, "", ErrPreferencesChanged
		}
		merged := map[string]json.RawMessage{}
		if err := json.Unmarshal([]byte(raw), &merged); err != nil {
			merged = map[string]json.RawMessage{} // unreadable row: as Preferences reads it
		}
		for k, v := range patch {
			if bytes.Equal(bytes.TrimSpace(v), []byte("null")) {
				delete(merged, k)
			} else {
				merged[k] = v
			}
		}
		body, err := json.Marshal(merged)
		if err != nil {
			return nil, "", err
		}
		var in Preferences
		if err := json.Unmarshal(body, &in); err != nil {
			return nil, "", &ValidationError{Message: "invalid preference value: " + jsonFieldError(err)}
		}
		data, err := validPreferences(in)
		if err != nil {
			return nil, "", err
		}
		ok, err := s.write.SaveUserPreferencesIf(ctx, userID, data, raw)
		if err != nil {
			return nil, "", err
		}
		if ok {
			return s.PreferencesWithETag(ctx, userID)
		}
		if ifMatch != "" || attempt >= 4 {
			return nil, "", ErrPreferencesChanged
		}
	}
}

// preferenceKeys are the JSON keys of Preferences.
var preferenceKeys = map[string]bool{"country": true, "provider": true, "currency": true, "screen_unit": true,
	"stale_days": true, "services": true, "notify_watchlist_arrivals": true, "countries": true,
	"hide_spoilers": true, "hide_episode_names": true, "setup_done": true}

func jsonFieldError(err error) string {
	var te *json.UnmarshalTypeError
	if errors.As(err, &te) && te.Field != "" {
		return te.Field + " has the wrong type"
	}
	return "wrong type"
}

// validPreferences normalizes and validates preferences and returns their
// stored JSON.
func validPreferences(in Preferences) (string, error) {
	upper := func(v *string) *string {
		if t := trimmedPtr(v); t != nil {
			u := strings.ToUpper(*t)
			return &u
		}
		return nil
	}
	p := Preferences{Country: upper(in.Country), Currency: upper(in.Currency), Provider: trimmedPtr(in.Provider),
		ScreenUnit: trimmedPtr(in.ScreenUnit), StaleDays: in.StaleDays, NotifyWatchlistArrivals: in.NotifyWatchlistArrivals,
		HideSpoilers: in.HideSpoilers, HideEpisodeNames: in.HideEpisodeNames, SetupDone: in.SetupDone}
	if len(in.Services) > maxPreferredServices {
		return "", &ValidationError{Message: "at most 20 services"}
	}
	for _, id := range in.Services {
		if id <= 0 {
			return "", &ValidationError{Message: "services must be TMDB provider IDs"}
		}
		if !slices.Contains(p.Services, id) {
			p.Services = append(p.Services, id)
		}
	}
	if len(in.Countries) > maxPreferredCountries {
		return "", &ValidationError{Message: "at most 20 countries"}
	}
	for _, c := range in.Countries {
		c = strings.ToUpper(strings.TrimSpace(c))
		if !countryRe.MatchString(c) {
			return "", &ValidationError{Message: "countries must be 2-letter ISO 3166-1 codes"}
		}
		if !slices.Contains(p.Countries, c) {
			p.Countries = append(p.Countries, c)
		}
	}
	switch {
	case p.Country != nil && !countryRe.MatchString(*p.Country):
		return "", &ValidationError{Message: "country must be a 2-letter ISO 3166-1 code"}
	case p.Provider != nil && (len(*p.Provider) > 40 || !providerSlugRe.MatchString(*p.Provider)):
		return "", &ValidationError{Message: "provider must be a service slug such as netflix"}
	case p.Currency != nil && !currencyRe.MatchString(*p.Currency):
		return "", &ValidationError{Message: "currency must be a 3-letter ISO 4217 code, e.g. INR or USD"}
	case p.ScreenUnit != nil && !trackingDimUnits[*p.ScreenUnit]:
		return "", &ValidationError{Message: "screen_unit must be m or ft"}
	case p.StaleDays != nil && (*p.StaleDays < minStaleDays || *p.StaleDays > maxStaleDays):
		return "", &ValidationError{Message: "stale_days must be between 7 and 365"}
	}
	data, err := json.Marshal(p)
	if err != nil {
		return "", err
	}
	return string(data), nil
}
