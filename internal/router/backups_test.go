package router

import (
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/bugsbunny-25/metareel/internal/config"
	"github.com/bugsbunny-25/metareel/internal/handler"
	"github.com/bugsbunny-25/metareel/internal/service"
)

// Backup archives hold password and key hashes and webhook secrets, so the
// list and the download need a signed-in admin even when the admin console is
// open without a sign-in (AUTH_REQUIRE_ADMIN_LOGIN=false).
func TestBackupsNeedAdminSession(t *testing.T) {
	dir := t.TempDir()
	const name = "metareel-backup-20261201T030000Z.tar.gz"
	if err := os.WriteFile(filepath.Join(dir, name), []byte("archive bytes"), 0o640); err != nil {
		t.Fatal(err)
	}
	for _, loginRequired := range []bool{false, true} {
		a := newAuthEnvWithHandler(t, loginRequired, &config.Config{}, func(h *handler.Handler) {
			h.Backups = service.NewBackupService(slog.New(slog.NewTextHandler(io.Discard, nil)), "", "", dir, 7)
		})
		admin, reader := a.adminLogin(t, "root"), a.adminLogin(t, "alice")
		closed := http.StatusForbidden
		if loginRequired {
			closed = http.StatusUnauthorized // AdminAuth answers first
		}
		for _, path := range []string{"/api/v1/admin/backups", "/api/v1/admin/backups/" + name} {
			for _, tc := range []struct {
				who     string
				headers map[string]string
				want    int
			}{
				{"no session", nil, closed},
				{"api key", map[string]string{"X-API-Key": a.apiKey}, closed},
				{"app session", a.login(t, "root"), closed},
				{"reader", reader, http.StatusForbidden},
				{"admin", admin, http.StatusOK},
			} {
				rec := a.do(http.MethodGet, path, "", tc.headers)
				if rec.Code != tc.want {
					t.Errorf("login required %v, %s, %s: %d, want %d", loginRequired, path, tc.who, rec.Code, tc.want)
				}
				if rec.Code == http.StatusOK && path != "/api/v1/admin/backups" && rec.Body.String() != "archive bytes" {
					t.Errorf("download body = %q", rec.Body)
				}
			}
		}
	}
}

// A backup is already gzipped: the download must not be compressed again,
// which would drop Content-Length and break resumed (Range) downloads.
func TestBackupDownloadNotGzippedTwice(t *testing.T) {
	dir := t.TempDir()
	const name = "metareel-backup-20261201T030000Z.tar.gz"
	body := strings.Repeat("archive bytes ", 200)
	if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o640); err != nil {
		t.Fatal(err)
	}
	a := newAuthEnvWithHandler(t, true, &config.Config{}, func(h *handler.Handler) {
		h.Backups = service.NewBackupService(slog.New(slog.NewTextHandler(io.Discard, nil)), "", "", dir, 7)
	})
	admin := a.adminLogin(t, "root")
	admin["Accept-Encoding"] = "gzip"
	rec := a.do(http.MethodGet, "/api/v1/admin/backups/"+name, "", admin)
	if rec.Code != http.StatusOK || rec.Body.String() != body {
		t.Fatalf("full download: %d, %d bytes", rec.Code, rec.Body.Len())
	}
	if ce := rec.Header().Get("Content-Encoding"); ce != "" {
		t.Errorf("Content-Encoding %q, want none", ce)
	}
	if cl := rec.Header().Get("Content-Length"); cl != strconv.Itoa(len(body)) {
		t.Errorf("Content-Length %q, want %d", cl, len(body))
	}
	if ct := rec.Header().Get("Content-Type"); ct != "application/gzip" {
		t.Errorf("Content-Type %q", ct)
	}
	admin["Range"] = "bytes=0-6"
	rec = a.do(http.MethodGet, "/api/v1/admin/backups/"+name, "", admin)
	if rec.Code != http.StatusPartialContent || rec.Body.String() != body[:7] {
		t.Fatalf("range: %d %q", rec.Code, rec.Body)
	}
	if ce := rec.Header().Get("Content-Encoding"); ce != "" {
		t.Errorf("range Content-Encoding %q, want none", ce)
	}
	if cr := rec.Header().Get("Content-Range"); cr != "bytes 0-6/"+strconv.Itoa(len(body)) {
		t.Errorf("Content-Range %q", cr)
	}
}
