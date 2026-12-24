package service

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/csv"
	"encoding/json"
	"errors"
	"io"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/bugsbunny-25/metareel/internal/repository"
)

// seedExportUsers gives alice (1) and mallory (2) one of everything. Every
// value of mallory's contains "MALLORY", so an export of alice's that leaks
// any of it is caught by a substring check.
func seedExportUsers(t *testing.T) *ExportService {
	t.Helper()
	db := newTestDB(t)
	stmts := []string{
		`INSERT INTO users (id, username, password_hash) VALUES (1, 'alice', 'x'), (2, 'mallory', 'x')`,
		`INSERT INTO tracked_titles (tmdb_kind, tmdb_id, title, year) VALUES
			('movie', '550', 'Fight "Club"', 1999), ('tv', '1396', 'Breaking Bad', 2008), ('movie', '603', 'The Matrix', 1999),
			('movie', '999001', 'MALLORY Movie', 2020)`,
		`INSERT INTO user_preferences (user_id, data) VALUES (1, '{"country":"GB"}'), (2, '{"country":"MALLORY"}')`,
		`INSERT INTO user_titles (user_id, tmdb_kind, tmdb_id, status, rating, watchlist_position, watchlist_note) VALUES
			(1, 'movie', '550', 'completed', 9, NULL, NULL),
			(1, 'movie', '603', 'watchlist', NULL, 1, 'see it in 4K'),
			(1, 'tv', '1396', 'watching', 8, NULL, NULL),
			(2, 'movie', '999001', 'watchlist', 3, 1, 'MALLORY note'),
			(2, 'movie', '603', 'completed', 2, NULL, NULL)`,
		`INSERT INTO user_tags (id, user_id, name) VALUES (1, 1, 'with friends'), (2, 2, 'MALLORY tag')`,
		`INSERT INTO cinema_subscriptions (id, user_id, plan, chain, price_minor, currency, started_on) VALUES
			(1, 1, 'Odeon Limitless', 'Odeon', 1899, 'GBP', '2026-01-01'), (2, 2, 'MALLORY plan', 'AMC', 2499, 'USD', '2026-01-01')`,
		`INSERT INTO cinema_subscription_periods (subscription_id, started_on) VALUES (1, '2026-01-01'), (2, '2026-01-01')`,
		`INSERT INTO watch_entries (id, user_id, subject_kind, tmdb_kind, tmdb_id, ended_at, watched_on, time_precision, rating, liked, is_rewatch, notes, venue_kind, venue_name_at_watch, subscription_id, price_minor, currency) VALUES
			(1, 1, 'movie', 'movie', '550', '2026-03-01 21:00:00', '2026-03-01', 'minute', 9, 1, 0, 'private thoughts', 'theater', 'Prince Charles', 1, 0, 'GBP'),
			(2, 1, 'movie', 'movie', '550', '2026-06-01 21:00:00', '2026-06-01', 'year', 8, 0, 1, NULL, NULL, NULL, NULL, NULL, NULL),
			(3, 2, 'movie', 'movie', '603', '2026-04-01 21:00:00', '2026-04-01', 'day', 2, 0, 0, 'MALLORY notes', 'theater', 'MALLORY Cinema', 2, 500, 'USD'),
			(4, 1, 'episode', 'tv', '1396', '2026-05-01 21:00:00', '2026-05-01', 'minute', NULL, 0, 0, NULL, 'streaming', NULL, NULL, NULL, NULL)`,
		`UPDATE watch_entries SET season_number = 1, episode_number = 1 WHERE id = 4`,
		`INSERT INTO watch_entry_tags (entry_id, tag_id) VALUES (1, 1), (3, 2)`,
		`INSERT INTO user_lists (id, user_id, name, note, numbered) VALUES (1, 1, 'Bank holiday', '=1+1', 0), (2, 2, 'MALLORY list', 'MALLORY', 1), (3, 1, 'Empty', NULL, 1)`,
		`INSERT INTO user_list_titles (list_id, tmdb_kind, tmdb_id, position) VALUES (1, 'movie', '603', 2), (1, 'tv', '1396', 1), (2, 'movie', '999001', 1)`,
		`INSERT INTO disc_releases (id, title, media_format, barcode) VALUES (1, 'Fight Club 4K', 'uhd_bluray', '0001'), (2, 'MALLORY release', 'dvd', '0002')`,
		`INSERT INTO disc_release_titles (release_id, position, tmdb_kind, tmdb_id) VALUES (1, 0, 'movie', '550'), (2, 0, 'movie', '999001')`,
		`INSERT INTO disc_copies (user_id, release_id, retailer, notes) VALUES (1, 1, 'HMV', NULL), (2, 2, 'MALLORY shop', 'MALLORY')`,
	}
	for _, s := range stmts {
		if _, err := db.Exec(s); err != nil {
			t.Fatalf("%s: %v", s, err)
		}
	}
	svc := NewExportService(repository.NewExportRepository(db))
	svc.now = func() time.Time { return time.Date(2026, 12, 10, 9, 0, 0, 0, time.UTC) }
	return svc
}

func unzip(t *testing.T, b []byte) map[string]string {
	t.Helper()
	zr, err := zip.NewReader(bytes.NewReader(b), int64(len(b)))
	if err != nil {
		t.Fatalf("not a zip: %v", err)
	}
	out := map[string]string{}
	for _, f := range zr.File {
		rc, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}
		data, _ := io.ReadAll(rc)
		rc.Close()
		out[f.Name] = string(data)
	}
	return out
}

func TestExportOnlyTheCallersData(t *testing.T) {
	svc := seedExportUsers(t)
	e, err := svc.Collect(context.Background(), 1, "alice")
	if err != nil {
		t.Fatal(err)
	}
	if len(e.Watches) != 3 || len(e.Titles) != 3 || len(e.Tags) != 1 || len(e.Subscriptions) != 1 || len(e.Discs) != 1 {
		t.Fatalf("counts: %d watches, %d titles, %d tags, %d subs, %d discs", len(e.Watches), len(e.Titles), len(e.Tags), len(e.Subscriptions), len(e.Discs))
	}
	for _, format := range []string{ExportJSON, ExportCSV, ExportLetterboxd} {
		var buf bytes.Buffer
		if err := e.Write(&buf, format); err != nil {
			t.Fatalf("%s: %v", format, err)
		}
		texts := []string{buf.String()}
		if format != ExportJSON {
			texts = texts[:0]
			for _, v := range unzip(t, buf.Bytes()) {
				texts = append(texts, v)
			}
		}
		for _, s := range texts {
			if strings.Contains(strings.ToUpper(s), "MALLORY") {
				t.Errorf("%s export of alice contains mallory's data:\n%s", format, s)
			}
		}
	}
	// And mallory's export doesn't hold alice's.
	m, err := svc.Collect(context.Background(), 2, "mallory")
	if err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	_ = m.Write(&buf, ExportJSON)
	for _, leak := range []string{"private thoughts", "with friends", "Odeon", "HMV", `"GB"`} {
		if strings.Contains(buf.String(), leak) {
			t.Errorf("mallory's export contains alice's %q", leak)
		}
	}
	// A user with nothing gets empty lists, not nulls.
	empty, err := svc.Collect(context.Background(), 99, "nobody")
	if err != nil {
		t.Fatal(err)
	}
	buf.Reset()
	_ = empty.Write(&buf, ExportJSON)
	var doc map[string]any
	if err := json.Unmarshal(buf.Bytes(), &doc); err != nil {
		t.Fatal(err)
	}
	for _, k := range []string{"watches", "titles", "tags", "subscriptions", "discs", "lists"} {
		if l, ok := doc[k].([]any); !ok || len(l) != 0 {
			t.Errorf("%s = %v, want []", k, doc[k])
		}
	}
}

func TestExportJSONContent(t *testing.T) {
	e, err := seedExportUsers(t).Collect(context.Background(), 1, "alice")
	if err != nil {
		t.Fatal(err)
	}
	w := e.Watches[0]
	if w.Title != `Fight "Club"` || w.Year != 1999 || *w.Rating != 9 || !w.Liked || w.Subscription != "Odeon Limitless" ||
		len(w.Tags) != 1 || w.Tags[0] != "with friends" || *w.Venue != "Prince Charles" || *w.Notes != "private thoughts" {
		t.Errorf("first watch = %+v", w)
	}
	if string(e.Preferences) != `{"country":"GB"}` {
		t.Errorf("preferences = %s", e.Preferences)
	}
	if len(e.Lists) != 2 || e.Lists[0].Name != "Bank holiday" || e.Lists[0].Numbered || len(e.Lists[0].Titles) != 2 ||
		e.Lists[0].Titles[0].Title != "Breaking Bad" || e.Lists[0].Titles[1].Position != 2 || len(e.Lists[1].Titles) != 0 {
		t.Errorf("lists = %+v", e.Lists)
	}
	if got := ExportFilename(e, ExportCSV); got != "metareel-alice-2026-12-10-csv.zip" {
		t.Errorf("filename = %s", got)
	}
	if len(e.Subscriptions[0].Periods) != 1 || len(e.Discs[0].Titles) != 1 {
		t.Errorf("nested lists: %+v %+v", e.Subscriptions[0], e.Discs[0])
	}
}

func TestExportCSVZip(t *testing.T) {
	e, _ := seedExportUsers(t).Collect(context.Background(), 1, "alice")
	var buf bytes.Buffer
	if err := e.Write(&buf, ExportCSV); err != nil {
		t.Fatal(err)
	}
	files := unzip(t, buf.Bytes())
	for _, name := range []string{"README.txt", "watches.csv", "titles.csv", "watchlist.csv", "tags.csv", "subscriptions.csv", "discs.csv"} {
		if _, ok := files[name]; !ok {
			t.Errorf("missing %s", name)
		}
	}
	if lines := strings.Count(files["watches.csv"], "\n"); lines != 4 {
		t.Errorf("watches.csv has %d lines, want header + 3", lines)
	}
	if !strings.Contains(files["watchlist.csv"], "The Matrix") || strings.Contains(files["watchlist.csv"], "Fight") {
		t.Errorf("watchlist.csv = %s", files["watchlist.csv"])
	}
	if l := files["lists.csv"]; strings.Count(l, "\n") != 4 || !strings.Contains(l, "'=1+1") || strings.Index(l, "Breaking Bad") > strings.Index(l, "The Matrix") {
		t.Errorf("lists.csv = %s", l)
	}
	if !strings.Contains(files["watches.csv"], `"Fight ""Club"""`) {
		t.Errorf("titles with quotes are not CSV-escaped:\n%s", files["watches.csv"])
	}
}

func TestExportLetterboxd(t *testing.T) {
	e, _ := seedExportUsers(t).Collect(context.Background(), 1, "alice")
	var buf bytes.Buffer
	if err := e.Write(&buf, ExportLetterboxd); err != nil {
		t.Fatal(err)
	}
	files := unzip(t, buf.Bytes())
	diary := files["letterboxd-diary.csv"]
	// The undated rewatch has no diary entry on Letterboxd, so no Rewatch.
	want := `tmdbID,imdbID,Title,Year,WatchedDate,Rating,Rewatch,Tags
550,,"Fight ""Club""",1999,2026-03-01,4.5,false,with friends
550,,"Fight ""Club""",1999,,4,,
`
	if diary != want {
		t.Errorf("diary:\n%s\nwant:\n%s", diary, want)
	}
	if strings.Contains(diary, "private thoughts") || strings.Contains(diary, "Breaking Bad") {
		t.Error("diary has notes or TV")
	}
	if files["letterboxd-watchlist.csv"] != "tmdbID,imdbID,Title,Year\n603,,The Matrix,1999\n" {
		t.Errorf("watchlist:\n%s", files["letterboxd-watchlist.csv"])
	}
	// Fight Club is rated but in the diary already; Breaking Bad is TV.
	if r := files["letterboxd-ratings.csv"]; strings.Count(r, "\n") != 1 {
		t.Errorf("ratings:\n%s", r)
	}
}

func TestLetterboxdPartsStayUnderTheLimit(t *testing.T) {
	head := "\"h\"\n"
	row := strings.Repeat("x", 1000) + "\n"
	rows := make([]string, 2000) // ~2 MB
	for i := range rows {
		rows[i] = row
	}
	parts := letterboxdParts(head, rows)
	if len(parts) != 3 {
		t.Fatalf("%d parts, want 3", len(parts))
	}
	total := 0
	for _, p := range parts {
		if len(p) > letterboxdMaxBytes || !strings.HasPrefix(string(p), head) {
			t.Errorf("part of %d bytes / without header", len(p))
		}
		total += strings.Count(string(p), "\n") - 1
	}
	if total != len(rows) {
		t.Errorf("%d rows in parts, want %d", total, len(rows))
	}
}

func TestValidExportFormat(t *testing.T) {
	for in, want := range map[string]string{"": ExportJSON, "json": ExportJSON, "csv": ExportCSV, "letterboxd": ExportLetterboxd} {
		if got, err := ValidExportFormat(in); err != nil || got != want {
			t.Errorf("%q: %q, %v", in, got, err)
		}
	}
	var ve *ValidationError
	if _, err := ValidExportFormat("xml"); !errors.As(err, &ve) {
		t.Errorf("xml: %v", err)
	}
}

// A shared disc release (any user can edit it) must not run as a formula in
// another user's CSV export; numbers keep their values and Letterboxd files
// are left alone.
func TestExportCSVNeutralizesFormulas(t *testing.T) {
	for in, want := range map[string]string{
		`=HYPERLINK("https://evil.example","x")`: `'=HYPERLINK("https://evil.example","x")`,
		"+cmd":                                   "'+cmd",
		"-2+3":                                   "'-2+3",
		"@SUM(A1)":                               "'@SUM(A1)",
		"\tdata":                                 "'\tdata",
		"\rdata":                                 "'\rdata",
		"\ndata":                                 "'\ndata",
		"  =1+1":                                 "'  =1+1",
		"\ufeff=cmd":                             "'\ufeff=cmd",
		"\x01@x":                                 "'\x01@x",
		"+Inf":                                   "'+Inf",
		"-NaN":                                   "'-NaN",
		"-0x1p3":                                 "'-0x1p3",
		"-.5":                                    "-.5",
		"1e5":                                    "1e5",
		"-1500":                                  "-1500",
		"+12.5":                                  "+12.5",
		"Blade Runner":                           "Blade Runner",
		"":                                       "",
	} {
		if got := csvSafe(in); got != want {
			t.Errorf("csvSafe(%q) = %q, want %q", in, got, want)
		}
	}

	evil := `=HYPERLINK("https://evil.example","Click")`
	e := &PersonalExport{
		Watches: []repository.ExportWatch{{ID: 1, SubjectKind: "movie", TmdbKind: "movie", TmdbID: "550", Title: evil, WatchedOn: "2026-03-01",
			TimePrecision: "day", PriceMinor: new(int64(-500))}},
		Discs: []repository.ExportDisc{{ReleaseTitle: evil, Edition: "@x", MediaFormat: "bluray"}},
	}
	var buf bytes.Buffer
	if err := e.Write(&buf, ExportCSV); err != nil {
		t.Fatal(err)
	}
	files := unzip(t, buf.Bytes())
	for _, name := range []string{"discs.csv", "watches.csv"} {
		if strings.Contains(files[name], `,"=HYPERLINK`) || strings.HasPrefix(strings.SplitN(files[name], "\n", 2)[1], `"=`) {
			t.Errorf("%s still starts a cell with a formula:\n%s", name, files[name])
		}
		if !strings.Contains(files[name], `"'=HYPERLINK(""https://evil.example"",""Click"")"`) {
			t.Errorf("%s lacks the neutralized title:\n%s", name, files[name])
		}
	}
	if !strings.Contains(files["discs.csv"], ",'@x,") {
		t.Errorf("discs.csv edition not neutralized:\n%s", files["discs.csv"])
	}
	if !strings.Contains(files["watches.csv"], ",-500,") {
		t.Errorf("a negative number was changed:\n%s", files["watches.csv"])
	}

	buf.Reset()
	if err := e.Write(&buf, ExportLetterboxd); err != nil {
		t.Fatal(err)
	}
	if d := unzip(t, buf.Bytes())["letterboxd-diary.csv"]; !strings.Contains(d, `,"=HYPERLINK(""https://evil.example"",""Click"")",`) {
		t.Errorf("Letterboxd title changed:\n%s", d)
	}
}

// Letterboxd files are RFC 4180 CSV: a standard reader gets every value
// back, and a line break inside a title doesn't split the record.
func TestLetterboxdCSVRoundTrip(t *testing.T) {
	titles := []string{`Say "Hi"`, `back\slash`, `trailing\`, "a, b", "two\nlines", "cr\r\nlf", `\"`}
	e := &PersonalExport{}
	for i, title := range titles {
		e.Watches = append(e.Watches, repository.ExportWatch{ID: int64(i), SubjectKind: "movie", TmdbKind: "movie",
			TmdbID: strconv.Itoa(i + 1), Title: title, WatchedOn: "2026-03-01", TimePrecision: "day", Tags: []string{"x\ny", `q"t`}})
	}
	var buf bytes.Buffer
	if err := e.Write(&buf, ExportLetterboxd); err != nil {
		t.Fatal(err)
	}
	r := csv.NewReader(strings.NewReader(unzip(t, buf.Bytes())["letterboxd-diary.csv"]))
	recs, err := r.ReadAll()
	if err != nil {
		t.Fatalf("not valid CSV: %v", err)
	}
	if len(recs) != len(titles)+1 {
		t.Fatalf("%d records, want %d", len(recs), len(titles)+1)
	}
	for i, title := range titles {
		want := strings.NewReplacer("\r\n", " ", "\n", " ").Replace(title)
		if got := recs[i+1][2]; got != want {
			t.Errorf("title %d = %q, want %q", i, got, want)
		}
		if got := recs[i+1][7]; got != `x y, q"t` {
			t.Errorf("tags %d = %q", i, got)
		}
	}
}

// A box set comes out whole: the outer release's discs, features and notes,
// and every part with its own titles, in both JSON and CSV.
func TestExportBoxSets(t *testing.T) {
	db := newTestDB(t)
	for _, s := range []string{
		`INSERT INTO users (id, username, password_hash) VALUES (1, 'alice', 'x'), (2, 'mallory', 'x')`,
		`INSERT INTO disc_releases (id, title, media_format, packaging, discs, special_features, notes) VALUES
			(10, 'Trilogy Box', 'uhd_bluray', 'box_set', '[{"n":0}]', '[{"title":"Booklet"}]', 'numbered 123/500')`,
		`INSERT INTO disc_releases (id, parent_id, position, title, media_format, packaging, discs) VALUES
			(12, 10, 1, 'Part Two', 'uhd_bluray', 'steelbook', '[{"n":2}]'),
			(11, 10, 0, 'Part One', 'uhd_bluray', 'steelbook', '[{"n":1}]'),
			(20, NULL, 0, 'MALLORY box', 'dvd', 'box_set', '[]'),
			(21, 20, 0, 'MALLORY part', 'dvd', '', '[]')`,
		`INSERT INTO disc_release_titles (release_id, position, tmdb_kind, tmdb_id) VALUES
			(11, 1, 'movie', '604'), (11, 0, 'movie', '603'), (12, 0, 'movie', '605')`,
		`INSERT INTO disc_copies (id, user_id, release_id) VALUES (1, 1, 10), (2, 1, 10), (3, 2, 20)`,
	} {
		if _, err := db.Exec(s); err != nil {
			t.Fatalf("%s: %v", s, err)
		}
	}
	e, err := NewExportService(repository.NewExportRepository(db)).Collect(context.Background(), 1, "alice")
	if err != nil {
		t.Fatal(err)
	}
	if len(e.Discs) != 2 {
		t.Fatalf("%d discs, want 2 copies", len(e.Discs))
	}
	d := e.Discs[0]
	if string(d.Discs) != `[{"n":0}]` || string(d.SpecialFeatures) != `[{"title":"Booklet"}]` || d.ReleaseNotes == nil || *d.ReleaseNotes != "numbered 123/500" {
		t.Errorf("outer release fields: discs %s, features %s, notes %v", d.Discs, d.SpecialFeatures, d.ReleaseNotes)
	}
	if len(d.Parts) != 2 || d.Parts[0].Title != "Part One" || d.Parts[1].Title != "Part Two" {
		t.Fatalf("parts = %+v", d.Parts)
	}
	if got := rawJSON(d.Parts[0].Titles); got != `[{"tmdb_kind":"movie","tmdb_id":"603","season_number":null},{"tmdb_kind":"movie","tmdb_id":"604","season_number":null}]` {
		t.Errorf("part one titles = %s", got)
	}
	var buf bytes.Buffer
	if err := e.Write(&buf, ExportJSON); err != nil {
		t.Fatal(err)
	}
	if js := buf.String(); !strings.Contains(js, `"parts": [`) || !strings.Contains(js, "Part Two") || strings.Contains(js, "MALLORY") {
		t.Errorf("JSON export lacks the parts or leaks: %s", js)
	}
	buf.Reset()
	if err := e.Write(&buf, ExportCSV); err != nil {
		t.Fatal(err)
	}
	files := unzip(t, buf.Bytes())
	parts, err := csv.NewReader(strings.NewReader(files["disc_parts.csv"])).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	// Two copies of the box, its two parts listed once.
	if len(parts) != 3 || parts[1][0] != "10" || parts[1][3] != "Part One" || parts[2][3] != "Part Two" || !strings.Contains(parts[1][14], "604") {
		t.Errorf("disc_parts.csv = %v", parts)
	}
	discs, _ := csv.NewReader(strings.NewReader(files["discs.csv"])).ReadAll()
	head := strings.Join(discs[0], ",")
	if !strings.Contains(head, "discs,special_features,release_notes,parts") || !strings.Contains(strings.Join(discs[1], ","), "numbered 123/500") {
		t.Errorf("discs.csv = %v", discs)
	}
	if strings.Contains(files["disc_parts.csv"]+files["discs.csv"], "MALLORY") {
		t.Error("CSV leaks another user's box set")
	}
}

// Titles and years prefer the TMDB title row and skip empty cached ones; a
// watch carries its screen, UTC offset and subject kind; preferences are in
// the CSV zip.
func TestExportTitleScreenAndPreferences(t *testing.T) {
	db := newTestDB(t)
	for _, s := range []string{
		`INSERT INTO users (id, username, password_hash) VALUES (1, 'alice', 'x')`,
		`INSERT INTO user_preferences (user_id, data) VALUES (1, '{"country":"GB"}')`,
		`INSERT INTO tmdb_titles (tmdb_kind, tmdb_id, title, release_date) VALUES ('movie', '550', 'Fight Club', '1999-10-15')`,
		`INSERT INTO tracked_titles (tmdb_kind, tmdb_id, title, year, release_date) VALUES ('movie', '550', '', 2001, ''), ('movie', '700', 'Cached Only', NULL, '2010-01-01')`,
		`INSERT INTO venues (id, name) VALUES (1, 'Prince Charles')`,
		`INSERT INTO venue_screens (id, venue_id, name, number) VALUES (5, 1, 'Downstairs', 1)`,
		`INSERT INTO watch_entries (id, user_id, subject_kind, tmdb_kind, tmdb_id, ended_at, watched_on, time_precision, venue_id, screen_id, utc_offset_minutes) VALUES
			(1, 1, 'movie', 'movie', '550', '2026-03-01 21:00:00', '2026-03-01', 'minute', 1, 5, 60),
			(2, 1, 'movie', 'movie', '700', '2026-03-02 21:00:00', '2026-03-02', 'minute', NULL, NULL, NULL)`,
	} {
		if _, err := db.Exec(s); err != nil {
			t.Fatalf("%s: %v", s, err)
		}
	}
	e, err := NewExportService(repository.NewExportRepository(db)).Collect(context.Background(), 1, "alice")
	if err != nil {
		t.Fatal(err)
	}
	w := e.Watches[0]
	if w.Title != "Fight Club" || w.Year != 1999 {
		t.Errorf("title %q year %d, want Fight Club 1999", w.Title, w.Year)
	}
	if e.Watches[1].Title != "Cached Only" || e.Watches[1].Year != 2010 {
		t.Errorf("cached title %q year %d", e.Watches[1].Title, e.Watches[1].Year)
	}
	if w.Screen != "Downstairs" || w.ScreenNumber == nil || *w.ScreenNumber != 1 || w.UTCOffsetMinutes == nil || *w.UTCOffsetMinutes != 60 {
		t.Errorf("screen %q %v, offset %v", w.Screen, w.ScreenNumber, w.UTCOffsetMinutes)
	}
	var buf bytes.Buffer
	if err := e.Write(&buf, ExportCSV); err != nil {
		t.Fatal(err)
	}
	files := unzip(t, buf.Bytes())
	if !strings.Contains(files["preferences.json"], `"country": "GB"`) {
		t.Errorf("preferences.json = %q", files["preferences.json"])
	}
	recs, _ := csv.NewReader(strings.NewReader(files["watches.csv"])).ReadAll()
	row := map[string]string{}
	for i, h := range recs[0] {
		row[h] = recs[1][i]
	}
	if row["subject_kind"] != "movie" || row["screen"] != "Downstairs" || row["screen_number"] != "1" || row["utc_offset_minutes"] != "60" {
		t.Errorf("watches.csv row = %v", row)
	}
}
