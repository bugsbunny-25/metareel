package repository

import (
	"errors"
	"os"
	"strings"
)

// ErrDatabaseInUse is returned by LockDatabase when another process holds a
// conflicting lock on the database: a running server for an exclusive lock, a
// restore in progress for a shared one.
var ErrDatabaseInUse = errors.New("database in use")

// DatabasePath returns the file path of a `file:` DSN such as
// "file:./data/metareel.db?_pragma=…", or "" for an in-memory database.
func DatabasePath(dsn string) string {
	base, _, _ := strings.Cut(dsn, "?")
	if strings.Contains(base, ":memory:") || strings.Contains(dsn, "mode=memory") {
		return ""
	}
	base = strings.TrimPrefix(base, "file:")
	if strings.HasPrefix(base, "//") {
		base = strings.TrimPrefix(base, "//")
		if !strings.HasPrefix(base, "/") {
			base = "/" + base
		}
	}
	return base
}

// LockDatabase takes an advisory lock on the database's lock file
// (<db>.lock): shared for the server (any number may hold it), exclusive for a
// restore, which must not swap the file under a running server. It never
// waits: when the other kind is held it returns ErrDatabaseInUse. The lock is
// released by the returned func or when the process exits. An in-memory DSN
// needs no lock.
func LockDatabase(dsn string, exclusive bool) (func(), error) {
	path := DatabasePath(dsn)
	if path == "" {
		return func() {}, nil
	}
	f, err := os.OpenFile(path+".lock", os.O_CREATE|os.O_RDWR, 0o644)
	if err != nil {
		return nil, err
	}
	if err := flock(f, exclusive); err != nil {
		_ = f.Close()
		return nil, err
	}
	return func() { _ = f.Close() }, nil
}
