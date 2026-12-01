package history

import (
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"slices"
	"sync"
	"time"

	"streamiq/gateway/internal/tunnel"
)

// ViewLimit caps GET /streamiq/views without itemId; the watch history is kept forever.
// ponytail: newest ViewLimit, no paging; page with ?before= if the page needs more.
const ViewLimit = 500

// A Jellyfin item id, as the Jellyfin policy reads one.
var itemID = regexp.MustCompile(`^` + tunnel.JellyfinID + `$`)

// ViewWindow: a view of an item its user already has a view of within this time (from
// that recorded view) is the same watch, not stored again.
const ViewWindow = 3 * time.Hour

// Views is the watch history: one line per playback, kept per user. The day files are
// read once, on first use; after that it answers from memory (5,000 views are ~0.6 MB).
// Nothing else writes the files while the gateway runs: restore refuses then.
type Views struct {
	Store *Store
	mu    sync.Mutex
	rows  []View // oldest first; nil until loaded
}

// load reads the day files into rows the first time; v.mu held.
func (v *Views) load() error {
	if v.rows != nil {
		return nil
	}
	rows, err := Read[View](v.Store)
	if err == nil {
		v.rows = append([]View{}, rows...)
	}
	return err
}

// add records the view record makes of now unless seen matches one: the clock read, the
// check and the write under one lock, so two concurrent calls can't both add one. A view
// joins rows only once its day file has it.
func (v *Views) add(record func(now time.Time) (View, func(View) bool)) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.load(); err != nil {
		return err
	}
	now := time.Now().UTC()
	row, seen := record(now)
	if slices.ContainsFunc(v.rows, seen) {
		return nil
	}
	if err := v.Store.Append(now, row); err != nil {
		return err
	}
	v.rows = append(v.rows, row)
	return nil
}

// ServeAdd is POST /streamiq/views: records a view of itemId by the session's user, now,
// unless that user has one of it within ViewWindow; 204 either way.
func (v *Views) ServeAdd(w http.ResponseWriter, r *http.Request) {
	user := tunnel.SessionOf(r).User
	if user == "" {
		tunnel.Fail(w, http.StatusForbidden, errors.New("views: no user on this session"))
		return
	}
	var b AddView
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&b) != nil || !itemID.MatchString(b.ItemID) {
		tunnel.Fail(w, http.StatusBadRequest, errors.New("views: bad body"))
		return
	}
	record := func(now time.Time) (View, func(View) bool) {
		return View{ItemID: b.ItemID, At: now, UserID: user}, func(l View) bool {
			ago := now.Sub(l.At) // a view stamped ahead of a clock set back is not one
			return l.UserID == user && l.ItemID == b.ItemID && ago >= 0 && ago < ViewWindow
		}
	}
	if err := v.add(record); err != nil {
		tunnel.Fail(w, http.StatusInternalServerError, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// ServeList is GET /streamiq/views[?itemId=]: the session user's own views, newest
// first: of that item all of them (the view count), else the newest ViewLimit. Who asks
// comes from the session, never the request.
// ponytail: a scan of every view in memory per call; an index per user if it shows.
func (v *Views) ServeList(w http.ResponseWriter, r *http.Request) {
	user := tunnel.SessionOf(r).User
	item, one := r.URL.Query()["itemId"]
	if one && (len(item) != 1 || !itemID.MatchString(item[0])) {
		tunnel.Fail(w, http.StatusBadRequest, errors.New("views: bad itemId"))
		return
	}
	out, err := v.list(user, item, one)
	if err != nil {
		tunnel.Fail(w, http.StatusInternalServerError, err)
		return
	}
	tunnel.JSON(w, http.StatusOK, out)
}

// list is user's views, newest first: of item[0] all of them when one, else the newest
// ViewLimit; none for no user.
func (v *Views) list(user string, item []string, one bool) ([]View, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.load(); err != nil {
		return nil, err
	}
	out := []View{}
	for _, l := range slices.Backward(v.rows) {
		if !one && len(out) == ViewLimit {
			break
		}
		if user != "" && l.UserID == user && (!one || l.ItemID == item[0]) {
			l.UserID = ""
			out = append(out, l)
		}
	}
	return out, nil
}
