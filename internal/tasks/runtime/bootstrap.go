package runtime

import (
	"context"
	"database/sql"
	"github.com/ringsaturn/tzf/v2"
	"log/slog"
	"time"

	"github.com/hibiken/asynq"

	"github.com/bugsbunny-25/metareel/internal/client"
	"github.com/bugsbunny-25/metareel/internal/config"
	"github.com/bugsbunny-25/metareel/internal/repository"
	"github.com/bugsbunny-25/metareel/internal/scheduler"
	"github.com/bugsbunny-25/metareel/internal/scraper"
	"github.com/bugsbunny-25/metareel/internal/scraper/flixpatrol"
	"github.com/bugsbunny-25/metareel/internal/service"
	"github.com/bugsbunny-25/metareel/internal/tasks"
	taskhandlers "github.com/bugsbunny-25/metareel/internal/tasks/handlers"
)

// Bootstrap wires task handlers and periodic config provider.
// Server startup can consume this as a single unit.
type Bootstrap struct {
	Mux            *asynq.ServeMux
	ConfigProvider asynq.PeriodicTaskConfigProvider
	// Shared with the HTTP side.
	Fetcher     flixpatrol.Fetcher
	Metadata    *service.TitleMetadataService
	Seasons     *service.SeasonMapper
	Mapping     *service.TitleMappingService
	Writer      *service.MappingWriter // every mapping change goes through it
	Maintenance *service.MaintenanceService
	// Sessions is shared with the API so its session cache is one instance.
	Sessions *service.SessionService
	Alerts   *service.AlertService
}

// NewBackupService builds the backup service from the configuration (the job
// and the admin API share its settings).
func NewBackupService(log *slog.Logger, cfg *config.Config) *service.BackupService {
	return service.NewBackupService(log, cfg.Database.URL, cfg.Discs.MediaDir, cfg.Backup.Dir, cfg.Backup.Keep)
}

// Deps are built by the server and shared with the task handlers.
type Deps struct {
	Asynq   *asynq.Client // enqueues follow-up tasks
	Ratings *service.RatingsService
}

func Build(log *slog.Logger, cfg *config.Config, db *sql.DB, deps Deps) *Bootstrap {
	// Task schedule config source (DB-backed, shared by scheduler + handlers).
	taskScheduleRepo := repository.NewTaskScheduleRepository(db)
	flixRepo := repository.NewFlixPatrolRepository(db)
	importsRepo := repository.NewImportsRepository(db)
	opsRepo := repository.NewOpsRepository(db)
	httpClient := client.New(cfg.HTTP)

	var next flixpatrol.Fetcher = flixpatrol.LoggingFetcher{
		Next: flixpatrol.CollyFetcher{Base: scraper.NewCollector(cfg.Scraper)},
		Via:  "colly",
		Log:  log,
	}
	if fs := client.NewFlareSolverr(cfg.FlareSolverr); fs != nil {
		next = flixpatrol.LoggingFetcher{
			Next: flixpatrol.FlareSolverrFetcher{Client: fs, Log: log},
			Via:  "flaresolverr",
			Log:  log,
		}
		logFlareSolverrHealth(log, fs, cfg.FlareSolverr)
	} else {
		log.Info("flixpatrol pages will be fetched directly (FLARESOLVERR_URL not set)")
	}
	// One FlixPatrol fetch at a time across every job.
	fetcher := &flixpatrol.SerialFetcher{Next: next, MinInterval: cfg.Scraper.MinInterval}

	tmdbClient := client.NewTMDB(httpClient, cfg.TMDB.APIKey)
	justWatchClient := client.NewJustWatchClient(httpClient.GetClient())
	rtClient := client.NewRottenTomatoes(cfg.HTTP.Timeout)
	matcher := service.NewTitleMatcher(log, fetcher, tmdbClient, justWatchClient, rtClient)
	metadataRepo := repository.NewMetadataRepository(db)
	metadata := service.NewTitleMetadataService(log, metadataRepo, tmdbClient, client.NewWikidataSPARQL(cfg.HTTP.Timeout), justWatchClient)
	downloader := client.NewDownloader(cfg.Imports.DownloadTimeout, "")
	alerts := service.NewAlertService(log, opsRepo, cfg.Alerts.WebhookURL, cfg.Alerts.Format, cfg.Alerts.Cooldown)
	sessions := service.NewSessionService(log, repository.NewUserRepository(db),
		service.SessionConfig{TTL: cfg.Auth.SessionTTL, IdleTimeout: cfg.Auth.SessionIdleTimeout,
			RotateAfter: cfg.Auth.SessionRotateAfter, RotateGrace: cfg.Auth.SessionRotateGrace,
			MaxLifetime: cfg.Auth.SessionMaxLifetime, EndedRetention: cfg.Auth.EndedSessionRetention,
			DeviceTTL: cfg.Auth.DeviceSessionTTL, DeviceIdleTimeout: cfg.Auth.DeviceSessionIdleTimeout})
	maintenance := service.NewMaintenanceService(log, opsRepo, taskScheduleRepo, alerts, cfg.Maintenance.RunRetentionDays, cfg.Alerts.StaleChartHours).
		WithCredits(repository.NewCreditsRepository(db)).
		WithSessions(sessions)

	seasons := service.NewSeasonMapper(log, importsRepo)
	mappingRepo := repository.NewMappingRepository(db)
	writer := service.NewMappingWriter(log, mappingRepo)
	if deps.Asynq != nil {
		writer.WithRefreshQueue(mappingRefreshQueue(deps.Asynq, cfg.Asynq.Queue))
	}
	mapping := service.NewTitleMappingService(log, mappingRepo, writer, metadataRepo, metadata, seasons)
	netflix := service.NewNetflixImporter(log, downloader, importsRepo, writer, flixRepo, taskScheduleRepo, matcher, metadata, seasons, cfg.Imports.NetflixCountries).WithMapping(mapping)
	if cfg.Imports.NetflixSearch {
		netflix.WithNetflixSearch(client.NewNetflixTop10Search(cfg.HTTP.Timeout, cfg.Imports.NetflixSearchQueryID, cfg.Imports.NetflixSearchQueryVer))
	}

	runner := taskhandlers.NewRunner(log, taskScheduleRepo, alerts)
	flixHandler := taskhandlers.NewFlixPatrolHandler(log, runner,
		service.NewFlixPatrolJob(log, fetcher, flixRepo).WithAppleFeed(client.NewITunesRSS(cfg.HTTP.Timeout)), seasons, deps.Asynq, cfg.Asynq.Queue)

	jobs := taskhandlers.NewJobHandler(runner).
		Handle(tasks.TypeTitlesEnrich, taskhandlers.EnrichJob(service.NewTitleEnricher(log, flixRepo, writer, matcher, metadata).WithMapping(mapping), seasons, cfg.Scraper.UserAgent)).
		Handle(tasks.TypeTitlesMetadata, taskhandlers.MetadataJob(metadata, seasons)).
		Handle(tasks.TypeNetflixTop10Import, taskhandlers.NetflixImportJob(netflix)).
		Handle(tasks.TypeNetflixTitlesMatch, taskhandlers.NetflixMatchJob(netflix)).
		Handle(tasks.TypeIMDbRatingsImport, taskhandlers.IMDbImportJob(service.NewIMDbImporter(log, downloader, importsRepo, cfg.Imports.IMDbScope == "all"))).
		Handle(tasks.TypeTMDBPopularityImport, taskhandlers.TMDBPopularityImportJob(service.NewTMDBPopularityImporter(log, downloader, importsRepo, repository.NewHistoryRepository(db)))).
		Handle(tasks.TypeWikipediaPageviews, taskhandlers.PageviewsImportJob(service.NewPageviewsImporter(log, client.NewWikimedia(cfg.HTTP.Timeout), repository.NewHistoryRepository(db)))).
		Handle(tasks.TypeNetflixEngagement, taskhandlers.NetflixEngagementJob(service.NewNetflixEngagementImporter(log, downloader, importsRepo,
			repository.NewEngagementRepository(db), repository.NewOpsRepository(db)))).
		Handle(tasks.TypeTMDBEpisodes, taskhandlers.EpisodesJob(service.NewEpisodesRefresher(log, tmdbClient, repository.NewEpisodesRepository(db)))).
		Handle(tasks.TypeTMDBCredits, taskhandlers.CreditsJob(service.NewCreditsRefresher(log, tmdbClient, repository.NewCreditsRepository(db)))).
		Handle(tasks.TypeTrackedTitles, taskhandlers.TrackedTitlesJob(service.NewTrackedTitleService(log, tmdbClient, repository.NewTrackingRepository(db), nil))).
		Handle(tasks.TypeMappingRefresh, taskhandlers.MappingRefreshJob(mapping)).
		Handle(tasks.TypeVenuesImport, taskhandlers.VenuesImportJob(service.NewVenueImporter(log, client.NewOverpass(cfg.Imports.OverpassURL),
			repository.NewTrackingRepository(db), timezoneFinder(log), cfg.Imports.VenueCountries).WithHistoric(client.NewWikidataAPI(cfg.HTTP.Timeout)))).
		Handle(tasks.TypeNotificationsDispatch, taskhandlers.NotificationsDispatchJob(NewPushService(log, db, cfg))).
		Handle(tasks.TypeMaintenance, taskhandlers.MaintenanceJob(maintenance)).
		Handle(tasks.TypeBackup, taskhandlers.BackupJob(NewBackupService(log, cfg)))
	if deps.Ratings != nil {
		jobs.Handle(tasks.TypeRatingsPrewarm, taskhandlers.RatingsPrewarmJob(deps.Ratings, flixRepo))
	}

	if alerts.Enabled() {
		log.Info("alerts enabled", slog.String("format", cfg.Alerts.Format))
	}
	return &Bootstrap{
		Mux:            taskhandlers.NewServeMux(flixHandler, jobs),
		ConfigProvider: scheduler.NewDBPeriodicTaskConfigProvider(taskScheduleRepo, cfg.Asynq.Queue, log),
		Fetcher:        fetcher,
		Metadata:       metadata,
		Seasons:        seasons,
		Mapping:        mapping,
		Writer:         writer,
		Maintenance:    maintenance,
		Sessions:       sessions,
		Alerts:         alerts,
	}
}

// mappingRefreshQueue enqueues mapping.refresh for the follow-up of mapping
// changes. Not unique: a change made while a refresh runs gets its own run
// (cheap: details fetched within a day are skipped).
func mappingRefreshQueue(c *asynq.Client, queue string) func(ctx context.Context, r service.MappingRefresh) error {
	return func(ctx context.Context, r service.MappingRefresh) error {
		p := tasks.JobPayload{Reason: r.Reason, NetflixTitleIDs: r.NetflixIDs}
		for _, ref := range r.Refs {
			p.TmdbRefs = append(p.TmdbRefs, ref.String())
		}
		task, err := tasks.NewJobTask(tasks.TypeMappingRefresh, p)
		if err != nil {
			return err
		}
		opts := []asynq.Option{asynq.MaxRetry(2), asynq.Timeout(tasks.Timeout(tasks.TypeMappingRefresh))}
		if queue != "" {
			opts = append(opts, asynq.Queue(queue))
		}
		_, err = c.EnqueueContext(ctx, task, opts...)
		return err
	}
}

// logFlareSolverrHealth records at startup whether FlareSolverr is reachable,
// so a misconfigured FLARESOLVERR_URL shows up before the first scheduled run.
func logFlareSolverrHealth(log *slog.Logger, fs *client.FlareSolverrClient, cfg config.FlareSolverr) {
	attrs := []any{
		slog.String("endpoint", fs.Endpoint()),
		slog.String("session", cfg.Session),
		slog.Duration("max_timeout", cfg.MaxTimeout),
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	version, err := fs.Health(ctx)
	if err != nil {
		log.Warn("flixpatrol pages will be fetched via flaresolverr, but it is not reachable", append(attrs, slog.Any("err", err))...)
		return
	}
	log.Info("flixpatrol pages will be fetched via flaresolverr", append(attrs, slog.String("version", version))...)
}

// timezoneFinder looks up a point's IANA zone from tzf's embedded boundaries;
// nil (venues imported without a zone) if they fail to load.
func timezoneFinder(log *slog.Logger) service.TimezoneFinder {
	f, err := tzf.NewDefaultFinder()
	if err != nil {
		log.Warn("time zone lookup unavailable; imported venues get no time zone", slog.Any("error", err))
		return nil
	}
	return f
}

// NewPushService builds the push notification service (devices + dispatch)
// for the job and the /me/devices handlers.
func NewPushService(log *slog.Logger, db *sql.DB, cfg *config.Config) *service.PushService {
	return service.NewPushService(log, repository.NewPushRepository(db), repository.NewWebhookRepository(db),
		repository.NewOpsRepository(db), client.NewExpoPush(cfg.HTTP.Timeout, cfg.Push.ExpoURL, cfg.Push.ExpoAccessToken), cfg.Push.Enabled)
}
