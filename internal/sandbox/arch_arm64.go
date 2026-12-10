//go:build linux && arm64

package sandbox

import "golang.org/x/sys/unix"

const (
	// auditArch is the only architecture the seccomp filter accepts; system
	// calls of any other ABI (e.g. 32-bit compat) kill the process.
	auditArch = unix.AUDIT_ARCH_AARCH64
	x32Bit    = 0 // no x32-style ABI on arm64
)

// deniedArch are arm64-only system calls the server never needs.
var deniedArch = []uintptr{unix.SYS_NFSSERVCTL}
