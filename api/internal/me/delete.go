package me

import (
	"context"
	"errors"
	"log"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"

	"streamiq/api/internal/auth"
	"streamiq/api/internal/db"
)

var errOnlyAdmin = errors.New("only admin of a household with other members")

// remove: the user deletes their account (delete_account,
// api/migrations/0015_delete_account.sql). The Firebase account goes inside the
// transaction, before its commit: a failed commit leaves a users row the same ID token
// retries on, never a Firebase account without one. The 409 is "a household always
// keeps an admin"; the web app has the text.
func remove(w http.ResponseWriter, r *http.Request, c auth.Caller, a *auth.Auth, d *db.DB,
	closeSockets func(gatewayID string),
) {
	// Not the request's context: a client gone after the Firebase delete must not roll back the commit.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 30*time.Second)
	defer cancel()
	var gateways []string
	err := pgx.BeginFunc(ctx, d.NoTenant(), func(tx pgx.Tx) error {
		if err := tx.QueryRow(ctx, `SELECT delete_account($1)::text[]`, c.User).Scan(&gateways); err != nil {
			return err
		}
		if gateways == nil {
			return errOnlyAdmin
		}
		return a.DeleteFirebaseUser(ctx, c.UID)
	})
	switch {
	case errors.Is(err, errOnlyAdmin):
		w.WriteHeader(http.StatusConflict)
	case err != nil:
		log.Printf("delete account %s: %v", c.User, err)
		http.Error(w, "", http.StatusInternalServerError)
	default:
		for _, g := range gateways {
			closeSockets(g)
		}
		w.WriteHeader(http.StatusNoContent)
	}
}
