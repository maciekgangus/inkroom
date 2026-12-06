package main

// The AI chat over a board selection (R-145) and its limits (R-146), ADR 0049. A picture of the
// selection is first transcribed, a person corrects the transcription, and only then does the
// model discuss it. Everyone on the board sees the chat: changes go out through the board's room.

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"image"
	_ "image/jpeg" // pictures of a selection
	_ "image/png"
	"log/slog"
	"math"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/maciekgangus/inkroom/server/internal/auth"
	"github.com/maciekgangus/inkroom/server/internal/llm"
	"github.com/maciekgangus/inkroom/server/internal/logx"
	"github.com/maciekgangus/inkroom/server/internal/store"
)

const (
	maxChatImage    = 4 << 20
	maxChatImageDim = 2048
	maxChatTask     = 8000 // characters
	maxChatQuestion = 2000
	maxChatMessages = 20 // per thread
	maxChatThreads  = 50 // per board; older ones are dropped
	maxChatAuthor   = 40

	readMaxTokens   = 2500
	answerMaxTokens = 4000
	// thinkingTokens is added to a style's length: a model's reasoning counts against the same
	// limit, and a short style would be spent on it before the first word.
	thinkingTokens = 3000
	// imageTokens is more than any model counts for a picture of 2048 px: it only has to make
	// the reservation too big rather than too small.
	imageTokens = 6000
	// maxAnswerBytes stops an endpoint that ignores max_tokens.
	maxAnswerBytes = 48 << 10

	// chatCallTimeout covers a whole answer, calculation rounds included (R-154).
	chatCallTimeout = 180 * time.Second
	deltaEvery      = 150 * time.Millisecond
)

// aiConfig holds the limits and the prices the budget is counted with (R-146).
type aiConfig struct {
	limits store.AILimits
	// priceIn and priceOut are USD per million tokens: used to reserve a call's worst cost and
	// to count it when the provider names no price.
	priceIn, priceOut float64
	// betterIn and betterOut are the same for the dearer model a person may choose.
	betterIn, betterOut float64
	// credits is the price of each request in credits (R-166), proFactor how many times more
	// it costs on the dearer model.
	credits   map[string]int64
	proFactor float64
}

// price is what a request costs the asker, in millionths of a US dollar like the balance.
func (c aiConfig) price(mode string, better bool) int64 {
	n := float64(c.credits[mode])
	if better {
		n *= c.proFactor
	}
	return int64(math.Round(n)) * store.MicroPerCredit
}

func defaultAIConfig() aiConfig {
	return aiConfig{
		limits: store.AILimits{
			PerPersonDay: 40, PerBoardDay: 100, PerDay: 500,
			MinGap: 10 * time.Second, MonthBudget: 10_000_000, BetterPerBoardDay: 20,
		},
		priceIn: 0.3, priceOut: 1.2,
		betterIn: 2, betterOut: 10,
		credits: defaultCredits(), proFactor: 2,
	}
}

func defaultCredits() map[string]int64 {
	m := map[string]int64{readMode: readCredits}
	for mode, s := range chatStyles {
		m[mode] = s.credits
	}
	return m
}

// aiConfigFromEnv reads the limits; a missing or unreadable value keeps the default.
func aiConfigFromEnv(getenv func(string) string) aiConfig {
	c := defaultAIConfig()
	num := func(key string, def float64) float64 {
		if v, err := strconv.ParseFloat(getenv(key), 64); err == nil && v >= 0 && !math.IsInf(v, 0) {
			return v
		}
		return def
	}
	c.limits.PerPersonDay = int(num("AI_PER_PERSON_DAY", float64(c.limits.PerPersonDay)))
	c.limits.PerBoardDay = int(num("AI_PER_BOARD_DAY", float64(c.limits.PerBoardDay)))
	c.limits.BetterPerBoardDay = int(num("AI_BETTER_PER_BOARD_DAY", float64(c.limits.BetterPerBoardDay)))
	c.limits.PerDay = int(num("AI_PER_DAY", float64(c.limits.PerDay)))
	c.limits.MinGap = time.Duration(num("AI_MIN_GAP_SECONDS", c.limits.MinGap.Seconds()) * float64(time.Second))
	c.limits.MonthBudget = int64(num("AI_MONTHLY_BUDGET_USD", float64(c.limits.MonthBudget)/1e6) * 1e6)
	c.priceIn = num("AI_PRICE_IN", c.priceIn)
	c.priceOut = num("AI_PRICE_OUT", c.priceOut)
	c.betterIn = num("AI_PRICE_BETTER_IN", c.betterIn)
	c.betterOut = num("AI_PRICE_BETTER_OUT", c.betterOut)
	c.proFactor = num("AI_PRO_FACTOR", c.proFactor)
	// AI_CREDITS sets prices one by one, as "hint=20,solve=100"; unknown requests are skipped.
	for _, kv := range strings.Split(getenv("AI_CREDITS"), ",") {
		k, v, _ := strings.Cut(kv, "=")
		n, err := strconv.ParseInt(strings.TrimSpace(v), 10, 64)
		if _, known := c.credits[strings.TrimSpace(k)]; known && err == nil && n >= 0 {
			c.credits[strings.TrimSpace(k)] = n
		}
	}
	return c
}

const openRouterURL = "https://openrouter.ai/api/v1"

// providerFromEnv builds the model client: AI_PROVIDER=fake for testing, otherwise an endpoint
// with the OpenAI API when AI_API_KEY is set, and nil (chat off) when it is not.
func providerFromEnv(getenv func(string) string, cfg aiConfig) llm.Provider {
	if getenv("AI_PROVIDER") == "fake" {
		return llm.Fake{Delay: 60 * time.Millisecond}
	}
	key := getenv("AI_API_KEY")
	if key == "" {
		return nil
	}
	or := func(v, def string) string {
		if v == "" {
			return def
		}
		return v
	}
	return &llm.OpenAI{
		BaseURL: or(getenv("AI_BASE_URL"), openRouterURL),
		Model:   or(getenv("AI_MODEL"), "deepseek/deepseek-v4.1-flash"),
		Key:     key, MaxPriceIn: cfg.priceIn, MaxPriceOut: cfg.priceOut,
	}
}

// betterFromEnv builds the client of the dearer model, or nil when there is none: no key, or
// another endpoint than OpenRouter with no AI_MODEL_BETTER named for it.
func betterFromEnv(getenv func(string) string, cfg aiConfig) llm.Provider {
	if getenv("AI_PROVIDER") == "fake" {
		return llm.Fake{Delay: 60 * time.Millisecond}
	}
	key, url, model := getenv("AI_API_KEY"), getenv("AI_BASE_URL"), getenv("AI_MODEL_BETTER")
	if url == "" {
		url = openRouterURL
	}
	if model == "" && url == openRouterURL {
		model = "anthropic/claude-sonnet-5.5"
	}
	if key == "" || model == "" {
		return nil
	}
	return &llm.OpenAI{BaseURL: url, Model: model, Key: key, MaxPriceIn: cfg.betterIn, MaxPriceOut: cfg.betterOut}
}

type aiChat struct {
	model  llm.Provider // nil: the chat is off
	better llm.Provider // nil: no choice of model
	calc   calcRunner   // nil: the model calculates on its own (R-154)
	cfg    aiConfig
	log    *slog.Logger
	ctx    context.Context
	cancel context.CancelFunc
	wg     sync.WaitGroup
}

func newAIChat(st *store.Store) *aiChat {
	ctx, cancel := context.WithCancel(context.Background())
	c := &aiChat{cfg: defaultAIConfig(), log: logx.For("ai"), ctx: ctx, cancel: cancel}
	if err := st.InterruptAIChat("Przerwane restartem serwera"); err != nil {
		c.log.Error("closing interrupted ai calls", "err", err)
	}
	return c
}

func (c *aiChat) close() {
	c.cancel()
	c.wg.Wait()
}

// configureAI gives the chat its model and limits.
func (a *app) configureAI(model llm.Provider, cfg aiConfig) {
	a.chat.model, a.chat.cfg = model, cfg
}

// configureBetterAI gives the chat the dearer model a person may choose.
func (a *app) configureBetterAI(model llm.Provider) { a.chat.better = model }

// chatModel is a model with the prices its calls are counted with.
type chatModel struct {
	llm.Provider
	priceIn, priceOut float64
	better            bool
}

// prices are what each request costs in credits (R-166), shown on its button.
func (c *aiChat) prices(better bool) map[string]int64 {
	m := map[string]int64{}
	for mode := range c.cfg.credits {
		m[mode] = c.cfg.price(mode, better) / store.MicroPerCredit
	}
	return m
}

// pick returns the model asked for; the dearer one only when there is one.
func (c *aiChat) pick(better bool) chatModel {
	if better && c.better != nil {
		return chatModel{c.better, c.cfg.betterIn, c.cfg.betterOut, true}
	}
	return chatModel{c.model, c.cfg.priceIn, c.cfg.priceOut, false}
}

type chatMessageJSON struct {
	ID     int64  `json:"id"`
	Role   string `json:"role"`
	Mode   string `json:"mode"`
	Author string `json:"author"`
	Text   string `json:"text"`
	Status string `json:"status"`
	Error  string `json:"error,omitempty"`
	// Calc is the calculations behind an answer (R-154).
	Calc json.RawMessage `json:"calc,omitempty"`
}

type chatThreadJSON struct {
	ID       string            `json:"id"`
	Status   string            `json:"status"`
	Author   string            `json:"author"`
	Task     string            `json:"task"`
	Error    string            `json:"error,omitempty"`
	Place    json.RawMessage   `json:"place,omitempty"`
	Messages []chatMessageJSON `json:"messages"`
}

func threadJSON(t store.AIThread) chatThreadJSON {
	out := chatThreadJSON{ID: t.ID, Status: t.Status, Author: t.Author, Task: t.Task, Error: t.Error, Messages: []chatMessageJSON{}}
	if t.Place != "" {
		out.Place = json.RawMessage(t.Place)
	}
	for _, m := range t.Messages {
		msg := chatMessageJSON{m.ID, m.Role, m.Mode, m.Author, m.Text, m.Status, m.Err, nil}
		if m.Calc != "" {
			msg.Calc = json.RawMessage(m.Calc)
		}
		out.Messages = append(out.Messages, msg)
	}
	return out
}

func (a *app) chatBroadcast(boardID string, v any) {
	if b, err := json.Marshal(v); err == nil {
		a.hub.Broadcast(boardID, b)
	}
}

// chatChanged sends a thread's current state to everyone on the board.
func (a *app) chatChanged(boardID, threadID string) {
	t, err := a.st.AIThread(boardID, threadID)
	if err != nil {
		return // deleted meanwhile
	}
	a.chatBroadcast(boardID, map[string]any{"t": "chat", "thread": threadJSON(t)})
}

// chatOn says whether the board's chat is on: someone turned it on who still owns the board and
// is still a teacher (R-146).
func (a *app) chatOn(boardID string) (bool, error) {
	by, err := a.st.AIEnabledBy(boardID)
	if err != nil || by == 0 {
		return false, err
	}
	u, err := a.st.UserByID(by)
	if errors.Is(err, store.ErrNotFound) {
		return false, nil
	}
	if err != nil || !u.Teacher {
		return false, err
	}
	return a.st.IsBoardOwner(boardID, by)
}

// chatCaller is who calls the chat of a board: whether they own it and whether they may ask.
type chatCaller struct {
	user                    store.User
	loggedIn, owner, mayUse bool
	person                  string
}

func (a *app) chatCallerOf(r *http.Request, boardID string) (chatCaller, error) {
	var c chatCaller
	c.user, c.loggedIn = a.auth.User(r)
	c.person = a.person(r, c.user, c.loggedIn, "")
	if c.loggedIn {
		var err error
		if c.owner, err = a.st.IsBoardOwner(boardID, c.user.ID); err != nil {
			return c, err
		}
	}
	// A caller with neither account nor guest cookie cannot be counted or revoked.
	if c.person == "a:" {
		return c, nil
	}
	if c.owner {
		c.mayUse = true
		return c, nil
	}
	revoked, err := a.st.LoadRevoked(boardID)
	if err != nil {
		return c, err
	}
	for _, p := range revoked {
		if p == c.person {
			return c, nil
		}
	}
	c.mayUse = true
	return c, nil
}

// chatAsker loads the board for a call that changes its chat; when the caller may not, it has
// already answered.
func (a *app) chatAsker(w http.ResponseWriter, r *http.Request) (store.Board, chatCaller, bool) {
	b, ok := a.boardFromURL(w, r)
	if !ok {
		return b, chatCaller{}, false
	}
	c, err := a.chatCallerOf(r, b.ID)
	on, err2 := a.chatOn(b.ID)
	switch {
	case err != nil || err2 != nil:
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
	case a.chat.model == nil || !on:
		writeError(w, http.StatusForbidden, "Czat AI jest wyłączony na tej tablicy")
	case !c.mayUse:
		writeError(w, http.StatusForbidden, "Nie możesz korzystać z czatu na tej tablicy. Odśwież stronę albo poproś właściciela")
	default:
		return b, c, true
	}
	return b, c, false
}

// getChat gives the chat of a board to anyone with its link.
func (a *app) getChat(w http.ResponseWriter, r *http.Request) {
	b, ok := a.boardFromURL(w, r)
	if !ok {
		return
	}
	a.ensureGuestCookie(w, r)
	c, err := a.chatCallerOf(r, b.ID)
	on, err2 := a.chatOn(b.ID)
	threads, err3 := a.st.AIThreads(b.ID)
	today := time.Now().UTC().Truncate(24 * time.Hour)
	used, err4 := a.st.AIBoardCallsSince(b.ID, today)
	usedBetter, err5 := a.st.AIBetterCallsSince(b.ID, today)
	if errors.Join(err, err2, err3, err4, err5) != nil {
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return
	}
	list := []chatThreadJSON{}
	for _, t := range threads {
		list = append(list, threadJSON(t))
	}
	available := a.chat.model != nil
	// Only an account pays for calls (R-148), so a guest sees the chat but does not ask.
	var credits any
	if c.loggedIn {
		bal, err := a.st.AIBalance(c.user.ID)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "Błąd serwera")
			return
		}
		credits = bal / store.MicroPerCredit
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"available": available, "enabled": on, "owner": c.owner,
		"canEnable": available && c.owner && c.user.Teacher,
		"canAsk":    available && on && c.mayUse && c.loggedIn,
		"loggedIn":  c.loggedIn, "credits": credits,
		"today": used, "perDay": a.chat.cfg.limits.PerBoardDay,
		"threads":    list,
		"better":     available && a.chat.better != nil,
		"betterLeft": max(0, a.chat.cfg.limits.BetterPerBoardDay-usedBetter),
		"prices":     a.chat.prices(false), "pricesPro": a.chat.prices(true),
	})
}

// setChat turns a board's chat on (a teacher who owns the board) or off (any owner).
func (a *app) setChat(w http.ResponseWriter, r *http.Request) {
	if !auth.RequireJSON(w, r) {
		return
	}
	b, u, ok := a.ownedBoardUser(w, r)
	if !ok {
		return
	}
	var body struct {
		Enabled bool `json:"enabled"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBodyBytes)).Decode(&body) != nil {
		writeError(w, http.StatusBadRequest, "Nieprawidłowe żądanie")
		return
	}
	by := int64(0)
	if body.Enabled {
		if !u.Teacher {
			writeError(w, http.StatusForbidden, "Czat AI może włączyć tylko nauczyciel")
			return
		}
		by = u.ID
	}
	if err := a.st.SetAIEnabled(b.ID, by); err != nil {
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return
	}
	a.chatBroadcast(b.ID, map[string]any{"t": "chat_settings"})
	w.WriteHeader(http.StatusNoContent)
}

// chatImage reads a data URL of a PNG or JPEG within the size limits.
func chatImage(dataURL string) ([]byte, string, bool) {
	rest, ok := strings.CutPrefix(dataURL, "data:image/")
	if !ok {
		return nil, "", false
	}
	kind, b64, ok := strings.Cut(rest, ";base64,")
	if !ok || (kind != "png" && kind != "jpeg") {
		return nil, "", false
	}
	data, err := base64.StdEncoding.DecodeString(b64)
	if err != nil || len(data) > maxChatImage {
		return nil, "", false
	}
	cfg, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || format != kind || cfg.Width > maxChatImageDim || cfg.Height > maxChatImageDim {
		return nil, "", false
	}
	return data, "image/" + kind, true
}

func chatAuthor(c chatCaller, given string) string {
	if c.loggedIn {
		return c.user.Username
	}
	given = strings.TrimSpace(given)
	if r := []rune(given); len(r) > maxChatAuthor {
		given = string(r[:maxChatAuthor])
	}
	if given == "" {
		return "Gość"
	}
	return given
}

// limitMessage tells a person which limit they met and when it opens (R-146, R-148).
func limitMessage(e *store.AILimitError, better bool) string {
	switch e.Limit {
	case "credits":
		if better {
			return "Za mało kredytów AI na model Pro. Przełącz na Normal albo poproś administratora o kredyty"
		}
		return "Brak kredytów AI. Poproś administratora o kredyty"
	case "busy":
		return "Bot właśnie odpowiada na tej tablicy. Poczekaj, aż skończy"
	case "gap":
		return "Za szybko. Odczekaj kilka sekund"
	case "person":
		return "Wykorzystałeś dzisiejszy limit pytań. Wróci o północy (UTC)"
	case "board":
		return "Ta tablica wykorzystała dzisiejszy limit pytań. Wróci o północy (UTC)"
	case "better":
		return "Model Pro wykorzystał dzisiejszy limit tej tablicy. Przełącz na Normal"
	case "server":
		return "Wyczerpany dzisiejszy limit pytań całej aplikacji. Wróci o północy (UTC)"
	}
	return "Wyczerpany miesięczny budżet czatu AI. Wróci pierwszego dnia miesiąca"
}

// worstCost is the most a request can cost: its text and pictures in, its longest answer out.
func worstCost(m chatModel, req llm.Request) int64 {
	in := len(req.System) / 2
	for _, msg := range req.Messages {
		in += len(msg.Text) / 2
		for _, c := range msg.Calls {
			in += len(c.Args) / 2
		}
		if msg.Image != nil {
			in += imageTokens
		}
	}
	return int64(math.Ceil(float64(in)*m.priceIn + float64(req.MaxTokens)*m.priceOut))
}

// reserve books a call against every limit before anything is sent; when a limit refuses it,
// it has already answered.
func (a *app) reserve(w http.ResponseWriter, r *http.Request, boardID string, c chatCaller, m chatModel, req llm.Request, price int64) (int64, bool) {
	if !c.loggedIn {
		writeError(w, http.StatusUnauthorized, "Zaloguj się, żeby pytać AI: pytania są płatne kredytami z konta")
		return 0, false
	}
	id, err := a.st.ReserveAICall(store.AICall{Board: boardID, Person: c.person, IP: a.auth.ClientIP(r), Cost: worstCost(m, req), Price: price, Better: m.better, Payer: c.user.ID}, a.chat.cfg.limits, time.Now())
	var le *store.AILimitError
	if errors.As(err, &le) {
		writeError(w, http.StatusTooManyRequests, limitMessage(le, m.better))
		return 0, false
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return 0, false
	}
	return id, true
}

// ask sends a reserved call to the model, streams the answer to the board and settles the cost.
// When the model asks for calculations (R-154) it runs them and asks again, each round reserved
// on the same call first. It returns the answer without its style tag, the style the model picked
// for a free question (R-151), the calculations as JSON and a message for people ("" on success).
func (a *app) ask(boardID, threadID string, messageID, callID int64, m chatModel, req llm.Request, mode string, price int64) (string, string, string, string) {
	ctx, cancel := context.WithTimeout(a.chat.ctx, chatCallTimeout)
	defer cancel()
	var text, pending, round strings.Builder
	var tag styleTag
	var runs calcRuns
	sent := time.Now()
	flush := func() {
		if pending.Len() == 0 {
			return
		}
		a.chatBroadcast(boardID, map[string]any{"t": "chat_delta", "threadId": threadID, "messageId": messageID, "delta": pending.String()})
		pending.Reset()
		sent = time.Now()
	}
	show := func(d string) {
		text.WriteString(d)
		pending.WriteString(d)
	}
	calculating := func(on bool) {
		a.chatBroadcast(boardID, map[string]any{"t": "chat_calc", "threadId": threadID, "messageId": messageID, "running": on})
	}
	var cost float64
	known, rounds := true, 0
	var in, out int
	var err error
	note := ""
	for {
		round.Reset()
		// A model may calculate before it says a word, so each round is read for the tag anew
		// until one has named the style.
		if tag.style == "" {
			tag = styleTag{}
		} else {
			tag = styleTag{style: tag.style}
		}
		var usage llm.Usage
		usage, err = m.Stream(ctx, req, func(d string) {
			if text.Len() >= maxAnswerBytes {
				cancel()
				return
			}
			round.WriteString(d)
			// The words before a round's calculations and those after them are two paragraphs.
			if rounds > 0 && round.Len() == len(d) && text.Len() > 0 && !strings.HasSuffix(text.String(), "\n") {
				show("\n\n")
			}
			show(tag.feed(d))
			if time.Since(sent) >= deltaEvery {
				flush()
			}
		})
		rounds++
		in, out = in+usage.In, out+usage.Out
		switch {
		case !usage.Known:
			known = false
		case usage.CostUSD < 0:
			cost += float64(usage.In)*m.priceIn + float64(usage.Out)*m.priceOut
		default:
			cost += usage.CostUSD * 1e6
		}
		if err != nil || len(usage.Calls) == 0 || a.chat.calc == nil || req.NoTools {
			break
		}
		show(tag.rest())
		flush()
		calculating(true)
		answers := runs.run(ctx, a.chat.calc, usage.Calls)
		calculating(false)
		req.Messages = append(req.Messages, llm.Message{Role: "assistant", Text: round.String(), Calls: usage.Calls})
		req.Messages = append(req.Messages, answers...)
		req.NoTools = len(runs.steps) >= maxCalcRuns
		var le *store.AILimitError
		if lerr := a.st.ExtendAICall(callID, worstCost(m, req), a.chat.cfg.limits, time.Now()); errors.As(lerr, &le) {
			note = "\n\n_Zabrakło budżetu czatu na dalsze obliczenia, więc odpowiedź jest niepełna._"
			break
		} else if lerr != nil {
			err = lerr
			break
		}
	}
	rest := tag.rest() + note
	text.WriteString(rest)
	pending.WriteString(rest)
	flush()
	// Only an answer is charged its price (R-166). Without a figure from the provider the
	// reservation stays as the cost.
	answered := err == nil && strings.TrimSpace(text.String()) != ""
	if !answered {
		price = 0
	}
	if known {
		if serr := a.st.SettleAICall(callID, int64(math.Ceil(cost)), price, in, out); serr != nil {
			a.chat.log.Error("settling an ai call", "err", serr)
		}
	} else if serr := a.st.EndAICall(callID, price); serr != nil {
		a.chat.log.Error("ending an ai call", "err", serr)
	}
	style := mode
	if mode == askMode && tag.style != "" {
		style = tag.style
	}
	// What was asked stays out of the log: only how, so wordings can be compared (R-151); the
	// calculations by their number, time and failures, never their code (R-154).
	a.chat.log.Info("ai call", "board", logx.Ref(boardID), "mode", mode, "style", style,
		"prompts", promptVersion, "better", m.better, "in", in, "out", out, "rounds", rounds,
		"calc_runs", len(runs.steps), "calc_ms", runs.took.Milliseconds(), "calc_failed", runs.failed)
	if answered {
		return text.String(), style, runs.json(), ""
	}
	a.chat.log.Warn("ai call failed", "board", logx.Ref(boardID), "err", err)
	return text.String(), style, runs.json(), "Model nie odpowiedział. Spróbuj ponownie za chwilę"
}

func (a *app) background(f func()) {
	a.chat.wg.Add(1)
	go func() {
		defer a.chat.wg.Done()
		defer logx.Recover("ai-chat")
		f()
	}()
}

// newThread takes a picture of a selection and starts reading it.
func (a *app) newThread(w http.ResponseWriter, r *http.Request) {
	if !auth.RequireJSON(w, r) {
		return
	}
	b, c, ok := a.chatAsker(w, r)
	if !ok {
		return
	}
	var body struct {
		Image  string          `json:"image"`
		Author string          `json:"author"`
		Better bool            `json:"better"`
		Place  json.RawMessage `json:"place"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, maxChatImage*4/3+maxBodyBytes)).Decode(&body) != nil {
		writeError(w, http.StatusBadRequest, "Obraz jest za duży albo żądanie jest nieprawidłowe")
		return
	}
	img, mime, ok := chatImage(body.Image)
	if !ok {
		writeError(w, http.StatusBadRequest, "Potrzebny obraz PNG lub JPEG do 2048 px i 4 MB")
		return
	}
	req := llm.Request{System: readPrompt, MaxTokens: readMaxTokens,
		Messages: []llm.Message{{Role: "user", Text: "Przepisz ten fragment tablicy.", Image: img, Mime: mime}}}
	m := a.chat.pick(body.Better)
	price := a.chat.cfg.price(readMode, m.better)
	callID, ok := a.reserve(w, r, b.ID, c, m, req, price)
	if !ok {
		return
	}
	t := store.AIThread{ID: newBoardID(), BoardID: b.ID, Status: store.AIThreadReading,
		Author: chatAuthor(c, body.Author), Image: img, Mime: mime, Place: cleanPlace(body.Place), CreatedAt: time.Now()}
	if err := a.st.CreateAIThread(t, maxChatThreads); err != nil {
		_ = a.st.SettleAICall(callID, 0, 0, 0, 0)
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return
	}
	a.chatChanged(b.ID, t.ID)
	a.background(func() {
		text, _, _, problem := a.ask(b.ID, t.ID, 0, callID, m, req, readMode, price)
		if err := a.st.SetAIThread(t.ID, store.AIThreadDraft, truncateRunes(text, maxChatTask), problem); err != nil {
			a.chat.log.Error("saving a transcription", "err", err)
		}
		a.chatChanged(b.ID, t.ID)
	})
	writeJSON(w, http.StatusAccepted, threadJSON(t))
}

func truncateRunes(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	return string([]rune(s)[:n])
}

func (a *app) threadFromURL(w http.ResponseWriter, r *http.Request, boardID string) (store.AIThread, bool) {
	t, err := a.st.AIThread(boardID, r.PathValue("thread"))
	if err != nil {
		storeFail(w, err, "Nie ma takiego wątku")
		return t, false
	}
	return t, true
}

// confirmThread saves the transcription as corrected by a person and opens the chat.
func (a *app) confirmThread(w http.ResponseWriter, r *http.Request) {
	if !auth.RequireJSON(w, r) {
		return
	}
	b, _, ok := a.chatAsker(w, r)
	if !ok {
		return
	}
	t, ok := a.threadFromURL(w, r, b.ID)
	if !ok {
		return
	}
	var body struct {
		Task string `json:"task"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&body) != nil {
		writeError(w, http.StatusBadRequest, "Nieprawidłowe żądanie")
		return
	}
	task := strings.TrimSpace(body.Task)
	if task == "" || utf8.RuneCountInString(task) > maxChatTask {
		writeError(w, http.StatusBadRequest, "Treść musi mieć od 1 do 8000 znaków")
		return
	}
	if t.Status == store.AIThreadReading {
		writeError(w, http.StatusConflict, "Odczyt jeszcze trwa")
		return
	}
	if err := a.st.SetAIThread(t.ID, store.AIThreadReady, task, ""); err != nil {
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return
	}
	a.chatChanged(b.ID, t.ID)
	w.WriteHeader(http.StatusNoContent)
}

// conversation builds the request for the next answer: the picture and the confirmed task, the
// answered exchanges, and the new question.
// askThread puts a question to the model; the answer arrives through the board's room.
func (a *app) askThread(w http.ResponseWriter, r *http.Request) {
	if !auth.RequireJSON(w, r) {
		return
	}
	b, c, ok := a.chatAsker(w, r)
	if !ok {
		return
	}
	t, ok := a.threadFromURL(w, r, b.ID)
	if !ok {
		return
	}
	var body struct {
		Mode   string `json:"mode"`
		Text   string `json:"text"`
		Author string `json:"author"`
		Better bool   `json:"better"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&body) != nil {
		writeError(w, http.StatusBadRequest, "Nieprawidłowe żądanie")
		return
	}
	text := strings.TrimSpace(body.Text)
	if _, known := chatStyles[body.Mode]; !known || (body.Mode == askMode && text == "") || utf8.RuneCountInString(text) > maxChatQuestion {
		writeError(w, http.StatusBadRequest, "Wybierz polecenie albo wpisz pytanie do 2000 znaków")
		return
	}
	switch {
	case t.Status != store.AIThreadReady:
		writeError(w, http.StatusConflict, "Najpierw zatwierdź odczytaną treść")
		return
	case len(t.Messages)+2 > maxChatMessages:
		writeError(w, http.StatusConflict, "Ten wątek jest już długi. Zaznacz fragment i zacznij nowy")
		return
	}
	req := a.withCalc(conversation(t, body.Mode, text))
	m := a.chat.pick(body.Better)
	price := a.chat.cfg.price(body.Mode, m.better)
	callID, ok := a.reserve(w, r, b.ID, c, m, req, price)
	if !ok {
		return
	}
	msgID, err := a.st.AddAIExchange(t.ID, body.Mode, chatAuthor(c, body.Author), text, time.Now())
	if err != nil {
		_ = a.st.SettleAICall(callID, 0, 0, 0, 0)
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return
	}
	a.chatChanged(b.ID, t.ID)
	a.background(func() {
		answer, style, calcs, problem := a.ask(b.ID, t.ID, msgID, callID, m, req, body.Mode, price)
		if err := a.st.FinishAIMessage(msgID, style, answer, calcs, problem); err != nil {
			a.chat.log.Error("saving an answer", "err", err)
		}
		a.chatChanged(b.ID, t.ID)
	})
	w.WriteHeader(http.StatusAccepted)
}

// threadImage serves the picture a thread is about.
func (a *app) threadImage(w http.ResponseWriter, r *http.Request) {
	b, ok := a.boardFromURL(w, r)
	if !ok {
		return
	}
	t, ok := a.threadFromURL(w, r, b.ID)
	if !ok {
		return
	}
	w.Header().Set("Content-Type", t.Mime)
	w.Header().Set("Cache-Control", "private, max-age=86400")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	_, _ = w.Write(t.Image)
}

// deleteThread removes a thread; the owner's to do.
func (a *app) deleteThread(w http.ResponseWriter, r *http.Request) {
	b, ok := a.ownedBoard(w, r)
	if !ok {
		return
	}
	id := r.PathValue("thread")
	if err := a.st.DeleteAIThread(b.ID, id); err != nil {
		storeFail(w, err, "Nie ma takiego wątku")
		return
	}
	a.chatBroadcast(b.ID, map[string]any{"t": "chat_gone", "threadId": id})
	w.WriteHeader(http.StatusNoContent)
}

// getCredits gives an account its AI credits, for the account window (R-148).
func (a *app) getCredits(w http.ResponseWriter, r *http.Request) {
	u, ok := a.auth.User(r)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Zaloguj się")
		return
	}
	bal, err := a.st.AIBalance(u.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return
	}
	writeJSON(w, http.StatusOK, map[string]int64{"credits": bal / store.MicroPerCredit})
}
