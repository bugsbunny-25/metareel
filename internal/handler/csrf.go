package handler

import (
	"net/http"
	"net/url"
	"strings"

	"github.com/labstack/echo/v5"
)

// SameOriginWrites refuses requests that change data (anything but GET,
// HEAD and OPTIONS) when a browser says they come from another site: the
// admin API may be open (LAN only) or signed in with a cookie, so a web page
// a LAN user opens must not be able to send it requests (cross-site form posts and fetches
// with no preflight, e.g. a bodiless POST). Browsers mark the origin with
// Sec-Fetch-Site and Origin; clients that send neither (curl, scripts) are
// allowed. Behind a reverse proxy that rewrites Host, X-Forwarded-Host is
// compared instead. The origin's scheme must match the request's
// (effectiveScheme), so a plain-http page on the same host can't write to
// an https deployment.
func SameOriginWrites(next echo.HandlerFunc) echo.HandlerFunc {
	return func(c *echo.Context) error {
		r := c.Request()
		switch r.Method {
		case http.MethodGet, http.MethodHead, http.MethodOptions:
			return next(c)
		}
		switch r.Header.Get("Sec-Fetch-Site") {
		case "", "same-origin", "none":
		default:
			return c.JSON(http.StatusForbidden, map[string]any{"error": "cross-site requests to the admin API are not allowed"})
		}
		if origin := r.Header.Get("Origin"); origin != "" && origin != "null" {
			host := r.Host
			if fwd := forwardedValue(r.Header, "X-Forwarded-Host"); fwd != "" {
				host = fwd
			}
			// Host names compare case-insensitively; an origin is http(s).
			u, err := url.Parse(origin)
			if err != nil || !strings.EqualFold(u.Scheme, effectiveScheme(r)) || !strings.EqualFold(u.Host, host) {
				return c.JSON(http.StatusForbidden, map[string]any{"error": "cross-site requests to the admin API are not allowed"})
			}
		} else if origin == "null" {
			return c.JSON(http.StatusForbidden, map[string]any{"error": "cross-site requests to the admin API are not allowed"})
		}
		return next(c)
	}
}
