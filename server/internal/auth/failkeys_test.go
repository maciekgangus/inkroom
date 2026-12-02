package auth

import (
	"fmt"
	"testing"
	"time"
)

// Every login attempt for a name that does not exist adds a key; without a bound a flood of
// random names grows the map for ever.
func TestFailedLoginMapIsBounded(t *testing.T) {
	s := &Service{Now: time.Now, fails: map[string][]time.Time{}}
	for i := 0; i < maxFailKeys*2; i++ {
		s.recordFail(fmt.Sprintf("user%d", i))
	}
	if n := len(s.fails); n > maxFailKeys {
		t.Fatalf("%d keys kept, limit %d", n, maxFailKeys)
	}
}

func TestEvictionKeepsTheNewestAttempts(t *testing.T) {
	now := time.Now()
	s := &Service{Now: func() time.Time { return now }, fails: map[string][]time.Time{}}
	for i := 0; i < maxFailKeys+10; i++ {
		now = now.Add(time.Millisecond)
		s.recordFail(fmt.Sprintf("user%d", i))
	}
	last := fmt.Sprintf("user%d", maxFailKeys+9)
	if _, ok := s.fails[last]; !ok {
		t.Fatal("the newest key was evicted before older ones")
	}
	if _, ok := s.fails["user0"]; ok {
		t.Fatal("the oldest key survived eviction")
	}
}
