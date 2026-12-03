package recstore

import (
	"errors"
	"strings"
	"testing"
)

func TestDiskSizeCountsTheFilesOfOneRecording(t *testing.T) {
	d := &Disk{Dir: t.TempDir()}
	if err := d.WritePart("a/audio.webm", 1, strings.NewReader("12345")); err != nil {
		t.Fatal(err)
	}
	if err := d.WriteObject("a/events/1.json", strings.NewReader("abc"), 10); err != nil {
		t.Fatal(err)
	}
	if err := d.WriteObject("b/snapshot.json", strings.NewReader("zzzzzzzz"), 10); err != nil {
		t.Fatal(err)
	}
	if n, err := d.Size("a/"); err != nil || n != 8 {
		t.Fatalf("size of a = %d, %v", n, err)
	}
	if n, err := d.Size("missing/"); err != nil || n != 0 {
		t.Fatalf("size of a missing recording = %d, %v", n, err)
	}
}

func TestDiskRefusesWritesWhenTooLittleSpaceIsFree(t *testing.T) {
	d := &Disk{Dir: t.TempDir(), MinFree: 1 << 62}
	if err := d.WritePart("k.webm", 1, strings.NewReader("x")); !errors.Is(err, ErrNoSpace) {
		t.Errorf("part: %v", err)
	}
	if err := d.WriteObject("k/snapshot.json", strings.NewReader("x"), 10); !errors.Is(err, ErrNoSpace) {
		t.Errorf("object: %v", err)
	}
	d.MinFree = 1
	if err := d.WritePart("k.webm", 1, strings.NewReader("x")); err != nil {
		t.Errorf("enough space: %v", err)
	}
}
