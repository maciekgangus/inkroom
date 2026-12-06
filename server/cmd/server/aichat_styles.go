package main

// Styles of the AI chat (R-151): one fixed system prompt holds the rules and every style, so the
// provider's prompt cache holds across them (R-148); the question names the style, or for a free
// question the model picks one and says so in a tag at the start of its answer.

import (
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"strings"

	"github.com/maciekgangus/inkroom/server/internal/llm"
	"github.com/maciekgangus/inkroom/server/internal/store"
)

var (
	//go:embed prompts/read.md
	readPromptFile string
	//go:embed prompts/chat.md
	chatPromptFile string

	readPrompt = strings.TrimSpace(readPromptFile)
	chatPrompt = strings.TrimSpace(chatPromptFile)
	// promptVersion tells apart answers given under different wording, for comparing them.
	promptVersion = func() string {
		sum := sha256.Sum256([]byte(readPrompt + "\x00" + chatPrompt + "\x00" + scenePrompt + "\x00" + calcPrompt))
		return hex.EncodeToString(sum[:4])
	}()
)

// chatStyle is how the model works for one ready-made request; the client names the request.
type chatStyle struct {
	name      string // as the system prompt calls it
	tag       string // what the model writes when it picks the style itself
	maxTokens int
	credits   int64 // its price (R-166), unless the configuration sets another
}

// askMode is a free question: the model picks the style.
const askMode = "ask"

var chatStyles = map[string]chatStyle{
	"hint":  {"Podpowiedź", "podpowiedź", 800, 20},
	"next":  {"Następny krok", "krok", 1200, 20},
	"solve": {"Całe rozwiązanie", "rozwiązanie", answerMaxTokens, 100},
	"check": {"Sprawdź moje rozwiązanie", "sprawdzenie", 2500, 60},
	"note":  {"Teoria", "teoria", 2500, 40},
	"draw":  {"Rysunek", "rysunek", answerMaxTokens, 60},
	askMode: {"wybierz sam", "", answerMaxTokens, 60},
}

// readMode is reading a picture into a task; readCredits is its price.
const (
	readMode    = "read"
	readCredits = 10
)

var plainLetters = strings.NewReplacer("ą", "a", "ć", "c", "ę", "e", "ł", "l", "ń", "n", "ó", "o", "ś", "s", "ź", "z", "ż", "z")

// styleOfTag finds the style a tag names, accepting it without Polish letters too.
func styleOfTag(tag string) string {
	tag = plainLetters.Replace(strings.ToLower(strings.TrimSpace(tag)))
	for mode, s := range chatStyles {
		if s.tag != "" && tag == plainLetters.Replace(s.tag) {
			return mode
		}
	}
	return ""
}

// styleTag takes the "[styl: …]" tag off the start of a streamed answer, so that nobody sees it.
type styleTag struct {
	buf   strings.Builder
	done  bool
	style string
	// trim is set after a tag until the answer's first words: the space after it goes too.
	trim bool
}

// maxTagBytes is past any tag: an answer that opens with a longer bracket is just text.
const maxTagBytes = 64

// feed takes the next piece of the answer and returns what can be shown of it so far.
func (s *styleTag) feed(d string) string {
	if s.trim {
		d = strings.TrimLeft(d, " \t\r\n")
		s.trim = d == ""
	}
	if s.done {
		return d
	}
	s.buf.WriteString(d)
	head := strings.TrimLeft(s.buf.String(), " \t\r\n")
	if head == "" {
		return ""
	}
	if head[0] != '[' {
		return s.rest()
	}
	end := strings.IndexByte(head, ']')
	if end < 0 {
		if len(head) > maxTagBytes {
			return s.rest()
		}
		return ""
	}
	inside := strings.TrimSpace(head[1:end])
	if len(inside) < 5 || !strings.EqualFold(inside[:5], "styl:") {
		return s.rest()
	}
	if s.style == "" {
		s.style = styleOfTag(inside[5:])
	}
	s.done = true
	after := strings.TrimLeft(head[end+1:], " \t\r\n")
	s.trim = after == ""
	return after
}

// rest gives back whatever is still held, once the answer has ended or turned out to have no tag.
func (s *styleTag) rest() string {
	if s.done {
		return ""
	}
	s.done = true
	return s.buf.String()
}

// question is a request as the model reads it: its style first, then the person's words.
func question(mode, text string) string {
	return strings.TrimSpace("Styl: " + chatStyles[mode].name + "\n" + text)
}

// conversation is a thread as the model reads it, in a fixed order so that the provider can
// cache all but the newest question (R-148).
func conversation(t store.AIThread, mode, text string) llm.Request {
	// How to draw (R-157) is part of the fixed start too, so it is cached with the rest.
	req := llm.Request{System: chatPrompt + "\n\n" + scenePrompt, MaxTokens: chatStyles[mode].maxTokens + thinkingTokens}
	req.Messages = append(req.Messages,
		llm.Message{Role: "user", Text: "Zatwierdzona treść:\n" + t.Task, Image: t.Image, Mime: t.Mime})
	for i := 0; i+1 < len(t.Messages); i += 2 {
		q, ans := t.Messages[i], t.Messages[i+1]
		if ans.Status != store.AIDone {
			continue
		}
		// A free question is replayed in the style the model picked for it.
		m := q.Mode
		if _, known := chatStyles[ans.Mode]; known {
			m = ans.Mode
		}
		req.Messages = append(req.Messages,
			llm.Message{Role: "user", Text: question(m, q.Text)},
			llm.Message{Role: "assistant", Text: ans.Text})
	}
	req.Messages = append(req.Messages, llm.Message{Role: "user", Text: question(mode, text)})
	return req
}
