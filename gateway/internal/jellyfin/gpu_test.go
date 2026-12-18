package jellyfin

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
)

// gpu nvidia/off swaps exactly the NVIDIA block's lines, LF and CRLF alike;
// the jail and the Intel/AMD block stay as they are.
func TestSetGPU(t *testing.T) {
	for _, nl := range []string{"\n", "\r\n"} {
		off := strings.ReplaceAll(readFile(t, shipped), "\n", nl)
		on := off
		for _, l := range oldNvidia {
			on = strings.Replace(on, l+nl, "    "+strings.TrimPrefix(l, "    # ")+nl, 1)
		}
		got, changed, err := SetGPU([]byte(off), "nvidia")
		if err != nil || !changed || string(got) != on {
			t.Fatalf("nvidia: changed %v, err %v\n%s", changed, err, got)
		}
		again, changed, err := SetGPU(got, "nvidia")
		if changed || err != nil || string(again) != on {
			t.Fatalf("nvidia twice: changed %v, err %v", changed, err)
		}
		back, changed, err := SetGPU(got, "")
		if err != nil || !changed {
			t.Fatalf("off: changed %v, err %v", changed, err)
		}
		// Commented again the way setBlock comments ("# " after the indent): the
		// same lines, still toggleable.
		if again, _, _ := SetGPU(back, "nvidia"); string(again) != on {
			t.Fatalf("off then nvidia:\n%s", again)
		}
		if strings.ReplaceAll(string(back), "# ", "") != strings.ReplaceAll(off, "# ", "") {
			t.Fatalf("off changed more than comments:\n%s", back)
		}
		if _, err := blockOn(
			lines(got),
			"jail",
		); err != nil ||
			!strings.Contains(string(got), "    # devices:"+nl+"    #   - /dev/dri") {
			t.Fatalf("other blocks touched: %v\n%s", err, got)
		}
	}
}

func TestSetGPUUnknownShape(t *testing.T) {
	off := readFile(t, shipped)
	for name, in := range map[string]string{
		"no markers":     readFile(t, "testdata/jellyfin-compose-pre321.yml"),
		"no end":         strings.Replace(off, "    # streamiq:gpu-nvidia end\n", "", 1),
		"half commented": strings.Replace(off, "    # deploy:", "    deploy:", 1),
		"not nvidia":     strings.Replace(off, "driver: nvidia", "driver: amd", 1),
		"not intel":      strings.Replace(off, "#   - /dev/dri:/dev/dri", "#   - /dev/kfd:/dev/kfd", 1),
	} {
		if _, _, err := SetGPU([]byte(in), "nvidia"); !errors.Is(err, errShape) {
			t.Errorf("%s: err %v, want errShape", name, err)
		}
	}
}

// upgrade wraps the old block word for word, nothing else.
func TestMarkGPU(t *testing.T) {
	unmarked := strings.Replace(
		strings.Replace(readFile(t, shipped), "    # streamiq:gpu-nvidia\n", "", 1),
		"    # streamiq:gpu-nvidia end\n",
		"",
		1,
	)
	got, changed := MarkGPU([]byte(unmarked))
	if !changed ||
		strings.ReplaceAll(
			string(got),
			"    # streamiq:gpu-nvidia end\n",
			"",
		) != strings.ReplaceAll(
			unmarked,
			"    # deploy:\n",
			"    # streamiq:gpu-nvidia\n    # deploy:\n",
		) {
		t.Fatalf("changed %v\n%s", changed, got)
	}
	if _, _, err := SetGPU(got, "nvidia"); err != nil {
		t.Fatal(err)
	}
	// Both blocks unmarked: marking gives back the shipped file.
	bare := readFile(t, shipped)
	for _, m := range []string{"gpu-nvidia", "gpu-nvidia end", "gpu-intel", "gpu-intel end"} {
		bare = strings.Replace(bare, "    # streamiq:"+m+"\n", "", 1)
	}
	if got, changed := MarkGPU([]byte(bare)); !changed || string(got) != readFile(t, shipped) {
		t.Fatalf("both: changed %v\n%s", changed, got)
	}
	// switched on by hand before the markers (the old manual step): marked as
	// on, so `gpu intel` finds it and `gpu off` comments it
	for name, l := range map[string][2]string{
		"intel":  {"    # devices:\n    #   - /dev/dri:/dev/dri\n", "    devices:\n      - /dev/dri:/dev/dri\n"},
		"nvidia": {"    # deploy:\n    #   resources:\n", "    deploy:\n      resources:\n"},
	} {
		in := strings.Replace(bare, l[0], l[1], 1)
		if name == "nvidia" {
			for _, o := range oldNvidia[2:] {
				in = strings.Replace(in, o, "    "+strings.TrimPrefix(o, "    # "), 1)
			}
		}
		got, changed := MarkGPU([]byte(in))
		if !changed || !strings.Contains(string(got), "    # streamiq:gpu-"+name+"\n"+l[1]) {
			t.Fatalf("%s on by hand: changed %v\n%s", name, changed, got)
		}
		if _, changed, err := SetGPU(got, name); err != nil || changed {
			t.Fatalf("%s on by hand, then gpu %s: changed %v, err %v", name, name, changed, err)
		}
		if _, changed, err := SetGPU(got, ""); err != nil || !changed {
			t.Fatalf("%s on by hand, then gpu off: changed %v, err %v", name, changed, err)
		}
	}
	crlf := strings.ReplaceAll(unmarked, "\n", "\r\n")
	if got, _ := MarkGPU(
		[]byte(crlf),
	); !strings.Contains(string(got), "    # streamiq:gpu-nvidia\r\n    # deploy:\r\n") ||
		strings.Count(string(got), "\n") != strings.Count(string(got), "\r\n") {
		t.Fatalf("CRLF:\n%q", got)
	}
	// The pre-#321 file: jailed by upgrade, then marked.
	jailed, _, err := Jail([]byte(readFile(t, "testdata/jellyfin-compose-pre321.yml")))
	if err != nil {
		t.Fatal(err)
	}
	if got, changed := MarkGPU(jailed); !changed {
		t.Fatal("pre-#321 file not marked")
	} else if _, _, err := SetGPU(got, "nvidia"); err != nil {
		t.Fatal(err)
	} else if _, _, err := SetGPU(got, "intel"); err != nil {
		t.Fatal(err)
	}
	for name, in := range map[string]string{
		"marked":   readFile(t, shipped),
		"edited":   strings.Replace(unmarked, "count: all", "count: 1", 1),
		"switched": strings.Replace(unmarked, "    # deploy:", "    deploy:", 1),
		"intel edited": strings.Replace(
			strings.Replace(
				strings.Replace(readFile(t, shipped), "    # streamiq:gpu-intel\n", "", 1),
				"    # streamiq:gpu-intel end\n", "", 1,
			),
			"    #   - /dev/dri:/dev/dri", "    #   - /dev/dri/renderD129", 1,
		),
	} {
		if got, changed := MarkGPU([]byte(in)); changed || string(got) != in {
			t.Errorf("%s: changed", name)
		}
	}
}

func TestSetEnv(t *testing.T) {
	for name, c := range map[string][3]string{ // in, val, want
		"replace":       {"A=1\nSTREAMIQ_JELLYFIN_HWACCEL=\n# c\n", "nvenc", "A=1\nSTREAMIQ_JELLYFIN_HWACCEL=nvenc\n# c\n"},
		"replace crlf":  {"A=1\r\n STREAMIQ_JELLYFIN_HWACCEL = x\r\nB=2", "nvenc", "A=1\r\nSTREAMIQ_JELLYFIN_HWACCEL=nvenc\r\nB=2"},
		"append":        {"A=1\n# STREAMIQ_JELLYFIN_HWACCEL=nvenc\n", "nvenc", "A=1\n# STREAMIQ_JELLYFIN_HWACCEL=nvenc\nSTREAMIQ_JELLYFIN_HWACCEL=nvenc\n"},
		"append no nl":  {"A=1\r\nB=2", "nvenc", "A=1\r\nB=2\r\nSTREAMIQ_JELLYFIN_HWACCEL=nvenc\r\n"},
		"append empty":  {"", "nvenc", "STREAMIQ_JELLYFIN_HWACCEL=nvenc\n"},
		"remove":        {"A=1\nSTREAMIQ_JELLYFIN_HWACCEL=nvenc\nB=2\n", "", "A=1\nB=2\n"},
		"remove absent": {"A=1\n", "", "A=1\n"},
		"other key":     {"STREAMIQ_JELLYFIN_HWACCEL_X=1\n", "", "STREAMIQ_JELLYFIN_HWACCEL_X=1\n"},
	} {
		if got := string(SetEnv([]byte(c[0]), HWAccelKey, c[1])); got != c[2] {
			t.Errorf("%s: %q, want %q", name, got, c[2])
		}
	}
}

// Already in the asked state, or a file it can't read: nothing written,
// nothing restarted (no Docker needed).
func TestGPUCLINoChange(t *testing.T) {
	dir := t.TempDir()
	compose, envFile := filepath.Join(dir, ComposeFile), filepath.Join(dir, "gateway.env")
	restarted := false
	restart := func() error { restarted = true; return nil }
	for name, c := range map[string][2]string{
		"already off": {readFile(t, shipped), "A=1\n"},
		"no markers":  {readFile(t, "testdata/jellyfin-compose-pre321.yml"), "A=1\n"},
	} {
		if err := os.WriteFile(compose, []byte(c[0]), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(envFile, []byte(c[1]), 0o644); err != nil {
			t.Fatal(err)
		}
		var out strings.Builder
		err := GPUCLI(t.Context(), compose, envFile, "", restart, &out)
		if name == "no markers" {
			if !errors.Is(err, errShape) || !strings.Contains(out.String(), "gateway jellyfin upgrade") {
				t.Fatalf("no markers: %v %q", err, out.String())
			}
		} else if err != nil || !strings.Contains(out.String(), "already") {
			t.Fatalf("%s: %v %q", name, err, out.String())
		}
		if readFile(t, compose) != c[0] || readFile(t, envFile) != c[1] || restarted {
			t.Fatalf("%s: changed something", name)
		}
	}
}

// Only one GPU block is on: switching to one switches the other off, and off
// switches both off; every switch only (un)comments lines.
func TestSetGPUSwitch(t *testing.T) {
	off := readFile(t, shipped)
	intel, changed, err := SetGPU([]byte(off), "intel")
	if err != nil || !changed ||
		!strings.Contains(string(intel), "    devices:\n      - /dev/dri:/dev/dri\n") ||
		!strings.Contains(string(intel), "    # deploy:\n") {
		t.Fatalf("intel: changed %v, err %v\n%s", changed, err, intel)
	}
	nvidia, _, err := SetGPU(intel, "nvidia")
	if err != nil || strings.Contains(string(nvidia), "    devices:\n      - /dev/dri") ||
		!strings.Contains(string(nvidia), "    deploy:\n") {
		t.Fatalf("intel → nvidia: %v\n%s", err, nvidia)
	}
	back, _, err := SetGPU(nvidia, "intel")
	uncomment := func(b []byte) string { return strings.ReplaceAll(string(b), "# ", "") }
	if err != nil || uncomment(back) != uncomment(intel) ||
		!strings.Contains(string(back), "    devices:\n      - /dev/dri:/dev/dri\n") ||
		strings.Contains(string(back), "\n    deploy:") {
		t.Fatalf("nvidia → intel: %v\n%s", err, back)
	}
	for name, in := range map[string][]byte{"intel": intel, "nvidia": nvidia} {
		got, changed, err := SetGPU(in, "")
		if err != nil || !changed || uncomment(got) != uncomment([]byte(off)) {
			t.Fatalf("%s → off: changed %v, err %v\n%s", name, changed, err, got)
		}
	}
	// a file with only the NVIDIA markers (Intel block edited by hand): nvidia
	// and off still work, intel refuses
	onlyNvidia := strings.Replace(
		strings.Replace(off, "    # streamiq:gpu-intel\n", "", 1), "    # streamiq:gpu-intel end\n", "", 1)
	if _, _, err := SetGPU([]byte(onlyNvidia), "nvidia"); err != nil {
		t.Fatal(err)
	}
	if _, _, err := SetGPU([]byte(onlyNvidia), "intel"); !errors.Is(err, errShape) {
		t.Fatalf("intel without its markers: %v", err)
	}
}

// The GPU check reads a recorded vainfo (Raptor Lake, iHD): the decode codecs
// in HWDecodes order, the 10-bit flags, and the full H.264 encoder.
func TestParseVainfo(t *testing.T) {
	rec := readFile(t, "testdata/vainfo-raptorlake.txt")
	decode, enc := parseVainfo([]byte(rec))
	if want := "h264,hevc,hevc-10bit,mpeg2video,vc1,vp9,vp9-10bit,av1"; strings.Join(decode, ",") != want || !enc {
		t.Fatalf("decode %v (want %s), encode %v", decode, want, enc)
	}
	for _, c := range decode {
		if !slices.Contains(HWDecodes, c) {
			t.Fatalf("%q not in HWDecodes", c)
		}
	}
	// only the low-power encoder (e.g. without the full one): no H.264 encode
	lp := strings.ReplaceAll(rec, "VAEntrypointEncSlice\n", "VAEntrypointFEI\n")
	if _, enc := parseVainfo([]byte(lp)); enc {
		t.Fatal("EncSliceLP counted as the encoder")
	}
	if decode, enc := parseVainfo([]byte("libva error: /dev/dri/renderD128 not found\n")); decode != nil || enc {
		t.Fatalf("no GPU: %v %v", decode, enc)
	}
}

// QSV has no Docker GPU on Windows: refused before any file is read.
func TestGPUCLIIntelWindows(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("Windows only")
	}
	var out strings.Builder
	err := GPUCLI(t.Context(), "missing.yml", "missing.env", "intel", func() error { return nil }, &out)
	if err == nil || !strings.Contains(err.Error(), "native Jellyfin") {
		t.Fatalf("err %v", err)
	}
}

// A hand-written line may carry spaces or a trailing comma; an unknown codec stops the gateway.
func TestParseHWDecode(t *testing.T) {
	if got, err := ParseHWDecode(" h264, hevc-10bit,"); err != nil || strings.Join(got, ",") != "h264,hevc-10bit" {
		t.Fatalf("%v %v", got, err)
	}
	if got, err := ParseHWDecode(""); err != nil || got != nil {
		t.Fatalf("empty: %v %v", got, err)
	}
	if _, err := ParseHWDecode("h264,x265"); err == nil {
		t.Fatal("x265 accepted")
	}
}

// gpu intel names what the GPU decodes and warns when HEVC is left to the CPU.
func TestDecodeReport(t *testing.T) {
	const warn = "Warning: this GPU decodes no HEVC, so HEVC files are decoded on the CPU (encoding stays on the GPU).\n"
	for _, c := range []struct {
		decode []string
		want   string
	}{
		{[]string{"h264", "hevc", "hevc-10bit"}, "Hardware decoding: h264, hevc, hevc-10bit\n"},
		{[]string{"h264", "vc1"}, "Hardware decoding: h264, vc1\n" + warn},
		{nil, "Hardware decoding: none (vainfo lists no decoder)\n" + warn},
	} {
		if got := decodeReport(c.decode); got != c.want {
			t.Errorf("%v: %q, want %q", c.decode, got, c.want)
		}
	}
}
