package tags

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"
)

var day0 = time.Date(2026, 12, 1, 3, 0, 0, 0, time.UTC)

// jellyfinLacks answers Missing as a Jellyfin without the ids in lacks.
func jellyfinLacks(lacks ...string) Missing {
	return func(_ context.Context, ids []string) ([]string, error) {
		var gone []string
		for _, id := range ids {
			for _, l := range lacks {
				if id == l {
					gone = append(gone, id)
				}
			}
		}
		return gone, nil
	}
}

func sweep(t *testing.T, s *Store, at time.Time, m Missing) {
	t.Helper()
	if err := s.Sweep(context.Background(), at, m); err != nil {
		t.Fatal(err)
	}
}

func tagged(s *Store, id string) bool { _, ok := s.m[id]; return ok }

// A scan while the disk was offline: Jellyfin leaves item1 out for six days,
// then lists it again. Its tags stay, and its missing-since goes (also on disk).
func TestAnItemBackWithinGraceKeepsItsTags(t *testing.T) {
	dir := t.TempDir()
	rt := api(load(t, dir))
	put(t, rt, item1, `{"tags":["funny"]}`)
	sweep(t, load(t, dir), day0, jellyfinLacks(item1))
	s := load(t, dir) // a restart in between keeps the missing-since
	if !s.missing[item1].Equal(day0) {
		t.Fatalf("missing %v", s.missing)
	}
	sweep(t, s, day0.Add(Grace-time.Hour), jellyfinLacks(item1))
	sweep(t, s, day0.Add(Grace), jellyfinLacks())
	if s = load(t, dir); !tagged(s, item1) || len(s.missing) != 0 {
		t.Fatalf("tags %v, missing %v", s.m, s.missing)
	}
	sweep(t, s, day0.Add(2*Grace-time.Hour), jellyfinLacks(item1)) // gone again: the clock starts over
	if !tagged(s, item1) {
		t.Fatal("the old missing-since counted")
	}
}

// Deleted for good: after Grace its tags go, and a tag only it had leaves the list.
func TestAnItemMissingForGraceLosesItsTags(t *testing.T) {
	dir := t.TempDir()
	rt := api(load(t, dir))
	put(t, rt, item1, `{"tags":["gone","shared"]}`)
	put(t, rt, item2, `{"tags":["shared"]}`)
	s := load(t, dir)
	sweep(t, s, day0, jellyfinLacks(item1))
	sweep(t, s, day0.Add(Grace), jellyfinLacks(item1))
	s = load(t, dir)
	if tagged(s, item1) || !tagged(s, item2) || len(s.missing) != 0 {
		t.Fatalf("tags %v, missing %v", s.m, s.missing)
	}
	if got := list(t, api(s)); len(got) != 1 || got[0].Name != "shared" {
		t.Fatalf("list %+v", got)
	}
}

// Jellyfin not answering (unreachable, no admin) is no answer: nothing marked, nothing removed.
func TestNoAnswerChangesNothing(t *testing.T) {
	dir := t.TempDir()
	put(t, api(load(t, dir)), item1, `{"tags":["funny"]}`)
	s := load(t, dir)
	sweep(t, s, day0, jellyfinLacks(item1))
	down := func(context.Context, []string) ([]string, error) { return nil, errors.New("unreachable") }
	if err := s.Sweep(context.Background(), day0.Add(Grace), down); err == nil {
		t.Fatal("want the error")
	}
	if s = load(t, dir); !tagged(s, item1) || !s.missing[item1].Equal(day0) {
		t.Fatalf("tags %v, missing %v", s.m, s.missing)
	}
}

// An item untagged by hand while missing leaves the missing file on the next sweep;
// with no tags at all Jellyfin isn't asked.
func TestUntaggedWhileMissing(t *testing.T) {
	dir := t.TempDir()
	rt := api(load(t, dir))
	put(t, rt, item1, `{"tags":["funny"]}`)
	s := load(t, dir)
	sweep(t, s, day0, jellyfinLacks(item1))
	put(t, api(s), item1, `{"tags":[]}`)
	asked := false
	ask := func(context.Context, []string) ([]string, error) { asked = true; return nil, nil }
	sweep(t, s, day0.Add(time.Hour), ask)
	b, _ := os.ReadFile(filepath.Join(dir, MissingFile))
	if asked || string(b) != "{}" {
		t.Fatalf("asked %v, file %s", asked, b)
	}
}
