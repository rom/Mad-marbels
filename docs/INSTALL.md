# Mad Marbles: installation

## 1. Requirements

- **To build:** Go 1.24 or newer, and `make` (optional).
- **To run:** Linux, macOS, Windows or BSD. Only Linux applies the
  in-process sandbox; elsewhere the game runs without it.
- **Players:** a current browser (Chrome, Edge, Firefox or Safari, desktop
  or mobile; Android TV and smart-TV browsers with ES modules).
- **Hardening:** Landlock needs kernel 5.13 or newer (5.19+ for file
  renames, 6.7+ for network rules). Older kernels skip what they lack and
  log it.

## 2. Build

```bash
git clone https://github.com/rom/Mad-marbels.git
```

```bash
cd Mad-marbels && make
```

`make` runs `go vet` and the tests, then builds `bin/mad-marbles`. Without
make:

```bash
CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o bin/mad-marbles ./cmd/mad-marbles
```

**`CGO_ENABLED=0` matters.** In a cgo build the Go runtime cannot apply
Landlock and the capability drop to every thread, so the sandbox skips both
and logs a warning.

Cross-compile, for example for a Raspberry Pi:

```bash
GOOS=linux GOARCH=arm64 make build
```

The binary contains the whole game. Copy it anywhere.

## 3. Quick start

```bash
bin/mad-marbles
```

Open <http://localhost:8080>. From another device on the network, use
`http://<this-host>:8080`. Phones need HTTPS for tilt control
(section 5).

## 4. Install as a hardened systemd service

```bash
sudo scripts/install.sh
```

The installer:

- creates the system user `madmarbles`;
- installs `/usr/local/bin/mad-marbles`;
- writes `/etc/mad-marbles/config.json` (an existing one is kept);
- creates `/var/lib/mad-marbles` for the scores;
- installs and starts `mad-marbles.service`, plus a path unit that reloads
  the service when the certificate changes;
- loads the SELinux module (Fedora/RHEL) or the AppArmor profile
  (Debian/Ubuntu/SUSE) when the system uses one.

`--dry-run` shows what it would do; `scripts/uninstall.sh` removes it again.

```bash
systemctl status mad-marbles
```

```bash
journalctl -u mad-marbles -f
```

```bash
systemd-analyze security mad-marbles
```

The unit (`deploy/systemd/mad-marbles.service`) gives the service only
`CAP_NET_BIND_SERVICE`, which the server drops right after binding. It also
sets `ProtectSystem=strict`, `SystemCallFilter`, `RestrictAddressFamilies`,
`SocketBindAllow`, `MemoryDenyWriteExecute`, a private /tmp and devices, and
more. Optional `IPAddressAllow` lines restrict who may connect. The server then adds its own sandbox on top. Details are
in [SECURITY.md](SECURITY.md).

To change the port, edit `/etc/mad-marbles/config.json`. Also adapt
`SocketBindAllow=` in the unit (`systemctl edit mad-marbles`) and, on
SELinux systems, the port label:

```bash
sudo semanage port -a -t madmarbles_port_t -p tcp 9000
```

## 5. Certificates

### Self-signed (LAN, testing)

```bash
scripts/gen-selfsigned.sh -n marbles.lan -i 192.168.1.20 certs
```

This creates an ECDSA certificate (`certs/fullchain.pem`,
`certs/privkey.pem`) for the names and addresses given. With `-c`, it also
creates a small local CA (`certs/ca.pem`). Import that once into your
devices' trust stores, and later certificates are trusted without warnings.

For the service:

```bash
sudo scripts/gen-selfsigned.sh -c -g madmarbles -n marbles.lan /etc/mad-marbles/tls
```

Then set in `/etc/mad-marbles/config.json`:

```json
"tlsCert": "/etc/mad-marbles/tls/fullchain.pem",
"tlsKey": "/etc/mad-marbles/tls/privkey.pem"
```

### Let's Encrypt (public host)

```bash
sudo scripts/letsencrypt.sh -d marbles.example.com -m you@example.com
```

The script uses certbot. It installs the certificate into
`/etc/mad-marbles/tls`, gives the key to the `madmarbles` group, and adds a
renewal hook that copies new certificates and reloads the service
(`SIGHUP`, no downtime). The options are:

- `-w DIR`: webroot mode, when a web server already owns port 80;
- `-S`: stop the game briefly while it holds port 80;
- `-s`: Let's Encrypt staging, for tests.

Run the script with `-h` for all options.

A typical public setup listens on 443 and redirects 80:

```json
"port": 443, "httpRedirectPort": 80, "publicURL": "https://marbles.example.com"
```

## 6. Behind a reverse proxy

[`deploy/nginx/mad-marbles.conf`](../deploy/nginx/mad-marbles.conf) is a
complete nginx site with TLS, HTTP/2, compression and caching. Let the game
listen on loopback and trust the proxy:

```bash
bin/mad-marbles -listen 127.0.0.1 -port 8080 -trusted-proxies 127.0.0.1/32
```

## 7. Docker / Podman

```bash
docker compose -f deploy/docker/compose.yaml up -d --build
```

The image is a static binary on `distroless/static` running as a non-root
user. The compose file uses a read-only root filesystem, drops all
capabilities, sets `no-new-privileges`, and limits pids and memory. Scores
live on the `data` volume.

## 8. Arcade launcher

Mad Marbles plugs into [arcadelauncher](https://github.com/rom/arcadelauncher).
Add the entry from
[`deploy/arcade/mad-marbles.json`](../deploy/arcade/mad-marbles.json) to the
`games` list of the launcher's configuration. Then either:

- let the launcher build it from source (`source` is set: `make build`,
  installs `bin/mad-marbles`), or
- copy a built `bin/mad-marbles` to `<gamesDir>/mad-marbles/mad-marbles`.

How it works:

- The launcher starts the game on loopback with
  `-listen {address} -port {port} -data-dir {data}`. It waits for
  `/healthz`, then shows the game in its frame.
- `-trusted-proxies 127.0.0.1/32,::1/128` lets the game see real player
  addresses through the launcher's proxy, for rate limiting.
- High scores are read from `/api/scores?difficulty=all`; the *detail* column
  shows the difficulty.
- **Exiting:** hold Esc (the launcher's bridge). Or choose **Exit to arcade**
  on the title screen, or press Esc / gamepad B there. The game asks the
  launcher to return to its menu.
- The game reads gamepads itself, so the entry sets `nativeGamepad: true`.
- No `frameAncestors` setting is needed: the launcher adjusts framing
  headers for its own origin.

When the game runs standalone, the arcade-specific menu item is hidden.

## 9. Upgrading

Build or download the new binary, then:

```bash
sudo install -m 0755 bin/mad-marbles /usr/local/bin/mad-marbles && sudo systemctl restart mad-marbles
```

Scores (`/var/lib/mad-marbles/scores.json`) and the configuration are kept.
Players' settings live in their browsers.

## 10. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `address already in use` | another program uses the port: choose `-port` |
| `permission denied` binding port 80/443 | run via systemd (grants `CAP_NET_BIND_SERVICE`) or use a port ≥ 1024 |
| log: `msg=sandbox skipped=…` mentioning landlock or cgo | old kernel, or a cgo build: build with `CGO_ENABLED=0` |
| scores not saved | data directory not writable by the service user |
| no sound | browsers start audio only after the first tap or key press |
| tilt control unavailable | needs HTTPS, and on iOS a permission prompt (Settings → Controls) |
| `429 Too Many Requests` | raise `-rate-limit` / `-rate-burst`, or set `-trusted-proxies` behind a proxy |
