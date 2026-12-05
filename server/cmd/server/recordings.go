package main

import (
	"context"
	"errors"
	"log/slog"
	"mime"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/maciekgangus/inkroom/server/internal/auth"
	"github.com/maciekgangus/inkroom/server/internal/logx"
	"github.com/maciekgangus/inkroom/server/internal/recstore"
	"github.com/maciekgangus/inkroom/server/internal/store"
)

// Lesson recording (R-094, R-117). Only the board's owner records, and only when the account is a
// teacher (R-130). The browser cuts the video into
// parts of recstore.PartSize and asks for the address of each: with a bucket (R2) that is a signed
// address of the bucket, so the video never passes through this server; without one it is this
// server's own address, and the part is written into a file. The list and the download need only
// access to the board.

const (
	maxRecordingName = 100
	// minRecordingLength: a recording shorter than this is not kept (nobody learns from 20 seconds).
	minRecordingLength = time.Minute
	// partTTL is how long the address of a part stays valid; downloadTTL, the address of a download.
	partTTL     = 15 * time.Minute
	downloadTTL = 5 * time.Minute
	// maxRecordingAge is the 1 h 15 min a recording may last plus five minutes to send its last
	// parts: later no part is accepted (the client ends it by itself at 1 h 15 min).
	maxRecordingAge = 80 * time.Minute
	// idleRecording is how long an unfinished recording may be silent before the server finishes it
	// with the parts that arrived; the sweep runs every sweepEvery.
	idleRecording = 15 * time.Minute
	sweepEvery    = 5 * time.Minute
	// The event log: the most segments (about one every 10 s for 80 minutes, with room to spare) and
	// the largest object (the starting state of a big board).
	maxEventSegments = 2000
	maxEventObject   = 64 << 20
	// maxRecordingBytes is the most one recording may keep on this server's disk: audio of 80
	// minutes is under 100 MB and the log a few MB, so 2 GiB leaves room for a huge starting
	// state. Without it 2001 segments of 64 MB (128 GB) would be accepted.
	maxRecordingBytes = 2 << 30
	// maxOpenRecordings is how many unfinished recordings one teacher may have at once.
	maxOpenRecordings = 2
	// minFreeDisk is the free space the disk must keep; below it no part or segment is written.
	minFreeDisk = 1 << 30
	// A call to the bucket gives up after this long.
	bucketTimeout = 30 * time.Second
	// The video rendered from a recording (R-115): the address to watch it stays valid for hours
	// (a lesson plus seeking back and forth), the renderer has two hours to upload it, it gets
	// maxVideoAttempts tries, and a renderer silent for videoStale is given up on.
	videoTTL         = 6 * time.Hour
	videoUploadTTL   = 2 * time.Hour
	maxVideoAttempts = 3
	videoStale       = 30 * time.Minute
	maxVideoBytes    = 4 << 30
)

// recordingTypes are the containers MediaRecorder produces for the sound (R-113), with the
// extension of the object kept.
var recordingTypes = map[string]string{"audio/webm": ".webm", "audio/mp4": ".mp4"}

// configureRecordings sets where the video goes: `bucket` when given (new recordings are kept
// there), otherwise the directory `dir`. The directory is always known, so recordings made
// without a bucket stay reachable after one is set up.
func (a *app) configureRecordings(dir string, bucket recstore.Backend) {
	disk := &recstore.Disk{Dir: dir, MinFree: minFreeDisk}
	a.recDisk = disk
	a.recBackends = map[string]recstore.Backend{disk.Name(): disk}
	a.recNew = disk.Name()
	if bucket != nil {
		a.recBackends[bucket.Name()] = bucket
		a.recNew = bucket.Name()
	}
}

// recordingBucket connects to the bucket named in RECORDINGS_S3_* (R2: the endpoint is
// <account>.r2.cloudflarestorage.com). It returns nil, nil when none is set, and an error when
// the settings are only partly there.
func recordingBucket(getenv func(string) string) (*recstore.S3, error) {
	endpoint, bucket := getenv("RECORDINGS_S3_ENDPOINT"), getenv("RECORDINGS_S3_BUCKET")
	key, secret := getenv("RECORDINGS_S3_ACCESS_KEY"), getenv("RECORDINGS_S3_SECRET_KEY")
	if endpoint == "" && bucket == "" && key == "" && secret == "" {
		return nil, nil
	}
	if endpoint == "" || bucket == "" || key == "" || secret == "" {
		return nil, errors.New("RECORDINGS_S3_ENDPOINT, _BUCKET, _ACCESS_KEY and _SECRET_KEY must all be set")
	}
	return recstore.NewS3(endpoint, bucket, key, secret, getenv("RECORDINGS_S3_REGION"))
}

// recDir is the directory of the disk store.
func (a *app) recDir() string { return a.recDisk.Dir }

// recordingType reduces "video/webm;codecs=vp9,opus" to a known container; ok is false for others.
func recordingType(s string) (typ string, ok bool) {
	typ, _, _ = strings.Cut(s, ";")
	typ = strings.ToLower(strings.TrimSpace(typ))
	_, ok = recordingTypes[typ]
	return typ, ok
}

// All the files of a recording live under "<id>/", so one prefix removes them (ADR 0028).
func recordingKey(r store.Recording) string { return r.ID + "/audio" + recordingTypes[r.Mime] }

// videoKey is what the renderer makes of the recording: the default video (R-115), the 2K one
// (R-142) or the cleaned sound (R-164).
func videoKey(recID string, q store.Quality) string {
	switch q {
	case store.Quality2K:
		return recID + "/video-2k.mp4"
	case store.QualitySound:
		return recID + "/audio-clean.m4a"
	}
	return recID + "/video.mp4"
}

// videoState is the state of one of the videos of a recording.
func videoState(rec store.Recording, q store.Quality) string {
	switch q {
	case store.Quality2K:
		return rec.Video2K
	case store.QualitySound:
		return rec.Sound
	}
	return rec.Video
}

// eventKey is segment n of the event log; 0 is the state of the board when the recording began.
func eventKey(recID string, n int) string {
	if n == 0 {
		return recID + "/snapshot.json"
	}
	return recID + "/events/" + strconv.Itoa(n) + ".json"
}

func (a *app) backendOf(r store.Recording) (recstore.Backend, bool) {
	b, ok := a.recBackends[r.Storage]
	return b, ok
}

// ownedRecording loads the recording named in the URL on the board named in the URL and checks
// that the caller owns the board.
func (a *app) ownedRecording(w http.ResponseWriter, r *http.Request) (store.Recording, bool) {
	board, ok := a.ownedBoard(w, r)
	if !ok {
		return store.Recording{}, false
	}
	return a.recordingOf(w, board.ID, r.PathValue("rec"))
}

func (a *app) recordingOf(w http.ResponseWriter, boardID, id string) (store.Recording, bool) {
	rec, err := a.st.Recording(boardID, id)
	if err != nil {
		storeFail(w, err, "Nie ma takiego nagrania")
		return store.Recording{}, false
	}
	return rec, true
}

func (a *app) startRecording(w http.ResponseWriter, r *http.Request) {
	board, u, ok := a.ownedBoardUser(w, r)
	if !ok || !auth.RequireJSON(w, r) {
		return
	}
	if !u.Teacher { // only a teacher starts a recording (R-130)
		writeError(w, http.StatusForbidden, "Nagrywać mogą tylko nauczyciele")
		return
	}
	var body struct {
		Name string `json:"name"`
		Mime string `json:"mime"`
	}
	if !readBody(w, r, &body) {
		return
	}
	typ, ok := recordingType(body.Mime)
	if !ok {
		writeError(w, http.StatusBadRequest, "Nieobsługiwany format nagrania")
		return
	}
	if open, err := a.st.UnfinishedRecordings(u.ID); err != nil {
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return
	} else if open >= maxOpenRecordings {
		writeError(w, http.StatusTooManyRequests, "Zakończ trwające nagrania, zanim zaczniesz kolejne")
		return
	}
	name := strings.TrimSpace(body.Name)
	if name == "" {
		name = "Nagranie"
	}
	if utf8.RuneCountInString(name) > maxRecordingName {
		name = string([]rune(name)[:maxRecordingName])
	}
	backend := a.recBackends[a.recNew]
	now := time.Now()
	rec := store.Recording{ID: newBoardID(), BoardID: board.ID, UserID: u.ID, Name: name, Mime: typ, Storage: backend.Name(), CreatedAt: now, UpdatedAt: now}
	ctx, cancel := context.WithTimeout(r.Context(), bucketTimeout)
	defer cancel()
	uploadID, err := backend.Start(ctx, recordingKey(rec), typ)
	if err != nil {
		slog.Error("starting a recording upload", "storage", backend.Name(), "err", err)
		writeError(w, http.StatusBadGateway, "Magazyn nagrań jest niedostępny")
		return
	}
	rec.UploadID = uploadID
	if err := a.st.CreateRecording(rec); err != nil {
		_ = backend.Remove(ctx, recordingKey(rec), uploadID, false)
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"id": rec.ID, "partSize": recstore.PartSize})
}

// openForParts finds the recording a part (or a segment of the event log) is for and checks it
// still takes them and that its number lies in lo..hi.
func (a *app) openForParts(w http.ResponseWriter, r *http.Request, lo, hi int) (store.Recording, int, bool) {
	rec, ok := a.ownedRecording(w, r)
	if !ok {
		return rec, 0, false
	}
	n, err := strconv.Atoi(r.PathValue("n"))
	if err != nil || n < lo || n > hi {
		writeError(w, http.StatusBadRequest, "Nieprawidłowy numer części")
		return rec, 0, false
	}
	if rec.Finished {
		writeError(w, http.StatusConflict, "Nagranie jest już zakończone")
		return rec, 0, false
	}
	if time.Since(rec.CreatedAt) > maxRecordingAge {
		writeError(w, http.StatusConflict, "Nagranie przekroczyło limit czasu")
		return rec, 0, false
	}
	if err := a.st.TouchRecording(rec.ID, time.Now()); err != nil {
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return rec, 0, false
	}
	return rec, n, true
}

// recordingPart tells where to send part n: the bucket's signed address, or this server's own.
func (a *app) recordingPart(w http.ResponseWriter, r *http.Request) {
	rec, n, ok := a.openForParts(w, r, 1, recstore.MaxParts)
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
	url, err := backend.PartURL(ctx, recordingKey(rec), rec.UploadID, n, partTTL)
	if err != nil {
		slog.Error("signing a part address", "err", err)
		writeError(w, http.StatusBadGateway, "Magazyn nagrań jest niedostępny")
		return
	}
	if url == "" {
		url = "/api/boards/" + rec.BoardID + "/recordings/" + rec.ID + "/parts/" + strconv.Itoa(n)
	}
	writeJSON(w, http.StatusOK, map[string]string{"url": url, "method": "PUT"})
}

// putRecordingPart takes a part into the file, for recordings kept on this server's disk. The
// same part again (a retry) overwrites itself.
func (a *app) putRecordingPart(w http.ResponseWriter, r *http.Request) {
	rec, n, ok := a.openForParts(w, r, 1, recstore.MaxParts)
	if !ok {
		return
	}
	if rec.Storage != a.recDisk.Name() {
		http.NotFound(w, r) // the bucket takes the parts, not this server
		return
	}
	if left, err := a.bytesLeft(rec); err != nil || left <= 0 {
		recordingWriteFail(w, err, "Nagranie przekroczyło limit rozmiaru")
		return
	}
	err := a.recDisk.WritePart(recordingKey(rec), n, r.Body)
	switch {
	case errors.Is(err, recstore.ErrNoSpace):
		writeError(w, http.StatusInsufficientStorage, "Brak miejsca na dysku serwera")
	case errors.Is(err, recstore.ErrPartTooBig):
		writeError(w, http.StatusRequestEntityTooLarge, "Część nagrania jest za duża")
	case err != nil:
		slog.Error("writing a recording part", "err", err)
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

// bytesLeft is how much more the recording may write to the disk before its cap.
func (a *app) bytesLeft(rec store.Recording) (int64, error) {
	used, err := a.recDisk.Size(rec.ID + "/")
	return a.maxRecordingBytes - used, err
}

// recordingWriteFail answers a refused write: a server error, or 413 when the cap is reached.
func recordingWriteFail(w http.ResponseWriter, err error, tooBig string) {
	if err != nil {
		slog.Error("measuring a recording", "err", err)
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return
	}
	writeError(w, http.StatusRequestEntityTooLarge, tooBig)
}

// recordingEvents tells where to send segment n of the event log: the bucket's signed address,
// or this server's own. Segment 0 is the starting state; 1, 2, ... follow about every 10 s.
func (a *app) recordingEvents(w http.ResponseWriter, r *http.Request) {
	rec, n, ok := a.openForParts(w, r, 0, maxEventSegments)
	if !ok {
		return
	}
	backend, ok := a.backendOf(rec)
	if !ok {
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return
	}
	if n == 0 { // asked for as the sound begins: what the offsets of voices count from (R-116)
		if err := a.st.SetRecordingStarted(rec.ID, time.Now()); err != nil {
			writeError(w, http.StatusInternalServerError, "Błąd serwera")
			return
		}
	}
	if err := a.st.NoteSegment(rec.ID, n); err != nil {
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), bucketTimeout)
	defer cancel()
	url, err := backend.PutURL(ctx, eventKey(rec.ID, n), partTTL)
	if err != nil {
		slog.Error("signing an events address", "err", err)
		writeError(w, http.StatusBadGateway, "Magazyn nagrań jest niedostępny")
		return
	}
	if url == "" {
		url = "/api/boards/" + rec.BoardID + "/recordings/" + rec.ID + "/events/" + strconv.Itoa(n)
	}
	writeJSON(w, http.StatusOK, map[string]string{"url": url, "method": "PUT"})
}

// putRecordingEvents takes a segment of the event log into a file, for recordings kept on this
// server's disk.
func (a *app) putRecordingEvents(w http.ResponseWriter, r *http.Request) {
	rec, n, ok := a.openForParts(w, r, 0, maxEventSegments)
	if !ok {
		return
	}
	if rec.Storage != a.recDisk.Name() {
		http.NotFound(w, r) // the bucket takes the events, not this server
		return
	}
	left, err := a.bytesLeft(rec)
	if err != nil || left <= 0 {
		recordingWriteFail(w, err, "Nagranie przekroczyło limit rozmiaru")
		return
	}
	err = a.recDisk.WriteObject(eventKey(rec.ID, n), r.Body, min(maxEventObject, left))
	switch {
	case errors.Is(err, recstore.ErrNoSpace):
		writeError(w, http.StatusInsufficientStorage, "Brak miejsca na dysku serwera")
	case errors.Is(err, recstore.ErrTooBig):
		writeError(w, http.StatusRequestEntityTooLarge, "Segment zapisu jest za duży")
	case err != nil:
		slog.Error("writing an events segment", "err", err)
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

// playRecording is the index the player starts from: where the sound, the starting state and
// every segment of the event log can be read (signed addresses of the bucket, or this server's).
func (a *app) playRecording(w http.ResponseWriter, r *http.Request) {
	board, ok := a.boardFromURL(w, r)
	if !ok {
		return
	}
	rec, ok := a.recordingOf(w, board.ID, r.PathValue("rec"))
	if !ok {
		return
	}
	if !rec.Finished {
		writeError(w, http.StatusConflict, "Nagranie jeszcze trwa")
		return
	}
	backend, ok := a.backendOf(rec)
	if !ok {
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), bucketTimeout)
	defer cancel()
	address := func(key, name string) (string, error) {
		url, err := backend.GetURL(ctx, key, downloadTTL*3)
		if err != nil || url != "" {
			return url, err
		}
		return "/api/boards/" + rec.BoardID + "/recordings/" + rec.ID + "/files/" + name, nil
	}
	// The player, and the renderer with it, plays the cleaned sound once there is one (R-164).
	soundKey, soundName, mimeType := recordingKey(rec), "audio", rec.Mime
	if rec.Sound == store.VideoReady {
		soundKey, soundName, mimeType = videoKey(rec.ID, store.QualitySound), "audio-clean", "audio/mp4"
	}
	audio, err := address(soundKey, soundName)
	snapshot, err2 := address(eventKey(rec.ID, 0), "snapshot")
	segments := make([]string, 0, rec.Segments)
	for n := 1; n <= rec.Segments && err == nil && err2 == nil; n++ {
		var u string
		u, err = address(eventKey(rec.ID, n), "events/"+strconv.Itoa(n))
		segments = append(segments, u)
	}
	voices := []map[string]any{}
	tracks, err3 := a.st.TracksOf(rec.ID)
	if err3 != nil {
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return
	}
	for _, t := range tracks {
		if !t.Finished || err != nil || err2 != nil {
			continue
		}
		var u string
		u, err = address(voiceKey(t), "voice/"+strconv.Itoa(t.N))
		voices = append(voices, map[string]any{"name": t.Name, "offsetMs": t.OffsetMs, "url": u})
	}
	if err != nil || err2 != nil {
		slog.Error("signing playback addresses", "err", errors.Join(err, err2))
		writeError(w, http.StatusBadGateway, "Magazyn nagrań jest niedostępny")
		return
	}
	index := map[string]any{
		"v": 1, "name": rec.Name, "durationMs": rec.DurationMs, "mime": mimeType,
		"audio": audio, "snapshot": snapshot, "segments": segments, "voices": voices,
		"videoState": rec.Video, "videoProgress": rec.VideoProgress,
	}
	if rec.Video == store.VideoReady {
		url, err := backend.GetURL(ctx, videoKey(rec.ID, store.QualityDefault), videoTTL)
		if err != nil {
			slog.Error("signing the video address", "err", err)
			writeError(w, http.StatusBadGateway, "Magazyn nagrań jest niedostępny")
			return
		}
		if url == "" {
			url = "/api/boards/" + rec.BoardID + "/recordings/" + rec.ID + "/files/video"
		}
		index["video"] = url
	}
	w.Header().Set("Cache-Control", "private, no-store")
	writeJSON(w, http.StatusOK, index)
}

// recordingFileNames are the files of a recording the app serves itself (disk store) and the
// objects they are.
var recordingFileName = regexp.MustCompile(`^(audio|audio-clean|video|snapshot|events/[1-9][0-9]{0,3}|voice/[1-9][0-9]{0,2})$`)

// recordingFile serves one file of a recording kept on this server's disk. The names are matched
// strictly, so nothing outside the recording's own files can be asked for.
func (a *app) recordingFile(w http.ResponseWriter, r *http.Request) {
	board, ok := a.boardFromURL(w, r)
	if !ok {
		return
	}
	rec, ok := a.recordingOf(w, board.ID, r.PathValue("rec"))
	if !ok {
		return
	}
	name := r.PathValue("name")
	if rec.Storage != a.recDisk.Name() || !recordingFileName.MatchString(name) {
		http.NotFound(w, r)
		return
	}
	key, ctype := recordingKey(rec), rec.Mime
	switch {
	case name == "audio-clean":
		if rec.Sound != store.VideoReady {
			http.NotFound(w, r)
			return
		}
		key, ctype = videoKey(rec.ID, store.QualitySound), "audio/mp4"
	case name == "video":
		if rec.Video != store.VideoReady {
			http.NotFound(w, r)
			return
		}
		key, ctype = videoKey(rec.ID, store.QualityDefault), "video/mp4"
	case strings.HasPrefix(name, "voice/"):
		t, ok := a.finishedTrack(rec.ID, strings.TrimPrefix(name, "voice/"))
		if !ok {
			http.NotFound(w, r)
			return
		}
		key, ctype = voiceKey(t), t.Mime
	case name == "snapshot":
		key, ctype = eventKey(rec.ID, 0), "application/json"
	case strings.HasPrefix(name, "events/"):
		n, _ := strconv.Atoi(strings.TrimPrefix(name, "events/"))
		key, ctype = eventKey(rec.ID, n), "application/json"
	}
	f, err := a.recDisk.Open(key)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	h := w.Header()
	h.Set("Content-Type", ctype)
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Cache-Control", "private, no-store")
	http.ServeContent(w, r, "", info.ModTime(), f)
}

func (a *app) finishRecording(w http.ResponseWriter, r *http.Request) {
	rec, ok := a.ownedRecording(w, r)
	if !ok || !auth.RequireJSON(w, r) {
		return
	}
	var body struct {
		DurationMs int64 `json:"durationMs"`
	}
	if !readBody(w, r, &body) {
		return
	}
	if rec.Finished {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	a.finish(r.Context(), w, rec, max(body.DurationMs, 0))
}

// tooShort tells whether a recording of this length is not worth keeping.
func (a *app) tooShort(durationMs int64) bool {
	return time.Duration(durationMs)*time.Millisecond < a.minRecording
}

// finish joins the parts that arrived and closes the recording; with no part there is nothing to
// keep and the recording is dropped.
func (a *app) finish(ctx context.Context, w http.ResponseWriter, rec store.Recording, durationMs int64) {
	if err := a.complete(ctx, rec, durationMs); err != nil {
		writeError(w, http.StatusBadGateway, "Magazyn nagrań jest niedostępny")
		return
	}
	if a.tooShort(durationMs) {
		writeJSON(w, http.StatusOK, map[string]bool{"discarded": true}) // the client says so
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (a *app) complete(ctx context.Context, rec store.Recording, durationMs int64) error {
	if a.tooShort(durationMs) {
		return a.discard(ctx, rec)
	}
	backend, ok := a.backendOf(rec)
	if !ok {
		return errors.New("unknown storage " + rec.Storage)
	}
	ctx, cancel := context.WithTimeout(ctx, bucketTimeout)
	defer cancel()
	size, err := backend.Complete(ctx, recordingKey(rec), rec.UploadID)
	if errors.Is(err, recstore.ErrNoParts) {
		return a.st.DeleteRecording(rec.ID)
	}
	if err != nil {
		slog.Error("finishing a recording upload", "storage", rec.Storage, "err", err)
		return err
	}
	// Voices still being sent get their time, counted from now (R-116).
	if err := a.st.TouchOpenTracks(rec.ID, time.Now()); err != nil {
		return err
	}
	if err := a.st.FinishRecording(rec.ID, durationMs, size); err != nil {
		return err
	}
	if a.renderToken != "" {
		if err := a.st.QueueSound(rec.ID); err != nil {
			slog.Warn("queueing the sound of a recording", "err", err)
		}
		if err := a.st.QueueVideo(rec.ID); err != nil {
			slog.Warn("queueing the video of a recording", "err", err)
		}
	}
	return nil
}

// discard drops a recording that is too short to keep: its upload, its files and its row.
func (a *app) discard(ctx context.Context, rec store.Recording) error {
	if err := a.removeVideo(ctx, rec); err != nil {
		slog.Error("dropping a short recording", "err", err)
		return err
	}
	if err := a.st.DeleteRecording(rec.ID); err != nil && !errors.Is(err, store.ErrNotFound) {
		return err
	}
	return nil
}

type recordingJSON struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	Mime       string `json:"mime"`
	CreatedAt  string `json:"createdAt"`
	DurationMs int64  `json:"durationMs"`
	Bytes      int64  `json:"bytes"`
	Finished   bool   `json:"finished"`
	// Video is "", "queued", "rendering", "ready" or "failed" (R-115); VideoProgress is a percent
	// while it renders and VideoBytes the size once it is ready.
	Video         string `json:"video"`
	VideoProgress int    `json:"videoProgress"`
	VideoBytes    int64  `json:"videoBytes"`
	// The same for the 2K video the owner asks for (R-142).
	Video2K         string `json:"video2k"`
	Video2KProgress int    `json:"video2kProgress"`
	Video2KBytes    int64  `json:"video2kBytes"`
	// And for the cleaned sound (R-164).
	Sound         string `json:"sound"`
	SoundProgress int    `json:"soundProgress"`
}

func (a *app) listRecordings(w http.ResponseWriter, r *http.Request) {
	board, ok := a.boardFromURL(w, r)
	if !ok {
		return
	}
	recs, err := a.st.RecordingsOf(board.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return
	}
	out := make([]recordingJSON, 0, len(recs))
	for _, rec := range recs {
		out = append(out, recordingJSON{ID: rec.ID, Name: rec.Name, Mime: rec.Mime, CreatedAt: iso(rec.CreatedAt),
			DurationMs: rec.DurationMs, Bytes: rec.Bytes, Finished: rec.Finished,
			Video: rec.Video, VideoProgress: rec.VideoProgress, VideoBytes: rec.VideoBytes,
			Video2K: rec.Video2K, Video2KProgress: rec.Video2KProgress, Video2KBytes: rec.Video2KBytes,
			Sound: rec.Sound, SoundProgress: rec.SoundProgress})
	}
	writeJSON(w, http.StatusOK, out)
}

// downloadRecording sends the person to a signed address of the bucket (valid a few minutes, so
// the video never passes through this server or the tunnel), or, for a recording on this server's
// disk, sends the file as an attachment (with Range support, so a download can resume).
func (a *app) downloadRecording(w http.ResponseWriter, r *http.Request) {
	rec, ok := a.finishedRecording(w, r)
	if !ok {
		return
	}
	a.download(w, r, rec, recordingKey(rec), fileName(rec.Name)+recordingTypes[rec.Mime], rec.Mime)
}

// downloadVideo is the same for the video rendered from the recording.
func (a *app) downloadVideo(w http.ResponseWriter, r *http.Request) {
	a.downloadVideoOf(w, r, store.QualityDefault, ".mp4")
}

// downloadVideo2K is the same for the 2K video (R-142).
func (a *app) downloadVideo2K(w http.ResponseWriter, r *http.Request) {
	a.downloadVideoOf(w, r, store.Quality2K, " 2K.mp4")
}

func (a *app) downloadVideoOf(w http.ResponseWriter, r *http.Request, q store.Quality, suffix string) {
	rec, ok := a.finishedRecording(w, r)
	if !ok {
		return
	}
	if videoState(rec, q) != store.VideoReady {
		writeError(w, http.StatusConflict, "Wideo nie jest jeszcze gotowe")
		return
	}
	a.download(w, r, rec, videoKey(rec.ID, q), fileName(rec.Name)+suffix, "video/mp4")
}

// requestVideo2K queues the 2K video of a finished recording (R-142): whoever manages the
// recording (renames and deletes it) asks for it. A video queued, rendering or ready already is
// left alone; one that failed is tried afresh.
func (a *app) requestVideo2K(w http.ResponseWriter, r *http.Request) {
	a.queueByHand(w, r, a.st.QueueVideo2K)
}

// requestSound queues the cleaning of the sound of an older recording (R-164), by the same rules.
func (a *app) requestSound(w http.ResponseWriter, r *http.Request) {
	a.queueByHand(w, r, a.st.QueueSound)
}

func (a *app) queueByHand(w http.ResponseWriter, r *http.Request, queue func(id string) error) {
	rec, ok := a.ownedRecording(w, r)
	if !ok || !auth.RequireJSON(w, r) {
		return
	}
	if a.renderToken == "" {
		writeError(w, http.StatusConflict, "Renderowanie wideo jest wyłączone")
		return
	}
	if !rec.Finished {
		writeError(w, http.StatusConflict, "Nagranie jeszcze trwa")
		return
	}
	if err := queue(rec.ID); err != nil {
		storeFail(w, err, "Nie ma takiego nagrania")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// finishedRecording finds the recording named in the URL on a board the caller may open.
func (a *app) finishedRecording(w http.ResponseWriter, r *http.Request) (store.Recording, bool) {
	board, ok := a.boardFromURL(w, r)
	if !ok {
		return store.Recording{}, false
	}
	rec, ok := a.recordingOf(w, board.ID, r.PathValue("rec"))
	if !ok {
		return rec, false
	}
	if !rec.Finished {
		writeError(w, http.StatusConflict, "Nagranie jeszcze trwa")
		return rec, false
	}
	return rec, true
}

func (a *app) download(w http.ResponseWriter, r *http.Request, rec store.Recording, key, filename, mimeType string) {
	backend, ok := a.backendOf(rec)
	if !ok {
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), bucketTimeout)
	defer cancel()
	url, err := backend.DownloadURL(ctx, key, filename, mimeType, downloadTTL)
	if err != nil {
		slog.Error("signing a download address", "err", err)
		writeError(w, http.StatusBadGateway, "Magazyn nagrań jest niedostępny")
		return
	}
	h := w.Header()
	h.Set("Cache-Control", "private, no-store")
	if url != "" {
		http.Redirect(w, r, url, http.StatusFound)
		return
	}
	f, err := a.recDisk.Open(key)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	h.Set("Content-Type", mimeType)
	h.Set("X-Content-Type-Options", "nosniff")
	disposition := mime.FormatMediaType("attachment", map[string]string{"filename": filename})
	if disposition == "" {
		disposition = "attachment"
	}
	h.Set("Content-Disposition", disposition)
	http.ServeContent(w, r, "", info.ModTime(), f)
}

// renameRecording changes the name shown in the list and in the player; only the owner does.
func (a *app) renameRecording(w http.ResponseWriter, r *http.Request) {
	rec, ok := a.ownedRecording(w, r)
	if !ok || !auth.RequireJSON(w, r) {
		return
	}
	var body struct {
		Name string `json:"name"`
	}
	if !readBody(w, r, &body) {
		return
	}
	name := strings.TrimSpace(body.Name)
	if name == "" || utf8.RuneCountInString(name) > maxRecordingName {
		writeError(w, http.StatusBadRequest, "Nazwa musi mieć od 1 do 100 znaków")
		return
	}
	if err := a.st.RenameRecording(rec.ID, name); err != nil {
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// deleteRecording removes the video and then its description; if the store refuses, the
// description stays so the owner can try again.
func (a *app) deleteRecording(w http.ResponseWriter, r *http.Request) {
	rec, ok := a.ownedRecording(w, r)
	if !ok {
		return
	}
	if err := a.removeVideo(r.Context(), rec); err != nil {
		writeError(w, http.StatusBadGateway, "Magazyn nagrań jest niedostępny")
		return
	}
	if err := a.st.DeleteRecording(rec.ID); err != nil && !errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusInternalServerError, "Błąd serwera")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (a *app) removeVideo(ctx context.Context, rec store.Recording) error {
	backend, ok := a.backendOf(rec)
	if !ok {
		return nil // a store that is gone from the settings: nothing to reach
	}
	ctx, cancel := context.WithTimeout(ctx, bucketTimeout)
	defer cancel()
	if err := backend.Remove(ctx, recordingKey(rec), rec.UploadID, rec.Finished); err != nil {
		return err
	}
	tracks := rec.Tracks
	if tracks == nil {
		var err error
		if tracks, err = a.st.TracksOf(rec.ID); err != nil {
			return err
		}
	}
	for _, t := range tracks {
		if err := backend.Remove(ctx, voiceKey(t), t.UploadID, t.Finished); err != nil {
			return err
		}
	}
	return backend.RemoveAll(ctx, rec.ID+"/") // the event log and every other file of it
}

// recordingsOnBoards lists the recordings of boards that are about to be deleted, so their video
// can be removed once the boards are gone (the rows go with the boards).
func (a *app) recordingsOnBoards(boardIDs ...string) []store.Recording {
	var out []store.Recording
	for _, id := range boardIDs {
		recs, err := a.st.RecordingsOf(id)
		if err != nil {
			slog.Warn("listing recordings to remove", "err", err)
			continue
		}
		for _, rec := range recs {
			if rec.Tracks, err = a.st.TracksOf(rec.ID); err != nil {
				slog.Warn("listing voices to remove", "err", err)
			}
			out = append(out, rec)
		}
	}
	return out
}

// removeRecordings removes the video of recordings whose boards are gone.
func (a *app) removeRecordings(recs []store.Recording) {
	for _, rec := range recs {
		if err := a.removeVideo(context.Background(), rec); err != nil {
			slog.Warn("removing a recording's video", "storage", rec.Storage, "err", err)
		}
	}
}

// sweepRecordings finishes the recordings that went silent (a closed tab, lost network) with the
// parts that did arrive, and drops those that never got one.
func (a *app) sweepRecordings(ctx context.Context, now time.Time) {
	if a.renderToken != "" {
		if n, err := a.st.RequeueStaleVideos(now.Add(-videoStale), maxVideoAttempts); err != nil {
			slog.Warn("looking for stalled renderings", "err", err)
		} else if n > 0 {
			slog.Warn("renderings went silent and were queued again", "count", n)
		}
	}
	a.sweepVoices(ctx, now)
	idle, err := a.st.IdleRecordings(now.Add(-idleRecording))
	if err != nil {
		slog.Warn("looking for idle recordings", "err", err)
		return
	}
	for _, rec := range idle {
		// The length is not known: it lasted until the last sign of life.
		if err := a.complete(ctx, rec, rec.UpdatedAt.Sub(rec.CreatedAt).Milliseconds()); err != nil {
			slog.Warn("finishing an idle recording", "err", err)
		}
	}
}

// runRecordingSweeper sweeps until ctx ends.
func (a *app) runRecordingSweeper(ctx context.Context) {
	defer logx.Recover("recording-sweeper")
	tick := time.NewTicker(sweepEvery)
	defer tick.Stop()
	for {
		a.sweepRecordings(ctx, time.Now())
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

// fileName turns a recording's name into something safe to offer as a file name.
func fileName(name string) string {
	name = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || strings.ContainsRune(`/\:*?"<>|`, r) {
			return ' '
		}
		return r
	}, name)
	if name = strings.TrimSpace(name); name == "" {
		return "nagranie"
	}
	return name
}
