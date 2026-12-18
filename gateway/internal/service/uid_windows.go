package service

import "io/fs"

// uid: Windows has no unit to run as a user (Owner is Linux only).
func uid(fs.FileInfo) (uint32, bool) { return 0, false }
