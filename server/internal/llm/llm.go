// Package llm calls the language model behind the board chat (R-145, ADR 0049): any endpoint
// with the OpenAI chat completions API (OpenRouter by default), or a fake for tests.
package llm

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// Message is one turn; Image, when set, goes before the text. An assistant turn may carry the
// tool calls it made, and a "tool" turn answers the call CallID with its Text (R-154).
type Message struct {
	Role, Text string
	Image      []byte
	Mime       string
	Calls      []ToolCall
	CallID     string
}

// Tool is a function the model may call; Params is its JSON schema.
type Tool struct {
	Name, Description string
	Params            map[string]any
}

// ToolCall is the model asking for a tool; Args is JSON.
type ToolCall struct {
	ID, Name, Args string
}

// Request is one completion. NoTools keeps the tools described but forbids calling them, so a
// conversation that already has calls can be closed.
type Request struct {
	System    string
	Messages  []Message
	MaxTokens int
	Tools     []Tool
	NoTools   bool
}

// Usage is what a call cost and the tools it asked for. Known is false when the provider may
// have billed the call but did not say how much; CostUSD is negative when it gave tokens but no
// price.
type Usage struct {
	In, Out int
	CostUSD float64
	Known   bool
	Calls   []ToolCall
}

// Provider answers a request, passing the text on as it arrives.
type Provider interface {
	Stream(ctx context.Context, req Request, onDelta func(string)) (Usage, error)
}

// OpenAI is an endpoint with the chat completions API. It never retries: a repeated call is a
// second bill.
type OpenAI struct {
	BaseURL, Key, Model string
	// MaxPriceIn and MaxPriceOut (USD per million tokens) tell OpenRouter not to route the call
	// to a host that charges more than the budget assumes.
	MaxPriceIn, MaxPriceOut float64
	Client                  *http.Client
}

type part struct {
	Type     string    `json:"type"`
	Text     string    `json:"text,omitempty"`
	ImageURL *imageURL `json:"image_url,omitempty"`
}

type imageURL struct {
	URL string `json:"url"`
}

type chatMessage struct {
	Role    string     `json:"role"`
	Content any        `json:"content"`
	Calls   []wireCall `json:"tool_calls,omitempty"`
	CallID  string     `json:"tool_call_id,omitempty"`
}

type wireCall struct {
	ID       string       `json:"id"`
	Type     string       `json:"type"`
	Function wireFunction `json:"function"`
}

type wireFunction struct {
	Name      string `json:"name"`
	Arguments string `json:"arguments"`
}

type wireTool struct {
	Type     string         `json:"type"`
	Function map[string]any `json:"function"`
}

func (o *OpenAI) body(req Request) ([]byte, error) {
	msgs := []chatMessage{{Role: "system", Content: req.System}}
	for _, m := range req.Messages {
		switch {
		case len(m.Calls) > 0:
			// Some providers refuse an empty text next to the calls: no text is null.
			var text any
			if m.Text != "" {
				text = m.Text
			}
			msg := chatMessage{Role: m.Role, Content: text}
			for _, c := range m.Calls {
				msg.Calls = append(msg.Calls, wireCall{c.ID, "function", wireFunction{c.Name, c.Args}})
			}
			msgs = append(msgs, msg)
		case m.Image == nil:
			msgs = append(msgs, chatMessage{Role: m.Role, Content: m.Text, CallID: m.CallID})
		default:
			url := "data:" + m.Mime + ";base64," + base64.StdEncoding.EncodeToString(m.Image)
			msgs = append(msgs, chatMessage{Role: m.Role, Content: []part{{Type: "image_url", ImageURL: &imageURL{url}}, {Type: "text", Text: m.Text}}})
		}
	}
	body := map[string]any{
		"model": o.Model, "messages": msgs, "max_tokens": req.MaxTokens,
		"stream": true, "stream_options": map[string]bool{"include_usage": true},
	}
	if len(req.Tools) > 0 {
		var tools []wireTool
		for _, t := range req.Tools {
			tools = append(tools, wireTool{"function", map[string]any{"name": t.Name, "description": t.Description, "parameters": t.Params}})
		}
		body["tools"] = tools
		if req.NoTools {
			body["tool_choice"] = "none"
		}
	}
	if strings.Contains(o.BaseURL, "openrouter.ai") {
		body["usage"] = map[string]bool{"include": true}
		if o.MaxPriceIn > 0 || o.MaxPriceOut > 0 {
			body["provider"] = map[string]any{"max_price": map[string]float64{"prompt": o.MaxPriceIn, "completion": o.MaxPriceOut}}
		}
		// Claude caches a prompt only when asked; the marker follows the conversation as it grows,
		// so the next question in a thread reads the picture and the task from the cache (R-148).
		if strings.HasPrefix(o.Model, "anthropic/") {
			body["cache_control"] = map[string]string{"type": "ephemeral"}
		}
	}
	return json.Marshal(body)
}

// Stream implements Provider.
func (o *OpenAI) Stream(ctx context.Context, req Request, onDelta func(string)) (Usage, error) {
	free := Usage{Known: true} // nothing was sent or the provider refused: no bill
	body, err := o.body(req)
	if err != nil {
		return free, err
	}
	hr, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(o.BaseURL, "/")+"/chat/completions", bytes.NewReader(body))
	if err != nil {
		return free, err
	}
	hr.Header.Set("Content-Type", "application/json")
	hr.Header.Set("Authorization", "Bearer "+o.Key)
	client := o.Client
	if client == nil {
		client = http.DefaultClient
	}
	resp, err := client.Do(hr)
	if err != nil {
		return Usage{}, err // the request may have reached the provider
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 500))
		return free, &StatusError{resp.StatusCode, string(msg)}
	}
	usage := Usage{CostUSD: -1}
	done := false
	sc := bufio.NewScanner(resp.Body)
	sc.Buffer(make([]byte, 64<<10), 1<<20)
	for sc.Scan() {
		data, ok := strings.CutPrefix(sc.Text(), "data:")
		if !ok {
			continue
		}
		data = strings.TrimSpace(data)
		if data == "[DONE]" {
			done = true
			break
		}
		var chunk struct {
			Choices []struct {
				Delta struct {
					Content string `json:"content"`
					Calls   []struct {
						Index    int    `json:"index"`
						ID       string `json:"id"`
						Function struct {
							Name      string `json:"name"`
							Arguments string `json:"arguments"`
						} `json:"function"`
					} `json:"tool_calls"`
				} `json:"delta"`
			} `json:"choices"`
			Usage *struct {
				In   int      `json:"prompt_tokens"`
				Out  int      `json:"completion_tokens"`
				Cost *float64 `json:"cost"`
				// With the user's own provider key cost is only OpenRouter's fee, and the
				// provider's bill comes in the details.
				Byok    bool `json:"is_byok"`
				Details struct {
					Upstream *float64 `json:"upstream_inference_cost"`
				} `json:"cost_details"`
			} `json:"usage"`
			Error *struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		if err := json.Unmarshal([]byte(data), &chunk); err != nil {
			continue
		}
		if chunk.Error != nil {
			return usage, errors.New("provider: " + chunk.Error.Message)
		}
		if len(chunk.Choices) > 0 && chunk.Choices[0].Delta.Content != "" {
			onDelta(chunk.Choices[0].Delta.Content)
		}
		// A tool call comes in pieces: its id and name first, its arguments spread over chunks.
		if len(chunk.Choices) > 0 {
			for _, c := range chunk.Choices[0].Delta.Calls {
				if c.Index < 0 || c.Index > 16 {
					continue
				}
				for len(usage.Calls) <= c.Index {
					usage.Calls = append(usage.Calls, ToolCall{})
				}
				call := &usage.Calls[c.Index]
				if c.ID != "" {
					call.ID = c.ID
				}
				call.Name += c.Function.Name
				call.Args += c.Function.Arguments
			}
		}
		if u := chunk.Usage; u != nil {
			usage.In, usage.Out, usage.Known = u.In, u.Out, true
			switch {
			case u.Cost == nil:
			case !u.Byok:
				usage.CostUSD = *u.Cost
			case u.Details.Upstream != nil:
				usage.CostUSD = *u.Cost + *u.Details.Upstream
			}
		}
	}
	if err := sc.Err(); err != nil {
		return usage, err
	}
	if !done {
		return usage, errors.New("provider: the answer was cut off")
	}
	return usage, nil
}

// StatusError is a refusal by the provider before any answer.
type StatusError struct {
	Code int
	Body string
}

func (e *StatusError) Error() string { return fmt.Sprintf("provider status %d: %s", e.Code, e.Body) }

const fakeDrawing = "**Atrapa modelu.** Parabola $y = x^2 - 5x + 6$ ma miejsca zerowe $x_1 = 2$ i $x_2 = 3$, a wierzchołek $W(2{,}5;\\ -0{,}25)$.\n\n" +
	"```inkroom\n" + `{"type": "plot", "x": [-1, 6], "y": [-2, 5], "card": "white.grid", "fns": [{"f": "x^2 - 5x + 6", "label": "f"}], "points": [{"at": [2, 0], "label": "x_1"}, {"at": [3, 0], "label": "x_2"}, {"at": [2.5, -0.25], "label": "W"}], "lines": [{"x": 2.5}]}` + "\n```\n\n" +
	"Trójkąt prostokątny z wysokością:\n\n```inkroom\n" +
	`{"type": "figure", "w": 100, "h": 60, "items": [{"poly": [[10, 55], [90, 55], [30, 5]], "labels": ["A", "B", "C"]}, {"seg": [[30, 5], [30, 55]], "dash": true}, {"angle": {"at": [30, 55], "from": [90, 55], "to": [30, 5]}, "right": true}, {"dim": [[10, 55], [90, 55]], "label": "8\\,\\text{cm}"}, {"arrow": [[60, 15], [33, 30]], "color": "red"}, {"label": "h", "at": [33, 30]}]}` +
	"\n```\n\nSkróć: $\\frac{\\cancel{2}x}{\\cancel{2}} = \\boxed{x}$"

const fakeMarks = "**Atrapa modelu.** Pierwsze kroki są dobre, błąd jest w środku.\n\n```inkroom\n" +
	`{"type": "marks", "on": "task", "items": [{"check": [900, 150]}, {"circle": [300, 400, 700, 600], "note": "tu błąd"}, {"underline": [100, 800, 900, 850]}]}` +
	"\n```"

// Fake answers without any model, for local testing: it costs nothing.
type Fake struct{ Delay time.Duration }

// Stream implements Provider.
func (f Fake) Stream(ctx context.Context, req Request, onDelta func(string)) (Usage, error) {
	answer := "**Atrapa modelu.** Zacznij od wypisania danych. Dla równania $ax^2+bx+c=0$ policz\n\n$$\\Delta = b^2-4ac$$\n\nCo wychodzi?"
	// A free question (R-151): the model names the style it picked, as a real one is told to.
	if n := len(req.Messages); n > 0 && strings.Contains(req.Messages[n-1].Text, "Styl: wybierz sam") {
		answer = "[styl: teoria]\n**Atrapa modelu, czysta teoria.** Wyróżnik $\\Delta = b^2-4ac$ mówi, ile pierwiastków ma równanie kwadratowe."
	}
	// Drawings (R-157), so they can be looked at without a model.
	if n := len(req.Messages); n > 0 {
		switch last := req.Messages[n-1].Text; {
		case strings.Contains(last, "Styl: Rysunek"):
			answer = fakeDrawing
		case strings.Contains(last, "Styl: Sprawdź moje rozwiązanie"):
			answer = fakeMarks
		}
	}
	// With the calc tool (R-154) it asks for one calculation, then answers from its result.
	if len(req.Tools) > 0 && !req.NoTools && len(req.Messages) > 0 && req.Messages[len(req.Messages)-1].Role != "tool" {
		onDelta("Policzę pierwiastki.")
		return Usage{In: 100, Out: 20, Known: true, Calls: []ToolCall{{ID: "fake-1", Name: req.Tools[0].Name,
			Args: `{"code": "x = symbols('x')\nprint(solve(x**2 - 5*x + 6, x))"}`}}}, nil
	}
	if n := len(req.Messages); n > 0 && req.Messages[n-1].Role == "tool" {
		answer = "**Atrapa modelu z obliczeniami.** Python policzył pierwiastki $x^2-5x+6=0$: `" + strings.TrimSpace(req.Messages[n-1].Text) + "`. Sprawdź, podstawiając je do równania."
	}
	if strings.Contains(req.System, "TRANSKRYPCJA") {
		answer = "## Treść zadania\n(atrapa) Rozwiąż równanie $x^2 - 5x + 6 = 0$.\n\n## Dane\n$a = 1,\\ b = -5,\\ c = 6$\n\n## Szukane\n$x_1, x_2$\n\n## Rozwiązanie z tablicy\n$\\Delta = 25 - 24 = 1$\n\n## Niepewne\nbrak"
	}
	// A pause before the first word, as a real model has, so that waiting can be looked at.
	select {
	case <-ctx.Done():
		return Usage{Known: true}, ctx.Err()
	case <-time.After(40 * f.Delay):
	}
	for _, word := range strings.SplitAfter(answer, " ") {
		select {
		case <-ctx.Done():
			return Usage{Known: true}, ctx.Err()
		case <-time.After(f.Delay):
		}
		onDelta(word)
	}
	return Usage{In: 100, Out: 100, CostUSD: 0, Known: true}, nil
}
