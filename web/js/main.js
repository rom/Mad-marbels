// Mad Marbles — browser entry point. Wires settings, input, audio, the
// renderer, the game and the menus together and runs the frame loop.

import { api } from './api.js';
import * as settings from './settings.js';
import * as input from './input.js';
import * as ui from './ui.js';
import { audio } from './audio.js';
import { Renderer } from './render.js';
import { Game } from './game.js';
import { MENU_MUSIC, VICTORY_MUSIC, GAMEOVER_MUSIC } from './music.js';
import { el, relabel, fmtTime, fmtNum, isTouch, framed } from './util.js';
import { t as tr, N_, onLang, pickLang, setLang } from './i18n.js';
import { mountFlags } from './flags.js';

const FALLBACK_CONFIG = {
  title: 'Mad Marbles', version: 'offline', defaultDifficulty: 'normal', levelSelect: true, unlockAll: false,
  defaultTheme: 'synthwave', musicVolume: 0.6, sfxVolume: 0.8, attractMode: 0, scoresPerList: 10, levelCount: 22,
  points: { gem: 250, level: 1000, timePerSecond: 50, maxCarriedTime: 120 }, difficulties: [],
};

/** An error from the server; its parts are separate texts. */
const errorText = (e) => e.message.split(': ').map((s) => tr(s)).join(': ');

class App {
  constructor() {
    this.api = api;
    this.canvas = document.getElementById('game');
    this.renderer = new Renderer(this.canvas);
    this.game = new Game(this.renderer, {
      onHud: (h) => this.updateHud(h),
      onBanner: (big, small, ms) => this.banner(() => tr(big), small && (() => tr(small)), ms),
      onLevel: (L) => this.banner(() => tr('Level {n}', { n: L.id }), () => `${tr(L.name)} — ${tr(L.subtitle)}`, 2300),
      onComplete: (st) => ui.completeScreen(this, st, () => { ui.close(); this.game.next(); }),
      onFinish: (res) => this.finished(res),
      onLost: (reason) => {
        const msg = { shatter: N_('Shattered!'), fall: N_('Over the edge!'), acid: N_('Dissolved!'), munch: N_('Munched!'), vacuum: N_('Sucked in!') }[reason];
        if (msg) this.banner(() => tr(msg), '', 1200);
      },
    });
    this.mode = 'menu';
    this.last = performance.now();
    this.fpsAcc = { n: 0, t: 0 };
    this.idle = 0;
  }

  async boot() {
    let cfg;
    try {
      cfg = await api.config();
    } catch (e) {
      cfg = FALLBACK_CONFIG;
    }
    this.cfg = cfg;
    settings.load(cfg);
    setLang(pickLang(settings.get().lang));
    mountFlags((code) => settings.save({ lang: code }));
    onLang(() => this.relabel());
    this.relabel();
    try {
      this.levels = (await api.levels()).levels;
    } catch (e) {
      this.levels = [];
    }
    this.cfg.levelCount = this.levels.length || cfg.levelCount;
    input.init();
    this.applyAll();
    this.bindGlobal();
    addEventListener('resize', () => { this.renderer.resize(); });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.mode === 'play') this.pause();
      if (audio.ctx) (document.hidden ? audio.ctx.suspend() : audio.ctx.resume());
    });
    if (framed) document.documentElement.classList.add('framed');
    // the first gesture unlocks audio
    const unlock = () => {
      audio.unlock();
      const s = settings.get();
      audio.setVolumes(s.musicVolume, s.sfxVolume, s.muted);
      if (this.mode === 'menu') audio.playMusic(MENU_MUSIC);
    };
    for (const ev of ['pointerdown', 'keydown', 'touchend']) addEventListener(ev, unlock, { capture: true });
    addEventListener('gamepadconnected', () => this.toast(tr('Gamepad connected')));
    this.toTitle();
    requestAnimationFrame((t) => this.loop(t));
  }

  /** Shows every text on the page again after a language change. */
  relabel() {
    document.body.dataset.attract = tr('Press any key');
    relabel(document.body);
    if (this.hud) this.updateHud(this.hud);
    ui.refocus();
  }

  bindGlobal() {
    // Any key, click or touch wakes the title screen from attract mode; the
    // waking input is swallowed so it does not also press a menu button.
    const wake = (e) => {
      this.idle = 0;
      if (this.attract) { this.endAttract(); e.preventDefault(); e.stopImmediatePropagation(); }
    };
    for (const ev of ['keydown', 'pointerdown']) addEventListener(ev, wake, { capture: true });
    input.onAction((a) => {
      this.idle = 0;
      if (this.attract) { this.endAttract(); return; }
      switch (a) {
        case 'pause':
          if (this.mode === 'play' && !ui.screenOpen()) this.pause();
          break;
        case 'zoomIn':
        case 'zoomOut': {
          if (ui.screenOpen() && this.mode !== 'play') break;
          const z = Math.max(0.5, Math.min(2.2, settings.get().zoom * (a === 'zoomIn' ? 1.1 : 1 / 1.1)));
          settings.save({ zoom: z });
          this.renderer.setZoom(z);
          break;
        }
        case 'mute': {
          const m = !settings.get().muted;
          settings.save({ muted: m });
          audio.setVolumes(settings.get().musicVolume, settings.get().sfxVolume, m);
          this.toast(m ? tr('Music off') : tr('Music on'));
          break;
        }
        case 'fullscreen': this.toggleFullscreen(); break;
        case 'confirm':
          if (this.mode === 'play' && this.game.state === 'intro') this.game.skip();
          break;
        default: break;
      }
    });
    document.getElementById('hud-pause').addEventListener('click', () => this.pause());
    this.canvas.addEventListener('dblclick', () => this.toggleFullscreen());
  }

  toggleFullscreen() {
    try {
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    } catch (e) { /* not allowed */ }
  }

  // --------------------------------------------------------------- settings

  applyAll() {
    this.applyTheme();
    this.applyQuality();
    this.applyFps();
    const s = settings.get();
    this.renderer.setZoom(s.zoom);
    audio.setVolumes(s.musicVolume, s.sfxVolume, s.muted);
  }

  applyTheme() {
    document.documentElement.dataset.theme = settings.get().uiTheme;
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    document.querySelector('meta[name="theme-color"]').setAttribute('content', bg || '#120626');
  }

  applyQuality() { this.renderer.setQuality(settings.get().quality); }

  applyFps() { document.getElementById('fps').classList.toggle('hidden', !settings.get().showFps); }

  refreshWorld() {
    // re-theme the current course or demo
    const g = this.game;
    if (g.world && g.L) {
      const keep = g.world;
      g.setupWorld(g.L, keep.marbleVisible);
      Object.assign(g.world, { marble: keep.marble, enemies: keep.enemies, gems: keep.gems, checkpoints: keep.checkpoints });
    }
  }

  // ------------------------------------------------------------------ flow

  toTitle() {
    this.endAttract();
    this.mode = 'menu';
    this.showHud(false);
    ui.titleScreen(this);
    if (audio.ctx) audio.playMusic(MENU_MUSIC);
    const n = this.levels.length || 1;
    this.game.demo(1 + Math.floor(Math.random() * Math.min(n, 12))).catch(() => {});
  }

  async startRun(diff, level, practice) {
    ui.close();
    audio.unlock();
    this.mode = 'play';
    this.showHud(true);
    try {
      await this.game.start({ difficulty: diff, level, practice, levelCount: this.cfg.levelCount, points: this.cfg.points });
    } catch (e) {
      this.toast(tr('Could not load the course: {error}', { error: errorText(e) }));
      this.toTitle();
    }
  }

  pause() {
    if (this.game.pause()) {
      this.mode = 'paused';
      audio.roll(0, false);
      if (audio.musicBus) audio.musicBus.gain.setTargetAtTime(0.15 * settings.get().musicVolume, audio.ctx.currentTime, 0.1);
      ui.pauseScreen(this);
    }
  }

  resume() {
    ui.close();
    this.mode = 'play';
    audio.applyVolumes();
    this.game.resume();
  }

  restartLevel() {
    this.mode = 'play';
    audio.applyVolumes();
    this.game.restartLevel();
  }

  quit() {
    ui.close(true);
    audio.applyVolumes();
    const g = this.game;
    if (!g.practice && g.score > 0) {
      g.finish('quit');
    } else {
      this.toTitle();
    }
  }

  exitToLauncher() {
    // The arcade launcher (github.com/rom/arcadelauncher) listens for this
    // message from the bridge script it injects; posting it ourselves lets a
    // menu item leave the game. The launcher checks source and origin.
    try {
      window.parent.postMessage({ source: 'arcade-bridge', type: 'exit', reason: 'menu' }, '*');
    } catch (e) { /* not framed */ }
  }

  async finished(res) {
    this.mode = 'menu';
    this.showHud(false);
    audio.playMusic(res.reason === 'victory' ? VICTORY_MUSIC : GAMEOVER_MUSIC);
    if (res.practice || res.score <= 0) {
      ui.finishScreen(this, res, false, null, () => this.toTitle());
      return;
    }
    let qualifies = true;
    try {
      const list = (await api.scores(res.difficulty)).entries || [];
      qualifies = list.length < this.cfg.scoresPerList || res.score > list[list.length - 1].score;
    } catch (e) {
      const l = this.localScores(res.difficulty);
      qualifies = l.length < 10 || res.score > l[l.length - 1].score;
    }
    ui.finishScreen(this, res, qualifies, async (name) => {
      const entry = { name, score: res.score, level: res.level, levels: res.levels, gems: res.gems, time: Math.round(res.time * 10) / 10, difficulty: res.difficulty };
      this.saveLocal(entry);
      try {
        await api.submit(entry);
      } catch (e) {
        this.toast(e.status ? tr('Score not accepted: {error}', { error: errorText(e) }) : tr('Offline: score saved on this device'));
      }
      ui.scoresScreen(this, res.difficulty, { name: name.slice(0, 16), score: res.score }, () => this.toTitle());
    }, () => this.toTitle());
  }

  localScores(d) {
    try { return JSON.parse(localStorage.getItem('madmarbles.local.' + d) || '[]'); } catch (e) { return []; }
  }

  saveLocal(e) {
    const l = this.localScores(e.difficulty);
    l.push({ ...e, date: new Date().toISOString() });
    l.sort((a, b) => b.score - a.score);
    try { localStorage.setItem('madmarbles.local.' + e.difficulty, JSON.stringify(l.slice(0, 10))); } catch (x) { /* ignore */ }
  }

  // -------------------------------------------------------------------- HUD

  showHud(on) {
    document.getElementById('hud').classList.toggle('hidden', !on);
    document.getElementById('touch').classList.toggle('hidden', !on || !isTouch() || settings.get().touchMode === 'drag');
    document.getElementById('touch-brake').classList.toggle('hidden', !on || !isTouch());
  }

  updateHud(h) {
    this.hud = h;
    const $ = (id) => document.getElementById(id);
    $('hud-score').textContent = fmtNum(h.score);
    const gems = `${h.gems}/${h.gemsTotal}`;
    if ($('hud-gems').textContent !== gems) {
      $('hud-gems').textContent = gems;
      if (h.bump === 'gems') { $('hud-gems').classList.remove('bump'); void $('hud-gems').offsetWidth; $('hud-gems').classList.add('bump'); }
    }
    $('hud-lives-box').classList.toggle('hidden', h.lives === null);
    if (h.lives !== null) $('hud-lives').textContent = '●'.repeat(Math.max(0, h.lives)) || '0';
    const t = $('hud-time');
    t.textContent = fmtTime(h.time);
    t.classList.toggle('low', h.time <= 10);
    $('hud-level').textContent = `${tr('Level {n}', { n: h.level })} · ${tr(h.name || '')}`;
  }

  /** big and small are functions that return the text. */
  banner(big, small, ms = 1500) {
    const b = document.getElementById('banner');
    b.replaceChildren(...[el('div', { class: 'big' }, big), small ? el('div', { class: 'small' }, small) : null].filter(Boolean));
    b.classList.remove('hidden', 'hide', 'show');
    void b.offsetWidth;
    b.classList.add('show');
    clearTimeout(this.bannerT);
    this.bannerT = setTimeout(() => {
      b.classList.add('hide');
      this.bannerT = setTimeout(() => b.classList.add('hidden'), 400);
    }, ms);
  }

  toast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(this.toastT);
    this.toastT = setTimeout(() => t.classList.add('hidden'), 2600);
  }

  // ------------------------------------------------------------------- loop

  // Attract mode: after cfg.attractMode idle seconds on the title screen the
  // menu fades out and the demo tours other courses until someone touches a
  // control.
  updateAttract(dt) {
    const limit = this.cfg.attractMode || 0;
    if (limit <= 0 || this.mode !== 'menu' || ui.currentName() !== 'title') {
      this.idle = 0;
      if (this.attract) this.endAttract();
      return;
    }
    this.idle += dt;
    if (!this.attract && this.idle > limit) {
      this.attract = true;
      this.attractT = 0;
      document.body.classList.add('attract');
    }
    if (this.attract && (this.attractT += dt) > 25) {
      this.attractT = 0;
      const n = this.levels.length || 1;
      this.game.demo(1 + Math.floor(Math.random() * n)).catch(() => {});
    }
  }

  endAttract() {
    if (!this.attract) return;
    this.attract = false;
    this.idle = 0;
    document.body.classList.remove('attract');
  }

  loop(now) {
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.updateAttract(dt);
    if (this.mode === 'paused') this.game.still();
    else this.game.frame(dt);
    // FPS meter
    const f = this.fpsAcc;
    f.n++; f.t += dt;
    if (f.t >= 0.5) {
      if (settings.get().showFps) document.getElementById('fps').textContent = `${Math.round(f.n / f.t)} fps`;
      f.n = 0; f.t = 0;
    }
    requestAnimationFrame((t) => this.loop(t));
  }
}

const app = new App();
window.madMarbles = app; // handy for debugging from the console
app.boot();
