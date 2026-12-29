// SPDX-License-Identifier: Apache-2.0
package main

import (
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
)

func testDistFS() fstest.MapFS {
	return fstest.MapFS{
		"index.html": {Data: []byte(`<!doctype html><html><head><link rel="stylesheet" href="/ui/reset.css" /><link rel="stylesheet" href="/ui/rnw-empty.css" /><script src="/ui/_expo/static/js/web/entry-abc123.js" defer></script></head><body>remote</body></html>`)},
		"reset.css":                               {Data: []byte("html,body,#root{height:100%}")},
		"rnw-empty.css":                           {Data: []byte{}},
		"manifest.webmanifest":                    {Data: []byte(`{"name":"Remote"}`)},
		"icons/icon-192.png":                      {Data: []byte("png-bytes")},
		"_expo/static/js/web/entry-abc123.js":     {Data: []byte("console.log('ok')")},
		"_expo/static/js/web/entry-abc123.js.map": {Data: []byte("{}")},
		"assets/app-def456.css":                   {Data: []byte("body{}")},
		"assets/app-def456.css.map":               {Data: []byte("{}")},
		".env":                                    {Data: []byte("SECRET=1")},
	}
}

func assertStrictSecurityHeaders(t *testing.T, h http.Header) {
	t.Helper()
	wantHeaders := map[string]string{
		"Content-Security-Policy":      uiCSP,
		"X-Content-Type-Options":       "nosniff",
		"X-Frame-Options":              "DENY",
		"Referrer-Policy":              "no-referrer",
		"Cross-Origin-Opener-Policy":   "same-origin",
		"Cross-Origin-Resource-Policy": "same-origin",
		"Permissions-Policy":           "camera=(), microphone=(), geolocation=()",
	}
	for k, want := range wantHeaders {
		if got := h.Get(k); got != want {
			t.Errorf("header %s = %q, want %q", k, got, want)
		}
	}
}

func TestHealthzAndReadyz(t *testing.T) {
	h := NewHandler(testDistFS(), "/ui")

	// GET /healthz
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if rec.Code != http.StatusOK || rec.Body.String() != "{\"status\":\"ok\"}\n" {
		t.Fatalf("GET /healthz = %d %q, want 200 ok", rec.Code, rec.Body.String())
	}
	if rec.Header().Get("Cache-Control") != "no-store" ||
		rec.Header().Get("X-Content-Type-Options") != "nosniff" ||
		rec.Header().Get("Content-Type") != "application/json; charset=utf-8" {
		t.Fatalf("unexpected /healthz headers: %v", rec.Header())
	}

	// HEAD /healthz
	headRec := httptest.NewRecorder()
	h.ServeHTTP(headRec, httptest.NewRequest(http.MethodHead, "/healthz", nil))
	if headRec.Code != http.StatusOK || headRec.Body.Len() != 0 {
		t.Fatalf("HEAD /healthz = %d len=%d, want 200 len=0", headRec.Code, headRec.Body.Len())
	}

	// GET /readyz (ready)
	readyRec := httptest.NewRecorder()
	h.ServeHTTP(readyRec, httptest.NewRequest(http.MethodGet, "/readyz", nil))
	if readyRec.Code != http.StatusOK || readyRec.Body.String() != "{\"status\":\"ready\"}\n" {
		t.Fatalf("GET /readyz = %d %q, want 200 ready", readyRec.Code, readyRec.Body.String())
	}
	if readyRec.Header().Get("Cache-Control") != "no-store" ||
		readyRec.Header().Get("X-Content-Type-Options") != "nosniff" ||
		readyRec.Header().Get("Content-Type") != "application/json; charset=utf-8" {
		t.Fatalf("unexpected /readyz headers: %v", readyRec.Header())
	}

	// GET /readyz (missing index.html -> 503)
	emptyHandler := NewHandler(fstest.MapFS{}, "/ui")
	unreadyRec := httptest.NewRecorder()
	emptyHandler.ServeHTTP(unreadyRec, httptest.NewRequest(http.MethodGet, "/readyz", nil))
	if unreadyRec.Code != http.StatusServiceUnavailable {
		t.Fatalf("GET /readyz (empty fs) = %d, want 503", unreadyRec.Code)
	}

	// GET /readyz (index.html is a directory -> 503)
	dirHandler := NewHandler(fstest.MapFS{"index.html": {Mode: fs.ModeDir}}, "/ui")
	dirRec := httptest.NewRecorder()
	dirHandler.ServeHTTP(dirRec, httptest.NewRequest(http.MethodGet, "/readyz", nil))
	if dirRec.Code != http.StatusServiceUnavailable {
		t.Fatalf("GET /readyz (dir index.html) = %d, want 503", dirRec.Code)
	}

	// POST /healthz and POST /readyz -> 405
	for _, p := range []string{"/healthz", "/readyz"} {
		postRec := httptest.NewRecorder()
		h.ServeHTTP(postRec, httptest.NewRequest(http.MethodPost, p, nil))
		if postRec.Code != http.StatusMethodNotAllowed || postRec.Header().Get("Allow") != "GET, HEAD" {
			t.Fatalf("POST %s = %d Allow=%q, want 405 Allow: GET, HEAD", p, postRec.Code, postRec.Header().Get("Allow"))
		}
	}
}

func TestPrefixedHandler_UIAndSPARoutes(t *testing.T) {
	h := NewHandler(testDistFS(), "/ui")

	// /ui -> 307 /ui/
	redirRec := httptest.NewRecorder()
	h.ServeHTTP(redirRec, httptest.NewRequest(http.MethodGet, "/ui", nil))
	if redirRec.Code != http.StatusTemporaryRedirect || redirRec.Header().Get("Location") != "/ui/" {
		t.Fatalf("GET /ui = %d Location=%q, want 307 /ui/", redirRec.Code, redirRec.Header().Get("Location"))
	}

	// HEAD /ui -> 307 /ui/
	headRedir := httptest.NewRecorder()
	h.ServeHTTP(headRedir, httptest.NewRequest(http.MethodHead, "/ui", nil))
	if headRedir.Code != http.StatusTemporaryRedirect || headRedir.Header().Get("Location") != "/ui/" {
		t.Fatalf("HEAD /ui = %d Location=%q, want 307 /ui/", headRedir.Code, headRedir.Header().Get("Location"))
	}

	// GET /ui/ and /ui/index.html
	for _, p := range []string{"/ui/", "/ui/index.html"} {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, p, nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("GET %s = %d, want 200", p, rec.Code)
		}
		assertStrictSecurityHeaders(t, rec.Header())
		if got := rec.Header().Get("Cache-Control"); got != "no-store" {
			t.Fatalf("GET %s Cache-Control = %q, want no-store", p, got)
		}
		if got := rec.Header().Get("Content-Type"); got != "text/html; charset=utf-8" {
			t.Fatalf("GET %s Content-Type = %q, want text/html; charset=utf-8", p, got)
		}
		if !strings.Contains(rec.Body.String(), "remote") {
			t.Fatalf("GET %s missing body", p)
		}
	}

	// HEAD /ui/
	headRec := httptest.NewRecorder()
	h.ServeHTTP(headRec, httptest.NewRequest(http.MethodHead, "/ui/", nil))
	if headRec.Code != http.StatusOK || headRec.Body.Len() != 0 {
		t.Fatalf("HEAD /ui/ = %d len=%d, want 200 len=0", headRec.Code, headRec.Body.Len())
	}
	assertStrictSecurityHeaders(t, headRec.Header())

	// Allowed SPA routes
	spaRoutes := []string{
		"/ui/inbox",
		"/ui/inbox/",
		"/ui/missions",
		"/ui/missions/m-123",
		"/ui/floor",
		"/ui/catalog",
		"/ui/ops",
		"/ui/new-task",
		"/ui/pair",
		"/ui/runs/wf-456",
		"/ui/incidents/inc-1",
		"/ui/runs/run.2026.1",
		"/ui/p/ext",
		"/ui/p/ext/",
		"/ui/p/ext/spend/overview",
		"/ui/p/diverge/hub",
		"/ui/p/diverge/envs/default/app.v1",
	}
	for _, route := range spaRoutes {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, route, nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("GET %s = %d, want 200", route, rec.Code)
		}
		assertStrictSecurityHeaders(t, rec.Header())
		if cc := rec.Header().Get("Cache-Control"); cc != "no-store" {
			t.Fatalf("GET %s Cache-Control = %q, want no-store", route, cc)
		}
		if !strings.Contains(rec.Body.String(), "remote") {
			t.Fatalf("GET %s did not serve index.html", route)
		}
	}

	// Static & immutable assets
	assetCases := []struct {
		path string
		ct   string
		cc   string
	}{
		{"/ui/_expo/static/js/web/entry-abc123.js", "text/javascript; charset=utf-8", "public, max-age=31536000, immutable"},
		{"/ui/assets/app-def456.css", "text/css; charset=utf-8", "public, max-age=31536000, immutable"},
		{"/ui/reset.css", "text/css; charset=utf-8", "public, max-age=300, must-revalidate"},
		{"/ui/rnw-empty.css", "text/css; charset=utf-8", "public, max-age=300, must-revalidate"},
		{"/ui/manifest.webmanifest", "application/manifest+json; charset=utf-8", "public, max-age=300, must-revalidate"},
		{"/ui/icons/icon-192.png", "image/png", "public, max-age=300, must-revalidate"},
	}
	for _, tc := range assetCases {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, tc.path, nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("GET %s = %d, want 200", tc.path, rec.Code)
		}
		assertStrictSecurityHeaders(t, rec.Header())
		if gotCT := rec.Header().Get("Content-Type"); gotCT != tc.ct {
			t.Fatalf("GET %s Content-Type = %q, want %q", tc.path, gotCT, tc.ct)
		}
		if gotCC := rec.Header().Get("Cache-Control"); gotCC != tc.cc {
			t.Fatalf("GET %s Cache-Control = %q, want %q", tc.path, gotCC, tc.cc)
		}
	}

	// POST -> 405
	for _, p := range []string{"/ui", "/ui/", "/ui/inbox"} {
		postRec := httptest.NewRecorder()
		h.ServeHTTP(postRec, httptest.NewRequest(http.MethodPost, p, nil))
		if postRec.Code != http.StatusMethodNotAllowed || postRec.Header().Get("Allow") != "GET, HEAD" {
			t.Fatalf("POST %s = %d Allow=%q, want 405 Allow: GET, HEAD", p, postRec.Code, postRec.Header().Get("Allow"))
		}
	}

	// Reject .map, traversal, dotfiles, outside prefix, and invalid SPA paths -> 404
	badPaths := []string{
		"/",
		"/inbox",
		"/uibad",
		"/ui/.env",
		"/ui/_expo/static/js/web/entry-abc123.js.map",
		"/ui/assets/app-def456.css.map",
		"/ui/_expo/static/../index.html",
		"/ui/assets/../index.html",
		"/ui/icons/../index.html",
		`/ui/assets\..\index.html`,
		"/ui/assets/",
		"/ui/assets//app-def456.css",
		"/ui/icons//icon-192.png",
		"/ui/missions/a/b",
		"/ui/missions/.",
		"/ui/missions/..",
		"/ui/runs/",
		"/ui/runs/..",
		"/ui/incidents/",
		"/ui/incidents/a/b",
		"/ui/incidents/.",
		"/ui/p",
		"/ui/p/",
		"/ui/p/diverge/./envs",
		"/ui/p/ext/..",
		"/ui/p//hub",
		"/ui/does-not-exist",
	}
	for _, p := range badPaths {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, p, nil))
		if rec.Code != http.StatusNotFound {
			t.Fatalf("GET %q = %d, want 404", p, rec.Code)
		}
		if rec.Header().Get("X-Content-Type-Options") != "nosniff" || rec.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("GET %q 404 missing nosniff/no-store headers: %v", p, rec.Header())
		}
	}
	// Every root-relative href/src in served index.html must return 200.
	indexRec := httptest.NewRecorder()
	h.ServeHTTP(indexRec, httptest.NewRequest(http.MethodGet, "/ui/", nil))
	matches := htmlAssetRefRe.FindAllSubmatch(indexRec.Body.Bytes(), -1)
	if len(matches) == 0 {
		t.Fatal("expected asset refs in served index.html")
	}
	for _, m := range matches {
		assetURL := string(m[1])
		assetRec := httptest.NewRecorder()
		h.ServeHTTP(assetRec, httptest.NewRequest(http.MethodGet, assetURL, nil))
		if assetRec.Code != http.StatusOK {
			t.Fatalf("GET %q (referenced by index.html) = %d, want 200", assetURL, assetRec.Code)
		}
	}
}

func TestValidateDistFS_PrefixAndPermissions(t *testing.T) {
	// Default /ui index.html fails closed under mismatched prefixes.
	if err := validateDistFS(testDistFS(), "/ui"); err != nil {
		t.Fatalf("validateDistFS(/ui) unexpected error: %v", err)
	}
	for _, badPrefix := range []string{"/custom", ""} {
		if err := validateDistFS(testDistFS(), badPrefix); err == nil {
			t.Fatalf("validateDistFS(%q) succeeded for /ui bundle, want error", badPrefix)
		}
		h := NewHandler(testDistFS(), badPrefix)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/readyz", nil))
		if rec.Code != http.StatusServiceUnavailable {
			t.Fatalf("GET /readyz (prefix=%q mismatch) = %d, want 503", badPrefix, rec.Code)
		}
	}

	// Root-relative index.html passes under empty prefix.
	rootFS := testDistFS()
	rootFS["index.html"] = &fstest.MapFile{Data: []byte(`<!doctype html><html><head><link rel="stylesheet" href="/reset.css" /><script src="/_expo/static/js/web/entry-abc123.js" defer></script></head><body>root</body></html>`)}
	if err := validateDistFS(rootFS, ""); err != nil {
		t.Fatalf("validateDistFS(rootFS, \"\") unexpected error: %v", err)
	}

	// Unreadable index.html fails validation and /readyz (skip if running as root).
	if os.Geteuid() != 0 {
		dir := t.TempDir()
		indexPath := filepath.Join(dir, "index.html")
		if err := os.WriteFile(indexPath, []byte("<!doctype html><html></html>"), 0o600); err != nil {
			t.Fatalf("write index.html: %v", err)
		}
		if err := os.Chmod(indexPath, 0o000); err != nil {
			t.Fatalf("chmod index.html: %v", err)
		}
		t.Cleanup(func() { _ = os.Chmod(indexPath, 0o600) })

		unreadableFS := os.DirFS(dir)
		if err := validateDistFS(unreadableFS, "/ui"); err == nil {
			t.Fatal("validateDistFS succeeded for unreadable index.html, want error")
		}
		rec := httptest.NewRecorder()
		NewHandler(unreadableFS, "/ui").ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/readyz", nil))
		if rec.Code != http.StatusServiceUnavailable {
			t.Fatalf("GET /readyz (unreadable index.html) = %d, want 503", rec.Code)
		}
	}
}

func TestRootPrefix(t *testing.T) {
	prefix, err := NormalizePrefix("/")
	if err != nil || prefix != "" {
		t.Fatalf("NormalizePrefix(\"/\") = %q, %v; want \"\", nil", prefix, err)
	}
	h := NewHandler(testDistFS(), prefix)

	for _, tc := range []struct {
		path string
		cc   string
	}{
		{"/", "no-store"},
		{"/inbox", "no-store"},
		{"/incidents/inc-1", "no-store"},
		{"/p/ext/spend/overview", "no-store"},
		{"/_expo/static/js/web/entry-abc123.js", "public, max-age=31536000, immutable"},
		{"/assets/app-def456.css", "public, max-age=31536000, immutable"},
		{"/reset.css", "public, max-age=300, must-revalidate"},
	} {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, tc.path, nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("GET %s = %d, want 200", tc.path, rec.Code)
		}
		assertStrictSecurityHeaders(t, rec.Header())
		if got := rec.Header().Get("Cache-Control"); got != tc.cc {
			t.Fatalf("GET %s Cache-Control = %q, want %q", tc.path, got, tc.cc)
		}
	}

	// Probes still work at root prefix
	healthRec := httptest.NewRecorder()
	h.ServeHTTP(healthRec, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if healthRec.Code != http.StatusOK {
		t.Fatalf("GET /healthz = %d, want 200", healthRec.Code)
	}

	// Traversal still rejected at root prefix
	badRec := httptest.NewRecorder()
	h.ServeHTTP(badRec, httptest.NewRequest(http.MethodGet, "/assets/../index.html", nil))
	if badRec.Code != http.StatusNotFound {
		t.Fatalf("GET /assets/../index.html = %d, want 404", badRec.Code)
	}
}

func TestNormalizePrefix(t *testing.T) {
	for _, tc := range []struct {
		in   string
		want string
		ok   bool
	}{
		{"", "", true},
		{"/", "", true},
		{"/ui", "/ui", true},
		{"/ui/", "/ui", true},
		{"ui", "/ui", true},
		{"/app/ui/", "/app/ui", true},
		{"/ui/../bad", "", false},
		{"/ui//bad", "", false},
		{"/./ui", "", false},
		{"/ui/.", "", false},
		{"/%75i", "", false},
		{"/ui\\bad", "", false},
		{"/ui?a=b", "", false},
		{"/ui#frag", "", false},
		{"/ui bad", "", false},
	} {
		got, err := NormalizePrefix(tc.in)
		if tc.ok && (err != nil || got != tc.want) {
			t.Errorf("NormalizePrefix(%q) = %q, %v; want %q, nil", tc.in, got, err, tc.want)
		}
		if !tc.ok && err == nil {
			t.Errorf("NormalizePrefix(%q) succeeded with %q, want error", tc.in, got)
		}
	}
}
