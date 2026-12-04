package main

// Calculations of the AI chat (R-154, ADR 0053): the model has every sum done by the calc tool,
// Python with SymPy in its own container, and takes the numbers from what it prints.

import (
	"context"
	_ "embed"
	"encoding/json"
	"strings"
	"time"

	"github.com/maciekgangus/inkroom/server/internal/calc"
	"github.com/maciekgangus/inkroom/server/internal/llm"
)

var (
	//go:embed prompts/calc.md
	calcPromptFile string
	calcPrompt     = strings.TrimSpace(calcPromptFile)
)

// maxCalcRuns is how many runs one answer may have; after that the model must finish.
const maxCalcRuns = 6

// calcRunner runs code; an error means the calc server itself failed.
type calcRunner interface {
	Run(ctx context.Context, code string) (calc.Result, error)
}

// configureCalc gives the chat the calc server; without one it answers as before R-154.
func (a *app) configureCalc(r calcRunner) { a.chat.calc = r }

var calcTool = llm.Tool{
	Name:        "calc",
	Description: "Wykonuje kod w Pythonie 3 z SymPy (from sympy import * jest już wczytane) i zwraca to, co wypisał print(), albo błąd. Limit 5 s na wykonanie.",
	Params: map[string]any{
		"type": "object",
		"properties": map[string]any{
			"code": map[string]any{"type": "string", "description": "Kod w Pythonie; wyniki wypisz przez print()."},
		},
		"required": []string{"code"},
	},
}

// withCalc offers the tool and its rules. The rules join the fixed system prompt, so its start
// stays the same for every call of the server and the cache holds (R-148).
func (a *app) withCalc(req llm.Request) llm.Request {
	if a.chat.calc == nil {
		return req
	}
	req.System += "\n\n" + calcPrompt
	req.Tools = []llm.Tool{calcTool}
	return req
}

// calcStep is one run as kept with the answer and shown under it.
type calcStep struct {
	Code   string `json:"code"`
	Output string `json:"output"`
	Error  string `json:"error,omitempty"`
}

// calcRuns counts what the runs of one answer took, for the log.
type calcRuns struct {
	steps  []calcStep
	took   time.Duration
	failed int
}

// run does what the model asked for and returns its answer to each call.
func (c *calcRuns) run(ctx context.Context, r calcRunner, calls []llm.ToolCall) []llm.Message {
	var out []llm.Message
	for _, call := range calls {
		var args struct {
			Code string `json:"code"`
		}
		step := calcStep{}
		switch {
		case call.Name != calcTool.Name:
			step.Error = "Nie ma narzędzia " + call.Name
		case json.Unmarshal([]byte(call.Args), &args) != nil || strings.TrimSpace(args.Code) == "":
			step.Error = `Argumenty to JSON {"code": "..."}`
		case len(c.steps) >= maxCalcRuns:
			step.Error = "Wyczerpany limit obliczeń w tej odpowiedzi"
		default:
			step.Code = args.Code
			start := time.Now()
			res, err := r.Run(ctx, args.Code)
			c.took += time.Since(start)
			if err != nil {
				res = calc.Result{Error: "Serwer obliczeń nie odpowiada"}
			}
			step.Output, step.Error = res.Output, res.Error
		}
		if step.Error != "" {
			c.failed++
		}
		if step.Code != "" {
			c.steps = append(c.steps, step)
		}
		out = append(out, llm.Message{Role: "tool", CallID: call.ID, Text: toolAnswer(step)})
	}
	return out
}

// toolAnswer is a run as the model reads it.
func toolAnswer(s calcStep) string {
	text := s.Output
	if s.Error != "" {
		text += "\nBłąd: " + s.Error
	}
	if strings.TrimSpace(text) == "" {
		return "(kod niczego nie wypisał; wypisz wyniki przez print())"
	}
	return strings.TrimSpace(text)
}

// json is the runs as kept with the answer; "" when there were none.
func (c *calcRuns) json() string {
	if len(c.steps) == 0 {
		return ""
	}
	b, err := json.Marshal(c.steps)
	if err != nil {
		return ""
	}
	return string(b)
}
