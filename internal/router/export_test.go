package router

import (
	"archive/zip"
	"bytes"
	"io"
	"net/http"
	"strings"
	"testing"
)

// The personal export is the caller's own data only, never cached, and needs
// a signed-in user.
func TestExportMine(t *testing.T) {
	a := newTrackingEnv(t)
	alice := a.login(t, "alice")
	bob := a.login(t, "bob")
	if rec := a.do(http.MethodPost, "/api/v1/me/watches",
		`{"tmdb_kind":"movie","tmdb_id":"27205","ended_at":"2026-11-10T01:30:00Z","rating":9,"notes":"alice-secret-note","tags":["alice-tag"]}`, alice); rec.Code != http.StatusCreated {
		t.Fatalf("log watch: %d %s", rec.Code, rec.Body)
	}

	if rec := a.do(http.MethodGet, "/api/v1/me/export", "", nil); rec.Code != http.StatusUnauthorized {
		t.Errorf("no session: %d, want 401", rec.Code)
	}
	if rec := a.do(http.MethodGet, "/api/v1/me/export", "", map[string]string{"X-API-Key": a.apiKey}); rec.Code == http.StatusOK {
		t.Errorf("API key: %d, want a refusal (keys are not users)", rec.Code)
	}
	if rec := a.do(http.MethodGet, "/api/v1/me/export?format=xml", "", alice); rec.Code != http.StatusBadRequest {
		t.Errorf("bad format: %d, want 400", rec.Code)
	}

	rec := a.do(http.MethodGet, "/api/v1/me/export", "", alice)
	if rec.Code != http.StatusOK {
		t.Fatalf("alice json: %d %s", rec.Code, rec.Body)
	}
	if !strings.Contains(rec.Body.String(), "alice-secret-note") {
		t.Error("alice's export lacks her watch")
	}
	h := rec.Header()
	if !strings.Contains(h.Get("Cache-Control"), "no-store") || h.Get("ETag") != "" {
		t.Errorf("caching headers: Cache-Control %q, ETag %q", h.Get("Cache-Control"), h.Get("ETag"))
	}
	if cd := h.Get("Content-Disposition"); !strings.HasPrefix(cd, `attachment; filename="metareel-alice-`) || !strings.HasSuffix(cd, `.json"`) {
		t.Errorf("Content-Disposition %q", cd)
	}

	for _, format := range []string{"json", "csv", "letterboxd"} {
		rec := a.do(http.MethodGet, "/api/v1/me/export?format="+format, "", bob)
		if rec.Code != http.StatusOK {
			t.Fatalf("bob %s: %d %s", format, rec.Code, rec.Body)
		}
		text := rec.Body.String()
		if format != "json" {
			zr, err := zip.NewReader(bytes.NewReader(rec.Body.Bytes()), int64(rec.Body.Len()))
			if err != nil {
				t.Fatalf("bob %s: not a zip: %v", format, err)
			}
			text = ""
			for _, f := range zr.File {
				rc, _ := f.Open()
				b, _ := io.ReadAll(rc)
				rc.Close()
				text += string(b)
			}
		}
		if strings.Contains(text, "alice-secret-note") || strings.Contains(text, "alice-tag") || strings.Contains(text, "27205") {
			t.Errorf("bob's %s export holds alice's data", format)
		}
	}
}

// The zip exports are already compressed, so Gzip leaves them alone; the JSON
// one is gzipped and its Vary keeps both Accept-Encoding and the caller.
func TestExportCompression(t *testing.T) {
	a := newTrackingEnv(t)
	alice := a.login(t, "alice")
	alice["Accept-Encoding"] = "gzip"
	for _, format := range []string{"csv", "letterboxd"} {
		rec := a.do(http.MethodGet, "/api/v1/me/export?format="+format, "", alice)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s: %d", format, rec.Code)
		}
		if ce := rec.Header().Get("Content-Encoding"); ce != "" {
			t.Errorf("%s: Content-Encoding %q, want none", format, ce)
		}
		if _, err := zip.NewReader(bytes.NewReader(rec.Body.Bytes()), int64(rec.Body.Len())); err != nil {
			t.Errorf("%s: not a plain zip: %v", format, err)
		}
	}
	rec := a.do(http.MethodGet, "/api/v1/me/export?format=json", "", alice)
	if rec.Header().Get("Content-Encoding") != "gzip" {
		t.Errorf("json: Content-Encoding %q, want gzip", rec.Header().Get("Content-Encoding"))
	}
	vary := strings.Join(rec.Header().Values("Vary"), ", ")
	for _, want := range []string{"Accept-Encoding", "Cookie"} {
		if !strings.Contains(vary, want) {
			t.Errorf("Vary %q lacks %s", vary, want)
		}
	}
}
