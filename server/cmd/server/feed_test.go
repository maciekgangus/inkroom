package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// feedPath turns the teacher's feed on and returns its path ("/cal/<token>.ics").
func feedPath(t *testing.T, srv *httptest.Server, u user) string {
	t.Helper()
	resp := call(t, srv, "POST", "/api/account/calendar-feed", "", &u)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("turn the feed on = %d", resp.StatusCode)
	}
	path, _ := decode(t, resp)["calendarFeed"].(string)
	if !strings.HasPrefix(path, "/cal/") || !strings.HasSuffix(path, ".ics") || len(path) < len("/cal/.ics")+40 {
		t.Fatalf("feed path = %q", path)
	}
	return path
}

// fetchFeed reads the feed without any cookie, like a phone's calendar does.
func fetchFeed(t *testing.T, srv *httptest.Server, path string) (int, string, http.Header) {
	t.Helper()
	resp, err := http.Get(srv.URL + path)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, string(b), resp.Header
}

func TestTheFeedListsTheTeachersLessonsWithoutLogin(t *testing.T) {
	srv, a, _ := testApp(t)
	a.configureMailer(a.mailer, "https://inkroom.example")
	teacher := registerTeacher(t, srv, "t@example.com")
	register(t, srv, "s@example.com")
	kept := lessonFor(t, srv, teacher, "s", at(2, 15))
	cancelled := lessonFor(t, srv, teacher, "s", at(3, 15))
	call(t, srv, "PATCH", "/api/lessons/"+itoa(cancelled), `{"status":"cancelled"}`, &teacher)

	path := feedPath(t, srv, teacher)
	code, body, h := fetchFeed(t, srv, path)
	if code != http.StatusOK {
		t.Fatalf("feed = %d", code)
	}
	if ct := h.Get("Content-Type"); !strings.HasPrefix(ct, "text/calendar") {
		t.Errorf("content type = %q", ct)
	}
	if cc := h.Get("Cache-Control"); cc != "private, max-age=300" {
		t.Errorf("cache control = %q (the feed is private, a phone may reuse it for five minutes)", cc)
	}
	unfolded := strings.ReplaceAll(body, "\r\n ", "")
	for _, want := range []string{
		"BEGIN:VCALENDAR", "X-WR-CALNAME:Inkroom: zajęcia", "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
		"UID:lesson-" + itoa(kept) + "@inkroom", "SUMMARY:Matma (s-user)",
		"DTSTART:" + at(2, 15).Format("20060102T150405Z"), "URL:https://inkroom.example/calendar",
	} {
		if !strings.Contains(unfolded, want+"\r\n") {
			t.Errorf("feed has no %q:\n%s", want, unfolded)
		}
	}
	if strings.Contains(body, "lesson-"+itoa(cancelled)+"@") {
		t.Error("a cancelled lesson stays in the feed")
	}

	// The /api/me answer carries the path, so the account window shows it again.
	if got := decode(t, call(t, srv, "GET", "/api/me", "", &teacher))["calendarFeed"]; got != path {
		t.Errorf("/api/me calendarFeed = %v, want %q", got, path)
	}
}

func TestANewFeedLinkRetiresTheOldOneAndOffRetiresBoth(t *testing.T) {
	srv, _, _ := testApp(t)
	teacher := registerTeacher(t, srv, "t@example.com")
	old := feedPath(t, srv, teacher)
	fresh := feedPath(t, srv, teacher)
	if old == fresh {
		t.Fatal("a new link is the same as the old one")
	}
	if code, _, _ := fetchFeed(t, srv, old); code != http.StatusNotFound {
		t.Errorf("old link = %d, want 404", code)
	}
	if code, _, _ := fetchFeed(t, srv, fresh); code != http.StatusOK {
		t.Errorf("new link = %d", code)
	}
	if got := status(call(t, srv, "DELETE", "/api/account/calendar-feed", "", &teacher)); got != http.StatusNoContent {
		t.Fatalf("turn off = %d", got)
	}
	if code, _, _ := fetchFeed(t, srv, fresh); code != http.StatusNotFound {
		t.Errorf("link after turning off = %d, want 404", code)
	}
	if got := decode(t, call(t, srv, "GET", "/api/me", "", &teacher))["calendarFeed"]; got != "" {
		t.Errorf("/api/me calendarFeed after off = %v", got)
	}
}

func TestTheFeedIsForTeachersOnly(t *testing.T) {
	srv, _, _ := testApp(t)
	student := register(t, srv, "s@example.com")
	if got := status(call(t, srv, "POST", "/api/account/calendar-feed", "", &student)); got != http.StatusForbidden {
		t.Errorf("student turns the feed on = %d, want 403", got)
	}
	if got := status(call(t, srv, "POST", "/api/account/calendar-feed", "", nil)); got != http.StatusUnauthorized {
		t.Errorf("guest turns the feed on = %d, want 401", got)
	}
	// A teacher who loses the role loses the feed too (R-135).
	teacher := registerTeacher(t, srv, "t@example.com")
	path := feedPath(t, srv, teacher)
	makeTeacher(t, srv, &teacher, false)
	if code, _, _ := fetchFeed(t, srv, path); code != http.StatusNotFound {
		t.Errorf("feed of a former teacher = %d, want 404", code)
	}
}

func TestUnknownFeedLinksAreNotFound(t *testing.T) {
	srv, _, _ := testApp(t)
	for _, p := range []string{"/cal/nope.ics", "/cal/.ics", "/cal/" + strings.Repeat("a", 64)} {
		if code, _, _ := fetchFeed(t, srv, p); code != http.StatusNotFound {
			t.Errorf("%s = %d, want 404", p, code)
		}
	}
}

func TestTheFeedAnswersTooManyRequestsPastTheHourlyLimitPerAddress(t *testing.T) {
	srv, _, _ := testApp(t)
	teacher := registerTeacher(t, srv, "t@example.com")
	path := feedPath(t, srv, teacher)
	for i := 0; i < feedFetchesPerHour; i++ {
		if code, _, _ := fetchFeed(t, srv, path); code != http.StatusOK {
			t.Fatalf("fetch %d = %d, want 200", i+1, code)
		}
	}
	if code, _, _ := fetchFeed(t, srv, path); code != http.StatusTooManyRequests {
		t.Errorf("fetch past the limit = %d, want 429", code)
	}
}

func TestFeedEventsSpanThePastMonthAndTheComingYear(t *testing.T) {
	now := time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)
	from, to := feedRange(now)
	if !from.Equal(now.AddDate(0, 0, -30)) || !to.Equal(now.AddDate(1, 0, 0)) {
		t.Errorf("range = %v .. %v", from, to)
	}
}
