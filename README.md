# Mad Marbles

A classic marble-rolling arcade game played on isometric height maps. Steer
a glass marble down twisting courses, over ice, conveyors, springs and
half-pipes, past steelies, munchers, birds and vacuums, and reach the goal
before the clock runs out.

![Birds of Prey, course 13](docs/screenshot.jpg)

- **22 courses**, each with its own look (16 themes) and its own
  procedurally composed background music. Sound effects are synthesised
  too.
- **Real ball physics** at 240 Hz on smooth height fields: slopes, banks,
  waves, half-pipes, jumps, ballistic flight, and falls that break the
  marble.
- **Six difficulties:** super easy, easy, normal, hard, super hard and
  insane.
- **Top 10 high-score list** per difficulty, kept on the server.
- **Settings:** remappable keys, gamepad, touch stick/drag/tilt, UI themes,
  course colours, marble colour and skin, quality, volumes.
- **Responsive:** phones, tablets, desktops and TVs (couch play with a
  gamepad or remote).
- **English and Swedish:** follows the browser, or pick a flag in the top
  right corner.
- **One static Go binary** with the browser client embedded. Configure it
  with flags, environment variables or a JSON file.
- **Hardened for Linux:** Landlock, seccomp, capability drop,
  no_new_privs, a locked-down systemd unit, SELinux and AppArmor policies,
  strict CSP, rate limits.
- **Works standalone** or inside
  [arcadelauncher](https://github.com/rom/arcadelauncher), starting from it
  and exiting back to it.

## Quick start

```bash
make
```

```bash
bin/mad-marbles -port 8080
```

Then open <http://localhost:8080>.

Arrows/WASD roll the marble. Space brakes. Esc pauses.

## Documentation

- [docs/USAGE.md](docs/USAGE.md): how to play, controls, settings, every
  configuration option.
- [docs/INSTALL.md](docs/INSTALL.md): building, systemd service,
  certificates (self-signed and Let's Encrypt), reverse proxy, Docker,
  arcade launcher.
- [docs/DESIGN.md](docs/DESIGN.md): architecture, physics, rendering,
  audio, course builder, scoring.
- [docs/SECURITY.md](docs/SECURITY.md): threat model and hardening.

## Repository

| Path | Contents |
|---|---|
| `cmd/mad-marbles` | the server binary |
| `internal/` | config, levels, scores, HTTP server, sandbox |
| `web/` | the browser client (ES modules, Canvas, WebAudio) |
| `deploy/` | systemd, SELinux, AppArmor, nginx, Docker, arcade launcher entry |
| `scripts/` | `gen-selfsigned.sh`, `letsencrypt.sh`, `install.sh`, `uninstall.sh` |
| `configs/` | example configuration |
| `tools/autopilot.mjs` | a bot that plays every course to check that they can be finished |

## Licence

GPL-3.0, see [LICENSE](LICENSE). The bundled Orbitron and Inter fonts are
under the SIL Open Font License (`web/fonts`).
