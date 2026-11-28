package main

import "testing"

func TestExpandPercent(t *testing.T) {
	values := map[string]string{"SystemRoot": `C:\Windows`}
	lookup := func(name string) (string, bool) {
		value, ok := values[name]
		return value, ok
	}

	got := expandPercent(`%SystemRoot%\system32;%SystemRoot%;%NoSuchName%\bin;C:\Tools`, lookup)
	want := `C:\Windows\system32;C:\Windows;%NoSuchName%\bin;C:\Tools`

	if got != want {
		t.Errorf("got %q, want %q", got, want)
	}
}
