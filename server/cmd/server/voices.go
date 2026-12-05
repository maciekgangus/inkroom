package main

import (
	"context"
	"crypto/subtle"
	"errors"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/maciekgangus/inkroom/server/internal/auth"
	"github.com/maciekgangus/inkroom/server/internal/recstore"
	"github.com/maciekgangus/inkroom/server/internal/store"
)

// The voices of participants (R-116). While a lesson is recorded, anyone on the board, a guest
// too, may send their own microphone as a separate track. Like drawing it needs only the board's
// link; what writes to a track is the secret handed out when it was made. The track is sent like
// the recording's own sound: in parts, to the bucket or to this server's disk.

const (
	// maxVoiceTracks is how many tracks one recording takes (joining again makes a new one).
	maxVoiceTracks = 30
	// maxVoiceParts: 80 minutes at 96 kb/s are about 12 parts.
	maxVoiceParts = 20
	// voiceWait is how long after a recording ended a silent voice is waited for, before it is
	// finished with what arrived and the video is rendered.
	voiceWait = 2 * time.Minute
	// voiceStartsPerIP caps the tracks one address may open in an hour.
	voiceStartsPerIP = 60
	maxVoiceName     = 40
)

func voiceKey(t store.Track) string {
	return t.RecordingID + "/voice/" + strconv.Itoa(t.N) + recordingTypes[t.Mime]
}

// joinVoice opens a track in the recording being made on the board. `agoMs` says how long ago the
// microphone started; with the server's own note of when the recording began that gives the
// offset, and the two requests' travel times cancel out.
func (a *app) joinVoice(w http.ResponseWriter, r *http.Request) {
	now := time.Now()
	board, ok := a.boardFromURL(w, r)
	if !ok || !auth.RequireJSON(w, r) {
		return
	}
	var body struct {
		Name  string `json:"name"`
		Mime  string `json:"mime"`
		AgoMs int64  `json:"agoMs"`
	}
	if !readBody(w, r, &body) {
		return
	}
	typ, ok := recordingType(body.Mime)
	if !ok {
		writeError(w, http.StatusBadRequest, "Nieobsługiwany format nagrania")
		return
	}
	rec, started, err := a.st.LiveRecording(board.ID, now.Add(-maxRecordingAge))
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusConflict, "Teraz nic nie jest nagrywane")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return
	}
	tracks, err := a.st.TracksOf(rec.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return
	}
	if len(tracks) >= maxVoiceTracks || !a.voiceIPLimit.allow(a.auth.ClientIP(r)) {
		writeError(w, http.StatusTooManyRequests, "Za dużo dołączeń głosu, spróbuj później")
		return
	}
	backend, ok := a.backendOf(rec)
	if !ok {
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return
	}
	ago := min(max(body.AgoMs, 0), time.Minute.Milliseconds())
	offset := min(max(now.Sub(started).Milliseconds()-ago, 0), maxRecordingAge.Milliseconds())
	t := store.Track{RecordingID: rec.ID, Token: newBoardID(), Name: a.voiceName(r, body.Name), Mime: typ, OffsetMs: offset, UpdatedAt: now}
	if t.N, err = a.st.CreateTrack(t); err != nil {
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), bucketTimeout)
	defer cancel()
	t.UploadID, err = backend.Start(ctx, voiceKey(t), typ)
	if err == nil {
		err = a.st.SetTrackUpload(rec.ID, t.N, t.UploadID)
	}
	if err != nil {
		_ = a.st.DeleteTrack(rec.ID, t.N)
		slog.Error("starting a voice upload", "storage", backend.Name(), "err", err)
		writeError(w, http.StatusBadGateway, "Magazyn nagrań jest niedostępny")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"recording": rec.ID, "track": t.Token, "partSize": recstore.PartSize})
}

// voiceName is how a track is labelled: the account's name, or the name a guest uses on the board.
func (a *app) voiceName(r *http.Request, said string) string {
	if u, ok := a.auth.User(r); ok {
		return u.Username
	}
	name := strings.TrimSpace(said)
	if utf8.RuneCountInString(name) > maxVoiceName {
		name = strings.TrimSpace(string([]rune(name)[:maxVoiceName]))
	}
	if name == "" || store.IsReservedName(name) {
		return "Gość"
	}
	return name
}

// trackFromURL finds the recording and the track the secret in the URL opens.
func (a *app) trackFromURL(w http.ResponseWriter, r *http.Request) (store.Recording, store.Track, bool) {
	board, ok := a.boardFromURL(w, r)
	if !ok {
		return store.Recording{}, store.Track{}, false
	}
	rec, ok := a.recordingOf(w, board.ID, r.PathValue("rec"))
	if !ok {
		return rec, store.Track{}, false
	}
	tracks, err := a.st.TracksOf(rec.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return rec, store.Track{}, false
	}
	for _, t := range tracks {
		if subtle.ConstantTimeCompare([]byte(t.Token), []byte(r.PathValue("track"))) == 1 {
			return rec, t, true
		}
	}
	writeError(w, http.StatusNotFound, "Nie ma takiej ścieżki")
	return rec, store.Track{}, false
}

// openTrackPart checks that the track still takes part n.
func (a *app) openTrackPart(w http.ResponseWriter, r *http.Request) (store.Recording, store.Track, int, bool) {
	rec, t, ok := a.trackFromURL(w, r)
	if !ok {
		return rec, t, 0, false
	}
	n, err := strconv.Atoi(r.PathValue("n"))
	if err != nil || n < 1 || n > maxVoiceParts {
		writeError(w, http.StatusBadRequest, "Nieprawidłowy numer części")
		return rec, t, 0, false
	}
	if t.Finished {
		writeError(w, http.StatusConflict, "Ścieżka jest już zakończona")
		return rec, t, 0, false
	}
	if time.Since(rec.CreatedAt) > maxRecordingAge {
		writeError(w, http.StatusConflict, "Nagranie przekroczyło limit czasu")
		return rec, t, 0, false
	}
	if err := a.st.TouchTrack(rec.ID, t.N, time.Now()); err != nil {
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return rec, t, 0, false
	}
	return rec, t, n, true
}

func (a *app) voicePart(w http.ResponseWriter, r *http.Request) {
	rec, t, n, ok := a.openTrackPart(w, r)
	if !ok {
		return
	}
	backend, ok := a.backendOf(rec)
	if !ok {
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), bucketTimeout)
	defer cancel()
	url, err := backend.PartURL(ctx, voiceKey(t), t.UploadID, n, partTTL)
	if err != nil {
		slog.Error("signing a voice part address", "err", err)
		writeError(w, http.StatusBadGateway, "Magazyn nagrań jest niedostępny")
		return
	}
	if url == "" {
		url = "/api/boards/" + rec.BoardID + "/recordings/" + rec.ID + "/tracks/" + t.Token + "/parts/" + strconv.Itoa(n)
	}
	writeJSON(w, http.StatusOK, map[string]string{"url": url, "method": "PUT"})
}

func (a *app) putVoicePart(w http.ResponseWriter, r *http.Request) {
	rec, t, n, ok := a.openTrackPart(w, r)
	if !ok {
		return
	}
	if rec.Storage != a.recDisk.Name() {
		http.NotFound(w, r)
		return
	}
	if left, err := a.bytesLeft(rec); err != nil || left <= 0 {
		recordingWriteFail(w, err, "Nagranie przekroczyło limit rozmiaru")
		return
	}
	err := a.recDisk.WritePart(voiceKey(t), n, r.Body)
	switch {
	case errors.Is(err, recstore.ErrNoSpace):
		writeError(w, http.StatusInsufficientStorage, "Brak miejsca na dysku serwera")
	case errors.Is(err, recstore.ErrPartTooBig):
		writeError(w, http.StatusRequestEntityTooLarge, "Część nagrania jest za duża")
	case err != nil:
		slog.Error("writing a voice part", "err", err)
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

func (a *app) finishVoice(w http.ResponseWriter, r *http.Request) {
	rec, t, ok := a.trackFromURL(w, r)
	if !ok || !auth.RequireJSON(w, r) {
		return
	}
	if !t.Finished {
		if err := a.completeTrack(r.Context(), rec, t); err != nil {
			writeError(w, http.StatusBadGateway, "Magazyn nagrań jest niedostępny")
			return
		}
	}
	w.WriteHeader(http.StatusNoContent)
}

// completeTrack joins the parts of a track that arrived; with none there is nothing to keep.
func (a *app) completeTrack(ctx context.Context, rec store.Recording, t store.Track) error {
	backend, ok := a.backendOf(rec)
	if !ok {
		return errors.New("unknown storage " + rec.Storage)
	}
	ctx, cancel := context.WithTimeout(ctx, bucketTimeout)
	defer cancel()
	size, err := backend.Complete(ctx, voiceKey(t), t.UploadID)
	if errors.Is(err, recstore.ErrNoParts) {
		// An unfinished upload of a bucket stays open until it is aborted.
		if err := backend.Remove(ctx, voiceKey(t), t.UploadID, false); err != nil {
			slog.Warn("dropping an empty voice upload", "err", err)
		}
		return a.st.DeleteTrack(rec.ID, t.N)
	}
	if err != nil {
		slog.Error("finishing a voice upload", "storage", rec.Storage, "err", err)
		return err
	}
	return a.st.FinishTrack(rec.ID, t.N, size)
}

// completeTracks finishes whatever is left unfinished among a recording's tracks.
func (a *app) completeTracks(ctx context.Context, rec store.Recording) {
	tracks, err := a.st.TracksOf(rec.ID)
	if err != nil {
		slog.Warn("listing voices to finish", "err", err)
		return
	}
	for _, t := range tracks {
		if !t.Finished {
			if err := a.completeTrack(ctx, rec, t); err != nil {
				slog.Warn("finishing a voice", "err", err)
			}
		}
	}
}

// finishedTrack finds the finished track with the number a file name asks for.
func (a *app) finishedTrack(recID, number string) (store.Track, bool) {
	tracks, err := a.st.TracksOf(recID)
	if err != nil {
		slog.Warn("listing voices", "err", err)
	}
	for _, t := range tracks {
		if t.Finished && strconv.Itoa(t.N) == number {
			return t, true
		}
	}
	return store.Track{}, false
}

// sweepVoices finishes the tracks that went silent (a closed tab, lost network).
func (a *app) sweepVoices(ctx context.Context, now time.Time) {
	idle, err := a.st.IdleTracks(now.Add(-idleRecording), now.Add(-voiceWait))
	if err != nil {
		slog.Warn("looking for idle voices", "err", err)
		return
	}
	for _, t := range idle {
		rec, err := a.st.RecordingByID(t.RecordingID)
		if err == nil {
			err = a.completeTrack(ctx, rec, t)
		}
		if err != nil {
			slog.Warn("finishing an idle voice", "err", err)
		}
	}
}
