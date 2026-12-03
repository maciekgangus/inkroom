package main

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/maciekgangus/inkroom/server/internal/auth"
	"github.com/maciekgangus/inkroom/server/internal/ical"
	"github.com/maciekgangus/inkroom/server/internal/mail"
	"github.com/maciekgangus/inkroom/server/internal/store"
)

// The subscribed calendar (R-138, ADR 0044): a secret link a phone's calendar fetches on its own
// (webcal://), with the teacher's lessons. No cookie travels with it, so the token is the key.

// feedRange is the time the feed covers: the past month and the coming year.
func feedRange(now time.Time) (from, to time.Time) {
	return now.AddDate(0, 0, -30), now.AddDate(1, 0, 0)
}

// newFeedToken is 256 random bits, hex: the feed link's secret.
func newFeedToken() string {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b)
}

// postCalendarFeed turns the feed on with a new link (the old link stops working) and answers
// {"calendarFeed": "/cal/<token>.ics"}.
func (a *app) postCalendarFeed(w http.ResponseWriter, r *http.Request) {
	u, ok := a.calendarUser(w, r)
	if !ok {
		return
	}
	u.CalendarFeed = newFeedToken()
	if err := a.st.SetCalendarFeed(u.ID, u.CalendarFeed); err != nil {
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"calendarFeed": auth.FeedPath(u)})
}

// deleteCalendarFeed turns the feed off.
func (a *app) deleteCalendarFeed(w http.ResponseWriter, r *http.Request) {
	u, ok := a.calendarUser(w, r)
	if !ok {
		return
	}
	if err := a.st.SetCalendarFeed(u.ID, ""); err != nil {
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// feedFetchesPerHour caps how often one address may fetch the feed; a phone fetches it hourly.
const feedFetchesPerHour = 60

// getCalendarFeed serves /cal/<token>.ics: the teacher's lessons, without cancelled ones (a
// subscribed calendar drops an event that is no longer in the file).
func (a *app) getCalendarFeed(w http.ResponseWriter, r *http.Request) {
	if !a.feedLimit.allow(a.auth.ClientIP(r)) {
		writeError(w, http.StatusTooManyRequests, "Za dużo pobrań kalendarza, spróbuj za godzinę")
		return
	}
	token, ok := strings.CutSuffix(r.PathValue("file"), ".ics")
	if !ok {
		http.NotFound(w, r)
		return
	}
	u, err := a.st.UserByCalendarFeed(token)
	if err != nil || !u.Teacher {
		if err != nil && !errors.Is(err, store.ErrNotFound) {
			slog.Warn("calendar feed lookup failed", "err", err)
		}
		http.NotFound(w, r)
		return
	}
	now := time.Now()
	from, to := feedRange(now)
	lessons, err := a.st.LessonsOf(u.ID, from, to)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return
	}
	link := a.siteLink("/calendar")
	events := make([]ical.Event, 0, len(lessons))
	for _, l := range lessons {
		if l.Status == store.LessonCancelled {
			continue
		}
		other := l.StudentName
		if l.TeacherID != u.ID {
			other = l.TeacherName
		}
		events = append(events, ical.Event{
			UID: mail.LessonUID(l.ID), Start: l.Start, End: l.End, Summary: l.Title + " (" + other + ")",
			URL: link, Status: "CONFIRMED",
		})
	}
	body := ical.Calendar([]string{
		"METHOD:PUBLISH", "X-WR-CALNAME:Inkroom: zajęcia", "X-WR-TIMEZONE:Europe/Warsaw",
		"REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H",
	}, events, now)
	w.Header().Set("Content-Type", "text/calendar; charset=utf-8")
	w.Header().Set("Content-Disposition", `inline; filename="inkroom.ics"`)
	w.Header().Set("Cache-Control", "private, max-age=300")
	_, _ = w.Write([]byte(body))
}
