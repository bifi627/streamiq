//go:build !unix

package logfile

import "os"

// follow is Unix only: Windows runs the gateway in a console window, never with
// stderr redirected into gateway.log (and can't rename that file while it's open).
func follow(*os.File, []*os.File) {}
