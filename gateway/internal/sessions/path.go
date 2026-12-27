package sessions

import (
	"fmt"
	"net"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/pion/ice/v4"
	"github.com/pion/stun/v4"
	"github.com/pion/webrtc/v4"

	"streamiq/gateway/internal/tunnel"
)

// silentAfter: a selected pair without a check or an answer for this long is dead.
// Both ends check a live one about every 2 s; pion reports disconnected after 5 s.
const silentAfter = 3 * time.Second

// follower moves the gateway's end of a tunnel to the candidate pair the browser
// chose. Pion alone refuses a nomination of a lower-priority pair, also when the
// selected one is dead, and still confirms it to the browser: requests then arrive
// on the new pair while the answers go to the old one.
type follower struct {
	// selected is the pair watchPair saw last: asking pion takes its gatherer's lock,
	// which a closing connection holds while it waits for the loop follow runs on.
	selected  atomic.Pointer[webrtc.ICECandidatePair]
	pairs     map[pairKey]*ice.CandidatePair // every pair the browser has checked
	nominated pairKey                        // the browser's latest choice: it may say so only once
	moved     atomic.Bool                    // the next pair change is ours

	// The last move, ours or pion's: while selected is still movedFrom, watchPair hasn't seen it yet.
	movedFrom *webrtc.ICECandidatePair
	movedTo   pairKey
}

type pairKey struct{ local, remote string }

func addrKey(address string, port int) string { return net.JoinHostPort(address, strconv.Itoa(port)) }

// follow is pion's binding request handler: true selects pair. Pion calls it from
// the ICE agent's one loop, after its own selection.
func (f *follower) follow(m *stun.Message, local, remote ice.Candidate, pair *ice.CandidatePair) bool {
	key := pairKey{addrKey(local.Address(), local.Port()), addrKey(remote.Address(), remote.Port())}
	if f.pairs == nil {
		f.pairs = map[pairKey]*ice.CandidatePair{}
	}
	f.pairs[key] = pair
	if m.Contains(stun.AttrUseCandidate) {
		f.nominated = key
	}
	if key != f.nominated || pair.ResponsesReceived() == 0 {
		return false
	}
	sel := f.selected.Load()
	if sel == nil {
		return false
	}
	l, r := sel.Local, sel.Remote
	selKey := pairKey{addrKey(l.Address, int(l.Port)), addrKey(r.Address, int(r.Port))}
	if sel == f.movedFrom {
		selKey = f.movedTo
	}
	old := f.pairs[selKey]
	if old == nil || selKey == key || time.Since(lastHeard(old)) < silentAfter {
		return false
	}
	f.movedFrom, f.movedTo = sel, key
	if priority(pair) > priority(old) { // pion has switched by itself, watchPair hasn't seen it yet
		return false
	}
	f.moved.Store(true)
	return true
}

// priority is the rank pion goes by. Only its String has it: one worked out from the
// candidates is wrong for a pair pion first saw as prflx, which keeps that rank. 0 = unreadable.
func priority(p *ice.CandidatePair) (prio uint64) {
	_, _ = fmt.Sscanf(p.String(), "prio %d ", &prio)
	return prio
}

// lastHeard goes by the checks alone: pion books every data packet to the selected
// pair, whichever one it came on.
func lastHeard(p *ice.CandidatePair) time.Time {
	req, res := p.LastRequestReceivedAt(), p.LastResponseReceivedAt()
	if req.After(res) {
		return req
	}
	return res
}

// peer makes a session's PeerConnection. An API of its own, because pion's binding
// request handler doesn't say which connection it is called for.
func (s *Sessions) peer() (*webrtc.PeerConnection, *follower, error) {
	f := &follower{}
	se := s.ICE
	se.SetICEBindingRequestHandler(f.follow)
	pc, err := webrtc.NewAPI(webrtc.WithSettingEngine(se)).NewPeerConnection(webrtc.Configuration{
		ICEServers: iceServers(s.relay()), // no Certificates: Pion makes a fresh one per tunnel (unlinkable)
	})
	if err != nil {
		return nil, nil, err
	}
	return pc, f, nil
}

// watchPair keeps f.selected current, logs each change, and ends the session
// when it runs over a relay while the relay is off.
func (s *Sessions) watchPair(
	id string,
	pc *webrtc.PeerConnection,
	f *follower,
	cands *signaled,
	end func(iceFailed bool),
) {
	pc.SCTP().Transport().ICETransport().OnSelectedCandidatePairChange(func(p *webrtc.ICECandidatePair) {
		f.selected.Store(p)
		tunnel.Logf(id, "path %s", describe(p, f.moved.Swap(false)))
		if !s.relay() && relayed(p, cands) {
			tunnel.Logf(id, "over a relay, but relay is off: closed")
			end(false)
		}
	})
}

// describe is a pair in the log: candidate types and IP version, never an address.
func describe(p *webrtc.ICECandidatePair, moved bool) string {
	ip := "IPv4"
	if _, ipv6 := classify(p, &signaled{}); ipv6 {
		ip = "IPv6"
	}
	s := fmt.Sprintf("gateway %s, browser %s, %s", p.Local.Typ, p.Remote.Typ, ip)
	if moved {
		s += " (the previous one was silent: followed the browser)"
	}
	return s
}

const mdnsHost = "host (.local)"

// candKinds are the kinds of candidate a browser can offer, as bits in signaled.kinds.
var candKinds = []string{"host", mdnsHost, "srflx", "prflx", "relay"}

// note records candidate's kind for the log.
func (c *signaled) note(candidate string) {
	f := strings.Fields(candidate) // foundation component protocol priority address port "typ" type …
	if len(f) < 8 || f[6] != "typ" {
		return
	}
	kind := f[7]
	if kind == "host" && strings.HasSuffix(f[4], ".local") {
		kind = mdnsHost
	}
	if i := slices.Index(candKinds, kind); i >= 0 {
		c.kinds.Or(1 << i)
	}
}

// noteSDP records the kinds of the candidates in an offer.
func (c *signaled) noteSDP(sdp string) {
	for l := range strings.Lines(sdp) {
		if cand, ok := strings.CutPrefix(l, "a=candidate:"); ok {
			c.note(cand)
		}
	}
}

// offered lists the kinds of candidate the browser offered.
func (c *signaled) offered() string {
	var kinds []string
	for i, k := range candKinds {
		if c.kinds.Load()&(1<<i) != 0 {
			kinds = append(kinds, k)
		}
	}
	if kinds == nil {
		return "no candidates"
	}
	return strings.Join(kinds, ", ")
}
