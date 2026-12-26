// SPDX-License-Identifier: Apache-2.0

// Package remotemodule implements the Apache-2.0 server SDK for the
// remote.module.v1alpha1 ("Data, Not Code") declarative backend contract.
package remotemodule

import (
	"regexp"
	"time"
)

const (
	// ContractVersion is the wire contract version identifier.
	ContractVersion = "remote.module.v1alpha1"
	// DefaultMinRemoteVersion is advertised in /auth/config.
	DefaultMinRemoteVersion = "0.6.0"
	// MaxBodyBytes is the hard 64 KiB cap on request bodies.
	MaxBodyBytes = 64 * 1024
	// DefaultProxyMaxSkew is the ±60s clock skew bound on proxy HMAC assertions.
	DefaultProxyMaxSkew = 60 * time.Second
	// DefaultViewETagTTL is the lifetime of minted viewEtag tokens.
	DefaultViewETagTTL = 30 * time.Minute

	// Canonical proxy HMAC assertion headers set by a Converge Web BFF / Envoy /ext/* proxy.
	HeaderModuleID  = "X-Remote-Module-Id"
	HeaderSub       = "X-Remote-Module-Sub"
	HeaderEmail     = "X-Remote-Module-Email"
	HeaderGroups    = "X-Remote-Module-Groups"
	HeaderAuthTime  = "X-Remote-Module-Auth-Time"
	HeaderAMR       = "X-Remote-Module-Amr"
	HeaderChannel   = "X-Remote-Module-Channel"
	HeaderTimestamp = "X-Remote-Module-Timestamp"
	HeaderSignature = "X-Remote-Module-Signature"
)

var (
	// ModuleIDRe validates canonical module IDs.
	ModuleIDRe = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,63}$`)
	// CoreIDRe validates core run/mission/screen identifiers.
	CoreIDRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`)
	// JSONContentTypeRe matches strict application/json (with optional charset=utf-8).
	JSONContentTypeRe = regexp.MustCompile(`(?i)^application/json(?:\s*;\s*charset=utf-8)?$`)
)

// Caller represents an authenticated human caller from either a Web BFF HMAC
// assertion or a verified native mobile OIDC Bearer JWT.
type Caller struct {
	Sub      string
	Email    string
	Groups   []string
	AuthTime time.Time
	AMR      []string
	ACR      string
	Channel  string
}

// ClientInfo describes the calling Remote client.
type ClientInfo struct {
	Platform   string `json:"platform,omitempty"`
	AppVersion string `json:"appVersion,omitempty"`
	Locale     string `json:"locale,omitempty"`
}

// ManifestRequest is the body of POST /v1alpha1/manifest.
type ManifestRequest struct {
	Client ClientInfo `json:"client"`
}

// ManifestTab describes a module's primary hub tab screen.
type ManifestTab struct {
	ID       string `json:"id"`
	Label    string `json:"label"`
	ScreenID string `json:"screenId"`
}

// ManifestResponse is the response of POST /v1alpha1/manifest.
type ManifestResponse struct {
	ContractVersion    string       `json:"contractVersion"`
	ModuleID           string       `json:"moduleId"`
	DisplayName        string       `json:"displayName"`
	Description        string       `json:"description,omitempty"`
	CellRegion         string       `json:"cellRegion"`
	OwnerTeam          string       `json:"ownerTeam"`
	SupportURL         string       `json:"supportUrl,omitempty"`
	SunsetAt           string       `json:"sunsetAt,omitempty"`
	MigrationMessage   string       `json:"migrationMessage,omitempty"`
	Tab                *ManifestTab `json:"tab,omitempty"`
	Slots              []string     `json:"slots,omitempty"`
	AllowedLinkOrigins []string     `json:"allowedLinkOrigins,omitempty"`
}

// SlotContext holds the minimal, DLP-scrubbed host context passed to /v1alpha1/slot.
type SlotContext struct {
	CellRegion string `json:"cellRegion"`
	RunID      string `json:"runId,omitempty"`
	MissionID  string `json:"missionId,omitempty"`
	RepoPath   string `json:"repoPath,omitempty"`
	Branch     string `json:"branch,omitempty"`
	State      string `json:"state,omitempty"`
}

// SlotRequest is the body of POST /v1alpha1/slot.
type SlotRequest struct {
	Slot    string      `json:"slot"`
	Context SlotContext `json:"context"`
	Client  ClientInfo  `json:"client"`
}

// ScreenRequest is the body of POST /v1alpha1/screen.
type ScreenRequest struct {
	ScreenID string            `json:"screenId"`
	Params   map[string]string `json:"params,omitempty"`
	Client   ClientInfo        `json:"client"`
}

// ViewResponse is returned by POST /v1alpha1/slot and POST /v1alpha1/screen.
type ViewResponse struct {
	Title               string `json:"title,omitempty"`
	Subtitle            string `json:"subtitle,omitempty"`
	GeneratedAt         string `json:"generatedAt,omitempty"`
	RefreshAfterSeconds int    `json:"refreshAfterSeconds,omitempty"`
	ViewETag            string `json:"viewEtag,omitempty"`
	Empty               bool   `json:"empty,omitempty"`
	Blocks              []any  `json:"blocks"`
}

// ActionRequest is the body of POST /v1alpha1/action.
type ActionRequest struct {
	ActionID             string            `json:"actionId"`
	Params               map[string]string `json:"params,omitempty"`
	Inputs               map[string]string `json:"inputs,omitempty"`
	Reason               string            `json:"reason,omitempty"`
	ExpectedViewETag     string            `json:"expectedViewEtag"`
	DisplayedConfirmHash string            `json:"displayedConfirmHash"`
	IdempotencyKey       string            `json:"idempotencyKey"`
	CorrelationID        string            `json:"correlationId,omitempty"`
	SourceRunID          string            `json:"sourceRunId,omitempty"`
	SourceMissionID      string            `json:"sourceMissionId,omitempty"`
	Client               ClientInfo        `json:"client"`
}

// ActionResponse is returned by POST /v1alpha1/action on 2xx completion.
type ActionResponse struct {
	StatusMessage string `json:"statusMessage"`
	Tone          string `json:"tone"`
	RefreshView   bool   `json:"refreshView,omitempty"`
	NavigateTo    string `json:"navigateTo,omitempty"`
}

// ErrorBody is the canonical error envelope for all non-2xx responses.
type ErrorBody struct {
	Code             string            `json:"code"`
	Message          string            `json:"message"`
	FieldErrors      map[string]string `json:"fieldErrors,omitempty"`
	MinRemoteVersion string            `json:"minRemoteVersion,omitempty"`
}

// ActionDigestInput describes a mutating action bound inside a minted viewEtag.
type ActionDigestInput struct {
	ActionID       string
	ConfirmTitle   string
	ConfirmSummary string
	Params         map[string]string
}

// MetricItem represents a single KPI tile in a metrics block.
type MetricItem struct {
	Label string `json:"label"`
	Value string `json:"value"`
	Delta string `json:"delta,omitempty"`
	Tone  string `json:"tone,omitempty"`
}

// ChartPoint represents one data point in a chart block.
type ChartPoint struct {
	Label string   `json:"label"`
	Value *float64 `json:"value"`
	Tone  string   `json:"tone,omitempty"`
}

// FilterOption represents a chip_group or select option.
type FilterOption struct {
	Label string `json:"label"`
	Value string `json:"value"`
}

// KVItem represents a key/value pair in a kv_list block.
type KVItem struct {
	Key      string `json:"key"`
	Value    string `json:"value"`
	Tone     string `json:"tone,omitempty"`
	Copyable bool   `json:"copyable,omitempty"`
}

// ListItem represents a row in an item_list block.
type ListItem struct {
	ID       string `json:"id"`
	Title    string `json:"title"`
	Subtitle string `json:"subtitle,omitempty"`
	Badge    string `json:"badge,omitempty"`
	Tone     string `json:"tone,omitempty"`
	OnTap    any    `json:"onTap,omitempty"`
}

// TableColumn defines a table column.
type TableColumn struct {
	Key   string `json:"key"`
	Label string `json:"label"`
	Align string `json:"align,omitempty"`
}

// ActionInput describes an input parameter inside a mutate action target.
type ActionInput struct {
	Name        string         `json:"name"`
	Label       string         `json:"label"`
	Type        string         `json:"type"`
	Required    bool           `json:"required,omitempty"`
	Placeholder string         `json:"placeholder,omitempty"`
	Options     []FilterOption `json:"options,omitempty"`
}

// ActionItem represents an interactive button in an actions block.
type ActionItem struct {
	ID     string `json:"id"`
	Label  string `json:"label"`
	Tone   string `json:"tone,omitempty"`
	Target any    `json:"target"`
}

// AlertBlock renders a status alert banner.
type AlertBlock struct {
	ID    string `json:"id,omitempty"`
	Type  string `json:"type"` // "alert"
	Tone  string `json:"tone"`
	Title string `json:"title"`
	Body  string `json:"body,omitempty"`
}

// MetricsBlock renders up to 6 KPI tiles.
type MetricsBlock struct {
	ID    string       `json:"id,omitempty"`
	Type  string       `json:"type"` // "metrics"
	Items []MetricItem `json:"items"`
}

// ChartBlock renders up to 60 numeric points.
type ChartBlock struct {
	ID       string       `json:"id,omitempty"`
	Type     string       `json:"type"` // "chart"
	Variant  string       `json:"variant"`
	Heading  string       `json:"heading,omitempty"`
	Unit     string       `json:"unit,omitempty"`
	UnitPos  string       `json:"unitPosition,omitempty"`
	Baseline string       `json:"baseline,omitempty"`
	Points   []ChartPoint `json:"points"`
}

// FilterBarBlock renders up to 4 filter controls submitting to submitScreenId.
type FilterBarBlock struct {
	ID             string `json:"id,omitempty"`
	Type           string `json:"type"` // "filter_bar"
	SubmitScreenID string `json:"submitScreenId"`
	Controls       []any  `json:"controls"`
}

// KVListBlock renders up to 20 key/value pairs.
type KVListBlock struct {
	ID      string   `json:"id,omitempty"`
	Type    string   `json:"type"` // "kv_list"
	Heading string   `json:"heading,omitempty"`
	Items   []KVItem `json:"items"`
}

// ItemListBlock renders up to 50 rows with optional truncation metadata.
type ItemListBlock struct {
	ID         string     `json:"id,omitempty"`
	Type       string     `json:"type"` // "item_list"
	Heading    string     `json:"heading,omitempty"`
	Items      []ListItem `json:"items"`
	Truncated  bool       `json:"truncated,omitempty"`
	TotalCount int        `json:"totalCount,omitempty"`
}

// TableBlock renders up to 6 columns x 50 rows.
type TableBlock struct {
	ID         string              `json:"id,omitempty"`
	Type       string              `json:"type"` // "table"
	Heading    string              `json:"heading,omitempty"`
	Columns    []TableColumn       `json:"columns"`
	Rows       []map[string]string `json:"rows"`
	Truncated  bool                `json:"truncated,omitempty"`
	TotalCount int                 `json:"totalCount,omitempty"`
}

// LogSnippetBlock renders up to 200 lines of monospace log output.
type LogSnippetBlock struct {
	ID        string   `json:"id,omitempty"`
	Type      string   `json:"type"` // "log_snippet"
	Heading   string   `json:"heading,omitempty"`
	Lines     []string `json:"lines"`
	AllowCopy bool     `json:"allowCopy,omitempty"`
}

// ActionsBlock renders up to 4 actions.
type ActionsBlock struct {
	ID      string       `json:"id,omitempty"`
	Type    string       `json:"type"` // "actions"
	Actions []ActionItem `json:"actions"`
}
