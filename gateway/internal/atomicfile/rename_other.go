//go:build !windows

package atomicfile

import (
	"os"
	"time"
)

// Rename is os.Rename: only Windows has a sharing violation to wait out.
func Rename(from, to string, _ time.Duration) error { return os.Rename(from, to) }
