package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/maciekgangus/inkroom/server/internal/llm"
	"github.com/maciekgangus/inkroom/server/internal/store"
)

type stubModel struct {
	mu    sync.Mutex
	calls []llm.Request
	fail  error
}

func (m *stubModel) Stream(_ context.Context, req llm.Request, on func(string)) (llm.Usage, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.calls = append(m.calls, req)
	if m.fail != nil {
		return llm.Usage{Known: true}, m.fail
	}
	on("odpowiedź $x$")
	return llm.Usage{In: 1000, Out: 100, CostUSD: -1, Known: true}, nil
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
	id := createBoard(t, srv, owner, "Matma")
	if got := status(call(t, srv, "PUT", "/api/boards/"+id+"/chat", `{"enabled":true}`, &owner)); got != http.StatusNoContent {
		t.Fatalf("enable: %d", got)
	}
	return srv, a, m, owner, id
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
	if req.MaxTokens <= 0 || req.MaxTokens > 4000 || req.Messages[0].Image == nil || !strings.Contains(req.Messages[0].Text, "Poprawiona $x^2$") {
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

func TestGuestsAskUntilDrawingIsTakenAway(t *testing.T) {
	srv, a, m, owner, id := chatBoard(t)
	path := "/api/boards/" + id + "/chat"
	body := `{"image":"` + pngData(t, 2, 2) + `","author":"Uczeń"}`
	if got := status(call(t, srv, "POST", path+"/threads", body, nil)); got != http.StatusForbidden {
		t.Fatalf("without a guest cookie: %d", got)
	}
	r := call(t, srv, "GET", path, "", nil)
	var guest user
	for _, c := range r.Cookies() {
		if c.Name == guestCookie {
			guest = user{c}
		}
	}
	r.Body.Close()
	if got := status(call(t, srv, "POST", path+"/threads", body, &guest)); got != http.StatusAccepted {
		t.Fatalf("guest: %d", got)
	}
	waitThread(t, srv, id, &owner, isDraft)
	req := httptest.NewRequest("GET", "/", nil)
	req.AddCookie(guest.cookie)
	if err := a.st.SetRevoked(id, a.person(req, store.User{}, false, ""), true); err != nil {
		t.Fatal(err)
	}
	if got := status(call(t, srv, "POST", path+"/threads", body, &guest)); got != http.StatusForbidden {
		t.Fatalf("revoked guest: %d", got)
	}
	if m.n() != 1 {
		t.Fatalf("%d calls", m.n())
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
