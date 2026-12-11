package router

import (
	"net/http"
	"strings"
	"testing"

	"github.com/bugsbunny-25/metareel/internal/config"
)

const mcpInitialize = `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"0"}}}`

// TestMCPNeedsAPIKey: /mcp is mounted when enabled, refuses requests without
// a valid API key (whatever the public API's require-key setting), never
// takes a user session, and answers an MCP client that sends a key.
func TestMCPNeedsAPIKey(t *testing.T) {
	cfg := &config.Config{}
	cfg.MCP.Enabled = true
	a := newAuthEnvCfg(t, false, cfg)
	headers := func(extra map[string]string) map[string]string {
		h := map[string]string{"Content-Type": "application/json", "Accept": "application/json, text/event-stream"}
		for k, v := range extra {
			h[k] = v
		}
		return h
	}
	for name, extra := range map[string]map[string]string{
		"no key":  nil,
		"bad key": {"Authorization": "Bearer mr_wrong"},
		"session": a.login(t, "alice"), // a signed-in user's cookie
	} {
		rec := a.do(http.MethodPost, "/mcp", mcpInitialize, headers(extra))
		if rec.Code != http.StatusUnauthorized {
			t.Errorf("%s: status %d, want 401 (%s)", name, rec.Code, rec.Body)
		}
		if !strings.HasPrefix(rec.Header().Get("WWW-Authenticate"), "Bearer") {
			t.Errorf("%s: WWW-Authenticate = %q", name, rec.Header().Get("WWW-Authenticate"))
		}
	}
	rec := a.do(http.MethodPost, "/mcp", mcpInitialize, headers(map[string]string{"Authorization": "Bearer " + a.apiKey}))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"name":"metareel"`) {
		t.Fatalf("with key: %d %s", rec.Code, rec.Body)
	}
	if cc := rec.Header().Get("Cache-Control"); !strings.Contains(cc, "no-cache") {
		t.Errorf("Cache-Control = %q, want no-cache", cc)
	}

	// Disabled: not routed at all.
	off := newAuthEnvCfg(t, false, &config.Config{})
	if rec := off.do(http.MethodPost, "/mcp", mcpInitialize, headers(map[string]string{"Authorization": "Bearer " + off.apiKey})); rec.Code != http.StatusNotFound && rec.Code != http.StatusMethodNotAllowed {
		t.Errorf("disabled: status %d", rec.Code)
	}
}
