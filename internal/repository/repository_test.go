package repository

import (
	"database/sql"
	"net/url"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

// TestOpenReadOnly checks the read pool sees the writer's committed data and
// refuses writes, and that in-memory DSNs get no separate reader.
func TestOpenReadOnly(t *testing.T) {
	dsn := "file:" + filepath.Join(t.TempDir(), "r.db") + "?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)"
	w, err := Open(dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer w.Close()
	if _, err := w.Exec(`CREATE TABLE t (v INTEGER); INSERT INTO t VALUES (7)`); err != nil {
		t.Fatal(err)
	}

	r, err := OpenReadOnly(dsn, 2)
	if err != nil || r == nil {
		t.Fatalf("OpenReadOnly = %v, %v", r, err)
	}
	defer r.Close()
	var v int
	if err := r.QueryRow(`SELECT v FROM t`).Scan(&v); err != nil || v != 7 {
		t.Fatalf("read = %d, %v", v, err)
	}
	if _, err := r.Exec(`INSERT INTO t VALUES (8)`); err == nil || !strings.Contains(err.Error(), "readonly") {
		t.Fatalf("write on reader: err = %v, want readonly", err)
	}
	// A write through the writer is visible to the reader once committed.
	if _, err := w.Exec(`UPDATE t SET v = 9`); err != nil {
		t.Fatal(err)
	}
	if err := r.QueryRow(`SELECT v FROM t`).Scan(&v); err != nil || v != 9 {
		t.Fatalf("read after write = %d, %v", v, err)
	}

	for _, d := range []string{"file::memory:?cache=shared", "file:x?mode=memory"} {
		if db, err := OpenReadOnly(d, 4); db != nil || err != nil {
			t.Fatalf("OpenReadOnly(%q) = %v, %v; want nil, nil", d, db, err)
		}
	}
	if db, err := OpenReadOnly(dsn, 0); db != nil || err != nil {
		t.Fatalf("OpenReadOnly(conns=0) = %v, %v; want nil, nil", db, err)
	}
}

// The read pool stays read-only whatever DATABASE_URL says about query_only.
func TestOpenReadOnlyIgnoresQueryOnlyInDSN(t *testing.T) {
	base := "file:" + filepath.Join(t.TempDir(), "q.db") + "?_pragma=journal_mode(WAL)"
	w, err := Open(base)
	if err != nil {
		t.Fatal(err)
	}
	defer w.Close()
	if _, err := w.Exec(`CREATE TABLE t (v INTEGER)`); err != nil {
		t.Fatal(err)
	}
	for _, extra := range []string{"&_query_only=0", "&_pragma=query_only(0)", "&_pragma=query_only(0)&_query_only=false&_txlock=exclusive"} {
		r, err := OpenReadOnly(base+extra, 1)
		if err != nil || r == nil {
			t.Fatalf("%s: OpenReadOnly = %v, %v", extra, r, err)
		}
		_, err = r.Exec(`INSERT INTO t VALUES (1)`)
		r.Close()
		if err == nil || !strings.Contains(err.Error(), "readonly") {
			t.Fatalf("%s: write on reader: err = %v, want readonly", extra, err)
		}
	}
}

// TestSafeDSN: foreign keys are forced on, busy_timeout is at least the
// minimum (a longer one is kept), the writer begins IMMEDIATE unless the DSN
// says otherwise, and other parameters pass through.
func TestSafeDSN(t *testing.T) {
	cases := []struct {
		name, dsn string
		writer    bool
		want      map[string][]string
	}{
		{"default env", "file:./data/x.db?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)", true,
			map[string][]string{"_pragma": {"journal_mode(WAL)"}, "_foreign_keys": {"1"}, "_busy_timeout": {"5000"}, "_txlock": {"immediate"}}},
		{"bare path, reader", "./x.db", false,
			map[string][]string{"_foreign_keys": {"1"}, "_busy_timeout": {"5000"}, "_query_only": {"1"}}},
		{"turned off and too short", "file:x.db?_pragma=foreign_keys(0)&_fk=0&_pragma=busy_timeout(100)&_timeout=50&mode=rwc", true,
			map[string][]string{"_foreign_keys": {"1"}, "_busy_timeout": {"5000"}, "_txlock": {"immediate"}, "mode": {"rwc"}}},
		{"longer timeout kept, own txlock", "file:x.db?_pragma=busy_timeout = 30000&_pragma=Foreign_Keys=OFF&_txlock=deferred", true,
			map[string][]string{"_foreign_keys": {"1"}, "_busy_timeout": {"30000"}, "_txlock": {"deferred"}}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := SafeDSN(tc.dsn, tc.writer)
			if err != nil {
				t.Fatal(err)
			}
			base, raw, _ := strings.Cut(got, "?")
			if wantBase, _, _ := strings.Cut(tc.dsn, "?"); base != wantBase {
				t.Errorf("base = %q, want %q", base, wantBase)
			}
			q, err := url.ParseQuery(raw)
			if err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(map[string][]string(q), tc.want) {
				t.Errorf("SafeDSN(%q) query = %v, want %v", tc.dsn, q, tc.want)
			}
		})
	}
}

// TestOpenEnforcesPragmas runs the pragmas through real connections opened
// from a DSN that tries to turn them off, on the writer and the read pool.
func TestOpenEnforcesPragmas(t *testing.T) {
	dsn := "file:" + filepath.Join(t.TempDir(), "p.db") + "?_pragma=journal_mode(WAL)&_pragma=foreign_keys(0)&_pragma=busy_timeout(10)"
	w, err := Open(dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer w.Close()
	r, err := OpenReadOnly(dsn, 2)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	for name, db := range map[string]*sql.DB{"writer": w, "reader": r} {
		var fk, busy int
		if err := db.QueryRow(`PRAGMA foreign_keys`).Scan(&fk); err != nil {
			t.Fatal(err)
		}
		if err := db.QueryRow(`PRAGMA busy_timeout`).Scan(&busy); err != nil {
			t.Fatal(err)
		}
		if fk != 1 || busy != MinBusyTimeoutMS {
			t.Errorf("%s: foreign_keys = %d, busy_timeout = %d; want 1, %d", name, fk, busy, MinBusyTimeoutMS)
		}
	}
}

// TestWriterBeginsImmediate: a transaction on the writer that reads and then
// writes succeeds even when another process's connection (the CLI) writes in
// between. With a deferred BEGIN the late write would fail at once with
// SQLITE_BUSY (its snapshot is stale); with IMMEDIATE the other writer waits
// under busy_timeout instead.
func TestWriterBeginsImmediate(t *testing.T) {
	dsn := "file:" + filepath.Join(t.TempDir(), "tx.db") + "?_pragma=journal_mode(WAL)"
	server, err := Open(dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	cli, err := Open(dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer cli.Close()
	if _, err := server.Exec(`CREATE TABLE t (v INTEGER)`); err != nil {
		t.Fatal(err)
	}

	tx, err := server.Begin()
	if err != nil {
		t.Fatal(err)
	}
	var n int
	if err := tx.QueryRow(`SELECT count(*) FROM t`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	cliDone := make(chan error, 1)
	go func() {
		_, err := cli.Exec(`INSERT INTO t VALUES (1)`)
		cliDone <- err
	}()
	time.Sleep(200 * time.Millisecond) // let the CLI's write reach the lock
	if _, err := tx.Exec(`INSERT INTO t VALUES (2)`); err != nil {
		t.Fatalf("server write after CLI write: %v", err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	if err := <-cliDone; err != nil {
		t.Fatalf("CLI write: %v", err)
	}
	if err := server.QueryRow(`SELECT count(*) FROM t`).Scan(&n); err != nil || n != 2 {
		t.Fatalf("rows = %d, %v; want 2", n, err)
	}
}
