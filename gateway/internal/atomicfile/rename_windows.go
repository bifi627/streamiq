package atomicfile

import (
	"errors"
	"os"
	"syscall"
	"time"
)

// errSharingViolation is ERROR_SHARING_VIOLATION, which syscall doesn't name.
const errSharingViolation syscall.Errno = 32

// Rename retries for up to wait while another handle holds either file open
// without delete sharing: antivirus and the search indexer open a fresh file to
// scan it, and an exe stays held briefly after its process exits (cmd/go's
// robustio retries its renames for the same reason).
func Rename(from, to string, wait time.Duration) error {
	deadline := time.Now().Add(wait)
	for {
		err := os.Rename(from, to)
		busy := errors.Is(err, syscall.ERROR_ACCESS_DENIED) || errors.Is(err, errSharingViolation)
		if !busy || time.Now().After(deadline) {
			return err
		}
		time.Sleep(20 * time.Millisecond)
	}
}
