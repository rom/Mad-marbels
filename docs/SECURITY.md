# Mad Marbles: security

Mad Marbles is a browser game served by one static Go binary. The binary
serves the embedded web client and a small JSON API for high scores, and it
writes the scores to a JSON file in its data directory. This document gives
the threat model and every layer of defence, from the browser down to the
kernel. It ends with a checklist for operators.

## 1. Threat model

| Asset | Threat |
|-------|--------|
| Players' browsers | XSS through player names in the score list, clickjacking, malicious framing, data leaks through referrers |
| High score list | Forged or impossible scores, oversized or malformed submissions, spam, a corrupted scores file after a crash |
| The host | A remotely exploitable bug in the server (Go standard library, JSON or TLS parsing, our code) leading to code execution, file access, lateral movement or persistence |
| Availability | Request floods, slowloris, many connections from one address, memory exhaustion |
| TLS key | Key theft through a compromised process |

Out of scope: cheating by a determined player who scripts the browser
(scores are computed client-side; the server checks plausibility, see
below), denial of service at the network level, and a malicious
administrator.

Design principle: **assume the process can be compromised** and make that
achieve as little as possible. The server has no reason to execute
programs, open outbound connections, or touch any file except its
configuration, its TLS files and its data directory, so every layer below
takes those abilities away.

## 2. Layers at a glance

```
 browser   strict CSP (default-src 'self', no inline script) · frame-ancestors · nosniff
           Referrer-Policy · Permissions-Policy · COOP/CORP · HSTS (with TLS)
 HTTP      body limits (4 KiB score POST) · per-IP token bucket · timeouts · score validation
           atomic 0600 file writes · TLS 1.2+ with modern ciphers, SIGHUP reload
 process   user switch · all capabilities dropped · no_new_privs · Landlock · seccomp
 service   systemd: ProtectSystem=strict, NoExecPaths, SocketBindAllow, syscall filter, …
 MAC       SELinux: madmarbles_t   ·   AppArmor: mad-marbles
 container distroless/static, non-root, read-only rootfs, cap_drop ALL, no-new-privileges
```

Each layer works on its own. If one is missing (an old kernel without
Landlock, a distribution without SELinux, a container runtime with its own
rules), the others still hold.

## 3. Browser and HTTP

**Headers.** Every response carries:

- `Content-Security-Policy: default-src 'self'` with no `'unsafe-inline'`
  and no `'unsafe-eval'`. All scripts, styles, fonts and sounds are
  embedded in the binary and served from the same origin. There are no
  inline scripts and no third-party hosts, so injected markup cannot run.
- `frame-ancestors 'self'` by default, plus `X-Frame-Options: SAMEORIGIN`
  while `frameAncestors` is empty. Other sites cannot frame the game. The
  [arcade launcher](https://github.com/rom/arcadelauncher) rewrites this
  header for its own origin when it proxies the game, so it needs no setting.
  If you embed the game somewhere else, list only that origin in
  `frameAncestors`.
- `X-Content-Type-Options: nosniff`.
- `Referrer-Policy: no-referrer`.
- a restrictive `Permissions-Policy` (no camera, microphone, geolocation,
  payment, USB, …; gamepad and fullscreen stay available to the game itself).
- `Cross-Origin-Opener-Policy: same-origin` and
  `Cross-Origin-Resource-Policy: same-origin`.
- `Strict-Transport-Security` when TLS is enabled.

**Input.**

- The score `POST` body is capped at 4 KiB (`http.MaxBytesReader`) and
  decoded strictly (unknown fields rejected).
- Player names are length-limited and stripped of control and Unicode
  format characters (bidi overrides, zero-width). The client renders them
  as text, never as HTML.
- Scores are checked for plausibility against the level and difficulty:
  maximum score, minimum time and known level IDs. Impossible values are
  refused.

**Limits.**

- A per-IP token bucket rate limit (`rateLimit.perMinute`, `burst`) and a
  cap on concurrent connections per IP (`maxConnsPerIP`).
- Read, write and idle timeouts against slowloris and stuck clients.
- `X-Forwarded-For` is only honoured from `trustedProxies` when
  `trustProxyHeaders` is set. Otherwise a client could pick its own rate
  limit key.

**Storage.** The scores file is written atomically: a temporary file in
the same directory is written, `fsync`ed and renamed over the old one, and
then the directory is `fsync`ed. The file mode is `0600`. A crash or power
loss leaves either the old or the new list, never a torn file.

**TLS.**

- TLS 1.2 is the minimum. Go's modern cipher suites are used (AEAD only,
  forward secrecy). TLS 1.3 is preferred when the client supports it.
- `SIGHUP` (`systemctl reload mad-marbles`) re-reads the certificate and
  key without dropping connections. A broken new pair is refused, and the
  old one stays in use.
- The optional HTTP port (`httpRedirectPort`) only redirects to HTTPS.
- Certificates come from `scripts/letsencrypt.sh` (certbot, with lego
  described as an alternative) or `scripts/gen-selfsigned.sh` (ECDSA
  P-256, optionally with a small local CA).

## 4. Process sandbox (`internal/sandbox`)

The server confines **itself**. It first opens its listening sockets and
reads its configuration, TLS files and scores. Then the main goroutine calls
`sandbox.Apply` once. Apply is irreversible and works in this order:

| # | Step | What it does |
|---|------|--------------|
| 0 | bounding set | When running as root, the capability bounding set is emptied first, while `CAP_SETPCAP` is still held. |
| 1 | privilege drop | Only if started as root with `-user` (and `-group`): `setgroups([])`, `setgid`, `setuid` on all threads. A later `setuid(0)` must fail, or Apply aborts. If the user or group cannot be resolved, Apply returns an error **before changing anything**, and the server refuses to keep running as root. |
| 2 | capabilities | Effective, permitted, inheritable and ambient sets are cleared on every thread. `CAP_NET_BIND_SERVICE` was only needed for `bind`. |
| 3 | `no_new_privs` | Set on every thread. Also `RLIMIT_CORE=0` and `PR_SET_DUMPABLE=0`: no core dumps, and no ptrace attach by other processes of the same user. |
| 4 | Landlock | Uses the highest ABI the kernel offers (1–7). If Landlock is unsupported it is skipped and reported (see below). |
| 5 | seccomp-bpf | A deny-list filter synchronised to all threads (`SECCOMP_FILTER_FLAG_TSYNC`). |

**Landlock** (file system):

| Access | Allowed |
|--------|---------|
| read | the TLS directory and configuration file given by the server; `/etc/localtime`, `/usr/share/zoneinfo`, `/etc/mime.types`, `/dev/urandom`, `/proc/self` |
| read, write, create, rename, delete, truncate | the data directory |
| write | `/dev/null` |
| execute | nothing |

Everything else is invisible to the process, even for root: `/etc/shadow`,
other services' data, SSH keys and the binary's own directory. Paths that
do not exist are skipped and reported.

**Landlock** (network and scopes):

- On **ABI ≥ 4** (Linux 6.7) TCP `bind` and `connect` are handled with no
  rule at all. The process cannot open a new listening port or connect
  anywhere, so it cannot call home, scan the LAN or reach a metadata
  service. Listeners bound before Apply keep accepting connections.
  Binding an *ephemeral* port (port 0) cannot be restricted by Landlock.
- On **ABI ≥ 6** abstract unix sockets are scoped. On ABI ≥ 7 signals are
  scoped as well, so the process cannot signal processes outside its
  domain. Receiving `SIGHUP` from systemd still works.

**seccomp.** The filter returns `EPERM`; it never kills, so a forgotten code
path fails with an error instead of crashing the server. Only a system call
from a foreign ABI (32-bit `int 0x80`, x32) kills the process. The filter
denies:

- `execve` and `execveat`;
- `ptrace`, `process_vm_readv` and `process_vm_writev`, `kcmp`,
  `pidfd_getfd`;
- `mount`, `umount2`, the new mount API, `pivot_root` and `chroot`;
- `unshare`, `setns`, `clone` with any `CLONE_NEW*` flag, and `clone3`
  (which returns `ENOSYS` so callers fall back to the checkable `clone`);
- kernel modules, `kexec_*`, `reboot`, `swapon` and `swapoff`;
- `bpf`, `perf_event_open`, `userfaultfd`, `io_uring_*`, the keyring
  (`keyctl`, `add_key`, `request_key`), `open_by_handle_at` and
  `name_to_handle_at`, `fanotify_init`, `quotactl`, `acct`, `syslog`,
  `personality`;
- the NUMA memory policy calls;
- `iopl`, `ioperm` and `modify_ldt` on amd64;
- clock changes (`settimeofday`, `clock_settime`, `adjtimex`,
  `clock_adjtime`) and host name changes;
- all `set*id` calls, `setgroups` and `capset`, because privileges were
  already dropped;
- the Landlock calls, because the sandbox is sealed;
- `socket` and `socketpair` with any family but `AF_UNIX`, `AF_INET` and
  `AF_INET6` (no netlink, packet or vsock), which fail with
  `EAFNOSUPPORT`;
- MPTCP sockets (`EPROTONOSUPPORT`). Landlock's TCP rules do not apply to
  MPTCP, and since Go 1.24 `net.Listen` tries MPTCP first. Listeners
  created before Apply are not affected, and new sockets fall back to plain
  TCP, which Landlock covers.

The Go runtime keeps working throughout: threads, signals, timers, epoll,
`accept`, file writes with rename, and garbage collection. The tests in
`internal/sandbox` check this in a re-executed child process.

**Go and cgo.** Credentials, capabilities, `no_new_privs` and Landlock
domains are per-thread kernel attributes, and Go starts several threads
before `main`. The package applies them with `syscall.AllThreadsSyscall`,
which **requires `CGO_ENABLED=0`**. All release builds use it (Dockerfile,
install script). In a cgo build, Landlock and the all-thread capability
drop are reported as skipped. seccomp still applies, and its TSYNC flag also
sets `no_new_privs` on every thread.

**Report.** Apply returns what was applied and what was skipped. The server
logs this at startup, for example:

```
level=INFO msg=sandbox applied="capabilities: all sets cleared (effective, permitted, inheritable, ambient, bounding)"
level=INFO msg=sandbox applied=no_new_privs
level=INFO msg=sandbox applied="core dumps disabled (RLIMIT_CORE=0, not dumpable)"
level=INFO msg=sandbox applied="landlock ABI 7 (fs+net+scope): read-only /etc/mad-marbles/tls, …; read-write /var/lib/mad-marbles"
level=INFO msg=sandbox applied="seccomp: 80 syscalls denied, socket families limited to unix/inet/inet6, MPTCP and clone namespace flags denied"
```

Steps that could not be applied are logged as warnings (`msg=sandbox skipped=…`). The exact wording
depends on the kernel.

**Verify a running server.**

```bash
pid=$(systemctl show -p MainPID --value mad-marbles)
grep -E 'Uid|NoNewPrivs|Seccomp|Cap(Eff|Prm|Amb)' /proc/$pid/status
#   NoNewPrivs: 1   Seccomp: 2   CapEff/CapPrm/CapAmb: 0000000000000000
cat /sys/kernel/security/lsm            # "landlock" must be listed
journalctl -u mad-marbles | grep sandbox
```

Landlock has no `/proc` flag. Check the startup log, or try a forbidden
path from the process's point of view. The tests do exactly that:
`go test ./internal/sandbox/`.

**Switches.** `-sandbox=false` disables everything, for debugging only.
`-landlock=false`, `-seccomp=false` and `-drop-caps=false` disable single
mechanisms. They are also available as `sandbox.*` in `config.json`.

**Stacking with the arcade launcher.** The [arcade
launcher](https://github.com/rom/arcadelauncher) runs every game in its own
sandbox: rlimits, `no_new_privs`, Landlock, seccomp, its own data directory
and its own loopback port. When Mad Marbles runs under the launcher, its
in-process sandbox is applied **in addition**. Landlock domains nest and
seccomp filters stack, and both are always the intersection of all
layers. Nothing can widen what the launcher allowed. The game only narrows
it further, to exactly its own data directory and no new sockets.

## 5. systemd (`deploy/systemd/mad-marbles.service`)

The service runs as the static system user `madmarbles`, not as
`DynamicUser`. The TLS key is shared with that group
(`root:madmarbles 0640`), and certbot's deploy hook needs a stable group.

| Setting | Effect |
|---------|--------|
| `User=madmarbles`, `AmbientCapabilities=` and `CapabilityBoundingSet=CAP_NET_BIND_SERVICE`, `NoNewPrivileges=yes`, `SecureBits=noroot-locked` | Unprivileged from the start. Only ports below 1024 may be bound, and the server drops even that after binding. |
| `ProtectSystem=strict`, `ReadWritePaths=/var/lib/mad-marbles`, `ProtectHome`, `PrivateTmp`, `InaccessiblePaths=…` | Read-only OS. The state directory is the only writable place. |
| `NoExecPaths=/`, `ExecPaths=/usr/local/bin/mad-marbles` | Nothing else can be executed: no shell, no curl, no interpreter. |
| `PrivateDevices`, `DevicePolicy=closed`, `ProtectKernelTunables/Modules/Logs`, `ProtectControlGroups`, `ProtectClock`, `ProtectHostname`, `ProtectProc=invisible`, `ProcSubset=pid` | No devices, no kernel knobs, no view of other processes. |
| `RestrictNamespaces`, `RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX`, `PrivateIPC`, `LockPersonality`, `MemoryDenyWriteExecute`, `RestrictRealtime`, `RestrictSUIDSGID`, `RemoveIPC`, `KeyringMode=private` | No namespaces, raw or netlink sockets, W+X memory or personality tricks. |
| `SocketBindDeny=any`, `SocketBindAllow=tcp:80,443,8080,8443` | Even with a bug, no other port can be bound. Adapt the list to your ports. |
| `SystemCallFilter=@system-service ~@privileged @resources …`, `SystemCallArchitectures=native`, `SystemCallErrorNumber=EPERM` | A system call allow-list at the service level. A few calls are re-allowed for the in-process sandbox (`capset`, `prctl`, `seccomp`, `landlock_*`, `setrlimit`). |
| `UMask=0077`, `StateDirectory=mad-marbles` (0700), `ConfigurationDirectory=mad-marbles` (0750) | Private files. |
| `LimitNOFILE`, `LimitCORE=0`, `TasksMax`, `MemoryHigh/Max`, `CPUQuota` | A runaway process cannot take the host down. |
| `IPAddressDeny/Allow` | Commented examples to restrict who may connect. |

`systemd-analyze security mad-marbles.service` reports **1.6 OK** as
shipped. It reports about 1.1 when you listen on a port of 1024 or above
behind a proxy: drop the capability, set `PrivateUsers=yes` and add an
`IPAddressAllow=` list.

`mad-marbles-certs-reload.path` watches `/etc/mad-marbles/tls/*.pem` and
reloads the service (SIGHUP) when they change.

## 6. SELinux (`deploy/selinux/`)

The module `mad-marbles` defines the domain `madmarbles_t`. It is entered
when systemd executes `/usr/local/bin/mad-marbles`, which is labelled
`madmarbles_exec_t`. The domain may:

- bind `http_port_t` (80, 443, …) and `madmarbles_port_t`, which `build.sh`
  assigns to 8080 and 8443 by default;
- read `madmarbles_etc_t` (`/etc/mad-marbles`) and `madmarbles_cert_t`
  (`/etc/mad-marbles/tls`);
- manage `madmarbles_var_lib_t` (`/var/lib/mad-marbles`).

It has **no `name_connect` permission at all**, and a `neverallow` guards
this. It may not execute files and has no `sys_ptrace`.

```bash
sudo deploy/selinux/build.sh            # or: build.sh 8080 9000-9010
ps -eZ | grep madmarbles_t
ausearch -m AVC -ts recent -c mad-marbles
```

The interface file offers `madmarbles_manage_certs` for a certbot domain and
`madmarbles_read_data` for backups.

## 7. AppArmor (`deploy/apparmor/usr.local.bin.mad-marbles`)

The profile `mad-marbles` allows:

- TCP and unix sockets (raw, packet and netlink are denied);
- reading `/etc/mad-marbles/**` and certbot's `live`/`archive` PEM files;
- writing `/var/lib/mad-marbles/**`;
- the few runtime files Go reads.

It denies executing anything from the system binary directories, `ptrace`,
`mount` and `/etc/shadow`. `scripts/install.sh` loads it when AppArmor is
enabled.

## 8. Containers (`deploy/docker/`)

- **Image.** A multi-stage build: `golang` builds the binary with
  `CGO_ENABLED=0 go build -trimpath -ldflags "-s -w"`, and the result goes
  onto `gcr.io/distroless/static-debian12:nonroot`. The image has no shell,
  no package manager and no libc, and runs as uid 65532.
- **Runtime** (`compose.yaml`):
  - `read_only: true`, and `/data` is the only writable volume;
  - `cap_drop: [ALL]` and `no-new-privileges:true`;
  - a small `noexec` tmpfs;
  - pids, memory and nofile limits.

  The container listens on 8080; publish it on 80 or 443 on the host.
- **Sandbox.** The in-process sandbox stacks with Docker's default seccomp
  profile. Recent Docker versions allow the Landlock system calls; on older
  ones Landlock is reported as skipped and the rest still applies.
- **TLS.** Mount the certificate read-only, with the key readable by uid
  65532. Reload with `docker kill -s HUP <container>`.

## 9. Build and supply chain

- `CGO_ENABLED=0`: a static binary, no libc or loader, required for the
  sandbox.
- `-trimpath` for reproducible paths. The only dependency outside the
  standard library is `golang.org/x/sys`.
- The web client is embedded (`go:embed`). It has no npm dependencies, no
  CDN and no third-party requests from players' browsers.

## 10. Operator checklist

- [ ] Build with `CGO_ENABLED=0` (`make build` does). The startup log must
      show `msg=sandbox` lines with `landlock ABI …` and `seccomp: …`.
- [ ] Run under the shipped systemd unit (or the container setup). Do not
      run as root. If you must start as root, pass `-user madmarbles`.
- [ ] TLS:
  - [ ] Use `scripts/letsencrypt.sh` (public host) or
        `scripts/gen-selfsigned.sh -c` (LAN).
  - [ ] Key `root:madmarbles 0640` in `/etc/mad-marbles/tls`, directory
        `0750`.
  - [ ] `httpRedirectPort` set if you serve on 443.
- [ ] Behind a reverse proxy:
  - [ ] Listen on `127.0.0.1`.
  - [ ] Set `trustProxyHeaders` and `trustedProxies` to the proxy only.
  - [ ] Drop `CAP_NET_BIND_SERVICE` and set `PrivateUsers=yes` in the unit.
- [ ] `frameAncestors`: leave empty. The arcade launcher does not need it;
      list an origin only if another site must embed the game.
- [ ] Adapt `SocketBindAllow=` in the unit and the SELinux port labels if
      you change ports.
- [ ] Check the kernel:
  - [ ] `cat /sys/kernel/security/lsm` contains `landlock`. Linux ≥ 6.7
        gives you the TCP restrictions.
  - [ ] `/proc/<pid>/status` shows `NoNewPrivs: 1`, `Seccomp: 2` and
        `CapEff: 0000000000000000`.
- [ ] `systemd-analyze security mad-marbles.service` should report below
      2.0.
- [ ] Back up `/var/lib/mad-marbles/` (the scores file). Watch
      `journalctl -u mad-marbles` for `sandbox skipped` lines and rate-limit
      warnings.
- [ ] Keep Go and the binary up to date: most fixes for TLS and HTTP
      parsing come with Go releases.

## 11. Reporting

Please report vulnerabilities privately to the repository owner (GitHub
security advisory) rather than in a public issue.
