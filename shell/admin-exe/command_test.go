//go:build !windows

package main

import (
	"bytes"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func nothing(*exec.Cmd) {}

func TestRunCommand(t *testing.T) {
	cwd, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}

	var stdout, stderr bytes.Buffer
	code, err := runCommand([]string{"sh", "-c", `pwd; echo "$1" >&2; exit 3`, "sh", "a b"}, cwd, &stdout, &stderr, nothing)

	if err != nil || code != 3 {
		t.Fatalf("got %d, %v", code, err)
	}

	if strings.TrimSpace(stdout.String()) != cwd || stderr.String() != "a b\n" {
		t.Errorf("got %q, %q", stdout.String(), stderr.String())
	}
}

func TestRunCommandHasNoStdin(t *testing.T) {
	var stdout, stderr bytes.Buffer
	code, err := runCommand([]string{"sh", "-c", "cat; echo done"}, "", &stdout, &stderr, nothing)

	if err != nil || code != 0 || stdout.String() != "done\n" {
		t.Errorf("got %d, %v, %q", code, err, stdout.String())
	}
}

func TestRunCommandFallsBackFromAMissingFolder(t *testing.T) {
	here, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}

	var stdout, stderr bytes.Buffer
	code, err := runCommand([]string{"sh", "-c", "pwd -P"}, filepath.Join(t.TempDir(), "gone"), &stdout, &stderr, nothing)

	if err != nil || code != 0 {
		t.Fatalf("got %d, %v", code, err)
	}

	want, _ := filepath.EvalSymlinks(here)
	if got := strings.TrimSpace(stdout.String()); got != want {
		t.Errorf("ran in %q, want %q", got, want)
	}
}

func TestRunCommandThatCantStart(t *testing.T) {
	var stdout, stderr bytes.Buffer

	if _, err := runCommand([]string{"uz-no-such-program"}, "", &stdout, &stderr, nothing); err == nil {
		t.Error("no error")
	}
}

func TestRunCommandFindsARelativeProgramInTheFolder(t *testing.T) {
	cwd := t.TempDir()
	if err := os.WriteFile(filepath.Join(cwd, "fix.sh"), []byte("#!/bin/sh\necho fixed\n"), 0o755); err != nil {
		t.Fatal(err)
	}

	var stdout, stderr bytes.Buffer
	code, err := runCommand([]string{"./fix.sh"}, cwd, &stdout, &stderr, nothing)

	if err != nil || code != 0 || stdout.String() != "fixed\n" {
		t.Errorf("got %d, %v, %q", code, err, stdout.String())
	}
}

func TestRunCommandDoesntWaitOnAProgramLeftRunning(t *testing.T) {
	var stdout, stderr bytes.Buffer
	code, err := runCommand([]string{"sh", "-c", "echo started; sleep 30 & exit 0"}, "", &stdout, &stderr, nothing)

	if err != nil || code != 0 || stdout.String() != "started\n" {
		t.Errorf("got %d, %v, %q", code, err, stdout.String())
	}
}

func TestProgram(t *testing.T) {
	for _, c := range []struct{ name, cwd, want string }{
		{"net", "/tree", "net"},
		{"./fix.sh", "/tree", "/tree/fix.sh"},
		{"tools/fix.sh", "/tree", "/tree/tools/fix.sh"},
		{"/bin/sh", "/tree", "/bin/sh"},
		{"./fix.sh", "", "./fix.sh"},
	} {
		if got := program(c.name, c.cwd); got != c.want {
			t.Errorf("%q in %q: got %q, want %q", c.name, c.cwd, got, c.want)
		}
	}
}
