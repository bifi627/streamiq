package history

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"streamiq/gateway/internal/atomicfile"
	"streamiq/gateway/internal/tunnel"
)

// ReportLimit and ReportDays: the problem reports kept, the newest ReportLimit of the last
// ReportDays. A report's text is capped by the tunnel's request body (tunnel.MaxBody),
// its log lines by recentlog.Max.
const (
	ReportLimit = 20
	ReportDays  = 30
)

// Reports keeps the problem reports a browser sends by hand: one file per report,
// report-<unix nanos>-<rand>.json in the history dir (so a backup carries them).
type Reports struct {
	Dir     string // the history dir
	Gateway string // this enrollment's gateway id: reports of another aren't answered
	Version string // the gateway's
	// Sample is the box's health now; nil = an empty sample (tests).
	Sample func(context.Context) Sample
	// Log is the recent log lines of the device with that client key fp; nil = none.
	Log  func(key string) []string
	mu   sync.Mutex
	last int64 // the newest report's nanos sent since start (under mu)
}

// ServeAdd is POST /streamiq/reports: stores the text unparsed with the session's user,
// device and tunnel and the gateway's side now; 204. A body over tunnel.MaxBody never
// gets here (413).
func (rs *Reports) ServeAdd(w http.ResponseWriter, r *http.Request) {
	who := tunnel.SessionOf(r)
	if who.User == "" {
		tunnel.Fail(w, http.StatusForbidden, errors.New("reports: no user on this session"))
		return
	}
	var b AddReport
	if json.NewDecoder(r.Body).Decode(&b) != nil || b.Text == "" ||
		(b.Kind != "playback" && b.Kind != "diagnostics") {
		tunnel.Fail(w, http.StatusBadRequest, errors.New("reports: bad body"))
		return
	}
	var h Sample
	if rs.Sample != nil {
		h = rs.Sample(r.Context())
	}
	now := time.Now().UTC()
	rep := Report{
		GatewayID: rs.Gateway, UserID: who.User, DeviceKey: who.Key, Tunnel: who.ID,
		Kind: b.Kind, GatewayVersion: rs.Version, Text: b.Text,
		Health: row(entry{At: now, GatewayVersion: rs.Version, Sample: h}),
	}
	if who.Name != nil {
		rep.Device = who.Name()
	}
	if who.Route != nil {
		rep.Route = who.Route()
	}
	if rs.Log != nil {
		rep.Log = rs.Log(who.Key)
	}
	if err := rs.add(now, rep); err != nil {
		tunnel.Fail(w, http.StatusInternalServerError, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// ServeList is GET /streamiq/reports: the session user's own reports, or with
// ?scope=household (admin only) every member's with their userId; newest first, each
// without its text and log lines, with their sizes. ?id= answers that one report whole
// under the same rules (404 outside them). The log lines go to an admin only.
func (rs *Reports) ServeList(w http.ResponseWriter, r *http.Request) {
	who := tunnel.SessionOf(r)
	household, ok := scope(w, r, "reports")
	if !ok {
		return
	}
	rows, err := rs.read(time.Now())
	if err != nil {
		tunnel.Fail(w, http.StatusInternalServerError, err)
		return
	}
	id := r.URL.Query().Get("id")
	out := []Report{}
	for _, rep := range rows {
		switch {
		case household:
		case who.User != "" && rep.UserID == who.User:
			rep.UserID = ""
			if who.Role != tunnel.Admin {
				rep.Log = nil
			}
		default:
			continue
		}
		rep.TextBytes, rep.LogLines = len(rep.Text), len(rep.Log)
		if id != "" {
			if rep.ID == id {
				tunnel.JSON(w, http.StatusOK, rep)
				return
			}
			continue
		}
		rep.Text, rep.Log = "", nil
		out = append(out, rep)
	}
	if id != "" {
		tunnel.Fail(w, http.StatusNotFound, errors.New("reports: no such report"))
		return
	}
	tunnel.JSON(w, http.StatusOK, out)
}

// add stores rep at now, or 1 ns after the report before it when the clock hasn't moved
// on (Windows' coarse clock): its At and file name then sort strictly by send order.
func (rs *Reports) add(now time.Time, rep Report) error {
	rs.mu.Lock()
	defer rs.mu.Unlock()
	rs.last = max(now.UnixNano(), rs.last+1)
	rep.At = time.Unix(0, rs.last).UTC()
	rnd := make([]byte, 4)
	_, _ = rand.Read(rnd) // never fails (crypto/rand)
	// Zero-padded nanos: the names sort by time.
	rep.ID = fmt.Sprintf("%019d-%s", rs.last, hex.EncodeToString(rnd))
	b, err := json.Marshal(rep)
	if err != nil {
		return err
	}
	if err = atomicfile.Write(filepath.Join(rs.Dir, "report-"+rep.ID+".json"), b, 0o600); err != nil {
		return err
	}
	_, err = rs.prune(now)
	return err
}

// read is this enrollment's kept reports, newest first; a file that doesn't decode is skipped.
func (rs *Reports) read(now time.Time) ([]Report, error) {
	rs.mu.Lock()
	defer rs.mu.Unlock()
	files, err := rs.prune(now)
	var out []Report
	for _, f := range slices.Backward(files) {
		b, rerr := os.ReadFile(f)
		var rep Report
		if rerr == nil && json.Unmarshal(b, &rep) == nil && rep.GatewayID == rs.Gateway {
			out = append(out, rep)
		}
	}
	return out, err
}

// prune deletes all but the newest ReportLimit files of the last ReportDays and
// returns the kept ones, oldest first.
func (rs *Reports) prune(now time.Time) ([]string, error) {
	files, err := filepath.Glob(filepath.Join(rs.Dir, "report-*.json"))
	if err != nil {
		return nil, err
	}
	slices.Sort(files)
	oldest := now.AddDate(0, 0, -ReportDays).UnixNano()
	var kept []string
	for i, f := range files {
		if i < len(files)-ReportLimit || nanos(f) < oldest {
			if err := os.Remove(f); err != nil {
				return nil, err
			}
			continue
		}
		kept = append(kept, f)
	}
	return kept, nil
}

// nanos is the time in a report file's name (0 for a name that has none).
func nanos(file string) int64 {
	s, _, _ := strings.Cut(strings.TrimPrefix(filepath.Base(file), "report-"), "-")
	n, _ := strconv.ParseInt(s, 10, 64)
	return n
}

// scope reads ?scope= of a list endpoint: false after refusing an unknown scope, or the
// household scope to a member.
func scope(w http.ResponseWriter, r *http.Request, what string) (household, ok bool) {
	s := r.URL.Query()["scope"]
	household = len(s) > 0 && s[0] == "household"
	switch {
	case len(s) > 0 && !household:
		tunnel.Fail(w, http.StatusBadRequest, fmt.Errorf("%s: unknown scope", what))
		return false, false
	case household && tunnel.SessionOf(r).Role != tunnel.Admin:
		tunnel.Fail(w, http.StatusForbidden, fmt.Errorf("%s: the household scope is admin-only", what))
		return false, false
	}
	return household, true
}
