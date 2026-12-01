package jellyfin

import (
	"context"
	"slices"
	"strings"
)

// idsPerCall keeps /Items?ids= well inside URL length limits (37 characters an id).
const idsPerCall = 100

// Missing returns the ids of ids that Jellyfin doesn't have, asked as the
// gateway's own admin (managed or BYO): a viewer's answer leaves out what its
// folders don't show. An error (no admin, refused, unreachable) answers nothing.
func (s *Setup) Missing(ctx context.Context, ids []string) ([]string, error) {
	have := map[string]bool{}
	err := s.signedIn(ctx, false, func(admin string) error {
		for part := range slices.Chunk(ids, idsPerCall) {
			var out struct {
				Items []struct {
					ID string `json:"Id"`
				}
			}
			if err := s.call(ctx, "GET", "/Items?ids="+strings.Join(part, ","), admin, "", &out); err != nil {
				return err
			}
			for _, it := range out.Items {
				have[normID(it.ID)] = true
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	var gone []string
	for _, id := range ids {
		if !have[normID(id)] {
			gone = append(gone, id)
		}
	}
	return gone, nil
}

// normID: Jellyfin answers ids without dashes; a stored id may have them.
func normID(id string) string { return strings.ToLower(strings.ReplaceAll(id, "-", "")) }
