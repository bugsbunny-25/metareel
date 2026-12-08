package client

import "testing"

func TestParseLocalized(t *testing.T) {
	body := []byte(`{"name": "Seltsam", "seasons": [{"season_number": 1, "name": "Staffel 1"}, {"season_number": 2, "name": ""}],
	  "translations": {"translations": [
	    {"iso_3166_1": "AT", "iso_639_1": "de", "data": {"name": "Seltsam (AT)", "overview": "Österreich."}},
	    {"iso_3166_1": "DE", "iso_639_1": "de", "data": {"name": "Seltsam", "overview": ""}},
	    {"iso_3166_1": "US", "iso_639_1": "en", "data": {"name": "Strange", "overview": "English."}}]},
	  "images": {"logos": [{"file_path": "/en.png", "iso_639_1": "en", "vote_average": 9},
	    {"file_path": "/de-low.png", "iso_639_1": "de", "vote_average": 2}, {"file_path": "/de.png", "iso_639_1": "de", "vote_average": 5}]}}`)
	got, err := parseLocalized("tv", "de-DE", body)
	if err != nil {
		t.Fatal(err)
	}
	// Name from de-DE; overview empty there, so from another German region.
	if got.Name != "Seltsam" || got.Overview != "Österreich." || got.LogoPath != "/de.png" {
		t.Errorf("localized = %+v", got)
	}
	if got.SeasonNames[1] != "Staffel 1" || len(got.SeasonNames) != 1 {
		t.Errorf("season names = %v", got.SeasonNames)
	}
	if !got.Translated || got.DefaultName != "Seltsam" {
		t.Errorf("translated %v, default name %q", got.Translated, got.DefaultName)
	}
	got, _ = parseLocalized("movie", "fr-FR", body)
	if got.Name != "" || got.Overview != "" || got.LogoPath != "" || got.SeasonNames != nil || got.Translated {
		t.Errorf("no French: %+v", got)
	}
}
