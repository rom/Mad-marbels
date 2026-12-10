//go:build linux

package sandbox

import (
	"errors"
	"fmt"
	"os"
	"os/user"
	"path/filepath"
	"runtime"
	"strconv"
	"syscall"
	"unsafe"

	"golang.org/x/sys/unix"
)

// cgoHint explains why per-thread mechanisms are skipped in cgo builds.
const cgoHint = "binary built with cgo, per-thread attributes cannot be applied to all threads (build with CGO_ENABLED=0)"

// Apply confines the calling process according to cfg. Call it once, from
// the main goroutine, after all listeners are bound and the files needed at
// startup have been read. It is irreversible.
//
// Apply only returns an error when continuing would be unsafe in a way the
// operator did not ask for: the process runs as root, cfg.User is set, and
// the switch to that user fails. Every other mechanism is best effort; what
// could not be applied is listed in Report.Skipped.
func Apply(cfg Config) (Report, error) {
	var rep Report
	if !cfg.Enabled {
		rep.skipped("sandbox disabled by configuration")
		return rep, nil
	}

	// Keep the whole sequence on one OS thread: no_new_privs (in cgo builds
	// only set on the calling thread) must be set on the thread that
	// installs the seccomp filter.
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()

	// AllThreadsSyscall reports ENOTSUP when cgo is linked in.
	_, _, e := syscall.AllThreadsSyscall(unix.SYS_GETPID, 0, 0, 0)
	allThreads := e == 0

	// Resolve everything that needs the file system (user database, paths)
	// before anything irreversible happens: a failed lookup must leave the
	// process untouched.
	root := os.Geteuid() == 0
	var id *ids
	switch {
	case cfg.User != "" && root:
		var err error
		if id, err = lookupIDs(cfg.User, cfg.Group); err != nil {
			return rep, fmt.Errorf("sandbox: refusing to keep running as root: %w", err)
		}
	case cfg.User != "":
		rep.skipped("user switch to %q: not running as root (uid %d)", cfg.User, os.Geteuid())
	case root:
		rep.skipped("user switch: running as root and no user configured (set -user)")
	}
	ro := resolvePaths(cfg.ReadOnlyPaths, &rep)
	rw := resolvePaths(cfg.ReadWritePaths, &rep)
	rt := resolvePaths(RuntimeReadPaths, nil)

	// 0. Bounding set: dropping capabilities from it needs CAP_SETPCAP,
	// which is gone after the switch to an unprivileged user, so it is done
	// first. It does not affect the effective set needed for setuid.
	boundingDropped := false
	if cfg.DropCapabilities {
		boundingDropped = dropBoundingSet(allThreads)
	}

	// 1. privilege drop
	if id != nil {
		if err := switchUser(id); err != nil {
			return rep, fmt.Errorf("sandbox: switching to user %q: %w", cfg.User, err)
		}
		rep.applied("user switched to %s (uid %d, gid %d, no supplementary groups)", id.name, id.uid, id.gid)
	}

	// 2. capabilities
	if cfg.DropCapabilities {
		dropCapabilities(&rep, allThreads, boundingDropped, id != nil)
	}

	// 3. no_new_privs (also implied by Landlock and seccomp), no core dumps
	nnp := false
	if cfg.NoNewPrivs || cfg.Landlock || cfg.Seccomp {
		if allThreads {
			_, _, e = syscall.AllThreadsSyscall(unix.SYS_PRCTL, unix.PR_SET_NO_NEW_PRIVS, 1, 0)
		} else {
			// cgo: only this thread; seccomp TSYNC propagates it below.
			_, _, e = unix.RawSyscall(unix.SYS_PRCTL, unix.PR_SET_NO_NEW_PRIVS, 1, 0)
		}
		if e != 0 {
			rep.skipped("no_new_privs: %v", e)
		} else {
			nnp = true
			if allThreads {
				rep.applied("no_new_privs")
			}
		}
	}
	_ = unix.Setrlimit(unix.RLIMIT_CORE, &unix.Rlimit{})
	if err := unix.Prctl(unix.PR_SET_DUMPABLE, 0, 0, 0, 0); err == nil {
		rep.applied("core dumps disabled (RLIMIT_CORE=0, not dumpable)")
	}

	// 4. Landlock
	if cfg.Landlock {
		switch {
		case !allThreads:
			rep.skipped("landlock: %s", cgoHint)
		case !nnp:
			rep.skipped("landlock: no_new_privs could not be set")
		default:
			applyLandlock(landlockRules{ro: append(rt, ro...), rw: rw}, &rep)
		}
	}

	// 5. seccomp
	seccompOK := false
	if cfg.Seccomp {
		if !nnp {
			rep.skipped("seccomp: no_new_privs could not be set")
		} else if n, err := applySeccomp(); err != nil {
			rep.skipped("seccomp: %v", err)
		} else {
			seccompOK = true
			rep.applied("seccomp: %d syscalls denied, socket families limited to unix/inet/inet6, MPTCP and clone namespace flags denied", n)
			if !allThreads {
				rep.applied("no_new_privs (all threads, via seccomp TSYNC)")
			}
		}
	}
	if nnp && !allThreads && !seccompOK {
		rep.skipped("no_new_privs: only set on one thread, %s", cgoHint)
	}
	return rep, nil
}

// resolvePaths returns clean absolute paths that exist, plus the targets of
// symlinks (Landlock checks the resolved file). Missing paths are skipped
// and, when rep is not nil, reported.
func resolvePaths(in []string, rep *Report) []string {
	seen := map[string]bool{}
	var out []string
	add := func(p string) {
		if !seen[p] {
			seen[p] = true
			out = append(out, p)
		}
	}
	for _, p := range in {
		if p == "" {
			continue
		}
		abs, err := filepath.Abs(p)
		if err == nil {
			_, err = os.Stat(abs)
		}
		if err != nil {
			if rep != nil {
				rep.skipped("landlock path %s: %v", p, err)
			}
			continue
		}
		add(abs)
		if r, err := filepath.EvalSymlinks(abs); err == nil && r != abs {
			add(r)
		}
	}
	return out
}

type ids struct {
	name     string
	uid, gid int
}

// lookupIDs resolves user and group names (or numeric ids). Without cgo,
// os/user reads /etc/passwd and /etc/group directly.
func lookupIDs(name, group string) (*ids, error) {
	u, err := user.Lookup(name)
	if err != nil {
		if _, numErr := strconv.Atoi(name); numErr != nil {
			return nil, err
		}
		if u, err = user.LookupId(name); err != nil {
			return nil, err
		}
	}
	uid, err := strconv.Atoi(u.Uid)
	if err != nil {
		return nil, fmt.Errorf("user %q: bad uid %q", name, u.Uid)
	}
	gid, err := strconv.Atoi(u.Gid)
	if err != nil {
		return nil, fmt.Errorf("user %q: bad gid %q", name, u.Gid)
	}
	if group != "" {
		g, err := user.LookupGroup(group)
		if err != nil {
			if _, numErr := strconv.Atoi(group); numErr != nil {
				return nil, err
			}
			if g, err = user.LookupGroupId(group); err != nil {
				return nil, err
			}
		}
		if gid, err = strconv.Atoi(g.Gid); err != nil {
			return nil, fmt.Errorf("group %q: bad gid %q", group, g.Gid)
		}
	}
	if uid == 0 || gid == 0 {
		return nil, fmt.Errorf("user %q / group %q resolve to uid %d / gid %d; refusing to 'drop' to root", name, group, uid, gid)
	}
	return &ids{name: u.Username, uid: uid, gid: gid}, nil
}

// switchUser drops root. Since Go 1.16 the syscall package applies
// setgroups/setgid/setuid to all threads (also in cgo builds, via libc).
func switchUser(id *ids) error {
	if err := syscall.Setgroups([]int{}); err != nil {
		return fmt.Errorf("setgroups: %w", err)
	}
	if err := syscall.Setgid(id.gid); err != nil {
		return fmt.Errorf("setgid: %w", err)
	}
	if err := syscall.Setuid(id.uid); err != nil {
		return fmt.Errorf("setuid: %w", err)
	}
	if os.Getuid() != id.uid || os.Geteuid() != id.uid || os.Getgid() != id.gid || os.Getegid() != id.gid {
		return errors.New("uid/gid change did not take effect")
	}
	if err := syscall.Setuid(0); err == nil {
		return errors.New("could regain root after switching user")
	}
	return nil
}

// lastCap returns the highest capability number the kernel knows.
func lastCap() int {
	c := 0
	for ; c < 64; c++ {
		if _, _, e := unix.RawSyscall6(unix.SYS_PRCTL, unix.PR_CAPBSET_READ, uintptr(c), 0, 0, 0, 0); e != 0 {
			break
		}
	}
	return c - 1
}

// dropBoundingSet empties the capability bounding set on all threads. It
// needs CAP_SETPCAP and returns false when that is missing (typical for a
// service started unprivileged by systemd, whose CapabilityBoundingSet= then
// limits the set instead).
func dropBoundingSet(allThreads bool) bool {
	if !allThreads {
		return false
	}
	for c := 0; c <= lastCap(); c++ {
		if _, _, e := syscall.AllThreadsSyscall(unix.SYS_PRCTL, unix.PR_CAPBSET_DROP, uintptr(c), 0); e != 0 {
			return false
		}
	}
	return true
}

// dropCapabilities clears the ambient, inheritable, permitted and effective
// sets on all threads and verifies the result on the calling thread.
func dropCapabilities(rep *Report, allThreads, boundingDropped, switched bool) {
	if !allThreads {
		// setuid from root to a non-root user already cleared the
		// permitted, effective and ambient sets of every thread.
		if switched && effectiveCaps() == 0 {
			rep.applied("capabilities: cleared by the user switch")
		} else {
			rep.skipped("capabilities: %s", cgoHint)
		}
		return
	}
	if _, _, e := syscall.AllThreadsSyscall6(unix.SYS_PRCTL, unix.PR_CAP_AMBIENT, unix.PR_CAP_AMBIENT_CLEAR_ALL, 0, 0, 0, 0); e != 0 {
		rep.skipped("capabilities: clearing the ambient set: %v", e)
	}
	hdr := unix.CapUserHeader{Version: unix.LINUX_CAPABILITY_VERSION_3}
	var data [2]unix.CapUserData // all zero
	if _, _, e := syscall.AllThreadsSyscall(unix.SYS_CAPSET, uintptr(unsafe.Pointer(&hdr)), uintptr(unsafe.Pointer(&data[0])), 0); e != 0 {
		rep.skipped("capabilities: capset: %v", e)
		return
	}
	if eff := effectiveCaps(); eff != 0 {
		rep.skipped("capabilities: effective set still %#x", eff)
		return
	}
	if boundingDropped {
		rep.applied("capabilities: all sets cleared (effective, permitted, inheritable, ambient, bounding)")
	} else {
		rep.applied("capabilities: effective, permitted, inheritable and ambient sets cleared")
		rep.skipped("capability bounding set: kept (no CAP_SETPCAP; harmless with no_new_privs and no exec)")
	}
}

// effectiveCaps returns the calling thread's effective capability set
// (^0 when it cannot be read).
func effectiveCaps() uint64 {
	hdr := unix.CapUserHeader{Version: unix.LINUX_CAPABILITY_VERSION_3}
	var data [2]unix.CapUserData
	if err := unix.Capget(&hdr, &data[0]); err != nil {
		return ^uint64(0)
	}
	return uint64(data[1].Effective)<<32 | uint64(data[0].Effective)
}
