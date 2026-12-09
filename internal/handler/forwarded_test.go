package handler

import (
	"net"
	"net/http"
	"net/http/httptest"
	"testing"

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
