package handler

import (
	"log/slog"
	"net"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/labstack/echo/v5"
)

// forwardedHeaders are the request headers through which a reverse proxy
// describes the original request's host and scheme. Echo's Context.Scheme
// reads several of them, SameOriginWrites compares X-Forwarded-Host and
// session cookies get Secure from X-Forwarded-Proto.
var forwardedHeaders = []string{
	"X-Forwarded-Host",
	"X-Forwarded-Proto",
	"X-Forwarded-Protocol",
	"X-Forwarded-Ssl",
	"X-Url-Scheme",
	"Forwarded",
}

// TrustForwarded removes forwarded host / scheme headers from requests whose
// connecting peer is not one of the trusted proxies (SERVER_TRUSTED_PROXIES;
// none configured: from every request), so a client can't claim another
// origin to pass the same-origin check or a scheme it didn't use. Register
// it with Echo#Pre so it runs before anything reads them. X-Forwarded-For
// is handled by Echo's IP extractor, which applies the same trust list.
//
// With no proxies configured, the first request that carries any of these
// headers (or X-Forwarded-For) logs one warning per process: the server is
// probably behind a reverse proxy that isn't listed, so session cookies lose
// Secure behind a TLS proxy, and a TLS or Host-rewriting proxy gets 403 on admin
// writes and sign-in. The warning names the headers and the peer, never
// their values.
func TrustForwarded(trusted []*net.IPNet) echo.MiddlewareFunc {
	return trustForwarded(trusted, warnUntrustedForwarding)
}

func trustForwarded(trusted []*net.IPNet, warn func(headers []string, peer string)) echo.MiddlewareFunc {
	var once sync.Once
	var warned atomic.Bool // once warned, requests skip looking for the headers
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c *echo.Context) error {
			r := c.Request()
			if !fromTrustedProxy(r, trusted) {
				if len(trusted) == 0 && !warned.Load() {
					if names := presentForwardedHeaders(r.Header); len(names) > 0 {
						once.Do(func() { warn(names, peerHost(r)); warned.Store(true) })
					}
				}
				for _, h := range forwardedHeaders {
					r.Header.Del(h)
				}
			}
			return next(c)
		}
	}
}

// detectedForwardedHeaders are the headers whose presence triggers the
// warning, in canonical form (http.Header keys).
var detectedForwardedHeaders = func() []string {
	out := []string{http.CanonicalHeaderKey("X-Forwarded-For")}
	for _, h := range forwardedHeaders {
		out = append(out, http.CanonicalHeaderKey(h))
	}
	return out
}()

// presentForwardedHeaders lists which proxy headers the request carries.
func presentForwardedHeaders(h http.Header) []string {
	var names []string
	for _, name := range detectedForwardedHeaders {
		if _, ok := h[name]; ok {
			names = append(names, name)
		}
	}
	return names
}

// forwardedValue is the leftmost value of a (trusted) X-Forwarded-Host or
// X-Forwarded-Proto header: proxies that append make it a comma-separated
// list, possibly over several header lines, and the first entry describes
// the client's own request. Blank entries are skipped. Untrusted requests
// never reach here with one (TrustForwarded strips them), but a trusted
// proxy must overwrite or strip the client's own copies, or the leftmost
// value is whatever the client sent.
func forwardedValue(h http.Header, name string) string {
	for _, line := range h.Values(name) {
		for v := range strings.SplitSeq(line, ",") {
			if v = strings.TrimSpace(v); v != "" {
				return v
			}
		}
	}
	return ""
}

// effectiveScheme is the scheme the client used: https over TLS, or when a
// trusted proxy says so with X-Forwarded-Proto; http otherwise.
func effectiveScheme(r *http.Request) string {
	if r.TLS != nil || strings.EqualFold(forwardedValue(r.Header, "X-Forwarded-Proto"), "https") {
		return "https"
	}
	return "http"
}

func warnUntrustedForwarding(headers []string, peer string) {
	slog.Warn("request carries reverse-proxy headers but SERVER_TRUSTED_PROXIES is empty; "+
		"they are ignored, so behind a TLS proxy session cookies lose Secure, and a TLS proxy or one that rewrites Host "+
		"gets 403 on sign-in and admin writes. List the proxy in SERVER_TRUSTED_PROXIES (logged once)",
		"headers", headers, "peer", peer)
}

func peerHost(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func fromTrustedProxy(r *http.Request, trusted []*net.IPNet) bool {
	if len(trusted) == 0 {
		return false
	}
	ip := net.ParseIP(peerHost(r))
	if ip == nil {
		return false
	}
	for _, n := range trusted {
		if n.Contains(ip) {
			return true
		}
	}
	return false
}
