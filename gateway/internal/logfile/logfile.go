// Package logfile is the gateway's gateway.log: a copy of the console log in a
// file that rotates once at a size (one previous file, gateway.log.1).
package logfile

import (
	"fmt"
	"io"
	"os"
	"sync"
)

// MaxSize is when the file rotates: a screen-mode playback logs about 20 MB a day.
const MaxSize = 10 << 20

// Writer is where the log goes: console and the file at path. A console that
// already is that file (the `>> gateway.log 2>&1` launches) gets no second copy,
// and on Unix it (and stdout) moves along to each new file, so crash traces stay
// in gateway.log. A file that can't be opened leaves the console only, with one
// line saying so.
func Writer(path string, console *os.File) io.Writer {
	w, f := writer(path, console, MaxSize)
	if f != nil && f.stdio != nil && sameFile(os.Stdout, path) {
		f.stdio = append(f.stdio, os.Stdout)
	}
	return w
}

func writer(path string, console *os.File, maxSize int64) (io.Writer, *file) {
	f, err := open(path, maxSize)
	if err != nil {
		fmt.Fprintf(console, "gateway: no log file, the console only: %v\n", err)
		return console, nil
	}
	if sameFile(console, path) {
		f.stdio = []*os.File{console}
		return f, f
	}
	return io.MultiWriter(console, f), f // console first: a failing file write stops MultiWriter
}

func sameFile(f *os.File, path string) bool {
	a, err := f.Stat()
	if err != nil {
		return false
	}
	b, err := os.Stat(path)
	return err == nil && os.SameFile(a, b)
}

// file rotates path to path.1 when a write would take it past maxSize.
type file struct {
	mu      sync.Mutex
	path    string
	maxSize int64
	f       *os.File
	size    int64
	stdio   []*os.File // redirected into path at start: moved along to each new file
}

func open(path string, maxSize int64) (*file, error) {
	w := &file{path: path, maxSize: maxSize}
	if err := w.reopen(); err != nil {
		return nil, err
	}
	st, err := w.f.Stat()
	if err != nil {
		w.f.Close()
		return nil, err
	}
	w.size = st.Size()
	return w, nil
}

func (w *file) reopen() (err error) {
	w.f, err = os.OpenFile(w.path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	return err
}

func (w *file) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.size > 0 && w.size+int64(len(p)) > w.maxSize {
		w.rotate()
	}
	if w.f == nil {
		if err := w.reopen(); err != nil {
			return 0, err
		}
		follow(w.f, w.stdio)
	}
	n, err := w.f.Write(p)
	w.size += int64(n)
	return n, err
}

// rotate closes before the rename (Windows can't rename an open file); Write
// opens the new file. A failed rename keeps appending and tries again after
// another maxSize.
func (w *file) rotate() {
	if w.f != nil {
		w.f.Close()
		w.f = nil
	}
	_ = os.Rename(w.path, w.path+".1")
	w.size = 0
}
