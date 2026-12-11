package mcpserver

import (
	"context"
	"strings"

	"github.com/bugsbunny-25/metareel/internal/service"
)

// --- get_digest ----------------------------------------------------------------------

type getDigestIn struct {
	Since     string   `json:"since,omitempty" jsonschema:"First day of the window, YYYY-MM-DD (default 6 days before until: a 7-day window). The window is compared with the same number of days just before it."`
	Until     string   `json:"until,omitempty" jsonschema:"Last day of the window, YYYY-MM-DD (default the current chart date). At most 31 days after since."`
	Country   string   `json:"country,omitempty" jsonschema:"ISO country code; empty or global for every country. Episodes, cinema openings and live service lists need a country."`
	Providers []string `json:"providers,omitempty" jsonschema:"FlixPatrol provider slugs to keep (netflix, disney, …; see list_providers); default every streaming service. Also narrows breakouts, availability changes and episodes to those services."`
	Services  []string `json:"services,omitempty" jsonschema:"Up to 3 streaming services (FlixPatrol slug or JustWatch short name from list_services) to add live lists for: titles new on the service in the window and announced for the two weeks after it. Needs country; slower (JustWatch is queried live), so leave empty unless you need them."`
	Limit     int      `json:"limit,omitempty" jsonschema:"Most items per list (default 5, max 25). Counts and *_total fields give each list's full size."`
}

func (s *Server) getDigest(ctx context.Context, in getDigestIn) (*service.DigestResponse, error) {
	if s.deps.Digest == nil {
		return nil, errUnavailable
	}
	since, err := parseDay("since", in.Since)
	if err != nil {
		return nil, err
	}
	until, err := parseDay("until", in.Until)
	if err != nil {
		return nil, err
	}
	country := in.Country
	if strings.EqualFold(strings.TrimSpace(country), "global") {
		country = ""
	}
	return s.deps.Digest.Digest(ctx, service.DigestQuery{Since: since, Until: until, Country: country,
		Providers: in.Providers, Services: in.Services, Limit: in.Limit})
}
