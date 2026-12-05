package main

import "net/http"

// boardPresence says who is on the boards of the caller's panel right now (R-161). The panel
// asks every few seconds, so it reads only the board ids and the rooms in memory.
func (a *app) boardPresence(w http.ResponseWriter, r *http.Request) {
	u, ok := a.auth.User(r)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Nie jesteś zalogowany")
		return
	}
	ids, err := a.st.PanelBoardIDs(u.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"boards": a.hub.Present(ids, a.person(r, u, true, ""))})
}
