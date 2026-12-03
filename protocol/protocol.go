// Package protocol holds the broker's messages on both of its sockets (docs/protocol.md):
// the gateway's on /api/gateways/ws, the browser's on /api/broker/ws. Types only, nothing
// from gateway/ or api/: the gateway, the Go API and (scripts/gen-types.sh) the web app use it.
package protocol

import "encoding/json"

// Msg is the envelope between broker and gateway on /api/gateways/ws. S and C are the
// SDP and the ICE candidate: the gateway reads them as pion's types, the broker relays
// them as sent (json.RawMessage).
type Msg[S, C any] struct {
	Type      string `json:"type"                tstype:"'offer' | 'answer' | 'ice' | 'bye'"`
	Session   string `json:"session"`
	User      string `json:"user,omitempty"`                    // offer only: the signed-in user's users.id, stamped by the broker
	Role      string `json:"role,omitempty"      tstype:"Role"` // offer only: that user's role in this gateway's household
	SDP       *S     `json:"sdp,omitempty"`                     // offer, answer
	Candidate *C     `json:"candidate,omitempty"`               // ice
}

// The broker's close reasons (code 1008) on a browser's /api/broker/ws: the web app
// maps each to what the user can do. CloseRateLimited closes a gateway socket too.
// CloseServerError = the auth frame failed on our side (a database error), not the token.

const (
	CloseAuthFirst      = "auth first"
	CloseAuthTimeout    = "auth timeout"
	CloseUnauthorized   = "unauthorized"
	CloseServerError    = "server error"
	CloseNoHousehold    = "no household"
	CloseRateLimited    = "rate limited"
	CloseGatewayGone    = "gateway gone"
	CloseGatewayRevoked = "gateway revoked"
)

// MinGatewayProtocol is the oldest Heartbeat.Protocol the API still speaks (docs/protocol.md).
const MinGatewayProtocol = 3

// GatewayOffline is the broker's ErrorMsg for an offer to a gateway that isn't connected
// or isn't in the caller's household (the same answer: no probing other households).
const GatewayOffline = "gateway offline or unknown"

// GatewayBusy is the one GatewayError the broker relays: the gateway holds as many
// unauthenticated connections as it takes; a retry may get through.
const GatewayBusy = "gateway busy"

// GatewayError is the gateway's refusal of a session's offer (on /api/gateways/ws); the
// broker relays it to that session's browser as an ErrorMsg, only with GatewayBusy.
type GatewayError struct {
	Type    string `json:"type"    tstype:"'error'"`
	Session string `json:"session"`
	Error   string `json:"error"`
}

// Heartbeat is the gateway's liveness message: on connect, every 30 s, and early on a
// change of what the API mirrors (name, relay setting).
type Heartbeat struct {
	Type     string `json:"type"               tstype:"'heartbeat'"`
	LanURL   string `json:"lanUrl"`
	Version  string `json:"version"`
	Update   string `json:"update,omitempty"` // newer release version, "" = up to date
	Protocol int    `json:"protocol"`
	Name     string `json:"name"`
	RelayOff bool   `json:"relayOff,omitempty"` // direct connections only: the broker mints no TURN credential
}

// Erase is the broker's "account User deleted" to a gateway, until it answers erased.
type Erase struct {
	Type string `json:"type" tstype:"'erase' | 'erased'"`
	User string `json:"user"`
}

// Auth is the browser's first message on /api/broker/ws.
type Auth struct {
	Type  string `json:"type"  tstype:"'auth'"`
	Token string `json:"token"` // Firebase ID token
	// GatewayID is the gateway this session's offer goes to: TURN is minted for it only
	// (relay usage), and an offer to another one is refused.
	GatewayID string `json:"gatewayId"`
}

// Ping keeps the browser's socket open through idle proxies; the broker ignores it.
type Ping struct {
	Type string `json:"type" tstype:"'ping'"`
}

// Ready answers a good Auth with this session's ICE servers, passed through as the
// TURN provider made them.
type Ready struct {
	Type       string            `json:"type"               tstype:"'ready'"`
	ICEServers []json.RawMessage `json:"iceServers"         tstype:"RTCIceServer[]"`
	RelayOff   bool              `json:"relayOff,omitempty"` // the gateway takes direct connections only: STUN only
}

// Offer is the browser's offer to one gateway.
type Offer[S any] struct {
	Type      string `json:"type"      tstype:"'offer'"`
	GatewayID string `json:"gatewayId"`
	SDP       *S     `json:"sdp"       tstype:",required"`
}

// Answer is the gateway's answer as the browser gets it.
type Answer[S any] struct {
	Type string `json:"type" tstype:"'answer'"`
	SDP  *S     `json:"sdp"  tstype:",required"`
}

// Ice is one trickled candidate between browser and broker, either way.
type Ice[C any] struct {
	Type      string `json:"type"      tstype:"'ice'"`
	Candidate *C     `json:"candidate" tstype:",required"`
}

// ErrorMsg tells the browser why its offer went nowhere.
type ErrorMsg struct {
	Type  string `json:"type"  tstype:"'error'"`
	Error string `json:"error"`
}
