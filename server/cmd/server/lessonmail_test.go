package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/maciekgangus/inkroom/server/internal/mail"
)

// fakeMailer collects the sent notifications (they go out in the background).
type fakeMailer struct{ ch chan mail.Message }

func (f *fakeMailer) Send(m mail.Message) error {
	f.ch <- m
	return nil
}

// recv waits for the next notification; none fails the test after a moment.
func (f *fakeMailer) recv(t *testing.T) mail.Message {
	t.Helper()
	select {
	case m := <-f.ch:
		return m
	case <-time.After(2 * time.Second):
		t.Fatal("no notification e-mail")
		return mail.Message{}
	}
}

func (f *fakeMailer) none(t *testing.T) {
	t.Helper()
	select {
	case m := <-f.ch:
		t.Fatalf("unexpected notification %+v", m)
	case <-time.After(150 * time.Millisecond):
	}
}

// mailApp is a test app whose notifications land in the returned fake, with a teacher and a
// student ("s-user").
func mailApp(t *testing.T) (*httptest.Server, *app, *fakeMailer, user, user) {
	t.Helper()
	srv, a, _ := testApp(t)
	fm := &fakeMailer{ch: make(chan mail.Message, 32)}
	a.configureMailer(fm, "https://inkroom.example")
	teacher := registerTeacher(t, srv, "t@example.com")
	student := register(t, srv, "s@example.com")
	return srv, a, fm, teacher, student
}

func TestCreatingALessonMailsTheStudentWithLinks(t *testing.T) {
	srv, _, fm, teacher, _ := mailApp(t)
	start := at(3, 15)
	id := lessonFor(t, srv, teacher, "s", start)
	m := fm.recv(t)
	if m.Kind != mail.Created || m.To.Email != "s@example.com" || m.To.Name != "s-user" || m.From != "t-user" {
		t.Errorf("mail = %+v", m)
	}
	if m.Title != "Matma" || !m.Start.Equal(start) || !m.End.Equal(start.Add(time.Hour)) || m.LessonID != id {
		t.Errorf("lesson fields = %+v", m)
	}
	if m.Link != "https://inkroom.example/" || m.SettingsURL != "https://inkroom.example/?konto" {
		t.Errorf("links = %q, %q", m.Link, m.SettingsURL)
	}
	fm.none(t)

	// With a board, the e-mails link to it.
	path := "/api/lessons/" + itoa(id)
	resp := call(t, srv, "POST", path+"/board", "", &teacher)
	board := decode(t, resp)["boardId"].(string)
	moved := at(4, 10)
	call(t, srv, "PATCH", path, `{`+when(moved, moved.Add(time.Hour))+`}`, &teacher)
	if m := fm.recv(t); m.Link != "https://inkroom.example/b/"+board {
		t.Errorf("board link = %q", m.Link)
	}
}

func TestOnlyATimeChangeACancelAndARestoreMailTheStudent(t *testing.T) {
	srv, _, fm, teacher, _ := mailApp(t)
	id := lessonFor(t, srv, teacher, "s", at(3, 15))
	fm.recv(t) // created
	path := "/api/lessons/" + itoa(id)
	patch := func(body string) {
		t.Helper()
		if got := status(call(t, srv, "PATCH", path, body, &teacher)); got != http.StatusOK {
			t.Fatalf("patch %s = %d", body, got)
		}
	}
	// A note, homework, a title, or marking the lesson done: nothing to tell.
	patch(`{"note":"Ułamki","homework":"str. 12","title":"Algebra"}`)
	patch(`{"status":"done"}`)
	patch(`{"status":"scheduled"}`)
	fm.none(t)
	moved := at(4, 10)
	patch(`{` + when(moved, moved.Add(time.Hour)) + `}`)
	if m := fm.recv(t); m.Kind != mail.Moved || !m.Start.Equal(moved) || m.Title != "Algebra" {
		t.Errorf("moved = %+v", m)
	}
	patch(`{"status":"cancelled"}`)
	if m := fm.recv(t); m.Kind != mail.Cancelled {
		t.Errorf("cancelled = %+v", m)
	}
	// Bringing a cancelled lesson back tells the student about it as about a new one.
	patch(`{"status":"scheduled"}`)
	if m := fm.recv(t); m.Kind != mail.Created {
		t.Errorf("restored = %+v", m)
	}
	fm.none(t)
}

func TestDeletingMailsOnlyForAComingScheduledLesson(t *testing.T) {
	srv, _, fm, teacher, _ := mailApp(t)
	coming := lessonFor(t, srv, teacher, "s", at(3, 15))
	fm.recv(t)
	if got := status(call(t, srv, "DELETE", "/api/lessons/"+itoa(coming), "", &teacher)); got != http.StatusNoContent {
		t.Fatalf("delete = %d", got)
	}
	if m := fm.recv(t); m.Kind != mail.Cancelled {
		t.Errorf("deleted = %+v", m)
	}
	// Deleting an already cancelled lesson: the student knows.
	cancelled := lessonFor(t, srv, teacher, "s", at(5, 15))
	fm.recv(t)
	call(t, srv, "PATCH", "/api/lessons/"+itoa(cancelled), `{"status":"cancelled"}`, &teacher)
	fm.recv(t)
	call(t, srv, "DELETE", "/api/lessons/"+itoa(cancelled), "", &teacher)
	// Deleting a lesson that is over: nothing to cancel.
	past := lessonFor(t, srv, teacher, "s", at(-2, 15))
	fm.recv(t) // created (it was entered after the fact)
	call(t, srv, "DELETE", "/api/lessons/"+itoa(past), "", &teacher)
	fm.none(t)
}

func TestASeriesIsOneMailWhenMadeAndOneWhenDeleted(t *testing.T) {
	srv, _, fm, teacher, _ := mailApp(t)
	start := at(2, 0).Format("2006-01-02")
	resp := call(t, srv, "POST", "/api/series", `{"title":"Fizyka","student":"s-user","start":"`+start+
		`","intervalWeeks":1,"slots":[{"day":2,"time":"17:00","minutes":60}],"count":6,"zone":"Europe/Warsaw"}`, &teacher)
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("series = %d", resp.StatusCode)
	}
	series := itoa(int64(decode(t, resp)["id"].(float64)))
	m := fm.recv(t)
	if m.Kind != mail.SeriesCreated || m.Count != 6 || m.Title != "Fizyka" || m.Start.IsZero() || m.LessonID == 0 {
		t.Errorf("series mail = %+v", m)
	}
	fm.none(t)
	if got := status(call(t, srv, "DELETE", "/api/series/"+series, "", &teacher)); got != http.StatusOK {
		t.Fatalf("delete series = %d", got)
	}
	if m := fm.recv(t); m.Kind != mail.SeriesCancelled || m.Count != 6 || m.Title != "Fizyka" {
		t.Errorf("series cancel mail = %+v", m)
	}
	// Nothing left to delete: no e-mail.
	call(t, srv, "DELETE", "/api/series/"+series, "", &teacher)
	fm.none(t)
}

func TestAMoveRequestMailsTheOtherPersonAndAnAcceptMailsTheProposer(t *testing.T) {
	srv, _, fm, teacher, student := mailApp(t)
	makeTeacher(t, srv, &student, true) // the student answers in the calendar (R-135)
	id := lessonFor(t, srv, teacher, "s", at(3, 15))
	fm.recv(t)
	moved := at(4, 12)
	resp := call(t, srv, "POST", "/api/lessons/"+itoa(id)+"/requests", `{`+when(moved, moved.Add(time.Hour))+`,"note":"wyjazd"}`, &teacher)
	rid := itoa(int64(decode(t, resp)["id"].(float64)))
	m := fm.recv(t)
	if m.Kind != mail.Requested || m.To.Email != "s@example.com" || !m.Start.Equal(moved) || m.Note != "wyjazd" ||
		m.Link != "https://inkroom.example/calendar" {
		t.Errorf("request mail = %+v", m)
	}
	if got := status(call(t, srv, "POST", "/api/requests/"+rid+"/accept", `{}`, &student)); got != http.StatusNoContent {
		t.Fatalf("accept = %d", got)
	}
	if m := fm.recv(t); m.Kind != mail.Moved || m.To.Email != "t@example.com" || !m.Start.Equal(moved) {
		t.Errorf("accept mail = %+v", m)
	}
	// A rejected request: nothing more.
	resp = call(t, srv, "POST", "/api/lessons/"+itoa(id)+"/requests", `{`+when(at(5, 9), at(5, 10))+`}`, &teacher)
	rid = itoa(int64(decode(t, resp)["id"].(float64)))
	fm.recv(t) // the request itself
	call(t, srv, "POST", "/api/requests/"+rid+"/reject", `{}`, &student)
	fm.none(t)
}

func TestAnAccountCanTurnTheLessonMailsOff(t *testing.T) {
	srv, _, fm, teacher, student := mailApp(t)
	if on := decode(t, call(t, srv, "GET", "/api/me", "", &student))["lessonMails"]; on != true {
		t.Fatalf("lessonMails at first = %v", on)
	}
	if got := status(call(t, srv, "PUT", "/api/account/lesson-mails", `{"on":false}`, &student)); got != http.StatusNoContent {
		t.Fatalf("turn off = %d", got)
	}
	if on := decode(t, call(t, srv, "GET", "/api/me", "", &student))["lessonMails"]; on != false {
		t.Fatalf("lessonMails after = %v", on)
	}
	lessonFor(t, srv, teacher, "s", at(3, 15))
	fm.none(t)
	if got := status(call(t, srv, "PUT", "/api/account/lesson-mails", `{"on":false}`, nil)); got != http.StatusUnauthorized {
		t.Fatalf("logged out = %d", got)
	}
}

func TestOneTeachersMailsAreCappedPerHour(t *testing.T) {
	srv, a, fm, teacher, _ := mailApp(t)
	a.mailLimit = newRateLimiter(time.Now, 2, time.Hour, 100)
	for d := 3; d < 6; d++ {
		lessonFor(t, srv, teacher, "s", at(d, 15))
	}
	fm.recv(t)
	fm.recv(t)
	fm.none(t)
}

func TestARemindedLessonGetsOneReminderADayBeforeAndAgainAfterAMove(t *testing.T) {
	srv, a, fm, teacher, _ := mailApp(t)
	start := at(3, 15)
	id := lessonFor(t, srv, teacher, "s", start)
	fm.recv(t)
	a.sendReminders(start.Add(-30 * time.Hour)) // more than a day before: not yet
	fm.none(t)
	a.sendReminders(start.Add(-20 * time.Hour))
	if m := fm.recv(t); m.Kind != mail.Reminder || m.LessonID != id || m.To.Email != "s@example.com" {
		t.Errorf("reminder = %+v", m)
	}
	a.sendReminders(start.Add(-19 * time.Hour)) // once is enough
	fm.none(t)
	// Moved further: reminded again for the new time.
	moved := at(5, 15)
	call(t, srv, "PATCH", "/api/lessons/"+itoa(id), `{`+when(moved, moved.Add(time.Hour))+`}`, &teacher)
	fm.recv(t) // moved
	a.sendReminders(moved.Add(-20 * time.Hour))
	if m := fm.recv(t); m.Kind != mail.Reminder || !m.Start.Equal(moved) {
		t.Errorf("reminder after move = %+v", m)
	}
}

func TestALessonSetWithinADayGetsNoSeparateReminder(t *testing.T) {
	srv, a, fm, teacher, _ := mailApp(t)
	soon := time.Now().UTC().Add(3 * time.Hour).Truncate(time.Hour)
	lessonFor(t, srv, teacher, "s", soon)
	if m := fm.recv(t); !strings.HasPrefix(string(m.Kind), "created") {
		t.Fatalf("created = %+v", m)
	}
	a.sendReminders(time.Now())
	fm.none(t)
}

func TestAReminderCountsAgainstTheTeachersLimitAndIsRetriedWhenDropped(t *testing.T) {
	srv, a, fm, teacher, _ := mailApp(t)
	a.mailLimit = newRateLimiter(time.Now, 1, time.Hour, 100)
	start := at(3, 15)
	lessonFor(t, srv, teacher, "s", start)
	fm.recv(t) // created: the pair's only mail this hour
	a.sendReminders(start.Add(-20 * time.Hour))
	fm.none(t) // limited, so not sent ...
	a.mailLimit = newRateLimiter(time.Now, 5, time.Hour, 100)
	a.sendReminders(start.Add(-19 * time.Hour))
	if m := fm.recv(t); m.Kind != mail.Reminder { // ... and not marked as sent either
		t.Errorf("retried = %+v", m)
	}
}

func TestALessonIsNotMarkedRemindedWhenItsMailWasNotSent(t *testing.T) {
	srv, a, fm, teacher, _ := mailApp(t)
	a.mailLimit = newRateLimiter(time.Now, 0, time.Hour, 100)
	soon := time.Now().UTC().Add(3 * time.Hour).Truncate(time.Hour)
	lessonFor(t, srv, teacher, "s", soon)
	fm.none(t)
	a.mailLimit = newRateLimiter(time.Now, 5, time.Hour, 100)
	a.sendReminders(time.Now())
	if m := fm.recv(t); m.Kind != mail.Reminder {
		t.Errorf("mail = %+v", m)
	}
}

func TestOneStudentsMailsDoNotUseUpAnothersBudget(t *testing.T) {
	srv, a, fm, teacher, _ := mailApp(t)
	register(t, srv, "s2@example.com")
	a.mailLimit = newRateLimiter(time.Now, 1, time.Hour, 100)
	lessonFor(t, srv, teacher, "s", at(3, 15))
	lessonFor(t, srv, teacher, "s", at(4, 15)) // same student: over the pair's limit
	lessonFor(t, srv, teacher, "s2", at(5, 15))
	fm.recv(t)
	if m := fm.recv(t); m.To.Email != "s2@example.com" {
		t.Errorf("second mail = %+v", m)
	}
	fm.none(t)
}

func TestATeachersMailsToAllStudentsAreCappedPerHour(t *testing.T) {
	srv, a, fm, teacher, _ := mailApp(t)
	register(t, srv, "s2@example.com")
	a.mailSenderLimit = newRateLimiter(time.Now, 2, time.Hour, 100)
	lessonFor(t, srv, teacher, "s", at(3, 15))
	lessonFor(t, srv, teacher, "s2", at(4, 15))
	lessonFor(t, srv, teacher, "s", at(5, 15))
	fm.recv(t)
	fm.recv(t)
	fm.none(t)
}
