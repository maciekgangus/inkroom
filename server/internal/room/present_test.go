package room

import "testing"

// One browser may hold two tabs under different names: the panel must not flip between them,
// so the newest connection speaks for the person (R-161), as in the list on the board (R-046).
func TestPresentNamesAPersonByTheirNewestConnection(t *testing.T) {
	r := New()
	for _, name := range []string{"Ola", "Olka", "Aleksandra"} {
		c := NewClient(64)
		c.Identify(name, name)
		c.SetPerson("g:same", false)
		r.Join(c)
	}
	for range 50 {
		if got := r.present(""); len(got) != 1 || got[0].Name != "Aleksandra" {
			t.Fatalf("present = %v", got)
		}
	}
}
