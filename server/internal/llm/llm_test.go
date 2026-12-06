package llm

import (
	"context"
	"encoding/json"
	"io"
	"math"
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

// With the user's own provider key (BYOK) OpenRouter's cost is only its fee; what the provider
// bills comes beside it. Without that figure the caller counts the cost from the tokens.
func TestOpenAIByokCostIncludesTheProvidersBill(t *testing.T) {
	for _, c := range []struct {
		usage string
		want  float64
	}{
		{`"cost":0,"is_byok":true,"cost_details":{"upstream_inference_cost":0.0719}`, 0.0719},
		{`"cost":0.001,"is_byok":true,"cost_details":{"upstream_inference_cost":0.02}`, 0.021},
		{`"cost":0,"is_byok":true,"cost_details":{"upstream_inference_cost":null}`, -1},
		{`"cost":0,"is_byok":true`, -1},
		{`"cost":0.0004,"is_byok":false,"cost_details":{"upstream_inference_cost":0.0004}`, 0.0004},
	} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			io.WriteString(w, "data: {\"choices\":[],\"usage\":{\"prompt_tokens\":1,\"completion_tokens\":1,"+c.usage+"}}\n\ndata: [DONE]\n\n")
		}))
		u, err := (&OpenAI{BaseURL: srv.URL}).Stream(context.Background(), Request{}, func(string) {})
		srv.Close()
		if err != nil || math.Abs(u.CostUSD-c.want) > 1e-12 {
			t.Errorf("%s: cost %v, want %v (%v)", c.usage, u.CostUSD, c.want, err)
		}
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

// R-148: a thread is sent in the same order every time; Claude models get the cache marker that
// lets OpenRouter cache it, other models cache by themselves.
func TestClaudeModelsAskForPromptCaching(t *testing.T) {
	for model, want := range map[string]bool{"anthropic/claude-sonnet-5.5": true, "deepseek/deepseek-v4.1-flash": false} {
		o := &OpenAI{BaseURL: "https://openrouter.ai/api/v1", Model: model}
		b, err := o.body(Request{System: "s", MaxTokens: 10, Messages: []Message{{Role: "user", Text: "q"}}})
		if err != nil {
			t.Fatal(err)
		}
		var got map[string]any
		_ = json.Unmarshal(b, &got)
		if cc, ok := got["cache_control"].(map[string]any); ok != want || (want && cc["type"] != "ephemeral") {
			t.Errorf("%s: cache_control = %v", model, got["cache_control"])
		}
	}
}

// A model that asks for a calculation (R-154): the tool goes in the body, the call comes back in
// pieces across chunks, and the next round carries the call and its result.
func TestOpenAIToolCalls(t *testing.T) {
	var got map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&got)
		io.WriteString(w, "data: {\"choices\":[{\"delta\":{\"content\":\"Policzę.\"}}]}\n\n"+
			"data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"c1\",\"type\":\"function\",\"function\":{\"name\":\"calc\",\"arguments\":\"{\\\"code\\\": \\\"print(\"}}]}}]}\n\n"+
			"data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"function\":{\"arguments\":\"1+1)\\\"}\"}}]}}]}\n\n"+
			"data: {\"choices\":[],\"usage\":{\"prompt_tokens\":5,\"completion_tokens\":2}}\n\n"+
			"data: [DONE]\n\n")
	}))
	defer srv.Close()
	p := &OpenAI{BaseURL: srv.URL, Model: "m"}
	tool := Tool{Name: "calc", Description: "liczy", Params: map[string]any{"type": "object"}}
	req := Request{System: "s", MaxTokens: 50, Tools: []Tool{tool}, Messages: []Message{{Role: "user", Text: "ile?"}}}
	u, err := p.Stream(context.Background(), req, func(string) {})
	if err != nil || len(u.Calls) != 1 || u.Calls[0] != (ToolCall{ID: "c1", Name: "calc", Args: `{"code": "print(1+1)"}`}) {
		t.Fatalf("%+v %v", u, err)
	}
	body, _ := json.Marshal(got)
	if !strings.Contains(string(body), `"tools":[{"function":{"description":"liczy","name":"calc","parameters":{"type":"object"}},"type":"function"}]`) || got["tool_choice"] != nil {
		t.Fatalf("tools: %s", body)
	}
	// The next round: the call and its result, and no more calculations allowed.
	req.Messages = append(req.Messages,
		Message{Role: "assistant", Calls: u.Calls},
		Message{Role: "tool", CallID: "c1", Text: "2\n"})
	req.NoTools = true
	if _, err := p.Stream(context.Background(), req, func(string) {}); err != nil {
		t.Fatal(err)
	}
	body, _ = json.Marshal(got)
	for _, want := range []string{
		`{"content":null,"role":"assistant","tool_calls":[{"function":{"arguments":"{\"code\": \"print(1+1)\"}","name":"calc"},"id":"c1","type":"function"}]}`,
		`{"content":"2\n","role":"tool","tool_call_id":"c1"}`,
		`"tool_choice":"none"`,
	} {
		if !strings.Contains(string(body), want) {
			t.Fatalf("no %s in %s", want, body)
		}
	}
}

func TestFakeDrawsWhenAskedToDrawOrCheck(t *testing.T) {
	for _, ask := range []string{"Styl: Rysunek\nNarysuj", "Styl: Sprawdź moje rozwiązanie\n"} {
		var got strings.Builder
		_, err := Fake{}.Stream(context.Background(), Request{Messages: []Message{{Role: "user", Text: ask}}},
			func(d string) { got.WriteString(d) })
		if err != nil {
			t.Fatal(err)
		}
		blocks := strings.Split(got.String(), "```inkroom\n")[1:]
		if len(blocks) == 0 {
			t.Fatalf("%s: no drawing in %q", ask, got.String())
		}
		for _, b := range blocks {
			var v map[string]any
			if err := json.Unmarshal([]byte(strings.SplitN(b, "\n```", 2)[0]), &v); err != nil {
				t.Fatalf("%s: %v in %q", ask, err, b)
			}
		}
	}
}
