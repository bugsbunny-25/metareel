package repository

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/bugsbunny-25/metareel/internal/client"
	"github.com/bugsbunny-25/metareel/internal/repository/sqlc"
)

// MetadataRepository stores TMDB metadata, watch providers and Wikidata IDs
// per TMDB title.
type MetadataRepository struct {
	db *sql.DB
	q  *sqlc.Queries
}

func NewMetadataRepository(db *sql.DB) *MetadataRepository {
	return &MetadataRepository{db: db, q: sqlc.New(db)}
}

// TmdbRef identifies a TMDB title: Kind is "movie" or "tv".
type TmdbRef struct {
	Kind string
	ID   string
}

func (r TmdbRef) String() string { return r.Kind + ":" + r.ID }

// SaveDetails stores a title's TMDB details and replaces its watch providers.
// offersChecked records that the providers' JustWatch offer URLs were looked
// up (found or not).
func (r *MetadataRepository) SaveDetails(ctx context.Context, d *client.TMDBFullDetails, offersChecked bool) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	q := r.q.WithTx(tx)

	var digital sql.NullString
	if len(d.DigitalReleaseDates) > 0 {
		digital = jsonString(d.DigitalReleaseDates)
	}
	var certifications sql.NullString
	if len(d.Certifications) > 0 {
		certifications = jsonString(d.Certifications)
	}
	var seasons sql.NullString
	if d.Seasons != nil {
		seasons = jsonString(d.Seasons) // "[]" for a show without seasons: fetched, nothing to map
	}
	// The stored providers before this refresh, to record what changed
	// (nothing on the title's first refresh: that is the baseline).
	prevOffers, prevCheck, err := storedOffers(ctx, q, TmdbRef{Kind: d.Kind, ID: d.ID})
	if err != nil {
		return err
	}
	if err := q.UpsertTmdbTitleDetails(ctx, sqlc.UpsertTmdbTitleDetailsParams{
		TmdbKind: d.Kind, TmdbID: d.ID,
		Title: nullIfEmpty(d.Title), OriginalTitle: nullIfEmpty(d.OriginalTitle), OriginalLanguage: nullIfEmpty(d.OriginalLanguage),
		Overview: nullIfEmpty(d.Overview), Status: nullIfEmpty(d.Status), ReleaseDate: nullIfEmpty(d.ReleaseDate),
		LastAirDate: nullIfEmpty(d.LastAirDate), Runtime: nullIfZero(d.Runtime),
		NumberOfSeasons: nullIfZero(d.NumberOfSeasons), NumberOfEpisodes: nullIfZero(d.NumberOfEpisodes),
		Genres: jsonList(d.Genres), OriginCountries: jsonList(d.OriginCountries),
		ProductionCompanies: jsonList(d.ProductionCompanies), Networks: jsonList(d.Networks),
		PosterPath: nullIfEmpty(d.PosterPath), BackdropPath: nullIfEmpty(d.BackdropPath),
		Popularity: sql.NullFloat64{Float64: d.Popularity, Valid: true}, VoteAverage: sql.NullFloat64{Float64: d.VoteAverage, Valid: true},
		VoteCount: sql.NullInt64{Int64: int64(d.VoteCount), Valid: true}, DigitalReleaseDates: digital,
		Seasons: seasons, Certifications: certifications, LogoPath: nullIfEmpty(d.LogoPath),
	}); err != nil {
		return fmt.Errorf("upsert tmdb title: %w", err)
	}
	if err := saveTmdbIDs(ctx, q, TmdbRef{Kind: d.Kind, ID: d.ID}, TmdbIDs{IMDbID: d.IMDbID, WikidataID: d.WikidataID}, IDSourceTMDB); err != nil {
		return err
	}
	if err := saveReleaseDates(ctx, q, TmdbRef{Kind: d.Kind, ID: d.ID}, d.ReleaseDatesFetched, d.ReleaseDates); err != nil {
		return err
	}
	if err := q.DeleteTmdbWatchProviders(ctx, sqlc.DeleteTmdbWatchProvidersParams{TmdbKind: d.Kind, TmdbID: d.ID}); err != nil {
		return fmt.Errorf("delete watch providers: %w", err)
	}
	for _, p := range d.WatchProviders {
		if err := q.InsertTmdbWatchProvider(ctx, sqlc.InsertTmdbWatchProviderParams{
			TmdbKind: d.Kind, TmdbID: d.ID, Country: p.Country, Monetization: p.Monetization,
			ProviderID: int64(p.ProviderID), ProviderName: p.ProviderName, LogoPath: nullIfEmpty(p.LogoPath),
			DisplayPriority: sql.NullInt64{Int64: int64(p.DisplayPriority), Valid: true}, Link: nullIfEmpty(p.Link),
			Url: nullIfEmpty(p.URL),
		}); err != nil {
			return fmt.Errorf("insert watch provider: %w", err)
		}
	}
	if prevCheck != nil {
		if err := recordOfferChanges(ctx, q, TmdbRef{Kind: d.Kind, ID: d.ID}, prevOffers, d.WatchProviders, *prevCheck); err != nil {
			return err
		}
	}
	if offersChecked {
		if err := q.MarkTmdbOffersFetched(ctx, sqlc.MarkTmdbOffersFetchedParams{TmdbKind: d.Kind, TmdbID: d.ID}); err != nil {
			return fmt.Errorf("mark offers fetched: %w", err)
		}
	}
	return tx.Commit()
}

// ID sources (tmdb_titles.*_source), strongest first: an ID is only
// replaced by one from the same or a stronger source.
const (
	IDSourceManual   = "manual"
	IDSourceTMDB     = "tmdb"
	IDSourceWikidata = "wikidata"
	IDSourceMatch    = "match"
	// IDSourceNetflix: the Netflix ID of a Netflix title mapped to the TMDB
	// title (Tudum's Top 10 search), copied by SyncNetflixIDs. Weakest.
	IDSourceNetflix = "netflix"
)

// TmdbIDs are external IDs of a TMDB title ("" = not given).
type TmdbIDs struct {
	IMDbID       string
	WikidataID   string
	RTID         string // m/<slug> | tv/<slug>
	MetacriticID string
	LetterboxdID string
	NetflixID    string
	JustWatchID  string
}

func (ids TmdbIDs) empty() bool { return ids == TmdbIDs{} }

func saveTmdbIDs(ctx context.Context, q *sqlc.Queries, ref TmdbRef, ids TmdbIDs, source string) error {
	if ids.empty() || ref.ID == "" {
		return nil
	}
	if err := q.UpsertTmdbTitleIDs(ctx, sqlc.UpsertTmdbTitleIDsParams{
		TmdbKind: ref.Kind, TmdbID: ref.ID, Source: source,
		ImdbID: nullIfEmpty(ids.IMDbID), WikidataID: nullIfEmpty(ids.WikidataID), RtID: nullIfEmpty(ids.RTID),
		MetacriticID: nullIfEmpty(ids.MetacriticID), LetterboxdID: nullIfEmpty(ids.LetterboxdID),
		NetflixID: nullIfEmpty(ids.NetflixID), JustwatchID: nullIfEmpty(ids.JustWatchID),
	}); err != nil {
		return fmt.Errorf("save %s ids of %s: %w", source, ref, err)
	}
	return nil
}

// SaveIDs stores a TMDB title's IDs from one source (creating its row if
// needed). An ID is only replaced by one from the same or a stronger source:
// manual > tmdb > wikidata > match.
func (r *MetadataRepository) SaveIDs(ctx context.Context, ref TmdbRef, ids TmdbIDs, source string) error {
	return saveTmdbIDs(ctx, r.q, ref, ids, source)
}

// ClearIDs clears a TMDB title's IMDb, Wikidata and / or Rotten Tomatoes ID
// (cleared by hand): TMDB, Wikidata and matching fill them again.
func (r *MetadataRepository) ClearIDs(ctx context.Context, ref TmdbRef, imdb, wikidata, rt bool) error {
	if !imdb && !wikidata && !rt {
		return nil
	}
	if err := r.q.ClearTmdbTitleIDs(ctx, sqlc.ClearTmdbTitleIDsParams{
		Imdb: boolInt(imdb), Wikidata: boolInt(wikidata), Rt: boolInt(rt), TmdbKind: ref.Kind, TmdbID: ref.ID,
	}); err != nil {
		return fmt.Errorf("clear ids of %s: %w", ref, err)
	}
	return nil
}

// SaveWikidata stores IDs found on Wikidata and records the lookup (also
// when nothing was found).
func (r *MetadataRepository) SaveWikidata(ctx context.Context, ref TmdbRef, ids client.WikidataIDs) error {
	if err := saveTmdbIDs(ctx, r.q, ref, TmdbIDs{IMDbID: ids.IMDbID, WikidataID: ids.WikidataID, RTID: ids.RottenTomato,
		MetacriticID: ids.Metacritic, LetterboxdID: ids.Letterboxd, NetflixID: ids.NetflixID}, IDSourceWikidata); err != nil {
		return err
	}
	if err := r.q.MarkTmdbTitleWikidataFetched(ctx, sqlc.MarkTmdbTitleWikidataFetchedParams{TmdbKind: ref.Kind, TmdbID: ref.ID}); err != nil {
		return fmt.Errorf("mark wikidata lookup of %s: %w", ref, err)
	}
	return nil
}

// MoviesDueForDistributors lists TMDB movie IDs (with details) whose
// Wikidata distributors were not looked up within window ('-30 days').
func (r *MetadataRepository) MoviesDueForDistributors(ctx context.Context, window string, limit int64) ([]string, error) {
	ids, err := r.q.ListTmdbMoviesDueForDistributors(ctx, sqlc.ListTmdbMoviesDueForDistributorsParams{Window: window, Limit: limit})
	if err != nil {
		return nil, fmt.Errorf("list movies due for distributors: %w", err)
	}
	return ids, nil
}

// SaveDistributors stores a movie's Wikidata distributors (none = looked
// up, nothing found).
func (r *MetadataRepository) SaveDistributors(ctx context.Context, tmdbMovieID string, distributors []string) error {
	if err := r.q.SaveTmdbDistributors(ctx, sqlc.SaveTmdbDistributorsParams{TmdbID: tmdbMovieID, Distributors: jsonList(distributors)}); err != nil {
		return fmt.Errorf("save distributors of movie:%s: %w", tmdbMovieID, err)
	}
	return nil
}

// EnwikiDue is a TMDB title whose Wikipedia article is to be looked up.
type EnwikiDue struct {
	Ref        TmdbRef
	WikidataID string
}

// TitlesDueForEnwiki lists TMDB titles with a Wikidata ID whose English
// Wikipedia article was not looked up within window ('-30 days').
func (r *MetadataRepository) TitlesDueForEnwiki(ctx context.Context, window string, limit int64) ([]EnwikiDue, error) {
	rows, err := r.q.ListTmdbTitlesDueForEnwiki(ctx, sqlc.ListTmdbTitlesDueForEnwikiParams{Window: window, Limit: limit})
	if err != nil {
		return nil, fmt.Errorf("list titles due for wikipedia: %w", err)
	}
	out := make([]EnwikiDue, 0, len(rows))
	for _, row := range rows {
		out = append(out, EnwikiDue{Ref: TmdbRef{Kind: row.TmdbKind, ID: row.TmdbID}, WikidataID: row.WikidataID})
	}
	return out, nil
}

// SaveEnwiki stores a title's English Wikipedia article ("" = none).
func (r *MetadataRepository) SaveEnwiki(ctx context.Context, ref TmdbRef, title string) error {
	if err := r.q.SaveTmdbEnwiki(ctx, sqlc.SaveTmdbEnwikiParams{TmdbKind: ref.Kind, TmdbID: ref.ID, EnwikiTitle: nullIfEmpty(title)}); err != nil {
		return fmt.Errorf("save wikipedia article of %s: %w", ref, err)
	}
	return nil
}

// RTDue is a TMDB title to look up on Rotten Tomatoes, with names to search by.
type RTDue struct {
	Ref         TmdbRef
	Title       string // TMDB's
	Year        int    // TMDB release year (0 = unknown)
	Attempts    int64
	Slug        string // a FlixPatrol title mapped to it
	Name        string // its chart name
	MatchedName string // the name it was matched by, if any
	MatchedYear int
}

// RefsDueForRT lists TMDB titles FlixPatrol titles are mapped to without a
// Rotten Tomatoes slug whose backoff has expired (only = one ref, or any).
func (r *MetadataRepository) RefsDueForRT(ctx context.Context, only *TmdbRef, limit int64) ([]RTDue, error) {
	onlyRef := ""
	if only != nil {
		onlyRef = only.String()
	}
	rows, err := r.q.ListTmdbRefsDueForRT(ctx, sqlc.ListTmdbRefsDueForRTParams{OnlyRef: onlyRef, Limit: limit})
	if err != nil {
		return nil, fmt.Errorf("list tmdb refs due for rt: %w", err)
	}
	out := make([]RTDue, 0, len(rows))
	for _, row := range rows {
		d := RTDue{Ref: TmdbRef{Kind: row.TmdbKind, ID: row.TmdbID}, Title: row.Title, Attempts: row.RtAttempts,
			Slug: row.Slug, Name: row.Name, MatchedName: row.MatchedName.String, MatchedYear: int(row.MatchedYear.Int64)}
		if len(row.ReleaseDate) >= 4 {
			_, _ = fmt.Sscanf(row.ReleaseDate[:4], "%d", &d.Year)
		}
		out = append(out, d)
	}
	return out, nil
}

// RecordRTAttempt records one Rotten Tomatoes search for a TMDB title: the
// slug found (if any) is stored as a match, and the next search waits
// retryAfter (a SQLite datetime modifier).
func (r *MetadataRepository) RecordRTAttempt(ctx context.Context, ref TmdbRef, slug, retryAfter string) error {
	if err := saveTmdbIDs(ctx, r.q, ref, TmdbIDs{RTID: slug}, IDSourceMatch); err != nil {
		return err
	}
	if err := r.q.RecordTmdbRTAttempt(ctx, sqlc.RecordTmdbRTAttemptParams{RetryAfter: retryAfter, TmdbKind: ref.Kind, TmdbID: ref.ID}); err != nil {
		return fmt.Errorf("record rt attempt of %s: %w", ref, err)
	}
	return nil
}

// RefsByNetflixID returns the TMDB titles with this Netflix title ID.
// copied also counts IDs copied from a Netflix title mapped to them (source
// netflix); matching leaves them out, as they only repeat that mapping.
func (r *MetadataRepository) RefsByNetflixID(ctx context.Context, netflixID string, copied bool) ([]TmdbRef, error) {
	rows, err := r.q.FindTmdbRefsByNetflixID(ctx, sqlc.FindTmdbRefsByNetflixIDParams{NetflixID: sql.NullString{String: netflixID, Valid: true}, AnySource: boolInt(copied)})
	if err != nil {
		return nil, fmt.Errorf("find tmdb refs by netflix id: %w", err)
	}
	out := make([]TmdbRef, 0, len(rows))
	for _, row := range rows {
		out = append(out, TmdbRef{Kind: row.TmdbKind, ID: row.TmdbID})
	}
	return out, nil
}

// SyncNetflixIDs gives TMDB titles without a Netflix ID the one of a
// Netflix title mapped to them (source netflix), and drops IDs copied that
// way whose Netflix title moved away. It returns the TMDB titles changed.
func (r *MetadataRepository) SyncNetflixIDs(ctx context.Context) (int64, error) {
	cleared, err := r.q.ClearStaleTmdbNetflixIDs(ctx)
	if err != nil {
		return 0, fmt.Errorf("clear stale netflix ids: %w", err)
	}
	filled, err := r.q.FillTmdbNetflixIDsFromNetflix(ctx)
	if err != nil {
		return cleared, fmt.Errorf("fill netflix ids: %w", err)
	}
	return cleared + filled, nil
}

// TmdbMetadata is stored TMDB metadata, decoded.
type TmdbMetadata struct {
	Kind                string   `json:"tmdb_kind"`
	ID                  string   `json:"tmdb_id"`
	Title               *string  `json:"title"`
	OriginalTitle       *string  `json:"original_title"`
	OriginalLanguage    *string  `json:"original_language"`
	Overview            *string  `json:"overview"`
	Status              *string  `json:"status"`
	ReleaseDate         *string  `json:"release_date"`
	LastAirDate         *string  `json:"last_air_date,omitempty"`
	Runtime             *int64   `json:"runtime"`
	NumberOfSeasons     *int64   `json:"number_of_seasons,omitempty"`
	NumberOfEpisodes    *int64   `json:"number_of_episodes,omitempty"`
	Genres              []string `json:"genres"`
	OriginCountries     []string `json:"origin_countries"`
	ProductionCompanies []string `json:"production_companies"`
	Networks            []string `json:"networks,omitempty"`
	// Distributors are a movie's distributors on Wikidata (P750).
	Distributors []string `json:"distributors,omitempty"`
	// EnwikiTitle is the title's English Wikipedia article (Wikidata sitelink).
	EnwikiTitle *string `json:"enwiki_title,omitempty"`
	// NetflixPremiere: the title premiered on Netflix as an original on this
	// date, per Netflix's engagement reports.
	NetflixPremiere     *string           `json:"netflix_premiere,omitempty"`
	PosterPath          *string           `json:"poster_path"`
	BackdropPath        *string           `json:"backdrop_path"`
	Popularity          *float64          `json:"popularity"`
	VoteAverage         *float64          `json:"vote_average"`
	VoteCount           *int64            `json:"vote_count"`
	DigitalReleaseDates map[string]string `json:"digital_release_dates,omitempty"`
	// Certifications: country → age certification (TMDB release dates or
	// content ratings); LogoPath: the title's logo image (English, else the
	// original language).
	Certifications   map[string]string `json:"certifications,omitempty"`
	LogoPath         *string           `json:"logo_path,omitempty"`
	Seasons          []TmdbSeason      `json:"seasons,omitempty"` // TV only
	IMDbID           *string           `json:"imdb_id"`
	WikidataID       *string           `json:"wikidata_id"`
	RottenTomatoesID *string           `json:"rotten_tomatoes_id"`
	MetacriticID     *string           `json:"metacritic_id"`
	LetterboxdID     *string           `json:"letterboxd_id"`
	NetflixID        *string           `json:"netflix_id"`   // Wikidata P1874 (netflix.com/title/<id>)
	JustWatchID      *string           `json:"justwatch_id"` // e.g. tm123 / ts123
	DetailsFetchedAt *time.Time        `json:"details_fetched_at"`
	// With language= on the title overview: the name in that language (else
	// English), the language overview and localized_name are in, and the
	// fields still in English within a localized section.
	LocalizedName    *string  `json:"localized_name,omitempty"`
	FactsLanguage    *string  `json:"facts_language,omitempty"`
	FactsFallback    []string `json:"facts_fallback,omitempty"`
	WikidataLookedUp bool     `json:"-"` // looked up on Wikidata at least once
	// IDSources says where each ID came from (imdb, wikidata, rotten_tomatoes,
	// metacritic, letterboxd, netflix, justwatch → manual | tmdb | wikidata | match | netflix).
	IDSources map[string]string `json:"-"`
}

func toTmdbMetadata(t sqlc.TmdbTitle) *TmdbMetadata {
	m := &TmdbMetadata{
		Kind: t.TmdbKind, ID: t.TmdbID,
		Title: nullStringPtr(t.Title), OriginalTitle: nullStringPtr(t.OriginalTitle), OriginalLanguage: nullStringPtr(t.OriginalLanguage),
		Overview: nullStringPtr(t.Overview), Status: nullStringPtr(t.Status), ReleaseDate: nullStringPtr(t.ReleaseDate),
		LastAirDate: nullStringPtr(t.LastAirDate), Runtime: nullInt64Ptr(t.Runtime),
		NumberOfSeasons: nullInt64Ptr(t.NumberOfSeasons), NumberOfEpisodes: nullInt64Ptr(t.NumberOfEpisodes),
		Genres: decodeList(t.Genres), OriginCountries: decodeList(t.OriginCountries),
		ProductionCompanies: decodeList(t.ProductionCompanies), Networks: decodeList(t.Networks),
		Distributors: decodeList(t.Distributors), EnwikiTitle: nullStringPtr(t.EnwikiTitle), NetflixPremiere: nullStringPtr(t.NetflixPremiere),
		PosterPath: nullStringPtr(t.PosterPath), BackdropPath: nullStringPtr(t.BackdropPath),
		Popularity: nullFloatPtr(t.Popularity), VoteAverage: nullFloatPtr(t.VoteAverage), VoteCount: nullInt64Ptr(t.VoteCount),
		IMDbID: nullStringPtr(t.ImdbID), WikidataID: nullStringPtr(t.WikidataID), RottenTomatoesID: nullStringPtr(t.RtID),
		MetacriticID: nullStringPtr(t.MetacriticID), LetterboxdID: nullStringPtr(t.LetterboxdID),
		NetflixID: nullStringPtr(t.NetflixID), JustWatchID: nullStringPtr(t.JustwatchID),
		WikidataLookedUp: t.WikidataFetchedAt.Valid,
		IDSources:        map[string]string{},
	}
	for name, src := range map[string]sql.NullString{
		"imdb": t.ImdbSource, "wikidata": t.WikidataSource, "rotten_tomatoes": t.RtSource, "metacritic": t.MetacriticSource,
		"letterboxd": t.LetterboxdSource, "netflix": t.NetflixSource, "justwatch": t.JustwatchSource,
	} {
		if src.Valid {
			m.IDSources[name] = src.String
		}
	}
	if t.DigitalReleaseDates.Valid {
		_ = json.Unmarshal([]byte(t.DigitalReleaseDates.String), &m.DigitalReleaseDates)
	}
	if t.Certifications.Valid {
		_ = json.Unmarshal([]byte(t.Certifications.String), &m.Certifications)
	}
	m.LogoPath = nullStringPtr(t.LogoPath)
	m.Seasons = DecodeTmdbSeasons(t.Seasons)
	if t.DetailsFetchedAt.Valid {
		v := t.DetailsFetchedAt.Time.UTC()
		m.DetailsFetchedAt = &v
	}
	return m
}

// Get returns a title's stored metadata, or nil if there is none.
func (r *MetadataRepository) Get(ctx context.Context, ref TmdbRef) (*TmdbMetadata, error) {
	t, err := r.q.GetTmdbTitle(ctx, sqlc.GetTmdbTitleParams{TmdbKind: ref.Kind, TmdbID: ref.ID})
	if IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get tmdb title: %w", err)
	}
	return toTmdbMetadata(t), nil
}

// GetMany returns stored metadata keyed by ref.String().
func (r *MetadataRepository) GetMany(ctx context.Context, refs []TmdbRef) (map[string]*TmdbMetadata, error) {
	out := map[string]*TmdbMetadata{}
	if len(refs) == 0 {
		return out, nil
	}
	want := make(map[string]bool, len(refs))
	ids := make([]string, 0, len(refs))
	for _, ref := range refs {
		want[ref.String()] = true
		ids = append(ids, ref.ID)
	}
	rows, err := r.q.ListTmdbTitlesByIDs(ctx, ids)
	if err != nil {
		return nil, fmt.Errorf("list tmdb titles: %w", err)
	}
	for _, row := range rows {
		m := toTmdbMetadata(row)
		if key := (TmdbRef{Kind: m.Kind, ID: m.ID}).String(); want[key] {
			out[key] = m
		}
	}
	return out, nil
}

// WatchProvider is one way to watch a title in a country.
type WatchProvider struct {
	Country         string    `json:"country"`
	Monetization    string    `json:"monetization"`
	ProviderID      int64     `json:"provider_id"`
	ProviderName    string    `json:"provider_name"`
	LogoPath        *string   `json:"logo_path"`
	DisplayPriority *int64    `json:"display_priority"`
	Link            *string   `json:"link"` // TMDB's watch page for the country
	URL             *string   `json:"url"`  // the service's page for the title (JustWatch)
	FetchedAt       time.Time `json:"fetched_at"`
	// ChartProvider: the FlixPatrol chart provider this TMDB provider
	// belongs to (set by the service; omitted for other services).
	ChartProvider string `json:"chart_provider,omitempty"`
}

// WatchProviders lists where a title can be watched (country "" = all).
func (r *MetadataRepository) WatchProviders(ctx context.Context, ref TmdbRef, country string) ([]WatchProvider, error) {
	rows, err := r.q.ListTmdbWatchProviders(ctx, sqlc.ListTmdbWatchProvidersParams{TmdbKind: ref.Kind, TmdbID: ref.ID, Country: strings.ToUpper(country)})
	if err != nil {
		return nil, fmt.Errorf("list watch providers: %w", err)
	}
	out := make([]WatchProvider, 0, len(rows))
	for _, row := range rows {
		out = append(out, WatchProvider{
			Country: row.Country, Monetization: row.Monetization, ProviderID: row.ProviderID, ProviderName: row.ProviderName,
			LogoPath: nullStringPtr(row.LogoPath), DisplayPriority: nullInt64Ptr(row.DisplayPriority), Link: nullStringPtr(row.Link),
			URL: nullStringPtr(row.Url), FetchedAt: row.FetchedAt.UTC(),
		})
	}
	return out, nil
}

// RefsDueForDetails lists matched TMDB titles whose details are missing or
// stale: older than recentWindow for titles charting in the last 30 days,
// else older than staleWindow (SQLite modifiers such as "-3 days").
func (r *MetadataRepository) RefsDueForDetails(ctx context.Context, recentWindow, staleWindow string, limit int64) ([]TmdbRef, error) {
	rows, err := r.q.ListTmdbRefsDueForDetails(ctx, sqlc.ListTmdbRefsDueForDetailsParams{RecentWindow: recentWindow, StaleWindow: staleWindow, Limit: limit})
	if err != nil {
		return nil, fmt.Errorf("list tmdb refs due for details: %w", err)
	}
	out := make([]TmdbRef, 0, len(rows))
	for _, row := range rows {
		if row.TmdbID.Valid && row.TmdbID.String != "" {
			out = append(out, TmdbRef{Kind: row.TmdbKind, ID: row.TmdbID.String})
		}
	}
	return out, nil
}

// RefsDueForWikidata lists matched TMDB titles not looked up on Wikidata
// within window (a SQLite modifier such as "-30 days").
func (r *MetadataRepository) RefsDueForWikidata(ctx context.Context, window string, limit int64) ([]TmdbRef, error) {
	rows, err := r.q.ListTmdbRefsDueForWikidata(ctx, sqlc.ListTmdbRefsDueForWikidataParams{Window: window, Limit: limit})
	if err != nil {
		return nil, fmt.Errorf("list tmdb refs due for wikidata: %w", err)
	}
	out := make([]TmdbRef, 0, len(rows))
	for _, row := range rows {
		if row.TmdbID.Valid && row.TmdbID.String != "" {
			out = append(out, TmdbRef{Kind: row.TmdbKind, ID: row.TmdbID.String})
		}
	}
	return out, nil
}

// MetadataCounts summarises stored metadata.
type MetadataCounts struct {
	Titles       int64 `json:"titles"`
	WithDetails  int64 `json:"with_details"`
	WithWikidata int64 `json:"with_wikidata"`
}

func (r *MetadataRepository) Counts(ctx context.Context) (MetadataCounts, error) {
	row, err := r.q.CountTmdbTitles(ctx)
	if err != nil {
		return MetadataCounts{}, fmt.Errorf("count tmdb titles: %w", err)
	}
	return MetadataCounts{Titles: row.Titles, WithDetails: row.WithDetails, WithWikidata: row.WithWikidata}, nil
}

func jsonList(v []string) sql.NullString {
	if len(v) == 0 {
		return sql.NullString{}
	}
	return jsonString(v)
}

func jsonString(v any) sql.NullString {
	b, err := json.Marshal(v)
	if err != nil {
		return sql.NullString{}
	}
	return sql.NullString{String: string(b), Valid: true}
}

// TmdbSeason is one season of a TV show as stored from TMDB.
type TmdbSeason = client.TMDBSeason

// DecodeTmdbSeasons decodes tmdb_titles.seasons (nil when not fetched).
func DecodeTmdbSeasons(s sql.NullString) []TmdbSeason {
	if !s.Valid {
		return nil
	}
	out := []TmdbSeason{}
	_ = json.Unmarshal([]byte(s.String), &out)
	return out
}

func decodeList(s sql.NullString) []string {
	out := []string{}
	if s.Valid {
		_ = json.Unmarshal([]byte(s.String), &out)
	}
	return out
}

func nullIfZero(v int) sql.NullInt64 { return sql.NullInt64{Int64: int64(v), Valid: v != 0} }

func nullFloatPtr(v sql.NullFloat64) *float64 {
	if !v.Valid {
		return nil
	}
	return &v.Float64
}

// ProviderLogos maps TMDB watch provider IDs to a stored logo path.
func (r *MetadataRepository) ProviderLogos(ctx context.Context) (map[int64]string, error) {
	rows, err := r.q.ListProviderLogos(ctx)
	if err != nil {
		return nil, fmt.Errorf("list provider logos: %w", err)
	}
	out := make(map[int64]string, len(rows))
	for _, row := range rows {
		out[row.ProviderID] = row.LogoPath
	}
	return out, nil
}
