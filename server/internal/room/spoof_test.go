package room

import "testing"

// Go's decoder matches keys case-insensitively, a browser's JSON.parse does not. The server must
// read exactly the keys the browser reads, or what it checks differs from what clients execute.
func TestHandleReadsOnlyExactKeys(t *testing.T) {
	cases := map[string]string{
		"upper T":        `{"t":"snapshot","T":"laser","id":"x"}`,
		"unicode fold T": `{"t":"snapshot","ſ":1,"T":"laser"}`,
		"upper Stroke":   `{"t":"add","Stroke":{"id":"s1"},"stroke":{"id":"s2","points":[[1,1,0.5]]}}`,
	}
	for name, msg := range cases {
		t.Run(name, func(t *testing.T) {
			r := New()
			owner := person(r, "own", "u:1", true)
			ann := person(r, "ann", "g:ann", false)
			perm(t, r, owner, "ann", false)
			drain(owner)
			drain(ann)

			_ = r.Handle(ann, []byte(msg))

			// A muted guest must never get a message relayed to the owner.
			none(t, owner)
		})
	}
}

func TestStrokeIDReadsOnlyExactKey(t *testing.T) {
	got, err := strokeID([]byte(`{"ID":"evil","id":"real"}`))
	if err != nil || got != "real" {
		t.Fatalf("strokeID = %q, %v; want real", got, err)
	}
	if _, err := strokeID([]byte(`{"ID":"evil"}`)); err == nil {
		t.Fatal("a stroke with only an upper-case ID must have no id")
	}
}
