// SPDX-License-Identifier: Apache-2.0

package remotemodule

import (
	"context"
	"crypto"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hmac"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

// StepUpPolicy configures accepted phishing-resistant passkey AMR/ACR values.
// Defaults strictly exclude software-key/pop AMRs (swk, pop).
type StepUpPolicy struct {
	PasskeyAMRs []string
	PasskeyACRs []string
}

// DefaultStepUpPolicy returns hardware-only passkey AMRs and standard phishing-resistant ACRs.
func DefaultStepUpPolicy() StepUpPolicy {
	return StepUpPolicy{
		PasskeyAMRs: []string{"hwk", "fido", "passkey", "webauthn"},
		PasskeyACRs: []string{
			"urn:ietf:params:oauth:acr:phishing-resistant",
			"phr",
			"ngcmfa",
		},
	}
}

func (p StepUpPolicy) effective() StepUpPolicy {
	def := DefaultStepUpPolicy()
	if len(p.PasskeyAMRs) == 0 {
		p.PasskeyAMRs = def.PasskeyAMRs
	}
	if len(p.PasskeyACRs) == 0 {
		p.PasskeyACRs = def.PasskeyACRs
	}
	return p
}

// SignProxyAssertion computes the canonical length-prefixed HMAC-SHA256 hex signature
// over proxy identity headers asserted by a Converge Web BFF or Envoy /ext/* proxy.
func SignProxyAssertion(secret, moduleID, sub, email, groups, authTime, amr, channel, ts string) string {
	h := hmac.New(sha256.New, []byte(secret))
	for _, field := range []string{moduleID, sub, email, groups, authTime, amr, channel, ts} {
		_, _ = fmt.Fprintf(h, "%d:%s\n", len(field), field)
	}
	return hex.EncodeToString(h.Sum(nil))
}

// VerifyProxyHMACAssertion validates proxy-asserted headers in constant time.
// Fails closed if expectedModuleID or secret is empty, or if timestamp exceeds maxSkew.
func VerifyProxyHMACAssertion(r *http.Request, expectedModuleID, secret string, maxSkew time.Duration, now time.Time) (Caller, error) {
	if strings.TrimSpace(secret) == "" {
		return Caller{}, errors.New("proxy HMAC secret is not configured")
	}
	if strings.TrimSpace(expectedModuleID) == "" {
		return Caller{}, errors.New("expected module id is required")
	}
	modID := strings.TrimSpace(r.Header.Get(HeaderModuleID))
	sub := strings.TrimSpace(r.Header.Get(HeaderSub))
	email := strings.TrimSpace(r.Header.Get(HeaderEmail))
	groupsRaw := strings.TrimSpace(r.Header.Get(HeaderGroups))
	authTimeRaw := strings.TrimSpace(r.Header.Get(HeaderAuthTime))
	amrRaw := strings.TrimSpace(r.Header.Get(HeaderAMR))
	channel := strings.TrimSpace(r.Header.Get(HeaderChannel))
	tsRaw := strings.TrimSpace(r.Header.Get(HeaderTimestamp))
	sigRaw := strings.TrimSpace(r.Header.Get(HeaderSignature))

	if modID == "" || sub == "" || tsRaw == "" || sigRaw == "" {
		return Caller{}, errors.New("missing proxy assertion headers")
	}
	if modID != expectedModuleID {
		return Caller{}, fmt.Errorf("module id mismatch: %q", modID)
	}
	tsUnix, err := strconv.ParseInt(tsRaw, 10, 64)
	if err != nil {
		return Caller{}, errors.New("invalid proxy timestamp")
	}
	if maxSkew <= 0 {
		maxSkew = DefaultProxyMaxSkew
	}
	skew := now.UTC().Sub(time.Unix(tsUnix, 0).UTC())
	if skew < 0 {
		skew = -skew
	}
	if skew > maxSkew {
		return Caller{}, errors.New("proxy assertion expired")
	}

	wantSig := SignProxyAssertion(secret, modID, sub, email, groupsRaw, authTimeRaw, amrRaw, channel, tsRaw)
	if subtle.ConstantTimeCompare([]byte(strings.ToLower(sigRaw)), []byte(wantSig)) != 1 {
		return Caller{}, errors.New("invalid proxy signature")
	}

	var authTime time.Time
	if authTimeRaw != "" {
		if atUnix, atErr := strconv.ParseInt(authTimeRaw, 10, 64); atErr == nil && atUnix > 0 {
			authTime = time.Unix(atUnix, 0).UTC()
		}
	}
	if channel == "" {
		channel = "WEB_INTERACTIVE"
	}
	return Caller{
		Sub:      sub,
		Email:    email,
		Groups:   splitCSV(groupsRaw),
		AuthTime: authTime,
		AMR:      splitCSV(amrRaw),
		Channel:  channel,
	}, nil
}

// RequireStepUp enforces recency (auth_time) and optional hardware passkey AMR/ACR.
// Fails closed if auth_time is zero or in the future (> now + 60s).
func RequireStepUp(caller Caller, maxAgeMinutes int, requirePasskey bool, policy StepUpPolicy, now time.Time) (int, *ErrorBody) {
	pol := policy.effective()
	if requirePasskey && !matchesPasskey(caller.AMR, caller.ACR, pol) {
		return http.StatusForbidden, &ErrorBody{
			Code:    "PASSKEY_REQUIRED",
			Message: "Phishing-resistant passkey verification is required.",
		}
	}
	if maxAgeMinutes > 0 {
		if caller.AuthTime.IsZero() ||
			caller.AuthTime.UTC().After(now.UTC().Add(60*time.Second)) ||
			now.UTC().Sub(caller.AuthTime.UTC()) > time.Duration(maxAgeMinutes)*time.Minute {
			return http.StatusForbidden, &ErrorBody{
				Code:    "FRESH_AUTH_REQUIRED",
				Message: "Recent re-authentication is required.",
			}
		}
	}
	return 0, nil
}

func matchesPasskey(amr []string, acr string, pol StepUpPolicy) bool {
	for _, a := range amr {
		norm := strings.ToLower(strings.TrimSpace(a))
		for _, allowed := range pol.PasskeyAMRs {
			if norm == strings.ToLower(strings.TrimSpace(allowed)) {
				return true
			}
		}
	}
	if acrNorm := strings.ToLower(strings.TrimSpace(acr)); acrNorm != "" {
		for _, allowed := range pol.PasskeyACRs {
			if acrNorm == strings.ToLower(strings.TrimSpace(allowed)) {
				return true
			}
		}
	}
	return false
}

func splitCSV(raw string) []string {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	parts := strings.Split(raw, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if t := strings.TrimSpace(p); t != "" {
			out = append(out, t)
		}
	}
	return out
}

func isLoopbackHostname(host string) bool {
	h := strings.ToLower(strings.Trim(host, "[]"))
	return h == "127.0.0.1" || h == "localhost" || h == "::1"
}

func validateIssuerOrJWKSURL(rawURL string) (*url.URL, error) {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || u.Host == "" {
		return nil, fmt.Errorf("remotemodule: invalid URL %q", rawURL)
	}
	if u.User != nil {
		return nil, fmt.Errorf("remotemodule: URL must not include credentials")
	}
	switch strings.ToLower(u.Scheme) {
	case "https":
		return u, nil
	case "http":
		if os.Getenv("REMOTE_ALLOW_LOOPBACK_OIDC") == "1" && isLoopbackHostname(u.Hostname()) {
			return u, nil
		}
		return nil, fmt.Errorf("remotemodule: insecure HTTP OIDC URL %q rejected (set REMOTE_ALLOW_LOOPBACK_OIDC=1 for loopback tests only)", rawURL)
	default:
		return nil, fmt.Errorf("remotemodule: unsupported OIDC URL scheme %q", u.Scheme)
	}
}

// OIDCConfig configures native mobile Bearer JWT verification against an OIDC issuer.
type OIDCConfig struct {
	Issuer           string
	MobileClientID   string
	ResourceAudience string
	JWKSURL          string // Optional override; discovered from Issuer if empty.
	HTTPClient       *http.Client
	Now              func() time.Time
	ClockSkew        time.Duration
	MinRefreshGap    time.Duration
}

// OIDCVerifier verifies RS256 and ES256 OIDC Bearer JWTs with cached JWKS rotation.
type OIDCVerifier struct {
	cfg     OIDCConfig
	issuer  string
	client  *http.Client
	now     func() time.Time
	skew    time.Duration
	minGap  time.Duration
	mu      sync.RWMutex
	jwksURL string
	keys    map[string]any // kid -> *rsa.PublicKey | *ecdsa.PublicKey
	lastRef time.Time
}

// NewOIDCVerifier constructs a fail-closed OIDCVerifier.
func NewOIDCVerifier(cfg OIDCConfig) (*OIDCVerifier, error) {
	u, err := validateIssuerOrJWKSURL(cfg.Issuer)
	if err != nil {
		return nil, err
	}
	normIssuer := strings.TrimRight(u.String(), "/")
	if cfg.JWKSURL != "" {
		if _, err := validateIssuerOrJWKSURL(cfg.JWKSURL); err != nil {
			return nil, err
		}
	}
	if strings.TrimSpace(cfg.MobileClientID) == "" && strings.TrimSpace(cfg.ResourceAudience) == "" {
		return nil, errors.New("remotemodule: MobileClientID or ResourceAudience is required")
	}
	hc := cfg.HTTPClient
	if hc == nil {
		hc = &http.Client{
			Timeout: 5 * time.Second,
			CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
				return errors.New("redirects disabled for OIDC discovery/JWKS")
			},
		}
	} else if hc.CheckRedirect == nil {
		cp := *hc
		cp.CheckRedirect = func(_ *http.Request, _ []*http.Request) error {
			return errors.New("redirects disabled for OIDC discovery/JWKS")
		}
		hc = &cp
	}
	nowFn := cfg.Now
	if nowFn == nil {
		nowFn = time.Now
	}
	skew := cfg.ClockSkew
	if skew <= 0 {
		skew = 60 * time.Second
	}
	minGap := cfg.MinRefreshGap
	if minGap <= 0 {
		minGap = 5 * time.Second
	}
	return &OIDCVerifier{
		cfg:     cfg,
		issuer:  normIssuer,
		client:  hc,
		now:     nowFn,
		skew:    skew,
		minGap:  minGap,
		jwksURL: cfg.JWKSURL,
		keys:    make(map[string]any),
	}, nil
}

func (v *OIDCVerifier) fetchBoundedJSON(ctx context.Context, targetURL string, out any) error {
	if _, err := validateIssuerOrJWKSURL(targetURL); err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, targetURL, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Accept-Encoding", "identity")
	resp, err := v.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("OIDC fetch %s returned HTTP %d", targetURL, resp.StatusCode)
	}
	if strings.TrimSpace(resp.Header.Get("Content-Encoding")) != "" {
		return errors.New("OIDC discovery/JWKS Content-Encoding rejected")
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, MaxBodyBytes+1))
	if err != nil {
		return err
	}
	if len(raw) > MaxBodyBytes {
		return errors.New("OIDC discovery/JWKS response exceeds 64 KiB cap")
	}
	return json.Unmarshal(raw, out)
}

type jwkDoc struct {
	Keys []jwkKey `json:"keys"`
}

type jwkKey struct {
	Kty string `json:"kty"`
	Kid string `json:"kid"`
	Use string `json:"use"`
	Alg string `json:"alg"`
	N   string `json:"n"`
	E   string `json:"e"`
	Crv string `json:"crv"`
	X   string `json:"x"`
	Y   string `json:"y"`
}

func (v *OIDCVerifier) refreshJWKS(ctx context.Context, force bool) error {
	v.mu.Lock()
	if !force && len(v.keys) > 0 {
		v.mu.Unlock()
		return nil
	}
	if !v.lastRef.IsZero() && v.now().UTC().Sub(v.lastRef) < v.minGap {
		v.mu.Unlock()
		return errors.New("JWKS refresh rate-limited")
	}
	jwksURL := v.jwksURL
	v.lastRef = v.now().UTC()
	v.mu.Unlock()

	if jwksURL == "" {
		var disc struct {
			Issuer  string `json:"issuer"`
			JWKSURI string `json:"jwks_uri"`
		}
		if err := v.fetchBoundedJSON(ctx, v.issuer+"/.well-known/openid-configuration", &disc); err != nil {
			return err
		}
		if strings.TrimSpace(disc.Issuer) == "" || strings.TrimRight(strings.TrimSpace(disc.Issuer), "/") != v.issuer {
			return fmt.Errorf("OIDC discovery issuer missing or mismatch: got %q, want %q", disc.Issuer, v.issuer)
		}
		if _, err := validateIssuerOrJWKSURL(disc.JWKSURI); err != nil {
			return err
		}
		jwksURL = disc.JWKSURI
	}

	var doc jwkDoc
	if err := v.fetchBoundedJSON(ctx, jwksURL, &doc); err != nil {
		return err
	}
	parsed := make(map[string]any, len(doc.Keys))
	for _, k := range doc.Keys {
		if strings.TrimSpace(k.Kid) == "" {
			continue
		}
		if k.Use != "" && k.Use != "sig" {
			continue
		}
		switch k.Kty {
		case "RSA":
			nBytes, errN := base64.RawURLEncoding.DecodeString(k.N)
			eBytes, errE := base64.RawURLEncoding.DecodeString(k.E)
			if errN != nil || errE != nil || len(nBytes) < 256 || len(eBytes) == 0 || len(eBytes) > 4 {
				continue
			}
			var eInt int
			for _, b := range eBytes {
				eInt = (eInt << 8) | int(b)
			}
			if eInt < 3 || eInt%2 == 0 {
				continue
			}
			n := new(big.Int).SetBytes(nBytes)
			if n.BitLen() < 2048 {
				continue
			}
			parsed[k.Kid] = &rsa.PublicKey{N: n, E: eInt}
		case "EC":
			if k.Crv != "P-256" {
				continue
			}
			xBytes, errX := base64.RawURLEncoding.DecodeString(k.X)
			yBytes, errY := base64.RawURLEncoding.DecodeString(k.Y)
			if errX != nil || errY != nil || len(xBytes) == 0 || len(yBytes) == 0 {
				continue
			}
			x := new(big.Int).SetBytes(xBytes)
			y := new(big.Int).SetBytes(yBytes)
			if !elliptic.P256().IsOnCurve(x, y) {
				continue
			}
			parsed[k.Kid] = &ecdsa.PublicKey{
				Curve: elliptic.P256(),
				X:     x,
				Y:     y,
			}
		}
	}
	if len(parsed) == 0 {
		return errors.New("JWKS contained no usable RS256/ES256 signing keys")
	}
	v.mu.Lock()
	v.jwksURL = jwksURL
	v.keys = parsed
	v.mu.Unlock()
	return nil
}

func (v *OIDCVerifier) lookupKey(ctx context.Context, kid string) (any, error) {
	v.mu.RLock()
	key, ok := v.keys[kid]
	v.mu.RUnlock()
	if ok {
		return key, nil
	}
	if err := v.refreshJWKS(ctx, true); err != nil {
		return nil, err
	}
	v.mu.RLock()
	key, ok = v.keys[kid]
	v.mu.RUnlock()
	if !ok {
		return nil, fmt.Errorf("unknown JWK kid %q", kid)
	}
	return key, nil
}

// VerifyToken parses and verifies a Bearer JWT against the configured OIDC issuer.
func (v *OIDCVerifier) VerifyToken(ctx context.Context, rawToken string) (Caller, error) {
	parts := strings.Split(strings.TrimSpace(rawToken), ".")
	if len(parts) != 3 {
		return Caller{}, errors.New("malformed JWT")
	}
	hdrBytes, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return Caller{}, errors.New("invalid JWT header encoding")
	}
	var hdr struct {
		Alg string `json:"alg"`
		Kid string `json:"kid"`
	}
	if err := json.Unmarshal(hdrBytes, &hdr); err != nil {
		return Caller{}, errors.New("invalid JWT header JSON")
	}
	if hdr.Alg != "RS256" && hdr.Alg != "ES256" {
		return Caller{}, fmt.Errorf("unsupported JWT alg %q", hdr.Alg)
	}

	pubKey, err := v.lookupKey(ctx, hdr.Kid)
	if err != nil {
		return Caller{}, err
	}
	sigBytes, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil {
		return Caller{}, errors.New("invalid JWT signature encoding")
	}
	signed := []byte(parts[0] + "." + parts[1])
	digest := sha256.Sum256(signed)

	switch hdr.Alg {
	case "RS256":
		rsaKey, ok := pubKey.(*rsa.PublicKey)
		if !ok {
			return Caller{}, errors.New("JWT alg/key mismatch (expected RSA)")
		}
		if err := rsa.VerifyPKCS1v15(rsaKey, crypto.SHA256, digest[:], sigBytes); err != nil {
			return Caller{}, errors.New("invalid RSA JWT signature")
		}
	case "ES256":
		ecKey, ok := pubKey.(*ecdsa.PublicKey)
		if !ok {
			return Caller{}, errors.New("JWT alg/key mismatch (expected ECDSA P-256)")
		}
		if len(sigBytes) != 64 {
			return Caller{}, errors.New("invalid ES256 signature length")
		}
		rInt := new(big.Int).SetBytes(sigBytes[:32])
		sInt := new(big.Int).SetBytes(sigBytes[32:])
		if !ecdsa.Verify(ecKey, digest[:], rInt, sInt) {
			return Caller{}, errors.New("invalid ECDSA JWT signature")
		}
	}

	payloadBytes, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return Caller{}, errors.New("invalid JWT payload encoding")
	}
	var claims map[string]any
	if err := json.Unmarshal(payloadBytes, &claims); err != nil {
		return Caller{}, errors.New("invalid JWT payload JSON")
	}

	iss, _ := claims["iss"].(string)
	if strings.TrimRight(iss, "/") != v.issuer {
		return Caller{}, fmt.Errorf("JWT issuer mismatch: %q", iss)
	}
	if !audMatches(claims["aud"], v.cfg.MobileClientID, v.cfg.ResourceAudience) {
		return Caller{}, errors.New("JWT audience mismatch")
	}
	now := v.now().UTC()
	exp := claimUnixTime(claims, "exp")
	if exp.IsZero() || now.After(exp.Add(v.skew)) {
		return Caller{}, errors.New("JWT expired")
	}
	if nbf := claimUnixTime(claims, "nbf"); !nbf.IsZero() && now.Add(v.skew).Before(nbf) {
		return Caller{}, errors.New("JWT not yet valid")
	}
	sub, _ := claims["sub"].(string)
	sub = strings.TrimSpace(sub)
	if sub == "" {
		return Caller{}, errors.New("JWT missing sub claim")
	}
	email, _ := claims["email"].(string)
	acr, _ := claims["acr"].(string)
	channel := "MOBILE_INTERACTIVE"
	if azp, ok := claims["azp"].(string); ok && strings.TrimSpace(azp) != "" {
		channel = "OIDC:" + StripBiDiAndControl(strings.TrimSpace(azp))
	} else if cid, ok := claims["client_id"].(string); ok && strings.TrimSpace(cid) != "" {
		channel = "OIDC:" + StripBiDiAndControl(strings.TrimSpace(cid))
	}

	// Never fabricate AuthTime = Now(); leave zero when absent so RequireStepUp fails closed.
	return Caller{
		Sub:      sub,
		Email:    strings.TrimSpace(email),
		AuthTime: claimUnixTime(claims, "auth_time"),
		AMR:      claimStringSlice(claims, "amr"),
		ACR:      strings.TrimSpace(acr),
		Channel:  channel,
	}, nil
}

func audMatches(raw any, clientID, resource string) bool {
	check := func(s string) bool {
		t := strings.TrimSpace(s)
		return (clientID != "" && t == clientID) || (resource != "" && t == resource)
	}
	switch v := raw.(type) {
	case string:
		return check(v)
	case []any:
		for _, item := range v {
			if s, ok := item.(string); ok && check(s) {
				return true
			}
		}
	case []string:
		for _, s := range v {
			if check(s) {
				return true
			}
		}
	}
	return false
}

func claimUnixTime(claims map[string]any, key string) time.Time {
	raw, ok := claims[key]
	if !ok || raw == nil {
		return time.Time{}
	}
	switch v := raw.(type) {
	case float64:
		if v > 0 {
			return time.Unix(int64(v), 0).UTC()
		}
	case int64:
		if v > 0 {
			return time.Unix(v, 0).UTC()
		}
	case string:
		if n, err := strconv.ParseInt(strings.TrimSpace(v), 10, 64); err == nil && n > 0 {
			return time.Unix(n, 0).UTC()
		}
	}
	return time.Time{}
}

func claimStringSlice(claims map[string]any, key string) []string {
	raw, ok := claims[key]
	if !ok || raw == nil {
		return nil
	}
	switch v := raw.(type) {
	case []string:
		return v
	case []any:
		out := make([]string, 0, len(v))
		for _, item := range v {
			if s, ok := item.(string); ok && strings.TrimSpace(s) != "" {
				out = append(out, strings.TrimSpace(s))
			}
		}
		return out
	case string:
		return splitCSV(v)
	}
	return nil
}
