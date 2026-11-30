package recentlog

import (
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestLinesOfOneDevice(t *testing.T) {
	now := time.Date(2026, 11, 30, 12, 0, 0, 0, time.UTC)
	l := &Log{now: func() time.Time { return now }}
	log := slog.New(slog.NewJSONHandler(l, nil))
	log.Info("gateway: too old")
	now = now.Add(Window + time.Second)
	log.Info("gateway: session a: connecting") // before its auth: still a's
	l.Authed("a", "tv")
	log.Info("gateway: session a: tunnel -> 204")
	log.Info("gateway: session b: tunnel -> 200") // another device
	l.Authed("b", "phone")
	log.Info("gateway: session c: failed") // never authed
	log.Info("gateway: Jellyfin settings not applied", "err", "x")
	l.Authed("d", "tv") // a later tunnel of the same device
	log.Info("gateway: session d: tunnel -> 206")

	got := msgs(l.Lines("tv"))
	want := []string{
		"gateway: session a: connecting", "gateway: session a: tunnel -> 204",
		"gateway: Jellyfin settings not applied", "gateway: session d: tunnel -> 206",
	}
	if !slices.Equal(got, want) {
		t.Fatalf("tv's lines = %q, want %q", got, want)
	}
	if got := msgs(l.Lines("")); !slices.Equal(got, []string{"gateway: Jellyfin settings not applied"}) {
		t.Fatalf("no key = %q, want only the line of no session", got)
	}
	// A closed tunnel's lines stay for Window after its last one, then go with it.
	now = now.Add(Window + time.Second)
	if got := l.Lines("tv"); len(got) != 0 {
		t.Fatalf("after Window = %q, want none", got)
	}
}

func TestNewestMax(t *testing.T) {
	l := &Log{}
	for i := range Max + 10 {
		fmt.Fprintf(l, `{"msg":"gateway: line %d"}`+"\n", i)
	}
	got := l.Lines("tv")
	if len(got) != Max || got[0] != fmt.Sprintf(`{"msg":"gateway: line %d"}`, 10) ||
		got[Max-1] != fmt.Sprintf(`{"msg":"gateway: line %d"}`, Max+9) {
		t.Fatalf("got %d lines, %q … %q", len(got), got[0], got[len(got)-1])
	}
}

func TestKeepCapsMemory(t *testing.T) {
	l := &Log{}
	for range keep + 5 {
		fmt.Fprintln(l, `{"msg":"x"}`)
	}
	if len(l.lines) != keep {
		t.Fatalf("kept %d lines, want %d", len(l.lines), keep)
	}
}

// msgs is each JSON line's message.
func msgs(lines []string) []string {
	var out []string
	for _, s := range lines {
		_, m, _ := strings.Cut(s, `"msg":"`)
		m, _, _ = strings.Cut(m, `"`)
		out = append(out, m)
	}
	return out
}
