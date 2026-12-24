package tunnel

import (
	"encoding/binary"
	"io"
	"net"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/pion/sctp"
)

// These two fail when the build loses the patched pion/sctp (go.mod `replace`, #1182;
// docs/tools.md). Without it one lost packet stops the browser's closed channels from ever
// giving their ids back.

const (
	reconfigChunk = 130 // RFC 6525
	resetRequest  = 13
	resetResponse = 16
)

// onReset sees each stream reset packet one end sends (the parameter's type and request
// number) and returns false to lose it; deliver hands it over later.
type onReset func(param uint16, rsn uint32, deliver func()) bool

// packetConn is one end of an in-memory packet link.
type packetConn struct {
	net.Conn // unused methods only
	in, out  chan []byte
	closed   chan struct{}
	once     sync.Once
	onReset  onReset
}

func (c *packetConn) Read(b []byte) (int, error) {
	select {
	case p := <-c.in:
		return copy(b, p), nil
	case <-c.closed:
		return 0, io.EOF
	}
}

func (c *packetConn) Write(b []byte) (int, error) {
	const header = 12 // SCTP common header, then the first chunk: type, flags, length, parameter
	p := append([]byte(nil), b...)
	if len(p) >= header+12 && p[header] == reconfigChunk &&
		!c.onReset(binary.BigEndian.Uint16(p[header+4:]), binary.BigEndian.Uint32(p[header+8:]), func() { c.out <- p }) {
		return len(b), nil
	}
	select {
	case c.out <- p:
		return len(b), nil
	case <-c.closed:
		return 0, io.ErrClosedPipe
	}
}

func (c *packetConn) Close() error {
	c.once.Do(func() { close(c.closed) })
	return nil
}

func (c *packetConn) SetReadDeadline(time.Time) error { return nil }

// sctpPair connects a gateway and a browser association; the callbacks are their onReset.
func sctpPair(t *testing.T, fromGateway, fromBrowser onReset) (gateway, browser *sctp.Association) {
	t.Helper()
	up, down := make(chan []byte, 1024), make(chan []byte, 1024)
	connect := func(in, out chan []byte, resets onReset,
		start func(sctp.Config) (*sctp.Association, error),
	) *sctp.Association {
		a, err := start(sctp.Config{
			NetConn: &packetConn{in: in, out: out, closed: make(chan struct{}), onReset: resets},
		})
		if err != nil {
			t.Error(err)
			return nil
		}
		t.Cleanup(func() { _ = a.Close() })
		return a
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		gateway = connect(up, down, fromGateway, sctp.Server)
	}()
	browser = connect(down, up, fromBrowser, sctp.Client)
	<-done
	if gateway == nil || browser == nil {
		t.FailNow()
	}
	return gateway, browser
}

// request opens stream id from the browser and has the gateway answer it n times.
func request(t *testing.T, gateway, browser *sctp.Association, id uint16, n int) (atGateway, atBrowser *sctp.Stream) {
	t.Helper()
	atBrowser, err := browser.OpenStream(id, sctp.PayloadTypeWebRTCString)
	if err != nil {
		t.Fatal(err)
	}
	send(t, atBrowser)
	if atGateway, err = gateway.AcceptStream(); err != nil {
		t.Fatal(err)
	}
	receive(t, atGateway)
	for range n {
		send(t, atGateway)
		receive(t, atBrowser)
	}
	return atGateway, atBrowser
}

func send(t *testing.T, s *sctp.Stream) {
	t.Helper()
	if _, err := s.Write([]byte("x")); err != nil {
		t.Fatal(err)
	}
}

// read is one read that gives up after 30 s.
func read(t *testing.T, s *sctp.Stream) error {
	t.Helper()
	if err := s.SetReadDeadline(time.Now().Add(30 * time.Second)); err != nil {
		t.Fatal(err)
	}
	_, err := s.Read(make([]byte, 16))
	_ = s.SetReadDeadline(time.Time{}) // ends the deadline's goroutine, synctest waits for it
	return err
}

func receive(t *testing.T, s *sctp.Stream) {
	t.Helper()
	if err := read(t, s); err != nil {
		t.Fatalf("stream %d: %v", s.StreamIdentifier(), err)
	}
}

func TestSCTPResetsOneAtATime(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var mu sync.Mutex
		var lose atomic.Bool
		lose.Store(true)
		sent := map[uint32]bool{}
		gateway, browser := sctpPair(t,
			func(param uint16, rsn uint32, _ func()) bool {
				mu.Lock()
				defer mu.Unlock()
				if param == resetRequest {
					sent[rsn] = true
				}
				return !lose.Load()
			},
			func(uint16, uint32, func()) bool { return true })

		var open []*sctp.Stream
		for id := range uint16(5) {
			atGateway, atBrowser := request(t, gateway, browser, id, 1)
			open = append(open, atBrowser)
			if err := atGateway.Close(); err != nil {
				t.Fatal(err)
			}
			synctest.Wait()
		}
		time.Sleep(5 * time.Second)
		mu.Lock()
		n := len(sent)
		mu.Unlock()
		if n != 1 {
			t.Fatalf("%d stream resets under way at once, a browser refuses all but the first", n)
		}

		lose.Store(false)
		for _, s := range open {
			if err := read(t, s); err != io.EOF {
				t.Fatalf("stream %d after its reset: %v, want EOF", s.StreamIdentifier(), err)
			}
		}
	})
}

func TestSCTPLateResetResponseKeepsReusedStream(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		answer := make(chan func(), 1)
		asked := false
		gateway, browser := sctpPair(t,
			func(param uint16, _ uint32, _ func()) bool {
				if param != resetRequest {
					return true
				}
				// Only the first: Pion as the peer would run a repeated request again, a browser doesn't.
				first := !asked
				asked = true
				return first
			},
			func(param uint16, _ uint32, deliver func()) bool {
				if param == resetResponse {
					answer <- deliver
				}
				return param != resetResponse
			})

		atGateway, atBrowser := request(t, gateway, browser, 1, 1)
		if err := atBrowser.Close(); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if err := atGateway.Close(); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()

		atGateway, atBrowser = request(t, gateway, browser, 1, 3)
		(<-answer)()
		synctest.Wait()
		send(t, atGateway)
		receive(t, atBrowser)
	})
}
