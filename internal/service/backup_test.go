package service

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"errors"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/bugsbunny-25/metareel/internal/repository"
	"github.com/bugsbunny-25/metareel/internal/repository/repotest"
)

const testMigrations = "../../db/migrations"

type backupFixture struct {
	dir, dsn, media, backups string
}

// newBackupFixture is a migrated database file with a user, a tag, an IMDb
// rating (a cache row) and a log line, plus a media file.
func newBackupFixture(t *testing.T) backupFixture {
	t.Helper()
	dir := t.TempDir()
	path := filepath.Join(dir, "metareel.db")
	db := repotest.Open(t, testMigrations, path)
	ctx := context.Background()
	for _, stmt := range []string{
		`INSERT INTO users (id, username, password_hash) VALUES (1, 'alice', 'x')`,
		`INSERT INTO user_tags (user_id, name) VALUES (1, 'favourites')`,
		`INSERT INTO imdb_ratings (imdb_id, average_rating, num_votes) VALUES ('tt0137523', 8.8, 2000000)`,
		`INSERT INTO data_imports (source, rows, imported_at) VALUES ('imdb.ratings', 1, CURRENT_TIMESTAMP), ('tmdb.popularity.movie', 5, CURRENT_TIMESTAMP)`,
		`INSERT INTO poster_colors (poster_path, color) VALUES ('/a.jpg', '#112233')`,
	} {
		if _, err := db.ExecContext(ctx, stmt); err != nil {
			t.Fatalf("%s: %v", stmt, err)
		}
	}
	db.Close()
	media := filepath.Join(dir, "media")
	if err := os.MkdirAll(filepath.Join(media, "discs", "ab"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(media, "discs", "ab", "abc.jpg"), []byte("picture"), 0o644); err != nil {
		t.Fatal(err)
	}
	return backupFixture{dir: dir, dsn: "file:" + path + "?_pragma=journal_mode(WAL)", media: media, backups: filepath.Join(dir, "backups")}
}

func queryInt(t *testing.T, dsn, q string) int {
	t.Helper()
	db, err := repository.Open(dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var n int
	if err := db.QueryRow(q).Scan(&n); err != nil {
		t.Fatalf("%s: %v", q, err)
	}
	return n
}

func TestBackupRestoreRoundTrip(t *testing.T) {
	ctx := context.Background()
	f := newBackupFixture(t)
	svc := NewBackupService(testLogger(), f.dsn, f.media, f.backups, 7)
	var logs []string
	res, err := svc.Run(ctx, func(_, msg string) { logs = append(logs, msg) })
	if err != nil {
		t.Fatalf("backup: %v", err)
	}
	if !ValidBackupName(res.Name) || res.Manifest.MediaFiles != 1 || res.Manifest.SchemaVersion == 0 {
		t.Fatalf("unexpected result %+v", res)
	}
	if len(logs) == 0 {
		t.Error("no run log lines")
	}
	list, err := svc.List()
	if err != nil || len(list) != 1 || list[0].Name != res.Name {
		t.Fatalf("List = %v, %v", list, err)
	}

	// Change everything after the backup: the restore must bring it back.
	db, err := repository.Open(f.dsn)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`DELETE FROM users`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO users (id, username, password_hash) VALUES (2, 'mallory', 'x')`); err != nil {
		t.Fatal(err)
	}
	db.Close()
	if err := os.WriteFile(filepath.Join(f.media, "discs", "ab", "abc.jpg"), []byte("changed"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(f.media, "new.jpg"), []byte("new"), 0o644); err != nil {
		t.Fatal(err)
	}

	out, err := Restore(ctx, RestoreOptions{Archive: res.Path, DSN: f.dsn, MediaDir: f.media, MigrationsDir: testMigrations})
	if err != nil {
		t.Fatalf("restore: %v", err)
	}
	if out.PreviousDB == "" || out.PreviousMedia == "" {
		t.Fatalf("previous data not moved aside: %+v", out)
	}
	if _, err := os.Stat(out.PreviousDB); err != nil {
		t.Errorf("previous database: %v", err)
	}

	if n := queryInt(t, f.dsn, `SELECT COUNT(*) FROM users WHERE username = 'alice'`); n != 1 {
		t.Errorf("alice after restore: %d", n)
	}
	if n := queryInt(t, f.dsn, `SELECT COUNT(*) FROM users WHERE username = 'mallory'`); n != 0 {
		t.Errorf("mallory (written after the backup) survived the restore")
	}
	if n := queryInt(t, f.dsn, `SELECT COUNT(*) FROM user_tags`); n != 1 {
		t.Errorf("tags after restore: %d", n)
	}
	// Cache tables come back empty, and the IMDb import marker is gone so the
	// next import downloads the dataset again; other markers stay.
	for q, want := range map[string]int{
		`SELECT COUNT(*) FROM imdb_ratings`:                                        0,
		`SELECT COUNT(*) FROM poster_colors`:                                       0,
		`SELECT COUNT(*) FROM data_imports WHERE source = 'imdb.ratings'`:          0,
		`SELECT COUNT(*) FROM data_imports WHERE source = 'tmdb.popularity.movie'`: 1,
	} {
		if n := queryInt(t, f.dsn, q); n != want {
			t.Errorf("%s = %d, want %d", q, n, want)
		}
	}
	got, err := os.ReadFile(filepath.Join(f.media, "discs", "ab", "abc.jpg"))
	if err != nil || string(got) != "picture" {
		t.Errorf("media file after restore = %q, %v", got, err)
	}
	if _, err := os.Stat(filepath.Join(f.media, "new.jpg")); !os.IsNotExist(err) {
		t.Errorf("a media file added after the backup survived the restore: %v", err)
	}
}

func TestRestoreRefusesWhileServerRuns(t *testing.T) {
	ctx := context.Background()
	f := newBackupFixture(t)
	res, err := NewBackupService(testLogger(), f.dsn, f.media, f.backups, 0).Run(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	// What server.Run holds while it runs.
	unlock, err := repository.LockDatabase(f.dsn, false)
	if err != nil {
		t.Fatal(err)
	}
	_, err = Restore(ctx, RestoreOptions{Archive: res.Path, DSN: f.dsn, MediaDir: f.media})
	if !errors.Is(err, ErrServerRunning) {
		t.Fatalf("restore with the server running: %v, want ErrServerRunning", err)
	}
	unlock()
	// And a server can't start during a restore.
	unlockEx, err := repository.LockDatabase(f.dsn, true)
	if err != nil {
		t.Fatal(err)
	}
	defer unlockEx()
	if _, err := repository.LockDatabase(f.dsn, false); !errors.Is(err, repository.ErrDatabaseInUse) {
		t.Fatalf("shared lock during a restore: %v", err)
	}
}

func TestRestoreRejectsBadArchives(t *testing.T) {
	ctx := context.Background()
	f := newBackupFixture(t)
	write := func(name string, entries map[string]string) string {
		p := filepath.Join(f.dir, name)
		out, _ := os.Create(p)
		gz := gzip.NewWriter(out)
		tw := tar.NewWriter(gz)
		for n, body := range entries {
			_ = tw.WriteHeader(&tar.Header{Name: n, Mode: 0o644, Size: int64(len(body)), Typeflag: tar.TypeReg})
			_, _ = io.WriteString(tw, body)
		}
		_ = tw.Close()
		_ = gz.Close()
		_ = out.Close()
		return p
	}
	cases := map[string]string{
		"traversal": write("a.tar.gz", map[string]string{"manifest.json": `{"format":1}`, "media/../../evil": "x"}),
		"no db":     write("b.tar.gz", map[string]string{"manifest.json": `{"format":1}`}),
		"newer":     write("c.tar.gz", map[string]string{"manifest.json": `{"format":1,"schema_version":999999}`, "metareel.db": "x"}),
	}
	for name, archive := range cases {
		t.Run(name, func(t *testing.T) {
			_, err := Restore(ctx, RestoreOptions{Archive: archive, DSN: f.dsn, MediaDir: f.media, MigrationsDir: testMigrations})
			var ve *ValidationError
			if !errors.As(err, &ve) {
				t.Fatalf("err = %v, want a ValidationError", err)
			}
		})
	}
	// Nothing was touched.
	if n := queryInt(t, f.dsn, `SELECT COUNT(*) FROM users`); n != 1 {
		t.Errorf("users = %d after refused restores", n)
	}
	if _, err := os.Stat(filepath.Join(f.media, "discs", "ab", "abc.jpg")); err != nil {
		t.Errorf("media touched: %v", err)
	}
	entries, _ := os.ReadDir(f.dir)
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), ".restore") || strings.Contains(e.Name(), "pre-restore") {
			t.Errorf("left behind %s", e.Name())
		}
	}
}

func TestBackupKeepsNewest(t *testing.T) {
	f := newBackupFixture(t)
	svc := NewBackupService(testLogger(), f.dsn, f.media, f.backups, 2)
	base := time.Date(2026, 12, 1, 3, 0, 0, 0, time.UTC)
	var names []string
	for i := range 3 {
		svc.now = func() time.Time { return base.Add(time.Duration(i) * time.Hour) }
		res, err := svc.Run(context.Background(), nil)
		if err != nil {
			t.Fatal(err)
		}
		names = append(names, res.Name)
		if i == 2 && (len(res.Deleted) != 1 || res.Deleted[0] != names[0]) {
			t.Errorf("deleted %v, want [%s]", res.Deleted, names[0])
		}
	}
	list, _ := svc.List()
	if len(list) != 2 || list[0].Name != names[2] || list[1].Name != names[1] {
		t.Fatalf("kept %v", list)
	}
	if !list[0].CreatedAt.Equal(base.Add(2 * time.Hour)) {
		t.Errorf("created_at = %v", list[0].CreatedAt)
	}
	if _, err := svc.Open("../metareel.db"); !os.IsNotExist(err) {
		t.Errorf("Open outside the backup dir: %v", err)
	}
}

func testLogger() *slog.Logger { return slog.New(slog.NewTextHandler(io.Discard, nil)) }
