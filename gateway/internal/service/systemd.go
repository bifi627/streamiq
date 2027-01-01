package service

import (
	"bytes"
	"fmt"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"strconv"
	"strings"

	"streamiq/gateway/internal/atomicfile"
)

// systemd reports whether systemd runs this machine (what sd_booted checks).
func systemd() bool { return exists("/run/systemd/system") }

func exists(path string) bool { _, err := os.Stat(path); return err == nil }

// UnitPath is exe's system unit file.
func UnitPath(exe string) string { return "/etc/systemd/system/" + Task(exe) + ".service" }

// installUnit writes exe's unit and starts it; it needs root (the CLI re-runs
// itself under sudo). The gateway runs as the install dir's owner, never root.
func installUnit(exe string) error {
	dir := filepath.Dir(exe)
	owner, err := Owner(dir)
	if err != nil {
		return err
	}
	// a unit file is world-readable, as systemd expects
	if err := atomicfile.Write(UnitPath(exe), []byte(Unit(owner, exe, dir)), 0o644); err != nil {
		return err
	}
	if err := systemctl("daemon-reload"); err != nil {
		return err
	}
	_ = Stop(exe) // a reinstall: enable --now doesn't restart a running unit; best effort
	return systemctl("enable", "--now", Task(exe))
}

// uninstallUnit stops and removes exe's unit; it needs root, as installUnit.
func uninstallUnit(exe string) error {
	if err := systemctl("disable", "--now", Task(exe)); err != nil {
		return err
	}
	if err := os.Remove(UnitPath(exe)); err != nil {
		return err
	}
	return systemctl("daemon-reload")
}

// Owner is the user name owning dir: who the unit runs the gateway as. Root is
// refused: the gateway never runs as root. Under sudo dir must be the sudoer's:
// root runs this binary and its gateway.env, so whoever can change them could
// otherwise run code as root.
func Owner(dir string) (string, error) {
	fi, err := os.Stat(dir)
	if err != nil {
		return "", err
	}
	id, ok := uid(fi)
	if !ok || id == 0 {
		return "", fmt.Errorf(
			"%s belongs to root: install the gateway as a normal user (the service runs it as the install dir's owner)",
			dir,
		)
	}
	n := strconv.FormatUint(uint64(id), 10)
	if sudoer := os.Getenv("SUDO_UID"); sudoer != "" && sudoer != n {
		return "", fmt.Errorf("%s belongs to another user (uid %s): run it as that user", dir, n)
	}
	if u, err := user.LookupId(n); err == nil {
		return u.Username, nil
	}
	return n, nil // User= takes a numeric uid too
}

// Unit is the systemd unit running exe from dir as user. GODEBUG= clears what
// the host sets for every service: UGOS sets GODEBUG=tlskyber=0, which our Go
// refuses at startup ("removed GODEBUG"). RequiresMountsFor: the install dir is
// often on a data volume mounted after boot (a NAS). Restart=on-failure: a
// stop by the CLI (SIGTERM) is a clean exit, a crash restarts.
func Unit(user, exe, dir string) string {
	return `[Unit]
Description=StreamIQ gateway (gateway service uninstall removes it)
Wants=network-online.target
After=network-online.target docker.service
RequiresMountsFor=` + quote(dir) + `

[Service]
Type=exec
User=` + user + `
WorkingDirectory=` + escape(dir) + `
Environment=GODEBUG=
ExecStart=` + quote(exe) + ` run
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
`
}

// escape doubles % (systemd's specifier character) and backslashes.
func escape(s string) string {
	return strings.NewReplacer(`%`, `%%`, `\`, `\\`).Replace(s)
}

// quote is s as one systemd word: a path with spaces stays one argument.
func quote(s string) string { return `"` + strings.ReplaceAll(escape(s), `"`, `\"`) + `"` }

// systemctl runs systemctl, under sudo when this process isn't root (gateway
// update restarting the unit as the install dir's owner).
func systemctl(args ...string) error {
	c := exec.Command("systemctl", args...)
	if os.Geteuid() != 0 {
		c = exec.Command("sudo", append([]string{"systemctl"}, args...)...)
	}
	var stderr bytes.Buffer
	c.Stdin, c.Stderr = os.Stdin, &stderr // sudo may ask for the password
	if err := c.Run(); err != nil {
		return fmt.Errorf("systemctl %s: %w: %s", strings.Join(args, " "), err, bytes.TrimSpace(stderr.Bytes()))
	}
	return nil
}
