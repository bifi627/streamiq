//go:build !windows

package service

import (
	"io/fs"
	"syscall"
)

// uid is fi's owner.
func uid(fi fs.FileInfo) (uint32, bool) {
	st, ok := fi.Sys().(*syscall.Stat_t)
	if !ok {
		return 0, false
	}
	return st.Uid, true
}
