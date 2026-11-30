// Package recentlog keeps the gateway's log of the last Window in memory, for a
// problem report: the lines of one device's tunnels and the lines of no tunnel.
package recentlog

import (
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

// Window and Max: a report takes the lines of the last Window, the newest Max.
// keep caps the memory when every device logs at once (~250 B a line).
const (
	Window = 5 * time.Minute
	Max    = 500
	keep   = 20 * Max
)

// A tunnel's line names its session first: "gateway: session <id>: …" (sessions, tunnel).
var sessionRe = regexp.MustCompile(`"msg":"gateway: session ([^ :"]+):`)

// Log is an io.Writer under the gateway's slog handler: one JSON record per Write.
type Log struct {
	mu      sync.Mutex
	lines   []line
	devices map[string]device // session id → the client key it authed with
	now     func() time.Time  // nil = time.Now
}

type line struct {
	at      time.Time
	session string
	text    string
}

// device: kept while its tunnel is open, then Window after it ended.
type device struct {
	key   string
	ended time.Time // zero = open
}

func (l *Log) clock() time.Time {
	if l.now != nil {
		return l.now()
	}
	return time.Now()
}

func (l *Log) Write(p []byte) (int, error) {
	s := strings.TrimSuffix(string(p), "\n")
	session := ""
	if m := sessionRe.FindStringSubmatch(s); m != nil {
		session = m[1]
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.clock()
	l.lines = append(l.lines, line{at: now, session: session, text: s})
	l.prune(now)
	return len(p), nil
}

// prune drops the lines and devices older than Window, and the oldest lines over keep.
func (l *Log) prune(now time.Time) {
	old := now.Add(-Window)
	i := 0
	for i < len(l.lines) && (l.lines[i].at.Before(old) || len(l.lines)-i > keep) {
		i++
	}
	l.lines = l.lines[i:]
	for s, d := range l.devices {
		if !d.ended.IsZero() && d.ended.Before(old) {
			delete(l.devices, s)
		}
	}
}

// Authed: session authenticated with the client key key.
func (l *Log) Authed(session, key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.devices == nil {
		l.devices = map[string]device{}
	}
	l.devices[session] = device{key: key}
}

// Ended: session's tunnel ended (sessions.Ended, every tunnel's one way out).
func (l *Log) Ended(session string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if d, ok := l.devices[session]; ok {
		d.ended = l.clock()
		l.devices[session] = d
	}
}

// Lines is the newest Max lines of the last Window that belong to no session or to a
// session that authed with key. A session that never authed is left out: it could
// be another device's.
func (l *Log) Lines(key string) []string {
	l.mu.Lock()
	defer l.mu.Unlock()
	old := l.clock().Add(-Window)
	var out []string
	for i := len(l.lines) - 1; i >= 0 && len(out) < Max; i-- {
		ln := l.lines[i]
		if ln.at.Before(old) {
			break
		}
		if ln.session == "" || (key != "" && l.devices[ln.session].key == key) {
			out = append(out, ln.text)
		}
	}
	slices.Reverse(out)
	return out
}
