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
	// Database: move the current file and its WAL / shared-memory files aside
	// together (the WAL may hold the latest writes), then the copy in.
	aside := dbPath + ".pre-restore-" + stamp
	if _, err := os.Stat(dbPath); err == nil {
		for _, suffix := range []string{"", "-wal", "-shm"} {
			if err := os.Rename(dbPath+suffix, aside+suffix); err != nil && !errors.Is(err, fs.ErrNotExist) {
				return nil, fmt.Errorf("move the current database aside: %w", err)
			}
		}
		res.PreviousDB = aside
	}
	if err := os.Rename(filepath.Join(stageDB, backupDBName), dbPath); err != nil {
		return nil, fmt.Errorf("move the restored database into place: %w", err)
	}

	mediaAside := filepath.Clean(o.MediaDir) + ".pre-restore-" + stamp
	if _, err := os.Stat(o.MediaDir); err == nil {
		if err := os.Rename(o.MediaDir, mediaAside); err != nil {
			return nil, fmt.Errorf("move the current media aside (the database is already restored; the old one is %s): %w", aside, err)
		}
		res.PreviousMedia = mediaAside
	}
	if err := os.Rename(stageMedia, o.MediaDir); err != nil {
		return nil, fmt.Errorf("move the restored media into place: %w", err)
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
	var mediaBytes int64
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
		if h.Typeflag != tar.TypeReg || name != path.Clean(name) || path.IsAbs(name) || strings.HasPrefix(name, "../") || name == ".." {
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
			if haveDB || h.Size > sizeCap(man.DBBytes) {
				return nil, &ValidationError{Message: fmt.Sprintf("database in archive is %d bytes, more than the manifest's %d allows", h.Size, man.DBBytes)}
			}
			if err := extractTo(io.LimitReader(tr, h.Size), dbDest); err != nil {
				return nil, err
			}
			haveDB = true
		case strings.HasPrefix(name, backupMediaDir+"/"):
			rel := strings.TrimPrefix(name, backupMediaDir+"/")
			mediaBytes += h.Size
			if h.Size < 0 || mediaBytes > sizeCap(man.MediaBytes) {
				return nil, &ValidationError{Message: fmt.Sprintf("media in archive are more than the manifest's %d bytes allow", man.MediaBytes)}
			}
			if err := extractTo(io.LimitReader(tr, h.Size), filepath.Join(mediaDest, filepath.FromSlash(rel))); err != nil {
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

// sizeCap is how much an archive may extract for a part the manifest says is
// n bytes: a few times n, plus slack for an empty or tiny part.
func sizeCap(n int64) int64 {
	const slack = 1 << 20
	if n < 0 {
		return slack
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
