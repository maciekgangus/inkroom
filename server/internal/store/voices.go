package store

import (
	"database/sql"
	"time"
)

// The voices of participants (R-116): one track per microphone that joined a recording, each a
// separate upload next to the recording's own sound.
const voicesSchema = `
CREATE TABLE recording_tracks (
	recording_id TEXT NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
	n INTEGER NOT NULL,
	token TEXT NOT NULL,
	name TEXT NOT NULL,
	mime TEXT NOT NULL,
	upload_id TEXT NOT NULL DEFAULT '',
	offset_ms INTEGER NOT NULL,
	updated_at INTEGER NOT NULL,
	bytes INTEGER NOT NULL DEFAULT 0,
	finished INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (recording_id, n)
)`

// addRecordingVoices also keeps when the sound of a recording began, by the server's clock: the
// offset of a voice is counted from it.
func addRecordingVoices(tx *sql.Tx) error {
	for _, q := range []string{"ALTER TABLE recordings ADD COLUMN started_ms INTEGER NOT NULL DEFAULT 0", voicesSchema} {
		if _, err := tx.Exec(q); err != nil {
			return err
		}
	}
	return nil
}

// Track is one participant's voice in a recording.
type Track struct {
	RecordingID string
	N           int    // 1, 2, ... within the recording; names the file
	Token       string // the secret that lets its author send it
	Name        string
	Mime        string
	UploadID    string
	OffsetMs    int64 // from the beginning of the recording
	UpdatedAt   time.Time
	Bytes       int64
	Finished    bool
}

const trackCols = "recording_id, n, token, name, mime, upload_id, offset_ms, updated_at, bytes, finished"

func scanTrack(row scanner) (Track, error) {
	var t Track
	var updated int64
	err := row.Scan(&t.RecordingID, &t.N, &t.Token, &t.Name, &t.Mime, &t.UploadID, &t.OffsetMs, &updated, &t.Bytes, &t.Finished)
	t.UpdatedAt = time.Unix(updated, 0)
	return t, err
}

func (s *Store) listTracks(query string, args ...any) ([]Track, error) {
	rows, err := s.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Track
	for rows.Next() {
		t, err := scanTrack(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// SetRecordingStarted notes when the sound began; the first note stays.
func (s *Store) SetRecordingStarted(id string, at time.Time) error {
	_, err := s.db.Exec("UPDATE recordings SET started_ms = ? WHERE id = ? AND started_ms = 0", at.UnixMilli(), id)
	return err
}

// LiveRecording finds the newest unfinished recording of the board whose sound has begun and
// that was created after `since`, with the time it began. ErrNotFound when none is being made.
func (s *Store) LiveRecording(boardID string, since time.Time) (Recording, time.Time, error) {
	var id string
	var started int64
	err := s.db.QueryRow(`SELECT id, started_ms FROM recordings WHERE board_id = ? AND finished = 0 AND started_ms > 0 AND created_at >= ?
		ORDER BY started_ms DESC LIMIT 1`, boardID, since.Unix()).Scan(&id, &started)
	if err != nil {
		return Recording{}, time.Time{}, notFound(err)
	}
	r, err := s.Recording(boardID, id)
	return r, time.UnixMilli(started), err
}

// CreateTrack adds a track, numbered after the ones the recording has; it returns the number.
func (s *Store) CreateTrack(t Track) (n int, err error) {
	err = s.db.QueryRow(`INSERT INTO recording_tracks (recording_id, n, token, name, mime, upload_id, offset_ms, updated_at)
		SELECT ?, COALESCE(MAX(n), 0) + 1, ?, ?, ?, ?, ?, ? FROM recording_tracks WHERE recording_id = ?
		RETURNING n`, t.RecordingID, t.Token, t.Name, t.Mime, t.UploadID, t.OffsetMs, t.UpdatedAt.Unix(), t.RecordingID).Scan(&n)
	return n, err
}

// TracksOf lists the tracks of a recording in the order they joined.
func (s *Store) TracksOf(recID string) ([]Track, error) {
	return s.listTracks("SELECT "+trackCols+" FROM recording_tracks WHERE recording_id = ? ORDER BY n", recID)
}

// SetTrackUpload records where the track's bytes go, known only once it has its number.
func (s *Store) SetTrackUpload(recID string, n int, uploadID string) error {
	return s.mustAffect(s.db.Exec("UPDATE recording_tracks SET upload_id = ? WHERE recording_id = ? AND n = ?", uploadID, recID, n))
}

// TouchTrack notes that the upload of a track is alive.
func (s *Store) TouchTrack(recID string, n int, now time.Time) error {
	return s.mustAffect(s.db.Exec("UPDATE recording_tracks SET updated_at = ? WHERE recording_id = ? AND n = ?", now.Unix(), recID, n))
}

// TouchOpenTracks gives every unfinished track of a recording that has just ended its time to
// send what is left.
func (s *Store) TouchOpenTracks(recID string, now time.Time) error {
	_, err := s.db.Exec("UPDATE recording_tracks SET updated_at = ? WHERE recording_id = ? AND finished = 0", now.Unix(), recID)
	return err
}

// FinishTrack closes a track with its size.
func (s *Store) FinishTrack(recID string, n int, bytes int64) error {
	return s.mustAffect(s.db.Exec("UPDATE recording_tracks SET finished = 1, bytes = ? WHERE recording_id = ? AND n = ?", bytes, recID, n))
}

// DeleteTrack removes the description of a track.
func (s *Store) DeleteTrack(recID string, n int) error {
	_, err := s.db.Exec("DELETE FROM recording_tracks WHERE recording_id = ? AND n = ?", recID, n)
	return err
}

// IdleTracks lists the unfinished tracks to be finished by the server: silent since `idle`, or
// of a finished recording and silent since `after`.
func (s *Store) IdleTracks(idle, after time.Time) ([]Track, error) {
	return s.listTracks(`SELECT `+trackCols+` FROM recording_tracks t WHERE finished = 0 AND (updated_at < ? OR (updated_at < ?
		AND EXISTS (SELECT 1 FROM recordings r WHERE r.id = t.recording_id AND r.finished = 1)))`, idle.Unix(), after.Unix())
}
