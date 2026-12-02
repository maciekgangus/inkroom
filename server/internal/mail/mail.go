// Package mail writes and sends the lesson notification e-mails through the Resend API (R-137).
package mail

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"
	_ "time/tzdata" // Europe/Warsaw works without the host's zone database (the image has none)
	"unicode/utf8"
)

const defaultAPIURL = "https://api.resend.com"

// Kind is what happened, which decides the subject, the body and the calendar file.
type Kind string

const (
	Created         Kind = "created"
	Moved           Kind = "moved"
	Cancelled       Kind = "cancelled"
	SeriesCreated   Kind = "series-created"
	SeriesCancelled Kind = "series-cancelled"
	Requested       Kind = "requested" // a proposal of another time (R-107)
	Reminder        Kind = "reminder"  // a day before the lesson
)

// Recipient is the person an e-mail goes to.
type Recipient struct {
	Email string
	Name  string // the username, used in the greeting
}

// Message is one notification about a lesson or a series.
type Message struct {
	Kind        Kind
	To          Recipient
	From        string // the other person of the lesson (who did it)
	LessonID    int64  // the calendar file's UID; for a series, its first lesson
	Title       string
	Start, End  time.Time // a series: its first lesson
	Count       int       // a series: how many lessons
	Note        string    // a move request's note
	Link        string    // where to open the lesson: its board or the app
	SettingsURL string    // where the recipient turns these e-mails off
}

// Mailer sends notifications.
type Mailer interface {
	Send(m Message) error
}

// Noop is the Mailer while RESEND_API_KEY is empty: sending is off.
type Noop struct{}

func (Noop) Send(Message) error { return nil }

// FromEnv builds the Mailer from RESEND_API_KEY and RESEND_FROM (RESEND_API_URL overrides the
// API address in tests). Without a key it is Noop; a key without a sender is an error, since
// Resend would refuse every e-mail.
func FromEnv(getenv func(string) string) (Mailer, error) {
	key := getenv("RESEND_API_KEY")
	if key == "" {
		return Noop{}, nil
	}
	from := getenv("RESEND_FROM")
	if from == "" {
		return nil, errors.New("RESEND_API_KEY is set without RESEND_FROM (an address of a domain verified in Resend)")
	}
	return NewResend(key, from, getenv("RESEND_API_URL")), nil
}

// Resend sends through the Resend API: POST <apiURL>/emails with a bearer key.
type Resend struct {
	apiKey, from, apiURL string
	client               *http.Client
}

// NewResend makes the Resend mailer; an empty apiURL is the production address.
func NewResend(apiKey, from, apiURL string) *Resend {
	if apiURL == "" {
		apiURL = defaultAPIURL
	}
	return &Resend{apiKey: apiKey, from: from, apiURL: apiURL, client: &http.Client{Timeout: 10 * time.Second}}
}

type attachment struct {
	Filename    string `json:"filename"`
	Content     string `json:"content"` // base64
	ContentType string `json:"content_type"`
}

type resendRequest struct {
	From        string       `json:"from"`
	To          []string     `json:"to"`
	Subject     string       `json:"subject"`
	HTML        string       `json:"html"`
	Attachments []attachment `json:"attachments,omitempty"`
}

// Send writes the message and posts it to Resend.
func (r *Resend) Send(m Message) error {
	subject, body, ics := Compose(m, time.Now())
	req := resendRequest{From: r.from, To: []string{m.To.Email}, Subject: subject, HTML: body}
	if ics != "" {
		req.Attachments = []attachment{{"zajecia.ics", base64.StdEncoding.EncodeToString([]byte(ics)), "text/calendar; charset=utf-8"}}
	}
	raw, err := json.Marshal(req)
	if err != nil {
		return err
	}
	hr, err := http.NewRequest(http.MethodPost, r.apiURL+"/emails", bytes.NewReader(raw))
	if err != nil {
		return err
	}
	hr.Header.Set("Authorization", "Bearer "+r.apiKey)
	hr.Header.Set("Content-Type", "application/json")
	resp, err := r.client.Do(hr)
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

// Compose is the Polish subject, the HTML body and, for one lesson, a calendar file (.ics) that
// adds, moves or cancels it in the recipient's calendar ("" for the other kinds).
func Compose(m Message, now time.Time) (subject, body, ics string) {
	title := m.Title
	if strings.TrimSpace(title) == "" {
		title = "Zajęcia"
	}
	t, when, span := html.EscapeString(title), When(m.Start), html.EscapeString(WhenRange(m.Start, m.End))
	var lines []string
	switch m.Kind {
	case Created:
		subject = "Nowe zajęcia: " + title + " — " + when
		lines = []string{"Masz nowe zajęcia: <strong>" + t + "</strong>, " + span + "."}
	case Moved:
		subject = "Zmieniony termin zajęć: " + title + " — " + when
		lines = []string{"Nowy termin zajęć <strong>" + t + "</strong>: " + span + "."}
	case Cancelled:
		subject = "Odwołane zajęcia: " + title + " — " + when
		lines = []string{"Zajęcia <strong>" + t + "</strong> (" + span + ") są odwołane."}
	case Reminder:
		subject = "Przypomnienie: " + title + " — " + when
		lines = []string{"Uprzejmie przypominamy o zajęciach <strong>" + t + "</strong>: " + span + "."}
	case SeriesCreated:
		subject = "Nowa seria zajęć: " + title + " od " + when
		lines = []string{"Masz nową serię zajęć <strong>" + t + "</strong>: " + lessonsCount(m.Count) +
			" co tydzień, pierwsze " + span + "."}
	case SeriesCancelled:
		subject = "Odwołana seria zajęć: " + title
		lines = []string{"Zaplanowane zajęcia z serii <strong>" + t + "</strong> od " + html.EscapeString(when) +
			" są odwołane (" + lessonsCount(m.Count) + ")."}
	case Requested:
		subject = "Prośba o zmianę terminu: " + title
		lines = []string{"Proponowany nowy termin zajęć <strong>" + t + "</strong>: " + span + "."}
		if m.Note != "" {
			lines = append(lines, "Notatka: „"+html.EscapeString(m.Note)+"”")
		}
	}
	if m.From != "" {
		lines = append(lines, "Od: "+html.EscapeString(m.From)+".")
	}
	var b strings.Builder
	b.WriteString("<p>Cześć " + html.EscapeString(m.To.Name) + "!</p>\n")
	for _, l := range lines {
		b.WriteString("<p>" + l + "</p>\n")
	}
	if m.Link != "" {
		b.WriteString(`<p><a href="` + html.EscapeString(m.Link) + `">Otwórz w Inkroom</a></p>` + "\n")
	}
	b.WriteString("<p>Pozdrawiamy,<br>Inkroom</p>\n")
	if m.SettingsURL != "" {
		b.WriteString(`<p style="color:#6c7080;font-size:12px">Nie chcesz takich wiadomości? Wyłącz je w <a href="` +
			html.EscapeString(m.SettingsURL) + `">ustawieniach konta</a>.</p>` + "\n")
	}
	switch m.Kind {
	case Created, Moved:
		ics = calendarFile(m, title, "CONFIRMED", now)
	case Cancelled:
		ics = calendarFile(m, title, "CANCELLED", now)
	}
	return subject, b.String(), ics
}

// lessonsCount is "jedne zajęcia", "3 zajęcia" or "8 zajęć".
func lessonsCount(n int) string {
	switch {
	case n == 1:
		return "jedne zajęcia"
	case n%10 >= 2 && n%10 <= 4 && (n%100 < 12 || n%100 > 14):
		return strconv.Itoa(n) + " zajęcia"
	default:
		return strconv.Itoa(n) + " zajęć"
	}
}

// calendarFile is an iCalendar (RFC 5545) event. The UID is the lesson's, and the sequence grows
// with time, so a later file moves or cancels the event an earlier one added.
func calendarFile(m Message, title, status string, now time.Time) string {
	const stamp = "20060102T150405Z"
	lines := []string{
		"BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Inkroom//Zajecia//PL", "METHOD:PUBLISH",
		"BEGIN:VEVENT",
		"UID:lesson-" + strconv.FormatInt(m.LessonID, 10) + "@inkroom",
		"DTSTAMP:" + now.UTC().Format(stamp),
		"SEQUENCE:" + strconv.FormatInt(sequence(m.Kind, now), 10),
		"DTSTART:" + m.Start.UTC().Format(stamp),
		"DTEND:" + m.End.UTC().Format(stamp),
		"SUMMARY:" + icsText(title),
		"STATUS:" + status,
	}
	if m.Link != "" {
		lines = append(lines, "URL:"+m.Link)
	}
	lines = append(lines, "END:VEVENT", "END:VCALENDAR")
	var b strings.Builder
	for _, l := range lines {
		b.WriteString(fold(l))
		b.WriteString("\r\n")
	}
	return b.String()
}

// sequence grows with time (4 steps a second, from 2023, so it fits a 32-bit INTEGER until
// about 2039), and within one second a move beats a create and a cancel beats both.
func sequence(kind Kind, now time.Time) int64 {
	rank := map[Kind]int64{Created: 0, Moved: 1, Cancelled: 2}[kind]
	return (now.Unix()-1_672_531_200)*4 + rank
}

// icsText escapes a TEXT value: backslash, semicolon, comma and line breaks.
func icsText(s string) string {
	return strings.NewReplacer(`\`, `\\`, ";", `\;`, ",", `\,`, "\r\n", `\n`, "\n", `\n`).Replace(s)
}

// fold breaks a line into chunks of at most 75 octets, never inside a UTF-8 character; each
// continuation starts with a space.
func fold(line string) string {
	var b strings.Builder
	limit := 75
	for len(line) > limit {
		cut := limit
		for cut > 0 && !utf8.RuneStart(line[cut]) {
			cut--
		}
		b.WriteString(line[:cut])
		b.WriteString("\r\n ")
		line = line[cut:]
		limit = 74 // the leading space counts
	}
	b.WriteString(line)
	return b.String()
}

var warsaw = func() *time.Location { // the project's zone (R-105 default); tzdata is embedded above
	l, err := time.LoadLocation("Europe/Warsaw")
	if err != nil {
		return time.UTC
	}
	return l
}()

// The short Polish names, indexed like time.Weekday (Sunday first) and time.Month.
var (
	weekdays = [...]string{"nie", "pon", "wto", "śro", "czw", "pią", "sob"}
	months   = [...]string{"", "sty", "lut", "mar", "kwi", "maj", "cze", "lip", "sie", "wrz", "paź", "lis", "gru"}
)

// When is a lesson time in Europe/Warsaw, e.g. "pon 1 gru, 16:00".
func When(t time.Time) string {
	t = t.In(warsaw)
	return fmt.Sprintf("%s %d %s, %02d:%02d", weekdays[t.Weekday()], t.Day(), months[t.Month()], t.Hour(), t.Minute())
}

// WhenRange is a lesson's span, e.g. "pon 1 gru, 16:00–17:00".
func WhenRange(start, end time.Time) string {
	e := end.In(warsaw)
	return When(start) + fmt.Sprintf("–%02d:%02d", e.Hour(), e.Minute())
}
