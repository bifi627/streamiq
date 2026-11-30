//go:build unix

package logfile

import (
	"os"

	"golang.org/x/sys/unix"
)

// follow points each of to (stderr, stdout) at f, so panic traces and child
// output reach the current gateway.log, not a rotated-away file.
func follow(f *os.File, to []*os.File) {
	for _, s := range to {
		_ = unix.Dup2(int(f.Fd()), int(s.Fd()))
	}
}
