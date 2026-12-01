// Package atomicfile writes the gateway's files so that a crash or a power cut
// leaves the old file or the new one, never half of one. It doesn't lock: each
// store keeps its own mutex.
package atomicfile

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"time"
)

// Write replaces path with b: a temp file of its own beside it, fsync, rename.
// A failed write leaves path as it was; of two writers at once, the last rename
// wins, whole. The temp name ends in .tmp, so a reader's glob on the real name
// never sees it.
// ponytail: no fsync of the directory, so a power cut right after the rename may
// bring back the old file (never a torn one); add it if a lost last write matters.
func Write(path string, b []byte, perm fs.FileMode) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(path), filepath.Base(path)+".*.tmp")
	if err != nil {
		return err
	}
	tmp := f.Name()
	err = f.Chmod(perm) // CreateTemp makes it 0600
	if err == nil {
		_, err = f.Write(b)
	}
	if err == nil {
		err = f.Sync()
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err == nil {
		err = rename(tmp, path)
	}
	if err != nil {
		os.Remove(tmp)
	}
	return err
}

// Save is Write of v as indented JSON.
func Save(path string, v any, perm fs.FileMode) error {
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	return Write(path, b, perm)
}

// Load reads path's JSON into v; a missing file leaves v as it is.
func Load(path string, v any) error {
	b, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if err = json.Unmarshal(b, v); err != nil {
		return fmt.Errorf("%s: %w", path, err)
	}
	return nil
}

// rename is Write's; a test makes it fail.
var rename = func(from, to string) error { return Rename(from, to, time.Second) }
