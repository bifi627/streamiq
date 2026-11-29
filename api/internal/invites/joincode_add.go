package invites

import (
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"streamiq/api/internal/auth"
	"streamiq/api/internal/db"
)

// CodePreview is POST /api/join-codes/preview's answer: whom the code would add.
type CodePreview struct {
	// Name is the account's alias, else its email, as Members shows it; null: Firebase unreachable.
	Name   *string `json:"name"`
	Member bool    `json:"member"`
}

// previewCode: for an admin of the request's household; an unknown, used or expired code is a 404.
func previewCode(w http.ResponseWriter, r *http.Request, c auth.Caller, d *db.DB, a *auth.Auth) {
	k, ok := code(w, r)
	switch {
	case !ok:
		w.WriteHeader(http.StatusBadRequest)
		return
	case c.Role != "admin":
		w.WriteHeader(http.StatusForbidden)
		return
	}
	var user, uid string
	var out CodePreview
	err := d.InTenant(r.Context(), c.Tenant, func(tx pgx.Tx) error {
		return tx.QueryRow(r.Context(), `SELECT j.user_id::text, j.firebase_uid,
			EXISTS (SELECT FROM memberships m WHERE m.user_id = j.user_id)
			FROM join_code_user($1) j`, auth.HashSecret(k)).Scan(&user, &uid, &out.Member)
	})
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		w.WriteHeader(http.StatusNotFound)
		return
	case err != nil:
		http.Error(w, "", http.StatusInternalServerError)
		return
	}
	out.Name = a.Profiles(r.Context(), []string{uid})[uid].Name()
	writeJSON(w, out, nil)
}

// addByCode spends the code and makes its user a member of the request's household (admins
// only). Already a member: 409, and the code isn't spent (the insert's failure rolls it back).
func addByCode(w http.ResponseWriter, r *http.Request, c auth.Caller, d *db.DB) {
	k, ok := code(w, r)
	switch {
	case !ok:
		w.WriteHeader(http.StatusBadRequest)
		return
	case c.Role != "admin":
		w.WriteHeader(http.StatusForbidden)
		return
	}
	added := false
	err := d.InTenant(r.Context(), c.Tenant, func(tx pgx.Tx) error {
		tag, e := tx.Exec(r.Context(), `INSERT INTO memberships (tenant_id, user_id, role)
			SELECT $1, u, 'member' FROM claim_join_code($2) u WHERE u IS NOT NULL`, c.Tenant, auth.HashSecret(k))
		added = tag.RowsAffected() == 1
		return e
	})
	var pg *pgconn.PgError
	switch {
	case err == nil && !added: // unknown, used or expired
		w.WriteHeader(http.StatusNotFound)
	case errors.As(err, &pg) && pg.Code == "23505":
		w.WriteHeader(http.StatusConflict)
	case err != nil:
		http.Error(w, "", http.StatusInternalServerError)
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}
