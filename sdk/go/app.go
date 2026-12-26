// SPDX-License-Identifier: Apache-2.0

package remotemodule

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// Config configures a ModuleApp implementing /auth/config and /v1alpha1/*.
type Config struct {
	ModuleID           string
	DisplayName        string
	Description        string
	CellRegion         string
	OwnerTeam          string
	SupportURL         string
	SunsetAt           string
	MigrationMessage   string
	MinRemoteVersion   string
	Issuer             string
	MobileClientID     string
	ResourceAudience   string
	RedirectURI        string
	AllowedLinkOrigins []string
	Tab                *ManifestTab
	Slots              []string
	HMACSecret         string
	OIDC               *OIDCVerifier
	StepUpPolicy       StepUpPolicy
	Idempotency        IdempotencyStore
	Now                func() time.Time

	OnSlot   func(ctx context.Context, caller Caller, req SlotRequest) (ViewResponse, error)
	OnScreen func(ctx context.Context, caller Caller, req ScreenRequest) (ViewResponse, error)
	OnAction func(ctx context.Context, caller Caller, req ActionRequest) (ActionResponse, error)
}

// ModuleApp serves /auth/config and POST /v1alpha1/{manifest,slot,screen,action}.
type ModuleApp struct {
	cfg Config
}

// NewModuleApp constructs a fail-closed ModuleApp.
func NewModuleApp(cfg Config) (*ModuleApp, error) {
	cfg.ModuleID = strings.TrimSpace(cfg.ModuleID)
	if !ModuleIDRe.MatchString(cfg.ModuleID) {
		return nil, fmt.Errorf("remotemodule: invalid ModuleID %q", cfg.ModuleID)
	}
	cfg.CellRegion = strings.ToLower(strings.TrimSpace(cfg.CellRegion))
	if cfg.CellRegion == "" || cfg.CellRegion == "default" {
		return nil, errors.New("remotemodule: explicit non-default CellRegion is required")
	}
	if strings.TrimSpace(cfg.HMACSecret) == "" && cfg.OIDC == nil {
		return nil, errors.New("remotemodule: HMACSecret or OIDC verifier is required")
	}
	if strings.TrimSpace(cfg.DisplayName) == "" {
		cfg.DisplayName = cfg.ModuleID
	}
	if strings.TrimSpace(cfg.OwnerTeam) == "" {
		cfg.OwnerTeam = "platform"
	}
	if strings.TrimSpace(cfg.MinRemoteVersion) == "" {
		cfg.MinRemoteVersion = DefaultMinRemoteVersion
	}
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	if cfg.Idempotency == nil {
		cfg.Idempotency = NewMemoryIdempotencyStore()
	}
	return &ModuleApp{cfg: cfg}, nil
}

// Config returns a copy of the resolved ModuleApp configuration.
func (a *ModuleApp) Config() Config { return a.cfg }

// Now returns the configured UTC clock.
func (a *ModuleApp) Now() time.Time { return a.cfg.Now().UTC() }

// MintViewETag delegates to MintViewETag using the app's HMAC secret and clock.
func (a *ModuleApp) MintViewETag(caller Caller, stateDigest string, actions []ActionDigestInput) (string, error) {
	return MintViewETag([]byte(a.cfg.HMACSecret), caller, a.cfg.ModuleID, stateDigest, actions, a.Now())
}

// VerifyViewAndConfirm delegates to VerifyViewAndConfirm using the app's HMAC secret and clock.
func (a *ModuleApp) VerifyViewAndConfirm(caller Caller, currentStateDigest string, req ActionRequest) (int, *ErrorBody) {
	return VerifyViewAndConfirm([]byte(a.cfg.HMACSecret), caller, a.cfg.ModuleID, currentStateDigest, req, a.Now())
}

// RequireStepUp enforces recency and optional passkey requirements with the app's policy.
func (a *ModuleApp) RequireStepUp(caller Caller, maxAgeMinutes int, requirePasskey bool) (int, *ErrorBody) {
	return RequireStepUp(caller, maxAgeMinutes, requirePasskey, a.cfg.StepUpPolicy, a.Now())
}

// CheckIdempotent checks for an already-committed retry before VerifyViewAndConfirm.
func (a *ModuleApp) CheckIdempotent(ctx context.Context, caller Caller, req ActionRequest) (ActionResponse, bool, int, *ErrorBody) {
	return CheckIdempotent(ctx, a.cfg.Idempotency, caller, req)
}

// RunIdempotent executes fn idempotently using the app's configured IdempotencyStore.
func (a *ModuleApp) RunIdempotent(ctx context.Context, caller Caller, req ActionRequest, ttl time.Duration, fn func() (ActionResponse, error)) (ActionResponse, int, *ErrorBody) {
	return RunIdempotent(ctx, a.cfg.Idempotency, caller, req, ttl, fn)
}

// Register mounts /auth/config and /v1alpha1/{manifest,slot,screen,action} onto mux.
func (a *ModuleApp) Register(mux *http.ServeMux) {
	mux.HandleFunc("/auth/config", a.handleAuthConfig)
	mux.HandleFunc("/v1alpha1/manifest", a.handleManifest)
	mux.HandleFunc("/v1alpha1/slot", a.handleSlot)
	mux.HandleFunc("/v1alpha1/screen", a.handleScreen)
	mux.HandleFunc("/v1alpha1/action", a.handleAction)
}

// Handler returns a standalone http.Handler serving all module routes.
func (a *ModuleApp) Handler() http.Handler {
	mux := http.NewServeMux()
	a.Register(mux)
	return mux
}

// WriteJSON writes a JSON response with strict no-store and nosniff headers.
func WriteJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func decodeBoundedJSON(w http.ResponseWriter, r *http.Request, out any) (int, *ErrorBody) {
	if r.Method != http.MethodPost {
		return http.StatusMethodNotAllowed, &ErrorBody{Code: "INVALID_ARGUMENT", Message: "POST required."}
	}
	ct := strings.TrimSpace(r.Header.Get("Content-Type"))
	if !JSONContentTypeRe.MatchString(ct) {
		return http.StatusUnsupportedMediaType, &ErrorBody{Code: "INVALID_ARGUMENT", Message: "Content-Type must be application/json."}
	}
	r.Body = http.MaxBytesReader(w, r.Body, MaxBodyBytes)
	raw, err := io.ReadAll(r.Body)
	if err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			return http.StatusRequestEntityTooLarge, &ErrorBody{Code: "INVALID_ARGUMENT", Message: "Request body exceeds 64 KiB limit."}
		}
		return http.StatusBadRequest, &ErrorBody{Code: "INVALID_ARGUMENT", Message: "Failed to read request body."}
	}
	if err := json.Unmarshal(raw, out); err != nil {
		return http.StatusBadRequest, &ErrorBody{Code: "INVALID_ARGUMENT", Message: "Malformed JSON request body."}
	}
	return 0, nil
}

func (a *ModuleApp) authenticate(r *http.Request) (Caller, error) {
	if r.Header.Get(HeaderSignature) != "" {
		return VerifyProxyHMACAssertion(r, a.cfg.ModuleID, a.cfg.HMACSecret, DefaultProxyMaxSkew, a.Now())
	}
	authz := strings.TrimSpace(r.Header.Get("Authorization"))
	if strings.HasPrefix(strings.ToLower(authz), "bearer ") {
		if a.cfg.OIDC == nil {
			return Caller{}, errors.New("OIDC Bearer verification not configured")
		}
		token := strings.TrimSpace(authz[7:])
		return a.cfg.OIDC.VerifyToken(r.Context(), token)
	}
	return Caller{}, errors.New("authentication required")
}

func writeHandlerErr(w http.ResponseWriter, err error) {
	var valErr *ValidationError
	if errors.As(err, &valErr) {
		WriteJSON(w, http.StatusUnprocessableEntity, ErrorBody{
			Code:        "VALIDATION_ERROR",
			Message:     valErr.Error(),
			FieldErrors: valErr.FieldErrors,
		})
		return
	}
	var httpErr *HTTPError
	if errors.As(err, &httpErr) {
		WriteJSON(w, httpErr.Status, httpErr.Body)
		return
	}
	WriteJSON(w, http.StatusInternalServerError, ErrorBody{Code: "INTERNAL", Message: "Internal module error."})
}

func (a *ModuleApp) handleAuthConfig(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		WriteJSON(w, http.StatusMethodNotAllowed, ErrorBody{Code: "INVALID_ARGUMENT", Message: "GET or HEAD required."})
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"plane":            "module",
		"moduleId":         a.cfg.ModuleID,
		"contractVersion":  ContractVersion,
		"minRemoteVersion": a.cfg.MinRemoteVersion,
		"issuer":           a.cfg.Issuer,
		"mobileClientId":   a.cfg.MobileClientID,
		"resourceAudience": a.cfg.ResourceAudience,
		"redirectUri":      a.cfg.RedirectURI,
		"responseMode":     "query",
		"scopes":           []string{"openid", "profile", "email", "offline_access"},
		"cellRegion":       a.cfg.CellRegion,
		"displayName":      a.cfg.DisplayName,
		"ownerTeam":        a.cfg.OwnerTeam,
		"supportUrl":       a.cfg.SupportURL,
		"sunsetAt":         a.cfg.SunsetAt,
		"migrationMessage": a.cfg.MigrationMessage,
	})
}

func (a *ModuleApp) handleManifest(w http.ResponseWriter, r *http.Request) {
	var req ManifestRequest
	if st, eb := decodeBoundedJSON(w, r, &req); eb != nil {
		WriteJSON(w, st, eb)
		return
	}
	if _, err := a.authenticate(r); err != nil {
		WriteJSON(w, http.StatusUnauthorized, ErrorBody{Code: "UNAUTHENTICATED", Message: err.Error()})
		return
	}
	WriteJSON(w, http.StatusOK, ManifestResponse{
		ContractVersion:    ContractVersion,
		ModuleID:           a.cfg.ModuleID,
		DisplayName:        a.cfg.DisplayName,
		Description:        a.cfg.Description,
		CellRegion:         a.cfg.CellRegion,
		OwnerTeam:          a.cfg.OwnerTeam,
		SupportURL:         a.cfg.SupportURL,
		SunsetAt:           a.cfg.SunsetAt,
		MigrationMessage:   a.cfg.MigrationMessage,
		Tab:                a.cfg.Tab,
		Slots:              a.cfg.Slots,
		AllowedLinkOrigins: a.cfg.AllowedLinkOrigins,
	})
}

var validSlotStates = map[string]bool{
	"queued":        true,
	"running":       true,
	"waiting_human": true,
	"paused":        true,
	"failed":        true,
	"succeeded":     true,
}

var reservedRouterKeys = map[string]bool{
	"pluginId": true,
	"path":     true,
	"screen":   true,
	"params":   true,
}

func (a *ModuleApp) handleSlot(w http.ResponseWriter, r *http.Request) {
	var req SlotRequest
	if st, eb := decodeBoundedJSON(w, r, &req); eb != nil {
		WriteJSON(w, st, eb)
		return
	}
	caller, err := a.authenticate(r)
	if err != nil {
		WriteJSON(w, http.StatusUnauthorized, ErrorBody{Code: "UNAUTHENTICATED", Message: err.Error()})
		return
	}
	if req.Context.State != "" && !validSlotStates[req.Context.State] {
		WriteJSON(w, http.StatusBadRequest, ErrorBody{Code: "INVALID_ARGUMENT", Message: "Invalid SlotContext.state."})
		return
	}
	if a.cfg.OnSlot == nil {
		WriteJSON(w, http.StatusOK, ViewResponse{
			Title:       "",
			GeneratedAt: a.Now().Format(time.RFC3339),
			Empty:       true,
			Blocks:      []any{},
		})
		return
	}
	view, err := a.cfg.OnSlot(r.Context(), caller, req)
	if err != nil {
		writeHandlerErr(w, err)
		return
	}
	if view.Blocks == nil {
		view.Blocks = []any{}
	}
	if view.GeneratedAt == "" {
		view.GeneratedAt = a.Now().Format(time.RFC3339)
	}
	WriteJSON(w, http.StatusOK, view)
}

func (a *ModuleApp) handleScreen(w http.ResponseWriter, r *http.Request) {
	var req ScreenRequest
	if st, eb := decodeBoundedJSON(w, r, &req); eb != nil {
		WriteJSON(w, st, eb)
		return
	}
	caller, err := a.authenticate(r)
	if err != nil {
		WriteJSON(w, http.StatusUnauthorized, ErrorBody{Code: "UNAUTHENTICATED", Message: err.Error()})
		return
	}
	if len(req.Params) > 16 {
		WriteJSON(w, http.StatusBadRequest, ErrorBody{Code: "INVALID_ARGUMENT", Message: "ScreenRequest.params exceeds maxProperties 16."})
		return
	}
	for k := range req.Params {
		if reservedRouterKeys[k] {
			WriteJSON(w, http.StatusBadRequest, ErrorBody{Code: "INVALID_ARGUMENT", Message: fmt.Sprintf("Reserved router key %q is not allowed in params.", k)})
			return
		}
	}
	if a.cfg.OnScreen == nil {
		WriteJSON(w, http.StatusNotFound, ErrorBody{Code: "NOT_FOUND", Message: "Unknown screenId."})
		return
	}
	view, err := a.cfg.OnScreen(r.Context(), caller, req)
	if err != nil {
		writeHandlerErr(w, err)
		return
	}
	if view.Blocks == nil {
		view.Blocks = []any{}
	}
	if view.GeneratedAt == "" {
		view.GeneratedAt = a.Now().Format(time.RFC3339)
	}
	WriteJSON(w, http.StatusOK, view)
}

func (a *ModuleApp) handleAction(w http.ResponseWriter, r *http.Request) {
	var req ActionRequest
	if st, eb := decodeBoundedJSON(w, r, &req); eb != nil {
		WriteJSON(w, st, eb)
		return
	}
	caller, err := a.authenticate(r)
	if err != nil {
		WriteJSON(w, http.StatusUnauthorized, ErrorBody{Code: "UNAUTHENTICATED", Message: err.Error()})
		return
	}
	if a.cfg.OnAction == nil {
		WriteJSON(w, http.StatusBadRequest, ErrorBody{Code: "INVALID_ARGUMENT", Message: "Unknown actionId."})
		return
	}
	resp, err := a.cfg.OnAction(r.Context(), caller, req)
	if err != nil {
		writeHandlerErr(w, err)
		return
	}
	WriteJSON(w, http.StatusOK, resp)
}
