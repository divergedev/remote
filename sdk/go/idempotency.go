// SPDX-License-Identifier: Apache-2.0

package remotemodule

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"
)

func buildIdempotencyKey(sub, actionID, key string) string {
	return fmt.Sprintf("%d:%s|%d:%s|%d:%s", len(sub), sub, len(actionID), actionID, len(key), key)
}

// IdempotencyEntry stores a terminal 2xx ActionResponse and its payload hash.
type IdempotencyEntry struct {
	PayloadHash string         `json:"payloadHash"`
	Response    ActionResponse `json:"response"`
}

// IdempotencyStore abstracts durable storage (Redis/Valkey/Postgres) for action idempotency.
type IdempotencyStore interface {
	Get(ctx context.Context, key string) (*IdempotencyEntry, bool, error)
	Set(ctx context.Context, key string, entry IdempotencyEntry, ttl time.Duration) error
}

// MemoryIdempotencyStore is an in-memory IdempotencyStore for dev and tests.
type MemoryIdempotencyStore struct {
	mu      sync.Mutex
	entries map[string]memIdemRecord
	warned  bool
}

type memIdemRecord struct {
	entry     IdempotencyEntry
	expiresAt time.Time
}

// NewMemoryIdempotencyStore constructs a MemoryIdempotencyStore.
func NewMemoryIdempotencyStore() *MemoryIdempotencyStore {
	return &MemoryIdempotencyStore{entries: make(map[string]memIdemRecord)}
}

// Get retrieves a non-expired idempotency entry.
func (m *MemoryIdempotencyStore) Get(_ context.Context, key string) (*IdempotencyEntry, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	rec, ok := m.entries[key]
	if !ok {
		return nil, false, nil
	}
	if !rec.expiresAt.IsZero() && time.Now().UTC().After(rec.expiresAt) {
		delete(m.entries, key)
		return nil, false, nil
	}
	cp := rec.entry
	return &cp, true, nil
}

// Set stores an idempotency entry with TTL.
func (m *MemoryIdempotencyStore) Set(_ context.Context, key string, entry IdempotencyEntry, ttl time.Duration) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if !m.warned {
		m.warned = true
		slog.Warn("remotemodule: using in-memory IdempotencyStore; configure Redis/Postgres for multi-replica production")
	}
	var exp time.Time
	if ttl > 0 {
		exp = time.Now().UTC().Add(ttl)
	}
	m.entries[key] = memIdemRecord{entry: entry, expiresAt: exp}
	return nil
}

// RedisClient is a minimal adapter satisfied by go-redis or Valkey wrappers
// without introducing a third-party driver dependency into the core SDK.
type RedisClient interface {
	Get(ctx context.Context, key string) (string, bool, error)
	SetEX(ctx context.Context, key string, value string, ttl time.Duration) error
}

// RedisIdempotencyStore persists idempotency entries in Redis/Valkey.
type RedisIdempotencyStore struct {
	Client RedisClient
	Prefix string
}

// NewRedisIdempotencyStore constructs a RedisIdempotencyStore with a default key prefix.
func NewRedisIdempotencyStore(client RedisClient, prefix string) *RedisIdempotencyStore {
	if strings.TrimSpace(prefix) == "" {
		prefix = "rm:idem:"
	}
	return &RedisIdempotencyStore{Client: client, Prefix: prefix}
}

// Get retrieves and decodes an entry from Redis/Valkey.
func (r *RedisIdempotencyStore) Get(ctx context.Context, key string) (*IdempotencyEntry, bool, error) {
	raw, found, err := r.Client.Get(ctx, r.Prefix+key)
	if err != nil {
		return nil, false, err
	}
	if !found {
		return nil, false, nil
	}
	var entry IdempotencyEntry
	if err := json.Unmarshal([]byte(raw), &entry); err != nil {
		return nil, false, err
	}
	return &entry, true, nil
}

// Set encodes and stores an entry in Redis/Valkey with TTL.
func (r *RedisIdempotencyStore) Set(ctx context.Context, key string, entry IdempotencyEntry, ttl time.Duration) error {
	raw, err := json.Marshal(entry)
	if err != nil {
		return err
	}
	return r.Client.SetEX(ctx, r.Prefix+key, string(raw), ttl)
}

// ValidationError signals a 422 VALIDATION_ERROR with per-field errors.
// It is never cached in the IdempotencyStore so users can fix inputs and retry
// with the same idempotencyKey.
type ValidationError struct {
	Message     string
	FieldErrors map[string]string
}

func (e *ValidationError) Error() string {
	if e.Message != "" {
		return e.Message
	}
	return "Validation failed."
}

// HTTPError allows handlers to return a specific HTTP status and ErrorBody.
type HTTPError struct {
	Status int
	Body   ErrorBody
}

func (e *HTTPError) Error() string {
	return e.Body.Message
}

// CheckIdempotent checks whether (caller.Sub, actionId, idempotencyKey) already has
// a committed terminal 2xx response. Call this after Auth/RBAC/Step-Up and BEFORE
// VerifyViewAndConfirm so retries of a mutation that already changed state replay 200
// instead of falsely failing with 409 VIEW_STALE.
func CheckIdempotent(
	ctx context.Context,
	store IdempotencyStore,
	caller Caller,
	req ActionRequest,
) (resp ActionResponse, found bool, status int, errBody *ErrorBody) {
	if store == nil {
		return ActionResponse{}, false, http.StatusServiceUnavailable, &ErrorBody{
			Code:    "INTERNAL",
			Message: "Idempotency store unavailable.",
		}
	}
	cleanKey := strings.TrimSpace(req.IdempotencyKey)
	if cleanKey == "" {
		return ActionResponse{}, false, http.StatusBadRequest, &ErrorBody{
			Code:    "INVALID_ARGUMENT",
			Message: "idempotencyKey is required.",
		}
	}
	idemKey := buildIdempotencyKey(caller.Sub, req.ActionID, cleanKey)
	pHash := ActionPayloadHash(req)
	existing, hit, err := store.Get(ctx, idemKey)
	if err != nil {
		return ActionResponse{}, false, http.StatusServiceUnavailable, &ErrorBody{
			Code:    "INTERNAL",
			Message: "Idempotency store unavailable; retry shortly.",
		}
	}
	if !hit {
		return ActionResponse{}, false, 0, nil
	}
	if existing.PayloadHash != pHash {
		return ActionResponse{}, true, http.StatusConflict, &ErrorBody{
			Code:    "IDEMPOTENCY_KEY_CONFLICT",
			Message: "Idempotency key reused with a different payload.",
		}
	}
	return existing.Response, true, http.StatusOK, nil
}

// RunIdempotent executes fn at most once per (caller.Sub, actionId, idempotencyKey).
// Fails closed: empty key -> 400; store.Get error -> 503; payload mismatch -> 409.
// Non-nil errors (including ValidationError) are never cached.
func RunIdempotent(
	ctx context.Context,
	store IdempotencyStore,
	caller Caller,
	req ActionRequest,
	ttl time.Duration,
	fn func() (ActionResponse, error),
) (ActionResponse, int, *ErrorBody) {
	if store == nil {
		return ActionResponse{}, http.StatusServiceUnavailable, &ErrorBody{
			Code:    "INTERNAL",
			Message: "Idempotency store unavailable.",
		}
	}
	cleanKey := strings.TrimSpace(req.IdempotencyKey)
	if cleanKey == "" {
		return ActionResponse{}, http.StatusBadRequest, &ErrorBody{
			Code:    "INVALID_ARGUMENT",
			Message: "idempotencyKey is required.",
		}
	}
	idemKey := buildIdempotencyKey(caller.Sub, req.ActionID, cleanKey)
	pHash := ActionPayloadHash(req)

	existing, found, err := store.Get(ctx, idemKey)
	if err != nil {
		return ActionResponse{}, http.StatusServiceUnavailable, &ErrorBody{
			Code:    "INTERNAL",
			Message: "Idempotency store unavailable; retry shortly.",
		}
	}
	if found {
		if existing.PayloadHash != pHash {
			return ActionResponse{}, http.StatusConflict, &ErrorBody{
				Code:    "IDEMPOTENCY_KEY_CONFLICT",
				Message: "Idempotency key reused with a different payload.",
			}
		}
		return existing.Response, http.StatusOK, nil
	}

	resp, fnErr := fn()
	if fnErr != nil {
		var valErr *ValidationError
		if errors.As(fnErr, &valErr) {
			return ActionResponse{}, http.StatusUnprocessableEntity, &ErrorBody{
				Code:        "VALIDATION_ERROR",
				Message:     valErr.Error(),
				FieldErrors: valErr.FieldErrors,
			}
		}
		var httpErr *HTTPError
		if errors.As(fnErr, &httpErr) {
			body := httpErr.Body
			return ActionResponse{}, httpErr.Status, &body
		}
		return ActionResponse{}, http.StatusInternalServerError, &ErrorBody{
			Code:    "INTERNAL",
			Message: "Action execution failed.",
		}
	}

	if ttl <= 0 {
		ttl = 24 * time.Hour
	}
	if setErr := store.Set(ctx, idemKey, IdempotencyEntry{
		PayloadHash: pHash,
		Response:    resp,
	}, ttl); setErr != nil {
		slog.Warn("remotemodule: failed to persist idempotency entry", "action_id", req.ActionID, "error", setErr)
	}
	return resp, http.StatusOK, nil
}
