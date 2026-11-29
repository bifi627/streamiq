package atomicfile

import (
	"errors"
	"os"
	"syscall"
	"time"
)

// errSharingViolation is ERROR_SHARING_VIOLATION, which syscall doesn't name.
const errSharingViolation syscall.Errno = 32

var rename = renameRetry

// renameRetry retries for up to a second while another handle holds either file open
// without delete sharing: antivirus and the search indexer open a fresh file to
// scan it (cmd/go's robustio retries its renames for the same reason).
func renameRetry(from, to string) error {
	deadline := time.Now().Add(time.Second)
	for {
		err := os.Rename(from, to)
		busy := errors.Is(err, syscall.ERROR_ACCESS_DENIED) || errors.Is(err, errSharingViolation)
		if !busy || time.Now().After(deadline) {
			return err
		}
		time.Sleep(20 * time.Millisecond)
	}
}
