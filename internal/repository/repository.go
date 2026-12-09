// Package repository owns all database access for the application.
//
// The typed query layer lives in ./sqlc and is generated from `db/queries/*.sql`
// using https://github.com/sqlc-dev/sqlc. Regenerate it after editing queries:
//
//	make sqlc
//
// This file only wires up the `*sql.DB` handle and migrations; higher-level
// code should depend on the generated `sqlc.Queries` (or an interface that
// wraps it) rather than this package directly.
package repository

import (
	"database/sql"
	"fmt"
	"net/url"
	"strconv"
	"strings"

	"github.com/pressly/goose/v3"

	_ "modernc.org/sqlite" // registers the "sqlite" driver
)

// MinBusyTimeoutMS is the shortest busy_timeout a connection gets: how long
// SQLite waits for another connection's lock (the CLI writing while the server
// runs, a WAL checkpoint) before failing with SQLITE_BUSY.
const MinBusyTimeoutMS = 5000

// Open opens a modernc SQLite database using the provided DSN. The DSN should
// be a full `file:` URL with `_pragma=...` query params – see `.env.example`.
//
// Whatever the DSN says, every connection gets foreign_keys=1 and a
// busy_timeout of at least MinBusyTimeoutMS (see SafeDSN), and write
// transactions begin IMMEDIATE unless the DSN sets its own _txlock.
func Open(dsn string) (*sql.DB, error) {
	safe, err := SafeDSN(dsn, true)
	if err != nil {
		return nil, err
	}
	db, err := sql.Open("sqlite", safe)
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}

	// SQLite only supports a single writer at a time. Limiting to one
	// connection keeps writes serialized and avoids SQLITE_BUSY noise
	// under concurrent load; WAL mode (set via DSN pragma) handles reads.
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)

	if err := db.Ping(); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("ping sqlite: %w", err)
	}
	return db, nil
}

// OpenReadOnly opens a pool of up to conns read-only connections to the same
// database as dsn (every connection runs `PRAGMA query_only`, which nothing in
// dsn can turn off: see SafeDSN). In WAL mode
// these read alongside the single writer from Open, so API reads no longer
// queue behind job writes or each other. It returns (nil, nil) when conns < 1
// or dsn is an in-memory database (a second handle would see another DB).
func OpenReadOnly(dsn string, conns int) (*sql.DB, error) {
	if conns < 1 || strings.Contains(dsn, ":memory:") || strings.Contains(dsn, "mode=memory") {
		return nil, nil
	}
	safe, err := SafeDSN(dsn, false)
	if err != nil {
		return nil, err
	}
	db, err := sql.Open("sqlite", safe)
	if err != nil {
		return nil, fmt.Errorf("open sqlite reader: %w", err)
	}
	db.SetMaxOpenConns(conns)
	db.SetMaxIdleConns(conns)
	if err := db.Ping(); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("ping sqlite reader: %w", err)
	}
	return db, nil
}

// SafeDSN returns dsn with the settings every connection must have, however
// DATABASE_URL was written:
//
//   - foreign_keys on: any foreign_keys _pragma, _foreign_keys or _fk in the DSN
//     is replaced by _foreign_keys=1 (the driver applies it after the _pragma
//     list, so nothing can turn it back off);
//   - busy_timeout of at least MinBusyTimeoutMS: a longer one in the DSN (as a
//     _pragma, _busy_timeout or _timeout) is kept, a shorter or missing one is
//     raised, and it is written once, as _busy_timeout;
//   - for a reader (writer false), _query_only=1, replacing any query_only
//     _pragma, _query_only or _txlock in the DSN: the driver applies
//     _query_only last, so the read pool can't be made writable;
//   - for the writer, _txlock=immediate unless the DSN sets _txlock: a write
//     transaction takes the write lock at BEGIN, where SQLite honours
//     busy_timeout, instead of upgrading a read lock mid-transaction, where it
//     fails at once with SQLITE_BUSY when another process (`metareel user`)
//     has written since. The server's writer is a single connection, so in
//     process this changes nothing; readers (WAL) are never blocked by it.
//
// The rest of the DSN is passed through as it was.
func SafeDSN(dsn string, writer bool) (string, error) {
	base, rawQuery, _ := strings.Cut(dsn, "?")
	q, err := url.ParseQuery(rawQuery)
	if err != nil {
		return "", fmt.Errorf("parse DATABASE_URL query: %w", err)
	}

	busy := MinBusyTimeoutMS
	raise := func(v string) {
		if n, err := strconv.Atoi(strings.TrimSpace(v)); err == nil && n > busy {
			busy = n
		}
	}
	for _, k := range []string{"_busy_timeout", "_timeout"} {
		for _, v := range q[k] {
			raise(v)
		}
		q.Del(k)
	}
	var pragmas []string
	for _, v := range q["_pragma"] {
		name, arg := pragmaParts(v)
		switch name {
		case "foreign_keys":
			continue
		case "busy_timeout":
			raise(arg)
			continue
		case "query_only":
			if !writer {
				continue
			}
		}
		pragmas = append(pragmas, v)
	}
	q.Del("_pragma")
	for _, v := range pragmas {
		q.Add("_pragma", v)
	}
	q.Del("_fk")
	q.Set("_foreign_keys", "1")
	q.Set("_busy_timeout", strconv.Itoa(busy))
	if writer && q.Get("_txlock") == "" {
		q.Set("_txlock", "immediate")
	}
	if !writer {
		q.Del("_txlock")
		q.Set("_query_only", "1")
	}
	return base + "?" + q.Encode(), nil
}

// pragmaParts splits a _pragma value such as "busy_timeout(5000)" or
// "foreign_keys = ON" into its lower-case name and its argument.
func pragmaParts(v string) (name, arg string) {
	v = strings.TrimSpace(v)
	i := strings.IndexAny(v, "(= ")
	if i < 0 {
		return strings.ToLower(v), ""
	}
	name = strings.ToLower(v[:i])
	arg = strings.Trim(strings.TrimSpace(v[i:]), "()= ")
	return name, arg
}

// Migrate runs all pending up migrations from `migrationsDir` using Goose.
// `migrationsDir` should be a filesystem path, e.g. `db/migrations`.
func Migrate(db *sql.DB, migrationsDir string) error {
	// Goose dialect is about migration version table + SQL helpers; it is
	// independent of the Go SQL driver name (we use modernc's "sqlite").
	if err := goose.SetDialect("sqlite3"); err != nil {
		return fmt.Errorf("goose set dialect: %w", err)
	}
	if err := goose.Up(db, migrationsDir); err != nil {
		return fmt.Errorf("goose up: %w", err)
	}
	return nil
}
