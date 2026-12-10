//go:build linux

package sandbox

import (
	"bufio"
	"encoding/json"
	"errors"
	"io"
	"net"
	"os"
	"os/exec"
	"os/signal"
	"os/user"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"golang.org/x/sys/unix"
)

// Apply is irreversible, so it is exercised in a child process: the test
// binary re-executes itself with SANDBOX_TEST_CHILD=1, binds a listener,
// applies the sandbox, accepts one connection from the parent and then
// probes what is still possible. The results go to stdout as JSON and are
// judged by the parent according to what the report says was applied.

const (
	envChild     = "SANDBOX_TEST_CHILD"
	envRO        = "SANDBOX_TEST_RO"
	envRW        = "SANDBOX_TEST_RW"
	envForbidden = "SANDBOX_TEST_FORBIDDEN"
	envUser      = "SANDBOX_TEST_USER"
)

func TestMain(m *testing.M) {
	if os.Getenv(envChild) != "" {
		child()
		os.Exit(0)
	}
	os.Exit(m.Run())
}

type childResult struct {
	Err     string            `json:"err,omitempty"`
	Applied []string          `json:"applied"`
	Skipped []string          `json:"skipped"`
	UID     int               `json:"uid"`
	Checks  map[string]string `json:"checks"` // "ok" or the error text
	Status  map[string]string `json:"status"` // selected /proc/self/status fields
}

func result(err error) string {
	if err == nil {
		return "ok"
	}
	return err.Error()
}

func procStatus() map[string]string {
	m := map[string]string{}
	b, err := os.ReadFile("/proc/self/status")
	if err != nil {
		m["error"] = err.Error()
		return m
	}
	for _, line := range strings.Split(string(b), "\n") {
		k, v, ok := strings.Cut(line, ":")
		if ok && (k == "NoNewPrivs" || k == "Seccomp" || k == "CapEff" || k == "CapPrm" || k == "CapBnd" || k == "CapAmb") {
			m[k] = strings.TrimSpace(v)
		}
	}
	return m
}

func child() {
	out := json.NewEncoder(os.Stdout)
	ro, rw, forbidden := os.Getenv(envRO), os.Getenv(envRW), os.Getenv(envForbidden)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		_ = out.Encode(childResult{Err: "listen: " + err.Error()})
		return
	}
	// a fixed port that is free now, to try binding it after Apply
	freePort := ""
	if l, err := net.Listen("tcp", "127.0.0.1:0"); err == nil {
		freePort = l.Addr().String()
		_ = l.Close()
	}
	rep, err := Apply(Config{
		Enabled: true, User: os.Getenv(envUser),
		NoNewPrivs: true, Landlock: true, Seccomp: true, DropCapabilities: true,
		ReadOnlyPaths:  []string{ro, filepath.Join(ro, "does-not-exist")},
		ReadWritePaths: []string{rw},
	})
	if err != nil {
		_ = out.Encode(childResult{Err: err.Error(), Status: procStatus(), UID: os.Getuid()})
		return
	}
	res := childResult{Applied: rep.Applied, Skipped: rep.Skipped, UID: os.Getuid(), Checks: map[string]string{}}
	check := func(name string, err error) { res.Checks[name] = result(err) }
	applied := func(prefix string) bool {
		for _, a := range rep.Applied {
			if strings.HasPrefix(a, prefix) {
				return true
			}
		}
		return false
	}

	// An already bound listener keeps accepting connections.
	_, _ = os.Stdout.WriteString("ADDR " + ln.Addr().String() + "\n")
	_ = ln.(*net.TCPListener).SetDeadline(time.Now().Add(10 * time.Second))
	if c, err := ln.Accept(); err != nil {
		check("accept", err)
	} else {
		_, err = c.Write([]byte("hi"))
		_ = c.Close()
		check("accept", err)
	}

	// file system
	_, err = os.ReadFile(filepath.Join(ro, "ro.txt"))
	check("read_ro", err)
	check("atomic_write", func() error { // what internal/scores does
		tmp := filepath.Join(rw, ".scores.json.tmp")
		f, err := os.OpenFile(tmp, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
		if err != nil {
			return err
		}
		if _, err := f.Write([]byte(`{"scores":[]}`)); err != nil {
			return err
		}
		if err := f.Sync(); err != nil {
			return err
		}
		if err := f.Close(); err != nil {
			return err
		}
		if err := os.Rename(tmp, filepath.Join(rw, "scores.json")); err != nil {
			return err
		}
		d, err := os.Open(rw)
		if err != nil {
			return err
		}
		defer d.Close()
		if err := d.Sync(); err != nil {
			return err
		}
		if err := os.MkdirAll(filepath.Join(rw, "sub", "dir"), 0o700); err != nil {
			return err
		}
		if err := os.WriteFile(filepath.Join(rw, "sub", "dir", "x"), []byte("x"), 0o600); err != nil {
			return err
		}
		if err := os.Truncate(filepath.Join(rw, "scores.json"), 0); err != nil {
			return err
		}
		return os.RemoveAll(filepath.Join(rw, "sub"))
	}())
	_, err = os.ReadFile(forbidden)
	check("read_forbidden", err)
	check("write_ro", os.WriteFile(filepath.Join(ro, "new.txt"), []byte("x"), 0o600))
	check("dev_null", os.WriteFile("/dev/null", []byte("x"), 0o600))

	// network
	// Landlock checks binds to explicit ports. Ephemeral ports (port 0, or
	// listen without bind) cannot be restricted by it.
	if l2, err := net.Listen("tcp", freePort); err == nil {
		_ = l2.Close()
		check("listen_new", nil)
	} else {
		check("listen_new", err)
	}
	if c, err := net.DialTimeout("tcp", ln.Addr().String(), 2*time.Second); err == nil {
		_ = c.Close()
		check("dial", nil)
	} else {
		check("dial", err)
	}
	if fds, err := unix.Socketpair(unix.AF_UNIX, unix.SOCK_STREAM|unix.SOCK_CLOEXEC, 0); err == nil {
		_ = unix.Close(fds[0])
		_ = unix.Close(fds[1])
		check("socketpair_unix", nil)
	} else {
		check("socketpair_unix", err)
	}

	// programs and privileges
	check("exec", exec.Command("/bin/true").Run())
	if applied("seccomp") {
		// Only probed when the filter is in place: without it these would
		// succeed and change or replace the test process.
		check("execve_raw", unix.Exec("/bin/true", []string{"true"}, nil))
		if fd, err := unix.Socket(unix.AF_NETLINK, unix.SOCK_RAW|unix.SOCK_CLOEXEC, unix.NETLINK_ROUTE); err == nil {
			_ = unix.Close(fd)
			check("netlink", nil)
		} else {
			check("netlink", err)
		}
		if fd, err := unix.Socket(unix.AF_INET, unix.SOCK_STREAM|unix.SOCK_CLOEXEC, 262 /* IPPROTO_MPTCP */); err == nil {
			_ = unix.Close(fd)
			check("mptcp", nil)
		} else {
			check("mptcp", err)
		}
		check("unshare", unix.Unshare(unix.CLONE_NEWUSER))
		r, _, e := unix.RawSyscall6(unix.SYS_CLONE, uintptr(unix.CLONE_NEWNET|unix.CLONE_NEWUSER|int(unix.SIGCHLD)), 0, 0, 0, 0, 0)
		if e == 0 && r == 0 {
			unix.RawSyscall(unix.SYS_EXIT_GROUP, 0, 0, 0) // forked child: leave at once
		}
		if e != 0 {
			check("clone_ns", e)
		} else {
			check("clone_ns", nil)
		}
		check("setuid0", syscall.Setuid(0))
		check("ptrace", unix.PtraceAttach(os.Getppid()))
	}

	// The Go runtime keeps working: new OS threads inherit every
	// restriction, timers fire, signals are delivered.
	var wg sync.WaitGroup
	var mu sync.Mutex
	threadErr := error(nil)
	for i := 0; i < 16; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			runtime.LockOSThread() // forces additional OS threads
			defer runtime.UnlockOSThread()
			time.Sleep(10 * time.Millisecond)
			_, err := os.ReadFile(forbidden)
			mu.Lock()
			defer mu.Unlock()
			if err == nil && applied("landlock") {
				threadErr = errors.New("forbidden file readable from a new thread")
			}
		}()
	}
	wg.Wait()
	runtime.GC()
	check("threads", threadErr)

	sig := make(chan os.Signal, 1)
	signal.Notify(sig, syscall.SIGHUP)
	_ = syscall.Kill(os.Getpid(), syscall.SIGHUP)
	select {
	case <-sig:
		check("sighup", nil)
	case <-time.After(5 * time.Second):
		check("sighup", errors.New("SIGHUP not delivered"))
	}
	res.Status = procStatus()
	_ = out.Encode(res)
}

// --- parent side --------------------------------------------------------

type fixture struct {
	base, ro, rw, forbidden string
}

// newFixture creates directories that an unprivileged user can traverse
// (t.TempDir is 0700), so the privilege drop test can use them too.
func newFixture(t *testing.T, owner int) fixture {
	t.Helper()
	base, err := os.MkdirTemp("", "sandbox-test-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(base) })
	fx := fixture{base: base, ro: filepath.Join(base, "ro"), rw: filepath.Join(base, "rw"), forbidden: filepath.Join(base, "secret.txt")}
	for _, d := range []string{fx.ro, fx.rw} {
		if err := os.Mkdir(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Chmod(base, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(fx.ro, "ro.txt"), []byte("ro"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(fx.forbidden, []byte("secret"), 0o644); err != nil {
		t.Fatal(err)
	}
	if owner >= 0 {
		if err := os.Chown(fx.rw, owner, -1); err != nil {
			t.Fatal(err)
		}
	}
	return fx
}

func runChild(t *testing.T, bin string, fx fixture, userName string) childResult {
	t.Helper()
	cmd := exec.Command(bin, "-test.run=^$")
	cmd.Env = append(os.Environ(), envChild+"=1", envRO+"="+fx.ro, envRW+"="+fx.rw,
		envForbidden+"="+fx.forbidden, envUser+"="+userName)
	cmd.Stderr = os.Stderr
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = cmd.Wait() }()
	rd := bufio.NewReader(stdout)
	line, err := rd.ReadString('\n')
	if err != nil {
		t.Fatalf("child: %v", err)
	}
	if addr, ok := strings.CutPrefix(strings.TrimSpace(line), "ADDR "); ok {
		c, err := net.DialTimeout("tcp", addr, 5*time.Second)
		if err != nil {
			t.Fatalf("dial sandboxed listener: %v", err)
		}
		b, _ := io.ReadAll(c)
		_ = c.Close()
		if string(b) != "hi" {
			t.Errorf("sandboxed listener answered %q", b)
		}
		if line, err = rd.ReadString('\n'); err != nil {
			t.Fatalf("child: %v", err)
		}
	}
	var res childResult
	if err := json.Unmarshal([]byte(line), &res); err != nil {
		t.Fatalf("child output %q: %v", line, err)
	}
	t.Logf("applied: %q", res.Applied)
	t.Logf("skipped: %q", res.Skipped)
	return res
}

func hasPrefix(list []string, prefix string) bool {
	for _, s := range list {
		if strings.HasPrefix(s, prefix) {
			return true
		}
	}
	return false
}

// verify judges a child's result: what must always work, and what must fail
// given the mechanisms the report claims.
func verify(t *testing.T, res childResult) {
	t.Helper()
	if res.Err != "" {
		t.Fatalf("Apply failed: %s", res.Err)
	}
	must := func(name string) {
		if v := res.Checks[name]; v != "ok" {
			t.Errorf("%s: expected to work, got %q", name, v)
		}
	}
	mustFail := func(name, contains string) {
		v := res.Checks[name]
		if v == "ok" || !strings.Contains(v, contains) {
			t.Errorf("%s: expected an error containing %q, got %q", name, contains, v)
		}
	}
	for _, c := range []string{"accept", "read_ro", "atomic_write", "dev_null", "socketpair_unix", "threads", "sighup"} {
		must(c)
	}
	mustFail("exec", "") // denied by seccomp and/or Landlock (or at least one of them must be active)

	landlock := hasPrefix(res.Applied, "landlock ABI")
	seccomp := hasPrefix(res.Applied, "seccomp:")
	if landlock {
		mustFail("read_forbidden", "permission denied")
		mustFail("write_ro", "permission denied")
		if LandlockABI() >= 4 {
			mustFail("listen_new", "permission denied")
			mustFail("dial", "permission denied")
		}
	} else {
		t.Log("Landlock not applied; file system and TCP restrictions not verified")
	}
	if seccomp {
		mustFail("execve_raw", "operation not permitted")
		mustFail("netlink", "address family not supported")
		mustFail("mptcp", "protocol not supported")
		mustFail("unshare", "operation not permitted")
		mustFail("clone_ns", "operation not permitted")
		mustFail("setuid0", "operation not permitted")
		mustFail("ptrace", "operation not permitted")
		if res.Status["Seccomp"] != "2" {
			t.Errorf("/proc/self/status Seccomp = %q, want 2", res.Status["Seccomp"])
		}
	} else {
		t.Error("seccomp was not applied")
	}
	if res.Status["NoNewPrivs"] != "1" {
		t.Errorf("/proc/self/status NoNewPrivs = %q, want 1", res.Status["NoNewPrivs"])
	}
	if hasPrefix(res.Applied, "capabilities:") {
		if res.Status["CapEff"] != "0000000000000000" || res.Status["CapPrm"] != "0000000000000000" || res.Status["CapAmb"] != "0000000000000000" {
			t.Errorf("capabilities left: %v", res.Status)
		}
	}
	if !hasPrefix(res.Skipped, "landlock path ") {
		t.Error("missing read-only path was not reported as skipped")
	}
}

// cgoLinked reports whether this test binary has cgo (AllThreadsSyscall
// then returns ENOTSUP). getpid is harmless on all threads.
func cgoLinked() bool {
	_, _, e := syscall.AllThreadsSyscall(unix.SYS_GETPID, 0, 0, 0)
	return e == syscall.ENOTSUP
}

func TestSandbox(t *testing.T) {
	res := runChild(t, os.Args[0], newFixture(t, -1), "")
	verify(t, res)
	if cgoLinked() {
		if !hasPrefix(res.Skipped, "landlock: binary built with cgo") {
			t.Errorf("cgo build: expected landlock to be reported as skipped, got %q", res.Skipped)
		}
	} else if LandlockABI() > 0 && !hasPrefix(res.Applied, "landlock ABI") {
		t.Errorf("kernel supports Landlock ABI %d but it was not applied", LandlockABI())
	}
}

// TestSandboxNoCgo rebuilds the test binary with CGO_ENABLED=0 (how the
// server is shipped) when the current one links cgo, so that Landlock and
// the all-thread capability drop are exercised as well.
func TestSandboxNoCgo(t *testing.T) {
	if !cgoLinked() {
		t.Skip("test binary already built without cgo; covered by TestSandbox")
	}
	if testing.Short() {
		t.Skip("rebuilds the test binary")
	}
	goBin := filepath.Join(runtime.GOROOT(), "bin", "go")
	if _, err := os.Stat(goBin); err != nil {
		if goBin, err = exec.LookPath("go"); err != nil {
			t.Skip("go tool not found")
		}
	}
	bin := filepath.Join(t.TempDir(), "sandbox.test")
	build := exec.Command(goBin, "test", "-c", "-o", bin, ".")
	build.Env = append(os.Environ(), "CGO_ENABLED=0")
	if out, err := build.CombinedOutput(); err != nil {
		t.Fatalf("go test -c: %v\n%s", err, out)
	}
	res := runChild(t, bin, newFixture(t, -1), "")
	verify(t, res)
	if LandlockABI() > 0 && !hasPrefix(res.Applied, "landlock ABI") {
		t.Errorf("kernel supports Landlock ABI %d but it was not applied", LandlockABI())
	}
	if os.Geteuid() == 0 && !hasPrefix(res.Applied, "capabilities: all sets cleared") {
		t.Errorf("root without cgo: expected all capability sets incl. bounding to be cleared")
	}
	if os.Geteuid() == 0 && res.Status["CapBnd"] != "0000000000000000" {
		t.Errorf("bounding set left: %s", res.Status["CapBnd"])
	}
}

func TestPrivilegeDrop(t *testing.T) {
	if os.Geteuid() != 0 {
		t.Skip("needs root")
	}
	u, err := user.Lookup("nobody")
	if err != nil {
		t.Skip("no user nobody")
	}
	uid, _ := strconv.Atoi(u.Uid)
	res := runChild(t, os.Args[0], newFixture(t, uid), "nobody")
	verify(t, res)
	if res.UID != uid {
		t.Errorf("uid after Apply = %d, want %d", res.UID, uid)
	}
	if !hasPrefix(res.Applied, "user switched to nobody") {
		t.Errorf("user switch not reported: %q", res.Applied)
	}
	if !hasPrefix(res.Applied, "capabilities:") {
		t.Errorf("capabilities not reported as dropped: %q", res.Applied)
	}
}

func TestUnknownUserRefused(t *testing.T) {
	if os.Geteuid() != 0 {
		t.Skip("needs root")
	}
	res := runChild(t, os.Args[0], newFixture(t, -1), "no-such-user-mad-marbles")
	if !strings.Contains(res.Err, "refusing to keep running as root") {
		t.Fatalf("expected Apply to refuse, got err=%q", res.Err)
	}
	// Nothing irreversible may have happened before the refusal.
	if res.UID != 0 || res.Status["NoNewPrivs"] != "0" || res.Status["Seccomp"] != "0" {
		t.Errorf("process changed before the refusal: uid=%d status=%v", res.UID, res.Status)
	}
}

func TestDisabled(t *testing.T) {
	rep, err := Apply(Config{Enabled: false, Seccomp: true, Landlock: true})
	if err != nil || len(rep.Applied) != 0 || len(rep.Skipped) != 1 {
		t.Fatalf("disabled sandbox: rep=%+v err=%v", rep, err)
	}
}

func TestFilterShape(t *testing.T) {
	f := buildFilter()
	if len(f) < 50 || len(f) > 4096 {
		t.Fatalf("filter length %d", len(f))
	}
	if f[len(f)-1].Code != bpfRetK || f[len(f)-1].K != unix.SECCOMP_RET_ALLOW {
		t.Fatal("last instruction must allow")
	}
	// Every jump must stay inside the program.
	for i, ins := range f {
		if ins.Code&0x07 == 0x05 { // BPF_JMP class
			if i+1+int(ins.Jt) >= len(f) || i+1+int(ins.Jf) >= len(f) {
				t.Fatalf("instruction %d jumps out of the program", i)
			}
		}
	}
	// Syscalls the Go runtime and the server rely on must not be denied.
	for _, nr := range DeniedSyscalls() {
		switch nr {
		case unix.SYS_CLONE, unix.SYS_FUTEX, unix.SYS_MMAP, unix.SYS_EPOLL_PWAIT, unix.SYS_ACCEPT4,
			unix.SYS_RENAMEAT, unix.SYS_OPENAT, unix.SYS_TGKILL, unix.SYS_RT_SIGRETURN, unix.SYS_SOCKET:
			t.Fatalf("syscall %d must stay allowed", nr)
		}
	}
}
