//go:build linux && (amd64 || arm64)

package sandbox

import (
	"fmt"
	"unsafe"

	"golang.org/x/sys/unix"
)

// Classic BPF opcodes used by the filter.
const (
	bpfLdWAbs = 0x20 // BPF_LD  | BPF_W   | BPF_ABS
	bpfJeqK   = 0x15 // BPF_JMP | BPF_JEQ | BPF_K
	bpfJgeK   = 0x35 // BPF_JMP | BPF_JGE | BPF_K
	bpfJsetK  = 0x45 // BPF_JMP | BPF_JSET | BPF_K
	bpfRetK   = 0x06 // BPF_RET | BPF_K

	// offsets in struct seccomp_data
	offNr   = 0
	offArch = 4
	// low 32 bits of args[0] and args[2]; amd64 and arm64 are little endian
	offArg0Lo = 16
	offArg2Lo = 32

	// ipprotoMPTCP is IPPROTO_MPTCP. Landlock's TCP bind/connect rules only
	// cover plain TCP sockets, and since Go 1.24 net.Listen uses MPTCP by
	// default, so new MPTCP sockets are refused (EPROTONOSUPPORT, which
	// makes the net package fall back to plain TCP). Listeners created
	// before Apply keep working whatever their protocol.
	ipprotoMPTCP = 262
)

// cloneNamespaceFlags are the CLONE_NEW* flags that fit into clone(2)'s
// flags argument. The Go runtime creates threads with CLONE_VM|CLONE_FS|
// CLONE_FILES|CLONE_SIGHAND|CLONE_SYSVSEM|CLONE_THREAD and never sets any of
// them. (CLONE_NEWTIME is 0x80, which overlaps the exit signal byte of
// clone(2); it is only usable through clone3 and unshare, both denied.)
const cloneNamespaceFlags = unix.CLONE_NEWNS | unix.CLONE_NEWCGROUP | unix.CLONE_NEWUTS |
	unix.CLONE_NEWIPC | unix.CLONE_NEWUSER | unix.CLONE_NEWPID | unix.CLONE_NEWNET

// allowedFamilies are the only socket families socket(2)/socketpair(2) may
// create. Others (netlink, packet, vsock, bluetooth, alg, ...) fail with
// EAFNOSUPPORT.
var allowedFamilies = []uint32{unix.AF_UNIX, unix.AF_INET, unix.AF_INET6}

// deniedCommon are system calls a running web server never needs. They fail
// with EPERM. Nothing here is used by the Go runtime after start-up (threads,
// signals, timers, epoll, accept, file I/O and rename stay allowed).
var deniedCommon = []uintptr{
	// running programs
	unix.SYS_EXECVE, unix.SYS_EXECVEAT,
	// tracing and other processes' memory
	unix.SYS_PTRACE, unix.SYS_PROCESS_VM_READV, unix.SYS_PROCESS_VM_WRITEV,
	unix.SYS_KCMP, unix.SYS_PIDFD_GETFD,
	// kernel modules, kexec, reboot
	unix.SYS_INIT_MODULE, unix.SYS_FINIT_MODULE, unix.SYS_DELETE_MODULE,
	unix.SYS_KEXEC_LOAD, unix.SYS_KEXEC_FILE_LOAD, unix.SYS_REBOOT,
	// mounts, root changes, namespaces
	unix.SYS_MOUNT, unix.SYS_UMOUNT2, unix.SYS_PIVOT_ROOT, unix.SYS_CHROOT,
	unix.SYS_UNSHARE, unix.SYS_SETNS, unix.SYS_OPEN_TREE, unix.SYS_MOVE_MOUNT,
	unix.SYS_FSOPEN, unix.SYS_FSCONFIG, unix.SYS_FSMOUNT, unix.SYS_FSPICK,
	unix.SYS_MOUNT_SETATTR,
	// large kernel attack surface
	unix.SYS_BPF, unix.SYS_PERF_EVENT_OPEN, unix.SYS_USERFAULTFD,
	unix.SYS_KEYCTL, unix.SYS_ADD_KEY, unix.SYS_REQUEST_KEY,
	unix.SYS_IO_URING_SETUP, unix.SYS_IO_URING_ENTER, unix.SYS_IO_URING_REGISTER,
	unix.SYS_OPEN_BY_HANDLE_AT, unix.SYS_NAME_TO_HANDLE_AT,
	unix.SYS_FANOTIFY_INIT, unix.SYS_QUOTACTL, unix.SYS_ACCT,
	unix.SYS_SWAPON, unix.SYS_SWAPOFF, unix.SYS_SYSLOG, unix.SYS_VHANGUP,
	unix.SYS_LOOKUP_DCOOKIE, unix.SYS_PERSONALITY,
	unix.SYS_MOVE_PAGES, unix.SYS_MBIND, unix.SYS_SET_MEMPOLICY, unix.SYS_MIGRATE_PAGES,
	// clock and host identity
	unix.SYS_SETTIMEOFDAY, unix.SYS_CLOCK_SETTIME, unix.SYS_CLOCK_ADJTIME, unix.SYS_ADJTIMEX,
	unix.SYS_SETHOSTNAME, unix.SYS_SETDOMAINNAME,
	// identity changes: privileges were dropped before the filter is loaded
	unix.SYS_SETUID, unix.SYS_SETGID, unix.SYS_SETREUID, unix.SYS_SETREGID,
	unix.SYS_SETRESUID, unix.SYS_SETRESGID, unix.SYS_SETFSUID, unix.SYS_SETFSGID,
	unix.SYS_SETGROUPS, unix.SYS_CAPSET,
	// the sandbox is sealed: no new Landlock domains
	unix.SYS_LANDLOCK_CREATE_RULESET, unix.SYS_LANDLOCK_ADD_RULE, unix.SYS_LANDLOCK_RESTRICT_SELF,
}

// DeniedSyscalls returns the system call numbers the filter rejects with
// EPERM (clone3, socket families and clone flags are handled separately).
func DeniedSyscalls() []uintptr {
	return append(append([]uintptr{}, deniedCommon...), deniedArch...)
}

func stmt(code uint16, k uint32) unix.SockFilter { return unix.SockFilter{Code: code, K: k} }
func jump(code uint16, k uint32, jt, jf uint8) unix.SockFilter {
	return unix.SockFilter{Code: code, Jt: jt, Jf: jf, K: k}
}
func retErrno(e unix.Errno) unix.SockFilter {
	return stmt(bpfRetK, unix.SECCOMP_RET_ERRNO|uint32(e))
}

// argCheck returns a block that, for system call nr, loads the low 32 bits
// of the first argument and runs body (which must end in a return). For any
// other system call the block is skipped with the system call number still
// in the accumulator.
func argCheck(nr uintptr, body ...unix.SockFilter) []unix.SockFilter {
	b := []unix.SockFilter{
		jump(bpfJeqK, uint32(nr), 0, uint8(len(body)+1)),
		stmt(bpfLdWAbs, offArg0Lo),
	}
	return append(b, body...)
}

// familyCheck allows the families in allowedFamilies and returns
// EAFNOSUPPORT for everything else. It expects the family in the
// accumulator.
func familyCheck() []unix.SockFilter {
	n := len(allowedFamilies)
	var b []unix.SockFilter
	for i, f := range allowedFamilies {
		// jump to the final "allow" (skip the remaining compares and the
		// errno return)
		b = append(b, jump(bpfJeqK, f, uint8(n-i), 0))
	}
	return append(b, retErrno(unix.EAFNOSUPPORT), stmt(bpfRetK, unix.SECCOMP_RET_ALLOW))
}

// buildFilter assembles the classic BPF program.
func buildFilter() []unix.SockFilter {
	f := []unix.SockFilter{
		// 1. architecture: anything but the native ABI kills the process
		stmt(bpfLdWAbs, offArch),
		jump(bpfJeqK, auditArch, 1, 0),
		stmt(bpfRetK, unix.SECCOMP_RET_KILL_PROCESS),
		stmt(bpfLdWAbs, offNr),
	}
	if x32Bit != 0 {
		// 2. reject the x32 ABI (system call numbers with bit 30 set)
		f = append(f, jump(bpfJgeK, x32Bit, 0, 1), retErrno(unix.EPERM))
	}
	// 3. clone3 passes its flags in memory, which BPF cannot inspect.
	// ENOSYS makes callers fall back to clone(2), whose flags are checked.
	f = append(f, jump(bpfJeqK, uint32(unix.SYS_CLONE3), 0, 1), retErrno(unix.ENOSYS))
	// 4. plain deny list
	for _, nr := range DeniedSyscalls() {
		f = append(f, jump(bpfJeqK, uint32(nr), 0, 1), retErrno(unix.EPERM))
	}
	// 5. argument checks (each block ends in a return)
	f = append(f, argCheck(unix.SYS_CLONE,
		jump(bpfJsetK, cloneNamespaceFlags, 0, 1),
		retErrno(unix.EPERM),
		stmt(bpfRetK, unix.SECCOMP_RET_ALLOW))...)
	f = append(f, argCheck(unix.SYS_SOCKET, append([]unix.SockFilter{
		// args[0] (family) is in the accumulator; check args[2] first
		stmt(bpfLdWAbs, offArg2Lo),
		jump(bpfJeqK, ipprotoMPTCP, 0, 1),
		retErrno(unix.EPROTONOSUPPORT),
		stmt(bpfLdWAbs, offArg0Lo),
	}, familyCheck()...)...)...)
	f = append(f, argCheck(unix.SYS_SOCKETPAIR, familyCheck()...)...)
	// 6. everything else is allowed
	return append(f, stmt(bpfRetK, unix.SECCOMP_RET_ALLOW))
}

// applySeccomp installs the filter on all threads (SECCOMP_FILTER_FLAG_TSYNC,
// which also sets no_new_privs on every thread). The calling thread must
// have no_new_privs set. It returns the number of plainly denied syscalls.
func applySeccomp() (int, error) {
	f := buildFilter()
	prog := unix.SockFprog{Len: uint16(len(f)), Filter: &f[0]}
	r, _, e := unix.Syscall(unix.SYS_SECCOMP, unix.SECCOMP_SET_MODE_FILTER, unix.SECCOMP_FILTER_FLAG_TSYNC, uintptr(unsafe.Pointer(&prog)))
	if e != 0 {
		return 0, fmt.Errorf("seccomp(SET_MODE_FILTER): %w", e)
	}
	if r != 0 {
		return 0, fmt.Errorf("thread %d could not be synchronised", r)
	}
	return len(DeniedSyscalls()), nil
}
