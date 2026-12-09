package handler

import (
	"errors"
	"log/slog"
	"net/http"
	"time"

	"github.com/labstack/echo/v5"
)

// Per-route time limits for requests the server-wide SERVER_READ_TIMEOUT /
// SERVER_WRITE_TIMEOUT (15 s by default) would cut off: a large upload over a
// slow phone connection, or a long export download.
const (
	// ImportUploadTimeout covers an export zip of up to
	// service.MaxImportUploadBytes (128 MB: about 18 minutes at 1 Mbit/s) and
	// its parsing.
	ImportUploadTimeout = 20 * time.Minute
	// DiscImageUploadTimeout covers a picture of up to
	// service.MaxDiscImageBytes (25 MB: about 3.5 minutes at 1 Mbit/s) and
	// its decode, resize and re-encode.
	DiscImageUploadTimeout = 10 * time.Minute
	// ExportTimeout covers streaming a rankings export (CSV or NDJSON).
	ExportTimeout = 10 * time.Minute
)

// ExtendDeadlines gives one route d to read its request body and write its
// response, from the moment the middleware runs, in place of the server's
// read and write timeouts. Put it first among a route's middleware, so it runs
// before anything reads the body.
//
// It reaches the connection through http.ResponseController, which unwraps
// Echo's Response and the Gzip and ETag writers (each has Unwrap). A writer
// that can't set deadlines (a test recorder) leaves the server's limits in
// place.
func ExtendDeadlines(d time.Duration) echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c *echo.Context) error {
			rc := http.NewResponseController(c.Response())
			deadline := time.Now().Add(d)
			if err := rc.SetReadDeadline(deadline); err != nil && !errors.Is(err, http.ErrNotSupported) {
				slog.Warn("extend read deadline", slog.String("path", c.Path()), slog.String("error", err.Error()))
			}
			if err := rc.SetWriteDeadline(deadline); err != nil && !errors.Is(err, http.ErrNotSupported) {
				slog.Warn("extend write deadline", slog.String("path", c.Path()), slog.String("error", err.Error()))
			}
			return next(c)
		}
	}
}
