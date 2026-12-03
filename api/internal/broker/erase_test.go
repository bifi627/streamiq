package broker_test

import (
	"testing"

	"streamiq/api/internal/apitest"
)

// A deleted account's erasure (me's delete_account writes it) goes to its gateway with
// every heartbeat, connect included, until the gateway answers erased; another
// household's gateway hears nothing of it.
func TestAGatewayGetsItsErasuresUntilItAcknowledgesThem(t *testing.T) {
	s := newBroker(t)
	nas := s.enrolled("alice@home.test", "nas")
	gone := apitest.Scalar[string](t, `SELECT uuidv7()::text`)
	apitest.Exec(t, `INSERT INTO erasures (tenant_id, gateway_id, user_id) VALUES ($1, $2, $3)`,
		nas.tenant, nas.id, gone)
	other := s.online("bob@home.test", "flat")

	nas.conn = s.dialGateway("Bearer " + nas.credential) // offline until now
	s.heartbeat(nas, map[string]any{})
	if m := recv(t, nas.conn); m["type"] != "erase" || m["user"] != gone {
		t.Fatalf("on connect: %v", m)
	}
	s.heartbeat(nas, map[string]any{})
	if m := recv(t, nas.conn); m["type"] != "erase" || m["user"] != gone {
		t.Fatalf("not acknowledged, next heartbeat: %v", m)
	}
	sendJSON(t, nas.conn, map[string]any{"type": "erased", "user": gone})
	waitFor(t, func() bool { return apitest.Scalar[int](t, `SELECT count(*) FROM erasures`) == 0 })
	s.heartbeat(nas, map[string]any{})
	nothing(t, nas.conn)
	nothing(t, other.conn)
}

// An erased for another household's gateway (or no uuid) deletes nothing.
func TestAGatewayCannotAcknowledgeAnotherGatewaysErasure(t *testing.T) {
	s := newBroker(t)
	nas := s.enrolled("alice@home.test", "nas")
	gone := apitest.Scalar[string](t, `SELECT uuidv7()::text`)
	apitest.Exec(t, `INSERT INTO erasures (tenant_id, gateway_id, user_id) VALUES ($1, $2, $3)`,
		nas.tenant, nas.id, gone)
	other := s.online("bob@home.test", "flat")
	sendJSON(t, other.conn, map[string]any{"type": "erased", "user": gone})
	sendJSON(t, other.conn, map[string]any{"type": "erased", "user": "not a uuid"})
	s.heartbeat(other, map[string]any{}) // the reads before it are handled by then
	if n := apitest.Scalar[int](t, `SELECT count(*) FROM erasures`); n != 1 {
		t.Fatalf("%d erasures left, want 1", n)
	}
}
