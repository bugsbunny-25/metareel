package handler

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/labstack/echo/v5"
)

// The ETag middleware keeps a handler's private caching but never lets a
// keyed response be marked cacheable by shared caches.
func TestETagCacheControl(t *testing.T) {
	for _, tc := range []struct{ set, want string }{
		{"", "private, no-cache"},
		{"private, max-age=31536000, immutable", "private, max-age=31536000, immutable"},
		{"no-store", "no-store"},
		{"public, max-age=600", "private, no-cache"},
		{"max-age=600", "private, no-cache"},
	} {
		e := echo.New()
		e.GET("/x", ETag(func(c *echo.Context) error {
			if tc.set != "" {
				c.Response().Header().Set("Cache-Control", tc.set)
			}
			return c.String(http.StatusOK, "hello")
		}))
		rec := httptest.NewRecorder()
		e.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/x", nil))
		if got := rec.Header().Get("Cache-Control"); got != tc.want {
			t.Errorf("handler set %q: Cache-Control = %q, want %q", tc.set, got, tc.want)
		}
		if hasETag := rec.Header().Get("ETag") != ""; hasETag == (tc.set == "no-store") {
			t.Errorf("handler set %q: ETag present = %v", tc.set, hasETag)
		}
	}
}

// A NoStore route behind ETag gets no ETag and never a 304.
func TestETagSkipsNoStore(t *testing.T) {
	e := echo.New()
	e.GET("/x", ETag(NoStore(func(c *echo.Context) error {
		return c.String(http.StatusOK, "secret list")
	})))
	req := httptest.NewRequest(http.MethodGet, "/x", nil)
	req.Header.Set("If-None-Match", "*")
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || rec.Body.String() != "secret list" {
		t.Fatalf("status %d body %q, want 200 with the body", rec.Code, rec.Body)
	}
	if rec.Header().Get("ETag") != "" || rec.Header().Get("Cache-Control") != "private, no-store" {
		t.Fatalf("headers = %v", rec.Header())
	}
}
