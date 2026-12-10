package main

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	_ "time/tzdata"

	"github.com/bugsbunny-25/metareel/internal/buildinfo"
	"github.com/bugsbunny-25/metareel/internal/config"
	"github.com/bugsbunny-25/metareel/internal/server"
)

// Stamped at build time: -ldflags "-X main.version=v1.2.3 -X main.revision=<git sha>".
var (
	version  string
	revision string
)

func main() {
	buildinfo.Set(version, revision)
	cfg, err := config.Load()
	if err != nil {
		slog.Error("config load failed", slog.Any("err", err))
		os.Exit(1)
	}

	if cmd := subcommand(os.Args[1:]); cmd != nil {
		if err := cmd(cfg, os.Args[2:]); err != nil {
			fmt.Fprintln(os.Stderr, "error:", err)
			os.Exit(1)
		}
		return
	}

	log, closeLog := newLogger(cfg.Log.Level, cfg.Log.FilePath)
	defer closeLog()
	slog.SetDefault(log)

	if err := server.Run(context.Background(), cfg, log); err != nil {
		log.Error("server failed", slog.Any("err", err))
		os.Exit(1)
	}
}

// subcommand returns the CLI command args name ("user", "backup",
// "restore"), or nil to run the server.
func subcommand(args []string) func(*config.Config, []string) error {
	if len(args) == 0 {
		return nil
	}
	switch args[0] {
	case "user":
		return func(cfg *config.Config, a []string) error { return runUserCommand(cfg, a, os.Stdin, os.Stdout) }
	case "backup":
		return func(cfg *config.Config, a []string) error { return runBackupCommand(cfg, a, os.Stdout) }
	case "restore":
		return func(cfg *config.Config, a []string) error { return runRestoreCommand(cfg, a, os.Stdout) }
	}
	return nil
}

func newLogger(level string, filePath string) (*slog.Logger, func()) {
	var lvl slog.Level
	switch strings.ToLower(level) {
	case "debug":
		lvl = slog.LevelDebug
	case "warn":
		lvl = slog.LevelWarn
	case "error":
		lvl = slog.LevelError
	default:
		lvl = slog.LevelInfo
	}

	writer := io.Writer(os.Stdout)
	closeFn := func() {}
	if strings.TrimSpace(filePath) != "" {
		if err := os.MkdirAll(filepath.Dir(filePath), 0o755); err != nil {
			slog.Error("create log directory failed", slog.String("path", filePath), slog.Any("err", err))
		} else {
			f, err := os.OpenFile(filePath, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
			if err != nil {
				slog.Error("open log file failed", slog.String("path", filePath), slog.Any("err", err))
			} else {
				writer = io.MultiWriter(os.Stdout, f)
				closeFn = func() { _ = f.Close() }
			}
		}
	}

	h := slog.NewJSONHandler(writer, &slog.HandlerOptions{Level: lvl})
	return slog.New(h), closeFn
}
