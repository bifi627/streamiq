// Package sessions serves browsers brokered over the control socket: one
// PeerConnection per broker session, an `auth` data
// channel that proves the browser's client key bound to this DTLS session, and
// tunnel channels only once that key is on the allowlist — or gets approved.
package sessions

import (
	"crypto/ecdsa"
	"encoding/json"
	"log"
	"net"
	"net/url"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/pion/webrtc/v4"

	"streamiq/gateway/internal/pairing"
	"streamiq/gateway/internal/tunnel"
	"streamiq/protocol"
)

// Msg is the broker envelope on the control socket, with pion's SDP and candidate.
type Msg = protocol.Msg[webrtc.SessionDescription, webrtc.ICECandidateInit]

type Sessions struct {
	Key   *ecdsa.PrivateKey // the identity key: Challenge proves it
	Fp    string            // its fingerprint, the browsers' pin
	Store *pairing.Store
	Root  *tunnel.Root // the tunnel's root handler: gateway API + Jellyfin
	// Viewers makes sure a user has their own Jellyfin viewer, once the
	// session's device is paired: an offer alone (the API) makes nothing. nil = none.
	Viewers func(user string)
	// Ended gets every tunnel's report as it ends, with its user, when its offer came
	// and the throughput its browser measured (0 = none): the gateway's tunnel history.
	// nil = none.
	Ended func(r tunnel.Report, user string, start time.Time, kbps int)
	// Relay: false = direct connections only (the gateway's setting): no TURN of our
	// own, the browser's relay candidates dropped. nil = on.
	Relay func() bool
	// Authed gets each session that authenticated, with its client key fp: a report
	// picks that device's log lines by it. nil = none.
	Authed func(session, key string)

	mu    sync.Mutex
	pcs   map[string]*webrtc.PeerConnection
	keys  map[string]string               // session id → client key fp, recorded before the allowlist check
	users map[string]string               // session id → user id from the offer (who acts; the key says which device)
	ends  map[string]func(iceFailed bool) // session id → its one way out: report, then close (end)
	cands map[string]*signaled            // session id → the kinds of candidate the browser signaled
	API   *webrtc.API                     // from NewAPI; nil = Pion defaults

	unauthed int // connections not authenticated yet, at most MaxUnauthed (admit)
}

// NewAPI builds the one WebRTC API all sessions share. Native runs need
// nothing (zero value = Pion defaults). In Docker the container's IPs are
// useless to browsers, so STREAMIQ_ICE_PORT pins host candidates to one UDP port
// (published by compose) and the host's LAN IP — taken from STREAMIQ_LAN_URL —
// is advertised instead of the container's. srflx still gathers on ephemeral
// ports through Docker's NAT (Pion has no srflx-over-mux hook in v4).
func NewAPI() (*webrtc.API, error) {
	var se webrtc.SettingEngine
	port := os.Getenv("STREAMIQ_ICE_PORT")
	if port == "" {
		return webrtc.NewAPI(), nil
	}
	conn, err := net.ListenPacket("udp4", ":"+port)
	if err != nil {
		return nil, err
	}
	se.SetICEUDPMux(webrtc.NewICEUDPMux(nil, conn))
	if u, err := url.Parse(os.Getenv("STREAMIQ_LAN_URL")); err == nil && net.ParseIP(u.Hostname()) != nil {
		if err := se.SetICEAddressRewriteRules(webrtc.ICEAddressRewriteRule{
			External: []string{u.Hostname()}, AsCandidateType: webrtc.ICECandidateTypeHost,
		}); err != nil {
			return nil, err
		}
	}
	return webrtc.NewAPI(webrtc.WithSettingEngine(se)), nil
}

// Active counts open browser sessions (heartbeat status).
func (s *Sessions) Active() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.pcs)
}

// Handle processes one broker message; send writes JSON to the current control socket.
// Heartbeat acks and anything without a session are not ours.
func (s *Sessions) Handle(raw []byte, send func(any)) {
	var m Msg
	if json.Unmarshal(raw, &m) != nil || m.Session == "" {
		return
	}
	s.mu.Lock()
	if s.pcs == nil {
		s.pcs, s.keys, s.users, s.ends = map[string]*webrtc.PeerConnection{}, map[string]string{}, map[string]string{}, map[string]func(bool){}
		s.cands = map[string]*signaled{}
	}
	pc, end, cands := s.pcs[m.Session], s.ends[m.Session], s.cands[m.Session]
	s.mu.Unlock()

	switch m.Type {
	case "offer":
		if m.SDP != nil && !s.relay() {
			m.SDP.SDP = dropRelays(m.SDP.SDP)
		}
		s.offer(m, pc != nil, send)
	case "ice":
		if pc != nil && m.Candidate != nil {
			if cands.saw(m.Candidate.Candidate) && !s.relay() {
				return
			}
			if err := pc.AddICECandidate(*m.Candidate); err != nil {
				tunnel.Logf(m.Session, "ice: %v", err)
			}
		}
	case "bye":
		if end != nil {
			end(false)
		}
	}
}

// What Handle does with an offer (checkOffer).
const (
	offerAccept = iota
	offerIgnore // a live session, or no SDP: dropped silently
	offerRefuse // no user or no known role: dropped with a log line
)

// checkOffer: every session needs a SDP, a user and a role (the broker stamps
// both, docs/protocol.md); a second offer for a live session is ignored.
func checkOffer(m Msg, live bool) int {
	switch {
	case live || m.SDP == nil:
		return offerIgnore
	case m.User == "" || (m.Role != tunnel.Admin && m.Role != tunnel.Member):
		return offerRefuse
	}
	return offerAccept
}

// offer starts a session: a new PeerConnection and its answer.
func (s *Sessions) offer(m Msg, live bool, send func(any)) {
	switch checkOffer(m, live) {
	case offerIgnore:
		return
	case offerRefuse:
		tunnel.Logf(m.Session, "offer without user or known role (%q) refused", m.Role)
		return
	}
	pre := s.admit()
	if pre == nil {
		s.refuse(m.Session, m.User, send)
		return
	}
	tunnel.Logf(m.Session, "user %s (%s)", m.User, m.Role)
	pc, err := s.newPeer(m.Session, m.User, m.Role, pre, send)
	if err != nil {
		pre.leave()
		tunnel.Logf(m.Session, "peer: %v", err)
		return
	}
	if err := answer(pc, *m.SDP, m.Session, send); err != nil {
		tunnel.Logf(m.Session, "answer: %v", err)
		s.end(m.Session)
	}
}

// end ends a session the way a bye does (report, then close); no-op once ended.
func (s *Sessions) end(id string) {
	s.mu.Lock()
	end := s.ends[id]
	s.mu.Unlock()
	if end != nil {
		end(false)
	}
}

// User is the session's user id (from the broker's offer) for gateway API
// handlers; "" for an unknown session.
func (s *Sessions) User(session string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.users[session]
}

func (s *Sessions) newPeer(id, user, role string, pre *preAuth, send func(any)) (*webrtc.PeerConnection, error) {
	api := s.API
	if api == nil {
		api = webrtc.NewAPI()
	}
	pc, err := api.NewPeerConnection(webrtc.Configuration{
		ICEServers: iceServers(s.relay()), // no Certificates: Pion makes a fresh one per tunnel (unlinkable)
	})
	if err != nil {
		return nil, err
	}
	var authed, authSeen atomic.Bool
	var cands signaled
	var why atomic.Value // last auth outcome short of success ("unpaired", a refusal); the report's failure
	// The selected pair while connected: pion drops it before it reports Failed,
	// and the history line keeps the route of a tunnel that came up.
	var pair atomic.Pointer[webrtc.ICECandidatePair]
	use := tunnel.NewUsage(time.Now())
	ended := s.ender(id, user, pc, &cands, &pair, &authed, &why, use)
	end := func(iceFailed bool) { pre.leave(); ended(iceFailed) }
	s.mu.Lock()
	s.pcs[id] = pc
	s.users[id] = user
	s.ends[id] = end
	s.cands[id] = &cands
	s.mu.Unlock()
	s.deadline(id, pre, func() bool { return pair.Load() != nil }, &why)

	pc.OnICECandidate(func(c *webrtc.ICECandidate) {
		if c != nil {
			init := c.ToJSON()
			send(Msg{Type: "ice", Session: id, Candidate: &init})
		}
	})
	pc.OnConnectionStateChange(func(st webrtc.PeerConnectionState) {
		tunnel.Logf(id, "connection %s", st)
		if p, err := pc.SCTP().Transport().ICETransport().GetSelectedCandidatePair(); err == nil && p != nil {
			pair.Store(p)
			if !s.relay() && relayed(p, &cands) {
				tunnel.Logf(id, "over a relay, but relay is off: closed")
				end(false)
				return
			}
		}
		if endsSession(st) { // "ice failed" only when it never came up
			end(st == webrtc.PeerConnectionStateFailed && pair.Load() == nil)
		}
	})

	slots := make(chan struct{}, tunnel.MaxChannels) // tunnel channels being served on this connection
	pc.OnDataChannel(func(d *webrtc.DataChannel) {
		switch {
		case d.Label() == "auth" && !authSeen.Swap(true): // one handshake per connection
			s.serveAuth(id, user, pc, d, pre, &authed, &why)
		case d.Label() != "auth" && authed.Load():
			tunnel.Serve(
				d,
				s.Root,
				tunnel.Session{
					ID:    id,
					User:  user,
					Role:  role,
					Key:   s.key(id),
					Name:  func() string { return s.name(id) },
					Route: func() string { return route(pc, &cands) },
					Use:   use,
				},
				slots,
			)
		default:
			d.OnOpen(func() { d.Close() }) // not paired: nothing but `auth`; a second `auth`: never
		}
	})
	return pc, nil
}

// endsSession: the states that end a session. Not Disconnected: pion reports it
// after 5 s without inbound ICE traffic, and it recovers; under load that was
// enough to drop a live session. A lasting loss turns Failed 25 s later, a
// closed tab is a bye from the broker.
func endsSession(st webrtc.PeerConnectionState) bool {
	return st == webrtc.PeerConnectionStateFailed || st == webrtc.PeerConnectionStateClosed
}

// ender builds the session's one way out. Every way a session ends (ICE
// failed/closed, bye, a removed client, a failed answer) goes through it: the
// report is read before pc.Close() (pion's stats are gone after it) and sent
// once, whichever path comes first.
func (s *Sessions) ender(
	id, user string,
	pc *webrtc.PeerConnection,
	cands *signaled,
	pair *atomic.Pointer[webrtc.ICECandidatePair],
	authed *atomic.Bool,
	why *atomic.Value,
	use *tunnel.Usage,
) func(iceFailed bool) {
	return func(iceFailed bool) {
		s.mu.Lock()
		_, live := s.ends[id]
		delete(s.pcs, id)
		delete(s.keys, id)
		delete(s.users, id)
		delete(s.ends, id)
		delete(s.cands, id)
		s.mu.Unlock()
		if !live {
			return
		}
		w, _ := why.Load().(string)
		r := report(id, pc, cands, pair.Load(), failure(iceFailed, authed.Load(), w))
		r.Use, r.ActiveMs = use.Summary()
		s.ended(r, user, use.Start(), use.Throughput())
		pc.Close()
	}
}

// failure is the tunnel report's failure: nil once authed, unless ICE failed.
func failure(iceFailed, authed bool, why string) *string {
	switch {
	case iceFailed:
		return ptr("ice failed")
	case authed:
		return nil
	case why != "":
		return &why
	}
	// Includes a browser that refused us (pin mismatch): it hangs up before auth.
	return ptr("ended before auth")
}

// authorize opens the tunnel to a paired session, after making sure its user
// has their own Jellyfin viewer, so their first request already plays as it.
// The session leaves the pre-auth limits.
func (s *Sessions) authorize(id, user string, pre *preAuth, authed *atomic.Bool) {
	pre.passed.Store(true)
	if s.Authed != nil {
		s.Authed(id, s.key(id))
	}
	if s.Viewers != nil {
		s.Viewers(user)
	}
	authed.Store(true)
	pre.leave()
}

// record notes the client key fp of a live session; false if its ender already
// ran, which would never remove a key recorded after it.
func (s *Sessions) record(session, fp string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, live := s.ends[session]; !live {
		return false
	}
	s.keys[session] = fp
	return true
}

// key is the client key fp the session authed with.
func (s *Sessions) key(session string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.keys[session]
}

// name is the session's client pairing name (allowlist entry for its key).
func (s *Sessions) name(session string) string {
	fp := s.key(session)
	for _, p := range s.Store.Paired() {
		if p.KeyFp == fp {
			return p.Name
		}
	}
	return "browser"
}

// Drop closes every session authed with keyFp (pairing.Store.OnRemove). Closing
// the PeerConnection ends DTLS/SCTP and every channel on it — the only kill
// that works: the tunnel is peer-to-peer, signaling isn't on the media path.
func (s *Sessions) Drop(keyFp string) {
	if n := s.drop(func(id string) bool { return s.keys[id] == keyFp }); n > 0 {
		log.Printf("gateway: removed browser: closed %d session(s)", n)
	}
}

// DropUser ends every open session of user, each tunnel line written by its return: a
// deleted account's erasure runs after it.
func (s *Sessions) DropUser(user string) { s.drop(func(id string) bool { return s.users[id] == user }) }

// drop ends the sessions whose id match picks (called under s.mu) and counts them.
func (s *Sessions) drop(match func(id string) bool) int {
	var victims []func(bool)
	s.mu.Lock()
	for id, end := range s.ends {
		if match(id) {
			victims = append(victims, end)
		}
	}
	s.mu.Unlock()
	for _, end := range victims {
		end(false)
	}
	return len(victims)
}

func (s *Sessions) ended(r tunnel.Report, user string, start time.Time, kbps int) {
	if s.Ended != nil {
		s.Ended(r, user, start, kbps)
	}
}

// signaled records which kinds of candidate a browser trickled to us.
type signaled struct{ relay, other atomic.Bool }

// saw records candidate's kind; true = a relay.
func (c *signaled) saw(candidate string) bool {
	if !strings.Contains(candidate, " typ ") {
		return false
	}
	relay := isRelay(candidate)
	if relay {
		c.relay.Store(true)
	} else {
		c.other.Store(true)
	}
	return relay
}

// isRelay: candidate (an SDP candidate attribute) is a TURN relay.
func isRelay(candidate string) bool {
	_, typ, ok := strings.Cut(candidate, " typ ")
	return ok && strings.HasPrefix(typ, "relay")
}

// dropRelays removes the relay candidates from an SDP.
func dropRelays(sdp string) string {
	lines := strings.SplitAfter(sdp, "\n")
	keep := lines[:0]
	for _, l := range lines {
		if !strings.HasPrefix(l, "a=candidate:") || !isRelay(l) {
			keep = append(keep, l)
		}
	}
	return strings.Join(keep, "")
}

// relayed: relay off, so a relay pair must not stay. A dropped relay candidate can
// still reach us as prflx (pion learns its address from the checks): a browser that
// signaled a relay and connects over a prflx counts as relayed. ponytail: that also
// closes a direct prflx (symmetric NAT) of such a browser, which only a broker that
// minted a credential against the setting sends.
func relayed(p *webrtc.ICECandidatePair, cands *signaled) bool {
	r, _ := classify(p, cands)
	return r || p.Remote.Typ == webrtc.ICECandidateTypePrflx && cands.relay.Load()
}

// report reads the tunnel's selected candidate pair and transport bytes from pion
// (the pair kept while connected once pion dropped it; empty = ICE never connected).
func report(
	id string,
	pc *webrtc.PeerConnection,
	cands *signaled,
	last *webrtc.ICECandidatePair,
	failure *string,
) tunnel.Report {
	r := tunnel.Report{Session: id, Failure: failure}
	ice := pc.SCTP().Transport().ICETransport()
	p, err := ice.GetSelectedCandidatePair()
	if err != nil || p == nil {
		p = last // gone after Failed: the pair it had while connected
	}
	if p != nil {
		r.Relay, r.Ipv6 = classify(p, cands)
	}
	st := ice.Stats()
	r.BytesSent, r.BytesReceived = st.BytesSent, st.BytesReceived
	return r
}

// classify: does the selected pair p run over a relay, and over IPv6.
func classify(p *webrtc.ICECandidatePair, cands *signaled) (relay, ipv6 bool) {
	relay = p.Local.Typ == webrtc.ICECandidateTypeRelay || p.Remote.Typ == webrtc.ICECandidateTypeRelay ||
		// The browser's relay reached us from an address it never signaled (a NAT in
		// front of the TURN server: Docker in the e2e), so pion calls it prflx. If the
		// browser offered nothing but relays (forced relay), it can only be one.
		p.Remote.Typ == webrtc.ICECandidateTypePrflx && cands.relay.Load() && !cands.other.Load()
	// A browser's host candidate may be an mDNS name: the gateway's own address decides then.
	ipv6 = strings.Contains(p.Local.Address, ":") || strings.Contains(p.Remote.Address, ":")
	return relay, ipv6
}

// route is the privacy badge's state (GET /streamiq/route): relay, lan
// (the browser's address is on one of this gateway's own subnets), or direct.
// The browser can't tell lan from its own stats (mDNS names, hidden host
// candidates, stale ones); the gateway sees the real address.
func route(pc *webrtc.PeerConnection, cands *signaled) string {
	r := report("", pc, cands, nil, nil)
	remote := ""
	if p, err := pc.SCTP().Transport().ICETransport().GetSelectedCandidatePair(); err == nil && p != nil {
		remote = p.Remote.Address
	}
	return decide(r.Relay, remote, ownNets())
}

// decide: relay first; then lan when the browser's address is on one of nets.
// An mDNS name (Chrome hides its host address behind one) is lan as is: pion
// keeps the name after resolving it, and it only resolves over link-local
// multicast, so a selected .local candidate is on this link.
func decide(relay bool, remote string, nets []*net.IPNet) string {
	switch {
	case relay:
		return "relay"
	case strings.HasSuffix(remote, ".local") || onLink(net.ParseIP(remote), nets):
		return "lan"
	}
	return "direct"
}

// ownNets: the subnets of this machine's up interfaces, without loopback,
// point-to-point links, and interfaces without a hardware address: the
// WireGuard/Tailscale (wintun on Windows) tunnels the gateway may run, which
// would make a far-away client read as lan.
// ponytail: a TAP VPN (OpenVPN TAP, ZeroTier) has a MAC and still counts;
// read per request (the badge asks every 10 s), cache if it shows.
func ownNets() []*net.IPNet {
	var nets []*net.IPNet
	ifs, _ := net.Interfaces()
	for _, i := range ifs {
		if i.Flags&net.FlagUp == 0 || i.Flags&(net.FlagLoopback|net.FlagPointToPoint) != 0 || len(i.HardwareAddr) == 0 {
			continue
		}
		addrs, _ := i.Addrs()
		for _, a := range addrs {
			if n, ok := a.(*net.IPNet); ok {
				nets = append(nets, n)
			}
		}
	}
	return nets
}

// onLink: ip is inside one of nets (nil ip: no).
func onLink(ip net.IP, nets []*net.IPNet) bool {
	for _, n := range nets {
		if ip != nil && n.Contains(ip) {
			return true
		}
	}
	return false
}

func ptr(s string) *string { return &s }

func trim(name string) string {
	name = strings.TrimSpace(name)
	if len(name) > 60 {
		name = name[:60]
	}
	if name == "" {
		return "browser"
	}
	return name
}

func answer(pc *webrtc.PeerConnection, offer webrtc.SessionDescription, id string, send func(any)) error {
	if err := pc.SetRemoteDescription(offer); err != nil {
		return err
	}
	ans, err := pc.CreateAnswer(nil)
	if err != nil {
		return err
	}
	if err := pc.SetLocalDescription(ans); err != nil {
		return err
	}
	send(Msg{Type: "answer", Session: id, SDP: pc.LocalDescription()})
	return nil
}

// relay is the Relay setting now.
func (s *Sessions) relay() bool { return s.Relay == nil || s.Relay() }

// iceServers: Google STUN plus optional TURN from env (STREAMIQ_ICE_URLS,
// STREAMIQ_ICE_USERNAME, STREAMIQ_ICE_CREDENTIAL) unless relay is off.
func iceServers(relay bool) []webrtc.ICEServer {
	servers := []webrtc.ICEServer{{URLs: []string{"stun:stun.l.google.com:19302"}}}
	if urls := os.Getenv("STREAMIQ_ICE_URLS"); urls != "" && relay {
		servers = append(servers, webrtc.ICEServer{
			URLs:       strings.Split(urls, ","),
			Username:   os.Getenv("STREAMIQ_ICE_USERNAME"),
			Credential: os.Getenv("STREAMIQ_ICE_CREDENTIAL"),
		})
	}
	return servers
}
