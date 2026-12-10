//go:build linux

package sandbox

import (
	"encoding/binary"
	"fmt"
	"os"
	"strings"
	"syscall"
	"unsafe"

	"golang.org/x/sys/unix"
)

// Landlock UAPI (include/uapi/linux/landlock.h), defined here so the code
// does not depend on a particular x/sys version.
const (
	llCreateRulesetVersion = 1 << 0

	llRulePathBeneath = 1

	llFSExecute    = 1 << 0
	llFSWriteFile  = 1 << 1
	llFSReadFile   = 1 << 2
	llFSReadDir    = 1 << 3
	llFSRemoveDir  = 1 << 4
	llFSRemoveFile = 1 << 5
	llFSMakeChar   = 1 << 6
	llFSMakeDir    = 1 << 7
	llFSMakeReg    = 1 << 8
	llFSMakeSock   = 1 << 9
	llFSMakeFifo   = 1 << 10
	llFSMakeBlock  = 1 << 11
	llFSMakeSym    = 1 << 12
	llFSRefer      = 1 << 13 // ABI 2: link/rename across directories
	llFSTruncate   = 1 << 14 // ABI 3
	llFSIoctlDev   = 1 << 15 // ABI 5

	llNetBindTCP    = 1 << 0 // ABI 4
	llNetConnectTCP = 1 << 1 // ABI 4

	llScopeAbstractUnix = 1 << 0 // ABI 6
	llScopeSignal       = 1 << 1 // ABI 6
)

// fileRights are the only rights that may be granted on a non-directory.
const fileRights = llFSExecute | llFSWriteFile | llFSReadFile | llFSTruncate | llFSIoctlDev

// handledFS returns every file system right the given ABI knows. All of them
// are "handled", i.e. denied unless a rule grants them.
func handledFS(abi int) uint64 {
	m := uint64(llFSExecute | llFSWriteFile | llFSReadFile | llFSReadDir | llFSRemoveDir |
		llFSRemoveFile | llFSMakeChar | llFSMakeDir | llFSMakeReg | llFSMakeSock |
		llFSMakeFifo | llFSMakeBlock | llFSMakeSym)
	if abi >= 2 {
		m |= llFSRefer
	}
	if abi >= 3 {
		m |= llFSTruncate
	}
	if abi >= 5 {
		m |= llFSIoctlDev
	}
	return m
}

// LandlockABI returns the kernel's Landlock ABI version (0 = unsupported or
// disabled).
func LandlockABI() int {
	r, _, e := unix.Syscall(unix.SYS_LANDLOCK_CREATE_RULESET, 0, 0, llCreateRulesetVersion)
	if e != 0 {
		return 0
	}
	return int(r)
}

type landlockRules struct {
	ro, rw []string // resolved, existing paths
}

// applyLandlock restricts every thread of the process to rules and records
// the outcome in rep. Failures are reported as skipped, never fatal.
func applyLandlock(r landlockRules, rep *Report) {
	abi := LandlockABI()
	if abi < 1 {
		rep.skipped("landlock: not supported or disabled by the kernel")
		return
	}
	fs := handledFS(abi)

	// struct landlock_ruleset_attr grows with the ABI; pass only the part
	// the kernel understands.
	var attr [3]uint64
	attr[0] = fs
	size := 8
	features := []string{"fs"}
	if abi >= 4 {
		// Handle TCP bind and connect without adding any port rule: no new
		// listener and no outgoing connection. Sockets bound before Apply
		// keep accepting connections.
		attr[1] = llNetBindTCP | llNetConnectTCP
		size = 16
		features = append(features, "net")
	}
	if abi >= 6 {
		attr[2] = llScopeAbstractUnix
		// Landlock is applied per thread, so every thread gets its own
		// sibling domain. Signals between threads of one process are always
		// allowed since Linux 6.15 ("landlock: Always allow signals between
		// threads of the same process"), the release that introduced ABI 7.
		// Without that fix signal scoping could block the Go runtime's
		// preemption signals between threads, so it is only enabled from
		// ABI 7 on.
		if abi >= 7 {
			attr[2] |= llScopeSignal
		}
		size = 24
		features = append(features, "scope")
	}
	rfd, _, e := unix.Syscall(unix.SYS_LANDLOCK_CREATE_RULESET, uintptr(unsafe.Pointer(&attr[0])), uintptr(size), 0)
	if e != 0 {
		rep.skipped("landlock: create_ruleset: %v", e)
		return
	}
	defer unix.Close(int(rfd))

	read := uint64(llFSReadFile | llFSReadDir)
	write := read | llFSWriteFile | llFSRemoveFile | llFSRemoveDir | llFSMakeReg | llFSMakeDir | llFSRefer | llFSTruncate
	for _, p := range r.ro {
		if err := addPathRule(int(rfd), p, read&fs); err != nil {
			rep.skipped("landlock: %v", err)
		}
	}
	for _, p := range r.rw {
		if err := addPathRule(int(rfd), p, write&fs); err != nil {
			rep.skipped("landlock: %v", err)
		}
	}
	// /dev/null is read-write for libraries that redirect output to it.
	if err := addPathRule(int(rfd), "/dev/null", (llFSReadFile|llFSWriteFile)&fs); err != nil && !os.IsNotExist(err) {
		rep.skipped("landlock: %v", err)
	}

	if _, _, e := syscall.AllThreadsSyscall(unix.SYS_LANDLOCK_RESTRICT_SELF, rfd, 0, 0); e != 0 {
		rep.skipped("landlock: restrict_self: %v", e)
		return
	}
	rep.applied("landlock ABI %d (%s): read-only %s; read-write %s",
		abi, strings.Join(features, "+"), list(r.ro), list(r.rw))
	if abi < 4 {
		rep.skipped("landlock TCP bind/connect restrictions: need ABI 4 (Linux 6.7), kernel has ABI %d", abi)
	}
}

func list(p []string) string {
	if len(p) == 0 {
		return "(none)"
	}
	return strings.Join(p, ", ")
}

// addPathRule grants access beneath path (or to the file path).
func addPathRule(rulesetFD int, path string, access uint64) error {
	fd, err := unix.Open(path, unix.O_PATH|unix.O_CLOEXEC, 0)
	if err != nil {
		return &os.PathError{Op: "landlock open", Path: path, Err: err}
	}
	defer unix.Close(fd)
	var st unix.Stat_t
	if err := unix.Fstat(fd, &st); err != nil {
		return &os.PathError{Op: "landlock stat", Path: path, Err: err}
	}
	if st.Mode&unix.S_IFMT != unix.S_IFDIR {
		access &= fileRights
	}
	// struct landlock_path_beneath_attr is packed: u64 allowed_access, s32 parent_fd.
	var buf [12]byte
	binary.NativeEndian.PutUint64(buf[0:], access)
	binary.NativeEndian.PutUint32(buf[8:], uint32(int32(fd)))
	if _, _, e := unix.Syscall6(unix.SYS_LANDLOCK_ADD_RULE, uintptr(rulesetFD), llRulePathBeneath, uintptr(unsafe.Pointer(&buf[0])), 0, 0, 0); e != 0 {
		return fmt.Errorf("add_rule %s: %w", path, e)
	}
	return nil
}
