// Package mail sends the lesson notification e-mails through the Resend API (R-131).
package mail

import (
	"bytes"
	"encoding/json"
	"fmt"
	"html"
	"io"
	"net/http"
	"time"
	_ "time/tzdata" // Europe/Warsaw works without the host's zone database (the docker image has none)
)

const defaultAPIURL = "https://api.resend.com"

// Recipient is the person an e-mail goes to.
type Recipient struct {
	Email string
	Name  string // the username, used in the greeting
}

// Lesson is the lesson a notification is about.
type Lesson struct {
	Title      string
	Start, End time.Time
}

// Mailer sends the notification e-mails about lessons (R-131). The subjects and bodies are in
// Polish and carry the lesson title and time.
type Mailer interface {
	LessonCreated(to Recipient, l Lesson) error
	LessonMoved(to Recipient, l Lesson) error
	LessonCancelled(to Recipient, l Lesson) error
}

// Noop is the Mailer for when RESEND_API_KEY is empty: sending is silently off.
type Noop struct{}

func (Noop) LessonCreated(Recipient, Lesson) error   { return nil }
func (Noop) LessonMoved(Recipient, Lesson) error     { return nil }
func (Noop) LessonCancelled(Recipient, Lesson) error { return nil }

// FromEnv builds the Mailer from the environment: RESEND_API_KEY and RESEND_FROM, with
// RESEND_API_URL overriding the API address (tests). Without a key it is Noop.
func FromEnv(getenv func(string) string) Mailer {
	key := getenv("RESEND_API_KEY")
	if key == "" {
		return Noop{}
	}
	return NewResendMailer(key, getenv("RESEND_FROM"), getenv("RESEND_API_URL"))
}

// ResendMailer sends through the Resend API: POST <apiURL>/emails with a bearer key.
type ResendMailer struct {
	apiKey, from, apiURL string
	client               *http.Client
}

// NewResendMailer makes the mailer of the Resend API; empty apiURL gives the production address.
func NewResendMailer(apiKey, from, apiURL string) *ResendMailer {
	if from == "" {
		from = "Inkroom <lekcje@example.com>"
	}
	if apiURL == "" {
		apiURL = defaultAPIURL
	}
	return &ResendMailer{apiKey: apiKey, from: from, apiURL: apiURL, client: &http.Client{Timeout: 10 * time.Second}}
}

type resendRequest struct {
	From    string   `json:"from"`
	To      []string `json:"to"`
	Subject string   `json:"subject"`
	HTML    string   `json:"html"`
}

func (m *ResendMailer) send(to Recipient, subject, htmlBody string) error {
	body, err := json.Marshal(resendRequest{From: m.from, To: []string{to.Email}, Subject: subject, HTML: htmlBody})
	if err != nil {
		return err
	}
	req, err := http.NewRequest(http.MethodPost, m.apiURL+"/emails", bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+m.apiKey)
	req.Header.Set("Content-Type", "application/json")
	resp, err := m.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return fmt.Errorf("resend answered %s: %s", resp.Status, b)
	}
	return nil
}

func (m *ResendMailer) LessonCreated(to Recipient, l Lesson) error {
	return m.send(to, "Nowe zajęcia: "+l.Title+" — "+When(l.Start),
		body(to, "Prowadzący ustalił nowe zajęcia:", l))
}

func (m *ResendMailer) LessonMoved(to Recipient, l Lesson) error {
	return m.send(to, "Zmieniono termin zajęć: "+l.Title+" — "+When(l.Start),
		body(to, "Zmieniono termin zajęć:", l))
}

func (m *ResendMailer) LessonCancelled(to Recipient, l Lesson) error {
	return m.send(to, "Zajęcia odwołane: "+l.Title+" — "+When(l.Start),
		body(to, "Zajęcia zostały odwołane:", l))
}

// body is the Polish HTML of a notification: greeting, what happened, title and time.
func body(to Recipient, what string, l Lesson) string {
	return "<p>Cześć " + html.EscapeString(to.Name) + "!</p>\n" +
		"<p>" + what + " <strong>" + html.EscapeString(l.Title) + "</strong> — " +
		html.EscapeString(WhenRange(l)) + ".</p>\n" +
		"<p>Pozdrawiamy,<br>Inkroom</p>\n"
}

var warsaw = func() *time.Location { // the project's zone (R-105 default); tzdata is embedded above
	l, err := time.LoadLocation("Europe/Warsaw")
	if err != nil {
		return time.Local
	}
	return l
}()

// weekdays and months are the short Polish names, indexed like time.Weekday (Sunday first) and
// time.Month.
var (
	weekdays = [...]string{"nie", "pon", "wto", "śro", "czw", "pią", "sob"}
	months   = [...]string{"", "sty", "lut", "mar", "kwi", "maj", "cze", "lip", "sie", "wrz", "paź", "lis", "gru"}
)

// When formats a lesson time for the e-mails in Europe/Warsaw with Polish abbreviations,
// e.g. "pon 1 gru, 16:00".
func When(t time.Time) string {
	t = t.In(warsaw)
	return fmt.Sprintf("%s %d %s, %02d:%02d", weekdays[t.Weekday()], t.Day(), months[t.Month()], t.Hour(), t.Minute())
}

// WhenRange formats a lesson's time span, e.g. "pon 1 gru, 16:00–17:00".
func WhenRange(l Lesson) string {
	end := l.End.In(warsaw)
	return When(l.Start) + "–" + fmt.Sprintf("%02d:%02d", end.Hour(), end.Minute())
}
