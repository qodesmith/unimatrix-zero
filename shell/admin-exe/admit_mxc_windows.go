package main

import (
	"fmt"
	"syscall"
	"unsafe"
)

const (
	readControl             = 0x00020000
	writeDac                = 0x00040000
	seKernelObject          = 6
	daclSecurityInformation = 0x4
	protectedDacl           = 0x80000000
	sddlRevision1           = 1

	appPackageAccess = "0x12008B"
)

var (
	advapi32 = syscall.NewLazyDLL("advapi32.dll")

	sdFromString    = advapi32.NewProc("ConvertStringSecurityDescriptorToSecurityDescriptorW")
	daclOfSd        = advapi32.NewProc("GetSecurityDescriptorDacl")
	setSecurityInfo = advapi32.NewProc("SetSecurityInfo")
)

// A command under MXC gets in through the AC entry: never widen its access.
func pipeSecurity(user string) string {
	return "D:P(A;;GRGW;;;" + user + ")(A;;GRGW;;;BA)(A;;" + appPackageAccess + ";;;AC)"
}

func admitMxc(pipe string) error {
	user, err := currentUserSid()
	if err != nil {
		return err
	}

	sddl, err := syscall.UTF16PtrFromString(pipeSecurity(user))
	if err != nil {
		return err
	}

	var sd uintptr
	if r, _, err := sdFromString.Call(uintptr(unsafe.Pointer(sddl)), sddlRevision1, uintptr(unsafe.Pointer(&sd)), 0); r == 0 {
		return err
	}
	defer syscall.LocalFree(syscall.Handle(sd))

	var present, defaulted int32
	var dacl uintptr
	if r, _, err := daclOfSd.Call(sd, uintptr(unsafe.Pointer(&present)), uintptr(unsafe.Pointer(&dacl)), uintptr(unsafe.Pointer(&defaulted))); r == 0 {
		return err
	}

	h, err := open(pipe, readControl|writeDac)
	if err != nil {
		return err
	}
	defer syscall.CloseHandle(h)

	if r, _, _ := setSecurityInfo.Call(uintptr(h), seKernelObject, daclSecurityInformation|protectedDacl, 0, 0, dacl, 0); r != 0 {
		return syscall.Errno(r)
	}

	return nil
}

func currentUserSid() (string, error) {
	token, err := syscall.OpenCurrentProcessToken()
	if err != nil {
		return "", err
	}
	defer token.Close()

	user, err := token.GetTokenUser()
	if err != nil {
		return "", fmt.Errorf("couldn't read this account: %w", err)
	}

	return user.User.Sid.String()
}
