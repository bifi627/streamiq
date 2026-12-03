package jellyfin

import (
	"context"
	"testing"
)

// A deleted account's viewer goes from Jellyfin and the stored ones; another user's
// stays. One whose token was dropped is still found by name; a second delete is a no-op.
func TestDeleteViewer(t *testing.T) {
	f, srv := newFake(t, false)
	var got [2]string
	s := newSetup(t, srv.URL, &got)
	ctx := context.Background()
	s.poll(ctx)
	s.poll(ctx)
	s.EnsureViewer(ctx, alice)
	s.EnsureViewer(ctx, bob)
	mine(t, f, s, alice)
	if err := s.DeleteViewer(ctx, alice); err != nil {
		t.Fatal(err)
	}
	f.mu.Lock()
	_, inJellyfin := f.users["streamiq-"+alice]
	_, bobsThere := f.users["streamiq-"+bob]
	f.mu.Unlock()
	if tok, _ := s.ViewerFor(alice); tok != "" || inJellyfin || !bobsThere {
		t.Fatalf("alice stored %v, in Jellyfin %v; bob's there %v", tok != "", inJellyfin, bobsThere)
	}
	if err := s.DeleteViewer(ctx, alice); err != nil {
		t.Fatalf("again: %v", err)
	}

	c := s.creds // bob's token dropped (a refused sign-in), his Jellyfin user still there
	delete(c.Users, bob)
	if err := s.save(c); err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteViewer(ctx, bob); err != nil {
		t.Fatal(err)
	}
	f.mu.Lock()
	_, bobsThere = f.users["streamiq-"+bob]
	f.mu.Unlock()
	if bobsThere {
		t.Fatal("bob's Jellyfin user stays")
	}
	if err := s.DeleteViewer(ctx, "../x"); err == nil {
		t.Fatal("a bad user id went through")
	}
}

// While Jellyfin refuses the gateway's admin, nothing signs in: an error, asked again later.
func TestDeleteViewerWhileRefused(t *testing.T) {
	f, srv := newFake(t, false)
	var got [2]string
	s := newSetup(t, srv.URL, &got)
	ctx := context.Background()
	s.poll(ctx)
	s.poll(ctx)
	s.mu.Lock()
	s.refused = true
	s.mu.Unlock()
	f.mu.Lock()
	before := f.signIns
	f.mu.Unlock()
	if err := s.DeleteViewer(ctx, alice); err == nil {
		t.Fatal("no error while refused")
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.signIns != before {
		t.Fatal("signed in while refused")
	}
}

// A refused admin sign-in marks the admin refused: the next asks don't sign in again
// (Jellyfin locks users out after failed sign-ins).
func TestDeleteViewerStopsAfterARefusedSignIn(t *testing.T) {
	f, srv := newFake(t, false)
	var got [2]string
	s := newSetup(t, srv.URL, &got)
	ctx := context.Background()
	s.poll(ctx)
	s.poll(ctx)
	f.mu.Lock()
	f.users["streamiq"].pw = "changed"
	before := f.signIns
	f.mu.Unlock()
	for range 3 {
		if err := s.DeleteViewer(ctx, alice); err == nil {
			t.Fatal("no error with a refused admin")
		}
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if n := f.signIns - before; n != 1 {
		t.Fatalf("%d sign-ins, want 1", n)
	}
}
