package main

import (
	"net/http"
	"testing"
)

func TestARecordingStopsTakingBytesAtItsCap(t *testing.T) {
	srv, a, _ := testApp(t)
	a.maxRecordingBytes = 100
	u := register(t, srv, "a@example.com")
	board := createBoard(t, srv, u, "Matma")
	rec := startRecording(t, srv, board, &u, "audio/webm")
	if got := status(putTo(t, srv, recPath(board, rec, "/parts/1"), make([]byte, 60), &u)); got != http.StatusNoContent {
		t.Fatalf("part under the cap = %d", got)
	}
	if got := status(putTo(t, srv, recPath(board, rec, "/events/0"), make([]byte, 60), &u)); got != http.StatusRequestEntityTooLarge {
		t.Errorf("segment crossing the cap = %d, want 413", got)
	}
	if got := status(putTo(t, srv, recPath(board, rec, "/events/1"), make([]byte, 40), &u)); got != http.StatusNoContent {
		t.Errorf("segment reaching the cap exactly = %d, want 204", got)
	}
	if got := status(putTo(t, srv, recPath(board, rec, "/parts/2"), []byte("x"), &u)); got != http.StatusRequestEntityTooLarge {
		t.Errorf("part past the cap = %d, want 413", got)
	}
}

func TestATeacherHasAtMostTwoUnfinishedRecordings(t *testing.T) {
	srv, _, _ := testApp(t)
	u := register(t, srv, "a@example.com")
	board := createBoard(t, srv, u, "Matma")
	first := startRecording(t, srv, board, &u, "audio/webm")
	startRecording(t, srv, board, &u, "audio/webm")
	body := `{"name":"Lekcja","mime":"audio/webm"}`
	if got := status(call(t, srv, "POST", "/api/boards/"+board+"/recordings", body, &u)); got != http.StatusTooManyRequests {
		t.Fatalf("third unfinished recording = %d, want 429", got)
	}
	status(putTo(t, srv, recPath(board, first, "/parts/1"), []byte("x"), &u))
	finishRecording(t, srv, board, first, 1, &u)
	if got := status(call(t, srv, "POST", "/api/boards/"+board+"/recordings", body, &u)); got != http.StatusCreated {
		t.Errorf("after finishing one = %d, want 201", got)
	}
}

func TestNoWritesToDiskThatIsNearlyFull(t *testing.T) {
	srv, a, _ := testApp(t)
	u := register(t, srv, "a@example.com")
	board := createBoard(t, srv, u, "Matma")
	rec := startRecording(t, srv, board, &u, "audio/webm")
	a.recDisk.MinFree = 1 << 62
	if got := status(putTo(t, srv, recPath(board, rec, "/parts/1"), []byte("x"), &u)); got != http.StatusInsufficientStorage {
		t.Errorf("part = %d, want 507", got)
	}
	if got := status(putTo(t, srv, recPath(board, rec, "/events/0"), []byte("x"), &u)); got != http.StatusInsufficientStorage {
		t.Errorf("segment = %d, want 507", got)
	}
}
