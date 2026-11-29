package invites

import (
	"crypto/rand"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"streamiq/api/internal/auth"
	"streamiq/api/internal/db"
)

// No 0/O, 1/I: read off a TV across the room. 32 letters = 5 bits each, 40 bits a code.
const codeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

// JoinCode is POST /api/join-codes' answer: the code goes back this once, unformatted.
type JoinCode struct {
	Code      string    `json:"code"`
	ExpiresAt time.Time `json:"expiresAt"`
}

func newCode() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	for i := range b {
		b[i] = codeAlphabet[b[i]&31]
	}
	return string(b)
}

// normalCode is how a typed code is matched: upper case, without the dash or spaces.
func normalCode(s string) string {
	return strings.Map(func(r rune) rune {
		if r == '-' || r == ' ' {
			return -1
		}
		return r
	}, strings.ToUpper(s))
}

// code is the request body's code, normalized ("" when none); ok false for a body that isn't JSON.
func code(w http.ResponseWriter, r *http.Request) (string, bool) {
	var rq struct{ Code string }
	err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&rq)
	return normalCode(rq.Code), err == nil
}

// createCode: the caller's new join code, in a household or not; it replaces the last one.
func createCode(w http.ResponseWriter, r *http.Request, c auth.Caller, d *db.DB) {
	out := JoinCode{Code: newCode()}
	err := d.NoTenant().QueryRow(r.Context(), `SELECT create_join_code($1, $2)`,
		c.User, auth.HashSecret(out.Code)).Scan(&out.ExpiresAt)
	writeJSON(w, out, err)
}
