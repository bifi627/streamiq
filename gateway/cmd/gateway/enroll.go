package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/spf13/cobra"

	"streamiq/gateway/internal/atomicfile"
	"streamiq/gateway/internal/onboarding"
)

// enrollCmd joins this gateway to a household without the installer: a binary
// downloaded by hand, or an installed gateway removed in the web app.
func enrollCmd(ctx context.Context, exe string) *cobra.Command {
	c := &cobra.Command{
		Use: "enroll <token>", GroupID: "gateway", Args: args(cobra.ExactArgs(1)), ValidArgsFunction: noFiles,
		Short: "Add this gateway with an enrollment token",
		Long: `Add this gateway with an enrollment token (web app → Add gateway): a binary
downloaded by hand, or a gateway removed in the web app. Replaces the stored
credential only once the token is accepted. It is a new gateway to the web app:
each browser compares a pairing code again. --api is saved to gateway.env next to
the binary. Refuses while the gateway runs.`,
		Example: "  gateway enroll --api https://streamiq.example -- 3f9c…",
	}
	api := c.Flags().String("api", "", "the StreamIQ URL (default: STREAMIQ_API_URL)")
	c.RunE = func(_ *cobra.Command, a []string) error { return enroll(ctx, exe, *api, a[0]) }
	return c
}

// enroll spends token against api (else STREAMIQ_API_URL) and, with --api, saves
// the URL to gateway.env so a later start finds it.
func enroll(ctx context.Context, exe, api, token string) error {
	if err := notRunning(); err != nil {
		return err
	}
	flag := api != ""
	if !flag {
		api = os.Getenv("STREAMIQ_API_URL")
	}
	api = strings.TrimRight(api, "/")
	if api == "" {
		return errors.New("no StreamIQ URL: pass --api (the command from web app → Add gateway has it)")
	}
	st, err := onboarding.Enroll(ctx, stateDir(), api, token)
	if err != nil {
		return err
	}
	fmt.Printf("Gateway %q is enrolled.\n", st.Name)
	if flag {
		envFile := filepath.Join(filepath.Dir(exe), "gateway.env")
		if err := setEnvLine(envFile, "STREAMIQ_API_URL", api); err != nil {
			fmt.Printf("Couldn't save the URL to %s (%v): set STREAMIQ_API_URL=%s yourself.\n", envFile, err, api)
		}
	}
	fmt.Println("Start it: gateway service install, or gateway run.")
	return nil
}

// setEnvLine sets key=val in the env file at path: replaces its line, else appends
// one (creating the file).
func setEnvLine(path, key, val string) error {
	b, err := os.ReadFile(path)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	var lines []string
	if len(b) > 0 {
		lines = strings.Split(strings.TrimRight(string(b), "\r\n"), "\n")
	}
	i := slices.IndexFunc(lines, func(l string) bool {
		k, _, ok := strings.Cut(strings.TrimSpace(l), "=")
		return ok && strings.TrimSpace(k) == key
	})
	if i < 0 {
		lines, i = append(lines, ""), len(lines)
	}
	lines[i] = key + "=" + val
	return atomicfile.Write(path, []byte(strings.Join(lines, "\n")+"\n"), 0o600)
}
