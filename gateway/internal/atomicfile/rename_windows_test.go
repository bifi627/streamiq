package atomicfile

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

// A reader holding the target open (as a virus scan does) delays the write, it doesn't fail it.
func TestWriteWaitsForAReader(t *testing.T) {
	path := filepath.Join(t.TempDir(), "x.json")
	if err := Write(path, []byte("old"), 0o600); err != nil {
		t.Fatal(err)
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	time.AfterFunc(200*time.Millisecond, func() { f.Close() })
	if err := Write(path, []byte("new"), 0o600); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(path); string(b) != "new" {
		t.Fatalf("got %q", b)
	}
}
