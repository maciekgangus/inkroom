package room

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

// frames takes the next queued item of c and returns the frames the writer sends for it, decoded.
func frames(t *testing.T, c *Client) []map[string]any {
	t.Helper()
	var out []map[string]any
	select {
	case it, ok := <-c.send:
		if !ok {
			t.Fatal("client channel closed")
		}
		c.emit(it, func(b []byte) bool {
			var m map[string]any
			if err := json.Unmarshal(b, &m); err != nil {
				t.Fatalf("bad json %.80q: %v", b, err)
			}
			out = append(out, m)
			return true
		})
	default:
		t.Fatal("expected a message, got none")
	}
	return out
}

func chunked(r *Room) *Client {
	c := NewClient(16)
	c.Chunks = true
	r.Join(c)
	return c
}

func TestChunkedSnapshotOfAnEmptyBoardIsStartAndEnd(t *testing.T) {
	r := New()
	fs := frames(t, chunked(r))
	if len(fs) != 2 {
		t.Fatalf("got %d frames %v, want start and end", len(fs), fs)
	}
	if fs[0]["t"] != "snapshot_start" || fs[0]["total"] != 0.0 || fs[0]["background"] != r.background {
		t.Fatalf("start = %v", fs[0])
	}
	if fs[1]["t"] != "snapshot_end" {
		t.Fatalf("end = %v", fs[1])
	}
}

// board returns a persisted room with n elements, each padded to about size bytes of JSON.
func board(n, size int) *Room {
	saved := make([][]byte, n)
	for i := range saved {
		s := fmt.Sprintf(`{"id":"s%06d","pad":""}`, i)
		pad := max(size-len(s), 0)
		saved[i] = []byte(fmt.Sprintf(`{"id":"s%06d","pad":"%s"}`, i, strings.Repeat("x", pad)))
	}
	return newPersisted(saved, "grid", 0)
}

// rawFrames is like frames but keeps the bytes, so their size can be checked.
func rawFrames(t *testing.T, c *Client) [][]byte {
	t.Helper()
	var out [][]byte
	select {
	case it := <-c.send:
		c.emit(it, func(b []byte) bool {
			out = append(out, append([]byte(nil), b...))
			return true
		})
	default:
		t.Fatal("expected a message, got none")
	}
	return out
}

// chunkSizes checks the frames are one snapshot and returns how many elements each chunk holds,
// failing unless every element came once and in order.
func chunkSizes(t *testing.T, fs []map[string]any, total int) []int {
	t.Helper()
	if fs[0]["t"] != "snapshot_start" || fs[0]["total"] != float64(total) {
		t.Fatalf("start = %v", fs[0])
	}
	if last := fs[len(fs)-1]; last["t"] != "snapshot_end" {
		t.Fatalf("last = %v", last)
	}
	var sizes []int
	next := 0
	for _, f := range fs[1 : len(fs)-1] {
		if f["t"] != "snapshot_chunk" {
			t.Fatalf("got %v inside the snapshot", f["t"])
		}
		ids := strokeIDs(t, f)
		for _, id := range ids {
			if want := fmt.Sprintf("s%06d", next); id != want {
				t.Fatalf("element %s where %s was due", id, want)
			}
			next++
		}
		sizes = append(sizes, len(ids))
	}
	if next != total {
		t.Fatalf("chunks hold %d elements, want %d", next, total)
	}
	return sizes
}

func TestChunksHoldAtMost500Elements(t *testing.T) {
	sizes := chunkSizes(t, frames(t, chunked(board(1201, 40))), 1201)
	if fmt.Sprint(sizes) != "[500 500 201]" {
		t.Fatalf("chunk sizes %v, want [500 500 201]", sizes)
	}
}

func TestChunksHoldAtMost512KiB(t *testing.T) {
	r := board(10, 200<<10) // two fit in 512 KiB, three do not
	c := chunked(r)
	raw := rawFrames(t, c)
	for _, b := range raw {
		if len(b) > 512<<10 {
			t.Fatalf("a frame of %d bytes is over 512 KiB", len(b))
		}
	}
	fs := make([]map[string]any, len(raw))
	for i, b := range raw {
		if err := json.Unmarshal(b, &fs[i]); err != nil {
			t.Fatal(err)
		}
	}
	if sizes := chunkSizes(t, fs, 10); fmt.Sprint(sizes) != "[2 2 2 2 2]" {
		t.Fatalf("chunk sizes %v, want [2 2 2 2 2]", sizes)
	}
}

func TestAnElementOver512KiBGoesAlone(t *testing.T) {
	saved := [][]byte{
		[]byte(`{"id":"s000000"}`),
		[]byte(`{"id":"s000001","pad":"` + strings.Repeat("x", 600<<10) + `"}`),
		[]byte(`{"id":"s000002"}`),
	}
	r := newPersisted(saved, "grid", 0)
	if sizes := chunkSizes(t, frames(t, chunked(r)), 3); fmt.Sprint(sizes) != "[1 1 1]" {
		t.Fatalf("chunk sizes %v, want [1 1 1]", sizes)
	}
}

// However many chunks a board makes, its snapshot takes one place in the client's queue, so a
// newcomer is never dropped for the size of the board.
func TestABigBoardTakesOnePlaceInTheQueue(t *testing.T) {
	r := board(257*maxChunkStrokes+1, 20)
	c := NewClient(1)
	c.Chunks = true
	r.Join(c)
	if sizes := chunkSizes(t, frames(t, c), 257*maxChunkStrokes+1); len(sizes) != 258 {
		t.Fatalf("%d chunks, want 258", len(sizes))
	}
	if closed(c) {
		t.Fatal("the newcomer was dropped")
	}
}

// The whole snapshot comes before the list of people and before later changes.
func TestSnapshotComesBeforePeersAndLaterChanges(t *testing.T) {
	r := board(3, 20)
	c := NewClient(16)
	c.Chunks = true
	c.Identify("me", "Me")
	r.Join(c)
	if err := r.Handle(c, []byte(add1)); err != nil {
		t.Fatal(err)
	}
	chunkSizes(t, frames(t, c), 3)
	if m := recv(t, c); m["t"] != "peers" {
		t.Fatalf("after the snapshot got %v, want peers", m["t"])
	}
	if m := recv(t, c); m["t"] != "add" {
		t.Fatalf("then got %v, want add", m["t"])
	}
}

// Someone who may no longer draw gets the board back in chunks after a refused change.
func TestRefusedChangeResendsTheBoardInChunks(t *testing.T) {
	r := New()
	owner := person(r, "o", "owner", true)
	c := NewClient(32)
	c.Chunks = true
	c.Identify("g", "g")
	c.SetPerson("guest", false)
	r.Join(c)
	_ = r.Handle(owner, []byte(add1))
	perm(t, r, owner, "g", false)
	drain(c)
	if err := r.Handle(c, []byte(`{"t":"remove","id":"s1"}`)); err != nil {
		t.Fatal(err)
	}
	fs := frames(t, c)
	if len(fs) != 3 || fs[0]["t"] != "snapshot_start" || fs[0]["total"] != 1.0 || fs[2]["t"] != "snapshot_end" {
		t.Fatalf("got %v", fs)
	}
	if ids := strokeIDs(t, fs[1]); fmt.Sprint(ids) != "[s1]" {
		t.Fatalf("resent %v, want [s1]", ids)
	}
}

// A client that did not ask for chunks gets the old single message.
func TestWithoutChunksTheSnapshotIsOneMessage(t *testing.T) {
	r := board(1201, 40)
	m := recv(t, join(r))
	if m["t"] != "snapshot" || m["background"] != "grid" || len(strokeIDs(t, m)) != 1201 {
		t.Fatalf("got t=%v background=%v", m["t"], m["background"])
	}
}

// The single message keeps the bytes json.Marshal of a map gave: tools that look for "t" at the
// end of it keep working.
func TestTheSingleSnapshotKeepsItsOldShape(t *testing.T) {
	r := newPersisted([][]byte{[]byte(`{"id":"a"}`), []byte(`{"id":"b"}`)}, "grid", 0)
	c := join(r)
	select {
	case it := <-c.send:
		c.emit(it, func(b []byte) bool {
			if want := `{"background":"grid","strokes":[{"id":"a"},{"id":"b"}],"t":"snapshot"}`; string(b) != want {
				t.Fatalf("got %s, want %s", b, want)
			}
			return true
		})
	default:
		t.Fatal("no snapshot")
	}
}
