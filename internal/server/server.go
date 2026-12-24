package server

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/go-resty/resty/v2"
	"github.com/hibiken/asynq"
	"github.com/labstack/echo/v5"

	"github.com/bugsbunny-25/metareel/internal/client"
	"github.com/bugsbunny-25/metareel/internal/config"
	"github.com/bugsbunny-25/metareel/internal/handler"
	"github.com/bugsbunny-25/metareel/internal/repository"
	"github.com/bugsbunny-25/metareel/internal/router"
	"github.com/bugsbunny-25/metareel/internal/scheduler"
	"github.com/bugsbunny-25/metareel/internal/service"
	"github.com/bugsbunny-25/metareel/internal/tasks"
	taskruntime "github.com/bugsbunny-25/metareel/internal/tasks/runtime"
)

// Run bootstraps every dependency (DB, cache, HTTP client, scraper),
// registers routes, starts the Echo server, and blocks until a SIGINT /
// SIGTERM triggers a graceful shutdown.
func Run(ctx context.Context, cfg *config.Config, log *slog.Logger) error {
	// --- Database ---------------------------------------------------------
	// A shared lock on <db>.lock for as long as the server runs: `metareel
	// restore` takes it exclusively, so it refuses to swap the database under
	// a running server, and a server can't start in the middle of a restore.
	unlock, err := repository.LockDatabase(cfg.Database.URL, false)
	if errors.Is(err, repository.ErrDatabaseInUse) {
		return fmt.Errorf("a restore is in progress on %s; start the server when it has finished", repository.DatabasePath(cfg.Database.URL))
	}
	if err != nil {
		return fmt.Errorf("lock db: %w", err)
	}
	defer unlock()
	db, err := repository.Open(cfg.Database.URL)
	if err != nil {
		return fmt.Errorf("open db: %w", err)
	}
	defer func() {
		// WAL keeps recent writes in metareel.db-wal until checkpointed; merge
		// into the main file on shutdown so CLI/GUIs that open only metareel.db
		// see the same data the server had.
		if _, err := db.Exec(`PRAGMA wal_checkpoint(FULL)`); err != nil {
			log.Warn("sqlite wal checkpoint", slog.Any("err", err))
		}
		if err := db.Close(); err != nil {
			log.Warn("sqlite close", slog.Any("err", err))
		}
	}()

	if err := repository.Migrate(db, cfg.Database.MigrationsDir); err != nil {
		return fmt.Errorf("migrate db: %w", err)
	}
	log.Info("database ready", slog.String("dsn", cfg.Database.URL))
	handler.RemoveStaleImportSpools(log, os.TempDir(), time.Now())

	// Read-only pool for the read API (charts, analytics, title overviews):
	// WAL lets these read while the single writer connection is busy.
	readDB, err := repository.OpenReadOnly(cfg.Database.URL, cfg.Database.ReadConns)
	if err != nil {
		return fmt.Errorf("open read db: %w", err)
	}
	if readDB != nil {
		defer func() {
			if err := readDB.Close(); err != nil {
				log.Warn("sqlite reader close", slog.Any("err", err))
			}
		}()
		log.Info("database read pool ready", slog.Int("conns", cfg.Database.ReadConns))
	} else {
		readDB = db
	}

	flixRepo := repository.NewFlixPatrolRepository(db)
	taskScheduleRepo := repository.NewTaskScheduleRepository(db)
	importsRepo := repository.NewImportsRepository(db)
	metadataRepo := repository.NewMetadataRepository(db)
	// Repositories over the read pool, for services that only read.
	readFlixRepo := repository.NewFlixPatrolRepository(readDB)
	readMetadataRepo := repository.NewMetadataRepository(readDB)
	analyticsRepo := repository.NewAnalyticsRepository(readDB)
	top10Read := service.NewTop10ReadService(readFlixRepo).WithMetadata(readMetadataRepo)

	redisOpt := asynq.RedisClientOpt{
		Addr:     cfg.Redis.Addr,
		Password: cfg.Redis.Password,
		DB:       cfg.Redis.DB,
	}
	asynqClient := asynq.NewClient(redisOpt)
	defer asynqClient.Close()

	// One HTTP client and one TMDB client for every service; the TMDB client is
	// a stateless wrapper over the HTTP client and the API key.
	httpClient := client.New(cfg.HTTP)
	tmdbClient := client.NewTMDB(httpClient, cfg.TMDB.APIKey)
	ratings := newRatingsService(log, cfg, db, flixRepo, httpClient, tmdbClient).WithIMDbDataset(importsRepo)
	taskBootstrap := taskruntime.Build(log, cfg, db, taskruntime.Deps{Asynq: asynqClient, Ratings: ratings})

	inspector := asynq.NewInspector(redisOpt)
	defer inspector.Close()
	taskScheduleAdmin := service.NewTaskScheduleAdminService(taskScheduleRepo, asynqClient, cfg.Asynq.Queue).WithInspector(inspector)

	worker := asynq.NewServer(redisOpt, asynq.Config{
		Concurrency: cfg.Asynq.Concurrency,
		Queues:      map[string]int{cfg.Asynq.Queue: 1},
		Logger:      scheduler.NewAsynqLogger(log),
		LogLevel:    scheduler.AsynqLogLevel(cfg.Log.Level),
	})

	// Start, not Run: Run installs asynq's own SIGTERM handler and shuts the
	// worker down itself. metareel handles signals once, below, and every
	// component is shut down exactly once by these defers, which run on any
	// return before the database closes.
	if err := worker.Start(taskBootstrap.Mux); err != nil {
		return fmt.Errorf("start asynq worker: %w", err)
	}
	defer func() {
		worker.Shutdown() // waits for active tasks (asynq's ShutdownTimeout)
		log.Info("asynq worker stopped")
	}()

	go failStaleRuns(ctx, log, taskScheduleRepo)

	periodicManager, err := scheduler.NewPeriodicTaskManager(redisOpt, taskBootstrap.ConfigProvider, log, cfg.Log.Level)
	if err != nil {
		return fmt.Errorf("create periodic task manager: %w", err)
	}
	// PeriodicTaskManager.Shutdown closes a channel, so it must run once only
	// (Run would call it on SIGTERM as well).
	if err := periodicManager.Start(); err != nil {
		return fmt.Errorf("start periodic task manager: %w", err)
	}
	defer func() {
		periodicManager.Shutdown()
		log.Info("scheduler stopped")
	}()

	titlesAdmin := service.NewTitleAdminService(flixRepo, taskBootstrap.Writer).WithMapping(taskBootstrap.Mapping)
	justWatch := client.NewJustWatchClient(httpClient.GetClient())
	candidates := service.NewTitleCandidatesService(log, flixRepo, justWatch, tmdbClient, client.NewRottenTomatoes(cfg.HTTP.Timeout))
	apiKeys := service.NewAPIKeyService(log, repository.NewAPIKeyRepository(db))
	if err := apiKeys.Load(ctx); err != nil {
		return fmt.Errorf("load api keys: %w", err)
	}
	keyCount, _ := apiKeys.List(ctx)
	settings := apiKeys.Settings()
	log.Info("public api access",
		slog.Bool("require_api_key", settings.RequireAPIKey),
		slog.Int("api_keys", len(keyCount)),
		slog.Int("rate_limit_per_minute", settings.RateLimitPerMinute))
	if settings.RequireAPIKey && len(keyCount) == 0 {
		log.Warn("public api requires an API key but none exist yet; create one in the admin UI (Settings)")
	}
	sessions := taskBootstrap.Sessions
	users := service.NewUserService(log, repository.NewUserRepository(db), sessions)
	if err := bootstrapAdmin(ctx, log, users, cfg.Auth); err != nil {
		return err
	}
	admins, err := users.EnabledAdmins(ctx)
	if err != nil {
		return fmt.Errorf("count admins: %w", err)
	}
	log.Info("admin console access", slog.Bool("require_login", cfg.Auth.RequireAdminLogin), slog.Int64("enabled_admins", admins))
	if cfg.Auth.RequireAdminLogin && admins == 0 {
		log.Error("AUTH_REQUIRE_ADMIN_LOGIN is on (the default) but no enabled admin exists, so nobody can use the admin console; " +
			"set AUTH_ADMIN_USERNAME and AUTH_ADMIN_PASSWORD (or AUTH_ADMIN_PASSWORD_FILE) and restart to create the first admin " +
			"(only while no users exist), or run `metareel user create -role admin <name>`; " +
			"AUTH_REQUIRE_ADMIN_LOGIN=false keeps the console open instead (LAN only)")
	}
	// Outbound webhooks: follows charts and watch provider changes, delivers
	// signed events to subscribed URLs (stopped before the database closes).
	breakouts := service.NewBreakoutService(analyticsRepo)
	webhooks := service.NewWebhookService(log, repository.NewWebhookRepository(db), repository.NewOpsRepository(db), top10Read,
		service.WebhookOptions{AllowLoopback: cfg.Webhooks.AllowLoopback}).WithBreakouts(breakouts)
	webhookCtx, stopWebhooks := context.WithCancel(ctx)
	webhooksDone := make(chan struct{})
	go func() {
		webhooks.Run(webhookCtx)
		close(webhooksDone)
	}()
	// On every return (before the deferred database close): stop the loop
	// and wait for its pass to finish.
	defer func() {
		stopWebhooks()
		<-webhooksDone
	}()

	historyRepo := repository.NewHistoryRepository(readDB)
	engagementRepo := repository.NewEngagementRepository(readDB)
	episodesRepo := repository.NewEpisodesRepository(readDB)
	creditsRepo := repository.NewCreditsRepository(readDB)
	// Tracking writes go through the single writer connection; its list and
	// diary reads use the read-only pool, like the other read services.
	trackingWrite := repository.NewTrackingRepository(db)
	trackingRead := repository.NewTrackingRepository(readDB)
	trackedTitles := service.NewTrackedTitleService(log, tmdbClient, trackingWrite, trackingRead)
	tracking := service.NewTrackingService(log, trackingWrite, trackingRead, trackedTitles).
		WithPosterColors(service.NewPosterColorService(log, trackingWrite, tmdbClient))

	// Imports from TV Time and Suite: matched and written in the background,
	// resumed after a restart (stopped before the database closes).
	imports := service.NewImportService(log, trackingWrite, tracking, tmdbClient)
	importCtx, stopImports := context.WithCancel(ctx)
	importsDone := make(chan struct{})
	go func() {
		imports.Run(importCtx)
		close(importsDone)
	}()
	defer func() {
		stopImports()
		<-importsDone
	}()

	// Physical media: releases are shared, copies are per user; barcode
	// lookups go to UPCitemdb unless turned off.
	var barcodes *client.UPCItemDB
	if cfg.Discs.BarcodeLookup {
		barcodes = client.NewUPCItemDB(httpClient, cfg.Discs.UPCItemDBKey)
	}
	discs := service.NewDiscService(log, repository.NewDiscsRepository(db), repository.NewDiscsRepository(readDB),
		trackedTitles, tmdbClient, barcodeLookup(barcodes), cfg.Discs.MediaDir, cfg.HTTP.UserAgent)

	providerLogos := service.NewProviderLogos(readMetadataRepo).WithTMDB(tmdbClient, log)
	localizer := service.NewFactsLocalizer(tmdbClient) // language=: one cache for every endpoint
	releaseWindows := service.NewReleaseWindowsService(repository.NewReleaseDatesRepository(readDB), readMetadataRepo, analyticsRepo)
	timeline := service.NewTimelineService(top10Read, readMetadataRepo, historyRepo, analyticsRepo, engagementRepo)
	h := &handler.Handler{
		Top10:      top10Read,
		AdminTasks: taskScheduleAdmin,
		Titles:     titlesAdmin,
		Ratings:    ratings,
		Releases:   service.NewReleasesService(log, justWatch).WithProviderLogos(providerLogos),
		Candidates: candidates,
		ReviewFix: service.NewReviewFixService(log, repository.NewMappingRepository(db), candidates,
			tmdbClient),
		Netflix:  service.NewNetflixAdminService(log, importsRepo, taskBootstrap.Writer, metadataRepo, taskBootstrap.Metadata, taskBootstrap.Seasons, candidates).WithMapping(taskBootstrap.Mapping),
		Mapping:  taskBootstrap.Mapping,
		Stats:    service.NewAdminStatsService(taskScheduleRepo, flixRepo),
		APIKeys:  apiKeys,
		Auth:     service.NewAuthService(apiKeys, sessions),
		Sessions: sessions,
		Users:    users,

		AdminLoginRequired: cfg.Auth.RequireAdminLogin,
		Log:                log,
		Health:             service.NewHealthService(db, asynqClient.Ping, taskBootstrap.Fetcher),

		Charts: service.NewChartsService(analyticsRepo).WithProviderLogos(providerLogos),
		Facts: service.NewTitleFactsService(readMetadataRepo, ratings).WithLocalizer(localizer).
			WithDetailsQueue(log, func(ctx context.Context, refs []repository.TmdbRef) error {
				_, err := taskBootstrap.Writer.QueueRefresh(ctx, service.MappingRefresh{Refs: refs, Reason: "chart rows without TMDB details"})
				return err
			}),
		Overview: service.NewTitleOverviewService(analyticsRepo, readFlixRepo, readMetadataRepo, ratings).WithMapping(taskBootstrap.Mapping).WithLocalizer(localizer).
			WithLetterboxd(client.NewLetterboxd(cfg.HTTP.Timeout, cfg.HTTP.UserAgent)).
			WithEngagement(engagementRepo).WithDetailsFetcher(taskBootstrap.Metadata).WithSections(timeline, releaseWindows),
		Analytics: service.NewAnalyticsService(analyticsRepo, readMetadataRepo, repository.NewImportsRepository(readDB), repository.NewRatingsRepository(readDB)).
			WithEpisodes(episodesRepo).WithCredits(creditsRepo),
		History:        service.NewHistoryService(historyRepo, readMetadataRepo).WithProviderLogos(providerLogos),
		Calendar:       service.NewCalendarService(episodesRepo),
		Breakouts:      breakouts,
		Credits:        service.NewCreditsService(creditsRepo, readMetadataRepo).WithTMDB(tmdbClient).WithLocalizer(localizer),
		Discover:       service.NewDiscoverService(repository.NewDiscoverRepository(readDB), analyticsRepo, episodesRepo, readMetadataRepo).WithProviderLogos(providerLogos),
		ReleaseWindows: releaseWindows,
		Timeline:       timeline,
		Search:         service.NewSearchService(repository.NewSearchRepository(readDB)),
		Tracking:       tracking,
		Imports:        imports,
		Discs:          discs,
		UserLists:      service.NewListService(repository.NewListsRepository(db), repository.NewListsRepository(readDB), tracking),
		Lists:          service.NewTitleListsService(tmdbClient).WithMetadata(readMetadataRepo),
		Push:           taskruntime.NewPushService(log, db, cfg),
		Backups:        taskruntime.NewBackupService(log, cfg),
		Export:         service.NewExportService(repository.NewExportRepository(readDB)),
		Webhooks:       webhooks,
		DataQuality: service.NewDataQualityService(flixRepo, repository.NewOpsRepository(db), importsRepo, metadataRepo,
			taskScheduleRepo, taskBootstrap.Maintenance).WithMapping(repository.NewMappingRepository(db)),
	}

	h.Digest = service.NewDigestService(service.DigestDeps{Charts: analyticsRepo, History: historyRepo,
		ReleaseDates: repository.NewReleaseDatesRepository(readDB), Breakouts: breakouts, Calendar: h.Calendar,
		Facts: h.Facts, Releases: h.Releases})

	// --- HTTP server ------------------------------------------------------
	e := echo.New()
	router.Register(e, h, cfg)

	httpServer := &http.Server{
		Addr:         cfg.Server.Address(),
		Handler:      e,
		ReadTimeout:  cfg.Server.ReadTimeout,
		WriteTimeout: cfg.Server.WriteTimeout,
	}

	// Run server in a goroutine so we can handle shutdown signals.
	serverErr := make(chan error, 1)
	go func() {
		log.Info("server listening", slog.String("addr", cfg.Server.Address()))
		if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			serverErr <- err
		}
		close(serverErr)
	}()

	// Block on either a terminal signal or an unrecoverable server error.
	sigCtx, stop := signal.NotifyContext(ctx, os.Interrupt, syscall.SIGTERM)
	defer stop()

	var runErr error
	select {
	case <-sigCtx.Done():
		log.Info("shutdown signal received")
	case err := <-serverErr:
		if err != nil {
			runErr = fmt.Errorf("server error: %w", err)
		}
	}
	// A second signal now ends the process at once.
	stop()

	// Stop taking requests first; the deferred shutdowns then stop webhooks,
	// the scheduler, the worker and the database, in that order.
	shutdownCtx, cancel := context.WithTimeout(context.Background(), cfg.Server.ShutdownTimeout)
	defer cancel()
	if err := httpServer.Shutdown(shutdownCtx); err != nil && runErr == nil {
		runErr = fmt.Errorf("graceful shutdown: %w", err)
	}
	if runErr != nil {
		return runErr
	}
	log.Info("http server stopped")
	return nil
}

func newRatingsService(log *slog.Logger, cfg *config.Config, db *sql.DB, flixRepo *repository.FlixPatrolRepository, httpClient *resty.Client, tmdbClient *client.TMDBClient) *service.RatingsService {
	mdb := client.NewMDBList(cfg.MDBList.APIKey, cfg.HTTP.Timeout)
	svc := service.NewRatingsService(log,
		repository.NewRatingsRepository(db),
		flixRepo,
		client.NewJustWatchClient(httpClient.GetClient()),
		mdb,
		client.NewRottenTomatoes(cfg.HTTP.Timeout),
		tmdbClient,
		service.RatingsServiceConfig{TTL: cfg.Ratings.TTL, PreferredProvider: cfg.Ratings.PreferredProvider},
	)
	log.Info("ratings configured",
		slog.Duration("ttl", cfg.Ratings.TTL),
		slog.Bool("mdblist", mdb != nil),
		slog.Bool("tmdb", cfg.TMDB.APIKey != ""),
		slog.String("preferred_provider", svc.PreferredProvider()))
	return svc
}

// failStaleRuns marks runs that never finished (server restarted mid-run, or
// the task timed out) as failed, at startup and then hourly, so they don't
// show as running forever.
func failStaleRuns(ctx context.Context, log *slog.Logger, repo *repository.TaskScheduleRepository) {
	olderThan := fmt.Sprintf("-%d minutes", int(tasks.MaxTimeout.Minutes())+10)
	sweep := func() {
		n, err := repo.FailStaleTaskRuns(ctx, olderThan)
		if err != nil {
			log.Warn("failing stale task runs", slog.Any("err", err))
			return
		}
		if n > 0 {
			log.Warn("marked interrupted task runs as failed", slog.Int64("runs", n))
		}
	}
	sweep()
	t := time.NewTicker(time.Hour)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			sweep()
		}
	}
}

// bootstrapAdmin creates the first admin from AUTH_ADMIN_USERNAME and
// AUTH_ADMIN_PASSWORD(_FILE) when no users exist yet.
func bootstrapAdmin(ctx context.Context, log *slog.Logger, users *service.UserService, cfg config.Auth) error {
	if cfg.AdminUsername == "" {
		return nil
	}
	password := cfg.AdminPassword
	if cfg.AdminPasswordFile != "" {
		b, err := os.ReadFile(cfg.AdminPasswordFile)
		if err != nil {
			return fmt.Errorf("read AUTH_ADMIN_PASSWORD_FILE: %w", err)
		}
		password = strings.TrimRight(string(b), "\r\n")
	}
	if password == "" {
		log.Warn("AUTH_ADMIN_USERNAME is set without AUTH_ADMIN_PASSWORD or AUTH_ADMIN_PASSWORD_FILE; no admin created")
		return nil
	}
	created, err := users.EnsureAdmin(ctx, cfg.AdminUsername, password)
	if err != nil {
		return fmt.Errorf("create admin user: %w", err)
	}
	if created {
		log.Info("admin user created from AUTH_ADMIN_USERNAME", slog.String("username", cfg.AdminUsername))
	}
	return nil
}

// barcodeLookup keeps a nil client a nil interface, so the disc service can
// tell that lookups are off.
func barcodeLookup(c *client.UPCItemDB) service.BarcodeSource {
	if c == nil {
		return nil
	}
	return c
}
