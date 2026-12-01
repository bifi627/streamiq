package tags

import (
	"context"
	"log/slog"
	"maps"
	"path/filepath"
	"slices"
	"time"

	"streamiq/gateway/internal/atomicfile"
)

// MissingFile is the sweep's state: a tagged item id Jellyfin didn't list → since when.
const MissingFile = "tags-missing.json"

// Grace is how long Jellyfin may leave a tagged item out before its tags go: a
// library scanned while its disk was offline drops items and brings them back
// with the same ids on the next scan.
const Grace = 7 * 24 * time.Hour

// sweepEvery: once a day, and once at start (a gateway on a PC that sleeps at night may never run a day).
const sweepEvery = 24 * time.Hour

// Missing returns which of ids Jellyfin doesn't have (jellyfin.Setup.Missing).
type Missing func(ctx context.Context, ids []string) ([]string, error)

// Run sweeps a minute after start (Jellyfin is still starting before), then every sweepEvery.
func (s *Store) Run(ctx context.Context, missing Missing) {
	wait := time.Minute
	for {
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
		wait = sweepEvery
		if err := s.Sweep(ctx, time.Now().UTC(), missing); err != nil {
			slog.Warn("gateway: tag check skipped", "err", err)
		}
	}
}

// Sweep asks Jellyfin for every tagged item: one it lists again is no longer
// missing, one missing for Grace loses its tags. Jellyfin not answering changes nothing.
func (s *Store) Sweep(ctx context.Context, now time.Time, missing Missing) error {
	s.mu.Lock()
	ids := slices.Sorted(maps.Keys(s.m))
	s.mu.Unlock()
	var gone []string
	if len(ids) > 0 {
		var err error
		if gone, err = missing(ctx, ids); err != nil {
			return err
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	m, since := maps.Clone(s.m), map[string]time.Time{}
	for _, id := range gone {
		if _, tagged := m[id]; !tagged { // untagged meanwhile
			continue
		}
		t, ok := s.missing[id]
		if !ok {
			t = now
		}
		if now.Sub(t) >= Grace {
			delete(m, id)
			slog.Info("gateway: tags removed from an item Jellyfin no longer has", "item", id, "missing_since", t)
		} else {
			since[id] = t
		}
	}
	return s.commit(m, since)
}

// commit saves what changed, tags first: a crash in between only keeps a
// missing-since a later sweep drops. Under s.mu.
func (s *Store) commit(m map[string][]string, since map[string]time.Time) error {
	if len(m) != len(s.m) {
		if err := save(s.path, m); err != nil {
			return err
		}
		s.m = m
	}
	if maps.EqualFunc(since, s.missing, time.Time.Equal) {
		return nil
	}
	if err := atomicfile.Save(filepath.Join(filepath.Dir(s.path), MissingFile), since, 0o600); err != nil {
		return err
	}
	s.missing = since
	return nil
}
