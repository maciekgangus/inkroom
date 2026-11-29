package room

import (
	"encoding/json"
	"sort"
	"strconv"
)

// A chunk of a snapshot holds at most maxChunkStrokes elements and maxChunkBytes of JSON, so a
// tablet parses and packs a big board piece by piece (R-120, ADR 0033). An element bigger than
// maxChunkBytes goes alone.
const (
	maxChunkStrokes = 500
	maxChunkBytes   = 512 << 10
)

// snapshot is the board as a newcomer gets it. It is taken under the room's lock without encoding
// or copying any element (stored bytes never change, a change replaces them) and encoded by the
// connection's writer.
type snapshot struct {
	background string
	strokes    []json.RawMessage // in the order they were added
}

func (r *Room) snapshotLocked() *snapshot {
	entries := make([]entry, 0, len(r.strokes))
	for _, e := range r.strokes {
		entries = append(entries, e)
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].seq < entries[j].seq })
	strokes := make([]json.RawMessage, len(entries))
	for i, e := range entries {
		strokes[i] = e.raw
	}
	return &snapshot{background: r.background, strokes: strokes}
}

// whole is the snapshot as the single message older clients expect, with the keys in the order
// json.Marshal of a map gave them ("t" last).
func (s *snapshot) whole() []byte {
	bg, _ := json.Marshal(s.background)
	n := 64 + len(bg) + len(s.strokes)
	for _, raw := range s.strokes {
		n += len(raw)
	}
	b := make([]byte, 0, n)
	b = append(b, `{"background":`...)
	b = append(b, bg...)
	b = append(b, `,"strokes":[`...)
	for i, raw := range s.strokes {
		if i > 0 {
			b = append(b, ',')
		}
		b = append(b, raw...)
	}
	return append(b, `],"t":"snapshot"}`...)
}

// chunks yields the snapshot as snapshot_start, its chunks and snapshot_end, reusing one buffer
// for the chunks. It reports false once yield asks to stop.
func (s *snapshot) chunks(yield func([]byte) bool) bool {
	bg, _ := json.Marshal(s.background)
	start := append([]byte(`{"t":"snapshot_start","background":`), bg...)
	start = append(start, `,"total":`...)
	start = strconv.AppendInt(start, int64(len(s.strokes)), 10)
	if !yield(append(start, '}')) {
		return false
	}
	const head = `{"t":"snapshot_chunk","strokes":[`
	var buf []byte
	n := 0
	for _, raw := range s.strokes {
		if n > 0 && (n == maxChunkStrokes || len(buf)+1+len(raw)+2 > maxChunkBytes) {
			if !yield(append(buf, "]}"...)) {
				return false
			}
			n = 0
		}
		if buf == nil {
			buf = make([]byte, 0, maxChunkBytes)
		}
		if n == 0 {
			buf = append(buf[:0], head...)
		} else {
			buf = append(buf, ',')
		}
		buf = append(buf, raw...)
		n++
	}
	if n > 0 && !yield(append(buf, "]}"...)) {
		return false
	}
	return yield([]byte(`{"t":"snapshot_end"}`))
}
