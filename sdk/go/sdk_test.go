// SPDX-License-Identifier: Apache-2.0

package remotemodule

import (
	"bytes"
	"context"
	"crypto"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestGoldenConfirmHashAndBiDi(t *testing.T) {
	const want = "ffb2bfebb3b5f79b2f800be1de5293e93c9dfa2185aea67f0233319ee64c249e"
	got := ComputeDisplayedConfirmHash("freeze_budget", "Freeze task budget?", "Halts further spend for run wf-1.", map[string]string{"b": "2", "a": "1"})
	if got != want {
		t.Fatalf("got %s, want %s", got, want)
	}
	bidi := ComputeDisplayedConfirmHash("freeze_budget", "Freeze\u202E task budget?", "Halts further spend for run wf-1.\u200F\u061C", map[string]string{"a": "1", "b": "2"})
	if bidi != want {
		t.Fatalf("bidi strip mismatch: got %s, want %s", bidi, want)
	}
}

func TestActionPayloadHashLengthPrefixedNoCollision(t *testing.T) {
	r1 := ActionRequest{
		ActionID: "act",
		Params:   map[string]string{"a": "1\x1f2"},
		Inputs:   map[string]string{"b": "3"},
	}
	r2 := ActionRequest{
		ActionID: "act",
		Params:   map[string]string{"a": "1"},
		Inputs:   map[string]string{"2": "", "b": "3"},
	}
	if ActionPayloadHash(r1) == ActionPayloadHash(r2) {
		t.Fatal("expected distinct hashes for embedded delimiter payloads")
	}
}

func TestVerifyProxyHMACAndStepUpPolicies(t *testing.T) {
	now := time.Date(2026, 12, 26, 18, 0, 0, 0, time.UTC)
	ts := strconv.FormatInt(now.Unix(), 10)
	at := strconv.FormatInt(now.Add(-time.Minute).Unix(), 10)
	const secret = "hmac-secret-123"
	req := httptest.NewRequest(http.MethodPost, "/v1alpha1/manifest", nil)
	req.Header.Set(HeaderModuleID, "mod-1")
	req.Header.Set(HeaderSub, "alice")
	req.Header.Set(HeaderEmail, "alice@example.com")
	req.Header.Set(HeaderAuthTime, at)
	req.Header.Set(HeaderAMR, "swk")
	req.Header.Set(HeaderTimestamp, ts)
	req.Header.Set(HeaderSignature, SignProxyAssertion(secret, "mod-1", "alice", "alice@example.com", "", at, "swk", "", ts))

	if _, err := VerifyProxyHMACAssertion(req, "", secret, DefaultProxyMaxSkew, now); err == nil {
		t.Fatal("expected empty expectedModuleID to fail closed")
	}
	caller, err := VerifyProxyHMACAssertion(req, "mod-1", secret, DefaultProxyMaxSkew, now)
	if err != nil {
		t.Fatalf("VerifyProxyHMACAssertion: %v", err)
	}
	// swk must be rejected for passkey actions.
	if st, eb := RequireStepUp(caller, 15, true, DefaultStepUpPolicy(), now); st != http.StatusForbidden || eb.Code != "PASSKEY_REQUIRED" {
		t.Fatalf("expected 403 PASSKEY_REQUIRED for swk, got %d %+v", st, eb)
	}
	// Okta phr and Entra ngcmfa ACRs satisfy default StepUpPolicy.
	for _, acr := range []string{"phr", "ngcmfa"} {
		c := caller
		c.ACR = acr
		if st, eb := RequireStepUp(c, 15, true, DefaultStepUpPolicy(), now); st != 0 || eb != nil {
			t.Fatalf("expected ACR %q to satisfy passkey policy, got %d %+v", acr, st, eb)
		}
	}
	// Future auth_time > now+60s fails closed.
	future := caller
	future.AuthTime = now.Add(2 * time.Minute)
	if st, eb := RequireStepUp(future, 15, false, DefaultStepUpPolicy(), now); st != http.StatusForbidden || eb.Code != "FRESH_AUTH_REQUIRED" {
		t.Fatalf("expected future auth_time to fail closed, got %d %+v", st, eb)
	}
}

func mintRSAJWT(t *testing.T, key *rsa.PrivateKey, kid string, claims map[string]any) string {
	t.Helper()
	hdrJSON, _ := json.Marshal(map[string]string{"alg": "RS256", "kid": kid, "typ": "JWT"})
	payJSON, _ := json.Marshal(claims)
	signed := base64.RawURLEncoding.EncodeToString(hdrJSON) + "." + base64.RawURLEncoding.EncodeToString(payJSON)
	d := sha256.Sum256([]byte(signed))
	sig, err := rsa.SignPKCS1v15(rand.Reader, key, crypto.SHA256, d[:])
	if err != nil {
		t.Fatalf("sign RSA JWT: %v", err)
	}
	return signed + "." + base64.RawURLEncoding.EncodeToString(sig)
}

func mintES256JWT(t *testing.T, key *ecdsa.PrivateKey, kid string, claims map[string]any) string {
	t.Helper()
	hdrJSON, _ := json.Marshal(map[string]string{"alg": "ES256", "kid": kid, "typ": "JWT"})
	payJSON, _ := json.Marshal(claims)
	signed := base64.RawURLEncoding.EncodeToString(hdrJSON) + "." + base64.RawURLEncoding.EncodeToString(payJSON)
	d := sha256.Sum256([]byte(signed))
	r, s, err := ecdsa.Sign(rand.Reader, key, d[:])
	if err != nil {
		t.Fatalf("sign ES256 JWT: %v", err)
	}
	sig := make([]byte, 64)
	r.FillBytes(sig[:32])
	s.FillBytes(sig[32:])
	return signed + "." + base64.RawURLEncoding.EncodeToString(sig)
}

func TestOIDCVerifierRS256ES256RotationAndLoopbackGuard(t *testing.T) {
	// Non-loopback HTTP must fail closed even with REMOTE_ALLOW_LOOPBACK_OIDC=1.
	t.Setenv("REMOTE_ALLOW_LOOPBACK_OIDC", "1")
	if _, err := NewOIDCVerifier(OIDCConfig{Issuer: "http://evil.example.com", MobileClientID: "c1"}); err == nil {
		t.Fatal("expected non-loopback HTTP issuer to fail closed")
	}
	// Loopback HTTP must fail closed when REMOTE_ALLOW_LOOPBACK_OIDC is unset.
	t.Setenv("REMOTE_ALLOW_LOOPBACK_OIDC", "")
	if _, err := NewOIDCVerifier(OIDCConfig{Issuer: "http://127.0.0.1:9999", MobileClientID: "c1"}); err == nil {
		t.Fatal("expected loopback HTTP issuer to fail closed without opt-in env")
	}

	t.Setenv("REMOTE_ALLOW_LOOPBACK_OIDC", "1")
	rsaKey1, _ := rsa.GenerateKey(rand.Reader, 2048)
	ecKey2, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)

	var mu sync.Mutex
	var currentKeys []map[string]string
	setRSA := func(k *rsa.PrivateKey, kid string) {
		e := make([]byte, 0, 4)
		for v := k.E; v > 0; v >>= 8 {
			e = append([]byte{byte(v & 0xff)}, e...)
		}
		mu.Lock()
		currentKeys = []map[string]string{{
			"kty": "RSA", "kid": kid, "use": "sig", "alg": "RS256",
			"n": base64.RawURLEncoding.EncodeToString(k.N.Bytes()),
			"e": base64.RawURLEncoding.EncodeToString(e),
		}}
		mu.Unlock()
	}
	setEC := func(k *ecdsa.PrivateKey, kid string) {
		xb := make([]byte, 32)
		yb := make([]byte, 32)
		k.X.FillBytes(xb)
		k.Y.FillBytes(yb)
		mu.Lock()
		currentKeys = []map[string]string{{
			"kty": "EC", "kid": kid, "use": "sig", "alg": "ES256", "crv": "P-256",
			"x": base64.RawURLEncoding.EncodeToString(xb),
			"y": base64.RawURLEncoding.EncodeToString(yb),
		}}
		mu.Unlock()
	}
	setRSA(rsaKey1, "k1")

	var oidcSrv *httptest.Server
	oidcSrv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/.well-known/openid-configuration" {
			_ = json.NewEncoder(w).Encode(map[string]string{
				"issuer":   oidcSrv.URL,
				"jwks_uri": oidcSrv.URL + "/jwks",
			})
			return
		}
		mu.Lock()
		keys := currentKeys
		mu.Unlock()
		_ = json.NewEncoder(w).Encode(map[string]any{"keys": keys})
	}))
	defer oidcSrv.Close()

	now := time.Now().UTC()
	v, err := NewOIDCVerifier(OIDCConfig{
		Issuer:         oidcSrv.URL,
		MobileClientID: "remote-mobile",
		MinRefreshGap:  time.Millisecond,
		Now:            func() time.Time { return now },
	})
	if err != nil {
		t.Fatalf("NewOIDCVerifier: %v", err)
	}

	// Verify RS256 with k1.
	tok1 := mintRSAJWT(t, rsaKey1, "k1", map[string]any{
		"iss":       oidcSrv.URL,
		"aud":       "remote-mobile",
		"sub":       "alice",
		"email":     "alice@example.com",
		"exp":       now.Add(time.Hour).Unix(),
		"auth_time": now.Add(-time.Minute).Unix(),
		"amr":       []string{"hwk"},
	})
	c1, err := v.VerifyToken(context.Background(), tok1)
	if err != nil || c1.Sub != "alice" || c1.AuthTime.IsZero() {
		t.Fatalf("VerifyToken RS256 failed: caller=%+v err=%v", c1, err)
	}

	// Rotate JWKS to ES256 k2 and verify automatic refresh on unknown kid.
	now = now.Add(time.Second)
	setEC(ecKey2, "k2")
	tok2 := mintES256JWT(t, ecKey2, "k2", map[string]any{
		"iss": oidcSrv.URL,
		"aud": []string{"other", "remote-mobile"},
		"sub": "bob",
		"exp": now.Add(time.Hour).Unix(),
		"acr": "phr",
	})
	c2, err := v.VerifyToken(context.Background(), tok2)
	if err != nil || c2.Sub != "bob" || !c2.AuthTime.IsZero() || c2.ACR != "phr" {
		t.Fatalf("VerifyToken ES256 rotated failed: caller=%+v err=%v", c2, err)
	}

	// Reject alg=none.
	noneHdr := base64.RawURLEncoding.EncodeToString([]byte(`{"alg":"none","kid":"k2"}`))
	nonePay := base64.RawURLEncoding.EncodeToString([]byte(`{"sub":"mallory"}`))
	if _, err := v.VerifyToken(context.Background(), noneHdr+"."+nonePay+"."); err == nil {
		t.Fatal("expected alg=none to be rejected")
	}
}

type failingIdemStore struct{ err error }

func (f failingIdemStore) Get(context.Context, string) (*IdempotencyEntry, bool, error) {
	return nil, false, f.err
}
func (f failingIdemStore) Set(context.Context, string, IdempotencyEntry, time.Duration) error {
	return nil
}

func TestModuleAppFullHTTPLifecycle(t *testing.T) {
	now := time.Date(2026, 12, 26, 18, 0, 0, 0, time.UTC)
	const secret = "app-hmac-secret"
	var app *ModuleApp
	var err error
	capUSD := 10.0
	runs := 0

	app, err = NewModuleApp(Config{
		ModuleID:    "spend-demo",
		DisplayName: "Spend Demo",
		CellRegion:  "us",
		HMACSecret:  secret,
		Now:         func() time.Time { return now },
		OnScreen: func(_ context.Context, caller Caller, req ScreenRequest) (ViewResponse, error) {
			if req.ScreenID != "overview" {
				return ViewResponse{}, &HTTPError{Status: http.StatusNotFound, Body: ErrorBody{Code: "NOT_FOUND", Message: "Missing screen"}}
			}
			etag, _ := app.MintViewETag(caller, "active:10.00", []ActionDigestInput{{
				ActionID: "adjust", ConfirmTitle: "Adjust?", ConfirmSummary: "Cap $10", Params: map[string]string{"id": "1"},
			}})
			return ViewResponse{Title: "Spend", ViewETag: etag, Blocks: []any{}}, nil
		},
		OnAction: func(ctx context.Context, caller Caller, req ActionRequest) (ActionResponse, error) {
			if st, eb := app.RequireStepUp(caller, 15, false); eb != nil {
				return ActionResponse{}, &HTTPError{Status: st, Body: *eb}
			}
			if st, eb := app.VerifyViewAndConfirm(caller, "active:10.00", req); eb != nil {
				return ActionResponse{}, &HTTPError{Status: st, Body: *eb}
			}
			if strings.TrimSpace(req.Reason) == "" {
				return ActionResponse{}, &ValidationError{Message: "Fix fields", FieldErrors: map[string]string{"reason": "Required."}}
			}
			resp, st, eb := app.RunIdempotent(ctx, caller, req, time.Hour, func() (ActionResponse, error) {
				runs++
				capUSD = 25.0
				return ActionResponse{StatusMessage: "Updated", Tone: "good", RefreshView: true}, nil
			})
			if eb != nil {
				return ActionResponse{}, &HTTPError{Status: st, Body: *eb}
			}
			return resp, nil
		},
	})
	if err != nil {
		t.Fatalf("NewModuleApp: %v", err)
	}
	h := app.Handler()

	signed := func(path, ct string, raw []byte) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(raw))
		if ct != "" {
			req.Header.Set("Content-Type", ct)
		}
		ts := strconv.FormatInt(now.Unix(), 10)
		at := strconv.FormatInt(now.Add(-time.Minute).Unix(), 10)
		req.Header.Set(HeaderModuleID, "spend-demo")
		req.Header.Set(HeaderSub, "alice")
		req.Header.Set(HeaderAuthTime, at)
		req.Header.Set(HeaderTimestamp, ts)
		req.Header.Set(HeaderSignature, SignProxyAssertion(secret, "spend-demo", "alice", "", "", at, "", "", ts))
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	// 415 non-JSON
	if r := signed("/v1alpha1/manifest", "text/plain", []byte(`{}`)); r.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("expected 415, got %d", r.Code)
	}
	// 413 > 64 KiB
	if r := signed("/v1alpha1/manifest", "application/json", make([]byte, MaxBodyBytes+10)); r.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("expected 413, got %d", r.Code)
	}
	// 401 unauthenticated
	unauth := httptest.NewRequest(http.MethodPost, "/v1alpha1/manifest", strings.NewReader(`{"client":{}}`))
	unauth.Header.Set("Content-Type", "application/json")
	unauthRec := httptest.NewRecorder()
	h.ServeHTTP(unauthRec, unauth)
	if unauthRec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401, got %d", unauthRec.Code)
	}

	// Screen -> mint viewEtag
	scrBody, _ := json.Marshal(ScreenRequest{ScreenID: "overview"})
	scrRec := signed("/v1alpha1/screen", "application/json", scrBody)
	if scrRec.Code != http.StatusOK {
		t.Fatalf("screen failed: %d %s", scrRec.Code, scrRec.Body.String())
	}
	var view ViewResponse
	_ = json.Unmarshal(scrRec.Body.Bytes(), &view)

	// 422 validation error does not consume idempotencyKey
	ch := ComputeDisplayedConfirmHash("adjust", "Adjust?", "Cap $10", map[string]string{"id": "1"})
	badAct, _ := json.Marshal(ActionRequest{
		ActionID: "adjust", Params: map[string]string{"id": "1"}, Reason: "",
		ExpectedViewETag: view.ViewETag, DisplayedConfirmHash: ch, IdempotencyKey: "k1",
	})
	if r := signed("/v1alpha1/action", "application/json", badAct); r.Code != http.StatusUnprocessableEntity {
		t.Fatalf("expected 422, got %d %s", r.Code, r.Body.String())
	}

	// 200 execute + replay + 409 conflict
	okAct, _ := json.Marshal(ActionRequest{
		ActionID: "adjust", Params: map[string]string{"id": "1"}, Reason: "Headroom",
		ExpectedViewETag: view.ViewETag, DisplayedConfirmHash: ch, IdempotencyKey: "k1",
	})
	if r := signed("/v1alpha1/action", "application/json", okAct); r.Code != http.StatusOK || capUSD != 25.0 || runs != 1 {
		t.Fatalf("expected 200 run=1, got %d %s runs=%d", r.Code, r.Body.String(), runs)
	}
	if r := signed("/v1alpha1/action", "application/json", okAct); r.Code != http.StatusOK || runs != 1 {
		t.Fatalf("expected idempotent replay 200 run=1, got %d runs=%d", r.Code, runs)
	}
	conflictAct, _ := json.Marshal(ActionRequest{
		ActionID: "adjust", Params: map[string]string{"id": "1"}, Reason: "Different",
		ExpectedViewETag: view.ViewETag, DisplayedConfirmHash: ch, IdempotencyKey: "k1",
	})
	if r := signed("/v1alpha1/action", "application/json", conflictAct); r.Code != http.StatusConflict || !strings.Contains(r.Body.String(), "IDEMPOTENCY_KEY_CONFLICT") {
		t.Fatalf("expected 409 IDEMPOTENCY_KEY_CONFLICT, got %d %s", r.Code, r.Body.String())
	}

	// 503 when IdempotencyStore.Get fails closed
	_, st, eb := RunIdempotent(context.Background(), failingIdemStore{err: errors.New("down")}, Caller{Sub: "alice"}, ActionRequest{ActionID: "adjust", IdempotencyKey: "k2"}, time.Hour, func() (ActionResponse, error) {
		return ActionResponse{}, nil
	})
	if st != http.StatusServiceUnavailable || eb == nil {
		t.Fatalf("expected 503 on store error, got %d %+v", st, eb)
	}
}
