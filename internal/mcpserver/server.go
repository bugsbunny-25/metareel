// Package mcpserver serves metareel's public data to AI agents over the Model
// Context Protocol (Streamable HTTP at /mcp). It sits beside internal/handler:
// tools parse their typed input, call the service layer and return compact,
// capped results. Every tool is read-only, and callers authenticate with the
// same API keys as the public API.
package mcpserver

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/google/jsonschema-go/jsonschema"
	"github.com/modelcontextprotocol/go-sdk/auth"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/bugsbunny-25/metareel/internal/service"
)

// Path is where the router mounts the MCP endpoint.
const Path = "/mcp"

// maxOutputBytes caps one tool result (its JSON). A larger result is an
// error that asks the caller to narrow the query: an agent's context is
// better spent on a second, narrower call than on a page it can't use.
const maxOutputBytes = 256 * 1024

// Deps are the services the tools read from. Nil services disable nothing at
// registration time; a tool whose service is nil reports itself unavailable.
type Deps struct {
	Auth           *service.AuthService
	Top10          *service.Top10ReadService
	Facts          *service.TitleFactsService
	Charts         *service.ChartsService
	Overview       *service.TitleOverviewService
	Search         *service.SearchService
	Ratings        *service.RatingsService
	Releases       *service.ReleasesService
	History        *service.HistoryService
	Calendar       *service.CalendarService
	Breakouts      *service.BreakoutService
	Discover       *service.DiscoverService
	Credits        *service.CreditsService
	ReleaseWindows *service.ReleaseWindowsService
	Lists          *service.TitleListsService
	Analytics      *service.AnalyticsService
	Digest         *service.DigestService
}

// Options tune the server.
type Options struct {
	// Version is reported to clients in the initialize result.
	Version string
	// CallTimeout bounds one tool call (default 15 s, the server's write
	// timeout): the HTTP response must be written before the server cuts it.
	CallTimeout time.Duration
	Log         *slog.Logger
}

// Server is metareel's MCP server: the tools and the HTTP handler serving them.
type Server struct {
	deps Deps
	opts Options
	log  *slog.Logger
	mcp  *mcp.Server
	now  func() time.Time // prompts' default dates
}

// New builds the server and registers every tool.
func New(deps Deps, opts Options) *Server {
	if opts.CallTimeout <= 0 {
		opts.CallTimeout = 15 * time.Second
	}
	log := opts.Log
	if log == nil {
		log = slog.Default()
	}
	s := &Server{deps: deps, opts: opts, log: log, now: time.Now}
	s.mcp = mcp.NewServer(&mcp.Implementation{Name: "metareel", Title: "metareel", Version: opts.Version}, &mcp.ServerOptions{
		Instructions: instructions,
		// No Logger: the SDK would log every session; access logs come from
		// the router's request logger and tool calls from logCalls.
	})
	s.mcp.AddReceivingMiddleware(s.limitCalls)
	s.registerTools()
	s.registerPrompts()
	return s
}

// instructions tell an agent how the tools fit together.
const instructions = `metareel tracks streaming Top 10 charts (FlixPatrol, per country and service), maps titles to TMDB, IMDb and Rotten Tomatoes, and keeps ratings, availability, releases and analytics.
Titles are identified by TMDB kind (movie | tv) and TMDB id: find them with search_titles, then read details with get_title.
Countries are ISO 3166-1 alpha-2 codes (list_countries); chart providers are FlixPatrol slugs such as netflix (list_providers); JustWatch streaming services per country come from list_services.
For "what changed since X" (newsletters, weekly reports), call get_digest first: one call returns chart entries, exits, climbers, breakouts, availability changes and releases for a window; then drill down with the other tools. The prompts (weekly_top10_digest, new_on_streaming, title_report, market_snapshot) are ready-made report recipes.
Dates are YYYY-MM-DD and in UTC; FlixPatrol's chart day switches at 12:00 UTC. Lists are capped: results say when they were truncated, so narrow the query or raise limit.`

// MCP returns the underlying SDK server (for in-process clients and tests).
func (s *Server) MCP() *mcp.Server { return s.mcp }

// Handler serves the MCP endpoint over Streamable HTTP, behind API-key
// bearer authentication. Requests are stateless (no Mcp-Session-Id) and
// answered as plain JSON, so each fits within the server's request
// deadlines and any instance can serve any request.
func (s *Server) Handler() http.Handler {
	streamable := mcp.NewStreamableHTTPHandler(func(*http.Request) *mcp.Server { return s.mcp }, &mcp.StreamableHTTPOptions{
		Stateless:                    true,
		JSONResponse:                 true,
		PropagateRequestCancellation: true,
		// The DNS-rebinding guard refuses a request that reaches a loopback
		// address under another Host, which is what a reverse proxy on the
		// same machine sends. Every request here needs an API key, which a
		// rebound browser page doesn't have, so the guard adds nothing.
		DisableLocalhostProtection: true,
	})
	bearer := auth.RequireBearerToken(s.verifyToken, &auth.RequireBearerTokenOptions{
		AllowMissingExpiration: true, // API keys don't expire; they are rotated or deleted
	})
	return challenge(apiKeyHeader(bearer(rateLimited(streamable))))
}

// challenge adds `WWW-Authenticate: Bearer realm="metareel"` to a 401 that
// carries no challenge (the SDK sends one only for a rejected token, not for
// a missing one), so a client knows to send a bearer API key.
func challenge(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		next.ServeHTTP(&challengeWriter{ResponseWriter: w}, r)
	})
}

type challengeWriter struct{ http.ResponseWriter }

func (w *challengeWriter) WriteHeader(code int) {
	if code == http.StatusUnauthorized && len(w.Header().Values("WWW-Authenticate")) == 0 {
		w.Header().Set("WWW-Authenticate", `Bearer realm="metareel"`)
	}
	w.ResponseWriter.WriteHeader(code)
}

// Unwrap lets http.ResponseController reach the connection (flush, deadlines).
func (w *challengeWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

// clientIPKey carries the caller's IP (as the router resolved it, through
// trusted proxies) to the token verifier.
type clientIPKey struct{}

// WithClientIP returns ctx carrying the request's client IP, for the API key
// check's per-IP limits.
func WithClientIP(ctx context.Context, ip string) context.Context {
	return context.WithValue(ctx, clientIPKey{}, ip)
}

// Extra keys on auth.TokenInfo.
const (
	extraPrincipal   = "principal"
	extraRateLimited = "rate_limited"
)

// verifyToken checks a bearer token as a public API key. Session tokens are
// not accepted: MCP serves shared data to integrations, never a user's own.
// Errors never carry the token.
func (s *Server) verifyToken(ctx context.Context, token string, _ *http.Request) (*auth.TokenInfo, error) {
	if s.deps.Auth == nil {
		return nil, errors.New("authentication is not configured")
	}
	if strings.HasPrefix(token, service.SessionTokenPrefix) {
		return nil, auth.ErrInvalidToken
	}
	ip, _ := ctx.Value(clientIPKey{}).(string)
	p, err := s.deps.Auth.Authenticate(ctx, service.Credentials{APIKey: token, ClientIP: ip})
	switch {
	case err == nil:
		return &auth.TokenInfo{UserID: "api_key:" + strconv.FormatInt(p.ID, 10), Extra: map[string]any{extraPrincipal: p}}, nil
	case errors.Is(err, service.ErrRateLimited):
		// RequireBearerToken can only answer 401, 403, 400 or 500; let the
		// request through marked, and answer 429 in rateLimited.
		return &auth.TokenInfo{Extra: map[string]any{extraRateLimited: true}}, nil
	case service.IsUnauthorized(err):
		return nil, auth.ErrInvalidToken
	default:
		s.log.Error("mcp: checking api key failed", slog.Any("err", err))
		return nil, errors.New("authentication failed")
	}
}

// apiKeyHeader accepts the public API's X-API-Key header as well as
// "Authorization: Bearer", like the public API does.
func apiKeyHeader(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") == "" {
			if key := r.Header.Get("X-API-Key"); key != "" {
				r = r.Clone(r.Context())
				r.Header.Set("Authorization", "Bearer "+key)
			}
		}
		next.ServeHTTP(w, r)
	})
}

// rateLimited answers 429 for a key over the public API's rate limit (MCP
// requests count against the same per-key allowance).
func rateLimited(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if ti := auth.TokenInfoFromContext(r.Context()); ti != nil && ti.Extra[extraRateLimited] == true {
			w.Header().Set("Retry-After", "60")
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = w.Write([]byte(`{"error":"rate limit exceeded"}` + "\n"))
			return
		}
		next.ServeHTTP(w, r)
	})
}

// limitCalls bounds each tool call by CallTimeout and logs it (tool, key,
// duration, outcome; never arguments or the key itself), and logs each
// prompt request the same way.
func (s *Server) limitCalls(next mcp.MethodHandler) mcp.MethodHandler {
	return func(ctx context.Context, method string, req mcp.Request) (mcp.Result, error) {
		if method == "prompts/get" {
			res, err := next(ctx, method, req)
			attrs := []slog.Attr{}
			if p, ok := req.GetParams().(*mcp.GetPromptParams); ok {
				attrs = append(attrs, slog.String("prompt", p.Name))
			}
			attrs = append(attrs, principalAttrs(req)...)
			level, msg := slog.LevelInfo, "MCP_PROMPT_GET"
			if err != nil {
				level, msg = slog.LevelWarn, "MCP_PROMPT_ERROR"
				attrs = append(attrs, slog.String("error", err.Error()))
			}
			s.log.LogAttrs(ctx, level, msg, attrs...)
			return res, err
		}
		if method != "tools/call" {
			return next(ctx, method, req)
		}
		ctx, cancel := context.WithTimeout(ctx, s.opts.CallTimeout)
		defer cancel()
		start := time.Now()
		res, err := next(ctx, method, req)
		attrs := []slog.Attr{slog.Duration("latency", time.Since(start))}
		if p, ok := req.GetParams().(*mcp.CallToolParamsRaw); ok {
			attrs = append(attrs, slog.String("tool", p.Name))
		}
		attrs = append(attrs, principalAttrs(req)...)
		level, msg := slog.LevelInfo, "MCP_TOOL_CALL"
		if r, ok := res.(*mcp.CallToolResult); err != nil || (ok && r.IsError) {
			level, msg = slog.LevelWarn, "MCP_TOOL_ERROR"
			if err != nil {
				attrs = append(attrs, slog.String("error", err.Error()))
			}
		}
		s.log.LogAttrs(ctx, level, msg, attrs...)
		return res, err
	}
}

// principalAttrs names the API key a request came with (never the key itself).
func principalAttrs(req mcp.Request) []slog.Attr {
	if extra := req.GetExtra(); extra != nil && extra.TokenInfo != nil {
		if p, ok := extra.TokenInfo.Extra[extraPrincipal].(service.Principal); ok {
			return []slog.Attr{slog.Int64("api_key_id", p.ID), slog.String("api_key_name", p.Name)}
		}
	}
	return nil
}

// --- tool plumbing ----------------------------------------------------------------

// readOnly marks every tool: none of them changes anything, and calling one
// twice with the same input reads the same data.
var readOnly = &mcp.ToolAnnotations{ReadOnlyHint: true, IdempotentHint: true, OpenWorldHint: new(false)}

// addTool registers a typed tool with an input schema inferred from In, the
// given enums applied to its properties, read-only annotations, error
// mapping and the output size cap.
func addTool[In, Out any](s *Server, name, title, description string, enums map[string][]any, run func(context.Context, In) (Out, error)) {
	schema, err := jsonschema.For[In](nil)
	if err != nil {
		panic(fmt.Sprintf("mcpserver: input schema for %s: %v", name, err))
	}
	for prop, values := range enums {
		p := schema.Properties[prop]
		if p == nil {
			panic(fmt.Sprintf("mcpserver: %s has no property %q", name, prop))
		}
		if p.Items != nil && (p.Type == "array" || len(p.Types) > 0) {
			p.Items.Enum = values
		} else {
			p.Enum = values
		}
	}
	tool := &mcp.Tool{Name: name, Title: title, Description: description, InputSchema: schema, Annotations: readOnly}
	mcp.AddTool(s.mcp, tool, func(ctx context.Context, _ *mcp.CallToolRequest, in In) (*mcp.CallToolResult, Out, error) {
		out, err := run(ctx, in)
		if err != nil {
			var zero Out
			return nil, zero, s.toolError(name, err)
		}
		if b, err := json.Marshal(out); err == nil && len(b) > maxOutputBytes {
			var zero Out
			return nil, zero, fmt.Errorf("the result is too large (%d KB, at most %d KB): narrow the query (a shorter date range, a country or provider filter) or lower limit", len(b)/1024, maxOutputBytes/1024)
		}
		return nil, out, nil
	})
}

// toolError turns a service error into the message the caller sees, like the
// public API's status mapping: validation, not-found and upstream errors keep
// their (safe) text; anything else is logged and reported generically.
func (s *Server) toolError(tool string, err error) error {
	var validationErr *service.ValidationError
	switch {
	case errors.As(err, &validationErr):
		return fmt.Errorf("invalid input: %s", validationErr.Message)
	case errors.Is(err, service.ErrTitleNotFound), errors.Is(err, service.ErrTop10NotFound),
		errors.Is(err, service.ErrNoMetadata), errors.Is(err, service.ErrPersonNotFound):
		return fmt.Errorf("not found: %s", err.Error())
	case errors.Is(err, sql.ErrNoRows):
		return errors.New("not found")
	case errors.Is(err, service.ErrRatingsUnavailable), errors.Is(err, service.ErrUpstream),
		errors.Is(err, service.ErrPersonUnavailable), errors.Is(err, service.ErrCreditsUnavailable),
		errors.Is(err, service.ErrListsUnavailable):
		return fmt.Errorf("upstream unavailable: %s", err.Error())
	case errors.Is(err, context.DeadlineExceeded):
		return fmt.Errorf("timed out after %s: narrow the query", s.opts.CallTimeout)
	case errors.Is(err, errUnavailable):
		return err
	default:
		s.log.Error("mcp: tool failed", slog.String("tool", tool), slog.Any("err", err))
		return errors.New("internal error")
	}
}

// errUnavailable: a tool whose service isn't configured on this server.
var errUnavailable = errors.New("not available on this server")

// invalid is a validation error for a tool input.
func invalid(format string, args ...any) error {
	return &service.ValidationError{Message: fmt.Sprintf(format, args...)}
}

// parseDay parses an optional YYYY-MM-DD input.
func parseDay(name, raw string) (*time.Time, error) {
	if raw == "" {
		return nil, nil
	}
	d, err := time.Parse(time.DateOnly, raw)
	if err != nil {
		return nil, invalid("invalid %s %q, expected YYYY-MM-DD", name, raw)
	}
	return &d, nil
}

// parseSince parses an optional RFC 3339 time or YYYY-MM-DD date (midnight UTC).
func parseSince(raw string) (*time.Time, error) {
	if raw == "" {
		return nil, nil
	}
	if t, err := time.Parse(time.RFC3339, raw); err == nil {
		return &t, nil
	}
	if d, err := time.Parse(time.DateOnly, raw); err == nil {
		return &d, nil
	}
	return nil, invalid("invalid since %q, expected RFC 3339 (2026-10-09T12:00:00Z) or YYYY-MM-DD", raw)
}

// capList keeps the first n items of a list and reports whether it cut any.
func capList[T any](items []T, n int) ([]T, bool) {
	if n > 0 && len(items) > n {
		return items[:n], true
	}
	return items, false
}

// limitOr returns limit, or def when it is 0, refusing anything outside 1..max.
func limitOr(limit, def, max int) (int, error) {
	if limit == 0 {
		return def, nil
	}
	if limit < 0 || limit > max {
		return 0, invalid("limit must be 1-%d", max)
	}
	return limit, nil
}

// factsOptions builds chart fill options from the common chart inputs.
func factsOptions(withRatings bool, language string) (service.FactsOptions, error) {
	lang, err := service.ParseLanguage(language)
	return service.FactsOptions{Ratings: withRatings, Language: lang}, err
}

// fill adds stored TMDB facts (and ratings on request) to a chart response,
// as the public chart endpoints do.
func (s *Server) fill(ctx context.Context, out service.FactsHolder, opts service.FactsOptions) error {
	if s.deps.Facts == nil {
		return nil
	}
	return s.deps.Facts.FillWith(ctx, out, opts)
}
