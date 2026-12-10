package service

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/bugsbunny-25/metareel/internal/repository"
)

type tarEntry struct{ name, body string }

func writeTestArchive(t *testing.T, p string, entries ...tarEntry) string {
	t.Helper()
	out, err := os.Create(p)
	if err != nil {
		t.Fatal(err)
	}
	gz := gzip.NewWriter(out)
	tw := tar.NewWriter(gz)
	for _, e := range entries {
		if err := tw.WriteHeader(&tar.Header{Name: e.name, Mode: 0o644, Size: int64(len(e.body)), Typeflag: tar.TypeReg}); err != nil {
			t.Fatal(err)
		}
		_, _ = io.WriteString(tw, e.body)
	}
	_ = tw.Close()
	_ = gz.Close()
	_ = out.Close()
	return p
}

// The archive's limits hold whatever its manifest claims.
func TestRestoreArchiveLimits(t *testing.T) {
	ctx := context.Background()
	f := newBackupFixture(t)
	oldBytes, oldFiles := maxRestoreMediaBytes, maxRestoreMediaFiles
	t.Cleanup(func() { maxRestoreMediaBytes, maxRestoreMediaFiles = oldBytes, oldFiles })
	maxRestoreMediaBytes, maxRestoreMediaFiles = 4096, 2

	kb := strings.Repeat("x", 1024)
	for name, tc := range map[string]struct {
		entries []tarEntry
		want    string
	}{
		"huge manifest": {[]tarEntry{
			{"manifest.json", `{"format":1,"db_bytes":1,"media_bytes":4611686018427387904}`},
			{"metareel.db", "x"},
			{"media/a.jpg", kb}, {"media/b.jpg", kb + kb + kb + kb + kb},
		}, "media in archive are more than"},
		"file count": {[]tarEntry{
			{"manifest.json", `{"format":1,"db_bytes":1,"media_bytes":10}`},
			{"metareel.db", "x"},
			{"media/a.jpg", "a"}, {"media/b.jpg", "b"}, {"media/c.jpg", "c"},
		}, "more than 2 media files"},
		"backslash": {[]tarEntry{
			{"manifest.json", `{"format":1,"db_bytes":1}`},
			{"metareel.db", "x"},
			{`media/..\..\evil`, "x"},
		}, "unexpected entry"},
		"two databases": {[]tarEntry{
			{"manifest.json", `{"format":1,"db_bytes":1}`},
			{"metareel.db", "x"}, {"metareel.db", "y"},
		}, "two databases"},
	} {
		t.Run(name, func(t *testing.T) {
			archive := writeTestArchive(t, filepath.Join(t.TempDir(), "x.tar.gz"), tc.entries...)
			_, err := Restore(ctx, RestoreOptions{Archive: archive, DSN: f.dsn, MediaDir: f.media})
			var ve *ValidationError
			if !errors.As(err, &ve) || !strings.Contains(ve.Message, tc.want) {
				t.Fatalf("err = %v, want a ValidationError with %q", err, tc.want)
			}
		})
	}
	if sizeCap(1<<62, 1<<40) != 1<<40 || sizeCap(-1, 10) != 10 || sizeCap(10, 1<<40) != 40+1<<20 {
		t.Error("sizeCap doesn't clamp")
	}
}

// The swap moves every SQLite side file aside, even with no database file,
// takes a MEDIA_DIR with a trailing slash, and leaves media at 0750.
func TestRestoreSwapSideFiles(t *testing.T) {
	ctx := context.Background()
	f := newBackupFixture(t)
	res, err := NewBackupService(testLogger(), f.dsn, f.media, f.backups, 0).Run(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	dbPath := repository.DatabasePath(f.dsn)

	// A leftover rollback journal next to the database.
	if err := os.WriteFile(dbPath+"-journal", []byte("stale journal"), 0o640); err != nil {
		t.Fatal(err)
	}
	out, err := Restore(ctx, RestoreOptions{Archive: res.Path, DSN: f.dsn, MediaDir: f.media + "/"})
	if err != nil {
		t.Fatalf("restore: %v", err)
	}
	if _, err := os.Stat(dbPath + "-journal"); !os.IsNotExist(err) {
		t.Errorf("stale journal left next to the restored database: %v", err)
	}
	if b, err := os.ReadFile(out.PreviousDB + "-journal"); err != nil || string(b) != "stale journal" {
		t.Errorf("journal not moved aside: %q %v", b, err)
	}
	if filepath.Dir(out.PreviousMedia) != filepath.Dir(f.media) || !strings.HasPrefix(filepath.Base(out.PreviousMedia), "media.pre-restore-") {
		t.Errorf("previous media at %s, want a sibling of %s", out.PreviousMedia, f.media)
	}
	info, err := os.Stat(f.media)
	if err != nil || info.Mode().Perm() != 0o750 {
		t.Errorf("restored media mode = %v (%v), want 0750", info.Mode().Perm(), err)
	}

	// An orphaned WAL with no database file: it must not be replayed into
	// the restored database.
	for _, s := range []string{"", "-wal", "-shm"} {
		_ = os.Remove(dbPath + s)
	}
	if err := os.WriteFile(dbPath+"-wal", []byte("orphaned wal"), 0o640); err != nil {
		t.Fatal(err)
	}
	out, err = Restore(ctx, RestoreOptions{Archive: res.Path, DSN: f.dsn, MediaDir: f.media, Now: func() time.Time { return time.Now().Add(time.Hour) }})
	if err != nil {
		t.Fatalf("second restore: %v", err)
	}
	if out.PreviousDB == "" {
		t.Error("orphaned WAL moved aside but PreviousDB is empty")
	}
	if b, err := os.ReadFile(dbPath + "-wal"); err == nil && string(b) == "orphaned wal" {
		t.Error("orphaned WAL left next to the restored database")
	}
	if n := queryInt(t, f.dsn, `SELECT COUNT(*) FROM users WHERE username = 'alice'`); n != 1 {
		t.Errorf("alice after restore: %d", n)
	}
}
