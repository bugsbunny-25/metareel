package service

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/bugsbunny-25/metareel/internal/repository"
)

// RestoreOptions says what to restore and where.
type RestoreOptions struct {
	Archive       string // a backup archive written by BackupService
	DSN           string // DATABASE_URL: the database file to replace
	MediaDir      string // MEDIA_DIR to replace
	MigrationsDir string // to refuse archives from a newer schema
	Now           func() time.Time
}

// RestoreResult says what a restore did.
type RestoreResult struct {
	Manifest BackupManifest `json:"manifest"`
	// The data that was replaced, moved aside (not deleted); empty when there
	// was none.
	PreviousDB    string `json:"previous_db,omitempty"`
	PreviousMedia string `json:"previous_media,omitempty"`
}

// ErrServerRunning means a restore found the database in use.
var ErrServerRunning = errors.New("the server is running on this database: stop it first")

// Restore replaces the database and MEDIA_DIR with an archive's.
//
// It runs only from the CLI, with the server stopped: it takes the database's
// lock exclusively (the server holds it shared while it runs) and fails at
// once when that isn't possible. The archive is unpacked and checked next to
// the files it replaces first (manifest, schema not newer than this build,
// SQLite integrity), and only then swapped in by rename. The current files are
// moved aside to *.pre-restore-<time>, never deleted, so a restore can be
// undone by moving them back. Migrations newer than the backup run at the
// next server start.
func Restore(ctx context.Context, o RestoreOptions) (*RestoreResult, error) {
	now := time.Now
	if o.Now != nil {
		now = o.Now
	}
	dbPath := repository.DatabasePath(o.DSN)
	if dbPath == "" {
		return nil, &ValidationError{Message: "DATABASE_URL is an in-memory database; nothing to restore into"}
	}
	if strings.TrimSpace(o.MediaDir) == "" {
		return nil, &ValidationError{Message: "MEDIA_DIR is not set"}
	}
	if err := os.MkdirAll(filepath.Dir(dbPath), 0o750); err != nil {
		return nil, err
	}
	unlock, err := repository.LockDatabase(o.DSN, true)
	if errors.Is(err, repository.ErrDatabaseInUse) {
		return nil, ErrServerRunning
	}
	if err != nil {
		return nil, fmt.Errorf("lock database: %w", err)
	}
	defer unlock()

	stamp := now().UTC().Format(backupTimeLayout)
	// Staging directories sit next to what they replace, so the final step is
	// a rename on the same file system.
	stageDB, err := os.MkdirTemp(filepath.Dir(dbPath), ".restore-")
	if err != nil {
		return nil, fmt.Errorf("create staging dir: %w", err)
	}
	defer os.RemoveAll(stageDB)
	mediaParent := filepath.Dir(filepath.Clean(o.MediaDir))
	if err := os.MkdirAll(mediaParent, 0o750); err != nil {
		return nil, err
	}
	stageMedia, err := os.MkdirTemp(mediaParent, ".restore-media-")
	if err != nil {
		return nil, fmt.Errorf("create staging dir: %w", err)
	}
	defer os.RemoveAll(stageMedia)

	man, err := unpackArchive(ctx, o.Archive, filepath.Join(stageDB, backupDBName), stageMedia)
	if err != nil {
		return nil, err
	}
	if man.Format != backupFormat {
		return nil, &ValidationError{Message: fmt.Sprintf("unsupported backup format %d", man.Format)}
	}
	if o.MigrationsDir != "" {
		latest, err := latestMigration(o.MigrationsDir)
		if err != nil {
			return nil, err
		}
		if man.SchemaVersion > latest {
			return nil, &ValidationError{Message: fmt.Sprintf("the backup's schema (migration %d) is newer than this build's (%d): restore it with the version that made it (%s) or newer", man.SchemaVersion, latest, man.AppVersion)}
		}
	}
	if err := checkSnapshot(ctx, filepath.Join(stageDB, backupDBName), man.SchemaVersion); err != nil {
		return nil, err
	}

	res := &RestoreResult{Manifest: *man}
	mediaDir := filepath.Clean(o.MediaDir)
	// The staged media came from MkdirTemp (0700); give it the mode a
	// normal MEDIA_DIR has before it takes that place.
	if err := os.Chmod(stageMedia, 0o750); err != nil {
		return nil, err
	}

	// Database: move the current file and its WAL / shared-memory / rollback
	// journal aside together (the WAL may hold the latest writes; a leftover
	// journal or WAL would be replayed into the restored file), even when
	// the database file itself is missing. Then the copy goes in.
	aside := dbPath + ".pre-restore-" + stamp
	var moved []string // suffixes moved aside, to put back on failure
	putBack := func() {
		for _, suffix := range moved {
			_ = os.Rename(aside+suffix, dbPath+suffix)
		}
	}
	for _, suffix := range []string{"", "-wal", "-shm", "-journal"} {
		err := os.Rename(dbPath+suffix, aside+suffix)
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err != nil {
			putBack()
			return nil, fmt.Errorf("move the current database aside (%s to %s): %w", dbPath+suffix, aside+suffix, err)
		}
		moved = append(moved, suffix)
	}
	if len(moved) > 0 {
		res.PreviousDB = aside
	}
	if err := os.Rename(filepath.Join(stageDB, backupDBName), dbPath); err != nil {
		putBack()
		return nil, fmt.Errorf("move the restored database into place: %w", err)
	}
	// undoDB takes the restored database out again and puts the old one
	// back, best effort, when the media step fails.
	undoDB := func() string {
		if err := os.Rename(dbPath, filepath.Join(stageDB, backupDBName)); err != nil {
			return fmt.Sprintf("the database is restored and could not be rolled back (the old one is %s)", aside)
		}
		putBack()
		return "the database was rolled back"
	}

	mediaAside := mediaDir + ".pre-restore-" + stamp
	if _, err := os.Lstat(mediaDir); err == nil {
		if err := os.Rename(mediaDir, mediaAside); err != nil {
			return nil, fmt.Errorf("move the current media aside (%s to %s; %s): %w", mediaDir, mediaAside, undoDB(), err)
		}
		res.PreviousMedia = mediaAside
	}
	if err := os.Rename(stageMedia, mediaDir); err != nil {
		msg := ""
		if res.PreviousMedia != "" {
			if rerr := os.Rename(mediaAside, mediaDir); rerr != nil {
				msg = fmt.Sprintf("the old media are still at %s; ", mediaAside)
			}
		}
		return nil, fmt.Errorf("move the restored media into place (%s%s): %w", msg, undoDB(), err)
	}
	return res, nil
}

// unpackArchive extracts the database to dbDest and media files under
// mediaDest and returns the manifest. Only regular files with clean relative
// names are accepted.
func unpackArchive(ctx context.Context, archive, dbDest, mediaDest string) (*BackupManifest, error) {
	f, err := os.Open(archive)
	if err != nil {
		return nil, fmt.Errorf("open archive: %w", err)
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return nil, &ValidationError{Message: fmt.Sprintf("%s is not a metareel backup (gzip: %v)", archive, err)}
	}
	defer gz.Close()
	tr := tar.NewReader(gz)
	var man *BackupManifest
	haveDB := false
	var mediaBytes, mediaFiles int64
	mediaRoot := filepath.Clean(mediaDest) + string(filepath.Separator)
	for {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		h, err := tr.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, &ValidationError{Message: fmt.Sprintf("read archive: %v", err)}
		}
		name := h.Name
		if h.Typeflag == tar.TypeDir {
			continue
		}
		if h.Typeflag != tar.TypeReg || h.Size < 0 || strings.Contains(name, "\\") || name != path.Clean(name) || path.IsAbs(name) || strings.HasPrefix(name, "../") || name == ".." {
			return nil, &ValidationError{Message: fmt.Sprintf("unexpected entry %q in archive", name)}
		}
		// The manifest comes first: everything after it is held to the sizes
		// it states, so a crafted archive can't fill the disk.
		if man == nil && name != backupManifest {
			return nil, &ValidationError{Message: fmt.Sprintf("%s is not a metareel backup (%q before the manifest)", archive, name)}
		}
		switch {
		case name == backupManifest:
			if man != nil {
				return nil, &ValidationError{Message: "archive has two manifests"}
			}
			var m BackupManifest
			if err := json.NewDecoder(io.LimitReader(tr, 1<<20)).Decode(&m); err != nil {
				return nil, &ValidationError{Message: fmt.Sprintf("read manifest: %v", err)}
			}
			man = &m
		case name == backupDBName:
			if haveDB {
				return nil, &ValidationError{Message: "archive has two databases"}
			}
			if h.Size > sizeCap(man.DBBytes, maxRestoreDBBytes) {
				return nil, &ValidationError{Message: fmt.Sprintf("database in archive is %d bytes, more than the manifest's %d allows", h.Size, man.DBBytes)}
			}
			if err := extractTo(io.LimitReader(tr, h.Size), dbDest); err != nil {
				return nil, err
			}
			haveDB = true
		case strings.HasPrefix(name, backupMediaDir+"/"):
			rel := strings.TrimPrefix(name, backupMediaDir+"/")
			// Checked as a difference, so the running sum can't overflow.
			if h.Size > sizeCap(man.MediaBytes, maxRestoreMediaBytes)-mediaBytes {
				return nil, &ValidationError{Message: fmt.Sprintf("media in archive are more than the manifest's %d bytes allow", man.MediaBytes)}
			}
			mediaBytes += h.Size
			if mediaFiles++; mediaFiles > maxRestoreMediaFiles {
				return nil, &ValidationError{Message: fmt.Sprintf("archive has more than %d media files", maxRestoreMediaFiles)}
			}
			dest := filepath.Join(mediaDest, filepath.FromSlash(rel))
			if !strings.HasPrefix(dest, mediaRoot) {
				return nil, &ValidationError{Message: fmt.Sprintf("unexpected entry %q in archive", name)}
			}
			if err := extractTo(io.LimitReader(tr, h.Size), dest); err != nil {
				return nil, err
			}
		default:
			return nil, &ValidationError{Message: fmt.Sprintf("unexpected entry %q in archive", name)}
		}
	}
	if man == nil || !haveDB {
		return nil, &ValidationError{Message: fmt.Sprintf("%s is not a metareel backup (no manifest or database)", archive)}
	}
	return man, nil
}

// Hard limits on what a restore extracts, whatever the manifest says: a
// crafted manifest can't claim room to fill the disk. Variables for tests.
var (
	maxRestoreDBBytes    int64 = 64 << 30
	maxRestoreMediaBytes int64 = 256 << 30
	maxRestoreMediaFiles int64 = 1_000_000
)

// sizeCap is how much an archive may extract for a part the manifest says is
// n bytes: a few times n, plus slack for an empty or tiny part, never more
// than hard.
func sizeCap(n, hard int64) int64 {
	const slack = 1 << 20
	if n < 0 {
		return min(slack, hard)
	}
	if n > (hard-slack)/4 { // 4n+slack would pass hard (or overflow)
		return hard
	}
	return 4*n + slack
}

func extractTo(r io.Reader, dest string) error {
	if err := os.MkdirAll(filepath.Dir(dest), 0o750); err != nil {
		return err
	}
	out, err := os.OpenFile(dest, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o640)
	if err != nil {
		return fmt.Errorf("extract %s: %w", dest, err)
	}
	if _, err := io.Copy(out, r); err != nil {
		_ = out.Close()
		return fmt.Errorf("extract %s: %w", dest, err)
	}
	return out.Close()
}

// checkSnapshot opens the unpacked database and checks it before it replaces
// the current one.
func checkSnapshot(ctx context.Context, p string, wantSchema int64) error {
	db, err := sql.Open("sqlite", "file:"+p+"?_pragma=busy_timeout(5000)")
	if err != nil {
		return err
	}
	defer db.Close()
	var res string
	if err := db.QueryRowContext(ctx, `PRAGMA quick_check`).Scan(&res); err != nil {
		return &ValidationError{Message: fmt.Sprintf("the backup's database can't be read: %v", err)}
	}
	if res != "ok" {
		return &ValidationError{Message: "the backup's database is damaged: " + res}
	}
	got, err := schemaVersion(ctx, db)
	if err != nil {
		return &ValidationError{Message: err.Error()}
	}
	if got != wantSchema {
		return &ValidationError{Message: fmt.Sprintf("the backup's database is at migration %d but its manifest says %d", got, wantSchema)}
	}
	return nil
}

// latestMigration is the highest migration number in dir (000046_x.sql → 46).
func latestMigration(dir string) (int64, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return 0, fmt.Errorf("read migrations: %w", err)
	}
	var max int64
	for _, e := range entries {
		num, _, ok := strings.Cut(e.Name(), "_")
		if !ok || !strings.HasSuffix(e.Name(), ".sql") {
			continue
		}
		if n, err := strconv.ParseInt(num, 10, 64); err == nil && n > max {
			max = n
		}
	}
	return max, nil
}
