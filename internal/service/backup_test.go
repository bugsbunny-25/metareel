package service

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"errors"
	"io"
	"io/fs"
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
		`INSERT INTO sessions (user_id, token_hash, expires_at, user_agent, ip) VALUES (1, 'sha256:live', '2099-01-01', 'Firefox', '10.0.0.7')`,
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
	if len(res.Manifest.ClearedTables) != 2 || res.Manifest.ClearedTables[1] != "ended_sessions" || res.Manifest.ClearedTables[0] != "sessions" {
		t.Errorf("cleared tables = %v, want [sessions ended_sessions]", res.Manifest.ClearedTables)
	}
	// The archive carries no live sessions (token hashes, IPs) and only the
	// owner and group can read the directory.
	if raw := archiveDB(t, res.Path); strings.Contains(raw, "sha256:live") || strings.Contains(raw, "10.0.0.7") {
		t.Error("the archive's database still holds the session")
	}
	if info, err := os.Stat(f.backups); err != nil || info.Mode().Perm() != 0o750 {
		t.Errorf("backup dir mode = %v (%v), want 0750", info.Mode().Perm(), err)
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
		`SELECT COUNT(*) FROM ended_sessions`:                                      0,
		`SELECT COUNT(*) FROM sessions`:                                            0,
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
	type entry struct{ name, body string }
	write := func(name string, entries ...entry) string {
		p := filepath.Join(f.dir, name)
		out, _ := os.Create(p)
		gz := gzip.NewWriter(out)
		tw := tar.NewWriter(gz)
		for _, e := range entries {
			_ = tw.WriteHeader(&tar.Header{Name: e.name, Mode: 0o644, Size: int64(len(e.body)), Typeflag: tar.TypeReg})
			_, _ = io.WriteString(tw, e.body)
		}
		_ = tw.Close()
		_ = gz.Close()
		_ = out.Close()
		return p
	}
	big := strings.Repeat("x", 2<<20) // more than a 0-byte part's 1 MiB slack
	cases := map[string]string{
		"traversal":          write("a.tar.gz", entry{"manifest.json", `{"format":1}`}, entry{"media/../../evil", "x"}),
		"no db":              write("b.tar.gz", entry{"manifest.json", `{"format":1}`}),
		"newer":              write("c.tar.gz", entry{"manifest.json", `{"format":1,"schema_version":999999}`}, entry{"metareel.db", "x"}),
		"manifest not first": write("d.tar.gz", entry{"metareel.db", "x"}, entry{"manifest.json", `{"format":1}`}),
		"db over manifest":   write("e.tar.gz", entry{"manifest.json", `{"format":1,"db_bytes":10}`}, entry{"metareel.db", big}),
		"media over manifest": write("f.tar.gz", entry{"manifest.json", `{"format":1,"db_bytes":1,"media_bytes":10}`},
			entry{"metareel.db", "x"}, entry{"media/a.jpg", big}),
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

// archiveDB is the raw bytes of the database inside an archive, as a string.
func archiveDB(t *testing.T, archive string) string {
	t.Helper()
	f, err := os.Open(archive)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		t.Fatal(err)
	}
	tr := tar.NewReader(gz)
	for {
		h, err := tr.Next()
		if err != nil {
			t.Fatalf("no %s in archive: %v", backupDBName, err)
		}
		if h.Name == backupDBName {
			b, err := io.ReadAll(tr)
			if err != nil {
				t.Fatal(err)
			}
			return string(b)
		}
	}
}

func TestBackupOpenRefusesSymlinks(t *testing.T) {
	f := newBackupFixture(t)
	svc := NewBackupService(testLogger(), f.dsn, f.media, f.backups, 7)
	res, err := svc.Run(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	secret := filepath.Join(f.dir, "secret.txt")
	if err := os.WriteFile(secret, []byte("not a backup"), 0o600); err != nil {
		t.Fatal(err)
	}
	link := "metareel-backup-20200101T000000Z.tar.gz"
	if err := os.Symlink(secret, filepath.Join(f.backups, link)); err != nil {
		t.Fatal(err)
	}
	if file, err := svc.Open(link); !errors.Is(err, fs.ErrNotExist) {
		if file != nil {
			file.Close()
		}
		t.Errorf("Open(symlink) err = %v, want fs.ErrNotExist", err)
	}
	list, err := svc.List()
	if err != nil || len(list) != 1 || list[0].Name != res.Name {
		t.Errorf("List = %v, %v; want only the real archive", list, err)
	}
	file, err := svc.Open(res.Name)
	if err != nil {
		t.Fatalf("Open(real archive): %v", err)
	}
	file.Close()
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

// Media listing skips uploads in progress, follows a symlinked MEDIA_DIR
// root (a mounted volume) and tolerates a file deleted mid-backup.
func TestBackupMediaListing(t *testing.T) {
	ctx := context.Background()
	f := newBackupFixture(t)
	if err := os.WriteFile(filepath.Join(f.media, "discs", "ab", ".upload-123"), []byte("half"), 0o644); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(f.dir, "media-link")
	if err := os.Symlink(f.media, link); err != nil {
		t.Fatal(err)
	}
	media, err := listMedia(link, f.backups)
	if err != nil {
		t.Fatal(err)
	}
	if len(media) != 1 || media[0].rel != "discs/ab/abc.jpg" {
		t.Fatalf("listMedia = %+v, want only discs/ab/abc.jpg", media)
	}
	res, err := NewBackupService(testLogger(), f.dsn, link, f.backups, 7).Run(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	if res.Manifest.MediaFiles != 1 {
		t.Errorf("media files through a symlinked MEDIA_DIR = %d, want 1", res.Manifest.MediaFiles)
	}

	// A file listed, then deleted before it is archived, is left out.
	if err := os.Remove(filepath.Join(f.media, "discs", "ab", "abc.jpg")); err != nil {
		t.Fatal(err)
	}
	snap := filepath.Join(t.TempDir(), "x.tar.gz")
	if err := writeArchive(ctx, snap, BackupManifest{}, filepath.Join(f.dir, "metareel.db"), f.media, media); err != nil {
		t.Fatalf("archive with a vanished media file: %v", err)
	}
}

// Housekeeping: newest first even with same-second counters, a stale work
// dir is removed, a dangling link doesn't get its name reused, and a
// group-writable directory isn't chmodded (only others' bits go).
func TestBackupHousekeeping(t *testing.T) {
	f := newBackupFixture(t)
	if err := os.MkdirAll(f.backups, 0o775); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(f.backups, 0o777); err != nil {
		t.Fatal(err)
	}
	svc := NewBackupService(testLogger(), f.dsn, f.media, f.backups, 0)
	at := time.Date(2026, 12, 1, 3, 0, 0, 0, time.UTC)
	for _, n := range []string{"", "-2", "-10"} {
		name := "metareel-backup-20261201T030000Z" + n + ".tar.gz"
		if err := os.WriteFile(filepath.Join(f.backups, name), []byte("x"), 0o640); err != nil {
			t.Fatal(err)
		}
	}
	list, err := svc.List()
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, b := range list {
		got = append(got, strings.TrimPrefix(b.Name, "metareel-backup-20261201T030000Z"))
	}
	if strings.Join(got, " ") != "-10.tar.gz -2.tar.gz .tar.gz" {
		t.Errorf("List order = %v, want -10, -2, then the first", got)
	}

	stale := filepath.Join(f.backups, ".backup-old")
	fresh := filepath.Join(f.backups, ".backup-running")
	for _, d := range []string{stale, fresh} {
		if err := os.Mkdir(d, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	old := time.Now().Add(-3 * time.Hour)
	_ = os.Chtimes(stale, old, old)
	if err := os.Symlink(filepath.Join(f.dir, "nowhere"), filepath.Join(f.backups, "metareel-backup-20261202T030000Z.tar.gz")); err != nil {
		t.Fatal(err)
	}
	svc.now = func() time.Time { return at.Add(24 * time.Hour) }
	if name, err := svc.archiveName(svc.now()); err != nil || name != "metareel-backup-20261202T030000Z-2.tar.gz" {
		t.Errorf("archiveName next to a dangling link = %q, %v", name, err)
	}
	svc.now = time.Now
	if _, err := svc.Run(context.Background(), nil); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(stale); !os.IsNotExist(err) {
		t.Errorf("stale work dir kept: %v", err)
	}
	if _, err := os.Stat(fresh); err != nil {
		t.Errorf("a running backup's work dir was removed: %v", err)
	}
	if info, _ := os.Stat(f.backups); info.Mode().Perm() != 0o770 {
		t.Errorf("backup dir mode = %v, want 0770 (others' bits removed, group kept)", info.Mode().Perm())
	}
}
