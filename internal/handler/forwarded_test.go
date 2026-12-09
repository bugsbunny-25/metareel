package handler

import (
	"crypto/tls"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/labstack/echo/v5"
)

func TestTrustForwarded(t *testing.T) {
	_, v4, _ := net.ParseCIDR("10.0.0.0/8")
	_, v6, _ := net.ParseCIDR("fd00::/8")
	for _, tc := range []struct {
		name    string
		trusted []*net.IPNet
		remote  string
		keep    bool
	}{
		{"no proxies configured", nil, "10.0.0.5:1234", false},
		{"trusted v4 peer", []*net.IPNet{v4}, "10.0.0.5:1234", true},
		{"untrusted v4 peer", []*net.IPNet{v4}, "192.168.1.5:1234", false},
		{"trusted v6 peer", []*net.IPNet{v4, v6}, "[fd00::1]:443", true},
		{"loopback not trusted by default", []*net.IPNet{v4}, "127.0.0.1:1234", false},
		{"unparseable peer", []*net.IPNet{v4}, "garbage", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			e := echo.New()
			var got http.Header
			e.Pre(TrustForwarded(tc.trusted))
			e.GET("/", func(c *echo.Context) error {
				got = c.Request().Header.Clone()
				return c.NoContent(http.StatusOK)
			})
			req := httptest.NewRequest(http.MethodGet, "/", nil)
			req.RemoteAddr = tc.remote
			for _, h := range forwardedHeaders {
				req.Header.Set(h, "x")
			}
			req.Header.Set("X-Other", "kept")
			e.ServeHTTP(httptest.NewRecorder(), req)
			for _, h := range forwardedHeaders {
				if (got.Get(h) != "") != tc.keep {
					t.Errorf("%s present = %v, want %v", h, got.Get(h) != "", tc.keep)
				}
			}
			if got.Get("X-Other") != "kept" {
				t.Error("unrelated header removed")
			}
		})
	}
}

func TestTrustForwardedWarnsOnce(t *testing.T) {
	_, v4, _ := net.ParseCIDR("10.0.0.0/8")
	for _, tc := range []struct {
		name    string
		trusted []*net.IPNet
		headers map[string]string
		want    []string
	}{
		{"no proxies, forwarded headers", nil, map[string]string{"X-Forwarded-Proto": "https", "X-Forwarded-Host": "secret.example"}, []string{"X-Forwarded-Host", "X-Forwarded-Proto"}},
		{"no proxies, only X-Forwarded-For", nil, map[string]string{"X-Forwarded-For": "1.2.3.4"}, []string{"X-Forwarded-For"}},
		{"no proxies, plain request", nil, nil, nil},
		{"proxies configured, untrusted peer", []*net.IPNet{v4}, map[string]string{"X-Forwarded-Proto": "https"}, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var calls int
			var got []string
			var peer string
			e := echo.New()
			e.Pre(trustForwarded(tc.trusted, func(h []string, p string) { calls++; got, peer = h, p }))
			e.GET("/", func(c *echo.Context) error { return c.NoContent(http.StatusOK) })
			for range 3 {
				req := httptest.NewRequest(http.MethodGet, "/", nil)
				req.RemoteAddr = "192.168.1.5:1234"
				for k, v := range tc.headers {
					req.Header.Set(k, v)
				}
				e.ServeHTTP(httptest.NewRecorder(), req)
			}
			if tc.want == nil {
				if calls != 0 {
					t.Fatalf("warned %d times, want none", calls)
				}
				return
			}
			if calls != 1 {
				t.Fatalf("warned %d times, want once", calls)
			}
			if strings.Join(got, ",") != strings.Join(tc.want, ",") {
				t.Errorf("headers = %v, want %v", got, tc.want)
			}
			if peer != "192.168.1.5" {
				t.Errorf("peer = %q", peer)
			}
		})
	}
}

// A trusted proxy chain may append to X-Forwarded-Host / -Proto; the first
// entry is the client's request. Host names compare case-insensitively, and
// the Origin's scheme must be the request's (TLS or X-Forwarded-Proto).
func TestSameOriginWritesForwardedHost(t *testing.T) {
	for _, tc := range []struct {
		name, host, fwd, proto, origin string
		tls                            bool
		want                           int
	}{
		{"same host", "metareel.lan", "", "", "http://metareel.lan", false, http.StatusOK},
		{"host case differs", "Metareel.LAN", "", "", "http://metareel.lan", false, http.StatusOK},
		{"forwarded host", "backend:8080", "media.example.com", "https", "https://media.example.com", false, http.StatusOK},
		{"appended forwarded hosts", "backend:8080", "media.example.com, backend:8080", "https, http", "https://media.example.com", false, http.StatusOK},
		{"other origin", "backend:8080", "media.example.com", "https", "https://evil.example", false, http.StatusForbidden},
		{"non-http origin", "metareel.lan", "", "", "ftp://metareel.lan", false, http.StatusForbidden},
		{"https origin over plain http", "metareel.lan", "", "", "https://metareel.lan", false, http.StatusForbidden},
		{"http origin over TLS", "metareel.lan", "", "", "http://metareel.lan", true, http.StatusForbidden},
		{"https origin over TLS", "metareel.lan", "", "", "https://metareel.lan", true, http.StatusOK},
		{"http origin behind an https proxy", "backend:8080", "media.example.com", "https", "http://media.example.com", false, http.StatusForbidden},
		{"scheme case differs", "metareel.lan", "", "", "HTTP://metareel.lan", false, http.StatusOK},
	} {
		t.Run(tc.name, func(t *testing.T) {
			e := echo.New()
			e.POST("/", func(c *echo.Context) error { return c.NoContent(http.StatusOK) }, SameOriginWrites)
			req := httptest.NewRequest(http.MethodPost, "/", nil)
			req.Host = tc.host
			req.Header.Set("Origin", tc.origin)
			if tc.fwd != "" {
				req.Header.Set("X-Forwarded-Host", tc.fwd)
			}
			if tc.proto != "" {
				req.Header.Set("X-Forwarded-Proto", tc.proto)
			}
			if tc.tls {
				req.TLS = &tls.ConnectionState{}
			}
			rec := httptest.NewRecorder()
			e.ServeHTTP(rec, req)
			if rec.Code != tc.want {
				t.Fatalf("status = %d, want %d", rec.Code, tc.want)
			}
		})
	}
}

// forwardedValue takes the leftmost non-blank entry across every header
// line, so a blank first line (or entry) can't hide the real value.
func TestForwardedValueSkipsBlankEntries(t *testing.T) {
	for _, tc := range []struct {
		name  string
		lines []string
		want  string
	}{
		{"none", nil, ""},
		{"one", []string{"https"}, "https"},
		{"list", []string{" https , http"}, "https"},
		{"blank first line", []string{"", "https"}, "https"},
		{"blank first entry", []string{" , https"}, "https"},
		{"leftmost across lines", []string{"a.example", "b.example, c.example"}, "a.example"},
		{"all blank", []string{"", " , "}, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := http.Header{}
			for _, l := range tc.lines {
				h.Add("X-Forwarded-Proto", l)
			}
			if got := forwardedValue(h, "X-Forwarded-Proto"); got != tc.want {
				t.Fatalf("forwardedValue(%q) = %q, want %q", tc.lines, got, tc.want)
			}
		})
	}
	req := httptest.NewRequest(http.MethodPost, "/", nil)
	req.Header.Add("X-Forwarded-Proto", "")
	req.Header.Add("X-Forwarded-Proto", "https")
	if !sessionCookie(req, "s", "v", time.Time{}).Secure {
		t.Fatal("cookie not Secure when the first X-Forwarded-Proto line is blank")
	}
}

func TestSessionCookieSecureBehindProxyChain(t *testing.T) {
	req := httptest.NewRequest(http.MethodPost, "/", nil)
	req.Header.Set("X-Forwarded-Proto", "https, http")
	if !sessionCookie(req, "s", "v", time.Time{}).Secure {
		t.Fatal("cookie not Secure behind an appending TLS proxy chain")
	}
	req.Header.Set("X-Forwarded-Proto", "http")
	if sessionCookie(req, "s", "v", time.Time{}).Secure {
		t.Fatal("cookie Secure over plain HTTP")
	}
}
