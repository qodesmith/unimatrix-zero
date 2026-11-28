package main

import (
	"os"
	"strings"
	"testing"
)

func TestMachinePathHoldsWindowsOwnFoldersOnly(t *testing.T) {
	path, err := machinePath()
	if err != nil {
		t.Fatal(err)
	}

	system := strings.ToLower(os.Getenv("SystemRoot") + `\system32`)
	if !strings.Contains(strings.ToLower(path), system) {
		t.Errorf("%q has no %q", path, system)
	}

	if strings.Contains(path, "%") {
		t.Errorf("%q has a name left unexpanded", path)
	}

	home := strings.ToLower(os.Getenv("USERPROFILE"))
	for _, folder := range strings.Split(strings.ToLower(path), ";") {
		if home != "" && strings.HasPrefix(folder, home) {
			t.Errorf("%q holds the account's own folder %q", path, folder)
		}
	}
}
