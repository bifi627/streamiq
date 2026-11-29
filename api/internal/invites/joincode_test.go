package invites_test

import (
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"strings"
	"testing"
	"time"

	"streamiq/api/internal/apitest"
	"streamiq/api/internal/invites"
	"streamiq/api/internal/iplimit"
)

func (w world) joinCode(t *testing.T, token string) invites.JoinCode {
	t.Helper()
	a := w.s.Do(t, http.MethodPost, "/api/join-codes", token, "", "")
	status(t, a, http.StatusOK)
	return apitest.JSON[invites.JoinCode](t, a)
}

func (w world) byCode(t *testing.T, what, token, household, code string) apitest.Answer {
	t.Helper()
	return w.s.Do(t, http.MethodPost, "/api/join-codes/"+what, token, household, `{"code":"`+code+`"}`)
}

// typed is code as a person types it off the TV: lower case, with the dash.
func typed(code string) string { return strings.ToLower(code[:4] + "-" + code[4:]) }

func TestAJoinCodeIs8LettersFor10MinutesStoredOnlyAsItsHashAndReplacesTheLast(t *testing.T) {
	w := newWorld(t, iplimit.New(100, ""))
	tv := apitest.Token(t, "tv@home.test")
	tvID := w.s.User(t, tv)
	first := w.joinCode(t, tv)
	c := w.joinCode(t, tv)
	if len(c.Code) != 8 || strings.Trim(c.Code, "ABCDEFGHJKLMNPQRSTUVWXYZ23456789") != "" || c.Code == first.Code {
		t.Fatalf("code %q after %q", c.Code, first.Code)
	}
	if d := time.Until(c.ExpiresAt); d < 9*time.Minute || d > 11*time.Minute {
		t.Fatalf("expires in %v", d)
	}
	h := sha256.Sum256([]byte(c.Code))
	if got := apitest.Scalar[string](t, `SELECT string_agg(code_hash, ',') FROM join_codes WHERE user_id = $1`,
		tvID); got != hex.EncodeToString(h[:]) {
		t.Fatalf("stored %s", got)
	}
}

func TestAnAdminAddsTheCodesAccountAsAMemberOnce(t *testing.T) {
	w := newWorld(t, iplimit.New(100, ""))
	tv := apitest.Token(t, "tv@home.test")
	tvID := w.s.User(t, tv)
	c := w.joinCode(t, tv)
	p := w.byCode(t, "preview", w.alice, w.aliceHH, typed(c.Code))
	status(t, p, http.StatusOK)
	if got := apitest.JSON[invites.CodePreview](t, p); got.Name == nil || *got.Name != "tv@home.test" || got.Member {
		t.Fatalf("preview %s", p.Body)
	}
	status(t, w.byCode(t, "add", w.alice, w.aliceHH, typed(c.Code)), http.StatusNoContent)
	if got := memberships(t, tvID); got != w.aliceHH+":member" {
		t.Fatalf("memberships %q", got)
	}
	status(t, w.byCode(t, "add", w.bob, w.bobHH, c.Code), http.StatusNotFound) // spent
	status(t, w.byCode(t, "preview", w.alice, w.aliceHH, c.Code), http.StatusNotFound)
}

func TestOnlyAnAdminUsesAJoinCode(t *testing.T) {
	w := newWorld(t, iplimit.New(100, ""))
	tv := apitest.Token(t, "tv@home.test")
	tvID := w.s.User(t, tv)
	apitest.Join(t, w.bobID, w.aliceHH, "member")
	c := w.joinCode(t, tv)
	check(t, w.byCode(t, "preview", w.bob, w.aliceHH, c.Code), http.StatusForbidden)
	check(t, w.byCode(t, "add", w.bob, w.aliceHH, c.Code), http.StatusForbidden)
	if got := memberships(t, tvID); got != "" {
		t.Fatalf("memberships %q", got)
	}
	status(t, w.byCode(t, "add", w.alice, w.aliceHH, c.Code), http.StatusNoContent) // not spent
}

func TestAnExpiredOrUnknownJoinCodeIsNotFound(t *testing.T) {
	w := newWorld(t, iplimit.New(100, ""))
	tv := apitest.Token(t, "tv@home.test")
	tvID := w.s.User(t, tv)
	c := w.joinCode(t, tv)
	apitest.Exec(t, `UPDATE join_codes SET expires_at = now() - interval '1 second'`)
	for _, k := range []string{c.Code, "ABCDEFGH", ""} {
		check(t, w.byCode(t, "preview", w.alice, w.aliceHH, k), http.StatusNotFound)
		check(t, w.byCode(t, "add", w.alice, w.aliceHH, k), http.StatusNotFound)
	}
	if got := memberships(t, tvID); got != "" {
		t.Fatalf("memberships %q", got)
	}
}

func TestAJoinCodeOfAMemberIsAConflictAndStaysUnspent(t *testing.T) {
	w := newWorld(t, iplimit.New(100, ""))
	c := w.joinCode(t, w.bob)
	apitest.Join(t, w.bobID, w.aliceHH, "member")
	p := w.byCode(t, "preview", w.alice, w.aliceHH, c.Code)
	status(t, p, http.StatusOK)
	if !apitest.JSON[invites.CodePreview](t, p).Member {
		t.Fatalf("preview %s", p.Body)
	}
	status(t, w.byCode(t, "add", w.alice, w.aliceHH, c.Code), http.StatusConflict)
	if n := apitest.Scalar[int](t, `SELECT count(*) FROM join_codes`); n != 1 {
		t.Fatalf("%d codes left", n)
	}
}

func TestJoinCodesSpendTheClientIPsBudget(t *testing.T) {
	ips := iplimit.New(3, "X-Real-IP")
	w := newWorld(t, ips)
	ip := func(path, token, household string) int {
		return w.s.Do(t, http.MethodPost, path, token, household, `{"code":"x"}`, "X-Real-IP", "203.0.113.1").Status
	}
	got := []int{
		ip("/api/join-codes", w.bob, ""),
		ip("/api/join-codes/preview", w.alice, w.aliceHH),
		ip("/api/join-codes/add", w.alice, w.aliceHH),
		ip("/api/join-codes", w.bob, ""),
	}
	if got[0] != 200 || got[1] != 404 || got[2] != 404 || got[3] != 429 {
		t.Fatal(got)
	}
}
