// Package sandbox confines the running Mad Marbles server process.
//
// The game server is a single process that never starts other programs. It
// opens its listening sockets, loads its configuration and TLS material, and
// then calls Apply once, from the main goroutine. Apply irreversibly reduces
// what the process can do, in this order:
//
//  0. (when running as root) the capability bounding set is emptied while
//     CAP_SETPCAP is still available
//  1. privilege drop: setgroups([]) / setgid / setuid to Config.User and
//     Config.Group (only when running as root and User is set)
//  2. capabilities: effective, permitted, inheritable and ambient sets are
//     cleared on every thread
//  3. PR_SET_NO_NEW_PRIVS on every thread, RLIMIT_CORE=0, PR_SET_DUMPABLE=0
//  4. Landlock (best effort, highest ABI the kernel offers): file system
//     access limited to Config.ReadOnlyPaths, Config.ReadWritePaths and a
//     few files the Go runtime may touch (RuntimeReadPaths); on ABI >= 4 no
//     new TCP bind or connect; on ABI >= 6 abstract unix sockets and signals
//     are scoped
//  5. seccomp-bpf: a deny-list filter, synchronised to all threads, that
//     makes dangerous system calls fail with EPERM (never kills, so the Go
//     runtime keeps running; only system calls of a foreign architecture
//     kill the process)
//
// Go starts several OS threads before main runs, and credentials,
// capabilities, no_new_privs and Landlock domains are per-thread kernel
// attributes. The package therefore uses syscall.AllThreadsSyscall, which
// only works when the binary is built with CGO_ENABLED=0. In a cgo build the
// mechanisms that cannot be applied to all threads are reported as skipped
// instead of being applied half-way (seccomp still works: its TSYNC flag
// synchronises every thread and also propagates no_new_privs).
//
// On operating systems other than Linux, Apply is a no-op that reports every
// mechanism as skipped.
package sandbox

import "fmt"

// Config selects what Apply does.
type Config struct {
	Enabled bool // master switch; false makes Apply a no-op

	// User and Group: if the process runs as root, switch to this user and
	// group (setgroups([]), setgid, setuid) after the listeners are bound.
	// Empty User means: do not switch. Empty Group means: the user's
	// primary group. If User is set but cannot be resolved while running as
	// root, Apply fails rather than keep running as root.
	User, Group string

	NoNewPrivs       bool
	Landlock         bool // best effort: highest ABI available, skipped (reported) if unsupported
	Seccomp          bool
	DropCapabilities bool // clear all capability sets incl. bounding and ambient

	// ReadOnlyPaths are files or directories that remain readable under
	// Landlock (TLS certificate and key, configuration file). A rule on a
	// file is bound to that file's inode: if the file is later replaced by
	// rename (certbot deploy hooks, scripts/gen-selfsigned.sh), the new
	// file is NOT covered. Pass the directory holding the files when they
	// are replaced atomically and must be re-read (SIGHUP reload).
	ReadOnlyPaths []string
	// ReadWritePaths are directories in which files and directories may be
	// read, written, created, truncated, removed and renamed (data dir).
	ReadWritePaths []string
}

// Report lists, in human readable form, what Apply applied and what it
// skipped (and why). It is meant to be logged.
type Report struct {
	Applied []string
	Skipped []string
}

func (r *Report) applied(format string, a ...any) {
	r.Applied = append(r.Applied, fmt.Sprintf(format, a...))
}

func (r *Report) skipped(format string, a ...any) {
	r.Skipped = append(r.Skipped, fmt.Sprintf(format, a...))
}

// RuntimeReadPaths are read-only paths that are always added to the Landlock
// rules when they exist. They cover what the Go runtime and the standard
// library may read lazily while the server runs: time zone data (time
// formatting in logs), the MIME type tables (net/http file serving), random
// numbers (fallback when getrandom(2) is unavailable) and the process' own
// /proc entries (useful to verify the sandbox from inside). /dev/null is
// additionally writable.
var RuntimeReadPaths = []string{
	"/etc/localtime",
	"/usr/share/zoneinfo",
	"/etc/mime.types",
	"/etc/apache2/mime.types",
	"/etc/apache/mime.types",
	"/etc/httpd/conf/mime.types",
	"/dev/urandom",
	"/dev/random",
	"/proc/self",
}
