package store

import (
	"database/sql"
	"errors"
	"fmt"
	"time"
)

// The AI chat over a board selection (R-145) and the limits that keep its cost down (R-146).

// aiChatSchema: ai_calls has no link to boards on purpose, so that deleting a board never
// gives back a spent limit or budget. Costs are in millionths of a US dollar. An account's AI
// credits (R-148) are what the admin granted it less what its calls cost (payer): a running call
// holds its worst cost, a settled one its real cost, so no balance is ever stored twice.
const aiChatSchema = `
CREATE TABLE ai_boards (
	board_id TEXT PRIMARY KEY REFERENCES boards(id) ON DELETE CASCADE,
	enabled_by INTEGER NOT NULL
);
CREATE TABLE ai_threads (
	id TEXT PRIMARY KEY,
	board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
	status TEXT NOT NULL,
	author TEXT NOT NULL DEFAULT '',
	task TEXT NOT NULL DEFAULT '',
	error TEXT NOT NULL DEFAULT '',
	mime TEXT NOT NULL DEFAULT '',
	image BLOB,
	created_at INTEGER NOT NULL
);
CREATE INDEX ai_threads_board ON ai_threads(board_id, created_at);
CREATE TABLE ai_messages (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	thread_id TEXT NOT NULL REFERENCES ai_threads(id) ON DELETE CASCADE,
	role TEXT NOT NULL,
	mode TEXT NOT NULL DEFAULT '',
	author TEXT NOT NULL DEFAULT '',
	text TEXT NOT NULL DEFAULT '',
	status TEXT NOT NULL,
	error TEXT NOT NULL DEFAULT '',
	created_at INTEGER NOT NULL
);
CREATE INDEX ai_messages_thread ON ai_messages(thread_id);
CREATE TABLE ai_calls (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	board_id TEXT NOT NULL,
	person TEXT NOT NULL,
	ip TEXT NOT NULL,
	cost INTEGER NOT NULL,
	tokens_in INTEGER NOT NULL DEFAULT 0,
	tokens_out INTEGER NOT NULL DEFAULT 0,
	running INTEGER NOT NULL DEFAULT 1,
	better INTEGER NOT NULL DEFAULT 0,
	payer INTEGER NOT NULL DEFAULT 0,
	created_at INTEGER NOT NULL
);
CREATE INDEX ai_calls_time ON ai_calls(created_at);
CREATE INDEX ai_calls_payer ON ai_calls(payer) WHERE payer != 0;
CREATE TABLE ai_credit_grants (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	amount INTEGER NOT NULL,
	created_at INTEGER NOT NULL
);
CREATE INDEX ai_credit_grants_user ON ai_credit_grants(user_id);
`

// Status of a thread and of a message.
const (
	AIThreadReading = "reading" // the model is reading the picture
	AIThreadDraft   = "draft"   // a person checks the transcription
	AIThreadReady   = "ready"   // confirmed; the chat is open

	AIPending = "pending"
	AIDone    = "done"
	AIFailed  = "failed"
)

// AILimits bounds the calls to the model. Every field is a hard limit; zero allows nothing,
// except MinGap.
type AILimits struct {
	PerPersonDay, PerBoardDay, PerDay int
	BetterPerBoardDay                 int // calls of the dearer model, counted in the others too
	MinGap                            time.Duration
	MonthBudget                       int64 // millionths of a US dollar
}

// AICall is a call about to be made; Cost is the most it can cost.
type AICall struct {
	Board, Person, IP string
	Cost              int64 // the worst real cost, in millionths of a US dollar
	Price             int64 // what the payer is charged (R-166), same unit
	Better            bool  // the dearer model
	Payer             int64 // the account whose credits pay for it (R-148); 0: none
}

// MicroPerCredit: one AI credit is 0.001 USD of real cost (R-148).
const MicroPerCredit = 1000

// ErrNegativeCredits: taking credits away would leave less than nothing.
var ErrNegativeCredits = errors.New("store: credits below zero")

// AILimitError says which limit refused a call: "busy", "gap", "person", "board", "server",
// "better", "budget" or "credits". RetryAt is when it opens again (zero for "busy" and "credits").
type AILimitError struct {
	Limit   string
	RetryAt time.Time
}

func (e *AILimitError) Error() string { return "ai limit: " + e.Limit }

// ReserveAICall checks every limit and books the call's worst cost in one transaction, so that
// calls made at the same moment cannot pass a limit together.
func (s *Store) ReserveAICall(c AICall, l AILimits, at time.Time) (int64, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	at = at.UTC()
	day := time.Date(at.Year(), at.Month(), at.Day(), 0, 0, 0, 0, time.UTC)
	month := time.Date(at.Year(), at.Month(), 1, 0, 0, 0, 0, time.UTC)
	var qerr error
	num := func(q string, args ...any) (n int64) {
		if qerr == nil {
			qerr = tx.QueryRow(q, args...).Scan(&n)
		}
		return n
	}
	spent := num("SELECT COALESCE(SUM(cost), 0) FROM ai_calls WHERE created_at >= ?", unix(month))
	server := num("SELECT COUNT(*) FROM ai_calls WHERE created_at >= ?", unix(day))
	board := num("SELECT COUNT(*) FROM ai_calls WHERE created_at >= ? AND board_id = ?", unix(day), c.Board)
	person := num("SELECT COUNT(*) FROM ai_calls WHERE created_at >= ? AND (person = ? OR ip = ?)", unix(day), c.Person, c.IP)
	better := num("SELECT COUNT(*) FROM ai_calls WHERE created_at >= ? AND board_id = ? AND better = 1", unix(day), c.Board)
	busy := num("SELECT COUNT(*) FROM ai_calls WHERE running = 1 AND board_id = ?", c.Board)
	last := num("SELECT COALESCE(MAX(created_at), 0) FROM ai_calls WHERE person = ? OR ip = ?", c.Person, c.IP)
	var balance int64
	if c.Payer != 0 && qerr == nil {
		balance, qerr = aiBalance(tx, c.Payer)
	}
	if qerr != nil {
		return 0, qerr
	}
	tomorrow := day.AddDate(0, 0, 1)
	switch {
	case spent+c.Cost > l.MonthBudget:
		return 0, &AILimitError{"budget", month.AddDate(0, 1, 0)}
	case c.Payer != 0 && balance < c.Price:
		return 0, &AILimitError{Limit: "credits"}
	case server >= int64(l.PerDay):
		return 0, &AILimitError{"server", tomorrow}
	case board >= int64(l.PerBoardDay):
		return 0, &AILimitError{"board", tomorrow}
	case person >= int64(l.PerPersonDay):
		return 0, &AILimitError{"person", tomorrow}
	case c.Better && better >= int64(l.BetterPerBoardDay):
		return 0, &AILimitError{"better", tomorrow}
	case busy > 0:
		return 0, &AILimitError{Limit: "busy"}
	case last != 0 && at.Sub(time.Unix(last, 0)) < l.MinGap:
		return 0, &AILimitError{"gap", time.Unix(last, 0).Add(l.MinGap)}
	}
	res, err := tx.Exec("INSERT INTO ai_calls (board_id, person, ip, cost, price, better, payer, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
		c.Board, c.Person, c.IP, c.Cost, c.Price, c.Better, c.Payer, unix(at))
	if err != nil {
		return 0, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return 0, err
	}
	return id, tx.Commit()
}

func aiBalance(q queryRower, userID int64) (int64, error) {
	var b int64
	err := q.QueryRow(`SELECT
		COALESCE((SELECT SUM(amount) FROM ai_credit_grants WHERE user_id = ?1), 0) * ?2
		- COALESCE((SELECT SUM(price) FROM ai_calls WHERE payer = ?1), 0)`, userID, MicroPerCredit).Scan(&b)
	return b, err
}

// AIBalance is what an account has left of its AI credits, in millionths of a US dollar; calls
// still running hold their price.
func (s *Store) AIBalance(userID int64) (int64, error) { return aiBalance(s.db, userID) }

// GrantAICredits gives an account credits, or takes them with a negative amount, and returns the
// new balance (millionths of a US dollar). ErrNotFound for a missing account, ErrNegativeCredits
// when less than nothing would be left.
func (s *Store) GrantAICredits(userID, credits int64, at time.Time) (int64, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	var one int
	if err := tx.QueryRow("SELECT 1 FROM users WHERE id = ?", userID).Scan(&one); err != nil {
		return 0, notFound(err)
	}
	b, err := aiBalance(tx, userID)
	if err != nil {
		return 0, err
	}
	b += credits * MicroPerCredit
	if b < 0 {
		return 0, ErrNegativeCredits
	}
	if _, err := tx.Exec("INSERT INTO ai_credit_grants (user_id, amount, created_at) VALUES (?, ?, ?)", userID, credits, unix(at)); err != nil {
		return 0, err
	}
	return b, tx.Commit()
}

// ExtendAICall adds another round's worst cost to a running call (R-154): the month budget is
// checked again in one transaction; the counting limits are not, since it is still one question,
// and the price stays (R-166).
func (s *Store) ExtendAICall(id, extra int64, l AILimits, at time.Time) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	at = at.UTC()
	month := time.Date(at.Year(), at.Month(), 1, 0, 0, 0, 0, time.UTC)
	var spent int64
	if err := tx.QueryRow("SELECT COALESCE(SUM(cost), 0) FROM ai_calls WHERE created_at >= ?", unix(month)).Scan(&spent); err != nil {
		return err
	}
	if spent+extra > l.MonthBudget {
		return &AILimitError{"budget", month.AddDate(0, 1, 0)}
	}
	res, err := tx.Exec("UPDATE ai_calls SET cost = cost + ? WHERE id = ?", extra, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return tx.Commit()
}

// SettleAICall ends a call: its reserved cost becomes the real one and its price what is charged
// (0 for a failed answer, R-166).
func (s *Store) SettleAICall(id, cost, price int64, in, out int) error {
	_, err := s.db.Exec("UPDATE ai_calls SET running = 0, cost = ?, price = ?, tokens_in = ?, tokens_out = ? WHERE id = ?", cost, price, in, out, id)
	return err
}

// EndAICall ends a call whose real cost is unknown: the reserved cost stays, and price is what
// is charged.
func (s *Store) EndAICall(id, price int64) error {
	_, err := s.db.Exec("UPDATE ai_calls SET running = 0, price = ? WHERE id = ?", price, id)
	return err
}

// ReleaseRunningAICalls ends calls cut off by a restart. Their reserved cost stays, since the
// provider may well have billed them, but nobody is charged for an answer they never got (R-166).
func (s *Store) ReleaseRunningAICalls() error {
	_, err := s.db.Exec("UPDATE ai_calls SET running = 0, price = 0 WHERE running = 1")
	return err
}

// AIBoardCallsSince counts a board's calls from `from` on.
func (s *Store) AIBoardCallsSince(boardID string, from time.Time) (n int, err error) {
	err = s.db.QueryRow("SELECT COUNT(*) FROM ai_calls WHERE board_id = ? AND created_at >= ?", boardID, unix(from)).Scan(&n)
	return n, err
}

// AIBetterCallsSince counts a board's calls of the dearer model from `from` on.
func (s *Store) AIBetterCallsSince(boardID string, from time.Time) (n int, err error) {
	err = s.db.QueryRow("SELECT COUNT(*) FROM ai_calls WHERE board_id = ? AND created_at >= ? AND better = 1", boardID, unix(from)).Scan(&n)
	return n, err
}

// AIEnabledBy returns the account that turned the board's chat on, 0 while it is off.
func (s *Store) AIEnabledBy(boardID string) (id int64, err error) {
	err = s.db.QueryRow("SELECT enabled_by FROM ai_boards WHERE board_id = ?", boardID).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, nil
	}
	return id, err
}

// SetAIEnabled turns a board's chat on in the name of userID, or off when userID is 0.
func (s *Store) SetAIEnabled(boardID string, userID int64) error {
	if userID == 0 {
		_, err := s.db.Exec("DELETE FROM ai_boards WHERE board_id = ?", boardID)
		return err
	}
	_, err := s.db.Exec("INSERT INTO ai_boards (board_id, enabled_by) VALUES (?, ?) ON CONFLICT(board_id) DO UPDATE SET enabled_by = excluded.enabled_by", boardID, userID)
	return err
}

// AIThread is one task discussed with the model. Image is the picture of the selection.
type AIThread struct {
	ID, BoardID, Status, Author, Task, Error, Mime string
	// Place is where the picture was taken on the board, as the client sent it (R-157).
	Place     string
	Image     []byte
	CreatedAt time.Time
	Messages  []AIMessage
}

// AIMessage is a question ("user") or an answer ("assistant") in a thread.
type AIMessage struct {
	ID                                    int64
	Role, Mode, Author, Text, Status, Err string
	// Calc is the calculations behind an answer as JSON (R-154), "" when there were none.
	Calc string
}

// CreateAIThread stores a new thread and drops the board's oldest ones above keep.
func (s *Store) CreateAIThread(t AIThread, keep int) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec("INSERT INTO ai_threads (id, board_id, status, author, task, mime, image, place, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
		t.ID, t.BoardID, t.Status, t.Author, t.Task, t.Mime, t.Image, t.Place, unix(t.CreatedAt)); err != nil {
		return err
	}
	if _, err := tx.Exec("DELETE FROM ai_threads WHERE board_id = ?1 AND id NOT IN (SELECT id FROM ai_threads WHERE board_id = ?1 ORDER BY created_at DESC, rowid DESC LIMIT ?2)",
		t.BoardID, keep); err != nil {
		return err
	}
	return tx.Commit()
}

// SetAIThread changes a thread's status, task and error.
func (s *Store) SetAIThread(id, status, task, errMsg string) error {
	_, err := s.db.Exec("UPDATE ai_threads SET status = ?, task = ?, error = ? WHERE id = ?", status, task, errMsg, id)
	return err
}

// DeleteAIThread removes a board's thread; ErrNotFound when the board has no such thread.
func (s *Store) DeleteAIThread(boardID, id string) error {
	res, err := s.db.Exec("DELETE FROM ai_threads WHERE board_id = ? AND id = ?", boardID, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// AIThread returns one thread of a board with its picture and messages.
func (s *Store) AIThread(boardID, id string) (AIThread, error) {
	t := AIThread{ID: id, BoardID: boardID}
	var created int64
	err := s.db.QueryRow("SELECT status, author, task, error, mime, image, place, created_at FROM ai_threads WHERE board_id = ? AND id = ?", boardID, id).
		Scan(&t.Status, &t.Author, &t.Task, &t.Error, &t.Mime, &t.Image, &t.Place, &created)
	if err != nil {
		return AIThread{}, notFound(err)
	}
	t.CreatedAt = time.Unix(created, 0)
	t.Messages, err = s.aiMessages(id)
	return t, err
}

// AIThreads lists a board's threads, oldest first, with messages and without pictures.
func (s *Store) AIThreads(boardID string) ([]AIThread, error) {
	rows, err := s.db.Query("SELECT id, status, author, task, error, place, created_at FROM ai_threads WHERE board_id = ? ORDER BY created_at, rowid", boardID)
	if err != nil {
		return nil, err
	}
	var out []AIThread
	for rows.Next() {
		t := AIThread{BoardID: boardID}
		var created int64
		if err := rows.Scan(&t.ID, &t.Status, &t.Author, &t.Task, &t.Error, &t.Place, &created); err != nil {
			rows.Close()
			return nil, err
		}
		t.CreatedAt = time.Unix(created, 0)
		out = append(out, t)
	}
	rows.Close() // the single connection must be free for the messages
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i := range out {
		if out[i].Messages, err = s.aiMessages(out[i].ID); err != nil {
			return nil, err
		}
	}
	return out, nil
}

func (s *Store) aiMessages(threadID string) ([]AIMessage, error) {
	rows, err := s.db.Query("SELECT id, role, mode, author, text, status, error, calc FROM ai_messages WHERE thread_id = ? ORDER BY id", threadID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []AIMessage
	for rows.Next() {
		var m AIMessage
		if err := rows.Scan(&m.ID, &m.Role, &m.Mode, &m.Author, &m.Text, &m.Status, &m.Err, &m.Calc); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

// AddAIExchange stores a question and an empty pending answer, and returns the answer's id.
func (s *Store) AddAIExchange(threadID, mode, author, text string, at time.Time) (int64, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	const q = "INSERT INTO ai_messages (thread_id, role, mode, author, text, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
	if _, err := tx.Exec(q, threadID, "user", mode, author, text, AIDone, unix(at)); err != nil {
		return 0, fmt.Errorf("question: %w", err)
	}
	res, err := tx.Exec(q, threadID, "assistant", mode, "", "", AIPending, unix(at))
	if err != nil {
		return 0, fmt.Errorf("answer: %w", err)
	}
	id, err := res.LastInsertId()
	if err != nil {
		return 0, err
	}
	return id, tx.Commit()
}

// FinishAIMessage stores an answer in the style it was given in (R-151); an empty mode keeps
// the one it was asked in, calc holds the calculations behind it (R-154), and a non-empty errMsg
// marks it failed.
func (s *Store) FinishAIMessage(id int64, mode, text, calc, errMsg string) error {
	status := AIDone
	if errMsg != "" {
		status = AIFailed
	}
	_, err := s.db.Exec("UPDATE ai_messages SET mode = COALESCE(NULLIF(?, ''), mode), text = ?, calc = ?, status = ?, error = ? WHERE id = ?", mode, text, calc, status, errMsg, id)
	return err
}

// InterruptAIChat closes what a restart cut off: pending answers fail, and a thread being read
// goes to its draft for the person to fill in.
func (s *Store) InterruptAIChat(msg string) error {
	if _, err := s.db.Exec("UPDATE ai_messages SET status = ?, error = ? WHERE status = ?", AIFailed, msg, AIPending); err != nil {
		return err
	}
	if _, err := s.db.Exec("UPDATE ai_threads SET status = ?, error = ? WHERE status = ?", AIThreadDraft, msg, AIThreadReading); err != nil {
		return err
	}
	return s.ReleaseRunningAICalls()
}
