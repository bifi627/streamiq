package history

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"streamiq/gateway/internal/tunnel"
)

func reportsAPI(rs *Reports) *tunnel.Router {
	rt := tunnel.NewRouter()
	rt.Handle("GET "+ReportsPath, http.HandlerFunc(rs.ServeList))
	rt.Handle("POST "+ReportsPath, http.HandlerFunc(rs.ServeAdd))
	return rt
}

func send(rt *tunnel.Router, who tunnel.Session, kind, text string) int {
	b, _ := json.Marshal(AddReport{Kind: kind, Text: text})
	s, _, _, _ := tunnel.Do(rt, who, "POST", ReportsPath, string(b))
	return s
}

func TestAReportKeepsTheGatewaysSideAndTheTextUnparsed(t *testing.T) {
	cpu, n := 12.5, 2
	samples := 0
	rs := &Reports{Dir: t.TempDir(), Gateway: "g1", Version: "1.2.3", Sample: func(context.Context) Sample {
		samples++
		return Sample{Jellyfin: Jellyfin{Reachable: true, Version: "10.11"}, Transcodes: &n, CPU: &cpu}
	}}
	rt := reportsAPI(rs)
	who := tunnel.Session{
		ID: "s1", User: "u1", Key: "fp1", Name: func() string { return "Mi TV" },
		Route: func() string { return "relay" },
	}
	text := "StreamIQ problem report\n{\"not\": parsed}\n"
	if s := send(rt, who, "playback", text); s != http.StatusNoContent {
		t.Fatalf("POST: %d", s)
	}
	_, rows := get[[]Report](t, rt, who, ReportsPath)
	if len(rows) != 1 || samples != 1 {
		t.Fatalf("rows %d, samples taken %d", len(rows), samples)
	}
	if rows[0].Text != "" || rows[0].TextBytes != len(text) {
		t.Fatalf("list row: text %q, %d bytes", rows[0].Text, rows[0].TextBytes)
	}
	_, r := get[Report](t, rt, who, ReportsPath+"?id="+rows[0].ID)
	if r.Text != text || r.Kind != "playback" || r.Device != "Mi TV" || r.DeviceKey != "fp1" ||
		r.Tunnel != "s1" || r.Route != "relay" || r.GatewayVersion != "1.2.3" || r.UserID != "" ||
		time.Since(r.At) > time.Minute {
		t.Fatalf("report %+v", r)
	}
	h := r.Health
	if !*h.JellyfinReachable || *h.Transcodes != 2 || *h.CPU != 12.5 || *h.GatewayVersion != "1.2.3" {
		t.Fatalf("health %+v", h)
	}
}

func TestAReportIsRefusedOverTheLimitOrMalformed(t *testing.T) {
	rs := &Reports{Dir: t.TempDir()}
	rt := reportsAPI(rs)
	u := tunnel.Session{User: "u1"}
	for _, c := range []struct {
		who        tunnel.Session
		kind, text string
		want       int
	}{
		{u, "playback", strings.Repeat("x", tunnel.MaxBody), http.StatusRequestEntityTooLarge},
		{u, "other", "x", http.StatusBadRequest},
		{u, "diagnostics", "", http.StatusBadRequest},
		{tunnel.Session{}, "playback", "x", http.StatusForbidden},
	} {
		if s := send(rt, c.who, c.kind, c.text); s != c.want {
			t.Errorf("%s (%d bytes): %d, want %d", c.kind, len(c.text), s, c.want)
		}
	}
	if files, _ := filepath.Glob(filepath.Join(rs.Dir, "*")); len(files) != 0 {
		t.Fatalf("stored %v", files)
	}
}

func TestTheReportsKeepTheNewest20Of30Days(t *testing.T) {
	rs := &Reports{Dir: t.TempDir()}
	now := time.Now().UTC()
	old := Report{UserID: "u1", Text: "old"}
	if err := rs.add(now.AddDate(0, 0, -ReportDays-1), old); err != nil {
		t.Fatal(err)
	}
	for i := range ReportLimit + 2 {
		if err := rs.add(now.Add(time.Duration(i)*time.Second), Report{UserID: "u1", Text: fmt.Sprint(i)}); err != nil {
			t.Fatal(err)
		}
	}
	files, _ := filepath.Glob(filepath.Join(rs.Dir, "report-*.json"))
	rows, err := rs.read(now)
	if err != nil || len(files) != ReportLimit || len(rows) != ReportLimit {
		t.Fatalf("files %d, rows %d, %v", len(files), len(rows), err)
	}
	if rows[0].Text != fmt.Sprint(ReportLimit+1) || rows[ReportLimit-1].Text != "2" {
		t.Fatalf("newest %q, oldest %q: want newest first, the first two gone", rows[0].Text, rows[ReportLimit-1].Text)
	}
	// A report past 30 days goes on a read, too.
	rows, _ = rs.read(now.AddDate(0, 0, ReportDays).Add(time.Minute))
	if len(rows) != 0 {
		t.Fatalf("after 30 days: %d rows", len(rows))
	}
}

func TestTheReportsListOwnOrHouseholdNewestFirst(t *testing.T) {
	rs := &Reports{Dir: t.TempDir(), Gateway: "g1"}
	rt := reportsAPI(rs)
	for _, u := range []string{"u1", "u2", "u1"} {
		if s := send(rt, tunnel.Session{User: u}, "diagnostics", "from "+u); s != http.StatusNoContent {
			t.Fatal(s)
		}
	}
	// Another enrollment's report (a re-enrolled gateway) is never answered.
	b, _ := json.Marshal(Report{ID: "x", GatewayID: "g0", UserID: "u1", At: time.Now()})
	if err := os.WriteFile(
		filepath.Join(rs.Dir, fmt.Sprintf("report-%019d-x.json", time.Now().UnixNano())),
		b,
		0o600,
	); err != nil {
		t.Fatal(err)
	}
	_, own := get[[]Report](t, rt, tunnel.Session{User: "u1", Role: tunnel.Member}, ReportsPath)
	if len(own) != 2 || own[0].UserID != "" || !own[0].At.After(own[1].At) {
		t.Fatalf("own: %+v", own)
	}
	if s, _ := get[[]Report](
		t,
		rt,
		tunnel.Session{User: "u1", Role: tunnel.Member},
		ReportsPath+"?scope=household",
	); s != http.StatusForbidden {
		t.Fatalf("member, household scope: %d", s)
	}
	if s, _ := get[[]Report](t, rt, tunnel.Session{User: "u1"}, ReportsPath+"?scope=mine"); s != http.StatusBadRequest {
		t.Fatalf("unknown scope: %d", s)
	}
	_, all := get[[]Report](t, rt, tunnel.Session{User: "u9", Role: tunnel.Admin}, ReportsPath+"?scope=household")
	if len(all) != 3 || all[1].UserID != "u2" || all[1].TextBytes != len("from u2") {
		t.Fatalf("household: %+v", all)
	}
	_, none := get[[]Report](t, rt, tunnel.Session{}, ReportsPath)
	if len(none) != 0 {
		t.Fatalf("no user: %+v", none)
	}
}

func TestReportsSentAtTheSameClockTimeListInSendOrder(t *testing.T) {
	rs := &Reports{Dir: t.TempDir(), Gateway: "g1"}
	now := time.Now()
	for _, text := range []string{"first", "second", "third"} {
		if err := rs.add(now, Report{GatewayID: "g1", UserID: "u1", Text: text}); err != nil {
			t.Fatal(err)
		}
	}
	rows, err := rs.read(now)
	if err != nil || len(rows) != 3 {
		t.Fatalf("%v %+v", err, rows)
	}
	for i, want := range []string{"third", "second", "first"} {
		if rows[i].Text != want || (i > 0 && !rows[i-1].At.After(rows[i].At)) {
			t.Fatalf("row %d: %+v", i, rows)
		}
	}
}

// A report stores its device's recent log lines; they're answered to an admin only (#1075).
func TestAReportsLogLinesGoToAnAdminOnly(t *testing.T) {
	var asked string
	rs := &Reports{Dir: t.TempDir(), Gateway: "g1", Log: func(key string) []string {
		asked = key
		return []string{`{"msg":"gateway: tunnel -> 204","session":"s1"}`}
	}}
	rt := reportsAPI(rs)
	for _, u := range []string{"admin", "member"} {
		if s := send(rt, tunnel.Session{User: u, Key: "fp1"}, "playback", "x"); s != http.StatusNoContent {
			t.Fatal(s)
		}
	}
	if asked != "fp1" {
		t.Fatalf("asked for the lines of %q, want the session's client key", asked)
	}
	logOf := func(rows []Report) (n []int) {
		for _, r := range rows {
			n = append(n, len(r.Log)*100+r.LogLines)
		}
		return n
	}
	admin := tunnel.Session{User: "admin", Role: tunnel.Admin}
	member := tunnel.Session{User: "member", Role: tunnel.Member}
	_, own := get[[]Report](t, rt, admin, ReportsPath)
	_, all := get[[]Report](t, rt, admin, ReportsPath+"?scope=household")
	_, mine := get[[]Report](t, rt, member, ReportsPath)
	// The list carries counts only: 1 = no lines, a count of 1.
	if fmt.Sprint(logOf(own), logOf(all), logOf(mine)) != "[1] [1 1] [0]" {
		t.Fatalf("log lines: admin's own %v, household %v, member's own %v", logOf(own), logOf(all), logOf(mine))
	}
	_, one := get[Report](t, rt, admin, ReportsPath+"?scope=household&id="+all[1].ID)
	_, memberOne := get[Report](t, rt, member, ReportsPath+"?id="+mine[0].ID)
	if fmt.Sprint(logOf([]Report{one, memberOne})) != "[101 0]" {
		t.Fatalf("one report: admin %+v, member %+v", one, memberOne)
	}
}

// ?id= answers one report whole under the list's rules; any other id is a 404 (#1102).
func TestOneReportByIDUnderTheListsRules(t *testing.T) {
	rs := &Reports{Dir: t.TempDir(), Gateway: "g1"}
	rt := reportsAPI(rs)
	for _, u := range []string{"u1", "u2"} {
		if s := send(rt, tunnel.Session{User: u}, "diagnostics", "from "+u); s != http.StatusNoContent {
			t.Fatal(s)
		}
	}
	admin := tunnel.Session{User: "u9", Role: tunnel.Admin}
	_, all := get[[]Report](t, rt, admin, ReportsPath+"?scope=household")
	u2, u1 := all[0].ID, all[1].ID
	for _, c := range []struct {
		who  tunnel.Session
		url  string
		want int
		text string
	}{
		{tunnel.Session{User: "u1", Role: tunnel.Member}, "?id=" + u1, http.StatusOK, "from u1"},
		{tunnel.Session{User: "u1", Role: tunnel.Member}, "?id=" + u2, http.StatusNotFound, ""},
		{tunnel.Session{User: "u1", Role: tunnel.Member}, "?scope=household&id=" + u2, http.StatusForbidden, ""},
		{admin, "?id=" + u2, http.StatusNotFound, ""}, // the admin's own scope
		{admin, "?scope=household&id=" + u2, http.StatusOK, "from u2"},
		{admin, "?scope=household&id=nope", http.StatusNotFound, ""},
		{tunnel.Session{}, "?id=" + u1, http.StatusNotFound, ""},
	} {
		s, r := get[Report](t, rt, c.who, ReportsPath+c.url)
		if s != c.want || r.Text != c.text {
			t.Errorf("%s as %q: %d %q, want %d %q", c.url, c.who.User, s, r.Text, c.want, c.text)
		}
	}
}
