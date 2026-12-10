# Mad Marbles: usage

## 1. Playing

Open the server's address in a browser, for example `http://localhost:8080`.
Choose **Play** and a difficulty. Roll the marble from the start pad to the
checkered **GOAL** before the clock reaches zero.

- **Gems** give points. Time left at the goal gives points and carries over
  to the next course (up to 2 minutes).
- **Falling** off the track, falling too far, or rolling into acid or lava
  breaks the marble. You restart at the last checkpoint flag and lose time.
  On *super hard* and *insane* you also lose a life.
- **Surfaces:** ice is slippery; mud is sticky; arrows are conveyors; pads
  with a spring launch you into the air.
- **Enemies:** *steelies* (heavy black marbles) knock you around;
  *munchers* swallow you; *birds* swoop down; *vacuums* pull you in.
- **Practice** lets you play any course you have reached on its own. Its
  scores do not enter the top list.
- **High scores** has a top 10 for each difficulty, on the server. Your own
  best runs are also kept in the browser.

### Controls

| Action | Keyboard (default) | Gamepad | Touch |
|---|---|---|---|
| Roll | Arrows / WASD | left stick / D-pad | virtual stick, drag or tilt |
| Brake | Space / Left Shift | X / RT / LT | **Brake** button |
| Pause / back | Esc / P | Start / Back / B | pause button |
| Zoom | + / − | LB / RB | Settings → Display → Zoom |
| Mute music | M | | |
| Fullscreen | F | | |
| Menus | arrows + Enter/Space, Esc back | D-pad/stick + A, B back | tap |

Every key can be changed under **Settings → Controls**. Each action takes up
to two keys. Click a slot, then press the new key; Backspace clears the slot.

By default **up rolls up the screen**. Choose *Grid* under *Arrow mode* to
make the arrows follow the isometric grid instead.

### Settings

| Tab | Options |
|---|---|
| Controls | key bindings, arrow mode, touch control (stick, drag, tilt), sensitivity, gamepad dead zone |
| Display | UI theme (Synthwave, Arcade, Ocean, Sunset, Forest, Candy, High contrast), course colours (per course or one of 16 palettes), quality, zoom, screen shake, reduced motion, FPS counter |
| Audio | music volume, effects volume, mute music |
| Marble | colour (8) and skin (glass swirl, glossy, beach ball, cat's eye, chrome), with live preview |

Settings are saved in the browser (`localStorage`). **Reset** restores the
defaults; the server operator can choose some of those defaults (see below).

### Difficulties

| | Time | Safe fall height | Enemies | Lives | Score × |
|---|---|---|---|---|---|
| Super easy | 2.2 × | unlimited, guard rails | slow | ∞ | 0.5 |
| Easy | 1.6 × | high | slower | ∞ | 0.75 |
| Normal | 1 × | normal | normal | ∞ | 1 |
| Hard | 0.85 × | lower | faster | ∞ | 1.5 |
| Super hard | 0.75 × | low | fast | 5 | 2 |
| Insane | 0.7 × | very low | very fast | 3 | 3 |

## 2. Running the server

```bash
make build
```

```bash
bin/mad-marbles -port 8080
```

The server listens on all interfaces, port 8080, and keeps scores in
`./data`. Stop it with Ctrl+C.

### Configuration

Each setting can be set in four places. A later one overrides an earlier
one:

1. built-in defaults;
2. a JSON file (`-config file.json`, see
   [`configs/config.example.json`](../configs/config.example.json));
3. environment variables `MADMARBLES_<FLAG>` (for example
   `MADMARBLES_PORT=9000`, `MADMARBLES_TLS_CERT=…`);
4. command-line flags (`-port 9000`, `--port=9000`).

Useful commands:

```bash
bin/mad-marbles -config /etc/mad-marbles/config.json -check-config
```

```bash
bin/mad-marbles -config /etc/mad-marbles/config.json -print-config
```

```bash
bin/mad-marbles -list-levels
```

```bash
bin/mad-marbles -h
```

#### Network and TLS

| Flag | JSON | Default | Meaning |
|---|---|---|---|
| `-listen` (`-address`, `-addr`) | `listen` | `0.0.0.0` | IP address to listen on (`::`, `127.0.0.1`, …) |
| `-port` (`-p`) | `port` | `8080` | TCP port |
| `-tls-cert` (`-cert`) | `tlsCert` | | certificate chain (PEM); enables HTTPS |
| `-tls-key` (`-key`) | `tlsKey` | | private key (PEM) |
| `-http-redirect-port` | `httpRedirectPort` | `0` | with TLS: also redirect HTTP on this port |
| `-public-url` | `publicURL` | | public base URL, used for redirects |
| `-trusted-proxies` | `trustedProxies` | | CIDRs whose `X-Forwarded-For` is trusted |
| `-trust-proxy-headers` | `trustProxyHeaders` | `false` | trust `X-Forwarded-*` from anyone (only behind a proxy) |
| `-frame-ancestors` | `frameAncestors` | | origins allowed to embed the game in a frame |
| `-read-timeout`, `-write-timeout`, `-idle-timeout` | `readTimeout`, … | 10s, 30s, 2m | HTTP timeouts |
| `-max-conns-per-ip` | `maxConnsPerIP` | `64` | simultaneous connections per client |
| `-rate-limit`, `-rate-burst` | `rateLimit.perMinute`, `.burst` | 120, 40 | API requests per minute and client |

#### Server

| Flag | JSON | Default | Meaning |
|---|---|---|---|
| `-data-dir` (`-data`) | `dataDir` | `data` | where `scores.json` lives |
| `-title` | `title` | `Mad Marbles` | title in the browser |
| `-scores-per-list` | `scoresPerList` | `10` | entries per high score list |
| `-log-level` | `logLevel` | `info` | `debug`, `info`, `warn`, `error` |
| `-log-format` | `logFormat` | `text` | `text` or `json` |
| `-access-log` | `accessLog` | `false` | log every request |

#### Sandbox (Linux)

| Flag | JSON | Default | Meaning |
|---|---|---|---|
| `-sandbox` | `sandbox.enabled` | `true` | master switch |
| `-user`, `-group` | `sandbox.user`, `.group` | | when started as root: switch to this user after binding |
| `-no-new-privs` | `sandbox.noNewPrivs` | `true` | `PR_SET_NO_NEW_PRIVS` |
| `-landlock` | `sandbox.landlock` | `true` | restrict files and ports with Landlock |
| `-seccomp` | `sandbox.seccomp` | `true` | system call filter |
| `-drop-caps` | `sandbox.dropCapabilities` | `true` | drop all capabilities |

Boolean flags take `-flag=false`. See [SECURITY.md](SECURITY.md).

#### Game defaults

| Flag | JSON | Default | Meaning |
|---|---|---|---|
| `-difficulty` | `game.defaultDifficulty` | `normal` | preselected difficulty |
| `-difficulties` | `game.difficulties` | all | difficulties offered, e.g. `easy,normal,hard` |
| `-level-select` | `game.levelSelect` | `true` | allow practice on courses reached |
| `-unlock-all` | `game.unlockAll` | `false` | every course available for practice |
| `-theme` | `game.defaultTheme` | `synthwave` | default UI theme |
| `-music-volume`, `-sfx-volume` | `game.musicVolume`, `.sfxVolume` | 0.6, 0.8 | default volumes |
| `-attract-mode` | `game.attractMode` | `45` | idle seconds on the title before the demo tour (0 = off) |

Difficulty IDs: `super-easy`, `easy`, `normal`, `hard`, `super-hard`,
`insane`.

### Examples

A different port:

```bash
bin/mad-marbles -port 9000
```

Only on this machine, with JSON logs:

```bash
bin/mad-marbles -listen 127.0.0.1 -log-format json
```

HTTPS with a self-signed certificate, redirecting port 8080:

```bash
scripts/gen-selfsigned.sh certs
```

```bash
bin/mad-marbles -port 8443 -tls-cert certs/fullchain.pem -tls-key certs/privkey.pem -http-redirect-port 8080
```

A family setup with easy difficulties and every course unlocked:

```bash
bin/mad-marbles -difficulties super-easy,easy,normal -difficulty easy -unlock-all
```

Reload a renewed certificate without a restart:

```bash
kill -HUP "$(pidof mad-marbles)"
```

## 3. HTTP API

See [DESIGN.md §2.2](DESIGN.md#22-http-api-internalserver). Example:

```bash
curl -s 'http://localhost:8080/api/scores?difficulty=normal'
```
