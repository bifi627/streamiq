package update

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

// A handle on the kept binary (its restore process just exited, or a scanner)
// delays a rollback's swap, it doesn't fail it; without a wait it fails, as an update's does.
func TestSwapWaitsForAHolder(t *testing.T) {
	dir := t.TempDir()
	exe, kept := filepath.Join(dir, "gateway.exe"), filepath.Join(dir, "kept.exe")
	out := exe + ".old"
	for p, b := range map[string]string{exe: "v2", kept: "v1"} {
		if err := os.WriteFile(p, []byte(b), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	f, err := os.Open(kept) // Go opens without delete sharing: a rename fails while it's open
	if err != nil {
		t.Fatal(err)
	}
	if err := Swap(exe, kept, out, 0); err == nil {
		t.Fatal("no wait: want the sharing violation")
	}
	time.AfterFunc(300*time.Millisecond, func() { f.Close() })
	if err := Swap(exe, kept, out, 5*time.Second); err != nil {
		t.Fatal(err)
	}
	for p, want := range map[string]string{exe: "v1", out: "v2"} {
		if b, _ := os.ReadFile(p); string(b) != want {
			t.Errorf("%s = %q, want %q", filepath.Base(p), b, want)
		}
	}
}
