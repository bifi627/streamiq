// Package history keeps the gateway's own records in its state dir: JSON
// Lines, one file per UTC day, each kind its own number of days. ponytail: plain files, a
// store behind Append / Read (SQLite, say) if the reads ever need an index.
package history

import (
	"bufio"
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"streamiq/gateway/internal/atomicfile"
)

// Dir is the history's directory in the state dir; backup and restore carry it.
const Dir = "history"

// HealthDays and TunnelDays: how many days back each kind's day files are kept.
const (
	HealthDays = 7
	TunnelDays = 30
)

const day = "2006-01-02"

// Store is one kind of record: <Dir>/<Kind>-YYYY-MM-DD.jsonl.
type Store struct {
	Dir  string
	Kind string
	Days int // day files more than Days before today's are deleted; 0 keeps them all
	mu   sync.Mutex
}

// Append writes v as one line to now's day file, then deletes the day files past Days.
func (s *Store) Append(now time.Time, v any) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.append(now, v)
}

func (s *Store) append(now time.Time, v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	if err = os.MkdirAll(s.Dir, 0o700); err != nil {
		return err
	}
	f, err := os.OpenFile(s.file(now), os.O_RDWR|os.O_CREATE|os.O_APPEND, 0o600)
	if err != nil {
		return err
	}
	if torn(f) { // a crash mid-write left a line without its end: never glue onto it
		b = append([]byte("\n"), b...)
	}
	_, err = f.Write(append(b, '\n'))
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return err
	}
	return s.prune(now)
}

// torn reports whether f's last byte isn't a line end.
func torn(f *os.File) bool {
	st, err := f.Stat()
	if err != nil || st.Size() == 0 {
		return false
	}
	last := make([]byte, 1)
	_, err = f.ReadAt(last, st.Size()-1)
	return err == nil && last[0] != '\n'
}

func (s *Store) file(t time.Time) string {
	return filepath.Join(s.Dir, s.Kind+"-"+t.UTC().Format(day)+".jsonl")
}

// days is the store's day files, oldest first.
func (s *Store) days() ([]string, error) {
	files, err := filepath.Glob(filepath.Join(s.Dir, s.Kind+"-*.jsonl"))
	slices.Sort(files)
	return files, err
}

// prune deletes the day files more than Days before now's day (none when Days is 0).
func (s *Store) prune(now time.Time) error {
	if s.Days == 0 {
		return nil
	}
	files, err := s.days()
	if err != nil {
		return err
	}
	oldest := now.UTC().AddDate(0, 0, -s.Days).Format(day)
	for _, f := range files {
		d := strings.TrimSuffix(strings.TrimPrefix(filepath.Base(f), s.Kind+"-"), ".jsonl")
		if d < oldest {
			if err := os.Remove(f); err != nil {
				return err
			}
		}
	}
	return nil
}

// Read decodes every stored record, oldest day first, in file order; a line that
// doesn't decode (torn by a crash) is skipped.
func Read[T any](s *Store) ([]T, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	files, err := s.days()
	if err != nil {
		return nil, err
	}
	var out []T
	for _, name := range files {
		if out, err = readFile(name, out); err != nil {
			return nil, err
		}
	}
	return out, nil
}

// Rewrite keeps the records keep returns true for, as keep changed them, in every day
// file; a file whose lines come out the same is left alone, a changed one is replaced
// whole (atomicfile). Lines that don't decode go.
func Rewrite[T any](s *Store, keep func(*T) bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	files, err := s.days()
	if err != nil {
		return err
	}
	for _, name := range files {
		old, err := os.ReadFile(name)
		if err != nil {
			return err
		}
		rows, err := readFile[T](name, nil)
		if err != nil {
			return err
		}
		var out []byte
		for _, r := range rows {
			if keep(&r) {
				b, _ := json.Marshal(r) // decoded from JSON: encodes again
				out = append(append(out, b...), '\n')
			}
		}
		if !bytes.Equal(out, old) {
			if err := atomicfile.Write(name, out, 0o600); err != nil {
				return err
			}
		}
	}
	return nil
}

func readFile[T any](name string, out []T) ([]T, error) {
	f, err := os.Open(name)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		var v T
		if json.Unmarshal(sc.Bytes(), &v) == nil {
			out = append(out, v)
		}
	}
	return out, sc.Err()
}
