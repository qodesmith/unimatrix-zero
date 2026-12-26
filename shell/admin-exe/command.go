package main

import (
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

const outputWait = 2 * time.Second

func runCommand(args []string, cwd string, stdout, stderr io.Writer, prepare func(*exec.Cmd)) (int, error) {
	if info, err := os.Stat(cwd); err != nil || !info.IsDir() {
		cwd = ""
	}

	cmd := exec.Command(program(args[0], cwd), args[1:]...)
	cmd.Dir = cwd
	cmd.Stdout = stdout
	cmd.Stderr = stderr
	cmd.WaitDelay = outputWait
	prepare(cmd)

	if err := cmd.Start(); err != nil {
		return 0, err
	}

	_ = cmd.Wait()

	return cmd.ProcessState.ExitCode(), nil
}

// exec would resolve a relative path against System32, not the AI's folder.
func program(name, cwd string) string {
	if cwd == "" || filepath.IsAbs(name) || !strings.ContainsAny(name, `/\`) {
		return name
	}

	return filepath.Join(cwd, name)
}
