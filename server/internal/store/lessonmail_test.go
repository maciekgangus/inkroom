package store

import (
	"errors"
	"strings"
	"testing"
	"time"
)

func TestLessonMailsAreOnUntilTheAccountTurnsThemOff(t *testing.T) {
	s := open(t)
	a := user(t, s, "a@example.com")
	if got, _ := s.UserByID(a.ID); got.NoLessonMails {
		t.Fatal("a new account starts with the lesson e-mails off")
	}
	if err := s.SetLessonMails(a.ID, false); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.UserByID(a.ID); !got.NoLessonMails {
		t.Fatal("turning the e-mails off did not stick")
	}
	if err := s.SetLessonMails(a.ID, true); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.UserByID(a.ID); got.NoLessonMails {
		t.Fatal("turning the e-mails on did not stick")
	}
	if err := s.SetLessonMails(9999, true); !errors.Is(err, ErrNotFound) {
		t.Fatalf("a missing account = %v", err)
	}
}

func TestDueRemindersAreScheduledLessonsWithinTheWindowNotRemindedForTheirStart(t *testing.T) {
	s := open(t)
	a, b := user(t, s, "a@example.com"), user(t, s, "b@example.com")
	now := t0
	soon, _ := s.CreateLesson(lesson(a, b, now.Add(20*time.Hour)), now)
	_, _ = s.CreateLesson(lesson(a, b, now.Add(30*time.Hour)), now) // outside the 24 h window
	_, _ = s.CreateLesson(lesson(a, b, now.Add(-2*time.Hour)), now) // already over
	gone, _ := s.CreateLesson(lesson(a, b, now.Add(10*time.Hour)), now)
	cancelled := LessonCancelled
	if _, err := s.UpdateLesson(gone.ID, LessonPatch{Status: &cancelled}); err != nil {
		t.Fatal(err)
	}
	due, err := s.DueReminders(now, 24*time.Hour)
	if err != nil || len(due) != 1 || due[0].ID != soon.ID || due[0].StudentName == "" {
		t.Fatalf("due = %+v, %v", due, err)
	}
	if err := s.MarkReminded(soon.ID, soon.Start); err != nil {
		t.Fatal(err)
	}
	if due, _ := s.DueReminders(now, 24*time.Hour); len(due) != 0 {
		t.Fatalf("a reminded lesson is due again: %+v", due)
	}
	// Moving the lesson arms the reminder again: it was sent for the old start.
	moved := now.Add(22 * time.Hour)
	end := moved.Add(time.Hour)
	if _, err := s.UpdateLesson(soon.ID, LessonPatch{Start: &moved, End: &end}); err != nil {
		t.Fatal(err)
	}
	if due, _ := s.DueReminders(now, 24*time.Hour); len(due) != 1 {
		t.Fatalf("a moved lesson is not due: %+v", due)
	}
}

func TestDueRemindersScansOnlyScheduledLessonsByStart(t *testing.T) {
	s := open(t)
	rows, err := s.db.Query("EXPLAIN QUERY PLAN "+dueRemindersQuery, t0.Unix(), t0.Add(time.Hour).Unix())
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var plan []string
	for rows.Next() {
		var id, parent, unused int
		var detail string
		if err := rows.Scan(&id, &parent, &unused, &detail); err != nil {
			t.Fatal(err)
		}
		plan = append(plan, detail)
	}
	if !strings.Contains(strings.Join(plan, "\n"), "lessons_start") {
		t.Fatalf("the reminder query does not use lessons_start: %q", plan)
	}
}
