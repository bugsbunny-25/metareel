package handler

import (
	"net"
	"net/http"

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
func TrustForwarded(trusted []*net.IPNet) echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c *echo.Context) error {
			r := c.Request()
			if !fromTrustedProxy(r, trusted) {
				for _, h := range forwardedHeaders {
					r.Header.Del(h)
				}
			}
			return next(c)
		}
	}
}

func fromTrustedProxy(r *http.Request, trusted []*net.IPNet) bool {
	if len(trusted) == 0 {
		return false
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	ip := net.ParseIP(host)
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
