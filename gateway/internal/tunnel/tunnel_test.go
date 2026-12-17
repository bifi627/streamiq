package tunnel

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"regexp"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/pion/webrtc/v4"

	"streamiq/gateway/internal/testwait"
)

const (
	key = "0000aaaa1111bbbb2222cccc3333dddd"
	uid = "0123456789abcdef0123456789abcdef"
	vid = "aad7cecccec3a4dc85db63021e5bfd99"
)

// fakeRoot is a Root on a fake Jellyfin that serves a range-able /Videos file,
// a playlist that echoes the token (like Jellyfin's subtitle URIs), and
// records the last request so tests can see what the gateway forwarded.
func fakeRoot(t *testing.T) (*Root, *http.Request) {
	t.Helper()
	payload := bytes.Repeat([]byte("data-"), 400) // 2000 bytes
	last := &http.Request{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != `MediaBrowser Token="`+key+`"` {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		*last = *r
		b, _ := io.ReadAll(r.Body)
		last.Header.Set("X-Test-Body", string(b))
		switch {
		case strings.HasSuffix(r.URL.Path, ".m3u8"):
			w.Header().Set("Content-Type", "application/vnd.apple.mpegurl")
			pl := []byte("#EXTM3U\nstream.vtt?ApiKey=" + key + "\n")
			if strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") { // like Jellyfin's response compression
				w.Header().Set("Content-Encoding", "gzip")
				z := gzip.NewWriter(w)
				_, _ = z.Write(pl)
				z.Close()
				return
			}
			_, _ = w.Write(pl)
		default:
			http.ServeContent(w, r, "x.ts", time.Time{}, bytes.NewReader(payload))
		}
	}))
	t.Cleanup(srv.Close)
	j := &Jellyfin{Client: http.DefaultClient, URL: srv.URL}
	j.SetKey(key, uid)
	return &Root{Jellyfin: j}, last
}

// Seek survives the tunnel: a Range request comes back 206 with the right bytes.
func TestProxyRangePassthrough(t *testing.T) {
	rt, _ := fakeRoot(t)
	status, hdr, body := do(t, rt, tunnelReq{Method: "GET", URL: "/Videos/" + vid + "/hls1/main/0.ts"})
	if status != 200 || len(body) != 2000 || hdr["Content-Length"] != "2000" {
		t.Fatalf("full GET = %d, %d bytes, Content-Length %q", status, len(body), hdr["Content-Length"])
	}
	status, hdr, part := do(t, rt, tunnelReq{
		Method: "GET", URL: "/Videos/" + vid + "/hls1/main/0.ts",
		Headers: map[string]string{"Range": "bytes=0-99"},
	})
	if status != 206 || len(part) != 100 || hdr["Content-Range"] == "" {
		t.Fatalf("ranged GET = %d, %d bytes, Content-Range %q", status, len(part), hdr["Content-Range"])
	}
}

// Only consumption endpoints pass (defense in depth: the token is a viewer).
func TestAllowlist(t *testing.T) {
	for _, c := range []struct {
		method, url string
		ok          bool
	}{
		{"GET", "/UserViews", true},
		{"GET", "/Items?parentId=" + vid + "&recursive=true", true},
		{"GET", "/Items/" + vid, true},
		{"GET", "/UserItems/Resume", true},
		{"GET", "/Shows/" + vid + "/Episodes?seasonId=" + vid, true},
		{"GET", "/Shows/NextUp?enableResumable=false", true},
		{"GET", "/Shows/Upcoming", false},
		{"GET", "/Items/" + vid + "/Images/Primary?maxWidth=300", true},
		{"POST", "/Items/" + vid + "/PlaybackInfo", true},
		{"POST", "/UserItems/" + vid + "/UserData", true},
		{"GET", "/Videos/" + vid + "/master.m3u8?mediaSourceId=" + vid, true},
		{"GET", "/Videos/" + vid + "/" + vid + "/Subtitles/0/0/stream.vtt", true},
		{"GET", "/videos/7a3ef65e-2921-cba5-c000-93ee87cf13e1/master.m3u8?MediaSourceId=" + vid, true}, // TranscodingUrl
		{"GET", "/videos/" + vid + "/../../Auth/Keys", false},
		{"GET", "/System/Info/Public", true},

		{"DELETE", "/Items/" + vid, false},
		{"POST", "/Items/" + vid, false}, // metadata edit
		{"DELETE", "/Items?ids=" + vid, false},
		{"GET", "/Users", false},
		{"GET", "/Auth/Keys", false},
		{"POST", "/Library/Refresh", false},
		{"GET", "/System/Configuration", false},
		{"POST", "/Startup/User", false},
		{"GET", "/web/index.html", false},
		{"GET", "/Videos/" + vid + "/../../Auth/Keys", false},
		{"GET", "/Videos/" + vid + "/%2e%2e/%2e%2e/Auth/Keys", false},
		{"GET", "/Videos/" + vid + "//x", false},
		{"GET", "http://evil.example/UserViews", false},
		{"GET", "foo:/UserViews", false},           // a scheme, no host
		{"GET", "//evil.example/UserViews", false}, // scheme-relative: a host, no scheme
		{"GET", "//user@evil.example/UserViews", false},
		{"GET", "//user@/UserViews", false}, // userinfo, no host
		{"GET", "/UserView%73", false},      // percent-encoded, clean once decoded
		{"GET", "/Items/not-an-id", false},
	} {
		rt, _ := fakeRoot(t)
		raw, _ := json.Marshal(tunnelReq{Method: c.method, URL: c.url})
		status, _, body, err := run(rt, raw, Session{})
		if body != nil {
			body.Close()
		}
		if refused := status == http.StatusForbidden && err != nil; refused == c.ok {
			t.Errorf("%s %s: status %d err %v, want allowed=%v", c.method, c.url, status, err, c.ok)
		}
	}
}

// The browser's credentials never reach Jellyfin; the gateway's token does, the
// request is pinned to the token's user, and echoed tokens are redacted.
func TestCredentialsAndUser(t *testing.T) {
	rt, last := fakeRoot(t)
	status, hdr, body := do(t, rt, tunnelReq{
		Method: "GET",
		URL:    "/Videos/" + vid + "/master.m3u8?api_key=stolen&ApiKey=stolen&UserId=someone-else&mediaSourceId=" + vid,
		Headers: map[string]string{
			"Authorization": `MediaBrowser Token="stolen"`, "X-Emby-Token": "stolen", "Cookie": "a=b",
			"Accept-Encoding": "gzip", // must not stop redact from seeing the key
		},
	})
	if status != 200 {
		t.Fatalf("status %d", status)
	}
	q := last.URL.Query()
	if q.Get("userId") != uid || q.Get("api_key") != "" || q.Get("ApiKey") != "" || q.Get("UserId") != "" ||
		q.Get("mediaSourceId") != vid {
		t.Fatalf("forwarded query = %v", q)
	}
	if last.Header.Get("X-Emby-Token") != "" || last.Header.Get("Cookie") != "" {
		t.Fatalf("browser credentials forwarded: %v", last.Header)
	}
	if strings.Contains(string(body), key) || !strings.Contains(string(body), "ApiKey=redacted") {
		t.Fatalf("playlist not redacted: %q", body)
	}
	if hdr["Content-Length"] != fmt.Sprint(len(body)) {
		t.Fatalf("Content-Length after redaction = %q, body is %d", hdr["Content-Length"], len(body))
	}
}

func TestPostBody(t *testing.T) {
	rt, last := fakeRoot(t)
	do(t, rt, tunnelReq{Method: "POST", URL: "/UserItems/" + vid + "/UserData", Body: `{"PlaybackPositionTicks":10}`})
	if last.Header.Get("X-Test-Body") != `{"PlaybackPositionTicks":10}` ||
		last.Header.Get("Content-Type") != "application/json" {
		t.Fatalf("forwarded body %q, type %q", last.Header.Get("X-Test-Body"), last.Header.Get("Content-Type"))
	}
	if status, _, _ := do(
		t,
		rt,
		tunnelReq{Method: "POST", URL: "/Items/" + vid + "/PlaybackInfo", Body: strings.Repeat("x", MaxBody)},
	); status != 200 ||
		len(last.Header.Get("X-Test-Body")) != MaxBody {
		t.Fatalf("body of exactly MaxBody: status %d, forwarded %d bytes", status, len(last.Header.Get("X-Test-Body")))
	}
	raw, _ := json.Marshal(
		tunnelReq{Method: "POST", URL: "/Items/" + vid + "/PlaybackInfo", Body: strings.Repeat("x", MaxBody+1)},
	)
	if status, _, _, err := run(rt, raw, Session{}); status != http.StatusRequestEntityTooLarge || err == nil {
		t.Fatalf("oversized body: status %d", status)
	}
}

// No token (or a token without its user) refuses instead of guessing a user.
func TestNoToken(t *testing.T) {
	rt, _ := fakeRoot(t)
	raw, _ := json.Marshal(tunnelReq{Method: "GET", URL: "/UserViews"})
	for _, c := range []struct{ key, user string }{{"", ""}, {key, ""}, {"", uid}} {
		rt.Jellyfin.SetKey(c.key, c.user)
		if status, _, _, _ := run(rt, raw, Session{}); status != http.StatusServiceUnavailable {
			t.Errorf("SetKey(%q, %q): status %d, want 503", c.key, c.user, status)
		}
	}
}

// The burst endpoint (#90) is served by the gateway itself: no Jellyfin call,
// works without a token, size defaults and is capped; other methods/paths don't hit it.
func TestBurst(t *testing.T) {
	rt, last := fakeRoot(t)
	rt.Jellyfin.SetKey("", "") // no Jellyfin token needed
	status, hdr, body := do(t, rt, tunnelReq{Method: "GET", URL: BurstPath})
	if status != 200 || len(body) != BurstDefault || hdr["Content-Length"] != fmt.Sprint(BurstDefault) ||
		last.URL != nil {
		t.Fatalf("default burst = %d, %d bytes, %v, jellyfin hit %v", status, len(body), hdr, last.URL)
	}
	for _, n := range []int{1000, 0} {
		if status, _, body := do(
			t,
			rt,
			tunnelReq{Method: "GET", URL: fmt.Sprintf("%s?size=%d", BurstPath, n)},
		); status != 200 ||
			len(body) != n {
			t.Fatalf("size=%d = %d, %d bytes", n, status, len(body))
		}
	}
	for _, rq := range []tunnelReq{
		{Method: "GET", URL: fmt.Sprintf("%s?size=%d", BurstPath, BurstMax+1)},
		{Method: "GET", URL: BurstPath + "?size=-1"},
		{Method: "GET", URL: BurstPath + "?size=lots"},
	} {
		raw, _ := json.Marshal(rq)
		if status, _, _, err := run(rt, raw, Session{}); status != http.StatusBadRequest || err == nil {
			t.Errorf("%s: status %d, want 400", rq.URL, status)
		}
	}
	// The largest burst is generated chunk by chunk, never allocated whole.
	raw, _ := json.Marshal(tunnelReq{Method: "GET", URL: fmt.Sprintf("%s?size=%d", BurstPath, BurstMax)})
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	_, _, big, err := run(rt, raw, Session{})
	if err != nil {
		t.Fatal(err)
	}
	n, _ := io.Copy(io.Discard, big)
	runtime.ReadMemStats(&after)
	if alloc := after.TotalAlloc - before.TotalAlloc; n != BurstMax || alloc > BurstMax/4 {
		t.Fatalf("size=%d burst = %d bytes, %d bytes allocated", BurstMax, n, alloc)
	}
	for _, rq := range []tunnelReq{{Method: "POST", URL: BurstPath}, {Method: "GET", URL: "/streamiq/%62urst"}} {
		raw, _ := json.Marshal(rq)
		if status, _, _, _ := run(rt, raw, Session{}); status == 200 {
			t.Errorf("%s %s: got 200", rq.Method, rq.URL)
		}
	}
}

// The gateway API (#146): /streamiq/* is answered by the gateway, never
// Jellyfin (any spelling of the prefix, any method), unknown paths are 404, a
// wrong method (HEAD included) 405 + Allow (#436), and status is built per request without a Jellyfin token.
func TestGatewayAPI(t *testing.T) {
	rt, last := fakeRoot(t)
	rt.Jellyfin.SetKey("", "")
	n := 0
	rt.API = NewRouter()
	rt.API.Handle("GET "+StatusPath, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n++
		JSON(w, http.StatusOK, map[string]any{"transcoding": "nvenc", "user": SessionOf(r).User})
	}))
	const things = "/streamiq/things"
	rt.API.Handle("POST "+things+"/{id}", http.NotFoundHandler())
	raw, _ := json.Marshal(tunnelReq{Method: "GET", URL: StatusPath})
	status, hdr, rc, err := run(rt, raw, Session{User: "u1"}) // built for the session's user (#242)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(rc)
	if status != 200 || hdr["Content-Type"] != "application/json" ||
		string(body) != `{"transcoding":"nvenc","user":"u1"}` ||
		n != 1 {
		t.Fatalf("status = %d %v %s (built %d times)", status, hdr, body, n)
	}
	rt.Jellyfin.SetKey(key, uid) // a token would let a forwarded request through: none may be
	for _, rq := range []tunnelReq{
		{Method: "GET", URL: "/streamiq/nope"},
		{Method: "GET", URL: "/streamiq"},
		{Method: "GET", URL: "/StreamIQ/status"},
		{Method: "GET", URL: "/streamiq/%73tatus"},
		{Method: "GET", URL: "/streamiq/../streamiq/status"},
		{Method: "GET", URL: "/streamiq//status"},
		{Method: "GET", URL: StatusPath + "/"},
		{Method: "POST", URL: things + "/"},
		{Method: "POST", URL: things + "/a/b"},
	} {
		raw, _ := json.Marshal(rq)
		if status, _, _, _ := run(rt, raw, Session{}); status != http.StatusNotFound {
			t.Errorf("%s %s: status %d, want 404", rq.Method, rq.URL, status)
		}
	}
	for _, c := range []struct{ method, url, allow string }{
		{"POST", StatusPath, "GET"},
		{"HEAD", StatusPath, "GET"}, // never served, never in Allow (the tunnel writer doesn't drop bodies)
		{"", StatusPath, "GET"},
		{"DELETE", StatusPath, "GET"},
		{"GET", things + "/a", "POST"}, // a {id} pattern
		{"HEAD", things + "/a", "POST"},
	} {
		raw, _ := json.Marshal(tunnelReq{Method: c.method, URL: c.url})
		status, hdr, body, _ := run(rt, raw, Session{})
		b, _ := io.ReadAll(body)
		if status != http.StatusMethodNotAllowed || hdr["Allow"] != c.allow || len(b) != 0 || len(hdr) != 1 {
			t.Errorf("%s %s: status %d %v %q, want 405 Allow: %s", c.method, c.url, status, hdr, b, c.allow)
		}
	}
	if last.URL != nil || n != 1 {
		t.Fatalf("jellyfin hit %v, status built %d times", last.URL, n)
	}
}

// run serves the request frame raw the way handleReq does (stream), with err
// set for a refusal (4xx/5xx).
func run(rt *Root, raw []byte, who Session) (int, map[string]string, io.ReadCloser, error) {
	status, hdr, body := stream(rt, raw, who)
	var err error
	if status >= 400 {
		err = fmt.Errorf("status %d", status)
	}
	return status, hdr, body, err
}

func do(t *testing.T, rt *Root, rq tunnelReq) (int, map[string]string, []byte) {
	t.Helper()
	raw, _ := json.Marshal(rq)
	status, hdr, body, err := run(rt, raw, Session{})
	if err != nil {
		t.Fatalf("proxy %s %s: %v", rq.Method, rq.URL, err)
	}
	defer body.Close()
	b, _ := io.ReadAll(body)
	return status, hdr, b
}

// An endpoint marked admin-only (#194) answers a household admin and refuses a
// member (or a session without a role) with 403; unmarked ones answer both.
func TestAdminOnly(t *testing.T) {
	rt, _ := fakeRoot(t)
	rt.API = NewRouter()
	rt.API.Handle(
		"GET "+StatusPath,
		http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { JSON(w, 200, map[string]any{}) }),
		AdminOnly,
	)
	call := func(role, method, path string) int {
		raw, _ := json.Marshal(tunnelReq{Method: method, URL: path})
		status, _, body, _ := run(rt, raw, Session{Role: role})
		if body != nil {
			body.Close()
		}
		return status
	}
	for _, c := range []struct {
		role, method, path string
		want               int
	}{
		{Admin, "GET", StatusPath, 200},
		{Member, "GET", StatusPath, http.StatusForbidden},
		{"", "GET", StatusPath, http.StatusForbidden},
		{Member, "GET", BurstPath + "?size=1", 200},
		{Admin, "GET", BurstPath + "?size=1", 200},
		{Member, "POST", StatusPath, http.StatusMethodNotAllowed}, // method before role (#436)
	} {
		if got := call(c.role, c.method, c.path); got != c.want {
			t.Errorf("%q %s %s: status %d, want %d", c.role, c.method, c.path, got, c.want)
		}
	}
}

// loopback keeps ICE on 127.0.0.1: a host firewall (Portmaster on Windows) drops
// UDP between the LAN or WSL host candidates of a test binary it doesn't know,
// so the connection never comes up (#1157).
func loopback() webrtc.SettingEngine {
	var se webrtc.SettingEngine
	se.SetIncludeLoopbackCandidate(true)
	se.SetIPFilter(func(ip net.IP) bool { return ip.IsLoopback() })
	se.SetNetworkTypes([]webrtc.NetworkType{webrtc.NetworkTypeUDP4})
	return se
}

// A response blocked on a full send buffer (the browser stopped reading) ends
// when its channel or connection does: the send loop returns, the upstream
// response is closed and the channel's slot is free again.
func TestBlockedStreamEndsOnClose(t *testing.T) {
	for name, end := range map[string]func(browser, gateway *webrtc.PeerConnection, d *webrtc.DataChannel){
		"browser closes the channel":    func(_, _ *webrtc.PeerConnection, d *webrtc.DataChannel) { d.Close() },
		"browser closes the connection": func(b, _ *webrtc.PeerConnection, _ *webrtc.DataChannel) { b.Close() },
		"gateway closes the connection": func(_, g *webrtc.PeerConnection, _ *webrtc.DataChannel) { g.Close() }, // sessions.Drop
	} {
		t.Run(name, func(t *testing.T) {
			upstreamDone := make(chan struct{})
			origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				defer close(upstreamDone)
				w.Header().Set("Content-Type", "video/mp2t")
				for buf := make([]byte, ChunkSize); r.Context().Err() == nil; {
					if _, err := w.Write(buf); err != nil { // endless: only a closed response body ends it
						return
					}
				}
			}))
			t.Cleanup(origin.Close)
			j := &Jellyfin{Client: http.DefaultClient, URL: origin.URL}
			j.SetKey(key, uid)

			// The browser takes at most 64 KB (+ the frame its stuck handler holds)
			// before its window closes, so the gateway's buffer, once past
			// 3/4 MaxBuffered, can't drain to the low-water mark again.
			se := loopback()
			se.SetSCTPMaxReceiveBufferSize(64 << 10)
			browser, _ := webrtc.NewAPI(webrtc.WithSettingEngine(se)).NewPeerConnection(webrtc.Configuration{})
			gateway, _ := webrtc.NewAPI(webrtc.WithSettingEngine(loopback())).NewPeerConnection(webrtc.Configuration{})
			hold := make(chan struct{})
			t.Cleanup(func() { close(hold); browser.Close(); gateway.Close() })
			slots := make(chan struct{}, MaxChannels)
			served := make(chan *webrtc.DataChannel, 1)
			gateway.OnDataChannel(func(d *webrtc.DataChannel) {
				Serve(d, &Root{Jellyfin: j}, Session{}, slots)
				served <- d
			})
			d, _ := browser.CreateDataChannel("req", nil)
			d.OnOpen(func() {
				if err := d.SendText(`{"method":"GET","url":"/Videos/` + vid + `/hls1/main/0.ts"}`); err != nil {
					t.Error(err)
				}
			})
			d.OnMessage(func(webrtc.DataChannelMessage) { <-hold }) // never reads on: the gateway's send buffer fills

			offer, _ := browser.CreateOffer(nil)
			gathered := webrtc.GatheringCompletePromise(browser)
			if err := browser.SetLocalDescription(offer); err != nil {
				t.Fatal(err)
			}
			<-gathered
			if err := gateway.SetRemoteDescription(*browser.LocalDescription()); err != nil {
				t.Fatal(err)
			}
			answer, _ := gateway.CreateAnswer(nil)
			gathered = webrtc.GatheringCompletePromise(gateway)
			if err := gateway.SetLocalDescription(answer); err != nil {
				t.Fatal(err)
			}
			<-gathered
			if err := browser.SetRemoteDescription(*gateway.LocalDescription()); err != nil {
				t.Fatal(err)
			}

			var gd *webrtc.DataChannel
			select {
			case gd = <-served:
			case <-time.After(30 * time.Second):
				t.Fatal("no data channel on the gateway")
			}
			// Past 3/4 MaxBuffered the sender is blocked, or blocks once it has
			// written past MaxBuffered: nothing wakes it from then on but a close.
			testwait.Until(t, 30*time.Second, func() bool {
				return gd.BufferedAmount() > MaxBuffered*3/4
			}, "sender never blocked")
			select {
			case <-upstreamDone:
				t.Fatal("upstream ended before the channel closed")
			default:
			}

			go end(browser, gateway, d)
			select {
			case <-upstreamDone:
			case <-time.After(30 * time.Second):
				t.Fatal("sender still blocked after the close: upstream response never closed")
			}
			testwait.Until(t, 10*time.Second, func() bool { return len(slots) == 0 }, "slot not given back")
		})
	}
}

// Each session's requests carry its user's own viewer token and userId (#195);
// a user without one gets the shared viewer. Each token is redacted.
func TestPerUserViewer(t *testing.T) {
	var auth, user string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		auth, user = r.Header.Get("Authorization"), r.URL.Query().Get("userId")
		w.Header().Set("Content-Type", "application/vnd.apple.mpegurl")
		_, tok, _ := strings.Cut(auth, `Token="`)
		_, _ = w.Write([]byte("sub.vtt?ApiKey=" + strings.TrimSuffix(tok, `"`)))
	}))
	t.Cleanup(srv.Close)
	j := &Jellyfin{Client: http.DefaultClient, URL: srv.URL, Viewer: func(u string) (string, string) {
		if u == "alice" {
			return "alicetoken", "alice-jf-id"
		}
		return "", ""
	}}
	j.SetKey(key, uid)
	raw, _ := json.Marshal(tunnelReq{Method: "GET", URL: "/Videos/" + vid + "/main.m3u8"})
	for _, c := range []struct{ user, tok, id string }{{"alice", "alicetoken", "alice-jf-id"}, {"bob", key, uid}, {"", key, uid}} {
		status, _, body, err := run(&Root{Jellyfin: j}, raw, Session{User: c.user})
		if err != nil || status != 200 {
			t.Fatalf("%s: %d %v", c.user, status, err)
		}
		b, _ := io.ReadAll(body)
		if auth != `MediaBrowser Token="`+c.tok+`"` || user != c.id || string(b) != "sub.vtt?ApiKey=redacted" {
			t.Fatalf("%s: forwarded %q userId %q, body %q", c.user, auth, user, b)
		}
	}
}

// The shared viewer is used unless the session has a user and Viewer gives that
// user a whole credential (key and id).
func TestCredForFallback(t *testing.T) {
	own := func(k, id string) func(string) (string, string) {
		return func(string) (string, string) { return k, id }
	}
	shared := cred{key, uid}
	for _, c := range []struct {
		name   string
		viewer func(string) (string, string)
		user   string
		want   cred
	}{
		{"no Viewer", nil, "alice", shared},
		{"no user", own("own", "own-id"), "", shared},
		{"no id", own("own", ""), "alice", shared},
		{"no key", own("", "own-id"), "alice", shared},
		{"own", own("own", "own-id"), "alice", cred{"own", "own-id"}},
	} {
		j := &Jellyfin{Viewer: c.viewer}
		j.SetKey(key, uid)
		if got := j.credFor(c.user); got != c.want {
			t.Errorf("%s: credFor = %+v, want %+v", c.name, got, c.want)
		}
	}
}

// redact buffers text up to maxText bytes: exactly maxText comes back whole,
// one byte more is refused.
func TestRedactLimit(t *testing.T) {
	for _, n := range []int{maxText, maxText + 1} {
		hdr := http.Header{"Content-Type": {"application/json"}}
		body, err := redact(hdr, io.NopCloser(bytes.NewReader(bytes.Repeat([]byte("a"), n))), key)
		if n > maxText {
			if err == nil {
				t.Errorf("%d bytes: not refused", n)
			}
			continue
		}
		if err != nil {
			t.Fatalf("%d bytes: %v", n, err)
		}
		if b, _ := io.ReadAll(body); len(b) != n {
			t.Errorf("%d bytes: got %d back", n, len(b))
		}
	}
}

// A body cut off upstream ends in an error frame, never the EOF frame that
// would pass it off as complete (#263). Its log lines carry the session (#1075), the
// request's method and path but never its query (#1106).
func TestCutOffBodyEndsInError(t *testing.T) {
	logs := testwait.Logs(t)
	origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "video/mp2t")
		w.Header().Set("Content-Length", "100000")
		_, _ = w.Write(make([]byte, 10000))
		w.(http.Flusher).Flush()
		c, _, _ := w.(http.Hijacker).Hijack() // drop the connection 90000 bytes short
		c.Close()
	}))
	t.Cleanup(origin.Close)
	j := &Jellyfin{Client: http.DefaultClient, URL: origin.URL}
	j.SetKey(key, uid)

	browser, _ := webrtc.NewPeerConnection(webrtc.Configuration{})
	gateway, _ := webrtc.NewPeerConnection(webrtc.Configuration{})
	t.Cleanup(func() { browser.Close(); gateway.Close() })
	gateway.OnDataChannel(
		func(d *webrtc.DataChannel) { Serve(d, &Root{Jellyfin: j}, Session{ID: "s1"}, make(chan struct{}, 1)) },
	)
	d, _ := browser.CreateDataChannel("req", nil)
	d.OnOpen(func() {
		frame := `{"method":"GET","url":"/Videos/` + vid + `/hls1/main/0.ts?api_key=secret-token"}`
		if err := d.SendText(frame); err != nil {
			t.Error(err)
		}
	})
	texts := make(chan string, 4)
	d.OnMessage(func(m webrtc.DataChannelMessage) {
		if m.IsString {
			texts <- string(m.Data)
		}
	})

	offer, _ := browser.CreateOffer(nil)
	gathered := webrtc.GatheringCompletePromise(browser)
	if err := browser.SetLocalDescription(offer); err != nil {
		t.Fatal(err)
	}
	<-gathered
	if err := gateway.SetRemoteDescription(*browser.LocalDescription()); err != nil {
		t.Fatal(err)
	}
	answer, _ := gateway.CreateAnswer(nil)
	gathered = webrtc.GatheringCompletePromise(gateway)
	if err := gateway.SetLocalDescription(answer); err != nil {
		t.Fatal(err)
	}
	<-gathered
	if err := browser.SetRemoteDescription(*gateway.LocalDescription()); err != nil {
		t.Fatal(err)
	}

	for i := 0; i < 2; i++ { // head, then the end frame
		select {
		case s := <-texts:
			if i == 0 && !strings.HasSuffix(s, `"status":200}`) {
				t.Fatalf("first frame = %s, want the 200 head", s)
			}
			if i == 1 && s != `{"error":"body cut off"}` {
				t.Fatalf("end frame = %s, want an error frame", s)
			}
		case <-time.After(30 * time.Second):
			t.Fatalf("frame %d never arrived", i)
		}
	}
	// Both lines are out before the end frame: the copy's error (an error line), then
	// the request line.
	out := logs()
	if strings.Contains(out, "secret-token") {
		t.Errorf("the query reached the log:\n%s", out)
	}
	req := "gateway: tunnel GET /Videos/" + vid + "/hls1/main/0.ts"
	var lines []map[string]any
	for l := range strings.Lines(out) {
		var rec map[string]any
		if json.Unmarshal([]byte(l), &rec) == nil && rec["session"] == "s1" {
			lines = append(lines, rec)
		}
	}
	if len(lines) != 2 || !strings.HasPrefix(lines[0]["msg"].(string), req+": ") {
		t.Fatalf("lines = %v, want the error line, then the request line", lines)
	}
	end := lines[1]
	want := regexp.MustCompile(`^` + regexp.QuoteMeta(req) + ` -> 200 \d+ ms 10000 B, body cut off$`)
	if !want.MatchString(end["msg"].(string)) || end["method"] != "GET" ||
		end["path"] != "/Videos/"+vid+"/hls1/main/0.ts" || end["status"] != 200.0 ||
		end["bytes"] != 10000.0 || end["ms"] == nil || lines[0]["path"] != end["path"] {
		t.Errorf("request line = %v", end)
	}
}

// frameWriter.Write reports every byte it sent, across ChunkSize frames (#520).
func TestFrameWriterCount(t *testing.T) {
	browser, _ := webrtc.NewPeerConnection(webrtc.Configuration{})
	gateway, _ := webrtc.NewPeerConnection(webrtc.Configuration{})
	t.Cleanup(func() { browser.Close(); gateway.Close() })
	opened := make(chan *webrtc.DataChannel, 1)
	gateway.OnDataChannel(func(d *webrtc.DataChannel) { d.OnOpen(func() { opened <- d }) })
	if _, err := browser.CreateDataChannel("req", nil); err != nil {
		t.Fatal(err)
	}

	offer, _ := browser.CreateOffer(nil)
	gathered := webrtc.GatheringCompletePromise(browser)
	if err := browser.SetLocalDescription(offer); err != nil {
		t.Fatal(err)
	}
	<-gathered
	if err := gateway.SetRemoteDescription(*browser.LocalDescription()); err != nil {
		t.Fatal(err)
	}
	answer, _ := gateway.CreateAnswer(nil)
	gathered = webrtc.GatheringCompletePromise(gateway)
	if err := gateway.SetLocalDescription(answer); err != nil {
		t.Fatal(err)
	}
	<-gathered
	if err := browser.SetRemoteDescription(*gateway.LocalDescription()); err != nil {
		t.Fatal(err)
	}

	var d *webrtc.DataChannel
	select {
	case d = <-opened:
	case <-time.After(30 * time.Second):
		t.Fatal("no data channel on the gateway")
	}
	w := &frameWriter{d: d, hdr: http.Header{}, wait: func() bool { return true }}
	if n, err := w.Write(make([]byte, 2*ChunkSize+5)); n != 2*ChunkSize+5 || err != nil {
		t.Fatalf("Write = %d, %v, want %d", n, err, 2*ChunkSize+5)
	}
}

func TestRoute(t *testing.T) {
	for who, want := range map[*Session]string{
		{}:                                      `{"route":"direct"}`, // no tunnel
		{Route: func() string { return "lan" }}: `{"route":"lan"}`,
	} {
		if s, _, reply, _ := Do(NewRouter(), *who, "GET", RoutePath, ""); s != 200 || reply != want {
			t.Errorf("GET %s = %d %q, want 200 %q", RoutePath, s, reply, want)
		}
	}
}
