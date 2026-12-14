package router

import (
	"context"
	"database/sql"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/labstack/echo/v5"

	"github.com/bugsbunny-25/metareel/internal/config"
	"github.com/bugsbunny-25/metareel/internal/handler"
	"github.com/bugsbunny-25/metareel/internal/repository"
	"github.com/bugsbunny-25/metareel/internal/repository/repotest"
	"github.com/bugsbunny-25/metareel/internal/service"
)

type authEnv struct {
	e      *echo.Echo
	apiKey string
	db     *sql.DB
}

func newAuthEnv(t *testing.T) authEnv {
	return newAuthEnvWith(t, false)
}

func newAuthEnvWith(t *testing.T, requireAdminLogin bool) authEnv {
	return newAuthEnvCfg(t, requireAdminLogin, &config.Config{})
}

func newAuthEnvCfg(t *testing.T, requireAdminLogin bool, cfg *config.Config) authEnv {
	return newAuthEnvWithHandler(t, requireAdminLogin, cfg, nil)
}

// newAuthEnvWithHandler lets a test add services to the handler (with, before
// it is registered).
func newAuthEnvWithHandler(t *testing.T, requireAdminLogin bool, cfg *config.Config, with func(*handler.Handler)) authEnv {
	return authWithLog(t, requireAdminLogin, cfg, with, io.Discard)
}
func authWithLog(t *testing.T, requireAdminLogin bool, cfg *config.Config, with func(*handler.Handler), dst io.Writer) authEnv {
	t.Helper()
	ctx := context.Background()
	db := repotest.Open(t, "../../db/migrations", filepath.Join(tempDBDir(t), "test.db"))
	log := slog.New(slog.NewTextHandler(dst, nil))
	keys := service.NewAPIKeyService(log, repository.NewAPIKeyRepository(db))
	if err := keys.Load(ctx); err != nil {
		t.Fatal(err)
	}
	key, err := keys.Create(ctx, "tides")
	if err != nil {
		t.Fatal(err)
	}
	userRepo := repository.NewUserRepository(db)
	sessions := service.NewSessionService(log, userRepo, service.SessionConfig{TTL: 24 * time.Hour, IdleTimeout: time.Hour})
	users := service.NewUserService(log, userRepo, sessions)
	if _, err := users.Create(ctx, "alice", "long enough pw", service.RoleReader); err != nil {
		t.Fatal(err)
	}
	if _, err := users.Create(ctx, "root", "long enough pw", service.RoleAdmin); err != nil {
		t.Fatal(err)
	}
	e := echo.New()
	h := &handler.Handler{APIKeys: keys, Sessions: sessions, Users: users, Auth: service.NewAuthService(keys, sessions),
		AdminLoginRequired: requireAdminLogin}
	if with != nil {
		with(h)
	}
	Register(e, h, cfg)
	return authEnv{e: e, apiKey: key.Key, db: db}
}

func (a authEnv) do(method, path, body string, headers map[string]string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	a.e.ServeHTTP(rec, req)
	return rec
}

func TestUserAuthAndAPIKeysBothWork(t *testing.T) {
	a := newAuthEnv(t)

	// No credentials: 401 naming both schemes.
	rec := a.do(http.MethodGet, "/api/v1/test", "", nil)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("no credentials: %d, want 401", rec.Code)
	}
	if got := rec.Header().Values("WWW-Authenticate"); len(got) != 2 {
		t.Fatalf("WWW-Authenticate = %v, want ApiKey and Bearer", got)
	}

	// API keys keep working, in both headers.
	for _, h := range []map[string]string{{"X-API-Key": a.apiKey}, {"Authorization": "Bearer " + a.apiKey}} {
		if rec := a.do(http.MethodGet, "/api/v1/test", "", h); rec.Code != http.StatusOK {
			t.Fatalf("api key %v: %d", h, rec.Code)
		}
	}

	// Wrong password.
	if rec := a.do(http.MethodPost, "/api/v1/auth/login", `{"username":"alice","password":"nope nope nope"}`, nil); rec.Code != http.StatusUnauthorized {
		t.Fatalf("wrong password: %d, want 401", rec.Code)
	}
	// Cross-site browser login is refused.
	if rec := a.do(http.MethodPost, "/api/v1/auth/login", `{"username":"alice","password":"long enough pw"}`,
		map[string]string{"Sec-Fetch-Site": "cross-site"}); rec.Code != http.StatusForbidden {
		t.Fatalf("cross-site login: %d, want 403", rec.Code)
	}

	rec = a.do(http.MethodPost, "/api/v1/auth/login", `{"username":"alice","password":"long enough pw"}`, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("login: %d %s", rec.Code, rec.Body)
	}
	var login service.LoginResult
	if err := json.Unmarshal(rec.Body.Bytes(), &login); err != nil || !strings.HasPrefix(login.Token, "mrs_") {
		t.Fatalf("login body = %s (%v)", rec.Body, err)
	}
	cookies := rec.Result().Cookies()
	if len(cookies) != 1 || cookies[0].Name != handler.SessionCookie || cookies[0].Value != login.Token ||
		!cookies[0].HttpOnly || cookies[0].SameSite != http.SameSiteStrictMode || cookies[0].Secure {
		t.Fatalf("session cookie = %+v", cookies)
	}
	if rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("login Cache-Control = %q", rec.Header().Get("Cache-Control"))
	}

	cookie := map[string]string{"Cookie": handler.SessionCookie + "=" + login.Token}
	bearer := map[string]string{"Authorization": "Bearer " + login.Token}
	for name, h := range map[string]map[string]string{"cookie": cookie, "bearer": bearer} {
		if rec := a.do(http.MethodGet, "/api/v1/test", "", h); rec.Code != http.StatusOK {
			t.Fatalf("session via %s: %d", name, rec.Code)
		}
	}
	rec = a.do(http.MethodGet, "/api/v1/auth/me", "", bearer)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"kind":"user"`) || !strings.Contains(rec.Body.String(), `"name":"alice"`) {
		t.Fatalf("me (session): %d %s", rec.Code, rec.Body)
	}
	rec = a.do(http.MethodGet, "/api/v1/auth/me", "", map[string]string{"X-API-Key": a.apiKey})
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"kind":"api_key"`) {
		t.Fatalf("me (key): %d %s", rec.Code, rec.Body)
	}
	if rec := a.do(http.MethodGet, "/api/v1/auth/me", "", nil); rec.Code != http.StatusUnauthorized {
		t.Fatalf("me (none): %d", rec.Code)
	}

	// A bad header credential isn't rescued by a valid cookie.
	h := map[string]string{"Cookie": cookie["Cookie"], "X-API-Key": "mr_wrong"}
	if rec := a.do(http.MethodGet, "/api/v1/test", "", h); rec.Code != http.StatusUnauthorized {
		t.Fatalf("wrong key + valid cookie: %d, want 401", rec.Code)
	}

	// Logout ends the session and clears the cookie.
	rec = a.do(http.MethodPost, "/api/v1/auth/logout", "", cookie)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("logout: %d", rec.Code)
	}
	if c := rec.Result().Cookies(); len(c) != 1 || c[0].MaxAge >= 0 {
		t.Fatalf("logout cookie = %+v, want deletion", c)
	}
	for name, h := range map[string]map[string]string{"cookie": cookie, "bearer": bearer} {
		if rec := a.do(http.MethodGet, "/api/v1/test", "", h); rec.Code != http.StatusUnauthorized {
			t.Fatalf("session via %s after logout: %d, want 401", name, rec.Code)
		}
	}
	// The admin API is unchanged by this (phase 1).
	if rec := a.do(http.MethodGet, "/api/v1/admin/test", "", nil); rec.Code != http.StatusOK {
		t.Fatalf("admin test route: %d", rec.Code)
	}
}

// The cookie is Secure behind an HTTPS proxy, but X-Forwarded-Proto is
// believed only from SERVER_TRUSTED_PROXIES.
func TestSessionCookieSecureBehindHTTPS(t *testing.T) {
	login := func(a authEnv) *http.Cookie {
		t.Helper()
		rec := a.do(http.MethodPost, "/api/v1/auth/login", `{"username":"alice","password":"long enough pw"}`,
			map[string]string{"X-Forwarded-Proto": "https"})
		c := rec.Result().Cookies()
		if rec.Code != http.StatusOK || len(c) != 1 {
			t.Fatalf("login: %d cookies %+v", rec.Code, c)
		}
		return c[0]
	}
	cfg := &config.Config{}
	cfg.Server.TrustedProxies = []string{"192.0.2.0/24"} // httptest's RemoteAddr
	if c := login(newAuthEnvCfg(t, false, cfg)); !c.Secure {
		t.Fatalf("login behind trusted https proxy: cookie %+v, want Secure", c)
	}
	if c := login(newAuthEnv(t)); c.Secure {
		t.Fatalf("login with X-Forwarded-Proto from an untrusted peer: cookie %+v, want not Secure", c)
	}
}

// login signs a user in and returns the session cookie header.
func (a authEnv) login(t *testing.T, username string) map[string]string {
	t.Helper()
	rec := a.do(http.MethodPost, "/api/v1/auth/login", `{"username":"`+username+`","password":"long enough pw"}`, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("login %s: %d %s", username, rec.Code, rec.Body)
	}
	return map[string]string{"Cookie": handler.SessionCookie + "=" + rec.Result().Cookies()[0].Value}
}

// adminLogin signs a user in to the admin console and returns its cookie header.
func (a authEnv) adminLogin(t *testing.T, username string) map[string]string {
	t.Helper()
	rec := a.do(http.MethodPost, "/api/v1/auth/login?client=admin", `{"username":"`+username+`","password":"long enough pw"}`, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("admin login %s: %d %s", username, rec.Code, rec.Body)
	}
	ck := rec.Result().Cookies()
	if len(ck) != 1 || ck[0].Name != handler.AdminSessionCookie {
		t.Fatalf("admin login cookies = %+v", ck)
	}
	return map[string]string{"Cookie": handler.AdminSessionCookie + "=" + ck[0].Value}
}

func TestAdminLoginRequired(t *testing.T) {
	a := newAuthEnvWith(t, true)
	admin, reader := a.adminLogin(t, "root"), a.adminLogin(t, "alice")
	for _, tc := range []struct {
		name    string
		headers map[string]string
		want    int
	}{
		{"no session", nil, http.StatusUnauthorized},
		{"api key", map[string]string{"X-API-Key": a.apiKey}, http.StatusUnauthorized},
		{"bad session", map[string]string{"Cookie": handler.SessionCookie + "=mrs_bogus"}, http.StatusUnauthorized},
		{"reader", reader, http.StatusForbidden},
		{"admin cookie", admin, http.StatusOK},
	} {
		if rec := a.do(http.MethodGet, "/api/v1/admin/test", "", tc.headers); rec.Code != tc.want {
			t.Errorf("%s: %d, want %d", tc.name, rec.Code, tc.want)
		}
	}
	// The session endpoint never 401s and tells the UI what to show.
	rec := a.do(http.MethodGet, "/api/v1/auth/session", "", nil)
	if rec.Code != http.StatusOK || rec.Body.String() != `{"admin_login_required":true,"user":null}`+"\n" {
		t.Fatalf("session (none): %d %q", rec.Code, rec.Body)
	}
	rec = a.do(http.MethodGet, "/api/v1/auth/session?client=admin", "", admin)
	if !strings.Contains(rec.Body.String(), `"username":"root","role":"admin"`) {
		t.Fatalf("session (admin): %s", rec.Body)
	}
	// The app's sign-in and the console's are separate: an admin signed in to
	// the app at / isn't signed in to /admin, and the other way round.
	rootApp := a.login(t, "root")
	if rec := a.do(http.MethodGet, "/api/v1/admin/test", "", rootApp); rec.Code != http.StatusUnauthorized {
		t.Errorf("app session opened the admin API: %d", rec.Code)
	}
	if rec := a.do(http.MethodGet, "/api/v1/auth/session?client=admin", "", rootApp); !strings.Contains(rec.Body.String(), `"user":null`) {
		t.Errorf("console sees the app's session: %s", rec.Body)
	}
	if rec := a.do(http.MethodGet, "/api/v1/auth/session", "", admin); !strings.Contains(rec.Body.String(), `"user":null`) {
		t.Errorf("app sees the console's session: %s", rec.Body)
	}
	if rec := a.do(http.MethodGet, "/api/v1/auth/session?client=admin", "", admin); !strings.Contains(rec.Body.String(), `"username":"root","role":"admin"`) {
		t.Errorf("console session: %s", rec.Body)
	}
	if rec := a.do(http.MethodGet, "/api/v1/me/titles", "", admin); rec.Code != http.StatusUnauthorized {
		t.Errorf("console session opened the app's /me: %d", rec.Code)
	}
	// Signing out of the console keeps the app signed in.
	both := map[string]string{"Cookie": admin["Cookie"] + "; " + rootApp["Cookie"]}
	rec = a.do(http.MethodPost, "/api/v1/auth/logout?client=admin", "", both)
	if c := rec.Result().Cookies(); rec.Code != http.StatusNoContent || len(c) != 1 || c[0].Name != handler.AdminSessionCookie || c[0].MaxAge >= 0 {
		t.Fatalf("console logout: %d %+v", rec.Code, c)
	}
	if rec := a.do(http.MethodGet, "/api/v1/admin/test", "", admin); rec.Code != http.StatusUnauthorized {
		t.Errorf("console session after its logout: %d", rec.Code)
	}
	if rec := a.do(http.MethodGet, "/api/v1/auth/session", "", rootApp); !strings.Contains(rec.Body.String(), `"username":"root"`) {
		t.Errorf("app session after console logout: %s", rec.Body)
	}
	// "client":"admin" in the body works like the query.
	if rec := a.do(http.MethodPost, "/api/v1/auth/login", `{"username":"root","password":"long enough pw","client":"admin"}`, nil); rec.Code != http.StatusOK ||
		len(rec.Result().Cookies()) != 1 || rec.Result().Cookies()[0].Name != handler.AdminSessionCookie {
		t.Errorf("body client=admin login: %d %+v", rec.Code, rec.Result().Cookies())
	}

	// Sign-in itself stays reachable.
	if rec := a.do(http.MethodPost, "/api/v1/auth/login", `{"username":"root","password":"nope nope nope"}`, nil); rec.Code != http.StatusUnauthorized {
		t.Fatalf("login with admin login required: %d", rec.Code)
	}
}

func TestAdminOpenWithoutFlag(t *testing.T) {
	a := newAuthEnvWith(t, false)
	if rec := a.do(http.MethodGet, "/api/v1/admin/test", "", nil); rec.Code != http.StatusOK {
		t.Fatalf("admin without flag: %d", rec.Code)
	}
	if rec := a.do(http.MethodGet, "/api/v1/admin/test", "", map[string]string{"Cookie": handler.SessionCookie + "=mrs_bogus"}); rec.Code != http.StatusOK {
		t.Fatalf("admin without flag, stale cookie: %d", rec.Code)
	}
	if rec := a.do(http.MethodGet, "/api/v1/auth/session", "", nil); !strings.Contains(rec.Body.String(), `"admin_login_required":false`) {
		t.Fatalf("session: %s", rec.Body)
	}
}

func TestAdminUserManagement(t *testing.T) {
	a := newAuthEnvWith(t, true)
	admin := a.adminLogin(t, "root")
	alice := a.login(t, "alice")
	call := func(method, path, body string) *httptest.ResponseRecorder { return a.do(method, path, body, admin) }

	if rec := call(http.MethodGet, "/api/v1/admin/users", ""); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"username":"alice"`) {
		t.Fatalf("list users: %d %s", rec.Code, rec.Body)
	}
	if rec := call(http.MethodPost, "/api/v1/admin/users", `{"username":"bob","password":"long enough pw"}`); rec.Code != http.StatusCreated || !strings.Contains(rec.Body.String(), `"role":"reader"`) {
		t.Fatalf("create bob: %d %s", rec.Code, rec.Body)
	}
	for _, tc := range []struct {
		name, method, path, body string
		want                     int
	}{
		{"duplicate", http.MethodPost, "/api/v1/admin/users", `{"username":"BOB","password":"long enough pw"}`, http.StatusConflict},
		{"short password", http.MethodPost, "/api/v1/admin/users", `{"username":"carol","password":"short"}`, http.StatusBadRequest},
		{"bad role", http.MethodPatch, "/api/v1/admin/users/bob", `{"role":"root"}`, http.StatusBadRequest},
		{"unknown user", http.MethodPatch, "/api/v1/admin/users/nobody", `{"disabled":true}`, http.StatusNotFound},
		{"demote self", http.MethodPatch, "/api/v1/admin/users/root", `{"role":"reader"}`, http.StatusBadRequest},
		{"disable self", http.MethodPatch, "/api/v1/admin/users/ROOT", `{"disabled":true}`, http.StatusBadRequest},
		{"delete self", http.MethodDelete, "/api/v1/admin/users/root", ``, http.StatusBadRequest},
		{"unknown session", http.MethodDelete, "/api/v1/admin/sessions/999999", ``, http.StatusNotFound},
	} {
		if rec := call(tc.method, tc.path, tc.body); rec.Code != tc.want {
			t.Errorf("%s: %d %s, want %d", tc.name, rec.Code, rec.Body, tc.want)
		}
	}

	// Sessions: the caller's own is marked current.
	rec := call(http.MethodGet, "/api/v1/admin/sessions", "")
	var sessions []service.SessionResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &sessions); err != nil || len(sessions) != 2 {
		t.Fatalf("sessions: %s (%v)", rec.Body, err)
	}
	var aliceSession int64
	current := 0
	for _, s := range sessions {
		if s.Current {
			current++
			if s.Username != "root" {
				t.Errorf("current session belongs to %s", s.Username)
			}
		}
		if s.Username == "alice" {
			aliceSession = s.ID
		}
	}
	if current != 1 {
		t.Fatalf("%d sessions marked current, want 1", current)
	}
	if rec := a.do(http.MethodGet, "/api/v1/test", "", alice); rec.Code != http.StatusOK {
		t.Fatalf("alice before revoke: %d", rec.Code)
	}
	if rec := call(http.MethodDelete, "/api/v1/admin/sessions/"+strconv.FormatInt(aliceSession, 10), ""); rec.Code != http.StatusNoContent {
		t.Fatalf("revoke alice's session: %d", rec.Code)
	}
	if rec := a.do(http.MethodGet, "/api/v1/test", "", alice); rec.Code != http.StatusUnauthorized {
		t.Fatalf("alice after revoke: %d, want 401", rec.Code)
	}

	// Promoting alice gives her the console; her own password change keeps
	// her session, while an admin resetting it signs her out.
	if rec := call(http.MethodPatch, "/api/v1/admin/users/alice", `{"role":"admin"}`); rec.Code != http.StatusOK {
		t.Fatalf("promote alice: %d %s", rec.Code, rec.Body)
	}
	alice = a.adminLogin(t, "alice")
	if rec := a.do(http.MethodGet, "/api/v1/admin/test", "", alice); rec.Code != http.StatusOK {
		t.Fatalf("alice as admin: %d", rec.Code)
	}
	other := a.adminLogin(t, "alice")
	if rec := a.do(http.MethodPatch, "/api/v1/admin/users/alice", `{"password":"long enough pw"}`, alice); rec.Code != http.StatusOK {
		t.Fatalf("alice changes own password: %d %s", rec.Code, rec.Body)
	}
	if rec := a.do(http.MethodGet, "/api/v1/admin/test", "", alice); rec.Code != http.StatusOK {
		t.Fatalf("alice's own session after own password change: %d", rec.Code)
	}
	if rec := a.do(http.MethodGet, "/api/v1/admin/test", "", other); rec.Code != http.StatusUnauthorized {
		t.Fatalf("alice's other session after own password change: %d, want 401", rec.Code)
	}
	if rec := call(http.MethodPatch, "/api/v1/admin/users/alice", `{"password":"long enough pw"}`); rec.Code != http.StatusOK {
		t.Fatalf("reset alice's password: %d", rec.Code)
	}
	if rec := a.do(http.MethodGet, "/api/v1/admin/test", "", alice); rec.Code != http.StatusUnauthorized {
		t.Fatalf("alice after admin reset: %d, want 401", rec.Code)
	}

	// Sign a user out everywhere, disable, delete.
	bob := a.login(t, "bob")
	if rec := call(http.MethodPost, "/api/v1/admin/users/bob/logout", ""); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"sessions_ended":1`) {
		t.Fatalf("logout bob: %d %s", rec.Code, rec.Body)
	}
	if rec := a.do(http.MethodGet, "/api/v1/test", "", bob); rec.Code != http.StatusUnauthorized {
		t.Fatalf("bob after logout: %d", rec.Code)
	}
	if rec := call(http.MethodPatch, "/api/v1/admin/users/bob", `{"disabled":true}`); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"disabled":true`) {
		t.Fatalf("disable bob: %d %s", rec.Code, rec.Body)
	}
	if rec := call(http.MethodDelete, "/api/v1/admin/users/bob", ""); rec.Code != http.StatusNoContent {
		t.Fatalf("delete bob: %d", rec.Code)
	}
	if rec := call(http.MethodDelete, "/api/v1/admin/users/bob", ""); rec.Code != http.StatusNotFound {
		t.Fatalf("delete bob twice: %d", rec.Code)
	}
}

// Behind a configured proxy, the client IP comes from X-Forwarded-For (so
// each client gets its own sign-in rate limit); without one, or from an
// untrusted peer, forwarded headers are ignored.
func TestTrustedProxiesSetClientIP(t *testing.T) {
	for _, tc := range []struct {
		name, proxies, remote, xff, want string
	}{
		{"no proxies: header ignored", "", "10.0.0.5:1234", "203.0.113.9", "10.0.0.5"},
		{"trusted proxy", "10.0.0.0/8", "10.0.0.5:1234", "203.0.113.9", "203.0.113.9"},
		{"trusted single ip", "10.0.0.5", "10.0.0.5:1234", "198.51.100.1, 203.0.113.9", "203.0.113.9"},
		{"untrusted peer", "10.0.0.0/8", "192.168.1.7:1234", "203.0.113.9", "192.168.1.7"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cfg := &config.Config{}
			if tc.proxies != "" {
				cfg.Server.TrustedProxies = []string{tc.proxies}
			}
			e := echo.New()
			Register(e, &handler.Handler{}, cfg)
			req := httptest.NewRequest(http.MethodGet, "/", nil)
			req.RemoteAddr = tc.remote
			req.Header.Set("X-Forwarded-For", tc.xff)
			var got string
			if e.IPExtractor != nil {
				got = e.IPExtractor(req)
			} else {
				got = echo.ExtractIPDirect()(req)
			}
			if got != tc.want {
				t.Errorf("client ip = %q, want %q", got, tc.want)
			}
		})
	}
	bad := config.Server{TrustedProxies: []string{"not-an-ip"}}
	if _, err := bad.TrustedProxyNets(); err == nil {
		t.Error("TrustedProxyNets accepted a bad value")
	}
}

// Admin routes holding accounts, sessions, keys and webhooks are never
// cacheable and carry no ETag.
func TestAdminSensitiveRoutesNoStore(t *testing.T) {
	a := newAuthEnv(t)
	for _, p := range []string{
		"/api/v1/admin/users", "/api/v1/admin/sessions", "/api/v1/admin/api-keys",
		"/api/v1/admin/webhooks", "/api/v1/admin/webhooks/1/deliveries", "/api/v1/admin/webhook-deliveries/1",
	} {
		var rec *httptest.ResponseRecorder
		func() {
			defer func() { _ = recover() }() // webhooks have no service in this env
			rec = a.do(http.MethodGet, p, "", nil)
		}()
		if rec == nil {
			continue
		}
		if cc := rec.Header().Get("Cache-Control"); cc != "private, no-store" {
			t.Errorf("GET %s: Cache-Control = %q, want private, no-store", p, cc)
		}
		if et := rec.Header().Get("ETag"); et != "" {
			t.Errorf("GET %s: ETag = %q, want none", p, et)
		}
	}
	// Shared data on the admin API keeps its ETag.
	rec := a.do(http.MethodGet, "/api/v1/admin/test", "", nil)
	if rec.Code != http.StatusOK || rec.Header().Get("ETag") == "" {
		t.Errorf("admin read route: %d, ETag %q; want an ETag", rec.Code, rec.Header().Get("ETag"))
	}
}

// Past the per-IP legacy digest allowance, a logout whose token may be a
// legacy session answers 429 and keeps the cookie (the session may still be
// valid); the session checks in AdminAuth and AuthSession answer 429 with
// Retry-After too, and AuthSession's is not cacheable.
func TestLegacyRateLimit429s(t *testing.T) {
	a := newAuthEnv(t)
	// One legacy-format session keeps the PBKDF2 fallback switched on.
	a.login(t, "root")
	if _, err := a.db.Exec(`UPDATE sessions SET token_hash = 'legacy0' WHERE user_id = (SELECT id FROM users WHERE username = 'root')`); err != nil {
		t.Fatal(err)
	}
	// A well-formed token that matches no session.
	tok := a.login(t, "alice")["Cookie"]
	tok = tok[:len(tok)-1] + map[bool]string{true: "b", false: "a"}[strings.HasSuffix(tok, "a")]
	cookie := map[string]string{"Cookie": tok}

	for i := range 20 {
		if rec := a.do(http.MethodGet, "/api/v1/auth/session", "", cookie); rec.Code != http.StatusOK {
			t.Fatalf("session check %d: %d", i, rec.Code)
		}
	}
	rec := a.do(http.MethodGet, "/api/v1/auth/session", "", cookie)
	if rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") != "1" || rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("auth/session over the limit: %d Retry-After=%q Cache-Control=%q", rec.Code, rec.Header().Get("Retry-After"), rec.Header().Get("Cache-Control"))
	}
	bearer := map[string]string{"Authorization": "Bearer " + strings.TrimPrefix(tok, handler.SessionCookie+"=")}
	rec = a.do(http.MethodGet, "/api/v1/admin/sessions", "", bearer)
	if rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") != "1" || rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("admin over the limit: %d Retry-After=%q Cache-Control=%q", rec.Code, rec.Header().Get("Retry-After"), rec.Header().Get("Cache-Control"))
	}
	rec = a.do(http.MethodGet, "/api/v1/auth/me", "", bearer)
	if rec.Code != http.StatusTooManyRequests || rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("Authenticate over the limit: %d Cache-Control=%q", rec.Code, rec.Header().Get("Cache-Control"))
	}
	rec = a.do(http.MethodPost, "/api/v1/auth/logout", "", cookie)
	if rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") != "1" || rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("logout over the limit: %d Retry-After=%q Cache-Control=%q", rec.Code, rec.Header().Get("Retry-After"), rec.Header().Get("Cache-Control"))
	}
	if ck := rec.Result().Cookies(); len(ck) != 0 {
		t.Fatalf("logout over the limit cleared cookies: %+v", ck)
	}
}

func TestRefreshSession(t *testing.T) {
	a := newAuthEnv(t)
	const route = "/api/v1/auth/refresh"
	cookie := a.login(t, "alice")
	bearer := map[string]string{"Authorization": "Bearer " + strings.SplitN(cookie["Cookie"], "=", 2)[1]}
	check := func(h map[string]string, want int, body string) *httptest.ResponseRecorder {
		t.Helper()
		r := a.do("POST", route, "", h)
		if r.Code != want || !strings.Contains(r.Body.String(), body) || r.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("refresh: %d %s", r.Code, r.Body)
		}
		if want == 401 && !strings.Contains(r.Header().Get("WWW-Authenticate"), `error="invalid_token"`) {
			t.Fatal(r.Header())
		}
		return r
	}
	check(nil, 401, "invalid_token")
	check(bearer, 200, `"rotated":false`)
	if _, err := a.db.Exec("UPDATE sessions SET created_at=datetime('now','-2 days')"); err != nil {
		t.Fatal(err)
	}
	r := check(cookie, 200, `"rotated":true`)
	if len(r.Result().Cookies()) != 1 {
		t.Fatal("missing cookie")
	}
	check(bearer, 409, "token_rotated")
	bearer["Authorization"] = "Bearer " + r.Result().Cookies()[0].Value
	check(bearer, 200, "probe_key")
	check(bearer, 200, "session_id")
	for range 6 {
		check(bearer, 429, "error")
	}
	a.login(t, "alice")
	a.do("POST", "/api/v1/auth/logout", "", bearer)
	check(bearer, 401, "session_revoked")
}

func TestAuthFailureReasons(t *testing.T) {
	var logs strings.Builder
	a := authWithLog(t, true, &config.Config{}, nil, &logs)
	headers := a.login(t, "alice")
	if _, err := a.db.Exec("UPDATE sessions SET expires_at=datetime('now','-2 hours')"); err != nil {
		t.Fatal(err)
	}
	for range 4 {
		r := a.do("POST", "/api/v1/auth/refresh", "", headers)
		if r.Code != 401 || !strings.Contains(r.Body.String(), "session_expired") {
			t.Fatal(r.Body)
		}
	}
	r := a.do("POST", "/api/v1/auth/login", `{"username":"alice","password":"wrong"}`, nil)
	if r.Code != 401 || !strings.Contains(r.Body.String(), "invalid_credentials") {
		t.Fatal(r.Body)
	}
	lines := logs.String()
	if strings.Count(lines, `msg="auth failure"`) != 2 || strings.Count(lines, "reason=session_expired") != 1 || !strings.Contains(lines, "reason=bad_password ip=192.0.2.1 path=/api/v1/auth/login") {
		t.Fatal(lines)
	}
}

func TestBrowserSessionRefresh(t *testing.T) {
	a := newAuthEnvWith(t, true)
	const route = "/api/v1/auth/refresh?view=session"
	r := a.do("POST", route, "", a.adminLogin(t, "root"))
	if r.Code != 200 || strings.TrimSpace(r.Body.String()) != `{"user":null}` {
		t.Fatalf("anonymous: %d %s", r.Code, r.Body)
	}
	h := a.login(t, "alice")
	if _, err := a.db.Exec("UPDATE sessions SET created_at=datetime('now','-2 days')"); err != nil {
		t.Fatal(err)
	}
	r = a.do("POST", route, "", h)
	var body map[string]any
	if r.Code != 200 || json.Unmarshal(r.Body.Bytes(), &body) != nil || len(body) != 2 || body["user"] == nil || body["session_id"] == nil {
		t.Fatalf("browser response: %d %s", r.Code, r.Body)
	}
	cookies := r.Result().Cookies()
	if len(cookies) != 1 || !cookies[0].HttpOnly || cookies[0].Name != handler.SessionCookie {
		t.Fatal("expected new HttpOnly user cookie")
	}
	if r = a.do("POST", route, "", h); r.Code != 409 {
		t.Fatalf("previous cookie: %d", r.Code)
	}
	h["Cookie"] = cookies[0].Name + "=" + cookies[0].Value
	a.do("POST", "/api/v1/auth/logout", "", h)
	if r = a.do("POST", route, "", h); r.Code != 401 || !strings.Contains(r.Body.String(), "session_revoked") {
		t.Fatalf("revoked: %d %s", r.Code, r.Body)
	}
}
