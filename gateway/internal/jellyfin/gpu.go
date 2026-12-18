package jellyfin

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"runtime"
	"slices"
	"strings"

	"streamiq/gateway/internal/atomicfile"
)

// HWAccelKey is the gateway.env line `gateway jellyfin gpu` sets.
const HWAccelKey = "STREAMIQ_JELLYFIN_HWACCEL"

// HWDecodeKey is the gateway.env line `gateway jellyfin gpu intel` sets: the
// HWDecodes the GPU check found.
const HWDecodeKey = "STREAMIQ_JELLYFIN_HWDECODE"

// gpus are the marked compose blocks `gateway jellyfin gpu` switches; at most
// one is on.
var gpus = []struct {
	name, block, want, hw string   // CLI arg, marker, a line the block holds, HWAccelKey value
	old                   []string // the block older releases shipped unmarked (MarkGPU)
}{
	{"nvidia", "gpu-nvidia", "driver: nvidia", "nvenc", oldNvidia},
	{"intel", "gpu-intel", "/dev/dri", "qsv", oldIntel},
}

// oldNvidia and oldIntel are the commented GPU blocks older releases shipped,
// which MarkGPU wraps in the markers when it finds them word for word.
var (
	oldNvidia = []string{
		"    # deploy:",
		"    #   resources:",
		"    #     reservations:",
		"    #       devices:",
		"    #         - driver: nvidia",
		"    #           count: all",
		"    #           capabilities: [gpu]",
	}
	oldIntel = []string{
		"    # devices:",
		"    #   - /dev/dri:/dev/dri",
	}
)

// MarkGPU wraps the old shipped GPU blocks in `# streamiq:gpu-…` markers (the
// `upgrade` migration), commented or switched on by hand (the old manual
// step); any other file comes back as it is.
func MarkGPU(b []byte) (out []byte, changed bool) {
	for _, g := range gpus {
		on := make([]string, len(g.old))
		for i, l := range g.old {
			on[i] = strings.Replace(l, "# ", "", 1)
		}
		for _, old := range [][]string{g.old, on} {
			var c bool
			b, c = markBlock(b, g.block, old)
			changed = changed || c
		}
	}
	return b, changed
}

func markBlock(b []byte, block string, old []string) ([]byte, bool) {
	if bytes.Contains(b, []byte("# streamiq:"+block)) {
		return b, false // has the markers: the user's choice
	}
	ls := lines(b)
	at := -1
	for i := 0; i+len(old) <= len(ls); i++ {
		match := true
		for j, want := range old {
			if strings.TrimRight(ls[i+j], "\r\n") != want {
				match = false
				break
			}
		}
		if match {
			if at >= 0 {
				return b, false // twice: which one?
			}
			at = i
		}
	}
	if at < 0 {
		return b, false
	}
	nl := ls[at][len(strings.TrimRight(ls[at], "\r\n")):]
	end := at + len(old)
	if !strings.HasSuffix(ls[end-1], "\n") { // the last line of the file
		ls[end-1] += "\n"
		nl = "\n"
	}
	res := append(append([]string{}, ls[:at]...), "    # streamiq:"+block+nl)
	res = append(append(res, ls[at:end]...), "    # streamiq:"+block+" end"+nl)
	return []byte(strings.Join(append(res, ls[end:]...), "")), true
}

// SetGPU (un)comments the marked GPU blocks so that only name's is on ("" =
// none); changed is false if they already were. name's block must be marked,
// the others are switched off if they are.
func SetGPU(b []byte, name string) (out []byte, changed bool, err error) {
	ls := lines(b)
	found := false
	for _, g := range gpus {
		if !bytes.Contains(b, []byte("# streamiq:"+g.block)) {
			if g.name == name {
				return nil, false, fmt.Errorf("%w: no %q block", errShape, g.block)
			}
			continue
		}
		found = true
		c, err := setGPUBlock(ls, g.block, g.want, g.name == name)
		if err != nil {
			return nil, false, err
		}
		changed = changed || c
	}
	if !found {
		return nil, false, fmt.Errorf("%w: no GPU block", errShape)
	}
	return []byte(strings.Join(ls, "")), changed, nil
}

func setGPUBlock(ls []string, block, want string, on bool) (bool, error) {
	cur, err := blockOn(ls, block)
	if err != nil {
		return false, err
	}
	idx, _ := marked(ls, block)
	has := false
	for _, i := range idx {
		has = has || strings.Contains(ls[i], want)
	}
	if !has {
		return false, fmt.Errorf("%w: the %q block has no %s", errShape, block, want)
	}
	if cur == on {
		return false, nil
	}
	return true, setBlock(ls, block, on)
}

// SetEnv sets key=val in a gateway.env (every key= line; appended if there is
// none), or removes the key's lines when val is "". Every other line stays.
func SetEnv(b []byte, key, val string) []byte {
	var res []string
	found := false
	for _, l := range lines(b) {
		k, _, ok := strings.Cut(strings.TrimSpace(l), "=")
		if !ok || strings.TrimSpace(k) != key {
			res = append(res, l)
			continue
		}
		found = true
		if val != "" {
			res = append(res, key+"="+val+l[len(strings.TrimRight(l, "\r\n")):])
		}
	}
	if !found && val != "" {
		nl := "\n"
		if bytes.Contains(b, []byte("\r\n")) {
			nl = "\r\n"
		}
		if n := len(res); n > 0 && res[n-1] != "" && !strings.HasSuffix(res[n-1], "\n") {
			res[n-1] += nl
		}
		res = append(res, key+"="+val+nl)
	}
	return []byte(strings.Join(res, ""))
}

const manualGPU = `To do it by hand (docs/install.md, "GPU transcoding"): uncomment the GPU's
block in jellyfin-compose.yml, set STREAMIQ_JELLYFIN_HWACCEL (nvenc, qsv) in
gateway.env, run ` + "`gateway jellyfin up`" + ` and restart the gateway.
`

// GPUCLI is `gateway jellyfin gpu nvidia|intel|off` (name "" = off): switches
// the GPU blocks in compose and HWAccelKey/HWDecodeKey in envFile, restarts
// Jellyfin, checks the GPU in its container, then restart()s the gateway. A
// failure puts both files back as they were.
func GPUCLI(ctx context.Context, compose, envFile, name string, restart func() error, out io.Writer) error {
	if name == "intel" && runtime.GOOS == "windows" {
		return errors.New(
			"Quick Sync is not available in Docker on Windows (WSL 2): use a native Jellyfin (docs/install.md, \"GPU transcoding\")",
		)
	}
	f, err := readGPUFiles(compose, envFile)
	if err != nil {
		return err
	}
	nc, cChanged, err := SetGPU(f.cb, name)
	if err != nil {
		fmt.Fprintf(out, "%s is unchanged: run `gateway jellyfin upgrade` first.\n%s", compose, manualGPU)
		return err
	}
	ne, hw := gpuEnv(f.eb, name)
	state := "transcodes on the CPU"
	if name != "" {
		state = "transcodes on the GPU (" + hw + ")"
	}
	if !cChanged && bytes.Equal(ne, f.eb) {
		fmt.Fprintln(out, "Jellyfin already", state)
		return nil
	}
	decode, err := f.apply(ctx, nc, ne, name, out)
	if err != nil {
		return err
	}
	fmt.Fprintln(out, "Jellyfin now", state)
	if name == "intel" {
		fmt.Fprint(out, decodeReport(decode))
	}
	// A gateway restarted from here (install.sh's nohup) inherits this
	// environment, which loadEnvFile filled from the old gateway.env and which
	// wins over the file: give it the new values.
	os.Setenv(HWAccelKey, hw)
	os.Setenv(HWDecodeKey, strings.Join(decode, ","))
	return restart()
}

func readGPUFiles(compose, envFile string) (gpuFiles, error) {
	cb, err := os.ReadFile(compose)
	if errors.Is(err, os.ErrNotExist) {
		return gpuFiles{}, fmt.Errorf("no %s: this only works for the Jellyfin `gateway jellyfin up` runs", compose)
	}
	if err != nil {
		return gpuFiles{}, err
	}
	eb, err := os.ReadFile(envFile) // the installer writes it; without it the gateway has no config
	return gpuFiles{compose, envFile, cb, eb}, err
}

// gpuEnv is eb with name's HWAccelKey; HWDecodeKey stays only for intel,
// whose GPU check sets it (apply).
func gpuEnv(eb []byte, name string) (ne []byte, hw string) {
	for _, g := range gpus {
		if g.name == name {
			hw = g.hw
		}
	}
	ne = SetEnv(eb, HWAccelKey, hw)
	if hw != "qsv" {
		ne = SetEnv(ne, HWDecodeKey, "")
	}
	return ne, hw
}

// apply writes nc, restarts Jellyfin and checks name's GPU, then writes ne
// with the codecs the check found (intel) once: the gateway reads it only
// on its restart, after this. A failure undoes it all.
func (f gpuFiles) apply(ctx context.Context, nc, ne []byte, name string, out io.Writer) ([]string, error) {
	if err := atomicfile.Write(f.compose, nc, 0o644); err != nil {
		return nil, f.undo(ctx, err, out)
	}
	if err := Compose(ctx, f.compose, "up", "-d"); err != nil {
		return nil, f.undo(ctx, fmt.Errorf("Docker did not restart Jellyfin: %w", err), out)
	}
	decode, err := checkGPU(ctx, f.compose, name)
	if err != nil {
		return nil, f.undo(ctx, err, out)
	}
	if err := atomicfile.Write(f.env, SetEnv(ne, HWDecodeKey, strings.Join(decode, ",")), 0o600); err != nil {
		return nil, f.undo(ctx, err, out)
	}
	return decode, nil
}

// decodeReport says what the Intel GPU decodes, and warns when HEVC (most
// files that need a GPU on a NAS) is left to the CPU.
func decodeReport(decode []string) string {
	s := "Hardware decoding: none (vainfo lists no decoder)\n"
	if len(decode) > 0 {
		s = "Hardware decoding: " + strings.Join(decode, ", ") + "\n"
	}
	if !slices.Contains(decode, "hevc") {
		s += "Warning: this GPU decodes no HEVC, so HEVC files are decoded on the CPU (encoding stays on the GPU).\n"
	}
	return s
}

// gpuFiles are the compose file and gateway.env GPUCLI edits, with what they held before.
type gpuFiles struct {
	compose, env string
	cb, eb       []byte
}

func (f gpuFiles) put(c, e []byte) error {
	if err := atomicfile.Write(f.compose, c, 0o644); err != nil {
		return err
	}
	return atomicfile.Write(f.env, e, 0o600)
}

// undo puts both files back and Jellyfin up as it was, and returns why.
func (f gpuFiles) undo(ctx context.Context, why error, out io.Writer) error {
	if err := f.put(f.cb, f.eb); err != nil {
		return fmt.Errorf("%w; putting %s and %s back failed too: %v", why, f.compose, f.env, err)
	}
	if err := Compose(context.WithoutCancel(ctx), f.compose, "up", "-d"); err != nil {
		return fmt.Errorf("%w; Jellyfin did not come back up: %v (run `gateway jellyfin up`)", why, err)
	}
	fmt.Fprintf(
		out,
		"Nothing changed: %v\nPut %s and %s back as they were. See \"GPU transcoding\" in docs/install.md.\n",
		why,
		f.compose,
		f.env,
	)
	return why
}

// vainfo is jellyfin-ffmpeg's, in the Jellyfin image.
var vainfo = []string{"/usr/lib/jellyfin-ffmpeg/vainfo", "--display", "drm", "--device", qsvDevice}

// checkGPU checks Jellyfin's container sees name's GPU; for intel it returns
// the HWDecodes vainfo lists.
func checkGPU(ctx context.Context, compose, name string) ([]string, error) {
	switch name {
	case "nvidia":
		if err := composeQuiet(ctx, compose, "exec", "-T", "jellyfin", "nvidia-smi"); err != nil {
			return nil, fmt.Errorf("no NVIDIA GPU in the Jellyfin container: %w", err)
		}
	case "intel":
		b, err := composeOutput(ctx, compose, append([]string{"exec", "-T", "jellyfin"}, vainfo...)...)
		if err != nil {
			return nil, fmt.Errorf("no Intel GPU in the Jellyfin container (%s): %w", qsvDevice, err)
		}
		decode, encode := parseVainfo(b)
		if !encode {
			return nil, fmt.Errorf(
				"the Intel GPU at %s has no full H.264 encoder (vainfo lists no VAProfileH264… VAEntrypointEncSlice; a GPU with only the low-power one, EncSliceLP, is not supported yet)",
				qsvDevice,
			)
		}
		return decode, nil
	}
	return nil, nil
}

// vaCodecs map a vainfo profile prefix to an HWDecodes entry (Jellyfin's
// docs, Intel hardware acceleration: the VA-API profile per codec).
var vaCodecs = []struct{ prefix, codec string }{
	{"VAProfileH264", "h264"},
	{"VAProfileHEVCMain", "hevc"},
	{"VAProfileHEVCMain10", "hevc-10bit"},
	{"VAProfileMPEG2", "mpeg2video"},
	{"VAProfileVC1", "vc1"},
	{"VAProfileVP8", "vp8"},
	{"VAProfileVP9Profile0", "vp9"},
	{"VAProfileVP9Profile2", "vp9-10bit"},
	{"VAProfileAV1", "av1"},
}

// parseVainfo reads vainfo's "profile : entrypoint" lines: the codecs it
// decodes (VLD), in vaCodecs order, and whether it encodes H.264. Only the
// full encoder counts: the low-power one (EncSliceLP) stays off.
func parseVainfo(b []byte) (decode []string, h264Enc bool) {
	has := map[string]bool{}
	for _, l := range strings.Split(string(b), "\n") {
		p, e, ok := strings.Cut(l, ":")
		p, e = strings.TrimSpace(p), strings.TrimSpace(e)
		if !ok || !strings.HasPrefix(p, "VAProfile") {
			continue
		}
		h264Enc = h264Enc || (strings.HasPrefix(p, "VAProfileH264") && e == "VAEntrypointEncSlice")
		for _, c := range vaCodecs {
			if e == "VAEntrypointVLD" && strings.HasPrefix(p, c.prefix) {
				has[c.codec] = true
			}
		}
	}
	for _, c := range vaCodecs {
		if has[c.codec] {
			decode = append(decode, c.codec)
		}
	}
	return decode, h264Enc
}
