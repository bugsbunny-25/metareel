package mcpserver

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/bugsbunny-25/metareel/internal/service"
)

const initializeBody = `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"0"}}}`

func (e testEnv) httpServer(t *testing.T) *httptest.Server {
	t.Helper()
	h := e.srv.Handler()
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h.ServeHTTP(w, r.WithContext(WithClientIP(r.Context(), "192.0.2.1")))
	}))
	t.Cleanup(ts.Close)
	return ts
}

func post(t *testing.T, url string, headers map[string]string) (*http.Response, string) {
	t.Helper()
	return postBody(t, url, initializeBody, headers)
}

func postBody(t *testing.T, url, body string, headers map[string]string) (*http.Response, string) {
	t.Helper()
	req, err := http.NewRequest(http.MethodPost, url, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json, text/event-stream")
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	out, _ := io.ReadAll(res.Body)
	return res, string(out)
}

func TestAuth(t *testing.T) {
	env := newTestEnv(t)
	ts := env.httpServer(t)

	for _, tc := range []struct {
		name    string
		headers map[string]string
		want    int
	}{
		{"no key", nil, http.StatusUnauthorized},
		{"bad key", map[string]string{"Authorization": "Bearer mr_not-a-key"}, http.StatusUnauthorized},
		{"basic auth", map[string]string{"Authorization": "Basic " + env.apiKey}, http.StatusUnauthorized},
		{"session token", map[string]string{"Authorization": "Bearer " + service.SessionTokenPrefix + "abc"}, http.StatusUnauthorized},
		{"bad X-API-Key", map[string]string{"X-API-Key": "mr_nope"}, http.StatusUnauthorized},
		{"bearer key", map[string]string{"Authorization": "Bearer " + env.apiKey}, http.StatusOK},
		{"X-API-Key", map[string]string{"X-API-Key": env.apiKey}, http.StatusOK},
	} {
		res, body := post(t, ts.URL, tc.headers)
		if res.StatusCode != tc.want {
			t.Errorf("%s: status %d, want %d (%s)", tc.name, res.StatusCode, tc.want, body)
		}
		if strings.Contains(body, env.apiKey) || strings.Contains(body, "mr_not-a-key") {
			t.Errorf("%s: response echoes the key: %s", tc.name, body)
		}
		if tc.want == http.StatusUnauthorized && !strings.HasPrefix(res.Header.Get("WWW-Authenticate"), "Bearer") {
			t.Errorf("%s: WWW-Authenticate = %q", tc.name, res.Header.Get("WWW-Authenticate"))
		}
	}
}

// TestAuthCoversPromptsAndDigest: prompts and the digest sit behind the
// same API key check as every other request.
func TestAuthCoversPromptsAndDigest(t *testing.T) {
	env := newTestEnv(t)
	ts := env.httpServer(t)
	for _, body := range []string{
		`{"jsonrpc":"2.0","id":2,"method":"prompts/list","params":{}}`,
		`{"jsonrpc":"2.0","id":3,"method":"prompts/get","params":{"name":"title_report","arguments":{"title":"Heat"}}}`,
		`{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"get_digest","arguments":{}}}`,
	} {
		for name, headers := range map[string]map[string]string{
			"no key":  nil,
			"bad key": {"Authorization": "Bearer mr_not-a-key"},
		} {
			res, out := postBody(t, ts.URL, body, headers)
			if res.StatusCode != http.StatusUnauthorized || strings.Contains(out, "Heat") || strings.Contains(out, "charts") {
				t.Errorf("%s %s: status %d (%s)", name, body, res.StatusCode, out)
			}
		}
	}
}

func TestRateLimit(t *testing.T) {
	env := newTestEnv(t)
	if _, err := env.keys.UpdateSettings(context.Background(), service.UpdateSettingsInput{RateLimitPerMinute: new(1)}); err != nil {
		t.Fatal(err)
	}
	ts := env.httpServer(t)
	headers := map[string]string{"Authorization": "Bearer " + env.apiKey}
	limited := false
	for range 30 { // the burst is 10
		res, _ := post(t, ts.URL, headers)
		if res.StatusCode == http.StatusTooManyRequests {
			limited = res.Header.Get("Retry-After") != ""
			break
		}
	}
	if !limited {
		t.Fatal("never answered 429 with Retry-After")
	}
}

// bearerTransport adds the API key to every request, as an MCP client
// configured with a header does.
type bearerTransport struct{ key string }

func (b bearerTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Header.Set("Authorization", "Bearer "+b.key)
	return http.DefaultTransport.RoundTrip(r)
}

// TestStreamableClient: a real MCP client over HTTP initializes, lists the
// tools and calls one.
func TestStreamableClient(t *testing.T) {
	env := newTestEnv(t)
	ts := env.httpServer(t)
	ctx := context.Background()
	cs, err := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "v0"}, nil).Connect(ctx, &mcp.StreamableClientTransport{
		Endpoint: ts.URL, HTTPClient: &http.Client{Transport: bearerTransport{env.apiKey}},
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer cs.Close()
	if got := cs.InitializeResult().ServerInfo.Name; got != "metareel" {
		t.Errorf("server name = %q", got)
	}
	tools, err := cs.ListTools(ctx, nil)
	if err != nil || len(tools.Tools) != 15 {
		t.Fatalf("tools = %v, %v", tools, err)
	}
	prompts, err := cs.ListPrompts(ctx, nil)
	if err != nil || len(prompts.Prompts) != 4 {
		t.Fatalf("prompts = %v, %v", prompts, err)
	}
	p, err := cs.GetPrompt(ctx, &mcp.GetPromptParams{Name: "market_snapshot", Arguments: map[string]string{"country": "DE"}})
	if err != nil || len(p.Messages) != 1 {
		t.Fatalf("market_snapshot = %v, %v", p, err)
	}
	var digest service.DigestResponse
	mustCall(t, cs, "get_digest", map[string]any{"country": "DE"}, &digest)
	if len(digest.Charts) != 1 || digest.Charts[0].Top[0].Name != "Inception" {
		t.Fatalf("digest = %+v", digest.Charts)
	}
	var out getTop10Out
	mustCall(t, cs, "get_top10", map[string]any{"country": "DE", "provider": "netflix", "category": "movies"}, &out)
	if len(out.Charts) != 1 || out.Charts[0].Items[0].Name != "Inception" {
		t.Fatalf("top10 = %+v", out.Charts)
	}
}
