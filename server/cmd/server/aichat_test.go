package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/maciekgangus/inkroom/server/internal/calc"
	"github.com/maciekgangus/inkroom/server/internal/llm"
	"github.com/maciekgangus/inkroom/server/internal/store"
)

type stubModel struct {
	mu    sync.Mutex
	calls []llm.Request
	fail  error
	// out is what the model says, in pieces; by default a short answer.
	out []string
	// rounds are the tool calls of the next answers that offer tools, one list per round
	// (R-154); a request that forbids tools gets none.
	rounds [][]llm.ToolCall
	// says, when set, is what each next answer says instead of out, one list per call.
	says [][]string
}

func (m *stubModel) Stream(_ context.Context, req llm.Request, on func(string)) (llm.Usage, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.calls = append(m.calls, req)
	if m.fail != nil {
		return llm.Usage{Known: true}, m.fail
	}
	if m.out == nil && m.says == nil {
		on("odpowiedź $x$")
	}
	out := m.out
	if len(m.says) > 0 {
		out, m.says = m.says[0], m.says[1:]
	}
	for _, d := range out {
		on(d)
	}
	u := llm.Usage{In: 1000, Out: 100, CostUSD: -1, Known: true}
	if len(req.Tools) > 0 && !req.NoTools && len(m.rounds) > 0 {
		u.Calls, m.rounds = m.rounds[0], m.rounds[1:]
	}
	return u, nil
}

// stubCalc runs nothing: it answers every code with its output, and records the code.
type stubCalc struct {
	mu    sync.Mutex
	codes []string
	out   calc.Result
}

func (c *stubCalc) Run(_ context.Context, code string) (calc.Result, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.codes = append(c.codes, code)
	return c.out, nil
}

func (m *stubModel) n() int { m.mu.Lock(); defer m.mu.Unlock(); return len(m.calls) }

func pngData(t *testing.T, w, h int) string {
	t.Helper()
	var b bytes.Buffer
	if err := png.Encode(&b, image.NewGray(image.Rect(0, 0, w, h))); err != nil {
		t.Fatal(err)
	}
	return "data:image/png;base64," + base64.StdEncoding.EncodeToString(b.Bytes())
}

// chatBoard is a teacher's board with the chat on and a model stub behind it.
func chatBoard(t *testing.T) (*httptest.Server, *app, *stubModel, user, string) {
	t.Helper()
	srv, a, _ := testApp(t)
	m := &stubModel{}
	cfg := defaultAIConfig()
	cfg.limits.MinGap = 0
	a.configureAI(m, cfg)
	owner := register(t, srv, "a@example.com")
	makeTeacher(t, srv, &owner, true)
	grantCredits(t, a, "a@example.com", 1000)
	id := createBoard(t, srv, owner, "Matma")
	if got := status(call(t, srv, "PUT", "/api/boards/"+id+"/chat", `{"enabled":true}`, &owner)); got != http.StatusNoContent {
		t.Fatalf("enable: %d", got)
	}
	return srv, a, m, owner, id
}

// grantCredits gives an account AI credits as the admin would (R-148).
func grantCredits(t *testing.T, a *app, email string, n int64) {
	t.Helper()
	u, err := a.st.UserByEmail(email)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := a.st.GrantAICredits(u.ID, n, time.Now()); err != nil {
		t.Fatal(err)
	}
}

// waitThread polls the chat until the first thread satisfies ok.
func waitThread(t *testing.T, srv *httptest.Server, board string, u *user, ok func(map[string]any) bool) map[string]any {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for {
		m := decode(t, call(t, srv, "GET", "/api/boards/"+board+"/chat", "", u))
		if list, _ := m["threads"].([]any); len(list) > 0 && ok(list[0].(map[string]any)) {
			return list[0].(map[string]any)
		}
		if time.Now().After(deadline) {
			t.Fatalf("chat: %v", m)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func isDraft(th map[string]any) bool { return th["status"] == "draft" }

func TestChatReadsThenAnswersAfterConfirmation(t *testing.T) {
	srv, _, m, owner, id := chatBoard(t)
	base := "/api/boards/" + id + "/chat/threads"
	r := call(t, srv, "POST", base, `{"image":"`+pngData(t, 20, 10)+`"}`, &owner)
	if r.StatusCode != http.StatusAccepted {
		t.Fatalf("new thread: %d %v", r.StatusCode, decode(t, r))
	}
	tid := decode(t, r)["id"].(string)
	th := waitThread(t, srv, id, &owner, isDraft)
	if th["task"] != "odpowiedź $x$" {
		t.Fatalf("transcription: %v", th)
	}
	msgs := base + "/" + tid + "/messages"
	if got := status(call(t, srv, "POST", msgs, `{"mode":"hint"}`, &owner)); got != http.StatusConflict {
		t.Fatalf("asking before confirming: %d", got)
	}
	if got := status(call(t, srv, "PUT", base+"/"+tid, `{"task":"Poprawiona $x^2$"}`, &owner)); got != http.StatusNoContent {
		t.Fatalf("confirm: %d", got)
	}
	if got := status(call(t, srv, "POST", msgs, `{"mode":"system prompt"}`, &owner)); got != http.StatusBadRequest {
		t.Fatalf("unknown mode: %d", got)
	}
	if got := status(call(t, srv, "POST", msgs, `{"mode":"hint"}`, &owner)); got != http.StatusAccepted {
		t.Fatalf("hint: %d", got)
	}
	th = waitThread(t, srv, id, &owner, func(th map[string]any) bool {
		l, _ := th["messages"].([]any)
		return len(l) == 2 && l[1].(map[string]any)["status"] == "done"
	})
	if a := th["messages"].([]any)[1].(map[string]any); a["text"] != "odpowiedź $x$" {
		t.Fatalf("answer: %v", a)
	}
	req := m.calls[1]
	if req.MaxTokens <= 0 || req.MaxTokens > 7000 || req.Messages[0].Image == nil || !strings.Contains(req.Messages[0].Text, "Poprawiona $x^2$") {
		t.Fatalf("request: %+v", req)
	}
	if got := status(call(t, srv, "GET", base+"/"+tid+"/image", "", &owner)); got != http.StatusOK {
		t.Fatalf("image: %d", got)
	}
}

func TestOnlyATeacherOwnerTurnsTheChatOn(t *testing.T) {
	srv, a, _ := testApp(t)
	a.configureAI(&stubModel{}, defaultAIConfig())
	owner := register(t, srv, "a@example.com")
	other := register(t, srv, "b@example.com")
	makeTeacher(t, srv, &other, true)
	id := createBoard(t, srv, owner, "Matma")
	path := "/api/boards/" + id + "/chat"
	for _, c := range []struct {
		u    *user
		want int
	}{{nil, 401}, {&owner, 403}, {&other, 403}} {
		if got := status(call(t, srv, "PUT", path, `{"enabled":true}`, c.u)); got != c.want {
			t.Fatalf("got %d, want %d", got, c.want)
		}
	}
	if got := status(call(t, srv, "POST", path+"/threads", `{"image":"`+pngData(t, 2, 2)+`"}`, &owner)); got != http.StatusForbidden {
		t.Fatalf("asking while off: %d", got)
	}
}

func TestLosingTheTeacherRoleStopsTheChat(t *testing.T) {
	srv, a, m, owner, id := chatBoard(t)
	u, _ := a.st.UserByEmail("a@example.com")
	if err := a.st.SetTeacher(u.ID, false); err != nil {
		t.Fatal(err)
	}
	if got := status(call(t, srv, "POST", "/api/boards/"+id+"/chat/threads", `{"image":"`+pngData(t, 2, 2)+`"}`, &owner)); got != http.StatusForbidden {
		t.Fatalf("got %d", got)
	}
	if m.n() != 0 {
		t.Fatal("the model was called")
	}
}

// R-148: the one who asks pays, so a guest has to log in first; a student asks with their own
// credits until drawing is taken away.
func TestGuestsLogInToAskAndStudentsAskUntilDrawingIsTakenAway(t *testing.T) {
	srv, a, m, owner, id := chatBoard(t)
	path := "/api/boards/" + id + "/chat"
	body := `{"image":"` + pngData(t, 2, 2) + `","author":"Uczeń"}`
	r := call(t, srv, "GET", path, "", nil)
	var guest user
	for _, c := range r.Cookies() {
		if c.Name == guestCookie {
			guest = user{c}
		}
	}
	r.Body.Close()
	if m := decode(t, call(t, srv, "GET", path, "", &guest)); m["canAsk"] != false || m["loggedIn"] != false || m["credits"] != nil {
		t.Fatalf("guest sees: %v", m)
	}
	r = call(t, srv, "POST", path+"/threads", body, &guest)
	if r.StatusCode != http.StatusUnauthorized || !strings.Contains(decode(t, r)["error"].(string), "Zaloguj") {
		t.Fatalf("guest asking: %d", r.StatusCode)
	}
	student := register(t, srv, "s@example.com")
	grantCredits(t, a, "s@example.com", 50)
	if got := status(call(t, srv, "POST", path+"/threads", body, &student)); got != http.StatusAccepted {
		t.Fatalf("student: %d", got)
	}
	waitThread(t, srv, id, &owner, isDraft)
	u, _ := a.st.UserByEmail("s@example.com")
	req := httptest.NewRequest("GET", "/", nil)
	if err := a.st.SetRevoked(id, a.person(req, u, true, ""), true); err != nil {
		t.Fatal(err)
	}
	if got := status(call(t, srv, "POST", path+"/threads", body, &student)); got != http.StatusForbidden {
		t.Fatalf("revoked student: %d", got)
	}
	if m.n() != 1 {
		t.Fatalf("%d calls", m.n())
	}
}

// R-148, R-166: the call is paid from the asker's credits at its fixed price; without enough
// credits the model is not called.
func TestChatAskerPaysWithCredits(t *testing.T) {
	srv, a, m, owner, id := chatBoard(t)
	path := "/api/boards/" + id + "/chat"
	body := `{"image":"` + pngData(t, 2, 2) + `"}`
	student := register(t, srv, "s@example.com")
	if c := decode(t, call(t, srv, "GET", path, "", &student)); c["credits"] != float64(0) || c["loggedIn"] != true {
		t.Fatalf("new account: %v", c)
	}
	r := call(t, srv, "POST", path+"/threads", body, &student)
	if r.StatusCode != http.StatusTooManyRequests || !strings.Contains(decode(t, r)["error"].(string), "kredyt") {
		t.Fatalf("without credits: %d", r.StatusCode)
	}
	if m.n() != 0 {
		t.Fatal("the model was called")
	}
	grantCredits(t, a, "s@example.com", 9)
	if got := status(call(t, srv, "POST", path+"/threads", body, &student)); got != http.StatusTooManyRequests {
		t.Fatalf("below the price of reading: %d", got)
	}
	grantCredits(t, a, "s@example.com", 11)
	if got := status(call(t, srv, "POST", path+"/threads", body, &student)); got != http.StatusAccepted {
		t.Fatalf("with credits: %d", got)
	}
	waitThread(t, srv, id, &owner, isDraft)
	// reading costs 10 credits, whatever the stub's tokens would cost
	su, _ := a.st.UserByEmail("s@example.com")
	ou, _ := a.st.UserByEmail("a@example.com")
	if bal, _ := a.st.AIBalance(su.ID); bal != 10*store.MicroPerCredit {
		t.Fatalf("student balance = %d", bal)
	}
	if bal, _ := a.st.AIBalance(ou.ID); bal != 1000*store.MicroPerCredit {
		t.Fatalf("the owner paid: %d", bal)
	}
	c := decode(t, call(t, srv, "GET", path, "", &student))
	if c["credits"] != float64(10) {
		t.Fatalf("credits shown: %v", c["credits"])
	}
	prices, _ := c["prices"].(map[string]any)
	pro, _ := c["pricesPro"].(map[string]any)
	if prices["hint"] != float64(20) || prices["solve"] != float64(100) || prices["ask"] != float64(60) || pro["solve"] != float64(200) {
		t.Fatalf("prices shown: %v %v", prices, pro)
	}
	if c := decode(t, call(t, srv, "GET", "/api/ai/credits", "", &student)); c["credits"] != float64(10) {
		t.Fatalf("credits for the account window: %v", c)
	}
	if got := status(call(t, srv, "GET", "/api/ai/credits", "", nil)); got != http.StatusUnauthorized {
		t.Fatalf("credits of nobody: %d", got)
	}
}

// A failed answer costs the asker nothing (R-166); a hint costs its price, Pro twice as much.
func TestChatChargesOnlyAnswers(t *testing.T) {
	srv, a, m, owner, id := chatBoard(t)
	a.chat.better = m
	msgs := confirmedThread(t, srv, &owner, id)
	payer, _ := a.st.UserByEmail("a@example.com")
	balance := func() int64 { b, _ := a.st.AIBalance(payer.ID); return b / store.MicroPerCredit }
	start := balance()
	m.mu.Lock()
	m.fail = errors.New("down")
	m.mu.Unlock()
	if got := status(call(t, srv, "POST", msgs, `{"mode":"hint"}`, &owner)); got != http.StatusAccepted {
		t.Fatalf("ask: %d", got)
	}
	answered(t, srv, id, &owner, 1)
	if got := balance(); got != start {
		t.Fatalf("a failed answer was charged: %d -> %d", start, got)
	}
	m.mu.Lock()
	m.fail = nil
	m.mu.Unlock()
	if got := status(call(t, srv, "POST", msgs, `{"mode":"hint"}`, &owner)); got != http.StatusAccepted {
		t.Fatalf("ask: %d", got)
	}
	answered(t, srv, id, &owner, 2)
	if got := balance(); got != start-20 {
		t.Fatalf("a hint: %d -> %d", start, got)
	}
	if got := status(call(t, srv, "POST", msgs, `{"mode":"hint","better":true}`, &owner)); got != http.StatusAccepted {
		t.Fatalf("ask: %d", got)
	}
	answered(t, srv, id, &owner, 3)
	if got := balance(); got != start-60 {
		t.Fatalf("a hint on Pro: %d -> %d", start, got)
	}
}

func TestAIPricesFromEnv(t *testing.T) {
	env := map[string]string{"AI_CREDITS": "hint=5, solve=250,bogus=3,note=x", "AI_PRO_FACTOR": "3"}
	cfg := aiConfigFromEnv(func(k string) string { return env[k] })
	if cfg.price("hint", false) != 5*store.MicroPerCredit || cfg.price("solve", true) != 750*store.MicroPerCredit ||
		cfg.price("note", false) != 40*store.MicroPerCredit || cfg.price("read", false) != 10*store.MicroPerCredit {
		t.Fatalf("prices: %+v", cfg.credits)
	}
}

func TestChatRefusesBigPicturesAndStopsAtTheLimit(t *testing.T) {
	srv, a, m, owner, id := chatBoard(t)
	cfg := defaultAIConfig()
	cfg.limits.MinGap, cfg.limits.PerBoardDay = 0, 1
	a.configureAI(m, cfg)
	path := "/api/boards/" + id + "/chat/threads"
	for _, bad := range []string{pngData(t, 2049, 2), "data:image/png;base64,aGVsbG8=", "https://example.com/x.png"} {
		if got := status(call(t, srv, "POST", path, `{"image":"`+bad+`"}`, &owner)); got != http.StatusBadRequest {
			t.Fatalf("bad picture: %d", got)
		}
	}
	body := `{"image":"` + pngData(t, 2, 2) + `"}`
	if got := status(call(t, srv, "POST", path, body, &owner)); got != http.StatusAccepted {
		t.Fatalf("first: %d", got)
	}
	waitThread(t, srv, id, &owner, isDraft)
	r := call(t, srv, "POST", path, body, &owner)
	if r.StatusCode != http.StatusTooManyRequests || !strings.Contains(decode(t, r)["error"].(string), "tablic") {
		t.Fatalf("over the limit: %d", r.StatusCode)
	}
	if m.n() != 1 {
		t.Fatalf("%d calls", m.n())
	}
}

func TestChatBudgetStopsBeforeCallingTheModel(t *testing.T) {
	srv, a, m, owner, id := chatBoard(t)
	cfg := defaultAIConfig()
	cfg.limits.MonthBudget = 10 // millionths of a dollar: less than one call can cost
	a.configureAI(m, cfg)
	r := call(t, srv, "POST", "/api/boards/"+id+"/chat/threads", `{"image":"`+pngData(t, 2, 2)+`"}`, &owner)
	if r.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("got %d", r.StatusCode)
	}
	r.Body.Close()
	if m.n() != 0 {
		t.Fatal("the model was called")
	}
}

func TestChatModelFailureLeavesTheDraftToFillByHand(t *testing.T) {
	srv, _, m, owner, id := chatBoard(t)
	m.fail = errors.New("secret provider detail")
	call(t, srv, "POST", "/api/boards/"+id+"/chat/threads", `{"image":"`+pngData(t, 2, 2)+`"}`, &owner).Body.Close()
	th := waitThread(t, srv, id, &owner, isDraft)
	if e, _ := th["error"].(string); e == "" || strings.Contains(e, "secret") {
		t.Fatalf("error: %v", th)
	}
}

func TestChatIsOffWithoutAModel(t *testing.T) {
	srv, _, _ := testApp(t)
	owner := register(t, srv, "a@example.com")
	id := createBoard(t, srv, owner, "Matma")
	m := decode(t, call(t, srv, "GET", "/api/boards/"+id+"/chat", "", &owner))
	if m["available"] != false || m["canAsk"] != false {
		t.Fatalf("%v", m)
	}
}

func TestChatBetterModelIsChosenPricedAndLimited(t *testing.T) {
	srv, a, cheap, owner, id := chatBoard(t)
	base := "/api/boards/" + id + "/chat"
	if m := decode(t, call(t, srv, "GET", base, "", &owner)); m["better"] != false {
		t.Fatalf("no better model yet: %v", m)
	}
	best := &stubModel{}
	cfg := defaultAIConfig()
	cfg.limits.MinGap, cfg.limits.BetterPerBoardDay = 0, 1
	a.configureAI(cheap, cfg)
	a.configureBetterAI(best)
	if m := decode(t, call(t, srv, "GET", base, "", &owner)); m["better"] != true || m["betterLeft"] != float64(1) {
		t.Fatalf("chat: %v", m)
	}
	body := `{"image":"` + pngData(t, 2, 2) + `","better":true}`
	if got := status(call(t, srv, "POST", base+"/threads", body, &owner)); got != http.StatusAccepted {
		t.Fatalf("better read: %d", got)
	}
	waitThread(t, srv, id, &owner, isDraft)
	if best.n() != 1 || cheap.n() != 0 {
		t.Fatalf("calls: better %d, cheap %d", best.n(), cheap.n())
	}
	if m := decode(t, call(t, srv, "GET", base, "", &owner)); m["betterLeft"] != float64(0) {
		t.Fatalf("chat: %v", m)
	}
	if got := status(call(t, srv, "POST", base+"/threads", body, &owner)); got != http.StatusTooManyRequests {
		t.Fatalf("over the better limit: %d", got)
	}
	// the budget is counted with the better model's own price
	cfg.limits.BetterPerBoardDay, cfg.limits.MonthBudget = 10, 20_000
	a.configureAI(cheap, cfg)
	if got := status(call(t, srv, "POST", base+"/threads", body, &owner)); got != http.StatusTooManyRequests {
		t.Fatalf("better over budget: %d", got)
	}
	if got := status(call(t, srv, "POST", base+"/threads", `{"image":"`+pngData(t, 2, 2)+`"}`, &owner)); got != http.StatusAccepted {
		t.Fatalf("cheap within budget: %d", got)
	}
}

func TestBetterModelFromEnv(t *testing.T) {
	get := func(m map[string]string) func(string) string { return func(k string) string { return m[k] } }
	cfg := defaultAIConfig()
	if betterFromEnv(get(nil), cfg) != nil {
		t.Fatal("a model without a key")
	}
	p, _ := betterFromEnv(get(map[string]string{"AI_API_KEY": "k"}), cfg).(*llm.OpenAI)
	if p == nil || p.Model != "anthropic/claude-sonnet-5.5" || p.MaxPriceIn != 2 || p.MaxPriceOut != 10 {
		t.Fatalf("%+v", p)
	}
	// the default name only means something at OpenRouter
	if betterFromEnv(get(map[string]string{"AI_API_KEY": "k", "AI_BASE_URL": "http://x"}), cfg) != nil {
		t.Fatal("a default model at another endpoint")
	}
}

// confirmedThread is a thread read and confirmed, ready for questions.
func confirmedThread(t *testing.T, srv *httptest.Server, owner *user, id string) string {
	t.Helper()
	base := "/api/boards/" + id + "/chat/threads"
	r := call(t, srv, "POST", base, `{"image":"`+pngData(t, 20, 10)+`"}`, owner)
	tid := decode(t, r)["id"].(string)
	waitThread(t, srv, id, owner, isDraft)
	if got := status(call(t, srv, "PUT", base+"/"+tid, `{"task":"Zadanie"}`, owner)); got != http.StatusNoContent {
		t.Fatalf("confirm: %d", got)
	}
	return base + "/" + tid + "/messages"
}

// answered waits for the n-th answer of the first thread to be done and returns it.
func answered(t *testing.T, srv *httptest.Server, id string, owner *user, n int) map[string]any {
	t.Helper()
	th := waitThread(t, srv, id, owner, func(th map[string]any) bool {
		l, _ := th["messages"].([]any)
		return len(l) >= 2*n && l[2*n-1].(map[string]any)["status"] != "pending"
	})
	return th["messages"].([]any)[2*n-1].(map[string]any)
}

func TestChatStylesShareTheCachedStart(t *testing.T) {
	srv, _, m, owner, id := chatBoard(t)
	msgs := confirmedThread(t, srv, &owner, id)
	for i, body := range []string{`{"mode":"hint"}`, `{"mode":"solve"}`, `{"mode":"ask","text":"Co to jest delta?"}`} {
		if got := status(call(t, srv, "POST", msgs, body, &owner)); got != http.StatusAccepted {
			t.Fatalf("%s: %d", body, got)
		}
		answered(t, srv, id, &owner, i+1)
	}
	hint, solve, ask := m.calls[1], m.calls[2], m.calls[3]
	// The rules and every style sit in the one system prompt, so the cache holds across styles.
	if hint.System != solve.System || hint.System != ask.System {
		t.Fatal("styles change the system prompt, which breaks the prompt cache")
	}
	for _, name := range []string{"Podpowiedź", "Następny krok", "Całe rozwiązanie", "Teoria", "Sprawdź moje rozwiązanie", "zrozumienie"} {
		if !strings.Contains(hint.System, name) {
			t.Fatalf("system prompt lacks %q", name)
		}
	}
	last := func(r llm.Request) string { return r.Messages[len(r.Messages)-1].Text }
	if !strings.Contains(last(hint), "Podpowiedź") || !strings.Contains(last(solve), "Całe rozwiązanie") || !strings.Contains(last(ask), "wybierz") {
		t.Fatalf("the question names its style: %q / %q / %q", last(hint), last(solve), last(ask))
	}
	// A model that must reason spends from the same limit before its first word.
	if hint.MaxTokens < 3000 {
		t.Fatalf("a hint leaves no room to think: %d", hint.MaxTokens)
	}
	if hint.MaxTokens >= solve.MaxTokens {
		t.Fatalf("a hint is shorter than a solution: %d >= %d", hint.MaxTokens, solve.MaxTokens)
	}
}

func TestChatPicksAStyleForAFreeQuestion(t *testing.T) {
	srv, _, m, owner, id := chatBoard(t)
	msgs := confirmedThread(t, srv, &owner, id)
	m.mu.Lock()
	m.out = []string{"[sty", "l: teoria]\n", "Delta to wyróżnik."}
	m.mu.Unlock()
	if got := status(call(t, srv, "POST", msgs, `{"mode":"ask","text":"Co to jest delta?"}`, &owner)); got != http.StatusAccepted {
		t.Fatalf("ask: %d", got)
	}
	a := answered(t, srv, id, &owner, 1)
	if a["text"] != "Delta to wyróżnik." || a["mode"] != "note" {
		t.Fatalf("the style tag is taken off and kept as the style: %v", a)
	}
}

// A model may call for calculations without a word first, or say something before it: the style
// tag of the round after is still cut off and kept (R-151, R-154).
func TestChatStyleTagAfterACalculation(t *testing.T) {
	for _, c := range []struct {
		says [][]string
		text string
	}{
		{[][]string{{}, {"[styl: sprawdzenie]\n\nBłąd w linii 2."}}, "Błąd w linii 2."},
		{[][]string{{"Policzę."}, {"[styl: sprawdzenie]\nBłąd."}}, "Policzę.\n\nBłąd."},
		{[][]string{{"[styl: sprawdzenie]\nPoliczę."}, {"[styl: teoria] Błąd."}}, "Policzę.\n\nBłąd."},
	} {
		srv, a, m, owner, id := chatBoard(t)
		a.configureCalc(&stubCalc{out: calc.Result{Output: "1\n"}})
		msgs := confirmedThread(t, srv, &owner, id)
		m.mu.Lock()
		m.says = c.says
		m.rounds = [][]llm.ToolCall{{calcCall("c1", "print(1)")}}
		m.mu.Unlock()
		if got := status(call(t, srv, "POST", msgs, `{"mode":"ask","text":"Oceń"}`, &owner)); got != http.StatusAccepted {
			t.Fatalf("ask: %d", got)
		}
		ans := answered(t, srv, id, &owner, 1)
		if ans["text"] != c.text || ans["mode"] != "check" {
			t.Errorf("%q: got %q in %v", c.says, ans["text"], ans["mode"])
		}
	}
}

func TestStyleTagIsCutFromTheStream(t *testing.T) {
	for _, c := range []struct {
		in    []string
		text  string
		style string
	}{
		{[]string{"[styl: sprawdzenie]", " Błąd w linii 2."}, "Błąd w linii 2.", "check"},
		{[]string{"  [STYL: Krok]\n\nKrok 1"}, "Krok 1", "next"},
		{[]string{"Bez znacznika."}, "Bez znacznika.", ""},
		{[]string{"[styl: nieznany] Tekst"}, "Tekst", ""},
		{[]string{"[x]"}, "[x]", ""},
	} {
		var tag styleTag
		var out strings.Builder
		for _, d := range c.in {
			out.WriteString(tag.feed(d))
		}
		out.WriteString(tag.rest())
		if out.String() != c.text || tag.style != c.style {
			t.Errorf("%q: got %q, %q", c.in, out.String(), tag.style)
		}
	}
}

func calcCall(id, code string) llm.ToolCall {
	return llm.ToolCall{ID: id, Name: "calc", Args: `{"code": ` + strconvQuote(code) + `}`}
}

func strconvQuote(s string) string { b, _ := json.Marshal(s); return string(b) }

// The model has every sum done in Python (R-154): the tool and its rules are offered, the result
// goes back as the tool's answer, the calculations are kept with the answer, and every round is
// paid for.
func TestChatCalculatesWithPython(t *testing.T) {
	srv, a, m, owner, id := chatBoard(t)
	c := &stubCalc{out: calc.Result{Output: "[2, 3]\n"}}
	a.configureCalc(c)
	msgs := confirmedThread(t, srv, &owner, id)
	payer, err := a.st.UserByEmail("a@example.com")
	if err != nil {
		t.Fatal(err)
	}
	before, _ := a.st.AIBalance(payer.ID)
	m.mu.Lock()
	m.rounds = [][]llm.ToolCall{{calcCall("c1", "print(solve(x**2-5*x+6))")}}
	m.mu.Unlock()
	if got := status(call(t, srv, "POST", msgs, `{"mode":"solve"}`, &owner)); got != http.StatusAccepted {
		t.Fatalf("ask: %d", got)
	}
	ans := answered(t, srv, id, &owner, 1)
	m.mu.Lock()
	first, second := m.calls[1], m.calls[2]
	m.mu.Unlock()
	if len(first.Tools) != 1 || first.Tools[0].Name != "calc" || !strings.Contains(first.System, "SymPy") {
		t.Fatalf("the tool and its rules are offered: %+v", first.Tools)
	}
	if len(c.codes) != 1 || c.codes[0] != "print(solve(x**2-5*x+6))" {
		t.Fatalf("codes run: %q", c.codes)
	}
	n := len(second.Messages)
	if n < 2 || len(second.Messages[n-2].Calls) != 1 || second.Messages[n-1].Role != "tool" ||
		second.Messages[n-1].CallID != "c1" || !strings.Contains(second.Messages[n-1].Text, "[2, 3]") {
		t.Fatalf("the result goes back to the model: %+v", second.Messages)
	}
	steps, _ := ans["calc"].([]any)
	if len(steps) != 1 || steps[0].(map[string]any)["output"] != "[2, 3]\n" {
		t.Fatalf("the calculations are kept with the answer: %v", ans)
	}
	after, _ := a.st.AIBalance(payer.ID)
	if spent := before - after; spent != 100*store.MicroPerCredit {
		t.Fatalf("the calculations are in the price of a solution: spent %d", spent)
	}
}

// After six runs the model must finish without more calculations.
func TestChatCalculationsAreLimited(t *testing.T) {
	srv, a, m, owner, id := chatBoard(t)
	a.configureCalc(&stubCalc{out: calc.Result{Output: "1\n"}})
	msgs := confirmedThread(t, srv, &owner, id)
	m.mu.Lock()
	for i := 0; i < 10; i++ {
		m.rounds = append(m.rounds, []llm.ToolCall{calcCall("c", "print(1)")})
	}
	m.mu.Unlock()
	if got := status(call(t, srv, "POST", msgs, `{"mode":"solve"}`, &owner)); got != http.StatusAccepted {
		t.Fatalf("ask: %d", got)
	}
	ans := answered(t, srv, id, &owner, 1)
	if steps, _ := ans["calc"].([]any); len(steps) != maxCalcRuns {
		t.Fatalf("runs: %d", len(steps))
	}
	m.mu.Lock()
	last := m.calls[len(m.calls)-1]
	m.mu.Unlock()
	if !last.NoTools {
		t.Fatal("the last round forbids more calculations")
	}
}

func TestChatWithoutCalcOffersNoTool(t *testing.T) {
	srv, _, m, owner, id := chatBoard(t)
	msgs := confirmedThread(t, srv, &owner, id)
	if got := status(call(t, srv, "POST", msgs, `{"mode":"solve"}`, &owner)); got != http.StatusAccepted {
		t.Fatalf("ask: %d", got)
	}
	answered(t, srv, id, &owner, 1)
	if q := m.calls[1]; len(q.Tools) != 0 || strings.Contains(q.System, "SymPy") {
		t.Fatal("no tool without the calc server")
	}
	if len(m.calls[0].Tools) != 0 {
		t.Fatal("reading never calculates")
	}
}

func TestChatThreadKeepsWhereItsPictureWas(t *testing.T) {
	srv, _, _, owner, id := chatBoard(t)
	base := "/api/boards/" + id + "/chat/threads"
	place := `{"x":10,"y":-20.5,"w":300,"h":150,"task":"t1","ref":{"id":"e1","x":12,"y":-18}}`
	r := call(t, srv, "POST", base, `{"image":"`+pngData(t, 4, 2)+`","place":`+place+`}`, &owner)
	if r.StatusCode != http.StatusAccepted {
		t.Fatalf("new thread: %d", r.StatusCode)
	}
	want := map[string]any{"x": 10.0, "y": -20.5, "w": 300.0, "h": 150.0, "task": "t1",
		"ref": map[string]any{"id": "e1", "x": 12.0, "y": -18.0}}
	if got := decode(t, r)["place"]; !reflect.DeepEqual(got, want) {
		t.Fatalf("place in the answer: %v", got)
	}
	th := waitThread(t, srv, id, &owner, isDraft)
	if !reflect.DeepEqual(th["place"], want) {
		t.Fatalf("place in the list: %v", th["place"])
	}
}

func TestChatThreadWithoutAGoodPlaceHasNone(t *testing.T) {
	srv, _, _, owner, id := chatBoard(t)
	base := "/api/boards/" + id + "/chat/threads"
	for _, place := range []string{
		`{"x":0,"y":0,"w":-5,"h":10}`,
		`{"x":0,"y":0,"w":5,"h":10,"task":"` + strings.Repeat("a", 200) + `"}`,
		`"text"`,
		`{"x":1e300,"y":0,"w":5,"h":10}`,
	} {
		r := call(t, srv, "POST", base, `{"image":"`+pngData(t, 4, 2)+`","place":`+place+`}`, &owner)
		if r.StatusCode != http.StatusAccepted {
			t.Fatalf("%s: %d", place, r.StatusCode)
		}
		if got, ok := decode(t, r)["place"]; ok {
			t.Fatalf("%s kept as %v", place, got)
		}
	}
}

func TestChatTellsTheModelHowToDraw(t *testing.T) {
	srv, _, m, owner, id := chatBoard(t)
	base := "/api/boards/" + id + "/chat/threads"
	tid := decode(t, call(t, srv, "POST", base, `{"image":"`+pngData(t, 4, 2)+`"}`, &owner))["id"].(string)
	waitThread(t, srv, id, &owner, isDraft)
	if got := status(call(t, srv, "PUT", base+"/"+tid, `{"task":"Narysuj $y=x^2$"}`, &owner)); got != http.StatusNoContent {
		t.Fatalf("confirm: %d", got)
	}
	if got := status(call(t, srv, "POST", base+"/"+tid+"/messages", `{"mode":"draw"}`, &owner)); got != http.StatusAccepted {
		t.Fatalf("draw: %d", got)
	}
	waitThread(t, srv, id, &owner, func(th map[string]any) bool {
		l, _ := th["messages"].([]any)
		return len(l) == 2 && l[1].(map[string]any)["status"] == "done"
	})
	req := m.calls[1]
	if !strings.Contains(req.System, "```inkroom") || !strings.Contains(req.System, `"type": "plot"`) {
		t.Fatalf("no drawing guide in the instructions: %q", req.System)
	}
	if last := req.Messages[len(req.Messages)-1].Text; !strings.Contains(last, "Styl: Rysunek") {
		t.Fatalf("draw request: %q", last)
	}
}
