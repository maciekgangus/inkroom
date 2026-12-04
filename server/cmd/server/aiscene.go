package main

import (
	_ "embed"
	"encoding/json"
	"math"
	"strings"
)

// Drawings in the chat's answers (R-157, ADR 0054). The model writes them as ```inkroom blocks
// of JSON; the server only tells it how and passes the answer on. The client reads the blocks
// as untrusted data and builds board elements from them when a person asks for it.

// chatPlace is where the picture of a thread was taken on the board and what it showed, sent by
// the client so that marks on the student's work land on it for everyone. The server never reads
// it beyond checking its shape.
type chatPlace struct {
	X    float64   `json:"x"`
	Y    float64   `json:"y"`
	W    float64   `json:"w"`
	H    float64   `json:"h"`
	Task string    `json:"task,omitempty"`
	Ref  *placeRef `json:"ref,omitempty"`
}

type placeRef struct {
	ID string  `json:"id"`
	X  float64 `json:"x"`
	Y  float64 `json:"y"`
}

const (
	placeCoordLimit = 1e7
	placeIDLimit    = 64
)

func placeNum(v float64) bool { return !math.IsNaN(v) && math.Abs(v) <= placeCoordLimit }

// cleanPlace gives the place as stored JSON, or "" when there is none or it is not one.
func cleanPlace(raw json.RawMessage) string {
	if len(raw) == 0 || len(raw) > 1024 {
		return ""
	}
	var p chatPlace
	if json.Unmarshal(raw, &p) != nil {
		return ""
	}
	if !placeNum(p.X) || !placeNum(p.Y) || !placeNum(p.W) || !placeNum(p.H) || p.W <= 0 || p.H <= 0 ||
		len(p.Task) > placeIDLimit {
		return ""
	}
	if r := p.Ref; r != nil && (r.ID == "" || len(r.ID) > placeIDLimit || !placeNum(r.X) || !placeNum(r.Y)) {
		return ""
	}
	b, err := json.Marshal(p)
	if err != nil {
		return ""
	}
	return string(b)
}

var (
	//go:embed prompts/scene.md
	scenePromptFile string
	scenePrompt     = strings.TrimSpace(scenePromptFile)
)
