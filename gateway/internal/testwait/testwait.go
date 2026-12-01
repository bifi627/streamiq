// Package testwait is for tests that wait on state another goroutine changes over a
// real socket or WebRTC connection, which testing/synctest can't fake. A test that
// waits only on timers and channels uses synctest instead.
package testwait

import (
	"bytes"
	"encoding/json"
	"io"
	"log/slog"
	"strings"
	"sync"
	"testing"
	"time"
)

// Until polls cond until it holds, and fails the test with msg once timeout passes.
func Until(t testing.TB, timeout time.Duration, cond func() bool, msg string, args ...any) {
	t.Helper()
	for deadline := time.Now().Add(timeout); !cond(); {
		if time.Now().After(deadline) {
			t.Fatalf(msg, args...)
		}
		time.Sleep(10 * time.Millisecond) //nolint:forbidigo // real I/O: synctest can't fake it
	}
}

// Logged sends the slog default to a buffer for the test (the log package with it) and
// returns whether a record with msg starting with prefix and attribute session=session
// came out yet: a line the connection's goroutines write.
func Logged(t testing.TB) func(session, prefix string) bool {
	logs := Logs(t)
	return func(session, prefix string) bool {
		for l := range strings.Lines(logs()) {
			var rec struct{ Msg, Session string }
			if json.Unmarshal([]byte(l), &rec) == nil && rec.Session == session &&
				strings.HasPrefix(rec.Msg, prefix) {
				return true
			}
		}
		return false
	}
}

// Logs sends the slog default to a buffer for the test and returns what came out yet:
// one JSON record per line.
func Logs(t testing.TB) func() string {
	var mu sync.Mutex
	var buf bytes.Buffer
	old := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(lockedWriter{&mu, &buf}, nil)))
	t.Cleanup(func() { slog.SetDefault(old) })
	return func() string {
		mu.Lock()
		defer mu.Unlock()
		return buf.String()
	}
}

type lockedWriter struct {
	mu *sync.Mutex
	w  io.Writer
}

func (l lockedWriter) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.w.Write(p)
}
