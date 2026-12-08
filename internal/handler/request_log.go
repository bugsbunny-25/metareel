package handler

import (
	"context"
	"log/slog"
	"net/http"
	"net/url"
	"strings"

	"github.com/labstack/echo/v5"
	emw "github.com/labstack/echo/v5/middleware"
)

// redactedQueryParams are query parameters whose values never reach the
// request log: a phone's position (GET /api/v1/me/venues/nearby).
var redactedQueryParams = []string{"lat", "lon"}

// causeKey is the context key under which InternalError keeps the error behind
// a 500, for RequestLogger to log.
const causeKey = "metareel.errorCause"

// InternalError answers 500 with the generic message (never the error's text)
// and records err as the cause, so the request's log line says why it failed.
func InternalError(c *echo.Context, err error) error {
	return InternalErrorMsg(c, err, "internal server error")
}

// InternalErrorMsg is InternalError with a different public message.
func InternalErrorMsg(c *echo.Context, err error, msg string) error {
	if err != nil {
		c.Set(causeKey, err)
	}
	return c.JSON(http.StatusInternalServerError, map[string]any{"error": msg})
}

// RequestLogger is echo's default request logger (same fields and messages)
// with the values of redactedQueryParams replaced in the logged URI. A request
// that ended in InternalError is logged at error level with its cause.
func RequestLogger() echo.MiddlewareFunc {
	return emw.RequestLoggerWithConfig(emw.RequestLoggerConfig{
		LogLatency:       true,
		LogRemoteIP:      true,
		LogHost:          true,
		LogMethod:        true,
		LogURI:           true,
		LogRequestID:     true,
		LogUserAgent:     true,
		LogStatus:        true,
		LogContentLength: true,
		LogResponseSize:  true,
		HandleError:      true,
		LogValuesFunc: func(c *echo.Context, v emw.RequestLoggerValues) error {
			attrs := []slog.Attr{
				slog.String("method", v.Method),
				slog.String("uri", redactURI(v.URI)),
				slog.Int("status", v.Status),
				slog.Duration("latency", v.Latency),
				slog.String("host", v.Host),
				slog.String("bytes_in", v.ContentLength),
				slog.Int64("bytes_out", v.ResponseSize),
				slog.String("user_agent", v.UserAgent),
				slog.String("remote_ip", v.RemoteIP),
				slog.String("request_id", v.RequestID),
			}
			err := v.Error
			if err == nil {
				if cause, ok := c.Get(causeKey).(error); ok {
					err = cause
				}
			}
			if err == nil {
				c.Logger().LogAttrs(context.Background(), slog.LevelInfo, "REQUEST", attrs...)
				return nil
			}
			attrs = append(attrs, slog.String("error", err.Error()))
			c.Logger().LogAttrs(context.Background(), slog.LevelError, "REQUEST_ERROR", attrs...)
			return nil
		},
	})
}

// redactURI replaces the values of redactedQueryParams in a request URI. A
// query that doesn't parse is dropped entirely rather than logged.
func redactURI(uri string) string {
	path, query, ok := strings.Cut(uri, "?")
	if !ok || query == "" {
		return uri
	}
	values, err := url.ParseQuery(query)
	if err != nil {
		return path + "?REDACTED"
	}
	changed := false
	for _, p := range redactedQueryParams {
		if _, ok := values[p]; ok {
			values[p] = []string{"REDACTED"}
			changed = true
		}
	}
	if !changed {
		return uri
	}
	return path + "?" + values.Encode()
}
