package screen

import (
	"bufio"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"streamiq/gateway/internal/tunnel"
)

var api = func() *tunnel.Router { rt := tunnel.NewRouter(); Register(rt); return rt }()

type Session = tunnel.Session

const vid = "aad7cecccec3a4dc85db63021e5bfd99"

func call(t *testing.T, method, url, body string, who Session) (int, io.ReadCloser) {
	t.Helper()
	return tunnel.Open(api, who, method, url, body)
}

func list(t *testing.T) []struct {
	ID, Name string
	State    *ScreenState
} {
	t.Helper()
	status, rc := call(t, "GET", ScreensPath, "", Session{ID: "phone"})
	if status != 200 {
		t.Fatalf("list: %d", status)
	}
	var out []struct {
		ID, Name string
		State    *ScreenState
	}
	if err := json.NewDecoder(rc).Decode(&out); err != nil {
		t.Fatal(err)
	}
	return out
}

// next reads one NDJSON command from a screen's stream, or "" on timeout / EOF.
func next(r *bufio.Reader) string {
	got := make(chan string, 1)
	go func() { l, _ := r.ReadString('\n'); got <- strings.TrimSpace(l) }()
	select {
	case l := <-got:
		return l
	case <-time.After(2 * time.Second):
		return ""
	}
}

// A TV opens a screen, a phone sees it, sends commands (last one wins), reads
// its state; the screen is gone the moment its channel closes.
func TestScreenRelay(t *testing.T) {
	closed := make(chan struct{})
	tv := Session{ID: "tv", Name: func() string { return "Living room TV" }, Closed: closed}
	status, body := call(t, "GET", ScreenPath, "", tv)
	if status != 200 {
		t.Fatalf("open screen: %d", status)
	}
	t.Cleanup(func() { body.Close() })
	stream := bufio.NewReader(body)

	l := list(t)
	if len(l) != 1 || l[0].Name != "Living room TV" || l[0].State != nil || l[0].ID == "tv" {
		t.Fatalf("screens = %+v", l)
	}
	sid := l[0].ID

	if s, _ := call(
		t,
		"POST",
		ScreenPath+"/state",
		`{"itemId":"`+vid+`","positionTicks":5,"durationTicks":9,"paused":true,"audio":1,"subtitle":null}`,
		tv,
	); s != 204 {
		t.Fatalf("state: %d", s)
	}
	if st := list(t)[0].State; st == nil || st.ItemID != vid || st.PositionTicks != 5 || !st.Paused || *st.Audio != 1 ||
		st.Subtitle != nil {
		t.Fatalf("state = %+v", st)
	}

	phone := Session{ID: "phone"}
	if s, _ := call(
		t,
		"POST",
		ScreensPath+"/"+sid,
		`{"type":"play","itemId":"`+vid+`","startTicks":0,"extra":1}`,
		phone,
	); s != 204 {
		t.Fatalf("play: %d", s)
	}
	if got := next(stream); got != `{"type":"play","itemId":"`+vid+`","startTicks":0}` {
		t.Fatalf("play line = %q", got)
	}
	// Two phones, nothing read in between: both arrive in order, so the last one wins.
	call(t, "POST", ScreensPath+"/"+sid, `{"type":"pause"}`, phone)
	call(t, "POST", ScreensPath+"/"+sid, `{"type":"seek","ticks":42}`, Session{ID: "phone2"})
	if a, b := next(stream), next(stream); a != `{"type":"pause"}` || b != `{"type":"seek","ticks":42}` {
		t.Fatalf("commands = %q, %q", a, b)
	}

	close(closed) // the TV's channel closes: gone at once, before handleReq gets to Close
	if l := list(t); len(l) != 0 {
		t.Fatalf("screen outlived its channel: %+v", l)
	}
	if s, _ := call(t, "POST", ScreensPath+"/"+sid, `{"type":"stop"}`, phone); s != 404 {
		t.Fatalf("command to closed screen: %d", s)
	}
	reopened := make(chan struct{})
	defer close(reopened) // its channel closes: the screen is gone for the next test
	tv.Closed = reopened  // same session reopens on a new channel: no 409
	if s, rc := call(t, "GET", ScreenPath, "", tv); s != 200 {
		t.Fatalf("reopen: %d", s)
	} else {
		defer rc.Close()
	}
	if _, err := body.Read(make([]byte, 1)); err != io.EOF {
		t.Fatalf("stream after close: %v", err)
	}
	body.Close() // handleReq's defer
	if l := list(t); len(l) != 1 || l[0].ID == sid {
		t.Fatalf("screens after reopen = %+v", l)
	}
}

func TestScreenRefusals(t *testing.T) {
	closed := make(chan struct{})
	defer close(closed)
	tv := Session{ID: "tv", Name: func() string { return "TV" }, Closed: closed}
	status, body := call(t, "GET", ScreenPath, "", tv)
	if status != 200 {
		t.Fatalf("open screen: %d", status)
	}
	defer body.Close()
	sid := list(t)[0].ID
	laptop := Session{ID: "laptop", Closed: make(chan struct{})} // watching, never opened a screen

	for _, c := range []struct {
		method, url, body string
		who               Session
		want              int
	}{
		// Opt-in: a session that never opened a screen can't be reached.
		{"POST", ScreensPath + "/laptop", `{"type":"pause"}`, tv, 404},
		{"POST", ScreensPath + "/" + sid + "x", `{"type":"pause"}`, laptop, 404},
		{"POST", ScreenPath + "/state", `{"paused":true}`, laptop, 404},
		{"GET", ScreenPath, "", Session{}, 404},
		{"GET", ScreenPath, "", tv, 409},
		{"GET", ScreensPath + "/" + sid, "", laptop, 405}, // wrong method (#436)
		{"POST", ScreensPath, `{"type":"pause"}`, laptop, 405},
		{"POST", ScreensPath + "/" + sid, `{"type":"jump"}`, laptop, 400},
		{"POST", ScreensPath + "/" + sid, `not json`, laptop, 400},
		{"POST", ScreensPath + "/" + sid, `{"type":"play","itemId":"../x"}`, laptop, 400},
		{"POST", ScreensPath + "/" + sid, `{"type":"seek"}`, laptop, 400},
		{"POST", ScreensPath + "/" + sid, `{"type":"seek","ticks":-1}`, laptop, 400},
		{"POST", ScreensPath + "/" + sid, `{"type":"tracks"}`, laptop, 400},
		{"POST", ScreensPath + "/" + sid, `{"type":"tracks","audio":-1}`, laptop, 400},
		{"POST", ScreensPath + "/" + sid, `{"type":"tracks","subtitle":-2}`, laptop, 400},
		{"POST", ScreensPath + "/" + sid, `{"type":"seek","ticks":1.5}`, laptop, 400},
		{"POST", ScreensPath + "/" + sid, `{"type":"pause","ticks":1}`, laptop, 400},
		{"POST", ScreenPath + "/state", `{"positionTicks":-1}`, tv, 400},
		{"POST", ScreenPath + "/state", `{"subtitle":-2}`, tv, 400},
		{"POST", ScreensPath + "/" + sid, `{"type":"pause","x":"` + strings.Repeat("x", tunnel.MaxBody) + `"}`, laptop, http.StatusRequestEntityTooLarge},
	} {
		if s, _ := call(t, c.method, c.url, c.body, c.who); s != c.want {
			t.Errorf("%s %s %.40s: %d, want %d", c.method, c.url, c.body, s, c.want)
		}
	}
	if s, _ := call(t, "POST", ScreensPath+"/"+sid, `{"type":"tracks","subtitle":-1}`, laptop); s != 204 {
		t.Errorf("tracks: %d", s)
	}
	for range maxQueued { // the TV isn't reading: the queue fills and drops the oldest
		call(t, "POST", ScreensPath+"/"+sid, `{"type":"pause"}`, laptop)
	}
	if s, _ := call(t, "POST", ScreensPath+"/"+sid, `{"type":"stop"}`, laptop); s != 204 {
		t.Errorf("full queue: %d", s)
	}
	stream := bufio.NewReader(body)
	var last string
	for range maxQueued {
		last = next(stream)
	}
	if last != `{"type":"stop"}` {
		t.Errorf("newest command after a full queue = %q", last)
	}
}

// Household-wide remote (#245): user B's phone lists and controls the screen of
// a TV signed in as user A. The TV keeps playing as A (its own session's viewer).
func TestScreenAcrossUsers(t *testing.T) {
	closed := make(chan struct{})
	defer close(closed)
	tv := Session{ID: "tv", User: "user-a", Name: func() string { return "Shared TV" }, Closed: closed}
	status, body := call(t, "GET", ScreenPath, "", tv)
	if status != 200 {
		t.Fatalf("open screen: %d", status)
	}
	defer body.Close()

	phone := Session{ID: "phone", User: "user-b"}
	status, rc := call(t, "GET", ScreensPath, "", phone)
	if status != 200 {
		t.Fatalf("list: %d", status)
	}
	var l []struct{ ID, Name string }
	if err := json.NewDecoder(rc).Decode(&l); err != nil || len(l) != 1 || l[0].Name != "Shared TV" {
		t.Fatalf("B's list = %+v, %v", l, err)
	}
	if s, _ := call(t, "POST", ScreensPath+"/"+l[0].ID, `{"type":"pause"}`, phone); s != 204 {
		t.Fatalf("B's command: %d", s)
	}
	if got := next(bufio.NewReader(body)); got != `{"type":"pause"}` {
		t.Fatalf("A's screen got %q", got)
	}
}

// Each command carries exactly its own fields (#520): each boundary (ticks ≥ 0,
// audio ≥ 0, subtitle ≥ -1) and each field that belongs to another kind.
func TestScreenCommandValid(t *testing.T) {
	const item = "aad7cecccec3a4dc85db63021e5bfd99"
	for body, want := range map[string]bool{
		`{"type":"pause"}`:                                        true,
		`{"type":"resume","itemId":"` + item + `"}`:               false,
		`{"type":"stop","startTicks":0}`:                          false,
		`{"type":"pause","audio":0}`:                              false,
		`{"type":"pause","subtitle":0}`:                           false,
		`{"type":"play","itemId":"` + item + `"}`:                 true,
		`{"type":"play","itemId":"` + item + `","startTicks":0}`:  true,
		`{"type":"play","itemId":"` + item + `","startTicks":-1}`: false,
		`{"type":"play","itemId":"` + item + `","ticks":0}`:       false,
		`{"type":"play","itemId":"` + item + `","audio":0}`:       false,
		`{"type":"play","itemId":"` + item + `","subtitle":0}`:    false,
		`{"type":"seek","ticks":0}`:                               true,
		`{"type":"seek","ticks":0,"itemId":"` + item + `"}`:       false,
		`{"type":"seek","ticks":0,"startTicks":0}`:                false,
		`{"type":"seek","ticks":0,"audio":0}`:                     false,
		`{"type":"seek","ticks":0,"subtitle":0}`:                  false,
		`{"type":"tracks","audio":0}`:                             true,
		`{"type":"tracks","subtitle":-1}`:                         true,
		`{"type":"tracks","audio":0,"subtitle":-1}`:               true,
		`{"type":"tracks","audio":-1,"subtitle":0}`:               false,
		`{"type":"tracks","audio":0,"subtitle":-2}`:               false,
		`{"type":"tracks","audio":0,"itemId":"` + item + `"}`:     false,
		`{"type":"tracks","audio":0,"startTicks":0}`:              false,
		`{"type":"tracks","audio":0,"ticks":0}`:                   false,
		`{"type":"cancelNext"}`:                                   true,
		`{"type":"cancelNext","itemId":"` + item + `"}`:           false,
		`{"type":"cancelNext","ticks":0}`:                         false,
	} {
		var c screenCommand
		if err := json.Unmarshal([]byte(body), &c); err != nil {
			t.Fatal(err)
		}
		if c.valid() != want {
			t.Errorf("%s: valid = %v, want %v", body, !want, want)
		}
		// What reaches the TV is the command as sent, in its own type (types.go).
		if b, _ := json.Marshal(c.wire()); want && string(b) != body {
			t.Errorf("%s: re-encoded as %s", body, b)
		}
	}
}

// A screen's state at each boundary (#520): ticks ≥ 0, audio ≥ 0, subtitle ≥ -1,
// an item id that is empty or well formed. A screen needs a session with a
// close signal and a pairing name.
func TestScreenStateBounds(t *testing.T) {
	closed := make(chan struct{})
	defer close(closed)
	tv := Session{ID: "tv-bounds", Name: func() string { return "TV" }, Closed: closed}
	for _, who := range []Session{{ID: "tv-bounds", Name: tv.Name}, {ID: "tv-bounds", Closed: closed}} {
		if s, _ := call(t, "GET", ScreenPath, "", who); s != 404 {
			t.Errorf("screen without Closed or Name: %d, want 404", s)
		}
	}
	status, body := call(t, "GET", ScreenPath, "", tv)
	if status != 200 {
		t.Fatalf("open screen: %d", status)
	}
	defer body.Close()
	for state, want := range map[string]int{
		`{"positionTicks":0,"durationTicks":0,"audio":0,"subtitle":-1}`: 204,
		`{"itemId":"aad7cecccec3a4dc85db63021e5bfd99"}`:                 204,
		`{"itemId":""}`:        204,
		`{"itemId":"../x"}`:    400,
		`{"positionTicks":-1}`: 400,
		`{"durationTicks":-1}`: 400,
		`{"audio":-1}`:         400,
		`{"subtitle":-2}`:      400,
		`{"next":{"itemId":"aad7cecccec3a4dc85db63021e5bfd99","secondsLeft":0}}`:  204,
		`{"next":{"itemId":"aad7cecccec3a4dc85db63021e5bfd99","secondsLeft":-1}}`: 400,
		`{"next":{"itemId":"../x","secondsLeft":5}}`:                              400,
		`{"next":{"secondsLeft":5}}`:                                              400,
	} {
		if s, _ := call(t, "POST", ScreenPath+"/state", state, tv); s != want {
			t.Errorf("state %s: %d, want %d", state, s, want)
		}
	}
}

// A playing state's position moves on by the time since its post, up to the
// duration; a paused or idle one, and everything else in it, stays as posted.
func TestScreenStateAfter(t *testing.T) {
	const s = int64(10_000_000) // ticks per second
	for name, c := range map[string]struct {
		st   ScreenState
		want int64
	}{
		"playing":          {ScreenState{ItemID: vid, PositionTicks: 5 * s, DurationTicks: 60 * s}, 8 * s},
		"at the end":       {ScreenState{ItemID: vid, PositionTicks: 58 * s, DurationTicks: 60 * s}, 60 * s},
		"past the end":     {ScreenState{ItemID: vid, PositionTicks: 61 * s, DurationTicks: 60 * s}, 61 * s},
		"unknown duration": {ScreenState{ItemID: vid, PositionTicks: 5 * s}, 8 * s},
		"paused":           {ScreenState{ItemID: vid, PositionTicks: 5 * s, DurationTicks: 60 * s, Paused: true}, 5 * s},
		"nothing playing":  {ScreenState{}, 0},
	} {
		posted := c.st
		got := c.st.after(3 * time.Second)
		if got.PositionTicks != c.want {
			t.Errorf("%s: %d, want %d", name, got.PositionTicks, c.want)
		}
		if c.st != posted {
			t.Errorf("%s: the stored state changed", name)
		}
		if got.PositionTicks = posted.PositionTicks; *got != posted {
			t.Errorf("%s: more than the position changed: %+v", name, got)
		}
	}
	if (*ScreenState)(nil).after(time.Second) != nil {
		t.Error("no state yet: want none")
	}
}

// The same over the endpoints: a phone's polls see a playing TV move between posts.
func TestScreensMovesPosition(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		closed := make(chan struct{})
		defer close(closed)
		tv := Session{ID: "tv-moves", Name: func() string { return "TV" }, Closed: closed}
		_, body := call(t, "GET", ScreenPath, "", tv)
		defer body.Close()
		post := `{"itemId":"` + vid + `","positionTicks":5,"durationTicks":600000000}`
		if s, _ := call(t, "POST", ScreenPath+"/state", post, tv); s != 204 {
			t.Fatalf("state: %d", s)
		}
		for _, want := range []int64{10_000_005, 20_000_005} {
			<-time.After(time.Second)
			if got := list(t)[0].State.PositionTicks; got != want {
				t.Errorf("position %d, want %d", got, want)
			}
		}
	})
}
