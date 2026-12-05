// Package room holds the in-memory state of collaborative boards and relays
// operations between connected clients (ADR 0004).
package room

import (
	"encoding/json"
	"errors"
	"iter"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/maciekgangus/inkroom/server/internal/store"
)

const maxIDLen = 64

// maxNameLen is the longest participant name kept, in characters.
const maxNameLen = 40

// Client is one connected participant. What goes out to it is queued in order and read with
// Frames.
type Client struct {
	// send carries what goes out, in order; it is closed when the client is dropped.
	send chan outgoing

	// Chunks says the client takes the board in small frames (snapshot_start, snapshot_chunk,
	// snapshot_end; R-120, ADR 0033) instead of one snapshot message. Set it before Join.
	Chunks bool

	// ID and Name say who is behind the connection; they are empty for an anonymous client.
	// Only identified clients are listed to the others as participants (R-046).
	ID   string
	Name string

	// Person is who the server knows the client as (an account or a guest cookie, ADR 0011),
	// and Owner says it is the board's owner. Drawing rights belong to the person, not to ID.
	Person string
	Owner  bool

	// UserID is the account id for a logged-in non-admin participant (0 for guests / admin),
	// used so other logged-in users can save them to contacts or add them as co-owner (R-123).
	UserID int64

	// Avatar is the picture of the account behind the connection (R-111), "" for its first letter.
	Avatar string

	// queued is how many bytes of messages wait in send; maxQueuedBytes bounds it.
	queued atomic.Int64

	once sync.Once
}

// maxQueuedBytes bounds the messages waiting for one client. The count of messages alone allowed
// a slow client to hold 256 messages of maxMessageBytes each (security audit 2026-12); past this
// the client is treated as too slow and dropped.
const maxQueuedBytes = 16 << 20

// Identify says who the client is. The name is trimmed and cut to maxNameLen characters; a
// missing name or an id that is empty or too long leaves the client anonymous.
func (c *Client) Identify(id, name string) {
	id = strings.TrimSpace(id)
	name = strings.TrimSpace(name)
	if r := []rune(name); len(r) > maxNameLen {
		name = strings.TrimSpace(string(r[:maxNameLen]))
	}
	// The name Administrator is the server's to give (IdentifyAdmin), nobody may just say it.
	if id == "" || len(id) > maxIDLen || name == "" || store.IsReservedName(name) {
		c.ID, c.Name = "", ""
		return
	}
	c.ID, c.Name = id, name
}

// IdentifyAdmin lists the client as the Administrator (R-065). Only the server calls it, after it
// has checked the admin's ticket; an empty or too long id leaves the client anonymous.
func (c *Client) IdentifyAdmin(id string) {
	id = strings.TrimSpace(id)
	if id == "" || len(id) > maxIDLen {
		c.ID, c.Name = "", ""
		return
	}
	c.ID, c.Name = id, store.ReservedName
}

// SetPerson says which person the connection belongs to and whether they own the board.
func (c *Client) SetPerson(person string, owner bool) {
	c.Person, c.Owner = person, owner
}

// outgoing is one item of a client's queue: a ready message, or a snapshot of the board that is
// encoded only when it is sent, so a whole board takes one place in the queue.
type outgoing struct {
	msg  []byte
	snap *snapshot
}

// NewClient returns a client whose outgoing queue holds up to buffer messages. A snapshot of the
// board counts as one message, however big the board.
func NewClient(buffer int) *Client {
	return &Client{send: make(chan outgoing, buffer)}
}

// Frames yields the client's outgoing messages in the order they were queued, until the client
// is dropped. A snapshot of the board is encoded here, outside the room's lock, one frame at a
// time; a yielded slice is valid only until the next one is asked for.
func (c *Client) Frames() iter.Seq[[]byte] {
	return func(yield func([]byte) bool) {
		for it := range c.send {
			c.queued.Add(-int64(len(it.msg)))
			if !c.emit(it, yield) {
				return
			}
		}
	}
}

// emit yields the frames of one queued item; it reports false once yield asks to stop.
func (c *Client) emit(it outgoing, yield func([]byte) bool) bool {
	switch {
	case it.snap == nil:
		return yield(it.msg)
	case c.Chunks:
		return it.snap.chunks(yield)
	default:
		return yield(it.snap.whole())
	}
}

func (c *Client) drop() {
	c.once.Do(func() { close(c.send) })
}

// trySend queues msg without blocking; it reports false if the queue is full.
func (c *Client) trySend(msg []byte) bool {
	return c.queue(outgoing{msg: msg})
}

func (c *Client) queue(it outgoing) bool {
	n := int64(len(it.msg))
	if c.queued.Add(n) > maxQueuedBytes {
		c.queued.Add(-n)
		return false
	}
	select {
	case c.send <- it:
		return true
	default:
		c.queued.Add(-n)
		return false
	}
}

type entry struct {
	seq int
	raw json.RawMessage
}

// Room is one board: its strokes and the clients currently connected to it.
type Room struct {
	mu      sync.Mutex
	strokes map[string]entry
	// size is what the strokes take in memory plus the board's images, counted as the store
	// counts them; it bounds a board at store.MaxBoardBytes even before the next flush (security
	// audit 2026-11), so a stroke the room accepts also fits when it is saved.
	size    int64
	seq     int
	clients map[*Client]*presence
	joins   int // how many connections have joined, ever
	// background is shared by everyone; only the server changes it (ADR 0010).
	background string
	// revoked holds the people who may not draw (R-016); OnRevoke, if set, is told about every
	// change so it can be saved.
	revoked  map[string]bool
	OnRevoke func(person string, revoked bool)

	// Persistence (only for rooms created by a Hub): changes wait in pending until flushed.
	track   bool
	pending []store.Op
	flushMu sync.Mutex // serializes flushes so batches reach the store in order
	closed  bool
	// flushFailures counts saves that failed in a row; the hub gives up on an empty room at a limit.
	flushFailures int

	now func() time.Time // the clock; tests replace it
}

// presence is what a connected client has shown to the others and must be taken back on leaving.
type presence struct {
	joined  int                 // order of joining: of two connections of a person the newer is listed
	live    map[string]struct{} // ids of its unfinished "live" strokes
	cursors map[string]struct{} // ids under which it published a cursor
	follows string              // id of the person whose view it follows (R-093), or ""
	// recording is set while the owner records the lesson (R-094): kept in memory only and shown
	// to everyone in the list of people; it goes with the connection.
	recording bool
	// voice is set while this person's microphone goes into the recording (R-116).
	voice    bool
	lastView time.Time // when it last showed its view, to keep floods out
}

// minViewGap is the shortest time between two views of one client that are passed on. The
// clients send at most every 50 ms; this only keeps a misbehaving one from flooding (R-093).
const minViewGap = 25 * time.Millisecond

func newPresence() *presence {
	return &presence{live: map[string]struct{}{}, cursors: map[string]struct{}{}}
}

// New returns an empty room that is not persisted.
func New() *Room {
	return &Room{strokes: map[string]entry{}, clients: map[*Client]*presence{}, background: store.DefaultBackground, revoked: map[string]bool{}, now: time.Now}
}

// newPersisted returns a room holding the saved strokes and background, recording further
// stroke changes for the store. imageBytes is what the board's images take.
func newPersisted(saved [][]byte, background string, imageBytes int64) *Room {
	r := New()
	r.track = true
	r.background = background
	r.size = imageBytes
	for _, raw := range saved {
		id, err := strokeID(raw)
		if err != nil {
			continue
		}
		r.seq++
		r.size += int64(len(raw))
		r.strokes[id] = entry{seq: r.seq, raw: append(json.RawMessage(nil), raw...)}
	}
	return r
}

// addImageBytes counts an image uploaded to the board while the room is loaded.
func (r *Room) addImageBytes(n int64) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.size += n
}

// refuseFullLocked tells c that its change did not fit on the board (store.MaxBoardBytes): it is
// neither kept nor passed on. stroke is the element as the board still has it (nil for an add),
// so the client can put it back; the others drop the live stroke c was showing for it.
func (r *Room) refuseFullLocked(c *Client, id string, stroke json.RawMessage) {
	b, _ := json.Marshal(map[string]any{"t": "full", "id": id, "stroke": stroke})
	c.trySend(b)
	if p := r.clients[c]; p != nil {
		if _, ok := p.live[id]; ok {
			delete(p.live, id)
			r.broadcastLocked(dropMessage("live_drop", map[string]struct{}{id: {}}), c)
		}
	}
}

type message struct {
	T      string          `json:"t"`
	ID     string          `json:"id"`
	Name   string          `json:"name"`
	Hidden bool            `json:"hidden"`
	Draw   bool            `json:"draw"`
	On     bool            `json:"on"`
	Stroke json.RawMessage `json:"stroke"`
}

// decodeMessage reads the fields of a client message by their exact names. encoding/json matches
// struct keys case-insensitively (and folds Unicode), but a browser's JSON.parse reads exactly
// "t": a message like {"t":"snapshot","T":"laser"} would be checked as a laser pointer here and
// executed as a snapshot by the other clients, which get the raw bytes. Reading the same keys the
// browser reads removes that gap.
func decodeMessage(raw []byte) (message, error) {
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		return message{}, err
	}
	// The stroke is already its own raw copy: no second scan of what can be the biggest field.
	m := message{Stroke: fields["stroke"]}
	for key, dst := range map[string]any{
		"t": &m.T, "id": &m.ID, "name": &m.Name, "hidden": &m.Hidden,
		"draw": &m.Draw, "on": &m.On,
	} {
		if v, ok := fields[key]; ok {
			if err := json.Unmarshal(v, dst); err != nil {
				return message{}, err
			}
		}
	}
	return m, nil
}

// setRevoked loads the people who were saved as not allowed to draw.
func (r *Room) setRevoked(people []string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, p := range people {
		r.revoked[p] = true
	}
}

// canDraw says whether c may change the board; the owner always may.
func (r *Room) canDraw(c *Client) bool {
	return c.Owner || c.Person == "" || !r.revoked[c.Person]
}

// Join registers c and queues the current snapshot for it.
func (r *Room) Join(c *Client) {
	r.mu.Lock()
	defer r.mu.Unlock()
	p := newPresence()
	r.joins++
	p.joined = r.joins
	r.clients[c] = p
	if !c.queue(outgoing{snap: r.snapshotLocked()}) {
		r.leaveLocked(c)
		return
	}
	if c.ID != "" {
		r.broadcastLocked(r.peersLocked(), nil)
	}
}

// Leave removes c and tells the others to drop its unfinished live strokes.
func (r *Room) Leave(c *Client) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.leaveLocked(c)
}

// SetBackground changes the board's background and tells everyone. The caller has already
// checked that the board's owner asked for it and saved the value.
func (r *Room) SetBackground(value string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.background = value
	b, _ := json.Marshal(map[string]string{"t": "background", "value": value})
	r.broadcastLocked(b, nil)
}

// SetName changes the board's name and tells everyone. The caller has already checked that the
// board's owner asked for it and saved the value.
func (r *Room) SetName(value string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	b, _ := json.Marshal(map[string]string{"t": "name", "value": value})
	r.broadcastLocked(b, nil)
}

// SetAvatar shows a person's new picture (R-111) on their connections and tells everyone, if the
// person is on the board. The caller has already saved it.
func (r *Room) SetAvatar(person, avatar string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	changed := false
	for c := range r.clients {
		if c.Person == person && c.Name != store.ReservedName {
			c.Avatar = avatar
			changed = changed || c.ID != ""
		}
	}
	if changed {
		r.broadcastLocked(r.peersLocked(), nil)
	}
}

// SetOwner updates live ownership rights for a connected person on this board (R-122).
func (r *Room) SetOwner(person string, owner bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	changed := false
	for c := range r.clients {
		if c.Person == person && c.Owner != owner {
			c.Owner = owner
			changed = changed || c.ID != ""
		}
	}
	if changed {
		r.broadcastLocked(r.peersLocked(), nil)
	}
}

// Broadcast sends a server message to everyone in the room (the AI chat, R-145).
func (r *Room) Broadcast(msg []byte) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.broadcastLocked(msg, nil)
}

// hasUsers reports whether accounts a and b are both connected to this room.
func (r *Room) hasUsers(a, b int64) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	foundA, foundB := false, false
	for c := range r.clients {
		foundA = foundA || c.UserID == a
		foundB = foundB || c.UserID == b
	}
	return foundA && foundB
}

// SetSoleOwner sets person as the sole live owner on this board after an ownership transfer (R-122).
func (r *Room) SetSoleOwner(person string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	changed := false
	for c := range r.clients {
		want := c.Person == person
		if c.Owner != want {
			c.Owner = want
			changed = changed || c.ID != ""
		}
	}
	if changed {
		r.broadcastLocked(r.peersLocked(), nil)
	}
}

// Handle applies one message from c. An error means the client misbehaved. It takes ownership
// of raw: the same bytes are queued for the other clients, so the caller must not reuse them.
func (r *Room) Handle(c *Client, raw []byte) error {
	m, err := decodeMessage(raw)
	if err != nil {
		return err
	}
	msg := raw

	r.mu.Lock()
	defer r.mu.Unlock()

	switch m.T {
	case "add", "update", "remove", "live":
		if !r.canDraw(c) {
			// Its screen already shows the change: send the truth back (not for live strokes).
			if m.T != "live" {
				c.queue(outgoing{snap: r.snapshotLocked()})
			}
			return nil
		}
	}

	switch m.T {
	case "perm":
		if !c.Owner {
			return nil
		}
		if err := checkID(m.ID); err != nil {
			return err
		}
		changed := false
		for other := range r.clients {
			if other.ID != m.ID || other.Person == "" || other.Owner {
				continue
			}
			if r.revoked[other.Person] == !m.Draw {
				continue
			}
			changed = true
			if m.Draw {
				delete(r.revoked, other.Person)
			} else {
				r.revoked[other.Person] = true
			}
			if r.OnRevoke != nil {
				r.OnRevoke(other.Person, !m.Draw)
			}
		}
		if changed {
			r.broadcastLocked(r.peersLocked(), nil)
		}
	case "add":
		id, err := strokeID(m.Stroke)
		if err != nil {
			return err
		}
		if _, ok := r.strokes[id]; !ok {
			if r.size+int64(len(m.Stroke)) > store.MaxBoardBytes {
				r.refuseFullLocked(c, id, nil)
				return nil
			}
			r.seq++
			r.size += int64(len(m.Stroke))
			r.strokes[id] = entry{seq: r.seq, raw: m.Stroke}
			if r.track {
				r.pending = append(r.pending, store.Op{Add: true, ID: id, Data: m.Stroke})
			}
		}
		if p := r.clients[c]; p != nil {
			delete(p.live, id)
		}
		r.broadcastLocked(msg, nil)
	case "update":
		id, err := strokeID(m.Stroke)
		if err != nil {
			return err
		}
		e, ok := r.strokes[id]
		if !ok {
			return nil // deleted meanwhile: an update never brings an element back
		}
		if delta := int64(len(m.Stroke)) - int64(len(e.raw)); delta > 0 && r.size+delta > store.MaxBoardBytes {
			r.refuseFullLocked(c, id, e.raw)
			return nil
		}
		r.size += int64(len(m.Stroke)) - int64(len(e.raw))
		e.raw = m.Stroke // same place in the snapshot, new content
		r.strokes[id] = e
		if r.track {
			r.pending = append(r.pending, store.Op{Replace: true, ID: id, Data: m.Stroke})
		}
		r.broadcastLocked(msg, nil)
	case "remove":
		if err := checkID(m.ID); err != nil {
			return err
		}
		if e, ok := r.strokes[m.ID]; ok {
			r.size -= int64(len(e.raw))
			delete(r.strokes, m.ID)
			if r.track {
				r.pending = append(r.pending, store.Op{ID: m.ID})
			}
		}
		r.broadcastLocked(msg, nil)
	case "live":
		if err := checkID(m.ID); err != nil {
			return err
		}
		// A shape being dragged carries the whole element (R-141, ADR 0047): it must be the
		// element this preview is for.
		if len(m.Stroke) > 0 {
			if id, err := strokeID(m.Stroke); err != nil || id != m.ID {
				return errors.New("live stroke of another element")
			}
		}
		if p := r.clients[c]; p != nil {
			p.live[m.ID] = struct{}{}
		}
		r.broadcastLocked(msg, c)
	case "live_end":
		// The author let go of a preview without finishing it (R-141): the others drop it. Only
		// its own preview, and taking it back needs no right to draw.
		if err := checkID(m.ID); err != nil {
			return err
		}
		if p := r.clients[c]; p != nil {
			if _, ok := p.live[m.ID]; ok {
				delete(p.live, m.ID)
				r.broadcastLocked(dropMessage("live_drop", map[string]struct{}{m.ID: {}}), c)
			}
		}
	case "cursor":
		if err := checkID(m.ID); err != nil {
			return err
		}
		if len(m.Name) > maxIDLen {
			return errors.New("name too long")
		}
		if p := r.clients[c]; p != nil {
			if m.Hidden {
				delete(p.cursors, m.ID)
			} else {
				p.cursors[m.ID] = struct{}{}
			}
		}
		r.broadcastLocked(msg, c)
	case "laser":
		// The red pointer (a trail that fades): shown to the others, never stored. It is not
		// drawing, so it needs no right to draw.
		if err := checkID(m.ID); err != nil {
			return err
		}
		r.broadcastLocked(msg, c)
	case "follow":
		// Watching someone else's view (R-093): remember whom, so their view is sent to us alone.
		// Anyone may follow anyone, but never in a circle, or the views would chase each other.
		if m.ID != "" {
			if err := checkID(m.ID); err != nil {
				return err
			}
		}
		p := r.clients[c]
		if p == nil || p.follows == m.ID {
			return nil
		}
		was := p.follows
		if m.ID != "" && (!r.presentLocked(m.ID) || (c.ID != "" && (c.ID == m.ID || r.wouldCycleLocked(c.ID, m.ID)))) {
			p.follows = "" // the refusal ends what we followed before, as the client does
			r.tellFollowersLocked(was)
			r.followChangedLocked(c)
			b, _ := json.Marshal(map[string]string{"t": "follow_refused", "id": m.ID})
			c.trySend(b)
			return nil
		}
		p.follows = m.ID
		r.tellFollowersLocked(was)
		r.tellFollowersLocked(m.ID)
		r.followChangedLocked(c)
	case "recording":
		// The owner records the lesson (R-094): everyone sees a red dot. Never stored, and only
		// the owner records, so nobody else can light the dot.
		p := r.clients[c]
		if !c.Owner || p == nil || p.recording == m.On {
			return nil
		}
		p.recording = m.On
		if c.ID != "" {
			r.broadcastLocked(r.peersLocked(), nil)
		}
	case "voice":
		// This person's microphone goes into the recording (R-116): everyone sees a mark on them.
		// Anyone may join, so anyone may say it, of themselves only.
		p := r.clients[c]
		if p == nil || p.voice == m.On {
			return nil
		}
		p.voice = m.On
		if c.ID != "" {
			r.broadcastLocked(r.peersLocked(), nil)
		}
	case "view":
		// The visible rectangle of a presenter: relayed to their followers only, never stored. It
		// is not drawing, so it needs no right to draw. Nobody following means nothing is sent.
		if err := checkID(m.ID); err != nil {
			return err
		}
		if m.ID != c.ID {
			return nil // one may only show their own view
		}
		if p := r.clients[c]; p != nil {
			now := r.now()
			if now.Sub(p.lastView) < minViewGap {
				return nil
			}
			p.lastView = now
		}
		for other, p := range r.clients {
			if other != c && p.follows == m.ID && !other.trySend(msg) {
				r.leaveLocked(other)
			}
		}
	case "invite":
		// The owner asks everyone to share their view; nobody is made to (R-093).
		if !c.Owner {
			return nil
		}
		if err := checkID(m.ID); err != nil {
			return err
		}
		r.broadcastLocked(msg, c)
	case "ping":
		// A client that hears nothing asks whether the connection is alive: it is told at once,
		// it alone, and nothing is stored or relayed.
		c.trySend([]byte(`{"t":"pong"}`))
	default:
		return errors.New("unknown message type")
	}
	return nil
}

// presentLocked says whether anyone with this id is on the board.
func (r *Room) presentLocked(id string) bool {
	for c := range r.clients {
		if c.ID == id {
			return true
		}
	}
	return false
}

// followsOfLocked is whom the person with this id follows, or "".
func (r *Room) followsOfLocked(id string) string {
	for c, p := range r.clients {
		if c.ID == id && p.follows != "" {
			return p.follows
		}
	}
	return ""
}

// wouldCycleLocked says whether `from` following `to` would close a circle: to follows from,
// directly or through others.
func (r *Room) wouldCycleLocked(from, to string) bool {
	cur := to
	for i := 0; i <= len(r.clients); i++ {
		if cur == from {
			return true
		}
		if cur = r.followsOfLocked(cur); cur == "" {
			return false
		}
	}
	return true // a circle that was already there: do not add to it
}

// followChangedLocked tells everyone whom the identified c now follows (the peers list carries it).
func (r *Room) followChangedLocked(c *Client) {
	if c.ID != "" {
		r.broadcastLocked(r.peersLocked(), nil)
	}
}

// tellFollowersLocked tells the connections of person id how many people follow their view, so
// they send it only while somebody watches (R-093).
func (r *Room) tellFollowersLocked(id string) {
	if id == "" {
		return
	}
	n := 0
	for _, p := range r.clients {
		if p.follows == id {
			n++
		}
	}
	b, _ := json.Marshal(map[string]any{"t": "followers", "n": n})
	for c := range r.clients {
		if c.ID == id && !c.trySend(b) {
			r.leaveLocked(c)
		}
	}
}

// peersLocked is the message that lists who is on the board: the identified clients, once
// per id (the newest connection of each), ordered by name.
func (r *Room) peersLocked() []byte {
	type peer struct {
		ID    string `json:"id"`
		Name  string `json:"name"`
		Muted bool   `json:"muted,omitempty"`
		// Follows is the id of the person whose view this one follows (R-093).
		Follows string `json:"follows,omitempty"`
		Avatar  string `json:"avatar,omitempty"` // R-111
		// Recording is true while this person records the lesson (R-094).
		Recording bool `json:"recording,omitempty"`
		// Voice is true while this person's microphone goes into the recording (R-116).
		Voice  bool  `json:"voice,omitempty"`
		UserID int64 `json:"userId,omitempty"` // R-123
		Owner  bool  `json:"owner,omitempty"`  // R-122, R-123
	}
	recording := map[string]bool{} // a person with two tabs records in either
	voice := map[string]bool{}
	for c, p := range r.clients {
		if p.recording {
			recording[c.ID] = true
		}
		if p.voice {
			voice[c.ID] = true
		}
	}
	// Connections of one id may differ (one of them from before a log in): picking whichever comes
	// first out of the map would make the list flip between them.
	newest := map[string]*Client{}
	for c, p := range r.clients {
		if o := newest[c.ID]; c.ID != "" && (o == nil || p.joined > r.clients[o].joined) {
			newest[c.ID] = c
		}
	}
	peers := []peer{}
	for _, c := range newest {
		peers = append(peers, peer{
			ID:        c.ID,
			Name:      c.Name,
			Muted:     !r.canDraw(c),
			Follows:   r.followsOfLocked(c.ID),
			Avatar:    c.Avatar,
			Recording: recording[c.ID],
			Voice:     voice[c.ID],
			UserID:    c.UserID,
			Owner:     c.Owner,
		})
	}
	sort.Slice(peers, func(i, j int) bool {
		if peers[i].Name != peers[j].Name {
			return peers[i].Name < peers[j].Name
		}
		return peers[i].ID < peers[j].ID
	})
	b, _ := json.Marshal(map[string]any{"t": "peers", "peers": peers})
	return b
}

// broadcastLocked queues msg for every client except skip. Clients with a full queue are dropped.
func (r *Room) broadcastLocked(msg []byte, skip *Client) {
	for c := range r.clients {
		if c == skip {
			continue
		}
		if !c.trySend(msg) {
			r.leaveLocked(c)
		}
	}
}

func (r *Room) leaveLocked(c *Client) {
	p, ok := r.clients[c]
	if !ok {
		c.drop()
		return
	}
	delete(r.clients, c)
	c.drop()
	if p.follows != "" {
		r.tellFollowersLocked(p.follows)
	}
	if c.ID != "" && !r.presentLocked(c.ID) {
		// Their last connection is gone: those who followed them stop, and do not start again
		// when they come back.
		end, _ := json.Marshal(map[string]string{"t": "follow_end", "id": c.ID})
		for other, op := range r.clients {
			if op.follows == c.ID {
				op.follows = ""
				other.trySend(end)
			}
		}
	}
	if len(p.live) > 0 {
		r.broadcastLocked(dropMessage("live_drop", p.live), nil)
	}
	if len(p.cursors) > 0 {
		r.broadcastLocked(dropMessage("cursor_drop", p.cursors), nil)
	}
	if c.ID != "" {
		r.broadcastLocked(r.peersLocked(), nil)
	}
}

func dropMessage(kind string, set map[string]struct{}) []byte {
	ids := make([]string, 0, len(set))
	for id := range set {
		ids = append(ids, id)
	}
	b, _ := json.Marshal(map[string]any{"t": kind, "ids": ids})
	return b
}

func checkID(id string) error {
	if id == "" || len(id) > maxIDLen {
		return errors.New("invalid id")
	}
	return nil
}

func strokeID(raw json.RawMessage) (string, error) {
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		return "", err
	}
	var id string
	if v, ok := fields["id"]; ok {
		if err := json.Unmarshal(v, &id); err != nil {
			return "", err
		}
	}
	return id, checkID(id)
}
