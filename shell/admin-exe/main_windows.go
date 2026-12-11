package main

import (
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"syscall"
	"time"
)

const (
	createNoWindow = 0x08000000
	pipeBusy       = syscall.Errno(231)
	fileWriteData  = 0x2
)

func main() {
	os.Exit(run(os.Args[1:]))
}

func run(args []string) int {
	if len(args) == 0 {
		fmt.Fprintln(os.Stderr, usage)
		return 2
	}

	if args[0] == "--elevated" {
		return runElevated(args[1:])
	}

	if args[0] == "--admit-mxc" {
		return runAdmitMxc(args[1:])
	}

	s, err := readSettings()
	if err != nil {
		fmt.Fprintln(os.Stderr, notRunning)
		return 1
	}

	conn, err := dial(s.Pipe)
	if err != nil {
		fmt.Fprintln(os.Stderr, notRunning)
		return 1
	}
	defer conn.Close()

	cwd, _ := os.Getwd()

	return ask(conn, cwd, args, os.Stdout, os.Stderr)
}

func runElevated(args []string) int {
	if len(args) != 2 {
		return 2
	}

	conn, err := dial(args[0])
	if err != nil {
		return 1
	}
	defer conn.Close()

	return elevated(conn, args[1], func(args []string, cwd string, stdout, stderr io.Writer) (int, error) {
		path, err := machinePath()
		if err != nil {
			return 0, fmt.Errorf("couldn't read Windows' own PATH: %w", err)
		}

		// The command and what it starts look programs up there alone, so the
		// card's `net` is never a program of that name the AI put on PATH.
		if err := os.Setenv("PATH", path); err != nil {
			return 0, err
		}

		return runCommand(args, cwd, stdout, stderr, func(cmd *exec.Cmd) {
			cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: createNoWindow}
		})
	})
}

func runAdmitMxc(args []string) int {
	if len(args) != 1 {
		return 2
	}

	if err := admitMxc(args[0]); err != nil {
		fmt.Fprintf(os.Stderr, "uz-admin: couldn't open the app's pipe to commands under MXC: %v\n", err)
		return 1
	}

	return 0
}

// dial asks for no more than the pipe grants a command inside MXC.
func dial(pipe string) (*os.File, error) {
	h, err := open(pipe, syscall.GENERIC_READ|fileWriteData)
	if err != nil {
		return nil, err
	}

	return os.NewFile(uintptr(h), pipe), nil
}

// open waits out a busy pipe: the app's pipe is busy for a moment between one
// caller and the next.
func open(pipe string, access uint32) (syscall.Handle, error) {
	name, err := syscall.UTF16PtrFromString(pipe)
	if err != nil {
		return syscall.InvalidHandle, err
	}

	for range 20 {
		h, err := syscall.CreateFile(name, access, 0, nil, syscall.OPEN_EXISTING, 0, 0)
		if !errors.Is(err, pipeBusy) {
			return h, err
		}

		time.Sleep(100 * time.Millisecond)
	}

	return syscall.InvalidHandle, pipeBusy
}
