package logfile

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func read(t *testing.T, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil && !os.IsNotExist(err) {
		t.Fatal(err)
	}
	return string(b)
}

// logTo is writer, with the file closed at the end (Windows can't remove an open file).
func logTo(t *testing.T, path string, con *os.File, maxSize int64) io.Writer {
	t.Helper()
	w, f := writer(path, con, maxSize)
	if f != nil {
		t.Cleanup(func() { f.f.Close() })
	}
	return w
}

func console(t *testing.T, path string) *os.File {
	t.Helper()
	f, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { f.Close() })
	return f
}

func TestWritesConsoleAndFile(t *testing.T) {
	dir := t.TempDir()
	con := console(t, filepath.Join(dir, "console"))
	log := filepath.Join(dir, "gateway.log")
	w := logTo(t, log, con, MaxSize)
	fmt.Fprintln(w, "one")
	if got := read(t, log); got != "one\n" {
		t.Errorf("gateway.log = %q", got)
	}
	if got := read(t, con.Name()); got != "one\n" {
		t.Errorf("console = %q", got)
	}
}

// 10-byte lines, rotating past 25 bytes: gateway.log keeps the newest, .1 the two before.
func TestRotatesKeepingOnePreviousFile(t *testing.T) {
	dir := t.TempDir()
	log := filepath.Join(dir, "gateway.log")
	w := logTo(t, log, console(t, filepath.Join(dir, "console")), 25)
	for i := range 7 {
		fmt.Fprintf(w, "line %04d\n", i)
	}
	if got := read(t, log+".1"); got != "line 0004\nline 0005\n" {
		t.Errorf("gateway.log.1 = %q", got)
	}
	if got := read(t, log); got != "line 0006\n" {
		t.Errorf("gateway.log = %q", got)
	}
	if _, err := os.Stat(log + ".2"); err == nil {
		t.Error("gateway.log.2 exists")
	}
}

func TestUnwritableFileLeavesTheConsole(t *testing.T) {
	dir := t.TempDir()
	con := console(t, filepath.Join(dir, "console"))
	w := logTo(t, filepath.Join(dir, "missing", "gateway.log"), con, MaxSize)
	fmt.Fprintln(w, "still here")
	lines := strings.Split(read(t, con.Name()), "\n")
	if len(lines) != 3 || !strings.HasPrefix(lines[0], "gateway: no log file, the console only: ") ||
		lines[1] != "still here" {
		t.Errorf("console = %q", lines)
	}
}

// stderr redirected into gateway.log (install.sh): each line once, also after
// rotations: stderr follows each new gateway.log.
func TestConsoleThatIsTheFileGetsEachLineOnce(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Windows can't rename the open stderr file; its gateway has a console window instead")
	}
	dir := t.TempDir()
	log := filepath.Join(dir, "gateway.log")
	con := console(t, log)
	w := logTo(t, log, con, 25)
	for i := range 7 {
		fmt.Fprintf(w, "line %04d\n", i)
	}
	fmt.Fprint(con, "panic: raw\n") // past slog, after 3 rotations: still in the file
	all := read(t, log+".1") + read(t, log)
	if all != "line 0004\nline 0005\nline 0006\npanic: raw\n" {
		t.Errorf("gateway.log.1 + gateway.log = %q", all)
	}
}
