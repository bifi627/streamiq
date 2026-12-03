package main

import (
	"os"
	"path/filepath"
	"testing"
)

// gateway enroll --api: replaces the line install.ps1 wrote (CRLF), or creates the file.
func TestSetEnvLine(t *testing.T) {
	p := filepath.Join(t.TempDir(), "gateway.env")
	if err := setEnvLine(p, "STREAMIQ_API_URL", "https://a"); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(p); string(b) != "STREAMIQ_API_URL=https://a\n" {
		t.Fatalf("new file = %q", b)
	}
	crlf := "STREAMIQ_API_URL=https://old\r\nSTREAMIQ_PAGE_PORT=8097\r\n"
	if err := os.WriteFile(p, []byte(crlf), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := setEnvLine(p, "STREAMIQ_API_URL", "https://b"); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(p); string(b) != "STREAMIQ_API_URL=https://b\nSTREAMIQ_PAGE_PORT=8097\n" {
		t.Fatalf("replaced = %q", b)
	}
}
