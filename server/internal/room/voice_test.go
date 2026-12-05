package room

import "testing"

// voicePeers is the "voice" flag of each person in the newest list of people c got.
func voicePeers(t *testing.T, c *Client) map[string]bool {
	t.Helper()
	m := last(t, c, "peers")
	if m == nil {
		t.Fatal("no list of people was sent")
	}
	out := map[string]bool{}
	for _, p := range m["peers"].([]any) {
		peer := p.(map[string]any)
		out[peer["id"].(string)], _ = peer["voice"].(bool)
	}
	return out
}

func TestEveryoneSeesWhoseVoiceIsRecorded(t *testing.T) {
	// R-116: the mark next to the people who joined their voice; anyone may say it of themselves.
	r := New()
	tutor, student := identified(r, "tutor", "Anna"), identified(r, "s1", "Bob")
	drain(tutor)
	drain(student)
	if err := r.Handle(student, []byte(`{"t":"voice","on":true}`)); err != nil {
		t.Fatal(err)
	}
	if got := voicePeers(t, tutor); !got["s1"] || got["tutor"] {
		t.Fatalf("peers after joining: %v", got)
	}
	late := identified(r, "s2", "Cy")
	if got := voicePeers(t, late); !got["s1"] {
		t.Errorf("a late joiner does not see the mark: %v", got)
	}
	if err := r.Handle(student, []byte(`{"t":"voice","on":false}`)); err != nil {
		t.Fatal(err)
	}
	if got := voicePeers(t, tutor); got["s1"] {
		t.Errorf("still marked after leaving: %v", got)
	}
}
