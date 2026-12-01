package mail

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// lesson on a Monday, 16:00–17:00 Europe/Warsaw (15:00 UTC in December, CET).
var testLesson = Lesson{
	Title: "Matematyka",
	Start: time.Date(2025, time.December, 1, 15, 0, 0, 0, time.UTC),
	End:   time.Date(2025, time.December, 1, 16, 0, 0, 0, time.UTC),
}

func TestResendSendsTheRequest(t *testing.T) {
	var got struct {
		path string
		auth string
		body map[string]any
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got.path = r.URL.Path
		got.auth = r.Header.Get("Authorization")
		if err := json.NewDecoder(r.Body).Decode(&got.body); err != nil {
			t.Errorf("bad json: %v", err)
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"id":"email-1"}`))
	}))
	defer srv.Close()

	m := NewResendMailer("secret-key", "Inkroom <lekcje@example.com>", srv.URL)
	err := m.LessonCreated(Recipient{Email: "s@example.com", Name: "s-user"}, testLesson)
	if err != nil {
		t.Fatalf("LessonCreated: %v", err)
	}
	if got.path != "/emails" {
		t.Errorf("path = %q", got.path)
	}
	if got.auth != "Bearer secret-key" {
		t.Errorf("authorization = %q", got.auth)
	}
	if got.body["from"] != "Inkroom <lekcje@example.com>" {
		t.Errorf("from = %v", got.body["from"])
	}
	if to, ok := got.body["to"].([]any); !ok || len(to) != 1 || to[0] != "s@example.com" {
		t.Errorf("to = %v", got.body["to"])
	}
	wantSubject := "Nowe zajęcia: Matematyka — pon 1 gru, 16:00"
	if got.body["subject"] != wantSubject {
		t.Errorf("subject = %v, want %q", got.body["subject"], wantSubject)
	}
	htmlBody, _ := got.body["html"].(string)
	for _, want := range []string{"Cześć s-user!", "Matematyka", "pon 1 gru, 16:00–17:00"} {
		if !strings.Contains(htmlBody, want) {
			t.Errorf("html %q misses %q", htmlBody, want)
		}
	}
}

func TestResendSubjects(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		t.Logf("subject: %v", body["subject"])
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()
	m := NewResendMailer("k", "", srv.URL)
	to := Recipient{Email: "s@example.com", Name: "s-user"}
	for name, send := range map[string]func() error{
		"created":   func() error { return m.LessonCreated(to, testLesson) },
		"moved":     func() error { return m.LessonMoved(to, testLesson) },
		"cancelled": func() error { return m.LessonCancelled(to, testLesson) },
	} {
		if err := send(); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
	// The default sender when RESEND_FROM is empty.
	m2 := NewResendMailer("k", "", srv.URL)
	if m2.from != "Inkroom <lekcje@example.com>" {
		t.Errorf("default from = %q", m2.from)
	}
}

func TestResendAPIErrorIsReturned(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnprocessableEntity)
		_, _ = w.Write([]byte(`{"message":"Invalid from address"}`))
	}))
	defer srv.Close()
	m := NewResendMailer("bad-key", "Inkroom <lekcje@example.com>", srv.URL)
	err := m.LessonMoved(Recipient{Email: "s@example.com", Name: "s-user"}, testLesson)
	if err == nil || !strings.Contains(err.Error(), "422") || !strings.Contains(err.Error(), "Invalid from address") {
		t.Fatalf("err = %v", err)
	}
}

func TestNoopSendsNothing(t *testing.T) {
	var n Noop
	to := Recipient{Email: "s@example.com", Name: "s-user"}
	if err := n.LessonCreated(to, testLesson); err != nil {
		t.Errorf("created: %v", err)
	}
	if err := n.LessonMoved(to, testLesson); err != nil {
		t.Errorf("moved: %v", err)
	}
	if err := n.LessonCancelled(to, testLesson); err != nil {
		t.Errorf("cancelled: %v", err)
	}
}

func TestFromEnv(t *testing.T) {
	env := func(key, val string) func(string) string {
		return func(k string) string {
			if k == key {
				return val
			}
			return ""
		}
	}
	if _, ok := FromEnv(env("RESEND_API_KEY", "")).(Noop); !ok {
		t.Errorf("without a key: not Noop")
	}
	m, ok := FromEnv(env("RESEND_API_KEY", "k")).(*ResendMailer)
	if !ok {
		t.Fatalf("with a key: not *ResendMailer")
	}
	if m.apiKey != "k" || m.apiURL != defaultAPIURL {
		t.Errorf("mailer = %+v", m)
	}
}

func TestWhenFormatsEuropeWarsawInPolish(t *testing.T) {
	for _, c := range []struct {
		in   time.Time
		want string
	}{
		// CET (winter, UTC+1): 15:00 UTC is 16:00 in Warsaw.
		{time.Date(2025, time.December, 1, 15, 0, 0, 0, time.UTC), "pon 1 gru, 16:00"},
		// CEST (summer, UTC+2): 14:00 UTC is 16:00 in Warsaw.
		{time.Date(2025, time.June, 2, 14, 0, 0, 0, time.UTC), "pon 2 cze, 16:00"},
		// Already in Warsaw: unchanged.
		{time.Date(2025, time.December, 1, 16, 0, 0, 0, warsaw), "pon 1 gru, 16:00"},
	} {
		if got := When(c.in); got != c.want {
			t.Errorf("When(%v) = %q, want %q", c.in, got, c.want)
		}
	}
	if got := WhenRange(testLesson); got != "pon 1 gru, 16:00–17:00" {
		t.Errorf("WhenRange = %q", got)
	}
}
