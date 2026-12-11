package router

import (
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/labstack/echo/v5"
	"gopkg.in/yaml.v3"

	"github.com/bugsbunny-25/metareel/internal/config"
	"github.com/bugsbunny-25/metareel/internal/handler"
	"github.com/bugsbunny-25/metareel/internal/openapi"
)

// undocumentedRoutes are registered on purpose without an OpenAPI operation:
// the specs and the Swagger UI pages that show them. (The single-page apps'
// static routes are only registered with UI_SERVE_STATIC, which the test
// config leaves off.)
var undocumentedRoutes = []string{
	"GET /openapi/public.yaml",
	"GET /openapi/admin.yaml",
	"GET /docs",
	"GET /docs/admin",
}

var echoParamRe = regexp.MustCompile(`:([A-Za-z0-9_]+)`)

// TestRoutesMatchOpenAPI fails when a route has no operation in public.yaml or
// admin.yaml, or an operation has no route (method, path and parameter names
// must match). The admin copies of the shared read routes
// (registerReadRoutes under /api/v1/admin) are documented once, in
// public.yaml, at their public path.
func TestRoutesMatchOpenAPI(t *testing.T) {
	documented := map[string]string{} // "METHOD /path" -> spec file
	for _, name := range []string{"public.yaml", "admin.yaml"} {
		load := openapi.SpecPublicYAML
		if name == "admin.yaml" {
			load = openapi.SpecAdminYAML
		}
		b, err := load()
		if err != nil {
			t.Fatal(err)
		}
		var doc struct {
			Paths map[string]map[string]any `yaml:"paths"`
		}
		if err := yaml.Unmarshal(b, &doc); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		for path, item := range doc.Paths {
			for method := range item {
				switch method {
				case "get", "put", "post", "delete", "patch", "head", "options", "trace":
				default:
					continue // path-level parameters, summary, ...
				}
				op := strings.ToUpper(method) + " " + path
				if prev, ok := documented[op]; ok {
					t.Errorf("%s is documented in both %s and %s", op, prev, name)
				}
				documented[op] = name
			}
		}
	}

	// The paths registerReadRoutes adds, to map their admin copies back.
	scratch := echo.New()
	registerReadRoutes(scratch.Group(""), &handler.Handler{})
	readRoutes := map[string]bool{}
	for _, r := range scratch.Router().Routes() {
		readRoutes[r.Method+" "+r.Path] = true
	}

	cfg := &config.Config{}
	cfg.MCP.Enabled = true
	e := newTestEchoWith(cfg)
	registered := map[string]bool{}
	var missing []string
	for _, r := range e.Router().Routes() {
		op := r.Method + " " + r.Path
		// Echo adds a not-found route per group; it serves no endpoint.
		if r.Method == echo.RouteNotFound || slices.Contains(undocumentedRoutes, op) {
			continue
		}
		key := r.Method + " " + echoParamRe.ReplaceAllString(r.Path, "{$1}")
		if rest, ok := strings.CutPrefix(r.Path, "/api/v1/admin"); ok && readRoutes[r.Method+" "+rest] {
			key = r.Method + " /api/v1" + echoParamRe.ReplaceAllString(rest, "{$1}")
		}
		registered[key] = true
		if _, ok := documented[key]; !ok {
			missing = append(missing, op)
		}
	}
	slices.Sort(missing)
	for _, op := range missing {
		t.Errorf("route %s has no OpenAPI operation", op)
	}

	var stale []string
	for op, file := range documented {
		if !registered[op] {
			stale = append(stale, op+" ("+file+")")
		}
	}
	slices.Sort(stale)
	for _, op := range stale {
		t.Errorf("OpenAPI operation %s has no route", op)
	}

	if len(registered) < 100 || len(documented) < 100 {
		t.Fatalf("only %d routes and %d operations found; is the test reading the right things?", len(registered), len(documented))
	}
	t.Logf("%d routes, %d operations", len(registered), len(documented))
}
