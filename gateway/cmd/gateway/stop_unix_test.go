//go:build !windows

package main

import (
	"errors"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"streamiq/gateway/internal/service"
)

// TestHelperSleep is the stand-in process startAs runs, not a test.
func TestHelperSleep(*testing.T) {
	if os.Getenv("STREAMIQ_TEST_SLEEP") == "1" {
		time.Sleep(time.Minute) //nolint:forbidigo // a process for the test to kill, not a wait
	}
}

// startAs runs this test binary copied to dir/name, sleeping in TestHelperSleep
// (not a copied sleep: a multicall coreutils exits under another name), with
// arguments so install.sh's pkill pattern (full path, no arguments) can't match it.
func startAs(t *testing.T, dir, name string) (*exec.Cmd, <-chan struct{}) {
	t.Helper()
	self, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(self)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, name), b, 0o700); err != nil {
		t.Fatal(err)
	}
	c := exec.Command("./"+name, "-test.run=^TestHelperSleep$")
	c.Dir, c.Env = dir, append(os.Environ(), "STREAMIQ_TEST_SLEEP=1")
	if err := c.Start(); err != nil {
		t.Fatal(err)
	}
	done := make(chan struct{}) // closed when it exits: Wait only here (it isn't safe twice at once)
	go func() { _ = c.Wait(); close(done) }()
	t.Cleanup(func() { _ = c.Process.Kill(); <-done })
	if exited(done, 200*time.Millisecond) {
		t.Fatal("the stand-in exited on its own")
	}
	return c, done
}

func exited(done <-chan struct{}, within time.Duration) bool {
	select {
	case <-done:
		return true
	case <-time.After(within):
		return false
	}
}

func TestStopGatewayByPidFile(t *testing.T) {
	dir := t.TempDir()
	exe := filepath.Join(dir, "gateway")
	c, done := startAs(t, dir, "gateway")
	if err := os.WriteFile(exe+".pid", []byte(strconv.Itoa(c.Process.Pid)), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := stopGateway(exe, false); err != nil {
		t.Fatal(err)
	}
	if !exited(done, 5*time.Second) {
		t.Fatal("a gateway started as ./gateway with arguments still runs")
	}
}

func TestStopGatewayStalePidFile(t *testing.T) {
	dir := t.TempDir()
	exe := filepath.Join(dir, "gateway")
	c, done := startAs(t, dir, "other") // the pid now belongs to another program
	if err := os.WriteFile(exe+".pid", []byte(strconv.Itoa(c.Process.Pid)), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := stopGateway(exe, false); err != nil {
		t.Fatal(err)
	}
	if exited(done, time.Second) {
		t.Fatal("killed a process that isn't a gateway")
	}
	if _, ok := gatewayPid(exe); ok {
		t.Fatal("gatewayPid names a process that isn't a gateway")
	}
}

// fakeSystemctl puts a sudo and systemctl first in PATH that fail on verb with sudo's
// words and do nothing else.
func fakeSystemctl(t *testing.T, verb string) {
	t.Helper()
	bin := t.TempDir()
	script := "#!/bin/sh\ncase \" $* \" in *\" " + verb + " \"*) echo 'sudo: a password is required' >&2; exit 1;; esac\n"
	for _, name := range []string{"sudo", "systemctl"} {
		if err := os.WriteFile(filepath.Join(bin, name), []byte(script), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
}

func wantErr(t *testing.T, err error, parts ...string) {
	t.Helper()
	if err == nil {
		t.Fatal("no error")
	}
	for _, p := range parts {
		if !strings.Contains(err.Error(), p) {
			t.Errorf("err = %v, want it to include %q", err, p)
		}
	}
}

// installDir is an install with a download and one backup (keep), ready for a swap or a rollback.
func installDir(t *testing.T) (exe, keep string) {
	t.Helper()
	dir := t.TempDir()
	exe, keep = filepath.Join(dir, "gateway"), filepath.Join(dir, "backups", "20270101-120000-1.0.0")
	if err := os.MkdirAll(keep, 0o700); err != nil {
		t.Fatal(err)
	}
	for f, content := range map[string]string{exe: "old", exe + ".new": "new", filepath.Join(keep, "state.zip"): ""} {
		if err := os.WriteFile(f, []byte(content), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	return exe, keep
}

// The unit is inactive and the gateway was started by hand: systemctl stop
// succeeds, the gateway still serves, so nothing is swapped (#1238).
func TestUpdateStopsWhileAGatewayStillRuns(t *testing.T) {
	fakeSystemctl(t, "none")
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	t.Setenv("STREAMIQ_PAGE_PORT", strconv.Itoa(l.Addr().(*net.TCPAddr).Port))
	exe, keep := installDir(t)
	start := func() error { t.Error("start called"); return nil }
	wantErr(t, swap(exe, keep, true, stopUnit, start), "nothing changed", "still runs")
	if b, _ := os.ReadFile(exe); string(b) != "old" {
		t.Errorf("exe holds %q, want the old binary", b)
	}
	for _, gone := range []string{exe + ".new", keep} {
		if _, err := os.Stat(gone); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("%s still there", gone)
		}
	}

	l.Close()
	if err := stopUnit(exe); err != nil {
		t.Errorf("nothing runs: %v", err)
	}
}

func TestUpdateStartFails(t *testing.T) {
	fakeSystemctl(t, "start")
	t.Setenv("STREAMIQ_PAGE_PORT", "1") // nothing answers there
	exe, keep := installDir(t)
	err := swap(exe, keep, true, stopUnit, func() error { return startUpdated(exe) })
	wantErr(t, err, "new version is installed", "not running",
		"sudo systemctl start "+service.Task(exe), "a password is required")
	if b, _ := os.ReadFile(exe); string(b) != "new" {
		t.Errorf("exe holds %q, want the new binary", b)
	}
}

// A refused stop of the unit ends a rollback and a restart, the gateway still running (#1238).
func TestStopRefusedKeepsGatewayRunning(t *testing.T) {
	for name, run := range map[string]func(exe string) error{
		"rollback": func(exe string) error { return rollback(t.Context(), exe, true) },
		"restart":  func(exe string) error { return restartGateway(exe, true) },
	} {
		t.Run(name, func(t *testing.T) {
			fakeSystemctl(t, "stop")
			exe, keep := installDir(t)
			kept := filepath.Join(keep, "gateway")
			if err := os.WriteFile(kept, []byte("previous"), 0o600); err != nil {
				t.Fatal(err)
			}
			c, done := startAs(t, filepath.Dir(exe), "gateway")
			if err := os.WriteFile(exe+".pid", []byte(strconv.Itoa(c.Process.Pid)), 0o600); err != nil {
				t.Fatal(err)
			}
			wantErr(t, run(exe), "systemctl stop "+service.Task(exe), "a password is required")
			if exited(done, time.Second) {
				t.Error("the gateway was ended")
			}
			if b, _ := os.ReadFile(kept); string(b) != "previous" {
				t.Errorf("the kept binary holds %q, want it untouched", b)
			}
		})
	}
}
