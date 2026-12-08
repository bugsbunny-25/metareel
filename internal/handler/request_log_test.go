package handler

import (
	"bytes"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/labstack/echo/v5"
)

func TestRedactURI(t *testing.T) {
	for _, tc := range []struct{ in, want string }{
		{"/api/v1/me/venues/nearby?lat=19.1&lon=72.9&limit=5", "/api/v1/me/venues/nearby?lat=REDACTED&limit=5&lon=REDACTED"},
		{"/api/v1/me/venues?q=pvr", "/api/v1/me/venues?q=pvr"},
		{"/api/v1/top10", "/api/v1/top10"},
		{"/x?lat=1;2", "/x?REDACTED"},
	} {
		if got := redactURI(tc.in); got != tc.want {
			t.Errorf("redactURI(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

// A 500 written by InternalError is logged at error level with its cause,
// while the client still gets only the generic message.
func TestRequestLoggerLogsInternalErrorCause(t *testing.T) {
	var buf bytes.Buffer
	e := echo.New()
	e.Logger = slog.New(slog.NewJSONHandler(&buf, nil))
	e.Use(RequestLogger())
	e.GET("/boom", func(c *echo.Context) error {
		return InternalError(c, errors.New("db: disk I/O error"))
	})
	e.GET("/ok", func(c *echo.Context) error { return c.NoContent(http.StatusNoContent) })

	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/boom", nil))
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500", rec.Code)
	}
	if body := rec.Body.String(); strings.Contains(body, "disk") || !strings.Contains(body, "internal server error") {
		t.Errorf("body = %s, want the generic message only", body)
	}
	var line map[string]any
	if err := json.Unmarshal(buf.Bytes(), &line); err != nil {
		t.Fatalf("log line: %v (%s)", err, buf.String())
	}
	if line["level"] != "ERROR" || line["msg"] != "REQUEST_ERROR" || line["error"] != "db: disk I/O error" || line["status"] != float64(500) {
		t.Errorf("log line = %v, want an ERROR REQUEST_ERROR with the cause and status 500", line)
	}

	buf.Reset()
	e.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/ok", nil))
	if !strings.Contains(buf.String(), `"msg":"REQUEST"`) || strings.Contains(buf.String(), `"error"`) {
		t.Errorf("ok request log = %s, want a plain REQUEST line", buf.String())
	}
}
