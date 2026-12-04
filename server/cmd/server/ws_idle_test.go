package main

import (
	"testing"
	"time"

	"github.com/maciekgangus/inkroom/server/internal/metrics"
)

// A client that stops answering (a dead network, a frozen tab) must not hold its board's memory
// for ever: the server pings and drops the connection when no pong comes back.
func TestUnresponsiveClientIsDropped(t *testing.T) {
	oldEvery, oldWait := wsPingEvery, wsPongWait
	wsPingEvery, wsPongWait = 50*time.Millisecond, 100*time.Millisecond
	defer func() { wsPingEvery, wsPongWait = oldEvery, oldWait }()

	srv, _, _ := testApp(t)
	id := newBoard(t, srv)
	before := metrics.WSConnections.Value()
	dial(t, srv, id) // never reads, so it never answers a ping

	wait := func(done func() bool) {
		for deadline := time.Now().Add(3 * time.Second); !done() && time.Now().Before(deadline); {
			time.Sleep(10 * time.Millisecond)
		}
	}
	wait(func() bool { return metrics.WSConnections.Value() > before }) // the handler has counted it
	wait(func() bool { return metrics.WSConnections.Value() <= before })
	if metrics.WSConnections.Value() > before {
		t.Fatal("the connection of a client that never answers pings is still open")
	}
}

func TestMainServerHasHeaderAndIdleTimeouts(t *testing.T) {
	s := newHTTPServer(":0", nil)
	if s.ReadHeaderTimeout == 0 || s.IdleTimeout == 0 {
		t.Fatalf("ReadHeaderTimeout=%v IdleTimeout=%v, want both set", s.ReadHeaderTimeout, s.IdleTimeout)
	}
}
