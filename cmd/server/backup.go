package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"os/signal"
	"syscall"

	"github.com/bugsbunny-25/metareel/internal/config"
	"github.com/bugsbunny-25/metareel/internal/service"
	taskruntime "github.com/bugsbunny-25/metareel/internal/tasks/runtime"
)

const backupUsage = `Write a backup archive of the database and MEDIA_DIR.

Usage:
  metareel backup

The archive goes to BACKUP_DIR (default ./data/backups) as
metareel-backup-<UTC time>.tar.gz; the newest BACKUP_KEEP (default 7) are kept.
It is safe while the server runs: the database is copied in one read
transaction (VACUUM INTO) on a connection of its own. Cache tables that a job
fills again (IMDb dataset ratings, job log lines, poster colours) are left
empty in the copy. Copy the archive off the machine for a real backup.
`

const restoreUsage = `Replace the database and MEDIA_DIR with a backup archive's.

Usage:
  metareel restore <archive>

Stop the server first: the restore refuses to run while a server holds the
database (and a server won't start during a restore). The archive is unpacked
and checked before anything is replaced; the current database (with its -wal
and -shm files) and MEDIA_DIR are moved aside to *.pre-restore-<UTC time>, not
deleted. Start the server afterwards: it applies any newer migrations, and the
next imdb.ratings.import downloads the IMDb ratings again.
`

// runBackupCommand handles "metareel backup".
func runBackupCommand(cfg *config.Config, args []string, stdout io.Writer) error {
	fs := flag.NewFlagSet("backup", flag.ContinueOnError)
	fs.SetOutput(stdout)
	fs.Usage = func() { fmt.Fprint(stdout, backupUsage) }
	if err := fs.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return nil
		}
		return err
	}
	if fs.NArg() > 0 {
		return fmt.Errorf("unexpected argument %q\n\n%s", fs.Arg(0), backupUsage)
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	res, err := taskruntime.NewBackupService(log, cfg).Run(ctx, func(_, msg string) { fmt.Fprintln(stdout, msg) })
	if err != nil {
		return err
	}
	fmt.Fprintf(stdout, "Backup written: %s\n", res.Path)
	return nil
}

// runRestoreCommand handles "metareel restore <archive>".
func runRestoreCommand(cfg *config.Config, args []string, stdout io.Writer) error {
	fs := flag.NewFlagSet("restore", flag.ContinueOnError)
	fs.SetOutput(stdout)
	fs.Usage = func() { fmt.Fprint(stdout, restoreUsage) }
	if err := fs.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return nil
		}
		return err
	}
	if fs.NArg() != 1 {
		fmt.Fprint(stdout, restoreUsage)
		return errors.New("restore needs exactly one archive")
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	res, err := service.Restore(ctx, service.RestoreOptions{
		Archive: fs.Arg(0), DSN: cfg.Database.URL, MediaDir: cfg.Discs.MediaDir, MigrationsDir: cfg.Database.MigrationsDir,
	})
	if err != nil {
		var ve *service.ValidationError
		if errors.As(err, &ve) {
			return errors.New(ve.Message)
		}
		return err
	}
	m := res.Manifest
	fmt.Fprintf(stdout, "Restored the backup of %s (migration %d, %d media files).\n", m.CreatedAt.Format("2006-01-02 15:04:05 MST"), m.SchemaVersion, m.MediaFiles)
	if res.PreviousDB != "" {
		fmt.Fprintf(stdout, "The previous database is at %s (with any -wal/-shm files).\n", res.PreviousDB)
	}
	if res.PreviousMedia != "" {
		fmt.Fprintf(stdout, "The previous media are at %s.\n", res.PreviousMedia)
	}
	fmt.Fprintln(stdout, "Delete those once the restored data looks right. Start the server now.")
	return nil
}
