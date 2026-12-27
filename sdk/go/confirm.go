// SPDX-License-Identifier: Apache-2.0

package remotemodule

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"
)

// StripBiDiAndControl removes ASCII/C1 control chars and Unicode BiDi/zero-width
// formatting characters identically to the TypeScript client and Python SDK.
func StripBiDiAndControl(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for _, r := range s {
		if r <= 0x1f || (r >= 0x7f && r <= 0x9f) || r == 0x061c ||
			(r >= 0x200b && r <= 0x200f) || (r >= 0x2028 && r <= 0x202e) ||
			(r >= 0x2060 && r <= 0x206f) || r == 0xfeff {
			continue
		}
		b.WriteRune(r)
	}
	return b.String()
}

// ComputeDisplayedConfirmHash produces the canonical SHA-256 hex digest matching
// @divergedev/remote-plugin-modules computeDisplayedConfirmHash and Python SDK.
func ComputeDisplayedConfirmHash(actionID, confirmTitle, confirmSummary string, params map[string]string) string {
	h := sha256.New()
	writeNull := func(s string) {
		_, _ = h.Write([]byte(StripBiDiAndControl(s)))
		_, _ = h.Write([]byte{0})
	}
	writeNull("v1alpha1")
	writeNull(actionID)
	writeNull(confirmTitle)
	writeNull(confirmSummary)
	if len(params) > 0 {
		keys := make([]string, 0, len(params))
		for k := range params {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		for _, k := range keys {
			writeNull(k + "=" + params[k])
		}
	}
	return hex.EncodeToString(h.Sum(nil))
}

func writeLenPrefixed(w interface{ Write([]byte) (int, error) }, s string) {
	_, _ = fmt.Fprintf(w, "%d:%s", len(s), s)
}

func writeLenPrefixedMap(w interface{ Write([]byte) (int, error) }, m map[string]string) {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	_, _ = fmt.Fprintf(w, "%d;", len(keys))
	for _, k := range keys {
		writeLenPrefixed(w, k)
		writeLenPrefixed(w, m[k])
	}
}

// ActionPayloadHash computes a collision-free SHA-256 hex digest over the semantic
// fields of an ActionRequest using length-prefixed framing so embedded \x00, \x1f,
// or '=' characters in keys or values can never collide.
func ActionPayloadHash(req ActionRequest) string {
	h := sha256.New()
	writeLenPrefixed(h, "v1alpha1")
	writeLenPrefixed(h, req.ActionID)
	writeLenPrefixedMap(h, req.Params)
	writeLenPrefixedMap(h, req.Inputs)
	writeLenPrefixed(h, req.Reason)
	writeLenPrefixed(h, req.DisplayedConfirmHash)
	return hex.EncodeToString(h.Sum(nil))
}

type viewETagClaims struct {
	Sub            string            `json:"sub"`
	ModuleID       string            `json:"mid"`
	StateDigest    string            `json:"sd"`
	ConfirmDigests map[string]string `json:"cd"`
	Exp            int64             `json:"exp"`
}

// MintViewETag mints an HMAC-SHA256 signed viewEtag binding caller sub, moduleId,
// actionable stateDigest, confirmation digests, and expiry.
func MintViewETag(secret []byte, caller Caller, moduleID, stateDigest string, actions []ActionDigestInput, now time.Time) (string, error) {
	if len(secret) == 0 {
		return "", fmt.Errorf("remotemodule: viewEtag secret is required")
	}
	digests := make(map[string]string, len(actions))
	for _, a := range actions {
		digests[a.ActionID] = ComputeDisplayedConfirmHash(a.ActionID, a.ConfirmTitle, a.ConfirmSummary, a.Params)
	}
	claims := viewETagClaims{
		Sub:            caller.Sub,
		ModuleID:       moduleID,
		StateDigest:    stateDigest,
		ConfirmDigests: digests,
		Exp:            now.UTC().Add(DefaultViewETagTTL).Unix(),
	}
	payload, err := json.Marshal(claims)
	if err != nil {
		return "", err
	}
	encoded := base64.RawURLEncoding.EncodeToString(payload)
	mac := hmac.New(sha256.New, secret)
	_, _ = mac.Write([]byte(encoded))
	sig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return encoded + "." + sig, nil
}

// VerifyViewAndConfirm verifies the caller's expectedViewEtag, actionable stateDigest,
// and displayedConfirmHash in constant time.
func VerifyViewAndConfirm(secret []byte, caller Caller, moduleID, currentStateDigest string, req ActionRequest, now time.Time) (int, *ErrorBody) {
	if len(secret) == 0 {
		return http.StatusInternalServerError, &ErrorBody{Code: "INTERNAL", Message: "View state secret not configured."}
	}
	parts := strings.Split(req.ExpectedViewETag, ".")
	if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
		return http.StatusConflict, &ErrorBody{Code: "VIEW_STALE", Message: "Missing or malformed view state token."}
	}
	mac := hmac.New(sha256.New, secret)
	_, _ = mac.Write([]byte(parts[0]))
	wantSig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	if subtle.ConstantTimeCompare([]byte(parts[1]), []byte(wantSig)) != 1 {
		return http.StatusConflict, &ErrorBody{Code: "VIEW_STALE", Message: "Invalid view state token."}
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return http.StatusConflict, &ErrorBody{Code: "VIEW_STALE", Message: "Invalid view state token encoding."}
	}
	var claims viewETagClaims
	if err := json.Unmarshal(raw, &claims); err != nil {
		return http.StatusConflict, &ErrorBody{Code: "VIEW_STALE", Message: "Invalid view state token payload."}
	}
	if now.UTC().Unix() > claims.Exp || claims.Sub != caller.Sub || claims.ModuleID != moduleID || claims.StateDigest != currentStateDigest {
		return http.StatusConflict, &ErrorBody{Code: "VIEW_STALE", Message: "View state changed; refresh before submitting."}
	}
	wantConfirm, ok := claims.ConfirmDigests[req.ActionID]
	if !ok || req.DisplayedConfirmHash == "" || subtle.ConstantTimeCompare([]byte(strings.ToLower(req.DisplayedConfirmHash)), []byte(wantConfirm)) != 1 {
		return http.StatusConflict, &ErrorBody{Code: "CONFIRM_MISMATCH", Message: "Displayed confirmation does not match current server state."}
	}
	return 0, nil
}
