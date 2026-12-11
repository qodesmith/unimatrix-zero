package main

import (
	"strings"
	"syscall"
	"testing"
	"unsafe"
)

var (
	createNamedPipe = kernel32.NewProc("CreateNamedPipeW")
	sdToString      = advapi32.NewProc("ConvertSecurityDescriptorToStringSecurityDescriptorW")
	getSecurityInfo = advapi32.NewProc("GetSecurityInfo")
)

// listen makes instances the way Node does, with Windows' default security.
func listen(t *testing.T, name string, instances int) []syscall.Handle {
	t.Helper()

	p, _ := syscall.UTF16PtrFromString(name)
	handles := make([]syscall.Handle, 0, instances)

	for range instances {
		h, _, err := createNamedPipe.Call(uintptr(unsafe.Pointer(p)), 3, 0, 255, 4096, 4096, 0, 0)
		if syscall.Handle(h) == syscall.InvalidHandle {
			t.Fatalf("couldn't make the pipe: %v", err)
		}

		handles = append(handles, syscall.Handle(h))
	}

	t.Cleanup(func() {
		for _, h := range handles {
			syscall.CloseHandle(h)
		}
	})

	return handles
}

func daclOf(t *testing.T, name string) string {
	t.Helper()

	p, _ := syscall.UTF16PtrFromString(name)

	h, err := syscall.CreateFile(p, readControl, 0, nil, syscall.OPEN_EXISTING, 0, 0)
	if err != nil {
		t.Fatalf("couldn't open the pipe to read its security: %v", err)
	}
	defer syscall.CloseHandle(h)

	var sd uintptr
	if r, _, _ := getSecurityInfo.Call(uintptr(h), seKernelObject, daclSecurityInformation, 0, 0, 0, 0, uintptr(unsafe.Pointer(&sd))); r != 0 {
		t.Fatalf("couldn't read the pipe's security: %v", syscall.Errno(r))
	}
	defer syscall.LocalFree(syscall.Handle(sd))

	var text *uint16
	if r, _, err := sdToString.Call(sd, 1, daclSecurityInformation, uintptr(unsafe.Pointer(&text)), 0); r == 0 {
		t.Fatalf("couldn't print the pipe's security: %v", err)
	}
	defer syscall.LocalFree(syscall.Handle(unsafe.Pointer(text)))

	return syscall.UTF16ToString(unsafe.Slice(text, 1024))
}

func currentUser(t *testing.T) string {
	t.Helper()

	token, err := syscall.OpenCurrentProcessToken()
	if err != nil {
		t.Fatal(err)
	}
	defer token.Close()

	user, err := token.GetTokenUser()
	if err != nil {
		t.Fatal(err)
	}

	sid, err := user.User.Sid.String()
	if err != nil {
		t.Fatal(err)
	}

	return sid
}

func TestSecureLetsAppPackagesReadAndWriteDataOnly(t *testing.T) {
	name := `\\.\pipe\uz-admin-secure-test-` + t.Name()
	listen(t, name, 3)

	if err := secure(name); err != nil {
		t.Fatal(err)
	}

	// Seen live (#406): a command inside MXC opens the pipe only with an entry
	// for the user and one for all app packages.
	want := "D:P(A;;0x12019f;;;" + currentUser(t) + ")(A;;0x12008b;;;AC)"
	if got := daclOf(t, name); !strings.EqualFold(got, want) {
		t.Errorf("the pipe's security is %q, want %q", got, want)
	}
}

func TestDialOpensASecuredPipe(t *testing.T) {
	name := `\\.\pipe\uz-admin-dial-test-` + t.Name()
	listen(t, name, 2)

	if err := secure(name); err != nil {
		t.Fatal(err)
	}

	conn, err := dial(name)
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	defer conn.Close()

	if _, err := conn.Write([]byte("{}\n")); err != nil {
		t.Errorf("couldn't write to the pipe: %v", err)
	}
}
