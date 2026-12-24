// A game run: loads courses, runs the fixed-step simulation, keeps time and
// score, and tells the UI what happened through hooks.

import { Terrain, K } from './level.js';
import { Marble, PHYS, makeEnemy, collideMarbles } from './physics.js';
import { project } from './render.js';
import { terrainTheme } from './themes.js';
import { audio } from './audio.js';
import * as input from './input.js';
import * as settings from './settings.js';
import { loadLevel } from './api.js';
import { lerp, smooth, clamp } from './util.js';
import { N_ } from './i18n.js';

export class Game {
  constructor(renderer, hooks) {
    this.R = renderer;
    this.hooks = hooks;
    this.world = null;
    this.state = 'idle';
    this.acc = 0;
  }

  /** Starts a run. points = server constants, diff = difficulty object. */
  async start({ difficulty, level = 1, practice = false, levelCount, points }) {
    this.diff = difficulty;
    this.practice = practice;
    this.levelCount = levelCount;
    this.points = points;
    this.score = 0;
    this.gems = 0;
    this.levelsDone = 0;
    this.playTime = 0;
    this.carried = 0;
    this.lives = difficulty.lives || 0;
    this.startLevel = level;
    await this.load(level);
  }

  async load(id) {
    this.state = 'loading';
    const L = await loadLevel(id);
    this.levelId = id;
    this.L = L;
    this.setupWorld(L, true);
    settings.reached(this.diff.id, id);
    const limit = L.timeLimit * this.diff.timeScale;
    this.time = this.practice ? limit : limit + Math.min(this.carried, this.points.maxCarriedTime);
    this.levelGems = 0;
    this.levelTime = 0;
    this.state = 'intro';
    this.introT = 0;
    this.countdown = 3;
    audio.playMusic(L.music);
    audio.setTempoMul(1);
    this.hooks.onLevel && this.hooks.onLevel(L, this);
    this.hud(true);
  }

  /** Builds the world objects for level L (also used for the title demo). */
  setupWorld(L, withMarble) {
    const T = new Terrain(L);
    const s = settings.get();
    const theme = terrainTheme(s.terrainTheme !== 'auto' ? s.terrainTheme : L.theme);
    this.T = T;
    this.R.setLevel(T, theme);
    const sz = T.height(L.start[0], L.start[1]);
    const marble = new Marble(L.start[0], L.start[1], sz);
    const di = this.diff ? this.diff.index : 2;
    const sm = this.diff ? this.diff.enemySpeed : 1;
    // goal centre
    let gx = 0, gy = 0, gn = 0;
    for (let y = 0; y < T.h; y++) for (let x = 0; x < T.w; x++) if (T.kind(x, y) === K.GOAL) { gx += x + 0.5; gy += y + 0.5; gn++; }
    gx /= gn || 1; gy /= gn || 1;
    this.world = {
      marble,
      marbleVisible: withMarble,
      marbleStyle: { color: s.marbleColor, skin: s.marbleSkin },
      marbleAlpha: 1,
      marbleScale: 1,
      enemies: (L.enemies || []).filter((e) => e.minDifficulty <= di).map((e) => makeEnemy(e, T, sm)).filter(Boolean),
      gems: (L.gems || []).map((g) => ({ x: g.x, y: g.y, z: T.heightOr(g.x, g.y, 0), taken: false })),
      checkpoints: (L.checkpoints || []).map((c) => ({ x: c[0], y: c[1], z: T.heightOr(c[0], c[1], 0), active: false })),
      goal: { x: gx, y: gy, z: T.heightOr(gx, gy, 0) },
      flash: 0,
      shake: s.shake && !s.reducedMotion,
    };
    this.respawnAt = { x: L.start[0], y: L.start[1] };
    this.invuln = 0;
    // flyover path: goal → checkpoints (reversed) → start
    const pts = [this.world.goal, ...[...this.world.checkpoints].reverse(), { x: L.start[0], y: L.start[1], z: sz }];
    this.flyPath = pts.map((p) => project(p.x, p.y, p.z));
    this.R.follow(marble.x, marble.y, marble.z, 0, 0, 0, true);
  }

  // ------------------------------------------------------------- demo mode

  async demo(id) {
    this.state = 'demo';
    const L = await loadLevel(id);
    this.diff = null;
    this.L = L;
    this.setupWorld(L, false);
    this.demoT = 0;
    this.state = 'demo';
  }

  // ------------------------------------------------------------------ loop

  /** Called every animation frame with the real elapsed time. */
  frame(dt) {
    const w = this.world;
    if (!w) return;
    const pad = input.pollPads();
    switch (this.state) {
      case 'demo': this.updateDemo(dt); break;
      case 'intro': this.updateIntro(dt); break;
      case 'play':
      case 'dying':
      case 'complete':
        this.acc += Math.min(dt, 0.1);
        while (this.acc >= PHYS.DT) {
          this.acc -= PHYS.DT;
          this.step(PHYS.DT, pad);
        }
        break;
      default: break;
    }
    if (w.flash > 0) w.flash = Math.max(0, w.flash - dt * 2.5);
    if (this.state !== 'paused') this.R.frame(w, this.state === 'paused' ? 0 : dt);
    const m = w.marble;
    audio.roll(this.state === 'play' ? m.speed() : 0, m.grounded, m.kind);
  }

  /** Draws without advancing (pause). */
  still() {
    if (this.world) this.R.frame(this.world, 0);
  }

  pathPoint(t) {
    const p = this.flyPath;
    if (p.length === 1) return p[0];
    const f = clamp(t, 0, 1) * (p.length - 1);
    const i = Math.min(p.length - 2, Math.floor(f));
    const k = smooth(f - i);
    return [lerp(p[i][0], p[i + 1][0], k), lerp(p[i][1], p[i + 1][1], k)];
  }

  updateDemo(dt) {
    this.demoT += dt;
    const dur = 6 + this.flyPath.length * 4;
    const t = (this.demoT % (dur * 2)) / dur;
    const [x, y] = this.pathPoint(t < 1 ? t : 2 - t);
    this.R.cam.x = lerp(this.R.cam.x, x, 0.05);
    this.R.cam.y = lerp(this.R.cam.y, y, 0.05);
    for (const e of this.world.enemies) if (e.type !== 'steelie') e.update(this.T, dt);
  }

  updateIntro(dt) {
    const fly = 2.6;
    const s = settings.get();
    this.introT += dt;
    if (s.reducedMotion || this.skipIntro) this.introT = Math.max(this.introT, fly);
    if (this.introT < fly) {
      const [x, y] = this.pathPoint(smooth(this.introT / fly));
      this.R.lookAt(x, y);
    } else {
      const m = this.world.marble;
      this.R.follow(m.x, m.y, m.z, 0, 0, dt);
      const c = Math.ceil(3 - (this.introT - fly) / 0.6);
      if (c !== this.countdown) {
        this.countdown = c;
        if (c > 0) { audio.play('beep', 1); this.hooks.onBanner && this.hooks.onBanner(String(c), '', 500); }
        else {
          audio.play('go');
          this.hooks.onBanner && this.hooks.onBanner(N_('GO!'), '', 700);
          this.state = 'play';
        }
      }
    }
    for (const e of this.world.enemies) if (e.type !== 'steelie') e.update(this.T, dt);
  }

  skip() { this.skipIntro = true; }

  event(type, v) {
    const m = this.world.marble;
    switch (type) {
      case 'bump':
        audio.play('bump', v);
        if (v > 3) {
          this.R.burst(m.x, m.y, m.z + 0.3, Math.min(14, v * 1.5), { color: '#fff', speed: 60, type: 'spark', size: 2, life: 0.35, gravity: 100, additive: true });
          this.R.shake(Math.min(8, v * 0.8));
        }
        break;
      case 'land':
        audio.play('land', v);
        this.R.burst(m.x, m.y, m.z, 10, { color: 'rgba(255,255,255,0.6)', speed: 45, size: 3, life: 0.5, gravity: -20, spread: 20 });
        if (v > 8) this.R.shake(v * 0.6);
        break;
      case 'spring':
        audio.play('spring');
        this.R.ring(m.x, m.y, m.z, '#ff4d6d');
        break;
      default: break;
    }
  }

  step(dt, pad) {
    const w = this.world, m = w.marble, T = this.T;
    const diff = this.diff;
    if (this.state === 'play') {
      this.time -= dt;
      this.levelTime += dt;
      this.playTime += dt;
    }
    const ctl = this.state === 'play' ? input.control(pad) : { x: 0, y: 0, brake: this.state === 'complete' };
    if (this.invuln > 0) this.invuln -= dt;

    // vortex forces
    let fx = 0, fy = 0, swallowed = false;
    for (const e of w.enemies) {
      if (e.type !== 'vacuum') continue;
      const f = e.force(m);
      if (f) { fx += f[0]; fy += f[1]; if (f[2] < 0.3 && this.state === 'play') swallowed = true; }
    }
    if (this.state === 'play' || this.state === 'complete') {
      const lost = m.step(T, dt, ctl, { control: diff.control, guardRails: diff.guardRails, maxFall: diff.maxFall, extraForce: [fx, fy] }, (t, v) => this.event(t, v));
      if (this.state === 'play') {
        if (lost) this.lose(lost);
        else if (swallowed) this.lose('vacuum');
      }
    }
    if (this.state === 'dying') this.updateDying(dt);

    // enemies
    for (const e of w.enemies) {
      if (e.type === 'steelie') {
        e.update(T, dt, m, null, null);
        if (e.alive && this.state === 'play') {
          const imp = collideMarbles(m, e.marble);
          if (imp > 0.5) { audio.play('clack', imp); this.R.shake(imp * 0.5); }
        }
      } else e.update(T, dt);
      if (this.state !== 'play' || this.invuln > 0) continue;
      if (e.type === 'muncher' && e.hits(m)) { e.eating = 1.6; this.lose('munch'); }
      if (e.type === 'bird' && e.hits(m)) {
        const l = Math.hypot(e.vx, e.vy) || 1;
        m.vx += (e.vx / l) * 7; m.vy += (e.vy / l) * 7;
        m.vz = 5; m.grounded = false; m.peak = m.z;
        e.cooldown = 1.2;
        audio.play('bird');
        this.R.burst(m.x, m.y, m.z + 0.5, 12, { colors: ['#ff6b4a', '#ffd23f'], speed: 70, size: 3, life: 0.6 });
      }
    }

    if (this.state !== 'play') {
      if (this.state === 'complete') this.R.follow(m.x, m.y, m.z, m.vx * 0.3, m.vy * 0.3, dt);
      return;
    }

    // cells under the marble
    if (m.grounded) {
      if (m.kind === K.GOAL) { this.complete(); return; }
      if (m.kind === K.CHECK) {
        let best = null, bd = Infinity;
        for (const c of w.checkpoints) {
          const d = Math.hypot(c.x - m.x, c.y - m.y);
          if (d < bd) { bd = d; best = c; }
        }
        if (best && !best.active && bd < 4) {
          best.active = true;
          this.respawnAt = { x: best.x, y: best.y };
          audio.play('checkpoint');
          this.R.ring(best.x, best.y, best.z, '#4dffa6');
          this.R.floatText(best.x, best.y, best.z, N_('CHECKPOINT'), '#4dffa6');
        }
      }
    }
    // gems
    for (const g of w.gems) {
      if (g.taken) continue;
      const dx = g.x - m.x, dy = g.y - m.y;
      if (dx * dx + dy * dy < 0.5 * 0.5 && Math.abs(m.z + 0.3 - (g.z + 0.45)) < 1.1) {
        g.taken = true;
        this.gems++;
        this.levelGems++;
        const pts = Math.round(this.points.gem * diff.scoreMultiplier);
        this.score += pts;
        audio.play('gem');
        this.R.burst(g.x, g.y, g.z + 0.45, 18, { colors: ['#fff', '#ffd23f', '#2de2ff'], speed: 90, size: 2.5, life: 0.7, type: 'spark', additive: true, gravity: 60 });
        this.R.floatText(g.x, g.y, g.z + 0.5, `+${pts}`, '#ffd23f');
        this.hud(false, 'gems');
      }
    }

    // time
    if (this.time <= 10 && Math.ceil(this.time) !== Math.ceil(this.time + dt)) audio.play('tick');
    audio.setTempoMul(this.time < 15 ? 1.12 : 1);
    if (this.time <= 0) {
      this.time = 0;
      this.timeUp();
      return;
    }
    this.R.follow(m.x, m.y, m.z, m.vx, m.vy, dt);
    this.hudTick = (this.hudTick || 0) + dt;
    if (this.hudTick > 0.1) { this.hudTick = 0; this.hud(); }
  }

  lose(reason) {
    const w = this.world, m = w.marble;
    this.state = 'dying';
    this.dyingT = 0;
    this.lostReason = reason;
    const col = w.marbleStyle.color;
    switch (reason) {
      case 'shatter':
        audio.play('shatter');
        w.marbleVisible = false;
        this.R.burst(m.x, m.y, m.z + 0.3, 26, { colors: [col, '#ffffff', col], speed: 160, type: 'shard', size: 6, life: 1.4, gravity: 420, up: 120 });
        this.R.shake(12);
        w.flash = 0.35;
        break;
      case 'fall': audio.play('fall'); break;
      case 'acid':
        audio.play('acid');
        this.R.burst(m.x, m.y, m.z, 20, { colors: ['#b6ff4d', '#eaffc0'], speed: 50, size: 4, life: 1.2, gravity: -60 });
        break;
      case 'munch':
        audio.play('munch');
        w.marbleVisible = false;
        this.R.burst(m.x, m.y, m.z + 0.3, 16, { colors: [col, '#57d13a'], speed: 90, size: 4, life: 0.8, type: 'shard' });
        this.R.shake(6);
        break;
      case 'vacuum': audio.play('vacuum'); break;
      default: break;
    }
    if (reason === 'fall' && !m.grounded) { /* keeps falling visibly */ }
    this.hooks.onLost && this.hooks.onLost(reason);
  }

  updateDying(dt) {
    const w = this.world, m = w.marble;
    this.dyingT += dt;
    const t = this.dyingT;
    if (this.lostReason === 'fall') {
      m.vz -= PHYS.G * dt;
      m.z += m.vz * dt;
      m.x += m.vx * dt * 0.5; m.y += m.vy * dt * 0.5;
      w.marbleAlpha = clamp(1 - t / 1.2, 0, 1);
      w.marbleScale = 1 - t * 0.3;
    } else if (this.lostReason === 'acid') {
      w.marbleAlpha = clamp(1 - t / 1.2, 0, 1);
      w.marbleScale = clamp(1 - t * 0.6, 0.2, 1);
      if (Math.random() < 0.3) this.R.burst(m.x, m.y, m.z, 1, { color: '#b6ff4d', speed: 20, size: 3, life: 0.8, gravity: -80 });
    } else if (this.lostReason === 'vacuum') {
      let best = null;
      for (const e of w.enemies) if (e.type === 'vacuum') { if (!best || Math.hypot(e.x - m.x, e.y - m.y) < Math.hypot(best.x - m.x, best.y - m.y)) best = e; }
      if (best) { m.x = lerp(m.x, best.x, 0.1); m.y = lerp(m.y, best.y, 0.1); }
      w.marbleScale = clamp(1 - t * 0.9, 0.05, 1);
      w.marbleAlpha = clamp(1 - t, 0, 1);
    }
    if (t > 1.8) this.respawn();
  }

  respawn() {
    const w = this.world, m = w.marble;
    if (this.diff.lives > 0) {
      this.lives--;
      if (this.lives <= 0) { this.lives = 0; this.gameOver('lives'); return; }
    }
    this.time -= this.diff.respawnPenalty;
    if (this.time <= 0) { this.time = 0; this.timeUp(); return; }
    const p = this.respawnAt;
    m.reset(p.x, p.y, this.T.heightOr(p.x, p.y, 0) + 1.2);
    m.grounded = false;
    m.peak = m.z;
    w.marbleVisible = true;
    w.marbleAlpha = 1;
    w.marbleScale = 1;
    this.invuln = 1.5;
    this.state = 'play';
    this.R.ring(p.x, p.y, this.T.heightOr(p.x, p.y, 0), '#ffffff');
    if (this.diff.respawnPenalty > 0) this.R.floatText(p.x, p.y, this.T.heightOr(p.x, p.y, 0) + 1, `-${this.diff.respawnPenalty}s`, '#ff4d6d');
    this.hud();
  }

  complete() {
    const w = this.world, m = w.marble;
    this.state = 'complete';
    const d = this.diff;
    const timeLeft = Math.max(0, this.time);
    const timeBonus = Math.round(timeLeft * this.points.timePerSecond * d.scoreMultiplier);
    const levelBonus = Math.round(this.points.level * d.scoreMultiplier);
    this.score += timeBonus + levelBonus;
    this.levelsDone++;
    this.carried = Math.min(timeLeft, this.points.maxCarriedTime);
    audio.play('goal');
    audio.stopMusic(1.2);
    this.R.burst(m.x, m.y, m.z + 0.5, 70, { colors: ['#ff3fa4', '#2de2ff', '#ffd23f', '#4dffa6', '#ffffff'], speed: 220, size: 4, life: 1.8, gravity: 260, up: 180, type: 'shard' });
    w.flash = 0.25;
    const stats = {
      level: this.L, timeLeft, timeBonus, levelBonus, gems: this.levelGems, gemsTotal: this.L.gems.length,
      score: this.score, last: this.levelId >= this.levelCount, practice: this.practice,
    };
    this.hud();
    setTimeout(() => this.hooks.onComplete && this.hooks.onComplete(stats), 1200);
  }

  async next() {
    if (this.practice || this.levelId >= this.levelCount) {
      this.finish(this.practice ? 'practice' : 'victory');
      return;
    }
    await this.load(this.levelId + 1);
  }

  timeUp() {
    this.state = 'over';
    audio.stopMusic(0.6);
    audio.play('gameover');
    this.hooks.onBanner && this.hooks.onBanner(N_('TIME\'S UP'), '', 1800);
    setTimeout(() => this.finish('time'), 1900);
  }

  gameOver(reason) {
    this.state = 'over';
    audio.stopMusic(0.6);
    audio.play('gameover');
    this.hooks.onBanner && this.hooks.onBanner(N_('GAME OVER'), N_('Out of marbles'), 1800);
    setTimeout(() => this.finish(reason), 1900);
  }

  finish(reason) {
    this.state = 'finished';
    this.hooks.onFinish && this.hooks.onFinish({
      reason, practice: this.practice, score: this.score, level: this.levelId, levels: this.levelsDone,
      gems: this.gems, time: Math.max(1, this.playTime), difficulty: this.diff.id,
    });
  }

  pause() {
    if (this.state === 'play' || this.state === 'intro') {
      this.pausedFrom = this.state;
      this.state = 'paused';
      return true;
    }
    return false;
  }

  resume() {
    if (this.state === 'paused') {
      this.state = this.pausedFrom;
      this.acc = 0;
    }
  }

  restartLevel() {
    if (!this.L) return;
    this.state = 'loading';
    this.load(this.levelId);
  }

  hud(full, bump) {
    this.hooks.onHud && this.hooks.onHud({
      score: this.score, time: this.time, gems: this.levelGems, gemsTotal: this.L ? this.L.gems.length : 0,
      lives: this.diff && this.diff.lives ? this.lives : null, level: this.levelId, name: this.L && this.L.name, full, bump,
    });
  }
}
