// Package ical writes iCalendar (RFC 5545) files: the calendar attached to lesson e-mails
// (R-137) and the subscribed calendar feed (R-138).
package ical

import (
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

// Event is one VEVENT; empty optional fields are left out.
type Event struct {
	UID         string
	Start, End  time.Time
	Summary     string
	Description string
	URL         string
	Status      string // CONFIRMED, CANCELLED
	Sequence    int64
}

const stamp = "20060102T150405Z"

// Calendar is a VCALENDAR with the extra calendar properties (whole lines, e.g. "METHOD:PUBLISH")
// and the events, with CRLF line ends and lines folded at 75 octets.
func Calendar(props []string, events []Event, now time.Time) string {
	lines := append([]string{"BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Inkroom//Zajecia//PL"}, props...)
	for _, e := range events {
		lines = append(lines, "BEGIN:VEVENT",
			"UID:"+e.UID,
			"DTSTAMP:"+now.UTC().Format(stamp),
			"SEQUENCE:"+strconv.FormatInt(e.Sequence, 10),
			"DTSTART:"+e.Start.UTC().Format(stamp),
			"DTEND:"+e.End.UTC().Format(stamp),
			"SUMMARY:"+Text(e.Summary))
		if e.Status != "" {
			lines = append(lines, "STATUS:"+e.Status)
		}
		if e.Description != "" {
			lines = append(lines, "DESCRIPTION:"+Text(e.Description))
		}
		if e.URL != "" {
			lines = append(lines, "URL:"+e.URL)
		}
		lines = append(lines, "END:VEVENT")
	}
	lines = append(lines, "END:VCALENDAR")
	var b strings.Builder
	for _, l := range lines {
		b.WriteString(fold(l))
		b.WriteString("\r\n")
	}
	return b.String()
}

// Text escapes a TEXT value: backslash, semicolon, comma and line breaks.
func Text(s string) string {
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
