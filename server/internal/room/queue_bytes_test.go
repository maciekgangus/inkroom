package room

import "testing"

// The queue is bounded in bytes as well as in messages: 256 messages of 256 KiB each would hold
// 64 MiB for one slow client.
func TestQueueRefusesMoreThanTheByteLimit(t *testing.T) {
	c := NewClient(256)
	msg := make([]byte, 256<<10)
	n := 0
	for c.trySend(msg) {
		n++
		if n > 256 {
			break
		}
	}
	if n*len(msg) > maxQueuedBytes {
		t.Fatalf("queued %d bytes, limit %d", n*len(msg), maxQueuedBytes)
	}
	if n == 0 || n >= 256 {
		t.Fatalf("queued %d messages, want the byte limit to stop it early", n)
	}
}

func TestQueueFreesBytesWhenFramesAreRead(t *testing.T) {
	c := NewClient(256)
	msg := make([]byte, 256<<10)
	for c.trySend(msg) {
	}
	read := 0
	for range c.Frames() {
		read++
		break
	}
	if read != 1 || !c.trySend(msg) {
		t.Fatal("after the writer takes a frame there must be room for another")
	}
}
