package room

import "testing"

func TestAPersonConnectedTwiceIsListedAsTheirNewestConnection(t *testing.T) {
	// One id on two connections that differ (a duplicated tab, one of them from before logging
	// in): the list must not flip between them from one message to the next, or the chip blinks.
	r := New()
	older := NewClient(256)
	older.Identify("ann", "ann")
	older.SetPerson("g:ann", false)
	r.Join(older)
	newer := NewClient(256)
	newer.Identify("ann", "ann")
	newer.SetPerson("u:1", false)
	newer.Avatar = "fox"
	r.Join(newer)
	watcher := person(r, "bob", "g:bob", false)

	for i := 0; i < 50; i++ {
		drain(watcher)
		r.SetAvatar("u:1", "fox")
		if got := avatarOf(t, last(t, watcher, "peers"), "ann"); got != "fox" {
			t.Fatalf("message %d: avatar = %q, want the newest connection's", i, got)
		}
		drain(older)
		drain(newer)
	}

	r.Leave(newer)
	if got := avatarOf(t, last(t, watcher, "peers"), "ann"); got != "" {
		t.Fatalf("after the newest left, avatar = %q, want the remaining connection's", got)
	}
}
