package update

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestNewer(t *testing.T) {
	for _, c := range []struct {
		a, b string
		want bool
	}{
		{"1.10.0", "1.9.3", true},
		{"1.4.0", "1.4.0", false},
		{"1.3.9", "1.4.0", false},
		{"2.0.0", "1.99.99", true},
		{"1.5.0-nightly.3", "1.4.0", true},
		{"1.4.0", "dev", false}, // dev builds never "need" an update
		{"garbage", "1.0.0", false},
	} {
		if got := Newer(c.a, c.b); got != c.want {
			t.Errorf("Newer(%q, %q) = %v, want %v", c.a, c.b, got, c.want)
		}
	}
}

func TestLatest(t *testing.T) {
	tag := "gateway-v1.5.0"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"tag_name":"` + tag + `"}`))
	}))
	defer srv.Close()
	if v, err := Latest(context.Background(), srv.URL); err != nil || v != "1.5.0" {
		t.Fatalf("Latest = %q, %v", v, err)
	}
	tag = "web-v3.0.0" // not a gateway release
	if v, err := Latest(context.Background(), srv.URL); err != nil || v != "" {
		t.Fatalf("Latest(non-gateway) = %q, %v", v, err)
	}
}

func TestDownloadVerifiesChecksum(t *testing.T) {
	bin := []byte("new gateway")
	h := sha256.Sum256(bin)
	sums := hex.EncodeToString(h[:]) + "  streamiq-gateway-windows-amd64.exe\n"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/SHA256SUMS":
			_, _ = w.Write([]byte("0000  other\n" + sums))
		case "/streamiq-gateway-windows-amd64.exe":
			_, _ = w.Write(bin)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	dst := filepath.Join(t.TempDir(), "gateway.exe.new")
	var bar bytes.Buffer
	if err := Download(context.Background(), srv.URL, "streamiq-gateway-windows-amd64.exe", dst, &bar); err != nil {
		t.Fatal(err)
	}
	if !strings.HasSuffix(bar.String(), "100%  0.0 / 0.0 MB\n") {
		t.Fatalf("progress = %q", bar.String())
	}
	if b, _ := os.ReadFile(dst); string(b) != string(bin) {
		t.Fatalf("downloaded %q", b)
	}
	if fi, _ := os.Stat(dst); runtime.GOOS != "windows" && fi.Mode().Perm()&0o100 == 0 {
		t.Fatalf("mode %v: the owner can't run it", fi.Mode())
	}

	bin = []byte("tampered")
	if err := Download(
		context.Background(),
		srv.URL,
		"streamiq-gateway-windows-amd64.exe",
		dst,
		nil,
	); err == nil ||
		!strings.Contains(err.Error(), "checksum mismatch") {
		t.Fatalf("tampered binary: err = %v", err)
	}
	if _, err := os.Stat(dst); !os.IsNotExist(err) {
		t.Fatal("refused download left a file behind")
	}
	if err := Download(context.Background(), srv.URL, "streamiq-gateway-linux-arm64", dst, nil); err == nil {
		t.Fatal("asset missing from SHA256SUMS: want error")
	}
}

func TestProgressRedrawsOnlyOnChange(t *testing.T) {
	var out bytes.Buffer
	p := &progress{out: &out, total: 4_000_000, last: -1}
	for range 4 {
		_, _ = p.Write(make([]byte, 20_000)) // 0.5 % each: one line per whole percent
	}
	_, _ = p.Write(make([]byte, 3_920_000))
	if want := "\r  0%  0.0 / 4.0 MB\r  1%  0.0 / 4.0 MB\r  2%  0.1 / 4.0 MB\r100%  4.0 / 4.0 MB"; out.String() != want {
		t.Fatalf("got %q, want %q", out.String(), want)
	}

	out.Reset()
	p = &progress{out: &out, total: -1, last: -1}
	for range 3 {
		_, _ = p.Write(make([]byte, 60_000))
	}
	if want := "\r0.1 MB\r0.2 MB"; out.String() != want {
		t.Fatalf("no length: got %q, want %q", out.String(), want)
	}
}

func TestSwap(t *testing.T) {
	dir := t.TempDir()
	exe, nw, out := filepath.Join(
		dir,
		"gateway.exe",
	), filepath.Join(
		dir,
		"gateway.exe.new",
	), filepath.Join(
		dir,
		"gateway.exe.old",
	)
	if err := os.WriteFile(exe, []byte("v1"), 0o755); err != nil {
		t.Fatal(err)
	}
	// left over from a rollback
	if err := os.WriteFile(out, []byte("v0"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(nw, []byte("v2"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := Swap(exe, nw, out, 0); err != nil {
		t.Fatal(err)
	}
	for p, want := range map[string]string{exe: "v2", out: "v1"} {
		if b, _ := os.ReadFile(p); string(b) != want {
			t.Errorf("%s = %q, want %q", filepath.Base(p), b, want)
		}
	}
	// Move-in fails (no new file): the old exe stays in place.
	if err := Swap(exe, filepath.Join(dir, "missing"), out, 0); err == nil {
		t.Fatal("want error")
	}
	if b, _ := os.ReadFile(exe); string(b) != "v2" {
		t.Fatalf("exe after failed swap = %q, want v2 restored", b)
	}
}

func TestBackupsKeepThreeAndPreviousIsNewest(t *testing.T) {
	install := t.TempDir()
	now := time.Date(2026, 11, 15, 10, 0, 0, 0, time.UTC)
	for i, v := range []string{"1.0.0", "1.1.0", "1.2.0", "1.3.0", "unknown"} {
		d, err := BackupDir(install, v, now.Add(time.Duration(i)*time.Minute))
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(d, StateZip), []byte("zip"), 0o600); err != nil {
			t.Fatal(err)
		}
		if v != "unknown" { // the newest has no binary: an update that failed before the swap
			if err := os.WriteFile(filepath.Join(d, "gateway"), []byte(v), 0o700); err != nil {
				t.Fatal(err)
			}
		}
	}
	if err := Prune(install); err != nil {
		t.Fatal(err)
	}
	es, _ := os.ReadDir(filepath.Join(install, Backups))
	var names []string
	for _, e := range es {
		names = append(names, e.Name())
	}
	want := []string{"20261115-100200-1.2.0", "20261115-100300-1.3.0", "20261115-100400-unknown"}
	if !slices.Equal(names, want) {
		t.Fatalf("kept %v, want %v", names, want)
	}
	d, v, err := Previous(install, "gateway")
	if err != nil || v != "1.3.0" || filepath.Base(d) != want[1] {
		t.Fatalf("Previous = %s %q %v, want %s 1.3.0", d, v, err, want[1])
	}
	// Another update in the same second: an error and no dir, so the cleanup
	// after it can't remove that update's backup (#635).
	if d, err := BackupDir(install, "1.3.0", now.Add(3*time.Minute)); err == nil || d != "" {
		t.Fatalf("existing dir: BackupDir = %q %v, want \"\" and an error", d, err)
	}
	if _, _, err := Previous(t.TempDir(), "gateway"); err == nil {
		t.Fatal("no backups: want error")
	}
	if fi, _ := os.Stat(filepath.Join(install, Backups)); runtime.GOOS != "windows" && fi.Mode().Perm() != 0o700 {
		t.Fatalf("backups mode %v, want 0700", fi.Mode().Perm())
	}
}

// install.sh updates the default dir unless told this gateway's.
func TestCommandNamesTheInstallDir(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("gateway update there")
	}
	exe, _ := os.Executable()
	if got, want := Command(), "STREAMIQ_DIR='"+filepath.Dir(exe)+"' sh"; !strings.HasSuffix(got, want) {
		t.Errorf("Command() = %q, want it to end in %q", got, want)
	}
}
