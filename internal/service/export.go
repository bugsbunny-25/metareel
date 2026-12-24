package service

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"io"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/bugsbunny-25/metareel/internal/repository"
)

// Personal export formats (GET /api/v1/me/export?format=…).
const (
	ExportJSON       = "json"       // one JSON document
	ExportCSV        = "csv"        // a zip of CSV files, one per section
	ExportLetterboxd = "letterboxd" // a zip of CSVs in Letterboxd's import format
)

// letterboxdMaxBytes keeps each Letterboxd file under its importer's 1 MB
// limit; longer diaries are split into parts, each with the header.
const letterboxdMaxBytes = 950_000

// PersonalExport is everything one user entered: watches (the diary), their
// state per title (watchlist, status, rating, favourite), tags, lists, cinema
// subscriptions and discs. Ratings are half-stars, 1..10 (5 stars); amounts
// are in minor units of their currency (cents).
type PersonalExport struct {
	Format        string                          `json:"format"` // "metareel-export"
	Version       int                             `json:"version"`
	ExportedAt    time.Time                       `json:"exported_at"`
	Username      string                          `json:"username"`
	Preferences   json.RawMessage                 `json:"preferences"`
	Watches       []repository.ExportWatch        `json:"watches"`
	Titles        []repository.ExportTitle        `json:"titles"`
	Tags          []repository.ExportTag          `json:"tags"`
	Lists         []repository.ExportList         `json:"lists"`
	Subscriptions []repository.ExportSubscription `json:"subscriptions"`
	Discs         []repository.ExportDisc         `json:"discs"`
}

// ExportService builds a user's personal export.
type ExportService struct {
	repo *repository.ExportRepository
	now  func() time.Time
}

func NewExportService(repo *repository.ExportRepository) *ExportService {
	return &ExportService{repo: repo, now: time.Now}
}

// ValidExportFormat checks the format query parameter ("" is JSON).
func ValidExportFormat(f string) (string, error) {
	switch f {
	case "", ExportJSON:
		return ExportJSON, nil
	case ExportCSV, ExportLetterboxd:
		return f, nil
	}
	return "", &ValidationError{Message: fmt.Sprintf("format must be json, csv or letterboxd, not %q", f)}
}

// Collect reads the user's data, in one read-only transaction so the
// sections agree. Only rows of userID are read.
func (s *ExportService) Collect(ctx context.Context, userID int64, username string) (*PersonalExport, error) {
	e := &PersonalExport{Format: "metareel-export", Version: 1, ExportedAt: s.now().UTC().Truncate(time.Second), Username: username}
	err := s.repo.Snapshot(ctx, func(r *repository.ExportRepository) error {
		var err error
		if e.Preferences, err = r.Preferences(ctx, userID); err != nil {
			return err
		}
		if e.Watches, err = r.Watches(ctx, userID); err != nil {
			return err
		}
		if e.Titles, err = r.Titles(ctx, userID); err != nil {
			return err
		}
		if e.Tags, err = r.Tags(ctx, userID); err != nil {
			return err
		}
		if e.Lists, err = r.Lists(ctx, userID); err != nil {
			return err
		}
		if e.Subscriptions, err = r.Subscriptions(ctx, userID); err != nil {
			return err
		}
		e.Discs, err = r.Discs(ctx, userID)
		return err
	})
	if err != nil {
		return nil, err
	}
	return e, nil
}

var unsafeFileChars = regexp.MustCompile(`[^A-Za-z0-9_-]+`)

// ExportFilename is the download's name, e.g. metareel-alice-2026-12-10.zip.
func ExportFilename(e *PersonalExport, format string) string {
	user := strings.Trim(unsafeFileChars.ReplaceAllString(e.Username, "-"), "-")
	if user == "" {
		user = "export"
	}
	base := fmt.Sprintf("metareel-%s-%s", user, e.ExportedAt.Format("2006-01-02"))
	switch format {
	case ExportCSV:
		return base + "-csv.zip"
	case ExportLetterboxd:
		return base + "-letterboxd.zip"
	}
	return base + ".json"
}

// ExportContentType is the download's media type.
func ExportContentType(format string) string {
	if format == ExportJSON {
		return "application/json"
	}
	return "application/zip"
}

// Write writes the export in format to w.
func (e *PersonalExport) Write(w io.Writer, format string) error {
	switch format {
	case ExportCSV:
		return e.writeCSVZip(w)
	case ExportLetterboxd:
		return e.writeLetterboxdZip(w)
	}
	enc := json.NewEncoder(w)
	enc.SetIndent("", "  ")
	return enc.Encode(e)
}

// --- CSV

func optS(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

func optI(p *int64) string {
	if p == nil {
		return ""
	}
	return strconv.FormatInt(*p, 10)
}

func optF(p *float64) string {
	if p == nil {
		return ""
	}
	return strconv.FormatFloat(*p, 'f', -1, 64)
}

func yesNo(b bool) string {
	if b {
		return "true"
	}
	return "false"
}

func year(y int64) string {
	if y == 0 {
		return ""
	}
	return strconv.FormatInt(y, 10)
}

func rawJSON(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

const csvReadme = `metareel export (CSV)

watches.csv        every watch (your diary), oldest first. One row per watch;
                   episodes carry season_number / episode_number.
titles.csv         your state per title: status (watchlist, watching,
                   completed, dropped, on_hold, not_interested), title rating,
                   favourite, watchlist position and note.
watchlist.csv      the titles on your watchlist, in your order.
tags.csv           your tags and how many watches carry each.
lists.csv          the lists you made, one row per title in the list's order;
                   an empty list has one row without a title.
subscriptions.csv  cinema plans; periods and prices are JSON lists.
discs.csv          the discs you own, with the release each is a copy of;
                   titles is a JSON list of the TMDB titles on it, discs and
                   special_features the release's own JSON lists, parts how
                   many releases a box set holds.
disc_parts.csv     the releases inside your box sets, in order, linked to
                   discs.csv by box_release_id.
preferences.json   your settings (country, services, currency...).

Ratings are half-stars from 1 to 10 (5 stars: 7 = 3.5 stars). Amounts
(*_minor) are in the minor unit of their currency (cents: 1250 USD = 12.50).
Times (*_at) are UTC; watched_on is the local day of the watch.
Text that starts with = + - @ (after any spaces), a tab or a line break is
written with a leading ' so spreadsheets show it as text instead of running
it as a formula. Plain numbers are left as they are.
`

func (e *PersonalExport) writeCSVZip(w io.Writer) error {
	zw := zip.NewWriter(w)
	files := []struct {
		name string
		head []string
		rows [][]string
	}{
		{"watches.csv", []string{"id", "subject_kind", "tmdb_kind", "tmdb_id", "imdb_id", "title", "year", "season_number", "episode_number",
			"watched_on", "ended_at", "started_at", "tz", "utc_offset_minutes", "time_precision", "rating", "liked", "rewatch", "watch_number",
			"tags", "notes", "venue_kind", "venue", "venue_city", "screen", "screen_number", "seat", "screening_type", "event_name", "with_qa", "formats",
			"subscription", "tickets_count", "price_minor", "fees_minor", "concessions_minor", "face_value_minor", "currency",
			"booking_source", "provider", "monetization", "media", "edition", "device", "dimension", "resolution", "hdr",
			"audio_format", "frame_rate", "audio_language", "subtitle_language", "aspect_ratio", "aspect_ratio_changes",
			"screen_aspect_ratio", "screen_width", "screen_height", "screen_dim_unit", "source", "created_at", "updated_at"}, nil},
		{"titles.csv", []string{"tmdb_kind", "tmdb_id", "imdb_id", "title", "year", "status", "rating", "favorite",
			"watchlist_position", "watchlist_note", "watch_count", "episodes_watched", "first_watched_at", "last_watched_at",
			"created_at", "updated_at"}, nil},
		{"watchlist.csv", []string{"position", "tmdb_kind", "tmdb_id", "imdb_id", "title", "year", "note", "added_at"}, nil},
		{"tags.csv", []string{"name", "watches", "created_at"}, nil},
		{"subscriptions.csv", []string{"plan", "chain", "price_minor", "currency", "period", "started_on", "ended_on", "note",
			"periods", "prices", "created_at"}, nil},
		{"discs.csv", []string{"release_id", "release_title", "edition", "media_format", "packaging", "slipcover", "barcode", "region",
			"country", "studio", "label", "release_date", "titles", "discs", "special_features", "release_notes", "parts",
			"purchased_on", "price_minor", "currency", "retailer", "condition", "notes", "added_at"}, nil},
		{"disc_parts.csv", []string{"box_release_id", "position", "release_id", "title", "edition", "media_format", "packaging",
			"slipcover", "barcode", "region", "country", "studio", "label", "release_date", "titles", "discs",
			"special_features", "notes"}, nil},
		{"lists.csv", []string{"list_id", "list", "list_note", "numbered", "position", "tmdb_kind", "tmdb_id", "imdb_id", "title", "year",
			"added_at", "list_created_at", "list_updated_at"}, nil},
	}
	for _, x := range e.Watches {
		files[0].rows = append(files[0].rows, []string{strconv.FormatInt(x.ID, 10), x.SubjectKind, x.TmdbKind, x.TmdbID, x.ImdbID, x.Title,
			year(x.Year), optI(x.SeasonNumber), optI(x.EpisodeNumber), x.WatchedOn, x.EndedAt, optS(x.StartedAt), optS(x.TZ),
			optI(x.UTCOffsetMinutes), x.TimePrecision, optI(x.Rating), yesNo(x.Liked), yesNo(x.Rewatch), strconv.FormatInt(x.WatchNumber, 10),
			strings.Join(x.Tags, ", "), optS(x.Notes), optS(x.VenueKind), optS(x.Venue), optS(x.VenueCity), x.Screen, optI(x.ScreenNumber), optS(x.Seat),
			optS(x.ScreeningType), optS(x.EventName), yesNo(x.WithQA), strings.Join(x.Formats, ", "), x.Subscription,
			optI(x.TicketsCount), optI(x.PriceMinor), optI(x.FeesMinor), optI(x.ConcessionsMinor), optI(x.FaceValueMinor),
			optS(x.Currency), optS(x.BookingSource), optS(x.Provider), optS(x.Monetization), optS(x.Media), optS(x.Edition),
			optS(x.Device), optS(x.Dimension), optS(x.Resolution), optS(x.HDR), optS(x.AudioFormat), optF(x.FrameRate),
			optS(x.AudioLanguage), optS(x.SubtitleLanguage), optS(x.AspectRatio), yesNo(x.AspectRatioChanges),
			optF(x.ScreenAspectRatio), optF(x.ScreenWidth), optF(x.ScreenHeight), optS(x.ScreenDimUnit), x.Source,
			x.CreatedAt, x.UpdatedAt})
	}
	for _, t := range e.Titles {
		files[1].rows = append(files[1].rows, []string{t.TmdbKind, t.TmdbID, t.ImdbID, t.Title, year(t.Year), t.Status,
			optI(t.Rating), yesNo(t.Favorite), optI(t.WatchlistPosition), optS(t.WatchlistNote),
			strconv.FormatInt(t.WatchCount, 10), strconv.FormatInt(t.EpisodesWatched, 10), optS(t.FirstWatchedAt),
			optS(t.LastWatchedAt), t.CreatedAt, t.UpdatedAt})
	}
	for _, t := range e.watchlist() {
		files[2].rows = append(files[2].rows, []string{optI(t.WatchlistPosition), t.TmdbKind, t.TmdbID, t.ImdbID, t.Title,
			year(t.Year), optS(t.WatchlistNote), t.CreatedAt})
	}
	for _, t := range e.Tags {
		files[3].rows = append(files[3].rows, []string{t.Name, strconv.FormatInt(t.Watches, 10), t.CreatedAt})
	}
	for _, s := range e.Subscriptions {
		files[4].rows = append(files[4].rows, []string{s.Plan, optS(s.Chain), strconv.FormatInt(s.PriceMinor, 10), s.Currency,
			s.Period, s.StartedOn, optS(s.EndedOn), optS(s.Note), rawJSON(s.Periods), rawJSON(s.Prices), s.CreatedAt})
	}
	seenBox := map[int64]bool{} // two copies of one box set list its parts once
	for _, d := range e.Discs {
		files[5].rows = append(files[5].rows, []string{strconv.FormatInt(d.ReleaseID, 10), d.ReleaseTitle, d.Edition, d.MediaFormat,
			d.Packaging, yesNo(d.Slipcover), optS(d.Barcode), d.Region, optS(d.Country), d.Studio, optS(d.Label), optS(d.ReleaseDate),
			rawJSON(d.Titles), string(d.Discs), string(d.SpecialFeatures), optS(d.ReleaseNotes), strconv.Itoa(len(d.Parts)),
			optS(d.PurchasedOn), optI(d.PriceMinor), optS(d.Currency), d.Retailer, d.Condition, optS(d.Notes), d.CreatedAt})
		if seenBox[d.ReleaseID] {
			continue
		}
		seenBox[d.ReleaseID] = true
		for _, p := range d.Parts {
			files[6].rows = append(files[6].rows, []string{strconv.FormatInt(d.ReleaseID, 10), strconv.FormatInt(p.Position, 10),
				strconv.FormatInt(p.ReleaseID, 10), p.Title, p.Edition, p.MediaFormat, p.Packaging, yesNo(p.Slipcover), optS(p.Barcode),
				p.Region, optS(p.Country), p.Studio, optS(p.Label), optS(p.ReleaseDate), rawJSON(p.Titles), string(p.Discs),
				string(p.SpecialFeatures), optS(p.Notes)})
		}
	}
	for _, l := range e.Lists {
		row := func(t repository.ExportListTitle, position string) []string {
			return []string{strconv.FormatInt(l.ID, 10), l.Name, optS(l.Note), yesNo(l.Numbered), position, t.TmdbKind, t.TmdbID, t.ImdbID,
				t.Title, year(t.Year), t.AddedAt, l.CreatedAt, l.UpdatedAt}
		}
		if len(l.Titles) == 0 {
			files[7].rows = append(files[7].rows, row(repository.ExportListTitle{}, ""))
		}
		for _, t := range l.Titles {
			files[7].rows = append(files[7].rows, row(t, strconv.FormatInt(t.Position, 10)))
		}
	}
	if err := addZipFile(zw, "README.txt", e.ExportedAt, []byte(csvReadme)); err != nil {
		return err
	}
	prefs := e.Preferences
	if len(prefs) == 0 {
		prefs = json.RawMessage(`{}`)
	}
	var pretty bytes.Buffer
	if err := json.Indent(&pretty, prefs, "", "  "); err != nil {
		pretty.Reset()
		pretty.WriteString("{}")
	}
	pretty.WriteByte('\n')
	if err := addZipFile(zw, "preferences.json", e.ExportedAt, pretty.Bytes()); err != nil {
		return err
	}
	for _, f := range files {
		var buf bytes.Buffer
		cw := csv.NewWriter(&buf)
		_ = cw.Write(f.head)
		for _, row := range f.rows {
			for i, cell := range row {
				row[i] = csvSafe(cell)
			}
		}
		_ = cw.WriteAll(f.rows)
		if err := cw.Error(); err != nil {
			return err
		}
		if err := addZipFile(zw, f.name, e.ExportedAt, buf.Bytes()); err != nil {
			return err
		}
	}
	return zw.Close()
}

// csvSafe keeps a spreadsheet from running a cell as a formula (CSV
// injection): text starting with a tab, CR or LF, or with =, +, -, @ once
// leading spaces, a BOM and control characters are skipped, gets a leading
// apostrophe, which spreadsheets show as plain text. Disc releases are shared
// rows any user can edit, so one user could otherwise plant =HYPERLINK(...)
// in another's export. Plain decimal numbers (prices, ids, a negative amount)
// are left as they are; "+Inf" or "-NaN" are not numbers here. Only the CSV
// zip: Letterboxd's importer reads its files as data, and a quote there would
// change titles.
func csvSafe(cell string) string {
	if cell == "" {
		return cell
	}
	if strings.ContainsRune("\t\r\n", rune(cell[0])) {
		return "'" + cell
	}
	lead := strings.TrimLeftFunc(cell, func(r rune) bool {
		return r == ' ' || r == '\ufeff' || unicode.IsControl(r)
	})
	if lead == "" || !strings.ContainsRune("=+-@", rune(lead[0])) || plainNumber.MatchString(cell) {
		return cell
	}
	return "'" + cell
}

// plainNumber is a decimal number as the export writes one.
var plainNumber = regexp.MustCompile(`^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)$`)

// watchlist is the titles on the watchlist, in the user's order.
func (e *PersonalExport) watchlist() []repository.ExportTitle {
	var out []repository.ExportTitle
	for _, t := range e.Titles {
		if t.Status == "watchlist" {
			out = append(out, t)
		}
	}
	// Titles are ordered by status, then position (NULLs first in SQLite);
	// put unpositioned ones last.
	var placed, rest []repository.ExportTitle
	for _, t := range out {
		if t.WatchlistPosition != nil {
			placed = append(placed, t)
		} else {
			rest = append(rest, t)
		}
	}
	return append(placed, rest...)
}

func addZipFile(zw *zip.Writer, name string, mod time.Time, data []byte) error {
	f, err := zw.CreateHeader(&zip.FileHeader{Name: name, Method: zip.Deflate, Modified: mod})
	if err != nil {
		return err
	}
	_, err = f.Write(data)
	return err
}

// --- Letterboxd

// letterboxdLine is one CSV record (RFC 4180: quotes doubled, a field
// quoted only when it needs it). Line breaks in a title or tag become spaces:
// one watch is one line for the importer.
func letterboxdLine(fields ...string) string {
	clean := make([]string, len(fields))
	for i, f := range fields {
		clean[i] = strings.NewReplacer("\r\n", " ", "\r", " ", "\n", " ").Replace(f)
	}
	var b strings.Builder
	w := csv.NewWriter(&b)
	_ = w.Write(clean)
	w.Flush()
	return b.String()
}

// letterboxdRating turns half-stars (1..10) into Letterboxd's 0.5..5.
func letterboxdRating(r *int64) string {
	if r == nil || *r < 1 || *r > 10 {
		return ""
	}
	return strconv.FormatFloat(float64(*r)/2, 'f', -1, 64)
}

// letterboxdParts splits rows into files of at most letterboxdMaxBytes, each
// starting with head.
func letterboxdParts(head string, rows []string) [][]byte {
	var parts [][]byte
	cur := bytes.NewBufferString(head)
	for _, r := range rows {
		if cur.Len() > len(head) && cur.Len()+len(r) > letterboxdMaxBytes {
			parts = append(parts, cur.Bytes())
			cur = bytes.NewBufferString(head)
		}
		cur.WriteString(r)
	}
	return append(parts, cur.Bytes())
}

// addLetterboxdFiles writes base.csv, or base-1.csv, base-2.csv… when the
// rows need more than one file.
func addLetterboxdFiles(zw *zip.Writer, base string, mod time.Time, head string, rows []string) error {
	parts := letterboxdParts(head, rows)
	for i, p := range parts {
		name := base + ".csv"
		if len(parts) > 1 {
			name = fmt.Sprintf("%s-%d.csv", base, i+1)
		}
		if err := addZipFile(zw, name, mod, p); err != nil {
			return err
		}
	}
	return nil
}

const letterboxdReadme = `metareel export for Letterboxd

Films only: Letterboxd has no TV shows, so shows and episodes are left out.
Notes are left out too (they are private here; a Letterboxd review is not).

letterboxd-diary*.csv     every film watch as a diary entry, with its rating,
                          rewatch flag and tags. Import at
                          https://letterboxd.com/import/ (one file at a time:
                          Letterboxd takes files up to 1 MB, so long lists
                          come in parts, each with the header). Watches you logged with only a month
                          or a year have no date: they import as watched,
                          without a diary entry.
letterboxd-ratings*.csv   films you rated but have no watch of. Import at
                          https://letterboxd.com/import/ as well.
letterboxd-watchlist*.csv your watchlist of films. Import it from your
                          watchlist page on Letterboxd (Import).

Every film carries its TMDB ID (and IMDb ID when known), so Letterboxd matches
it exactly. Check the importer's summary before you confirm: an import can't
be undone there.
`

func (e *PersonalExport) writeLetterboxdZip(w io.Writer) error {
	zw := zip.NewWriter(w)
	if err := addZipFile(zw, "README.txt", e.ExportedAt, []byte(letterboxdReadme)); err != nil {
		return err
	}
	isFilm := func(kind string) bool { return kind == "movie" }

	diaryHead := letterboxdLine("tmdbID", "imdbID", "Title", "Year", "WatchedDate", "Rating", "Rewatch", "Tags")
	var diary []string
	watched := map[string]bool{}
	for _, x := range e.Watches {
		if !isFilm(x.TmdbKind) || x.SubjectKind != "movie" {
			continue
		}
		watched[x.TmdbID] = true
		// Undated watches (only a month or a year) import as watched without
		// a diary entry, where Letterboxd has no rewatch to mark.
		date, rewatch := "", ""
		if x.TimePrecision == "minute" || x.TimePrecision == "day" {
			date, rewatch = x.WatchedOn, yesNo(x.Rewatch)
		}
		diary = append(diary, letterboxdLine(x.TmdbID, x.ImdbID, x.Title, year(x.Year), date,
			letterboxdRating(x.Rating), rewatch, strings.Join(x.Tags, ", ")))
	}
	if err := addLetterboxdFiles(zw, "letterboxd-diary", e.ExportedAt, diaryHead, diary); err != nil {
		return err
	}

	ratingsHead := letterboxdLine("tmdbID", "imdbID", "Title", "Year", "Rating")
	var ratings []string
	for _, t := range e.Titles {
		if isFilm(t.TmdbKind) && t.Rating != nil && !watched[t.TmdbID] {
			ratings = append(ratings, letterboxdLine(t.TmdbID, t.ImdbID, t.Title, year(t.Year), letterboxdRating(t.Rating)))
		}
	}
	if err := addLetterboxdFiles(zw, "letterboxd-ratings", e.ExportedAt, ratingsHead, ratings); err != nil {
		return err
	}

	listHead := letterboxdLine("tmdbID", "imdbID", "Title", "Year")
	var list []string
	for _, t := range e.watchlist() {
		if isFilm(t.TmdbKind) {
			list = append(list, letterboxdLine(t.TmdbID, t.ImdbID, t.Title, year(t.Year)))
		}
	}
	if err := addLetterboxdFiles(zw, "letterboxd-watchlist", e.ExportedAt, listHead, list); err != nil {
		return err
	}
	return zw.Close()
}
