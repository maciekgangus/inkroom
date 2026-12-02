package ical

import (
	"strings"
	"testing"
	"time"
)

func TestCalendarWritesEventsWithCRLFAndEscapes(t *testing.T) {
	start := time.Date(2026, 12, 7, 15, 0, 0, 0, time.UTC)
	now := time.Date(2026, 12, 2, 10, 0, 0, 0, time.UTC)
	got := Calendar([]string{"X-WR-CALNAME:Zajęcia"}, []Event{{
		UID: "lesson-7@inkroom", Start: start, End: start.Add(time.Hour), Summary: "Matma, geometria; zad. 1\\2",
		Description: "a\nb", URL: "https://inkroom.example/b/x", Status: "CONFIRMED", Sequence: 3,
	}}, now)
	want := "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Inkroom//Zajecia//PL\r\nX-WR-CALNAME:Zajęcia\r\n" +
		"BEGIN:VEVENT\r\nUID:lesson-7@inkroom\r\nDTSTAMP:20261202T100000Z\r\nSEQUENCE:3\r\n" +
		"DTSTART:20261207T150000Z\r\nDTEND:20261207T160000Z\r\nSUMMARY:Matma\\, geometria\\; zad. 1\\\\2\r\n" +
		"STATUS:CONFIRMED\r\nDESCRIPTION:a\\nb\r\nURL:https://inkroom.example/b/x\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
	if got != want {
		t.Errorf("calendar =\n%q\nwant\n%q", got, want)
	}
}

func TestCalendarWithoutEventsIsStillACalendar(t *testing.T) {
	got := Calendar(nil, nil, time.Now())
	if got != "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Inkroom//Zajecia//PL\r\nEND:VCALENDAR\r\n" {
		t.Errorf("empty calendar = %q", got)
	}
}

func TestLongLinesFoldWithoutSplittingCharacters(t *testing.T) {
	got := Calendar(nil, []Event{{UID: "u", Summary: strings.Repeat("ż", 60)}}, time.Now())
	for _, line := range strings.Split(strings.TrimSuffix(got, "\r\n"), "\r\n") {
		if len(line) > 75 {
			t.Errorf("line of %d octets: %q", len(line), line)
		}
		if !strings.HasPrefix(line, " ") && strings.Contains(line, "�") {
			t.Errorf("broken character in %q", line)
		}
	}
	unfolded := strings.ReplaceAll(got, "\r\n ", "")
	if !strings.Contains(unfolded, "SUMMARY:"+strings.Repeat("ż", 60)+"\r\n") {
		t.Errorf("unfolded summary lost: %q", unfolded)
	}
}
