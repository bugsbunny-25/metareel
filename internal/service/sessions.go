package service

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode"

	"github.com/bugsbunny-25/metareel/internal/repository"
)

const (
	SessionTokenPrefix = "mrs_"
	sessionTokenLen    = len(SessionTokenPrefix) + 43 // 32 random bytes, base64url

	// sessionCacheTTL bounds how long a session is trusted from memory
	// before it is checked against the database again (revocations made in
	// this process take effect at once; ones made elsewhere, e.g. by the
	// CLI, within this time).
	sessionCacheTTL      = 30 * time.Second
	sessionTouchInterval = time.Minute
	maxUserAgentLen      = 256
)

var (
	ErrSessionInvalid   = errors.New("invalid or expired session")
	ErrSessionNotFound  = errors.New("session not found")
	ErrInvalidLogin     = errors.New("invalid username or password")
	ErrLoginRateLimited = errors.New("too many login attempts; try again later")
)

// SessionConfig sets how long sessions last.
type SessionConfig struct {
	RotateAfter, RotateGrace, MaxLifetime, EndedRetention time.Duration
	// TTL runs from sign-in or the latest rotation.
	TTL time.Duration
	// IdleTimeout ends a session that has not been used for this long.
	IdleTimeout time.Duration
	// DeviceTTL and DeviceIdleTimeout are the same for "remember this
	// device" sessions (phones), which a client asks for at sign-in.
	DeviceTTL         time.Duration
	DeviceIdleTimeout time.Duration
}

// idle is the idle timeouts in the form the repository takes.
func (c SessionConfig) idle() repository.SessionIdle {
	return repository.SessionIdle{Default: c.IdleTimeout, Device: c.DeviceIdleTimeout}
}

// SessionService signs users in and checks session tokens. Only digests of
// tokens are stored; active sessions are cached briefly in memory so most
// requests don't hit the database.
type SessionService struct {
	log  *slog.Logger
	repo *repository.UserRepository
	cfg  SessionConfig
	now  func() time.Time

	mu                           sync.Mutex
	cache                        map[string]cachedSession // token digest -> session
	lastTouch                    map[int64]time.Time
	ipLimits                     *limiterStore
	refreshLimits, failureLimits *limiterStore
	// legacyLimits throttles, per client IP, the PBKDF2 digests worked out
	// for tokens that match no current session (see allowLegacy).
	legacyLimits *limiterStore
	userLimit    *limiterStore
	// probeLimits rate limits the local-URL probe per client IP;
	// probeDecoy answers probes for sessions that don't exist (see Probe).
	probeLimits *limiterStore
	probeDecoy  []byte
	// legacy tracks whether sessions with a legacy (PBKDF2) digest may
	// remain (legacyUnknown / legacyPresent / legacyNone).
	legacy         atomic.Int32
	archivedLegacy atomic.Bool
	// revGen counts cache invalidations (guarded by mu). Lookup caches a
	// row only if none happened while it read the row, so a revocation that
	// races a lookup can't leave the revoked session cached.
	revGen uint64
}

type cachedSession struct {
	rec      repository.SessionRecord
	loadedAt time.Time
}

// SessionUser is the signed-in user as returned to clients.
type SessionUser struct {
	ID       int64  `json:"id"`
	Username string `json:"username"`
	Role     string `json:"role"`
}

// LoginInput is a sign-in attempt. DeviceName and RememberDevice come from
// native clients: the name is shown in session lists, and a remembered
// device gets the longer device lifetime (SessionConfig.DeviceTTL).
type LoginInput struct {
	Username       string
	Password       string
	UserAgent      string
	IP             string
	DeviceName     string
	RememberDevice bool
}

// LoginResult carries a new session token; it is not stored and cannot be
// shown again. SessionID and ProbeKey let a client check that a server
// answering on a local URL is this one before sending it the token (see
// Probe); the probe key is derived from the token's digest, never stored.
type LoginResult struct {
	Token          string      `json:"token"`
	ExpiresAt      time.Time   `json:"expires_at"`
	SessionID      int64       `json:"session_id"`
	ProbeKey       string      `json:"probe_key"`
	RememberDevice bool        `json:"remember_device"`
	User           SessionUser `json:"user"`
}

const maxDeviceNameLen = 64

// cleanDeviceName trims a client's device name, drops control characters
// and caps its length.
func cleanDeviceName(name string) string {
	name = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return -1
		}
		return r
	}, strings.TrimSpace(name))
	if r := []rune(name); len(r) > maxDeviceNameLen {
		name = strings.TrimSpace(string(r[:maxDeviceNameLen]))
	}
	return name
}

func NewSessionService(log *slog.Logger, repo *repository.UserRepository, cfg SessionConfig) *SessionService {
	if cfg.TTL <= 0 {
		cfg.TTL = 30 * 24 * time.Hour
	}
	if cfg.IdleTimeout <= 0 || cfg.IdleTimeout > cfg.TTL {
		cfg.IdleTimeout = cfg.TTL
	}
	if cfg.DeviceTTL <= 0 {
		cfg.DeviceTTL = 180 * 24 * time.Hour
	}
	if cfg.DeviceIdleTimeout <= 0 || cfg.DeviceIdleTimeout > cfg.DeviceTTL {
		cfg.DeviceIdleTimeout = cfg.DeviceTTL
	}
	if cfg.RotateAfter <= 0 {
		cfg.RotateAfter = 24 * time.Hour
	}
	if cfg.RotateGrace <= 0 {
		cfg.RotateGrace = 2 * time.Minute
	}
	if cfg.EndedRetention <= 0 {
		cfg.EndedRetention = 720 * time.Hour
	}
	return &SessionService{
		refreshLimits: newLimiterStore(maxLimiterEntries), failureLimits: newLimiterStore(maxLimiterEntries),
		log: log, repo: repo, cfg: cfg, now: time.Now,
		cache:        map[string]cachedSession{},
		lastTouch:    map[int64]time.Time{},
		ipLimits:     newLimiterStore(maxLimiterEntries),
		userLimit:    newLimiterStore(maxLimiterEntries),
		probeLimits:  newLimiterStore(maxLimiterEntries),
		probeDecoy:   newProbeDecoyKey(),
		legacyLimits: newLimiterStore(maxLimiterEntries),
	}
}

// Login checks a username and password and starts a session. Unknown users,
// disabled users and wrong passwords all fail the same way and take about
// the same time.
func (s *SessionService) Login(ctx context.Context, in LoginInput) (*LoginResult, error) {
	username, password, userAgent, ip := strings.TrimSpace(in.Username), in.Password, in.UserAgent, in.IP
	if username == "" || password == "" {
		return nil, &ValidationError{Message: "username and password are required"}
	}
	if len(username) > 64 || len(password) > maxPasswordLen {
		return nil, ErrInvalidLogin
	}
	if !s.allowLogin(ip, username) {
		s.log.Warn("login rate limited", slog.String("ip", ip), slog.String("username", username))
		return nil, ErrLoginRateLimited
	}

	user, err := s.repo.GetUserByUsername(ctx, username)
	known := err == nil && !user.Disabled
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, err
	}
	hash := user.PasswordHash
	if !known {
		hash = dummyPasswordHash()
	}
	release, err := acquirePasswordSlot(ctx)
	if err != nil {
		return nil, err
	}
	ok, err := verifyPassword(password, hash)
	release()
	if err != nil {
		s.log.Error("stored password hash unreadable", slog.String("username", user.Username), slog.Any("err", err))
	}
	if !known || !ok {
		s.loginFailed(username)

		return nil, ErrInvalidLogin
	}

	token, digest, err := generateSessionToken()
	if err != nil {
		return nil, err
	}
	if len(userAgent) > maxUserAgentLen {
		userAgent = userAgent[:maxUserAgentLen]
	}
	ttl := s.cfg.TTL
	if in.RememberDevice {
		ttl = s.cfg.DeviceTTL
	}
	if s.cfg.MaxLifetime > 0 {
		ttl = min(ttl, s.cfg.MaxLifetime)
	}
	id, expires, err := s.repo.CreateSession(ctx, repository.NewSession{
		UserID: user.ID, TokenHash: digest, TTL: ttl, UserAgent: userAgent, IP: ip,
		DeviceName: cleanDeviceName(in.DeviceName), RememberDevice: in.RememberDevice,
	})
	if err != nil {
		return nil, err
	}
	if err := s.repo.RecordUserLogin(ctx, user.ID); err != nil {
		s.log.Warn("recording login failed", slog.Int64("user_id", user.ID), slog.Any("err", err))
	}
	s.log.Info("login", slog.String("username", user.Username), slog.String("ip", ip),
		slog.Bool("remember_device", in.RememberDevice))
	return &LoginResult{
		Token: token, ExpiresAt: expires, SessionID: id, ProbeKey: hex.EncodeToString(probeKey(digest)),
		RememberDevice: in.RememberDevice,
		User:           SessionUser{ID: user.ID, Username: user.Username, Role: user.Role},
	}, nil
}

// Lookup returns the active session for a token, or ErrSessionInvalid.
func (s *SessionService) Lookup(ctx context.Context, token string) (repository.SessionRecord, error) {
	return s.LookupFrom(ctx, token, "")
}

// LookupFrom is Lookup for a request from client IP ip. A token matching no
// current session costs a legacy (PBKDF2) digest while legacy sessions
// remain; past legacyLookupBurst of those per IP it fails with
// ErrRateLimited instead (429, not 401, so a client keeps its session).
func (s *SessionService) LookupFrom(ctx context.Context, token, ip string) (repository.SessionRecord, error) {
	if !looksLikeSessionToken(token) {
		return repository.SessionRecord{}, ErrSessionInvalid
	}
	digest := hashSessionToken(token)
	now := s.now()

	s.mu.Lock()
	c, hit := s.cache[digest]
	gen := s.revGen
	s.mu.Unlock()
	if hit && now.Sub(c.loadedAt) < min(sessionCacheTTL, s.cfg.RotateGrace) && now.Before(s.expiry(c.rec)) {
		s.touch(c.rec.ID)
		return c.rec, nil
	}

	rec, err := s.resolve(ctx, token, ip)
	if err != nil {
		return repository.SessionRecord{}, err
	}
	if !rec.Previous {
		s.cacheSession(gen, digest, rec, now)
	}
	s.touch(rec.ID)
	return rec, nil
}

func (s *SessionService) cacheSession(gen uint64, digest string, rec repository.SessionRecord, now time.Time) {
	s.mu.Lock()
	if s.revGen == gen {
		if len(s.cache) > 10000 {
			s.cache = map[string]cachedSession{}
		}
		s.cache[digest] = cachedSession{rec: rec, loadedAt: now}
	}
	s.mu.Unlock()
}

// Logout ends the session of a token (a no-op for unknown tokens) for a
// request from client IP ip. A token matching no current-format session
// costs a legacy digest while legacy sessions remain; past the per-IP
// allowance it fails with ErrRateLimited and nothing is deleted, so the
// caller must not report the session as ended.
func (s *SessionService) Logout(ctx context.Context, token, ip string) error {
	if !looksLikeSessionToken(token) {
		return nil
	}
	digest := hashSessionToken(token)
	s.forgetDigest(digest)
	id, err := s.repo.DeleteSession(ctx, digest)
	if err == nil && id == 0 && s.legacyPossible(ctx) {
		if !allowLegacy(s.legacyLimits, ip) {
			return ErrRateLimited
		}
		id, err = s.repo.DeleteSession(ctx, legacySessionHash(token))
	}
	if id != 0 {
		s.forgetSession(id, digest)
		s.afterBulkDelete(ctx, 1)
	}
	s.forgetDigest(digest) // again: a lookup may have re-cached meanwhile
	return err
}

// RevokeUser ends every session of a user and returns how many there were.
func (s *SessionService) RevokeUser(ctx context.Context, username string) (int64, error) {
	return s.revokeUser(ctx, username, "revoked")
}

func (s *SessionService) revokeUser(ctx context.Context, username, reason string) (int64, error) {
	s.forgetUser(username)
	n, err := s.repo.DeleteUserSessions(ctx, username, reason)
	s.forgetUser(username) // again: a lookup may have re-cached meanwhile
	if err != nil {
		return 0, err
	}
	s.afterBulkDelete(ctx, n)
	if n > 0 {
		s.log.Info("sessions revoked", slog.String("username", username), slog.Int64("sessions", n))
	}
	return n, nil
}

// RevokeUserExcept ends a user's sessions other than keepID (e.g. the one
// that changed the password).
func (s *SessionService) RevokeUserExcept(ctx context.Context, username string, keepID int64) (int64, error) {
	return s.revokeUserExcept(ctx, username, keepID, "revoked")
}

func (s *SessionService) revokeUserExcept(ctx context.Context, username string, keepID int64, reason string) (int64, error) {
	s.forgetUser(username)
	n, err := s.repo.DeleteUserSessionsExcept(ctx, username, keepID, reason)
	s.forgetUser(username) // again: a lookup may have re-cached meanwhile
	if err == nil {
		s.afterBulkDelete(ctx, n)
	}
	return n, err
}

// afterBulkDelete rechecks for legacy sessions after n sessions were
// deleted at once: they may have included the last legacy ones.
func (s *SessionService) afterBulkDelete(ctx context.Context, n int64) {
	if n > 0 && s.legacy.Load() != legacyNone {
		s.refreshLegacy(ctx)
	}
}

// afterDelete rechecks for legacy sessions when the deleted session had a
// legacy digest (it may have been the last one).
func (s *SessionService) afterDelete(ctx context.Context, digest string) {
	if isLegacyDigest(digest) {
		s.refreshLegacy(ctx)
	}
}

// SessionResponse is an active session as listed in the admin API.
type SessionResponse struct {
	ID         int64     `json:"id"`
	UserID     int64     `json:"user_id"`
	Username   string    `json:"username"`
	CreatedAt  time.Time `json:"created_at"`
	LastSeenAt time.Time `json:"last_seen_at"`
	ExpiresAt  time.Time `json:"expires_at"`
	UserAgent  string    `json:"user_agent"`
	IP         string    `json:"ip"`
	// DeviceName is what a native client called itself at sign-in ("" for
	// browsers); RememberDevice marks a long-lived device session.
	DeviceName     string `json:"device_name"`
	RememberDevice bool   `json:"remember_device"`
	Current        bool   `json:"current"` // the session making the request
}

// List returns every active session, most recently used first.
func (s *SessionService) List(ctx context.Context) ([]SessionResponse, error) {
	rows, err := s.repo.ListActiveSessions(ctx, s.cfg.idle())
	if err != nil {
		return nil, err
	}
	out := make([]SessionResponse, 0, len(rows))
	for _, r := range rows {
		out = append(out, SessionResponse{ID: r.ID, UserID: r.UserID, Username: r.Username, CreatedAt: r.CreatedAt,
			LastSeenAt: r.LastSeenAt, ExpiresAt: r.ExpiresAt, UserAgent: r.UserAgent, IP: r.IP,
			DeviceName: r.DeviceName, RememberDevice: r.RememberDevice})
	}
	return out, nil
}

// Revoke ends one session by ID; ErrSessionNotFound if there is none.
func (s *SessionService) Revoke(ctx context.Context, id int64) error {
	digest, err := s.repo.DeleteSessionByID(ctx, id)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrSessionNotFound
	}
	if err != nil {
		return fmt.Errorf("revoke session: %w", err)
	}
	s.forgetSession(id, digest)
	s.afterDelete(ctx, digest)
	return nil
}

// forgetSession drops a revoked session from the cache. The cache is keyed
// by the token's current-format digest, which differs from the stored one
// for legacy sessions, so entries are matched by id as well.
func (s *SessionService) forgetSession(id int64, digest string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.revGen++
	delete(s.cache, digest)
	for k, c := range s.cache {
		if c.rec.ID == id {
			delete(s.cache, k)
		}
	}
}

// forgetDigest drops one cached session by token digest.
func (s *SessionService) forgetDigest(digest string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.revGen++
	delete(s.cache, digest)
}

// forgetUser drops a user's cached sessions so the next request rereads them.
func (s *SessionService) forgetUser(username string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.revGen++
	for k, c := range s.cache {
		if strings.EqualFold(c.rec.Username, username) {
			delete(s.cache, k)
		}
	}
}

// PruneExpired deletes expired and idle sessions (maintenance job).
func (s *SessionService) PruneExpired(ctx context.Context) (int64, error) {
	n, err := s.repo.DeleteExpiredSessions(ctx, s.cfg.idle())
	if err == nil {
		err = s.repo.PruneEndedSessions(ctx, s.cfg.EndedRetention)
	}
	if err == nil && s.legacy.Load() != legacyNone {
		s.refreshLegacy(ctx)
	}
	return n, err
}

// allowLogin rate limits login attempts: every attempt per client IP, and
// failed attempts per username (see loginFailed).
func (s *SessionService) allowLogin(ip, username string) bool {
	if !s.ipLimits.get(ip, 6*time.Second, 10).Allow() {
		return false
	}
	// Only failed attempts create a username entry (loginFailed), so
	// attempts refused above can't be used to push others out.
	userLim, found := s.userLimit.lookup(strings.ToLower(username))
	return !found || userLim.Tokens() >= 1
}

// loginFailed spends one of the username's failed-attempt allowance.
func (s *SessionService) loginFailed(username string) {
	s.userLimit.get(strings.ToLower(username), 30*time.Second, 5).Allow()
}

// maxLimiterEntries caps each rate limiter store (see limiterStore).
const maxLimiterEntries = 10000

// touch records session use at most once per sessionTouchInterval.
func (s *SessionService) touch(id int64) {
	now := s.now()
	s.mu.Lock()
	if now.Sub(s.lastTouch[id]) < sessionTouchInterval {
		s.mu.Unlock()
		return
	}
	if len(s.lastTouch) > 10000 {
		s.lastTouch = map[int64]time.Time{}
	}
	s.lastTouch[id] = now
	s.mu.Unlock()
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := s.repo.TouchSession(ctx, id); err != nil {
			s.log.Warn("recording session use failed", slog.Int64("session_id", id), slog.Any("err", err))
		}
	}()
}

func looksLikeSessionToken(token string) bool {
	return len(token) == sessionTokenLen && strings.HasPrefix(token, SessionTokenPrefix)
}

func generateSessionToken() (token, digest string, err error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", "", fmt.Errorf("generate session token: %w", err)
	}
	token = SessionTokenPrefix + base64.RawURLEncoding.EncodeToString(b)
	return token, hashSessionToken(token), nil
}

var (
	sessionDigestLabel = []byte("metareel/session/v2")
	sessionLegacySalt  = []byte("metareel/session/v1")
)

// hashSessionToken returns the digest a new session is stored under (see
// tokenDigest).
func hashSessionToken(token string) string {
	return tokenDigest(token, sessionDigestLabel)
}

// legacyLookupBurst is how many legacy (PBKDF2) digests one client IP may
// have worked out at once for credentials matching nothing current; then
// one a second. A real client needs one per session cache period at most.
const legacyLookupBurst = 20

// allowLegacy spends one of ip's legacy digest allowance.
func allowLegacy(limits *limiterStore, ip string) bool {
	return limits.get(ip, time.Second, legacyLookupBurst).Allow()
}

// legacySessionHash is the PBKDF2 digest sessions were stored under before
// the sha256: format. Refresh upgrades these on rotation, when the client
// also receives the new probe key.
func legacySessionHash(token string) string {
	return legacyTokenDigest(token, sessionLegacySalt)
}

// Legacy session states (SessionService.legacy).
const (
	legacyUnknown int32 = iota
	legacyPresent
	legacyNone
)

// legacyPossible reports whether a legacy session digest may still be
// stored. Once none are left none can appear, so the answer then sticks.
func (s *SessionService) legacyPossible(ctx context.Context) bool {
	switch s.legacy.Load() {
	case legacyNone:
		return false
	case legacyPresent:
		return true
	}
	return s.refreshLegacy(ctx)
}

func (s *SessionService) refreshLegacy(ctx context.Context) bool {
	has, err := s.repo.HasLegacySessions(ctx)
	if err != nil {
		s.log.Warn("checking for legacy sessions failed", slog.Any("err", err))
		return true // try the fallback; the state stays unknown
	}
	next := legacyPresent
	if !has {
		// A removed PBKDF2 token can still be classified until retention expires.
		archived, err := s.repo.HasLegacyEndedSessions(ctx)
		if err != nil {
			return true
		}
		s.archivedLegacy.Store(archived)
		next = legacyNone
	}
	// legacyNone is terminal (no legacy digest is ever written again), so a
	// check that read an older "present" can't overwrite a newer "none".
	for {
		cur := s.legacy.Load()
		if cur == legacyNone {
			return false
		}
		if cur == next || s.legacy.CompareAndSwap(cur, next) {
			return has
		}
	}
}

// CheckPassword verifies a signed-in user's password without starting a
// session (for changing it). It shares the login rate limit, so it can't be
// used to guess a password faster than signing in.
func (s *SessionService) CheckPassword(ctx context.Context, username, password, ip string) error {
	if password == "" || len(password) > maxPasswordLen {
		return ErrInvalidLogin
	}
	if !s.allowLogin(ip, username) {
		return ErrLoginRateLimited
	}
	user, err := s.repo.GetUserByUsername(ctx, username)
	if err != nil {
		return err
	}
	release, err := acquirePasswordSlot(ctx)
	if err != nil {
		return err
	}
	ok, err := verifyPassword(password, user.PasswordHash)
	release()
	if err != nil || !ok {
		s.loginFailed(username)
		return ErrInvalidLogin
	}
	return nil
}

// ListForUser returns one user's active sessions, most recently used first,
// marking current (the caller's own).
func (s *SessionService) ListForUser(ctx context.Context, userID, current int64) ([]SessionResponse, error) {
	rows, err := s.repo.ListActiveSessionsForUser(ctx, userID, s.cfg.idle())
	if err != nil {
		return nil, err
	}
	out := make([]SessionResponse, 0, len(rows))
	for _, r := range rows {
		out = append(out, SessionResponse{ID: r.ID, UserID: r.UserID, Username: r.Username, CreatedAt: r.CreatedAt,
			LastSeenAt: r.LastSeenAt, ExpiresAt: r.ExpiresAt, UserAgent: r.UserAgent, IP: r.IP,
			DeviceName: r.DeviceName, RememberDevice: r.RememberDevice, Current: r.ID == current})
	}
	return out, nil
}

// RevokeForUser ends one of a user's own sessions; ErrSessionNotFound when
// the id is not theirs, so nobody can end someone else's. The delete itself
// is scoped to the user, so there is no check-then-act gap.
func (s *SessionService) RevokeForUser(ctx context.Context, userID, id int64) error {
	digest, err := s.repo.DeleteUserSessionByID(ctx, userID, id)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrSessionNotFound
	}
	if err != nil {
		return fmt.Errorf("revoke session: %w", err)
	}
	s.forgetSession(id, digest)
	s.afterDelete(ctx, digest)
	return nil
}
