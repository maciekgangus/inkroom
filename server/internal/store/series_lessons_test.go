package store

import (
	"testing"
	"time"
)

func TestSeriesLessonsFromListsOnlyThatTeachersSeriesFromADay(t *testing.T) {
	s := open(t)
	a, b := user(t, s, "a@example.com"), user(t, s, "b@example.com")
	week := 7 * 24 * time.Hour
	spans := [][2]time.Time{{t0, t0.Add(time.Hour)}, {t0.Add(week), t0.Add(week + time.Hour)}, {t0.Add(2 * week), t0.Add(2*week + time.Hour)}}
	id, err := s.CreateSeries(a.ID, b.ID, "Cykl", "{}", spans, t0)
	if err != nil {
		t.Fatal(err)
	}
	other, err := s.CreateSeries(a.ID, b.ID, "Inny", "{}", [][2]time.Time{{t0.Add(week + 2*time.Hour), t0.Add(week + 3*time.Hour)}}, t0)
	if err != nil {
		t.Fatal(err)
	}
	got, err := s.SeriesLessonsFrom(a.ID, id, t0.Add(week), -1)
	if err != nil || len(got) != 2 || !got[0].Start.Equal(spans[1][0]) || got[0].SeriesID != id {
		t.Fatalf("from week 1: %v %v", got, err)
	}
	if got, _ := s.SeriesLessonsFrom(a.ID, id, t0, 1); len(got) != 1 || !got[0].Start.Equal(t0) {
		t.Fatalf("limit 1: %v", got)
	}
	if got, _ := s.SeriesLessonsFrom(b.ID, id, t0, -1); len(got) != 0 {
		t.Fatalf("somebody else's series: %v", got)
	}
	if got, _ := s.SeriesLessonsFrom(a.ID, other, t0, -1); len(got) != 1 {
		t.Fatalf("other series: %v", got)
	}
}
