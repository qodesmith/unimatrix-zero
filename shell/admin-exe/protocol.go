package main

import (
	"bufio"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sync"
)

const (
	usage      = "usage: uz-admin <command> [arguments]"
	notRunning = "uz-admin: Unimatrix Zero isn't running, so it can't ask for admin rights."
	closed     = "uz-admin: Unimatrix Zero closed before the command finished."

	cantStart = 127
)

type settings struct {
	Pipe string `json:"pipe"`
}

type askRequest struct {
	Role string   `json:"role"`
	Cwd  string   `json:"cwd"`
	Args []string `json:"args"`
}

type runRequest struct {
	Role  string `json:"role"`
	Nonce string `json:"nonce"`
}

type command struct {
	Args []string `json:"args"`
	Cwd  string   `json:"cwd"`
}

type outLine struct {
	Out string `json:"out"`
}

type errLine struct {
	Err string `json:"err"`
}

type exitLine struct {
	Exit int `json:"exit"`
}

type reply struct {
	Out     *string `json:"out"`
	Err     *string `json:"err"`
	Exit    *int    `json:"exit"`
	Message string  `json:"message"`
}

func readSettings() (settings, error) {
	exe, err := os.Executable()
	if err != nil {
		return settings{}, err
	}

	data, err := os.ReadFile(filepath.Join(filepath.Dir(exe), "uz-admin.json"))
	if err != nil {
		return settings{}, err
	}

	return parseSettings(data)
}

func parseSettings(data []byte) (settings, error) {
	var s settings
	if err := json.Unmarshal(data, &s); err != nil {
		return settings{}, err
	}

	if s.Pipe == "" {
		return settings{}, errors.New("pipe is required")
	}

	return s, nil
}

// lineWriter sends each message as one Write, so the command's stdout and
// stderr, which arrive on two goroutines, never mix inside a line.
type lineWriter struct {
	mu sync.Mutex
	w  io.Writer
}

func (l *lineWriter) send(message any) error {
	data, err := json.Marshal(message)
	if err != nil {
		return err
	}

	l.mu.Lock()
	defer l.mu.Unlock()

	_, err = l.w.Write(append(data, '\n'))

	return err
}

// stream never reports a failed send: os/exec would stop reading the command's
// output, and a command that has admin rights would then hang on a full pipe.
type stream struct {
	lines *lineWriter
	err   bool
}

func (s stream) Write(p []byte) (int, error) {
	if len(p) == 0 {
		return 0, nil
	}

	text := base64.StdEncoding.EncodeToString(p)

	if s.err {
		_ = s.lines.send(errLine{text})
	} else {
		_ = s.lines.send(outLine{text})
	}

	return len(p), nil
}

func ask(conn io.ReadWriter, cwd string, args []string, stdout, stderr io.Writer) int {
	lines := &lineWriter{w: conn}
	if err := lines.send(askRequest{Role: "ask", Cwd: cwd, Args: args}); err != nil {
		fmt.Fprintln(stderr, notRunning)
		return 1
	}

	reader := bufio.NewReader(conn)

	for {
		line, err := reader.ReadBytes('\n')

		if code, done := answer(line, stdout, stderr); done {
			return code
		}

		if err != nil {
			fmt.Fprintln(stderr, closed)
			return 1
		}
	}
}

// answer skips a line it can't read, so a field the app adds later doesn't end
// the command.
func answer(line []byte, stdout, stderr io.Writer) (code int, done bool) {
	var r reply
	if json.Unmarshal(line, &r) != nil {
		return 0, false
	}

	writeDecoded(stdout, r.Out)
	writeDecoded(stderr, r.Err)

	if r.Exit == nil {
		return 0, false
	}

	if r.Message != "" {
		fmt.Fprintln(stderr, r.Message)
	}

	return *r.Exit, true
}

func writeDecoded(w io.Writer, text *string) {
	if text == nil {
		return
	}

	if data, err := base64.StdEncoding.DecodeString(*text); err == nil {
		_, _ = w.Write(data)
	}
}

type runner func(args []string, cwd string, stdout, stderr io.Writer) (int, error)

func elevated(conn io.ReadWriter, nonce string, run runner) int {
	lines := &lineWriter{w: conn}
	if err := lines.send(runRequest{Role: "run", Nonce: nonce}); err != nil {
		return 1
	}

	// One read, then writes only: the pipe's handle does one thing at a time.
	line, _ := bufio.NewReader(conn).ReadBytes('\n')

	var c command
	if json.Unmarshal(line, &c) != nil || len(c.Args) == 0 {
		return 1
	}

	code, err := run(c.Args, c.Cwd, stream{lines, false}, stream{lines, true})
	if err != nil {
		_, _ = fmt.Fprintf(stream{lines, true}, "uz-admin: %v\n", err)
		code = cantStart
	}

	_ = lines.send(exitLine{code})

	return code
}
