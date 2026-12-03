package onboarding

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"streamiq/api/internal/auth"
	"streamiq/api/internal/db"
)

// EnrollmentToken is POST /api/gateways/enrollment-tokens' answer: the token and the
// commands that carry it: the installer, or `gateway enroll` for a gateway binary already there.
type EnrollmentToken struct {
	Token                    string    `json:"token"`
	ExpiresAt                time.Time `json:"expiresAt"`
	InstallCommand           string    `json:"installCommand"`
	InstallCommandPowershell string    `json:"installCommandPowershell"`
	EnrollCommand            string    `json:"enrollCommand"`
	EnrollCommandPowershell  string    `json:"enrollCommandPowershell"`
}

const releases = "https://github.com/bifi627/streamiq/releases/latest/download"

// createToken is "Add gateway": an admin's one-time enrollment token for the household.
func createToken(w http.ResponseWriter, r *http.Request, c auth.Caller, d *db.DB, in Install) {
	if c.Role != "admin" {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	t := EnrollmentToken{Token: newSecret(16)} // 128 bit
	err := d.InTenant(r.Context(), c.Tenant, func(tx pgx.Tx) error {
		return tx.QueryRow(r.Context(), `INSERT INTO enrollment_tokens (id, tenant_id, token_hash, expires_at)
			VALUES (uuidv7(), $1, $2, now() + $3::interval) RETURNING expires_at`,
			c.Tenant, auth.HashSecret(t.Token), TokenLifetime).Scan(&t.ExpiresAt)
	})
	t.ExpiresAt = t.ExpiresAt.UTC()
	if err != nil {
		http.Error(w, "", http.StatusInternalServerError)
		return
	}
	in.commands(&t, apiURL(r, in.PublicURL))
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(t)
}

// commands: in development, run from source in gateway/; elsewhere the released binary
// through the install script (GitHub Releases; it also updates later), or the binary
// itself, run in its folder.
func (in Install) commands(t *EnrollmentToken, api string) {
	vars := "STREAMIQ_API_URL=" + api + " STREAMIQ_ENROLL_TOKEN=" + t.Token
	psVars := "$env:STREAMIQ_API_URL='" + api + "'; $env:STREAMIQ_ENROLL_TOKEN='" + t.Token + "';"
	enroll := " enroll --api " + api + " -- " + t.Token // -- : a base64url token may start with -
	if in.Dev {
		t.InstallCommand, t.InstallCommandPowershell = vars+" go run ./cmd/gateway", psVars+" go run ./cmd/gateway"
		t.EnrollCommand, t.EnrollCommandPowershell = "go run ./cmd/gateway"+enroll, "go run ./cmd/gateway"+enroll
		return
	}
	t.InstallCommand = "curl -fsSL " + releases + "/install.sh | " + vars + " sh"
	t.InstallCommandPowershell = psVars + " irm " + releases + "/install.ps1 | iex"
	t.EnrollCommand, t.EnrollCommandPowershell = "./gateway"+enroll, `.\gateway.exe`+enroll
}

// apiURL is public when set, else the URL the request came in on: https behind a
// TLS-terminating proxy (Railway's sets X-Forwarded-Proto).
func apiURL(r *http.Request, public string) string {
	if public != "" {
		return strings.TrimRight(public, "/")
	}
	scheme := "http"
	if r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https" {
		scheme = "https"
	}
	return scheme + "://" + r.Host
}
