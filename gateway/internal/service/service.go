// Package service runs the gateway at logon on Windows: a scheduled task that
// starts it in a visible console window (cmd /k keeps the window open after a
// fatal error so it stays readable; a hidden start trips antivirus heuristics).
// On Linux with systemd: a system unit (systemd.go). TODO(#277): macOS.
package service

import (
	"bytes"
	"encoding/binary"
	"encoding/xml"
	"fmt"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"runtime"
	"strings"
	"unicode/utf16"
)

// Task is the scheduled task's (Linux: unit's) name for the gateway installed at exe.
func Task(exe string) string { return Name("streamiq-gateway", filepath.Dir(exe)) }

// Name is prefix for the default install dir (named streamiq), else
// prefix-<dir's name>: the install dir is the gateway's identity on this
// machine, so a second install gets its own task and compose project. Only
// a-z, 0-9, - and _ (what compose project names allow; fine for schtasks).
// ponytail: two install dirs with the same name on one machine share them;
// a hash of the full path is the upgrade path.
func Name(prefix, dir string) string {
	n := strings.Trim(strings.Map(func(r rune) rune {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9', r == '_':
			return r
		case r >= 'A' && r <= 'Z':
			return r + 'a' - 'A'
		}
		return '-'
	}, filepath.Base(dir)), "-_")
	if n == "" || n == "streamiq" {
		return prefix
	}
	return prefix + "-" + n
}

// ErrUnsupported is what `service` and `update` say outside Windows and Linux with systemd.
var ErrUnsupported = fmt.Errorf("not supported yet on %s, use install.sh", runtime.GOOS)

// Supported reports whether this OS has a service implementation.
func Supported() bool { return runtime.GOOS == "windows" || systemd() }

// Install creates (or replaces) the logon task (Linux: the unit, as root) for exe, then (re)starts it now.
func Install(exe string) error {
	if !Supported() {
		return ErrUnsupported
	}
	if runtime.GOOS != "windows" {
		return installUnit(exe)
	}
	u, err := user.Current()
	if err != nil {
		return err
	}
	// Written next to the exe, not %TEMP%: quirk(#69) antivirus heuristics. Removed right after.
	path := filepath.Join(filepath.Dir(exe), "task.xml")
	task := TaskXML(u.Username, exe, filepath.Dir(exe))
	if err := os.WriteFile(path, task, 0o600); err != nil { //nolint:forbidigo // removed right after
		return err
	}
	defer os.Remove(path)
	if err := schtasks("/Create", "/F", "/TN", Task(exe), "/XML", path); err != nil {
		return err
	}
	_ = Stop(exe) // never fails on Windows
	return Start(exe)
}

// Uninstall stops the gateway and removes the task. state/ and gateway.env stay.
func Uninstall(exe string) error {
	if !Supported() {
		return ErrUnsupported
	}
	if !Installed(exe) {
		return fmt.Errorf("%s is not installed", Task(exe))
	}
	if runtime.GOOS != "windows" {
		return uninstallUnit(exe)
	}
	_ = Stop(exe) // never fails on Windows
	return schtasks("/Delete", "/F", "/TN", Task(exe))
}

// Installed reports whether exe's logon task (Linux: unit) exists.
func Installed(exe string) bool {
	if runtime.GOOS != "windows" {
		return systemd() && exists(UnitPath(exe))
	}
	return Supported() && exec.Command("schtasks", "/Query", "/TN", Task(exe)).Run() == nil
}

// Start runs exe's task now.
func Start(exe string) error {
	if runtime.GOOS != "windows" {
		return systemctl("start", Task(exe))
	}
	return schtasks("/Run", "/TN", Task(exe))
}

// Stop ends exe's task (its console window) and any gateway running from exe,
// except this process; best effort: nothing running is fine. Linux: stops its
// unit only; an error (sudo refused, say) means it may still run.
func Stop(exe string) error {
	if runtime.GOOS != "windows" {
		return systemctl("stop", Task(exe))
	}
	_ = exec.Command("schtasks", "/End", "/TN", Task(exe)).Run() // best effort (above)
	// The task's cmd /k is the parent; make sure the gateway itself is gone too,
	// including one started by an older install.ps1 (no task).
	ps := fmt.Sprintf("Get-Process | Where-Object { $_.Path -eq '%s' -and $_.Id -ne %d } | Stop-Process -Force",
		strings.ReplaceAll(exe, "'", "''"), os.Getpid())
	_ = exec.Command("powershell", "-NoProfile", "-NonInteractive", "-Command", ps).Run() // best effort (above)
	return nil
}

func schtasks(args ...string) error {
	out, err := exec.Command("schtasks", args...).CombinedOutput()
	if err != nil {
		return fmt.Errorf("schtasks %s: %v: %s", args[0], err, bytes.TrimSpace(out))
	}
	return nil
}

// TaskXML is the task definition. XML instead of schtasks flags because the
// flags can't turn off the 72 h run limit or the battery rules, and an ONLOGON
// trigger for the current user only works without admin rights via XML.
// schtasks reads UTF-16 reliably, hence the BOM + UTF-16LE.
func TaskXML(userID, exe, dir string) []byte {
	esc := func(s string) string {
		var b strings.Builder
		_ = xml.EscapeText(&b, []byte(s)) // a strings.Builder never fails a write
		return b.String()
	}
	doc := `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>StreamIQ gateway (gateway service uninstall removes it)</Description></RegistrationInfo>
  <Triggers><LogonTrigger><Enabled>true</Enabled><UserId>` + esc(userID) + `</UserId></LogonTrigger></Triggers>
  <Principals><Principal id="Author"><UserId>` + esc(userID) + `</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>5</Priority>
    <Enabled>true</Enabled>
  </Settings>
  <Actions Context="Author"><Exec>
    <Command>cmd.exe</Command>
    <Arguments>` + esc(`/k ""`+exe+`" run"`) + `</Arguments>
    <WorkingDirectory>` + esc(dir) + `</WorkingDirectory>
  </Exec></Actions>
</Task>
`
	u := utf16.Encode([]rune(doc))
	out := make([]byte, 2, 2+2*len(u))
	binary.LittleEndian.PutUint16(out, 0xFEFF)
	for _, c := range u {
		out = binary.LittleEndian.AppendUint16(out, c)
	}
	return out
}
