package service

import (
	"crypto/hmac"
	"crypto/pbkdf2"
	"crypto/sha256"
	"encoding/hex"
	"strings"
)

// Session tokens and API keys are 256-bit random values. Brute-forcing a
// 256-bit secret is infeasible whatever the hash, so a slow KDF adds nothing
// but per-request cost: they are stored as a keyed SHA-256 (HMAC with a
// per-purpose label), which still allows lookups by digest. User passwords
// are low-entropy and keep their slow KDF (passwords.go).
//
// Digests in this format start with tokenDigestPrefix. Older rows hold an
// unprefixed PBKDF2 digest (legacyTokenDigest): lookups fall back to it, and
// API keys are rewritten in the new format when next used.
const tokenDigestPrefix = "sha256:"

// tokenDigest returns "sha256:" + hex HMAC-SHA256(label, token).
func tokenDigest(token string, label []byte) string {
	m := hmac.New(sha256.New, label)
	m.Write([]byte(token))
	return tokenDigestPrefix + hex.EncodeToString(m.Sum(nil))
}

// legacyTokenIterations is the PBKDF2 work factor of legacy digests.
const legacyTokenIterations = 4096

// legacyTokenDigest is the deterministic PBKDF2-SHA256 digest used before
// tokenDigest ("" if hashing fails, which matches nothing stored).
func legacyTokenDigest(token string, salt []byte) string {
	sum, err := pbkdf2.Key(sha256.New, token, salt, legacyTokenIterations, 32)
	if err != nil {
		return ""
	}
	return hex.EncodeToString(sum)
}

// isLegacyDigest reports whether a stored digest predates tokenDigest.
func isLegacyDigest(digest string) bool {
	return !strings.HasPrefix(digest, tokenDigestPrefix)
}
