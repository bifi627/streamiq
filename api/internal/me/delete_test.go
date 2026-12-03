package me_test

import (
	"crypto/rand"
	"net/http"
	"slices"
	"testing"

	fbauth "firebase.google.com/go/v4/auth"

	"streamiq/api/internal/apitest"
	"streamiq/api/internal/auth"
	"streamiq/api/internal/me"
)

// account is alice, the only member of her home (a gateway, an invite, an enrollment
// token, relay usage), also a member of dave's cabin where she left a pending invite;
// bob's flat has nothing to do with her.
type account struct {
	s                          *apitest.Client
	fb                         *fbauth.Client
	closed                     *[]string
	alice, dave, bob           string
	aliceUser, daveUser        string
	home, cabin, flat, homeNAS string
}

func newAccount(t *testing.T) account {
	t.Helper()
	apitest.Reset(t)
	closed := []string{}
	h := account{closed: &closed}
	h.s = apitest.Server(t, func(mux *http.ServeMux, a *auth.Auth) {
		me.Routes(mux, a, apitest.DB, func(g string) { closed = append(closed, g) })
	})
	fb, err := auth.NewVerifier(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	h.fb = fb
	h.alice, h.dave, h.bob = token(t, "alice"), token(t, "dave"), token(t, "bob")
	h.aliceUser, h.daveUser = h.s.User(t, h.alice), h.s.User(t, h.dave)
	h.home = apitest.Household(t, h.aliceUser, "admin")
	h.cabin = apitest.Household(t, h.daveUser, "admin")
	h.flat = apitest.Household(t, h.s.User(t, h.bob), "admin")
	apitest.Join(t, h.aliceUser, h.cabin, "member")
	for _, tenant := range []string{h.flat, h.cabin, h.home} {
		h.homeNAS = apitest.Scalar[string](t, `INSERT INTO gateways (id, tenant_id, name, credential_hash)
			VALUES (uuidv7(), $1, 'nas', uuidv7()::text) RETURNING id::text`, tenant)
		apitest.Exec(t, `INSERT INTO enrollment_tokens (id, tenant_id, token_hash, expires_at)
			VALUES (uuidv7(), $1, uuidv7()::text, now() + interval '1 day')`, tenant)
		apitest.Exec(t, `INSERT INTO relay_usage (tenant_id, gateway_id, month, bytes)
			VALUES ($1, uuidv7(), date_trunc('month', now()), 1)`, tenant)
	}
	for _, tenant := range []string{h.home, h.cabin} {
		apitest.Exec(t, `INSERT INTO invites (id, tenant_id, token_hash, expires_at, created_by)
			VALUES (uuidv7(), $1, uuidv7()::text, now() + interval '1 day', $2)`, tenant, h.aliceUser)
	}
	return h
}

// token is a fresh emulator account's ID token: deleted accounts must not meet another test's.
func token(t *testing.T, name string) string {
	return apitest.Token(t, name+"-"+rand.Text()+"@home.test")
}

func (h account) remove(t *testing.T, token string) apitest.Answer {
	return h.s.Do(t, http.MethodDelete, "/api/me", token, "", "")
}

// uid is token's Firebase UID; the emulator verifies only a token whose account exists.
func (h account) uid(t *testing.T, token string) string {
	t.Helper()
	id, err := h.fb.VerifyIDToken(t.Context(), token)
	if err != nil {
		t.Fatal(err)
	}
	return id.UID
}

func (h account) firebaseHas(t *testing.T, uid string) bool {
	t.Helper()
	_, err := h.fb.GetUser(t.Context(), uid)
	if err != nil && !fbauth.IsUserNotFound(err) {
		t.Fatal(err)
	}
	return err == nil
}

// rows counts household's rows in every tenant-owned table.
func rows(t *testing.T, household string) int {
	return apitest.Scalar[int](t, `SELECT (SELECT count(*) FROM tenants WHERE id = $1)
		+ (SELECT count(*) FROM memberships WHERE tenant_id = $1) + (SELECT count(*) FROM gateways WHERE tenant_id = $1)
		+ (SELECT count(*) FROM invites WHERE tenant_id = $1) + (SELECT count(*) FROM relay_usage WHERE tenant_id = $1)
		+ (SELECT count(*) FROM enrollment_tokens WHERE tenant_id = $1)`,
		household)
}

func TestDeletingAnAccountTakesItsLastHouseholdsAndLeavesTheRest(t *testing.T) {
	h := newAccount(t)
	cabin, flat, uid := rows(t, h.cabin), rows(t, h.flat), h.uid(t, h.alice)
	if a := h.remove(t, h.alice); a.Status != http.StatusNoContent {
		t.Fatalf("%d %s", a.Status, a.Body)
	}
	if n := rows(t, h.home); n != 0 {
		t.Fatalf("her home has %d rows left", n)
	}
	if !slices.Equal(*h.closed, []string{h.homeNAS}) {
		t.Fatalf("closed %v, want her home's gateway %s", *h.closed, h.homeNAS)
	}
	// The cabin loses her membership and her pending invite; bob's flat loses nothing.
	if n, m := rows(t, h.cabin), rows(t, h.flat); n != cabin-2 || m != flat {
		t.Fatalf("cabin %d rows (was %d), flat %d (was %d)", n, cabin, m, flat)
	}
	// The cabin's gateway is to erase her data; her home's went with it, bob's has none of hers.
	erasing := apitest.Scalar[[]string](t, `SELECT coalesce(array_agg(g.tenant_id::text), '{}')
		FROM erasures e JOIN gateways g ON g.id = e.gateway_id WHERE e.user_id = $1`, h.aliceUser)
	if !slices.Equal(erasing, []string{h.cabin}) {
		t.Fatalf("erasures in households %v, want the cabin %s", erasing, h.cabin)
	}
	if n := apitest.Scalar[int](t, `SELECT count(*) FROM users WHERE id = $1`, h.aliceUser); n != 0 {
		t.Fatal("her users row is still there")
	}
	if h.firebaseHas(t, uid) {
		t.Fatal("her Firebase account is still there")
	}
	// Her ID token signs nobody in and adds no user (auth's tests: also where it is still valid).
	users := apitest.Scalar[int](t, `SELECT count(*) FROM users`)
	if a := h.s.Do(t, http.MethodGet, "/api/me", h.alice, "", ""); a.Status != http.StatusUnauthorized {
		t.Fatalf("her old token: %d, want 401", a.Status)
	}
	if n := apitest.Scalar[int](t, `SELECT count(*) FROM users`); n != users {
		t.Fatalf("her old token added a user: %d users, was %d", n, users)
	}
}

func TestTheOnlyAdminOfAHouseholdWithMembersCantDelete(t *testing.T) {
	h := newAccount(t)
	cabin, home := rows(t, h.cabin), rows(t, h.home)
	if a := h.remove(t, h.dave); a.Status != http.StatusConflict {
		t.Fatalf("%d %s, want 409", a.Status, a.Body)
	}
	if n, m := rows(t, h.cabin), rows(t, h.home); n != cabin || m != home || len(*h.closed) != 0 {
		t.Fatalf("cabin %d rows (was %d), home %d (was %d), closed %v", n, cabin, m, home, *h.closed)
	}
	if !h.firebaseHas(t, h.uid(t, h.dave)) {
		t.Fatal("his Firebase account went")
	}
	// With alice an admin too, he can go and the cabin stays hers.
	apitest.Exec(t, `UPDATE memberships SET role = 'admin' WHERE user_id = $1`, h.aliceUser)
	if a := h.remove(t, h.dave); a.Status != http.StatusNoContent {
		t.Fatalf("with a second admin: %d", a.Status)
	}
	if n := rows(t, h.cabin); n != cabin-1 {
		t.Fatalf("cabin %d rows, want %d", n, cabin-1)
	}
}

// A commit that failed after the Firebase account went leaves the users row: the retry
// with the same ID token (valid in production, not in the emulator) deletes it again.
func TestDeletingAFirebaseAccountThatIsGoneSucceeds(t *testing.T) {
	h := newAccount(t)
	uid := h.uid(t, h.alice)
	if err := h.fb.DeleteUser(t.Context(), uid); err != nil {
		t.Fatal(err)
	}
	if err := h.s.Auth.DeleteFirebaseUser(t.Context(), uid); err != nil {
		t.Fatal(err)
	}
}
