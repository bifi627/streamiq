// gateway service install / uninstall.

package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"

	"streamiq/gateway/internal/onboarding"
	"streamiq/gateway/internal/service"
)

// serviceInstall enrolls first if needed (a scheduled task or unit doesn't
// inherit the installer's env, so the token is spent here and never stored),
// then installs and starts the logon task (Linux: the systemd unit, as root).
func serviceInstall(ctx context.Context, exe string) error {
	if !service.Supported() {
		return service.ErrUnsupported
	}
	api := strings.TrimRight(os.Getenv("STREAMIQ_API_URL"), "/")
	st, err := onboarding.LoadOrEnroll(ctx, stateDir(), api, os.Getenv("STREAMIQ_ENROLL_TOKEN"))
	if err != nil {
		return err
	}
	if runtime.GOOS == "windows" {
		if err := service.Install(exe); err != nil {
			return err
		}
		fmt.Printf(
			"Gateway %q runs now and at every logon, in its own console window (task %s).\n",
			st.Name,
			service.Task(exe),
		)
		return nil
	}
	if sudo, err := asRoot(exe, "service", "install"); sudo {
		return err
	}
	if _, err := service.Owner(filepath.Dir(exe)); err != nil { // before the gateway stops
		return err
	}
	if service.Installed(exe) {
		_ = service.Stop(exe) // best effort: this replaces the unit, and waitStopped checks
	}
	endProcess(exe) // the copy install.sh started with nohup
	if err := waitStopped(); err != nil {
		return err
	}
	if err := service.Install(exe); err != nil {
		return err
	}
	fmt.Printf("Gateway %q runs now and at every boot (systemd unit %s; log: journalctl -u %[2]s, and gateway.log).\n",
		st.Name, service.Task(exe))
	return nil
}

// serviceUninstall is `gateway service uninstall`.
func serviceUninstall(exe string) error {
	if !service.Installed(exe) { // before sudo asks for a password
		return service.Uninstall(exe)
	}
	if sudo, err := asRoot(exe, "service", "uninstall"); sudo {
		return err
	}
	if err := service.Uninstall(exe); err != nil {
		return err
	}
	fmt.Println("Removed the service and stopped the gateway. state/ and gateway.env are kept.")
	return nil
}

// asRoot re-runs this command under sudo when it isn't root on Linux (a
// systemd system unit needs it); sudo says whether it did.
func asRoot(exe string, args ...string) (sudo bool, err error) {
	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		return false, nil
	}
	// root runs exe: nobody else may be able to replace it
	for _, p := range []string{filepath.Dir(exe), exe} {
		if fi, err := os.Stat(p); err != nil || fi.Mode().Perm()&0o022 != 0 {
			return true, fmt.Errorf("%s is writable by others (or missing): chmod go-w it first", p)
		}
	}
	c := exec.Command("sudo", append([]string{exe}, args...)...)
	c.Stdin, c.Stdout, c.Stderr = os.Stdin, os.Stdout, os.Stderr
	if err := c.Run(); err != nil {
		var exit *exec.ExitError
		if errors.As(err, &exit) {
			return true, fmt.Errorf("sudo %s %s: %w", exe, strings.Join(args, " "), err) // it printed why
		}
		return true, fmt.Errorf("%w: run it as root: sudo %s %s", err, exe, strings.Join(args, " "))
	}
	return true, nil
}
