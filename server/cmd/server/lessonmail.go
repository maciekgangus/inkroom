package main

import (
	"context"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/maciekgangus/inkroom/server/internal/logx"
	"github.com/maciekgangus/inkroom/server/internal/mail"
	"github.com/maciekgangus/inkroom/server/internal/store"
)

const (
	// lessonMailsPerHour caps the e-mails one person's calendar actions (and the reminders of
	// their lessons) send one recipient, so a loop of creating and deleting lessons cannot spam
	// an address from our domain (R-137).
	lessonMailsPerHour = 30
	// lessonMailsPerSenderHour caps them over all the sender's recipients: enough for a busy
	// teacher with many students, small enough that one account cannot flood.
	lessonMailsPerSenderHour = 200
	// reminderAhead is how long before a lesson its reminder goes out.
	reminderAhead = 24 * time.Hour
	// reminderEvery is how often the reminder loop looks for lessons.
	reminderEvery = 5 * time.Minute
)

// configureMailer sets the lesson notification e-mails (R-137) and the site address their
// links start with ("" leaves the links out).
func (a *app) configureMailer(m mail.Mailer, publicURL string) {
	a.mailer = m
	a.publicURL = strings.TrimRight(publicURL, "/")
}

// siteLink is an address on the site, or "" when PUBLIC_URL is not set.
func (a *app) siteLink(path string) string {
	if a.publicURL == "" {
		return ""
	}
	return a.publicURL + path
}

// lessonMail is the notification of kind about lesson l, from the person called `from`.
func (a *app) lessonMail(kind mail.Kind, l store.Lesson, from string) mail.Message {
	link := a.siteLink("/")
	if l.BoardID != "" {
		link = a.siteLink("/b/" + l.BoardID)
	}
	return mail.Message{Kind: kind, From: from, LessonID: l.ID, Title: l.Title, Start: l.Start, End: l.End, Link: link}
}

// notify e-mails the account toID in the background: never to an account that turned the
// e-mails off, and within two hourly limits per sender (senderID 0: not limited): one for the
// sender and this recipient, one for all the sender's recipients (the reminder loop counts a
// reminder against the lesson's teacher). A failure is only logged; it never changes the API
// answer. onSent (may be nil) runs once nothing more is to be sent for this mail: after it was
// sent, or when the recipient wants none. It does not run when the limit or an error dropped
// the mail, so a reminder is tried again.
func (a *app) notify(senderID, toID int64, m mail.Message, onSent func()) {
	if _, off := a.mailer.(mail.Noop); off {
		return
	}
	done := func() {
		if onSent != nil {
			onSent()
		}
	}
	go func() {
		defer logx.Recover("lesson-mail")
		to, err := a.st.UserByID(toID)
		if err != nil {
			slog.Warn("lesson e-mail: the recipient is gone", "user", toID, "err", err)
			done()
			return
		}
		if to.NoLessonMails || to.Email == "" {
			done()
			return
		}
		if senderID != 0 && !a.mailAllowed(senderID, toID) {
			slog.Warn("lesson e-mail: the sender's hourly limit is reached", "sender", senderID, "kind", m.Kind)
			return
		}
		m.To = mail.Recipient{Email: to.Email, Name: to.Username}
		m.SettingsURL = a.siteLink("/?konto")
		if err := a.mailer.Send(m); err != nil {
			slog.Warn("lesson e-mail not sent", "kind", m.Kind, "lesson", m.LessonID, "err", err)
			return
		}
		done()
	}()
}

// mailAllowed spends one e-mail of the sender's budget for this recipient: lessonMailsPerHour
// per recipient, so one student's drag-moves do not silence the others, and
// lessonMailsPerSenderHour over all of them.
func (a *app) mailAllowed(senderID, toID int64) bool {
	sender := strconv.FormatInt(senderID, 10)
	return a.mailLimit.allow(sender+":"+strconv.FormatInt(toID, 10)) && a.mailSenderLimit.allow(sender)
}

// toldAbout is the onSent of a lesson mail: it marks a lesson that starts within the reminder
// window as reminded, because the e-mail about it (created, moved) already tells the time.
func (a *app) toldAbout(l store.Lesson, now time.Time) func() {
	return func() {
		if l.Start.After(now) && !l.Start.After(now.Add(reminderAhead)) {
			if err := a.st.MarkReminded(l.ID, l.Start); err != nil {
				slog.Warn("lesson e-mail: marking the reminder failed", "lesson", l.ID, "err", err)
			}
		}
	}
}

// sendReminders e-mails the student of every lesson that starts within a day and has no
// reminder for its current start yet. A lesson is marked only once its mail went out, so a
// dropped one is tried again on the next round.
func (a *app) sendReminders(now time.Time) {
	if _, off := a.mailer.(mail.Noop); off {
		return
	}
	due, err := a.st.DueReminders(now, reminderAhead)
	if err != nil {
		slog.Warn("lesson reminders: listing failed", "err", err)
		return
	}
	for _, l := range due {
		a.notify(l.TeacherID, l.StudentID, a.lessonMail(mail.Reminder, l, l.TeacherName), func() {
			if err := a.st.MarkReminded(l.ID, l.Start); err != nil {
				slog.Warn("lesson reminders: marking failed", "lesson", l.ID, "err", err)
			}
		})
	}
}

// runReminders sends the reminders every few minutes until ctx ends.
func (a *app) runReminders(ctx context.Context) {
	t := time.NewTicker(reminderEvery)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-t.C:
			a.sendReminders(now)
		}
	}
}

// putLessonMails turns the account's lesson e-mails on or off ({"on": bool}, R-137).
func (a *app) putLessonMails(w http.ResponseWriter, r *http.Request) {
	u, ok := a.accountUser(w, r)
	if !ok {
		return
	}
	var body struct {
		On bool `json:"on"`
	}
	if !readBody(w, r, &body) {
		return
	}
	if err := a.st.SetLessonMails(u.ID, body.On); err != nil {
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
