package broker

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strings"

	"github.com/coder/websocket"
	"github.com/jackc/pgx/v5"
	"golang.org/x/time/rate"

	"streamiq/api/internal/auth"
	"streamiq/protocol"
)

// gateway is a gateway's control socket, authenticated by its credential (Bearer):
// heartbeats and its half of the brokered sessions. What an older gateway still sends
// (`tunnel` reports, health, its telemetry level) is ignored.
func (b *Broker) gateway(w http.ResponseWriter, r *http.Request) {
	scheme, credential, _ := strings.Cut(r.Header.Get("Authorization"), " ")
	credential = strings.TrimSpace(credential)
	var me link
	err := pgx.ErrNoRows
	if strings.EqualFold(scheme, "Bearer") && credential != "" {
		// The credential establishes the tenant: a SECURITY DEFINER lookup.
		err = b.DB.NoTenant().QueryRow(r.Context(), `SELECT id, tenant_id FROM gateway_by_credential($1)`,
			auth.HashSecret(credential)).Scan(&me.gateID, &me.tenant)
	}
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		w.WriteHeader(http.StatusUnauthorized)
		return
	case err != nil:
		http.Error(w, "", http.StatusInternalServerError)
		return
	}
	if me.conn, err = accept(w, r); err != nil {
		return // accept answered the request
	}
	defer func() { _ = me.conn.CloseNow() }()
	b.serveGateway(r.Context(), &me, auth.HashSecret(credential))
	for _, c := range b.unlink(&me) {
		go kill(c, protocol.CloseGatewayGone) // a dead peer's close can take ~10 s each
	}
}

// unlink drops me from the broker and returns its sessions' browser sockets to close:
// they are dead (a restart takes the pcs with it), so the browsers hear it now instead of
// from ICE in ~30 s. None while the broker stops: each browser handler closes its own.
func (b *Broker) unlink(me *link) []*websocket.Conn {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.gateways[me.gateID] == me {
		delete(b.gateways, me.gateID)
	}
	if b.stopping.Err() != nil {
		return nil
	}
	var dead []*websocket.Conn
	for _, s := range b.sessions {
		if s.via == me && !s.revoked {
			dead = append(dead, s.conn)
		}
	}
	return dead
}

// serveGateway reads the socket's messages until it closes. The gateway is registered
// with the broker only after a heartbeat of a supported protocol.
func (b *Broker) serveGateway(ctx context.Context, me *link, hash string) {
	accepted := false
	lim := rate.NewLimiter(50, 200) // a gateway carries every session of its own
	for m := read(ctx, me.conn, 64<<10, lim, false); m != nil; m = read(ctx, me.conn, 64<<10, lim, false) {
		switch t := str(m, "type"); {
		case t == "heartbeat":
			if !accepted {
				// The protocol before anything else, so whatever else an old gateway sends
				// can't keep it from being listed as "update required".
				if p := protocolOf(m); p < protocol.MinGatewayProtocol {
					b.tenant(ctx, me.tenant, `UPDATE gateways SET protocol = $2 WHERE id = $1`, me.gateID, p)
					kill(me.conn, "upgrade required")
					return
				}
				accepted = true
				b.mu.Lock()
				b.gateways[me.gateID] = me // a reconnect replaces the stale link
				b.mu.Unlock()
			}
			if !b.beat(ctx, me, hash, m) {
				kill(me.conn, "revoked")
				return
			}
		case (t == "answer" || t == "ice" || t == "error") && accepted:
			b.relayToBrowser(me, t, m)
		case t == "erased" && accepted && id(m, "user") != "":
			b.tenant(ctx, me.tenant, `DELETE FROM erasures WHERE gateway_id = $1 AND user_id = $2`,
				me.gateID, id(m, "user"))
		}
	}
}

// relayToBrowser forwards only into sessions opened for this gateway: a gateway can't
// inject signaling into another gateway's (or household's) session. Only the fields the
// protocol defines.
// An error is the gateway refusing the offer: only GatewayBusy, so a gateway can't put its
// own text into the browser's error path.
func (b *Broker) relayToBrowser(me *link, t string, m Fields) {
	sid := id(m, "session")
	b.mu.Lock()
	s := b.sessions[sid]
	b.mu.Unlock()
	if s == nil || s.via.gateID != me.gateID {
		return
	}
	switch t {
	case "answer":
		send(s.conn, protocol.Answer[json.RawMessage]{Type: t, SDP: ptr[json.RawMessage](m, "sdp")})
	case "ice":
		send(s.conn, protocol.Ice[json.RawMessage]{Type: t, Candidate: ptr[json.RawMessage](m, "candidate")})
	case "error":
		if str(m, "error") == protocol.GatewayBusy {
			send(s.conn, protocol.ErrorMsg{Type: t, Error: protocol.GatewayBusy})
		}
	}
}

// beat stores a heartbeat and sends the gateway its pending erasures; false = the
// credential was revoked. Matching the hash, not just the id: a socket that authenticated
// just before a revoke is closed at its next heartbeat.
func (b *Broker) beat(ctx context.Context, me *link, hash string, m Fields) bool {
	h := parseHeartbeat(m)
	live := true
	var erase []string
	err := b.DB.InTenant(ctx, me.tenant, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `UPDATE gateways SET last_seen_at = now(), lan_url = $3, version = $4,
			protocol = $5, update = $6, name = coalesce($7, name), relay_off = $8
			WHERE id = $1 AND credential_hash = $2`,
			me.gateID, hash, h.LanURL, h.Version, h.Protocol, h.Update, h.Name, h.RelayOff)
		live = err != nil || tag.RowsAffected() > 0 // a failed write isn't a revoke
		if err != nil || !live {
			return err
		}
		rows, err := tx.Query(ctx, `SELECT user_id::text FROM erasures WHERE gateway_id = $1`, me.gateID)
		if err == nil {
			erase, err = pgx.CollectRows(rows, pgx.RowTo[string])
		}
		return err
	})
	if err != nil {
		log.Printf("broker: gateway %s: heartbeat not stored: %v", me.gateID, err)
	}
	// ponytail: resent every heartbeat (30 s) until acknowledged; an older gateway ignores it.
	for _, u := range erase {
		send(me.conn, protocol.Erase{Type: "erase", User: u})
	}
	return live
}

// tenant runs one statement in tenant's transaction; a failure is logged, never fatal
// to the socket.
func (b *Broker) tenant(ctx context.Context, tenant, sql string, args ...any) {
	err := b.DB.InTenant(ctx, tenant, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, sql, args...)
		return err
	})
	if err != nil {
		log.Printf("broker: %v", err)
	}
}
