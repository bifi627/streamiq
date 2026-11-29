//go:build !windows

package atomicfile

import "os"

var rename = os.Rename
