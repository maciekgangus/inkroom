package mail

import (
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"
)

// A Monday lesson, 16:00–17:00 in Warsaw (15:00 UTC in December, CET).
var (
	monday16 = time.Date(2025, time.December, 1, 15, 0, 0, 0, time.UTC)
	monday17 = time.Date(2025, time.December, 1, 16, 0, 0, 0, time.UTC)
)

func lesson(kind Kind) Message {
	return Message{
		Kind:        kind,
		To:          Recipient{Email: "s@example.com", Name: "ola"},
		From:        "ania",
		LessonID:    42,
		Title:       "Matematyka",
		Start:       monday16,
		End:         monday17,
		Link:        "https://inkroom.example/b/abc",
		SettingsURL: "https://inkroom.example/?konto",
	}
}

type resendCall struct {
	path, auth string
	body       struct {
		From        string   `json:"from"`
		To          []string `json:"to"`
		Subject     string   `json:"subject"`
		HTML        string   `json:"html"`
		Attachments []struct {
			Filename    string `json:"filename"`
			Content     string `json:"content"`
			ContentType string `json:"content_type"`
		} `json:"attachments"`
	}
}

func fakeResend(t *testing.T, status int, answer string) (*httptest.Server, *resendCall) {
	t.Helper()
	got := &resendCall{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got.path, got.auth = r.URL.Path, r.Header.Get("Authorization")
		if err := json.NewDecoder(r.Body).Decode(&got.body); err != nil {
			t.Errorf("bad json: %v", err)
		}
		w.WriteHeader(status)
		_, _ = w.Write([]byte(answer))
	}))
	t.Cleanup(srv.Close)
	return srv, got
}

func TestResendSendsTheLessonWithAnICSFile(t *testing.T) {
	srv, got := fakeResend(t, http.StatusOK, `{"id":"email-1"}`)
	m := NewResend("secret-key", "Inkroom <lekcje@example.com>", srv.URL)
	if err := m.Send(lesson(Created)); err != nil {
		t.Fatal(err)
	}
	if got.path != "/emails" || got.auth != "Bearer secret-key" {
		t.Errorf("path %q, auth %q", got.path, got.auth)
	}
	b := got.body
	if b.From != "Inkroom <lekcje@example.com>" || len(b.To) != 1 || b.To[0] != "s@example.com" {
		t.Errorf("from %q to %v", b.From, b.To)
	}
	if want := "Nowe zajęcia: Matematyka — pon 1 gru, 16:00"; b.Subject != want {
		t.Errorf("subject = %q, want %q", b.Subject, want)
	}
	for _, want := range []string{"Cześć ola!", "Matematyka", "pon 1 gru, 16:00–17:00", "ania",
		`href="https://inkroom.example/b/abc"`, `href="https://inkroom.example/?konto"`} {
		if !strings.Contains(b.HTML, want) {
			t.Errorf("html misses %q:\n%s", want, b.HTML)
		}
	}
	if len(b.Attachments) != 1 || b.Attachments[0].Filename != "zajecia.ics" {
		t.Fatalf("attachments = %+v", b.Attachments)
	}
	ics, err := base64.StdEncoding.DecodeString(b.Attachments[0].Content)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"BEGIN:VCALENDAR\r\n", "UID:lesson-42@inkroom\r\n", "DTSTART:20251201T150000Z\r\n",
		"DTEND:20251201T160000Z\r\n", "SUMMARY:Matematyka\r\n", "STATUS:CONFIRMED\r\n", "END:VCALENDAR\r\n"} {
		if !strings.Contains(string(ics), want) {
			t.Errorf("ics misses %q:\n%s", want, ics)
		}
	}
}

func TestSubjectsAndBodiesOfEveryKind(t *testing.T) {
	for _, c := range []struct {
		m       Message
		subject string
		body    string
		ics     string // "" for no attachment
	}{
		{lesson(Moved), "Zmieniony termin zajęć: Matematyka — pon 1 gru, 16:00", "Nowy termin", "STATUS:CONFIRMED"},
		{lesson(Cancelled), "Odwołane zajęcia: Matematyka — pon 1 gru, 16:00", "odwołane", "STATUS:CANCELLED"},
		{lesson(Reminder), "Przypomnienie: Matematyka — pon 1 gru, 16:00", "przypominamy", ""},
		{func() Message { m := lesson(SeriesCreated); m.Count = 8; return m }(),
			"Nowa seria zajęć: Matematyka od pon 1 gru, 16:00", "8 zajęć", ""},
		{func() Message { m := lesson(SeriesCancelled); m.Count = 5; return m }(),
			"Odwołana seria zajęć: Matematyka", "5 zajęć", ""},
		{func() Message { m := lesson(Requested); m.Note = "mam <sprawdzian>"; return m }(),
			"Prośba o zmianę terminu: Matematyka", "mam &lt;sprawdzian&gt;", ""},
	} {
		subject, body, ics := Compose(c.m, monday16)
		if subject != c.subject {
			t.Errorf("%s: subject %q, want %q", c.m.Kind, subject, c.subject)
		}
		if !strings.Contains(body, c.body) {
			t.Errorf("%s: body misses %q:\n%s", c.m.Kind, c.body, body)
		}
		if (c.ics == "") != (ics == "") || !strings.Contains(ics, c.ics) {
			t.Errorf("%s: ics %q, want %q", c.m.Kind, ics, c.ics)
		}
	}
}

func TestATitleAndNameAreEscapedAndAnEmptyTitleReadsZajecia(t *testing.T) {
	m := lesson(Created)
	m.Title, m.To.Name = `<b>x</b>; a,b\c`, "<ola>"
	subject, body, ics := Compose(m, monday16)
	if strings.Contains(body, "<b>x") || strings.Contains(body, "<ola>") {
		t.Errorf("html not escaped:\n%s", body)
	}
	if !strings.Contains(ics, `SUMMARY:<b>x</b>\; a\,b\\c`+"\r\n") {
		t.Errorf("ics text not escaped:\n%s", ics)
	}
	_ = subject
	m.Title = ""
	if subject, _, _ := Compose(m, monday16); subject != "Nowe zajęcia: Zajęcia — pon 1 gru, 16:00" {
		t.Errorf("empty title subject = %q", subject)
	}
}

func TestICSFoldsLongLines(t *testing.T) {
	m := lesson(Created)
	m.Title = strings.Repeat("ą", 100)
	_, _, ics := Compose(m, monday16)
	for _, line := range strings.Split(ics, "\r\n") {
		if len(line) > 75 {
			t.Fatalf("line of %d octets: %q", len(line), line)
		}
	}
}

func TestResendAPIErrorIsReturned(t *testing.T) {
	srv, _ := fakeResend(t, http.StatusUnprocessableEntity, `{"message":"Invalid from address"}`)
	err := NewResend("k", "Inkroom <lekcje@example.com>", srv.URL).Send(lesson(Moved))
	if err == nil || !strings.Contains(err.Error(), "422") || !strings.Contains(err.Error(), "Invalid from address") {
		t.Fatalf("err = %v", err)
	}
}

func TestFromEnv(t *testing.T) {
	env := func(kv ...string) func(string) string {
		return func(k string) string {
			for i := 0; i+1 < len(kv); i += 2 {
				if kv[i] == k {
					return kv[i+1]
				}
			}
			return ""
		}
	}
	if m, err := FromEnv(env()); err != nil || m != (Noop{}) {
		t.Errorf("without a key: %v, %v", m, err)
	}
	// A key without a sender would fail on every send: refuse it at start.
	if _, err := FromEnv(env("RESEND_API_KEY", "k")); err == nil {
		t.Error("a key without RESEND_FROM was accepted")
	}
	m, err := FromEnv(env("RESEND_API_KEY", "k", "RESEND_FROM", "Inkroom <l@example.com>"))
	r, ok := m.(*Resend)
	if err != nil || !ok || r.apiKey != "k" || r.apiURL != defaultAPIURL {
		t.Errorf("with a key: %+v, %v", m, err)
	}
}

func TestWhenFormatsEuropeWarsawInPolish(t *testing.T) {
	for _, c := range []struct {
		in   time.Time
		want string
	}{
		{monday16, "pon 1 gru, 16:00"},                                             // CET: UTC+1
		{time.Date(2025, time.June, 2, 14, 0, 0, 0, time.UTC), "pon 2 cze, 16:00"}, // CEST: UTC+2
	} {
		if got := When(c.in); got != c.want {
			t.Errorf("When(%v) = %q, want %q", c.in, got, c.want)
		}
	}
	if got := WhenRange(monday16, monday17); got != "pon 1 gru, 16:00–17:00" {
		t.Errorf("WhenRange = %q", got)
	}
}

func TestACancelSentInTheSameSecondAsTheCreateHasAHigherSequence(t *testing.T) {
	seq := func(kind Kind) int {
		_, _, ics := Compose(lesson(kind), monday16)
		for _, l := range strings.Split(ics, "\r\n") {
			if n, ok := strings.CutPrefix(l, "SEQUENCE:"); ok {
				v, err := strconv.Atoi(n)
				if err != nil || v < 0 || v > 1<<31-1 {
					t.Fatalf("SEQUENCE %q is not a 32-bit integer", n)
				}
				return v
			}
		}
		t.Fatal("no SEQUENCE")
		return 0
	}
	if c, m, x := seq(Created), seq(Moved), seq(Cancelled); !(c < m && m < x) {
		t.Errorf("sequences created %d, moved %d, cancelled %d", c, m, x)
	}
}
