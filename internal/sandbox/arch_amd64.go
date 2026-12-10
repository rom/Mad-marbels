//go:build linux && amd64

package sandbox

import "golang.org/x/sys/unix"

const (
	// auditArch is the only architecture the seccomp filter accepts; system
	// calls of any other ABI (e.g. 32-bit int 0x80) kill the process.
	auditArch = unix.AUDIT_ARCH_X86_64
	// x32Bit marks x32 ABI system call numbers, which are rejected.
	x32Bit = 0x40000000 // __X32_SYSCALL_BIT
)

// deniedArch are amd64-only system calls the server never needs.
var deniedArch = []uintptr{
	unix.SYS_IOPL, unix.SYS_IOPERM, unix.SYS_MODIFY_LDT,
	unix.SYS_USELIB, unix.SYS_USTAT, unix.SYS_SYSFS, unix.SYS__SYSCTL,
	unix.SYS_CREATE_MODULE, unix.SYS_GET_KERNEL_SYMS, unix.SYS_QUERY_MODULE,
	unix.SYS_NFSSERVCTL,
}
