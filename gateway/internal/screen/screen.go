package screen

// Screen relay (docs/protocol.md "Screens"): a TV in screen mode holds
// GET /streamiq/screen open; phones on the same gateway list open screens and
// POST commands, which the gateway writes to that held response as NDJSON lines.
// Opt-in is structural: only a session holding the channel has a screen id, so
// nothing else can be reached. What's watched never leaves the gateway.

import (
	"cmp"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"slices"
	"sync"
	"time"

	"streamiq/gateway/internal/tunnel"
)

const (
	ScreenPath  = "/streamiq/screen"
	ScreensPath = "/streamiq/screens"
)

// Register adds the screen endpoints to the gateway API.
func Register(rt *tunnel.Router) {
	rt.Handle("GET "+ScreenPath, http.HandlerFunc(serveScreen))
	rt.Handle("POST "+ScreenPath+"/state", http.HandlerFunc(serveScreenState))
	rt.Handle("GET "+ScreensPath, http.HandlerFunc(serveScreens))
	rt.Handle("POST "+ScreensPath+"/{id}", http.HandlerFunc(serveScreenCommand))
}

// screenCommand is any phone → TV command (types.go has each one), decoded flat so
// valid can refuse a field that belongs to another kind. The gateway re-encodes it
// (wire), so only the command's own fields reach the TV.
type screenCommand struct {
	Type       string `json:"type"` // play | pause | resume | seek | stop | tracks | cancelNext
	ItemID     string `json:"itemId,omitempty"`
	StartTicks *int64 `json:"startTicks,omitempty"`
	Ticks      *int64 `json:"ticks,omitempty"`
	Audio      *int   `json:"audio,omitempty"`
	Subtitle   *int   `json:"subtitle,omitempty"`
}

var itemID = regexp.MustCompile(`^` + tunnel.JellyfinID + `$`)

func (c screenCommand) valid() bool {
	switch c.Type {
	case "pause", "resume", "stop", "cancelNext":
		return c.bare()
	case "play":
		ok := itemID.MatchString(c.ItemID) && atLeast(c.StartTicks, 0)
		c.ItemID, c.StartTicks = "", nil
		return ok && c.bare()
	case "seek":
		ok := c.Ticks != nil && *c.Ticks >= 0
		c.Ticks = nil
		return ok && c.bare()
	case "tracks":
		ok := (c.Audio != nil || c.Subtitle != nil) && atLeast(c.Audio, 0) && atLeast(c.Subtitle, -1)
		c.Audio, c.Subtitle = nil, nil
		return ok && c.bare()
	}
	return false
}

// bare: no field but Type is set. valid clears the fields a type takes, then asks.
func (c screenCommand) bare() bool { return c == screenCommand{Type: c.Type} }

// wire is a valid c as its own command type.
func (c screenCommand) wire() any {
	switch c.Type {
	case "play":
		return PlayCommand{c.Type, c.ItemID, c.StartTicks}
	case "pause":
		return PauseCommand{c.Type}
	case "resume":
		return ResumeCommand{c.Type}
	case "stop":
		return StopCommand{c.Type}
	case "cancelNext":
		return CancelNextCommand{c.Type}
	case "seek":
		return SeekCommand{c.Type, *c.Ticks}
	}
	return TracksCommand{c.Type, c.Audio, c.Subtitle}
}

// atLeast: unset, or set to least or more.
func atLeast[T int | int64](p *T, least T) bool { return p == nil || *p >= least }

// screen is one open screen, held by its GET /streamiq/screen.
type screen struct {
	id, name, session string
	closed, done      <-chan struct{} // the channel's close; the request's end (r.Context())
	cmds              chan []byte     // NDJSON lines, in arrival order (last command wins)

	mu    sync.Mutex
	state *ScreenState
	at    time.Time // state's arrival
}

// maxQueued: commands a stalled TV may fall behind by; past it the oldest is
// dropped, so the newest still arrives (last command wins). One of them is the
// line serveScreen holds while its write waits, the rest wait in cmds.
const maxQueued = 16

var screens = struct {
	sync.Mutex
	m map[string]*screen
}{m: map[string]*screen{}}

// gone: the channel closed or the request ended; the screen is dead even
// before its handler removes it.
func (s *screen) gone() bool {
	select {
	case <-s.closed:
		return true
	case <-s.done:
		return true
	default:
		return false
	}
}

// screenOf finds the session's open screen; caller holds screens.
func screenOf(session string) *screen {
	for _, s := range screens.m {
		if s.session == session && !s.gone() {
			return s
		}
	}
	return nil
}

// body reads a gateway API request body (≤ tunnel.MaxBody, checked by the tunnel).
func body(r *http.Request) []byte { b, _ := io.ReadAll(r.Body); return b }

// serveScreen holds the TV's screen open: each command is one NDJSON line,
// until the request ends (r.Context(): the channel closed, or the reply can't be
// sent on), which removes the screen.
func serveScreen(w http.ResponseWriter, r *http.Request) {
	who := tunnel.SessionOf(r)
	if who.ID == "" || who.Closed == nil || who.Name == nil {
		tunnel.Fail(w, http.StatusNotFound, fmt.Errorf("screen: no session"))
		return
	}
	name := who.Name() // outside the lock: it reads the pairing store
	screens.Lock()
	if screenOf(who.ID) != nil {
		screens.Unlock()
		tunnel.Fail(w, http.StatusConflict, fmt.Errorf("screen: session %s already holds a screen", who.ID))
		return
	}
	s := &screen{
		id:      rand.Text(),
		name:    name,
		session: who.ID,
		closed:  who.Closed,
		done:    r.Context().Done(),
		cmds:    make(chan []byte, maxQueued-1),
	}
	screens.m[s.id] = s
	screens.Unlock()
	defer func() {
		screens.Lock()
		delete(screens.m, s.id)
		screens.Unlock()
	}()
	w.Header().Set("Content-Type", "application/x-ndjson")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	http.NewResponseController(w).Flush()
	for {
		select {
		case line := <-s.cmds:
			if _, err := w.Write(line); err != nil {
				return
			}
			http.NewResponseController(w).Flush()
		case <-s.done:
			return
		}
	}
}

func serveScreenState(w http.ResponseWriter, r *http.Request) {
	who := tunnel.SessionOf(r)
	screens.Lock()
	s := screenOf(who.ID)
	screens.Unlock()
	if who.ID == "" || s == nil {
		tunnel.Fail(w, http.StatusNotFound, fmt.Errorf("screen: state from a session without a screen"))
		return
	}
	var st ScreenState
	if json.Unmarshal(body(r), &st) != nil || st.PositionTicks < 0 || st.DurationTicks < 0 ||
		(st.ItemID != "" && !itemID.MatchString(st.ItemID)) ||
		(st.Audio != nil && *st.Audio < 0) || (st.Subtitle != nil && *st.Subtitle < -1) ||
		(st.Next != nil && (!itemID.MatchString(st.Next.ItemID) || st.Next.SecondsLeft < 0)) {
		tunnel.Fail(w, http.StatusBadRequest, fmt.Errorf("screen: bad state"))
		return
	}
	s.mu.Lock()
	s.state, s.at = &st, time.Now()
	s.mu.Unlock()
	w.WriteHeader(http.StatusNoContent)
}

// after is the state d after its post: while it plays, the position moves on, up
// to the duration (0 = not known yet). The TV posts a steady playback only
// every 10 s.
func (st *ScreenState) after(d time.Duration) *ScreenState {
	if st == nil || st.Paused || st.ItemID == "" {
		return st
	}
	moved := *st
	moved.PositionTicks += int64(d / (100 * time.Nanosecond))
	if st.DurationTicks > 0 {
		moved.PositionTicks = min(moved.PositionTicks, max(st.DurationTicks, st.PositionTicks))
	}
	return &moved
}

func serveScreens(w http.ResponseWriter, r *http.Request) {
	list := []Screen{}
	screens.Lock()
	for _, s := range screens.m {
		if !s.gone() {
			s.mu.Lock()
			list = append(list, Screen{s.id, s.name, s.state.after(time.Since(s.at))})
			s.mu.Unlock()
		}
	}
	screens.Unlock()
	slices.SortFunc(list, func(a, b Screen) int { return cmp.Or(cmp.Compare(a.Name, b.Name), cmp.Compare(a.ID, b.ID)) })
	tunnel.JSON(w, http.StatusOK, list)
}

func serveScreenCommand(w http.ResponseWriter, r *http.Request) {
	screens.Lock()
	s := screens.m[r.PathValue("id")]
	screens.Unlock()
	if s == nil || s.gone() {
		tunnel.Fail(w, http.StatusNotFound, fmt.Errorf("screen: no screen %s", r.URL.Path))
		return
	}
	var c screenCommand
	if json.Unmarshal(body(r), &c) != nil || !c.valid() {
		tunnel.Fail(w, http.StatusBadRequest, fmt.Errorf("screen: bad command"))
		return
	}
	line, _ := json.Marshal(c.wire())
	for line = append(line, '\n'); ; {
		select {
		case s.cmds <- line:
		default:
			select { // full: drop the oldest
			case <-s.cmds:
			default:
			}
			continue
		}
		break
	}
	if s.gone() { // closed while we queued
		tunnel.Fail(w, http.StatusNotFound, fmt.Errorf("screen: screen %s closed", s.id))
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
