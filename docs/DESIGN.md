# Mad Marbles: design and architecture

Mad Marbles is a marble-rolling game in the spirit of the classic arcade
racers. You steer a glass marble over isometric courses before the clock
runs out. The game is one Go binary. It serves an HTML5 client that runs in
any modern browser on phones, tablets, desktops and TVs.

```
 browser (ES modules, Canvas 2D, WebAudio)          mad-marbles (Go, one static binary)
┌───────────────────────────────────────────┐      ┌──────────────────────────────────────────┐
│ main.js   App: screens, HUD, run state    │      │ cmd/mad-marbles  config → sandbox → serve│
│ game.js   level loop, rules, scoring      │ HTTP │ internal/server  routes, headers, limits │
│ physics.js marble + enemies (240 Hz)      │◄────►│ internal/levels  course builder, 22 levels│
│ render.js isometric renderer, particles   │ JSON │ internal/scores  top-10 per difficulty   │
│ audio.js / music.js synth SFX + music     │      │ internal/config  defaults/file/env/flags │
│ input.js  keyboard, gamepad, touch, tilt  │      │ internal/sandbox landlock, seccomp, caps │
│ ui.js     menus, settings, focus nav      │      │ web/ (go:embed)  the client above        │
└───────────────────────────────────────────┘      └──────────────────────────────────────────┘
```

## 1. Principles

- **One artifact.** `go build` produces a static binary that contains every
  asset (`go:embed`). There is no runtime dependency, no CDN and no build
  step for the client.
- **The server is the source of truth for courses and scores**, and the
  browser does the simulation. Courses are generated in Go and validated by
  tests (reachability, sizes, item placement). The client fetches them as
  JSON.
- **Small, boring, hardened.** Only the Go standard library plus
  `golang.org/x/sys` for the sandbox. Strict CSP with no inline script.
  Rate limits, strict input decoding, and a sandbox the process applies to
  itself.
- **Plays everywhere.** The layout is responsive. Keyboard (remappable),
  gamepad, touch stick, drag and tilt are all supported, and every menu can
  be driven with a D-pad, so a TV with a remote or a gamepad works.

## 2. Server

### 2.1 Start-up (`cmd/mad-marbles`)

1. `config.Load` merges, in order: defaults, the JSON config file,
   `MADMARBLES_*` environment variables, then command-line flags.
   `-check-config`, `-print-config`, `-list-levels` and `-version` exit early.
2. The data directory is created (and handed to the target user when started
   as root). The score store is opened.
3. Listeners are opened. With TLS, the certificate is loaded; an optional
   second listener redirects HTTP to HTTPS.
4. `sandbox.Apply` runs once every file and socket it needs is open (see
   [SECURITY.md](SECURITY.md)). The steps are: switch user, drop
   capabilities, set no_new_privs, apply Landlock (filesystem: TLS
   directories and config read-only, data directory read-write; network:
   bind only the configured ports), then install the seccomp deny-list.
5. The server runs. `SIGHUP` reloads the certificate. `SIGINT`/`SIGTERM`
   shut down gracefully.

### 2.2 HTTP API (`internal/server`)

| Method | Path | Purpose |
|---|---|---|
| GET | `/healthz` | liveness (`ok`), used by systemd, Docker and the arcade launcher |
| GET | `/api/config` | title, version, difficulties offered, client defaults |
| GET | `/api/levels` | course summaries (name, theme, size, time, music) |
| GET | `/api/levels/{n}` | a full course: height map, kinds, items, enemies |
| GET | `/api/scores?difficulty=<id>\|all` | top lists; `all` returns `entries` merged and `lists` per difficulty |
| POST | `/api/scores` | submit a finished run; returns the rank (0 = not listed) |
| GET | everything else | embedded client; unknown paths fall back to `index.html` |

- Static assets are compressed with gzip once at start-up and served with
  strong ETags and `Cache-Control`. `index.html` is a template (`{{TITLE}}`,
  `{{VERSION}}`) and is never cached.
- Every response gets CSP, `nosniff`, `Referrer-Policy`, COOP/CORP,
  `Permissions-Policy`, framing protection, and HSTS when TLS is on.
- Score `POST`s must be JSON, at most 4 KiB, with no unknown fields and
  from the same origin. The score is checked for plausibility against the
  course data (see 2.4).
- A token bucket per client address limits API calls; posts cost extra. A
  listener wrapper caps simultaneous connections per address. Client
  addresses come from `X-Forwarded-For` only when the peer is a trusted
  proxy.

### 2.3 Courses (`internal/levels`)

Courses are written in Go with a small "turtle" **builder**. The turtle
walks over a grid and lays down track segments:

```go
b := NewBuilder("Zig Zag", ...)
b.Width(4).Flat(4).Slope(6, -2).Turn(Right).Flat(3).Gems(3).
  Curve(...).Waves(8, 0.6, 2).Gap(2).Checkpoint().Bank(6, 0.5).Finish()
```

- A cell has **four corner heights** and a **kind**: floor, wall, goal,
  ice, sticky mud, acid, jump pad (spring), conveyors in four directions,
  checkpoint, rail, paint. Corners make smooth slopes, banks, waves and
  half-pipes possible on a grid.
- Segments: `Flat`, `Slope`, `Curve`, `Waves`, `Bank`, `HalfPipe`,
  `Ridge`, `Drop`, `Gap`, `Kicker`, `Width`/`Center`, `Turn`, `Conveyor`,
  `Checkpoint`, `Gems`, enemies, and the low-level `Block`/`Hole`/`Paint`.
- The builder refuses overlapping track and clamps wave amplitude so every
  slope stays climbable.
- `levels_test.go` checks that each course is reachable from start to goal.
  It runs a BFS over cells with jumps of up to 4 empty cells, at the
  "normal" and the "insane" fall limits. It also checks that start,
  checkpoints and gems lie on walkable cells, and that names are unique.

There are **22 courses**:

| # | Course | Theme | Idea |
|---|---|---|---|
| 1 | First Roll | classic | tutorial: slopes, steps, first gems |
| 2 | Downhill Dash | candy | speed and steps |
| 3 | Zig Zag | meadow | tight alternating turns |
| 4 | Rolling Hills | jungle | waves, first munchers |
| 5 | Ice Palace | glacier | no grip |
| 6 | Steelie Alley | midnight | heavy black marbles chase you |
| 7 | Rope Bridges | sunset | narrow bridges |
| 8 | Acid Rain | toxic | acid pools |
| 9 | Conveyor Works | factory | conveyors, some against you |
| 10 | Spring Fling | candy | jump pads |
| 11 | Half-Pipe Heaven | ocean | half-pipes and banks |
| 12 | Vortex | cosmic | vacuums pull you in |
| 13 | Birds of Prey | desert | swooping birds |
| 14 | Leap of Faith | sunset | kickers and long gaps |
| 15 | The Spiral | gold | spiral descent |
| 16 | Ridge Runner | lava | knife-edge ridges |
| 17 | The Gauntlet | toxic | every enemy type |
| 18 | Freefall | sky | big drops, glass floors |
| 19 | Chaos Factory | factory | ice, conveyors and banks together |
| 20 | Lava Lake | lava | islands in lava |
| 21 | Silly Race | candy | uphill, controls feel reversed |
| 22 | The Ultimate | neon | the longest course, everything at once |

Each course has its own **music spec**: seed, tempo, root note, scale and
style. The client composes the music from it, so every course sounds
different without shipping audio files.

### 2.4 Difficulty and scoring

| Difficulty | Time × | Max safe fall | Enemy speed | Control | Time penalty on fall | Score × | Other |
|---|---|---|---|---|---|---|---|
| Super easy | 2.2 | ∞ | 0.5 | 1.15 | 0 s | 0.5 | guard rails at track edges |
| Easy | 1.6 | 5 | 0.75 | 1.08 | 1 s | 0.75 | |
| Normal | 1.0 | 3.6 | 1.0 | 1.0 | 2 s | 1 | |
| Hard | 0.85 | 3 | 1.2 | 1.0 | 3 s | 1.5 | |
| Super hard | 0.75 | 2.6 | 1.4 | 0.97 | 4 s | 2 | 5 lives |
| Insane | 0.7 | 2.2 | 1.65 | 0.95 | 5 s | 3 | 3 lives |

- The course time is `length / 2.2 + 14` seconds, times the difficulty's
  time factor. Unused time carries over to the next course (up to 120 s).
- Points: 250 per gem, 1000 per course, and 50 per second left on the clock.
  All of these are multiplied by the difficulty factor.
- `scores.Validate` rejects impossible runs: more points than
  `levels.MaxScore` allows for the courses completed, more gems than exist,
  or less than 4 s per course.
- There is one **top 10 per difficulty** (size configurable), stored in
  `data/scores.json`. Writes are atomic (temporary file, fsync, rename,
  mode 0600).

## 3. Client

Plain ES modules, no framework, no build step (`web/js`).

### 3.1 Game loop (`game.js`, `main.js`)

`requestAnimationFrame` drives rendering. Physics runs at a **fixed 240 Hz**
with an accumulator, so behaviour does not depend on the display's refresh
rate (60/120/144 Hz). A course goes through these states: intro fly-over →
countdown → play → (fall → respawn at the last checkpoint) → goal or time
up. The `App` holds the run: difficulty, course index, score, lives and
carried time. When the run ends, it offers name entry and submits the score.

A demo course rolls behind the title screen. After `attractMode` idle seconds
the menu fades out and the demo tours other courses (attract mode). Any input
brings the menu back.

### 3.2 Physics (`physics.js`)

- The terrain is a height field. Height and slope are sampled with bilinear
  interpolation of the four cell corners. Walls are discontinuities between
  neighbouring cells.
- The marble is a ball of radius 0.3. Gravity is projected onto the slope;
  rolling friction depends on the surface (ice is slippery, mud is sticky).
  Player input is an acceleration, and there is a brake.
- While on the ground the marble follows the surface. When the surface
  drops away faster than the marble can follow, it becomes ballistic and
  lands later. That gives natural jumps off kickers and drops.
- A fall higher than the difficulty's **max fall**, or into the void or
  acid, breaks the marble (glass shards). Super easy adds invisible guard
  rails, except where there is lower ground ahead to jump to.
- Springs launch the marble. Conveyors push it. Steelies (heavy marbles)
  collide elastically. Munchers chase and swallow. Birds swoop. Vacuums
  pull.

### 3.3 Rendering (`render.js`, `themes.js`)

- **Isometric projection:** a cell is 64×32 px, and one height unit is
  20 px. The camera follows the marble with look-ahead and smoothing, and
  shakes on hard landings.
- **Terrain** is drawn once into cached 512 px chunks, kept in an LRU.
  Each cell draws its side walls with shading and strata lines, the top as
  two triangles lit by their normals, surface details (checker, ice glints,
  conveyor arrows, acid bubbles) and ambient-occlusion edges.
- **Sprites** (marble, enemies, gems, flags) are drawn to a scratch canvas.
  The silhouettes of terrain columns in front of them are then cut out with
  `destination-out`, so the marble disappears correctly behind walls.
- **The marble** is shaded with a rotation matrix (swirls and stripes
  really roll). It has specular highlights, a rim light and a contact
  shadow. There are five skins and eight colours.
- **Effects:** particles (sparks, dust, shards, confetti), gems that spin
  and bob, checkpoint flags, a goal with a checker pattern and an arch.
  There are 16 themed backgrounds (stars, sun, clouds, auroras, …) and a
  vignette.
- Quality settings (low/medium/high) change the pixel ratio, the
  number of particles and the background effects.

### 3.4 Audio (`audio.js`, `music.js`)

Everything is synthesised with WebAudio, so the game ships no audio files.

- Sound effects come from oscillators and noise with envelopes: roll (pitch
  and level follow speed), bump, land, jump, gem, checkpoint, break, goal,
  menu clicks, countdown.
- Music: `compose(spec)` turns the course's spec into a chord progression,
  bass, arpeggios, a lead melody and drums, in one of several styles. A
  look-ahead scheduler plays it with a shared reverb and delay bus. Music
  and sound effects have separate volumes.

### 3.5 Input (`input.js`) and UI (`ui.js`)

- Keyboard: every action can be rebound (two keys per action) under
  Settings → Controls.
- Gamepad: analog stick with a dead zone, D-pad, A/B/X, triggers, Start.
- Touch: virtual stick, drag-to-steer or tilt (device orientation), plus
  a brake button.
- "Up" means up the screen by default. An isometric mode follows the grid
  diagonals instead.
- Menus use spatial focus navigation: arrows, D-pad or stick move to the
  nearest focusable element in that direction. Enter/A selects, Esc/B goes
  back.
- Settings are stored in `localStorage`:
  - controls, dead zone, control mode;
  - display: UI theme, quality, FPS counter, screen shake, reduced motion;
  - audio volumes;
  - marble colour and skin;
  - player name.
  Course progress is stored there too, for level select.

### 3.6 Responsive design

- Typography and HUD scale with `clamp()` on the viewport.
- Phones get touch controls and safe-area padding. On tablets the HUD and
  stick are sized for the thumb.
- On TVs, the base font size grows with the viewport (up to 34 px), so
  menus and HUD stay readable from the couch. Focus rings are clearly
  visible for gamepad or remote navigation.
- The canvas uses the device pixel ratio, capped by the quality setting.

## 4. Arcade launcher integration

[arcadelauncher](https://github.com/rom/arcadelauncher) starts games as
child processes on loopback, proxies them, and injects a bridge script.
Mad Marbles fits that model:

- **Start:** the launcher runs
  `mad-marbles -listen {address} -port {port} -data-dir {data}` and polls
  `/healthz`. Start-up takes milliseconds.
- **Scores:** the launcher reads `/api/scores?difficulty=all` (`entries`
  with `name`, `score`, `date`, `difficulty`). It treats a `POST
  /api/scores` as "round over".
- **Framing:** the launcher rewrites `frame-ancestors` itself, and the
  game's CSP (`script-src 'self'`) allows the bridge script, which is served
  from the game's own origin.
- **Exit:** holding Esc (handled by the bridge) leaves the game. Inside a
  frame, the title screen also shows **Exit to arcade**, and Esc/B on the
  title screen does the same. It posts
  `{source: 'arcade-bridge', type: 'exit'}` to the launcher.
- **Gamepads:** the game reads gamepads itself (`nativeGamepad: true`).

A ready catalog entry is in
[`deploy/arcade/mad-marbles.json`](../deploy/arcade/mad-marbles.json). See
[INSTALL.md](INSTALL.md#arcade-launcher).

## 5. Repository layout

```
cmd/mad-marbles/     main: config, listeners, sandbox, signals
internal/config/     configuration (defaults, file, env, flags) + tests
internal/levels/     course builder, 22 courses, difficulties + tests
internal/scores/     top lists, validation, atomic storage + tests
internal/server/     HTTP handlers, headers, rate limits, TLS + tests
internal/sandbox/    Landlock, seccomp, capabilities, no_new_privs
web/                 the browser client (embedded)
tools/autopilot.mjs  headless bot that plays every course (Playwright-free)
deploy/              systemd, SELinux, AppArmor, nginx, Docker, arcade
scripts/             certificates (self-signed, Let's Encrypt), install
configs/             example configuration
docs/                this documentation
```

## 6. Testing

- `make test`: Go unit tests. They cover config precedence, score
  validation and storage, course reachability and placement, the HTTP API
  and headers, and the sandbox (in a child process).
- `make dev` followed by `make autopilot DIFFICULTY=normal`: a Node script
  loads the real client physics. For each course it plans a path with
  Dijkstra over the cells, then drives the marble with a velocity
  controller to the goal. This catches courses that are impossible or too
  tight on time.
