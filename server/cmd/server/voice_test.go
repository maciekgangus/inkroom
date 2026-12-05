package main

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"
)

// The voice of participants (R-116): while a lesson is recorded anyone on the board, a guest too,
// may add their own microphone as a separate track.

// recordingNow starts a recording whose sound has begun: the starting state was asked for.
func recordingNow(t *testing.T, srv *httptest.Server, board string, u *user) string {
	t.Helper()
	rec := startRecording(t, srv, board, u, "audio/webm")
	status(call(t, srv, "POST", recPath(board, rec, "/events/0"), "", u))
	status(putTo(t, srv, partAddress(t, srv, board, rec, 1, u), []byte("teacher"), u))
	return rec
}

// joinVoice adds a track and returns the path of its API.
func joinVoice(t *testing.T, srv *httptest.Server, board string, who *user, body string) (rec, path string) {
	t.Helper()
	resp := call(t, srv, "POST", "/api/boards/"+board+"/voice", body, who)
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("join voice = %d", resp.StatusCode)
	}
	m := decode(t, resp)
	rec, _ = m["recording"].(string)
	track, _ := m["track"].(string)
	if len(track) != 32 || m["partSize"] == nil {
		t.Fatalf("join voice answered %v", m)
	}
	return rec, recPath(board, rec, "/tracks/"+track)
}

func sendVoice(t *testing.T, srv *httptest.Server, track string, n int, data string, who *user) {
	t.Helper()
	resp := call(t, srv, "POST", fmt.Sprintf("%s/parts/%d", track, n), "", who)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("track part address = %d", resp.StatusCode)
	}
	address := decode(t, resp)["url"].(string)
	if got := status(putTo(t, srv, address, []byte(data), who)); got != http.StatusNoContent {
		t.Fatalf("track part = %d", got)
	}
}

func finishVoice(t *testing.T, srv *httptest.Server, track string, who *user) int {
	t.Helper()
	return status(call(t, srv, "POST", track+"/finish", `{}`, who))
}

func voicesOf(t *testing.T, srv *httptest.Server, board, rec string) []map[string]any {
	t.Helper()
	resp := call(t, srv, "GET", recPath(board, rec, "/play"), "", nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("play = %d", resp.StatusCode)
	}
	list, _ := decode(t, resp)["voices"].([]any)
	out := []map[string]any{}
	for _, v := range list {
		out = append(out, v.(map[string]any))
	}
	return out
}

func TestAGuestsVoiceIsASeparateTrackOfTheRecording(t *testing.T) {
	srv, a, _ := testApp(t)
	owner := register(t, srv, "a@example.com")
	board := createBoard(t, srv, owner, "Matma")
	rec := startRecording(t, srv, board, &owner, "audio/webm")
	// The sound began 20 s ago by the server's clock (a later note does not move it); the
	// guest's microphone 5 s ago.
	if err := a.st.SetRecordingStarted(rec, time.Now().Add(-20*time.Second)); err != nil {
		t.Fatal(err)
	}
	status(call(t, srv, "POST", recPath(board, rec, "/events/0"), "", &owner))
	status(putTo(t, srv, partAddress(t, srv, board, rec, 1, &owner), []byte("teacher"), &owner))
	got, track := joinVoice(t, srv, board, nil, `{"name":"Ola","mime":"audio/webm;codecs=opus","agoMs":5000}`)
	if got != rec {
		t.Fatalf("joined %q, want %q", got, rec)
	}
	sendVoice(t, srv, track, 1, "ola speaks", nil)
	if code := finishVoice(t, srv, track, nil); code != http.StatusNoContent {
		t.Fatalf("finish voice = %d", code)
	}
	finishRecording(t, srv, board, rec, 65000, &owner)

	voices := voicesOf(t, srv, board, rec)
	if len(voices) != 1 || voices[0]["name"] != "Ola" {
		t.Fatalf("voices = %v", voices)
	}
	if off := voices[0]["offsetMs"].(float64); off < 14500 || off > 16500 {
		t.Errorf("offsetMs = %v, want about 15000", off)
	}
	url := voices[0]["url"].(string)
	if strings.Contains(url, track[strings.LastIndex(track, "/")+1:]) {
		t.Errorf("the address to listen gives away the key to write: %q", url)
	}
	resp := call(t, srv, "GET", url, "", nil)
	body, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK || string(body) != "ola speaks" || resp.Header.Get("Content-Type") != "audio/webm" {
		t.Errorf("voice file = %d %q %q", resp.StatusCode, body, resp.Header.Get("Content-Type"))
	}
}

func TestAVoiceStartsNoEarlierThanTheRecording(t *testing.T) {
	srv, _, _ := testApp(t)
	owner := register(t, srv, "a@example.com")
	board := createBoard(t, srv, owner, "Matma")
	rec := recordingNow(t, srv, board, &owner)
	_, track := joinVoice(t, srv, board, &owner, `{"mime":"audio/mp4","agoMs":999999}`)
	sendVoice(t, srv, track, 1, "x", &owner)
	finishVoice(t, srv, track, &owner)
	finishRecording(t, srv, board, rec, 65000, &owner)
	voices := voicesOf(t, srv, board, rec)
	if len(voices) != 1 || voices[0]["offsetMs"] != float64(0) {
		t.Fatalf("voices = %v", voices)
	}
	if voices[0]["name"] != "a-user" { // an account is named after itself, whatever the page says
		t.Errorf("name = %v", voices[0]["name"])
	}
}

func TestNobodyJoinsAVoiceWithoutARecording(t *testing.T) {
	srv, _, _ := testApp(t)
	owner := register(t, srv, "a@example.com")
	board := createBoard(t, srv, owner, "Matma")
	join := func() int {
		return status(call(t, srv, "POST", "/api/boards/"+board+"/voice", `{"name":"Ola","mime":"audio/webm"}`, nil))
	}
	if got := join(); got != http.StatusConflict {
		t.Errorf("nothing recorded = %d, want 409", got)
	}
	rec := startRecording(t, srv, board, &owner, "audio/webm")
	if got := join(); got != http.StatusConflict {
		t.Errorf("the sound has not begun = %d, want 409", got)
	}
	status(call(t, srv, "POST", recPath(board, rec, "/events/0"), "", &owner))
	if got := join(); got != http.StatusCreated {
		t.Errorf("recording = %d, want 201", got)
	}
	status(putTo(t, srv, partAddress(t, srv, board, rec, 1, &owner), []byte("x"), &owner))
	finishRecording(t, srv, board, rec, 65000, &owner)
	if got := join(); got != http.StatusConflict {
		t.Errorf("after the end = %d, want 409", got)
	}
}

func TestOnlyTheTracksKeyWritesToIt(t *testing.T) {
	srv, _, _ := testApp(t)
	owner := register(t, srv, "a@example.com")
	board := createBoard(t, srv, owner, "Matma")
	rec := recordingNow(t, srv, board, &owner)
	_, track := joinVoice(t, srv, board, nil, `{"name":"Ola","mime":"audio/webm"}`)
	wrong := recPath(board, rec, "/tracks/"+strings.Repeat("0", 32))
	if got := status(call(t, srv, "POST", wrong+"/parts/1", "", &owner)); got != http.StatusNotFound {
		t.Errorf("a wrong key = %d, want 404", got)
	}
	if got := status(call(t, srv, "POST", track+"/parts/99", "", nil)); got != http.StatusBadRequest {
		t.Errorf("part 99 = %d, want 400", got)
	}
	sendVoice(t, srv, track, 1, "x", nil)
	finishVoice(t, srv, track, nil)
	if got := status(call(t, srv, "POST", track+"/parts/2", "", nil)); got != http.StatusConflict {
		t.Errorf("a finished track = %d, want 409", got)
	}
}

func TestARecordingTakesOnlySoManyVoices(t *testing.T) {
	srv, a, _ := testApp(t)
	owner := register(t, srv, "a@example.com")
	board := createBoard(t, srv, owner, "Matma")
	recordingNow(t, srv, board, &owner)
	for i := 0; i < maxVoiceTracks; i++ {
		joinVoice(t, srv, board, nil, `{"name":"Ola","mime":"audio/webm"}`)
	}
	body := `{"name":"Ola","mime":"audio/webm"}`
	if got := status(call(t, srv, "POST", "/api/boards/"+board+"/voice", body, nil)); got != http.StatusTooManyRequests {
		t.Errorf("one voice too many = %d, want 429", got)
	}
	a.voiceIPLimit = newRateLimiter(time.Now, 0, time.Hour, 10)
	if got := status(call(t, srv, "POST", "/api/boards/"+board+"/voice", body, nil)); got != http.StatusTooManyRequests {
		t.Errorf("an address over its limit = %d, want 429", got)
	}
}

func TestDeletingARecordingOrItsBoardDropsTheVoiceUploads(t *testing.T) {
	for _, what := range []string{"recording", "board", "too short"} {
		srv, a, _ := testApp(t)
		bucket := withBucket(a)
		owner := register(t, srv, "a@example.com")
		board := createBoard(t, srv, owner, "Matma")
		rec := startRecording(t, srv, board, &owner, "audio/webm")
		status(call(t, srv, "POST", recPath(board, rec, "/events/0"), "", &owner))
		joinVoice(t, srv, board, nil, `{"name":"Ola","mime":"audio/webm"}`)
		switch what {
		case "recording":
			status(call(t, srv, "DELETE", recPath(board, rec, ""), "", &owner))
		case "board":
			status(call(t, srv, "DELETE", "/api/boards/"+board, "", &owner))
		default:
			a.minRecording = time.Minute
			finishRecording(t, srv, board, rec, 1000, &owner)
		}
		want := rec + "/voice/1.webm completed=false"
		// The board's recordings are removed after the answer.
		deadline := time.Now().Add(2 * time.Second)
		for {
			bucket.mu.Lock()
			found := slices.Contains(bucket.removed, want)
			bucket.mu.Unlock()
			if found {
				break
			}
			if time.Now().After(deadline) {
				t.Errorf("%s: removed = %v, want %q", what, bucket.removed, want)
				break
			}
			time.Sleep(10 * time.Millisecond)
		}
	}
}

func TestTheVideoWaitsForTheVoicesStillOnTheirWay(t *testing.T) {
	srv, a, _ := testApp(t)
	r := newRenderer(t, a)
	owner := register(t, srv, "a@example.com")
	board := createBoard(t, srv, owner, "Matma")
	rec := recordingNow(t, srv, board, &owner)
	_, track := joinVoice(t, srv, board, nil, `{"name":"Ola","mime":"audio/webm"}`)
	finishRecording(t, srv, board, rec, 65000, &owner)
	if job, ok := r.claim(); ok {
		t.Fatalf("claimed while a voice is still being sent: %v", job)
	}
	sendVoice(t, srv, track, 1, "tail", nil) // the end of the track arrives after the recording ended
	finishVoice(t, srv, track, nil)
	if _, ok := r.claim(); !ok {
		t.Fatal("nothing left to wait for")
	}
}

func TestASilentVoiceIsFinishedByTheServer(t *testing.T) {
	srv, a, _ := testApp(t)
	r := newRenderer(t, a)
	owner := register(t, srv, "a@example.com")
	board := createBoard(t, srv, owner, "Matma")
	rec := recordingNow(t, srv, board, &owner)
	_, track := joinVoice(t, srv, board, nil, `{"name":"Ola","mime":"audio/webm"}`)
	sendVoice(t, srv, track, 1, "gone", nil)
	_, empty := joinVoice(t, srv, board, nil, `{"name":"Jan","mime":"audio/webm"}`)
	_ = empty // never sends anything
	finishRecording(t, srv, board, rec, 65000, &owner)
	a.sweepRecordings(t.Context(), time.Now().Add(voiceWait+time.Second))
	voices := voicesOf(t, srv, board, rec)
	if len(voices) != 1 || voices[0]["name"] != "Ola" {
		t.Fatalf("voices = %v", voices)
	}
	if _, ok := r.claim(); !ok {
		t.Error("the video is rendered once the voices are settled")
	}
}
