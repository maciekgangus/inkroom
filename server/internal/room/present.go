package room

import (
	"cmp"
	"slices"
)

// Present is someone on a board as the panel shows them (R-159).
type Present struct {
	Name   string `json:"name"`
	Avatar string `json:"avatar,omitempty"`
}

// present lists the identified people in the room, once per person however many connections
// they have, ordered by name. The person skip is left out.
func (r *Room) present(skip string) []Present {
	r.mu.Lock()
	defer r.mu.Unlock()
	seen := map[string]bool{skip: true}
	var out []Present
	for c := range r.clients {
		if c.ID == "" || seen[c.Person] {
			continue
		}
		seen[c.Person] = true
		out = append(out, Present{Name: c.Name, Avatar: c.Avatar})
	}
	slices.SortFunc(out, func(a, b Present) int { return cmp.Compare(a.Name, b.Name) })
	return out
}

// Present says who is on each of the boards right now, the person skip left out. A board with
// nobody to show is not in the answer. Nothing is loaded: it reads only the rooms in memory.
func (h *Hub) Present(boardIDs []string, skip string) map[string][]Present {
	h.mu.Lock()
	defer h.mu.Unlock()
	out := map[string][]Present{}
	for _, id := range boardIDs {
		if r := h.rooms[id]; r != nil {
			if people := r.present(skip); len(people) > 0 {
				out[id] = people
			}
		}
	}
	return out
}
