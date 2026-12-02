package main

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestModernSecurityHeaders(t *testing.T) {
	srv, _, _ := testApp(t)
	resp, err := http.Get(srv.URL + "/healthz")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()

	h := resp.Header
	csp := h.Get("Content-Security-Policy")
	if !strings.Contains(csp, "frame-ancestors 'none'") {
		t.Errorf("CSP missing frame-ancestors 'none': %q", csp)
	}
	pp := h.Get("Permissions-Policy")
	if !strings.Contains(pp, "microphone=(self)") || !strings.Contains(pp, "camera=()") || !strings.Contains(pp, "geolocation=()") {
		t.Errorf("unexpected Permissions-Policy: %q", pp)
	}
	if got := h.Get("Cross-Origin-Opener-Policy"); got != "same-origin-allow-popups" {
		t.Errorf("Cross-Origin-Opener-Policy = %q, want same-origin-allow-popups", got)
	}
	if got := h.Get("Cross-Origin-Resource-Policy"); got != "same-origin" {
		t.Errorf("Cross-Origin-Resource-Policy = %q, want same-origin", got)
	}
}

func TestAdminCSPHasFrameAncestors(t *testing.T) {
	srv, a, _ := testApp(t)
	a.configureAdminDev(true)
	resp, err := http.Get(srv.URL + "/admin")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("admin status = %d", resp.StatusCode)
	}
	csp := resp.Header.Get("Content-Security-Policy")
	if !strings.Contains(csp, "frame-ancestors 'none'") {
		t.Errorf("admin CSP missing frame-ancestors 'none': %q", csp)
	}
}

func TestIndexHTMLNoCache(t *testing.T) {
	srv, a, _ := testApp(t)
	if err := os.WriteFile(filepath.Join(a.staticDir, "index.html"), []byte("<!doctype html><title>Inkroom</title>"), 0o644); err != nil {
		t.Fatal(err)
	}
	assetsDir := filepath.Join(a.staticDir, "assets")
	if err := os.MkdirAll(assetsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(assetsDir, "app.js"), []byte("console.log(1)"), 0o644); err != nil {
		t.Fatal(err)
	}

	for _, p := range []string{"/", "/register"} {
		resp, err := http.Get(srv.URL + p)
		if err != nil {
			t.Fatal(err)
		}
		_ = resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("GET %s status = %d", p, resp.StatusCode)
		}
		if cc := resp.Header.Get("Cache-Control"); !strings.Contains(cc, "no-cache") {
			t.Errorf("GET %s Cache-Control = %q, want no-cache", p, cc)
		}
	}

	assetResp, err := http.Get(srv.URL + "/assets/app.js")
	if err != nil {
		t.Fatal(err)
	}
	_ = assetResp.Body.Close()
	if cc := assetResp.Header.Get("Cache-Control"); !strings.Contains(cc, "immutable") {
		t.Errorf("GET /assets/app.js Cache-Control = %q, want immutable", cc)
	}
}

func TestHSTSOnlyOverHTTPS(t *testing.T) {
	srv, a, _ := testApp(t)
	get := func(proto string) string {
		req, _ := http.NewRequest("GET", srv.URL+"/healthz", nil)
		if proto != "" {
			req.Header.Set("X-Forwarded-Proto", proto)
		}
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		return resp.Header.Get("Strict-Transport-Security")
	}

	a.auth.TrustProxyHeaders = true
	if got := get("https"); !strings.Contains(got, "max-age=") {
		t.Errorf("behind an https proxy: HSTS = %q, want max-age", got)
	}
	if got := get(""); got != "" {
		t.Errorf("plain http must not get HSTS (it would pin local dev to https), got %q", got)
	}

	a.auth.TrustProxyHeaders = false
	if got := get("https"); got != "" {
		t.Errorf("X-Forwarded-Proto is not trusted without TRUST_PROXY_HEADERS, got HSTS %q", got)
	}
}
