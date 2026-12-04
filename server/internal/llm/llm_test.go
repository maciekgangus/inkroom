package llm

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestOpenAIStreamsAndReportsUsage(t *testing.T) {
	var got map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/chat/completions" || r.Header.Get("Authorization") != "Bearer k" {
			t.Errorf("%s %q", r.URL.Path, r.Header.Get("Authorization"))
		}
		_ = json.NewDecoder(r.Body).Decode(&got)
		io.WriteString(w, ": keep-alive\n\n"+
			"data: {\"choices\":[{\"delta\":{\"content\":\"x^\"}}]}\n\n"+
			"data: {\"choices\":[{\"delta\":{\"content\":\"2\"}}]}\n\n"+
			"data: {\"choices\":[],\"usage\":{\"prompt_tokens\":11,\"completion_tokens\":3,\"cost\":0.0002}}\n\n"+
			"data: [DONE]\n\n")
	}))
	defer srv.Close()
	p := &OpenAI{BaseURL: srv.URL, Key: "k", Model: "m", MaxPriceIn: 0.3, MaxPriceOut: 1.2}
	var text strings.Builder
	u, err := p.Stream(context.Background(), Request{System: "s", MaxTokens: 100,
		Messages: []Message{{Role: "user", Text: "q", Image: []byte("abc"), Mime: "image/png"}}},
		func(d string) { text.WriteString(d) })
	if err != nil || text.String() != "x^2" || u.In != 11 || u.Out != 3 || u.CostUSD != 0.0002 || !u.Known {
		t.Fatalf("%q %+v %v", text.String(), u, err)
	}
	if got["model"] != "m" || got["max_tokens"] != 100.0 || got["stream"] != true {
		t.Fatalf("body: %v", got)
	}
	body, _ := json.Marshal(got)
	if !strings.Contains(string(body), "data:image/png;base64,YWJj") {
		t.Fatalf("no image: %s", body)
	}
	if got["provider"] != nil {
		t.Fatal("a price cap is an OpenRouter field, not for other endpoints")
	}
}

func TestOpenAIRefusedCallCostsNothing(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(429)
	}))
	defer srv.Close()
	u, err := (&OpenAI{BaseURL: srv.URL}).Stream(context.Background(), Request{}, func(string) {})
	if err == nil || !u.Known || u.CostUSD != 0 || u.In != 0 {
		t.Fatalf("%+v %v", u, err)
	}
}

func TestOpenAICutOffStreamHasUnknownCost(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, "data: {\"choices\":[{\"delta\":{\"content\":\"a\"}}]}\n\n")
	}))
	defer srv.Close()
	u, err := (&OpenAI{BaseURL: srv.URL}).Stream(context.Background(), Request{}, func(string) {})
	if err == nil || u.Known {
		t.Fatalf("%+v %v", u, err)
	}
}
