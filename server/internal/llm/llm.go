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

// Message is one turn; Image, when set, goes before the text.
type Message struct {
	Role, Text string
	Image      []byte
	Mime       string
}

// Request is one completion.
type Request struct {
	System    string
	Messages  []Message
	MaxTokens int
}

// Usage is what a call cost. Known is false when the provider may have billed the call but did
// not say how much; CostUSD is negative when it gave tokens but no price.
type Usage struct {
	In, Out int
	CostUSD float64
	Known   bool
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
	Role    string `json:"role"`
	Content any    `json:"content"`
}

func (o *OpenAI) body(req Request) ([]byte, error) {
	msgs := []chatMessage{{Role: "system", Content: req.System}}
	for _, m := range req.Messages {
		if m.Image == nil {
			msgs = append(msgs, chatMessage{m.Role, m.Text})
			continue
		}
		url := "data:" + m.Mime + ";base64," + base64.StdEncoding.EncodeToString(m.Image)
		msgs = append(msgs, chatMessage{m.Role, []part{{Type: "image_url", ImageURL: &imageURL{url}}, {Type: "text", Text: m.Text}}})
	}
	body := map[string]any{
		"model": o.Model, "messages": msgs, "max_tokens": req.MaxTokens,
		"stream": true, "stream_options": map[string]bool{"include_usage": true},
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
				} `json:"delta"`
			} `json:"choices"`
			Usage *struct {
				In   int      `json:"prompt_tokens"`
				Out  int      `json:"completion_tokens"`
				Cost *float64 `json:"cost"`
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
		if u := chunk.Usage; u != nil {
			usage.In, usage.Out, usage.Known = u.In, u.Out, true
			if u.Cost != nil {
				usage.CostUSD = *u.Cost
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

// Fake answers without any model, for local testing: it costs nothing.
type Fake struct{ Delay time.Duration }

// Stream implements Provider.
func (f Fake) Stream(ctx context.Context, req Request, onDelta func(string)) (Usage, error) {
	answer := "**Atrapa modelu.** Zacznij od wypisania danych. Dla równania $ax^2+bx+c=0$ policz\n\n$$\\Delta = b^2-4ac$$\n\nCo wychodzi?"
	// A free question (R-151): the model names the style it picked, as a real one is told to.
	if n := len(req.Messages); n > 0 && strings.Contains(req.Messages[n-1].Text, "Styl: wybierz sam") {
		answer = "[styl: teoria]\n**Atrapa modelu, czysta teoria.** Wyróżnik $\\Delta = b^2-4ac$ mówi, ile pierwiastków ma równanie kwadratowe."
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
