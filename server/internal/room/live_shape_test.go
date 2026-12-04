package room

import "testing"

// A shape being dragged travels as a live message carrying the whole element (R-141, ADR 0047).
const liveShape = `{"t":"live","id":"s5","stroke":{"id":"s5","authorId":"a","color":"#111","size":4,"z":1,"kind":"rect","points":[[0,0,0.5],[40,30,0.5]]}}`

func TestLiveShapeGoesToOthersOnlyAndIsNotStored(t *testing.T) {
	r := New()
	a, b := join(r), join(r)
	recv(t, a)
	recv(t, b)
	if err := r.Handle(a, []byte(liveShape)); err != nil {
		t.Fatal(err)
	}
	none(t, a)
	m := recv(t, b)
	if m["t"] != "live" || m["stroke"].(map[string]any)["kind"] != "rect" {
		t.Fatalf("got %v", m)
	}
	late := join(r)
	if ids := strokeIDs(t, recv(t, late)); len(ids) != 0 {
		t.Fatalf("live shape was stored: %v", ids)
	}
}

func TestLiveShapeWithAnotherIdIsRejected(t *testing.T) {
	r := New()
	a, b := join(r), join(r)
	recv(t, a)
	recv(t, b)
	for _, msg := range []string{
		`{"t":"live","id":"s5","stroke":{"id":"s6","kind":"rect","points":[[0,0,0.5],[1,1,0.5]]}}`,
		`{"t":"live","id":"s5","stroke":{"kind":"rect","points":[[0,0,0.5],[1,1,0.5]]}}`,
		`{"t":"live","id":"s5","stroke":"rect"}`,
	} {
		if err := r.Handle(a, []byte(msg)); err == nil {
			t.Errorf("accepted %s", msg)
		}
	}
	none(t, b)
}

func TestRevokedPersonsLiveShapeIsNotRelayed(t *testing.T) {
	r := New()
	owner := person(r, "own", "u:1", true)
	ann := person(r, "ann", "g:ann", false)
	perm(t, r, owner, "ann", false)
	drain(owner)
	drain(ann)
	_ = r.Handle(ann, []byte(liveShape))
	none(t, owner)
}

func TestLiveEndDropsTheShapeForOthers(t *testing.T) {
	r := New()
	a, b := join(r), join(r)
	recv(t, a)
	recv(t, b)
	_ = r.Handle(a, []byte(liveShape))
	recv(t, b)
	if err := r.Handle(a, []byte(`{"t":"live_end","id":"s5"}`)); err != nil {
		t.Fatal(err)
	}
	none(t, a)
	m := recv(t, b)
	if m["t"] != "live_drop" || len(m["ids"].([]any)) != 1 || m["ids"].([]any)[0] != "s5" {
		t.Fatalf("got %v", m)
	}
	// Dropped once: leaving afterwards has nothing more to take back.
	r.Leave(a)
	none(t, b)
}

func TestLiveEndOfSomeoneElsesPreviewDoesNothing(t *testing.T) {
	r := New()
	a, b := join(r), join(r)
	recv(t, a)
	recv(t, b)
	_ = r.Handle(a, []byte(liveShape))
	recv(t, b)
	if err := r.Handle(b, []byte(`{"t":"live_end","id":"s5"}`)); err != nil {
		t.Fatal(err)
	}
	none(t, a)
	none(t, b)
}

func TestLiveEndNeedsAnId(t *testing.T) {
	r := New()
	a := join(r)
	recv(t, a)
	if err := r.Handle(a, []byte(`{"t":"live_end"}`)); err == nil {
		t.Fatal("live_end without an id was accepted")
	}
}

func TestLeaveDropsAnUnfinishedLiveShape(t *testing.T) {
	r := New()
	a, b := join(r), join(r)
	recv(t, a)
	recv(t, b)
	_ = r.Handle(a, []byte(liveShape))
	recv(t, b)
	r.Leave(a)
	if m := recv(t, b); m["t"] != "live_drop" || m["ids"].([]any)[0] != "s5" {
		t.Fatalf("got %v", m)
	}
}
