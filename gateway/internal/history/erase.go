package history

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
)

// Erase drops a deleted account's watch history, from the files and the memory.
func (v *Views) Erase(user string) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := Rewrite(v.Store, func(r *View) bool { return r.UserID != user }); err != nil {
		return err
	}
	v.rows = slices.DeleteFunc(v.rows, func(r View) bool { return r.UserID == user })
	return nil
}

// Erase blanks a deleted account's userId on its tunnel lines: the lines stay,
// the tunnel history is the gateway's own record.
func (t *Tunnels) Erase(user string) error {
	return Rewrite(t.Store, func(r *Tunnel) bool {
		if r.UserID == user {
			r.UserID = ""
		}
		return true
	})
}

// Erase deletes a deleted account's problem reports, of any enrollment.
func (rs *Reports) Erase(user string) error {
	rs.mu.Lock()
	defer rs.mu.Unlock()
	files, err := filepath.Glob(filepath.Join(rs.Dir, "report-*.json"))
	if err != nil {
		return err
	}
	for _, f := range files {
		b, err := os.ReadFile(f)
		if err != nil {
			return err
		}
		var rep Report
		if json.Unmarshal(b, &rep) == nil && rep.UserID == user {
			if err := os.Remove(f); err != nil {
				return err
			}
		}
	}
	return nil
}
