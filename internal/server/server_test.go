package server

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/rom/mad-marbles/internal/config"
	"github.com/rom/mad-marbles/internal/scores"
)

func newTest(t *testing.T, mod func(*config.Config)) *httptest.Server {
	t.Helper()
	cfg := config.Default()
	cfg.RateLimit.PerMinute = 100000
	cfg.RateLimit.Burst = 10000
	if mod != nil {
		mod(&cfg)
	}
	store, err := scores.Open(t.TempDir(), cfg.ScoresPerList)
	if err != nil {
		t.Fatal(err)
	}
	files := fstest.MapFS{
		"index.html":  {Data: []byte("<!doctype html><title>{{TITLE}}</title><p>{{VERSION}}</p>")},
		"js/main.js":  {Data: []byte(strings.Repeat("console.log('marble');\n", 200))},
		"favicon.svg": {Data: []byte("<svg/>")},
	}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	srv, err := New(cfg, log, store, files, "1.2.3")
	if err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(srv.Handler())
	t.Cleanup(ts.Close)
	return ts
}

func get(t *testing.T, url string, hdr map[string]string) (*http.Response, string) {
	t.Helper()
	req, _ := http.NewRequest(http.MethodGet, url, nil)
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	res, err := http.DefaultTransport.RoundTrip(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res, string(b)
}

func TestHealthAndHeaders(t *testing.T) {
	ts := newTest(t, nil)
	res, body := get(t, ts.URL+"/healthz", nil)
	if res.StatusCode != 200 || strings.TrimSpace(body) != "ok" {
		t.Fatalf("healthz: %d %q", res.StatusCode, body)
	}
	for _, h := range []string{"Content-Security-Policy", "X-Content-Type-Options", "Referrer-Policy", "Permissions-Policy"} {
		if res.Header.Get(h) == "" {
			t.Errorf("missing header %s", h)
		}
	}
	if pp := res.Header.Get("Permissions-Policy"); strings.Contains(pp, "bluetooth") {
		t.Errorf("Permissions-Policy has unsupported feature: %s", pp)
	}
}

func TestIndexTemplateAndSPAFallback(t *testing.T) {
	ts := newTest(t, func(c *config.Config) { c.Title = "Marble <Test>" })
	for _, p := range []string{"/", "/some/deep/link"} {
		res, body := get(t, ts.URL+p, nil)
		if res.StatusCode != 200 {
			t.Fatalf("%s: status %d", p, res.StatusCode)
		}
		if !strings.Contains(body, "Marble &lt;Test&gt;") || !strings.Contains(body, "1.2.3") {
			t.Errorf("%s: template not filled: %q", p, body)
		}
	}
	res, _ := get(t, ts.URL+"/api/nope", nil)
	if res.StatusCode != 404 {
		t.Errorf("unknown api: %d", res.StatusCode)
	}
}

func TestGzipAndETag(t *testing.T) {
	ts := newTest(t, nil)
	res, _ := get(t, ts.URL+"/js/main.js", map[string]string{"Accept-Encoding": "gzip"})
	if res.Header.Get("Content-Encoding") != "gzip" {
		t.Errorf("expected gzip, got %q", res.Header.Get("Content-Encoding"))
	}
	et := res.Header.Get("ETag")
	if et == "" {
		t.Fatal("no ETag")
	}
	res, _ = get(t, ts.URL+"/js/main.js", map[string]string{"If-None-Match": et, "Accept-Encoding": "gzip"})
	if res.StatusCode != http.StatusNotModified {
		t.Errorf("conditional get: %d", res.StatusCode)
	}
}

func TestLevelsAndConfig(t *testing.T) {
	ts := newTest(t, nil)
	res, body := get(t, ts.URL+"/api/levels", nil)
	if res.StatusCode != 200 {
		t.Fatalf("levels: %d", res.StatusCode)
	}
	var list []map[string]any
	if err := json.Unmarshal([]byte(body), &list); err != nil {
		var obj map[string]any
		if err2 := json.Unmarshal([]byte(body), &obj); err2 != nil {
			t.Fatalf("levels JSON: %v", err)
		}
	}
	res, _ = get(t, ts.URL+"/api/levels/1", nil)
	if res.StatusCode != 200 {
		t.Errorf("level 1: %d", res.StatusCode)
	}
	res, _ = get(t, ts.URL+"/api/levels/999", nil)
	if res.StatusCode != 404 {
		t.Errorf("level 999: %d", res.StatusCode)
	}
	res, body = get(t, ts.URL+"/api/config", nil)
	if res.StatusCode != 200 || !strings.Contains(body, "difficulties") {
		t.Errorf("config: %d %s", res.StatusCode, body)
	}
}

func post(t *testing.T, url, body string, hdr map[string]string) (*http.Response, string) {
	t.Helper()
	req, _ := http.NewRequest(http.MethodPost, url, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res, string(b)
}

func TestScoreSubmission(t *testing.T) {
	ts := newTest(t, nil)
	good := `{"name":"Ada","score":900,"level":2,"levels":1,"gems":1,"time":60,"difficulty":"normal"}`

	res, body := post(t, ts.URL+"/api/scores", good, nil)
	if res.StatusCode != 200 || !strings.Contains(body, `"rank":1`) {
		t.Fatalf("submit: %d %s", res.StatusCode, body)
	}
	if res, _ := post(t, ts.URL+"/api/scores", good, map[string]string{"Origin": "https://evil.example"}); res.StatusCode != 403 {
		t.Errorf("cross-origin: %d", res.StatusCode)
	}
	if res, _ := post(t, ts.URL+"/api/scores", `{"name":"x","bogus":1}`, nil); res.StatusCode != 400 {
		t.Errorf("unknown field: %d", res.StatusCode)
	}
	if res, _ := post(t, ts.URL+"/api/scores", `{"name":"x","score":99999999,"level":1,"levels":0,"gems":0,"time":5,"difficulty":"easy"}`, nil); res.StatusCode != 422 {
		t.Errorf("implausible: %d", res.StatusCode)
	}
	if res, _ := post(t, ts.URL+"/api/scores", strings.Repeat(" ", 5000)+good, nil); res.StatusCode != 400 {
		t.Errorf("oversized: %d", res.StatusCode)
	}

	// The arcade launcher reads every list at once.
	res, body = get(t, ts.URL+"/api/scores?difficulty=all", nil)
	var all struct {
		Entries []scores.Entry `json:"entries"`
	}
	if err := json.Unmarshal([]byte(body), &all); err != nil || res.StatusCode != 200 {
		t.Fatalf("all scores: %d %v", res.StatusCode, err)
	}
	if len(all.Entries) != 1 || all.Entries[0].Name != "Ada" || all.Entries[0].Difficulty != "normal" {
		t.Errorf("entries: %+v", all.Entries)
	}
	if res, _ := get(t, ts.URL+"/api/scores?difficulty=nope", nil); res.StatusCode != 400 {
		t.Errorf("bad difficulty: %d", res.StatusCode)
	}
}

func TestRateLimit(t *testing.T) {
	ts := newTest(t, func(c *config.Config) { c.RateLimit.PerMinute = 1; c.RateLimit.Burst = 3 })
	limited := false
	for i := 0; i < 20; i++ {
		if res, _ := get(t, ts.URL+"/api/levels", nil); res.StatusCode == http.StatusTooManyRequests {
			limited = true
			break
		}
	}
	if !limited {
		t.Error("rate limit never triggered")
	}
}

func TestRedirectHandler(t *testing.T) {
	h := RedirectHandler(8443, "")
	req := httptest.NewRequest(http.MethodGet, "http://example.com/play?x=1", nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code < 300 || rec.Code >= 400 {
		t.Fatalf("status %d", rec.Code)
	}
	if loc := rec.Header().Get("Location"); loc != "https://example.com:8443/play?x=1" {
		t.Errorf("location %q", loc)
	}
}
