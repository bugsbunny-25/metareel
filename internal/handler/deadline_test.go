package handler

import (
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"github.com/labstack/echo/v5"
	emw "github.com/labstack/echo/v5/middleware"
)

// TestExtendDeadlines runs a real server with 300 ms read/write timeouts and
// the same writer wrappers as the router (Gzip globally, ETag on the group, a
// route body limit). A body trickled in over about a second, and a response
// written after a second, succeed on routes with ExtendDeadlines and fail on
// routes without it.
func TestExtendDeadlines(t *testing.T) {
	e := echo.New()
	e.Use(emw.Gzip())
	g := e.Group("/api", ETag)
	upload := func(c *echo.Context) error {
		b, err := io.ReadAll(c.Request().Body)
		if err != nil {
			return err
		}
		return c.String(http.StatusOK, strconv.Itoa(len(b)))
	}
	slowWrite := func(c *echo.Context) error {
		time.Sleep(time.Second)
		return c.String(http.StatusOK, "done")
	}
	limit := emw.BodyLimitWithConfig(emw.BodyLimitConfig{LimitBytes: 1 << 20})
	g.POST("/upload-long", upload, ExtendDeadlines(10*time.Second), limit)
	g.POST("/upload", upload, limit)
	g.GET("/slow-long", slowWrite, ExtendDeadlines(10*time.Second))
	g.GET("/slow", slowWrite)

	srv := httptest.NewUnstartedServer(e)
	srv.Config.ReadTimeout = 300 * time.Millisecond
	srv.Config.WriteTimeout = 300 * time.Millisecond
	srv.Start()
	defer srv.Close()

	// trickle sends 10 chunks of 1 KB, 100 ms apart.
	trickle := func() io.Reader {
		pr, pw := io.Pipe()
		go func() {
			chunk := make([]byte, 1024)
			for range 10 {
				if _, err := pw.Write(chunk); err != nil {
					return
				}
				time.Sleep(100 * time.Millisecond)
			}
			_ = pw.Close()
		}()
		return pr
	}
	post := func(path string) (string, error) {
		req, err := http.NewRequest(http.MethodPost, srv.URL+path, trickle())
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Accept-Encoding", "gzip")
		return send(req)
	}
	get := func(path string) (string, error) {
		req, err := http.NewRequest(http.MethodGet, srv.URL+path, nil)
		if err != nil {
			t.Fatal(err)
		}
		return send(req)
	}

	if body, err := post("/api/upload-long"); err != nil || body != "10240" {
		t.Errorf("slow upload on extended route = %q, %v; want 10240", body, err)
	}
	if body, err := post("/api/upload"); err == nil && body == "10240" {
		t.Errorf("slow upload on normal route succeeded; want the read timeout to cut it off")
	}
	if body, err := get("/api/slow-long"); err != nil || body != "done" {
		t.Errorf("slow response on extended route = %q, %v; want done", body, err)
	}
	if body, err := get("/api/slow"); err == nil && body == "done" {
		t.Errorf("slow response on normal route succeeded; want the write timeout to cut it off")
	}
}

// send returns the body of a 200 response, or an error.
func send(req *http.Request) (string, error) {
	client := &http.Client{Transport: &http.Transport{DisableKeepAlives: true}}
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	var r io.Reader = resp.Body
	if resp.Header.Get("Content-Encoding") == "gzip" {
		if r, err = gzip.NewReader(resp.Body); err != nil {
			return "", err
		}
	}
	b, err := io.ReadAll(r)
	if err != nil {
		return "", err
	}
	if resp.StatusCode != http.StatusOK {
		return string(b), &statusError{resp.StatusCode}
	}
	return string(b), nil
}

type statusError struct{ code int }

func (e *statusError) Error() string { return "status " + strconv.Itoa(e.code) }
