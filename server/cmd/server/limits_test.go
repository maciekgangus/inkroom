package main

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

// A script that rotates the guest cookie must not fill the database: one address has its own cap.
func TestGuestFeedbackIsLimitedPerAddress(t *testing.T) {
	srv, a, _ := testApp(t)
	a.feedbackIPLimit = newRateLimiter(time.Now, 3, time.Hour, clientLimiterKeys)
	for i := 0; i < 4; i++ {
		req, _ := http.NewRequest("POST", srv.URL+"/api/feedback", strings.NewReader(`{"message":"x"}`))
		req.Header.Set("Content-Type", "application/json")
		req.AddCookie(&http.Cookie{Name: "inkroom_guest", Value: strings.Repeat(string(rune('a'+i)), 64)})
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		want := http.StatusCreated
		if i == 3 {
			want = http.StatusTooManyRequests
		}
		if resp.StatusCode != want {
			t.Fatalf("note %d = %d, want %d", i, resp.StatusCode, want)
		}
	}
}

func TestBoardsPerAccountAreCapped(t *testing.T) {
	old := maxBoardsPerAccount
	maxBoardsPerAccount = 2
	defer func() { maxBoardsPerAccount = old }()
	srv, _, _ := testApp(t)
	u := register(t, srv, "many@example.com")
	first := createBoard(t, srv, u, "a")
	createBoard(t, srv, u, "b")
	if got := status(call(t, srv, "POST", "/api/boards", `{"name":"c"}`, &u)); got != http.StatusConflict {
		t.Fatalf("create over the cap = %d, want 409", got)
	}
	if got := status(call(t, srv, "POST", "/api/boards/"+first+"/copy", `{}`, &u)); got != http.StatusConflict {
		t.Fatalf("copy over the cap = %d, want 409", got)
	}
}

func tryDial(t *testing.T, url, id string) (*websocket.Conn, int) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	c, resp, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(url, "http")+"/ws/"+id, nil)
	if err != nil {
		if resp != nil {
			return nil, resp.StatusCode
		}
		t.Fatal(err)
	}
	t.Cleanup(func() { c.CloseNow() })
	return c, http.StatusSwitchingProtocols
}

func TestWebSocketConnectionsAreCapped(t *testing.T) {
	oldIP, oldRoom := maxWSPerIP, maxWSPerRoom
	maxWSPerIP, maxWSPerRoom = 3, 2
	defer func() { maxWSPerIP, maxWSPerRoom = oldIP, oldRoom }()
	srv, _, _ := testApp(t)
	owner := register(t, srv, "ws@example.com")
	id1, id2 := createBoard(t, srv, owner, "1"), createBoard(t, srv, owner, "2")

	c1, _ := tryDial(t, srv.URL, id1)
	tryDial(t, srv.URL, id1)
	if _, code := tryDial(t, srv.URL, id1); code != http.StatusTooManyRequests {
		t.Fatalf("third in a room of 2 = %d, want 429", code)
	}
	tryDial(t, srv.URL, id2) // third from this address
	if _, code := tryDial(t, srv.URL, id2); code != http.StatusTooManyRequests {
		t.Fatalf("fourth from one address = %d, want 429", code)
	}
	// a slot comes back when a connection ends
	c1.Close(websocket.StatusNormalClosure, "")
	for deadline := time.Now().Add(2 * time.Second); time.Now().Before(deadline); time.Sleep(20 * time.Millisecond) {
		if _, code := tryDial(t, srv.URL, id1); code == http.StatusSwitchingProtocols {
			return
		}
	}
	t.Fatal("slot was not released after the connection closed")
}

// The e2e tests open hundreds of boards and tabs from one address and one account: they raise the
// caps through the environment, and anything but a positive number keeps the default.
func TestLimitsFromEnv(t *testing.T) {
	oldIP, oldBoards := maxWSPerIP, maxBoardsPerAccount
	defer func() { maxWSPerIP, maxBoardsPerAccount = oldIP, oldBoards }()
	env := map[string]string{"WS_CONNS_PER_IP": "1000", "BOARDS_PER_ACCOUNT": "many"}
	limitsFromEnv(func(k string) string { return env[k] })
	if maxWSPerIP != 1000 {
		t.Errorf("maxWSPerIP = %d, want 1000", maxWSPerIP)
	}
	if maxBoardsPerAccount != oldBoards {
		t.Errorf("maxBoardsPerAccount = %d, want the default %d", maxBoardsPerAccount, oldBoards)
	}
	env = map[string]string{"BOARDS_PER_ACCOUNT": "5000", "WS_CONNS_PER_IP": "-1"}
	limitsFromEnv(func(k string) string { return env[k] })
	if maxBoardsPerAccount != 5000 || maxWSPerIP != 1000 {
		t.Errorf("got boards %d, ws %d; want 5000 and the earlier 1000", maxBoardsPerAccount, maxWSPerIP)
	}
}
