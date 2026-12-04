package main

import (
	"context"
	"errors"
	"net/http"
	"sync"
	"time"

	"github.com/coder/websocket"
	"github.com/maciekgangus/inkroom/server/internal/logx"
	"github.com/maciekgangus/inkroom/server/internal/metrics"
	"github.com/maciekgangus/inkroom/server/internal/room"
	"github.com/maciekgangus/inkroom/server/internal/store"
)

const (
	maxMessageBytes = 256 << 10
	sendBuffer      = 256
	writeTimeout    = 10 * time.Second
	// One connection may send at most maxWSMessages per wsRateWindow (400 a second on average). A
	// 120-144 Hz screen sends a live stroke or the laser every frame plus the cursor 30 times a
	// second, and a paste sends one message per element; a flood sends far more (security audit
	// 2026-11).
	maxWSMessages = 4000
	wsRateWindow  = 10 * time.Second
)

// Open connections one address and one board may have at a time. A lesson is a few people, maybe
// several devices behind one NAT. Variables so tests can lower them.
var (
	maxWSPerIP   = 40
	maxWSPerRoom = 50
)

// connLimiter counts open WebSocket connections per address and per board.
type connLimiter struct {
	mu    sync.Mutex
	byIP  map[string]int
	byBrd map[string]int
}

func newConnLimiter() *connLimiter {
	return &connLimiter{byIP: map[string]int{}, byBrd: map[string]int{}}
}

// acquire takes a slot for the address and the board, or reports false when either is full.
func (l *connLimiter) acquire(ip, board string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.byIP[ip] >= maxWSPerIP || l.byBrd[board] >= maxWSPerRoom {
		return false
	}
	l.byIP[ip]++
	l.byBrd[board]++
	return true
}

func (l *connLimiter) release(ip, board string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.byIP[ip]--; l.byIP[ip] <= 0 {
		delete(l.byIP, ip)
	}
	if l.byBrd[board]--; l.byBrd[board] <= 0 {
		delete(l.byBrd, board)
	}
}

// A connection that does not answer a ping within wsPongWait is closed, so a half-open one (the
// network died, the tab froze) does not keep its board in memory for ever. Variables so tests
// can shorten them.
var (
	wsPingEvery = 30 * time.Second
	wsPongWait  = 20 * time.Second
)

// serveWS joins the caller to the board's room and pumps messages both ways.
func (a *app) serveWS(w http.ResponseWriter, r *http.Request) {
	boardID := r.PathValue("id")
	board, err := a.st.Board(boardID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			http.NotFound(w, r)
		} else {
			http.Error(w, "internal error", http.StatusInternalServerError)
		}
		return
	}
	ip := a.auth.ClientIP(r)
	if !a.wsConns.acquire(ip, boardID) {
		http.Error(w, "too many connections", http.StatusTooManyRequests)
		return
	}
	defer a.wsConns.release(ip, boardID)
	// Big messages (a paste of hundreds of strokes, the whole board for a newcomer, tens of MB of
	// point lists) shrink several times when compressed; the small live and cursor messages are
	// under the library's threshold and go as they are. A new window per message keeps the memory
	// of each connection small.
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		CompressionMode: websocket.CompressionNoContextTakeover,
	})
	if err != nil {
		return
	}
	defer conn.CloseNow() // also when a panic unwinds this handler
	metrics.WSConnections.Inc()
	defer metrics.WSConnections.Dec()
	conn.SetReadLimit(maxMessageBytes)
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	client := room.NewClient(sendBuffer)
	// A client that asks for it gets the board in small frames (R-120); the size of a frame is the
	// server's to choose.
	client.Chunks = r.URL.Query().Get("chunks") == "1"
	user, loggedIn := a.auth.User(r)
	// Who is connecting, so the others can see who is on the board (R-046).
	// The Administrator is told apart by a ticket the admin panel signed, never by the name given.
	if t := r.URL.Query().Get("admin"); t != "" && a.validAdminTicket(boardID, t, time.Now()) {
		client.IdentifyAdmin(r.URL.Query().Get("id"))
	} else {
		name := r.URL.Query().Get("name")
		if loggedIn {
			// A logged-in person shows as their account (R-053), so nobody can pose as another
			// account to an owner who would then grant that account rights (R-123).
			name = user.Username
		}
		client.Identify(r.URL.Query().Get("id"), name)
	}
	// Drawing rights belong to the person the server recognises, not to the id the client states.
	isOwner := false
	if loggedIn {
		isOwner, _ = a.st.IsBoardOwner(board.ID, user.ID)
	}
	client.SetPerson(a.person(r, user, loggedIn, client.ID), isOwner)
	if loggedIn && client.Name != store.ReservedName {
		client.Avatar = user.Avatar // the Administrator shows no account's picture
		client.UserID = user.ID
	}
	rm, err := a.hub.Join(boardID, client)
	if err != nil {
		logx.From(r.Context()).Error("joining board", "board", logx.Ref(boardID), "err", err)
		conn.Close(websocket.StatusInternalError, "cannot load board")
		return
	}
	defer a.hub.Leave(boardID, rm, client)

	if loggedIn {
		if err := a.st.RecordVisit(user.ID, boardID, time.Now()); err != nil {
			logx.From(r.Context()).Error("recording visit", "board", logx.Ref(boardID), "err", err)
		}
	}

	go func() {
		defer cancel()
		defer logx.Recover("ws-writer") // a panic here would otherwise take the whole process down
		// One frame at a time, in order: a snapshot is encoded here, outside the room's lock, and
		// every frame gets its own write timeout.
		for msg := range client.Frames() {
			metrics.WSMessage(metrics.DirOut, msg) // counted when handed to the socket
			wctx, wcancel := context.WithTimeout(ctx, writeTimeout)
			err := conn.Write(wctx, websocket.MessageText, msg)
			wcancel()
			if err != nil {
				return
			}
		}
		// The room dropped this client (too slow, or the board was deleted).
		conn.Close(websocket.StatusGoingAway, "disconnected")
	}()

	go func() {
		defer logx.Recover("ws-ping")
		t := time.NewTicker(wsPingEvery)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				pctx, pcancel := context.WithTimeout(ctx, wsPongWait)
				err := conn.Ping(pctx)
				pcancel()
				if err != nil {
					conn.CloseNow() // ends the read loop below, which leaves the room
					return
				}
			}
		}
	}()

	budget := newMsgBudget(time.Now, maxWSMessages, wsRateWindow)
	for {
		_, msg, err := conn.Read(ctx)
		if err != nil {
			conn.Close(websocket.StatusNormalClosure, "")
			return
		}
		if !budget.allow() {
			conn.Close(websocket.StatusPolicyViolation, "too many messages")
			return
		}
		metrics.WSMessage(metrics.DirIn, msg) // before Handle, which takes ownership of msg
		if err := rm.Handle(client, msg); err != nil {
			conn.Close(websocket.StatusPolicyViolation, "invalid message")
			return
		}
	}
}

// msgBudget lets one connection send at most max messages in each fixed window. It is on the path
// of every message, so it is two numbers and no allocation; only its own read loop uses it.
type msgBudget struct {
	now    func() time.Time
	max    int
	window time.Duration
	start  time.Time
	n      int
}

func newMsgBudget(now func() time.Time, max int, window time.Duration) *msgBudget {
	return &msgBudget{now: now, max: max, window: window}
}

func (b *msgBudget) allow() bool {
	if t := b.now(); t.Sub(b.start) >= b.window {
		b.start, b.n = t, 0
	}
	b.n++
	return b.n <= b.max
}
