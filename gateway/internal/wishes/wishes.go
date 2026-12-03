// Package wishes keeps a household's wishes: titles a member asks the admin for,
// in free text, stored in this gateway's state dir only (what someone wants to
// watch stays home; the requester is a users.id, never a name).
package wishes

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"streamiq/gateway/internal/atomicfile"
	"streamiq/gateway/internal/tunnel"
)

// File is the store's name in the state dir: every wish, oldest first.
const File = "wishes.json"

// Keep is how long a done or declined wish stays after closing.
const Keep = 30 * 24 * time.Hour

var errNotFound = errors.New("wishes: no such wish")

// Store is wishes.json behind one mutex. ponytail: the whole list rewritten per
// change; MaxWishes keeps it small.
type Store struct {
	mu   sync.Mutex
	path string
	w    []Wish
}

// Load reads dir's wishes.json; none yet is an empty store.
func Load(dir string) (*Store, error) {
	s := &Store{path: filepath.Join(dir, File)}
	if err := atomicfile.Load(s.path, &s.w); err != nil {
		return nil, fmt.Errorf("wishes: %w", err)
	}
	return s, nil
}

// Register adds the wish endpoints to rt.
func (s *Store) Register(rt *tunnel.Router) {
	rt.Handle("GET "+WishesPath, http.HandlerFunc(s.ServeList))
	rt.Handle("POST "+WishesPath, http.HandlerFunc(s.ServeAdd))
	rt.Handle("PUT "+WishesPath+"/{id}", http.HandlerFunc(s.ServeSet), tunnel.AdminOnly)
	rt.Handle("DELETE "+WishesPath+"/{id}", http.HandlerFunc(s.ServeDelete))
}

// ServeList is GET WishesPath: every wish, newest first, to any member.
func (s *Store) ServeList(w http.ResponseWriter, _ *http.Request) {
	s.mu.Lock()
	out := slices.Clone(s.w)
	s.mu.Unlock()
	if out == nil {
		out = []Wish{}
	}
	slices.Reverse(out) // the newer of two at the same time first
	slices.SortStableFunc(out, func(a, b Wish) int { return b.CreatedAt.Compare(a.CreatedAt) })
	tunnel.JSON(w, http.StatusOK, out)
}

// ServeAdd is POST WishesPath: an open wish for the session's user; 201 with it.
func (s *Store) ServeAdd(w http.ResponseWriter, r *http.Request) {
	user := tunnel.SessionOf(r).User
	if user == "" {
		tunnel.Fail(w, http.StatusForbidden, errors.New("wishes: no user on this session"))
		return
	}
	var b AddWish
	text, ok := "", decode(w, r, &b) == nil
	if ok {
		text, ok = trimmed(b.Text, 1, MaxText)
	}
	if !ok {
		tunnel.Fail(w, http.StatusBadRequest, fmt.Errorf("wishes: a wish is 1-%d characters", MaxText))
		return
	}
	id := make([]byte, 8)
	_, _ = rand.Read(id) // never fails (crypto/rand)
	wish := Wish{ID: hex.EncodeToString(id), Text: text, UserID: user, CreatedAt: time.Now().UTC(), State: Open}
	err := s.change(func(ws []Wish) ([]Wish, error) {
		if len(ws) >= MaxWishes {
			return nil, errFull
		}
		return append(ws, wish), nil
	})
	if err != nil {
		tunnel.Fail(w, status(err), err)
		return
	}
	tunnel.JSON(w, http.StatusCreated, wish)
}

var errFull = fmt.Errorf("wishes: this gateway holds at most %d wishes", MaxWishes)

// ServeSet is PUT WishesPath/{id} (AdminOnly): sets the state; closing stamps
// closedAt (kept when it was closed already) and the note, reopening clears both; 204.
func (s *Store) ServeSet(w http.ResponseWriter, r *http.Request) {
	var b SetWish
	note, ok := "", decode(w, r, &b) == nil && slices.Contains([]string{Open, Done, Declined}, b.State)
	if ok {
		note, ok = trimmed(b.Note, 0, MaxNote)
	}
	if !ok {
		err := fmt.Errorf("wishes: a state open|done|declined and a note of at most %d characters", MaxNote)
		tunnel.Fail(w, http.StatusBadRequest, err)
		return
	}
	now := time.Now().UTC()
	err := s.edit(r.PathValue("id"), func(ws []Wish, i int) ([]Wish, error) {
		ws[i] = closeAs(ws[i], b.State, note, now)
		return ws, nil
	})
	reply(w, err)
}

func closeAs(wi Wish, state, note string, now time.Time) Wish {
	wi.State, wi.Note = state, note
	switch {
	case state == Open:
		wi.ClosedAt, wi.Note = nil, ""
	case wi.ClosedAt == nil:
		wi.ClosedAt = &now
	}
	return wi
}

// ServeDelete is DELETE WishesPath/{id}: the requester's own open wish, or any by an admin; 204.
func (s *Store) ServeDelete(w http.ResponseWriter, r *http.Request) {
	who := tunnel.SessionOf(r)
	err := s.edit(r.PathValue("id"), func(ws []Wish, i int) ([]Wish, error) {
		if who.Role != tunnel.Admin && (ws[i].UserID != who.User || who.User == "" || ws[i].State != Open) {
			return nil, errForbidden
		}
		return slices.Delete(ws, i, i+1), nil
	})
	reply(w, err)
}

var errForbidden = errors.New("wishes: only the requester withdraws an open wish; an admin removes any")

func reply(w http.ResponseWriter, err error) {
	if err != nil {
		tunnel.Fail(w, status(err), err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func status(err error) int {
	switch {
	case errors.Is(err, errNotFound):
		return http.StatusNotFound
	case errors.Is(err, errForbidden):
		return http.StatusForbidden
	case errors.Is(err, errFull):
		return http.StatusConflict
	}
	return http.StatusInternalServerError
}

func decode(w http.ResponseWriter, r *http.Request, v any) error {
	return json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(v)
}

// trimmed is s trimmed, if it has min–max characters.
func trimmed(s string, minLen, maxLen int) (string, bool) {
	s = strings.TrimSpace(s)
	n := utf8.RuneCountInString(s)
	return s, n >= minLen && n <= maxLen
}

// edit runs f on the wish with id (errNotFound if there is none).
func (s *Store) edit(id string, f func(ws []Wish, i int) ([]Wish, error)) error {
	return s.change(func(ws []Wish) ([]Wish, error) {
		i := slices.IndexFunc(ws, func(w Wish) bool { return w.ID == id })
		if i < 0 {
			return nil, errNotFound
		}
		return f(ws, i)
	})
}

// change saves f's edit of a copy of the wishes; an error or a failed save changes nothing.
func (s *Store) change(f func([]Wish) ([]Wish, error)) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	ws, err := f(slices.Clone(s.w))
	if err != nil {
		return err
	}
	if err := atomicfile.Save(s.path, ws, 0o600); err != nil {
		return err
	}
	s.w = ws
	return nil
}

// Erase drops a deleted account's wishes.
func (s *Store) Erase(user string) error {
	return s.change(func(ws []Wish) ([]Wish, error) {
		return slices.DeleteFunc(ws, func(w Wish) bool { return w.UserID == user }), nil
	})
}

// sweepEvery: at start, then daily (the tags sweep's schedule).
const sweepEvery = 24 * time.Hour

// Run sweeps at start, then every sweepEvery.
func (s *Store) Run(ctx context.Context) {
	for {
		if err := s.Sweep(time.Now().UTC()); err != nil {
			slog.Warn("gateway: wish sweep skipped", "err", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(sweepEvery):
		}
	}
}

// Sweep removes every wish closed for Keep by now.
func (s *Store) Sweep(now time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	ws := slices.DeleteFunc(slices.Clone(s.w), func(w Wish) bool { return gone(w, now) })
	if len(ws) == len(s.w) {
		return nil
	}
	if err := atomicfile.Save(s.path, ws, 0o600); err != nil {
		return err
	}
	s.w = ws
	return nil
}

func gone(w Wish, now time.Time) bool {
	return w.ClosedAt != nil && now.Sub(*w.ClosedAt) >= Keep
}
