package config

import (
	"fmt"
	"net"
	"strings"
	"time"

	"github.com/caarlos0/env/v11"
	"github.com/joho/godotenv"
)

// Config is the top-level application configuration populated from the
// environment (optionally seeded by a `.env` file in local development).
type Config struct {
	App          App
	Server       Server
	Log          Log
	Database     Database
	Redis        Redis
	Asynq        Asynq
	HTTP         HTTPClient
	Scraper      Scraper
	FlareSolverr FlareSolverr
	UI           UI
	MCP          MCP
	TMDB         TMDB
	Ratings      Ratings
	MDBList      MDBList
	Discs        Discs
	Backup       Backup
	Imports      Imports
	Alerts       Alerts
	Webhooks     Webhooks
	Push         Push
	Maintenance  Maintenance
	Auth         Auth
}

type App struct {
	Env string `env:"APP_ENV" envDefault:"development"`
}

type Server struct {
	Host            string        `env:"SERVER_HOST" envDefault:"0.0.0.0"`
	Port            int           `env:"SERVER_PORT" envDefault:"8080"`
	ReadTimeout     time.Duration `env:"SERVER_READ_TIMEOUT" envDefault:"15s"`
	WriteTimeout    time.Duration `env:"SERVER_WRITE_TIMEOUT" envDefault:"15s"`
	ShutdownTimeout time.Duration `env:"SERVER_SHUTDOWN_TIMEOUT" envDefault:"10s"`
	// TrustedProxies lists the reverse proxies (IPs or CIDR ranges) whose
	// X-Forwarded-For header names the real client and whose
	// X-Forwarded-Host / X-Forwarded-Proto are believed (from any other peer
	// they are dropped, see handler.TrustForwarded). Empty: the connecting
	// address is the client, and forwarded headers are ignored. Set it when
	// the server sits behind a proxy (a public domain), or every client
	// looks like the proxy and shares one sign-in rate limit.
	TrustedProxies []string `env:"SERVER_TRUSTED_PROXIES" envSeparator:","`
}

func (s Server) Address() string {
	return fmt.Sprintf("%s:%d", s.Host, s.Port)
}

// TrustedProxyNets parses TrustedProxies; a bare IP is a single-address range.
func (s Server) TrustedProxyNets() ([]*net.IPNet, error) {
	var out []*net.IPNet
	for _, raw := range s.TrustedProxies {
		v := strings.TrimSpace(raw)
		if v == "" {
			continue
		}
		if !strings.Contains(v, "/") {
			ip := net.ParseIP(v)
			if ip == nil {
				return nil, fmt.Errorf("SERVER_TRUSTED_PROXIES: %q is not an IP or CIDR range", v)
			}
			bits := 128
			if ip.To4() != nil {
				ip, bits = ip.To4(), 32
			}
			out = append(out, &net.IPNet{IP: ip, Mask: net.CIDRMask(bits, bits)})
			continue
		}
		_, n, err := net.ParseCIDR(v)
		if err != nil {
			return nil, fmt.Errorf("SERVER_TRUSTED_PROXIES: %q is not an IP or CIDR range", v)
		}
		out = append(out, n)
	}
	return out, nil
}

type Log struct {
	Level string `env:"LOG_LEVEL" envDefault:"info"`
	// FilePath also writes the JSON log to a file; empty logs to stdout only
	// (the container's only writable directory is /app/data).
	FilePath string `env:"LOG_FILE_PATH" envDefault:""`
}

type Database struct {
	URL           string `env:"DATABASE_URL" envDefault:"file:./data/metareel.db?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)"`
	MigrationsDir string `env:"DATABASE_MIGRATIONS_DIR" envDefault:"db/migrations"`
	// ReadConns sizes the read-only pool that serves the public read API
	// next to the single writer connection; 0 serves reads from the writer.
	ReadConns int `env:"DATABASE_READ_CONNS" envDefault:"4"`
}

type Redis struct {
	Addr     string `env:"REDIS_ADDR" envDefault:"localhost:6379"`
	Password string `env:"REDIS_PASSWORD" envDefault:""`
	DB       int    `env:"REDIS_DB" envDefault:"0"`
}

type Asynq struct {
	Queue       string `env:"ASYNQ_QUEUE" envDefault:"default"`
	Concurrency int    `env:"ASYNQ_CONCURRENCY" envDefault:"10"`
}

type HTTPClient struct {
	Timeout    time.Duration `env:"HTTP_CLIENT_TIMEOUT" envDefault:"20s"`
	RetryCount int           `env:"HTTP_CLIENT_RETRY_COUNT" envDefault:"2"`
	UserAgent  string        `env:"HTTP_CLIENT_USER_AGENT" envDefault:"metareel/0.1"`
}

type Scraper struct {
	UserAgent      string        `env:"SCRAPER_USER_AGENT" envDefault:"metareel-bot/0.1"`
	Parallelism    int           `env:"SCRAPER_PARALLELISM" envDefault:"4"`
	RequestTimeout time.Duration `env:"SCRAPER_REQUEST_TIMEOUT" envDefault:"20s"`
	// MinInterval spaces FlixPatrol page fetches across all jobs (scrapes,
	// backfills, title pages); only one fetch runs at a time.
	MinInterval time.Duration `env:"SCRAPER_MIN_INTERVAL" envDefault:"2s"`
}

// FlareSolverr routes FlixPatrol page fetches through a FlareSolverr instance
// when URL is set (e.g. "http://flaresolverr:8191"); otherwise pages are
// fetched directly with Colly.
type FlareSolverr struct {
	URL        string        `env:"FLARESOLVERR_URL" envDefault:""`
	MaxTimeout time.Duration `env:"FLARESOLVERR_MAX_TIMEOUT" envDefault:"60s"`
	// Session, when set, reuses one FlareSolverr browser session (and its
	// Cloudflare clearance cookie) across requests instead of starting a new
	// browser per page.
	Session    string        `env:"FLARESOLVERR_SESSION" envDefault:"metareel"`
	SessionTTL time.Duration `env:"FLARESOLVERR_SESSION_TTL" envDefault:"30m"`
}

type UI struct {
	// StaticDir is the admin console build, served at /admin.
	StaticDir string `env:"UI_STATIC_DIR" envDefault:"web/dist"`
	// AppStaticDir is the user app build, served at /.
	AppStaticDir string `env:"APP_STATIC_DIR" envDefault:"app/dist"`
	ServeStatic  bool   `env:"UI_SERVE_STATIC" envDefault:"true"`
}

// MCP configures the Model Context Protocol endpoint at /mcp, which serves
// the public API's data to AI agents (read-only tools, API-key bearer auth).
type MCP struct {
	Enabled bool `env:"MCP_ENABLED" envDefault:"true"`
}

type TMDB struct {
	APIKey string `env:"TMDB_API_KEY" envDefault:""`
}

// Ratings configures GET /api/v1/titles/tmdb/{kind}/{id}/ratings.
type Ratings struct {
	// TTL is how long stored ratings are served before the next request
	// refreshes them.
	TTL time.Duration `env:"RATINGS_TTL" envDefault:"12h"`
	// PreferredProvider ("justwatch" or "mdblist") wins when both have an
	// IMDb / RT value; RT's own scores always win for RT. Falls back to
	// justwatch when MDBLIST_API_KEY is not set.
	PreferredProvider string `env:"RATINGS_PREFERRED_PROVIDER" envDefault:"justwatch"`
}

type MDBList struct {
	// APIKey enables MDBList ratings (https://mdblist.com/preferences/).
	APIKey string `env:"MDBLIST_API_KEY" envDefault:""`
}

// Discs configures physical media (the shelf).
type Discs struct {
	// MediaDir holds the disc pictures users upload or import, named by
	// content hash under discs/. Keep it on the same volume as the database
	// and back both up together.
	MediaDir string `env:"MEDIA_DIR" envDefault:"./data/media"`
	// BarcodeLookup turns UPCitemdb barcode lookups on. Without a key it uses
	// the free trial endpoint (about 100 lookups a day per IP); every answer
	// is cached, so a barcode is looked up once.
	BarcodeLookup bool   `env:"BARCODE_LOOKUP_ENABLED" envDefault:"true"`
	UPCItemDBKey  string `env:"UPCITEMDB_API_KEY" envDefault:""`
}

// Backup configures `metareel backup` and the backup.create job.
type Backup struct {
	// Dir receives the backup archives (metareel-backup-<UTC time>.tar.gz):
	// the database without its cache tables plus MEDIA_DIR. Put it on another
	// disk, or copy the archives off the machine, for a real backup.
	Dir string `env:"BACKUP_DIR" envDefault:"./data/backups"`
	// Keep is how many archives to keep in Dir; older ones are deleted after
	// each backup. 0 keeps all.
	Keep int `env:"BACKUP_KEEP" envDefault:"7"`
}

// Imports configures the Netflix Top 10 and IMDb dataset imports.
type Imports struct {
	// NetflixCountries limits Netflix's per-country Top 10 to these ISO codes
	// (comma separated). Empty = the countries of the FlixPatrol schedules;
	// "all" = every country (~500k rows).
	NetflixCountries []string `env:"NETFLIX_TOP10_COUNTRIES" envSeparator:"," envDefault:""`
	// IMDbScope is "known" (only IMDb IDs metareel has) or "all" (~1.6M rows).
	IMDbScope string `env:"IMDB_DATASET_SCOPE" envDefault:"known"`
	// DownloadTimeout bounds one dataset download.
	DownloadTimeout time.Duration `env:"DOWNLOAD_TIMEOUT" envDefault:"10m"`
	// NetflixSearch enables looking Netflix Top 10 titles up on Tudum's Top 10
	// search (netflix.com/tudum/top10) for their Netflix IDs. It is the
	// persisted GraphQL query the page itself uses; when Netflix changes it,
	// update the ID / version (or turn the search off).
	NetflixSearch         bool   `env:"NETFLIX_TOP10_SEARCH" envDefault:"true"`
	NetflixSearchQueryID  string `env:"NETFLIX_TOP10_SEARCH_QUERY_ID" envDefault:"592260c9-ef04-4ae6-bec7-ae2d47498f9b"`
	NetflixSearchQueryVer int    `env:"NETFLIX_TOP10_SEARCH_QUERY_VERSION" envDefault:"102"`
	// VenueCountries are the countries venues.import brings cinemas in for
	// (ISO codes, comma separated) when a run names none.
	VenueCountries []string `env:"VENUES_IMPORT_COUNTRIES" envSeparator:"," envDefault:"US,GB,IN"`
	// OverpassURL is the Overpass API instance venues.import reads
	// OpenStreetMap from.
	OverpassURL string `env:"VENUES_OVERPASS_URL" envDefault:"https://overpass-api.de/api/interpreter"`
}

// Alerts sends problems (failed runs, stale charts, FlareSolverr down) to a
// webhook. Disabled when URL is empty.
// Webhooks configures outbound webhooks.
type Webhooks struct {
	// AllowLoopback lets webhook URLs resolve to loopback (a receiver on the
	// same host, outside Docker).
	AllowLoopback bool `env:"WEBHOOK_ALLOW_LOOPBACK" envDefault:"false"`
}

// Push configures push notifications to the mobile app (Expo's push
// service). Off by default; the notifications.dispatch job does nothing
// until it is on.
type Push struct {
	Enabled bool `env:"PUSH_ENABLED" envDefault:"false"`
	// ExpoAccessToken is optional: needed only when the Expo project
	// requires access tokens for push. Never logged.
	ExpoAccessToken string `env:"EXPO_ACCESS_TOKEN" envDefault:""`
	// ExpoURL is the push service's base URL (tests point it elsewhere).
	ExpoURL string `env:"EXPO_PUSH_URL" envDefault:"https://exp.host"`
}

type Alerts struct {
	WebhookURL string `env:"ALERT_WEBHOOK_URL" envDefault:""`
	// Format of the webhook body: json | slack | discord | ntfy.
	Format string `env:"ALERT_WEBHOOK_FORMAT" envDefault:"json"`
	// StaleChartHours: alert when a scheduled chart's next date has been due
	// (FlixPatrol publishes date D at 12:00 UTC on D) for this many hours.
	StaleChartHours int `env:"ALERT_STALE_CHART_HOURS" envDefault:"24"`
	// Cooldown between repeats of the same alert.
	Cooldown time.Duration `env:"ALERT_COOLDOWN" envDefault:"12h"`
}

// Maintenance configures the maintenance job.
type Maintenance struct {
	// RunRetentionDays deletes task runs (and their logs) older than this.
	RunRetentionDays int `env:"RUN_RETENTION_DAYS" envDefault:"90"`
}

// Auth configures user sign-in for the API (next to API keys).
type Auth struct {
	// RequireAdminLogin protects the admin API and console: only signed-in
	// users with the admin role may use them. On by default; off keeps them
	// open (LAN only).
	RequireAdminLogin     bool          `env:"AUTH_REQUIRE_ADMIN_LOGIN" envDefault:"true"`
	SessionRotateAfter    time.Duration `env:"AUTH_SESSION_ROTATE_AFTER" envDefault:"24h"`
	SessionRotateGrace    time.Duration `env:"AUTH_SESSION_ROTATE_GRACE" envDefault:"2m"`
	SessionMaxLifetime    time.Duration `env:"AUTH_SESSION_MAX_LIFETIME" envDefault:"0"`
	EndedSessionRetention time.Duration `env:"AUTH_ENDED_SESSION_RETENTION" envDefault:"720h"`
	// SessionTTL is the window from login or the most recent rotation.
	SessionTTL time.Duration `env:"AUTH_SESSION_TTL" envDefault:"720h"`
	// SessionIdleTimeout ends a session unused for this long.
	SessionIdleTimeout time.Duration `env:"AUTH_SESSION_IDLE_TIMEOUT" envDefault:"168h"`
	// DeviceSessionTTL and DeviceSessionIdleTimeout apply instead to
	// "remember this device" sessions, which the mobile app asks for at
	// sign-in (revocable like any session).
	DeviceSessionTTL         time.Duration `env:"AUTH_DEVICE_SESSION_TTL" envDefault:"4320h"`
	DeviceSessionIdleTimeout time.Duration `env:"AUTH_DEVICE_SESSION_IDLE_TIMEOUT" envDefault:"2160h"`
	// AdminUsername and AdminPassword (or AdminPasswordFile, e.g. a Docker
	// secret) create the first admin account when no users exist yet.
	// Ignored once any user exists.
	AdminUsername     string `env:"AUTH_ADMIN_USERNAME" envDefault:""`
	AdminPassword     string `env:"AUTH_ADMIN_PASSWORD" envDefault:""`
	AdminPasswordFile string `env:"AUTH_ADMIN_PASSWORD_FILE" envDefault:""`
}

// Load reads configuration from environment variables. If a `.env` file is
// present in the working directory it is loaded first (non-fatal if missing).
func Load() (*Config, error) {
	_ = godotenv.Load()

	cfg := &Config{}
	if err := env.Parse(cfg); err != nil {
		return nil, fmt.Errorf("parse config: %w", err)
	}
	if _, err := cfg.Server.TrustedProxyNets(); err != nil {
		return nil, err
	}
	return cfg, nil
}
