package handler

import (
	"errors"
	"io"
	"os"
	"strings"
	"testing"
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
