//go:build !windows

package service

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// A refused sudo (or systemctl as root) is Stop's error, with what it printed.
func TestStopReportsFailure(t *testing.T) {
	bin := t.TempDir()
	for _, name := range []string{"sudo", "systemctl"} {
		script := "#!/bin/sh\necho 'sudo: 3 incorrect password attempts' >&2\nexit 1\n"
		if err := os.WriteFile(filepath.Join(bin, name), []byte(script), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("PATH", bin)
	err := Stop("/home/jo/streamiq/gateway")
	if err == nil {
		t.Fatal("a failed systemctl stop is no error")
	}
	for _, want := range []string{"systemctl stop streamiq-gateway", "3 incorrect password attempts"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("err = %v, want it to include %q", err, want)
		}
	}
}
