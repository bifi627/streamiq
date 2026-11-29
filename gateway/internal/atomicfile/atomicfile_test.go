package atomicfile

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

func TestSaveLoadRoundTrip(t *testing.T) {
	path := filepath.Join(t.TempDir(), "sub", "x.json")
	var v map[string]int
	if err := Load(path, &v); err != nil || v != nil {
		t.Fatalf("missing file: %v, %v", v, err)
	}
	if err := Save(path, map[string]int{"a": 1}, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := Load(path, &v); err != nil || v["a"] != 1 {
		t.Fatalf("got %v, %v", v, err)
	}
	if left, _ := filepath.Glob(filepath.Join(filepath.Dir(path), "*.tmp")); len(left) > 0 {
		t.Fatalf("temp files left: %v", left)
	}
}

// Writers of one path at once, as jellyfin.json's page login and its config steps can be:
// a reader always finds one of them, whole.
func TestConcurrentWritersNeverTear(t *testing.T) {
	path := filepath.Join(t.TempDir(), "x.json")
	if err := Save(path, map[string]string{"v": "x"}, 0o600); err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	for i := range 8 {
		wg.Go(func() {
			for range 20 {
				_ = Save(path, map[string]string{"v": strings.Repeat("x", 1+i*50000)}, 0o600)
			}
		})
	}
	done := make(chan struct{})
	go func() { wg.Wait(); close(done) }()
	for {
		var v map[string]string
		// on Windows an open during a rename can fail (sharing violation); only a torn file is a bug
		var syntax *json.SyntaxError
		if err := Load(path, &v); errors.As(err, &syntax) {
			t.Fatalf("torn: %v", err)
		}
		select {
		case <-done:
			return
		default:
		}
	}
}

func TestFailedWriteKeepsOldFile(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "x.json")
	if err := Save(path, map[string]int{"a": 1}, 0o600); err != nil {
		t.Fatal(err)
	}
	defer func(r func(string, string) error) { rename = r }(rename)
	rename = func(string, string) error { return errors.New("power cut") }
	if err := Save(path, map[string]int{"a": 2}, 0o600); err == nil {
		t.Fatal("want an error")
	}
	if left, _ := filepath.Glob(filepath.Join(dir, "*.tmp")); len(left) > 0 {
		t.Fatalf("temp files left: %v", left)
	}
	var v map[string]int
	if err := Load(path, &v); err != nil || v["a"] != 1 {
		t.Fatalf("old file: %v, %v", v, err)
	}
}

func TestLoadTornFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "x.json")
	if err := os.WriteFile(path, []byte(`{"a":`), 0o600); err != nil {
		t.Fatal(err)
	}
	var v map[string]int
	if err := Load(path, &v); err == nil {
		t.Fatal("want an error naming the file")
	}
}
