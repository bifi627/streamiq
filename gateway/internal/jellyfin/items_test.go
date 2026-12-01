package jellyfin

import (
	"context"
	"fmt"
	"slices"
	"testing"
)

// Missing asks as the gateway's admin, in parts of idsPerCall, and matches an
// id stored with dashes to Jellyfin's dashless one; no admin or a failed call is
// an error, never an answer (the tag sweep would take it as "everything gone").
func TestMissing(t *testing.T) {
	f, srv := newFake(t, false)
	var got [2]string
	s := newSetup(t, srv.URL, &got)
	ctx := context.Background()
	if _, err := s.Missing(ctx, []string{"a"}); err == nil {
		t.Fatal("no admin yet: want an error")
	}
	s.poll(ctx)
	if gone, err := s.Missing(ctx, []string{"a"}); err == nil {
		t.Fatalf("/Items fails: want an error, got %v", gone)
	}
	const dashless = "0123456789abcdef0123456789abcdef"
	ids := []string{"01234567-89AB-CDEF-0123-456789abcdef"}
	f.mu.Lock()
	f.items = map[string]bool{dashless: true}
	for i := range idsPerCall + 1 {
		id := fmt.Sprintf("%032x", i)
		ids = append(ids, id)
		f.items[id] = i != 7
	}
	f.mu.Unlock()
	gone, err := s.Missing(ctx, ids)
	if want := []string{fmt.Sprintf("%032x", 7)}; err != nil || !slices.Equal(gone, want) {
		t.Fatalf("Missing = %v, %v; want %v", gone, err, want)
	}
	if f.itemCalls != 2 {
		t.Fatalf("%d calls for %d ids", f.itemCalls, len(ids))
	}
}
