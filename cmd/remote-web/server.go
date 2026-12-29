// SPDX-License-Identifier: Apache-2.0
package main

import (
	"fmt"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"path/filepath"
	"regexp"
	"strings"
)

const maxIndexHTMLBytes = 1 << 20

var htmlAssetRefRe = regexp.MustCompile(`(?i)\b(?:href|src)="(/[^"]*)"`)

const uiCSP = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; require-trusted-types-for 'script'"

const (
	healthzBody  = "{\"status\":\"ok\"}\n"
	readyzBody   = "{\"status\":\"ready\"}\n"
	notReadyBody = "{\"status\":\"not ready\"}\n"
	methodErr    = "{\"error\":\"method not allowed\"}\n"
)

// NormalizePrefix validates and normalizes a URL path prefix for the web UI.
// An empty string or "/" normalizes to "" (root hosting). Non-empty prefixes
// are returned with a leading "/" and no trailing "/".
func NormalizePrefix(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || trimmed == "/" {
		return "", nil
	}
	if !strings.HasPrefix(trimmed, "/") {
		trimmed = "/" + trimmed
	}
	trimmed = strings.TrimRight(trimmed, "/")
	if trimmed == "" {
		return "", nil
	}
	if strings.ContainsAny(trimmed, "\\?# \t\r\n\x00%") ||
		strings.Contains(trimmed, "..") ||
		strings.Contains(trimmed, "//") ||
		strings.Contains(trimmed, "/./") ||
		strings.HasSuffix(trimmed, "/.") {
		return "", fmt.Errorf("invalid prefix %q", raw)
	}
	return trimmed, nil
}

func validateDistFS(distFS fs.FS, prefix string) error {
	if distFS == nil {
		return fmt.Errorf("dist filesystem is nil")
	}
	f, err := distFS.Open("index.html")
	if err != nil {
		return fmt.Errorf("index.html not accessible: %w", err)
	}
	defer func() { _ = f.Close() }()

	info, err := f.Stat()
	if err != nil {
		return fmt.Errorf("index.html stat failed: %w", err)
	}
	if !info.Mode().IsRegular() {
		return fmt.Errorf("index.html is not a regular file")
	}
	data, err := io.ReadAll(io.LimitReader(f, maxIndexHTMLBytes))
	if err != nil {
		return fmt.Errorf("index.html read failed: %w", err)
	}
	for _, match := range htmlAssetRefRe.FindAllSubmatch(data, -1) {
		ref := string(match[1])
		var subPath string
		if prefix != "" {
			if !strings.HasPrefix(ref, prefix+"/") {
				return fmt.Errorf("index.html asset %q does not match prefix %q", ref, prefix)
			}
			subPath = strings.TrimPrefix(ref, prefix)
		} else {
			subPath = ref
		}
		if _, _, ok := resolveUIRequest(subPath); !ok {
			return fmt.Errorf("index.html asset %q is not servable under prefix %q", ref, prefix)
		}
	}
	return nil
}

func contentTypeForUIPath(cleanPath string) string {
	switch strings.ToLower(filepath.Ext(cleanPath)) {
	case ".html":
		return "text/html; charset=utf-8"
	case ".js", ".mjs":
		return "text/javascript; charset=utf-8"
	case ".css":
		return "text/css; charset=utf-8"
	case ".svg":
		return "image/svg+xml"
	case ".png":
		return "image/png"
	case ".webp":
		return "image/webp"
	case ".ico":
		return "image/x-icon"
	case ".webmanifest":
		return "application/manifest+json; charset=utf-8"
	case ".json":
		return "application/json; charset=utf-8"
	default:
		if ct := mime.TypeByExtension(filepath.Ext(cleanPath)); ct != "" {
			return ct
		}
		return "application/octet-stream"
	}
}

func isValidDynamicSegment(seg string) bool {
	if seg == "" || seg == "." || seg == ".." {
		return false
	}
	return !strings.ContainsAny(seg, "/ \t\r\n\\\x00")
}

func isAllowedSPARoute(rawPath string) bool {
	if !strings.HasPrefix(rawPath, "/") {
		return false
	}
	if strings.ContainsAny(rawPath, "\\\x00") || strings.Contains(rawPath, "//") {
		return false
	}
	trimmed := strings.TrimSuffix(rawPath, "/")
	switch trimmed {
	case "/inbox", "/missions", "/floor", "/catalog", "/ops", "/new-task", "/pair":
		return true
	}
	for _, prefix := range []string{"/missions/", "/runs/", "/incidents/"} {
		if strings.HasPrefix(trimmed, prefix) {
			id := strings.TrimPrefix(trimmed, prefix)
			if isValidDynamicSegment(id) {
				return true
			}
		}
	}
	if strings.HasPrefix(trimmed, "/p/") {
		rest := strings.TrimPrefix(trimmed, "/p/")
		parts := strings.Split(rest, "/")
		if len(parts) >= 1 {
			for _, part := range parts {
				if !isValidDynamicSegment(part) {
					return false
				}
			}
			return true
		}
	}
	return false
}

func resolveUIRequest(rawPath string) (relPath, cacheControl string, ok bool) {
	if strings.Contains(rawPath, "..") || strings.Contains(rawPath, `\`) || strings.ContainsRune(rawPath, '\x00') {
		return "", "", false
	}
	switch rawPath {
	case "", "/", "/index.html":
		return "index.html", "no-store", true
	case "/reset.css", "/rnw-empty.css", "/manifest.webmanifest":
		return strings.TrimPrefix(rawPath, "/"), "public, max-age=300, must-revalidate", true
	}
	if strings.HasPrefix(rawPath, "/assets/") || strings.HasPrefix(rawPath, "/_expo/static/") {
		if path.Clean(rawPath) != rawPath {
			return "", "", false
		}
		cleaned := strings.TrimPrefix(rawPath, "/")
		if (!strings.HasPrefix(cleaned, "assets/") && !strings.HasPrefix(cleaned, "_expo/static/")) ||
			strings.Contains(cleaned, "..") ||
			strings.HasSuffix(strings.ToLower(cleaned), ".map") {
			return "", "", false
		}
		return cleaned, "public, max-age=31536000, immutable", true
	}
	if strings.HasPrefix(rawPath, "/icons/") {
		if path.Clean(rawPath) != rawPath {
			return "", "", false
		}
		cleaned := strings.TrimPrefix(rawPath, "/")
		if !strings.HasPrefix(cleaned, "icons/") ||
			strings.Contains(cleaned, "..") ||
			strings.HasSuffix(strings.ToLower(cleaned), ".map") {
			return "", "", false
		}
		return cleaned, "public, max-age=300, must-revalidate", true
	}
	if isAllowedSPARoute(rawPath) {
		return "index.html", "no-store", true
	}
	return "", "", false
}

func writeJSONResponse(w http.ResponseWriter, r *http.Request, status int, body string) {
	h := w.Header()
	h.Set("Content-Type", "application/json; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	h.Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)
	if r.Method == http.MethodHead {
		return
	}
	_, _ = w.Write([]byte(body))
}

func writeMethodNotAllowed(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Allow", "GET, HEAD")
	writeJSONResponse(w, r, http.StatusMethodNotAllowed, methodErr)
}

func writeNotFound(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Content-Type", "text/plain; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	h.Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(http.StatusNotFound)
	if r.Method == http.MethodHead {
		return
	}
	_, _ = w.Write([]byte("404 page not found\n"))
}

// NewHandler returns an http.Handler serving the Remote web bundle under prefix
// alongside /healthz and /readyz probe endpoints.
//
// Routing is performed directly on r.URL.Path rather than through http.ServeMux
// so dot-segment traversal and duplicate slashes are rejected with 404 instead
// of being silently normalized and redirected.
func NewHandler(distFS fs.FS, prefix string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		urlPath := r.URL.Path

		switch urlPath {
		case "/healthz":
			if r.Method != http.MethodGet && r.Method != http.MethodHead {
				writeMethodNotAllowed(w, r)
				return
			}
			writeJSONResponse(w, r, http.StatusOK, healthzBody)
			return
		case "/readyz":
			if r.Method != http.MethodGet && r.Method != http.MethodHead {
				writeMethodNotAllowed(w, r)
				return
			}
			if err := validateDistFS(distFS, prefix); err != nil {
				writeJSONResponse(w, r, http.StatusServiceUnavailable, notReadyBody)
				return
			}
			writeJSONResponse(w, r, http.StatusOK, readyzBody)
			return
		}

		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			writeMethodNotAllowed(w, r)
			return
		}

		var subPath string
		if prefix != "" {
			if urlPath == prefix {
				h := w.Header()
				h.Set("Location", prefix+"/")
				h.Set("Cache-Control", "no-store")
				h.Set("X-Content-Type-Options", "nosniff")
				w.WriteHeader(http.StatusTemporaryRedirect)
				return
			}
			if !strings.HasPrefix(urlPath, prefix+"/") {
				writeNotFound(w, r)
				return
			}
			subPath = strings.TrimPrefix(urlPath, prefix)
		} else {
			subPath = urlPath
		}

		if distFS == nil {
			writeNotFound(w, r)
			return
		}

		relPath, cacheControl, ok := resolveUIRequest(strings.TrimSpace(subPath))
		if !ok {
			writeNotFound(w, r)
			return
		}

		info, statErr := fs.Stat(distFS, relPath)
		if statErr != nil || !info.Mode().IsRegular() {
			writeNotFound(w, r)
			return
		}
		data, readErr := fs.ReadFile(distFS, relPath)
		if readErr != nil {
			writeNotFound(w, r)
			return
		}

		h := w.Header()
		h.Set("Content-Security-Policy", uiCSP)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cross-Origin-Opener-Policy", "same-origin")
		h.Set("Cross-Origin-Resource-Policy", "same-origin")
		h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		h.Set("Cache-Control", cacheControl)
		h.Set("Content-Type", contentTypeForUIPath(relPath))

		w.WriteHeader(http.StatusOK)
		if r.Method == http.MethodHead {
			return
		}
		_, _ = w.Write(data)
	})
}
