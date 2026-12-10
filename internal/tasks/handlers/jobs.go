package handlers

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/hibiken/asynq"

	"github.com/bugsbunny-25/metareel/internal/repository"
	"github.com/bugsbunny-25/metareel/internal/service"
	"github.com/bugsbunny-25/metareel/internal/tasks"
)

// JobFunc runs one job and returns a summary (stored as JSON on the run).
type JobFunc func(ctx context.Context, p tasks.JobPayload, run *Run) (any, error)

// JobHandler runs every non-FlixPatrol task type through the Runner.
type JobHandler struct {
	runner *Runner
	jobs   map[string]JobFunc
}

func NewJobHandler(runner *Runner) *JobHandler {
	return &JobHandler{runner: runner, jobs: map[string]JobFunc{}}
}

// Handle registers fn for a task type (nil fn = not configured; skipped).
func (h *JobHandler) Handle(taskType string, fn JobFunc) *JobHandler {
	if fn != nil {
		h.jobs[taskType] = fn
	}
	return h
}

func (h *JobHandler) Register(mux *asynq.ServeMux) {
	for taskType := range h.jobs {
		mux.HandleFunc(taskType, h.process)
	}
}

func (h *JobHandler) process(ctx context.Context, t *asynq.Task) error {
	fn := h.jobs[t.Type()]
	var p tasks.JobPayload
	if err := json.Unmarshal(t.Payload(), &p); err != nil {
		return fmt.Errorf("unmarshal %s payload: %w: %w", t.Type(), err, asynq.SkipRetry)
	}
	run, err := h.runner.Start(ctx, t.Type(), p.ScheduleID, p.ScheduleName)
	if err != nil {
		return err
	}
	if p.Reason != "" {
		run.Log("info", p.Reason)
	}
	summary, jobErr := fn(ctx, p, run)
	res := repository.TaskRunResult{Status: repository.RunStatusSucceeded}
	if jobErr != nil {
		res.Status, res.ErrorMessage = repository.RunStatusFailed, jobErr.Error()
	}
	run.Finish(res, summary)
	return jobErr
}

// Job functions, adapting each service to JobFunc.

func EnrichJob(e *service.TitleEnricher, seasons *service.SeasonMapper, userAgent string) JobFunc {
	return func(ctx context.Context, p tasks.JobPayload, run *Run) (any, error) {
		rep, err := e.Run(ctx, service.EnrichOptions{
			TitleIDs:      p.TitleIDs,
			RequestDelay:  time.Duration(p.RequestDelaySeconds) * time.Second,
			UserAgent:     userAgent,
			RespectRobots: true,
			RunLog:        run.Log,
		})
		if err == nil {
			// Newly matched titles' rankings can get a season now.
			refreshSeasons(ctx, seasons, time.Time{}, run)
		}
		return rep, err
	}
}

func MetadataJob(m *service.TitleMetadataService, seasons *service.SeasonMapper) JobFunc {
	return func(ctx context.Context, _ tasks.JobPayload, run *Run) (any, error) {
		rep, err := m.Run(ctx, run.Log)
		// Refreshed TMDB season lists can change season numbers.
		refreshSeasons(ctx, seasons, time.Time{}, run)
		return rep, err
	}
}

// refreshSeasons remaps season numbers after a job; a failure is logged but
// does not fail the job.
func refreshSeasons(ctx context.Context, seasons *service.SeasonMapper, from time.Time, run *Run) {
	if seasons == nil {
		return
	}
	if _, err := seasons.Refresh(ctx, from, run.Log); err != nil {
		run.Log("warn", fmt.Sprintf("season mapping failed: %v", err))
	}
}

func RatingsPrewarmJob(r *service.RatingsService, titles *repository.FlixPatrolRepository) JobFunc {
	return func(ctx context.Context, _ tasks.JobPayload, run *Run) (any, error) {
		return r.Prewarm(ctx, titles, run.Log)
	}
}

func NetflixImportJob(n *service.NetflixImporter) JobFunc {
	return func(ctx context.Context, p tasks.JobPayload, run *Run) (any, error) {
		return n.Run(ctx, p.Force, run.Log)
	}
}

func NetflixMatchJob(n *service.NetflixImporter) JobFunc {
	return func(ctx context.Context, p tasks.JobPayload, run *Run) (any, error) {
		return n.RunMatch(ctx, p.TitleIDs, run.Log)
	}
}

func IMDbImportJob(i *service.IMDbImporter) JobFunc {
	return func(ctx context.Context, p tasks.JobPayload, run *Run) (any, error) {
		return i.Run(ctx, p.Force, run.Log)
	}
}

func TMDBPopularityImportJob(i *service.TMDBPopularityImporter) JobFunc {
	return func(ctx context.Context, p tasks.JobPayload, run *Run) (any, error) {
		return i.Run(ctx, p.Force, run.Log)
	}
}

func PageviewsImportJob(p *service.PageviewsImporter) JobFunc {
	return func(ctx context.Context, payload tasks.JobPayload, run *Run) (any, error) {
		return p.Run(ctx, payload.Force, run.Log)
	}
}

func NetflixEngagementJob(n *service.NetflixEngagementImporter) JobFunc {
	return func(ctx context.Context, p tasks.JobPayload, run *Run) (any, error) {
		return n.Run(ctx, p.Force, p.URL, run.Log)
	}
}

// EpisodesJob refreshes TMDB episodes of TV shows.
func EpisodesJob(e *service.EpisodesRefresher) JobFunc {
	return func(ctx context.Context, p tasks.JobPayload, run *Run) (any, error) {
		return e.Run(ctx, p.Force, run.Log)
	}
}

// CreditsJob refreshes TMDB cast and crew.
func CreditsJob(c *service.CreditsRefresher) JobFunc {
	return func(ctx context.Context, p tasks.JobPayload, run *Run) (any, error) {
		return c.Run(ctx, p.Force, run.Log)
	}
}

// TrackedTitlesJob fills metadata and credits of tracked titles that never charted.
func TrackedTitlesJob(t *service.TrackedTitleService) JobFunc {
	return func(ctx context.Context, p tasks.JobPayload, run *Run) (any, error) {
		return t.RefreshMetadata(ctx, p.Force, run.Log)
	}
}

// VenuesImportJob imports cinemas from OpenStreetMap.
func VenuesImportJob(v *service.VenueImporter) JobFunc {
	return func(ctx context.Context, p tasks.JobPayload, run *Run) (any, error) {
		return v.Run(ctx, p.Countries, run.Log)
	}
}

// MappingRefreshJob follows up mapping changes (see TitleMappingService.Refresh).
func MappingRefreshJob(m *service.TitleMappingService) JobFunc {
	return func(ctx context.Context, p tasks.JobPayload, run *Run) (any, error) {
		r := service.MappingRefresh{NetflixIDs: p.NetflixTitleIDs}
		for _, s := range p.TmdbRefs {
			kind, id, _ := strings.Cut(s, ":")
			ref, err := service.ParseTmdbRef(kind, id)
			if err != nil {
				run.Log("warn", fmt.Sprintf("skipping TMDB title %q: %v", s, err))
				continue
			}
			r.Refs = append(r.Refs, ref)
		}
		return m.Refresh(ctx, r, run.Log)
	}
}

// NotificationsDispatchJob sends push notifications (see PushService.Run).
func NotificationsDispatchJob(p *service.PushService) JobFunc {
	return func(ctx context.Context, _ tasks.JobPayload, run *Run) (any, error) {
		return p.Run(ctx, run.Log)
	}
}

// BackupJob writes a backup archive (backup.create).
func BackupJob(b *service.BackupService) JobFunc {
	return func(ctx context.Context, _ tasks.JobPayload, run *Run) (any, error) {
		return b.Run(ctx, run.Log)
	}
}

func MaintenanceJob(m *service.MaintenanceService) JobFunc {
	return func(ctx context.Context, _ tasks.JobPayload, run *Run) (any, error) {
		return m.Run(ctx, run.Log)
	}
}
