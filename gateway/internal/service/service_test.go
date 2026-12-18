package service

import (
	"encoding/binary"
	"encoding/xml"
	"strings"
	"testing"
	"unicode/utf16"
)

// The task XML must parse and carry what makes the gateway a long-running,
// visible, per-user process: no run limit, no battery stop, cmd /k + run.
func TestTaskXML(t *testing.T) {
	b := TaskXML(
		`PC\Jo & Co`,
		`C:\Users\Jo & Co\AppData\Local\streamiq\gateway.exe`,
		`C:\Users\Jo & Co\AppData\Local\streamiq`,
	)
	if b[0] != 0xFF || b[1] != 0xFE {
		t.Fatal("want UTF-16LE BOM")
	}
	u := make([]uint16, (len(b)-2)/2)
	for i := range u {
		u[i] = binary.LittleEndian.Uint16(b[2+2*i:])
	}
	doc := string(utf16.Decode(u))
	var task struct {
		UserID  string `xml:"Triggers>LogonTrigger>UserId"`
		Limit   string `xml:"Settings>ExecutionTimeLimit"`
		Battery string `xml:"Settings>StopIfGoingOnBatteries"`
		Command string `xml:"Actions>Exec>Command"`
		Args    string `xml:"Actions>Exec>Arguments"`
		WorkDir string `xml:"Actions>Exec>WorkingDirectory"`
	}
	// encoding/xml refuses a non-UTF-8 declaration; the content is what matters.
	d := xml.NewDecoder(strings.NewReader(strings.Replace(doc, `encoding="UTF-16"`, "", 1)))
	if err := d.Decode(&task); err != nil {
		t.Fatal(err)
	}
	want := map[string][2]string{
		"user":    {task.UserID, `PC\Jo & Co`},
		"limit":   {task.Limit, "PT0S"},
		"battery": {task.Battery, "false"},
		"command": {task.Command, "cmd.exe"},
		"args":    {task.Args, `/k ""C:\Users\Jo & Co\AppData\Local\streamiq\gateway.exe" run"`},
		"workdir": {task.WorkDir, `C:\Users\Jo & Co\AppData\Local\streamiq`},
	}
	for k, v := range want {
		if v[0] != v[1] {
			t.Errorf("%s = %q, want %q", k, v[0], v[1])
		}
	}
}

func TestName(t *testing.T) {
	for dir, want := range map[string]string{
		"/home/jo/.local/share/streamiq": "streamiq-gateway",
		"/home/jo/StreamIQ":              "streamiq-gateway",
		"/srv/Kids Media":                "streamiq-gateway-kids-media",
		"/srv/_x.":                       "streamiq-gateway-x",
		"/srv/streamiq-2":                "streamiq-gateway-streamiq-2",
	} {
		if got := Name("streamiq-gateway", dir); got != want {
			t.Errorf("Name(%q) = %q, want %q", dir, got, want)
		}
	}
}

// The unit runs the gateway as the dir's owner after the data volume is
// mounted, with the host's GODEBUG cleared (UGOS), under the install dir's name.
func TestUnit(t *testing.T) {
	for _, c := range []struct{ dir, name string }{
		{"/volume1/home/jo/streamiq", "streamiq-gateway"},
		{"/volume1/home/jo/streamiq-p", "streamiq-gateway-streamiq-p"},
	} {
		exe := c.dir + "/gateway"
		if got := UnitPath(exe); got != "/etc/systemd/system/"+c.name+".service" {
			t.Errorf("UnitPath = %q", got)
		}
		u := Unit("jo", exe, c.dir)
		for _, line := range []string{
			"User=jo",
			"WorkingDirectory=" + c.dir,
			"Environment=GODEBUG=",
			`RequiresMountsFor="` + c.dir + `"`,
			"After=network-online.target docker.service",
			"Restart=on-failure",
			`ExecStart="` + exe + `" run`,
			"WantedBy=multi-user.target",
		} {
			if !strings.Contains(u, "\n"+line+"\n") {
				t.Errorf("%s: no line %q in\n%s", c.dir, line, u)
			}
		}
	}
}

// A path with a space, a quote or systemd's % stays one literal argument.
func TestUnitEscapes(t *testing.T) {
	u := Unit("jo", `/srv/Kids "50%"/gateway`, `/srv/Kids "50%"`)
	for _, line := range []string{
		`ExecStart="/srv/Kids \"50%%\"/gateway" run`,
		`WorkingDirectory=/srv/Kids "50%%"`,
	} {
		if !strings.Contains(u, "\n"+line+"\n") {
			t.Errorf("no line %q in\n%s", line, u)
		}
	}
}
