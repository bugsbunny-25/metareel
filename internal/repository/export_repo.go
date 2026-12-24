package repository

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"

	"github.com/bugsbunny-25/metareel/internal/repository/sqlc"
)

// ExportRepository reads one user's own data for the personal export. Every
// read is scoped by user ID.
type ExportRepository struct {
	db *sql.DB
	q  *sqlc.Queries
}

func NewExportRepository(db *sql.DB) *ExportRepository {
	return &ExportRepository{db: db, q: sqlc.New(db)}
}

// Snapshot runs fn with a repository whose reads all happen in one read-only
// transaction, so the sections of an export agree with each other.
func (r *ExportRepository) Snapshot(ctx context.Context, fn func(*ExportRepository) error) error {
	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return fmt.Errorf("export: begin: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	return fn(&ExportRepository{db: r.db, q: r.q.WithTx(tx)})
}

// ExportWatch is one watch, with its title and everything logged with it.
type ExportWatch struct {
	ID                 int64    `json:"id"`
	SubjectKind        string   `json:"subject_kind"` // movie | episode
	TmdbKind           string   `json:"tmdb_kind"`
	TmdbID             string   `json:"tmdb_id"`
	ImdbID             string   `json:"imdb_id,omitempty"`
	Title              string   `json:"title"`
	Year               int64    `json:"year,omitempty"`
	SeasonNumber       *int64   `json:"season_number,omitempty"`
	EpisodeNumber      *int64   `json:"episode_number,omitempty"`
	EndedAt            string   `json:"ended_at"`
	StartedAt          *string  `json:"started_at,omitempty"`
	TZ                 *string  `json:"tz,omitempty"`
	UTCOffsetMinutes   *int64   `json:"utc_offset_minutes,omitempty"`
	WatchedOn          string   `json:"watched_on"`
	TimePrecision      string   `json:"time_precision"`
	Rating             *int64   `json:"rating,omitempty"` // 1..10 half-stars
	Liked              bool     `json:"liked"`
	Rewatch            bool     `json:"rewatch"`
	WatchNumber        int64    `json:"watch_number"`
	Notes              *string  `json:"notes,omitempty"`
	Tags               []string `json:"tags"`
	Formats            []string `json:"formats"`
	VenueKind          *string  `json:"venue_kind,omitempty"`
	Source             string   `json:"source"`
	Venue              *string  `json:"venue,omitempty"`
	VenueCity          *string  `json:"venue_city,omitempty"`
	Screen             string   `json:"screen,omitempty"`
	ScreenNumber       *int64   `json:"screen_number,omitempty"`
	Seat               *string  `json:"seat,omitempty"`
	ScreeningType      *string  `json:"screening_type,omitempty"`
	EventName          *string  `json:"event_name,omitempty"`
	WithQA             bool     `json:"with_qa"`
	Subscription       string   `json:"subscription,omitempty"`
	TicketsCount       *int64   `json:"tickets_count,omitempty"`
	PriceMinor         *int64   `json:"price_minor,omitempty"`
	FeesMinor          *int64   `json:"fees_minor,omitempty"`
	ConcessionsMinor   *int64   `json:"concessions_minor,omitempty"`
	FaceValueMinor     *int64   `json:"face_value_minor,omitempty"`
	Currency           *string  `json:"currency,omitempty"`
	BookingSource      *string  `json:"booking_source,omitempty"`
	Provider           *string  `json:"provider,omitempty"`
	Monetization       *string  `json:"monetization,omitempty"`
	Media              *string  `json:"media,omitempty"`
	Edition            *string  `json:"edition,omitempty"`
	Device             *string  `json:"device,omitempty"`
	Dimension          *string  `json:"dimension,omitempty"`
	Resolution         *string  `json:"resolution,omitempty"`
	HDR                *string  `json:"hdr,omitempty"`
	AudioFormat        *string  `json:"audio_format,omitempty"`
	FrameRate          *float64 `json:"frame_rate,omitempty"`
	AudioLanguage      *string  `json:"audio_language,omitempty"`
	SubtitleLanguage   *string  `json:"subtitle_language,omitempty"`
	AspectRatio        *string  `json:"aspect_ratio,omitempty"`
	AspectRatioChanges bool     `json:"aspect_ratio_changes"`
	ScreenAspectRatio  *float64 `json:"screen_aspect_ratio,omitempty"`
	ScreenWidth        *float64 `json:"screen_width,omitempty"`
	ScreenHeight       *float64 `json:"screen_height,omitempty"`
	ScreenDimUnit      *string  `json:"screen_dim_unit,omitempty"`
	CreatedAt          string   `json:"created_at"`
	UpdatedAt          string   `json:"updated_at"`
}

// ExportTitle is the user's state for one title: status (watchlist,
// watching, completed…), the title rating, favourite, watchlist place.
type ExportTitle struct {
	TmdbKind          string  `json:"tmdb_kind"`
	TmdbID            string  `json:"tmdb_id"`
	ImdbID            string  `json:"imdb_id,omitempty"`
	Title             string  `json:"title"`
	Year              int64   `json:"year,omitempty"`
	Status            string  `json:"status"`
	Rating            *int64  `json:"rating,omitempty"` // 1..10 half-stars
	Favorite          bool    `json:"favorite"`
	WatchlistPosition *int64  `json:"watchlist_position,omitempty"`
	WatchlistNote     *string `json:"watchlist_note,omitempty"`
	FirstWatchedAt    *string `json:"first_watched_at,omitempty"`
	LastWatchedAt     *string `json:"last_watched_at,omitempty"`
	WatchCount        int64   `json:"watch_count"`
	EpisodesWatched   int64   `json:"episodes_watched"`
	CreatedAt         string  `json:"created_at"`
	UpdatedAt         string  `json:"updated_at"`
}

// ExportTag is one of the user's tags.
type ExportTag struct {
	Name      string `json:"name"`
	Watches   int64  `json:"watches"`
	CreatedAt string `json:"created_at"`
}

// ExportList is one of the user's own lists with its titles in order.
type ExportList struct {
	ID        int64             `json:"id"`
	Name      string            `json:"name"`
	Note      *string           `json:"note,omitempty"`
	Numbered  bool              `json:"numbered"`
	Titles    []ExportListTitle `json:"titles"`
	CreatedAt string            `json:"created_at"`
	UpdatedAt string            `json:"updated_at"`
}

// ExportListTitle is one title of an exported list.
type ExportListTitle struct {
	Position int64  `json:"position"`
	TmdbKind string `json:"tmdb_kind"`
	TmdbID   string `json:"tmdb_id"`
	ImdbID   string `json:"imdb_id,omitempty"`
	Title    string `json:"title"`
	Year     int64  `json:"year,omitempty"`
	AddedAt  string `json:"added_at"`
}

// ExportSubscription is a cinema plan with its billing runs and prices.
type ExportSubscription struct {
	ID         int64             `json:"id"`
	Plan       string            `json:"plan"`
	Chain      *string           `json:"chain,omitempty"`
	PriceMinor int64             `json:"price_minor"`
	Currency   string            `json:"currency"`
	Period     string            `json:"period"`
	StartedOn  string            `json:"started_on"`
	EndedOn    *string           `json:"ended_on,omitempty"`
	Note       *string           `json:"note,omitempty"`
	CreatedAt  string            `json:"created_at"`
	Periods    []json.RawMessage `json:"periods"`
	Prices     []json.RawMessage `json:"prices"`
}

// ExportDisc is a disc the user owns, with the release it is a copy of.
type ExportDisc struct {
	ID           int64             `json:"id"`
	PurchasedOn  *string           `json:"purchased_on,omitempty"`
	PriceMinor   *int64            `json:"price_minor,omitempty"`
	Currency     *string           `json:"currency,omitempty"`
	Retailer     string            `json:"retailer,omitempty"`
	Condition    string            `json:"condition,omitempty"`
	Notes        *string           `json:"notes,omitempty"`
	CreatedAt    string            `json:"created_at"`
	ReleaseID    int64             `json:"release_id"`
	Barcode      *string           `json:"barcode,omitempty"`
	ReleaseTitle string            `json:"release_title"`
	Edition      string            `json:"edition,omitempty"`
	MediaFormat  string            `json:"media_format"`
	Packaging    string            `json:"packaging,omitempty"`
	Slipcover    bool              `json:"slipcover"`
	Region       string            `json:"region,omitempty"`
	Country      *string           `json:"country,omitempty"`
	Studio       string            `json:"studio,omitempty"`
	Label        *string           `json:"label,omitempty"`
	ReleaseDate  *string           `json:"release_date,omitempty"`
	Titles       []json.RawMessage `json:"titles"`
	// Discs and SpecialFeatures are the release's JSON documents as stored.
	Discs           json.RawMessage `json:"discs"`
	SpecialFeatures json.RawMessage `json:"special_features"`
	ReleaseNotes    *string         `json:"release_notes,omitempty"`
	// Parts are a box set's releases, in order (none for a single release).
	Parts []ExportDiscPart `json:"parts"`
}

// ExportDiscPart is one release inside a box set.
type ExportDiscPart struct {
	ReleaseID       int64             `json:"release_id"`
	Position        int64             `json:"position"`
	Barcode         *string           `json:"barcode,omitempty"`
	Title           string            `json:"title"`
	Edition         string            `json:"edition,omitempty"`
	MediaFormat     string            `json:"media_format"`
	Packaging       string            `json:"packaging,omitempty"`
	Slipcover       bool              `json:"slipcover"`
	Region          string            `json:"region,omitempty"`
	Country         *string           `json:"country,omitempty"`
	Studio          string            `json:"studio,omitempty"`
	Label           *string           `json:"label,omitempty"`
	ReleaseDate     *string           `json:"release_date,omitempty"`
	Titles          []json.RawMessage `json:"titles"`
	Discs           json.RawMessage   `json:"discs"`
	SpecialFeatures json.RawMessage   `json:"special_features"`
	Notes           *string           `json:"notes,omitempty"`
}

// storedJSON is a stored JSON document, or def when it isn't valid JSON.
func storedJSON(s, def string) json.RawMessage {
	if !json.Valid([]byte(s)) {
		return json.RawMessage(def)
	}
	return json.RawMessage(s)
}

func nullFloat(v sql.NullFloat64) *float64 {
	if v.Valid {
		return &v.Float64
	}
	return nil
}

func jsonStrings(s string) ([]string, error) {
	out := []string{}
	if err := json.Unmarshal([]byte(s), &out); err != nil {
		return nil, err
	}
	return out, nil
}

func jsonObjects(s string) ([]json.RawMessage, error) {
	out := []json.RawMessage{}
	if err := json.Unmarshal([]byte(s), &out); err != nil {
		return nil, err
	}
	return out, nil
}

func (r *ExportRepository) Watches(ctx context.Context, userID int64) ([]ExportWatch, error) {
	rows, err := r.q.ExportWatches(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("export watches: %w", err)
	}
	out := make([]ExportWatch, 0, len(rows))
	for _, w := range rows {
		tags, err := jsonStrings(w.TagsJson)
		if err != nil {
			return nil, fmt.Errorf("export watch %d tags: %w", w.ID, err)
		}
		formats, err := jsonStrings(w.FormatsJson)
		if err != nil {
			return nil, fmt.Errorf("export watch %d formats: %w", w.ID, err)
		}
		out = append(out, ExportWatch{
			ID: w.ID, SubjectKind: w.SubjectKind, TmdbKind: w.TmdbKind, TmdbID: w.TmdbID, ImdbID: w.ImdbID,
			Title: w.Title, Year: w.Year, SeasonNumber: nullInt64Ptr(w.SeasonNumber), EpisodeNumber: nullInt64Ptr(w.EpisodeNumber),
			EndedAt: w.EndedAt, StartedAt: nullStringPtr(w.StartedAt), TZ: nullStringPtr(w.Tz), UTCOffsetMinutes: nullInt64Ptr(w.UtcOffsetMinutes), WatchedOn: w.WatchedOn,
			TimePrecision: w.TimePrecision, Rating: nullInt64Ptr(w.Rating), Liked: w.Liked != 0, Rewatch: w.IsRewatch != 0,
			WatchNumber: w.WatchNumber, Notes: nullStringPtr(w.Notes), Tags: tags, Formats: formats,
			VenueKind: nullStringPtr(w.VenueKind), Source: w.Source, Venue: nullStringPtr(w.VenueNameAtWatch),
			VenueCity: nullStringPtr(w.VenueCityAtWatch), Screen: w.ScreenName, ScreenNumber: nullInt64Ptr(w.ScreenNumber), Seat: nullStringPtr(w.Seat), ScreeningType: nullStringPtr(w.ScreeningType),
			EventName: nullStringPtr(w.EventName), WithQA: w.WithQa != 0, Subscription: w.SubscriptionPlan,
			TicketsCount: nullInt64Ptr(w.TicketsCount), PriceMinor: nullInt64Ptr(w.PriceMinor), FeesMinor: nullInt64Ptr(w.FeesMinor),
			ConcessionsMinor: nullInt64Ptr(w.ConcessionsMinor), FaceValueMinor: nullInt64Ptr(w.FaceValueMinor),
			Currency: nullStringPtr(w.Currency), BookingSource: nullStringPtr(w.BookingSource), Provider: nullStringPtr(w.ProviderName),
			Monetization: nullStringPtr(w.Monetization), Media: nullStringPtr(w.Media), Edition: nullStringPtr(w.Edition),
			Device: nullStringPtr(w.Device), Dimension: nullStringPtr(w.Dimension), Resolution: nullStringPtr(w.Resolution),
			HDR: nullStringPtr(w.Hdr), AudioFormat: nullStringPtr(w.AudioFormat), FrameRate: nullFloat(w.FrameRate),
			AudioLanguage: nullStringPtr(w.AudioLanguage), SubtitleLanguage: nullStringPtr(w.SubtitleLanguage),
			AspectRatio: nullStringPtr(w.ContentAspectRatioText), AspectRatioChanges: w.ContentAspectVariable != 0,
			ScreenAspectRatio: nullFloat(w.ScreenAspectRatio), ScreenWidth: nullFloat(w.ScreenWidth), ScreenHeight: nullFloat(w.ScreenHeight),
			ScreenDimUnit: nullStringPtr(w.ScreenDimUnit), CreatedAt: w.CreatedAt, UpdatedAt: w.UpdatedAt,
		})
	}
	return out, nil
}

func (r *ExportRepository) Titles(ctx context.Context, userID int64) ([]ExportTitle, error) {
	rows, err := r.q.ExportTitles(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("export titles: %w", err)
	}
	out := make([]ExportTitle, 0, len(rows))
	for _, t := range rows {
		out = append(out, ExportTitle{
			TmdbKind: t.TmdbKind, TmdbID: t.TmdbID, ImdbID: t.ImdbID, Title: t.Title, Year: t.Year, Status: t.Status,
			Rating: nullInt64Ptr(t.Rating), Favorite: t.Favorite != 0, WatchlistPosition: nullInt64Ptr(t.WatchlistPosition),
			WatchlistNote: nullStringPtr(t.WatchlistNote), FirstWatchedAt: nullStringPtr(t.FirstWatchedAt),
			LastWatchedAt: nullStringPtr(t.LastWatchedAt), WatchCount: t.WatchCount, EpisodesWatched: t.EpisodesWatched,
			CreatedAt: t.CreatedAt, UpdatedAt: t.UpdatedAt,
		})
	}
	return out, nil
}

func (r *ExportRepository) Tags(ctx context.Context, userID int64) ([]ExportTag, error) {
	rows, err := r.q.ExportTags(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("export tags: %w", err)
	}
	out := make([]ExportTag, 0, len(rows))
	for _, t := range rows {
		out = append(out, ExportTag{Name: t.Name, Watches: t.Watches, CreatedAt: t.CreatedAt})
	}
	return out, nil
}

// Lists returns the lists the user made, oldest first.
func (r *ExportRepository) Lists(ctx context.Context, userID int64) ([]ExportList, error) {
	rows, err := r.q.ExportLists(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("export lists: %w", err)
	}
	out := make([]ExportList, 0, len(rows))
	for _, l := range rows {
		e := ExportList{ID: l.ID, Name: l.Name, Note: nullStringPtr(l.Note), Numbered: l.Numbered != 0,
			CreatedAt: l.CreatedAt, UpdatedAt: l.UpdatedAt}
		if err := json.Unmarshal([]byte(l.TitlesJson), &e.Titles); err != nil {
			return nil, fmt.Errorf("export list %d titles: %w", l.ID, err)
		}
		out = append(out, e)
	}
	return out, nil
}

func (r *ExportRepository) Subscriptions(ctx context.Context, userID int64) ([]ExportSubscription, error) {
	rows, err := r.q.ExportSubscriptions(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("export subscriptions: %w", err)
	}
	out := make([]ExportSubscription, 0, len(rows))
	for _, s := range rows {
		periods, err := jsonObjects(s.PeriodsJson)
		if err != nil {
			return nil, fmt.Errorf("export subscription %d periods: %w", s.ID, err)
		}
		prices, err := jsonObjects(s.PricesJson)
		if err != nil {
			return nil, fmt.Errorf("export subscription %d prices: %w", s.ID, err)
		}
		out = append(out, ExportSubscription{
			ID: s.ID, Plan: s.Plan, Chain: nullStringPtr(s.Chain), PriceMinor: s.PriceMinor, Currency: s.Currency,
			Period: s.Period, StartedOn: s.StartedOn, EndedOn: nullStringPtr(s.EndedOn), Note: nullStringPtr(s.Note),
			CreatedAt: s.CreatedAt, Periods: periods, Prices: prices,
		})
	}
	return out, nil
}

func (r *ExportRepository) Discs(ctx context.Context, userID int64) ([]ExportDisc, error) {
	rows, err := r.q.ExportDiscs(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("export discs: %w", err)
	}
	partRows, err := r.q.ExportDiscParts(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("export disc parts: %w", err)
	}
	parts := map[int64][]ExportDiscPart{}
	for _, p := range partRows {
		titles, err := jsonObjects(p.TitlesJson)
		if err != nil {
			return nil, fmt.Errorf("export disc part %d titles: %w", p.ID, err)
		}
		parts[p.ParentID.Int64] = append(parts[p.ParentID.Int64], ExportDiscPart{
			ReleaseID: p.ID, Position: p.Position, Barcode: nullStringPtr(p.Barcode), Title: p.Title, Edition: p.Edition,
			MediaFormat: p.MediaFormat, Packaging: p.Packaging, Slipcover: p.HasSlipcover != 0, Region: p.Region,
			Country: nullStringPtr(p.Country), Studio: p.Studio, Label: nullStringPtr(p.Label), ReleaseDate: nullStringPtr(p.ReleaseDate),
			Titles: titles, Discs: storedJSON(p.Discs, "[]"), SpecialFeatures: storedJSON(p.SpecialFeatures, "[]"), Notes: nullStringPtr(p.Notes),
		})
	}
	out := make([]ExportDisc, 0, len(rows))
	for _, d := range rows {
		titles, err := jsonObjects(d.TitlesJson)
		if err != nil {
			return nil, fmt.Errorf("export disc %d titles: %w", d.ID, err)
		}
		out = append(out, ExportDisc{
			ID: d.ID, PurchasedOn: nullStringPtr(d.PurchasedOn), PriceMinor: nullInt64Ptr(d.PriceMinor), Currency: nullStringPtr(d.Currency),
			Retailer: d.Retailer, Condition: d.Condition, Notes: nullStringPtr(d.Notes), CreatedAt: d.CreatedAt,
			ReleaseID: d.ReleaseID, Barcode: nullStringPtr(d.Barcode), ReleaseTitle: d.ReleaseTitle, Edition: d.Edition,
			MediaFormat: d.MediaFormat, Packaging: d.Packaging, Slipcover: d.HasSlipcover != 0, Region: d.Region,
			Country: nullStringPtr(d.Country), Studio: d.Studio, Label: nullStringPtr(d.Label), ReleaseDate: nullStringPtr(d.ReleaseDate),
			Titles: titles, Discs: storedJSON(d.Discs, "[]"), SpecialFeatures: storedJSON(d.SpecialFeatures, "[]"),
			ReleaseNotes: nullStringPtr(d.ReleaseNotes), Parts: append([]ExportDiscPart{}, parts[d.ReleaseID]...),
		})
	}
	return out, nil
}

// Preferences is the user's stored preferences document (country, services,
// currency…), "{}" when none.
func (r *ExportRepository) Preferences(ctx context.Context, userID int64) (json.RawMessage, error) {
	data, err := r.q.ExportPreferences(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("export preferences: %w", err)
	}
	if !json.Valid([]byte(data)) {
		return json.RawMessage(`{}`), nil
	}
	return json.RawMessage(data), nil
}
