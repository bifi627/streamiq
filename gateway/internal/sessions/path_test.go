package sessions

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"net"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/pion/logging"
	"github.com/pion/transport/v5/vnet"
	"github.com/pion/webrtc/v4"

	"streamiq/gateway/internal/testwait"
	"streamiq/gateway/internal/tunnel"
)

// The two paths of twoPaths: the gateway prefers the first, the browser the second.
const (
	gw1, br1 = "203.0.113.1", "203.0.113.11"
	gw2, br2 = "203.0.113.2", "203.0.113.12"
)

// twoPaths is a virtual network with two paths between a gateway and a browser, each up
// or down. The browser signals its end of the second one as a low-priority relay, so the
// gateway ranks that path lower. The browser takes the gateway's end of the first one for
// a relay and moves to the second as soon as it works; its nomination is a standard one
// (a comprehension-optional attribute pion doesn't know keeps the gateway's pion from
// reading it as a renomination).
type twoPaths struct {
	first, second atomic.Bool
	link          link
	ice           webrtc.SettingEngine // the gateway's
}

func newTwoPaths(t *testing.T) *twoPaths {
	t.Helper()
	n := &twoPaths{}
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	router, err := vnet.NewRouter(&vnet.RouterConfig{
		CIDR: "203.0.113.0/24", LoggerFactory: logging.NewDefaultLoggerFactory(),
	})
	must(err)
	router.AddChunkFilter(func(c vnet.Chunk) bool {
		src, _, _ := net.SplitHostPort(c.SourceAddr().String())
		dst, _, _ := net.SplitHostPort(c.DestinationAddr().String())
		switch src + " " + dst {
		case gw1 + " " + br1, br1 + " " + gw1:
			return n.first.Load()
		case gw2 + " " + br2, br2 + " " + gw2:
			return n.second.Load()
		}
		return false
	})
	host := func(ips ...string) *vnet.Net {
		h, err := vnet.NewNet(&vnet.NetConfig{StaticIPs: ips})
		must(err)
		must(router.AddNet(h))
		return h
	}
	n.ice.SetNet(host(gw1, gw2))
	var browser webrtc.SettingEngine
	browser.SetNet(host(br1, br2))
	browser.SetRelayAcceptanceMinWait(0) // or the pairs of the second path run out of checks meanwhile
	must(browser.SetICERenomination(
		webrtc.WithRenominationInterval(200*time.Millisecond),
		webrtc.WithRenominationNominationAttribute(0xC0FF),
	))
	must(router.Start())
	t.Cleanup(func() { _ = router.Stop() })

	asRelay := func(addr string) func(string) string {
		re := regexp.MustCompile(` \d+ (` + regexp.QuoteMeta(addr) + ` \d+) typ host`)
		return func(c string) string { return re.ReplaceAllString(c, " 1000 $1 typ relay raddr 0.0.0.0 rport 0") }
	}
	n.link = link{webrtc.NewAPI(webrtc.WithSettingEngine(browser)), asRelay(br2), asRelay(gw1)}
	return n
}

// overFirst is a paired browser whose tunnel came up on the first path, with the
// second one down, and the gateway's tunnel reports.
func (n *twoPaths) overFirst(t *testing.T, relay bool) (*Sessions, *browser, chan tunnel.Report) {
	t.Helper()
	origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte("jellyfin"))
	}))
	t.Cleanup(origin.Close)
	gateway, store := newGateway(t)
	jf := &tunnel.Jellyfin{Client: http.DefaultClient, URL: origin.URL}
	jf.SetKey("k", "0123456789abcdef0123456789abcdef")
	gateway.Root = &tunnel.Root{Jellyfin: jf, API: tunnel.NewRouter()}
	gateway.ICE = n.ice
	gateway.Relay = func() bool { return relay }
	reports := make(chan tunnel.Report, 1)
	gateway.Ended = func(r tunnel.Report, _ string, _ time.Time, _ int) { reports <- r }

	n.first.Store(true)
	key, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	b := connectOver(t, n.link, gateway, "s1", key, false)
	b.say(nil) // unpaired
	_, nB := b.commit()
	b.send(map[string]any{"type": "reveal", "n": nB})
	waitPending(t, store)
	if err := store.Decide(store.Pending()[0].ID, true); err != nil {
		t.Fatal(err)
	}
	if b.say(nil)["type"] != "approved" {
		t.Fatal("want approved")
	}
	return gateway, b, reports
}

// browserMoves lets the second path work and waits until the browser has chosen it.
func (n *twoPaths) browserMoves(t *testing.T, b *browser) {
	t.Helper()
	n.second.Store(true)
	testwait.Until(t, 10*time.Second, func() bool {
		p, err := b.pc.SCTP().Transport().ICETransport().GetSelectedCandidatePair()
		return err == nil && p != nil && p.Remote.Address == gw2
	}, "the browser never moved to the second path")
}

func badge(t *testing.T, b *browser) string {
	t.Helper()
	got, d := b.open(`{"method":"GET","url":"` + tunnel.RoutePath + `"}`)
	defer d.Close()
	for deadline := time.After(10 * time.Second); ; {
		select {
		case m := <-got:
			if _, r, ok := strings.Cut(m, `{"route":"`); ok {
				r, _, _ = strings.Cut(r, `"`)
				return r
			}
		case <-deadline:
			t.Fatal("no route from the gateway")
		}
	}
}

// The browser leaves a path (#1180): while that one still answers, the gateway stays on
// it; once it is dead, the gateway follows to the lower-priority one, on the same tunnel.
func TestFollowsBrowserOffDeadPath(t *testing.T) {
	logs := testwait.Logs(t)
	t.Cleanup(func() {
		if t.Failed() {
			t.Log(logs())
		}
	})
	n := newTwoPaths(t)
	_, b, reports := n.overFirst(t, true)
	n.browserMoves(t, b)
	<-time.After(silentAfter + 2*time.Second)
	if r := badge(t, b); r != "direct" {
		t.Fatalf("route with both paths alive = %q, want the gateway to stay on the first (direct)", r)
	}

	n.first.Store(false)
	dead := time.Now()
	if got := b.fetch(); got != "jellyfin" { // fails after 10 s
		t.Fatalf("request after the first path died = %q", got)
	}
	t.Logf("answered %v after the first path died", time.Since(dead).Round(100*time.Millisecond))
	if r := badge(t, b); r != "relay" {
		t.Fatalf("route after the move = %q, want relay", r)
	}
	b.pc.Close()
	select {
	case r := <-reports:
		if !r.Relay || r.Failure != nil {
			t.Fatalf("history of the moved tunnel = %+v, want relayed without a failure", r)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("no tunnel report")
	}

	out := logs()
	for _, want := range []string{
		"path gateway host, browser host, IPv4\"",
		"path gateway host, browser relay, IPv4 (the previous one was silent: followed the browser)",
		"ended, the browser offered: host, relay",
	} {
		if strings.Count(out, want) != 1 {
			t.Errorf("want one log line %q in\n%s", want, out)
		}
	}
	if strings.Contains(out, "203.0.113.") {
		t.Errorf("an address in the log:\n%s", out)
	}
}

// Relay off: the gateway follows the browser onto a relay only to close the tunnel.
func TestFollowOntoRelayClosesWhenOff(t *testing.T) {
	n := newTwoPaths(t)
	gateway, b, reports := n.overFirst(t, false)
	n.browserMoves(t, b)
	if gateway.Active() != 1 {
		t.Fatal("closed while still on the direct path")
	}
	n.first.Store(false)
	select {
	case <-reports:
	case <-time.After(10 * time.Second):
		t.Fatal("the tunnel stayed up after its direct path died")
	}
	if gateway.Active() != 0 {
		t.Fatal("session still open")
	}
}

// In Docker all sessions share one UDP port, each with its own API: two at once work, and
// one ending leaves the other and the port alone.
func TestSessionsShareICEPort(t *testing.T) {
	c, err := net.ListenPacket("udp4", ":0")
	if err != nil {
		t.Fatal(err)
	}
	_, port, _ := net.SplitHostPort(c.LocalAddr().String())
	c.Close()
	t.Setenv("STREAMIQ_ICE_PORT", port)
	t.Setenv("STREAMIQ_LAN_URL", "")
	gateway, _ := newGateway(t)
	if gateway.ICE, err = NewICE(); err != nil {
		t.Fatal(err)
	}
	first, _ := unpaired(t, gateway, "s1")
	second, _ := unpaired(t, gateway, "s2")
	gateway.end("s1")
	first.pc.Close()
	if m, _ := second.commit(); m["type"] != "nonce" {
		t.Fatalf("commit after the other session ended = %v", m)
	}
	unpaired(t, gateway, "s3")
}

// The log names candidate types and the IP version, never an address or an mDNS name.
func TestPathLogWithoutAddresses(t *testing.T) {
	p := &webrtc.ICECandidatePair{
		Local:  &webrtc.ICECandidate{Typ: webrtc.ICECandidateTypeSrflx, Address: "2001:db8::1", Port: 4242},
		Remote: &webrtc.ICECandidate{Typ: webrtc.ICECandidateTypePrflx, Address: "2001:db8::2", Port: 4243},
	}
	if got := describe(p, false); got != "gateway srflx, browser prflx, IPv6" {
		t.Errorf("describe = %q", got)
	}

	var c signaled
	if got := c.offered(); got != "no candidates" {
		t.Errorf("nothing offered = %q", got)
	}
	c.noteSDP("v=0\r\na=candidate:1 1 udp 2 192.0.2.1 5000 typ srflx raddr 192.168.1.5 rport 5000\r\na=mid:0\r\n")
	c.saw("candidate:2 1 udp 2 0f0e.local 5000 typ host generation 0")
	c.saw("candidate:3 1 udp 2 192.0.2.9 5000 typ 192.0.2.9 generation 0") // not a type: dropped
	c.saw("")
	if got := c.offered(); got != "host (.local), srflx" {
		t.Errorf("offered = %q", got)
	}
	c.saw("candidate:4 1 udp 2 192.168.1.5 5000 typ host")
	c.saw(relayCand)
	if got := c.offered(); got != "host, host (.local), srflx, relay" {
		t.Errorf("offered = %q", got)
	}
}
