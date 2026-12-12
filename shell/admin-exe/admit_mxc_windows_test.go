package main

import (
	"syscall"
	"testing"
	"unsafe"
)

const (
	pipeAccessDuplex       = 3
	pipeTypeByte           = 0
	pipeUnlimitedInstances = 255
)

var (
	kernel32        = syscall.NewLazyDLL("kernel32.dll")
	createNamedPipe = kernel32.NewProc("CreateNamedPipeW")
	sdToString      = advapi32.NewProc("ConvertSecurityDescriptorToStringSecurityDescriptorW")
	getSecurityInfo = advapi32.NewProc("GetSecurityInfo")
)

// listen makes instances the way Node does.
func listen(t *testing.T, name string, instances int, sa *syscall.SecurityAttributes) {
	t.Helper()

	p, _ := syscall.UTF16PtrFromString(name)
	handles := make([]syscall.Handle, 0, instances)

	for range instances {
		h, _, err := createNamedPipe.Call(uintptr(unsafe.Pointer(p)), pipeAccessDuplex, pipeTypeByte, pipeUnlimitedInstances, 4096, 4096, 0, uintptr(unsafe.Pointer(sa)))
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
}

func daclOf(t *testing.T, name string) string {
	t.Helper()

	h, err := open(name, readControl)
	if err != nil {
		t.Fatalf("couldn't open the pipe to read its security: %v", err)
	}
	defer syscall.CloseHandle(h)

	var sd uintptr
	if r, _, _ := getSecurityInfo.Call(uintptr(h), seKernelObject, daclSecurityInformation, 0, 0, 0, 0, uintptr(unsafe.Pointer(&sd))); r != 0 {
		t.Fatalf("couldn't read the pipe's security: %v", syscall.Errno(r))
	}
	defer syscall.LocalFree(syscall.Handle(sd))

	return daclText(t, sd)
}

// printed writes a DACL the way Windows prints one, which names some accounts
// by alias, such as SY for SYSTEM.
func printed(t *testing.T, sddl string) string {
	t.Helper()

	p, _ := syscall.UTF16PtrFromString(sddl)

	var sd uintptr
	if r, _, err := sdFromString.Call(uintptr(unsafe.Pointer(p)), sddlRevision1, uintptr(unsafe.Pointer(&sd)), 0); r == 0 {
		t.Fatalf("couldn't read %q: %v", sddl, err)
	}
	defer syscall.LocalFree(syscall.Handle(sd))

	return daclText(t, sd)
}

func daclText(t *testing.T, sd uintptr) string {
	t.Helper()

	var text *uint16
	var n uint32
	if r, _, err := sdToString.Call(sd, sddlRevision1, daclSecurityInformation, uintptr(unsafe.Pointer(&text)), uintptr(unsafe.Pointer(&n))); r == 0 {
		t.Fatalf("couldn't print the security: %v", err)
	}
	defer syscall.LocalFree(syscall.Handle(unsafe.Pointer(text)))

	return syscall.UTF16ToString(unsafe.Slice(text, n))
}

func TestAdmitMxcLetsAppPackagesReadAndWriteDataOnly(t *testing.T) {
	name := `\\.\pipe\uz-admin-admit-test-` + t.Name()
	listen(t, name, 3, nil)

	if err := admitMxc(name); err != nil {
		t.Fatal(err)
	}

	user, err := currentUserSid()
	if err != nil {
		t.Fatal(err)
	}

	want := printed(t, "D:P(A;;0x12019f;;;"+user+")(A;;0x12019f;;;BA)(A;;0x12008b;;;AC)")
	if got := daclOf(t, name); got != want {
		t.Errorf("the pipe's security is %q, want %q", got, want)
	}
}

// The user holds only what the entry for app packages grants, so a dial that
// asks for more is refused, as it would be under MXC.
func TestDialAsksForNoMoreThanAppPackagesGet(t *testing.T) {
	user, err := currentUserSid()
	if err != nil {
		t.Fatal(err)
	}

	sddl, _ := syscall.UTF16PtrFromString("D:P(A;;" + appPackageAccess + ";;;" + user + ")")

	var sd uintptr
	if r, _, err := sdFromString.Call(uintptr(unsafe.Pointer(sddl)), sddlRevision1, uintptr(unsafe.Pointer(&sd)), 0); r == 0 {
		t.Fatalf("couldn't build the pipe's security: %v", err)
	}
	defer syscall.LocalFree(syscall.Handle(sd))

	name := `\\.\pipe\uz-admin-dial-test-` + t.Name()
	sa := syscall.SecurityAttributes{SecurityDescriptor: sd}
	sa.Length = uint32(unsafe.Sizeof(sa))
	listen(t, name, 1, &sa)

	conn, err := dial(name)
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	defer conn.Close()

	if _, err := conn.Write([]byte("{}\n")); err != nil {
		t.Errorf("couldn't write to the pipe: %v", err)
	}
}
