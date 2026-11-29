package atomicfile

import (
	"os"
	"path/filepath"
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
	if _, err := os.Stat(path + ".tmp"); !os.IsNotExist(err) {
		t.Fatalf("temp file left: %v", err)
	}
}

func TestFailedWriteKeepsOldFile(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "x.json")
	if err := Save(path, map[string]int{"a": 1}, 0o600); err != nil {
		t.Fatal(err)
	}
	// A directory where the temp file goes: the write fails before the rename.
	if err := os.Mkdir(path+".tmp", 0o700); err != nil {
		t.Fatal(err)
	}
	if err := Save(path, map[string]int{"a": 2}, 0o600); err == nil {
		t.Fatal("want an error")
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
