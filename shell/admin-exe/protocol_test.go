package main

import (
	"bytes"
	"encoding/base64"
	"errors"
	"io"
	"strings"
	"sync"
	"testing"
)

// pipe stands in for the app's end: it replies with fixed lines and keeps what
// the program sent.
type pipe struct {
	io.Reader
	sent bytes.Buffer
}

func (p *pipe) Write(data []byte) (int, error) {
	return p.sent.Write(data)
}

func replies(lines ...string) *pipe {
	return &pipe{Reader: strings.NewReader(strings.Join(lines, ""))}
}

func b64(text string) string {
	return base64.StdEncoding.EncodeToString([]byte(text))
}

func TestParseSettings(t *testing.T) {
	s, err := parseSettings([]byte(`{"pipe": "\\\\.\\pipe\\uz-admin-abc"}`))
	if err != nil {
		t.Fatal(err)
	}

	if s.Pipe != `\\.\pipe\uz-admin-abc` {
		t.Errorf("got %q", s.Pipe)
	}
}

func TestParseSettingsRefuses(t *testing.T) {
	for _, data := range []string{``, `{`, `[]`, `{}`, `{"pipe": ""}`, `{"pipe": 1}`} {
		if _, err := parseSettings([]byte(data)); err == nil {
			t.Errorf("%q: no error", data)
		}
	}
}

func TestAskSendsTheCommandAndRelaysItsOutput(t *testing.T) {
	conn := replies(
		`{"out":"`+b64("There are no entries")+`"}`+"\n",
		`{"err":"`+b64("warning\n")+`"}`+"\n",
		`{"out":"`+b64(" in the list.\n")+`"}`+"\n",
		`{"exit":3}`+"\n",
	)

	var stdout, stderr bytes.Buffer
	code := ask(conn, `C:\Users\me\tree`, []string{"net", "session", "a b"}, &stdout, &stderr)

	want := `{"role":"ask","cwd":"C:\\Users\\me\\tree","args":["net","session","a b"]}` + "\n"
	if got := conn.sent.String(); got != want {
		t.Errorf("sent %q, want %q", got, want)
	}

	if code != 3 {
		t.Errorf("exit: got %d", code)
	}

	if got := stdout.String(); got != "There are no entries in the list.\n" {
		t.Errorf("stdout: got %q", got)
	}

	if got := stderr.String(); got != "warning\n" {
		t.Errorf("stderr: got %q", got)
	}
}

func TestAskPrintsTheExitMessage(t *testing.T) {
	var stdout, stderr bytes.Buffer
	code := ask(replies(`{"exit":1,"message":"uz-admin: You didn't allow this command."}`+"\n"), "", []string{"x"}, &stdout, &stderr)

	if code != 1 || stdout.Len() != 0 || stderr.String() != "uz-admin: You didn't allow this command.\n" {
		t.Errorf("got %d, %q, %q", code, stdout.String(), stderr.String())
	}
}

func TestAskReadsAnExitLineWithNoNewline(t *testing.T) {
	var stdout, stderr bytes.Buffer

	if code := ask(replies(`{"exit":5}`), "", []string{"x"}, &stdout, &stderr); code != 5 || stderr.Len() != 0 {
		t.Errorf("got %d, %q", code, stderr.String())
	}
}

func TestAskSkipsALineItCantRead(t *testing.T) {
	conn := replies(
		"not json\n",
		`{"out":"***"}`+"\n",
		`{"later":true}`+"\n",
		`{"out":"`+b64("ok")+`"}`+"\n",
		`{"exit":0}`+"\n",
	)

	var stdout, stderr bytes.Buffer

	if code := ask(conn, "", []string{"x"}, &stdout, &stderr); code != 0 || stdout.String() != "ok" || stderr.Len() != 0 {
		t.Errorf("got %d, %q, %q", code, stdout.String(), stderr.String())
	}
}

func TestAskWhenTheAppClosesEarly(t *testing.T) {
	var stdout, stderr bytes.Buffer
	code := ask(replies(`{"out":"`+b64("half")+`"}`+"\n"), "", []string{"x"}, &stdout, &stderr)

	if code != 1 || stdout.String() != "half" || stderr.String() != closed+"\n" {
		t.Errorf("got %d, %q, %q", code, stdout.String(), stderr.String())
	}
}

type broken struct{}

func (broken) Read([]byte) (int, error)  { return 0, io.EOF }
func (broken) Write([]byte) (int, error) { return 0, io.ErrClosedPipe }

func TestAskWhenItCantSend(t *testing.T) {
	var stdout, stderr bytes.Buffer

	if code := ask(broken{}, "", []string{"x"}, &stdout, &stderr); code != 1 || stderr.String() != notRunning+"\n" {
		t.Errorf("got %d, %q", code, stderr.String())
	}
}

func TestElevatedRunsTheCommandAndStreamsItsOutput(t *testing.T) {
	conn := replies(`{"args":["net","session"],"cwd":"C:\\tree"}` + "\n")

	code := elevated(conn, "n-1", func(args []string, cwd string, stdout, stderr io.Writer) (int, error) {
		if strings.Join(args, " ") != "net session" || cwd != `C:\tree` {
			t.Errorf("ran %q in %q", args, cwd)
		}

		_, _ = stdout.Write([]byte("one\n"))
		_, _ = stderr.Write([]byte("two\n"))
		_, _ = stdout.Write(nil)

		return 4, nil
	})

	want := `{"role":"run","nonce":"n-1"}` + "\n" +
		`{"out":"` + b64("one\n") + `"}` + "\n" +
		`{"err":"` + b64("two\n") + `"}` + "\n" +
		`{"exit":4}` + "\n"

	if got := conn.sent.String(); got != want || code != 4 {
		t.Errorf("exit %d, sent %q, want %q", code, got, want)
	}
}

func TestElevatedWhenTheCommandCantStart(t *testing.T) {
	conn := replies(`{"args":["nope"],"cwd":""}` + "\n")

	code := elevated(conn, "n", func([]string, string, io.Writer, io.Writer) (int, error) {
		return 0, errors.New("no such program")
	})

	want := `{"role":"run","nonce":"n"}` + "\n" +
		`{"err":"` + b64("uz-admin: no such program\n") + `"}` + "\n" +
		`{"exit":127}` + "\n"

	if got := conn.sent.String(); got != want || code != 127 {
		t.Errorf("exit %d, sent %q, want %q", code, got, want)
	}
}

func TestElevatedRunsNothingWithoutACommand(t *testing.T) {
	for _, line := range []string{``, "\n", "not json\n", `{"args":[]}` + "\n", `{"cwd":"C:\\"}` + "\n"} {
		conn := replies(line)

		code := elevated(conn, "n", func([]string, string, io.Writer, io.Writer) (int, error) {
			t.Errorf("%q: ran a command", line)
			return 0, nil
		})

		if want := `{"role":"run","nonce":"n"}` + "\n"; code != 1 || conn.sent.String() != want {
			t.Errorf("%q: exit %d, sent %q", line, code, conn.sent.String())
		}
	}
}

func TestStreamsNeverMixInsideALine(t *testing.T) {
	var sent bytes.Buffer
	lines := &lineWriter{w: &sent}

	var wg sync.WaitGroup
	for _, s := range []stream{{lines, false}, {lines, true}} {
		wg.Go(func() {
			for range 200 {
				_, _ = s.Write([]byte("some output\n"))
			}
		})
	}
	wg.Wait()

	out, err := `{"out":"`+b64("some output\n")+`"}`, `{"err":"`+b64("some output\n")+`"}`
	got := strings.Split(strings.TrimSuffix(sent.String(), "\n"), "\n")

	if len(got) != 400 {
		t.Fatalf("got %d lines", len(got))
	}

	for _, line := range got {
		if line != out && line != err {
			t.Fatalf("mixed line %q", line)
		}
	}
}
