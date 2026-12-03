package wishes

import (
	"encoding/json"
	"fmt"
	"net/http"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"streamiq/gateway/internal/atomicfile"
	"streamiq/gateway/internal/tunnel"
)

var (
	admin  = tunnel.Session{User: "u1", Role: tunnel.Admin}
	member = tunnel.Session{User: "u2", Role: tunnel.Member}
	other  = tunnel.Session{User: "u3", Role: tunnel.Member}
)

func load(t *testing.T, dir string) *tunnel.Router {
	t.Helper()
	s, err := Load(dir)
	if err != nil {
		t.Fatal(err)
	}
	rt := tunnel.NewRouter()
	s.Register(rt)
	return rt
}

func do(t *testing.T, rt *tunnel.Router, who tunnel.Session, method, url, body string) (int, string) {
	t.Helper()
	status, _, reply, _ := tunnel.Do(rt, who, method, url, body)
	return status, reply
}

func add(t *testing.T, rt *tunnel.Router, who tunnel.Session, text string) Wish {
	t.Helper()
	status, reply := do(t, rt, who, "POST", WishesPath, `{"text":`+quote(text)+`}`)
	var w Wish
	if status != http.StatusCreated || json.Unmarshal([]byte(reply), &w) != nil {
		t.Fatalf("POST %q: %d %s", text, status, reply)
	}
	return w
}

func list(t *testing.T, rt *tunnel.Router, who tunnel.Session) []Wish {
	t.Helper()
	status, reply := do(t, rt, who, "GET", WishesPath, "")
	var out []Wish
	if status != http.StatusOK || json.Unmarshal([]byte(reply), &out) != nil {
		t.Fatalf("GET: %d %s", status, reply)
	}
	return out
}

func quote(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}

func TestWishesAreListedNewestFirstToEveryMemberAndSurviveARestart(t *testing.T) {
	dir := t.TempDir()
	rt := load(t, dir)
	first := add(t, rt, member, "  Alien  ")
	if first.Text != "Alien" || first.UserID != "u2" || first.State != Open || first.ClosedAt != nil ||
		len(first.ID) != 16 {
		t.Fatalf("created: %+v", first)
	}
	add(t, rt, other, "Season 3 of Severance")
	for _, rt := range []*tunnel.Router{rt, load(t, dir)} { // the second: after a restart
		got := list(t, rt, admin)
		if len(got) != 2 || got[0].Text != "Season 3 of Severance" || got[1] != first {
			t.Fatalf("listed: %+v", got)
		}
	}
	if got := list(t, load(t, t.TempDir()), member); got == nil || len(got) != 0 {
		t.Fatalf("an empty gateway lists %v, want []", got)
	}
}

func TestAddRefusesBadTextAFullGatewayAndNoUser(t *testing.T) {
	rt := load(t, t.TempDir())
	for _, body := range []string{`{"text":"   "}`, `{"text":` + quote(strings.Repeat("é", MaxText+1)) + `}`, `nope`, `{}`} {
		if s, _ := do(t, rt, member, "POST", WishesPath, body); s != http.StatusBadRequest {
			t.Errorf("POST %.30s: %d, want 400", body, s)
		}
	}
	add(t, rt, member, strings.Repeat("é", MaxText)) // the limit counts characters
	if s, _ := do(t, rt, tunnel.Session{}, "POST", WishesPath, `{"text":"x"}`); s != http.StatusForbidden {
		t.Errorf("no user: %d, want 403", s)
	}
	full := make([]Wish, MaxWishes)
	for i := range full {
		full[i] = Wish{ID: fmt.Sprintf("%016x", i), Text: "x", UserID: "u2", State: Open}
	}
	dir := t.TempDir()
	if err := atomicfile.Save(filepath.Join(dir, File), full, 0o600); err != nil {
		t.Fatal(err)
	}
	rt = load(t, dir)
	if s, _ := do(t, rt, member, "POST", WishesPath, `{"text":"one more"}`); s != http.StatusConflict {
		t.Errorf("wish %d: %d, want 409", MaxWishes+1, s)
	}
}

func TestOnlyAnAdminSetsTheState(t *testing.T) {
	rt := load(t, t.TempDir())
	w := add(t, rt, member, "Alien")
	url := WishesPath + "/" + w.ID
	if s, _ := do(t, rt, member, "PUT", url, `{"state":"done"}`); s != http.StatusForbidden {
		t.Fatalf("member PUT: %d, want 403", s)
	}
	for _, body := range []string{`{"state":"maybe"}`, `{"state":"done","note":` + quote(strings.Repeat("x", MaxNote+1)) + `}`} {
		if s, _ := do(t, rt, admin, "PUT", url, body); s != http.StatusBadRequest {
			t.Errorf("PUT %.30s: %d, want 400", body, s)
		}
	}
	if s, _ := do(t, rt, admin, "PUT", WishesPath+"/ffffffffffffffff", `{"state":"done"}`); s != http.StatusNotFound {
		t.Errorf("unknown id: %d, want 404", s)
	}
	if s, _ := do(t, rt, admin, "PUT", url, `{"state":"declined","note":" not on disc "}`); s != http.StatusNoContent {
		t.Fatalf("PUT: %d", s)
	}
	closed := list(t, rt, member)[0]
	if closed.State != Declined || closed.Note != "not on disc" || closed.ClosedAt == nil {
		t.Fatalf("declined: %+v", closed)
	}
	do(t, rt, admin, "PUT", url, `{"state":"done","note":"found it"}`)
	if got := list(t, rt, member)[0]; got.State != Done || !got.ClosedAt.Equal(*closed.ClosedAt) {
		t.Errorf("done after declined keeps the closing time: %+v", got)
	}
	do(t, rt, admin, "PUT", url, `{"state":"open","note":"x"}`)
	if got := list(t, rt, member)[0]; got.State != Open || got.ClosedAt != nil || got.Note != "" {
		t.Errorf("reopened: %+v", got)
	}
}

func TestTheRequesterWithdrawsTheirOpenWishAnAdminAny(t *testing.T) {
	rt := load(t, t.TempDir())
	mine, closed, theirs := add(t, rt, member, "a"), add(t, rt, member, "b"), add(t, rt, other, "c")
	do(t, rt, admin, "PUT", WishesPath+"/"+closed.ID, `{"state":"done"}`)
	for _, c := range []struct {
		who  tunnel.Session
		id   string
		want int
	}{
		{member, theirs.ID, http.StatusForbidden},
		{member, closed.ID, http.StatusForbidden},
		{member, "ffffffffffffffff", http.StatusNotFound},
		{member, mine.ID, http.StatusNoContent},
		{admin, closed.ID, http.StatusNoContent},
		{admin, theirs.ID, http.StatusNoContent},
		{admin, theirs.ID, http.StatusNotFound},
	} {
		if s, _ := do(t, rt, c.who, "DELETE", WishesPath+"/"+c.id, ""); s != c.want {
			t.Errorf("%s DELETE %s: %d, want %d", c.who.User, c.id, s, c.want)
		}
	}
	if got := list(t, rt, admin); len(got) != 0 {
		t.Errorf("left: %+v", got)
	}
}

func TestSweepRemovesWishesClosedForKeep(t *testing.T) {
	dir := t.TempDir()
	rt := load(t, dir)
	open, done := add(t, rt, member, "open"), add(t, rt, member, "done")
	do(t, rt, admin, "PUT", WishesPath+"/"+done.ID, `{"state":"done"}`)
	closedAt := *list(t, rt, admin)[0].ClosedAt
	s, _ := Load(dir)
	if err := s.Sweep(closedAt.Add(Keep - time.Second)); err != nil || len(s.w) != 2 {
		t.Fatalf("before Keep: %v %+v", err, s.w)
	}
	if err := s.Sweep(closedAt.Add(Keep)); err != nil || len(s.w) != 1 || s.w[0].ID != open.ID {
		t.Fatalf("at Keep: %v %+v", err, s.w)
	}
	if got := list(t, load(t, dir), admin); len(got) != 1 { // saved
		t.Errorf("after a restart: %+v", got)
	}
}

// A deleted account's wishes go, on disk too; the others' stay.
func TestEraseDropsTheUsersWishes(t *testing.T) {
	dir := t.TempDir()
	s, err := Load(dir)
	if err != nil {
		t.Fatal(err)
	}
	rt := tunnel.NewRouter()
	s.Register(rt)
	add(t, rt, member, "Alien")
	add(t, rt, other, "Heat")
	add(t, rt, member, "Ran")
	if err := s.Erase(member.User); err != nil {
		t.Fatal(err)
	}
	if got := list(t, load(t, dir), admin); len(got) != 1 || got[0].UserID != other.User {
		t.Fatalf("%+v", got)
	}
}
