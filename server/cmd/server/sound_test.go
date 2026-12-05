package main

import (
	"io"
	"net/http"
	"testing"
	"time"

	"github.com/maciekgangus/inkroom/server/internal/store"
)

// The cleaned sound of a recording (R-164, ADR 0060): the renderer makes it from the original, the
// player and the videos use it, and the original stays.

func bodyOf(t *testing.T, resp *http.Response) (string, string) {
	t.Helper()
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	return string(b), resp.Header.Get("Content-Type")
}

func TestAFinishedRecordingGetsCleanedSoundBeforeItsVideo(t *testing.T) {
	srv, a, _ := testApp(t)
	r := newRenderer(t, a)
	owner := register(t, srv, "a@example.com")
	board := createBoard(t, srv, owner, "Matma")
	rec := finishedWithSound(t, srv, board, owner)
	if got := videoStateOf(t, srv, board, rec, &owner)["sound"]; got != store.VideoQueued {
		t.Fatalf("after finishing: sound = %v", got)
	}

	job, ok := r.claimAny()
	if !ok || job["rec"] != rec || job["quality"] != "audio" {
		t.Fatalf("first job = %v", job)
	}
	// Until the cleaned sound is there, the player plays the original.
	if body, _ := bodyOf(t, call(t, srv, "GET", playIndex(t, srv, board, rec, nil)["audio"].(string), "", nil)); body != "sound" {
		t.Errorf("while cleaning the player gets %q", body)
	}
	if code := r.post(job, "progress", `{"percent":40}`); code != http.StatusNoContent {
		t.Fatalf("progress = %d", code)
	}
	if got := videoStateOf(t, srv, board, rec, &owner)["soundProgress"]; got != float64(40) {
		t.Errorf("progress = %v", got)
	}
	if code, _ := r.do("PUT", job["upload"].(string), renderToken, []byte("CLEAN")); code != http.StatusNoContent {
		t.Fatalf("upload = %d", code)
	}
	if code := r.post(job, "done", `{"bytes":5}`); code != http.StatusNoContent {
		t.Fatalf("done = %d", code)
	}

	idx := playIndex(t, srv, board, rec, nil)
	if idx["mime"] != "audio/mp4" {
		t.Errorf("mime = %v", idx["mime"])
	}
	if body, ctype := bodyOf(t, call(t, srv, "GET", idx["audio"].(string), "", nil)); body != "CLEAN" || ctype != "audio/mp4" {
		t.Errorf("the player gets %q %q", body, ctype)
	}
	if body, _ := bodyOf(t, call(t, srv, "GET", recPath(board, rec, ""), "", &owner)); body != "sound" {
		t.Errorf("the download is %q, want the original", body)
	}
	if next, ok := r.claimAny(); !ok || next["quality"] != "" {
		t.Errorf("next job = %v, want the video", next)
	}
}

func TestSoundThatCannotBeCleanedLeavesTheOriginalAndTheVideoIsStillMade(t *testing.T) {
	srv, a, _ := testApp(t)
	r := newRenderer(t, a)
	owner := register(t, srv, "a@example.com")
	board := createBoard(t, srv, owner, "Matma")
	rec := finishedWithSound(t, srv, board, owner)
	for range maxVideoAttempts {
		job, ok := r.claimAny()
		if !ok || job["quality"] != "audio" {
			t.Fatalf("job = %v", job)
		}
		r.post(job, "fail", `{"reason":"broken"}`)
	}
	if got := videoStateOf(t, srv, board, rec, &owner)["sound"]; got != store.VideoFailed {
		t.Fatalf("sound = %v", got)
	}
	if body, _ := bodyOf(t, call(t, srv, "GET", playIndex(t, srv, board, rec, nil)["audio"].(string), "", nil)); body != "sound" {
		t.Errorf("the player gets %q", body)
	}
	if job, ok := r.claimAny(); !ok || job["quality"] != "" {
		t.Errorf("job = %v, want the video", job)
	}
}

// An older recording gets cleaned sound when whoever manages it asks, and its videos are made again.
func TestTheOwnerAsksToCleanTheSoundOfAnOlderRecording(t *testing.T) {
	srv, a, _ := testApp(t)
	owner := register(t, srv, "a@example.com")
	other := register(t, srv, "b@example.com")
	board := createBoard(t, srv, owner, "Matma")
	rec := finishedWithSound(t, srv, board, owner)
	ask := func(u *user) int { return status(call(t, srv, "POST", recPath(board, rec, "/sound"), "{}", u)) }
	if got := ask(&owner); got != http.StatusConflict {
		t.Errorf("without a renderer = %d, want 409", got)
	}
	r := newRenderer(t, a)
	if got := videoStateOf(t, srv, board, rec, &owner); got["sound"] != "" || got["video"] != store.VideoQueued {
		t.Fatalf("turning the renderer on: %v", got)
	}
	if err := a.st.QueueVideo2K(rec); err != nil {
		t.Fatal(err)
	}
	for range 2 { // the two videos, made from the raw sound
		job, _ := r.claimAny()
		r.post(job, "done", `{"bytes":1}`)
	}
	if got := ask(nil); got != http.StatusUnauthorized {
		t.Errorf("a guest = %d, want 401", got)
	}
	if got := ask(&other); got == http.StatusNoContent {
		t.Errorf("a stranger = %d", got)
	}
	if got := ask(&owner); got != http.StatusNoContent {
		t.Fatalf("the owner = %d", got)
	}
	job, ok := r.claimAny()
	if !ok || job["quality"] != "audio" {
		t.Fatalf("job = %v", job)
	}
	r.post(job, "done", `{"bytes":1}`)
	got := videoStateOf(t, srv, board, rec, &owner)
	if got["sound"] != store.VideoReady || got["video"] != store.VideoQueued || got["video2k"] != store.VideoQueued {
		t.Errorf("after cleaning: %v", got)
	}
}

func TestStalledCleaningIsQueuedAgain(t *testing.T) {
	srv, a, _ := testApp(t)
	r := newRenderer(t, a)
	owner := register(t, srv, "a@example.com")
	board := createBoard(t, srv, owner, "Matma")
	rec := finishedWithSound(t, srv, board, owner)
	r.claimAny()
	a.sweepRecordings(t.Context(), time.Now().Add(videoStale+time.Minute))
	if got := videoStateOf(t, srv, board, rec, &owner)["sound"]; got != store.VideoQueued {
		t.Errorf("sound = %v", got)
	}
}
