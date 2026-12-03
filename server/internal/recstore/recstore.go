// Package recstore keeps the video of lesson recordings (R-094, R-117): in an S3-compatible
// bucket (Cloudflare R2 by default), where the browser sends the parts straight to the bucket
// through signed addresses, or, when no bucket is configured, in a directory on the app server.
package recstore

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

const (
	// PartSize is the size of every part but the last. S3 wants at least 5 MiB, and R2 wants all
	// parts but the last of one size; the disk store relies on it to place a part by its number.
	PartSize = 5 << 20
	// MaxParts is the most parts S3 takes for one object (10000 parts are 48 GiB: far beyond the
	// longest recording).
	MaxParts = 10000
)

var (
	// ErrNoParts is returned by Complete when no part arrived: there is no recording to keep.
	ErrNoParts = errors.New("no parts uploaded")
	// ErrBadPart is a part number outside 1..MaxParts.
	ErrBadPart = errors.New("bad part number")
	// ErrPartTooBig is a part larger than PartSize.
	ErrPartTooBig = errors.New("part too big")
	// ErrBadKey is an object name that would leave the store's directory.
	ErrBadKey = errors.New("bad key")
	// ErrTooBig is an object larger than the limit given for it.
	ErrTooBig = errors.New("object too big")
	// ErrNoSpace is a write refused because the disk has less than MinFree bytes left.
	ErrNoSpace = errors.New("not enough free disk space")
)

// Backend is what the app needs from a store. A store that takes parts straight from the browser
// (S3) answers PartURL and DownloadURL with addresses; the disk store answers "", and the app
// then takes the parts and sends the file itself.
type Backend interface {
	// Name is "s3" or "disk"; it is kept with each recording, so both can be in use.
	Name() string
	// Start prepares the upload of an object; the id it returns names the upload in later calls.
	Start(ctx context.Context, key, mime string) (uploadID string, err error)
	// PartURL is where the browser PUTs part n (1-based), valid for ttl.
	PartURL(ctx context.Context, key, uploadID string, n int, ttl time.Duration) (string, error)
	// Complete joins the parts that arrived (the unbroken run from part 1) into the object and
	// returns its size. ErrNoParts when none arrived; the upload is then dropped.
	Complete(ctx context.Context, key, uploadID string) (size int64, err error)
	// Remove deletes the object, or the unfinished upload when `completed` is false.
	Remove(ctx context.Context, key, uploadID string, completed bool) error
	// DownloadURL is where the browser GETs the object as an attachment named `filename`.
	DownloadURL(ctx context.Context, key, filename, mime string, ttl time.Duration) (string, error)
	// PutURL is where the browser PUTs a whole small object (a segment of the event log), valid
	// for ttl; GetURL is where it reads one back. Both are "" for the disk store.
	PutURL(ctx context.Context, key string, ttl time.Duration) (string, error)
	GetURL(ctx context.Context, key string, ttl time.Duration) (string, error)
	// RemoveAll deletes every object whose key starts with prefix (all of a recording's files).
	RemoveAll(ctx context.Context, prefix string) error
}

// Disk keeps each recording as one file in Dir; a part is written at its place in the file.
type Disk struct {
	Dir string
	// MinFree is the free space (bytes) the disk must keep: a write is refused below it, so a
	// recording cannot fill the disk the database lives on. 0 turns the check off.
	MinFree int64
}

// checkSpace refuses a write when the disk has less than MinFree bytes free.
func (d *Disk) checkSpace() error {
	if d.MinFree <= 0 {
		return nil
	}
	if err := os.MkdirAll(d.Dir, 0o755); err != nil {
		return err
	}
	var st syscall.Statfs_t
	if err := syscall.Statfs(d.Dir, &st); err != nil {
		return err
	}
	if int64(st.Bavail)*int64(st.Bsize) < d.MinFree {
		return ErrNoSpace
	}
	return nil
}

// Size is the total size of the files under prefix ("<id>/"); 0 when there are none.
func (d *Disk) Size(prefix string) (int64, error) {
	p, err := d.path(strings.TrimSuffix(prefix, "/"))
	if err != nil {
		return 0, err
	}
	var total int64
	err = filepath.WalkDir(p, func(_ string, e fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if !e.IsDir() {
			info, err := e.Info()
			if err != nil {
				return err
			}
			total += info.Size()
		}
		return nil
	})
	if errors.Is(err, os.ErrNotExist) {
		return 0, nil
	}
	return total, err
}

func (d *Disk) Name() string { return "disk" }

// path is where an object lives. A key may hold slashes (a recording's files share a prefix), but
// never leaves the directory.
func (d *Disk) path(key string) (string, error) {
	if key == "" || strings.Contains(key, `\`) || strings.HasPrefix(key, "/") {
		return "", ErrBadKey
	}
	p := filepath.Join(d.Dir, filepath.FromSlash(key))
	if rel, err := filepath.Rel(d.Dir, p); err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", ErrBadKey
	}
	return p, nil
}

func (d *Disk) Start(context.Context, string, string) (string, error) {
	return "", os.MkdirAll(d.Dir, 0o755)
}

func (d *Disk) PartURL(context.Context, string, string, int, time.Duration) (string, error) {
	return "", nil
}

func (d *Disk) DownloadURL(context.Context, string, string, string, time.Duration) (string, error) {
	return "", nil
}

// WritePart puts part n (read from r, at most PartSize bytes) at its place in the file. Parts may
// come in any order and the same part again (a retry) overwrites itself.
func (d *Disk) WritePart(key string, n int, r io.Reader) error {
	p, err := d.path(key)
	if err != nil {
		return err
	}
	if n < 1 || n > MaxParts {
		return ErrBadPart
	}
	if err := d.checkSpace(); err != nil {
		return err
	}
	data, err := io.ReadAll(io.LimitReader(r, PartSize+1))
	if err != nil {
		return err
	}
	if len(data) > PartSize {
		return ErrPartTooBig
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		return err
	}
	f, err := os.OpenFile(p, os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	defer f.Close()
	if _, err := f.WriteAt(data, int64(n-1)*PartSize); err != nil {
		return err
	}
	return f.Close()
}

func (d *Disk) PutURL(context.Context, string, time.Duration) (string, error) { return "", nil }

func (d *Disk) GetURL(context.Context, string, time.Duration) (string, error) { return "", nil }

// WriteObject stores a whole object of at most max bytes, replacing what was there. It goes
// through a temporary file, so a failed or oversized upload leaves the old object untouched.
func (d *Disk) WriteObject(key string, r io.Reader, max int64) error {
	p, err := d.path(key)
	if err != nil {
		return err
	}
	if err := d.checkSpace(); err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(p), ".upload-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name()) // gone already after a rename
	n, err := io.Copy(f, io.LimitReader(r, max+1))
	if err == nil && n > max {
		err = ErrTooBig
	}
	if err == nil {
		err = f.Chmod(0o644)
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return err
	}
	return os.Rename(f.Name(), p)
}

// RemoveAll deletes a recording's directory (prefix "<id>/"); what is gone already is fine.
func (d *Disk) RemoveAll(_ context.Context, prefix string) error {
	p, err := d.path(strings.TrimSuffix(prefix, "/"))
	if err != nil {
		return err
	}
	return os.RemoveAll(p)
}

func (d *Disk) Complete(_ context.Context, key, _ string) (int64, error) {
	p, err := d.path(key)
	if err != nil {
		return 0, err
	}
	info, err := os.Stat(p)
	if errors.Is(err, os.ErrNotExist) || (err == nil && info.Size() == 0) {
		_ = os.Remove(p)
		return 0, ErrNoParts
	}
	if err != nil {
		return 0, err
	}
	return info.Size(), nil
}

func (d *Disk) Remove(_ context.Context, key, _ string, _ bool) error {
	p, err := d.path(key)
	if err != nil {
		return err
	}
	if err := os.Remove(p); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

// Open opens the file of a recording for download.
func (d *Disk) Open(key string) (*os.File, error) {
	p, err := d.path(key)
	if err != nil {
		return nil, err
	}
	return os.Open(p)
}
