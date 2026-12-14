package handler

import (
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/labstack/echo/v5"

	"github.com/bugsbunny-25/metareel/internal/service"
)

const (
	// SessionCookie holds the user app's session token (and the public API's,
	// for browsers).
	SessionCookie = "metareel_session"
	// AdminSessionCookie holds the admin console's session token. The two are
	// separate sign-ins: signing in to the app at / doesn't sign you in to
	// /admin, or the other way round, and signing out of one keeps the other.
	AdminSessionCookie = "metareel_admin_session"
	principalKey       = "metareel.principal"
	adminAPIKey        = "metareel.admin_api"
)

// adminClient reports whether an /auth request is the admin console's
// (?client=admin), which uses AdminSessionCookie.
func adminClient(c *echo.Context) bool { return c.QueryParam("client") == "admin" }

func cookieName(admin bool) string {
	if admin {
		return AdminSessionCookie
	}
	return SessionCookie
}

// Authenticate guards the public API. A request authenticates with one of:
//   - an API key in X-API-Key, or as "Authorization: Bearer mr_…";
//   - a session token from POST /api/v1/auth/login as
//     "Authorization: Bearer mrs_…", or the metareel_session cookie.
//
// Header credentials win over the cookie, and a credential that is sent must
// be valid. Without one the request passes only when API keys are optional.
// The rate limit applies per key, per user, or per client IP.
func (h *Handler) Authenticate(next echo.HandlerFunc) echo.HandlerFunc {
	return func(c *echo.Context) error {
		p, err := h.Auth.Authenticate(c.Request().Context(), requestCredentials(c))
		switch {
		case err == nil:
			c.Set(principalKey, p)
			return next(c)
		case errors.Is(err, service.ErrRateLimited):
			c.Response().Header().Set("Retry-After", "60")
			c.Response().Header().Set("Cache-Control", "no-store") // a cache must not replay the refusal
			return c.JSON(http.StatusTooManyRequests, map[string]any{"error": err.Error()})
		case service.IsUnauthorized(err):
			c.Response().Header().Add("WWW-Authenticate", `ApiKey header="X-API-Key"`)
			return h.unauthorized(c, err, err.Error())
		default:
			return InternalError(c, err)
		}
	}
}

// AdminAuth guards /api/v1/admin. With AdminLoginRequired only signed-in
// users with the admin role pass (session cookie or "Bearer mrs_…"; API keys
// never open the admin API): no session → 401, other roles → 403. Without it
// the admin API stays open, but a valid session still identifies the caller.
func (h *Handler) AdminAuth(next echo.HandlerFunc) echo.HandlerFunc {
	return func(c *echo.Context) error {
		r := c.Request()
		c.Set(adminAPIKey, true)
		signedIn := false
		var failure error
		if token := sessionToken(r, true); token != "" && h.Auth != nil {
			p, err := h.Auth.AuthenticateSession(r.Context(), token, c.RealIP())
			switch {
			case err == nil:
				c.Set(principalKey, p)
				signedIn = true
			case errors.Is(err, service.ErrSessionInvalid):
				failure = err
			case errors.Is(err, service.ErrRateLimited):
				c.Response().Header().Set("Retry-After", "1")
				c.Response().Header().Set("Cache-Control", "no-store")
				return c.JSON(http.StatusTooManyRequests, map[string]any{"error": err.Error()})
			default:
				return InternalError(c, err)
			}
		}
		if !h.AdminLoginRequired {
			return next(c)
		}
		if !signedIn {
			return h.unauthorized(c, failure, "sign in to use the admin console")
		}
		if p, _ := PrincipalFrom(c); p.Role != service.RoleAdmin {
			return c.JSON(http.StatusForbidden, map[string]any{"error": "the admin console needs the admin role"})
		}
		return next(c)
	}
}

// AuthSession: GET /api/v1/auth/session tells a client whether the admin
// console needs a sign-in and who is signed in to that client (user is null
// otherwise): the app's session, or the admin console's with ?client=admin.
// Never 401.
func (h *Handler) AuthSession(c *echo.Context) error {
	out := map[string]any{"admin_login_required": h.AdminLoginRequired, "user": nil}
	r := c.Request()
	c.Response().Header().Set("Cache-Control", "no-store")
	if token := sessionToken(r, adminClient(c)); token != "" && h.Auth != nil {
		p, err := h.Auth.AuthenticateSession(r.Context(), token, c.RealIP())
		switch {
		case err == nil:
			out["user"] = service.SessionUser{ID: p.ID, Username: p.Name, Role: p.Role}
		case errors.Is(err, service.ErrRateLimited):
			c.Response().Header().Set("Retry-After", "1")
			return c.JSON(http.StatusTooManyRequests, map[string]any{"error": err.Error()})
		case !errors.Is(err, service.ErrSessionInvalid):
			return InternalError(c, err)
		}
	}
	return c.JSON(http.StatusOK, out)
}

// RequireAdminSession lets a request through only with a signed-in admin
// (the console's session), even when AUTH_REQUIRE_ADMIN_LOGIN is off and
// AdminAuth lets anyone in. For routes that hand out secrets, such as backup
// archives (password and key hashes, webhook secrets). Use after AdminAuth.
func RequireAdminSession(next echo.HandlerFunc) echo.HandlerFunc {
	return func(c *echo.Context) error {
		if p, ok := PrincipalFrom(c); ok && p.Kind == service.PrincipalUser && p.Role == service.RoleAdmin {
			return next(c)
		}
		return c.JSON(http.StatusForbidden, map[string]any{"error": "backups need an admin sign-in, even when the admin console is open without one"})
	}
}

// isAdminAPI reports whether the request came through the admin API (AdminAuth).
func isAdminAPI(c *echo.Context) bool {
	v, _ := c.Get(adminAPIKey).(bool)
	return v
}

// PrincipalFrom returns who made a request that passed Authenticate.
func PrincipalFrom(c *echo.Context) (service.Principal, bool) {
	p, ok := c.Get(principalKey).(service.Principal)
	return p, ok
}

func requestCredentials(c *echo.Context) service.Credentials {
	r := c.Request()
	cred := service.Credentials{ClientIP: c.RealIP()}
	if key := r.Header.Get("X-API-Key"); key != "" {
		cred.APIKey = key
		return cred
	}
	if token := bearerToken(r); token != "" {
		if strings.HasPrefix(token, service.SessionTokenPrefix) {
			cred.SessionToken = token
		} else {
			cred.APIKey = token
		}
		return cred
	}
	if ck, err := r.Cookie(SessionCookie); err == nil {
		cred.SessionToken = ck.Value
	}
	return cred
}

func bearerToken(r *http.Request) string {
	if auth := r.Header.Get("Authorization"); len(auth) > 7 && strings.EqualFold(auth[:7], "bearer ") {
		return strings.TrimSpace(auth[7:])
	}
	return ""
}

// sessionToken is the session token a request carries: a Bearer token, else
// the admin console's cookie (admin) or the app's.
func sessionToken(r *http.Request, admin bool) string {
	if t := bearerToken(r); strings.HasPrefix(t, service.SessionTokenPrefix) {
		return t
	}
	if ck, err := r.Cookie(cookieName(admin)); err == nil {
		return ck.Value
	}
	return ""
}

type loginRequest struct {
	Username string `json:"username"`
	Password string `json:"password"`
	// Client "admin" signs in to the admin console (its own cookie); also
	// accepted as ?client=admin.
	Client string `json:"client"`
	// Native clients (the mobile app): what the device calls itself, and a
	// long-lived "remember this device" session.
	DeviceName     string `json:"device_name"`
	RememberDevice bool   `json:"remember_device"`
}

// Login: POST /api/v1/auth/login {"username","password","client"?,
// "device_name"?,"remember_device"?}. Sets the app's session cookie (the
// admin console's with ?client=admin or "client":"admin") and returns the
// token once, for non-browser clients, with the session id and probe key the
// mobile app uses to check a local URL (see Probe).
func (h *Handler) Login(c *echo.Context) error {
	var req loginRequest
	if err := c.Bind(&req); err != nil {
		return c.JSON(http.StatusBadRequest, map[string]any{"error": "invalid JSON body"})
	}
	r := c.Request()
	out, err := h.Sessions.Login(r.Context(), service.LoginInput{
		Username: req.Username, Password: req.Password, UserAgent: r.UserAgent(), IP: c.RealIP(),
		DeviceName: req.DeviceName, RememberDevice: req.RememberDevice,
	})
	var vErr *service.ValidationError
	switch {
	case err == nil:
	case errors.As(err, &vErr):
		return c.JSON(http.StatusBadRequest, map[string]any{"error": vErr.Error()})
	case errors.Is(err, service.ErrInvalidLogin):
		return h.unauthorized(c, err, err.Error())
	case errors.Is(err, service.ErrLoginRateLimited):
		c.Response().Header().Set("Retry-After", "60")
		return c.JSON(http.StatusTooManyRequests, map[string]any{"error": err.Error()})
	default:
		return InternalError(c, err)
	}
	admin := adminClient(c) || req.Client == "admin"
	c.SetCookie(sessionCookie(r, cookieName(admin), out.Token, out.ExpiresAt))
	c.Response().Header().Set("Cache-Control", "no-store")
	return c.JSON(http.StatusOK, out)
}

type probeRequest struct {
	SessionID int64  `json:"session_id"`
	Nonce     string `json:"nonce"`
}

// Probe: POST /api/v1/auth/probe {"session_id","nonce"} answers
// {"proof": hex HMAC-SHA256(probe_key, nonce)}. Unauthenticated: a mobile
// app calls it on a plain-HTTP local URL to check the server is the one it
// signed in to before sending its token there. Unknown sessions get a proof
// that won't match, never an error.
func (h *Handler) Probe(c *echo.Context) error {
	var req probeRequest
	if err := c.Bind(&req); err != nil {
		return c.JSON(http.StatusBadRequest, map[string]any{"error": "invalid JSON body"})
	}
	out, err := h.Sessions.Probe(c.Request().Context(), req.SessionID, req.Nonce, c.RealIP())
	var vErr *service.ValidationError
	switch {
	case err == nil:
	case errors.As(err, &vErr):
		return c.JSON(http.StatusBadRequest, map[string]any{"error": vErr.Error()})
	case errors.Is(err, service.ErrProbeRateLimited):
		c.Response().Header().Set("Retry-After", "1")
		return c.JSON(http.StatusTooManyRequests, map[string]any{"error": err.Error()})
	default:
		return InternalError(c, err)
	}
	c.Response().Header().Set("Cache-Control", "no-store")
	return c.JSON(http.StatusOK, out)
}

// Logout: POST /api/v1/auth/logout ends the request's session (Bearer token
// or cookie) and clears the cookie: the app's, or the admin console's with
// ?client=admin (the other sign-in stays): 204. When legacy session digests
// are rate limited it answers 429 and keeps the cookie (the session may
// still be valid).
func (h *Handler) Logout(c *echo.Context) error {
	r := c.Request()
	admin := adminClient(c)
	if token := sessionToken(r, admin); token != "" {
		err := h.Sessions.Logout(r.Context(), token, c.RealIP())
		switch {
		case errors.Is(err, service.ErrRateLimited):
			// The session may still be valid: keep the cookie so the client
			// can retry instead of believing it signed out.
			c.Response().Header().Set("Retry-After", "1")
			c.Response().Header().Set("Cache-Control", "no-store")
			return c.JSON(http.StatusTooManyRequests, map[string]any{"error": err.Error()})
		case err != nil:
			return InternalError(c, err)
		}
	}
	c.SetCookie(sessionCookie(r, cookieName(admin), "", time.Unix(0, 0)))
	return c.NoContent(http.StatusNoContent)
}

// Me: GET /api/v1/auth/me returns the caller (user or API key); 401 when
// there are no credentials.
func (h *Handler) Me(c *echo.Context) error {
	p, ok := PrincipalFrom(c)
	if !ok || p.Kind == service.PrincipalAnonymous {
		return h.unauthorized(c, nil, "not signed in")
	}
	return c.JSON(http.StatusOK, p)
}

// sessionCookie is HttpOnly and SameSite=Strict (never sent by other sites);
// Secure when the request came over HTTPS (directly or via a proxy), so it
// still works on a plain-HTTP LAN. A zero-time expiry deletes it.
func sessionCookie(r *http.Request, name, value string, expires time.Time) *http.Cookie {
	ck := &http.Cookie{
		Name:     name,
		Value:    value,
		Path:     "/",
		Expires:  expires,
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
		Secure:   effectiveScheme(r) == "https",
	}
	if value == "" {
		ck.MaxAge = -1
	}
	return ck
}

func (h *Handler) unauthorized(c *echo.Context, err error, message string) error {
	header := c.Response().Header()
	header.Add("WWW-Authenticate", `Bearer realm="metareel", error="invalid_token"`)
	header.Set("Cache-Control", "no-store")
	code := h.Sessions.AuthFailure(err, c.RealIP(), c.Request().URL.Path)
	return c.JSON(http.StatusUnauthorized, map[string]string{"error": message, "code": code})
}

func (h *Handler) Refresh(c *echo.Context) error {
	r := c.Request()
	c.Response().Header().Set("Cache-Control", "no-store")
	admin := adminClient(c)
	token := bearerToken(r)
	cookie := token == ""
	if cookie {
		token = sessionToken(r, admin)
	}
	// The user app boots with an HttpOnly cookie. An anonymous visit is
	// normal, and browser code needs neither a bearer token nor a probe key.
	browser := cookie && !admin && c.QueryParam("view") == "session"
	if browser && token == "" {
		return c.JSON(http.StatusOK, map[string]any{"user": nil})
	}
	out, err := h.Sessions.Refresh(r.Context(), token, c.RealIP())
	switch {
	case err == nil:
		if cookie && out.Rotated {
			c.SetCookie(sessionCookie(r, cookieName(admin), out.Token, out.ExpiresAt))
		}
		if browser {
			return c.JSON(http.StatusOK, map[string]any{"user": out.User, "session_id": out.SessionID})
		}
		return c.JSON(http.StatusOK, out)
	case errors.Is(err, service.ErrTokenRotated):
		return c.JSON(http.StatusConflict, map[string]string{"code": "token_rotated"})
	case errors.Is(err, service.ErrRateLimited):
		c.Response().Header().Set("Retry-After", "10")
		return c.JSON(http.StatusTooManyRequests, map[string]string{"error": err.Error()})
	case service.IsUnauthorized(err):
		return h.unauthorized(c, err, err.Error())
	default:
		return InternalError(c, err)
	}
}
