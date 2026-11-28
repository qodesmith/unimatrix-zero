package main

import (
	"errors"
	"os"
	"syscall"
	"unsafe"
)

const environmentKey = `SYSTEM\CurrentControlSet\Control\Session Manager\Environment`

// machinePath is Windows' own PATH, without the folders an account adds to its
// own, which that account can write to (ADR 0029).
func machinePath() (string, error) {
	keyName, err := syscall.UTF16PtrFromString(environmentKey)
	if err != nil {
		return "", err
	}

	var key syscall.Handle
	if err := syscall.RegOpenKeyEx(syscall.HKEY_LOCAL_MACHINE, keyName, 0, syscall.KEY_QUERY_VALUE, &key); err != nil {
		return "", err
	}
	defer syscall.RegCloseKey(key)

	valueName, err := syscall.UTF16PtrFromString("Path")
	if err != nil {
		return "", err
	}

	var kind, size uint32
	if err := syscall.RegQueryValueEx(key, valueName, nil, &kind, nil, &size); err != nil {
		return "", err
	}

	if size < 2 {
		return "", errors.New("Windows' own PATH is empty")
	}

	value := make([]uint16, size/2)
	if err := syscall.RegQueryValueEx(key, valueName, nil, &kind, (*byte)(unsafe.Pointer(&value[0])), &size); err != nil {
		return "", err
	}

	return expandPercent(syscall.UTF16ToString(value), os.LookupEnv), nil
}
