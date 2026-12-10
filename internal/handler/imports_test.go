package handler

import (
	"bytes"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/labstack/echo/v5"
	emw "github.com/labstack/echo/v5/middleware"
)

// An upload is spooled to a temp file (not held in memory), read back in
// place, and removed afterwards; one over the limit is refused.
func TestSpoolUpload(t *testing.T) {
	t.Setenv("TMPDIR", t.TempDir())
	body, size, done, err := spoolUpload(strings.NewReader("hello zip"), 9)
	if err != nil {
		t.Fatal(err)
	}
	f, ok := body.(*os.File)
	if !ok {
		t.Fatalf("body is %T, want a temp file", body)
	}
	got, err := io.ReadAll(io.NewSectionReader(body, 0, size))
	if err != nil || string(got) != "hello zip" {
		t.Fatalf("read back %q, %v", got, err)
	}
	done()
	if _, err := os.Stat(f.Name()); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("temp file left behind: %v", err)
	}

	if _, _, _, err := spoolUpload(strings.NewReader("hello zip!"), 9); !errors.Is(err, errUploadTooLarge) {
		t.Fatalf("over the limit: err = %v, want errUploadTooLarge", err)
	}
	if entries, _ := os.ReadDir(os.Getenv("TMPDIR")); len(entries) != 0 {
		t.Fatalf("refused upload left %d files", len(entries))
	}

	// No usable temp directory (scratch has no /tmp): read into memory.
	t.Setenv("TMPDIR", "/nonexistent-metareel-tmp")
	body, size, done, err = spoolUpload(strings.NewReader("in memory"), 9)
	if err != nil || size != 9 {
		t.Fatalf("fallback: size %d, err %v", size, err)
	}
	done()
	if _, _, _, err := spoolUpload(strings.NewReader("in memory!"), 9); !errors.Is(err, errUploadTooLarge) {
		t.Fatalf("fallback over the limit: err = %v", err)
	}
}

// A chunked upload (no Content-Length) over BodyLimit's limit fails inside
// the body reader with echo's 413 error; it must still answer 413, not 400.
func TestUploadImportChunkedOverLimit(t *testing.T) {
	t.Setenv("TMPDIR", t.TempDir())
	e := echo.New()
	h := &Handler{}
	e.POST("/imports", h.UploadImport, emw.BodyLimitWithConfig(emw.BodyLimitConfig{LimitBytes: 16}))
	req := httptest.NewRequest(http.MethodPost, "/imports", io.NopCloser(strings.NewReader(strings.Repeat("z", 64))))
	req.ContentLength = -1
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)
	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("chunked over the limit: %d %s, want 413", rec.Code, rec.Body)
	}
}

// Spooled uploads a previous process left behind are removed at startup;
// recent ones (a live upload may own them) and other files are kept.
func TestRemoveStaleImportSpools(t *testing.T) {
	dir := t.TempDir()
	now := time.Now()
	write := func(name string, age time.Duration) {
		t.Helper()
		p := filepath.Join(dir, name)
		if err := os.WriteFile(p, []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(p, now.Add(-age), now.Add(-age)); err != nil {
			t.Fatal(err)
		}
	}
	write("metareel-import-old", 2*time.Hour)
	write("metareel-import-live", 10*time.Minute)
	write("other-old", 2*time.Hour)
	if err := os.Mkdir(filepath.Join(dir, "metareel-import-dir"), 0o700); err != nil {
		t.Fatal(err)
	}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	if n := RemoveStaleImportSpools(log, dir, now); n != 1 {
		t.Fatalf("removed %d, want 1", n)
	}
	entries, _ := os.ReadDir(dir)
	var left []string
	for _, e := range entries {
		left = append(left, e.Name())
	}
	if strings.Join(left, ",") != "metareel-import-dir,metareel-import-live,other-old" {
		t.Fatalf("left %v", left)
	}
}

// Falling back to memory is logged, so a broken TMPDIR is visible.
func TestSpoolUploadFallbackWarns(t *testing.T) {
	var buf bytes.Buffer
	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&buf, nil)))
	t.Cleanup(func() { slog.SetDefault(prev) })
	t.Setenv("TMPDIR", "/nonexistent-metareel-tmp")
	_, _, done, err := spoolUpload(strings.NewReader("in memory"), 9)
	if err != nil {
		t.Fatal(err)
	}
	done()
	if !strings.Contains(buf.String(), "level=WARN") || !strings.Contains(buf.String(), "reading it into memory") {
		t.Fatalf("log = %q, want a warning", buf.String())
	}
}
