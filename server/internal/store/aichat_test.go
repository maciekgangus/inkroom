package store

import (
	"errors"
	"sync"
	"testing"
	"time"
)

var aiLimits = AILimits{PerPersonDay: 3, PerBoardDay: 5, PerDay: 6, MinGap: 10 * time.Second, MonthBudget: 1000}

var aiT0 = time.Date(2026, 12, 4, 12, 0, 0, 0, time.UTC)

func reserve(s *Store, board, person, ip string, cost int64, at time.Time) (int64, error) {
	return s.ReserveAICall(AICall{Board: board, Person: person, IP: ip, Cost: cost}, aiLimits, at)
}

func limitOf(t *testing.T, err error) string {
	t.Helper()
	var le *AILimitError
	if !errors.As(err, &le) {
		t.Fatalf("want a limit error, got %v", err)
	}
	return le.Limit
}

// settled reserves a call and finishes it at once, so only the counting limits remain.
func settled(t *testing.T, s *Store, board, person, ip string, cost int64, at time.Time) {
	t.Helper()
	id, err := reserve(s, board, person, ip, cost, at)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.SettleAICall(id, cost, 0, 1, 1); err != nil {
		t.Fatal(err)
	}
}

func TestAILimitsPerPersonAndGap(t *testing.T) {
	s := open(t)
	settled(t, s, "b1", "g:1", "ip1", 1, aiT0)
	_, err := reserve(s, "b2", "g:1", "ip2", 1, aiT0.Add(5*time.Second))
	if got := limitOf(t, err); got != "gap" {
		t.Fatalf("got %s", got)
	}
	// A new cookie from the same address is the same caller.
	_, err = reserve(s, "b2", "g:new", "ip1", 1, aiT0.Add(5*time.Second))
	if got := limitOf(t, err); got != "gap" {
		t.Fatalf("got %s", got)
	}
	settled(t, s, "b1", "g:1", "ip1", 1, aiT0.Add(time.Minute))
	settled(t, s, "b2", "g:1", "ip1", 1, aiT0.Add(2*time.Minute))
	_, err = reserve(s, "b3", "g:other", "ip1", 1, aiT0.Add(3*time.Minute))
	if got := limitOf(t, err); got != "person" {
		t.Fatalf("got %s", got)
	}
	if _, err = reserve(s, "b3", "g:1", "ip1", 1, aiT0.Add(24*time.Hour)); err != nil {
		t.Fatalf("next day: %v", err)
	}
}

func TestAILimitsPerBoardServerAndBusy(t *testing.T) {
	s := open(t)
	if _, err := reserve(s, "b1", "p0", "i0", 1, aiT0); err != nil {
		t.Fatal(err)
	}
	_, err := reserve(s, "b1", "p1", "i1", 1, aiT0)
	if got := limitOf(t, err); got != "busy" {
		t.Fatalf("got %s", got)
	}
	if err := s.ReleaseRunningAICalls(); err != nil {
		t.Fatal(err)
	}
	for i, p := range []string{"p1", "p2", "p3", "p4"} {
		settled(t, s, "b1", p, p, 1, aiT0.Add(time.Duration(i)*time.Second))
	}
	_, err = reserve(s, "b1", "p5", "p5", 1, aiT0)
	if got := limitOf(t, err); got != "board" {
		t.Fatalf("got %s", got)
	}
	settled(t, s, "b2", "p6", "p6", 1, aiT0)
	_, err = reserve(s, "b3", "p7", "p7", 1, aiT0)
	if got := limitOf(t, err); got != "server" {
		t.Fatalf("got %s", got)
	}
}

func TestAIMonthBudget(t *testing.T) {
	s := open(t)
	id, err := reserve(s, "b1", "p1", "i1", 900, aiT0)
	if err != nil {
		t.Fatal(err)
	}
	// The reservation counts before the answer comes.
	_, err = reserve(s, "b2", "p2", "i2", 200, aiT0)
	if got := limitOf(t, err); got != "budget" {
		t.Fatalf("got %s", got)
	}
	// Settling replaces it with what was really spent.
	if err := s.SettleAICall(id, 100, 0, 10, 20); err != nil {
		t.Fatal(err)
	}
	settled(t, s, "b2", "p2", "i2", 900, aiT0)
	_, err = reserve(s, "b3", "p3", "i3", 1, aiT0.Add(48*time.Hour))
	if got := limitOf(t, err); got != "budget" {
		t.Fatalf("got %s", got)
	}
	if _, err := reserve(s, "b3", "p3", "i3", 1, time.Date(2027, 1, 1, 0, 0, 1, 0, time.UTC)); err != nil {
		t.Fatalf("next month: %v", err)
	}
}

func TestAIBudgetHoldsUnderConcurrency(t *testing.T) {
	s := open(t)
	var wg sync.WaitGroup
	var mu sync.Mutex
	ok := 0
	for i := range 20 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			p := string(rune('a' + i))
			_, err := s.ReserveAICall(AICall{Board: p, Person: p, IP: p, Cost: 400},
				AILimits{PerPersonDay: 100, PerBoardDay: 100, PerDay: 100, MonthBudget: 1000}, aiT0)
			if err == nil {
				mu.Lock()
				ok++
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	if ok != 2 {
		t.Fatalf("%d calls fit a budget for 2", ok)
	}
}

func TestAIThreadsAndSpendOutliveNothingAndEverything(t *testing.T) {
	s := open(t)
	u := user(t, s, "a@example.com")
	if _, err := s.CreateBoard("b1", u.ID, "B"); err != nil {
		t.Fatal(err)
	}
	if by, err := s.AIEnabledBy("b1"); err != nil || by != 0 {
		t.Fatalf("off by default: %d %v", by, err)
	}
	if err := s.SetAIEnabled("b1", u.ID); err != nil {
		t.Fatal(err)
	}
	if by, _ := s.AIEnabledBy("b1"); by != u.ID {
		t.Fatalf("enabled by %d", by)
	}
	if err := s.CreateAIThread(AIThread{ID: "t1", BoardID: "b1", Status: AIThreadReading, Author: "Ola", Image: []byte("png"), Mime: "image/png", CreatedAt: aiT0}, 2); err != nil {
		t.Fatal(err)
	}
	if err := s.SetAIThread("t1", AIThreadDraft, "x^2", ""); err != nil {
		t.Fatal(err)
	}
	mid, err := s.AddAIExchange("t1", "hint", "Ola", "pytanie", aiT0)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.FinishAIMessage(mid, "", "odpowiedź", "", ""); err != nil {
		t.Fatal(err)
	}
	th, err := s.AIThread("b1", "t1")
	if err != nil || th.Task != "x^2" || len(th.Messages) != 2 || th.Messages[1].Text != "odpowiedź" || th.Messages[1].Status != AIDone {
		t.Fatalf("%+v %v", th, err)
	}
	if _, err := s.AIThread("other", "t1"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("a thread is reached through its board only: %v", err)
	}
	// Only the newest threads of a board are kept.
	for i, id := range []string{"t2", "t3"} {
		if err := s.CreateAIThread(AIThread{ID: id, BoardID: "b1", Status: AIThreadDraft, CreatedAt: aiT0.Add(time.Duration(i+1) * time.Second)}, 2); err != nil {
			t.Fatal(err)
		}
	}
	list, err := s.AIThreads("b1")
	if err != nil || len(list) != 2 || list[0].ID != "t2" || list[1].ID != "t3" {
		t.Fatalf("%+v %v", list, err)
	}
	settled(t, s, "b1", "p", "i", 1000, aiT0)
	if err := s.DeleteBoard("b1"); err != nil {
		t.Fatal(err)
	}
	var n int
	s.db.QueryRow("SELECT (SELECT COUNT(*) FROM ai_threads) + (SELECT COUNT(*) FROM ai_messages) + (SELECT COUNT(*) FROM ai_boards)").Scan(&n)
	if n != 0 {
		t.Fatalf("%d rows left of a deleted board", n)
	}
	// Deleting the board does not give the money back.
	_, err = reserve(s, "b9", "p9", "i9", 1, aiT0)
	if got := limitOf(t, err); got != "budget" {
		t.Fatalf("got %s", got)
	}
}

func TestAILimitOfTheBetterModelPerBoard(t *testing.T) {
	s := open(t)
	l := AILimits{PerPersonDay: 100, PerBoardDay: 100, PerDay: 100, BetterPerBoardDay: 1, MonthBudget: 1000}
	better := func(board, person string) (int64, error) {
		return s.ReserveAICall(AICall{Board: board, Person: person, IP: person, Cost: 1, Better: true}, l, aiT0)
	}
	id, err := better("b1", "p1")
	if err != nil {
		t.Fatal(err)
	}
	if err := s.EndAICall(id, 0); err != nil {
		t.Fatal(err)
	}
	_, err = better("b1", "p2")
	if got := limitOf(t, err); got != "better" {
		t.Fatalf("limit = %q", got)
	}
	// the cheap model and other boards are not affected
	if _, err := s.ReserveAICall(AICall{Board: "b1", Person: "p3", IP: "p3", Cost: 1}, l, aiT0); err != nil {
		t.Fatal(err)
	}
	if _, err := better("b2", "p4"); err != nil {
		t.Fatal(err)
	}
	if n, err := s.AIBetterCallsSince("b1", aiT0.Add(-time.Hour)); err != nil || n != 1 {
		t.Fatalf("better calls = %d, %v", n, err)
	}
}

func TestAICreditsAreGrantedReservedAndSettled(t *testing.T) {
	s := open(t)
	u, err := s.CreateUser("c@example.com", "hash")
	if err != nil {
		t.Fatal(err)
	}
	l := AILimits{PerPersonDay: 100, PerBoardDay: 100, PerDay: 100, MonthBudget: 1_000_000}
	call := func(board string, cost int64) (int64, error) {
		return s.ReserveAICall(AICall{Board: board, Person: "u:1", IP: board, Cost: 1, Price: cost, Payer: u.ID}, l, aiT0)
	}
	// a new account has nothing to pay with
	if _, err := call("b0", 1); limitOf(t, err) != "credits" {
		t.Fatalf("want the credits limit, got %v", err)
	}
	if bal, err := s.GrantAICredits(u.ID, 10, aiT0); err != nil || bal != 10*MicroPerCredit {
		t.Fatalf("balance %d, %v", bal, err)
	}
	// the price is held while the call runs (R-166)...
	id, err := call("b1", 8000)
	if err != nil {
		t.Fatal(err)
	}
	if bal, _ := s.AIBalance(u.ID); bal != 2000 {
		t.Fatalf("balance while running = %d", bal)
	}
	if _, err := call("b2", 2001); limitOf(t, err) != "credits" {
		t.Fatalf("a call above the balance passed: %v", err)
	}
	// ...and what is charged in the end is paid, whatever the call really cost
	if err := s.SettleAICall(id, 99999, 1500, 10, 10); err != nil {
		t.Fatal(err)
	}
	if bal, _ := s.AIBalance(u.ID); bal != 8500 {
		t.Fatalf("balance after settling = %d", bal)
	}
	// calls without a payer touch no balance
	if _, err := s.ReserveAICall(AICall{Board: "b3", Person: "g:x", IP: "x", Cost: 5}, l, aiT0); err != nil {
		t.Fatal(err)
	}
	if bal, _ := s.AIBalance(u.ID); bal != 8500 {
		t.Fatalf("balance = %d", bal)
	}
}

func TestAICreditsNeverGoBelowZero(t *testing.T) {
	s := open(t)
	u, err := s.CreateUser("n@example.com", "hash")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.GrantAICredits(u.ID, 5, aiT0); err != nil {
		t.Fatal(err)
	}
	if _, err := s.GrantAICredits(u.ID, -6, aiT0); !errors.Is(err, ErrNegativeCredits) {
		t.Fatalf("taking more than there is: %v", err)
	}
	if bal, err := s.GrantAICredits(u.ID, -5, aiT0); err != nil || bal != 0 {
		t.Fatalf("taking all: %d, %v", bal, err)
	}
	if _, err := s.GrantAICredits(999, 5, aiT0); !errors.Is(err, ErrNotFound) {
		t.Fatalf("missing account: %v", err)
	}
}

func TestAICreditsOfADeletedAccountDoNotPassToTheNextOne(t *testing.T) {
	s := open(t)
	u, err := s.CreateUser("d@example.com", "hash")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.GrantAICredits(u.ID, 5, aiT0); err != nil {
		t.Fatal(err)
	}
	l := AILimits{PerPersonDay: 100, PerBoardDay: 100, PerDay: 100, MonthBudget: 1_000_000}
	if _, err := s.ReserveAICall(AICall{Board: "b", Person: "u", IP: "i", Cost: 3000, Price: 3000, Payer: u.ID}, l, aiT0); err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteUser(u.ID); err != nil {
		t.Fatal(err)
	}
	// SQLite may give the freed id to the next account
	v, err := s.CreateUser("e@example.com", "hash")
	if err != nil {
		t.Fatal(err)
	}
	if bal, err := s.AIBalance(v.ID); err != nil || bal != 0 {
		t.Fatalf("new account starts with %d, %v", bal, err)
	}
	// the month budget still counts what the deleted account spent
	if _, err := s.ReserveAICall(AICall{Board: "b2", Person: "x", IP: "y", Cost: 1_000_000 - 2999}, l, aiT0); limitOf(t, err) != "budget" {
		t.Fatalf("spend vanished with the account: %v", err)
	}
}

// A calculation round (R-154) adds its worst cost to the call already reserved: the month budget
// is checked again, the counting limits are not, and the price stays as it was (R-166).
func TestAICallIsExtendedForAnotherRound(t *testing.T) {
	s := open(t)
	u, err := s.CreateUser("r@example.com", "hash")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.GrantAICredits(u.ID, 10, aiT0); err != nil {
		t.Fatal(err)
	}
	l := AILimits{PerPersonDay: 1, PerBoardDay: 1, PerDay: 1, MinGap: time.Hour, MonthBudget: 20000}
	id, err := s.ReserveAICall(AICall{Board: "b", Person: "u", IP: "i", Cost: 4000, Price: 2000, Payer: u.ID}, l, aiT0)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.ExtendAICall(id, 16001, l, aiT0); limitOf(t, err) != "budget" {
		t.Fatalf("a round above the budget passed: %v", err)
	}
	if err := s.ExtendAICall(id, 12000, l, aiT0); err != nil {
		t.Fatalf("a round within the budget, above the credits: %v", err)
	}
	if bal, _ := s.AIBalance(u.ID); bal != 8000 {
		t.Fatalf("balance while running = %d", bal)
	}
	if err := s.SettleAICall(id, 5000, 2000, 1, 1); err != nil {
		t.Fatal(err)
	}
	if bal, _ := s.AIBalance(u.ID); bal != 8000 {
		t.Fatalf("balance after settling = %d", bal)
	}
}

// A call cut off by a restart failed: it is charged nothing, but its cost stays in the budget.
func TestAICallCutOffByARestartIsFree(t *testing.T) {
	s := open(t)
	u, err := s.CreateUser("x@example.com", "hash")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.GrantAICredits(u.ID, 10, aiT0); err != nil {
		t.Fatal(err)
	}
	l := AILimits{PerPersonDay: 9, PerBoardDay: 9, PerDay: 9, MonthBudget: 5000}
	if _, err := s.ReserveAICall(AICall{Board: "b", Person: "u", IP: "i", Cost: 4000, Price: 3000, Payer: u.ID}, l, aiT0); err != nil {
		t.Fatal(err)
	}
	if err := s.ReleaseRunningAICalls(); err != nil {
		t.Fatal(err)
	}
	if bal, _ := s.AIBalance(u.ID); bal != 10*MicroPerCredit {
		t.Fatalf("balance = %d", bal)
	}
	if _, err := s.ReserveAICall(AICall{Board: "c", Person: "v", IP: "j", Cost: 1001}, l, aiT0); limitOf(t, err) != "budget" {
		t.Fatalf("the cost left the budget: %v", err)
	}
}

func TestAIAnswerKeepsItsCalculations(t *testing.T) {
	s := open(t)
	u := user(t, s, "k@example.com")
	if _, err := s.CreateBoard("b1", u.ID, "B"); err != nil {
		t.Fatal(err)
	}
	if err := s.CreateAIThread(AIThread{ID: "t1", BoardID: "b1", Status: AIThreadReady, CreatedAt: aiT0}, 5); err != nil {
		t.Fatal(err)
	}
	mid, err := s.AddAIExchange("t1", "solve", "Ola", "", aiT0)
	if err != nil {
		t.Fatal(err)
	}
	calc := `[{"code":"print(1+1)","output":"2\n"}]`
	if err := s.FinishAIMessage(mid, "", "Wynik: 2", calc, ""); err != nil {
		t.Fatal(err)
	}
	th, err := s.AIThread("b1", "t1")
	if err != nil || th.Messages[1].Calc != calc || th.Messages[0].Calc != "" {
		t.Fatalf("%+v %v", th.Messages, err)
	}
}
