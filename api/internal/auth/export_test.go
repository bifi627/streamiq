package auth

import "context"

// Provision is provision, for the test of a token whose account Firebase no longer has.
func (a *Auth) Provision(ctx context.Context, uid string) (string, error) {
	return a.provision(ctx, uid)
}
