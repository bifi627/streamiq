package history

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"streamiq/gateway/internal/tunnel"
)

// A deleted account's watch history goes from the files and the memory; another user's stays.
func TestEraseDropsTheUsersViews(t *testing.T) {
	s := &Store{Dir: t.TempDir(), Kind: "views"}
	v := &Views{Store: s}
	seedView(t, s, "gone", item1, time.Now().AddDate(0, 0, -3))
	seedView(t, s, "kept", item1, time.Now())
	rt := viewsAPI(v)
	add(t, rt, tunnel.Session{User: "gone"}, `{"itemId":"`+item2+`"}`) // loads the memory too
	if err := v.Erase("gone"); err != nil {
		t.Fatal(err)
	}
	if _, got := get[[]View](t, rt, tunnel.Session{User: "gone"}, ViewsPath); len(got) != 0 {
		t.Fatalf("from memory: %+v", got)
	}
	if _, got := get[[]View](t, viewsAPI(&Views{Store: s}), tunnel.Session{User: "kept"}, ViewsPath); len(got) != 1 {
		t.Fatalf("another user's: %+v", got)
	}
	rows, err := Read[View](s)
	if err != nil || len(rows) != 1 || rows[0].UserID != "kept" {
		t.Fatalf("files: %+v %v", rows, err)
	}
}

// Its tunnel lines stay, without the userId.
func TestEraseBlanksTheUserOnTunnelLines(t *testing.T) {
	tn := &Tunnels{Store: &Store{Dir: t.TempDir(), Kind: "tunnels", Days: TunnelDays}, Gateway: "g1"}
	now := time.Now()
	for _, u := range []string{"gone", "kept", "gone"} {
		if err := tn.Record(tunnel.Report{Session: "s-" + u}, u, now.Add(-time.Minute), now, 0); err != nil {
			t.Fatal(err)
		}
	}
	if err := tn.Erase("gone"); err != nil {
		t.Fatal(err)
	}
	rows, err := Read[Tunnel](tn.Store)
	if err != nil || len(rows) != 3 || rows[0].UserID != "" || rows[1].UserID != "kept" || rows[2].UserID != "" {
		t.Fatalf("%+v %v", rows, err)
	}
	if rows[0].ID != "s-gone" || rows[0].GatewayID != "g1" {
		t.Fatalf("the line lost more than its user: %+v", rows[0])
	}
}

// Its problem reports go, of this enrollment or an earlier one.
func TestEraseDeletesTheUsersReports(t *testing.T) {
	dir := t.TempDir()
	rs := &Reports{Dir: dir, Gateway: "g1"}
	rt := reportsAPI(rs)
	for _, u := range []string{"gone", "kept"} {
		if s := send(rt, tunnel.Session{User: u}, "playback", "text"); s != 204 {
			t.Fatal(s)
		}
	}
	old := `{"id":"x","gatewayId":"g0","userId":"gone"}`
	if err := os.WriteFile(filepath.Join(dir, "report-0000000000000000001-00.json"), []byte(old), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := rs.Erase("gone"); err != nil {
		t.Fatal(err)
	}
	files, _ := filepath.Glob(filepath.Join(dir, "report-*.json"))
	if len(files) != 1 {
		t.Fatalf("%d reports left, want kept's", len(files))
	}
	if _, got := get[[]Report](t, rt, tunnel.Session{User: "kept"}, ReportsPath); len(got) != 1 {
		t.Fatalf("kept's: %+v", got)
	}
}
