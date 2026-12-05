package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

// joinAs connects to a board under an author id and name and waits for the board, so the
// person is in the room by the time it returns.
func joinAs(t *testing.T, srv *httptest.Server, board, id, name string, u *user) *websocket.Conn {
	t.Helper()
	c := dialAs(t, srv, board+"?id="+id+"&name="+name, u)
	read(t, c)
	return c
}

// presentOn reads the caller's presence and returns the names on each board.
func presentOn(t *testing.T, srv *httptest.Server, u user) map[string][]string {
	t.Helper()
	resp := call(t, srv, "GET", "/api/boards/presence", "", &u)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("presence = %d", resp.StatusCode)
	}
	boards, ok := decode(t, resp)["boards"].(map[string]any)
	if !ok {
		t.Fatal("no boards in the answer")
	}
	out := map[string][]string{}
	for id, people := range boards {
		for _, p := range people.([]any) {
			out[id] = append(out[id], p.(map[string]any)["name"].(string))
		}
	}
	return out
}

func TestPresenceRequiresLogin(t *testing.T) {
	srv, _, _ := testApp(t)
	if got := status(call(t, srv, "GET", "/api/boards/presence", "", nil)); got != http.StatusUnauthorized {
		t.Fatalf("presence without a session = %d", got)
	}
}

func TestPresenceNamesGuestsOnMyBoards(t *testing.T) {
	srv, _, _ := testApp(t)
	owner := register(t, srv, "owner@example.com")
	busy := createBoard(t, srv, owner, "Busy")
	createBoard(t, srv, owner, "Empty")

	joinAs(t, srv, busy, "g2", "Zosia", nil)
	joinAs(t, srv, busy, "g1", "Antek", nil)
	dial(t, srv, busy) // a connection without a name is nobody to show

	got := presentOn(t, srv, owner)
	if len(got) != 1 || strings.Join(got[busy], ",") != "Antek,Zosia" {
		t.Fatalf("presence = %v", got)
	}
}

func TestPresenceLeavesMeOutAndCountsAPersonOnce(t *testing.T) {
	srv, _, _ := testApp(t)
	owner := register(t, srv, "owner@example.com")
	pupil := register(t, srv, "pupil@example.com")
	board := createBoard(t, srv, owner, "Lesson")

	joinAs(t, srv, board, "o1", "x", &owner)
	joinAs(t, srv, board, "p1", "x", &pupil)
	joinAs(t, srv, board, "p2", "x", &pupil)

	if got := strings.Join(presentOn(t, srv, owner)[board], ","); got != "pupil-user" {
		t.Fatalf("owner sees %q", got)
	}
	// The board is now on the pupil's panel too, as one they were invited to.
	if got := strings.Join(presentOn(t, srv, pupil)[board], ","); got != "owner-user" {
		t.Fatalf("pupil sees %q", got)
	}
}

func TestPresenceHidesBoardsThatAreNotOnMyPanel(t *testing.T) {
	srv, _, _ := testApp(t)
	owner := register(t, srv, "owner@example.com")
	stranger := register(t, srv, "stranger@example.com")
	board := createBoard(t, srv, owner, "Private")
	joinAs(t, srv, board, "g1", "Antek", nil)

	if got := presentOn(t, srv, stranger); len(got) != 0 {
		t.Fatalf("a stranger sees %v", got)
	}
}

func TestPresenceCarriesNoEmailAndForgetsThoseWhoLeft(t *testing.T) {
	srv, _, _ := testApp(t)
	owner := register(t, srv, "owner@example.com")
	pupil := register(t, srv, "pupil@example.com")
	board := createBoard(t, srv, owner, "Lesson")
	c := joinAs(t, srv, board, "p1", "x", &pupil)

	resp := call(t, srv, "GET", "/api/boards/presence", "", &owner)
	body, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if !strings.Contains(string(body), "pupil-user") || strings.Contains(string(body), "@example.com") {
		t.Fatalf("body = %s", body)
	}

	c.Close(websocket.StatusNormalClosure, "")
	deadline := time.Now().Add(2 * time.Second)
	for len(presentOn(t, srv, owner)) != 0 {
		if time.Now().After(deadline) {
			t.Fatal("still listed after leaving")
		}
		time.Sleep(10 * time.Millisecond)
	}
}
