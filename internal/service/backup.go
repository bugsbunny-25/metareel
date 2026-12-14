package service

import (
	"archive/tar"
	"cmp"
	"compress/gzip"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/bugsbunny-25/metareel/internal/buildinfo"
	"github.com/bugsbunny-25/metareel/internal/repository"
)

// Backups are one gzipped tar per run in BACKUP_DIR:
//
//	manifest.json   what is inside (BackupManifest)
//	metareel.db     a consistent copy of the database (VACUUM INTO) with the
//	                cache tables emptied
//	media/…         every file under MEDIA_DIR (disc pictures)
//
// The copy is taken on a connection of its own, inside one read transaction,
// so it is consistent and the server keeps reading and writing meanwhile.
const (
	backupFormat     = 1
	backupDBName     = "metareel.db"
	backupManifest   = "manifest.json"
	backupMediaDir   = "media"
	backupNamePrefix = "metareel-backup-"
	backupNameSuffix = ".tar.gz"
	backupTimeLayout = "20060102T150405Z"
)

// BackupCacheTables are emptied in the backup copy: everything in them is
// downloaded or computed again by a job, and nothing else depends on their
// rows. Everything else is kept, even when it comes from an upstream, because
// it is history that can't be fetched again (charts, rating and popularity
// history, pageviews, provider changes) or because emptying it would have side
// effects: tmdb_watch_providers is the baseline the next refresh diffs against,
// so an empty one would record (and push) every offer as newly arrived.
var BackupCacheTables = []string{
	"imdb_ratings",  // IMDb's daily dataset; imdb.ratings.import downloads it again
	"task_run_logs", // job log lines (the runs themselves are kept)
	"poster_colors", // average poster colours, recomputed on demand
}

// BackupSignedOutTables are emptied in the backup copy so an archive carries
// no live credentials: sessions (token hashes, IPs, user agents). Everyone
// signs in again after a restore; push subscriptions tied to a session go
// with it (ON DELETE CASCADE) and are registered again at the next sign-in.
var BackupSignedOutTables = []string{"sessions", "ended_sessions"}

// backupCacheImports are data_imports markers of the cache tables: without
// them the next import downloads the dataset again instead of skipping it as
// unchanged.
var backupCacheImports = []string{"imdb.ratings"}

// BackupManifest describes an archive.
type BackupManifest struct {
	Format        int       `json:"format"`
	CreatedAt     time.Time `json:"created_at"`
	AppVersion    string    `json:"app_version,omitempty"`
	SchemaVersion int64     `json:"schema_version"` // highest applied migration
	CacheTables   []string  `json:"cache_tables"`   // emptied in the copy
	ClearedTables []string  `json:"cleared_tables"` // emptied so the copy holds no sessions
	DBBytes       int64     `json:"db_bytes"`
	MediaFiles    int       `json:"media_files"`
	MediaBytes    int64     `json:"media_bytes"`
}

// BackupResult is the summary of one backup (also the job's run summary).
type BackupResult struct {
	Name     string         `json:"name"`
	Path     string         `json:"path"`
	Bytes    int64          `json:"bytes"`
	Manifest BackupManifest `json:"manifest"`
	Deleted  []string       `json:"deleted,omitempty"` // older archives removed (BACKUP_KEEP)
	Duration string         `json:"duration"`
}

// BackupFile is an archive in BACKUP_DIR.
type BackupFile struct {
	Name      string    `json:"name"`
	Bytes     int64     `json:"bytes"`
	CreatedAt time.Time `json:"created_at"`
}

// BackupService writes and lists backup archives.
type BackupService struct {
	log      *slog.Logger
	dsn      string // DATABASE_URL; the copy is taken on a connection of its own
	mediaDir string
	dir      string
	keep     int
	now      func() time.Time
}

func NewBackupService(log *slog.Logger, dsn, mediaDir, dir string, keep int) *BackupService {
	return &BackupService{log: log, dsn: dsn, mediaDir: mediaDir, dir: dir, keep: keep, now: time.Now}
}

// Dir is where archives are written.
func (s *BackupService) Dir() string { return s.dir }

var backupNameRe = regexp.MustCompile(`^metareel-backup-\d{8}T\d{6}Z(-\d+)?\.tar\.gz$`)

// ValidBackupName reports whether name is an archive name this service writes
// (and so safe to join to the backup directory).
func ValidBackupName(name string) bool { return backupNameRe.MatchString(name) }

// List returns the archives in the backup directory, newest first.
func (s *BackupService) List() ([]BackupFile, error) {
	entries, err := os.ReadDir(s.dir)
	if errors.Is(err, fs.ErrNotExist) {
		return []BackupFile{}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read backup dir: %w", err)
	}
	out := []BackupFile{}
	for _, e := range entries {
		if !e.Type().IsRegular() || !ValidBackupName(e.Name()) { // no dirs, no symlinks
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		out = append(out, BackupFile{Name: e.Name(), Bytes: info.Size(), CreatedAt: backupTime(e.Name(), info.ModTime())})
	}
	// Newest first; two archives of one second by their counter (-2, -10),
	// which a plain name sort gets wrong.
	slices.SortFunc(out, func(a, b BackupFile) int {
		if c := b.CreatedAt.Compare(a.CreatedAt); c != 0 {
			return c
		}
		return cmp.Compare(backupCounter(b.Name), backupCounter(a.Name))
	})
	return out, nil
}

// backupCounter is an archive name's same-second counter: 1 for none, 2 for
// …-2.tar.gz.
func backupCounter(name string) int {
	stamp := strings.TrimSuffix(strings.TrimPrefix(name, backupNamePrefix), backupNameSuffix)
	if _, n, ok := strings.Cut(stamp, "-"); ok {
		if i, err := strconv.Atoi(n); err == nil {
			return i
		}
	}
	return 1
}

// Open opens an archive for download. Unknown or malformed names are
// fs.ErrNotExist.
func (s *BackupService) Open(name string) (*os.File, error) {
	if !ValidBackupName(name) {
		return nil, fs.ErrNotExist
	}
	path := filepath.Join(s.dir, name)
	// Only a regular file: a symlink planted in BACKUP_DIR is not followed.
	info, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, fs.ErrNotExist
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	// The file opened must be the one checked (not swapped in between).
	if opened, err := f.Stat(); err != nil || !os.SameFile(info, opened) {
		f.Close()
		return nil, fs.ErrNotExist
	}
	return f, nil
}

func backupTime(name string, fallback time.Time) time.Time {
	stamp := strings.TrimSuffix(strings.TrimPrefix(name, backupNamePrefix), backupNameSuffix)
	stamp, _, _ = strings.Cut(stamp, "-")
	if t, err := time.Parse(backupTimeLayout, stamp); err == nil {
		return t
	}
	return fallback.UTC()
}

// Run writes a new archive, then deletes the oldest beyond BACKUP_KEEP.
func (s *BackupService) Run(ctx context.Context, runLog func(level, msg string)) (*BackupResult, error) {
	logf := func(level, format string, args ...any) {
		if runLog != nil {
			runLog(level, fmt.Sprintf(format, args...))
		}
	}
	start := s.now()
	if err := os.MkdirAll(s.dir, 0o750); err != nil {
		return nil, fmt.Errorf("create backup dir: %w", err)
	}
	// MkdirAll leaves an existing directory's mode alone: archives hold
	// password hashes, so others must not read them. Only a directory open
	// to others is changed: a group-writable mount owned by someone else
	// (chmod would fail with EPERM) is left as it is.
	if info, err := os.Stat(s.dir); err != nil {
		return nil, fmt.Errorf("backup dir: %w", err)
	} else if perm := info.Mode().Perm(); perm&0o007 != 0 {
		if err := os.Chmod(s.dir, perm&^0o007); err != nil {
			return nil, fmt.Errorf("restrict backup dir: %w", err)
		}
	}
	s.removeStaleWork()
	// Work files live in the backup directory itself, not in TMPDIR: the copy
	// is as big as the database and the archive is renamed into place.
	work, err := os.MkdirTemp(s.dir, ".backup-")
	if err != nil {
		return nil, fmt.Errorf("create work dir: %w", err)
	}
	defer os.RemoveAll(work)

	snap := filepath.Join(work, backupDBName)
	logf("info", "Copying the database")
	if err := snapshotDatabase(ctx, s.dsn, snap); err != nil {
		return nil, err
	}
	schema, err := trimSnapshot(ctx, snap)
	if err != nil {
		return nil, err
	}
	dbInfo, err := os.Stat(snap)
	if err != nil {
		return nil, err
	}
	logf("info", "Database copied: %s without the cache tables (%s)", humanBytes(dbInfo.Size()), strings.Join(BackupCacheTables, ", "))

	man := BackupManifest{
		Format: backupFormat, CreatedAt: start.UTC().Truncate(time.Second), AppVersion: buildinfo.Get().Version,
		SchemaVersion: schema, CacheTables: BackupCacheTables, ClearedTables: BackupSignedOutTables, DBBytes: dbInfo.Size(),
	}
	media, err := listMedia(s.mediaDir, s.dir)
	if err != nil {
		return nil, err
	}
	man.MediaFiles = len(media)
	for _, m := range media {
		man.MediaBytes += m.size
	}

	name, err := s.archiveName(start)
	if err != nil {
		return nil, err
	}
	partial := filepath.Join(work, name)
	if err := writeArchive(ctx, partial, man, snap, s.mediaDir, media); err != nil {
		return nil, err
	}
	final := filepath.Join(s.dir, name)
	if err := os.Rename(partial, final); err != nil {
		return nil, fmt.Errorf("move archive into place: %w", err)
	}
	info, err := os.Stat(final)
	if err != nil {
		return nil, err
	}
	logf("info", "Wrote %s (%s; %d media files)", name, humanBytes(info.Size()), man.MediaFiles)

	res := &BackupResult{Name: name, Path: final, Bytes: info.Size(), Manifest: man}
	res.Deleted, err = s.prune()
	if err != nil {
		logf("warn", "Deleting old backups failed: %v", err)
		s.log.Warn("backup prune failed", slog.Any("err", err))
	} else if len(res.Deleted) > 0 {
		logf("info", "Deleted %d older backups (BACKUP_KEEP=%d)", len(res.Deleted), s.keep)
	}
	res.Duration = s.now().Sub(start).Round(time.Millisecond).String()
	s.log.Info("backup written", slog.String("path", final), slog.Int64("bytes", info.Size()), slog.Int("media_files", man.MediaFiles))
	return res, nil
}

// archiveName names an archive by its UTC start time, with a counter when two
// start in the same second.
func (s *BackupService) archiveName(t time.Time) (string, error) {
	base := backupNamePrefix + t.UTC().Format(backupTimeLayout)
	name := base + backupNameSuffix
	for i := 2; ; i++ {
		_, err := os.Lstat(filepath.Join(s.dir, name))
		if errors.Is(err, fs.ErrNotExist) {
			return name, nil
		}
		if err != nil {
			return "", fmt.Errorf("name archive: %w", err)
		}
		name = fmt.Sprintf("%s-%d%s", base, i, backupNameSuffix)
	}
}

// staleWorkAge is how old a .backup-* work directory must be before a later
// run removes it: one left by a run that crashed or was killed.
const staleWorkAge = 2 * time.Hour

func (s *BackupService) removeStaleWork() {
	entries, err := os.ReadDir(s.dir)
	if err != nil {
		return
	}
	for _, e := range entries {
		if !e.IsDir() || !strings.HasPrefix(e.Name(), ".backup-") {
			continue
		}
		info, err := e.Info()
		if err != nil || s.now().Sub(info.ModTime()) < staleWorkAge {
			continue
		}
		if err := os.RemoveAll(filepath.Join(s.dir, e.Name())); err != nil {
			s.log.Warn("remove stale backup work dir", slog.String("dir", e.Name()), slog.Any("err", err))
		}
	}
}

// prune deletes the oldest archives beyond keep.
func (s *BackupService) prune() ([]string, error) {
	if s.keep <= 0 {
		return nil, nil
	}
	list, err := s.List()
	if err != nil || len(list) <= s.keep {
		return nil, err
	}
	var deleted []string
	for _, f := range list[s.keep:] {
		if err := os.Remove(filepath.Join(s.dir, f.Name)); err != nil {
			return deleted, err
		}
		deleted = append(deleted, f.Name)
	}
	return deleted, nil
}

// snapshotDatabase copies the database to dest with VACUUM INTO, on a
// connection of its own so the server's single writer isn't held.
func snapshotDatabase(ctx context.Context, dsn, dest string) error {
	db, err := repository.Open(dsn)
	if err != nil {
		return fmt.Errorf("open db for backup: %w", err)
	}
	defer db.Close()
	if _, err := db.ExecContext(ctx, `VACUUM INTO ?`, dest); err != nil {
		return fmt.Errorf("copy database: %w", err)
	}
	return nil
}

// trimSnapshot empties the cache tables of the copy at path, compacts it and
// returns its schema version.
func trimSnapshot(ctx context.Context, path string) (int64, error) {
	db, err := sql.Open("sqlite", "file:"+path+"?_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)")
	if err != nil {
		return 0, fmt.Errorf("open copy: %w", err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	for _, t := range append(append([]string{}, BackupCacheTables...), BackupSignedOutTables...) {
		if _, err := db.ExecContext(ctx, `DELETE FROM `+t); err != nil && !strings.Contains(err.Error(), "no such table") {
			return 0, fmt.Errorf("empty %s in copy: %w", t, err)
		}
	}
	for _, src := range backupCacheImports {
		if _, err := db.ExecContext(ctx, `DELETE FROM data_imports WHERE source = ?`, src); err != nil && !strings.Contains(err.Error(), "no such table") {
			return 0, fmt.Errorf("reset import %s in copy: %w", src, err)
		}
	}
	// A plain rollback-journal file: nothing beside it is needed to open it.
	for _, stmt := range []string{`PRAGMA journal_mode=DELETE`, `VACUUM`} {
		if _, err := db.ExecContext(ctx, stmt); err != nil {
			return 0, fmt.Errorf("compact copy: %w", err)
		}
	}
	return schemaVersion(ctx, db)
}

// schemaVersion is the highest goose migration applied to db.
func schemaVersion(ctx context.Context, db *sql.DB) (int64, error) {
	var v sql.NullInt64
	if err := db.QueryRowContext(ctx, `SELECT MAX(version_id) FROM goose_db_version WHERE is_applied = 1`).Scan(&v); err != nil {
		return 0, fmt.Errorf("read schema version: %w", err)
	}
	return v.Int64, nil
}

type mediaFile struct {
	rel  string // slash-separated, relative to MEDIA_DIR
	size int64
}

// listMedia lists the regular files under dir (none when it doesn't exist),
// leaving out skip (the backup directory, should it be inside MEDIA_DIR) and
// uploads still being written (.upload-*). dir and skip may themselves be
// symlinks (a mounted volume); symlinks and other special files inside dir
// are skipped.
func listMedia(dir, skip string) ([]mediaFile, error) {
	var out []mediaFile
	root, err := resolveDir(dir)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("list media: %w", err)
	}
	if r, err := resolveDir(skip); err == nil {
		skip = r
	} else {
		skip = filepath.Clean(skip)
	}
	err = filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			if path != root && errors.Is(err, fs.ErrNotExist) {
				return nil // deleted while the backup ran
			}
			return err
		}
		if d.IsDir() && filepath.Clean(path) == skip {
			return filepath.SkipDir
		}
		if !d.Type().IsRegular() || strings.HasPrefix(d.Name(), ".upload-") {
			return nil
		}
		info, err := d.Info()
		if errors.Is(err, fs.ErrNotExist) {
			return nil
		}
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(root, path)
		if err != nil {
			return err
		}
		out = append(out, mediaFile{rel: filepath.ToSlash(rel), size: info.Size()})
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("list media: %w", err)
	}
	return out, nil
}

// resolveDir is dir as an absolute path with symlinks resolved.
func resolveDir(dir string) (string, error) {
	abs, err := filepath.Abs(dir)
	if err != nil {
		return "", err
	}
	return filepath.EvalSymlinks(abs)
}

func writeArchive(ctx context.Context, dest string, man BackupManifest, dbPath, mediaDir string, media []mediaFile) (err error) {
	f, err := os.OpenFile(dest, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o640)
	if err != nil {
		return fmt.Errorf("create archive: %w", err)
	}
	defer func() {
		if cerr := f.Close(); err == nil && cerr != nil {
			err = cerr
		}
	}()
	gz := gzip.NewWriter(f)
	tw := tar.NewWriter(gz)

	manJSON, err := json.MarshalIndent(man, "", "  ")
	if err != nil {
		return err
	}
	if err := tw.WriteHeader(&tar.Header{Name: backupManifest, Mode: 0o640, Size: int64(len(manJSON)), ModTime: man.CreatedAt, Typeflag: tar.TypeReg}); err != nil {
		return err
	}
	if _, err := tw.Write(manJSON); err != nil {
		return err
	}
	if err := addFile(tw, dbPath, backupDBName, man.CreatedAt); err != nil {
		return err
	}
	if r, err := resolveDir(mediaDir); err == nil {
		mediaDir = r
	}
	for _, m := range media {
		if err := ctx.Err(); err != nil {
			return err
		}
		err := addFile(tw, filepath.Join(mediaDir, filepath.FromSlash(m.rel)), backupMediaDir+"/"+m.rel, time.Time{})
		if errors.Is(err, fs.ErrNotExist) {
			continue // deleted since it was listed
		}
		if err != nil {
			return err
		}
	}
	if err := tw.Close(); err != nil {
		return fmt.Errorf("finish archive: %w", err)
	}
	if err := gz.Close(); err != nil {
		return fmt.Errorf("finish archive: %w", err)
	}
	return f.Sync()
}

func addFile(tw *tar.Writer, src, name string, mod time.Time) error {
	in, err := os.Open(src)
	if err != nil {
		return fmt.Errorf("add %s: %w", name, err)
	}
	defer in.Close()
	info, err := in.Stat()
	if err != nil {
		return err
	}
	if mod.IsZero() {
		mod = info.ModTime()
	}
	if err := tw.WriteHeader(&tar.Header{Name: name, Mode: 0o640, Size: info.Size(), ModTime: mod, Typeflag: tar.TypeReg}); err != nil {
		return err
	}
	// Copy exactly the size in the header, even if the file grew meanwhile.
	if _, err := io.CopyN(tw, in, info.Size()); err != nil {
		return fmt.Errorf("add %s: %w", name, err)
	}
	return nil
}

func humanBytes(n int64) string {
	const unit = 1024
	if n < unit {
		return fmt.Sprintf("%d B", n)
	}
	div, exp := int64(unit), 0
	for m := n / unit; m >= unit; m /= unit {
		div *= unit
		exp++
	}
	return fmt.Sprintf("%.1f %ciB", float64(n)/float64(div), "KMGTPE"[exp])
}
