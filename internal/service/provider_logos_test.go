package service

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"testing"
	"time"

	"github.com/bugsbunny-25/metareel/internal/client"
	"github.com/bugsbunny-25/metareel/internal/repository"
)

type fakeProviderList struct {
	logos map[int64]string
	err   error
	calls int
}

func (f *fakeProviderList) WatchProviderLogos(context.Context) (map[int64]string, error) {
	f.calls++
	return f.logos, f.err
}

// Every service of a country has a logo: stored ones first (unchanged),
// TMDB's watch provider list for the rest, and JustWatch's icon (icon_url)
// for services TMDB has no logo for.
func TestServicesAllHaveLogos(t *testing.T) {
	db := newTestDB(t)
	ctx := context.Background()
	if _, err := db.Exec(`INSERT INTO tmdb_titles (tmdb_kind, tmdb_id, title) VALUES ('movie', '1', 'A');
		INSERT INTO tmdb_watch_providers (tmdb_kind, tmdb_id, country, monetization, provider_id, provider_name, logo_path)
		VALUES ('movie', '1', 'US', 'flatrate', 8, 'Netflix', '/stored-netflix.jpg')`); err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 12, 8, 0, 0, 0, 0, time.UTC)
	list := &fakeProviderList{logos: map[int64]string{8: "/listed-netflix.jpg", 350: "/apple.jpg", 1899: "/max.jpg"}}
	logos := NewProviderLogos(repository.NewMetadataRepository(db)).WithTMDB(list, slog.New(slog.NewTextHandler(io.Discard, nil)))
	logos.now = func() time.Time { return now }
	svc, jw := newReleasesFixture(t)
	svc.logos = logos
	jw.packages = []client.JWPackage{
		{PackageID: 8, ShortName: "nfx", ClearName: "Netflix", TechnicalName: "netflix"},
		{PackageID: 350, ShortName: "atp", ClearName: "Apple TV", TechnicalName: "appletvplus"},
		{PackageID: 1899, ShortName: "mxx", ClearName: "HBO Max", TechnicalName: "max", Icon: "/icon/305458112/s100/max.png"},
		{PackageID: 1851, ShortName: "mls", ClearName: "MLS on Apple TV", TechnicalName: "mlsseasonpass", Icon: "/icon/341906804/s100/mlsseasonpass.png"},
		{PackageID: 9999, ShortName: "zzz", ClearName: "No icon", TechnicalName: "noicon", Icon: "https://evil.example/x.png"},
	}
	out, err := svc.ListServices(ctx, "US")
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]string{"nfx": "/stored-netflix.jpg", "atp": "/apple.jpg", "mxx": "/max.jpg"}
	wantIcon := map[string]string{
		"mxx": "https://images.justwatch.com/icon/305458112/s100/max.png",
		"mls": "https://images.justwatch.com/icon/341906804/s100/mlsseasonpass.png",
	}
	for _, s := range out.Services {
		if w, ok := want[s.JustWatchPackage]; ok != (s.LogoPath != nil) || (ok && *s.LogoPath != w) {
			t.Errorf("%s logo = %v, want %q", s.JustWatchPackage, s.LogoPath, w)
		}
		if w, ok := wantIcon[s.JustWatchPackage]; ok != (s.IconURL != nil) || (ok && *s.IconURL != w) {
			t.Errorf("%s icon_url = %v, want %q", s.JustWatchPackage, s.IconURL, w)
		}
		if s.LogoPath == nil && s.IconURL == nil && s.JustWatchPackage != "zzz" {
			t.Errorf("%s has neither logo_path nor icon_url", s.JustWatchPackage)
		}
	}
	// The list is fetched once a day, not per request.
	if _, err := svc.ListServices(ctx, "US"); err != nil || list.calls != 1 {
		t.Errorf("list fetched %d times (%v), want 1", list.calls, err)
	}

	// TMDB failing: stored logos still served, and the list retried only after a pause.
	failing := &fakeProviderList{err: errors.New("tmdb watch provider list status 503")}
	logos = NewProviderLogos(repository.NewMetadataRepository(db)).WithTMDB(failing, nil)
	logos.now = func() time.Time { return now }
	svc.logos = logos
	out, err = svc.ListServices(ctx, "US")
	if err != nil || out.Services[0].LogoPath == nil || *out.Services[0].LogoPath != "/stored-netflix.jpg" || out.Services[1].LogoPath != nil {
		t.Fatalf("with TMDB failing: %v %+v", err, out)
	}
	if _, _ = svc.ListServices(ctx, "US"); failing.calls != 1 {
		t.Errorf("failed list retried at once: %d calls", failing.calls)
	}
}
